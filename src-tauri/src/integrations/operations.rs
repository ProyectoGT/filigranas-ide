//! Operaciones externas propuestas por Jev o el PM dentro de un Encargo.
//!
//! No hay planificador ni cola propios: la receta del Encargo fija el orden, `admission` decide,
//! `automation_actions` guarda la reserva y cada llamada avanza un paso. Una acción que llegó a
//! `running` nunca se vuelve a ejecutar; solo se reconcilia consultando el destino.
use std::{
    collections::HashSet,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use super::{Context, Effect, ExternalCapability, Health, Invocation, Operation, Outcome, StopReport};
use crate::{
    admission, approval,
    automation::{self, AutomationAction, OperationRef, ReserveRequest},
    db, err,
    jev::recetas::{self, Fase, Receta},
    workspace, AppState, CmdResult,
};

/// Receta del recorrido Sandbox → Implementación → QA → CI → staging → DNS/TLS → Verificación.
pub const DELIVERY_RECIPE: &str = "entrega_integrada";
const STOP_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_EVIDENCE: usize = 8 * 1024;

pub type Capabilities = [&'static dyn ExternalCapability];

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub encargo_id: i64,
    pub operation: String,
    pub target: String,
    pub head_sha: Option<String>,
    #[serde(default)]
    pub input: Value,
}

// ------------------------------------------------------------------ puerta por capacidad

fn jev_key(id: &str, project: &str) -> String {
    format!("integrations.jev:{id}:{project}")
}

/// Dos llaves: la puerta superada, que es un cambio de código revisado, y el permiso del
/// usuario en este proyecto. Sin ambas, Jev no puede usar la capacidad.
pub fn enabled_for_jev(conn: &Connection, project: &str, cap: &dyn ExternalCapability) -> bool {
    cap.jev_gate().is_some() && matches!(db::get_setting(conn, &jev_key(cap.id(), project)), Ok(Some(v)) if v == "on")
}

pub fn set_enabled_for_jev(conn: &Connection, project: &str, cap: &dyn ExternalCapability, enabled: bool) -> CmdResult<()> {
    if enabled && cap.jev_gate().is_none() {
        return Err(format!("integration_gate_pending: {} no ha superado su puerta de seguridad", cap.id()));
    }
    db::set_setting(conn, &jev_key(cap.id(), project), if enabled { "on" } else { "off" }).map_err(err)
}

fn find(caps: &Capabilities, operation: &str) -> CmdResult<(&'static dyn ExternalCapability, Operation)> {
    caps.iter()
        .find_map(|cap| cap.capabilities().iter().find(|op| op.id == operation).map(|op| (*cap, *op)))
        .ok_or_else(|| format!("integration_operation_unknown: {operation}"))
}

// ------------------------------------------------------------------ orden del recorrido

struct Encargo {
    recipe: String,
    task_id: Option<i64>,
}

fn encargo(conn: &Connection, project: &str, id: i64) -> CmdResult<Encargo> {
    conn.query_row(
        "SELECT recipe, task_id FROM engineering_envelopes WHERE id = ?1 AND project = ?2",
        params![id, project],
        |r| Ok(Encargo { recipe: r.get(0)?, task_id: r.get(1)? }),
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "encargo no encontrado en este proyecto".into())
}

fn recipe(encargo: &Encargo) -> CmdResult<&'static Receta> {
    Some(recetas::por_id(&encargo.recipe))
        .filter(|r| r.id == encargo.recipe)
        .ok_or_else(|| "receta del encargo desconocida".into())
}

/// Fija el recorrido de entrega en un Encargo que aún no ha reservado operaciones.
pub fn prepare_delivery(conn: &Connection, project: &str, encargo_id: i64) -> CmdResult<()> {
    admission::admit_operation(conn, project, encargo_id, "sandbox")?;
    let updated = conn
        .execute(
            "UPDATE engineering_envelopes SET recipe = ?3 WHERE id = ?1 AND project = ?2
             AND (recipe = ?3 OR NOT EXISTS(SELECT 1 FROM automation_actions WHERE encargo_id = ?1))",
            params![encargo_id, project, DELIVERY_RECIPE],
        )
        .map_err(err)?;
    if updated == 0 {
        return Err("el encargo ya tiene operaciones de otra receta".into());
    }
    Ok(())
}

