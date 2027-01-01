use std::collections::HashMap;
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::cli::{login_path, program};
use crate::rpc::{Incoming, PendingRequest, Rpc};
use crate::{db, err, AppState, CmdResult};
use crate::acp_projection::{Budget, Cursor, Handle as ProjectionHandle, Read as ProjectionRead, Scope};

// Agentes por ACP (Agent Client Protocol): OpenCode, Antigravity y Devin.
// JSON-RPC 2.0 por stdio, un proceso por sesión. El cliente no ofrece
// acceso a archivos ni terminal: cada agente usa sus propias herramientas y
// pide permiso con `session/request_permission`.

pub const ENGINES: [&str; 3] = ["opencode", "agy", "devin"];
const INIT: Duration = Duration::from_secs(90);
const TURN: Duration = Duration::from_secs(24 * 3600);

fn auth_hint(engine: &str) -> &'static str {
    match engine {
        "opencode" => "ejecuta `opencode auth login` en el terminal",
        "agy" => "abre `agy` en el terminal e inicia sesión con Google",
        "devin" => "ejecuta `devin auth login` en el terminal",
        _ => "inicia sesión en la CLI del agente",
    }
}

/// Mensaje de error con la pista de inicio de sesión si es un fallo de auth.
fn explain(engine: &str, message: String) -> String {
    let lower = message.to_lowercase();
    if lower.contains("auth") || lower.contains("login") || lower.contains("sign in") {
        format!("{message}: {}", auth_hint(engine))
    } else {
        message
    }
}

/// Opción de permiso para una decisión del IDE, por orden de preferencia.
/// `None` significa responder «cancelled».
fn pick_option(options: &Value, decision: &str) -> Option<String> {
    let prefs: &[&str] = match decision {
        "accept" => &["allow_once", "allow_always"],
        "acceptForSession" => &["allow_once", "allow_always"],
        "decline" => &["reject_once", "reject_always"],
        _ => &[],
    };
    let options = options.as_array()?;
    prefs.iter().find_map(|kind| options.iter().find(|o| o["kind"].as_str() == Some(kind))?["optionId"].as_str().map(str::to_string))
}

struct Proc {
    rpc: Arc<Rpc>,
    _child: crate::cli::ChildProcess,
    session_id: String,
    /// Agente lanzado (`opencode`, `agy`, `devin`).
    engine: String,
    /// Opciones que ofrece el agente (`configOptions` de ACP).
    config: Value,
    history: Arc<Mutex<Vec<Value>>>,
    last_used: std::time::Instant,
    cancelled: Arc<std::sync::atomic::AtomicBool>,
    /// Hay un `session/prompt` en curso (F38). Solo entonces los eventos del
    /// agente son de la ejecución abierta; antes son el replay de `session/load`.
    prompting: Arc<std::sync::atomic::AtomicBool>,
    projection: ProjectionHandle,
}

/// Eventos del agente que dejan rastro en la ejecución (resultado, herramientas
/// y uso), solo mientras hay un prompt en curso.
fn for_run(prompting: &std::sync::atomic::AtomicBool, update: &Value) -> bool {
    prompting.load(std::sync::atomic::Ordering::SeqCst)
        && matches!(update["sessionUpdate"].as_str(), Some("agent_message_chunk" | "tool_call" | "usage_update"))
}

/// Escribe en la ejecución lo que aporta un evento del prompt en curso.
fn attribute(conn: &rusqlite::Connection, run: i64, update: &Value) -> rusqlite::Result<()> {
    match update["sessionUpdate"].as_str() {
        Some("agent_message_chunk") => {
            if let Some(text) = update.pointer("/content/text").and_then(Value::as_str) { crate::runs::append_result(conn, run, text)?; }
        }
        Some("usage_update") => crate::runs::usage(conn, run, crate::runs::Usage::acp(update))?,
        _ => {}
    }
    match crate::capabilities::acp_tool(update) {
        Some((name, detail)) => crate::capabilities::store_tool(conn, run, &name, &detail),
        None => Ok(()),
    }
}

/// Categorías de opción que el IDE deja cambiar. El modo queda fuera: en
/// algunos agentes incluye saltarse los permisos.
const EDITABLE: [&str; 2] = ["model", "thought_level"];

/// Comprueba que la opción existe, es editable y admite ese valor.
fn allowed(config: &Value, id: &str, value: &str) -> bool {
    config.as_array().into_iter().flatten().any(|o| {
        o["id"].as_str() == Some(id)
            && o["category"].as_str().is_some_and(|c| EDITABLE.contains(&c))
            && o["options"].as_array().into_iter().flatten().any(|x| x["value"].as_str() == Some(value))
    })
}

/// Solo las opciones editables, para la interfaz.
fn editable(config: &Value) -> Value {
    Value::Array(config.as_array().into_iter().flatten().filter(|o| o["category"].as_str().is_some_and(|c| EDITABLE.contains(&c))).cloned().collect())
}

/// Reaplica las opciones guardadas, el modelo primero: en OpenCode 2.4.6
/// cambiar de modelo devuelve el razonamiento a `default` y cambia sus
/// valores, así que aplicarlo después borraría la variante elegida.
/// Antigravity falla si el modelo o el razonamiento ya no existen. OpenCode
/// falla si el modelo efectivo no es el guardado: el turno no va a otro modelo.
fn reapply(rpc: &Rpc, session_id: &str, mut config: Value, chosen: serde_json::Map<String, Value>, engine: &str) -> Result<Value, String> {
    let model = config.as_array().into_iter().flatten().find(|o| o["category"] == "model").and_then(|o| o["id"].as_str()).map(str::to_owned);
    // Sin opción de modelo, OpenCode la llama `model`: lo guardado sigue contando.
    let model_id = model.clone().unwrap_or_else(|| "model".into());
    let wanted = chosen.get(&model_id).and_then(Value::as_str).map(str::to_owned);
    let mut chosen: Vec<(String, Value)> = chosen.into_iter().collect();
    chosen.sort_by_key(|(key, _)| Some(key.as_str()) != model.as_deref());
    for (key, value) in chosen {
        let Some(value) = value.as_str() else { continue };
        if !allowed(&config, &key, value) {
            if engine == "agy" && matches!(key.as_str(), "model" | "thought_level") {
                return Err(format!("la opción guardada {key} ya no está disponible; se conserva la conversación"));
            }
            continue;
        }
        if let Ok(r) = rpc.request("session/set_config_option", json!({ "sessionId": session_id, "configId": key, "value": value }), INIT) {
            if r.get("configOptions").is_some() {
                config = r["configOptions"].clone();
            }
        }
    }
    if let (true, Some(wanted)) = (engine == "opencode", wanted) {
        let current = current_value(&config, &model_id);
        if current != Some(wanted.as_str()) {
            return Err(format!("OpenCode no ofrece el modelo guardado {wanted} (efectivo: {}); no se envía el turno a otro modelo", current.unwrap_or("desconocido")));
        }
    }
    Ok(config)
}

fn current_value<'a>(config: &'a Value, id: &str) -> Option<&'a str> {
    config.as_array()?.iter().find(|o| o["id"] == id)?["currentValue"].as_str()
}

/// OpenCode: lo guardado es lo efectivo. Al cambiar de modelo la variante
/// vuelve a `default`; guardar el `currentValue` evita reintroducir al reabrir
/// una variante vieja que la interfaz ya no mostraba.
fn persist_effective(conn: &rusqlite::Connection, id: i64, config: &Value) -> CmdResult<()> {
    for o in editable(config).as_array().into_iter().flatten() {
        if let (Some(key), Some(value)) = (o["id"].as_str(), o["currentValue"].as_str()) {
            db::set_session_option(conn, id, key, value).map_err(err)?;
        }
    }
    Ok(())
}

/// Cambia una opción del agente y la guarda. En OpenCode guarda lo efectivo
/// y falla si el agente no aplicó el valor pedido.
fn set_config(p: &mut Proc, db: &Mutex<rusqlite::Connection>, id: i64, key: &str, value: &str) -> CmdResult<()> {
    let r = p.rpc.request("session/set_config_option", json!({ "sessionId": p.session_id, "configId": key, "value": value }), INIT)?;
    if r["configOptions"].is_array() { p.config = r["configOptions"].clone(); }
    let conn = db.lock().map_err(err)?;
    if p.engine != "opencode" { return db::set_session_option(&conn, id, key, value).map_err(err); }
    persist_effective(&conn, id, &p.config)?;
    match current_value(&p.config, key) {
        Some(current) if current == value => Ok(()),
        current => Err(format!("OpenCode no aplicó {key}={value} (efectivo: {})", current.unwrap_or("desconocido"))),
    }
}

/// Recupera una sesión OpenCode cuyo modelo guardado fue retirado: valida y
/// aplica el nuevo modelo sin persistir ningún valor provisional si falla o no
/// se confirma como efectivo.
fn recover_model_option(p: &mut Proc, db: &Mutex<rusqlite::Connection>, id: i64, key: &str, value: &str) -> CmdResult<Value> {
    if !allowed(&p.config, key, value) {
        return Err("esa opción no está disponible en este agente".into());
    }
    let r = p.rpc.request("session/set_config_option", json!({ "sessionId": p.session_id, "configId": key, "value": value }), INIT)?;
    if r["configOptions"].is_array() {
        p.config = r["configOptions"].clone();
    }
    match current_value(&p.config, key) {
        Some(current) if current == value => {
            persist_effective(&*db.lock().map_err(err)?, id, &p.config)?;
            Ok(editable(&p.config))
        }
        current => Err(format!("OpenCode no aplicó {key}={value} (efectivo: {})", current.unwrap_or("desconocido"))),
    }
}

/// Razonamiento delegado explícito (Antigravity y OpenCode): si el modelo no
/// lo ofrece, falla antes del prompt.
fn apply_effort(p: &mut Proc, db: &Mutex<rusqlite::Connection>, id: i64, value: &str) -> CmdResult<()> {
    let key = p.config.as_array().and_then(|options| options.iter().find(|o| o["category"] == "thought_level")).and_then(|o| o["id"].as_str()).ok_or("este modelo no ofrece selección de razonamiento")?.to_string();
    if !allowed(&p.config, &key, value) { return Err("el nivel de razonamiento delegado no está disponible para este modelo".into()); }
    set_config(p, db, id, &key, value)
}

impl Drop for Proc {
    fn drop(&mut self) {
        let _ = self.rpc.notify_with("session/cancel", json!({ "sessionId": self.session_id }));
        self.rpc.close_input();

    }
}

type Slot = Arc<Mutex<Option<Proc>>>;
/// Clave «sesión:id» → (sesión, id JSON de la petición, opciones).
type Pending = Arc<Mutex<HashMap<String, (i64, Value, Value)>>>;

/// Eventos de permiso pendientes de una sesión, ordenados por clave. El tercer
/// elemento guarda `{ options, event }`.
fn live_events(pending: &HashMap<String, (i64, Value, Value)>, session: i64) -> Vec<Value> {
    let mut out: Vec<(&String, Value)> = pending.iter().filter(|(_, (sid, _, _))| *sid == session).map(|(k, (_, _, v))| (k, v["event"].clone())).filter(|(_, e)| !e.is_null()).collect();
    out.sort_by(|a, b| a.0.cmp(b.0));
    out.into_iter().map(|(_, e)| e).collect()
}

#[derive(Default)]
pub struct Acp {
    procs: Mutex<HashMap<i64, Slot>>,
    /// Permisos sin contestar.
    pending: Pending,
    projection_budget: Arc<Budget>,
}

#[derive(Serialize, Clone)]
struct Event {
    id: i64,
    msg: Value,
}

/// Shared by the real worker and the pipe fixture. Projection commits before
/// publication; the sink runs after the projection mutex has been released.
fn publish_observed(projection: &ProjectionHandle, msg: Value, sink: impl FnOnce(Value)) {
    projection.observe(&msg);
    sink(msg);
}

