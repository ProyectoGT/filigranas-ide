//! RF-01 / CA-04: agregación de Inicio entre proyectos sin estados fantasma, propiedad exacta
//! de proyecto y disciplina de locks (H1/B-05). Submódulo de `home` vía `#[path]`: no toca
//! `lib.rs`. Cada caso usa SQLite en memoria y una raíz de proyectos temporal propia.
use super::*;
use rusqlite::params;
use crate::runs;

struct Root {
    dir: std::path::PathBuf,
    alpha: String,
    beta: String,
    conn: Connection,
}

impl Drop for Root {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn root() -> Root {
    let dir = std::env::temp_dir().join(format!("fili-home-ab-{}", uuid::Uuid::new_v4()));
    for name in ["alpha", "beta"] {
        std::fs::create_dir_all(dir.join(name).join(".git")).unwrap();
    }
    let canonical = |p: &Path| std::fs::canonicalize(p).unwrap().to_string_lossy().into_owned();
    let conn = db::open(Path::new(":memory:")).unwrap();
    db::set_setting(&conn, "root", &canonical(&dir)).unwrap();
    Root { alpha: canonical(&dir.join("alpha")), beta: canonical(&dir.join("beta")), dir, conn }
}

fn session(conn: &Connection, project: &str, name: &str) -> i64 {
    db::create_session(conn, project, "codex", &format!("native-{name}"), &[name]).unwrap().id
}

fn run(conn: &Connection, project: &str, session: Option<i64>, outcome: &str, ended: Option<i64>) {
    conn.execute(
        "INSERT INTO task_runs(session_id,scope,project,provider,started_ms,ended_ms,outcome,retry)
         VALUES(?1,?2,?3,'codex',1000,?4,?5,0)",
        params![session, session.map_or("thread-pm".into(), |s| format!("session:{s}")), project, ended, outcome],
    ).unwrap();
}

/// Defecto D1 (rojo→verde): un mensaje en cola o un turno pausado tiene `ended_ms` NULL,
/// pero no está en ejecución. Inicio no debe mostrarlo como «en marcha».
#[test]
fn queued_or_paused_turns_are_not_reported_as_running() {
    let r = root();
    let queued = session(&r.conn, &r.alpha, "cola");
    let paused = session(&r.conn, &r.alpha, "pausa");
    let busy = session(&r.conn, &r.alpha, "activa");
    runs::enqueue_queued_row(&r.conn, &r.alpha, queued, None, "codex", "pendiente", None, None).unwrap();
    run(&r.conn, &r.alpha, Some(paused), "paused", None);
    run(&r.conn, &r.alpha, Some(busy), "running", None);
    // PM de Codex con solo un encargo en cola (session_id NULL).
    run(&r.conn, &r.beta, None, "queued", None);

    let list = read_recent_sessions(&r.conn, &[r.alpha.clone(), r.beta.clone()], 10).unwrap();
    let by_id = |id| list.iter().find(|s| s.session_id == Some(id)).unwrap();
    assert!(!by_id(queued).running, "en cola no es ejecución: {list:?}");
    assert!(!by_id(paused).running, "pausado no es ejecución: {list:?}");
    assert!(by_id(busy).running, "el turno real sí está en marcha");
    let pm = list.iter().find(|s| s.is_pm && s.project == r.beta).unwrap();
    assert!(!pm.running, "el PM con un encargo en cola no está ejecutando: {pm:?}");
}

#[test]
fn every_item_belongs_to_a_requested_canonical_project() {
    let r = root();
    let a = session(&r.conn, &r.alpha, "xavi");
    let b = session(&r.conn, &r.beta, "iniesta");
    run(&r.conn, &r.alpha, Some(a), "completed", Some(2000));
    run(&r.conn, &r.beta, Some(b), "failed", Some(3000));
    r.conn.execute(
        "INSERT INTO tasks(project,title,goal,criteria,priority,risk,status) VALUES(?1,'A abierta','g','c','normal','low','ready'),
         (?2,'B abierta','g','c','normal','low','ready'),(?1,'A hecha','g','c','normal','low','done'),(?2,'B hecha','g','c','normal','low','done')",
        params![&r.alpha, &r.beta],
    ).unwrap();

    // Solo A: nada de B aparece en Kanban, sesiones ni actividad.
    let only_a = std::slice::from_ref(&r.alpha);
    let summaries = read_summaries(&r.conn, only_a, Some(&r.alpha)).unwrap();
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].tasks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["A abierta"]);
    assert!(summaries[0].sessions.iter().all(|s| s.project == r.alpha));
    assert!(read_recent_sessions(&r.conn, only_a, 10).unwrap().iter().all(|s| s.project == r.alpha));
    let activity = read_home_activity(&r.conn, only_a, 20).unwrap();
    assert!(!activity.is_empty());
    assert!(activity.iter().all(|i| i.project == r.alpha), "{activity:?}");

    // A y B: cada elemento conserva su propietario exacto.
    let both = [r.alpha.clone(), r.beta.clone()];
    for s in read_summaries(&r.conn, &both, None).unwrap() {
        let expected = if s.path == r.alpha { "A abierta" } else { "B abierta" };
        assert_eq!(s.tasks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), [expected]);
        assert!(s.sessions.is_empty(), "sin foco no se cargan sesiones");
    }
    for item in read_home_activity(&r.conn, &both, 20).unwrap() {
        if let Some(task) = item.task_id {
            let owner: String = r.conn.query_row("SELECT project FROM tasks WHERE id=?1", [task], |row| row.get(0)).unwrap();
            assert_eq!(owner, item.project);
        }
        if let Some(session) = item.session_id {
            assert_eq!(db::session_any(&r.conn, session).unwrap().unwrap().project, item.project);
        }
    }
}

