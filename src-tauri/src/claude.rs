use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{cli::login_path, db, err, runs, tasks, workspace::project_path, AppState, CmdResult};

// Sesiones de Claude Code como agentes ejecutores: un proceso
// `claude -p` con entrada y salida stream-json por sesión. Los permisos
// llegan como `control_request` (`can_use_tool`) y los contesta el usuario
// desde el IDE. El transcript lo guarda el propio Claude; aquí solo se
// recuerda el UUID para reanudar con `--resume`.

/// Nombres de sesión: leyendas históricas del Barça, al azar entre las libres.
pub const NAMES: [&str; 20] = [
    "kubala", "samitier", "cruyff", "neeskens", "migueli", "zubizarreta", "koeman", "stoichkov", "romario", "rivaldo", "basora", "cesar",
    "rexach", "laudrup", "sotil", "alexanco", "amor", "nadal", "guardiola", "ronaldinho",
];
/// Nombres de sesión: «sesión 1», «sesión 2»… la primera libre.
fn numbered() -> Vec<String> {
    (1..=99).map(|i| format!("sesión {i}")).collect()
}

const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
const DECISIONS: [&str; 4] = ["accept", "acceptForSession", "decline", "cancel"];

#[derive(Clone)]
struct Input {
    stdin: Arc<Mutex<Option<File>>>,
    run: Arc<Mutex<Option<i64>>>,
}

struct Proc {
    child: Child,
    input: Input,
    effort: Option<String>,
    pinned_model: Option<String>,
    tools_version: i64,
    alive: Arc<AtomicBool>,
    sandbox_runtime: Option<(String, String)>,
}

#[derive(Clone, Serialize)]
struct ModelOption {
    id: String,
    label: String,
}

fn model_catalog(message: &Value) -> Option<Vec<ModelOption>> {
    let models = message.pointer("/response/response/models")?.as_array()?;
    Some(models.iter().filter_map(|model| Some(ModelOption {
        id: model["value"].as_str()?.into(),
        label: model["displayName"].as_str()?.into(),
    })).collect())
}

impl Drop for Proc {
    fn drop(&mut self) {
        self.alive.store(false, Ordering::SeqCst);
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some((rid, external_id)) = self.sandbox_runtime.take() {
            let _ = crate::sandbox::terminate_sandbox_agent(&rid, &external_id);
        }
    }
}

/// Un proceso vivo solo sirve si corre donde exige el encargo actual: el host (`None`) o
/// exactamente esa microVM. Un Claude ya arrancado en el host nunca recibe un turno `sandbox`.
fn can_reuse(current: Option<(&str, &str)>, wanted: Option<(&str, &str)>, busy: bool, same_options: bool) -> CmdResult<bool> {
    if current != wanted {
        return if busy { Err("sandbox_process_mismatch: la sesión tiene un turno en marcha en otro entorno; espera a que termine".into()) } else { Ok(false) };
    }
    Ok(busy || same_options)
}

struct PermissionRequest {
    session: i64,
    provider_id: String,
    request: Value,
    process: Arc<AtomicBool>,
}

/// Peticiones de permiso vivas de una sesión, con el mismo formato que el evento
/// `control_request` que recibió la interfaz. Una petición cuyo proceso ya no
/// está vivo no se ofrece: no se podría contestar. Sirve para hidratar una
/// interfaz que se monta después de que llegaran (cambio de apariencia, recarga).
fn live_requests(pending: &HashMap<String, PermissionRequest>, session: i64) -> Vec<Value> {
    let mut out: Vec<(&String, Value)> = pending
        .iter()
        .filter(|(_, r)| r.session == session && r.process.load(Ordering::SeqCst))
        .map(|(id, r)| (id, json!({ "type": "control_request", "request_id": id, "request": r.request })))
        .collect();
    out.sort_by(|a, b| a.0.cmp(b.0));
    out.into_iter().map(|(_, v)| v).collect()
}

impl PermissionRequest {
    fn register(pending: &mut HashMap<String, Self>, session: i64, msg: &mut Value, process: &Arc<AtomicBool>) -> Option<()> {
        let provider_id = msg["request_id"].as_str()?.to_owned();
        let id = uuid::Uuid::new_v4().to_string();
        pending.insert(id.clone(), Self { session, provider_id, request: msg["request"].clone(), process: process.clone() });
        msg["request_id"] = json!(id);
        Some(())
    }
}

#[derive(Default)]
pub struct Claude {
    procs: Mutex<HashMap<i64, Proc>>,
    models: Arc<Mutex<Vec<ModelOption>>>,
    /// Identificadores del IDE, independientes para cada petición de cada proceso.
    pending: Arc<Mutex<HashMap<String, PermissionRequest>>>,
}

impl Claude {
    /// H1 / HALL-031: cierra todos los subprocesos Claude activos al salir de la aplicación.
    pub fn shutdown(&self) {
        if let Ok(mut procs) = self.procs.lock() {
            procs.clear();
        }
        if let Ok(mut pending) = self.pending.lock() {
            pending.clear();
        }
    }
}

#[derive(Serialize, Clone)]
struct Event {
    id: i64,
    msg: Value,
}

fn write_line<W: Write>(stdin: &Mutex<Option<W>>, msg: &Value) -> CmdResult<()> {
    let mut w = stdin.lock().map_err(err)?;
    write_message(w.as_mut().ok_or("la sesión de Claude se ha cerrado")?, msg)
}

fn dispatch_line(stdin: &Mutex<Option<File>>, msg: &Value) -> CmdResult<()> {
    use crate::provider_input::{DISPATCH_WRITE_LIMIT, write_dispatch};
    let deadline = std::time::Instant::now() + DISPATCH_WRITE_LIMIT;
    let frame = format!("{msg}\n");
    let mut input = stdin.try_lock().map_err(|_| "la entrada de Claude está ocupada")?;
    let result = write_dispatch(input.as_mut().ok_or("la sesión de Claude se ha cerrado")?, frame.as_bytes(), deadline);
    if let Err((error, close)) = result {
        if close { input.take(); }
        return Err(error);
    }
    Ok(())
}

fn write_message(w: &mut impl Write, msg: &Value) -> CmdResult<()> {
    let mut line = serde_json::to_string(msg).map_err(err)?;
    line.push('\n');
    w.write_all(line.as_bytes()).and_then(|_| w.flush()).map_err(|e| format!("la sesión de Claude no responde: {e}"))
}

/// Carpeta de proyectos de Claude Code (`CLAUDE_CONFIG_DIR` o `~/.claude`).
fn claude_projects() -> Option<PathBuf> {
    let base = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(|h| PathBuf::from(h).join(".claude")))?;
    Some(base.join("projects"))
}

/// Transcript de una sesión: `<proyectos>/<carpeta>/<uuid>.jsonl`. Se busca
/// en todas las carpetas para no depender de cómo Claude codifica la ruta.
fn transcript(uuid: &str) -> Option<PathBuf> {
    let file = format!("{uuid}.jsonl");
    std::fs::read_dir(claude_projects()?).ok()?.flatten().map(|d| d.path().join(&file)).find(|p| p.is_file())
}

/// Mensajes de usuario y asistente del transcript, en orden.
fn history_from(text: &str) -> Vec<Value> {
    text.lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| matches!(v["type"].as_str(), Some("user" | "assistant")) && v["isMeta"] != json!(true) && v.get("message").is_some())
        .map(|v| json!({ "type": v["type"], "message": v["message"] }))
        .collect()
}

/// Qué se reenvía a la interfaz. Se descartan avisos internos y, del
/// streaming parcial, todo salvo los fragmentos de texto y razonamiento.
pub(crate) fn read_history(provider: &str) -> CmdResult<Vec<Value>> {
    match transcript(provider) {
        Some(file) => Ok(history_from(&std::fs::read_to_string(file).map_err(err)?)),
        None => Ok(Vec::new()),
    }
}

fn forward(msg: &Value) -> bool {
    match msg["type"].as_str() {
        Some("system") => msg["subtype"] == json!("init"),
        Some("stream_event") => msg.pointer("/event/type") == Some(&json!("content_block_delta")),
        Some("control_response") | None => false,
        _ => true,
    }
}

/// Texto de sistema de una sesión ejecutora (compositor único, OA-H1.3).
pub(crate) fn system_prompt(name: &str, is_subsession: bool) -> String {
    crate::contexto::sistema_texto("claude", crate::contexto::Sesion::of(false, is_subsession), name)
}

/// Emite `sessions-changed` cuando cambia el estado observable de una subsesión.
pub(crate) fn notify_subsession(app: &AppHandle, id: i64) {
    let state = app.state::<AppState>();
    let project = state.db.lock().ok()
        .and_then(|conn| db::session(&conn, id).ok().flatten())
        .filter(|s| s.parent_session.is_some() || s.delegated_by_pm)
        .map(|s| s.project);
    if let Some(project) = project {
        let _ = app.emit("sessions-changed", json!({ "project": project, "focus": null }));
    }
}

