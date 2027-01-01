use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::{db, err, paths, watch, AppState, CmdResult};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    id: i64,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    project_id: String,
    name: String,
    path: String,
    /// Carpeta relativa a la raíz que contiene el repositorio, si no es la raíz.
    folder: Option<String>,
    group_id: Option<i64>,
    archived: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    host_id: String,
    root: Option<String>,
    groups: Vec<Group>,
    projects: Vec<Project>,
}

/// Profundidad máxima a la que se buscan repositorios bajo la raíz
/// (p. ej. `raíz/Trabajo/cliente/repo`).
const MAX_DEPTH: usize = 3;
/// Carpetas que nunca contienen repositorios propios y son caras de recorrer.
const SKIP_DIRS: [&str; 4] = ["node_modules", "target", "vendor", "dist"];

type Found = (String, PathBuf, Option<String>);

/// Un repositorio principal tiene `.git` como carpeta; los worktrees
/// enlazados lo tienen como archivo y no se listan como proyectos.
pub(crate) fn is_main_repo(path: &Path) -> bool {
    path.join(".git").is_dir()
}

fn is_linked_worktree(path: &Path) -> bool {
    path.join(".git").is_file()
}

pub(crate) fn skipped(name: &str) -> bool {
    name.starts_with('.') || SKIP_DIRS.contains(&name)
}

/// The same discovery rules as scan, evaluated along one candidate's ancestors.
/// At most MAX_DEPTH directory metadata checks; never scans sibling repositories.
pub(crate) fn is_discovered_project(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else { return false; };
    let components: Vec<_> = relative.components().collect();
    if components.is_empty() || components.len() > MAX_DEPTH { return false; }
    let mut current = root.to_path_buf();
    for (index, component) in components.iter().enumerate() {
        let std::path::Component::Normal(name) = component else { return false; };
        if skipped(&name.to_string_lossy()) { return false; }
        current.push(name);
        if !std::fs::symlink_metadata(&current).is_ok_and(|meta| meta.file_type().is_dir()) { return false; }
        if index + 1 == components.len() { return is_main_repo(&current); }
        if is_main_repo(&current) || is_linked_worktree(&current) { return false; }
    }
    false
}

/// Repositorios Git bajo `root`, hasta `MAX_DEPTH` niveles. Las carpetas
/// intermedias sin Git (p. ej. «Trabajo», «Personal») se recorren como
/// categorías; nunca se entra dentro de un repositorio ni de un worktree.
/// Devuelve (nombre, ruta, carpeta contenedora relativa a la raíz).
/// Nunca escribe nada en las carpetas detectadas.
fn scan(root: &Path) -> std::io::Result<Vec<Found>> {
    io_probe();
    let mut found = Vec::new();
    walk(root, root, 1, &mut found, true)?;
    found.sort_by_key(|(name, _, folder)| (folder.clone().unwrap_or_default().to_lowercase(), name.to_lowercase()));
    Ok(found)
}

fn walk(root: &Path, dir: &Path, depth: usize, found: &mut Vec<Found>, strict: bool) -> std::io::Result<()> {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        // La raíz debe poder leerse; una subcarpeta sin permisos se ignora.
        Err(e) if strict => return Err(e),
        Err(_) => return Ok(()),
    };
    for entry in entries {
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if skipped(&name) || !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let path = entry.path();
        if is_main_repo(&path) {
            let folder = dir
                .strip_prefix(root)
                .ok()
                .filter(|rel| !rel.as_os_str().is_empty())
                .map(|rel| paths::to_string(rel).replace('\\', "/"));
            found.push((name, path, folder));
        } else if !is_linked_worktree(&path) && depth < MAX_DEPTH {
            walk(root, &path, depth + 1, found, false)?;
        }
    }
    Ok(())
}

/// Carpetas intermedias (categorías) que hay que vigilar para detectar
/// repositorios nuevos dentro de ellas.
pub(crate) fn category_dirs(root: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 1)];
    while let Some((dir, depth)) = stack.pop() {
        if depth >= MAX_DEPTH {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            if skipped(&name) || !entry.file_type().is_ok_and(|k| k.is_dir()) || is_main_repo(&path) || is_linked_worktree(&path) {
                continue;
            }
            dirs.push(path.clone());
            stack.push((path, depth + 1));
        }
    }
    dirs
}

