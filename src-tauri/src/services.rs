use std::{
    collections::{HashMap, VecDeque},
    io::Read,
    process::{Child, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{db, err, workspace::project_path, AppState, CmdResult};

const LOG_LIMIT: usize = 64 * 1024;

#[derive(Clone, Deserialize, Serialize)]
pub struct Service {
    id: String,
    name: String,
    command: String,
    port: Option<u16>,
}

#[derive(Deserialize)]
pub struct ServiceForm {
    id: Option<String>,
    name: String,
    command: String,
    port: Option<u16>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceView {
    #[serde(flatten)]
    service: Service,
    state: &'static str,
    pid: Option<u32>,
    exit_code: Option<i32>,
    logs: Option<String>,
    /// Identidad de la última ejecución, independiente del PID para que su reutilización no la confunda.
    run: Option<String>,
    /// RF-15: puerto anunciado por el propio proceso en su salida (`localhost:5173`), si lo hay.
    detected_port: Option<u16>,
    /// RF-15: el puerto efectivo (configurado o detectado) acepta conexiones. `None` si no aplica.
    port_open: Option<bool>,
}

/// Comando de arranque propuesto a partir de los archivos del proyecto. Proponer no guarda ni ejecuta.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceSuggestion {
    name: String,
    command: String,
    port: Option<u16>,
    source: &'static str,
}

const PROBE: Duration = Duration::from_millis(150);
const LOG_SCAN: usize = 16 * 1024;

/// Resultado inequívoco de una acción: quien la pide sabe si inició él la ejecución o ya existía.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceOutcome {
    outcome: &'static str,
    run: Option<String>,
    pid: Option<u32>,
}

const RUN_CHANGED: &str = "La ejecución cambió.";

type Log = Arc<Mutex<VecDeque<u8>>>;
type ProcessRef = Arc<Mutex<Process>>;

struct Process {
    run: String,
    child: Option<Child>,
    state: &'static str,
    exit_code: Option<i32>,
    logs: Log,
}

impl Process {
    fn refresh(&mut self) -> CmdResult<()> {
        let Some(child) = &mut self.child else {
            return Ok(());
        };
        if let Some(status) = child.try_wait().map_err(err)? {
            #[cfg(unix)]
            kill_tree(child.id());
            self.exit_code = status.code();
            self.state = if status.success() { "exited" } else { "failed" };
            self.child = None;
        }
        Ok(())
    }

    fn stop(&mut self) -> CmdResult<()> {
        let Some(child) = &mut self.child else {
            return Ok(());
        };
        kill_tree(child.id());
        if let Err(e) = child.kill() {
            if child.try_wait().map_err(err)?.is_none() {
                return Err(err(e));
            }
        }
        self.exit_code = child.wait().map_err(err)?.code();
        self.child = None;
        self.state = "stopped";
        Ok(())
    }
}

fn kill_tree(id: u32) {
    #[cfg(unix)]
    let _ = crate::cli::command("/bin/kill")
        .args(["-KILL", "--", &format!("-{id}")])
        .stderr(Stdio::null())
        .status();
    #[cfg(windows)]
    {
        let _ = crate::cli::command("taskkill")
            .args(["/F", "/T", "/PID", &id.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

fn collect(mut reader: impl Read + Send + 'static, log: Log) {
    thread::spawn(move || {
        let mut bytes = [0; 4096];
        while let Ok(count @ 1..) = reader.read(&mut bytes) {
            let Ok(mut log) = log.lock() else { break };
            let discard = (log.len() + count).saturating_sub(LOG_LIMIT);
            log.drain(..discard);
            log.extend(&bytes[..count]);
        }
    });
}

fn start(project: &str, service: &Service) -> CmdResult<ProcessRef> {
    #[cfg(unix)]
    let mut command = {
        use std::os::unix::process::CommandExt;
        let mut command = crate::cli::command("/bin/sh");
        command.args(["-c", &service.command]).process_group(0);
        command
    };
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = crate::cli::command("cmd.exe");
        command
            .args(["/D", "/S", "/C"])
            .raw_arg(format!("\"{}\"", service.command));
        command
    };
    if let Some(path) = crate::cli::login_path() {
        command.env("PATH", path);
    }
    if let Some(port) = service.port {
        command.env("PORT", port.to_string());
    }
    let mut child = command
        .current_dir(project)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(err)?;
    let logs = Arc::new(Mutex::new(VecDeque::new()));
    if let Some(stdout) = child.stdout.take() {
        collect(stdout, logs.clone());
    }
    if let Some(stderr) = child.stderr.take() {
        collect(stderr, logs.clone());
    }
    let process = Arc::new(Mutex::new(Process {
        run: uuid::Uuid::new_v4().to_string(),
        child: Some(child),
        state: "running",
        exit_code: None,
        logs,
    }));
    let observer = process.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(250));
        let Ok(mut process) = observer.lock() else { break };
        if process.refresh().is_err() || process.child.is_none() {
            break;
        }
    });
    Ok(process)
}

#[derive(Default)]
pub struct ServiceProcesses {
    projects: Mutex<HashMap<String, HashMap<String, ProcessRef>>>,
}

impl ServiceProcesses {
    /// No espera nunca al registro: `update_blockers` la llama con `state.db` tomada, y una
    /// acción en curso (que lanza o detiene un proceso) cuenta como servicio en ejecución.
    pub fn has_running(&self) -> CmdResult<bool> {
        let projects = match self.projects.try_lock() {
            Ok(projects) => projects,
            Err(std::sync::TryLockError::WouldBlock) => return Ok(true),
            Err(e) => return Err(err(e)),
        };
        for process in projects.values().flat_map(HashMap::values) {
            if process.lock().map_err(err)?.child.is_some() { return Ok(true); }
        }
        Ok(false)
    }

    pub fn shutdown(&self) {
        if let Ok(projects) = self.projects.lock() {
            for process in projects.values().flat_map(HashMap::values) {
                if let Ok(mut process) = process.lock() {
                    let _ = process.stop();
                }
            }
        }
    }
}

fn setting(project: &str) -> String {
    format!("local-services:{project}")
}

fn read(conn: &rusqlite::Connection, project: &str) -> CmdResult<Vec<Service>> {
    match db::get_setting(conn, &setting(project)).map_err(err)? {
        Some(value) => serde_json::from_str(&value).map_err(err),
        None => Ok(Vec::new()),
    }
}

fn write(conn: &rusqlite::Connection, project: &str, services: &[Service]) -> CmdResult<()> {
    db::set_setting(conn, &setting(project), &serde_json::to_string(services).map_err(err)?)
        .map_err(err)
}

#[tauri::command]
pub async fn services_list(app: AppHandle, project: String, logs_for: Option<String>) -> CmdResult<Vec<ServiceView>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut views = list(&state.db, &state.services, &project, logs_for.as_deref())?;
        probe_ports(&mut views);
        Ok(views)
    }).await.map_err(err)?
}

