//! Remote de extremo a extremo: host en otro proceso, con su propio perfil y clave, y este
//! proceso como cliente. Todo por loopback; no certifica Mac–Windows (RM-06).
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::db;
use crate::remote_client::{pair, HostRecord, InviteLink, Link, LinkState, Sink};
use crate::remote_host::{self, Host, MAX_FILE};
use crate::remote_pairing::{self as pairing, now_secs, RemoteRuntimeHooks};
use crate::remote_tls::{read_frame, write_frame, ClientStream, Identity, MAX_FRAME, PROTOCOL};

const DIR: &str = "FILIGRANAS_REMOTE_TEST_HOST";

/// Proceso anfitrión. Solo lo lanza `HostProcess`; obedece órdenes por la entrada estándar.
#[test]
#[ignore = "proceso anfitrión de las pruebas de Remote"]
fn host_process() {
    let Some(dir) = std::env::var_os(DIR).map(PathBuf::from) else { return };
    let (root, db_path, key) = (dir.join("proyectos"), dir.join("filigranas.db"), dir.join("clave"));
    let project = root.join("demo");
    if !key.exists() {
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::create_dir_all(root.join("secreto")).unwrap();
        std::fs::write(project.join("src/hola.txt"), "hola").unwrap();
        std::fs::write(project.join(".env"), "TOKEN=1").unwrap();
        std::fs::write(&key, Identity::generate().unwrap()).unwrap();
    }
    let mut conn = db::open(&db_path).unwrap();
    db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
    let project = crate::workspace::project_path(&conn, &crate::paths::to_string(&project)).unwrap();
    let other = crate::workspace::project_path(&conn, &crate::paths::to_string(&root.join("secreto"))).unwrap();
    if db::sessions(&conn, &project).unwrap().is_empty() {
        db::create_session(&conn, &project, "claude", "ps-1", &["alfa"]).unwrap();
        db::create_session(&conn, &other, "claude", "ps-2", &["beta"]).unwrap();
    }
    let ptys = crate::pty::Ptys::default();
    let shells = ptys.clone();
    let hooks = RemoteRuntimeHooks {
        ptys: Some(ptys),
        open_terminal: Some(Arc::new(move |project, cols, rows| {
            let scope = crate::pty::PtyScope { id: 0, host_id: None, project_id: None, cwd: project.into(), session_id: None, runtime: "host" };
            shells.spawn(portable_pty::CommandBuilder::new_default_prog(), project.into(), scope, cols, rows, None)
        })),
        ..Default::default()
    };
    let hub = hooks.hub.clone();
    let identity = Identity::from_pkcs8(&std::fs::read(&key).unwrap()).unwrap();
    let fingerprint = identity.fingerprint.clone();
    let host_id = db::host_id(&conn).unwrap();
    let port = std::env::var("PORT").unwrap_or_else(|_| "0".into());
    let discovery = std::env::var("DISCOVERY").ok().and_then(|p| p.parse().ok()).unwrap_or(0);
    let server = remote_host::start(Host::new(db_path, identity, hooks), &std::env::var("FILIGRANAS_LAN_BIND").unwrap_or_else(|_| format!("127.0.0.1:{port}")), discovery).unwrap();
    let say = |value: Value| { println!("\nHOST {value}"); std::io::stdout().flush().unwrap(); };
    say(json!({ "addr": server.addr, "pid": std::process::id(), "project": project, "other": other }));
    for line in std::io::stdin().lock().lines() {
        let line: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let device = line["device"].as_i64().unwrap_or(0);
        let project = line["project"].as_str().unwrap_or(&project);
        say(match line["do"].as_str().unwrap() {
            "invite" => {
                let invite = pairing::create_invite(&conn, &host_id, &fingerprint, now_secs()).unwrap();
                json!(InviteLink { fingerprint: fingerprint.clone(), code: invite.code, addrs: server.reachable() }.encode().unwrap())
            }
            "grant" => { pairing::grant_device_project(&conn, device, project, line["role"].as_str().unwrap(), now_secs()).unwrap(); json!(true) }
            "ungrant" => { pairing::revoke_device_project(&conn, device, project).unwrap(); json!(true) }
            "terminals" => { db::set_setting(&conn, "remote_terminal_write_enabled", "true").unwrap(); json!(true) }
            "revoke" => { pairing::revoke_device(&mut conn, device, now_secs()).unwrap(); server.host.disconnect(Some(device)); json!(true) }
            "cut" => { server.host.disconnect(None); json!(true) }
            "publish" => { hub.publish(project, "demo", line["payload"].clone()); json!(true) }
            "devices" => json!(pairing::list_devices(&conn).unwrap()),
            "turns" => json!(conn.query_row("SELECT count(*) FROM task_runs WHERE prompt=?1", [line["prompt"].as_str().unwrap()], |r| r.get::<_, i64>(0)).unwrap()),
            other => panic!("{other}"),
        });
    }
}

