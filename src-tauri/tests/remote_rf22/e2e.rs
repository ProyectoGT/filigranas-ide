//! RF-22 / RF-29 / CA-08 de extremo a extremo: host en otro proceso con perfil y clave
//! temporales, cliente en este, todo por loopback con mTLS. Submódulo de `remote_tests` vía
//! `#[path]` para reutilizar su `HostProcess`; no toca `lib.rs` ni perfiles reales.
use super::*;

/// Empareja `me` con el nombre dado y devuelve su registro y su id en el host.
fn enrol(host: &mut HostProcess, me: &Identity, name: &str) -> (HostRecord, Value) {
    let record = pair(me, host.ask(json!({ "do": "invite" })).as_str().unwrap(), name).unwrap();
    let devices = host.ask(json!({ "do": "devices" }));
    let id = devices.as_array().unwrap().iter().find(|d| d["deviceName"] == name).unwrap()["id"].clone();
    (record, id)
}

fn failed(reply: CmdResult<Value>) -> String {
    match reply {
        Ok(v) => v["result"]["error"].as_str().unwrap_or("").to_string(),
        Err(e) => e,
    }
}

type CmdResult<T> = Result<T, String>;

/// Lee el terminal desde `cursor` hasta ver `text`; devuelve todo lo leído.
fn read_until(from: &Link, project: &str, id: &Value, text: &str) -> String {
    let (mut all, mut cursor) = (String::new(), json!(0));
    let start = Instant::now();
    while !all.contains(text) {
        assert!(start.elapsed() < Duration::from_secs(60), "no apareció {text}: {all:?}");
        let out = from.call("terminal.read", json!({ "project": project, "id": id, "cursor": cursor, "waitMs": 500 })).unwrap();
        all.push_str(out["data"].as_str().unwrap());
        cursor = out["cursor"].clone();
    }
    all
}

struct Shell<'a> { project: &'a str, id: Value }

impl Shell<'_> {
    fn order(&self, action: &str, payload: Value) -> Value {
        json!({ "project": self.project, "targetKind": "terminal", "targetId": self.id.to_string(), "action": action, "payload": payload })
    }
    fn lease(&self) -> Value { json!({ "project": self.project, "targetKind": "terminal", "targetId": self.id.to_string() }) }
    fn echo(&self, from: &Link, text: &str) -> CmdResult<Value> {
        from.call("command", self.order("write", json!({ "data": format!("echo {text}\r") })))
    }
}

fn open_shell<'a>(from: &Link, project: &'a str) -> Shell<'a> {
    let open = json!({ "project": project, "targetKind": "terminal", "targetId": "new", "action": "open", "payload": { "cols": 80, "rows": 24 } });
    let id = from.call("command", open).unwrap()["result"]["terminalId"].clone();
    assert!(id.is_u64(), "{id}");
    Shell { project, id }
}

#[test]
fn rf22_project_revoke_cuts_that_project_at_once_and_keeps_the_link_and_other_grants() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    let me = identity();
    let (record, id) = enrol(&mut host, &me, "Mac");
    let (project, other) = (host.project.clone(), host.other.clone());
    host.ask(json!({ "do": "grant", "device": id, "role": "control" }));
    host.ask(json!({ "do": "grant", "device": id, "project": other, "role": "read" }));
    // Causa raíz del fallo intermitente en Windows CI: `Link::open` nace en `Reconnecting` y su
    // canal de eventos conecta en otro hilo; las peticiones usan sus propias conexiones. La
    // prueba comprobaba `Connected` sin haber esperado nunca a ese canal. Aquí se retiene a
    // propósito (como en un runner cargado) para que el orden sea determinista.
    let seen = Seen::default();
    let log = seen.clone();
    let sink: Sink = Arc::new(move |kind, value| log.lock().unwrap().push((kind.into(), value)));
    let (remote, release) = Link::open_gated(me.clone(), record.clone(), Some(SocketAddr::from(([127, 0, 0, 1], 9))), sink).unwrap();

    assert_eq!(remote.call("sessions", json!({ "project": project })).unwrap().as_array().unwrap().len(), 1);
    assert_eq!(remote.download(&project, "src/hola.txt").unwrap().0, b"hola");
    // Leer un proyecto autorizado no abre el camino al otro, aunque también esté autorizado.
    for path in ["../secreto/x", "src/../../secreto", ".env", ".ENV.local"] {
        assert!(remote.download(&project, path).is_err(), "{path}");
    }
    assert!(remote.upload(&other, "nuevo.txt", b"x", None).unwrap_err().starts_with("remote_project_forbidden"), "lectura no escribe");
    // Las peticiones no dependen del canal de eventos; el enlace aún no consta como conectado.
    assert_eq!(remote.state(), LinkState::Reconnecting);
    release.send(()).unwrap();
    until("canal de eventos", Duration::from_secs(10), || remote.state() == LinkState::Connected);

    host.ask(json!({ "do": "ungrant", "device": id }));
    // Sin esperas: la siguiente petición por la misma conexión ya no tiene permiso.
    assert!(remote.call("sessions", json!({ "project": project })).unwrap_err().starts_with("remote_project_forbidden"));
    assert!(remote.download(&project, "src/hola.txt").unwrap_err().starts_with("remote_project_forbidden"));
    assert!(remote.upload(&project, "src/hola.txt", b"x", None).unwrap_err().starts_with("remote_project_forbidden"));
    assert_eq!(remote.state(), LinkState::Connected);
    let projects = remote.call("projects", json!({})).unwrap();
    assert_eq!(projects.as_array().unwrap().len(), 1);
    assert_eq!(projects[0]["project"], json!(other));
    assert_eq!(remote.call("sessions", json!({ "project": other })).unwrap().as_array().unwrap().len(), 1);
    // Los datos del proyecto retirado siguen en el host.
    assert_eq!(std::fs::read(Path::new(&project).join("src/hola.txt")).unwrap(), b"hola");
    // Más fuerte que mirar el estado al final: el enlace no se degradó en ningún momento.
    assert_eq!(remote.state(), LinkState::Connected);
    let states: Vec<_> = seen.lock().unwrap().iter().filter(|(kind, _)| kind == "state").map(|(_, v)| v.clone()).collect();
    assert_eq!(states, [json!("connected")], "el rechazo 403 no debe cortar ni reconectar el enlace");
}