/// Clasifica una sola vez cada proyecto nuevo en un grupo con el nombre de
/// su carpeta contenedora. Si el usuario lo mueve después, se respeta.
fn auto_group(conn: &Connection, found: &[Found], known: &HashMap<String, (Option<i64>, bool)>) -> CmdResult<bool> {
    let mut changed = false;
    for (_, path, folder) in found {
        let path = paths::to_string(path);
        let Some(folder) = folder else { continue };
        if known.contains_key(&path) {
            continue;
        }
        conn.execute(
            "INSERT OR IGNORE INTO groups (name, position)
             VALUES (?1, (SELECT COALESCE(MAX(position), 0) + 1 FROM groups))",
            [folder],
        )
        .map_err(err)?;
        let group_id: i64 = conn.query_row("SELECT id FROM groups WHERE name = ?1", [folder], |r| r.get(0)).map_err(err)?;
        conn.execute("INSERT OR IGNORE INTO projects (path, group_id) VALUES (?1, ?2)", params![path, group_id]).map_err(err)?;
        changed = true;
    }
    Ok(changed)
}

fn read_meta(conn: &Connection) -> CmdResult<HashMap<String, (Option<i64>, bool)>> {
    let mut stmt = conn.prepare("SELECT path, group_id, archived FROM projects").map_err(err)?;
    let meta = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get::<_, i64>(2)? != 0))))
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(meta)
}

pub(crate) fn root_of(conn: &Connection) -> CmdResult<PathBuf> {
    db::get_setting(conn, "root")
        .map_err(err)?
        .map(PathBuf::from)
        .ok_or_else(|| "no hay carpeta de proyectos".to_string())
}

/// Lectura completa con una conexión ya tomada. Solo pruebas: la aplicación usa `load_db`,
/// que no retiene `state.db` durante el escaneo.
#[cfg(test)]
fn load(conn: &Connection) -> CmdResult<Workspace> {
    let root = db::get_setting(conn, "root").map_err(err)?;
    let found = scan_root(root.as_deref())?;
    assemble(conn, root, found)
}

fn scan_root(root: Option<&str>) -> CmdResult<Vec<Found>> {
    match root {
        Some(root) => scan(Path::new(root)).map_err(|e| format!("no se puede leer {root}: {e}")),
        None => Ok(Vec::new()),
    }
}

/// Solo base de datos: registra lo descubierto y compone la vista. Sin E/S de disco.
fn assemble(conn: &Connection, root: Option<String>, found: Vec<Found>) -> CmdResult<Workspace> {
    let mut meta = read_meta(conn)?;
    if auto_group(conn, &found, &meta)? {
        meta = read_meta(conn)?;
    }

    let mut identities = HashMap::new();
    for (_, path, _) in &found {
        let path = paths::to_string(path);
        identities.insert(path.clone(), crate::project_identity::register(conn, &path).map_err(err)?);
    }

    let mut stmt = conn
        .prepare("SELECT id, name FROM groups ORDER BY position, name COLLATE NOCASE")
        .map_err(err)?;
    let groups = stmt
        .query_map([], |r| Ok(Group { id: r.get(0)?, name: r.get(1)? }))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;

    let projects = found
        .into_iter()
        .map(|(name, path, folder)| {
            let path = paths::to_string(&path);
            let (group_id, archived) = meta.get(&path).copied().unwrap_or((None, false));
            Project { project_id: identities[&path].clone(), name, path, folder, group_id, archived }
        })
        .collect();

    Ok(Workspace { host_id: db::host_id(conn).map_err(err)?, root, groups, projects })
}

/// Valida que `path` sea un repositorio detectable bajo la raíz y devuelve
/// su ruta tal como la produce `scan` (raíz + ruta relativa). Un repositorio que el
/// usuario abrió desde fuera de la raíz (#405) vale con su propia ruta.
pub(crate) fn project_path(conn: &Connection, path: &str) -> CmdResult<String> {
    if let Some(outside) = outside_project(&outside_of(conn)?, path) { return Ok(outside); }
    project_path_in(&root_of(conn)?, path)
}

/// Repositorios que el usuario abrió desde fuera de la raíz, en rutas canónicas.
const OUTSIDE_KEY: &str = "outside_projects";

pub(crate) fn outside_of(conn: &Connection) -> CmdResult<Vec<String>> {
    Ok(db::get_setting(conn, OUTSIDE_KEY).map_err(err)?.and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default())
}

/// La ruta registrada si `path` es uno de ellos y sigue siendo un repositorio principal.
/// Se compara por ruta canónica: un enlace simbólico no amplía lo que se abrió.
fn outside_project(outside: &[String], path: &str) -> Option<String> {
    if outside.is_empty() { return None; }
    let real = paths::to_string(&paths::canonical(Path::new(path)).ok()?);
    outside.iter().find(|known| **known == real && is_main_repo(Path::new(known))).cloned()
}

