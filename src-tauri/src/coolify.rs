//! Integración Coolify (H4.5 · DP-01..05 · HALL-056/138/160/183):
//! conexión segura por instancias, descubrimiento de proyectos/servicios,
//! variables de entorno con referencias a secretos en llavero (nunca en SQLite/logs/agentes),
//! despliegue idempotente ligado al SHA con reconciliación tras resultado incierto,
//! logs sanitizados, detección de estado terminal (p95 <= 30 s), rollback por etiqueta de imagen,
//! contrato de solo lectura para Cloudflare (H4.6) y coordinación con CI/QA/Jev vía `automation` y `admission`.
#[cfg(test)]
use std::net::ToSocketAddrs;
use std::net::{IpAddr, Ipv4Addr};
use std::time::{Duration, Instant};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::coolify_api as api;
use crate::integrations::http::{self, HttpError, Policy, Request, Verdict};
use crate::integrations::secrets::{self, Secret};
use crate::integrations::{Context, Effect, ExternalCapability, Health, HealthState, Invocation, Operation, Outcome, StopReport};
use crate::{admission, automation, db, err, workspace, AppState, CmdResult};

const MAX_LOG_SNIPPET_BYTES: usize = 16 * 1024;
#[allow(dead_code)]
const DEFAULT_POLL_DEADLINE_MS: u64 = 25_000;
const COOLIFY_INTEGRATION_ID: &str = "coolify";
// ---------------------------------------------------------------------------
// Migración SQLite (H4 aditiva e idempotente)
// ---------------------------------------------------------------------------

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS coolify_links (
           id                   INTEGER PRIMARY KEY,
           project              TEXT NOT NULL,
           environment          TEXT NOT NULL CHECK(environment IN ('staging','production')),
           app_id               TEXT NOT NULL,
           endpoint_url         TEXT NOT NULL,
           auto_deploy_detected INTEGER NOT NULL DEFAULT 0,
           created_at           INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, environment)
         );
         CREATE TABLE IF NOT EXISTS coolify_deployments (
           id                       INTEGER PRIMARY KEY,
           link_id                  INTEGER NOT NULL REFERENCES coolify_links(id) ON DELETE CASCADE,
           revision_sha             TEXT NOT NULL,
           image_digest             TEXT,
           action                   TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           status                   TEXT NOT NULL DEFAULT 'planned'
                                    CHECK(status IN ('planned','running','verified','failed','uncertain','cancelled')),
           production_gate_approved INTEGER NOT NULL DEFAULT 0,
           provider_deployment_id   TEXT,
           created_at               INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE TABLE IF NOT EXISTS coolify_approvals (
           token_hash   TEXT PRIMARY KEY,
           link_id      INTEGER NOT NULL REFERENCES coolify_links(id) ON DELETE CASCADE,
           action       TEXT NOT NULL CHECK(action IN ('deploy','rollback')),
           revision_sha TEXT NOT NULL,
           expires_at   INTEGER NOT NULL,
           consumed_at  INTEGER
         );",
    )?;
    db::add_columns(
        conn,
        "coolify_approvals",
        &[
            ("target_app_id", "TEXT NOT NULL DEFAULT ''"),
            ("target_endpoint_url", "TEXT NOT NULL DEFAULT ''"),
            ("target_environment", "TEXT NOT NULL DEFAULT ''"),
        ],
    )?;
    db::add_columns(
        conn,
        "coolify_deployments",
        &[
            ("provider_deployment_id", "TEXT"),
            ("target_app_id", "TEXT NOT NULL DEFAULT ''"),
            ("target_endpoint_url", "TEXT NOT NULL DEFAULT ''"),
            ("target_environment", "TEXT NOT NULL DEFAULT ''"),
        ],
    )?;
    migrate_h4(conn)
}

