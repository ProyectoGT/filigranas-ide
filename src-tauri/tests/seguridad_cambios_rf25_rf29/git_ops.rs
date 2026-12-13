//! RF-25 / RF-29 / CA-08: cambios selectivos, reversión segura y frontera de
//! rutas en las acciones de git que cambian el repositorio.
//!
//! Submódulo de `git_ops` enlazado con `#[cfg(test)] #[path]`. Cada caso crea
//! y borra su propio directorio temporal con un repositorio Git real; nunca
//! se abre un perfil del usuario, ni se crea `.app`, ni se toca la red (los
//! remotos de prueba son carpetas locales).

use std::path::{Path, PathBuf};

use super::*;
use crate::git::git;

/// Repositorio temporal real con un commit base (`a.txt`).
fn repo(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-git-sec-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let p = dir.to_str().unwrap();
    assert!(crate::cli::command("git").args(["init", "-q", "-b", "main"]).current_dir(&dir).status().unwrap().success());
    for args in [
        vec!["config", "user.email", "t@t"],
        vec!["config", "user.name", "t"],
        vec!["config", "core.autocrlf", "false"],
    ] {
        run(p, &args).unwrap();
    }
    std::fs::write(dir.join("a.txt"), "base\n").unwrap();
    run(p, &["add", "."]).unwrap();
    run(p, &["commit", "-qm", "base"]).unwrap();
    dir
}

fn head(dir: &Path) -> String {
    run(dir.to_str().unwrap(), &["rev-parse", "HEAD"]).unwrap()
}

fn staged(dir: &Path) -> String {
    String::from_utf8(git(dir, &["diff", "--cached", "--name-only"]).unwrap()).unwrap().trim().to_string()
}

/// RF-29: el detalle de un commit solo se lee en proyectos registrados bajo la
/// carpeta raíz del perfil. Antes de la corrección `git_commit_detail` usaba la
/// ruta tal cual llegaba y permitía leer el historial de cualquier repositorio
/// del disco.
#[test]
fn commit_detail_only_reads_registered_projects() {
    let parent = std::env::temp_dir().join(format!("filigranas-git-sec-root-{}", uuid::Uuid::new_v4()));
    let (root, insider, outsider) = (parent.join("projects"), parent.join("projects").join("repo"), parent.join("outsider"));
    std::fs::create_dir_all(&insider).unwrap();
    std::fs::create_dir_all(&outsider).unwrap();
    for dir in [&insider, &outsider] {
        let p = dir.to_str().unwrap();
        assert!(crate::cli::command("git").args(["init", "-q", "-b", "main"]).current_dir(dir).status().unwrap().success());
        std::fs::write(dir.join("a.txt"), "base\n").unwrap();
        run(p, &["add", "."]).unwrap();
        run(p, &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]).unwrap();
    }
    let conn = crate::db::open(&parent.join("profile.db")).unwrap();
    crate::db::set_setting(&conn, "root", &crate::paths::to_string(&crate::paths::canonical(&root).unwrap())).unwrap();

    // El proyecto registrado se lee con normalidad.
    let detail = commit_detail_of(&conn, &crate::paths::to_string(&insider), &head(&insider)).unwrap();
    assert!(detail.files.iter().any(|f| f.path == "a.txt"), "{:?}", detail.files);

    // El repositorio ajeno a la carpeta de proyectos se rechaza en la frontera.
    let err = commit_detail_of(&conn, &crate::paths::to_string(&outsider), &head(&outsider)).unwrap_err();
    assert!(err.contains("fuera de la carpeta"), "el motivo debe explicar el rechazo: {err}");
    drop(conn);
    std::fs::remove_dir_all(&parent).unwrap();
}

/// RF-25: deshacer el último commit es selectivo y no destruye trabajo. Solo
/// mueve `HEAD` con `reset --soft`: los cambios del commit vuelven preparados
/// al índice y ni el árbol de trabajo ni los archivos ajenos al commit se tocan.
#[test]
fn undo_last_commit_is_soft_and_preserves_unrelated_work() {
    let dir = repo("undo");
    let base = head(&dir);
    std::fs::write(dir.join("a.txt"), "segunda\n").unwrap();
    run(dir.to_str().unwrap(), &["add", "a.txt"]).unwrap();
    run(dir.to_str().unwrap(), &["commit", "-qm", "segundo"]).unwrap();

    // Trabajo ajeno al commit: modificación sin preparar y archivo nuevo.
    std::fs::write(dir.join("b.txt"), "sin commit\n").unwrap();
    std::fs::write(dir.join("c.txt"), "nuevo\n").unwrap();

    undo_last_commit(&dir).unwrap();
    assert_eq!(head(&dir), base, "HEAD vuelve al commit base");
    assert_eq!(staged(&dir), "a.txt", "el commit deshecho vuelve al índice");
    assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "segunda\n");
    assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "sin commit\n", "el trabajo ajeno sigue en disco");
    assert_eq!(std::fs::read_to_string(dir.join("c.txt")).unwrap(), "nuevo\n");
    std::fs::remove_dir_all(&dir).unwrap();
}

