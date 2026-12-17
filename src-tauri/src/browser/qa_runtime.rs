//! Isolated Chromium broker. No privileged bridge is exposed to tested pages.
use crate::{automation, err, qa_policy, AppState, CmdResult};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct QaRuntimes(pub Mutex<HashMap<String, Arc<Runtime>>>);

pub struct Runtime {
    child: Mutex<Child>,
    wire: Mutex<(ChildStdin, std::sync::mpsc::Receiver<Value>)>,
    stopped: AtomicBool,
    session_id: i64,
    generation: i64,
    project: String,
    actor: String,
    sha: String,
    action_id: i64,
    evidence_dir: PathBuf,
}

impl Runtime {
    fn stop(&self) {
        // El vigilante y el cierre explícito deben esperar a la misma limpieza.
        let mut child = self
            .child
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if self.stopped.swap(true, Ordering::SeqCst) {
            return;
        }
        if !matches!(child.try_wait(), Ok(Some(_))) {
            // Kill the entire owned process tree on Windows, including Chromium.
            #[cfg(windows)]
            let _ = crate::cli::command("taskkill")
                .args(["/F", "/T", "/PID", &child.id().to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            #[cfg(unix)]
            let _ = crate::cli::command("/bin/kill")
                .args(["-TERM", "--", &format!("-{}", child.id())])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            let _ = child.kill();
            let _ = child.wait();
        }
        // Chromium puede tardar en liberar sus archivos después de taskkill.
        let profile = self.evidence_dir.join("profile");
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while let Err(error) = std::fs::remove_dir_all(&profile) {
            if error.kind() == std::io::ErrorKind::NotFound
                || !cfg!(windows)
                || std::time::Instant::now() >= deadline
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    fn exchange(&self, value: &Value) -> CmdResult<Value> {
        if self.stopped.load(Ordering::SeqCst) {
            return Err("qa_runtime_stopped".into());
        }
        let mut wire = self.wire.lock().map_err(err)?;
        serde_json::to_writer(&mut wire.0, value).map_err(err)?;
        wire.0.write_all(b"\n").map_err(err)?;
        wire.0.flush().map_err(err)?;
        wire.1
            .recv_timeout(Duration::from_secs(15))
            .map_err(|_| "qa_timeout_uncertain: reconcile before retry".into())
    }
}

fn record_stopped(
    conn: &rusqlite::Connection,
    run_id: &str,
    action_id: i64,
    reason: &str,
) -> CmdResult<()> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    let changed = tx
        .execute(
            "UPDATE qa_runs SET status='stopped' WHERE id=?1 AND status='running'",
            [run_id],
        )
        .map_err(err)?;
    if changed == 1 && automation::read_action(&tx, action_id)?.status == "running" {
        automation::reconcile_action(&tx, action_id, "uncertain", Some(reason))?;
    }
    tx.commit().map_err(err)
}

fn verify_revision(rt: &Runtime) -> CmdResult<()> {
    let head = crate::cli::command("git")
        .args(["-C", &rt.project, "rev-parse", "HEAD"])
        .output()
        .map_err(err)?;
    let dirty = crate::cli::command("git")
        .args(["-C", &rt.project, "status", "--porcelain"])
        .output()
        .map_err(err)?;
    if !head.status.success()
        || !dirty.status.success()
        || !dirty.stdout.is_empty()
        || String::from_utf8_lossy(&head.stdout).trim() != rt.sha
    {
        return Err("qa_revision_changed: start a new run for the new revision".into());
    }
    Ok(())
}

fn node_command(node: &str, script: &Path, mode: &str) -> Command {
    let mut command = crate::cli::command(node);
    // Node 26 puede fallar al resolver de nuevo una ruta extendida de Windows.
    // El módulo de entrada lo escribe Filigranas y solo importa módulos internos de Node.
    #[cfg(windows)]
    command.arg("--preserve-symlinks-main");
    command.arg(script).arg(mode);
    command
}

fn probe_dependencies() -> CmdResult<()> {
    probe_dependencies_using("node")
}

fn probe_dependencies_using(node: &str) -> CmdResult<()> {
    let script =
        std::env::temp_dir().join(format!("filigranas-qa-probe-{}.mjs", uuid::Uuid::new_v4()));
    std::fs::write(&script, include_str!("runtime.mjs")).map_err(err)?;
    let result = (|| {
        let mut child = node_command(node, &script, "--probe")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("qa_node_unavailable: {e}"))?;
        let start = std::time::Instant::now();
        loop {
            if child.try_wait().map_err(err)?.is_some() {
                break;
            }
            if start.elapsed() > Duration::from_secs(3) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("qa_node_probe_timeout".into());
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut output = String::new();
        child
            .stdout
            .take()
            .ok_or("qa_probe_pipe_missing")?
            .take(8192)
            .read_to_string(&mut output)
            .map_err(err)?;
        let v: Value =
            serde_json::from_str(&output).map_err(|_| "qa_node_probe_invalid_response")?;
        if v["status"] != "available" {
            return Err(v["error"]
                .as_str()
                .unwrap_or("qa_browser_unavailable")
                .to_string());
        }
        Ok(())
    })();
    let _ = std::fs::remove_file(script);
    result
}

/// H1 / B-05: escribe la evidencia en disco sin retener `state.db` y solo
/// después la registra con el cerrojo. Si el disco falla no queda registro.
fn persist_evidence(
    db: &std::sync::Mutex<rusqlite::Connection>,
    file: &std::path::Path,
    bytes: &[u8],
    write: impl FnOnce(&std::path::Path, &[u8]) -> std::io::Result<()>,
    record: impl FnOnce(&rusqlite::Connection) -> CmdResult<()>,
) -> CmdResult<()> {
    write(file, bytes).map_err(err)?;
    let conn = db.lock().map_err(err)?;
    record(&conn)
}

fn prune_expired(app: &AppHandle, root: &std::path::Path) -> CmdResult<()> {
    std::fs::create_dir_all(root).map_err(err)?;
    let canonical = root.canonicalize().map_err(err)?;
    let expired = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let mut query=conn.prepare("SELECT id FROM qa_runs WHERE status NOT IN ('running','pruned') AND (created_at<unixepoch()-604800 OR id IN (SELECT id FROM qa_runs WHERE status!='pruned' ORDER BY created_at DESC,id DESC LIMIT -1 OFFSET 5))").map_err(err)?;
        let ids = query
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(err)?;
        ids
    };
    for id in expired {
        if uuid::Uuid::parse_str(&id).is_err() {
            continue;
        }
        let target = canonical.join(&id);
        if target.exists() {
            let resolved = target.canonicalize().map_err(err)?;
            if resolved != target || resolved.parent() != Some(canonical.as_path()) {
                return Err("qa_retention_path_rejected".into());
            }
            std::fs::remove_dir_all(&resolved).map_err(err)?;
        }
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        conn.execute("UPDATE qa_runs SET status='pruned' WHERE id=?1", [id])
            .map_err(err)?;
    }
    Ok(())
}

pub fn recover(conn: &rusqlite::Connection) -> CmdResult<()> {
    let mut query = conn
        .prepare("SELECT action_id FROM qa_runs WHERE status='running'")
        .map_err(err)?;
    let ids = query
        .query_map([], |r| r.get::<_, i64>(0))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    for id in ids {
        let _ = automation::reconcile_action(
            conn,
            id,
            "uncertain",
            Some("QA host restarted; no automatic replay"),
        );
    }
    conn.execute(
        "UPDATE qa_runs SET status='stopped' WHERE status='running'",
        [],
    )
    .map_err(err)?;
    Ok(())
}
impl Drop for Runtime {
    fn drop(&mut self) {
        self.stop();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeCapabilities {
    engine: &'static str,
    protocol: &'static str,
    native_webview_automation: bool,
    supported_targets: Vec<&'static str>,
    limitations: Vec<&'static str>,
}

#[tauri::command]
pub fn browser_qa_capabilities() -> RuntimeCapabilities {
    RuntimeCapabilities { engine: "installed-chromium", protocol: "private-pipe-json-v1",
        native_webview_automation: false, supported_targets: vec!["http://127.0.0.1:<authorized-port>","https://<granted-public-host>:443 (read-only)"],
        limitations: vec!["Node and Chromium/Edge must already be installed", "WKWebView and WebView2 native automation/capture are not certified",
            "Websockets, uploads, downloads and cross-origin frames are blocked or unsupported",
            "Browser frames are disk PNG artifacts; embedding and visual grants await Contraluz VI",
            "Visual assertions require an independently reviewed baseline; capture alone is not a pass"] }
}

fn active(conn: &rusqlite::Connection, rt: &Runtime) -> CmdResult<()> {
    if automation::is_global_paused(conn)? {
        return Err("automation_global_paused".into());
    }
    let s = qa_policy::read_session(conn, rt.session_id)?;
    if s.lease_holder != "agent" || s.status != "running" || s.lease_generation != rt.generation {
        return Err("qa_lease_revoked".into());
    }
    qa_policy::runtime_origins(conn, &s)?;
    qa_policy::authorize_runtime_actor(conn, &s, &rt.actor)?;
    qa_policy::authorize_agent_action(
        conn,
        &qa_policy::QaActionCheck {
            session_id: s.id,
            url: s.allowlist[0].clone(),
            mutating: false,
            mutating_authorized: false,
            actor_id: Some(rt.actor.clone()),
            action_kind: None,
            target_selector: None,
            params_json: None,
            approval_token: None,
            touches_auth_or_captcha: false,
        },
    )?;
    let blocked: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM automation_actions a JOIN automation_roots r ON r.root_id=a.root_id
         WHERE a.id=?1 AND (r.status!='active' OR a.status!='running')) OR EXISTS(
         SELECT 1 FROM automation_revocations WHERE (scope_kind='provider' AND scope_value='browser_qa')
         OR (scope_kind='target' AND scope_value=?2))", params![rt.action_id, format!("qa:{}", rt.session_id)], |r| r.get(0)).map_err(err)?;
    if blocked {
        return Err("qa_automation_revoked".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_qa_start(
    app: AppHandle,
    session_id: i64,
    actor_id: String,
    incident_key: String,
) -> CmdResult<Value> {
    if actor_id.trim().is_empty() || actor_id.len() > 128 {
        return Err("qa_actor_required".into());
    }
    let session = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let session = qa_policy::read_session(&conn, session_id)?;
        qa_policy::runtime_origins(&conn, &session)?;
        qa_policy::authorize_runtime_actor(&conn, &session, &actor_id)?;
        session
    };
    let preflight_origin = session.allowlist[0].clone();
    let preflight_project = session.project.clone();
    let (https_target, sha) = tauri::async_runtime::spawn_blocking(move || -> CmdResult<_> {
        probe_dependencies()?;
        let target_url = tauri::Url::parse(&preflight_origin).map_err(err)?;
        let https_target = if target_url.scheme() == "https" {
            let addresses = crate::integrations::http::pinned_addresses(
                target_url.as_str(),
                &crate::integrations::http::Policy::public(&[]),
            )
            .map_err(err)?;
            let ip = addresses
                .iter()
                .find(|a| a.is_ipv4())
                .or_else(|| addresses.first())
                .ok_or("qa_https_dns_empty")?
                .ip();
            Some(json!({"origin":preflight_origin,"ip":ip.to_string()}))
        } else {
            None
        };
        let output = crate::cli::command("git")
            .args(["-C", &preflight_project, "rev-parse", "HEAD"])
            .output()
            .map_err(err)?;
        if !output.status.success() {
            return Err("qa_revision_unavailable".into());
        }
        let sha = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let dirty = crate::cli::command("git")
            .args(["-C", &preflight_project, "status", "--porcelain"])
            .output()
            .map_err(err)?;
        if !dirty.status.success() || !dirty.stdout.is_empty() {
            return Err("qa_dirty_revision: commit the tested tree before acceptance QA".into());
        }
        Ok((https_target, sha))
    })
    .await
    .map_err(err)??;
    let run_id = uuid::Uuid::new_v4().to_string();
    let root = app.path().app_data_dir().map_err(err)?.join("qa-evidence");
    prune_expired(&app, &root)?;
    let dir = root.join(&run_id);
    let script = dir.join("broker.mjs");
    let action_id = {
        let state = app.state::<AppState>();
        let mut conn = state.db.lock().map_err(err)?;
        let retained: i64 = conn
            .query_row(
                "SELECT count(*) FROM qa_runs WHERE status!='pruned'",
                [],
                |r| r.get(0),
            )
            .map_err(err)?;
        if retained >= 6 {
            return Err(
                "qa_storage_budget: six retained runs; evidence expires after seven days".into(),
            );
        }
        qa_policy::authorize_agent_action(
            &conn,
            &qa_policy::QaActionCheck {
                session_id,
                url: session.allowlist[0].clone(),
                mutating: false,
                mutating_authorized: false,
                actor_id: Some(actor_id.clone()),
                action_kind: None,
                target_selector: None,
                params_json: None,
                approval_token: None,
                touches_auth_or_captcha: false,
            },
        )?;
        let attempts:i64=conn.query_row("SELECT count(*) FROM automation_actions a JOIN automation_roots r ON a.root_id=r.root_id
            WHERE r.project=?1 AND r.incident_key=?2 AND a.provider='browser_qa'",params![session.project,incident_key],|r|r.get(0)).map_err(err)?;
        if attempts >= 2 {
            return Err("qa_attempt_limit: maximum two verification runs per incident".into());
        }
        let host_id=crate::db::host_id(&conn).map_err(err)?;
        let reservation = automation::reserve_action(
            &mut conn,
            automation::ReserveRequest {
                project: session.project.clone(),
                incident_key,
                objective: Some(session.workspace_id.clone()),
                policy: Some("qa-verification".into()),
                kind: "repair".into(),
                provider: "browser_qa".into(),
                target_key: format!("qa:{session_id}"),
                head_sha: Some(sha.clone()),
                intent_json: json!({"runId":run_id,"purpose":"bounded correction verification",
                    "actor":actor_id,"workspaceId":session.workspace_id,"pageId":session.page_key,
                    "hostId":host_id,"headSha":sha,"origins":session.allowlist,
                    "planVersion":1,"profile":"ephemeral-chromium","target":https_target})
                    .to_string(),
            },
            &session.project,
        )?;
        automation::reconcile_action(&conn, reservation.id, "running", None)?;
        conn.execute("INSERT INTO qa_runs(id,session_id,actor,head_sha,action_id,evidence_dir) VALUES(?1,?2,?3,?4,?5,?6)",
            params![run_id,session_id,actor_id,sha,reservation.id,dir.to_string_lossy()]).map_err(err)?;
        reservation.id
    };
    if let Err(e) = std::fs::create_dir_all(&dir)
        .and_then(|_| std::fs::write(&script, include_str!("runtime.mjs")))
    {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        automation::reconcile_action(
            &conn,
            action_id,
            "failed",
            Some("QA storage unavailable before browser launch"),
        )?;
        return Err(err(e));
    }
    let mut command = node_command("node", &script, "--broker");
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = match command.spawn() {
        Ok(c) => c,
        Err(e) => {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            automation::reconcile_action(&conn, action_id, "failed", Some("node unavailable"))?;
            return Err(err(e));
        }
    };
    let stdin = child.stdin.take().ok_or("qa_pipe_missing")?;
    let stdout = child.stdout.take().ok_or("qa_pipe_missing")?;
    let (tx, rx) = std::sync::mpsc::sync_channel(2);
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = String::new();
            if reader
                .by_ref()
                .take(1024 * 1024)
                .read_line(&mut line)
                .unwrap_or(0)
                == 0
                || !line.ends_with('\n')
            {
                break;
            }
            let Ok(value) = serde_json::from_str(&line) else {
                break;
            };
            if tx.send(value).is_err() {
                break;
            }
        }
    });
    let rt = Arc::new(Runtime {
        child: Mutex::new(child),
        wire: Mutex::new((stdin, rx)),
        stopped: AtomicBool::new(false),
        session_id,
        generation: session.lease_generation,
        project: session.project,
        actor: actor_id,
        sha: sha.clone(),
        action_id,
        evidence_dir: dir,
    });
    let glove = include_str!("../../../src/qaCursor.ts")
        .split("export const QA_GLOVE_SVG = `")
        .nth(1)
        .and_then(|s| s.split('`').next())
        .unwrap_or("")
        .replace("${QA_CURSOR_SIZE_PX}", "56");
    let rt_open = rt.clone();
    let origins = session.allowlist;
    let ready = tauri::async_runtime::spawn_blocking(move || {
        rt_open.exchange(&json!({"kind":"open","config":{
        "origins":origins,"httpsTarget":https_target,"glove":glove,"gloveSize":56,"gloveHotspot":{"x":12,"y":4},
        "evidenceDir":rt_open.evidence_dir,"profileDir":rt_open.evidence_dir.join("profile"),"headless":false }}))
    })
    .await
    .map_err(err)?;
    let ready = match ready {
        Ok(v) => v,
        Err(e) => {
            rt.stop();
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            automation::reconcile_action(
                &conn,
                action_id,
                "uncertain",
                Some("broker launch acknowledgement unavailable"),
            )?;
            return Err(e);
        }
    };
    if ready["status"] != "ready" {
        rt.stop();
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        automation::reconcile_action(&conn, action_id, "failed", Some("broker launch failed"))?;
        return Err("qa_broker_launch_failed".into());
    }
    app.state::<QaRuntimes>()
        .0
        .lock()
        .map_err(err)?
        .insert(run_id.clone(), rt.clone());
    let watcher_app = app.clone();
    let watched = rt.clone();
    let watched_id = run_id.clone();
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        while !watched.stopped.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(150));
            if watched.stopped.load(Ordering::SeqCst) {
                break;
            }
            let state = watcher_app.state::<AppState>();
            let valid = state
                .db
                .lock()
                .map_err(err)
                .and_then(|conn| active(&conn, &watched));
            let exited = watched
                .child
                .lock()
                .map(|mut c| !matches!(c.try_wait(), Ok(None)))
                .unwrap_or(true);
            if valid.is_err() || exited || started.elapsed() > Duration::from_secs(300) {
                watched.stop();
                if let Ok(conn) = state.db.lock() {
                    let _ = record_stopped(
                        &conn,
                        &watched_id,
                        watched.action_id,
                        "lease, cancellation or global policy revoked",
                    );
                }
                break;
            }
        }
        if let Ok(mut runs) = watcher_app.state::<QaRuntimes>().0.lock() {
            runs.remove(&watched_id);
        }
    });
    Ok(json!({"runId":run_id,"headSha":sha,"sequence":0,"capabilities":browser_qa_capabilities()}))
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum QaCommand {
    Navigate {
        url: String,
    },
    Click {
        selector: String,
    },
    Fill {
        selector: String,
        value: String,
    },
    Select {
        selector: String,
        value: String,
    },
    Scroll {
        x: f64,
        y: f64,
    },
    Inspect {
        selector: String,
    },
    AssertText {
        selector: String,
        expected: String,
    },
    Key {
        key: String,
    },
    Back,
    Forward,
    WaitText {
        selector: String,
        expected: String,
    },
    Drag {
        selector: String,
        to: String,
    },
    AssertVisual {
        #[serde(rename = "expectedSha256")]
        expected_sha256: String,
    },
    Dom,
    Logs,
    Capture {
        #[serde(default, rename = "includeCursor")]
        include_cursor: bool,
    },
}

