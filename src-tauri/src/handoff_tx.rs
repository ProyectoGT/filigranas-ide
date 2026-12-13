//! Handoff transaccional verificable con máquina de estados y techo de permisos (AU-02, MD-02).
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

/// Orden estricto de techo de permisos (0 = más restrictivo). Nunca se eleva al cambiar motor.
fn ceiling_rank(mode: &str) -> Option<u8> {
    match mode {
        "read_only" => Some(0),
        "ask" => Some(1),
        "auto" => Some(2),
        "full" => Some(3),
        _ => None,
    }
}

/// Hereda el techo más restrictivo entre hilo, tarea, PM y proyecto (MD-02).
pub fn strictest_ceiling(modes: &[&str]) -> CmdResult<&'static str> {
    let mut best_rank: Option<u8> = None;
    for m in modes {
        let r = ceiling_rank(m).ok_or_else(|| format!("modo de permiso no válido: {m}"))?;
        best_rank = Some(best_rank.map_or(r, |cur| cur.min(r)));
    }
    Ok(match best_rank.unwrap_or(0) {
        0 => "read_only",
        1 => "ask",
        2 => "auto",
        _ => "full",
    })
}

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS handoff_transactions (
           id                 INTEGER PRIMARY KEY,
           project            TEXT NOT NULL,
           logical_thread     TEXT NOT NULL,
           from_provider      TEXT NOT NULL,
           to_provider        TEXT NOT NULL,
           checkout           TEXT NOT NULL,
           permission_ceiling TEXT NOT NULL CHECK(permission_ceiling IN ('read_only','ask','auto','full')),
           checkpoint_json    TEXT,
           origin_stopped     INTEGER NOT NULL DEFAULT 0,
           state              TEXT NOT NULL DEFAULT 'requested'
                              CHECK(state IN ('requested','stopping_origin','checkpoint_ready','target_ready','transferring','resumed','aborted')),
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS handoff_tx_project ON handoff_transactions(project, state, updated_at DESC);",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HandoffTx {
    pub id: i64,
    pub project: String,
    pub logical_thread: String,
    pub from_provider: String,
    pub to_provider: String,
    pub checkout: String,
    pub permission_ceiling: String,
    pub checkpoint_json: Option<String>,
    pub origin_stopped: bool,
    pub state: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StartHandoffInput {
    pub project: String,
    pub logical_thread: String,
    pub from_provider: String,
    pub to_provider: String,
    pub checkout: String,
    pub ceilings: Vec<String>,
}

fn read_tx(conn: &Connection, id: i64) -> CmdResult<HandoffTx> {
    conn.query_row(
        "SELECT id, project, logical_thread, from_provider, to_provider, checkout,
                permission_ceiling, checkpoint_json, origin_stopped, state, created_at, updated_at
         FROM handoff_transactions WHERE id = ?1",
        [id],
        |r| {
            Ok(HandoffTx {
                id: r.get(0)?,
                project: r.get(1)?,
                logical_thread: r.get(2)?,
                from_provider: r.get(3)?,
                to_provider: r.get(4)?,
                checkout: r.get(5)?,
                permission_ceiling: r.get(6)?,
                checkpoint_json: r.get(7)?,
                origin_stopped: r.get::<_, i64>(8)? != 0,
                state: r.get(9)?,
                created_at: r.get(10)?,
                updated_at: r.get(11)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "transacción de handoff no encontrada".into())
}

/// Identidades reales del origen, siempre acotadas al proyecto autorizado.
fn source_sessions(conn: &Connection, project: &str, thread: &str) -> CmdResult<Vec<i64>> {
    let local_id = thread.strip_prefix("session:").or_else(|| thread.strip_prefix('c'))
        .and_then(|id| id.parse::<i64>().ok());
    let mut stmt = conn.prepare(
        "SELECT id FROM sessions WHERE project=?1 AND closed=0
         AND ((?2 IS NOT NULL AND id=?2) OR (?2 IS NULL AND provider_session=?3 AND provider_session!=''))",
    ).map_err(err)?;
    let ids = stmt.query_map(params![project, local_id, thread], |r| r.get(0))
        .map_err(err)?.collect::<rusqlite::Result<Vec<i64>>>().map_err(err)?;
    Ok(ids)
}

fn persisted_ceiling(conn: &Connection, project: &str, thread: &str) -> CmdResult<&'static str> {
    let mut sources = source_sessions(conn, project, thread)?;
    let pm = crate::chat::pm_id(conn, project).map_err(err)?;
    let project_scope = thread == "main" || thread.starts_with("pm-") || thread == format!("pm:{project}")
        || crate::db::project_for_thread(conn, thread).map_err(err)?.as_deref() == Some(project);
    // Sin origen verificable no se acepta una elevación aportada por el cliente.
    if sources.is_empty() && (!project_scope || pm.is_none()) { return Ok("read_only"); }
    if let Some(pm) = pm { sources.push(pm); }
    let mut modes = Vec::new();
    for source in sources {
        let mut stmt = conn.prepare(
            "WITH RECURSIVE ancestors(id,parent_session) AS (
                 SELECT id,parent_session FROM sessions WHERE id=?1 AND project=?2
                 UNION
                 SELECT s.id,s.parent_session FROM sessions s JOIN ancestors a ON s.id=a.parent_session WHERE s.project=?2
             ) SELECT m.mode FROM ancestors a LEFT JOIN session_permission_modes m ON m.session_id=a.id",
        ).map_err(err)?;
        let saved = stmt.query_map(params![source, project], |r| r.get::<_, Option<String>>(0))
            .map_err(err)?.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
        for mode in saved {
            // Una sesión conocida sin preferencia usa el valor por defecto del motor.
            let mode = mode.unwrap_or_else(|| crate::autoapprove::Mode::default().as_str().into());
            modes.push(if mode == "readonly" { "read_only".into() } else { mode });
        }
    }
    strictest_ceiling(&modes.iter().map(String::as_str).collect::<Vec<_>>())
}

pub fn request_handoff(conn: &Connection, resolved_project: &str, input: StartHandoffInput) -> CmdResult<HandoffTx> {
    if crate::automation::is_global_paused(conn)? {
        return Err("automation_global_paused: no se puede iniciar un relevo con el kill-switch activo".into());
    }
    let thread = input.logical_thread.trim();
    let from = input.from_provider.trim();
    let to = input.to_provider.trim();
    let checkout = input.checkout.trim();
    if thread.is_empty() || from.is_empty() || to.is_empty() || checkout.is_empty() {
        return Err("hilo, proveedores y checkout son obligatorios".into());
    }
    let active_exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM handoff_transactions WHERE project = ?1 AND logical_thread = ?2 AND state NOT IN ('resumed','aborted'))",
            params![resolved_project, thread],
            |r| r.get(0),
        )
        .map_err(err)?;
    if active_exists {
        return Err("handoff_already_active: ya existe un relevo en curso para este hilo".into());
    }
    let mut all_ceilings: Vec<String> = input.ceilings;
    // Los límites del cliente solo pueden restringir la política real del backend.
    all_ceilings.push(persisted_ceiling(conn, resolved_project, thread)?.into());
    let refs: Vec<&str> = all_ceilings.iter().map(String::as_str).collect();
    let ceiling = strictest_ceiling(&refs)?;
    conn.execute(
        "INSERT INTO handoff_transactions(project, logical_thread, from_provider, to_provider, checkout, permission_ceiling, state)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, 'requested')",
        params![resolved_project, thread, from, to, checkout, ceiling],
    )
    .map_err(err)?;
    read_tx(conn, conn.last_insert_rowid())
}

