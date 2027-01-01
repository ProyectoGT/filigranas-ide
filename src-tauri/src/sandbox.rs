//! Adaptador Docker Sandboxes (`sbx`, SB-01..03): detección real, aislamiento y bloqueo sin fallback.
use std::path::Path;
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

const SHELL_DIGEST: &str = "sha256:bb486f6e1e1b382d1b9c9a2175fed4df5c391c0d81695528a43e9a4ed7309f94";
const SHELL_KIT: &str = "docker.io/sbx/shell@sha256:bb486f6e1e1b382d1b9c9a2175fed4df5c391c0d81695528a43e9a4ed7309f94";
const CLAUDE_DIGEST: &str = "sha256:04dfe240128ef4c44b2daf3f77934c4f6b11f466adaae5c31649a85a921a3e73";
const CLAUDE_KIT: &str = "docker.io/sbx/claude@sha256:04dfe240128ef4c44b2daf3f77934c4f6b11f466adaae5c31649a85a921a3e73";
const CLAUDE_ALLOWED_HOST: &str = "api.anthropic.com:443";
/// Hosts extra aprovisionados por el kit oficial `claude` que se bloquean para dejar solo la API de Anthropic.
const CLAUDE_DENIED_KIT_HOSTS: [&str; 7] = [
    "platform.claude.com:443",
    "downloads.claude.ai:443",
    "claude.com:443",
    "mcp-proxy.anthropic.com:443",
    "bridge.claudeusercontent.com:443",
    "deb.debian.org:80",
    "dhi.io:80",
];
const MAX_DIFF_FILES: usize = 500;
const MAX_DIFF_BYTES: usize = 8 * 1024 * 1024;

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
    )?;
    migrate_h4(conn)
}

/// Additive ownership journal: legacy rows alone never authorize a destructive operation.
pub fn migrate_h4(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sandbox_ownership (
           runtime_id TEXT PRIMARY KEY REFERENCES sandbox_environments(runtime_id),
           project TEXT NOT NULL, workspace_id TEXT NOT NULL, host_id TEXT NOT NULL,
           policy_version INTEGER NOT NULL DEFAULT 1,
           operation TEXT, uncertain INTEGER NOT NULL DEFAULT 1,
           revoked INTEGER NOT NULL DEFAULT 0,
           retired INTEGER NOT NULL DEFAULT 0,
           guest_checkout TEXT NOT NULL DEFAULT '/home/agent/workspace',
           base_sha TEXT NOT NULL DEFAULT '',
           external_id TEXT,
           task_id INTEGER, session_id INTEGER,
           checked_at INTEGER, policy_verified INTEGER NOT NULL DEFAULT 0,
           unexported INTEGER NOT NULL DEFAULT 1,
           created_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE UNIQUE INDEX IF NOT EXISTS sandbox_owned_scope
           ON sandbox_ownership(host_id, project, workspace_id) WHERE retired = 0;
         CREATE UNIQUE INDEX IF NOT EXISTS sandbox_owned_session
           ON sandbox_ownership(session_id) WHERE retired = 0 AND session_id IS NOT NULL;",
    )?;
    crate::db::add_columns(
        conn,
        "sandbox_ownership",
        &[
            ("provider", "TEXT NOT NULL DEFAULT 'shell'"),
            ("guest_base_sha", "TEXT NOT NULL DEFAULT ''"),
        ],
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
    pub operation: Option<String>,
    pub requires_reconciliation: bool,
    pub execution_verified: bool,
    pub provider: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateSandboxInput {
    pub project: String,
    pub workspace_id: String,
    pub mounts: Option<Vec<String>>,
    #[serde(default)]
    pub provider: Option<String>,
}

struct StagedRevision(std::path::PathBuf, Vec<(String, bool)>);
impl Drop for StagedRevision {
    fn drop(&mut self) {
        // Only this freshly created UUID directory is ours. Never remove the source checkout.
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn git_output(checkout: &Path, args: &[&str]) -> CmdResult<Vec<u8>> {
    let mut cmd = crate::cli::command(crate::cli::resolve("git"));
    cmd.env("GIT_NO_REPLACE_OBJECTS", "1");
    cmd.current_dir(checkout).args(["-c", "core.hooksPath=", "-c", "core.fsmonitor=false"]).args(args);
    let out = tauri::async_runtime::block_on(crate::containers::run_command(cmd, Duration::from_secs(30)))?;
    if !out.status.success() { return Err("sandbox_revision_export_failed".into()); }
    Ok(out.stdout)
}

/// Export Git blobs from one exact revision; never copy checkout metadata, ignored
/// files, symlinks, submodules, hardlinks or history. Limits apply before transferring.
fn stage_revision(checkout: &Path, sha: &str) -> CmdResult<StagedRevision> {
    if sha.len() != 40 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) { return Err("sandbox_invalid_base_sha".into()); }
    git_output(checkout, &["rev-parse", "--verify", &format!("{sha}^{{commit}}")])?;
    let listing = git_output(checkout, &["ls-tree", "-r", "-z", "--full-tree", sha])?;
    let dir = std::env::temp_dir().join(format!("filigranas-sandbox-export-{}", uuid::Uuid::new_v4()));
    #[allow(unused_mut)] // DirBuilderExt::mode needs mutable access on Unix.
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    { use std::os::unix::fs::DirBuilderExt; builder.mode(0o700); }
    builder.create(&dir).map_err(err)?;
    let mut staged = StagedRevision(dir, Vec::new());
    let mut total = 0usize;
    let mut files = 0usize;
    let mut manifest = String::new();
    for entry in listing.split(|b| *b == 0).filter(|entry| !entry.is_empty()) {
        files += 1;
        if files > 5000 { return Err("sandbox_export_file_limit".into()); }
        let separator = entry.iter().position(|byte| *byte == b'\t').ok_or("sandbox_invalid_tree")?;
        let (header, tail) = entry.split_at(separator);
        let raw_path = &tail[1..];
        let header = std::str::from_utf8(header).map_err(err)?;
        let fields: Vec<&str> = header.split_whitespace().collect();
        if fields.len() != 3 || !matches!(fields[0], "100644" | "100755") || fields[1] != "blob" {
            return Err("sandbox_export_links_or_submodules_forbidden".into());
        }
        let path = std::str::from_utf8(raw_path).map_err(err)?;
        // Check every component, not only the leaf. Refuse on Windows too (ADS/device paths).
        if path.len() > 240 || path.split('/').any(|part| part.is_empty() || matches!(part, "." | "..")
            || (part.starts_with('.') && !matches!(part, ".gitignore" | ".gitattributes" | ".editorconfig" | ".github" | ".cargo"))
            || part.contains(['\\', ':']) || part.ends_with(['.', ' '])
            || part.bytes().any(|b| b < 0x20 || b == 0x7f)) {
            return Err("sandbox_export_hidden_or_invalid_path".into());
        }
        validate_sandbox_mount(path)?;
        let bytes = git_output(checkout, &["cat-file", "blob", fields[2]])?;
        total = total.checked_add(bytes.len()).ok_or("sandbox_export_byte_limit")?;
        if total > 32 * 1024 * 1024 { return Err("sandbox_export_byte_limit".into()); }
        manifest.push_str(&format!("{:x}  {}\n", Sha256::digest(&bytes), path));
        staged.1.push((path.into(), fields[0] == "100755"));
        let target = staged.0.join(path);
        std::fs::create_dir_all(target.parent().ok_or("sandbox_export_parent_missing")?).map_err(err)?;
        std::fs::write(&target, bytes).map_err(err)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&target, std::fs::Permissions::from_mode(if fields[0] == "100755" { 0o755 } else { 0o644 })).map_err(err)?;
        }
    }
    std::fs::write(staged.0.join(".filigranas-manifest"), manifest).map_err(err)?;
    Ok(staged)
}

fn import_permissions(rid: &str, guest: &str, staged: &StagedRevision) -> CmdResult<()> {
    let (code, _, _) = run_sbx("sbx", &["--no-input".into(), "exec".into(), "--user".into(), "root".into(),
        "--".into(), rid.into(), "chown".into(), "-R".into(), "agent:agent".into(), guest.into()])?;
    if code != 0 { return Err("sandbox_import_permissions_failed".into()); }
    // sbx cp from Windows marks every file executable. Restore the Git mode explicitly.
    // Small batches stay below Windows' process command-line limit.
    for executable in [false, true] {
        let paths: Vec<String> = staged.1.iter().filter(|(_, mode)| *mode == executable)
            .map(|(path, _)| format!("{guest}/{path}")).collect();
        for batch in paths.chunks(32) {
            let mut args: Vec<String> = ["--no-input", "exec", "--user", "root", "--", rid,
                "chmod", if executable { "0755" } else { "0644" }, "--"].into_iter().map(str::to_string).collect();
            args.extend(batch.iter().cloned());
            let (code, _, _) = run_sbx("sbx", &args)?;
            if code != 0 { return Err("sandbox_import_permissions_failed".into()); }
        }
    }
    Ok(())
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

fn probe(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = crate::cli::command(crate::cli::resolve(program));
    cmd.args(args);
    if let Some(path) = crate::cli::login_path() { cmd.env("PATH", path); }
    let out = tauri::async_runtime::block_on(crate::containers::run_command(cmd, Duration::from_secs(8))).ok()?;
    if !out.status.success() { return None; }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

fn is_certified_sbx_tag(tag: &str) -> bool {
    tag.strip_prefix("v0.55.")
        .is_some_and(|patch| !patch.is_empty() && patch.bytes().all(|b| b.is_ascii_digit()))
}

fn is_certified_sbx_version(version: &str) -> bool {
    version.split_whitespace().nth(2).is_some_and(is_certified_sbx_tag)
}

pub fn detect_host_sandbox() -> SandboxDiagnostics {
    let version = probe("sbx", &["version"]);
    let docker = probe("docker", &["version", "--format", "{{.Server.Version}}"] ).is_some();
    let mut diag = evaluate_diagnostics(version, docker);
    if !diag.available { return diag; }
    if !diag.version.as_deref().is_some_and(is_certified_sbx_version) {
        diag.available = false;
        diag.reason = "sbx_version_not_certified".into();
        return diag;
    }
    // Check actual flag support, not a guessed version range or generic help's exit code.
    let help = probe("sbx", &["create", "--help"]).unwrap_or_default();
    let compatible = ["--cpus", "--memory", "--skills", "--static-mcp", "--deny-network"]
        .iter().all(|flag| help.contains(flag));
    let daemon = probe("sbx", &["--no-input", "daemon", "status", "--json"])
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .is_some_and(|value| value["status"].as_str() == Some("running"));
    if !daemon {
        diag.available = false;
        diag.reason = "sbx_daemon_stopped_or_unavailable".into();
        return diag;
    }
    let catalog = probe("sbx", &["--no-input", "ls", "--json"])
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok()).is_some();
    if !compatible || !daemon || !catalog {
        diag.available = false;
        diag.reason = if !compatible { "sbx_isolation_flags_unavailable" }
            else { "sbx_daemon_or_catalog_unavailable" }.into();
    }
    diag
}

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

fn normalize_provider(raw: Option<&str>) -> CmdResult<&'static str> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None | Some("shell") => Ok("shell"),
        Some("claude") => Ok("claude"),
        Some(other) => Err(format!("sandbox_provider_unsupported: proveedor '{other}' no certificado dentro de sbx")),
    }
}

/// Registra un entorno de sandbox únicamente si el backend `sbx` está disponible y verificado (SB-01).
#[cfg(test)]
pub fn register_sandbox(
    conn: &Connection,
    diag: &SandboxDiagnostics,
    host_id: &str,
    project: &str,
    workspace_id: &str,
    mounts: &[String],
) -> CmdResult<SandboxEnvironment> {
    register_sandbox_for_provider(conn, diag, host_id, project, workspace_id, mounts, "shell")
}

pub fn register_sandbox_for_provider(
    conn: &Connection,
    diag: &SandboxDiagnostics,
    host_id: &str,
    project: &str,
    workspace_id: &str,
    mounts: &[String],
    provider: &str,
) -> CmdResult<SandboxEnvironment> {
    let provider = normalize_provider(Some(provider))?;
    if crate::automation::is_global_paused(conn)? { return Err("automation_global_paused".into()); }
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
    if !mounts.is_empty() {
        return Err("sandbox_mounts_disabled: se requiere transferencia saneada, sin montajes del host".into());
    }
    let runtime_id = format!("filigranas-{}", uuid::Uuid::new_v4());
    let tx = conn.unchecked_transaction().map_err(err)?;
    let count: i64 = tx.query_row("SELECT COUNT(*) FROM sandbox_ownership WHERE host_id=?1 AND retired=0", [host_id], |r| r.get(0)).map_err(err)?;
    if count >= 2 { return Err("sandbox_capacity: limite de 2 entornos por host; conservar o retirar explicitamente".into()); }
    tx.execute(
        "INSERT INTO sandbox_environments(runtime_id, host_id, project, workspace_id, backend, status)
         VALUES(?1, ?2, ?3, ?4, 'sbx', 'created')",
        params![runtime_id, host_id, project, ws],
    )
    .map_err(err)?;
    tx.execute("INSERT INTO sandbox_ownership(runtime_id, host_id, project, workspace_id, operation, provider)
        VALUES(?1, ?2, ?3, ?4, 'create', ?5)", params![runtime_id, host_id, project, ws, provider]).map_err(err)?;
    tx.commit().map_err(err)?;
    conn.query_row(
        "SELECT runtime_id, host_id, project, workspace_id, backend, status, created_at, updated_at,
         (SELECT operation FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),
         COALESCE((SELECT uncertain FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),1),
         COALESCE((SELECT policy_verified FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),0),
         COALESCE((SELECT provider FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),'shell')
         FROM sandbox_environments e WHERE runtime_id = ?1",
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
                operation: r.get(8)?,
                requires_reconciliation: r.get(9)?,
                execution_verified: r.get(10)?,
                provider: r.get(11)?,
            })
        },
    )
    .map_err(err)
}