fn send_mcp_response(input: &Mutex<Option<File>>, request_id: &str, mcp_response: Value) {
    let _ = write_line(
        input,
        &json!({
            "type": "control_response",
            "response": {
                "subtype": "success",
                "request_id": request_id,
                "response": { "mcp_response": mcp_response },
            }
        }),
    );
}

fn handle_mcp_message(
    handle: &AppHandle,
    session_id: i64,
    request_id: String,
    request: &Value,
    input: &Arc<Mutex<Option<File>>>,
    alive: &Arc<AtomicBool>,
) {
    if request["server_name"].as_str() != Some("filigranas") {
        let _ = write_line(
            input,
            &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": request_id, "error": "servidor MCP desconocido" } }),
        );
        return;
    }
    let message = &request["message"];
    let method = message["method"].as_str().unwrap_or("");
    let rpc_id = message.get("id").cloned();
    match method {
        "initialize" => {
            let version = message.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or("2024-11-05");
            send_mcp_response(input, &request_id, json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {
                    "protocolVersion": version,
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "filigranas", "version": env!("CARGO_PKG_VERSION") },
                }
            }));
        }
        "notifications/initialized" | "notifications/cancelled" => {
            send_mcp_response(input, &request_id, json!({}));
        }
        "tools/list" => {
            send_mcp_response(input, &request_id, json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": { "tools": crate::delegate::claude_mcp_tools() },
            }));
        }
        "tools/call" => {
            let tool = message.pointer("/params/name").and_then(Value::as_str).unwrap_or("").to_string();
            let args = message.pointer("/params/arguments").cloned().unwrap_or_else(|| json!({}));
            let (handle, input, alive) = (handle.clone(), input.clone(), alive.clone());
            std::thread::spawn(move || {
                let (text, is_error) = match crate::delegate::handle_claude(&handle, session_id, &tool, &args) {
                    Ok(text) => (text, false),
                    Err(error) => (error, true),
                };
                if alive.load(Ordering::SeqCst) {
                    send_mcp_response(&input, &request_id, json!({
                        "jsonrpc": "2.0",
                        "id": rpc_id,
                        "result": {
                            "content": [{ "type": "text", "text": text }],
                            "isError": is_error,
                        }
                    }));
                }
            });
        }
        _ if rpc_id.is_some() => {
            send_mcp_response(input, &request_id, json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "error": { "code": -32601, "message": format!("método MCP no soportado: {method}") },
            }));
        }
        _ => {
            send_mcp_response(input, &request_id, json!({}));
        }
    }
}

impl Claude {
    /// Pide a Claude Code que corte el turno en curso.
    pub fn interrupt(&self, id: i64) -> CmdResult<()> {
        self.interrupt_input(id, None)
    }

    pub(crate) fn interrupt_run(&self, id: i64, run: i64, deadline: std::time::Instant) -> CmdResult<()> {
        self.interrupt_input(id, Some((run, deadline)))
    }

    fn interrupt_input(&self, id: i64, expected: Option<(i64, std::time::Instant)>) -> CmdResult<()> {
        let input = {
            let procs = self.procs.lock().map_err(err)?;
            procs.get(&id).filter(|p| p.alive.load(Ordering::SeqCst)).ok_or("la sesión no está en marcha")?.input.clone()
        };
        let message = json!({ "type": "control_request", "request_id": uuid::Uuid::new_v4().to_string(), "request": { "subtype": "interrupt" } });
        if let Some((run, deadline)) = expected {
            let frame = format!("{message}\n");
            let mut stdin = input.stdin.try_lock().map_err(|_| "la entrada de Claude está ocupada")?;
            let active = input.run.try_lock().map_err(|_| "el turno de Claude está cambiando")?;
            if *active != Some(run) {
                return Err("el turno ya no admite la interrupción".into());
            }
            return crate::provider_input::write_before(stdin.as_mut().ok_or("la sesión de Claude se ha cerrado")?, frame.as_bytes(), deadline);
        }
        write_line(&input.stdin, &message)
    }

    /// Termina el proceso de la sesión y olvida sus permisos pendientes.
    pub fn forget(&self, id: i64) {
        if let Ok(mut procs) = self.procs.lock() {
            procs.remove(&id);
        }
        if let Ok(mut pending) = self.pending.lock() {
            pending.retain(|_, request| request.session != id);
        }
    }

    /// Permisos sin contestar de una sesión, tal y como los vio la interfaz.
    pub fn pending_requests(&self, id: i64) -> Vec<Value> {
        self.pending.lock().map(|p| live_requests(&p, id)).unwrap_or_default()
    }

    /// Permisos sin contestar de una sesión.
    pub fn pending_for(&self, id: i64) -> usize {
        self.pending.lock().map(|p| p.values().filter(|request| request.session == id).count()).unwrap_or(0)
    }

    /// Si hay algún proceso de Claude vivo o arrancando (cerrojo ocupado).
    pub fn running(&self) -> bool {
        self.procs.try_lock().map(|p| p.values().any(|p| p.alive.load(Ordering::SeqCst))).unwrap_or(true)
    }

    pub fn cached_models(&self) -> CmdResult<Value> {
        serde_json::to_value(&*self.models.lock().map_err(err)?).map_err(err)
    }

    pub fn delegation_models(&self, app: &AppHandle, session: &db::Session) -> CmdResult<Vec<crate::routing::Model>> {
        self.proc(app, session, None)?;
        // The initialization response arrives on the reader thread; no prompt is sent.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            let models = self.models.lock().map_err(err)?.clone();
            if !models.is_empty() {
                return Ok(models.into_iter().map(|m| crate::routing::Model {
                    current: m.id == "default", id: m.id, efforts: EFFORTS.iter().map(|e| e.to_string()).collect(),
                }).collect());
            }
            if std::time::Instant::now() >= deadline { return Err("Claude no ha informado su catálogo de modelos; reintenta la tarea".into()); }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
    }

