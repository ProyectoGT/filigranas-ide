//! B-06: los pendientes pausados sobreviven a un reinicio real de SQLite sin ocupar cupo,
//! se reanudan una sola vez y cancelar un pendiente nunca dispara su ejecución.

use super::*;
use std::path::PathBuf;

const P: &str = "/repo/b06";

struct Disco(PathBuf);
impl Drop for Disco {
    fn drop(&mut self) {
        for ext in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{ext}", self.0.display()));
        }
    }
}

fn disco(tag: &str) -> Disco {
    Disco(std::env::temp_dir().join(format!("b06-{tag}-{}.sqlite", uuid::Uuid::new_v4())))
}

/// Reinicio real: se cierra la conexión y se reabre el archivo, como al relanzar la app.
fn reiniciar(conn: Connection, file: &Disco) -> Connection {
    drop(conn);
    let conn = crate::db::open(&file.0).unwrap();
    recovery(&conn).unwrap();
    conn
}

fn sesion(conn: &Connection, n: i64) -> i64 {
    conn.execute("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(?1,?2,'t','g','c','normal','low','ready')", params![n, P]).unwrap();
    let name = format!("s{n}");
    let s = crate::db::create_session(conn, P, "claude", &name, &[name.as_str()]).unwrap().id;
    crate::db::set_session_delegated_by_pm(conn, s, None, Some(&name)).unwrap();
    s
}

fn estado(conn: &Connection, run: i64) -> String {
    conn.query_row("SELECT outcome || ':' || (ended_ms IS NULL) FROM task_runs WHERE id=?1", [run], |r| r.get(0)).unwrap()
}

fn arrancar(conn: &Connection, run: i64, session: i64, task: i64) -> CmdResult<i64> {
    let tx = conn.unchecked_transaction().unwrap();
    let id = begin_prepared(&tx, P, &session_scope(session), "claude", Some(session), Some(task), Some(run))?;
    tx.commit().unwrap();
    Ok(id)
}

#[test]
fn b06_pausado_sobrevive_al_reinicio_sin_cupo_y_se_reanuda_una_sola_vez() {
    let file = disco("pausa");
    let mut conn = crate::db::open(&file.0).unwrap();
    conn.execute_batch(&format!("INSERT INTO settings(key,value) VALUES('tasks.parallel:{P}','1'),('provider-concurrency:claude','1');")).unwrap();
    let (s1, s2) = (sesion(&conn, 1), sesion(&conn, 2));
    let pausado = enqueue_queued_row(&conn, P, s1, Some(1), "claude", "pausado literal", Some("high"), None).unwrap();
    let normal = enqueue_queued_row(&conn, P, s2, Some(2), "claude", "normal", None, None).unwrap();
    set_queued_paused(&conn, P, pausado, true).unwrap();

    conn = reiniciar(conn, &file);
    assert_eq!(estado(&conn, pausado), "paused:1", "la pausa persiste y no se reanuda sola");
    let item = list_queued(&conn, P, Some(s1)).unwrap().pop().unwrap();
    assert_eq!((item.prompt.as_str(), item.effort.as_deref(), item.outcome.as_str()), ("pausado literal", Some("high"), "paused"));
    assert_eq!((technical_active(&conn, P).unwrap(), provider_active(&conn, "claude", None).unwrap()), (0, 0), "no ocupa cupo");

    // Con cupo 1, el pausado no bloquea al otro pendiente.
    assert_eq!(claim_queued(&conn).unwrap().map(|c| c.0), Some(normal));
    arrancar(&conn, normal, s2, 2).unwrap();
    assert_eq!(claim_queued(&conn).unwrap(), None);

    // Reanudar no salta el cupo ni duplica: espera a que termine el que corre.
    set_queued_paused(&conn, P, pausado, false).unwrap();
    assert!(set_queued_paused(&conn, P, pausado, false).is_err(), "reanudar dos veces no crea otro intento");
    assert_eq!(claim_queued(&conn).unwrap(), None, "sin cupo sigue en cola");
    finish(&conn, normal, "completed").unwrap();

    conn = reiniciar(conn, &file);
    let claim = claim_queued(&conn).unwrap().expect("reanudado y con cupo");
    assert_eq!((claim.0, claim.2.as_str(), claim.3.as_deref()), (pausado, "pausado literal", Some("high")));
    assert_eq!(claim_queued(&conn).unwrap(), None, "una sola reclamación");
    arrancar(&conn, pausado, s1, 1).unwrap();
    assert!(arrancar(&conn, pausado, s1, 1).is_err(), "el mismo intento no se despacha dos veces");
    assert!(set_queued_paused(&conn, P, pausado, true).is_err(), "no se pausa como pendiente lo que ya corre");
    let filas: i64 = conn.query_row("SELECT count(*) FROM task_runs WHERE session_id=?1", [s1], |r| r.get(0)).unwrap();
    assert_eq!(filas, 1, "sin filas duplicadas tras pausa, reinicios y reanudación");
}

