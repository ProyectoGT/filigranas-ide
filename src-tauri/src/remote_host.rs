//! Filigranas Remote, lado anfitrión: servidor mTLS sobre el runtime que ya está en marcha.
//!
//! No crea otra base, cola, agente ni scheduler. Cada petición vuelve a comprobar que el
//! dispositivo sigue autorizado para el proyecto y las mutaciones pasan por la cola auditada
//! de `remote_pairing`, que llama a los mismos servicios que la ventana local (RM-01..05).
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::remote_pairing::{self as pairing, now_secs, RemoteDevice, RemoteRuntimeHooks};
use crate::remote_tls::{self as tls, is_private, read_frame, sha256_hex, write_frame, Identity, ServerStream};
use crate::{db, err, paths, CmdResult};

/// Puerto de la LAN (TCP para el servicio y UDP para volver a encontrar el host).
pub const LAN_PORT: u16 = 47615;
/// Tamaño máximo de un archivo transferido.
pub const MAX_FILE: u64 = 32 * 1024 * 1024;
/// Trozo de archivo por trama.
pub const CHUNK: usize = 512 * 1024;
/// Memoria total para subidas en curso, entre todos los equipos.
const UPLOAD_BUDGET: usize = 2 * MAX_FILE as usize;
const MAX_CONNS: usize = 32;
const MAX_UNAUTHENTICATED: usize = 8;
const MAX_PER_DEVICE: usize = 8;
const AUTH_DEADLINE: Duration = Duration::from_secs(5);
const IDLE: Duration = Duration::from_secs(120);
/// Un reenvío de una orden en curso espera su desenlace; menos que el plazo del cliente (4 s).
const REPLAY_WAIT: Duration = Duration::from_secs(3);

// ---------------------------------------------------------------- eventos

const HUB_EVENTS: usize = 4096;
const HUB_BYTES: usize = 8 * 1024 * 1024;
const HUB_EVENT: usize = 256 * 1024;

struct HubEvent {
    seq: u64,
    bytes: usize,
    project: String,
    body: Value,
}

struct HubState {
    epoch: String,
    seq: u64,
    bytes: usize,
    ring: VecDeque<HubEvent>,
}

/// Eventos vivos del runtime con cursor `(epoch, seq)`. Solo en memoria: si el host se reinicia
/// o el cliente se retrasa demasiado, recibe `resync` y pide una instantánea (RM-03).
pub struct Hub {
    state: Mutex<HubState>,
    changed: Condvar,
}

impl Default for Hub {
    fn default() -> Self {
        Self {
            state: Mutex::new(HubState { epoch: uuid::Uuid::new_v4().to_string(), seq: 0, bytes: 0, ring: VecDeque::new() }),
            changed: Condvar::new(),
        }
    }
}

impl Hub {
    pub fn publish(&self, project: &str, kind: &str, payload: Value) {
        let mut body = json!({ "project": project, "kind": kind, "payload": payload });
        let text = body.to_string();
        let mut bytes = text.len();
        if bytes > HUB_EVENT || crate::brain::known_secret(&text) {
            // Demasiado grande o con una credencial reconocible: se avisa sin el contenido.
            body = json!({ "project": project, "kind": kind, "payload": Value::Null, "omitted": true });
            bytes = 256;
        }
        let Ok(mut s) = self.state.lock() else { return };
        s.seq += 1;
        let seq = s.seq;
        body["seq"] = json!(seq);
        s.bytes += bytes;
        s.ring.push_back(HubEvent { seq, bytes, project: project.into(), body });
        while s.ring.len() > HUB_EVENTS || s.bytes > HUB_BYTES {
            let Some(old) = s.ring.pop_front() else { break };
            s.bytes -= old.bytes;
        }
        drop(s);
        self.changed.notify_all();
    }

    /// Se perdió algún evento antes de publicarlo: todos los cursores dejan de valer.
    fn reset(&self) {
        if let Ok(mut s) = self.state.lock() {
            s.epoch = uuid::Uuid::new_v4().to_string();
            s.ring.clear();
            s.bytes = 0;
        }
        self.changed.notify_all();
    }

    pub fn cursor(&self) -> Value {
        self.state.lock().map(|s| json!({ "epoch": s.epoch, "seq": s.seq })).unwrap_or_default()
    }

    /// Espera a que haya algo después del cursor, como mucho `wait`.
    fn wait(&self, cursor: &Value, wait: Duration) {
        let Ok(s) = self.state.lock() else { return };
        let _ = self.changed.wait_timeout_while(s, wait, |s| {
            cursor["epoch"] == s.epoch.as_str() && cursor["seq"].as_u64() == Some(s.seq)
        });
    }

    /// Eventos posteriores al cursor de los proyectos permitidos.
    fn read(&self, cursor: &Value, allowed: &[String]) -> Value {
        let Ok(s) = self.state.lock() else { return Value::Null };
        let oldest = s.ring.front().map_or(s.seq + 1, |e| e.seq);
        let after = cursor["seq"].as_u64().filter(|&n| cursor["epoch"] == s.epoch.as_str() && n <= s.seq && n + 1 >= oldest);
        let Some(after) = after else {
            return json!({ "epoch": s.epoch, "seq": s.seq, "resync": true, "events": [] });
        };
        let (mut last, mut size, mut events) = (after, 0, Vec::new());
        for e in s.ring.iter().skip((after + 1 - oldest) as usize) {
            last = e.seq;
            if allowed.contains(&e.project) {
                events.push(e.body.clone());
                size += e.bytes;
            }
            if size > 1024 * 1024 || events.len() >= 512 {
                break;
            }
        }
        json!({ "epoch": s.epoch, "seq": last, "resync": false, "events": events })
    }
}

// ---------------------------------------------------------------- descubrimiento

const ASK: &[u8; 5] = b"FLGD1";
const HERE: &[u8; 5] = b"FLGR1";