/// Si la ruta exacta es un proyecto abierto desde fuera de la raíz.
pub(crate) fn is_outside_project(conn: &Connection, path: &str) -> bool {
    outside_of(conn).is_ok_and(|list| outside_project(&list, path).as_deref() == Some(path))
}

/// Carpeta dentro de la que se puede leer `path`: el proyecto de fuera que lo contiene
/// o, si no hay ninguno, la carpeta de proyectos.
pub(crate) fn scope_of(conn: &Connection, path: &Path) -> CmdResult<PathBuf> {
    if let Ok(real) = paths::canonical(path) {
        if let Some(known) = outside_of(conn)?.into_iter().map(PathBuf::from).find(|known| real.starts_with(known) && is_main_repo(known)) {
            return Ok(known);
        }
    }
    root_of(conn)
}

/// Registra un repositorio de fuera de la raíz. Devuelve la ruta con la que queda: la de
/// `scan` si ya se detecta bajo la raíz. No escribe nada en la carpeta.
pub(crate) fn add_outside(db: &Mutex<Connection>, path: &Path) -> CmdResult<String> {
    let real = paths::canonical(path).map_err(|_| "esa carpeta ya no existe".to_string())?;
    if !real.is_dir() { return Err("eso no es una carpeta".into()); }
    if is_linked_worktree(&real) { return Err("es un worktree: abre su repositorio principal".into()); }
    let is_root = is_main_repo(&real)
        && crate::git::git(&real, &["rev-parse", "--show-toplevel"]).ok()
            .and_then(|output| {
                let top = std::str::from_utf8(&output).ok()?.trim_end_matches(['\r', '\n']);
                paths::canonical(Path::new(top)).ok()
            })
            .is_some_and(|top| top == real);
    if !is_root { return Err("esa carpeta no es un repositorio de Git".into()); }
    let conn = db.lock().map_err(err)?;
    if let Some(root) = db::get_setting(&conn, "root").map_err(err)?.map(PathBuf::from) {
        if let Ok(root_c) = paths::canonical(&root) {
            if is_discovered_project(&root_c, &real) {
                let rel = real.strip_prefix(&root_c).map_err(err)?;
                return Ok(paths::to_string(&root.join(rel)));
            }
            if root_c.starts_with(&real) { return Err("esa carpeta contiene tu carpeta de proyectos".into()); }
        }
    }
    let real = paths::to_string(&real);
    let mut list = outside_of(&conn)?;
    if !list.contains(&real) {
        list.push(real.clone());
        db::set_setting(&conn, OUTSIDE_KEY, &serde_json::to_string(&list).map_err(err)?).map_err(err)?;
    }
    Ok(real)
}

/// Los de fuera que siguen en su sitio y que la raíz no detecta ya. Los ausentes no se
/// olvidan: un disco externo puede volver.
fn with_outside(mut found: Vec<Found>, outside: &[String]) -> Vec<Found> {
    let known: std::collections::HashSet<PathBuf> = found.iter().filter_map(|(_, path, _)| paths::canonical(path).ok()).collect();
    for path in outside.iter().map(PathBuf::from) {
        if known.contains(&path) || !is_main_repo(&path) { continue; }
        let Some(name) = path.file_name().map(|name| name.to_string_lossy().into_owned()) else { continue };
        found.push((name, path, None));
    }
    found
}

/// Igual que `project_path`, pero con la raíz ya leída: solo E/S de disco, sin base de datos.
fn project_path_in(root: &Path, path: &str) -> CmdResult<String> {
    let root = root.to_path_buf();
    let p = paths::inside(&root, Path::new(path))?;
    let root_c = paths::canonical(&root).map_err(err)?;
    let rel = p.strip_prefix(&root_c).map_err(|_| "ruta fuera de la carpeta de proyectos".to_string())?.to_path_buf();
    let depth = rel.components().count();
    let not_project = || "no es un proyecto de la carpeta raíz".to_string();
    // Un hijo directo de la raíz se acepta como antes; más abajo solo un repositorio.
    if depth == 0 || depth > MAX_DEPTH || (depth > 1 && !is_main_repo(&p)) {
        return Err(not_project());
    }
    // Ninguna carpeta intermedia puede ser oculta, un repositorio o un worktree.
    let mut cur = root_c.clone();
    for comp in rel.components().take(depth - 1) {
        cur.push(comp);
        if skipped(&comp.as_os_str().to_string_lossy()) || is_main_repo(&cur) || is_linked_worktree(&cur) {
            return Err(not_project());
        }
    }
    Ok(paths::to_string(&root.join(rel)))
}

