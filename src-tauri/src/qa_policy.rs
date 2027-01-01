//! Contrato de sesiones Browser QA, lease/cesión al usuario y política anti-SSRF (QA-02, QA-06).
use std::net::IpAddr;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Url};

use crate::{err, workspace, AppState, CmdResult};

pub fn migrate_h4(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS qa_runs (
      id TEXT PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES qa_sessions(id), actor TEXT NOT NULL,
      head_sha TEXT NOT NULL, action_id INTEGER NOT NULL, evidence_dir TEXT NOT NULL,
      sequence INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'running', created_at INTEGER NOT NULL DEFAULT (unixepoch()));
      CREATE TABLE IF NOT EXISTS qa_evidence (
      run_id TEXT NOT NULL REFERENCES qa_runs(id), sequence INTEGER NOT NULL, status TEXT NOT NULL,
      path TEXT NOT NULL, PRIMARY KEY(run_id,sequence));
      CREATE TABLE IF NOT EXISTS qa_public_origin_grants (
      session_id INTEGER PRIMARY KEY REFERENCES qa_sessions(id), origin TEXT NOT NULL,
      actor TEXT NOT NULL, lease_generation INTEGER NOT NULL, expires_at INTEGER NOT NULL);")
}

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS qa_sessions (
           id            INTEGER PRIMARY KEY,
           project       TEXT NOT NULL,
           workspace_id  TEXT NOT NULL,
           page_key      TEXT NOT NULL,
           lease_holder  TEXT NOT NULL DEFAULT 'none' CHECK(lease_holder IN ('none','agent','user')),
           status        TEXT NOT NULL DEFAULT 'idle'
                         CHECK(status IN ('idle','running','paused','user_control','stopped')),
           allowlist        TEXT NOT NULL DEFAULT '[]',
           lease_generation INTEGER NOT NULL DEFAULT 1,
           updated_at       INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, workspace_id, page_key)
         );
         CREATE TABLE IF NOT EXISTS qa_mutation_approvals (
           token_hash       TEXT PRIMARY KEY,
           session_id       INTEGER NOT NULL REFERENCES qa_sessions(id) ON DELETE CASCADE,
           lease_generation INTEGER NOT NULL DEFAULT 1,
           origin           TEXT NOT NULL,
           actor_id         TEXT NOT NULL DEFAULT '',
           action_kind      TEXT NOT NULL DEFAULT '',
           target_selector  TEXT NOT NULL DEFAULT '',
           params_hash      TEXT NOT NULL DEFAULT '',
           action_summary   TEXT NOT NULL,
           expires_at       INTEGER NOT NULL,
           consumed_at      INTEGER
         );
         CREATE INDEX IF NOT EXISTS qa_mutation_approvals_session
           ON qa_mutation_approvals(session_id, consumed_at);",
    )?;
    crate::db::add_columns(
        conn,
        "qa_sessions",
        &[("lease_generation", "INTEGER NOT NULL DEFAULT 1")],
    )?;
    crate::db::add_columns(
        conn,
        "qa_mutation_approvals",
        &[
            ("lease_generation", "INTEGER NOT NULL DEFAULT 1"),
            ("actor_id", "TEXT NOT NULL DEFAULT ''"),
            ("action_kind", "TEXT NOT NULL DEFAULT ''"),
            ("target_selector", "TEXT NOT NULL DEFAULT ''"),
            ("params_hash", "TEXT NOT NULL DEFAULT ''"),
        ],
    )?;
    migrate_h4(conn)
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QaSession {
    pub id: i64,
    pub project: String,
    pub workspace_id: String,
    pub page_key: String,
    pub lease_holder: String,
    pub status: String,
    pub allowlist: Vec<String>,
    pub lease_generation: i64,
    pub updated_at: i64,
}

/// Initial runtime supports only a numeric loopback origin bound to a configured
/// service of this project. DNS aliases and arbitrary ports never reach Chromium.
pub fn runtime_origins(conn: &Connection, session: &QaSession) -> CmdResult<Vec<String>> {
    if session.allowlist.len() != 1 { return Err("qa_single_service_required".into()); }
    let url=Url::parse(&session.allowlist[0]).map_err(err)?;
    if url.scheme()=="https" && url.port_or_known_default()==Some(443) {
        crate::integrations::http::validate_url(url.as_str(),&crate::integrations::http::Policy::public(&[])).map_err(err)?;
        let granted:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM qa_public_origin_grants WHERE session_id=?1 AND origin=?2 AND lease_generation=?3 AND expires_at>=unixepoch())",
            params![session.id,session.allowlist[0],session.lease_generation],|r|r.get(0)).map_err(err)?;
        if !granted {return Err("qa_https_origin_grant_required".into());}
        return Ok(session.allowlist.clone());
    }
    let raw = crate::db::get_setting(conn, &format!("local-services:{}", session.project)).map_err(err)?
        .ok_or("qa_workspace_service_required")?;
    let services: Vec<serde_json::Value> = serde_json::from_str(&raw).map_err(err)?;
    if session.allowlist.len() != 1 { return Err("qa_single_service_required".into()); }
    for origin in &session.allowlist {
        let url = Url::parse(origin).map_err(err)?;
        if url.scheme() != "http" || url.host_str() != Some("127.0.0.1") || url.port().is_none()
            || !services.iter().any(|s| s["port"].as_u64() == url.port().map(u64::from)) {
            return Err("qa_workspace_port_denied".into());
        }
    }
    Ok(session.allowlist.clone())
}