    /// Proceso de la sesión con el esfuerzo pedido. Si el esfuerzo cambia,
    /// se reinicia reanudando la misma conversación.
    fn proc(&self, app: &AppHandle, session: &db::Session, effort: Option<&str>) -> CmdResult<Input> {
        let state = app.state::<AppState>();
        let (pinned_model, is_pm, isolate, sandbox_rt, has_prior_sandbox_run) = {
            let conn = state.db.lock().map_err(err)?;
            let pinned_model = claude_model(&conn, session.id)?;
            let is_pm = crate::chat::is_pm(&conn, session.id).map_err(err)?;
            let isolate = crate::capabilities::personal_config(&conn) != "all";
            let linked_task = if is_pm { None } else { tasks::linked(&conn, session.id).map_err(err)? };
            let requires_sandbox = linked_task
                .map(|t| crate::sandbox::task_requires_sandbox(&conn, t))
                .transpose()?
                .unwrap_or(false);
            let (sandbox_rt, has_prior_sandbox_run) = if requires_sandbox {
                let task_id = linked_task.ok_or("sandbox_task_required")?;
                let rt = crate::sandbox::verified_runtime(&conn, &session.project, task_id, session.id)?;
                if rt.provider != "claude" {
                    return Err("sandbox_provider_unsupported: solo el kit claude está certificado dentro de sbx".into());
                }
                let prior: bool = conn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM task_runs WHERE session_id = ?1 AND provider = 'claude' AND ended_ms IS NOT NULL)",
                        [session.id],
                        |r| r.get(0),
                    )
                    .map_err(err)?;
                (Some(rt), prior)
            } else {
                (None, false)
            };
            (pinned_model, is_pm, isolate, sandbox_rt, has_prior_sandbox_run)
        };
        if let Some(rt) = &sandbox_rt {
            // Verificación viva fuera del mutex SQLite: sin fallback al host si `sbx` o la política derivaron.
            crate::sandbox::probe_runtime(rt)?;
        }
        let readonly = state.permissions.get(session.id) == crate::autoapprove::Mode::ReadOnly;
        // #301: si Claude Code se está actualizando, se espera sin el cerrojo `procs`;
        // `shutdown` lo necesita al cerrar la app. En sandbox no se lanza la CLI del host.
        let (host_claude, mut procs) = if sandbox_rt.is_some() {
            (None, self.procs.lock().map_err(err)?)
        } else {
            let (path, procs) = crate::cli::program_locked("claude", &self.procs)?;
            (Some(path), procs)
        };
        if let Some(p) = procs.get(&session.id) {
            let busy = state.tracker.get(session.id).running;
            let same_options = p.tools_version == crate::delegate::TOOLS_VERSION && p.pinned_model == pinned_model && (effort.is_none() || p.effort.as_deref() == effort);
            let wanted = sandbox_rt.as_ref().map(|rt| (rt.runtime_id.as_str(), rt.external_id.as_str()));
            let current = p.sandbox_runtime.as_ref().map(|(rid, external)| (rid.as_str(), external.as_str()));
            if p.alive.load(Ordering::SeqCst) && can_reuse(current, wanted, busy, same_options)? {
                return Ok(p.input.clone());
            }
        }
        procs.remove(&session.id); // termina el anterior (Drop)

        let is_subsession = session.parent_session.is_some() || session.delegated_by_pm;
        let can_delegate = is_pm;
        let prompt = if is_pm {
            crate::contexto::sistema_texto("claude", crate::contexto::Sesion::Pm, &session.name)
        } else {
            system_prompt(&session.name, is_subsession)
        };
        let mut claude_args: Vec<String> = vec![
            "-p".into(), "--input-format".into(), "stream-json".into(), "--output-format".into(), "stream-json".into(),
            "--verbose".into(), "--include-partial-messages".into(),
            "--permission-prompt-tool".into(), "stdio".into(), "--permission-mode".into(), "default".into(),
            "--settings".into(), r#"{"permissions":{"ask":["Bash","Edit","Write","MultiEdit","NotebookEdit"]}}"#.into(),
            "--disallowedTools".into(),
            if is_pm {
                "Bash,Edit,Write,MultiEdit,NotebookEdit,Read,Glob,Grep,LS,WebFetch,WebSearch,Agent,Task,TodoWrite"
            } else if readonly {
                "Agent,Task,Bash,Edit,Write,MultiEdit,NotebookEdit"
            } else {
                "Agent,Task"
            }.into(),
            "--append-system-prompt".into(), prompt,
        ];
        // H1 / S-OA5: cuando `personal_config != "all"` (valor por defecto), ninguna sesión
        // (tampoco el chat directo) hereda servidores MCP ni hooks personales de `~/.claude`,
        // ya que sus herramientas y hooks escaparían de la política `ask` de Filigranas.
        if is_pm {
            claude_args.extend(["--tools".into(), "".into(), "--strict-mcp-config".into()]);
        } else if readonly || isolate || sandbox_rt.is_some() {
            claude_args.push("--strict-mcp-config".into());
        }
        if can_delegate {
            claude_args.extend(["--mcp-config".into(), r#"{"mcpServers":{"filigranas":{"type":"sdk","name":"filigranas"}}}"#.into()]);
        }
        if isolate || sandbox_rt.is_some() {
            claude_args.extend(["--setting-sources".into(), "project,local".into()]);
            if is_pm || is_subsession {
                claude_args.push("--disable-slash-commands".into());
            }
        }
        let should_resume = if sandbox_rt.is_some() {
            has_prior_sandbox_run
        } else {
            transcript(&session.provider_session).is_some()
        };
        if should_resume {
            claude_args.extend(["--resume".into(), session.provider_session.clone()]);
        } else {
            claude_args.extend(["--session-id".into(), session.provider_session.clone()]);
        }
        // «auto»: sin --effort, Claude Code usa su nivel por defecto.
        if let Some(e) = effort.filter(|e| *e != "auto") {
            claude_args.extend(["--effort".into(), e.into()]);
        }
        if let Some(model) = &pinned_model {
            claude_args.extend(["--model".into(), model.clone()]);
        }
        let mut cmd = if let Some(rt) = &sandbox_rt {
            crate::sandbox::claude_exec_command(rt, &claude_args)?
        } else {
            let mut host_cmd = crate::cli::command(host_claude.unwrap_or_else(|| crate::cli::program("claude")));
            host_cmd.args(&claude_args).current_dir(session.cwd());
            if let Some(path) = login_path() {
                host_cmd.env("PATH", path);
            }
            host_cmd
        };
        let (input, stdin) = crate::provider_input::pipe().map_err(err)?;
        cmd.stdin(input).stdout(Stdio::piped()).stderr(Stdio::null());
        let mut child = cmd.spawn().map_err(|e| {
            if sandbox_rt.is_some() {
                format!("no se pudo arrancar claude dentro del sandbox sbx ({e}); sin fallback al host")
            } else {
                format!("no se pudo arrancar claude ({e}); comprueba que Claude Code está instalado")
            }
        })?;
        drop(cmd);
        let stdout = child.stdout.take().ok_or("sin salida de claude")?;
        let stdin = Arc::new(Mutex::new(Some(stdin)));
        let alive = Arc::new(AtomicBool::new(true));

        let run = Arc::new(Mutex::new(None));
        let active_run = run.clone();
        let catalog = self.models.clone();
        let (id, handle, pending, flag, input) = (session.id, app.clone(), self.pending.clone(), alive.clone(), stdin.clone());
        let cwd = sandbox_rt
            .as_ref()
            .map(|rt| PathBuf::from(&rt.guest_checkout))
            .unwrap_or_else(|| PathBuf::from(session.cwd()));
        let sandbox_runtime = sandbox_rt.as_ref().map(|rt| (rt.runtime_id.clone(), rt.external_id.clone()));
        let sandbox_rid = sandbox_rt.map(|rt| rt.runtime_id);
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let Ok(mut msg) = serde_json::from_str::<Value>(&line) else { continue };
                if let Some(models) = model_catalog(&msg) {
                    if let Ok(mut saved) = catalog.lock() {
                        *saved = models.clone();
                    }
                    let _ = handle.emit("session", Event { id, msg: json!({ "type": "model_catalog", "models": models }) });
                }
                if msg["type"].as_str() == Some("system")
                    && matches!(msg["subtype"].as_str(), Some("compact_boundary" | "microcompact_boundary"))
                {
                    crate::capabilities::on_compacted(&handle, id);
                }
                let active = active_run.lock().ok().and_then(|run| *run);
                if active.is_some() {
                    crate::capabilities::observe_claude(&handle, id, &msg);
                }
                if let Some(run) = active {
                    match msg["type"].as_str() {
                        Some("rate_limit_event") =>
                            runs::record(&handle, |conn| runs::quota(conn, run, runs::Quota::claude(&msg["rate_limit_info"])).map_err(err)),
                        Some("system") if msg["model"].is_string() =>
                            runs::record(&handle, |conn| runs::usage(conn, run, runs::Usage {
                                model: msg["model"].as_str().map(str::to_owned), ..Default::default()
                            }).map_err(err)),
                        Some("result") => {
                            let outcome = if msg["is_error"] == json!(true) {
                                if crate::handoff::quota_reason(&msg.to_string()).is_some() { "paused_quota" } else { "failed" }
                            } else if msg["subtype"] == "success" { "completed" } else { "cancelled" };
                            if let Ok(mut active) = active_run.lock() {
                                *active = None;
                            }
                            if let Some(rid) = sandbox_rid.as_deref() {
                                match crate::sandbox::export_diff_to_worktree(&handle, rid, false) {
                                    Ok(export) => {
                                        let _ = handle.emit("session", Event {
                                            id,
                                            msg: json!({ "type": "sandbox_diff_exported", "export": export }),
                                        });
                                    }
                                    Err(error) => {
                                        let _ = handle.emit("session", Event {
                                            id,
                                            msg: json!({ "type": "sandbox_diff_error", "runtimeId": rid, "error": error }),
                                        });
                                    }
                                }
                            }
                            runs::record(&handle, |conn| {
                                runs::result(conn,run,msg["result"].as_str(),(outcome!="completed").then(||msg.to_string()).as_deref()).map_err(err)?;
                                runs::usage(conn, run, runs::Usage::claude(&msg)).map_err(err)?;
                                runs::finish(conn, run, outcome).map_err(err)
                            });
                        }
                        _ => {}
                    }
                }
                if msg["type"] == json!("control_request") {
                    let request_id = msg["request_id"].as_str().unwrap_or("").to_string();
                    let subtype = msg.pointer("/request/subtype").and_then(Value::as_str);
                    if subtype == Some("mcp_message") && can_delegate {
                        handle_mcp_message(&handle, id, request_id, &msg["request"], &input, &flag);
                        continue;
                    }
                    if subtype != Some("can_use_tool") {
                        let _ = write_line(
                            &input,
                            &json!({ "type": "control_response", "response": { "subtype": "error", "request_id": request_id, "error": "Filigranas no admite esta petición" } }),
                        );
                        continue;
                    }
                    let tool_name = msg.pointer("/request/tool_name").and_then(Value::as_str).unwrap_or("");
                    if can_delegate && tool_name.starts_with("mcp__filigranas__") {
                        let _ = write_line(&input, &json!({ "type": "control_response", "response": { "subtype": "success",
                            "request_id": request_id, "response": permission(&msg["request"], "accept") } }));
                        runs::on_active(&handle, id, |conn, run| runs::phase(conn, run, "running"));
                        continue;
                    }
                    // Garantía arquitectónica: el Orquestador NUNCA ejecuta
                    // herramientas directas (archivo, terminal, búsqueda, web).
                    if is_pm {
                        let _ = write_line(&input, &json!({ "type": "control_response", "response": { "subtype": "success",
                            "request_id": request_id, "response": {
                                "behavior": "deny",
                                "message": format!("El Orquestador no puede ejecutar herramientas directas ({tool_name}). Delega el trabajo técnico a un agente ejecutor usando mcp__filigranas__delegar.")
                            } } }));
                        continue;
                    }
                    if matches!(tool_name, "Agent" | "Task") {
                        let _ = write_line(&input, &json!({ "type": "control_response", "response": { "subtype": "success",
                            "request_id": request_id, "response": { "behavior": "deny", "message": "En Filigranas no se usan subagentes internos de Claude Code; usa mcp__filigranas__delegar para crear una subsesión visible." } } }));
                        continue;
                    }
                    // Nivel de permisos de la sesión: Filigranas puede aprobar por su cuenta.
                    let mode = handle.state::<AppState>().permissions.get(id);
                    let (kind, paths, command) = crate::autoapprove::claude_request(&msg["request"]);
                    let decision = crate::autoapprove::evaluate_for_session(mode, &cwd, kind, &paths, command.as_deref(), is_subsession);
                    if let crate::autoapprove::PolicyDecision::DenyPolicy { origin, reason } = &decision {
                        let _ = write_line(&input, &json!({ "type": "control_response", "response": { "subtype": "success",
                            "request_id": request_id, "response": { "behavior": "deny", "message": reason } } }));
                        let _ = handle.emit("session", Event { id, msg: json!({ "type": "policy_denied", "origin": origin, "reason": reason }) });
                        continue;
                    }
                    if decision == crate::autoapprove::PolicyDecision::Allow {
                        let _ = write_line(&input, &json!({ "type": "control_response", "response": { "subtype": "success",
                            "request_id": request_id, "response": permission(&msg["request"], "accept") } }));
                        runs::on_active(&handle, id, |conn, run| runs::phase(conn, run, "running"));
                        let _ = handle.emit("session", Event { id, msg: json!({ "type": "auto_approved",
                            "tool": msg.pointer("/request/tool_name"), "input": msg.pointer("/request/input") }) });
                        continue;
                    }
                    if let crate::autoapprove::PolicyDecision::Ask { origin, reason } = decision {
                        msg["request"]["origin"] = json!(origin);
                        msg["request"]["policy_reason"] = json!(reason);
                    }
                    runs::on_active(&handle, id, |conn, run| runs::phase(conn, run, "waiting_approval"));
                    let Ok(mut requests) = pending.lock() else { break };
                    if !flag.load(Ordering::SeqCst) || PermissionRequest::register(&mut requests, id, &mut msg, &flag).is_none() {
                        continue;
                    }
                    drop(requests);
                    runs::on_active(&handle,id,|conn,run|runs::phase(conn,run,"waiting_approval"));
                    if is_subsession {
                        notify_subsession(&handle, id);
                    }
                }
                if msg["type"] == json!("rate_limit_event") && msg.pointer("/rate_limit_info/status") == Some(&json!("rejected")) {
                    let window = msg.pointer("/rate_limit_info/rateLimitType").and_then(Value::as_str).unwrap_or("del plan");
                    crate::handoff::pause(&handle, id, &format!("cuota agotada: límite {window} de Claude"));
                }
                if msg["type"] == json!("result") {
                    if let Ok(mut requests)=pending.lock() { requests.retain(|_,request|request.session!=id); }
                    handle.state::<AppState>().tracker.finished(id, msg["result"].as_str());
                    if is_subsession {
                        notify_subsession(&handle, id);
                    }
                    if msg["is_error"] == json!(true) {
                        if let Some(reason) = crate::handoff::quota_reason(&msg.to_string()) {
                            crate::handoff::pause(&handle, id, &reason);
                        }
                    }
                }
                if forward(&msg) {
                    let _ = handle.emit("session", Event { id, msg });
                }
            }
            let unexpected_exit = flag.swap(false, Ordering::SeqCst);
            if let Some(run) = active_run.lock().ok().and_then(|mut run| run.take()) {
                runs::record(&handle, |conn| runs::finish(conn, run, "interrupted").map_err(err));
            }
            if let Ok(mut p) = pending.lock() {
                p.retain(|_, request| !Arc::ptr_eq(&request.process, &flag));
            }
            if unexpected_exit {
                handle.state::<AppState>().tracker.exited(id);
                if is_subsession {
                    notify_subsession(&handle, id);
                }
                let _ = handle.emit("session", Event { id, msg: json!({ "type": "exit" }) });
            }
        });

        // El modo host necesita el saludo de control antes del primer mensaje.
        let init_request = if can_delegate {
            json!({ "subtype": "initialize", "sdkMcpServers": ["filigranas"] })
        } else {
            json!({ "subtype": "initialize" })
        };
        write_line(&stdin, &json!({ "type": "control_request", "request_id": uuid::Uuid::new_v4().to_string(), "request": init_request }))?;
        let input = Input { stdin, run };
        procs.insert(session.id, Proc { child, input: input.clone(), effort: effort.map(str::to_string), pinned_model, tools_version: crate::delegate::TOOLS_VERSION, alive, sandbox_runtime });
        Ok(input)
    }
}

