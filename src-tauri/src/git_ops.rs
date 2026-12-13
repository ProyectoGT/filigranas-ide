//! Acciones de git que cambian el repositorio o hablan con el remoto:
//! fetch, pull, push, stash y deshacer el último commit. Cada una ejecuta
//! git en un hilo aparte (el remoto puede tardar) y devuelve lo que git
//! imprime, para que la interfaz lo muestre tal cual.

use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::approval::{Proof, Review};

use crate::{err, pr, AppState};

fn run(project: &str, args: &[&str]) -> Result<String, String> {
    if !Path::new(project).join(".git").exists() {
        return Err(format!("{project} no es un repositorio git"));
    }
    let out = crate::cli::command("git")
        .arg("-C")
        .arg(project)
        .args(args)
        // Sin credenciales en caché, git no debe quedarse esperando en un
        // terminal que no existe: falla y se muestra el error.
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|e| format!("no se pudo ejecutar git: {e}"))?;
    let text = |b: &[u8]| String::from_utf8_lossy(b).trim().to_string();
    let (stdout, stderr) = (text(&out.stdout), text(&out.stderr));
    if out.status.success() {
        Ok(match (stdout.is_empty(), stderr.is_empty()) {
            (false, false) => format!("{stdout}\n{stderr}"),
            (false, true) => stdout,
            _ => stderr,
        })
    } else if stderr.is_empty() {
        Err(format!("git {} ha fallado", args.join(" ")))
    } else {
        Err(stderr)
    }
}

async fn spawn(app: AppHandle, project: String, args: &[&'static str]) -> Result<String, String> {
    let args = args.to_vec();
    crate::background_read(app, move |state| {
        let project = {
            let conn = state.db.lock().map_err(err)?;
            crate::workspace::project_path(&conn, &project)?
        };
        run(&project, &args)
    }).await
}

// Las mutaciones del checkout se serializan con Larry y la publicación.
async fn mutate(app: AppHandle, project: String, args: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let conn = state.db.lock().map_err(err)?;
        let project = crate::workspace::project_path(&conn, &project)?;
        crate::work::git_idle(&conn, &project)?;
        drop(conn);
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        run(&project, &args)
    }).await.map_err(err)?
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

#[tauri::command]
pub async fn git_fetch(app: AppHandle, project: String) -> Result<String, String> {
    spawn(app, project, &["fetch", "--all", "--prune"]).await
}

/// Solo avance rápido: si las ramas han divergido, git lo dice y no mezcla.
#[tauri::command]
pub async fn git_pull(app: AppHandle, project: String) -> Result<String, String> {
    mutate(app, project, args(&["pull", "--ff-only"])).await
}

#[derive(Serialize)]
struct PushPlan {
    branch: String,
    head: String,
    remote: String,
    dest: String,
    url: String,
    set_upstream: bool,
}

impl PushPlan {
    fn read(path: &Path, set_upstream: bool) -> Result<Self, String> {
        let branch = pr::value(path, &["branch", "--show-current"])?;
        if branch.is_empty() { return Err("cambia a una rama antes de publicar".into()); }
        let head = pr::value(path, &["rev-parse", "HEAD"])?;
        let (remote, dest) = if set_upstream { ("origin".to_string(), branch.clone()) } else {
            let tracking = pr::value(path, &["for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)", &format!("refs/heads/{branch}")])?;
            let (remote, reference) = tracking.split_once('\0').ok_or("la rama carece de remoto de seguimiento")?;
            let dest = reference.strip_prefix("refs/heads/").filter(|s| !s.is_empty()).ok_or("la rama carece de destino de seguimiento")?;
            (remote.to_string(), dest.to_string())
        };
        let url = pr::push_url(path, &remote)?;
        Ok(Self { branch, head, remote, dest, url, set_upstream })
    }

    fn label(&self) -> String {
        pr::repository(&self.url).unwrap_or_else(|| self.remote.clone())
    }
}

