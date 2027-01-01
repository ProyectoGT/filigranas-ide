use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::cli::{login_path, program};
use crate::{db, err, workspace::project_path, AppState, CmdResult};

// Contenedores Docker del proyecto usando la CLI real del usuario: nunca
// instala nada ni arranca el daemon por su cuenta. Los servicios de Compose
// se asocian por las rutas canónicas de su carpeta de trabajo o de sus
// archivos; un contenedor suelto solo por asociación manual explícita.
// No se exponen variables de entorno ni secretos en las respuestas.

const MAX_IMAGES: usize = 40;
const MAX_LOG_BYTES: usize = 64 * 1024;
const MAX_EXEC_BYTES: usize = 4096;
const EXEC_TIMEOUT: Duration = Duration::from_secs(120);
const PROCESS_OUTPUT_LIMIT: usize = 2 * 1024 * 1024;

/// A process tree is a lifetime resource, including when its future is cancelled.
/// This contains CLI children; the security boundary for agents remains the sbx microVM.
struct ProcessTree {
    #[cfg(unix)]
    pid: i32,
    #[cfg(windows)]
    job: isize,
}

impl ProcessTree {
    fn attach(child: &tokio::process::Child) -> std::io::Result<Self> {
        #[cfg(unix)]
        {
            Ok(Self { pid: child.id().ok_or_else(|| std::io::Error::other("process exited"))? as i32 })
        }
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::JobObjects::*;
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() { return Err(std::io::Error::last_os_error()); }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let handle = child.raw_handle().ok_or_else(|| std::io::Error::other("process exited"));
            let ok = SetInformationJobObject(job, JobObjectExtendedLimitInformation,
                &limits as *const _ as *const _, std::mem::size_of_val(&limits) as u32) != 0
                && handle.is_ok_and(|handle| AssignProcessToJobObject(job, handle) != 0);
            if !ok {
                let error = std::io::Error::last_os_error();
                CloseHandle(job);
                return Err(error);
            }
            Ok(Self { job: job as isize })
        }
    }
}

impl Drop for ProcessTree {
    fn drop(&mut self) {
        #[cfg(unix)]
        unsafe { libc::kill(-self.pid, libc::SIGKILL); }
        #[cfg(windows)]
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.job as _); }
    }
}

#[derive(Clone, Copy)]
enum OutputLimit {
    Error,
    Tail,
}

async fn capture(mut pipe: impl tokio::io::AsyncRead + Unpin, output_limit: OutputLimit) -> std::io::Result<Vec<u8>> {
    use tokio::io::AsyncReadExt;
    let mut bytes = VecDeque::new();
    let limit = match output_limit {
        OutputLimit::Error => PROCESS_OUTPUT_LIMIT,
        OutputLimit::Tail => MAX_LOG_BYTES + 1,
    };
    let mut chunk = [0; 8192];
    loop {
        let count = pipe.read(&mut chunk).await?;
        if count == 0 { break; }
        if bytes.len() + count > limit {
            match output_limit {
                OutputLimit::Error => return Err(std::io::Error::other("process_output_limit")),
                OutputLimit::Tail => {
                    // Conservar un byte extra deja que merged_output indique el recorte.
                    let discard = bytes.len() + count - limit;
                    bytes.drain(..discard);
                }
            }
        }
        bytes.extend(&chunk[..count]);
    }
    Ok(bytes.into())
}

/// Bounded asynchronous subprocess shared with sbx. Timeout covers pipe EOF as well
/// as the root process, so descendants retaining handles cannot hang the caller.
pub(crate) async fn run_command(cmd: std::process::Command, timeout: Duration) -> CmdResult<std::process::Output> {
    run_command_with_output(cmd, timeout, OutputLimit::Error).await
}

async fn run_command_with_output(mut cmd: std::process::Command, timeout: Duration, limit: OutputLimit) -> CmdResult<std::process::Output> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    { use std::os::unix::process::CommandExt; cmd.process_group(0); }
    let mut child = tokio::process::Command::from(cmd).kill_on_drop(true).spawn().map_err(err)?;
    let tree = match ProcessTree::attach(&child) {
        Ok(tree) => tree,
        Err(error) => { let _ = child.kill().await; return Err(format!("process_containment_failed: {error}")); }
    };
    let out = child.stdout.take().ok_or("process_stdout_missing")?;
    let stderr = child.stderr.take().ok_or("process_stderr_missing")?;
    let mut out = tokio::spawn(capture(out, limit));
    let mut stderr = tokio::spawn(capture(stderr, limit));
    // Dropping JoinHandle detaches: retain abort handles for timeout/cancellation.
    struct Readers(tokio::task::AbortHandle, tokio::task::AbortHandle);
    impl Drop for Readers { fn drop(&mut self) { self.0.abort(); self.1.abort(); } }
    let _readers = Readers(out.abort_handle(), stderr.abort_handle());
    let result = tokio::time::timeout(timeout, async {
        use std::future::Future;
        use std::pin::Pin;
        use std::task::Poll;

        let mut wait = std::pin::pin!(child.wait());
        let mut status = None;
        let mut stdout = None;
        let mut stderr_bytes = None;

        std::future::poll_fn(|cx| {
            if stdout.is_none() {
                if let Poll::Ready(res) = Pin::new(&mut out).poll(cx) {
                    match res.map_err(err).and_then(|r| r.map_err(err)) {
                        Ok(bytes) => stdout = Some(bytes),
                        Err(e) => return Poll::Ready(Err(e)),
                    }
                }
            }
            if stderr_bytes.is_none() {
                if let Poll::Ready(res) = Pin::new(&mut stderr).poll(cx) {
                    match res.map_err(err).and_then(|r| r.map_err(err)) {
                        Ok(bytes) => stderr_bytes = Some(bytes),
                        Err(e) => return Poll::Ready(Err(e)),
                    }
                }
            }
            if status.is_none() {
                if let Poll::Ready(res) = wait.as_mut().poll(cx) {
                    match res.map_err(err) {
                        Ok(s) => status = Some(s),
                        Err(e) => return Poll::Ready(Err(e)),
                    }
                }
            }
            if let (Some(status), Some(stdout), Some(stderr)) = (status, stdout.as_mut(), stderr_bytes.as_mut()) {
                return Poll::Ready(Ok(std::process::Output {
                    status,
                    stdout: std::mem::take(stdout),
                    stderr: std::mem::take(stderr),
                }));
            }
            Poll::Pending
        }).await
    }).await;
    drop(tree);
    match result {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(error)) => {
            let _ = child.kill().await;
            Err(error)
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(format!("process_timeout: {}ms", timeout.as_millis()))
        }
    }
}
const COMPOSE_CANDIDATES: &[&str] = &[
    "compose.yaml",
    "compose.yml",
    "docker-compose.yaml",
    "docker-compose.yml",
    "infra/compose.yaml",
    "infra/compose.yml",
    "docker/compose.yaml",
    "docker/compose.yml",
];

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    /// running, exited, paused, restarting…
    pub state: String,
    pub health: Option<String>,
    pub ports: Vec<String>,
    /// Servicio de Compose, si lo es.
    pub service: Option<String>,
    /// Código con el que terminó; solo si no está en marcha y llegó a arrancar.
    pub exit_code: Option<i64>,
    /// El sistema lo cerró por falta de memoria.
    pub oom_killed: bool,
    /// Desde cuándo está en marcha (RFC 3339 de Docker).
    pub started_at: Option<String>,
}