pub(crate) fn open_session(state: &AppState, id: i64) -> CmdResult<db::Session> {
    db::session(&*state.db.lock().map_err(err)?, id).map_err(err)?.ok_or_else(|| "la sesión ya no existe".into())
}

// ── comandos ────────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionCatalog {
    pub sessions: Vec<db::Session>,
    pub pm_claude: HashMap<String, db::Session>,
    pub pm_codex_projects: Vec<String>,
    pub chat_kinds: HashMap<String, String>,
}

/// Catálogo global de sesiones abiertas de todos los proyectos en una única lectura.
#[tauri::command]
pub async fn session_catalog(app: AppHandle, paths: Vec<String>) -> CmdResult<SessionCatalog> {
    if paths.len() > 128 {
        return Err("máximo de 128 proyectos por consulta".into());
    }
    crate::background_read(app, move |state| {
        let conn = state.db.lock().map_err(err)?;
        let mut allowed = Vec::new();
        for path in &paths {
            if let Ok(canonical) = project_path(&conn, path) {
                if canonical == *path {
                    allowed.push(canonical);
                }
            }
        }
        let mut list = db::sessions_in(&conn, &allowed).map_err(err)?;
        for s in &mut list {
            s.status = crate::delegate::session_status(state, &conn, s);
        }
        let mut pm_claude = HashMap::new();
        for mut pm in db::pm_claude_sessions_in(&conn, &allowed).map_err(err)? {
            pm.status = crate::delegate::session_status(state, &conn, &pm);
            pm_claude.insert(pm.project.clone(), pm);
        }
        let pm_codex_projects = db::pm_codex_projects_in(&conn, &allowed).map_err(err)?;
        let mut chat_kinds = HashMap::new();
        for project in &allowed {
            chat_kinds.insert(format!("pm:{project}"), if crate::chat::manager(&conn, project, None).map_err(err)? { "pm" } else { "direct" }.into());
        }
        for s in &list {
            chat_kinds.insert(runs::session_scope(s.id), if crate::chat::is_pm(&conn, s.id).map_err(err)? { "pm" } else { "direct" }.into());
        }
        Ok(SessionCatalog { sessions: list, pm_claude, pm_codex_projects, chat_kinds })
    }).await
}

#[tauri::command]
pub async fn session_list(app: AppHandle, project: String) -> CmdResult<Vec<db::Session>> {
    crate::background_read(app, move |state| {
        state.db_read.read_cmd(|conn| {
            let path = project_path(conn, &project)?;
            let mut list = db::sessions(conn, &path).map_err(err)?;
            for s in &mut list {
                s.status = crate::delegate::session_status(state, conn, s);
            }
            Ok(list)
        })
    }).await
}

/// Crea una subsesión hija de `parent_id` compartiendo su carpeta, rama y permisos.
#[tauri::command]
pub async fn session_create_subsession(
    app: AppHandle,
    parent_id: i64,
    engine: String,
    title: Option<String>,
    skill_role: Option<crate::skills::Role>,
) -> CmdResult<db::Session> {
    tauri::async_runtime::spawn_blocking(move || {
        create_subsession(&app, parent_id, &engine, title.as_deref(), skill_role)
    })
    .await
    .map_err(err)?
}

