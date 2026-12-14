//! H1 / B-05 / RF-14: la evidencia QA se escribe en disco sin retener
//! `state.db`; el registro en base de datos se hace después, con el cerrojo.

use std::sync::Mutex;

use rusqlite::Connection;

use super::*;

#[test]
fn escribe_la_evidencia_sin_retener_el_cerrojo_de_la_base() {
    let dir = std::env::temp_dir().join(format!("filigranas-h1-qa-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let db = Mutex::new(Connection::open_in_memory().unwrap());
    db.lock()
        .unwrap()
        .execute_batch("CREATE TABLE qa_evidence(run_id TEXT, sequence INTEGER, status TEXT, path TEXT)")
        .unwrap();
    let file = dir.join("0001.json");
    let mut lock_free_during_write = None;
    persist_evidence(
        &db,
        &file,
        b"{\"ok\":true}",
        |path, bytes| {
            lock_free_during_write = Some(db.try_lock().is_ok());
            std::fs::write(path, bytes)
        },
        |conn| {
            conn.execute(
                "INSERT INTO qa_evidence VALUES('r',1,'pending',?1)",
                [file.to_string_lossy()],
            )
            .map(|_| ())
            .map_err(crate::err)
        },
    )
    .unwrap();
    assert_eq!(lock_free_during_write, Some(true), "la E/S de disco no debe ocurrir con state.db bloqueado");
    let n: i64 = db.lock().unwrap().query_row("SELECT count(*) FROM qa_evidence", [], |r| r.get(0)).unwrap();
    assert_eq!(n, 1);
    assert_eq!(std::fs::read(&file).unwrap(), b"{\"ok\":true}");
    drop(db);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn si_falla_el_disco_no_se_registra_evidencia_fantasma() {
    let db = Mutex::new(Connection::open_in_memory().unwrap());
    let missing = std::env::temp_dir().join(format!("filigranas-h1-qa-missing-{}", uuid::Uuid::new_v4())).join("0001.json");
    let mut recorded = false;
    let res = persist_evidence(&db, &missing, b"{}", |p, b| std::fs::write(p, b), |_| {
        recorded = true;
        Ok(())
    });
    assert!(res.is_err());
    assert!(!recorded);
    drop(db);
}
