//! Huella tecnológica del proyecto (especificación OA §6.3, paquete OA-H1.2).
//!
//! Determinista y acotada: solo mira nombres de archivo de la raíz y de un nivel
//! más (sin leer contenidos, sin seguir enlaces, sin carpetas ocultas ni
//! dependencias). Sirve para activar skills por tecnología (`xcode` solo en
//! proyectos Apple) y como evidencia en el diario de Jev.
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Entradas máximas por carpeta: el coste queda acotado en repositorios grandes.
const MAX_ENTRIES: usize = 400;
const TTL: Duration = Duration::from_secs(60);
const SKIP: [&str; 6] = ["node_modules", "target", "dist", "build", "Pods", "DerivedData"];

/// Marcadores reconocidos: (marcador, cómo se detecta).
const MARKERS: [(&str, Match); 14] = [
    ("swift", Match::Ext("swift")),
    ("package_swift", Match::Name("Package.swift")),
    ("xcodeproj", Match::Ext("xcodeproj")),
    ("xcworkspace", Match::Ext("xcworkspace")),
    ("podfile", Match::Name("Podfile")),
    ("cargo", Match::Name("Cargo.toml")),
    ("node", Match::Name("package.json")),
    ("typescript", Match::Name("tsconfig.json")),
    ("tauri", Match::Name("tauri.conf.json")),
    ("python", Match::Name("pyproject.toml")),
    ("notebook", Match::Ext("ipynb")),
    ("docker", Match::Name("Dockerfile")),
    ("go", Match::Name("go.mod")),
    ("agents_md", Match::Name("AGENTS.md")),
];

#[derive(Clone, Copy)]
enum Match { Name(&'static str), Ext(&'static str) }

/// Marcadores que identifican un proyecto Apple.
pub const APPLE: [&str; 5] = ["swift", "package_swift", "xcodeproj", "xcworkspace", "podfile"];

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Huella {
    pub marcadores: BTreeSet<&'static str>,
}

impl Huella {
    pub fn tiene(&self, marker: &str) -> bool { self.marcadores.contains(marker) }
    pub fn apple(&self) -> bool { APPLE.iter().any(|m| self.tiene(m)) }
    pub fn lista(&self) -> Vec<&'static str> { self.marcadores.iter().copied().collect() }
}

fn detect(name: &str, out: &mut BTreeSet<&'static str>) {
    for (marker, rule) in MARKERS {
        let hit = match rule {
            Match::Name(n) => name == n,
            Match::Ext(e) => Path::new(name).extension().is_some_and(|x| x == e),
        };
        if hit { out.insert(marker); }
    }
}

fn hidden(entry: &std::fs::DirEntry) -> bool {
    entry.file_name().as_encoded_bytes().starts_with(b".")
}

/// Calcula la huella sin caché. Una ruta inexistente devuelve una huella vacía.
pub fn calcular(root: &Path) -> Huella {
    let mut marcadores = BTreeSet::new();
    let mut dirs = Vec::new();
    let Ok(entries) = std::fs::read_dir(root) else { return Huella::default() };
    // Las entradas ocultas no gastan el tope: el resultado no depende del orden de `read_dir`.
    for entry in entries.flatten().filter(|e| !hidden(e)).take(MAX_ENTRIES) {
        let name = entry.file_name().to_string_lossy().to_string();
        detect(&name, &mut marcadores);
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if is_dir && !SKIP.contains(&name.as_str()) && !name.ends_with(".xcodeproj") && !name.ends_with(".xcworkspace") {
            dirs.push(entry.path());
        }
    }
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten().filter(|e| !hidden(e)).take(MAX_ENTRIES) {
            detect(&entry.file_name().to_string_lossy(), &mut marcadores);
        }
    }
    Huella { marcadores }
}

static CACHE: Mutex<Option<HashMap<PathBuf, (Instant, Huella)>>> = Mutex::new(None);

/// Huella con caché breve por ruta (OA-NF-03: el turno no recorre el disco cada vez).
pub fn de(root: &Path) -> Huella {
    let now = Instant::now();
    if let Ok(mut guard) = CACHE.lock() {
        let cache = guard.get_or_insert_with(HashMap::new);
        if let Some((at, huella)) = cache.get(root) {
            if now.duration_since(*at) < TTL { return huella.clone(); }
        }
        let huella = calcular(root);
        if cache.len() > 256 { cache.clear(); }
        cache.insert(root.to_path_buf(), (now, huella.clone()));
        return huella;
    }
    calcular(root)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(files: &[&str]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("filigranas-huella-{}", uuid::Uuid::new_v4()));
        for f in files {
            let path = dir.join(f);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn detects_apple_and_non_apple_projects_without_reading_contents() {
        let apple = repo(&["Package.swift", "App.xcodeproj/project.pbxproj", "Sources/App/main.swift"]);
        let web = repo(&["package.json", "tsconfig.json", "src/main.ts", "node_modules/x/Package.swift"]);
        let tauri = repo(&["Cargo.toml", "package.json", "src-tauri/tauri.conf.json", ".hidden/Package.swift"]);
        assert!(calcular(&apple).apple());
        assert!(calcular(&apple).tiene("xcodeproj") && calcular(&apple).tiene("package_swift"));
        assert!(!calcular(&web).apple(), "node_modules no cuenta");
        assert!(!calcular(&tauri).apple(), "las carpetas ocultas no cuentan");
        assert_eq!(calcular(&tauri).lista(), ["cargo", "node", "tauri"]);
        assert_eq!(calcular(Path::new("/no/existe/filigranas")), Huella::default());
        assert_eq!(de(&apple), calcular(&apple));
        for dir in [apple, web, tauri] { std::fs::remove_dir_all(dir).unwrap(); }
    }
}

#[cfg(test)]
#[path = "../tests/git_services_tls_tools_h1/huella_h1.rs"]
mod git_services_tls_tools_h1_tests;