/// Explicit UI decision for a single public HTTPS origin, read-only and lease-bound.
#[tauri::command]
pub fn qa_public_origin_grant(app:AppHandle,session_id:i64,actor_id:String,project:Option<String>) -> CmdResult<i64> {
    let state=app.state::<AppState>();let conn=state.db.lock().map_err(err)?;
    require_project(&conn,session_id,project.as_deref())?;
    grant_public_origin(&conn,session_id,&actor_id)
}

pub fn grant_public_origin(conn:&Connection,session_id:i64,actor:&str) -> CmdResult<i64> {
    bounded(actor, MAX_ACTOR_BYTES, "actorId")?;
    let s=read_session(conn,session_id)?;
    if actor.trim().is_empty() || s.allowlist.len()!=1 || s.lease_holder!="agent" || s.status!="running" {
        return Err("qa_https_grant_invalid_session".into());
    }
    let url=Url::parse(&s.allowlist[0]).map_err(err)?;
    if url.scheme()!="https" || url.port_or_known_default()!=Some(443) {return Err("qa_https_port_required".into());}
    crate::integrations::http::validate_url(url.as_str(),&crate::integrations::http::Policy::public(&[])).map_err(err)?;
    conn.query_row("INSERT INTO qa_public_origin_grants(session_id,origin,actor,lease_generation,expires_at) VALUES(?1,?2,?3,?4,unixepoch()+300)
       ON CONFLICT(session_id) DO UPDATE SET origin=excluded.origin,actor=excluded.actor,lease_generation=excluded.lease_generation,expires_at=excluded.expires_at RETURNING expires_at",
       params![session_id,s.allowlist[0],actor,s.lease_generation], |row| row.get(0)).map_err(err)
}