fn latest(conn: &Connection, encargo_id: i64, operation: &str) -> CmdResult<Option<AutomationAction>> {
    let id: Option<i64> = conn
        .query_row(
            "SELECT id FROM automation_actions WHERE encargo_id = ?1 AND operation = ?2 ORDER BY id DESC LIMIT 1",
            params![encargo_id, operation],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    id.map(|id| automation::read_action(conn, id)).transpose()
}

/// El paso de implementación no es una operación: cuenta cuando la tarea del Encargo
/// tiene un turno completado y ninguno activo.
fn implemented(conn: &Connection, task: Option<i64>) -> CmdResult<bool> {
    let Some(task) = task else { return Ok(false) };
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM task_runs WHERE task_id = ?1 AND outcome = 'completed' AND coordinator = 0)
            AND NOT EXISTS(SELECT 1 FROM task_runs WHERE task_id = ?1 AND ended_ms IS NULL AND coordinator = 0)",
        [task],
        |r| r.get(0),
    )
    .map_err(err)
}

fn phase<'a>(recipe: &'a Receta, operation: &str) -> CmdResult<&'a Fase> {
    recipe
        .fases
        .iter()
        .find(|f| f.operacion.as_deref() == Some(operation))
        .ok_or_else(|| format!("integration_out_of_recipe: {operation} no pertenece a la receta {}", recipe.id))
}

fn ancestors<'a>(recipe: &'a Receta, phase: &Fase) -> Vec<&'a Fase> {
    let mut pending: Vec<&str> = phase.depende.iter().map(String::as_str).collect();
    let mut out: Vec<&Fase> = Vec::new();
    while let Some(id) = pending.pop() {
        if let Some(f) = recipe.fases.iter().find(|f| f.id == id).filter(|f| !out.iter().any(|o| o.id == f.id)) {
            pending.extend(f.depende.iter().map(String::as_str));
            out.push(f);
        }
    }
    out
}

/// Todos los pasos previos están confirmados, y los posteriores a la implementación
/// lo están para este mismo commit.
fn check_order(conn: &Connection, encargo_id: i64, encargo: &Encargo, operation: &str, head: Option<&str>) -> CmdResult<()> {
    let recipe = recipe(encargo)?;
    let phase = phase(recipe, operation)?;
    let previous = ancestors(recipe, phase);
    let after_build = |f: &Fase| ancestors(recipe, f).iter().any(|a| a.operacion.is_none());
    if after_build(phase) && !head.is_some_and(|h| h.len() == 40 && h.bytes().all(|b| b.is_ascii_hexdigit())) {
        return Err("integration_head_required: la operación exige el SHA completo del commit".into());
    }
    for f in previous {
        let done = match f.operacion.as_deref() {
            None => implemented(conn, encargo.task_id)?,
            Some(op) => latest(conn, encargo_id, op)?
                .is_some_and(|a| a.status == "succeeded" && (!after_build(f) || a.head_sha.as_deref() == head)),
        };
        if !done {
            return Err(format!("integration_step_pending: falta confirmar el paso «{}»", f.id));
        }
    }
    Ok(())
}

// ------------------------------------------------------------------ reserva y ejecución

fn intent_hash(p: &Proposal) -> String {
    let intent = json!([p.encargo_id, p.operation, p.target.trim(), p.head_sha, p.input]);
    format!("{:x}", Sha256::digest(intent.to_string().as_bytes()))
}

fn admit(conn: &Connection, project: &str, encargo_id: i64, cap: &dyn ExternalCapability, operation: &str, head: Option<&str>) -> CmdResult<Encargo> {
    admission::admit_operation(conn, project, encargo_id, cap.id())?;
    if !enabled_for_jev(conn, project, cap) {
        return Err(format!("integration_disabled: {} está deshabilitada para Jev en este proyecto", cap.id()));
    }
    let encargo = encargo(conn, project, encargo_id)?;
    check_order(conn, encargo_id, &encargo, operation, head)?;
    Ok(encargo)
}

fn awaits_approval(conn: &Connection, project: &str, op: &Operation, encargo_id: i64) -> CmdResult<bool> {
    let encargo = encargo(conn, project, encargo_id)?;
    Ok(op.needs_approval || phase(recipe(&encargo)?, op.id)?.requiere_aprobacion)
}