struct HostProcess {
    child: Child,
    stdin: ChildStdin,
    lines: std::sync::mpsc::Receiver<Value>,
    addr: SocketAddr,
    project: String,
    other: String,
    pid: u64,
}

impl HostProcess {
    fn start(dir: &Path, port: u16, discovery: u16) -> Self {
        let mut child = crate::cli::command(std::env::current_exe().unwrap())
            .args(["remote_tests::host_process", "--exact", "--ignored", "--nocapture", "--test-threads=1"])
            .env(DIR, dir).env("PORT", port.to_string()).env("DISCOVERY", discovery.to_string())
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let (tx, lines) = std::sync::mpsc::channel();
        let out = BufReader::new(child.stdout.take().unwrap());
        std::thread::spawn(move || for line in out.lines().map_while(Result::ok) {
            if let Some(value) = line.strip_prefix("HOST ") { let _ = tx.send(serde_json::from_str(value).unwrap()); }
        });
        let ready: Value = lines.recv_timeout(Duration::from_secs(30)).expect("el host no arrancó");
        Self {
            stdin: child.stdin.take().unwrap(), child, lines,
            addr: ready["addr"].as_str().unwrap().parse().unwrap(),
            project: ready["project"].as_str().unwrap().into(), other: ready["other"].as_str().unwrap().into(),
            pid: ready["pid"].as_u64().unwrap(),
        }
    }

    fn ask(&mut self, order: Value) -> Value {
        writeln!(self.stdin, "{order}").unwrap();
        self.lines.recv_timeout(Duration::from_secs(10)).expect("el host no contesta")
    }

    fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for HostProcess {
    fn drop(&mut self) { self.kill(); }
}

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-remote-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Fixture {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

fn identity() -> Identity { Identity::from_pkcs8(&Identity::generate().unwrap()).unwrap() }

type Seen = Arc<Mutex<Vec<(String, Value)>>>;

fn link(identity: &Identity, host: &HostRecord, discovery: Option<u16>) -> (Arc<Link>, Seen) {
    let seen = Seen::default();
    let log = seen.clone();
    let sink: Sink = Arc::new(move |kind, value| log.lock().unwrap().push((kind.into(), value)));
    let target = SocketAddr::from(([127, 0, 0, 1], discovery.unwrap_or(9)));
    (Link::open(identity.clone(), host.clone(), Some(target), sink).unwrap(), seen)
}

fn until(what: &str, limit: Duration, mut done: impl FnMut() -> bool) -> Duration {
    let start = Instant::now();
    while !done() {
        assert!(start.elapsed() < limit, "no ocurrió a tiempo: {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
    start.elapsed()
}

fn device(host: &mut HostProcess) -> i64 { host.ask(json!({ "do": "devices" }))[0]["id"].as_i64().unwrap() }

fn p95(samples: &mut [Duration]) -> (Duration, Duration) {
    samples.sort_unstable();
    (samples[samples.len() / 2], samples[samples.len() * 95 / 100])
}

/// Anfitrión del ensayo entre dos equipos (`ensayo.mjs remote-host`). `FILIGRANAS_LAN_BIND`: `lan` o una dirección.
#[test]
#[ignore = "ensayo manual entre dos equipos"]
fn lan_host() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    println!("\nPega esta invitación en el otro equipo (un uso, 5 minutos; no la guardes ni la publiques):\n{}\n", host.ask(json!({ "do": "invite" })).as_str().unwrap());
    let wait = Duration::from_secs(300);
    until("emparejamiento", wait, || !host.ask(json!({ "do": "devices" })).as_array().unwrap().is_empty());
    let id = device(&mut host);
    // El cliente comprueba cada permiso en orden: ninguno, lectura y control.
    std::thread::sleep(Duration::from_secs(5));
    host.ask(json!({ "do": "grant", "device": id, "role": "read" }));
    std::thread::sleep(Duration::from_secs(5));
    host.ask(json!({ "do": "grant", "device": id, "role": "control" }));
    for n in 0..5 {
        until("petición de corte", wait, || host.ask(json!({ "do": "turns", "prompt": format!("corte-{n}") })) == 1);
        // Deja salir el acuse antes de cortar.
        std::thread::sleep(Duration::from_millis(300));
        host.ask(json!({ "do": "cut" }));
    }
    until("petición de revocación", wait, || host.ask(json!({ "do": "turns", "prompt": "revocar" })) == 1);
    std::thread::sleep(Duration::from_millis(300));
    host.ask(json!({ "do": "revoke", "device": id }));
    std::thread::sleep(Duration::from_secs(3));
    println!("LAN_HOST ok os={}", std::env::consts::OS);
}

/// Cliente del ensayo entre dos equipos (`ensayo.mjs remote-cliente`). La evidencia no lleva direcciones ni claves.
#[test]
#[ignore = "ensayo manual entre dos equipos"]
fn lan_client() {
    println!("\nPega la invitación y pulsa Intro:");
    let mut invite = String::new();
    std::io::stdin().read_line(&mut invite).unwrap();
    let (invite, me, limit) = (invite.trim(), identity(), Duration::from_secs(30));
    let loopback = InviteLink::decode(invite).unwrap().addrs.iter().all(|a| a.ip().is_loopback());
    let record = pair(&me, invite, "Ensayo LAN").unwrap();
    assert!(pair(&identity(), invite, "Otro").unwrap_err().starts_with("remote_invite_used"));
    let (remote, _) = link(&me, &record, None);
    until("conexión", limit, || remote.state() == LinkState::Connected);
    assert_eq!(remote.call("projects", json!({})).unwrap(), json!([]), "sin permiso no hay proyectos");

    let mut projects = json!([]);
    until("permiso de lectura", limit, || { projects = remote.call("projects", json!({})).unwrap(); projects != json!([]) });
    let project = ["path", "project"].iter().find_map(|k| projects[0][k].as_str()).or(projects[0].as_str()).expect("proyecto").to_owned();
    assert!(remote.upload(&project, "src/lan.txt", b"no", None).unwrap_err().starts_with("remote_project_forbidden"));
    until("permiso de control", limit, || remote.upload(&project, "src/lan.txt", b"uno", None).is_ok());
    assert_eq!(remote.download(&project, "src/lan.txt").unwrap().0, b"uno");
    assert!(remote.upload(&project, "src/lan.txt", b"dos", Some(&"0".repeat(64))).is_err(), "versión antigua");
    assert!(remote.download(&project, "../secreto").is_err() && remote.download(&project, ".env").is_err());

    let session = remote.call("sessions", json!({ "project": project })).unwrap()[0]["id"].to_string();
    let send = |key: &str, text: &str| remote.call("command", json!({ "key": key, "project": project, "targetKind": "agent", "targetId": session, "action": "send", "payload": { "text": text } }));
    let run = uuid::Uuid::new_v4();
    let mut samples: Vec<Duration> = (0..100).map(|i| {
        let start = Instant::now();
        assert_eq!(send(&format!("{run}-{i}"), "medida").unwrap()["status"], "completed");
        start.elapsed()
    }).collect();
    let (p50, p95) = p95(&mut samples);
    let mut recovery = Vec::new();
    for n in 0..5 {
        send(&format!("{run}-corte-{n}"), &format!("corte-{n}")).unwrap();
        until("corte", limit, || remote.state() != LinkState::Connected);
        recovery.push(until("recuperación", limit, || remote.state() == LinkState::Connected).as_millis() as u64);
        assert_eq!(send(&format!("{run}-corte-{n}"), &format!("corte-{n}")).unwrap()["status"], "completed", "el reenvío no repite");
    }
    send(&format!("{run}-revocar"), "revocar").unwrap();
    until("revocación", limit, || remote.state() == LinkState::Revoked);
    assert!(remote.call("projects", json!({})).unwrap_err().starts_with("remote_device_revoked"));

    let ms = |d: Duration| (d.as_secs_f64() * 1e4).round() / 10.0;
    let evidence = json!({ "red": if loopback { "loopback (no certifica LAN)" } else { "lan" }, "cliente": std::env::consts::OS, "acciones": 100,
        "p50_ms": ms(p50), "p95_ms": ms(p95), "recuperacion_ms": recovery, "invitacion_un_uso": true, "permisos_por_rol": true, "archivos_confinados": true, "revocado": true });
    let file = std::env::temp_dir().join(format!("filigranas-lan-{}.json", now_secs()));
    std::fs::write(&file, serde_json::to_vec_pretty(&evidence).unwrap()).unwrap();
    println!("LAN_CLIENT {evidence}\nEvidencia: {}", file.display());
    assert!(p95 <= Duration::from_millis(250) && recovery.iter().all(|r| *r <= 5000), "fuera de objetivo");
}

#[test]
fn two_processes_pair_work_recover_and_revoke() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    assert_ne!(host.pid, u64::from(std::process::id()));
    let me = identity();

    // Emparejar: una invitación, un uso; el equipo entra sin ningún proyecto.
    let invite = host.ask(json!({ "do": "invite" }));
    let record = pair(&me, invite.as_str().unwrap(), "Portátil").unwrap();
    assert!(pair(&identity(), invite.as_str().unwrap(), "Otro").unwrap_err().starts_with("remote_invite_used"));
    // Un host suplantado (otra clave en esa dirección) no supera TLS y no recibe la invitación.
    let mut fake = InviteLink::decode(host.ask(json!({ "do": "invite" })).as_str().unwrap()).unwrap();
    fake.fingerprint = "0".repeat(64);
    assert!(pair(&me, &fake.encode().unwrap(), "x").is_err());

    let (remote, seen) = link(&me, &record, None);
    until("conexión", Duration::from_secs(5), || remote.state() == LinkState::Connected);
    assert_eq!(remote.call("projects", json!({})).unwrap(), json!([]));
    let project = host.project.clone();
    assert!(remote.call("sessions", json!({ "project": project })).unwrap_err().starts_with("remote_project_forbidden"));
    let id = device(&mut host);

    // Solo lectura: ve la sesión y los archivos, no actúa.
    host.ask(json!({ "do": "grant", "device": id, "role": "read" }));
    let sessions = remote.call("sessions", json!({ "project": project })).unwrap();
    assert_eq!(sessions.as_array().unwrap().len(), 1);
    let session = sessions[0]["id"].to_string();
    let turn = |key: &str, text: &str| json!({ "key": key, "project": project, "targetKind": "agent", "targetId": session, "action": "send", "payload": { "text": text } });
    assert!(remote.call("command", turn("clave-lectura", "no")).unwrap_err().starts_with("remote_project_forbidden"));
    assert!(remote.upload(&project, "src/x.txt", b"x", None).unwrap_err().starts_with("remote_project_forbidden"));
    assert!(remote.call("sessions", json!({ "project": host.other })).is_err());

    // Control: misma sesión del host, turno encolado una vez aunque se pierda el acuse.
    host.ask(json!({ "do": "grant", "device": id, "role": "control" }));
    {
        let tcp = TcpStream::connect(host.addr).unwrap();
        let config = me.client_config(&record.fingerprint).unwrap();
        let mut wire = ClientStream::new(rustls::ClientConnection::new(config, "filigranas.remote".try_into().unwrap()).unwrap(), tcp);
        write_frame(&mut wire, &json!({ "protocol": PROTOCOL })).unwrap();
        read_frame(&mut wire, MAX_FRAME).unwrap();
        write_frame(&mut wire, &json!({ "method": "command", "params": turn("clave-perdida", "una vez") })).unwrap();
        // Se corta la red sin leer la respuesta.
    }
    until("efecto del envío sin acuse", Duration::from_secs(5), || host.ask(json!({ "do": "turns", "prompt": "una vez" })) == 1);
    for _ in 0..3 {
        assert_eq!(remote.call("command", turn("clave-perdida", "una vez")).unwrap()["status"], "completed");
    }
    assert_eq!(host.ask(json!({ "do": "turns", "prompt": "una vez" })), 1);
    assert!(remote.call("command", turn("clave-perdida", "otra cosa")).unwrap_err().starts_with("remote_key_reused"));
    let snapshot = remote.call("session.snapshot", json!({ "project": project, "sessionId": sessions[0]["id"] })).unwrap();
    assert_eq!(snapshot["runs"][0]["prompt"], "una vez");

    // Acción en LAN: p95 ≤ 250 ms (aquí, loopback).
    let mut samples: Vec<Duration> = (0..200).map(|i| {
        let start = Instant::now();
        assert_eq!(remote.call("command", turn(&format!("latencia-{i}"), "medida")).unwrap()["status"], "completed");
        start.elapsed()
    }).collect();
    let (p50, p95) = p95(&mut samples);
    println!("REMOTE_LATENCY actions=200 p50_ms={:.1} p95_ms={:.1}", p50.as_secs_f64() * 1e3, p95.as_secs_f64() * 1e3);
    assert!(p95 <= Duration::from_millis(250), "{p95:?}");

    // Corte de red: reconecta, sin repetir ni perder eventos.
    seen.lock().unwrap().clear();
    host.ask(json!({ "do": "cut" }));
    for n in 0..20 { host.ask(json!({ "do": "publish", "payload": n })); }
    host.ask(json!({ "do": "publish", "project": host.other, "payload": "ajeno" }));
    let events = || seen.lock().unwrap().iter().filter(|(k, _)| k == "events")
        .flat_map(|(_, v)| v["events"].as_array().unwrap().clone()).filter(|e| e["kind"] == "demo").map(|e| e["payload"].clone()).collect::<Vec<_>>();
    let cut = until("eventos tras el corte", Duration::from_secs(5), || events().len() >= 20);
    assert_eq!(events(), (0..20).map(|n| json!(n)).collect::<Vec<_>>());

    // Caída del host: mismo perfil y clave, los datos confirmados siguen y el cliente vuelve solo.
    let port = host.addr.port();
    host.kill();
    until("detectar la caída", Duration::from_secs(5), || remote.state() != LinkState::Connected);
    let mut host = HostProcess::start(&fixture.0, port, 0);
    let back = until("recuperación", Duration::from_secs(5), || remote.state() == LinkState::Connected);
    println!("REMOTE_RECOVERY cut_ms={} restart_ms={}", cut.as_millis(), back.as_millis());
    until("aviso de instantánea", Duration::from_secs(5), || seen.lock().unwrap().iter().any(|(k, v)| k == "events" && v["resync"] == true));
    assert_eq!(remote.call("command.status", json!({ "key": "clave-perdida" })).unwrap()["status"], "completed");
    assert_eq!(host.ask(json!({ "do": "turns", "prompt": "una vez" })), 1);

    // Revocar corta la conexión abierta y no deja volver.
    let start = Instant::now();
    host.ask(json!({ "do": "revoke", "device": id }));
    until("revocación", Duration::from_secs(3), || remote.state() == LinkState::Revoked);
    println!("REMOTE_REVOKE ms={}", start.elapsed().as_millis());
    assert!(remote.call("projects", json!({})).unwrap_err().starts_with("remote_device_revoked"));
}

#[test]
fn files_are_confined_versioned_and_verified() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    let me = identity();
    let record = pair(&me, host.ask(json!({ "do": "invite" })).as_str().unwrap(), "Mac").unwrap();
    let id = device(&mut host);
    host.ask(json!({ "do": "grant", "device": id, "role": "control" }));
    let (remote, _) = link(&me, &record, None);
    let project = host.project.clone();

    let (data, sha) = remote.download(&project, "src/hola.txt").unwrap();
    assert_eq!(data, b"hola");
    let names = remote.call("files", json!({ "project": project })).unwrap().to_string();
    assert!(names.contains("src") && !names.contains(".env"), "{names}");
    for path in [".env", "../secreto/x", "src/../../secreto/x", ".git/config", "C:/Windows/win.ini", "/etc/passwd"] {
        assert!(remote.download(&project, path).is_err(), "{path}");
        assert!(remote.upload(&project, path, b"x", None).is_err(), "{path}");
    }
    // Varios trozos, binario; y conflicto si la versión ya no es la que el cliente conoce.
    let big: Vec<u8> = (0..3_000_000u32).map(|n| (n % 251) as u8).collect();
    let next = remote.upload(&project, "src/hola.txt", &big, Some(&sha)).unwrap();
    assert_eq!(remote.download(&project, "src/hola.txt").unwrap(), (big, next));
    assert!(remote.upload(&project, "src/hola.txt", b"tarde", Some(&sha)).unwrap_err().starts_with("remote_file_conflict"));
    assert!(remote.upload(&project, "src/hola.txt", b"nuevo", None).unwrap_err().starts_with("remote_file_conflict"));
    remote.upload(&project, "src/vacio.txt", b"", None).unwrap();
    assert_eq!(remote.download(&project, "src/vacio.txt").unwrap().0, b"");
    // Lo que controla la ejecución necesita el mismo opt-in que un terminal.
    assert!(remote.upload(&project, "package.json", b"{}", None).unwrap_err().starts_with("remote_path_protected"));
    let begin = |size: u64| json!({ "project": project, "path": "src/y", "size": size, "sha256": "0".repeat(64) });
    assert!(remote.call("file.write", begin(MAX_FILE + 1)).unwrap_err().starts_with("remote_file_too_large"));
    remote.call("file.write", begin(1)).unwrap();
    remote.call("file.chunk", json!({ "offset": 0, "data": "eA==" })).unwrap();
    assert!(remote.call("file.commit", json!({})).unwrap_err().starts_with("remote_upload_corrupt"));
    let left: Vec<_> = std::fs::read_dir(Path::new(&project).join("src")).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left.len(), 2, "sin restos temporales: {left:?}");
}

