//! Isolated Chromium broker. No privileged bridge is exposed to tested pages.
use crate::{automation, err, qa_policy, AppState, CmdResult};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, ChildStdin, Stdio},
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
        if self.stopped.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Ok(mut child) = self.child.lock() {
            if matches!(child.try_wait(), Ok(Some(_))) {
                let _ = std::fs::remove_dir_all(self.evidence_dir.join("profile"));
                return;
            }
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
        // Generated path owned by this run, never a caller-provided directory.
        let _ = std::fs::remove_dir_all(self.evidence_dir.join("profile"));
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
        native_webview_automation: false, supported_targets: vec!["http://127.0.0.1:<authorized-port>"],
        limitations: vec!["Node and Chromium/Edge must already be installed", "WKWebView and WebView2 native automation/capture are not certified",
            "HTTPS, public staging, websockets, uploads, downloads and cross-origin frames are blocked or unsupported",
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
         SELECT 1 FROM automation_revocations WHERE (scope_kind='provider' AND scope_value='browser-qa')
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
        session
    };
    // Fail closed to numeric loopback: no DNS resolution or rebinding is possible.
    if session.allowlist.is_empty()
        || session.allowlist.iter().any(|o| {
            tauri::Url::parse(o)
                .map(|u| {
                    u.scheme() != "http" || u.host_str() != Some("127.0.0.1") || u.port().is_none()
                })
                .unwrap_or(true)
        })
    {
        return Err(
            "qa_runtime_target_unsupported: authorize explicit numeric loopback HTTP ports".into(),
        );
    }
    let output = crate::cli::command("git")
        .args(["-C", &session.project, "rev-parse", "HEAD"])
        .output()
        .map_err(err)?;
    if !output.status.success() {
        return Err("qa_revision_unavailable".into());
    }
    let sha = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let dirty = crate::cli::command("git")
        .args(["-C", &session.project, "status", "--porcelain"])
        .output()
        .map_err(err)?;
    if !dirty.status.success() || !dirty.stdout.is_empty() {
        return Err("qa_dirty_revision: commit the tested tree before acceptance QA".into());
    }
    let run_id = uuid::Uuid::new_v4().to_string();
    let dir = app
        .path()
        .app_data_dir()
        .map_err(err)?
        .join("qa-evidence")
        .join(&run_id);
    std::fs::create_dir_all(&dir).map_err(err)?;
    let script = dir.join("broker.mjs");
    std::fs::write(&script, include_str!("runtime.mjs")).map_err(err)?;
    let action_id = {
        let state = app.state::<AppState>();
        let mut conn = state.db.lock().map_err(err)?;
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
            WHERE r.project=?1 AND r.incident_key=?2 AND a.provider='browser-qa'",params![session.project,incident_key],|r|r.get(0)).map_err(err)?;
        if attempts >= 2 {
            return Err("qa_attempt_limit: maximum two verification runs per incident".into());
        }
        let reservation = automation::reserve_action(
            &mut conn,
            automation::ReserveRequest {
                project: session.project.clone(),
                incident_key,
                objective: Some(session.workspace_id.clone()),
                policy: Some("qa-verification".into()),
                kind: "repair".into(),
                provider: "browser-qa".into(),
                target_key: format!("qa:{session_id}"),
                head_sha: Some(sha.clone()),
                intent_json: json!({"runId":run_id,"purpose":"bounded correction verification"})
                    .to_string(),
            },
            &session.project,
        )?;
        automation::reconcile_action(&conn, reservation.id, "running", None)?;
        conn.execute("INSERT INTO qa_runs(id,session_id,actor,head_sha,action_id,evidence_dir) VALUES(?1,?2,?3,?4,?5,?6)",
            params![run_id,session_id,actor_id,sha,reservation.id,dir.to_string_lossy()]).map_err(err)?;
        reservation.id
    };
    let mut command = crate::cli::command("node");
    command
        .arg(&script)
        .arg("--broker")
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
        .replace("${QA_CURSOR_SIZE_PX}", "28");
    let rt_open = rt.clone();
    let origins = session.allowlist;
    let ready = tauri::async_runtime::spawn_blocking(move || {
        rt_open.exchange(&json!({"kind":"open","config":{
        "origins":origins,"glove":glove,"evidenceDir":rt_open.evidence_dir,
        "profileDir":rt_open.evidence_dir.join("profile"),"headless":false }}))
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
            let state = watcher_app.state::<AppState>();
            let valid = state
                .db
                .lock()
                .map_err(err)
                .and_then(|conn| active(&conn, &watched));
            if valid.is_err() || started.elapsed() > Duration::from_secs(300) {
                watched.stop();
                if let Ok(conn) = state.db.lock() {
                    let _ = automation::reconcile_action(
                        &conn,
                        watched.action_id,
                        "uncertain",
                        Some("lease, cancellation or global policy revoked"),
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
    verify_revision(&rt)?;
    let payload = serde_json::to_value(&action).map_err(err)?;
    if payload.to_string().len() > 32768 || sequence < 1 || sequence > 200 {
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
        let file = rt.evidence_dir.join(format!("{sequence:04}.json"));
        std::fs::write(&file,serde_json::to_vec(&json!({"runId":run_id,"headSha":rt.sha,"sequence":sequence,"status":"pending","kind":payload["kind"]})).map_err(err)?).map_err(err)?;
        conn.execute(
            "INSERT INTO qa_evidence(run_id,sequence,status,path) VALUES(?1,?2,'pending',?3)",
            params![run_id, sequence, file.to_string_lossy()],
        )
        .map_err(err)?;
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
    let conn = state.db.lock().map_err(err)?;
    active(&conn, &rt)?;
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
    let file = rt.evidence_dir.join(format!("{sequence:04}.json"));
    std::fs::write(&file, serde_json::to_vec_pretty(&evidence).map_err(err)?).map_err(err)?;
    conn.execute(
        "UPDATE qa_evidence SET status=?3 WHERE run_id=?1 AND sequence=?2",
        params![run_id, sequence, status],
    )
    .map_err(err)?;
    if mutating && result["status"] != "observed" {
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
pub fn browser_qa_stop(app: AppHandle, run_id: String) -> CmdResult<()> {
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
    conn.execute("UPDATE qa_runs SET status='stopped' WHERE id=?1", [run_id])
        .map_err(err)?;
    automation::reconcile_action(
        &conn,
        rt.action_id,
        "uncertain",
        Some("stopped; evidence requires review before reconciliation"),
    )?;
    Ok(())
}

/// A run can pass only with at least one real assertion and no failed step.
#[tauri::command]
pub fn browser_qa_finish(app: AppHandle, run_id: String, actor_id: String) -> CmdResult<Value> {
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
