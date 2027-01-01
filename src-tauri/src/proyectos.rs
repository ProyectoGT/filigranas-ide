//! Barra «Proyecto» y bienvenida (#405): repositorios de la cuenta de GitHub, clonado con
//! progreso y cancelación, y apertura de un repositorio que está fuera de la raíz.
use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::workspace::{self, Candidate, Opened, Workspace};
use crate::{cli, err, paths, AppState, CmdResult};

/// Un repositorio de la cuenta conectada o de sus organizaciones.
#[derive(Serialize, serde::Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    owner: String,
    name: String,
    private: bool,
    pushed_at: Option<String>,
}

const REPO_PAGES: u32 = 3;
const REPO_QUERY: &str = "[.[] | {owner: .owner.login, name: .name, private: .private, pushedAt: .pushed_at}]";

/// Los repositorios más recientes primero, hasta 300. Solo lectura, con la sesión de GitHub CLI.
#[tauri::command]
pub async fn github_repos() -> CmdResult<Vec<Repo>> {
    tauri::async_runtime::spawn_blocking(|| collect_repos(|page| {
        let path = format!("user/repos?sort=pushed&per_page=100&page={page}&affiliation=owner,collaborator,organization_member");
        match crate::tools::run_for("gh", &["api", &path, "--jq", REPO_QUERY], Duration::from_secs(25)) {
            Some((true, text)) => serde_json::from_str(text.trim()).map_err(|_| "GitHub devolvió una respuesta que no se entiende".to_string()),
            Some((false, _)) => Err("GitHub no ha respondido. Comprueba la conexión y vuelve a intentarlo".into()),
            None => Err("falta GitHub CLI en este equipo".into()),
        }
    })).await.map_err(err)?
}

fn collect_repos(page: impl Fn(u32) -> CmdResult<Vec<Repo>>) -> CmdResult<Vec<Repo>> {
    let mut all = Vec::new();
    for n in 1..=REPO_PAGES {
        match page(n) {
            Ok(rows) => {
                let last = rows.len() < 100;
                all.extend(rows);
                if last { break; }
            }
            // Con la primera página ya hay lista: un fallo después no la tira.
            Err(e) if n == 1 => return Err(e),
            Err(_) => break,
        }
    }
    Ok(all)
}

/// De qué repositorio de GitHub viene cada proyecto, para abrirlo en vez de clonarlo otra vez.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Remote {
    path: String,
    owner: String,
    name: String,
}

#[tauri::command]
pub async fn project_remotes(app: AppHandle) -> CmdResult<Vec<Remote>> {
    tauri::async_runtime::spawn_blocking(move || remotes(&app.state::<AppState>().db)).await.map_err(err)?
}

/// `dueño/nombre` de un remoto de GitHub.
fn github_slug(url: &str) -> Option<(String, String)> {
    let url = url.trim();
    let rest = ["https://github.com/", "ssh://git@github.com/", "git@github.com:"]
        .into_iter().find_map(|prefix| url.strip_prefix(prefix))?;
    let (owner, name) = rest.trim_end_matches('/').split_once('/')?;
    let name = name.strip_suffix(".git").unwrap_or(name);
    (!owner.is_empty() && !name.is_empty() && !name.contains('/')).then(|| (owner.to_owned(), name.to_owned()))
}

fn github_origin(config: &str) -> Option<(String, String)> {
    let mut origin = false;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') { origin = line == "[remote \"origin\"]"; continue; }
        let Some((key, value)) = line.split_once('=') else { continue };
        if origin && key.trim() == "url" { return github_slug(value); }
    }
    None
}

fn remotes(db: &Mutex<rusqlite::Connection>) -> CmdResult<Vec<Remote>> {
    Ok(workspace::project_names_db(db)?.into_keys().filter_map(|path| {
        let config = std::fs::read_to_string(Path::new(&path).join(".git/config")).ok()?;
        let (owner, name) = github_origin(&config)?;
        Some(Remote { path, owner, name })
    }).collect())
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    name: String,
    path: String,
    repo: bool,
}

