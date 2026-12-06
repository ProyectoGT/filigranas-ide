//! Adaptador Docker Sandboxes (`sbx`, SB-01..03): detección real, aislamiento y bloqueo sin fallback.
use std::io::Read;
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

/// Patrones prohibidos en la exportación/montaje al sandbox (SB-02..03).
const FORBIDDEN_MOUNT_SUBSTRINGS: [&str; 6] = [
    "docker.sock",
    "docker_engine",
    "ssh_auth_sock",
    ".ssh",
    "id_rsa",
    "id_ed25519",
];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sandbox_environments (
           runtime_id   TEXT PRIMARY KEY,
           host_id      TEXT NOT NULL,
           project      TEXT NOT NULL,
           workspace_id TEXT NOT NULL,
           backend      TEXT NOT NULL CHECK(backend IN ('sbx')),
           status       TEXT NOT NULL DEFAULT 'created'
                        CHECK(status IN ('created','running','stopped','removed','failed')),
           created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS sandbox_env_project ON sandbox_environments(project, status);",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxDiagnostics {
    pub available: bool,
    pub backend: Option<&'static str>,
    pub version: Option<String>,
    pub docker_engine_detected: bool,
    /// Prohibición explícita de v1.3: Docker Engine ordinario nunca sustituye a `sbx`.
    pub fallback_forbidden: bool,
    pub reason: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxEnvironment {
    pub runtime_id: String,
    pub host_id: String,
    pub project: String,
    pub workspace_id: String,
    pub backend: String,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateSandboxInput {
    pub project: String,
    pub workspace_id: String,
    pub mounts: Option<Vec<String>>,
}

/// Evalúa la disponibilidad de `sbx` a partir de las salidas observadas (sin fallback a Docker Engine).
pub fn evaluate_diagnostics(sbx_version: Option<String>, docker_present: bool) -> SandboxDiagnostics {
    match sbx_version.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
        Some(version) => SandboxDiagnostics {
            available: true,
            backend: Some("sbx"),
            version: Some(version),
            docker_engine_detected: docker_present,
            fallback_forbidden: true,
            reason: "sbx_detected".into(),
        },
        None => SandboxDiagnostics {
            available: false,
            backend: None,
            version: None,
            docker_engine_detected: docker_present,
            fallback_forbidden: true,
            reason: if docker_present {
                "sbx_missing_docker_engine_fallback_forbidden".into()
            } else {
                "sbx_missing".into()
            },
        },
    }
}

fn probe_command_version(program: &str) -> Option<String> {
    let out = crate::cli::command(program).arg("--version").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        let err_text = String::from_utf8_lossy(&out.stderr).trim().to_string();
        (!err_text.is_empty()).then_some(err_text)
    } else {
        Some(text)
    }
}

pub fn detect_host_sandbox() -> SandboxDiagnostics {
    let sbx = probe_command_version("sbx");
    let docker = probe_command_version("docker").is_some();
    evaluate_diagnostics(sbx, docker)
}

/// Valida un `runtime_id` de sandbox antes de invocar `sbx` (H0 / HALL-061).
fn validate_runtime_id(runtime_id: &str) -> CmdResult<String> {
    let id = runtime_id.trim();
    if id.is_empty()
        || id.len() > 128
        || id.starts_with('-')
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err("sandbox_invalid_runtime_id: identificador de sandbox inválido".into());
    }
    Ok(id.to_string())
}

fn check_mount_path_str(raw: &str) -> CmdResult<()> {
    let lower = raw.to_ascii_lowercase();
    for forbidden in FORBIDDEN_MOUNT_SUBSTRINGS {
        if lower.contains(forbidden) {
            return Err(format!("sandbox_mount_forbidden: ruta prohibida ({forbidden})"));
        }
    }
    if lower == "/"
        || lower == "/etc"
        || lower.starts_with("/etc/")
        || lower == "/private/etc"
        || lower.starts_with("/private/etc/")
        || lower == "/var/run"
        || lower.starts_with("/var/run/")
        || lower == "/private/var/run"
        || lower.starts_with("/private/var/run/")
        || lower.contains("/.aws")
        || lower.contains("/.kube")
        || lower.contains("/.gnupg")
        || lower.contains("filigranas.db")
    {
        return Err("sandbox_mount_forbidden: ruta del sistema o base de datos interna bloqueada".into());
    }
    if let Some(name) = Path::new(raw).file_name().and_then(|n| n.to_str()) {
        let lname = name.to_ascii_lowercase();
        if lname == ".env" || lname.starts_with(".env.") || lname.ends_with(".pem") || lname.ends_with(".key") {
            return Err(format!("sandbox_secret_forbidden: archivo sensible bloqueado ({name})"));
        }
    }
    Ok(())
}

