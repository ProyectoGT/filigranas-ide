//! Instalar y conectar agentes desde la aplicación (#405). Cada agente usa su instalador
//! oficial y su propia orden de inicio de sesión: aquí no se lee ni se guarda ninguna
//! credencial. Solo se instala lo que el usuario pide pulsando su botón.
use std::collections::BTreeMap;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;

use crate::{cli, err, providers, tools, CmdResult};

const INSTALL_LIMIT: Duration = Duration::from_secs(10 * 60);
const LOGIN_LIMIT: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Checking,
    Installing,
    /// La sesión se termina en el navegador.
    Browser,
    /// La sesión se termina en una ventana de terminal.
    Terminal,
    Done,
    Cancelled,
    Error,
}

impl Phase {
    fn active(self) -> bool { matches!(self, Self::Checking | Self::Installing | Self::Browser | Self::Terminal) }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    id: &'static str,
    phase: Phase,
    message: Option<String>,
}

struct Job {
    step: Step,
    cancelled: Arc<AtomicBool>,
    pid: Option<u32>,
}

static JOBS: Mutex<BTreeMap<&'static str, Job>> = Mutex::new(BTreeMap::new());

enum Login {
    /// La CLI abre el navegador y espera a que se complete.
    Browser(&'static [&'static str]),
    /// La CLI pregunta en un terminal qué cuenta usar.
    Terminal(&'static str),
    /// Solo se instala: su sesión se inicia con el código de GitHub.
    None,
}

struct Agent {
    id: &'static str,
    unix: &'static str,
    windows: &'static str,
    login: Login,
}

const AGENTS: [Agent; 5] = [
    Agent {
        id: "claude", unix: "curl -fsSL https://claude.ai/install.sh | bash",
        windows: "irm https://claude.ai/install.ps1 | iex", login: Login::Browser(&["auth", "login"]),
    },
    Agent {
        id: "codex", unix: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
        windows: "$env:CODEX_NON_INTERACTIVE='1'; irm https://chatgpt.com/codex/install.ps1 | iex", login: Login::Browser(&["login"]),
    },
    Agent {
        id: "opencode", unix: "curl -fsSL https://opencode.ai/install | bash",
        windows: "npm install -g opencode-ai", login: Login::Terminal("opencode auth login"),
    },
    Agent {
        id: "agy", unix: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        windows: "irm https://antigravity.google/cli/install.ps1 | iex", login: Login::Browser(&["acp", "--login"]),
    },
    Agent {
        id: "gh", unix: "brew install gh",
        windows: "winget install --id GitHub.cli -e --accept-source-agreements --accept-package-agreements", login: Login::None,
    },
];

fn agent(id: &str) -> CmdResult<&'static Agent> {
    AGENTS.iter().find(|agent| agent.id == id).ok_or_else(|| format!("agente desconocido: {id}"))
}

fn installer(agent: &Agent) -> Command {
    let mut command = if cfg!(windows) {
        let mut command = cli::command("powershell");
        command.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", agent.windows]);
        command
    } else {
        // `pipefail`: si la descarga falla, la instalación también.
        let mut command = cli::command("bash");
        command.args(["-c", &format!("set -o pipefail; {}", agent.unix)]);
        command
    };
    command.stdin(Stdio::null());
    command
}

fn set(id: &'static str, phase: Phase, message: Option<String>) {
    if let Ok(mut jobs) = JOBS.lock() {
        if let Some(job) = jobs.get_mut(id) {
            job.step = Step { id, phase, message };
            if !phase.active() { job.pid = None; }
        }
    }
}

enum End { Finished(bool), Cancelled, Expired }

/// Espera a un proceso propio atendiendo a la cancelación; al salir no queda vivo.
fn wait(id: &'static str, mut command: Command, limit: Duration, cancelled: &AtomicBool) -> CmdResult<End> {
    command.stdout(Stdio::null()).stderr(Stdio::null());
    if let Some(path) = cli::login_path() { command.env("PATH", path); }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child: Child = command.spawn().map_err(|_| "No se ha podido abrir".to_string())?;
    if let Ok(mut jobs) = JOBS.lock() {
        if let Some(job) = jobs.get_mut(id) { job.pid = Some(child.id()); }
    }
    let deadline = Instant::now() + limit;
    loop {
        if cancelled.load(Ordering::SeqCst) {
            cli::kill_child_tree(child);
            return Ok(End::Cancelled);
        }
        match child.try_wait().map_err(err)? {
            Some(status) => return Ok(End::Finished(status.success())),
            None if Instant::now() >= deadline => {
                cli::kill_child_tree(child);
                return Ok(End::Expired);
            }
            None => std::thread::sleep(Duration::from_millis(150)),
        }
    }
}