#[tauri::command]
pub async fn browser_qa_command(
    app: AppHandle,
    run_id: String,
    actor_id: String,
    sequence: i64,
    action: QaCommand,
    approval_token: Option<String>,
) -> CmdResult<Value> {
    let rt = app
        .state::<QaRuntimes>()
        .0
        .lock()
        .map_err(err)?
        .get(&run_id)
        .cloned()
        .ok_or("qa_run_not_found")?;
    if actor_id != rt.actor {
        return Err("qa_actor_mismatch".into());
    }
    let revision = rt.clone();
    tauri::async_runtime::spawn_blocking(move || verify_revision(&revision))
        .await
        .map_err(err)??;
    let payload = serde_json::to_value(&action).map_err(err)?;
    if payload.to_string().len() > 32768 || !(1..=200).contains(&sequence) {
        return Err("qa_budget_exhausted".into());
    }
    if let QaCommand::Scroll { x, y } = &action {
        if !x.is_finite() || !y.is_finite() {
            return Err("qa_invalid_coordinates".into());
        }
    }
    let mutating = matches!(
        action,
        QaCommand::Click { .. }
            | QaCommand::Fill { .. }
            | QaCommand::Select { .. }
            | QaCommand::Key { .. }
            | QaCommand::Drag { .. }
    );
    if mutating {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let s = qa_policy::read_session(&conn, rt.session_id)?;
        if s.allowlist[0].starts_with("https:") {
            return Err("qa_public_https_read_only".into());
        }
    }
    let assertion = matches!(
        action,
        QaCommand::AssertText { .. } | QaCommand::AssertVisual { .. } | QaCommand::WaitText { .. }
    );
    {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        active(&conn, &rt)?;
        let session = qa_policy::read_session(&conn, rt.session_id)?;
        let target = payload["url"].as_str().unwrap_or(&session.allowlist[0]);
        qa_policy::authorize_agent_action(
            &conn,
            &qa_policy::QaActionCheck {
                session_id: rt.session_id,
                url: target.into(),
                mutating,
                mutating_authorized: false,
                actor_id: Some(actor_id),
                action_kind: payload["kind"].as_str().map(str::to_string),
                target_selector: Some(payload["selector"].as_str().unwrap_or("document").into()),
                params_json: Some(payload.to_string()),
                approval_token,
                touches_auth_or_captcha: false,
            },
        )?;
        let updated = conn
            .execute(
                "UPDATE qa_runs SET sequence=?2 WHERE id=?1 AND sequence=?2-1 AND status='running'",
                params![run_id, sequence],
            )
            .map_err(err)?;
        if updated != 1 {
            return Err("qa_sequence_denied".into());
        }
    }
    {
        let state = app.state::<AppState>();
        let file = rt.evidence_dir.join(format!("{sequence:04}.json"));
        let pending = serde_json::to_vec(&json!({"runId":run_id,"headSha":rt.sha,"sequence":sequence,"status":"pending","kind":payload["kind"]})).map_err(err)?;
        persist_evidence(&state.db, &file, &pending, |p, b| std::fs::write(p, b), |conn| {
            conn.execute(
                "INSERT INTO qa_evidence(run_id,sequence,status,path) VALUES(?1,?2,'pending',?3)",
                params![run_id, sequence, file.to_string_lossy()],
            )
            .map(|_| ())
            .map_err(err)
        })?;
    }
    let worker = rt.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        worker.exchange(&json!({"sequence":sequence,"action":payload}))
    })
    .await
    .map_err(err)?;
    let result = match result {
        Ok(v) => v,
        Err(e) => {
            rt.stop();
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            automation::reconcile_action(
                &conn,
                rt.action_id,
                "uncertain",
                Some("broker acknowledgement unavailable"),
            )?;
            return Err(e);
        }
    };
    let state = app.state::<AppState>();
    active(&*state.db.lock().map_err(err)?, &rt)?;
    let status = if result["status"] == "observed" {
        if assertion {
            "passed"
        } else {
            "observed"
        }
    } else {
        "failed"
    };
    // Persist only bounded observations and file references, never images or input values.
    let evidence = json!({"runId":run_id,"headSha":rt.sha,"sequence":sequence,"result":result});
    if evidence.to_string().len() > 65536 {
        return Err("qa_observation_too_large".into());
    }
    let file = rt.evidence_dir.join(format!("{sequence:04}.json"));
    let observed = serde_json::to_vec_pretty(&evidence).map_err(err)?;
    persist_evidence(&state.db, &file, &observed, |p, b| std::fs::write(p, b), |conn| {
        conn.execute(
            "UPDATE qa_evidence SET status=?3 WHERE run_id=?1 AND sequence=?2",
            params![run_id, sequence, status],
        )
        .map(|_| ())
        .map_err(err)
    })?;
    if mutating && result["status"] != "observed" {
        let conn = state.db.lock().map_err(err)?;
        automation::reconcile_action(
            &conn,
            rt.action_id,
            "uncertain",
            Some("mutating command failed; do not replay without reconciliation"),
        )?;
        drop(conn);
        rt.stop();
    }
    Ok(evidence)
}