/// Valida que una ruta/montaje no filtre secretos, claves SSH, el socket Docker ni inyecte flags (SB-02..03, H0 / HALL-061).
pub fn validate_sandbox_mount(raw_path: &str) -> CmdResult<()> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("ruta de montaje vacía".into());
    }
    if trimmed.starts_with('-') || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err("sandbox_mount_forbidden: prefijo de flag o caracteres de control prohibidos".into());
    }
    let path_part = trimmed
        .strip_suffix(":ro")
        .or_else(|| trimmed.strip_suffix(":rw"))
        .unwrap_or(trimmed);
    if Path::new(path_part)
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("sandbox_mount_forbidden: traversal '..' no permitido en montajes".into());
    }
    check_mount_path_str(path_part)?;
    // Resolver symlinks recorriendo el ancestro existente más profundo (cubre `<symlink>/hijo_inexistente`).
    let mut existing = std::path::PathBuf::from(path_part);
    let mut tail = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name().map(|n| n.to_owned()) else {
            break;
        };
        tail.push(name);
        if !existing.pop() {
            break;
        }
    }
    if existing.exists() {
        if let Ok(mut canon) = std::fs::canonicalize(&existing) {
            for seg in tail.into_iter().rev() {
                canon.push(seg);
            }
            if let Some(canon_str) = canon.to_str() {
                check_mount_path_str(canon_str)?;
            }
        }
    }
    Ok(())
}

