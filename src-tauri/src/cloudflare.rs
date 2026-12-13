//! Integración Cloudflare: escritor único DNS, plan revisado A/AAAA/CNAME y reconciliación (CF-01..04).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{err, workspace, AppState, CmdResult};
use crate::integrations::{http, secrets::{self, Secret}};

const ALLOWED_DNS_TYPES: [&str; 3] = ["A", "AAAA", "CNAME"];

/// Valores admitidos en `cloudflare_zones.dns_writer`. `dokploy_delegated` procede de los
/// perfiles de 0.2.70–0.2.78 y del v8 previo a Coolify: se conserva tal cual y sigue
/// bloqueando la escritura directa. Nunca se reinterpreta como `coolify_delegated`.
const ZONES_DNS_WRITER_CHECK: &str = "dns_writer IN ('cloudflare_direct','coolify_delegated','dokploy_delegated')";

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    widen_zones_writer_check(conn)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cloudflare_zones (
           zone_id     TEXT PRIMARY KEY,
           project     TEXT NOT NULL,
           zone_name   TEXT NOT NULL,
           dns_writer  TEXT NOT NULL CHECK(dns_writer IN ('cloudflare_direct','coolify_delegated','dokploy_delegated')),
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
    conn.execute_batch("CREATE TABLE IF NOT EXISTS cloudflare_domain_bindings (
        zone_id TEXT NOT NULL REFERENCES cloudflare_zones(zone_id),
        hostname TEXT NOT NULL,
        project TEXT NOT NULL,
        deployment_id INTEGER NOT NULL,
        revision_sha TEXT NOT NULL,
        origin_json TEXT NOT NULL,
        linked_at INTEGER NOT NULL DEFAULT (unixepoch()),
        PRIMARY KEY(zone_id, hostname)
    );")?;
    crate::db::add_columns(
        conn,
        "cloudflare_zones",
        &[("verified_tls_mode", "TEXT NOT NULL DEFAULT 'unknown'"), ("connection_id", "TEXT NOT NULL DEFAULT 'default'")],
    )?;
    crate::db::add_columns(
        conn,
        "cloudflare_dns_plans",
        &[
            ("provider_record_id", "TEXT"),
            ("automation_action_id", "INTEGER"),
            ("before_snapshot", "TEXT"),
            ("automation_owned", "INTEGER NOT NULL DEFAULT 1"),
            ("rollback_of_plan_id", "INTEGER"),
        ],
    )?;
    Ok(())
}

/// B-02: `CREATE TABLE IF NOT EXISTS` no cambia el CHECK de una tabla existente. Los perfiles
/// Dokploy solo admiten `dokploy_delegated` y los de 0.2.79 solo `coolify_delegated`.
/// Reconstruir la tabla no es seguro aquí: con `foreign_keys=ON` (no se puede desactivar dentro
/// de la transacción de `db::open`) SQLite redirige las referencias de `cloudflare_dns_plans` y
/// `cloudflare_domain_bindings` y su `ON DELETE CASCADE` borraría planes al eliminar la tabla vieja.
/// Como solo se amplía un CHECK y ninguna fila cambia, se usa el procedimiento documentado de
/// SQLite (<https://sqlite.org/lang_altertable.html#otheralter>): reescribir la definición en
/// `sqlite_schema` y subir `schema_version`. `db::open` comprueba la integridad antes del commit.
fn widen_zones_writer_check(conn: &Connection) -> rusqlite::Result<()> {
    const LEGACY: [&str; 2] = [
        "dns_writer IN ('cloudflare_direct','dokploy_delegated')",
        "dns_writer IN ('cloudflare_direct','coolify_delegated')",
    ];
    let sql: Option<String> = conn
        .query_row("SELECT sql FROM sqlite_master WHERE type='table' AND name='cloudflare_zones'", [], |r| r.get(0))
        .optional()?;
    let Some(sql) = sql.filter(|sql| !sql.contains(ZONES_DNS_WRITER_CHECK)) else { return Ok(()) };
    let Some(legacy) = LEGACY.iter().find(|legacy| sql.contains(*legacy)) else {
        return Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_SCHEMA),
            Some("cloudflare_zones: CHECK de dns_writer desconocido; no se modifica".into()),
        ));
    };
    let schema_version: i64 = conn.query_row("PRAGMA schema_version", [], |r| r.get(0))?;
    conn.execute_batch("PRAGMA writable_schema = ON;")?;
    let updated = conn.execute(
        "UPDATE sqlite_master SET sql = ?1 WHERE type='table' AND name='cloudflare_zones'",
        [sql.replacen(legacy, ZONES_DNS_WRITER_CHECK, 1)],
    );
    conn.execute_batch(&format!("PRAGMA schema_version = {}; PRAGMA writable_schema = OFF;", schema_version + 1))?;
    updated?;
    Ok(())
}

pub fn migrate_h4(conn: &Connection) -> rusqlite::Result<()> { migrate(conn) }

pub struct CloudflareCapability;
pub static CAPABILITY: CloudflareCapability = CloudflareCapability;

