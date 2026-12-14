//! H1/B-05 y frontera A/B de los comandos de integraciones: la ruta del proyecto se valida
//! en disco sin retener `state.db` y ninguna acción de A se lista ni se reanuda desde B.
use std::path::{Path, PathBuf};

use super::*;
use crate::workspace::lock_free_during_io;

fn temp_root(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-v41-ops-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(dir.join("alfa")).unwrap();
    std::fs::create_dir_all(dir.join("beta")).unwrap();
    crate::paths::canonical(&dir).unwrap()
}

#[test]
fn h1_integration_commands_validate_the_project_without_holding_the_db_lock() {
    let root = temp_root("scope");
    let conn = db::open(Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
    let db = Mutex::new(conn);
    let alfa = crate::paths::to_string(&root.join("alfa"));
    let (project, free) = lock_free_during_io(&db, || project_scope(&db, &alfa), |_| {});
    assert_eq!(project.unwrap(), alfa);
    assert!(!free.is_empty() && free.iter().all(|f| *f), "integraciones retuvo state.db durante E/S: {free:?}");
    assert!(project_scope(&db, "/etc").is_err());
    assert!(project_scope(&db, &crate::paths::to_string(&root.join("../fuera"))).is_err());
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn ab_actions_of_one_project_are_never_listed_or_resumed_from_another() {
    let conn = db::open(Path::new(":memory:")).unwrap();
    conn.execute_batch(
        "INSERT INTO automation_roots(root_id, project, incident_key, objective, policy, status)
           VALUES('root-a', '/a', 'encargo:1', 'obj', 'auto_bounded', 'active');
         INSERT INTO automation_actions(id, root_id, kind, provider, target_key, head_sha, intent_json, status, encargo_id, operation, idempotency_key)
           VALUES(5, 'root-a', 'external_mutation', 'github', '/a', NULL, '{\"token\":\"no-sale\"}', 'uncertain', 1, 'github.ci', 'k-a');",
    )
    .unwrap();
    let caps: Vec<&'static dyn ExternalCapability> = super::super::registry().collect();
    assert_eq!(list_actions(&conn, &caps, "/a", 50).unwrap().len(), 1);
    assert!(list_actions(&conn, &caps, "/b", 50).unwrap().is_empty());
    let db = Mutex::new(conn);
    let ctx = Context::new(&db, None);
    let error = resume(&ctx, &caps, "/b", 5).unwrap_err();
    assert!(error.contains("no encontrada en este proyecto"), "{error}");
    assert!(review(&ctx, &approval::Approvals::default(), &caps, "/b", 5).is_err());
    assert!(cancel(&ctx, "/b", 1).is_err());
    // La acción de A sigue intacta.
    assert_eq!(db.lock().unwrap().query_row("SELECT status FROM automation_actions WHERE id = 5", [], |r| r.get::<_, String>(0)).unwrap(), "uncertain");
    drop(db);
}
