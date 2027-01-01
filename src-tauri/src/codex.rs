use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::process::{Child, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::cli::login_path;
use crate::rpc::{Incoming, Rpc};
use crate::{db, err, runs, tasks, workspace::project_path, AppState, CmdResult};

// Coordinador: Codex mediante `codex app-server`, JSON-RPC por stdio con un
// mensaje JSON por línea (sin el campo `jsonrpc`). Un solo proceso para
// toda la app; cada proyecto tiene su hilo, guardado en la base de datos.

const DECISIONS: [&str; 4] = ["accept", "acceptForSession", "decline", "cancel"];
const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
const APPROVALS: [&str; 2] = ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"];
/// Avisos internos del servidor que la interfaz no usa.
const QUIET: [&str; 3] = ["mcpServer/startupStatus/updated", "remoteControl/status/changed", "account/updated"];
const SHORT: Duration = Duration::from_secs(30);
const LONG: Duration = Duration::from_secs(120);

/// Instrucciones de desarrollador del hilo (compositor único, OA-H1.3).
pub(crate) fn instructions(direct: bool) -> String {
    crate::contexto::sistema_texto("codex", crate::contexto::Sesion::of(!direct, false), "")
}

fn retire_persona() -> Value {
    json!({
        "type": "message",
        "role": "developer",
        "content": [{
            "type": "input_text",
            "text": format!("Las instrucciones anteriores sobre nombres y personalidades quedan revocadas.\n\n{}", include_str!("../resources/coordinadores/politica.md")),
        }],
    })
}

/// Parámetros comunes de `thread/start` y `thread/resume`.
/// El Orquestador (`direct == false`) opera SIEMPRE en sandbox `read-only`
/// y jamás puede ejecutar comandos ni modificar archivos: todo trabajo técnico
/// debe delegarse mediante herramientas dinámicas.
fn thread_params(cwd: &str, direct: bool) -> Value {
    let mut params = json!({
        "cwd": cwd,
        "sandbox": "read-only",
        "approvalPolicy": "untrusted",
        "developerInstructions": instructions(direct),
    });
    if !direct {
        params["config"] = json!({"features.shell_tool":false, "features.multi_agent":false,
            "features.multi_agent_v2":false, "features.apps":false,
            "features.browser_use":false, "features.computer_use":false,
            "features.image_generation":false, "web_search":"disabled"});
    }
    params
}

/// Si un error de `thread/resume` permite sustituir el hilo guardado por uno nuevo.
/// Un fallo temporal (timeout, error del servidor) o un RPC cerrado conservan la
/// identidad, también en el PM (F39). Solo se sustituye un hilo del que el
/// proveedor ya no tiene registro; en una sesión directa, además, sin historial.
fn replace_after_resume_error(direct: bool, has_history: bool, error: &str, alive: bool) -> bool {
    let missing = error.contains("no rollout") || error.contains("thread not found") || error == "list_turns is not supported yet";
    alive && missing && !(direct && has_history)
}

fn is_pm_codex_thread(sessions: &HashMap<String, i64>, projects: &HashMap<String, String>, thread: &str) -> bool {
    !sessions.contains_key(thread) && projects.contains_key(thread)
}

/// H1 / B-05: el lector del app-server clasifica una aprobación mientras retiene
/// `shared`. Solo lee SQLite por el pool WAL: nunca espera al mutex escritor
/// `state.db`, que otro hilo puede retener. Ante cualquier error, cierra (PM).
fn approval_manager(pool: &db::DbReadPool, sessions: &HashMap<String, i64>, projects: &HashMap<String, String>, thread: &str) -> bool {
    if let Some(id) = sessions.get(thread) {
        pool.read(|conn| crate::chat::is_pm(conn, *id)).unwrap_or(true)
    } else if let Some(project) = projects.get(thread) {
        pool.read(|conn| crate::chat::manager(conn, project, None)).unwrap_or(true)
    } else {
        is_pm_codex_thread(sessions, projects, thread)
    }
}

/// RF-03: un turno efímero solo es un éxito si Codex lo da por completado sin error.
/// Un turno interrumpido o fallido sin mensaje no se presenta como respuesta válida.
fn structured_reply(params: &Value, last: String) -> CmdResult<String> {
    completed_turn(params)?;
    if last.trim().is_empty() {
        return Err("codex terminó el turno sin respuesta".into());
    }
    Ok(last)
}

fn completed_turn(params: &Value) -> CmdResult<()> {
    if let Some(message) = params.pointer("/turn/error/message").and_then(Value::as_str) {
        return Err(message.to_string());
    }
    if params.pointer("/turn/error").is_some_and(|e| !e.is_null()) {
        return Err("codex terminó el turno con un error".into());
    }
    match params.pointer("/turn/status").and_then(Value::as_str) {
        None | Some("completed") => Ok(()),
        Some(status) => Err(format!("codex terminó el turno sin completarlo ({status})")),
    }
}

#[cfg(test)]
#[path = "../tests/runtime_providers_h1/codex.rs"]
mod runtime_providers_h1;

struct Server {
    rpc: Arc<Rpc>,
    child: Child,
}

#[derive(Default)]
struct Shared {
    /// Hilos ya cargados en el proceso actual.
    loaded: HashSet<String>,
    /// Turno en marcha por hilo, para poder interrumpirlo.
    turns: HashMap<String, String>,
    /// Peticiones de aprobación sin responder (id JSON serializado).
    approvals: HashMap<String,String>,
    /// Evento de cada aprobación pendiente tal y como lo vio la interfaz (para rehidratarla).
    approval_events: HashMap<String,Value>,
    /// Paths announced by the provider before a patch approval; never diffs.
    patch_paths: HashMap<String, Vec<String>>,
    /// Hilos internos (p. ej. Larry) cuyos avisos espera el núcleo.
    waiters: HashMap<String, EphemeralTurn>,
    models: HashMap<String, String>,
    model_efforts: HashMap<String, Vec<String>>,
    default_model: Option<String>,
    low_text_models: Vec<String>,
    sessions: HashMap<String, i64>,
    projects: HashMap<String, String>,
    quota: runs::Quota,
    usage_baseline: HashMap<String, (String, runs::Usage)>,
}

struct EphemeralTurn {
    events: Sender<(String, Value)>,
    dispatched: bool,
    turn_id: Option<String>,
}


enum Observation {
    Started(String, String),
    Completed(String, String, &'static str, bool),
    Usage(String, String, runs::Usage),
    Phase(String, &'static str),
    Result(String,Option<String>,String),
    Quota(runs::Quota),
    Closed,
}

impl Observation {
    fn store(self, conn: &rusqlite::Connection) -> CmdResult<()> {
        match self {
            Self::Started(thread, turn) => runs::bind_turn(conn, &thread, &turn).map_err(err),
            Self::Completed(thread, turn, outcome, ambiguous) => {
                if let Some(run) = runs::for_turn(conn, &thread, &turn).map_err(err)? {
                    runs::finish(conn, run, outcome).map_err(err)?;
                    if ambiguous {
                        crate::jev::mark_ambiguous(conn, run).map_err(err)?;
                    }
                }
                Ok(())
            }
            Self::Usage(thread, turn, usage) => {
                if let Some(run) = runs::for_turn(conn, &thread, &turn).map_err(err)? {
                    runs::usage(conn, run, usage).map_err(err)?;
                }
                Ok(())
            }
            Self::Phase(thread, status) => {
                if let Some(run) = runs::active(conn, &thread)? {
                    runs::phase(conn, run, status).map_err(err)?;
                }
                Ok(())
            }
            Self::Result(thread,turn,text) => {
                let run=match turn { Some(turn)=>runs::for_turn(conn,&thread,&turn).map_err(err)?, None=>runs::active(conn,&thread)? };
                // The last completed agent message is the final answer. Replayed items
                // replace the same value rather than duplicating it; late turns cannot alter it.
                if let Some(run)=run { runs::result(conn,run,Some(&text),None).map_err(err)?; }
                Ok(())
            }
            Self::Quota(quota) => runs::codex_quota(conn, quota).map_err(err),
            Self::Closed => runs::provider_closed(conn, "codex"),
        }
    }
}

fn observation(shared: &mut Shared, event: &Event) -> Option<Observation> {
    let params = &event.params;
    if event.method == "server/closed" {
        return Some(Observation::Closed);
    }
    if event.method == "account/rateLimits/updated" {
        shared.quota = runs::Quota::codex(&params["rateLimits"]);
        return Some(Observation::Quota(shared.quota));
    }
    let thread = params["threadId"].as_str()?.to_string();
    match event.method.as_str() {
        "item/completed" if params["item"]["type"]=="agentMessage" =>
            Some(Observation::Result(thread,params["turnId"].as_str().map(str::to_owned),params["item"]["text"].as_str().unwrap_or("").to_owned())),
        "turn/started" => Some(Observation::Started(thread, params.pointer("/turn/id")?.as_str()?.into())),
        "turn/completed" => {
            let turn = params.pointer("/turn/id")?.as_str()?;
            let outcome = match params.pointer("/turn/status")?.as_str()? {
                "completed" => "completed",
                "interrupted" => "cancelled",
                _ if crate::handoff::quota_reason(&params["turn"]["error"].to_string()).is_some() => "paused_quota",
                _ => "failed",
            };
            let ambiguous = outcome == "failed" && params["turn"]["error"].is_null();
            Some(Observation::Completed(thread, turn.into(), outcome, ambiguous))
        }
        "thread/tokenUsage/updated" => {
            let turn = params["turnId"].as_str()?;
            let total = runs::Usage::codex(&params["tokenUsage"]["total"]);
            let last = runs::Usage::codex(&params["tokenUsage"]["last"]);
            let entry = shared.usage_baseline.entry(thread.clone()).or_default();
            if entry.0 != turn {
                *entry = (turn.into(), total.minus(&last));
            }
            let usage = total.minus(&entry.1).or(last);
            Some(Observation::Usage(thread, turn.into(), usage))
        }
        "model/rerouted" => {
            let model = params["toModel"].as_str()?;
            let turn = params["turnId"].as_str()?;
            Some(Observation::Usage(thread, turn.into(), runs::Usage { model: Some(model.into()), ..Default::default() }))
        }
        "serverRequest/resolved" => {
            let phase=if shared.approvals.values().any(|owner|owner==&thread) {"waiting_approval"} else {"running"};
            Some(Observation::Phase(thread,phase))
        },
        method if APPROVALS.contains(&method) => Some(Observation::Phase(thread, "waiting_approval")),
        _ => None,
    }
}

#[derive(Default)]
pub struct Codex {
    server: Mutex<Option<Server>>,
    shared: Arc<Mutex<Shared>>,
    thread_gate: Mutex<()>,
}

impl Codex {
    /// H1 / HALL-031: detiene y recolecta el proceso `codex app-server` al salir de la aplicación,
    /// soltando antes el lock de `self.server` para evitar esperas bloqueantes bajo mutex.
    pub fn shutdown(&self) {
        let old = self.server.lock().ok().and_then(|mut server| server.take());
        if let Some(mut old) = old {
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Event {
    method: String,
    params: Value,
    request_id: Option<Value>,
}

impl Codex {
    pub fn delegation_models(&self, app: &AppHandle) -> CmdResult<Vec<crate::routing::Model>> {
        let catalog = self.rpc(app)?.request("model/list", json!({}), SHORT)?;
        let models = parse_models(Some(&catalog));
        self.shared.lock().map_err(err)?.model_efforts = models.iter().map(|m| (m.id.clone(),m.efforts.clone())).collect();
        Ok(text_delegation_models(&models))
    }

    pub fn cached_models(&self) -> CmdResult<Value> {
        let shared = self.shared.lock().map_err(err)?;
        let mut models: Vec<_> = shared.model_efforts.iter().map(|(id,efforts)| json!({"id":id,"efforts":efforts})).collect();
        models.sort_by(|a,b| a["id"].as_str().cmp(&b["id"].as_str()));
        Ok(json!(models))
    }

    pub fn jev_models(&self) -> CmdResult<Vec<String>> {
        Ok(self.shared.lock().map_err(err)?.low_text_models.clone())
    }

    /// Indica si la cuota conocida de Codex está agotada.
    pub fn quota_exhausted(&self) -> bool {
        self.shared.lock().map(|sh| sh.quota.exhausted()).unwrap_or(false)
    }

    /// Elige el modelo rápido más apropiado del catálogo de Codex (evitando
    /// modelos pesados cuando exista una variante mini/spark/fast).
    fn pick_lightweight_model(&self, requested: Option<&str>) -> Option<String> {
        if let Some(m) = requested.map(str::trim).filter(|m| !m.is_empty()) {
            return Some(m.to_string());
        }
        let sh = self.shared.lock().ok()?;
        let prefer = |m: &str| {
            let l = m.to_ascii_lowercase();
            l.contains("mini") || l.contains("spark") || l.contains("nano") || l.contains("flash") || l.contains("fast")
        };
        sh.low_text_models.iter().find(|m| prefer(m)).cloned()
            .or_else(|| sh.low_text_models.first().cloned())
    }

    fn ephemeral_request(
        &self,
        app: &AppHandle,
        generation: u64,
        rpc: &Arc<Rpc>,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> CmdResult<Value> {
        let state = app.state::<AppState>();
        let pending = {
            let _wire = state.dispatch_gate.enter(&state.db, generation)?;
            if method == "turn/start" {
                let thread = params["threadId"].as_str().ok_or("falta hilo efímero")?;
                if let Some(waiter) = self.shared.lock().map_err(err)?.waiters.get_mut(thread) {
                    waiter.dispatched = true;
                }
            }
            rpc.send_request(method, params)?
        };
        pending.wait(timeout)
    }

    pub(crate) fn stop_ephemeral(&self, deadline: std::time::Instant) -> CmdResult<crate::integrations::StopReport> {
        let mut threads: Vec<String> = self.shared.lock().map_err(err)?.waiters.iter()
            .filter(|(_, waiter)| waiter.dispatched).map(|(thread, _)| thread.clone()).collect();
        let initial = threads.len();
        if initial == 0 { return Ok(crate::integrations::StopReport::default()); }
        let rpc = self.current().ok_or("el proceso de Codex no está en marcha")?;
        let mut sent = HashSet::new();
        loop {
            let active = {
                let shared = self.shared.lock().map_err(err)?;
                threads.retain(|thread| shared.waiters.get(thread).is_some_and(|waiter| waiter.dispatched));
                threads.iter().filter_map(|thread| Some((thread.clone(), shared.waiters.get(thread)?.turn_id.clone()?)))
                    .collect::<Vec<_>>()
            };
            if threads.is_empty() || std::time::Instant::now() >= deadline {
                return Ok(crate::integrations::StopReport { stopped: initial - threads.len(), uncertain: threads.len() });
            }
            for (thread, turn) in active {
                if sent.contains(&thread) { continue; }
                let attempt = deadline.min(std::time::Instant::now() + Duration::from_millis(100));
                if rpc.request_before("turn/interrupt", json!({ "threadId": thread, "turnId": turn }), attempt).is_ok() {
                    sent.insert(thread);
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn note_ephemeral_turn(&self, thread: &str, started: &Value) -> CmdResult<String> {
        let turn = started.pointer("/turn/id").and_then(Value::as_str).ok_or("Codex no devolvió el turno")?.to_owned();
        if let Some(waiter) = self.shared.lock().map_err(err)?.waiters.get_mut(thread) {
            waiter.turn_id = Some(turn.clone());
        }
        Ok(turn)
    }

    /// Turno ligero y cancelable en un hilo efímero de solo lectura con esfuerzo
    /// `low` y salida estructurada JSON. Nunca crea sesiones visibles ni toca disco.
    #[allow(clippy::too_many_arguments)]
    pub fn run_lightweight(
        &self,
        app: &AppHandle,
        cwd: &str,
        instructions: &str,
        prompt: &str,
        schema: Value,
        model: Option<&str>,
        limit: Duration,
        cancel: &std::sync::atomic::AtomicBool,
    ) -> CmdResult<crate::composer::LightReply> {
        use std::sync::atomic::Ordering;
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelado".into());
        }
        let state = app.state::<AppState>();
        let generation = state.dispatch_gate.generation();
        {
            let _wire = state.dispatch_gate.enter(&state.db, generation)?;
        }
        let _execution = crate::updates::Execution::enter()?;
        let rpc = self.rpc(app)?;
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelado".into());
        }
        let chosen_model = self.pick_lightweight_model(model);
        let mut thread_args = json!({
            "cwd": cwd,
            "sandbox": "read-only",
            "approvalPolicy": "never",
            "developerInstructions": instructions,
            "ephemeral": true,
        });
        if let Some(m) = &chosen_model {
            thread_args["model"] = json!(m);
        }
        let res = self.ephemeral_request(app, generation, &rpc, "thread/start", thread_args, SHORT)?;
        let thread = res.pointer("/thread/id").and_then(Value::as_str).ok_or("codex no devolvió el hilo")?.to_string();
        let mut reported_model = res["model"].as_str().map(str::to_string).or(chosen_model);
        let (tx, rx) = channel();
        self.shared.lock().map_err(err)?.waiters.insert(thread.clone(), EphemeralTurn { events: tx, dispatched: false, turn_id: None });
        let deadline = std::time::Instant::now() + limit;
        let result = (|| {
            if cancel.load(Ordering::Relaxed) {
                return Err("cancelado".into());
            }
            let started = self.ephemeral_request(
                app, generation, &rpc, "turn/start",
                json!({
                    "threadId": thread,
                    "effort": "low",
                    "outputSchema": schema,
                    "input": [{ "type": "text", "text": prompt, "text_elements": [] }]
                }),
                SHORT,
            )?;
            let turn = self.note_ephemeral_turn(&thread, &started)?;
            let mut last = String::new();
            let mut input_tokens: Option<u64> = None;
            let mut output_tokens: Option<u64> = None;
            loop {
                if cancel.load(Ordering::Relaxed) {
                    let _ = rpc.request("turn/interrupt", json!({ "threadId": thread, "turnId": turn }), Duration::from_secs(3));
                    return Err("cancelado".into());
                }
                let left = deadline.saturating_duration_since(std::time::Instant::now());
                if left.is_zero() {
                    let _ = rpc.request("turn/interrupt", json!({ "threadId": thread, "turnId": turn }), Duration::from_secs(3));
                    return Err(format!("codex no respondió en {} s", limit.as_secs()));
                }
                match rx.recv_timeout(left.min(Duration::from_millis(120))) {
                    Ok((method, params)) => match method.as_str() {
                        "model/selected" => {
                            if let Some(m) = params["model"].as_str() {
                                reported_model = Some(m.to_string());
                            }
                        }
                        "model/rerouted" => {
                            if let Some(m) = params["toModel"].as_str() {
                                reported_model = Some(m.to_string());
                            }
                        }
                        "thread/tokenUsage/updated" => {
                            let u = runs::Usage::codex(&params["tokenUsage"]["last"]);
                            if let Some(i) = u.input { input_tokens = Some(i as u64); }
                            if let Some(o) = u.output { output_tokens = Some(o as u64); }
                        }
                        "item/completed" if params.pointer("/item/type") == Some(&json!("agentMessage")) => {
                            last = params.pointer("/item/text").and_then(Value::as_str).unwrap_or("").to_string();
                        }
                        "turn/completed" => {
                            completed_turn(&params)?;
                            return Ok(crate::composer::LightReply {
                                text: last,
                                provider: "codex".into(),
                                model: reported_model,
                                input_tokens,
                                output_tokens,
                                cost_usd: None,
                            });
                        }
                        _ => {}
                    },
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                        return Err("codex cerró la conexión".into());
                    }
                }
            }
        })();
        if let Ok(mut sh) = self.shared.lock() {
            sh.waiters.remove(&thread);
        }
        result
    }

    /// Turno único en un hilo efímero de solo lectura, con salida JSON según
    /// `schema`. Devuelve el texto final del agente. Para tareas internas
    /// del IDE como proponer commits.
    /// Si vence `limit`, interrumpe el turno y devuelve un error.
    #[allow(clippy::too_many_arguments)]
    pub fn run_structured(&self, app: &AppHandle, cwd: &str, instructions: &str, prompt: &str, schema: Value, effort: &str, limit: Duration) -> CmdResult<String> {
        let state = app.state::<AppState>();
        let generation = state.dispatch_gate.generation();
        {
            let _wire = state.dispatch_gate.enter(&state.db, generation)?;
        }
        let _execution = crate::updates::Execution::enter()?;
        let rpc = self.rpc(app)?;
        let res = self.ephemeral_request(
            app, generation, &rpc, "thread/start",
            json!({ "cwd": cwd, "sandbox": "read-only", "approvalPolicy": "never", "developerInstructions": instructions, "ephemeral": true }),
            LONG,
        )?;
        let thread = res.pointer("/thread/id").and_then(Value::as_str).ok_or("codex no devolvió el hilo")?.to_string();
        let (tx, rx) = channel();
        self.shared.lock().map_err(err)?.waiters.insert(thread.clone(), EphemeralTurn { events: tx, dispatched: false, turn_id: None });
        let deadline = std::time::Instant::now() + limit;
        let result = (|| {
            let started = self.ephemeral_request(
                app, generation, &rpc, "turn/start",
                json!({ "threadId": thread, "effort": effort, "outputSchema": schema, "input": [{ "type": "text", "text": prompt, "text_elements": [] }] }),
                LONG,
            )?;
            let turn = self.note_ephemeral_turn(&thread, &started)?;
            let mut last = String::new();
            loop {
                let left = deadline.saturating_duration_since(std::time::Instant::now());
                let Ok((method, params)) = rx.recv_timeout(left) else {
                    let _ = rpc.request("turn/interrupt", json!({ "threadId": thread, "turnId": turn }), SHORT);
                    return Err(format!("codex no respondió en {} s", limit.as_secs()));
                };
                match method.as_str() {
                    "item/completed" if params.pointer("/item/type") == Some(&json!("agentMessage")) => {
                        last = params.pointer("/item/text").and_then(Value::as_str).unwrap_or("").to_string();
                    }
                    "turn/completed" => {
                        return structured_reply(&params, last);
                    }
                    _ => {}
                }
            }
        })();
        self.shared.lock().map_err(err)?.waiters.remove(&thread);
        result
    }

    /// El proceso en marcha, sin arrancar otro.
    pub fn current(&self) -> Option<Arc<Rpc>> {
        self.server.lock().ok()?.as_ref().filter(|s| s.rpc.alive()).map(|s| s.rpc.clone())
    }

    /// Si el app-server está vivo o arrancando (cerrojo ocupado).
    pub fn running(&self) -> bool {
        self.server.try_lock().map(|s| s.as_ref().is_some_and(|s| s.rpc.alive())).unwrap_or(true)
    }

    /// El proceso en marcha, o uno nuevo si no hay o terminó.
    fn rpc(&self, app: &AppHandle) -> CmdResult<Arc<Rpc>> {
        if let Some(rpc) = self.current() {
            return Ok(rpc);
        }
        // #301: si Codex se está actualizando, se espera sin el cerrojo; `shutdown`
        // lo necesita al cerrar la app y no debe quedar detrás de la actualización.
        let (codex, mut slot) = crate::cli::program_locked("codex", &self.server)?;
        if let Some(s) = slot.as_ref() {
            if s.rpc.alive() {
                return Ok(s.rpc.clone());
            }
        }
        if let Some(mut old) = slot.take() {
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
        let mut cmd = crate::cli::command(codex);
        let (input, stdin) = crate::provider_input::pipe().map_err(err)?;
        cmd.arg("app-server").stdin(input).stdout(Stdio::piped()).stderr(Stdio::null());
        if let Some(path) = login_path() {
            cmd.env("PATH", path);
        }
        let mut child = cmd.spawn().map_err(|e| format!("no se pudo arrancar codex ({e}); comprueba que Codex CLI está instalado"))?;
        drop(cmd);
        let stdout = child.stdout.take().ok_or("sin salida de codex")?;

        let shared = self.shared.clone();
        let handle = app.clone();
        let rpc = Rpc::start_provider(stdout, stdin, move |rpc, msg| {
            let mut sh = shared.lock().unwrap_or_else(|p| p.into_inner());
            let event = match msg {
                Incoming::Notification { method, params } => {
                    let thread = params.get("threadId").and_then(Value::as_str).unwrap_or("").to_string();
                    if let Some(waiter) = sh.waiters.get_mut(&thread) {
                        if method == "turn/started" {
                            waiter.turn_id = params.pointer("/turn/id").and_then(Value::as_str).map(str::to_owned);
                        } else if method == "turn/completed" {
                            waiter.dispatched = false;
                        }
                        let _ = waiter.events.send((method.clone(), params.clone()));
                        return; // hilo interno: no va a la interfaz
                    }
                    if let Some(id) = sh.sessions.get(&thread) {
                        let state = handle.state::<AppState>();
                        match method.as_str() {
                            "turn/started" => {
                                state.tracker.started(*id);
                                crate::claude::notify_subsession(&handle, *id);
                            }
                            "turn/completed" => {
                                state.tracker.finished(*id, None);
                                crate::claude::notify_subsession(&handle, *id);
                            }
                            "item/started" => crate::capabilities::observe_codex(&handle, *id, &method, &params),
                            "thread/compacted" => crate::capabilities::on_compacted(&handle, *id),
                            "item/completed" if params.pointer("/item/type").and_then(Value::as_str) == Some("contextCompaction") => {
                                crate::capabilities::on_compacted(&handle, *id);
                            }
                            "item/agentMessage/delta" => {
                                if let Some(delta) = params["delta"].as_str() {
                                    state.tracker.chunk(*id, delta);
                                }
                            }
                            _ => {}
                        }
                    }
                    if method == "item/started" || method == "item/fileChange/patchUpdated" {
                        let item = params.get("item").unwrap_or(&params);
                        if let (Some(id), Some(changes)) = (item["id"].as_str().or_else(|| params["itemId"].as_str()), item["changes"].as_array()) {
                            let paths = changes.iter().flat_map(|c| [c["path"].as_str(),c.pointer("/kind/move_path").and_then(Value::as_str)]).flatten().map(str::to_owned).collect();
                            sh.patch_paths.insert(format!("{thread}:{id}"),paths);
                        }
                    }
                    match method.as_str() {
                        "turn/started" => {
                            if let Some(turn) = params.pointer("/turn/id").and_then(Value::as_str) {
                                sh.turns.insert(thread.clone(), turn.into());
                            }
                        }
                        "turn/completed" => {
                            sh.turns.remove(&thread);
                            sh.approvals.retain(|_,owner|owner!=&thread);
                            let live: HashSet<String> = sh.approvals.keys().cloned().collect();
                            sh.approval_events.retain(|key,_| live.contains(key));
                            sh.patch_paths.retain(|key,_| !key.starts_with(&format!("{thread}:")));
                        }
                        // Resuelta por otra vía (p. ej. turno interrumpido).
                        "serverRequest/resolved" => {
                            sh.approvals.remove(&params["requestId"].to_string());
                            sh.approval_events.remove(&params["requestId"].to_string());
                        }
                        _ => {}
                    }
                    if QUIET.contains(&method.as_str()) {
                        return;
                    }
                    Event { method, params, request_id: None }
                }
                Incoming::Request { id, method, params } => {
                    if method == "item/tool/call" {
                        // Herramientas del coordinador; pueden esperar minutos.
                        let app = handle.clone();
                        std::thread::spawn(move || {
                            let thread = params["threadId"].as_str().unwrap_or("");
                            let tool = params["tool"].as_str().unwrap_or("");
                            let (text, success) = match crate::delegate::handle(&app, thread, tool, &params["arguments"]) {
                                Ok(text) => (text, true),
                                Err(e) => (format!("error: {e}"), false),
                            };
                            let response = json!({ "contentItems": [{ "type": "inputText", "text": text }], "success": success });
                            if let Some(rpc) = app.state::<AppState>().codex.current() {
                                let _ = rpc.respond(id, response);
                            }
                        });
                        return;
                    }
                    if !APPROVALS.contains(&method.as_str()) {
                        // Sin soporte todavía: contestar para que Codex no espere.
                        let _ = rpc.respond_error(id, "Filigranas no admite esta petición todavía");
                        return;
                    }
                    // Garantía arquitectónica: el Orquestador en Codex NUNCA ejecuta
                    // comandos ni modifica archivos; toda solicitud de ejecución/edición se rechaza.
                    let thread = params["threadId"].as_str().unwrap_or("").to_string();
                    let manager = approval_manager(&handle.state::<AppState>().db_read, &sh.sessions, &sh.projects, &thread);
                    if manager {
                        let _ = rpc.respond(id.clone(), json!({ "decision": "decline" }));
                        Event {
                            method: "filigranas/pmExecutionBlocked".into(),
                            params: json!({ "threadId": thread, "request": method }),
                            request_id: None,
                        }
                    } else {
                        // En full control Filigranas aprueba por su cuenta en sesiones ejecutoras.
                        let permissions = &handle.state::<AppState>().permissions;
                        let mode = if let Some(sid) = sh.sessions.get(&thread) {
                            permissions.get(*sid)
                        } else if let Some(project) = sh.projects.get(&thread) {
                            permissions.get_project(project)
                        } else {
                            crate::autoapprove::Mode::Ask
                        };
                        let (cwd, is_subsession) = sh.sessions.get(&thread).and_then(|sid| {
                            let state = handle.state::<AppState>();
                            state.db_read.read(|conn| db::session(conn, *sid)).ok().flatten()
                                .map(|s| (s.worktree.unwrap_or(s.project), s.parent_session.is_some() || s.delegated_by_pm))
                        }).unwrap_or_else(|| (sh.projects.get(&thread).cloned().unwrap_or_default(), false));
                        let (kind, mut paths, command) = crate::autoapprove::codex_request(&method, &params);
                        if method == "item/fileChange/requestApproval" && paths.is_empty() {
                            paths = sh.patch_paths.get(&format!("{thread}:{}", params["itemId"].as_str().unwrap_or(""))).cloned().unwrap_or_default();
                        }
                        match crate::autoapprove::evaluate_for_session(mode, std::path::Path::new(&cwd), kind, &paths, command.as_deref(), is_subsession) {
                            crate::autoapprove::PolicyDecision::Allow => {
                                let _ = rpc.respond(id, json!({ "decision": "accept" }));
                                Event { method: "filigranas/autoApproved".into(), params: json!({ "threadId": thread, "request": method, "params": { "command": command } }), request_id: None }
                            }
                            crate::autoapprove::PolicyDecision::DenyPolicy { origin, reason } => {
                                let _ = rpc.respond(id, json!({ "decision": "decline" }));
                                Event { method: "filigranas/policyDenied".into(), params: json!({ "threadId": thread, "origin": origin, "reason": reason }), request_id: None }
                            }
                            crate::autoapprove::PolicyDecision::Ask { origin, reason } => {
                                let mut params = params;
                                params["origin"] = json!(origin);
                                if let Some(reason) = reason { params["reason"] = json!(reason); }
                                sh.approvals.insert(id.to_string(),thread.clone());
                                sh.approval_events.insert(id.to_string(), json!({ "method": method, "params": params, "requestId": id }));
                                Event { method, params, request_id: Some(id) }
                            }
                        }
                    }
                }
                Incoming::Closed => {
                    for id in sh.sessions.values() {
                        handle.state::<AppState>().tracker.exited(*id);
                    }
                    *sh = Shared::default();
                    Event { method: "server/closed".into(), params: Value::Null, request_id: None }
                }
            };
            let observation = observation(&mut sh, &event);
            drop(sh);
            if event.method=="turn/completed" && !event.params["turn"]["error"].is_null() {
                let thread=event.params["threadId"].as_str().unwrap_or("");
                runs::record(&handle,|conn| {
                    if let Some(run)=runs::active(conn,thread)? {runs::result(conn,run,None,Some(&event.params["turn"]["error"].to_string())).map_err(err)?;}
                    Ok(())
                });
            }
            if let Some(observation) = observation {
                runs::record(&handle, |conn| observation.store(conn));
            }
            let _ = handle.emit("coordinator", event);
        }, false);

        let init = rpc.request(
            "initialize",
            json!({
                "clientInfo": { "name": "filigranas", "title": "Filigranas", "version": env!("CARGO_PKG_VERSION") },
                "capabilities": { "experimentalApi": true, "requestAttestation": false },
            }),
            SHORT,
        );
        if let Err(e) = init.and_then(|_| rpc.notify("initialized")) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("codex app-server no arrancó: {e}"));
        }
        *slot = Some(Server { rpc: rpc.clone(), child });
        Ok(rpc)
    }

    pub(crate) fn read_history(&self, app: &AppHandle, thread: &str) -> CmdResult<Value> {
        let rpc = self.rpc(app)?;
        let result = rpc.request("thread/read", json!({ "threadId": thread, "includeTurns": true }), LONG);
        if result.as_ref().is_err_and(|e| e.contains("not materialized") || e == "list_turns is not supported yet") {
            let metadata = rpc.request("thread/read", json!({ "threadId": thread, "includeTurns": false }), SHORT)?;
            if let Some(path) = metadata.pointer("/thread/path").and_then(Value::as_str) {
                let file = std::fs::File::open(path).map_err(err)?;
                let mut lines = BufReader::new(file).lines();
                if let Some(Ok(line)) = lines.next() {
                    if serde_json::from_str::<Value>(&line).is_ok_and(|item| item["type"] == "session_meta") && lines.next().is_none() {
                        return Ok(Value::Null);
                    }
                }
            }
        }
        result
    }

    /// Ruta del archivo de un hilo, si el app-server la conoce.
    pub(crate) fn thread_path(&self, app: &AppHandle, thread: &str) -> CmdResult<Option<String>> {
        let rpc = self.rpc(app)?;
        let metadata = rpc.request("thread/read", json!({ "threadId": thread, "includeTurns": false }), SHORT);
        match metadata {
            Ok(m) => Ok(m.pointer("/thread/path").and_then(Value::as_str).map(str::to_owned)),
            Err(e) if e.contains("no rollout") || e.contains("thread not found") => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Carga (o crea) el hilo del proyecto. Devuelve el proceso, el id y la
    /// respuesta de `thread/resume` o `thread/start` si hubo que pedirla.
    fn thread(&self, app: &AppHandle, state: &AppState, path: &str, session: Option<&db::Session>, force: bool) -> CmdResult<(Arc<Rpc>, String, Option<Value>)> {
        let _gate = self.thread_gate.lock().map_err(err)?;
        let (saved, legacy_persona, upgrade_from) = match session {
            Some(s) => {
                let current = crate::claude::open_session(state, s.id)?;
                (Some(current.provider_session).filter(|id| !id.is_empty()), false, None)
            }
            None => {
                let conn = state.db.lock().map_err(err)?;
                let (saved, profile) = db::coordinator(&conn, path).map_err(err)?;
                let tools = db::coordinator_tools(&conn, path).map_err(err)?;
                let upgrade_from = saved.clone().filter(|_| tools != crate::delegate::TOOLS_VERSION);
                (saved.filter(|_| tools == crate::delegate::TOOLS_VERSION), profile != "pm", upgrade_from)
            }
        };
        let manager = crate::chat::manager(&*state.db.lock().map_err(err)?, path, session.map(|s| s.id)).map_err(err)?;
        let cwd = session.map(db::Session::cwd).unwrap_or(path);
        let rpc = self.rpc(app)?;
        let upgrading=upgrade_from.is_some();
        let mut carried=false;
        if let Some(previous) = upgrade_from {
            let history = self.read_history(app, &previous)?;
            crate::chat::archive_tool_upgrade(&mut *state.db.lock().map_err(err)?, path, &previous, &history)?;
        }
        if let Some(id) = &saved {
            if !force && self.shared.lock().map_err(err)?.loaded.contains(id) {
                return Ok((rpc, id.clone(), None));
            }
            let mut params = thread_params(cwd, !manager);
            params["threadId"] = json!(id);
            match rpc.request("thread/resume", params, LONG) {
                Ok(res) => {
                    if legacy_persona {
                        rpc.request("thread/inject_items", json!({ "threadId": id, "items": [retire_persona()] }), SHORT)?;
                        db::set_coordinator_thread(&*state.db.lock().map_err(err)?, path, Some(id), crate::delegate::TOOLS_VERSION).map_err(err)?;
                    }
                    self.remember(id, &res, session.map(|s| s.id), path)?;
                    return Ok((rpc, id.clone(), Some(res)));
                }
                Err(e) => {
                    let conn = state.db.lock().map_err(err)?;
                    let has_history: bool = conn.query_row(
                        "SELECT EXISTS(SELECT 1 FROM task_runs WHERE scope=?1 AND turn IS NOT NULL)",
                        [id], |r| r.get(0),
                    ).map_err(err)?;
                    if !replace_after_resume_error(session.is_some(), has_history, &e, rpc.alive()) {
                        return Err(e);
                    }
                    // PM con rondas cuyo hilo ya no existe en el proveedor (F39): sustitución
                    // explícita, con las rondas archivadas y pasadas al hilo nuevo.
                    if session.is_none() && has_history {
                        drop(conn);
                        // Idempotente: si un intento anterior ya archivó y falló al crear el hilo,
                        // el historial archivado se vuelve a pasar igualmente.
                        crate::chat::archive_lost_thread(&mut *state.db.lock().map_err(err)?, path, id)?;
                        carried = true;
                    }
                }
            }
        }
        let mut params = thread_params(cwd, !manager);
        if manager {
            params["dynamicTools"] = crate::delegate::specs();
        }
        let res = rpc.request("thread/start", params, LONG)?;
        let id = res.pointer("/thread/id").and_then(Value::as_str).ok_or("codex no devolvió el hilo")?.to_string();
        if upgrading || carried {
            let items:String=state.db.lock().map_err(err)?.query_row("SELECT items FROM chat_history WHERE scope=?1",[format!("pm:{path}")],|r|r.get(0)).map_err(err)?;
            rpc.request("thread/inject_items",json!({"threadId":id,"items":[{"type":"message","role":"developer","content":[{"type":"input_text","text":format!("Historial accesible de mensajes de usuario/asistente archivados, sin truncamiento. No incluye razonamiento ni todas las salidas de herramientas: {items}")}]}]}),LONG)
                .map_err(|e|format!("No se pudo transferir el historial completo accesible; se conserva el hilo anterior: {e}"))?;
        }
        let conn = state.db.lock().map_err(err)?;
        if let Some(session) = session {
            db::set_provider_session(&conn, session.id, &id).map_err(err)?;
        } else {
            db::set_coordinator_thread(&conn, path, Some(&id), crate::delegate::TOOLS_VERSION).map_err(err)?;
        }
        drop(conn);
        self.remember(&id, &res, session.map(|s| s.id), path)?;
        Ok((rpc, id, Some(res)))
    }

    fn remember(&self, id: &str, reply: &Value, session: Option<i64>, project: &str) -> CmdResult<()> {
        let mut sh = self.shared.lock().map_err(err)?;
        sh.loaded.insert(id.into());
        if let Some(session) = session {
            sh.sessions.insert(id.into(), session);
        } else {
            sh.projects.insert(id.into(), project.into());
        }
        if let Some(model) = reply["model"].as_str() {
            sh.models.insert(id.into(), model.into());
        }
        Ok(())
    }

}

// ── comandos ────────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    thread_id: String,
    model: Option<String>,
    effort: Option<String>,
    /// Esfuerzos que admite el modelo, de menor a mayor.
    efforts: Vec<String>,
    turns: Value,
    rate_limits: Value,
    /// Turno en marcha, si lo hay (al volver a un proyecto).
    active_turn: Option<String>,
    models: Vec<ModelOption>,
    pinned_model: Option<String>,
}

#[derive(Serialize)]
struct ModelOption {
    id: String,
    label: String,
    efforts: Vec<String>,
    #[serde(skip)]
    is_default: bool,
    #[serde(skip)]
    accepts_text: bool,
}

/// Abre el coordinador del proyecto: comprueba la sesión de Codex, reanuda
/// o crea el hilo y devuelve el historial.
#[tauri::command]
pub async fn coordinator_open(app: AppHandle, project: String, session: Option<i64>) -> CmdResult<Opened> {
    tauri::async_runtime::spawn_blocking(move || {
        let _execution = crate::updates::Execution::enter()?;
        let state = app.state::<AppState>();
        let path = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let _gate = state.chat_gate.lock().map_err(err)?;
        let direct = direct_session(&state, &path, session)?;
        ensure_pm_codex(&state, &path, session)?;
        let codex = &state.codex;
        let rpc = codex.rpc(&app)?;
        let account = rpc.request("account/read", json!({}), SHORT)?;
        if account.get("account").is_none_or(Value::is_null) && account["requiresOpenaiAuth"] == json!(true) {
            return Err("Codex no tiene sesión iniciada: ejecuta `codex login` en el terminal y vuelve a abrir el coordinador".into());
        }
        let (rpc, thread_id, res) = codex.thread(&app, &state, &path, direct.as_ref(), true)?;
        let res = res.unwrap_or(Value::Null);
        let catalog = rpc.request("model/list", json!({}), SHORT).ok();
        let available = parse_models(catalog.as_ref());
        let baseline = if direct.is_none() {
            crate::jev::baseline(&*state.db.lock().map_err(err)?, &thread_id).map_err(err)?
        } else {
            None
        };
        let model = baseline.and_then(|id| {
            if catalog.is_none() || available.iter().any(|m| m.id == id) { Some(id) }
            else { available.iter().find(|m| m.is_default).map(|m| m.id.clone()) }
        })
            .or_else(|| res["model"].as_str().map(str::to_string));
        let pinned_model = pinned(&state, &path, session)?;
        let efforts = available.iter().find(|m| Some(m.id.as_str()) == pinned_model.as_deref().or(model.as_deref()))
            .map(|m| m.efforts.clone()).unwrap_or_else(|| EFFORTS[..3].iter().map(|e| e.to_string()).collect());
        let rate_limits = read_rate_limits(&rpc).unwrap_or(Value::Null);
        let mut shared = codex.shared.lock().map_err(err)?;
        shared.quota = runs::Quota::codex(&rate_limits);
        if catalog.is_some() {
            shared.model_efforts = available.iter().map(|m| (m.id.clone(), m.efforts.clone())).collect();
            shared.default_model = available.iter().find(|m| m.is_default).map(|m| m.id.clone());
            shared.low_text_models = available.iter().filter(|m| m.accepts_text && m.efforts.iter().any(|e| e == "low"))
                .map(|m| m.id.clone()).collect();
            shared.low_text_models.sort();
        }
        let active_turn = shared.turns.get(&thread_id).cloned();
        drop(shared);
        Ok(Opened {
            thread_id,
            model,
            effort: res["reasoningEffort"].as_str().map(str::to_string),
            efforts: efforts.into_iter().filter(|e| EFFORTS.contains(&e.as_str())).collect(),
            turns: res.pointer("/thread/turns").cloned().unwrap_or(json!([])),
            rate_limits,
            active_turn,
            models: available,
            pinned_model,
        })
    })
    .await
    .map_err(err)?
}

fn parse_models(catalog: Option<&Value>) -> Vec<ModelOption> {
    catalog.and_then(|v| v["data"].as_array()).into_iter().flatten().filter_map(|model| {
        if model["hidden"] == json!(true) {
            return None;
        }
        let id = model["model"].as_str()?;
        let label = model["displayName"].as_str().unwrap_or(id);
        let efforts = model["supportedReasoningEfforts"].as_array().into_iter().flatten()
            .filter_map(|e| e["reasoningEffort"].as_str().or(e.as_str()))
            .filter(|e| EFFORTS.contains(e)).map(str::to_owned).collect();
        let accepts_text = model["inputModalities"].as_array().is_some_and(|modes| modes.iter().any(|mode| mode == "text"));
        Some(ModelOption { id: id.into(), label: label.into(), efforts, is_default: model["isDefault"] == true, accepts_text })
    }).collect()
}

fn text_delegation_models(models: &[ModelOption]) -> Vec<crate::routing::Model> {
    models.iter().filter(|m| m.accepts_text).map(|m| crate::routing::Model {
        id: m.id.clone(), efforts: m.efforts.clone(), current: m.is_default,
    }).collect()
}

fn direct_session(state: &AppState, project: &str, session: Option<i64>) -> CmdResult<Option<db::Session>> {
    session.map(|id| {
        let session = crate::claude::open_session(state, id)?;
        if session.project != project || session.engine != "codex" {
            return Err("la conversación Codex no pertenece al proyecto".into());
        }
        Ok(session)
    }).transpose()
}

fn ensure_pm_codex(state: &AppState, project: &str, session: Option<i64>) -> CmdResult<()> {
    if session.is_none() && crate::chat::pm_id(&*state.db.lock().map_err(err)?, project).map_err(err)?.is_some() {
        return Err("el Orquestador ha cambiado de proveedor".into());
    }
    Ok(())
}

fn pm_model_key(project: &str) -> String {
    format!("codex.pm.model:{project}")
}

fn pinned(state: &AppState, project: &str, session: Option<i64>) -> CmdResult<Option<String>> {
    let conn = state.db.lock().map_err(err)?;
    match session {
        Some(id) => Ok(db::session_options(&conn, id).map_err(err)?.get("model").and_then(Value::as_str).map(str::to_string)),
        None => Ok(db::get_setting(&conn, &pm_model_key(project)).map_err(err)?.filter(|model| !model.is_empty())),
    }
}

fn failed_start_outcome(error: &str, provider_alive: bool) -> Option<&'static str> {
    match (error, provider_alive) {
        (_, false) => Some("interrupted"),
        ("el proveedor no respondió a turn/start", true) => None,
        _ => Some("failed"),
    }
}

/// Usa el mismo app-server para el PM y las conversaciones directas.
pub(crate) fn send_turn(app: &AppHandle, path: &str, direct: Option<&db::Session>, task: Option<i64>,
    message: crate::attachments::Message, effort: Option<String>,
) -> CmdResult<()> {
    let state=app.state::<AppState>();
    let (run,task,generation)={
        let mut conn=state.db.lock().map_err(err)?;
        let manager=crate::chat::manager(&conn,path,direct.map(|s|s.id)).map_err(err)?;
        let task=if manager {task} else {match direct {Some(s)=>tasks::linked(&conn,s.id).map_err(err)?,None=>task}};
        let task=if task.is_none() && direct.is_some() && !manager {Some(tasks::delegation(&mut conn,path,None,&message.text.lines().find(|l|!l.trim().is_empty()).unwrap_or("Encargo").chars().take(110).collect::<String>(),&message.text,&message.text,"codex","senior")?)} else {task};
        if let (Some(s),Some(task))=(direct,task) { tasks::link(&conn,path,task,s.id)?; }
        let scope=direct.map(|s|runs::session_scope(s.id)).unwrap_or_else(||format!("pm:{path}"));
        (runs::prepare(&conn,path,&scope,"codex",direct.map(|s|s.id),task,&message.text,manager)?,task,state.dispatch_gate.generation())
    };
    let result=send_prepared(app,path,direct,task,message,effort,(run,generation));
    if let Err(error)=&result { runs::record(app,|conn|runs::fail_start(conn,run,error).map_err(err)); }
    tasks::changed(app);
    result
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn send_prepared(app: &AppHandle, path: &str, direct: Option<&db::Session>, task: Option<i64>,
    mut message: crate::attachments::Message, effort: Option<String>, (prepared, generation): (i64, u64),
) -> CmdResult<()> {
    let text = &message.text;
    let state = app.state::<AppState>();
    let gate = state.chat_gate.lock().map_err(err)?;
    let git_gate = state.publication.try_lock().map_err(|_| "hay una operación Git en curso; espera a que termine")?;
    let session_id = direct.map(|s| s.id);
    let validated = direct_session(&state, path, session_id)?;
    let direct = validated.as_ref();
    ensure_pm_codex(&state, path, session_id)?;
    let manager = crate::chat::manager(&*state.db.lock().map_err(err)?, path, session_id).map_err(err)?;
    let task = {
        let conn = state.db.lock().map_err(err)?;
        let task = match direct {
            Some(_) if manager => task,
            Some(s) => tasks::linked(&conn, s.id).map_err(err)?,
            None => task,
        };
        if let Some(task) = task.filter(|_| !manager) {
            tasks::validate_start(&conn, path, task)?;
        }
        task
    };
    let (rpc, thread_id, _) = state.codex.thread(app, &state, path, direct, false)?;
    let pinned = pinned(&state, path, session_id)?;
    let model_pinned = pinned.is_some();
    let baseline = if direct.is_none() {
        crate::jev::baseline(&*state.db.lock().map_err(err)?, &thread_id).map_err(err)?
    } else {
        None
    };
    let (model, model_override, available, quota) = {
        let shared = state.codex.shared.lock().map_err(err)?;
        // Codex model overrides persist across turns. Restore the baseline on
        // subsequent PM turns, including when Jev is disabled or unavailable.
        let model_override = pinned.or_else(|| baseline.and_then(|id| {
            if shared.model_efforts.is_empty() || shared.model_efforts.contains_key(&id) { Some(id) }
            else { shared.default_model.clone() }
        }));
        let model = model_override.clone().or_else(|| shared.models.get(&thread_id).cloned());
        let available = model.as_ref().and_then(|id| shared.model_efforts.get(id)).cloned().unwrap_or_default();
        (model, model_override, available, shared.quota)
    };
    let automatic = direct.is_none() && task.is_some() && effort.as_deref() == Some("auto");
    let (run, input) = {
        let mut conn = state.db.lock().map_err(err)?;
        state.dispatch_gate.ensure_generation(&conn, generation)?;
        let tx = conn.transaction().map_err(err)?;
        let task = if manager { task } else if let Some(session) = direct { tasks::linked(&tx, session.id).map_err(err)? } else { task };
        let previous = runs::last_task(&tx, &thread_id).map_err(err)?;
        let run = runs::begin_prepared(&tx, path, &thread_id, "codex", direct.map(|s| s.id), task, Some(prepared))?;
        let checkout = direct.map(|s| s.cwd()).unwrap_or(path);
        crate::writer_lease::acquire_in_tx(&tx, std::path::Path::new(checkout), run, direct.map(|s| s.id))?;
        let input = runs::task_input(&tx, run, path, task, previous, text)?;
        let input = crate::chat::with_context(&tx, path, session_id, run, input)?;
        let input = crate::capabilities::turn_context(app, &tx, path, session_id, run, input)?;
        runs::quota(&tx, run, quota).map_err(err)?;
        runs::usage(&tx, run, runs::Usage { model: model.clone(), ..Default::default() }).map_err(err)?;
        if let Some(session) = direct {
            db::set_session_task(&tx, session.id, text).map_err(err)?;
            db::set_session_paused(&tx, session.id, None).map_err(err)?;
        }
        tx.commit().map_err(err)?;
        (run, input)
    };
    drop(git_gate);
    drop(gate);
    tasks::changed(app);
    let routing = if automatic { (|| -> CmdResult<_> {
        let trace = crate::jev::route(&state, run, model.as_deref(), &available, !model_pinned && !message.has_images())?;
        let mut conn = state.db.lock().map_err(err)?;
        let tx = conn.transaction().map_err(err)?;
        let override_model = if let Some(execution_model) = &trace.execution_model {
            if let Some(baseline) = model.as_deref() { crate::jev::preserve_baseline(&tx, &thread_id, baseline).map_err(err)?; }
            runs::usage(&tx, run, runs::Usage { model: Some(execution_model.clone()), ..Default::default() }).map_err(err)?;
            Some(execution_model.clone())
        } else { model_override.clone() };
        crate::jev::record(&tx, run, &trace)?;
        tx.commit().map_err(err)?;
        Ok((trace.effort, override_model))
    })() } else { Ok((effort, model_override)) };
    let (effort, model_override) = match routing {
        Ok(selected) => selected,
        Err(error) => {
            let conn = state.db.lock().map_err(err)?;
            runs::finish(&conn, run, "failed").map_err(err)?;
            return Err(format!("No se pudo registrar el enrutamiento Jev: {error}"));
        }
    };
    let inputs: Vec<_> = if message.is_ordered() {
        let (prefix, suffix) = message.context_envelope(&input);
        message.codex_ordered_payload(prefix, suffix)?
    } else {
        std::iter::once(json!({ "type": "text", "text": input, "text_elements": [] }))
            .chain(message.codex_images())
            .collect()
    };
    // Keep mutations behind app-server approval requests even in Full Control.
    // Filigranas resolves them through its policy; bypassing the CLI's gate
    // would also bypass the PM, publication and destructive-operation guards.
    let mut params = json!({ "threadId": thread_id, "input": inputs,
        "approvalPolicy": "untrusted", "sandboxPolicy": {"type":"readOnly"}
    });
    if let Some(e) = effort {
        params["effort"] = json!(e);
    }
    let _ = app.emit("coordinator", Event {
        method: "model/selected".into(),
        params: json!({ "threadId": thread_id, "model": model_override.as_ref().or(model.as_ref()) }),
        request_id: None,
    });
    if let Some(model) = model_override {
        params["model"] = json!(model);
    }
    let pending = {
        let _wire = match state.dispatch_gate.enter(&state.db, generation) {
            Ok(wire) => wire,
            Err(error) => {
                runs::record(app, |conn| runs::finish(conn, run, runs::start_error_outcome(&error)).map_err(err));
                return Err(error);
            }
        };
        // El servidor puede haber aceptado el turno aunque no llegue su respuesta.
        if let Some(s) = direct {
            state.tracker.started(s.id);
        }
        message.retain_files();
        rpc.send_request("turn/start", params)
    };
    if let Some(s) = direct.filter(|s| s.parent_session.is_some()) {
        crate::claude::notify_subsession(app, s.id);
    }
    pending.and_then(|req| req.wait(LONG)).map(|_| ()).map_err(|error| {
        match failed_start_outcome(&error, rpc.alive()) {
            Some(outcome) => {
                if let Some(s) = direct {
                    state.tracker.exited(s.id);
                    if s.parent_session.is_some() {
                        crate::claude::notify_subsession(app, s.id);
                    }
                }
                runs::record(app, |conn| runs::finish(conn, run, outcome).map_err(err));
                error
            }
            // Los eventos del turno o el cierre del proveedor liquidarán la reserva.
            None => "Codex no confirmó el inicio. El ámbito sigue reservado hasta que termine el turno o se reinicie el proveedor.".into(),
        }
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn coordinator_send(app: AppHandle, project: String, text: String, effort: Option<String>, session: Option<i64>,
    task: Option<i64>, attachments: Option<Vec<crate::attachments::Attachment>>,
    blocks: Option<Vec<crate::attachments::MessageBlock>>,
) -> CmdResult<()> {
    let attachments = attachments.unwrap_or_default();
    let has_blocks = blocks.as_ref().is_some_and(|b| !b.is_empty());
    if !has_blocks && text.trim().is_empty() && attachments.is_empty() {
        return Err("mensaje vacío".into());
    }
    // «auto» enruta con Jev en las tareas del PM; fuera de ellas usa el esfuerzo por defecto del modelo.
    let effort = effort.filter(|e| e != "auto" || (session.is_none() && task.is_some()));
    if effort.as_deref().is_some_and(|e| !EFFORTS.contains(&e) && e != "auto") {
        return Err("nivel de esfuerzo no válido".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let direct = direct_session(&state, &path, session)?;
        let root = app.path().app_data_dir().map_err(err)?;
        let message = match blocks.filter(|b| !b.is_empty()) {
            Some(blocks) => crate::attachments::Message::prepare_blocks(&root, blocks)?,
            None => crate::attachments::Message::prepare(&root, text, attachments)?,
        };
        send_turn(&app, &path, direct.as_ref(), task, message, effort)
    })
    .await
    .map_err(err)?
}

pub fn interrupt_run(app: &AppHandle, thread: &str, run: i64, deadline: std::time::Instant) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let rpc = state.codex.current().ok_or("el proceso de Codex no está en marcha")?;
    let turn = state.db_read.read_cmd(|conn| turn_for_interrupt(conn, thread, run))?;
    rpc.request_before("turn/interrupt", json!({ "threadId": thread, "turnId": turn }), deadline).map(|_| ())
}

fn turn_for_interrupt(conn: &rusqlite::Connection, thread: &str, run: i64) -> CmdResult<String> {
    use rusqlite::OptionalExtension;
    conn.query_row(
        "SELECT turn FROM task_runs WHERE id=?1 AND scope=?2 AND ended_ms IS NULL AND turn IS NOT NULL",
        rusqlite::params![run, thread],
        |row| row.get(0),
    ).optional().map_err(err)?.ok_or_else(|| "el turno ya no está en marcha o aún no tiene identificador".into())
}

#[cfg(test)]
#[test]
fn halt_interrupt_uses_the_turn_of_the_exact_open_attempt() {
    let conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let first = runs::prepare(&conn, "/proj-a", "thread", "codex", None, None, "uno", false).unwrap();
    assert!(turn_for_interrupt(&conn, "thread", first).is_err());
    runs::bind_turn(&conn, "thread", "turn-1").unwrap();
    assert_eq!(turn_for_interrupt(&conn, "thread", first).unwrap(), "turn-1");
    assert!(turn_for_interrupt(&conn, "otro", first).is_err());
    runs::finish(&conn, first, "completed").unwrap();
    let next = runs::prepare(&conn, "/proj-a", "thread", "codex", None, None, "dos", false).unwrap();
    runs::bind_turn(&conn, "thread", "turn-2").unwrap();
    assert!(turn_for_interrupt(&conn, "thread", first).is_err());
    assert_eq!(turn_for_interrupt(&conn, "thread", next).unwrap(), "turn-2");
}

pub fn interrupt(app: &AppHandle, thread: &str) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let rpc = state.codex.current().ok_or("el proceso de Codex no está en marcha")?;
    let turn = state.codex.shared.lock().map_err(err)?.turns.get(thread).cloned().ok_or("no hay ningún turno en marcha")?;
    rpc.request("turn/interrupt", json!({ "threadId": thread, "turnId": turn }), SHORT).map(|_| ())
}

#[tauri::command]
pub async fn coordinator_interrupt(app: AppHandle, project: String, session: Option<i64>) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let thread = match direct_session(&state, &path, session)? {
            Some(s) => s.provider_session,
            None => db::coordinator(&*state.db.lock().map_err(err)?, &path).map_err(err)?.0.ok_or("no hay conversación")?,
        };
        interrupt(&app, &thread)
    })
    .await
    .map_err(err)?
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SteerReceipt {
    pub turn_id: String,
    pub status: &'static str,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PinModelResult {
    pub model: Option<String>,
    pub applied: &'static str,
}

fn send_steer(rpc: &Arc<Rpc>, thread: &str, turn: &str, text: &str) -> CmdResult<crate::rpc::PendingRequest> {
    if text.trim().is_empty() {
        return Err("mensaje de dirección vacío".into());
    }
    rpc.send_request("turn/steer", json!({
        "threadId": thread,
        "expectedTurnId": turn,
        "input": [{ "type": "text", "text": text, "text_elements": [] }],
    }))
}

fn steer_receipt(pending: crate::rpc::PendingRequest, expected_turn: &str) -> CmdResult<SteerReceipt> {
    let res = pending.wait(SHORT)?;
    let turn_id = res["turnId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(expected_turn)
        .to_string();
    Ok(SteerReceipt { turn_id, status: "delivered_to_provider" })
}

pub fn steer(app: &AppHandle, thread: &str, text: &str) -> CmdResult<SteerReceipt> {
    let state = app.state::<AppState>();
    let generation = state.dispatch_gate.generation();
    crate::automation::ensure_not_halted(&*state.db.lock().map_err(err)?)?;
    let rpc = state.codex.rpc(app)?;
    let (turn, pending) = {
        let _wire = state.dispatch_gate.enter(&state.db, generation)?;
        let turn = state.codex.shared.lock().map_err(err)?.turns.get(thread).cloned()
            .ok_or("no hay ningún turno en marcha para dirigir")?;
        let pending = send_steer(&rpc, thread, &turn, text)?;
        (turn, pending)
    };
    steer_receipt(pending, &turn)
}

/// Dirige un turno activo de Codex mediante `turn/steer` (Q-01).
/// Nunca cancela ni reenvía silenciosamente si no hay turno en marcha.
#[tauri::command]
pub async fn coordinator_steer(
    app: AppHandle,
    project: String,
    session: Option<i64>,
    text: String,
) -> CmdResult<SteerReceipt> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let thread = match direct_session(&state, &path, session)? {
            Some(s) => s.provider_session,
            None => db::coordinator(&*state.db.lock().map_err(err)?, &path)
                .map_err(err)?
                .0
                .ok_or("no hay conversación")?,
        };
        steer(&app, &thread, &text)
    })
    .await
    .map_err(err)?
}

fn persist_pinned_model(
    conn: &rusqlite::Connection,
    path: &str,
    session: Option<i64>,
    model: Option<&str>,
) -> CmdResult<PinModelResult> {
    let busy = if let Some(session) = session {
        let active = runs::session_active(conn, session).map_err(err)?;
        db::update_session_option(conn, session, "model", model).map_err(err)?;
        active
    } else {
        let active = if let Some(thread) = db::coordinator(conn, path).map_err(err)?.0 {
            runs::active(conn, &thread)?.is_some()
        } else {
            false
        };
        db::set_setting(conn, &pm_model_key(path), model.unwrap_or_default()).map_err(err)?;
        active
    };
    Ok(PinModelResult {
        model: model.map(str::to_string),
        applied: if busy { "pending_next_turn" } else { "immediate" },
    })
}

#[tauri::command]
pub async fn codex_pin_model(
    app: AppHandle,
    project: String,
    session: Option<i64>,
    model: Option<String>,
) -> CmdResult<PinModelResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let _gate = state.chat_gate.lock().map_err(err)?;
        direct_session(&state, &path, session)?;
        ensure_pm_codex(&state, &path, session)?;
        if let Some(model) = &model {
            let rpc = state.codex.rpc(&app)?;
            let catalog = rpc.request("model/list", json!({}), SHORT)?;
            if !parse_models(Some(&catalog)).iter().any(|m| &m.id == model) {
                return Err("el modelo no está disponible".into());
            }
        }
        let conn = state.db.lock().map_err(err)?;
        persist_pinned_model(&conn, &path, session, model.as_deref())
    })
    .await
    .map_err(err)?
}

/// Responde a una petición de aprobación pendiente.
#[tauri::command]
pub fn coordinator_respond(app: AppHandle, state: State<AppState>, request_id: Value, decision: String) -> CmdResult<()> {
    if !DECISIONS.contains(&decision.as_str()) {
        return Err("decisión no válida".into());
    }
    let key=request_id.to_string();
    let (thread,event)={
        let mut sh=state.codex.shared.lock().map_err(err)?;
        let thread=sh.approvals.remove(&key).ok_or("esa petición ya no está pendiente")?;
        (thread,sh.approval_events.remove(&key))
    };
    if let Err(error)=state.codex.rpc(&app)?.respond(request_id,json!({"decision":decision})) {
        let mut sh=state.codex.shared.lock().map_err(err)?;
        sh.approvals.insert(key.clone(),thread);
        if let Some(event)=event { sh.approval_events.insert(key,event); }
        return Err(error);
    }
    let waiting=state.codex.shared.lock().map_err(err)?.approvals.values().any(|owner|owner==&thread);
    runs::record(&app,|conn| {
        if let Some(run)=runs::active(conn,&thread)? {runs::phase(conn,run,if waiting {"waiting_approval"} else {"running"}).map_err(err)?;}
        Ok(())
    });
    Ok(())
}

/// Aprobaciones del PM de Codex sin contestar en un hilo, con el formato del evento
/// que recibió la interfaz. Solo lectura: contestar sigue siendo `coordinator_respond`.
fn approvals_of(approvals: &HashMap<String,String>, events: &HashMap<String,Value>, thread: &str) -> Vec<Value> {
    let mut keys: Vec<&String> = approvals.iter().filter(|(_, owner)| owner.as_str() == thread).map(|(k, _)| k).collect();
    keys.sort();
    keys.into_iter().filter_map(|k| events.get(k).cloned()).collect()
}

#[tauri::command]
pub fn coordinator_pending_approvals(state: State<AppState>, thread: String) -> Vec<Value> {
    state.codex.shared.lock().map(|sh| approvals_of(&sh.approvals, &sh.approval_events, &thread)).unwrap_or_default()
}

/// Lee la cuota de la cuenta sin abrir ni crear una conversación.
#[tauri::command]
pub async fn codex_rate_limits(app: AppHandle) -> CmdResult<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let rpc = state.codex.rpc(&app)?;
        let limits = match read_rate_limits(&rpc) {
            Ok(limits) => limits,
            Err(error) => {
                if let Ok(account) = rpc.request("account/read", json!({}), SHORT) {
                    if account.get("account").is_none_or(Value::is_null) && account["requiresOpenaiAuth"] == json!(true) {
                        let old = crate::providers::health(&*state.db.lock().map_err(err)?, "codex");
                        let _ = crate::providers::observe(&app, crate::providers::Health {
                            id: "codex".into(),
                            connected: Some(false),
                            observed_at: crate::providers::now(),
                            message: "Sin sesión iniciada en Codex · ejecuta `codex login`".into(),
                            account_id: None,
                            ..old
                        });
                        return Err("Codex no tiene sesión iniciada".into());
                    }
                }
                return Err(error);
            }
        };
        if let Ok(mut shared) = state.codex.shared.lock() {
            shared.quota = runs::Quota::codex(&limits);
        }
        if let Some(account_hash) = limits["accountHash"].as_str() {
            let old = crate::providers::health(&*state.db.lock().map_err(err)?, "codex");
            if old.connected != Some(true) || old.account_id.as_deref() != Some(account_hash) {
                let message = if old.message.is_empty() || old.connected == Some(false) { "Sesión iniciada en Codex".into() } else { old.message };
                let _ = crate::providers::observe(&app, crate::providers::Health {
                    id: "codex".into(),
                    connected: Some(true),
                    observed_at: crate::providers::now(),
                    message,
                    config: old.config,
                    capabilities: old.capabilities,
                    quota_model: old.quota_model,
                    quota_observed_at: old.quota_observed_at,
                    account_id: Some(account_hash.into()),
                });
            }
        }
        Ok(limits)
    }).await.map_err(err)?
}