pub fn authorize_runtime_actor(conn:&Connection,session:&QaSession,actor:&str) -> CmdResult<()> {
    if session.allowlist.first().is_some_and(|o|o.starts_with("https:")) {
        let bound:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM qa_public_origin_grants WHERE session_id=?1 AND actor=?2 AND lease_generation=?3 AND expires_at>=unixepoch())",
            params![session.id,actor,session.lease_generation],|r|r.get(0)).map_err(err)?;
        if !bound {return Err("qa_https_actor_denied".into());}
    }
    Ok(())
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct QaActionCheck {
    pub session_id: i64,
    pub url: String,
    pub mutating: bool,
    /// Campo heredado: nunca autoriza por sí solo una mutación en el backend.
    #[serde(default)]
    pub mutating_authorized: bool,
    /// Identidad del actor que solicita la acción (ej. `agent:claude:42`).
    #[serde(default)]
    pub actor_id: Option<String>,
    /// Tipo concreto de acción (ej. `click`, `submit`, `delete`).
    #[serde(default)]
    pub action_kind: Option<String>,
    /// Destino concreto en la página (selector o ruta objetivo).
    #[serde(default)]
    pub target_selector: Option<String>,
    /// Parámetros serializados de la operación mutante (vinculados al hash de aprobación).
    #[serde(default)]
    pub params_json: Option<String>,
    /// Token de aprobación de un solo uso emitido por `grant_mutation_approval`.
    #[serde(default)]
    pub approval_token: Option<String>,
    pub touches_auth_or_captcha: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QaMutationGrant {
    pub token: String,
    pub session_id: i64,
    pub lease_generation: i64,
    pub origin: String,
    pub actor_id: String,
    pub action_kind: String,
    pub target_selector: String,
    pub params_hash: String,
    pub action_summary: String,
    pub expires_at: i64,
}

/// Límites de entrada (CA-08): todo lo que se persiste o se compara tiene tamaño acotado.
const MAX_URL_BYTES: usize = 8192;
const MAX_ORIGINS: usize = 16;
const MAX_KEY_BYTES: usize = 256;
const MAX_ACTOR_BYTES: usize = 128;
const MAX_KIND_BYTES: usize = 64;
const MAX_TARGET_BYTES: usize = 2048;
const MAX_SUMMARY_BYTES: usize = 1000;
const MAX_PARAMS_BYTES: usize = 64 * 1024;

/// Campo identificador acotado y sin caracteres de control.
fn bounded(value: &str, max: usize, field: &str) -> CmdResult<()> {
    if value.len() > max || value.chars().any(char::is_control) {
        return Err(format!("qa_input_invalid: {field} supera {max} bytes o contiene caracteres de control"));
    }
    Ok(())
}

/// Con `project` (ya resuelto), la sesión QA debe pertenecer a ese proyecto (CA-04).
pub fn session_in_project(conn: &Connection, session_id: i64, project: Option<&str>) -> CmdResult<QaSession> {
    let session = read_session(conn, session_id)?;
    if project.is_some_and(|p| p != session.project) {
        return Err("qa_project_mismatch: la sesión QA pertenece a otro proyecto".into());
    }
    Ok(session)
}

/// `project` es opcional para no romper el contrato IPC vigente; si llega, se resuelve y se exige.
fn require_project(conn: &Connection, session_id: i64, project: Option<&str>) -> CmdResult<()> {
    let resolved = project.map(|p| workspace::project_path(conn, p)).transpose()?;
    session_in_project(conn, session_id, resolved.as_deref()).map(|_| ())
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// Las órdenes llegan en JSON desde JavaScript y se serializan de nuevo en el
/// runtime. El orden de las claves no forma parte del permiso.
fn mutation_params_hash(raw: &str) -> String {
    if let Ok(mut value) = serde_json::from_str::<serde_json::Value>(raw) {
        value.sort_all_objects();
        return sha256_hex(&value.to_string());
    }
    sha256_hex(raw.trim())
}

/// Retira solo la concesión indicada de la generación vigente.
pub fn revoke_grant(
    conn: &Connection,
    session_id: i64,
    actor_id: &str,
    token: Option<&str>,
) -> CmdResult<bool> {
    let removed = if let Some(token) = token {
        bounded(token, 128, "token")?;
        conn.execute(
            "DELETE FROM qa_mutation_approvals
             WHERE session_id = ?1 AND actor_id = ?2 AND token_hash = ?3
               AND consumed_at IS NULL
               AND lease_generation = (SELECT lease_generation FROM qa_sessions WHERE id = ?1)",
            params![session_id, actor_id, sha256_hex(token)],
        )
    } else {
        conn.execute(
            "DELETE FROM qa_public_origin_grants
             WHERE session_id = ?1 AND actor = ?2
               AND lease_generation = (SELECT lease_generation FROM qa_sessions WHERE id = ?1)",
            params![session_id, actor_id],
        )
    }
    .map_err(err)?;
    Ok(removed == 1)
}

#[tauri::command]
pub fn qa_grant_revoke(
    app: AppHandle,
    session_id: i64,
    actor_id: String,
    token: Option<String>,
    project: String,
) -> CmdResult<bool> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    require_project(&conn, session_id, Some(&project))?;
    revoke_grant(&conn, session_id, &actor_id, token.as_deref())
}

/// Emite un token de aprobación de un solo uso ligado a
/// `(session_id, lease_generation, origin, actor_id, action_kind, target_selector, params_hash)`.
#[allow(clippy::too_many_arguments)]
pub fn grant_mutation_approval(
    conn: &Connection,
    session_id: i64,
    actor_id: &str,
    action_kind: &str,
    target_url: &str,
    target_selector: &str,
    params_json: &str,
    action_summary: &str,
    ttl_secs: i64,
) -> CmdResult<QaMutationGrant> {
    let actor = actor_id.trim();
    let kind = action_kind.trim();
    let target = target_selector.trim();
    let summary = action_summary.trim();
    if actor.is_empty() || kind.is_empty() || target.is_empty() || summary.is_empty() {
        return Err(
            "qa_mutation_binding_required: actorId, actionKind, targetSelector y resumen son obligatorios"
                .into(),
        );
    }
    bounded(actor, MAX_ACTOR_BYTES, "actorId")?;
    bounded(kind, MAX_KIND_BYTES, "actionKind")?;
    if target.len() > MAX_TARGET_BYTES || summary.len() > MAX_SUMMARY_BYTES || params_json.len() > MAX_PARAMS_BYTES {
        return Err("qa_input_invalid: targetSelector, resumen o parámetros superan su límite".into());
    }
    let session = read_session(conn, session_id)?;
    let origin = validate_target_url(target_url, &session.allowlist)?;
    let ttl = ttl_secs.clamp(10, 300);
    let now: i64 = conn
        .query_row("SELECT unixepoch()", [], |r| r.get(0))
        .map_err(err)?;
    let expires_at = now + ttl;
    let token = format!("qamut-{}", uuid::Uuid::new_v4());
    let token_hash = sha256_hex(&token);
    let params_hash = mutation_params_hash(params_json);
    conn.execute(
        "INSERT INTO qa_mutation_approvals(token_hash, session_id, lease_generation, origin, actor_id, action_kind, target_selector, params_hash, action_summary, expires_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![token_hash, session_id, session.lease_generation, origin, actor, kind, target, params_hash, summary, expires_at],
    )
    .map_err(err)?;
    Ok(QaMutationGrant {
        token,
        session_id,
        lease_generation: session.lease_generation,
        origin,
        actor_id: actor.into(),
        action_kind: kind.into(),
        target_selector: target.into(),
        params_hash,
        action_summary: summary.into(),
        expires_at,
    })
}

fn normalize_origin(raw: &str) -> CmdResult<String> {
    if raw.len() > MAX_URL_BYTES {
        return Err("qa_input_invalid: la URL supera 8 KiB".into());
    }
    let url = Url::parse(raw.trim()).map_err(|_| "URL de origen no válida")?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("solo se permiten orígenes http o https".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("no se permiten credenciales embebidas en la URL".into());
    }
    let host = url.host_str().ok_or("URL sin host")?;
    check_host_not_metadata_or_ssrf(host)?;
    Ok(url.origin().ascii_serialization())
}

fn check_host_not_metadata_or_ssrf(host: &str) -> CmdResult<()> {
    let lower = host.trim_matches(['[', ']']).to_ascii_lowercase();
    if lower == "metadata.google.internal" || lower == "metadata.goog" || lower == "instance-data" {
        return Err("qa_ssrf_blocked: destino de metadatos cloud bloqueado".into());
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        match ip {
            IpAddr::V4(v4) => {
                if blocked_v4(v4.octets()) {
                    return Err("qa_ssrf_blocked: dirección IP link-local, de metadatos o reservada bloqueada".into());
                }
            }
            IpAddr::V6(v6) => {
                let seg = v6.segments();
                // IPv4 embebida: mapeada (::ffff:a.b.c.d), compatible (::a.b.c.d) y NAT64 (64:ff9b::/96).
                let nat64 = seg[..6] == [0x64, 0xff9b, 0, 0, 0, 0];
                let embedded = if nat64 {
                    let o = v6.octets();
                    Some([o[12], o[13], o[14], o[15]])
                } else {
                    v6.to_ipv4().map(|v4| v4.octets())
                };
                if embedded.is_some_and(|oct| !v6.is_loopback() && blocked_v4(oct)) {
                    return Err("qa_ssrf_blocked: dirección IPv4 embebida en IPv6 link-local, de metadatos o reservada bloqueada".into());
                }
                // fe80::/10 (link-local), fc00::/7 (ULA, incluye fd00:ec2::254), :: (unspecified).
                if (seg[0] & 0xffc0) == 0xfe80 || (seg[0] & 0xfe00) == 0xfc00 || v6.is_unspecified() {
                    return Err("qa_ssrf_blocked: dirección IPv6 link-local o reservada bloqueada".into());
                }
            }
        }
    }
    Ok(())
}

/// 169.254.0.0/16 (link-local y metadatos AWS/GCP/Azure), 0.0.0.0/8 y 100.100.100.200 (metadatos Alibaba).
fn blocked_v4(oct: [u8; 4]) -> bool {
    (oct[0] == 169 && oct[1] == 254) || oct[0] == 0 || oct == [100, 100, 100, 200]
}

/// Valida que una URL cumpla allowlist explícita, esquema seguro y protección anti-SSRF (QA-06).
pub fn validate_target_url(raw_url: &str, allowlist: &[String]) -> CmdResult<String> {
    let origin = normalize_origin(raw_url)?;
    if allowlist.is_empty() {
        return Err("qa_allowlist_empty: define al menos un origen permitido antes de navegar".into());
    }
    if !allowlist.iter().any(|allowed| allowed == &origin) {
        return Err(format!("qa_origin_denied: origen fuera de allowlist ({origin})"));
    }
    Ok(origin)
}

pub fn read_session(conn: &Connection, id: i64) -> CmdResult<QaSession> {
    conn.query_row(
        "SELECT id, project, workspace_id, page_key, lease_holder, status, allowlist, lease_generation, updated_at
         FROM qa_sessions WHERE id = ?1",
        [id],
        |r| {
            let raw_allow: String = r.get(6)?;
            let allowlist = serde_json::from_str(&raw_allow).unwrap_or_default();
            Ok(QaSession {
                id: r.get(0)?,
                project: r.get(1)?,
                workspace_id: r.get(2)?,
                page_key: r.get(3)?,
                lease_holder: r.get(4)?,
                status: r.get(5)?,
                allowlist,
                lease_generation: r.get(7)?,
                updated_at: r.get(8)?,
            })
        },
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "sesión QA no encontrada".into())
}

pub fn open_session(
    conn: &Connection,
    project: &str,
    workspace_id: &str,
    page_key: &str,
    origins: &[String],
) -> CmdResult<QaSession> {
    let ws = workspace_id.trim();
    let page = page_key.trim();
    if ws.is_empty() || page.is_empty() {
        return Err("workspaceId y pageKey son obligatorios".into());
    }
    bounded(ws, MAX_KEY_BYTES, "workspaceId")?;
    bounded(page, MAX_KEY_BYTES, "pageKey")?;
    if origins.len() > MAX_ORIGINS {
        return Err(format!("qa_input_invalid: se admiten hasta {MAX_ORIGINS} orígenes"));
    }
    let mut normalized = Vec::with_capacity(origins.len());
    for o in origins {
        let norm = normalize_origin(o)?;
        if !normalized.contains(&norm) {
            normalized.push(norm);
        }
    }
    let json_allow = serde_json::to_string(&normalized).map_err(err)?;
    conn.execute(
        "INSERT INTO qa_sessions(project, workspace_id, page_key, lease_holder, status, allowlist)
         VALUES(?1, ?2, ?3, 'agent', 'running', ?4)
         ON CONFLICT(project, workspace_id, page_key) DO UPDATE
           SET lease_generation = CASE WHEN qa_sessions.allowlist != excluded.allowlist THEN qa_sessions.lease_generation + 1 ELSE qa_sessions.lease_generation END,
               allowlist = excluded.allowlist, updated_at = unixepoch()",
        params![project, ws, page, json_allow],
    )
    .map_err(err)?;
    let id: i64 = conn
        .query_row(
            "SELECT id FROM qa_sessions WHERE project = ?1 AND workspace_id = ?2 AND page_key = ?3",
            params![project, ws, page],
            |r| r.get(0),
        )
        .map_err(err)?;
    read_session(conn, id)
}

/// Cambia el control/estado del lease de página (`take_control` | `pause` | `resume` | `stop`).
pub fn control_session(conn: &Connection, id: i64, action: &str) -> CmdResult<QaSession> {
    let (holder, status) = match action {
        "take_control" => ("user", "user_control"),
        "pause" => ("agent", "paused"),
        "resume" => ("agent", "running"),
        "stop" => ("none", "stopped"),
        _ => return Err("acción de control QA no válida".into()),
    };
    // El cambio propio y la invalidación de las sesiones competidoras se confirman juntos (CA-04):
    // si la segunda falla, el usuario no cree tener el control mientras otra sesión conserva su lease.
    let tx = conn.unchecked_transaction().map_err(err)?;
    let updated = tx
        .execute(
            "UPDATE qa_sessions SET lease_holder = ?2, status = ?3, lease_generation = lease_generation + 1, updated_at = unixepoch() WHERE id = ?1",
            params![id, holder, status],
        )
        .map_err(err)?;
    if updated != 1 {
        return Err("sesión QA no encontrada".into());
    }
    let session = read_session(&tx, id)?;
    if action == "take_control" {
        // Tomar control sobre la vista invalida generaciones de sesiones competidoras sobre el mismo WebView/proyecto.
        tx.execute(
            "UPDATE qa_sessions SET lease_generation = lease_generation + 1, updated_at = unixepoch()
             WHERE project = ?1 AND id != ?2",
            params![session.project, id],
        )
        .map_err(err)?;
    }
    tx.commit().map_err(err)?;
    Ok(session)
}

/// Comprueba si el agente tiene permiso real para ejecutar una acción en la página (QA-02, QA-06).
pub fn authorize_agent_action(conn: &Connection, check: &QaActionCheck) -> CmdResult<String> {
    if crate::automation::is_global_paused(conn)? {
        return Err("automation_global_paused: Browser QA pausado globalmente".into());
    }
    let session = read_session(conn, check.session_id)?;
    if session.lease_holder != "agent" || session.status != "running" {
        return Err(format!(
            "qa_lease_denied: el agente no tiene control activo (holder={}, status={})",
            session.lease_holder, session.status
        ));
    }
    // Ningún agente puede operar sobre un WebView/proyecto donde el usuario haya tomado control en otra sesión.
    let competing_user_control: bool = conn
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM qa_sessions
                WHERE project = ?1 AND id != ?2 AND (lease_holder = 'user' OR status = 'user_control')
            )",
            params![session.project, session.id],
            |r| r.get(0),
        )
        .map_err(err)?;
    if competing_user_control {
        return Err("qa_webview_user_control_active: el usuario tiene control activo sobre el WebView de este proyecto".into());
    }
    if check.touches_auth_or_captcha {
        return Err("qa_auth_gate_blocked: prohibido evadir login, MFA o CAPTCHA; cede control al usuario".into());
    }
    let origin = validate_target_url(&check.url, &session.allowlist)?;
    // Seguridad QA-01: un booleano `mutatingAuthorized` enviado por el frontend jamás autoriza mutaciones por sí solo.
    let _legacy_frontend_flag_ignored = check.mutating_authorized;
    if check.mutating {
        let raw_token = check
            .approval_token
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .ok_or_else(|| {
                "qa_mutation_denied: acción mutante requiere token de aprobación emitido por el backend"
                    .to_string()
            })?;
        let actor = check
            .actor_id
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| "qa_mutation_denied: falta actorId para validar la autorización".to_string())?;
        let kind = check
            .action_kind
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| "qa_mutation_denied: falta actionKind para validar la autorización".to_string())?;
        let target = check
            .target_selector
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| "qa_mutation_denied: falta targetSelector para validar la autorización".to_string())?;
        let raw_params = check.params_json.as_deref().unwrap_or("");
        let params_hash = mutation_params_hash(raw_params);
        let legacy_hash = sha256_hex(raw_params.trim());
        let token_hash = sha256_hex(raw_token);
        let consumed = conn
            .execute(
                "UPDATE qa_mutation_approvals
                 SET consumed_at = unixepoch()
                 WHERE token_hash = ?1 AND session_id = ?2 AND lease_generation = ?3 AND origin = ?4
                   AND actor_id = ?5 AND action_kind = ?6 AND target_selector = ?7 AND params_hash IN (?8, ?9)
                   AND consumed_at IS NULL AND expires_at >= unixepoch()",
                params![token_hash, check.session_id, session.lease_generation, origin, actor, kind, target, params_hash, legacy_hash],
            )
            .map_err(err)?;
        if consumed != 1 {
            return Err(
                "qa_mutation_denied: token de aprobación inválido, caducado, ya consumido o no coincide con sesión/generación/actor/acción/destino/parámetros"
                    .into(),
            );
        }
    }
    Ok(origin)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn qa_mutation_grant(
    app: AppHandle,
    session_id: i64,
    actor_id: String,
    action_kind: String,
    target_url: String,
    target_selector: String,
    params_json: String,
    action_summary: String,
    ttl_secs: Option<i64>,
    project: Option<String>,
) -> CmdResult<QaMutationGrant> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    require_project(&conn, session_id, project.as_deref())?;
    grant_mutation_approval(
        &conn,
        session_id,
        &actor_id,
        &action_kind,
        &target_url,
        &target_selector,
        &params_json,
        &action_summary,
        ttl_secs.unwrap_or(120),
    )
}