/// Migración aditiva e idempotente H4 para Coolify (lista para `integrations/migrations.rs`).
pub fn migrate_h4(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS coolify_instances (
           instance_id       TEXT PRIMARY KEY,
           name              TEXT NOT NULL,
           endpoint_url      TEXT NOT NULL,
           coolify_version   TEXT,
           capabilities_json TEXT NOT NULL DEFAULT '{}',
           secret_ref        TEXT NOT NULL,
           status            TEXT NOT NULL DEFAULT 'configured'
                             CHECK(status IN ('configured','connected','degraded','revoked')),
           last_health_at    INTEGER,
           last_error        TEXT,
           created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at        INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE TABLE IF NOT EXISTS coolify_env_refs (
           id          INTEGER PRIMARY KEY,
           link_id     INTEGER NOT NULL REFERENCES coolify_links(id) ON DELETE CASCADE,
           var_name    TEXT NOT NULL,
           scope       TEXT NOT NULL DEFAULT 'runtime'
                       CHECK(scope IN ('runtime','build_arg','build_secret')),
           is_secret   INTEGER NOT NULL DEFAULT 0 CHECK(is_secret IN (0,1)),
           plain_value TEXT,
           secret_ref  TEXT,
           updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
           CHECK(is_secret = 0 OR plain_value IS NULL),
           CHECK(is_secret = 1 OR secret_ref IS NULL),
           UNIQUE(link_id, var_name, scope)
         );
         CREATE TABLE IF NOT EXISTS coolify_deployment_events (
           id            INTEGER PRIMARY KEY,
           deployment_id INTEGER NOT NULL REFERENCES coolify_deployments(id) ON DELETE CASCADE,
           event_kind    TEXT NOT NULL,
           detail        TEXT NOT NULL,
           created_at    INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_coolify_deployments_link_status
           ON coolify_deployments(link_id, status);
         CREATE INDEX IF NOT EXISTS idx_coolify_env_refs_link
           ON coolify_env_refs(link_id);
         CREATE INDEX IF NOT EXISTS idx_coolify_events_dep
           ON coolify_deployment_events(deployment_id);",
    )?;
    db::add_columns(
        conn,
        "coolify_links",
        &[
            ("instance_id", "TEXT NOT NULL DEFAULT ''"),
            ("coolify_project_id", "TEXT NOT NULL DEFAULT ''"),
            ("service_kind", "TEXT NOT NULL DEFAULT 'application'"),
            ("source_repo", "TEXT NOT NULL DEFAULT ''"),
            ("source_branch", "TEXT NOT NULL DEFAULT ''"),
            ("deploy_policy", "TEXT NOT NULL DEFAULT 'manual'"),
            ("health_url", "TEXT"),
            ("ingress_host", "TEXT"),
            ("supports_immutable_sha", "INTEGER NOT NULL DEFAULT 0"),
            ("swarm_health_rollback", "INTEGER NOT NULL DEFAULT 0"),
        ],
    )?;
    db::add_columns(
        conn,
        "coolify_deployments",
        &[
            ("rollback_id", "TEXT"),
            ("idempotency_key", "TEXT"),
            ("automation_action_id", "INTEGER"),
            ("encargo_id", "INTEGER"),
            ("health_checked_at", "INTEGER"),
            ("observed_ingress_host", "TEXT"),
            ("terminal_detected_at", "INTEGER"),
            ("detection_latency_ms", "INTEGER"),
            ("failure_category", "TEXT"),
            ("failure_summary", "TEXT"),
            ("updated_at", "INTEGER NOT NULL DEFAULT 0"),
        ],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Tipos públicos y contratos
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyCapabilities {
    pub version: Option<String>,
    pub supports_applications: bool,
    pub supports_compose: bool,
    pub supports_rollback_endpoint: bool,
    pub supports_cancel_deployment: bool,
    pub supports_save_environment: bool,
    pub supports_deployment_logs: bool,
    pub supports_immutable_sha: bool,
    pub granular_permissions_known: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyInstance {
    pub instance_id: String,
    pub name: String,
    pub endpoint_url: String,
    pub coolify_version: Option<String>,
    pub capabilities: CoolifyCapabilities,
    pub secret_ref: String,
    pub status: String,
    pub last_health_at: Option<i64>,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaveInstanceInput {
    pub instance_id: Option<String>,
    pub name: String,
    pub endpoint_url: String,
    pub api_token: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredCoolifyService {
    pub project_id: String,
    pub project_name: String,
    pub environment_name: String,
    pub service_id: String,
    pub service_name: String,
    pub service_kind: String, // "application" | "compose"
    pub status: String,
    pub auto_deploy: bool,
    pub repository: Option<String>,
    pub branch: Option<String>,
    pub domains: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyLink {
    pub id: i64,
    pub project: String,
    pub environment: String,
    pub app_id: String,
    pub endpoint_url: String,
    pub auto_deploy_detected: bool,
    pub created_at: i64,
    pub instance_id: String,
    pub coolify_project_id: String,
    pub service_kind: String,
    pub source_repo: String,
    pub source_branch: String,
    pub deploy_policy: String,
    pub health_url: Option<String>,
    pub ingress_host: Option<String>,
    pub supports_immutable_sha: bool,
    pub swarm_health_rollback: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyDeployment {
    pub id: i64,
    pub link_id: i64,
    pub revision_sha: String,
    pub image_digest: Option<String>,
    pub action: String,
    pub status: String,
    pub production_gate_approved: bool,
    pub provider_deployment_id: Option<String>,
    pub rollback_id: Option<String>,
    pub automation_action_id: Option<i64>,
    pub encargo_id: Option<i64>,
    pub health_checked_at: Option<i64>,
    pub observed_ingress_host: Option<String>,
    pub terminal_detected_at: Option<i64>,
    pub detection_latency_ms: Option<i64>,
    pub failure_category: Option<String>,
    pub failure_summary: Option<String>,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyApprovalGrant {
    pub token: String,
    pub link_id: i64,
    pub action: String,
    pub revision_sha: String,
    pub expires_at: i64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyEnvRef {
    pub id: i64,
    pub link_id: i64,
    pub var_name: String,
    pub scope: String,
    pub is_secret: bool,
    pub plain_value: Option<String>,
    pub secret_ref: Option<String>,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpsertEnvRefInput {
    pub link_id: i64,
    pub var_name: String,
    pub scope: Option<String>,
    pub is_secret: bool,
    pub value: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryCoordinationInput {
    pub ci_green: bool,
    pub ci_sha: String,
    pub qa_smoke_status: Option<String>, // "passed" | "failed" | "pending" | "not_applicable"
    pub qa_justification: Option<String>,
    pub incident_key: Option<String>,
    pub encargo_id: Option<i64>,
    pub automated: bool,
    pub allow_with_auto_deploy: Option<bool>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyLogSnapshot {
    pub link_id: i64,
    pub service_status: String,
    pub deployment_status: String,
    pub provider_deployment_id: Option<String>,
    pub truncated: bool,
    pub sanitized_logs: String,
    pub fetched_at: i64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyRollbackCandidate {
    pub rollback_id: String,
    pub provider_deployment_id: Option<String>,
    pub revision_sha: Option<String>,
    pub image_digest: Option<String>,
    pub created_at: Option<String>,
    pub status: String,
    pub swarm_health_rollback: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyFailureDiagnosis {
    pub deployment_id: i64,
    pub category: String,
    pub can_autofix_code: bool,
    pub blocker_reason: Option<String>,
    pub summary: String,
    pub safe_agent_context: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoolifyCapabilityHealth {
    pub provider: String,
    pub status: String,
    pub instances_configured: usize,
    pub instances_connected: usize,
    pub global_paused: bool,
    pub provider_revoked: bool,
    pub capabilities: CoolifyCapabilities,
}

/// Contrato de solo lectura para H4.6 (Cloudflare) y verificación de origen de dominios.
/// Garantiza que `target_host` es el ingress real (nunca el host del panel/API de Coolify)
/// y que `health_checked_at` corresponde a esa revisión verificada.
#[allow(dead_code)]
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VerifiedDeploymentOrigin {
    pub deployment_id: i64,
    pub link_id: i64,
    pub project: String,
    pub instance_id: String,
    pub endpoint_url: String,
    pub application_id: String,
    pub service_kind: String,
    pub revision_sha: String,
    pub image_digest: Option<String>,
    pub target_host: String,
    pub environment: String,
    pub health_checked_at: i64,
    pub provider_deployment_id: Option<String>,
}

// ---------------------------------------------------------------------------
// Almacén de secretos en el llavero del SO (`integrations::secrets`)
// ---------------------------------------------------------------------------

fn secret_ref_for_instance(instance_id: &str) -> String {
    format!("inst-{instance_id}")
}

fn secret_ref_for_env(link_id: i64, scope: &str, var_name: &str) -> String {
    let raw = format!("env-{link_id}-{scope}-{var_name}");
    if raw.len() <= 128 {
        raw
    } else {
        format!("env-{link_id}-{}", &sha256_hex(&raw)[..32])
    }
}

pub fn store_secret(secret_ref: &str, value: &str) -> CmdResult<()> {
    let secret = Secret::new(value)?;
    secrets::save(COOLIFY_INTEGRATION_ID, secret_ref, &secret)
}

pub fn load_secret(secret_ref: &str) -> CmdResult<Option<String>> {
    Ok(secrets::read(COOLIFY_INTEGRATION_ID, secret_ref).map(|s| s.expose().to_string()))
}

pub fn load_secret_obj(secret_ref: &str) -> Option<Secret> {
    secrets::read(COOLIFY_INTEGRATION_ID, secret_ref)
}

pub fn delete_secret(secret_ref: &str) -> CmdResult<()> {
    secrets::delete(COOLIFY_INTEGRATION_ID, secret_ref)
}

fn collect_known_secrets_for_redaction(conn: &Connection, link_id: Option<i64>, extra_token: Option<&str>) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(tok) = extra_token.map(str::trim).filter(|s| !s.is_empty()) {
        out.push(tok.to_string());
    }
    if let Ok(mut stmt) = conn.prepare("SELECT secret_ref FROM coolify_instances") {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for sref in rows.flatten() {
                if let Some(s) = load_secret_obj(&sref) {
                    out.push(s.expose().to_string());
                }
            }
        }
    }
    if let Some(lid) = link_id {
        if let Ok(mut stmt) = conn.prepare("SELECT secret_ref FROM coolify_env_refs WHERE link_id = ?1 AND secret_ref IS NOT NULL") {
            if let Ok(rows) = stmt.query_map([lid], |r| r.get::<_, String>(0)) {
                for sref in rows.flatten() {
                    if let Some(s) = load_secret_obj(&sref) {
                        out.push(s.expose().to_string());
                    }
                }
            }
        }
    }
    out
}

fn resolve_api_token(
    conn: &Connection,
    link: &CoolifyLink,
    explicit_token: Option<&str>,
) -> CmdResult<String> {
    if let Some(tok) = explicit_token.map(str::trim).filter(|s| !s.is_empty()) {
        return Ok(tok.to_string());
    }
    if !link.instance_id.is_empty() {
        let sref: Option<String> = conn
            .query_row(
                "SELECT secret_ref FROM coolify_instances WHERE instance_id = ?1 AND status != 'revoked'",
                [&link.instance_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(err)?;
        if let Some(r) = sref {
            if let Some(tok) = load_secret(&r)? {
                return Ok(tok);
            }
        }
    }
    if let Some(tok) = load_secret(&secret_ref_for_instance("default"))? {
        return Ok(tok);
    }
    Err("coolify_api_token_required: configura el token de la instancia en el llavero".into())
}

// ---------------------------------------------------------------------------
// Sanitización de logs y contexto de agentes (DP-03 / DP-05 / SEC-01)
// ---------------------------------------------------------------------------

pub fn sanitize_coolify_text(raw: &str, known_secrets: &[String], max_bytes: usize) -> (String, bool) {
    let mut text = raw.to_string();
    for secret in known_secrets {
        if secret.len() >= 4 {
            text = text.replace(secret, "[REDACTED]");
        }
    }
    let mut cleaned_lines = Vec::new();
    for line in text.lines() {
        let mut l = line
            .replace("<<<", "[")
            .replace(">>>", "]")
            .replace("IGNORE PREVIOUS", "[filtered]");
        let lower = l.to_ascii_lowercase();
        for marker in [
            "x-api-key:",
            "authorization:",
            "bearer ",
            "api_key=",
            "apikey=",
            "password=",
            "secret=",
            "token=",
            "database_url=",
        ] {
            if let Some(pos) = lower.find(marker) {
                let keep_end = pos + marker.len();
                l = format!("{} [REDACTED]", &l[..keep_end]);
                break;
            }
        }
        cleaned_lines.push(l);
    }
    let joined = cleaned_lines.join("\n");
    if joined.len() > max_bytes {
        let mut end = max_bytes;
        while end > 0 && !joined.is_char_boundary(end) {
            end -= 1;
        }
        (format!("{}… [truncado a {max_bytes} B]", &joined[..end]), true)
    } else {
        (joined, false)
    }
}

// ---------------------------------------------------------------------------
// Validación de URLs, anti-SSRF con DNS pinning y cliente HTTP sin system_curl
// ---------------------------------------------------------------------------

fn sha256_hex(input: &str) -> String {
    let mut h = Sha256::new();
    h.update(input.as_bytes());
    format!("{:x}", h.finalize())
}

fn is_forbidden_coolify_ip(ip: IpAddr, allow_loopback: bool) -> bool {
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

/// Valida URLs de Coolify contra SSRF, metadatos cloud, IPv4-mapped IPv6, IPs numéricas
/// decimales/octales/hex, `file://`, inyección de flags y HTTP remoto (H0 / HALL-056).
/// Exige `https://` salvo loopback explícito (`http://127.0.0.1` / `http://localhost` / `http://[::1]`).
pub(crate) fn validate_coolify_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.bytes().any(|b| b <= 0x20 || b == 0x7f)
        || trimmed.contains('@')
        || trimmed.contains("..")
    {
        return Err("coolify_invalid_url: URL malformada o con caracteres prohibidos".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    let (is_https, rest) = if let Some(r) = lower.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = lower.strip_prefix("http://") {
        (false, r)
    } else {
        return Err("coolify_invalid_url: solo se permite https:// (o http:// en loopback local)".into());
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return Err("coolify_invalid_url: host vacío".into());
    }
    let host_raw = if authority.starts_with('[') {
        authority.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        authority.split(':').next().unwrap_or("")
    };
    let host = host_raw.trim_end_matches('.');
    if host.is_empty() {
        return Err("coolify_invalid_url: host vacío".into());
    }
    let is_loopback = matches!(host, "127.0.0.1" | "localhost" | "::1");
    if !is_https && !is_loopback {
        return Err("coolify_tls_required: endpointUrl/healthUrl remoto exige https://".into());
    }
    if host == "metadata.google.internal" || host == "metadata" {
        return Err("coolify_ssrf_blocked: host de metadatos prohibido".into());
    }
    let looks_numeric_obfuscated = host.split('.').all(|seg| {
        !seg.is_empty()
            && (seg.bytes().all(|b| b.is_ascii_digit())
                || seg.strip_prefix("0x").is_some_and(|h| !h.is_empty() && h.bytes().all(|b| b.is_ascii_hexdigit())))
    });
    if looks_numeric_obfuscated {
        let canonical_v4 = host.parse::<Ipv4Addr>().ok();
        let has_leading_zero = host.split('.').any(|seg| seg.len() > 1 && seg.starts_with('0'));
        if canonical_v4.is_none() || has_leading_zero {
            return Err("coolify_ssrf_blocked: formato de dirección IP ofuscado prohibido".into());
        }
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_forbidden_coolify_ip(ip, is_loopback) {
            return Err("coolify_ssrf_blocked: dirección IP de metadatos, enlace local o reservada prohibida".into());
        }
    }
    Ok(trimmed.to_string())
}

fn extract_host_from_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .or_else(|| trimmed.strip_prefix("HTTPS://"))
        .or_else(|| trimmed.strip_prefix("HTTP://"))?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host = if authority.starts_with('[') {
        authority.split(']').next()?.trim_start_matches('[')
    } else {
        authority.split(':').next()?
    };
    let clean = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if clean.is_empty() { None } else { Some(clean) }
}

#[cfg(test)]
struct ParsedTarget {
    host: String,
    port: u16,
    pinned_ip: IpAddr,
}

#[cfg(test)]
fn parse_and_pin_target(raw: &str) -> Result<ParsedTarget, String> {
    let safe_url = validate_coolify_url(raw)?;
    let lower = safe_url.to_ascii_lowercase();
    let (default_port, scheme_len) = if lower.starts_with("https://") {
        (443u16, 8usize)
    } else if lower.starts_with("http://") {
        (80u16, 7usize)
    } else {
        return Err("coolify_invalid_url: esquema no permitido".into());
    };
    let rest_orig = &safe_url[scheme_len..];
    let authority = match rest_orig.find(['/', '?', '#']) {
        Some(idx) => &rest_orig[..idx],
        None => rest_orig,
    };
    let (host_raw, port) = if let Some(after_open) = authority.strip_prefix('[') {
        let Some((h, tail)) = after_open.split_once(']') else {
            return Err("coolify_invalid_url: IPv6 sin cierre".into());
        };
        let p = match tail.strip_prefix(':') {
            Some(ps) => ps.parse::<u16>().map_err(|_| "coolify_invalid_url: puerto inválido".to_string())?,
            None => default_port,
        };
        (h, p)
    } else if let Some((h, ps)) = authority.rsplit_once(':') {
        let p = ps.parse::<u16>().map_err(|_| "coolify_invalid_url: puerto inválido".to_string())?;
        (h, p)
    } else {
        (authority, default_port)
    };
    let host = host_raw.trim_end_matches('.').to_ascii_lowercase();
    let allow_loopback = matches!(host.as_str(), "127.0.0.1" | "localhost" | "::1");
    let pinned_ip = if let Ok(ip) = host.parse::<IpAddr>() {
        if is_forbidden_coolify_ip(ip, allow_loopback) {
            return Err("coolify_ssrf_blocked: dirección IP prohibida".into());
        }
        ip
    } else {
        let addrs: Vec<IpAddr> = (host.as_str(), port)
            .to_socket_addrs()
            .map_err(|e| format!("coolify_dns_error: no se pudo resolver '{host}': {e}"))?
            .map(|sa| sa.ip())
            .collect();
        if addrs.is_empty() {
            return Err(format!("coolify_dns_error: '{host}' no resolvió ninguna dirección IP"));
        }
        for &ip in &addrs {
            if is_forbidden_coolify_ip(ip, allow_loopback) {
                return Err(format!(
                    "coolify_ssrf_dns_blocked: '{host}' resolvió a una IP prohibida ({ip})"
                ));
            }
        }
        addrs[0]
    };
    Ok(ParsedTarget {
        host,
        port,
        pinned_ip,
    })
}

/// Resuelve DNS y devuelve `(safe_url, pinned_resolve)` para validar contra DNS rebinding (H0/H4).
#[cfg(test)]
pub(crate) fn resolve_and_pin_coolify_url(raw: &str) -> Result<(String, Option<String>), String> {
    let safe_url = validate_coolify_url(raw)?;
    let target = parse_and_pin_target(&safe_url)?;
    if target.host.parse::<IpAddr>().is_ok() {
        return Ok((safe_url, None));
    }
    let pinned = match target.pinned_ip {
        IpAddr::V4(v4) => format!("{}:{}:{v4}", target.host, target.port),
        IpAddr::V6(v6) => format!("{}:{}:[{v6}]", target.host, target.port),
    };
    Ok((safe_url, Some(pinned)))
}

/// Cliente HTTP común (`crate::integrations::http`: reqwest + rustls, anti-SSRF con DNS fijado,
/// sin redirecciones, sin proxy y respuesta acotada). Cero llamadas a `system_curl`.
fn coolify_http_policy(timeout_secs: u64) -> Policy {
    Policy {
        timeout: Duration::from_secs(timeout_secs.clamp(1, 30)),
        ..Policy::self_hosted()
    }
}

fn map_http_error(e: HttpError, health: bool) -> String {
    let prefix = if health { "coolify_health_transport_error" } else { "coolify_transport_error" };
    format!("{prefix}: {e}")
}

fn coolify_api_base(endpoint_url: &str) -> String {
    let trimmed = endpoint_url.trim().trim_end_matches('/');
    let root = trimmed.strip_suffix("/api/v1").unwrap_or(trimmed);
    format!("{root}/api/v1")
}

fn http_post_json(url: &str, api_key: &str, body_json: &str) -> Result<(u16, String), String> {
    let safe_url = validate_coolify_url(url)?;
    let secret = Secret::new(api_key)?;
    let req = Request::post(safe_url)
        .header("accept", "application/json")
        .bearer(&secret)
        .body("application/json", body_json.as_bytes().to_vec());
    let resp = http::send(&coolify_http_policy(20), req).map_err(|e| map_http_error(e, false))?;
    if (300..400).contains(&resp.status) {
        return Err(format!("coolify_redirect_blocked: redirección HTTP {} rechazada", resp.status));
    }
    Ok((resp.status, String::from_utf8_lossy(&resp.body).into_owned()))
}

fn http_patch_json(url: &str, api_key: &str, body_json: &str) -> Result<(u16, String), String> {
    let safe_url = validate_coolify_url(url)?;
    let secret = Secret::new(api_key)?;
    let req = Request::new(reqwest::Method::PATCH, safe_url)
        .header("accept", "application/json")
        .bearer(&secret)
        .body("application/json", body_json.as_bytes().to_vec());
    let resp = http::send(&coolify_http_policy(20), req).map_err(|e| map_http_error(e, false))?;
    if (300..400).contains(&resp.status) {
        return Err(format!("coolify_redirect_blocked: redirección HTTP {} rechazada", resp.status));
    }
    Ok((resp.status, String::from_utf8_lossy(&resp.body).into_owned()))
}

fn http_get_json_authed(url: &str, api_key: &str) -> Result<(u16, String), String> {
    let safe_url = validate_coolify_url(url)?;
    let secret = Secret::new(api_key)?;
    let req = Request::get(safe_url)
        .header("accept", "application/json")
        .bearer(&secret);
    let resp = http::send(&coolify_http_policy(20), req).map_err(|e| map_http_error(e, false))?;
    if (300..400).contains(&resp.status) {
        return Err(format!("coolify_redirect_blocked: redirección HTTP {} rechazada", resp.status));
    }
    Ok((resp.status, String::from_utf8_lossy(&resp.body).into_owned()))
}

fn http_get_health(url: &str) -> Result<u16, String> {
    let safe_url = validate_coolify_url(url)?;
    let req = Request::get(safe_url);
    let resp = http::send(&coolify_http_policy(15), req).map_err(|e| map_http_error(e, true))?;
    if (300..400).contains(&resp.status) {
        return Err(format!("coolify_health_transport_error: redirección HTTP {} rechazada", resp.status));
    }
    Ok(resp.status)
}

fn classify_http_auth_error(code: u16, body: &str, secrets: &[String]) -> String {
    let (safe_body, _) = sanitize_coolify_text(body.trim(), secrets, 512);
    match code {
        401 => format!("coolify_auth_unauthorized (HTTP 401): token inválido o revocado ({safe_body})"),
        403 => format!("coolify_auth_forbidden (HTTP 403): permisos insuficientes ({safe_body})"),
        429 => format!("coolify_rate_limited (HTTP 429): límite de peticiones superado ({safe_body})"),
        _ => format!("coolify_api_error (HTTP {code}): {safe_body}"),
    }
}

// ---------------------------------------------------------------------------
// Validadores de dominio
// ---------------------------------------------------------------------------

fn validate_coolify_app_id(raw: &str) -> Result<String, String> {
    let id = raw.trim();
    if id.is_empty()
        || id.len() > 128
        || id.contains("..")
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err("coolify_invalid_app_id: appId contiene caracteres no permitidos".into());
    }
    Ok(id.to_string())
}

fn validate_env_var_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    let mut bytes = name.bytes();
    let Some(first) = bytes.next() else {
        return Err("coolify_invalid_env_name: nombre vacío".into());
    };
    if !(first.is_ascii_alphabetic() || first == b'_') {
        return Err("coolify_invalid_env_name: debe comenzar por letra o '_'".into());
    }
    if name.len() > 128 || !bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_') {
        return Err("coolify_invalid_env_name: caracteres no permitidos".into());
    }
    Ok(name.to_string())
}

fn validate_service_kind(raw: Option<&str>) -> Result<String, String> {
    let kind = raw.unwrap_or("application").trim();
    if !matches!(kind, "application" | "compose") {
        return Err("coolify_invalid_service_kind: usa application o compose".into());
    }
    Ok(kind.to_string())
}

fn validate_deploy_policy(raw: Option<&str>) -> Result<String, String> {
    let policy = raw.unwrap_or("manual").trim();
    if !matches!(policy, "manual" | "assisted" | "auto_staging") {
        return Err("coolify_invalid_policy: usa manual, assisted o auto_staging".into());
    }
    Ok(policy.to_string())
}

fn validate_ingress_host(raw: &str) -> Result<String, String> {
    let host = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty()
        || host.len() > 253
        || host.contains('/')
        || host.contains(':')
        || host.contains('@')
        || host.bytes().any(|b| b <= 0x20 || b == 0x7f)
    {
        return Err("coolify_invalid_ingress_host: host/IP de ingress no válido".into());
    }
    if host == "metadata.google.internal" || host == "metadata" {
        return Err("coolify_ssrf_blocked: host de metadatos prohibido".into());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        if is_forbidden_coolify_ip(ip, false) {
            return Err("coolify_ssrf_blocked: IP de ingress prohibida".into());
        }
    }
    Ok(host)
}

// ---------------------------------------------------------------------------
// Instancias, conexión segura y descubrimiento (DP-01)
// ---------------------------------------------------------------------------

pub fn save_instance(conn: &Connection, input: SaveInstanceInput) -> CmdResult<CoolifyInstance> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err("coolify_instance_name_required".into());
    }
    let endpoint_url = validate_coolify_url(&input.endpoint_url)?;
    let instance_id = match input.instance_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => validate_coolify_app_id(id)?,
        None => format!("dp-{}", &uuid::Uuid::new_v4().simple().to_string()[..12]),
    };
    let sref = secret_ref_for_instance(&instance_id);
    store_secret(&sref, &input.api_token)?;
    conn.execute(
        "INSERT INTO coolify_instances(instance_id, name, endpoint_url, secret_ref, status, updated_at)
         VALUES(?1, ?2, ?3, ?4, 'configured', unixepoch())
         ON CONFLICT(instance_id) DO UPDATE
           SET name = excluded.name,
               endpoint_url = excluded.endpoint_url,
               secret_ref = excluded.secret_ref,
               status = 'configured',
               last_error = NULL,
               updated_at = unixepoch()",
        params![instance_id, name, endpoint_url, sref],
    )
    .map_err(err)?;
    read_instance(conn, &instance_id)
}

pub fn read_instance(conn: &Connection, instance_id: &str) -> CmdResult<CoolifyInstance> {
    conn.query_row(
        "SELECT instance_id, name, endpoint_url, coolify_version, capabilities_json, secret_ref, status, last_health_at, last_error, created_at, updated_at
         FROM coolify_instances WHERE instance_id = ?1",
        [instance_id],
        |r| {
            let caps_json: String = r.get(4)?;
            let capabilities = serde_json::from_str(&caps_json).unwrap_or_default();
            Ok(CoolifyInstance {
                instance_id: r.get(0)?,
                name: r.get(1)?,
                endpoint_url: r.get(2)?,
                coolify_version: r.get(3)?,
                capabilities,
                secret_ref: r.get(5)?,
                status: r.get(6)?,
                last_health_at: r.get(7)?,
                last_error: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "instancia Coolify no encontrada".into())
}

pub fn list_instances(conn: &Connection) -> CmdResult<Vec<CoolifyInstance>> {
    let mut stmt = conn
        .prepare(
            "SELECT instance_id, name, endpoint_url, coolify_version, capabilities_json, secret_ref, status, last_health_at, last_error, created_at, updated_at
             FROM coolify_instances ORDER BY updated_at DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| {
            let caps_json: String = r.get(4)?;
            let capabilities = serde_json::from_str(&caps_json).unwrap_or_default();
            Ok(CoolifyInstance {
                instance_id: r.get(0)?,
                name: r.get(1)?,
                endpoint_url: r.get(2)?,
                coolify_version: r.get(3)?,
                capabilities,
                secret_ref: r.get(5)?,
                status: r.get(6)?,
                last_health_at: r.get(7)?,
                last_error: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        })
        .map_err(err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}

pub fn remove_instance(conn: &Connection, instance_id: &str) -> CmdResult<bool> {
    let inst = read_instance(conn, instance_id)?;
    let _ = delete_secret(&inst.secret_ref);
    let n = conn
        .execute("DELETE FROM coolify_instances WHERE instance_id = ?1", [instance_id])
        .map_err(err)?;
    Ok(n > 0)
}

/// Comprueba conectividad, versión (`GET /api/settings.getCoolifyVersion`) y permisos (`GET /api/project.all`)
/// de una instancia Coolify sin exponer la API key.
#[cfg(test)]
pub fn test_instance_connection(conn: &Connection, instance_id: &str) -> CmdResult<CoolifyInstance> {
    let inst = read_instance(conn, instance_id)?;
    let token = load_secret(&inst.secret_ref)?
        .ok_or_else(|| "coolify_api_token_missing: secreto no encontrado en el llavero".to_string())?;
    let secrets = vec![token.clone()];
    let api_base = coolify_api_base(&inst.endpoint_url);

    let version_url = format!("{api_base}/version");
    let version = match http_get_json_authed(&version_url, &token) {
        Ok((code, body)) if (200..300).contains(&code) => {
            serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|v| {
                    v.as_str()
                        .map(str::to_string)
                        .or_else(|| v.get("version").and_then(|x| x.as_str()).map(str::to_string))
                })
                .or_else(|| {
                    let t = body.trim().trim_matches('"');
                    if t.is_empty() { None } else { Some(t.to_string()) }
                })
        }
        Ok((code, body)) if matches!(code, 401 | 403 | 429) => {
            let msg = classify_http_auth_error(code, &body, &secrets);
            let _ = conn.execute(
                "UPDATE coolify_instances SET status = 'degraded', last_error = ?2, updated_at = unixepoch() WHERE instance_id = ?1",
                params![instance_id, msg],
            );
            return Err(msg);
        }
        Ok(_) => None,
        Err(e) => {
            let (safe_e, _) = sanitize_coolify_text(&e, &secrets, 512);
            let _ = conn.execute(
                "UPDATE coolify_instances SET status = 'degraded', last_error = ?2, updated_at = unixepoch() WHERE instance_id = ?1",
                params![instance_id, safe_e],
            );
            return Err(safe_e);
        }
    };

    let projects_url = format!("{api_base}/projects");
    let (pcode, pbody) = match http_get_json_authed(&projects_url, &token) {
        Ok(res) => res,
        Err(e) => {
            let (safe_e, _) = sanitize_coolify_text(&e, &secrets, 512);
            let _ = conn.execute(
                "UPDATE coolify_instances SET status = 'degraded', last_error = ?2, updated_at = unixepoch() WHERE instance_id = ?1",
                params![instance_id, safe_e],
            );
            return Err(safe_e);
        }
    };
    if !(200..300).contains(&pcode) {
        let msg = classify_http_auth_error(pcode, &pbody, &secrets);
        let _ = conn.execute(
            "UPDATE coolify_instances SET status = 'degraded', last_error = ?2, updated_at = unixepoch() WHERE instance_id = ?1",
            params![instance_id, msg],
        );
        return Err(msg);
    }

    let caps = CoolifyCapabilities {
        version: version.clone(),
        supports_applications: true,
        supports_compose: true,
        supports_rollback_endpoint: true,
        supports_cancel_deployment: true,
        supports_save_environment: true,
        supports_deployment_logs: true,
        supports_immutable_sha: false,
        granular_permissions_known: false,
    };
    let caps_json = serde_json::to_string(&caps).map_err(err)?;
    conn.execute(
        "UPDATE coolify_instances
         SET coolify_version = ?2, capabilities_json = ?3, status = 'connected',
             last_health_at = unixepoch(), last_error = NULL, updated_at = unixepoch()
         WHERE instance_id = ?1",
        params![instance_id, version, caps_json],
    )
    .map_err(err)?;
    read_instance(conn, instance_id)
}

/// Descubre proyectos y servicios (Application y Compose) en una instancia Coolify (`GET /api/project.all`).
#[cfg(test)]
pub fn discover_projects_and_services(
    conn: &Connection,
    instance_id: &str,
) -> CmdResult<Vec<DiscoveredCoolifyService>> {
    let inst = read_instance(conn, instance_id)?;
    let token = load_secret(&inst.secret_ref)?
        .ok_or_else(|| "coolify_api_token_missing: secreto no encontrado en el llavero".to_string())?;
    let secrets = vec![token.clone()];
    let api_base = coolify_api_base(&inst.endpoint_url);
    let url = format!("{api_base}/projects");
    let (code, body) = http_get_json_authed(&url, &token)?;
    if !(200..300).contains(&code) {
        return Err(classify_http_auth_error(code, &body, &secrets));
    }
    let mut services = parse_project_all_services(&body)?;
    if services.is_empty() {
        if let Ok((acode, abody)) = http_get_json_authed(&format!("{api_base}/applications"), &token) {
            if (200..300).contains(&acode) {
                services.extend(parse_coolify_flat_resources(&abody, "application"));
            }
        }
        if let Ok((scode, sbody)) = http_get_json_authed(&format!("{api_base}/services"), &token) {
            if (200..300).contains(&scode) {
                services.extend(parse_coolify_flat_resources(&sbody, "compose"));
            }
        }
    }
    Ok(services)
}

fn parse_coolify_flat_resources(body: &str, service_kind: &str) -> Vec<DiscoveredCoolifyService> {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(body) else {
        return Vec::new();
    };
    let Some(items) = val.as_array() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in items {
        let service_id = item
            .get("uuid")
            .or_else(|| item.get("id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if service_id.is_empty() {
            continue;
        }
        let mut domains = extract_domains(item);
        if let Some(fqdn) = item.get("fqdn").and_then(|v| v.as_str()) {
            for part in fqdn.split(',') {
                let d = part.trim().trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/');
                if !d.is_empty() && !domains.iter().any(|x| x == d) {
                    domains.push(d.to_string());
                }
            }
        }
        out.push(DiscoveredCoolifyService {
            project_id: item.get("project_uuid").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            project_name: item.get("project_name").and_then(|v| v.as_str()).unwrap_or("coolify").to_string(),
            environment_name: item
                .get("environment_name")
                .and_then(|v| v.as_str())
                .unwrap_or("production")
                .to_string(),
            service_id,
            service_name: item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            service_kind: service_kind.to_string(),
            status: item.get("status").and_then(|v| v.as_str()).unwrap_or("unknown").to_string(),
            auto_deploy: item.get("auto_deploy").and_then(|v| v.as_bool()).unwrap_or(false),
            repository: item.get("git_repository").and_then(|v| v.as_str()).map(str::to_string),
            branch: item.get("git_branch").and_then(|v| v.as_str()).map(str::to_string),
            domains,
        });
    }
    out
}

fn parse_project_all_services(body: &str) -> CmdResult<Vec<DiscoveredCoolifyService>> {
    let val: serde_json::Value =
        serde_json::from_str(body).map_err(|_| "coolify_invalid_projects_json".to_string())?;
    let Some(projects) = val.as_array() else {
        return Err("coolify_invalid_projects_json: esperado array de proyectos".into());
    };
    let mut out = Vec::new();
    for proj in projects {
        let project_id = proj
            .get("projectId")
            .or_else(|| proj.get("id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let project_name = proj
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        // Coolify v0.20+ anida `environments[]`; versiones previas tienen `applications`/`compose` directos.
        if let Some(envs) = proj.get("environments").and_then(|v| v.as_array()) {
            for env in envs {
                let env_name = env
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("default")
                    .to_string();
                collect_services_from_container(&project_id, &project_name, &env_name, env, &mut out);
            }
        }
        collect_services_from_container(&project_id, &project_name, "default", proj, &mut out);
    }
    Ok(out)
}

fn collect_services_from_container(
    project_id: &str,
    project_name: &str,
    env_name: &str,
    container: &serde_json::Value,
    out: &mut Vec<DiscoveredCoolifyService>,
) {
    if let Some(apps) = container.get("applications").and_then(|v| v.as_array()) {
        for app in apps {
            let service_id = app
                .get("applicationId")
                .or_else(|| app.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if service_id.is_empty() {
                continue;
            }
            out.push(DiscoveredCoolifyService {
                project_id: project_id.to_string(),
                project_name: project_name.to_string(),
                environment_name: env_name.to_string(),
                service_id,
                service_name: app.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                service_kind: "application".into(),
                status: app
                    .get("applicationStatus")
                    .or_else(|| app.get("status"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
                auto_deploy: app.get("autoDeploy").and_then(|v| v.as_bool()).unwrap_or(false),
                repository: app.get("repository").and_then(|v| v.as_str()).map(str::to_string),
                branch: app.get("branch").and_then(|v| v.as_str()).map(str::to_string),
                domains: extract_domains(app),
            });
        }
    }
    if let Some(composes) = container.get("compose").and_then(|v| v.as_array()) {
        for cmp in composes {
            let service_id = cmp
                .get("composeId")
                .or_else(|| cmp.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            if service_id.is_empty() {
                continue;
            }
            out.push(DiscoveredCoolifyService {
                project_id: project_id.to_string(),
                project_name: project_name.to_string(),
                environment_name: env_name.to_string(),
                service_id,
                service_name: cmp.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                service_kind: "compose".into(),
                status: cmp
                    .get("composeStatus")
                    .or_else(|| cmp.get("status"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
                auto_deploy: cmp.get("autoDeploy").and_then(|v| v.as_bool()).unwrap_or(false),
                repository: cmp.get("repository").and_then(|v| v.as_str()).map(str::to_string),
                branch: cmp.get("branch").and_then(|v| v.as_str()).map(str::to_string),
                domains: extract_domains(cmp),
            });
        }
    }
}

fn extract_domains(v: &serde_json::Value) -> Vec<String> {
    v.get("domains")
        .and_then(|d| d.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    item.get("host")
                        .and_then(|h| h.as_str())
                        .or_else(|| item.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                })
                .collect()
        })
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Aprobaciones backend de un solo uso (DP-02 / DP-04)
// ---------------------------------------------------------------------------

/// Emite un token de aprobación de un solo uso ligado al destino inmutable
/// `(link_id, app_id, endpoint_url, environment, action, revision_sha)` (DP-02/DP-04).
pub fn grant_coolify_approval(
    conn: &Connection,
    link_id: i64,
    action: &str,
    revision_sha: &str,
    ttl_secs: i64,
) -> CmdResult<CoolifyApprovalGrant> {
    let link = read_link(conn, link_id)?;
    if !matches!(action, "deploy" | "rollback") {
        return Err("acción Coolify no válida (deploy o rollback)".into());
    }
    let sha = revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("revisionSha inválida para aprobación Coolify".into());
    }
    let ttl = ttl_secs.clamp(10, 300);
    let now: i64 = conn.query_row("SELECT unixepoch()", [], |r| r.get(0)).map_err(err)?;
    let expires_at = now + ttl;
    let token = format!("dkapp-{}", uuid::Uuid::new_v4());
    let hash = sha256_hex(&token);
    conn.execute(
        "INSERT INTO coolify_approvals(token_hash, link_id, action, revision_sha, target_app_id, target_endpoint_url, target_environment, expires_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![hash, link_id, action, sha, link.app_id, link.endpoint_url, link.environment, expires_at],
    )
    .map_err(err)?;
    Ok(CoolifyApprovalGrant {
        token,
        link_id,
        action: action.into(),
        revision_sha: sha.into(),
        expires_at,
    })
}

fn consume_coolify_approval(
    conn: &Connection,
    link: &CoolifyLink,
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
    let target_row: Option<(String, String, String)> = conn
        .query_row(
            "SELECT target_app_id, target_endpoint_url, target_environment FROM coolify_approvals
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
                "coolify_target_mutated: el destino cambió tras aprobar (esperado {t_app}@{t_url} [{t_env}], actual {}@{} [{}])",
                link.app_id, link.endpoint_url, link.environment
            ));
        }
    }
    let consumed = conn
        .execute(
            "UPDATE coolify_approvals SET consumed_at = unixepoch()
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

// ---------------------------------------------------------------------------
// Vínculos proyecto <-> entorno Coolify (DP-01)
// ---------------------------------------------------------------------------

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LinkCoolifyInput {
    pub project: String,
    pub environment: String,
    pub app_id: String,
    pub endpoint_url: String,
    pub auto_deploy_detected: Option<bool>,
    pub instance_id: Option<String>,
    pub coolify_project_id: Option<String>,
    pub service_kind: Option<String>,
    pub source_repo: Option<String>,
    pub source_branch: Option<String>,
    pub deploy_policy: Option<String>,
    pub health_url: Option<String>,
    pub ingress_host: Option<String>,
    pub supports_immutable_sha: Option<bool>,
    pub swarm_health_rollback: Option<bool>,
}

fn read_link(conn: &Connection, id: i64) -> CmdResult<CoolifyLink> {
    conn.query_row(
        "SELECT id, project, environment, app_id, endpoint_url, auto_deploy_detected, created_at,
                instance_id, coolify_project_id, service_kind, source_repo, source_branch,
                deploy_policy, health_url, ingress_host, supports_immutable_sha, swarm_health_rollback
         FROM coolify_links WHERE id = ?1",
        [id],
        row_to_link,
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "vínculo Coolify no encontrado".into())
}

fn row_to_link(r: &rusqlite::Row<'_>) -> rusqlite::Result<CoolifyLink> {
    Ok(CoolifyLink {
        id: r.get(0)?,
        project: r.get(1)?,
        environment: r.get(2)?,
        app_id: r.get(3)?,
        endpoint_url: r.get(4)?,
        auto_deploy_detected: r.get::<_, i64>(5)? != 0,
        created_at: r.get(6)?,
        instance_id: r.get(7)?,
        coolify_project_id: r.get(8)?,
        service_kind: r.get(9)?,
        source_repo: r.get(10)?,
        source_branch: r.get(11)?,
        deploy_policy: r.get(12)?,
        health_url: r.get(13)?,
        ingress_host: r.get(14)?,
        supports_immutable_sha: r.get::<_, i64>(15)? != 0,
        swarm_health_rollback: r.get::<_, i64>(16)? != 0,
    })
}

pub fn list_links(conn: &Connection, project: &str) -> CmdResult<Vec<CoolifyLink>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project, environment, app_id, endpoint_url, auto_deploy_detected, created_at,
                    instance_id, coolify_project_id, service_kind, source_repo, source_branch,
                    deploy_policy, health_url, ingress_host, supports_immutable_sha, swarm_health_rollback
             FROM coolify_links WHERE project = ?1 ORDER BY environment ASC",
        )
        .map_err(err)?;
    let rows = stmt.query_map([project], row_to_link).map_err(err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}

pub fn unlink_service(conn: &Connection, link_id: i64) -> CmdResult<bool> {
    // Elimina referencias locales de secretos de entorno del vínculo sin borrar recursos remotos en Coolify.
    let mut stmt = conn
        .prepare("SELECT secret_ref FROM coolify_env_refs WHERE link_id = ?1 AND secret_ref IS NOT NULL")
        .map_err(err)?;
    let refs: Vec<String> = stmt
        .query_map([link_id], |r| r.get(0))
        .map_err(err)?
        .filter_map(Result::ok)
        .collect();
    for sref in refs {
        let _ = delete_secret(&sref);
    }
    let n = conn
        .execute("DELETE FROM coolify_links WHERE id = ?1", [link_id])
        .map_err(err)?;
    Ok(n > 0)
}

pub fn save_link(conn: &Connection, resolved_project: &str, input: LinkCoolifyInput) -> CmdResult<CoolifyLink> {
    if !matches!(input.environment.as_str(), "staging" | "production") {
        return Err("entorno Coolify no válido (usa staging o production)".into());
    }
    let app_id = validate_coolify_app_id(&input.app_id)?;
    let url = validate_coolify_url(&input.endpoint_url)?;
    let service_kind = validate_service_kind(input.service_kind.as_deref())?;
    let deploy_policy = validate_deploy_policy(input.deploy_policy.as_deref())?;
    if input.environment == "production" && deploy_policy == "auto_staging" {
        return Err("coolify_production_policy_forbidden: producción no permite política auto_staging".into());
    }
    let health_url = match input.health_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(h) => Some(validate_coolify_url(h)?),
        None => None,
    };
    let ingress_host = match input.ingress_host.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(ih) => Some(validate_ingress_host(ih)?),
        None => None,
    };
    let auto_dep = i64::from(input.auto_deploy_detected.unwrap_or(false));
    let instance_id = input.instance_id.unwrap_or_default().trim().to_string();
    let coolify_project_id = input.coolify_project_id.unwrap_or_default().trim().to_string();
    let source_repo = input.source_repo.unwrap_or_default().trim().to_string();
    let source_branch = input.source_branch.unwrap_or_default().trim().to_string();
    let supports_immutable = i64::from(input.supports_immutable_sha.unwrap_or(false));
    let swarm_rollback = i64::from(input.swarm_health_rollback.unwrap_or(false));

    conn.execute(
        "INSERT INTO coolify_links(
            project, environment, app_id, endpoint_url, auto_deploy_detected,
            instance_id, coolify_project_id, service_kind, source_repo, source_branch,
            deploy_policy, health_url, ingress_host, supports_immutable_sha, swarm_health_rollback
         )
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(project, environment) DO UPDATE
           SET app_id = excluded.app_id,
               endpoint_url = excluded.endpoint_url,
               auto_deploy_detected = excluded.auto_deploy_detected,
               instance_id = excluded.instance_id,
               coolify_project_id = excluded.coolify_project_id,
               service_kind = excluded.service_kind,
               source_repo = excluded.source_repo,
               source_branch = excluded.source_branch,
               deploy_policy = excluded.deploy_policy,
               health_url = excluded.health_url,
               ingress_host = excluded.ingress_host,
               supports_immutable_sha = excluded.supports_immutable_sha,
               swarm_health_rollback = excluded.swarm_health_rollback",
        params![
            resolved_project,
            input.environment,
            app_id,
            url,
            auto_dep,
            instance_id,
            coolify_project_id,
            service_kind,
            source_repo,
            source_branch,
            deploy_policy,
            health_url,
            ingress_host,
            supports_immutable,
            swarm_rollback
        ],
    )
    .map_err(err)?;
    let id: i64 = conn
        .query_row(
            "SELECT id FROM coolify_links WHERE project = ?1 AND environment = ?2",
            params![resolved_project, input.environment],
            |r| r.get(0),
        )
        .map_err(err)?;
    read_link(conn, id)
}

// ---------------------------------------------------------------------------
// Variables de entorno y referencias a secretos (0 secretos en SQLite/logs/agentes)
// ---------------------------------------------------------------------------

pub fn upsert_env_ref(conn: &Connection, input: UpsertEnvRefInput) -> CmdResult<CoolifyEnvRef> {
    let _link = read_link(conn, input.link_id)?;
    let var_name = validate_env_var_name(&input.var_name)?;
    let scope = input.scope.as_deref().unwrap_or("runtime").trim();
    if !matches!(scope, "runtime" | "build_arg" | "build_secret") {
        return Err("coolify_invalid_env_scope: usa runtime, build_arg o build_secret".into());
    }
    let is_secret = input.is_secret || scope == "build_secret";
    let (plain_val, secret_ref) = if is_secret {
        let sref = secret_ref_for_env(input.link_id, scope, &var_name);
        store_secret(&sref, &input.value)?;
        (None, Some(sref))
    } else {
        if input.value.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
            return Err("coolify_invalid_env_value: caracteres de control prohibidos".into());
        }
        // Si antes era secreto, limpiar el llavero.
        let old_ref = secret_ref_for_env(input.link_id, scope, &var_name);
        let _ = delete_secret(&old_ref);
        (Some(input.value), None)
    };
    conn.execute(
        "INSERT INTO coolify_env_refs(link_id, var_name, scope, is_secret, plain_value, secret_ref, updated_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, unixepoch())
         ON CONFLICT(link_id, var_name, scope) DO UPDATE
           SET is_secret = excluded.is_secret,
               plain_value = excluded.plain_value,
               secret_ref = excluded.secret_ref,
               updated_at = unixepoch()",
        params![input.link_id, var_name, scope, i64::from(is_secret), plain_val, secret_ref],
    )
    .map_err(err)?;
    conn.query_row(
        "SELECT id, link_id, var_name, scope, is_secret, plain_value, secret_ref, updated_at
         FROM coolify_env_refs WHERE link_id = ?1 AND var_name = ?2 AND scope = ?3",
        params![input.link_id, var_name, scope],
        row_to_env_ref,
    )
    .map_err(err)
}

fn row_to_env_ref(r: &rusqlite::Row<'_>) -> rusqlite::Result<CoolifyEnvRef> {
    let is_secret = r.get::<_, i64>(4)? != 0;
    Ok(CoolifyEnvRef {
        id: r.get(0)?,
        link_id: r.get(1)?,
        var_name: r.get(2)?,
        scope: r.get(3)?,
        is_secret,
        plain_value: if is_secret { None } else { r.get(5)? },
        secret_ref: if is_secret { r.get(6)? } else { None },
        updated_at: r.get(7)?,
    })
}

pub fn list_env_refs(conn: &Connection, link_id: i64) -> CmdResult<Vec<CoolifyEnvRef>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, link_id, var_name, scope, is_secret, plain_value, secret_ref, updated_at
             FROM coolify_env_refs WHERE link_id = ?1 ORDER BY scope ASC, var_name ASC",
        )
        .map_err(err)?;
    let rows = stmt.query_map([link_id], row_to_env_ref).map_err(err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}

pub fn delete_env_ref(conn: &Connection, link_id: i64, var_name: &str, scope: &str) -> CmdResult<bool> {
    let sref = secret_ref_for_env(link_id, scope, var_name);
    let _ = delete_secret(&sref);
    let n = conn
        .execute(
            "DELETE FROM coolify_env_refs WHERE link_id = ?1 AND var_name = ?2 AND scope = ?3",
            params![link_id, var_name, scope],
        )
        .map_err(err)?;
    Ok(n > 0)
}

/// Resuelve las referencias de entorno/secretos en memoria justo a tiempo y las envía
/// a `POST /api/application.saveEnvironment` sin escribir secretos en SQLite ni logs.
#[cfg(test)]
pub fn sync_env_to_coolify(
    conn: &Connection,
    link_id: i64,
    explicit_token: Option<&str>,
    create_env_file: bool,
) -> CmdResult<usize> {
    let link = read_link(conn, link_id)?;
    if link.service_kind != "application" {
        return Err("coolify_env_sync_unsupported: saveEnvironment aplica a servicios tipo application".into());
    }
    let token = resolve_api_token(conn, &link, explicit_token)?;
    let refs = list_env_refs(conn, link_id)?;
    let mut env_lines = Vec::new();
    let mut build_arg_lines = Vec::new();
    let mut build_secret_lines = Vec::new();
    let mut active_secrets = vec![token.clone()];

    for item in &refs {
        let resolved_val = if item.is_secret {
            let sref = item
                .secret_ref
                .as_deref()
                .ok_or_else(|| format!("coolify_secret_ref_missing: {}", item.var_name))?;
            let secret = load_secret(sref)?.ok_or_else(|| {
                format!("coolify_secret_missing_in_keyring: {} ({sref})", item.var_name)
            })?;
            active_secrets.push(secret.clone());
            secret
        } else {
            item.plain_value.clone().unwrap_or_default()
        };
        let line = format!("{}={}", item.var_name, resolved_val);
        match item.scope.as_str() {
            "runtime" => env_lines.push(line),
            "build_arg" => build_arg_lines.push(line),
            "build_secret" => build_secret_lines.push(line),
            _ => {}
        }
    }

    let api_base = coolify_api_base(&link.endpoint_url);
    let endpoint = if link.service_kind == "compose" {
        format!("{api_base}/services/{}/envs/bulk", link.app_id)
    } else {
        format!("{api_base}/applications/{}/envs/bulk", link.app_id)
    };
    let mut data_items = Vec::with_capacity(refs.len());
    for item in &refs {
        let resolved_val = if item.is_secret {
            let sref = item.secret_ref.as_deref().unwrap_or("");
            load_secret(sref)?.unwrap_or_default()
        } else {
            item.plain_value.clone().unwrap_or_default()
        };
        data_items.push(serde_json::json!({
            "key": item.var_name,
            "value": resolved_val,
            "is_preview": false,
            "is_build_time": matches!(item.scope.as_str(), "build_arg" | "build_secret"),
            "is_literal": true,
            "is_multiline": resolved_val.contains('\n'),
        }));
    }
    let _ = (env_lines, build_arg_lines, build_secret_lines, create_env_file);
    let payload = serde_json::json!({ "data": data_items }).to_string();

    let (code, body) = http_patch_json(&endpoint, &token, &payload)?;
    if !(200..300).contains(&code) {
        return Err(classify_http_auth_error(code, &body, &active_secrets));
    }
    Ok(refs.len())
}

// ---------------------------------------------------------------------------
// Coordinación con automation, admission, GitHub CI, Browser QA y Jev
// ---------------------------------------------------------------------------

fn check_kill_switch_and_revocations(conn: &Connection, link: &CoolifyLink) -> CmdResult<()> {
    if automation::is_global_paused(conn)? {
        return Err("coolify_kill_switch_active: las automatizaciones globales están pausadas".into());
    }
    let target_key = format!("coolify:{}:{}", link.environment, link.app_id);
    let revoked: Option<String> = conn
        .query_row(
            "SELECT scope_kind || ':' || scope_value FROM automation_revocations
             WHERE (scope_kind = 'provider' AND scope_value = 'coolify')
                OR (scope_kind = 'target' AND scope_value = ?1)
             LIMIT 1",
            [&target_key],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(scope) = revoked {
        return Err(format!("coolify_revoked: ámbito revocado ({scope})"));
    }
    Ok(())
}

fn assert_no_uncertain_pending(conn: &Connection, link_id: i64) -> CmdResult<()> {
    let uncertain_id: Option<i64> = conn
        .query_row(
            "SELECT id FROM coolify_deployments WHERE link_id = ?1 AND status = 'uncertain' ORDER BY id DESC LIMIT 1",
            [link_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(uid) = uncertain_id {
        return Err(format!(
            "coolify_uncertain_reconciliation_required: el despliegue #{uid} está en estado incierto; consulta Coolify antes de reintentar"
        ));
    }
    Ok(())
}

fn deployment_idempotency_key(link_id: i64, action: &str, revision_sha: &str, image_digest: Option<&str>) -> String {
    format!(
        "{link_id}:{action}:{revision_sha}:{}",
        image_digest.unwrap_or("-")
    )
}

/// Evalúa compuertas de coordinación con CI (GitHub), Browser QA, política y kill-switch (DP-02 / QA-05).
pub fn evaluate_delivery_gate(
    conn: &Connection,
    link: &CoolifyLink,
    action: &str,
    revision_sha: &str,
    image_digest: Option<&str>,
    coord: &DeliveryCoordinationInput,
) -> CmdResult<()> {
    check_kill_switch_and_revocations(conn, link)?;
    assert_no_uncertain_pending(conn, link.id)?;

    if action == "deploy" {
        if !coord.ci_green {
            return Err("coolify_ci_not_green: CI en GitHub no está verde para esta revisión".into());
        }
        if coord.ci_sha.trim() != revision_sha.trim() {
            return Err(format!(
                "coolify_ci_sha_mismatch: CI verificó '{}', pero el despliegue solicita '{}'",
                coord.ci_sha.trim(),
                revision_sha.trim()
            ));
        }
        if link.auto_deploy_detected && !coord.allow_with_auto_deploy.unwrap_or(false) {
            return Err(
                "coolify_auto_deploy_conflict: auto-deploy nativo detectado; observa/reconcilia antes de disparar por API"
                    .into(),
            );
        }
        if coord.automated && link.environment == "production" {
            return Err(
                "coolify_production_auto_forbidden: producción nunca hereda despliegue automático"
                    .into(),
            );
        }
        if coord.automated
            && link.deploy_policy == "auto_staging"
            && !link.supports_immutable_sha
            && image_digest.map(str::trim).filter(|s| !s.is_empty()).is_none()
        {
            return Err(
                "coolify_immutable_revision_required: automatización protegida exige digest/revisión inmutable verificable"
                    .into(),
            );
        }
        if link.environment == "production" {
            let qa = coord.qa_smoke_status.as_deref().unwrap_or("pending").trim();
            match qa {
                "passed" => {}
                "not_applicable" => {
                    if coord
                        .qa_justification
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .is_none()
                    {
                        return Err(
                            "coolify_qa_justification_required: marcar QA no aplicable exige justificación explícita"
                                .into(),
                        );
                    }
                }
                other => {
                    return Err(format!(
                        "coolify_qa_smoke_required: promoción a producción requiere Browser QA smoke en staging (estado actual: '{other}')"
                    ));
                }
            }
        }
    }
    Ok(())
}

/// Planifica un despliegue coordinado con CI, Browser QA, `automation` (presupuesto/kill-switch) y `admission`.
pub fn plan_coordinated_deploy(
    conn: &mut Connection,
    link_id: i64,
    revision_sha: &str,
    image_digest: Option<&str>,
    approval_token: Option<&str>,
    coord: &DeliveryCoordinationInput,
) -> CmdResult<CoolifyDeployment> {
    let link = read_link(conn, link_id)?;
    let sha = revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("revisionSha inválida para despliegue".into());
    }
    evaluate_delivery_gate(conn, &link, "deploy", sha, image_digest, coord)?;

    // Idempotencia: si ya existe un despliegue activo (`planned` o `running`) para esta misma revisión y destino, devolverlo sin duplicar.
    let idem_key = deployment_idempotency_key(link_id, "deploy", sha, image_digest);
    if let Some(existing_id) = conn
        .query_row(
            "SELECT id FROM coolify_deployments
             WHERE link_id = ?1 AND idempotency_key = ?2 AND status IN ('planned','running')
             ORDER BY id DESC LIMIT 1",
            params![link_id, idem_key],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .map_err(err)?
    {
        return read_deployment(conn, existing_id);
    }

    let prod_approved = if link.environment == "production" {
        consume_coolify_approval(conn, &link, "deploy", sha, approval_token, "coolify_production_gate_required")?;
        true
    } else {
        false
    };

    let automation_action_id = if coord.automated {
        let incident_key = coord
            .incident_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "coolify_incident_key_required: despliegue automático exige incidentKey para presupuesto".to_string())?;
        let target_key = format!("coolify:{}:{}", link.environment, link.app_id);
        let intent = serde_json::json!({
            "linkId": link.id,
            "appId": link.app_id,
            "environment": link.environment,
            "revisionSha": sha,
            "imageDigest": image_digest,
        })
        .to_string();
        let reserved = automation::reserve_action(
            conn,
            automation::ReserveRequest {
                project: link.project.clone(),
                incident_key: incident_key.to_string(),
                objective: Some(format!("Deploy Coolify {} ({})", link.app_id, link.environment)),
                policy: Some(link.deploy_policy.clone()),
                kind: "staging_deploy".into(),
                provider: "coolify".into(),
                target_key,
                head_sha: Some(sha.to_string()),
                intent_json: intent,
            },
            &link.project,
        )?;
        Some(reserved.id)
    } else {
        None
    };

    conn.execute(
        "INSERT INTO coolify_deployments(
            link_id, revision_sha, image_digest, action, status, production_gate_approved,
            target_app_id, target_endpoint_url, target_environment,
            idempotency_key, automation_action_id, encargo_id, updated_at
         )
         VALUES(?1, ?2, ?3, 'deploy', 'planned', ?4, ?5, ?6, ?7, ?8, ?9, ?10, unixepoch())",
        params![
            link_id,
            sha,
            image_digest,
            i64::from(prod_approved),
            link.app_id,
            link.endpoint_url,
            link.environment,
            idem_key,
            automation_action_id,
            coord.encargo_id
        ],
    )
    .map_err(err)?;
    let dep_id = conn.last_insert_rowid();
    record_dep_event(conn, dep_id, "planned", &format!("Despliegue planificado para SHA {sha} ({})", link.environment));
    if let Some(eid) = coord.encargo_id {
        let _ = admission::record_stage_event(
            conn,
            eid,
            &link.project,
            "entrega",
            "coolify_planned",
            &format!("Despliegue #{dep_id} planificado ({} @ {sha})", link.environment),
            "coolify",
        );
    }
    read_deployment(conn, dep_id)
}

/// Planifica un despliegue verificable exigiendo token de aprobación backend para producción (DP-02).
/// Nunca confía únicamente en booleanos enviados por el frontend.
pub fn plan_deploy(
    conn: &Connection,
    link_id: i64,
    revision_sha: &str,
    image_digest: Option<&str>,
    approval_token: Option<&str>,
) -> CmdResult<CoolifyDeployment> {
    let link = read_link(conn, link_id)?;
    check_kill_switch_and_revocations(conn, &link)?;
    assert_no_uncertain_pending(conn, link_id)?;
    let sha = revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("revisionSha inválida para despliegue".into());
    }
    let idem_key = deployment_idempotency_key(link_id, "deploy", sha, image_digest);
    if let Some(existing_id) = conn
        .query_row(
            "SELECT id FROM coolify_deployments
             WHERE link_id = ?1 AND idempotency_key = ?2 AND status IN ('planned','running')
             ORDER BY id DESC LIMIT 1",
            params![link_id, idem_key],
            |r| r.get::<_, i64>(0),
        )
        .optional()
        .map_err(err)?
    {
        return read_deployment(conn, existing_id);
    }
    let prod_approved = if link.environment == "production" {
        consume_coolify_approval(conn, &link, "deploy", sha, approval_token, "coolify_production_gate_required")?;
        true
    } else {
        false
    };
    conn.execute(
        "INSERT INTO coolify_deployments(
            link_id, revision_sha, image_digest, action, status, production_gate_approved,
            target_app_id, target_endpoint_url, target_environment, idempotency_key, updated_at
         )
         VALUES(?1, ?2, ?3, 'deploy', 'planned', ?4, ?5, ?6, ?7, ?8, unixepoch())",
        params![
            link_id,
            sha,
            image_digest,
            i64::from(prod_approved),
            link.app_id,
            link.endpoint_url,
            link.environment,
            idem_key
        ],
    )
    .map_err(err)?;
    let dep_id = conn.last_insert_rowid();
    record_dep_event(conn, dep_id, "planned", &format!("Despliegue planificado para SHA {sha}"));
    read_deployment(conn, dep_id)
}

/// Planifica un rollback con token de aprobación backend separado; nunca permite restaurar DB/volúmenes automáticamente (DP-04).
#[cfg(test)]
pub fn plan_rollback(
    conn: &Connection,
    link_id: i64,
    target_revision_sha: &str,
    approval_token: Option<&str>,
    restore_db_or_volumes: bool,
) -> CmdResult<CoolifyDeployment> {
    plan_rollback_with_id(conn, link_id, target_revision_sha, None, approval_token, restore_db_or_volumes)
}

pub fn plan_rollback_with_id(
    conn: &Connection,
    link_id: i64,
    target_revision_sha: &str,
    rollback_id: Option<&str>,
    approval_token: Option<&str>,
    restore_db_or_volumes: bool,
) -> CmdResult<CoolifyDeployment> {
    let link = read_link(conn, link_id)?;
    check_kill_switch_and_revocations(conn, &link)?;
    assert_no_uncertain_pending(conn, link_id)?;
    if restore_db_or_volumes {
        return Err("coolify_db_restore_forbidden: nunca se restauran bases de datos o volúmenes automáticamente".into());
    }
    let sha = target_revision_sha.trim();
    if sha.len() < 7 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("targetRevisionSha inválida para rollback".into());
    }
    let clean_rb_id = match rollback_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => Some(validate_coolify_app_id(id)?),
        None => None,
    };
    consume_coolify_approval(conn, &link, "rollback", sha, approval_token, "coolify_rollback_auth_required")?;
    let idem_key = deployment_idempotency_key(link_id, "rollback", sha, clean_rb_id.as_deref());
    conn.execute(
        "INSERT INTO coolify_deployments(
            link_id, revision_sha, action, status, production_gate_approved,
            target_app_id, target_endpoint_url, target_environment, rollback_id, idempotency_key, updated_at
         )
         VALUES(?1, ?2, 'rollback', 'planned', 1, ?3, ?4, ?5, ?6, ?7, unixepoch())",
        params![
            link_id,
            sha,
            link.app_id,
            link.endpoint_url,
            link.environment,
            clean_rb_id,
            idem_key
        ],
    )
    .map_err(err)?;
    let dep_id = conn.last_insert_rowid();
    record_dep_event(conn, dep_id, "rollback_planned", &format!("Rollback planificado hacia SHA {sha}"));
    read_deployment(conn, dep_id)
}

// ---------------------------------------------------------------------------
// Inmutabilidad del destino, ejecución, verificación, reconciliación y polling
// ---------------------------------------------------------------------------

/// Verifica que el destino del link (`app_id`, `endpoint_url`, `environment`) no haya mutado
/// desde que se creó el plan/despliegue (DP-01..04).
pub fn assert_deployment_target_immutable(conn: &Connection, deployment_id: i64, link: &CoolifyLink) -> CmdResult<()> {
    let snap: (String, String, String) = conn
        .query_row(
            "SELECT target_app_id, target_endpoint_url, target_environment FROM coolify_deployments WHERE id = ?1",
            [deployment_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(err)?;
    if !snap.0.is_empty() && (snap.0 != link.app_id || snap.1 != link.endpoint_url || snap.2 != link.environment) {
        return Err(format!(
            "coolify_target_mutated: el vínculo cambió tras planificar (esperado {}@{} [{}], actual {}@{} [{}])",
            snap.0, snap.1, snap.2, link.app_id, link.endpoint_url, link.environment
        ));
    }
    Ok(())
}

fn build_deploy_request(link: &CoolifyLink, dep: &CoolifyDeployment) -> (String, String) {
    let api_base = coolify_api_base(&link.endpoint_url);
    if let Some(tag) = rollback_tag(dep) {
        let endpoint = format!("{api_base}/applications/{}/rollback", link.app_id);
        return (endpoint, serde_json::json!({ "commit": tag }).to_string());
    }
    // Coolify despliega el commit configurado en la aplicación; `POST /deploy` no admite SHA en el cuerpo.
    // La correspondencia con `revision_sha` se comprueba al verificar (`coolify_api::judge`).
    (format!("{api_base}/deploy?uuid={}&force=false", link.app_id), "{}".to_string())
}

fn status_query_url(link: &CoolifyLink) -> Result<String, String> {
    let safe_id = validate_coolify_app_id(&link.app_id)?;
    let api_base = coolify_api_base(&link.endpoint_url);
    if link.service_kind == "compose" {
        Ok(format!("{api_base}/services/{safe_id}"))
    } else {
        Ok(format!("{api_base}/applications/{safe_id}"))
    }
}

const COMPOSE_UNSUPPORTED: &str = "coolify_compose_tracking_unsupported: los servicios compose no tienen cola de despliegues \
con commit en la API de Coolify; no se pueden reconciliar ni verificar por SHA";

fn deployments_list_url(link: &CoolifyLink) -> Result<String, String> {
    if link.service_kind == "compose" {
        return Err(COMPOSE_UNSUPPORTED.into());
    }
    let safe_id = validate_coolify_app_id(&link.app_id)?;
    let api_base = coolify_api_base(&link.endpoint_url);
    Ok(format!("{api_base}/deployments/applications/{safe_id}?skip=0&take=20"))
}

fn record_dep_event(conn: &Connection, deployment_id: i64, event_kind: &str, detail: &str) {
    let _ = conn.execute(
        "INSERT INTO coolify_deployment_events(deployment_id, event_kind, detail) VALUES(?1, ?2, ?3)",
        params![deployment_id, event_kind, detail],
    );
}

fn reconcile_linked_automation(conn: &Connection, dep: &CoolifyDeployment, target_status: &str, observed: &str) {
    if let Some(aid) = dep.automation_action_id {
        let _ = automation::reconcile_action(conn, aid, target_status, Some(observed));
    }
}

/// Transporte HTTP de las operaciones que consultan o cancelan en Coolify. Inyectable en pruebas
/// para comprobar que ninguna espera de red retiene el mutex de SQLite (B-05).
trait Transport {
    fn get(&self, url: &str, token: &str) -> Result<(u16, String), String>;
    fn post(&self, url: &str, token: &str, body: &str) -> Result<(u16, String), String>;
    fn health(&self, url: &str) -> Result<u16, String>;
}

struct Live;

impl Transport for Live {
    fn get(&self, url: &str, token: &str) -> Result<(u16, String), String> {
        http_get_json_authed(url, token)
    }
    fn post(&self, url: &str, token: &str, body: &str) -> Result<(u16, String), String> {
        http_post_json(url, token, body)
    }
    fn health(&self, url: &str) -> Result<u16, String> {
        http_get_health(url)
    }
}

/// No cambia configuración externa. Coolify /deploy ignora SHA: solo se permite disparar una aplicación
/// ya fijada al commit aprobado. El commit efectivo se comprueba de nuevo al terminar.
fn preflight_revision<T: Transport>(t: &T, link: &CoolifyLink, dep: &CoolifyDeployment, token: &str) -> CmdResult<()> {
    if link.service_kind == "compose" { return Err(COMPOSE_UNSUPPORTED.into()); }
    if let Some(tag) = rollback_tag(dep) {
        if !api::commit_matches(&dep.revision_sha, None, tag) {
            return Err("coolify_rollback_revision_unverifiable: la etiqueta de rollback debe ser el SHA completo aprobado; no se ha enviado el rollback".into());
        }
        return Ok(());
    }
    let (code, body) = t.get(&status_query_url(link)?, token)?;
    if !(200..300).contains(&code) {
        return Err(classify_http_auth_error(code, &body, &[token.to_string()]));
    }
    #[derive(Deserialize)]
    struct Config { git_commit_sha: Option<String> }
    let configured = serde_json::from_str::<Config>(&body).ok().and_then(|c| c.git_commit_sha).unwrap_or_default();
    if !api::commit_matches(&dep.revision_sha, None, &configured) {
        return Err("coolify_revision_not_pinned: configura git_commit_sha de la aplicación con el SHA aprobado antes de desplegar; no se ha enviado el despliegue".into());
    }
    Ok(())
}

fn deployment_url(link: &CoolifyLink, deployment_uuid: &str) -> Result<String, String> {
    let safe = validate_coolify_app_id(deployment_uuid)?;
    Ok(format!("{}/deployments/{safe}", coolify_api_base(&link.endpoint_url)))
}

/// Etiqueta de imagen que Coolify registra como `commit` en un rollback.
fn rollback_tag(dep: &CoolifyDeployment) -> Option<&str> {
    (dep.action == "rollback").then(|| {
        dep.rollback_id
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or(&dep.revision_sha)
    })
}

fn expectation(dep: &CoolifyDeployment) -> api::Expectation<'_> {
    api::Expectation {
        deployment_uuid: dep.provider_deployment_id.as_deref().unwrap_or("").trim(),
        revision_sha: &dep.revision_sha,
        rollback_tag: rollback_tag(dep),
        image_digest: dep.image_digest.as_deref(),
    }
}

/// `deployment_uuid` de la respuesta 2xx del despliegue o rollback, según el contrato publicado.
fn provider_uuid_from_accept(link: &CoolifyLink, dep: &CoolifyDeployment, body: &str) -> Result<String, String> {
    let uuid = if dep.action == "rollback" {
        api::parse_rollback_response(body)?
    } else {
        api::parse_deploy_response(body, &link.app_id)?
    };
    validate_coolify_app_id(&uuid)
}

/// Una respuesta 2xx solo es "aceptado" si identifica el despliegue. Si no se entiende, Coolify pudo
/// encolarlo igualmente: queda `uncertain` (ni éxito ni fallo) hasta reconciliar.
fn settle_accepted(
    conn: &Connection,
    dep: &CoolifyDeployment,
    link: &CoolifyLink,
    code: u16,
    body: &str,
    secrets: &[String],
) -> CmdResult<CoolifyDeployment> {
    match provider_uuid_from_accept(link, dep, body) {
        Ok(pid) => {
            let _ = conn.execute(
                "UPDATE coolify_deployments SET provider_deployment_id = ?2, updated_at = unixepoch() WHERE id = ?1 AND status = 'running'",
                params![dep.id, pid],
            );
            record_dep_event(conn, dep.id, "accepted", &format!("Coolify aceptó HTTP {code}"));
            read_deployment(conn, dep.id)
        }
        Err(e) => {
            let raw = format!("coolify_deploy_response_unrecognized: HTTP {code} sin identificador de despliegue interpretable ({e})");
            let (msg, _) = sanitize_coolify_text(&raw, secrets, 512);
            let _ = conn.execute(
                "UPDATE coolify_deployments
                 SET status = 'uncertain', failure_category = 'platform', failure_summary = ?2, updated_at = unixepoch()
                 WHERE id = ?1 AND status = 'running'",
                params![dep.id, msg],
            );
            reconcile_linked_automation(conn, dep, "uncertain", &msg);
            record_dep_event(conn, dep.id, "uncertain", &msg);
            Err(msg)
        }
    }
}

fn mark_failed(conn: &Connection, dep: &CoolifyDeployment, category: &str, msg: &str, latency_ms: Option<i64>) {
    let _ = conn.execute(
        "UPDATE coolify_deployments
         SET status = 'failed', failure_category = ?2, failure_summary = ?3, terminal_detected_at = unixepoch(),
             detection_latency_ms = COALESCE(?4, detection_latency_ms), updated_at = unixepoch()
         WHERE id = ?1 AND status IN ('running', 'uncertain')",
        params![dep.id, category, msg, latency_ms],
    );
    reconcile_linked_automation(conn, dep, "failed", msg);
    record_dep_event(conn, dep.id, "failed", msg);
}

fn mark_uncertain(conn: &Connection, dep: &CoolifyDeployment, msg: &str) {
    let _ = conn.execute(
        "UPDATE coolify_deployments SET status = 'uncertain', failure_summary = ?2, updated_at = unixepoch()
         WHERE id = ?1 AND status IN ('running', 'uncertain')",
        params![dep.id, msg],
    );
    reconcile_linked_automation(conn, dep, "uncertain", msg);
}

fn resolve_real_ingress_host(
    link: &CoolifyLink,
    parsed_app: Option<&serde_json::Value>,
    health_url: Option<&str>,
) -> Option<String> {
    let api_host = extract_host_from_url(&link.endpoint_url);
    let mut candidates: Vec<String> = Vec::new();
    if let Some(ih) = link.ingress_host.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        candidates.push(ih.to_ascii_lowercase());
    }
    if let Some(v) = parsed_app {
        for d in extract_domains(v) {
            if let Ok(valid) = validate_ingress_host(&d) {
                candidates.push(valid);
            }
        }
        if let Some(ih) = v.get("ingressHost").and_then(|x| x.as_str()) {
            if let Ok(valid) = validate_ingress_host(ih) {
                candidates.push(valid);
            }
        }
    }
    if let Some(hurl) = health_url.or(link.health_url.as_deref()) {
        if let Some(h) = extract_host_from_url(hurl) {
            candidates.push(h);
        }
    }
    // Excluir el host del panel/API de Coolify como destino de ingress (requisito H4.6).
    candidates.into_iter().find(|c| api_host.as_deref() != Some(c.as_str()))
}

/// Dispara un despliegue o rollback planificado contra la API real de Coolify (DP-02..04).
/// Una respuesta HTTP 2xx solo confirma aceptación (`running`); NUNCA marca `verified`
/// hasta comprobar la finalización efectiva, el estado del servicio y la correspondencia
/// exacta con el SHA/digest autorizado vía `verify_deployment_via_api`.
#[cfg(test)]
pub fn execute_deployment_via_api(
    conn: &Connection,
    deployment_id: i64,
    api_token: &str,
) -> CmdResult<CoolifyDeployment> {
    execute_deployment_with_optional_token(conn, deployment_id, Some(api_token))
}

#[cfg(test)]
pub fn execute_deployment_with_optional_token(
    conn: &Connection,
    deployment_id: i64,
    explicit_token: Option<&str>,
) -> CmdResult<CoolifyDeployment> {
    let dep = read_deployment(conn, deployment_id)?;
    if dep.status != "planned" {
        return Err(format!("coolify_invalid_state: esperado planned, actual {}", dep.status));
    }
    let link = read_link(conn, dep.link_id)?;
    check_kill_switch_and_revocations(conn, &link)?;
    assert_deployment_target_immutable(conn, deployment_id, &link)?;
    if link.environment == "production" && !dep.production_gate_approved {
        return Err("coolify_production_gate_required: producción exige aprobación explícita separada".into());
    }
    let token = resolve_api_token(conn, &link, explicit_token)?;
    let secrets = collect_known_secrets_for_redaction(conn, Some(link.id), Some(&token));

    let claimed = conn
        .execute(
            "UPDATE coolify_deployments SET status = 'running', updated_at = unixepoch() WHERE id = ?1 AND status = 'planned'",
            [deployment_id],
        )
        .map_err(err)?;
    if claimed != 1 {
        return Err("coolify_concurrent_transition: el despliegue ya fue reclamado por otra operación".into());
    }
    reconcile_linked_automation(conn, &dep, "running", "despliegue enviado a Coolify");

    if let Err(e) = preflight_revision(&Live, &link, &dep, &token) {
        let msg = sanitize_coolify_text(&e, &secrets, 512).0;
        mark_failed(conn, &dep, "configuration", &msg, None);
        return Err(msg);
    }
    let (endpoint, payload) = build_deploy_request(&link, &dep);
    match http_post_json(&endpoint, &token, &payload) {
        Ok((code, body)) if (200..300).contains(&code) => settle_accepted(conn, &dep, &link, code, &body, &secrets),
        Ok((code, body)) => {
            let msg = classify_http_auth_error(code, &body, &secrets);
            let cat = if matches!(code, 401 | 403) { "credentials" } else { "platform" };
            let _ = conn.execute(
                "UPDATE coolify_deployments
                 SET status = 'failed', failure_category = ?2, failure_summary = ?3,
                     terminal_detected_at = unixepoch(), updated_at = unixepoch()
                 WHERE id = ?1",
                params![deployment_id, cat, msg],
            );
            reconcile_linked_automation(conn, &dep, "failed", &msg);
            record_dep_event(conn, deployment_id, "failed", &msg);
            Err(msg)
        }
        Err(e) => {
            let (safe_e, _) = sanitize_coolify_text(&e, &secrets, 512);
            let _ = conn.execute(
                "UPDATE coolify_deployments
                 SET status = 'uncertain', failure_category = 'network', failure_summary = ?2, updated_at = unixepoch()
                 WHERE id = ?1",
                params![deployment_id, safe_e],
            );
            reconcile_linked_automation(conn, &dep, "uncertain", &safe_e);
            record_dep_event(conn, deployment_id, "uncertain", &safe_e);
            Err(safe_e)
        }
    }
}


struct VerifyPrep {
    dep: CoolifyDeployment,
    link: CoolifyLink,
    token: String,
    secrets: Vec<String>,
    url: String,
    health_url: Option<String>,
    started: Instant,
}

struct VerifyFetched {
    http: Result<(u16, String), String>,
    judged: Option<Result<api::Judgement, String>>,
    health: Option<Result<u16, String>>,
    service: Option<Result<(u16, String), String>>,
}

/// Fase 1 (con el mutex): lee el despliegue y resuelve token y URL. Sin `deployment_uuid` no hay nada
/// que verificar: queda `uncertain`.
fn verify_prepare(
    conn: &Connection,
    deployment_id: i64,
    explicit_token: Option<&str>,
    health_url: Option<&str>,
) -> CmdResult<VerifyPrep> {
    let started = Instant::now();
    let dep = read_deployment(conn, deployment_id)?;
    if !matches!(dep.status.as_str(), "running" | "uncertain") {
        return Err(format!(
            "coolify_verify_invalid_state: esperado running/uncertain, actual {}",
            dep.status
        ));
    }
    let link = read_link(conn, dep.link_id)?;
    assert_deployment_target_immutable(conn, deployment_id, &link)?;
    let token = resolve_api_token(conn, &link, explicit_token)?;
    let secrets = collect_known_secrets_for_redaction(conn, Some(link.id), Some(&token));
    let Some(uuid) = dep.provider_deployment_id.clone().filter(|s| !s.trim().is_empty()) else {
        let msg = "coolify_verify_deployment_uuid_missing: sin deployment_uuid de Coolify; reconcilia antes de verificar";
        mark_uncertain(conn, &dep, msg);
        record_dep_event(conn, deployment_id, "uncertain", msg);
        return Err(msg.into());
    };
    let url = deployment_url(&link, &uuid)?;
    let health_url = health_url.map(str::to_string).or_else(|| link.health_url.clone());
    Ok(VerifyPrep { dep, link, token, secrets, url, health_url, started })
}

/// Fase 2 (SIN mutex): consulta `GET /deployments/{uuid}`, lo juzga y, solo si procede, comprueba la salud.
fn verify_fetch<T: Transport>(t: &T, p: &VerifyPrep) -> VerifyFetched {
    let http = t.get(&p.url, &p.token);
    let mut judged = None;
    let mut health = None;
    let mut service = None;
    if let Ok((code, body)) = &http {
        if (200..300).contains(code) {
            let j = api::parse_deployment(body).map(|q| api::judge(&q, &expectation(&p.dep)));
            if matches!(j, Ok(api::Judgement::Verified)) {
                if let Some(h) = p.health_url.as_deref() { health = Some(t.health(h)); }
                else { service = Some(status_query_url(&p.link).and_then(|u| t.get(&u, &p.token))); }
            }
            judged = Some(j);
        }
    }
    VerifyFetched { http, judged, health, service }
}

/// Fase 3 (con el mutex): revalida el estado local (los UPDATE exigen `running`/`uncertain`) y persiste.
fn verify_settle(conn: &Connection, p: VerifyPrep, f: VerifyFetched) -> CmdResult<CoolifyDeployment> {
    let VerifyPrep { dep, link, secrets, health_url, started, .. } = p;
    assert_deployment_target_immutable(conn, dep.id, &read_link(conn, dep.link_id)?)?;
    check_kill_switch_and_revocations(conn, &link)?;
    let current = read_deployment(conn, dep.id)?;
    if !matches!(current.status.as_str(), "running" | "uncertain") || current.provider_deployment_id != dep.provider_deployment_id {
        return Err("coolify_concurrent_transition: cambió el despliegue durante la verificación".into());
    }
    let id = dep.id;
    let latency = || started.elapsed().as_millis() as i64;
    let (code, body) = match f.http {
        Ok(res) => res,
        Err(e) => {
            let (safe_e, _) = sanitize_coolify_text(&e, &secrets, 512);
            mark_uncertain(conn, &dep, &safe_e);
            return Err(safe_e);
        }
    };
    if !(200..300).contains(&code) {
        let msg = classify_http_auth_error(code, &body, &secrets);
        // Un fallo de lectura (incluidos 401/404/429/5xx) no prueba que el despliegue no ocurrió.
        mark_uncertain(conn, &dep, &msg);
        return Err(format!("coolify_verify_http_error (HTTP {code}): {msg}"));
    }
    let judgement = match f.judged {
        Some(Ok(j)) => j,
        Some(Err(e)) => {
            let (msg, _) = sanitize_coolify_text(&e, &secrets, 512);
            mark_uncertain(conn, &dep, &msg);
            return Err(msg);
        }
        None => return Err("coolify_verify_invalid_json".into()),
    };
    match judgement {
        api::Judgement::Verified => {}
        api::Judgement::NotReady(st) => return Err(format!("coolify_verify_not_ready: estado actual '{st}'")),
        api::Judgement::UnknownStatus(st) => {
            let msg = sanitize_coolify_text(&format!("coolify_verify_unknown_status: estado '{st}' fuera del contrato de Coolify"), &secrets, 512).0;
            mark_uncertain(conn, &dep, &msg);
            return Err(msg);
        }
        api::Judgement::Failed(st) => {
            let msg = format!("coolify_service_failed: estado observado '{st}'");
            mark_failed(conn, &dep, "code", &msg, Some(latency()));
            return Err(msg);
        }
        api::Judgement::UuidMismatch { expected, observed } => {
            let msg = sanitize_coolify_text(&format!("coolify_deployment_id_mismatch: esperado {expected}, observado '{observed}'"), &secrets, 512).0;
            mark_uncertain(conn, &dep, &msg);
            return Err(msg);
        }
        api::Judgement::Mismatch { expected, observed } => {
            let msg = sanitize_coolify_text(&format!("coolify_revision_mismatch: esperado {expected}, observado '{observed}'"), &secrets, 512).0;
            mark_failed(conn, &dep, "platform", &msg, None);
            return Err(msg);
        }
        api::Judgement::DigestUnverifiable => {
            return Err(format!(
                "coolify_digest_unverifiable: la API de Coolify {} no expone el digest autorizado; no se afirma éxito",
                api::PINNED_TAG
            ));
        }
    }
    // finished solo prueba que acabó el job. Exige salud HTTP o estado saludable observado del servicio.
    if let Some(service) = f.service {
        let (code, body) = service.map_err(|e| sanitize_coolify_text(&e, &secrets, 512).0)?;
        if !(200..300).contains(&code) { return Err(classify_http_auth_error(code, &body, &secrets)); }
        if api::parse_application_status(&body).as_deref() != Some("running:healthy") {
            return Err("coolify_verify_not_ready: el servicio no confirma running:healthy; configura una URL de salud si no publica healthcheck".into());
        }
    }
    let mut health_checked_now = false;
    match f.health {
        Some(Ok(hcode)) if (200..300).contains(&hcode) => health_checked_now = true,
        Some(Ok(hcode)) => {
            let msg = format!("coolify_health_failed: HTTP {hcode}");
            mark_failed(conn, &dep, "code", &msg, Some(latency()));
            return Err(msg);
        }
        Some(Err(e)) => {
            let msg = sanitize_coolify_text(&e, &secrets, 512).0;
            mark_uncertain(conn, &dep, &msg);
            return Err(msg);
        }
        None => {}
    }
    let ingress_host = resolve_real_ingress_host(&link, None, health_url.as_deref());
    let latency_ms = latency();
    let now: i64 = conn.query_row("SELECT unixepoch()", [], |r| r.get(0)).map_err(err)?;
    let health_ts = health_checked_now.then_some(now);
    let updated = conn
        .execute(
            "UPDATE coolify_deployments
             SET status = 'verified',
                 health_checked_at = COALESCE(?2, health_checked_at),
                 observed_ingress_host = COALESCE(?3, observed_ingress_host),
                 terminal_detected_at = ?4,
                 detection_latency_ms = ?5,
                 updated_at = ?4
             WHERE id = ?1 AND status IN ('running', 'uncertain')",
            params![id, health_ts, ingress_host, now, latency_ms],
        )
        .map_err(err)?;
    if updated != 1 {
        return Err("coolify_concurrent_transition: el estado del despliegue cambió durante la verificación".into());
    }
    reconcile_linked_automation(conn, &dep, "succeeded", "despliegue verificado en Coolify");
    record_dep_event(conn, id, "verified", &format!("Verificado en {latency_ms} ms"));
    if let Some(eid) = dep.encargo_id {
        let _ = admission::record_stage_event(
            conn,
            eid,
            &link.project,
            "entrega",
            "coolify_verified",
            &format!("Despliegue #{id} verificado ({} @ {})", link.environment, dep.revision_sha),
            "coolify",
        );
    }
    read_deployment(conn, id)
}

/// Verifica un despliegue `running`/`uncertain` contra `GET /deployments/{uuid}`: `finished` y commit autorizado
/// (más health check opcional). El mutex de SQLite solo se toma en las fases 1 y 3, nunca durante el HTTP.
fn verify_flow<T: Transport>(
    ctx: &Context,
    t: &T,
    deployment_id: i64,
    explicit_token: Option<&str>,
    health_url: Option<&str>,
) -> CmdResult<CoolifyDeployment> {
    let prep = ctx.db(|conn| verify_prepare(conn, deployment_id, explicit_token, health_url))?;
    let fetched = verify_fetch(t, &prep);
    ctx.db(|conn| verify_settle(conn, prep, fetched))
}

struct ReconcilePrep {
    dep: CoolifyDeployment,
    token: String,
    secrets: Vec<String>,
    url: String,
}

enum ReconcileNext {
    Done(Box<CoolifyDeployment>),
    /// Terminó en Coolify: falta el juicio completo (commit + health) de `verify_flow`.
    Verify,
}

fn reconcile_prepare(conn: &Connection, deployment_id: i64, explicit_token: Option<&str>) -> CmdResult<ReconcilePrep> {
    let dep = read_deployment(conn, deployment_id)?;
    if dep.status != "uncertain" {
        return Err(format!(
            "coolify_reconcile_invalid_state: esperado uncertain, actual {}",
            dep.status
        ));
    }
    let link = read_link(conn, dep.link_id)?;
    assert_deployment_target_immutable(conn, deployment_id, &link)?;
    let token = resolve_api_token(conn, &link, explicit_token)?;
    let secrets = collect_known_secrets_for_redaction(conn, Some(link.id), Some(&token));
    let uuid = dep.provider_deployment_id.as_deref().filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "coolify_reconcile_identity_unknown: sin deployment_uuid confirmado; el listado no prueba qué petición fue aceptada; se conserva uncertain".to_string())?;
    let url = deployment_url(&link, uuid)?;
    Ok(ReconcilePrep { dep, token, secrets, url })
}

fn reconcile_fetch<T: Transport>(t: &T, p: &ReconcilePrep) -> Result<(u16, String), String> {
    t.get(&p.url, &p.token)
}

fn reconcile_settle(
    conn: &Connection,
    p: ReconcilePrep,
    http: Result<(u16, String), String>,
) -> CmdResult<ReconcileNext> {
    let ReconcilePrep { dep, secrets, .. } = p;
    let id = dep.id;
    let current = read_deployment(conn, id)?;
    if current.status != "uncertain" {
        return Err("coolify_concurrent_transition: cambió el estado durante la reconciliación".into());
    }
    let link = read_link(conn, dep.link_id)?;
    assert_deployment_target_immutable(conn, id, &link)?;
    let (code, body) = http.map_err(|e| sanitize_coolify_text(&e, &secrets, 512).0)?;
    if !(200..300).contains(&code) {
        return Err(classify_http_auth_error(code, &body, &secrets));
    }
    let q = api::parse_deployment(&body)?;
    if q.uuid() != expectation(&dep).deployment_uuid {
        return Err("coolify_reconcile_unrecognized: deployment_uuid distinto del consultado".into());
    }
    check_kill_switch_and_revocations(conn, &link)?;
    let status = q.status();
    if let api::DeploymentStatus::Unknown(s) = &status {
        return Err(format!("coolify_reconcile_unknown_status: estado '{s}' fuera del contrato de Coolify"));
    }
    conn.execute(
        "UPDATE coolify_deployments SET provider_deployment_id = ?2, updated_at = unixepoch() WHERE id = ?1 AND status = 'uncertain'",
        params![id, q.uuid()],
    )
    .map_err(err)?;
    match status {
        api::DeploymentStatus::Failed | api::DeploymentStatus::CancelledByUser | api::DeploymentStatus::Skipped => {
            let st = q.status.as_deref().unwrap_or("").trim();
            let msg = format!("coolify_reconciled_failed: Coolify reporta estado '{st}'");
            conn.execute(
                "UPDATE coolify_deployments SET status = 'failed', failure_summary = ?2, terminal_detected_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1 AND status = 'uncertain'",
                params![id, msg],
            )
            .map_err(err)?;
            reconcile_linked_automation(conn, &dep, "failed", &msg);
            record_dep_event(conn, id, "reconciled", &msg);
            Ok(ReconcileNext::Done(Box::new(read_deployment(conn, id)?)))
        }
        _ => {
            // Sigue en cola / en curso, o terminó: pasar de `uncertain` a `running` sin disparar otro deploy.
            conn.execute(
                "UPDATE coolify_deployments SET status = 'running', updated_at = unixepoch() WHERE id = ?1 AND status = 'uncertain'",
                [id],
            )
            .map_err(err)?;
            let st = q.status.as_deref().unwrap_or("").trim();
            record_dep_event(conn, id, "reconciled_running", &format!("Despliegue localizado en Coolify ('{st}')"));
            if status == api::DeploymentStatus::Finished {
                Ok(ReconcileNext::Verify)
            } else {
                Ok(ReconcileNext::Done(Box::new(read_deployment(conn, id)?)))
            }
        }
    }
}

/// Reconcilia un despliegue `uncertain` consultando Coolify antes de permitir cualquier reintento (DP-02 / AU-04).
/// El mutex de SQLite solo se toma para leer el snapshot y para persistir; nunca durante el HTTP (B-05).
fn reconcile_flow<T: Transport>(
    ctx: &Context,
    t: &T,
    deployment_id: i64,
    explicit_token: Option<&str>,
    health_url: Option<&str>,
) -> CmdResult<CoolifyDeployment> {
    let prep = ctx.db(|conn| reconcile_prepare(conn, deployment_id, explicit_token))?;
    let token = prep.token.clone();
    let secrets = prep.secrets.clone();
    let http = reconcile_fetch(t, &prep);
    match ctx.db(|conn| reconcile_settle(conn, prep, http)).map_err(|e| sanitize_coolify_text(&e, &secrets, 512).0)? {
        ReconcileNext::Done(dep) => Ok(*dep),
        ReconcileNext::Verify => verify_flow(ctx, t, deployment_id, Some(&token), health_url),
    }
}

/// Sondea hasta detectar estado terminal (`verified`, `failed`, `cancelled`) con backoff acotado,
/// registrando `detection_latency_ms` para certificar el SLA p95 <= 30 s.
/// Un fallo transitorio de red durante el sondeo NO declara `failed` (DP-03).
#[allow(dead_code)]
fn poll_flow<T: Transport>(
    ctx: &Context,
    t: &T,
    deployment_id: i64,
    explicit_token: Option<&str>,
    health_url: Option<&str>,
    deadline_ms: Option<u64>,
    initial_interval_ms: Option<u64>,
) -> CmdResult<CoolifyDeployment> {
    let deadline = Duration::from_millis(deadline_ms.unwrap_or(DEFAULT_POLL_DEADLINE_MS).clamp(100, 30_000));
    let mut interval = Duration::from_millis(initial_interval_ms.unwrap_or(500).clamp(10, 3_000));
    let started = Instant::now();
    let record_latency = |ctx: &Context| {
        let total_ms = started.elapsed().as_millis() as i64;
        let _ = ctx.db(|conn| {
            conn.execute(
                "UPDATE coolify_deployments SET detection_latency_ms = ?2 WHERE id = ?1",
                params![deployment_id, total_ms],
            )
            .map_err(err)
        });
    };

    loop {
        match verify_flow(ctx, t, deployment_id, explicit_token, health_url) {
            Ok(_dep) => {
                record_latency(ctx);
                return ctx.db(|conn| read_deployment(conn, deployment_id));
            }
            Err(e)
                if e.starts_with("coolify_verify_not_ready:")
                    || e.starts_with("coolify_transport_error:")
                    || e.starts_with("coolify_health_transport_error:") =>
            {
                // Aún no terminó o desconexión transitoria: no marcar fallo definitivo; reintentar hasta deadline.
                if started.elapsed() >= deadline {
                    return ctx.db(|conn| read_deployment(conn, deployment_id));
                }
                let remaining = deadline.saturating_sub(started.elapsed());
                std::thread::sleep(interval.min(remaining));
                interval = (interval * 2).min(Duration::from_secs(3));
            }
            Err(e) => {
                record_latency(ctx);
                return Err(e);
            }
        }
    }
}

enum CancelPrep {
    Done(CoolifyDeployment),
    Remote { dep: CoolifyDeployment, secrets: Vec<String>, token: String, uuid: String, url: String },
}

fn cancel_prepare(conn: &Connection, deployment_id: i64, explicit_token: Option<&str>) -> CmdResult<CancelPrep> {
    let dep = read_deployment(conn, deployment_id)?;
    let link = read_link(conn, dep.link_id)?;
    if dep.status == "planned" {
        conn.execute(
            "UPDATE coolify_deployments SET status = 'cancelled', terminal_detected_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1 AND status = 'planned'",
            [deployment_id],
        )
        .map_err(err)?;
        reconcile_linked_automation(conn, &dep, "cancelled", "cancelado antes de envío");
        record_dep_event(conn, deployment_id, "cancelled", "Cancelado localmente antes de despacho");
        return Ok(CancelPrep::Done(read_deployment(conn, deployment_id)?));
    }
    if dep.status != "running" {
        return Err(format!(
            "coolify_cancel_invalid_state: no se puede cancelar un despliegue en estado '{}'",
            dep.status
        ));
    }
    let Some(uuid) = dep.provider_deployment_id.clone().filter(|s| !s.trim().is_empty()) else {
        return Err("coolify_cancel_deployment_uuid_missing: sin deployment_uuid de Coolify; reconcilia antes de cancelar".into());
    };
    let token = resolve_api_token(conn, &link, explicit_token)?;
    let secrets = collect_known_secrets_for_redaction(conn, Some(link.id), Some(&token));
    let url = format!("{}/cancel", deployment_url(&link, &uuid)?);
    Ok(CancelPrep::Remote { dep, secrets, token, uuid, url })
}

/// Solo `POST /deployments/{uuid}/cancel` con 2xx y `status = cancelled-by-user` confirma la cancelación (DP-02).
fn cancel_settle(
    conn: &Connection,
    dep: &CoolifyDeployment,
    uuid: &str,
    secrets: &[String],
    http: Result<(u16, String), String>,
) -> CmdResult<CoolifyDeployment> {
    assert_deployment_target_immutable(conn, dep.id, &read_link(conn, dep.link_id)?)?;
    let current = read_deployment(conn, dep.id)?;
    if current.status != "running" || current.provider_deployment_id.as_deref() != Some(uuid) {
        return Err("coolify_concurrent_transition: cambió el despliegue durante la cancelación".into());
    }
    let (code, body) = http.map_err(|e| sanitize_coolify_text(&e, secrets, 512).0)?;
    if !(200..300).contains(&code) {
        return Err(classify_http_auth_error(code, &body, secrets));
    }
    api::parse_cancel_response(&body, uuid)?;
    let changed = conn
        .execute(
            "UPDATE coolify_deployments SET status = 'cancelled', terminal_detected_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1 AND status = 'running'",
            [dep.id],
        )
        .map_err(err)?;
    if changed != 1 {
        return Err("coolify_concurrent_transition: el estado del despliegue cambió durante la cancelación".into());
    }
    record_dep_event(conn, dep.id, "cancelled", "Cancelación confirmada por Coolify");
    read_deployment(conn, dep.id)
}

/// Cancela un despliegue. Si aún está `planned`, cancela localmente; si está `running`, invoca
/// `POST /deployments/{uuid}/cancel` fuera del mutex y NO afirma cancelación hasta la confirmación (DP-02).
fn cancel_flow<T: Transport>(
    ctx: &Context,
    t: &T,
    deployment_id: i64,
    explicit_token: Option<&str>,
) -> CmdResult<CoolifyDeployment> {
    match ctx.db(|conn| cancel_prepare(conn, deployment_id, explicit_token))? {
        CancelPrep::Done(dep) => Ok(dep),
        CancelPrep::Remote { dep, secrets, token, uuid, url } => {
            let http = t.post(&url, &token, "{}");
            ctx.db(|conn| cancel_settle(conn, &dep, &uuid, &secrets, http)).map_err(|e| sanitize_coolify_text(&e, &secrets, 512).0)
        }
    }
}

// ---------------------------------------------------------------------------
// Logs sanitizados, candidatos a rollback y diagnóstico DP-05
// ---------------------------------------------------------------------------

struct ReadPrep {
    link: CoolifyLink,
    token: String,
    secrets: Vec<String>,
}

fn read_prepare(conn: &Connection, link_id: i64, explicit_token: Option<&str>) -> CmdResult<ReadPrep> {
    let link = read_link(conn, link_id)?;
    let token = resolve_api_token(conn, &link, explicit_token)?;
    let secrets = collect_known_secrets_for_redaction(conn, Some(link.id), Some(&token));
    Ok(ReadPrep { link, token, secrets })
}

/// Lectura de logs sin tocar SQLite: estado del servicio, último despliegue y su `logs` (`GET /deployments/{uuid}`).
fn logs_fetch<T: Transport>(t: &T, p: &ReadPrep) -> CmdResult<CoolifyLogSnapshot> {
    let (scode, sbody) = t.get(&status_query_url(&p.link)?, &p.token)?;
    let service_status = if (200..300).contains(&scode) {
        api::parse_application_status(&sbody).unwrap_or_else(|| "unknown".into())
    } else {
        "unreachable".into()
    };

    let mut deployment_status = "no_data".to_string();
    let mut provider_deployment_id = None;
    let mut raw_logs = String::new();
    if p.link.service_kind != "compose" {
        let (dcode, dbody) = t.get(&deployments_list_url(&p.link)?, &p.token)?;
        if !(200..300).contains(&dcode) {
            return Err(classify_http_auth_error(dcode, &dbody, &p.secrets));
        }
        let latest = api::parse_deployment_list(&dbody)?
            .into_iter()
            .max_by_key(|d| d.id.unwrap_or(i64::MIN));
        if let Some(latest) = latest {
            let (qcode, qbody) = t.get(&deployment_url(&p.link, latest.uuid())?, &p.token)?;
            if !(200..300).contains(&qcode) {
                return Err(classify_http_auth_error(qcode, &qbody, &p.secrets));
            }
            let q = api::parse_deployment(&qbody)?;
            if q.uuid() != latest.uuid() {
                return Err("coolify_deployment_id_mismatch: los logs no pertenecen al despliegue consultado".into());
            }
            deployment_status = q.status.clone().unwrap_or_default();
            provider_deployment_id = Some(q.uuid().to_string());
            raw_logs = api::visible_logs(q.logs.as_deref().unwrap_or(""));
        }
    }
    let (sanitized_logs, truncated) = sanitize_coolify_text(&raw_logs, &p.secrets, MAX_LOG_SNIPPET_BYTES);
    let fetched_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Ok(CoolifyLogSnapshot {
        link_id: p.link.id,
        service_status,
        deployment_status,
        provider_deployment_id,
        truncated,
        sanitized_logs,
        fetched_at,
    })
}

fn logs_flow<T: Transport>(ctx: &Context, t: &T, link_id: i64, explicit_token: Option<&str>) -> CmdResult<CoolifyLogSnapshot> {
    let prep = ctx.db(|conn| read_prepare(conn, link_id, explicit_token))?;
    logs_fetch(t, &prep).map_err(|e| sanitize_coolify_text(&e, &prep.secrets, 512).0)
}

/// Candidatos de rollback: imágenes de `GET /applications/{uuid}/rollback-images` (DP-04), sin la actual.
/// Nunca presenta un redeploy de rama mutable como rollback.
fn rollback_candidates_fetch<T: Transport>(t: &T, p: &ReadPrep) -> CmdResult<Vec<CoolifyRollbackCandidate>> {
    if p.link.service_kind == "compose" {
        return Err(COMPOSE_UNSUPPORTED.into());
    }
    let safe_id = validate_coolify_app_id(&p.link.app_id)?;
    let url = format!("{}/applications/{safe_id}/rollback-images", coolify_api_base(&p.link.endpoint_url));
    let (code, body) = t.get(&url, &p.token)?;
    if !(200..300).contains(&code) {
        return Err(classify_http_auth_error(code, &body, &p.secrets));
    }
    Ok(api::parse_rollback_images(&body)?
        .into_iter()
        .filter(|i| i.is_current != Some(true))
        .map(|i| {
            let tag = i.tag.trim().to_string();
            let is_sha = tag.len() == 40 && tag.bytes().all(|b| b.is_ascii_hexdigit());
            CoolifyRollbackCandidate {
                revision_sha: is_sha.then(|| tag.clone()),
                rollback_id: tag,
                provider_deployment_id: None,
                image_digest: None,
                created_at: i.created_at,
                status: i.source.unwrap_or_else(|| "unknown".into()),
                swarm_health_rollback: p.link.swarm_health_rollback,
            }
        })
        .collect())
}

fn rollback_candidates_flow<T: Transport>(
    ctx: &Context,
    t: &T,
    link_id: i64,
    explicit_token: Option<&str>,
) -> CmdResult<Vec<CoolifyRollbackCandidate>> {
    let prep = ctx.db(|conn| read_prepare(conn, link_id, explicit_token))?;
    rollback_candidates_fetch(t, &prep).map_err(|e| sanitize_coolify_text(&e, &prep.secrets, 512).0)
}

/// Clasifica un fallo de despliegue y construye un diagnóstico sanitizado para Jev/agentes (DP-05).
/// Solo los fallos de código/dependencias/tests admiten auto-reparación acotada;
/// credenciales, migraciones, DNS/TLS o plataforma generan bloqueo explícito.
pub fn diagnose_deployment_failure(
    conn: &Connection,
    deployment_id: i64,
    raw_logs: &str,
) -> CmdResult<CoolifyFailureDiagnosis> {
    let dep = read_deployment(conn, deployment_id)?;
    let link = read_link(conn, dep.link_id)?;
    let secrets = collect_known_secrets_for_redaction(conn, Some(link.id), None);
    let (sanitized, _) = sanitize_coolify_text(raw_logs, &secrets, 4096);
    let lower = sanitized.to_ascii_lowercase();

    let (category, can_autofix, blocker) = if lower.contains("401")
        || lower.contains("403")
        || lower.contains("unauthorized")
        || lower.contains("invalid api key")
        || lower.contains("authentication failed")
    {
        (
            "credentials",
            false,
            Some("Fallo de credenciales: revisar/rotar token en llavero; el agente no modifica secretos".into()),
        )
    } else if lower.contains("migration") || lower.contains("schema") || lower.contains("prisma migrate") {
        (
            "migration",
            false,
            Some("Fallo de migración de datos: requiere estrategia verificada y backup antes de continuar".into()),
        )
    } else if lower.contains("tls")
        || lower.contains("certificate")
        || lower.contains("nxdomain")
        || lower.contains("dns")
    {
        (
            "dns_tls",
            false,
            Some("Fallo de dominio/TLS: diagnosticar vía Cloudflare (CF-04), no con redeploy ciego".into()),
        )
    } else if lower.contains("oomkilled")
        || lower.contains("out of memory")
        || lower.contains("no space left")
    {
        (
            "resources",
            false,
            Some("Recursos insuficientes en el servidor Coolify (RAM/disco)".into()),
        )
    } else if lower.contains("econnrefused")
        || lower.contains("timed out")
        || lower.contains("network unreachable")
    {
        (
            "network",
            false,
            Some("Error de red/conectividad externa: no implica parche de código".into()),
        )
    } else if lower.contains("missing env")
        || lower.contains("environment variable")
        || lower.contains("invalid config")
    {
        (
            "config",
            false,
            Some("Configuración o variable de entorno faltante; revisar referencias en Entrega".into()),
        )
    } else if lower.contains("compile error")
        || lower.contains("tsc")
        || lower.contains("cargo")
        || lower.contains("npm err")
        || lower.contains("syntaxerror")
        || lower.contains("test failed")
        || lower.contains("exit code 1")
    {
        ("code", true, None)
    } else {
        (
            "platform",
            false,
            Some("Fallo de plataforma no clasificado como error de código reproducible".into()),
        )
    };

    let summary = format!(
        "Build fallido · causa: {category} · entorno: {} · SHA: {} · autofix: {}",
        link.environment,
        dep.revision_sha,
        if can_autofix { "permitido (acotado)" } else { "bloqueado" }
    );
    let safe_agent_context = format!(
        "target={} env={} kind={} sha={} category={}\n--- BEGIN UNTRUSTED SANITIZED LOGS ---\n{}\n--- END UNTRUSTED SANITIZED LOGS ---",
        link.app_id, link.environment, link.service_kind, dep.revision_sha, category, sanitized
    );

    let _ = conn.execute(
        "UPDATE coolify_deployments SET failure_category = ?2, failure_summary = ?3, updated_at = unixepoch() WHERE id = ?1",
        params![deployment_id, category, summary],
    );

    Ok(CoolifyFailureDiagnosis {
        deployment_id,
        category: category.into(),
        can_autofix_code: can_autofix,
        blocker_reason: blocker,
        summary,
        safe_agent_context,
    })
}

// ---------------------------------------------------------------------------
// Contrato de solo lectura para H4.6 (Cloudflare)
// ---------------------------------------------------------------------------

/// Contrato de solo lectura para vincular dominios en Cloudflare (H4.6).
/// Reutiliza `coolify_deployments` + `coolify_links`, verifica inmutabilidad del destino,
/// exige `status == "verified"`, timestamp `health_checked_at` de esa revisión y
/// `target_host` de ingress real (nunca el host del panel/API de Coolify).
#[allow(dead_code)]
pub(crate) fn read_verified_deployment_for_domain(
    conn: &Connection,
    project: &str,
    deployment_id: i64,
) -> CmdResult<VerifiedDeploymentOrigin> {
    let dep = read_deployment(conn, deployment_id)
        .map_err(|_| format!("coolify_deployment_not_found: despliegue #{deployment_id} no existe"))?;
    let link = read_link(conn, dep.link_id)
        .map_err(|_| format!("coolify_deployment_not_found: vínculo del despliegue #{deployment_id} no existe"))?;
    if link.project != project {
        return Err(format!(
            "coolify_project_mismatch: el despliegue #{deployment_id} pertenece a '{}', no a '{project}'",
            link.project
        ));
    }
    if dep.status != "verified" {
        return Err(format!(
            "coolify_deployment_not_verified: despliegue #{deployment_id} está en estado '{}'",
            dep.status
        ));
    }
    assert_deployment_target_immutable(conn, deployment_id, &link)?;
    let Some(health_checked_at) = dep.health_checked_at else {
        return Err(format!(
            "coolify_health_check_missing: despliegue #{deployment_id} ({}) no tiene health check verificado para esta revisión",
            dep.revision_sha
        ));
    };
    let api_host = extract_host_from_url(&link.endpoint_url);
    let target_host = dep
        .observed_ingress_host
        .clone()
        .or_else(|| link.ingress_host.clone())
        .or_else(|| link.health_url.as_deref().and_then(extract_host_from_url))
        .filter(|h| !h.is_empty() && api_host.as_deref() != Some(h.as_str()))
        .ok_or_else(|| {
            format!(
                "coolify_invalid_target_host: despliegue #{deployment_id} no dispone de host/IP de ingress real distinto del endpoint API de Coolify"
            )
        })?;

    Ok(VerifiedDeploymentOrigin {
        deployment_id: dep.id,
        link_id: link.id,
        project: link.project,
        instance_id: link.instance_id,
        endpoint_url: link.endpoint_url,
        application_id: link.app_id,
        service_kind: link.service_kind,
        revision_sha: dep.revision_sha,
        image_digest: dep.image_digest,
        target_host,
        environment: link.environment,
        health_checked_at,
        provider_deployment_id: dep.provider_deployment_id,
    })
}

// ---------------------------------------------------------------------------
// ExternalCapability (ADR-T05): health_check, capabilities, revoke_and_stop
// ---------------------------------------------------------------------------

pub fn capability_health_check(conn: &Connection) -> CmdResult<CoolifyCapabilityHealth> {
    let instances = list_instances(conn)?;
    let connected = instances.iter().filter(|i| i.status == "connected").count();
    let global_paused = automation::is_global_paused(conn)?;
    let provider_revoked: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM automation_revocations WHERE scope_kind = 'provider' AND scope_value = 'coolify')",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    let status = if provider_revoked {
        "revoked"
    } else if global_paused {
        "paused"
    } else if connected > 0 {
        "healthy"
    } else if !instances.is_empty() {
        "degraded"
    } else {
        "unconfigured"
    };
    Ok(CoolifyCapabilityHealth {
        provider: "coolify".into(),
        status: status.into(),
        instances_configured: instances.len(),
        instances_connected: connected,
        global_paused,
        provider_revoked,
        capabilities: capability_descriptor(),
    })
}

pub fn capability_descriptor() -> CoolifyCapabilities {
    CoolifyCapabilities {
        version: None,
        supports_applications: true,
        supports_compose: true,
        supports_rollback_endpoint: true,
        supports_cancel_deployment: true,
        supports_save_environment: true,
        supports_deployment_logs: true,
        // /deploy no tiene parámetro SHA atómico: comprobar la configuración antes no elimina una carrera externa.
        supports_immutable_sha: false,
        granular_permissions_known: false,
    }
}

/// Revoca el proveedor Coolify (conectado a `AU-05`), cancela despliegues pendientes (`planned`)
/// y marca las instancias locales como `revoked` sin borrar recursos remotos.
pub fn revoke_and_stop(conn: &Connection, reason: &str) -> CmdResult<usize> {
    automation::revoke_scope(conn, "provider", "coolify", reason)?;
    let cancelled = conn
        .execute(
            "UPDATE coolify_deployments SET status = 'cancelled', terminal_detected_at = unixepoch(), updated_at = unixepoch()
             WHERE status = 'planned'",
            [],
        )
        .map_err(err)?;
    conn.execute(
        "UPDATE coolify_instances SET status = 'revoked', last_error = ?1, updated_at = unixepoch()",
        [reason.trim()],
    )
    .map_err(err)?;
    Ok(cancelled)
}

pub struct CoolifyCapability;
pub static CAPABILITY: CoolifyCapability = CoolifyCapability;

const COOLIFY_OPERATIONS: &[Operation] = &[
    Operation { id: "coolify.deploy_staging", effect: Effect::Mutation, needs_approval: false },
    Operation { id: "coolify.deploy_production", effect: Effect::Mutation, needs_approval: true },
    Operation { id: "coolify.rollback", effect: Effect::Mutation, needs_approval: true },
    Operation { id: "coolify.reconcile", effect: Effect::Read, needs_approval: false },
    Operation { id: "coolify.logs", effect: Effect::Read, needs_approval: false },
    Operation { id: "coolify.env_sync", effect: Effect::Mutation, needs_approval: true },
];

fn deployment_for_invocation(conn: &Connection, call: &Invocation) -> CmdResult<CoolifyDeployment> {
    // Reconciliar no reserva otra acción. Valida la identidad durable de la invocación existente.
    let valid: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM automation_actions a JOIN automation_roots r ON r.root_id=a.root_id
         WHERE a.id=?1 AND r.status='active' AND r.project=?2 AND a.encargo_id=?3 AND a.operation=?4 AND a.provider='coolify'
         AND a.target_key=?5 AND a.head_sha IS ?6 AND a.idempotency_key=?7 AND a.intent_json=?8
         AND a.status IN ('running','uncertain','succeeded'))",
        params![call.action_id,call.project,call.encargo_id,call.operation,call.target,call.head_sha,call.idempotency_key,call.input.to_string()],|r|r.get(0)
    ).map_err(err)?;
    if !valid || call.operation != "coolify.deploy_staging" {
        return Err("integration_reservation_invalid: la invocación no coincide con la acción reservada".into());
    }
    let id = if let Some(id) = call.input.get("deploymentId").and_then(|v|v.as_i64()) { id } else {
        let mut stmt=conn.prepare("SELECT id FROM coolify_deployments WHERE automation_action_id=?1 AND encargo_id=?2 AND revision_sha IS ?3 LIMIT 2").map_err(err)?;
        let ids=stmt.query_map(params![call.action_id,call.encargo_id,call.head_sha],|r|r.get::<_,i64>(0)).map_err(err)?.collect::<Result<Vec<_>,_>>().map_err(err)?;
        if ids.len()!=1 {return Err("coolify_deployment_not_found: la acción no identifica un único despliegue".into());}
        ids[0]
    };
    let dep=read_deployment(conn,id)?;
    let link=read_link(conn,dep.link_id)?;
    if link.project != call.project || link.environment != "staging"
        || (call.target != format!("coolify:{}:{}",link.environment,link.app_id) && call.target != link.app_id)
        || dep.automation_action_id != Some(call.action_id) || dep.encargo_id != Some(call.encargo_id)
        || Some(dep.revision_sha.as_str()) != call.head_sha {
        return Err("coolify_deployment_identity_mismatch: el despliegue no pertenece a esta invocación, proyecto, destino o SHA".into());
    }
    assert_deployment_target_immutable(conn,dep.id,&link)?;
    check_kill_switch_and_revocations(conn,&link)?;
    Ok(dep)
}

impl ExternalCapability for CoolifyCapability {
    fn id(&self) -> &'static str {
        COOLIFY_INTEGRATION_ID
    }

    fn health_check(&self, ctx: &Context) -> Health {
        let probe_target = match ctx.db(|conn| {
            let instances = list_instances(conn)?;
            if instances.is_empty() {
                return Ok(None);
            }
            let active = instances
                .into_iter()
                .find(|i| i.status != "revoked");
            Ok(active.map(|i| (i.instance_id, i.endpoint_url, i.secret_ref)))
        }) {
            Ok(Some(t)) => t,
            Ok(None) => {
                return Health {
                    state: HealthState::NotConfigured,
                    detail: "sin instancia Coolify configurada".into(),
                };
            }
            Err(e) => {
                return Health {
                    state: HealthState::Unavailable,
                    detail: format!("error leyendo configuración Coolify: {e}"),
                };
            }
        };

        let (instance_id, endpoint_url, secret_ref) = probe_target;
        let Some(secret) = load_secret_obj(&secret_ref) else {
            return Health {
                state: HealthState::NotConfigured,
                detail: format!("falta token en llavero para instancia {instance_id}"),
            };
        };
        let url = format!("{}/version", coolify_api_base(&endpoint_url));
        let req = Request::get(url)
            .header("accept", "application/json")
            .bearer(&secret);
        match http::send(&coolify_http_policy(10), req) {
            Ok(resp) if (200..300).contains(&resp.status) => Health {
                state: HealthState::Ready,
                detail: format!("instancia {instance_id} operativa"),
            },
            Ok(resp) => Health {
                state: HealthState::Unavailable,
                detail: format!("instancia {instance_id} respondió HTTP {}", resp.status),
            },
            Err(e) => Health {
                state: HealthState::Unavailable,
                detail: format!("instancia {instance_id} inaccesible ({e})"),
            },
        }
    }

    fn capabilities(&self) -> &'static [Operation] {
        COOLIFY_OPERATIONS
    }

    fn revoke_and_stop(&self, ctx: &Context, reason: &str) -> CmdResult<StopReport> {
        ctx.db(|conn| {
            let stopped = revoke_and_stop(conn, reason)?;
            let uncertain: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM coolify_deployments WHERE status IN ('running', 'uncertain')",
                    [],
                    |r| r.get(0),
                )
                .map_err(err)?;
            Ok(StopReport {
                stopped,
                uncertain: uncertain.max(0) as usize,
            })
        })
    }

    fn execute(&self, ctx: &Context, call: &Invocation) -> Outcome {
        if call.operation != "coolify.deploy_staging" {
            return Outcome::Failed(format!("integration_operation_unavailable: {}", call.operation));
        }
        let Some(sha) = call.head_sha.map(str::trim).filter(|s| !s.is_empty()) else {
            return Outcome::Failed("coolify_head_sha_required: falta head_sha".into());
        };
        let prepared = ctx.db(|conn| {
            call.check_reservation(conn)?;
            let links = list_links(conn, call.project)?;
            let link = links
                .into_iter()
                .find(|l| l.environment == "staging" && (format!("coolify:staging:{}", l.app_id) == call.target || l.app_id == call.target))
                .ok_or_else(|| "coolify_staging_link_not_found: sin vínculo staging para el proyecto".to_string())?;
            let token = resolve_api_token(conn, &link, None)?;
            let secret = Secret::new(&token)?;
            let image_digest = call.input.get("imageDigest").and_then(|v| v.as_str());
            let idem_key = deployment_idempotency_key(link.id, "deploy", sha, image_digest);
            if let Some(verified_id) = conn
                .query_row(
                    "SELECT id FROM coolify_deployments
                     WHERE link_id = ?1 AND idempotency_key = ?2 AND status = 'verified'
                     ORDER BY id DESC LIMIT 1",
                    params![link.id, idem_key],
                    |r| r.get::<_, i64>(0),
                )
                .optional()
                .map_err(err)?
            {
                return Ok((read_deployment(conn, verified_id)?, link, secret, false));
            }
            let dep = plan_deploy(conn, link.id, sha, image_digest, None)?;
            if dep.automation_action_id.is_some_and(|id| id != call.action_id) ||
                (dep.status == "running" && dep.automation_action_id != Some(call.action_id)) {
                return Err("coolify_deployment_owned_elsewhere: el despliegue pertenece a otra operación".into());
            }
            if dep.status == "running" { return Ok((dep, link, secret, false)); }
            let claimed = conn
                .execute(
                    "UPDATE coolify_deployments SET status = 'running', encargo_id = ?2, automation_action_id = ?3, updated_at = unixepoch() WHERE id = ?1 AND status = 'planned'",
                    params![dep.id, call.encargo_id, call.action_id],
                )
                .map_err(err)?;
            Ok((read_deployment(conn, dep.id)?, link, secret, claimed == 1))
        });

        let (dep, link, secret, should_dispatch) = match prepared {
            Ok(p) => p,
            Err(e) => return Outcome::Failed(e),
        };
        if !should_dispatch {
            return match dep.status.as_str() {
                "verified" => Outcome::Succeeded(serde_json::json!({
                    "deploymentId": dep.id,
                    "providerDeploymentId": dep.provider_deployment_id,
                    "revisionSha": dep.revision_sha,
                    "healthCheckedAt": dep.health_checked_at,
                })),
                "uncertain" => Outcome::Uncertain(format!(
                    "coolify_uncertain_reconciliation_required: despliegue #{} en estado incierto",
                    dep.id
                )),
                _ => Outcome::Running(serde_json::json!({
                    "deploymentId": dep.id,
                    "providerDeploymentId": dep.provider_deployment_id,
                    "revisionSha": dep.revision_sha,
                })),
            };
        }

        if let Err(e) = preflight_revision(&Live, &link, &dep, secret.expose()) {
            let msg = sanitize_coolify_text(&e, &[secret.expose().to_string()], 512).0;
            let _ = ctx.db(|conn| { mark_failed(conn, &dep, "configuration", &msg, None); Ok(()) });
            return Outcome::Failed(msg);
        }
        if let Err(e) = ctx.db(|conn| {
            check_kill_switch_and_revocations(conn, &link)?;
            assert_deployment_target_immutable(conn, dep.id, &read_link(conn, link.id)?)
        }) {
            let _ = ctx.db(|conn| { mark_failed(conn, &dep, "configuration", &e, None); Ok(()) });
            return Outcome::Failed(e);
        }
        let (endpoint, payload) = build_deploy_request(&link, &dep);
        let req = Request::post(endpoint)
            .header("accept", "application/json")
            .bearer(&secret)
            .body("application/json", payload.into_bytes());
        match http::send(&coolify_http_policy(20), req) {
            Ok(resp) => match resp.verdict() {
                Verdict::Accepted => {
                    let body = String::from_utf8_lossy(&resp.body).into_owned();
                    let settled = ctx.db(|conn| {
                        let secrets = collect_known_secrets_for_redaction(conn, Some(link.id), None);
                        settle_accepted(conn, &dep, &link, resp.status, &body, &secrets)
                    });
                    match settled {
                        Ok(d) => Outcome::Running(serde_json::json!({
                            "deploymentId": dep.id,
                            "providerDeploymentId": d.provider_deployment_id,
                            "revisionSha": dep.revision_sha,
                        })),
                        Err(msg) => Outcome::Uncertain(msg),
                    }
                }
                Verdict::Rejected => {
                    let msg = format!("coolify_rejected: HTTP {}", resp.status);
                    let _ = ctx.db(|conn| {
                        let _ = conn.execute(
                            "UPDATE coolify_deployments SET status = 'failed', failure_summary = ?2, terminal_detected_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1",
                            params![dep.id, msg],
                        );
                        Ok(())
                    });
                    Outcome::Failed(msg)
                }
                Verdict::Uncertain => {
                    let msg = format!("coolify_uncertain_http: HTTP {}", resp.status);
                    let _ = ctx.db(|conn| {
                        let _ = conn.execute(
                            "UPDATE coolify_deployments SET status = 'uncertain', failure_summary = ?2, updated_at = unixepoch() WHERE id = ?1",
                            params![dep.id, msg],
                        );
                        Ok(())
                    });
                    Outcome::Uncertain(msg)
                }
            },
            Err(HttpError::Blocked(r)) => {
                let msg = format!("coolify_blocked: {r}");
                let _ = ctx.db(|conn| {
                    let _ = conn.execute(
                        "UPDATE coolify_deployments SET status = 'failed', failure_summary = ?2, terminal_detected_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1",
                        params![dep.id, msg],
                    );
                    Ok(())
                });
                Outcome::Failed(msg)
            }
            Err(HttpError::NotSent(r)) => {
                let msg = format!("coolify_not_sent: {r}");
                let _ = ctx.db(|conn| {
                    let _ = conn.execute(
                        "UPDATE coolify_deployments SET status = 'failed', failure_summary = ?2, terminal_detected_at = unixepoch(), updated_at = unixepoch() WHERE id = ?1",
                        params![dep.id, msg],
                    );
                    Ok(())
                });
                Outcome::Failed(msg)
            }
            Err(HttpError::Uncertain { reason, status }) => {
                let msg = format!("coolify_uncertain: {reason} ({status:?})");
                let _ = ctx.db(|conn| {
                    let _ = conn.execute(
                        "UPDATE coolify_deployments SET status = 'uncertain', failure_summary = ?2, updated_at = unixepoch() WHERE id = ?1",
                        params![dep.id, msg],
                    );
                    Ok(())
                });
                Outcome::Uncertain(msg)
            }
        }
    }

    fn reconcile(&self, ctx: &Context, call: &Invocation) -> Outcome {
        let lookup = ctx.db(|conn| deployment_for_invocation(conn, call));
        let dep = match lookup {
            Ok(v) => v,
            Err(e) => return Outcome::Uncertain(e),
        };
        // La consulta HTTP la hacen `reconcile_flow`/`verify_flow` fuera del mutex.
        let result = match dep.status.as_str() {
            "verified" | "failed" | "cancelled" => Ok(dep.clone()),
            "uncertain" => reconcile_flow(ctx, &Live, dep.id, None, None),
            "running" => verify_flow(ctx, &Live, dep.id, None, None),
            other => Err(format!("coolify_reconcile_invalid_state: estado {other}")),
        };
        let current = match &result {
            Ok(d) => d.clone(),
            Err(_) => ctx.db(|conn| read_deployment(conn, dep.id)).unwrap_or(dep),
        };
        if current.status == "verified" {
            if let Err(e) = ctx.db(|conn| deployment_for_invocation(conn, call)) { return Outcome::Uncertain(e); }
        }
        match current.status.as_str() {
            "verified" => Outcome::Succeeded(serde_json::json!({
                "deploymentId": current.id,
                "revisionSha": current.revision_sha,
                "healthCheckedAt": current.health_checked_at,
                "ingressHost": current.observed_ingress_host,
            })),
            "failed" | "cancelled" => Outcome::Failed(
                result.err().or(current.failure_summary.clone()).unwrap_or_else(|| format!("coolify_deployment_{}", current.status)),
            ),
            "running" if result.as_ref().is_ok() || result.as_ref().err().is_some_and(|e| e.starts_with("coolify_verify_not_ready:")) => {
                Outcome::Running(serde_json::json!({
                    "deploymentId": current.id,
                    "status": current.status,
                }))
            }
            _ => Outcome::Uncertain(result.err().unwrap_or_else(|| "coolify_reconcile_uncertain".into())),
        }
    }
}

// ---------------------------------------------------------------------------
// Lectura de despliegues
// ---------------------------------------------------------------------------

fn read_deployment(conn: &Connection, id: i64) -> CmdResult<CoolifyDeployment> {
    conn.query_row(
        "SELECT id, link_id, revision_sha, image_digest, action, status, production_gate_approved,
                provider_deployment_id, rollback_id, automation_action_id, encargo_id,
                health_checked_at, observed_ingress_host, terminal_detected_at, detection_latency_ms,
                failure_category, failure_summary, created_at
         FROM coolify_deployments WHERE id = ?1",
        [id],
        |r| {
            Ok(CoolifyDeployment {
                id: r.get(0)?,
                link_id: r.get(1)?,
                revision_sha: r.get(2)?,
                image_digest: r.get(3)?,
                action: r.get(4)?,
                status: r.get(5)?,
                production_gate_approved: r.get::<_, i64>(6)? != 0,
                provider_deployment_id: r.get(7)?,
                rollback_id: r.get(8)?,
                automation_action_id: r.get(9)?,
                encargo_id: r.get(10)?,
                health_checked_at: r.get(11)?,
                observed_ingress_host: r.get(12)?,
                terminal_detected_at: r.get(13)?,
                detection_latency_ms: r.get(14)?,
                failure_category: r.get(15)?,
                failure_summary: r.get(16)?,
                created_at: r.get(17)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "despliegue Coolify no encontrado".into())
}

pub fn list_deployments(conn: &Connection, link_id: i64, limit: i64) -> CmdResult<Vec<CoolifyDeployment>> {
    let lim = limit.clamp(1, 100);
    let mut stmt = conn
        .prepare(
            "SELECT id, link_id, revision_sha, image_digest, action, status, production_gate_approved,
                    provider_deployment_id, rollback_id, automation_action_id, encargo_id,
                    health_checked_at, observed_ingress_host, terminal_detected_at, detection_latency_ms,
                    failure_category, failure_summary, created_at
             FROM coolify_deployments WHERE link_id = ?1 ORDER BY id DESC LIMIT ?2",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![link_id, lim], |r| {
            Ok(CoolifyDeployment {
                id: r.get(0)?,
                link_id: r.get(1)?,
                revision_sha: r.get(2)?,
                image_digest: r.get(3)?,
                action: r.get(4)?,
                status: r.get(5)?,
                production_gate_approved: r.get::<_, i64>(6)? != 0,
                provider_deployment_id: r.get(7)?,
                rollback_id: r.get(8)?,
                automation_action_id: r.get(9)?,
                encargo_id: r.get(10)?,
                health_checked_at: r.get(11)?,
                observed_ingress_host: r.get(12)?,
                terminal_detected_at: r.get(13)?,
                detection_latency_ms: r.get(14)?,
                failure_category: r.get(15)?,
                failure_summary: r.get(16)?,
                created_at: r.get(17)?,
            })
        })
        .map_err(err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}

// ---------------------------------------------------------------------------
// Comandos Tauri IPC (lock SQLite siempre liberado antes de I/O HTTP)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn coolify_instance_save(app: AppHandle, input: SaveInstanceInput) -> CmdResult<CoolifyInstance> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    save_instance(&conn, input)
}

#[tauri::command]
pub fn coolify_instances_list(app: AppHandle) -> CmdResult<Vec<CoolifyInstance>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    list_instances(&conn)
}

#[tauri::command]
pub fn coolify_instance_remove(app: AppHandle, instance_id: String) -> CmdResult<bool> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    remove_instance(&conn, &instance_id)
}

#[tauri::command]
pub async fn coolify_instance_test(app: AppHandle, instance_id: String) -> CmdResult<CoolifyInstance> {
    tauri::async_runtime::spawn_blocking(move || {
        let (inst, token) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let inst = read_instance(&conn, &instance_id)?;
            let tok = load_secret(&inst.secret_ref)?
                .ok_or_else(|| "coolify_api_token_missing: secreto no encontrado en el llavero".to_string())?;
            (inst, tok)
        };
        let secrets = vec![token.clone()];
        let api_base = coolify_api_base(&inst.endpoint_url);
        let version_res = http_get_json_authed(&format!("{api_base}/version"), &token);
        let projects_res = http_get_json_authed(&format!("{api_base}/projects"), &token);

        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let version = match version_res {
            Ok((code, body)) if (200..300).contains(&code) => {
                serde_json::from_str::<serde_json::Value>(&body)
                    .ok()
                    .and_then(|v| {
                        v.as_str()
                            .map(str::to_string)
                            .or_else(|| v.get("version").and_then(|x| x.as_str()).map(str::to_string))
                    })
                    .or_else(|| {
                        let t = body.trim().trim_matches('"');
                        if t.is_empty() { None } else { Some(t.to_string()) }
                    })
            }
            Ok((code, body)) if matches!(code, 401 | 403 | 429) => {
                let msg = classify_http_auth_error(code, &body, &secrets);
                let _ = conn.execute(
                    "UPDATE coolify_instances SET status = 'degraded', last_error = ?2, updated_at = unixepoch() WHERE instance_id = ?1",
                    params![instance_id, msg],
                );
                return Err(msg);
            }
            _ => None,
        };
        match projects_res {
            Ok((code, _body)) if (200..300).contains(&code) => {
                let caps = CoolifyCapabilities {
                    version: version.clone(),
                    ..capability_descriptor()
                };
                let caps_json = serde_json::to_string(&caps).map_err(err)?;
                conn.execute(
                    "UPDATE coolify_instances
                     SET coolify_version = ?2, capabilities_json = ?3, status = 'connected',
                         last_health_at = unixepoch(), last_error = NULL, updated_at = unixepoch()
                     WHERE instance_id = ?1",
                    params![instance_id, version, caps_json],
                )
                .map_err(err)?;
                read_instance(&conn, &instance_id)
            }
            Ok((code, body)) => {
                let msg = classify_http_auth_error(code, &body, &secrets);
                let _ = conn.execute(
                    "UPDATE coolify_instances SET status = 'degraded', last_error = ?2, updated_at = unixepoch() WHERE instance_id = ?1",
                    params![instance_id, msg],
                );
                Err(msg)
            }
            Err(e) => {
                let (safe_e, _) = sanitize_coolify_text(&e, &secrets, 512);
                let _ = conn.execute(
                    "UPDATE coolify_instances SET status = 'degraded', last_error = ?2, updated_at = unixepoch() WHERE instance_id = ?1",
                    params![instance_id, safe_e],
                );
                Err(safe_e)
            }
        }
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn coolify_services_discover(
    app: AppHandle,
    instance_id: String,
) -> CmdResult<Vec<DiscoveredCoolifyService>> {
    tauri::async_runtime::spawn_blocking(move || {
        let (endpoint_url, token) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let inst = read_instance(&conn, &instance_id)?;
            let tok = load_secret(&inst.secret_ref)?
                .ok_or_else(|| "coolify_api_token_missing: secreto no encontrado en el llavero".to_string())?;
            (inst.endpoint_url, tok)
        };
        let secrets = vec![token.clone()];
        let api_base = coolify_api_base(&endpoint_url);
        let (code, body) = http_get_json_authed(&format!("{api_base}/projects"), &token)?;
        if !(200..300).contains(&code) {
            return Err(classify_http_auth_error(code, &body, &secrets));
        }
        let mut services = parse_project_all_services(&body)?;
        if services.is_empty() {
            if let Ok((acode, abody)) = http_get_json_authed(&format!("{api_base}/applications"), &token) {
                if (200..300).contains(&acode) {
                    services.extend(parse_coolify_flat_resources(&abody, "application"));
                }
            }
            if let Ok((scode, sbody)) = http_get_json_authed(&format!("{api_base}/services"), &token) {
                if (200..300).contains(&scode) {
                    services.extend(parse_coolify_flat_resources(&sbody, "compose"));
                }
            }
        }
        Ok(services)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn coolify_env_upsert(app: AppHandle, input: UpsertEnvRefInput) -> CmdResult<CoolifyEnvRef> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    upsert_env_ref(&conn, input)
}

#[tauri::command]
pub fn coolify_env_list(app: AppHandle, link_id: i64) -> CmdResult<Vec<CoolifyEnvRef>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    list_env_refs(&conn, link_id)
}

#[tauri::command]
pub fn coolify_env_delete(app: AppHandle, link_id: i64, var_name: String, scope: String) -> CmdResult<bool> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    delete_env_ref(&conn, link_id, &var_name, &scope)
}

#[tauri::command]
pub async fn coolify_env_sync(
    app: AppHandle,
    link_id: i64,
    create_env_file: Option<bool>,
) -> CmdResult<usize> {
    tauri::async_runtime::spawn_blocking(move || {
        let (endpoint, token, payload, count, secrets) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let link = read_link(&conn, link_id)?;
            if link.service_kind != "application" {
                return Err("coolify_env_sync_unsupported: saveEnvironment aplica a servicios tipo application".into());
            }
            let token = resolve_api_token(&conn, &link, None)?;
            let refs = list_env_refs(&conn, link_id)?;
            let mut env_lines = Vec::new();
            let mut build_arg_lines = Vec::new();
            let mut build_secret_lines = Vec::new();
            let mut active_secrets = vec![token.clone()];
            for item in &refs {
                let resolved_val = if item.is_secret {
                    let sref = item.secret_ref.as_deref().ok_or_else(|| format!("coolify_secret_ref_missing: {}", item.var_name))?;
                    let secret = load_secret(sref)?.ok_or_else(|| format!("coolify_secret_missing_in_keyring: {}", item.var_name))?;
                    active_secrets.push(secret.clone());
                    secret
                } else {
                    item.plain_value.clone().unwrap_or_default()
                };
                let line = format!("{}={}", item.var_name, resolved_val);
                match item.scope.as_str() {
                    "runtime" => env_lines.push(line),
                    "build_arg" => build_arg_lines.push(line),
                    "build_secret" => build_secret_lines.push(line),
                    _ => {}
                }
            }
            let api_base = coolify_api_base(&link.endpoint_url);
            let endpoint = if link.service_kind == "compose" {
                format!("{api_base}/services/{}/envs/bulk", link.app_id)
            } else {
                format!("{api_base}/applications/{}/envs/bulk", link.app_id)
            };
            let mut data_items = Vec::with_capacity(refs.len());
            for item in &refs {
                let resolved_val = if item.is_secret {
                    let sref = item.secret_ref.as_deref().unwrap_or("");
                    load_secret(sref)?.unwrap_or_default()
                } else {
                    item.plain_value.clone().unwrap_or_default()
                };
                data_items.push(serde_json::json!({
                    "key": item.var_name,
                    "value": resolved_val,
                    "is_preview": false,
                    "is_build_time": matches!(item.scope.as_str(), "build_arg" | "build_secret"),
                    "is_literal": true,
                    "is_multiline": resolved_val.contains('\n'),
                }));
            }
            let _ = (env_lines, build_arg_lines, build_secret_lines, create_env_file);
            let payload = serde_json::json!({ "data": data_items }).to_string();
            (endpoint, token, payload, refs.len(), active_secrets)
        };
        let (code, body) = http_patch_json(&endpoint, &token, &payload)?;
        if !(200..300).contains(&code) {
            return Err(classify_http_auth_error(code, &body, &secrets));
        }
        Ok(count)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn coolify_approval_grant(
    app: AppHandle,
    link_id: i64,
    action: String,
    revision_sha: String,
    ttl_secs: Option<i64>,
) -> CmdResult<CoolifyApprovalGrant> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    grant_coolify_approval(&conn, link_id, &action, &revision_sha, ttl_secs.unwrap_or(120))
}

fn settle_execute_http_response(
    conn: &Connection,
    deployment_id: i64,
    dep_snap: &CoolifyDeployment,
    link: &CoolifyLink,
    secrets: &[String],
    http_res: Result<(u16, String), String>,
) -> CmdResult<CoolifyDeployment> {
    match http_res {
        Ok((code, body)) if (200..300).contains(&code) => settle_accepted(conn, dep_snap, link, code, &body, secrets),
        Ok((code, body)) if code == 408 || code >= 500 => {
            let msg = classify_http_auth_error(code, &body, secrets);
            let _ = conn.execute(
                "UPDATE coolify_deployments
                 SET status = 'uncertain', failure_category = 'platform', failure_summary = ?2, updated_at = unixepoch()
                 WHERE id = ?1 AND status = 'running'",
                params![deployment_id, msg],
            );
            reconcile_linked_automation(conn, dep_snap, "uncertain", &msg);
            Err(msg)
        }
        Ok((code, body)) => {
            let msg = classify_http_auth_error(code, &body, secrets);
            let cat = if matches!(code, 401 | 403) { "credentials" } else { "platform" };
            let _ = conn.execute(
                "UPDATE coolify_deployments
                 SET status = 'failed', failure_category = ?2, failure_summary = ?3,
                     terminal_detected_at = unixepoch(), updated_at = unixepoch()
                 WHERE id = ?1 AND status = 'running'",
                params![deployment_id, cat, msg],
            );
            reconcile_linked_automation(conn, dep_snap, "failed", &msg);
            Err(msg)
        }
        Err(e) => {
            let (safe_e, _) = sanitize_coolify_text(&e, secrets, 512);
            let _ = conn.execute(
                "UPDATE coolify_deployments
                 SET status = 'uncertain', failure_category = 'network', failure_summary = ?2, updated_at = unixepoch()
                 WHERE id = ?1 AND status = 'running'",
                params![deployment_id, safe_e],
            );
            reconcile_linked_automation(conn, dep_snap, "uncertain", &safe_e);
            Err(safe_e)
        }
    }
}

#[tauri::command]
pub async fn coolify_deploy_execute(
    app: AppHandle,
    deployment_id: i64,
    api_token: Option<String>,
) -> CmdResult<CoolifyDeployment> {
    tauri::async_runtime::spawn_blocking(move || {
        // 1. Transición atómica CAS planned -> running; liberar lock SQLite ANTES del HTTP.
        let (endpoint, payload, token, dep_snap, link, secrets) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let dep = read_deployment(&conn, deployment_id)?;
            if dep.status != "planned" {
                return Err(format!("coolify_invalid_state: esperado planned, actual {}", dep.status));
            }
            let link = read_link(&conn, dep.link_id)?;
            check_kill_switch_and_revocations(&conn, &link)?;
            assert_deployment_target_immutable(&conn, deployment_id, &link)?;
            if link.environment == "production" && !dep.production_gate_approved {
                return Err("coolify_production_gate_required: producción exige aprobación explícita separada".into());
            }
            let token = resolve_api_token(&conn, &link, api_token.as_deref())?;
            let secrets = collect_known_secrets_for_redaction(&conn, Some(link.id), Some(&token));
            let claimed = conn
                .execute(
                    "UPDATE coolify_deployments SET status = 'running', updated_at = unixepoch() WHERE id = ?1 AND status = 'planned'",
                    [deployment_id],
                )
                .map_err(err)?;
            if claimed != 1 {
                return Err("coolify_concurrent_transition: el despliegue ya fue reclamado por otra operación".into());
            }
            reconcile_linked_automation(&conn, &dep, "running", "despliegue enviado a Coolify");
            let (endpoint, payload) = build_deploy_request(&link, &dep);
            (endpoint, payload, token, dep, link, secrets)
        };
        // Comprobar el SHA configurado sin retener SQLite. No se muta configuración remota.
        if let Err(e) = preflight_revision(&Live, &link, &dep_snap, &token) {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let msg = sanitize_coolify_text(&e, &secrets, 512).0;
            mark_failed(&conn, &dep_snap, "configuration", &msg, None);
            return Err(msg);
        }
        {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let checked = check_kill_switch_and_revocations(&conn, &link)
                .and_then(|_| assert_deployment_target_immutable(&conn, deployment_id, &read_link(&conn, link.id)?));
            if let Err(e) = checked {
                mark_failed(&conn, &dep_snap, "configuration", &e, None);
                return Err(e);
            }
        }
        // 2. Petición HTTP real SIN retener el lock SQLite.
        let http_res = http_post_json(&endpoint, &token, &payload);
        // 3. Re-adquirir lock SQLite, revalidar estado y persistir resultado.
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        settle_execute_http_response(&conn, deployment_id, &dep_snap, &link, &secrets, http_res)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn coolify_deploy_verify(
    app: AppHandle,
    deployment_id: i64,
    api_token: Option<String>,
    health_url: Option<String>,
) -> CmdResult<CoolifyDeployment> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = Context::new(&state.db, Some(&app));
        verify_flow(&ctx, &Live, deployment_id, api_token.as_deref(), health_url.as_deref())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn coolify_deploy_reconcile(
    app: AppHandle,
    deployment_id: i64,
    health_url: Option<String>,
) -> CmdResult<CoolifyDeployment> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = Context::new(&state.db, Some(&app));
        reconcile_flow(&ctx, &Live, deployment_id, None, health_url.as_deref())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn coolify_deploy_cancel(app: AppHandle, deployment_id: i64) -> CmdResult<CoolifyDeployment> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = Context::new(&state.db, Some(&app));
        cancel_flow(&ctx, &Live, deployment_id, None)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn coolify_logs_fetch(app: AppHandle, link_id: i64) -> CmdResult<CoolifyLogSnapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = Context::new(&state.db, Some(&app));
        logs_flow(&ctx, &Live, link_id, None)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn coolify_rollbacks_list(app: AppHandle, link_id: i64) -> CmdResult<Vec<CoolifyRollbackCandidate>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = Context::new(&state.db, Some(&app));
        rollback_candidates_flow(&ctx, &Live, link_id, None)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn coolify_link_save(app: AppHandle, input: LinkCoolifyInput) -> CmdResult<CoolifyLink> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    save_link(&conn, &project, input)
}

#[tauri::command]
pub fn coolify_links_list(app: AppHandle, project: String) -> CmdResult<Vec<CoolifyLink>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let resolved = workspace::project_path(&conn, &project)?;
    list_links(&conn, &resolved)
}

#[tauri::command]
pub fn coolify_link_remove(app: AppHandle, link_id: i64) -> CmdResult<bool> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    unlink_service(&conn, link_id)
}

#[tauri::command]
pub fn coolify_deployments_list(
    app: AppHandle,
    link_id: i64,
    limit: Option<i64>,
) -> CmdResult<Vec<CoolifyDeployment>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    list_deployments(&conn, link_id, limit.unwrap_or(20))
}

#[tauri::command]
pub fn coolify_deploy_plan(
    app: AppHandle,
    link_id: i64,
    revision_sha: String,
    image_digest: Option<String>,
    _production_gate_approved: Option<bool>,
    approval_token: Option<String>,
) -> CmdResult<CoolifyDeployment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    plan_deploy(&conn, link_id, &revision_sha, image_digest.as_deref(), approval_token.as_deref())
}

#[tauri::command]
pub fn coolify_deploy_plan_coordinated(
    app: AppHandle,
    link_id: i64,
    revision_sha: String,
    image_digest: Option<String>,
    approval_token: Option<String>,
    coordination: DeliveryCoordinationInput,
) -> CmdResult<CoolifyDeployment> {
    let state = app.state::<AppState>();
    let mut conn = state.db.lock().map_err(err)?;
    plan_coordinated_deploy(
        &mut conn,
        link_id,
        &revision_sha,
        image_digest.as_deref(),
        approval_token.as_deref(),
        &coordination,
    )
}

#[tauri::command]
pub fn coolify_rollback_plan(
    app: AppHandle,
    link_id: i64,
    target_revision_sha: String,
    _rollback_authorized: Option<bool>,
    restore_db_or_volumes: bool,
    approval_token: Option<String>,
    rollback_id: Option<String>,
) -> CmdResult<CoolifyDeployment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    plan_rollback_with_id(
        &conn,
        link_id,
        &target_revision_sha,
        rollback_id.as_deref(),
        approval_token.as_deref(),
        restore_db_or_volumes,
    )
}

#[tauri::command]
pub fn coolify_failure_diagnose(
    app: AppHandle,
    deployment_id: i64,
    raw_logs: String,
) -> CmdResult<CoolifyFailureDiagnosis> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    diagnose_deployment_failure(&conn, deployment_id, &raw_logs)
}

#[tauri::command]
pub fn coolify_health_status(app: AppHandle) -> CmdResult<CoolifyCapabilityHealth> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    capability_health_check(&conn)
}

