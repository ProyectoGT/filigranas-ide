//! Reserva atómica de escritor único por `(host_id, checkout)` (WS-02 P0).
//!
//! Promueve el diseño verificado en `writer_admission_probe.rs` a tabla de producción
//! (`checkout_writer_leases`), con reservas `IMMEDIATE`, fencing por `generation`,
//! distinción entre conflicto de PK/UNIQUE vs FK, y reconciliación conservadora de
//! leases `uncertain`.

use std::path::Path;

use rusqlite::{params, Connection};
#[cfg(test)]
use rusqlite::TransactionBehavior;
use serde::Serialize;

use crate::{db, runs, AppState, CmdResult};

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WriterLease {
    pub host_id: String,
    pub checkout: String,
    pub run_id: i64,
    pub session_id: Option<i64>,
    pub generation: i64,
    pub uncertain: bool,
    pub acquired_at: i64,
    pub updated_at: i64,
}

pub(crate) fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS checkout_writer_leases (
             host_id     TEXT NOT NULL,
             checkout    TEXT NOT NULL,
             run_id      INTEGER NOT NULL UNIQUE REFERENCES task_runs(id),
             session_id  INTEGER,
             generation  INTEGER NOT NULL DEFAULT 1,
             uncertain   INTEGER NOT NULL DEFAULT 0,
             acquired_at INTEGER NOT NULL DEFAULT (unixepoch()),
             updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
             PRIMARY KEY (host_id, checkout)
         );
         CREATE INDEX IF NOT EXISTS checkout_writer_leases_host
             ON checkout_writer_leases(host_id, uncertain);",
    )
}