impl crate::integrations::ExternalCapability for CloudflareCapability {
    fn id(&self) -> &'static str { "cloudflare" }
    fn capabilities(&self) -> &'static [crate::integrations::Operation] {
        use crate::integrations::{Operation, Effect};
        &[Operation { id: "cloudflare.apply_dns", effect: Effect::Mutation, needs_approval: true },
          Operation { id: "cloudflare.verify", effect: Effect::Read, needs_approval: false }]
    }
    fn health_check(&self, ctx: &crate::integrations::Context) -> crate::integrations::Health {
        use crate::integrations::{Health, HealthState};
        let connection = ctx.db(|conn| conn.query_row("SELECT connection_id FROM cloudflare_zones ORDER BY created_at LIMIT 1", [], |r| r.get::<_, String>(0)).optional().map_err(err)).ok().flatten().unwrap_or_else(|| "default".into());
        let Some(secret) = secrets::read("cloudflare", &connection) else {
            return Health { state: HealthState::NotConfigured, detail: "Falta conexion Cloudflare en el llavero".into() };
        };
        match cf_request("GET", "https://api.cloudflare.com/client/v4/zones?per_page=1&page=1", secret.expose(), None) {
            Ok((code, body)) if (200..300).contains(&code) && serde_json::from_str::<serde_json::Value>(&body).ok().is_some_and(|v| v["success"] == true) => Health { state: HealthState::Ready, detail: "API accesible; delegacion y DNS por verificar".into() },
            _ => Health { state: HealthState::Unavailable, detail: "Cloudflare no accesible o token sin permiso de lectura".into() },
        }
    }
    fn revoke_and_stop(&self, ctx: &crate::integrations::Context, reason: &str) -> CmdResult<crate::integrations::StopReport> {
        ctx.db(|conn| {
            crate::automation::revoke_scope(conn, "provider", "cloudflare", reason)?;
            let stopped = conn.execute("UPDATE cloudflare_dns_plans SET status = 'cancelled' WHERE status IN ('planned','approved')", []).map_err(err)?;
            let uncertain = conn.query_row("SELECT count(*) FROM cloudflare_dns_plans WHERE status = 'uncertain'", [], |r| r.get::<_, i64>(0)).map_err(err)?;
            Ok(crate::integrations::StopReport { stopped, uncertain: uncertain as usize })
        })
    }
    fn reconcile(&self, ctx: &crate::integrations::Context, call: &crate::integrations::Invocation) -> crate::integrations::Outcome {
        use crate::integrations::Outcome;
        let result = (|| -> CmdResult<serde_json::Value> {
            let id = call.input.get("planId").and_then(|v| v.as_i64()).ok_or("cloudflare_plan_id_required")?;
            ctx.db(|conn| {
                let plan = read_plan(conn, id)?;
                let zone = read_zone(conn, &plan.zone_id)?;
                if zone.project != call.project || call.target != format!("{}:{}", zone.zone_id, plan.record_name) {
                    return Err("cloudflare_invocation_scope_mismatch".into());
                }
                Ok(())
            })?;
            let connection = call.input.get("connectionId").and_then(|v| v.as_str()).unwrap_or("default");
            #[cfg(test)]
            let api_base = call.input.get("apiBaseUrl").and_then(|v| v.as_str()).map(str::to_string);
            #[cfg(not(test))]
            let api_base: Option<String> = None;
            let plan = reconcile_dns_plan_core(ctx, id, None, Some(connection.into()), api_base)?;
            serde_json::to_value(plan).map_err(err)
        })();
        match result { Ok(value) => Outcome::Succeeded(value), Err(error) => Outcome::Uncertain(error) }
    }
    fn execute(&self, ctx: &crate::integrations::Context, call: &crate::integrations::Invocation) -> crate::integrations::Outcome {
        use crate::integrations::Outcome;
        let id = match call.input.get("planId").and_then(|v| v.as_i64()) {
            Some(id) => id,
            None => return Outcome::Failed("cloudflare_plan_id_required".into()),
        };
        let connection = call.input.get("connectionId").and_then(|v| v.as_str()).unwrap_or("default");
        if let Err(error) = ctx.db(|conn| {
            let plan = read_plan(conn, id)?;
            let zone = read_zone(conn, &plan.zone_id)?;
            if zone.project != call.project || call.target != format!("{}:{}", zone.zone_id, plan.record_name) {
                return Err("cloudflare_invocation_scope_mismatch".into());
            }
            Ok(())
        }) {
            return Outcome::Failed(error);
        }
        if call.operation == "cloudflare.verify" {
            let pair = ctx.db(|conn| {
                let plan = read_plan(conn, id)?;
                let zone = read_zone(conn, &plan.zone_id)?;
                Ok((plan, zone))
            });
            let (plan, zone) = match pair {
                Ok(pair) => pair,
                Err(error) => return Outcome::Failed(error),
            };
            #[cfg(test)]
            let res = verify_plan_with_endpoints(
                &plan,
                &zone,
                call.input.get("apiBaseUrl").and_then(|v| v.as_str()).unwrap_or("https://api.cloudflare.com/client/v4"),
                call.input.get("dohBaseUrl").and_then(|v| v.as_str()).unwrap_or("https://cloudflare-dns.com/dns-query"),
                call.input.get("httpsUrl").and_then(|v| v.as_str()),
            );
            #[cfg(not(test))]
            let res = verify_plan(&plan, &zone);
            return match res {
                Ok(value) => Outcome::Succeeded(value),
                Err(error) => Outcome::Failed(error),
            };
        }
        if call.operation != "cloudflare.apply_dns" {
            return Outcome::Failed("cloudflare_operation_unavailable".into());
        }
        #[cfg(test)]
        let api_base = call.input.get("apiBaseUrl").and_then(|v| v.as_str()).map(str::to_string);
        #[cfg(not(test))]
        let api_base: Option<String> = None;
        match apply_dns_plan_core(ctx, id, None, Some(connection.into()), api_base, Some(call)) {
            Ok(plan) => match serde_json::to_value(plan).map_err(err) {
                Ok(value) => Outcome::Succeeded(value),
                Err(error) => Outcome::Uncertain(error),
            },
            Err(ApplyError::Failed(error)) => Outcome::Failed(error),
            Err(ApplyError::Uncertain(error)) => Outcome::Uncertain(error),
        }
    }
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloudflareZone {
    pub zone_id: String,
    pub connection_id: String,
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
    pub before_snapshot: Option<String>,
    pub plan_hash: String,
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
    pub connection_id: Option<String>,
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
        "SELECT zone_id, project, zone_name, dns_writer, tls_mode, coalesce(verified_tls_mode, 'unknown'), created_at, connection_id
         FROM cloudflare_zones WHERE zone_id = ?1",
        [zone_id],
        |r| {
            Ok(CloudflareZone {
                zone_id: r.get(0)?,
                connection_id: r.get(7)?,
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
        "SELECT id, zone_id, record_type, record_name, before_value, after_value, provider_record_id, status, created_at, updated_at, before_snapshot
         FROM cloudflare_dns_plans WHERE id = ?1",
        [id],
        |r| {
            let mut plan = DnsPlan {
                plan_hash: String::new(),
                id: r.get(0)?,
                before_snapshot: r.get(10)?,
                zone_id: r.get(1)?,
                record_type: r.get(2)?,
                record_name: r.get(3)?,
                before_value: r.get(4)?,
                after_value: r.get(5)?,
                provider_record_id: r.get(6)?,
                status: r.get(7)?,
                created_at: r.get(8)?,
                updated_at: r.get(9)?,
            };
            plan.plan_hash = dns_plan_hash(&plan);
            Ok(plan)
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "plan DNS no encontrado".into())
}

fn dns_plan_hash(plan: &DnsPlan) -> String {
    use sha2::{Digest, Sha256};
    let intent = serde_json::json!([plan.id, plan.zone_id, plan.record_type, plan.record_name,
        plan.before_value, plan.after_value, plan.provider_record_id, plan.before_snapshot]);
    format!("{:x}", Sha256::digest(intent.to_string().as_bytes()))
}

pub fn save_zone(conn: &Connection, resolved_project: &str, input: LinkZoneInput) -> CmdResult<CloudflareZone> {
    let zid = input.zone_id.trim();
    let zname = input.zone_name.trim();
    let connection_id = input.connection_id.as_deref().unwrap_or("default");
    validate_cf_segment("connection_id", connection_id)?;
    if zid.is_empty() || zname.is_empty() {
        return Err("zoneId y zoneName son obligatorios".into());
    }
    if !matches!(input.dns_writer.as_str(), "cloudflare_direct" | "coolify_delegated") {
        return Err("dnsWriter no válido (usa cloudflare_direct o coolify_delegated)".into());
    }
    let busy: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM cloudflare_dns_plans WHERE zone_id = ?1 AND status IN ('planned','approved','uncertain'))",
        [zid], |r| r.get(0),
    ).map_err(err)?;
    if busy {
        return Err("cloudflare_zone_busy: cancela o reconcilia los planes antes de cambiar el vinculo".into());
    }
    conn.execute(
        "INSERT INTO cloudflare_zones(zone_id, project, zone_name, dns_writer, tls_mode, connection_id)
         VALUES(?1, ?2, ?3, ?4, 'full_strict', ?5)
         ON CONFLICT(zone_id) DO UPDATE
           SET project = excluded.project, zone_name = excluded.zone_name, dns_writer = excluded.dns_writer, connection_id = excluded.connection_id",
        params![zid, resolved_project, zname, input.dns_writer, connection_id],
    )
    .map_err(err)?;
    read_zone(conn, zid)
}

/// Canonical DNS/IDNA hostname; URL syntax and non-host inputs are rejected.
fn normalize_dns_name(raw: &str) -> CmdResult<String> {
    let raw = raw.trim();
    let raw = raw.strip_suffix('.').unwrap_or(raw);
    if raw.contains(['/', ':', '@', '?', '#', '\\', '%']) {
        return Err("cloudflare_invalid_dns_name: solo hostname".into());
    }
    let name = if raw.is_ascii() { raw.to_ascii_lowercase() } else {
        let parsed = reqwest::Url::parse(&format!("https://{raw}/")).map_err(|_| "cloudflare_invalid_idna_name")?;
        parsed.domain().ok_or("cloudflare_invalid_idna_name")?.to_ascii_lowercase()
    };
    if name.is_empty() || name.len() > 253 || !name.split('.').all(|label| {
        !label.is_empty() && label.len() <= 63
            && !label.starts_with('-') && !label.ends_with('-')
            && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) {
        return Err("cloudflare_invalid_dns_name: usa un hostname DNS/IDNA valido".into());
    }
    Ok(name)
}

fn validate_dns_target(record_type: &str, value: &str) -> CmdResult<String> {
    match record_type {
        "A" => value.parse::<std::net::Ipv4Addr>().map(|ip| ip.to_string())
            .map_err(|_| "cloudflare_invalid_target: se requiere IPv4".into()),
        "AAAA" => value.parse::<std::net::Ipv6Addr>().map(|ip| ip.to_string())
            .map_err(|_| "cloudflare_invalid_target: se requiere IPv6".into()),
        "CNAME" if value.parse::<std::net::IpAddr>().is_ok() => Err("cloudflare_invalid_target: CNAME requiere hostname".into()),
        "CNAME" => normalize_dns_name(value),
        _ => Err("cloudflare_record_forbidden: tipo no permitido".into()),
    }
}

/// Crea un plan DNS legible antes/después solo para A/AAAA/CNAME, excluyendo wildcards y registros críticos (CF-02).
pub fn create_dns_plan(conn: &Connection, input: CreateDnsPlanInput) -> CmdResult<DnsPlan> {
    let zone = read_zone(conn, input.zone_id.trim())?;
    if zone.dns_writer != "cloudflare_direct" {
        return Err("cloudflare_writer_delegated: el escritor DNS único de esta zona es Coolify; no escribir directamente".into());
    }
    let rtype = input.record_type.trim().to_ascii_uppercase();
    if !ALLOWED_DNS_TYPES.contains(&rtype.as_str()) {
        return Err(format!("cloudflare_record_forbidden: tipo {rtype} excluido de automatización (solo A/AAAA/CNAME)"));
    }
    let raw_name = input.record_name.trim();
    let rname = raw_name.to_ascii_lowercase();
    if rname.is_empty() || rname.contains('*') || rname.starts_with("_dmarc") || rname.contains("_domainkey") {
        return Err("cloudflare_wildcard_or_protected_name_forbidden: nombres wildcard o de correo/DKIM/DMARC bloqueados".into());
    }
    let rname = normalize_dns_name(&rname)?;
    let zone_name = normalize_dns_name(&zone.zone_name)?;
    if rname == zone_name || !rname.ends_with(&format!(".{zone_name}")) {
        return Err("cloudflare_protected_or_out_of_zone: apex o nombre fuera de zona".into());
    }
    let after = validate_dns_target(&rtype, input.after_value.trim())?;
    validate_bound_origin(conn, &zone, &rname, &rtype, &after)?;
    conn.execute(
        "INSERT INTO cloudflare_dns_plans(zone_id, record_type, record_name, before_value, after_value, status)
         VALUES(?1, ?2, ?3, ?4, ?5, 'planned')",
        params![zone.zone_id, rtype, rname, input.before_value, after],
    )
    .map_err(err)?;
    read_plan(conn, conn.last_insert_rowid())
}

fn validate_bound_origin(conn: &Connection, zone: &CloudflareZone, hostname: &str, record_type: &str, target: &str) -> CmdResult<()> {
    let deployment: Option<i64> = conn.query_row("SELECT deployment_id FROM cloudflare_domain_bindings WHERE zone_id = ?1 AND hostname = ?2",
        params![zone.zone_id, hostname], |r| r.get(0)).optional().map_err(err)?;
    if let Some(id) = deployment {
        let origin = crate::coolify::read_verified_deployment_for_domain(conn, &zone.project, id)?;
        let expected = validate_dns_target(record_type, &origin.target_host)?;
        if target != expected { return Err("cloudflare_verified_origin_target_mismatch".into()); }
    }
    Ok(())
}

fn validate_bound_origin_for_plan(conn: &Connection, zone: &CloudflareZone, plan: &DnsPlan) -> CmdResult<()> {
    let rollback_of: Option<i64> = conn
        .query_row("SELECT rollback_of_plan_id FROM cloudflare_dns_plans WHERE id = ?1", [plan.id], |r| r.get(0))
        .optional()
        .map_err(err)?
        .flatten();
    if let Some(orig_id) = rollback_of {
        let orig = read_plan(conn, orig_id)?;
        let valid_rollback = matches!(orig.status.as_str(), "applied" | "reconciled")
            && orig.zone_id == plan.zone_id
            && orig.record_name == plan.record_name
            && orig.record_type == plan.record_type
            && orig.before_value.as_deref() == Some(plan.after_value.as_str());
        if valid_rollback {
            return Ok(());
        }
    }
    validate_bound_origin(conn, zone, &plan.record_name, &plan.record_type, &plan.after_value)
}

fn record_snapshot(record: &serde_json::Value) -> serde_json::Value {
    serde_json::json!({"id": record["id"], "type": record["type"], "name": record["name"],
        "content": record["content"], "ttl": record["ttl"], "proxied": record["proxied"]})
}

fn fetch_plan_snapshot_with_base(plan: &DnsPlan, zone: &CloudflareZone, api_base: &str) -> CmdResult<String> {
    let secret = connection_secret(Some(&zone.connection_id), "")?;
    let base = validate_cloudflare_base_url(api_base)?;
    let zid = validate_cf_segment("zone_id", &zone.zone_id)?;
    let url = format!("{base}/zones/{zid}/dns_records?name={}", encode_cf_query(&plan.record_name));
    let (code, body) = cf_request("GET", &url, secret.expose(), None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    if !(200..300).contains(&code) || parsed["success"] != true { return Err(format!("cloudflare_preview_failed (HTTP {code})")); }
    let records = parsed["result"].as_array().ok_or("cloudflare_invalid_record_list")?;
    if records.len() > 1 { return Err("cloudflare_preview_ambiguous: se requiere registro unico".into()); }
    match (records.first(), plan.before_value.as_deref()) {
        (None, None) => (),
        (Some(record), Some(before)) if record["type"].as_str() == Some(plan.record_type.as_str()) && record["content"].as_str() == Some(before) => (),
        _ => return Err("cloudflare_preview_conflict: el estado observado difiere del plan".into()),
    }
    Ok(serde_json::Value::Array(records.iter().map(record_snapshot).collect()).to_string())
}

fn fetch_plan_snapshot(plan: &DnsPlan, zone: &CloudflareZone) -> CmdResult<String> {
    fetch_plan_snapshot_with_base(plan, zone, "https://api.cloudflare.com/client/v4")
}

/// Local association only: it neither mutates Coolify nor creates DNS.
/// A verified deployment is read from the owner module on every association.
fn link_verified_domain(conn: &Connection, zone_id: &str, hostname: &str, deployment_id: i64) -> CmdResult<serde_json::Value> {
    let zone = read_zone(conn, zone_id)?;
    let hostname = normalize_dns_name(hostname)?;
    let zone_name = normalize_dns_name(&zone.zone_name)?;
    if hostname == zone_name || !hostname.ends_with(&format!(".{zone_name}")) {
        return Err("cloudflare_protected_or_out_of_zone".into());
    }
    let origin = crate::coolify::read_verified_deployment_for_domain(conn, &zone.project, deployment_id)?;
    let evidence = serde_json::to_value(&origin).map_err(err)?;
    conn.execute("INSERT INTO cloudflare_domain_bindings(zone_id, hostname, project, deployment_id, revision_sha, origin_json)
        VALUES(?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(zone_id, hostname) DO UPDATE SET
        deployment_id = excluded.deployment_id, revision_sha = excluded.revision_sha,
        origin_json = excluded.origin_json, linked_at = unixepoch()",
        params![zone.zone_id, hostname, zone.project, deployment_id, origin.revision_sha, evidence.to_string()]).map_err(err)?;
    Ok(serde_json::json!({"zoneId": zone.zone_id, "hostname": hostname, "origin": evidence, "state": "dns_pending"}))
}

/// A rollback is a fresh, unapproved plan. It never writes or restores an entire zone.
/// Creation rollback (deletion) is deliberately excluded from this web-record update flow.
pub fn create_rollback_plan(conn: &Connection, plan_id: i64) -> CmdResult<DnsPlan> {
    let previous = read_plan(conn, plan_id)?;
    if !matches!(previous.status.as_str(), "applied" | "reconciled") {
        return Err("cloudflare_rollback_requires_confirmed_plan".into());
    }
    let before = previous.before_value.ok_or("cloudflare_rollback_delete_requires_explicit_review")?;
    let zone = read_zone(conn, &previous.zone_id)?;
    if zone.dns_writer != "cloudflare_direct" {
        return Err("cloudflare_writer_delegated: el escritor DNS único de esta zona es Coolify; no escribir directamente".into());
    }
    let after = validate_dns_target(&previous.record_type, before.trim())?;
    conn.execute(
        "INSERT INTO cloudflare_dns_plans(zone_id, record_type, record_name, before_value, after_value, provider_record_id, status, rollback_of_plan_id)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, 'planned', ?7)",
        params![
            previous.zone_id,
            previous.record_type,
            previous.record_name,
            Some(previous.after_value),
            after,
            previous.provider_record_id,
            plan_id,
        ],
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
        || trimmed == "https://api.cloudflare.com";
    #[cfg(test)]
    let is_test_loopback = trimmed.starts_with("http://127.0.0.1:")
        || trimmed.starts_with("http://[::1]:");
    #[cfg(not(test))]
    let is_test_loopback = false;
    if !is_official && !is_test_loopback {
        return Err("cloudflare_untrusted_base_url: solo se permite https://api.cloudflare.com/client/v4".into());
    }
    Ok(if trimmed == "https://api.cloudflare.com" {
        "https://api.cloudflare.com/client/v4".into()
    } else { trimmed.to_string() })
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

fn cf_request(method: &str, url: &str, api_token: &str, body_json: Option<&str>) -> Result<(u16, String), String> {
    let secret = Secret::new(api_token)?;
    let method = http::Method::from_bytes(method.as_bytes()).map_err(err)?;
    let mut request = http::Request::new(method, url).bearer(&secret);
    if let Some(body) = body_json {
        request = request.body("application/json", body.as_bytes().to_vec());
    }
    let policy = http::Policy::public(&["api.cloudflare.com"]);
    #[cfg(test)]
    let policy = if url.starts_with("http://127.0.0.1:") || url.starts_with("http://[::1]:") {
        http::Policy::self_hosted()
    } else { policy };
    let response = http::send(&policy, request).map_err(err)?;
    let body = String::from_utf8(response.body).map_err(|_| "cloudflare_invalid_utf8".to_string())?;
    Ok((response.status, body))
}

/// Independent observations: a successful HTTPS response never certifies a deployment revision or QA.
fn observe_domain_with_endpoints(plan: &DnsPlan, doh_base: &str, https_url_override: Option<&str>) -> CmdResult<serde_json::Value> {
    let host = normalize_dns_name(&plan.record_name)?;
    let dns_url = format!("{doh_base}?name={}&type={}", encode_cf_query(&host), encode_cf_query(&plan.record_type));
    let doh_policy = http::Policy::public(&["cloudflare-dns.com"]);
    #[cfg(test)]
    let doh_policy = if dns_url.starts_with("http://127.0.0.1:") || dns_url.starts_with("http://[::1]:") {
        http::Policy::self_hosted()
    } else {
        doh_policy
    };
    let dns = http::send(&doh_policy,
        http::Request::get(dns_url).header("accept", "application/dns-json")).map_err(err)?;
    if dns.status != 200 { return Err(format!("cloudflare_dns_observation_http_{}", dns.status)); }
    let dns = dns.json().ok_or("cloudflare_invalid_dns_observation")?;
    let https_url = https_url_override
        .map(str::to_string)
        .unwrap_or_else(|| format!("https://{host}/"));
    let https_policy = http::Policy::public(&[]);
    #[cfg(test)]
    let https_policy = if https_url.starts_with("http://127.0.0.1:") || https_url.starts_with("http://[::1]:") {
        http::Policy::self_hosted()
    } else {
        https_policy
    };
    let response = http::send(&https_policy, http::Request::get(https_url));
    let (status, tls, diagnostic) = match response {
        Ok(response) => (Some(response.status), true, match response.status {
            200..=299 => "revision_and_qa_pending",
            300..=399 => "redirect_requires_review",
            401 | 403 => "access_or_origin_authorization",
            520..=526 => "cloudflare_origin_or_tls_error",
            _ => "application_or_network_error",
        }),
        Err(_) => (None, false, "https_unavailable_or_blocked"),
    };
    Ok(serde_json::json!({"hostname": host, "dns": dns, "httpStatus": status,
        "httpsTransportVerified": tls, "diagnostic": diagnostic,
        "deploymentRevisionVerified": false, "qaVerified": false, "state": "unknown",
        "observedAt": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(err)?.as_secs()}))
}

fn verify_plan_with_endpoints(
    plan: &DnsPlan,
    zone: &CloudflareZone,
    api_base: &str,
    doh_base: &str,
    https_url_override: Option<&str>,
) -> CmdResult<serde_json::Value> {
    let secret = connection_secret(Some(&zone.connection_id), "")?;
    let base = validate_cloudflare_base_url(api_base)?;
    let zid = validate_cf_segment("zone_id", &zone.zone_id)?;
    let url = format!("{base}/zones/{zid}/dns_records?name={}&type={}", encode_cf_query(&plan.record_name), encode_cf_query(&plan.record_type));
    let (code, body) = cf_request("GET", &url, secret.expose(), None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    if !(200..300).contains(&code) || parsed["success"] != true { return Err(format!("cloudflare_verify_records_failed (HTTP {code})")); }
    let records = parsed["result"].as_array().ok_or("cloudflare_invalid_record_list")?;
    let configured = records.len() == 1 && record_matches_reconcile_target(&records[0], plan);
    let tls = verify_zone_tls_via_api(secret.expose(), &base, &zone.zone_id);
    let mut observation = observe_domain_with_endpoints(plan, doh_base, https_url_override)?;
    observation["providerRecordMatchesPlan"] = serde_json::json!(configured);
    observation["providerRecords"] = serde_json::json!(records.iter().map(record_snapshot).collect::<Vec<_>>());
    match tls {
        Ok(status) => observation["zoneTls"] = serde_json::to_value(status).map_err(err)?,
        Err(reason) => observation["zoneTls"] = serde_json::json!({"mode":"unknown", "reason":reason}),
    }
    Ok(observation)
}

fn verify_plan(plan: &DnsPlan, zone: &CloudflareZone) -> CmdResult<serde_json::Value> {
    verify_plan_with_endpoints(plan, zone, "https://api.cloudflare.com/client/v4", "https://cloudflare-dns.com/dns-query", None)
}

/// One-way migration of a supplied legacy credential; it is never returned to the renderer.
fn connection_secret(connection_id: Option<&str>, legacy: &str) -> CmdResult<Secret> {
    let id = connection_id.unwrap_or("default");
    if !legacy.trim().is_empty() {
        let incoming = Secret::new(legacy)?;
        if let Some(existing) = secrets::read("cloudflare", id) {
            if existing != incoming {
                return Err("cloudflare_credential_conflict: conserva la credencial existente; usa otra conexion para rotar".into());
            }
        } else {
            secrets::save("cloudflare", id, &incoming)?;
        }
    }
    secrets::read("cloudflare", id).ok_or_else(|| "cloudflare_credential_missing: conecta un token limitado a la zona".into())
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
    let base = validate_cloudflare_base_url(api_base_url)?;
    let (method, url) = lookup_write_target(&plan, &zone, token, &base)?;

    let payload = serde_json::json!({
        "type": plan.record_type,
        "name": plan.record_name,
        "content": plan.after_value,
    })
    .to_string();

    match cf_request(method, &url, token, Some(&payload)) {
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
            set_plan_status_provider_confirmed(conn, plan_id, "uncertain")?;
            Err(format!(
                "cloudflare_provider_rejected (HTTP {code}): respuesta del proveedor omitida"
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
    let (code, body) = cf_request("GET", &url, api_token.trim(), None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    let found = (200..300).contains(&code)
        && parsed.get("success").and_then(|v| v.as_bool()) == Some(true)
        && parsed
            .get("result")
            .and_then(|r| r.as_array())
            .is_some_and(|arr| arr.len() == 1 && arr.iter().filter(|rec| record_matches_reconcile_target(rec, &plan)).count() == 1);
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
    let mut out = Vec::new();
    for page in 1..=200 {
    let url = format!("{base}/zones?per_page=50&page={page}");
    let (code, body) = cf_request("GET", &url, token, None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    if !(200..300).contains(&code) || parsed.get("success").and_then(|v| v.as_bool()) != Some(true) {
        return Err(format!("cloudflare_discover_failed (HTTP {code}): respuesta del proveedor omitida"));
    }
    let arr = parsed.get("result").and_then(|r| r.as_array())
        .ok_or("cloudflare_invalid_zone_list: falta result[]")?;
    {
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
    let pages = parsed.get("result_info").and_then(|v| v.get("total_pages"))
        .and_then(|v| v.as_u64()).unwrap_or(1);
    if pages <= page { return Ok(out); }
    }
    Err("cloudflare_pagination_limit: mas de 200 paginas; acota el token a las zonas necesarias".into())
}

/// Verifica el modo TLS real de una zona en Cloudflare (`strict` equivale a `Full (strict)`, CF-03).
pub fn verify_zone_tls_via_api(api_token: &str, api_base_url: &str, zone_id: &str) -> CmdResult<ZoneTlsStatus> {
    let token = api_token.trim();
    if token.is_empty() {
        return Err("cloudflare_api_token_required".into());
    }
    let base = validate_cloudflare_base_url(api_base_url)?;
    let zid = validate_cf_segment("zone_id", zone_id)?;
    let url = format!("{base}/zones/{zid}/settings/ssl");
    let (code, body) = cf_request("GET", &url, token, None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    if !(200..300).contains(&code) || parsed.get("success").and_then(|v| v.as_bool()) != Some(true) {
        return Err(format!("cloudflare_tls_check_failed (HTTP {code}): respuesta del proveedor omitida"));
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

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DnsRecord {
    id: String,
    record_type: String,
    name: String,
    content: String,
    proxied: bool,
    ttl: u64,
}

#[tauri::command]
pub async fn cloudflare_zone_records(app: AppHandle, zone_id: String) -> CmdResult<Vec<DnsRecord>> {
    let zone = { let state = app.state::<AppState>(); let conn = state.db.lock().map_err(err)?; read_zone(&conn, &zone_id)? };
    tauri::async_runtime::spawn_blocking(move || {
        let secret = connection_secret(Some(&zone.connection_id), "")?;
        let zid = validate_cf_segment("zone_id", &zone.zone_id)?;
        let mut records = Vec::new();
        for page in 1..=200 {
            let (code, body) = cf_request("GET", &format!("https://api.cloudflare.com/client/v4/zones/{zid}/dns_records?per_page=100&page={page}"), secret.expose(), None)?;
            let json: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
            if !(200..300).contains(&code) || json["success"] != true { return Err(format!("cloudflare_records_failed (HTTP {code})")); }
            for record in json["result"].as_array().ok_or("cloudflare_invalid_record_list")? {
                records.push(DnsRecord {
                    id: record["id"].as_str().ok_or("cloudflare_missing_record_id")?.into(),
                    record_type: record["type"].as_str().ok_or("cloudflare_missing_record_type")?.into(),
                    name: record["name"].as_str().ok_or("cloudflare_missing_record_name")?.into(),
                    content: record["content"].as_str().ok_or("cloudflare_missing_record_content")?.into(),
                    proxied: record["proxied"].as_bool().unwrap_or(false),
                    ttl: record["ttl"].as_u64().unwrap_or(0),
                });
            }
            if json["result_info"]["total_pages"].as_u64().unwrap_or(1) <= page { return Ok(records); }
        }
        Err("cloudflare_record_pagination_limit".into())
    }).await.map_err(err)?
}

#[tauri::command]
pub fn cloudflare_domain_link(app: AppHandle, zone_id: String, hostname: String, deployment_id: i64) -> CmdResult<serde_json::Value> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    link_verified_domain(&conn, &zone_id, &hostname, deployment_id)
}

#[tauri::command]
pub async fn cloudflare_domain_verify(app: AppHandle, plan_id: i64) -> CmdResult<serde_json::Value> {
    let (plan, zone) = { let state = app.state::<AppState>(); let conn = state.db.lock().map_err(err)?; let plan = read_plan(&conn, plan_id)?; let zone = read_zone(&conn, &plan.zone_id)?; (plan, zone) };
    tauri::async_runtime::spawn_blocking(move || verify_plan(&plan, &zone)).await.map_err(err)?
}

#[tauri::command]
pub fn cloudflare_connection_import(connection_id: String, api_token: String) -> CmdResult<()> {
    connection_secret(Some(&connection_id), &api_token).map(|_| ())
}

#[tauri::command]
pub async fn cloudflare_zones_discover(
    api_token: Option<String>,
    connection_id: Option<String>,
    api_base_url: Option<String>,
) -> CmdResult<Vec<DiscoveredZone>> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = api_base_url.unwrap_or_else(|| "https://api.cloudflare.com/client/v4".into());
        let secret = connection_secret(connection_id.as_deref(), api_token.as_deref().unwrap_or(""))?;
        discover_zones_via_api(secret.expose(), &base)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn cloudflare_zone_verify_tls(
    api_token: Option<String>,
    connection_id: Option<String>,
    zone_id: String,
    api_base_url: Option<String>,
) -> CmdResult<ZoneTlsStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = api_base_url.unwrap_or_else(|| "https://api.cloudflare.com/client/v4".into());
        let secret = connection_secret(connection_id.as_deref(), api_token.as_deref().unwrap_or(""))?;
        verify_zone_tls_via_api(secret.expose(), &base, &zone_id)
    })
    .await
    .map_err(err)?
}

enum ApplyError {
    Failed(String),
    Uncertain(String),
}

impl ApplyError {
    fn into_string(self) -> String {
        match self {
            Self::Failed(e) | Self::Uncertain(e) => e,
        }
    }
}

#[tauri::command]
pub async fn cloudflare_dns_plan_apply(
    app: AppHandle,
    plan_id: i64,
    api_token: Option<String>,
    connection_id: Option<String>,
    api_base_url: Option<String>,
) -> CmdResult<DnsPlan> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = crate::integrations::Context::new(&state.db, Some(&app));
        apply_dns_plan_core(&ctx, plan_id, api_token, connection_id, api_base_url, None)
            .map_err(ApplyError::into_string)
    })
    .await
    .map_err(err)?
}

fn lookup_write_target(plan: &DnsPlan, zone: &CloudflareZone, token: &str, base: &str) -> CmdResult<(&'static str, String)> {
        let zid = validate_cf_segment("zone_id", &zone.zone_id)?;
        let lookup_url = format!(
            "{base}/zones/{zid}/dns_records?type={}&name={}",
            encode_cf_query(&plan.record_type),
            encode_cf_query(&plan.record_name)
        );
        let lookup_res = cf_request("GET", &lookup_url, token, None);
        let write_decision: Result<(&'static str, String), String> = (|| { match lookup_res {
            Err(e) => Err(e),
            Ok((lcode, lbody)) => {
                let ljson: serde_json::Value = serde_json::from_str(&lbody).unwrap_or_default();
                if !(200..300).contains(&lcode) || ljson.get("success").and_then(|v| v.as_bool()) != Some(true) {
                    Err(format!("cloudflare_lookup_failed (HTTP {lcode}): respuesta del proveedor omitida"))
                } else {
                    let matches: Vec<&serde_json::Value> = ljson
                        .get("result")
                        .and_then(|r| r.as_array())
                        .ok_or("cloudflare_invalid_record_list: falta result[]")?
                        .iter().collect();
                    let expected: serde_json::Value = serde_json::from_str(plan.before_snapshot.as_deref()
                        .ok_or("cloudflare_preview_required: recrea el plan para observar TTL y proxy")?).map_err(err)?;
                    let observed = serde_json::Value::Array(matches.iter().map(|record| record_snapshot(record)).collect());
                    if expected != observed { return Err("cloudflare_snapshot_conflict: cambio externo; revisa un nuevo plan".into()); }
                    if plan.provider_record_id.as_deref().is_some_and(|expected| {
                        matches.len() != 1 || matches[0].get("id").and_then(|v| v.as_str()) != Some(expected)
                    }) {
                        return Err("cloudflare_record_identity_conflict: el registro del plan cambio".into());
                    }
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
                                        Ok(("PATCH", format!("{base}/zones/{zid}/dns_records/{safe_id}")))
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
                                        Ok(("PATCH", format!("{base}/zones/{zid}/dns_records/{safe_id}")))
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
        } })();
        write_decision
}

fn abort_before_write(
    ctx: &crate::integrations::Context,
    plan_id: i64,
    action_id: i64,
    owns_action: bool,
    reason: &str,
) {
    let _ = ctx.db(|conn| {
        if owns_action {
            let _ = crate::automation::reconcile_action(conn, action_id, "failed", Some(reason));
        }
        let _ = conn.execute(
            "UPDATE cloudflare_dns_plans SET status = 'approved', updated_at = unixepoch()
             WHERE id = ?1 AND status = 'uncertain'",
            [plan_id],
        );
        Ok(())
    });
}

fn apply_dns_plan_core(
    ctx: &crate::integrations::Context,
    plan_id: i64,
    api_token: Option<String>,
    connection_id: Option<String>,
    api_base_url: Option<String>,
    reservation: Option<&crate::integrations::Invocation>,
) -> Result<DnsPlan, ApplyError> {
    let owns_action = reservation.is_none();

    let secret = connection_secret(connection_id.as_deref(), api_token.as_deref().unwrap_or(""))
        .map_err(ApplyError::Failed)?;
    let token = secret.expose();
    if token.is_empty() {
        return Err(ApplyError::Failed("cloudflare_api_token_required".into()));
    }
    let base = validate_cloudflare_base_url(
        api_base_url.as_deref().unwrap_or("https://api.cloudflare.com/client/v4"),
    )
    .map_err(ApplyError::Failed)?;
    // 1. Validación + reclamación atómica CAS (approved -> uncertain) y liberación del lock ANTES del HTTP.
    let (plan, zone, action_id, root_id) = ctx
        .db(|conn| {
            let plan = read_plan(conn, plan_id)?;
            if plan.status != "approved" {
                return Err(format!("cloudflare_plan_requires_approval: estado actual '{}'", plan.status));
            }
            let zone = read_zone(conn, &plan.zone_id)?;
            if connection_id.as_deref().unwrap_or("default") != zone.connection_id {
                return Err("cloudflare_connection_scope_mismatch".into());
            }
            validate_bound_origin_for_plan(conn, &zone, &plan)?;
            if zone.dns_writer != "cloudflare_direct" {
                return Err("cloudflare_writer_delegated: escritor DNS delegado".into());
            }
            let busy: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM cloudflare_dns_plans WHERE zone_id = ?1
                     AND record_name = ?2 AND status = 'uncertain' AND id != ?3)",
                    params![plan.zone_id, plan.record_name, plan_id],
                    |r| r.get(0),
                )
                .map_err(err)?;
            if busy {
                return Err("cloudflare_record_busy: reconcilia la operacion anterior".into());
            }
            let budget = crate::admission::evaluate_budget(
                conn,
                &zone.project,
                None,
                0,
                None,
                crate::admission::DEFAULT_INTERVENTION_THRESHOLD_PCT,
            )
            .map_err(err)?;
            if budget.budget_exceeded || budget.intervention_required {
                return Err("cloudflare_admission_budget_blocked".into());
            }
            let (action_id, root_id) = if let Some(call) = reservation {
                call.check_reservation(conn)
                    .map_err(|e| format!("cloudflare_reservation_denied: {e}"))?;
                if call.project != zone.project
                    || call.target != format!("{}:{}", zone.zone_id, plan.record_name)
                    || call.input.get("planId").and_then(|v| v.as_i64()) != Some(plan_id)
                    || call.input.get("planHash").and_then(|v| v.as_str()) != Some(plan.plan_hash.as_str())
                {
                    return Err("cloudflare_invocation_scope_mismatch".into());
                }
                let root_id: String = conn
                    .query_row("SELECT root_id FROM automation_actions WHERE id = ?1", [call.action_id], |r| r.get(0))
                    .map_err(err)?;
                (call.action_id, root_id)
            } else {
                let action = crate::automation::reserve_action(
                    conn,
                    crate::automation::ReserveRequest {
                        project: zone.project.clone(),
                        incident_key: format!("cloudflare-plan-{plan_id}"),
                        objective: Some("Apply reviewed DNS plan".into()),
                        policy: Some("manual".into()),
                        kind: "external_mutation".into(),
                        provider: "cloudflare".into(),
                        target_key: format!("{}:{}", zone.zone_id, plan.record_name),
                        head_sha: None,
                        intent_json: serde_json::to_string(&plan).map_err(err)?,
                    },
                    &zone.project,
                )?;
                crate::automation::reconcile_action(conn, action.id, "running", None)?;
                (action.id, action.root_id)
            };
            conn.execute(
                "UPDATE cloudflare_dns_plans SET automation_action_id = ?2, automation_owned = ?3 WHERE id = ?1",
                params![plan_id, action_id, owns_action],
            )
            .map_err(err)?;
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
            Ok((plan, zone, action_id, root_id))
        })
        .map_err(ApplyError::Failed)?;

    // 2. Lookup + resolución de conflictos/ambigüedades SIN retener el lock SQLite.
    let zid = match validate_cf_segment("zone_id", &zone.zone_id) {
        Ok(z) => z,
        Err(e) => {
            abort_before_write(ctx, plan_id, action_id, owns_action, "invalid zone segment");
            return Err(ApplyError::Failed(e));
        }
    };
    let (method, url) = match lookup_write_target(&plan, &zone, token, &base) {
        Ok(pair) => pair,
        Err(e) => {
            // Antes de escribir nada en Cloudflare: restaurar `approved` para permitir revisión/reintento.
            abort_before_write(ctx, plan_id, action_id, owns_action, "preflight rejected");
            return Err(ApplyError::Failed(e));
        }
    };
    let payload = serde_json::json!({
        "type": plan.record_type,
        "name": plan.record_name,
        "content": plan.after_value,
    })
    .to_string();
    let pre_write_check = ctx.db(|conn| {
        if let Some(call) = reservation {
            call.check_reservation(conn)
                .map_err(|e| format!("cloudflare_reservation_denied: {e}"))?;
        }
        validate_bound_origin_for_plan(conn, &zone, &plan)?;
        let status = crate::automation::status(conn, Some(&zone.project))?;
        if status.global_paused
            || status.revocations.iter().any(|r| {
                (r.scope_kind == "provider" && r.scope_value == "cloudflare")
                    || (r.scope_kind == "target" && r.scope_value == format!("{}:{}", zone.zone_id, plan.record_name))
            })
            || !status.roots.iter().any(|r| r.root_id == root_id && r.status == "active")
        {
            return Err("cloudflare_revoked_before_write".into());
        }
        Ok(())
    });
    if let Err(e) = pre_write_check {
        abort_before_write(ctx, plan_id, action_id, owns_action, "aborted before write");
        return Err(ApplyError::Failed(e));
    }

    // 3. Escritura HTTP + lectura de confirmación del registro exacto.
    let write_res = cf_request(method, &url, token, Some(&payload)).and_then(|(code, body)| {
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        if (200..300).contains(&code) && parsed.get("success").and_then(|v| v.as_bool()) == Some(true) {
            let record_id = parsed
                .get("result")
                .and_then(|v| v.get("id"))
                .and_then(|v| v.as_str())
                .ok_or("cloudflare_write_missing_record_id")?;
            let record_id = validate_cf_segment("record_id", record_id)?;
            let (read_code, read_body) =
                cf_request("GET", &format!("{base}/zones/{zid}/dns_records/{record_id}"), token, None)?;
            let observed: serde_json::Value = serde_json::from_str(&read_body).unwrap_or_default();
            let record = &observed["result"];
            if !(200..300).contains(&read_code)
                || observed["success"] != true
                || record["id"].as_str() != Some(record_id.as_str())
                || record["content"].as_str() != Some(plan.after_value.as_str())
                || record["name"].as_str() != Some(plan.record_name.as_str())
                || record["type"].as_str() != Some(plan.record_type.as_str())
            {
                return Err("cloudflare_readback_not_confirmed: concilia antes de reintentar".into());
            }
        }
        Ok((code, body))
    });

    // 4. Re-adquirir lock SQLite y persistir resultado confirmado por el proveedor.
    ctx.db(|conn| match write_res {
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
                if owns_action {
                    crate::automation::reconcile_action(conn, action_id, "succeeded", Some("provider confirmed DNS"))?;
                }
                return set_plan_status_provider_confirmed(conn, plan_id, "applied");
            }
            if owns_action {
                crate::automation::reconcile_action(conn, action_id, "uncertain", Some("write not confirmed"))?;
            }
            // Keep uncertain: reconcile before any further mutation.
            Err(format!("cloudflare_provider_rejected (HTTP {code}): respuesta del proveedor omitida"))
        }
        Err(e) => {
            if owns_action {
                crate::automation::reconcile_action(conn, action_id, "uncertain", Some("transport result unknown"))?;
            }
            Err(e)
        }
    })
    .map_err(ApplyError::Uncertain)
}

fn reconcile_dns_plan_core(
    ctx: &crate::integrations::Context,
    plan_id: i64,
    api_token: Option<String>,
    connection_id: Option<String>,
    api_base_url: Option<String>,
) -> CmdResult<DnsPlan> {
    let base = validate_cloudflare_base_url(
        api_base_url.as_deref().unwrap_or("https://api.cloudflare.com/client/v4"),
    )?;
    let plan = ctx.db(|conn| {
        let plan = read_plan(conn, plan_id)?;
        if plan.status != "uncertain" {
            return Err(format!("cloudflare_reconcile_only_uncertain: estado actual '{}'", plan.status));
        }
        Ok(plan)
    })?;
    let zid = validate_cf_segment("zone_id", &plan.zone_id)?;
    let url = format!(
        "{base}/zones/{zid}/dns_records?type={}&name={}",
        encode_cf_query(&plan.record_type),
        encode_cf_query(&plan.record_name)
    );
    let secret = connection_secret(connection_id.as_deref(), api_token.as_deref().unwrap_or(""))?;
    let (code, body) = cf_request("GET", &url, secret.expose(), None)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(err)?;
    let matched = (200..300).contains(&code)
        && parsed.get("success").and_then(|v| v.as_bool()) == Some(true)
        && parsed
            .get("result")
            .and_then(|r| r.as_array())
            .is_some_and(|arr| {
                arr.len() == 1
                    && arr.iter().filter(|rec| record_matches_reconcile_target(rec, &plan)).count() == 1
            });
    if !matched {
        return Err("cloudflare_reconcile_record_not_confirmed".into());
    }
    let matched_id = parsed
        .get("result")
        .and_then(|r| r.as_array())
        .and_then(|arr| arr.first())
        .and_then(|rec| rec.get("id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    ctx.db(|conn| {
        let current = read_plan(conn, plan_id)?;
        if current.status != "uncertain" {
            return Err(format!("cloudflare_concurrent_transition: estado actual '{}'", current.status));
        }
        if let Some(ref rec_id) = matched_id {
            let _ = conn.execute(
                "UPDATE cloudflare_dns_plans SET provider_record_id = COALESCE(provider_record_id, ?2) WHERE id = ?1",
                params![plan_id, rec_id],
            );
        }
        let action_id: Option<i64> = conn
            .query_row("SELECT automation_action_id FROM cloudflare_dns_plans WHERE id = ?1", [plan_id], |r| r.get(0))
            .map_err(err)?;
        let owns_action: bool = conn
            .query_row("SELECT automation_owned FROM cloudflare_dns_plans WHERE id = ?1", [plan_id], |r| r.get(0))
            .map_err(err)?;
        if let Some(id) = action_id.filter(|_| owns_action) {
            crate::automation::reconcile_action(conn, id, "succeeded", Some("DNS reconciled"))?;
        }
        set_plan_status_provider_confirmed(conn, plan_id, "reconciled")
    })
}

#[tauri::command]
pub async fn cloudflare_dns_plan_reconcile(
    app: AppHandle,
    plan_id: i64,
    api_token: Option<String>,
    connection_id: Option<String>,
    api_base_url: Option<String>,
) -> CmdResult<DnsPlan> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ctx = crate::integrations::Context::new(&state.db, Some(&app));
        reconcile_dns_plan_core(&ctx, plan_id, api_token, connection_id, api_base_url)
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

async fn preview_saved_plan(app: AppHandle, plan: DnsPlan) -> CmdResult<DnsPlan> {
    tauri::async_runtime::spawn_blocking(move || {
        let zone = { let state = app.state::<AppState>(); let conn = state.db.lock().map_err(err)?; read_zone(&conn, &plan.zone_id)? };
        let snapshot = match fetch_plan_snapshot(&plan, &zone) {
            Ok(snapshot) => snapshot,
            Err(reason) => {
                let state = app.state::<AppState>(); let conn = state.db.lock().map_err(err)?;
                conn.execute("UPDATE cloudflare_dns_plans SET status = 'cancelled', updated_at = unixepoch() WHERE id = ?1 AND status = 'planned'", [plan.id]).map_err(err)?;
                return Err(reason);
            }
        };
        let state = app.state::<AppState>(); let conn = state.db.lock().map_err(err)?;
        let changed = conn.execute("UPDATE cloudflare_dns_plans SET before_snapshot = ?2 WHERE id = ?1 AND status = 'planned'",
            params![plan.id, snapshot]).map_err(err)?;
        if changed != 1 { return Err("cloudflare_preview_concurrent_transition".into()); }
        read_plan(&conn, plan.id)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn cloudflare_dns_plan_create(app: AppHandle, input: CreateDnsPlanInput) -> CmdResult<DnsPlan> {
    let plan = { let state = app.state::<AppState>(); let conn = state.db.lock().map_err(err)?; create_dns_plan(&conn, input)? };
    preview_saved_plan(app, plan).await
}

#[tauri::command]
pub async fn cloudflare_dns_plan_rollback(app: AppHandle, plan_id: i64) -> CmdResult<DnsPlan> {
    let plan = { let state = app.state::<AppState>(); let conn = state.db.lock().map_err(err)?; create_rollback_plan(&conn, plan_id)? };
    preview_saved_plan(app, plan).await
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
    fn preflight_blocks_external_proxy_changes_after_preview() {
        use std::io::{Read, Write};
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let zone = save_zone(&conn, "/repo/cf", LinkZoneInput {
            connection_id: None, zone_id: "z".into(), project: "/repo/cf".into(),
            zone_name: "example.com".into(), dns_writer: "cloudflare_direct".into(),
        }).unwrap();
        let mut plan = create_dns_plan(&conn, CreateDnsPlanInput {
            zone_id: "z".into(), record_type: "A".into(), record_name: "app.example.com".into(),
            before_value: Some("203.0.113.1".into()), after_value: "203.0.113.2".into(),
        }).unwrap();
        let original = serde_json::json!({"id":"r1", "type":"A", "name":"app.example.com", "content":"203.0.113.1", "ttl":300, "proxied":false});
        plan.before_snapshot = Some(serde_json::json!([record_snapshot(&original)]).to_string());
        let mut modified = original;
        modified["proxied"] = serde_json::json!(true);
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut bytes = [0; 4096];
            let n = socket.read(&mut bytes).unwrap();
            assert!(String::from_utf8_lossy(&bytes[..n]).starts_with("GET "));
            let body = serde_json::json!({"success":true,"result":[modified]}).to_string();
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
        });
        assert!(lookup_write_target(&plan, &zone, "synthetic-token", &base).unwrap_err().starts_with("cloudflare_snapshot_conflict"));
        server.join().unwrap();
    }

    #[test]
    fn domain_binding_requires_verified_deployment_and_rechecks_origin() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        save_zone(&conn, "/repo/cf", LinkZoneInput {
            connection_id: None, zone_id: "z".into(), project: "/repo/cf".into(),
            zone_name: "example.com".into(), dns_writer: "cloudflare_direct".into(),
        }).unwrap();
        let link = crate::coolify::save_link(&conn, "/repo/cf", crate::coolify::LinkCoolifyInput {
            project: "/repo/cf".into(), environment: "staging".into(), app_id: "app-cf".into(),
            endpoint_url: "https://panel.example.net".into(), auto_deploy_detected: None,
            instance_id: None, coolify_project_id: None, service_kind: None, source_repo: None,
            source_branch: None, deploy_policy: None, health_url: None,
            ingress_host: Some("203.0.113.8".into()), supports_immutable_sha: None, swarm_health_rollback: None,
        }).unwrap();
        let deployment = crate::coolify::plan_deploy(&conn, link.id, "abcdef123", None, None).unwrap();
        assert!(link_verified_domain(&conn, "z", "app.example.com", deployment.id).is_err());
        conn.execute("UPDATE coolify_deployments SET status = 'verified', health_checked_at = unixepoch() WHERE id = ?1", [deployment.id]).unwrap();
        let binding = link_verified_domain(&conn, "z", "app.example.com", deployment.id).unwrap();
        assert_eq!(binding["origin"]["revisionSha"], "abcdef123");
        let zone = read_zone(&conn, "z").unwrap();
        assert!(validate_bound_origin(&conn, &zone, "app.example.com", "A", "203.0.113.9").is_err());
        validate_bound_origin(&conn, &zone, "app.example.com", "A", "203.0.113.8").unwrap();
        conn.execute("UPDATE coolify_deployments SET status = 'failed' WHERE id = ?1", [deployment.id]).unwrap();
        assert!(validate_bound_origin(&conn, &zone, "app.example.com", "A", "203.0.113.8").is_err());
    }

    #[test]
    fn stop_cancels_only_unsent_plans_and_preserves_uncertain() {
        use crate::integrations::ExternalCapability;
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        save_zone(&conn, "/repo/a", LinkZoneInput {
            connection_id: None, zone_id: "z".into(), project: "/repo/a".into(),
            zone_name: "example.com".into(), dns_writer: "cloudflare_direct".into(),
        }).unwrap();
        for (host, status) in [("a.example.com", "approved"), ("b.example.com", "uncertain")] {
            let plan = create_dns_plan(&conn, CreateDnsPlanInput {
                zone_id: "z".into(), record_type: "A".into(), record_name: host.into(),
                before_value: None, after_value: "203.0.113.1".into(),
            }).unwrap();
            transition_dns_plan(&conn, plan.id, "approved").unwrap();
            if status == "uncertain" { set_plan_status_provider_confirmed(&conn, plan.id, status).unwrap(); }
        }
        let db = std::sync::Mutex::new(conn);
        let ctx = crate::integrations::Context::new(&db, None);
        let report = CAPABILITY.revoke_and_stop(&ctx, "fixture stop").unwrap();
        assert_eq!(report.stopped, 1);
        assert_eq!(report.uncertain, 1);
        let repeat = CAPABILITY.revoke_and_stop(&ctx, "fixture stop").unwrap();
        assert_eq!(repeat.stopped, 0);
        assert_eq!(repeat.uncertain, 1);
    }

    #[test]
    fn legacy_token_migrates_once_without_overwriting_existing_secret() {
        let id = uuid::Uuid::new_v4().to_string();
        assert!(connection_secret(Some(&id), "").is_err());
        assert_eq!(connection_secret(Some(&id), "synthetic-one").unwrap().expose(), "synthetic-one");
        assert_eq!(connection_secret(Some(&id), "").unwrap().expose(), "synthetic-one");
        assert!(connection_secret(Some(&id), "synthetic-two").is_err());
        assert_eq!(secrets::read("cloudflare", &id).unwrap().expose(), "synthetic-one");
        secrets::delete("cloudflare", &id).unwrap();
    }

    #[test]
    fn discovery_reads_every_page_without_writing() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for page in 1..=2 {
                let (mut socket, _) = listener.accept().unwrap();
                socket.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
                let mut bytes = [0; 4096];
                let n = socket.read(&mut bytes).unwrap();
                let request = String::from_utf8_lossy(&bytes[..n]);
                assert!(request.starts_with(&format!("GET /zones?per_page=50&page={page} ")));
                let body = serde_json::json!({"success": true,
                    "result": [{"id": format!("zone-{page}"), "name": format!("example{page}.com"), "status": "active"}],
                    "result_info": {"total_pages": 2}}).to_string();
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
            }
        });
        let zones = discover_zones_via_api("synthetic-token", &base).unwrap();
        assert_eq!(zones.len(), 2);
        assert_eq!(zones[1].zone_id, "zone-2");
        server.join().unwrap();
    }

    #[test]
    fn rollback_is_a_new_unapproved_plan_with_record_identity() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        save_zone(&conn, "/repo/a", LinkZoneInput {
            connection_id: None,
            zone_id: "z".into(), project: "/repo/a".into(),
            zone_name: "example.com".into(), dns_writer: "cloudflare_direct".into(),
        }).unwrap();
        let plan = create_dns_plan(&conn, CreateDnsPlanInput {
            zone_id: "z".into(), record_type: "A".into(),
            record_name: "app.example.com".into(), before_value: Some("203.0.113.1".into()),
            after_value: "203.0.113.2".into(),
        }).unwrap();
        assert!(create_rollback_plan(&conn, plan.id).is_err());
        transition_dns_plan(&conn, plan.id, "approved").unwrap();
        conn.execute("UPDATE cloudflare_dns_plans SET provider_record_id = 'record-1' WHERE id = ?1", [plan.id]).unwrap();
        set_plan_status_provider_confirmed(&conn, plan.id, "applied").unwrap();
        let rollback = create_rollback_plan(&conn, plan.id).unwrap();
        assert_ne!(rollback.id, plan.id);
        assert_eq!(rollback.status, "planned");
        assert_eq!(rollback.before_value.as_deref(), Some("203.0.113.2"));
        assert_eq!(rollback.after_value, "203.0.113.1");
        assert_eq!(rollback.provider_record_id.as_deref(), Some("record-1"));
        assert_eq!(read_plan(&conn, plan.id).unwrap().status, "applied");
    }

    #[test]
    fn validates_dns_scope_and_targets_before_persisting() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        save_zone(&conn, "/repo/a", LinkZoneInput {
            connection_id: None,
            zone_id: "z".into(), project: "/repo/a".into(),
            zone_name: "example.com".into(), dns_writer: "cloudflare_direct".into(),
        }).unwrap();
        for (name, kind, value) in [
            ("example.com", "A", "203.0.113.1"),
            ("evil-example.com", "A", "203.0.113.1"),
            ("app.example.com.evil.net", "A", "203.0.113.1"),
            ("_DMARC.example.com", "CNAME", "target.example.com"),
            ("a..example.com", "A", "203.0.113.1"),
            ("app.example.com", "A", "target.example.com"),
            ("app.example.com", "AAAA", "203.0.113.1"),
            ("app.example.com", "CNAME", "https://example.com"),
        ] {
            assert!(create_dns_plan(&conn, CreateDnsPlanInput {
                zone_id: "z".into(), record_type: kind.into(), record_name: name.into(),
                before_value: None, after_value: value.into(),
            }).is_err(), "accepted {name} {kind} {value}");
        }
        let plan = create_dns_plan(&conn, CreateDnsPlanInput {
            zone_id: "z".into(), record_type: "CNAME".into(),
            record_name: "APP.Example.COM.".into(), before_value: None,
            after_value: "Target.Example.COM.".into(),
        }).unwrap();
        assert_eq!(plan.record_name, "app.example.com");
        assert_eq!(normalize_dns_name("m\u{fc}nchen.example.com").unwrap(), "xn--mnchen-3ya.example.com");
        assert_eq!(plan.after_value, "target.example.com");
        let mut changed = plan.clone();
        changed.after_value = "other.example.com".into();
        assert_ne!(dns_plan_hash(&changed), plan.plan_hash);
        let mut status_only = plan.clone();
        status_only.status = "approved".into();
        assert_eq!(dns_plan_hash(&status_only), plan.plan_hash);
        assert_eq!(conn.query_row("SELECT count(*) FROM cloudflare_dns_plans", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    }

    #[test]
    fn enforces_single_dns_writer_blocks_mx_txt_wildcards_and_requires_approval_before_apply() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let delegated = save_zone(
            &conn,
            "/repo/a",
            LinkZoneInput {
                connection_id: None,
                zone_id: "z-delegated".into(),
                project: "/repo/a".into(),
                zone_name: "app.example.com".into(),
                dns_writer: "coolify_delegated".into(),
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
                connection_id: None,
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
                // Reconciliation after a write response without confirmation.
                ("HTTP/1.1 200 OK", r#"{"success":true,"result":[{"id":"rec-1","content":"203.0.113.10"}]}"#),
                // 4: GET lookup for p2 (existing with matching beforeValue -> UPDATE via PATCH)
                ("HTTP/1.1 200 OK", r#"{"success":true,"result":[{"id":"rec-2","content":"203.0.113.19"}]}"#),
                // 5: PATCH update for p2 -> DROP -> uncertain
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
                    assert!(req.to_ascii_lowercase().contains("authorization: bearer cf-tok-1"), "{req}");
                }
                if idx == 4 {
                    assert!(req.starts_with("PATCH /zones/z-live/dns_records/rec-2 "), "{req}");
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
                connection_id: None,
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
        conn.execute("UPDATE cloudflare_dns_plans SET before_snapshot = '[]' WHERE id = ?1", [p1.id]).unwrap();
        transition_dns_plan(&conn, p1.id, "approved").unwrap();
        let base = format!("http://{addr}");

        // A write response without confirmation must block retries until read reconciliation.
        assert!(apply_dns_plan_via_api(&conn, p1.id, "cf-tok-1", &base).is_err());
        assert_eq!(read_plan(&conn, p1.id).unwrap().status, "uncertain");
        assert!(apply_dns_plan_via_api(&conn, p1.id, "cf-tok-1", &base).is_err());
        let reconciled = reconcile_dns_plan_via_api(&conn, p1.id, "cf-tok-1", &base).unwrap();
        assert_eq!(reconciled.status, "reconciled");

        // Update with matching beforeValue uses PATCH; dropped connection marks uncertain, then GET reconciles.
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
        let snapshot = serde_json::json!([record_snapshot(&serde_json::json!({"id":"rec-2","content":"203.0.113.19"}))]);
        conn.execute("UPDATE cloudflare_dns_plans SET before_snapshot = ?2 WHERE id = ?1", params![p2.id, snapshot.to_string()]).unwrap();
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
                connection_id: None,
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

    fn reserve_dispatcher_action(
        conn: &mut Connection,
        project: &str,
        encargo_id: i64,
        operation: &str,
        target: &str,
        key: &str,
        input: &serde_json::Value,
    ) -> i64 {
        let action = crate::automation::reserve_action(
            conn,
            crate::automation::ReserveRequest {
                project: project.into(),
                incident_key: format!("joint-{key}"),
                objective: Some("Joint Coolify->Cloudflare test".into()),
                policy: Some("manual".into()),
                kind: "external_mutation".into(),
                provider: "cloudflare".into(),
                target_key: target.into(),
                head_sha: None,
                intent_json: input.to_string(),
            },
            project,
        )
        .unwrap();
        conn.execute(
            "UPDATE automation_actions SET encargo_id = ?2, operation = ?3, idempotency_key = ?4 WHERE id = ?1",
            params![action.id, encargo_id, operation, key],
        )
        .unwrap();
        crate::automation::reconcile_action(conn, action.id, "running", None).unwrap();
        action.id
    }

    #[test]
    fn coolify_to_cloudflare_full_lifecycle_verify_and_rollback() {
        use std::io::{Read, Write};
        use crate::integrations::{ExternalCapability, Invocation, Outcome};

        let conn_id = format!("cf-joint-{}", uuid::Uuid::new_v4());
        secrets::save("cloudflare", &conn_id, &Secret::new("synthetic-cf-token").unwrap()).unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let steps: [(&str, &str, &str); 12] = [
                // 0: preview before apply
                ("GET /zones/z-joint/dns_records?name=app%2Eexample%2Ecom ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.10","ttl":300,"proxied":true}]}"#),
                // 1: pre-apply lookup
                ("GET /zones/z-joint/dns_records?type=A&name=app%2Eexample%2Ecom ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.10","ttl":300,"proxied":true}]}"#),
                // 2: apply PATCH -> 203.0.113.50
                ("PATCH /zones/z-joint/dns_records/rec-100 ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.50","ttl":300,"proxied":true}}"#),
                // 3: readback GET
                ("GET /zones/z-joint/dns_records/rec-100 ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.50","ttl":300,"proxied":true}}"#),
                // 4: verify provider records
                ("GET /zones/z-joint/dns_records?name=app%2Eexample%2Ecom&type=A ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.50","ttl":300,"proxied":true}]}"#),
                // 5: verify zone TLS
                ("GET /zones/z-joint/settings/ssl ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":{"value":"strict"}}"#),
                // 6: verify DoH DNS propagation
                ("GET /dns-query?name=app%2Eexample%2Ecom&type=A ", "HTTP/1.1 200 OK",
                 r#"{"Status":0,"Answer":[{"name":"app.example.com","type":1,"data":"203.0.113.50"}]}"#),
                // 7: verify HTTPS availability
                ("GET /app-health ", "HTTP/1.1 200 OK", "ok"),
                // 8: rollback preview
                ("GET /zones/z-joint/dns_records?name=app%2Eexample%2Ecom ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.50","ttl":300,"proxied":true}]}"#),
                // 9: rollback lookup
                ("GET /zones/z-joint/dns_records?type=A&name=app%2Eexample%2Ecom ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.50","ttl":300,"proxied":true}]}"#),
                // 10: rollback PATCH -> 203.0.113.10
                ("PATCH /zones/z-joint/dns_records/rec-100 ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.10","ttl":300,"proxied":true}}"#),
                // 11: rollback readback GET
                ("GET /zones/z-joint/dns_records/rec-100 ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":{"id":"rec-100","type":"A","name":"app.example.com","content":"203.0.113.10","ttl":300,"proxied":true}}"#),
            ];
            for (idx, (expected_prefix, status, body)) in steps.into_iter().enumerate() {
                let (mut sock, _) = listener.accept().unwrap();
                sock.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
                let mut buf = [0u8; 4096];
                let n = sock.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_prefix), "step {idx}: expected `{expected_prefix}`, got `{req}`");
                if idx == 2 {
                    assert!(req.contains("\"content\":\"203.0.113.50\""), "apply PATCH payload: {req}");
                    assert!(!req.contains("\"proxied\""), "PATCH must preserve proxied: {req}");
                }
                if idx == 10 {
                    assert!(req.contains("\"content\":\"203.0.113.10\""), "rollback PATCH payload: {req}");
                }
                let resp = format!("{status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                sock.write_all(resp.as_bytes()).unwrap();
            }
        });

        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let zone = save_zone(&conn, "/repo/joint", LinkZoneInput {
            connection_id: Some(conn_id.clone()),
            zone_id: "z-joint".into(),
            project: "/repo/joint".into(),
            zone_name: "example.com".into(),
            dns_writer: "cloudflare_direct".into(),
        }).unwrap();

        // 1. Coolify deployment: unverified must be rejected; verified allows binding.
        let link = crate::coolify::save_link(&conn, "/repo/joint", crate::coolify::LinkCoolifyInput {
            project: "/repo/joint".into(),
            environment: "staging".into(),
            app_id: "app-joint".into(),
            endpoint_url: "https://panel.example.net".into(),
            auto_deploy_detected: None,
            instance_id: None,
            coolify_project_id: None,
            service_kind: None,
            source_repo: None,
            source_branch: None,
            deploy_policy: None,
            health_url: Some("https://app.example.com/health".into()),
            ingress_host: Some("203.0.113.50".into()),
            supports_immutable_sha: Some(true),
            swarm_health_rollback: None,
        }).unwrap();
        let dep = crate::coolify::plan_deploy(&conn, link.id, "abcdef1234567890", None, None).unwrap();
        assert!(link_verified_domain(&conn, "z-joint", "app.example.com", dep.id).is_err());

        conn.execute(
            "UPDATE coolify_deployments SET status = 'verified', health_checked_at = unixepoch() WHERE id = ?1",
            [dep.id],
        ).unwrap();
        let binding = link_verified_domain(&conn, "z-joint", "app.example.com", dep.id).unwrap();
        assert_eq!(binding["origin"]["targetHost"], "203.0.113.50");
        assert_eq!(binding["origin"]["revisionSha"], "abcdef1234567890");

        // 2. DNS plan -> preview -> approve.
        let plan = create_dns_plan(&conn, CreateDnsPlanInput {
            zone_id: "z-joint".into(),
            record_type: "A".into(),
            record_name: "app.example.com".into(),
            before_value: Some("203.0.113.10".into()),
            after_value: "203.0.113.50".into(),
        }).unwrap();
        let snap = fetch_plan_snapshot_with_base(&plan, &zone, &base).unwrap();
        conn.execute("UPDATE cloudflare_dns_plans SET before_snapshot = ?2 WHERE id = ?1", params![plan.id, snap]).unwrap();
        let approved = transition_dns_plan(&conn, plan.id, "approved").unwrap();

        // 3. Apply via ExternalCapability with verified reservation.
        let apply_input = serde_json::json!({
            "planId": approved.id,
            "planHash": approved.plan_hash,
            "connectionId": conn_id,
            "apiBaseUrl": base,
        });
        let action_id = reserve_dispatcher_action(
            &mut conn, "/repo/joint", 1, "cloudflare.apply_dns", "z-joint:app.example.com", "k-apply-1", &apply_input,
        );
        let db = std::sync::Mutex::new(conn);
        let ctx = crate::integrations::Context::new(&db, None);
        let call = Invocation {
            action_id,
            operation: "cloudflare.apply_dns",
            project: "/repo/joint",
            encargo_id: 1,
            target: "z-joint:app.example.com",
            head_sha: None,
            idempotency_key: "k-apply-1",
            input: &apply_input,
        };
        match CAPABILITY.execute(&ctx, &call) {
            Outcome::Succeeded(val) => {
                assert_eq!(val["status"], "applied");
                assert_eq!(val["providerRecordId"], "rec-100");
            }
            other => panic!("expected Succeeded on apply, got {other:?}"),
        }
        // Dispatcher reconciles the reservation it owns before starting rollback on the same target.
        ctx.db(|c| crate::automation::reconcile_action(c, action_id, "succeeded", Some("dispatcher confirmed"))).unwrap();

        // 4. Verify DNS/TLS/HTTPS via ExternalCapability.
        let verify_input = serde_json::json!({
            "planId": approved.id,
            "connectionId": conn_id,
            "apiBaseUrl": base,
            "dohBaseUrl": format!("{base}/dns-query"),
            "httpsUrl": format!("{base}/app-health"),
        });
        let verify_call = Invocation {
            action_id,
            operation: "cloudflare.verify",
            project: "/repo/joint",
            encargo_id: 1,
            target: "z-joint:app.example.com",
            head_sha: None,
            idempotency_key: "k-verify-1",
            input: &verify_input,
        };
        match CAPABILITY.execute(&ctx, &verify_call) {
            Outcome::Succeeded(val) => {
                assert_eq!(val["providerRecordMatchesPlan"], true);
                assert_eq!(val["zoneTls"]["strictVerified"], true);
                assert_eq!(val["httpStatus"], 200);
                assert_eq!(val["httpsTransportVerified"], true);
                assert_eq!(val["deploymentRevisionVerified"], false);
                assert_eq!(val["qaVerified"], false);
            }
            other => panic!("expected Succeeded on verify, got {other:?}"),
        }

        // 5. Rollback -> new unapproved plan -> preview -> approve -> apply.
        let rollback = ctx.db(|c| create_rollback_plan(c, approved.id)).unwrap();
        assert_eq!(rollback.status, "planned");
        assert_eq!(rollback.before_value.as_deref(), Some("203.0.113.50"));
        assert_eq!(rollback.after_value, "203.0.113.10");
        assert_eq!(rollback.provider_record_id.as_deref(), Some("rec-100"));
        let rb_snap = fetch_plan_snapshot_with_base(&rollback, &zone, &base).unwrap();
        let rb_approved = ctx.db(|c| {
            c.execute("UPDATE cloudflare_dns_plans SET before_snapshot = ?2 WHERE id = ?1", params![rollback.id, rb_snap]).map_err(err)?;
            transition_dns_plan(c, rollback.id, "approved")
        }).unwrap();
        let rb_input = serde_json::json!({
            "planId": rb_approved.id,
            "planHash": rb_approved.plan_hash,
            "connectionId": conn_id,
            "apiBaseUrl": base,
        });
        let rb_action_id = ctx.db(|c| Ok(reserve_dispatcher_action(
            c, "/repo/joint", 1, "cloudflare.apply_dns", "z-joint:app.example.com", "k-rb-1", &rb_input,
        ))).unwrap();
        let rb_call = Invocation {
            action_id: rb_action_id,
            operation: "cloudflare.apply_dns",
            project: "/repo/joint",
            encargo_id: 1,
            target: "z-joint:app.example.com",
            head_sha: None,
            idempotency_key: "k-rb-1",
            input: &rb_input,
        };
        match CAPABILITY.execute(&ctx, &rb_call) {
            Outcome::Succeeded(val) => {
                assert_eq!(val["status"], "applied");
                assert_eq!(val["afterValue"], "203.0.113.10");
            }
            other => panic!("expected Succeeded on rollback, got {other:?}"),
        }

        server.join().unwrap();
        let _ = secrets::delete("cloudflare", &conn_id);
    }

    #[test]
    fn coolify_to_cloudflare_blocks_changed_target_unverified_deploy_and_reconciles_uncertain() {
        use std::io::{Read, Write};
        use crate::integrations::{ExternalCapability, Invocation, Outcome};

        let conn_id = format!("cf-edge-{}", uuid::Uuid::new_v4());
        secrets::save("cloudflare", &conn_id, &Secret::new("synthetic-edge-token").unwrap()).unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let steps: [(&str, &str, &str); 4] = [
                // 0: changed target in Cloudflare before apply -> blocks before write
                ("GET /zones/z-edge/dns_records?type=A&name=edge%2Eexample%2Ecom ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-200","type":"A","name":"edge.example.com","content":"203.0.113.99","ttl":300,"proxied":false}]}"#),
                // 1: matching lookup for uncertain write
                ("GET /zones/z-edge/dns_records?type=A&name=edge%2Eexample%2Ecom ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-200","type":"A","name":"edge.example.com","content":"203.0.113.10","ttl":300,"proxied":false}]}"#),
                // 2: PATCH drops connection -> uncertain
                ("PATCH /zones/z-edge/dns_records/rec-200 ", "DROP", ""),
                // 3: reconcile GET confirms 203.0.113.50
                ("GET /zones/z-edge/dns_records?type=A&name=edge%2Eexample%2Ecom ", "HTTP/1.1 200 OK",
                 r#"{"success":true,"result":[{"id":"rec-200","type":"A","name":"edge.example.com","content":"203.0.113.50","ttl":300,"proxied":false}]}"#),
            ];
            for (idx, (expected_prefix, status, body)) in steps.into_iter().enumerate() {
                let (mut sock, _) = listener.accept().unwrap();
                sock.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
                let mut buf = [0u8; 4096];
                let n = sock.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_prefix), "step {idx}: expected `{expected_prefix}`, got `{req}`");
                if status == "DROP" {
                    drop(sock);
                    continue;
                }
                let resp = format!("{status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                sock.write_all(resp.as_bytes()).unwrap();
            }
        });

        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        save_zone(&conn, "/repo/edge", LinkZoneInput {
            connection_id: Some(conn_id.clone()),
            zone_id: "z-edge".into(),
            project: "/repo/edge".into(),
            zone_name: "example.com".into(),
            dns_writer: "cloudflare_direct".into(),
        }).unwrap();
        let link = crate::coolify::save_link(&conn, "/repo/edge", crate::coolify::LinkCoolifyInput {
            project: "/repo/edge".into(),
            environment: "staging".into(),
            app_id: "app-edge".into(),
            endpoint_url: "https://panel.example.net".into(),
            auto_deploy_detected: None,
            instance_id: None,
            coolify_project_id: None,
            service_kind: None,
            source_repo: None,
            source_branch: None,
            deploy_policy: None,
            health_url: None,
            ingress_host: Some("203.0.113.50".into()),
            supports_immutable_sha: None,
            swarm_health_rollback: None,
        }).unwrap();
        let dep = crate::coolify::plan_deploy(&conn, link.id, "1234567890abcdef", None, None).unwrap();
        conn.execute(
            "UPDATE coolify_deployments SET status = 'verified', health_checked_at = unixepoch() WHERE id = ?1",
            [dep.id],
        ).unwrap();
        link_verified_domain(&conn, "z-edge", "edge.example.com", dep.id).unwrap();

        let plan = create_dns_plan(&conn, CreateDnsPlanInput {
            zone_id: "z-edge".into(),
            record_type: "A".into(),
            record_name: "edge.example.com".into(),
            before_value: Some("203.0.113.10".into()),
            after_value: "203.0.113.50".into(),
        }).unwrap();
        let snap = serde_json::json!([record_snapshot(&serde_json::json!({
            "id": "rec-200", "type": "A", "name": "edge.example.com", "content": "203.0.113.10", "ttl": 300, "proxied": false
        }))]).to_string();
        conn.execute("UPDATE cloudflare_dns_plans SET before_snapshot = ?2 WHERE id = ?1", params![plan.id, snap]).unwrap();
        let approved = transition_dns_plan(&conn, plan.id, "approved").unwrap();
        let input = serde_json::json!({
            "planId": approved.id,
            "planHash": approved.plan_hash,
            "connectionId": conn_id,
            "apiBaseUrl": base,
        });

        // Case A: invalid reservation -> Failed, zero HTTP calls.
        let action_id = reserve_dispatcher_action(
            &mut conn, "/repo/edge", 1, "cloudflare.apply_dns", "z-edge:edge.example.com", "k-edge-1", &input,
        );
        let db = std::sync::Mutex::new(conn);
        let ctx = crate::integrations::Context::new(&db, None);
        let bad_call = Invocation {
            action_id: action_id + 999,
            operation: "cloudflare.apply_dns",
            project: "/repo/edge",
            encargo_id: 1,
            target: "z-edge:edge.example.com",
            head_sha: None,
            idempotency_key: "k-edge-1",
            input: &input,
        };
        match CAPABILITY.execute(&ctx, &bad_call) {
            Outcome::Failed(e) => assert!(e.starts_with("cloudflare_reservation_denied:"), "{e}"),
            other => panic!("expected Failed on invalid reservation, got {other:?}"),
        }

        // Case B: unverified deployment after binding -> Failed, zero HTTP calls, plan remains approved.
        ctx.db(|c| {
            c.execute("UPDATE coolify_deployments SET status = 'failed' WHERE id = ?1", [dep.id]).map_err(err)?;
            Ok(())
        }).unwrap();
        let good_call = Invocation { action_id, ..bad_call };
        match CAPABILITY.execute(&ctx, &good_call) {
            Outcome::Failed(e) => assert!(e.starts_with("coolify_deployment_not_verified:"), "{e}"),
            other => panic!("expected Failed on unverified deploy, got {other:?}"),
        }
        assert_eq!(ctx.db(|c| read_plan(c, approved.id)).unwrap().status, "approved");

        // Restore verified deployment.
        ctx.db(|c| {
            c.execute("UPDATE coolify_deployments SET status = 'verified', health_checked_at = unixepoch() WHERE id = ?1", [dep.id]).map_err(err)?;
            Ok(())
        }).unwrap();

        // Case C: changed target in Cloudflare -> Failed before write, plan restored to approved.
        match CAPABILITY.execute(&ctx, &good_call) {
            Outcome::Failed(e) => assert!(e.starts_with("cloudflare_snapshot_conflict:"), "{e}"),
            other => panic!("expected Failed on changed target, got {other:?}"),
        }
        assert_eq!(ctx.db(|c| read_plan(c, approved.id)).unwrap().status, "approved");

        // Case D: PATCH drops connection -> Uncertain, retry blocked, reconcile resolves to Succeeded.
        match CAPABILITY.execute(&ctx, &good_call) {
            Outcome::Uncertain(_) => {}
            other => panic!("expected Uncertain on dropped PATCH, got {other:?}"),
        }
        assert_eq!(ctx.db(|c| read_plan(c, approved.id)).unwrap().status, "uncertain");
        match CAPABILITY.execute(&ctx, &good_call) {
            Outcome::Failed(e) => assert!(e.starts_with("cloudflare_plan_requires_approval:"), "{e}"),
            other => panic!("expected Failed on retry while uncertain, got {other:?}"),
        }
        match CAPABILITY.reconcile(&ctx, &good_call) {
            Outcome::Succeeded(val) => {
                assert_eq!(val["status"], "reconciled");
                assert_eq!(val["providerRecordId"], "rec-200");
            }
            other => panic!("expected Succeeded on reconcile, got {other:?}"),
        }

        server.join().unwrap();
        let _ = secrets::delete("cloudflare", &conn_id);
    }
}

#[cfg(test)]
#[path = "../tests/autonomia_cola/cloudflare.rs"]
mod autonomia_cola_tests;
