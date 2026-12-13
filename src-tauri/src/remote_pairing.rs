//! Filigranas Remote: invitaciones de un solo uso (5 min), dispositivos revocables, leases y
//! órdenes remotas (RM-02..04). El transporte mTLS está en `remote_tls` y `remote_host`.
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{db, err, AppState, CmdResult};

/// Vigencia máxima de una invitación de emparejamiento (5 minutos, RM-02).
pub const INVITE_TTL_SECS: i64 = 300;
/// Un lease sin uso caduca y otro equipo puede tomarlo (RM-03).
pub const LEASE_TTL_SECS: i64 = 60;
/// Un dispositivo que no se conecta en este plazo debe emparejarse de nuevo.
pub const DEVICE_IDLE_SECS: i64 = 90 * 24 * 3600;
/// El diario de órdenes remotas se conserva este tiempo.
const JOURNAL_SECS: i64 = 30 * 24 * 3600;

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS remote_invites (
           id               INTEGER PRIMARY KEY,
           code_hash        TEXT NOT NULL UNIQUE,
           host_id          TEXT NOT NULL,
           host_fingerprint TEXT NOT NULL,
           created_at       INTEGER NOT NULL,
           expires_at       INTEGER NOT NULL,
           consumed_at      INTEGER
         );
         CREATE TABLE IF NOT EXISTS remote_devices (
           id           INTEGER PRIMARY KEY,
           device_name  TEXT NOT NULL,
           token_hash   TEXT NOT NULL UNIQUE,
           host_id      TEXT NOT NULL,
           created_at   INTEGER NOT NULL,
           last_seen_at INTEGER NOT NULL,
           revoked_at   INTEGER
         );
         CREATE TABLE IF NOT EXISTS remote_leases (
           host_id      TEXT NOT NULL,
           resource_key TEXT NOT NULL,
           device_id    INTEGER NOT NULL REFERENCES remote_devices(id),
           generation   INTEGER NOT NULL DEFAULT 1,
           acquired_at  INTEGER NOT NULL,
           PRIMARY KEY(host_id, resource_key)
         );
         CREATE TABLE IF NOT EXISTS remote_device_projects (
           device_id  INTEGER NOT NULL REFERENCES remote_devices(id),
           project    TEXT NOT NULL,
           role       TEXT NOT NULL DEFAULT 'control',
           granted_at INTEGER NOT NULL,
           PRIMARY KEY(device_id, project)
         );
         CREATE TABLE IF NOT EXISTS remote_events (
           id           INTEGER PRIMARY KEY AUTOINCREMENT,
           project      TEXT NOT NULL,
           kind         TEXT NOT NULL,
           payload_json TEXT NOT NULL,
           created_at   INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS remote_events_project_id
           ON remote_events(project, id);
         CREATE TABLE IF NOT EXISTS remote_command_queue (
           id               INTEGER PRIMARY KEY AUTOINCREMENT,
           device_id        INTEGER NOT NULL REFERENCES remote_devices(id),
           project          TEXT NOT NULL,
           target_kind      TEXT NOT NULL,
           target_id        TEXT NOT NULL,
           action           TEXT NOT NULL,
           payload_json     TEXT NOT NULL,
           resource_key     TEXT,
           lease_generation INTEGER,
           result_json      TEXT,
           status           TEXT NOT NULL DEFAULT 'queued',
           created_at       INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS remote_used_nonces (
           nonce_hash TEXT PRIMARY KEY,
           expires_at INTEGER NOT NULL
         );",
    )?;
    crate::db::add_columns(
        conn,
        "remote_command_queue",
        &[
            ("resource_key", "TEXT"),
            ("lease_generation", "INTEGER"),
            ("result_json", "TEXT"),
        ],
    )
}

