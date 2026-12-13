//! RF-05 / RF-25 / CA-04 / CA-08: relevo transaccional aislado por proyecto, sin estados a
//! medio aplicar ante fallo o reintento. Submódulo de `handoff_tx` vía `#[path]`.
use super::*;

fn open() -> Connection {
    crate::db::open(std::path::Path::new(":memory:")).unwrap()
}

fn input(project: &str, thread: &str, ceilings: &[&str]) -> StartHandoffInput {
    StartHandoffInput {
        project: project.into(), logical_thread: thread.into(), from_provider: "claude".into(),
        to_provider: "codex".into(), checkout: project.into(), ceilings: ceilings.iter().map(|c| c.to_string()).collect(),
    }
}

fn rows(conn: &Connection) -> Vec<(i64, String, String, i64, Option<String>)> {
    let mut q = conn.prepare("SELECT id,project,state,origin_stopped,checkpoint_json FROM handoff_transactions ORDER BY id").unwrap();
    q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).unwrap()
        .collect::<rusqlite::Result<_>>().unwrap()
}

/// Defecto D4 (rojo→verde): el checkpoint durable se llama `checkpoint_json` y lo consume el
/// destino; un texto que no es JSON no puede habilitar `checkpoint_ready`.
#[test]
fn checkpoint_must_be_valid_json_and_failure_leaves_state_intact() {
    let conn = open();
    crate::db::create_session(&conn, "/repo/a", "claude", "hilo", &["origen"]).unwrap();
    let tx = request_handoff(&conn, "/repo/a", input("/repo/a", "hilo", &["full"])).unwrap();
    advance_handoff(&conn, tx.id, "stopping_origin", None, None).unwrap();
    let before = rows(&conn);
    for bad in ["no es json", "{\"sha\":", "   "] {
        assert!(advance_handoff(&conn, tx.id, "checkpoint_ready", Some(true), Some(bad)).is_err(), "{bad:?}");
        assert_eq!(rows(&conn), before, "un checkpoint rechazado no deja origin_stopped ni texto a medias");
    }
    let ok = advance_handoff(&conn, tx.id, "checkpoint_ready", Some(true), Some(r#"{"sha":"abc"}"#)).unwrap();
    assert_eq!(ok.checkpoint_json.as_deref(), Some(r#"{"sha":"abc"}"#));
}

#[test]
fn handoffs_are_isolated_between_projects() {
    let conn = open();
    let a = crate::db::create_session(&conn, "/repo/a", "claude", "hilo", &["xavi"]).unwrap();
    let b = crate::db::create_session(&conn, "/repo/b", "claude", "hilo", &["iniesta"]).unwrap();
    conn.execute("INSERT INTO session_permission_modes VALUES(?1,'readonly'),(?2,'full')", params![b.id, a.id]).unwrap();

    // Mismo hilo lógico en A y B: cada relevo activo es independiente.
    let in_a = request_handoff(&conn, "/repo/a", input("/repo/a", "hilo", &["full"])).unwrap();
    let in_b = request_handoff(&conn, "/repo/b", input("/repo/b", "hilo", &["full"])).unwrap();
    assert_eq!((in_a.project.as_str(), in_b.project.as_str()), ("/repo/a", "/repo/b"));
    // El techo de B (solo lectura) no se mezcla en A, ni el de A eleva B.
    assert_eq!((in_a.permission_ceiling.as_str(), in_b.permission_ceiling.as_str()), ("full", "read_only"));
    // Un id local de sesión de B nombrado desde A no aporta permisos: cae a solo lectura.
    let cross = request_handoff(&conn, "/repo/a", input("/repo/a", &format!("c{}", b.id), &["full"])).unwrap();
    assert_eq!(cross.permission_ceiling, "read_only");
    assert!(source_sessions(&conn, "/repo/a", &format!("session:{}", b.id)).unwrap().is_empty());

    // El proyecto registrado es el resuelto por el backend, no el que declara el cliente.
    let spoof = request_handoff(&conn, "/repo/a", input("/repo/b", "otro", &["ask"])).unwrap();
    assert_eq!(spoof.project, "/repo/a");

    // Avanzar A no altera B.
    advance_handoff(&conn, in_a.id, "aborted", None, None).unwrap();
    assert_eq!(read_tx(&conn, in_b.id).unwrap().state, "requested");
}

#[test]
fn duplicate_retries_and_failures_never_half_apply() {
    let conn = open();
    crate::db::create_session(&conn, "/repo/a", "claude", "hilo", &["xavi"]).unwrap();
    let tx = request_handoff(&conn, "/repo/a", input("/repo/a", "hilo", &["full"])).unwrap();
    // Reintento duplicado de la solicitud: rechazado sin segunda fila.
    assert!(request_handoff(&conn, "/repo/a", input("/repo/a", " hilo ", &["full"])).unwrap_err().contains("handoff_already_active"));
    assert_eq!(rows(&conn).len(), 1);

    advance_handoff(&conn, tx.id, "stopping_origin", None, None).unwrap();
    let before = rows(&conn);
    // Reintento de la misma transición, salto de estados y estado inventado: sin cambios.
    for (next, stopped, cp) in [
        ("stopping_origin", None, None),
        ("transferring", Some(true), Some(r#"{"sha":"a"}"#)),
        ("inventado", None, None),
        ("checkpoint_ready", Some(true), None),
        ("checkpoint_ready", None, Some(r#"{"sha":"a"}"#)),
    ] {
        assert!(advance_handoff(&conn, tx.id, next, stopped, cp).is_err(), "{next}");
        assert_eq!(rows(&conn), before, "{next} no deja estado parcial");
    }
    // Kill-switch: no avanza, pero sí permite abortar.
    crate::automation::set_global_paused(&conn, true).unwrap();
    assert!(advance_handoff(&conn, tx.id, "checkpoint_ready", Some(true), Some("{}")).unwrap_err().contains("automation_global_paused"));
    assert_eq!(rows(&conn), before);
    assert!(request_handoff(&conn, "/repo/a", input("/repo/a", "otro", &["ask"])).is_err());
    let aborted = advance_handoff(&conn, tx.id, "aborted", None, None).unwrap();
    assert_eq!(aborted.state, "aborted");
    // Estado terminal: reintentos rechazados y se puede abrir un relevo nuevo para el hilo.
    assert!(advance_handoff(&conn, tx.id, "aborted", None, None).is_err());
    crate::automation::set_global_paused(&conn, false).unwrap();
    assert!(request_handoff(&conn, "/repo/a", input("/repo/a", "hilo", &["full"])).is_ok());
    // Validación de límites.
    assert!(request_handoff(&conn, "/repo/a", input("/repo/a", "   ", &["full"])).is_err());
    assert!(request_handoff(&conn, "/repo/a", input("/repo/a", "x", &["root"])).is_err());
    assert!(advance_handoff(&conn, 9999, "aborted", None, None).is_err());
}
