//! RF-18 / LAR-05, LAR-CA-08: comprobar el objeto Git creado tras el commit.
//!
//! Un hook `pre-commit` que reescribe el contenido preparado (lint-staged,
//! formateadores) produce un commit cuyo árbol no coincide con el índice
//! revisado. Ese resultado no se declara éxito total: el commit queda creado
//! y visible, el plan se detiene y el usuario lo revisa antes de seguir.

use std::path::PathBuf;

use super::*;

fn c(message: &str, files: &[&str]) -> Commit {
    Commit { message: message.into(), files: files.iter().map(|f| f.to_string()).collect() }
}

fn repo_fixture(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-rf18-larry-{name}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "t@t.invalid"],
        &["config", "user.name", "t"],
        &["config", "commit.gpgsign", "false"],
        &["commit", "-qm", "inicio", "--allow-empty"],
    ] {
        git(&dir, args).unwrap();
    }
    std::fs::write(dir.join("a.rs"), "a\n").unwrap();
    git(&dir, &["add", "."]).unwrap();
    git(&dir, &["commit", "-qm", "base"]).unwrap();
    dir
}

#[test]
fn sin_hooks_el_objeto_creado_coincide_exactamente_con_lo_preparado() {
    let dir = repo_fixture("sin-hooks");
    std::fs::write(dir.join("a.rs"), "a\nb\n").unwrap();
    std::fs::write(dir.join("b.md"), "b\n").unwrap();
    // Control de falsos positivos: la verificación del árbol no bloquea el flujo normal.
    let out = commit(&dir, &[c("fix: corrige a", &["a.rs"]), c("docs: b", &["b.md"])]).unwrap();
    assert_eq!(out.stopped, None);
    assert_eq!(out.created.len(), 2);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[cfg(unix)]
#[test]
fn un_hook_que_reescribe_lo_preparado_no_se_declara_exito_total() {
    let dir = repo_fixture("hook-rewrite");
    // El hook «formatea» a.rs durante el commit y lo vuelve a preparar: el árbol
    // del commit difiere del índice revisado y el árbol de trabajo queda limpio.
    let hook = dir.join(".git/hooks/pre-commit");
    std::fs::write(&hook, "#!/bin/sh\necho 'linea del hook' >> a.rs\ngit add a.rs\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();

    std::fs::write(dir.join("a.rs"), "a\nb\n").unwrap();
    std::fs::write(dir.join("b.md"), "b\n").unwrap();
    let out = commit(&dir, &[c("fix: corrige a", &["a.rs"]), c("docs: b", &["b.md"])]).unwrap();

    // El primer commit quedó creado, pero el plan se detiene en el primer problema.
    assert_eq!(out.created.len(), 1, "no se declara éxito total: {:?}", out.stopped);
    let stopped = out.stopped.expect("un hook que reescribe el índice debe ser visible");
    assert!(stopped.contains("reescribió"), "{stopped}");
    assert!(stopped.contains("a.rs"), "el mensaje nombra lo reescrito: {stopped}");

    // El commit existe en Git con el contenido reescrito y es revisable.
    let subject = String::from_utf8(git(&dir, &["log", "-1", "--format=%s"]).unwrap()).unwrap();
    assert_eq!(subject.trim(), "fix: corrige a");
    let content = std::fs::read_to_string(dir.join("a.rs")).unwrap();
    assert!(content.contains("linea del hook"));

    // b.md no se llega a commitear: queda pendiente y visible en el árbol.
    let log = String::from_utf8(git(&dir, &["log", "--format=%s", "-2"]).unwrap()).unwrap();
    assert_eq!(log, "fix: corrige a\nbase\n");
    let status = String::from_utf8(git(&dir, &["status", "--porcelain"]).unwrap()).unwrap();
    assert!(status.contains("b.md"), "el trabajo pendiente queda visible: {status}");
    std::fs::remove_dir_all(&dir).unwrap();
}