fn read_rate_limits(rpc: &Rpc) -> CmdResult<Value> {
    let mut response = rpc.request("account/rateLimits/read", Value::Null, SHORT)?;
    let mut limits = response["rateLimits"].take();
    if !limits.is_object() {
        return Err("Codex no devolvió la cuota".into());
    }
    if let Some(allowed) = response["ordinaryUsageAllowed"].as_bool() {
        limits["ordinaryUsageAllowed"] = json!(allowed);
    }
    if response["rateLimitsByLimitId"].is_object() {
        limits["rateLimitsByLimitId"] = response["rateLimitsByLimitId"].take();
    }
    if let Some(account_id) = response["accountId"].as_str().filter(|s| !s.is_empty()) {
        limits["accountHash"] = json!(crate::providers::account_hash(account_id));
    }
    Ok(limits)
}

#[cfg(test)]
mod tests {
    #[test]
    fn approvals_of_lists_only_pending_events_of_that_thread() {
        let mut approvals = HashMap::new();
        let mut events = HashMap::new();
        for (key, thread) in [("1", "t1"), ("2", "t1"), ("3", "t2")] {
            approvals.insert(key.to_string(), thread.to_string());
            events.insert(key.to_string(), json!({ "method": "item/commandExecution/requestApproval", "requestId": key.parse::<i64>().unwrap() }));
        }
        approvals.insert("4".into(), "t1".into()); // sin evento guardado: no se ofrece
        let list = approvals_of(&approvals, &events, "t1");
        assert_eq!(list.iter().map(|e| e["requestId"].as_i64().unwrap()).collect::<Vec<_>>(), vec![1, 2]);
        assert!(approvals_of(&approvals, &events, "otro").is_empty());
    }