#[test]
fn terminals_need_host_consent_and_a_single_writer_and_outlive_the_client() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    let (a, b) = (identity(), identity());
    let pair_one = |host: &mut HostProcess, me: &Identity, name: &str| {
        let record = pair(me, host.ask(json!({ "do": "invite" })).as_str().unwrap(), name).unwrap();
        let devices = host.ask(json!({ "do": "devices" }));
        let id = devices.as_array().unwrap().iter().find(|d| d["deviceName"] == name).unwrap()["id"].clone();
        host.ask(json!({ "do": "grant", "device": id, "role": "control" }));
        record
    };
    let record = pair_one(&mut host, &a, "Mac");
    pair_one(&mut host, &b, "ThinkPad");
    let (mac, _) = link(&a, &record, None);
    let (pc, _) = link(&b, &record, None);
    let project = host.project.clone();
    let order = |target: &Value, action: &str, payload: Value| json!({ "project": project, "targetKind": "terminal",
        "targetId": target.as_u64().map_or("new".into(), |n| n.to_string()), "action": action, "payload": payload });
    let open = order(&Value::Null, "open", json!({ "cols": 100, "rows": 30 }));
    let error = |reply: Value| reply["result"]["error"].as_str().unwrap_or("").to_string();

    assert!(error(mac.call("command", open.clone()).unwrap()).starts_with("remote_terminal_write_disabled"));
    host.ask(json!({ "do": "terminals" }));
    let id = mac.call("command", open).unwrap()["result"]["terminalId"].clone();
    assert!(id.is_u64());
    let lease = |id: &Value| json!({ "project": project, "targetKind": "terminal", "targetId": id.to_string() });
    let echo = |text: &str| order(&id, "write", json!({ "data": format!("echo {text}\r") }));
    assert!(error(mac.call("command", echo("sin-control")).unwrap()).starts_with("remote_lease_required"));
    mac.call("lease.acquire", lease(&id)).unwrap();
    assert!(pc.call("lease.acquire", lease(&id)).unwrap_err().starts_with("remote_lease_busy"));
    assert!(pc.call("command", echo("intruso")).unwrap_err().starts_with("remote_lease_busy"));
    let read = |from: &Link, text: &str| {
        let (mut all, mut cursor) = (String::new(), json!(0));
        let start = Instant::now();
        while !all.contains(text) {
            assert!(start.elapsed() < Duration::from_secs(60), "no apareció {text}: {all:?}");
            let out = from.call("terminal.read", json!({ "project": project, "id": id, "cursor": cursor, "waitMs": 500 })).unwrap();
            all.push_str(out["data"].as_str().unwrap());
            cursor = out["cursor"].clone();
        }
    };
    // Un Ctrl+C durante el arranque puede terminar el shell: antes se espera a que atienda.
    mac.call("command", echo("listo")).unwrap();
    read(&mac, "listo");
    // La política mira la línea completa aunque llegue letra a letra.
    let typed: Vec<String> = "git push".chars().map(|c| error(mac.call("command", order(&id, "write", json!({ "data": c.to_string() }))).unwrap())).collect();
    assert!(typed.last().unwrap().starts_with("remote_terminal_policy_denied"), "{typed:?}");
    mac.call("command", order(&id, "write", json!({ "data": "\u{3}" }))).unwrap();

    assert_eq!(mac.call("command", echo("desde-mac")).unwrap()["status"], "completed");
    read(&mac, "desde-mac");
    // El cliente se va: el shell sigue y el otro equipo lo retoma cuando se libera el control.
    mac.call("lease.release", lease(&id)).unwrap();
    mac.close();
    assert_eq!(pc.call("terminals", json!({ "project": project })).unwrap()[0]["id"], id);
    pc.call("lease.acquire", lease(&id)).unwrap();
    read(&pc, "desde-mac");
    assert_eq!(pc.call("command", echo("desde-pc")).unwrap()["status"], "completed");
    read(&pc, "desde-pc");
    assert_eq!(pc.call("command", order(&id, "close", json!({}))).unwrap()["status"], "completed");
    assert_eq!(pc.call("terminals", json!({ "project": project })).unwrap(), json!([]));
}

