//! RF-29 / CA-08: el nombre de la sesión no puede escapar de la carpeta de
//! worktrees del perfil al construir el checkout aislado.
//!
//! Submódulo de `isolate` enlazado con `#[cfg(test)] #[path]`. Cada caso crea
//! y borra su propio directorio temporal; nunca se abre un perfil del usuario.

use std::path::Path;

use super::*;

fn repo_with_commit(root: &Path) -> PathBuf {
    let project = root.join("proyecto");
    std::fs::create_dir_all(&project).unwrap();
    git(&project, &["init", "-q", "-b", "main"]).unwrap();
    git(&project, &["config", "core.autocrlf", "false"]).unwrap();
    std::fs::write(project.join("a.txt"), "base\n").unwrap();
    git(&project, &["add", "a.txt"]).unwrap();
    git(&project, &["-c", "user.name=Prueba", "-c", "user.email=test@example.invalid", "commit", "-qm", "base"]).unwrap();
    project
}

/// RF-29: `create` monta `{nombre}-{token}` en la ruta del worktree. El nombre
/// llega de fuera del módulo (motor o nombre de sesión), así que debe ser una
/// sola componente segura: `../`, separadores y rutas absolutas se rechazan en
/// lugar de crear el worktree fuera de la carpeta de datos del perfil.
#[test]
fn create_rejects_worktree_names_that_escape_the_profile() {
    let root = std::env::temp_dir().join(format!("filigranas-iso-sec-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let project = repo_with_commit(&root);
    let data = root.join("datos");
    let absolute = root.join("escape-abs").to_string_lossy().into_owned();

    for evil in [
        "../../escape",
        absolute.as_str(),
        "sub/dir",
        "..",
        ".",
        "",
        "-opción",
    ] {
        let result = create(&data, &project, evil, 1);
        assert!(result.is_err(), "el nombre {evil:?} no debe crear un worktree");
    }
    // Ninguna forma ha creado nada fuera de la carpeta de worktrees del perfil.
    assert!(!root.join("escape-1").exists());
    assert!(!root.join("escape-abs-1").exists());
    assert!(!data.join("escape").exists());
    assert!(!data.join("sub").exists());

    // Los nombres legítimos (espacios, Unicode) siguen funcionando dentro del perfil.
    let ok = create(&data, &project, "sesión 1", 7).unwrap().unwrap();
    let wt = Path::new(&ok.worktree);
    assert!(wt.starts_with(&data), "el worktree debe quedar dentro de {data:?}: {}", ok.worktree);
    assert!(wt.is_dir());
    std::fs::remove_dir_all(&root).unwrap();
}

/// El token acompaña al nombre en la ruta y en la rama: la misma componente
/// segura, aunque hoy todos los llamadores pasen un uuid o un id de sesión.
#[test]
fn create_rejects_worktree_tokens_that_escape_the_profile() {
    let root = std::env::temp_dir().join(format!("filigranas-iso-tok-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let project = repo_with_commit(&root);
    let data = root.join("datos");

    for evil in ["../13", "x/y"] {
        let result = create(&data, &project, "sesión", evil);
        assert!(result.is_err(), "el token {evil:?} no debe crear un worktree");
    }
    assert!(!data.join("sesión-13").exists());
    let ok = create(&data, &project, "sesión", 13).unwrap().unwrap();
    assert!(Path::new(&ok.worktree).starts_with(&data));
    assert!(ok.branch.ends_with("-13"));
    std::fs::remove_dir_all(&root).unwrap();
}
