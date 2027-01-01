//! H3 · Contrato de admisión, supervisión, presupuestos, aislamiento (`sbx` fail-closed)
//! y relevos ante cuota (`quota_policy` + `handoff_tx`).
//!
//! Principio rector: Jev y el PM proponen; este módulo del runtime Rust es la autoridad
//! exclusiva que admite o bloquea. Ninguna skill, subagente ni propuesta puede elevar privilegios.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, sandbox, workspace, AppState, CmdResult};

pub const DEFAULT_INTERVENTION_THRESHOLD_PCT: i64 = 25;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EncargoEvent {
    pub id: i64,
    pub encargo_id: i64,
    pub project: String,
    pub stage: String,
    pub status: String,
    pub detail: String,
    pub actor: String,
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BudgetStatus {
    pub project: String,
    pub encargo_id: Option<i64>,
    pub spent_cents: i64,
    pub estimated_cents: i64,
    pub max_budget_cents: Option<i64>,
    pub tokens_in: i64,
    pub tokens_cached: i64,
    pub tokens_out: i64,
    pub intervention_threshold_pct: i64,
    pub intervention_required: bool,
    pub budget_exceeded: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdmissionRequest {
    pub encargo_id: i64,
    pub project: String,
    pub role: String,
    pub read_only: bool,
    pub checkout_path: String,
    pub risk_profile: String,
    pub isolation_mode: String, // "worktree" | "shared_readonly" | "sandbox"
    pub requested_permission_ceiling: String, // "readonly" | "ask" | "auto" | "full"
    pub allowed_permission_ceiling: String,
    pub estimated_cents: i64,
    pub max_budget_cents: Option<i64>,
    pub approval_granted: bool,
    pub kill_switch_active: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdmissionDecision {
    pub admitted: bool,
    pub status: String,
    pub reason: String,
    pub intervention_required: bool,
    pub sandbox_blocked: bool,
    pub budget: BudgetStatus,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaRelayPlan {
    pub can_auto_relay: bool,
    pub action: String, // "relay_verified_checkpoint" | "escalate_pulso" | "wait_quota"
    pub from_provider: String,
    pub to_provider: Option<String>,
    pub reason: String,
    pub preserves_permission_ceiling: bool,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSupervisionSnapshot {
    pub project: String,
    pub jev_autonomy_mode: String,
    pub sandbox: sandbox::SandboxDiagnostics,
    pub budget: BudgetStatus,
    pub recent_events: Vec<EncargoEvent>,
    pub active_envelopes: i64,
    pub blocked_envelopes: i64,
}

fn permission_rank(mode: &str) -> u8 {
    match mode {
        "readonly" => 0,
        "ask" => 1,
        "auto" => 2,
        "full" => 3,
        _ => 1,
    }
}

/// Registra una transición persistente en `encargo_events` (Intención → Encargo → Admisión → Ejecución → Relevo → Evidencias → Entrega).
pub fn record_stage_event(
    conn: &Connection,
    encargo_id: i64,
    project: &str,
    stage: &str,
    status: &str,
    detail: &str,
    actor: &str,
) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO encargo_events (encargo_id, project, stage, status, detail, actor)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![encargo_id, project, stage, status, detail, actor],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_encargo_events(
    conn: &Connection,
    project: &str,
    encargo_id: Option<i64>,
    limit: i64,
) -> rusqlite::Result<Vec<EncargoEvent>> {
    let lim = limit.clamp(1, 200);
    let mut out = Vec::new();
    if let Some(eid) = encargo_id {
        let mut stmt = conn.prepare(
            "SELECT id, encargo_id, project, stage, status, detail, actor, created_at
             FROM encargo_events
             WHERE project = ?1 AND encargo_id = ?2
             ORDER BY id DESC LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![project, eid, lim], row_to_event)?;
        for r in rows {
            out.push(r?);
        }
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, encargo_id, project, stage, status, detail, actor, created_at
             FROM encargo_events
             WHERE project = ?1
             ORDER BY id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![project, lim], row_to_event)?;
        for r in rows {
            out.push(r?);
        }
    }
    Ok(out)
}

fn row_to_event(r: &rusqlite::Row<'_>) -> rusqlite::Result<EncargoEvent> {
    Ok(EncargoEvent {
        id: r.get(0)?,
        encargo_id: r.get(1)?,
        project: r.get(2)?,
        stage: r.get(3)?,
        status: r.get(4)?,
        detail: r.get(5)?,
        actor: r.get(6)?,
        created_at: r.get(7)?,
    })
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BudgetUsageEntry {
    pub project: String,
    pub encargo_id: Option<i64>,
    pub run_id: Option<i64>,
    pub provider: String,
    pub tokens_in: i64,
    pub tokens_cached: i64,
    pub tokens_out: i64,
    pub cost_cents: i64,
    pub estimated_cents: i64,
}

/// Registra consumo real de tokens y coste en `budget_ledger`.
#[allow(dead_code)]
pub fn record_budget_usage(conn: &Connection, entry: &BudgetUsageEntry) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO budget_ledger
         (project, encargo_id, run_id, provider, tokens_in, tokens_cached, tokens_out, cost_cents, estimated_cents)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            entry.project,
            entry.encargo_id,
            entry.run_id,
            entry.provider,
            entry.tokens_in.max(0),
            entry.tokens_cached.max(0),
            entry.tokens_out.max(0),
            entry.cost_cents.max(0),
            entry.estimated_cents.max(0)
        ],
    )?;
    Ok(conn.last_insert_rowid())
}

/// Evalúa el presupuesto real y el umbral configurable de intervención (+25 % por defecto).
/// Invariante OA §8.5: el umbral de intervención NUNCA autoriza superar un presupuesto aprobado.
pub fn evaluate_budget(
    conn: &Connection,
    project: &str,
    encargo_id: Option<i64>,
    estimated_cents_override: i64,
    max_budget_cents_override: Option<i64>,
    threshold_pct: i64,
) -> rusqlite::Result<BudgetStatus> {
    let (spent_cents, est_sum, tokens_in, tokens_cached, tokens_out): (i64, i64, i64, i64, i64) =
        if let Some(eid) = encargo_id {
            conn.query_row(
                "SELECT COALESCE(SUM(cost_cents),0), COALESCE(MAX(estimated_cents),0),
                        COALESCE(SUM(tokens_in),0), COALESCE(SUM(tokens_cached),0), COALESCE(SUM(tokens_out),0)
                 FROM budget_ledger WHERE project = ?1 AND encargo_id = ?2",
                params![project, eid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )?
        } else {
            conn.query_row(
                "SELECT COALESCE(SUM(cost_cents),0), COALESCE(SUM(estimated_cents),0),
                        COALESCE(SUM(tokens_in),0), COALESCE(SUM(tokens_cached),0), COALESCE(SUM(tokens_out),0)
                 FROM budget_ledger WHERE project = ?1",
                params![project],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )?
        };

    let policy_max: Option<i64> = conn
        .query_row(
            "SELECT max_budget_cents FROM engineering_autonomy_policies WHERE project = ?1 LIMIT 1",
            params![project],
            |r| r.get::<_, Option<i64>>(0),
        )
        .optional()?
        .flatten();

    let max_budget_cents = match (max_budget_cents_override, policy_max) {
        (Some(req_cap), Some(pol_cap)) => Some(req_cap.min(pol_cap)),
        (a, b) => a.or(b),
    };
    let estimated_cents = estimated_cents_override.max(est_sum);
    let pct = threshold_pct.clamp(1, 200);
    let budget_exceeded = max_budget_cents
        .is_some_and(|cap| spent_cents >= cap || (estimated_cents > 0 && estimated_cents > cap));
    let intervention_limit = if estimated_cents > 0 {
        (estimated_cents * (100 + pct)) / 100
    } else {
        i64::MAX
    };
    let intervention_required = !budget_exceeded && estimated_cents > 0 && spent_cents > intervention_limit;

    Ok(BudgetStatus {
        project: project.to_string(),
        encargo_id,
        spent_cents,
        estimated_cents,
        max_budget_cents,
        tokens_in,
        tokens_cached,
        tokens_out,
        intervention_threshold_pct: pct,
        intervention_required,
        budget_exceeded,
    })
}

/// Cuenta filas de gasto cuyo coste no se pudo medir (coste negativo o tokens > 0 con coste 0).
/// El coste desconocido nunca cuenta como cero para ejecuciones automáticas.
pub fn unmeasured_cost_entries(
    conn: &Connection,
    project: &str,
    encargo_id: Option<i64>,
) -> rusqlite::Result<i64> {
    if let Some(eid) = encargo_id {
        conn.query_row(
            "SELECT COUNT(*) FROM budget_ledger
             WHERE project = ?1 AND encargo_id = ?2
               AND (cost_cents < 0 OR ((tokens_in > 0 OR tokens_out > 0) AND cost_cents <= 0))",
            params![project, eid],
            |r| r.get(0),
        )
    } else {
        conn.query_row(
            "SELECT COUNT(*) FROM budget_ledger
             WHERE project = ?1
               AND (cost_cents < 0 OR ((tokens_in > 0 OR tokens_out > 0) AND cost_cents <= 0))",
            params![project],
            |r| r.get(0),
        )
    }
}

/// Motor determinista de admisión del runtime (H3 / OA §5.3).
/// Comprueba: kill-switch, política pausada/revocada, no escalada de permisos, riesgo crítico,
/// aislamiento `sbx` fail-closed (sin fallback al host ni a Docker Engine), presupuesto y writer lease.
pub fn evaluate_admission(
    conn: &Connection,
    req: &AdmissionRequest,
    sandbox_diag: &sandbox::SandboxDiagnostics,
) -> rusqlite::Result<AdmissionDecision> {
    let budget = evaluate_budget(
        conn,
        &req.project,
        Some(req.encargo_id),
        req.estimated_cents,
        req.max_budget_cents,
        DEFAULT_INTERVENTION_THRESHOLD_PCT,
    )?;

    // 1. Kill-switch global o política del proyecto pausada/revocada.
    let policy_paused: bool = conn
        .query_row(
            "SELECT COALESCE(paused, 0) != 0 OR revoked_at IS NOT NULL
             FROM engineering_autonomy_policies WHERE project = ?1 LIMIT 1",
            params![req.project],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(false);

    // El ajuste persistido manda: quien llama no puede declararlo inactivo.
    let global_paused = crate::automation::is_global_paused(conn).unwrap_or(true);
    if req.kill_switch_active || global_paused || policy_paused {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_killswitch".into(),
            reason: "Admisión bloqueada: kill-switch o política de autonomía en pausa/revocada.".into(),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }

    let isolation = req.isolation_mode.trim().to_ascii_lowercase();
    let risk = req.risk_profile.trim().to_ascii_lowercase();
    let req_perm = req.requested_permission_ceiling.trim().to_ascii_lowercase();
    let allow_perm = req.allowed_permission_ceiling.trim().to_ascii_lowercase();

    if !matches!(isolation.as_str(), "worktree" | "shared_readonly" | "sandbox") {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_policy".into(),
            reason: format!("Modo de aislamiento desconocido '{}'; admisión denegada (fail-closed).", req.isolation_mode),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }
    if !matches!(risk.as_str(), "light" | "standard" | "critical") {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_policy".into(),
            reason: format!("Perfil de riesgo desconocido '{}'; admisión denegada (fail-closed).", req.risk_profile),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }

    // 2. Anti-escalada de privilegios (OA §4.1 / §7.5): nadie puede elevar el techo aprobado.
    if permission_rank(&req_perm) > permission_rank(&allow_perm) {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_policy".into(),
            reason: format!(
                "Escalada de privilegios denegada: solicitado '{}' supera techo aprobado '{}'.",
                req_perm, allow_perm
            ),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }
    if req.read_only && req_perm != "readonly" && req_perm != "ask" {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_policy".into(),
            reason: "Un encargo de solo lectura no puede solicitar permisos de escritura automática.".into(),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }

    // 3. Riesgo crítico exige aprobación explícita sin excepción (OA §9.3 / OA-T04).
    if risk == "critical" && !req.approval_granted {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_policy".into(),
            reason: "Riesgo crítico requiere aprobación explícita del usuario; ninguna excepción omite esta garantía.".into(),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }

    // 4. Aislamiento Docker Sandboxes (`sbx`) fail-closed: nunca fallback al host ni Docker Engine ordinario.
    if isolation == "sandbox" && !sandbox_diag.available {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_sbx".into(),
            reason: format!(
                "Capacidad bloqueada por falta de aislamiento real `sbx` ({}). Prohibido fallback inseguro al host o Docker Engine.",
                sandbox_diag.reason
            ),
            intervention_required: true,
            sandbox_blocked: true,
            budget,
        });
    }

    // 5. Presupuesto máximo aprobado (invariante duro: sin tope fijado, tope 0 o coste desconocido se bloquea).
    if budget.max_budget_cents.is_none() {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_budget".into(),
            reason: "encargo_budget_cap_required: se requiere fijar un tope de presupuesto (max_budget_cents) para ejecución automática; no se admite gasto sin límite.".into(),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }
    if req.estimated_cents < 0 || unmeasured_cost_entries(conn, &req.project, Some(req.encargo_id))? > 0 {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_budget".into(),
            reason: "encargo_budget_cost_unknown: existe consumo o estimación con coste no medido; no cuenta como cero y bloquea la ejecución automática.".into(),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }
    if budget.budget_exceeded {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_budget".into(),
            reason: format!(
                "encargo_budget_exhausted: Presupuesto agotado ({}¢ de {}¢). Ningún umbral permite superar el tope aprobado.",
                budget.spent_cents,
                budget.max_budget_cents.unwrap_or(0)
            ),
            intervention_required: true,
            sandbox_blocked: false,
            budget,
        });
    }

    // 6. Detección de encargo duplicado activo (OA-T21 / D-SUP duplicado_de).
    let active_duplicate: Option<i64> = conn
        .query_row(
            "SELECT id FROM engineering_envelopes
             WHERE project = ?1 AND id != ?2 AND status IN ('prepared','dispatched')
               AND admission_status = 'admitted' AND checkout_path = ?3 AND role = ?4
               AND read_only = ?5
             LIMIT 1",
            params![req.project, req.encargo_id, req.checkout_path, req.role, i32::from(req.read_only)],
            |r| r.get(0),
        )
        .optional()
        .unwrap_or(None);
    if let Some(existing_id) = active_duplicate {
        return Ok(AdmissionDecision {
            admitted: false,
            status: "blocked_duplicate".into(),
            reason: format!("Encargo duplicado: ya existe el encargo activo #{existing_id} sobre el mismo checkout y rol."),
            intervention_required: false,
            sandbox_blocked: false,
            budget,
        });
    }

    // 7. Writer lease activo en el mismo checkout para escritores. La tabla de
    // `writer_lease` guarda rutas canónicas, así que se compara la forma
    // canónica y la literal del checkout pedido. Un fallo de SQL bloquea la
    // admisión (fail-closed): nunca se admite en silencio sin poder comprobar
    // las reservas. Los leases `uncertain` se retienen de forma conservadora
    // y también bloquean a escritores nuevos hasta su reconciliación.
    if !req.read_only && !req.checkout_path.trim().is_empty() {
        let raw = req.checkout_path.trim().to_string();
        let canonical = crate::paths::canonical(std::path::Path::new(&raw))
            .ok()
            .map(|p| crate::paths::to_string(&p))
            .filter(|c| c != &raw)
            .unwrap_or_else(|| raw.clone());
        let active_lease: Option<(i64, bool)> = match conn
            .query_row(
                "SELECT run_id, uncertain FROM checkout_writer_leases WHERE checkout IN (?1, ?2) LIMIT 1",
                params![raw, canonical],
                |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
            )
            .optional()
        {
            Ok(lease) => lease,
            Err(_) => {
                return Ok(AdmissionDecision {
                    admitted: false,
                    status: "blocked_lease".into(),
                    reason: "no se pudo comprobar la reserva de escritor del checkout; admisión denegada (fail-closed)".into(),
                    intervention_required: true,
                    sandbox_blocked: false,
                    budget,
                });
            }
        };
        if let Some((run_id, uncertain)) = active_lease {
            return Ok(AdmissionDecision {
                admitted: false,
                status: "blocked_lease".into(),
                reason: if uncertain {
                    format!("Checkout con una reserva de escritor pendiente de reconciliar (run {run_id}); confirma la salida de su proceso y reconcilia la reserva antes de admitir otro escritor.")
                } else {
                    format!("Checkout ocupado por una reserva de escritor activa (run {run_id}); usa un worktree aislado.")
                },
                intervention_required: false,
                sandbox_blocked: false,
                budget,
            });
        }
    }

    // 8. El último requisito: un runtime `sbx` propio del Encargo, no solo `sbx` instalado.
    if isolation == "sandbox" {
        if let Err(reason) = verified_sandbox(conn, req.encargo_id) {
            return Ok(AdmissionDecision {
                admitted: false,
                status: "blocked_sandbox_runtime".into(),
                reason,
                intervention_required: false,
                sandbox_blocked: true,
                budget,
            });
        }
    }

    Ok(AdmissionDecision {
        admitted: true,
        status: "admitted".into(),
        reason: if budget.intervention_required {
            "Admitido con aviso de intervención (+25% sobre estimación inicial, dentro del tope aprobado).".into()
        } else {
            "Encargo admitido por el runtime.".into()
        },
        intervention_required: budget.intervention_required,
        sandbox_blocked: false,
        budget,
    })
}