fn projection_scope(conn: &rusqlite::Connection, session: &db::Session) -> CmdResult<Scope> {
    if !ENGINES.contains(&session.engine.as_str()) || session.parent_session.is_some()
        || session.delegated_by_pm || crate::chat::is_pm(conn, session.id).map_err(err)? {
        return Err("la proyección solo admite sesiones directas ACP".into());
    }
    let project = crate::workspace::project_path(conn, &session.project)?;
    if project != session.project { return Err("el ámbito del proyecto ha cambiado".into()); }
    let host_id = db::get_setting(conn, "runtime.host-id").map_err(err)?.ok_or("sin identidad de host")?;
    if !db::valid_identity_uuid(&host_id) { return Err("identidad de host inválida".into()); }
    let scope = Scope { host_id, project, session_id: session.id.to_string() };
    if !scope.bounded() { return Err("ámbito demasiado grande para proyección".into()); }
    Ok(scope)
}

fn authorized_projection_scope(conn: &rusqlite::Connection, id: i64, expected_host: &str, expected_project: &str) -> CmdResult<Scope> {
    let session = db::session(conn, id).map_err(err)?.ok_or("la sesión ya no existe")?;
    // Never use a renderer-supplied path for filesystem resolution.
    if session.project != expected_project { return Err("la sesión no pertenece al proyecto esperado".into()); }
    let scope = projection_scope(conn, &session)?;
    if scope.host_id != expected_host { return Err("el host de ejecución ha cambiado".into()); }
    Ok(scope)
}

/// Partial ACP observations only. Reading cannot attach, spawn, load history,
/// create a slot or inherit any permission. The normal main-webview guard applies.
#[tauri::command]
pub async fn session_acp_partial_projection(app: AppHandle, id: i64, expected_host: String, expected_project: String, after: Option<Cursor>) -> CmdResult<ProjectionRead> {
    crate::background_read(app, move |state| {
        let scope = {
            let conn = state.db.lock().map_err(err)?;
            authorized_projection_scope(&conn, id, &expected_host, &expected_project)?
        };
        state.acp.read_projection(id, &scope, after.as_ref())
    }).await
}

impl Acp {
    fn read_projection(&self, id: i64, scope: &Scope, after: Option<&Cursor>) -> CmdResult<ProjectionRead> {
        let slot = self.procs.lock().map_err(err)?.get(&id).cloned();
        let projection = match slot {
            Some(slot) => match slot.try_lock() {
                Ok(guard) => guard.as_ref().map(|p| p.projection.clone()),
                Err(std::sync::TryLockError::WouldBlock) => return Ok(ProjectionHandle::Unavailable("process_slot_busy").read(scope, after)),
                Err(std::sync::TryLockError::Poisoned(_)) => return Err("cerrojo de proceso ACP dañado".into()),
            },
            None => None,
        };
        // All process locks have been released before reading the projection.
        Ok(projection.unwrap_or(ProjectionHandle::Unavailable("no_retained_process_projection")).read(scope, after))
    }
    pub fn delegation_models(&self, app: &AppHandle, state: &AppState, session: &db::Session) -> CmdResult<(String, Vec<crate::routing::Model>)> {
        self.ensure(app, state, session)?;
        let slot = self.slot(session.id)?;
        let guard = slot.lock().map_err(err)?;
        let config = &guard.as_ref().ok_or("la sesión no está en marcha")?.config;
        let options = config.as_array().ok_or("el proveedor no informa opciones")?;
        let model = options.iter().find(|o| o["category"] == "model").ok_or("el proveedor no ofrece selección de modelo")?;
        let key = model["id"].as_str().ok_or("opción de modelo sin identificador")?.to_owned();
        let efforts: Vec<String> = options.iter().find(|o| o["category"] == "thought_level")
            .and_then(|o| o["options"].as_array()).into_iter().flatten()
            .filter_map(|o| o["value"].as_str().map(str::to_owned)).collect();
        let models = model["options"].as_array().into_iter().flatten().filter_map(|o| {
            Some(crate::routing::Model { id: o["value"].as_str()?.to_owned(), efforts: efforts.clone(), current: o["value"] == model["currentValue"] })
        }).collect();
        Ok((key, models))
    }

    // Internal queue preparation only: the claimed run is already active.
    pub fn apply_delegation_model(&self, app: &AppHandle, state: &AppState, session: &db::Session, key: &str, value: &str) -> CmdResult<()> {
        self.ensure(app, state, session)?;
        let slot = self.slot(session.id)?;
        let mut guard = slot.lock().map_err(err)?;
        let p = guard.as_mut().ok_or("la sesión no está en marcha")?;
        if !allowed(&p.config, key, value) { return Err("el modelo delegado ya no está disponible".into()); }
        let applied = set_config(p, &state.db, session.id, key, value);
        store_history(state, session.id, &p.history, &p.config)?;
        applied
    }

    fn admit(&self, state: &AppState, current: i64) -> CmdResult<()> {
        let limit = crate::providers::concurrency_limit(&*state.db.lock().map_err(err)?,"agy");
        let mut busy = 0;
        let mut idle = Vec::new();
        let procs = self.procs.lock().map_err(err)?;
        for (id,slot) in procs.iter().filter(|(id,_)| **id != current) {
            match slot.try_lock() {
                Ok(mut guard) => {
                    if guard.as_ref().is_some_and(|p|p.engine=="agy" && p.rpc.alive()) {
                        if !state.tracker.get(*id).running && self.pending_for(*id)==0 { idle.extend(guard.take()); }
                        else { busy+=1; }
                    }
                }
                Err(_) => busy+=1,
            }
        }
        drop(procs);
        drop(idle);
        if busy >= limit { Err("Antigravity alcanzó su límite de procesos activos; espera a que termine una ejecución".into()) } else { Ok(()) }
    }

    /// Eventos `permission` sin contestar de una sesión, como los vio la interfaz.
    pub fn pending_events(&self, id: i64) -> Vec<Value> {
        self.pending.lock().map(|p| live_events(&p, id)).unwrap_or_default()
    }

    /// Permisos sin contestar de una sesión.
    pub fn pending_for(&self, id: i64) -> usize {
        self.pending.lock().map(|p| p.values().filter(|(sid, _, _)| *sid == id).count()).unwrap_or(0)
    }

    /// Si hay un proceso vivo o arrancando (cerrojo ocupado) del agente `engine`.
    pub fn running(&self, engine: &str) -> bool {
        let Ok(procs) = self.procs.try_lock() else { return true };
        procs.values().any(|slot| match slot.try_lock() {
            Ok(p) => p.as_ref().is_some_and(|p| p.engine == engine && p.rpc.alive()),
            Err(_) => true,
        })
    }

    fn slot(&self, id: i64) -> CmdResult<Slot> {
        Ok(self.procs.lock().map_err(err)?.entry(id).or_default().clone())
    }

    /// Proceso y sesión del agente, arrancándolo y cargando la sesión si hace
    /// falta. La carga reproduce el historial como `session/update`.
    fn ensure(&self, app: &AppHandle, state: &AppState, session: &db::Session) -> CmdResult<(Arc<Rpc>, String)> {
        self.ensure_inner(app, state, session, None).map(|(rpc, sid, _)| (rpc, sid))
    }

