//! RF-25 / RF-29 / CA-08: la admisión respeta las reservas de escritor reales.
//!
//! Submódulo de `admission` enlazado con `#[cfg(test)] #[path]`; la carpeta no
//! tiene `main.rs`, así que Cargo no la compila como prueba de integración
//! aparte. Cada caso crea y borra su propio directorio temporal: nunca se abre
//! un perfil del usuario ni se toca la red.

use std::path::PathBuf;

use rusqlite::Connection;

use super::{evaluate_admission, AdmissionRequest};
use crate::{db, runs, sandbox, writer_lease};

fn request(checkout: &str, read_only: bool) -> AdmissionRequest {
    AdmissionRequest {
        encargo_id: 1,
        project: "/proj/demo".into(),
        role: "implementer".into(),
        read_only,
        checkout_path: checkout.into(),
        risk_profile: "standard".into(),
        isolation_mode: "worktree".into(),
        requested_permission_ceiling: if read_only { "readonly".into() } else { "auto".into() },
        allowed_permission_ceiling: if read_only { "readonly".into() } else { "auto".into() },
        estimated_cents: 100,
        max_budget_cents: Some(200),
        approval_granted: false,
        kill_switch_active: false,
    }
}

struct Fixture {
    root: PathBuf,
    checkout: PathBuf,
    conn: Connection,
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("filigranas-adm-lease-{}", uuid::Uuid::new_v4()));
        let checkout = root.join("checkout-a");
        std::fs::create_dir_all(&checkout).unwrap();
        let root = crate::paths::canonical(&root).unwrap();
        let checkout = root.join("checkout-a");
        let conn = db::open(&root.join("profile.db")).unwrap();
        Self { root, checkout, conn }
    }

    /// Reserva real de escritor sobre `checkout`, como la toma un run al arrancar.
    fn lease(&mut self, scope: &str) -> (i64, writer_lease::WriterLease) {
        let tx = self.conn.transaction().unwrap();
        let run = runs::begin(&tx, "/proj/demo", scope, "claude", None, None).unwrap();
        let lease = writer_lease::acquire_in_tx(&tx, &self.checkout, run, None).unwrap();
        tx.commit().unwrap();
        (run, lease)
    }

    fn decide(&self, checkout: &str, read_only: bool) -> super::AdmissionDecision {
        evaluate_admission(&self.conn, &request(checkout, read_only), &sandbox::evaluate_diagnostics(None, false)).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

/// RF-25: una reserva de escritor activa debe bloquear la admisión de un
/// segundo escritor sobre el mismo checkout. La consulta original usaba
/// columnas que no existen en `checkout_writer_leases` y tragaba el error,
/// así que `blocked_lease` era código muerto (fail-open).
#[test]
fn active_writer_lease_blocks_admission_of_a_second_writer() {
    let mut f = Fixture::new();
    let (run, lease) = f.lease("writer-1");
    let dec = f.decide(&crate::paths::to_string(&f.checkout), false);
    assert!(!dec.admitted, "un segundo escritor no puede admitirse: {dec:?}");
    assert_eq!(dec.status, "blocked_lease");
    assert!(dec.reason.contains(&run.to_string()), "el motivo debe identificar el run: {}", dec.reason);
    // El lease ajeno no se destruye al rechazar la admisión.
    assert_eq!(writer_lease::list(&f.conn, Some(&lease.host_id)).unwrap().len(), 1);
}

/// Un alias (enlace simbólico) del mismo checkout es el mismo conflicto real:
/// la comparación usa la forma canónica que guarda `writer_lease`.
#[cfg(unix)]
#[test]
fn symlink_alias_of_a_leased_checkout_still_blocks() {
    let mut f = Fixture::new();
    f.lease("writer-1");
    let alias = f.root.join("alias-a");
    std::os::unix::fs::symlink(&f.checkout, &alias).unwrap();
    let dec = f.decide(&crate::paths::to_string(&alias), false);
    assert!(!dec.admitted, "el alias no puede admitirse: {dec:?}");
    assert_eq!(dec.status, "blocked_lease");
}

/// RF-25: tras un cierre abrupto la reserva queda `uncertain` y se retiene de
/// forma conservadora: bloquea a los escritores nuevos hasta que alguien
/// confirme la salida del proceso y la reconcilie.
#[test]
fn uncertain_lease_blocks_new_writers_until_reconciliation() {
    let mut f = Fixture::new();
    let (run, lease) = f.lease("writer-1");
    let uncertain = writer_lease::mark_uncertain(&f.conn, &lease, false).unwrap();
    assert!(uncertain.uncertain);
    let dec = f.decide(&crate::paths::to_string(&f.checkout), false);
    assert!(!dec.admitted, "una reserva sin reconciliar bloquea: {dec:?}");
    assert_eq!(dec.status, "blocked_lease");

    // Reconciliación con salida confirmada libera y permite admitir de nuevo.
    assert!(writer_lease::reconcile(
        &f.conn,
        &lease.host_id,
        &lease.checkout,
        run,
        uncertain.generation,
        true
    )
    .unwrap());
    let dec = f.decide(&crate::paths::to_string(&f.checkout), false);
    assert!(dec.admitted, "reconciliada la reserva, el checkout queda libre: {dec:?}");
}

/// Un fallo de SQL al comprobar la tabla de reservas debe bloquear (fail-closed),
/// no admitir en silencio como hacía el `.unwrap_or(None)` original.
#[test]
fn lease_check_failure_fails_closed() {
    let mut f = Fixture::new();
    f.lease("writer-1");
    f.conn.execute("DROP TABLE checkout_writer_leases", []).unwrap();
    let dec = f.decide(&crate::paths::to_string(&f.checkout), false);
    assert!(!dec.admitted, "sin poder comprobar las reservas no se admite: {dec:?}");
    assert_eq!(dec.status, "blocked_lease");
}

/// Controles de no interferencia: lectores y otros checkouts siguen admitidos.
#[test]
fn readers_and_other_checkouts_are_not_blocked() {
    let mut f = Fixture::new();
    f.lease("writer-1");
    let other = f.root.join("checkout-b");
    std::fs::create_dir_all(&other).unwrap();

    let dec = f.decide(&crate::paths::to_string(&f.checkout), true);
    assert!(dec.admitted, "un encargo de solo lectura no toma la reserva: {dec:?}");
    let dec = f.decide(&crate::paths::to_string(&other), false);
    assert!(dec.admitted, "otro checkout no está en conflicto: {dec:?}");
}
