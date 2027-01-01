use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

use crate::{db, err, runs, workspace::project_path, AppState, CmdResult};

const CONTEXT_MARKER: &str = "\n\n[Filigranas IDE: historial del proveedor anterior]\n";

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS chat_history (
             scope TEXT PRIMARY KEY, items TEXT NOT NULL, context_run INTEGER REFERENCES task_runs(id)
         );
         CREATE TABLE IF NOT EXISTS project_manager_claude (
             project TEXT PRIMARY KEY, session_id INTEGER NOT NULL UNIQUE REFERENCES sessions(id), active INTEGER NOT NULL
         );
         -- El nombre visible cambió de «Project manager» a «Orquestador» (#402).
         UPDATE sessions SET name='Orquestador'
          WHERE name='Project manager' AND id IN (SELECT session_id FROM project_manager_claude);",
    )
}

fn scope(project: &str, session: Option<i64>) -> String {
    session.map(runs::session_scope).unwrap_or_else(|| format!("pm:{project}"))
}

pub fn pm_id(conn: &Connection, project: &str) -> rusqlite::Result<Option<i64>> {
    conn.query_row("SELECT session_id FROM project_manager_claude WHERE project=?1 AND active=1", [project], |r| r.get(0)).optional()
}

pub fn is_project_pm(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM project_manager_claude WHERE session_id=?1)", [id], |r| r.get(0))
}

fn kind_key(project: &str, session: Option<i64>) -> String {
    format!("chat.kind:{}", scope(project, session))
}

pub fn manager(conn: &Connection, project: &str, session: Option<i64>) -> rusqlite::Result<bool> {
    Ok(db::get_setting(conn, &kind_key(project, session))?
        .map(|kind| kind == "pm").unwrap_or(match session {
            Some(id) => db::session(conn, id)?.is_some_and(|s| s.skill_role == crate::skills::Role::Pm),
            None => true,
        }))
}

