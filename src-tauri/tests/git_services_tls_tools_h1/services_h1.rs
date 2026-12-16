//! H1 / B-05 / RF-15: guardar o retirar un servicio nunca retiene `state.db` mientras espera
//! al registro de procesos, que otra acción puede tener tomado mientras lanza o detiene
//! un servicio (subproceso).
use super::*;
use std::sync::mpsc;
use std::time::Instant;

struct Fixture {
    root: std::path::PathBuf,
    db: Mutex<rusqlite::Connection>,
    runtime: ServiceProcesses,
    project: String,
}

fn fixture() -> Fixture {
    let root = std::env::temp_dir().join(format!("fili-services-h1-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("alpha")).unwrap();
    let root = std::fs::canonicalize(&root).unwrap();
    let conn = db::open(std::path::Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &root.to_string_lossy()).unwrap();
    let project = root.join("alpha").to_string_lossy().into_owned();
    Fixture { root, db: Mutex::new(conn), runtime: ServiceProcesses::default(), project }
}

fn form(id: Option<&str>, command: &str) -> ServiceForm {
    ServiceForm { id: id.map(Into::into), name: "web".into(), command: command.into(), port: Some(41_001) }
}

/// Con el registro tomado por otra acción, `op` puede esperar, pero la base de datos debe
/// quedar libre para el resto de la aplicación durante esa espera.
fn db_stays_free_while_registry_is_busy(fx: &Fixture, op: impl FnOnce() -> CmdResult<()> + Send) -> CmdResult<()> {
    std::thread::scope(|scope| {
        let busy = fx.runtime.projects.lock().unwrap();
        let worker = scope.spawn(op);
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut free = false;
        // La operación toca la base brevemente al empezar; después, mientras espera, la suelta.
        std::thread::sleep(Duration::from_millis(150));
        while Instant::now() < deadline {
            if fx.db.try_lock().is_ok() { free = true; break; }
            std::thread::sleep(Duration::from_millis(10));
        }
        drop(busy);
        let result = worker.join().unwrap();
        assert!(free, "state.db siguió bloqueada mientras se esperaba al registro de procesos");
        result
    })
}

#[test]
fn h1_save_and_remove_release_the_db_while_waiting_for_the_process_registry() {
    let fx = fixture();
    let id = save(&fx.db, &fx.runtime, &fx.project, form(None, "echo uno")).unwrap();

    db_stays_free_while_registry_is_busy(&fx, || save(&fx.db, &fx.runtime, &fx.project, form(Some(&id), "echo dos")).map(|_| ())).unwrap();
    let view = list(&fx.db, &fx.runtime, &fx.project, None).unwrap();
    assert_eq!(view.iter().map(|v| v.service.command.as_str()).collect::<Vec<_>>(), ["echo dos"]);

    db_stays_free_while_registry_is_busy(&fx, || act(&fx.db, &fx.runtime, &fx.project, id.clone(), ServiceAction::Remove, None).map(|_| ())).unwrap();
    assert!(list(&fx.db, &fx.runtime, &fx.project, None).unwrap().is_empty());

    // La validación y la propiedad por proyecto no cambian.
    assert!(save(&fx.db, &fx.runtime, &fx.project, form(Some("ajeno"), "echo x")).is_err());
    assert!(act(&fx.db, &fx.runtime, &fx.project, "ajeno".into(), ServiceAction::Remove, None).is_err());

    let Fixture { root, db, runtime, .. } = fx;
    drop(runtime);
    drop(db);
    std::fs::remove_dir_all(root).unwrap();
}

/// `update_blockers` consulta `has_running` con `state.db` tomada: si el registro está ocupado
/// por una acción en curso, responde «hay servicios» sin esperar (no hay inversión de bloqueos).
#[test]
fn h1_has_running_never_waits_for_a_busy_registry() {
    let runtime = ServiceProcesses::default();
    assert!(!runtime.has_running().unwrap());
    let answer = std::thread::scope(|scope| {
        let busy = runtime.projects.lock().unwrap();
        let (tx, rx) = mpsc::channel();
        let shared = &runtime;
        let worker = scope.spawn(move || { let _ = tx.send(shared.has_running()); });
        let answer = rx.recv_timeout(Duration::from_secs(2));
        drop(busy);
        worker.join().unwrap();
        answer
    });
    assert_eq!(answer.expect("has_running esperó al registro ocupado"), Ok(true));
}