fn list(db: &Mutex<rusqlite::Connection>, runtime: &ServiceProcesses, project: &str, logs_for: Option<&str>) -> CmdResult<Vec<ServiceView>> {
    let (project, services) = {
        let conn = db.lock().map_err(err)?;
        let project = project_path(&conn, project)?;
        let services = read(&conn, &project)?;
        (project, services)
    };
    let registry = runtime.projects.lock().map_err(err)?;
    let processes = registry.get(&project);
    services.into_iter().map(|service| {
        let show_logs = logs_for == Some(service.id.as_str());
        let mut view = ServiceView { service, state: "stopped", pid: None, exit_code: None, logs: None, run: None, detected_port: None, port_open: None };
        if let Some(process) = processes.and_then(|p| p.get(&view.service.id)) {
            let process = process.lock().map_err(err)?;
            view.state = process.state;
            view.pid = process.child.as_ref().map(Child::id);
            view.exit_code = process.exit_code;
            view.run = Some(process.run.clone());
            let mut logs = process.logs.lock().map_err(err)?;
            let bytes = logs.make_contiguous();
            if process.child.is_some() {
                view.detected_port = announced_port(&String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(LOG_SCAN)..]));
            }
            if show_logs {
                view.logs = Some(String::from_utf8_lossy(bytes).into_owned());
            }
        }
        Ok(view)
    }).collect()
}