    use super::*;
    use crate::rpc::tests::{fake, write};

    #[test]
    fn delegation_catalog_filters_non_text_models_and_keeps_effort_support() {
        let catalog = json!({"data": [
            {"model":"gpt-text","inputModalities":["text"],"supportedReasoningEfforts":["medium","high"]},
            {"model":"gpt-image","inputModalities":["image"],"supportedReasoningEfforts":["low","high"]}
        ]});
        let models = text_delegation_models(&parse_models(Some(&catalog)));
        assert_eq!(models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["gpt-text"]);
        let request = crate::routing::Request { nivel: crate::routing::Level::Medio, modelo: Some("gpt-text".into()) };
        assert!(crate::routing::select("codex", &request, None, Some("low"), &models).unwrap_err().contains("esfuerzo low"));
        let non_text = crate::routing::Request { modelo: Some("gpt-image".into()), ..request };
        assert!(crate::routing::select("codex", &non_text, None, None, &models).unwrap_err().contains("no está disponible"));
    }

    #[test]
    fn flow_codex_final_output_and_permission_resolution_are_persistent() {
        let mut conn=db::open(std::path::Path::new(":memory:")).unwrap();
        let tx=conn.transaction().unwrap();
        let run=runs::begin(&tx,"/a","thread","codex",None,None).unwrap();
        tx.commit().unwrap();
        let mut shared=Shared::default();
        let event=|method:&str,params:Value|Event{method:method.into(),params,request_id:None};
        observation(&mut shared,&event("turn/started",json!({"threadId":"thread","turn":{"id":"turn"}}))).unwrap().store(&conn).unwrap();
        observation(&mut shared,&event("item/completed",json!({"threadId":"thread","item":{"type":"agentMessage","text":"durable final"}}))).unwrap().store(&conn).unwrap();
        runs::phase(&conn,run,"waiting_approval").unwrap();
        observation(&mut shared,&event("serverRequest/resolved",json!({"threadId":"thread"}))).unwrap().store(&conn).unwrap();
        assert_eq!(conn.query_row("SELECT waiting_permissions FROM task_runs WHERE id=?1",[run],|r|r.get::<_,i64>(0)).unwrap(),0);
        observation(&mut shared,&event("turn/completed",json!({"threadId":"thread","turn":{"id":"turn","status":"completed"}}))).unwrap().store(&conn).unwrap();
        let row:(String,String)=conn.query_row("SELECT result,outcome FROM task_runs WHERE id=?1",[run],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!(row,("durable final".into(),"completed".into()));
    }

    #[test]
    fn a_late_codex_start_keeps_the_reservation_until_completion() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let tx = conn.transaction().unwrap();
        let run = runs::begin(&tx, "/repo", "thread", "codex", None, None).unwrap();
        tx.commit().unwrap();

        let timeout = "el proveedor no respondió a turn/start";
        assert_eq!(failed_start_outcome(timeout, true), None);
        assert_eq!(failed_start_outcome(timeout, false), Some("interrupted"));
        assert_eq!(failed_start_outcome("modelo no disponible", true), Some("failed"));
        assert_eq!(runs::active(&conn, "thread").unwrap(), Some(run));
        Observation::Started("thread".into(), "turn".into()).store(&conn).unwrap();
        Observation::Completed("thread".into(), "turn".into(), "completed", false).store(&conn).unwrap();
        assert_eq!(runs::active(&conn, "thread").unwrap(), None);
    }

