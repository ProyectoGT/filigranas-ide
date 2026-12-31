//! Bandeja rápida de ideas y pendientes (IN-01..02) vinculada a `tasks` sin duplicar estados.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, tasks, workspace, AppState, CmdResult};

/// `bug` y `doc` se guardan como `todo` más la columna aditiva `registro`: un perfil abierto por
/// una versión anterior sigue siendo válido y los muestra como pendientes.
const KINDS: [&str; 5] = ["idea", "todo", "note", "bug", "doc"];
const STATUSES: [&str; 3] = ["open", "done", "archived"];
const PRIORITIES: [&str; 4] = ["low", "normal", "high", "urgent"];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS inbox_items (
           id         INTEGER PRIMARY KEY,
           project    TEXT,
           title      TEXT NOT NULL,
           body       TEXT NOT NULL DEFAULT '',
           kind       TEXT NOT NULL DEFAULT 'idea' CHECK(kind IN ('idea','todo','note')),
           priority   TEXT CHECK(priority IS NULL OR priority IN ('low','normal','high','urgent')),
           status     TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','archived')),
           origin_ref TEXT,
           work_id    INTEGER REFERENCES work_sessions(id) ON DELETE SET NULL,
           task_id    INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
           created_at INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS inbox_items_project_status ON inbox_items(project, status, updated_at DESC);",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InboxItem {
    pub id: i64,
    pub project: Option<String>,
    pub title: String,
    pub body: String,
    pub kind: String,
    pub priority: Option<String>,
    pub status: String,
    pub origin_ref: Option<String>,
    pub work_id: Option<i64>,
    pub task_id: Option<i64>,
    /// Estado real derivado de `tasks`; marcar una nota personal como `done` nunca lo muta.
    pub task_status: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct InboxInput {
    pub id: Option<i64>,
    pub project: Option<String>,
    pub title: String,
    pub body: Option<String>,
    pub kind: Option<String>,
    pub priority: Option<String>,
    pub status: Option<String>,
    pub origin_ref: Option<String>,
    pub work_id: Option<i64>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PromoteResult {
    pub item: InboxItem,
    pub task_id: i64,
    pub created: bool,
}

pub(crate) fn read_item(conn: &Connection, id: i64) -> CmdResult<InboxItem> {
    conn.query_row(
        "SELECT i.id, i.project, i.title, i.body, coalesce(i.registro, i.kind), i.priority, i.status,
                i.origin_ref, i.work_id, i.task_id, t.status, i.created_at, i.updated_at
         FROM inbox_items i
         LEFT JOIN tasks t ON t.id = i.task_id
         WHERE i.id = ?1",
        [id],
        |r| {
            Ok(InboxItem {
                id: r.get(0)?,
                project: r.get(1)?,
                title: r.get(2)?,
                body: r.get(3)?,
                kind: r.get(4)?,
                priority: r.get(5)?,
                status: r.get(6)?,
                origin_ref: r.get(7)?,
                work_id: r.get(8)?,
                task_id: r.get(9)?,
                task_status: r.get(10)?,
                created_at: r.get(11)?,
                updated_at: r.get(12)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "elemento de bandeja no encontrado".into())
}

pub fn list(
    conn: &Connection,
    project: Option<&str>,
    include_transversal: bool,
    status: Option<&str>,
    query: Option<&str>,
) -> CmdResult<Vec<InboxItem>> {
    if let Some(s) = status {
        if !STATUSES.contains(&s) {
            return Err("estado de bandeja no válido".into());
        }
    }
    let pattern = query
        .map(str::trim)
        .filter(|q| !q.is_empty())
        .map(|q| format!("%{}%", q.to_lowercase()));
    let mut stmt = conn
        .prepare(
            "SELECT i.id, i.project, i.title, i.body, coalesce(i.registro, i.kind), i.priority, i.status,
                    i.origin_ref, i.work_id, i.task_id, t.status, i.created_at, i.updated_at
             FROM inbox_items i
             LEFT JOIN tasks t ON t.id = i.task_id
             WHERE (?1 IS NULL OR i.project = ?1 OR (?2 = 1 AND i.project IS NULL))
               AND (?3 IS NULL OR i.status = ?3)
               AND (?4 IS NULL OR lower(i.title) LIKE ?4 OR lower(i.body) LIKE ?4)
             ORDER BY (i.status = 'open') DESC, i.updated_at DESC, i.id DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(
            params![project, i64::from(include_transversal), status, pattern],
            |r| {
                Ok(InboxItem {
                    id: r.get(0)?,
                    project: r.get(1)?,
                    title: r.get(2)?,
                    body: r.get(3)?,
                    kind: r.get(4)?,
                    priority: r.get(5)?,
                    status: r.get(6)?,
                    origin_ref: r.get(7)?,
                    work_id: r.get(8)?,
                    task_id: r.get(9)?,
                    task_status: r.get(10)?,
                    created_at: r.get(11)?,
                    updated_at: r.get(12)?,
                })
            },
        )
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

pub fn save(conn: &Connection, input: InboxInput, resolved_project: Option<String>) -> CmdResult<InboxItem> {
    let title = input.title.trim();
    if title.is_empty() || title.len() > 240 {
        return Err("el título es obligatorio (máx. 240 caracteres)".into());
    }
    let body = input.body.unwrap_or_default();
    let kind = input.kind.as_deref().unwrap_or("idea");
    if !KINDS.contains(&kind) {
        return Err("tipo de bandeja no válido (usa idea, todo, note, bug o doc)".into());
    }
    let (base, registro) = match kind {
        "bug" | "doc" => ("todo", Some(kind)),
        _ => (kind, None),
    };
    let priority = input.priority.as_deref().map(str::trim).filter(|s| !s.is_empty());
    if let Some(p) = priority {
        if !PRIORITIES.contains(&p) {
            return Err("prioridad no válida".into());
        }
    }
    let status = input.status.as_deref().unwrap_or("open");
    if !STATUSES.contains(&status) {
        return Err("estado de bandeja no válido".into());
    }
    let origin_ref = input.origin_ref.as_deref().map(str::trim).filter(|s| !s.is_empty());
    if let Some(work) = input.work_id {
        let owner: Option<String> = conn
            .query_row("SELECT project FROM work_sessions WHERE id = ?1", [work], |r| r.get(0))
            .optional()
            .map_err(err)?;
        if owner.is_none() || owner != resolved_project {
            return Err("la sesión de trabajo no pertenece al proyecto de la nota".into());
        }
    }
    if let Some(id) = input.id {
        // Una idea ya promovida queda ligada al proyecto de su tarea.
        let task_project: Option<String> = conn
            .query_row(
                "SELECT t.project FROM inbox_items i JOIN tasks t ON t.id = i.task_id WHERE i.id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        if task_project.is_some_and(|p| Some(p) != resolved_project) {
            return Err("la idea ya es una tarea de su proyecto; no puede cambiar de proyecto".into());
        }
        crate::registro_proyecto::antes_de_mover(conn, id, resolved_project.as_deref())?;
    }

    let id = match input.id {
        Some(id) => {
            let updated = conn
                .execute(
                    "UPDATE inbox_items
                     SET project = ?2, title = ?3, body = ?4, kind = ?5, priority = ?6,
                         status = ?7, origin_ref = ?8, work_id = ?9, registro = ?10, updated_at = unixepoch()
                     WHERE id = ?1",
                    params![id, resolved_project, title, body, base, priority, status, origin_ref, input.work_id, registro],
                )
                .map_err(err)?;
            if updated != 1 {
                return Err("elemento de bandeja no encontrado".into());
            }
            id
        }
        None => {
            conn.execute(
                "INSERT INTO inbox_items(project, title, body, kind, priority, status, origin_ref, work_id, registro)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![resolved_project, title, body, base, priority, status, origin_ref, input.work_id, registro],
            )
            .map_err(err)?;
            conn.last_insert_rowid()
        }
    };
    read_item(conn, id)
}

pub fn delete(conn: &Connection, id: i64) -> CmdResult<()> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    crate::registro_proyecto::antes_de_borrar(&tx, id)?;
    let deleted = tx.execute("DELETE FROM inbox_items WHERE id = ?1", [id]).map_err(err)?;
    if deleted != 1 {
        return Err("elemento de bandeja no encontrado".into());
    }
    tx.commit().map_err(err)
}

/// Promueve una idea/pendiente a tarea técnica de forma transaccional e idempotente (IN-02).
/// Conserva la nota original y nunca duplica la tarea si ya existe un vínculo activo.
pub fn promote_to_task(
    conn: &mut Connection,
    id: i64,
    fallback_project: Option<String>,
    criteria: Option<&str>,
    priority_override: Option<&str>,
) -> CmdResult<PromoteResult> {
    if let Some(p) = priority_override.map(str::trim).filter(|s| !s.is_empty()) {
        if !PRIORITIES.contains(&p) {
            return Err("prioridad no válida".into());
        }
    }
    let tx = conn.transaction().map_err(err)?;
    let existing = read_item(&tx, id)?;
    if let Some(task_id) = existing.task_id {
        if existing.task_status.is_some() {
            tx.commit().map_err(err)?;
            return Ok(PromoteResult { item: existing, task_id, created: false });
        }
    }
    let project = existing
        .project
        .clone()
        .or(fallback_project)
        .ok_or("asigna un proyecto antes de promover la idea a tarea")?;
    let goal = if existing.body.trim().is_empty() {
        existing.title.clone()
    } else {
        existing.body.clone()
    };
    let criteria = criteria.map(str::trim).unwrap_or("");
    let priority = priority_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(existing.priority.as_deref())
        .unwrap_or("normal");
    tx.execute(
        "INSERT INTO tasks(project, title, goal, criteria, priority, risk, status)
         VALUES(?1, ?2, ?3, ?4, ?5, 'normal', 'backlog')",
        params![project, existing.title, goal, criteria, priority],
    )
    .map_err(err)?;
    let task_id = tx.last_insert_rowid();
    tx.execute(
        "UPDATE inbox_items SET project = ?2, task_id = ?3, updated_at = unixepoch() WHERE id = ?1",
        params![id, project, task_id],
    )
    .map_err(err)?;
    let item = read_item(&tx, id)?;
    tx.commit().map_err(err)?;
    Ok(PromoteResult { item, task_id, created: true })
}

#[tauri::command]
pub fn inbox_list(
    app: AppHandle,
    project: Option<String>,
    include_transversal: Option<bool>,
    status: Option<String>,
    query: Option<String>,
) -> CmdResult<Vec<InboxItem>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = match project.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => Some(workspace::project_path(&conn, p)?),
        None => None,
    };
    list(
        &conn,
        project.as_deref(),
        include_transversal.unwrap_or(true),
        status.as_deref(),
        query.as_deref(),
    )
}

#[tauri::command]
pub fn inbox_save(app: AppHandle, input: InboxInput) -> CmdResult<InboxItem> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = match input.project.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => Some(workspace::project_path(&conn, p)?),
        None => None,
    };
    let antes = input.id.map(|id| read_item(&conn, id)).transpose()?;
    let item = save(&conn, input, project)?;
    let programada = crate::registro_proyecto::tras_guardar(&conn, antes.as_ref(), &item)?;
    drop(conn);
    if let Some(id) = programada {
        crate::registro_proyecto::esperar_y_enviar(&app, id);
    }
    Ok(item)
}

#[tauri::command]
pub fn inbox_delete(app: AppHandle, id: i64) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    delete(&conn, id)
}

#[tauri::command]
pub fn inbox_promote_to_task(
    app: AppHandle,
    id: i64,
    project: Option<String>,
    criteria: Option<String>,
    priority: Option<String>,
) -> CmdResult<PromoteResult> {
    let state = app.state::<AppState>();
    let mut programada = None;
    let res = {
        let mut conn = state.db.lock().map_err(err)?;
        let project = match project.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(p) => Some(workspace::project_path(&conn, p)?),
            None => None,
        };
        let antes = read_item(&conn, id)?;
        let res = promote_to_task(&mut conn, id, project, criteria.as_deref(), priority.as_deref())?;
        if res.created {
            programada = crate::registro_proyecto::tras_guardar(&conn, Some(&antes), &res.item)?;
        }
        res
    };
    if let Some(id) = programada {
        crate::registro_proyecto::esperar_y_enviar(&app, id);
    }
    if res.created {
        tasks::changed(&app);
    }
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quick_capture_supports_transversal_and_project_filtering_and_search() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let transversal = save(
            &conn,
            InboxInput { title: "Revisar tipografía global".into(), ..Default::default() },
            None,
        )
        .unwrap();
        assert_eq!(transversal.kind, "idea");
        assert_eq!(transversal.status, "open");
        assert!(transversal.project.is_none());

        let proj = save(
            &conn,
            InboxInput {
                title: "Refactorizar parser".into(),
                body: Some("Separar validación de bloques".into()),
                kind: Some("todo".into()),
                priority: Some("high".into()),
                ..Default::default()
            },
            Some("/repo/a".into()),
        )
        .unwrap();
        assert_eq!(proj.project.as_deref(), Some("/repo/a"));

        let with_transversal = list(&conn, Some("/repo/a"), true, Some("open"), None).unwrap();
        assert_eq!(with_transversal.len(), 2);

        let only_proj = list(&conn, Some("/repo/a"), false, Some("open"), None).unwrap();
        assert_eq!(only_proj.len(), 1);
        assert_eq!(only_proj[0].id, proj.id);

        let searched = list(&conn, None, true, None, Some("bloques")).unwrap();
        assert_eq!(searched.len(), 1);
        assert_eq!(searched[0].id, proj.id);

        assert!(save(&conn, InboxInput { title: "   ".into(), ..Default::default() }, None).is_err());
        assert!(save(
            &conn,
            InboxInput { title: "x".into(), kind: Some("invalid".into()), ..Default::default() },
            None
        )
        .is_err());
    }

    #[test]
    fn promotion_is_transactional_idempotent_and_derives_task_status_without_duplicating_it() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let item = save(
            &conn,
            InboxInput {
                title: "Añadir caché de diffs".into(),
                body: Some("Evitar recalcular diffs sin cambios".into()),
                priority: Some("urgent".into()),
                ..Default::default()
            },
            None,
        )
        .unwrap();

        // Transversal sin proyecto falla antes de crear tarea.
        assert!(promote_to_task(&mut conn, item.id, None, Some("pasa tests"), None).is_err());
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0)).unwrap(),
            0
        );

        // Promoción con proyecto crea la tarea y conserva el item.
        let first = promote_to_task(
            &mut conn,
            item.id,
            Some("/repo/a".into()),
            Some("latencia < 20ms"),
            None,
        )
        .unwrap();
        assert!(first.created);
        assert_eq!(first.item.task_id, Some(first.task_id));
        assert_eq!(first.item.task_status.as_deref(), Some("backlog"));
        assert_eq!(first.item.project.as_deref(), Some("/repo/a"));

        // Segunda promoción es idempotente: no crea tarea duplicada.
        let second = promote_to_task(&mut conn, item.id, Some("/repo/a".into()), None, None).unwrap();
        assert!(!second.created);
        assert_eq!(second.task_id, first.task_id);
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get::<_, i64>(0)).unwrap(),
            1
        );

        // Marcar la nota personal como `done` no certifica ni cambia el estado de la tarea técnica.
        let done_item = save(
            &conn,
            InboxInput {
                id: Some(item.id),
                title: item.title.clone(),
                status: Some("done".into()),
                ..Default::default()
            },
            Some("/repo/a".into()),
        )
        .unwrap();
        assert_eq!(done_item.status, "done");
        assert_eq!(done_item.task_status.as_deref(), Some("backlog"));

        // Al eliminar el item de bandeja, la tarea promovida permanece intacta.
        delete(&conn, item.id).unwrap();
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM tasks WHERE id=?1", [first.task_id], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}

#[cfg(test)]
#[path = "../tests/tareas_handoff_home/inbox.rs"]
mod tareas_handoff_home_tests;
