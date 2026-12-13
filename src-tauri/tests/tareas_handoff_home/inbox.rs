//! RF-05 / RF-25 / CA-04 / CA-08: la bandeja no enlaza tareas ni sesiones de trabajo de otro
//! proyecto y su promoción es atómica e idempotente. Submódulo de `inbox` vía `#[path]`.
use super::*;

fn open() -> Connection {
    crate::db::open(std::path::Path::new(":memory:")).unwrap()
}

fn idea(title: &str) -> InboxInput {
    InboxInput { title: title.into(), ..Default::default() }
}

fn work(conn: &Connection, project: &str) -> i64 {
    conn.execute("INSERT INTO work_sessions(project,objective,branch) VALUES(?1,'objetivo','rama')", [project]).unwrap();
    conn.last_insert_rowid()
}

fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap()
}

/// Defecto D2a (rojo→verde): una idea ya promovida en A no puede moverse a B, porque quedaría
/// enlazada (y mostraría el estado) de una tarea de A dentro de la bandeja de B.
#[test]
fn promoted_item_cannot_move_to_another_project() {
    let mut conn = open();
    let item = save(&conn, idea("Caché de diffs"), Some("/repo/a".into())).unwrap();
    let promoted = promote_to_task(&mut conn, item.id, None, Some("criterio"), None).unwrap();

    let moved = save(&conn, InboxInput { id: Some(item.id), ..idea("Caché de diffs") }, Some("/repo/b".into()));
    assert!(moved.is_err(), "una idea promovida en A no puede pasar a B: {moved:?}");
    let still = read_item(&conn, item.id).unwrap();
    assert_eq!((still.project.as_deref(), still.task_id), (Some("/repo/a"), Some(promoted.task_id)));
    assert!(list(&conn, Some("/repo/b"), false, None, None).unwrap().is_empty());
    // La promoción repetida desde B tampoco devuelve la tarea de A como si fuera suya.
    let again = promote_to_task(&mut conn, item.id, Some("/repo/b".into()), None, None).unwrap();
    assert_eq!((again.created, again.item.project.as_deref()), (false, Some("/repo/a")));
    // Editarla sin cambiar de proyecto sigue permitido.
    save(&conn, InboxInput { id: Some(item.id), status: Some("done".into()), ..idea("Hecha") }, Some("/repo/a".into())).unwrap();
}

/// Defecto D2b (rojo→verde): `workId` debe pertenecer al proyecto de la nota.
#[test]
fn work_link_must_belong_to_the_same_project() {
    let conn = open();
    let work_a = work(&conn, "/repo/a");
    let foreign = save(&conn, InboxInput { work_id: Some(work_a), ..idea("cruzada") }, Some("/repo/b".into()));
    assert!(foreign.is_err(), "B no puede enlazar la sesión de trabajo de A: {foreign:?}");
    let transversal = save(&conn, InboxInput { work_id: Some(work_a), ..idea("transversal") }, None);
    assert!(transversal.is_err(), "una nota transversal no se ata a un trabajo de A: {transversal:?}");
    assert!(save(&conn, InboxInput { work_id: Some(9999), ..idea("inexistente") }, Some("/repo/a".into())).is_err());
    assert_eq!(count(&conn, "inbox_items"), 0, "los rechazos no dejan filas");
    let own = save(&conn, InboxInput { work_id: Some(work_a), ..idea("propia") }, Some("/repo/a".into())).unwrap();
    assert_eq!(own.work_id, Some(work_a));
    let hijack = save(&conn, InboxInput { id: Some(own.id), work_id: Some(work(&conn, "/repo/b")), ..idea("propia") }, Some("/repo/a".into()));
    assert!(hijack.is_err());
    assert_eq!(read_item(&conn, own.id).unwrap().work_id, Some(work_a));
}

#[test]
fn listing_and_promotion_respect_project_boundaries_and_limits() {
    let mut conn = open();
    let a = save(&conn, idea("solo A"), Some("/repo/a".into())).unwrap();
    let b = save(&conn, idea("solo B"), Some("/repo/b".into())).unwrap();
    let shared = save(&conn, idea("transversal"), None).unwrap();
    let ids = |project, transversal| list(&conn, Some(project), transversal, None, None).unwrap().into_iter().map(|i| i.id).collect::<Vec<_>>();
    assert!(!ids("/repo/a", true).contains(&b.id));
    assert!(ids("/repo/a", true).contains(&shared.id));
    assert_eq!(ids("/repo/a", false), [a.id]);
    // La búsqueda no escapa de la frontera.
    assert!(list(&conn, Some("/repo/a"), false, None, Some("solo B")).unwrap().is_empty());

    // Límites de entrada.
    assert!(save(&conn, idea(&"x".repeat(241)), None).is_err());
    assert!(save(&conn, idea(&"x".repeat(240)), None).is_ok());
    assert!(save(&conn, InboxInput { priority: Some("máxima".into()), ..idea("p") }, None).is_err());
    assert!(save(&conn, InboxInput { status: Some("borrada".into()), ..idea("s") }, None).is_err());
    assert!(list(&conn, None, true, Some("borrada"), None).is_err());
    assert!(save(&conn, InboxInput { id: Some(9999), ..idea("inexistente") }, None).is_err());
    assert!(delete(&conn, 9999).is_err());

    // Promoción: prioridad inválida no deja tarea ni vínculo; la transversal hereda el proyecto activo.
    assert!(promote_to_task(&mut conn, shared.id, Some("/repo/a".into()), None, Some("máxima")).is_err());
    assert_eq!(count(&conn, "tasks"), 0);
    let first = promote_to_task(&mut conn, shared.id, Some("/repo/a".into()), None, None).unwrap();
    let task_project: String = conn.query_row("SELECT project FROM tasks WHERE id=?1", [first.task_id], |r| r.get(0)).unwrap();
    assert_eq!((task_project.as_str(), first.item.project.as_deref()), ("/repo/a", Some("/repo/a")));
    // Reintento duplicado: idempotente.
    let again = promote_to_task(&mut conn, shared.id, Some("/repo/a".into()), None, None).unwrap();
    assert_eq!((again.created, again.task_id, count(&conn, "tasks")), (false, first.task_id, 1));
    // Promover un elemento de B nunca crea la tarea en A.
    let from_b = promote_to_task(&mut conn, b.id, Some("/repo/a".into()), None, None).unwrap();
    let owner: String = conn.query_row("SELECT project FROM tasks WHERE id=?1", [from_b.task_id], |r| r.get(0)).unwrap();
    assert_eq!(owner, "/repo/b");
}