    #[test]
    fn rate_limit_read_keeps_the_account_block_even_without_percentages() {
        let (rx, tx) = fake(|msg, w| {
            assert_eq!(msg["method"], "account/rateLimits/read");
            write(w, json!({
                "id": msg["id"],
                "result": {
                    "ordinaryUsageAllowed": false,
                    "rateLimits": { "primary": null, "secondary": null }
                }
            }));
        });
        let rpc = Rpc::start(rx, tx, |_, _| {});
        let limits = read_rate_limits(&rpc).unwrap();
        assert_eq!(limits["ordinaryUsageAllowed"], false);
        assert!(limits["primary"].is_null());
    }

    #[test]
    fn f39_a_temporary_resume_error_keeps_the_pm_thread() {
        let timeout = "el proveedor no respondió a thread/resume";
        // PM (sin sesión directa) con RPC vivo: antes se sustituía el hilo.
        assert!(!replace_after_resume_error(false, true, timeout, true));
        assert!(!replace_after_resume_error(false, false, "[-32603] internal error", true));
        // Controles que ya conservaban la identidad.
        assert!(!replace_after_resume_error(true, true, timeout, true));
        assert!(!replace_after_resume_error(true, true, "no rollout found for thread", true));
        assert!(!replace_after_resume_error(false, false, "no rollout found for thread", false));
        // Un hilo que el proveedor ya no conoce sigue pudiendo sustituirse.
        assert!(replace_after_resume_error(true, false, "thread not found: t1", true));
        assert!(replace_after_resume_error(false, false, "no rollout found for thread", true));
    }