#[tauri::command]
pub async fn git_review_push(app: AppHandle, project: String, set_upstream: bool) -> Result<Review, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = crate::isolate::work_dir(&state, &project, None)?;
        let plan = PushPlan::read(&path, set_upstream)?;
        state.approvals.prepare(("git_push", &path, &plan),
            format!("Publicar {} → {}/{} · {}", plan.branch, plan.label(), plan.dest, plan.head), &plan.head)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn git_push(app: AppHandle, project: String, set_upstream: bool, proof: Proof) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.publication.try_lock().map_err(|_| "ya hay una operación de publicación en curso")?;
        let path = crate::isolate::work_dir(&state, &project, None)?;
        crate::work::git_idle(&*state.db.lock().map_err(err)?, &project)?;
        let plan = PushPlan::read(&path, set_upstream)?;
        if let Some(work) = crate::work::current(&*state.db.lock().map_err(err)?, &project)?.filter(|w| w.state != "finished") {
            if plan.dest != work.branch { return Err("publica la rama de trabajo; la entrega a main se realiza mediante PR".into()); }
        }
        state.approvals.consume(("git_push", &path, &plan), &proof)?;
        let exec = |program: &str, args: &[&str]| pr::run(&path, program, args);
        pr::push_exact(&exec, &plan.url, &plan.head, &plan.dest)?;
        if set_upstream {
            pr::configure_tracking(&path, &plan.branch, &plan.remote, &plan.dest, &plan.head)?;
        }
        let _ = app.emit("project-changed", ());
        Ok(format!("rama publicada en {}/{}", plan.label(), plan.dest))
    }).await.map_err(err)?
}

impl PushPlan {
    fn read_branch(path: &Path, branch: &str, set_upstream: bool) -> Result<Self, String> {
        let branch = crate::git::valid_ref(branch)?.to_string();
        let ref_name = format!("refs/heads/{branch}");
        let head = pr::value(path, &["rev-parse", "--verify", &ref_name])
            .map_err(|_| format!("no existe la rama local «{branch}»"))?;
        let (remote, dest) = if set_upstream {
            ("origin".to_string(), branch.clone())
        } else {
            let tracking = pr::value(path, &["for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)", &ref_name])?;
            let (remote, reference) = tracking.split_once('\0').filter(|(r, _)| !r.is_empty()).ok_or("la rama carece de remoto de seguimiento")?;
            let dest = reference.strip_prefix("refs/heads/").filter(|s| !s.is_empty()).ok_or("la rama carece de destino de seguimiento")?;
            (remote.to_string(), dest.to_string())
        };
        let url = pr::push_url(path, &remote)?;
        Ok(Self { branch, head, remote, dest, url, set_upstream })
    }
}

/// Revisa el push exacto de cualquier rama local sin necesidad de hacer checkout.
#[tauri::command]
pub async fn git_review_push_branch(app: AppHandle, project: String, branch: String, set_upstream: bool) -> Result<Review, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = crate::isolate::work_dir(&state, &project, None)?;
        let plan = PushPlan::read_branch(&path, &branch, set_upstream)?;
        state.approvals.prepare(
            ("git_push_branch", &path, &plan),
            format!("Publicar {} → {}/{} · {}", plan.branch, plan.label(), plan.dest, &plan.head[..plan.head.len().min(7)]),
            &plan.head,
        )
    }).await.map_err(err)?
}

/// Publica el SHA aprobado de una rama local concreta sin checkout ni `--force`.
#[tauri::command]
pub async fn git_push_branch(app: AppHandle, project: String, branch: String, set_upstream: bool, proof: Proof) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.publication.try_lock().map_err(|_| "ya hay una operación de publicación en curso")?;
        let path = crate::isolate::work_dir(&state, &project, None)?;
        crate::work::git_idle(&*state.db.lock().map_err(err)?, &project)?;
        let plan = PushPlan::read_branch(&path, &branch, set_upstream)?;
        state.approvals.consume(("git_push_branch", &path, &plan), &proof)?;
        let exec = |program: &str, args: &[&str]| pr::run(&path, program, args);
        pr::push_exact(&exec, &plan.url, &plan.head, &plan.dest)?;
        if set_upstream {
            pr::configure_tracking(&path, &plan.branch, &plan.remote, &plan.dest, &plan.head)?;
        }
        let _ = app.emit("project-changed", ());
        Ok(format!("rama {} publicada en {}/{}", plan.branch, plan.label(), plan.dest))
    }).await.map_err(err)?
}