/// RF-15: sondeo TCP local con plazo corto. Se llama sin ningún bloqueo tomado.
fn probe_ports(views: &mut [ServiceView]) {
    for view in views.iter_mut().filter(|v| v.state == "running") {
        if let Some(port) = view.service.port.or(view.detected_port) {
            view.port_open = Some(port_answers(port));
        }
    }
}

fn port_answers(port: u16) -> bool {
    use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
    [SocketAddr::from((Ipv4Addr::LOCALHOST, port)), SocketAddr::from((Ipv6Addr::LOCALHOST, port))]
        .iter()
        .any(|addr| TcpStream::connect_timeout(addr, PROBE).is_ok())
}

/// Quita secuencias ANSI CSI (`ESC [ … letra`): Vite colorea el puerto en mitad de la URL.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for n in chars.by_ref() { if n.is_ascii_alphabetic() { break; } }
        } else {
            out.push(c);
        }
    }
    out
}

/// Último puerto anunciado en la salida como `host:puerto` de loopback o comodín.
fn announced_port(text: &str) -> Option<u16> {
    const HOSTS: [&str; 5] = ["localhost:", "127.0.0.1:", "0.0.0.0:", "[::1]:", "[::]:"];
    let clean = strip_ansi(text);
    let mut found = None;
    for host in HOSTS {
        for (at, _) in clean.match_indices(host) {
            let digits: String = clean[at + host.len()..].chars().take_while(char::is_ascii_digit).take(6).collect();
            if let Ok(port @ 1..) = digits.parse::<u16>() {
                if found.is_none_or(|(pos, _)| at > pos) { found = Some((at, port)); }
            }
        }
    }
    found.map(|(_, port)| port)
}

#[tauri::command]
pub async fn services_detect(app: AppHandle, project: String) -> CmdResult<Vec<ServiceSuggestion>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let project = project_path(&*state.db.lock().map_err(err)?, &project)?;
        Ok(detect(std::path::Path::new(&project)))
    }).await.map_err(err)?
}

/// RF-15: detección determinista, sin IA. Solo lee archivos de la raíz del proyecto.
fn detect(dir: &std::path::Path) -> Vec<ServiceSuggestion> {
    let mut out = Vec::new();
    if let Ok(text) = std::fs::read_to_string(dir.join("package.json")) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
            let runner = if dir.join("pnpm-lock.yaml").exists() { "pnpm" }
                else if dir.join("yarn.lock").exists() { "yarn" }
                else if dir.join("bun.lock").exists() || dir.join("bun.lockb").exists() { "bun run" }
                else { "npm run" };
            if let Some(scripts) = json.get("scripts").and_then(|v| v.as_object()) {
                for key in ["dev", "start", "serve"] {
                    if let Some(script) = scripts.get(key).and_then(|v| v.as_str()) {
                        out.push(ServiceSuggestion { name: key.into(), command: format!("{runner} {key}"), port: script_port(script), source: "package.json" });
                    }
                }
            }
        }
    }
    if dir.join("Cargo.toml").exists() && dir.join("src/main.rs").exists() {
        out.push(ServiceSuggestion { name: "cargo".into(), command: "cargo run".into(), port: None, source: "Cargo.toml" });
    }
    if dir.join("manage.py").exists() {
        out.push(ServiceSuggestion { name: "django".into(), command: "python manage.py runserver".into(), port: Some(8000), source: "manage.py" });
    }
    out
}

/// Puerto explícito en el script (`--port 3000`, `-p 3000`, `--port=3000`, `PORT=3000`).
fn script_port(script: &str) -> Option<u16> {
    let words: Vec<&str> = script.split_whitespace().collect();
    words.iter().enumerate().find_map(|(i, w)| {
        let value = if let Some(v) = w.strip_prefix("--port=").or_else(|| w.strip_prefix("PORT=")) { Some(v) }
            else if *w == "--port" || *w == "-p" { words.get(i + 1).copied() }
            else { None };
        value.and_then(|v| v.parse::<u16>().ok()).filter(|p| *p > 0)
    })
}