    #[test]
    fn thread_params_ask_before_leaving_the_project() {
        let pm = thread_params("/r/p", false);
        assert_eq!(
            (pm["cwd"].as_str(), pm["sandbox"].as_str(), pm["approvalPolicy"].as_str()),
            (Some("/r/p"), Some("read-only"), Some("untrusted"))
        );
        let exec = thread_params("/r/p", true);
        assert_eq!(
            (exec["cwd"].as_str(), exec["sandbox"].as_str(), exec["approvalPolicy"].as_str()),
            (Some("/r/p"), Some("read-only"), Some("untrusted"))
        );
        let text = pm["developerInstructions"].as_str().unwrap();
        assert!(text.contains("Coordinación en Filigranas IDE"));
        assert!(text.contains("Orquestador"));
        assert!(text.contains("NUNCA ejecutas trabajo técnico directamente"));
        let switch = retire_persona();
        assert_eq!((switch["role"].as_str(), switch["content"][0]["type"].as_str()), (Some("developer"), Some("input_text")));
        assert!(switch["content"][0]["text"].as_str().unwrap().contains("Orquestador"));

        let mut sessions = HashMap::new();
        sessions.insert("exec-t".into(), 1);
        let mut projects = HashMap::new();
        projects.insert("pm-t".into(), "/r/p".into());
        assert!(is_pm_codex_thread(&sessions, &projects, "pm-t"));
        assert!(!is_pm_codex_thread(&sessions, &projects, "exec-t"));
    }