/// Registra un entorno de sandbox únicamente si el backend `sbx` está disponible y verificado (SB-01).
pub fn register_sandbox(
    conn: &Connection,
    diag: &SandboxDiagnostics,
    host_id: &str,
    project: &str,
    workspace_id: &str,
    mounts: &[String],
) -> CmdResult<SandboxEnvironment> {
    if !diag.available || diag.backend != Some("sbx") {
        return Err(format!(
            "sandbox_backend_unavailable: {} (prohibido fallback a Docker Engine ordinario)",
            diag.reason
        ));
    }
    let ws = workspace_id.trim();
    if ws.is_empty() || host_id.trim().is_empty() {
        return Err("hostId y workspaceId son obligatorios para registrar un sandbox".into());
    }
    validate_sandbox_mount(project)?;
    for m in mounts {
        validate_sandbox_mount(m)?;
    }
    let runtime_id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sandbox_environments(runtime_id, host_id, project, workspace_id, backend, status)
         VALUES(?1, ?2, ?3, ?4, 'sbx', 'created')",
        params![runtime_id, host_id, project, ws],
    )
    .map_err(err)?;
    conn.query_row(
        "SELECT runtime_id, host_id, project, workspace_id, backend, status, created_at, updated_at
         FROM sandbox_environments WHERE runtime_id = ?1",
        [&runtime_id],
        |r| {
            Ok(SandboxEnvironment {
                runtime_id: r.get(0)?,
                host_id: r.get(1)?,
                project: r.get(2)?,
                workspace_id: r.get(3)?,
                backend: r.get(4)?,
                status: r.get(5)?,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        },
    )
    .map_err(err)
}

pub fn list_sandboxes(conn: &Connection, project: Option<&str>) -> CmdResult<Vec<SandboxEnvironment>> {
    let mut stmt = conn
        .prepare(
            "SELECT runtime_id, host_id, project, workspace_id, backend, status, created_at, updated_at
             FROM sandbox_environments
             WHERE (?1 IS NULL OR project = ?1)
             ORDER BY updated_at DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([project], |r| {
            Ok(SandboxEnvironment {
                runtime_id: r.get(0)?,
                host_id: r.get(1)?,
                project: r.get(2)?,
                workspace_id: r.get(3)?,
                backend: r.get(4)?,
                status: r.get(5)?,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub async fn sandbox_diagnostics() -> CmdResult<SandboxDiagnostics> {
    tauri::async_runtime::spawn_blocking(detect_host_sandbox)
        .await
        .map_err(err)
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxExecOutput {
    pub runtime_id: String,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

const DEFAULT_SBX_TIMEOUT: Duration = Duration::from_secs(60);

/// Límite de captura de salida por invocación `sbx` (2 MiB) para evitar OOM.
const MAX_SBX_OUTPUT_BYTES: u64 = 2 * 1024 * 1024;

/// Ejecuta un subproceso `sbx` con timeout acotado, captura acotada de salida y terminación
/// del grupo de procesos completo al expirar (evita deadlocks con descendientes huérfanos).
fn run_sbx_with_timeout(
    sbx_bin: &str,
    args: &[String],
    timeout: Duration,
) -> CmdResult<(i32, String, String)> {
    let mut cmd = crate::cli::command(sbx_bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("sbx_spawn_failed: {e}"))?;
    let child_pid = child.id();
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = out_pipe {
            let _ = r.take(MAX_SBX_OUTPUT_BYTES).read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).into_owned()
    });
    let err_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(ref mut r) = err_pipe {
            let _ = r.take(MAX_SBX_OUTPUT_BYTES).read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).into_owned()
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait().map_err(|e| format!("sbx_wait_failed: {e}"))? {
            Some(st) => break st,
            None if Instant::now() >= deadline => {
                #[cfg(unix)]
                {
                    let _ = crate::cli::command("kill")
                        .args(["-9", "--", &format!("-{child_pid}")])
                        .status();
                }
                let _ = child.kill();
                let _ = child.wait();
                let _ = out_reader.join();
                let _ = err_reader.join();
                return Err(format!("sbx_timeout: comando excedió {}s", timeout.as_secs()));
            }
            None => std::thread::sleep(Duration::from_millis(25)),
        }
    };
    let _ = child_pid;
    let stdout = out_reader.join().unwrap_or_default();
    let stderr = err_reader.join().unwrap_or_default();
    Ok((status.code().unwrap_or(-1), stdout, stderr))
}

fn run_sbx(sbx_bin: &str, args: &[String]) -> CmdResult<(i32, String, String)> {
    run_sbx_with_timeout(sbx_bin, args, DEFAULT_SBX_TIMEOUT)
}

/// Contrato real de `sbx create` (v0.55): `create AGENT|KIT [PATH...] [flags]`.
/// El primer posicional es el agente/kit; el checkout va como workspace y los
/// montajes adicionales son posicionales `[:ro]`, no una flag `--workdir`.
fn build_create_args(runtime_id: &str, project: &str, mounts: &[String]) -> Vec<String> {
    let mut args = vec![
        "--no-input".to_string(),
        "create".to_string(),
        "--no-progress".to_string(),
        "--name".to_string(),
        runtime_id.to_string(),
        "shell".to_string(),
        project.to_string(),
    ];
    for m in mounts {
        args.push(m.clone());
    }
    args
}

/// Crea y arranca una microVM real vía CLI `sbx` (sin fallback a Docker Engine).
/// Solo marca `status = 'running'` si el proceso `sbx` confirma éxito (`exit 0`).
#[cfg(test)]
pub fn create_live_sandbox(
    conn: &Connection,
    sbx_bin: &str,
    diag: &SandboxDiagnostics,
    host_id: &str,
    project: &str,
    workspace_id: &str,
    mounts: &[String],
) -> CmdResult<SandboxEnvironment> {
    let env = register_sandbox(conn, diag, host_id, project, workspace_id, mounts)?;
    let args = build_create_args(&env.runtime_id, project, mounts);
    match run_sbx(sbx_bin, &args) {
        Ok((0, _, _)) => {
            conn.execute(
                "UPDATE sandbox_environments SET status = 'running', updated_at = unixepoch() WHERE runtime_id = ?1",
                [&env.runtime_id],
            )
            .map_err(err)?;
            Ok(SandboxEnvironment {
                status: "running".into(),
                ..env
            })
        }
        Ok((code, _, stderr)) => {
            let _ = conn.execute(
                "UPDATE sandbox_environments SET status = 'failed', updated_at = unixepoch() WHERE runtime_id = ?1",
                [&env.runtime_id],
            );
            Err(format!("sbx_create_failed (exit {code}): {}", stderr.trim()))
        }
        Err(e) => {
            let _ = conn.execute(
                "UPDATE sandbox_environments SET status = 'failed', updated_at = unixepoch() WHERE runtime_id = ?1",
                [&env.runtime_id],
            );
            Err(e)
        }
    }
}

/// Ejecuta un comando dentro de un sandbox `running` vía `sbx exec`.
#[cfg(test)]
pub fn exec_in_sandbox(
    conn: &Connection,
    sbx_bin: &str,
    runtime_id: &str,
    command: &[String],
) -> CmdResult<SandboxExecOutput> {
    if command.is_empty() {
        return Err("comando vacío para sbx exec".into());
    }
    let status: String = conn
        .query_row(
            "SELECT status FROM sandbox_environments WHERE runtime_id = ?1",
            [runtime_id],
            |r| r.get(0),
        )
        .map_err(|_| "sandbox no encontrado".to_string())?;
    if status != "running" {
        return Err(format!("sandbox_not_running: estado actual '{status}'"));
    }
    let mut args = vec!["exec".to_string(), runtime_id.to_string(), "--".to_string()];
    args.extend(command.iter().cloned());
    let (exit_code, stdout, stderr) = run_sbx(sbx_bin, &args)?;
    Ok(SandboxExecOutput {
        runtime_id: runtime_id.to_string(),
        exit_code,
        stdout,
        stderr,
    })
}

/// Detiene un sandbox real vía `sbx stop` y persiste `stopped`.
#[cfg(test)]
pub fn stop_sandbox(conn: &Connection, sbx_bin: &str, runtime_id: &str) -> CmdResult<()> {
    let args = vec!["stop".to_string(), runtime_id.to_string()];
    let (code, _, stderr) = run_sbx(sbx_bin, &args)?;
    if code != 0 {
        return Err(format!("sbx_stop_failed (exit {code}): {}", stderr.trim()));
    }
    conn.execute(
        "UPDATE sandbox_environments SET status = 'stopped', updated_at = unixepoch() WHERE runtime_id = ?1",
        [runtime_id],
    )
    .map_err(err)?;
    Ok(())
}

/// Elimina un sandbox real vía `sbx rm` y persiste `removed`.
#[cfg(test)]
pub fn remove_sandbox(conn: &Connection, sbx_bin: &str, runtime_id: &str) -> CmdResult<()> {
    // `sbx rm` pide confirmación salvo `--force`; en un contexto no interactivo
    // (Tauri, `--no-input`) quedaría bloqueado y el sandbox no se eliminaría.
    let args = vec!["--no-input".to_string(), "rm".to_string(), "--force".to_string(), runtime_id.to_string()];
    let (code, _, stderr) = run_sbx(sbx_bin, &args)?;
    if code != 0 {
        return Err(format!("sbx_rm_failed (exit {code}): {}", stderr.trim()));
    }
    conn.execute(
        "UPDATE sandbox_environments SET status = 'removed', updated_at = unixepoch() WHERE runtime_id = ?1",
        [runtime_id],
    )
    .map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn sandbox_exec(
    app: AppHandle,
    runtime_id: String,
    command: Vec<String>,
) -> CmdResult<SandboxExecOutput> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime_id = validate_runtime_id(&runtime_id)?;
        if command.is_empty() {
            return Err("comando vacío para sbx exec".into());
        }
        let diag = detect_host_sandbox();
        if !diag.available {
            return Err("sandbox_backend_unavailable: Docker Sandboxes (sbx) no está disponible".into());
        }
        // Verificar estado antes de soltar el lock SQLite para no bloquear durante sbx exec.
        {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let status: String = conn
                .query_row(
                    "SELECT status FROM sandbox_environments WHERE runtime_id = ?1",
                    [&runtime_id],
                    |r| r.get(0),
                )
                .map_err(|_| "sandbox no encontrado".to_string())?;
            if status != "running" {
                return Err(format!("sandbox_not_running: estado actual '{status}'"));
            }
        }
        let mut args = vec!["exec".to_string(), runtime_id.clone(), "--".to_string()];
        args.extend(command);
        let (exit_code, stdout, stderr) = run_sbx("sbx", &args)?;
        Ok(SandboxExecOutput {
            runtime_id,
            exit_code,
            stdout,
            stderr,
        })
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn sandbox_stop(app: AppHandle, runtime_id: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let rid = validate_runtime_id(&runtime_id)?;
        let diag = detect_host_sandbox();
        if !diag.available {
            return Err("sandbox_backend_unavailable: Docker Sandboxes (sbx) no está disponible".into());
        }
        // H0 / HALL-061: verificar propiedad del runtime_id en SQLite antes de invocar `sbx stop`.
        {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sandbox_environments WHERE runtime_id = ?1)",
                    [&rid],
                    |r| r.get(0),
                )
                .map_err(err)?;
            if !exists {
                return Err("sandbox no encontrado".into());
            }
        }
        // Ejecutar sbx stop fuera del lock SQLite.
        let (code, _, stderr) = run_sbx("sbx", &["stop".to_string(), rid.clone()])?;
        if code != 0 {
            return Err(format!("sbx_stop_failed (exit {code}): {}", stderr.trim()));
        }
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        conn.execute(
            "UPDATE sandbox_environments SET status = 'stopped', updated_at = unixepoch() WHERE runtime_id = ?1",
            [&rid],
        )
        .map_err(err)?;
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn sandbox_remove(app: AppHandle, runtime_id: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let rid = validate_runtime_id(&runtime_id)?;
        let diag = detect_host_sandbox();
        if !diag.available {
            return Err("sandbox_backend_unavailable: Docker Sandboxes (sbx) no está disponible".into());
        }
        // H0 / HALL-061: verificar propiedad del runtime_id en SQLite antes de invocar `sbx rm`.
        {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let exists: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sandbox_environments WHERE runtime_id = ?1)",
                    [&rid],
                    |r| r.get(0),
                )
                .map_err(err)?;
            if !exists {
                return Err("sandbox no encontrado".into());
            }
        }
        let (code, _, stderr) = run_sbx("sbx", &["--no-input".to_string(), "rm".to_string(), "--force".to_string(), rid.clone()])?;
        if code != 0 {
            return Err(format!("sbx_rm_failed (exit {code}): {}", stderr.trim()));
        }
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        conn.execute(
            "UPDATE sandbox_environments SET status = 'removed', updated_at = unixepoch() WHERE runtime_id = ?1",
            [&rid],
        )
        .map_err(err)?;
        Ok(())
    })
    .await
    .map_err(err)?
}

/// Resuelve y valida el checkout real correspondiente a `workspace_id` dentro de `project`.
/// Nunca cae silenciosamente a la ruta principal del proyecto para un `workspace_id` aislado o desconocido.
pub fn resolve_workspace_checkout(conn: &Connection, project: &str, workspace_id: &str) -> CmdResult<String> {
    let ws = workspace_id.trim();
    if ws.is_empty() {
        return Err("workspaceId obligatorio para crear sandbox".into());
    }
    if ws == "main" || ws == "default" {
        if !Path::new(project).is_dir() {
            return Err("sandbox_checkout_missing: el checkout principal no existe".into());
        }
        return Ok(project.to_string());
    }
    let id_str = ws.strip_prefix("ws:").unwrap_or(ws);
    let ws_id: i64 = id_str
        .parse()
        .map_err(|_| format!("sandbox_workspace_not_found: workspaceId '{ws}' no reconocido"))?;
    let checkout: Option<String> = conn
        .query_row(
            "SELECT COALESCE(checkout, project) FROM work_sessions
             WHERE id = ?1 AND project = ?2 AND state != 'finished'",
            params![ws_id, project],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    let Some(path) = checkout else {
        return Err(format!("sandbox_workspace_not_found: no existe workspace activo '{ws}' en el proyecto"));
    };
    if !Path::new(&path).is_dir() {
        return Err(format!("sandbox_checkout_missing: el checkout del workspace '{ws}' no existe en disco"));
    }
    Ok(path)
}

#[tauri::command]
pub async fn sandbox_create(app: AppHandle, input: CreateSandboxInput) -> CmdResult<SandboxEnvironment> {
    tauri::async_runtime::spawn_blocking(move || {
        let diag = detect_host_sandbox();
        let mounts = input.mounts.unwrap_or_default();
        // 1. Reserva breve en SQLite resolviendo el checkout real del workspace; el lock se libera ANTES de lanzar `sbx`.
        let (env, checkout) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let project = workspace::project_path(&conn, &input.project)?;
            let checkout = resolve_workspace_checkout(&conn, &project, &input.workspace_id)?;
            let host_id = crate::db::host_id(&conn).map_err(err)?;
            let env = register_sandbox(&conn, &diag, &host_id, &project, &input.workspace_id, &mounts)?;
            (env, checkout)
        };
        // 2. Ejecución externa con timeout acotado sobre el checkout real del workspace SIN retener el lock SQLite.
        let args = build_create_args(&env.runtime_id, &checkout, &mounts);
        let outcome = run_sbx("sbx", &args);
        // 3. Actualización breve del estado resultante en SQLite.
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        match outcome {
            Ok((0, _, _)) => {
                conn.execute(
                    "UPDATE sandbox_environments SET status = 'running', updated_at = unixepoch() WHERE runtime_id = ?1",
                    [&env.runtime_id],
                )
                .map_err(err)?;
                Ok(SandboxEnvironment {
                    status: "running".into(),
                    ..env
                })
            }
            Ok((code, _, stderr)) => {
                let _ = conn.execute(
                    "UPDATE sandbox_environments SET status = 'failed', updated_at = unixepoch() WHERE runtime_id = ?1",
                    [&env.runtime_id],
                );
                Err(format!("sbx_create_failed (exit {code}): {}", stderr.trim()))
            }
            Err(e) => {
                let _ = conn.execute(
                    "UPDATE sandbox_environments SET status = 'failed', updated_at = unixepoch() WHERE runtime_id = ?1",
                    [&env.runtime_id],
                );
                Err(e)
            }
        }
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn sandbox_list(app: AppHandle, project: Option<String>) -> CmdResult<Vec<SandboxEnvironment>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = match project.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => Some(workspace::project_path(&conn, p)?),
        None => None,
    };
    list_sandboxes(&conn, project.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_sbx_blocks_creation_even_when_ordinary_docker_engine_is_present() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let diag = evaluate_diagnostics(None, true);
        assert!(!diag.available);
        assert!(diag.docker_engine_detected);
        assert!(diag.fallback_forbidden);
        assert_eq!(diag.reason, "sbx_missing_docker_engine_fallback_forbidden");

        let err = register_sandbox(&conn, &diag, "host-1", "/repo/a", "ws-1", &[]).unwrap_err();
        assert!(err.starts_with("sandbox_backend_unavailable:"), "{err}");
        assert!(list_sandboxes(&conn, Some("/repo/a")).unwrap().is_empty());
    }

    #[test]
    fn valid_sbx_registers_environment_and_rejects_docker_socket_ssh_and_env_secrets() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let diag = evaluate_diagnostics(Some("sbx 0.9.1".into()), true);
        assert!(diag.available);
        assert_eq!(diag.backend, Some("sbx"));

        for bad in [
            "/var/run/docker.sock",
            "//./pipe/docker_engine",
            "/Users/me/.ssh/id_ed25519",
            "/repo/a/.env",
            "/repo/a/.env.local",
            "/repo/a/certs/prod.pem",
            "/repo/a/private.key",
        ] {
            assert!(
                register_sandbox(&conn, &diag, "host-1", "/repo/a", "ws-1", &[bad.into()]).is_err(),
                "debió rechazar {bad}"
            );
        }

        let env = register_sandbox(
            &conn,
            &diag,
            "host-1",
            "/repo/a",
            "ws-1",
            &["/repo/a/src".into()],
        )
        .unwrap();
        assert_eq!(env.backend, "sbx");
        assert_eq!(env.status, "created");
        assert_eq!(list_sandboxes(&conn, Some("/repo/a")).unwrap().len(), 1);
    }

    #[test]
    fn create_args_follow_real_sbx_contract_without_workdir_or_mount_flags() {
        // Regresión SB-01: `sbx 0.55` usa `create AGENT|KIT [PATH...]`; un
        // `--workdir` (inexistente) o un `--mount` por workspace rompen la
        // creación real. Los montajes adicionales son posicionales.
        let args = build_create_args("qa-id", "/repo/a", &["/repo/a/src".into(), "/repo/a/docs:ro".into()]);
        assert_eq!(
            args,
            vec![
                "--no-input",
                "create",
                "--no-progress",
                "--name",
                "qa-id",
                "shell",
                "/repo/a",
                "/repo/a/src",
                "/repo/a/docs:ro",
            ]
        );
        assert!(!args.iter().any(|a| a == "--workdir" || a == "--mount"));
    }

    #[test]
    fn live_sbx_lifecycle_executes_real_subprocess_and_transitions_state() {
        let dir = std::env::temp_dir().join(format!("filigranas-sbx-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        #[cfg(unix)]
        let fake_sbx = {
            use std::os::unix::fs::PermissionsExt;
            let p = dir.join("fake-sbx");
            std::fs::write(&p, "#!/bin/sh\necho \"sbx:$*\"\nexit 0\n").unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p
        };
        #[cfg(windows)]
        let fake_sbx = {
            let p = dir.join("fake-sbx.cmd");
            std::fs::write(&p, "@echo off\r\necho sbx:%*\r\nexit /b 0\r\n").unwrap();
            p
        };
        let bin = fake_sbx.to_string_lossy().into_owned();
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let diag = evaluate_diagnostics(Some("sbx 0.9.1".into()), true);

        let env = create_live_sandbox(
            &conn,
            &bin,
            &diag,
            "host-1",
            "/repo/a",
            "ws-1",
            &["/repo/a/src".into()],
        )
        .unwrap();
        assert_eq!(env.status, "running");

        let out = exec_in_sandbox(&conn, &bin, &env.runtime_id, &["echo".into(), "ok".into()]).unwrap();
        assert_eq!(out.exit_code, 0);
        assert!(out.stdout.contains("exec"), "stdout={}", out.stdout);

        stop_sandbox(&conn, &bin, &env.runtime_id).unwrap();
        assert!(exec_in_sandbox(&conn, &bin, &env.runtime_id, &["echo".into()]).is_err());

        remove_sandbox(&conn, &bin, &env.runtime_id).unwrap();
        let listed = list_sandboxes(&conn, Some("/repo/a")).unwrap();
        assert_eq!(listed[0].status, "removed");

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn sbx_runner_kills_stalled_process_on_timeout() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("filigranas-sbx-to-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("slow-sbx");
        std::fs::write(&script, "#!/bin/sh\nsleep 5\n").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();

        let res = run_sbx_with_timeout(
            &script.to_string_lossy(),
            &["create".into()],
            Duration::from_millis(200),
        );
        let err = res.unwrap_err();
        assert!(err.starts_with("sbx_timeout:"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn h0_sandbox_mount_and_runtime_id_block_flags_traversal_and_symlinks() {
        for bad_mount in [
            "-v",
            "--privileged",
            "/repo/../etc/passwd",
            "/etc/hosts",
            "/Users/me/Library/Application Support/filigranas/filigranas.db",
        ] {
            assert!(validate_sandbox_mount(bad_mount).is_err(), "debe rechazar {bad_mount}");
        }
        assert!(validate_runtime_id("sbx-valid_01.test").is_ok());
        for bad_id in ["-rf", "--all", "id with space", "../other", ""] {
            assert!(validate_runtime_id(bad_id).is_err(), "debe rechazar {bad_id}");
        }
        #[cfg(unix)]
        {
            let dir = std::env::temp_dir().join(format!("filigranas-sbx-sym-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            let link = dir.join("innocent-mount");
            std::os::unix::fs::symlink("/etc", &link).unwrap();
            assert!(validate_sandbox_mount(&link.to_string_lossy()).is_err());
            // También debe bloquear un hijo inexistente bajo un symlink hacia `/etc`.
            let nested = link.join("future-child.conf");
            assert!(validate_sandbox_mount(&nested.to_string_lossy()).is_err());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}