/// `~` y `~/…` son la carpeta personal; lo demás tiene que ser una ruta absoluta.
fn expand(home: &Path, path: &str) -> CmdResult<PathBuf> {
    let path = path.trim();
    if path == "~" { return Ok(home.to_path_buf()); }
    let full = match path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        Some(rest) => home.join(rest),
        None => PathBuf::from(path),
    };
    if full.is_absolute() { Ok(full) } else { Err("la ruta tiene que empezar por ~/ o por /".into()) }
}

/// Nombres de las subcarpetas visibles, para recorrerlas desde la barra. No lee archivos.
fn subfolders(dir: &Path) -> CmdResult<Vec<Folder>> {
    let entries = std::fs::read_dir(dir).map_err(|e| match e.kind() {
        std::io::ErrorKind::PermissionDenied => "macOS no deja leer esa carpeta".to_string(),
        _ => "esa carpeta no existe".to_string(),
    })?;
    let mut out: Vec<Folder> = entries.flatten().filter_map(|entry| {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || !entry.path().is_dir() { return None; }
        Some(Folder { repo: workspace::is_main_repo(&entry.path()), path: paths::to_string(&entry.path()), name })
    }).collect();
    out.sort_by_key(|folder| (!folder.repo, folder.name.to_lowercase()));
    Ok(out)
}

#[tauri::command]
pub async fn browse_folders(app: AppHandle, path: String) -> CmdResult<Vec<Folder>> {
    tauri::async_runtime::spawn_blocking(move || subfolders(&expand(&app.path().home_dir().map_err(err)?, &path)?)).await.map_err(err)?
}

/// Repositorios que hay bajo `path` sin convertirla todavía en la carpeta de proyectos.
#[tauri::command]
pub async fn projects_in(app: AppHandle, path: String) -> CmdResult<Vec<Candidate>> {
    tauri::async_runtime::spawn_blocking(move || workspace::candidates(&expand(&app.path().home_dir().map_err(err)?, &path)?)).await.map_err(err)?
}

/// Abre un repositorio de cualquier carpeta. El permiso es la elección del usuario.
#[tauri::command]
pub async fn project_open_folder(app: AppHandle, path: String) -> CmdResult<Opened> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = expand(&app.path().home_dir().map_err(err)?, &path)?;
        let db = &app.state::<AppState>().db;
        let path = workspace::add_outside(db, &folder)?;
        Ok(Opened { path, workspace: workspace::load_db(db)? })
    }).await.map_err(err)?
}

/// Un solo clonado en curso y cancelaciones recibidas antes que su petición.
struct Active {
    request_id: Option<String>,
    cancelled: Arc<AtomicBool>,
    pid: Option<u32>,
    temp: PathBuf,
}
struct CloneState {
    active: Option<Active>,
    early: VecDeque<(String, Instant)>,
}
static CLONES: Mutex<CloneState> = Mutex::new(CloneState { active: None, early: VecDeque::new() });
const CANCELLED: &str = "cancelado";

struct Busy;
impl Drop for Busy {
    fn drop(&mut self) {
        if let Ok(mut state) = CLONES.lock() { state.active = None; }
    }
}