/// Runtime `sbx` vinculado y verificado para el Encargo (H4.1 PR #160):
/// exige runtime de proveedor `claude`, vinculado al encargo y fresco (<=30 s).
fn verified_sandbox(conn: &Connection, encargo_id: i64) -> Result<(), String> {
    crate::sandbox::verified_runtime_for_encargo(conn, encargo_id).map(|_| ())
}

/// Frontera de lanzamiento de proveedores (Claude, Codex y ACP) antes de crear el proceso.
/// Una tarea cuyo último Encargo exige sandbox nunca se ejecuta en el host, tampoco tras
/// cancelarlo: volver al host exige un Encargo nuevo admitido.
pub fn check_host_launch(conn: &Connection, task_id: i64) -> CmdResult<()> {
    if crate::sandbox::task_requires_sandbox(conn, task_id)? {
        return Err("sandbox_requerido: este encargo solo puede ejecutarse dentro de Docker Sandboxes; no se inicia en el host".into());
    }
    Ok(())
}

/// Frontera de lanzamiento por proveedor: un encargo `sandbox` solo permite `claude`
/// cuando existe un `sandbox::verified_runtime` fresco (<=30 s) vinculado a esa tarea y sesión.
/// Codex, ACP o cualquier runtime ausente/caducado/ajeno fallan cerrados con `sandbox_requerido`.
pub fn check_provider_launch(
    conn: &Connection,
    project: &str,
    task_id: i64,
    provider: &str,
    session_id: Option<i64>,
) -> CmdResult<()> {
    if !crate::sandbox::task_requires_sandbox(conn, task_id)? {
        return Ok(());
    }
    if provider != "claude" {
        return Err("sandbox_requerido: este encargo exige Docker Sandboxes y solo claude tiene transporte sbx verificado; no se inicia en el host".into());
    }
    let Some(sid) = session_id else {
        return Err("sandbox_requerido: falta sesión vinculada a un runtime sbx verificado".into());
    };
    let rt = crate::sandbox::verified_runtime(conn, project, task_id, sid)
        .map_err(|e| format!("sandbox_requerido: {e}"))?;
    if rt.provider != "claude" {
        return Err("sandbox_requerido: el runtime sbx vinculado no corresponde al kit claude".into());
    }
    Ok(())
}

