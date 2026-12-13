//! RF-09 / CA-04 / CA-08: aislamiento A/B de tareas, grafo sin ciclos y guardado atómico.
//! Submódulo de `tasks` vía `#[path]`: no toca `lib.rs`. SQLite en memoria por caso.
use super::*;

fn draft(title: &str) -> Edit {
    Edit {
        metadata: Metadata::default(), id: None, parent_id: None, title: title.into(), goal: "objetivo".into(),
        criteria: "criterio".into(), priority: "normal".into(), risk: "low".into(), status: "ready".into(),
        verification: String::new(), tests: None, dependencies: Vec::new(), clear_agent: false,
    }
}

fn snapshot(conn: &Connection) -> Vec<(i64, String, Option<i64>, String, String)> {
    let mut q = conn.prepare("SELECT id,project,parent_id,title,status FROM tasks ORDER BY id").unwrap();
    q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).unwrap()
        .collect::<rusqlite::Result<_>>().unwrap()
}

fn edges(conn: &Connection) -> Vec<(i64, i64)> {
    let mut q = conn.prepare("SELECT task_id,requires_id FROM task_dependencies ORDER BY 1,2").unwrap();
    q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<rusqlite::Result<_>>().unwrap()
}

#[test]
fn project_a_cannot_read_update_link_or_depend_on_project_b() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let a = save(&mut conn, "/repo/a", draft("A")).unwrap();
    let b = save(&mut conn, "/repo/b", draft("B")).unwrap();
    let b_child = save(&mut conn, "/repo/b", Edit { parent_id: Some(b), ..draft("B hija") }).unwrap();
    let before = (snapshot(&conn), edges(&conn));

    // Lectura y listado: cada proyecto ve solo lo suyo.
    assert_eq!(list(&conn, "/repo/a").unwrap().iter().map(|t| t.id).collect::<Vec<_>>(), [a]);
    assert_eq!(list(&conn, "/repo/b").unwrap().iter().map(|t| t.id).collect::<Vec<_>>(), [b, b_child]);
    assert!(task_in(&conn, "/repo/a", b).is_err());
    assert!(list(&conn, "/repo/c").unwrap().is_empty());

    // Mutación por ID ajeno, padre ajeno, dependencia ajena y plan ajeno: rechazadas sin cambios.
    for edit in [
        Edit { id: Some(b), ..draft("secuestrada") },
        Edit { id: Some(b), status: "cancelled".into(), ..draft("B") },
        Edit { parent_id: Some(b), ..draft("hija cruzada") },
        Edit { id: Some(a), dependencies: vec![b], ..draft("A") },
        Edit { id: Some(a), parent_id: Some(b_child), ..draft("A") },
    ] {
        assert!(save(&mut conn, "/repo/a", edit).unwrap_err().contains("no pertenece"));
    }
    let plan_b = create_plan(&conn, "/repo/b", PlanInput { title: "P".into(), goal: "g".into(), criteria: "c".into() }).unwrap();
    assert!(save(&mut conn, "/repo/a", Edit { metadata: Metadata { plan_id: Some(plan_b), ..Metadata::default() }, ..draft("A") }).is_err());
    assert_eq!((snapshot(&conn), edges(&conn)), before, "ningún intento cruzado dejó rastro");

    // Vínculo de sesión: ni tarea ajena ni sesión ajena.
    let session_b = db::create_session(&conn, "/repo/b", "codex", "nb", &["iniesta"]).unwrap();
    let session_a = db::create_session(&conn, "/repo/a", "codex", "na", &["xavi"]).unwrap();
    assert!(link(&conn, "/repo/a", a, session_b.id).is_err());
    assert!(link(&conn, "/repo/a", b, session_a.id).is_err());
    assert_eq!(linked(&conn, session_b.id).unwrap(), None);
    assert_eq!(linked(&conn, session_a.id).unwrap(), None);
    link(&conn, "/repo/a", a, session_a.id).unwrap();
    assert_eq!(linked(&conn, session_a.id).unwrap(), Some(a));

    // Arranque, delegación e historial respetan la frontera.
    assert!(validate_start(&conn, "/repo/a", b).is_err());
    assert!(delegation(&mut conn, "/repo/a", Some(b), "t", "g", "p", "codex", "senior").is_err());
    assert!(plans(&conn, "/repo/a").unwrap().is_empty(), "la delegación fallida no deja plan huérfano");
    assert!(plan_detail(&conn, "/repo/a", plan_b).is_err());
}

