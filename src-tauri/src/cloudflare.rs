//! Integración Cloudflare: escritor único DNS, plan revisado A/AAAA/CNAME y reconciliación (CF-01..04).
use std::io::Write;
use std::process::Stdio;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};

const ALLOWED_DNS_TYPES: [&str; 3] = ["A", "AAAA", "CNAME"];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cloudflare_zones (
           zone_id     TEXT PRIMARY KEY,
           project     TEXT NOT NULL,
           zone_name   TEXT NOT NULL,
           dns_writer  TEXT NOT NULL CHECK(dns_writer IN ('cloudflare_direct','dokploy_delegated')),
           tls_mode    TEXT NOT NULL DEFAULT 'full_strict' CHECK(tls_mode IN ('full_strict','full')),
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE TABLE IF NOT EXISTS cloudflare_dns_plans (
           id                 INTEGER PRIMARY KEY,
           zone_id            TEXT NOT NULL REFERENCES cloudflare_zones(zone_id) ON DELETE CASCADE,
           record_type        TEXT NOT NULL CHECK(record_type IN ('A','AAAA','CNAME')),
           record_name        TEXT NOT NULL,
           before_value       TEXT,
           after_value        TEXT NOT NULL,
           provider_record_id TEXT,
           status             TEXT NOT NULL DEFAULT 'planned'
                              CHECK(status IN ('planned','approved','applied','uncertain','reconciled','cancelled')),
           created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
           updated_at         INTEGER NOT NULL DEFAULT (unixepoch())
         );",
    )?;
    crate::db::add_columns(
        conn,
        "cloudflare_zones",
        &[("verified_tls_mode", "TEXT NOT NULL DEFAULT 'unknown'")],
    )?;
    crate::db::add_columns(conn, "cloudflare_dns_plans", &[("provider_record_id", "TEXT")])
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudflareZone {
    pub zone_id: String,
    pub project: String,
    pub zone_name: String,
    pub dns_writer: String,
    pub tls_mode: String,
    /// Estado TLS comprobado realmente contra la API (`unknown` hasta consultar el proveedor).
    pub verified_tls_mode: String,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DnsPlan {
    pub id: i64,
    pub zone_id: String,
    pub record_type: String,
    pub record_name: String,
    pub before_value: Option<String>,
    pub after_value: String,
    pub provider_record_id: Option<String>,
    pub status: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LinkZoneInput {
    pub zone_id: String,
    pub project: String,
    pub zone_name: String,
    pub dns_writer: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreateDnsPlanInput {
    pub zone_id: String,
    pub record_type: String,
    pub record_name: String,
    pub before_value: Option<String>,
    pub after_value: String,
}

fn read_zone(conn: &Connection, zone_id: &str) -> CmdResult<CloudflareZone> {
    conn.query_row(
        "SELECT zone_id, project, zone_name, dns_writer, tls_mode, coalesce(verified_tls_mode, 'unknown'), created_at
         FROM cloudflare_zones WHERE zone_id = ?1",
        [zone_id],
        |r| {
            Ok(CloudflareZone {
                zone_id: r.get(0)?,
                project: r.get(1)?,
                zone_name: r.get(2)?,
                dns_writer: r.get(3)?,
                tls_mode: r.get(4)?,
                verified_tls_mode: r.get(5)?,
                created_at: r.get(6)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "zona Cloudflare no encontrada".into())
}

fn read_plan(conn: &Connection, id: i64) -> CmdResult<DnsPlan> {
    conn.query_row(
        "SELECT id, zone_id, record_type, record_name, before_value, after_value, provider_record_id, status, created_at, updated_at
         FROM cloudflare_dns_plans WHERE id = ?1",
        [id],
        |r| {
            Ok(DnsPlan {
                id: r.get(0)?,
                zone_id: r.get(1)?,
                record_type: r.get(2)?,
                record_name: r.get(3)?,
                before_value: r.get(4)?,
                after_value: r.get(5)?,
                provider_record_id: r.get(6)?,
                status: r.get(7)?,
                created_at: r.get(8)?,
                updated_at: r.get(9)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "plan DNS no encontrado".into())
}

pub fn save_zone(conn: &Connection, resolved_project: &str, input: LinkZoneInput) -> CmdResult<CloudflareZone> {
    let zid = input.zone_id.trim();
    let zname = input.zone_name.trim();
    if zid.is_empty() || zname.is_empty() {
        return Err("zoneId y zoneName son obligatorios".into());
    }
    if !matches!(input.dns_writer.as_str(), "cloudflare_direct" | "dokploy_delegated") {
        return Err("dnsWriter no válido (usa cloudflare_direct o dokploy_delegated)".into());
    }
    conn.execute(
        "INSERT INTO cloudflare_zones(zone_id, project, zone_name, dns_writer, tls_mode)
         VALUES(?1, ?2, ?3, ?4, 'full_strict')
         ON CONFLICT(zone_id) DO UPDATE
           SET project = excluded.project, zone_name = excluded.zone_name, dns_writer = excluded.dns_writer",
        params![zid, resolved_project, zname, input.dns_writer],
    )
    .map_err(err)?;
    read_zone(conn, zid)
}

/// Crea un plan DNS legible antes/después solo para A/AAAA/CNAME, excluyendo wildcards y registros críticos (CF-02).
pub fn create_dns_plan(conn: &Connection, input: CreateDnsPlanInput) -> CmdResult<DnsPlan> {
    let zone = read_zone(conn, input.zone_id.trim())?;
    if zone.dns_writer != "cloudflare_direct" {
        return Err("cloudflare_writer_delegated: el escritor DNS único de esta zona es Dokploy; no escribir directamente".into());
    }
    let rtype = input.record_type.trim().to_ascii_uppercase();
    if !ALLOWED_DNS_TYPES.contains(&rtype.as_str()) {
        return Err(format!("cloudflare_record_forbidden: tipo {rtype} excluido de automatización (solo A/AAAA/CNAME)"));
    }
    let rname = input.record_name.trim();
    if rname.is_empty() || rname.contains('*') || rname.starts_with("_dmarc") || rname.contains("_domainkey") {
        return Err("cloudflare_wildcard_or_protected_name_forbidden: nombres wildcard o de correo/DKIM/DMARC bloqueados".into());
    }
    let after = input.after_value.trim();
    if after.is_empty() {
        return Err("afterValue obligatorio en plan DNS".into());
    }
    conn.execute(
        "INSERT INTO cloudflare_dns_plans(zone_id, record_type, record_name, before_value, after_value, status)
         VALUES(?1, ?2, ?3, ?4, ?5, 'planned')",
        params![zone.zone_id, rtype, rname, input.before_value, after],
    )
    .map_err(err)?;
    read_plan(conn, conn.last_insert_rowid())
}

/// Transiciones manuales del operador sobre un plan DNS (CF-02).
/// NUNCA permite marcar `applied`, `reconciled` ni `uncertain` sin pasar por la API real del proveedor.
pub fn transition_dns_plan(conn: &Connection, plan_id: i64, next_status: &str) -> CmdResult<DnsPlan> {
    if matches!(next_status, "applied" | "reconciled" | "uncertain") {
        return Err(
            "cloudflare_provider_confirmation_required: solo el adaptador API confirmado puede marcar applied/reconciled/uncertain"
                .into(),
        );
    }
    let cur = read_plan(conn, plan_id)?;
    let allowed = matches!(
        (cur.status.as_str(), next_status),
        ("planned", "approved" | "cancelled") | ("approved", "cancelled")
    );
    if !allowed {
        return Err(format!("cloudflare_plan_transition_denied: {} -> {next_status}", cur.status));
    }
    conn.execute(
        "UPDATE cloudflare_dns_plans SET status = ?2, updated_at = unixepoch() WHERE id = ?1",
        params![plan_id, next_status],
    )
    .map_err(err)?;
    read_plan(conn, plan_id)
}

/// Transición interna reservada exclusivamente al adaptador API real tras confirmación o fallo de red.
fn set_plan_status_provider_confirmed(conn: &Connection, plan_id: i64, next_status: &str) -> CmdResult<DnsPlan> {
    let cur = read_plan(conn, plan_id)?;
    let allowed = matches!(
        (cur.status.as_str(), next_status),
        ("approved", "applied" | "uncertain") | ("uncertain", "reconciled" | "applied")
    );
    if !allowed {
        return Err(format!("cloudflare_plan_transition_denied: {} -> {next_status}", cur.status));
    }
    conn.execute(
        "UPDATE cloudflare_dns_plans SET status = ?2, updated_at = unixepoch() WHERE id = ?1",
        params![plan_id, next_status],
    )
    .map_err(err)?;
    read_plan(conn, plan_id)
}

/// Valida la URL base de Cloudflare para impedir SSRF, lectura local `file://`,
/// inyección de flags en `curl` y exfiltración del `api_token` (H0 / HALL-055).
/// En producción únicamente permite `https://api.cloudflare.com` (y subrutas `/client/v4`).
/// En tests unitarios permite loopback local (`http://127.0.0.1:<puerto>` o `http://[::1]:<puerto>`).
pub(crate) fn validate_cloudflare_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.bytes().any(|b| b <= 0x20 || b == 0x7f)
        || trimmed.contains(['?', '#', '@'])
        || trimmed.contains("..")
    {
        return Err("cloudflare_invalid_base_url: URL base prohibida o malformada".into());
    }
    let is_official = trimmed == "https://api.cloudflare.com/client/v4"
        || trimmed == "https://api.cloudflare.com"
        || trimmed.starts_with("https://api.cloudflare.com/client/v4/");
    #[cfg(test)]
    let is_test_loopback = trimmed.starts_with("http://127.0.0.1:")
        || trimmed.starts_with("http://[::1]:");
    #[cfg(not(test))]
    let is_test_loopback = false;
    if !is_official && !is_test_loopback {
        return Err("cloudflare_untrusted_base_url: solo se permite https://api.cloudflare.com/client/v4".into());
    }
    Ok(trimmed.to_string())
}

fn validate_cf_segment(name: &str, value: &str) -> Result<String, String> {
    let v = value.trim();
    if v.is_empty()
        || v.len() > 128
        || v.contains("..")
        || !v.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err(format!("cloudflare_invalid_{name}: identificador con caracteres no permitidos"));
    }
    Ok(v.to_string())
}

fn encode_cf_query(value: &str) -> String {
    percent_encoding::utf8_percent_encode(value.trim(), percent_encoding::NON_ALPHANUMERIC).to_string()
}

fn cf_curl_escape(value: &str) -> Result<String, String> {
    if value.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
        return Err("cloudflare_invalid_header_value: caracteres de control prohibidos".into());
    }
    Ok(value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn cf_curl_request(
    method: &str,
    url: &str,
    api_token: &str,
    body_json: Option<&str>,
) -> Result<(u16, String), String> {
    if url.starts_with('-') || url.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return Err("cloudflare_invalid_url: URL de petición rechazada".into());
    }
    let is_https = url.starts_with("https://api.cloudflare.com/");
    #[cfg(test)]
    let is_test_http = url.starts_with("http://127.0.0.1:") || url.starts_with("http://[::1]:");
    #[cfg(not(test))]
    let is_test_http = false;
    if !is_https && !is_test_http {
        return Err("cloudflare_untrusted_request_url: destino fuera de api.cloudflare.com".into());
    }
    let proto_arg = if is_https { "=https" } else { "=http,https" };
    let escaped_tok = cf_curl_escape(api_token)?;
    let escaped_body = match body_json {
        Some(b) => Some(cf_curl_escape(b)?),
        None => None,
    };
    let mut child = crate::system_curl::command()
        .args([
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
            method,
            "-K",
            "-",
            "-w",
            "\n%{http_code}",
            "--url",
            url,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cloudflare_transport_error: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let mut cfg = format!(
            "header = \"Authorization: Bearer {escaped_tok}\"\nheader = \"Content-Type: application/json\"\n",
        );
        if let Some(body) = escaped_body {
            cfg.push_str(&format!("data-raw = \"{body}\"\n"));
        }
        stdin
            .write_all(cfg.as_bytes())
            .map_err(|e| format!("cloudflare_transport_error: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("cloudflare_transport_error: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("cloudflare_transport_error: {stderr}"));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (body, code_str) = raw
        .rsplit_once('\n')
        .ok_or_else(|| "cloudflare_transport_error: respuesta HTTP incompleta".to_string())?;
    let code: u16 = code_str
        .trim()
        .parse()
        .map_err(|_| "cloudflare_transport_error: código HTTP inválido".to_string())?;
    Ok((code, body.to_string()))
}

/// Aplica un plan DNS aprobado contra la API v4 real de Cloudflare (CF-02..04).
/// Ninguna operación DNS se marca como `applied` sin HTTP 2xx + `"success": true` del proveedor.
/// Ante error de red/timeout marca `uncertain` para reconciliación explícita.
#[cfg(test)]
pub fn apply_dns_plan_via_api(
    conn: &Connection,
    plan_id: i64,
    api_token: &str,
    api_base_url: &str,
) -> CmdResult<DnsPlan> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("cloudflare_api_token_required".into());
    }
    let plan = read_plan(conn, plan_id)?;
    if plan.status != "approved" {
        return Err(format!(
            "cloudflare_plan_requires_approval: estado actual '{}'",
            plan.status
        ));
    }
    let zone = read_zone(conn, &plan.zone_id)?;
    if zone.dns_writer != "cloudflare_direct" {
        return Err("cloudflare_writer_delegated: escritor DNS delegado".into());
    }
    let base = api_base_url.trim_end_matches('/');
    // 1. Inspeccionar estado actual en el proveedor para diferenciar CREATE (POST) vs UPDATE (PUT),
    // detectar conflictos y resolver ambigüedades cuando existen múltiples registros con mismo tipo+nombre.
    let lookup_url = format!(
        "{base}/zones/{}/dns_records?type={}&name={}",
        zone.zone_id, plan.record_type, plan.record_name
    );
    let (lcode, lbody) = cf_curl_request("GET", &lookup_url, token, None)?;
    let ljson: serde_json::Value = serde_json::from_str(&lbody).unwrap_or_default();
    if !(200..300).contains(&lcode) || ljson.get("success").and_then(|v| v.as_bool()) != Some(true) {
        return Err(format!("cloudflare_lookup_failed (HTTP {lcode}): {}", lbody.trim()));
    }
    let matches: Vec<&serde_json::Value> = ljson
        .get("result")
        .and_then(|r| r.as_array())
        .map(|arr| arr.iter().collect())
        .unwrap_or_default();

    let (method, url) = match (matches.len(), plan.before_value.as_deref()) {
        (0, None) => ("POST", format!("{base}/zones/{}/dns_records", zone.zone_id)),
        (0, Some(expected_before)) => {
            return Err(format!(
                "cloudflare_dns_conflict: el plan esperaba beforeValue '{expected_before}' pero el registro no existe"
            ));
        }
        (1, Some(expected_before)) => {
            let rec = matches[0];
            let cur_content = rec.get("content").and_then(|v| v.as_str()).unwrap_or("");
            if cur_content != expected_before {
                return Err(format!(
                    "cloudflare_dns_conflict: esperado beforeValue '{expected_before}', encontrado '{cur_content}'"
                ));
            }
            let rec_id = rec
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "cloudflare_missing_record_id".to_string())?;
            ("PUT", format!("{base}/zones/{}/dns_records/{rec_id}", zone.zone_id))
        }
        (n @ 2.., Some(expected_before)) => {
            // Resolver ambigüedad exigiendo coincidencia única exacta con `beforeValue`.
            let exact: Vec<&&serde_json::Value> = matches
                .iter()
                .filter(|rec| rec.get("content").and_then(|v| v.as_str()) == Some(expected_before))
                .collect();
            if exact.is_empty() {
                return Err(format!(
                    "cloudflare_dns_conflict: existen {n} registros pero ninguno coincide con beforeValue '{expected_before}'"
                ));
            }
            if exact.len() > 1 {
                return Err(format!(
                    "cloudflare_dns_ambiguous: {n} registros coinciden con el nombre/tipo y {} comparten beforeValue",
                    exact.len()
                ));
            }
            let rec_id = exact[0]
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "cloudflare_missing_record_id".to_string())?;
            ("PUT", format!("{base}/zones/{}/dns_records/{rec_id}", zone.zone_id))
        }
        (n, None) => {
            let cur_content = matches[0].get("content").and_then(|v| v.as_str()).unwrap_or("");
            return Err(format!(
                "cloudflare_dns_conflict: ya existen {n} registro(s) (p. ej. '{cur_content}') y el plan no declaró beforeValue"
            ));
        }
    };

    let payload = serde_json::json!({
        "type": plan.record_type,
        "name": plan.record_name,
        "content": plan.after_value,
        "ttl": 1,
    })
    .to_string();

    match cf_curl_request(method, &url, token, Some(&payload)) {
        Ok((code, body)) => {
            let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let confirmed = (200..300).contains(&code)
                && parsed.get("success").and_then(|v| v.as_bool()) == Some(true);
            if confirmed {
                if let Some(rec_id) = parsed
                    .get("result")
                    .and_then(|r| r.get("id"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                {
                    let _ = conn.execute(
                        "UPDATE cloudflare_dns_plans SET provider_record_id = ?2 WHERE id = ?1",
                        params![plan_id, rec_id],
                    );
                }
                return set_plan_status_provider_confirmed(conn, plan_id, "applied");
            }
            Err(format!(
                "cloudflare_provider_rejected (HTTP {code}): {}",
                body.trim()
            ))
        }
        Err(e) => {
            let _ = set_plan_status_provider_confirmed(conn, plan_id, "uncertain");
            Err(e)
        }
    }
}

/// Comprueba si un registro devuelto por Cloudflare acredita exactamente el plan `plan`:
/// si el plan ya fijó `provider_record_id`, SOLO ese registro exacto sirve; otro registro con
/// el mismo contenido pero distinto ID NO acredita la operación.
pub fn record_matches_reconcile_target(rec: &serde_json::Value, plan: &DnsPlan) -> bool {
    let content_ok = rec.get("content").and_then(|v| v.as_str()) == Some(plan.after_value.as_str());
    if !content_ok {
        return false;
    }
    if let Some(expected_id) = plan.provider_record_id.as_deref().filter(|s| !s.is_empty()) {
        rec.get("id").and_then(|v| v.as_str()) == Some(expected_id)
    } else {
        true
    }
}

/// Reconcilia un plan `uncertain` consultando los registros reales en Cloudflare (CF-04).
#[cfg(test)]
pub fn reconcile_dns_plan_via_api(
    conn: &Connection,
    plan_id: i64,
    api_token: &str,
    api_base_url: &str,
) -> CmdResult<DnsPlan> {
    let plan = read_plan(conn, plan_id)?;
    if plan.status != "uncertain" {
        return Err(format!(
            "cloudflare_reconcile_only_uncertain: estado actual '{}'",
            plan.status
        ));
    }
    let url = format!(
        "{}/zones/{}/dns_records?type={}&name={}",
        api_base_url.trim_end_matches('/'),
        plan.zone_id,
        plan.record_type,
        plan.record_name
    );
    let (code, body) = cf_curl_request("GET", &url, api_token.trim(), None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    let found = (200..300).contains(&code)
        && parsed.get("success").and_then(|v| v.as_bool()) == Some(true)
        && parsed
            .get("result")
            .and_then(|r| r.as_array())
            .is_some_and(|arr| arr.iter().any(|rec| record_matches_reconcile_target(rec, &plan)));
    if !found {
        return Err("cloudflare_reconcile_record_not_confirmed".into());
    }
    set_plan_status_provider_confirmed(conn, plan_id, "reconciled")
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredZone {
    pub zone_id: String,
    pub name: String,
    pub status: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ZoneTlsStatus {
    pub zone_id: String,
    pub mode: String,
    pub strict_verified: bool,
}

/// Descubre zonas reales autorizadas para el token en la API v4 de Cloudflare (sin IDs ficticios).
pub fn discover_zones_via_api(api_token: &str, api_base_url: &str) -> CmdResult<Vec<DiscoveredZone>> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("cloudflare_api_token_required".into());
    }
    let base = validate_cloudflare_base_url(api_base_url)?;
    let url = format!("{base}/zones?per_page=50");
    let (code, body) = cf_curl_request("GET", &url, token, None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    if !(200..300).contains(&code) || parsed.get("success").and_then(|v| v.as_bool()) != Some(true) {
        return Err(format!("cloudflare_discover_failed (HTTP {code}): {}", body.trim()));
    }
    let mut out = Vec::new();
    if let Some(arr) = parsed.get("result").and_then(|r| r.as_array()) {
        for z in arr {
            let id = z.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let name = z.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
            let status = z.get("status").and_then(|v| v.as_str()).unwrap_or("unknown").trim();
            if !id.is_empty() && !name.is_empty() {
                out.push(DiscoveredZone {
                    zone_id: id.into(),
                    name: name.into(),
                    status: status.into(),
                });
            }
        }
    }
    Ok(out)
}

/// Verifica el modo TLS real de una zona en Cloudflare (`strict` equivale a `Full (strict)`, CF-05).
pub fn verify_zone_tls_via_api(api_token: &str, api_base_url: &str, zone_id: &str) -> CmdResult<ZoneTlsStatus> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("cloudflare_api_token_required".into());
    }
    let base = validate_cloudflare_base_url(api_base_url)?;
    let zid = validate_cf_segment("zone_id", zone_id)?;
    let url = format!("{base}/zones/{zid}/settings/ssl");
    let (code, body) = cf_curl_request("GET", &url, token, None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    if !(200..300).contains(&code) || parsed.get("success").and_then(|v| v.as_bool()) != Some(true) {
        return Err(format!("cloudflare_tls_check_failed (HTTP {code}): {}", body.trim()));
    }
    let mode = parsed
        .get("result")
        .and_then(|r| r.get("value"))
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    Ok(ZoneTlsStatus {
        zone_id: zone_id.trim().into(),
        strict_verified: mode == "strict",
        mode,
    })
}

#[tauri::command]
pub async fn cloudflare_zones_discover(
    api_token: String,
    api_base_url: Option<String>,
) -> CmdResult<Vec<DiscoveredZone>> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = api_base_url.unwrap_or_else(|| "https://api.cloudflare.com/client/v4".into());
        discover_zones_via_api(&api_token, &base)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn cloudflare_zone_verify_tls(
    api_token: String,
    zone_id: String,
    api_base_url: Option<String>,
) -> CmdResult<ZoneTlsStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = api_base_url.unwrap_or_else(|| "https://api.cloudflare.com/client/v4".into());
        verify_zone_tls_via_api(&api_token, &base, &zone_id)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn cloudflare_dns_plan_apply(
    app: AppHandle,
    plan_id: i64,
    api_token: String,
    api_base_url: Option<String>,
) -> CmdResult<DnsPlan> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = api_token.trim().to_string();
        if token.is_empty() {
            return Err("cloudflare_api_token_required".into());
        }
        let base = validate_cloudflare_base_url(
            api_base_url.as_deref().unwrap_or("https://api.cloudflare.com/client/v4"),
        )?;
        // 1. Validación + reclamación atómica CAS (approved -> uncertain) y liberación del lock ANTES del HTTP.
        let (plan, zone) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let plan = read_plan(&conn, plan_id)?;
            if plan.status != "approved" {
                return Err(format!("cloudflare_plan_requires_approval: estado actual '{}'", plan.status));
            }
            let zone = read_zone(&conn, &plan.zone_id)?;
            if zone.dns_writer != "cloudflare_direct" {
                return Err("cloudflare_writer_delegated: escritor DNS delegado".into());
            }
            let claimed = conn
                .execute(
                    "UPDATE cloudflare_dns_plans SET status = 'uncertain', updated_at = unixepoch()
                     WHERE id = ?1 AND status = 'approved'",
                    [plan_id],
                )
                .map_err(err)?;
            if claimed != 1 {
                return Err("cloudflare_concurrent_transition: el plan ya está siendo aplicado".into());
            }
            (plan, zone)
        };
        // 2. Lookup + resolución de conflictos/ambigüedades + POST/PUT SIN retener el lock SQLite.
        let zid = validate_cf_segment("zone_id", &zone.zone_id)?;
        let lookup_url = format!(
            "{base}/zones/{zid}/dns_records?type={}&name={}",
            encode_cf_query(&plan.record_type),
            encode_cf_query(&plan.record_name)
        );
        let lookup_res = cf_curl_request("GET", &lookup_url, &token, None);
        let write_decision: Result<(&'static str, String), String> = match lookup_res {
            Err(e) => Err(e),
            Ok((lcode, lbody)) => {
                let ljson: serde_json::Value = serde_json::from_str(&lbody).unwrap_or_default();
                if !(200..300).contains(&lcode) || ljson.get("success").and_then(|v| v.as_bool()) != Some(true) {
                    Err(format!("cloudflare_lookup_failed (HTTP {lcode}): {}", lbody.trim()))
                } else {
                    let matches: Vec<&serde_json::Value> = ljson
                        .get("result")
                        .and_then(|r| r.as_array())
                        .map(|arr| arr.iter().collect())
                        .unwrap_or_default();
                    match (matches.len(), plan.before_value.as_deref()) {
                        (0, None) => Ok(("POST", format!("{base}/zones/{}/dns_records", zone.zone_id))),
                        (0, Some(expected_before)) => Err(format!(
                            "cloudflare_dns_conflict: el plan esperaba beforeValue '{expected_before}' pero el registro no existe"
                        )),
                        (1, Some(expected_before)) => {
                            let cur = matches[0].get("content").and_then(|v| v.as_str()).unwrap_or("");
                            if cur != expected_before {
                                Err(format!("cloudflare_dns_conflict: esperado beforeValue '{expected_before}', encontrado '{cur}'"))
                            } else {
                                matches[0]
                                    .get("id")
                                    .and_then(|v| v.as_str())
                                    .filter(|s| !s.is_empty())
                                    .ok_or_else(|| "cloudflare_missing_record_id".to_string())
                                    .and_then(|id| {
                                        let safe_id = validate_cf_segment("record_id", id)?;
                                        Ok(("PUT", format!("{base}/zones/{zid}/dns_records/{safe_id}")))
                                    })
                            }
                        }
                        (n @ 2.., Some(expected_before)) => {
                            let exact: Vec<&&serde_json::Value> = matches
                                .iter()
                                .filter(|rec| rec.get("content").and_then(|v| v.as_str()) == Some(expected_before))
                                .collect();
                            if exact.is_empty() {
                                Err(format!("cloudflare_dns_conflict: existen {n} registros pero ninguno coincide con beforeValue '{expected_before}'"))
                            } else if exact.len() > 1 {
                                Err(format!("cloudflare_dns_ambiguous: {n} registros coinciden y {} comparten beforeValue", exact.len()))
                            } else {
                                exact[0]
                                    .get("id")
                                    .and_then(|v| v.as_str())
                                    .filter(|s| !s.is_empty())
                                    .ok_or_else(|| "cloudflare_missing_record_id".to_string())
                                    .and_then(|id| {
                                        let safe_id = validate_cf_segment("record_id", id)?;
                                        Ok(("PUT", format!("{base}/zones/{zid}/dns_records/{safe_id}")))
                                    })
                            }
                        }
                        (n, None) => {
                            let cur = matches[0].get("content").and_then(|v| v.as_str()).unwrap_or("");
                            Err(format!("cloudflare_dns_conflict: ya existen {n} registro(s) (p. ej. '{cur}') y el plan no declaró beforeValue"))
                        }
                    }
                }
            }
        };
        let (method, url) = match write_decision {
            Ok(pair) => pair,
            Err(e) => {
                // Antes de escribir nada en Cloudflare: restaurar `approved` para permitir revisión/reintento.
                let state = app.state::<AppState>();
                if let Ok(conn) = state.db.lock() {
                    let _ = conn.execute(
                        "UPDATE cloudflare_dns_plans SET status = 'approved', updated_at = unixepoch()
                         WHERE id = ?1 AND status = 'uncertain'",
                        [plan_id],
                    );
                }
                return Err(e);
            }
        };
        let payload = serde_json::json!({
            "type": plan.record_type,
            "name": plan.record_name,
            "content": plan.after_value,
            "ttl": 1,
        })
        .to_string();
        let write_res = cf_curl_request(method, &url, &token, Some(&payload));
        // 3. Re-adquirir lock SQLite y persistir resultado confirmado por el proveedor.
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        match write_res {
            Ok((code, body)) => {
                let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
                let confirmed = (200..300).contains(&code)
                    && parsed.get("success").and_then(|v| v.as_bool()) == Some(true);
                if confirmed {
                    if let Some(rec_id) = parsed
                        .get("result")
                        .and_then(|r| r.get("id"))
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                    {
                        let _ = conn.execute(
                            "UPDATE cloudflare_dns_plans SET provider_record_id = ?2 WHERE id = ?1",
                            params![plan_id, rec_id],
                        );
                    }
                    return set_plan_status_provider_confirmed(&conn, plan_id, "applied");
                }
                let _ = conn.execute(
                    "UPDATE cloudflare_dns_plans SET status = 'approved', updated_at = unixepoch()
                     WHERE id = ?1 AND status = 'uncertain'",
                    [plan_id],
                );
                Err(format!("cloudflare_provider_rejected (HTTP {code}): {}", body.trim()))
            }
            Err(e) => Err(e), // Permanece `uncertain` para reconciliación explícita.
        }
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn cloudflare_dns_plan_reconcile(
    app: AppHandle,
    plan_id: i64,
    api_token: String,
    api_base_url: Option<String>,
) -> CmdResult<DnsPlan> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = validate_cloudflare_base_url(
            api_base_url.as_deref().unwrap_or("https://api.cloudflare.com/client/v4"),
        )?;
        let plan = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let plan = read_plan(&conn, plan_id)?;
            if plan.status != "uncertain" {
                return Err(format!("cloudflare_reconcile_only_uncertain: estado actual '{}'", plan.status));
            }
            plan
        };
        let zid = validate_cf_segment("zone_id", &plan.zone_id)?;
        let url = format!(
            "{base}/zones/{zid}/dns_records?type={}&name={}",
            encode_cf_query(&plan.record_type),
            encode_cf_query(&plan.record_name)
        );
        let (code, body) = cf_curl_request("GET", &url, api_token.trim(), None)?;
        let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
        let found = (200..300).contains(&code)
            && parsed.get("success").and_then(|v| v.as_bool()) == Some(true)
            && parsed
                .get("result")
                .and_then(|r| r.as_array())
                .is_some_and(|arr| arr.iter().any(|rec| record_matches_reconcile_target(rec, &plan)));
        if !found {
            return Err("cloudflare_reconcile_record_not_confirmed".into());
        }
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let current = read_plan(&conn, plan_id)?;
        if current.status != "uncertain" {
            return Err(format!("cloudflare_concurrent_transition: estado actual '{}'", current.status));
        }
        set_plan_status_provider_confirmed(&conn, plan_id, "reconciled")
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn cloudflare_zone_save(app: AppHandle, input: LinkZoneInput) -> CmdResult<CloudflareZone> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &input.project)?;
    save_zone(&conn, &project, input)
}

#[tauri::command]
pub fn cloudflare_dns_plan_create(app: AppHandle, input: CreateDnsPlanInput) -> CmdResult<DnsPlan> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    create_dns_plan(&conn, input)
}

#[tauri::command]
pub fn cloudflare_dns_plan_transition(app: AppHandle, plan_id: i64, next_status: String) -> CmdResult<DnsPlan> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    transition_dns_plan(&conn, plan_id, &next_status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_single_dns_writer_blocks_mx_txt_wildcards_and_requires_approval_before_apply() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let delegated = save_zone(
            &conn,
            "/repo/a",
            LinkZoneInput {
                zone_id: "z-delegated".into(),
                project: "/repo/a".into(),
                zone_name: "app.example.com".into(),
                dns_writer: "dokploy_delegated".into(),
            },
        )
        .unwrap();
        assert_eq!(delegated.tls_mode, "full_strict");
        assert!(create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-delegated".into(),
                record_type: "A".into(),
                record_name: "staging.example.com".into(),
                before_value: None,
                after_value: "203.0.113.10".into(),
            },
        )
        .unwrap_err()
        .starts_with("cloudflare_writer_delegated:"));

        save_zone(
            &conn,
            "/repo/a",
            LinkZoneInput {
                zone_id: "z-direct".into(),
                project: "/repo/a".into(),
                zone_name: "example.com".into(),
                dns_writer: "cloudflare_direct".into(),
            },
        )
        .unwrap();

        // Excluir MX/TXT/NS y wildcards.
        for bad_type in ["MX", "TXT", "NS", "SPF"] {
            assert!(create_dns_plan(
                &conn,
                CreateDnsPlanInput {
                    zone_id: "z-direct".into(),
                    record_type: bad_type.into(),
                    record_name: "mail.example.com".into(),
                    before_value: None,
                    after_value: "10 mx.example.com".into(),
                },
            )
            .unwrap_err()
            .starts_with("cloudflare_record_forbidden:"));
        }
        assert!(create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-direct".into(),
                record_type: "CNAME".into(),
                record_name: "*.example.com".into(),
                before_value: None,
                after_value: "target.example.com".into(),
            },
        )
        .unwrap_err()
        .starts_with("cloudflare_wildcard_or_protected_name_forbidden:"));

        // Plan válido: no puede aplicarse ni marcarse applied/reconciled/uncertain desde transición manual.
        let plan = create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-direct".into(),
                record_type: "CNAME".into(),
                record_name: "staging.example.com".into(),
                before_value: Some("old.example.com".into()),
                after_value: "new.example.com".into(),
            },
        )
        .unwrap();
        assert!(transition_dns_plan(&conn, plan.id, "applied")
            .unwrap_err()
            .starts_with("cloudflare_provider_confirmation_required:"));
        let approved = transition_dns_plan(&conn, plan.id, "approved").unwrap();
        assert_eq!(approved.status, "approved");
        assert!(transition_dns_plan(&conn, plan.id, "applied")
            .unwrap_err()
            .starts_with("cloudflare_provider_confirmation_required:"));
        assert!(transition_dns_plan(&conn, plan.id, "reconciled")
            .unwrap_err()
            .starts_with("cloudflare_provider_confirmation_required:"));
        let cancelled = transition_dns_plan(&conn, plan.id, "cancelled").unwrap();
        assert_eq!(cancelled.status, "cancelled");
    }

    #[test]
    fn real_http_apply_requires_provider_success_true_and_supports_reconcile() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let responses = [
                // 0: GET lookup for p1 (empty -> CREATE)
                ("HTTP/1.1 200 OK", r#"{"success":true,"result":[]}"#),
                // 1: POST create for p1 -> provider rejects
                ("HTTP/1.1 200 OK", r#"{"success":false,"errors":[{"message":"denied"}]}"#),
                // 2: GET lookup for p1 retry (empty -> CREATE)
                ("HTTP/1.1 200 OK", r#"{"success":true,"result":[]}"#),
                // 3: POST create for p1 -> provider confirms with real record id
                ("HTTP/1.1 200 OK", r#"{"success":true,"result":{"id":"rec-1"}}"#),
                // 4: GET lookup for p2 (existing with matching beforeValue -> UPDATE via PUT)
                ("HTTP/1.1 200 OK", r#"{"success":true,"result":[{"id":"rec-2","content":"203.0.113.19"}]}"#),
                // 5: PUT update for p2 -> DROP -> uncertain
                ("DROP", ""),
                // 6: GET reconcile for p2 -> confirms afterValue
                ("HTTP/1.1 200 OK", r#"{"success":true,"result":[{"id":"rec-2","content":"203.0.113.20"}]}"#),
            ];
            for (idx, (status_line, body)) in responses.into_iter().enumerate() {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                if idx == 0 {
                    assert!(req.contains("Authorization: Bearer cf-tok-1"), "{req}");
                }
                if idx == 5 {
                    assert!(req.starts_with("PUT /zones/z-live/dns_records/rec-2 "), "{req}");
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
        save_zone(
            &conn,
            "/repo/a",
            LinkZoneInput {
                zone_id: "z-live".into(),
                project: "/repo/a".into(),
                zone_name: "example.com".into(),
                dns_writer: "cloudflare_direct".into(),
            },
        )
        .unwrap();

        let p1 = create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-live".into(),
                record_type: "A".into(),
                record_name: "api.example.com".into(),
                before_value: None,
                after_value: "203.0.113.10".into(),
            },
        )
        .unwrap();
        transition_dns_plan(&conn, p1.id, "approved").unwrap();
        let base = format!("http://{addr}");

        // Provider success:false must NOT mark applied.
        assert!(apply_dns_plan_via_api(&conn, p1.id, "cf-tok-1", &base).is_err());
        assert_eq!(read_plan(&conn, p1.id).unwrap().status, "approved");

        // Provider success:true marks applied and stores real provider record id.
        let applied = apply_dns_plan_via_api(&conn, p1.id, "cf-tok-1", &base).unwrap();
        assert_eq!(applied.status, "applied");
        assert_eq!(applied.provider_record_id.as_deref(), Some("rec-1"));

        // Update with matching beforeValue uses PUT; dropped connection marks uncertain, then GET reconciles.
        let p2 = create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "z-live".into(),
                record_type: "A".into(),
                record_name: "stg.example.com".into(),
                before_value: Some("203.0.113.19".into()),
                after_value: "203.0.113.20".into(),
            },
        )
        .unwrap();
        transition_dns_plan(&conn, p2.id, "approved").unwrap();
        assert!(apply_dns_plan_via_api(&conn, p2.id, "cf-tok-1", &base).is_err());
        assert_eq!(read_plan(&conn, p2.id).unwrap().status, "uncertain");

        let rec = reconcile_dns_plan_via_api(&conn, p2.id, "cf-tok-1", &base).unwrap();
        assert_eq!(rec.status, "reconciled");

        server.join().unwrap();
    }

    #[test]
    fn reconcile_requires_exact_provider_record_id_and_tls_starts_unknown() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let z = save_zone(
            &conn,
            "/repo/a",
            LinkZoneInput {
                zone_id: "zone-exact-1".into(),
                project: "/repo/a".into(),
                zone_name: "ejemplo.dev".into(),
                dns_writer: "cloudflare_direct".into(),
            },
        )
        .unwrap();
        // TLS comprobado debe arrancar como `unknown` hasta consultarlo realmente contra Cloudflare.
        assert_eq!(z.verified_tls_mode, "unknown");

        let plan = create_dns_plan(
            &conn,
            CreateDnsPlanInput {
                zone_id: "zone-exact-1".into(),
                record_type: "A".into(),
                record_name: "app.ejemplo.dev".into(),
                before_value: Some("1.1.1.1".into()),
                after_value: "2.2.2.2".into(),
            },
        )
        .unwrap();
        let mut plan_with_id = plan;
        plan_with_id.provider_record_id = Some("rec-exact-42".into());

        // Otro registro con el mismo contenido pero distinto ID NO puede acreditar la reconciliación.
        let wrong_id = serde_json::json!({ "id": "rec-other-99", "content": "2.2.2.2" });
        assert!(!record_matches_reconcile_target(&wrong_id, &plan_with_id));

        // Solo el registro con el ID exacto + contenido esperado acredita la reconciliación.
        let exact = serde_json::json!({ "id": "rec-exact-42", "content": "2.2.2.2" });
        assert!(record_matches_reconcile_target(&exact, &plan_with_id));
    }

    #[test]
    fn h0_rejects_ssrf_file_scheme_flag_injection_and_bad_zone_ids() {
        assert!(validate_cloudflare_base_url("https://api.cloudflare.com/client/v4").is_ok());
        for bad in [
            "file:///etc/passwd",
            "http://169.254.169.254/latest/meta-data",
            "https://evil.example/client/v4",
            "-K /etc/passwd",
            "https://api.cloudflare.com/client/v4?x=1",
            "https://api.cloudflare.com/client/v4/../other",
            "https://user@api.cloudflare.com/client/v4",
        ] {
            assert!(validate_cloudflare_base_url(bad).is_err(), "debe rechazar {bad}");
        }
        assert!(validate_cf_segment("zone_id", "zone-123_abc").is_ok());
        for bad_id in ["../evil", "z?foo=bar", "z/settings", "z#frag", ""] {
            assert!(validate_cf_segment("zone_id", bad_id).is_err(), "debe rechazar {bad_id}");
        }
    }
}
