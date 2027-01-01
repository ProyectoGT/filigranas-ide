//! Control global de automatizaciones, presupuestos atómicos y kill-switch (AU-04..05).
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, RwLock, RwLockReadGuard, TryLockError, TryLockResult};
use std::time::{Duration, Instant};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{db, err, workspace, AppState, CmdResult};

pub const MAX_REPAIRS_PER_INCIDENT: i64 = 3;
pub const MAX_STAGING_DEPLOYS_PER_INCIDENT: i64 = 2;
/// Intento inicial más una repetición por cada reparación posible.
pub const MAX_ATTEMPTS_PER_OPERATION: i64 = 1 + MAX_REPAIRS_PER_INCIDENT;
/// Límites de campos persistidos (H1/CA-08): un dato hostil no puede inflar SQLite ni el IPC.
const MAX_INTENT: usize = 256 * 1024;
const MAX_OBSERVED: usize = 4096;
const MAX_KEY: usize = 512;
const MAX_PROVIDER: usize = 64;
const MAX_TEXT: usize = 1024;
const MAX_SHA: usize = 128;
const GLOBAL_PAUSE_KEY: &str = "automation.global-paused";
const HALT_KEY: &str = "work.halted";
/// Pausa global que había antes de Detener: reanudar vuelve a ella.
const HALT_PREVIOUS_PAUSE_KEY: &str = "work.halted.previous-pause";

const KINDS: [&str; 3] = ["repair", "staging_deploy", "external_mutation"];
const TERMINAL_OR_UNCERTAIN: [&str; 4] = ["succeeded", "failed", "cancelled", "uncertain"];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS automation_roots (
           root_id       TEXT PRIMARY KEY,
           project       TEXT NOT NULL,
           incident_key  TEXT NOT NULL,
           objective     TEXT NOT NULL DEFAULT '',
           policy        TEXT NOT NULL DEFAULT 'manual',
           auth_rev      INTEGER NOT NULL DEFAULT 1,
           status        TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','cancelled')),
           created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, incident_key)
         );
         CREATE TABLE IF NOT EXISTS automation_actions (
           id            INTEGER PRIMARY KEY,
           root_id       TEXT NOT NULL REFERENCES automation_roots(root_id),
           kind          TEXT NOT NULL CHECK(kind IN ('repair','staging_deploy','external_mutation')),
           provider      TEXT NOT NULL,
           target_key    TEXT NOT NULL,
           head_sha      TEXT,
           intent_json   TEXT NOT NULL,
           status        TEXT NOT NULL DEFAULT 'reserved'
                         CHECK(status IN ('reserved','running','succeeded','failed','cancelled','uncertain')),
           observed      TEXT,
           created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE UNIQUE INDEX IF NOT EXISTS automation_target_active
           ON automation_actions(target_key)
           WHERE status IN ('reserved','running','uncertain');
         CREATE INDEX IF NOT EXISTS automation_actions_root
           ON automation_actions(root_id, kind, status);
         CREATE TABLE IF NOT EXISTS automation_revocations (
           scope_kind    TEXT NOT NULL CHECK(scope_kind IN ('provider','target')),
           scope_value   TEXT NOT NULL,
           reason        TEXT NOT NULL DEFAULT '',
           revoked_at    INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY(scope_kind, scope_value)
         );",
    )
}