    /// Contra Codex real: necesita sesión iniciada y gasta un turno corto.
    /// `cargo test -- --ignored real_codex_turn`
    #[test]
    #[ignore]
    fn real_codex_turn() {
        let mut child = crate::cli::command("codex")
            .arg("app-server")
            .env("PATH", login_path().unwrap_or_default())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let (events_tx, events) = channel();
        let rpc = Rpc::start(child.stdout.take().unwrap(), child.stdin.take().unwrap(), move |_, msg| {
            if let Incoming::Notification { method, params } = msg {
                let _ = events_tx.send((method, params));
            }
        });
        rpc.request("initialize", json!({ "clientInfo": { "name": "filigranas-test", "title": null, "version": "0" }, "capabilities": null }), SHORT).unwrap();
        rpc.notify("initialized").unwrap();
        let dir = std::env::temp_dir();
        let mut params = thread_params(dir.to_str().unwrap(), false);
        params["sandbox"] = json!("read-only");
        params["ephemeral"] = json!(true);
        let thread = rpc.request("thread/start", params, LONG).unwrap();
        let id = thread.pointer("/thread/id").and_then(Value::as_str).unwrap().to_string();
        rpc.request(
            "turn/start",
            json!({ "threadId": id, "effort": "low", "input": [{ "type": "text", "text": "Responde solo con la palabra: hola", "text_elements": [] }] }),
            LONG,
        )
        .unwrap();
        let mut text = String::new();
        loop {
            let (method, params) = events.recv_timeout(LONG).expect("el turno no terminó");
            match method.as_str() {
                "item/agentMessage/delta" => text += params["delta"].as_str().unwrap_or(""),
                "turn/completed" => break,
                _ => {}
            }
        }
        let _ = child.kill();
        let _ = child.wait();
        assert!(text.to_lowercase().contains("hola"), "respuesta: {text:?}");
    }

