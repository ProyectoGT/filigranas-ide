//! Clasificación estructurada de cuotas/429, políticas por proyecto y espera durable (AU-01, AU-03).
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

const POLICIES: [&str; 4] = ["manual", "wait_resume", "auto_handoff", "handoff_or_wait"];
const BASE_BACKOFF_MS: i64 = 15_000;
const MAX_BACKOFF_MS: i64 = 15 * 60 * 1_000;
pub const DEFAULT_MAX_ATTEMPTS: i64 = 5;

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS quota_policies (
           project    TEXT NOT NULL,
           scope      TEXT NOT NULL DEFAULT '*',
           policy     TEXT NOT NULL DEFAULT 'manual'
                      CHECK(policy IN ('manual','wait_resume','auto_handoff','handoff_or_wait')),
           updated_ms INTEGER NOT NULL,
           PRIMARY KEY(project, scope)
         );
         CREATE TABLE IF NOT EXISTS quota_waits (
           id            INTEGER PRIMARY KEY,
           project       TEXT NOT NULL,
           scope         TEXT NOT NULL,
           provider      TEXT NOT NULL,
           reason        TEXT NOT NULL,
           policy        TEXT NOT NULL,
           attempt       INTEGER NOT NULL CHECK(attempt > 0),
           max_attempts  INTEGER NOT NULL CHECK(max_attempts > 0),
           next_retry_ms INTEGER NOT NULL,
           paused        INTEGER NOT NULL DEFAULT 0,
           status        TEXT NOT NULL DEFAULT 'waiting'
                         CHECK(status IN ('waiting','paused','resumed','exhausted','cancelled')),
           created_ms    INTEGER NOT NULL,
           updated_ms    INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS quota_waits_due ON quota_waits(status, paused, next_retry_ms);",
    )
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum QuotaReason {
    RateLimitTemp,
    QuotaExhausted,
    ContextLimit,
    LocalBudget,
    CredentialRevoked,
    ProviderDown,
    NetworkError,
    ProtocolError,
}

impl QuotaReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RateLimitTemp => "rate_limit_temp",
            Self::QuotaExhausted => "quota_exhausted",
            Self::ContextLimit => "context_limit",
            Self::LocalBudget => "local_budget",
            Self::CredentialRevoked => "credential_revoked",
            Self::ProviderDown => "provider_down",
            Self::NetworkError => "network_error",
            Self::ProtocolError => "protocol_error",
        }
    }
}

/// Clasificación determinista de errores de proveedor/red/cuota (AU-01).
pub fn classify_error(http_status: Option<u16>, message: &str) -> QuotaReason {
    let lower = message.to_ascii_lowercase();
    if lower.contains("automation_budget_exhausted") || lower.contains("local budget") || lower.contains("presupuesto local") {
        return QuotaReason::LocalBudget;
    }
    if lower.contains("context length") || lower.contains("context_length") || lower.contains("maximum context") || lower.contains("token limit") {
        return QuotaReason::ContextLimit;
    }
    if matches!(http_status, Some(401 | 403))
        || lower.contains("invalid api key")
        || lower.contains("unauthorized")
        || lower.contains("revoked")
        || lower.contains("authentication failed")
    {
        return QuotaReason::CredentialRevoked;
    }
    if lower.contains("insufficient_quota")
        || lower.contains("quota exhausted")
        || lower.contains("usage limit reached")
        || lower.contains("billing")
        || lower.contains("credits exhausted")
    {
        return QuotaReason::QuotaExhausted;
    }
    if http_status == Some(429) || lower.contains("rate limit") || lower.contains("too many requests") || lower.contains("retry-after") {
        return QuotaReason::RateLimitTemp;
    }
    if matches!(http_status, Some(500 | 502 | 503 | 504))
        || lower.contains("overloaded")
        || lower.contains("service unavailable")
        || lower.contains("bad gateway")
    {
        return QuotaReason::ProviderDown;
    }
    if lower.contains("connection refused")
        || lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("dns")
        || lower.contains("network")
        || lower.contains("broken pipe")
    {
        return QuotaReason::NetworkError;
    }
    QuotaReason::ProtocolError
}

