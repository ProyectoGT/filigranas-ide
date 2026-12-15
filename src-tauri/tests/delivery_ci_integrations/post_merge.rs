//! LAR-10 / H1: la limpieza post-merge solo acepta PRs del propio repositorio, valida el
//! proyecto en disco sin retener `state.db` y solo cuenta sesiones del proyecto que limpia.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::json;

use super::*;
use crate::workspace::lock_free_during_io;

fn merged_json(cross: bool) -> Value {
    json!({
        "number": 11,
        "state": "MERGED",
        "headRefName": "feat/x",
        "baseRefName": "main",
        "headRefOid": "1111111111111111111111111111111111111111",
        "mergedAt": "2026-12-13T10:00:00Z",
        "mergeCommit": { "oid": "2222222222222222222222222222222222222222" },
        "isCrossRepository": cross
    })
}

/// Una PR desde un fork nombra una rama de OTRO repositorio: borrar `origin/<misma rama>`
/// o la rama local homónima eliminaría trabajo ajeno a esa PR.
#[test]
fn lar10_a_fork_pr_never_authorizes_deleting_a_same_named_local_branch() {
    let fork = parse_pr_snapshot(11, &merged_json(true));
    assert!(fork.is_err(), "una PR desde fork no puede habilitar la limpieza de ramas propias");
    assert!(fork.unwrap_err().contains("fork"));
    // Sin el dato no se puede descartar un fork: falla cerrado.
    let mut unknown = merged_json(false);
    unknown.as_object_mut().unwrap().remove("isCrossRepository");
    assert!(parse_pr_snapshot(11, &unknown).is_err());
    // Otra PR distinta de la pedida: estado obsoleto o ajeno.
    assert!(parse_pr_snapshot(12, &merged_json(false)).is_err());

    let own = parse_pr_snapshot(11, &merged_json(false)).unwrap();
    assert_eq!((own.branch.as_str(), own.state.as_str()), ("feat/x", "MERGED"));
    assert_eq!(own.merge_commit_oid.as_deref(), Some("2222222222222222222222222222222222222222"));
}

fn temp_root(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-v41-postmerge-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(dir.join("alfa")).unwrap();
    std::fs::create_dir_all(dir.join("beta")).unwrap();
    crate::paths::canonical(&dir).unwrap()
}

#[test]
fn h1_cleanup_resolves_the_project_without_holding_the_db_lock_and_only_counts_its_sessions() {
    let root = temp_root("scope");
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    crate::db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
    let alfa = crate::paths::to_string(&root.join("alfa"));
    let beta = crate::paths::to_string(&root.join("beta"));
    for (project, name) in [(&alfa, "agente-a"), (&beta, "agente-b")] {
        let id = crate::db::create_session(&conn, project, "claude", "", &[name]).unwrap().id;
        conn.execute("UPDATE sessions SET branch = 'feat/x' WHERE id = ?1", [id]).unwrap();
    }
    let db = Mutex::new(conn);

    let (dir, free) = lock_free_during_io(&db, || project_dir(&db, &alfa), |_| {});
    assert_eq!(dir.unwrap(), alfa);
    assert!(!free.is_empty() && free.iter().all(|f| *f), "la limpieza retuvo state.db durante E/S: {free:?}");
    assert!(project_dir(&db, "/etc").is_err());

    // A/B: una sesión del proyecto B en una rama homónima no bloquea ni se atribuye a A.
    let names = |project: &str| active_sessions_on_branch(&db, project, "feat/x").unwrap();
    let names = names(&alfa);
    assert_eq!(names.len(), 1);
    assert!(!names.iter().any(|n| n.contains("agente-b")), "{names:?}");
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}
