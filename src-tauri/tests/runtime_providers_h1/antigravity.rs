//! RF-04 / H1 (B-05): Antigravity sin CLI real. SQLite temporal y rutas sintéticas.
use super::*;
use std::sync::atomic::AtomicUsize;
use std::sync::Mutex;

#[test]
fn h1_registered_roots_resolve_disk_paths_after_releasing_the_db_lock() {
    let dir = std::env::temp_dir().join(format!("filigranas-h1-agy-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let conn = crate::db::open(&dir.join("profile.db")).unwrap();
    conn.execute_batch(
        "INSERT INTO projects(path) VALUES('/sintetico/a'),('/sintetico/b');
         INSERT INTO sessions(id,project,engine,name,provider_session,worktree) VALUES
           (1,'/sintetico/a','antigravity','S','',  '/sintetico/a-wt'),
           (2,'/sintetico/b','antigravity','T','',  NULL);",
    ).unwrap();
    let db = Mutex::new(conn);
    let calls = AtomicUsize::new(0);
    let roots = registered_roots(&db, |path| {
        calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        // La resolución en disco no puede ocurrir con el mutex de SQLite tomado.
        assert!(db.try_lock().is_ok(), "canonicalizó {} con state.db retenido", path.display());
        if path.ends_with("b") { Err(std::io::ErrorKind::NotFound.into()) } else { Ok(path.join("real")) }
    }).unwrap();
    assert_eq!(calls.into_inner(), 3);
    let mut roots: Vec<String> = roots.iter().map(|p| p.to_string_lossy().replace('\\', "/")).collect();
    roots.sort();
    // Una ruta que ya no existe se omite; nunca se sustituye por otra.
    assert_eq!(roots, ["/sintetico/a-wt/real", "/sintetico/a/real"]);
    drop(db);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn rf04_studio_reply_is_bounded_and_stays_rejected_once_exceeded() {
    let received = AtomicUsize::new(0);
    assert!(admit_chunk(&received, 6, 10));
    assert!(admit_chunk(&received, 4, 10));
    assert!(!admit_chunk(&received, 1, 10), "superó el tope y siguió reteniendo");
    // Tras desbordar no se vuelve a admitir aunque el fragmento sea pequeño.
    assert!(!admit_chunk(&received, 0, 10));
    assert!(received.load(std::sync::atomic::Ordering::SeqCst) > 10, "el desbordamiento debe quedar visible");
    let huge = AtomicUsize::new(0);
    assert!(!admit_chunk(&huge, usize::MAX, MAX_STUDIO_REPLY));
    assert!(!admit_chunk(&huge, 1, MAX_STUDIO_REPLY), "el contador no puede desbordar a cero");
}

#[test]
fn rf04_structured_result_rejects_reasoning_like_prose_and_missing_keys() {
    let schema = serde_json::json!({ "required": ["variants"] });
    assert_eq!(structured_result("pienso...\n{\"variants\":[]}", &schema).unwrap(), "{\"variants\":[]}");
    assert!(structured_result("sin json", &schema).is_err());
    assert!(structured_result("{\"otra\":1}", &schema).is_err());
    assert!(structured_result("} al revés {", &schema).is_err());
}