pub fn is_pm(conn: &Connection, id: i64) -> rusqlite::Result<bool> {
    let s = db::session(conn, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    manager(conn, &s.project, if is_project_pm(conn, id)? { None } else { Some(id) })
}

fn pm_session(conn: &Connection, project: &str) -> CmdResult<Option<db::Session>> {
    pm_id(conn, project).map_err(err)?.map(|id| db::session(conn, id).map_err(err)).transpose().map(Option::flatten)
}

fn archived(conn: &Connection, scope: &str) -> CmdResult<Vec<Value>> {
    let data: Option<String> = conn.query_row("SELECT items FROM chat_history WHERE scope=?1", [scope], |r| r.get(0)).optional().map_err(err)?;
    data.map(|data| serde_json::from_str(&data).map_err(err)).transpose().map(Option::unwrap_or_default)
}

fn text_parts(content: &Value) -> String {
    if let Some(text) = content.as_str() {
        return text.to_owned();
    }
    content.as_array().into_iter().flatten()
        .filter(|part| part["type"] == "text")
        .filter_map(|part| part["text"].as_str())
        .collect::<Vec<_>>().join("\n")
}

fn message(user: bool, text: &str, engine: &str) -> Option<Value> {
    let text = text.split_once(crate::skills::MARKER).filter(|_| user).map(|(text, _)| text).unwrap_or(text);
    let text = text.split_once(CONTEXT_MARKER).filter(|_| user).map(|(text, _)| text).unwrap_or(text);
    if text.trim().is_empty() {
        return None;
    }
    let id = uuid::Uuid::new_v4().to_string();
    Some(if user {
        json!({"id":id,"type":"userMessage","content":[{"type":"text","text":text}]})
    } else {
        let by = if engine == "codex" { "Codex" } else { "Claude Code" };
        json!({"id":id,"type":"agentMessage","text":text,"by":by})
    })
}

pub(crate) fn codex_messages(thread: &Value) -> Vec<Value> {
    thread.pointer("/thread/turns").and_then(Value::as_array).into_iter().flatten()
        .flat_map(|turn| turn["items"].as_array().into_iter().flatten())
        .filter_map(|item| match item["type"].as_str() {
            Some("userMessage") => message(true, &text_parts(&item["content"]), "codex"),
            Some("agentMessage") => message(false, item["text"].as_str()?, "codex"),
            _ => None,
        }).collect()
}

/// Conserva la conversación al renovar las herramientas del coordinador.
/// El marcador evita duplicarla si falla el arranque del nuevo hilo.
pub fn archive_tool_upgrade(conn: &mut Connection, project: &str, thread: &str, history: &Value) -> CmdResult<()> {
    let tx = conn.transaction().map_err(err)?;
    let marker = format!("tools-history:{thread}");
    if db::get_setting(&tx, &marker).map_err(err)?.is_some() { return Ok(()); }
    let scope = scope(project, None);
    let mut items = archived(&tx, &scope)?;
    items.extend(codex_messages(history));
    tx.execute("INSERT INTO chat_history(scope,items) VALUES(?1,?2)
                ON CONFLICT(scope) DO UPDATE SET items=excluded.items,context_run=NULL",
        params![scope,serde_json::to_string(&items).map_err(err)?]).map_err(err)?;
    db::set_setting(&tx, &marker, "archived").map_err(err)?;
    tx.commit().map_err(err)
}

/// F39 (decisión aceptada): el proveedor ya no conoce el hilo del PM. Antes de
/// sustituirlo se archivan sus rondas a partir de los registros locales (prompt y
/// resultado de cada turno) y se deja un aviso visible de que la conversación con el
/// proveedor empieza de nuevo. Idempotente por hilo. Devuelve las rondas archivadas.
pub fn archive_lost_thread(conn: &mut Connection, project: &str, thread: &str) -> CmdResult<usize> {
    let tx = conn.transaction().map_err(err)?;
    let marker = format!("lost-thread:{thread}");
    if db::get_setting(&tx, &marker).map_err(err)?.is_some() { return Ok(0); }
    let rounds: Vec<(Option<String>, Option<String>)> = {
        let mut stmt = tx.prepare("SELECT prompt, result FROM task_runs WHERE scope=?1 AND turn IS NOT NULL ORDER BY id").map_err(err)?;
        let rows = stmt.query_map([thread], |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)?
    };
    let scope = scope(project, None);
    let mut items = archived(&tx, &scope)?;
    for (prompt, result) in &rounds {
        items.extend(prompt.as_deref().and_then(|p| message(true, p, "codex")));
        items.extend(result.as_deref().and_then(|r| message(false, r, "codex")));
    }
    items.push(json!({"id": uuid::Uuid::new_v4().to_string(), "type": "agentMessage", "by": "Filigranas",
        "text": format!("Codex ya no conserva el hilo anterior de este Orquestador, así que la conversación con el proveedor empieza de nuevo. Arriba quedan sus {} rondas archivadas (tus mensajes y sus respuestas; sin razonamiento ni salidas de herramientas) y se le pasan como contexto al hilo nuevo.", rounds.len())}));
    tx.execute("INSERT INTO chat_history(scope,items) VALUES(?1,?2)
                ON CONFLICT(scope) DO UPDATE SET items=excluded.items,context_run=NULL",
        params![scope,serde_json::to_string(&items).map_err(err)?]).map_err(err)?;
    db::set_setting(&tx, &marker, "archived").map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(rounds.len())
}

fn claude_messages(entries: Vec<Value>) -> Vec<Value> {
    entries.into_iter().filter_map(|entry| {
        let user = entry["type"] == "user";
        message(user, &text_parts(&entry["message"]["content"]), "claude")
    }).collect()
}

/// Envía contexto reciente hasta que el proveedor complete un turno.
pub fn with_context(conn: &Connection, project: &str, session: Option<i64>, run: i64, text: String) -> CmdResult<String> {
    let scope = scope(project, session);
    let pending: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM chat_history h LEFT JOIN task_runs r ON r.id=h.context_run
         WHERE h.scope=?1 AND (r.outcome IS NULL OR r.outcome!='completed'))", [&scope], |r| r.get(0),
    ).map_err(err)?;
    if !pending {
        return Ok(text);
    }
    conn.execute("UPDATE chat_history SET context_run=?2 WHERE scope=?1", params![scope, run]).map_err(err)?;
    let items = archived(conn, &scope)?;
    if items.is_empty() {
        return Ok(text);
    }
    let mut remaining = 18_000;
    let mut recent = Vec::new();
    for item in items.iter().rev().take(24) {
        let user = item["type"] == "userMessage";
        let role = if user { "Usuario" } else { item["by"].as_str().unwrap_or("Asistente") };
        let body = if user { text_parts(&item["content"]) } else { item["text"].as_str().unwrap_or_default().to_owned() };
        let excerpt: String = body.chars().take(remaining.min(4_000)).collect();
        remaining -= excerpt.chars().count();
        recent.push(format!("{role}: {excerpt}"));
        if remaining == 0 {
            break;
        }
    }
    recent.reverse();
    Ok(format!("{text}{CONTEXT_MARKER}Contexto histórico. Atiende el mensaje actual y comprueba el estado de los archivos antes de continuar.\n\n{}", recent.join("\n\n")))
}