/// Crea una subsesión delegada por el Orquestador (Codex o Claude) sin exigir
/// una sesión de trabajo previa. Si `parent_id` es `Some`, hereda worktree/rama/permisos
/// de la sesión padre; si es `None` (Codex PM), hereda los permisos del proyecto.
pub fn create_pm_subsession(
    app: &AppHandle,
    project: &str,
    parent_id: Option<i64>,
    engine: &str,
    title: Option<&str>,
    skill_role: Option<crate::skills::Role>,
    task_id: Option<i64>,
) -> CmdResult<db::Session> {
    let state = app.state::<AppState>();
    let parent = parent_id.map(|pid| open_session(&state, pid)).transpose()?;
    if parent.as_ref().is_some_and(|p| p.parent_session.is_some() || p.delegated_by_pm) {
        return Err("una subsesión no puede crear otras subsesiones".into());
    }
    if let Some(task) = task_id.filter(|_| parent.as_ref().is_none_or(|p| p.worktree.is_none())) {
        let created = new_session(app,project,engine,Some(task),skill_role)?.session;
        let conn = state.db.lock().map_err(err)?;
        db::set_session_delegated_by_pm(&conn,created.id,parent.as_ref().map(|p|p.id),title).map_err(err)?;
        let saved = db::session(&conn,created.id).map_err(err)?.ok_or("no se guardó la delegación")?;
        drop(conn);
        if let Some(parent) = &parent { state.permissions.inherit(parent.id,saved.id); }
        else { state.permissions.inherit_project(project,saved.id); }
        return Ok(saved);
    }
    let provider = match engine {
        "claude" => uuid::Uuid::new_v4().to_string(),
        "codex" => String::new(),
        e if crate::acp::ENGINES.contains(&e) => String::new(),
        _ => return Err(format!("motor desconocido: {engine}")),
    };
    let names = numbered();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let title = title.map(str::trim).filter(|t| !t.is_empty());
    let current_branch = crate::git::head_at(Path::new(project)).ok().filter(|b| !b.starts_with("HEAD ·"));
    let session = {
        let mut conn = state.db.lock().map_err(err)?;
        let tx = conn.transaction().map_err(err)?;
        let s = db::create_session(&tx, project, engine, &provider, &names).map_err(err)?;
        db::set_session_delegated_by_pm(&tx, s.id, parent.as_ref().map(|p| p.id), title).map_err(err)?;
        if let Some(role) = skill_role {
            crate::skills::assign_session(&tx, s.id, role)?;
        }
        if let Some(tid) = task_id {
            tasks::link(&tx, project, tid, s.id)?;
        }
        if let Some(p) = &parent {
            if let (Some(wt), Some(br)) = (&p.worktree, &p.branch) {
                db::set_session_worktree(
                    &tx,
                    s.id,
                    wt,
                    br,
                    p.base.as_deref().unwrap_or("main"),
                    p.base_commit.as_deref().unwrap_or(""),
                )
                .map_err(err)?;
            } else if let Some(br) = &p.branch {
                tx.execute(
                    "UPDATE sessions SET branch = ?2, base = ?3, base_commit = ?4 WHERE id = ?1",
                    rusqlite::params![s.id, br, p.base, p.base_commit],
                )
                .map_err(err)?;
            }
        } else if let Some(br) = &current_branch {
            tx.execute("UPDATE sessions SET branch = ?2 WHERE id = ?1", rusqlite::params![s.id, br])
                .map_err(err)?;
        }
        let saved = db::session(&tx, s.id).map_err(err)?.ok_or("la subsesión no se guardó")?;
        tx.commit().map_err(err)?;
        saved
    };
    if let Some(p) = &parent {
        state.permissions.inherit(p.id, session.id);
    } else {
        state.permissions.inherit_project(project, session.id);
    }
    let _ = app.emit("sessions-changed", json!({ "project": project, "focus": null }));
    tasks::changed(app);
    Ok(session)
}

/// Crea una subsesión visible en «Conversaciones» bajo la sesión padre.
pub fn create_subsession(
    app: &AppHandle,
    parent_id: i64,
    engine: &str,
    title: Option<&str>,
    skill_role: Option<crate::skills::Role>,
) -> CmdResult<db::Session> {
    let state = app.state::<AppState>();
    let parent = open_session(&state, parent_id)?;
    if parent.parent_session.is_some() {
        return Err("una subsesión no puede crear otras subsesiones".into());
    }
    let provider = match engine {
        "claude" => uuid::Uuid::new_v4().to_string(),
        "codex" => String::new(),
        e if crate::acp::ENGINES.contains(&e) => String::new(),
        _ => return Err(format!("motor desconocido: {engine}")),
    };
    let names = numbered();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let title = title.map(str::trim).filter(|t| !t.is_empty());
    let session = {
        let mut conn = state.db.lock().map_err(err)?;
        let tx = conn.transaction().map_err(err)?;
        let s = db::create_session(&tx, &parent.project, engine, &provider, &names).map_err(err)?;
        db::set_session_parent(&tx, s.id, parent.id, title).map_err(err)?;
        if let Some(role) = skill_role {
            crate::skills::assign_session(&tx, s.id, role)?;
        }
        // Comparte carpeta y rama de la sesión padre sin crear un worktree nuevo.
        if let (Some(wt), Some(br)) = (&parent.worktree, &parent.branch) {
            db::set_session_worktree(
                &tx,
                s.id,
                wt,
                br,
                parent.base.as_deref().unwrap_or("main"),
                parent.base_commit.as_deref().unwrap_or(""),
            )
            .map_err(err)?;
        } else if let Some(br) = &parent.branch {
            tx.execute(
                "UPDATE sessions SET branch = ?2, base = ?3, base_commit = ?4 WHERE id = ?1",
                rusqlite::params![s.id, br, parent.base, parent.base_commit],
            )
            .map_err(err)?;
        }
        let saved = db::session(&tx, s.id).map_err(err)?.ok_or("la subsesión no se guardó")?;
        tx.commit().map_err(err)?;
        saved
    };
    state.permissions.inherit(parent.id, session.id);
    let _ = app.emit("sessions-changed", json!({ "project": parent.project, "focus": null }));
    tasks::changed(app);
    Ok(session)
}

/// Sesión recién creada y, si procede, un aviso para el usuario.
#[derive(Serialize)]
pub struct Created {
    #[serde(flatten)]
    pub session: db::Session,
    pub notice: Option<String>,
}

/// Crea una sesión. El proceso arranca con el primer mensaje.
#[tauri::command]
pub async fn session_create(app: AppHandle, project: String, engine: String, task: Option<i64>, skill_role: Option<crate::skills::Role>) -> CmdResult<Created> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = project_path(&*state.db.lock().map_err(err)?, &project)?;
        new_session(&app, &path, &engine, task, skill_role)
    })
    .await
    .map_err(err)?
}

/// Crea un chat. Las tareas nuevas disponen de una rama y un worktree propios.
pub fn new_session(app: &AppHandle, project: &str, engine: &str, task: Option<i64>, skill_role: Option<crate::skills::Role>) -> CmdResult<Created> {
    let state = app.state::<AppState>();
    let provider = match engine {
        "claude" => uuid::Uuid::new_v4().to_string(),
        "codex" => String::new(),
        e if crate::acp::ENGINES.contains(&e) => String::new(),
        _ => return Err(format!("motor desconocido: {engine}")),
    };
    let names = numbered();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let _git = task.map(|_| state.publication.try_lock()
        .map_err(|_| "hay una operación Git en curso")).transpose()?;
    let checkout = if let Some(task) = task {
        {
            let conn = state.db.lock().map_err(err)?;
            tasks::validate_start(&conn, project, task)?;
        }
        let dir = app.path().app_data_dir().map_err(err)?;
        Some(crate::isolate::create_task_checkout(&dir, Path::new(project), engine)?)
    } else {
        None
    };
    let save = || -> CmdResult<db::Session> {
        let mut conn = state.db.lock().map_err(err)?;
        let tx = conn.transaction().map_err(err)?;
        if let Some(task) = task { tasks::validate_start(&tx, project, task)?; }
        let s = db::create_session(&tx, project, engine, &provider, &names).map_err(err)?;
        if let Some(role) = skill_role { crate::skills::assign_session(&tx, s.id, role)?; }
        if let Some(checkout) = &checkout {
            db::set_session_worktree(&tx, s.id, &checkout.worktree, &checkout.branch, &checkout.base, &checkout.base_commit).map_err(err)?;
        }
        if let Some(task) = task { tasks::link(&tx, project, task, s.id)?; }
        crate::work::join(&tx, project, s.id)?;
        let session = db::session(&tx, s.id).map_err(err)?.ok_or("la sesión no se guardó")?;
        tx.commit().map_err(err)?;
        Ok(session)
    };
    let session = match save() {
        Ok(session) => session,
        Err(error) => {
            if let Some(checkout) = &checkout {
                if let Err(cleanup) = crate::isolate::discard_unregistered(Path::new(project), checkout) {
                    return Err(format!("{error}. Se conserva {} para recuperar su contenido: {cleanup}", checkout.worktree));
                }
            }
            return Err(error);
        }
    };
    let notice = match &checkout {
        Some(checkout) if checkout.main_dirty => Some("La tarea aislada parte del último commit. Los cambios pendientes del proyecto siguen en su carpeta original.".into()),
        Some(_) => None,
        None => Some("Este chat comparte la carpeta y la rama de la sesión de trabajo. Organiza su área desde Trabajo.".into()),
    };
    tasks::changed(app);
    Ok(Created { session, notice })
}

#[tauri::command]
pub async fn session_result(app: AppHandle, id: i64) -> CmdResult<String> {
    crate::background_read(app.clone(),move |state| {
        let session = open_session(state,id)?;
        let tracked = state.tracker.get(id);
        if !tracked.last.is_empty() { return Ok(tracked.last); }
        if crate::acp::ENGINES.contains(&session.engine.as_str()) {
            return crate::acp::last_result(&*state.db.lock().map_err(err)?,id);
        }
        if session.engine == "codex" {
            let history = state.codex.read_history(&app,&session.provider_session)?;
            return Ok(crate::chat::codex_messages(&history).into_iter().rev().find(|i|i["type"]=="agentMessage")
                .and_then(|i|i["text"].as_str().map(str::to_owned)).unwrap_or_default());
        }
        Ok(read_history(&session.provider_session)?.into_iter().rev().filter(|e|e["type"]=="assistant")
            .find_map(|e|e.pointer("/message/content").and_then(serde_json::Value::as_array).map(|parts|parts.iter().filter_map(|p|p["text"].as_str()).collect::<Vec<_>>().join("\n"))).unwrap_or_default())
    }).await
}