/// RF-25: la reversión se niega a reescribir historia ya publicada y el rechazo
/// no cambia HEAD ni el índice. El remoto es una carpeta local: sin red.
#[test]
fn undo_last_commit_refuses_published_history_without_side_effects() {
    let parent = std::env::temp_dir().join(format!("filigranas-git-sec-pub-{}", uuid::Uuid::new_v4()));
    let dir = parent.join("repo");
    let bare = parent.join("remote.git");
    std::fs::create_dir_all(&dir).unwrap();
    let p = dir.to_str().unwrap();
    assert!(crate::cli::command("git").args(["init", "-q", "-b", "main"]).current_dir(&dir).status().unwrap().success());
    for args in [
        vec!["config", "user.email", "t@t"],
        vec!["config", "user.name", "t"],
        vec!["config", "core.autocrlf", "false"],
    ] {
        run(p, &args).unwrap();
    }
    std::fs::write(dir.join("a.txt"), "base\n").unwrap();
    run(p, &["add", "."]).unwrap();
    run(p, &["commit", "-qm", "base"]).unwrap();
    assert!(crate::cli::command("git").args(["init", "-q", "--bare"]).current_dir(&parent).arg(&bare).status().unwrap().success());
    run(p, &["remote", "add", "origin", bare.to_str().unwrap()]).unwrap();
    run(p, &["push", "-q", "origin", "main"]).unwrap();
    let published = head(&dir);

    let err = undo_last_commit(&dir).unwrap_err();
    assert!(err.contains("ya está en el remoto"), "{err}");
    assert_eq!(head(&dir), published, "el rechazo no mueve HEAD");
    assert_eq!(staged(&dir), "", "el rechazo no toca el índice");
    std::fs::remove_dir_all(&parent).unwrap();
}

/// RF-29: preparar y sacar de preparación rechazan rutas que se salen del
/// repositorio (`..`, rutas absolutas) y la validación es todo-o-nada: si una
/// ruta es inválida, no se prepara ninguna.
#[test]
fn stage_and_unstage_reject_escapes_without_touching_the_index() {
    let dir = repo("paths");
    let p = dir.to_str().unwrap();
    std::fs::write(dir.join("b.txt"), "nueva\n").unwrap();
    // Fuera del repositorio, un nivel arriba, con nombre único del propio caso.
    let outside = dir.parent().unwrap().join(format!("filigranas-outside-{}.txt", uuid::Uuid::new_v4()));
    std::fs::write(&outside, "fuera\n").unwrap();

    for bad in [
        vec!["../outside.txt".to_string()],
        vec![crate::paths::to_string(&outside)],
        vec![String::new()],
        vec!["b.txt".into(), "../outside.txt".into()],
    ] {
        assert!(stage_paths(&dir, &bad).is_err(), "stage no acepta {bad:?}");
        assert_eq!(staged(&dir), "", "nada se prepara cuando una ruta es inválida: {bad:?}");
        assert!(unstage_paths(&dir, &bad).is_err(), "unstage no acepta {bad:?}");
    }

    // La selección válida sigue funcionando y solo prepara lo pedido.
    stage_paths(&dir, &["b.txt".into()]).unwrap();
    assert_eq!(staged(&dir), "b.txt");
    unstage_paths(&dir, &["b.txt".into()]).unwrap();
    assert_eq!(staged(&dir), "");
    assert_eq!(std::fs::read_to_string(&outside).unwrap(), "fuera\n");
    assert!(run(p, &["show", ":b.txt"]).is_err(), "b.txt solo existía en disco");
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::remove_file(&outside).unwrap();
}

/// RF-25: el commit se niega con marcas de conflicto sin preparar y sin corromper
/// el índice; el resto del trabajo queda intacto para corregir y reintentar.
#[test]
fn commit_staged_refuses_conflict_markers_and_keeps_the_index_intact() {
    let dir = repo("conflict");
    let p = dir.to_str().unwrap();
    std::fs::write(dir.join("conf.txt"), "uno\n<<<<<<< HEAD\nbase\n=======\notra\n>>>>>>> rama\n").unwrap();
    std::fs::write(dir.join("limpio.txt"), "ok\n").unwrap();
    stage_paths(&dir, &["conf.txt".into(), "limpio.txt".into()]).unwrap();
    let before = head(&dir);

    let err = commit_staged_in(&dir, "feat: conflicto").unwrap_err();
    assert!(
        err.contains("--check") || err.contains("conflict marker") || err.contains("leftover"),
        "la comprobación previa al commit es la que rechaza: {err}"
    );
    assert_eq!(head(&dir), before, "no se crea ningún commit");
    let staged_now = staged(&dir);
    assert!(staged_now.contains("conf.txt") && staged_now.contains("limpio.txt"), "el índice conserva lo preparado: {staged_now}");

    // Corregir el archivo y reintentar sí publica los dos archivos preparados.
    std::fs::write(dir.join("conf.txt"), "uno\nresuelto\n").unwrap();
    stage_paths(&dir, &["conf.txt".into()]).unwrap();
    let oid = commit_staged_in(&dir, "feat: resuelto").unwrap();
    assert_eq!(oid.len(), 40);
    let names = run(p, &["show", "--name-only", "--format=", "HEAD"]).unwrap();
    assert!(names.contains("conf.txt") && names.contains("limpio.txt"), "{names}");
    std::fs::remove_dir_all(&dir).unwrap();
}