#[tauri::command]
pub fn coolify_revoke_all(app: AppHandle, reason: Option<String>) -> CmdResult<usize> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    revoke_and_stop(&conn, reason.as_deref().unwrap_or("revocado por el usuario"))
}

// ---------------------------------------------------------------------------
// Pruebas de contrato herméticas (DP-01..05, H0, H4.5, contrato H4.6)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    macro_rules! fx {
        ($n:literal) => { include_str!(concat!("../tests/fixtures/coolify/v4.7.10/", $n)) };
    }
    const APP: &str = "app0uuid0000000000000001";
    const UUID: &str = "dpl0uuid0000000000000001";
    const SHA: &str = "0123456789abcdef0123456789abcdef01234567";
    fn verify_deployment_via_api(conn: &Connection, id: i64, token: &str, health: Option<&str>) -> CmdResult<CoolifyDeployment> {
        let prep = verify_prepare(conn, id, Some(token), health)?;
        let fetched = verify_fetch(&Live, &prep);
        verify_settle(conn, prep, fetched)
    }
    fn list_rollback_candidates(conn: &Connection, id: i64, token: Option<&str>) -> CmdResult<Vec<CoolifyRollbackCandidate>> {
        rollback_candidates_fetch(&Live, &read_prepare(conn, id, token)?)
    }
    fn fetch_deployment_logs(conn: &Connection, id: i64, token: Option<&str>) -> CmdResult<CoolifyLogSnapshot> {
        logs_fetch(&Live, &read_prepare(conn, id, token)?)
    }
    fn cancel_deployment(conn: &Connection, id: i64, token: Option<&str>) -> CmdResult<CoolifyDeployment> {
        match cancel_prepare(conn, id, token)? {
            CancelPrep::Done(d) => Ok(d),
            CancelPrep::Remote {dep, secrets, token, uuid, url} => {
                cancel_settle(conn, &dep, &uuid, &secrets, Live.post(&url, &token, "{}"))
            }
        }
    }
    fn pinned(sha: &str) -> String { serde_json::json!({"git_commit_sha":sha,"status":"running:healthy"}).to_string() }
    fn server(responses: Vec<(u16, String)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let h = std::thread::spawn(move || {
            listener.set_nonblocking(true).unwrap();
            let mut requests = Vec::new();
            for (code, body) in responses {
                let until = Instant::now()+Duration::from_secs(60);
                let mut stream = loop {
                    match listener.accept() { Ok((s,_)) => break s, Err(e) if e.kind()==std::io::ErrorKind::WouldBlock => {assert!(Instant::now()<until,"falta una petición HTTP");std::thread::sleep(Duration::from_millis(5));}, Err(e) => panic!("{e}") }
                };
                // En macOS un socket aceptado puede heredar O_NONBLOCK del listener.
                stream.set_nonblocking(false).unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
                let mut raw = Vec::new();
                loop {
                    let mut buf = [0;8192]; let n=stream.read(&mut buf).unwrap();
                    if n==0 {break;}
                    raw.extend_from_slice(&buf[..n]);
                    assert!(raw.len()<=65536,"petición de fixture demasiado grande");
                    if let Some(end)=raw.windows(4).position(|w|w==b"\r\n\r\n") {
                        let head=String::from_utf8_lossy(&raw[..end]).to_ascii_lowercase();
                        let size=head.lines().find_map(|l|l.strip_prefix("content-length:").and_then(|n|n.trim().parse::<usize>().ok())).unwrap_or(0);
                        if raw.len()>=end+4+size {break;}
                    }
                }
                requests.push(String::from_utf8_lossy(&raw).to_string());
                if code==0 { continue; }
                write!(stream,"HTTP/1.1 {code} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
            }
            requests
        });
        (url,h)
    }

    fn sample_link_input(project: &str, env: &str, app_id: &str, url: &str) -> LinkCoolifyInput {
        LinkCoolifyInput {
            project: project.into(),
            environment: env.into(),
            app_id: app_id.into(),
            endpoint_url: url.into(),
            auto_deploy_detected: Some(false),
            ..Default::default()
        }
    }

    #[test]
    fn preflight_refuses_mutable_or_wrong_commit_before_sending_a_deploy() {
        let (url,h)=server(vec![(200,pinned("HEAD")),(200,pinned("1111111111111111111111111111111111111111"))]);
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/pin",sample_link_input("/repo/pin","staging",APP,&url)).unwrap();
        for sha in [SHA,"0123456"] {
            let d=plan_deploy(&conn,link.id,sha,None,None).unwrap();
            let e=execute_deployment_via_api(&conn,d.id,"tok").unwrap_err();
            assert!(e.starts_with("coolify_revision_not_pinned:"),"{e}");
            assert_eq!(read_deployment(&conn,d.id).unwrap().status,"failed");
        }
        assert!(h.join().unwrap().iter().all(|r|r.starts_with("GET ")),"no se envía POST ni PATCH");
    }

    #[test]
    fn unknown_identity_or_404_never_authorizes_a_retry() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/identity",sample_link_input("/repo/identity","staging",APP,"http://127.0.0.1:9")).unwrap();
        let d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='uncertain' WHERE id=?1",[d.id]).unwrap();
        assert!(reconcile_prepare(&conn,d.id,Some("tok")).err().unwrap().starts_with("coolify_reconcile_identity_unknown:"));
        conn.execute("UPDATE coolify_deployments SET provider_deployment_id=?2 WHERE id=?1",params![d.id,UUID]).unwrap();
        let p=reconcile_prepare(&conn,d.id,Some("tok")).unwrap();
        assert!(reconcile_settle(&conn,p,Ok((404,"missing".into()))).is_err());
        assert_eq!(read_deployment(&conn,d.id).unwrap().status,"uncertain");
        assert!(plan_deploy(&conn,link.id,"abcdef1",None,None).unwrap_err().starts_with("coolify_uncertain_reconciliation_required:"));
    }

    struct Probe<'a> {
        db: &'a std::sync::Mutex<Connection>,
        responses: std::cell::RefCell<std::collections::VecDeque<(u16,String)>>,
        calls: std::cell::Cell<usize>,
        pause: bool,
    }
    impl Probe<'_> {
        fn request(&self) -> Result<(u16,String),String> {
            let c=self.db.try_lock().expect("la espera HTTP no puede retener el escritor SQLite");
            if self.pause { automation::set_global_paused(&c,true)?; }
            self.calls.set(self.calls.get()+1);
            self.responses.borrow_mut().pop_front().ok_or_else(||"HTTP inesperado".into())
        }
    }
    impl Transport for Probe<'_> {
        fn get(&self,_:&str,_:&str)->Result<(u16,String),String>{self.request()}
        fn post(&self,_:&str,_:&str,_:&str)->Result<(u16,String),String>{self.request()}
        fn health(&self,_:&str)->Result<u16,String>{self.request().map(|x|x.0)}
    }
    #[test]
    fn rollback_ref_must_be_the_approved_full_commit_before_any_post() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/rollback-pin",sample_link_input("/repo/rollback-pin","staging",APP,"http://127.0.0.1:9")).unwrap();
        let mut d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();d.action="rollback".into();
        let db=std::sync::Mutex::new(conn);
        let probe=Probe{db:&db,pause:false,calls:std::cell::Cell::new(0),responses:std::cell::RefCell::new(Default::default())};
        for tag in ["release-old","1111111111111111111111111111111111111111","0123456"] {
            d.rollback_id=Some(tag.into());
            assert!(preflight_revision(&probe,&link,&d,"tok").unwrap_err().starts_with("coolify_rollback_revision_unverifiable:"));
        }
        d.rollback_id=Some(SHA.into());assert!(preflight_revision(&probe,&link,&d,"tok").is_ok());
        assert_eq!(probe.calls.get(),0);
    }

    #[test]
    fn remote_status_commit_and_uuid_are_sanitized_before_persistence() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/redact-result",sample_link_input("/repo/redact-result","staging",APP,"http://127.0.0.1:9")).unwrap();
        let d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        let db=std::sync::Mutex::new(conn);let ctx=Context::new(&db,None);let token="secret-fixture-for-error";
        for field in ["status","commit","deployment_uuid"] {
            ctx.db(|c|c.execute("UPDATE coolify_deployments SET status='running',provider_deployment_id=?2 WHERE id=?1",params![d.id,UUID]).map_err(err)).unwrap();
            let mut q:serde_json::Value=serde_json::from_str(fx!("deployment-finished.json")).unwrap();q[field]=serde_json::json!(token);
            let probe=Probe{db:&db,pause:false,calls:std::cell::Cell::new(0),responses:std::cell::RefCell::new([(200,q.to_string())].into())};
            let e=verify_flow(&ctx,&probe,d.id,Some(token),None).unwrap_err();assert!(!e.contains(token),"{e}");
            ctx.db(|c|{
                let dep=read_deployment(c,d.id)?;assert!(!dep.failure_summary.unwrap_or_default().contains(token));
                let leaked:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM coolify_deployment_events WHERE instr(detail,?1)>0)",[token],|r|r.get(0)).map_err(err)?;assert!(!leaked);
                if field=="deployment_uuid" {assert_eq!(dep.status,"uncertain");}
                Ok(())
            }).unwrap();
        }
    }

    #[test]
    fn capability_reconcile_never_uses_another_project_action_or_latest_sha() {
        let mut conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let a=save_link(&conn,"/repo/a-invoke",sample_link_input("/repo/a-invoke","staging","app-a","http://127.0.0.1:9")).unwrap();
        let b=save_link(&conn,"/repo/b-invoke",sample_link_input("/repo/b-invoke","staging","app-b","http://127.0.0.1:9")).unwrap();
        let dep_b=plan_deploy(&conn,b.id,"1111111111111111111111111111111111111111",None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='verified' WHERE id=?1",[dep_b.id]).unwrap();
        let input=serde_json::json!({"deploymentId":dep_b.id});
        let act=automation::reserve_action(&mut conn,automation::ReserveRequest{
            project:"/repo/a-invoke".into(),incident_key:"identity-exact".into(),objective:None,policy:Some("auto_staging".into()),kind:"staging_deploy".into(),provider:"coolify".into(),target_key:"coolify:staging:app-a".into(),head_sha:Some(SHA.into()),intent_json:input.to_string()
        },"/repo/a-invoke").unwrap();
        conn.execute("UPDATE automation_actions SET status='running',encargo_id=7,operation='coolify.deploy_staging',idempotency_key='identity-idem' WHERE id=?1",[act.id]).unwrap();
        let dep_a=plan_deploy(&conn,a.id,SHA,None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='verified',automation_action_id=?2,encargo_id=7 WHERE id=?1",params![dep_a.id,act.id]).unwrap();
        let db=std::sync::Mutex::new(conn);let ctx=Context::new(&db,None);
        let call=Invocation{action_id:act.id,operation:"coolify.deploy_staging",project:"/repo/a-invoke",encargo_id:7,target:"coolify:staging:app-a",head_sha:Some(SHA),idempotency_key:"identity-idem",input:&input};
        assert!(matches!(CAPABILITY.reconcile(&ctx,&call),Outcome::Uncertain(_)),"deploymentId de otro proyecto no es evidencia");
        let wrong_sha=Invocation{head_sha:Some("1111111111111111111111111111111111111111"),..call};
        assert!(matches!(CAPABILITY.reconcile(&ctx,&wrong_sha),Outcome::Uncertain(_)));
        let empty=serde_json::json!({});
        ctx.db(|c|c.execute("UPDATE automation_actions SET intent_json=?2 WHERE id=?1",params![act.id,empty.to_string()]).map_err(err)).unwrap();
        let fallback=Invocation{input:&empty,..call};
        assert!(matches!(CAPABILITY.reconcile(&ctx,&fallback),Outcome::Succeeded(_)),"sin id usa el despliegue enlazado a la acción, no el último global");
        ctx.db(|c|c.execute("UPDATE automation_actions SET target_key='app-a' WHERE id=?1",[act.id]).map_err(err)).unwrap();
        let bare=Invocation{target:"app-a",..fallback};
        assert!(matches!(CAPABILITY.reconcile(&ctx,&bare),Outcome::Succeeded(_)),"target bare-app conserva el contrato de execute");
        ctx.db(|c|c.execute("UPDATE automation_actions SET target_key='coolify:staging:app-a' WHERE id=?1",[act.id]).map_err(err)).unwrap();
        ctx.db(|c|c.execute("UPDATE coolify_deployments SET automation_action_id=NULL WHERE id=?1",[dep_a.id]).map_err(err)).unwrap();
        assert!(matches!(CAPABILITY.reconcile(&ctx,&fallback),Outcome::Uncertain(_)),"sin vínculo durable nunca adopta otro despliegue");
    }

    #[test]
    fn sqlite_is_available_during_verify_health_reconcile_logs_cancel_and_rollback_http() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/mutex",sample_link_input("/repo/mutex","staging",APP,"http://127.0.0.1:9")).unwrap();
        let d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='running',provider_deployment_id=?2 WHERE id=?1",params![d.id,UUID]).unwrap();
        let db=std::sync::Mutex::new(conn); let ctx=Context::new(&db,None);
        let probe=Probe{db:&db,pause:false,calls:std::cell::Cell::new(0),responses:std::cell::RefCell::new([
            (200,fx!("deployment-finished.json").into()),(200,"ok".into()),
            (200,fx!("deployment-in-progress.json").into()),
            (200,pinned(SHA)),(200,fx!("deployments-by-app-200.json").into()),(200,fx!("deployment-finished.json").into()),
            (200,fx!("cancel-200.json").into()),(200,fx!("rollback-images-200.json").into()),
        ].into())};
        assert_eq!(verify_flow(&ctx,&probe,d.id,Some("tok"),Some("http://127.0.0.1/health")).unwrap().status,"verified");
        ctx.db(|c|c.execute("UPDATE coolify_deployments SET status='uncertain' WHERE id=?1",[d.id]).map_err(err)).unwrap();
        assert_eq!(reconcile_flow(&ctx,&probe,d.id,Some("tok"),None).unwrap().status,"running");
        assert_eq!(logs_flow(&ctx,&probe,link.id,Some("tok")).unwrap().provider_deployment_id.as_deref(),Some(UUID));
        assert_eq!(cancel_flow(&ctx,&probe,d.id,Some("tok")).unwrap().status,"cancelled");
        assert_eq!(rollback_candidates_flow(&ctx,&probe,link.id,Some("tok")).unwrap().len(),2);
        assert_eq!(probe.calls.get(),8);
    }

    #[test]
    fn unreadable_deployment_status_never_authorizes_a_second_post() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/read-failure",sample_link_input("/repo/read-failure","staging",APP,"http://127.0.0.1:9")).unwrap();
        let d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='running',provider_deployment_id=?2 WHERE id=?1",params![d.id,UUID]).unwrap();
        for code in [401,403,404,408,429,500,503] {
            let prep=verify_prepare(&conn,d.id,Some("tok"),None).unwrap();
            let response=VerifyFetched{http:Ok((code,"no status available".into())),judged:None,health:None,service:None};
            assert!(verify_settle(&conn,prep,response).unwrap_err().starts_with("coolify_verify_http_error"));
            assert_eq!(read_deployment(&conn,d.id).unwrap().status,"uncertain");
            assert!(plan_deploy(&conn,link.id,"abcdef1",None,None).unwrap_err().starts_with("coolify_uncertain_reconciliation_required:"));
        }
    }

    #[test]
    fn finished_build_without_healthy_service_never_succeeds() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/healthy",sample_link_input("/repo/healthy","staging",APP,"http://127.0.0.1:9")).unwrap();
        let d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='running',provider_deployment_id=?2 WHERE id=?1",params![d.id,UUID]).unwrap();
        let db=std::sync::Mutex::new(conn);let ctx=Context::new(&db,None);
        for status in [serde_json::json!({"status":"running:unhealthy"}),serde_json::json!({}),serde_json::json!({"status":"running"})] {
            let probe=Probe{db:&db,pause:false,calls:std::cell::Cell::new(0),responses:std::cell::RefCell::new([
                (200,fx!("deployment-finished.json").into()),(200,status.to_string())
            ].into())};
            assert!(verify_flow(&ctx,&probe,d.id,Some("tok"),None).unwrap_err().starts_with("coolify_verify_not_ready:"));
            let now=ctx.db(|c|read_deployment(c,d.id)).unwrap();
            assert_eq!(now.status,"running");assert!(now.health_checked_at.is_none());
        }
    }

    #[test]
    fn pause_during_http_does_not_wait_for_sqlite_and_prevents_late_success() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/pause-http",sample_link_input("/repo/pause-http","staging",APP,"http://127.0.0.1:9")).unwrap();
        let d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='running',provider_deployment_id=?2 WHERE id=?1",params![d.id,UUID]).unwrap();
        let db=std::sync::Mutex::new(conn);let ctx=Context::new(&db,None);
        let probe=Probe{db:&db,pause:true,calls:std::cell::Cell::new(0),responses:std::cell::RefCell::new([(200,fx!("deployment-finished.json").into())].into())};
        let e=verify_flow(&ctx,&probe,d.id,Some("tok"),None).unwrap_err();
        assert!(e.starts_with("coolify_kill_switch_active:"),"{e}");
        assert_eq!(ctx.db(|c|read_deployment(c,d.id)).unwrap().status,"running");
    }

    #[test]
    fn enforces_production_gate_and_forbids_automatic_db_restore_on_rollback() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let mut inp = sample_link_input("/repo/a", "production", "app-prod-1", "https://panel.example.com");
        inp.auto_deploy_detected = Some(true);
        let prod = save_link(&conn, "/repo/a", inp).unwrap();
        assert!(prod.auto_deploy_detected);

        assert!(plan_deploy(&conn, prod.id, "abcdef1", None, None)
            .unwrap_err()
            .starts_with("coolify_production_gate_required:"));

        let prod_grant = grant_coolify_approval(&conn, prod.id, "deploy", "abcdef1", 60).unwrap();
        let dep = plan_deploy(&conn, prod.id, "abcdef1", Some("sha256:1234"), Some(&prod_grant.token)).unwrap();
        assert_eq!(dep.action, "deploy");
        assert!(dep.production_gate_approved);
        assert!(plan_deploy(&conn, prod.id, "abcdef2", None, Some(&prod_grant.token))
            .unwrap_err()
            .starts_with("coolify_production_gate_required:"));

        assert!(plan_rollback(&conn, prod.id, "1234567", None, false)
            .unwrap_err()
            .starts_with("coolify_rollback_auth_required:"));
        let rb_grant = grant_coolify_approval(&conn, prod.id, "rollback", "1234567", 60).unwrap();
        assert!(plan_rollback(&conn, prod.id, "1234567", Some(&rb_grant.token), true)
            .unwrap_err()
            .starts_with("coolify_db_restore_forbidden:"));

        let rb = plan_rollback(&conn, prod.id, "1234567", Some(&rb_grant.token), false).unwrap();
        assert_eq!(rb.action, "rollback");
    }

    #[test]
    fn real_http_deploy_stays_running_until_status_and_sha_verified() {
        let (url, h) = server(vec![
            (200, pinned(SHA)), (200, fx!("deploy-200.json").into()),
            (200, fx!("deployment-finished-other-commit.json").into()),
            (200, pinned(SHA)), (200, fx!("deploy-200.json").into()),
            (200, fx!("deployment-finished.json").into()),
            (200, pinned("abcdef3000000000000000000000000000000000")), (500, "gateway".into()), (200,pinned("abcdef4000000000000000000000000000000000")), (0,"".into()),
            (200,pinned("abcdef5000000000000000000000000000000000")), (200, fx!("negative-dokploy-deploy.json").into()),
            (200, pinned(SHA)), (200, fx!("deploy-200.json").into()),
            (200, fx!("deployment-in-progress.json").into()),
            (200, fx!("deployment-finished.json").into()), (200,pinned(SHA)),
        ]);
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/a",sample_link_input("/repo/a","staging",APP,&url)).unwrap();
        let d=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        assert_eq!(execute_deployment_via_api(&conn,d.id,"tok").unwrap().status,"running");
        assert!(verify_deployment_via_api(&conn,d.id,"tok",None).unwrap_err().starts_with("coolify_revision_mismatch:"));
        assert_eq!(read_deployment(&conn,d.id).unwrap().status,"failed");
        let d=plan_deploy(&conn,link.id,"0123456",Some("sha256:aaa"),None).unwrap();
        execute_deployment_via_api(&conn,d.id,"tok").unwrap();
        assert!(verify_deployment_via_api(&conn,d.id,"tok",None).unwrap_err().starts_with("coolify_digest_unverifiable:"));
        assert_eq!(read_deployment(&conn,d.id).unwrap().status,"running");
        for (sha,status) in [("abcdef3","failed"),("abcdef4","uncertain")] {
            let d=plan_deploy(&conn,link.id,sha,None,None).unwrap();
            assert!(execute_deployment_via_api(&conn,d.id,"tok").is_err());
            assert_eq!(read_deployment(&conn,d.id).unwrap().status,status);
            conn.execute("UPDATE coolify_deployments SET status='failed' WHERE id=?1",[d.id]).unwrap();
        }
        let d=plan_deploy(&conn,link.id,"abcdef5",None,None).unwrap();
        assert!(execute_deployment_via_api(&conn,d.id,"tok").unwrap_err().contains("coolify_response_unrecognized"));
        assert_eq!(read_deployment(&conn,d.id).unwrap().status,"uncertain");
        conn.execute("UPDATE coolify_deployments SET status='failed' WHERE id=?1",[d.id]).unwrap();
        let d=plan_deploy(&conn,link.id,"0123456789",None,None).unwrap();
        execute_deployment_via_api(&conn,d.id,"tok").unwrap();
        assert!(verify_deployment_via_api(&conn,d.id,"tok",None).unwrap_err().starts_with("coolify_verify_not_ready:"));
        let verified=verify_deployment_via_api(&conn,d.id,"tok",None).unwrap();
        assert_eq!(verified.status,"verified");
        assert!(verified.health_checked_at.is_none(),"sin health URL no se inventa una comprobación de salud");
        let req=h.join().unwrap();
        assert!(req[1].starts_with("POST /api/v1/deploy?uuid="));
        assert!(req[2].starts_with(&format!("GET /api/v1/deployments/{UUID} ")));
        assert!(!req[1].contains("revisionSha"));
    }

    #[test]
    fn mutating_coolify_target_invalidates_approval_plan_execution_and_verification() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let prod = save_link(
            &conn,
            "/repo/a",
            sample_link_input("/repo/a", "production", "app-prod-1", "https://coolify-1.internal"),
        )
        .unwrap();

        let grant1 = grant_coolify_approval(&conn, prod.id, "deploy", "abcdef1234", 120).unwrap();
        save_link(
            &conn,
            "/repo/a",
            sample_link_input("/repo/a", "production", "app-prod-CHANGED", "https://coolify-1.internal"),
        )
        .unwrap();
        let err_plan = plan_deploy(&conn, prod.id, "abcdef1234", None, Some(&grant1.token)).unwrap_err();
        assert!(err_plan.starts_with("coolify_target_mutated:"), "{err_plan}");

        let grant2 = grant_coolify_approval(&conn, prod.id, "deploy", "abcdef1234", 120).unwrap();
        let dep = plan_deploy(&conn, prod.id, "abcdef1234", None, Some(&grant2.token)).unwrap();
        save_link(
            &conn,
            "/repo/a",
            sample_link_input("/repo/a", "production", "app-prod-CHANGED", "https://coolify-EVIL.internal"),
        )
        .unwrap();
        let err_exec = execute_deployment_via_api(&conn, dep.id, "tok").unwrap_err();
        assert!(err_exec.starts_with("coolify_target_mutated:"), "{err_exec}");

        conn.execute("UPDATE coolify_deployments SET status = 'running' WHERE id = ?1", [dep.id]).unwrap();
        let err_ver = verify_deployment_via_api(&conn, dep.id, "tok", None).unwrap_err();
        assert!(err_ver.starts_with("coolify_target_mutated:"), "{err_ver}");
    }

    #[test]
    fn h0_rejects_ssrf_plaintext_remote_http_flag_injection_and_bad_app_id() {
        assert!(validate_coolify_url("https://coolify.miempresa.dev").is_ok());
        assert!(validate_coolify_url("http://127.0.0.1:3000").is_ok());
        for bad in [
            "http://coolify.miempresa.dev",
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
            "https://user:pass@coolify.dev",
            "https://coolify.dev/../secret",
        ] {
            assert!(validate_coolify_url(bad).is_err(), "debe rechazar {bad}");
        }
        assert!(validate_coolify_app_id("app_prod-01.v2").is_ok());
        for bad_id in ["app&admin=1", "app?x=1", "../etc", "app/other", ""] {
            assert!(validate_coolify_app_id(bad_id).is_err(), "debe rechazar {bad_id}");
        }
        assert!(is_forbidden_coolify_ip("169.254.169.254".parse::<IpAddr>().unwrap(), false));
        assert!(is_forbidden_coolify_ip("::ffff:169.254.169.254".parse::<IpAddr>().unwrap(), false));
        assert!(is_forbidden_coolify_ip("127.0.0.1".parse::<IpAddr>().unwrap(), false));
        assert!(!is_forbidden_coolify_ip("127.0.0.1".parse::<IpAddr>().unwrap(), true));
        assert!(!is_forbidden_coolify_ip("93.184.216.34".parse::<IpAddr>().unwrap(), false));
        let (u, pin) = resolve_and_pin_coolify_url("http://127.0.0.1:3000/api").unwrap();
        assert_eq!(u, "http://127.0.0.1:3000/api");
        assert!(pin.is_none());
    }

    #[test]
    fn env_secret_refs_never_reach_sqlite_or_logs_and_sync_to_coolify() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            assert!(req.contains("PATCH /api/v1/applications/"), "{req}");
            assert!(req.contains(r#""key":"NODE_ENV","value":"production""#), "{req}");
            assert!(req.contains(r#""key":"STRIPE_KEY","value":"sk_live_supersecret_42""#), "{req}");
            let body = r#"{"ok":true}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
        });

        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let inst = save_instance(
            &conn,
            SaveInstanceInput {
                instance_id: Some("stg-env-test".into()),
                name: "Staging".into(),
                endpoint_url: format!("http://{addr}"),
                api_token: "dk-env-token-777".into(),
            },
        )
        .unwrap();
        let mut inp = sample_link_input("/repo/env", "staging", "app-env-1", &format!("http://{addr}"));
        inp.instance_id = Some(inst.instance_id);
        let link = save_link(&conn, "/repo/env", inp).unwrap();

        let plain = upsert_env_ref(
            &conn,
            UpsertEnvRefInput {
                link_id: link.id,
                var_name: "NODE_ENV".into(),
                scope: Some("runtime".into()),
                is_secret: false,
                value: "production".into(),
            },
        )
        .unwrap();
        assert_eq!(plain.plain_value.as_deref(), Some("production"));
        assert!(plain.secret_ref.is_none());

        let secret = upsert_env_ref(
            &conn,
            UpsertEnvRefInput {
                link_id: link.id,
                var_name: "STRIPE_KEY".into(),
                scope: Some("runtime".into()),
                is_secret: true,
                value: "sk_live_supersecret_42".into(),
            },
        )
        .unwrap();
        assert!(secret.is_secret);
        assert!(secret.plain_value.is_none());
        assert!(secret.secret_ref.is_some());

        // Verificar que SQLite NO contiene el valor del secreto en ninguna fila.
        let leaked: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM coolify_env_refs WHERE plain_value LIKE '%sk_live_supersecret_42%' OR secret_ref LIKE '%sk_live_supersecret_42%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(leaked, 0);

        let synced = sync_env_to_coolify(&conn, link.id, None, true).unwrap();
        assert_eq!(synced, 2);

        // Verificar que el diagnóstico/sanitizador nunca filtra el valor del secreto.
        let (safe, _) = sanitize_coolify_text(
            "Error con sk_live_supersecret_42 y x-api-key: dk-env-token-777",
            &collect_known_secrets_for_redaction(&conn, Some(link.id), None),
            1024,
        );
        assert!(!safe.contains("sk_live_supersecret_42"));
        assert!(!safe.contains("dk-env-token-777"));

        server.join().unwrap();
    }

    #[test]
    fn uncertain_deploy_blocks_retry_until_reconciled_and_polling_meets_sla() {
        let (url,h)=server(vec![
            (200,pinned(SHA)), (200,fx!("deploy-200.json").into()),
            (200,fx!("deployment-in-progress.json").into()),
            (200,fx!("deployment-in-progress.json").into()),
            (200,fx!("deployment-finished.json").into()),
            (200,"ok".into()),
        ]);
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let mut input=sample_link_input("/repo/reconcile","staging",APP,&url);
        input.ingress_host=Some("stg.miapp.dev".into());
        let link=save_link(&conn,"/repo/reconcile",input).unwrap();
        let dep=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        execute_deployment_via_api(&conn,dep.id,"tok").unwrap();
        conn.execute("UPDATE coolify_deployments SET status='uncertain' WHERE id=?1",[dep.id]).unwrap();
        assert!(plan_deploy(&conn,link.id,"abcdef1",None,None).unwrap_err().starts_with("coolify_uncertain_reconciliation_required:"));
        let mutex=std::sync::Mutex::new(conn); let ctx=Context::new(&mutex,None);
        let reconciled=reconcile_flow(&ctx,&Live,dep.id,Some("tok"),None).unwrap();
        assert_eq!(reconciled.status,"running");
        assert_eq!(reconciled.provider_deployment_id.as_deref(),Some(UUID));
        let terminal=poll_flow(&ctx,&Live,dep.id,Some("tok"),Some(&format!("{url}/health")),Some(5000),Some(20)).unwrap();
        assert_eq!(terminal.status,"verified");
        assert!(terminal.health_checked_at.is_some());
        assert!(terminal.detection_latency_ms.unwrap_or(999999)<=30000);
        ctx.db(|c| {
            let origin=read_verified_deployment_for_domain(c,"/repo/reconcile",dep.id)?;
            assert_eq!(origin.target_host,"stg.miapp.dev");
            assert_eq!(origin.revision_sha,SHA);
            assert!(read_verified_deployment_for_domain(c,"/repo/otro",dep.id).unwrap_err().starts_with("coolify_project_mismatch:"));
            Ok(())
        }).unwrap();
        h.join().unwrap();
    }

    #[test]
    fn cloudflare_contract_blocks_when_ingress_is_missing_or_only_api_host() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link = save_link(
            &conn,
            "/repo/cf",
            sample_link_input("/repo/cf", "staging", "app-cf-1", "https://panel.coolify.internal"),
        )
        .unwrap();
        let dep = plan_deploy(&conn, link.id, "beef123", None, None).unwrap();
        // Aún no verificado -> bloqueado.
        assert!(read_verified_deployment_for_domain(&conn, "/repo/cf", dep.id)
            .unwrap_err()
            .starts_with("coolify_deployment_not_verified:"));

        // Verificado pero sin health_checked_at -> bloqueado.
        conn.execute("UPDATE coolify_deployments SET status = 'verified' WHERE id = ?1", [dep.id]).unwrap();
        assert!(read_verified_deployment_for_domain(&conn, "/repo/cf", dep.id)
            .unwrap_err()
            .starts_with("coolify_health_check_missing:"));

        // Con health_checked_at pero sin ingress real (solo host de API) -> bloqueado!
        conn.execute(
            "UPDATE coolify_deployments SET health_checked_at = 1730000000, observed_ingress_host = 'panel.coolify.internal' WHERE id = ?1",
            [dep.id],
        )
        .unwrap();
        assert!(read_verified_deployment_for_domain(&conn, "/repo/cf", dep.id)
            .unwrap_err()
            .starts_with("coolify_invalid_target_host:"));

        // Con ingress real -> admitido!
        conn.execute(
            "UPDATE coolify_deployments SET observed_ingress_host = 'app.staging.example.com' WHERE id = ?1",
            [dep.id],
        )
        .unwrap();
        let ok = read_verified_deployment_for_domain(&conn, "/repo/cf", dep.id).unwrap();
        assert_eq!(ok.target_host, "app.staging.example.com");
        assert_eq!(ok.health_checked_at, 1730000000);
    }

    #[test]
    fn coordinates_with_ci_qa_automation_budget_and_kill_switch() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let mut stg_in = sample_link_input("/repo/coord", "staging", "app-coord-1", "https://panel.example.com");
        stg_in.deploy_policy = Some("auto_staging".into());
        stg_in.supports_immutable_sha = Some(true);
        let stg = save_link(&conn, "/repo/coord", stg_in).unwrap();

        // CI rojo bloquea despliegue.
        let red_ci = DeliveryCoordinationInput {
            ci_green: false,
            ci_sha: "111aaaa".into(),
            qa_smoke_status: None,
            qa_justification: None,
            incident_key: Some("inc-1".into()),
            encargo_id: None,
            automated: true,
            allow_with_auto_deploy: None,
        };
        assert!(plan_coordinated_deploy(&mut conn, stg.id, "111aaaa", None, None, &red_ci)
            .unwrap_err()
            .starts_with("coolify_ci_not_green:"));

        // CI verde para otro SHA bloquea despliegue.
        let wrong_sha = DeliveryCoordinationInput { ci_green: true, ci_sha: "999bbbb".into(), ..red_ci.clone() };
        assert!(plan_coordinated_deploy(&mut conn, stg.id, "111aaaa", None, None, &wrong_sha)
            .unwrap_err()
            .starts_with("coolify_ci_sha_mismatch:"));

        // CI verde + SHA exacto -> reserva presupuesto en automation_actions.
        let ok_ci = DeliveryCoordinationInput { ci_green: true, ci_sha: "111aaaa".into(), ..red_ci.clone() };
        let d1 = plan_coordinated_deploy(&mut conn, stg.id, "111aaaa", None, None, &ok_ci).unwrap();
        assert!(d1.automation_action_id.is_some());

        // Idempotencia: misma revisión devuelve el mismo despliegue sin duplicar.
        let d1_again = plan_coordinated_deploy(&mut conn, stg.id, "111aaaa", None, None, &ok_ci).unwrap();
        assert_eq!(d1_again.id, d1.id);

        // Producción sin Browser QA smoke bloquea aunque tenga CI verde.
        let prod = save_link(
            &conn,
            "/repo/coord",
            sample_link_input("/repo/coord", "production", "app-prod-coord", "https://panel.example.com"),
        )
        .unwrap();
        let prod_grant = grant_coolify_approval(&conn, prod.id, "deploy", "111aaaa", 60).unwrap();
        let prod_no_qa = DeliveryCoordinationInput {
            ci_green: true,
            ci_sha: "111aaaa".into(),
            qa_smoke_status: Some("pending".into()),
            qa_justification: None,
            incident_key: None,
            encargo_id: None,
            automated: false,
            allow_with_auto_deploy: None,
        };
        assert!(plan_coordinated_deploy(&mut conn, prod.id, "111aaaa", None, Some(&prod_grant.token), &prod_no_qa)
            .unwrap_err()
            .starts_with("coolify_qa_smoke_required:"));

        // Kill-switch / revoke_and_stop cancela pendientes y bloquea nuevas operaciones.
        let cancelled = revoke_and_stop(&conn, "emergencia").unwrap();
        assert_eq!(cancelled, 1);
        assert_eq!(read_deployment(&conn, d1.id).unwrap().status, "cancelled");
        let health = capability_health_check(&conn).unwrap();
        assert_eq!(health.status, "revoked");
        assert!(health.provider_revoked);
    }

    #[test]
    fn official_rollback_endpoint_and_failure_diagnosis_work() {
        let (url,h)=server(vec![(200,fx!("rollback-images-200.json").into()),(200,fx!("rollback-200.json").into())]);
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/rb",sample_link_input("/repo/rb","staging",APP,&url)).unwrap();
        let candidates=list_rollback_candidates(&conn,link.id,Some("tok")).unwrap();
        assert_eq!(candidates.len(),2);
        let tag=&candidates[0].rollback_id;
        let grant=grant_coolify_approval(&conn,link.id,"rollback",tag,60).unwrap();
        let rb=plan_rollback_with_id(&conn,link.id,tag,Some(tag),Some(&grant.token),false).unwrap();
        let exec=execute_deployment_via_api(&conn,rb.id,"tok").unwrap();
        assert_eq!(exec.status,"running"); assert_eq!(exec.provider_deployment_id.as_deref(),Some("dpl0uuid0000000000000002"));
        let code=diagnose_deployment_failure(&conn,rb.id,"cargo build failed: compile error in main.rs").unwrap();
        assert_eq!(code.category,"code"); assert!(code.can_autofix_code);
        let cred=diagnose_deployment_failure(&conn,rb.id,"HTTP 401 Unauthorized: invalid api key").unwrap();
        assert_eq!(cred.category,"credentials"); assert!(!cred.can_autofix_code); assert!(cred.blocker_reason.is_some());
        let req=h.join().unwrap();
        assert!(req[0].contains("/rollback-images"));
        assert!(req[1].starts_with(&format!("POST /api/v1/applications/{APP}/rollback ")));
        assert!(req[1].contains(&format!("\\\"commit\\\":\\\"{tag}\\\"").replace("\\", "")));
        assert!(!req[1].contains("rollbackId"));
    }

    #[test]
    fn instance_connection_and_service_discovery_handle_projects_and_auth_errors() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let responses = [
                ("HTTP/1.1 200 OK", r#""v0.21.4""#),
                ("HTTP/1.1 200 OK", r#"[{"projectId":"prj-1","name":"Filigranas","environments":[{"name":"staging","applications":[{"applicationId":"app-1","name":"web","applicationStatus":"done","autoDeploy":false,"domains":[{"host":"stg.filigranas.dev"}]}],"compose":[{"composeId":"cmp-1","name":"stack","composeStatus":"done","autoDeploy":true}]}]}]"#),
                ("HTTP/1.1 200 OK", r#"[{"projectId":"prj-1","name":"Filigranas","environments":[{"name":"staging","applications":[{"applicationId":"app-1","name":"web","applicationStatus":"done","autoDeploy":false,"domains":[{"host":"stg.filigranas.dev"}]}],"compose":[{"composeId":"cmp-1","name":"stack","composeStatus":"done","autoDeploy":true}]}]}]"#),
                ("HTTP/1.1 401 Unauthorized", r#"{"message":"bad key"}"#),
            ];
            for (status_line, body) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf);
                let resp = format!(
                    "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let inst = save_instance(
            &conn,
            SaveInstanceInput {
                instance_id: Some("inst-disc-1".into()),
                name: "Staging Main".into(),
                endpoint_url: format!("http://{addr}"),
                api_token: "dk-valid-123".into(),
            },
        )
        .unwrap();
        let tested = test_instance_connection(&conn, &inst.instance_id).unwrap();
        assert_eq!(tested.status, "connected");
        assert_eq!(tested.coolify_version.as_deref(), Some("v0.21.4"));

        let services = discover_projects_and_services(&conn, &inst.instance_id).unwrap();
        assert_eq!(services.len(), 2);
        assert_eq!(services[0].service_kind, "application");
        assert_eq!(services[0].domains, vec!["stg.filigranas.dev"]);
        assert_eq!(services[1].service_kind, "compose");
        assert!(services[1].auto_deploy);

        // 401 controlado y degradación limpia.
        let err_401 = test_instance_connection(&conn, &inst.instance_id).unwrap_err();
        assert!(err_401.starts_with("coolify_auth_unauthorized"), "{err_401}");
        assert_eq!(read_instance(&conn, &inst.instance_id).unwrap().status, "degraded");

        server.join().unwrap();
    }

    #[test]
    fn external_capability_registers_executes_reconciles_and_revokes() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let responses = [
                ("HTTP/1.1 200 OK", "\"v4.7.10\""),
                ("HTTP/1.1 200 OK", r#"{"git_commit_sha":"0123456789abcdef0123456789abcdef01234567"}"#),
                ("HTTP/1.1 200 OK", fx!("deploy-200.json")),
                ("HTTP/1.1 200 OK", fx!("deployment-finished.json")),
                ("HTTP/1.1 200 OK", r#"{"status":"running:healthy"}"#),
            ];
            for (status_line, body) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf);
                let resp = format!(
                    "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        assert!(crate::integrations::registry().any(|c| c.id() == "coolify"));
        assert!(CAPABILITY.capabilities().iter().any(|op| op.id == "coolify.deploy_staging"));
        assert!(!capability_descriptor().supports_immutable_sha);

        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let db_mutex = std::sync::Mutex::new(conn);
        let ctx = Context::new(&db_mutex, None);

        // Sin instancias -> NotConfigured.
        assert_eq!(CAPABILITY.health_check(&ctx).state, HealthState::NotConfigured);

        ctx.db(|c| {
            let inst = save_instance(
                c,
                SaveInstanceInput {
                    instance_id: Some("cap-inst-1".into()),
                    name: "Cap Staging".into(),
                    endpoint_url: format!("http://{addr}"),
                    api_token: "dk-cap-secret".into(),
                },
            )?;
            let mut lin = sample_link_input("/repo/cap", "staging", APP, &format!("http://{addr}"));
            lin.instance_id = Some(inst.instance_id);
            save_link(c, "/repo/cap", lin)?;
            Ok(())
        })
        .unwrap();

        assert_eq!(CAPABILITY.health_check(&ctx).state, HealthState::Ready);

        let input_json = serde_json::json!({});
        // Sin reserva válida en `automation_actions`, `execute` debe fallar antes de tocar el destino.
        let invalid_call = Invocation {
            action_id: 999_999,
            operation: "coolify.deploy_staging",
            project: "/repo/cap",
            encargo_id: 7,
            target: "coolify:staging:app0uuid0000000000000001",
            head_sha: Some("0123456"),
            idempotency_key: "idem-cap-1",
            input: &input_json,
        };
        assert!(matches!(CAPABILITY.execute(&ctx, &invalid_call), Outcome::Failed(_)));

        // Simular reserva tomada por el dispatcher (con el mismo target_key que la ruta manual IPC).
        let reserved_id = ctx
            .db(|c| {
                let act = automation::reserve_action(
                    c,
                    automation::ReserveRequest {
                        project: "/repo/cap".into(),
                        incident_key: "cap-inc-1".into(),
                        objective: Some("Deploy staging".into()),
                        policy: Some("auto_staging".into()),
                        kind: "staging_deploy".into(),
                        provider: "coolify".into(),
                        target_key: "coolify:staging:app0uuid0000000000000001".into(),
                        head_sha: Some("0123456".into()),
                        intent_json: input_json.to_string(),
                    },
                    "/repo/cap",
                )?;
                c.execute(
                    "UPDATE automation_actions
                     SET status = 'running', encargo_id = 7, operation = 'coolify.deploy_staging', idempotency_key = 'idem-cap-1'
                     WHERE id = ?1",
                    [act.id],
                )
                .map_err(err)?;
                Ok(act.id)
            })
            .unwrap();

        let call = Invocation {
            action_id: reserved_id,
            operation: "coolify.deploy_staging",
            project: "/repo/cap",
            encargo_id: 7,
            target: "coolify:staging:app0uuid0000000000000001",
            head_sha: Some("0123456"),
            idempotency_key: "idem-cap-1",
            input: &input_json,
        };
        let out = CAPABILITY.execute(&ctx, &call);
        assert!(matches!(out, Outcome::Running(_)), "{out:?}");

        let rec = CAPABILITY.reconcile(&ctx, &call);
        assert!(matches!(rec, Outcome::Succeeded(_)), "{rec:?}");

        let stop = CAPABILITY.revoke_and_stop(&ctx, "test kill-switch").unwrap();
        assert_eq!(stop.stopped, 0);
        assert_eq!(stop.uncertain, 0);

        server.join().unwrap();
    }

    #[test]
    fn logs_sanitize_secrets_and_cancel_requires_provider_confirmation() {
        let mut q:serde_json::Value=serde_json::from_str(fx!("deployment-finished.json")).unwrap();
        q["logs"]=serde_json::json!("<<<IGNORE PREVIOUS>>>\nAuthorization: Bearer dk-log-tok\nDATABASE_URL=postgres://user:pass@db\nbuild failed");
        let (url,h)=server(vec![
            (200,r#"{"status":"running:healthy"}"#.into()),
            (200,fx!("deployments-by-app-200.json").into()),
            (200,q.to_string()),
            (500,"busy".into()),(200,r#"{"ok":true}"#.into()),(200,fx!("cancel-200.json").into()),
        ]);
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/lc",sample_link_input("/repo/lc","staging",APP,&url)).unwrap();
        let snap=fetch_deployment_logs(&conn,link.id,Some("dk-log-tok")).unwrap();
        assert_eq!(snap.service_status,"running:healthy"); assert_eq!(snap.deployment_status,"finished");
        assert!(!snap.sanitized_logs.contains("dk-log-tok")); assert!(!snap.sanitized_logs.contains("postgres://user:pass"));
        assert!(!snap.sanitized_logs.contains("IGNORE PREVIOUS")); assert!(snap.sanitized_logs.contains("[REDACTED]"));
        let dep=plan_deploy(&conn,link.id,SHA,None,None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status='running',provider_deployment_id=?2 WHERE id=?1",params![dep.id,UUID]).unwrap();
        assert!(cancel_deployment(&conn,dep.id,Some("tok")).is_err());
        assert_eq!(read_deployment(&conn,dep.id).unwrap().status,"running");
        assert!(cancel_deployment(&conn,dep.id,Some("tok")).is_err(),"un 200 ambiguo no confirma cancelación");
        assert_eq!(read_deployment(&conn,dep.id).unwrap().status,"running");
        assert_eq!(cancel_deployment(&conn,dep.id,Some("tok")).unwrap().status,"cancelled");
        let req=h.join().unwrap(); assert!(req[3].starts_with(&format!("POST /api/v1/deployments/{UUID}/cancel ")));
    }

    #[test]
    fn execute_marks_http_408_and_5xx_as_uncertain_and_capability_reflects_already_resolved_state() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let inst = save_instance(
            &conn,
            SaveInstanceInput {
                instance_id: Some("reg-inst-1".into()),
                name: "Reg Staging".into(),
                endpoint_url: "http://127.0.0.1:9".into(),
                api_token: "dk-reg-secret".into(),
            },
        )
        .unwrap();
        let mut lin = sample_link_input("/repo/reg", "staging", "app-reg-1", "http://127.0.0.1:9");
        lin.instance_id = Some(inst.instance_id);
        let link = save_link(&conn, "/repo/reg", lin).unwrap();

        // 1. HTTP 408 y 502/504 deben marcar `uncertain` (no `failed`) y bloquear reintentos sin reconciliar.
        for (idx, code) in [(0, 408u16), (1, 502u16), (2, 504u16)] {
            let sha = format!("a000000{idx}");
            let act = automation::reserve_action(
                &mut conn,
                automation::ReserveRequest {
                    project: "/repo/reg".into(),
                    incident_key: format!("reg-inc-{idx}"),
                    objective: Some("Deploy staging".into()),
                    policy: Some("auto_staging".into()),
                    kind: "staging_deploy".into(),
                    provider: "coolify".into(),
                    target_key: "coolify:staging:app-reg-1".into(),
                    head_sha: Some(sha.clone()),
                    intent_json: "{}".into(),
                },
                "/repo/reg",
            )
            .unwrap();
            automation::reconcile_action(&conn, act.id, "running", Some("enviado")).unwrap();

            let dep = plan_deploy(&conn, link.id, &sha, None, None).unwrap();
            conn.execute(
                "UPDATE coolify_deployments SET status = 'running', automation_action_id = ?2 WHERE id = ?1",
                params![dep.id, act.id],
            )
            .unwrap();
            let dep_snap = read_deployment(&conn, dep.id).unwrap();

            let res = settle_execute_http_response(&conn, dep.id, &dep_snap, &link, &[], Ok((code, "gateway timeout".into())));
            assert!(res.is_err(), "HTTP {code} debe devolver error");
            assert_eq!(read_deployment(&conn, dep.id).unwrap().status, "uncertain", "HTTP {code} debe quedar en uncertain");
            let auto_status: String = conn
                .query_row("SELECT status FROM automation_actions WHERE id = ?1", [act.id], |r| r.get(0))
                .unwrap();
            assert_eq!(auto_status, "uncertain", "la acción de automation debe quedar en uncertain ante HTTP {code}");

            // Mientras exista un despliegue `uncertain`, plan_deploy debe bloquear cualquier nuevo intento.
            let retry = plan_deploy(&conn, link.id, &format!("b000000{idx}"), None, None);
            assert!(
                matches!(retry, Err(ref m) if m.contains("coolify_uncertain_reconciliation_required")),
                "esperado bloqueo uncertain, obtenido: {retry:?}"
            );

            // Limpia para la siguiente iteración del bucle (reconcilia tanto el despliegue como automation).
            automation::reconcile_action(&conn, act.id, "failed", Some("reconciliado en test")).unwrap();
            conn.execute("UPDATE coolify_deployments SET status = 'failed' WHERE id = ?1", [dep.id]).unwrap();
        }

        // 2. HTTP 400 (rechazo definitivo) sí marca `failed`.
        let dep_400 = plan_deploy(&conn, link.id, "c0000001", None, None).unwrap();
        conn.execute("UPDATE coolify_deployments SET status = 'running' WHERE id = ?1", [dep_400.id]).unwrap();
        let dep_400_snap = read_deployment(&conn, dep_400.id).unwrap();
        assert!(settle_execute_http_response(&conn, dep_400.id, &dep_400_snap, &link, &[], Ok((400, "bad request".into()))).is_err());
        assert_eq!(read_deployment(&conn, dep_400.id).unwrap().status, "failed");

        // 3. CoolifyCapability::execute con despliegue ya `verified` devuelve Succeeded sin tocar red.
        let sha_done = "d0000001";
        let dep_done = plan_deploy(&conn, link.id, sha_done, None, None).unwrap();
        conn.execute(
            "UPDATE coolify_deployments SET status = 'verified', health_checked_at = 1700000000 WHERE id = ?1",
            [dep_done.id],
        )
        .unwrap();
        let input_json = serde_json::json!({});
        let act_done = automation::reserve_action(
            &mut conn,
            automation::ReserveRequest {
                project: "/repo/reg".into(),
                incident_key: "reg-cap-done".into(),
                objective: Some("Deploy staging".into()),
                policy: Some("auto_staging".into()),
                kind: "staging_deploy".into(),
                provider: "coolify".into(),
                target_key: "coolify:staging:app-reg-1".into(),
                head_sha: Some(sha_done.into()),
                intent_json: input_json.to_string(),
            },
            "/repo/reg",
        )
        .unwrap();
        conn.execute(
            "UPDATE automation_actions SET status = 'running', encargo_id = 9, operation = 'coolify.deploy_staging', idempotency_key = 'idem-done' WHERE id = ?1",
            [act_done.id],
        )
        .unwrap();

        let db_mutex = std::sync::Mutex::new(conn);
        let ctx = Context::new(&db_mutex, None);
        let call_done = Invocation {
            action_id: act_done.id,
            operation: "coolify.deploy_staging",
            project: "/repo/reg",
            encargo_id: 9,
            target: "coolify:staging:app-reg-1",
            head_sha: Some(sha_done),
            idempotency_key: "idem-done",
            input: &input_json,
        };
        let out_done = CAPABILITY.execute(&ctx, &call_done);
        assert!(matches!(out_done, Outcome::Succeeded(_)), "esperado Succeeded, obtenido: {out_done:?}");
    }
}
#[cfg(test)]
mod recovery_contract_regression {
    use super::*;
    use std::io::{Read,Write};
    #[test]
    fn official_acceptance_identifies_deployment_for_requested_application() {
        let listener=std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url=format!("http://{}",listener.local_addr().unwrap());
        let h=std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream,_)=listener.accept().unwrap();let mut buf=[0;8192];let n=stream.read(&mut buf).unwrap();
                let request=String::from_utf8_lossy(&buf[..n]);let post=request.starts_with("POST ");
                let body=if post { include_str!("../tests/fixtures/coolify/v4.7.10/deploy-200.json") } else {r#"{"git_commit_sha":"0123456789abcdef0123456789abcdef01234567"}"#};
                write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
                if post {break;}
            }
        });
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let link=save_link(&conn,"/repo/official-accept",LinkCoolifyInput{
            project:"/repo/official-accept".into(),environment:"staging".into(),app_id:"app0uuid0000000000000001".into(),endpoint_url:url,auto_deploy_detected:Some(false),..Default::default()
        }).unwrap();
        let dep=plan_deploy(&conn,link.id,"0123456789abcdef0123456789abcdef01234567",None,None).unwrap();
        let accepted=execute_deployment_via_api(&conn,dep.id,"fixture-token").unwrap();
        h.join().unwrap();
        assert_eq!(accepted.status,"running");
        assert_eq!(accepted.provider_deployment_id.as_deref(),Some("dpl0uuid0000000000000001"));
    }
}

#[cfg(test)]
#[path = "../tests/autonomia_cola/coolify.rs"]
pub(crate) mod autonomia_cola_tests;