/// Conversación guardada, para pintarla al abrir la sesión. La de Claude
/// Code se lee de su transcript; la de un agente ACP llega como eventos al
/// cargar la sesión, así que aquí solo se arranca.
#[tauri::command]
pub async fn session_history(app: AppHandle, id: i64) -> CmdResult<Vec<Value>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let session = open_session(&state, id)?;
        if session.engine == "codex" {
            return Ok(Vec::new()); // El historial llega mediante coordinator_open.
        }
        if session.engine != "claude" {
            if session.provider_session.is_empty() && session.engine != "agy" {
                return Ok(Vec::new()); // sesión nueva: arranca con el primer mensaje
            }
            state.acp.attach(&app, &state, &session)?;
            return Ok(Vec::new());
        }
        read_history(&session.provider_session)
    })
    .await
    .map_err(err)?
}

/// «Eliminar historial…»: borra la conversación de esta sesión en este equipo
/// y la deja en blanco (la próxima vez empieza una nueva). Tareas, evidencias,
/// rama y PR no cambian.
/// - Claude: el transcript `<uuid>.jsonl`.
/// - Codex: el archivo del hilo (`rollout-…jsonl`) que indica el app-server.
/// - ACP (Antigravity): el transcript que guarda Filigranas; la CLI puede
///   conservar su propia copia, que ya no se reanuda.
#[tauri::command]
pub async fn session_history_delete(app: AppHandle, id: i64) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let session = open_session(&state, id)?;
        if crate::runs::session_active(&*state.db.lock().map_err(err)?, id).map_err(err)? {
            return Err("espera a que termine el turno antes de borrar el historial".into());
        }
        let provider = session.provider_session.as_str();
        match session.engine.as_str() {
            "claude" if !provider.is_empty() => {
                if !provider.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
                    return Err("identificador de conversación no válido".into());
                }
                state.claude.forget(id);
                if let Some(file) = transcript(provider) { std::fs::remove_file(file).map_err(err)?; }
            }
            "codex" if !provider.is_empty() => {
                let path = state.codex.thread_path(&app, provider)?;
                if let Some(path) = path {
                    let file = std::path::Path::new(&path);
                    let name = file.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if !(name.starts_with("rollout-") && name.ends_with(".jsonl")) {
                        return Err("el hilo de Codex no está en un archivo reconocible; no se borra nada".into());
                    }
                    if file.is_file() { std::fs::remove_file(file).map_err(err)?; }
                }
            }
            engine if crate::acp::ENGINES.contains(&engine) => {
                state.acp.close(id)?;
                crate::acp::delete_history(&*state.db.lock().map_err(err)?, id)?;
            }
            _ => {}
        }
        db::set_provider_session(&*state.db.lock().map_err(err)?, id, "").map_err(err)?;
        Ok(())
    }).await.map_err(err)?
}