#[test]
fn invalid_graphs_are_rejected_atomically() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let x = save(&mut conn, "/repo/a", draft("x")).unwrap();
    let y = save(&mut conn, "/repo/a", Edit { dependencies: vec![x], ..draft("y") }).unwrap();
    let z = save(&mut conn, "/repo/a", Edit { dependencies: vec![y], ..draft("z") }).unwrap();
    let before = (snapshot(&conn), edges(&conn));

    // Autodependencia, autopadre, ciclo directo, ciclo transitivo y ciclo mixto padre/dependencia.
    for edit in [
        Edit { id: Some(x), dependencies: vec![x], ..draft("x cambiada") },
        Edit { id: Some(x), parent_id: Some(x), ..draft("x cambiada") },
        Edit { id: Some(x), dependencies: vec![y], ..draft("x cambiada") },
        Edit { id: Some(x), dependencies: vec![z], ..draft("x cambiada") },
        Edit { id: Some(z), parent_id: Some(x), dependencies: vec![y], ..draft("z cambiada") },
    ] {
        let error = save(&mut conn, "/repo/a", edit).unwrap_err();
        assert!(error.contains("ciclo") || error.contains("subtarea"), "{error}");
        assert_eq!((snapshot(&conn), edges(&conn)), before, "sin estados parciales tras: {error}");
    }
    // Inexistente y duplicada.
    assert!(save(&mut conn, "/repo/a", Edit { dependencies: vec![9999], ..draft("w") }).is_err());
    assert_eq!(snapshot(&conn).len(), 3, "el INSERT fallido no deja la tarea creada");
    let w = save(&mut conn, "/repo/a", Edit { dependencies: vec![x, x], ..draft("w") }).unwrap();
    assert_eq!(list(&conn, "/repo/a").unwrap().into_iter().find(|t| t.id == w).unwrap().dependencies, [x]);
}

#[test]
fn status_transitions_follow_runtime_and_closing_rules() {
    let mut conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let id = save(&mut conn, "/repo/a", draft("t")).unwrap();
    // Estados del runtime e inventados no se asignan a mano.
    for status in ["running", "waiting_approval", "queued", "inventado"] {
        assert!(save(&mut conn, "/repo/a", Edit { id: Some(id), status: status.into(), ..draft("t") }).is_err());
        assert!(save(&mut conn, "/repo/a", Edit { status: status.into(), ..draft("nueva") }).is_err());
    }
    // Prioridad, riesgo y pruebas fuera de catálogo; campos vacíos.
    assert!(save(&mut conn, "/repo/a", Edit { priority: "x".into(), ..draft("t") }).is_err());
    assert!(save(&mut conn, "/repo/a", Edit { risk: "x".into(), ..draft("t") }).is_err());
    assert!(save(&mut conn, "/repo/a", Edit { tests: Some("x".into()), ..draft("t") }).is_err());
    assert!(save(&mut conn, "/repo/a", Edit { title: "  ".into(), ..draft("t") }).is_err());
    // Cierre: exige pasar por verificación, evidencia y pruebas.
    let done = |verification: &str, tests: Option<&str>| Edit {
        id: Some(id), status: "done".into(), verification: verification.into(), tests: tests.map(Into::into), ..draft("t")
    };
    assert!(save(&mut conn, "/repo/a", done("evidencia", Some("passed"))).is_err(), "desde ready no se cierra");
    save(&mut conn, "/repo/a", Edit { id: Some(id), status: "verifying".into(), ..draft("t") }).unwrap();
    assert!(save(&mut conn, "/repo/a", done("", Some("passed"))).is_err());
    assert!(save(&mut conn, "/repo/a", done("evidencia", Some("failed"))).is_err());
    assert!(save(&mut conn, "/repo/a", done("evidencia", None)).is_err());
    assert_eq!(snapshot(&conn)[0].4, "verifying", "los cierres rechazados no cambian el estado");
    save(&mut conn, "/repo/a", done("evidencia", Some("not_applicable"))).unwrap();
    assert_eq!(snapshot(&conn)[0].4, "done");
    // Una tarea cerrada no admite reintentos hasta reabrirla.
    assert!(validate_start(&conn, "/repo/a", id).unwrap_err().contains("completada"));
}
