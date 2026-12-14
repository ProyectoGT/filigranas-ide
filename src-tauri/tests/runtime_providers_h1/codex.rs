//! RF-03 / H1 (B-05): Codex, sin proveedor real. Pruebas deterministas sobre SQLite
//! temporal y respuestas `turn/completed` sintéticas.
use super::*;
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn temp_db() -> (std::path::PathBuf, rusqlite::Connection) {
    let dir = std::env::temp_dir().join(format!("filigranas-h1-codex-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let conn = db::open(&dir.join("profile.db")).unwrap();
    conn.execute_batch(
        "INSERT INTO sessions(id,project,engine,name,provider_session,skill_role) VALUES
           (1,'/sintetico/a','codex','Ejecutor A','hilo-a','senior'),
           (2,'/sintetico/b','codex','PM B','hilo-b','pm');",
    ).unwrap();
    (dir, conn)
}

#[test]
fn h1_approval_classification_reads_without_waiting_for_the_writer_lock() {
    let (dir, conn) = temp_db();
    let writer = Arc::new(Mutex::new(conn));
    let pool = Arc::new(db::DbReadPool::new(dir.join("profile.db"), 2));
    let sessions: HashMap<String, i64> = [("hilo-a".to_string(), 1), ("hilo-b".to_string(), 2), ("hilo-roto".to_string(), 99)].into();
    let projects: HashMap<String, String> = [("hilo-pm-a".to_string(), "/sintetico/a".to_string())].into();
    // Otro hilo retiene el mutex escritor (p. ej. una transacción larga) mientras
    // el lector del app-server clasifica la aprobación.
    let held = writer.lock().unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let worker = {
        let (pool, sessions, projects) = (pool.clone(), sessions.clone(), projects.clone());
        std::thread::spawn(move || {
            let verdict = [
                approval_manager(&pool, &sessions, &projects, "hilo-a"),
                approval_manager(&pool, &sessions, &projects, "hilo-b"),
                approval_manager(&pool, &sessions, &projects, "hilo-pm-a"),
                approval_manager(&pool, &sessions, &projects, "hilo-roto"),
                approval_manager(&pool, &sessions, &projects, "desconocido"),
            ];
            tx.send(verdict).unwrap();
        })
    };
    let verdict = rx.recv_timeout(Duration::from_secs(10)).expect("la clasificación esperó al mutex escritor");
    drop(held);
    worker.join().unwrap();
    // Ejecutor de A no es PM; PM de B sí; el PM de proyecto (sin sesión) es PM;
    // una sesión inexistente cierra como PM; un hilo desconocido no es PM.
    assert_eq!(verdict, [false, true, true, true, false]);
    drop(pool);
    drop(writer);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn h1_approval_handler_never_takes_the_writer_lock_while_holding_shared() {
    let source = include_str!("../../src/codex.rs");
    let start = source.find("if !APPROVALS.contains(&method.as_str())").expect("rama de aprobaciones");
    let end = start + source[start..].find("Incoming::Closed =>").expect("fin de la rama");
    let branch = &source[start..end];
    assert!(!branch.contains("state.db.lock()"), "el lector de codex retiene `shared` y espera `state.db`");
    assert!(branch.contains("approval_manager("), "la clasificación debe pasar por el pool de lectura");
}

#[test]
fn rf03_ephemeral_turn_is_only_a_success_when_completed_without_error() {
    let done = json!({ "threadId": "t", "turn": { "id": "u", "status": "completed", "error": null } });
    assert!(completed_turn(&done).is_ok());
    // Formato antiguo sin estado: se mantiene compatible.
    assert!(completed_turn(&json!({ "turn": { "id": "u" } })).is_ok());
    assert_eq!(completed_turn(&json!({ "turn": { "error": { "message": "cuota" } } })).unwrap_err(), "cuota");
    for status in ["interrupted", "failed"] {
        let params = json!({ "turn": { "id": "u", "status": status, "error": null } });
        assert!(completed_turn(&params).is_err(), "turno {status} presentado como éxito");
    }
    let opaque = json!({ "turn": { "id": "u", "status": "failed", "error": { "codexErrorInfo": "other" } } });
    assert!(completed_turn(&opaque).is_err(), "error sin mensaje presentado como éxito");
}

#[test]
fn rf03_structured_turn_without_final_text_is_not_a_success() {
    let done = json!({ "turn": { "status": "completed", "error": null } });
    assert_eq!(structured_reply(&done, "{\"ok\":true}".into()).unwrap(), "{\"ok\":true}");
    assert!(structured_reply(&done, String::new()).is_err(), "respuesta vacía presentada como éxito");
    assert!(structured_reply(&done, "  \n".into()).is_err());
    let interrupted = json!({ "turn": { "status": "interrupted", "error": null } });
    assert!(structured_reply(&interrupted, "{\"parcial\":1}".into()).is_err());
}

#[test]
fn ca02_pm_classification_never_crosses_projects_by_thread_identity() {
    // Un hilo de proyecto A registrado como sesión nunca se clasifica con el PM de B.
    let sessions: HashMap<String, i64> = [("hilo-a".to_string(), 1)].into();
    let projects: HashMap<String, String> = [("hilo-pm-b".to_string(), "/sintetico/b".to_string())].into();
    assert!(!is_pm_codex_thread(&sessions, &projects, "hilo-a"));
    assert!(is_pm_codex_thread(&sessions, &projects, "hilo-pm-b"));
    assert!(!is_pm_codex_thread(&sessions, &projects, "hilo-de-otro-proceso"));
}