    fn ensure_inner(&self, app: &AppHandle, state: &AppState, session: &db::Session, recover_model: Option<(&str, &str)>) -> CmdResult<(Arc<Rpc>, String, Option<Value>)> {
        // Projection admission is optional; failed scope/budget never blocks ACP.
        let scope = state.db.lock().ok().and_then(|conn| projection_scope(&conn, session).ok());
        let slot = self.slot(session.id)?;
        let mut guard = slot.lock().map_err(err)?;
        if let Some(p) = guard.as_mut() {
            if p.rpc.alive() {
                p.last_used = std::time::Instant::now();
                return Ok((p.rpc.clone(), p.session_id.clone(), None));
            }
        }
        *guard = None;

        let engine = session.engine.as_str();
        if engine == "agy" { self.admit(state,session.id)?; }
        let agy_root = (engine == "agy").then(|| crate::antigravity::root(app, session)).transpose()?;
        let mut cmd = match &agy_root {
            Some(root) => crate::antigravity::command(app, session, root)?,
            None => crate::cli::command(program(engine)),
        };
        cmd.arg("acp");
        if engine == "agy" {
            crate::antigravity::configure(&mut cmd, agy_root.as_ref().ok_or("sin perfil de Antigravity")?, crate::antigravity::reader(session))?;
        }
        #[cfg(unix)] { use std::os::unix::process::CommandExt; cmd.process_group(0); }
        let (input, stdin) = crate::provider_input::pipe().map_err(err)?;
        cmd.current_dir(session.cwd()).stdin(input).stdout(Stdio::piped()).stderr(Stdio::null());
        if let Some(path) = login_path() {
            cmd.env("PATH", path);
        }
        let mut child = crate::cli::ChildProcess(cmd.spawn().map_err(|e| format!("no se pudo arrancar {engine} ({e}); comprueba que está instalado"))?);
        drop(cmd);
        let stdout = child.stdout.take().ok_or("sin salida del agente")?;

        let (id, handle, pending) = (session.id, app.clone(), self.pending.clone());
        let cwd = std::path::PathBuf::from(session.cwd());
        let controlled = engine == "agy";
        let read_only = crate::antigravity::reader(session);
        let skill_roots: Vec<std::path::PathBuf> = [
            app.path().resource_dir().ok().map(|p|p.join("src-tauri/resources/skills")),
            cfg!(dev).then(||std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/skills"))
        ].into_iter().flatten().filter(|p|p.is_dir()).collect();
        let history = Arc::new(Mutex::new(Vec::<Value>::new()));
        let captured = history.clone();
        let prompting = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let live = prompting.clone();
        let projection = self.projection_budget.handle(scope);
        let emit = move |msg: Value| {
            let _ = handle.emit("session", Event { id, msg });
        };
        let on_emit = {
            let (emit, projection) = (emit.clone(), projection.clone());
            move |msg| publish_observed(&projection, msg, &emit)
        };
        let tracker_handle = app.clone();
        let is_subsession = session.parent_session.is_some() || session.delegated_by_pm;
        let rpc = Rpc::start_provider(
            stdout,
            stdin,
            move |rpc, msg| match msg {
                Incoming::Notification { method, params } => {
                    if method == "session/update" {
                        let update = &params["update"];
                        if visible_update(update) {
                            if let Ok(mut h) = captured.lock() { h.push(update.clone()); }
                        }
                        if matches!(update["sessionUpdate"].as_str(), Some("session_compacted" | "context_compacted")) {
                            crate::capabilities::on_compacted(&tracker_handle, id);
                        }
                        if update["sessionUpdate"] == json!("agent_message_chunk") {
                            if let Some(text) = update.pointer("/content/text").and_then(Value::as_str) {
                                tracker_handle.state::<AppState>().tracker.chunk(id, text);
                            }
                        }
                        // El replay de `session/load` es historial, no la ejecución abierta (F38).
                        if for_run(&live, update) {
                            crate::runs::on_active(&tracker_handle, id, |conn, run| attribute(conn, run, update));
                        }
                        on_emit(json!({ "type": "update", "update": update }));
                    }
                }
                Incoming::Request { id: rid, method, params } => {
                    if method != "session/request_permission" {
                        let _ = rpc.respond_error(rid, "Filigranas no ofrece este método");
                        return;
                    }
                    let (request_kind, request_paths, _) = crate::autoapprove::acp_request(&params["toolCall"]);
                    let skill_read = request_kind == crate::autoapprove::Kind::Read && !request_paths.is_empty()
                        && request_paths.iter().all(|p|skill_roots.iter().any(|root|crate::autoapprove::inside(root,p)));
                    if controlled && !skill_read && !crate::antigravity::permits(&cwd, &params["toolCall"], read_only) {
                        let _ = rpc.respond(rid, json!({ "outcome": { "outcome": "cancelled" } }));
                        on_emit(json!({ "type": "policy_denied", "origin": "Antigravity", "reason": "La herramienta excede el alcance autorizado de esta sesión." }));
                        return;
                    }
                    // Nivel de permisos de la sesión: Filigranas puede aprobar por su cuenta.
                    let mode = tracker_handle.state::<AppState>().permissions.get(id);
                    let (kind, paths, command) = crate::autoapprove::acp_request(&params["toolCall"]);
                    let decision = crate::autoapprove::evaluate_for_session(mode, &cwd, kind, &paths, command.as_deref(), is_subsession);
                    if let crate::autoapprove::PolicyDecision::DenyPolicy { origin, reason } = &decision {
                        let _ = rpc.respond(rid, json!({ "outcome": { "outcome": "cancelled" } }));
                        on_emit(json!({ "type": "policy_denied", "origin": origin, "reason": reason }));
                        return;
                    }
                    if decision == crate::autoapprove::PolicyDecision::Allow && (!controlled || matches!(kind, crate::autoapprove::Kind::Read | crate::autoapprove::Kind::Edit)) {
                        if let Some(option) = pick_option(&params["options"], "accept") {
                            let _ = rpc.respond(rid, json!({ "outcome": { "outcome": "selected", "optionId": option } }));
                            on_emit(json!({ "type": "auto_approved", "toolCall": params["toolCall"] }));
                            return;
                        }
                    }
                    let key = format!("{id}:{rid}");
                    crate::runs::on_active(&tracker_handle, id, |conn, run| crate::runs::phase(conn, run, "waiting_approval"));
                    let (origin, reason) = match decision {
                        crate::autoapprove::PolicyDecision::Ask { origin, reason } => (origin, reason),
                        _ => ("CLI / proveedor", Some("El proveedor no ofrece aprobación puntual compatible con la política.".into())),
                    };
                    let event = json!({ "type": "permission", "requestId": key, "toolCall": params["toolCall"], "options": params["options"], "origin": origin, "reason": reason });
                    // Se guarda también el evento tal y como lo vio la interfaz, para rehidratarla (ver `pending_events`).
                    if let Ok(mut p) = pending.lock() {
                        p.insert(key.clone(), (id, rid, json!({ "options": params["options"], "event": event })));
                    }
                    on_emit(event);
                }
                Incoming::Closed => {
                    if let Ok(mut p) = pending.lock() {
                        p.retain(|_, (sid, _, _)| *sid != id);
                    }
                    tracker_handle.state::<AppState>().tracker.exited(id);
                    on_emit(json!({ "type": "exit" }));
                }
            },
            true,
        );

        let fail = |child: &mut Child, e: String| {
            let _ = child.kill();
            let _ = child.wait();
            explain(engine, e)
        };
        let init = rpc.request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
                "clientInfo": { "name": "filigranas", "title": "Filigranas", "version": env!("CARGO_PKG_VERSION") },
            }),
            INIT,
        );
        let init = match init {
            Ok(v) => v,
            Err(e) => return Err(fail(&mut child, format!("{engine} no arrancó: {e}"))),
        };
        if init["protocolVersion"] != 1 { return Err(fail(&mut child, "versión ACP incompatible".into())); }
        let can_load = init.pointer("/agentCapabilities/loadSession") == Some(&json!(true));
        let base = json!({ "cwd": session.cwd(), "mcpServers": [] });

        // A failed recovery must never replace the provider identity.
        let (session_id, res) = if !session.provider_session.is_empty() {
            if !can_load { return Err(fail(&mut child, "el proveedor no permite recuperar esta conversación; se conserva su identidad".into())); }
            let mut params = base.clone();
            params["sessionId"] = json!(session.provider_session);
            emit(json!({ "type": "replay" }));
            match rpc.request("session/load", params, INIT) {
                Ok(res) => (session.provider_session.clone(), res),
                Err(e) => return Err(fail(&mut child, format!("no se pudo recuperar la conversación; vuelve a intentarlo sin cambiar de sesión: {e}"))),
            }
        } else {
            let res = match rpc.request("session/new", base, INIT) {
                Ok(v) => v,
                Err(e) => return Err(fail(&mut child, e)),
            };
            let Some(sid) = res["sessionId"].as_str().filter(|id| !id.is_empty()) else {
                return Err(fail(&mut child, "el agente no devolvió la sesión".into()));
            };
            if let Err(e) = db::set_provider_session(&*state.db.lock().map_err(err)?, session.id, sid) {
                return Err(fail(&mut child, err(e)));
            }
            (sid.to_string(), res)
        };
        // Recuperación explícita de `set_option(model)` en OpenCode: arranca/carga
        // sin reaplicar el modelo retirado y solo confirma, persiste y conserva el
        // proceso si el nuevo modelo es válido y queda aplicado como efectivo.
        if let (true, Some((key, value))) = (engine == "opencode", recover_model) {
            let mut proc = Proc {
                rpc: rpc.clone(),
                _child: child,
                engine: engine.to_string(),
                session_id: session_id.clone(),
                config: res["configOptions"].clone(),
                history,
                last_used: std::time::Instant::now(),
                cancelled: Arc::new(std::sync::atomic::AtomicBool::new(false)),
                prompting,
                projection,
            };
            let opts = recover_model_option(&mut proc, &state.db, session.id, key, value)?;
            let old = crate::providers::health(&*state.db.lock().map_err(err)?, engine);
            crate::providers::observe(app, crate::providers::Health {
                id: engine.into(),
                connected: Some(true),
                observed_at: crate::providers::now(),
                message: "Cuenta conectada mediante ACP".into(),
                config: proc.config.clone(),
                capabilities: init["agentCapabilities"].clone(),
                ..old
            })?;
            let model = proc.config
                .as_array()
                .and_then(|opts| opts.iter().find(|o| o["category"] == json!("model")))
                .and_then(|o| {
                    let current = o["currentValue"].as_str()?;
                    let name = o["options"].as_array()?.iter().find(|x| x["value"].as_str() == Some(current)).and_then(|x| x["name"].as_str());
                    Some(name.unwrap_or(current).to_string())
                })
                .or_else(|| res.pointer("/models/currentModelId").and_then(Value::as_str).map(str::to_string));
            emit(json!({ "type": "ready", "model": model, "options": opts }));
            store_history(state, session.id, &proc.history, &proc.config)?;
            *guard = Some(proc);
            return Ok((rpc, session_id, Some(opts)));
        }
        // Reaplicar lo elegido antes en el IDE (sobrevive a reinicios).
        let chosen = db::session_options(&*state.db.lock().map_err(err)?, session.id).map_err(err)?;
        let config = match reapply(&rpc, &session_id, res["configOptions"].clone(), chosen, engine) {
            Ok(config) => config,
            Err(e) => return Err(fail(&mut child, e)),
        };
        if engine == "opencode" {
            if let Err(e) = persist_effective(&*state.db.lock().map_err(err)?, session.id, &config) { return Err(fail(&mut child, e)); }
        }
        if engine == "agy" {
            // An untrusted persisted/native mode must not bypass strict review.
            if let Err(e) = rpc.request("session/set_config_option", json!({"sessionId":session_id,"configId":"mode","value":"default"}), INIT) {
                return Err(fail(&mut child, format!("no se pudo fijar el modo seguro: {e}")));
            }
        }
        if engine == "agy" || engine == "opencode" {
            let old = crate::providers::health(&*state.db.lock().map_err(err)?,engine);
            crate::providers::observe(app, crate::providers::Health {id:engine.into(),connected:Some(true),observed_at:crate::providers::now(),message:"Cuenta conectada mediante ACP".into(),config:config.clone(),capabilities:init["agentCapabilities"].clone(),..old})?;
        }
        // Modelo actual, para la cabecera.
        let model = config
            .as_array()
            .and_then(|opts| opts.iter().find(|o| o["category"] == json!("model")))
            .and_then(|o| {
                let current = o["currentValue"].as_str()?;
                let name = o["options"].as_array()?.iter().find(|x| x["value"].as_str() == Some(current)).and_then(|x| x["name"].as_str());
                Some(name.unwrap_or(current).to_string())
            })
            .or_else(|| res.pointer("/models/currentModelId").and_then(Value::as_str).map(str::to_string));
        emit(json!({ "type": "ready", "model": model, "options": editable(&config) }));

        store_history(state, session.id, &history, &config)?;
        *guard = Some(Proc { rpc: rpc.clone(), _child: child, engine: engine.to_string(), session_id: session_id.clone(), config, history, last_used: std::time::Instant::now(), cancelled: Arc::new(std::sync::atomic::AtomicBool::new(false)), prompting, projection });
        Ok((rpc, session_id, None))
    }

    /// Arranca (o reanuda) la sesión para pintar su historial.
    pub fn attach(&self, app: &AppHandle, state: &AppState, session: &db::Session) -> CmdResult<()> {
        // A running transcript belongs to the backend, independently of the view.
        let live = {
            let slot = self.slot(session.id)?;
            let guard = slot.lock().map_err(err)?;
            guard.as_ref().filter(|p| p.rpc.alive()).map(|p| (p.history.lock().map(|h| h.clone()).unwrap_or_default(), p.config.clone()))
        };
        // Reopening an idle view reads SQLite and does not start a CLI process.
        let cached = if live.is_some() { None } else {
            let conn = state.db.lock().map_err(err)?;
            read_history(&conn, session.id)?
        };
        if let Some((events, config)) = live.or(cached) {
            let emit = |msg: Value| { let _ = app.emit("session", Event { id:session.id, msg }); };
            emit(json!({"type":"replay"}));
            for update in events { emit(json!({"type":"update","update":update})); }
            emit(json!({"type":"ready","options":editable(&config),"running":state.tracker.get(session.id).running}));
            Ok(())
        } else { self.ensure(app, state, session).map(|_| ()) }
    }
}

struct DispatchedPrompt {
    rpc: Arc<Rpc>,
    pending: PendingRequest,
    history: Arc<Mutex<Vec<Value>>>,
    config: Value,
    cancelled: Arc<std::sync::atomic::AtomicBool>,
    prompting: Arc<std::sync::atomic::AtomicBool>,
    projection: ProjectionHandle,
    model: Option<String>,
}

/// Mantiene juntos la comprobación de Detener y el envío de `session/prompt`.
fn dispatch_prompt(
    slot: &Mutex<Option<Proc>>,
    db: &Mutex<rusqlite::Connection>,
    gate: &crate::automation::DispatchGate,
    generation: u64,
    text: &str,
) -> CmdResult<DispatchedPrompt> {
    let guard = slot.lock().map_err(err)?;
    let proc = guard.as_ref().filter(|p| p.rpc.alive()).ok_or("la sesión no está en marcha")?;
    let _wire = gate.enter(db, generation)?;
    let model = proc
        .config
        .as_array()
        .and_then(|opts| opts.iter().find(|o| o["category"] == "model"))
        .and_then(|o| o["currentValue"].as_str())
        .map(str::to_owned);
    proc.cancelled.store(false, std::sync::atomic::Ordering::SeqCst);
    proc.projection.observe(&json!({"type":"projection_prompt_started"}));
    proc.prompting.store(true, std::sync::atomic::Ordering::SeqCst);
    let pushed = if let Ok(mut h) = proc.history.lock() {
        h.push(json!({"sessionUpdate":"user_message_chunk","content":{"type":"text","text":text}}));
        true
    } else {
        false
    };
    let pending = match proc.rpc.send_request(
        "session/prompt",
        json!({ "sessionId": proc.session_id, "prompt": [{ "type": "text", "text": text }] }),
    ) {
        Ok(pending) => pending,
        Err(e) => {
            proc.prompting.store(false, std::sync::atomic::Ordering::SeqCst);
            if pushed {
                if let Ok(mut h) = proc.history.lock() {
                    h.pop();
                }
            }
            return Err(e);
        }
    };
    Ok(DispatchedPrompt {
        rpc: proc.rpc.clone(),
        pending,
        history: proc.history.clone(),
        config: proc.config.clone(),
        cancelled: proc.cancelled.clone(),
        prompting: proc.prompting.clone(),
        projection: proc.projection.clone(),
        model,
    })
}

