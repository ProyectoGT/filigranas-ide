//! H1 / B-05 (L1): el escaneo y la validación de rutas en disco de `workspace` no retienen
//! `state.db`. Determinista: el hilo que hace E/S se detiene justo antes de tocar el disco y
//! este hilo intenta `try_lock` en ese instante. Bases y carpetas temporales; `drop` explícito
//! antes de borrar (Windows, `Os code 32`).
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::*;

fn temp_root(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-h1-ws-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    crate::paths::canonical(&dir).unwrap()
}

fn repo(path: &Path) {
    std::fs::create_dir_all(path.join(".git")).unwrap();
}

fn shared(root: &Path) -> Mutex<Connection> {
    let conn = db::open(Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &paths::to_string(root)).unwrap();
    Mutex::new(conn)
}

#[test]
fn h1_load_scans_the_disk_without_holding_the_db_lock() {
    let root = temp_root("load");
    repo(&root.join("alfa"));
    repo(&root.join("Trabajo/beta"));
    let db = shared(&root);
    let (ws, free) = lock_free_during_io(&db, || load_db(&db), |_| {});
    let ws = ws.unwrap();
    assert!(!free.is_empty(), "el escaneo debe pasar por la sonda de E/S");
    assert!(free.iter().all(|f| *f), "state.db retenido durante el escaneo: {free:?}");
    let names: Vec<_> = ws.projects.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names, ["alfa", "beta"]);
    // Lo que se registra bajo el lock corto sigue siendo estable entre lecturas.
    let again = load_db(&db).unwrap();
    assert_eq!(ws.projects.iter().map(|p| &p.project_id).collect::<Vec<_>>(), again.projects.iter().map(|p| &p.project_id).collect::<Vec<_>>());
    assert_eq!(again.groups.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["Trabajo"]);
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn h1_load_reconfirms_the_root_and_never_registers_projects_of_an_old_root() {
    let (old, new) = (temp_root("old"), temp_root("new"));
    repo(&old.join("viejo"));
    repo(&new.join("nuevo"));
    let db = shared(&old);
    let mut changed = false;
    let new_root = paths::to_string(&new);
    // Mientras se escanea la raíz antigua (sin lock), otro hilo cambia la raíz.
    let (ws, free) = lock_free_during_io(&db, || load_db(&db), |conn| {
        if !changed { db::set_setting(conn, "root", &new_root).unwrap(); changed = true; }
    });
    let ws = ws.unwrap();
    assert!(free.iter().all(|f| *f), "{free:?}");
    assert_eq!(ws.root.as_deref(), Some(new_root.as_str()));
    assert_eq!(ws.projects.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["nuevo"]);
    let conn = db.lock().unwrap();
    let stale: i64 = conn.query_row("SELECT count(*) FROM projects WHERE path=?1", [paths::to_string(&old.join("viejo"))], |r| r.get(0)).unwrap();
    assert_eq!(stale, 0, "un proyecto de la raíz anterior no debe registrarse");
    drop(conn);
    drop(db);
    std::fs::remove_dir_all(&old).unwrap();
    std::fs::remove_dir_all(&new).unwrap();
}

#[test]
fn h1_project_path_validates_on_disk_without_the_lock_and_keeps_its_rules() {
    let root = temp_root("path");
    repo(&root.join("alfa"));
    repo(&root.join("cat/beta"));
    std::fs::create_dir_all(root.join("cat/plain")).unwrap();
    let db = shared(&root);
    let alfa = paths::to_string(&root.join("alfa"));
    let (ok, free) = lock_free_during_io(&db, || project_path_db(&db, &alfa), |_| {});
    assert_eq!(ok.unwrap(), alfa);
    assert!(!free.is_empty() && free.iter().all(|f| *f), "{free:?}");
    for bad in [paths::to_string(&root.join("cat/plain")), paths::to_string(&root), "/etc".into(), paths::to_string(&root.join("../x"))] {
        assert!(project_path_db(&db, &bad).is_err(), "{bad}");
    }
    assert_eq!(project_path_db(&db, &paths::to_string(&root.join("cat/beta"))).unwrap(), project_path(&db.lock().unwrap(), &paths::to_string(&root.join("cat/beta"))).unwrap());
    // Sin raíz configurada falla cerrado.
    let empty = Mutex::new(db::open(Path::new(":memory:")).unwrap());
    assert!(project_path_db(&empty, &alfa).is_err());
    assert!(load_db(&empty).unwrap().projects.is_empty());
    drop(empty);
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn h1_creating_a_project_does_not_hold_the_lock_during_mkdir_and_git_init() {
    let root = temp_root("create");
    let db = shared(&root);
    let (ws, free) = lock_free_during_io(&db, || create_project_db(&db, "nuevo"), |_| {});
    let ws = ws.unwrap();
    assert!(!free.is_empty() && free.iter().all(|f| *f), "{free:?}");
    assert!(ws.projects.iter().any(|p| p.name == "nuevo"));
    assert!(create_project_db(&db, "nuevo").err().unwrap().starts_with("ya existe"));
    for bad in ["", ".oculto", "a/b", "..", "a\\b"] {
        assert!(create_project_db(&db, bad).is_err(), "{bad}");
    }
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}