/// Admite y reserva. Repetir la misma intención devuelve la acción existente sin otro efecto.
/// Ejecuta al momento salvo que falte la aprobación del usuario.
pub fn request(ctx: &Context, caps: &Capabilities, project: &str, mut p: Proposal) -> CmdResult<AutomationAction> {
    let (cap, op) = find(caps, &p.operation)?;
    p.head_sha = p.head_sha.map(|h| h.trim().to_ascii_lowercase()).filter(|h| !h.is_empty());
    let (action, approval) = ctx.db(|conn| {
        admit(conn, project, p.encargo_id, cap, op.id, p.head_sha.as_deref())?;
        let action = automation::reserve_operation(
            conn,
            ReserveRequest {
                project: project.into(),
                incident_key: incident(p.encargo_id),
                objective: Some(format!("Encargo #{}", p.encargo_id)),
                policy: Some("auto_bounded".into()),
                kind: if op.id == "coolify.deploy_staging" { "staging_deploy" } else { "external_mutation" }.into(),
                provider: cap.id().into(),
                target_key: p.target.trim().into(),
                head_sha: p.head_sha.clone(),
                intent_json: p.input.to_string(),
            },
            project,
            &OperationRef { encargo_id: p.encargo_id, operation: op.id, intent: &intent_hash(&p) },
        )?;
        Ok((action, awaits_approval(conn, project, &op, p.encargo_id)?))
    })?;
    if action.status == "reserved" && !approval {
        return dispatch(ctx, caps, project, action.id);
    }
    Ok(action)
}

fn incident(encargo_id: i64) -> String {
    format!("encargo:{encargo_id}")
}

/// Acciones con una llamada en curso en este proceso: reconciliarlas a la vez podría
/// concluir «no existe» justo antes de que el efecto llegue.
static IN_FLIGHT: Mutex<Option<HashSet<(usize, i64)>>> = Mutex::new(None);

struct Flight((usize, i64));

impl Flight {
    fn start(ctx: &Context, id: i64) -> Option<Self> {
        let key = (ctx.db as *const _ as usize, id);
        let mut set = IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner());
        set.get_or_insert_with(HashSet::new).insert(key).then(|| Self(key))
    }
}

impl Drop for Flight {
    fn drop(&mut self) {
        if let Some(set) = IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
            set.remove(&self.0);
        }
    }
}

struct Stored {
    action: AutomationAction,
    encargo_id: i64,
    operation: String,
    key: String,
}

