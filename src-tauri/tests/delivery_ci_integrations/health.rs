//! H1/B-05, LAR-10 y aislamiento A/B de `health`: la validación del proyecto en disco no
//! retiene `state.db`, la puerta SARIF correlaciona el SHA sin depender de mayúsculas y un
//! SHA no ASCII nunca provoca pánico. Bases y carpetas temporales con `drop` explícito.
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::*;
use crate::workspace::lock_free_during_io;

fn temp_root(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-v41-health-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(dir.join("alfa")).unwrap();
    std::fs::create_dir_all(dir.join("beta")).unwrap();
    crate::paths::canonical(&dir).unwrap()
}

fn shared(root: &Path) -> Mutex<Connection> {
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    crate::db::set_setting(&conn, "root", &crate::paths::to_string(root)).unwrap();
    Mutex::new(conn)
}

#[test]
fn h1_scope_validates_the_project_on_disk_without_holding_the_db_lock() {
    let root = temp_root("scope");
    let db = shared(&root);
    let alfa = crate::paths::to_string(&root.join("alfa"));
    let beta = crate::paths::to_string(&root.join("beta"));
    let id = crate::db::create_session(&db.lock().unwrap(), &alfa, "claude", "", &["xavi"]).unwrap().id;

    let (scoped, free) = lock_free_during_io(&db, || scope(&db, &alfa, Some(id)), |_| {});
    let (project, cwd, task) = scoped.unwrap();
    assert_eq!((project.as_str(), task), (alfa.as_str(), None));
    assert!(!cwd.is_empty());
    assert!(!free.is_empty() && free.iter().all(|f| *f), "scope retuvo state.db durante E/S: {free:?}");

    let (stored, free) = lock_free_during_io(&db, || stored_scope_db(&db, &alfa, Some(id)), |_| {});
    assert_eq!(stored.unwrap().1.unwrap().id, id);
    assert!(!free.is_empty() && free.iter().all(|f| *f), "stored_scope retuvo state.db durante E/S: {free:?}");

    // A/B: la sesión de A nunca abre evidencias de B, ni al revés.
    assert!(scope(&db, &beta, Some(id)).is_err());
    assert!(stored_scope_db(&db, &beta, Some(id)).is_err());
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}

fn sarif(revision: &str) -> String {
    json!({
        "version": "2.1.0",
        "runs": [{
            "tool": { "driver": { "name": "Semgrep", "version": "1.0.0" } },
            "versionControlProvenance": [{ "revisionId": revision }],
            "results": [{
                "ruleId": "sec.rule",
                "level": "error",
                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "src/lib.rs" }, "region": { "startLine": 3 } } }]
            }]
        }]
    })
    .to_string()
}

#[test]
fn lar10_gate_correlates_the_sha_regardless_of_case() {
    let sha = "abcdef0123456789abcdef0123456789abcdef01";
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    tests_import_sarif_for_gate(&conn, "a", &sarif(&sha.to_ascii_uppercase())).unwrap();
    for head in [sha.to_string(), sha.to_ascii_uppercase()] {
        let gate = gate_summary(&conn, "a", None, &head).unwrap();
        assert!(gate.blocking, "un error SARIF en {head} no bloqueó la puerta: {}", gate.detail);
        assert_eq!(gate.matching_runs, 1);
    }
    // A/B: el hallazgo de A no bloquea ni certifica a B.
    let other = gate_summary(&conn, "b", None, sha).unwrap();
    assert!(!other.blocking);
    assert_eq!((other.matching_runs, other.stale_runs), (0, 0));
    drop(conn);
}

#[test]
fn lar10_gate_never_panics_on_a_non_ascii_sha() {
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    let gate = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| gate_summary(&conn, "a", None, "ñññññññ").unwrap()));
    let gate = gate.expect("gate_summary entró en pánico con un SHA no ASCII");
    assert!(!gate.blocking);
    assert_eq!(gate.matching_runs, 0);
    drop(conn);
}