fn validate_effort(engine: &str, effort: Option<&str>) -> CmdResult<()> {
    let Some(value) = effort else { return Ok(()) };
    if engine == "opencode" {
        let valid = !value.is_empty()
            && value.len() <= 64
            && !value.chars().any(|c| c.is_control() || c.is_whitespace());
        return if valid { Ok(()) } else { Err("nivel de esfuerzo no válido".into()) };
    }
    if !EFFORTS.contains(&value) && value != "auto" {
        return Err("nivel de esfuerzo no válido".into());
    }
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_send(app: AppHandle, id: i64, text: String, effort: Option<String>, task: Option<i64>,
    attachments: Option<Vec<crate::attachments::Attachment>>, expected_engine: Option<String>,
    blocks: Option<Vec<crate::attachments::MessageBlock>>,
) -> CmdResult<()> {
    let attachments = attachments.unwrap_or_default();
    let has_blocks = blocks.as_ref().is_some_and(|b| !b.is_empty());
    if !has_blocks && text.trim().is_empty() && attachments.is_empty() {
        return Err("mensaje vacío".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = app.path().app_data_dir().map_err(err)?;
        let message = match blocks.filter(|b| !b.is_empty()) {
            Some(blocks) => crate::attachments::Message::prepare_blocks(&root, blocks)?,
            None => crate::attachments::Message::prepare(&root, text, attachments)?,
        };
        send_content(&app, id, message, effort, Vec::new(), task, expected_engine.as_deref())
    }).await.map_err(err)?
}

/// Envía un mensaje a la sesión, arrancando su proceso si hace falta.
/// Bloquea mientras arranca: llamar fuera del hilo principal.
pub fn send_message(app: &AppHandle, id: i64, text: String, effort: Option<String>) -> CmdResult<()> {
    crate::runs::enqueue_session(app,id,text,effort).map(|_|())
}

pub(crate) fn send_with_images(app: &AppHandle, id: i64, text: &str, images: Vec<Value>) -> CmdResult<()> {
    send_content(app, id, crate::attachments::Message::text(text.into()), None, images, None, None)
}

fn send_content(app: &AppHandle, id: i64, message: crate::attachments::Message, effort: Option<String>,
    images: Vec<Value>, pm_task: Option<i64>, expected_engine: Option<&str>,
) -> CmdResult<()> {
    let state=app.state::<AppState>();
    let session=open_session(&state,id)?;
    if expected_engine.is_some_and(|engine|engine!=session.engine) { return Err("La sesión ha cambiado de proveedor. Vuelve a enviar desde la sesión actual.".into()); }
    validate_effort(&session.engine, effort.as_deref())?;
    if !images.is_empty() && session.engine!="claude" { return Err("la sesión no admite capturas de diseño".into()); }
    if session.engine=="codex" { return crate::codex::send_turn(app,&session.project,Some(&session),None,message,effort); }
    let (run, generation)={
        let mut conn=state.db.lock().map_err(err)?;
        let pm=crate::chat::is_pm(&conn,id).map_err(err)?;
        let project_pm=crate::chat::is_project_pm(&conn,id).map_err(err)?;
        let task=if pm || project_pm {pm_task} else {tasks::linked(&conn,id).map_err(err)?};
        let task=if task.is_none() && !pm && !project_pm {Some(tasks::delegation(&mut conn,&session.project,None,&message.text.lines().find(|l|!l.trim().is_empty()).unwrap_or("Encargo").chars().take(110).collect::<String>(),&message.text,&message.text,&session.engine,"senior")?)} else {task};
        if !pm { if let Some(task)=task { tasks::link(&conn,&session.project,task,id)?; } }
        let run = runs::prepare(&conn,&session.project,&runs::session_scope(id),&session.engine,(!project_pm).then_some(id),task,&message.text,pm)?;
        (run, state.dispatch_gate.generation())
    };
    let result=send_prepared_content(app,id,message,effort,images,pm_task,expected_engine,(run,generation));
    if let Err(error)=&result { runs::record(app,|conn|runs::fail_start(conn,run,error).map_err(err)); }
    tasks::changed(app);
    result
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn send_prepared_content(app: &AppHandle, id: i64, mut message: crate::attachments::Message, effort: Option<String>,
    mut images: Vec<Value>, pm_task: Option<i64>, expected_engine: Option<&str>, (prepared, generation): (i64, u64),
) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let gate = state.chat_gate.lock().map_err(err)?;
    let git_gate = state.publication.try_lock().map_err(|_| "hay una operación Git en curso; espera a que termine")?;
    let session = open_session(&state, id)?;
    if session.engine == "agy" && message.text.trim_start().starts_with('/') {
        return Err("Los comandos internos de Antigravity no se ejecutan desde Filigranas. Describe el encargo para mantener tareas y delegación bajo el control del IDE.".into());
    }
    if expected_engine.is_some_and(|engine| engine != session.engine) {
        return Err("La sesión ha cambiado de proveedor. Vuelve a enviar desde la sesión actual.".into());
    }
    validate_effort(&session.engine, effort.as_deref())?;
    if !images.is_empty() && session.engine != "claude" {
        return Err("la sesión no admite capturas de diseño".into());
    }
    if message.has_images() && !crate::attachments::AdapterCapabilities::for_engine(&session.engine).vision {
        return Err("adapter_no_vision: el adaptador actual no admite imágenes; elige un modelo compatible o retira la imagen sin perder tu borrador".into());
    }
    if session.engine == "codex" {
        return Err("La sesión ha cambiado de proveedor. Vuelve a enviar desde la sesión actual.".into());
    }
    if session.engine == "claude" && !message.is_ordered() {
        images.extend(message.take_claude_images());
    }
    let text = &message.text;
    let (run, input_text) = {
        let mut conn = state.db.lock().map_err(err)?;
        state.dispatch_gate.ensure_generation(&conn, generation)?;
        let tx = conn.transaction().map_err(err)?;
        let project_pm = crate::chat::is_project_pm(&tx, id).map_err(err)?;
        let manager = crate::chat::is_pm(&tx, id).map_err(err)?;
        let task = if project_pm {
            if crate::chat::pm_id(&tx, &session.project).map_err(err)? != Some(id) {
                return Err("el Orquestador ha cambiado de proveedor".into());
            }
            pm_task
        } else if manager {
            pm_task
        } else {
            tasks::linked(&tx, id).map_err(err)?
        };
        let scope = runs::session_scope(id);
        let previous = runs::last_task(&tx, &scope).map_err(err)?;
        let run = runs::begin_prepared(&tx, &session.project, &scope, &session.engine, (!project_pm).then_some(id), task,Some(prepared))?;
        crate::writer_lease::acquire_in_tx(&tx, Path::new(session.cwd()), run, (!project_pm).then_some(id))?;
        let input = runs::task_input(&tx, run, &session.project, task, previous, text)?;
        let input = crate::chat::with_context(&tx, &session.project, (!project_pm).then_some(id), run, input)?;
        let input = crate::capabilities::turn_context(app, &tx, &session.project, (!project_pm).then_some(id), run, input)?;
        db::set_session_task(&tx, id, text).map_err(err)?;
        if session.paused.is_some() {
            db::set_session_paused(&tx, id, None).map_err(err)?;
        }
        tx.commit().map_err(err)?;
        (run, input)
    };
    drop(git_gate);
    drop(gate);
    tasks::changed(app);
    let result = (|| {
        if session.engine != "claude" {
            message.retain_files();
            return state.acp.send(app, &state, &session, input_text, (run, generation), effort.as_deref());
        }
        if let Some(e) = &effort {
            db::set_session_effort(&*state.db.lock().map_err(err)?, id, e).map_err(err)?;
        }
        let input = state.claude.proc(app, &session, effort.as_deref())?;
        let content = if message.is_ordered() {
            let (prefix, suffix) = message.context_envelope(&input_text);
            message.claude_ordered_payload(prefix, suffix, images)?
        } else if images.is_empty() {
            json!(input_text)
        } else {
            images.insert(0, json!({ "type": "text", "text": input_text }));
            json!(images)
        };
        let payload = json!({ "type": "user", "message": { "role": "user", "content": content }, "parent_tool_use_id": null, "session_id": "" });
        let sent = {
            let mut active = input.run.lock().map_err(err)?;
            let _wire = state.dispatch_gate.enter(&state.db, generation)?;
            *active = Some(run);
            drop(active);
            state.tracker.started(id);
            message.retain_files();
            dispatch_line(&input.stdin, &payload)
        };
        if sent.is_err() {
            *input.run.lock().map_err(err)? = None;
            state.tracker.exited(id);
        }
        if session.parent_session.is_some() {
            notify_subsession(app, id);
        }
        sent
    })();
    if let Err(error) = &result {
        let outcome = runs::start_error_outcome(error);
        runs::record(app, |conn| runs::finish(conn, run, outcome).map_err(err));
    }
    result
}

#[tauri::command]
pub fn session_interrupt(app: AppHandle, state: State<AppState>, id: i64) -> CmdResult<()> {
    let session=open_session(&state,id)?;
    match session.engine.as_str() {
        "codex"=>crate::codex::interrupt(&app,&session.provider_session),
        "claude"=>state.claude.interrupt(id),
        _=>state.acp.interrupt_bounded(&app,id),
    }
}

/// Respuesta de permiso de Claude Code para una decisión del usuario.
fn permission(request: &Value, decision: &str) -> Value {
    match decision {
        "accept" => json!({ "behavior": "allow", "updatedInput": request["input"] }),
        "acceptForSession" => json!({
            "behavior": "allow",
            "updatedInput": request["input"],
            "updatedPermissions": [],
        }),
        "cancel" => json!({ "behavior": "deny", "message": "El usuario ha detenido la tarea", "interrupt": true }),
        _ => json!({ "behavior": "deny", "message": "El usuario ha rechazado esta acción" }),
    }
}

/// Fuente autoritativa de los permisos de Claude sin contestar de una sesión.
/// Es de solo lectura: contestar sigue pasando por `session_respond`.
#[tauri::command]
pub fn session_pending_permissions(state: State<AppState>, id: i64) -> Vec<Value> {
    let mut list = state.claude.pending_requests(id);
    list.extend(state.acp.pending_events(id));
    list
}

#[tauri::command]
pub fn session_respond(app: AppHandle, state: State<AppState>, request_id: String, decision: String) -> CmdResult<()> {
    if !DECISIONS.contains(&decision.as_str()) {
        return Err("decisión no válida".into());
    }
    let claimed = state.claude.pending.lock().map_err(err)?.remove(&request_id);
    let Some(claimed) = claimed else {
        return if state.acp.respond(&app, &request_id, &decision)? { Ok(()) } else { Err("esa petición ya no está pendiente".into()) };
    };
    let procs = state.claude.procs.lock().map_err(err)?;
    let p = procs.get(&claimed.session)
        .filter(|p| Arc::ptr_eq(&p.alive, &claimed.process) && p.alive.load(Ordering::SeqCst))
        .ok_or("el proceso que pidió el permiso ya no está en marcha")?;
    let sent=write_line(
        &p.input.stdin,
        &json!({ "type": "control_response", "response": { "subtype": "success",
            "request_id": claimed.provider_id, "response": permission(&claimed.request, &decision) } }),
    );
    drop(procs);
    if let Err(error)=sent {
        state.claude.pending.lock().map_err(err)?.insert(request_id,claimed);
        return Err(error);
    }
    if state.claude.pending_for(claimed.session) == 0 {
        runs::on_active(&app, claimed.session, |conn, run| runs::phase(conn, run, "running"));
        notify_subsession(&app, claimed.session);
    }
    Ok(())
}

fn claude_model(conn: &rusqlite::Connection, id: i64) -> CmdResult<Option<String>> {
    Ok(db::session_options(conn, id).map_err(err)?.get("model").and_then(Value::as_str).map(str::to_owned))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatOptions {
    models: Vec<ModelOption>,
    pinned_model: Option<String>,
}

#[tauri::command]
pub async fn claude_chat_options(app: AppHandle, id: i64) -> CmdResult<ChatOptions> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.chat_gate.lock().map_err(err)?;
        let session = open_session(&state, id)?;
        if session.engine != "claude" {
            return Err("la sesión no es de Claude Code".into());
        }
        let pinned_model = claude_model(&*state.db.lock().map_err(err)?, id)?;
        let models = state.claude.models.lock().map_err(err)?.clone();
        if models.is_empty() {
            state.claude.proc(&app, &session, None)?;
        }
        Ok(ChatOptions { models, pinned_model })
    }).await.map_err(err)?
}

/// Cambia una opción admitida por el proveedor de la sesión.
#[tauri::command]
pub async fn session_set_option(app: AppHandle, id: i64, key: String, value: String) -> CmdResult<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.chat_gate.lock().map_err(err)?;
        let session = open_session(&state, id)?;
        if session.engine == "claude" && key == "model" {
            let valid = value.is_empty() || state.claude.models.lock().map_err(err)?.iter().any(|m| m.id == value);
            if !valid {
                return Err("el modelo no está disponible".into());
            }
            let conn = state.db.lock().map_err(err)?;
            if runs::active(&conn, &runs::session_scope(id))?.is_some() {
                return Err("espera a que termine el turno".into());
            }
            db::update_session_option(&conn, id, &key, (!value.is_empty()).then_some(value.as_str())).map_err(err)?;
            return Ok(json!([]));
        }
        if session.engine == "claude" || session.engine == "codex" {
            return Err("la opción no pertenece a un proveedor ACP".into());
        }
        state.acp.set_option(&app, &state, &session, &key, &value)
    })
    .await
    .map_err(err)?
}

/// Renombra una sesión (título visible en el explorador y la conversación).
#[tauri::command]
pub async fn session_rename(app: AppHandle, id: i64, title: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let title = title.trim();
        let title = (!title.is_empty()).then_some(title);
        let conn = state.db.lock().map_err(err)?;
        if db::set_session_title(&conn, id, title).map_err(err)? == 0 {
            return Err("la sesión no existe".into());
        }
        let project: String = conn.query_row("SELECT project FROM sessions WHERE id = ?1", [id], |r| r.get(0)).map_err(err)?;
        drop(conn);
        let _ = app.emit("sessions-changed", json!({ "project": project, "focus": null }));
        Ok(())
    }).await.map_err(err)?
}