/// Solo acciones creadas por este módulo y del proyecto indicado.
fn load(conn: &Connection, project: &str, id: i64) -> CmdResult<Stored> {
    let (encargo_id, operation, key) = conn
        .query_row(
            "SELECT a.encargo_id, a.operation, a.idempotency_key FROM automation_actions a
             JOIN automation_roots r ON r.root_id = a.root_id
             WHERE a.id = ?1 AND r.project = ?2 AND a.encargo_id IS NOT NULL
               AND a.operation IS NOT NULL AND a.idempotency_key IS NOT NULL",
            params![id, project],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?
        .ok_or("operación no encontrada en este proyecto")?;
    Ok(Stored { action: automation::read_action(conn, id)?, encargo_id, operation, key })
}

fn call(project: &str, s: &Stored, f: impl FnOnce(&Invocation) -> Outcome) -> Outcome {
    let input = serde_json::from_str(&s.action.intent_json).unwrap_or(Value::Null);
    let invocation = Invocation {
        action_id: s.action.id,
        operation: &s.operation,
        project,
        encargo_id: s.encargo_id,
        target: &s.action.target_key,
        head_sha: s.action.head_sha.as_deref(),
        idempotency_key: &s.key,
        input: &input,
    };
    catch_unwind(AssertUnwindSafe(|| f(&invocation)))
        .unwrap_or_else(|_| Outcome::Uncertain("integration_panic: fallo interno durante la operación".into()))
}

fn is_generic_target(target: &str) -> bool {
    let t = target.trim().to_ascii_lowercase();
    t.is_empty()
        || matches!(
            t.as_str(),
            "*" | "default" | "unknown" | "none" | "any" | "all" | "todo" | "tbd" | "n/a" | "-"
        )
}

fn non_empty_str<'a>(obj: &'a serde_json::Map<String, Value>, keys: &[&str]) -> Option<&'a str> {
    keys.iter()
        .find_map(|k| obj.get(*k).and_then(|v| v.as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn classified_environment(target: &str, obj: &serde_json::Map<String, Value>) -> Option<String> {
    if let Some(env) = non_empty_str(obj, &["environment", "env"]) {
        let low = env.to_ascii_lowercase();
        if matches!(low.as_str(), "staging" | "production" | "local" | "repository") {
            return Some(low);
        }
        return None;
    }
    let parts: Vec<&str> = target.trim().split(':').collect();
    if parts.len() >= 3 && matches!(parts[1], "staging" | "production") {
        return Some(parts[1].to_string());
    }
    None
}

/// Valida que una acción tenga destino exacto, entorno clasificado y plan completo antes
/// de emitir revisión, aprobar o ejecutar. Rechaza `intent_json` vacío y destinos genéricos.
pub fn validate_action_plan(
    operation: &str,
    target: &str,
    head_sha: Option<&str>,
    input: &Value,
    needs_approval: bool,
) -> CmdResult<()> {
    if is_generic_target(target) {
        return Err("integration_plan_incomplete: destino exacto obligatorio (no se admite destino vacío ni genérico)".into());
    }
    let requires_structured_plan = needs_approval
        || matches!(
            operation,
            "cloudflare.apply_dns"
                | "coolify.deploy_staging"
                | "coolify.deploy_production"
                | "coolify.rollback"
                | "github.pr.create"
                | "github.pr.merge"
                | "sandbox.remove"
        );
    if !requires_structured_plan {
        return Ok(());
    }
    let Some(obj) = input.as_object().filter(|m| !m.is_empty()) else {
        return Err("integration_plan_incomplete: el plan de la operación (intent_json) está vacío".into());
    };
    let env = classified_environment(target, obj);
    match operation {
        "cloudflare.apply_dns" => {
            if !matches!(env.as_deref(), Some("staging" | "production")) {
                return Err("integration_environment_unclassified: cloudflare.apply_dns exige entorno clasificado (staging o production)".into());
            }
            if non_empty_str(obj, &["zoneId", "zone"]).is_none() {
                return Err("integration_plan_incomplete: cloudflare.apply_dns exige zoneId".into());
            }
            if non_empty_str(obj, &["recordName", "hostname"]).is_none() {
                return Err("integration_plan_incomplete: cloudflare.apply_dns exige recordName".into());
            }
            let rtype = non_empty_str(obj, &["recordType", "type"]).unwrap_or("");
            if !matches!(rtype, "A" | "AAAA" | "CNAME") {
                return Err("integration_plan_incomplete: cloudflare.apply_dns exige recordType A, AAAA o CNAME".into());
            }
            if non_empty_str(obj, &["afterValue", "after", "content"]).is_none() {
                return Err("integration_plan_incomplete: cloudflare.apply_dns exige afterValue".into());
            }
            let has_plan_ref = obj.get("planId").and_then(|v| v.as_i64()).is_some()
                || non_empty_str(obj, &["planHash"]).is_some();
            if !has_plan_ref {
                return Err("integration_plan_incomplete: cloudflare.apply_dns exige planId o planHash".into());
            }
        }
        "coolify.deploy_staging" | "coolify.deploy_production" | "coolify.rollback" => {
            if !matches!(env.as_deref(), Some("staging" | "production")) {
                return Err("integration_environment_unclassified: despliegue Coolify exige entorno clasificado (staging o production)".into());
            }
            let has_service = non_empty_str(obj, &["appId", "serviceId", "linkId"]).is_some()
                || obj.get("linkId").and_then(|v| v.as_i64()).is_some()
                || target.split(':').nth(2).is_some_and(|s| !s.trim().is_empty());
            if !has_service {
                return Err("integration_plan_incomplete: despliegue Coolify exige identificador de servicio (appId/linkId)".into());
            }
            if !head_sha.is_some_and(|h| h.len() == 40 && h.bytes().all(|b| b.is_ascii_hexdigit())) {
                return Err("integration_plan_incomplete: despliegue Coolify exige head_sha completo de 40 caracteres".into());
            }
        }
        _ => {
            if needs_approval && env.is_none() {
                return Err("integration_environment_unclassified: las operaciones con aprobación exigen entorno clasificado".into());
            }
        }
    }
    Ok(())
}

/// Privada: quien llama ya comprobó la aprobación.
fn dispatch(ctx: &Context, caps: &Capabilities, project: &str, id: i64) -> CmdResult<AutomationAction> {
    let Some(_flight) = Flight::start(ctx, id) else {
        return ctx.db(|conn| automation::read_action(conn, id));
    };
    let (cap, op, stored) = ctx.db(|conn| {
        let stored = load(conn, project, id)?;
        let (cap, op) = find(caps, &stored.operation)?;
        let approval = awaits_approval(conn, project, &op, stored.encargo_id)?;
        let input: Value = serde_json::from_str(&stored.action.intent_json).unwrap_or(Value::Null);
        validate_action_plan(op.id, &stored.action.target_key, stored.action.head_sha.as_deref(), &input, approval)?;
        admit(conn, project, stored.encargo_id, cap, op.id, stored.action.head_sha.as_deref())?;
        // Marca persistente antes del efecto; también aplica kill-switch, incidente y revocaciones.
        automation::reconcile_action(conn, id, "running", None)?;
        Ok((cap, op, stored))
    })?;
    let outcome = call(project, &stored, |i| cap.execute(ctx, i));
    ctx.db(|conn| settle(conn, project, &stored, op.effect, outcome))
}

/// Continúa tras un cierre, un corte o una espera. Nunca repite una acción ya iniciada.
pub fn resume(ctx: &Context, caps: &Capabilities, project: &str, id: i64) -> CmdResult<AutomationAction> {
    let (stored, approval) = ctx.db(|conn| {
        let stored = load(conn, project, id)?;
        let (_, op) = find(caps, &stored.operation)?;
        let approval = awaits_approval(conn, project, &op, stored.encargo_id)?;
        Ok((stored, approval))
    })?;
    match stored.action.status.as_str() {
        "reserved" if approval => Err("integration_approval_required: falta la aprobación del usuario".into()),
        "reserved" => dispatch(ctx, caps, project, id),
        "running" | "uncertain" => {
            let Some(_flight) = Flight::start(ctx, id) else { return Ok(stored.action) };
            // Releer con la marca tomada: otra llamada pudo resolverla entretanto.
            let stored = ctx.db(|conn| load(conn, project, id))?;
            if !matches!(stored.action.status.as_str(), "running" | "uncertain") {
                return Ok(stored.action);
            }
            let (cap, op) = find(caps, &stored.operation)?;
            let outcome = call(project, &stored, |i| cap.reconcile(ctx, i));
            ctx.db(|conn| settle(conn, project, &stored, op.effect, outcome))
        }
        _ => Ok(stored.action),
    }
}

fn settle(conn: &Connection, project: &str, s: &Stored, effect: Effect, outcome: Outcome) -> CmdResult<AutomationAction> {
    let (status, observed) = match outcome {
        Outcome::Succeeded(v) => ("succeeded", v.to_string()),
        Outcome::Running(v) => ("running", v.to_string()),
        Outcome::Failed(e) => ("failed", e),
        // Una consulta se puede repetir: no deja un efecto por conciliar.
        Outcome::Uncertain(e) if effect == Effect::Read => ("failed", e),
        Outcome::Uncertain(e) => ("uncertain", e),
    };
    let observed: String = observed.chars().take(MAX_EVIDENCE).collect();
    let current = automation::read_action(conn, s.action.id)?;
    let action = if status == "running" || status == current.status {
        // Sigue en curso, o sigue incierta: solo cambia lo observado.
        conn.execute(
            "UPDATE automation_actions SET observed = ?2, updated_at = unixepoch() WHERE id = ?1 AND status IN ('running','uncertain')",
            params![s.action.id, observed],
        )
        .map_err(err)?;
        automation::read_action(conn, s.action.id)?
    } else {
        automation::reconcile_action(conn, s.action.id, status, Some(&observed))?
    };
    let stage = if matches!(s.action.provider.as_str(), "coolify" | "cloudflare") { "entrega" } else { "evidencias" };
    admission::record_stage_event(conn, s.encargo_id, project, stage, &action.status, &format!("{} · acción #{}", s.operation, action.id), "operator")
        .map_err(err)?;
    Ok(action)
}

/// Cancela lo que no ha salido y bloquea el resto. Lo ya enviado queda por reconciliar.
pub fn cancel(ctx: &Context, project: &str, encargo_id: i64) -> CmdResult<()> {
    ctx.db(|conn| {
        encargo(conn, project, encargo_id)?;
        crate::engineering_flow::update_envelope_status(conn, project, encargo_id, "cancelled")?;
        automation::cancel_incident(conn, project, &incident(encargo_id))?;
        admission::record_stage_event(conn, encargo_id, project, "entrega", "cancelled", "Recorrido cancelado", "runtime").map_err(err)?;
        Ok(())
    })
}

// ------------------------------------------------------------------ aprobación del usuario

fn review(ctx: &Context, approvals: &approval::Approvals, caps: &Capabilities, project: &str, id: i64) -> CmdResult<approval::Review> {
    let (s, op, needs_approval) = ctx.db(|conn| {
        let s = load(conn, project, id)?;
        let (_, op) = find(caps, &s.operation)?;
        let needs_approval = awaits_approval(conn, project, &op, s.encargo_id)?;
        Ok((s, op, needs_approval))
    })?;
    if s.action.status != "reserved" {
        return Err("la operación ya no espera aprobación".into());
    }
    let input: Value = serde_json::from_str(&s.action.intent_json).unwrap_or(Value::Null);
    validate_action_plan(op.id, &s.action.target_key, s.action.head_sha.as_deref(), &input, needs_approval)?;
    let env_label = input
        .as_object()
        .and_then(|o| classified_environment(&s.action.target_key, o))
        .unwrap_or_else(|| "sin clasificar".into());
    let message = format!(
        "{} sobre {} [entorno: {}]\nEncargo #{} · commit {}\nDatos: {}",
        op.id,
        s.action.target_key,
        env_label,
        s.encargo_id,
        s.action.head_sha.as_deref().unwrap_or("sin commit"),
        s.action.intent_json
    );
    approvals.prepare(approval_intent(&s), message, &s.key)
}

/// `approval_intent` liga la aprobación exactamente a lo revisado por la persona:
/// id, clave idempotente, destino, commit e `intent_json`.
fn approval_intent(s: &Stored) -> Value {
    json!([
        "integration",
        s.action.id,
        s.key,
        s.action.target_key,
        s.action.head_sha,
        s.action.intent_json
    ])
}

fn approve(ctx: &Context, approvals: &approval::Approvals, caps: &Capabilities, project: &str, id: i64, proof: &approval::Proof) -> CmdResult<AutomationAction> {
    let (s, op, needs_approval) = ctx.db(|conn| {
        let s = load(conn, project, id)?;
        let (_, op) = find(caps, &s.operation)?;
        let needs_approval = awaits_approval(conn, project, &op, s.encargo_id)?;
        Ok((s, op, needs_approval))
    })?;
    let input: Value = serde_json::from_str(&s.action.intent_json).unwrap_or(Value::Null);
    validate_action_plan(op.id, &s.action.target_key, s.action.head_sha.as_deref(), &input, needs_approval)?;
    approvals.consume(approval_intent(&s), proof)?;
    dispatch(ctx, caps, project, id)
}

// ------------------------------------------------------------------ estado y kill-switch

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StepView {
    pub step: String,
    pub operation: Option<String>,
    pub action_id: Option<i64>,
    /// `pending`, `completed` (implementación) o el estado de la última acción.
    pub status: String,
    pub head_sha: Option<String>,
    pub observed: Option<String>,
    pub needs_approval: bool,
    pub enabled: bool,
}

pub fn journey(conn: &Connection, caps: &Capabilities, project: &str, encargo_id: i64) -> CmdResult<Vec<StepView>> {
    let encargo = encargo(conn, project, encargo_id)?;
    recipe(&encargo)?
        .fases
        .iter()
        .map(|f| {
            let Some(op) = f.operacion.as_deref() else {
                let done = implemented(conn, encargo.task_id)?;
                return Ok(StepView {
                    step: f.id.clone(), operation: None, action_id: None, head_sha: None, observed: None,
                    status: if done { "completed" } else { "pending" }.into(), needs_approval: f.requiere_aprobacion, enabled: true,
                });
            };
            let known = find(caps, op).ok();
            let action = latest(conn, encargo_id, op)?;
            Ok(StepView {
                step: f.id.clone(),
                operation: Some(op.into()),
                action_id: action.as_ref().map(|a| a.id),
                status: action.as_ref().map_or("pending", |a| a.status.as_str()).into(),
                head_sha: action.as_ref().and_then(|a| a.head_sha.clone()),
                observed: action.and_then(|a| a.observed),
                needs_approval: f.requiere_aprobacion || known.is_some_and(|(_, o)| o.needs_approval),
                enabled: known.is_some_and(|(cap, _)| enabled_for_jev(conn, project, cap)),
            })
        })
        .collect()
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StopResult {
    pub id: &'static str,
    pub report: Option<StopReport>,
    pub error: Option<String>,
}

/// Detiene cada capacidad en su propio hilo: una que falle o se cuelgue no retrasa a las demás.
fn stop_until(caps: Vec<&'static dyn ExternalCapability>, deadline: Instant, stop_one: impl Fn(&dyn ExternalCapability) -> CmdResult<StopReport> + Clone + Send + 'static) -> Vec<StopResult> {
    let (tx, rx) = mpsc::channel();
    for (n, cap) in caps.iter().copied().enumerate() {
        let (tx, stop_one) = (tx.clone(), stop_one.clone());
        std::thread::spawn(move || {
            let result = catch_unwind(AssertUnwindSafe(|| stop_one(cap))).unwrap_or_else(|_| Err("fallo interno al detener".into()));
            let _ = tx.send((n, result));
        });
    }
    drop(tx);
    let mut out: Vec<StopResult> = caps
        .iter()
        .map(|cap| StopResult { id: cap.id(), report: None, error: Some("sin confirmación en el plazo".into()) })
        .collect();
    while let Ok((n, result)) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        (out[n].report, out[n].error) = match result {
            Ok(report) => (Some(report), None),
            Err(error) => (None, Some(error)),
        };
    }
    out
}

/// Llamar después de persistir la pausa o la revocación y sin el mutex de la base tomado.
/// `provider` limita la parada a una integración.
pub fn stop_all(app: &AppHandle, provider: Option<&str>, reason: &str) -> Vec<StopResult> {
    stop_all_until(app, provider, reason, Instant::now() + STOP_TIMEOUT, None)
}

pub(crate) fn stop_all_until(app: &AppHandle, provider: Option<&str>, reason: &str, deadline: Instant, generation: Option<u64>) -> Vec<StopResult> {
    let caps = super::registry().filter(|c| provider.is_none_or(|p| p == c.id())).collect();
    let (app, reason) = (app.clone(), reason.to_owned());
    let results = stop_until(caps, deadline, move |cap| {
        let state = app.state::<AppState>();
        let fence = generation.map(|generation| (&state.dispatch_gate, generation));
        cap.revoke_and_stop(&Context::new(&state.db, Some(&app)).stopping(deadline, fence), &reason)
    });
    for r in results.iter().filter(|r| r.error.is_some()) {
        crate::diag::warn("integrations.stop", "una integración no confirmó la parada", json!({ "id": r.id, "error": r.error }));
    }
    results
}

// ------------------------------------------------------------------ comandos

fn capabilities() -> Vec<&'static dyn ExternalCapability> {
    super::registry().collect()
}

/// Ruta canónica del proyecto de un comando de integraciones, validada en disco sin
/// retener `state.db` (H1/B-05).
fn project_scope(db: &Mutex<Connection>, project: &str) -> CmdResult<String> {
    workspace::project_path_db(db, project)
}

async fn blocking<T: Send + 'static>(app: AppHandle, project: String, f: impl FnOnce(&Context, &AppState, &Capabilities, &str) -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = Context::new(&state.db, Some(&app));
        let project = project_scope(&state.db, &project)?;
        f(&ctx, &state, &capabilities(), &project)
    })
    .await
    .map_err(err)?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationView {
    id: &'static str,
    health: Health,
    operations: &'static [Operation],
    /// Evidencia de la puerta superada; `None` la mantiene deshabilitada para Jev.
    jev_gate: Option<&'static str>,
    jev_enabled: bool,
}

