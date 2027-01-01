//! Une Remote con la aplicación: identidad en el llavero, servidor, invitaciones y kill-switch.
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::integrations::{secrets, Context, Effect, ExternalCapability, Health, HealthState, Operation, StopReport};
use crate::remote_client::InviteLink;
use crate::remote_host::{self, Host, Hub, ServerHandle, LAN_PORT};
use crate::remote_pairing::{self as pairing, now_secs, RemoteRuntimeHooks};
use crate::remote_tls::Identity;
use crate::{db, err, AppState, CmdResult};

/// Dirección guardada al activar el acceso remoto; se restablece al arrancar.
const BIND_KEY: &str = "remote.server-bind";
const IDENTITY_KEY: &str = "remote.identity-fingerprint";

#[derive(Default)]
pub struct RemoteRuntime {
    server: Mutex<Option<ServerHandle>>,
    identity: Mutex<Option<Identity>>,
    /// Un solo relé de eventos por proceso aunque el servidor se reinicie.
    hub: Mutex<Option<Arc<Hub>>>,
}

impl RemoteRuntime {
    pub fn shutdown(&self) {
        let active = self.server.lock().ok().and_then(|mut slot| slot.take());
        drop(active);
    }
}

/// Clave de este perfil, creada la primera vez y guardada en el llavero del sistema.
pub fn identity(app: &AppHandle) -> CmdResult<Identity> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let runtime = app.state::<RemoteRuntime>();
    let mut cached = runtime.identity.lock().map_err(err)?;
    if let Some(identity) = cached.as_ref() { return Ok(identity.clone()); }
    let state = app.state::<AppState>();
    let (profile, known) = {
        let conn = state.db.lock().map_err(err)?;
        (db::host_id(&conn).map_err(err)?, db::get_setting(&conn, IDENTITY_KEY).map_err(err)?)
    };
    let identity = match (secrets::read("remote", &profile), &known) {
        (Some(secret), _) => Identity::from_pkcs8(&STANDARD.decode(secret.expose()).map_err(err)?)?,
        // Crear otra clave invalidaría en silencio todos los emparejamientos.
        (None, Some(_)) => return Err("remote_identity_unavailable: no se pudo leer la clave de este equipo; desbloquea el llavero del sistema".into()),
        (None, None) => {
            let key = Identity::generate()?;
            secrets::save("remote", &profile, &secrets::Secret::new(&STANDARD.encode(&key))?)?;
            Identity::from_pkcs8(&key)?
        }
    };
    match known {
        Some(known) if known != identity.fingerprint => return Err("remote_identity_mismatch: la clave del llavero no es la de este perfil".into()),
        Some(_) => {}
        None => db::set_setting(&*state.db.lock().map_err(err)?, IDENTITY_KEY, &identity.fingerprint).map_err(err)?,
    }
    *cached = Some(identity.clone());
    Ok(identity)
}

fn request_id(event: &Value) -> &Value {
    event.get("requestId").or_else(|| event.get("request_id")).unwrap_or(&Value::Null)
}

fn pending(app: &AppHandle, session: &db::Session) -> Vec<Value> {
    if session.engine == "codex" {
        crate::codex::coordinator_pending_approvals(app.state(), session.provider_session.clone())
    } else {
        crate::claude::session_pending_permissions(app.state(), session.id)
    }
}