/// H4 v8: vincula la acción con su Encargo y hace única cada intención por incidente.
pub fn migrate_h4(conn: &Connection) -> rusqlite::Result<()> {
    db::add_columns(
        conn,
        "automation_actions",
        &[("encargo_id", "INTEGER"), ("operation", "TEXT"), ("idempotency_key", "TEXT")],
    )?;
    conn.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS automation_actions_idempotency
           ON automation_actions(root_id, idempotency_key) WHERE idempotency_key IS NOT NULL;",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRoot {
    pub root_id: String,
    pub project: String,
    pub incident_key: String,
    pub objective: String,
    pub policy: String,
    pub auth_rev: i64,
    pub status: String,
    pub repairs_used: i64,
    pub staging_deploys_used: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutomationAction {
    pub id: i64,
    pub root_id: String,
    pub kind: String,
    pub provider: String,
    pub target_key: String,
    pub head_sha: Option<String>,
    pub intent_json: String,
    pub status: String,
    pub observed: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutomationStatus {
    pub global_paused: bool,
    pub halted: bool,
    pub revocations: Vec<AutomationRevocation>,
    pub roots: Vec<AutomationRoot>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRevocation {
    pub scope_kind: String,
    pub scope_value: String,
    pub reason: String,
    pub revoked_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReserveRequest {
    pub project: String,
    pub incident_key: String,
    pub objective: Option<String>,
    pub policy: Option<String>,
    pub kind: String,
    pub provider: String,
    pub target_key: String,
    pub head_sha: Option<String>,
    pub intent_json: String,
}

fn bounded(name: &str, value: &str, max: usize) -> CmdResult<()> {
    if value.chars().count() > max || value.chars().any(char::is_control) {
        return Err(format!("automation_invalid_field: {name} supera {max} caracteres o contiene caracteres de control"));
    }
    Ok(())
}

fn validate_request(req: &ReserveRequest) -> CmdResult<()> {
    if !KINDS.contains(&req.kind.as_str()) {
        return Err("tipo de acción automática no válido".into());
    }
    bounded("incidentKey", &req.incident_key, MAX_KEY)?;
    bounded("provider", &req.provider, MAX_PROVIDER)?;
    bounded("targetKey", &req.target_key, MAX_KEY)?;
    bounded("objective", req.objective.as_deref().unwrap_or(""), MAX_TEXT)?;
    if let Some(policy) = &req.policy {
        if policy.is_empty() || policy.len() > MAX_PROVIDER
            || !policy.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-' | b'.'))
        {
            return Err("automation_invalid_field: policy no válida".into());
        }
    }
    if let Some(sha) = &req.head_sha {
        if sha.is_empty() || sha.len() > MAX_SHA || !sha.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')) {
            return Err("automation_invalid_field: headSha no válido".into());
        }
    }
    if req.intent_json.len() > MAX_INTENT {
        return Err(format!("automation_invalid_field: intentJson supera {MAX_INTENT} bytes"));
    }
    Ok(())
}

pub fn is_global_paused(conn: &Connection) -> CmdResult<bool> {
    Ok(db::get_setting(conn, GLOBAL_PAUSE_KEY)
        .map_err(err)?
        .as_deref()
        == Some("1"))
}

/// Persiste el kill-switch global en SQLite antes de acusar recibo (AU-05).
pub fn set_global_paused(conn: &Connection, paused: bool) -> CmdResult<bool> {
    if !paused && is_halted(conn)? {
        return Err("work_halted: Detener está activo; reanuda desde Detener".into());
    }
    db::set_setting(conn, GLOBAL_PAUSE_KEY, if paused { "1" } else { "0" }).map_err(err)?;
    Ok(paused)
}

/// Detener: ni sesiones, ni cola, ni automatizaciones hasta reanudar. Persiste entre reinicios.
pub fn is_halted(conn: &Connection) -> CmdResult<bool> {
    Ok(db::get_setting(conn, HALT_KEY).map_err(err)?.as_deref() == Some("1"))
}

/// Puerta de todo turno nuevo: la aplican la reserva, el despacho y la dirección de turnos.
pub fn ensure_not_halted(conn: &Connection) -> CmdResult<()> {
    if is_halted(conn)? {
        return Err("work_halted: Detener está activo; reanuda para volver a enviar".into());
    }
    Ok(())
}

const HALT_BUDGET: Duration = Duration::from_secs(8);

/// Ordena el envío al proveedor y la activación de Detener. La generación invalida
/// las reservas anteriores incluso si se reanuda antes de que llegue su despacho.
#[derive(Default)]
pub(crate) struct DispatchGate {
    wire: RwLock<()>,
    generation: AtomicU64,
    transition: Mutex<()>,
}

impl DispatchGate {
    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Relaxed)
    }

    pub fn enter(&self, db: &Mutex<Connection>, generation: u64) -> CmdResult<RwLockReadGuard<'_, ()>> {
        let wire = self.wire.read().map_err(err)?;
        self.ensure_generation(&*db.lock().map_err(err)?, generation)?;
        Ok(wire)
    }

    pub(crate) fn enter_stop_effect(&self, generation: u64, deadline: Instant) -> CmdResult<RwLockReadGuard<'_, ()>> {
        let wire = lock_until(deadline, || self.wire.try_read(), "la generación de Detener está cambiando")?;
        if self.generation() != generation || Instant::now() >= deadline {
            return Err("ha vencido la orden de detener la integración".into());
        }
        Ok(wire)
    }

    pub fn ensure_generation(&self, conn: &Connection, generation: u64) -> CmdResult<()> {
        ensure_not_halted(conn)?;
        if self.generation() != generation {
            return Err("work_halted: Detener canceló este envío; vuelve a enviarlo si procede".into());
        }
        Ok(())
    }

    pub(crate) fn set_halted(&self, db: &Mutex<Connection>, halted: bool, deadline: Instant) -> CmdResult<(bool, Vec<crate::runs::LiveRun>)> {
        let _wire = lock_until(deadline, || self.wire.try_write(), "hay un envío bloqueado")?;
        let mut conn = lock_until(deadline, || db.try_lock(), "la base de datos está ocupada")?;
        let transition = set_halted(&mut conn, halted)?;
        if halted {
            self.generation.fetch_add(1, Ordering::Relaxed);
        }
        Ok(transition)
    }
}