/// Puerta común de las operaciones externas propuestas por Jev o el PM. Se evalúa al reservar
/// y otra vez justo antes del efecto.
pub fn admit_operation(conn: &Connection, project: &str, encargo_id: i64, provider: &str) -> CmdResult<()> {
    if crate::automation::is_global_paused(conn)? {
        return Err("automation_global_paused: las automatizaciones del perfil están pausadas".into());
    }
    if effective_jev_mode(conn, project) != "on" {
        return Err("jev_not_active: Jev no está activo en este proyecto".into());
    }
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT status, admission_status FROM engineering_envelopes WHERE id = ?1 AND project = ?2",
            params![encargo_id, project],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;
    let (status, admitted) = row.ok_or("encargo no encontrado en este proyecto")?;
    // Al Encargo que solo espera su sandbox se le permite crearlo, nada más.
    let admitted = admitted == "admitted" || (admitted == "blocked_sandbox_runtime" && provider == "sandbox");
    if !admitted || !matches!(status.as_str(), "prepared" | "dispatched") {
        return Err(format!("encargo_not_admitted: el encargo #{encargo_id} no está admitido o ya no está activo"));
    }
    let budget = evaluate_budget(conn, project, Some(encargo_id), 0, None, DEFAULT_INTERVENTION_THRESHOLD_PCT).map_err(err)?;
    if budget.max_budget_cents.is_none() {
        return Err("encargo_budget_cap_required: se requiere fijar un tope de presupuesto (max_budget_cents) para ejecución automática".into());
    }
    if unmeasured_cost_entries(conn, project, Some(encargo_id)).map_err(err)? > 0 {
        return Err("encargo_budget_cost_unknown: existe consumo con coste no medido; no cuenta como cero".into());
    }
    if budget.budget_exceeded {
        return Err("encargo_budget_exhausted: presupuesto aprobado agotado".into());
    }
    Ok(())
}