pub fn list_sandboxes(conn: &Connection, project: Option<&str>) -> CmdResult<Vec<SandboxEnvironment>> {
    let mut stmt = conn
        .prepare(
            "SELECT runtime_id, host_id, project, workspace_id, backend, status, created_at, updated_at,
             (SELECT operation FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),
             COALESCE((SELECT uncertain FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),1),
             COALESCE((SELECT policy_verified FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),0),
             COALESCE((SELECT provider FROM sandbox_ownership o WHERE o.runtime_id=e.runtime_id),'shell')
             FROM sandbox_environments e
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
                operation: r.get(8)?,
                requires_reconciliation: r.get(9)?,
                execution_verified: r.get(10)?,
                provider: r.get(11)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedSandboxRuntime {
    pub runtime_id: String,
    pub workspace_id: String,
    pub guest_checkout: String,
    pub base_sha: String,
    pub guest_base_sha: String,
    pub external_id: String,
    pub provider: String,
}

/// Bind only an existing task/session relationship, in the same project and workspace.
pub fn bind_runtime(conn: &Connection, runtime_id: &str, project: &str, task_id: i64, session_id: i64) -> CmdResult<()> {
    let rid = validate_runtime_id(runtime_id)?;
    let host = crate::db::host_id(conn).map_err(err)?;
    let linked: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM tasks t
        JOIN task_sessions ts ON ts.task_id=t.id JOIN sessions s ON s.id=ts.session_id
        JOIN work_agents wa ON wa.session_id=s.id JOIN work_sessions w ON w.id=wa.work_id
        JOIN sandbox_ownership o ON o.project=t.project AND o.workspace_id=('ws:' || w.id)
        WHERE t.id=?1 AND s.id=?2 AND t.project=?3 AND s.project=t.project AND w.project=t.project
        AND w.state!='finished' AND o.runtime_id=?4 AND o.host_id=?5 AND o.retired=0
        AND o.uncertain=0 AND o.operation IS NULL AND o.revoked=0
        AND NOT EXISTS(SELECT 1 FROM task_runs r WHERE r.session_id=s.id AND r.ended_ms IS NULL
            AND r.outcome NOT IN ('queued','paused')))",
        params![task_id, session_id, project, rid, host], |r| r.get(0)).map_err(err)?;
    if !linked { return Err("sandbox_binding_scope_mismatch".into()); }
    let changed = conn.execute("UPDATE sandbox_ownership SET task_id=?1, session_id=?2
        WHERE runtime_id=?3 AND (task_id IS NULL OR (task_id=?1 AND session_id=?2))",
        params![task_id, session_id, rid]).map_err(err)?;
    if changed != 1 { return Err("sandbox_already_bound".into()); }
    Ok(())
}

/// DB-only admission evidence. A caller must probe again outside the DB lock.
pub fn verified_runtime(conn: &Connection, project: &str, task_id: i64, session_id: i64) -> CmdResult<VerifiedSandboxRuntime> {
    if crate::automation::is_global_paused(conn)? { return Err("automation_global_paused".into()); }
    let host = crate::db::host_id(conn).map_err(err)?;
    conn.query_row("SELECT o.runtime_id, o.workspace_id, o.guest_checkout, o.base_sha, o.guest_base_sha, o.external_id, o.provider
        FROM sandbox_ownership o JOIN sandbox_environments e USING(runtime_id)
        JOIN tasks t ON t.id=o.task_id JOIN task_sessions ts ON ts.task_id=t.id AND ts.session_id=o.session_id
        JOIN sessions s ON s.id=o.session_id
        JOIN work_agents wa ON wa.session_id=s.id JOIN work_sessions w ON w.id=wa.work_id
        WHERE o.project=?1 AND t.project=?1 AND s.project=?1 AND e.project=?1
        AND o.task_id=?2 AND o.session_id=?3 AND o.host_id=?4 AND e.host_id=?4
        AND w.project=?1 AND w.state!='finished' AND o.workspace_id=('ws:' || w.id)
        AND o.policy_version=1 AND o.policy_verified=1 AND o.uncertain=0 AND o.operation IS NULL
        AND o.revoked=0
        AND o.retired=0 AND e.status IN ('created','running','stopped') AND e.backend='sbx'
        AND length(o.base_sha)=40 AND o.checked_at BETWEEN unixepoch()-30 AND unixepoch()",
        params![project, task_id, session_id, host], |r| Ok(VerifiedSandboxRuntime {
            runtime_id: r.get(0)?, workspace_id: r.get(1)?, guest_checkout: r.get(2)?, base_sha: r.get(3)?,
            guest_base_sha: r.get(4)?, external_id: r.get(5)?, provider: r.get(6)?,
        })).optional().map_err(err)?.ok_or_else(|| "sandbox_runtime_unverified: verificar politica, revision, vinculo y estado vivo".into())
}

/// Contrato H4.7 ↔ H4.1: exige un runtime `sbx` de proveedor `claude`, vinculado al encargo y fresco (<=30 s).
pub fn verified_runtime_for_encargo(conn: &Connection, encargo_id: i64) -> CmdResult<VerifiedSandboxRuntime> {
    if crate::automation::is_global_paused(conn)? { return Err("automation_global_paused".into()); }
    let host = crate::db::host_id(conn).map_err(err)?;
    let row: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT e.project, e.task_id, o.session_id
             FROM engineering_envelopes e
             JOIN sandbox_ownership o ON o.project = e.project AND o.task_id = e.task_id
             WHERE e.id = ?1 AND e.isolation_mode = 'sandbox'
               AND o.host_id = ?2 AND o.retired = 0 AND o.revoked = 0
               AND o.session_id IS NOT NULL AND o.provider = 'claude'
             ORDER BY o.checked_at DESC LIMIT 1",
            params![encargo_id, host],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?;
    let Some((project, task_id, session_id)) = row else {
        return Err("sandbox_requerido: el encargo no tiene un runtime `sbx` (claude) vinculado y verificado".into());
    };
    let rt = verified_runtime(conn, &project, task_id, session_id)?;
    if rt.provider != "claude" {
        return Err("sandbox_provider_unsupported: solo se admite proveedor claude dentro de sbx".into());
    }
    Ok(rt)
}

/// Indica si el último Encargo de la tarea exige aislamiento `sandbox`.
pub fn task_requires_sandbox(conn: &Connection, task_id: i64) -> CmdResult<bool> {
    let isolation: Option<String> = conn
        .query_row(
            "SELECT isolation_mode FROM engineering_envelopes WHERE task_id = ?1 ORDER BY id DESC LIMIT 1",
            [task_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    Ok(isolation.as_deref() == Some("sandbox"))
}

/// No Connection: never hold SQLite during an external capability check.
pub fn probe_runtime(runtime: &VerifiedSandboxRuntime) -> CmdResult<()> {
    validate_runtime_id(&runtime.runtime_id)?;
    let provider = normalize_provider(Some(&runtime.provider))?;
    let diag = detect_host_sandbox();
    if !diag.available { return Err(format!("sandbox_backend_unavailable: {}", diag.reason)); }
    let inspected = sbx_json(&["inspect", &runtime.runtime_id, "--json"])?;
    let external = validate_inspection_for_provider(&runtime.runtime_id, &inspected, provider)?;
    if external != runtime.external_id { return Err("sandbox_identity_changed".into()); }
    let policy = sbx_json(&["policy", "ls", &runtime.runtime_id, "--json"])?;
    validate_network_policy_for_provider(&runtime.runtime_id, &policy, provider)?;
    let ports = sbx_json(&["port", "ls", &runtime.runtime_id, "--json"])?;
    if !ports.as_array().is_some_and(Vec::is_empty) { return Err("sandbox_published_ports_forbidden".into()); }
    let secrets = sbx_json(&["secret", "ls", "--json"])?;
    validate_secrets_for_provider(&runtime.runtime_id, &secrets, provider)?;
    Ok(())
}

fn sbx_json(args: &[&str]) -> CmdResult<serde_json::Value> {
    let args: Vec<String> = std::iter::once("--no-input").chain(args.iter().copied()).map(str::to_string).collect();
    let (code, raw, _) = run_sbx("sbx", &args)?;
    if code != 0 { return Err("sandbox_live_probe_failed".into()); }
    serde_json::from_str(&raw).map_err(|_| "sandbox_unknown_json_schema".into())
}

#[cfg(test)]
fn validate_inspection(name: &str, value: &serde_json::Value) -> CmdResult<String> {
    validate_inspection_for_provider(name, value, "shell")
}

/// Schema observed on the real signed sbx v0.55.0 Windows runtime. Unknown versions
/// or missing isolation fields fail closed instead of silently adopting new defaults.
fn validate_inspection_for_provider(name: &str, value: &serde_json::Value, provider: &str) -> CmdResult<String> {
    let (expected_agent, expected_digest, expected_kit) = match provider {
        "shell" => ("shell", SHELL_DIGEST, SHELL_KIT),
        "claude" => ("claude", CLAUDE_DIGEST, CLAUDE_KIT),
        _ => return Err("sandbox_provider_unsupported".into()),
    };
    let empty = |key| value[key].as_array().is_some_and(Vec::is_empty);
    if value["name"].as_str() != Some(name)
        || !value["created_version"].as_str().is_some_and(is_certified_sbx_tag)
        || !value["daemon_version"].as_str().is_some_and(is_certified_sbx_tag)
        || value["agent"].as_str() != Some(expected_agent) || value["image_digest"].as_str() != Some(expected_digest)
        || value["kits"].as_array().is_none_or(|kits| kits.len()!=1 || kits[0].as_str()!=Some(expected_kit))
        || value["cpus"].as_u64() != Some(2) || value["memory"].as_str() != Some("2g")
        || value["network"].as_str() != Some(name) || value["mcp_mode"].as_str() != Some("static")
        || !["mcp_servers", "runtime_mounts", "host_mounts"].iter().all(|key| empty(*key))
        || !matches!(value["state"].as_str(), Some("running" | "stopped")) {
        return Err("sandbox_isolation_policy_mismatch".into());
    }
    let id = value["id"].as_str().ok_or("sandbox_external_id_missing")?;
    uuid::Uuid::parse_str(id).map_err(|_| "sandbox_external_id_invalid".to_string())?;
    Ok(id.into())
}

#[cfg(test)]
fn validate_network_policy(name: &str, value: &serde_json::Value) -> CmdResult<()> {
    validate_network_policy_for_provider(name, value, "shell")
}

fn validate_network_policy_for_provider(name: &str, value: &serde_json::Value, provider: &str) -> CmdResult<()> {
    let rules = value["rules"].as_array().ok_or("sandbox_network_schema_unknown")?;
    let scope_name = format!("sandbox:{name}");
    if provider == "shell" {
        let denied = rules.iter().any(|rule| rule["scope"].as_str() == Some(scope_name.as_str())
            && rule["sandbox_id"].as_str() == Some(name) && rule["resource_type"].as_str() == Some("network")
            && rule["decision"].as_str() == Some("deny") && rule["status"].as_str() == Some("active")
            && rule["resources"].as_array().is_some_and(|resources| resources.iter().any(|resource| resource == "**"))
            && rule["actions"].as_array().is_some_and(|actions| ["net:connect:tcp", "net:connect:udp"].iter()
                    .all(|action| actions.iter().any(|value| value.as_str() == Some(*action)))));
        if !denied { return Err("sandbox_network_not_deny_all".into()); }
        return Ok(());
    }
    if provider != "claude" {
        return Err("sandbox_provider_unsupported".into());
    }
    // Para `claude`: politica global deny-all sin allow globales, todos los hosts extra del kit denegados
    // en el ambito del sandbox, y ningun allow fuera de `api.anthropic.com:443` (solo TCP).
    let global_deny = rules.iter().any(|rule| {
        rule["scope"].as_str() == Some("global")
            && rule["resource_type"].as_str() == Some("network")
            && rule["decision"].as_str() == Some("deny")
            && rule["status"].as_str() == Some("active")
            && rule["resources"].as_array().is_some_and(|r| r.iter().any(|v| v == "**"))
            && rule["actions"].as_array().is_some_and(|a| {
                ["net:connect:tcp", "net:connect:udp"].iter().all(|act| a.iter().any(|v| v.as_str() == Some(*act)))
            })
    });
    if !global_deny {
        return Err("sandbox_network_global_not_deny_all".into());
    }
    let has_global_allow = rules.iter().any(|rule| {
        rule["scope"].as_str() == Some("global")
            && rule["resource_type"].as_str() == Some("network")
            && rule["decision"].as_str() == Some("allow")
            && rule["status"].as_str() == Some("active")
    });
    if has_global_allow {
        return Err("sandbox_network_global_allow_forbidden".into());
    }
    for extra_host in CLAUDE_DENIED_KIT_HOSTS {
        let host_denied = rules.iter().any(|rule| {
            rule["scope"].as_str() == Some(scope_name.as_str())
                && rule["sandbox_id"].as_str() == Some(name)
                && rule["resource_type"].as_str() == Some("network")
                && rule["decision"].as_str() == Some("deny")
                && rule["status"].as_str() == Some("active")
                && rule["resources"].as_array().is_some_and(|r| r.iter().any(|v| v.as_str() == Some(extra_host)))
                && rule["actions"].as_array().is_some_and(|a| a.iter().any(|v| v.as_str() == Some("net:connect:tcp")))
        });
        if !host_denied {
            return Err(format!("sandbox_network_kit_host_not_denied: {extra_host}"));
        }
    }
    let mut anthropic_allowed = false;
    for rule in rules {
        if rule["resource_type"].as_str() != Some("network")
            || rule["decision"].as_str() != Some("allow")
            || rule["status"].as_str() != Some("active")
        {
            continue;
        }
        if rule["scope"].as_str() != Some(scope_name.as_str()) || rule["sandbox_id"].as_str() != Some(name) {
            return Err("sandbox_network_unexpected_allow_scope".into());
        }
        let actions = rule["actions"].as_array().ok_or("sandbox_network_schema_unknown")?;
        if actions.iter().any(|a| a.as_str() != Some("net:connect:tcp")) {
            return Err("sandbox_network_udp_allow_forbidden".into());
        }
        let resources = rule["resources"].as_array().ok_or("sandbox_network_schema_unknown")?;
        let is_kit_rule = rule["name"].as_str() == Some(&format!("kit:{name}"))
            && rule["editable"].as_bool() == Some(false);
        for res in resources {
            let Some(host) = res.as_str() else { return Err("sandbox_network_schema_unknown".into()); };
            if host == CLAUDE_ALLOWED_HOST {
                anthropic_allowed = true;
            } else if !(is_kit_rule && CLAUDE_DENIED_KIT_HOSTS.contains(&host)) {
                return Err(format!("sandbox_network_host_not_allowed: {host}"));
            }
        }
    }
    if !anthropic_allowed {
        return Err("sandbox_network_provider_host_missing".into());
    }
    Ok(())
}

fn validate_secrets_for_provider(name: &str, secrets: &serde_json::Value, provider: &str) -> CmdResult<()> {
    if secrets["env_only_count"].as_u64() != Some(0)
        || !secrets["custom_secrets"].as_array().is_some_and(Vec::is_empty)
        || !secrets["shadowed_services"].as_array().is_some_and(Vec::is_empty)
    {
        return Err("sandbox_automatic_credentials_forbidden".into());
    }
    let list = secrets["secrets"].as_array().ok_or("sandbox_secrets_schema_unknown")?;
    if provider == "shell" {
        if !list.is_empty() {
            return Err("sandbox_automatic_credentials_forbidden".into());
        }
        return Ok(());
    }
    if provider != "claude" {
        return Err("sandbox_provider_unsupported".into());
    }
    // Solo se admiten secretos proxy del servicio `anthropic` (nunca github, openai u otros),
    // y si estan acotados por sandbox deben pertenecer a este runtime o al ambito global del proxy.
    for entry in list {
        let service = entry["service"].as_str().or_else(|| entry["name"].as_str()).unwrap_or("");
        if service != "anthropic" {
            return Err(format!("sandbox_unexpected_secret_service: {service}"));
        }
        if let Some(sbx) = entry["sandbox"].as_str().filter(|s| !s.is_empty()) {
            if sbx != name {
                continue;
            }
        }
    }
    Ok(())
}

fn owned(conn: &Connection, runtime_id: &str) -> CmdResult<()> {
    validate_runtime_id(runtime_id)?;
    let host = crate::db::host_id(conn).map_err(err)?;
    let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sandbox_ownership o
        JOIN sandbox_environments e USING(runtime_id) WHERE o.runtime_id=?1
        AND o.host_id=?2 AND e.host_id=?2 AND o.retired=0 AND e.backend='sbx')",
        params![runtime_id, host], |r| r.get(0)).map_err(err)?;
    if !exists { return Err("sandbox_not_owned: recurso no registrado por este host".into()); }
    Ok(())
}