#[test]
fn rf22_the_writer_keeps_shell_and_lease_across_a_network_cut() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    let (a, b) = (identity(), identity());
    let (record, mac_id) = enrol(&mut host, &a, "Mac");
    let (_, pc_id) = enrol(&mut host, &b, "PC");
    for id in [&mac_id, &pc_id] { host.ask(json!({ "do": "grant", "device": id, "role": "control" })); }
    host.ask(json!({ "do": "terminals" }));
    let (mac, _) = link(&a, &record, None);
    let (pc, _) = link(&b, &record, None);
    let project = host.project.clone();
    let shell = open_shell(&mac, &project);
    mac.call("lease.acquire", shell.lease()).unwrap();
    shell.echo(&mac, "listo").unwrap();
    read_until(&mac, &project, &shell.id, "listo");
    assert_eq!(shell.echo(&mac, "antes-del-corte").unwrap()["status"], "completed");

    host.ask(json!({ "do": "cut" }));
    // El cliente vuelve solo; el lease es del equipo, no de la conexión, y el shell sigue vivo.
    until("reconexión", Duration::from_secs(5), || mac.state() == LinkState::Connected);
    assert_eq!(shell.echo(&mac, "tras-el-corte").unwrap()["status"], "completed");
    assert!(failed(shell.echo(&pc, "intruso")).starts_with("remote_lease_busy"));
    let all = read_until(&pc, &project, &shell.id, "tras-el-corte");
    assert!(all.contains("antes-del-corte"), "{all:?}");
    assert_eq!(pc.call("terminals", json!({ "project": project })).unwrap()[0]["id"], shell.id);
}

#[test]
fn rf22_revoking_one_device_hands_the_live_shell_to_another_without_losing_output() {
    let fixture = Fixture::new();
    let mut host = HostProcess::start(&fixture.0, 0, 0);
    let (a, b) = (identity(), identity());
    let (record, mac_id) = enrol(&mut host, &a, "Mac");
    let (_, pc_id) = enrol(&mut host, &b, "PC");
    for id in [&mac_id, &pc_id] { host.ask(json!({ "do": "grant", "device": id, "role": "control" })); }
    host.ask(json!({ "do": "terminals" }));
    let (mac, _) = link(&a, &record, None);
    let (pc, _) = link(&b, &record, None);
    until("conexión", Duration::from_secs(5), || pc.state() == LinkState::Connected);
    let project = host.project.clone();
    let shell = open_shell(&mac, &project);
    mac.call("lease.acquire", shell.lease()).unwrap();
    shell.echo(&mac, "listo").unwrap();
    read_until(&mac, &project, &shell.id, "listo");
    assert_eq!(shell.echo(&mac, "escrito-por-mac").unwrap()["status"], "completed");
    assert!(pc.call("lease.acquire", shell.lease()).unwrap_err().starts_with("remote_lease_busy"));

    let start = Instant::now();
    host.ask(json!({ "do": "revoke", "device": mac_id }));
    until("revocación", Duration::from_secs(3), || mac.state() == LinkState::Revoked);
    println!("RF22_REVOKE ms={}", start.elapsed().as_millis());
    assert!(mac.call("projects", json!({})).unwrap_err().starts_with("remote_device_revoked"));
    assert!(failed(shell.echo(&mac, "tarde")).starts_with("remote_device_revoked"));

    // El otro equipo no se entera del corte y toma el control sin esperar al TTL del lease.
    assert_eq!(pc.state(), LinkState::Connected);
    pc.call("lease.acquire", shell.lease()).unwrap();
    let all = read_until(&pc, &project, &shell.id, "escrito-por-mac");
    assert!(!all.contains("tarde"));
    assert_eq!(shell.echo(&pc, "escrito-por-pc").unwrap()["status"], "completed");
    read_until(&pc, &project, &shell.id, "escrito-por-pc");
    let devices = host.ask(json!({ "do": "devices" }));
    let revoked = |name: &str| devices.as_array().unwrap().iter().find(|d| d["deviceName"] == name).unwrap()["revoked"].clone();
    assert_eq!((revoked("Mac"), revoked("PC")), (json!(true), json!(false)));
}