    #[test]
    fn steer_rpc_sends_exact_turn_steer_schema_and_reports_delivered_not_applied() {
        let (rx, tx) = fake(|msg, w| {
            assert_eq!(msg["method"], "turn/steer");
            assert_eq!(msg["params"]["threadId"], "thread-1");
            assert_eq!(msg["params"]["expectedTurnId"], "turn-9");
            assert_eq!(msg["params"]["input"][0]["type"], "text");
            assert_eq!(msg["params"]["input"][0]["text"], "prioriza las pruebas");
            write(w, json!({ "id": msg["id"], "result": { "turnId": "turn-9" } }));
        });
        let rpc = Rpc::start(rx, tx, |_, _| {});
        assert!(send_steer(&rpc, "thread-1", "turn-9", "   ").is_err());
        let pending = send_steer(&rpc, "thread-1", "turn-9", "prioriza las pruebas").unwrap();
        let receipt = steer_receipt(pending, "turn-9").unwrap();
        assert_eq!(receipt, SteerReceipt { turn_id: "turn-9".into(), status: "delivered_to_provider" });
    }

    #[test]
    fn pin_model_marks_immediate_when_idle_and_pending_next_turn_while_active() {
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let session = db::create_session(&conn, "/proj", "codex", "S1", &["S1"]).unwrap().id;
        db::set_coordinator_thread(&conn, "/proj", Some("pm-thread-1"), 0).unwrap();

        // En reposo: inmediato para sesión directa y PM.
        let r1 = persist_pinned_model(&conn, "/proj", Some(session), Some("gpt-5")).unwrap();
        assert_eq!(r1, PinModelResult { model: Some("gpt-5".into()), applied: "immediate" });
        let r2 = persist_pinned_model(&conn, "/proj", None, Some("gpt-5-mini")).unwrap();
        assert_eq!(r2, PinModelResult { model: Some("gpt-5-mini".into()), applied: "immediate" });

        // Con turno activo: guarda preferencia para el próximo turno sin bloquear.
        let tx = conn.unchecked_transaction().unwrap();
        runs::begin(&tx, "/proj", &runs::session_scope(session), "codex", Some(session), None).unwrap();
        runs::begin(&tx, "/proj", "pm-thread-1", "codex", None, None).unwrap();
        tx.commit().unwrap();

        let r3 = persist_pinned_model(&conn, "/proj", Some(session), Some("o3")).unwrap();
        assert_eq!(r3, PinModelResult { model: Some("o3".into()), applied: "pending_next_turn" });
        assert_eq!(db::session_options(&conn, session).unwrap().get("model").and_then(Value::as_str), Some("o3"));

        let r4 = persist_pinned_model(&conn, "/proj", None, Some("o4-mini")).unwrap();
        assert_eq!(r4, PinModelResult { model: Some("o4-mini".into()), applied: "pending_next_turn" });
        assert_eq!(db::get_setting(&conn, &pm_model_key("/proj")).unwrap().as_deref(), Some("o4-mini"));
    }

