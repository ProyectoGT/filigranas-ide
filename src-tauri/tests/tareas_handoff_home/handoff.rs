//! RF-05 / CA-04: el relevo entre motores conserva proyecto, rama, worktree y tarea, y es
//! atómico. Submódulo de `handoff` vía `#[path]`: no toca `lib.rs`. Base temporal propia.
use super::*;

#[test]
fn handoff_keeps_project_task_and_worktree_and_never_crosses_projects() {
    let dir = std::env::temp_dir().join(format!("fili-handoff-ab-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut conn = db::open(&dir.join("test.db")).unwrap();
    let task_a = crate::tasks::save(&mut conn, "/repo/a", serde_json::from_value(serde_json::json!({
        "title":"A","goal":"g","criteria":"c","priority":"normal","risk":"low","status":"ready",
        "verification":"","tests":null,"dependencies":[]}))
        .unwrap()).unwrap();
    let from = db::create_session(&conn, "/repo/a", "claude", "nativa", &["xavi"]).unwrap();
    db::set_session_worktree(&conn, from.id, "/w/xavi", "ide/xavi", "main", "abc1234").unwrap();
    crate::tasks::link(&conn, "/repo/a", task_a, from.id).unwrap();
    let other = db::create_session(&conn, "/repo/b", "codex", "ajena", &["iniesta"]).unwrap();

    let to = db::create_handoff(&mut conn, from.id, "codex", "", &["xavi", "puyol"], "relevo").unwrap();
    assert_eq!(to.project, "/repo/a");
    assert_eq!((to.worktree.as_deref(), to.branch.as_deref(), to.handoff_from), (Some("/w/xavi"), Some("ide/xavi"), Some(from.id)));
    assert_eq!(crate::tasks::linked(&conn, to.id).unwrap(), Some(task_a));
    assert!(db::session(&conn, from.id).unwrap().is_none(), "el origen queda cerrado");
    // Ninguna sesión de B adquiere vínculos ni cambia.
    assert_eq!(crate::tasks::linked(&conn, other.id).unwrap(), None);
    assert_eq!(db::sessions(&conn, "/repo/b").unwrap().len(), 1);
    assert!(db::sessions(&conn, "/repo/a").unwrap().iter().all(|s| s.project == "/repo/a"));

    // Fallo: un origen inexistente no crea sesión ni deja filas a medias.
    let count = |conn: &rusqlite::Connection| conn.query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, i64>(0)).unwrap();
    let before = count(&conn);
    assert!(db::create_handoff(&mut conn, 9999, "codex", "", &["x"], "relevo").is_err());
    assert_eq!(count(&conn), before);
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn relevo_text_is_bounded_and_quota_detection_is_conservative() {
    let session = db::Session {
        id: 1, project: "/repo/a".into(), engine: "codex".into(), name: "xavi".into(), provider_session: String::new(),
        effort: None, worktree: None, branch: None, base: None, base_commit: None, integrated: None, task: None,
        handoff_from: None, paused: None, skill_role: crate::skills::Role::default(), parent_session: None, title: None,
        delegated_by_pm: false, status: None,
    };
    let huge = "ñ".repeat(10_000);
    let text = relevo(&session, "codex", &huge, &huge, &huge);
    assert!(text.contains("La carpeta del proyecto"));
    assert!(text.contains("sin encargo registrado"));
    assert!(text.chars().count() < 6000 + 3000 + 3000 + 2000, "el relevo recorta cada bloque");
    assert!(!text.contains("Motivo del relevo"));
    assert_eq!(clip("ñandú", 2), "ña…");
    assert_eq!(clip("ab", 2), "ab");
    let reason = quota_reason(&format!("Rate limit {}", "x".repeat(500))).unwrap();
    assert!(reason.chars().count() <= "cuota agotada: ".chars().count() + 201);
    assert!(quota_reason("").is_none());
    assert!(quota_reason("compilación fallida en limits.rs").is_none());
}