#[tauri::command]
pub fn chat_pm(state: State<AppState>, project: String) -> CmdResult<Option<db::Session>> {
    let conn = state.db.lock().map_err(err)?;
    let project = project_path(&conn, &project)?;
    pm_session(&conn, &project)
}

#[tauri::command]
pub fn chat_history(state: State<AppState>, project: String, session: Option<i64>) -> CmdResult<Vec<Value>> {
    let conn = state.db.lock().map_err(err)?;
    let project = project_path(&conn, &project)?;
    if let Some(id) = session {
        validate_session(&conn, &project, id)?;
    }
    archived(&conn, &scope(&project, session))
}

fn validate_session(conn: &Connection, project: &str, id: i64) -> CmdResult<db::Session> {
    db::session(conn, id).map_err(err)?.filter(|s| s.project == project)
        .ok_or_else(|| "la sesión no pertenece al proyecto".into())
}

#[tauri::command]
pub async fn chat_switch(app: AppHandle, project: String, session: Option<i64>, engine: String) -> CmdResult<Option<db::Session>> {
    if engine == "agy" && session.is_none() { return Err("Antigravity está disponible como ejecutor; el Orquestador requiere herramientas de coordinación y restricciones verificadas".into()); }
    if !matches!(engine.as_str(), "codex" | "claude") {
        return Err("proveedor desconocido".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.chat_gate.lock().map_err(err)?;
        let (project, current, thread) = {
            let conn = state.db.lock().map_err(err)?;
            let project = project_path(&conn, &project)?;
            let current = match session {
                Some(id) if !is_pm(&conn, id).map_err(err)? => Some(validate_session(&conn, &project, id)?),
                Some(_) => return Err("selecciona el proveedor del Orquestador desde su pestaña".into()),
                None => pm_session(&conn, &project)?,
            };
            let old = current.as_ref().map(|s| s.engine.as_str()).unwrap_or("codex");
            if old == engine {
                return Ok(current);
            }
            if !matches!(old, "codex" | "claude") {
                return Err("esta sesión usa relevo de tarea para cambiar de proveedor".into());
            }
            let thread = match &current {
                Some(s) if s.engine == "codex" => Some(s.provider_session.clone()).filter(|id| !id.is_empty()),
                Some(_) => None,
                None => db::coordinator(&conn, &project).map_err(err)?.0,
            };
            let busy = match (session, &current, &thread) {
                (Some(id), _, _) => runs::session_active(&conn, id).map_err(err)?,
                (None, Some(pm), _) => runs::active(&conn, &runs::session_scope(pm.id))?.is_some(),
                (None, None, Some(thread)) => runs::active(&conn, thread)?.is_some(),
                _ => false,
            };
            if busy {
                return Err("espera a que termine el turno o interrúmpelo para cambiar de proveedor".into());
            }
            (project, current, thread)
        };

        let outgoing = if let Some(thread) = thread {
            codex_messages(&state.codex.read_history(&app, &thread)?)
        } else if let Some(s) = &current {
            claude_messages(crate::claude::read_history(&s.provider_session)?)
        } else {
            Vec::new()
        };

        let mut conn = state.db.lock().map_err(err)?;
        let tx = conn.transaction().map_err(err)?;
        let next = save_switch(&tx, &project, session, &engine, outgoing)?;
        tx.commit().map_err(err)?;
        drop(conn);
        if let Some(s) = current.filter(|s| s.engine == "claude") {
            state.claude.forget(s.id);
        }
        if session.is_some() {
            crate::tasks::changed(&app);
        }
        Ok(next)
    }).await.map_err(err)?
}

