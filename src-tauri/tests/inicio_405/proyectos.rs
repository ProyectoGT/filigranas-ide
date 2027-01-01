use super::*;
use crate::db;

struct Dir(PathBuf);
impl Dir {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-405-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(paths::canonical(&dir).unwrap())
    }
    fn repo(&self, name: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::create_dir_all(&path).unwrap();
        crate::git::git(&path, &["init", "-q", "-b", "main"]).unwrap();
        path
    }
}
impl Drop for Dir { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }

/// Los clonados comparten el cerrojo de «uno a la vez».
static CLONE_TESTS: Mutex<()> = Mutex::new(());

fn origin(dir: &Dir) -> PathBuf {
    let path = dir.0.join("origen");
    let git = |args: &[&str]| assert!(cli::command("git").args(["-c", "user.name=p", "-c", "user.email=p@p"]).args(args).current_dir(&path).status().unwrap().success());
    std::fs::create_dir_all(&path).unwrap();
    git(&["init", "-q", "-b", "main"]);
    std::fs::write(path.join("a.txt"), "hola").unwrap();
    git(&["add", "a.txt"]);
    git(&["commit", "-qm", "uno"]);
    path
}

fn hidden(root: &Path) -> usize {
    std::fs::read_dir(root).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(".filigranas-clon")).count()
}

#[test]
fn a_clone_lands_whole_and_reports_growing_progress() {
    let _one = CLONE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let dir = Dir::new();
    let source = origin(&dir);
    let steps = Mutex::new(Vec::new());
    let url = format!("file://{}", source.display());
    let dest = clone_into(&dir.0, &url, "copia", None, |step| steps.lock().unwrap().push(step)).unwrap();
    assert_eq!(std::fs::read_to_string(dest.join("a.txt")).unwrap(), "hola");
    assert_eq!(hidden(&dir.0), 0);
    let steps = steps.into_inner().unwrap();
    assert_eq!(steps[0].phase, "connecting");
    assert!(steps.windows(2).all(|pair| pair[0].percent < pair[1].percent), "{steps:?}");
    assert!(clone_into(&dir.0, &url, "copia", None, |_| {}).unwrap_err().starts_with("Ya existe"));
}

#[test]
fn a_failed_clone_leaves_nothing_behind() {
    let _one = CLONE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let dir = Dir::new();
    let url = format!("file://{}/no-existe", dir.0.display());
    assert_eq!(clone_into(&dir.0, &url, "x", None, |_| {}).unwrap_err(), "No existe, o esta cuenta no tiene acceso");
    assert!(!dir.0.join("x").exists());
    assert_eq!(hidden(&dir.0), 0);
}

#[cfg(unix)]
#[test]
fn a_cancelled_clone_stops_git_and_removes_its_folder() {
    let _one = CLONE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let dir = Dir::new();
    // Un servidor que acepta la conexión y no contesta: el clonado se queda esperando.
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("git://127.0.0.1:{}/a/b", server.local_addr().unwrap().port());
    let root = dir.0.clone();
    let work = std::thread::spawn(move || clone_into(&root, &url, "b", None, |_| {}));
    let _held = server.accept().unwrap();
    assert_eq!(clone_into(&dir.0, "file:///x", "otro", None, |_| {}).unwrap_err(), "ya se está clonando otro repositorio");
    project_clone_cancel(None).unwrap();
    assert_eq!(work.join().unwrap().unwrap_err(), CANCELLED);
    assert!(!dir.0.join("b").exists());
    assert_eq!(hidden(&dir.0), 0);
}

#[test]
fn cancellation_received_first_only_applies_to_its_own_clone() {
    let _one = CLONE_TESTS.lock().unwrap_or_else(|e| e.into_inner());
    let dir = Dir::new();
    let source = origin(&dir);
    let url = format!("file://{}", source.display());
    let id = uuid::Uuid::new_v4().to_string();
    project_clone_cancel(Some(id.clone())).unwrap();
    let other = uuid::Uuid::new_v4().to_string();
    assert!(clone_into(&dir.0, &url, "otro", Some(other), |_| {}).is_ok());
    let error = clone_into(&dir.0, &url, "cancelado", Some(id), |_| panic!("no debe arrancar Git")).unwrap_err();
    assert_eq!(error, CANCELLED);
    assert!(!dir.0.join("cancelado").exists());
    assert_eq!(hidden(&dir.0), 0);
}

#[test]
fn git_progress_lines_become_one_percentage() {
    assert_eq!(progress("Receiving objects:  50% (5/10), 1.2 MiB | 3 MiB/s"), Some(Progress { phase: "receiving", percent: 46 }));
    assert_eq!(progress("Resolving deltas: 100% (3/3), done."), Some(Progress { phase: "preparing", percent: 97 }));
    assert_eq!(progress("remote: Counting objects: 100% (3/3)"), None);
    assert_eq!(progress("fatal: 100"), None);
}

#[test]
fn clone_errors_never_repeat_the_address() {
    let text = clone_error("fatal: unable to access 'https://yo:ghp_secreto@github.com/a/b/': Could not resolve host: github.com");
    assert_eq!(text, "No hay conexión con el servidor");
    assert_eq!(clone_error("ERROR: Repository not found."), "No existe, o esta cuenta no tiene acceso");
    assert!(!clone_error("algo con ghp_secreto").contains("ghp_"));
}

