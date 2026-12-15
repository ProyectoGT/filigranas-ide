//! CA-04 / CA-08: el chat de un proyecto nunca lee ni cambia sesiones de otro.
use super::*;

#[test]
fn chat_kind_and_history_stay_inside_their_project() {
    let conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let b = db::create_session(&conn, "/b", "claude", "pb", &["B"]).unwrap();
    assert!(validate_session(&conn, "/a", b.id).is_err());
    assert!(save_kind(&conn, "/a", Some(b.id), "direct", vec![]).is_err(), "sesión de B desde A");
    assert!(save_kind(&conn, "/b", Some(b.id), "otro", vec![]).is_err(), "tipo desconocido");
    assert_eq!(db::session(&conn, b.id).unwrap().unwrap().provider_session, "pb", "los rechazos no tocan B");
    save_kind(&conn, "/b", Some(b.id), "direct", vec![json!({ "role": "user", "text": "hola" })]).unwrap();
    // El historial de sesión se indexa por id; `chat_history` valida antes con `validate_session`.
    assert!(archived(&conn, &scope("/a", None)).unwrap().is_empty(), "el PM de A no ve el chat de B");
    assert_eq!(archived(&conn, &scope("/b", Some(b.id))).unwrap().len(), 1);
    drop(conn);
}