#[tauri::command]
pub async fn service_save(app: AppHandle, project: String, form: ServiceForm) -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        save(&state.db, &state.services, &project, form)
    }).await.map_err(err)?
}

/// H1 / B-05: `state.db` nunca se retiene mientras se espera al registro de procesos ni mientras
/// se comprueba un proceso. El registro serializa la configuración de los servicios del proyecto:
/// se toma primero y la base solo dentro, para leer y escribir (orden registro → base).
fn save(db: &Mutex<rusqlite::Connection>, runtime: &ServiceProcesses, project: &str, form: ServiceForm) -> CmdResult<String> {
    let project = project_path(&*db.lock().map_err(err)?, project)?;
    let name = form.name.trim();
    let command = form.command.trim();
    if name.is_empty() || name.len() > 120 || command.is_empty() || command.len() > 8192 || form.port == Some(0) {
        return Err("Comprueba el nombre, el comando y el puerto.".into());
    }
    let registry = runtime.projects.lock().map_err(err)?;
    let mut services = read(&*db.lock().map_err(err)?, &project)?;
    if services.iter().any(|s| Some(&s.id) != form.id.as_ref() && s.name.to_lowercase() == name.to_lowercase()) {
        return Err("Ya existe un servicio con ese nombre.".into());
    }
    let id = form.id.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let service = Service { id: id.clone(), name: name.into(), command: command.into(), port: form.port };
    if form.id.is_some() {
        let existing = services.iter_mut().find(|s| s.id == id).ok_or("Servicio desconocido")?;
        require_stopped(registry.get(&project), &id)?;
        *existing = service;
    } else {
        services.push(service);
    }
    write(&*db.lock().map_err(err)?, &project, &services)?;
    Ok(id)
}

fn require_stopped(processes: Option<&HashMap<String, ProcessRef>>, id: &str) -> CmdResult<()> {
    if let Some(process) = processes.and_then(|p| p.get(id)) {
        let mut process = process.lock().map_err(err)?;
        process.refresh()?;
        if process.child.is_some() {
            return Err("Detén el servicio primero.".into());
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ServiceAction { Start, Stop, Restart, Remove }

#[tauri::command]
pub async fn service_action(app: AppHandle, project: String, id: String, action: ServiceAction, expected_run: Option<String>) -> CmdResult<ServiceOutcome> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        act(&state.db, &state.services, &project, id, action, expected_run.as_deref())
    }).await.map_err(err)?
}