fn save_switch(tx: &rusqlite::Transaction<'_>, project: &str, session: Option<i64>, engine: &str, outgoing: Vec<Value>) -> CmdResult<Option<db::Session>> {
    let key = scope(project, session);
    let mut items = archived(tx, &key)?;
    items.extend(outgoing);
    tx.execute(
        "INSERT INTO chat_history(scope,items) VALUES(?1,?2)
         ON CONFLICT(scope) DO UPDATE SET items=excluded.items,context_run=NULL",
        params![key, serde_json::to_string(&items).map_err(err)?],
    ).map_err(err)?;
    let provider = if engine == "claude" { uuid::Uuid::new_v4().to_string() } else { String::new() };
    let next = if let Some(id) = session {
        // Conserva la sesión, su worktree, sus tareas y las opciones de cada proveedor.
        tx.execute(
            "UPDATE sessions SET engine=?2, provider_session=?3, paused=NULL,
             other_options=options, options=other_options, other_effort=effort, effort=other_effort WHERE id=?1",
            params![id, engine, provider],
        ).map_err(err)?;
        db::session(tx, id).map_err(err)?
    } else if engine == "claude" {
        db::set_coordinator_thread(tx, project, None, 0).map_err(err)?;
        let existing: Option<i64> = tx.query_row(
            "SELECT session_id FROM project_manager_claude WHERE project=?1",
            [project], |row| row.get(0),
        ).optional().map_err(err)?;
        let id = if let Some(id) = existing {
            tx.execute("UPDATE sessions SET provider_session=?2,paused=NULL WHERE id=?1", params![id, provider]).map_err(err)?;
            tx.execute("UPDATE project_manager_claude SET active=1 WHERE project=?1", [project]).map_err(err)?;
            id
        } else {
            tx.execute(
                "INSERT INTO sessions(project,engine,name,provider_session) VALUES(?1,'claude','Orquestador',?2)",
                params![project, provider],
            ).map_err(err)?;
            let id = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO project_manager_claude(project,session_id,active) VALUES(?1,?2,1)",
                params![project, id],
            ).map_err(err)?;
            id
        };
        db::session(tx, id).map_err(err)?
    } else {
        tx.execute("UPDATE project_manager_claude SET active=0 WHERE project=?1", [project]).map_err(err)?;
        None
    };
    Ok(next)
}

fn save_kind(conn: &Connection, project: &str, session: Option<i64>, kind: &str, outgoing: Vec<Value>) -> CmdResult<()> {
    if !matches!(kind, "pm" | "direct") { return Err("tipo de chat desconocido".into()); }
    if let Some(id) = session { validate_session(conn, project, id)?; }
    let key = scope(project, session);
    let mut items = archived(conn, &key)?;
    items.extend(outgoing);
    conn.execute("INSERT INTO chat_history(scope,items) VALUES(?1,?2)
        ON CONFLICT(scope) DO UPDATE SET items=excluded.items,context_run=NULL",
        params![key, serde_json::to_string(&items).map_err(err)?]).map_err(err)?;
    db::set_setting(conn, &kind_key(project, session), kind).map_err(err)?;
    // Tools belong to the provider thread/process. Start a fresh one with the
    // same visible chat and archived conversation when its kind changes.
    if let Some(id) = session.or(pm_id(conn, project).map_err(err)?) {
        let s = validate_session(conn, project, id)?;
        let provider = if s.engine == "claude" { uuid::Uuid::new_v4().to_string() } else { String::new() };
        db::set_provider_session(conn, id, &provider).map_err(err)?;
    } else {
        db::set_coordinator_thread(conn, project, None, crate::delegate::TOOLS_VERSION).map_err(err)?;
    }
    Ok(())
}

