//! RF-17 / CA-04 / CA-08: frontera de archivos — raíces por sesión, límites
//! exactos, aislamiento A/B y escrituras atómicas.
//!
//! Los comandos IPC (`read_text`, `write_text`, `list_dir`, `scoped_read_text`,
//! `scoped_write_text`) requieren `AppHandle` y quedan N/V; aquí se ejercita su
//! lógica residente (`root_for`, `resolve_scoped_file`, `read_file`,
//! `write_file_versioned`) con SQLite y carpetas temporales aisladas.

use std::path::{Path, PathBuf};

use super::*;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-nucleo-files-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    crate::paths::canonical(&dir).unwrap()
}

/// `AppState` real sobre una base temporal; gemela del helper de
/// `updates` (solo son distintos módulos de prueba).
fn app_state(dir: &Path) -> crate::AppState {
    let conn = crate::db::open(&dir.join("profile.db")).unwrap();
    let permissions = crate::autoapprove::Modes::load(&conn);
    crate::AppState {
        db: std::sync::Mutex::new(conn),
        db_read: crate::db::DbReadPool::new(dir.join("profile.db"), 1),
        watcher: std::sync::Mutex::new(None),
        project_watcher: std::sync::Mutex::new(None),
        ptys: Default::default(),
        services: Default::default(),
        github_login: Default::default(),
        codex: Default::default(),
        claude: Default::default(),
        acp: Default::default(),
        tracker: Default::default(),
        publication: Default::default(),
        approvals: Default::default(),
        permissions,
        sysmon: Default::default(),
        jev_gate: Default::default(),
        flow_dispatch: Default::default(),
        chat_gate: Default::default(),
        dispatch_gate: Default::default(),
        _profile_lock: None,
    }
}