/// Avanza la máquina de estados del handoff validando cada transición y la parada del origen (AU-02).
pub fn advance_handoff(
    conn: &Connection,
    id: i64,
    next_state: &str,
    origin_stopped: Option<bool>,
    checkpoint_json: Option<&str>,
) -> CmdResult<HandoffTx> {
    let cur = read_tx(conn, id)?;
    if cur.state == "resumed" || cur.state == "aborted" {
        return Err("el handoff ya está en estado terminal".into());
    }
    let allowed = matches!(
        (cur.state.as_str(), next_state),
        ("requested", "stopping_origin" | "aborted")
            | ("stopping_origin", "checkpoint_ready" | "aborted")
            | ("checkpoint_ready", "target_ready" | "aborted")
            | ("target_ready", "transferring" | "aborted")
            | ("transferring", "resumed" | "aborted")
    );
    if !allowed {
        return Err(format!("transición de handoff no permitida: {} -> {next_state}", cur.state));
    }
    if next_state != "aborted" && crate::automation::is_global_paused(conn)? {
        return Err("automation_global_paused: kill-switch activo; relevo detenido".into());
    }
    // `origin_stopped` es monótono (una vez true no puede revertirse a false) y un checkpoint
    // ya guardado nunca puede borrarse con una cadena vacía.
    let stopped = cur.origin_stopped || origin_stopped.unwrap_or(false);
    let incoming_cp = checkpoint_json.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    if incoming_cp.as_deref().is_some_and(|cp| serde_json::from_str::<serde::de::IgnoredAny>(cp).is_err()) {
        return Err("handoff_checkpoint_invalid: el checkpoint debe ser JSON válido".into());
    }
    let checkpoint = incoming_cp.or(cur.checkpoint_json);
    if matches!(next_state, "checkpoint_ready" | "target_ready" | "transferring" | "resumed") {
        if !stopped {
            return Err("handoff_origin_not_stopped: confirma que el origen dejó de escribir antes del checkpoint".into());
        }
        if checkpoint.as_deref().map(str::trim).unwrap_or("").is_empty() {
            return Err("handoff_checkpoint_required: se requiere checkpoint durable".into());
        }
    }
    conn.execute(
        "UPDATE handoff_transactions
         SET state = ?2, origin_stopped = ?3, checkpoint_json = ?4, updated_at = unixepoch()
         WHERE id = ?1",
        params![id, next_state, i64::from(stopped), checkpoint],
    )
    .map_err(err)?;
    read_tx(conn, id)
}

