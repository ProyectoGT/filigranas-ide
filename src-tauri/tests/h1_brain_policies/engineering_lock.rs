//! H1 / B-05: el inventario brownfield lee el repositorio sin retener `state.db`, y solo
//! dentro de un proyecto de la raíz (CA-08). `drop` explícito antes de borrar (Windows).
use std::path::Path;
use std::sync::Mutex;

use super::*;

#[test]
fn h1_brownfield_scan_reads_the_repository_without_holding_the_db_lock() {
    let root = std::env::temp_dir().join(format!("filigranas-h1-eng-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("legacy/.git")).unwrap();
    std::fs::create_dir_all(root.join("legacy/tests")).unwrap();
    std::fs::write(root.join("legacy/README.md"), "# Legacy\n").unwrap();
    std::fs::create_dir_all(root.join("otro")).unwrap();
    let root = crate::paths::canonical(&root).unwrap();
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    crate::db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
    let db = Mutex::new(conn);
    let legacy = crate::paths::to_string(&root.join("legacy"));
    let (inventory, free) = workspace::lock_free_during_io(&db, || scan_brownfield_db(&db, &legacy), |_| {});
    let inventory = inventory.unwrap();
    assert!(!free.is_empty() && free.iter().all(|f| *f), "state.db retenido durante el escaneo: {free:?}");
    assert_eq!(inventory.project, legacy);
    assert_eq!(inventory.detected_test_dirs, ["tests"]);
    assert!(inventory.detected_docs.contains(&"README.md".to_string()));
    // Fuera de la raíz o con travesía: falla cerrado antes de tocar el disco del destino.
    for bad in ["/etc".to_string(), crate::paths::to_string(&root.join("legacy/../../x"))] {
        assert!(scan_brownfield_db(&db, &bad).is_err(), "{bad}");
    }
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}