/// Aplica y persiste la decisión de admisión sobre `engineering_envelopes` y `encargo_events`.
pub fn admit_encargo(
    conn: &Connection,
    req: &AdmissionRequest,
    sandbox_diag: &sandbox::SandboxDiagnostics,
) -> rusqlite::Result<AdmissionDecision> {
    let decision = evaluate_admission(conn, req, sandbox_diag)?;
    conn.execute(
        "UPDATE engineering_envelopes
         SET admission_status = ?1, admission_reason = ?2, isolation_mode = ?3
         WHERE id = ?4 AND project = ?5",
        params![
            decision.status,
            decision.reason,
            req.isolation_mode.trim().to_ascii_lowercase(),
            req.encargo_id,
            req.project
        ],
    )?;
    record_stage_event(
        conn,
        req.encargo_id,
        &req.project,
        "admision",
        &decision.status,
        &decision.reason,
        "runtime",
    )?;
    Ok(decision)
}

/// Planifica un relevo entre proveedores ante límite de cuota (OA §10.4).
/// Distingue efectos locales observables (permite relevo con checkpoint verificado preservando techo de permisos)
/// de efectos externos inciertos (bloquea relevo automático y escala a Pulso).
pub fn plan_quota_relay(
    from_provider: &str,
    candidate_providers: &[String],
    has_uncertain_external_effects: bool,
    verified_checkpoint_sha: Option<&str>,
) -> QuotaRelayPlan {
    if has_uncertain_external_effects {
        return QuotaRelayPlan {
            can_auto_relay: false,
            action: "escalate_pulso".into(),
            from_provider: from_provider.to_string(),
            to_provider: None,
            reason: "Efectos externos inciertos detectados: el relevo automático se bloquea y se escala a Pulso.".into(),
            preserves_permission_ceiling: true,
        };
    }
    let Some(sha) = verified_checkpoint_sha.filter(|s| !s.trim().is_empty()) else {
        return QuotaRelayPlan {
            can_auto_relay: false,
            action: "wait_quota".into(),
            from_provider: from_provider.to_string(),
            to_provider: None,
            reason: "Sin checkpoint verificado en worktree: espera de cuota segura antes de relevar.".into(),
            preserves_permission_ceiling: true,
        };
    };
    let next = candidate_providers
        .iter()
        .find(|p| p.as_str() != from_provider)
        .cloned();
    match next {
        Some(target) => QuotaRelayPlan {
            can_auto_relay: true,
            action: "relay_verified_checkpoint".into(),
            from_provider: from_provider.to_string(),
            to_provider: Some(target.clone()),
            reason: format!(
                "Efectos locales observables sobre checkpoint {sha}: relevo transaccional seguro de {from_provider} → {target} manteniendo techo de permisos."
            ),
            preserves_permission_ceiling: true,
        },
        None => QuotaRelayPlan {
            can_auto_relay: false,
            action: "wait_quota".into(),
            from_provider: from_provider.to_string(),
            to_provider: None,
            reason: "No hay proveedor alternativo disponible; programada espera de cuota.".into(),
            preserves_permission_ceiling: true,
        },
    }
}

/// Resuelve el modo efectivo unificado de Jev (T-2) delegando en la única fuente de verdad `jev::orquestacion::modo`.
pub fn effective_jev_mode(conn: &Connection, project: &str) -> String {
    crate::jev::orquestacion::modo(conn, project).as_str().to_string()
}