fn owned_external_id(conn: &Connection, rid: &str) -> CmdResult<String> {
    owned(conn, rid)?;
    conn.query_row("SELECT external_id FROM sandbox_ownership WHERE runtime_id=?1", [rid], |row| row.get::<_, Option<String>>(0))
        .map_err(err)?.ok_or_else(|| "sandbox_external_identity_unconfirmed".into())
}

fn verify_external_identity(rid: &str, external_id: &str) -> CmdResult<()> {
    let value = sbx_json(&["inspect", rid, "--json"])?;
    if value["name"].as_str() != Some(rid) || value["id"].as_str() != Some(external_id) {
        return Err("sandbox_identity_changed: no se modifica el recurso ajeno".into());
    }
    Ok(())
}

fn claim_operation(conn: &Connection, runtime_id: &str, operation: &str) -> CmdResult<()> {
    owned(conn, runtime_id)?;
    if crate::automation::is_global_paused(conn)? { return Err("automation_global_paused".into()); }
    let changed = conn.execute("UPDATE sandbox_ownership SET operation=?2, uncertain=1, checked_at=NULL
        WHERE runtime_id=?1 AND operation IS NULL AND uncertain=0 AND (revoked=0 OR ?2='remove')", params![runtime_id, operation]).map_err(err)?;
    if changed != 1 { return Err("sandbox_reconciliation_required: operacion pendiente o incierta".into()); }
    Ok(())
}

fn settle_operation(conn: &Connection, runtime_id: &str, status: &str, retired: bool) -> CmdResult<()> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    tx.execute("UPDATE sandbox_environments SET status=?2, updated_at=unixepoch() WHERE runtime_id=?1", params![runtime_id, status]).map_err(err)?;
    tx.execute("UPDATE sandbox_ownership SET operation=NULL, uncertain=0, retired=?2,
        checked_at=NULL, policy_verified=0 WHERE runtime_id=?1", params![runtime_id, retired]).map_err(err)?;
    tx.commit().map_err(err)
}

/// Reconciliation is observational: a failed catalog never authorizes delete/recreate.
/// Only an absent name in a successful complete catalog confirms removal.
fn reconcile_absence(conn: &Connection, runtime_id: &str, names: &str) -> CmdResult<bool> {
    owned(conn, runtime_id)?;
    for name in names.lines().filter(|name| !name.is_empty()) {
        validate_runtime_id(name).map_err(|_| "sandbox_catalog_schema_unknown".to_string())?;
        if name != name.trim() { return Err("sandbox_catalog_schema_unknown".into()); }
    }
    if names.lines().any(|name| name.trim() == runtime_id) { return Ok(false); }
    settle_operation(conn, runtime_id, "removed", true)?;
    Ok(true)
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

/// Shared asynchronous runner applies timeout, output cap and process tree cleanup.
fn run_sbx_with_timeout(sbx_bin: &str, args: &[String], timeout: Duration) -> CmdResult<(i32, String, String)> {
    let mut cmd = crate::cli::command(crate::cli::resolve(sbx_bin));
    cmd.args(args);
    if let Some(path) = crate::cli::login_path() { cmd.env("PATH", path); }
    for key in ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH",
        "SSH_AUTH_SOCK", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GH_TOKEN", "GITHUB_TOKEN"] {
        cmd.env_remove(key);
    }
    let out = tauri::async_runtime::block_on(crate::containers::run_command(cmd, timeout))
        .map_err(|error| if error.starts_with("process_timeout:") { format!("sbx_timeout: {error}") } else { error })?;
    Ok((out.status.code().unwrap_or(-1), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned()))
}

fn run_sbx(sbx_bin: &str, args: &[String]) -> CmdResult<(i32, String, String)> {
    run_sbx_with_timeout(sbx_bin, args, DEFAULT_SBX_TIMEOUT)
}

/// Official CLI contract: create is mountless unless paths are explicitly passed.
/// Host exports require a separate sanitized transfer; readonly is not confidentiality.
#[cfg(test)]
fn build_create_args(runtime_id: &str, project: &str, mounts: &[String]) -> Vec<String> {
    build_create_args_for_provider(runtime_id, project, mounts, "shell")
}

fn build_create_args_for_provider(runtime_id: &str, _project: &str, _mounts: &[String], provider: &str) -> Vec<String> {
    let mut args: Vec<String> = [
        "--no-input", "create", "--no-progress", "--name", runtime_id,
        "--cpus", "2", "--memory", "2g", "--skills", "off", "--static-mcp", "none",
    ]
    .into_iter()
    .map(str::to_string)
    .collect();
    if provider == "claude" {
        for host in CLAUDE_DENIED_KIT_HOSTS {
            args.push("--deny-network".into());
            args.push(host.into());
        }
        args.push(CLAUDE_KIT.into());
    } else {
        args.push("--deny-network".into());
        args.push("**".into());
        args.push(SHELL_KIT.into());
    }
    args
}

/// Construye el comando `sbx exec -i` para ejecutar Claude Code dentro de la microVM vinculada.
/// Nunca hereda credenciales del host; usa exclusivamente el proxy de secretos de `sbx`.
pub fn claude_exec_command(runtime: &VerifiedSandboxRuntime, claude_args: &[String]) -> CmdResult<std::process::Command> {
    if runtime.provider != "claude" {
        return Err("sandbox_provider_unsupported: el runtime no corresponde al kit claude".into());
    }
    validate_runtime_id(&runtime.runtime_id)?;
    let guest = runtime.guest_checkout.trim();
    if !guest.starts_with("/home/agent/") || guest.contains("..") || guest.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err("sandbox_guest_checkout_invalid".into());
    }
    let mut cmd = crate::cli::command(crate::cli::resolve("sbx"));
    cmd.args(["--no-input", "exec", "-i", "--workdir", guest, "--", &runtime.runtime_id, "claude"]);
    cmd.args(claude_args);
    if let Some(path) = crate::cli::login_path() {
        cmd.env("PATH", path);
    }
    for key in [
        "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH",
        "SSH_AUTH_SOCK", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GH_TOKEN", "GITHUB_TOKEN",
        "CLAUDE_CONFIG_DIR",
    ] {
        cmd.env_remove(key);
    }
    Ok(cmd)
}

/// Termina el agente dentro de la microVM y detiene la microVM propia tras verificar su UUID externo.
/// Garantiza que cerrar o cancelar una sesión nunca deje un proceso consumiendo red o cuota en la VM.
pub fn terminate_sandbox_agent(runtime_id: &str, external_id: &str) -> CmdResult<()> {
    let rid = validate_runtime_id(runtime_id)?;
    uuid::Uuid::parse_str(external_id).map_err(|_| "sandbox_external_id_invalid".to_string())?;
    verify_external_identity(&rid, external_id)?;
    let _ = run_sbx_with_timeout(
        "sbx",
        &[
            "--no-input".into(), "exec".into(), "--".into(), rid.clone(),
            "sh".into(), "-c".into(),
            "pkill -TERM -x claude 2>/dev/null || true; sleep 0.2; pkill -KILL -x claude 2>/dev/null || true".into(),
        ],
        Duration::from_secs(10),
    );
    let (code, _, _) = run_sbx_with_timeout(
        "sbx",
        &["--no-input".into(), "stop".into(), rid],
        Duration::from_secs(30),
    )?;
    if code != 0 {
        return Err("sbx_stop_failed: reconciliacion requerida".into());
    }
    Ok(())
}

fn execution_binding(conn: &Connection, runtime_id: &str) -> CmdResult<VerifiedSandboxRuntime> {
    owned(conn, runtime_id)?;
    let (project, task, session): (String, Option<i64>, Option<i64>) = conn.query_row(
        "SELECT project, task_id, session_id FROM sandbox_ownership WHERE runtime_id=?1", [runtime_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(err)?;
    verified_runtime(conn, &project, task.ok_or("sandbox_task_required")?, session.ok_or("sandbox_session_required")?)
}

#[tauri::command]
pub async fn sandbox_exec(app: AppHandle, runtime_id: String, command: Vec<String>) -> CmdResult<SandboxExecOutput> {
    tauri::async_runtime::spawn_blocking(move || {
        let rid = validate_runtime_id(&runtime_id)?;
        if command.is_empty() || command[0].starts_with('-') { return Err("sandbox_command_invalid".into()); }
        let runtime = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            execution_binding(&conn, &rid)?
        };
        probe_runtime(&runtime)?;
        {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            execution_binding(&conn, &rid)?;
            claim_operation(&conn, &rid, "exec")?;
        }
        let mut args = vec!["--no-input".into(), "exec".into(), "--workdir".into(), runtime.guest_checkout, "--".into(), rid.clone()];
        args.extend(command);
        let (exit_code, stdout, stderr) = run_sbx("sbx", &args)?;
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        // Confirmed exit settles this invocation; refresh policy before another run.
        conn.execute("UPDATE sandbox_ownership SET operation=NULL, uncertain=0, policy_verified=0 WHERE runtime_id=?1", [&rid]).map_err(err)?;
        Ok(SandboxExecOutput { runtime_id: rid, exit_code, stdout, stderr })
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn sandbox_stop(app: AppHandle, runtime_id: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let rid = validate_runtime_id(&runtime_id)?;
        let external_id = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            begin_stop(&conn, &rid)?;
            owned_external_id(&conn, &rid)?
        };
        verify_external_identity(&rid, &external_id)?;
        let (code, _, _) = run_sbx("sbx", &["--no-input".into(), "stop".into(), rid.clone()])?;
        if code != 0 { return Err("sbx_stop_failed: reconciliacion requerida".into()); }
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        settle_operation(&conn, &rid, "stopped", false)
    }).await.map_err(err)?
}

fn begin_stop(conn: &Connection, rid: &str) -> CmdResult<()> {
    owned(conn, rid)?;
    // Explicit stop is also the safe response to an exec timeout or a kill-switch.
    // It never deletes data, nor replays an uncertain workload mutation.
    let changed = conn.execute("UPDATE sandbox_ownership SET operation='stop', uncertain=1,
        policy_verified=0, checked_at=NULL WHERE runtime_id=?1 AND (operation IS NULL OR operation IN ('exec','create'))", [rid]).map_err(err)?;
    if changed != 1 { return Err("sandbox_reconciliation_required".into()); }
    Ok(())
}

fn authorize_removal(conn: &Connection, rid: &str, discard_unexported: bool) -> CmdResult<()> {
    owned(conn, rid)?;
    if !discard_unexported {
        return Err("sandbox_preserve_data: confirmar perdida de cambios, historial y volumenes internos antes de eliminar".into());
    }
    claim_operation(conn, rid, "remove")
}

#[tauri::command]
pub async fn sandbox_remove(app: AppHandle, runtime_id: String, discard_unexported: Option<bool>) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let rid = validate_runtime_id(&runtime_id)?;
        let (external_id, provider) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            authorize_removal(&conn, &rid, discard_unexported.unwrap_or(false))?;
            let provider: String = conn.query_row("SELECT provider FROM sandbox_ownership WHERE runtime_id=?1", [&rid], |r| r.get(0)).map_err(err)?;
            (owned_external_id(&conn, &rid)?, provider)
        };
        verify_external_identity(&rid, &external_id)?;
        if provider == "claude" {
            let _ = run_sbx("sbx", &["--no-input".into(), "secret".into(), "rm".into(), "anthropic".into(), "--sandbox".into(), rid.clone()]);
        }
        let (code, _, _) = run_sbx("sbx", &["--no-input".into(), "rm".into(), "--force".into(), rid.clone()])?;
        if code != 0 { return Err("sbx_rm_failed: reconciliacion requerida".into()); }
        // rm may return success while deletion is still in progress. Never infer absence.
        let (code, names, _) = run_sbx("sbx", &["--no-input".into(), "ls".into(), "--quiet".into()])?;
        if code != 0 { return Err("sandbox_reconciliation_required".into()); }
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        if !reconcile_absence(&conn, &rid, &names)? { return Err("sandbox_removal_pending".into()); }
        Ok(())
    }).await.map_err(err)?
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxReconciliation {
    pub runtime_id: String,
    pub present: bool,
    pub execution_blocked: bool,
    pub reason: String,
}