pub(crate) fn stage_paths(repo: &Path, paths: &[String]) -> Result<String, String> {
    if paths.is_empty() {
        return Err("indica al menos un archivo para preparar".into());
    }
    let mut args = vec!["--literal-pathspecs", "add", "--"];
    for p in paths {
        args.push(crate::git::relative(p)?);
    }
    run(&repo.to_string_lossy(), &args)
}

pub(crate) fn unstage_paths(repo: &Path, paths: &[String]) -> Result<String, String> {
    if paths.is_empty() {
        return Err("indica al menos un archivo para sacar de preparación".into());
    }
    // Sin revisión explícita, Git también admite una rama sin primer commit.
    // Reset por rutas sólo cambia el índice; nunca borra la versión de disco.
    let mut args = vec!["--literal-pathspecs", "reset", "--"];
    for p in paths {
        args.push(crate::git::relative(p)?);
    }
    run(&repo.to_string_lossy(), &args)
}

pub(crate) fn commit_staged_in(repo: &Path, message: &str) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("el mensaje de commit no puede estar vacío".into());
    }
    let staged = crate::git::git(repo, &["diff", "--cached", "--name-only"])?;
    if staged.is_empty() {
        return Err("no hay archivos preparados (staged) para crear el commit".into());
    }
    let repo_str = repo.to_string_lossy();
    // Comprobación local de espacios/conflictos antes del commit.
    run(&repo_str, &["diff", "--cached", "--check"])?;
    // Respeta todos los hooks configurados en el repositorio (nunca --no-verify).
    let mut cmd = crate::cli::command("git");
    cmd.arg("-C").arg(repo).args(["commit", "-m", trimmed]).env("GIT_TERMINAL_PROMPT", "0");
    if let Some(path) = crate::cli::login_path() {
        cmd.env("PATH", path);
    }
    let out = cmd.output().map_err(|e| format!("no se pudo ejecutar git: {e}"))?;
    if !out.status.success() {
        let msg = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        return Err(msg.trim().to_string());
    }
    pr::value(repo, &["rev-parse", "HEAD"])
}

