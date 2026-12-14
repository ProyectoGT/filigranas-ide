//! Filigranas Remote, lado cliente: conexión con un host emparejado, reconexión y transferencias.
//! Nada se ejecuta aquí: el trabajo, los archivos y los permisos son del host (RM-01).
use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::remote_host::{discover, CHUNK, LAN_PORT, MAX_FILE};
use crate::remote_tls::{self as tls, is_private, read_frame, sha256_hex, write_frame, ClientStream, Identity};
use crate::{err, CmdResult};

const CONNECT: Duration = Duration::from_millis(1_500);
/// Espera de eventos en el host; también sirve de latido.
const POLL_MS: u64 = 1_500;
/// Sin respuesta en este plazo la conexión se da por perdida (recuperación ≤ 5 s).
const SILENCE: Duration = Duration::from_millis(2_500);
/// Plazo de una respuesta. Si vence, se repite en otra conexión durante `RETRY`.
const REPLY: Duration = Duration::from_secs(4);
const RETRY: Duration = Duration::from_secs(12);
const MAX_BACKOFF: Duration = Duration::from_millis(800);
const LINK_PREFIX: &str = "filigranas-remote:";
/// Fallo de red: se puede reconectar. Los demás errores son respuestas del host.
const IO: &str = "remote_unreachable: ";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostRecord {
    pub host_id: String,
    pub name: String,
    pub fingerprint: String,
    pub addrs: Vec<SocketAddr>,
}

#[derive(Serialize, Deserialize)]
pub struct InviteLink {
    pub fingerprint: String,
    pub code: String,
    pub addrs: Vec<SocketAddr>,
}