/// H1/B-05 (L1): el escaneo de disco no retiene `state.db`. Lee la raíz con un lock corto,
/// escanea sin lock y registra con otro lock corto tras reconfirmar que la raíz no cambió.
/// Si cambió durante el escaneo, se repite: nunca se registran proyectos de una raíz anterior.
pub(crate) fn load_db(db: &Mutex<Connection>) -> CmdResult<Workspace> {
    for _ in 0..3 {
        let (root, outside) = {
            let conn = db.lock().map_err(err)?;
            (db::get_setting(&conn, "root").map_err(err)?, outside_of(&conn)?)
        };
        let found = with_outside(scan_root(root.as_deref())?, &outside);
        let conn = db.lock().map_err(err)?;
        if db::get_setting(&conn, "root").map_err(err)? == root {
            return assemble(&conn, root, found);
        }
    }
    Err("la carpeta de proyectos cambió durante la lectura; vuelve a intentarlo".into())
}

/// Ruta → nombre de los proyectos visibles, sin retener `state.db` durante el escaneo.
pub(crate) fn project_names_db(db: &Mutex<Connection>) -> CmdResult<std::collections::BTreeMap<String, String>> {
    let workspace = load_db(db)?;
    Ok(workspace.projects.into_iter().map(|project| (project.path, project.name)).collect())
}

/// `project_path` con la validación en disco fuera del lock; la raíz se reconfirma después.
pub(crate) fn project_path_db(db: &Mutex<Connection>, path: &str) -> CmdResult<String> {
    let outside = outside_of(&*db.lock().map_err(err)?)?;
    if let Some(project) = outside_project(&outside, path) { return Ok(project); }
    let root = root_of(&*db.lock().map_err(err)?)?;
    io_probe();
    let project = project_path_in(&root, path)?;
    if root_of(&*db.lock().map_err(err)?)? != root {
        return Err("la carpeta de proyectos cambió; vuelve a intentarlo".into());
    }
    Ok(project)
}

#[cfg(test)]
thread_local! {
    /// Pruebas H1: se ejecuta en el hilo que hace E/S de disco, justo antes de hacerla.
    pub(crate) static IO_PROBE: std::cell::RefCell<Option<Box<dyn FnMut()>>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(crate) fn io_probe() {
    IO_PROBE.with(|probe| if let Some(f) = probe.borrow_mut().as_mut() { f() });
}

#[cfg(not(test))]
pub(crate) fn io_probe() {}

/// Pruebas H1: ejecuta `work` en otro hilo y, cada vez que ese hilo va a tocar el disco,
/// intenta tomar `db` desde este. Devuelve el resultado y si el lock estaba libre en cada E/S.
#[cfg(test)]
pub(crate) fn lock_free_during_io<T: Send>(db: &Mutex<Connection>, work: impl FnOnce() -> T + Send, mut during: impl FnMut(&Connection)) -> (T, Vec<bool>) {
    let (probe_tx, probe_rx) = std::sync::mpsc::channel::<()>();
    let (ack_tx, ack_rx) = std::sync::mpsc::channel::<()>();
    std::thread::scope(|scope| {
        let worker = scope.spawn(move || {
            IO_PROBE.with(|probe| *probe.borrow_mut() = Some(Box::new(move || {
                probe_tx.send(()).unwrap();
                ack_rx.recv().unwrap();
            })));
            let out = work();
            IO_PROBE.with(|probe| *probe.borrow_mut() = None);
            out
        });
        let mut free = Vec::new();
        while probe_rx.recv().is_ok() {
            // try_lock: si el otro hilo retiene el lock durante la E/S, esto no espera, falla.
            match db.try_lock() {
                Ok(conn) => { during(&conn); free.push(true); }
                Err(_) => free.push(false),
            }
            ack_tx.send(()).unwrap();
        }
        (worker.join().unwrap(), free)
    })
}

#[tauri::command]
pub async fn get_workspace(app: AppHandle) -> CmdResult<Workspace> {
    crate::background_read(app, |state| load_db(&state.db)).await
}

#[tauri::command]
pub fn default_root(app: AppHandle) -> CmdResult<String> {
    let home = app.path().home_dir().map_err(err)?;
    Ok(paths::to_string(&home.join("repositorios")))
}

#[tauri::command]
pub fn set_root(app: AppHandle, state: State<AppState>, path: String) -> CmdResult<Workspace> {
    use_root(&app, Path::new(&path))?;
    load_db(&state.db)
}

fn use_root(app: &AppHandle, path: &Path) -> CmdResult<PathBuf> {
    let root = paths::canonical(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !root.is_dir() {
        return Err(format!("{} no es una carpeta", path.display()));
    }
    db::set_setting(&*app.state::<AppState>().db.lock().map_err(err)?, "root", &paths::to_string(&root)).map_err(err)?;
    watch::start(app, &root).map_err(err)?;
    Ok(root)
}

/// La raíz elegida o, si aún no hay ninguna, la de por defecto, que se crea al estrenarla:
/// crear o clonar el primer proyecto no obliga a elegir carpeta antes (#405).
pub(crate) fn ensure_root(app: &AppHandle) -> CmdResult<PathBuf> {
    let current = db::get_setting(&*app.state::<AppState>().db.lock().map_err(err)?, "root").map_err(err)?;
    if let Some(root) = current { return Ok(PathBuf::from(root)); }
    let root = PathBuf::from(default_root(app.clone())?);
    std::fs::create_dir_all(&root).map_err(|e| format!("no se puede crear {}: {e}", root.display()))?;
    use_root(app, &root)
}

/// El espacio de trabajo y la ruta del proyecto que se acaba de crear, clonar o abrir.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub(crate) path: String,
    #[serde(flatten)]
    pub(crate) workspace: Workspace,
}

/// Un repositorio que hay bajo una carpeta que aún no es la raíz.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub(crate) name: String,
    pub(crate) path: String,
    pub(crate) branch: Option<String>,
    /// Segundos desde 1970 del último uso de Git en la carpeta.
    pub(crate) used_at: Option<i64>,
}