fn discovery_tag(kind: &[u8; 5], fingerprint: &str, nonce: &[u8], port: u16) -> Vec<u8> {
    let mut input = kind.to_vec();
    input.extend_from_slice(fingerprint.as_bytes());
    input.extend_from_slice(nonce);
    input.extend_from_slice(&port.to_be_bytes());
    ring::digest::digest(&ring::digest::SHA256, &input).as_ref().to_vec()
}

/// Solo contesta a quien ya conoce la huella del host: un equipo cualquiera de la red no
/// obtiene nombres ni sabe que hay un host. La respuesta es una pista; la identidad la prueba TLS.
fn discovery_reply(packet: &[u8], fingerprint: &str, port: u16) -> Option<Vec<u8>> {
    let nonce = packet.strip_prefix(ASK)?.get(..16)?;
    if packet.len() != 53 || packet[21..] != discovery_tag(ASK, fingerprint, nonce, 0)[..] {
        return None;
    }
    let mut reply = HERE.to_vec();
    reply.extend_from_slice(&port.to_be_bytes());
    reply.extend_from_slice(&discovery_tag(HERE, fingerprint, nonce, port));
    Some(reply)
}

/// Busca en la red local el host con esa huella. `target` es la difusión de la LAN (o loopback en pruebas).
pub fn discover(fingerprint: &str, target: SocketAddr, timeout: Duration) -> Option<SocketAddr> {
    let local: IpAddr = if target.ip().is_loopback() { Ipv4Addr::LOCALHOST.into() } else { Ipv4Addr::UNSPECIFIED.into() };
    let socket = UdpSocket::bind((local, 0)).ok()?;
    socket.set_broadcast(true).ok()?;
    let nonce = *uuid::Uuid::new_v4().as_bytes();
    let mut ask = ASK.to_vec();
    ask.extend_from_slice(&nonce);
    ask.extend_from_slice(&discovery_tag(ASK, fingerprint, &nonce, 0));
    socket.send_to(&ask, target).ok()?;
    let until = Instant::now() + timeout;
    let mut buf = [0u8; 64];
    while let Some(left) = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()) {
        socket.set_read_timeout(Some(left)).ok()?;
        let Ok((n, from)) = socket.recv_from(&mut buf) else { break };
        if n == 39 && buf.starts_with(HERE) && is_private(from.ip()) {
            let port = u16::from_be_bytes([buf[5], buf[6]]);
            if buf[7..39] == discovery_tag(HERE, fingerprint, &nonce, port)[..] {
                return Some(SocketAddr::new(from.ip(), port));
            }
        }
    }
    None
}

/// Direcciones privadas con las que este equipo sale a la LAN y a Tailscale. No envía nada:
/// conectar un UDP solo consulta la tabla de rutas.
fn private_addresses() -> Vec<IpAddr> {
    let mut found = Vec::new();
    for probe in ["192.0.2.1:9", "10.255.255.255:9", "192.168.255.255:9", "100.100.100.100:9"] {
        let ip = UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect(probe).and_then(|_| s.local_addr())).map(|a| a.ip());
        if let Ok(ip) = ip {
            if is_private(ip) && !ip.is_loopback() && !found.contains(&ip) {
                found.push(ip);
            }
        }
    }
    found
}

/// `lan[:puerto]` escucha en todas las interfaces y solo atiende a direcciones privadas.
/// Una dirección concreta tiene que ser privada. Sin nada, loopback.
fn bind_address(spec: &str) -> CmdResult<SocketAddr> {
    let spec = spec.trim();
    if let Some(rest) = spec.strip_prefix("lan") {
        let port = match rest.strip_prefix(':') {
            Some(port) => port.parse().map_err(|_| "remote_bind_invalid: puerto no válido")?,
            None if rest.is_empty() => LAN_PORT,
            None => return Err("remote_bind_invalid: usa «lan», «lan:puerto» o una dirección privada".into()),
        };
        return Ok(SocketAddr::from((Ipv4Addr::UNSPECIFIED, port)));
    }
    let addr: SocketAddr = spec.parse().map_err(|_| "remote_bind_invalid: usa «lan», «lan:puerto» o una dirección privada")?;
    if !is_private(addr.ip()) {
        return Err("remote_bind_forbidden: Remote no escucha en direcciones públicas".into());
    }
    Ok(addr)
}

// ---------------------------------------------------------------- servidor

struct Peer {
    stream: TcpStream,
    device: Option<i64>,
    since: Instant,
}

pub struct Host {
    db_path: PathBuf,
    identity: Identity,
    hooks: RemoteRuntimeHooks,
    peers: Mutex<HashMap<u64, Peer>>,
    next: AtomicU64,
    uploads: AtomicUsize,
}

impl Host {
    pub fn new(db_path: PathBuf, identity: Identity, hooks: RemoteRuntimeHooks) -> Arc<Self> {
        Arc::new(Self { db_path, identity, hooks, peers: Default::default(), next: AtomicU64::new(1), uploads: AtomicUsize::new(0) })
    }

    /// Corta ya las conexiones de un dispositivo (`None`: las de todos).
    pub fn disconnect(&self, device: Option<i64>) {
        if let Ok(peers) = self.peers.lock() {
            for peer in peers.values().filter(|p| device.is_none() || p.device == device) {
                let _ = peer.stream.shutdown(Shutdown::Both);
            }
        }
    }

    pub fn connected_devices(&self) -> Vec<i64> {
        let mut ids: Vec<i64> = self.peers.lock().map(|p| p.values().filter_map(|p| p.device).collect()).unwrap_or_default();
        ids.sort_unstable();
        ids.dedup();
        ids
    }

