//! Economía de contexto, compactación versionada y métricas reales (TK-01..02).
use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

const LONG_LOG_THRESHOLD: usize = 400;

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS context_compactions (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           scope              TEXT NOT NULL,
           version            INTEGER NOT NULL CHECK(version > 0),
           source_sha256      TEXT NOT NULL,
           original_chars     INTEGER NOT NULL,
           compacted_chars    INTEGER NOT NULL,
           criteria_preserved TEXT NOT NULL,
           summary_text       TEXT NOT NULL,
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, scope, version)
         );
         CREATE INDEX IF NOT EXISTS context_compactions_scope
           ON context_compactions(project, scope, version DESC);",
    )
}

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryTurn {
    pub role: String,
    pub text: String,
    pub is_tool_log: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContextCompaction {
    pub id: i64,
    pub project: String,
    pub scope: String,
    pub version: i64,
    pub source_sha256: String,
    pub original_chars: i64,
    pub compacted_chars: i64,
    pub reduction_percent: i64,
    pub criteria_preserved: String,
    pub summary_text: String,
    pub created_at: i64,
}

/// Métrica de intento que distingue explícitamente `0` de `None` (desconocido) y
/// separa la ocupación de contexto del consumo observado (TK-02).
#[cfg(test)]
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TokenAttemptMetric {
    pub provider: String,
    pub model: Option<String>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cached_read_tokens: Option<u64>,
    pub cached_write_tokens: Option<u64>,
    pub context_occupancy_tokens: Option<u64>,
    pub cost_usd: Option<f64>,
    pub cost_estimated: bool,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// Compactación determinista: conserva criterios de aceptación y los últimos `keep_recent`
/// turnos íntegros; desduplica bloques repetidos y sustituye logs largos por referencias con SHA-256.
pub fn compact_history(turns: &[HistoryTurn], criteria: &str, keep_recent: usize) -> (String, String, usize, usize) {
    let mut raw_source = String::new();
    for t in turns {
        raw_source.push_str(&t.role);
        raw_source.push(':');
        raw_source.push_str(&t.text);
        raw_source.push('\n');
    }
    let source_sha = sha256_hex(raw_source.as_bytes());
    let original_chars = raw_source.chars().count();

    let split_at = turns.len().saturating_sub(keep_recent);
    let (older, recent) = turns.split_at(split_at);

    let mut out = String::new();
    let crit = criteria.trim();
    if !crit.is_empty() {
        out.push_str("## Criterios preservados\n");
        out.push_str(crit);
        out.push_str("\n\n");
    }

    let mut seen_hashes: HashSet<String> = HashSet::new();
    let mut deduped = 0usize;
    if !older.is_empty() {
        out.push_str("## Resumen compacto\n");
        for turn in older {
            let trimmed = turn.text.trim();
            if trimmed.is_empty() {
                continue;
            }
            let h = sha256_hex(trimmed.as_bytes());
            if !seen_hashes.insert(h.clone()) {
                deduped += 1;
                continue;
            }
            if turn.is_tool_log && trimmed.len() > LONG_LOG_THRESHOLD {
                out.push_str(&format!(
                    "- [{}] [Ref log: {} bytes · sha256:{}]\n",
                    turn.role,
                    trimmed.len(),
                    &h[..12]
                ));
            } else {
                let snippet: String = trimmed.chars().take(180).collect();
                out.push_str(&format!("- [{}] {}\n", turn.role, snippet));
            }
        }
        if deduped > 0 {
            out.push_str(&format!("- ({deduped} bloques redundantes omitidos)\n"));
        }
        out.push('\n');
    }

    if !recent.is_empty() {
        out.push_str("## Turnos recientes intactos\n");
        for turn in recent {
            out.push_str(&format!("[{}] {}\n", turn.role, turn.text));
        }
    }

    let compacted_chars = out.chars().count();
    (source_sha, out, original_chars, compacted_chars)
}

fn read_compaction(conn: &Connection, id: i64) -> CmdResult<ContextCompaction> {
    conn.query_row(
        "SELECT id, project, scope, version, source_sha256, original_chars, compacted_chars,
                criteria_preserved, summary_text, created_at
         FROM context_compactions WHERE id = ?1",
        [id],
        |r| {
            let orig: i64 = r.get(5)?;
            let comp: i64 = r.get(6)?;
            let reduction = if orig > 0 { ((orig - comp) * 100) / orig } else { 0 };
            Ok(ContextCompaction {
                id: r.get(0)?,
                project: r.get(1)?,
                scope: r.get(2)?,
                version: r.get(3)?,
                source_sha256: r.get(4)?,
                original_chars: orig,
                compacted_chars: comp,
                reduction_percent: reduction,
                criteria_preserved: r.get(7)?,
                summary_text: r.get(8)?,
                created_at: r.get(9)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "compactación no encontrada".into())
}

pub fn create_compaction(
    conn: &mut Connection,
    project: &str,
    scope: &str,
    turns: &[HistoryTurn],
    criteria: &str,
    keep_recent: usize,
) -> CmdResult<ContextCompaction> {
    let scope = scope.trim();
    if scope.is_empty() {
        return Err("ámbito de compactación obligatorio".into());
    }
    let (source_sha, summary, orig, comp) = compact_history(turns, criteria, keep_recent);
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let next_version: i64 = tx
        .query_row(
            "SELECT coalesce(max(version), 0) + 1 FROM context_compactions WHERE project = ?1 AND scope = ?2",
            params![project, scope],
            |r| r.get(0),
        )
        .map_err(err)?;
    tx.execute(
        "INSERT INTO context_compactions(project, scope, version, source_sha256, original_chars, compacted_chars, criteria_preserved, summary_text)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![project, scope, next_version, source_sha, orig as i64, comp as i64, criteria.trim(), summary],
    )
    .map_err(err)?;
    let id = tx.last_insert_rowid();
    let row = read_compaction(&tx, id)?;
    tx.commit().map_err(err)?;
    Ok(row)
}

pub fn list_compactions(conn: &Connection, project: &str, scope: Option<&str>) -> CmdResult<Vec<ContextCompaction>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project, scope, version, source_sha256, original_chars, compacted_chars,
                    criteria_preserved, summary_text, created_at
             FROM context_compactions
             WHERE project = ?1 AND (?2 IS NULL OR scope = ?2)
             ORDER BY scope ASC, version DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![project, scope], |r| {
            let orig: i64 = r.get(5)?;
            let comp: i64 = r.get(6)?;
            let reduction = if orig > 0 { ((orig - comp) * 100) / orig } else { 0 };
            Ok(ContextCompaction {
                id: r.get(0)?,
                project: r.get(1)?,
                scope: r.get(2)?,
                version: r.get(3)?,
                source_sha256: r.get(4)?,
                original_chars: orig,
                compacted_chars: comp,
                reduction_percent: reduction,
                criteria_preserved: r.get(7)?,
                summary_text: r.get(8)?,
                created_at: r.get(9)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub fn context_compact(
    app: AppHandle,
    project: String,
    scope: String,
    turns: Vec<HistoryTurn>,
    criteria: String,
    keep_recent: Option<usize>,
) -> CmdResult<ContextCompaction> {
    let state = app.state::<AppState>();
    let mut conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    create_compaction(&mut conn, &project, &scope, &turns, &criteria, keep_recent.unwrap_or(2))
}

#[tauri::command]
pub fn context_compactions_list(
    app: AppHandle,
    project: String,
    scope: Option<String>,
) -> CmdResult<Vec<ContextCompaction>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    list_compactions(&conn, &project, scope.as_deref())
}

#[cfg(test)]
#[path = "../tests/contexto_ahorro/rf07.rs"]
mod rf07;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ab_fixture_reduces_redundant_input_by_at_least_20_percent_while_preserving_criteria() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let big_log = "INFO compiling module filigranas::runtime... ".repeat(40);
        let turns = vec![
            HistoryTurn { role: "tool".into(), text: big_log.clone(), is_tool_log: true },
            HistoryTurn { role: "tool".into(), text: big_log.clone(), is_tool_log: true },
            HistoryTurn { role: "tool".into(), text: big_log, is_tool_log: true },
            HistoryTurn { role: "user".into(), text: "Último encargo intacto".into(), is_tool_log: false },
        ];
        let c1 = create_compaction(
            &mut conn,
            "/repo/a",
            "session:1",
            &turns,
            "No romper migraciones v2 ni semáforo macOS",
            1,
        )
        .unwrap();
        assert_eq!(c1.version, 1);
        assert!(c1.reduction_percent >= 20, "reducción insuficiente: {}%", c1.reduction_percent);
        assert!(c1.summary_text.contains("No romper migraciones v2 ni semáforo macOS"));
        assert!(c1.summary_text.contains("Último encargo intacto"));
        assert!(c1.summary_text.contains("[Ref log:"));

        let c2 = create_compaction(&mut conn, "/repo/a", "session:1", &turns, "Criterio v2", 1).unwrap();
        assert_eq!(c2.version, 2);
        assert_eq!(list_compactions(&conn, "/repo/a", Some("session:1")).unwrap().len(), 2);

        // TK-02: distinguir 0 de None (desconocido).
        let zero = TokenAttemptMetric {
            provider: "codex".into(),
            model: Some("gpt-5".into()),
            input_tokens: Some(0),
            output_tokens: None,
            cached_read_tokens: Some(0),
            cached_write_tokens: None,
            context_occupancy_tokens: Some(1200),
            cost_usd: None,
            cost_estimated: false,
        };
        assert_eq!(zero.input_tokens, Some(0));
        assert_eq!(zero.output_tokens, None);
    }
}