fn read_lease(row: &rusqlite::Row) -> rusqlite::Result<WriterLease> {
    Ok(WriterLease {
        host_id: row.get(0)?,
        checkout: row.get(1)?,
        run_id: row.get(2)?,
        session_id: row.get(3)?,
        generation: row.get(4)?,
        uncertain: row.get::<_, i64>(5)? != 0,
        acquired_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

fn canonical_checkout(path: &Path) -> CmdResult<String> {
    if !path.is_dir() {
        return Err("checkout_directory_unavailable".into());
    }
    let canonical = crate::paths::canonical(path).map_err(crate::err)?;
    Ok(crate::paths::to_string(&canonical))
}

/// Versión transaccional de `acquire`: permite adquirir el lease dentro de la
/// misma transacción que crea el `task_run` (`runs::begin_prepared`).
pub(crate) fn acquire_in_tx(
    tx: &rusqlite::Transaction<'_>,
    checkout_path: &Path,
    run_id: i64,
    session_id: Option<i64>,
) -> CmdResult<WriterLease> {
    let checkout = canonical_checkout(checkout_path)?;
    let host_id = db::host_id(tx).map_err(crate::err)?;
    let inserted = tx.execute(
        "INSERT INTO checkout_writer_leases(host_id, checkout, run_id, session_id, generation, uncertain)
         VALUES(?1, ?2, ?3, ?4, 1, 0)",
        params![host_id, checkout, run_id, session_id],
    );
    match inserted {
        Ok(1) => {}
        Err(rusqlite::Error::SqliteFailure(code, _)) => match code.extended_code {
            rusqlite::ffi::SQLITE_CONSTRAINT_PRIMARYKEY
            | rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE => {
                return Err("checkout_writer_busy".into());
            }
            rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY => {
                return Err("checkout_writer_invalid_run".into());
            }
            _ => return Err(crate::err(rusqlite::Error::SqliteFailure(code, None))),
        },
        Err(err) => return Err(crate::err(err)),
        other => return Err(format!("unexpected_writer_lease_insert: {other:?}")),
    }
    tx.query_row(
        "SELECT host_id, checkout, run_id, session_id, generation, uncertain, acquired_at, updated_at
         FROM checkout_writer_leases WHERE host_id = ?1 AND checkout = ?2",
        params![host_id, checkout],
        read_lease,
    )
    .map_err(crate::err)
}

/// Adquiere de forma atómica (`IMMEDIATE`) el lease de escritor único para
/// `(host_id, checkout)`. Distingue conflicto de PK/UNIQUE (`checkout_writer_busy`)
/// de violación de clave foránea (`checkout_writer_invalid_run`).
#[cfg(test)]
pub fn acquire(
    conn: &mut Connection,
    checkout_path: &Path,
    run_id: i64,
    session_id: Option<i64>,
) -> CmdResult<WriterLease> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(crate::err)?;
    let lease = acquire_in_tx(&tx, checkout_path, run_id, session_id)?;
    tx.commit().map_err(crate::err)?;
    Ok(lease)
}

/// Libera un lease normal (`uncertain = 0`) cuando el `task_run` asociado
/// ya registró fin en `runs::finish`. Los leases `uncertain = 1` se retienen
/// de forma conservadora hasta reconciliación explícita.
pub(crate) fn release_for_run(conn: &Connection, run_id: i64) -> rusqlite::Result<usize> {
    conn.execute(
        "DELETE FROM checkout_writer_leases
         WHERE run_id = ?1 AND uncertain = 0
           AND EXISTS(SELECT 1 FROM task_runs WHERE id = ?1 AND ended_ms IS NOT NULL)",
        [run_id],
    )
}

/// En arranque tras cierre abrupto (`runs::recovery`), marca cualquier lease
/// superviviente como `uncertain = 1` e incrementa su `generation` (fencing)
/// sin liberar el checkout silenciosamente.
pub(crate) fn mark_all_uncertain_on_recovery(tx: &rusqlite::Transaction<'_>) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE checkout_writer_leases
         SET uncertain = 1, generation = generation + 1, updated_at = unixepoch()",
        [],
    )
}

/// Marca el lease como `uncertain` y, opcionalmente, incrementa `generation`
/// para invalidar tokens obsoletos (fencing).
#[cfg(test)]
pub fn mark_uncertain(
    conn: &Connection,
    lease: &WriterLease,
    bump_generation: bool,
) -> CmdResult<WriterLease> {
    let next_gen = lease.generation + i64::from(bump_generation);
    let changed = conn
        .execute(
            "UPDATE checkout_writer_leases
             SET uncertain = 1, generation = ?5, updated_at = unixepoch()
             WHERE host_id = ?1 AND checkout = ?2 AND run_id = ?3 AND generation = ?4",
            params![
                lease.host_id,
                lease.checkout,
                lease.run_id,
                lease.generation,
                next_gen
            ],
        )
        .map_err(crate::err)?;
    if changed != 1 {
        return Err("writer_lease_fenced".into());
    }
    conn.query_row(
        "SELECT host_id, checkout, run_id, session_id, generation, uncertain, acquired_at, updated_at
         FROM checkout_writer_leases WHERE host_id = ?1 AND checkout = ?2",
        params![lease.host_id, lease.checkout],
        read_lease,
    )
    .map_err(crate::err)
}

/// Libera el lease solo si coincide `(host_id, checkout, run_id, generation)` y
/// el `task_run` asociado ya registró fin (`ended_ms IS NOT NULL`).
#[cfg(test)]
pub fn release(conn: &Connection, lease: &WriterLease) -> CmdResult<bool> {
    let deleted = conn
        .execute(
            "DELETE FROM checkout_writer_leases
             WHERE host_id = ?1 AND checkout = ?2 AND run_id = ?3 AND generation = ?4
               AND EXISTS(SELECT 1 FROM task_runs WHERE id = ?3 AND ended_ms IS NOT NULL)",
            params![lease.host_id, lease.checkout, lease.run_id, lease.generation],
        )
        .map_err(crate::err)?;
    Ok(deleted == 1)
}

/// Reconciliación explícita de un lease `uncertain`: exige confirmación de que el
/// proceso subyacente terminó antes de liberar la reserva.
pub fn reconcile(
    conn: &Connection,
    host_id: &str,
    checkout: &str,
    run_id: i64,
    generation: i64,
    process_confirmed_exited: bool,
) -> CmdResult<bool> {
    if !process_confirmed_exited {
        return Err("reconcile_requires_confirmed_exit".into());
    }
    let exists: bool = conn
        .query_row(
            "SELECT EXISTS(
                 SELECT 1 FROM checkout_writer_leases
                 WHERE host_id = ?1 AND checkout = ?2 AND run_id = ?3 AND generation = ?4
             )",
            params![host_id, checkout, run_id, generation],
            |r| r.get(0),
        )
        .map_err(crate::err)?;
    if !exists {
        return Ok(false);
    }
    let _ = runs::finish(conn, run_id, "reconciled");
    let deleted = conn
        .execute(
            "DELETE FROM checkout_writer_leases
             WHERE host_id = ?1 AND checkout = ?2 AND run_id = ?3 AND generation = ?4
               AND EXISTS(SELECT 1 FROM task_runs WHERE id = ?3 AND ended_ms IS NOT NULL)",
            params![host_id, checkout, run_id, generation],
        )
        .map_err(crate::err)?;
    Ok(deleted == 1)
}