#[tauri::command]
pub async fn browser_qa_stop(app: AppHandle, run_id: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || stop_run(app, run_id))
        .await
        .map_err(err)?
}

fn stop_run(app: AppHandle, run_id: String) -> CmdResult<()> {
    let rt = app
        .state::<QaRuntimes>()
        .0
        .lock()
        .map_err(err)?
        .remove(&run_id)
        .ok_or("qa_run_not_found")?;
    rt.stop();
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    record_stopped(
        &conn,
        &run_id,
        rt.action_id,
        "stopped; evidence requires review before reconciliation",
    )
}

/// A run can pass only with at least one real assertion and no failed step.
#[tauri::command]
pub async fn browser_qa_finish(
    app: AppHandle,
    run_id: String,
    actor_id: String,
) -> CmdResult<Value> {
    tauri::async_runtime::spawn_blocking(move || finish_run(app, run_id, actor_id))
        .await
        .map_err(err)?
}

fn finish_run(app: AppHandle, run_id: String, actor_id: String) -> CmdResult<Value> {
    let rt = app
        .state::<QaRuntimes>()
        .0
        .lock()
        .map_err(err)?
        .get(&run_id)
        .cloned()
        .ok_or("qa_run_not_found")?;
    if rt.actor != actor_id {
        return Err("qa_actor_mismatch".into());
    }
    verify_revision(&rt)?;
    let state = app.state::<AppState>();
    let (passed, failed) = {
        let conn = state.db.lock().map_err(err)?;
        active(&conn, &rt)?;
        conn.query_row("SELECT count(CASE WHEN status='passed' THEN 1 END), count(CASE WHEN status IN ('failed','pending') THEN 1 END) FROM qa_evidence WHERE run_id=?1",[&run_id],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,i64>(1)?))).map_err(err)?
    };
    if passed == 0 {
        return Err("qa_no_assertions: captures and clicks cannot pass QA".into());
    }
    // Close via stdin so Chromium and its temporary profile are cleaned up normally.
    let _ = rt.exchange(&json!({"kind":"stop"}));
    rt.stop();
    let outcome = if failed == 0 { "succeeded" } else { "failed" };
    let conn = state.db.lock().map_err(err)?;
    conn.execute(
        "UPDATE qa_runs SET status=?2 WHERE id=?1",
        params![run_id, outcome],
    )
    .map_err(err)?;
    automation::reconcile_action(
        &conn,
        rt.action_id,
        outcome,
        Some("assertions and disk evidence recorded"),
    )?;
    app.state::<QaRuntimes>()
        .0
        .lock()
        .map_err(err)?
        .remove(&run_id);
    Ok(
        json!({"runId":run_id,"headSha":rt.sha,"status":outcome,"assertionsPassed":passed,"failures":failed}),
    )
}

