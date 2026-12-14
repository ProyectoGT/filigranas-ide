//! Flujo de ejecución de Engineering Mode sobre Flow/runs existentes (AE2: AE-11..22).
//!
//! No crea un segundo scheduler ni duplica `tasks`/`runs`. Enlaza requisitos y
//! criterios con `tasks(id)`, genera envelopes de delegación con validación de
//! autoridad/alcance, evalúa políticas de autonomía, impacto y desviaciones de
//! forma determinista (coste 0 LLM).
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

pub(crate) const ROLES: [&str; 6] = ["pm", "researcher", "architect", "implementer", "reviewer", "qa"];
const ENVELOPE_STATUSES: [&str; 5] = ["prepared", "dispatched", "completed", "blocked", "cancelled"];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS engineering_task_links (
           id             INTEGER PRIMARY KEY,
           project        TEXT NOT NULL,
           requirement_id INTEGER NOT NULL REFERENCES engineering_requirements(id) ON DELETE CASCADE,
           criterion_id   INTEGER REFERENCES engineering_criteria(id) ON DELETE CASCADE,
           task_id        INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
           created_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE UNIQUE INDEX IF NOT EXISTS engineering_task_links_uniq
           ON engineering_task_links(requirement_id, COALESCE(criterion_id, 0), task_id);
         CREATE INDEX IF NOT EXISTS engineering_task_links_task
           ON engineering_task_links(project, task_id);

         CREATE TABLE IF NOT EXISTS engineering_envelopes (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           workspace_key      TEXT NOT NULL DEFAULT 'default',
           revision_id        INTEGER NOT NULL REFERENCES engineering_revisions(id) ON DELETE CASCADE,
           task_id            INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
           role               TEXT NOT NULL
                              CHECK(role IN ('pm','researcher','architect','implementer','reviewer','qa')),
           read_only          INTEGER NOT NULL DEFAULT 0,
           checkout_path      TEXT NOT NULL,
           base_sha           TEXT NOT NULL DEFAULT '',
           risk_profile       TEXT NOT NULL DEFAULT 'standard'
                              CHECK(risk_profile IN ('light','standard','critical')),
           user_instruction   TEXT NOT NULL,
           allowed_paths_json TEXT NOT NULL DEFAULT '[]',
           automation_root_id TEXT,
           idempotency_key    TEXT UNIQUE,
           status             TEXT NOT NULL DEFAULT 'prepared'
                              CHECK(status IN ('prepared','dispatched','completed','blocked','cancelled')),
           created_by         TEXT NOT NULL DEFAULT 'user',
           created_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS engineering_envelopes_project
           ON engineering_envelopes(project, id DESC);

         CREATE TABLE IF NOT EXISTS engineering_autonomy_policies (
           project                       TEXT NOT NULL,
           workspace_key                 TEXT NOT NULL DEFAULT 'default',
           allow_ordinary_changes        INTEGER NOT NULL DEFAULT 1,
           allow_tests                   INTEGER NOT NULL DEFAULT 1,
           require_approval_for_critical INTEGER NOT NULL DEFAULT 1,
           require_approval_for_scope    INTEGER NOT NULL DEFAULT 1,
           require_approval_for_delivery INTEGER NOT NULL DEFAULT 1,
           max_budget_cents              INTEGER,
           paused                        INTEGER NOT NULL DEFAULT 0,
           revoked_at                    INTEGER,
           updated_by                    TEXT NOT NULL DEFAULT 'system',
           updated_at                    INTEGER NOT NULL DEFAULT (unixepoch()),
           PRIMARY KEY (project, workspace_key)
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskRequirementLink {
    pub id: i64,
    pub project: String,
    pub requirement_id: i64,
    pub criterion_id: Option<i64>,
    pub task_id: i64,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DelegationEnvelope {
    pub id: i64,
    pub project: String,
    pub workspace_key: String,
    pub revision_id: i64,
    pub task_id: Option<i64>,
    pub role: String,
    pub read_only: bool,
    pub checkout_path: String,
    pub base_sha: String,
    pub risk_profile: String,
    pub user_instruction: String,
    pub allowed_paths: Vec<String>,
    pub automation_root_id: Option<String>,
    pub status: String,
    pub created_by: String,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AutonomyPolicy {
    pub project: String,
    pub workspace_key: String,
    pub allow_ordinary_changes: bool,
    pub allow_tests: bool,
    pub require_approval_for_critical: bool,
    pub require_approval_for_scope: bool,
    pub require_approval_for_delivery: bool,
    pub max_budget_cents: Option<i64>,
    pub paused: bool,
    pub revoked_at: Option<i64>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PolicyDecision {
    pub allowed: bool,
    pub requires_human_decision: bool,
    pub reason: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImpactReport {
    pub requirement_id: i64,
    pub req_key: String,
    pub confirmed_task_ids: Vec<i64>,
    pub confirmed_criterion_keys: Vec<String>,
    pub confirmed_envelope_ids: Vec<i64>,
    pub uncertain_notes: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DriftReport {
    pub revision_id: i64,
    pub orphan_task_ids: Vec<i64>,
    pub unassigned_requirement_keys: Vec<String>,
    pub uncovered_criterion_keys: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContextPack {
    pub project: String,
    pub task_id: i64,
    pub revision_id: Option<i64>,
    pub intent: String,
    pub linked_requirements: Vec<String>,
    pub linked_criteria: Vec<String>,
    pub active_decisions: Vec<String>,
    pub autonomy: AutonomyPolicy,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateEnvelopeInput {
    pub project: String,
    pub workspace_key: Option<String>,
    pub revision_id: i64,
    pub task_id: Option<i64>,
    pub role: String,
    pub read_only: Option<bool>,
    pub checkout_path: String,
    pub base_sha: Option<String>,
    pub risk_profile: Option<String>,
    pub user_instruction: String,
    pub allowed_paths: Option<Vec<String>>,
    pub automation_root_id: Option<String>,
    pub allow_unapproved_spike: Option<bool>,
    pub idempotency_key: Option<String>,
    pub actor_kind: Option<String>,
    pub actor_id: Option<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaveAutonomyPolicyInput {
    pub project: String,
    pub workspace_key: Option<String>,
    pub allow_ordinary_changes: bool,
    pub allow_tests: bool,
    pub require_approval_for_critical: bool,
    pub require_approval_for_scope: bool,
    pub require_approval_for_delivery: bool,
    pub max_budget_cents: Option<i64>,
    pub paused: bool,
    pub revoke: Option<bool>,
    pub actor_kind: Option<String>,
    pub actor_id: Option<String>,
}

fn norm_ws(ws: Option<&str>) -> String {
    ws.map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default")
        .to_string()
}

/// Enlaza un requisito (y opcionalmente un criterio) con una tarea existente de Flow (`tasks.rs`).
/// Valida que ambos pertenezcan al mismo proyecto y es idempotente (AE-13, AE-T10, AE-T18).
pub fn link_task_to_requirement(
    conn: &Connection,
    resolved_project: &str,
    requirement_id: i64,
    criterion_id: Option<i64>,
    task_id: i64,
) -> CmdResult<TaskRequirementLink> {
    let req_project: Option<String> = conn
        .query_row(
            "SELECT c.project
             FROM engineering_requirements r
             JOIN engineering_contracts c ON c.id = r.contract_id
             WHERE r.id = ?1",
            [requirement_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if req_project.as_deref() != Some(resolved_project) {
        return Err("el requisito no pertenece a este proyecto".into());
    }

    if let Some(cid) = criterion_id {
        let crit_req: Option<i64> = conn
            .query_row(
                "SELECT requirement_id FROM engineering_criteria WHERE id = ?1",
                [cid],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        if crit_req != Some(requirement_id) {
            return Err("el criterio no pertenece al requisito indicado".into());
        }
    }

    let task_project: Option<String> = conn
        .query_row("SELECT project FROM tasks WHERE id = ?1", [task_id], |r| r.get(0))
        .optional()
        .map_err(err)?;
    if task_project.as_deref() != Some(resolved_project) {
        return Err("la tarea de Flow no pertenece a este proyecto".into());
    }

    conn.execute(
        "INSERT OR IGNORE INTO engineering_task_links(project, requirement_id, criterion_id, task_id)
         VALUES(?1, ?2, ?3, ?4)",
        params![resolved_project, requirement_id, criterion_id, task_id],
    )
    .map_err(err)?;

    conn.query_row(
        "SELECT id, project, requirement_id, criterion_id, task_id, created_at
         FROM engineering_task_links
         WHERE requirement_id = ?1 AND COALESCE(criterion_id, 0) = COALESCE(?2, 0) AND task_id = ?3",
        params![requirement_id, criterion_id, task_id],
        |r| {
            Ok(TaskRequirementLink {
                id: r.get(0)?,
                project: r.get(1)?,
                requirement_id: r.get(2)?,
                criterion_id: r.get(3)?,
                task_id: r.get(4)?,
                created_at: r.get(5)?,
            })
        },
    )
    .map_err(err)
}

fn read_envelope(conn: &Connection, id: i64) -> CmdResult<DelegationEnvelope> {
    conn.query_row(
        "SELECT id, project, workspace_key, revision_id, task_id, role, read_only,
                checkout_path, base_sha, risk_profile, user_instruction, allowed_paths_json,
                automation_root_id, status, created_by, created_at
         FROM engineering_envelopes WHERE id = ?1",
        [id],
        |r| {
            let paths_json: String = r.get(11)?;
            // Falla cerrado: un alcance corrupto no se lee como «sin rutas» (H1, CA-04).
            let allowed_paths = serde_json::from_str(&paths_json)
                .map_err(|e| rusqlite::Error::FromSqlConversionFailure(11, rusqlite::types::Type::Text, Box::new(e)))?;
            Ok(DelegationEnvelope {
                id: r.get(0)?,
                project: r.get(1)?,
                workspace_key: r.get(2)?,
                revision_id: r.get(3)?,
                task_id: r.get(4)?,
                role: r.get(5)?,
                read_only: r.get::<_, i64>(6)? != 0,
                checkout_path: r.get(7)?,
                base_sha: r.get(8)?,
                risk_profile: r.get(9)?,
                user_instruction: r.get(10)?,
                allowed_paths,
                automation_root_id: r.get(12)?,
                status: r.get(13)?,
                created_by: r.get(14)?,
                created_at: r.get(15)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "envelope de delegación no encontrado".into())
}

const MAX_ENVELOPE_PATHS: usize = 256;
const MAX_ENVELOPE_PATH: usize = 1024;

/// Rutas del alcance de un envelope: relativas al proyecto, sin salir de él (`..`, raíz,
/// unidad, `~`) y acotadas en número y longitud. Devuelve la forma normalizada con `/`.
fn envelope_paths(paths: Vec<String>) -> CmdResult<Vec<String>> {
    if paths.len() > MAX_ENVELOPE_PATHS {
        return Err(format!("allowedPaths admite hasta {MAX_ENVELOPE_PATHS} rutas"));
    }
    paths.iter().map(|raw| {
        let path = raw.trim();
        let invalid = || format!("ruta no permitida en el envelope: debe ser relativa al proyecto y de hasta {MAX_ENVELOPE_PATH} caracteres");
        if path.is_empty() || path.chars().count() > MAX_ENVELOPE_PATH || path.chars().any(char::is_control)
            || path.starts_with('~') || path.contains(['\\', ':']) {
            return Err(invalid());
        }
        let mut parts = Vec::new();
        for component in std::path::Path::new(path).components() {
            match component {
                std::path::Component::Normal(part) => parts.push(part.to_string_lossy().into_owned()),
                std::path::Component::CurDir => {}
                _ => return Err(invalid()),
            }
        }
        if parts.is_empty() { return Err(invalid()); }
        Ok(parts.join("/"))
    }).collect()
}

/// Crea un envelope de delegación verificando proyecto, estado de revisión, rol y permisos de lectura (AE-14, AE-18, AE-20, AE-T19..T20, AE-T25).
pub fn create_delegation_envelope(
    conn: &Connection,
    resolved_project: &str,
    input: CreateEnvelopeInput,
) -> CmdResult<DelegationEnvelope> {
    let role = input.role.trim();
    if !ROLES.contains(&role) {
        return Err("rol de delegación no válido".into());
    }
    let instruction = input.user_instruction.trim();
    if instruction.is_empty() {
        return Err("la instrucción original del usuario es obligatoria en el envelope".into());
    }
    let checkout = input.checkout_path.trim();
    if checkout.is_empty() {
        return Err("checkoutPath es obligatorio en el envelope".into());
    }

    let idemp = input
        .idempotency_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(key) = idemp {
        let existing: Option<i64> = conn
            .query_row(
                "SELECT id FROM engineering_envelopes WHERE idempotency_key = ?1 AND project = ?2",
                params![key, resolved_project],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        if let Some(id) = existing {
            return read_envelope(conn, id);
        }
    }

    // Verificar que la revisión pertenezca al proyecto y comprobar si exige aprobación
    let rev_info: Option<(String, String, String)> = conn
        .query_row(
            "SELECT c.project, r.status, r.risk_profile
             FROM engineering_revisions r
             JOIN engineering_contracts c ON c.id = r.contract_id
             WHERE r.id = ?1",
            [input.revision_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?;
    let (rev_project, rev_status, rev_risk) =
        rev_info.ok_or_else(|| "revisión no encontrada".to_string())?;
    if rev_project != resolved_project {
        return Err("no se puede delegar usando una revisión de otro proyecto".into());
    }

    let risk = input.risk_profile.as_deref().unwrap_or(&rev_risk).trim();
    if !matches!(risk, "light" | "standard" | "critical") {
        return Err("perfil de riesgo no válido".into());
    }

    let spike_ok = input.allow_unapproved_spike.unwrap_or(false);
    if rev_status != "approved" && role == "implementer" && risk != "light" && !spike_ok {
        return Err("no se puede delegar implementación sobre una revisión no aprobada salvo spike explícito".into());
    }

    if let Some(tid) = input.task_id {
        let task_project: Option<String> = conn
            .query_row("SELECT project FROM tasks WHERE id = ?1", [tid], |r| r.get(0))
            .optional()
            .map_err(err)?;
        if task_project.as_deref() != Some(resolved_project) {
            return Err("la tarea indicada pertenece a otro proyecto".into());
        }
    }

    // El revisor siempre es de solo lectura efectiva (AE-18, AE-21, AE-T25)
    let read_only = if role == "reviewer" {
        if input.read_only == Some(false) {
            return Err("el rol reviewer requiere permisos de solo lectura".into());
        }
        true
    } else {
        input.read_only.unwrap_or(false)
    };

    let ws = norm_ws(input.workspace_key.as_deref());
    let policy = get_autonomy_policy(conn, resolved_project, Some(&ws))?;
    if policy.paused || policy.revoked_at.is_some() {
        return Err("la automatización/delegación de este workspace está pausada o revocada".into());
    }

    let paths_json = serde_json::to_string(&envelope_paths(input.allowed_paths.unwrap_or_default())?).map_err(err)?;
    let created_by = input
        .actor_id
        .as_deref()
        .or(input.actor_kind.as_deref())
        .unwrap_or("user")
        .trim();

    conn.execute(
        "INSERT INTO engineering_envelopes(
           project, workspace_key, revision_id, task_id, role, read_only,
           checkout_path, base_sha, risk_profile, user_instruction, allowed_paths_json,
           automation_root_id, idempotency_key, status, created_by
         ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'prepared', ?14)",
        params![
            resolved_project,
            ws,
            input.revision_id,
            input.task_id,
            role,
            i64::from(read_only),
            checkout,
            input.base_sha.as_deref().unwrap_or("").trim(),
            risk,
            instruction,
            paths_json,
            input.automation_root_id.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            idemp,
            created_by
        ],
    )
    .map_err(err)?;
    read_envelope(conn, conn.last_insert_rowid())
}

pub fn update_envelope_status(
    conn: &Connection,
    resolved_project: &str,
    envelope_id: i64,
    status: &str,
) -> CmdResult<DelegationEnvelope> {
    let status = status.trim();
    if !ENVELOPE_STATUSES.contains(&status) {
        return Err("estado de envelope no válido".into());
    }
    let env = read_envelope(conn, envelope_id)?;
    if env.project != resolved_project {
        return Err("el envelope pertenece a otro proyecto".into());
    }
    conn.execute(
        "UPDATE engineering_envelopes SET status = ?2 WHERE id = ?1",
        params![envelope_id, status],
    )
    .map_err(err)?;
    read_envelope(conn, envelope_id)
}

/// Política de autonomía por workspace (AE-19, AE-22, AE-T26, AE-T31).
pub fn get_autonomy_policy(
    conn: &Connection,
    resolved_project: &str,
    workspace_key: Option<&str>,
) -> CmdResult<AutonomyPolicy> {
    let ws = norm_ws(workspace_key);
    let row = conn
        .query_row(
            "SELECT project, workspace_key, allow_ordinary_changes, allow_tests,
                    require_approval_for_critical, require_approval_for_scope,
                    require_approval_for_delivery, max_budget_cents, paused, revoked_at
             FROM engineering_autonomy_policies
             WHERE project = ?1 AND workspace_key = ?2",
            params![resolved_project, ws],
            |r| {
                Ok(AutonomyPolicy {
                    project: r.get(0)?,
                    workspace_key: r.get(1)?,
                    allow_ordinary_changes: r.get::<_, i64>(2)? != 0,
                    allow_tests: r.get::<_, i64>(3)? != 0,
                    require_approval_for_critical: r.get::<_, i64>(4)? != 0,
                    require_approval_for_scope: r.get::<_, i64>(5)? != 0,
                    require_approval_for_delivery: r.get::<_, i64>(6)? != 0,
                    max_budget_cents: r.get(7)?,
                    paused: r.get::<_, i64>(8)? != 0,
                    revoked_at: r.get(9)?,
                })
            },
        )
        .optional()
        .map_err(err)?;
    Ok(row.unwrap_or(AutonomyPolicy {
        project: resolved_project.to_string(),
        workspace_key: ws,
        allow_ordinary_changes: true,
        allow_tests: true,
        require_approval_for_critical: true,
        require_approval_for_scope: true,
        require_approval_for_delivery: true,
        max_budget_cents: None,
        paused: false,
        revoked_at: None,
    }))
}

pub fn save_autonomy_policy(
    conn: &Connection,
    resolved_project: &str,
    input: SaveAutonomyPolicyInput,
) -> CmdResult<AutonomyPolicy> {
    let actor_kind = input.actor_kind.as_deref().unwrap_or("user").trim();
    if actor_kind != "user" {
        return Err("solo el usuario autorizado puede modificar la política de autonomía".into());
    }
    let ws = norm_ws(input.workspace_key.as_deref());
    let updated_by = input.actor_id.as_deref().unwrap_or("user").trim();
    let revoke = input.revoke.unwrap_or(false);

    conn.execute(
        "INSERT INTO engineering_autonomy_policies(
           project, workspace_key, allow_ordinary_changes, allow_tests,
           require_approval_for_critical, require_approval_for_scope,
           require_approval_for_delivery, max_budget_cents, paused, revoked_at,
           updated_by, updated_at
         ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, CASE WHEN ?10 = 1 THEN unixepoch() ELSE NULL END, ?11, unixepoch())
         ON CONFLICT(project, workspace_key) DO UPDATE SET
           allow_ordinary_changes = excluded.allow_ordinary_changes,
           allow_tests = excluded.allow_tests,
           require_approval_for_critical = excluded.require_approval_for_critical,
           require_approval_for_scope = excluded.require_approval_for_scope,
           require_approval_for_delivery = excluded.require_approval_for_delivery,
           max_budget_cents = excluded.max_budget_cents,
           paused = excluded.paused,
           revoked_at = CASE WHEN ?10 = 1 THEN unixepoch() ELSE engineering_autonomy_policies.revoked_at END,
           updated_by = excluded.updated_by,
           updated_at = unixepoch()",
        params![
            resolved_project,
            ws,
            i64::from(input.allow_ordinary_changes),
            i64::from(input.allow_tests),
            i64::from(input.require_approval_for_critical),
            i64::from(input.require_approval_for_scope),
            i64::from(input.require_approval_for_delivery),
            input.max_budget_cents,
            i64::from(input.paused || revoke),
            i64::from(revoke),
            updated_by
        ],
    )
    .map_err(err)?;
    get_autonomy_policy(conn, resolved_project, Some(&ws))
}

/// Evalúa de forma determinista si una acción está autorizada por la política efectiva (AE-19, AE-T26).
pub fn evaluate_autonomy_action(
    policy: &AutonomyPolicy,
    action_kind: &str,
    risk_profile: &str,
    projected_budget_cents: Option<i64>,
) -> PolicyDecision {
    if policy.revoked_at.is_some() {
        return PolicyDecision {
            allowed: false,
            requires_human_decision: true,
            reason: "política revocada: requiere nueva autorización humana".into(),
        };
    }
    if policy.paused {
        return PolicyDecision {
            allowed: false,
            requires_human_decision: true,
            reason: "automatización pausada manualmente".into(),
        };
    }
    if let (Some(limit), Some(projected)) = (policy.max_budget_cents, projected_budget_cents) {
        if projected > limit {
            return PolicyDecision {
                allowed: false,
                requires_human_decision: true,
                reason: format!("gasto proyectado ({projected}c) supera el límite ({limit}c)"),
            };
        }
    }
    if risk_profile == "critical" && policy.require_approval_for_critical {
        return PolicyDecision {
            allowed: false,
            requires_human_decision: true,
            reason: "cambio de perfil crítico requiere decisión humana".into(),
        };
    }
    match action_kind {
        "scope_change" if policy.require_approval_for_scope => PolicyDecision {
            allowed: false,
            requires_human_decision: true,
            reason: "cambio material de alcance requiere aprobación humana".into(),
        },
        "delivery" if policy.require_approval_for_delivery => PolicyDecision {
            allowed: false,
            requires_human_decision: true,
            reason: "publicación/entrega requiere autorización separada".into(),
        },
        "run_tests" if policy.allow_tests => PolicyDecision {
            allowed: true,
            requires_human_decision: false,
            reason: "ejecución de pruebas autorizada por política".into(),
        },
        "ordinary_change" if policy.allow_ordinary_changes => PolicyDecision {
            allowed: true,
            requires_human_decision: false,
            reason: "cambio ordinario autorizado por política".into(),
        },
        _ => PolicyDecision {
            allowed: false,
            requires_human_decision: true,
            reason: format!("acción '{action_kind}' fuera del ámbito delegado"),
        },
    }
}

/// Análisis de impacto determinista sobre enlaces confirmados de un requisito (AE-15, AE-T21).
pub fn analyze_requirement_impact(
    conn: &Connection,
    resolved_project: &str,
    requirement_id: i64,
) -> CmdResult<ImpactReport> {
    let req_row: Option<(String, String)> = conn
        .query_row(
            "SELECT c.project, r.req_key
             FROM engineering_requirements r
             JOIN engineering_contracts c ON c.id = r.contract_id
             WHERE r.id = ?1",
            [requirement_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;
    let (project, req_key) = req_row.ok_or_else(|| "requisito no encontrado".to_string())?;
    if project != resolved_project {
        return Err("el requisito no pertenece a este proyecto".into());
    }

    let mut stmt_tasks = conn
        .prepare("SELECT DISTINCT task_id FROM engineering_task_links WHERE requirement_id = ?1 ORDER BY task_id ASC")
        .map_err(err)?;
    let confirmed_task_ids: Vec<i64> = stmt_tasks
        .query_map([requirement_id], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let mut stmt_crits = conn
        .prepare("SELECT crit_key FROM engineering_criteria WHERE requirement_id = ?1 ORDER BY id ASC")
        .map_err(err)?;
    let confirmed_criterion_keys: Vec<String> = stmt_crits
        .query_map([requirement_id], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let mut confirmed_envelope_ids = Vec::new();
    for tid in &confirmed_task_ids {
        let mut stmt_env = conn
            .prepare("SELECT id FROM engineering_envelopes WHERE project = ?1 AND task_id = ?2 ORDER BY id ASC")
            .map_err(err)?;
        let ids: Vec<i64> = stmt_env
            .query_map(params![resolved_project, tid], |r| r.get(0))
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        confirmed_envelope_ids.extend(ids);
    }

    let mut uncertain_notes = vec![
        "dependencias indirectas en el código fuera de enlaces explícitos requieren inspección adicional".into(),
    ];
    if confirmed_task_ids.is_empty() {
        uncertain_notes.push("el requisito no tiene tareas enlazadas todavía; no asumir impacto cero".into());
    }

    Ok(ImpactReport {
        requirement_id,
        req_key,
        confirmed_task_ids,
        confirmed_criterion_keys,
        confirmed_envelope_ids,
        uncertain_notes,
    })
}

/// Detecta desviaciones entre baseline y tareas de Flow (AE-16, AE-T23). Coste 0 LLM.
pub fn detect_drift(
    conn: &Connection,
    resolved_project: &str,
    revision_id: i64,
) -> CmdResult<DriftReport> {
    let rev_project: Option<String> = conn
        .query_row(
            "SELECT c.project FROM engineering_revisions r
             JOIN engineering_contracts c ON c.id = r.contract_id
             WHERE r.id = ?1",
            [revision_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if rev_project.as_deref() != Some(resolved_project) {
        return Err("la revisión no pertenece a este proyecto".into());
    }

    let mut stmt_orphans = conn
        .prepare(
            "SELECT t.id FROM tasks t
             WHERE t.project = ?1
               AND NOT EXISTS (SELECT 1 FROM engineering_task_links l WHERE l.task_id = t.id)
             ORDER BY t.id ASC",
        )
        .map_err(err)?;
    let orphan_task_ids: Vec<i64> = stmt_orphans
        .query_map([resolved_project], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let mut stmt_unassigned = conn
        .prepare(
            "SELECT r.req_key FROM engineering_requirements r
             WHERE r.revision_id = ?1
               AND NOT EXISTS (SELECT 1 FROM engineering_task_links l WHERE l.requirement_id = r.id)
             ORDER BY r.id ASC",
        )
        .map_err(err)?;
    let unassigned_requirement_keys: Vec<String> = stmt_unassigned
        .query_map([revision_id], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let mut stmt_uncovered = conn
        .prepare(
            "SELECT cr.crit_key
             FROM engineering_criteria cr
             JOIN engineering_requirements r ON r.id = cr.requirement_id
             WHERE r.revision_id = ?1 AND cr.required = 1
               AND NOT EXISTS (
                 SELECT 1 FROM engineering_task_links l
                 WHERE l.requirement_id = r.id AND (l.criterion_id IS NULL OR l.criterion_id = cr.id)
               )
             ORDER BY cr.id ASC",
        )
        .map_err(err)?;
    let uncovered_criterion_keys: Vec<String> = stmt_uncovered
        .query_map([revision_id], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    Ok(DriftReport {
        revision_id,
        orphan_task_ids,
        unassigned_requirement_keys,
        uncovered_criterion_keys,
    })
}

/// Construye el paquete mínimo de contexto para una tarea: solo requisitos enlazados y ADRs vigentes (`accepted`),
/// excluyendo decisiones supersedidas o rechazadas (AE-11, AE-17, AE-T14, AE-T15).
pub fn build_context_pack(
    conn: &Connection,
    resolved_project: &str,
    task_id: i64,
    workspace_key: Option<&str>,
) -> CmdResult<ContextPack> {
    let task_project: Option<String> = conn
        .query_row("SELECT project FROM tasks WHERE id = ?1", [task_id], |r| r.get(0))
        .optional()
        .map_err(err)?;
    if task_project.as_deref() != Some(resolved_project) {
        return Err("la tarea no pertenece a este proyecto".into());
    }

    let snap = crate::engineering::get_snapshot(conn, resolved_project, workspace_key)?;
    let revision_id = snap.active_revision.as_ref().map(|r| r.id);
    let intent = snap
        .active_revision
        .as_ref()
        .map(|r| r.intent.clone())
        .unwrap_or_default();

    let mut stmt_reqs = conn
        .prepare(
            "SELECT DISTINCT r.req_key || ': ' || r.title
             FROM engineering_task_links l
             JOIN engineering_requirements r ON r.id = l.requirement_id
             WHERE l.task_id = ?1
             ORDER BY r.id ASC",
        )
        .map_err(err)?;
    let linked_requirements: Vec<String> = stmt_reqs
        .query_map([task_id], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let mut stmt_crits = conn
        .prepare(
            "SELECT DISTINCT cr.crit_key || ': ' || cr.description
             FROM engineering_task_links l
             JOIN engineering_criteria cr ON cr.requirement_id = l.requirement_id
             WHERE l.task_id = ?1 AND (l.criterion_id IS NULL OR l.criterion_id = cr.id)
             ORDER BY cr.id ASC",
        )
        .map_err(err)?;
    let linked_criteria: Vec<String> = stmt_crits
        .query_map([task_id], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    // Solo ADRs vigentes (`accepted`), nunca supersedidas ni rechazadas (AE-11, AE-T14)
    let active_decisions: Vec<String> = snap
        .decisions
        .into_iter()
        .filter(|d| d.status == "accepted")
        .map(|d| format!("{}: {}", d.decision_key, d.title))
        .collect();

    let autonomy = get_autonomy_policy(conn, resolved_project, workspace_key)?;

    Ok(ContextPack {
        project: resolved_project.to_string(),
        task_id,
        revision_id,
        intent,
        linked_requirements,
        linked_criteria,
        active_decisions,
        autonomy,
    })
}

/// Preflight determinista de Engineering Mode para `delegate::validate_side_effects`.
/// - En modo `direct` sin riesgo `critical` es no-op (coste 0, sin fricción en chats libres: AE-01, AE-36).
/// - En modo `engineering` o ante cambio `critical`, verifica política de autonomía (pausa/revocación/crítico)
///   antes de crear tareas o worktrees, y devuelve una cabecera compacta de contexto vigente (AE-14, AE-17, AE-19).
pub fn preflight_delegation(
    conn: &Connection,
    resolved_project: &str,
    workspace_key: Option<&str>,
    changed_paths: &[String],
    summary: &str,
) -> CmdResult<Option<String>> {
    let ws = crate::engineering::get_workspace_state(conn, resolved_project, workspace_key)?;
    let classified = crate::engineering::classify_risk_deterministic(changed_paths, summary);
    let effective_critical = ws.risk_profile == "critical" || classified.profile == "critical";

    if ws.mode == "direct" && !effective_critical {
        return Ok(None);
    }

    let policy = get_autonomy_policy(conn, resolved_project, workspace_key)?;
    if policy.revoked_at.is_some() {
        return Err("delegación bloqueada: la política de ingeniería está revocada".into());
    }
    if policy.paused {
        return Err("delegación bloqueada: la automatización de ingeniería está pausada".into());
    }

    let snap = crate::engineering::get_snapshot(conn, resolved_project, workspace_key)?;
    if effective_critical && policy.require_approval_for_critical && snap.active_revision.is_none() {
        return Err(format!(
            "delegación crítica bloqueada sin baseline aprobado ({})",
            classified.reasons.join("; ")
        ));
    }

    let Some(ref rev) = snap.active_revision else {
        return Ok(None);
    };
    let active_adrs: Vec<String> = snap
        .decisions
        .iter()
        .filter(|d| d.status == "accepted")
        .map(|d| format!("{}: {}", d.decision_key, d.title))
        .collect();
    let mut header = format!("[Engineering R{} · {}] {}", rev.revision_no, rev.risk_profile, rev.intent);
    if !active_adrs.is_empty() {
        header.push_str(&format!(" | ADRs vigentes: {}", active_adrs.join("; ")));
    }
    Ok(Some(header))
}

// --- Comandos IPC Tauri ---

#[tauri::command]
pub fn engineering_link_task(
    app: AppHandle,
    project: String,
    requirement_id: i64,
    criterion_id: Option<i64>,
    task_id: i64,
) -> CmdResult<TaskRequirementLink> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    link_task_to_requirement(&conn, &resolved, requirement_id, criterion_id, task_id)
}

#[tauri::command]
pub fn engineering_create_envelope(
    app: AppHandle,
    input: CreateEnvelopeInput,
) -> CmdResult<DelegationEnvelope> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &input.project)?;
    create_delegation_envelope(&conn, &resolved, input)
}

#[tauri::command]
pub fn engineering_update_envelope_status(
    app: AppHandle,
    project: String,
    envelope_id: i64,
    status: String,
) -> CmdResult<DelegationEnvelope> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    update_envelope_status(&conn, &resolved, envelope_id, &status)
}

#[tauri::command]
pub fn engineering_get_autonomy_policy(
    app: AppHandle,
    project: String,
    workspace_key: Option<String>,
) -> CmdResult<AutonomyPolicy> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    get_autonomy_policy(&conn, &resolved, workspace_key.as_deref())
}

#[tauri::command]
pub fn engineering_save_autonomy_policy(
    app: AppHandle,
    input: SaveAutonomyPolicyInput,
) -> CmdResult<AutonomyPolicy> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &input.project)?;
    save_autonomy_policy(&conn, &resolved, input)
}

#[tauri::command]
pub fn engineering_evaluate_autonomy(
    app: AppHandle,
    project: String,
    workspace_key: Option<String>,
    action_kind: String,
    risk_profile: String,
    projected_budget_cents: Option<i64>,
) -> CmdResult<PolicyDecision> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    let policy = get_autonomy_policy(&conn, &resolved, workspace_key.as_deref())?;
    Ok(evaluate_autonomy_action(&policy, &action_kind, &risk_profile, projected_budget_cents))
}

#[tauri::command]
pub fn engineering_analyze_impact(
    app: AppHandle,
    project: String,
    requirement_id: i64,
) -> CmdResult<ImpactReport> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    analyze_requirement_impact(&conn, &resolved, requirement_id)
}

#[tauri::command]
pub fn engineering_detect_drift(
    app: AppHandle,
    project: String,
    revision_id: i64,
) -> CmdResult<DriftReport> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    detect_drift(&conn, &resolved, revision_id)
}

#[tauri::command]
pub fn engineering_context_pack(
    app: AppHandle,
    project: String,
    task_id: i64,
    workspace_key: Option<String>,
) -> CmdResult<ContextPack> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    build_context_pack(&conn, &resolved, task_id, workspace_key.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engineering::{
        approve_revision, create_revision, resolve_decision, save_decision, upsert_criterion,
        upsert_requirement, CreateRevisionInput, SaveDecisionInput, UpsertCriterionInput,
        UpsertRequirementInput,
    };
    use std::path::Path;

    fn test_db() -> Connection {
        crate::db::open(Path::new(":memory:")).expect("db")
    }

    fn insert_flow_task(conn: &Connection, project: &str, title: &str) -> i64 {
        conn.execute(
            "INSERT INTO tasks(project, title, goal, criteria, priority, risk, status)
             VALUES(?1, ?2, 'goal', 'criteria', 'normal', 'low', 'pending')",
            params![project, title],
        )
        .unwrap();
        conn.last_insert_rowid()
    }

    #[test]
    fn ae_t18_t19_t20_t25_envelopes_enforce_approval_readonly_and_project_scope() {
        let conn = test_db();
        let r1 = create_revision(
            &conn,
            "/tmp/p1",
            CreateRevisionInput {
                project: "/tmp/p1".into(),
                intent: "Núcleo de pagos".into(),
                risk_profile: Some("standard".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let t1 = insert_flow_task(&conn, "/tmp/p1", "Implementar webhook");
        let t_other = insert_flow_task(&conn, "/tmp/p2", "Tarea ajena");

        // Bloquea implementación sobre revisión no aprobada sin spike explícito (AE-T11)
        assert!(create_delegation_envelope(
            &conn,
            "/tmp/p1",
            CreateEnvelopeInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                revision_id: r1.id,
                task_id: Some(t1),
                role: "implementer".into(),
                read_only: None,
                checkout_path: "/tmp/p1".into(),
                base_sha: Some("abc1234".into()),
                risk_profile: None,
                user_instruction: "Implementar pagos".into(),
                allowed_paths: None,
                automation_root_id: None,
                allow_unapproved_spike: None,
                idempotency_key: None,
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .is_err());

        // Spike explícito sí se permite (AE-T16)
        let spike = create_delegation_envelope(
            &conn,
            "/tmp/p1",
            CreateEnvelopeInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                revision_id: r1.id,
                task_id: Some(t1),
                role: "implementer".into(),
                read_only: None,
                checkout_path: "/tmp/p1".into(),
                base_sha: Some("abc1234".into()),
                risk_profile: None,
                user_instruction: "Spike reversible".into(),
                allowed_paths: Some(vec!["src/spike.rs".into()]),
                automation_root_id: Some("root-1".into()),
                allow_unapproved_spike: Some(true),
                idempotency_key: Some("env-spike-1".into()),
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .unwrap();
        assert_eq!(spike.user_instruction, "Spike reversible");

        // Aprobar R1 y probar revisor en solo lectura (AE-T25) + bloqueo cross-project (AE-T20)
        approve_revision(&conn, "/tmp/p1", r1.id, None, Some("user"), Some("bilal"), None, None).unwrap();
        assert!(create_delegation_envelope(
            &conn,
            "/tmp/p1",
            CreateEnvelopeInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                revision_id: r1.id,
                task_id: Some(t_other),
                role: "implementer".into(),
                read_only: None,
                checkout_path: "/tmp/p1".into(),
                base_sha: None,
                risk_profile: None,
                user_instruction: "Cruzar proyecto".into(),
                allowed_paths: None,
                automation_root_id: None,
                allow_unapproved_spike: None,
                idempotency_key: None,
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .is_err());

        assert!(create_delegation_envelope(
            &conn,
            "/tmp/p1",
            CreateEnvelopeInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                revision_id: r1.id,
                task_id: Some(t1),
                role: "reviewer".into(),
                read_only: Some(false),
                checkout_path: "/tmp/p1".into(),
                base_sha: Some("abc1234".into()),
                risk_profile: None,
                user_instruction: "Revisar diff".into(),
                allowed_paths: None,
                automation_root_id: None,
                allow_unapproved_spike: None,
                idempotency_key: None,
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .is_err());

        let rev_env = create_delegation_envelope(
            &conn,
            "/tmp/p1",
            CreateEnvelopeInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                revision_id: r1.id,
                task_id: Some(t1),
                role: "reviewer".into(),
                read_only: None,
                checkout_path: "/tmp/p1".into(),
                base_sha: Some("abc1234".into()),
                risk_profile: None,
                user_instruction: "Revisar diff".into(),
                allowed_paths: None,
                automation_root_id: None,
                allow_unapproved_spike: None,
                idempotency_key: None,
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .unwrap();
        assert!(rev_env.read_only);
    }

    #[test]
    fn ae_t21_t23_t14_impact_drift_and_context_pack_exclude_superseded_adrs() {
        let conn = test_db();
        let r1 = create_revision(
            &conn,
            "/tmp/p1",
            CreateRevisionInput {
                project: "/tmp/p1".into(),
                intent: "Control de cambios".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let req1 = upsert_requirement(
            &conn,
            "/tmp/p1",
            UpsertRequirementInput {
                project: "/tmp/p1".into(),
                revision_id: r1.id,
                req_key: "REQ-1".into(),
                title: "Requisito asignado".into(),
                description: None,
                req_type: None,
                priority: Some("P0".into()),
                source_anchor: None,
                actor_kind: Some("user".into()),
            },
        )
        .unwrap();
        let req2 = upsert_requirement(
            &conn,
            "/tmp/p1",
            UpsertRequirementInput {
                project: "/tmp/p1".into(),
                revision_id: r1.id,
                req_key: "REQ-2".into(),
                title: "Requisito sin asignar".into(),
                description: None,
                req_type: None,
                priority: Some("P1".into()),
                source_anchor: None,
                actor_kind: Some("user".into()),
            },
        )
        .unwrap();
        let c1 = upsert_criterion(
            &conn,
            "/tmp/p1",
            UpsertCriterionInput {
                project: "/tmp/p1".into(),
                requirement_id: req1.id,
                crit_key: "CRIT-1.1".into(),
                description: "Criterio cubierto".into(),
                kind: None,
                required: Some(true),
                verification_method: None,
                actor_kind: Some("user".into()),
            },
        )
        .unwrap();
        upsert_criterion(
            &conn,
            "/tmp/p1",
            UpsertCriterionInput {
                project: "/tmp/p1".into(),
                requirement_id: req2.id,
                crit_key: "CRIT-2.1".into(),
                description: "Criterio descubierto".into(),
                kind: None,
                required: Some(true),
                verification_method: None,
                actor_kind: Some("user".into()),
            },
        )
        .unwrap();
        approve_revision(&conn, "/tmp/p1", r1.id, None, Some("user"), Some("bilal"), None, None).unwrap();

        let d_old = save_decision(
            &conn,
            "/tmp/p1",
            SaveDecisionInput {
                project: "/tmp/p1".into(),
                revision_id: Some(r1.id),
                decision_key: "ADR-OLD".into(),
                title: "Regla vieja".into(),
                context: None,
                alternatives: None,
                decision: None,
                consequences: None,
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .unwrap();
        let d_new = save_decision(
            &conn,
            "/tmp/p1",
            SaveDecisionInput {
                project: "/tmp/p1".into(),
                revision_id: Some(r1.id),
                decision_key: "ADR-NEW".into(),
                title: "Regla vigente".into(),
                context: None,
                alternatives: None,
                decision: None,
                consequences: None,
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .unwrap();
        resolve_decision(&conn, "/tmp/p1", d_new.id, "accepted", None, Some("user"), None).unwrap();
        resolve_decision(&conn, "/tmp/p1", d_old.id, "superseded", Some(d_new.id), Some("user"), None).unwrap();

        let t_linked = insert_flow_task(&conn, "/tmp/p1", "Tarea enlazada");
        let t_orphan = insert_flow_task(&conn, "/tmp/p1", "Tarea huérfana");
        link_task_to_requirement(&conn, "/tmp/p1", req1.id, Some(c1.id), t_linked).unwrap();

        let impact = analyze_requirement_impact(&conn, "/tmp/p1", req1.id).unwrap();
        assert_eq!(impact.confirmed_task_ids, vec![t_linked]);
        assert_eq!(impact.confirmed_criterion_keys, vec!["CRIT-1.1"]);

        let drift = detect_drift(&conn, "/tmp/p1", r1.id).unwrap();
        assert_eq!(drift.orphan_task_ids, vec![t_orphan]);
        assert_eq!(drift.unassigned_requirement_keys, vec!["REQ-2"]);
        assert_eq!(drift.uncovered_criterion_keys, vec!["CRIT-2.1"]);

        let pack = build_context_pack(&conn, "/tmp/p1", t_linked, None).unwrap();
        assert_eq!(pack.active_decisions, vec!["ADR-NEW: Regla vigente"]);
        assert_eq!(pack.linked_criteria, vec!["CRIT-1.1: Criterio cubierto"]);
    }

    #[test]
    fn ae_t26_t31_autonomy_policy_blocks_over_budget_critical_and_revoked() {
        let conn = test_db();
        let policy = save_autonomy_policy(
            &conn,
            "/tmp/p1",
            SaveAutonomyPolicyInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                allow_ordinary_changes: true,
                allow_tests: true,
                require_approval_for_critical: true,
                require_approval_for_scope: true,
                require_approval_for_delivery: true,
                max_budget_cents: Some(500),
                paused: false,
                revoke: None,
                actor_kind: Some("user".into()),
                actor_id: Some("bilal".into()),
            },
        )
        .unwrap();

        assert!(evaluate_autonomy_action(&policy, "ordinary_change", "standard", Some(200)).allowed);
        assert!(!evaluate_autonomy_action(&policy, "ordinary_change", "standard", Some(600)).allowed);
        assert!(!evaluate_autonomy_action(&policy, "ordinary_change", "critical", Some(100)).allowed);
        assert!(!evaluate_autonomy_action(&policy, "delivery", "light", Some(10)).allowed);

        let revoked = save_autonomy_policy(
            &conn,
            "/tmp/p1",
            SaveAutonomyPolicyInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                allow_ordinary_changes: true,
                allow_tests: true,
                require_approval_for_critical: true,
                require_approval_for_scope: true,
                require_approval_for_delivery: true,
                max_budget_cents: Some(500),
                paused: true,
                revoke: Some(true),
                actor_kind: Some("user".into()),
                actor_id: Some("bilal".into()),
            },
        )
        .unwrap();
        assert!(!evaluate_autonomy_action(&revoked, "run_tests", "light", Some(1)).allowed);
    }

    #[test]
    fn ae_preflight_delegation_is_noop_in_direct_mode_and_blocks_critical_or_paused() {
        let conn = test_db();
        // En modo direct + cambio ligero es no-op (AE-01, AE-36)
        assert_eq!(
            preflight_delegation(&conn, "/tmp/p1", None, &["docs/readme.md".into()], "typo").unwrap(),
            None
        );
        // En modo direct + ruta crítica sin baseline aprobado -> bloqueado (AE-03, AE-19)
        assert!(preflight_delegation(&conn, "/tmp/p1", None, &["src-tauri/src/approval.rs".into()], "cambio").is_err());

        // Con baseline aprobado devuelve cabecera compacta con ADRs vigentes
        let r1 = create_revision(
            &conn,
            "/tmp/p1",
            CreateRevisionInput {
                project: "/tmp/p1".into(),
                intent: "Endurecer aprobaciones".into(),
                ..Default::default()
            },
        )
        .unwrap();
        approve_revision(&conn, "/tmp/p1", r1.id, None, Some("user"), Some("bilal"), None, None).unwrap();
        let header = preflight_delegation(&conn, "/tmp/p1", None, &["src-tauri/src/approval.rs".into()], "cambio")
            .unwrap()
            .expect("debe devolver cabecera de contexto");
        assert!(header.contains("Engineering R1"));
        assert!(header.contains("Endurecer aprobaciones"));

        // Pausar política bloquea delegación antes de efectos (AE-22, AE-T31)
        save_autonomy_policy(
            &conn,
            "/tmp/p1",
            SaveAutonomyPolicyInput {
                project: "/tmp/p1".into(),
                workspace_key: None,
                allow_ordinary_changes: true,
                allow_tests: true,
                require_approval_for_critical: true,
                require_approval_for_scope: true,
                require_approval_for_delivery: true,
                max_budget_cents: None,
                paused: true,
                revoke: None,
                actor_kind: Some("user".into()),
                actor_id: None,
            },
        )
        .unwrap();
        assert!(preflight_delegation(&conn, "/tmp/p1", None, &["src-tauri/src/approval.rs".into()], "cambio").is_err());
    }
}

#[cfg(test)]
#[path = "../tests/h1_brain_policies/engineering_envelopes.rs"]
mod h1_engineering_envelopes;
