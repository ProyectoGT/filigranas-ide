//! Causa raíz del fallo de Windows CI en `remote_tests.rs:307` (PR #260): el cliente repite una
//! orden en otra conexión cuando vence su plazo de respuesta (`REPLY`, 4 s) y el host, todavía
//! ejecutándola en la primera conexión (esperando la base con `busy_timeout` de 5 s), contestaba
//! al reenvío con el estado intermedio `running`. Un reenvío idempotente espera al desenlace.
use super::*;

struct Dir(PathBuf);

impl Drop for Dir {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

fn fixture() -> (Dir, Arc<Host>, Connection, RemoteDevice, String, Value) {
    let dir = Dir(std::env::temp_dir().join(format!("filigranas-inflight-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir_all(&dir.0).unwrap();
    let db_path = dir.0.join("filigranas.db");
    let mut conn = db::open(&db_path).unwrap();
    let identity = Identity::from_pkcs8(&Identity::generate().unwrap()).unwrap();
    let host_id = db::host_id(&conn).unwrap();
    let invite = pairing::create_invite(&conn, &host_id, &identity.fingerprint, now_secs()).unwrap();
    let device = pairing::accept_invite(&mut conn, &invite.code, &identity.fingerprint, "Portátil", "clave-cliente", now_secs()).unwrap();
    let project = "/proyectos/a";
    pairing::grant_device_project(&conn, device.id, project, "control", now_secs()).unwrap();
    let params = json!({ "key": "clave-en-vuelo", "project": project, "targetKind": "agent", "targetId": "1", "action": "send", "payload": { "text": "hola" } });
    // La primera conexión ya la reclamó y sigue ejecutándola.
    let id = pairing::enqueue_remote_command(&conn, device.id, &device.host_id, project, "agent", "1", "send",
        &params["payload"].to_string(), Some("clave-en-vuelo"), now_secs()).unwrap();
    conn.execute("UPDATE remote_command_queue SET status = 'running' WHERE id = ?1", [id]).unwrap();
    let host = Host::new(db_path, identity, RemoteRuntimeHooks::default());
    (dir, host, conn, device, "clave-cliente".into(), params)
}

#[test]
fn profile_backup_commands_are_not_exposed_to_the_remote_app() {
    let (_dir, host, conn, device, key, _) = fixture();
    let mut session = Session { host: &host, conn, key, device, upload: None };
    for method in ["data_backups_list", "data_backup_create", "data_backup_export",
        "data_restore_schedule", "data_backup_delete", "data_backup_is_last_recoverable"] {
        assert!(session.handle(method, &json!({ "file": "filigranas.db" }))
            .unwrap_err().starts_with("remote_method_unknown"));
    }
    let order = json!({
        "key": "prueba-borrado", "project": "/proyectos/a", "targetKind": "profile",
        "targetId": "backup", "action": "data_backup_delete",
    });
    assert!(session.handle("command", &order).unwrap_err().starts_with("remote_target_invalid"));
}

#[test]
fn replayed_command_waits_for_the_inflight_outcome_instead_of_answering_running() {
    let (dir, host, conn, device, key, params) = fixture();
    let db_path = dir.0.join("filigranas.db");
    let finisher = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        let conn = Connection::open(db_path).unwrap();
        conn.execute("UPDATE remote_command_queue SET status = 'completed', result_json = '{\"effect\":\"queued_turn\"}' WHERE client_key = 'clave-en-vuelo'", []).unwrap();
        drop(conn);
    });
    let mut session = Session { host: &host, conn, key, device, upload: None };
    let start = Instant::now();
    let reply = session.command(&params).unwrap();
    finisher.join().unwrap();
    assert_eq!(reply["status"], "completed", "el reenvío no puede devolver el estado intermedio: {reply}");
    assert_eq!(reply["result"]["effect"], "queued_turn");
    assert!(start.elapsed() >= Duration::from_millis(250));
    drop(session);
    drop(host);
}

#[test]
fn replayed_command_still_running_after_the_bound_reports_it_honestly() {
    let (dir, host, conn, device, key, params) = fixture();
    let mut session = Session { host: &host, conn, key, device, upload: None };
    let start = Instant::now();
    let reply = session.command(&params).unwrap();
    // Nunca se inventa un desenlace ni se ejecuta dos veces: si no acaba a tiempo, sigue `running`.
    assert_eq!(reply["status"], "running");
    assert!(start.elapsed() < REPLAY_WAIT + Duration::from_secs(2), "la espera está acotada");
    let runs: i64 = session.conn.query_row("SELECT count(*) FROM remote_command_queue", [], |r| r.get(0)).unwrap();
    assert_eq!(runs, 1);
    drop(session);
    drop(host);
    drop(dir);
}
