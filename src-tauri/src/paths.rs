use std::path::{Component, Path, PathBuf};

/// Ruta canónica sin el prefijo `\\?\` de Windows.
pub fn canonical(path: &Path) -> std::io::Result<PathBuf> {
    dunce::canonicalize(path)
}

/// Comprueba que `path` está dentro de `root` (ambas canónicas) y devuelve
/// la ruta canónica. Evita que la interfaz lea fuera de la carpeta elegida.
pub fn inside(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let root = canonical(root).map_err(|e| format!("carpeta raíz no válida: {e}"))?;
    let path = canonical(path).map_err(|e| format!("ruta no válida: {e}"))?;
    if path.starts_with(&root) {
        Ok(path)
    } else {
        Err("ruta fuera de la carpeta de proyectos".into())
    }
}

pub fn to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Resuelve `relative` dentro de `root` rechazando rutas absolutas, `..`,
/// enlaces simbólicos (incluso internos) y junctions/reparse points.
pub fn inside_strict(root: &Path, relative: &Path) -> Result<PathBuf, String> {
    if relative.is_absolute() {
        return Err("la ruta de ámbito debe ser relativa".into());
    }
    let root = canonical(root).map_err(|e| format!("carpeta raíz no válida: {e}"))?;
    let mut current = root.clone();
    let mut saw_normal = false;
    for component in relative.components() {
        match component {
            Component::CurDir => {}
            Component::Normal(part) => {
                saw_normal = true;
                current.push(part);
                let meta = std::fs::symlink_metadata(&current)
                    .map_err(|e| format!("ruta no válida: {e}"))?;
                if meta.file_type().is_symlink() {
                    return Err("enlace simbólico no permitido en ruta de ámbito".into());
                }
            }
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("ruta fuera del ámbito autorizado".into());
            }
        }
    }
    if !saw_normal {
        return Err("ruta relativa vacía".into());
    }
    let resolved = canonical(&current).map_err(|e| format!("ruta no válida: {e}"))?;
    if resolved != current || !resolved.starts_with(&root) {
        return Err("enlace o punto de montaje no permitido en ruta de ámbito".into());
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_parent_traversal() {
        let dir = std::env::temp_dir().join(format!("filigranas-paths-{}", uuid::Uuid::new_v4()));
        let root = dir.join("projects");
        let child = root.join("repo");
        std::fs::create_dir_all(child.join("nested")).unwrap();
        std::fs::write(dir.join("outside.txt"), "outside").unwrap();
        assert!(inside(&root, &root.join("../outside.txt")).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_outside_root() {
        let dir = std::env::temp_dir().join(format!("filigranas-path-link-{}", uuid::Uuid::new_v4()));
        let root = dir.join("projects");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(dir.join("private.txt"), "outside").unwrap();
        std::os::unix::fs::symlink(dir.join("private.txt"), root.join("link.txt")).unwrap();
        assert!(inside(&root, &root.join("link.txt")).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn inside_strict_rejects_internal_and_external_symlinks_and_traversal() {
        let dir = std::env::temp_dir().join(format!("filigranas-path-strict-{}", uuid::Uuid::new_v4()));
        let root = dir.join("repo");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/real.txt"), "ok").unwrap();
        std::fs::write(dir.join("secret.txt"), "no").unwrap();
        std::os::unix::fs::symlink(root.join("src/real.txt"), root.join("src/alias.txt")).unwrap();
        std::os::unix::fs::symlink(dir.join("secret.txt"), root.join("src/escape.txt")).unwrap();

        let ok = inside_strict(&root, Path::new("src/real.txt")).unwrap();
        assert_eq!(ok, canonical(&root.join("src/real.txt")).unwrap());
        assert!(inside_strict(&root, Path::new("src/alias.txt")).is_err());
        assert!(inside_strict(&root, Path::new("src/escape.txt")).is_err());
        assert!(inside_strict(&root, Path::new("../secret.txt")).is_err());
        assert!(inside_strict(&root, &root.join("src/real.txt")).is_err());
        assert!(inside_strict(&root, Path::new(".")).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

/// RF-25 / RF-29 / CA-08: fronteras de seguridad de cambios (`docs/validacion-v41/seguridad-cambios.md`).
#[cfg(test)]
#[path = "../tests/seguridad_cambios_rf25_rf29/paths.rs"]
mod seguridad_cambios;