/// Resultado de un comando ejecutado dentro de un contenedor.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExecResult {
    pub code: Option<i32>,
    pub output: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DockerImage {
    pub id: String,
    pub repository: String,
    pub tag: String,
    pub size: String,
    pub created_since: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContainerStats {
    pub cpu_percent: String,
    pub mem_usage: String,
    pub mem_percent: String,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// ok, absent (sin Docker), stopped (daemon parado), denied, error.
    pub status: String,
    pub message: Option<String>,
    /// Versión detectada del motor Docker (y Compose si está disponible).
    pub engine: Option<String>,
    /// Archivos de Compose detectados dentro del proyecto activo.
    pub compose_files: Vec<String>,
    pub compose: Vec<Container>,
    /// Sueltos asociados a mano a este proyecto.
    pub linked: Vec<Container>,
    /// Sueltos sin asociar a ningún proyecto (se pueden asociar aquí).
    pub unlinked: Vec<Container>,
    /// Imágenes locales disponibles en el motor.
    pub images: Vec<DockerImage>,
    /// Consumo puntual (CPU/RAM) de los contenedores en marcha del proyecto.
    pub stats: HashMap<String, ContainerStats>,
}

#[derive(Debug, PartialEq)]
enum Belongs {
    Compose,
    Linked,
    Unlinked,
    Elsewhere,
}

fn canonical(p: &Path) -> PathBuf {
    crate::paths::canonical(p).unwrap_or_else(|_| p.to_path_buf())
}

fn valid_id(id: &str) -> bool {
    (12..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_hexdigit())
}

fn short_id(raw: &str) -> String {
    raw.trim().chars().take(12).collect()
}

fn detect_compose_files(project: &Path) -> Vec<String> {
    COMPOSE_CANDIDATES
        .iter()
        .filter(|rel| project.join(rel).is_file())
        .map(|rel| (*rel).to_string())
        .collect()
}

/// Docker Desktop/WSL2 labels can contain the VM's drive mount instead of C:\\….
/// Translate only documented drive layouts, never a basename or arbitrary WSL path.
fn windows_drive_path(raw: &str) -> Option<String> {
    let path = raw.replace('\\', "/");
    let path = path.strip_prefix("//?/").unwrap_or(&path);
    let drive = ["/run/desktop/mnt/host/", "/host_mnt/", "/mnt/"]
        .iter().find_map(|prefix| path.strip_prefix(prefix));
    let path = if let Some(tail) = drive {
        let bytes = tail.as_bytes();
        if bytes.len() < 2 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b'/' { return None; }
        format!("{}:/{}", &tail[..1], &tail[2..])
    } else { path.to_string() };
    let bytes = path.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || &bytes[1..3] != b":/" { return None; }
    if path.split('/').any(|part| matches!(part, "." | "..")) { return None; }
    Some(path.trim_end_matches('/').to_ascii_lowercase())
}

fn compose_path_inside(raw: &str, project: &Path) -> bool {
    if raw.is_empty() { return false; }
    if let Some(project) = windows_drive_path(&project.to_string_lossy()) {
        return windows_drive_path(raw).is_some_and(|path| path == project || path.starts_with(&(project + "/")));
    }
    match crate::paths::canonical(Path::new(raw)) {
        Ok(path) => path.starts_with(project),
        // Un directorio de Compose ya borrado sigue siendo del proyecto solo si su
        // ruta no usa `..`: `Path::starts_with` es léxico y no debe atribuir
        // `/repo/A/../B` al proyecto `/repo/A` (FE-04, FE-13, CA-08).
        Err(_) => !Path::new(raw)
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir | std::path::Component::CurDir))
            && Path::new(raw).starts_with(project),
    }
}

/// A qué corresponde un contenedor respecto al proyecto `project` (ruta
/// canónica). `link`: proyecto al que se asoció a mano, si alguno.
fn belongs(c: &Value, project: &Path, link: Option<&str>) -> Belongs {
    let labels = &c["Config"]["Labels"];
    let inside = |raw: &str| compose_path_inside(raw, project);
    let working = labels["com.docker.compose.project.working_dir"].as_str();
    let files = labels["com.docker.compose.project.config_files"].as_str();
    if working.is_some() || files.is_some() {
        let mine = working.is_some_and(inside) || files.is_some_and(|f| f.split(',').any(|p| inside(p.trim())));
        return if mine { Belongs::Compose } else { Belongs::Elsewhere };
    }
    match link {
        Some(p) if canonical(Path::new(p)) == project => Belongs::Linked,
        Some(_) => Belongs::Elsewhere,
        None => Belongs::Unlinked,
    }
}