/// H4: identidad por clave pública, órdenes idempotentes y hosts a los que se conecta este equipo.
/// Las credenciales anteriores (token portador sobre HTTP) no se pueden convertir: quedan revocadas.
pub fn migrate_h4(conn: &Connection) -> rusqlite::Result<()> {
    crate::db::add_columns(conn, "remote_command_queue", &[("client_key", "TEXT")])?;
    conn.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS remote_command_client_key
           ON remote_command_queue(device_id, client_key) WHERE client_key IS NOT NULL;
         CREATE TABLE IF NOT EXISTS remote_hosts (
           host_id     TEXT PRIMARY KEY,
           name        TEXT NOT NULL,
           fingerprint TEXT NOT NULL,
           addrs_json  TEXT NOT NULL,
           paired_at   INTEGER NOT NULL
         );
         UPDATE remote_devices SET revoked_at = CAST(strftime('%s','now') AS INTEGER)
           WHERE revoked_at IS NULL AND token_hash NOT LIKE 'spki:%';
         DELETE FROM remote_leases WHERE device_id IN (SELECT id FROM remote_devices WHERE revoked_at IS NOT NULL);",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInvite {
    pub id: i64,
    pub code: String,
    pub host_id: String,
    pub host_fingerprint: String,
    pub expires_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDevice {
    pub id: i64,
    pub device_name: String,
    pub host_id: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub revoked: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteLease {
    pub host_id: String,
    pub resource_key: String,
    pub device_id: i64,
    pub generation: i64,
}

fn sha256_hex(input: &str) -> String {
    crate::remote_tls::sha256_hex(input.as_bytes())
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Autoriza explícitamente un dispositivo remoto para operar sobre un proyecto concreto (RM-03).
pub fn grant_device_project(
    conn: &Connection,
    device_id: i64,
    project: &str,
    role: &str,
    now: i64,
) -> CmdResult<()> {
    let project = project.trim();
    if project.is_empty() {
        return Err("proyecto obligatorio para autorización remota".into());
    }
    let role = match role.trim() {
        "read" | "control" => role.trim(),
        _ => return Err("rol remoto inválido (use read o control)".into()),
    };
    conn.execute(
        "INSERT INTO remote_device_projects(device_id, project, role, granted_at)
         VALUES(?1, ?2, ?3, ?4)
         ON CONFLICT(device_id, project) DO UPDATE SET role = excluded.role, granted_at = excluded.granted_at",
        params![device_id, project, role, now],
    )
    .map_err(err)?;
    Ok(())
}

/// Retira el acceso a un proyecto con sus leases. Las órdenes aún sin ejecutar se rechazan al revalidar.
/// `remote_project_grant` guarda la ruta normalizada: se revoca tanto la recibida como esa, para que
/// otra grafía del mismo proyecto no deje el acceso vivo. Un proyecto ya borrado se revoca por su ruta.
pub fn revoke_device_project(conn: &Connection, device_id: i64, project: &str) -> CmdResult<()> {
    let raw = project.trim();
    let normalized = crate::workspace::project_path(conn, raw).ok();
    for project in std::iter::once(raw).chain(normalized.as_deref()) {
        conn.execute(
            "DELETE FROM remote_device_projects WHERE device_id = ?1 AND project = ?2",
            params![device_id, project],
        )
        .map_err(err)?;
        let prefix = format!("remote:{project}:");
        conn.execute(
            "DELETE FROM remote_leases WHERE device_id = ?1 AND substr(resource_key, 1, length(?2)) = ?2",
            params![device_id, prefix],
        )
        .map_err(err)?;
    }
    Ok(())
}

pub fn list_device_projects(conn: &Connection, device_id: i64) -> CmdResult<Vec<String>> {
    let mut stmt = conn
        .prepare("SELECT project FROM remote_device_projects WHERE device_id = ?1 ORDER BY project ASC")
        .map_err(err)?;
    let rows = stmt
        .query_map([device_id], |r| r.get::<_, String>(0))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

pub fn device_project_role(conn: &Connection, device_id: i64, project: &str) -> CmdResult<Option<String>> {
    conn.query_row(
        "SELECT role FROM remote_device_projects WHERE device_id = ?1 AND project = ?2",
        params![device_id, project.trim()],
        |r| r.get(0),
    )
    .optional()
    .map_err(err)
}

/// Anota en el diario persistente quién hizo qué y con qué resultado (RM-03).
pub fn publish_remote_event(
    conn: &Connection,
    project: &str,
    kind: &str,
    payload_json: &str,
    now: i64,
) -> CmdResult<i64> {
    conn.execute(
        "INSERT INTO remote_events(project, kind, payload_json, created_at)
         VALUES(?1, ?2, ?3, ?4)",
        params![project.trim(), kind.trim(), payload_json, now],
    )
    .map_err(err)?;
    Ok(conn.last_insert_rowid())
}

/// Clave del recurso protegido; la deriva siempre el host. `session` y `agent` son el mismo recurso.
pub fn resource_key(project: &str, target_kind: &str, target_id: &str) -> String {
    let target_kind = if target_kind == "session" { "agent" } else { target_kind };
    format!("remote:{}:{}:{}", project.trim(), target_kind, target_id.trim())
}

/// Lease vigente `(dispositivo, generación)`; los caducados no cuentan.
pub fn current_lease(conn: &Connection, host_id: &str, resource_key: &str, now: i64) -> CmdResult<Option<(i64, i64)>> {
    conn.query_row(
        "SELECT device_id, generation FROM remote_leases WHERE host_id = ?1 AND resource_key = ?2 AND acquired_at >= ?3",
        params![host_id, resource_key, now - LEASE_TTL_SECS],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(err)
}

/// Encola un comando remoto auditado (agente, terminal o sesión) verificando proyecto y lease (RM-04).
/// `client_key` lo hace idempotente: repetir el envío tras perder el acuse devuelve la misma orden.
#[allow(clippy::too_many_arguments)]
pub fn enqueue_remote_command(
    conn: &Connection,
    device_id: i64,
    host_id: &str,
    project: &str,
    target_kind: &str,
    target_id: &str,
    action: &str,
    payload_json: &str,
    client_key: Option<&str>,
    now: i64,
) -> CmdResult<i64> {
    let role = device_project_role(conn, device_id, project)?;
    if role.as_deref() != Some("control") {
        return Err("remote_project_forbidden: el dispositivo no tiene permiso de control sobre este proyecto".into());
    }
    if !matches!(target_kind, "agent" | "terminal" | "session") {
        return Err("remote_target_invalid: targetKind debe ser agent, terminal o session".into());
    }
    if target_id.trim().is_empty() || action.trim().is_empty() {
        return Err("remote_command_invalid: targetId y action son obligatorios".into());
    }
    // Derivar SIEMPRE la identidad del recurso protegido en el host.
    let effective_key = resource_key(project, target_kind, target_id);
    if let Some(key) = client_key {
        let known: Option<(i64, String, String, String)> = conn
            .query_row(
                "SELECT id, resource_key, action, payload_json FROM remote_command_queue WHERE device_id = ?1 AND client_key = ?2",
                params![device_id, key],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(err)?;
        if let Some((id, k, a, p)) = known {
            return if k == effective_key && a == action.trim() && p == payload_json {
                Ok(id)
            } else {
                Err("remote_key_reused: esa clave ya identifica otra orden".into())
            };
        }
    }
    let lease_row = current_lease(conn, host_id, &effective_key, now)?;
    let expected_gen = match lease_row {
        Some((owner, _gen)) if owner != device_id => {
            return Err("remote_lease_busy: otro dispositivo posee el lease de escritor".into());
        }
        Some((_, gen)) => Some(gen),
        None => None,
    };
    conn.execute(
        "INSERT INTO remote_command_queue(device_id, project, target_kind, target_id, action, payload_json, resource_key, lease_generation, status, created_at, client_key)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'queued', ?9, ?10)",
        params![
            device_id,
            project.trim(),
            target_kind,
            target_id.trim(),
            action.trim(),
            payload_json,
            effective_key,
            expected_gen,
            now,
            client_key
        ],
    )
    .map_err(err)?;
    let cmd_id = conn.last_insert_rowid();
    // Usar el lease lo renueva: solo caduca el que nadie usa (RM-03).
    if expected_gen.is_some() {
        conn.execute(
            "UPDATE remote_leases SET acquired_at = ?4 WHERE host_id = ?1 AND resource_key = ?2 AND device_id = ?3 AND acquired_at < ?4",
            params![host_id, effective_key, device_id, now],
        )
        .map_err(err)?;
    }
    let ev_payload = serde_json::json!({
        "commandId": cmd_id,
        "deviceId": device_id,
        "targetKind": target_kind,
        "targetId": target_id.trim(),
        "action": action.trim(),
    })
    .to_string();
    let _ = publish_remote_event(conn, project, "remote.command.queued", &ev_payload, now);
    Ok(cmd_id)
}

pub(crate) fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

/// `host_fingerprint` es la huella de la clave TLS del host: el cliente solo hablará con ella.
pub fn create_invite(conn: &Connection, host_id: &str, host_fingerprint: &str, now: i64) -> CmdResult<RemoteInvite> {
    if !db::valid_identity_uuid(host_id) {
        return Err("hostId inválido para emparejamiento remoto".into());
    }
    let code = format!("flg-{}", uuid::Uuid::new_v4());
    let code_hash = sha256_hex(&code);
    let expires_at = now + INVITE_TTL_SECS;
    conn.execute(
        "INSERT INTO remote_invites(code_hash, host_id, host_fingerprint, created_at, expires_at)
         VALUES(?1, ?2, ?3, ?4, ?5)",
        params![code_hash, host_id, host_fingerprint, now, expires_at],
    )
    .map_err(err)?;
    Ok(RemoteInvite {
        id: conn.last_insert_rowid(),
        code,
        host_id: host_id.into(),
        host_fingerprint: host_fingerprint.into(),
        expires_at,
    })
}

/// Consume una invitación de un solo uso verificando vigencia (≤5 min) y huella criptográfica del host (RM-02).
/// El dispositivo queda identificado por la clave con la que abrió la conexión TLS y sin ningún proyecto.
pub fn accept_invite(
    conn: &mut Connection,
    code: &str,
    expected_fingerprint: &str,
    device_name: &str,
    device_fingerprint: &str,
    now: i64,
) -> CmdResult<RemoteDevice> {
    let device_name = device_name.trim();
    if device_name.is_empty() || device_name.len() > 120 {
        return Err("nombre de dispositivo obligatorio (máx. 120 caracteres)".into());
    }
    let code_hash = sha256_hex(code.trim());
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let row: Option<(i64, String, String, i64, Option<i64>)> = tx
        .query_row(
            "SELECT id, host_id, host_fingerprint, expires_at, consumed_at
             FROM remote_invites WHERE code_hash = ?1",
            [&code_hash],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(err)?;
    let Some((invite_id, host_id, fingerprint, expires_at, consumed_at)) = row else {
        return Err("remote_invite_invalid: invitación no encontrada".into());
    };
    if consumed_at.is_some() {
        return Err("remote_invite_used: la invitación ya fue utilizada".into());
    }
    if now > expires_at {
        return Err("remote_invite_expired: la invitación caducó (máximo 5 minutos)".into());
    }
    if !ct_eq(fingerprint.as_bytes(), expected_fingerprint.trim().as_bytes()) {
        return Err("remote_host_fingerprint_mismatch: huella criptográfica del host no coincide".into());
    }
    tx.execute("UPDATE remote_invites SET consumed_at = ?2 WHERE id = ?1", params![invite_id, now])
        .map_err(err)?;

    // Volver a emparejar la misma clave (tras revocarla o caducar) empieza sin permisos.
    let credential = format!("spki:{device_fingerprint}");
    let device_id: i64 = tx
        .query_row(
            "INSERT INTO remote_devices(device_name, token_hash, host_id, created_at, last_seen_at)
             VALUES(?1, ?2, ?3, ?4, ?4)
             ON CONFLICT(token_hash) DO UPDATE SET device_name = excluded.device_name, host_id = excluded.host_id,
               created_at = excluded.created_at, last_seen_at = excluded.last_seen_at, revoked_at = NULL
             RETURNING id",
            params![device_name, credential, host_id, now],
            |r| r.get(0),
        )
        .map_err(err)?;
    tx.execute("DELETE FROM remote_device_projects WHERE device_id = ?1", [device_id]).map_err(err)?;
    tx.execute("DELETE FROM remote_leases WHERE device_id = ?1", [device_id]).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(RemoteDevice {
        id: device_id,
        device_name: device_name.into(),
        host_id,
        created_at: now,
        last_seen_at: now,
        revoked: false,
    })
}

/// Resuelve el dispositivo por la clave que demostró en TLS. Se llama en cada petición.
pub fn verify_device(conn: &Connection, device_fingerprint: &str, now: i64) -> CmdResult<RemoteDevice> {
    let credential = format!("spki:{device_fingerprint}");
    let row: Option<(i64, String, String, i64, Option<i64>, i64)> = conn
        .query_row(
            "SELECT id, device_name, host_id, created_at, revoked_at, last_seen_at
             FROM remote_devices WHERE token_hash = ?1",
            [&credential],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .optional()
        .map_err(err)?;
    let Some((id, device_name, host_id, created_at, revoked_at, seen)) = row else {
        return Err("remote_auth_denied: credencial de dispositivo desconocida".into());
    };
    if revoked_at.is_some() {
        return Err("remote_device_revoked: dispositivo revocado".into());
    }
    if now - seen > DEVICE_IDLE_SECS {
        return Err("remote_device_expired: empareja de nuevo este equipo".into());
    }
    if now - seen >= 30 {
        conn.execute("UPDATE remote_devices SET last_seen_at = ?2 WHERE id = ?1", params![id, now])
            .map_err(err)?;
    }
    Ok(RemoteDevice { id, device_name, host_id, created_at, last_seen_at: now, revoked: false })
}

pub fn revoke_device(conn: &mut Connection, device_id: i64, now: i64) -> CmdResult<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let updated = tx
        .execute("UPDATE remote_devices SET revoked_at = ?2 WHERE id = ?1", params![device_id, now])
        .map_err(err)?;
    if updated != 1 {
        return Err("dispositivo remoto no encontrado".into());
    }
    // Al revocar un dispositivo se liberan sus leases de escritor.
    tx.execute("DELETE FROM remote_leases WHERE device_id = ?1", [device_id]).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(())
}

/// Adquiere un lease exclusivo de escritor por `(host_id, resource_key)` (RM-03).
pub fn acquire_lease(conn: &mut Connection, host_id: &str, resource_key: &str, device_id: i64, now: i64) -> CmdResult<RemoteLease> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
    let existing: Option<(i64, i64, i64)> = tx
        .query_row(
            "SELECT device_id, generation, acquired_at FROM remote_leases WHERE host_id = ?1 AND resource_key = ?2",
            params![host_id, resource_key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?;
    if let Some((owner, gen, since)) = existing {
        if owner != device_id && now - since <= LEASE_TTL_SECS {
            return Err("remote_lease_busy: otro dispositivo posee el lease de escritor".into());
        }
        let next_gen = gen + 1;
        tx.execute(
            "UPDATE remote_leases SET generation = ?3, acquired_at = ?4, device_id = ?5 WHERE host_id = ?1 AND resource_key = ?2",
            params![host_id, resource_key, next_gen, now, device_id],
        )
        .map_err(err)?;
        tx.commit().map_err(err)?;
        return Ok(RemoteLease {
            host_id: host_id.into(),
            resource_key: resource_key.into(),
            device_id,
            generation: next_gen,
        });
    }
    tx.execute(
        "INSERT INTO remote_leases(host_id, resource_key, device_id, generation, acquired_at)
         VALUES(?1, ?2, ?3, 1, ?4)",
        params![host_id, resource_key, device_id, now],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(RemoteLease {
        host_id: host_id.into(),
        resource_key: resource_key.into(),
        device_id,
        generation: 1,
    })
}

/// Libera el lease para que otro equipo tome el control de forma explícita.
pub fn release_lease(conn: &Connection, host_id: &str, resource_key: &str, device_id: i64) -> CmdResult<bool> {
    let released = conn
        .execute(
            "DELETE FROM remote_leases WHERE host_id = ?1 AND resource_key = ?2 AND device_id = ?3",
            params![host_id, resource_key, device_id],
        )
        .map_err(err)?;
    Ok(released == 1)
}

pub fn list_devices(conn: &Connection) -> CmdResult<Vec<RemoteDevice>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, device_name, host_id, created_at, last_seen_at, revoked_at
             FROM remote_devices ORDER BY created_at DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(RemoteDevice {
                id: r.get(0)?,
                device_name: r.get(1)?,
                host_id: r.get(2)?,
                created_at: r.get(3)?,
                last_seen_at: r.get(4)?,
                revoked: r.get::<_, Option<i64>>(5)?.is_some(),
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
pub fn remote_devices_list(app: AppHandle) -> CmdResult<Vec<RemoteDevice>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    list_devices(&conn)
}

#[tauri::command]
pub fn remote_project_grant(app: AppHandle, device_id: i64, project: String, role: String) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = crate::workspace::project_path(&conn, &project)?;
    grant_device_project(&conn, device_id, &project, &role, now_secs())
}

#[tauri::command]
pub fn remote_project_revoke(app: AppHandle, device_id: i64, project: String) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    revoke_device_project(&conn, device_id, &project)
}

const TERMINAL_WRITE_KEY: &str = "remote_terminal_write_enabled";

pub(crate) fn terminal_write_enabled(conn: &Connection) -> CmdResult<bool> {
    Ok(db::get_setting(conn, TERMINAL_WRITE_KEY).map_err(err)?.as_deref() == Some("true"))
}

/// Opt-in del anfitrión para que los equipos con rol `control` abran y usen terminales (HALL-063).
#[tauri::command]
pub fn remote_terminal_policy(app: AppHandle, enabled: Option<bool>) -> CmdResult<bool> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    if let Some(enabled) = enabled {
        db::set_setting(&conn, TERMINAL_WRITE_KEY, if enabled { "true" } else { "false" }).map_err(err)?;
    }
    terminal_write_enabled(&conn)
}

/// Recuperación tras caída o pérdida de ACK: cualquier comando en `running` se marca `uncertain`
/// para no repetir ciegamente efectos que pudieron haberse aplicado antes del reinicio.
/// Los que seguían en `queued` no llegaron a ejecutarse y se dan por fallidos: sus destinos
/// (por ejemplo, el número de un terminal) pueden designar ahora otro recurso.
pub fn recover_interrupted_remote_commands(conn: &Connection, now: i64) -> CmdResult<usize> {
    conn.execute("DELETE FROM remote_leases", []).map_err(err)?;
    conn.execute("DELETE FROM remote_events WHERE created_at < ?1", [now - JOURNAL_SECS]).map_err(err)?;
    conn.execute("DELETE FROM remote_command_queue WHERE created_at < ?1", [now - JOURNAL_SECS]).map_err(err)?;
    conn.execute(
        "UPDATE remote_command_queue SET status = 'failed', result_json = ?1 WHERE status = 'queued'",
        [serde_json::json!({ "error": "remote_command_not_executed: el host se reinició antes de ejecutarla" }).to_string()],
    )
    .map_err(err)?;
    let mut stmt = conn
        .prepare("SELECT id, project FROM remote_command_queue WHERE status = 'running'")
        .map_err(err)?;
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    for (cmd_id, project) in &rows {
        let res = serde_json::json!({ "error": "remote_command_interrupted_on_recovery" }).to_string();
        conn.execute(
            "UPDATE remote_command_queue SET status = 'uncertain', result_json = ?2 WHERE id = ?1 AND status = 'running'",
            params![cmd_id, res],
        )
        .map_err(err)?;
        let ev = serde_json::json!({ "commandId": cmd_id, "status": "uncertain" }).to_string();
        let _ = publish_remote_event(conn, project, "remote.command.uncertain", &ev, now);
    }
    Ok(rows.len())
}

struct PendingRemoteCmd {
    id: i64,
    device_id: i64,
    project: String,
    target_kind: String,
    target_id: String,
    action: String,
    payload_json: String,
    resource_key: Option<String>,
    lease_generation: Option<i64>,
}

type SteerCodexHook = std::sync::Arc<dyn Fn(&str, &str) -> CmdResult<crate::codex::SteerReceipt> + Send + Sync>;
type InterruptSessionHook = std::sync::Arc<dyn Fn(&db::Session) -> CmdResult<()> + Send + Sync>;
type EnqueueHook = std::sync::Arc<
    dyn Fn(i64, &str, Option<&str>, Option<Vec<crate::attachments::MessageBlock>>) -> CmdResult<i64> + Send + Sync,
>;
type PermissionsHook = std::sync::Arc<dyn Fn(&db::Session) -> Vec<serde_json::Value> + Send + Sync>;
type RespondHook = std::sync::Arc<dyn Fn(&db::Session, &serde_json::Value, &str) -> CmdResult<()> + Send + Sync>;
type OpenTerminalHook = std::sync::Arc<dyn Fn(&str, u16, u16) -> CmdResult<u32> + Send + Sync>;

/// Servicios del runtime vivo. Son los mismos que usa la ventana local: Remote no tiene
/// cola, agentes ni terminales propios (RM-01).
#[derive(Clone, Default)]
pub struct RemoteRuntimeHooks {
    pub ptys: Option<crate::pty::Ptys>,
    pub enqueue_turn: Option<EnqueueHook>,
    pub steer_codex: Option<SteerCodexHook>,
    pub interrupt_session: Option<InterruptSessionHook>,
    pub permissions: Option<PermissionsHook>,
    pub respond: Option<RespondHook>,
    pub open_terminal: Option<OpenTerminalHook>,
    pub hub: std::sync::Arc<crate::remote_host::Hub>,
}

/// Turno en curso de la sesión. El ámbito depende del motor (hilo de Codex o sesión), así que
/// se busca por la sesión y no por el ámbito.
fn active_run(conn: &Connection, session: i64) -> CmdResult<Option<i64>> {
    conn.query_row(
        "SELECT id FROM task_runs WHERE session_id = ?1 AND ended_ms IS NULL AND outcome NOT IN ('queued','paused')
         ORDER BY id DESC LIMIT 1",
        [session],
        |r| r.get(0),
    )
    .optional()
    .map_err(err)
}

/// Reclama atómicamente el siguiente comando remoto `queued` -> `running`, revalida revocación,
/// permisos de proyecto y generación del lease, parsea y ejecuta `payload_json` contra el runtime
/// real de sesiones/agentes/PTY, guarda `result_json` y publica el evento confirmado en `remote_events`.
#[cfg(test)]
pub fn process_pending_remote_commands(conn: &Connection, now: i64) -> CmdResult<usize> {
    process_remote_commands(conn, now, &RemoteRuntimeHooks::default(), None)
}

/// Variante conectada al registro real de terminales (`pty::Ptys`) del host.
#[cfg(all(test, unix))]
pub fn process_pending_remote_commands_with_ptys(
    conn: &Connection,
    now: i64,
    ptys: Option<&crate::pty::Ptys>,
) -> CmdResult<usize> {
    let hooks = RemoteRuntimeHooks {
        ptys: ptys.cloned(),
        ..Default::default()
    };
    process_remote_commands(conn, now, &hooks, None)
}

/// Con `only` ejecuta una sola orden: la lentitud de un equipo no retrasa a los demás.
pub fn process_remote_commands(
    conn: &Connection,
    now: i64,
    hooks: &RemoteRuntimeHooks,
    only: Option<i64>,
) -> CmdResult<usize> {
    let host_id = db::host_id(conn).map_err(err)?;
    let mut processed = 0usize;
    loop {
        let next: Option<PendingRemoteCmd> = conn
            .query_row(
                "SELECT id, device_id, project, target_kind, target_id, action, payload_json, resource_key, lease_generation
                 FROM remote_command_queue WHERE status = 'queued' AND (?1 IS NULL OR id = ?1) ORDER BY id ASC LIMIT 1",
                [only],
                |r| {
                    Ok(PendingRemoteCmd {
                        id: r.get(0)?,
                        device_id: r.get(1)?,
                        project: r.get(2)?,
                        target_kind: r.get(3)?,
                        target_id: r.get(4)?,
                        action: r.get(5)?,
                        payload_json: r.get(6)?,
                        resource_key: r.get(7)?,
                        lease_generation: r.get(8)?,
                    })
                },
            )
            .optional()
            .map_err(err)?;
        let Some(PendingRemoteCmd {
            id: cmd_id,
            device_id,
            project,
            target_kind,
            target_id,
            action,
            payload_json,
            resource_key: stored_key,
            lease_generation: expected_gen,
        }) = next else {
            break;
        };
        let claimed = conn
            .execute(
                "UPDATE remote_command_queue SET status = 'running' WHERE id = ?1 AND status = 'queued'",
                [cmd_id],
            )
            .map_err(err)?;
        if claimed != 1 {
            continue;
        }
        let resource_key = stored_key
            .filter(|k| !k.trim().is_empty())
            .unwrap_or_else(|| resource_key(&project, &target_kind, &target_id));

        // 1. Revalidar dispositivo no revocado, rol de control en proyecto y fencing de lease.
        let auth_check: Result<(), String> = (|| {
            let revoked: Option<i64> = conn
                .query_row("SELECT revoked_at FROM remote_devices WHERE id = ?1", [device_id], |r| r.get(0))
                .optional()
                .map_err(err)?
                .flatten();
            if revoked.is_some() {
                return Err("remote_device_revoked: dispositivo revocado antes de ejecutar".into());
            }
            if device_project_role(conn, device_id, &project)?.as_deref() != Some("control") {
                return Err("remote_project_forbidden: permiso de control revocado".into());
            }
            match (current_lease(conn, &host_id, &resource_key, now)?, expected_gen) {
                (Some((owner, _)), _) if owner != device_id => {
                    return Err("remote_lease_busy: otro dispositivo posee el lease".into());
                }
                (Some((_, cur_gen)), Some(exp_gen)) if cur_gen != exp_gen => {
                    return Err(format!("remote_lease_fenced: generación {cur_gen} != esperada {exp_gen}"));
                }
                (None, Some(exp_gen)) => {
                    return Err(format!("remote_lease_lost: el lease generación {exp_gen} ya no está activo"));
                }
                // Un terminal solo admite un escritor: sin lease no se toca (HALL-063).
                (None, None) if target_kind == "terminal" && action != "open" => {
                    return Err("remote_lease_required: toma el control del terminal antes de usarlo".into());
                }
                _ => {}
            }
            Ok(())
        })();

        // 2. Ejecutar payload_json contra el runtime real si pasó revalidación.
        let exec_result: Result<serde_json::Value, String> = auth_check.and_then(|()| {
            let payload: serde_json::Value = serde_json::from_str(&payload_json)
                .map_err(|_| "remote_payload_invalid_json".to_string())?;
            match target_kind.as_str() {
                "session" | "agent" => {
                    let sid: i64 = target_id
                        .trim()
                        .parse()
                        .map_err(|_| "remote_target_invalid: targetId de sesión debe ser numérico".to_string())?;
                    let session = crate::db::session(conn, sid)
                        .map_err(err)?
                        .filter(|s| s.project == project)
                        .ok_or_else(|| "remote_target_not_found: sesión inexistente, cerrada o de otro proyecto".to_string())?;
                    match action.as_str() {
                        "enqueue" | "send" => {
                            let text = payload
                                .get("text")
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .ok_or_else(|| "remote_payload_missing_text".to_string())?;
                            let effort = payload.get("effort").and_then(|v| v.as_str());
                            let blocks_json = match payload.get("blocks") {
                                Some(b) if b.is_array() => {
                                    let parsed: Vec<crate::attachments::MessageBlock> =
                                        serde_json::from_value(b.clone())
                                            .map_err(|_| "remote_payload_invalid_blocks".to_string())?;
                                    if parsed.is_empty() {
                                        None
                                    } else {
                                        Some(serde_json::to_string(&parsed).map_err(err)?)
                                    }
                                }
                                Some(_) => return Err("remote_payload_invalid_blocks".into()),
                                None => None,
                            };
                            let run_id = match &hooks.enqueue_turn {
                                // La cola local: crea la tarea vinculada y despierta al despachador.
                                Some(enqueue) => {
                                    let blocks = blocks_json.as_deref().map(serde_json::from_str).transpose().map_err(err)?;
                                    enqueue(sid, text, effort, blocks)?
                                }
                                None => crate::runs::enqueue_queued_row(
                                    conn, &session.project, sid, None, &session.engine, text, effort, blocks_json.as_deref(),
                                )?,
                            };
                            Ok(serde_json::json!({
                                "effect": "queued_turn",
                                "runId": run_id,
                                "sessionId": sid,
                                "action": action,
                                "hasBlocks": blocks_json.is_some(),
                            }))
                        }
                        "steer" => {
                            let text = payload
                                .get("text")
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .ok_or_else(|| "remote_payload_missing_text".to_string())?;
                            let caps = crate::attachments::adapter_capabilities(session.engine.clone());
                            if !caps.steer {
                                return Err(format!(
                                    "remote_steer_unsupported: el motor '{}' no soporta steer seguro en turno activo; usa enqueue",
                                    session.engine
                                ));
                            }
                            let Some(active_run_id) = active_run(conn, sid)? else {
                                return Err(
                                    "remote_steer_no_active_run: no hay turno activo para dirigir; usa enqueue".into(),
                                );
                            };
                            if let Some(steer_fn) = &hooks.steer_codex {
                                let receipt = steer_fn(&session.provider_session, text)?;
                                Ok(serde_json::json!({
                                    "effect": "steered_active_turn",
                                    "runId": active_run_id,
                                    "sessionId": sid,
                                    "turnId": receipt.turn_id,
                                    "status": receipt.status,
                                }))
                            } else {
                                Err("remote_steer_runtime_unavailable: runtime de proveedor no adjunto".into())
                            }
                        }
                        "cancel" | "stop" => {
                            if let Some(run_id) = active_run(conn, sid)? {
                                // El turno acaba cuando el proveedor lo confirma; cerrarlo aquí soltaría
                                // el lease de escritor con el agente todavía escribiendo.
                                let interrupt = hooks.interrupt_session.as_ref()
                                    .ok_or("remote_interrupt_runtime_unavailable: runtime de proveedor no adjunto")?;
                                interrupt(&session)?;
                                Ok(serde_json::json!({
                                    "effect": "cancel_requested",
                                    "runId": run_id,
                                    "sessionId": sid,
                                }))
                            } else {
                                Ok(serde_json::json!({
                                    "effect": "noop_no_active_run",
                                    "sessionId": sid,
                                }))
                            }
                        }
                        // Contesta un permiso pendiente por el mismo camino que la ventana local. Solo
                        // para esa petición: ampliar permisos de la sesión sigue siendo del host.
                        "respond" => {
                            let decision = payload.get("decision").and_then(|v| v.as_str()).unwrap_or("");
                            if !matches!(decision, "accept" | "decline" | "cancel") {
                                return Err("remote_decision_invalid: usa accept, decline o cancel".into());
                            }
                            let respond = hooks.respond.as_ref()
                                .ok_or("remote_permission_runtime_unavailable: runtime de proveedor no adjunto")?;
                            respond(&session, &payload["requestId"], decision)?;
                            Ok(serde_json::json!({ "effect": "permission_answered", "sessionId": sid, "decision": decision }))
                        }
                        _ => Err(format!("remote_action_unsupported: acción '{action}' no soportada para agente/sesión")),
                    }
                }
                "terminal" => {
                    // H0 / HALL-063: los terminales remotos exigen habilitación explícita en el host.
                    if !terminal_write_enabled(conn)? {
                        return Err("remote_terminal_write_disabled: el host no permite usar terminales en remoto".into());
                    }
                    let dimension = |key: &str, max: u64| {
                        payload.get(key).and_then(|v| v.as_u64()).filter(|&n| n > 0 && n <= max)
                            .map(|n| n as u16).ok_or_else(|| format!("remote_payload_invalid_{key}"))
                    };
                    if action == "open" {
                        let open = hooks.open_terminal.as_ref()
                            .ok_or("remote_terminal_runtime_unavailable: el runtime PTY del host no está adjunto")?;
                        let tid = open(&project, dimension("cols", 500)?, dimension("rows", 200)?)?;
                        return Ok(serde_json::json!({ "effect": "terminal_opened", "terminalId": tid }));
                    }
                    let tid: u32 = target_id
                        .trim()
                        .parse()
                        .map_err(|_| "remote_target_invalid: targetId de terminal debe ser numérico".to_string())?;
                    let runtime_ptys = hooks.ptys.as_ref().ok_or_else(|| {
                        "remote_terminal_runtime_unavailable: el runtime PTY del host no está adjunto".to_string()
                    })?;
                    conn.execute(
                        "UPDATE remote_leases SET acquired_at = ?3 WHERE host_id = ?1 AND resource_key = ?2",
                        params![host_id, resource_key, now],
                    )
                    .map_err(err)?;
                    match action.as_str() {
                        "write" => {
                            let data = payload
                                .get("data")
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                                .ok_or_else(|| "remote_payload_missing_terminal_data".to_string())?;
                            let bytes = runtime_ptys.write_in_project(tid, &project, data)?;
                            Ok(serde_json::json!({
                                "effect": "terminal_written",
                                "terminalId": tid,
                                "bytes": bytes,
                            }))
                        }
                        "close" => {
                            runtime_ptys.close_in_project(tid, &project)?;
                            Ok(serde_json::json!({ "effect": "terminal_closed", "terminalId": tid }))
                        }
                        "resize" => {
                            let (cols, rows) = (dimension("cols", 500)?, dimension("rows", 200)?);
                            runtime_ptys.resize_in_project(tid, &project, cols, rows)?;
                            Ok(serde_json::json!({
                                "effect": "terminal_resized",
                                "terminalId": tid,
                                "cols": cols,
                                "rows": rows,
                            }))
                        }
                        _ => Err(format!(
                            "remote_action_unsupported: acción '{action}' no soportada para terminal"
                        )),
                    }
                }
                _ => Err("remote_target_invalid".into()),
            }
        });

        let (final_status, ev_kind, result_json) = match exec_result {
            Ok(val) => ("completed", "remote.command.completed", val.to_string()),
            Err(e) => (
                "failed",
                "remote.command.failed",
                serde_json::json!({ "error": e }).to_string(),
            ),
        };
        conn.execute(
            "UPDATE remote_command_queue SET status = ?2, result_json = ?3 WHERE id = ?1",
            params![cmd_id, final_status, result_json],
        )
        .map_err(err)?;
        let ev_payload = serde_json::json!({
            "commandId": cmd_id,
            "targetKind": target_kind,
            "targetId": target_id,
            "action": action,
            "status": final_status,
            "result": serde_json::from_str::<serde_json::Value>(&result_json).unwrap_or(serde_json::Value::Null),
        })
        .to_string();
        let _ = publish_remote_event(conn, &project, ev_kind, &ev_payload, now);
        hooks.hub.publish(&project, ev_kind, serde_json::from_str(&ev_payload).unwrap_or_default());
        processed += 1;
    }
    Ok(processed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOST_FP: &str = "huella-del-host";

    #[test]
    fn invite_is_single_use_5min_ttl_fingerprint_checked_and_device_revocable() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let host = db::host_id(&conn).unwrap();

        // Invitación caducada (>5 min) debe rechazarse.
        let expired = create_invite(&conn, &host, HOST_FP, 1_000).unwrap();
        assert!(accept_invite(&mut conn, &expired.code, &expired.host_fingerprint, "ThinkPad", "key-ThinkPad", 1_301)
            .unwrap_err()
            .starts_with("remote_invite_expired:"));

        // Huella del host incorrecta debe rechazarse.
        let inv = create_invite(&conn, &host, HOST_FP, 2_000).unwrap();
        assert!(accept_invite(&mut conn, &inv.code, "bad-fingerprint", "ThinkPad", "key-ThinkPad", 2_010)
            .unwrap_err()
            .starts_with("remote_host_fingerprint_mismatch:"));

        // Emparejamiento válido consume la invitación (un solo uso).
        let paired = accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "ThinkPad", "key-ThinkPad", 2_020).unwrap();
        assert!(accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "Otro", "key-Otro", 2_030)
            .unwrap_err()
            .starts_with("remote_invite_used:"));

        // Segundo dispositivo para probar exclusión de lease.
        let inv2 = create_invite(&conn, &host, HOST_FP, 2_040).unwrap();
        let paired2 = accept_invite(&mut conn, &inv2.code, &inv2.host_fingerprint, "iPad", "key-iPad", 2_050).unwrap();
        let l1 = acquire_lease(&mut conn, &host, "ws:main", paired.id, 2_060).unwrap();
        assert_eq!(l1.generation, 1);
        assert!(acquire_lease(&mut conn, &host, "ws:main", paired2.id, 2_061)
            .unwrap_err()
            .starts_with("remote_lease_busy:"));

        // Revocar dispositivo 1 invalida su token y libera su lease.
        revoke_device(&mut conn, paired.id, 2_070).unwrap();
        assert!(verify_device(&conn, "key-ThinkPad", 2_071)
            .unwrap_err()
            .starts_with("remote_device_revoked:"));
        let l2 = acquire_lease(&mut conn, &host, "ws:main", paired2.id, 2_072).unwrap();
        assert_eq!(l2.device_id, paired2.id);
    }

    #[test]
    fn remote_consumer_executes_payload_revalidates_lease_revocation_and_recovers_crash() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let host = db::host_id(&conn).unwrap();
        let s_allowed = db::create_session(&conn, "/repo/a", "claude", "A", &["A"]).unwrap().id;
        let s_foreign = db::create_session(&conn, "/repo/b", "claude", "B", &["B"]).unwrap().id;

        let inv = create_invite(&conn, &host, HOST_FP, 5_000).unwrap();
        let paired = accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "ThinkPad", "key-ThinkPad", 5_010).unwrap();
        grant_device_project(&conn, paired.id, "/repo/a", "control", 5_012).unwrap();

        // 1. Adquirir lease sobre recurso derivado en host y encolar comando real sobre sesión válida.
        let rkey = format!("remote:/repo/a:agent:{s_allowed}");
        let lease = acquire_lease(&mut conn, &host, &rkey, paired.id, 5_015).unwrap();
        assert_eq!(lease.generation, 1);

        let cmd_ok = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "agent",
            &s_allowed.to_string(),
            "enqueue",
            r#"{"text":"ejecuta pruebas remotas","effort":"high"}"#,
            Some("client-supplied-ignored"),
            5_020,
        )
        .unwrap();

        // 2. Comando dirigido a sesión de otro proyecto debe fallar al ejecutarse sin efecto.
        let cmd_foreign = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "agent",
            &s_foreign.to_string(),
            "enqueue",
            r#"{"text":"intrusión"}"#,
            None,
            5_021,
        )
        .unwrap();

        assert_eq!(process_pending_remote_commands(&conn, 5_025).unwrap(), 2);

        let (st_ok, res_ok): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_ok], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_ok, "completed");
        assert!(res_ok.contains("queued_turn"), "{res_ok}");
        // Verificar efecto real en task_runs.
        let created_prompt: String = conn
            .query_row("SELECT prompt FROM task_runs WHERE session_id=?1 ORDER BY id DESC LIMIT 1", [s_allowed], |r| r.get(0))
            .unwrap();
        assert_eq!(created_prompt, "ejecuta pruebas remotas");

        let (st_for, res_for): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_foreign], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_for, "failed");
        assert!(res_for.contains("remote_target_not_found"), "{res_for}");

        // 3. Revalidación de generación de lease: si el lease avanza antes de ejecutar, el comando antiguo se rechaza.
        let cmd_stale = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "agent",
            &s_allowed.to_string(),
            "cancel",
            "{}",
            None,
            5_030,
        )
        .unwrap();
        let lease2 = acquire_lease(&mut conn, &host, &rkey, paired.id, 5_031).unwrap();
        assert_eq!(lease2.generation, 2);
        assert_eq!(process_pending_remote_commands(&conn, 5_032).unwrap(), 1);
        let (st_stale, res_stale): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_stale], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_stale, "failed");
        assert!(res_stale.contains("remote_lease_fenced"), "{res_stale}");

        // 4. Revocación antes de ejecutar bloquea cualquier comando pendiente.
        let cmd_rev = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "agent",
            &s_allowed.to_string(),
            "cancel",
            "{}",
            None,
            5_040,
        )
        .unwrap();
        revoke_device(&mut conn, paired.id, 5_041).unwrap();
        assert_eq!(process_pending_remote_commands(&conn, 5_042).unwrap(), 1);
        let (st_rev, res_rev): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_rev], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_rev, "failed");
        assert!(res_rev.contains("remote_device_revoked"), "{res_rev}");

        // 5. Recuperación tras caída: un comando en `running` pasa a `uncertain` sin repetirse.
        conn.execute("UPDATE remote_command_queue SET status='running' WHERE id=?1", [cmd_ok]).unwrap();
        assert_eq!(recover_interrupted_remote_commands(&conn, 5_050).unwrap(), 1);
        let st_rec: String = conn
            .query_row("SELECT status FROM remote_command_queue WHERE id=?1", [cmd_ok], |r| r.get(0))
            .unwrap();
        assert_eq!(st_rec, "uncertain");
    }

    #[cfg(unix)]
    #[test]
    fn remote_terminal_write_delivers_bytes_to_real_pty_and_blocks_foreign_terminal() {
        use std::io::Read;

        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let host = db::host_id(&conn).unwrap();
        let inv = create_invite(&conn, &host, HOST_FP, 6_000).unwrap();
        let paired = accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "ThinkPad", "key-ThinkPad", 6_005).unwrap();
        grant_device_project(&conn, paired.id, "/repo/a", "control", 6_006).unwrap();

        let ptys = crate::pty::Ptys::default();
        let (tid_a, mut reader_a) = ptys.open_test_shell("/repo/a", "read line && echo GOT:$line").unwrap();
        let (tid_b, _reader_b) = ptys.open_test_shell("/repo/b", "cat").unwrap();

        let rkey_a = format!("remote:/repo/a:terminal:{tid_a}");
        acquire_lease(&mut conn, &host, &rkey_a, paired.id, 6_010).unwrap();
        acquire_lease(&mut conn, &host, &format!("remote:/repo/a:terminal:{tid_b}"), paired.id, 6_010).unwrap();

        // 1. Escribir al terminal real del proyecto autorizado entrega los bytes al proceso shell.
        let cmd_write = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "terminal",
            &tid_a.to_string(),
            "write",
            r#"{"data":"hola_remote\n"}"#,
            None,
            6_011,
        )
        .unwrap();
        // H0 / HALL-063: sin opt-in explícito en host, la escritura remota a PTY se rechaza por contención.
        assert_eq!(
            process_pending_remote_commands_with_ptys(&conn, 6_011, Some(&ptys)).unwrap(),
            1
        );
        let (st_blocked, res_blocked): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_write], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_blocked, "failed", "{res_blocked}");
        assert!(res_blocked.contains("remote_terminal_write_disabled"), "{res_blocked}");

        // Activar opt-in explícito en host y verificar bloqueo de comandos catastróficos + entrega válida.
        conn.execute(
            "INSERT INTO settings(key, value) VALUES('remote_terminal_write_enabled', 'true') ON CONFLICT(key) DO UPDATE SET value='true'",
            [],
        )
        .unwrap();
        let cmd_cat = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "terminal",
            &tid_a.to_string(),
            "write",
            r#"{"data":"rm -rf /\n"}"#,
            None,
            6_011,
        )
        .unwrap();
        let cmd_write = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "terminal",
            &tid_a.to_string(),
            "write",
            r#"{"data":"hola_remote\n"}"#,
            None,
            6_011,
        )
        .unwrap();
        // 2. Intentar escribir al terminal de /repo/b desde un comando de /repo/a debe fallar.
        let cmd_foreign = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/a",
            "terminal",
            &tid_b.to_string(),
            "write",
            r#"{"data":"intrusion\n"}"#,
            None,
            6_012,
        )
        .unwrap();

        assert_eq!(
            process_pending_remote_commands_with_ptys(&conn, 6_015, Some(&ptys)).unwrap(),
            3
        );
        let (st_cat, res_cat): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_cat], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_cat, "failed", "{res_cat}");
        assert!(res_cat.contains("remote_terminal_policy_denied"), "{res_cat}");
        let (st_ok, res_ok): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_write], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_ok, "completed", "{res_ok}");
        assert!(res_ok.contains("terminal_written"), "{res_ok}");

        let mut out = String::new();
        let mut buf = [0u8; 512];
        for _ in 0..8 {
            match reader_a.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    out.push_str(&String::from_utf8_lossy(&buf[..n]));
                    if out.contains("GOT:hola_remote") {
                        break;
                    }
                }
            }
        }
        assert!(out.contains("GOT:hola_remote"), "PTY did not receive remote bytes: {out:?}");

        let (st_for, res_for): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_foreign], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(st_for, "failed", "{res_for}");
        assert!(res_for.contains("remote_target_not_found"), "{res_for}");

        ptys.close_test_pty(tid_a);
        ptys.close_test_pty(tid_b);
    }

    #[test]
    fn remote_steer_never_downgrades_and_blocks_are_preserved() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let host = db::host_id(&conn).unwrap();
        let s_claude = db::create_session(&conn, "/repo/x", "claude", "ps-c", &["c1"]).unwrap().id;
        let s_codex = db::create_session(&conn, "/repo/x", "codex", "ps-x", &["x1"]).unwrap().id;
        let inv = create_invite(&conn, &host, HOST_FP, 7_000).unwrap();
        let paired = accept_invite(&mut conn, &inv.code, &inv.host_fingerprint, "ThinkPad", "key-ThinkPad", 7_005).unwrap();
        grant_device_project(&conn, paired.id, "/repo/x", "control", 7_006).unwrap();

        // 1. Steer en motor sin soporte (`claude`) debe fallar explícitamente sin encolar nada.
        let rkey_c = format!("remote:/repo/x:agent:{s_claude}");
        acquire_lease(&mut conn, &host, &rkey_c, paired.id, 7_010).unwrap();
        let cmd_steer_claude = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/x",
            "agent",
            &s_claude.to_string(),
            "steer",
            r#"{"text":"desvía esto"}"#,
            None,
            7_011,
        )
        .unwrap();
        // 2. Steer en motor con soporte (`codex`) pero sin turno activo debe fallar sin encolar.
        let rkey_x = format!("remote:/repo/x:agent:{s_codex}");
        acquire_lease(&mut conn, &host, &rkey_x, paired.id, 7_012).unwrap();
        let cmd_steer_idle = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/x",
            "agent",
            &s_codex.to_string(),
            "steer",
            r#"{"text":"dirige en vacío"}"#,
            None,
            7_013,
        )
        .unwrap();
        // 3. Enqueue con bloques multimodales preserva queue_blocks_json.
        let cmd_blocks = enqueue_remote_command(
            &conn,
            paired.id,
            &host,
            "/repo/x",
            "agent",
            &s_claude.to_string(),
            "enqueue",
            r#"{"text":"paso 1","blocks":[{"kind":"text","text":"paso 1"},{"kind":"link","url":"https://example.com"}]}"#,
            None,
            7_014,
        )
        .unwrap();

        assert_eq!(process_pending_remote_commands(&conn, 7_015).unwrap(), 3);

        let res_sc: String = conn
            .query_row("SELECT coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_steer_claude], |r| r.get(0))
            .unwrap();
        assert!(res_sc.contains("remote_steer_unsupported"), "{res_sc}");

        let res_si: String = conn
            .query_row("SELECT coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_steer_idle], |r| r.get(0))
            .unwrap();
        assert!(res_si.contains("remote_steer_no_active_run"), "{res_si}");

        let (st_b, res_b): (String, String) = conn
            .query_row("SELECT status, coalesce(result_json,'') FROM remote_command_queue WHERE id=?1", [cmd_blocks], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(st_b, "completed", "{res_b}");
        let stored_blocks: Option<String> = conn
            .query_row("SELECT queue_blocks_json FROM task_runs WHERE session_id=?1 ORDER BY id DESC LIMIT 1", [s_claude], |r| r.get(0))
            .unwrap();
        assert!(stored_blocks.as_deref().unwrap_or("").contains("https://example.com"), "{stored_blocks:?}");
    }
}

/// RF-22 / RF-29 / CA-08: casos de `docs/validacion-v41/remote-pairing.md`.
#[cfg(test)]
#[path = "../tests/remote_rf22/pairing.rs"]
mod remote_rf22;