pub(crate) fn candidates(root: &Path) -> CmdResult<Vec<Candidate>> {
    if !root.is_dir() { return Ok(Vec::new()); }
    Ok(scan_root(root.to_str())?.into_iter().map(|(name, path, _)| {
        let git = path.join(".git");
        let branch = std::fs::read_to_string(git.join("HEAD")).ok()
            .and_then(|head| head.trim().strip_prefix("ref: refs/heads/").map(str::to_owned));
        let used_at = ["index", "HEAD", "FETCH_HEAD"].iter()
            .filter_map(|file| std::fs::metadata(git.join(file)).and_then(|meta| meta.modified()).ok())
            .filter_map(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).max().map(|age| age.as_secs() as i64);
        Candidate { name, path: paths::to_string(&path), branch, used_at }
    }).collect())
}

/// Primera elección de la bienvenida: `root` pasa a ser la carpeta de proyectos y lo que no
/// se marcó queda archivado, que solo lo oculta. No toca ninguna carpeta.
#[tauri::command]
pub async fn workspace_adopt(app: AppHandle, root: String, selected: Vec<String>) -> CmdResult<Workspace> {
    tauri::async_runtime::spawn_blocking(move || {
        use_root(&app, Path::new(&root))?;
        let db = &app.state::<AppState>().db;
        adopt(db, &selected)?;
        load_db(db)
    }).await.map_err(err)?
}

pub(crate) fn adopt(db: &Mutex<Connection>, selected: &[String]) -> CmdResult<()> {
    let selected: std::collections::HashSet<PathBuf> = selected.iter().filter_map(|path| paths::canonical(Path::new(path)).ok()).collect();
    let workspace = load_db(db)?;
    let mut conn = db.lock().map_err(err)?;
    let tx = conn.transaction().map_err(err)?;
    for project in &workspace.projects {
        let keep = paths::canonical(Path::new(&project.path)).is_ok_and(|path| selected.contains(&path));
        tx.execute(
            "INSERT INTO projects (path, archived) VALUES (?1, ?2) ON CONFLICT(path) DO UPDATE SET archived = excluded.archived",
            params![project.path, !keep as i64],
        ).map_err(err)?;
    }
    tx.commit().map_err(err)
}