#[tauri::command]
pub async fn git_stage(app: AppHandle, project: String, session: Option<i64>, paths: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let dir = crate::isolate::work_dir(&state, &project, session)?;
        crate::work::git_idle(&*state.db.lock().map_err(err)?, &project)?;
        let out = stage_paths(&dir, &paths)?;
        let _ = app.emit("project-changed", ());
        Ok(out)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn git_unstage(app: AppHandle, project: String, session: Option<i64>, paths: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let dir = crate::isolate::work_dir(&state, &project, session)?;
        crate::work::git_idle(&*state.db.lock().map_err(err)?, &project)?;
        let out = unstage_paths(&dir, &paths)?;
        let _ = app.emit("project-changed", ());
        Ok(out)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn git_commit_staged(app: AppHandle, project: String, session: Option<i64>, message: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let project_resolved = crate::workspace::project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = crate::isolate::work_dir(&state, &project_resolved, session)?;
        crate::work::git_idle(&*state.db.lock().map_err(err)?, &project_resolved)?;
        let oid = commit_staged_in(&dir, &message)?;
        let branch = pr::value(&dir, &["branch", "--show-current"]).unwrap_or_default();
        let subject = message.lines().next().unwrap_or("").trim();
        if !branch.is_empty() {
            let conn = state.db.lock().map_err(err)?;
            let _ = crate::github::record_commit(&conn, &project_resolved, &branch, &oid, subject);
        }
        let _ = app.emit("project-changed", ());
        crate::tasks::changed(&app);
        Ok(format!("{} {}", &oid[..oid.len().min(7)], subject))
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn git_stash(app: AppHandle, project: String, message: Option<String>) -> Result<String, String> {
    let mut list = args(&["stash", "push", "--include-untracked"]);
    if let Some(m) = message.filter(|m| !m.trim().is_empty()) {
        list.push("-m".into());
        list.push(m);
    }
    mutate(app, project, list).await
}

#[tauri::command]
pub async fn git_stash_pop(app: AppHandle, project: String) -> Result<String, String> {
    mutate(app, project, args(&["stash", "pop"])).await
}

#[derive(Serialize)]
pub struct Stash {
    name: String,
    subject: String,
}

#[tauri::command]
pub async fn git_stash_list(app: AppHandle, project: String) -> Result<Vec<Stash>, String> {
    let out = spawn(app, project, &["stash", "list", "--format=%gd%x09%s"]).await?;
    Ok(out
        .lines()
        .filter_map(|l| l.split_once('\t'))
        .map(|(name, subject)| Stash { name: name.into(), subject: subject.into() })
        .collect())
}

/// Deshace el último commit sin tocar los archivos (`reset --soft HEAD~1`):
/// los cambios vuelven al índice. Se niega si el commit ya está publicado:
/// reescribir historia pública rompería el trabajo basado en ella.
pub(crate) fn undo_last_commit(project: &Path) -> Result<String, String> {
    let repo = project.to_string_lossy();
    let published = run(&repo, &["branch", "-r", "--contains", "HEAD"])?;
    if !published.trim().is_empty() {
        return Err("el último commit ya está en el remoto: deshacerlo reescribiría la historia publicada".into());
    }
    run(&repo, &["reset", "--soft", "HEAD~1"])
}

#[tauri::command]
pub async fn git_undo_commit(app: AppHandle, project: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let conn = state.db.lock().map_err(err)?;
        let project = crate::workspace::project_path(&conn, &project)?;
        crate::work::git_idle(&conn, &project)?;
        drop(conn);
        undo_last_commit(Path::new(&project))
    }).await.map_err(err)?
}

#[derive(Serialize, Debug)]
pub struct CommitFile {
    status: String,
    path: String,
    adds: Option<u32>,
    dels: Option<u32>,
}

#[derive(Serialize, Debug)]
pub struct CommitDetail {
    hash: String,
    author: String,
    date: String,
    body: String,
    files: Vec<CommitFile>,
}

fn commit_detail(project: &str, hash: &str) -> Result<CommitDetail, String> {
    if hash.is_empty() || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!("{hash} no es un commit"));
    }
    let head = run(project, &["show", "-s", "--no-color", "--format=%H%x1f%an%x1f%ar%x1f%B", hash])?;
    let mut parts = head.splitn(4, '\x1f');
    let mut next = || parts.next().unwrap_or("").trim().to_string();
    let (full, author, date, body) = (next(), next(), next(), next());
    // Mismo orden en ambas salidas: se emparejan por posición. `-m --first-parent` incluye los archivos de commits de merge.
    let names = run(project, &["show", "--no-color", "--format=", "-m", "--first-parent", "-M", "--name-status", hash])?;
    let nums = run(project, &["show", "--no-color", "--format=", "-m", "--first-parent", "-M", "--numstat", hash])?;
    let mut nums = nums.lines().filter(|l| !l.trim().is_empty());
    let files = names
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|line| {
            let fields: Vec<&str> = line.split('\t').collect();
            let mut counts = nums.next().unwrap_or("").split('\t');
            let mut count = || counts.next().and_then(|n| n.parse().ok());
            let (adds, dels) = (count(), count());
            CommitFile {
                status: fields[0].chars().next().map(String::from).unwrap_or_default(),
                path: fields.last().copied().unwrap_or("").to_string(),
                adds,
                dels,
            }
        })
        .collect();
    Ok(CommitDetail { hash: full, author, date, body, files })
}

