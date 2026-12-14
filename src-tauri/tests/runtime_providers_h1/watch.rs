//! Contención de rutas del observador (RF-30): un aviso solo cuenta si su ruta está
//! léxicamente dentro de la raíz observada. Rutas sintéticas, sin observador real.
use super::*;
use std::path::PathBuf;

#[test]
fn rf30_event_paths_escaping_the_root_never_count_as_project_changes() {
    let root = PathBuf::from("/r/p");
    // `strip_prefix` es léxico: `..` saldría de la raíz y avisaría del proyecto vecino.
    for escaped in ["/r/p/../q/src/a.ts", "/r/p/src/../../q/a.ts", "/r/p/.."] {
        assert!(is_noisy(&root, Path::new(escaped)), "{escaped} salió de la raíz");
    }
    assert!(is_noisy(&root, Path::new("/r/pq/src/a.ts")), "prefijo de nombre no es contención");
    assert!(!is_noisy(&root, Path::new("/r/p/src/a.ts")));
    assert!(!is_noisy(&root, Path::new("/r/p/./src/a.ts")), "`.` no sale de la raíz");
}

#[test]
fn rf30_coalescer_ends_when_the_watcher_is_dropped_without_a_spurious_event() {
    let (tx, rx) = channel::<()>();
    drop(tx); // el observador se sustituye o falla al crearse
    let mut count = 0;
    coalesce(rx, Duration::from_millis(10), Duration::from_millis(50), || count += 1);
    assert_eq!(count, 0);
}