impl Acp {
    /// Envía el mensaje. El turno termina cuando responde `session/prompt`.
    pub fn send(&self, app: &AppHandle, state: &AppState, session: &db::Session, text: String, (run, generation): (i64, u64), effort: Option<&str>) -> CmdResult<()> {
        let (_rpc, sid) = self.ensure(app, state, session)?;
        // Antigravity no tiene system prompt: una sesión de proveedor nueva
        // recibe las políticas aunque el turno se preparase con la anterior.
        let text = if sid != session.provider_session {
            crate::capabilities::acp_preamble(text, session.parent_session.is_some() || session.delegated_by_pm)
        } else { text };
        let (id, handle, engine) = (session.id, app.clone(), session.engine.clone());
        let slot = self.slot(id)?;
        if engine == "agy" || engine == "opencode" {
            if let Some(value) = effort.filter(|value| *value != "auto") {
                let mut guard = slot.lock().map_err(err)?;
                let proc = guard.as_mut().ok_or("la sesión no está en marcha")?;
                apply_effort(proc, &state.db, id, value)?;
            }
        }
        let DispatchedPrompt { rpc, pending, history, config, cancelled, prompting, projection, model } =
            dispatch_prompt(&slot, &state.db, &state.dispatch_gate, generation, &text)?;
        // El turno ya se envió. Si falla esta escritura, se vuelve a guardar al cerrarlo.
        let _ = store_history(state, id, &history, &config);
        crate::runs::record(app, |conn| crate::runs::usage(conn, run, crate::runs::Usage { model, ..Default::default() }).map_err(err));
        state.tracker.started(id);
        crate::claude::notify_subsession(app, id);
        std::thread::spawn(move || {
            let tracker = &handle.state::<AppState>().tracker;
            let result = pending.wait(TURN);
            prompting.store(false, std::sync::atomic::Ordering::SeqCst);
            let stored = store_history(&handle.state::<AppState>(), id, &history, &config);
            let result = stored.and(result);
            let msg = match result {
                Ok(res) => {
                    crate::runs::record(&handle, |conn| crate::runs::usage(conn, run, crate::runs::Usage::acp_result(&res)).map_err(err));
                    let quota = if engine == "agy" { history.lock().ok().and_then(|h| quota_notice(&result_text(&h))) } else { None };
                    let outcome = match res["stopReason"].as_str() {
                        _ if quota.is_some() => "paused_quota",
                        Some("end_turn") => "completed",
                        Some("cancelled") => "cancelled",
                        _ => "failed",
                    };
                    crate::runs::record(&handle, |conn| crate::runs::finish(conn, run, outcome).map_err(err));
                    tracker.finished(id, None);
                    crate::claude::notify_subsession(&handle, id);
                    if let Some(reason) = quota {
                        crate::handoff::pause(&handle, id, &reason);
                        let mut health = crate::providers::health(&handle.state::<AppState>().db.lock().unwrap_or_else(|p| p.into_inner()),"agy");
                        health.quota_model = config.as_array().and_then(|o| o.iter().find(|o| o["category"]=="model")).and_then(|o| o["currentValue"].as_str()).map(str::to_owned);
                        health.quota_observed_at = Some(crate::providers::now());
                        health.message = "Cuota agotada para el modelo utilizado; cuota agregada desconocida".into();
                        let _ = crate::providers::observe(&handle,health);
                        json!({"type":"error","message":reason})
                    } else {
                        if engine == "agy" && res.pointer("/usage/inputTokens").is_some() {
                            let mut health = crate::providers::health(&handle.state::<AppState>().db.lock().unwrap_or_else(|p|p.into_inner()),"agy");
                            health.quota_model = None;
                            health.quota_observed_at = None;
                            health.observed_at = crate::providers::now();
                            health.message = "Cuenta conectada mediante ACP".into();
                            let _ = crate::providers::observe(&handle,health);
                        }
                        json!({ "type": "turn_end", "stopReason": res["stopReason"] })
                    }
                }
                Err(_) if cancelled.load(std::sync::atomic::Ordering::SeqCst) => {
                    crate::runs::record(&handle, |conn| crate::runs::finish(conn,run,"cancelled").map_err(err));
                    tracker.finished(id,None);
                    crate::claude::notify_subsession(&handle,id);
                    json!({"type":"turn_end","stopReason":"cancelled"})
                }
                Err(e) => {
                    let message = explain(&engine, e);
                    tracker.finished(id, Some(&format!("error: {message}")));
                    crate::claude::notify_subsession(&handle, id);
                    let quota = crate::handoff::quota_reason(&message);
                    let outcome = if quota.is_some() { "paused_quota" } else if !rpc.alive() { "interrupted" } else { "failed" };
                    crate::runs::record(&handle, |conn| {
                        crate::runs::result(conn,run,None,Some(&message)).map_err(err)?;
                        crate::runs::finish(conn, run, outcome).map_err(err)
                    });
                    if let Some(reason) = quota {
                        crate::handoff::pause(&handle, id, &reason);
                    }
                    json!({ "type": "error", "message": message })
                }
            };
            publish_observed(&projection, msg, |msg| { let _ = handle.emit("session", Event { id, msg }); });
        });
        Ok(())
    }

    fn interrupt_guard(&self, id: i64, p: &Proc) -> CmdResult<()> {
        p.cancelled.store(true, std::sync::atomic::Ordering::SeqCst);
        let waiting: Vec<Value> = {
            let mut pending = self.pending.lock().map_err(err)?;
            let keys: Vec<String> = pending.iter().filter(|(_, (sid, _, _))| *sid == id).map(|(k, _)| k.clone()).collect();
            keys.iter().filter_map(|k| pending.remove(k)).map(|(_, rid, _)| rid).collect()
        };
        for rid in waiting {
            let _ = p.rpc.respond(rid, json!({ "outcome": { "outcome": "cancelled" } }));
        }
        p.rpc.notify_with("session/cancel", json!({ "sessionId": p.session_id }))
    }

    /// Cancela el turno y da por canceladas las peticiones de permiso
    /// pendientes, como pide el protocolo.
    pub fn interrupt(&self, id: i64) -> CmdResult<()> {
        let slot = self.slot(id)?;
        let guard = slot.lock().map_err(err)?;
        let p = guard.as_ref().filter(|p| p.rpc.alive()).ok_or("la sesión no está en marcha")?;
        self.interrupt_guard(id, p)
    }

    fn spawn_close_fallback(app: &AppHandle, id: i64, expected: Option<i64>) {
        let handle = app.clone();
        std::thread::spawn(move || {
            let state = handle.state::<AppState>();
            let _ = state.tracker.wait_idle(id, Duration::from_secs(5));
            let Ok(_admission) = state.chat_gate.lock() else { return; };
            let active = state.db.lock().ok().and_then(|conn| crate::runs::active(&conn, &crate::runs::session_scope(id)).ok().flatten());
            if expected.is_some() && active == expected { let _ = state.acp.close(id); }
        });
    }

    pub fn interrupt_bounded(&self, app: &AppHandle, id: i64) -> CmdResult<()> {
        let expected = crate::runs::active(&*app.state::<AppState>().db.lock().map_err(err)?, &crate::runs::session_scope(id))?;
        self.interrupt(id)?;
        Self::spawn_close_fallback(app, id, expected);
        Ok(())
    }

    /// Solo cancela el prompt del intento observado. El slot impide que arranque otro
    /// prompt entre la comprobación y el envío de la notificación de sesión.
    fn cancel_live_prompt(
        &self,
        slot: &Mutex<Option<Proc>>,
        db: &Mutex<rusqlite::Connection>,
        id: i64,
        run: i64,
        deadline: std::time::Instant,
    ) -> CmdResult<()> {
        let guard = slot.try_lock().map_err(|_| "la sesión aún no está disponible")?;
        let p = guard.as_ref().filter(|p| p.rpc.alive() && p.prompting.load(std::sync::atomic::Ordering::SeqCst))
            .ok_or("no hay ningún prompt en marcha")?;
        if crate::runs::active(&*db.lock().map_err(err)?, &crate::runs::session_scope(id))? != Some(run) {
            return Err("el turno ya no admite la interrupción".into());
        }
        let mut pending = self.pending.try_lock().map_err(|_| "hay una respuesta de permiso en curso")?;
        let keys: Vec<String> = pending.iter().filter(|(_, (sid, _, _))| *sid == id).map(|(key, _)| key.clone()).collect();
        for key in keys {
            let rid = pending[&key].1.clone();
            p.rpc.respond_before(rid, json!({ "outcome": { "outcome": "cancelled" } }), deadline)?;
            pending.remove(&key);
        }
        drop(pending);
        p.rpc.notify_before("session/cancel", json!({ "sessionId": p.session_id }), deadline)?;
        p.cancelled.store(true, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }

    pub fn interrupt_for_halt(&self, app: &AppHandle, id: i64, run: i64, deadline: std::time::Instant, first: bool) -> CmdResult<()> {
        use std::time::Instant;
        let state = app.state::<AppState>();
        let slot = self.slot(id)?;
        self.cancel_live_prompt(&slot, &state.db, id, run, deadline)?;
        let wait = Duration::from_secs(5);
        if first && deadline.saturating_duration_since(Instant::now()) > wait {
            let handle = app.clone();
            let slot = Arc::downgrade(&slot);
            std::thread::spawn(move || {
                let state = handle.state::<AppState>();
                let _ = state.tracker.wait_idle(id, wait);
                let Some(slot) = slot.upgrade() else { return };
                let Ok(mut guard) = slot.try_lock() else { return };
                let Some(p) = guard.as_mut().filter(|p| p.rpc.alive() && p.prompting.load(std::sync::atomic::Ordering::SeqCst)) else { return };
                let Ok(conn) = state.db.try_lock() else { return };
                let active = crate::runs::active(&conn, &crate::runs::session_scope(id));
                if active.ok().flatten() == Some(run) && crate::provider_input::check_deadline(deadline).is_ok() {
                    // Señala este proceso sin esperar su salida ni ejecutar el Drop de ACP.
                    let _ = p._child.kill();
                }
            });
        }
        Ok(())
    }

    /// `Ok(false)` si la petición no es de ACP.
    pub fn respond(&self, app: &AppHandle, request_id: &str, decision: &str) -> CmdResult<bool> {
        let Some((id, rid, options)) = self.pending.lock().map_err(err)?.remove(request_id) else { return Ok(false) };
        let slot = self.slot(id)?;
        let guard = slot.lock().map_err(err)?;
        let p = guard.as_ref().ok_or("la sesión ya no está en marcha")?;
        let outcome = match pick_option(&options["options"], decision) {
            Some(option) => json!({ "outcome": "selected", "optionId": option }),
            None => json!({ "outcome": "cancelled" }),
        };
        if let Err(error)=p.rpc.respond(rid.clone(), json!({ "outcome": outcome })) {
            self.pending.lock().map_err(err)?.insert(request_id.into(),(id,rid,options));
            return Err(error);
        }
        drop(guard);
        if self.pending_for(id) == 0 {
            crate::runs::on_active(app, id, |conn, run| crate::runs::phase(conn, run, "running"));
        }
        Ok(true)
    }

    /// Cambia una opción (modelo o razonamiento) y la guarda para las
    /// siguientes ejecuciones. Devuelve las opciones editables actualizadas.
    pub fn set_option(&self, app: &AppHandle, state: &AppState, session: &db::Session, key: &str, value: &str) -> CmdResult<Value> {
        if crate::runs::session_active(&*state.db.lock().map_err(err)?,session.id).map_err(err)? {
            return Err("espera a que termine el turno para cambiar sus opciones".into());
        }
        let recover = (session.engine == "opencode" && key == "model").then_some((key, value));
        if let (_, _, Some(opts)) = self.ensure_inner(app, state, session, recover)? {
            return Ok(opts);
        }
        let slot = self.slot(session.id)?;
        let mut guard = slot.lock().map_err(err)?;
        let p = guard.as_mut().ok_or("la sesión no está en marcha")?;
        if !allowed(&p.config, key, value) {
            return Err("esa opción no está disponible en este agente".into());
        }
        let applied = set_config(p, &state.db, session.id, key, value);
        store_history(state, session.id, &p.history, &p.config)?;
        applied.map(|_| editable(&p.config))
    }

    pub fn shutdown(&self) {
        if let Ok(mut procs) = self.procs.lock() { procs.clear(); }
        if let Ok(mut pending) = self.pending.lock() { pending.clear(); }
    }

    pub fn close(&self, id: i64) -> CmdResult<()> {
        self.procs.lock().map_err(err)?.remove(&id); // Drop termina el proceso
        self.pending.lock().map_err(err)?.retain(|_, (sid, _, _)| *sid != id);
        Ok(())
    }
}

pub fn start_reaper(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(30));
        let state = app.state::<AppState>();
        let mut idle = Vec::new();
        if let Ok(procs) = state.acp.procs.lock() {
            for (id,slot) in procs.iter() {
                if state.tracker.get(*id).running || state.acp.pending_for(*id)>0 { continue; }
                if let Ok(mut proc) = slot.try_lock() {
                    if proc.as_ref().is_some_and(|p|p.last_used.elapsed()>Duration::from_secs(180)) { idle.extend(proc.take()); }
                }
            }
        }
        drop(idle);
    });
}

