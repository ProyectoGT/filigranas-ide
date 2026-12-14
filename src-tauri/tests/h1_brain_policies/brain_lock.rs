//! H1 / B-05 (L1, `docs/validacion-v41/brain-backend-rf12.md`): `brain_graph` y
//! `brain_memory_links` ya no retienen `state.db` mientras `workspace` escanea el disco o
//! valida la ruta del proyecto. Mismo método determinista que `workspace_lock.rs`.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::*;
use crate::workspace::lock_free_during_io;

fn fixture(tag: &str) -> (PathBuf, Mutex<Connection>, String, String) {
    let root = std::env::temp_dir().join(format!("filigranas-h1-brain-{tag}-{}", uuid::Uuid::new_v4()));
    for name in ["alfa", "beta"] { std::fs::create_dir_all(root.join(name).join(".git")).unwrap(); }
    let root = crate::paths::canonical(&root).unwrap();
    let (a, b) = (crate::paths::to_string(&root.join("alfa")), crate::paths::to_string(&root.join("beta")));
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    crate::db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
    conn.execute("INSERT INTO brain_entries(id,project,kind,title,body,source,share) VALUES
        (1,?1,'decision','ADR alfa','d','acta',0),(2,?1,'fact','Hecho alfa','d','acta',0),
        (3,?2,'decision','ADR beta','d','acta',0),(4,?2,'fact','Hecho beta','d','acta',0)", rusqlite::params![a, b]).unwrap();
    conn.execute("INSERT INTO brain_links(project,from_entry,to_entry,kind,note,created) VALUES
        (?1,1,2,'refina','',1),(?2,3,4,'depende','',1)", rusqlite::params![a, b]).unwrap();
    (root, Mutex::new(conn), a, b)
}

#[test]
fn h1_brain_graph_reads_the_workspace_without_holding_the_db_lock() {
    let (root, db, a, b) = fixture("graph");
    let filter = Filter { project: Some(a.clone()), memory_only: true, ..Filter::default() };
    let (graph, free) = lock_free_during_io(&db, || graph_db(&db, filter), |_| {});
    let graph = graph.unwrap();
    assert!(free.len() >= 2, "ruta del proyecto y escaneo pasan por la sonda: {free:?}");
    assert!(free.iter().all(|f| *f), "state.db retenido durante la E/S de disco: {free:?}");
    // Frontera A/B intacta tras el desacoplamiento.
    assert!(graph.nodes.iter().any(|n| n.key == "m:1") && graph.nodes.iter().any(|n| n.key == "m:2"));
    assert!(!graph.nodes.iter().any(|n| n.project.as_deref() == Some(b.as_str())));
    // Proyecto fuera de la raíz: falla cerrado sin leer nada.
    assert!(graph_db(&db, Filter { project: Some("/etc".into()), ..Filter::default() }).is_err());
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn h1_brain_memory_links_read_the_workspace_without_holding_the_db_lock() {
    let (root, db, a, b) = fixture("links");
    let (links, free) = lock_free_during_io(&db, || crate::brain_links::memory_links_db(&db, Some(a.clone())), |_| {});
    let links = links.unwrap();
    assert!(free.len() >= 2, "{free:?}");
    assert!(free.iter().all(|f| *f), "state.db retenido durante la E/S de disco: {free:?}");
    assert_eq!(links.iter().map(|l| (l.from, l.to)).collect::<Vec<_>>(), [(1, 2)]);
    let all = crate::brain_links::memory_links_db(&db, None).unwrap();
    assert_eq!(all.len(), 2);
    let only_b = crate::brain_links::memory_links_db(&db, Some(b)).unwrap();
    assert_eq!(only_b.iter().map(|l| (l.from, l.to)).collect::<Vec<_>>(), [(3, 4)]);
    assert!(crate::brain_links::memory_links_db(&db, Some("/etc".into())).is_err());
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}