    /// S8: Verifica el sandbox nativo de `codex app-server` mediante `command/exec`
    /// SIN modelo, hilo, turno ni prompt. Solo prueba la frontera del ejecutor nativo
    /// en un scratch desechable; no acredita PM completo, cambio de roles, quiescencia ni leases.
    /// `cargo test -- --ignored --exact codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write --nocapture`
    #[test]
    #[ignore = "requires local codex CLI app-server; runs no model, thread or prompt"]
    fn real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write() {
        struct Scratch(std::path::PathBuf);
        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        struct ChildGuard(Child);
        impl Drop for ChildGuard {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }

        let base = std::env::temp_dir().join(format!("filigranas-s8-codex-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(base.join("writable")).unwrap();
        std::fs::create_dir_all(base.join("outside")).unwrap();
        let scratch = Scratch(crate::paths::canonical(&base).unwrap());
        let writable = scratch.0.join("writable");
        let outside = scratch.0.join("outside");
        let writable_str = crate::paths::to_string(&writable);

        let mut child = ChildGuard(
            crate::cli::command("codex")
                .args(["app-server", "--listen", "stdio://", "-c", "mcp_servers={}"])
                .current_dir(&writable)
                .env("PATH", login_path().unwrap_or_default())
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .expect("no se pudo lanzar codex app-server"),
        );
        let rpc = Rpc::start(
            child.0.stdout.take().unwrap(),
            child.0.stdin.take().unwrap(),
            |_, _| {},
        );
        rpc.request(
            "initialize",
            json!({
                "clientInfo": { "name": "filigranas-s8-sandbox-probe", "title": null, "version": "0" },
                "capabilities": null
            }),
            SHORT,
        )
        .expect("initialize falló");
        rpc.notify("initialized").expect("initialized falló");

        let exec_touch = |target: &std::path::Path, policy: Value| -> (i64, String) {
            let res = rpc
                .request(
                    "command/exec",
                    json!({
                        "command": ["/usr/bin/touch", crate::paths::to_string(target)],
                        "cwd": writable_str,
                        "sandboxPolicy": policy,
                        "timeoutMs": 15000,
                    }),
                    SHORT,
                )
                .expect("command/exec RPC falló");
            let code = res["exitCode"].as_i64().expect("exitCode entero requerido");
            let stderr = res["stderr"].as_str().unwrap_or("").to_string();
            (code, stderr)
        };

        // 1. readOnly debe denegar escritura incluso dentro del scratch.
        let ro_target = writable.join("denied-readonly.txt");
        let (ro_code, ro_err) = exec_touch(
            &ro_target,
            json!({ "type": "readOnly", "networkAccess": false }),
        );
        assert_ne!(ro_code, 0, "readOnly permitió crear archivo; stderr={ro_err:?}");
        assert!(!ro_target.exists(), "readOnly creó el archivo en disco");

        // 2. workspaceWrite debe permitir escritura dentro del scratch autorizado.
        let ww_policy = json!({
            "type": "workspaceWrite",
            "writableRoots": [writable_str],
            "excludeSlashTmp": true,
            "excludeTmpdirEnvVar": true,
            "networkAccess": false
        });
        let ww_target = writable.join("allowed-workspace-write.txt");
        let (ww_code, ww_err) = exec_touch(&ww_target, ww_policy.clone());
        assert_eq!(ww_code, 0, "workspaceWrite denegó escritura en scratch; stderr={ww_err:?}");
        assert!(ww_target.exists(), "workspaceWrite no creó el archivo en scratch");

        // 3. workspaceWrite debe denegar escritura fuera del scratch autorizado.
        let outside_target = outside.join("denied-outside.txt");
        let (out_code, out_err) = exec_touch(&outside_target, ww_policy);
        assert_ne!(out_code, 0, "workspaceWrite permitió escribir fuera del scratch; stderr={out_err:?}");
        assert!(!outside_target.exists(), "workspaceWrite creó archivo fuera del scratch");
    }
}