fn cancel_pending_kind_change(conn: &Connection, project: &str, session: Option<i64>, provider_session: Option<i64>) -> CmdResult<()> {
    conn.execute("UPDATE task_runs SET outcome='interrupted',ended_ms=?3
        WHERE project=?1 AND ended_ms IS NULL AND outcome IN ('queued','preparing')
        AND (scope=?2 OR (?4 IS NOT NULL AND session_id=?4))",
        params![project, scope(project, session), runs::now(), provider_session]).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn chat_set_kind(app: AppHandle, project: String, session: Option<i64>, kind: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.chat_gate.lock().map_err(err)?;
        let (project, current, thread) = {
            let conn = state.db.lock().map_err(err)?;
            let project = project_path(&conn, &project)?;
            if !matches!(kind.as_str(), "pm" | "direct") { return Err("tipo de chat desconocido".into()); }
            let current = match session {
                Some(id) => Some(validate_session(&conn, &project, id)?),
                None => pm_session(&conn, &project)?,
            };
            if manager(&conn, &project, session).map_err(err)? == (kind == "pm") { return Ok(()); }
            let thread = current.as_ref().map(|s| s.provider_session.clone())
                .or(db::coordinator(&conn, &project).map_err(err)?.0).filter(|id| !id.is_empty());
            (project, current, thread)
        };
        // A queued/preparing turn has no provider turn to interrupt. Retain its
        // literal prompt in the run log and cancel its dispatch before changing tools.
        {
            let conn = state.db.lock().map_err(err)?;
            cancel_pending_kind_change(&conn, &project, session, current.as_ref().map(|s| s.id))?;
        }
        let active = || -> CmdResult<bool> {
            let conn = state.db.lock().map_err(err)?;
            Ok(if let Some(s) = &current {
                runs::session_active(&conn, s.id).map_err(err)? || runs::active(&conn, &runs::session_scope(s.id))?.is_some()
                    || (s.engine == "codex" && runs::active(&conn, &s.provider_session)?.is_some())
            }
                else if let Some(thread) = &thread { runs::active(&conn, thread)?.is_some() }
                else { false })
        };
        if active()? {
            if let Some(s) = current.as_ref().filter(|s| s.engine == "claude") { state.claude.interrupt(s.id)?; }
            else if let Some(s) = current.as_ref().filter(|s| s.engine != "codex") { state.acp.interrupt_bounded(&app, s.id)?; }
            else if let Some(thread) = &thread { crate::codex::interrupt(&app, thread)?; }
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
            while active()? {
                if std::time::Instant::now() >= deadline { return Err("el turno sigue deteniéndose; vuelve a elegir el tipo cuando termine".into()); }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
        if let Some(s) = current.as_ref().filter(|s| !matches!(s.engine.as_str(), "claude" | "codex")) { state.acp.close(s.id)?; }
        let outgoing = if let Some(s) = current.as_ref().filter(|s| !matches!(s.engine.as_str(), "claude" | "codex")) {
            crate::acp::chat_messages(&*state.db.lock().map_err(err)?, s.id)?
        } else if current.as_ref().is_some_and(|s| s.engine == "claude") {
            claude_messages(crate::claude::read_history(thread.as_deref().unwrap_or_default())?)
        } else if let Some(thread) = &thread { codex_messages(&state.codex.read_history(&app, thread)?) }
        else { Vec::new() };
        let mut conn = state.db.lock().map_err(err)?;
        let tx = conn.transaction().map_err(err)?;
        if let Some(s) = current.as_ref().filter(|s| !matches!(s.engine.as_str(), "claude" | "codex")) {
            tx.execute("UPDATE sessions SET engine='claude',other_options=options,options='{}',other_effort=effort,effort=NULL WHERE id=?1", [s.id]).map_err(err)?;
        }
        save_kind(&tx, &project, session, &kind, outgoing)?;
        tx.commit().map_err(err)?;
        drop(conn);
        if let Some(s) = current {
            state.claude.forget(s.id);
        }
        crate::tasks::changed(&app);
        Ok(())
    }).await.map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switching_a_queued_chat_only_interrupts_its_own_pending_input() {
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let s = db::create_session(&conn, "/repo", "codex", "thread", &["Chat"]).unwrap();
        let first = runs::prepare(&conn, "/repo", &runs::session_scope(s.id), "codex", Some(s.id), None, "Keep my prompt", false).unwrap();
        let second = runs::prepare(&conn, "/repo", "pm:/repo", "codex", None, None, "Other PM", true).unwrap();
        let third = runs::prepare(&conn, "/repo", "another-pm", "codex", None, None, "Unrelated coordinator", true).unwrap();
        cancel_pending_kind_change(&conn, "/repo", Some(s.id), Some(s.id)).unwrap();
        assert!(!runs::session_active(&conn, s.id).unwrap());
        assert_eq!(runs::active(&conn, "pm:/repo").unwrap(), Some(second));
        let prompt: String = conn.query_row("SELECT prompt FROM task_runs WHERE id=?1", [first], |r| r.get(0)).unwrap();
        assert_eq!(prompt, "Keep my prompt");
        cancel_pending_kind_change(&conn, "/repo", None, None).unwrap();
        assert!(runs::active(&conn, "pm:/repo").unwrap().is_none());
        assert_eq!(runs::active(&conn, "another-pm").unwrap(), Some(third));
    }

    #[test]
    fn any_session_can_change_kind_without_losing_identity_or_work() {
        let file = std::env::temp_dir().join(format!("chat-kind-{}.sqlite", uuid::Uuid::new_v4()));
        let mut conn = db::open(&file).unwrap();
        let s = db::create_session(&conn, "/repo", "codex", "old-thread", &["Implementar"]).unwrap();
        let other = db::create_session(&conn, "/repo", "claude", "other", &["Otra"]).unwrap();
        db::set_session_worktree(&conn, s.id, "/worktree", "feature", "main", "sha").unwrap();
        crate::skills::assign_session(&conn, s.id, crate::skills::Role::Designer).unwrap();
        db::set_session_option(&conn, s.id, "model", "chosen-model").unwrap();
        let s = db::session(&conn, s.id).unwrap().unwrap();
        let history = vec![message(true, "Conserva este objetivo", "codex").unwrap(), message(false, "De acuerdo", "codex").unwrap()];
        let tx = conn.transaction().unwrap();
        save_kind(&tx, "/repo", Some(s.id), "pm", history.clone()).unwrap();
        tx.commit().unwrap();
        assert!(is_pm(&conn, s.id).unwrap());
        assert_eq!(crate::skills::session_role(&conn, s.id).unwrap(), crate::skills::Role::Pm);
        assert!(!is_pm(&conn, other.id).unwrap());
        assert!(manager(&conn, "/repo", None).unwrap(), "another PM does not replace the project conversation");
        let changed = db::session(&conn, s.id).unwrap().unwrap();
        assert_eq!(changed.worktree, s.worktree);
        assert_eq!(changed.branch, s.branch);
        assert_eq!(changed.name, s.name);
        assert_eq!(changed.skill_role, s.skill_role);
        assert!(changed.provider_session.is_empty(), "new tools need a new provider thread");
        assert_eq!(db::session_options(&conn, s.id).unwrap()["model"], "chosen-model");
        drop(conn);
        let mut conn = db::open(&file).unwrap();
        assert!(is_pm(&conn, s.id).unwrap(), "kind survives reopening");
        assert_eq!(archived(&conn, &scope("/repo", Some(s.id))).unwrap(), history);
        let tx = conn.transaction().unwrap();
        save_kind(&tx, "/repo", Some(s.id), "direct", Vec::new()).unwrap();
        tx.commit().unwrap();
        assert!(!is_pm(&conn, s.id).unwrap());
        assert_eq!(crate::skills::session_role(&conn, s.id).unwrap(), crate::skills::Role::Designer);
        assert_eq!(archived(&conn, &scope("/repo", Some(s.id))).unwrap(), history);
        drop(conn);
        let _ = std::fs::remove_file(file);
    }

    #[test]
    fn project_chat_can_be_direct_with_either_provider_and_switch_back() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        db::set_coordinator_thread(&conn, "/repo", Some("old-codex"), crate::delegate::TOOLS_VERSION).unwrap();
        let tx = conn.transaction().unwrap();
        save_kind(&tx, "/repo", None, "direct", vec![message(true, "Objetivo", "codex").unwrap()]).unwrap();
        tx.commit().unwrap();
        assert!(!manager(&conn, "/repo", None).unwrap());
        assert!(db::coordinator(&conn, "/repo").unwrap().0.is_none());
        let tx = conn.transaction().unwrap();
        let claude = save_switch(&tx, "/repo", None, "claude", Vec::new()).unwrap().unwrap();
        tx.commit().unwrap();
        assert!(!is_pm(&conn, claude.id).unwrap());
        assert!(is_project_pm(&conn, claude.id).unwrap());
        let tx = conn.transaction().unwrap();
        save_kind(&tx, "/repo", None, "pm", Vec::new()).unwrap();
        tx.commit().unwrap();
        assert!(is_pm(&conn, claude.id).unwrap());
        assert_eq!(pm_id(&conn, "/repo").unwrap(), Some(claude.id));
        assert_eq!(archived(&conn, &scope("/repo", None)).unwrap().len(), 1);
    }

    #[test]
    fn kind_changes_validate_project_and_kind_before_writing() {
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let s = db::create_session(&conn, "/repo", "codex", "thread", &["Chat"]).unwrap();
        assert!(save_kind(&conn, "/other", Some(s.id), "pm", Vec::new()).is_err());
        assert!(save_kind(&conn, "/repo", Some(s.id), "unknown", Vec::new()).is_err());
        assert!(!is_pm(&conn, s.id).unwrap());
        assert_eq!(db::session(&conn, s.id).unwrap().unwrap().provider_session, "thread");
    }

    #[test]
    fn tool_upgrade_preserves_pm_messages_once_and_restores_context() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let history = json!({"thread":{"turns":[{"items":[
            {"type":"userMessage","content":[{"type":"text","text":"Conserva mi objetivo"}]},
            {"type":"agentMessage","text":"Seguiremos en la rama compartida"},
            {"type":"reasoning","text":"no archivar razonamiento"}
        ]}]}});
        archive_tool_upgrade(&mut conn, "/repo", "old-thread", &history).unwrap();
        archive_tool_upgrade(&mut conn, "/repo", "old-thread", &history).unwrap();
        let items = archived(&conn, &scope("/repo", None)).unwrap();
        assert_eq!(items.len(), 2);
        assert!(archived(&conn, &scope("/other", None)).unwrap().is_empty());
        let tx = conn.transaction().unwrap();
        let run = runs::begin(&tx, "/repo", "new-thread", "codex", None, None).unwrap();
        let input = with_context(&tx, "/repo", None, run, "Continúa".into()).unwrap();
        assert!(input.contains("Conserva mi objetivo"));
        assert!(input.contains("Seguiremos en la rama compartida"));
        assert!(!input.contains("no archivar razonamiento"));
        tx.commit().unwrap();
    }

    #[test]
    fn switch_keeps_the_session_and_reuses_its_model_preference() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let original = db::create_session(&conn, "/repo", "codex", "thread", &["sesión 1"]).unwrap();
        let id = original.id;
        db::set_session_worktree(&conn, id, "/worktree", "ide/sesion", "main", "sha").unwrap();
        db::set_session_option(&conn, id, "model", "gpt").unwrap();

        let tx = conn.transaction().unwrap();
        let user = message(true, "Conserva este dato", "codex").unwrap();
        let changed = save_switch(&tx, "/repo", Some(id), "claude", vec![user.clone()]).unwrap().unwrap();
        assert_eq!((changed.id, changed.name.as_str(), changed.cwd()), (id, original.name.as_str(), "/worktree"));
        assert_ne!(changed.provider_session, "thread");
        assert!(db::session_options(&tx, id).unwrap().is_empty());

        let run = runs::begin(&tx, "/repo", "claude", "claude", Some(id), None).unwrap();
        let input = with_context(&tx, "/repo", Some(id), run, "Continúa".into()).unwrap();
        assert!(input.starts_with("Continúa"));
        assert!(input.contains("Conserva este dato"));
        assert_eq!(message(true, &input, "claude").unwrap()["content"][0]["text"], "Continúa");
        tx.commit().unwrap();

        runs::finish(&conn, run, "completed").unwrap();
        let tx = conn.transaction().unwrap();
        let run = runs::begin(&tx, "/repo", "claude", "claude", Some(id), None).unwrap();
        assert_eq!(with_context(&tx, "/repo", Some(id), run, "Siguiente".into()).unwrap(), "Siguiente");
        tx.commit().unwrap();
        runs::finish(&conn, run, "completed").unwrap();

        let tx = conn.transaction().unwrap();
        let restored = save_switch(&tx, "/repo", Some(id), "codex", Vec::new()).unwrap().unwrap();
        assert_eq!((restored.engine.as_str(), restored.branch.as_deref()), ("codex", Some("ide/sesion")));
        assert_eq!(db::session_options(&tx, id).unwrap()["model"], "gpt");
        assert_eq!(archived(&tx, &scope("/repo", Some(id))).unwrap(), vec![user]);
    }

    #[test]
    fn saved_project_manager_sessions_are_shown_as_orquestador() {
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let pm = db::create_session(&conn, "/repo", "claude", "hilo", &["Project manager"]).unwrap().id;
        let propia = db::create_session(&conn, "/repo", "claude", "otra", &["Project manager"]).unwrap().id;
        conn.execute("INSERT INTO project_manager_claude(project,session_id,active) VALUES('/repo',?1,1)", [pm]).unwrap();
        for _ in 0..2 { migrate(&conn).unwrap(); }
        let s = db::session(&conn, pm).unwrap().unwrap();
        assert_eq!((s.name.as_str(), s.provider_session.as_str()), ("Orquestador", "hilo"));
        assert!(is_pm(&conn, pm).unwrap());
        assert_ne!(db::session(&conn, propia).unwrap().unwrap().name, "Orquestador", "solo cambia la conversación del Orquestador");
    }

    #[test]
    fn project_manager_choice_and_history_survive_reopening() {
        let dir = std::env::temp_dir().join(format!("filigranas-chat-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("db");
        let mut conn = db::open(&path).unwrap();
        assert!(pm_id(&conn, "/repo").unwrap().is_none());
        db::set_coordinator_thread(&conn, "/repo", Some("pm-codex"), 1).unwrap();
        let tx = conn.transaction().unwrap();
        let reply = message(false, "Plan acordado", "codex").unwrap();
        let pm = save_switch(&tx, "/repo", None, "claude", vec![reply.clone()]).unwrap().unwrap();
        assert!(db::sessions(&tx, "/repo").unwrap().is_empty());
        tx.commit().unwrap();
        drop(conn);

        let mut conn = db::open(&path).unwrap();
        assert_eq!(pm_id(&conn, "/repo").unwrap(), Some(pm.id));
        assert!(pm_id(&conn, "/otro").unwrap().is_none());
        assert_eq!(pm.cwd(), "/repo");
        let tx = conn.transaction().unwrap();
        assert!(save_switch(&tx, "/repo", None, "codex", Vec::new()).unwrap().is_none());
        assert!(pm_id(&tx, "/repo").unwrap().is_none());
        assert!(db::coordinator(&tx, "/repo").unwrap().0.is_none());
        assert_eq!(archived(&tx, &scope("/repo", None)).unwrap(), vec![reply]);
        tx.commit().unwrap();
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn f39_a_lost_pm_thread_is_archived_with_a_visible_notice_before_replacing_it() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO task_runs(scope,project,provider,started_ms,ended_ms,outcome,retry,turn,prompt,result,coordinator)
            VALUES('old','/repo','codex',1,2,'completed',0,'t1','Primera petición','Primera respuesta',1),
                  ('old','/repo','codex',3,4,'completed',0,'t2','Segunda petición','Segunda respuesta',1),
                  ('otro','/repo','codex',5,6,'completed',0,'t3','Ajena','Ajena',1);").unwrap();
        assert_eq!(archive_lost_thread(&mut conn, "/repo", "old").unwrap(), 2);
        assert_eq!(archive_lost_thread(&mut conn, "/repo", "old").unwrap(), 0, "no se duplica");
        let items = archived(&conn, "pm:/repo").unwrap();
        let texts: Vec<String> = items.iter().map(|i| i["text"].as_str().map(str::to_owned)
            .unwrap_or_else(|| i["content"][0]["text"].as_str().unwrap_or_default().to_owned())).collect();
        assert_eq!(&texts[..4], ["Primera petición", "Primera respuesta", "Segunda petición", "Segunda respuesta"]);
        assert!(texts[4].contains("empieza de nuevo") && texts[4].contains("2 rondas"), "{}", texts[4]);
        assert_eq!(items.len(), 5, "las rondas de otro hilo no se mezclan");
    }
}

/// CA-04 / CA-08: frontera de proyecto del chat.
#[cfg(test)]
#[path = "../tests/remote_ci_delivery_auto/chat.rs"]
mod remote_ci_delivery_auto;