/// Con `expected_run`, Stop y Restart solo actúan si la ejecución viva es esa; la comprobación y la señal
/// ocurren bajo el mismo bloqueo del registro, y un rechazo no cambia ningún proceso ni configuración.
fn act(db: &Mutex<rusqlite::Connection>, runtime: &ServiceProcesses, project: &str, id: String, action: ServiceAction, expected_run: Option<&str>) -> CmdResult<ServiceOutcome> {
    let _update = crate::updates::PROCESS_GATE.lock().map_err(err)?;
    if crate::updates::INSTALLING.load(std::sync::atomic::Ordering::SeqCst) { return Err("instalando actualización".into()); }
    // H1 / B-05: la base se toma solo para resolver, leer y escribir; nunca mientras se espera al
    // registro ni mientras se comprueba, lanza o detiene un proceso (orden registro → base).
    let project = project_path(&*db.lock().map_err(err)?, project)?;
    let mut registry = runtime.projects.lock().map_err(err)?;
    let mut services = read(&*db.lock().map_err(err)?, &project)?;
    let index = services.iter().position(|s| s.id == id).ok_or("Servicio desconocido")?;
    let processes = registry.entry(project.clone()).or_default();
    if matches!(action, ServiceAction::Remove) {
        require_stopped(Some(processes), &id)?;
        services.remove(index);
        write(&*db.lock().map_err(err)?, &project, &services)?;
        processes.remove(&id);
        return Ok(ServiceOutcome { outcome: "removed", run: None, pid: None });
    }
    let guarded = expected_run.is_some() && matches!(action, ServiceAction::Stop | ServiceAction::Restart);
    let mut stopped = None;
    if let Some(process) = processes.get(&id) {
        let mut process = process.lock().map_err(err)?;
        process.refresh()?;
        let alive = process.child.is_some();
        if guarded && (!alive || expected_run != Some(process.run.as_str())) {
            return Err(RUN_CHANGED.into());
        }
        match action {
            ServiceAction::Start if alive => {
                let pid = process.child.as_ref().map(Child::id);
                return Ok(ServiceOutcome { outcome: "already_running", run: Some(process.run.clone()), pid });
            }
            ServiceAction::Stop | ServiceAction::Restart if alive => {
                process.stop()?;
                stopped = Some(process.run.clone());
            }
            _ => {}
        }
    } else if guarded {
        return Err(RUN_CHANGED.into());
    }
    if matches!(action, ServiceAction::Stop) {
        let outcome = if stopped.is_some() { "stopped" } else { "not_running" };
        return Ok(ServiceOutcome { outcome, run: stopped, pid: None });
    }
    let process = start(&project, &services[index])?;
    let (run, pid) = {
        let p = process.lock().map_err(err)?;
        (p.run.clone(), p.child.as_ref().map(Child::id))
    };
    processes.insert(id, process);
    let outcome = if stopped.is_some() { "restarted" } else { "started" };
    Ok(ServiceOutcome { outcome, run: Some(run), pid })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn service_captures_output_and_stops() {
        let dir = std::env::temp_dir();
        let service = Service {
            id: "test".into(),
            name: "test".into(),
            command: "printf 'service:%s\\n' \"$PORT\"; sleep 30".into(),
            port: Some(4321),
        };
        let process = start(dir.to_str().unwrap(), &service).unwrap();
        let logs = process.lock().unwrap().logs.clone();
        let mut output = String::new();
        for _ in 0..100 {
            output = String::from_utf8_lossy(logs.lock().unwrap().make_contiguous()).into_owned();
            if output.contains("service:4321") { break; }
            thread::sleep(Duration::from_millis(10));
        }
        let mut process = process.lock().unwrap();
        process.stop().unwrap();
        assert!(output.contains("service:4321"));
        assert!(process.child.is_none());
        assert_eq!(process.state, "stopped");
    }

    struct Fixture {
        root: std::path::PathBuf,
        db: Mutex<rusqlite::Connection>,
        runtime: ServiceProcesses,
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            self.runtime.shutdown();
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    fn fixture(projects: &[&str]) -> (Fixture, Vec<String>) {
        let root = std::env::temp_dir().join(format!("fili-services-{}", uuid::Uuid::new_v4()));
        for name in projects {
            std::fs::create_dir_all(root.join(name)).unwrap();
        }
        let root = std::fs::canonicalize(&root).unwrap();
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        db::set_setting(&conn, "root", &root.to_string_lossy()).unwrap();
        let paths = projects.iter().map(|name| root.join(name).to_string_lossy().into_owned()).collect();
        (Fixture { root, db: Mutex::new(conn), runtime: ServiceProcesses::default() }, paths)
    }

    impl Fixture {
        fn save(&self, project: &str, id: Option<&str>, name: &str, command: &str) -> CmdResult<String> {
            let form = ServiceForm { id: id.map(Into::into), name: name.into(), command: command.into(), port: Some(41_000) };
            save(&self.db, &self.runtime, project, form)
        }

        fn act(&self, project: &str, id: &str, action: ServiceAction) -> CmdResult<ServiceOutcome> {
            act(&self.db, &self.runtime, project, id.into(), action, None)
        }

        fn act_run(&self, project: &str, id: &str, action: ServiceAction, run: &str) -> CmdResult<ServiceOutcome> {
            act(&self.db, &self.runtime, project, id.into(), action, Some(run))
        }

        fn view(&self, project: &str, id: &str) -> ServiceView {
            list(&self.db, &self.runtime, project, Some(id)).unwrap().into_iter().find(|v| v.service.id == id).unwrap()
        }

        /// Espera a que el servicio escriba su grupo y el PID del nieto que deja vivo.
        fn running(&self, project: &str, id: &str) -> (u32, u32, String) {
            let mut view = self.view(project, id);
            for _ in 0..500 {
                let logs = view.logs.clone().unwrap_or_default();
                if let Some(line) = logs.lines().find(|l| l.contains(" child:")) {
                    let child = line.rsplit("child:").next().unwrap().trim().parse().unwrap();
                    assert_eq!(view.state, "running");
                    return (view.pid.unwrap(), child, logs);
                }
                thread::sleep(Duration::from_millis(10));
                view = self.view(project, id);
            }
            panic!("el servicio {id} no arrancó: {:?}", view.logs);
        }
    }

    fn alive(pid: u32) -> bool {
        // SAFETY: señal 0 solo comprueba la existencia del proceso.
        unsafe { libc::kill(pid as i32, 0) == 0 }
    }

    fn gone(pid: u32) -> bool {
        (0..500).any(|_| {
            let dead = !alive(pid);
            if !dead { thread::sleep(Duration::from_millis(10)); }
            dead
        })
    }

    /// Servicio que imprime su dueño y deja un nieto en su grupo de procesos.
    fn command(owner: &str) -> String {
        format!("sleep 300 & echo \"{owner}:$PORT child:$!\"; wait")
    }

    #[test]
    fn lifecycle_stays_with_the_owning_project_and_service() {
        let (fx, projects) = fixture(&["alpha", "beta"]);
        struct Foreign(std::process::Child);
        impl Drop for Foreign {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let foreign = Foreign(crate::cli::command("/bin/sleep").arg("300").spawn().unwrap());
        let mut ids = Vec::new();
        for (project, tag) in projects.iter().zip(["A", "B"]) {
            for kind in ["web", "api"] {
                let id = fx.save(project, None, kind, &command(&format!("{kind}-{tag}"))).unwrap();
                fx.act(project, &id, ServiceAction::Start).unwrap();
                ids.push((project.clone(), id, format!("{kind}-{tag}")));
            }
        }
        let started: Vec<_> = ids.iter().map(|(p, id, _)| fx.running(p, id)).collect();
        for ((_, _, owner), (_, _, logs)) in ids.iter().zip(&started) {
            assert_eq!(logs.lines().count(), 1, "{owner}: {logs}");
            assert!(logs.starts_with(&format!("{owner}:41000 child:")), "{owner}: {logs}");
        }

        // Arrancar otra vez no crea otro proceso.
        let (alpha, web_a, _) = &ids[0];
        fx.act(alpha, web_a, ServiceAction::Start).unwrap();
        fx.act(alpha, web_a, ServiceAction::Start).unwrap();
        assert_eq!(fx.running(alpha, web_a), started[0]);

        // Detener web de alpha no toca su API ni beta.
        fx.act(alpha, web_a, ServiceAction::Stop).unwrap();
        let view = fx.view(alpha, web_a);
        assert_eq!((view.state, view.pid), ("stopped", None));
        assert!(gone(started[0].0) && gone(started[0].1));
        for (i, (p, id, _)) in ids.iter().enumerate().skip(1) {
            assert_eq!(fx.running(p, id), started[i]);
            assert!(alive(started[i].1));
        }

        // Reiniciar la API de beta solo sustituye ese proceso y sus registros.
        let (beta, api_b, _) = &ids[3];
        fx.act(beta, api_b, ServiceAction::Restart).unwrap();
        let restarted = fx.running(beta, api_b);
        assert_ne!(restarted.0, started[3].0);
        assert!(restarted.2.starts_with("api-B:41000 child:") && restarted.2.lines().count() == 1);
        assert!(gone(started[3].0) && gone(started[3].1));
        for i in 1..3 {
            let (p, id, _) = &ids[i];
            assert_eq!(fx.running(p, id), started[i]);
        }

        // Un proyecto no ve ni controla servicios de otro.
        assert!(fx.act(beta, web_a, ServiceAction::Stop).is_err());
        assert!(list(&fx.db, &fx.runtime, beta, None).unwrap().iter().all(|v| v.service.id != *web_a));

        // Cerrar la aplicación limpia todo lo propio y nada ajeno.
        fx.runtime.shutdown();
        assert!(!fx.runtime.has_running().unwrap());
        for (pid, child, _) in started.iter().skip(1).chain([&restarted]) {
            assert!(gone(*pid) && gone(*child));
        }
        assert!(alive(foreign.0.id()));
    }

    #[test]
    fn configuration_is_locked_while_running_and_failures_are_reported() {
        let (fx, projects) = fixture(&["alpha"]);
        let project = &projects[0];
        let id = fx.save(project, None, "web", &command("web")).unwrap();
        fx.act(project, &id, ServiceAction::Start).unwrap();
        let (pid, child, _) = fx.running(project, &id);

        assert_eq!(fx.save(project, Some(&id), "web", "echo cambiado").unwrap_err(), "Detén el servicio primero.");
        assert_eq!(fx.act(project, &id, ServiceAction::Remove).unwrap_err(), "Detén el servicio primero.");
        let view = fx.view(project, &id);
        assert_eq!((view.service.command.as_str(), view.pid), (command("web").as_str(), Some(pid)));

        fx.act(project, &id, ServiceAction::Stop).unwrap();
        assert!(gone(pid) && gone(child));
        fx.save(project, Some(&id), "web", "echo arranque; exit 7").unwrap();
        fx.act(project, &id, ServiceAction::Start).unwrap();
        let mut view = fx.view(project, &id);
        for _ in 0..500 {
            if view.state != "running" { break; }
            thread::sleep(Duration::from_millis(10));
            view = fx.view(project, &id);
        }
        assert_eq!((view.state, view.exit_code, view.pid), ("failed", Some(7), None));
        assert_eq!(view.logs.as_deref(), Some("arranque\n"));

        assert!(fx.act(project, "desconocido", ServiceAction::Start).is_err());
        let missing = fx.root.join("missing").to_string_lossy().into_owned();
        assert!(fx.act(&missing, &id, ServiceAction::Start).is_err());
        fx.act(project, &id, ServiceAction::Remove).unwrap();
        assert!(list(&fx.db, &fx.runtime, project, None).unwrap().is_empty());
    }

    #[test]
    fn control_requires_the_expected_run_and_reports_who_started_it() {
        let (fx, projects) = fixture(&["alpha"]);
        let project = &projects[0];
        let id = fx.save(project, None, "web", &command("web")).unwrap();
        let first = fx.act(project, &id, ServiceAction::Start).unwrap();
        assert_eq!(first.outcome, "started");
        let r1 = first.run.clone().unwrap();
        let (pid1, child1, _) = fx.running(project, &id);
        assert_eq!(first.pid, Some(pid1));
        assert_eq!(fx.view(project, &id).run.as_deref(), Some(r1.as_str()));

        // Otro actor pide Start sobre la ejecución viva: no la adquiere ni crea otra.
        let again = fx.act(project, &id, ServiceAction::Start).unwrap();
        assert_eq!(again, ServiceOutcome { outcome: "already_running", run: Some(r1.clone()), pid: Some(pid1) });

        // Una identidad que no es la viva se rechaza sin señal ni cambios.
        for action in [ServiceAction::Stop, ServiceAction::Restart] {
            assert_eq!(fx.act_run(project, &id, action, "otra").unwrap_err(), RUN_CHANGED);
        }
        assert_eq!(fx.running(project, &id).0, pid1);
        assert!(alive(child1));

        // Otra vista reinicia sin identidad: nace otra ejecución con otro run.
        let second = fx.act(project, &id, ServiceAction::Restart).unwrap();
        assert_eq!(second.outcome, "restarted");
        let r2 = second.run.clone().unwrap();
        assert_ne!(r1, r2);
        assert!(gone(pid1) && gone(child1));
        let (pid2, child2, _) = fx.running(project, &id);

        // Quien guardaba r1 ya no puede parar ni reiniciar la ejecución nueva.
        assert_eq!(fx.act_run(project, &id, ServiceAction::Stop, &r1).unwrap_err(), RUN_CHANGED);
        assert_eq!(fx.act_run(project, &id, ServiceAction::Restart, &r1).unwrap_err(), RUN_CHANGED);
        assert_eq!(fx.running(project, &id).0, pid2);

        // Con su identidad, sí; y luego ya no hay ejecución que controlar.
        let third = fx.act_run(project, &id, ServiceAction::Restart, &r2).unwrap();
        assert_eq!(third.outcome, "restarted");
        let r3 = third.run.unwrap();
        assert!(gone(pid2) && gone(child2));
        let (pid3, child3, _) = fx.running(project, &id);
        let stop = fx.act_run(project, &id, ServiceAction::Stop, &r3).unwrap();
        assert_eq!(stop, ServiceOutcome { outcome: "stopped", run: Some(r3.clone()), pid: None });
        assert!(gone(pid3) && gone(child3));
        assert_eq!(fx.act_run(project, &id, ServiceAction::Stop, &r3).unwrap_err(), RUN_CHANGED);
        assert_eq!(fx.act(project, &id, ServiceAction::Stop).unwrap().outcome, "not_running");

        // Restart sin ejecución viva arranca, y Remove tiene su propio resultado.
        let fresh = fx.act(project, &id, ServiceAction::Restart).unwrap();
        assert_eq!(fresh.outcome, "started");
        fx.act(project, &id, ServiceAction::Stop).unwrap();
        assert_eq!(fx.act(project, &id, ServiceAction::Remove).unwrap(), ServiceOutcome { outcome: "removed", run: None, pid: None });
    }
}

#[cfg(test)]
#[path = "../tests/git_services_tls_tools_h1/services_h1.rs"]
mod git_services_tls_tools_h1_tests;

#[cfg(test)]
mod rf15_tests {
    use super::*;

    #[test]
    fn announced_port_reads_the_last_loopback_url_even_with_ansi_colour() {
        let vite = "  \u{1b}[32m➜\u{1b}[39m  Local:   \u{1b}[36mhttp://localhost:\u{1b}[1m5173\u{1b}[22m/\u{1b}[39m\n";
        assert_eq!(announced_port(vite), Some(5173));
        assert_eq!(announced_port("listening on 0.0.0.0:3000\nrestarted on http://127.0.0.1:3001/"), Some(3001));
        assert_eq!(announced_port("[::1]:8080 ready"), Some(8080));
        assert_eq!(announced_port("version 1.2:3 no port, localhost: ready, localhost:0"), None);
        assert_eq!(announced_port("localhost:99999"), None);
    }

    #[test]
    fn script_port_reads_explicit_flags_only() {
        assert_eq!(script_port("vite --port 4000"), Some(4000));
        assert_eq!(script_port("next dev -p 3001"), Some(3001));
        assert_eq!(script_port("astro dev --port=4321"), Some(4321));
        assert_eq!(script_port("PORT=8080 node server.js"), Some(8080));
        assert_eq!(script_port("vite"), None);
        assert_eq!(script_port("vite --port"), None);
    }

    #[test]
    fn detect_proposes_commands_with_the_project_package_manager() {
        let dir = std::env::temp_dir().join(format!("fil-rf15-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("package.json"), r#"{"scripts":{"build":"vite build","dev":"vite --port 4000","start":"node s.js"}}"#).unwrap();
        std::fs::write(dir.join("pnpm-lock.yaml"), "").unwrap();
        std::fs::write(dir.join("Cargo.toml"), "").unwrap();
        std::fs::write(dir.join("src/main.rs"), "").unwrap();
        let found = detect(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        let commands: Vec<_> = found.iter().map(|s| (s.command.as_str(), s.port)).collect();
        assert_eq!(commands, vec![("pnpm dev", Some(4000)), ("pnpm start", None), ("cargo run", None)]);
    }

    #[test]
    fn detect_on_an_empty_or_broken_project_proposes_nothing() {
        let dir = std::env::temp_dir().join(format!("fil-rf15-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(detect(&dir).is_empty());
        std::fs::write(dir.join("package.json"), "{ roto").unwrap();
        assert!(detect(&dir).is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn port_probe_distinguishes_listening_from_closed() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(port_answers(port));
        drop(listener);
        assert!(!port_answers(port));
    }
}
