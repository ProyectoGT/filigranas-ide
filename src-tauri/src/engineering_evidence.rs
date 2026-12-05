//! Verificación, evidencias inmutables, vigencia y gates deterministas (AE3: AE-23..28).
//!
//! Reglas clave (ADR-002 y Spec v1.1):
//! - Evidencias inmutables (solo INSERT; un nuevo intento nunca borra fallos previos).
//! - Payloads pesados van a blobs externos (`blob_ref`), no inline en SQLite.
//! - Working tree sucio (`worktree_state = 'dirty'` + `dirty_tree_hash`) sirve para diagnóstico,
//!   nunca habilita aceptación de candidata entregable (exige árbol limpio sobre `candidate_sha`).
//! - Contadores y gates 100% deterministas en Rust (0 llamadas a LLM).
//! - Aceptación técnica nunca concede merge, publicación ni despliegue.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

const CASE_METHODS: [&str; 8] = [
    "unit",
    "contract_fixture",
    "integration",
    "e2e",
    "manual_native",
    "security",
    "performance",
    "real_provider",
];
const OUTCOMES: [&str; 7] = [
    "passed",
    "failed",
    "partial",
    "blocked",
    "not_run",
    "stale",
    "not_applicable_justified",
];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS engineering_test_cases (
           id                INTEGER PRIMARY KEY,
           project           TEXT NOT NULL,
           criterion_id      INTEGER NOT NULL REFERENCES engineering_criteria(id) ON DELETE CASCADE,
           case_key          TEXT NOT NULL,
           title             TEXT NOT NULL,
           method            TEXT NOT NULL DEFAULT 'unit'
                             CHECK(method IN ('unit','contract_fixture','integration','e2e','manual_native','security','performance','real_provider')),
           variant           TEXT NOT NULL DEFAULT 'local',
           required_for_gate INTEGER NOT NULL DEFAULT 1,
           command_hint      TEXT NOT NULL DEFAULT '',
           created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(criterion_id, case_key)
         );
         CREATE TABLE IF NOT EXISTS engineering_evidences (
           id              INTEGER PRIMARY KEY,
           project         TEXT NOT NULL,
           revision_id     INTEGER NOT NULL REFERENCES engineering_revisions(id) ON DELETE CASCADE,
           criterion_id    INTEGER NOT NULL REFERENCES engineering_criteria(id) ON DELETE CASCADE,
           case_id         INTEGER REFERENCES engineering_test_cases(id) ON DELETE SET NULL,
           outcome         TEXT NOT NULL
                           CHECK(outcome IN ('passed','failed','partial','blocked','not_run','stale','not_applicable_justified')),
           method          TEXT NOT NULL DEFAULT 'unit',
           base_sha        TEXT NOT NULL,
           dirty_tree_hash TEXT,
           worktree_state  TEXT NOT NULL DEFAULT 'clean' CHECK(worktree_state IN ('clean','dirty')),
           environment     TEXT NOT NULL DEFAULT 'local',
           command_run     TEXT NOT NULL DEFAULT '',
           summary         TEXT NOT NULL DEFAULT '',
           blob_ref        TEXT,
           justification   TEXT,
           actor_kind      TEXT NOT NULL CHECK(actor_kind IN ('user','agent','system')),
           actor_id        TEXT NOT NULL DEFAULT '',
           created_at      INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS engineering_evidences_lookup
           ON engineering_evidences(project, revision_id, criterion_id, id DESC);
         CREATE TABLE IF NOT EXISTS engineering_evidence_equivalences (
           id          INTEGER PRIMARY KEY,
           project     TEXT NOT NULL,
           evidence_id INTEGER NOT NULL REFERENCES engineering_evidences(id) ON DELETE CASCADE,
           target_sha  TEXT NOT NULL,
           reason      TEXT NOT NULL,
           approved_by TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(evidence_id, target_sha)
         );
         CREATE TABLE IF NOT EXISTS engineering_acceptances (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           revision_id        INTEGER NOT NULL REFERENCES engineering_revisions(id) ON DELETE CASCADE,
           candidate_sha      TEXT NOT NULL,
           gate_status        TEXT NOT NULL,
           partial_scope      INTEGER NOT NULL DEFAULT 0,
           scope_note         TEXT NOT NULL DEFAULT '',
           residual_risks     TEXT NOT NULL DEFAULT '',
           accepted_by        TEXT NOT NULL,
           merge_authorized   INTEGER NOT NULL DEFAULT 0,
           publish_authorized INTEGER NOT NULL DEFAULT 0,
           deploy_authorized  INTEGER NOT NULL DEFAULT 0,
           created_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS engineering_acceptances_project
           ON engineering_acceptances(project, id DESC);",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TestCase {
    pub id: i64,
    pub project: String,
    pub criterion_id: i64,
    pub case_key: String,
    pub title: String,
    pub method: String,
    pub variant: String,
    pub required_for_gate: bool,
    pub command_hint: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceRecord {
    pub id: i64,
    pub project: String,
    pub revision_id: i64,
    pub criterion_id: i64,
    pub case_id: Option<i64>,
    pub outcome: String,
    pub method: String,
    pub base_sha: String,
    pub dirty_tree_hash: Option<String>,
    pub worktree_state: String,
    pub environment: String,
    pub command_run: String,
    pub summary: String,
    pub blob_ref: Option<String>,
    pub justification: Option<String>,
    pub actor_kind: String,
    pub actor_id: String,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CriterionGateDetail {
    pub criterion_id: i64,
    pub crit_key: String,
    pub required: bool,
    pub effective_status: String,
    pub latest_evidence_id: Option<i64>,
    pub reason: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GateCounters {
    pub total_criteria: usize,
    pub required_criteria: usize,
    pub passed: usize,
    pub failed: usize,
    pub partial: usize,
    pub blocked: usize,
    pub stale: usize,
    pub not_run: usize,
    pub not_applicable_justified: usize,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GateEvaluation {
    pub project: String,
    pub revision_id: i64,
    pub candidate_sha: String,
    pub worktree_state: String,
    pub gate_status: String,
    pub deliverable: bool,
    pub counters: GateCounters,
    pub criteria: Vec<CriterionGateDetail>,
    pub blocking_reasons: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CandidateAcceptance {
    pub id: i64,
    pub project: String,
    pub revision_id: i64,
    pub candidate_sha: String,
    pub gate_status: String,
    pub partial_scope: bool,
    pub scope_note: String,
    pub residual_risks: String,
    pub accepted_by: String,
    pub merge_authorized: bool,
    pub publish_authorized: bool,
    pub deploy_authorized: bool,
    pub created_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpsertTestCaseInput {
    pub project: String,
    pub criterion_id: i64,
    pub case_key: String,
    pub title: String,
    pub method: Option<String>,
    pub variant: Option<String>,
    pub required_for_gate: Option<bool>,
    pub command_hint: Option<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RecordEvidenceInput {
    pub project: String,
    pub revision_id: i64,
    pub criterion_id: i64,
    pub case_id: Option<i64>,
    pub outcome: String,
    pub method: Option<String>,
    pub base_sha: String,
    pub dirty_tree_hash: Option<String>,
    pub worktree_state: Option<String>,
    pub environment: Option<String>,
    pub command_run: Option<String>,
    pub summary: Option<String>,
    pub blob_ref: Option<String>,
    pub justification: Option<String>,
    pub actor_kind: Option<String>,
    pub actor_id: Option<String>,
}

fn validate_sha(sha: &str) -> CmdResult<&str> {
    let trimmed = sha.trim();
    if trimmed.len() < 7 || trimmed.len() > 64 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("SHA de Git inválido".into());
    }
    Ok(trimmed)
}

fn redact_secrets(text: &str) -> String {
    let mut out = text.to_string();
    for prefix in ["ghp_", "sk-", "AKIA", "Bearer "] {
        if let Some(idx) = out.find(prefix) {
            let end = out[idx..]
                .find(|c: char| c.is_whitespace())
                .map(|off| idx + off)
                .unwrap_or(out.len());
            out.replace_range(idx..end, "[REDACTED]");
        }
    }
    out
}

pub fn upsert_test_case(
    conn: &Connection,
    resolved_project: &str,
    input: UpsertTestCaseInput,
) -> CmdResult<TestCase> {
    let owner: Option<String> = conn
        .query_row(
            "SELECT c.project
             FROM engineering_criteria cr
             JOIN engineering_requirements r ON r.id = cr.requirement_id
             JOIN engineering_contracts c ON c.id = r.contract_id
             WHERE cr.id = ?1",
            [input.criterion_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if owner.as_deref() != Some(resolved_project) {
        return Err("el criterio no pertenece a este proyecto".into());
    }
    let case_key = input.case_key.trim();
    let title = input.title.trim();
    if case_key.is_empty() || title.is_empty() {
        return Err("caseKey y title son obligatorios".into());
    }
    let method = input.method.as_deref().unwrap_or("unit").trim();
    if !CASE_METHODS.contains(&method) {
        return Err("método de prueba no válido".into());
    }
    let variant = input.variant.as_deref().unwrap_or("local").trim();
    let req_gate = i64::from(input.required_for_gate.unwrap_or(true));
    let cmd_hint = input.command_hint.as_deref().unwrap_or("").trim();

    conn.execute(
        "INSERT INTO engineering_test_cases(project, criterion_id, case_key, title, method, variant, required_for_gate, command_hint)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(criterion_id, case_key) DO UPDATE SET
           title = excluded.title,
           method = excluded.method,
           variant = excluded.variant,
           required_for_gate = excluded.required_for_gate,
           command_hint = excluded.command_hint",
        params![resolved_project, input.criterion_id, case_key, title, method, variant, req_gate, cmd_hint],
    )
    .map_err(err)?;

    conn.query_row(
        "SELECT id, project, criterion_id, case_key, title, method, variant, required_for_gate, command_hint
         FROM engineering_test_cases WHERE criterion_id = ?1 AND case_key = ?2",
        params![input.criterion_id, case_key],
        |r| {
            Ok(TestCase {
                id: r.get(0)?,
                project: r.get(1)?,
                criterion_id: r.get(2)?,
                case_key: r.get(3)?,
                title: r.get(4)?,
                method: r.get(5)?,
                variant: r.get(6)?,
                required_for_gate: r.get::<_, i64>(7)? != 0,
                command_hint: r.get(8)?,
            })
        },
    )
    .map_err(err)
}

fn read_evidence(conn: &Connection, id: i64) -> CmdResult<EvidenceRecord> {
    conn.query_row(
        "SELECT id, project, revision_id, criterion_id, case_id, outcome, method,
                base_sha, dirty_tree_hash, worktree_state, environment, command_run,
                summary, blob_ref, justification, actor_kind, actor_id, created_at
         FROM engineering_evidences WHERE id = ?1",
        [id],
        |r| {
            Ok(EvidenceRecord {
                id: r.get(0)?,
                project: r.get(1)?,
                revision_id: r.get(2)?,
                criterion_id: r.get(3)?,
                case_id: r.get(4)?,
                outcome: r.get(5)?,
                method: r.get(6)?,
                base_sha: r.get(7)?,
                dirty_tree_hash: r.get(8)?,
                worktree_state: r.get(9)?,
                environment: r.get(10)?,
                command_run: r.get(11)?,
                summary: r.get(12)?,
                blob_ref: r.get(13)?,
                justification: r.get(14)?,
                actor_kind: r.get(15)?,
                actor_id: r.get(16)?,
                created_at: r.get(17)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "evidencia no encontrada".into())
}

/// Registra una evidencia histórica inmutable (solo INSERT; nunca sobrescribe fallos previos) (AE-24, AE-32, AE-T32, AE-T34).
pub fn record_evidence(
    conn: &Connection,
    resolved_project: &str,
    input: RecordEvidenceInput,
) -> CmdResult<EvidenceRecord> {
    let outcome = input.outcome.trim();
    if !OUTCOMES.contains(&outcome) {
        return Err("resultado de evidencia no válido".into());
    }
    let actor_kind = input.actor_kind.as_deref().unwrap_or("system").trim();
    if !matches!(actor_kind, "user" | "agent" | "system") {
        return Err("actorKind no válido".into());
    }
    let method = input.method.as_deref().unwrap_or("unit").trim();
    if !CASE_METHODS.contains(&method) {
        return Err("método de evidencia no válido".into());
    }
    if method == "manual_native" && outcome == "passed" && actor_kind != "user" {
        return Err("una verificación manual nativa solo puede certificarla un usuario".into());
    }
    if outcome == "not_applicable_justified"
        && input.justification.as_deref().map(str::trim).unwrap_or("").is_empty()
    {
        return Err("not_applicable_justified requiere justificación explícita".into());
    }

    let base_sha = validate_sha(&input.base_sha)?;
    let worktree_state = input.worktree_state.as_deref().unwrap_or("clean").trim();
    if !matches!(worktree_state, "clean" | "dirty") {
        return Err("worktreeState debe ser clean o dirty".into());
    }
    if worktree_state == "dirty"
        && input.dirty_tree_hash.as_deref().map(str::trim).unwrap_or("").is_empty()
    {
        return Err("worktreeState=dirty requiere dirtyTreeHash".into());
    }

    // Validar que criterio y revisión pertenecen al proyecto
    let scope_ok: Option<(String, i64)> = conn
        .query_row(
            "SELECT c.project, r.revision_id
             FROM engineering_criteria cr
             JOIN engineering_requirements r ON r.id = cr.requirement_id
             JOIN engineering_contracts c ON c.id = r.contract_id
             WHERE cr.id = ?1",
            [input.criterion_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;
    let (owner_project, crit_rev_id) =
        scope_ok.ok_or_else(|| "criterio no encontrado".to_string())?;
    if owner_project != resolved_project || crit_rev_id != input.revision_id {
        return Err("la evidencia no corresponde al proyecto o revisión indicados".into());
    }

    let summary = redact_secrets(input.summary.as_deref().unwrap_or("").trim());
    let actor_id = input.actor_id.as_deref().unwrap_or(actor_kind).trim();

    conn.execute(
        "INSERT INTO engineering_evidences(
           project, revision_id, criterion_id, case_id, outcome, method,
           base_sha, dirty_tree_hash, worktree_state, environment, command_run,
           summary, blob_ref, justification, actor_kind, actor_id
         ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        params![
            resolved_project,
            input.revision_id,
            input.criterion_id,
            input.case_id,
            outcome,
            method,
            base_sha,
            input.dirty_tree_hash.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            worktree_state,
            input.environment.as_deref().unwrap_or("local").trim(),
            input.command_run.as_deref().unwrap_or("").trim(),
            summary,
            input.blob_ref.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            input.justification.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            actor_kind,
            actor_id
        ],
    )
    .map_err(err)?;
    read_evidence(conn, conn.last_insert_rowid())
}

/// Registra equivalencia justificada de una evidencia sobre un nuevo `target_sha` (AE-25, AE-T35).
pub fn approve_evidence_equivalence(
    conn: &Connection,
    resolved_project: &str,
    evidence_id: i64,
    target_sha: &str,
    reason: &str,
    actor_kind: Option<&str>,
    actor_id: Option<&str>,
) -> CmdResult<()> {
    let actor_kind = actor_kind.unwrap_or("user").trim();
    if actor_kind != "user" {
        return Err("solo un usuario autorizado puede declarar equivalencia de evidencia".into());
    }
    let sha = validate_sha(target_sha)?;
    let reason = reason.trim();
    if reason.is_empty() {
        return Err("la equivalencia de evidencia requiere justificación explícita".into());
    }
    let ev = read_evidence(conn, evidence_id)?;
    if ev.project != resolved_project {
        return Err("la evidencia pertenece a otro proyecto".into());
    }
    if ev.worktree_state != "clean" {
        return Err("una evidencia sobre árbol sucio no puede declararse equivalente para un SHA limpio".into());
    }
    let approved_by = actor_id.unwrap_or("user").trim();
    conn.execute(
        "INSERT INTO engineering_evidence_equivalences(project, evidence_id, target_sha, reason, approved_by)
         VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(evidence_id, target_sha) DO UPDATE SET reason = excluded.reason, approved_by = excluded.approved_by",
        params![resolved_project, evidence_id, sha, reason, approved_by],
    )
    .map_err(err)?;
    Ok(())
}

fn evidence_valid_for_sha(conn: &Connection, ev: &EvidenceRecord, candidate_sha: &str) -> CmdResult<bool> {
    if ev.worktree_state != "clean" {
        return Ok(false);
    }
    if ev.base_sha == candidate_sha {
        return Ok(true);
    }
    let eq: Option<i64> = conn
        .query_row(
            "SELECT id FROM engineering_evidence_equivalences WHERE evidence_id = ?1 AND target_sha = ?2",
            params![ev.id, candidate_sha],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    Ok(eq.is_some())
}

/// Evalúa de forma 100% determinista el gate de una revisión candidata (AE-25, AE-26, AE-27, AE-T33, AE-T35..T38).
pub fn evaluate_gate(
    conn: &Connection,
    resolved_project: &str,
    revision_id: i64,
    candidate_sha: &str,
    candidate_worktree_state: Option<&str>,
) -> CmdResult<GateEvaluation> {
    let sha = validate_sha(candidate_sha)?;
    let wt_state = candidate_worktree_state.unwrap_or("clean").trim();
    if !matches!(wt_state, "clean" | "dirty") {
        return Err("worktreeState debe ser clean o dirty".into());
    }

    let rev_info: Option<(String, String)> = conn
        .query_row(
            "SELECT c.project, r.status
             FROM engineering_revisions r
             JOIN engineering_contracts c ON c.id = r.contract_id
             WHERE r.id = ?1",
            [revision_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;
    let (owner, rev_status) = rev_info.ok_or_else(|| "revisión no encontrada".to_string())?;
    if owner != resolved_project {
        return Err("la revisión no pertenece a este proyecto".into());
    }

    let mut blocking_reasons = Vec::new();
    if rev_status != "approved" {
        blocking_reasons.push(format!("la revisión {revision_id} no está aprobada (estado: {rev_status})"));
    }
    if wt_state == "dirty" {
        blocking_reasons.push("árbol de trabajo sucio: gate preliminar no entregable hasta commit limpio".into());
    }

    let mut stmt_crits = conn
        .prepare(
            "SELECT cr.id, cr.crit_key, cr.required
             FROM engineering_criteria cr
             JOIN engineering_requirements r ON r.id = cr.requirement_id
             WHERE r.revision_id = ?1
             ORDER BY cr.id ASC",
        )
        .map_err(err)?;
    let crits: Vec<(i64, String, bool)> = stmt_crits
        .query_map([revision_id], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0)))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    if crits.is_empty() {
        blocking_reasons.push("la revisión no tiene criterios de aceptación definidos".into());
    }

    let mut details = Vec::with_capacity(crits.len());
    let mut counters = GateCounters {
        total_criteria: crits.len(),
        required_criteria: crits.iter().filter(|c| c.2).count(),
        passed: 0,
        failed: 0,
        partial: 0,
        blocked: 0,
        stale: 0,
        not_run: 0,
        not_applicable_justified: 0,
    };

    for (crit_id, crit_key, required) in crits {
        // Comprobar casos obligatorios definidos para este criterio (AE-T33)
        let mut stmt_cases = conn
            .prepare(
                "SELECT id, case_key FROM engineering_test_cases
                 WHERE criterion_id = ?1 AND required_for_gate = 1 ORDER BY id ASC",
            )
            .map_err(err)?;
        let req_cases: Vec<(i64, String)> = stmt_cases
            .query_map([crit_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;

        let (eff_status, latest_id, reason) = if !req_cases.is_empty() {
            // Agregación conservadora por caso obligatorio (un reintento nunca duplica denominador)
            let mut saw_failed = false;
            let mut saw_blocked = false;
            let mut saw_stale = false;
            let mut saw_not_run = false;
            let mut saw_passed = false;
            let mut last_ev_id = None;

            for (case_id, _ckey) in &req_cases {
                let ev_id: Option<i64> = conn
                    .query_row(
                        "SELECT id FROM engineering_evidences
                         WHERE revision_id = ?1 AND criterion_id = ?2 AND case_id = ?3
                         ORDER BY id DESC LIMIT 1",
                        params![revision_id, crit_id, case_id],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(err)?;
                match ev_id {
                    None => saw_not_run = true,
                    Some(id) => {
                        last_ev_id = Some(id);
                        let ev = read_evidence(conn, id)?;
                        let valid = evidence_valid_for_sha(conn, &ev, sha)?;
                        if !valid {
                            saw_stale = true;
                        } else {
                            match ev.outcome.as_str() {
                                "passed" | "not_applicable_justified" => saw_passed = true,
                                "failed" => saw_failed = true,
                                "blocked" => saw_blocked = true,
                                "stale" => saw_stale = true,
                                _ => saw_not_run = true,
                            }
                        }
                    }
                }
            }

            if saw_failed {
                ("failed".to_string(), last_ev_id, "al menos un caso obligatorio falló".to_string())
            } else if saw_blocked && saw_passed {
                ("partial".to_string(), last_ev_id, "evidencia parcial: variante obligatoria bloqueada".to_string())
            } else if saw_blocked {
                ("blocked".to_string(), last_ev_id, "caso obligatorio bloqueado".to_string())
            } else if saw_stale {
                ("stale".to_string(), last_ev_id, "evidencia obsoleta para el SHA candidato o árbol sucio".to_string())
            } else if saw_not_run && saw_passed {
                ("partial".to_string(), last_ev_id, "evidencia parcial: faltan casos obligatorios por ejecutar".to_string())
            } else if saw_not_run {
                ("not_run".to_string(), last_ev_id, "casos obligatorios no ejecutados".to_string())
            } else {
                ("passed".to_string(), last_ev_id, "todos los casos obligatorios vigentes superados".to_string())
            }
        } else {
            // Sin casos desglosados: tomar última evidencia directa del criterio
            let ev_id: Option<i64> = conn
                .query_row(
                    "SELECT id FROM engineering_evidences
                     WHERE revision_id = ?1 AND criterion_id = ?2
                     ORDER BY id DESC LIMIT 1",
                    params![revision_id, crit_id],
                    |r| r.get(0),
                )
                .optional()
                .map_err(err)?;
            match ev_id {
                None => ("not_run".to_string(), None, "sin evidencia registrada".to_string()),
                Some(id) => {
                    let ev = read_evidence(conn, id)?;
                    if !evidence_valid_for_sha(conn, &ev, sha)? {
                        ("stale".to_string(), Some(id), "evidencia sobre SHA distinto o árbol sucio".to_string())
                    } else {
                        (ev.outcome.clone(), Some(id), ev.summary)
                    }
                }
            }
        };

        match eff_status.as_str() {
            "passed" => counters.passed += 1,
            "failed" => counters.failed += 1,
            "partial" => counters.partial += 1,
            "blocked" => counters.blocked += 1,
            "stale" => counters.stale += 1,
            "not_applicable_justified" => counters.not_applicable_justified += 1,
            _ => counters.not_run += 1,
        }

        if required && !matches!(eff_status.as_str(), "passed" | "not_applicable_justified") {
            blocking_reasons.push(format!("{crit_key}: {eff_status} ({reason})"));
        }

        details.push(CriterionGateDetail {
            criterion_id: crit_id,
            crit_key,
            required,
            effective_status: eff_status,
            latest_evidence_id: latest_id,
            reason,
        });
    }

    let (gate_status, deliverable) = if wt_state == "dirty" {
        ("preliminary_dirty".to_string(), false)
    } else if blocking_reasons.is_empty() {
        ("ready".to_string(), true)
    } else {
        ("blocked".to_string(), false)
    };

    Ok(GateEvaluation {
        project: resolved_project.to_string(),
        revision_id,
        candidate_sha: sha.to_string(),
        worktree_state: wt_state.to_string(),
        gate_status,
        deliverable,
        counters,
        criteria: details,
        blocking_reasons,
    })
}

/// Registra aceptación de una candidata sobre SHA limpio.
/// Nunca autoriza merge, publicación ni despliegue (AE-26, AE-28, AE-32, AE-T37).
#[allow(clippy::too_many_arguments)]
pub fn accept_candidate(
    conn: &Connection,
    resolved_project: &str,
    revision_id: i64,
    candidate_sha: &str,
    partial_scope: bool,
    scope_note: &str,
    residual_risks: &str,
    actor_kind: Option<&str>,
    actor_id: Option<&str>,
) -> CmdResult<CandidateAcceptance> {
    let actor_kind = actor_kind.unwrap_or("user").trim();
    if actor_kind != "user" {
        return Err("solo un usuario autorizado puede aceptar una candidata".into());
    }
    let eval = evaluate_gate(conn, resolved_project, revision_id, candidate_sha, Some("clean"))?;
    let note = scope_note.trim();
    if !eval.deliverable && (!partial_scope || note.is_empty()) {
        return Err(format!(
            "gate bloqueado ({}): {}",
            eval.gate_status,
            eval.blocking_reasons.join("; ")
        ));
    }
    let accepted_by = actor_id.unwrap_or("user").trim();
    conn.execute(
        "INSERT INTO engineering_acceptances(
           project, revision_id, candidate_sha, gate_status, partial_scope,
           scope_note, residual_risks, accepted_by, merge_authorized, publish_authorized, deploy_authorized
         ) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0, 0)",
        params![
            resolved_project,
            revision_id,
            eval.candidate_sha,
            eval.gate_status,
            i64::from(partial_scope),
            note,
            residual_risks.trim(),
            accepted_by
        ],
    )
    .map_err(err)?;
    let id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, project, revision_id, candidate_sha, gate_status, partial_scope,
                scope_note, residual_risks, accepted_by, merge_authorized, publish_authorized, deploy_authorized, created_at
         FROM engineering_acceptances WHERE id = ?1",
        [id],
        |r| {
            Ok(CandidateAcceptance {
                id: r.get(0)?,
                project: r.get(1)?,
                revision_id: r.get(2)?,
                candidate_sha: r.get(3)?,
                gate_status: r.get(4)?,
                partial_scope: r.get::<_, i64>(5)? != 0,
                scope_note: r.get(6)?,
                residual_risks: r.get(7)?,
                accepted_by: r.get(8)?,
                merge_authorized: r.get::<_, i64>(9)? != 0,
                publish_authorized: r.get::<_, i64>(10)? != 0,
                deploy_authorized: r.get::<_, i64>(11)? != 0,
                created_at: r.get(12)?,
            })
        },
    )
    .map_err(err)
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryReadiness {
    pub project: String,
    pub candidate_sha: String,
    pub worktree_state: String,
    pub engineering_active: bool,
    pub gate: Option<GateEvaluation>,
    pub cross_review_status: Option<String>,
    pub ready_for_technical_acceptance: bool,
    pub merge_authorized: bool,
    pub publish_authorized: bool,
    pub deploy_authorized: bool,
    pub blocking_reasons: Vec<String>,
}

/// Evalúa la preparación real de entrega combinando gate de Engineering Mode y `cross_reviews` sobre SHA exacto (AE-21, AE-25, AE-28).
/// Nunca concede merge, publicación ni despliegue.
pub fn delivery_readiness(
    conn: &Connection,
    resolved_project: &str,
    candidate_sha: &str,
    worktree_state: Option<&str>,
) -> CmdResult<DeliveryReadiness> {
    let sha = validate_sha(candidate_sha)?;
    let wt_state = worktree_state.unwrap_or("clean").trim();
    if !matches!(wt_state, "clean" | "dirty") {
        return Err("worktreeState debe ser clean o dirty".into());
    }

    let snap = crate::engineering::get_snapshot(conn, resolved_project, None)?;
    let cross_review_status: Option<String> = conn
        .query_row(
            "SELECT status FROM cross_reviews WHERE project = ?1 AND head_sha = ?2 ORDER BY id DESC LIMIT 1",
            params![resolved_project, sha],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;

    let mut blocking_reasons = Vec::new();
    if let Some(ref st) = cross_review_status {
        if st == "changes_requested" {
            blocking_reasons.push("revisión cruzada solicita cambios sobre este SHA".into());
        } else if st == "stale" {
            blocking_reasons.push("revisión cruzada obsoleta para el HEAD actual".into());
        }
    }

    let engineering_active = snap.contract.is_some() || snap.workspace.mode == "engineering";
    let gate = if let Some(ref rev) = snap.active_revision {
        let g = evaluate_gate(conn, resolved_project, rev.id, sha, Some(wt_state))?;
        if !g.deliverable {
            blocking_reasons.extend(g.blocking_reasons.clone());
        }
        Some(g)
    } else if engineering_active {
        blocking_reasons.push("Engineering Mode activo sin baseline aprobado".into());
        None
    } else {
        None
    };

    let ready = blocking_reasons.is_empty() && wt_state == "clean";
    Ok(DeliveryReadiness {
        project: resolved_project.to_string(),
        candidate_sha: sha.to_string(),
        worktree_state: wt_state.to_string(),
        engineering_active,
        gate,
        cross_review_status,
        ready_for_technical_acceptance: ready,
        merge_authorized: false,
        publish_authorized: false,
        deploy_authorized: false,
        blocking_reasons,
    })
}

// --- Comandos IPC Tauri ---

#[tauri::command]
pub fn engineering_delivery_readiness(
    app: AppHandle,
    project: String,
    candidate_sha: String,
    worktree_state: Option<String>,
) -> CmdResult<DeliveryReadiness> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    delivery_readiness(&conn, &resolved, &candidate_sha, worktree_state.as_deref())
}

#[tauri::command]
pub fn engineering_upsert_test_case(
    app: AppHandle,
    input: UpsertTestCaseInput,
) -> CmdResult<TestCase> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &input.project)?;
    upsert_test_case(&conn, &resolved, input)
}

#[tauri::command]
pub fn engineering_record_evidence(
    app: AppHandle,
    input: RecordEvidenceInput,
) -> CmdResult<EvidenceRecord> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &input.project)?;
    record_evidence(&conn, &resolved, input)
}

#[tauri::command]
pub fn engineering_approve_evidence_equivalence(
    app: AppHandle,
    project: String,
    evidence_id: i64,
    target_sha: String,
    reason: String,
    actor_kind: Option<String>,
    actor_id: Option<String>,
) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    approve_evidence_equivalence(
        &conn,
        &resolved,
        evidence_id,
        &target_sha,
        &reason,
        actor_kind.as_deref(),
        actor_id.as_deref(),
    )
}

#[tauri::command]
pub fn engineering_evaluate_gate(
    app: AppHandle,
    project: String,
    revision_id: i64,
    candidate_sha: String,
    worktree_state: Option<String>,
) -> CmdResult<GateEvaluation> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    evaluate_gate(&conn, &resolved, revision_id, &candidate_sha, worktree_state.as_deref())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn engineering_accept_candidate(
    app: AppHandle,
    project: String,
    revision_id: i64,
    candidate_sha: String,
    partial_scope: bool,
    scope_note: String,
    residual_risks: String,
    actor_kind: Option<String>,
    actor_id: Option<String>,
) -> CmdResult<CandidateAcceptance> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    accept_candidate(
        &conn,
        &resolved,
        revision_id,
        &candidate_sha,
        partial_scope,
        &scope_note,
        &residual_risks,
        actor_kind.as_deref(),
        actor_id.as_deref(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engineering::{
        approve_revision, create_revision, upsert_criterion, upsert_requirement, CreateRevisionInput,
        UpsertCriterionInput, UpsertRequirementInput,
    };
    use std::path::Path;

    fn test_db() -> Connection {
        crate::db::open(Path::new(":memory:")).expect("db")
    }

    fn setup_approved_rev(conn: &Connection) -> (i64, i64) {
        let r1 = create_revision(
            conn,
            "/tmp/p1",
            CreateRevisionInput {
                project: "/tmp/p1".into(),
                intent: "Verificación rigurosa".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let req = upsert_requirement(
            conn,
            "/tmp/p1",
            UpsertRequirementInput {
                project: "/tmp/p1".into(),
                revision_id: r1.id,
                req_key: "REQ-V1".into(),
                title: "Integración externa".into(),
                description: None,
                req_type: None,
                priority: Some("P0".into()),
                source_anchor: None,
                actor_kind: Some("user".into()),
            },
        )
        .unwrap();
        let crit = upsert_criterion(
            conn,
            "/tmp/p1",
            UpsertCriterionInput {
                project: "/tmp/p1".into(),
                requirement_id: req.id,
                crit_key: "CRIT-V1.1".into(),
                description: "Funciona en fixture y proveedor real".into(),
                kind: None,
                required: Some(true),
                verification_method: None,
                actor_kind: Some("user".into()),
            },
        )
        .unwrap();
        approve_revision(conn, "/tmp/p1", r1.id, None, Some("user"), Some("bilal"), None, None).unwrap();
        (r1.id, crit.id)
    }

    #[test]
    fn ae_t32_t33_t34_immutable_evidence_secret_redaction_and_partial_provider_gate() {
        let conn = test_db();
        let (rev_id, crit_id) = setup_approved_rev(&conn);
        let c_fix = upsert_test_case(
            &conn,
            "/tmp/p1",
            UpsertTestCaseInput {
                project: "/tmp/p1".into(),
                criterion_id: crit_id,
                case_key: "CASE-FIX".into(),
                title: "Contrato fixture".into(),
                method: Some("contract_fixture".into()),
                variant: Some("local".into()),
                required_for_gate: Some(true),
                command_hint: None,
            },
        )
        .unwrap();
        let c_real = upsert_test_case(
            &conn,
            "/tmp/p1",
            UpsertTestCaseInput {
                project: "/tmp/p1".into(),
                criterion_id: crit_id,
                case_key: "CASE-REAL".into(),
                title: "Proveedor real".into(),
                method: Some("real_provider".into()),
                variant: Some("external_provider".into()),
                required_for_gate: Some(true),
                command_hint: None,
            },
        )
        .unwrap();

        // Agente no puede falsificar prueba manual nativa (AE-T34)
        assert!(record_evidence(
            &conn,
            "/tmp/p1",
            RecordEvidenceInput {
                project: "/tmp/p1".into(),
                revision_id: rev_id,
                criterion_id: crit_id,
                case_id: None,
                outcome: "passed".into(),
                method: Some("manual_native".into()),
                base_sha: "aaaa1111".into(),
                dirty_tree_hash: None,
                worktree_state: Some("clean".into()),
                environment: None,
                command_run: None,
                summary: None,
                blob_ref: None,
                justification: None,
                actor_kind: Some("agent".into()),
                actor_id: None,
            },
        )
        .is_err());

        // Fallo previo permanece inmutable y secretos se redactan (AE-T32, AE-T34)
        let ev_fail = record_evidence(
            &conn,
            "/tmp/p1",
            RecordEvidenceInput {
                project: "/tmp/p1".into(),
                revision_id: rev_id,
                criterion_id: crit_id,
                case_id: Some(c_fix.id),
                outcome: "failed".into(),
                method: Some("contract_fixture".into()),
                base_sha: "aaaa1111".into(),
                dirty_tree_hash: None,
                worktree_state: Some("clean".into()),
                environment: None,
                command_run: Some("pnpm test".into()),
                summary: Some("error con token ghp_secret12345".into()),
                blob_ref: Some("blobs/ev-1.log".into()),
                justification: None,
                actor_kind: Some("system".into()),
                actor_id: None,
            },
        )
        .unwrap();
        assert!(!ev_fail.summary.contains("ghp_secret12345"));
        assert!(ev_fail.summary.contains("[REDACTED]"));

        // Reintento exitoso de fixture + bloqueado en proveedor real => gate PARCIAL, no verde (AE-T33)
        let _ev_pass = record_evidence(
            &conn,
            "/tmp/p1",
            RecordEvidenceInput {
                project: "/tmp/p1".into(),
                revision_id: rev_id,
                criterion_id: crit_id,
                case_id: Some(c_fix.id),
                outcome: "passed".into(),
                method: Some("contract_fixture".into()),
                base_sha: "aaaa1111".into(),
                dirty_tree_hash: None,
                worktree_state: Some("clean".into()),
                environment: None,
                command_run: Some("pnpm test".into()),
                summary: Some("fixture ok".into()),
                blob_ref: None,
                justification: None,
                actor_kind: Some("system".into()),
                actor_id: None,
            },
        )
        .unwrap();
        let _ev_blocked = record_evidence(
            &conn,
            "/tmp/p1",
            RecordEvidenceInput {
                project: "/tmp/p1".into(),
                revision_id: rev_id,
                criterion_id: crit_id,
                case_id: Some(c_real.id),
                outcome: "blocked".into(),
                method: Some("real_provider".into()),
                base_sha: "aaaa1111".into(),
                dirty_tree_hash: None,
                worktree_state: Some("clean".into()),
                environment: None,
                command_run: None,
                summary: Some("sin credenciales".into()),
                blob_ref: None,
                justification: None,
                actor_kind: Some("system".into()),
                actor_id: None,
            },
        )
        .unwrap();

        let eval = evaluate_gate(&conn, "/tmp/p1", rev_id, "aaaa1111", Some("clean")).unwrap();
        assert_eq!(eval.gate_status, "blocked");
        assert!(!eval.deliverable);
        assert_eq!(eval.counters.total_criteria, 1);
        assert_eq!(eval.counters.partial, 1);

        // Aceptación parcial explícita permitida, pero nunca autoriza merge/publish/deploy (AE-T37)
        let acc = accept_candidate(
            &conn,
            "/tmp/p1",
            rev_id,
            "aaaa1111",
            true,
            "Proveedor externo deshabilitado en esta candidata",
            "Integración real pendiente de entorno",
            Some("user"),
            Some("bilal"),
        )
        .unwrap();
        assert!(acc.partial_scope);
        assert!(!acc.merge_authorized);
        assert!(!acc.publish_authorized);
        assert!(!acc.deploy_authorized);
    }

    #[test]
    fn ae_t35_t38_dirty_tree_never_deliverable_and_sha_change_stales_until_equivalence() {
        let conn = test_db();
        let (rev_id, crit_id) = setup_approved_rev(&conn);

        // Evidencia sobre árbol sucio -> preliminar, nunca entregable
        let _dirty = record_evidence(
            &conn,
            "/tmp/p1",
            RecordEvidenceInput {
                project: "/tmp/p1".into(),
                revision_id: rev_id,
                criterion_id: crit_id,
                case_id: None,
                outcome: "passed".into(),
                method: Some("unit".into()),
                base_sha: "aaaa1111".into(),
                dirty_tree_hash: Some("dirty-999".into()),
                worktree_state: Some("dirty".into()),
                environment: None,
                command_run: None,
                summary: Some("ok local sucio".into()),
                blob_ref: None,
                justification: None,
                actor_kind: Some("system".into()),
                actor_id: None,
            },
        )
        .unwrap();
        let eval_dirty = evaluate_gate(&conn, "/tmp/p1", rev_id, "aaaa1111", Some("dirty")).unwrap();
        assert_eq!(eval_dirty.gate_status, "preliminary_dirty");
        assert!(!eval_dirty.deliverable);

        // Evidencia limpia en SHA A -> ready en A, stale en SHA B (AE-T38)
        let ev_clean = record_evidence(
            &conn,
            "/tmp/p1",
            RecordEvidenceInput {
                project: "/tmp/p1".into(),
                revision_id: rev_id,
                criterion_id: crit_id,
                case_id: None,
                outcome: "passed".into(),
                method: Some("unit".into()),
                base_sha: "aaaa1111".into(),
                dirty_tree_hash: None,
                worktree_state: Some("clean".into()),
                environment: None,
                command_run: None,
                summary: Some("ok limpio".into()),
                blob_ref: None,
                justification: None,
                actor_kind: Some("system".into()),
                actor_id: None,
            },
        )
        .unwrap();
        let eval_a = evaluate_gate(&conn, "/tmp/p1", rev_id, "aaaa1111", Some("clean")).unwrap();
        assert_eq!(eval_a.gate_status, "ready");
        assert!(eval_a.deliverable);

        let eval_b = evaluate_gate(&conn, "/tmp/p1", rev_id, "bbbb2222", Some("clean")).unwrap();
        assert_eq!(eval_b.gate_status, "blocked");
        assert_eq!(eval_b.counters.stale, 1);

        // Equivalencia justificada sobre edición irrelevante en B restaura vigencia (AE-T35)
        approve_evidence_equivalence(
            &conn,
            "/tmp/p1",
            ev_clean.id,
            "bbbb2222",
            "solo cambió comentario en README sin impacto",
            Some("user"),
            Some("bilal"),
        )
        .unwrap();
        let eval_b_eq = evaluate_gate(&conn, "/tmp/p1", rev_id, "bbbb2222", Some("clean")).unwrap();
        assert_eq!(eval_b_eq.gate_status, "ready");
        assert!(eval_b_eq.deliverable);
    }

    #[test]
    fn ae_t28_t38_delivery_readiness_combines_gate_and_cross_review_without_granting_merge() {
        let conn = test_db();
        let (rev_id, crit_id) = setup_approved_rev(&conn);
        record_evidence(
            &conn,
            "/tmp/p1",
            RecordEvidenceInput {
                project: "/tmp/p1".into(),
                revision_id: rev_id,
                criterion_id: crit_id,
                case_id: None,
                outcome: "passed".into(),
                method: Some("unit".into()),
                base_sha: "cccc3333".into(),
                dirty_tree_hash: None,
                worktree_state: Some("clean".into()),
                environment: None,
                command_run: None,
                summary: Some("ok".into()),
                blob_ref: None,
                justification: None,
                actor_kind: Some("system".into()),
                actor_id: None,
            },
        )
        .unwrap();

        // Revisión cruzada pide cambios -> bloquea entrega incluso con evidencia verde
        conn.execute(
            "INSERT INTO cross_reviews(project, head_sha, reviewer_engine, status, summary)
             VALUES('/tmp/p1', 'cccc3333', 'claude', 'changes_requested', 'falta test negativo')",
            [],
        )
        .unwrap();
        let blocked = delivery_readiness(&conn, "/tmp/p1", "cccc3333", Some("clean")).unwrap();
        assert!(!blocked.ready_for_technical_acceptance);
        assert_eq!(blocked.cross_review_status.as_deref(), Some("changes_requested"));

        // Revisión cruzada aprobada -> lista para aceptación técnica, pero nunca merge/publish/deploy
        conn.execute(
            "INSERT INTO cross_reviews(project, head_sha, reviewer_engine, status, summary)
             VALUES('/tmp/p1', 'cccc3333', 'claude', 'approved', 'ok')",
            [],
        )
        .unwrap();
        let ready = delivery_readiness(&conn, "/tmp/p1", "cccc3333", Some("clean")).unwrap();
        assert!(ready.ready_for_technical_acceptance);
        assert!(!ready.merge_authorized);
        assert!(!ready.publish_authorized);
        assert!(!ready.deploy_authorized);
    }

    #[test]
    fn ae_t47_brownfield_pilot_end_to_end_without_rewriting_repo() {
        use crate::engineering::{
            export_revision_markdown, get_snapshot, import_markdown_proposal, scan_brownfield_inventory,
        };
        use crate::engineering_flow::{analyze_requirement_impact, link_task_to_requirement};

        let dir = std::env::temp_dir().join(format!("filigranas-pilot-t47-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("tests")).unwrap();
        std::fs::write(dir.join("README.md"), "# App Legacy\n").unwrap();
        std::fs::write(dir.join("package.json"), "{\"name\":\"legacy\"}\n").unwrap();
        let proj = dir.to_string_lossy().to_string();

        let conn = test_db();
        let inv = scan_brownfield_inventory(&proj).unwrap();
        assert!(inv.detected_docs.contains(&"README.md".to_string()));
        assert!(!inv.unknown_historical_decisions.is_empty());

        let imported = import_markdown_proposal(
            &conn,
            &proj,
            "README.md",
            "# Migración sesiones\n### REQ-BF-1: Conservar sesiones legacy\n- CRIT-BF-1.1: Reabrir sin pérdida\n### ADR-BF-1: SQLite autoritativo\n",
            None,
            Some("user"),
            Some("bilal"),
        )
        .unwrap();
        assert_eq!(imported.revision.status, "proposed");
        approve_revision(&conn, &proj, imported.revision.id, None, Some("user"), Some("bilal"), Some("baseline brownfield"), None).unwrap();

        let snap = get_snapshot(&conn, &proj, None).unwrap();
        let req = &snap.requirements[0];
        let crit = &req.criteria[0];

        conn.execute(
            "INSERT INTO tasks(project, title, goal, criteria, priority, risk, status) VALUES(?1, 'Migrar sesiones', 'g', 'c', 'high', 'medium', 'ready')",
            [&proj],
        )
        .unwrap();
        let task_id = conn.last_insert_rowid();
        link_task_to_requirement(&conn, &proj, req.id, Some(crit.id), task_id).unwrap();

        let impact = analyze_requirement_impact(&conn, &proj, req.id).unwrap();
        assert_eq!(impact.confirmed_task_ids, vec![task_id]);

        record_evidence(
            &conn,
            &proj,
            RecordEvidenceInput {
                project: proj.clone(),
                revision_id: imported.revision.id,
                criterion_id: crit.id,
                case_id: None,
                outcome: "passed".into(),
                method: Some("integration".into()),
                base_sha: "bf111111".into(),
                dirty_tree_hash: None,
                worktree_state: Some("clean".into()),
                environment: Some("local".into()),
                command_run: Some("pnpm test".into()),
                summary: Some("migración verificada".into()),
                blob_ref: None,
                justification: None,
                actor_kind: Some("system".into()),
                actor_id: None,
            },
        )
        .unwrap();

        let readiness = delivery_readiness(&conn, &proj, "bf111111", Some("clean")).unwrap();
        assert!(readiness.ready_for_technical_acceptance);

        let acc = accept_candidate(&conn, &proj, imported.revision.id, "bf111111", false, "", "", Some("user"), Some("bilal")).unwrap();
        assert!(!acc.merge_authorized && !acc.publish_authorized && !acc.deploy_authorized);

        let exported = export_revision_markdown(&conn, &proj, imported.revision.id).unwrap();
        assert!(exported.contains("REQ-BF-1"));
        // El repo legacy no fue reescrito por el inventario
        assert_eq!(std::fs::read_to_string(dir.join("README.md")).unwrap(), "# App Legacy\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn ae_t48_greenfield_pilot_with_qa_failure_repair_revocation_and_reopen_recovery() {
        use crate::engineering::{get_snapshot, promote_inbox_item, resolve_decision, save_decision, SaveDecisionInput};
        use crate::engineering_flow::{
            create_delegation_envelope, link_task_to_requirement, preflight_delegation, save_autonomy_policy,
            CreateEnvelopeInput, SaveAutonomyPolicyInput,
        };

        let dir = std::env::temp_dir().join(format!("filigranas-pilot-t48-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("profile.sqlite3");
        let proj = "/tmp/greenfield-pilot";

        let (rev_id, crit_id) = {
            let conn = crate::db::open(&db_path).unwrap();
            conn.execute(
                "INSERT INTO inbox_items(project, title, body, kind) VALUES(?1, 'App interna', 'Auth OIDC y roles', 'idea')",
                [proj],
            )
            .unwrap();
            let inbox_id = conn.last_insert_rowid();
            let rev = promote_inbox_item(&conn, proj, inbox_id, Some("ws-main"), Some("user"), Some("bilal")).unwrap();

            let req = upsert_requirement(
                &conn,
                proj,
                UpsertRequirementInput {
                    project: proj.into(),
                    revision_id: rev.id,
                    req_key: "REQ-GF-1".into(),
                    title: "Autorización estricta".into(),
                    description: None,
                    req_type: Some("functional".into()),
                    priority: Some("P0".into()),
                    source_anchor: None,
                    actor_kind: Some("user".into()),
                },
            )
            .unwrap();
            let crit = upsert_criterion(
                &conn,
                proj,
                UpsertCriterionInput {
                    project: proj.into(),
                    requirement_id: req.id,
                    crit_key: "CRIT-GF-1.1".into(),
                    description: "Rechaza token expirado".into(),
                    kind: Some("security".into()),
                    required: Some(true),
                    verification_method: Some("automated".into()),
                    actor_kind: Some("user".into()),
                },
            )
            .unwrap();
            let adr = save_decision(
                &conn,
                proj,
                SaveDecisionInput {
                    project: proj.into(),
                    revision_id: Some(rev.id),
                    decision_key: "ADR-GF-1".into(),
                    title: "OIDC con verificación en backend".into(),
                    context: None,
                    alternatives: None,
                    decision: Some("Validar firma en Rust".into()),
                    consequences: None,
                    actor_kind: Some("agent".into()),
                    actor_id: Some("architect".into()),
                },
            )
            .unwrap();
            resolve_decision(&conn, proj, adr.id, "accepted", None, Some("user"), Some("bilal")).unwrap();
            approve_revision(&conn, proj, rev.id, None, Some("user"), Some("bilal"), Some("baseline R1"), None).unwrap();

            conn.execute(
                "INSERT INTO tasks(project, title, goal, criteria, priority, risk, status) VALUES(?1, 'Implementar OIDC', 'g', 'c', 'high', 'high', 'ready')",
                [proj],
            )
            .unwrap();
            let task_id = conn.last_insert_rowid();
            link_task_to_requirement(&conn, proj, req.id, Some(crit.id), task_id).unwrap();

            // Delegación de implementador y revisor solo lectura
            let _impl_env = create_delegation_envelope(
                &conn,
                proj,
                CreateEnvelopeInput {
                    project: proj.into(),
                    workspace_key: Some("ws-main".into()),
                    revision_id: rev.id,
                    task_id: Some(task_id),
                    role: "implementer".into(),
                    read_only: None,
                    checkout_path: proj.into(),
                    base_sha: Some("1111aaaa".into()),
                    risk_profile: Some("critical".into()),
                    user_instruction: "Implementar OIDC".into(),
                    allowed_paths: Some(vec!["src/auth.rs".into()]),
                    automation_root_id: Some("root-gf".into()),
                    allow_unapproved_spike: None,
                    idempotency_key: Some("env-gf-1".into()),
                    actor_kind: Some("user".into()),
                    actor_id: Some("bilal".into()),
                },
            )
            .unwrap();
            let rev_env = create_delegation_envelope(
                &conn,
                proj,
                CreateEnvelopeInput {
                    project: proj.into(),
                    workspace_key: Some("ws-main".into()),
                    revision_id: rev.id,
                    task_id: Some(task_id),
                    role: "reviewer".into(),
                    read_only: None,
                    checkout_path: proj.into(),
                    base_sha: Some("1111aaaa".into()),
                    risk_profile: Some("critical".into()),
                    user_instruction: "Revisar OIDC".into(),
                    allowed_paths: None,
                    automation_root_id: Some("root-gf".into()),
                    allow_unapproved_spike: None,
                    idempotency_key: Some("env-gf-rev".into()),
                    actor_kind: Some("user".into()),
                    actor_id: Some("bilal".into()),
                },
            )
            .unwrap();
            assert!(rev_env.read_only);

            // Fallo QA en SHA 1 -> bloquea gate
            record_evidence(
                &conn,
                proj,
                RecordEvidenceInput {
                    project: proj.into(),
                    revision_id: rev.id,
                    criterion_id: crit.id,
                    case_id: None,
                    outcome: "failed".into(),
                    method: Some("security".into()),
                    base_sha: "1111aaaa".into(),
                    dirty_tree_hash: None,
                    worktree_state: Some("clean".into()),
                    environment: Some("local".into()),
                    command_run: Some("cargo test auth".into()),
                    summary: Some("aceptó token expirado".into()),
                    blob_ref: None,
                    justification: None,
                    actor_kind: Some("system".into()),
                    actor_id: None,
                },
            )
            .unwrap();
            assert!(!evaluate_gate(&conn, proj, rev.id, "1111aaaa", Some("clean")).unwrap().deliverable);

            // Inyectar revocación de autonomía -> preflight bloquea nuevas delegaciones
            save_autonomy_policy(
                &conn,
                proj,
                SaveAutonomyPolicyInput {
                    project: proj.into(),
                    workspace_key: Some("ws-main".into()),
                    allow_ordinary_changes: true,
                    allow_tests: true,
                    require_approval_for_critical: true,
                    require_approval_for_scope: true,
                    require_approval_for_delivery: true,
                    max_budget_cents: Some(1000),
                    paused: true,
                    revoke: Some(true),
                    actor_kind: Some("user".into()),
                    actor_id: Some("bilal".into()),
                },
            )
            .unwrap();
            assert!(preflight_delegation(&conn, proj, Some("ws-main"), &["src/auth.rs".into()], "fix").is_err());

            (rev.id, crit.id)
        };

        // Simular caída / reapertura del perfil SQLite y completar reparación + aceptación en SHA 2
        {
            let conn = crate::db::open(&db_path).unwrap();
            let snap = get_snapshot(&conn, proj, Some("ws-main")).unwrap();
            assert!(snap.counters.has_approved_baseline);
            assert_eq!(snap.counters.accepted_decisions, 1);

            record_evidence(
                &conn,
                proj,
                RecordEvidenceInput {
                    project: proj.into(),
                    revision_id: rev_id,
                    criterion_id: crit_id,
                    case_id: None,
                    outcome: "passed".into(),
                    method: Some("security".into()),
                    base_sha: "2222bbbb".into(),
                    dirty_tree_hash: None,
                    worktree_state: Some("clean".into()),
                    environment: Some("local".into()),
                    command_run: Some("cargo test auth".into()),
                    summary: Some("token expirado rechazado".into()),
                    blob_ref: None,
                    justification: None,
                    actor_kind: Some("system".into()),
                    actor_id: None,
                },
            )
            .unwrap();
            conn.execute(
                "INSERT INTO cross_reviews(project, head_sha, reviewer_engine, status, summary) VALUES(?1, '2222bbbb', 'claude', 'approved', 'ok')",
                [proj],
            )
            .unwrap();

            let readiness = delivery_readiness(&conn, proj, "2222bbbb", Some("clean")).unwrap();
            assert!(readiness.ready_for_technical_acceptance);

            let acc = accept_candidate(&conn, proj, rev_id, "2222bbbb", false, "", "", Some("user"), Some("bilal")).unwrap();
            assert!(!acc.merge_authorized && !acc.publish_authorized && !acc.deploy_authorized);

            // El fallo histórico en SHA 1 permanece en SQLite (inmutabilidad AE-24)
            let count: i64 = conn
                .query_row("SELECT COUNT(*) FROM engineering_evidences WHERE revision_id = ?1", [rev_id], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 2);
        }

        std::fs::remove_dir_all(dir).unwrap();
    }
}