pub fn migrate(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS acp_transcripts (
        session_id INTEGER PRIMARY KEY REFERENCES sessions(id), events TEXT NOT NULL, config TEXT NOT NULL
    );")
}

fn visible_update(update: &Value) -> bool {
    matches!(update["sessionUpdate"].as_str(), Some("user_message_chunk" | "agent_message_chunk" | "tool_call" | "tool_call_update" | "plan"))
}

fn store_history(state: &AppState, id: i64, history: &Mutex<Vec<Value>>, config: &Value) -> CmdResult<()> {
    let events = serde_json::to_string(&*history.lock().map_err(err)?).map_err(err)?;
    let conn = state.db.lock().map_err(err)?;
    conn.execute("INSERT INTO acp_transcripts(session_id,events,config) VALUES(?1,?2,?3)
        ON CONFLICT(session_id) DO UPDATE SET events=excluded.events,config=excluded.config",
        rusqlite::params![id,events,serde_json::to_string(config).map_err(err)?]).map_err(err)?;
    Ok(())
}

type Transcript = (Vec<Value>, Value);
/// Borra el transcript guardado de una sesión ACP.
pub fn delete_history(conn: &rusqlite::Connection, id: i64) -> CmdResult<()> {
    conn.execute("DELETE FROM acp_transcripts WHERE session_id=?1", [id]).map_err(err)?;
    Ok(())
}

fn read_history(conn: &rusqlite::Connection, id: i64) -> CmdResult<Option<Transcript>> {
    use rusqlite::OptionalExtension;
    let row: Option<(String,String)> = conn.query_row("SELECT events,config FROM acp_transcripts WHERE session_id=?1", [id], |r| Ok((r.get(0)?,r.get(1)?))).optional().map_err(err)?;
    row.map(|(events,config)| Ok((serde_json::from_str(&events).map_err(err)?,serde_json::from_str(&config).map_err(err)?))).transpose()
}

/// Visible user/assistant text retained when an ACP chat becomes a coordinator.
pub fn chat_messages(conn: &rusqlite::Connection, id: i64) -> CmdResult<Vec<Value>> {
    let mut items: Vec<Value> = Vec::new();
    for event in read_history(conn, id)?.map(|(events, _)| events).unwrap_or_default() {
        let user = match event["sessionUpdate"].as_str() {
            Some("user_message_chunk") => true,
            Some("agent_message_chunk") => false,
            _ => continue,
        };
        let Some(text) = event.pointer("/content/text").and_then(Value::as_str) else { continue };
        let kind = if user { "userMessage" } else { "agentMessage" };
        if let Some(last) = items.last_mut().filter(|last| last["type"] == kind) {
            if user {
                let joined = format!("{}{text}", last["content"][0]["text"].as_str().unwrap_or_default());
                last["content"][0]["text"] = json!(joined);
            } else {
                last["text"] = json!(format!("{}{text}", last["text"].as_str().unwrap_or_default()));
            }
        } else {
            let id = uuid::Uuid::new_v4().to_string();
            items.push(if user { json!({"id":id,"type":kind,"content":[{"type":"text","text":text}]}) }
                else { json!({"id":id,"type":kind,"text":text,"by":"Antigravity"}) });
        }
    }
    Ok(items)
}

fn result_text(events: &[Value]) -> String {
    let mut text = String::new();
    for update in events {
        if update["sessionUpdate"] == "user_message_chunk" { text.clear(); }
        if update["sessionUpdate"] == "agent_message_chunk" {
            if let Some(chunk) = update.pointer("/content/text").and_then(Value::as_str) { text.push_str(chunk); }
        }
    }
    text
}

fn quota_notice(text: &str) -> Option<String> {
    // Observed official ACP 1.5.18 response: an end_turn containing this notice,
    // without a JSON-RPC error or usage. Do not classify ordinary prose about quotas.
    text.trim_start().starts_with("⚠ Individual quota reached.")
        .then(|| format!("cuota agotada: {}", text.trim().chars().take(240).collect::<String>()))
}