pub fn build_supervision_snapshot(
    conn: &Connection,
    project: &str,
    sandbox_diag: sandbox::SandboxDiagnostics,
) -> rusqlite::Result<RuntimeSupervisionSnapshot> {
    // H3 invariante (T-2): modo efectivo unificado por proyecto (`off` por defecto), subordinado a restricciones superiores.
    let jev_autonomy_mode = effective_jev_mode(conn, project);

    let budget = evaluate_budget(conn, project, None, 0, None, DEFAULT_INTERVENTION_THRESHOLD_PCT)?;
    let recent_events = list_encargo_events(conn, project, None, 20)?;
    let active_envelopes: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM engineering_envelopes WHERE project = ?1 AND status IN ('prepared','dispatched')",
            params![project],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let blocked_envelopes: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM engineering_envelopes WHERE project = ?1 AND admission_status LIKE 'blocked_%'",
            params![project],
            |r| r.get(0),
        )
        .unwrap_or(0);

    Ok(RuntimeSupervisionSnapshot {
        project: project.to_string(),
        jev_autonomy_mode,
        sandbox: sandbox_diag,
        budget,
        recent_events,
        active_envelopes,
        blocked_envelopes,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetRetry {
    project: String,
    encargo_id: i64,
}

fn budget_retry_key(id: i64) -> String {
    format!("h3-budget-admission:{id}")
}

fn apply_admission(
    conn: &Connection,
    req: AdmissionRequest,
    diag: &sandbox::SandboxDiagnostics,
    requeue_blocked: bool,
) -> CmdResult<AdmissionDecision> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    let key = budget_retry_key(req.encargo_id);
    let decision = admit_encargo(&tx, &req, diag).map_err(err)?;
    if requeue_blocked && decision.admitted {
        tx.execute(
            "UPDATE engineering_envelopes SET status='prepared'
             WHERE project=?1 AND id=?2 AND status='blocked'",
            params![req.project, req.encargo_id],
        ).map_err(err)?;
    }
    if decision.status == "blocked_budget" {
        crate::db::set_setting(&tx, &key, &serde_json::to_string(&req).map_err(err)?).map_err(err)?;
    } else {
        tx.execute("DELETE FROM settings WHERE key=?1", [&key]).map_err(err)?;
    }
    tx.commit().map_err(err)?;
    Ok(decision)
}

fn retry_budget_admission(
    conn: &Connection,
    project: &str,
    encargo_id: i64,
    diag: &sandbox::SandboxDiagnostics,
) -> CmdResult<AdmissionDecision> {
    let saved = crate::db::get_setting(conn, &budget_retry_key(encargo_id))
        .map_err(err)?
        .ok_or("El núcleo no conserva los datos de admisión de este encargo")?;
    let mut req: AdmissionRequest = serde_json::from_str(&saved).map_err(err)?;
    let retryable: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM engineering_envelopes
         WHERE id=?1 AND project=?2 AND status IN ('prepared','dispatched','blocked')
           AND admission_status='blocked_budget')",
        params![encargo_id, project],
        |row| row.get(0),
    ).map_err(err)?;
    if req.project != project || req.encargo_id != encargo_id || !retryable {
        return Err("El encargo ya no está bloqueado por presupuesto en este proyecto".into());
    }
    // El nuevo tope se lee de la política, conservando el resto de la solicitud.
    req.max_budget_cents = None;
    let decision = evaluate_admission(conn, &req, diag).map_err(err)?;
    if !decision.admitted {
        return Ok(decision);
    }
    apply_admission(conn, req, diag, true)
}

// La sonda de `sbx` lanza procesos y espera con `block_on`: en un comando síncrono ocuparía el
// hilo principal y podía bloquearse con el pool de tokio esperando a ese mismo hilo. Se ejecuta
// como `sandbox_diagnostics`: comando asíncrono y trabajo en `spawn_blocking`. Mismo contrato IPC.
#[tauri::command]
pub async fn h3_admit_encargo(
    app: AppHandle,
    req: Option<AdmissionRequest>,
    retry: Option<BudgetRetry>,
) -> CmdResult<AdmissionDecision> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let diag = sandbox::detect_host_sandbox();
        let conn = state.db.lock().map_err(err)?;
        match (req, retry) {
            (Some(mut req), None) => {
                req.project = workspace::project_path(&conn, &req.project)?;
                apply_admission(&conn, req, &diag, false)
            }
            (None, Some(retry)) => {
                let project = workspace::project_path(&conn, &retry.project)?;
                retry_budget_admission(&conn, &project, retry.encargo_id, &diag)
            }
            _ => Err("Indica una solicitud de admisión o un reintento por presupuesto".into()),
        }
    }).await.map_err(err)?
}

#[tauri::command]
pub fn h3_encargo_events(
    app: AppHandle,
    project: String,
    encargo_id: Option<i64>,
    limit: Option<i64>,
) -> CmdResult<Vec<EncargoEvent>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|e| err(e.to_string()))?;
    let canon = workspace::project_path(&conn, &project)?;
    list_encargo_events(&conn, &canon, encargo_id, limit.unwrap_or(30)).map_err(|e| err(e.to_string()))
}

#[tauri::command]
pub fn h3_budget_status(
    app: AppHandle,
    project: String,
    encargo_id: Option<i64>,
) -> CmdResult<BudgetStatus> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|e| err(e.to_string()))?;
    let canon = workspace::project_path(&conn, &project)?;
    evaluate_budget(&conn, &canon, encargo_id, 0, None, DEFAULT_INTERVENTION_THRESHOLD_PCT)
        .map_err(|e| err(e.to_string()))
}

#[tauri::command]
pub fn h3_plan_quota_relay(
    from_provider: String,
    candidate_providers: Vec<String>,
    has_uncertain_external_effects: bool,
    verified_checkpoint_sha: Option<String>,
) -> CmdResult<QuotaRelayPlan> {
    Ok(plan_quota_relay(
        &from_provider,
        &candidate_providers,
        has_uncertain_external_effects,
        verified_checkpoint_sha.as_deref(),
    ))
}

#[tauri::command]
pub async fn h3_runtime_supervision_snapshot(
    app: AppHandle,
    project: String,
) -> CmdResult<RuntimeSupervisionSnapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let diag = sandbox::detect_host_sandbox();
        let conn = state.db.lock().map_err(|e| err(e.to_string()))?;
        let canon = workspace::project_path(&conn, &project)?;
        build_supervision_snapshot(&conn, &canon, diag).map_err(|e| err(e.to_string()))
    }).await.map_err(err)?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EncargoListItem {
    pub id: i64,
    pub task_id: Option<i64>,
    pub role: String,
    pub recipe: String,
    pub status: String,
    pub admission_status: String,
    pub admission_reason: String,
    pub risk_profile: String,
    pub isolation_mode: String,
    pub user_instruction: String,
    pub base_sha: Option<String>,
    pub created_at: i64,
}