fn hooks(app: &AppHandle, hub: Arc<Hub>) -> RemoteRuntimeHooks {
    let h = || app.clone();
    let (enqueue, steer, interrupt, permissions, respond, terminal) = (h(), h(), h(), h(), h(), h());
    RemoteRuntimeHooks {
        ptys: Some(app.state::<AppState>().ptys.clone()),
        enqueue_turn: Some(Arc::new(move |session, text, effort, blocks| {
            crate::runs::enqueue_session_with_blocks(&enqueue, session, text.into(), effort.map(Into::into), blocks)
        })),
        steer_codex: Some(Arc::new(move |thread, text| crate::codex::steer(&steer, thread, text))),
        interrupt_session: Some(Arc::new(move |session| {
            let state = interrupt.state::<AppState>();
            match session.engine.as_str() {
                "claude" => state.claude.interrupt(session.id),
                "codex" => crate::codex::interrupt(&interrupt, &session.provider_session),
                _ => state.acp.interrupt_bounded(&interrupt, session.id),
            }
        })),
        permissions: Some(Arc::new(move |session| pending(&permissions, session))),
        respond: Some(Arc::new(move |session, id, decision| {
            // La petición debe seguir pendiente y ser de esta sesión, no de otra del host.
            if id.is_null() || !pending(&respond, session).iter().any(|event| request_id(event) == id) {
                return Err("remote_permission_gone: esa petición ya no está pendiente en la sesión".into());
            }
            if session.engine == "codex" {
                crate::codex::coordinator_respond(respond.clone(), respond.state(), id.clone(), decision.into())
            } else {
                crate::claude::session_respond(respond.clone(), respond.state(), id.as_str().unwrap_or("").into(), decision.into())
            }
        })),
        open_terminal: Some(Arc::new(move |project, cols, rows| {
            crate::pty::open(&terminal.state::<AppState>(), project.into(), None, cols, rows, None)
        })),
        hub,
    }
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServerStatus {
    pub running: bool,
    pub addr: Option<String>,
    /// Dispositivos con una conexión abierta ahora.
    pub connected: Vec<i64>,
}

fn status(slot: &Option<ServerHandle>) -> RemoteServerStatus {
    slot.as_ref().map(|s| RemoteServerStatus { running: true, addr: Some(s.addr.to_string()), connected: s.host.connected_devices() })
        .unwrap_or_default()
}

fn start(app: &AppHandle, bind: &str) -> CmdResult<RemoteServerStatus> {
    let runtime = app.state::<RemoteRuntime>();
    let identity = identity(app)?;
    let mut slot = runtime.server.lock().map_err(err)?;
    if slot.is_some() { return Ok(status(&slot)); }
    let hub = {
        let mut hub = runtime.hub.lock().map_err(err)?;
        hub.get_or_insert_with(|| {
            let hub = Arc::new(Hub::default());
            remote_host::relay(app, hub.clone());
            hub
        }).clone()
    };
    let db_path = app.path().app_data_dir().map_err(err)?.join("filigranas.db");
    let host = Host::new(db_path, identity, hooks(app, hub));
    // En loopback no hay a quién descubrir.
    let discovery = if bind.starts_with("lan") { LAN_PORT } else { 0 };
    *slot = Some(remote_host::start(host, bind, discovery)?);
    Ok(status(&slot))
}

/// Restablece el acceso remoto que el usuario dejó activado.
pub fn resume(app: &AppHandle) {
    let saved = |app: &AppHandle| app.state::<AppState>().db.lock().ok()
        .and_then(|conn| db::get_setting(&conn, BIND_KEY).ok().flatten()).filter(|b| !b.is_empty());
    let Some(bind) = saved(app) else { return };
    let app = app.clone();
    // El llavero puede pedir desbloqueo: no retrasa la ventana.
    std::thread::spawn(move || {
        if let Err(e) = start(&app, &bind) {
            crate::diag::warn("remote", "no se pudo restablecer el acceso remoto", json!({ "error": e }));
        }
        // Una parada mientras el llavero respondía ya borró la dirección: no se reabre a su espalda.
        if saved(&app).is_none() { app.state::<RemoteRuntime>().shutdown(); }
    });
}

/// Activa el acceso remoto. Sin dirección solo escucha en loopback; `lan` lo abre a la red privada.
#[tauri::command]
pub async fn remote_server_start(app: AppHandle, bind_addr: Option<String>) -> CmdResult<RemoteServerStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let bind = bind_addr.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("127.0.0.1:0");
        let status = start(&app, bind)?;
        db::set_setting(&*app.state::<AppState>().db.lock().map_err(err)?, BIND_KEY, bind).map_err(err)?;
        Ok(status)
    }).await.map_err(err)?
}

/// Corta las conexiones y deja de escuchar. El trabajo en curso sigue en el host.
#[tauri::command]
pub async fn remote_server_stop(app: AppHandle) -> CmdResult<RemoteServerStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        db::set_setting(&*app.state::<AppState>().db.lock().map_err(err)?, BIND_KEY, "").map_err(err)?;
        app.state::<RemoteRuntime>().shutdown();
        Ok(RemoteServerStatus::default())
    }).await.map_err(err)?
}