pub(crate) fn lock_until<T>(deadline: Instant, try_lock: impl Fn() -> TryLockResult<T>, detail: &str) -> CmdResult<T> {
    loop {
        match try_lock() {
            Ok(guard) => return Ok(guard),
            Err(TryLockError::Poisoned(e)) => return Err(err(e)),
            Err(TryLockError::WouldBlock) => {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(format!("no se pudo cambiar Detener en el plazo: {detail}"));
                }
                std::thread::sleep(left.min(Duration::from_millis(5)));
            }
        }
    }
}

/// Persiste Detener y la pausa de automatizaciones en una transacción. Devuelve si las
/// automatizaciones quedan en pausa: al reanudar siguen así si ya lo estaban o si hay
/// efectos externos inciertos, que exigen revisarse en Control.
pub(crate) fn set_halted(conn: &mut Connection, halted: bool) -> CmdResult<(bool, Vec<crate::runs::LiveRun>)> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let was = is_halted(&tx)?;
    let mut paused = is_global_paused(&tx)?;
    let mut initial_runs = Vec::new();
    if halted {
        if !was {
            db::set_setting(&tx, HALT_PREVIOUS_PAUSE_KEY, if paused { "1" } else { "0" }).map_err(err)?;
        }
        paused = true;
        initial_runs = crate::runs::pause_live(&tx)?;
    } else if was {
        let previous = db::get_setting(&tx, HALT_PREVIOUS_PAUSE_KEY).map_err(err)?.as_deref() == Some("1");
        let uncertain: bool = tx
            .query_row("SELECT EXISTS(SELECT 1 FROM automation_actions WHERE status = 'uncertain')", [], |r| r.get(0))
            .map_err(err)?;
        paused = previous || uncertain;
    }
    db::set_setting(&tx, HALT_KEY, if halted { "1" } else { "0" }).map_err(err)?;
    db::set_setting(&tx, GLOBAL_PAUSE_KEY, if paused { "1" } else { "0" }).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok((paused, initial_runs))
}

pub fn revoke_scope(conn: &Connection, scope_kind: &str, scope_value: &str, reason: &str) -> CmdResult<()> {
    if !matches!(scope_kind, "provider" | "target") {
        return Err("ámbito de revocación no válido (usa provider o target)".into());
    }
    let value = scope_value.trim();
    if value.is_empty() {
        return Err("el destino o proveedor a revocar no puede estar vacío".into());
    }
    bounded("scopeValue", value, MAX_KEY)?;
    if reason.chars().count() > MAX_TEXT {
        return Err(format!("automation_invalid_field: reason supera {MAX_TEXT} caracteres"));
    }
    conn.execute(
        "INSERT INTO automation_revocations(scope_kind, scope_value, reason)
         VALUES(?1, ?2, ?3)
         ON CONFLICT(scope_kind, scope_value) DO UPDATE SET reason = excluded.reason, revoked_at = unixepoch()",
        params![scope_kind, value, reason.trim()],
    )
    .map_err(err)?;
    Ok(())
}