    /// Reserva un hueco; los que no se autentican tienen los suyos y no agotan el servicio.
    fn admit(&self, stream: &TcpStream) -> Option<u64> {
        let mut peers = self.peers.lock().ok()?;
        if peers.len() >= MAX_CONNS || peers.values().filter(|p| p.device.is_none()).count() >= MAX_UNAUTHENTICATED {
            return None;
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        peers.insert(id, Peer { stream: stream.try_clone().ok()?, device: None, since: Instant::now() });
        Some(id)
    }

    fn authenticated(&self, id: u64, device: i64) -> CmdResult<()> {
        let mut peers = self.peers.lock().map_err(err)?;
        if peers.values().filter(|p| p.device == Some(device)).count() >= MAX_PER_DEVICE {
            return Err("remote_overloaded: demasiadas conexiones de este equipo".into());
        }
        if let Some(peer) = peers.get_mut(&id) {
            peer.device = Some(device);
        }
        Ok(())
    }

    fn drop_stalled_handshakes(&self) {
        if let Ok(peers) = self.peers.lock() {
            for peer in peers.values().filter(|p| p.device.is_none() && p.since.elapsed() > AUTH_DEADLINE) {
                let _ = peer.stream.shutdown(Shutdown::Both);
            }
        }
    }

    fn open_db(&self) -> CmdResult<Connection> {
        let conn = Connection::open(&self.db_path).map_err(err)?;
        conn.busy_timeout(Duration::from_secs(5)).map_err(err)?;
        conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL;").map_err(err)?;
        Ok(conn)
    }

    fn serve(&self, id: u64, tcp: TcpStream, config: Arc<rustls::ServerConfig>) -> CmdResult<()> {
        tcp.set_nonblocking(false).map_err(err)?;
        tcp.set_nodelay(true).map_err(err)?;
        tcp.set_read_timeout(Some(AUTH_DEADLINE)).map_err(err)?;
        tcp.set_write_timeout(Some(AUTH_DEADLINE)).map_err(err)?;
        let mut stream = ServerStream::new(rustls::ServerConnection::new(config).map_err(err)?, tcp);
        let hello = read_frame(&mut stream, tls::MAX_HELLO).map_err(err)?;
        let key = stream.conn.peer_certificates().and_then(|c| c.first()).map(|c| sha256_hex(c.as_ref()))
            .ok_or("remote_auth_denied: cliente sin clave")?;
        let mut conn = self.open_db()?;
        let mut session = match self.hello(&mut conn, &key, &hello).and_then(|d| self.authenticated(id, d.id).map(|()| d)) {
            Ok(device) => Session { host: self, conn, key, device, upload: None },
            Err(e) => {
                let _ = write_frame(&mut stream, &json!({ "error": e }));
                return Err(e);
            }
        };
        let welcome = json!({
            "protocol": tls::PROTOCOL, "hostId": session.device.host_id, "hostName": device_name(),
            "os": std::env::consts::OS, "version": env!("CARGO_PKG_VERSION"), "deviceId": session.device.id,
            "cursor": self.hooks.hub.cursor(),
        });
        write_frame(&mut stream, &json!({ "ok": welcome })).map_err(err)?;
        stream.sock.set_read_timeout(Some(IDLE)).map_err(err)?;
        loop {
            let request = read_frame(&mut stream, tls::MAX_FRAME).map_err(err)?;
            // La autorización se comprueba en cada petición, no al conectar.
            session.device = match pairing::verify_device(&session.conn, &session.key, now_secs()) {
                Ok(device) => device,
                Err(e) => {
                    let _ = write_frame(&mut stream, &json!({ "error": e }));
                    return Err(e);
                }
            };
            let reply = match session.handle(request["method"].as_str().unwrap_or(""), &request["params"]) {
                Ok(value) => json!({ "ok": value }),
                Err(e) => json!({ "error": e }),
            };
            write_frame(&mut stream, &reply).map_err(err)?;
        }
    }

    fn hello(&self, conn: &mut Connection, key: &str, hello: &Value) -> CmdResult<RemoteDevice> {
        if hello["protocol"] != tls::PROTOCOL {
            return Err(format!("remote_incompatible: el host usa el protocolo {}; actualiza Filigranas en ambos equipos", tls::PROTOCOL));
        }
        let Some(code) = hello["pair"].as_str() else {
            return pairing::verify_device(conn, key, now_secs());
        };
        let name = hello["deviceName"].as_str().unwrap_or("");
        let device = pairing::accept_invite(conn, code, &self.identity.fingerprint, name, key, now_secs())?;
        crate::diag::info("remote", "dispositivo emparejado", json!({ "device": device.id }));
        Ok(device)
    }
}

pub struct ServerHandle {
    pub host: Arc<Host>,
    pub addr: SocketAddr,
    stop: Arc<AtomicBool>,
    threads: Vec<std::thread::JoinHandle<()>>,
}

impl ServerHandle {
    /// Direcciones que se ofrecen en la invitación.
    pub fn reachable(&self) -> Vec<SocketAddr> {
        if self.addr.ip().is_unspecified() {
            private_addresses().into_iter().map(|ip| SocketAddr::new(ip, self.addr.port())).collect()
        } else {
            vec![self.addr]
        }
    }
}

impl Drop for ServerHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.host.disconnect(None);
        for thread in self.threads.drain(..) {
            let _ = thread.join();
        }
        self.host.disconnect(None);
    }
}