pub fn list_encargos(conn: &Connection, project: &str, limit: i64) -> rusqlite::Result<Vec<EncargoListItem>> {
    let mut stmt = conn.prepare(
        "SELECT id, task_id, role, recipe, status, admission_status, admission_reason,
                risk_profile, isolation_mode, user_instruction, base_sha, created_at
         FROM engineering_envelopes
         WHERE project = ?1
         ORDER BY id DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![project, limit.clamp(1, 200)], |r| {
        Ok(EncargoListItem {
            id: r.get(0)?,
            task_id: r.get(1)?,
            role: r.get(2)?,
            recipe: r.get(3)?,
            status: r.get(4)?,
            admission_status: r.get(5)?,
            admission_reason: r.get(6)?,
            risk_profile: r.get(7)?,
            isolation_mode: r.get(8)?,
            user_instruction: r.get(9)?,
            base_sha: r.get(10)?,
            created_at: r.get(11)?,
        })
    })?;
    rows.collect()
}

#[tauri::command]
pub fn h3_encargos_list(app: AppHandle, project: String, limit: Option<i64>) -> CmdResult<Vec<EncargoListItem>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(|e| err(e.to_string()))?;
    let canon = workspace::project_path(&conn, &project)?;
    list_encargos(&conn, &canon, limit.unwrap_or(50)).map_err(|e| err(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn test_db() -> (std::path::PathBuf, Connection) {
        let dir = std::env::temp_dir().join(format!("filigranas-h3-adm-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let conn = db::open(&dir.join("h3.db")).unwrap();
        (dir, conn)
    }

    fn base_req() -> AdmissionRequest {
        AdmissionRequest {
            encargo_id: 1,
            project: "/proj/demo".into(),
            role: "implementer".into(),
            read_only: false,
            checkout_path: "/proj/demo-wt1".into(),
            risk_profile: "standard".into(),
            isolation_mode: "worktree".into(),
            requested_permission_ceiling: "auto".into(),
            allowed_permission_ceiling: "auto".into(),
            estimated_cents: 100,
            max_budget_cents: Some(200),
            approval_granted: false,
            kill_switch_active: false,
        }
    }

    #[test]
    fn budget_retry_uses_the_saved_request_and_preserves_a_paused_policy() {
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch(
            "INSERT INTO engineering_contracts(id,project,title) VALUES(1,'/proj/demo','T');
             INSERT INTO engineering_revisions(id,contract_id,revision_no) VALUES(1,1,1);
             INSERT INTO engineering_envelopes(id,project,revision_id,role,checkout_path,user_instruction,status)
                 VALUES(1,'/proj/demo',1,'implementer','/proj/demo-wt1','Continuar','blocked');"
        ).unwrap();
        let diag = sandbox::evaluate_diagnostics(None, false);
        let mut req = base_req();
        req.max_budget_cents = Some(20);
        assert_eq!(apply_admission(&conn, req, &diag, false).unwrap().status, "blocked_budget");
        let project = "/proj/demo";
        conn.execute(
            "INSERT INTO engineering_autonomy_policies(project,workspace_key,max_budget_cents,paused)
             VALUES(?1,'default',520,1)",
            [project],
        ).unwrap();
        assert!(retry_budget_admission(&conn, "/other", 1, &diag).is_err());
        assert_eq!(retry_budget_admission(&conn, project, 1, &diag).unwrap().status, "blocked_killswitch");
        assert_eq!(list_encargos(&conn, project, 1).unwrap()[0].admission_status, "blocked_budget");
        conn.execute("UPDATE engineering_autonomy_policies SET paused=0 WHERE project=?1", [project]).unwrap();
        let result = retry_budget_admission(&conn, project, 1, &diag).unwrap();
        assert!(result.admitted);
        assert_eq!(result.budget.estimated_cents, 100);
        assert_eq!(result.budget.max_budget_cents, Some(520));
        let encargo = &list_encargos(&conn, project, 1).unwrap()[0];
        assert_eq!(encargo.admission_status, "admitted");
        assert_eq!(encargo.status, "prepared");
        assert!(retry_budget_admission(&conn, project, 1, &diag).is_err());
    }

    #[test]
    fn h4_persisted_kill_switch_blocks_admission_even_if_the_caller_denies_it() {
        let (dir, conn) = test_db();
        crate::automation::set_global_paused(&conn, true).unwrap();
        let dec = evaluate_admission(&conn, &base_req(), &sandbox::evaluate_diagnostics(None, false)).unwrap();
        assert_eq!(dec.status, "blocked_killswitch");
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn h4_budget_requires_explicit_cap_rejects_zero_and_unknown_cost() {
        let (dir, conn) = test_db();
        let diag = sandbox::evaluate_diagnostics(None, false);

        // 1. Sin tope fijado (`max_budget_cents: None` y sin política): bloqueado fail-closed.
        let mut no_cap = base_req();
        no_cap.max_budget_cents = None;
        let dec_no_cap = evaluate_admission(&conn, &no_cap, &diag).unwrap();
        assert!(!dec_no_cap.admitted);
        assert_eq!(dec_no_cap.status, "blocked_budget");
        assert!(dec_no_cap.reason.contains("encargo_budget_cap_required"), "{}", dec_no_cap.reason);

        // 2. Tope 0: bloqueado (no permite gastar automáticamente).
        let mut zero_cap = base_req();
        zero_cap.max_budget_cents = Some(0);
        zero_cap.estimated_cents = 0;
        let dec_zero = evaluate_admission(&conn, &zero_cap, &diag).unwrap();
        assert!(!dec_zero.admitted);
        assert_eq!(dec_zero.status, "blocked_budget");
        assert!(dec_zero.reason.contains("encargo_budget_exhausted"), "{}", dec_zero.reason);

        // 3. Coste desconocido (tokens > 0 con cost_cents = 0): no cuenta como cero y bloquea.
        record_budget_usage(
            &conn,
            &BudgetUsageEntry {
                project: "/proj/demo".into(),
                encargo_id: Some(1),
                run_id: None,
                provider: "claude".into(),
                tokens_in: 1200,
                tokens_cached: 0,
                tokens_out: 400,
                cost_cents: 0,
                estimated_cents: 50,
            },
        )
        .unwrap();
        let dec_unknown = evaluate_admission(&conn, &base_req(), &diag).unwrap();
        assert!(!dec_unknown.admitted);
        assert_eq!(dec_unknown.status, "blocked_budget");
        assert!(dec_unknown.reason.contains("encargo_budget_cost_unknown"), "{}", dec_unknown.reason);

        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn h4_sandbox_encargo_never_launches_a_provider_on_the_host() {
        let (dir, conn) = test_db();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(5,'/p','T','g','c','normal','low','ready');
            INSERT INTO engineering_contracts(id,project,title) VALUES(1,'/p','T');
            INSERT INTO engineering_revisions(id,contract_id,revision_no) VALUES(1,1,1);
            INSERT INTO engineering_envelopes(id,project,revision_id,task_id,role,checkout_path,user_instruction,isolation_mode)
              VALUES(1,'/p',1,5,'implementer','/p','x','sandbox');").unwrap();
        for status in ["prepared", "cancelled"] {
            conn.execute("UPDATE engineering_envelopes SET status=?1", [status]).unwrap();
            let error = crate::tasks::validate_start(&conn, "/p", 5).unwrap_err();
            assert!(error.starts_with("sandbox_requerido"), "{error}");
        }
        conn.execute("UPDATE engineering_envelopes SET isolation_mode='worktree'", []).unwrap();
        crate::tasks::validate_start(&conn, "/p", 5).unwrap();
        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn h4_sandbox_admission_and_provider_launch_require_fresh_claude_sbx_runtime_without_host_fallback() {
        let (dir, conn) = test_db();
        let host = db::host_id(&conn).unwrap();
        let sha = "a".repeat(40);
        conn.execute_batch(&format!(
            "INSERT INTO projects(path) VALUES('/p');
             INSERT INTO tasks(id, project, title, goal, criteria, priority, risk, status)
               VALUES(5, '/p', 't', 'g', 'c', 'normal', 'low', 'ready');
             INSERT INTO sessions(id, project, engine, name, provider_session)
               VALUES(10, '/p', 'claude', 's10', 'ps10');
             INSERT INTO sessions(id, project, engine, name, provider_session)
               VALUES(11, '/p', 'claude', 's11', 'ps11');
             INSERT INTO task_sessions(session_id, task_id) VALUES(10, 5), (11, 5);
             INSERT INTO work_sessions(id, project, objective, branch, base_commit) VALUES(1, '/p', 'o', 'b', '{sha}');
             INSERT INTO work_agents(session_id, work_id) VALUES(10, 1), (11, 1);
             INSERT INTO engineering_contracts(id, project, title) VALUES(1, '/p', 'c');
             INSERT INTO engineering_revisions(id, contract_id, revision_no, status) VALUES(1, 1, 1, 'approved');
             INSERT INTO engineering_envelopes(id, project, revision_id, task_id, role, checkout_path, user_instruction, isolation_mode, status)
               VALUES(1, '/p', 1, 5, 'implementer', '/p', 'i', 'sandbox', 'prepared');
             INSERT INTO sandbox_environments(runtime_id, host_id, project, workspace_id, backend, status)
               VALUES('sbx-claude-1', '{host}', '/p', 'ws:1', 'sbx', 'running');
             INSERT INTO sandbox_ownership(runtime_id, host_id, project, workspace_id, guest_checkout, base_sha, guest_base_sha, external_id, task_id, session_id, provider, policy_verified, checked_at, retired, revoked, uncertain)
               VALUES('sbx-claude-1', '{host}', '/p', 'ws:1', '/home/agent/ws', '{sha}', '{sha}', '42996df5-5b4c-4a33-a31c-c0d0c5769804', 5, 10, 'claude', 1, unixepoch(), 0, 0, 0);"
        ))
        .unwrap();

        let mut req = base_req();
        req.project = "/p".into();
        req.checkout_path = "/p".into();
        req.isolation_mode = "sandbox".into();
        let diag = sandbox::evaluate_diagnostics(Some("v0.55.0".into()), false);

        // 1. Con runtime claude fresco (<=30 s), evaluate_admission admite y check_provider_launch permite solo claude+sesión 10.
        let ok_dec = evaluate_admission(&conn, &req, &diag).unwrap();
        assert!(ok_dec.admitted, "{ok_dec:?}");
        check_provider_launch(&conn, "/p", 5, "claude", Some(10)).unwrap();

        // 2. Codex, ACP, host genérico y sesión ajena (11) SIEMPRE fallan cerrados con sandbox_requerido.
        assert!(check_provider_launch(&conn, "/p", 5, "codex", Some(10)).unwrap_err().starts_with("sandbox_requerido"));
        assert!(check_provider_launch(&conn, "/p", 5, "acp", Some(10)).unwrap_err().starts_with("sandbox_requerido"));
        assert!(check_provider_launch(&conn, "/p", 5, "claude", Some(11)).unwrap_err().starts_with("sandbox_requerido"));
        assert!(check_provider_launch(&conn, "/p", 5, "claude", None).unwrap_err().starts_with("sandbox_requerido"));
        assert!(check_host_launch(&conn, 5).unwrap_err().starts_with("sandbox_requerido"));

        // 3. Runtime caducado (>30 s): bloquea tanto admisión como lanzamiento de claude (sin fallback al host).
        conn.execute("UPDATE sandbox_ownership SET checked_at = unixepoch() - 60 WHERE runtime_id = 'sbx-claude-1'", []).unwrap();
        let stale_dec = evaluate_admission(&conn, &req, &diag).unwrap();
        assert!(!stale_dec.admitted);
        assert_eq!(stale_dec.status, "blocked_sandbox_runtime");
        assert!(check_provider_launch(&conn, "/p", 5, "claude", Some(10)).unwrap_err().starts_with("sandbox_requerido"));

        // 4. Runtime de kit `shell` (no `claude`): bloqueado.
        conn.execute("UPDATE sandbox_ownership SET checked_at = unixepoch(), provider = 'shell' WHERE runtime_id = 'sbx-claude-1'", []).unwrap();
        let shell_dec = evaluate_admission(&conn, &req, &diag).unwrap();
        assert!(!shell_dec.admitted);
        assert_eq!(shell_dec.status, "blocked_sandbox_runtime");
        assert!(check_provider_launch(&conn, "/p", 5, "claude", Some(10)).unwrap_err().starts_with("sandbox_requerido"));

        drop(conn);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn h3_sandbox_isolation_is_fail_closed_even_when_docker_engine_exists() {
        let (dir, conn) = test_db();
        let mut req = base_req();
        req.isolation_mode = "sandbox".into();
        let diag_no_sbx = sandbox::evaluate_diagnostics(None, true);
        let dec = evaluate_admission(&conn, &req, &diag_no_sbx).unwrap();
        assert!(!dec.admitted);
        assert_eq!(dec.status, "blocked_sbx");
        assert!(dec.sandbox_blocked);
        assert!(dec.reason.contains("sbx"));

        // `sbx` instalado tampoco basta: falta el runtime vinculado y verificado del encargo.
        let dec = evaluate_admission(&conn, &req, &sandbox::evaluate_diagnostics(Some("sbx 1.0".into()), false)).unwrap();
        assert_eq!((dec.admitted, dec.status.as_str()), (false, "blocked_sandbox_runtime"));

        // En cambio, un encargo worktree sin sandbox sigue admitido normalmente.
        let wt_req = base_req();
        let wt_dec = evaluate_admission(&conn, &wt_req, &diag_no_sbx).unwrap();
        assert!(wt_dec.admitted);
        assert_eq!(wt_dec.status, "admitted");
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn h3_privilege_escalation_and_critical_risk_are_blocked() {
        let (dir, conn) = test_db();
        let diag = sandbox::evaluate_diagnostics(Some("sbx 1.0".into()), false);

        let mut esc = base_req();
        esc.requested_permission_ceiling = "full".into();
        esc.allowed_permission_ceiling = "ask".into();
        let dec = evaluate_admission(&conn, &esc, &diag).unwrap();
        assert!(!dec.admitted);
        assert_eq!(dec.status, "blocked_policy");

        let mut crit = base_req();
        crit.risk_profile = "critical".into();
        crit.approval_granted = false;
        let cdec = evaluate_admission(&conn, &crit, &diag).unwrap();
        assert!(!cdec.admitted);
        assert_eq!(cdec.status, "blocked_policy");

        crit.approval_granted = true;
        assert!(evaluate_admission(&conn, &crit, &diag).unwrap().admitted);
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn h3_budget_hard_cap_and_25pct_intervention_threshold() {
        let (dir, conn) = test_db();
        let diag = sandbox::evaluate_diagnostics(None, false);
        let req = base_req(); // estimated=100, max=200

        // 130¢ > 125¢ (+25% de 100¢), pero < 200¢ -> admitido con intervention_required = true.
        record_budget_usage(
            &conn,
            &BudgetUsageEntry {
                project: "/proj/demo".into(),
                encargo_id: Some(1),
                run_id: Some(10),
                provider: "claude".into(),
                tokens_in: 1000,
                tokens_cached: 800,
                tokens_out: 300,
                cost_cents: 130,
                estimated_cents: 100,
            },
        )
        .unwrap();
        let dec = evaluate_admission(&conn, &req, &diag).unwrap();
        assert!(dec.admitted);
        assert!(dec.intervention_required);
        assert!(!dec.budget.budget_exceeded);

        // +75¢ => 205¢ >= 200¢ -> bloqueado tajantemente (el umbral nunca autoriza superar el tope).
        record_budget_usage(
            &conn,
            &BudgetUsageEntry {
                project: "/proj/demo".into(),
                encargo_id: Some(1),
                run_id: Some(11),
                provider: "claude".into(),
                tokens_in: 1000,
                tokens_cached: 800,
                tokens_out: 300,
                cost_cents: 75,
                estimated_cents: 100,
            },
        )
        .unwrap();
        let dec2 = evaluate_admission(&conn, &req, &diag).unwrap();
        assert!(!dec2.admitted);
        assert_eq!(dec2.status, "blocked_budget");
        assert!(dec2.budget.budget_exceeded);
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn h3_quota_relay_distinguishes_local_observable_vs_uncertain_external_effects() {
        let providers = vec!["claude".to_string(), "codex".to_string()];

        // Efectos locales observables + checkpoint SHA verificado -> relevo seguro.
        let ok = plan_quota_relay("claude", &providers, false, Some("f78e7fc"));
        assert!(ok.can_auto_relay);
        assert_eq!(ok.to_provider.as_deref(), Some("codex"));
        assert!(ok.preserves_permission_ceiling);

        // Efectos externos inciertos -> bloqueado y escalado a Pulso.
        let blk = plan_quota_relay("claude", &providers, true, Some("f78e7fc"));
        assert!(!blk.can_auto_relay);
        assert_eq!(blk.action, "escalate_pulso");
        assert!(blk.to_provider.is_none());
    }

    #[test]
    fn h3_supervision_snapshot_defaults_jev_autonomy_off() {
        let (dir, conn) = test_db();
        record_stage_event(&conn, 7, "/proj/demo", "intencion", "ok", "Intención registrada", "pm").unwrap();
        record_stage_event(&conn, 7, "/proj/demo", "encargo", "prepared", "Encargo compilado", "jev").unwrap();
        let snap = build_supervision_snapshot(&conn, "/proj/demo", sandbox::evaluate_diagnostics(None, true)).unwrap();
        assert_eq!(snap.jev_autonomy_mode, "off");
        assert!(!snap.sandbox.available);
        assert_eq!(snap.recent_events.len(), 2);

        // Unificación T-2: aunque el proyecto pida `on`, una política pausada impone `off`.
        crate::jev::orquestacion::fijar_modo(&conn, "/proj/demo", "on").unwrap();
        assert_eq!(effective_jev_mode(&conn, "/proj/demo"), "on");
        conn.execute(
            "INSERT INTO engineering_autonomy_policies (project, workspace_key, paused) VALUES ('/proj/demo', 'default', 1)",
            [],
        )
        .unwrap();
        assert_eq!(effective_jev_mode(&conn, "/proj/demo"), "off");
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

/// RF-25 / RF-29 / CA-08: fronteras de seguridad de cambios (`docs/validacion-v41/seguridad-cambios.md`).
#[cfg(test)]
#[path = "../tests/seguridad_cambios_rf25_rf29/admission.rs"]
mod seguridad_cambios;