/// Puertos publicados: `127.0.0.1:5433→5432/tcp`. Los solo expuestos no salen.
fn ports(c: &Value) -> Vec<String> {
    let mut out: Vec<String> = c["NetworkSettings"]["Ports"]
        .as_object()
        .into_iter()
        .flatten()
        .flat_map(|(inner, binds)| {
            binds.as_array().into_iter().flatten().map(move |b| {
                let ip = b["HostIp"].as_str().unwrap_or("");
                let host = b["HostPort"].as_str().unwrap_or("");
                format!("{}{host}→{inner}", if ip.is_empty() || ip == "0.0.0.0" || ip == "::" { String::new() } else { format!("{ip}:") })
            })
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

fn container(c: &Value) -> Container {
    let labels = &c["Config"]["Labels"];
    let state = &c["State"];
    let ended = matches!(state["Status"].as_str(), Some("exited" | "dead"));
    Container {
        id: short_id(c["Id"].as_str().unwrap_or("")),
        name: c["Name"].as_str().unwrap_or("").trim_start_matches('/').to_string(),
        image: c["Config"]["Image"].as_str().unwrap_or("").to_string(),
        state: c["State"]["Status"].as_str().unwrap_or("").to_string(),
        health: c["State"]["Health"]["Status"].as_str().map(str::to_string),
        ports: ports(c),
        service: labels["com.docker.compose.service"].as_str().map(str::to_string),
        exit_code: state["ExitCode"].as_i64().filter(|_| ended),
        started_at: state["StartedAt"].as_str().filter(|_| state["Status"] == "running").map(str::to_string),
        oom_killed: ended && state["OOMKilled"].as_bool().unwrap_or(false),
    }
}

/// Clasifica la salida de `docker inspect` para un proyecto.
fn classify(inspect: &[Value], project: &Path, links: &HashMap<String, String>) -> View {
    let mut view = View {
        status: "ok".into(),
        compose_files: detect_compose_files(project),
        ..Default::default()
    };
    for c in inspect {
        let item = container(c);
        match belongs(c, project, links.get(&item.id).map(String::as_str)) {
            Belongs::Compose => view.compose.push(item),
            Belongs::Linked => view.linked.push(item),
            Belongs::Unlinked => view.unlinked.push(item),
            Belongs::Elsewhere => {}
        }
    }
    let order = |a: &Container, b: &Container| (a.state != "running").cmp(&(b.state != "running")).then(a.name.cmp(&b.name));
    view.compose.sort_by(order);
    view.linked.sort_by(order);
    view.unlinked.sort_by(order);
    view
}

fn parse_images(raw: &[u8]) -> Vec<DockerImage> {
    let mut seen = HashMap::<String, ()>::new();
    let mut out = Vec::new();
    for line in String::from_utf8_lossy(raw).lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let repo = v["Repository"].as_str().unwrap_or("").trim().to_string();
        let tag = v["Tag"].as_str().unwrap_or("").trim().to_string();
        let id = short_id(v["ID"].as_str().unwrap_or(""));
        if repo.is_empty() && id.is_empty() {
            continue;
        }
        let key = format!("{repo}:{tag}:{id}");
        if seen.insert(key, ()).is_some() {
            continue;
        }
        out.push(DockerImage {
            id,
            repository: if repo.is_empty() { "<none>".into() } else { repo },
            tag: if tag.is_empty() { "<none>".into() } else { tag },
            size: v["Size"].as_str().unwrap_or("").trim().to_string(),
            created_since: v["CreatedSince"].as_str().unwrap_or("").trim().to_string(),
        });
        if out.len() >= MAX_IMAGES {
            break;
        }
    }
    out.sort_by(|a, b| a.repository.cmp(&b.repository).then(a.tag.cmp(&b.tag)));
    out
}

fn parse_stats(raw: &[u8]) -> HashMap<String, ContainerStats> {
    let mut out = HashMap::new();
    for line in String::from_utf8_lossy(raw).lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let id = short_id(v["ID"].as_str().unwrap_or(""));
        if id.is_empty() {
            continue;
        }
        out.insert(
            id,
            ContainerStats {
                cpu_percent: v["CPUPerc"].as_str().unwrap_or("").trim().to_string(),
                mem_usage: v["MemUsage"].as_str().unwrap_or("").trim().to_string(),
                mem_percent: v["MemPerc"].as_str().unwrap_or("").trim().to_string(),
            },
        );
    }
    out
}

fn truncate_tail_utf8(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_string();
    }
    let mut start = text.len() - max_bytes;
    while start < text.len() && !text.is_char_boundary(start) {
        start += 1;
    }
    if let Some(nl) = text[start..].find('\n') {
        start += nl + 1;
    }
    format!("… (salida recortada a los últimos 64 KiB)\n{}", &text[start..])
}

/// Error de la CLI de Docker traducido a un estado de la vista.
fn failure(stderr: &str) -> (String, String) {
    let lower = stderr.to_lowercase();
    if lower.contains("cannot connect to the docker daemon") || lower.contains("is the docker daemon running") || lower.contains("docker desktop is not running") {
        ("stopped".into(), "El daemon de Docker no está en marcha. Arráncalo (Docker Desktop, OrbStack o Colima) y actualiza.".into())
    } else if lower.contains("permission denied") {
        ("denied".into(), "Sin permiso para hablar con Docker. Revisa el acceso al socket de Docker.".into())
    } else {
        ("error".into(), stderr.trim().lines().next().unwrap_or("error de Docker").to_string())
    }
}

/// Respuesta de una invocación de la CLI de Docker: bytes de stdout o el estado
/// y mensaje ya traducidos a la vista.
type DockerReply = Result<Vec<u8>, (String, String)>;

/// Una consulta a Docker. La producción usa la CLI real; las pruebas inyectan
/// respuestas deterministas sin daemon ni binario instalado.
trait DockerCli {
    async fn call(&self, args: &[String]) -> DockerReply;
}

struct SystemDocker;

impl DockerCli for SystemDocker {
    async fn call(&self, args: &[String]) -> DockerReply {
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        docker(&refs).await
    }
}

fn cmd_args(items: &[&str]) -> Vec<String> {
    items.iter().map(|item| (*item).to_string()).collect()
}