/// Dirección de clonado aceptada: `https://…`, `git@host:dueño/repo` o el
/// atajo de GitHub `dueño/repo`. Devuelve la URL y el nombre de la carpeta.
pub(crate) fn clone_target(input: &str) -> CmdResult<(String, String)> {
    let raw = input.trim();
    let bad = || format!("«{raw}» no es una dirección de repositorio");
    if raw.is_empty() || raw.starts_with('-') || raw.chars().any(|c| c.is_whitespace() || c.is_control()) { return Err(bad()); }
    let url = if raw.starts_with("https://") || raw.starts_with("git@") || raw.starts_with("ssh://") {
        raw.to_string()
    } else {
        let parts: Vec<&str> = raw.split('/').collect();
        let ok = |p: &str| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && p != "." && p != "..";
        if parts.len() != 2 || !parts.iter().all(|p| ok(p)) { return Err(bad()); }
        format!("https://github.com/{raw}.git")
    };
    let last = url.trim_end_matches('/').rsplit(['/', ':']).next().unwrap_or("");
    let name = last.strip_suffix(".git").unwrap_or(last);
    if name.is_empty() || name.starts_with('.') || !name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) { return Err(bad()); }
    let name = name.to_string();
    Ok((url, name))
}

#[tauri::command]
pub fn create_group(state: State<AppState>, name: String) -> CmdResult<Workspace> {
    let name = name.trim();
    if name.is_empty() {
        return Err("el grupo necesita un nombre".into());
    }
    state.db.lock().map_err(err)?.execute(
        "INSERT INTO groups (name, position)
         VALUES (?1, (SELECT COALESCE(MAX(position), 0) + 1 FROM groups))",
        [name],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation => {
            format!("ya existe el grupo «{name}»")
        }
        e => err(e),
    })?;
    load_db(&state.db)
}

#[tauri::command]
pub fn rename_group(state: State<AppState>, id: i64, name: String) -> CmdResult<Workspace> {
    let name = name.trim();
    if name.is_empty() {
        return Err("el grupo necesita un nombre".into());
    }
    state.db.lock().map_err(err)?.execute("UPDATE groups SET name = ?1 WHERE id = ?2", params![name, id])
        .map_err(err)?;
    load_db(&state.db)
}

/// Borra el grupo; sus proyectos pasan a «sin clasificar». Las carpetas no se tocan.
#[tauri::command]
pub fn delete_group(state: State<AppState>, id: i64) -> CmdResult<Workspace> {
    state.db.lock().map_err(err)?.execute("DELETE FROM groups WHERE id = ?1", [id]).map_err(err)?;
    load_db(&state.db)
}

#[tauri::command]
pub fn move_project(state: State<AppState>, path: String, group_id: Option<i64>) -> CmdResult<Workspace> {
    let path = project_path_db(&state.db, &path)?;
    {
        let conn = state.db.lock().map_err(err)?;
        crate::project_identity::register(&conn, &path).map_err(err)?;
        conn.execute(
            "INSERT INTO projects (path, group_id) VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET group_id = excluded.group_id",
            params![path, group_id],
        )
        .map_err(err)?;
    }
    load_db(&state.db)
}

/// Archivar solo oculta el proyecto de la lista activa; nunca mueve ni borra la carpeta.
#[tauri::command]
pub fn set_archived(state: State<AppState>, path: String, archived: bool) -> CmdResult<Workspace> {
    let path = project_path_db(&state.db, &path)?;
    {
        let conn = state.db.lock().map_err(err)?;
        crate::project_identity::register(&conn, &path).map_err(err)?;
        conn.execute(
            "INSERT INTO projects (path, archived) VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET archived = excluded.archived",
            params![path, archived as i64],
        )
        .map_err(err)?;
    }
    load_db(&state.db)
}

/// Crea un proyecto nuevo en la raíz: carpeta vacía con `git init`.
#[tauri::command]
pub async fn create_project(app: AppHandle, name: String) -> CmdResult<Opened> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = ensure_root(&app)?;
        let workspace = create_project_db(&app.state::<AppState>().db, &name)?;
        Ok(Opened { path: paths::to_string(&root.join(name.trim())), workspace })
    }).await.map_err(err)?
}