/// Cierra la sesión: termina el proceso y la quita de las pestañas. El
/// transcript sigue en Claude Code.
#[tauri::command]
pub async fn session_close(app: AppHandle, id: i64) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.chat_gate.lock().map_err(err)?;
        let session = open_session(&state, id)?;
        if crate::chat::is_project_pm(&*state.db.lock().map_err(err)?, id).map_err(err)? {
            return Err("cierra el Orquestador desde su pestaña".into());
        }
        if session.engine == "codex" && runs::session_active(&*state.db.lock().map_err(err)?, id).map_err(err)? {
            crate::codex::interrupt(&app, &session.provider_session)?;
        }
        state.claude.forget(id);
        state.acp.close(id)?;
        db::close_session(&*state.db.lock().map_err(err)?, id).map_err(err)?;
        tasks::changed(&app);
        Ok(())
    }).await.map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn h4_live_host_process_is_never_reused_for_a_sandbox_turn() {
        let vm = Some(("filigranas-a", "uuid-a"));
        assert_eq!(can_reuse(None, vm, false, true), Ok(false));
        assert!(can_reuse(None, vm, true, true).unwrap_err().starts_with("sandbox_process_mismatch"));
        assert_eq!(can_reuse(vm, None, false, true), Ok(false));
        assert_eq!(can_reuse(Some(("filigranas-a", "uuid-b")), vm, false, true), Ok(false));
        assert_eq!(can_reuse(vm, vm, false, true), Ok(true));
        assert_eq!(can_reuse(None, None, true, false), Ok(true));
        assert_eq!(can_reuse(None, None, false, false), Ok(false));
    }

    #[test]
    fn f34_direct_session_prompt_does_not_offer_delegation_it_cannot_use() {
        let prompt = system_prompt("Ana", false);
        // La exposición MCP y su manejador están reservados al PM (can_delegate = is_pm).
        assert!(!prompt.contains("`delegar`") && !prompt.contains("esperar_sesion"), "{prompt}");
        assert!(prompt.contains("Orquestador"));
    }

    #[test]
    fn live_requests_only_offers_answerable_permissions_of_that_session() {
        let mut pending = HashMap::new();
        let alive = Arc::new(AtomicBool::new(true));
        let dead = Arc::new(AtomicBool::new(false));
        let mut a = json!({ "request_id": "1", "request": { "tool_name": "Bash" } });
        let mut b = json!({ "request_id": "1", "request": { "tool_name": "Edit" } });
        let mut c = json!({ "request_id": "2", "request": { "tool_name": "Write" } });
        PermissionRequest::register(&mut pending, 10, &mut a, &alive).unwrap();
        PermissionRequest::register(&mut pending, 20, &mut b, &alive).unwrap();
        PermissionRequest::register(&mut pending, 10, &mut c, &dead).unwrap();

        let list = live_requests(&pending, 10);
        assert_eq!(list.len(), 1, "solo la petición viva de la sesión 10");
        assert_eq!(list[0]["type"], "control_request");
        assert_eq!(list[0]["request"]["tool_name"], "Bash");
        // El identificador es el del IDE: el mismo que `session_respond` espera.
        assert_eq!(list[0]["request_id"], a["request_id"]);
        assert!(live_requests(&pending, 99).is_empty());
    }

    #[test]
    fn permission_requests_keep_their_process_when_provider_ids_match() {
        let mut pending = HashMap::new();
        let first_process = Arc::new(AtomicBool::new(true));
        let second_process = Arc::new(AtomicBool::new(true));
        let mut first = json!({ "request_id": "1", "request": { "input": "first" } });
        let mut second = json!({ "request_id": "1", "request": { "input": "second" } });
        PermissionRequest::register(&mut pending, 10, &mut first, &first_process).unwrap();
        PermissionRequest::register(&mut pending, 20, &mut second, &second_process).unwrap();

        let first = pending.remove(first["request_id"].as_str().unwrap()).unwrap();
        let second = pending.remove(second["request_id"].as_str().unwrap()).unwrap();
        assert!(Arc::ptr_eq(&first.process, &first_process));
        assert!(Arc::ptr_eq(&second.process, &second_process));
        assert_eq!((first.session, first.provider_id.as_str(), &first.request["input"]), (10, "1", &json!("first")));
        assert_eq!((second.session, second.provider_id.as_str(), &second.request["input"]), (20, "1", &json!("second")));
    }


    #[test]
    fn history_keeps_user_and_assistant_messages() {
        let text = [
            r#"{"type":"summary","summary":"x"}"#,
            r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"<meta>"}}"#,
            r#"{"type":"user","message":{"role":"user","content":"hola"}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"buenas"}]}}"#,
            "no es json",
        ]
        .join("\n");
        let h = history_from(&text);
        assert_eq!(h.len(), 2);
        assert_eq!(h[0]["message"]["content"], json!("hola"));
        assert_eq!(h[1]["message"]["content"][0]["text"], json!("buenas"));
    }

    #[test]
    fn forwards_only_what_the_ui_paints() {
        assert!(forward(&json!({ "type": "assistant" })));
        assert!(forward(&json!({ "type": "system", "subtype": "init" })));
        assert!(!forward(&json!({ "type": "system", "subtype": "hook_started" })));
        assert!(forward(&json!({ "type": "stream_event", "event": { "type": "content_block_delta" } })));
        assert!(!forward(&json!({ "type": "stream_event", "event": { "type": "message_start" } })));
        assert!(!forward(&json!({ "type": "control_response" })));
    }

    #[test]
    fn permission_responses() {
        let req = json!({ "input": { "file_path": "a" }, "permission_suggestions": [{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }] });
        assert_eq!(permission(&req, "accept"), json!({ "behavior": "allow", "updatedInput": { "file_path": "a" } }));
        assert_eq!(permission(&req, "acceptForSession")["updatedPermissions"], json!([]));
        assert_eq!(permission(&req, "decline")["behavior"], json!("deny"));
        assert_eq!(permission(&req, "cancel")["interrupt"], json!(true));
    }

    /// Contra Claude Code real: gasta un turno corto. Comprueba que un
    /// permiso rechazado no crea el archivo y que la sesión se reanuda.
    /// `cargo test -- --ignored real_claude_permission`
    #[test]
    fn validate_effort_allows_real_opencode_variants_and_keeps_strict_check_for_other_engines() {
        for variant in ["default", "none", "deep_think", "low", "high", "max", "auto"] {
            assert!(validate_effort("opencode", Some(variant)).is_ok(), "opencode debe aceptar {variant}");
        }
        assert!(validate_effort("opencode", None).is_ok());

        let too_long = "a".repeat(65);
        for bad in ["", " ", "default ", "low high", "none\n", "bad\0val", too_long.as_str()] {
            assert_eq!(validate_effort("opencode", Some(bad)).unwrap_err(), "nivel de esfuerzo no válido", "opencode debe rechazar {bad:?}");
        }

        for engine in ["claude", "codex", "agy"] {
            for ok in ["low", "medium", "high", "xhigh", "max", "auto"] {
                assert!(validate_effort(engine, Some(ok)).is_ok(), "{engine} debe aceptar {ok}");
            }
            assert!(validate_effort(engine, None).is_ok());
            for bad in ["default", "none", "deep_think", ""] {
                assert_eq!(validate_effort(engine, Some(bad)).unwrap_err(), "nivel de esfuerzo no válido", "{engine} debe rechazar {bad:?}");
            }
        }
    }

    #[test]
    #[ignore]
    fn real_claude_permission() {
        let dir = std::env::temp_dir().join(format!("filigranas-claude-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let uuid = uuid::Uuid::new_v4().to_string();
        let run = |resume: bool, text: &str, decision: &str| -> Vec<Value> {
            let mut cmd = crate::cli::command("claude");
            cmd.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio", "--effort", "low"])
                .args([if resume { "--resume" } else { "--session-id" }, &uuid])
                .current_dir(&dir)
                .env("PATH", login_path().unwrap_or_default())
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
            let mut child = cmd.spawn().unwrap();
            let stdin = Mutex::new(Some(child.stdin.take().unwrap()));
            write_line(&stdin, &json!({ "type": "control_request", "request_id": "i", "request": { "subtype": "initialize" } })).unwrap();
            write_line(&stdin, &json!({ "type": "user", "message": { "role": "user", "content": text }, "parent_tool_use_id": null, "session_id": "" })).unwrap();
            let mut seen = Vec::new();
            for line in BufReader::new(child.stdout.take().unwrap()).lines() {
                let msg: Value = serde_json::from_str(&line.unwrap()).unwrap();
                if msg["type"] == json!("control_request") && msg.pointer("/request/subtype") == Some(&json!("can_use_tool")) {
                    let response = permission(&msg["request"], decision);
                    write_line(&stdin, &json!({ "type": "control_response", "response": { "subtype": "success", "request_id": msg["request_id"], "response": response } })).unwrap();
                }
                let done = msg["type"] == json!("result");
                seen.push(msg);
                if done {
                    break;
                }
            }
            let _ = child.kill();
            let _ = child.wait();
            seen
        };
        let first = run(false, "Crea el archivo hola.txt con el texto hola. Si no puedes, dilo en una frase.", "decline");
        assert!(first.iter().any(|m| m["type"] == json!("control_request")), "no pidió permiso");
        assert!(!dir.join("hola.txt").exists(), "creó el archivo pese a rechazarlo");
        assert!(transcript(&uuid).is_some(), "no hay transcript");
        let second = run(true, "¿Qué te pedí en el mensaje anterior? Responde en una frase y no uses herramientas.", "decline");
        let answer: String = second.iter().filter(|m| m["type"] == json!("result")).filter_map(|m| m["result"].as_str()).collect();
        assert!(answer.to_lowercase().contains("hola"), "no recuerda la conversación: {answer}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
