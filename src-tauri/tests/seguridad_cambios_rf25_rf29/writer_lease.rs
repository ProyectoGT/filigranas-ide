//! RF-25: liberación limpia de las reservas de escritor.
//!
//! Submódulo de `writer_lease` enlazado con `#[cfg(test)] #[path]`. Cada caso
//! crea y borra su propio directorio temporal y su propia base SQLite; nunca
//! se abre un perfil del usuario.

use std::time::Duration;

use rusqlite::Connection;

use super::*;

struct Fixture {
    root: std::path::PathBuf,
    checkout_a: std::path::PathBuf,
    checkout_b: std::path::PathBuf,
    db_path: std::path::PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("filigranas-wl-sec-{}", uuid::Uuid::new_v4()));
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
        Self { root, checkout_a, checkout_b, db_path }
    }

    fn conn(&self) -> Connection {
        let conn = Connection::open(&self.db_path).unwrap();
        conn.busy_timeout(Duration::from_secs(2)).unwrap();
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

/// RF-25: cerrar un run libera solo su propia reserva y solo si el run terminó.
/// El checkout y el trabajo del otro escritor quedan intactos.
#[test]
fn finish_releases_only_the_run_that_ended() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let proj_a = crate::paths::to_string(&f.checkout_a);
    let proj_b = crate::paths::to_string(&f.checkout_b);
    let r1 = f.new_run(&mut conn, &proj_a, "s1");
    let r2 = f.new_run(&mut conn, &proj_b, "s2");
    acquire(&mut conn, &f.checkout_a, r1, None).unwrap();
    let l2 = acquire(&mut conn, &f.checkout_b, r2, None).unwrap();

    // Trabajo ajeno en cada checkout: no debe perderse al liberar reservas.
    std::fs::write(f.checkout_a.join("trabajo-a.txt"), "a\n").unwrap();
    std::fs::write(f.checkout_b.join("trabajo-b.txt"), "b\n").unwrap();

    runs::finish(&conn, r1, "completed").unwrap();
    let leases = list(&conn, None).unwrap();
    assert_eq!(leases.len(), 1, "solo queda la reserva del run activo");
    assert_eq!(leases[0].checkout, l2.checkout);
    assert_eq!(std::fs::read_to_string(f.checkout_a.join("trabajo-a.txt")).unwrap(), "a\n");
    assert_eq!(std::fs::read_to_string(f.checkout_b.join("trabajo-b.txt")).unwrap(), "b\n");

    // El checkout liberado se puede reservar de nuevo; el ocupado sigue ocupado.
    let r3 = f.new_run(&mut conn, &proj_a, "s3");
    assert!(acquire(&mut conn, &f.checkout_a, r3, None).is_ok());
    let r4 = f.new_run(&mut conn, &proj_b, "s4");
    assert_eq!(acquire(&mut conn, &f.checkout_b, r4, None).unwrap_err(), "checkout_writer_busy");
    drop(conn);
}

/// RF-25: una reserva `uncertain` (cierre abrupto) no se libera en silencio al
/// terminar el run: se retiene de forma conservadora, sigue bloqueando el
/// checkout y solo la reconciliación con salida confirmada la libera.
#[test]
fn uncertain_lease_survives_finish_until_confirmed_reconciliation() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let proj = crate::paths::to_string(&f.checkout_a);
    let r1 = f.new_run(&mut conn, &proj, "s1");
    let r2 = f.new_run(&mut conn, &proj, "s2");
    let l1 = acquire(&mut conn, &f.checkout_a, r1, None).unwrap();
    let fenced = mark_uncertain(&conn, &l1, true).unwrap();
    assert!(fenced.uncertain);
    assert_eq!(fenced.generation, l1.generation + 1);

    // El run termina, pero la reserva dudosa se retiene (nunca fail-open).
    runs::finish(&conn, r1, "completed").unwrap();
    let leases = list(&conn, None).unwrap();
    assert_eq!(leases.len(), 1);
    assert_eq!(acquire(&mut conn, &f.checkout_a, r2, None).unwrap_err(), "checkout_writer_busy");

    // La reconciliación exige confirmar la salida del proceso; solo entonces
    // el checkout queda libre para el siguiente escritor.
    assert_eq!(
        reconcile(&conn, &fenced.host_id, &fenced.checkout, fenced.run_id, fenced.generation, false).unwrap_err(),
        "reconcile_requires_confirmed_exit"
    );
    assert!(reconcile(&conn, &fenced.host_id, &fenced.checkout, fenced.run_id, fenced.generation, true).unwrap());
    assert!(list(&conn, None).unwrap().is_empty());
    assert!(acquire(&mut conn, &f.checkout_a, r2, None).is_ok());
    drop(conn);
}

/// El lease exige un checkout existente: no se puede reservar una carpeta que
/// no está en disco (coherente con la comprobación canónica de la admisión).
#[test]
fn acquire_requires_an_existing_checkout_directory() {
    let f = Fixture::new();
    let mut conn = f.conn();
    let proj = crate::paths::to_string(&f.root);
    let r1 = f.new_run(&mut conn, &proj, "s1");
    let missing = f.root.join("no-existe");
    assert_eq!(acquire(&mut conn, &missing, r1, None).unwrap_err(), "checkout_directory_unavailable");
    drop(conn);
}