#[tauri::command]
pub fn remote_server_status(runtime: tauri::State<RemoteRuntime>) -> CmdResult<RemoteServerStatus> {
    Ok(status(&*runtime.server.lock().map_err(err)?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    #[serde(flatten)]
    invite: pairing::RemoteInvite,
    /// Lo que se copia en el otro equipo: huella, código de un solo uso y direcciones privadas.
    link: String,
}

#[tauri::command]
pub fn remote_invite_create(app: AppHandle) -> CmdResult<Invitation> {
    let addrs = app.state::<RemoteRuntime>().server.lock().map_err(err)?.as_ref().map(ServerHandle::reachable)
        .ok_or("remote_server_stopped: activa el acceso remoto antes de invitar a un equipo")?;
    let fingerprint = identity(&app)?.fingerprint;
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let invite = pairing::create_invite(&conn, &db::host_id(&conn).map_err(err)?, &fingerprint, now_secs())?;
    let link = InviteLink { fingerprint, code: invite.code.clone(), addrs }.encode()?;
    Ok(Invitation { invite, link })
}

/// Revoca y corta ya las conexiones abiertas del dispositivo.
#[tauri::command]
pub fn remote_device_revoke(app: AppHandle, device_id: i64) -> CmdResult<()> {
    pairing::revoke_device(&mut *app.state::<AppState>().db.lock().map_err(err)?, device_id, now_secs())?;
    if let Some(server) = app.state::<RemoteRuntime>().server.lock().map_err(err)?.as_ref() {
        server.host.disconnect(Some(device_id));
    }
    Ok(())
}

pub struct Remote;
pub static CAPABILITY: Remote = Remote;

impl ExternalCapability for Remote {
    fn id(&self) -> &'static str {
        "remote"
    }

    fn health_check(&self, ctx: &Context) -> Health {
        let running = ctx.app.and_then(|app| app.state::<RemoteRuntime>().server.lock().ok().map(|s| status(&s))).unwrap_or_default();
        match running.addr {
            Some(addr) => Health { state: HealthState::Ready, detail: format!("acceso remoto activo en {addr}; {} equipos conectados", running.connected.len()) },
            None => Health { state: HealthState::NotConfigured, detail: "acceso remoto desactivado".into() },
        }
    }

    /// Remote es para la persona, desde otro equipo: no ofrece ninguna operación a Jev.
    fn capabilities(&self) -> &'static [Operation] {
        &[Operation { id: "remote.status", effect: Effect::Read, needs_approval: false }]
    }

    /// Cierra el acceso, suelta los leases y anula las órdenes sin ejecutar. No desempareja equipos.
    /// Reactivarlo es una decisión explícita en el host.
    fn revoke_and_stop(&self, ctx: &Context, reason: &str) -> CmdResult<StopReport> {
        let report = ctx.db(|conn| {
            db::set_setting(conn, BIND_KEY, "").map_err(err)?;
            let error = json!({ "error": format!("remote_stopped: {reason}") }).to_string();
            let cancelled = conn.execute("UPDATE remote_command_queue SET status = 'failed', result_json = ?1 WHERE status = 'queued'", [error]).map_err(err)?;
            let leases = conn.execute("DELETE FROM remote_leases", []).map_err(err)?;
            let uncertain: u32 = conn.query_row("SELECT count(*) FROM remote_command_queue WHERE status = 'running'", [], |r| r.get(0)).map_err(err)?;
            Ok(StopReport { stopped: cancelled + leases, uncertain: uncertain as usize })
        })?;
        if let Some(app) = ctx.app {
            let runtime = app.state::<RemoteRuntime>();
            let server = ctx.stop_effect(|| {
                Ok(runtime.server.try_lock().map_err(|_| "Remote está cambiando de estado")?.take())
            })?;
            drop(server);
        }
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kill_switch_drops_leases_and_unexecuted_commands_but_keeps_devices() {
        let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
        let host = db::host_id(&conn).unwrap();
        db::set_setting(&conn, BIND_KEY, "lan").unwrap();
        let invite = pairing::create_invite(&conn, &host, "fp", 10).unwrap();
        let device = pairing::accept_invite(&mut conn, &invite.code, "fp", "Mac", "k", 11).unwrap();
        pairing::grant_device_project(&conn, device.id, "/a", "control", 11).unwrap();
        pairing::acquire_lease(&mut conn, &host, "remote:/a:agent:1", device.id, 12).unwrap();
        pairing::enqueue_remote_command(&conn, device.id, &host, "/a", "agent", "1", "cancel", "{}", None, 12).unwrap();
        let db = Mutex::new(conn);
        let ctx = Context::new(&db, None);
        assert_eq!(CAPABILITY.revoke_and_stop(&ctx, "pausa global").unwrap(), StopReport { stopped: 2, uncertain: 0 });
        assert_eq!(CAPABILITY.revoke_and_stop(&ctx, "pausa global").unwrap(), StopReport::default());
        let conn = db.lock().unwrap();
        assert!(pairing::verify_device(&conn, "k", 13).is_ok());
        assert_eq!(db::get_setting(&conn, BIND_KEY).unwrap().as_deref(), Some(""));
    }
}