#[tauri::command]
pub async fn sandbox_bind(app: AppHandle, runtime_id: String, project: String, task_id: i64, session_id: i64) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let (project, candidate) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            owned(&conn, &runtime_id)?;
            let project = workspace::project_path(&conn, &project)?;
            let candidate = conn.query_row("SELECT runtime_id, workspace_id, guest_checkout, base_sha, guest_base_sha, external_id, provider FROM sandbox_ownership
                WHERE runtime_id=?1 AND project=?2 AND retired=0 AND uncertain=0 AND operation IS NULL AND revoked=0",
                params![runtime_id, project], |r| Ok(VerifiedSandboxRuntime {
                    runtime_id: r.get(0)?, workspace_id: r.get(1)?, guest_checkout: r.get(2)?, base_sha: r.get(3)?,
                    guest_base_sha: r.get(4)?, external_id: r.get(5)?, provider: r.get(6)?,
                })).map_err(err)?;
            (project, candidate)
        };
        probe_runtime(&candidate)?;
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        if crate::automation::is_global_paused(&conn)? { return Err("automation_global_paused".into()); }
        bind_runtime(&conn, &runtime_id, &project, task_id, session_id)?;
        conn.execute("UPDATE sandbox_ownership SET checked_at=unixepoch(), policy_verified=1
            WHERE runtime_id=?1 AND uncertain=0 AND operation IS NULL AND retired=0", [&runtime_id]).map_err(err)?;
        Ok(())
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn sandbox_reconcile(app: AppHandle, runtime_id: String) -> CmdResult<SandboxReconciliation> {
    tauri::async_runtime::spawn_blocking(move || {
        let rid = validate_runtime_id(&runtime_id)?;
        {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            owned(&conn, &rid)?;
        }
        let (code, names, _) = run_sbx("sbx", &["--no-input".into(), "ls".into(), "--quiet".into()])?;
        if code != 0 { return Err("sandbox_catalog_unavailable: estado conservado".into()); }
        let candidate = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            if reconcile_absence(&conn, &rid, &names)? {
                return Ok(SandboxReconciliation { runtime_id:rid, present:false, execution_blocked:true, reason:"sandbox_removed".into() });
            }
            conn.query_row("SELECT runtime_id, workspace_id, guest_checkout, base_sha, guest_base_sha, external_id, provider
                FROM sandbox_ownership WHERE runtime_id=?1 AND retired=0 AND revoked=0
                AND uncertain=0 AND operation IS NULL AND length(base_sha)=40", [&rid], |r| Ok(VerifiedSandboxRuntime {
                    runtime_id:r.get(0)?,workspace_id:r.get(1)?,guest_checkout:r.get(2)?,base_sha:r.get(3)?,
                    guest_base_sha:r.get(4)?,external_id:r.get(5)?,provider:r.get(6)?,
                })).optional().map_err(err)?
        };
        let verified = candidate.as_ref().is_some_and(|candidate| probe_runtime(candidate).is_ok());
        if verified {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            conn.execute("UPDATE sandbox_ownership SET policy_verified=1, checked_at=unixepoch()
                WHERE runtime_id=?1 AND operation IS NULL AND uncertain=0 AND retired=0 AND revoked=0", [&rid]).map_err(err)?;
        }
        Ok(SandboxReconciliation { runtime_id:rid, present:true, execution_blocked:!verified,
            reason:if verified { "sandbox_verified" } else { "sandbox_reconciliation_or_policy_required" }.into() })
    }).await.map_err(err)?
}

/// Resolve the exact active workspace; never silently use the main checkout.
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
        let provider = normalize_provider(input.provider.as_deref())?;
        let diag = detect_host_sandbox();
        let mounts = input.mounts.unwrap_or_default();
        // 1. Reserva breve en SQLite resolviendo el checkout real del workspace; el lock se libera ANTES de lanzar `sbx`.
        let (env, checkout, base_sha) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let project = workspace::project_path(&conn, &input.project)?;
            let checkout = resolve_workspace_checkout(&conn, &project, &input.workspace_id)?;
            let ws_id: i64 = input.workspace_id.trim().strip_prefix("ws:").unwrap_or(input.workspace_id.trim())
                .parse().map_err(|_| "sandbox_active_workspace_required".to_string())?;
            let base_sha: String = conn.query_row("SELECT base_commit FROM work_sessions WHERE id=?1 AND project=?2 AND state!='finished'",
                params![ws_id, project], |r| r.get(0)).map_err(err)?;
            let host_id = crate::db::host_id(&conn).map_err(err)?;
            let env = register_sandbox_for_provider(&conn, &diag, &host_id, &project, &format!("ws:{ws_id}"), &mounts, provider)?;
            (env, checkout, base_sha)
        };
        let staged = match stage_revision(Path::new(&checkout), &base_sha) {
            Ok(staged) => staged,
            Err(error) => {
                // No external create has started: this reservation can be retired safely.
                let state = app.state::<AppState>();
                let conn = state.db.lock().map_err(err)?;
                settle_operation(&conn, &env.runtime_id, "removed", true)?;
                return Err(error);
            }
        };
        // 2. Ejecución externa con timeout acotado sobre el checkout real del workspace SIN retener el lock SQLite.
        let args = build_create_args_for_provider(&env.runtime_id, &checkout, &mounts, provider);
        let outcome = run_sbx_with_timeout("sbx", &args, Duration::from_secs(300));
        if matches!(outcome, Ok((0, _, _))) {
            ensure_preparation_allowed(&app, &env.runtime_id)?;
            let guest = format!("/home/agent/{}", staged.0.file_name().ok_or("sandbox_export_name")?.to_string_lossy());
            let inspected = sbx_json(&["inspect", &env.runtime_id, "--json"])?;
            let external_id = validate_inspection_for_provider(&env.runtime_id, &inspected, provider)?;
            {
                let state = app.state::<AppState>();
                let conn = state.db.lock().map_err(err)?;
                conn.execute("UPDATE sandbox_ownership SET external_id=?2 WHERE runtime_id=?1", params![env.runtime_id, external_id]).map_err(err)?;
            }
            probe_runtime(&VerifiedSandboxRuntime { runtime_id: env.runtime_id.clone(), workspace_id: env.workspace_id.clone(),
                guest_checkout: guest.clone(), base_sha: base_sha.clone(), guest_base_sha: String::new(), external_id, provider: provider.into() })?;
            ensure_preparation_allowed(&app, &env.runtime_id)?;
            let (code, _, _) = run_sbx("sbx", &["--no-input".into(), "cp".into(), staged.0.to_string_lossy().into_owned(), format!("{}:{guest}", env.runtime_id)])?;
            if code != 0 { return Err("sandbox_import_failed: conservar entorno y reconciliar".into()); }
            ensure_preparation_allowed(&app, &env.runtime_id)?;
            import_permissions(&env.runtime_id, &guest, &staged)?;
            ensure_preparation_allowed(&app, &env.runtime_id)?;
            let (code, _, _) = run_sbx("sbx", &["--no-input".into(), "exec".into(), "--workdir".into(), guest.clone(),
                "--".into(), env.runtime_id.clone(), "sha256sum".into(), "-c".into(), ".filigranas-manifest".into()])?;
            if code != 0 { return Err("sandbox_import_hash_mismatch".into()); }
            let guest_base_sha = if provider == "claude" {
                ensure_preparation_allowed(&app, &env.runtime_id)?;
                init_guest_git_baseline(&env.runtime_id, &guest)?
            } else {
                String::new()
            };
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            conn.execute("UPDATE sandbox_ownership SET base_sha=?2, guest_checkout=?3, guest_base_sha=?4 WHERE runtime_id=?1",
                params![env.runtime_id, base_sha, guest, guest_base_sha]).map_err(err)?;
        }
        // 3. Actualización breve del estado resultante en SQLite.
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        match outcome {
            Ok((0, _, _)) => {
                settle_operation(&conn, &env.runtime_id, "created", false)?;
                conn.execute("UPDATE sandbox_ownership SET policy_verified=1, checked_at=unixepoch() WHERE runtime_id=?1", [&env.runtime_id]).map_err(err)?;
                Ok(SandboxEnvironment { operation: None, requires_reconciliation: false, execution_verified: true, ..env })
            }
            Ok((code, _, _)) => {
                let _ = conn.execute(
                    "UPDATE sandbox_environments SET status = 'failed', updated_at = unixepoch() WHERE runtime_id = ?1",
                    [&env.runtime_id],
                );
                Err(format!("sbx_create_failed (exit {code}): reconciliacion requerida"))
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

/// Crea un repositorio Git efímero con un único commit sintético (sin historial ni remotos del host)
/// y devuelve su SHA inmutable para poder extraer un diff completo incluso si el agente crea commits.
fn init_guest_git_baseline(rid: &str, guest: &str) -> CmdResult<String> {
    let script = "rm -f .filigranas-manifest \
        && git -c core.hooksPath= -c core.fsmonitor=false init -q \
        && git -c core.hooksPath= -c core.fsmonitor=false config user.name Filigranas \
        && git -c core.hooksPath= -c core.fsmonitor=false config user.email filigranas@local \
        && git -c core.hooksPath= -c core.fsmonitor=false add -A \
        && git -c core.hooksPath= -c core.fsmonitor=false commit -q --allow-empty -m baseline \
        && git -c core.hooksPath= -c core.fsmonitor=false rev-parse HEAD";
    let (code, out, _) = run_sbx("sbx", &[
        "--no-input".into(), "exec".into(), "--workdir".into(), guest.into(),
        "--".into(), rid.into(), "sh".into(), "-c".into(), script.into(),
    ])?;
    if code != 0 {
        return Err("sandbox_baseline_init_failed".into());
    }
    let sha = out.trim().to_string();
    if sha.len() != 40 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("sandbox_baseline_sha_invalid".into());
    }
    Ok(sha)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxDiffExport {
    pub runtime_id: String,
    pub files_changed: Vec<String>,
    pub patch_bytes: usize,
    pub applied: bool,
}

fn validate_patch_rel_path(p: &str) -> CmdResult<()> {
    let trimmed = p.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.starts_with('-')
        || trimmed.contains('\\')
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return Err(format!("sandbox_diff_path_forbidden: {p}"));
    }
    for comp in Path::new(trimmed).components() {
        match comp {
            std::path::Component::ParentDir
            | std::path::Component::RootDir
            | std::path::Component::Prefix(_) => {
                return Err(format!("sandbox_diff_path_forbidden: {p}"));
            }
            std::path::Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s == ".git" || s == ".filigranas-manifest" {
                    return Err(format!("sandbox_diff_path_forbidden: {p}"));
                }
            }
            _ => {}
        }
    }
    check_mount_path_str(trimmed)?;
    Ok(())
}

/// Valida cada ruta modificada/añadida/eliminada devuelta por `git status --porcelain -z -uall`.
#[cfg(test)]
fn validate_diff_paths(porcelain_z: &str) -> CmdResult<Vec<String>> {
    let mut paths = Vec::new();
    let mut entries = porcelain_z.split('\0').filter(|s| !s.is_empty());
    while let Some(entry) = entries.next() {
        if entry.len() < 4 {
            return Err("sandbox_diff_status_invalid".into());
        }
        let xy = &entry[..2];
        let path = &entry[3..];
        validate_patch_rel_path(path)?;
        paths.push(path.to_string());
        if xy.starts_with('R') || xy.starts_with('C') {
            if let Some(orig) = entries.next() {
                validate_patch_rel_path(orig)?;
            }
        }
        if paths.len() > MAX_DIFF_FILES {
            return Err("sandbox_diff_too_many_files".into());
        }
    }
    Ok(paths)
}

/// Parsea `git apply --numstat -z` en el host y devuelve todas las rutas tocadas por el parche
/// (incluyendo origen y destino en renombrados/copias).
fn parse_numstat_z_paths(numstat_z: &[u8]) -> CmdResult<Vec<String>> {
    let mut paths = Vec::new();
    let mut parts = numstat_z.split(|&b| b == 0);
    while let Some(part) = parts.next() {
        if part.is_empty() {
            continue;
        }
        let text = std::str::from_utf8(part).map_err(|_| "sandbox_diff_path_non_utf8".to_string())?;
        let mut cols = text.splitn(3, '\t');
        let _added = cols.next().ok_or("sandbox_diff_numstat_invalid")?;
        let _deleted = cols.next().ok_or("sandbox_diff_numstat_invalid")?;
        let path = cols.next().ok_or("sandbox_diff_numstat_invalid")?;
        if path.is_empty() {
            // Formato `-z` para rename/copy: `<added>\t<deleted>\t\0<old>\0<new>\0`.
            let old_p = parts.next().ok_or("sandbox_diff_numstat_invalid")?;
            let new_p = parts.next().ok_or("sandbox_diff_numstat_invalid")?;
            let old_s = std::str::from_utf8(old_p).map_err(|_| "sandbox_diff_path_non_utf8".to_string())?;
            let new_s = std::str::from_utf8(new_p).map_err(|_| "sandbox_diff_path_non_utf8".to_string())?;
            paths.push(old_s.to_string());
            paths.push(new_s.to_string());
        } else {
            paths.push(path.to_string());
        }
        if paths.len() > MAX_DIFF_FILES {
            return Err("sandbox_diff_too_many_files".into());
        }
    }
    Ok(paths)
}

/// Comprueba en el host que el worktree destino está en `base_sha` y limpio, valida que el parche
/// no contenga symlinks (`120000`) ni submódulos (`160000`), valida TODAS las rutas reales del
/// parche mediante `git apply --numstat -z`, y lo aplica con `git apply --check` + `git apply`.
fn apply_validated_patch(worktree: &Path, base_sha: &str, patch: &[u8]) -> CmdResult<(bool, Vec<String>)> {
    if patch.len() > MAX_DIFF_BYTES {
        return Err("sandbox_diff_too_large".into());
    }
    let head = String::from_utf8(git_output(worktree, &["rev-parse", "HEAD"])?)
        .map_err(|_| "sandbox_host_head_invalid")?;
    if head.trim() != base_sha {
        return Err("sandbox_host_worktree_diverged: el worktree ya no está en el base_sha del sandbox".into());
    }
    let dirty = git_output(worktree, &["status", "--porcelain"])?;
    if !dirty.is_empty() {
        return Err("sandbox_host_worktree_dirty: el worktree del host tiene cambios sin guardar".into());
    }
    if patch.is_empty() {
        return Ok((false, Vec::new()));
    }
    let patch_text = String::from_utf8_lossy(patch);
    for line in patch_text.lines() {
        if matches!(
            line.trim_end_matches('\r'),
            "new file mode 120000" | "old mode 120000" | "new mode 120000" | "deleted file mode 120000"
        ) {
            return Err("sandbox_diff_symlink_forbidden".into());
        }
        if matches!(
            line.trim_end_matches('\r'),
            "new file mode 160000" | "old mode 160000" | "new mode 160000" | "deleted file mode 160000"
        ) || line.starts_with("+Subproject commit ")
            || line.starts_with("-Subproject commit ")
        {
            return Err("sandbox_diff_submodule_forbidden".into());
        }
    }
    let patch_file = std::env::temp_dir().join(format!("filigranas-sbx-patch-{}.diff", uuid::Uuid::new_v4()));
    std::fs::write(&patch_file, patch).map_err(err)?;
    let patch_arg = patch_file.to_string_lossy().into_owned();
    let result = (|| -> CmdResult<(bool, Vec<String>)> {
        let numstat = git_output(worktree, &["apply", "--numstat", "-z", &patch_arg])
            .map_err(|e| format!("sandbox_diff_numstat_failed: {e}"))?;
        let files = parse_numstat_z_paths(&numstat)?;
        for rel in &files {
            validate_patch_rel_path(rel)?;
            let target = worktree.join(rel);
            validate_sandbox_mount(&target.to_string_lossy())?;
        }
        git_output(worktree, &["apply", "--check", "--whitespace=nowarn", &patch_arg])
            .map_err(|e| format!("sandbox_diff_apply_check_failed: {e}"))?;
        git_output(worktree, &["apply", "--whitespace=nowarn", &patch_arg])
            .map_err(|e| format!("sandbox_diff_apply_failed: {e}"))?;
        Ok((true, files))
    })();
    let _ = std::fs::remove_file(&patch_file);
    result
}