pub fn last_result(conn: &rusqlite::Connection, id: i64) -> CmdResult<String> {
    Ok(read_history(conn,id)?.map(|(events,_)| result_text(&events)).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    #[test]
    fn live_events_returns_the_permission_event_each_ui_saw_for_that_session() {
        let mut pending: HashMap<String, (i64, Value, Value)> = HashMap::new();
        let ev = |k: &str| json!({ "type": "permission", "requestId": k, "toolCall": { "kind": "execute" } });
        pending.insert("7:1".into(), (7, json!(1), json!({ "options": [], "event": ev("7:1") })));
        pending.insert("7:2".into(), (7, json!(2), json!({ "options": [], "event": ev("7:2") })));
        pending.insert("8:1".into(), (8, json!(1), json!({ "options": [], "event": ev("8:1") })));
        // Una entrada sin evento (formato antiguo) no se ofrece.
        pending.insert("7:3".into(), (7, json!(3), json!([])));
        let list = live_events(&pending, 7);
        assert_eq!(list.iter().map(|e| e["requestId"].as_str().unwrap()).collect::<Vec<_>>(), vec!["7:1", "7:2"]);
        assert!(live_events(&pending, 99).is_empty());
    }

    use super::*;

    #[test]
    fn transcript_and_identity_survive_database_reopening_without_a_provider_process() {
        let file = std::env::temp_dir().join(format!("filigranas-acp-{}.db",uuid::Uuid::new_v4()));
        let id = {
            let conn = db::open(&file).unwrap();
            let s = db::create_session(&conn,"/synthetic","agy","native-original",&["test"]).unwrap();
            let events = json!([
                {"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"First"}},
                {"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Original result"}}
            ]);
            conn.execute("INSERT INTO acp_transcripts VALUES(?1,?2,'[]')",rusqlite::params![s.id,events.to_string()]).unwrap();
            s.id
        };
        {
            let conn = db::open(&file).unwrap();
            assert_eq!(db::session(&conn,id).unwrap().unwrap().provider_session,"native-original");
            assert_eq!(last_result(&conn,id).unwrap(),"Original result");
            assert!(read_history(&conn,id+1).unwrap().is_none());
        }
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn f38_session_load_replay_is_not_attributed_to_the_new_run() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let s = db::create_session(&conn,"/synthetic","agy","native-original",&["test"]).unwrap();
        let scope = crate::runs::session_scope(s.id);
        let start = |prompt: &str| {
            let run = crate::runs::prepare(&conn,"/synthetic",&scope,"agy",Some(s.id),None,prompt,false).unwrap();
            let tx = conn.unchecked_transaction().unwrap();
            crate::runs::begin_prepared(&tx,"/synthetic",&scope,"agy",Some(s.id),None,Some(run)).unwrap();
            tx.commit().unwrap();
            run
        };
        let old = start("first");
        crate::runs::result(&conn,old,Some("HISTORICAL REPLAY"),None).unwrap();
        crate::runs::finish(&conn,old,"completed").unwrap();
        // Mismo recorrido que el callback de `ensure`.
        let deliver = |prompting: &AtomicBool, update: Value| {
            if for_run(prompting, &update) {
                let run = crate::runs::dispatched_for_session(&conn, s.id).unwrap().unwrap();
                attribute(&conn, run, &update).unwrap();
            }
        };
        let chunk = |text: &str| json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}});
        let tool = |cmd: &str| json!({"sessionUpdate":"tool_call","kind":"execute","rawInput":{"command":cmd}});
        // El run nuevo ya está en marcha cuando un proceso nuevo carga la sesión.
        let run = start("second");
        let prompting = AtomicBool::new(false);
        deliver(&prompting, chunk("HISTORICAL REPLAY"));
        deliver(&prompting, tool("agent-reach historical"));
        deliver(&prompting, json!({"sessionUpdate":"usage_update","used":999,"size":1000}));
        // Prompt nuevo: sus eventos sí son de la ejecución.
        prompting.store(true, Ordering::SeqCst);
        deliver(&prompting, chunk("CURRENT ANSWER"));
        deliver(&prompting, tool("agent-reach current"));
        prompting.store(false, Ordering::SeqCst);
        deliver(&prompting, chunk(" late"));
        crate::runs::finish(&conn,run,"completed").unwrap();
        let (result, context): (Option<String>, Option<i64>) = conn.query_row("SELECT result,context_tokens FROM task_runs WHERE id=?1",[run],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!(result.as_deref(), Some("CURRENT ANSWER"));
        assert_eq!(context, None, "el uso del replay no es de esta ejecución");
        let tools: Vec<(i64,String)> = conn.prepare("SELECT run_id,detail FROM capability_tools").unwrap()
            .query_map([],|r|Ok((r.get(0)?,r.get(1)?))).unwrap().collect::<Result<_,_>>().unwrap();
        assert_eq!(tools, vec![(run, "agent-reach current".to_string())]);
        let old_result: Option<String> = conn.query_row("SELECT result FROM task_runs WHERE id=?1",[old],|r|r.get(0)).unwrap();
        assert_eq!(old_result.as_deref(), Some("HISTORICAL REPLAY"));
    }

    #[test]
    fn quota_notice_from_real_end_turn_is_not_success_or_ordinary_quota_discussion() {
        assert!(quota_notice("\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 130h45m22s.\n").is_some());
        assert!(quota_notice("The quota checker was implemented successfully.").is_none());
        assert!(!visible_update(&json!({"sessionUpdate":"agent_thought_chunk","content":{"text":"private reasoning"}})));
    }

    #[test]
    fn decisions_map_to_offered_options() {
        let options = json!([
            { "optionId": "a1", "kind": "allow_once" },
            { "optionId": "a2", "kind": "allow_always" },
            { "optionId": "r1", "kind": "reject_once" },
        ]);
        assert_eq!(pick_option(&options, "accept").as_deref(), Some("a1"));
        assert_eq!(pick_option(&options, "acceptForSession").as_deref(), Some("a1"));
        assert_eq!(pick_option(&options, "decline").as_deref(), Some("r1"));
        assert_eq!(pick_option(&options, "cancel"), None);
        // Si el agente no ofrece «siempre», vale una vez; sin rechazo, se cancela.
        let only_once = json!([{ "optionId": "x", "kind": "allow_once" }]);
        assert_eq!(pick_option(&only_once, "acceptForSession").as_deref(), Some("x"));
        assert_eq!(pick_option(&only_once, "decline"), None);
    }

    #[test]
    fn only_model_and_reasoning_are_editable() {
        let config = json!([
            { "id": "model", "category": "model", "options": [{ "value": "a" }, { "value": "b" }] },
            { "id": "mode", "category": "mode", "options": [{ "value": "bypass" }] },
            { "id": "thought_level", "category": "thought_level", "options": [{ "value": "high" }] }
        ]);
        assert!(allowed(&config, "model", "b"));
        assert!(!allowed(&config, "model", "z"));
        assert!(!allowed(&config, "mode", "bypass"));
        assert!(allowed(&config, "thought_level", "high"));
        let shown = editable(&config);
        let ids: Vec<&str> = shown.as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["model", "thought_level"]);
    }

    #[test]
    fn auth_errors_get_a_hint() {
        assert!(explain("devin", "Authentication required".into()).contains("devin auth login"));
        assert_eq!(explain("opencode", "otra cosa".into()), "otra cosa");
    }

    /// `configOptions` como las devuelve OpenCode 2.4.6: el razonamiento
    /// (`effort`, categoría `thought_level`) depende del modelo y vuelve a
    /// `default` al cambiar de modelo.
    fn opencode_config(model: &str, effort: &str) -> Value {
        let efforts: &[&str] = if model == "opencode/hy4-flash-free" { &["none", "high", "default"] } else { &["low", "high", "max", "default"] };
        json!([
            { "id": "model", "category": "model", "type": "select", "currentValue": model,
              "options": [{ "value": "opencode/deepseek-v4.1-flash-free" }, { "value": "opencode/hy4-flash-free" }] },
            { "id": "effort", "category": "thought_level", "type": "select", "currentValue": effort,
              "options": efforts.iter().map(|e| json!({ "value": e })).collect::<Vec<_>>() },
            { "id": "mode", "category": "mode", "type": "select", "currentValue": "build", "options": [{ "value": "build" }, { "value": "plan" }] }
        ])
    }

    /// Servidor ACP controlado con la semántica observada de OpenCode 2.4.6.
    /// Además, `low` se acepta sin aplicarse, para simular un agente que no
    /// cumple lo pedido.
    fn opencode_fake(seen: Arc<Mutex<Vec<Value>>>, start: (&'static str, &'static str)) -> Arc<Rpc> {
        let state = Mutex::new((start.0, start.1.to_owned()));
        let (reader, writer) = crate::rpc::tests::fake(move |msg, w| {
            seen.lock().unwrap().push(msg.clone());
            if msg["method"] != "session/set_config_option" { return; }
            let mut s = state.lock().unwrap();
            let value = msg["params"]["value"].as_str().unwrap().to_owned();
            let ok = match msg["params"]["configId"].as_str() {
                Some("model") if value.ends_with("-free") => { *s = (if value.contains("hy4") { "opencode/hy4-flash-free" } else { "opencode/deepseek-v4.1-flash-free" }, "default".into()); true }
                Some("effort") if opencode_config(s.0, "default")[1]["options"].as_array().unwrap().iter().any(|o| o["value"] == value) => {
                    if value != "low" { s.1 = value.clone(); }
                    true
                }
                _ => false,
            };
            let reply = if ok { json!({ "jsonrpc": "2.0", "id": msg["id"], "result": { "configOptions": opencode_config(s.0, &s.1) } }) }
                else { json!({ "jsonrpc": "2.0", "id": msg["id"], "error": { "code": -32602, "message": format!("Invalid params: not found: {value}") } }) };
            crate::rpc::tests::write(w, reply);
        });
        Rpc::start_with(reader, writer, |_, _| {}, true)
    }

    /// Proceso de agente sobre el servidor controlado. El hijo es el propio
    /// ejecutable de pruebas con `--list`: existe en macOS, Linux y Windows.
    fn test_proc(rpc: Arc<Rpc>, engine: &str, config: Value) -> Proc {
        let child = crate::cli::command(std::env::current_exe().unwrap()).arg("--list")
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        Proc { rpc, _child: crate::cli::ChildProcess(child), session_id: "ses_1".into(), engine: engine.into(), config,
            history: Arc::default(), last_used: std::time::Instant::now(), cancelled: Arc::default(), prompting: Arc::default(),
            projection: ProjectionHandle::Unavailable("test") }
    }

    fn stored(conn: &Mutex<rusqlite::Connection>, id: i64) -> Value {
        Value::Object(db::session_options(&conn.lock().unwrap(), id).unwrap())
    }

    #[test]
    fn opencode_persists_the_effective_variant_so_reopening_does_not_revive_an_old_one() {
        let conn = Mutex::new(db::open(std::path::Path::new(":memory:")).unwrap());
        let s = db::create_session(&conn.lock().unwrap(), "/synthetic", "opencode", "ses_1", &["test"]).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rpc = opencode_fake(seen.clone(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let mut p = test_proc(rpc, "opencode", opencode_config("opencode/deepseek-v4.1-flash-free", "default"));
        set_config(&mut p, &conn, s.id, "effort", "max").unwrap();
        assert_eq!(stored(&conn, s.id), json!({ "model": "opencode/deepseek-v4.1-flash-free", "effort": "max" }));
        // Cambio de modelo: OpenCode devuelve la variante a `default` y la interfaz lo muestra.
        set_config(&mut p, &conn, s.id, "model", "opencode/hy4-flash-free").unwrap();
        assert_eq!(current_value(&p.config, "effort"), Some("default"));
        assert_eq!(stored(&conn, s.id), json!({ "model": "opencode/hy4-flash-free", "effort": "default" }));
        // Vuelta a deepseek (que sí ofrece `max`): al reabrir no reaparece la variante vieja.
        set_config(&mut p, &conn, s.id, "model", "opencode/deepseek-v4.1-flash-free").unwrap();
        let reopened = opencode_fake(Arc::default(), ("opencode/hy4-flash-free", "default"));
        let config = reapply(&reopened, "ses_1", opencode_config("opencode/hy4-flash-free", "default"), db::session_options(&conn.lock().unwrap(), s.id).unwrap(), "opencode").unwrap();
        assert_eq!(current_value(&config, "model"), Some("opencode/deepseek-v4.1-flash-free"));
        assert_eq!(current_value(&config, "effort"), Some("default"));
    }

    #[test]
    fn opencode_delegated_variant_is_applied_or_fails_explicitly_before_the_prompt() {
        let conn = Mutex::new(db::open(std::path::Path::new(":memory:")).unwrap());
        let s = db::create_session(&conn.lock().unwrap(), "/synthetic", "opencode", "ses_1", &["test"]).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rpc = opencode_fake(seen.clone(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let mut p = test_proc(rpc, "opencode", opencode_config("opencode/deepseek-v4.1-flash-free", "default"));
        apply_effort(&mut p, &conn, s.id, "max").unwrap();
        assert_eq!(current_value(&p.config, "effort"), Some("max"));
        assert_eq!(stored(&conn, s.id)["effort"], "max");
        // `none` no existe para deepseek: error y nada llega al proveedor.
        let sent = seen.lock().unwrap().len();
        assert!(apply_effort(&mut p, &conn, s.id, "none").unwrap_err().contains("no está disponible"));
        assert_eq!(seen.lock().unwrap().len(), sent);
        // El agente acepta `low` sin aplicarlo: no se afirma aplicado y se guarda lo efectivo.
        let e = apply_effort(&mut p, &conn, s.id, "low").unwrap_err();
        assert!(e.contains("no aplicó effort=low") && e.contains("efectivo: max"), "{e}");
        assert_eq!(stored(&conn, s.id)["effort"], "max");
    }

    #[test]
    fn opencode_missing_saved_model_fails_instead_of_using_another_model() {
        let rpc = opencode_fake(Arc::default(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let chosen = serde_json::Map::from_iter([("model".into(), json!("opencode/retirado-free"))]);
        let e = reapply(&rpc, "ses_1", opencode_config("opencode/deepseek-v4.1-flash-free", "default"), chosen.clone(), "opencode").unwrap_err();
        assert!(e.contains("opencode/retirado-free") && e.contains("efectivo: opencode/deepseek-v4.1-flash-free"), "{e}");
        // Si el agente deja de informar el modelo, el efectivo es desconocido: tampoco se sigue.
        let no_model = json!([opencode_config("x", "default")[1].clone()]);
        let chosen = serde_json::Map::from_iter([("model".into(), json!("opencode/deepseek-v4.1-flash-free"))]);
        assert!(reapply(&rpc, "ses_1", no_model.clone(), chosen, "opencode").unwrap_err().contains("efectivo: desconocido"));
        // Sin modelo guardado no hay nada que exigir: se usa el que informe el agente.
        assert!(reapply(&rpc, "ses_1", no_model, serde_json::Map::new(), "opencode").is_ok());
    }

    #[test]
    fn opencode_recover_model_option_replaces_retired_model_without_losing_session() {
        let conn = Mutex::new(db::open(std::path::Path::new(":memory:")).unwrap());
        let s = db::create_session(&conn.lock().unwrap(), "/synthetic", "opencode", "ses_keep", &["test"]).unwrap();
        db::set_session_option(&conn.lock().unwrap(), s.id, "model", "opencode/retirado-free").unwrap();
        db::set_session_option(&conn.lock().unwrap(), s.id, "effort", "max").unwrap();

        // Antes de corregir, el arranque estricto (`reapply`) sigue bloqueado.
        let strict_rpc = opencode_fake(Arc::default(), ("opencode/deepseek-v4.1-flash-free", "default"));
        assert!(reapply(&strict_rpc, "ses_keep", opencode_config("opencode/deepseek-v4.1-flash-free", "default"), db::session_options(&conn.lock().unwrap(), s.id).unwrap(), "opencode").is_err());

        // Recuperación explícita con reemplazo válido: aplica y persiste modelo y variante efectivos.
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rpc = opencode_fake(seen.clone(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let mut p = test_proc(rpc, "opencode", opencode_config("opencode/deepseek-v4.1-flash-free", "default"));
        p.session_id = "ses_keep".into();
        let opts = recover_model_option(&mut p, &conn, s.id, "model", "opencode/hy4-flash-free").unwrap();
        assert_eq!(current_value(&opts, "model"), Some("opencode/hy4-flash-free"));
        assert_eq!(current_value(&opts, "effort"), Some("default"));
        assert_eq!(stored(&conn, s.id), json!({ "model": "opencode/hy4-flash-free", "effort": "default" }));
        assert_eq!(db::session(&conn.lock().unwrap(), s.id).unwrap().unwrap().provider_session, "ses_keep");
        // No se envía ningún prompt ni `mode`.
        assert!(seen.lock().unwrap().iter().all(|m| m["method"] == "session/set_config_option" && m["params"]["configId"] == "model"));
        // Tras resolverlo, `reapply` estricto vuelve a pasar para `send`/`attach`.
        let reopened = opencode_fake(Arc::default(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let config = reapply(&reopened, "ses_keep", opencode_config("opencode/deepseek-v4.1-flash-free", "default"), db::session_options(&conn.lock().unwrap(), s.id).unwrap(), "opencode").unwrap();
        assert_eq!(current_value(&config, "model"), Some("opencode/hy4-flash-free"));
    }

    #[test]
    fn opencode_recover_model_option_failed_attempts_preserve_retired_state_and_keep_strict_block() {
        let conn = Mutex::new(db::open(std::path::Path::new(":memory:")).unwrap());
        let s = db::create_session(&conn.lock().unwrap(), "/synthetic", "opencode", "ses_keep", &["test"]).unwrap();
        db::set_session_option(&conn.lock().unwrap(), s.id, "model", "opencode/retirado-free").unwrap();

        // 1. Reemplazo inválido (fuera de catálogo): se rechaza antes de enviar RPC.
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rpc = opencode_fake(seen.clone(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let mut p = test_proc(rpc, "opencode", opencode_config("opencode/deepseek-v4.1-flash-free", "default"));
        assert!(recover_model_option(&mut p, &conn, s.id, "model", "opencode/inexistente").unwrap_err().contains("no está disponible"));
        assert!(seen.lock().unwrap().is_empty());
        assert_eq!(stored(&conn, s.id), json!({ "model": "opencode/retirado-free" }));

        // 2. Fallo RPC al aplicar: conserva la elección anterior y sigue bloqueado.
        let (r_err, w_err) = crate::rpc::tests::fake(|msg, w| {
            crate::rpc::tests::write(w, json!({ "jsonrpc": "2.0", "id": msg["id"], "error": { "code": -32603, "message": "backend down" } }));
        });
        let rpc_err = Rpc::start_with(r_err, w_err, |_, _| {}, true);
        let mut p_err = test_proc(rpc_err, "opencode", opencode_config("opencode/deepseek-v4.1-flash-free", "default"));
        assert!(recover_model_option(&mut p_err, &conn, s.id, "model", "opencode/hy4-flash-free").is_err());
        assert_eq!(stored(&conn, s.id), json!({ "model": "opencode/retirado-free" }));

        // 3. El agente responde sin aplicar el modelo pedido (`currentValue` sigue siendo otro): no persiste el provisional.
        let (r_un, w_un) = crate::rpc::tests::fake(|msg, w| {
            crate::rpc::tests::write(w, json!({
                "jsonrpc": "2.0", "id": msg["id"],
                "result": { "configOptions": opencode_config("opencode/deepseek-v4.1-flash-free", "default") }
            }));
        });
        let rpc_unapplied = Rpc::start_with(r_un, w_un, |_, _| {}, true);
        let mut p_unapplied = test_proc(rpc_unapplied, "opencode", opencode_config("opencode/deepseek-v4.1-flash-free", "default"));
        let err = recover_model_option(&mut p_unapplied, &conn, s.id, "model", "opencode/hy4-flash-free").unwrap_err();
        assert!(err.contains("no aplicó model=opencode/hy4-flash-free"), "{err}");
        assert_eq!(stored(&conn, s.id), json!({ "model": "opencode/retirado-free" }));

        // Tras los tres fallos, `send`/`attach` (vía `reapply`) siguen bloqueados.
        let check_rpc = opencode_fake(Arc::default(), ("opencode/deepseek-v4.1-flash-free", "default"));
        assert!(reapply(&check_rpc, "ses_keep", opencode_config("opencode/deepseek-v4.1-flash-free", "default"), db::session_options(&conn.lock().unwrap(), s.id).unwrap(), "opencode").is_err());
    }

    #[test]
    fn antigravity_keeps_storing_the_requested_value() {
        let conn = Mutex::new(db::open(std::path::Path::new(":memory:")).unwrap());
        let s = db::create_session(&conn.lock().unwrap(), "/synthetic", "agy", "ses_1", &["test"]).unwrap();
        let rpc = opencode_fake(Arc::default(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let mut p = test_proc(rpc, "agy", opencode_config("opencode/deepseek-v4.1-flash-free", "default"));
        set_config(&mut p, &conn, s.id, "effort", "low").unwrap();
        assert_eq!(stored(&conn, s.id), json!({ "effort": "low" }));
    }

    #[test]
    fn opencode_saved_variant_survives_reopening_because_model_is_applied_first() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        // Proceso nuevo: OpenCode arranca con el modelo por defecto del usuario.
        let rpc = opencode_fake(seen.clone(), ("opencode/hy4-flash-free", "default"));
        let mut chosen = serde_json::Map::new();
        chosen.insert("effort".into(), json!("max"));
        chosen.insert("model".into(), json!("opencode/deepseek-v4.1-flash-free"));
        let config = reapply(&rpc, "ses_1", opencode_config("opencode/hy4-flash-free", "default"), chosen, "opencode").unwrap();
        assert_eq!(config[0]["currentValue"], "opencode/deepseek-v4.1-flash-free");
        assert_eq!(config[1]["currentValue"], "max", "la variante elegida es la efectiva");
        let order: Vec<Value> = seen.lock().unwrap().iter().map(|m| m["params"]["configId"].clone()).collect();
        assert_eq!(order, [json!("model"), json!("effort")]);
    }

    #[test]
    fn opencode_unavailable_saved_variant_is_skipped_without_inventing_one() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rpc = opencode_fake(seen.clone(), ("opencode/deepseek-v4.1-flash-free", "default"));
        let mut chosen = serde_json::Map::new();
        chosen.insert("effort".into(), json!("max"));
        chosen.insert("model".into(), json!("opencode/hy4-flash-free"));
        chosen.insert("mode".into(), json!("plan"));
        let config = reapply(&rpc, "ses_1", opencode_config("opencode/deepseek-v4.1-flash-free", "default"), chosen, "opencode").unwrap();
        // hy4 no ofrece `max`: queda `default`, que es lo que informa el agente.
        assert_eq!(config[0]["currentValue"], "opencode/hy4-flash-free");
        assert_eq!(config[1]["currentValue"], "default");
        // Ni el modo ni una variante ajena al modelo llegan al proveedor.
        assert_eq!(seen.lock().unwrap().len(), 1);
        let strict = reapply(&rpc, "ses_1", opencode_config("opencode/hy4-flash-free", "default"), serde_json::Map::from_iter([("thought_level".into(), json!("max"))]), "agy");
        assert!(strict.is_err());
    }

    #[test]
    fn opencode_permission_options_map_decisions_and_cancel_rejects() {
        // Opciones literales de OpenCode 2.4.6; «always» solo si la regla se puede guardar.
        let all = json!([
            { "optionId": "once", "kind": "allow_once", "name": "Allow once" },
            { "optionId": "always", "kind": "allow_always", "name": "Always allow" },
            { "optionId": "reject", "kind": "reject_once", "name": "Reject" }
        ]);
        let unsaved = json!([all[0].clone(), all[2].clone()]);
        for options in [&all, &unsaved] {
            assert_eq!(pick_option(options, "accept").as_deref(), Some("once"));
            assert_eq!(pick_option(options, "acceptForSession").as_deref(), Some("once"));
            assert_eq!(pick_option(options, "decline").as_deref(), Some("reject"));
            // `cancelled`: OpenCode lo trata como «reject».
            assert_eq!(pick_option(options, "cancel"), None);
        }
    }

    #[test]
    fn opencode_interrupt_answers_pending_permission_and_cancels_the_turn() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let rpc = opencode_fake(seen.clone(), ("opencode/deepseek-v4.1-flash-free", "max"));
        let acp = Acp::default();
        let proc = test_proc(rpc, "opencode", json!([]));
        acp.procs.lock().unwrap().insert(7, Arc::new(Mutex::new(Some(proc))));
        acp.pending.lock().unwrap().insert("7:41".into(), (7, json!(41), json!({ "options": [], "event": {} })));
        acp.pending.lock().unwrap().insert("8:41".into(), (8, json!(41), json!({ "options": [], "event": {} })));
        acp.interrupt(7).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while seen.lock().unwrap().len() < 2 && std::time::Instant::now() < deadline { std::thread::sleep(Duration::from_millis(10)); }
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen[0], json!({ "jsonrpc": "2.0", "id": 41, "result": { "outcome": { "outcome": "cancelled" } } }));
        assert_eq!(seen[1], json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": "ses_1" } }));
        assert_eq!(seen.len(), 2, "un único cancel, sin reintentos");
        assert_eq!(acp.pending_for(7), 0);
        assert_eq!(acp.pending_for(8), 1, "otra sesión conserva su permiso");
        assert!(acp.slot(7).unwrap().lock().unwrap().as_ref().unwrap().cancelled.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[test]
    fn halt_synchronized_with_acp_dispatch_blocks_late_prompt_and_orders_cancel_after_prompt() {
        let seen = Arc::new(Mutex::new(Vec::<String>::new()));
        let pending_prompt = Arc::new(Mutex::new(Option::<Value>::None));
        let (prompt_tx, prompt_rx) = std::sync::mpsc::channel();
        let (seen_s, pending_s) = (seen.clone(), pending_prompt.clone());
        let (reader, writer) = crate::rpc::tests::fake(move |msg, w| {
            let method = msg["method"].as_str().unwrap_or("").to_string();
            seen_s.lock().unwrap().push(method.clone());
            match method.as_str() {
                "session/prompt" => {
                    *pending_s.lock().unwrap() = Some(msg["id"].clone());
                    let _ = prompt_tx.send(());
                }
                "session/cancel" => {
                    // Un agente ACP real solo cancela un prompt ya recibido; si cancel llega antes, se ignora.
                    if let Some(id) = pending_s.lock().unwrap().take() {
                        crate::rpc::tests::write(w, json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "stopReason": "cancelled" },
                        }));
                    }
                }
                _ => {}
            }
        });
        struct PausedWrite {
            pipe: std::io::PipeWriter,
            barrier: Option<(std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>,
        }
        impl std::io::Write for PausedWrite {
            fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
                if let Some((entered, release)) = self.barrier.take() {
                    entered.send(()).unwrap();
                    release.recv_timeout(Duration::from_secs(5)).unwrap();
                }
                self.pipe.write(data)
            }

            fn flush(&mut self) -> std::io::Result<()> {
                self.pipe.flush()
            }
        }

        let (entered_tx, entered_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let writer = PausedWrite { pipe: writer, barrier: Some((entered_tx, release_rx)) };
        let rpc = Rpc::start_with(reader, writer, |_, _| {}, true);
        let acp = Acp::default();
        let proc = test_proc(rpc, "opencode", json!([]));
        acp.procs.lock().unwrap().insert(7, Arc::new(Mutex::new(Some(proc))));
        let slot = acp.slot(7).unwrap();
        let db = Mutex::new(db::open(std::path::Path::new(":memory:")).unwrap());
        let gate = crate::automation::DispatchGate::default();
        let limit = || std::time::Instant::now() + Duration::from_secs(5);

        let generation = gate.generation();
        gate.set_halted(&db, true, limit()).unwrap();
        let blocked = dispatch_prompt(&slot, &db, &gate, generation, "no debe salir")
            .err()
            .expect("Detener debe impedir el envío al proveedor");
        assert!(blocked.starts_with("work_halted:"), "{blocked}");
        assert!(seen.lock().unwrap().is_empty());
        assert!(slot.lock().unwrap().as_ref().unwrap().history.lock().unwrap().is_empty());

        gate.set_halted(&db, false, limit()).unwrap();
        assert!(dispatch_prompt(&slot, &db, &gate, generation, "reserva anterior").is_err());

        let res = std::thread::scope(|s| {
            let dispatch = s.spawn(|| dispatch_prompt(&slot, &db, &gate, gate.generation(), "turno en carrera").unwrap());
            entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            let short = std::time::Instant::now() + Duration::from_millis(30);
            assert!(gate.set_halted(&db, true, short).unwrap_err().contains("envío bloqueado"));

            let halt = s.spawn(|| {
                gate.set_halted(&db, true, limit()).unwrap();
                acp.interrupt(7).unwrap();
            });
            release_tx.send(()).unwrap();
            halt.join().unwrap();
            dispatch.join().unwrap().pending.wait(Duration::from_secs(5)).unwrap()
        });
        prompt_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(res["stopReason"], json!("cancelled"));
        assert_eq!(*seen.lock().unwrap(), ["session/prompt", "session/cancel"]);

    }

    #[test]
    fn halt_acp_preserves_permissions_on_expiry_and_only_cancels_the_matching_prompt() {
        use std::{io::{pipe, BufRead, BufReader}, time::Instant};

        let (reader, writer) = crate::provider_input::pipe().unwrap();
        let (provider_rx, _provider_tx) = pipe().unwrap();
        let rpc = Rpc::start_provider(provider_rx, writer, |_, _| {}, true);
        let acp = Acp::default();
        let slot = Mutex::new(Some(test_proc(rpc, "opencode", json!([]))));
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let id = db::create_session(&conn, "/proj-a", "opencode", "A", &["A"]).unwrap().id;
        let scope = crate::runs::session_scope(id);
        let first = crate::runs::prepare(&conn, "/proj-a", &scope, "opencode", Some(id), None, "uno", false).unwrap();
        crate::runs::finish(&conn, first, "completed").unwrap();
        let run = crate::runs::prepare(&conn, "/proj-a", &scope, "opencode", Some(id), None, "dos", false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='running' WHERE id=?1", [run]).unwrap();
        let db = Mutex::new(conn);
        let gate = crate::automation::DispatchGate::default();
        let limit = || Instant::now() + Duration::from_secs(5);

        let _prompt = dispatch_prompt(&slot, &db, &gate, gate.generation(), "dos").unwrap();
        acp.pending.lock().unwrap().insert("permiso".into(), (id, json!(41), json!({})));
        assert!(acp.cancel_live_prompt(&slot, &db, id, first, limit()).is_err());
        assert!(acp.cancel_live_prompt(&slot, &db, id, run, Instant::now()).unwrap_err().contains("plazo"));
        assert_eq!(acp.pending_for(id), 1);
        assert!(!slot.lock().unwrap().as_ref().unwrap().cancelled.load(std::sync::atomic::Ordering::SeqCst));

        let mut lines = BufReader::new(reader).lines().map(|line| serde_json::from_str::<Value>(&line.unwrap()).unwrap());
        assert_eq!(lines.next().unwrap()["method"], "session/prompt");
        let received = std::thread::spawn(move || lines.take(2).collect::<Vec<_>>());
        let cancelled = acp.cancel_live_prompt(&slot, &db, id, run, limit());
        drop(slot);
        cancelled.unwrap();
        assert_eq!(acp.pending_for(id), 0);
        let received = received.join().unwrap();
        assert_eq!(received[0]["result"]["outcome"]["outcome"], "cancelled");
        assert_eq!(received[1]["method"], "session/cancel");
    }

    /// Contra OpenCode real: un turno trivial de solo lectura con
    /// `opencode/deepseek-v4.1-flash-free` y variante `max`, fijados en la
    /// sesión (sin tocar la configuración global) y comprobados antes del
    /// prompt; después, reanudación con `session/load` y borrado de la sesión.
    /// `cargo test -- --ignored real_opencode_turn --nocapture`
    #[test]
    #[ignore]
    fn real_opencode_turn() {
        let dir = std::env::temp_dir();
        let start = || {
            let mut child = crate::cli::command("opencode")
                .arg("acp")
                .current_dir(&dir)
                .env("PATH", login_path().unwrap_or_default())
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let (tx, rx) = std::sync::mpsc::channel();
            let rpc = Rpc::start_with(
                child.stdout.take().unwrap(),
                child.stdin.take().unwrap(),
                move |rpc, msg| match msg {
                    Incoming::Notification { params, .. } => {
                        let _ = tx.send(params["update"].clone());
                    }
                    Incoming::Request { id, .. } => {
                        let _ = rpc.respond(id, json!({ "outcome": { "outcome": "cancelled" } }));
                    }
                    Incoming::Closed => {}
                },
                true,
            );
            rpc.request("initialize", json!({ "protocolVersion": 1, "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false } }), INIT).unwrap();
            (child, rpc, rx)
        };
        let base = json!({ "cwd": dir, "mcpServers": [] });

        const MODEL: &str = "opencode/deepseek-v4.1-flash-free";
        let (mut child, rpc, rx) = start();
        let new = rpc.request("session/new", base.clone(), INIT).unwrap();
        let sid = new["sessionId"].as_str().unwrap().to_string();
        let mut chosen = serde_json::Map::new();
        chosen.insert("model".into(), json!(MODEL));
        chosen.insert("effort".into(), json!("max"));
        let config = reapply(&rpc, &sid, new["configOptions"].clone(), chosen, "opencode").unwrap();
        let current = |category: &str| config.as_array().unwrap().iter().find(|o| o["category"] == category).map(|o| o["currentValue"].clone());
        if current("model") != Some(json!(MODEL)) || current("thought_level") != Some(json!("max")) {
            let _ = rpc.request("session/delete", json!({ "sessionId": sid }), INIT);
            let _ = child.kill();
            panic!("no se pudo fijar {MODEL} con max: {:?} {:?}; no se envía el prompt", current("model"), current("thought_level"));
        }
        let res = rpc.request("session/prompt", json!({ "sessionId": sid, "prompt": [{ "type": "text", "text": "Responde solo con la palabra: hola. No uses herramientas." }] }), Duration::from_secs(180));
        let updates: Vec<Value> = rx.try_iter().collect();
        eprintln!("prompt: {res:?}");
        let chunks: Vec<&str> = updates.iter().filter(|u| u["sessionUpdate"] == json!("agent_message_chunk")).filter_map(|u| u.pointer("/content/text").and_then(Value::as_str)).collect();
        eprintln!("updates: {:?}", updates.iter().map(|u| u["sessionUpdate"].as_str().unwrap_or("?")).collect::<Vec<_>>());
        eprintln!("chunks: {chunks:?}");
        let res = res.unwrap();
        assert_eq!(res["stopReason"], json!("end_turn"));
        assert!(chunks.concat().to_lowercase().contains("hola"), "respuesta: {chunks:?}");
        let _ = child.kill();
        let _ = child.wait();

        // Reanudar en otro proceso: la carga reproduce el mensaje del usuario.
        let (mut child, rpc, rx) = start();
        let mut params = base;
        params["sessionId"] = json!(sid);
        rpc.request("session/load", params, INIT).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let replay: Vec<Value> = rx.try_iter().collect();
        let deleted = rpc.request("session/delete", json!({ "sessionId": sid }), INIT);
        eprintln!("session/delete {sid}: {deleted:?}");
        assert!(replay.iter().any(|u| u["sessionUpdate"] == json!("user_message_chunk")), "sin historial: {replay:?}");
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(test)]
mod projection_tests {
    use super::*;
    use std::sync::{mpsc, Barrier};

    fn scope(id: &str) -> Scope {
        Scope { host_id: "host".into(), project: "/synthetic".into(), session_id: id.into() }
    }

    #[test]
    fn actual_rpc_ingress_commits_before_publication_without_a_view_or_provider() {
        let budget=Arc::new(Budget::default()); let scope=scope("1");
        let projection=budget.handle(Some(scope.clone()));
        let before=serde_json::to_value(projection.read(&scope,None)).unwrap();
        let start:Cursor=serde_json::from_value(before["through"].clone()).unwrap();
        let (reader,mut server)=std::io::pipe().unwrap();
        let appended=Arc::new(Barrier::new(2)); let release=Arc::new(Barrier::new(2));
        let (tx,rx)=mpsc::channel();
        let callback={
            let (projection,appended,release)=(projection.clone(),appended.clone(),release.clone());
            let mut first=true;
            move |_: &Rpc, incoming| {
                let msg=match incoming {
                    Incoming::Notification{method,params} if method=="session/update"=>json!({"type":"update","update":params["update"]}),
                    Incoming::Closed=>json!({"type":"exit"}),
                    _=>return,
                };
                publish_observed(&projection,msg,|msg| {
                    if first { first=false; appended.wait(); release.wait(); }
                    tx.send(msg).unwrap();
                });
            }
        };
        let _rpc=Rpc::start_with(reader,std::io::sink(),callback,true);
        let chunk=|text:&str|json!({"jsonrpc":"2.0","method":"session/update","params":{"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}}}});
        crate::rpc::tests::write(&mut server,chunk("prefix "));
        appended.wait();
        let middle=serde_json::to_value(projection.read(&scope,None)).unwrap();
        assert_eq!(middle["text"],"prefix "); assert_eq!(middle["through"]["sequence"],"1");
        let cursor:Cursor=serde_json::from_value(middle["through"].clone()).unwrap();
        crate::rpc::tests::write(&mut server,chunk("suffix"));
        release.wait(); rx.recv().unwrap(); rx.recv().unwrap();
        let replay=serde_json::to_value(projection.read(&scope,Some(&cursor))).unwrap();
        assert_eq!(replay["deltas"].as_array().unwrap().len(),1);
        assert_eq!(replay["deltas"][0]["text"],"suffix");
        assert_eq!(replay,serde_json::to_value(projection.read(&scope,Some(&cursor))).unwrap());
        let all=serde_json::to_value(projection.read(&scope,Some(&start))).unwrap();
        assert_eq!(all["deltas"].as_array().unwrap().len(),2);
        assert_eq!(serde_json::to_value(projection.read(&scope,None)).unwrap()["text"],"prefix suffix");
        drop(server); assert_eq!(rx.recv().unwrap()["type"],"exit");
        assert_eq!(serde_json::to_value(projection.read(&scope,None)).unwrap()["sourceClosedObserved"],true);
    }

    #[test]
    fn reading_absent_projection_does_not_create_slot_or_launch_provider() {
        let acp=Acp::default(); let scope=scope("1");
        for _ in 0..3 {
            assert!(matches!(acp.read_projection(1,&scope,None).unwrap(),ProjectionRead::Unavailable{..}));
        }
        assert!(acp.procs.lock().unwrap().is_empty());
        assert!(acp.pending.lock().unwrap().is_empty());
    }

    #[test]
    fn snapshot_of_busy_process_is_explicitly_unavailable_without_waiting_for_rpc() {
        let acp=Acp::default(); let slot=Arc::new(Mutex::new(None));
        acp.procs.lock().unwrap().insert(1,slot.clone());
        let _busy=slot.lock().unwrap();
        let value=serde_json::to_value(acp.read_projection(1,&scope("1"),None).unwrap()).unwrap();
        assert_eq!(value["status"],"unavailable"); assert_eq!(value["reason"],"process_slot_busy");
    }

    #[test]
    fn projection_admission_failure_never_suppresses_existing_event_publication() {
        let projection=ProjectionHandle::Unavailable("projection_budget_exhausted");
        let mut published=Vec::new();
        for msg in [json!({"type":"update","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"still delivered"}}}),
            json!({"type":"permission","requestId":"existing authority"}),json!({"type":"turn_end"})] {
            publish_observed(&projection,msg,|msg|published.push(msg));
        }
        assert_eq!(published.len(),3); assert_eq!(published[0]["update"]["content"]["text"],"still delivered");
    }

    #[test]
    fn command_scope_uses_backend_host_session_and_authorized_root() {
        let root=std::env::temp_dir().join(format!("filigranas-acp-projection-{}",uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("a")).unwrap(); std::fs::create_dir_all(root.join("b")).unwrap();
        let conn=db::open(std::path::Path::new(":memory:")).unwrap();
        let host=db::host_id(&conn).unwrap();
        let root_path=crate::paths::canonical(&root).unwrap();
        let root=crate::paths::to_string(&root_path);
        db::set_setting(&conn,"root",&root).unwrap();
        let a=crate::paths::to_string(&root_path.join("a"));
        let b=crate::paths::to_string(&root_path.join("b"));
        let session=db::create_session(&conn,&a,"agy","native",&["test"]).unwrap();
        let scope=authorized_projection_scope(&conn,session.id,&host,&a).unwrap();
        assert_eq!(scope.project,a); assert_eq!(scope.host_id,host); assert_eq!(scope.session_id,session.id.to_string());
        assert!(authorized_projection_scope(&conn,session.id,"another-host",&a).is_err());
        assert!(authorized_projection_scope(&conn,session.id,&host,&b).is_err());
        assert!(authorized_projection_scope(&conn,session.id+1,&host,&a).is_err());
        db::set_setting(&conn,"root",&b).unwrap();
        assert!(authorized_projection_scope(&conn,session.id,&host,&a).is_err());
        db::set_setting(&conn,"root",&root).unwrap();
        db::set_setting(&conn,"runtime.host-id","invalid-host").unwrap();
        assert!(authorized_projection_scope(&conn,session.id,"invalid-host",&a).is_err());
        let non_rfc="00000000-0000-4000-c000-000000000000";
        db::set_setting(&conn,"runtime.host-id",non_rfc).unwrap();
        assert!(authorized_projection_scope(&conn,session.id,non_rfc,&a).is_err());
        assert_eq!(db::get_setting(&conn,"runtime.host-id").unwrap().as_deref(),Some(non_rfc));
        std::fs::remove_dir_all(root).unwrap();
    }
}