#[test]
fn origins_of_github_are_recognised_in_their_three_forms() {
    let config = |url: &str| format!("[core]\n\tbare = false\n[remote \"otro\"]\n\turl = https://github.com/x/y\n[remote \"origin\"]\n\turl = {url}\n");
    for url in ["https://github.com/a/b.git", "git@github.com:a/b.git", "ssh://git@github.com/a/b"] {
        assert_eq!(github_origin(&config(url)), Some(("a".into(), "b".into())), "{url}");
    }
    assert_eq!(github_origin(&config("https://gitlab.com/a/b")), None);
}

#[test]
fn repositories_keep_the_first_page_when_the_next_one_fails() {
    let repo = |n: usize| Repo { owner: "a".into(), name: n.to_string(), private: false, pushed_at: None };
    let all = collect_repos(|page| if page == 1 { Ok((0..100).map(repo).collect()) } else { Err("x".into()) }).unwrap();
    assert_eq!(all.len(), 100);
    assert!(collect_repos(|_| Err("x".into())).is_err());
}

#[test]
fn browsing_lists_visible_folders_with_repositories_first() {
    let dir = Dir::new();
    dir.repo("zeta");
    std::fs::create_dir_all(dir.0.join("alfa")).unwrap();
    std::fs::create_dir_all(dir.0.join(".oculta")).unwrap();
    std::fs::write(dir.0.join("nota.txt"), "").unwrap();
    let names: Vec<_> = subfolders(&expand(&dir.0, "~/").unwrap()).unwrap().into_iter().map(|f| (f.name, f.repo)).collect();
    assert_eq!(names, [("zeta".to_string(), true), ("alfa".to_string(), false)]);
    assert!(expand(&dir.0, "relativa").is_err());
}

#[test]
fn a_repository_outside_the_root_opens_only_after_it_is_chosen() {
    let (root, other) = (Dir::new(), Dir::new());
    root.repo("dentro");
    let outside = other.repo("fuera");
    let sibling = other.repo("vecino");
    std::fs::create_dir_all(other.0.join("suelta/.git")).unwrap();
    let data = Dir::new();
    let conn = db::open(&data.0.join("app.db")).unwrap();
    db::set_setting(&conn, "root", &paths::to_string(&root.0)).unwrap();
    let db = Mutex::new(conn);
    let path = paths::to_string(&outside);

    assert!(workspace::project_path_db(&db, &path).is_err());
    assert_eq!(workspace::add_outside(&db, &outside).unwrap(), path);
    assert_eq!(workspace::project_path_db(&db, &path).unwrap(), path);
    let names: Vec<_> = workspace::project_names_db(&db).unwrap().into_values().collect();
    assert_eq!(names.len(), 2);
    assert!(names.contains(&"fuera".to_string()));
    {
        let conn = db.lock().unwrap();
        // Su identidad y sus archivos funcionan; los del vecino siguen cerrados.
        assert!(crate::project_identity::authorized_id_for_path(&conn, &path).is_ok());
        assert_eq!(workspace::scope_of(&conn, &outside.join(".git")).unwrap(), outside);
        assert_eq!(workspace::scope_of(&conn, &sibling).unwrap(), root.0);
        assert!(workspace::project_path(&conn, &paths::to_string(&sibling)).is_err());
    }
    assert!(workspace::add_outside(&db, &other.0.join("suelta")).is_err());
    // Lo que la raíz ya detecta no se duplica.
    workspace::add_outside(&db, &root.0.join("dentro")).unwrap();
    assert_eq!(workspace::project_names_db(&db).unwrap().len(), 2);
    // Si la carpeta desaparece, deja de listarse y de abrirse.
    std::fs::remove_dir_all(&outside).unwrap();
    assert_eq!(workspace::project_names_db(&db).unwrap().len(), 1);
    assert!(workspace::project_path_db(&db, &path).is_err());
}

#[test]
fn the_welcome_hides_what_was_not_chosen_without_touching_folders() {
    let root = Dir::new();
    let (one, two) = (root.repo("uno"), root.repo("dos"));
    let found = workspace::candidates(&root.0).unwrap();
    assert_eq!(found.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["dos", "uno"]);
    assert_eq!(found[0].branch.as_deref(), Some("main"));
    assert!(found[0].used_at.is_some());
    assert!(workspace::candidates(&root.0.join("nada")).unwrap().is_empty());
    let data = Dir::new();
    let conn = db::open(&data.0.join("app.db")).unwrap();
    db::set_setting(&conn, "root", &paths::to_string(&root.0)).unwrap();
    let db = Mutex::new(conn);
    workspace::adopt(&db, &[paths::to_string(&one)]).unwrap();
    let archived: Vec<String> = db.lock().unwrap().prepare("SELECT path FROM projects WHERE archived=1").unwrap()
        .query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
    assert_eq!(archived, [paths::to_string(&two)]);
    assert!(two.join(".git").is_dir());
}
