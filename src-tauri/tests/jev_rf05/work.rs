//! CA-04 / CA-08: aislamiento A/B de los flujos de trabajo (`work.rs`).
//!
//! Enlazado desde `src/work.rs` con `#[cfg(test)] #[path]`. SQLite en memoria,
//! sin Git ni red: los caminos probados no ejecutan `git`.
use super::*;

const A: &str = "/tmp/filigranas-rf05-work-a";
const B: &str = "/tmp/filigranas-rf05-work-b";
const SECRETO_B: &str = "Objetivo privado del proyecto B";

struct Fixture { conn: Connection, work_a: i64, work_b: i64, linked_b: i64, unlinked_b: i64, main_b: i64 }

fn fixture() -> Fixture {
    let conn = db::open(Path::new(":memory:")).unwrap();
    let work = |project: &str, objective: &str, checkout: Option<&str>| {
        conn.execute("INSERT INTO work_sessions(project,objective,branch,base_commit,state,tests,evidence,reviewed_head,checkout)
            VALUES(?1,?2,'feat/x','base','active','passed','evidencia','abc',?3)", params![project, objective, checkout]).unwrap();
        conn.last_insert_rowid()
    };
    let work_a = work(A, "Objetivo de A", None);
    let checkout_b = format!("{B}-wt");
    let work_b = work(B, SECRETO_B, Some(&checkout_b));
    let linked_b = db::create_session(&conn, B, "claude", "b1", &["Agente B"]).unwrap().id;
    db::set_session_worktree(&conn, linked_b, &checkout_b, "feat/x", "main", "base").unwrap();
    conn.execute("INSERT INTO work_agents(session_id,work_id) VALUES(?1,?2)", params![linked_b, work_b]).unwrap();
    let unlinked_b = db::create_session(&conn, B, "claude", "b2", &["Agente B2"]).unwrap().id;
    db::set_session_worktree(&conn, unlinked_b, &format!("{B}-otro"), "feat/y", "main", "base").unwrap();
    let main_b = db::create_session(&conn, B, "codex", "", &["Agente B3"]).unwrap().id;
    Fixture { conn, work_a, work_b, linked_b, unlinked_b, main_b }
}

fn evidencia(conn: &Connection, work: i64) -> (Option<String>, Option<String>, Option<String>) {
    conn.query_row("SELECT tests,evidence,reviewed_head FROM work_sessions WHERE id=?1", [work], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap()
}

fn intacta() -> (Option<String>, Option<String>, Option<String>) { (Some("passed".into()), Some("evidencia".into()), Some("abc".into())) }

/// Defecto 3 (rojo→verde): una sesión de B consultada con el proyecto A
/// invalidaba la evidencia de B (o la de A) y filtraba el objetivo de B.
#[test]
fn ca04_una_sesion_de_b_no_altera_ni_lee_el_trabajo_de_a_o_b_desde_a() {
    let f = fixture();
    for s in [f.linked_b, f.unlinked_b, f.main_b] {
        let _ = before_turn(&f.conn, A, Some(s));
        assert_eq!(evidencia(&f.conn, f.work_b), intacta(), "sesión {s}: B intacto");
        assert_eq!(evidencia(&f.conn, f.work_a), intacta(), "sesión {s}: A intacto");
        let ctx = context(&f.conn, A, Some(s), "hola".into()).unwrap();
        assert!(!ctx.contains(SECRETO_B) && !ctx.contains("Objetivo de A"), "sesión {s}: {ctx}");
        join(&f.conn, A, s).unwrap();
        let link: Option<i64> = f.conn.query_row("SELECT work_id FROM work_agents WHERE session_id=?1", [s], |r| r.get(0)).optional().unwrap();
        assert_ne!(link, Some(f.work_a), "sesión {s}: nunca se vincula al trabajo de A");
    }
    // Control positivo: con su propio proyecto, la sesión vinculada ve y
    // reinicia la evidencia de su trabajo, como antes.
    let ctx = context(&f.conn, B, Some(f.linked_b), "hola".into()).unwrap();
    assert!(ctx.contains(SECRETO_B), "{ctx}");
    before_turn(&f.conn, B, Some(f.linked_b)).unwrap();
    assert_eq!(evidencia(&f.conn, f.work_b), (None, None, None));
    assert_eq!(evidencia(&f.conn, f.work_a), intacta());
}

#[test]
fn ca04_listados_y_cierres_por_proyecto() {
    let f = fixture();
    assert_eq!(list_active(&f.conn, A).unwrap().iter().map(|w| w.id).collect::<Vec<_>>(), vec![f.work_a]);
    assert_eq!(list_active(&f.conn, B).unwrap().iter().map(|w| w.id).collect::<Vec<_>>(), vec![f.work_b]);
    assert_eq!(current(&f.conn, A).unwrap().map(|w| w.id), Some(f.work_a));
    assert!(current(&f.conn, B).unwrap().is_none(), "el trabajo aislado de B no sustituye al principal");
    // La reconciliación de una PR de B con el proyecto A no cierra nada.
    f.conn.execute("UPDATE work_sessions SET state='review'", []).unwrap();
    reconcile_pull(&f.conn, A, "feat/x", "abc", "main", "https://example.invalid/pr/1").unwrap();
    let estado_b: String = f.conn.query_row("SELECT state FROM work_sessions WHERE id=?1", [f.work_b], |r| r.get(0)).unwrap();
    assert_eq!(estado_b, "review");
    // `assign` rechaza una sesión de otro proyecto antes de tocar nada.
    let error = assign(&f.conn, A, f.main_b, vec!["src".into()]).unwrap_err();
    assert!(error.contains("no pertenece"), "{error}");
}

#[test]
fn ca08_idle_de_a_ignora_turnos_de_b() {
    let f = fixture();
    f.conn.execute("INSERT INTO task_runs(project,scope,provider,session_id,started_ms,outcome,retry,attempt) VALUES(?1,'s','codex',?2,1,'running',0,1)",
        params![B, f.main_b]).unwrap();
    assert!(idle(&f.conn, A).is_ok());
    assert!(idle(&f.conn, B).is_err());
}