#[test]
fn session_roots_are_scoped_and_unknown_sessions_fail_closed() {
    let dir = temp_dir("roots");
    let state = app_state(&dir);
    {
        let conn = state.db.lock().unwrap();
        crate::db::set_setting(&conn, "root", &crate::paths::to_string(&dir)).unwrap();
        conn.execute(
            "INSERT INTO sessions(id, project, engine, name, provider_session, worktree)
             VALUES (1, '/p', 'codex', 's', 'ps', ?1)",
            [crate::paths::to_string(&dir.join("wt"))],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO sessions(id, project, engine, name, provider_session)
             VALUES (2, '/p', 'codex', 's2', 'ps2')",
            [],
        )
        .unwrap();
    }
    assert_eq!(root_for(&state, None, &dir).unwrap(), dir);
    assert_eq!(root_for(&state, Some(1), &dir).unwrap(), dir.join("wt"), "la sesión aislada delimita su propia raíz");
    assert_eq!(root_for(&state, Some(2), &dir).unwrap_err(), "la sesión no tiene rama propia");
    assert_eq!(root_for(&state, Some(99), &dir).unwrap_err(), "la sesión no existe");

    // Windows no permite borrar archivos abiertos: la base y el cerrojo viven
    // dentro de `dir`, así que el estado cae antes de limpiar.
    drop(state);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[cfg(unix)]
#[test]
fn scoped_paths_isolate_projects_and_block_cross_leaks() {
    let root = temp_dir("ab");
    let a = root.join("a");
    let b = root.join("b");
    for repo in [&a, &b] {
        std::fs::create_dir_all(repo.join(".git")).unwrap();
    }
    std::fs::write(a.join("notes.txt"), "notas de A").unwrap();
    std::fs::write(b.join("notes.txt"), "notas de B").unwrap();
    std::fs::write(b.join("secret.txt"), "secreto de B").unwrap();
    // Fugas A→B intentadas desde dentro del repositorio de A.
    std::os::unix::fs::symlink(b.join("secret.txt"), a.join("peek.txt")).unwrap();
    std::os::unix::fs::symlink(&b, a.join("twin")).unwrap();

    let conn = crate::db::open(&root.join("scoped.db")).unwrap();
    crate::db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
    let host = crate::db::host_id(&conn).unwrap();
    let ia = crate::project_identity::register(&conn, &crate::paths::to_string(&a)).unwrap();
    let ib = crate::project_identity::register(&conn, &crate::paths::to_string(&b)).unwrap();
    assert_ne!(ia, ib);

    // Cada identidad resuelve solo dentro de su propio repositorio.
    let own = resolve_scoped_file(&conn, &host, &ia, ContextKey::General {}, "notes.txt").unwrap();
    assert_eq!(read_file(&own).unwrap(), "notas de A");
    let own_b = resolve_scoped_file(&conn, &host, &ib, ContextKey::General {}, "notes.txt").unwrap();
    assert_eq!(read_file(&own_b).unwrap(), "notas de B");

    // El enlace al archivo de B y el directorio enlazado a B no sirven vía A.
    assert!(resolve_scoped_file(&conn, &host, &ia, ContextKey::General {}, "peek.txt").is_err());
    assert!(resolve_scoped_file(&conn, &host, &ia, ContextKey::General {}, "twin/secret.txt").is_err());
    assert!(resolve_scoped_file(&conn, &host, &ia, ContextKey::General {}, "twin").is_err());

    // Host distinto: rechazo con motivo explícito, sin detalles internos.
    let other = uuid::Uuid::new_v4().to_string();
    assert!(resolve_scoped_file(&conn, &other, &ia, ContextKey::General {}, "notes.txt")
        .unwrap_err()
        .contains("host_mismatch"));

    drop(conn);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn archived_project_scoped_files_are_unavailable() {
    let root = temp_dir("arch");
    let repo = root.join("repo");
    std::fs::create_dir_all(repo.join(".git")).unwrap();
    std::fs::write(repo.join("doc.txt"), "trabajo").unwrap();

    let conn = crate::db::open(&root.join("scoped.db")).unwrap();
    crate::db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
    let host = crate::db::host_id(&conn).unwrap();
    let id = crate::project_identity::register(&conn, &crate::paths::to_string(&repo)).unwrap();
    assert!(resolve_scoped_file(&conn, &host, &id, ContextKey::General {}, "doc.txt").is_ok());

    conn.execute("UPDATE projects SET archived = 1 WHERE project_id = ?1", [&id]).unwrap();
    let err = resolve_scoped_file(&conn, &host, &id, ContextKey::General {}, "doc.txt").unwrap_err();
    assert!(err.contains("project_archived"), "motivo inesperado: {err}");
    // Archivar no destruye el trabajo: la carpeta queda intacta.
    assert!(repo.join(".git").is_dir());
    assert_eq!(std::fs::read_to_string(repo.join("doc.txt")).unwrap(), "trabajo");

    drop(conn);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn size_limits_are_exact_at_max_text() {
    let dir = temp_dir("limit");
    let file = dir.join("big.txt");
    std::fs::write(&file, "x".repeat(MAX_TEXT as usize)).unwrap();
    assert_eq!(read_file(&file).unwrap().len(), MAX_TEXT as usize, "el máximo exacto es legible");

    std::fs::write(&file, "x".repeat(MAX_TEXT as usize + 1)).unwrap();
    assert!(read_file(&file).unwrap_err().contains("demasiado grande"));

    std::fs::write(&file, "x".repeat(MAX_TEXT as usize)).unwrap();
    write_file(&file, &"y".repeat(MAX_TEXT as usize)).unwrap();
    assert!(write_file(&file, &"y".repeat(MAX_TEXT as usize + 1))
        .unwrap_err()
        .contains("demasiado grande"), "por encima del máximo no se escribe nada");
    assert_eq!(std::fs::read(&file).unwrap(), vec![b'y'; MAX_TEXT as usize]);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "sin temporales huérfanos");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn versioned_save_fails_closed_when_the_file_vanishes() {
    let dir = temp_dir("gone");
    let file = dir.join("doc.txt");
    std::fs::write(&file, "v1").unwrap();
    let snap = read_file_snapshot(&file).unwrap();

    // El archivo desaparece entre lectura y guardado: el guardado versionado
    // no lo recrea en silencio.
    std::fs::remove_file(&file).unwrap();
    assert!(write_file_versioned(&file, "v2", &snap.sha256).is_err());
    assert!(!file.exists());
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "sin temporales huérfanos");
    std::fs::remove_dir_all(&dir).unwrap();
}
