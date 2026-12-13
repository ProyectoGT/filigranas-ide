//! RF-29 / CA-08: fronteras de rutas compartidas por toda la interfaz.
//!
//! Submódulo de `paths` enlazado con `#[cfg(test)] #[path]`. Cada caso crea y
//! borra su propio directorio temporal.

use super::*;

/// RF-29: `inside` rechaza rutas absolutas ajenas y carpetas hermanas cuyo
/// nombre empieza igual que la raíz; la propia raíz está dentro de su ámbito.
#[test]
fn inside_rejects_foreign_paths_and_prefix_siblings() {
    let dir = std::env::temp_dir().join(format!("filigranas-paths-sec-{}", uuid::Uuid::new_v4()));
    let root = dir.join("projects");
    let sibling = dir.join("projects-2");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::create_dir_all(&sibling).unwrap();
    std::fs::write(dir.join("private.txt"), "fuera\n").unwrap();

    assert!(inside(&root, &root).is_ok(), "la propia raíz está dentro del ámbito");
    let err = inside(&root, &sibling).unwrap_err();
    assert!(err.contains("fuera"), "una carpeta con el mismo prefijo no es la raíz: {err}");
    assert!(inside(&root, &dir.join("private.txt")).is_err());
    assert!(inside(&root, Path::new("/usr/bin")).is_err(), "una ruta absoluta ajena nunca está dentro");
    assert!(inside(&root, &root.join("no-existe.txt")).is_err(), "las rutas inexistentes no se aceptan");
    std::fs::remove_dir_all(&dir).unwrap();
}

/// RF-29: `inside_strict` recorre componente a componente y rechaza también
/// los enlaces simbólicos intermedios, no solo el componente final.
#[cfg(unix)]
#[test]
fn inside_strict_rejects_symlinked_ancestors() {
    let dir = std::env::temp_dir().join(format!("filigranas-paths-anc-{}", uuid::Uuid::new_v4()));
    let root = dir.join("repo");
    std::fs::create_dir_all(root.join("src")).unwrap();
    std::fs::write(root.join("src/real.txt"), "ok\n").unwrap();
    // Un directorio intermedio que es un enlace: escaparía al resolverse.
    std::os::unix::fs::symlink(root.join("src"), root.join("link")).unwrap();
    std::fs::write(dir.join("secret.txt"), "no\n").unwrap();
    std::os::unix::fs::symlink(&dir, root.join("escape")).unwrap();

    assert!(inside_strict(&root, Path::new("link/real.txt")).is_err(), "un ancestro enlazado no se acepta");
    assert!(inside_strict(&root, Path::new("escape/secret.txt")).is_err(), "un ancestro que escapa no se acepta");
    let ok = inside_strict(&root, Path::new("src/real.txt")).unwrap();
    assert_eq!(ok, canonical(&root.join("src/real.txt")).unwrap());
    std::fs::remove_dir_all(&dir).unwrap();
}