/// Fallo del runner traducido a un estado. Solo un fallo al lanzar el binario es
/// «CLI ausente»: un tope de salida o de contención es un error de lectura y no
/// se presenta como Docker no instalado (FE-13, CA-04).
fn command_failure(message: String) -> (String, String) {
    let (status, detail) = if message.starts_with("process_timeout:") {
        ("timeout", format!("Docker no respondió: {message}"))
    } else if ["process_output_limit", "process_containment_failed", "process_stdout_missing", "process_stderr_missing"]
        .iter()
        .any(|prefix| message.starts_with(prefix))
    {
        ("error", format!("No se pudo leer Docker: {message}"))
    } else {
        ("absent", format!("Docker no disponible: {message}"))
    };
    (status.to_string(), format!("{detail}. El resto del IDE sigue disponible."))
}

async fn run_docker_raw(args: &[&str]) -> Result<std::process::Output, (String, String)> {
    run_docker_for(args, Duration::from_secs(30), OutputLimit::Error).await
}

async fn run_docker_for(args: &[&str], timeout: Duration, limit: OutputLimit) -> Result<std::process::Output, (String, String)> {
    let mut cmd = crate::cli::command(program("docker"));
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    run_command_with_output(cmd, timeout, limit).await.map_err(command_failure)
}

async fn docker(args: &[&str]) -> Result<Vec<u8>, (String, String)> {
    let out = run_docker_raw(args).await?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(failure(&String::from_utf8_lossy(&out.stderr)))
    }
}

async fn detect_engine(cli: &impl DockerCli) -> Option<String> {
    let server = cli.call(&cmd_args(&["version", "--format", "{{.Server.Version}}"])).await
        .ok()
        .map(|b| String::from_utf8_lossy(&b).trim().to_string())
        .filter(|s| !s.is_empty());
    let compose = cli.call(&cmd_args(&["compose", "version", "--short"])).await
        .ok()
        .map(|b| String::from_utf8_lossy(&b).trim().trim_start_matches('v').to_string())
        .filter(|s| !s.is_empty());
    match (server, compose) {
        (Some(s), Some(c)) => Some(format!("Docker {s} · Compose {c}")),
        (Some(s), None) => Some(format!("Docker {s}")),
        _ => None,
    }
}

/// Proyecta el DTO con una CLI inyectable: un fallo de lectura nunca se degrada
/// a un listado vacío con estado `ok`; solo un catálogo consultado con éxito
/// puede ser válidamente vacío. Sin `catalog` se omiten el motor y las imágenes:
/// es la lectura ligera que refresca estados y consumo mientras se mira la lista.
async fn list_with(project: &Path, links: &HashMap<String, String>, cli: &impl DockerCli, catalog: bool) -> View {
    let compose_files = detect_compose_files(project);
    let fail = |(status, message): (String, String)| View {
        status,
        message: Some(message),
        compose_files: compose_files.clone(),
        ..Default::default()
    };

    let ids = match cli.call(&cmd_args(&["ps", "-a", "-q", "--no-trunc"])).await {
        Ok(out) => String::from_utf8_lossy(&out).split_whitespace().map(str::to_string).collect::<Vec<_>>(),
        Err(e) => return fail(e),
    };

    let mut view = if ids.is_empty() {
        View { status: "ok".into(), compose_files, ..Default::default() }
    } else {
        let mut args = cmd_args(&["inspect"]);
        args.extend(ids.iter().cloned());
        match cli.call(&args).await {
            Ok(out) => match serde_json::from_slice::<Vec<Value>>(&out) {
                Ok(inspect) => classify(&inspect, project, links),
                Err(e) => return fail(("error".into(), format!("salida de docker inspect no válida: {e}"))),
            },
            Err(e) => return fail(e),
        }
    };

    if catalog {
        view.engine = detect_engine(cli).await;
        if let Ok(out) = cli.call(&cmd_args(&["images", "--format", "{{json .}}"])).await {
            view.images = parse_images(&out);
        }
    }

    let running_ids: Vec<String> = view
        .compose
        .iter()
        .chain(view.linked.iter())
        .filter(|c| c.state == "running")
        .map(|c| c.id.clone())
        .collect();
    if !running_ids.is_empty() {
        let mut args = cmd_args(&["stats", "--no-stream", "--format", "{{json .}}"]);
        args.extend(running_ids);
        if let Ok(out) = cli.call(&args).await {
            view.stats = parse_stats(&out);
        }
    }

    view
}

/// stdout y stderr en un solo texto, recortado por el principio.
fn merged_output(out: &std::process::Output) -> String {
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    if !out.stderr.is_empty() {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&String::from_utf8_lossy(&out.stderr));
    }
    truncate_tail_utf8(&text, MAX_LOG_BYTES)
}

/// Un fallo del propio Docker (contenedor parado, daemon caído) no es la salida
/// del comando: se devuelve como error en vez de como código de salida.
fn exec_result(out: &std::process::Output) -> CmdResult<ExecResult> {
    let stderr = String::from_utf8_lossy(&out.stderr);
    let lower = stderr.trim_start().to_lowercase();
    if !out.status.success() && out.stdout.is_empty() {
        if lower.contains("is not running") && lower.starts_with("error response from daemon") {
            return Err("El contenedor no está en marcha. Arráncalo para ejecutar comandos.".into());
        }
        if lower.starts_with("error response from daemon") || lower.starts_with("cannot connect to the docker daemon") {
            return Err(failure(&stderr).1);
        }
    }
    Ok(ExecResult { code: out.status.code(), output: merged_output(out) })
}

fn valid_command(command: &str) -> CmdResult<&str> {
    let command = command.trim();
    if command.is_empty() {
        return Err("Escribe un comando.".into());
    }
    if command.len() > MAX_EXEC_BYTES || command.contains('\0') {
        return Err("El comando es demasiado largo o no es válido.".into());
    }
    Ok(command)
}