pub fn cancel_incident(conn: &mut Connection, project: &str, incident_key: &str) -> CmdResult<bool> {
    let incident_key = incident_key.trim();
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let root_id: Option<String> = tx
        .query_row(
            "SELECT root_id FROM automation_roots WHERE project = ?1 AND incident_key = ?2",
            params![project, incident_key],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    let Some(root_id) = root_id else {
        tx.commit().map_err(err)?;
        return Ok(false);
    };
    tx.execute(
        "UPDATE automation_roots SET status = 'cancelled', updated_at = unixepoch() WHERE root_id = ?1",
        [&root_id],
    )
    .map_err(err)?;
    // Solo cancela reservas aún no despachadas; acciones `running`/`uncertain` requieren reconciliación.
    tx.execute(
        "UPDATE automation_actions SET status = 'cancelled', updated_at = unixepoch()
         WHERE root_id = ?1 AND status = 'reserved'",
        [&root_id],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(true)
}

/// Reserva atómicamente una acción automática bajo `automationRootId` (AU-04..05).
/// Un nuevo `head_sha` jamás reinicia los contadores del incidente.
pub fn reserve_action(conn: &mut Connection, req: ReserveRequest, resolved_project: &str) -> CmdResult<AutomationAction> {
    if !KINDS.contains(&req.kind.as_str()) {
        return Err("tipo de acción automática no válido".into());
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let action = reserve_in_tx(&tx, &req, resolved_project)?;
    tx.commit().map_err(err)?;
    Ok(action)
}

/// Operación externa de un Encargo. `intent` es el hash de todo lo que define el efecto.
pub struct OperationRef<'a> {
    pub encargo_id: i64,
    pub operation: &'a str,
    pub intent: &'a str,
}

/// Como `reserve_action`, pero idempotente: si la última acción de la operación es esta misma
/// intención y no falló ni se canceló, la devuelve sin reservar otra.
pub fn reserve_operation(conn: &mut Connection, req: ReserveRequest, resolved_project: &str, op: &OperationRef) -> CmdResult<AutomationAction> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let latest: Option<(i64, String, String)> = tx
        .query_row(
            "SELECT id, idempotency_key, status FROM automation_actions WHERE encargo_id = ?1 AND operation = ?2 ORDER BY id DESC LIMIT 1",
            params![op.encargo_id, op.operation],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?;
    if let Some((id, key, status)) = latest {
        // La clave es `{intent}-{n}`: compara la intención exacta, nunca por prefijo.
        let same_intent = key.rsplit_once('-').is_some_and(|(intent, _)| intent == op.intent);
        if same_intent && !matches!(status.as_str(), "failed" | "cancelled") {
            return read_action(&tx, id);
        }
    }
    let (total, used): (i64, i64) = tx
        .query_row(
            "SELECT count(*), coalesce(sum(status != 'cancelled'), 0) FROM automation_actions WHERE encargo_id = ?1 AND operation = ?2",
            params![op.encargo_id, op.operation],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(err)?;
    if used >= MAX_ATTEMPTS_PER_OPERATION {
        return Err(format!("automation_budget_exhausted: máximo {MAX_ATTEMPTS_PER_OPERATION} intentos de {} por encargo", op.operation));
    }
    let action = reserve_in_tx(&tx, &req, resolved_project)?;
    tx.execute(
        "UPDATE automation_actions SET encargo_id = ?2, operation = ?3, idempotency_key = ?4 WHERE id = ?1",
        params![action.id, op.encargo_id, op.operation, format!("{}-{}", op.intent, total + 1)],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(action)
}

fn reserve_in_tx(tx: &Connection, req: &ReserveRequest, resolved_project: &str) -> CmdResult<AutomationAction> {
    validate_request(req)?;
    let incident = req.incident_key.trim();
    let provider = req.provider.trim();
    let target = req.target_key.trim();
    if incident.is_empty() || provider.is_empty() || target.is_empty() || req.intent_json.trim().is_empty() {
        return Err("incidente, proveedor, target e intención son obligatorios".into());
    }
    if is_global_paused(tx)? {
        return Err("automation_global_paused: las automatizaciones del perfil están pausadas".into());
    }
    let revoked: Option<String> = tx
        .query_row(
            "SELECT scope_kind || ':' || scope_value FROM automation_revocations
             WHERE (scope_kind = 'provider' AND scope_value = ?1)
                OR (scope_kind = 'target' AND scope_value = ?2)
             LIMIT 1",
            params![provider, target],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(scope) = revoked {
        return Err(format!("automation_revoked: ámbito revocado ({scope})"));
    }

    let existing_root: Option<(String, String)> = tx
        .query_row(
            "SELECT root_id, status FROM automation_roots WHERE project = ?1 AND incident_key = ?2",
            params![resolved_project, incident],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;

    let root_id = match existing_root {
        Some((root_id, status)) => {
            if status != "active" {
                return Err(format!("automation_incident_{status}: el incidente no admite nuevas acciones"));
            }
            root_id
        }
        None => {
            let root_id = uuid::Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO automation_roots(root_id, project, incident_key, objective, policy)
                 VALUES(?1, ?2, ?3, ?4, ?5)",
                params![
                    root_id,
                    resolved_project,
                    incident,
                    req.objective.as_deref().unwrap_or(""),
                    req.policy.as_deref().unwrap_or("manual"),
                ],
            )
            .map_err(err)?;
            root_id
        }
    };

    // Comprobar si hay alguna acción incierta sin reconciliar en el mismo incidente/target.
    let uncertain: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM automation_actions WHERE root_id = ?1 AND status = 'uncertain')",
            [&root_id],
            |r| r.get(0),
        )
        .map_err(err)?;
    if uncertain {
        return Err("automation_uncertain_pending: concilia el estado incierto antes de reintentar".into());
    }

    // Presupuesto duro por incidente (no se rearma por nuevo head_sha).
    if req.kind == "repair" {
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM automation_actions
                 WHERE root_id = ?1 AND kind = 'repair' AND status != 'cancelled'",
                [&root_id],
                |r| r.get(0),
            )
            .map_err(err)?;
        if count >= MAX_REPAIRS_PER_INCIDENT {
            return Err(format!(
                "automation_budget_exhausted: máximo {MAX_REPAIRS_PER_INCIDENT} reparaciones por incidente"
            ));
        }
    } else if req.kind == "staging_deploy" {
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM automation_actions
                 WHERE root_id = ?1 AND kind = 'staging_deploy' AND status != 'cancelled'",
                [&root_id],
                |r| r.get(0),
            )
            .map_err(err)?;
        if count >= MAX_STAGING_DEPLOYS_PER_INCIDENT {
            return Err(format!(
                "automation_budget_exhausted: máximo {MAX_STAGING_DEPLOYS_PER_INCIDENT} deploys automáticos en staging por incidente"
            ));
        }
    }

    let inserted = tx.execute(
        "INSERT INTO automation_actions(root_id, kind, provider, target_key, head_sha, intent_json, status)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, 'reserved')",
        params![root_id, req.kind, provider, target, req.head_sha, req.intent_json],
    );
    if let Err(rusqlite::Error::SqliteFailure(code, _)) = inserted {
        // Solo el índice único de destino activo significa «ocupado»; un CHECK o NOT NULL es otro error.
        if code.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE {
            return Err("automation_target_busy: ya existe una mutación activa o incierta en este destino".into());
        }
        return Err(err(rusqlite::Error::SqliteFailure(code, None)));
    }
    inserted.map_err(err)?;
    read_action(tx, tx.last_insert_rowid())
}

pub fn reconcile_action(conn: &Connection, action_id: i64, status: &str, observed: Option<&str>) -> CmdResult<AutomationAction> {
    if !TERMINAL_OR_UNCERTAIN.contains(&status) && status != "running" {
        return Err("estado de reconciliación no válido".into());
    }
    let observed: Option<String> = observed.map(|o| o.chars().take(MAX_OBSERVED).collect());
    let observed = observed.as_deref();
    let cur = read_action(conn, action_id)?;
    // Máquina de estados estricta: nunca reembolsar presupuesto (running/failed/succeeded/uncertain -> cancelled)
    // ni resucitar estados terminales (cancelled/failed/succeeded -> running).
    let allowed = matches!(
        (cur.status.as_str(), status),
        ("reserved", "running" | "cancelled" | "failed" | "uncertain")
            | ("running", "succeeded" | "failed" | "uncertain")
            | ("uncertain", "succeeded" | "failed")
    );
    if !allowed {
        return Err(format!(
            "automation_transition_denied: transición no permitida ({} -> {status})",
            cur.status
        ));
    }
    if status == "running" {
        if is_global_paused(conn)? {
            return Err("automation_global_paused: kill-switch activo; no se puede pasar a running".into());
        }
        let root_status: String = conn
            .query_row(
                "SELECT status FROM automation_roots WHERE root_id = ?1",
                [&cur.root_id],
                |r| r.get(0),
            )
            .map_err(err)?;
        if root_status != "active" {
            return Err(format!("automation_incident_{root_status}: incidente no activo"));
        }
        let revoked: Option<String> = conn
            .query_row(
                "SELECT scope_kind || ':' || scope_value FROM automation_revocations
                 WHERE (scope_kind = 'provider' AND scope_value = ?1)
                    OR (scope_kind = 'target' AND scope_value = ?2)
                 LIMIT 1",
                params![cur.provider, cur.target_key],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        if let Some(scope) = revoked {
            return Err(format!("automation_revoked: ámbito revocado ({scope})"));
        }
    }
    let updated = conn
        .execute(
            "UPDATE automation_actions SET status = ?2, observed = ?3, updated_at = unixepoch()
             WHERE id = ?1 AND status = ?4",
            params![action_id, status, observed, cur.status],
        )
        .map_err(err)?;
    if updated != 1 {
        return Err("automation_concurrent_state_change: el estado cambió antes de reconciliar".into());
    }
    read_action(conn, action_id)
}

pub(crate) fn read_action(conn: &Connection, id: i64) -> CmdResult<AutomationAction> {
    conn.query_row(
        "SELECT id, root_id, kind, provider, target_key, head_sha, intent_json, status, observed, created_at, updated_at
         FROM automation_actions WHERE id = ?1",
        [id],
        |r| {
            Ok(AutomationAction {
                id: r.get(0)?,
                root_id: r.get(1)?,
                kind: r.get(2)?,
                provider: r.get(3)?,
                target_key: r.get(4)?,
                head_sha: r.get(5)?,
                intent_json: r.get(6)?,
                status: r.get(7)?,
                observed: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "acción automática no encontrada".into())
}

pub fn status(conn: &Connection, project: Option<&str>) -> CmdResult<AutomationStatus> {
    let global_paused = is_global_paused(conn)?;
    let mut rev_stmt = conn
        .prepare("SELECT scope_kind, scope_value, reason, revoked_at FROM automation_revocations ORDER BY revoked_at DESC")
        .map_err(err)?;
    let revocations = rev_stmt
        .query_map([], |r| {
            Ok(AutomationRevocation {
                scope_kind: r.get(0)?,
                scope_value: r.get(1)?,
                reason: r.get(2)?,
                revoked_at: r.get(3)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;

    let mut root_stmt = conn
        .prepare(
            "SELECT r.root_id, r.project, r.incident_key, r.objective, r.policy, r.auth_rev, r.status,
                    (SELECT COUNT(*) FROM automation_actions a WHERE a.root_id = r.root_id AND a.kind = 'repair' AND a.status != 'cancelled'),
                    (SELECT COUNT(*) FROM automation_actions a WHERE a.root_id = r.root_id AND a.kind = 'staging_deploy' AND a.status != 'cancelled'),
                    r.created_at, r.updated_at
             FROM automation_roots r
             WHERE (?1 IS NULL OR r.project = ?1)
             ORDER BY r.updated_at DESC",
        )
        .map_err(err)?;
    let roots = root_stmt
        .query_map([project], |r| {
            Ok(AutomationRoot {
                root_id: r.get(0)?,
                project: r.get(1)?,
                incident_key: r.get(2)?,
                objective: r.get(3)?,
                policy: r.get(4)?,
                auth_rev: r.get(5)?,
                status: r.get(6)?,
                repairs_used: r.get(7)?,
                staging_deploys_used: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;

    Ok(AutomationStatus { global_paused, halted: is_halted(conn)?, revocations, roots })
}

#[tauri::command]
pub fn automation_status(app: AppHandle, project: Option<String>) -> CmdResult<AutomationStatus> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = match project.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => Some(workspace::project_path(&conn, p)?),
        None => None,
    };
    status(&conn, project.as_deref())
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KillSwitchReport {
    pub paused: bool,
    pub results: Vec<crate::integrations::operations::StopResult>,
}

/// AU-05: persiste la pausa global y devuelve el informe estructurado por integración.
#[tauri::command]
pub async fn automation_kill_switch(app: AppHandle, paused: bool) -> CmdResult<KillSwitchReport> {
    tauri::async_runtime::spawn_blocking(move || {
        set_global_paused(&*app.state::<AppState>().db.lock().map_err(err)?, paused)?;
        let results = if paused {
            crate::integrations::operations::stop_all(&app, None, "kill-switch global")
        } else {
            Vec::new()
        };
        Ok(KillSwitchReport { paused, results })
    })
    .await
    .map_err(err)?
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HaltReport {
    pub halted: bool,
    pub automations_paused: bool,
    pub runs: Vec<crate::runs::StoppedRun>,
    pub results: Vec<crate::integrations::operations::StopResult>,
}

/// Persiste el bloqueo de envíos antes de parar sesiones e integraciones en paralelo.
#[tauri::command]
pub async fn work_halt(app: AppHandle, halted: bool) -> CmdResult<HaltReport> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let gate = &state.dispatch_gate;
        let _transition = gate.transition.try_lock().map_err(|_| "Detener o Reanudar ya está en curso")?;
        let deadline = Instant::now() + HALT_BUDGET;
        let (automations_paused, initial_runs) = gate.set_halted(&state.db, halted, deadline)?;
        let (runs, results) = if halted {
            std::thread::scope(|s| {
                let integrations = s.spawn(|| {
                    crate::integrations::operations::stop_all_until(&app, None, "detener todo", deadline, Some(gate.generation()))
                });
                let ephemeral = s.spawn(|| state.codex.stop_ephemeral(deadline));
                let runs = crate::runs::stop_live(&app, deadline, initial_runs)?;
                let mut results = integrations.join().map_err(|_| "fallo interno al detener integraciones".to_string())?;
                match ephemeral.join().map_err(|_| "fallo interno al detener Codex".to_string())? {
                    Ok(report) if report != crate::integrations::StopReport::default() => {
                        let error = (report.uncertain != 0).then(|| "Codex no confirmó la parada de todos los turnos internos".into());
                        results.push(crate::integrations::operations::StopResult { id: "codex", report: Some(report), error });
                    }
                    Ok(_) => {}
                    Err(error) => results.push(crate::integrations::operations::StopResult { id: "codex", report: None, error: Some(error) }),
                }
                Ok::<_, String>((runs, results))
            })?
        } else {
            crate::runs::wake_queue(&app);
            (Vec::new(), Vec::new())
        };
        crate::tasks::changed(&app);
        Ok(HaltReport { halted, automations_paused, runs, results })
    })
    .await
    .map_err(err)?
}

/// AU-05: primero persiste la pausa y después detiene todas las integraciones.
#[tauri::command]
pub async fn automation_set_global_paused(app: AppHandle, paused: bool) -> CmdResult<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        set_global_paused(&*app.state::<AppState>().db.lock().map_err(err)?, paused)?;
        if paused {
            let pending: Vec<_> = crate::integrations::operations::stop_all(&app, None, "kill-switch global")
                .into_iter()
                .filter_map(|r| r.error.map(|e| format!("{}: {e}", r.id)))
                .collect();
            if !pending.is_empty() {
                return Err(format!("automation_stop_unconfirmed: la pausa está activa, pero no confirmaron la parada {}", pending.join("; ")));
            }
        }
        Ok(paused)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn automation_revoke(app: AppHandle, scope_kind: String, scope_value: String, reason: Option<String>) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let reason = reason.unwrap_or_default();
        revoke_scope(&*app.state::<AppState>().db.lock().map_err(err)?, &scope_kind, &scope_value, &reason)?;
        if scope_kind == "provider" {
            crate::integrations::operations::stop_all(&app, Some(scope_value.trim()), &reason);
        }
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn automation_cancel_incident(app: AppHandle, project: String, incident_key: String) -> CmdResult<bool> {
    let state = app.state::<AppState>();
    let mut conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    cancel_incident(&mut conn, &project, &incident_key)
}

#[tauri::command]
pub fn automation_reserve(app: AppHandle, req: ReserveRequest) -> CmdResult<AutomationAction> {
    let state = app.state::<AppState>();
    let mut conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &req.project)?;
    reserve_action(&mut conn, req, &project)
}

#[tauri::command]
pub fn automation_reconcile(
    app: AppHandle,
    action_id: i64,
    status: String,
    observed: Option<String>,
) -> CmdResult<AutomationAction> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    reconcile_action(&conn, action_id, &status, observed.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(incident: &str, kind: &str, target: &str, sha: &str) -> ReserveRequest {
        ReserveRequest {
            project: "/repo/a".into(),
            incident_key: incident.into(),
            objective: Some("PR #73 CI".into()),
            policy: Some("auto_bounded".into()),
            kind: kind.into(),
            provider: "github".into(),
            target_key: target.into(),
            head_sha: Some(sha.into()),
            intent_json: r#"{"op":"autofix"}"#.into(),
        }
    }

    #[test]
    fn incident_budget_caps_repairs_at_3_even_when_head_sha_changes_and_staging_at_2() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let mut root_id = None;
        for (i, sha) in ["sha-1", "sha-2", "sha-3"].into_iter().enumerate() {
            let a = reserve_action(&mut conn, req("pr-73", "repair", "pr-73-branch", sha), "/repo/a").unwrap();
            if let Some(prev) = &root_id {
                assert_eq!(&a.root_id, prev, "debe reutilizar el mismo automationRootId");
            } else {
                root_id = Some(a.root_id.clone());
            }
            // Mientras está reservado/en curso, no se admite otra mutación sobre el mismo target.
            let busy = reserve_action(&mut conn, req("pr-73", "repair", "pr-73-branch", sha), "/repo/a").unwrap_err();
            if i < 2 {
                assert!(busy.starts_with("automation_target_busy:"), "{busy}");
            } else {
                assert!(busy.starts_with("automation_budget_exhausted:"), "{busy}");
            }
            reconcile_action(&conn, a.id, "failed", Some(&format!("attempt {}", i + 1))).unwrap();
        }
        // El 4º intento con un nuevo SHA debe rechazarse: el nuevo SHA no rearma el contador.
        let fourth = reserve_action(&mut conn, req("pr-73", "repair", "pr-73-branch", "sha-4"), "/repo/a").unwrap_err();
        assert!(fourth.starts_with("automation_budget_exhausted:"), "{fourth}");

        // Staging deploys: máximo 2 por incidente.
        for sha in ["sha-a", "sha-b"] {
            let d = reserve_action(&mut conn, req("pr-73", "staging_deploy", "coolify-staging", sha), "/repo/a").unwrap();
            reconcile_action(&conn, d.id, "failed", None).unwrap();
        }
        let third_deploy = reserve_action(&mut conn, req("pr-73", "staging_deploy", "coolify-staging", "sha-c"), "/repo/a").unwrap_err();
        assert!(third_deploy.starts_with("automation_budget_exhausted:"), "{third_deploy}");

        let st = status(&conn, Some("/repo/a")).unwrap();
        assert_eq!(st.roots.len(), 1);
        assert_eq!(st.roots[0].repairs_used, 3);
        assert_eq!(st.roots[0].staging_deploys_used, 2);
    }

    #[test]
    fn kill_switch_revocation_cancellation_and_uncertain_block_new_reservations() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();

        // 1. Estado incierto bloquea reintento a ciegas hasta reconciliarse.
        let a1 = reserve_action(&mut conn, req("inc-1", "external_mutation", "dns-zone-1", "s1"), "/repo/a").unwrap();
        reconcile_action(&conn, a1.id, "uncertain", Some("timeout")).unwrap();
        let blocked_uncertain = reserve_action(&mut conn, req("inc-1", "external_mutation", "dns-zone-2", "s1"), "/repo/a").unwrap_err();
        assert!(blocked_uncertain.starts_with("automation_uncertain_pending:"), "{blocked_uncertain}");
        reconcile_action(&conn, a1.id, "succeeded", Some("verified-after-read")).unwrap();

        // 2. Kill-switch global persistido bloquea toda reserva nueva.
        assert!(set_global_paused(&conn, true).unwrap());
        let paused = reserve_action(&mut conn, req("inc-2", "repair", "t2", "s2"), "/repo/a").unwrap_err();
        assert!(paused.starts_with("automation_global_paused:"), "{paused}");
        assert!(!set_global_paused(&conn, false).unwrap());

        // 3. Revocación de proveedor/destino bloquea reservas para ese ámbito.
        revoke_scope(&conn, "provider", "github", "token rotado").unwrap();
        let revoked = reserve_action(&mut conn, req("inc-2", "repair", "t2", "s2"), "/repo/a").unwrap_err();
        assert!(revoked.starts_with("automation_revoked:"), "{revoked}");

        // 4. Cancelación de incidente marca cancelado y bloquea reservas futuras.
        assert!(cancel_incident(&mut conn, "/repo/a", "inc-1").unwrap());
        let mut r = req("inc-1", "repair", "t3", "s3");
        r.provider = "coolify".into();
        let cancelled = reserve_action(&mut conn, r, "/repo/a").unwrap_err();
        assert!(cancelled.starts_with("automation_incident_cancelled:"), "{cancelled}");
    }

    #[test]
    fn halt_pauses_automations_and_resume_restores_the_previous_pause() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        assert!(set_halted(&mut conn, true).unwrap().0);
        assert!(is_halted(&conn).unwrap() && is_global_paused(&conn).unwrap());
        assert!(status(&conn, None).unwrap().halted);
        assert!(ensure_not_halted(&conn).unwrap_err().starts_with("work_halted:"));
        let bypass = set_global_paused(&conn, false).unwrap_err();
        assert!(bypass.starts_with("work_halted:"), "{bypass}");
        // Repetir Detener no pisa el estado al que hay que volver.
        assert!(set_halted(&mut conn, true).unwrap().0);
        assert!(!set_halted(&mut conn, false).unwrap().0);
        assert!(!is_halted(&conn).unwrap() && !is_global_paused(&conn).unwrap());

        // Si ya estaban en pausa, reanudar el trabajo no las reanuda.
        set_global_paused(&conn, true).unwrap();
        set_halted(&mut conn, true).unwrap();
        assert!(set_halted(&mut conn, false).unwrap().0);
        set_global_paused(&conn, false).unwrap();

        // Un efecto incierto exige revisión antes de volver a automatizar.
        let action = reserve_action(&mut conn, req("inc-h", "external_mutation", "dns", "s"), "/repo/a").unwrap();
        reconcile_action(&conn, action.id, "uncertain", Some("timeout")).unwrap();
        set_halted(&mut conn, true).unwrap();
        assert!(set_halted(&mut conn, false).unwrap().0);
        assert!(!is_halted(&conn).unwrap());
    }
}

#[cfg(test)]
#[path = "../tests/seguridad_adjuntos_auto/automation.rs"]
mod seguridad_adjuntos_auto;