#[test]
fn the_client_finds_the_host_again_when_its_address_changes() {
    let fixture = Fixture::new();
    let udp = std::net::UdpSocket::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let mut host = HostProcess::start(&fixture.0, 0, udp);
    let me = identity();
    let mut record = pair(&me, host.ask(json!({ "do": "invite" })).as_str().unwrap(), "Mac").unwrap();
    record.addrs = vec!["127.0.0.1:9".parse().unwrap()];
    let (remote, seen) = link(&me, &record, Some(udp));
    until("descubrimiento", Duration::from_secs(8), || remote.state() == LinkState::Connected);
    assert!(seen.lock().unwrap().iter().any(|(k, v)| k == "address" && v["addrs"][0] == host.addr.to_string()));
}

#[test]
fn stalled_strangers_and_other_protocols_do_not_block_paired_devices() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    let me = identity();
    let record = pair(&me, host.ask(json!({ "do": "invite" })).as_str().unwrap(), "Mac").unwrap();
    let _silent: Vec<_> = (0..4).map(|_| TcpStream::connect(host.addr).unwrap()).collect();
    let hello = |me: &Identity, hello: Value| {
        let tcp = TcpStream::connect(host.addr).unwrap();
        let mut wire = ClientStream::new(rustls::ClientConnection::new(me.client_config(&record.fingerprint).unwrap(), "filigranas.remote".try_into().unwrap()).unwrap(), tcp);
        write_frame(&mut wire, &hello).unwrap();
        read_frame(&mut wire, MAX_FRAME).unwrap()
    };
    let start = Instant::now();
    assert!(hello(&me, json!({ "protocol": PROTOCOL }))["ok"].is_object());
    assert!(start.elapsed() < Duration::from_secs(2));
    assert!(hello(&identity(), json!({ "protocol": PROTOCOL }))["error"].as_str().unwrap().starts_with("remote_auth_denied"));
    assert!(hello(&me, json!({ "protocol": 99 }))["error"].as_str().unwrap().starts_with("remote_incompatible"));
    // HTTP en claro ya no existe.
    let mut plain = TcpStream::connect(host.addr).unwrap();
    plain.write_all(b"GET /api/v1/host/ping HTTP/1.1\r\n\r\n").unwrap();
    let mut out = Vec::new();
    let _ = std::io::Read::read_to_end(&mut plain, &mut out);
    assert!(!String::from_utf8_lossy(&out).contains("HTTP/1.1"));
}

/// RF-22 / RF-29 / CA-08: casos de `docs/validacion-v41/remote-pairing.md`.
#[path = "../tests/remote_rf22/e2e.rs"]
mod remote_rf22;