#[test]
fn empty_missing_non_canonical_and_corrupt_projects_are_safe() {
    let r = root();
    // Vacío: sin filas de nada.
    let empty = read_summaries(&r.conn, std::slice::from_ref(&r.alpha), Some(&r.alpha)).unwrap();
    assert_eq!(empty.len(), 1);
    assert!(empty[0].tasks.is_empty() && empty[0].sessions.is_empty() && empty[0].work.is_none());
    assert!(read_recent_sessions(&r.conn, std::slice::from_ref(&r.alpha), 10).unwrap().is_empty());
    assert!(read_home_activity(&r.conn, std::slice::from_ref(&r.alpha), 10).unwrap().is_empty());

    // Ruta archivada o borrada, fuera de la raíz o no canónica: se descarta sin error.
    let gone = r.dir.join("archivado").to_string_lossy().into_owned();
    let outside = std::env::temp_dir().to_string_lossy().into_owned();
    let dotted = format!("{}/../alpha", r.alpha);
    r.conn.execute(
        "INSERT INTO tasks(project,title,goal,criteria,priority,risk,status) VALUES(?1,'fantasma','g','c','normal','low','ready')",
        [&gone],
    ).unwrap();
    let scope = [gone.clone(), outside, dotted];
    assert!(read_summaries(&r.conn, &scope, Some(&gone)).unwrap().is_empty());
    assert!(read_recent_sessions(&r.conn, &scope, 10).unwrap().is_empty());
    assert!(read_home_activity(&r.conn, &scope, 10).unwrap().is_empty());

    // Instantánea de PR corrupta: no rompe Inicio y no inventa entregas abiertas.
    r.conn.execute(
        "INSERT INTO github_pulls(project,repository,number,branch,snapshot,observed_at) VALUES(?1,'o/r',7,'rota','{no-json',100)",
        [&r.alpha],
    ).unwrap();
    let summaries = read_summaries(&r.conn, std::slice::from_ref(&r.alpha), None).unwrap();
    assert!(summaries[0].observations.is_empty());
    let activity = read_home_activity(&r.conn, std::slice::from_ref(&r.alpha), 10).unwrap();
    let pr = activity.iter().find(|i| i.id.starts_with("pr:")).unwrap();
    assert_eq!((pr.phase.as_str(), pr.detail.as_deref()), ("history", None));
}

/// H1/B-05: Inicio nunca toma el escritor único `state.db`; lee del pool WAL y lanza Git
/// después de soltar SQLite.
#[test]
fn home_never_holds_the_writer_lock_and_runs_git_after_reading() {
    let source = include_str!("../../src/home.rs");
    let body = source.split("#[cfg(test)]").next().unwrap();
    assert!(!body.contains("state.db.lock"), "home.rs no debe tomar el escritor único");
    assert!(!body.contains(".db.lock("));
    let summary = &body[body.find("pub async fn home_summary").unwrap()..];
    let read = summary.find("read_cmd").unwrap();
    let git = summary.find("git::head_at").unwrap();
    assert!(read < git && summary[read..git].contains("})?;"), "Git se ejecuta tras cerrar la lectura");
    for command in ["pub async fn recent_sessions", "pub async fn home_activity"] {
        let at = body.find(command).unwrap();
        assert!(body[at..].split("#[tauri::command]").next().unwrap().contains("background_db_read"));
    }
}