/// Arranca el servidor. `discovery_port` 0 desactiva el descubrimiento.
pub fn start(host: Arc<Host>, bind: &str, discovery_port: u16) -> CmdResult<ServerHandle> {
    let config = host.identity.server_config()?;
    let listener = TcpListener::bind(bind_address(bind)?).map_err(|e| format!("remote_bind_failed: {e}"))?;
    let addr = listener.local_addr().map_err(err)?;
    listener.set_nonblocking(true).map_err(err)?;
    pairing::recover_interrupted_remote_commands(&host.open_db()?, now_secs())?;
    let stop = Arc::new(AtomicBool::new(false));
    let mut threads = Vec::new();

    if discovery_port != 0 {
        let ip: IpAddr = if addr.ip().is_loopback() { addr.ip() } else { Ipv4Addr::UNSPECIFIED.into() };
        // Opcional: si otro perfil ya usa el puerto, las direcciones de la invitación siguen valiendo.
        if let Ok(socket) = UdpSocket::bind((ip, discovery_port)) {
            socket.set_read_timeout(Some(Duration::from_millis(250))).map_err(err)?;
            let (stop, fingerprint) = (stop.clone(), host.identity.fingerprint.clone());
            threads.push(std::thread::Builder::new().name("filigranas-remote-discovery".into()).spawn(move || {
                let mut buf = [0u8; 64];
                while !stop.load(Ordering::SeqCst) {
                    let Ok((n, from)) = socket.recv_from(&mut buf) else { continue };
                    if let Some(reply) = discovery_reply(&buf[..n], &fingerprint, addr.port()).filter(|_| is_private(from.ip())) {
                        let _ = socket.send_to(&reply, from);
                    }
                }
            }).map_err(err)?);
        }
    }

    let (accepting, stopping) = (host.clone(), stop.clone());
    threads.push(std::thread::Builder::new().name("filigranas-remote".into()).spawn(move || {
        while !stopping.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, from)) => {
                    if !is_private(from.ip()) { continue; }
                    let Some(id) = accepting.admit(&stream) else { continue };
                    let (host, config) = (accepting.clone(), config.clone());
                    let spawned = std::thread::Builder::new().name("filigranas-remote-conn".into()).spawn(move || {
                        let _ = host.serve(id, stream, config);
                        if let Ok(mut peers) = host.peers.lock() { peers.remove(&id); }
                    });
                    if spawned.is_err() {
                        if let Ok(mut peers) = accepting.peers.lock() { peers.remove(&id); }
                    }
                }
                Err(_) => {
                    accepting.drop_stalled_handshakes();
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
        }
    }).map_err(err)?);
    Ok(ServerHandle { host, addr, stop, threads })
}

/// Nombre con el que este equipo se presenta a los ya emparejados.
pub fn device_name() -> String {
    #[cfg(unix)]
    {
        let mut buf = [0u8; 256];
        // SAFETY: el búfer es válido y se reserva su último byte como terminador.
        if unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len() - 1) } == 0 {
            let name = String::from_utf8_lossy(buf.split(|b| *b == 0).next().unwrap_or_default()).into_owned();
            if !name.is_empty() { return name; }
        }
    }
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Filigranas".into())
}

// ---------------------------------------------------------------- peticiones

struct Upload {
    target: PathBuf,
    project: String,
    path: String,
    expected: Option<String>,
    sha256: String,
    size: usize,
    data: Vec<u8>,
}

struct Session<'a> {
    host: &'a Host,
    conn: Connection,
    key: String,
    device: RemoteDevice,
    upload: Option<Upload>,
}

impl Drop for Session<'_> {
    fn drop(&mut self) {
        self.cancel_upload();
    }
}

fn text<'v>(params: &'v Value, key: &str) -> CmdResult<&'v str> {
    params[key].as_str().filter(|s| !s.is_empty()).ok_or_else(|| format!("remote_params_invalid: falta {key}"))
}

/// Recorta textos largos y oculta los que contienen una credencial reconocible.
fn public_text(value: Option<String>) -> Value {
    const MAX: usize = 32 * 1024;
    match value {
        Some(t) if crate::brain::known_secret(&t) => json!("[oculto: contiene una credencial]"),
        Some(t) if t.len() > MAX => json!(format!("{}\n[recortado]", &t[..t.floor_char_boundary(MAX)])),
        Some(t) => json!(t),
        None => Value::Null,
    }
}

/// Nombres cuyo contenido son credenciales o la base de Git; no salen ni entran por Remote.
fn private_name(name: &str) -> bool {
    let name = name.to_lowercase();
    matches!(name.as_str(), ".git" | ".npmrc" | ".netrc" | ".pypirc" | ".ssh" | ".aws" | "credentials" | "credentials.json")
        || [".env", "id_rsa", "id_ed25519", "id_ecdsa"].iter().any(|p| name.starts_with(p))
        || [".pem", ".key", ".p12", ".pfx", ".keystore"].iter().any(|s| name.ends_with(s))
}

/// Ruta relativa con `/`, válida en macOS y Windows: sin `..`, unidades, flujos alternativos (`a:b`)
/// ni nombres que Windows reinterpreta (punto o espacio finales, dispositivos).
fn relative(path: &str) -> CmdResult<PathBuf> {
    let mut out = PathBuf::new();
    for part in path.split('/').filter(|p| !p.is_empty() && *p != ".") {
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")));
        if part == ".." || part.ends_with(['.', ' ']) || part.contains(['\\', ':', '*', '?', '"', '<', '>', '|', '~'])
            || part.chars().any(char::is_control) || device {
            return Err("remote_path_forbidden: ruta no permitida".into());
        }
        out.push(part);
    }
    if path.starts_with('/') {
        return Err("remote_path_forbidden: la ruta debe ser relativa al proyecto".into());
    }
    if out.components().any(|c| matches!(c, Component::Normal(p) if private_name(&p.to_string_lossy()))) {
        return Err("remote_path_private: ese archivo no se comparte en remoto".into());
    }
    Ok(out)
}

