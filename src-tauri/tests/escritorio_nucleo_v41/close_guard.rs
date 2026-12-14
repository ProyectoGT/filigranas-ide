//! RF-28 / CA-04: cierre con archivos sin guardar — conteos, reentrada y confirmaciones.
//!
//! Ejercita la lógica pura de `Guard` (átomos, sin cerrojos envenenables) con
//! directorios aislados. El diálogo nativo WKWebView, la emisión real de
//! `close-guard` y los manejadores con `AppHandle` (`request`, `on_menu`,
//! `app_menu`) quedan N/V (`docs/validacion-v41/escritorio-nucleo.md`).

use super::*;

#[test]
fn counts_drive_intercept_and_repeated_requests_are_idempotent() {
    let guard = Guard::default();
    assert_eq!(guard.unsaved(), 0);
    assert!(!guard.intercept(), "sin cambios se cierra directamente");
    guard.set_unsaved(1);
    // Duplicados: dos peticiones seguidas de cierre ven el mismo estado.
    assert!(guard.intercept());
    assert!(guard.intercept());
    guard.set_unsaved(0);
    assert!(!guard.intercept(), "al guardarlo todo vuelve a cerrar sin preguntar");
}

#[test]
fn stale_confirmation_rearms_when_new_unsaved_work_arrives() {
    let guard = Guard::default();
    guard.set_unsaved(1);
    assert!(guard.intercept());
    // La interfaz resolvió lo pendiente y pidió salir, pero la salida no llegó
    // a efectuarse (otro manejador la pospuso o falló). Cuando llega trabajo
    // sin guardar nuevo, la autorización caducada no puede dejar el cierre
    // abierto para siempre: CA-04 exige reconciliar el efecto pendiente.
    guard.confirm();
    guard.set_unsaved(3);
    assert!(
        guard.intercept(),
        "una confirmación cuya salida no se efectuó debe rearmarse al reportarse trabajo sin guardar"
    );
    // Decidido de nuevo, el cierre sigue adelante.
    guard.confirm();
    assert!(!guard.intercept(), "tras decidir, el cierre sigue adelante");
}

#[test]
fn concurrent_reports_never_block_or_lose_the_count() {
    let guard = Guard::default();
    std::thread::scope(|scope| {
        for i in 1..=8usize {
            let reporter = &guard;
            scope.spawn(move || {
                reporter.set_unsaved(i);
                let _ = reporter.intercept();
            });
        }
    });
    assert!(guard.unsaved() <= 8, "el conteo converge a un valor reportado");
    guard.set_unsaved(0);
    assert!(!guard.intercept());
}