/// `Ok(true)` conectado; `Ok(false)` cancelado.
fn connect(app: &AppHandle, agent: &'static Agent, cancelled: &AtomicBool) -> CmdResult<bool> {
    if !tools::installed(agent.id) {
        set(agent.id, Phase::Installing, None);
        // Nadie más actualiza ni lanza esa CLI mientras se instala.
        let _gate = cli::UpdateGate::take(agent.id).ok_or("Se está actualizando. Vuelve a intentarlo en un momento")?;
        match wait(agent.id, installer(agent), INSTALL_LIMIT, cancelled)? {
            End::Cancelled => return Ok(false),
            End::Expired => return Err("La instalación ha tardado demasiado".into()),
            End::Finished(_) if tools::installed(agent.id) => {}
            End::Finished(_) if agent.id == "gh" => return Err("Instala GitHub CLI desde cli.github.com".into()),
            End::Finished(true) => return Err("Instalado, pero no aparece. Reinicia Filigranas".into()),
            End::Finished(false) => return Err("No se ha podido instalar. Comprueba la conexión".into()),
        }
    }
    if matches!(agent.login, Login::None) { return Ok(true); }
    set(agent.id, Phase::Checking, None);
    if connected(app, agent.id)? { return Ok(true); }
    if cancelled.load(Ordering::SeqCst) { return Ok(false); }
    match agent.login {
        Login::Browser(args) => {
            set(agent.id, Phase::Browser, None);
            let mut command = cli::command(cli::program(agent.id));
            // Entrada abierta y callada: algunas CLI también aceptan pegar un código y
            // terminarían al encontrar el final de la entrada.
            command.args(args).stdin(Stdio::piped());
            match wait(agent.id, command, LOGIN_LIMIT, cancelled)? {
                End::Cancelled => return Ok(false),
                End::Expired => return Err("El inicio de sesión ha caducado".into()),
                End::Finished(_) => {}
            }
        }
        Login::Terminal(order) => {
            set(agent.id, Phase::Terminal, None);
            open_terminal(order)?;
            let deadline = Instant::now() + LOGIN_LIMIT;
            while !tools::has_session(agent.id) {
                for _ in 0..20 {
                    if cancelled.load(Ordering::SeqCst) { return Ok(false); }
                    std::thread::sleep(Duration::from_millis(150));
                }
                if Instant::now() >= deadline { return Err("El inicio de sesión ha caducado".into()); }
            }
        }
        Login::None => {}
    }
    set(agent.id, Phase::Checking, None);
    if connected(app, agent.id)? { Ok(true) } else { Err("No se ha completado el inicio de sesión".into()) }
}

fn connected(app: &AppHandle, id: &str) -> CmdResult<bool> {
    Ok(providers::probe_now(app, id)?.connected == Some(true))
}

/// Abre la orden en el terminal del sistema: hay CLI que preguntan antes de abrir el navegador.
fn open_terminal(order: &str) -> CmdResult<()> {
    #[cfg(windows)]
    let mut command = {
        let mut command = cli::command("cmd");
        command.args(["/C", "start", "Filigranas", "cmd", "/K", order]);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let file = std::env::temp_dir().join(format!("filigranas-{}.command", uuid::Uuid::new_v4()));
        let path = cli::login_path().unwrap_or_default().replace('\'', "'\\''");
        // El propio archivo se borra al empezar: no queda nada en la carpeta temporal.
        std::fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&file)
            .and_then(|mut out| write!(out, "#!/bin/sh\nrm -f \"$0\"\n[ -n '{path}' ] && export PATH='{path}'\n{order}\n")).map_err(err)?;
        let mut command = if cfg!(target_os = "macos") {
            let mut command = cli::command("open");
            command.args(["-a", "Terminal"]);
            command
        } else {
            let mut command = cli::command("x-terminal-emulator");
            command.arg("-e");
            command
        };
        command.arg(&file);
        command
    };
    let mut child = command.spawn().map_err(|_| format!("Abre un terminal y escribe: {order}"))?;
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

#[tauri::command]
pub fn agent_connect(app: AppHandle, id: String) -> CmdResult<Step> {
    let agent = agent(&id)?;
    let cancelled = Arc::new(AtomicBool::new(false));
    let step = Step { id: agent.id, phase: Phase::Checking, message: None };
    {
        let mut jobs = JOBS.lock().map_err(err)?;
        if let Some(job) = jobs.get(agent.id).filter(|job| job.step.phase.active()) { return Ok(job.step.clone()); }
        jobs.insert(agent.id, Job { step: step.clone(), cancelled: cancelled.clone(), pid: None });
    }
    std::thread::spawn(move || {
        match connect(&app, agent, &cancelled) {
            _ if cancelled.load(Ordering::SeqCst) => set(agent.id, Phase::Cancelled, None),
            Ok(true) => set(agent.id, Phase::Done, None),
            Ok(false) => set(agent.id, Phase::Cancelled, None),
            Err(message) => set(agent.id, Phase::Error, Some(message)),
        }
    });
    Ok(step)
}

#[tauri::command]
pub fn agent_connect_status() -> CmdResult<Vec<Step>> {
    Ok(JOBS.lock().map_err(err)?.values().map(|job| job.step.clone()).collect())
}

#[tauri::command]
pub fn agent_connect_cancel(id: String) -> CmdResult<()> {
    let id = agent(&id)?.id;
    if let Some(job) = JOBS.lock().map_err(err)?.get(id) { job.cancelled.store(true, Ordering::SeqCst); }
    Ok(())
}

/// Al cerrar la aplicación no quedan inicios de sesión ni instalaciones en marcha.
pub(crate) fn shutdown() {
    let Ok(jobs) = JOBS.lock() else { return };
    for job in jobs.values().filter(|job| job.step.phase.active()) {
        job.cancelled.store(true, Ordering::SeqCst);
        if let Some(pid) = job.pid { cli::kill_pid_tree(pid); }
    }
}

#[cfg(test)]
#[path = "../tests/inicio_405/conexion_agentes.rs"]
mod tests;
