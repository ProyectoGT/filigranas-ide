//! Integración Dokploy: vinculación por IDs estables, gate de producción y rollback seguro (DP-01..04).
use std::io::Write;
use std::process::Stdio;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS dokploy_links (
           id                   INTEGER PRIMARY KEY,
           project              TEXT NOT NULL,
           environment          TEXT NOT NULL CHECK(environment IN ('staging','production')),
           app_id               TEXT NOT NULL,
           endpoint_url         TEXT NOT NULL,
           auto_deploy_detected INTEGER NOT NULL DEFAULT 0,
           created_at           INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, environment)
         );
         CREATE TABLE IF NOT EXISTS dokploy_deployments (
           id                       INTEGER PRIMARY KEY,
           link_id                  INTEGER NOT NULL REFERENCES dokploy_links(id) ON DELETE CASCADE,
           revision_sha             TEXT NOT NULL,
           image_digest             TEXT,
           action                   TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           status                   TEXT NOT NULL DEFAULT 'planned'
                                    CHECK(status IN ('planned','running','verified','failed','uncertain')),
           production_gate_approved INTEGER NOT NULL DEFAULT 0,
           provider_deployment_id   TEXT,
           created_at               INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE TABLE IF NOT EXISTS dokploy_approvals (
           token_hash   TEXT PRIMARY KEY,
           link_id      INTEGER NOT NULL REFERENCES dokploy_links(id) ON DELETE CASCADE,
           action       TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           revision_sha TEXT NOT NULL,
           expires_at   INTEGER NOT NULL,
           consumed_at  INTEGER
         );",
    )?;
    crate::db::add_columns(
        conn,
        "dokploy_approvals",
        &[
            ("target_app_id", "TEXT NOT NULL DEFAULT ''"),
            ("target_endpoint_url", "TEXT NOT NULL DEFAULT ''"),
            ("target_environment", "TEXT NOT NULL DEFAULT ''"),
        ],
    )?;
    crate::db::add_columns(
        conn,
        "dokploy_deployments",
        &[
            ("provider_deployment_id", "TEXT"),
            ("target_app_id", "TEXT NOT NULL DEFAULT ''"),
            ("target_endpoint_url", "TEXT NOT NULL DEFAULT ''"),
            ("target_environment", "TEXT NOT NULL DEFAULT ''"),
        ],
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DokployLink {
    pub id: i64,
    pub project: String,
    pub environment: String,
    pub app_id: String,
    pub endpoint_url: String,
    pub auto_deploy_detected: bool,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DokployDeployment {
    pub id: i64,
    pub link_id: i64,
    pub revision_sha: String,
    pub image_digest: Option<String>,
    pub action: String,
    pub status: String,
    pub production_gate_approved: bool,
    pub provider_deployment_id: Option<String>,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DokployApprovalGrant {
    pub token: String,
    pub link_id: i64,
    pub action: String,
    pub revision_sha: String,
    pub expires_at: i64,
}

fn sha256_hex(input: &str) -> String {
    let mut h = Sha256::new();
    h.update(input.as_bytes());
    format!("{:x}", h.finalize())
}

/// Emite un token de aprobación de un solo uso ligado al destino inmutable
/// `(link_id, app_id, endpoint_url, environment, action, revision_sha)` (DP-02/DP-04).
pub fn grant_dokploy_approval(
    conn: &Connection,
    link_id: i64,
    action: &str,
    revision_sha: &str,
    ttl_secs: i64,
) -> CmdResult<DokployApprovalGrant> {
    let link = read_link(conn, link_id)?;
    if !matches!(action, "deploy" | "rollback") {
        return Err("acción Dokploy no válida (deploy o rollback)".into());
    }
    let sha = revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("revisionSha inválida para aprobación Dokploy".into());
    }
    let ttl = ttl_secs.clamp(10, 300);
    let now: i64 = conn.query_row("SELECT unixepoch()", [], |r| r.get(0)).map_err(err)?;
    let expires_at = now + ttl;
    let token = format!("dkapp-{}", uuid::Uuid::new_v4());
    let hash = sha256_hex(&token);
    conn.execute(
        "INSERT INTO dokploy_approvals(token_hash, link_id, action, revision_sha, target_app_id, target_endpoint_url, target_environment, expires_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![hash, link_id, action, sha, link.app_id, link.endpoint_url, link.environment, expires_at],
    )
    .map_err(err)?;
    Ok(DokployApprovalGrant {
        token,
        link_id,
        action: action.into(),
        revision_sha: sha.into(),
        expires_at,
    })
}

fn consume_dokploy_approval(
    conn: &Connection,
    link: &DokployLink,
    action: &str,
    revision_sha: &str,
    raw_token: Option<&str>,
    err_prefix: &str,
) -> CmdResult<()> {
    let tok = raw_token
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .ok_or_else(|| format!("{err_prefix}: se requiere token de aprobación emitido por el backend"))?;
    let hash = sha256_hex(tok);
    // Comprobar primero si el token existe para este link pero el destino (app_id/endpoint/environment) mutó.
    let target_row: Option<(String, String, String)> = conn
        .query_row(
            "SELECT target_app_id, target_endpoint_url, target_environment FROM dokploy_approvals
             WHERE token_hash = ?1 AND link_id = ?2 AND action = ?3 AND revision_sha = ?4
               AND consumed_at IS NULL AND expires_at >= unixepoch()",
            params![hash, link.id, action, revision_sha],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?;
    if let Some((t_app, t_url, t_env)) = target_row {
        if t_app != link.app_id || t_url != link.endpoint_url || t_env != link.environment {
            return Err(format!(
                "dokploy_target_mutated: el destino cambió tras aprobar (esperado {t_app}@{t_url} [{t_env}], actual {}@{} [{}])",
                link.app_id, link.endpoint_url, link.environment
            ));
        }
    }
    let consumed = conn
        .execute(
            "UPDATE dokploy_approvals SET consumed_at = unixepoch()
             WHERE token_hash = ?1 AND link_id = ?2 AND action = ?3 AND revision_sha = ?4
               AND target_app_id = ?5 AND target_endpoint_url = ?6 AND target_environment = ?7
               AND consumed_at IS NULL AND expires_at >= unixepoch()",
            params![hash, link.id, action, revision_sha, link.app_id, link.endpoint_url, link.environment],
        )
        .map_err(err)?;
    if consumed != 1 {
        return Err(format!(
            "{err_prefix}: token de aprobación inválido, caducado, ya consumido o fuera de ámbito"
        ));
    }
    Ok(())
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LinkDokployInput {
    pub project: String,
    pub environment: String,
    pub app_id: String,
    pub endpoint_url: String,
    pub auto_deploy_detected: Option<bool>,
}

fn read_link(conn: &Connection, id: i64) -> CmdResult<DokployLink> {
    conn.query_row(
        "SELECT id, project, environment, app_id, endpoint_url, auto_deploy_detected, created_at
         FROM dokploy_links WHERE id = ?1",
        [id],
        |r| {
            Ok(DokployLink {
                id: r.get(0)?,
                project: r.get(1)?,
                environment: r.get(2)?,
                app_id: r.get(3)?,
                endpoint_url: r.get(4)?,
                auto_deploy_detected: r.get::<_, i64>(5)? != 0,
                created_at: r.get(6)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "vínculo Dokploy no encontrado".into())
}

fn is_forbidden_dokploy_ip(ip: std::net::IpAddr, allow_loopback: bool) -> bool {
    use std::net::{IpAddr, Ipv4Addr};
    let forbidden_v4 = |v4: Ipv4Addr| -> bool {
        let o = v4.octets();
        (!allow_loopback && v4.is_loopback())
            || v4.is_link_local()
            || v4.is_unspecified()
            || v4.is_broadcast()
            || v4.is_multicast()
            || (o == [100, 100, 100, 200])
    };
    match ip {
        IpAddr::V4(v4) => forbidden_v4(v4),
        IpAddr::V6(v6) => {
            let seg0 = v6.segments()[0];
            let is_link_local = (seg0 & 0xffc0) == 0xfe80;
            let is_ula = (seg0 & 0xfe00) == 0xfc00;
            (!allow_loopback && v6.is_loopback())
                || v6.is_unspecified()
                || v6.is_multicast()
                || is_link_local
                || is_ula
                || v6.to_ipv4_mapped().is_some_and(forbidden_v4)
        }
    }
}

/// Valida URLs de Dokploy contra SSRF, metadatos cloud, IPv4-mapped IPv6, IPs numéricas
/// decimales/octales/hex, `file://`, inyección de flags en `curl` y HTTP remoto (H0 / HALL-056).
/// Exige `https://` salvo loopback explícito (`http://127.0.0.1` / `http://localhost` / `http://[::1]`).
pub(crate) fn validate_dokploy_url(raw: &str) -> Result<String, String> {
    use std::net::{IpAddr, Ipv4Addr};
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.bytes().any(|b| b <= 0x20 || b == 0x7f)
        || trimmed.contains('@')
        || trimmed.contains("..")
    {
        return Err("dokploy_invalid_url: URL malformada o con caracteres prohibidos".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    let (is_https, rest) = if let Some(r) = lower.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = lower.strip_prefix("http://") {
        (false, r)
    } else {
        return Err("dokploy_invalid_url: solo se permite https:// (o http:// en loopback local)".into());
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return Err("dokploy_invalid_url: host vacío".into());
    }
    let host_raw = if authority.starts_with('[') {
        authority.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        authority.split(':').next().unwrap_or("")
    };
    let host = host_raw.trim_end_matches('.');
    if host.is_empty() {
        return Err("dokploy_invalid_url: host vacío".into());
    }
    let is_loopback = matches!(host, "127.0.0.1" | "localhost" | "::1");
    if !is_https && !is_loopback {
        return Err("dokploy_tls_required: endpointUrl/healthUrl remoto exige https://".into());
    }
    // Bloquear nombres de metadatos cloud conocidos (incluyendo con punto final FQDN ya recortado).
    if host == "metadata.google.internal" || host == "metadata" {
        return Err("dokploy_ssrf_blocked: host de metadatos prohibido".into());
    }
    // Rechazar formatos de IP numéricos ambiguos (decimal `2852039166`, octal `0251...`, hex `0xa9fe...`).
    let looks_numeric_obfuscated = host.split('.').all(|seg| {
        !seg.is_empty()
            && (seg.bytes().all(|b| b.is_ascii_digit())
                || seg.strip_prefix("0x").is_some_and(|h| !h.is_empty() && h.bytes().all(|b| b.is_ascii_hexdigit())))
    });
    if looks_numeric_obfuscated {
        let canonical_v4 = host.parse::<Ipv4Addr>().ok();
        let has_leading_zero = host.split('.').any(|seg| seg.len() > 1 && seg.starts_with('0'));
        if canonical_v4.is_none() || has_leading_zero {
            return Err("dokploy_ssrf_blocked: formato de dirección IP ofuscado prohibido".into());
        }
    }
    // Parseo estricto de IpAddr (IPv4, IPv6 e IPv4-mapped IPv6 como ::ffff:169.254.169.254).
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_forbidden_dokploy_ip(ip, is_loopback) {
            return Err("dokploy_ssrf_blocked: dirección IP de metadatos, enlace local o reservada prohibida".into());
        }
    }
    Ok(trimmed.to_string())
}

/// Resuelve DNS antes de invocar `curl`, valida TODAS las IPs resueltas contra SSRF y devuelve
/// un argumento `--resolve host:port:ip` para fijar la IP validada e impedir *DNS rebinding* (H0).
pub(crate) fn resolve_and_pin_dokploy_url(raw: &str) -> Result<(String, Option<String>), String> {
    use std::net::{IpAddr, ToSocketAddrs};
    let safe_url = validate_dokploy_url(raw)?;
    let lower = safe_url.to_ascii_lowercase();
    let (default_port, rest) = if let Some(r) = lower.strip_prefix("https://") {
        (443u16, r)
    } else if let Some(r) = lower.strip_prefix("http://") {
        (80u16, r)
    } else {
        return Err("dokploy_invalid_url: esquema no permitido".into());
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let (host_raw, port) = if let Some(after_open) = authority.strip_prefix('[') {
        let Some((h, tail)) = after_open.split_once(']') else {
            return Err("dokploy_invalid_url: IPv6 sin cierre".into());
        };
        let p = match tail.strip_prefix(':') {
            Some(ps) => ps.parse::<u16>().map_err(|_| "dokploy_invalid_url: puerto inválido".to_string())?,
            None => default_port,
        };
        (h, p)
    } else if let Some((h, ps)) = authority.rsplit_once(':') {
        let p = ps.parse::<u16>().map_err(|_| "dokploy_invalid_url: puerto inválido".to_string())?;
        (h, p)
    } else {
        (authority, default_port)
    };
    let host = host_raw.trim_end_matches('.');
    // Si ya es una IP literal, fue validada en `validate_dokploy_url` y no hay resolución DNS.
    if host.parse::<IpAddr>().is_ok() {
        return Ok((safe_url, None));
    }
    let allow_loopback = host == "localhost";
    let addrs: Vec<IpAddr> = (host, port)
        .to_socket_addrs()
        .map_err(|e| format!("dokploy_dns_error: no se pudo resolver '{host}': {e}"))?
        .map(|sa| sa.ip())
        .collect();
    if addrs.is_empty() {
        return Err(format!("dokploy_dns_error: '{host}' no resolvió ninguna dirección IP"));
    }
    for &ip in &addrs {
        if is_forbidden_dokploy_ip(ip, allow_loopback) {
            return Err(format!(
                "dokploy_ssrf_dns_blocked: '{host}' resolvió a una IP prohibida ({ip})"
            ));
        }
    }
    let pinned = match addrs[0] {
        IpAddr::V4(v4) => format!("{host}:{port}:{v4}"),
        IpAddr::V6(v6) => format!("{host}:{port}:[{v6}]"),
    };
    Ok((safe_url, Some(pinned)))
}

fn validate_dokploy_app_id(raw: &str) -> Result<String, String> {
    let id = raw.trim();
    if id.is_empty()
        || id.len() > 128
        || id.contains("..")
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err("dokploy_invalid_app_id: appId contiene caracteres no permitidos".into());
    }
    Ok(id.to_string())
}

pub fn save_link(conn: &Connection, resolved_project: &str, input: LinkDokployInput) -> CmdResult<DokployLink> {
    if !matches!(input.environment.as_str(), "staging" | "production") {
        return Err("entorno Dokploy no válido (usa staging o production)".into());
    }
    let app_id = validate_dokploy_app_id(&input.app_id)?;
    let url = validate_dokploy_url(&input.endpoint_url)?;
    let auto_dep = i64::from(input.auto_deploy_detected.unwrap_or(false));
    conn.execute(
        "INSERT INTO dokploy_links(project, environment, app_id, endpoint_url, auto_deploy_detected)
         VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(project, environment) DO UPDATE
           SET app_id = excluded.app_id, endpoint_url = excluded.endpoint_url, auto_deploy_detected = excluded.auto_deploy_detected",
        params![resolved_project, input.environment, app_id, url, auto_dep],
    )
    .map_err(err)?;
    let id: i64 = conn
        .query_row(
            "SELECT id FROM dokploy_links WHERE project = ?1 AND environment = ?2",
            params![resolved_project, input.environment],
            |r| r.get(0),
        )
        .map_err(err)?;
    read_link(conn, id)
}

/// Planifica un despliegue verificable exigiendo token de aprobación backend para producción (DP-02).
/// Nunca confía únicamente en booleanos enviados por el frontend.
pub fn plan_deploy(
    conn: &Connection,
    link_id: i64,
    revision_sha: &str,
    image_digest: Option<&str>,
    approval_token: Option<&str>,
) -> CmdResult<DokployDeployment> {
    let link = read_link(conn, link_id)?;
    let sha = revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("revisionSha inválida para despliegue".into());
    }
    let prod_approved = if link.environment == "production" {
        consume_dokploy_approval(conn, &link, "deploy", sha, approval_token, "dokploy_production_gate_required")?;
        true
    } else {
        false
    };
    conn.execute(
        "INSERT INTO dokploy_deployments(link_id, revision_sha, image_digest, action, status, production_gate_approved, target_app_id, target_endpoint_url, target_environment)
         VALUES(?1, ?2, ?3, 'deploy', 'planned', ?4, ?5, ?6, ?7)",
        params![link_id, sha, image_digest, i64::from(prod_approved), link.app_id, link.endpoint_url, link.environment],
    )
    .map_err(err)?;
    read_deployment(conn, conn.last_insert_rowid())
}

/// Planifica un rollback con token de aprobación backend separado; nunca permite restaurar DB/volúmenes automáticamente (DP-04).
pub fn plan_rollback(
    conn: &Connection,
    link_id: i64,
    target_revision_sha: &str,
    approval_token: Option<&str>,
    restore_db_or_volumes: bool,
) -> CmdResult<DokployDeployment> {
    let link = read_link(conn, link_id)?;
    if restore_db_or_volumes {
        return Err("dokploy_db_restore_forbidden: nunca se restauran bases de datos o volúmenes automáticamente".into());
    }
    let sha = target_revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("targetRevisionSha inválida para rollback".into());
    }
    consume_dokploy_approval(conn, &link, "rollback", sha, approval_token, "dokploy_rollback_auth_required")?;
    conn.execute(
        "INSERT INTO dokploy_deployments(link_id, revision_sha, action, status, production_gate_approved, target_app_id, target_endpoint_url, target_environment)
         VALUES(?1, ?2, 'rollback', 'planned', 1, ?3, ?4, ?5)",
        params![link_id, sha, link.app_id, link.endpoint_url, link.environment],
    )
    .map_err(err)?;
    read_deployment(conn, conn.last_insert_rowid())
}

fn curl_escape_checked(value: &str) -> Result<String, String> {
    if value.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
        return Err("dokploy_invalid_header_value: caracteres de control prohibidos".into());
    }
    Ok(value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn curl_post_json(url: &str, api_key: &str, body_json: &str) -> Result<(u16, String), String> {
    let (safe_url, pinned_resolve) = resolve_and_pin_dokploy_url(url)?;
    let proto_arg = if safe_url.to_ascii_lowercase().starts_with("https://") { "=https" } else { "=http,https" };
    let escaped_key = curl_escape_checked(api_key)?;
    let escaped_body = curl_escape_checked(body_json)?;
    let mut cmd = crate::system_curl::command();
    cmd.args([
        "--disable",
        "-sS",
        "--max-time",
        "20",
        "--proto",
        proto_arg,
        "--proto-redir",
        "=https",
        "--noproxy",
        "*",
        "-X",
        "POST",
        "-K",
        "-",
        "-w",
        "\n%{http_code}",
    ]);
    if let Some(res) = pinned_resolve.as_deref() {
        cmd.args(["--resolve", res]);
    }
    let mut child = cmd
        .args(["--url", &safe_url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let cfg = format!(
            "header = \"x-api-key: {escaped_key}\"\nheader = \"Content-Type: application/json\"\ndata-raw = \"{escaped_body}\"\n",
        );
        stdin
            .write_all(cfg.as_bytes())
            .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("dokploy_transport_error: {stderr}"));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (body, code_str) = raw
        .rsplit_once('\n')
        .ok_or_else(|| "dokploy_transport_error: respuesta HTTP incompleta".to_string())?;
    let code: u16 = code_str
        .trim()
        .parse()
        .map_err(|_| "dokploy_transport_error: código HTTP inválido".to_string())?;
    Ok((code, body.to_string()))
}

fn curl_get_health(url: &str) -> Result<u16, String> {
    let (safe_url, pinned_resolve) = resolve_and_pin_dokploy_url(url)?;
    let proto_arg = if safe_url.to_ascii_lowercase().starts_with("https://") { "=https" } else { "=http,https" };
    let mut cmd = crate::system_curl::command();
    cmd.args([
        "--disable",
        "-sS",
        "--max-time",
        "15",
        "--proto",
        proto_arg,
        "--proto-redir",
        "=https",
        "--noproxy",
        "*",
        "-w",
        "\n%{http_code}",
    ]);
    if let Some(res) = pinned_resolve.as_deref() {
        cmd.args(["--resolve", res]);
    }
    let out = cmd
        .args(["--url", &safe_url])
        .output()
        .map_err(|e| format!("dokploy_health_transport_error: {e}"))?;
    if !out.status.success() {
        return Err("dokploy_health_transport_error".into());
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (_, code_str) = raw
        .rsplit_once('\n')
        .ok_or_else(|| "dokploy_health_invalid_status".to_string())?;
    code_str
        .trim()
        .parse::<u16>()
        .map_err(|_| "dokploy_health_invalid_status".into())
}

fn curl_get_json_authed(url: &str, api_key: &str) -> Result<(u16, String), String> {
    let (safe_url, pinned_resolve) = resolve_and_pin_dokploy_url(url)?;
    let proto_arg = if safe_url.to_ascii_lowercase().starts_with("https://") { "=https" } else { "=http,https" };
    let mut cmd = crate::system_curl::command();
    cmd.args([
        "--disable",
        "-sS",
        "--max-time",
        "20",
        "--proto",
        proto_arg,
        "--proto-redir",
        "=https",
        "--noproxy",
        "*",
        "-X",
        "GET",
        "-K",
        "-",
        "-w",
        "\n%{http_code}",
    ]);
    if let Some(res) = pinned_resolve.as_deref() {
        cmd.args(["--resolve", res]);
    }
    let mut child = cmd
        .args(["--url", &safe_url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let escaped_key = curl_escape_checked(api_key)?;
        let cfg = format!("header = \"x-api-key: {escaped_key}\"\n");
        stdin
            .write_all(cfg.as_bytes())
            .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("dokploy_transport_error: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("dokploy_transport_error: {stderr}"));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (body, code_str) = raw
        .rsplit_once('\n')
        .ok_or_else(|| "dokploy_transport_error: respuesta HTTP incompleta".to_string())?;
    let code: u16 = code_str
        .trim()
        .parse()
        .map_err(|_| "dokploy_transport_error: código HTTP inválido".to_string())?;
    Ok((code, body.to_string()))
}

/// Dispara un despliegue o rollback planificado contra la API real de Dokploy (DP-02..04).
/// Una respuesta HTTP 2xx solo confirma aceptación (`running`); NUNCA marca `verified`
/// hasta comprobar la finalización efectiva, el estado del servicio y la correspondencia
/// exacta con el SHA/digest autorizado vía `verify_deployment_via_api`.
/// Verifica que el destino del link (`app_id`, `endpoint_url`, `environment`) no haya mutado
/// desde que se creó el plan/despliegue (DP-01..04).
pub fn assert_deployment_target_immutable(conn: &Connection, deployment_id: i64, link: &DokployLink) -> CmdResult<()> {
    let snap: (String, String, String) = conn
        .query_row(
            "SELECT target_app_id, target_endpoint_url, target_environment FROM dokploy_deployments WHERE id = ?1",
            [deployment_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(err)?;
    if !snap.0.is_empty() && (snap.0 != link.app_id || snap.1 != link.endpoint_url || snap.2 != link.environment) {
        return Err(format!(
            "dokploy_target_mutated: el vínculo cambió tras planificar (esperado {}@{} [{}], actual {}@{} [{}])",
            snap.0, snap.1, snap.2, link.app_id, link.endpoint_url, link.environment
        ));
    }
    Ok(())
}

#[cfg(test)]
pub fn execute_deployment_via_api(
    conn: &Connection,
    deployment_id: i64,
    api_token: &str,
) -> CmdResult<DokployDeployment> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("dokploy_api_token_required".into());
    }
    let dep = read_deployment(conn, deployment_id)?;
    if dep.status != "planned" {
        return Err(format!("dokploy_invalid_state: esperado planned, actual {}", dep.status));
    }
    let link = read_link(conn, dep.link_id)?;
    assert_deployment_target_immutable(conn, deployment_id, &link)?;
    if link.environment == "production" && !dep.production_gate_approved {
        return Err("dokploy_production_gate_required: producción exige aprobación explícita separada".into());
    }
    conn.execute(
        "UPDATE dokploy_deployments SET status = 'running' WHERE id = ?1",
        [deployment_id],
    )
    .map_err(err)?;

    let endpoint = format!(
        "{}/api/{}",
        link.endpoint_url.trim_end_matches('/'),
        if dep.action == "rollback" {
            "application.rollback"
        } else {
            "application.deploy"
        }
    );
    let payload = serde_json::json!({
        "applicationId": link.app_id,
        "revisionSha": dep.revision_sha,
        "imageDigest": dep.image_digest,
    })
    .to_string();

    match curl_post_json(&endpoint, token, &payload) {
        Ok((code, body)) if (200..300).contains(&code) => {
            // Correlacionar identificador de despliegue devuelto por Dokploy si viene en la respuesta.
            let provider_dep_id = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|v| {
                    v.get("deploymentId")
                        .or_else(|| v.get("id"))
                        .and_then(|x| x.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                });
            if let Some(pid) = provider_dep_id {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET provider_deployment_id = ?2 WHERE id = ?1",
                    params![deployment_id, pid],
                );
            }
            // Aceptado por Dokploy: permanece en `running` hasta verificación real de estado + SHA/digest.
            read_deployment(conn, deployment_id)
        }
        Ok((code, body)) => {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
                [deployment_id],
            );
            Err(format!("dokploy_api_error (HTTP {code}): {}", body.trim()))
        }
        Err(e) => {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1",
                [deployment_id],
            );
            Err(e)
        }
    }
}

/// Verifica de forma efectiva un despliegue en curso (`running` o `uncertain`):
/// comprueba finalización del despliegue, estado sano del servicio, correspondencia
/// exacta con `revision_sha` (y `image_digest` si fue autorizado) y health check HTTP opcional.
#[cfg(test)]
pub fn verify_deployment_via_api(
    conn: &Connection,
    deployment_id: i64,
    api_token: &str,
    health_url: Option<&str>,
) -> CmdResult<DokployDeployment> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("dokploy_api_token_required".into());
    }
    let dep = read_deployment(conn, deployment_id)?;
    if !matches!(dep.status.as_str(), "running" | "uncertain") {
        return Err(format!(
            "dokploy_verify_invalid_state: esperado running/uncertain, actual {}",
            dep.status
        ));
    }
    let link = read_link(conn, dep.link_id)?;
    assert_deployment_target_immutable(conn, deployment_id, &link)?;
    let status_url = format!(
        "{}/api/application.one?applicationId={}",
        link.endpoint_url.trim_end_matches('/'),
        link.app_id
    );
    let (code, body) = match curl_get_json_authed(&status_url, token) {
        Ok(res) => res,
        Err(e) => {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1",
                [deployment_id],
            );
            return Err(e);
        }
    };
    if !(200..300).contains(&code) {
        let _ = conn.execute(
            "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
            [deployment_id],
        );
        return Err(format!("dokploy_verify_http_error (HTTP {code}): {}", body.trim()));
    }
    let parsed: serde_json::Value = serde_json::from_str(&body)
        .map_err(|_| "dokploy_verify_invalid_json".to_string())?;
    if let Some(expected_dep_id) = dep.provider_deployment_id.as_deref() {
        let observed_dep_id = parsed
            .get("deploymentId")
            .or_else(|| parsed.get("latestDeploymentId"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if observed_dep_id != expected_dep_id {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
                [deployment_id],
            );
            return Err(format!(
                "dokploy_deployment_id_mismatch: esperado {expected_dep_id}, observado '{observed_dep_id}'"
            ));
        }
    }
    let app_status = parsed
        .get("applicationStatus")
        .or_else(|| parsed.get("status"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(app_status.as_str(), "done" | "healthy") {
        return Err(format!("dokploy_verify_not_ready: estado actual '{app_status}'"));
    }
    let observed_sha = parsed
        .get("revisionSha")
        .or_else(|| parsed.get("commitSha"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if observed_sha != dep.revision_sha {
        let _ = conn.execute(
            "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
            [deployment_id],
        );
        return Err(format!(
            "dokploy_revision_mismatch: esperado {}, observado '{}'",
            dep.revision_sha, observed_sha
        ));
    }
    if let Some(expected_digest) = dep.image_digest.as_deref() {
        let observed_digest = parsed
            .get("imageDigest")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if observed_digest != expected_digest {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
                [deployment_id],
            );
            return Err(format!(
                "dokploy_digest_mismatch: esperado {expected_digest}, observado '{observed_digest}'"
            ));
        }
    }
    if let Some(hurl) = health_url {
        match curl_get_health(hurl) {
            Ok(hcode) if (200..300).contains(&hcode) => {}
            Ok(hcode) => {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1",
                    [deployment_id],
                );
                return Err(format!("dokploy_health_failed: HTTP {hcode}"));
            }
            Err(e) => {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1",
                    [deployment_id],
                );
                return Err(e);
            }
        }
    }
    conn.execute(
        "UPDATE dokploy_deployments SET status = 'verified' WHERE id = ?1",
        [deployment_id],
    )
    .map_err(err)?;
    read_deployment(conn, deployment_id)
}

fn read_deployment(conn: &Connection, id: i64) -> CmdResult<DokployDeployment> {
    conn.query_row(
        "SELECT id, link_id, revision_sha, image_digest, action, status, production_gate_approved, provider_deployment_id, created_at
         FROM dokploy_deployments WHERE id = ?1",
        [id],
        |r| {
            Ok(DokployDeployment {
                id: r.get(0)?,
                link_id: r.get(1)?,
                revision_sha: r.get(2)?,
                image_digest: r.get(3)?,
                action: r.get(4)?,
                status: r.get(5)?,
                production_gate_approved: r.get::<_, i64>(6)? != 0,
                provider_deployment_id: r.get(7)?,
                created_at: r.get(8)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "despliegue Dokploy no encontrado".into())
}

#[tauri::command]
pub fn dokploy_approval_grant(
    app: AppHandle,
    link_id: i64,
    action: String,
    revision_sha: String,
    ttl_secs: Option<i64>,
) -> CmdResult<DokployApprovalGrant> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    grant_dokploy_approval(&conn, link_id, &action, &revision_sha, ttl_secs.unwrap_or(120))
}

#[tauri::command]
pub async fn dokploy_deploy_execute(
    app: AppHandle,
    deployment_id: i64,
    api_token: String,
) -> CmdResult<DokployDeployment> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = api_token.trim().to_string();
        if token.is_empty() {
            return Err("dokploy_api_token_required".into());
        }
        // 1. Transición atómica CAS planned -> running y lectura de datos; liberar lock SQLite ANTES del HTTP.
        let (endpoint, payload) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let dep = read_deployment(&conn, deployment_id)?;
            if dep.status != "planned" {
                return Err(format!("dokploy_invalid_state: esperado planned, actual {}", dep.status));
            }
            let link = read_link(&conn, dep.link_id)?;
            assert_deployment_target_immutable(&conn, deployment_id, &link)?;
            if link.environment == "production" && !dep.production_gate_approved {
                return Err("dokploy_production_gate_required: producción exige aprobación explícita separada".into());
            }
            let claimed = conn
                .execute(
                    "UPDATE dokploy_deployments SET status = 'running' WHERE id = ?1 AND status = 'planned'",
                    [deployment_id],
                )
                .map_err(err)?;
            if claimed != 1 {
                return Err("dokploy_concurrent_transition: el despliegue ya fue reclamado por otra operación".into());
            }
            let endpoint = format!(
                "{}/api/{}",
                link.endpoint_url.trim_end_matches('/'),
                if dep.action == "rollback" { "application.rollback" } else { "application.deploy" }
            );
            let payload = serde_json::json!({
                "applicationId": link.app_id,
                "revisionSha": dep.revision_sha,
                "imageDigest": dep.image_digest,
            })
            .to_string();
            (endpoint, payload)
        };
        // 2. Petición HTTP real SIN retener el lock SQLite.
        let http_res = curl_post_json(&endpoint, &token, &payload);
        // 3. Re-adquirir lock SQLite, revalidar estado y persistir resultado.
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        match http_res {
            Ok((code, body)) if (200..300).contains(&code) => {
                let provider_dep_id = serde_json::from_str::<serde_json::Value>(&body)
                    .ok()
                    .and_then(|v| {
                        v.get("deploymentId")
                            .or_else(|| v.get("id"))
                            .and_then(|x| x.as_str())
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                    });
                if let Some(pid) = provider_dep_id {
                    let _ = conn.execute(
                        "UPDATE dokploy_deployments SET provider_deployment_id = ?2 WHERE id = ?1 AND status = 'running'",
                        params![deployment_id, pid],
                    );
                }
                read_deployment(&conn, deployment_id)
            }
            Ok((code, body)) => {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1 AND status = 'running'",
                    [deployment_id],
                );
                Err(format!("dokploy_api_error (HTTP {code}): {}", body.trim()))
            }
            Err(e) => {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1 AND status = 'running'",
                    [deployment_id],
                );
                Err(e)
            }
        }
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn dokploy_deploy_verify(
    app: AppHandle,
    deployment_id: i64,
    api_token: String,
    health_url: Option<String>,
) -> CmdResult<DokployDeployment> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = api_token.trim().to_string();
        if token.is_empty() {
            return Err("dokploy_api_token_required".into());
        }
        // 1. Lectura breve en SQLite y liberación del lock ANTES de las peticiones HTTP.
        let (dep, status_url) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let dep = read_deployment(&conn, deployment_id)?;
            if !matches!(dep.status.as_str(), "running" | "uncertain") {
                return Err(format!(
                    "dokploy_verify_invalid_state: esperado running/uncertain, actual {}",
                    dep.status
                ));
            }
            let link = read_link(&conn, dep.link_id)?;
            assert_deployment_target_immutable(&conn, deployment_id, &link)?;
            let safe_app_id = validate_dokploy_app_id(&link.app_id)?;
            let status_url = format!(
                "{}/api/application.one?applicationId={}",
                link.endpoint_url.trim_end_matches('/'),
                safe_app_id
            );
            (dep, status_url)
        };
        // 2. Consultas HTTP reales SIN retener el lock SQLite.
        let status_res = curl_get_json_authed(&status_url, &token);
        let health_res = match (&status_res, health_url.as_deref()) {
            (Ok((c, _)), Some(hurl)) if (200..300).contains(c) => Some(curl_get_health(hurl)),
            _ => None,
        };
        // 3. Re-adquirir lock SQLite, revalidar estado y persistir resultado.
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let (code, body) = match status_res {
            Ok(res) => res,
            Err(e) => {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                    [deployment_id],
                );
                return Err(e);
            }
        };
        if !(200..300).contains(&code) {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                [deployment_id],
            );
            return Err(format!("dokploy_verify_http_error (HTTP {code}): {}", body.trim()));
        }
        let parsed: serde_json::Value = serde_json::from_str(&body)
            .map_err(|_| "dokploy_verify_invalid_json".to_string())?;
        if let Some(expected_dep_id) = dep.provider_deployment_id.as_deref() {
            let observed_dep_id = parsed
                .get("deploymentId")
                .or_else(|| parsed.get("latestDeploymentId"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if observed_dep_id != expected_dep_id {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                    [deployment_id],
                );
                return Err(format!(
                    "dokploy_deployment_id_mismatch: esperado {expected_dep_id}, observado '{observed_dep_id}'"
                ));
            }
        }
        let app_status = parsed
            .get("applicationStatus")
            .or_else(|| parsed.get("status"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(app_status.as_str(), "done" | "healthy") {
            return Err(format!("dokploy_verify_not_ready: estado actual '{app_status}'"));
        }
        let observed_sha = parsed
            .get("revisionSha")
            .or_else(|| parsed.get("commitSha"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if observed_sha != dep.revision_sha {
            let _ = conn.execute(
                "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                [deployment_id],
            );
            return Err(format!(
                "dokploy_revision_mismatch: esperado {}, observado '{}'",
                dep.revision_sha, observed_sha
            ));
        }
        if let Some(expected_digest) = dep.image_digest.as_deref() {
            let observed_digest = parsed
                .get("imageDigest")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if observed_digest != expected_digest {
                let _ = conn.execute(
                    "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                    [deployment_id],
                );
                return Err(format!(
                    "dokploy_digest_mismatch: esperado {expected_digest}, observado '{observed_digest}'"
                ));
            }
        }
        if let Some(hres) = health_res {
            match hres {
                Ok(hcode) if (200..300).contains(&hcode) => {}
                Ok(hcode) => {
                    let _ = conn.execute(
                        "UPDATE dokploy_deployments SET status = 'failed' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                        [deployment_id],
                    );
                    return Err(format!("dokploy_health_failed: HTTP {hcode}"));
                }
                Err(e) => {
                    let _ = conn.execute(
                        "UPDATE dokploy_deployments SET status = 'uncertain' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                        [deployment_id],
                    );
                    return Err(e);
                }
            }
        }
        let updated = conn
            .execute(
                "UPDATE dokploy_deployments SET status = 'verified' WHERE id = ?1 AND status IN ('running', 'uncertain')",
                [deployment_id],
            )
            .map_err(err)?;
        if updated != 1 {
            return Err("dokploy_concurrent_transition: el estado del despliegue cambió durante la verificación".into());
        }
        read_deployment(&conn, deployment_id)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn dokploy_link_save(app: AppHandle, input: LinkDokployInput) -> CmdResult<DokployLink> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    save_link(&conn, &project, input)
}

#[tauri::command]
pub fn dokploy_deploy_plan(
    app: AppHandle,
    link_id: i64,
    revision_sha: String,
    image_digest: Option<String>,
    _production_gate_approved: Option<bool>,
    approval_token: Option<String>,
) -> CmdResult<DokployDeployment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    plan_deploy(&conn, link_id, &revision_sha, image_digest.as_deref(), approval_token.as_deref())
}

#[tauri::command]
pub fn dokploy_rollback_plan(
    app: AppHandle,
    link_id: i64,
    target_revision_sha: String,
    _rollback_authorized: Option<bool>,
    restore_db_or_volumes: bool,
    approval_token: Option<String>,
) -> CmdResult<DokployDeployment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    plan_rollback(&conn, link_id, &target_revision_sha, approval_token.as_deref(), restore_db_or_volumes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_production_gate_and_forbids_automatic_db_restore_on_rollback() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let prod = save_link(
            &conn,
            "/repo/a",
            LinkDokployInput {
                project: "/repo/a".into(),
                environment: "production".into(),
                app_id: "app-prod-1".into(),
                endpoint_url: "https://panel.example.com".into(),
                auto_deploy_detected: Some(true),
            },
        )
        .unwrap();
        assert!(prod.auto_deploy_detected);

        // Producción sin token backend debe rechazarse.
        assert!(plan_deploy(&conn, prod.id, "abcdef1", None, None)
            .unwrap_err()
            .starts_with("dokploy_production_gate_required:"));

        let prod_grant = grant_dokploy_approval(&conn, prod.id, "deploy", "abcdef1", 60).unwrap();
        let dep = plan_deploy(&conn, prod.id, "abcdef1", Some("sha256:1234"), Some(&prod_grant.token)).unwrap();
        assert_eq!(dep.action, "deploy");
        assert!(dep.production_gate_approved);
        // Replay del mismo token debe rechazarse.
        assert!(plan_deploy(&conn, prod.id, "abcdef1", None, Some(&prod_grant.token))
            .unwrap_err()
            .starts_with("dokploy_production_gate_required:"));

        // Rollback sin token backend o con restauración de DB debe rechazarse.
        assert!(plan_rollback(&conn, prod.id, "1234567", None, false)
            .unwrap_err()
            .starts_with("dokploy_rollback_auth_required:"));
        let rb_grant = grant_dokploy_approval(&conn, prod.id, "rollback", "1234567", 60).unwrap();
        assert!(plan_rollback(&conn, prod.id, "1234567", Some(&rb_grant.token), true)
            .unwrap_err()
            .starts_with("dokploy_db_restore_forbidden:"));

        let rb = plan_rollback(&conn, prod.id, "1234567", Some(&rb_grant.token), false).unwrap();
        assert_eq!(rb.action, "rollback");
    }

    #[test]
    fn real_http_deploy_stays_running_until_status_and_sha_verified() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let responses = [
                // 0: POST deploy accepted -> must stay `running`, NOT `verified`
                ("HTTP/1.1 200 OK", r#"{"ok":true}"#),
                // 1: GET verify with wrong SHA -> must fail (`dokploy_revision_mismatch`)
                ("HTTP/1.1 200 OK", r#"{"applicationStatus":"done","revisionSha":"0000000"}"#),
                // 2: POST deploy #2 accepted
                ("HTTP/1.1 200 OK", r#"{"ok":true}"#),
                // 3: GET verify with matching SHA + digest + done -> `verified`
                ("HTTP/1.1 200 OK", r#"{"applicationStatus":"done","revisionSha":"abcdef2","imageDigest":"sha256:aaa"}"#),
                // 4: POST deploy #3 -> 500 -> `failed`
                ("HTTP/1.1 500 Internal Server Error", r#"{"error":"boom"}"#),
                // 5: POST deploy #4 -> DROP -> `uncertain`
                ("DROP", ""),
            ];
            for (idx, (status_line, body)) in responses.into_iter().enumerate() {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                if idx == 0 {
                    assert!(req.contains("x-api-key: dk-secret-1"), "{req}");
                    assert!(req.contains("app-stg-1"), "{req}");
                }
                if status_line == "DROP" {
                    drop(stream);
                    continue;
                }
                let resp = format!(
                    "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let stg = save_link(
            &conn,
            "/repo/a",
            LinkDokployInput {
                project: "/repo/a".into(),
                environment: "staging".into(),
                app_id: "app-stg-1".into(),
                endpoint_url: format!("http://{addr}"),
                auto_deploy_detected: Some(false),
            },
        )
        .unwrap();

        // 200 OK on deploy only moves to `running` (never `verified`).
        let d1 = plan_deploy(&conn, stg.id, "abcdef1", None, None).unwrap();
        let accepted = execute_deployment_via_api(&conn, d1.id, "dk-secret-1").unwrap();
        assert_eq!(accepted.status, "running");
        // Mismatched SHA on verify fails.
        assert!(verify_deployment_via_api(&conn, d1.id, "dk-secret-1", None)
            .unwrap_err()
            .starts_with("dokploy_revision_mismatch:"));
        assert_eq!(read_deployment(&conn, d1.id).unwrap().status, "failed");

        // Matching SHA + digest + done transitions to `verified`.
        let d2 = plan_deploy(&conn, stg.id, "abcdef2", Some("sha256:aaa"), None).unwrap();
        assert_eq!(execute_deployment_via_api(&conn, d2.id, "dk-secret-1").unwrap().status, "running");
        let verified = verify_deployment_via_api(&conn, d2.id, "dk-secret-1", None).unwrap();
        assert_eq!(verified.status, "verified");

        let d3 = plan_deploy(&conn, stg.id, "abcdef3", None, None).unwrap();
        assert!(execute_deployment_via_api(&conn, d3.id, "dk-secret-1").is_err());
        assert_eq!(read_deployment(&conn, d3.id).unwrap().status, "failed");

        let d4 = plan_deploy(&conn, stg.id, "abcdef4", None, None).unwrap();
        assert!(execute_deployment_via_api(&conn, d4.id, "dk-secret-1").is_err());
        assert_eq!(read_deployment(&conn, d4.id).unwrap().status, "uncertain");

        server.join().unwrap();
    }

    #[test]
    fn mutating_dokploy_target_invalidates_approval_plan_execution_and_verification() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let prod = save_link(
            &conn,
            "/repo/a",
            LinkDokployInput {
                project: "/repo/a".into(),
                environment: "production".into(),
                app_id: "app-prod-1".into(),
                endpoint_url: "https://dokploy-1.internal".into(),
                auto_deploy_detected: Some(false),
            },
        )
        .unwrap();

        // 1. Cambio de app_id ANTES de planificar invalida aprobación previa.
        let grant1 = grant_dokploy_approval(&conn, prod.id, "deploy", "abcdef1234", 120).unwrap();
        save_link(
            &conn,
            "/repo/a",
            LinkDokployInput {
                project: "/repo/a".into(),
                environment: "production".into(),
                app_id: "app-prod-CHANGED".into(),
                endpoint_url: "https://dokploy-1.internal".into(),
                auto_deploy_detected: Some(false),
            },
        )
        .unwrap();
        let err_plan = plan_deploy(&conn, prod.id, "abcdef1234", None, Some(&grant1.token)).unwrap_err();
        assert!(err_plan.starts_with("dokploy_target_mutated:"), "{err_plan}");

        // 2. Cambio de endpoint ANTES de ejecutar bloquea ejecución.
        let grant2 = grant_dokploy_approval(&conn, prod.id, "deploy", "abcdef1234", 120).unwrap();
        let dep = plan_deploy(&conn, prod.id, "abcdef1234", None, Some(&grant2.token)).unwrap();
        save_link(
            &conn,
            "/repo/a",
            LinkDokployInput {
                project: "/repo/a".into(),
                environment: "production".into(),
                app_id: "app-prod-CHANGED".into(),
                endpoint_url: "https://dokploy-EVIL.internal".into(),
                auto_deploy_detected: Some(false),
            },
        )
        .unwrap();
        let err_exec = execute_deployment_via_api(&conn, dep.id, "tok").unwrap_err();
        assert!(err_exec.starts_with("dokploy_target_mutated:"), "{err_exec}");

        // 3. Cambio de destino ANTES de verificar bloquea verificación.
        conn.execute("UPDATE dokploy_deployments SET status = 'running' WHERE id = ?1", [dep.id]).unwrap();
        let err_ver = verify_deployment_via_api(&conn, dep.id, "tok", None).unwrap_err();
        assert!(err_ver.starts_with("dokploy_target_mutated:"), "{err_ver}");
    }

    #[test]
    fn h0_rejects_ssrf_plaintext_remote_http_flag_injection_and_bad_app_id() {
        assert!(validate_dokploy_url("https://dokploy.miempresa.dev").is_ok());
        assert!(validate_dokploy_url("http://127.0.0.1:3000").is_ok());
        for bad in [
            "http://dokploy.miempresa.dev",
            "http://169.254.169.254/latest/meta-data",
            "https://169.254.169.254/latest",
            "https://[::ffff:169.254.169.254]/latest",
            "https://[::ffff:a9fe:a9fe]/latest",
            "https://2852039166/",
            "https://0251.0376.0251.0376/",
            "https://0xa9fea9fe/",
            "https://[::]/",
            "https://[fc00::1]/",
            "https://[fd00::1]/",
            "https://metadata.google.internal/computeMetadata/v1",
            "https://metadata.google.internal./computeMetadata/v1",
            "file:///etc/passwd",
            "-K /etc/passwd",
            "https://user:pass@dokploy.dev",
            "https://dokploy.dev/../secret",
        ] {
            assert!(validate_dokploy_url(bad).is_err(), "debe rechazar {bad}");
        }
        assert!(validate_dokploy_app_id("app_prod-01.v2").is_ok());
        for bad_id in ["app&admin=1", "app?x=1", "../etc", "app/other", ""] {
            assert!(validate_dokploy_app_id(bad_id).is_err(), "debe rechazar {bad_id}");
        }
        // Verificación DNS/IP pinning contra DNS rebinding y redirección a loopback desde dominios externos.
        use std::net::IpAddr;
        assert!(is_forbidden_dokploy_ip("169.254.169.254".parse::<IpAddr>().unwrap(), false));
        assert!(is_forbidden_dokploy_ip("::ffff:169.254.169.254".parse::<IpAddr>().unwrap(), false));
        assert!(is_forbidden_dokploy_ip("127.0.0.1".parse::<IpAddr>().unwrap(), false));
        assert!(!is_forbidden_dokploy_ip("127.0.0.1".parse::<IpAddr>().unwrap(), true));
        assert!(!is_forbidden_dokploy_ip("93.184.216.34".parse::<IpAddr>().unwrap(), false));
        let (u, pin) = resolve_and_pin_dokploy_url("http://127.0.0.1:3000/api").unwrap();
        assert_eq!(u, "http://127.0.0.1:3000/api");
        assert!(pin.is_none());
    }
}