#[tauri::command]
pub fn qa_session_open(
    app: AppHandle,
    project: String,
    workspace_id: String,
    page_key: String,
    allowlist: Vec<String>,
) -> CmdResult<QaSession> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    open_session(&conn, &project, &workspace_id, &page_key, &allowlist)
}

#[tauri::command]
pub fn qa_session_control(app: AppHandle, id: i64, action: String, project: Option<String>) -> CmdResult<QaSession> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    require_project(&conn, id, project.as_deref())?;
    control_session(&conn, id, &action)
}

#[tauri::command]
pub fn qa_authorize_action(app: AppHandle, check: QaActionCheck, project: Option<String>) -> CmdResult<String> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    require_project(&conn, check.session_id, project.as_deref())?;
    authorize_agent_action(&conn, &check)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn individual_revocation_preserves_other_grants_and_binds_the_exact_command() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let origin = "http://127.0.0.1:19873";
        let session = open_session(&conn, "/repo/a", "ws", "page", &[origin.into()]).unwrap();
        let other = open_session(&conn, "/repo/b", "ws", "page", &[origin.into()]).unwrap();
        let actor = "user:filigranas";
        let issue = |selector, json| {
            grant_mutation_approval(&conn, session.id, actor, "drag", origin, selector, json, "Mover", 120).unwrap()
        };
        let removed = issue("#first", r##"{"kind":"drag","selector":"#first","to":"#target"}"##);
        let kept = issue("#second", r##"{"kind":"drag","selector":"#second","to":"#target"}"##);

        assert!(!revoke_grant(&conn, other.id, actor, Some(&removed.token)).unwrap());
        assert!(!revoke_grant(&conn, session.id, "other-actor", Some(&removed.token)).unwrap());
        assert!(revoke_grant(&conn, session.id, actor, Some(&removed.token)).unwrap());
        assert!(!revoke_grant(&conn, session.id, actor, Some(&removed.token)).unwrap());

        let mut check = QaActionCheck {
            session_id: session.id,
            url: origin.into(),
            mutating: true,
            mutating_authorized: false,
            touches_auth_or_captcha: false,
            actor_id: Some(actor.into()),
            action_kind: Some("drag".into()),
            target_selector: Some("#first".into()),
            params_json: Some(r##"{"kind":"drag","selector":"#first","to":"#target"}"##.into()),
            approval_token: Some(removed.token),
        };
        assert!(authorize_agent_action(&conn, &check).is_err());
        check.target_selector = Some("#second".into());
        check.approval_token = Some(kept.token.clone());
        check.params_json = Some(r##"{"kind":"drag","selector":"#second","to":"#other"}"##.into());
        assert!(authorize_agent_action(&conn, &check).is_err());
        check.params_json = Some(r##"{"to":"#target","selector":"#second","kind":"drag"}"##.into());
        assert_eq!(authorize_agent_action(&conn, &check).unwrap(), origin);
        assert!(authorize_agent_action(&conn, &check).is_err());
        assert!(!revoke_grant(&conn, session.id, actor, Some(&kept.token)).unwrap());
    }

    #[test]
    fn public_revocation_is_actor_bound_and_stops_runtime_authorization() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let session = open_session(&conn, "/repo/a", "ws", "page", &["https://example.com:443".into()]).unwrap();
        let actor = "user:filigranas";
        grant_public_origin(&conn, session.id, actor).unwrap();
        assert!(!revoke_grant(&conn, session.id, "other-actor", None).unwrap());
        assert!(runtime_origins(&conn, &session).is_ok());
        assert!(revoke_grant(&conn, session.id, actor, None).unwrap());
        assert!(runtime_origins(&conn, &session).unwrap_err().contains("grant_required"));
        assert!(!revoke_grant(&conn, session.id, actor, None).unwrap());
        control_session(&conn, session.id, "pause").unwrap();
        assert!(grant_public_origin(&conn, session.id, actor).is_err());

        let multiple = open_session(&conn, "/repo/a", "ws", "multi",
            &["https://example.com".into(), "https://example.org".into()]).unwrap();
        assert!(grant_public_origin(&conn, multiple.id, actor).is_err());
    }

    #[test]
    fn changing_the_target_invalidates_an_existing_runtime_generation() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let original=open_session(&conn,"/repo/a","ws","page",&["http://127.0.0.1:19873".into()]).unwrap();
        let same=open_session(&conn,"/repo/a","ws","page",&["http://127.0.0.1:19873".into()]).unwrap();
        assert_eq!(same.lease_generation,original.lease_generation);
        let changed=open_session(&conn,"/repo/a","ws","page",&["http://127.0.0.1:19874".into()]).unwrap();
        assert_eq!(changed.id,original.id);assert_eq!(changed.lease_generation,original.lease_generation+1);
    }

    #[test]
    fn public_https_requires_an_actor_bound_grant_and_new_generation_invalidates_it() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let s=open_session(&conn,"/repo/a","ws","page",&["https://example.com".into()]).unwrap();
        assert!(runtime_origins(&conn,&s).unwrap_err().contains("grant_required"));
        grant_public_origin(&conn,s.id,"qa-actor").unwrap();
        assert!(runtime_origins(&conn,&s).is_ok());
        assert!(authorize_runtime_actor(&conn,&s,"other").is_err());
        authorize_runtime_actor(&conn,&s,"qa-actor").unwrap();
        control_session(&conn,s.id,"pause").unwrap();
        let resumed=control_session(&conn,s.id,"resume").unwrap();
        assert!(runtime_origins(&conn,&resumed).is_err());
        for origin in ["https://127.0.0.1", "https://169.254.169.254", "https://example.com:8443"] {
            let bad=open_session(&conn,"/repo/a","ws",origin,&[origin.into()]);
            if let Ok(bad)=bad {assert!(grant_public_origin(&conn,bad.id,"qa-actor").is_err());}
        }
    }

    #[test]
    fn runtime_requires_a_service_bound_to_the_same_project_and_global_switch() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let s = open_session(&conn,"/repo/a","ws-a","page",&["http://127.0.0.1:19873".into()]).unwrap();
        assert!(runtime_origins(&conn,&s).is_err());
        crate::db::set_setting(&conn,"local-services:/repo/b",r#"[{"port":19873}]"#).unwrap();
        assert!(runtime_origins(&conn,&s).is_err());
        crate::db::set_setting(&conn,"local-services:/repo/a",r#"[{"port":19874}]"#).unwrap();
        assert!(runtime_origins(&conn,&s).is_err());
        crate::db::set_setting(&conn,"local-services:/repo/a",r#"[{"port":19873}]"#).unwrap();
        assert_eq!(runtime_origins(&conn,&s).unwrap(),s.allowlist);
        crate::automation::set_global_paused(&conn,true).unwrap();
        let check=QaActionCheck{session_id:s.id,url:s.allowlist[0].clone(),mutating:false,mutating_authorized:false,
            actor_id:None,action_kind:None,target_selector:None,params_json:None,approval_token:None,touches_auth_or_captcha:false};
        assert!(authorize_agent_action(&conn,&check).unwrap_err().starts_with("automation_global_paused"));
    }

    #[test]
    fn h4_migration_preserves_existing_sessions_and_has_no_binary_columns() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let session=open_session(&conn,"/repo/a","ws","page",&["http://127.0.0.1:19873".into()]).unwrap();
        migrate_h4(&conn).unwrap();migrate_h4(&conn).unwrap();
        assert_eq!(read_session(&conn,session.id).unwrap(),session);
        let blobs:i64=conn.query_row("SELECT count(*) FROM pragma_table_info('qa_evidence') WHERE upper(type)='BLOB'",[],|r|r.get(0)).unwrap();
        assert_eq!(blobs,0);
    }

    #[test]
    fn user_take_control_immediately_blocks_agent_actions_until_resumed() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let s = open_session(
            &conn,
            "/repo/a",
            "ws-1",
            "preview-main",
            &["http://127.0.0.1:1473".into()],
        )
        .unwrap();
        assert_eq!(s.lease_holder, "agent");
        assert_eq!(s.status, "running");

        let ok = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:1473/dashboard".into(),
                mutating: false,
                mutating_authorized: false,
                actor_id: None,
                action_kind: None,
                target_selector: None,
                params_json: None,
                approval_token: None,
                touches_auth_or_captcha: false,
            },
        )
        .unwrap();
        assert_eq!(ok, "http://127.0.0.1:1473");

        // El usuario toma el control: el agente queda bloqueado al instante.
        let taken = control_session(&conn, s.id, "take_control").unwrap();
        assert_eq!(taken.lease_holder, "user");
        assert_eq!(taken.status, "user_control");
        let denied = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:1473/dashboard".into(),
                mutating: false,
                mutating_authorized: false,
                actor_id: None,
                action_kind: None,
                target_selector: None,
                params_json: None,
                approval_token: None,
                touches_auth_or_captcha: false,
            },
        )
        .unwrap_err();
        assert!(denied.starts_with("qa_lease_denied:"), "{denied}");

        // Una segunda sesión QA sobre el mismo proyecto/WebView queda bloqueada si el usuario tomó control en la primera.
        let s2 = open_session(&conn, "/repo/a", "ws-2", "preview", &["http://127.0.0.1:1473".into()]).unwrap();
        let err_comp = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s2.id,
                url: "http://127.0.0.1:1473/dashboard".into(),
                mutating: false,
                mutating_authorized: false,
                touches_auth_or_captcha: false,
                actor_id: None,
                action_kind: None,
                target_selector: None,
                params_json: None,
                approval_token: None,
            },
        )
        .unwrap_err();
        assert!(err_comp.starts_with("qa_webview_user_control_active:"), "{err_comp}");
    }

    #[test]
    fn blocks_ssrf_metadata_foreign_origins_unapproved_mutations_and_captcha_bypass() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        assert!(open_session(
            &conn,
            "/repo/a",
            "ws-1",
            "bad-meta",
            &["http://169.254.169.254/latest/meta-data".into()],
        )
        .is_err());

        let s = open_session(
            &conn,
            "/repo/a",
            "ws-1",
            "preview-sec",
            &["http://127.0.0.1:3000".into()],
        )
        .unwrap();

        for bad_url in [
            "http://169.254.169.254/latest",
            "http://metadata.google.internal/",
            "file:///etc/passwd",
            "https://evil.example.com/",
        ] {
            assert!(authorize_agent_action(
                &conn,
                &QaActionCheck {
                    session_id: s.id,
                    url: bad_url.into(),
                    mutating: false,
                    mutating_authorized: false,
                    actor_id: None,
                    action_kind: None,
                    target_selector: None,
                    params_json: None,
                    approval_token: None,
                    touches_auth_or_captcha: false,
                },
            )
            .is_err());
        }

        // Incluso pasando mutating_authorized: true sin token emitido por el backend debe bloquearse.
        let mut_err = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:3000/delete".into(),
                mutating: true,
                mutating_authorized: true,
                actor_id: Some("agent:claude:1".into()),
                action_kind: Some("click".into()),
                target_selector: Some("#delete-1".into()),
                params_json: Some("{\"id\":1}".into()),
                approval_token: None,
                touches_auth_or_captcha: false,
            },
        )
        .unwrap_err();
        assert!(mut_err.starts_with("qa_mutation_denied:"), "{mut_err}");

        // Con token emitido por el backend: vinculado a (session, lease_generation, actor, action, target, params, origin).
        let grant = grant_mutation_approval(
            &conn,
            s.id,
            "agent:claude:1",
            "click",
            "http://127.0.0.1:3000/delete",
            "#delete-1",
            "{\"id\":1}",
            "Borrar registro de prueba",
            60,
        )
        .unwrap();

        // Intentar reutilizar el token para otro actor, acción, destino o parámetros debe fallar SIN consumirlo.
        for (actor, action, target, params) in [
            ("agent:codex:2", "click", "#delete-1", "{\"id\":1}"),
            ("agent:claude:1", "submit", "#delete-1", "{\"id\":1}"),
            ("agent:claude:1", "click", "#delete-all", "{\"id\":1}"),
            ("agent:claude:1", "click", "#delete-1", "{\"id\":2}"),
        ] {
            let mismatch = authorize_agent_action(
                &conn,
                &QaActionCheck {
                    session_id: s.id,
                    url: "http://127.0.0.1:3000/delete".into(),
                    mutating: true,
                    mutating_authorized: true,
                    actor_id: Some(actor.into()),
                    action_kind: Some(action.into()),
                    target_selector: Some(target.into()),
                    params_json: Some(params.into()),
                    approval_token: Some(grant.token.clone()),
                    touches_auth_or_captcha: false,
                },
            )
            .unwrap_err();
            assert!(mismatch.starts_with("qa_mutation_denied:"), "{mismatch}");
        }

        // Con la tupla exacta sí autoriza una sola vez.
        assert_eq!(
            authorize_agent_action(
                &conn,
                &QaActionCheck {
                    session_id: s.id,
                    url: "http://127.0.0.1:3000/delete".into(),
                    mutating: true,
                    mutating_authorized: true,
                    actor_id: Some("agent:claude:1".into()),
                    action_kind: Some("click".into()),
                    target_selector: Some("#delete-1".into()),
                    params_json: Some("{\"id\":1}".into()),
                    approval_token: Some(grant.token.clone()),
                    touches_auth_or_captcha: false,
                },
            )
            .unwrap(),
            "http://127.0.0.1:3000"
        );
        // Reutilización del mismo token debe rechazarse.
        let replay = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:3000/delete".into(),
                mutating: true,
                mutating_authorized: true,
                actor_id: Some("agent:claude:1".into()),
                action_kind: Some("click".into()),
                target_selector: Some("#delete-1".into()),
                params_json: Some("{\"id\":1}".into()),
                approval_token: Some(grant.token),
                touches_auth_or_captcha: false,
            },
        )
        .unwrap_err();
        assert!(replay.starts_with("qa_mutation_denied:"), "{replay}");

        // Si el usuario toma el control y luego reanuda, el cambio de lease_generation invalida tokens previos.
        let stale_grant = grant_mutation_approval(
            &conn,
            s.id,
            "agent:claude:1",
            "click",
            "http://127.0.0.1:3000/delete",
            "#delete-2",
            "{}",
            "Borrar #2",
            60,
        )
        .unwrap();
        control_session(&conn, s.id, "take_control").unwrap();
        control_session(&conn, s.id, "resume").unwrap();
        assert!(authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:3000/delete".into(),
                mutating: true,
                mutating_authorized: true,
                actor_id: Some("agent:claude:1".into()),
                action_kind: Some("click".into()),
                target_selector: Some("#delete-2".into()),
                params_json: Some("{}".into()),
                approval_token: Some(stale_grant.token),
                touches_auth_or_captcha: false,
            },
        )
        .unwrap_err()
        .starts_with("qa_mutation_denied:"));

        let captcha_err = authorize_agent_action(
            &conn,
            &QaActionCheck {
                session_id: s.id,
                url: "http://127.0.0.1:3000/login".into(),
                mutating: false,
                mutating_authorized: false,
                actor_id: None,
                action_kind: None,
                target_selector: None,
                params_json: None,
                approval_token: None,
                touches_auth_or_captcha: true,
            },
        )
        .unwrap_err();
        assert!(captcha_err.starts_with("qa_auth_gate_blocked:"), "{captcha_err}");
    }
}

#[cfg(test)]
#[path = "../tests/studio_delegate_qa_h1/qa_policy.rs"]
mod h1_audit;
