//! RF-02 / CA-04 / CA-08: descubrimiento, autorización de rutas y aislamiento
//! A/B entre proyectos.
//!
//! `get_workspace`, `set_root`, `set_archived`, `move_project`,
//! `create_project` y `project_clone` requieren `AppHandle`/`State` y quedan
//! N/V; aquí se prueba su lógica residencial (`scan`, `project_path`,
//! `is_discovered_project`, `load`, `auto_group`, `clone_target`) con bases y
//! carpetas temporales aisladas.

use std::path::{Path, PathBuf};

use super::*;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-nucleo-ws-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    crate::paths::canonical(&dir).unwrap()
}

fn repo(path: &Path) -> PathBuf {
    std::fs::create_dir_all(path.join(".git")).unwrap();
    path.to_path_buf()
}

#[test]
fn project_path_rejects_escapes_depth_and_unlisted_candidates() {
    let root = temp_dir("authz");
    repo(&root.join("repo"));
    repo(&root.join("cat/nested"));
    std::fs::create_dir_all(root.join("cat/plain")).unwrap();
    std::fs::create_dir_all(root.join(".hidden/.git")).unwrap();
    std::fs::create_dir_all(root.join("wt/inside/.git")).unwrap();
    std::fs::write(root.join("wt/.git"), "gitdir: x").unwrap();
    repo(&root.join("a/b/c/deep"));
    std::fs::create_dir_all(root.join("suelto")).unwrap();

    let conn = db::open(Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &paths::to_string(&root)).unwrap();

    let ok = |p: &str| project_path(&conn, p).is_ok();
    let bad = |p: &str| project_path(&conn, p).is_err();
    assert!(ok(&paths::to_string(&root.join("repo"))), "repositorio directo");
    assert!(ok(&paths::to_string(&root.join("cat/nested"))), "repositorio en categoría");
    assert!(ok(&paths::to_string(&root.join("suelto"))), "un hijo directo de la raíz se acepta como antes");
    assert!(bad(&paths::to_string(&root)), "la raíz no es un proyecto");
    assert!(bad("/etc/passwd"), "ruta absoluta fuera del proyecto");
    assert!(bad(&paths::to_string(&root.join(".."))), "travesía fuera de la raíz");
    assert!(bad(&paths::to_string(&root.join("noexiste"))), "la ruta debe existir");
    assert!(bad(&paths::to_string(&root.join("cat/plain"))), "anidado sin repositorio");
    assert!(bad(&paths::to_string(&root.join(".hidden/.git"))), "categoría oculta");
    assert!(bad(&paths::to_string(&root.join("wt/inside"))), "dentro de un worktree enlazado");
    assert!(bad(&paths::to_string(&root.join("a/b/c/deep"))), "más profundo que el descubrimiento");

    drop(conn);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn archiving_hides_without_destroying_work_and_preserves_identity() {
    let root = temp_dir("arch");
    let repo_path = repo(&root.join("repo"));
    std::fs::write(repo_path.join("README.md"), "trabajo real").unwrap();

    let conn = db::open(Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &paths::to_string(&root)).unwrap();
    let first = load(&conn).unwrap();
    assert_eq!(first.projects.len(), 1);
    let project = &first.projects[0];
    assert!(!project.archived);
    let identity = project.project_id.clone();

    // Archivar: la misma UPSERT de `set_archived`, solo bandera + identidad.
    conn.execute(
        "INSERT INTO projects (path, archived) VALUES (?1, 1)
         ON CONFLICT(path) DO UPDATE SET archived = excluded.archived",
        [&project.path],
    )
    .unwrap();
    let second = load(&conn).unwrap();
    assert!(second.projects[0].archived, "archivar oculta de la lista activa");
    assert_eq!(second.projects[0].project_id, identity, "la identidad no cambia");

    // Archivar jamás toca el disco: el repositorio sigue intacto.
    assert!(repo_path.join(".git").is_dir());
    assert_eq!(std::fs::read(repo_path.join("README.md")).unwrap(), b"trabajo real");

    // Reactivar (A/B/A) restaura el estado sin perder identidad ni metadatos.
    conn.execute(
        "INSERT INTO projects (path, archived) VALUES (?1, 0)
         ON CONFLICT(path) DO UPDATE SET archived = excluded.archived",
        [&project.path],
    )
    .unwrap();
    let third = load(&conn).unwrap();
    assert!(!third.projects[0].archived);
    assert_eq!(third.projects[0].project_id, identity);

    drop(conn);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn manual_grouping_survives_reloads_and_discovery_autogrouping() {
    let root = temp_dir("group");
    repo(&root.join("cliente/app"));

    let conn = db::open(Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &paths::to_string(&root)).unwrap();
    let first = load(&conn).unwrap();
    let project = &first.projects[0];

    // Elección manual del usuario: un grupo propio distinto de la categoría.
    conn.execute("INSERT INTO groups (name, position) VALUES ('mío', 99)", []).unwrap();
    let manual: i64 = conn
        .query_row("SELECT id FROM groups WHERE name = 'mío'", [], |r| r.get(0))
        .unwrap();
    conn.execute("UPDATE projects SET group_id = ?1 WHERE path = ?2", params![manual, &project.path]).unwrap();

    // El redescubrimiento repetido no sobrescribe la elección ni duplica grupos.
    for _ in 0..3 {
        let ws = load(&conn).unwrap();
        assert_eq!(ws.projects[0].group_id, Some(manual), "el agrupado manual se conserva");
        assert!(
            ws.groups.iter().any(|g| g.name == "cliente"),
            "la categoría autogenerada sigue existiendo"
        );
    }
    let categories: i64 = conn
        .query_row("SELECT COUNT(*) FROM groups WHERE name = 'cliente'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(categories, 1, "la autogrupación no duplica la categoría");

    drop(conn);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn sibling_projects_keep_separate_metadata_without_cross_leaks() {
    let root = temp_dir("ab");
    let alfa = repo(&root.join("alfa"));
    let beta = repo(&root.join("beta"));
    std::fs::write(alfa.join("a.txt"), "de alfa").unwrap();
    std::fs::write(beta.join("b.txt"), "de beta").unwrap();

    let conn = db::open(Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &paths::to_string(&root)).unwrap();
    let first = load(&conn).unwrap();
    assert_eq!(first.projects.len(), 2);
    let ids: std::collections::HashMap<_, _> = first
        .projects
        .iter()
        .map(|p| (p.name.clone(), p.project_id.clone()))
        .collect();
    assert_ne!(ids["alfa"], ids["beta"], "identidades separadas por proyecto");

    // Archivar alfa no afecta a beta (aislamiento de metadatos).
    let alfa_path = paths::to_string(&alfa);
    conn.execute(
        "INSERT INTO projects (path, archived) VALUES (?1, 1)
         ON CONFLICT(path) DO UPDATE SET archived = excluded.archived",
        [&alfa_path],
    )
    .unwrap();
    let second = load(&conn).unwrap();
    let alfa_p = second.projects.iter().find(|p| p.name == "alfa").unwrap();
    let beta_p = second.projects.iter().find(|p| p.name == "beta").unwrap();
    assert!(alfa_p.archived);
    assert!(!beta_p.archived, "beta no hereda el estado de alfa");
    assert_eq!(beta_p.project_id, ids["beta"]);

    // La autorización por descubrimiento sigue viendo ambos repositorios reales.
    assert!(is_discovered_project(&root, &alfa));
    assert!(is_discovered_project(&root, &beta));
    assert!(!is_discovered_project(&root, &root.join("noexiste")));

    drop(conn);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn clone_target_bounds_addresses_and_names() {
    let (url, name) = clone_target("ssh://git@host:2222/team/app.git").unwrap();
    assert_eq!((url.as_str(), name.as_str()), ("ssh://git@host:2222/team/app.git", "app"));
    assert_eq!(clone_target("https://gitlab.com/grupo/proyecto.git").unwrap().1, "proyecto");
    for bad in [
        "",
        "   ",
        "-flag",
        "owner/repo/",
        "a/b/c",
        "owner/..",
        "own\ter/repo",
        "ño/repo",
        "https://host/..",
        "https://host/a/.git",
        "git@host:",
        "https://",
        "owner / repo",
    ] {
        assert!(clone_target(bad).is_err(), "debe rechazar {bad:?}");
    }
}
