//! Revisión cruzada en solo lectura sobre SHA fijo con invalidación al cambiar HEAD (OR-02, GH-01).
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

const SEVERITIES: [&str; 4] = ["info", "low", "medium", "high"];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cross_reviews (
           id              INTEGER PRIMARY KEY,
           project         TEXT NOT NULL,
           head_sha        TEXT NOT NULL,
           reviewer_engine TEXT NOT NULL,
           reviewer_model  TEXT,
           status          TEXT NOT NULL DEFAULT 'open'
                           CHECK(status IN ('open','approved','changes_requested','stale')),
           summary         TEXT NOT NULL DEFAULT '',
           created_at      INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS cross_reviews_project_sha ON cross_reviews(project, head_sha);
         CREATE TABLE IF NOT EXISTS cross_review_comments (
           id          INTEGER PRIMARY KEY,
           review_id   INTEGER NOT NULL REFERENCES cross_reviews(id) ON DELETE CASCADE,
           file_path   TEXT NOT NULL,
           line_number INTEGER,
           severity    TEXT NOT NULL DEFAULT 'medium' CHECK(severity IN ('info','low','medium','high')),
           body        TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CrossReview {
    pub id: i64,
    pub project: String,
    pub head_sha: String,
    pub reviewer_engine: String,
    pub reviewer_model: Option<String>,
    pub status: String,
    pub summary: String,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CrossReviewComment {
    pub id: i64,
    pub review_id: i64,
    pub file_path: String,
    pub line_number: Option<i64>,
    pub severity: String,
    pub body: String,
    pub created_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateCrossReviewInput {
    pub project: String,
    pub head_sha: String,
    pub reviewer_engine: String,
    pub reviewer_model: Option<String>,
    pub status: Option<String>,
    pub summary: String,
}

fn read_review(conn: &Connection, id: i64) -> CmdResult<CrossReview> {
    conn.query_row(
        "SELECT id, project, head_sha, reviewer_engine, reviewer_model, status, summary, created_at
         FROM cross_reviews WHERE id = ?1",
        [id],
        |r| {
            Ok(CrossReview {
                id: r.get(0)?,
                project: r.get(1)?,
                head_sha: r.get(2)?,
                reviewer_engine: r.get(3)?,
                reviewer_model: r.get(4)?,
                status: r.get(5)?,
                summary: r.get(6)?,
                created_at: r.get(7)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "revisión cruzada no encontrada".into())
}

pub fn create_review(conn: &Connection, resolved_project: &str, input: CreateCrossReviewInput) -> CmdResult<CrossReview> {
    let sha = input.head_sha.trim().to_ascii_lowercase();
    let sha = sha.as_str();
    let engine = input.reviewer_engine.trim();
    if sha.len() < 7 || sha.len() > 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("headSha inválido para revisión cruzada".into());
    }
    if engine.is_empty() {
        return Err("motor revisor obligatorio".into());
    }
    let status = input.status.as_deref().unwrap_or("open");
    if !matches!(status, "open" | "approved" | "changes_requested") {
        return Err("estado de revisión no válido".into());
    }
    conn.execute(
        "INSERT INTO cross_reviews(project, head_sha, reviewer_engine, reviewer_model, status, summary)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
        params![resolved_project, sha, engine, input.reviewer_model, status, input.summary.trim()],
    )
    .map_err(err)?;
    read_review(conn, conn.last_insert_rowid())
}

pub fn add_comment(
    conn: &Connection,
    review_id: i64,
    file_path: &str,
    line_number: Option<i64>,
    severity: &str,
    body: &str,
) -> CmdResult<CrossReviewComment> {
    if read_review(conn, review_id)?.status == "stale" {
        return Err("la revisión está obsoleta: su SHA ya no es el HEAD".into());
    }
    if line_number.is_some_and(|n| n < 1) {
        return Err("la línea debe ser 1 o mayor".into());
    }
    let path = file_path.trim();
    let body = body.trim();
    if path.is_empty() || body.is_empty() {
        return Err("archivo y comentario son obligatorios".into());
    }
    if !SEVERITIES.contains(&severity) {
        return Err("severidad no válida".into());
    }
    conn.execute(
        "INSERT INTO cross_review_comments(review_id, file_path, line_number, severity, body)
         VALUES(?1, ?2, ?3, ?4, ?5)",
        params![review_id, path, line_number, severity, body],
    )
    .map_err(err)?;
    let id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, review_id, file_path, line_number, severity, body, created_at
         FROM cross_review_comments WHERE id = ?1",
        [id],
        |r| {
            Ok(CrossReviewComment {
                id: r.get(0)?,
                review_id: r.get(1)?,
                file_path: r.get(2)?,
                line_number: r.get(3)?,
                severity: r.get(4)?,
                body: r.get(5)?,
                created_at: r.get(6)?,
            })
        },
    )
    .map_err(err)
}

/// Marca como `stale` todas las revisiones del proyecto cuyo `head_sha` ya no coincide (GH-01).
pub fn invalidate_for_head(conn: &Connection, project: &str, current_head_sha: &str) -> CmdResult<usize> {
    let sha = current_head_sha.trim().to_ascii_lowercase();
    if sha.len() < 7 || sha.len() > 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("headSha inválido".into());
    }
    // Un SHA abreviado o en otra caja es el mismo commit: solo caduca un HEAD distinto.
    conn.execute(
        "UPDATE cross_reviews SET status = 'stale'
         WHERE project = ?1 AND status != 'stale'
           AND substr(?2, 1, length(head_sha)) != lower(head_sha)
           AND substr(lower(head_sha), 1, length(?2)) != ?2",
        params![project, sha],
    )
    .map_err(err)
}

pub fn list_reviews(conn: &Connection, project: &str, head_sha: Option<&str>) -> CmdResult<Vec<CrossReview>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project, head_sha, reviewer_engine, reviewer_model, status, summary, created_at
             FROM cross_reviews
             WHERE project = ?1 AND (?2 IS NULL OR lower(head_sha) = lower(?2))
             ORDER BY id DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![project, head_sha], |r| {
            Ok(CrossReview {
                id: r.get(0)?,
                project: r.get(1)?,
                head_sha: r.get(2)?,
                reviewer_engine: r.get(3)?,
                reviewer_model: r.get(4)?,
                status: r.get(5)?,
                summary: r.get(6)?,
                created_at: r.get(7)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub fn cross_review_create(app: AppHandle, input: CreateCrossReviewInput) -> CmdResult<CrossReview> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    create_review(&conn, &project, input)
}

#[tauri::command]
pub fn cross_review_comment_add(
    app: AppHandle,
    review_id: i64,
    file_path: String,
    line_number: Option<i64>,
    severity: Option<String>,
    body: String,
) -> CmdResult<CrossReviewComment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    add_comment(&conn, review_id, &file_path, line_number, severity.as_deref().unwrap_or("medium"), &body)
}

#[tauri::command]
pub fn cross_review_invalidate_head(app: AppHandle, project: String, current_head_sha: String) -> CmdResult<usize> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    invalidate_for_head(&conn, &project, &current_head_sha)
}

#[tauri::command]
pub fn cross_review_list(app: AppHandle, project: String, head_sha: Option<String>) -> CmdResult<Vec<CrossReview>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    list_reviews(&conn, &project, head_sha.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binds_review_and_line_comments_to_fixed_sha_and_invalidates_when_head_changes() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let r = create_review(
            &conn,
            "/repo/a",
            CreateCrossReviewInput {
                project: "/repo/a".into(),
                head_sha: "abcdef1234567".into(),
                reviewer_engine: "codex".into(),
                reviewer_model: Some("o3".into()),
                status: Some("approved".into()),
                summary: "Sin hallazgos bloqueantes".into(),
            },
        )
        .unwrap();
        let c = add_comment(&conn, r.id, "src/lib.rs", Some(42), "low", "Simplificar match").unwrap();
        assert_eq!(c.line_number, Some(42));

        // Un nuevo HEAD invalida la aprobación anterior.
        let invalidated = invalidate_for_head(&conn, "/repo/a", "9999999abcdef").unwrap();
        assert_eq!(invalidated, 1);
        let list = list_reviews(&conn, "/repo/a", None).unwrap();
        assert_eq!(list[0].status, "stale");
    }
}

#[cfg(test)]
#[path = "../tests/tareas_handoff_home/cross_review.rs"]
mod tareas_handoff_home_tests;
