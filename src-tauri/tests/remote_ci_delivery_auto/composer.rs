//! CA-04 / CA-08: el compositor no mezcla el estado de otro proyecto.
use super::*;

#[test]
fn composer_snapshot_ignores_a_task_of_another_project() {
    let conn = db::open(Path::new(":memory:")).unwrap();
    conn.execute("INSERT INTO tasks(project,title,goal,criteria,priority,risk,status) VALUES('/b','secreto de B','g','c','normal','low','ready')", []).unwrap();
    let task_b = conn.last_insert_rowid();
    let a = snapshot_db(&conn, "/a", None, Some(task_b));
    assert_eq!((a.task_status, a.task_title, a.tasks_ready), (None, None, 0));
    let b = snapshot_db(&conn, "/b", None, Some(task_b));
    assert_eq!(b.task_title.as_deref(), Some("secreto de B"));
    drop(conn);
}