pub(crate) fn create_project_db(db: &Mutex<Connection>, name: &str) -> CmdResult<Workspace> {
    let name = name.trim();
    if name.is_empty() || skipped(name) || name.contains(['/', '\\']) || !matches!(Path::new(name).components().next(), Some(std::path::Component::Normal(_))) {
        return Err(format!("«{name}» no vale como nombre de carpeta"));
    }
    // La carpeta y `git init` se hacen sin retener `state.db` (H1/B-05).
    let root = root_of(&*db.lock().map_err(err)?)?;
    let dir = root.join(name);
    io_probe();
    if dir.exists() {
        return Err(format!("ya existe {}", paths::to_string(&dir)));
    }
    std::fs::create_dir(&dir).map_err(|e| format!("no se puede crear {name}: {e}"))?;
    let out = crate::cli::command("git").arg("init").arg("-q").current_dir(&dir).output().map_err(|e| format!("git init: {e}"))?;
    if !out.status.success() {
        return Err(format!("git init: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    load_db(db)
}

#[tauri::command]
pub fn reveal_project(state: State<AppState>, path: String) -> CmdResult<()> {
    let path = project_path_db(&state.db, &path)?;
    reveal(&path)
}

/// Abre en el explorador o en VS Code el worktree de una sesión aislada.
/// Solo acepta rutas registradas como worktree de alguna sesión.
#[tauri::command]
pub fn open_worktree(state: State<AppState>, path: String, editor: bool) -> CmdResult<()> {
    let known: bool = state
        .db
        .lock()
        .map_err(err)?
        .query_row("SELECT EXISTS(SELECT 1 FROM sessions WHERE worktree = ?1)", [&path], |r| r.get(0))
        .map_err(err)?;
    if !known {
        return Err("no es el worktree de ninguna sesión".into());
    }
    if !Path::new(&path).is_dir() {
        return Err(format!("ya no existe la carpeta {path}"));
    }
    if editor {
        #[cfg(windows)]
        let mut cmd = {
            let mut c = crate::cli::command("cmd");
            c.args(["/C", "code"]);
            c
        };
        #[cfg(not(windows))]
        let mut cmd = crate::cli::command("code");
        let mut child = cmd.arg(&path).spawn().map_err(|e| format!("no se pudo abrir VS Code: {e}"))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        return Ok(());
    }
    reveal(&path)
}

fn reveal(path: &str) -> CmdResult<()> {
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(windows)]
    let program = "explorer.exe";
    #[cfg(not(any(target_os = "macos", windows)))]
    let program = "xdg-open";
    let mut child = crate::cli::command(program).arg(path).spawn().map_err(err)?;
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_authorization_matches_discovery_including_ancestors_and_symlinks() {
        let tmp = std::env::temp_dir().join(format!("filigranas-identity-discovery-{}", uuid::Uuid::new_v4()));
        let candidates = ["direct", "group/repo", "a/b/repo", "a/b/c/too-deep", "direct/sub", ".hidden/repo", "group/.hidden", "node_modules/repo", "group/target", "linked/child", "plain"];
        for name in candidates { std::fs::create_dir_all(tmp.join(name).join(".git")).unwrap(); }
        std::fs::create_dir_all(tmp.join("linked")).unwrap();
        std::fs::write(tmp.join("linked/.git"), "gitdir: legacy").unwrap();
        std::fs::remove_dir_all(tmp.join("plain/.git")).unwrap();
        #[cfg(unix)] {
            std::os::unix::fs::symlink(tmp.join("direct"), tmp.join("alias")).unwrap();
            std::os::unix::fs::symlink(tmp.join("group"), tmp.join("alias-parent")).unwrap();
        }
        let found: std::collections::HashSet<_> = scan(&tmp).unwrap().into_iter().map(|(_, p, _)| p).collect();
        for name in candidates.into_iter().chain(["alias", "alias-parent/repo"]) {
            let path=tmp.join(name);
            assert_eq!(is_discovered_project(&tmp,&path), found.contains(&path), "{name}");
        }
        assert!(!is_discovered_project(&tmp,&tmp));
        assert!(!is_discovered_project(&tmp,&tmp.join("group/../direct")));
        std::fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn discovery_registers_direct_projects_and_preserves_identity_with_metadata_changes() {
        let tmp=std::env::temp_dir().join(format!("filigranas-register-{}",uuid::Uuid::new_v4()));
        std::fs::create_dir_all(tmp.join("direct/.git")).unwrap();
        std::fs::create_dir_all(tmp.join("group/nested/.git")).unwrap();
        let conn=db::open(Path::new(":memory:")).unwrap();
        db::set_setting(&conn,"root",&paths::to_string(&tmp)).unwrap();
        let first=load(&conn).unwrap();
        let ids: std::collections::HashMap<_,_> = first.projects.iter().map(|p|(p.path.clone(),p.project_id.clone())).collect();
        assert_eq!(ids.len(),2);
        for p in &first.projects {
            assert!(uuid::Uuid::parse_str(&p.project_id).is_ok());
            db::set_coordinator_thread(&conn,&p.path,Some("thread-native"),1).unwrap();
            conn.execute("UPDATE projects SET archived=1 WHERE path=?1",[&p.path]).unwrap();
        }
        let second=load(&conn).unwrap();
        for p in second.projects { assert_eq!(ids[&p.path],p.project_id); assert!(p.archived); }
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM groups",[],|r|r.get::<_,i64>(0)).unwrap(),1);
        std::fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn scan_detects_only_git_children() {
        let tmp = std::env::temp_dir().join(format!("filigranas-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join("beta/.git")).unwrap();
        std::fs::create_dir_all(tmp.join("Alpha/.git")).unwrap();
        std::fs::create_dir_all(tmp.join("sin-git")).unwrap();
        std::fs::create_dir_all(tmp.join(".oculto/.git")).unwrap();
        std::fs::write(tmp.join("archivo.txt"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(tmp.join("beta"), tmp.join("alias")).unwrap();

        let names: Vec<_> = scan(&tmp).unwrap().into_iter().map(|(n, _, _)| n).collect();
        assert_eq!(names, vec!["Alpha", "beta"]);
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn scan_finds_repos_inside_category_folders_and_skips_worktrees() {
        let tmp = std::env::temp_dir().join(format!("filigranas-scan-nested-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join("Trabajo/dash/.git")).unwrap();
        std::fs::create_dir_all(tmp.join("Trabajo/dash/sub/.git")).unwrap();
        std::fs::create_dir_all(tmp.join("Personal/app/.git")).unwrap();
        std::fs::create_dir_all(tmp.join("Personal/app-worktrees/feat")).unwrap();
        std::fs::write(tmp.join("Personal/app-worktrees/feat/.git"), "gitdir: x").unwrap();
        std::fs::create_dir_all(tmp.join("suelto/.git")).unwrap();

        let found: Vec<_> = scan(&tmp).unwrap().into_iter().map(|(n, _, f)| (n, f)).collect();
        assert_eq!(found, vec![
            ("suelto".to_string(), None),
            ("app".to_string(), Some("Personal".to_string())),
            ("dash".to_string(), Some("Trabajo".to_string())),
        ]);

        let conn = db::open(Path::new(":memory:")).unwrap();
        db::set_setting(&conn, "root", &paths::to_string(&paths::canonical(&tmp).unwrap())).unwrap();
        assert!(project_path(&conn, &paths::to_string(&tmp.join("Trabajo/dash"))).is_ok());
        assert!(project_path(&conn, &paths::to_string(&tmp.join("Trabajo/dash/sub"))).is_err());
        assert!(project_path(&conn, &paths::to_string(&tmp.join("Personal/app-worktrees"))).is_err());

        let ws = load(&conn).unwrap();
        let names: Vec<_> = ws.groups.iter().map(|g| g.name.clone()).collect();
        assert!(names.contains(&"Personal".to_string()) && names.contains(&"Trabajo".to_string()));
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn groups_and_archive_roundtrip() {
        let conn = db::open(Path::new(":memory:")).unwrap();
        conn.execute("INSERT INTO groups (name) VALUES ('webs')", []).unwrap();
        conn.execute("INSERT INTO projects (path, group_id, archived) VALUES ('/r/a', 1, 1)", [])
            .unwrap();
        conn.execute("DELETE FROM groups WHERE id = 1", []).unwrap();
        let (group, archived): (Option<i64>, i64) = conn
            .query_row("SELECT group_id, archived FROM projects WHERE path = '/r/a'", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(group, None, "borrar un grupo deja el proyecto sin clasificar");
        assert_eq!(archived, 1);
    }

    #[test]
    fn clone_target_accepts_urls_and_github_shorthand() {
        assert_eq!(super::clone_target("ProyectoGT/filigranas-ide").unwrap(), ("https://github.com/ProyectoGT/filigranas-ide.git".into(), "filigranas-ide".into()));
        assert_eq!(super::clone_target("git@github.com:a/b.git").unwrap().1, "b");
        assert_eq!(super::clone_target("https://gitlab.com/a/c/").unwrap().1, "c");
        for bad in ["", "-u x", "a/b/c", "../x", "a /b", "https://x/.."] { assert!(super::clone_target(bad).is_err(), "{bad}"); }
    }
}

/// RF-02 / CA-04 / CA-08: descubrimiento y autorización de rutas (`docs/validacion-v41/escritorio-nucleo.md`).
#[cfg(test)]
#[path = "../tests/h1_brain_policies/workspace_lock.rs"]
mod h1_workspace_lock;

#[cfg(test)]
#[path = "../tests/escritorio_nucleo_v41/workspace.rs"]
mod escritorio_nucleo_v41;