#[tauri::command]
pub async fn integrations_status(app: AppHandle, project: String) -> CmdResult<Vec<IntegrationView>> {
    blocking(app, project, |ctx, _, caps, project| {
        caps.iter()
            .map(|cap| {
                Ok(IntegrationView {
                    id: cap.id(),
                    health: cap.health_check(ctx),
                    operations: cap.capabilities(),
                    jev_gate: cap.jev_gate(),
                    jev_enabled: ctx.db(|conn| Ok(enabled_for_jev(conn, project, *cap)))?,
                })
            })
            .collect()
    })
    .await
}

#[tauri::command]
pub async fn integrations_set_jev(app: AppHandle, project: String, id: String, enabled: bool) -> CmdResult<()> {
    blocking(app, project, move |ctx, _, caps, project| {
        let cap = caps.iter().find(|c| c.id() == id).ok_or("integración desconocida")?;
        ctx.db(|conn| set_enabled_for_jev(conn, project, *cap, enabled))
    })
    .await
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationActionView {
    pub id: i64,
    pub root_id: String,
    pub encargo_id: Option<i64>,
    pub operation: Option<String>,
    pub kind: String,
    pub provider: String,
    pub target_key: String,
    pub head_sha: Option<String>,
    pub intent_json: String,
    pub status: String,
    pub observed: Option<String>,
    pub needs_approval: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

pub fn list_actions(conn: &Connection, caps: &Capabilities, project: &str, limit: i64) -> CmdResult<Vec<IntegrationActionView>> {
    let mut stmt = conn
        .prepare(
            "SELECT a.id, a.root_id, a.encargo_id, a.operation, a.kind, a.provider,
                    a.target_key, a.head_sha, a.intent_json, a.status, a.observed,
                    a.created_at, a.updated_at
             FROM automation_actions a
             JOIN automation_roots r ON r.root_id = a.root_id
             WHERE r.project = ?1
             ORDER BY a.id DESC
             LIMIT ?2",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![project, limit.clamp(1, 200)], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<i64>>(2)?,
                r.get::<_, Option<String>>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, String>(6)?,
                r.get::<_, Option<String>>(7)?,
                r.get::<_, String>(8)?,
                r.get::<_, String>(9)?,
                r.get::<_, Option<String>>(10)?,
                r.get::<_, i64>(11)?,
                r.get::<_, i64>(12)?,
            ))
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;

    let mut out = Vec::with_capacity(rows.len());
    for (id, root_id, encargo_id, operation, kind, provider, target_key, head_sha, intent_json, status, observed, created_at, updated_at) in rows {
        let needs_approval = match (operation.as_deref(), encargo_id) {
            (Some(op_id), Some(eid)) => find(caps, op_id)
                .ok()
                .and_then(|(_, op)| awaits_approval(conn, project, &op, eid).ok())
                .unwrap_or(false),
            (Some(op_id), None) => find(caps, op_id).ok().is_some_and(|(_, op)| op.needs_approval),
            _ => false,
        };
        out.push(IntegrationActionView {
            id, root_id, encargo_id, operation, kind, provider, target_key,
            head_sha, intent_json, status, observed, needs_approval, created_at, updated_at,
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn integrations_actions(app: AppHandle, project: String, limit: Option<i64>) -> CmdResult<Vec<IntegrationActionView>> {
    blocking(app, project, move |ctx, _, caps, project| {
        ctx.db(|conn| list_actions(conn, caps, project, limit.unwrap_or(100)))
    })
    .await
}

#[tauri::command]
pub async fn integrations_journey(app: AppHandle, project: String, encargo_id: i64) -> CmdResult<Vec<StepView>> {
    blocking(app, project, move |ctx, _, caps, project| ctx.db(|conn| journey(conn, caps, project, encargo_id))).await
}

#[tauri::command]
pub async fn integrations_review(app: AppHandle, project: String, action_id: i64) -> CmdResult<approval::Review> {
    blocking(app, project, move |ctx, state, caps, project| review(ctx, &state.approvals, caps, project, action_id)).await
}

#[tauri::command]
pub async fn integrations_approve(app: AppHandle, project: String, action_id: i64, proof: approval::Proof) -> CmdResult<AutomationAction> {
    blocking(app, project, move |ctx, state, caps, project| approve(ctx, &state.approvals, caps, project, action_id, &proof)).await
}

#[tauri::command]
pub async fn integrations_resume(app: AppHandle, project: String, action_id: i64) -> CmdResult<AutomationAction> {
    blocking(app, project, move |ctx, _, caps, project| resume(ctx, caps, project, action_id)).await
}

#[tauri::command]
pub async fn integrations_cancel(app: AppHandle, project: String, encargo_id: i64) -> CmdResult<()> {
    blocking(app, project, move |ctx, _, _, project| cancel(ctx, project, encargo_id)).await
}

/// Herramienta `flow_integration` del PM. No puede aprobar, habilitar capacidades ni admitir encargos.
pub fn pm_tool(app: &AppHandle, project: &str, input: &Value) -> CmdResult<Value> {
    let state = app.state::<AppState>();
    let ctx = Context::new(&state.db, Some(app));
    let caps = capabilities();
    let number = |key: &str| input[key].as_i64().ok_or_else(|| format!("falta {key}"));
    match input["action"].as_str().unwrap_or("status") {
        "status" => {
            let id = number("encargoId")?;
            Ok(json!({ "steps": ctx.db(|conn| journey(conn, &caps, project, id))? }))
        }
        "prepare" => {
            let id = number("encargoId")?;
            ctx.db(|conn| prepare_delivery(conn, project, id))?;
            Ok(json!({ "steps": ctx.db(|conn| journey(conn, &caps, project, id))? }))
        }
        "run" => {
            let proposal = serde_json::from_value(input.clone()).map_err(err)?;
            Ok(json!({ "operation": request(&ctx, &caps, project, proposal)? }))
        }
        "resume" => Ok(json!({ "operation": resume(&ctx, &caps, project, number("actionId")?)? })),
        "cancel" => {
            cancel(&ctx, project, number("encargoId")?)?;
            Ok(json!({ "cancelled": true }))
        }
        _ => Err("acción no válida: status, prepare, run, resume o cancel".into()),
    }
}

#[cfg(test)]
#[path = "operations_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "../../tests/delivery_ci_integrations/operations.rs"]
mod v41_tests;