impl InviteLink {
    pub fn encode(&self) -> CmdResult<String> {
        Ok(format!("{LINK_PREFIX}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(serde_json::to_vec(self).map_err(err)?)))
    }

    pub fn decode(link: &str) -> CmdResult<Self> {
        link.trim().strip_prefix(LINK_PREFIX)
            .filter(|raw| raw.len() < 4096)
            .and_then(|raw| base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(raw).ok())
            .and_then(|raw| serde_json::from_slice::<Self>(&raw).ok())
            // Un enlace manipulado no debe llevar a este equipo a marcar direcciones públicas.
            .filter(|l| l.fingerprint.len() == 64 && l.addrs.len() <= 8 && l.addrs.iter().all(|a| is_private(a.ip())))
            .ok_or_else(|| "remote_link_invalid: copia el enlace de invitación completo".into())
    }
}

struct Wire {
    stream: ClientStream,
}

impl Wire {
    /// Conecta con la primera dirección que demuestre ser el host de esa huella.
    fn dial(identity: &Identity, fingerprint: &str, addrs: &[SocketAddr], hello: &Value) -> CmdResult<(Self, SocketAddr, Value)> {
        let config = identity.client_config(fingerprint)?;
        let mut last = format!("{IO}el host no responde");
        for addr in addrs {
            let attempt = || -> CmdResult<(Self, Value)> {
                let tcp = TcpStream::connect_timeout(addr, CONNECT).map_err(|e| format!("{IO}{e}"))?;
                tcp.set_nodelay(true).map_err(err)?;
                tcp.set_read_timeout(Some(SILENCE)).map_err(err)?;
                tcp.set_write_timeout(Some(SILENCE)).map_err(err)?;
                let name = rustls::pki_types::ServerName::try_from("filigranas.remote").map_err(err)?;
                let conn = rustls::ClientConnection::new(config.clone(), name).map_err(err)?;
                let mut wire = Self { stream: ClientStream::new(conn, tcp) };
                let welcome = wire.exchange(hello, SILENCE)?;
                Ok((wire, welcome))
            };
            match attempt() {
                Ok((wire, welcome)) => return Ok((wire, *addr, welcome)),
                Err(e) if e.starts_with(IO) => last = e,
                Err(e) => return Err(e),
            }
        }
        Err(last)
    }

    fn exchange(&mut self, request: &Value, limit: Duration) -> CmdResult<Value> {
        self.stream.sock.set_read_timeout(Some(limit)).map_err(err)?;
        write_frame(&mut self.stream, request).map_err(|e| format!("{IO}{e}"))?;
        let mut reply = read_frame(&mut self.stream, tls::MAX_FRAME).map_err(|e| format!("{IO}{e}"))?;
        match reply["error"].as_str() {
            Some(e) => Err(e.into()),
            None => Ok(reply["ok"].take()),
        }
    }

    fn call(&mut self, method: &str, params: &Value) -> CmdResult<Value> {
        self.exchange(&json!({ "method": method, "params": params }), REPLY)
    }
}

/// Empareja este equipo. La invitación solo se entrega tras comprobar la huella del host.
pub fn pair(identity: &Identity, link: &str, device_name: &str) -> CmdResult<HostRecord> {
    let invite = InviteLink::decode(link)?;
    let hello = json!({ "protocol": tls::PROTOCOL, "pair": invite.code, "deviceName": device_name });
    let (_, addr, welcome) = Wire::dial(identity, &invite.fingerprint, &invite.addrs, &hello)?;
    let mut addrs = vec![addr];
    addrs.extend(invite.addrs.into_iter().filter(|a| *a != addr));
    Ok(HostRecord {
        host_id: welcome["hostId"].as_str().filter(|id| crate::db::valid_identity_uuid(id)).ok_or("remote_host_invalid: identidad de host no válida")?.into(),
        name: welcome["hostName"].as_str().unwrap_or("Host").chars().take(120).collect(),
        fingerprint: invite.fingerprint,
        addrs,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    Connected,
    Reconnecting,
    /// Más de 5 s sin respuesta: host apagado, suspendido, sin red o con el runtime detenido.
    Offline,
    /// Protocolos distintos.
    Incompatible,
    /// El host retiró el acceso a este equipo.
    Revoked,
    Disconnected,
}

/// Lo que cambia en el enlace: estado o lote de eventos del host.
pub type Sink = Arc<dyn Fn(&str, Value) + Send + Sync>;

pub struct Link {
    identity: Identity,
    host: Mutex<HostRecord>,
    idle: Mutex<Vec<Wire>>,
    state: Mutex<LinkState>,
    stop: AtomicBool,
    /// Dónde preguntar si cambia la IP del host.
    discovery: SocketAddr,
    sink: Sink,
    /// Pruebas: retiene el primer intento del canal de eventos para simular un hilo lento.
    #[cfg(test)]
    gate: Mutex<Option<std::sync::mpsc::Receiver<()>>>,
}

impl Link {
    pub fn open(identity: Identity, host: HostRecord, discovery: Option<SocketAddr>, sink: Sink) -> CmdResult<Arc<Self>> {
        Self::start(Arc::new(Self {
            identity,
            host: Mutex::new(host),
            idle: Default::default(),
            state: Mutex::new(LinkState::Reconnecting),
            stop: AtomicBool::new(false),
            discovery: discovery.unwrap_or_else(|| SocketAddr::from((Ipv4Addr::BROADCAST, LAN_PORT))),
            sink,
            #[cfg(test)]
            gate: Mutex::new(None),
        }))
    }

    /// Pruebas: como `open`, pero el canal de eventos no intenta conectar hasta que se envía
    /// (o se suelta) el `Sender` devuelto. Las peticiones (`call`) no dependen de ese canal.
    #[cfg(test)]
    pub(crate) fn open_gated(identity: Identity, host: HostRecord, discovery: Option<SocketAddr>, sink: Sink) -> CmdResult<(Arc<Self>, std::sync::mpsc::Sender<()>)> {
        let (release, gate) = std::sync::mpsc::channel();
        let link = Arc::new(Self {
            identity,
            host: Mutex::new(host),
            idle: Default::default(),
            state: Mutex::new(LinkState::Reconnecting),
            stop: AtomicBool::new(false),
            discovery: discovery.unwrap_or_else(|| SocketAddr::from((Ipv4Addr::BROADCAST, LAN_PORT))),
            sink,
            gate: Mutex::new(Some(gate)),
        });
        Ok((Self::start(link)?, release))
    }

    fn start(link: Arc<Self>) -> CmdResult<Arc<Self>> {
        let worker = link.clone();
        std::thread::Builder::new().name("filigranas-remote-link".into()).spawn(move || worker.follow()).map_err(err)?;
        Ok(link)
    }

    pub fn state(&self) -> LinkState {
        self.state.lock().map(|s| *s).unwrap_or(LinkState::Offline)
    }

    pub fn close(&self) {
        self.stop.store(true, Ordering::SeqCst);
        self.set(LinkState::Disconnected);
        if let Ok(mut idle) = self.idle.lock() { idle.clear(); }
    }

    fn set(&self, next: LinkState) {
        let Ok(mut state) = self.state.lock() else { return };
        // Desconectado es decisión del usuario: un intento en vuelo no lo cambia.
        if *state == next || (self.stop.load(Ordering::SeqCst) && next != LinkState::Disconnected) { return; }
        *state = next;
        drop(state);
        (self.sink)("state", json!(next));
    }

    fn dial(&self) -> CmdResult<(Wire, Value)> {
        let host = self.host.lock().map_err(err)?.clone();
        let hello = json!({ "protocol": tls::PROTOCOL });
        let first = Wire::dial(&self.identity, &host.fingerprint, &host.addrs, &hello);
        let (wire, addr, welcome) = match first {
            // ¿Otra IP? La respuesta solo da una dirección: la huella se vuelve a comprobar en TLS.
            Err(e) if e.starts_with(IO) => match discover(&host.fingerprint, self.discovery, Duration::from_millis(400)) {
                Some(addr) => Wire::dial(&self.identity, &host.fingerprint, &[addr], &hello)?,
                None => return Err(e),
            },
            other => other?,
        };
        if welcome["hostId"] != host.host_id.as_str() {
            return Err("remote_host_invalid: la clave responde con otra identidad de host".into());
        }
        if host.addrs.first() != Some(&addr) {
            let mut current = self.host.lock().map_err(err)?;
            current.addrs.retain(|a| *a != addr);
            current.addrs.insert(0, addr);
            current.addrs.truncate(8);
            let record = json!(*current);
            drop(current);
            (self.sink)("address", record);
        }
        Ok((wire, welcome))
    }

    /// Sigue los eventos del host y reconecta con espera creciente y tope de 0,8 s.
    fn follow(&self) {
        #[cfg(test)]
        if let Some(gate) = self.gate.lock().ok().and_then(|mut gate| gate.take()) {
            let _ = gate.recv();
        }
        let (mut cursor, mut lost, mut backoff) = (Value::Null, Instant::now(), Duration::from_millis(100));
        while !self.stop.load(Ordering::SeqCst) {
            let error = match self.dial() {
                Ok((mut wire, welcome)) => {
                    if cursor.is_null() { cursor = welcome["cursor"].clone(); }
                    self.set(LinkState::Connected);
                    backoff = Duration::from_millis(100);
                    let error = self.pump(&mut wire, &mut cursor);
                    lost = Instant::now();
                    error
                }
                Err(e) => e,
            };
            if self.stop.load(Ordering::SeqCst) { break; }
            if let Ok(mut idle) = self.idle.lock() { idle.clear(); }
            let fatal = ["remote_device_revoked", "remote_device_expired", "remote_auth_denied"].iter().any(|p| error.starts_with(p));
            if fatal || error.starts_with("remote_incompatible") || error.starts_with("remote_host_invalid") {
                self.set(if fatal { LinkState::Revoked } else { LinkState::Incompatible });
                return;
            }
            self.set(if lost.elapsed() > Duration::from_secs(5) { LinkState::Offline } else { LinkState::Reconnecting });
            std::thread::sleep(backoff);
            backoff = (backoff * 2).min(MAX_BACKOFF);
        }
    }

    fn pump(&self, wire: &mut Wire, cursor: &mut Value) -> String {
        loop {
            let request = json!({ "method": "events", "params": { "cursor": *cursor, "waitMs": POLL_MS } });
            let mut batch = match wire.exchange(&request, SILENCE) {
                Ok(batch) => batch,
                Err(e) => return e,
            };
            if self.stop.load(Ordering::SeqCst) { return String::new(); }
            *cursor = json!({ "epoch": batch["epoch"], "seq": batch["seq"] });
            let resync = batch["resync"] == true;
            if resync || batch["events"].as_array().is_some_and(|e| !e.is_empty()) {
                (self.sink)("events", json!({ "resync": resync, "events": batch["events"].take() }));
            }
        }
    }

    /// Usa una conexión libre o abre otra. Si se cae, repite la petición: las órdenes llevan una
    /// clave y el host las ejecuta una sola vez aunque se haya perdido el acuse.
    pub fn call(&self, method: &str, mut params: Value) -> CmdResult<Value> {
        if method == "command" && params["key"].as_str().is_none_or(str::is_empty) {
            params["key"] = json!(uuid::Uuid::new_v4().to_string());
        }
        self.with_wire(|wire| wire.call(method, &params))
    }

    fn with_wire<T>(&self, mut work: impl FnMut(&mut Wire) -> CmdResult<T>) -> CmdResult<T> {
        let until = Instant::now() + RETRY;
        loop {
            if self.stop.load(Ordering::SeqCst) { return Err(format!("{IO}desconectado de este host")); }
            let idle = self.idle.lock().map_err(err)?.pop();
            let error = match idle.map_or_else(|| self.dial().map(|(wire, _)| wire), Ok) {
                Ok(mut wire) => match work(&mut wire) {
                    // Un rechazo del host deja la conexión utilizable.
                    Err(e) if e.starts_with(IO) => e,
                    result => {
                        self.give_back(wire);
                        return result;
                    }
                },
                Err(e) => e,
            };
            if !error.starts_with(IO) || Instant::now() >= until { return Err(error); }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    fn give_back(&self, wire: Wire) {
        if let Ok(mut idle) = self.idle.lock() {
            if idle.len() < 3 && !self.stop.load(Ordering::SeqCst) { idle.push(wire); }
        }
    }

    /// Descarga un archivo del host y comprueba su huella.
    pub fn download(&self, project: &str, path: &str) -> CmdResult<(Vec<u8>, String)> {
        self.with_wire(|wire| {
            let (mut data, mut sha256) = (Vec::new(), String::new());
            loop {
                let part = wire.call("file.read", &json!({ "project": project, "path": path, "offset": data.len() }))?;
                let size = part["size"].as_u64().unwrap_or(u64::MAX);
                if size > MAX_FILE { return Err("remote_file_too_large: el host anuncia un archivo mayor del límite".into()); }
                if let Some(sha) = part["sha256"].as_str() { sha256 = sha.into(); }
                let chunk = base64::engine::general_purpose::STANDARD.decode(part["data"].as_str().unwrap_or("")).map_err(err)?;
                data.extend_from_slice(&chunk);
                if data.len() as u64 >= size || chunk.is_empty() { break; }
            }
            if sha256_hex(&data) != sha256 { return Err("remote_download_corrupt: el archivo cambió durante la descarga; repítela".into()); }
            Ok((data, sha256))
        })
    }

    /// Sube un archivo. `expected` es la huella de la versión que sustituye; nula si es nuevo.
    /// Si se pierde el último acuse, el reintento encuentra el archivo ya guardado y lo da por bueno.
    pub fn upload(&self, project: &str, path: &str, data: &[u8], expected: Option<&str>) -> CmdResult<String> {
        let sha256 = sha256_hex(data);
        let mut committing = false;
        self.with_wire(|wire| {
            if committing {
                let current = wire.call("file.read", &json!({ "project": project, "path": path }));
                match current {
                    Ok(current) if current["sha256"] == sha256.as_str() => return Ok(sha256.clone()),
                    Err(e) if e.starts_with(IO) => return Err(e),
                    _ => committing = false,
                }
            }
            wire.call("file.write", &json!({ "project": project, "path": path, "size": data.len(), "sha256": sha256, "expectedSha256": expected }))?;
            for (i, chunk) in data.chunks(CHUNK).enumerate() {
                wire.call("file.chunk", &json!({ "offset": i * CHUNK, "data": base64::engine::general_purpose::STANDARD.encode(chunk) }))?;
            }
            committing = true;
            wire.call("file.commit", &json!({}))?;
            Ok(sha256.clone())
        })
    }
}

// ---------------------------------------------------------------- comandos de la aplicación

#[derive(Default)]
pub struct RemoteLinks(Mutex<HashMap<String, Arc<Link>>>);

impl RemoteLinks {
    pub fn shutdown(&self) {
        if let Ok(mut links) = self.0.lock() {
            for (_, link) in links.drain() { link.close(); }
        }
    }

    fn get(&self, host_id: &str) -> CmdResult<Arc<Link>> {
        self.0.lock().map_err(err)?.get(host_id).cloned().ok_or_else(|| format!("{IO}conecta antes con ese host"))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteHostView {
    #[serde(flatten)]
    host: HostRecord,
    state: LinkState,
}

fn save_host(conn: &rusqlite::Connection, host: &HostRecord) -> CmdResult<()> {
    conn.execute(
        "INSERT INTO remote_hosts(host_id, name, fingerprint, addrs_json, paired_at) VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(host_id) DO UPDATE SET name = excluded.name, fingerprint = excluded.fingerprint, addrs_json = excluded.addrs_json",
        rusqlite::params![host.host_id, host.name, host.fingerprint, serde_json::to_string(&host.addrs).map_err(err)?, crate::remote_pairing::now_secs()],
    ).map_err(err)?;
    Ok(())
}

fn hosts(conn: &rusqlite::Connection) -> CmdResult<Vec<HostRecord>> {
    let mut q = conn.prepare("SELECT host_id, name, fingerprint, addrs_json FROM remote_hosts ORDER BY paired_at").map_err(err)?;
    let rows = q.query_map([], |r| Ok(HostRecord {
        host_id: r.get(0)?, name: r.get(1)?, fingerprint: r.get(2)?,
        addrs: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
    })).map_err(err)?.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
    Ok(rows)
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(err)?
}

/// Empareja este equipo con el host de la invitación y se conecta.
#[tauri::command]
pub async fn remote_host_pair(app: tauri::AppHandle, link: String, device_name: Option<String>) -> CmdResult<RemoteHostView> {
    use tauri::Manager;
    blocking(move || {
        let identity = crate::remote_app::identity(&app)?;
        let name = device_name.filter(|n| !n.trim().is_empty()).unwrap_or_else(crate::remote_host::device_name);
        let host = pair(&identity, &link, &name)?;
        save_host(&*app.state::<crate::AppState>().db.lock().map_err(err)?, &host)?;
        connect(&app, host)
    }).await
}

#[tauri::command]
pub async fn remote_host_connect(app: tauri::AppHandle, host_id: String) -> CmdResult<RemoteHostView> {
    use tauri::Manager;
    blocking(move || {
        let host = hosts(&*app.state::<crate::AppState>().db.lock().map_err(err)?)?.into_iter()
            .find(|h| h.host_id == host_id).ok_or("remote_host_unknown: ese host no está emparejado")?;
        connect(&app, host)
    }).await
}

fn connect(app: &tauri::AppHandle, host: HostRecord) -> CmdResult<RemoteHostView> {
    use tauri::{Emitter, Manager};
    let identity = crate::remote_app::identity(app)?;
    let (emitter, id) = (app.clone(), host.host_id.clone());
    let sink: Sink = Arc::new(move |kind, value| {
        if kind == "address" {
            // El host cambió de IP: se recuerda para la próxima vez.
            if let (Ok(host), Some(state)) = (serde_json::from_value::<HostRecord>(value), emitter.try_state::<crate::AppState>()) {
                if let Ok(conn) = state.db.lock() {
                    let _ = conn.execute("UPDATE remote_hosts SET addrs_json = ?2 WHERE host_id = ?1",
                        rusqlite::params![host.host_id, serde_json::to_string(&host.addrs).unwrap_or_default()]);
                }
            }
            return;
        }
        let _ = emitter.emit_to("main", "remote-host", json!({ "hostId": id, "kind": kind, "value": value }));
    });
    let links = app.state::<RemoteLinks>();
    let mut links = links.0.lock().map_err(err)?;
    if let Some(old) = links.remove(&host.host_id) { old.close(); }
    let link = Link::open(identity, host.clone(), None, sink)?;
    let state = link.state();
    links.insert(host.host_id.clone(), link);
    Ok(RemoteHostView { host, state })
}

/// Deja de seguir el host; su trabajo continúa.
#[tauri::command]
pub fn remote_host_disconnect(links: tauri::State<RemoteLinks>, host_id: String) -> CmdResult<()> {
    if let Some(link) = links.0.lock().map_err(err)?.remove(&host_id) { link.close(); }
    Ok(())
}

#[tauri::command]
pub fn remote_host_forget(state: tauri::State<crate::AppState>, links: tauri::State<RemoteLinks>, host_id: String) -> CmdResult<()> {
    remote_host_disconnect(links, host_id.clone())?;
    state.db.lock().map_err(err)?.execute("DELETE FROM remote_hosts WHERE host_id = ?1", [host_id]).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub fn remote_hosts_list(state: tauri::State<crate::AppState>, links: tauri::State<RemoteLinks>) -> CmdResult<Vec<RemoteHostView>> {
    let hosts = hosts(&*state.db.lock().map_err(err)?)?;
    let links = links.0.lock().map_err(err)?;
    Ok(hosts.into_iter().map(|host| {
        let state = links.get(&host.host_id).map_or(LinkState::Disconnected, |l| l.state());
        RemoteHostView { host, state }
    }).collect())
}

/// Petición al host. Qué métodos existen y qué puede hacer este equipo lo decide el host.
#[tauri::command]
pub async fn remote_host_call(app: tauri::AppHandle, host_id: String, method: String, params: Option<Value>) -> CmdResult<Value> {
    use tauri::Manager;
    blocking(move || app.state::<RemoteLinks>().get(&host_id)?.call(&method, params.filter(Value::is_object).unwrap_or_else(|| json!({})))).await
}

/// Guarda en este equipo un archivo del host. No sustituye un archivo que ya exista.
#[tauri::command]
pub async fn remote_file_download(app: tauri::AppHandle, host_id: String, project: String, path: String, destination: String) -> CmdResult<String> {
    use std::io::Write;
    use tauri::Manager;
    blocking(move || {
        let (data, sha256) = app.state::<RemoteLinks>().get(&host_id)?.download(&project, &path)?;
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(Path::new(&destination)).map_err(err)?;
        file.write_all(&data).map_err(err)?;
        Ok(sha256)
    }).await
}

#[tauri::command]
pub async fn remote_file_upload(app: tauri::AppHandle, host_id: String, project: String, path: String, source: String, expected_sha256: Option<String>) -> CmdResult<String> {
    use tauri::Manager;
    blocking(move || {
        let meta = std::fs::metadata(&source).map_err(err)?;
        if !meta.is_file() || meta.len() > MAX_FILE { return Err(format!("remote_file_too_large: solo archivos de hasta {} MB", MAX_FILE >> 20)); }
        let data = std::fs::read(&source).map_err(err)?;
        app.state::<RemoteLinks>().get(&host_id)?.upload(&project, &path, &data, expected_sha256.as_deref())
    }).await
}