/// Backoff exponencial acotado con jitter determinista (0..25%).
pub fn backoff_ms(attempt: i64, jitter_seed: u64) -> i64 {
    let exp = (attempt.max(1) - 1).min(10) as u32;
    let base = BASE_BACKOFF_MS.saturating_mul(1i64 << exp).min(MAX_BACKOFF_MS);
    let jitter_pct = (jitter_seed % 26) as i64;
    (base + (base * jitter_pct) / 100).min(MAX_BACKOFF_MS)
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWait {
    pub id: i64,
    pub project: String,
    pub scope: String,
    pub provider: String,
    pub reason: String,
    pub policy: String,
    pub attempt: i64,
    pub max_attempts: i64,
    pub next_retry_ms: i64,
    pub paused: bool,
    pub status: String,
    pub created_ms: i64,
    pub updated_ms: i64,
}

fn read_wait(conn: &Connection, id: i64) -> CmdResult<QuotaWait> {
    conn.query_row(
        "SELECT id, project, scope, provider, reason, policy, attempt, max_attempts,
                next_retry_ms, paused, status, created_ms, updated_ms
         FROM quota_waits WHERE id = ?1",
        [id],
        |r| {
            Ok(QuotaWait {
                id: r.get(0)?,
                project: r.get(1)?,
                scope: r.get(2)?,
                provider: r.get(3)?,
                reason: r.get(4)?,
                policy: r.get(5)?,
                attempt: r.get(6)?,
                max_attempts: r.get(7)?,
                next_retry_ms: r.get(8)?,
                paused: r.get::<_, i64>(9)? != 0,
                status: r.get(10)?,
                created_ms: r.get(11)?,
                updated_ms: r.get(12)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "espera de cuota no encontrada".into())
}

/// Resuelve la política efectiva: primero ámbito concreto (normalizado), luego proyecto (`*`), por defecto `manual`.
pub fn effective_policy(conn: &Connection, project: &str, scope: &str) -> CmdResult<String> {
    let scope = if scope.trim().is_empty() { "*" } else { scope.trim() };
    let scoped: Option<String> = conn
        .query_row(
            "SELECT policy FROM quota_policies WHERE project = ?1 AND scope = ?2",
            params![project, scope],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(p) = scoped {
        return Ok(p);
    }
    let proj: Option<String> = conn
        .query_row(
            "SELECT policy FROM quota_policies WHERE project = ?1 AND scope = '*'",
            [project],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    Ok(proj.unwrap_or_else(|| "manual".into()))
}

/// Ámbito y proveedor son etiquetas cortas: sin controles y de hasta `MAX_LABEL` caracteres.
const MAX_LABEL: usize = 256;

fn label<'a>(value: &'a str, what: &str, allow_empty: bool) -> CmdResult<&'a str> {
    let value = value.trim();
    if (!allow_empty && value.is_empty()) || value.chars().count() > MAX_LABEL || value.chars().any(char::is_control) {
        return Err(format!("quota_input_invalid: {what} vacío, con caracteres de control o de más de {MAX_LABEL} caracteres"));
    }
    Ok(value)
}

pub fn set_policy(conn: &Connection, project: &str, scope: &str, policy: &str, now_ms: i64) -> CmdResult<String> {
    if !POLICIES.contains(&policy) {
        return Err("política de cuota no válida".into());
    }
    let scope = label(scope, "el ámbito", true)?;
    let scope = if scope.is_empty() { "*" } else { scope };
    conn.execute(
        "INSERT INTO quota_policies(project, scope, policy, updated_ms)
         VALUES(?1, ?2, ?3, ?4)
         ON CONFLICT(project, scope) DO UPDATE SET policy = excluded.policy, updated_ms = excluded.updated_ms",
        params![project, scope, policy, now_ms],
    )
    .map_err(err)?;
    Ok(policy.into())
}

#[allow(clippy::too_many_arguments)]
pub fn schedule_wait(
    conn: &Connection,
    project: &str,
    scope: &str,
    provider: &str,
    reason: QuotaReason,
    attempt: i64,
    max_attempts: i64,
    now_ms: i64,
    jitter_seed: u64,
) -> CmdResult<QuotaWait> {
    if crate::automation::is_global_paused(conn)? {
        return Err("automation_global_paused: kill-switch activo; no se programan esperas automáticas".into());
    }
    if !matches!(
        reason,
        QuotaReason::RateLimitTemp
            | QuotaReason::QuotaExhausted
            | QuotaReason::ProviderDown
            | QuotaReason::NetworkError
    ) {
        return Err(format!(
            "quota_reason_not_retryable: el motivo '{}' no admite reintento automático",
            reason.as_str()
        ));
    }
    let scope = label(scope, "el ámbito", true)?;
    let scope = if scope.is_empty() { "*" } else { scope };
    let provider = label(provider, "el proveedor", false)?;
    let policy = effective_policy(conn, project, scope)?;
    if policy == "manual" {
        return Err("quota_policy_manual: la política actual requiere intervención manual".into());
    }
    let dup: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM quota_waits WHERE project = ?1 AND scope = ?2 AND status IN ('waiting','paused'))",
            params![project, scope],
            |r| r.get(0),
        )
        .map_err(err)?;
    if dup {
        return Err("quota_wait_already_active: ya existe una espera activa para este ámbito".into());
    }
    let max_attempts = max_attempts.clamp(1, DEFAULT_MAX_ATTEMPTS);
    let attempt = attempt.max(1);
    let (status, next_retry_ms) = if attempt > max_attempts {
        ("exhausted", now_ms)
    } else {
        ("waiting", now_ms + backoff_ms(attempt, jitter_seed))
    };
    conn.execute(
        "INSERT INTO quota_waits(project, scope, provider, reason, policy, attempt, max_attempts, next_retry_ms, paused, status, created_ms, updated_ms)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10, ?10)",
        params![
            project,
            scope,
            provider,
            reason.as_str(),
            policy,
            attempt,
            max_attempts,
            next_retry_ms,
            status,
            now_ms
        ],
    )
    .map_err(err)?;
    read_wait(conn, conn.last_insert_rowid())
}

pub fn due_waits(conn: &Connection, now_ms: i64) -> CmdResult<Vec<QuotaWait>> {
    if crate::automation::is_global_paused(conn)? {
        return Ok(Vec::new());
    }
    let mut stmt = conn
        .prepare(
            "SELECT id, project, scope, provider, reason, policy, attempt, max_attempts,
                    next_retry_ms, paused, status, created_ms, updated_ms
             FROM quota_waits
             WHERE status = 'waiting' AND paused = 0 AND next_retry_ms <= ?1
             ORDER BY next_retry_ms ASC, id ASC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([now_ms], |r| {
            Ok(QuotaWait {
                id: r.get(0)?,
                project: r.get(1)?,
                scope: r.get(2)?,
                provider: r.get(3)?,
                reason: r.get(4)?,
                policy: r.get(5)?,
                attempt: r.get(6)?,
                max_attempts: r.get(7)?,
                next_retry_ms: r.get(8)?,
                paused: r.get::<_, i64>(9)? != 0,
                status: r.get(10)?,
                created_ms: r.get(11)?,
                updated_ms: r.get(12)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    let mut active = Vec::with_capacity(rows.len());
    for w in rows {
        if effective_policy(conn, &w.project, &w.scope)? != "manual" {
            active.push(w);
        }
    }
    Ok(active)
}

pub fn mark_wait_terminal(conn: &Connection, id: i64, status: &str, now_ms: i64) -> CmdResult<QuotaWait> {
    if !matches!(status, "resumed" | "cancelled") {
        return Err("estado terminal de espera no válido".into());
    }
    let updated = conn
        .execute(
            "UPDATE quota_waits SET status = ?2, updated_ms = ?3 WHERE id = ?1 AND status IN ('waiting','paused')",
            params![id, status, now_ms],
        )
        .map_err(err)?;
    if updated != 1 {
        return Err("espera de cuota no encontrada o ya finalizada".into());
    }
    read_wait(conn, id)
}

pub fn set_wait_paused(conn: &Connection, id: i64, paused: bool, now_ms: i64) -> CmdResult<QuotaWait> {
    let (from, to) = if paused { ("waiting", "paused") } else { ("paused", "waiting") };
    let updated = conn
        .execute(
            "UPDATE quota_waits SET paused = ?2, status = ?3, updated_ms = ?4
             WHERE id = ?1 AND status = ?5",
            params![id, i64::from(paused), to, now_ms, from],
        )
        .map_err(err)?;
    if updated != 1 {
        return Err("la espera de cuota no admite ese cambio de pausa".into());
    }
    read_wait(conn, id)
}

pub fn list_waits(conn: &Connection, project: Option<&str>) -> CmdResult<Vec<QuotaWait>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project, scope, provider, reason, policy, attempt, max_attempts,
                    next_retry_ms, paused, status, created_ms, updated_ms
             FROM quota_waits
             WHERE (?1 IS NULL OR project = ?1)
             ORDER BY updated_ms DESC, id DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([project], |r| {
            Ok(QuotaWait {
                id: r.get(0)?,
                project: r.get(1)?,
                scope: r.get(2)?,
                provider: r.get(3)?,
                reason: r.get(4)?,
                policy: r.get(5)?,
                attempt: r.get(6)?,
                max_attempts: r.get(7)?,
                next_retry_ms: r.get(8)?,
                paused: r.get::<_, i64>(9)? != 0,
                status: r.get(10)?,
                created_ms: r.get(11)?,
                updated_ms: r.get(12)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub fn quota_classify_error(http_status: Option<u16>, message: String) -> QuotaReason {
    classify_error(http_status, &message)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn quota_wait_schedule(
    app: AppHandle,
    project: String,
    scope: String,
    provider: String,
    reason: QuotaReason,
    attempt: Option<i64>,
    max_attempts: Option<i64>,
) -> CmdResult<QuotaWait> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    let now = crate::runs::now();
    schedule_wait(
        &conn,
        &project,
        &scope,
        &provider,
        reason,
        attempt.unwrap_or(1),
        max_attempts.unwrap_or(DEFAULT_MAX_ATTEMPTS),
        now,
        now as u64,
    )
}

#[tauri::command]
pub fn quota_waits_due(app: AppHandle) -> CmdResult<Vec<QuotaWait>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    due_waits(&conn, crate::runs::now())
}

#[tauri::command]
pub fn quota_policy_get(app: AppHandle, project: String, scope: Option<String>) -> CmdResult<String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    effective_policy(&conn, &project, scope.as_deref().unwrap_or("*"))
}

#[tauri::command]
pub fn quota_policy_set(app: AppHandle, project: String, scope: Option<String>, policy: String) -> CmdResult<String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    set_policy(&conn, &project, scope.as_deref().unwrap_or("*"), &policy, crate::runs::now())
}

#[tauri::command]
pub fn quota_waits_list(app: AppHandle, project: Option<String>) -> CmdResult<Vec<QuotaWait>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = match project.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => Some(workspace::project_path(&conn, p)?),
        None => None,
    };
    list_waits(&conn, project.as_deref())
}

#[tauri::command]
pub fn quota_wait_complete(app: AppHandle, id: i64, status: String) -> CmdResult<QuotaWait> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    mark_wait_terminal(&conn, id, &status, crate::runs::now())
}

#[tauri::command]
pub fn quota_wait_pause(app: AppHandle, id: i64, paused: bool) -> CmdResult<QuotaWait> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    set_wait_paused(&conn, id, paused, crate::runs::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_all_quota_and_provider_failure_reasons() {
        assert_eq!(classify_error(Some(429), "Too Many Requests"), QuotaReason::RateLimitTemp);
        assert_eq!(classify_error(Some(429), "insufficient_quota on billing"), QuotaReason::QuotaExhausted);
        assert_eq!(classify_error(Some(400), "maximum context length exceeded"), QuotaReason::ContextLimit);
        assert_eq!(classify_error(None, "automation_budget_exhausted: max 3"), QuotaReason::LocalBudget);
        assert_eq!(classify_error(Some(401), "Invalid API key"), QuotaReason::CredentialRevoked);
        assert_eq!(classify_error(Some(503), "Service Unavailable"), QuotaReason::ProviderDown);
        assert_eq!(classify_error(None, "connection refused"), QuotaReason::NetworkError);
        assert_eq!(classify_error(None, "malformed json-rpc frame"), QuotaReason::ProtocolError);
    }

    #[test]
    fn policy_defaults_to_manual_and_durable_waits_respect_backoff_pause_and_max_attempts() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        assert_eq!(effective_policy(&conn, "/repo/a", "session:1").unwrap(), "manual");
        assert!(schedule_wait(
            &conn,
            "/repo/a",
            "session:1",
            "codex",
            QuotaReason::RateLimitTemp,
            1,
            DEFAULT_MAX_ATTEMPTS,
            1_000,
            7,
        )
        .unwrap_err()
        .starts_with("quota_policy_manual:"));

        set_policy(&conn, "/repo/a", "*", "wait_resume", 1_000).unwrap();
        assert_eq!(effective_policy(&conn, "/repo/a", "session:1").unwrap(), "wait_resume");

        let w = schedule_wait(
            &conn,
            "/repo/a",
            "session:1",
            "codex",
            QuotaReason::RateLimitTemp,
            1,
            3,
            10_000,
            10,
        )
        .unwrap();
        assert_eq!(w.status, "waiting");
        assert!(w.next_retry_ms >= 25_000 && w.next_retry_ms <= 28_750);
        assert!(due_waits(&conn, 15_000).unwrap().is_empty());
        assert_eq!(due_waits(&conn, w.next_retry_ms).unwrap().len(), 1);

        // Pausa manual impide que aparezca en due_waits.
        let paused = set_wait_paused(&conn, w.id, true, 12_000).unwrap();
        assert!(paused.paused && paused.status == "paused");
        assert!(due_waits(&conn, w.next_retry_ms + 1_000).unwrap().is_empty());

        // No admite espera duplicada activa ni motivos no reintentables.
        assert!(schedule_wait(&conn, "/repo/a", "session:1", "codex", QuotaReason::RateLimitTemp, 2, 3, 13_000, 0)
            .unwrap_err()
            .starts_with("quota_wait_already_active:"));
        assert!(schedule_wait(&conn, "/repo/a", "session:2", "codex", QuotaReason::LocalBudget, 1, 3, 13_000, 0)
            .unwrap_err()
            .starts_with("quota_reason_not_retryable:"));

        // Cerrar la espera anterior permite registrar el siguiente intento (exhausted).
        let cancelled = mark_wait_terminal(&conn, w.id, "cancelled", 15_000).unwrap();
        assert_eq!(cancelled.status, "cancelled");

        // Superar max_attempts marca exhausted directamente.
        let exhausted = schedule_wait(
            &conn,
            "/repo/a",
            "session:1",
            "codex",
            QuotaReason::RateLimitTemp,
            4,
            3,
            20_000,
            0,
        )
        .unwrap();
        assert_eq!(exhausted.status, "exhausted");
    }
}

#[cfg(test)]
#[path = "../tests/h1_brain_policies/quota_policy.rs"]
mod h1_quota_policy;