/// Extrae el diff completo desde el commit base inmutable (`guest_base_sha`, incluyendo cambios
/// commiteados o sin commitear dentro de la microVM) y lo valida y aplica en el host.
fn export_diff_from_runtime(runtime: &VerifiedSandboxRuntime, worktree: &Path) -> CmdResult<SandboxDiffExport> {
    let base = runtime.guest_base_sha.trim();
    if base.len() != 40 || !base.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("sandbox_guest_baseline_missing".into());
    }
    let guest_git = |extra: &[&str]| -> Vec<String> {
        let mut args = vec![
            "--no-input".into(), "exec".into(), "--workdir".into(), runtime.guest_checkout.clone(),
            "--".into(), runtime.runtime_id.clone(),
            "git".into(), "-c".into(), "core.hooksPath=".into(), "-c".into(), "core.fsmonitor=false".into(),
        ];
        args.extend(extra.iter().map(|s| (*s).to_string()));
        args
    };
    let (code, kind, _) = run_sbx("sbx", &guest_git(&["cat-file", "-t", base]))?;
    if code != 0 || kind.trim() != "commit" {
        return Err("sandbox_guest_baseline_tampered".into());
    }
    let (code, untracked_z, _) = run_sbx("sbx", &guest_git(&["ls-files", "--others", "--exclude-standard", "-z"]))?;
    if code != 0 {
        return Err("sandbox_diff_status_failed".into());
    }
    let mut untracked: Vec<String> = Vec::new();
    for p in untracked_z.split('\0').filter(|s| !s.is_empty()) {
        validate_patch_rel_path(p)?;
        untracked.push(p.to_string());
        if untracked.len() > MAX_DIFF_FILES {
            return Err("sandbox_diff_too_many_files".into());
        }
    }
    if !untracked.is_empty() {
        let mut add_args = guest_git(&["add", "-N", "--"]);
        add_args.extend(untracked);
        let (code, _, _) = run_sbx("sbx", &add_args)?;
        if code != 0 {
            return Err("sandbox_diff_stage_failed".into());
        }
    }
    let (code, diff_out, _) = run_sbx("sbx", &guest_git(&["diff", "--binary", base]))?;
    if code != 0 {
        return Err("sandbox_diff_extract_failed".into());
    }
    let patch_bytes = diff_out.len();
    let (applied, files_changed) = apply_validated_patch(worktree, &runtime.base_sha, diff_out.as_bytes())?;
    Ok(SandboxDiffExport {
        runtime_id: runtime.runtime_id.clone(),
        files_changed,
        patch_bytes,
        applied,
    })
}

/// Exporta los cambios realizados dentro del sandbox al worktree del host como diff revisable.
/// Tras una parada global el runtime queda revocado para siempre, pero su trabajo no se pierde:
/// la persona puede exportarlo a mano si la pausa terminó y la parada está confirmada
/// (`sandbox_stop`). La exportación automática al acabar un turno sigue bloqueada.
fn ensure_exportable(conn: &Connection, rid: &str, by_person: bool) -> CmdResult<()> {
    owned(conn, rid)?;
    let (revoked, settled): (bool, bool) = conn.query_row(
        "SELECT revoked, uncertain=0 AND operation IS NULL FROM sandbox_ownership WHERE runtime_id=?1", [rid],
        |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
    if !revoked { return Ok(()); }
    if !by_person { return Err("sandbox_revoked: exporta los cambios manualmente".into()); }
    if crate::automation::is_global_paused(conn)? { return Err("automation_global_paused".into()); }
    if !settled { return Err("sandbox_reconciliation_required: confirma antes la parada del entorno".into()); }
    Ok(())
}

pub fn export_diff_to_worktree(app: &AppHandle, runtime_id: &str, by_person: bool) -> CmdResult<SandboxDiffExport> {
    let rid = validate_runtime_id(runtime_id)?;
    let (runtime, worktree) = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        ensure_exportable(&conn, &rid, by_person)?;
        let (project, workspace_id, guest_checkout, base_sha, guest_base_sha, external_id, provider): (String, String, String, String, String, Option<String>, String) = conn
            .query_row(
                "SELECT project, workspace_id, guest_checkout, base_sha, guest_base_sha, external_id, provider
                 FROM sandbox_ownership WHERE runtime_id=?1 AND retired=0",
                [&rid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
            )
            .map_err(err)?;
        let external_id = external_id.ok_or("sandbox_external_identity_unconfirmed")?;
        let checkout = resolve_workspace_checkout(&conn, &project, &workspace_id)?;
        (
            VerifiedSandboxRuntime {
                runtime_id: rid.clone(),
                workspace_id,
                guest_checkout,
                base_sha,
                guest_base_sha,
                external_id,
                provider,
            },
            checkout,
        )
    };
    probe_runtime(&runtime)?;
    let export = export_diff_from_runtime(&runtime, Path::new(&worktree))?;
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    conn.execute("UPDATE sandbox_ownership SET unexported=0 WHERE runtime_id=?1", [&rid]).map_err(err)?;
    Ok(export)
}

#[tauri::command]
pub async fn sandbox_export_diff(app: AppHandle, runtime_id: String) -> CmdResult<SandboxDiffExport> {
    tauri::async_runtime::spawn_blocking(move || export_diff_to_worktree(&app, &runtime_id, true))
        .await
        .map_err(err)?
}

fn ensure_preparation_allowed(app: &AppHandle, rid: &str) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    if crate::automation::is_global_paused(&conn)? { return Err("automation_global_paused".into()); }
    let allowed: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sandbox_ownership
        WHERE runtime_id=?1 AND revoked=0 AND operation='create' AND retired=0)", [rid], |r| r.get(0)).map_err(err)?;
    if !allowed { return Err("sandbox_preparation_revoked".into()); }
    Ok(())
}

pub struct SandboxCapability;
pub static CAPABILITY: SandboxCapability = SandboxCapability;

impl crate::integrations::ExternalCapability for SandboxCapability {
    fn id(&self) -> &'static str { "sandbox" }

    fn health_check(&self, _ctx: &crate::integrations::Context) -> crate::integrations::Health {
        use crate::integrations::{Health, HealthState};
        let diag = detect_host_sandbox();
        Health { state: if diag.available { HealthState::Ready } else if diag.version.is_none() {
            HealthState::NotConfigured
        } else { HealthState::Unavailable }, detail: diag.reason }
    }