/// Comprueba que el contenedor pertenece al proyecto (Compose o vinculado manualmente).
async fn ensure_project_owns(id: &str, project: &Path, links: &HashMap<String, String>) -> CmdResult<()> {
    let out = docker(&["inspect", id]).await.map_err(|(_, msg)| msg)?;
    let list: Vec<Value> = serde_json::from_slice(&out).map_err(|e| format!("respuesta de Docker no válida: {e}"))?;
    let Some(first) = list.first() else {
        return Err("No se encontró el contenedor en Docker.".into());
    };
    let short = short_id(first["Id"].as_str().unwrap_or(id));
    match belongs(first, project, links.get(&short).map(String::as_str)) {
        Belongs::Compose | Belongs::Linked => Ok(()),
        Belongs::Unlinked | Belongs::Elsewhere => {
            Err("Ese contenedor no pertenece al proyecto activo. Vincúlalo primero para gestionarlo desde aquí.".into())
        }
    }
}

// ── comandos ────────────────────────────────────────────────────────────

/// Carpeta canónica del proyecto y asociaciones manuales, sin bloquear el runtime.
async fn project_context(app: AppHandle, project: String) -> CmdResult<(PathBuf, HashMap<String, String>)> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let path = project_path(&conn, &project)?;
        Ok((canonical(Path::new(&path)), db::container_links(&conn).map_err(err)?))
    }).await.map_err(err)?
}

/// `light`: solo estados y consumo, para refrescar la lista mientras está a la vista.
#[tauri::command]
pub async fn containers_list(app: AppHandle, project: String, light: Option<bool>) -> CmdResult<View> {
    let (path, links) = project_context(app, project).await?;
    Ok(list_with(&path, &links, &SystemDocker, !light.unwrap_or(false)).await)
}

/// Asocia un contenedor suelto al proyecto (decisión explícita del usuario).
#[tauri::command]
pub fn container_link(state: State<AppState>, project: String, id: String, name: String) -> CmdResult<()> {
    if !valid_id(&id) {
        return Err("id de contenedor no válido".into());
    }
    let conn = state.db.lock().map_err(err)?;
    let path = project_path(&conn, &project)?;
    db::link_container(&conn, &short_id(&id), &path, &name).map_err(err)
}

#[tauri::command]
pub fn container_unlink(state: State<AppState>, id: String) -> CmdResult<()> {
    if !valid_id(&id) {
        return Err("id de contenedor no válido".into());
    }
    db::unlink_container(&*state.db.lock().map_err(err)?, &short_id(&id)).map_err(err)
}

/// Arranca, detiene o reinicia un contenedor perteneciente al proyecto activo.
#[tauri::command]
pub async fn container_action(app: AppHandle, project: String, id: String, action: String) -> CmdResult<()> {
    if !valid_id(&id) {
        return Err("id de contenedor no válido".into());
    }
    let verb = match action.as_str() {
        "start" => "start",
        "stop" => "stop",
        "restart" => "restart",
        _ => return Err("acción de contenedor no permitida".into()),
    };
    let (project_canon, links) = project_context(app, project).await?;
    ensure_project_owns(&id, &project_canon, &links).await?;
    docker(&[verb, &id]).await.map_err(|(_, msg)| msg)?;
    Ok(())
}

/// Lee las últimas líneas de registro de un contenedor del proyecto activo.
#[tauri::command]
pub async fn container_logs(app: AppHandle, project: String, id: String, tail: Option<u32>) -> CmdResult<String> {
    if !valid_id(&id) {
        return Err("id de contenedor no válido".into());
    }
    let lines = tail.unwrap_or(150).clamp(1, 400).to_string();
    let (project_canon, links) = project_context(app, project).await?;
    ensure_project_owns(&id, &project_canon, &links).await?;
    let out = run_docker_raw(&["logs", "--tail", &lines, "--timestamps", &id]).await.map_err(|(_, msg)| msg)?;
    if !out.status.success() {
        let (_, msg) = failure(&String::from_utf8_lossy(&out.stderr));
        return Err(msg);
    }
    Ok(merged_output(&out))
}