impl Session<'_> {
    /// Rol vigente sobre el proyecto; `write` exige `control`.
    fn authorize(&self, project: &str, write: bool) -> CmdResult<()> {
        match pairing::device_project_role(&self.conn, self.device.id, project)?.as_deref() {
            Some("control") => Ok(()),
            Some(_) if !write => Ok(()),
            _ => Err("remote_project_forbidden: este equipo no tiene ese permiso sobre el proyecto".into()),
        }
    }

    /// Carpeta autorizada, validada de nuevo como proyecto del host.
    fn root(&self, project: &str, write: bool) -> CmdResult<PathBuf> {
        self.authorize(project, write)?;
        crate::workspace::project_path(&self.conn, project).map(PathBuf::from)
    }

    fn session(&self, project: &str, id: i64) -> CmdResult<db::Session> {
        db::session_any(&self.conn, id).map_err(err)?.filter(|s| s.project == project)
            .ok_or_else(|| "remote_target_not_found: sesión inexistente o de otro proyecto".into())
    }

    fn journal(&self, project: &str, action: &str, detail: Value) {
        let payload = json!({ "deviceId": self.device.id, "detail": detail }).to_string();
        let _ = pairing::publish_remote_event(&self.conn, project, action, &payload, now_secs());
    }

    fn handle(&mut self, method: &str, p: &Value) -> CmdResult<Value> {
        match method {
            "ping" => Ok(json!({ "ms": crate::runs::now() })),
            "projects" => self.projects(),
            "sessions" => self.sessions(text(p, "project")?),
            "session.snapshot" => self.snapshot(p),
            "events" => self.events(p),
            "command" => self.command(p),
            "command.status" => self.command_status(text(p, "key")?),
            "lease.acquire" | "lease.release" => self.lease(method == "lease.acquire", p),
            "terminals" => {
                let project = text(p, "project")?;
                self.terminal_access(project)?;
                Ok(json!(self.host.hooks.ptys.as_ref().map(|t| t.list_in_project(project)).transpose()?.unwrap_or_default()))
            }
            "terminal.read" => self.terminal_read(p),
            "files" => self.files(p),
            "file.read" => self.file_read(p),
            "file.write" => self.file_write(p),
            "file.chunk" => self.file_chunk(p),
            "file.commit" => self.file_commit(),
            _ => Err("remote_method_unknown: función no disponible en este host".into()),
        }
    }

    fn projects(&self) -> CmdResult<Value> {
        let mut q = self.conn.prepare("SELECT project, role FROM remote_device_projects WHERE device_id = ?1 ORDER BY project").map_err(err)?;
        let rows = q.query_map([self.device.id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
        let terminals = pairing::terminal_write_enabled(&self.conn)?;
        Ok(rows.into_iter().map(|(project, role)| json!({
            "name": Path::new(&project).file_name().map(|n| n.to_string_lossy().into_owned()),
            "available": crate::workspace::project_path(&self.conn, &project).is_ok(),
            "terminals": terminals, "project": project, "role": role,
        })).collect())
    }

    fn sessions(&self, project: &str) -> CmdResult<Value> {
        self.authorize(project, false)?;
        let mut q = self.conn.prepare(
            "SELECT s.id, s.engine, s.name, s.title, s.branch, s.closed,
                    (SELECT r.outcome FROM task_runs r WHERE r.session_id = s.id AND r.ended_ms IS NULL AND r.outcome NOT IN ('queued','paused') ORDER BY r.id DESC LIMIT 1)
             FROM sessions s WHERE s.project = ?1 ORDER BY s.closed, s.id DESC LIMIT 200").map_err(err)?;
        let rows = q.query_map([project], |r| Ok(json!({
            "id": r.get::<_, i64>(0)?, "engine": r.get::<_, String>(1)?, "name": r.get::<_, String>(2)?,
            "title": r.get::<_, Option<String>>(3)?, "branch": r.get::<_, Option<String>>(4)?,
            "closed": r.get::<_, i64>(5)? != 0, "activity": r.get::<_, Option<String>>(6)?,
        }))).map_err(err)?.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
        Ok(json!(rows))
    }

    /// Conversación y estado actuales. El cursor se toma antes de leer: lo que ocurra mientras
    /// tanto vuelve a llegar como evento, nunca se pierde.
    fn snapshot(&self, p: &Value) -> CmdResult<Value> {
        let project = text(p, "project")?;
        self.authorize(project, false)?;
        let cursor = self.host.hooks.hub.cursor();
        let session = self.session(project, p["sessionId"].as_i64().unwrap_or(0))?;
        let mut q = self.conn.prepare(
            "SELECT id, prompt, result, error, outcome, started_ms, ended_ms FROM task_runs
             WHERE session_id = ?1 AND (?2 IS NULL OR id < ?2) ORDER BY id DESC LIMIT 20").map_err(err)?;
        let mut runs = q.query_map(params![session.id, p["beforeRun"].as_i64()], |r| Ok(json!({
            "id": r.get::<_, i64>(0)?, "prompt": public_text(r.get(1)?), "result": public_text(r.get(2)?),
            "error": public_text(r.get(3)?), "outcome": r.get::<_, String>(4)?,
            "startedMs": r.get::<_, i64>(5)?, "endedMs": r.get::<_, Option<i64>>(6)?,
        }))).map_err(err)?.collect::<rusqlite::Result<Vec<_>>>().map_err(err)?;
        runs.reverse();
        let permissions = self.host.hooks.permissions.as_ref().map(|f| f(&session)).unwrap_or_default();
        let lease = pairing::current_lease(&self.conn, &self.device.host_id, &pairing::resource_key(project, "agent", &session.id.to_string()), now_secs())?;
        Ok(json!({
            "cursor": cursor, "hostId": self.device.host_id, "project": project, "sessionId": session.id,
            "engine": session.engine, "name": session.name, "branch": session.branch, "cwd": session.cwd(),
            "runs": runs, "permissions": permissions, "writer": lease.map(|(device, _)| device),
        }))
    }

    fn events(&mut self, p: &Value) -> CmdResult<Value> {
        let wait = Duration::from_millis(p["waitMs"].as_u64().unwrap_or(0).min(5_000));
        self.host.hooks.hub.wait(&p["cursor"], wait);
        // Pudo revocarse mientras esperaba: lo leído se filtra con los permisos de ahora.
        pairing::verify_device(&self.conn, &self.key, now_secs())?;
        let allowed = pairing::list_device_projects(&self.conn, self.device.id)?;
        Ok(self.host.hooks.hub.read(&p["cursor"], &allowed))
    }

    fn command(&mut self, p: &Value) -> CmdResult<Value> {
        if crate::updates::INSTALLING.load(Ordering::SeqCst) {
            return Err("remote_host_updating: el host está instalando una actualización".into());
        }
        let key = text(p, "key")?;
        if !(8..=64).contains(&key.len()) {
            return Err("remote_params_invalid: key debe tener entre 8 y 64 caracteres".into());
        }
        let now = now_secs();
        let id = pairing::enqueue_remote_command(
            &self.conn, self.device.id, &self.device.host_id, text(p, "project")?, text(p, "targetKind")?, text(p, "targetId")?,
            text(p, "action")?, &p.get("payload").cloned().unwrap_or_else(|| json!({})).to_string(), Some(key), now,
        )?;
        pairing::process_remote_commands(&self.conn, now, &self.host.hooks, Some(id))?;
        // Reenvío tras vencer el plazo del cliente: otra conexión la ejecuta todavía. Se espera su
        // desenlace (acotado) en vez de devolver el estado intermedio; nunca se ejecuta dos veces.
        let deadline = Instant::now() + REPLAY_WAIT;
        loop {
            let status = self.command_status(key)?;
            if status["status"] != "running" || Instant::now() >= deadline { return Ok(status); }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn command_status(&self, key: &str) -> CmdResult<Value> {
        let row: Option<(i64, String, Option<String>)> = self.conn.query_row(
            "SELECT id, status, result_json FROM remote_command_queue WHERE device_id = ?1 AND client_key = ?2",
            params![self.device.id, key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        ).optional().map_err(err)?;
        let Some((id, status, result)) = row else { return Ok(json!({ "status": "unknown" })) };
        let result: Value = result.and_then(|r| serde_json::from_str(&r).ok()).unwrap_or_default();
        Ok(json!({ "commandId": id, "status": status, "result": result }))
    }

    fn lease(&mut self, acquire: bool, p: &Value) -> CmdResult<Value> {
        let (project, kind, target) = (text(p, "project")?, text(p, "targetKind")?, text(p, "targetId")?);
        self.authorize(project, true)?;
        if !matches!(kind, "agent" | "session" | "terminal") {
            return Err("remote_target_invalid: targetKind debe ser agent, terminal o session".into());
        }
        let key = pairing::resource_key(project, kind, target);
        let host = self.device.host_id.clone();
        if !acquire {
            return Ok(json!({ "released": pairing::release_lease(&self.conn, &host, &key, self.device.id)? }));
        }
        let lease = pairing::acquire_lease(&mut self.conn, &host, &key, self.device.id, now_secs())?;
        self.journal(project, "remote.lease.acquired", json!({ "resource": key, "generation": lease.generation }));
        Ok(json!({ "generation": lease.generation, "ttlSeconds": pairing::LEASE_TTL_SECS }))
    }

    fn terminal_access(&self, project: &str) -> CmdResult<()> {
        self.authorize(project, false)?;
        if !pairing::terminal_write_enabled(&self.conn)? {
            return Err("remote_terminal_write_disabled: el host no permite usar terminales en remoto".into());
        }
        Ok(())
    }

    fn terminal_read(&self, p: &Value) -> CmdResult<Value> {
        let project = text(p, "project")?;
        self.terminal_access(project)?;
        let ptys = self.host.hooks.ptys.as_ref().ok_or("remote_terminal_runtime_unavailable: sin terminales")?;
        let id = p["id"].as_u64().and_then(|n| u32::try_from(n).ok()).ok_or("remote_params_invalid: falta id")?;
        let cursor = p["cursor"].as_u64().unwrap_or(0);
        let until = Instant::now() + Duration::from_millis(p["waitMs"].as_u64().unwrap_or(0).min(2_000));
        loop {
            let out = ptys.read_in_project(id, project, cursor)?;
            if !out.data.is_empty() || out.gap || Instant::now() >= until {
                // La espera puede haber cruzado una revocación.
                pairing::verify_device(&self.conn, &self.key, now_secs())?;
                self.terminal_access(project)?;
                return Ok(json!(out));
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    }

    // ------------------------------------------------------------ archivos

    fn files(&self, p: &Value) -> CmdResult<Value> {
        let root = self.root(text(p, "project")?, false)?;
        let rel = relative(p["path"].as_str().unwrap_or(""))?;
        let dir = if rel.as_os_str().is_empty() { root } else { paths::inside_strict(&root, &rel)? };
        let mut entries = Vec::new();
        for entry in std::fs::read_dir(dir).map_err(err)?.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(meta) = entry.metadata() else { continue };
            if private_name(&name) || meta.file_type().is_symlink() { continue; }
            entries.push(json!({ "name": name, "dir": meta.is_dir(), "size": meta.len() }));
            if entries.len() >= 5_000 { break; }
        }
        entries.sort_by(|a, b| (b["dir"].as_bool(), a["name"].as_str()).cmp(&(a["dir"].as_bool(), b["name"].as_str())));
        Ok(json!(entries))
    }

    /// Lee un trozo. Con `offset` 0 incluye la huella del archivo completo para que el cliente la compruebe.
    fn file_read(&self, p: &Value) -> CmdResult<Value> {
        use std::io::{Seek, SeekFrom};
        let (project, path) = (text(p, "project")?, text(p, "path")?);
        let file = paths::inside_strict(&self.root(project, false)?, &relative(path)?)?;
        // Se comprueba antes de abrir: una tubería bloquearía la apertura.
        let meta = std::fs::symlink_metadata(&file).map_err(err)?;
        if !meta.is_file() { return Err("remote_file_invalid: solo se transfieren archivos normales".into()); }
        if meta.len() > MAX_FILE { return Err(format!("remote_file_too_large: máximo {} MB", MAX_FILE >> 20)); }
        let mut input = std::fs::File::open(&file).map_err(err)?;
        let offset = p["offset"].as_u64().unwrap_or(0);
        let mut sha256 = Value::Null;
        if offset == 0 {
            let mut all = Vec::new();
            (&mut input).take(MAX_FILE + 1).read_to_end(&mut all).map_err(err)?;
            sha256 = json!(sha256_hex(&all));
            self.journal(project, "remote.file.read", json!({ "path": path, "bytes": all.len() }));
        }
        input.seek(SeekFrom::Start(offset)).map_err(err)?;
        let mut data = Vec::new();
        input.take(CHUNK as u64).read_to_end(&mut data).map_err(err)?;
        Ok(json!({ "size": meta.len(), "sha256": sha256, "offset": offset, "data": base64::engine::general_purpose::STANDARD.encode(data) }))
    }

    /// Empieza una subida. `expectedSha256` es la versión que el cliente cree que hay (nula si el archivo es nuevo).
    fn file_write(&mut self, p: &Value) -> CmdResult<Value> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Begin { project: String, path: String, size: u64, sha256: String, expected_sha256: Option<String> }
        let b: Begin = serde_json::from_value(p.clone()).map_err(|_| "remote_params_invalid: faltan project, path, size o sha256")?;
        self.cancel_upload();
        if b.size > MAX_FILE { return Err(format!("remote_file_too_large: máximo {} MB", MAX_FILE >> 20)); }
        let target = self.upload_target(&b.project, &b.path)?;
        let size = b.size as usize;
        if self.host.uploads.fetch_add(size, Ordering::SeqCst) + size > UPLOAD_BUDGET {
            self.host.uploads.fetch_sub(size, Ordering::SeqCst);
            return Err("remote_overloaded: hay otras subidas en curso".into());
        }
        self.upload = Some(Upload { target, project: b.project, path: b.path, expected: b.expected_sha256, sha256: b.sha256, size, data: Vec::new() });
        Ok(json!({ "chunk": CHUNK }))
    }

    /// Destino confinado: la carpeta ya existe dentro del proyecto y sin enlaces.
    fn upload_target(&self, project: &str, path: &str) -> CmdResult<PathBuf> {
        let root = self.root(project, true)?;
        let rel = relative(path)?;
        let name = rel.file_name().ok_or("remote_path_forbidden: falta el nombre del archivo")?;
        let parent = rel.parent().filter(|p| !p.as_os_str().is_empty());
        let dir = match parent { Some(p) => paths::inside_strict(&root, p)?, None => paths::canonical(&root).map_err(err)? };
        // Cambiar lo que ejecutan Git, los agentes o la compilación equivale a ejecutar órdenes.
        if crate::autoapprove::guards_execution(&root, &paths::to_string(&rel), true) && !pairing::terminal_write_enabled(&self.conn)? {
            return Err("remote_path_protected: ese archivo controla la ejecución; el host debe permitir terminales remotos".into());
        }
        Ok(dir.join(name))
    }

    fn cancel_upload(&mut self) {
        if let Some(upload) = self.upload.take() {
            self.host.uploads.fetch_sub(upload.size, Ordering::SeqCst);
        }
    }

    fn file_chunk(&mut self, p: &Value) -> CmdResult<Value> {
        let upload = self.upload.as_mut().ok_or("remote_upload_missing: empieza la subida de nuevo")?;
        let data = base64::engine::general_purpose::STANDARD.decode(text(p, "data")?).map_err(|_| "remote_params_invalid: data")?;
        if p["offset"].as_u64() != Some(upload.data.len() as u64) || upload.data.len() + data.len() > upload.size {
            self.cancel_upload();
            return Err("remote_upload_invalid: trozo fuera de orden o mayor de lo anunciado".into());
        }
        upload.data.extend_from_slice(&data);
        Ok(json!({ "received": upload.data.len() }))
    }

    fn file_commit(&mut self) -> CmdResult<Value> {
        let upload = self.upload.take().ok_or("remote_upload_missing: empieza la subida de nuevo")?;
        self.host.uploads.fetch_sub(upload.size, Ordering::SeqCst);
        if upload.data.len() != upload.size || sha256_hex(&upload.data) != upload.sha256 {
            return Err("remote_upload_corrupt: el contenido no coincide con su huella".into());
        }
        // Permisos y ruta pueden haber cambiado desde que empezó.
        if self.upload_target(&upload.project, &upload.path)? != upload.target {
            return Err("remote_path_forbidden: el destino cambió durante la subida".into());
        }
        let _save = crate::files::SAVE_GATE.lock().map_err(err)?;
        save(&upload.target, &upload.data, upload.expected.as_deref())?;
        self.journal(&upload.project, "remote.file.written", json!({ "path": upload.path, "bytes": upload.size, "sha256": upload.sha256 }));
        Ok(json!({ "sha256": upload.sha256, "size": upload.size }))
    }
}

/// Sustitución atómica condicionada a la versión anterior.
fn save(target: &Path, data: &[u8], expected: Option<&str>) -> CmdResult<()> {
    let current = match std::fs::symlink_metadata(target) {
        Ok(meta) if !meta.is_file() => return Err("remote_file_invalid: el destino no es un archivo normal".into()),
        Ok(meta) if meta.len() > MAX_FILE => return Err("remote_file_too_large: el archivo actual supera el límite".into()),
        Ok(meta) => Some((sha256_hex(&std::fs::read(target).map_err(err)?), meta.permissions())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(err(e)),
    };
    if current.as_ref().map(|(sha, _)| sha.as_str()) != expected {
        return Err("remote_file_conflict: el archivo cambió en el host; vuelve a leerlo antes de guardar".into());
    }
    let tmp = target.with_file_name(format!(".filigranas-{}.tmp", uuid::Uuid::new_v4()));
    let written = (|| -> std::io::Result<()> {
        let mut output = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        output.write_all(data)?;
        output.sync_all()?;
        if let Some((_, permissions)) = current { output.set_permissions(permissions)?; }
        drop(output);
        std::fs::rename(&tmp, target)
    })();
    if written.is_err() { let _ = std::fs::remove_file(&tmp); }
    written.map_err(err)
}

// ---------------------------------------------------------------- integración con la aplicación

/// Reenvía a los equipos conectados lo mismo que recibe la ventana local.
pub fn relay(app: &tauri::AppHandle, hub: Arc<Hub>) {
    use tauri::{Listener, Manager};
    let (tx, rx) = std::sync::mpsc::sync_channel::<(&'static str, String)>(4096);
    for name in ["session", "coordinator", "sessions-changed"] {
        let (tx, hub) = (tx.clone(), hub.clone());
        app.listen_any(name, move |event| {
            // Nunca frena al agente: si la cola se llena, los clientes piden otra instantánea.
            if tx.try_send((name, event.payload().to_string())).is_err() { hub.reset(); }
        });
    }
    let app = app.clone();
    std::thread::spawn(move || {
        for (name, raw) in rx {
            let Ok(payload) = serde_json::from_str::<Value>(&raw) else { continue };
            let Some(state) = app.try_state::<crate::AppState>() else { continue };
            let owner = state.db_read.read_cmd(|conn| event_owner(conn, name, &payload));
            if let Ok(Some((project, session))) = owner {
                hub.publish(&project, name, json!({ "sessionId": session, "event": payload }));
            }
        }
    });
}

/// Proyecto y sesión a los que pertenece un evento; sin dueño no se reenvía a nadie.
fn event_owner(conn: &Connection, name: &str, payload: &Value) -> CmdResult<Option<(String, Option<i64>)>> {
    let by = |sql: &str, value: &dyn rusqlite::ToSql| conn
        .query_row(sql, [value], |r| Ok((r.get::<_, String>(0)?, Some(r.get::<_, i64>(1)?)))).optional().map_err(err);
    match name {
        "session" => by("SELECT project, id FROM sessions WHERE id = ?1", &payload["id"].as_i64()),
        "coordinator" => {
            let thread = payload["params"]["threadId"].as_str().unwrap_or("");
            if thread.is_empty() { return Ok(None); }
            match by("SELECT project, id FROM sessions WHERE provider_session = ?1 ORDER BY id DESC LIMIT 1", &thread)? {
                Some(owner) => Ok(Some(owner)),
                None => Ok(db::project_for_thread(conn, thread).map_err(err)?.map(|p| (p, None))),
            }
        }
        _ => Ok(payload["project"].as_str().map(|p| (p.into(), None))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hub_delivers_once_per_cursor_filters_projects_and_requests_resync() {
        let hub = Hub::default();
        let start = hub.cursor();
        hub.publish("/a", "x", json!(1));
        hub.publish("/b", "x", json!(2));
        let got = hub.read(&start, &["/a".into()]);
        assert_eq!(got["events"].as_array().unwrap().len(), 1);
        assert_eq!(got["seq"], 2, "el cursor también avanza sobre lo que no puede ver");
        assert_eq!(hub.read(&got, &["/a".into()])["events"], json!([]));
        assert_eq!(hub.read(&json!({ "epoch": "otra", "seq": 1 }), &[])["resync"], true);
        assert_eq!(hub.read(&json!({ "epoch": got["epoch"], "seq": 99 }), &[])["resync"], true);
        for i in 0..HUB_EVENTS { hub.publish("/a", "x", json!(i)); }
        assert_eq!(hub.read(&start, &[])["resync"], true, "un hueco nunca se concatena a ciegas");
        hub.publish("/a", "x", json!("ghp_abcdefghijklmnopqrstuvwxyz0123"));
        let cursor = hub.cursor();
        let last = hub.read(&json!({ "epoch": cursor["epoch"], "seq": cursor["seq"].as_u64().unwrap() - 1 }), &["/a".into()]);
        assert_eq!(last["events"][0]["omitted"], true);
        let before = hub.cursor();
        hub.reset();
        assert_eq!(hub.read(&before, &[])["resync"], true);
    }

    #[test]
    fn discovery_answers_only_those_who_know_the_fingerprint() {
        let nonce = [7u8; 16];
        let ask = |fp: &str| [&ASK[..], &nonce, &discovery_tag(ASK, fp, &nonce, 0)].concat();
        assert!(discovery_reply(&ask("huella"), "huella", 5).is_some());
        assert!(discovery_reply(&ask("otra"), "huella", 5).is_none());
        assert!(discovery_reply(b"FLGD1", "huella", 5).is_none());
        assert!(discovery_reply(&[], "huella", 5).is_none());
    }

    #[test]
    fn binds_only_to_private_addresses() {
        assert_eq!(bind_address("lan").unwrap().port(), LAN_PORT);
        assert_eq!(bind_address("lan:5000").unwrap().port(), 5000);
        assert!(bind_address("127.0.0.1:0").is_ok() && bind_address("192.168.1.9:1").is_ok());
        for bad in ["0.0.0.0:1", "8.8.8.8:1", "lanx", "lan:x", "host:1", ""] {
            assert!(bind_address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn relative_paths_stay_portable_and_private_files_stay_home() {
        assert_eq!(relative("src/app.ts").unwrap(), Path::new("src").join("app.ts"));
        assert!(relative("").unwrap().as_os_str().is_empty());
        for bad in ["../x", "a/../../x", "/etc/passwd", "C:/x", "a\\b", "x.txt:oculto", "a/.git/config", ".GIT/hooks/x", "GIT~1/config",
            ".git./config", "a /b", "nul", "con.txt", "COM1", ".env", "cfg/.env.local", "k/id_rsa", "x.PEM", "a\0b"] {
            assert!(relative(bad).is_err(), "{bad}");
        }
    }
}

#[cfg(test)]
#[path = "../tests/remote_ci_delivery_auto/remote_host_inflight.rs"]
mod inflight_tests;