pub fn shutdown(app: &AppHandle) {
    if let Some(runs) = app.try_state::<QaRuntimes>() {
        if let Ok(mut runs) = runs.0.lock() {
            for (_, rt) in runs.drain() {
                rt.stop();
            }
        }
    }
}

pub struct BrowserQaCapability;
pub static CAPABILITY: BrowserQaCapability = BrowserQaCapability;

impl crate::integrations::ExternalCapability for BrowserQaCapability {
    fn id(&self) -> &'static str {
        "browser_qa"
    }
    fn health_check(&self, ctx: &crate::integrations::Context) -> crate::integrations::Health {
        use crate::integrations::{Health, HealthState};
        if let Err(detail) = probe_dependencies() {
            return Health {
                state: HealthState::Unavailable,
                detail,
            };
        }
        let Some(app) = ctx.app else {
            return Health {
                state: HealthState::NotConfigured,
                detail: "QA requires an explicit isolated run".into(),
            };
        };
        let Some(runs) = app.try_state::<QaRuntimes>() else {
            return Health {
                state: HealthState::NotConfigured,
                detail: "QA runtime not initialized".into(),
            };
        };
        let rt = runs
            .0
            .lock()
            .ok()
            .and_then(|runs| runs.values().next().cloned());
        let Some(rt) = rt else {
            return Health {
                state: HealthState::NotConfigured,
                detail: "No isolated QA run is active".into(),
            };
        };
        match rt.exchange(&json!({"kind":"health"})) {
            Ok(v) if v["status"] == "ready" => Health {
                state: HealthState::Ready,
                detail: "Chromium answered over the private process pipe".into(),
            },
            _ => Health {
                state: HealthState::Unavailable,
                detail: "QA broker did not confirm a live browser".into(),
            },
        }
    }
    fn capabilities(&self) -> &'static [crate::integrations::Operation] {
        use crate::integrations::{Effect, Operation};
        &[Operation {
            id: "browser_qa.run",
            effect: Effect::Read,
            needs_approval: false,
        }]
    }
    fn revoke_and_stop(
        &self,
        ctx: &crate::integrations::Context,
        reason: &str,
    ) -> CmdResult<crate::integrations::StopReport> {
        let stopped=ctx.db(|conn|{
            automation::revoke_scope(conn,"provider","browser_qa",reason)?;
            let count=conn.execute("UPDATE qa_sessions SET status='stopped',lease_holder='none',lease_generation=lease_generation+1 WHERE status!='stopped'",[]).map_err(err)?;
            conn.execute("UPDATE qa_mutation_approvals SET expires_at=0 WHERE consumed_at IS NULL",[]).map_err(err)?;
            Ok(count)
        })?;
        if let Some(app) = ctx.app {
            shutdown(app);
        }
        let uncertain=ctx.db(|conn|{
            let mut query=conn.prepare("SELECT id FROM automation_actions WHERE provider='browser_qa' AND status='running'").map_err(err)?;
            let ids=query.query_map([],|r|r.get::<_,i64>(0)).map_err(err)?.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
            for id in &ids {automation::reconcile_action(conn,*id,"uncertain",Some("QA revoked; inspect evidence before replay"))?;}
            Ok(ids.len())
        })?;
        Ok(crate::integrations::StopReport { stopped, uncertain })
    }
    // The common scheduler observes an explicitly started UI run. It cannot turn
    // manual browsing into automation or silently launch a test profile.
    fn execute(
        &self,
        ctx: &crate::integrations::Context,
        call: &crate::integrations::Invocation,
    ) -> crate::integrations::Outcome {
        use crate::integrations::Outcome;
        if call.operation != "browser_qa.run" {
            return Outcome::Failed("qa_operation_unsupported".into());
        }
        if let Err(e) = ctx.db(|conn| call.check_reservation(conn)) {
            return Outcome::Failed(e);
        }
        self.reconcile(ctx, call)
    }
    fn reconcile(
        &self,
        ctx: &crate::integrations::Context,
        call: &crate::integrations::Invocation,
    ) -> crate::integrations::Outcome {
        use crate::integrations::Outcome;
        let Some(run_id) = call.input["runId"].as_str() else {
            return Outcome::Failed("qa_explicit_run_required: start via browser_qa_start".into());
        };
        let row=ctx.db(|conn|conn.query_row("SELECT CASE WHEN r.status='pruned' THEN r.status WHEN a.status!='running' THEN a.status ELSE r.status END,r.head_sha FROM qa_runs r JOIN qa_sessions s ON s.id=r.session_id JOIN automation_actions a ON a.id=r.action_id WHERE r.id=?1 AND s.project=?2",
            params![run_id,call.project],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(err));
        match row {
            Ok((status, sha)) if Some(sha.as_str()) == call.head_sha => {
                let evidence = json!({"runId":run_id,"headSha":sha,"status":status});
                match status.as_str() {
                    "succeeded" => Outcome::Succeeded(evidence),
                    "failed" => Outcome::Failed("QA assertions failed".into()),
                    "running" => Outcome::Running(evidence),
                    _ => {
                        Outcome::Uncertain("QA stopped or lost its lease; inspect evidence".into())
                    }
                }
            }
            _ => Outcome::Uncertain("QA revision or run could not be reconciled".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::integrations::ExternalCapability;

    #[test]
    fn missing_node_is_an_explicit_unavailable_dependency() {
        let e = probe_dependencies_using("filigranas-node-not-installed-test").unwrap_err();
        assert!(e.starts_with("qa_node_unavailable:"), "{e}");
    }

    #[test]
    fn revocation_invalidates_public_grants_and_leases_without_enabling_jev() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let session = qa_policy::open_session(
            &conn,
            "/repo",
            "ws",
            "page",
            &["https://example.com".into()],
        )
        .unwrap();
        qa_policy::grant_public_origin(&conn, session.id, "actor").unwrap();
        let db = Mutex::new(conn);
        let ctx = crate::integrations::Context::new(&db, None);
        assert_eq!(CAPABILITY.id(), "browser_qa");
        assert_eq!(CAPABILITY.jev_gate(), None);
        assert_eq!(CAPABILITY.revoke_and_stop(&ctx, "test").unwrap().stopped, 1);
        assert_eq!(
            CAPABILITY.revoke_and_stop(&ctx, "again").unwrap().stopped,
            0
        );
        let conn = db.lock().unwrap();
        let stopped = qa_policy::read_session(&conn, session.id).unwrap();
        assert_eq!(stopped.status, "stopped");
        assert!(qa_policy::runtime_origins(&conn, &stopped).is_err());
    }

    #[test]
    fn execute_checks_reservation_without_creating_another_action() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let db = Mutex::new(conn);
        let ctx = crate::integrations::Context::new(&db, None);
        let input = json!({"runId": "00000000-0000-0000-0000-000000000000"});
        let call = crate::integrations::Invocation {
            action_id: 999,
            operation: "browser_qa.run",
            project: "/repo",
            encargo_id: 1,
            target: "qa:1",
            head_sha: Some("deadbeef"),
            idempotency_key: "idem-1",
            input: &input,
        };
        match CAPABILITY.execute(&ctx, &call) {
            crate::integrations::Outcome::Failed(msg) => {
                assert!(msg.contains("integration_reservation_invalid"), "{msg}");
            }
            other => panic!("expected Failed on missing reservation, got {other:?}"),
        }
        let actions: i64 = db
            .lock()
            .unwrap()
            .query_row("SELECT count(*) FROM automation_actions", [], |r| r.get(0))
            .unwrap();
        assert_eq!(actions, 0);
    }

    #[test]
    #[ignore = "requires installed Node/Chromium and real public HTTPS connectivity"]
    fn real_public_https_browser() {
        probe_dependencies().unwrap();
        let origin = "https://example.com";
        let addresses = crate::integrations::http::pinned_addresses(
            origin,
            &crate::integrations::http::Policy::public(&[]),
        )
        .unwrap();
        let ip = addresses
            .iter()
            .find(|a| a.is_ipv4())
            .unwrap_or(&addresses[0])
            .ip();
        let root = std::env::var_os("FILIGRANAS_QA_EVIDENCE_DIR").map(PathBuf::from).map(|p|p.join("public"))
            .unwrap_or_else(||std::env::temp_dir().join(format!("filigranas-qa-public-{}", uuid::Uuid::new_v4())));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("runtime.mjs"), include_str!("runtime.mjs")).unwrap();
        std::fs::write(root.join("smoke.mjs"), include_str!("public_smoke.mjs")).unwrap();
        let sha = crate::cli::command("git")
            .args(["rev-parse", "HEAD"])
            .output()
            .unwrap();
        let config = json!({"origins":[origin],"httpsTarget":{"origin":origin,"ip":ip.to_string()},"headless":true,
            "evidenceDir":root,"headSha":String::from_utf8_lossy(&sha.stdout).trim()});
        let output = crate::cli::command("node")
            .arg(root.join("smoke.mjs"))
            .arg(config.to_string())
            .output()
            .unwrap();
        println!("{}", String::from_utf8_lossy(&output.stdout));
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

/// H1 / B-05 / RF-14: evidencia QA escrita sin retener `state.db`.
#[cfg(test)]
#[path = "../../tests/github_pr_browser_pty_h1/qa_evidence_h1.rs"]
mod qa_evidence_h1;