#[test]
fn b06_cancelar_en_cola_o_pausado_nunca_dispara_ejecucion_ni_tras_reiniciar() {
    let file = disco("cancel");
    let mut conn = crate::db::open(&file.0).unwrap();
    let (s1, s2) = (sesion(&conn, 1), sesion(&conn, 2));
    let en_cola = enqueue_queued_row(&conn, P, s1, Some(1), "claude", "a", None, None).unwrap();
    let pausado = enqueue_queued_row(&conn, P, s2, Some(2), "claude", "b", None, None).unwrap();
    set_queued_paused(&conn, P, pausado, true).unwrap();

    assert!(cancel_open_run(&conn, "/otro", en_cola).is_err(), "no se cancela desde otro proyecto");
    assert_eq!(estado(&conn, en_cola), "queued:1");
    assert_eq!(cancel_open_run(&conn, P, en_cola).unwrap(), CancelTarget::Cancelled);
    conn = reiniciar(conn, &file);
    assert_eq!(cancel_open_run(&conn, P, pausado).unwrap(), CancelTarget::Cancelled);
    assert!(cancel_open_run(&conn, P, pausado).is_err(), "cancelar es idempotente: ya no está abierto");

    conn = reiniciar(conn, &file);
    for run in [en_cola, pausado] { assert_eq!(estado(&conn, run), "cancelled:0"); }
    assert!(list_queued(&conn, P, None).unwrap().is_empty());
    assert_eq!(claim_queued(&conn).unwrap(), None, "nada cancelado vuelve a la cola");
    assert!(set_queued_paused(&conn, P, pausado, false).is_err(), "no se reanuda un cancelado");
    for (run, s, t) in [(en_cola, s1, 1), (pausado, s2, 2)] {
        assert!(arrancar(&conn, run, s, t).is_err(), "un cancelado no puede despacharse");
    }
    let status: String = conn.query_row("SELECT status FROM tasks WHERE id=1", [], |r| r.get(0)).unwrap();
    assert_eq!(status, "ready", "cancelar el intento no cancela la tarea");
}

#[test]
fn b06_cancelar_decide_con_el_estado_vigente_y_no_cierra_un_intento_ya_reclamado() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let s1 = sesion(&conn, 1);
    let run = enqueue_queued_row(&conn, P, s1, Some(1), "claude", "a", None, None).unwrap();
    // El despachador lo reclama antes de que llegue la cancelación.
    assert_eq!(claim_queued(&conn).unwrap().map(|c| c.0), Some(run));
    assert!(cancel_open_run(&conn, P, run).unwrap_err().contains("arrancando"));
    assert_eq!(estado(&conn, run), "preparing:1", "no se marca cancelled mientras arranca");
    arrancar(&conn, run, s1, 1).unwrap();
    assert_eq!(cancel_open_run(&conn, P, run).unwrap(), CancelTarget::Live {
        provider: "claude".into(), scope: session_scope(s1), session: Some(s1),
    });
    assert_eq!(estado(&conn, run), "running:1", "un intento vivo se interrumpe en su proveedor, no se cierra en SQLite");
}
