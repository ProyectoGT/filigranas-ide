//! CA-04 / CA-08 / H1: frontera de proyecto y validación de la cola de turnos.
use super::*;

fn conn() -> Connection { crate::db::open(std::path::Path::new(":memory:")).unwrap() }

#[test]
fn queued_turn_without_text_or_blocks_is_rejected() {
    let conn = conn();
    let s = crate::db::create_session(&conn, "/a", "claude", "A", &["A"]).unwrap().id;
    for empty in ["", "   ", "\n\t"] {
        let e = enqueue_queued_row(&conn, "/a", s, None, "claude", empty, None, None).unwrap_err();
        assert!(e.contains("vacío"), "{e}");
    }
    let e = enqueue_queued_row(&conn, "/a", s, None, "claude", " ", None, Some("[]")).unwrap_err();
    assert!(e.contains("vacío"), "{e}");
    // Solo bloques (p. ej. una imagen) sigue siendo válido.
    enqueue_queued_row(&conn, "/a", s, None, "claude", "", None, Some(r#"[{"type":"text","text":"hola"}]"#)).unwrap();
    assert_eq!(list_queued(&conn, "/a", Some(s)).unwrap().len(), 1, "los rechazos no dejan filas");
    drop(conn);
}

#[test]
fn queued_prompt_has_a_size_cap_on_enqueue_and_edit() {
    let conn = conn();
    let s = crate::db::create_session(&conn, "/a", "claude", "A", &["A"]).unwrap().id;
    let huge = "x".repeat(MAX_QUEUED_PROMPT_BYTES + 1);
    assert!(enqueue_queued_row(&conn, "/a", s, None, "claude", &huge, None, None).unwrap_err().contains("demasiado largo"));
    let run = enqueue_queued_row(&conn, "/a", s, None, "claude", "corto", None, None).unwrap();
    assert!(edit_queued(&conn, "/a", run, &huge, None, None).unwrap_err().contains("demasiado largo"));
    assert_eq!(list_queued(&conn, "/a", None).unwrap()[0].prompt, "corto");
    drop(conn);
}

#[test]
fn queue_operations_never_cross_projects() {
    let conn = conn();
    let a = crate::db::create_session(&conn, "/a", "claude", "A", &["A"]).unwrap().id;
    let b = crate::db::create_session(&conn, "/b", "claude", "B", &["B"]).unwrap().id;
    assert!(enqueue_queued_row(&conn, "/a", b, None, "claude", "ajeno", None, None).is_err(), "sesión de B desde A");
    let run_b = enqueue_queued_row(&conn, "/b", b, None, "claude", "de B", None, None).unwrap();
    let run_a = enqueue_queued_row(&conn, "/a", a, None, "claude", "de A", None, None).unwrap();
    assert!(list_queued(&conn, "/a", Some(b)).unwrap().is_empty());
    assert_eq!(list_queued(&conn, "/a", None).unwrap().iter().map(|i| i.id).collect::<Vec<_>>(), [run_a]);
    assert!(edit_queued(&conn, "/a", run_b, "pisado", None, None).is_err());
    assert!(set_queued_paused(&conn, "/a", run_b, true).is_err());
    assert!(reorder_queued(&conn, "/a", &[run_a, run_b]).is_err());
    assert!(cancel_open_run(&conn, "/a", run_b).is_err());
    let b_item = &list_queued(&conn, "/b", None).unwrap()[0];
    assert_eq!((b_item.prompt.as_str(), b_item.outcome.as_str(), b_item.queue_order), ("de B", "queued", 1));
    // Pausar es idempotente solo en su sentido: pausar dos veces falla sin cambiar el estado.
    set_queued_paused(&conn, "/a", run_a, true).unwrap();
    assert!(set_queued_paused(&conn, "/a", run_a, true).is_err());
    assert_eq!(list_queued(&conn, "/a", None).unwrap()[0].outcome, "paused");
    drop(conn);
}