fn reserve(temp: &Path, request_id: Option<String>) -> CmdResult<(Busy, Arc<AtomicBool>)> {
    let mut state = CLONES.lock().map_err(err)?;
    if state.active.is_some() { return Err("ya se está clonando otro repositorio".into()); }
    state.early.retain(|(_, since)| since.elapsed() < Duration::from_secs(60));
    if let Some(position) = state.early.iter().position(|(id, _)| Some(id) == request_id.as_ref()) {
        state.early.remove(position);
        return Err(CANCELLED.into());
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    state.active = Some(Active { request_id, cancelled: cancelled.clone(), pid: None, temp: temp.into() });
    Ok((Busy, cancelled))
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// `connecting`, `receiving` o `preparing`.
    phase: &'static str,
    /// Porcentaje del total, siempre creciente.
    percent: u8,
}

/// Interpreta una línea de `git clone --progress`: recibir es casi todo el tiempo.
fn progress(line: &str) -> Option<Progress> {
    let (label, rest) = line.split_once(':')?;
    let value: u32 = rest.trim_start().split('%').next()?.trim().parse().ok().filter(|n| *n <= 100)?;
    let at = |from: u32, to: u32| (from + value * (to - from) / 100) as u8;
    match label.trim() {
        "Receiving objects" => Some(Progress { phase: "receiving", percent: at(5, 88) }),
        "Resolving deltas" => Some(Progress { phase: "preparing", percent: at(88, 97) }),
        "Updating files" => Some(Progress { phase: "preparing", percent: at(97, 99) }),
        _ => None,
    }
}

/// Mensaje corto de un clonado fallido, sin la dirección (podría llevar una credencial).
fn clone_error(output: &str) -> String {
    let lower = output.to_lowercase();
    if ["could not resolve host", "failed to connect", "timed out", "network is unreachable", "connection refused"].iter().any(|hint| lower.contains(hint)) {
        return "No hay conexión con el servidor".into();
    }
    if ["repository not found", "could not read username", "authentication failed", "permission denied", "error: 403", "error: 401", "does not exist", "does not appear to be a git repository", "not found"].iter().any(|hint| lower.contains(hint)) {
        return "No existe, o esta cuenta no tiene acceso".into();
    }
    if lower.contains("no space left") { return "No queda espacio en el disco".into(); }
    "Git no ha podido clonarlo".into()
}

/// Clona en una carpeta oculta y la pone en su sitio solo al acabar: ni un fallo ni una
/// cancelación dejan un proyecto a medias en la lista.
fn clone_into(root: &Path, url: &str, name: &str, request_id: Option<String>, on_progress: impl Fn(Progress)) -> CmdResult<PathBuf> {
    let dest = root.join(name);
    let temp = root.join(format!(".filigranas-clon-{}", uuid::Uuid::new_v4()));
    let (_busy, cancelled) = reserve(&temp, request_id)?;
    if dest.exists() { return Err(format!("Ya existe {name} en la carpeta de proyectos")); }
    let result = run_clone(url, &temp, &cancelled, on_progress).and_then(|()| {
        let _state = CLONES.lock().map_err(err)?;
        if cancelled.load(Ordering::SeqCst) { return Err(CANCELLED.into()); }
        if dest.exists() { return Err(format!("Ya existe {name} en la carpeta de proyectos")); }
        std::fs::rename(&temp, &dest).map_err(|e| format!("no se pudo colocar {name}: {e}"))
    });
    if let Err(error) = result {
        if let Err(cleanup) = std::fs::remove_dir_all(&temp) {
            if cleanup.kind() != std::io::ErrorKind::NotFound {
                return Err(format!("{error}. No se pudo retirar la carpeta temporal: {cleanup}"));
            }
        }
        return Err(error);
    }
    Ok(dest)
}

fn run_clone(url: &str, temp: &Path, cancelled: &AtomicBool, on_progress: impl Fn(Progress)) -> CmdResult<()> {
    let mut command = cli::command(cli::program("git"));
    // La sesión de GitHub CLI sirve para los repositorios privados, detrás de lo que Git ya
    // tenga configurado y solo en esta orden.
    if url.starts_with("https://github.com/") {
        command.args(["-c", "credential.https://github.com.helper=!gh auth git-credential"]);
    }
    command.args(["clone", "--progress", "--", url]).arg(temp)
        .env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C")
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    if let Some(path) = cli::login_path() { command.env("PATH", path); }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = {
        let mut state = CLONES.lock().map_err(err)?;
        let active = state.active.as_mut().ok_or(CANCELLED)?;
        if cancelled.load(Ordering::SeqCst) { return Err(CANCELLED.into()); }
        let child = command.spawn().map_err(|_| "no se pudo abrir Git".to_string())?;
        active.pid = Some(child.id());
        child
    };
    let mut stderr = child.stderr.take().ok_or("no se pudo leer la salida de Git")?;
    let (sender, lines) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || {
        let (mut buffer, mut line) = ([0u8; 4096], Vec::new());
        while let Ok(read) = stderr.read(&mut buffer) {
            if read == 0 { break; }
            for byte in &buffer[..read] {
                if matches!(byte, b'\r' | b'\n') {
                    if sender.send(String::from_utf8_lossy(&std::mem::take(&mut line)).into_owned()).is_err() { return; }
                } else { line.push(*byte); }
            }
        }
        let _ = sender.send(String::from_utf8_lossy(&line).into_owned());
    });
    on_progress(Progress { phase: "connecting", percent: 1 });
    let (mut last, mut tail) = (1, String::new());
    loop {
        if cancelled.load(Ordering::SeqCst) {
            cli::kill_child_tree(child);
            return Err(CANCELLED.into());
        }
        match lines.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => match progress(&line) {
                Some(step) if step.percent > last => { last = step.percent; on_progress(step); }
                Some(_) => {}
                None if tail.len() < 16_384 => { tail.push_str(&line); tail.push('\n'); }
                None => {}
            },
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    let status = child.wait().map_err(err)?;
    if cancelled.load(Ordering::SeqCst) { return Err(CANCELLED.into()); }
    if status.success() { Ok(()) } else { Err(clone_error(&tail)) }
}

/// Clona como proyecto nuevo dentro de la carpeta raíz y emite `project-clone` mientras dura.
#[tauri::command]
pub async fn project_clone(app: AppHandle, address: String, request_id: Option<String>) -> CmdResult<Opened> {
    tauri::async_runtime::spawn_blocking(move || {
        let (url, name) = workspace::clone_target(&address)?;
        let state = app.state::<AppState>();
        if let Some((owner, repo)) = github_slug(&url) {
            if let Some(local) = remotes(&state.db)?.into_iter().find(|r| r.owner.eq_ignore_ascii_case(&owner) && r.name.eq_ignore_ascii_case(&repo)) {
                if let Some(id) = &request_id {
                    let mut clones = CLONES.lock().map_err(err)?;
                    if let Some(position) = clones.early.iter().position(|(key, _)| key == id) {
                        clones.early.remove(position);
                        return Err(CANCELLED.into());
                    }
                }
                return Ok(Opened { path: local.path, workspace: workspace::load_db(&state.db)? });
            }
        }
        let root = workspace::ensure_root(&app)?;
        let dest = clone_into(&root, &url, &name, request_id, |step| { let _ = app.emit("project-clone", step); })?;
        let workspace: Workspace = workspace::load_db(&app.state::<AppState>().db)?;
        Ok(Opened { path: paths::to_string(&dest), workspace })
    }).await.map_err(err)?
}

#[tauri::command]
pub fn project_clone_cancel(request_id: Option<String>) -> CmdResult<()> {
    let mut state = CLONES.lock().map_err(err)?;
    if let Some(active) = state.active.as_ref().filter(|active| request_id.is_none() || active.request_id == request_id) {
        active.cancelled.store(true, Ordering::SeqCst);
    } else if let Some(id) = request_id {
        if state.early.len() >= 32 { state.early.pop_front(); }
        state.early.push_back((id, Instant::now()));
    }
    Ok(())
}

/// Al cerrar la aplicación no queda un `git clone` huérfano ni su carpeta temporal.
pub(crate) fn shutdown() {
    let Some(active) = CLONES.lock().ok().and_then(|mut state| state.active.take()) else { return };
    active.cancelled.store(true, Ordering::SeqCst);
    if let Some(pid) = active.pid { cli::kill_pid_tree(pid); }
    let _ = std::fs::remove_dir_all(&active.temp);
}

#[cfg(test)]
#[path = "../tests/inicio_405/proyectos.rs"]
mod tests;