/// Autor, fecha, mensaje completo y archivos de un commit del historial de un
/// proyecto registrado. La ruta pasa por la misma frontera que el resto de
/// comandos de git (`workspace::project_path`): un destino fuera de la
/// carpeta de proyectos se rechaza en lugar de leerse (RF-29 / CA-08).
/// El comando resuelve la frontera sin retener el mutex de SQLite; esta forma
/// con conexión explícita queda para las pruebas de la frontera.
#[cfg(test)]
pub(crate) fn commit_detail_of(conn: &rusqlite::Connection, project: &str, hash: &str) -> Result<CommitDetail, String> {
    let resolved = crate::workspace::project_path(conn, project)?;
    commit_detail(&resolved, hash)
}

#[tauri::command]
pub async fn git_commit_detail(app: AppHandle, project: String, hash: String) -> Result<CommitDetail, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        // La frontera se resuelve bajo el mutex; los tres `git show` del
        // detalle corren después sin retener SQLite (H1 / HALL-029).
        let resolved = {
            let conn = state.db.lock().map_err(|e| err(e.to_string()))?;
            crate::workspace::project_path(&conn, &project)?
        };
        commit_detail(&resolved, &hash)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("filigranas-git-ops-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.to_str().unwrap();
        assert!(crate::cli::command("git").args(["init", "-q", "-b", "main"]).current_dir(&dir).status().unwrap().success());
        // Sin conversión de finales de línea: el resultado no depende de la configuración global (Windows).
        for args in [vec!["config", "user.email", "t@t"], vec!["config", "user.name", "t"], vec!["config", "core.autocrlf", "false"]] {
            run(p, &args).unwrap();
        }
        std::fs::write(dir.join("a.txt"), "base\n").unwrap();
        run(p, &["add", "."]).unwrap();
        run(p, &["commit", "-qm", "base"]).unwrap();
        dir
    }

    #[test]
    fn unavailable_remote_returns_error_and_preserves_work() {
        let dir = fixture();
        let p = dir.to_str().unwrap();
        run(p, &["remote", "add", "origin", dir.join("unavailable.git").to_str().unwrap()]).unwrap();
        let before = run(p, &["rev-parse", "HEAD"]).unwrap();
        std::fs::write(dir.join("a.txt"), "local\n").unwrap();
        assert!(run(p, &["fetch", "--all", "--prune"]).is_err());
        assert!(run(p, &["push", "--set-upstream", "origin", "HEAD"]).is_err());
        assert_eq!(run(p, &["rev-parse", "HEAD"]).unwrap(), before);
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "local\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn stash_roundtrip_includes_untracked_files() {
        let dir = fixture();
        let p = dir.to_str().unwrap();
        std::fs::write(dir.join("a.txt"), "local\n").unwrap();
        std::fs::write(dir.join("new.txt"), "new\n").unwrap();
        run(p, &["stash", "push", "--include-untracked", "-m", "qa"]).unwrap();
        assert!(run(p, &["status", "--porcelain"]).unwrap().is_empty());
        run(p, &["stash", "pop"]).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "local\n");
        assert_eq!(std::fs::read_to_string(dir.join("new.txt")).unwrap(), "new\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn commit_detail_lists_files_and_counts() {
        let dir = fixture();
        let p = dir.to_str().unwrap();
        std::fs::write(dir.join("a.txt"), "base\nmore\n").unwrap();
        std::fs::write(dir.join("b.txt"), "b\n").unwrap();
        run(p, &["add", "."]).unwrap();
        run(p, &["commit", "-qm", "segundo\n\ncuerpo"]).unwrap();
        let hash = run(p, &["rev-parse", "HEAD"]).unwrap();
        let d = commit_detail(p, &hash).unwrap();
        assert_eq!(d.hash, hash);
        assert!(d.body.starts_with("segundo"));
        let a = d.files.iter().find(|f| f.path == "a.txt").unwrap();
        assert_eq!((a.status.as_str(), a.adds, a.dels), ("M", Some(1), Some(0)));
        assert!(d.files.iter().any(|f| f.path == "b.txt" && f.status == "A"));
        assert!(commit_detail(p, "HEAD; rm").is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn stage_unstage_and_commit_staged_work_with_explicit_paths() {
        let dir = fixture();
        std::fs::write(dir.join("a.txt"), "mod\n").unwrap();
        std::fs::write(dir.join("b.txt"), "nuevo\n").unwrap();
        stage_paths(&dir, &["a.txt".into()]).unwrap();
        let cached = String::from_utf8(crate::git::git(&dir, &["diff", "--cached", "--name-only"]).unwrap()).unwrap();
        assert_eq!(cached.trim(), "a.txt");
        unstage_paths(&dir, &["a.txt".into()]).unwrap();
        let cached = String::from_utf8(crate::git::git(&dir, &["diff", "--cached", "--name-only"]).unwrap()).unwrap();
        assert!(cached.trim().is_empty());

        stage_paths(&dir, &["b.txt".into()]).unwrap();
        let oid = commit_staged_in(&dir, "feat: añade b").unwrap();
        assert_eq!(oid.len(), 40);
        // a.txt sigue sin commitear.
        let rest = String::from_utf8(crate::git::git(&dir, &["status", "--porcelain"]).unwrap()).unwrap();
        assert!(rest.contains("a.txt"));
        assert!(!rest.contains("b.txt"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn selective_stage_and_unstage_treat_filenames_as_literals() {
        let dir = fixture();
        let p = dir.to_str().unwrap();
        for name in ["name[1].txt", "name1.txt", "other.txt"] {
            std::fs::write(dir.join(name), "base\n").unwrap();
        }
        run(p, &["add", "."]).unwrap();
        run(p, &["commit", "-qm", "paths"]).unwrap();
        for name in ["name[1].txt", "name1.txt", "other.txt"] {
            std::fs::write(dir.join(name), "prepared\n").unwrap();
        }
        stage_paths(&dir, &["other.txt".into()]).unwrap();
        std::fs::write(dir.join("other.txt"), "not prepared\n").unwrap();
        stage_paths(&dir, &["name[1].txt".into()]).unwrap();
        assert_eq!(run(p, &["show", ":name1.txt"]).unwrap(), "base");
        assert_eq!(run(p, &["show", ":name[1].txt"]).unwrap(), "prepared");
        assert_eq!(run(p, &["show", ":other.txt"]).unwrap(), "prepared");
        stage_paths(&dir, &["name1.txt".into()]).unwrap();
        unstage_paths(&dir, &["name[1].txt".into()]).unwrap();
        assert_eq!(run(p, &["show", ":name1.txt"]).unwrap(), "prepared");
        assert_eq!(run(p, &["show", ":name[1].txt"]).unwrap(), "base");
        assert_eq!(run(p, &["show", ":other.txt"]).unwrap(), "prepared");
        assert_eq!(std::fs::read_to_string(dir.join("name[1].txt")).unwrap(), "prepared\n");
        assert_eq!(std::fs::read_to_string(dir.join("other.txt")).unwrap(), "not prepared\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unstage_before_first_commit_keeps_newer_working_content_and_other_index_entries() {
        let dir = std::env::temp_dir().join(format!("filigranas-unstage-unborn-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.to_str().unwrap();
        assert!(crate::cli::command("git").args(["init", "-q"]).current_dir(&dir).status().unwrap().success());
        for name in ["a.txt", "other.txt"] {
            std::fs::write(dir.join(name), "prepared\n").unwrap();
        }
        stage_paths(&dir, &["a.txt".into(), "other.txt".into()]).unwrap();
        std::fs::write(dir.join("a.txt"), "new working content\n").unwrap();
        unstage_paths(&dir, &["a.txt".into()]).unwrap();
        assert!(run(p, &["show", ":a.txt"]).is_err());
        assert_eq!(run(p, &["show", ":other.txt"]).unwrap(), "prepared");
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "new working content\n");
        std::fs::remove_dir_all(dir).unwrap();
    }
}

/// RF-25 / RF-29 / CA-08: fronteras de seguridad de cambios (`docs/validacion-v41/seguridad-cambios.md`).
#[cfg(test)]
#[path = "../tests/seguridad_cambios_rf25_rf29/git_ops.rs"]
mod seguridad_cambios;
