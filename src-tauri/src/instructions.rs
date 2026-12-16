//! Read-only inventory of instruction sources. IDs are resolved against a fresh
//! allowlist, never interpreted as arbitrary filesystem paths from the UI.
use crate::{capabilities, err, skills, CmdResult};
use rusqlite::Connection;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

const MAX_TEXT: u64 = 512 * 1024;
const MAX_FILES: usize = 2000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    id: String,
    title: String,
    category: String,
    scope: String,
    source: String,
    detail: String,
}

enum Content {
    Embedded(&'static str),
    File {
        root: PathBuf,
        path: PathBuf,
    },
    Extension {
        root: PathBuf,
        file: capabilities::FileEntry,
    },
    Unavailable(String),
}

struct Document {
    info: Source,
    content: Content,
}

fn embedded(id: &str, title: &str, category: &str, text: &'static str) -> Document {
    Document {
        info: Source {
            id: id.into(),
            title: title.into(),
            category: category.into(),
            scope: "Filigranas".into(),
            source: id.into(),
            detail: "Texto incluido en esta versión de Filigranas.".into(),
        },
        content: Content::Embedded(text),
    }
}

fn local(root: &Path, path: PathBuf, scope: &str, category: &str, detail: &str) -> Document {
    let source = path.to_string_lossy().into_owned();
    Document {
        info: Source {
            id: format!("file:{source}"),
            title: path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .into_owned(),
            category: category.into(),
            scope: scope.into(),
            source,
            detail: detail.into(),
        },
        content: Content::File {
            root: root.into(),
            path,
        },
    }
}

fn walk(
    out: &mut Vec<Document>,
    root: &Path,
    dir: &Path,
    scope: &str,
    category: &str,
    depth: usize,
    seen: &mut std::collections::BTreeSet<PathBuf>,
) -> CmdResult<()> {
    if depth > 12 {
        return Err(format!("demasiados niveles en {}", dir.display()));
    }
    let items = match std::fs::read_dir(dir) {
        Ok(items) => items,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(format!("{}: {e}", dir.display())),
    };
    let canonical = crate::paths::inside(root, dir)?;
    if !seen.insert(canonical) {
        return Ok(());
    }
    for item in items {
        let item = item.map_err(err)?;
        if item.file_name().to_string_lossy().starts_with('.') && item.file_name() != ".system" {
            continue;
        }
        let path = item.path();
        // Follow only contained directories, once per canonical path (symlink cycles).
        let kind = item.file_type().map_err(err)?;
        if kind.is_dir() || (kind.is_symlink() && path.is_dir()) {
            walk(out, root, &path, scope, category, depth + 1, seen)?;
        } else if path.extension().is_some_and(|ext| ext == "md") {
            if out.len() >= MAX_FILES {
                return Err(
                    "el inventario supera 2000 fuentes; acota las carpetas de skills".into(),
                );
            }
            out.push(local(
                root,
                path,
                scope,
                category,
                "Archivo disponible para consulta; su carga depende del proveedor y de la sesión.",
            ));
        }
    }
    Ok(())
}

fn tree(out: &mut Vec<Document>, root: &Path, dir: &Path, scope: &str, category: &str) {
    if let Err(error) = walk(
        out,
        root,
        dir,
        scope,
        category,
        0,
        &mut std::collections::BTreeSet::new(),
    ) {
        let mut doc = local(
            root,
            dir.into(),
            scope,
            category,
            "No se pudo completar el inventario de esta carpeta.",
        );
        doc.content = Content::Unavailable(error);
        out.push(doc);
    }
}

fn inventory(
    installed: Installed,
    home: &Path,
    project: Option<&Path>,
    resources: Option<&Path>,
    store: &Path,
) -> CmdResult<Vec<Document>> {
    let mut out = vec![
        embedded(
            "resources/politicas.md",
            "Políticas fundamentales",
            "Políticas",
            capabilities::POLICIES,
        ),
        embedded(
            "resources/reglas.md",
            "Reglas de trabajo",
            "Políticas",
            skills::RULES,
        ),
        embedded(
            "resources/coordinadores/politica.md",
            "Project manager",
            "Roles",
            include_str!("../resources/coordinadores/politica.md"),
        ),
        embedded(
            "resources/skills/github-flow/references/larry.md",
            "Larry · reglas de commits",
            "Políticas",
            include_str!("../resources/skills/github-flow/references/larry.md"),
        ),
    ];
    for role in skills::ROLES.into_iter().filter(|r| *r != skills::Role::Pm) {
        out.push(embedded(
            &format!("resources/roles/{}.md", role.key()),
            role.key(),
            "Roles",
            role.instructions(),
        ));
    }
    for (name, description, text) in skills::instruction_sources() {
        let mut doc = embedded(
            &format!("resources/skills/{name}/SKILL.md"),
            name,
            "Skills internas",
            text,
        );
        doc.info.detail = description.into();
        out.push(doc);
    }
    if let Some(root) = resources {
        // Bodies above are compiled from the same constants used for injection.
        // References are lazy reads of the actual bundled resources.
        let mut refs = Vec::new();
        tree(&mut refs, root, root, "Filigranas", "Referencias de skills");
        out.extend(refs.into_iter().filter(|d| {
            let relative = Path::new(&d.info.source).strip_prefix(root).ok();
            !(Path::new(&d.info.source)
                .file_name()
                .is_some_and(|name| name == "SKILL.md")
                && relative.is_some_and(|p| p.components().count() == 2))
        }));
    }
    for relative in [
        ".codex/AGENTS.md",
        ".codex/AGENTS.override.md",
        ".claude/CLAUDE.md",
        ".claude/CLAUDE.local.md",
        ".config/opencode/AGENTS.md",
        ".gemini/GEMINI.md",
    ] {
        out.push(local(home, home.join(relative), "Personal", "Instrucciones personales", "La CLI del proveedor decide si carga este archivo. Claude puede aislar la configuración personal según Ajustes → Skills y reglas → Contexto."));
    }
    for relative in [
        ".codex/skills",
        ".claude/skills",
        ".claude/rules",
        ".config/opencode/skills",
        ".agents/skills",
        ".gemini/skills",
    ] {
        tree(
            &mut out,
            home,
            &home.join(relative),
            "Personal",
            "Skills y reglas personales",
        );
    }
    for relative in [".claude/plugins/cache", ".codex/plugins/cache"] {
        tree(
            &mut out,
            home,
            &home.join(relative),
            "Personal",
            "Plugins y referencias personales",
        );
    }
    if let Some(root) = project {
        for name in [
            "AGENTS.md",
            "AGENTS.override.md",
            "CLAUDE.md",
            "CLAUDE.local.md",
            "GEMINI.md",
        ] {
            out.push(local(root, root.join(name), "Proyecto", "Reglas del proyecto", "Fuente del proyecto abierto. Los proveedores pueden consultar también instrucciones de subcarpetas al trabajar en ellas."));
        }
        for relative in [
            ".claude/rules",
            ".claude/skills",
            ".agents/skills",
            ".codex/skills",
            ".opencode/skills",
        ] {
            tree(
                &mut out,
                root,
                &root.join(relative),
                "Proyecto",
                "Skills y reglas del proyecto",
            );
        }
    }
    for installed in installed.into_values() {
        let m = installed.manifest;
        let root = capabilities::version_dir(store, &m);
        for file in m
            .files
            .iter()
            .filter(|f| f.path.ends_with(".md") || f.kind == "entry")
        {
            let source = root.join(&file.path).to_string_lossy().into_owned();
            out.push(Document {
                info: Source {
                    id: format!("ext:{}:{}:{}", m.id, m.source.commit, file.path),
                    title: format!("{} · {}", m.name, file.path),
                    category: "Extensiones instaladas".into(),
                    scope: "Global".into(),
                    source,
                    detail: format!(
                        "{} · {} · {}. La activación efectiva depende del rol y del turno.",
                        m.version,
                        if installed.enabled {
                            "habilitada"
                        } else {
                            "deshabilitada"
                        },
                        file.kind
                    ),
                },
                content: Content::Extension {
                    root: root.clone(),
                    file: file.clone(),
                },
            });
        }
    }
    out.sort_by(|a, b| {
        (&a.info.category, &a.info.scope, &a.info.title).cmp(&(
            &b.info.category,
            &b.info.scope,
            &b.info.title,
        ))
    });
    Ok(out)
}

fn read_file(root: &Path, path: &Path) -> CmdResult<String> {
    let safe = crate::paths::inside(root, path)?;
    // Fail-closed sin bloquear: un FIFO o dispositivo nunca se abre como fuente.
    if !std::fs::metadata(&safe).map_err(err)?.is_file() {
        return Err("la fuente no es un archivo regular".into());
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options.open(safe).map_err(err)?;
    if !file.metadata().map_err(err)?.is_file() {
        return Err("la fuente no es un archivo regular".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_TEXT + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() as u64 > MAX_TEXT {
        return Err("la fuente supera 512 KiB; no se ha recortado su contenido".into());
    }
    String::from_utf8(bytes).map_err(|_| "la fuente no es texto UTF-8".into())
}

fn read(doc: Document) -> CmdResult<String> {
    match doc.content {
        Content::Embedded(text) => Ok(text.into()),
        Content::File { root, path } => read_file(&root, &path),
        Content::Extension { root, file } => {
            // Verify the exact bounded text that will be shown, without a second
            // filesystem read. Never execute an extension to inspect it.
            let text = read_file(&root, &root.join(&file.path))?;
            if format!("{:x}", Sha256::digest(text.as_bytes())) != file.sha256 {
                return Err(format!("integridad alterada en {}", file.path));
            }
            Ok(text)
        }
        Content::Unavailable(error) => Err(error),
    }
}

type Installed = std::collections::BTreeMap<String, capabilities::Installed>;

/// Única sección con `state.db` tomado (H1/B-05): resuelve el proyecto y copia las
/// extensiones instaladas. El recorrido y la lectura de disco ocurren sin el lock.
fn scope(db: &Mutex<Connection>, project: Option<String>) -> CmdResult<(Option<String>, Installed)> {
    let conn = db.lock().map_err(err)?;
    let project = project
        .map(|p| crate::workspace::project_path(&conn, &p))
        .transpose()?;
    Ok((project, capabilities::installed(&conn)?))
}

/// Fuentes visibles para el ámbito pedido.
fn list_sources(
    db: &Mutex<Connection>,
    home: &Path,
    project: Option<String>,
    resources: Option<&Path>,
    store: &Path,
) -> CmdResult<Vec<Source>> {
    let (project, installed) = scope(db, project)?;
    inventory(installed, home, project.as_deref().map(Path::new), resources, store)
        .map(|docs| docs.into_iter().map(|d| d.info).collect())
}

/// Lee una fuente resolviendo su id contra el inventario actual (allowlist).
fn read_source(
    db: &Mutex<Connection>,
    home: &Path,
    project: Option<String>,
    resources: Option<&Path>,
    store: &Path,
    id: &str,
) -> CmdResult<String> {
    let (project, installed) = scope(db, project)?;
    let doc = inventory(installed, home, project.as_deref().map(Path::new), resources, store)?
        .into_iter()
        .find(|d| d.info.id == id)
        .ok_or("fuente desconocida o fuera del ámbito actual")?;
    read(doc)
}

#[tauri::command]
pub async fn instructions_list(app: AppHandle, project: Option<String>) -> CmdResult<Vec<Source>> {
    let home = app.path().home_dir().map_err(err)?;
    let resources = skills::resource_root(&app);
    let store = capabilities::store(&app)?;
    crate::background_read(app, move |state| {
        list_sources(&state.db, &home, project, resources.as_deref(), &store)
    })
    .await
}

#[tauri::command]
pub async fn instructions_read(
    app: AppHandle,
    project: Option<String>,
    id: String,
) -> CmdResult<String> {
    let home = app.path().home_dir().map_err(err)?;
    let resources = skills::resource_root(&app);
    let store = capabilities::store(&app)?;
    crate::background_read(app, move |state| {
        read_source(&state.db, &home, project, resources.as_deref(), &store, &id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inventory_uses_runtime_bodies_and_never_exposes_arbitrary_project_files() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let root = std::env::temp_dir().join(format!("instructions-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join(".claude/rules")).unwrap();
        std::fs::write(root.join("AGENTS.md"), "project rules").unwrap();
        std::fs::write(root.join("private.md"), "not instructions").unwrap();
        std::fs::write(root.join(".claude/rules/style.md"), "style").unwrap();
        let docs = inventory(capabilities::installed(&conn).unwrap(), &root, Some(&root), None, &root).unwrap();
        assert!(!docs
            .iter()
            .any(|d| Path::new(&d.info.source).ends_with("private.md")));
        assert!(docs
            .iter()
            .any(|d| Path::new(&d.info.source).ends_with(".claude/rules/style.md")));
        let policies = docs
            .into_iter()
            .find(|d| d.info.id == "resources/politicas.md")
            .unwrap();
        assert_eq!(read(policies).unwrap(), capabilities::POLICIES);
        for (name, _, body) in skills::instruction_sources() {
            let doc = inventory(capabilities::installed(&conn).unwrap(), &root, None, None, &root)
                .unwrap()
                .into_iter()
                .find(|d| d.info.id == format!("resources/skills/{name}/SKILL.md"))
                .unwrap();
            assert_eq!(read(doc).unwrap(), body);
        }
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn bundled_references_include_nested_skill_indexes() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let resources = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/skills");
        let root = std::env::temp_dir().join(format!("instructions-refs-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let docs = inventory(capabilities::installed(&conn).unwrap(), &root, None, Some(&resources), &root).unwrap();
        let nested = docs
            .iter()
            .filter(|d| {
                d.info.category == "Referencias de skills"
                    && Path::new(&d.info.source)
                        .file_name()
                        .is_some_and(|name| name == "SKILL.md")
            })
            .count();
        assert!(
            nested >= 16,
            "Las guías anidadas de Xcode también deben ser consultables"
        );
        for doc in docs
            .into_iter()
            .filter(|d| d.info.category == "Referencias de skills")
        {
            assert!(!read(doc).unwrap().is_empty());
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_full_text_and_rejects_missing_large_binary_and_outside_sources() {
        let root = std::env::temp_dir().join(format!("instructions-read-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let file = root.join("AGENTS.md");
        std::fs::write(&file, "reglas completas\n").unwrap();
        assert_eq!(read_file(&root, &file).unwrap(), "reglas completas\n");
        assert!(read_file(&root, &root.join("missing.md")).is_err());
        assert!(read_file(&root, &root).is_err());
        std::fs::write(&file, vec![b'x'; MAX_TEXT as usize + 1]).unwrap();
        assert!(read_file(&root, &file).unwrap_err().contains("512"));
        std::fs::write(&file, [255]).unwrap();
        assert!(read_file(&root, &file).unwrap_err().contains("UTF-8"));
        #[cfg(unix)]
        {
            let external = root.with_extension("md");
            std::fs::write(&external, "outside").unwrap();
            std::fs::remove_file(&file).unwrap();
            std::os::unix::fs::symlink(&external, &file).unwrap();
            assert!(read_file(&root, &file).is_err());
            std::fs::remove_file(external).unwrap();
        }
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn installed_extension_text_is_verified_before_display() {
        use sha2::{Digest, Sha256};
        let root = std::env::temp_dir().join(format!("instructions-ext-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("SKILL.md"), "original").unwrap();
        let file = capabilities::FileEntry {
            path: "SKILL.md".into(),
            size: 8,
            kind: "entry".into(),
            sha256: format!("{:x}", Sha256::digest(b"original")),
        };
        let doc = || Document {
            info: embedded("test", "test", "test", "").info,
            content: Content::Extension {
                root: root.clone(),
                file: file.clone(),
            },
        };
        assert_eq!(read(doc()).unwrap(), "original");
        std::fs::write(root.join("SKILL.md"), "modified").unwrap();
        assert!(read(doc()).unwrap_err().contains("integridad"));
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
#[path = "../tests/seguridad_adjuntos_auto/instructions.rs"]
mod seguridad_adjuntos_auto;