    fn capabilities(&self) -> &'static [crate::integrations::Operation] {
        use crate::integrations::{Effect, Operation};
        &[
            Operation { id: "sandbox.create", effect: Effect::Mutation, needs_approval: false },
            Operation { id: "sandbox.exec", effect: Effect::Mutation, needs_approval: false },
            Operation { id: "sandbox.stop", effect: Effect::Mutation, needs_approval: false },
            Operation { id: "sandbox.remove", effect: Effect::Mutation, needs_approval: true },
            Operation { id: "sandbox.reconcile", effect: Effect::Read, needs_approval: false },
        ]
    }

    fn execute(&self, ctx: &crate::integrations::Context, call: &crate::integrations::Invocation) -> crate::integrations::Outcome {
        use crate::integrations::Outcome;
        let scope = ctx.db(|conn| {
            let valid: bool = if call.operation == "sandbox.create" {
                conn.query_row("SELECT EXISTS(SELECT 1 FROM engineering_envelopes e JOIN tasks t ON t.id=e.task_id
                    JOIN task_sessions ts ON ts.task_id=t.id JOIN work_agents wa ON wa.session_id=ts.session_id
                    JOIN work_sessions w ON w.id=wa.work_id WHERE e.id=?1 AND e.project=?2 AND t.project=?2
                    AND w.project=?2 AND ('ws:' || w.id)=?3 AND e.isolation_mode='sandbox')",
                    params![call.encargo_id,call.project,call.target], |r| r.get(0)).map_err(err)?
            } else {
                conn.query_row("SELECT EXISTS(SELECT 1 FROM engineering_envelopes e JOIN sandbox_ownership o ON o.task_id=e.task_id
                    WHERE e.id=?1 AND e.project=?2 AND o.project=?2 AND o.runtime_id=?3 AND e.isolation_mode='sandbox')",
                    params![call.encargo_id,call.project,call.target], |r| r.get(0)).map_err(err)?
            };
            if !valid { return Err("sandbox_encargo_scope_mismatch".into()); }
            Ok(())
        });
        if let Err(error) = scope { return Outcome::Failed(error); }
        if call.operation == "sandbox.reconcile" {
            return self.reconcile(ctx, call);
        }
        if call.operation == "sandbox.create" {
            // target is the work-session ID (ws:N). A persisted reservation is never replayed.
            let existing = ctx.db(|conn| {
                call.check_reservation(conn)?;
                Ok(list_sandboxes(conn, Some(call.project))?.into_iter()
                    .find(|env| env.workspace_id == call.target && env.status != "removed"))
            });
            match existing {
                Ok(Some(env)) => return Outcome::Running(serde_json::json!({"runtimeId":env.runtime_id,"reconciliationRequired":true})),
                Err(error) => return Outcome::Failed(error),
                Ok(None) => {}
            }
            let Some(app) = ctx.app else { return Outcome::Failed("sandbox_host_context_required".into()); };
            let provider = call.input["provider"].as_str().map(str::to_string);
            let input = CreateSandboxInput { project: call.project.into(), workspace_id: call.target.into(), mounts: None, provider };
            return match tauri::async_runtime::block_on(sandbox_create(app.clone(), input)) {
                Ok(env) => Outcome::Succeeded(serde_json::json!(env)),
                Err(_) => Outcome::Uncertain("sandbox_preparation_failed: consultar reserva y destino".into()),
            };
        }
        let owned_target = ctx.db(|conn| {
            call.check_reservation(conn)?;
            owned(conn, call.target)?;
            let project: String = conn.query_row("SELECT project FROM sandbox_ownership WHERE runtime_id=?1", [call.target], |r| r.get(0)).map_err(err)?;
            if project != call.project { return Err("sandbox_project_mismatch".into()); }
            Ok(())
        });
        if let Err(error) = owned_target { return Outcome::Failed(error); }
        let Some(app) = ctx.app else { return Outcome::Failed("sandbox_host_context_required".into()); };
        let result = match call.operation {
            "sandbox.exec" => {
                let command: Vec<String> = match serde_json::from_value(call.input["command"].clone()) {
                    Ok(command) => command, Err(_) => return Outcome::Failed("sandbox_command_invalid".into()),
                };
                tauri::async_runtime::block_on(sandbox_exec(app.clone(), call.target.into(), command)).map(|out| serde_json::json!(out))
            }
            "sandbox.stop" => tauri::async_runtime::block_on(sandbox_stop(app.clone(), call.target.into())).map(|()| serde_json::json!({"stopped":true})),
            "sandbox.remove" => tauri::async_runtime::block_on(sandbox_remove(app.clone(), call.target.into(), call.input["discardUnexported"].as_bool())).map(|()| serde_json::json!({"removed":true})),
            _ => return Outcome::Failed("sandbox_operation_unknown".into()),
        };
        match result { Ok(value) => Outcome::Succeeded(value), Err(_) => Outcome::Uncertain("sandbox_operation_unconfirmed".into()) }
    }

    fn reconcile(&self, ctx: &crate::integrations::Context, call: &crate::integrations::Invocation) -> crate::integrations::Outcome {
        use crate::integrations::Outcome;
        let Some(app) = ctx.app else { return Outcome::Uncertain("sandbox_host_context_required".into()); };
        let target = if call.operation == "sandbox.create" {
            match ctx.db(|conn| Ok(list_sandboxes(conn, Some(call.project))?.into_iter()
                .find(|env| env.workspace_id == call.target && env.status != "removed").map(|env| env.runtime_id))) {
                Ok(Some(rid)) => rid,
                _ => return Outcome::Uncertain("sandbox_reservation_not_found".into()),
            }
        } else { call.target.into() };
        let scope = ctx.db(|conn| {
            owned(conn, &target)?;
            let project: String = conn.query_row("SELECT project FROM sandbox_ownership WHERE runtime_id=?1", [&target], |r| r.get(0)).map_err(err)?;
            if project != call.project { return Err("sandbox_project_mismatch".into()); }
            Ok(())
        });
        if let Err(error) = scope { return Outcome::Failed(error); }
        match tauri::async_runtime::block_on(sandbox_reconcile(app.clone(), target)) {
            Ok(result) if !result.present => Outcome::Succeeded(serde_json::json!(result)),
            Ok(result) => Outcome::Running(serde_json::json!(result)),
            Err(_) => Outcome::Uncertain("sandbox_reconciliation_unavailable".into()),
        }
    }

    fn revoke_and_stop(&self, ctx: &crate::integrations::Context, _reason: &str) -> CmdResult<crate::integrations::StopReport> {
        let targets = ctx.db(|conn| {
            let host = crate::db::host_id(conn).map_err(err)?;
            conn.execute("UPDATE sandbox_ownership SET revoked=1, policy_verified=0, checked_at=NULL
                WHERE host_id=?1 AND retired=0", [&host]).map_err(err)?;
            let mut query = conn.prepare("SELECT runtime_id FROM sandbox_ownership WHERE host_id=?1 AND retired=0").map_err(err)?;
            let rows = query.query_map([host], |row| row.get::<_, String>(0)).map_err(err)?.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
            Ok(rows)
        })?;
        let mut report = crate::integrations::StopReport::default();
        for rid in targets {
            let identity = ctx.db(|conn| owned_external_id(conn, &rid));
            let Ok(identity) = identity else { report.uncertain += 1; continue; };
            if verify_external_identity(&rid, &identity).is_err() { report.uncertain += 1; continue; }
            // Stop only owned microVMs. No rm, volume/network prune, secret removal or host Docker.
            let stopped = ctx.stop_effect(|| {
                let args = ["--no-input".into(), "stop".into(), rid.clone()];
                match ctx.stop_time_left()? {
                    Some(left) => run_sbx_with_timeout("sbx", &args, left),
                    None => run_sbx("sbx", &args),
                }
            });
            if matches!(stopped, Ok((0, _, _))) { report.stopped += 1; } else { report.uncertain += 1; }
            ctx.db(|conn| {
                conn.execute("UPDATE sandbox_ownership SET uncertain=1 WHERE runtime_id=?1", [&rid]).map_err(err)?;
                Ok(())
            })?;
        }
        Ok(report)
    }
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

    fn observed_inspection(name: &str) -> serde_json::Value {
        serde_json::json!({"name":name,"id":"42996df5-5b4c-4a33-a31c-c0d0c5769804",
            "created_version":"v0.55.0","daemon_version":"v0.55.0","agent":"shell",
            "kits":[SHELL_KIT],"image_digest":SHELL_DIGEST,"cpus":2,"memory":"2g",
            "network":name,"mcp_mode":"static","mcp_servers":[],"runtime_mounts":[],"host_mounts":[],"state":"stopped"})
    }

    #[test]
    fn effective_inspection_rejects_host_mounts_mcp_resource_drift_and_unknown_schema() {
        let value = observed_inspection("filigranas-test");
        assert!(validate_inspection("filigranas-test", &value).is_ok());
        for (field, bad) in [
            ("host_mounts", serde_json::json!(["/Users/private"])),
            ("runtime_mounts", serde_json::json!(["skills"])),
            ("mcp_servers", serde_json::json!(["host-shell"])),
            ("mcp_mode", serde_json::json!("dynamic")),
            ("cpus", serde_json::json!(16)), ("memory", serde_json::json!("16g")),
            ("image_digest", serde_json::json!("untrusted")), ("kits", serde_json::json!([])),
            ("daemon_version", serde_json::json!("v0.56.0")), ("id", serde_json::json!("arbitrary")),
        ] {
            let mut changed = value.clone();
            changed[field] = bad;
            assert!(validate_inspection("filigranas-test", &changed).is_err(), "{field}");
        }
        let mut missing = value.clone();
        missing.as_object_mut().unwrap().remove("host_mounts");
        assert!(validate_inspection("filigranas-test", &missing).is_err());
        assert!(validate_inspection("other", &value).is_err());
    }

    #[test]
    fn network_attestation_requires_active_scoped_deny_for_tcp_and_udp() {
        let rule = serde_json::json!({"scope":"sandbox:filigranas-test", "sandbox_id":"filigranas-test",
            "resource_type":"network","decision":"deny","status":"active","resources":["**"],
            "actions":["net:connect:tcp","net:connect:udp"]});
        assert!(validate_network_policy("filigranas-test", &serde_json::json!({"rules":[rule.clone()]})).is_ok());
        assert!(validate_network_policy("other", &serde_json::json!({"rules":[rule.clone()]})).is_err());
        for (field, bad) in [("decision", serde_json::json!("allow")), ("status", serde_json::json!("inactive")),
            ("resources", serde_json::json!(["*.example.com"])), ("actions", serde_json::json!(["net:connect:tcp"]))] {
            let mut changed = rule.clone(); changed[field] = bad;
            assert!(validate_network_policy("filigranas-test", &serde_json::json!({"rules":[changed]})).is_err());
        }
    }

    #[test]
    fn bound_runtime_requires_exact_task_session_workspace_host_freshness_and_permission() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let env = reserve(&conn, "ws:1");
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status)
            VALUES(1,'/repo/test','t','','','normal','low','ready');
            INSERT INTO sessions(id,project,engine,name,provider_session) VALUES(1,'/repo/test','codex','test','');
            INSERT INTO task_sessions VALUES(1,1);
            INSERT INTO work_sessions(id,project,objective,branch,base_commit) VALUES(1,'/repo/test','t','test','0000000000000000000000000000000000000000');
            INSERT INTO work_agents(session_id,work_id) VALUES(1,1);").unwrap();
        settle_operation(&conn, &env.runtime_id, "created", false).unwrap();
        bind_runtime(&conn, &env.runtime_id, "/repo/test", 1, 1).unwrap();
        assert!(verified_runtime(&conn, "/repo/test", 1, 1).is_err());
        conn.execute("UPDATE sandbox_ownership SET policy_verified=1, checked_at=unixepoch(),
            external_id='42996df5-5b4c-4a33-a31c-c0d0c5769804', base_sha='0000000000000000000000000000000000000000'", []).unwrap();
        assert!(verified_runtime(&conn, "/repo/test", 1, 1).is_ok());
        assert!(verified_runtime(&conn, "/repo/other", 1, 1).is_err());
        assert!(verified_runtime(&conn, "/repo/test", 2, 1).is_err());
        conn.execute("UPDATE sandbox_ownership SET checked_at=unixepoch()-31", []).unwrap();
        assert!(verified_runtime(&conn, "/repo/test", 1, 1).is_err());
        conn.execute("UPDATE sandbox_ownership SET checked_at=unixepoch(), revoked=1", []).unwrap();
        assert!(verified_runtime(&conn, "/repo/test", 1, 1).is_err());
        crate::automation::set_global_paused(&conn, true).unwrap();
        assert!(verified_runtime(&conn, "/repo/test", 1, 1).unwrap_err().starts_with("automation_global_paused"));
    }

    /// Explicit certification against installed sbx; no mock CLI or host provider.
    #[test]
    #[ignore]
    fn real_sbx_isolation_lifecycle() {
        let root = std::env::temp_dir().join(format!("filigranas-h41-real-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        println!("EVIDENCE_DIRECTORY={} (synthetic source; real microVM)", root.display());
        let conn = crate::db::open(&root.join("ownership.db")).unwrap();
        let diag = detect_host_sandbox();
        println!("DIAGNOSTICS={diag:?}");
        assert!(diag.available, "{}", diag.reason);
        let host = crate::db::host_id(&conn).unwrap();
        let env = register_sandbox(&conn, &diag, &host, &root.to_string_lossy(), "ws:1", &[]).unwrap();
        println!("RESERVED_RUNTIME={}", env.runtime_id);
        let (code, out, error) = run_sbx_with_timeout("sbx", &build_create_args(&env.runtime_id, "", &[]), Duration::from_secs(300)).unwrap();
        assert_eq!(code, 0, "{error}"); println!("CREATE={out}");
        let inspected = sbx_json(&["inspect", &env.runtime_id, "--json"]).unwrap();
        let external_id = validate_inspection(&env.runtime_id, &inspected).unwrap();
        std::fs::write(root.join("inspect.json"), serde_json::to_vec_pretty(&inspected).unwrap()).unwrap();
        conn.execute("UPDATE sandbox_ownership SET external_id=?2 WHERE runtime_id=?1", params![env.runtime_id, external_id]).unwrap();
        let runtime = VerifiedSandboxRuntime { runtime_id: env.runtime_id.clone(), workspace_id: env.workspace_id.clone(),
            guest_checkout:"/home/agent/workspace".into(),base_sha:"0".repeat(40),guest_base_sha:String::new(),external_id,provider:"shell".into() };
        probe_runtime(&runtime).unwrap(); println!("ISOLATION_POLICY=verified");
        git_output(&root, &["init", "-b", "main"]).unwrap();
        std::fs::write(root.join("marker.txt"), "SYNTHETIC-H41\n").unwrap();
        std::fs::write(root.join("Dockerfile"), "FROM scratch\nCOPY marker.txt /marker.txt\n").unwrap();
        git_output(&root, &["add", "marker.txt", "Dockerfile"]).unwrap();
        git_output(&root, &["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "synthetic"]).unwrap();
        let sha = String::from_utf8(git_output(&root, &["rev-parse", "HEAD"]).unwrap()).unwrap();
        let staged = stage_revision(&root, sha.trim()).unwrap();
        let guest = format!("/home/agent/{}", staged.0.file_name().unwrap().to_string_lossy());
        let (code,_,error) = run_sbx("sbx", &["--no-input".into(),"cp".into(),staged.0.to_string_lossy().into_owned(),format!("{}:{guest}",env.runtime_id)]).unwrap(); assert_eq!(code,0,"{error}");
        import_permissions(&env.runtime_id, &guest, &staged).unwrap();
        let (code,hashes,error) = run_sbx("sbx", &["--no-input".into(),"exec".into(),"--workdir".into(),guest.clone(),"--".into(),env.runtime_id.clone(),"sha256sum".into(),"-c".into(),".filigranas-manifest".into()]).unwrap(); assert_eq!(code,0,"{error}"); println!("IMPORT_HASHES={hashes}");
        let (code,out,error) = run_sbx_with_timeout("sbx", &["--no-input".into(),"exec".into(),"--workdir".into(),guest.clone(),"--".into(),env.runtime_id.clone(),"docker".into(),"build".into(),"--network".into(),"none".into(),"-t".into(),"filigranas-h41-fixture".into(),".".into()],Duration::from_secs(120)).unwrap(); assert_eq!(code,0,"{error}"); println!("PRIVATE_BUILD={out}");
        let (code, kernel, _) = run_sbx("sbx", &["--no-input".into(),"exec".into(),"--".into(),env.runtime_id.clone(),"uname".into(),"-r".into()]).unwrap();
        assert_eq!(code,0); assert!(kernel.contains("sailor")); println!("MICROVM_KERNEL={}",kernel.trim());
        let (code, daemon, _) = run_sbx("sbx", &["--no-input".into(),"exec".into(),"--".into(),env.runtime_id.clone(),"docker".into(),"info".into(),"--format".into(),"{{.ID}}".into()]).unwrap();
        assert_eq!(code,0); assert!(!daemon.trim().is_empty()); println!("PRIVATE_DOCKER_ID={}",daemon.trim());
        let host_daemon = probe("docker", &["info","--format","{{.ID}}"]);
        assert_ne!(Some(daemon.trim()),host_daemon.as_deref());
        let (denial_code, raw_denied, _) = run_sbx("sbx", &["--no-input".into(),"policy".into(),"check".into(),"network".into(),"--sandbox".into(),env.runtime_id.clone(),"--json".into(),"example.com".into()]).unwrap();
        let denied:serde_json::Value=serde_json::from_str(&raw_denied).unwrap();
        assert_eq!(denial_code,1); assert_eq!(denied["allowed"],false); println!("EGRESS=denied (policy exit 1)");
        settle_operation(&conn,&env.runtime_id,"created",false).unwrap();
        assert!(authorize_removal(&conn,&env.runtime_id,false).is_err());
        begin_stop(&conn,&env.runtime_id).unwrap();
        verify_external_identity(&env.runtime_id,&runtime.external_id).unwrap();
        let (code,_,_) = run_sbx("sbx", &["--no-input".into(),"stop".into(),env.runtime_id.clone()]).unwrap(); assert_eq!(code,0);
        settle_operation(&conn,&env.runtime_id,"stopped",false).unwrap(); println!("STOP=preserved");
        let (code,marker,error) = run_sbx("sbx", &["--no-input".into(),"exec".into(),"--".into(),env.runtime_id.clone(),"cat".into(),format!("{guest}/marker.txt")]).unwrap(); assert_eq!(code,0,"{error}"); assert_eq!(marker.trim(),"SYNTHETIC-H41"); println!("RESUME=checkpoint preserved");
        authorize_removal(&conn,&env.runtime_id,true).unwrap();
        verify_external_identity(&env.runtime_id,&runtime.external_id).unwrap();
        let (code,_,_) = run_sbx("sbx", &["--no-input".into(),"rm".into(),"--force".into(),env.runtime_id.clone()]).unwrap(); assert_eq!(code,0);
        let (code,names,_) = run_sbx("sbx", &["--no-input".into(),"ls".into(),"--quiet".into()]).unwrap(); assert_eq!(code,0);
        assert!(reconcile_absence(&conn,&env.runtime_id,&names).unwrap()); println!("REMOVE=own identity confirmed absent");
        assert!(owned(&conn,&env.runtime_id).is_err());
    }

    fn reserve(conn: &Connection, workspace: &str) -> SandboxEnvironment {
        let host = crate::db::host_id(conn).unwrap();
        register_sandbox(conn, &evaluate_diagnostics(Some("sbx v0.55.0".into()), true),
            &host, "/repo/test", workspace, &[]).unwrap()
    }

    #[test]
    fn ownership_migration_is_additive_and_legacy_rows_never_authorize_deletion() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        migrate_h4(&conn).unwrap();
        migrate_h4(&conn).unwrap();
        let host = crate::db::host_id(&conn).unwrap();
        conn.execute("INSERT INTO sandbox_environments(runtime_id,host_id,project,workspace_id,backend)
            VALUES('external',?1,'/repo/test','ws:1','sbx')", [&host]).unwrap();
        assert!(authorize_removal(&conn, "external", true).unwrap_err().starts_with("sandbox_not_owned"));
        assert!(authorize_removal(&conn, "not-registered", true).is_err());
        assert!(authorize_removal(&conn, "--all", true).is_err());
        assert_eq!(list_sandboxes(&conn, None).unwrap().len(), 1);
    }

    #[test]
    fn reservations_block_duplicates_capacity_and_uncertain_replays() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let env = reserve(&conn, "ws:1");
        assert!(claim_operation(&conn, &env.runtime_id, "exec").is_err());
        let host = crate::db::host_id(&conn).unwrap();
        let diag = evaluate_diagnostics(Some("sbx v0.55.0".into()), false);
        assert!(register_sandbox(&conn, &diag, &host, "/repo/test", "ws:1", &[]).is_err());
        assert_eq!(list_sandboxes(&conn, None).unwrap().len(), 1, "duplicate transaction rolls back its environment row");
        let _other = reserve(&conn, "ws:2");
        assert!(register_sandbox(&conn, &diag, &host, "/repo/test", "ws:3", &[]).unwrap_err().starts_with("sandbox_capacity"));
        settle_operation(&conn, &env.runtime_id, "created", false).unwrap();
        assert!(authorize_removal(&conn, &env.runtime_id, false).unwrap_err().starts_with("sandbox_preserve_data"));
        claim_operation(&conn, &env.runtime_id, "exec").unwrap();
        assert!(claim_operation(&conn, &env.runtime_id, "exec").is_err());
        assert!(authorize_removal(&conn, &env.runtime_id, true).is_err());
        assert!(!reconcile_absence(&conn, &env.runtime_id, &format!("{}\nexternal\n", env.runtime_id)).unwrap());
        assert!(claim_operation(&conn, &env.runtime_id, "exec").is_err(), "presence cannot settle uncertain execution");
        assert!(reconcile_absence(&conn, &env.runtime_id, "external\n").unwrap());
        assert!(authorize_removal(&conn, &env.runtime_id, true).is_err(), "retired identity never reused");
    }

    #[test]
    fn interrupted_reservation_and_host_identity_survive_reopening_database() {
        let root = std::env::temp_dir().join(format!("filigranas-sandbox-journal-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        let file = root.join("journal.db");
        let env = { let conn = crate::db::open(&file).unwrap(); reserve(&conn, "ws:1") };
        let conn = crate::db::open(&file).unwrap();
        let listed = list_sandboxes(&conn, None).unwrap();
        assert!(listed[0].requires_reconciliation);
        assert_eq!(listed[0].operation.as_deref(), Some("create"));
        assert!(owned(&conn, &env.runtime_id).is_ok());
        conn.execute("UPDATE sandbox_ownership SET host_id='another-host'", []).unwrap();
        assert!(owned(&conn, &env.runtime_id).is_err());
        drop(conn);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unverified_or_missing_runtime_blocks_execution_without_host_worktree_or_docker_fallback() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        assert!(verified_runtime(&conn, "/repo/test", 1, 1).is_err());
        let env = reserve(&conn, "ws:1");
        assert!(execution_binding(&conn, &env.runtime_id).is_err());
        settle_operation(&conn, &env.runtime_id, "running", false).unwrap();
        assert!(execution_binding(&conn, &env.runtime_id).is_err(), "even a running row is insufficient");
        assert!(!list_sandboxes(&conn, None).unwrap()[0].execution_verified);
    }

    #[test]
    fn exact_revision_export_ignores_dirty_and_ignored_files_and_blocks_links_and_secrets() {
        let root = std::env::temp_dir().join(format!("filigranas-sandbox-source-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        git_output(&root, &["init", "-b", "main"]).unwrap();
        std::fs::write(root.join("source.txt"), "authorized\n").unwrap();
        std::fs::write(root.join(".gitignore"), ".env\n").unwrap();
        git_output(&root, &["add", "source.txt", ".gitignore"]).unwrap();
        git_output(&root, &["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "base"]).unwrap();
        let sha = String::from_utf8(git_output(&root, &["rev-parse", "HEAD"]).unwrap()).unwrap();
        std::fs::write(root.join("source.txt"), "dirty\n").unwrap();
        std::fs::write(root.join(".env"), "SECRET=must-not-export\n").unwrap();
        let staged = stage_revision(&root, sha.trim()).unwrap();
        assert_eq!(std::fs::read_to_string(staged.0.join("source.txt")).unwrap(), "authorized\n");
        assert!(!staged.0.join(".env").exists() && !staged.0.join(".git").exists());
        assert!(std::fs::read_to_string(staged.0.join(".filigranas-manifest")).unwrap().contains("source.txt"));
        drop(staged);
        git_output(&root, &["add", "--force", ".env"]).unwrap();
        git_output(&root, &["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "secret"]).unwrap();
        let sha = String::from_utf8(git_output(&root, &["rev-parse", "HEAD"]).unwrap()).unwrap();
        assert!(stage_revision(&root, sha.trim()).is_err());
        assert!(stage_revision(&root, "--all").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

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
            &[],
        )
        .unwrap();
        assert_eq!(env.backend, "sbx");
        assert_eq!(env.status, "created");
        assert_eq!(list_sandboxes(&conn, Some("/repo/a")).unwrap().len(), 1);
    }

    #[test]
    fn create_args_are_mountless_bounded_and_exclude_host_capabilities() {
        let args = build_create_args("filigranas-test", "/secret/host", &[]);
        assert_eq!(args, ["--no-input", "create", "--no-progress", "--name", "filigranas-test",
            "--cpus", "2", "--memory", "2g", "--skills", "off", "--static-mcp", "none", "--deny-network", "**", SHELL_KIT]);
        assert!(!args.iter().any(|arg| arg.contains("/secret") || arg == "--cloud" || arg == "--publish"));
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

    #[test]
    fn capability_execute_verifies_reservation_before_external_effects() {
        use crate::integrations::{Context, ExternalCapability, Invocation, Outcome};
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        conn.execute_batch(
            "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(5,'/repo/test','T','g','c','normal','low','ready');
             INSERT INTO sessions(id,project,engine,name,provider_session) VALUES(7,'/repo/test','claude','S','');
             INSERT INTO task_sessions(task_id,session_id) VALUES(5,7);
             INSERT INTO work_sessions(id,project,objective,branch,base_commit) VALUES(3,'/repo/test','W','test','0000000000000000000000000000000000000000');
             INSERT INTO work_agents(session_id,work_id) VALUES(7,3);
             INSERT INTO engineering_contracts(id,project,title) VALUES(1,'/repo/test','T');
             INSERT INTO engineering_revisions(id,contract_id,revision_no) VALUES(1,1,1);
             INSERT INTO engineering_envelopes(id,project,revision_id,task_id,role,checkout_path,user_instruction,isolation_mode)
               VALUES(11,'/repo/test',1,5,'implementer','/repo/test','x','sandbox');",
        ).unwrap();
        let db = std::sync::Mutex::new(conn);
        let ctx = Context::new(&db, None);
        let input = serde_json::json!({});
        let call = Invocation {
            action_id: 99,
            operation: "sandbox.create",
            project: "/repo/test",
            encargo_id: 11,
            target: "ws:3",
            head_sha: None,
            idempotency_key: "idem-sbx-1",
            input: &input,
        };
        match CAPABILITY.execute(&ctx, &call) {
            Outcome::Failed(err) => assert!(err.starts_with("integration_reservation_invalid"), "{err}"),
            other => panic!("esperaba rechazo sin reserva activa, obtuvo {other:?}"),
        }
        crate::automation::set_global_paused(&db.lock().unwrap(), true).unwrap();
        match CAPABILITY.execute(&ctx, &call) {
            Outcome::Failed(err) => assert!(err.starts_with("automation_global_paused"), "{err}"),
            other => panic!("esperaba rechazo por pausa global, obtuvo {other:?}"),
        }
    }

    #[test]
    fn claude_kit_create_args_narrow_network_and_reject_unsupported_provider() {
        let args = build_create_args_for_provider("filigranas-claude-1", "/repo/a", &[], "claude");
        assert!(args.iter().any(|a| a == CLAUDE_KIT));
        assert!(!args.iter().any(|a| a == SHELL_KIT));
        for host in CLAUDE_DENIED_KIT_HOSTS {
            assert!(
                args.windows(2).any(|w| w[0] == "--deny-network" && w[1] == host),
                "debe denegar host extra del kit: {host}"
            );
        }
        assert!(normalize_provider(Some("claude")).is_ok());
        assert!(normalize_provider(Some("shell")).is_ok());
        assert!(normalize_provider(Some("codex")).unwrap_err().starts_with("sandbox_provider_unsupported"));
    }

    #[test]
    fn claude_network_policy_requires_global_deny_and_denies_extra_kit_hosts() {
        let name = "filigranas-claude-net";
        let scope = format!("sandbox:{name}");
        let mut rules = vec![
            serde_json::json!({
                "scope": "global", "resource_type": "network", "decision": "deny", "status": "active",
                "resources": ["**"], "actions": ["net:connect:tcp", "net:connect:udp"]
            }),
            serde_json::json!({
                "name": format!("kit:{name}"), "scope": scope, "sandbox_id": name,
                "resource_type": "network", "decision": "allow", "status": "active", "editable": false,
                "resources": [
                    "api.anthropic.com:443", "platform.claude.com:443", "downloads.claude.ai:443",
                    "claude.com:443", "mcp-proxy.anthropic.com:443", "bridge.claudeusercontent.com:443",
                    "deb.debian.org:80", "dhi.io:80"
                ],
                "actions": ["net:connect:tcp"]
            }),
        ];
        for host in CLAUDE_DENIED_KIT_HOSTS {
            rules.push(serde_json::json!({
                "scope": scope, "sandbox_id": name, "resource_type": "network", "decision": "deny",
                "status": "active", "resources": [host], "actions": ["net:connect:tcp", "net:connect:udp"]
            }));
        }
        assert!(validate_network_policy_for_provider(name, &serde_json::json!({"rules": rules}), "claude").is_ok());

        // Quitar uno de los deny de hosts extra del kit debe fallar cerrado.
        let mut missing_deny = rules.clone();
        missing_deny.pop();
        assert!(validate_network_policy_for_provider(name, &serde_json::json!({"rules": missing_deny}), "claude").is_err());

        // Añadir un allow global o un host ajeno debe fallar cerrado.
        let mut with_extra_allow = rules.clone();
        with_extra_allow.push(serde_json::json!({
            "scope": scope, "sandbox_id": name, "resource_type": "network", "decision": "allow",
            "status": "active", "editable": true, "resources": ["example.com:443"], "actions": ["net:connect:tcp"]
        }));
        assert!(validate_network_policy_for_provider(name, &serde_json::json!({"rules": with_extra_allow}), "claude").is_err());
    }

    #[test]
    fn claude_secrets_attestation_allows_only_anthropic_proxy_secret() {
        let ok = serde_json::json!({
            "secrets": [{"service": "anthropic", "sandbox": "filigranas-c1"}],
            "custom_secrets": [], "shadowed_services": [], "env_only_count": 0
        });
        assert!(validate_secrets_for_provider("filigranas-c1", &ok, "claude").is_ok());
        assert!(validate_secrets_for_provider("filigranas-c1", &ok, "shell").is_err());

        let foreign = serde_json::json!({
            "secrets": [{"service": "github", "sandbox": "filigranas-c1"}],
            "custom_secrets": [], "shadowed_services": [], "env_only_count": 0
        });
        assert!(validate_secrets_for_provider("filigranas-c1", &foreign, "claude").is_err());
    }

    #[test]
    fn work_left_in_a_stopped_sandbox_is_exportable_only_by_a_person_after_the_pause() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let rid = reserve(&conn, "ws:1").runtime_id;
        settle_operation(&conn, &rid, "created", false).unwrap();
        ensure_exportable(&conn, &rid, false).unwrap();
        // Parada global: revocado y sin confirmar.
        crate::automation::set_global_paused(&conn, true).unwrap();
        conn.execute("UPDATE sandbox_ownership SET revoked=1, uncertain=1", []).unwrap();
        assert!(ensure_exportable(&conn, &rid, true).unwrap_err().starts_with("automation_global_paused"));
        crate::automation::set_global_paused(&conn, false).unwrap();
        assert!(ensure_exportable(&conn, &rid, true).unwrap_err().starts_with("sandbox_reconciliation_required"));
        settle_operation(&conn, &rid, "stopped", false).unwrap();
        ensure_exportable(&conn, &rid, true).unwrap();
        assert!(ensure_exportable(&conn, &rid, false).unwrap_err().starts_with("sandbox_revoked"));
        assert!(claim_operation(&conn, &rid, "exec").is_err(), "sigue sin poder ejecutar");
    }

    #[test]
    fn verified_runtime_for_encargo_requires_fresh_claude_runtime() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let host = crate::db::host_id(&conn).unwrap();
        let diag = evaluate_diagnostics(Some("sbx v0.55.0".into()), false);
        let env = register_sandbox_for_provider(&conn, &diag, &host, "/repo/test", "ws:1", &[], "claude").unwrap();
        conn.execute_batch(
            "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/repo/test','t','','','normal','low','ready');
             INSERT INTO sessions(id,project,engine,name,provider_session) VALUES(1,'/repo/test','claude','test','');
             INSERT INTO task_sessions VALUES(1,1);
             INSERT INTO work_sessions(id,project,objective,branch,base_commit) VALUES(1,'/repo/test','t','test','0000000000000000000000000000000000000000');
             INSERT INTO work_agents(session_id,work_id) VALUES(1,1);
             INSERT INTO engineering_contracts(id,project,title) VALUES(1,'/repo/test','T');
             INSERT INTO engineering_revisions(id,contract_id,revision_no) VALUES(1,1,1);
             INSERT INTO engineering_envelopes(id,project,revision_id,task_id,role,checkout_path,user_instruction,isolation_mode)
               VALUES(9,'/repo/test',1,1,'implementer','/repo/test','x','sandbox');",
        ).unwrap();
        settle_operation(&conn, &env.runtime_id, "created", false).unwrap();
        bind_runtime(&conn, &env.runtime_id, "/repo/test", 1, 1).unwrap();
        assert!(verified_runtime_for_encargo(&conn, 9).is_err());
        conn.execute(
            "UPDATE sandbox_ownership SET policy_verified=1, checked_at=unixepoch(),
             external_id='42996df5-5b4c-4a33-a31c-c0d0c5769804', base_sha='0000000000000000000000000000000000000000'",
            [],
        ).unwrap();
        let rt = verified_runtime_for_encargo(&conn, 9).unwrap();
        assert_eq!(rt.provider, "claude");
        assert_eq!(rt.runtime_id, env.runtime_id);
        // Un runtime shell nunca satisface el contrato de agente claude.
        conn.execute("UPDATE sandbox_ownership SET provider='shell'", []).unwrap();
        assert!(verified_runtime_for_encargo(&conn, 9).is_err());
    }

    #[test]
    fn claude_exec_command_rejects_shell_runtime_and_builds_sbx_exec_stdin() {
        let mut rt = VerifiedSandboxRuntime {
            runtime_id: "filigranas-test".into(),
            workspace_id: "ws:1".into(),
            guest_checkout: "/home/agent/work".into(),
            base_sha: "0".repeat(40),
            guest_base_sha: "a".repeat(40),
            external_id: "42996df5-5b4c-4a33-a31c-c0d0c5769804".into(),
            provider: "shell".into(),
        };
        assert!(claude_exec_command(&rt, &["-p".into()]).is_err());
        rt.provider = "claude".into();
        let cmd = claude_exec_command(&rt, &["-p".into(), "--verbose".into()]).unwrap();
        let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(
            args,
            vec!["--no-input", "exec", "-i", "--workdir", "/home/agent/work", "--", "filigranas-test", "claude", "-p", "--verbose"]
        );
        rt.guest_checkout = "/etc/passwd".into();
        assert!(claude_exec_command(&rt, &["-p".into()]).is_err());
        // terminate_sandbox_agent rechaza IDs inválidos o UUID malformado sin invocar sbx.
        assert!(terminate_sandbox_agent("--all", "42996df5-5b4c-4a33-a31c-c0d0c5769804").is_err());
        assert!(terminate_sandbox_agent("filigranas-test", "not-a-uuid").is_err());
    }

    #[test]
    fn diff_export_validation_and_patch_application_reject_secrets_symlinks_and_dirty_worktree() {
        assert_eq!(validate_diff_paths(" M src/lib.rs\0?? notes.txt\0").unwrap(), vec!["src/lib.rs", "notes.txt"]);
        for bad in ["?? .env\0", "?? .ssh/id_rsa\0", " M ../escape.txt\0", "?? .git/config\0", " M /etc/hosts\0"] {
            assert!(validate_diff_paths(bad).is_err(), "debe rechazar {bad}");
        }
        let dir = std::env::temp_dir().join(format!("filigranas-diff-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        git_output(&dir, &["init", "-b", "main"]).unwrap();
        std::fs::write(dir.join("hello.txt"), "before\n").unwrap();
        git_output(&dir, &["add", "hello.txt"]).unwrap();
        git_output(&dir, &["-c", "user.name=Test", "-c", "user.email=t@e.invalid", "commit", "-m", "base"]).unwrap();
        let base_sha = String::from_utf8(git_output(&dir, &["rev-parse", "HEAD"]).unwrap()).unwrap();
        let base_sha = base_sha.trim();

        let symlink_patch = b"diff --git a/l b/l\nnew file mode 120000\nindex 0000000..1111111\n--- /dev/null\n+++ b/l\n@@ -0,0 +1 @@\n+/etc/passwd\n";
        assert!(apply_validated_patch(&dir, base_sha, symlink_patch).unwrap_err().starts_with("sandbox_diff_symlink_forbidden"));

        let submodule_patch = b"diff --git a/sub b/sub\nnew file mode 160000\nindex 0000000..1111111\n--- /dev/null\n+++ b/sub\n@@ -0,0 +1 @@\n+Subproject commit 1111111111111111111111111111111111111111\n";
        assert!(apply_validated_patch(&dir, base_sha, submodule_patch).unwrap_err().starts_with("sandbox_diff_submodule_forbidden"));

        // Validación en el host vía `git apply --numstat -z`: rechaza rutas sensibles o .git aunque vengan en un patch crudo.
        let env_patch = b"diff --git a/.env b/.env\nnew file mode 100644\n--- /dev/null\n+++ b/.env\n@@ -0,0 +1 @@\n+SECRET=1\n";
        assert!(apply_validated_patch(&dir, base_sha, env_patch).is_err());
        let git_patch = b"diff --git a/.git/config b/.git/config\nnew file mode 100644\n--- /dev/null\n+++ b/.git/config\n@@ -0,0 +1 @@\n+x\n";
        assert!(apply_validated_patch(&dir, base_sha, git_patch).is_err());

        let valid_patch = b"diff --git a/hello.txt b/hello.txt\n--- a/hello.txt\n+++ b/hello.txt\n@@ -1 +1 @@\n-before\n+after\n";
        let (applied, files) = apply_validated_patch(&dir, base_sha, valid_patch).unwrap();
        assert!(applied);
        assert_eq!(files, vec!["hello.txt"]);
        assert_eq!(std::fs::read_to_string(dir.join("hello.txt")).unwrap(), "after\n");
        // Segundo intento sobre worktree sucio debe fallar cerrado.
        assert!(apply_validated_patch(&dir, base_sha, valid_patch).unwrap_err().starts_with("sandbox_host_worktree_dirty"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "requires local sbx v0.55.0; zero API quota"]
    fn real_sbx_claude_policy_and_diff_lifecycle() { claude_lifecycle(false); }

    /// Preparada, no ejecutada: el usuario no autoriza gasto. Se lanza con `ensayo.mjs turno-sbx`.
    #[test]
    #[ignore = "GASTA CUOTA: exige FILIGRANAS_PAID_TURN y un secreto anthropic en sbx"]
    fn real_sbx_claude_single_paid_turn() {
        assert_eq!(std::env::var("FILIGRANAS_PAID_TURN").as_deref(), Ok("AUTORIZO EL GASTO"), "gasto no autorizado");
        assert!(std::env::var_os("CI").is_none(), "nunca en CI");
        claude_lifecycle(true);
    }

    /// Borra la microVM propia aunque falle una comprobación.
    struct RemoveOnPanic(String);
    impl Drop for RemoveOnPanic {
        fn drop(&mut self) {
            if std::thread::panicking() { let _ = run_sbx("sbx", &["--no-input".into(), "rm".into(), "--force".into(), self.0.clone()]); }
        }
    }

    fn claude_lifecycle(paid_turn: bool) {
        let root = std::env::temp_dir().join(format!("filigranas-h41-claude-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&root).unwrap();
        println!("EVIDENCE_DIRECTORY={} (synthetic worktree; real sbx claude microVM; zero API quota)", root.display());
        let conn = crate::db::open(&root.join("ownership.db")).unwrap();
        let diag = detect_host_sandbox();
        assert!(diag.available, "{}", diag.reason);
        let host = crate::db::host_id(&conn).unwrap();
        let env = register_sandbox_for_provider(&conn, &diag, &host, &root.to_string_lossy(), "ws:1", &[], "claude").unwrap();
        println!("RESERVED_CLAUDE_RUNTIME={}", env.runtime_id);
        let _cleanup = RemoveOnPanic(env.runtime_id.clone());

        let args = build_create_args_for_provider(&env.runtime_id, "", &[], "claude");
        let (code, out, error) = run_sbx_with_timeout("sbx", &args, Duration::from_secs(300)).unwrap();
        assert_eq!(code, 0, "{error}");
        println!("CREATE={}", out.trim());

        let inspected = sbx_json(&["inspect", &env.runtime_id, "--json"]).unwrap();
        let external_id = validate_inspection_for_provider(&env.runtime_id, &inspected, "claude").unwrap();
        conn.execute("UPDATE sandbox_ownership SET external_id=?2 WHERE runtime_id=?1", params![env.runtime_id, external_id]).unwrap();

        let repo = root.join("worktree");
        std::fs::create_dir(&repo).unwrap();
        git_output(&repo, &["init", "-b", "main"]).unwrap();
        std::fs::write(repo.join("app.txt"), "line1\n").unwrap();
        git_output(&repo, &["add", "app.txt"]).unwrap();
        git_output(&repo, &["-c", "user.name=Test", "-c", "user.email=t@e.invalid", "commit", "-m", "base"]).unwrap();
        let sha = String::from_utf8(git_output(&repo, &["rev-parse", "HEAD"]).unwrap()).unwrap();
        let sha = sha.trim().to_string();

        let staged = stage_revision(&repo, &sha).unwrap();
        let guest = format!("/home/agent/{}", staged.0.file_name().unwrap().to_string_lossy());
        let mut runtime = VerifiedSandboxRuntime {
            runtime_id: env.runtime_id.clone(),
            workspace_id: env.workspace_id.clone(),
            guest_checkout: guest.clone(),
            base_sha: sha.clone(),
            guest_base_sha: String::new(),
            external_id,
            provider: "claude".into(),
        };
        probe_runtime(&runtime).unwrap();
        println!("CLAUDE_ISOLATION_POLICY=verified");

        // Verificar política efectiva en el daemon real: solo api.anthropic.com:443 TCP permitido.
        let (c_allow, raw_allow, _) = run_sbx("sbx", &[
            "--no-input".into(), "policy".into(), "check".into(), "network".into(),
            "--sandbox".into(), env.runtime_id.clone(), "--protocol".into(), "tcp".into(), "--json".into(), "api.anthropic.com:443".into(),
        ]).unwrap();
        let v_allow: serde_json::Value = serde_json::from_str(&raw_allow).unwrap();
        assert_eq!(c_allow, 0);
        assert_eq!(v_allow["allowed"], true);
        println!("POLICY_CHECK_ANTHROPIC_TCP=allowed");

        for (proto, host_port) in [
            ("tcp", "example.com:443"),
            ("tcp", "deb.debian.org:80"),
            ("tcp", "downloads.claude.ai:443"),
            ("udp", "api.anthropic.com:443"),
        ] {
            let (c_deny, raw_deny, _) = run_sbx("sbx", &[
                "--no-input".into(), "policy".into(), "check".into(), "network".into(),
                "--sandbox".into(), env.runtime_id.clone(), "--protocol".into(), proto.into(), "--json".into(), host_port.into(),
            ]).unwrap();
            let v_deny: serde_json::Value = serde_json::from_str(&raw_deny).unwrap();
            assert_eq!(c_deny, 1, "debe denegar {proto} {host_port}");
            assert_eq!(v_deny["allowed"], false, "debe denegar {proto} {host_port}");
            println!("POLICY_CHECK_{}_{}=denied", proto.to_uppercase(), host_port);
        }

        // Importar revisión exacta + baseline Git efímero dentro de la microVM.
        let (code, _, error) = run_sbx("sbx", &["--no-input".into(), "cp".into(), staged.0.to_string_lossy().into_owned(), format!("{}:{guest}", env.runtime_id)]).unwrap();
        assert_eq!(code, 0, "{error}");
        import_permissions(&env.runtime_id, &guest, &staged).unwrap();
        let (code, _, error) = run_sbx("sbx", &["--no-input".into(), "exec".into(), "--workdir".into(), guest.clone(), "--".into(), env.runtime_id.clone(), "sha256sum".into(), "-c".into(), ".filigranas-manifest".into()]).unwrap();
        assert_eq!(code, 0, "{error}");
        runtime.guest_base_sha = init_guest_git_baseline(&env.runtime_id, &guest).unwrap();

        // Ejecutar `claude --version` mediante el constructor real `claude_exec_command`.
        let mut cmd = claude_exec_command(&runtime, &["--version".into()]).unwrap();
        let out = cmd.output().unwrap();
        assert!(out.status.success(), "claude --version fallo: {}", String::from_utf8_lossy(&out.stderr));
        let claude_ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
        assert!(claude_ver.contains("Claude Code"), "{claude_ver}");
        println!("GUEST_CLAUDE_VERSION={claude_ver}");

        if paid_turn {
            let args = ["-p", "Responde solo: OK", "--model", "haiku", "--max-turns", "1", "--max-budget-usd", "0.05", "--tools", "", "--output-format", "json"];
            let mut cmd = claude_exec_command(&runtime, &args.map(String::from)).unwrap();
            let mut child = cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn().unwrap();
            let deadline = std::time::Instant::now() + Duration::from_secs(120);
            while child.try_wait().unwrap().is_none() {
                if std::time::Instant::now() > deadline { let _ = child.kill(); panic!("el turno no terminó en 120 s"); }
                std::thread::sleep(Duration::from_millis(200));
            }
            let result: serde_json::Value = serde_json::from_slice(&child.wait_with_output().unwrap().stdout).expect("respuesta JSON de Claude");
            println!("PAID_TURN error={} turns={} cost_usd={}", result["is_error"], result["num_turns"], result["total_cost_usd"]);
            assert_eq!(result["is_error"], false);
            assert_eq!(result["num_turns"], 1);
        }

        // Simular edición dentro de la microVM y exportar el diff revisable de vuelta al worktree del host.
        let (code, _, error) = run_sbx("sbx", &[
            "--no-input".into(), "exec".into(), "--workdir".into(), guest.clone(), "--".into(), env.runtime_id.clone(),
            "sh".into(), "-c".into(), "printf 'line1\\nline2-from-microvm\\n' > app.txt && printf 'new-file\\n' > added.txt".into(),
        ]).unwrap();
        assert_eq!(code, 0, "{error}");
        let export = export_diff_from_runtime(&runtime, &repo).unwrap();
        assert!(export.applied);
        assert_eq!(export.files_changed.len(), 2);
        assert_eq!(std::fs::read_to_string(repo.join("app.txt")).unwrap(), "line1\nline2-from-microvm\n");
        assert_eq!(std::fs::read_to_string(repo.join("added.txt")).unwrap(), "new-file\n");
        let host_diff = String::from_utf8(git_output(&repo, &["diff"]).unwrap()).unwrap();
        assert!(host_diff.contains("+line2-from-microvm"));
        println!("EXPORTED_DIFF_FILES={:?} PATCH_BYTES={}", export.files_changed, export.patch_bytes);

        // Limpieza exclusiva de la identidad propia.
        settle_operation(&conn, &env.runtime_id, "created", false).unwrap();
        begin_stop(&conn, &env.runtime_id).unwrap();
        let (code, _, _) = run_sbx("sbx", &["--no-input".into(), "stop".into(), env.runtime_id.clone()]).unwrap();
        assert_eq!(code, 0);
        settle_operation(&conn, &env.runtime_id, "stopped", false).unwrap();
        authorize_removal(&conn, &env.runtime_id, true).unwrap();
        let (code, _, _) = run_sbx("sbx", &["--no-input".into(), "rm".into(), "--force".into(), env.runtime_id.clone()]).unwrap();
        assert_eq!(code, 0);
        let (code, names, _) = run_sbx("sbx", &["--no-input".into(), "ls".into(), "--quiet".into()]).unwrap();
        assert_eq!(code, 0);
        assert!(reconcile_absence(&conn, &env.runtime_id, &names).unwrap());
        println!("REMOVED_AND_VERIFIED=absent");
    }

    #[test]
    fn certified_sbx_version_accepts_v055_patches_and_fails_closed_otherwise() {
        assert!(is_certified_sbx_tag("v0.55.0"));
        assert!(is_certified_sbx_tag("v0.55.2"));
        assert!(is_certified_sbx_tag("v0.55.12"));
        assert!(is_certified_sbx_version("sbx version v0.55.2 08e84cf2 (build 1)"));

        assert!(!is_certified_sbx_tag(""));
        assert!(!is_certified_sbx_tag("v0.55."));
        assert!(!is_certified_sbx_tag("v0.54.9"));
        assert!(!is_certified_sbx_tag("v0.56.0"));
        assert!(!is_certified_sbx_tag("v0.55.2-dirty"));
        assert!(!is_certified_sbx_tag("0.55.2"));
        assert!(!is_certified_sbx_version("sbx version v0.56.0 abcdef"));
    }
}

#[cfg(test)]
#[path = "../tests/contenedores_rf21/sandbox.rs"]
mod contenedores_rf21_sandbox;