pub fn list(conn: &Connection, host_id: Option<&str>) -> CmdResult<Vec<WriterLease>> {
    if let Some(host) = host_id {
        let mut stmt = conn
            .prepare(
                "SELECT host_id, checkout, run_id, session_id, generation, uncertain, acquired_at, updated_at
                 FROM checkout_writer_leases WHERE host_id = ?1 ORDER BY acquired_at DESC",
            )
            .map_err(crate::err)?;
        let rows = stmt
            .query_map([host], read_lease)
            .map_err(crate::err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(crate::err)?;
        return Ok(rows);
    }
    let mut stmt = conn
        .prepare(
            "SELECT host_id, checkout, run_id, session_id, generation, uncertain, acquired_at, updated_at
             FROM checkout_writer_leases ORDER BY acquired_at DESC",
        )
        .map_err(crate::err)?;
    let rows = stmt
        .query_map([], read_lease)
        .map_err(crate::err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(crate::err)?;
    Ok(rows)
}

#[tauri::command]
pub(crate) fn writer_lease_list(
    state: tauri::State<AppState>,
    host_id: Option<String>,
) -> CmdResult<Vec<WriterLease>> {
    let conn = state.db.lock().map_err(crate::err)?;
    list(&conn, host_id.as_deref())
}

#[tauri::command]
pub(crate) fn writer_lease_reconcile(
    state: tauri::State<AppState>,
    host_id: String,
    checkout: String,
    run_id: i64,
    generation: i64,
    confirmed_exited: bool,
) -> CmdResult<bool> {
    let conn = state.db.lock().map_err(crate::err)?;
    reconcile(&conn, &host_id, &checkout, run_id, generation, confirmed_exited)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        path::PathBuf,
        sync::{Arc, Barrier},
        thread,
        time::Duration,
    };

    struct Fixture {
        root: PathBuf,
        checkout_a: PathBuf,
        checkout_b: PathBuf,
        db_path: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!(
                "filigranas-writer-lease-{}",
                uuid::Uuid::new_v4()
            ));
            let checkout_a = root.join("checkout-a");
            let checkout_b = root.join("checkout-b");
            std::fs::create_dir_all(&checkout_a).unwrap();
            std::fs::create_dir_all(&checkout_b).unwrap();
            let root = crate::paths::canonical(&root).unwrap();
            let checkout_a = root.join("checkout-a");
            let checkout_b = root.join("checkout-b");
            let db_path = root.join("profile.db");
            let conn = db::open(&db_path).unwrap();
            db::host_id(&conn).unwrap();
            drop(conn);
            Self {
                root,
                checkout_a,
                checkout_b,
                db_path,
            }
        }

        fn conn(&self) -> Connection {
            let conn = Connection::open(&self.db_path).unwrap();
            // Holgura para runners cargados (Windows CI): con 2 s el escritor
            // perdedor podía agotar la espera de `BEGIN IMMEDIATE` y fallar con
            // `database is locked` antes de llegar al conflicto de clave primaria.
            conn.busy_timeout(Duration::from_secs(30)).unwrap();
            conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
            conn
        }

        fn new_run(&self, conn: &mut Connection, project: &str, scope: &str) -> i64 {
            let tx = conn.transaction().unwrap();
            let id = runs::begin(&tx, project, scope, "claude", None, None).unwrap();
            tx.commit().unwrap();
            id
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn concurrent_writers_on_same_checkout_admit_exactly_one() {
        let f = Fixture::new();
        let proj = crate::paths::to_string(&f.checkout_a);
        let mut setup = f.conn();
        let r1 = f.new_run(&mut setup, &proj, "s1");
        let r2 = f.new_run(&mut setup, &proj, "s2");
        drop(setup);

        let mut c1 = f.conn();
        let mut c2 = f.conn();
        let p1 = f.checkout_a.clone();
        let p2 = f.checkout_a.clone();
        let barrier = Arc::new(Barrier::new(3));
        let b1 = barrier.clone();
        let b2 = barrier.clone();

        let t1 = thread::spawn(move || {
            b1.wait();
            acquire(&mut c1, &p1, r1, Some(1))
        });
        let t2 = thread::spawn(move || {
            b2.wait();
            acquire(&mut c2, &p2, r2, Some(2))
        });
        barrier.wait();

        let results = [t1.join().unwrap(), t2.join().unwrap()];
        let errors: Vec<&String> = results.iter().filter_map(|r| r.as_ref().err()).collect();
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1, "errores: {errors:?}");
        assert_eq!(
            results
                .iter()
                .filter(|r| matches!(r, Err(e) if e == "checkout_writer_busy"))
                .count(),
            1,
            "el perdedor debe ver el conflicto de lease, no otro error: {errors:?}"
        );
    }

    /// Reproduce Windows CI: el ganador retiene `BEGIN IMMEDIATE` más de 2 s.
    /// El perdedor debe esperar y ver `checkout_writer_busy`, no `database is locked`.
    #[test]
    fn slow_winner_still_yields_busy_conflict_not_database_locked() {
        let f = Fixture::new();
        let proj = crate::paths::to_string(&f.checkout_a);
        let mut setup = f.conn();
        let r1 = f.new_run(&mut setup, &proj, "s1");
        let r2 = f.new_run(&mut setup, &proj, "s2");
        drop(setup);

        let mut winner = f.conn();
        let tx = winner
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .unwrap();
        let mut c2 = f.conn();
        let p2 = f.checkout_a.clone();
        let loser = thread::spawn(move || acquire(&mut c2, &p2, r2, Some(2)));
        thread::sleep(Duration::from_millis(2500));
        acquire_in_tx(&tx, &f.checkout_a, r1, Some(1)).unwrap();
        tx.commit().unwrap();
        drop(winner);

        assert_eq!(loser.join().unwrap().unwrap_err(), "checkout_writer_busy");
    }

    #[test]
    fn fk_violation_is_distinguished_from_busy_conflict() {
        let f = Fixture::new();
        let mut conn = f.conn();
        let err = acquire(&mut conn, &f.checkout_a, 999_999, None).unwrap_err();
        assert_eq!(err, "checkout_writer_invalid_run");
        drop(conn);
    }

    #[test]
    fn distinct_checkouts_admit_in_parallel() {
        let f = Fixture::new();
        let mut conn = f.conn();
        let r1 = f.new_run(&mut conn, &crate::paths::to_string(&f.checkout_a), "s1");
        let r2 = f.new_run(&mut conn, &crate::paths::to_string(&f.checkout_b), "s2");
        let l1 = acquire(&mut conn, &f.checkout_a, r1, None).unwrap();
        let l2 = acquire(&mut conn, &f.checkout_b, r2, None).unwrap();
        assert_eq!(l1.host_id, l2.host_id);
        assert_ne!(l1.checkout, l2.checkout);
        assert_eq!(list(&conn, Some(&l1.host_id)).unwrap().len(), 2);
        drop(conn);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_alias_shares_canonical_checkout_lock() {
        let f = Fixture::new();
        let alias = f.root.join("alias-a");
        std::os::unix::fs::symlink(&f.checkout_a, &alias).unwrap();
        let mut conn = f.conn();
        let proj = crate::paths::to_string(&f.checkout_a);
        let r1 = f.new_run(&mut conn, &proj, "s1");
        let r2 = f.new_run(&mut conn, &proj, "s2");
        acquire(&mut conn, &f.checkout_a, r1, None).unwrap();
        let err = acquire(&mut conn, &alias, r2, None).unwrap_err();
        assert_eq!(err, "checkout_writer_busy");
        drop(conn);
    }

    #[test]
    fn fencing_and_reconciliation_require_generation_and_confirmed_exit() {
        let f = Fixture::new();
        let mut conn = f.conn();
        let proj = crate::paths::to_string(&f.checkout_a);
        let r1 = f.new_run(&mut conn, &proj, "s1");
        let r2 = f.new_run(&mut conn, &proj, "s2");

        let old = acquire(&mut conn, &f.checkout_a, r1, None).unwrap();
        // Run still active: release must be rejected conservatively.
        assert!(!release(&conn, &old).unwrap());

        let current = mark_uncertain(&conn, &old, true).unwrap();
        assert!(current.uncertain);
        assert_eq!(current.generation, 2);

        // Stale token cannot update or release.
        assert_eq!(
            mark_uncertain(&conn, &old, true).unwrap_err(),
            "writer_lease_fenced"
        );
        assert!(!release(&conn, &old).unwrap());

        // Reconciliation without confirmed exit is rejected.
        assert_eq!(
            reconcile(
                &conn,
                &current.host_id,
                &current.checkout,
                current.run_id,
                current.generation,
                false
            )
            .unwrap_err(),
            "reconcile_requires_confirmed_exit"
        );

        // Confirmed exit finishes run and frees the checkout.
        assert!(reconcile(
            &conn,
            &current.host_id,
            &current.checkout,
            current.run_id,
            current.generation,
            true
        )
        .unwrap());
        assert!(acquire(&mut conn, &f.checkout_a, r2, None).is_ok());
        drop(conn);
    }

    #[test]
    fn runs_finish_releases_normal_lease_and_recovery_marks_uncertain() {
        let f = Fixture::new();
        let mut conn = f.conn();
        let proj = crate::paths::to_string(&f.checkout_a);
        let r1 = f.new_run(&mut conn, &proj, "s1");
        let r2 = f.new_run(&mut conn, &proj, "s2");

        acquire(&mut conn, &f.checkout_a, r1, None).unwrap();
        runs::finish(&conn, r1, "completed").unwrap();
        assert!(list(&conn, None).unwrap().is_empty());

        let l2 = acquire(&mut conn, &f.checkout_a, r2, None).unwrap();
        runs::recovery(&conn).unwrap();
        let after = list(&conn, Some(&l2.host_id)).unwrap();
        assert_eq!(after.len(), 1);
        assert!(after[0].uncertain);
        assert_eq!(after[0].generation, l2.generation + 1);
        drop(conn);
    }
}

/// RF-25 / RF-29 / CA-08: fronteras de seguridad de cambios (`docs/validacion-v41/seguridad-cambios.md`).
#[cfg(test)]
#[path = "../tests/seguridad_cambios_rf25_rf29/writer_lease.rs"]
mod seguridad_cambios;