/// Ejecuta un comando que ha escrito el usuario dentro de un contenedor del
/// proyecto. Va como un único argumento a `sh -c` del contenedor: nunca pasa por
/// un shell del equipo.
#[tauri::command]
pub async fn container_exec(app: AppHandle, project: String, id: String, command: String) -> CmdResult<ExecResult> {
    if !valid_id(&id) {
        return Err("id de contenedor no válido".into());
    }
    let command = valid_command(&command)?;
    let (project_canon, links) = project_context(app, project).await?;
    ensure_project_owns(&id, &project_canon, &links).await?;
    match run_docker_for(&["exec", &id, "sh", "-c", command], EXEC_TIMEOUT, OutputLimit::Tail).await {
        Ok(out) => exec_result(&out),
        // Cerrar la CLI no termina el proceso de dentro: hay que decirlo.
        Err((status, _)) if status == "timeout" => Err(format!(
            "Sin respuesta en {} s. El comando puede seguir en marcha dentro del contenedor.", EXEC_TIMEOUT.as_secs())),
        Err((_, msg)) => Err(msg),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn inspect() -> Vec<Value> {
        let root = canonical(&std::env::temp_dir());
        let p = |s: &str| root.join(s).to_string_lossy().into_owned();
        vec![
            json!({ "Id": "aaaaaaaaaaaa1111", "Name": "/bitacola-db-1", "Config": { "Image": "pgvector/pgvector:pg16", "Env": ["POSTGRES_PASSWORD=secreto"], "Labels": {
                "com.docker.compose.project.working_dir": p("Bitacola"), "com.docker.compose.service": "db" } },
                "State": { "Status": "running", "Health": { "Status": "healthy" } },
                "NetworkSettings": { "Ports": { "5432/tcp": [{ "HostIp": "127.0.0.1", "HostPort": "5433" }], "9000/tcp": null } } }),
            // Nombre parecido, otro proyecto: no se mezcla.
            json!({ "Id": "bbbbbbbbbbbb2222", "Name": "/bitacola2-db-1", "Config": { "Image": "postgres", "Labels": {
                "com.docker.compose.project.working_dir": p("Bitacola2"), "com.docker.compose.service": "db" } },
                "State": { "Status": "exited" }, "NetworkSettings": { "Ports": {} } }),
            // Solo los archivos de Compose dentro del proyecto.
            json!({ "Id": "cccccccccccc3333", "Name": "/redis", "Config": { "Image": "redis", "Labels": {
                "com.docker.compose.project.config_files": format!("{},{}", p("otro/compose.yml"), p("Bitacola/infra/compose.yml")) } },
                "State": { "Status": "exited" }, "NetworkSettings": { "Ports": { "6379/tcp": [{ "HostIp": "0.0.0.0", "HostPort": "6379" }, { "HostIp": "::", "HostPort": "6379" }] } } }),
            json!({ "Id": "dddddddddddd4444", "Name": "/vantia-local", "Config": { "Image": "postgis", "Labels": {} }, "State": { "Status": "exited" }, "NetworkSettings": { "Ports": {} } }),
            json!({ "Id": "eeeeeeeeeeee5555", "Name": "/suelto", "Config": { "Image": "nginx", "Labels": null }, "State": { "Status": "running" }, "NetworkSettings": { "Ports": {} } }),
        ]
    }

    #[cfg(unix)]
    fn output(code: i32, stdout: &str, stderr: &str) -> std::process::Output {
        use std::os::unix::process::ExitStatusExt;
        std::process::Output { status: std::process::ExitStatus::from_raw(code << 8), stdout: stdout.into(), stderr: stderr.into() }
    }

    #[cfg(unix)]
    #[test]
    fn exec_separates_command_exit_from_docker_failure() {
        assert_eq!(exec_result(&output(0, "hola\n", "")).unwrap(), ExecResult { code: Some(0), output: "hola\n".into() });
        let missing = exec_result(&output(127, "", "sh: psq: not found\n")).unwrap();
        assert_eq!((missing.code, missing.output.as_str()), (Some(127), "sh: psq: not found\n"));
        let both = exec_result(&output(2, "a", "b")).unwrap();
        assert_eq!((both.code, both.output.as_str()), (Some(2), "a\nb"));
        let stopped = exec_result(&output(1, "", "Error response from daemon: container aaa is not running\n")).unwrap_err();
        assert!(stopped.contains("no está en marcha"));
        assert!(exec_result(&output(1, "", "Cannot connect to the Docker daemon at unix:///x\n")).is_err());
    }

    #[test]
    fn exec_rejects_empty_and_oversized_commands() {
        assert!(valid_command("  ").is_err());
        assert!(valid_command("ls\0id").is_err());
        assert!(valid_command(&"a".repeat(MAX_EXEC_BYTES + 1)).is_err());
        assert_eq!(valid_command(&"a".repeat(MAX_EXEC_BYTES)).unwrap().len(), MAX_EXEC_BYTES);
        assert_eq!(valid_command(" ls -la; id ").unwrap(), "ls -la; id");
    }

    #[cfg(unix)]
    #[test]
    fn exec_truncates_oversized_output_and_keeps_exit_code() {
        let big = format!("{}\nfin\n", "x".repeat(MAX_LOG_BYTES + 4096));
        let res = exec_result(&output(3, &big, "")).unwrap();
        assert_eq!(res.code, Some(3));
        assert!(res.output.starts_with("… (salida recortada"));
        assert!(res.output.ends_with("fin\n"));
    }

    #[test]
    fn reports_why_a_container_ended() {
        let c = |state: Value| container(&json!({ "Id": "aaaaaaaaaaaa1111", "Name": "/x", "Config": {}, "State": state, "NetworkSettings": {} }));
        let oom = c(json!({ "Status": "exited", "ExitCode": 137, "OOMKilled": true }));
        assert_eq!((oom.exit_code, oom.oom_killed), (Some(137), true));
        // En marcha Docker informa ExitCode 0: no es un final.
        let live = c(json!({ "Status": "running", "ExitCode": 0, "OOMKilled": false }));
        assert_eq!((live.exit_code, live.oom_killed), (None, false));
    }

    #[test]
    fn classifies_by_compose_paths_and_manual_links() {
        let root = std::env::temp_dir();
        let project = canonical(&root).join("Bitacola");
        let mut links = HashMap::new();
        links.insert("dddddddddddd".to_string(), project.to_string_lossy().into_owned());
        let view = classify(&inspect(), &project, &links);
        let names = |l: &[Container]| l.iter().map(|c| c.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&view.compose), ["bitacola-db-1", "redis"]);
        assert_eq!(names(&view.linked), ["vantia-local"]);
        assert_eq!(names(&view.unlinked), ["suelto"]);
        let db = &view.compose[0];
        assert_eq!((db.health.as_deref(), db.service.as_deref(), db.ports.clone()), (Some("healthy"), Some("db"), vec!["127.0.0.1:5433→5432/tcp".to_string()]));
        assert_eq!(view.compose[1].ports, ["6379→6379/tcp"]);
        // Nada de variables de entorno en lo que se envía a la interfaz.
        assert!(!serde_json::to_string(&view).unwrap().contains("secreto"));

        // Asociado a otro proyecto: no aparece aquí ni como suelto.
        links.insert("eeeeeeeeeeee".to_string(), "/otro".into());
        let view = classify(&inspect(), &project, &links);
        assert!(view.unlinked.is_empty());
    }

    #[test]
    fn docker_failures_are_told_apart() {
        assert_eq!(failure("Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?").0, "stopped");
        assert_eq!(failure("permission denied while trying to connect to the Docker daemon socket").0, "denied");
        assert_eq!(failure("algo raro").0, "error");
    }

    #[test]
    fn compose_windows_and_wsl2_paths_are_scoped_to_the_same_drive_directory() {
        let project = Path::new(r"C:\Users\Me\Repo");
        for raw in [r"c:\users\me\repo", "/mnt/c/Users/Me/Repo/compose.yml",
            "/run/desktop/mnt/host/c/Users/Me/Repo", "/host_mnt/c/Users/Me/Repo/infra/compose.yml"] {
            assert!(compose_path_inside(raw, project), "{raw}");
        }
        for raw in ["/mnt/d/Users/Me/Repo", "/mnt/c/Users/Me/Repo2", "/home/me/Repo",
            "/mnt/c/Users/Me/Repo/../Other", r"C:\Users\Me\Repo2"] {
            assert!(!compose_path_inside(raw, project), "{raw}");
        }
    }

    #[test]
    fn async_runner_enforces_deadline_including_descendant_pipes() {
        tauri::async_runtime::block_on(async {
            #[cfg(windows)]
            let mut cmd = crate::cli::command("powershell.exe");
            #[cfg(windows)]
            cmd.args(["-NoProfile", "-NonInteractive", "-Command", "Start-Sleep -Seconds 10"]);
            #[cfg(unix)]
            let mut cmd = crate::cli::command("sh");
            #[cfg(unix)]
            cmd.args(["-c", "sleep 10 & wait"]);
            let start = std::time::Instant::now();
            let error = run_command(cmd, Duration::from_millis(250)).await.unwrap_err();
            assert!(error.starts_with("process_timeout:"), "{error}");
            assert!(start.elapsed() < Duration::from_secs(3));
        });
    }

    const RUNNER_HELPER_ENV: &str = "FILIGRANAS_TEST_RUNNER_HELPER";
    const RUNNER_PID_FILE_ENV: &str = "FILIGRANAS_TEST_RUNNER_PID_FILE";

    #[test]
    fn runner_helper_child() {
        use std::io::Write;
        let Ok(mode) = std::env::var(RUNNER_HELPER_ENV) else { return; };
        let pid_file = std::env::var_os(RUNNER_PID_FILE_ENV).map(PathBuf::from);
        let chunk = vec![b'x'; 8192];
        let over_limit = PROCESS_OUTPUT_LIMIT + 65_536;

        match mode.as_str() {
            "sleep_hold" => {
                std::thread::sleep(Duration::from_secs(60));
            }
            "exit_after_cap" => {
                let mut out = std::io::stdout().lock();
                let mut written = 0;
                while written < over_limit {
                    let _ = out.write_all(&chunk);
                    written += chunk.len();
                }
                let _ = out.flush();
            }
            "exec_large_output" => {
                let mut out = std::io::stdout().lock();
                for _ in 0..(over_limit / chunk.len()) {
                    out.write_all(&chunk).unwrap();
                }
                writeln!(out, "\nfin").unwrap();
                out.flush().unwrap();
                std::process::exit(7);
            }
            "keep_writing" => {
                if let Some(path) = pid_file {
                    let _ = std::fs::write(path, std::process::id().to_string());
                }
                let mut out = std::io::stdout().lock();
                let deadline = std::time::Instant::now() + Duration::from_secs(60);
                while std::time::Instant::now() < deadline {
                    if out.write_all(&chunk).is_err() || out.flush().is_err() {
                        break;
                    }
                }
            }
            "stderr_keep_writing" => {
                if let Some(path) = pid_file {
                    let _ = std::fs::write(path, std::process::id().to_string());
                }
                let mut err_out = std::io::stderr().lock();
                let deadline = std::time::Instant::now() + Duration::from_secs(60);
                while std::time::Instant::now() < deadline {
                    if err_out.write_all(&chunk).is_err() || err_out.flush().is_err() {
                        break;
                    }
                }
            }
            "both_streams_under_cap" => {
                let total = 256 * 1024;
                std::thread::scope(|scope| {
                    scope.spawn(|| {
                        let buf = vec![b'o'; 8192];
                        let mut out = std::io::stdout().lock();
                        let mut written = 0;
                        while written < total {
                            if out.write_all(&buf).is_err() {
                                break;
                            }
                            written += buf.len();
                        }
                        let _ = out.flush();
                    });
                    scope.spawn(|| {
                        let buf = vec![b'e'; 8192];
                        let mut err_out = std::io::stderr().lock();
                        let mut written = 0;
                        while written < total {
                            if err_out.write_all(&buf).is_err() {
                                break;
                            }
                            written += buf.len();
                        }
                        let _ = err_out.flush();
                    });
                });
                std::process::exit(7);
            }
            "hold_open" => {
                if let Some(path) = pid_file {
                    let _ = std::fs::write(path, std::process::id().to_string());
                }
                let mut out = std::io::stdout().lock();
                let mut written = 0;
                while written < over_limit {
                    let _ = out.write_all(&chunk);
                    written += chunk.len();
                }
                let _ = out.flush();
                std::thread::sleep(Duration::from_secs(60));
            }
            "child_holds_pipe" => {
                let mut child_cmd = crate::cli::command(std::env::current_exe().unwrap());
                child_cmd
                    .args(["--exact", "containers::tests::runner_helper_child", "--nocapture"])
                    .env(RUNNER_HELPER_ENV, "sleep_hold")
                    .env_remove(RUNNER_PID_FILE_ENV)
                    .stdin(Stdio::null())
                    .stdout(Stdio::inherit())
                    .stderr(Stdio::inherit());
                // El padre sale a propósito sin esperar al nieto para que este retenga la tubería.
                #[allow(clippy::zombie_processes)]
                let grandchild = child_cmd.spawn().expect("spawn grandchild");
                if let Some(path) = pid_file {
                    let _ = std::fs::write(path, grandchild.id().to_string());
                }
                let mut out = std::io::stdout().lock();
                let mut written = 0;
                while written < over_limit {
                    let _ = out.write_all(&chunk);
                    written += chunk.len();
                }
                let _ = out.flush();
            }
            other => panic!("modo de helper desconocido: {other}"),
        }
        std::process::exit(0);
    }

    fn helper_command(mode: &str, pid_file: Option<&Path>) -> std::process::Command {
        let mut cmd = crate::cli::command(std::env::current_exe().unwrap());
        cmd.args(["--exact", "containers::tests::runner_helper_child", "--nocapture"])
            .env(RUNNER_HELPER_ENV, mode);
        if let Some(path) = pid_file {
            cmd.env(RUNNER_PID_FILE_ENV, path);
        }
        cmd
    }

    #[cfg(windows)]
    fn process_alive(pid: u32) -> bool {
        use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
        use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return false;
            }
            let mut code = 0u32;
            let ok = GetExitCodeProcess(handle, &mut code) != 0;
            CloseHandle(handle);
            ok && code == STILL_ACTIVE as u32
        }
    }

    #[cfg(unix)]
    fn process_alive(pid: u32) -> bool {
        let out = crate::cli::command("ps").args(["-o", "stat=", "-p", &pid.to_string()]).output();
        match out {
            Ok(out) => {
                let state = String::from_utf8_lossy(&out.stdout).trim().to_ascii_lowercase();
                !state.is_empty() && !state.starts_with('z')
            }
            Err(_) => false,
        }
    }

    fn assert_pid_dead(pid_file: &Path) {
        let raw = std::fs::read_to_string(pid_file).expect("el proceso de prueba no registró su PID");
        let pid: u32 = raw.trim().parse().expect("PID inválido");
        let deadline = std::time::Instant::now() + Duration::from_secs(3);
        while process_alive(pid) {
            assert!(
                std::time::Instant::now() < deadline,
                "el proceso {pid} siguió vivo tras superar el tope de salida"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn async_runner_caps_output_without_deadlocking_the_writer() {
        struct TempPidFile(PathBuf);
        impl Drop for TempPidFile {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
            }
        }

        tauri::async_runtime::block_on(async {
            for mode in ["exit_after_cap", "keep_writing", "hold_open", "child_holds_pipe", "stderr_keep_writing"] {
                let pid_file = (mode != "exit_after_cap").then(|| {
                    TempPidFile(std::env::temp_dir().join(format!(
                        "filigranas-runner-cap-{mode}-{}.pid",
                        uuid::Uuid::new_v4()
                    )))
                });
                let cmd = helper_command(mode, pid_file.as_ref().map(|file| file.0.as_path()));
                let error = run_command(cmd, Duration::from_secs(60)).await.unwrap_err();
                assert!(
                    error.contains("process_output_limit"),
                    "escenario '{mode}': se esperaba process_output_limit, llegó: {error}"
                );
                if let Some(file) = pid_file.as_ref() {
                    assert_pid_dead(&file.0);
                }
            }
        });
    }

    #[test]
    fn exec_drains_large_output_with_truncation_and_exit_code() {
        tauri::async_runtime::block_on(async {
            let cmd = helper_command("exec_large_output", None);
            let output = run_command_with_output(cmd, Duration::from_secs(60), OutputLimit::Tail)
                .await
                .unwrap();
            assert_eq!(output.stdout.len(), MAX_LOG_BYTES + 1);
            let result = exec_result(&output).unwrap();
            assert_eq!(result.code, Some(7));
            assert!(result.output.starts_with("… (salida recortada"));
            assert!(result.output.ends_with("fin\n"));
        });
    }

    #[test]
    fn async_runner_captures_large_stdout_and_stderr_under_cap() {
        tauri::async_runtime::block_on(async {
            let output = run_command(helper_command("both_streams_under_cap", None), Duration::from_secs(60))
                .await
                .unwrap();
            let expected_out = vec![b'o'; 256 * 1024];
            let expected_err = vec![b'e'; 256 * 1024];
            assert_eq!(output.status.code(), Some(7));
            assert!(output.stdout.len() < PROCESS_OUTPUT_LIMIT);
            assert!(output.stdout.ends_with(&expected_out));
            assert_eq!(output.stderr, expected_err);
        });
    }

    #[test]
    fn validates_container_ids_strictly() {
        assert!(valid_id("aaaaaaaaaaaa"));
        assert!(valid_id("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"));
        assert!(!valid_id(""));
        assert!(!valid_id("abc"));
        assert!(!valid_id("aaaaaaaaaaa;rm"));
        assert!(!valid_id("--all-containers"));
    }

    #[test]
    fn parses_images_and_stats_ndjson() {
        let imgs = parse_images(
            br#"{"ID":"1111222233334444","Repository":"postgres","Tag":"16-alpine","Size":"242MB","CreatedSince":"2 weeks ago"}
{"ID":"aaaa555566667777","Repository":"node","Tag":"22","Size":"1.1GB","CreatedSince":"5 days ago"}
invalid json line
"#,
        );
        assert_eq!(imgs.len(), 2);
        assert_eq!(imgs[0].repository, "node");
        assert_eq!(imgs[1].repository, "postgres");
        assert_eq!(imgs[1].id, "111122223333");

        let stats = parse_stats(
            br#"{"ID":"aaaaaaaaaaaa1111","CPUPerc":"1.42%","MemUsage":"48.2MiB / 7.65GiB","MemPerc":"0.62%"}"#,
        );
        let db = stats.get("aaaaaaaaaaaa").expect("stats keyed by 12-char id");
        assert_eq!(db.cpu_percent, "1.42%");
        assert_eq!(db.mem_usage, "48.2MiB / 7.65GiB");
        assert_eq!(db.mem_percent, "0.62%");
    }

    #[test]
    fn truncates_logs_cleanly() {
        let sample = "linea1\nlinea2\nlinea3\n";
        assert_eq!(truncate_tail_utf8(sample, 100), sample);
        let cut = truncate_tail_utf8(sample, 10);
        assert!(cut.contains("linea3"));
        assert!(cut.starts_with("… (salida recortada"));
    }

    /// Contra el Docker local: `cargo test -- --ignored real_containers --nocapture`.
    #[test]
    #[ignore]
    fn real_containers() {
        let project = canonical(Path::new(&format!("{}/repositorios/Bitacola", std::env::var("HOME").unwrap())));
        let view = tauri::async_runtime::block_on(list_with(&project, &HashMap::new(), &SystemDocker, true));
        println!("{} · compose {:?} · sueltos sin asociar {}", view.status, view.compose.iter().map(|c| format!("{} {} {:?} {:?}", c.name, c.state, c.health, c.ports)).collect::<Vec<_>>(), view.unlinked.len());
        assert_eq!(view.status, "ok");
    }
}

#[cfg(test)]
#[path = "../tests/contenedores_rf21/containers.rs"]
mod contenedores_rf21_containers;