#[tauri::command]
pub fn handoff_tx_request(app: AppHandle, mut input: StartHandoffInput) -> CmdResult<HandoffTx> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    // También respeta reducciones vigentes en este proceso, además de las persistidas.
    for mode in std::iter::once(state.permissions.get_project(&project))
        .chain(source_sessions(&conn, &project, input.logical_thread.trim())?.into_iter().map(|id| state.permissions.get(id))) {
        input.ceilings.push(if mode == crate::autoapprove::Mode::ReadOnly { "read_only".into() } else { mode.as_str().into() });
    }
    request_handoff(&conn, &project, input)
}

#[tauri::command]
pub fn handoff_tx_advance(
    app: AppHandle,
    id: i64,
    next_state: String,
    origin_stopped: Option<bool>,
    checkpoint_json: Option<String>,
) -> CmdResult<HandoffTx> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    advance_handoff(&conn, id, &next_state, origin_stopped, checkpoint_json.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handoff_enforces_strictest_ceiling_origin_stop_and_ordered_state_machine() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        crate::db::create_session(&conn, "/repo/a", "claude", "thread-42", &["origen"]).unwrap();
        let tx = request_handoff(
            &conn,
            "/repo/a",
            StartHandoffInput {
                project: "/repo/a".into(),
                logical_thread: "thread-42".into(),
                from_provider: "claude".into(),
                to_provider: "codex".into(),
                checkout: "/repo/a".into(),
                ceilings: vec!["full".into(), "ask".into(), "auto".into()],
            },
        )
        .unwrap();
        assert_eq!(tx.permission_ceiling, "ask");
        assert_eq!(tx.state, "requested");

        // No puede saltar directamente a target_ready.
        assert!(advance_handoff(&conn, tx.id, "target_ready", Some(true), None).is_err());

        let tx = advance_handoff(&conn, tx.id, "stopping_origin", None, None).unwrap();
        assert_eq!(tx.state, "stopping_origin");

        // Sin origin_stopped=true rechaza checkpoint_ready.
        let err = advance_handoff(&conn, tx.id, "checkpoint_ready", Some(false), Some(r#"{"sha":"abc"}"#)).unwrap_err();
        assert!(err.starts_with("handoff_origin_not_stopped:"), "{err}");

        let tx = advance_handoff(&conn, tx.id, "checkpoint_ready", Some(true), Some(r#"{"sha":"abc"}"#)).unwrap();
        let tx = advance_handoff(&conn, tx.id, "target_ready", None, None).unwrap();
        let tx = advance_handoff(&conn, tx.id, "transferring", None, None).unwrap();
        let tx = advance_handoff(&conn, tx.id, "resumed", None, None).unwrap();
        assert_eq!(tx.state, "resumed");
        assert!(tx.origin_stopped);
        assert!(advance_handoff(&conn, tx.id, "aborted", None, None).is_err());
    }

    fn full_request(thread: &str) -> StartHandoffInput {
        StartHandoffInput {
            project: "/repo/a".into(), logical_thread: thread.into(), from_provider: "claude".into(),
            to_provider: "codex".into(), checkout: "/repo/a".into(), ceilings: vec!["full".into()],
        }
    }

    #[test]
    fn handoff_reads_real_session_parent_and_project_permission_tables() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let parent = crate::db::create_session(&conn, "/repo/a", "claude", "parent", &["padre"]).unwrap();
        let child = crate::db::create_session(&conn, "/repo/a", "claude", "child", &["hija"]).unwrap();
        conn.execute("UPDATE sessions SET parent_session=?1 WHERE id=?2", params![parent.id, child.id]).unwrap();
        conn.execute("INSERT INTO session_permission_modes VALUES(?1,'readonly'),(?2,'full')", params![parent.id, child.id]).unwrap();
        // Ninguna tabla ficticia: esta llamada debe rebajar el full del cliente.
        let tx = request_handoff(&conn, "/repo/a", full_request(&format!("c{}", child.id))).unwrap();
        assert_eq!(tx.permission_ceiling, "read_only");
        assert_eq!(persisted_ceiling(&conn, "/repo/a", &format!("session:{}", child.id)).unwrap(), "read_only");
        assert_eq!(persisted_ceiling(&conn, "/repo/a", "child").unwrap(), "read_only");

        conn.execute("UPDATE session_permission_modes SET mode='full' WHERE session_id=?1", [parent.id]).unwrap();
        let foreign = crate::db::create_session(&conn, "/repo/b", "claude", "foreign", &["ajena"]).unwrap();
        conn.execute("INSERT INTO session_permission_modes VALUES(?1,'readonly')", [foreign.id]).unwrap();
        assert_eq!(persisted_ceiling(&conn, "/repo/a", "child").unwrap(), "full", "no mezcla permisos de otros proyectos");
        conn.execute("INSERT INTO project_manager_claude(project,session_id,active) VALUES('/repo/a',?1,1)", [parent.id]).unwrap();
        conn.execute("UPDATE session_permission_modes SET mode='ask' WHERE session_id=?1", [parent.id]).unwrap();
        assert_eq!(persisted_ceiling(&conn, "/repo/a", "child").unwrap(), "ask");
        assert_eq!(persisted_ceiling(&conn, "/repo/a", "pm-p1").unwrap(), "ask");
        assert_eq!(persisted_ceiling(&conn, "/repo/a", &format!("c{}", foreign.id)).unwrap(), "read_only");
        assert_eq!(persisted_ceiling(&conn, "/repo/a", "desconocido").unwrap(), "read_only");
    }

    #[test]
    fn handoff_does_not_ignore_permission_read_errors_or_invalid_modes() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let origin = crate::db::create_session(&conn, "/repo/a", "claude", "source", &["origen"]).unwrap();
        conn.execute("INSERT INTO session_permission_modes VALUES(?1,'invalid')", [origin.id]).unwrap();
        assert!(request_handoff(&conn, "/repo/a", full_request("source")).unwrap_err().contains("modo de permiso no válido"));
        conn.execute_batch("ALTER TABLE session_permission_modes RENAME TO saved_modes").unwrap();
        assert!(request_handoff(&conn, "/repo/a", full_request("source")).unwrap_err().contains("session_permission_modes"));
        let count: i64 = conn.query_row("SELECT count(*) FROM handoff_transactions", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 0);
    }
}

#[cfg(test)]
#[path = "../tests/tareas_handoff_home/handoff_tx.rs"]
mod tareas_handoff_home_tests;
