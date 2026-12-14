//! RF-30 / CA-04: muestreo del sistema numéricamente seguro, acotado y sin
//! cerrojos compartidos.
//!
//! `Monitor::sample` solo usa su propio `Mutex<Option<CpuTicks>>` (nunca
//! `state.db`), de modo que el muestreo del sistema operativo no retiene el
//! cerrojo de la base. El comando `system_metrics` con `AppHandle` y la carga
//! real del SO quedan N/V (`docs/validacion-v41/escritorio-nucleo.md`).

use super::*;

#[test]
fn percent_math_stays_finite_and_bounded_at_extremes() {
    assert_eq!(calc_percent(0, 0), 0.0, "sin división por cero");
    assert_eq!(calc_percent(0, 10), 0.0);
    assert_eq!(calc_percent(5, 10), 50.0);
    assert_eq!(calc_percent(10, 10), 100.0);
    assert_eq!(calc_percent(11, 10), 100.0, "se recorta a 100");
    for (part, total) in [
        (0u64, 0u64),
        (0, 7),
        (3, 7),
        (7, 7),
        (u64::MAX, 1),
        (1, u64::MAX),
        (u64::MAX, u64::MAX),
    ] {
        let value = calc_percent(part, total);
        assert!(value.is_finite(), "sin NaN/Inf para ({part},{total})");
        assert!((0.0..=100.0).contains(&value), "fuera de rango para ({part},{total}): {value}");
    }

    // Contadores que se reinician o se envuelven: sustracción saturada, sin pánico.
    assert_eq!(
        cpu_percent_from_deltas(CpuTicks { active: 90, total: 100 }, CpuTicks { active: 10, total: 20 }),
        0.0
    );
    assert_eq!(
        cpu_percent_from_deltas(CpuTicks { active: 100, total: 100 }, CpuTicks { active: 100, total: 100 }),
        0.0
    );
    let reset = cpu_percent_from_deltas(
        CpuTicks { active: u64::MAX, total: u64::MAX },
        CpuTicks { active: 0, total: 0 },
    );
    assert_eq!(reset, 0.0);
    let full = cpu_percent_from_deltas(CpuTicks { active: 0, total: 0 }, CpuTicks { active: u64::MAX, total: u64::MAX });
    assert_eq!(full, 100.0);
}

#[test]
fn host_sample_reports_bounded_metrics_without_shared_locks() {
    let mon = Monitor::default();
    std::thread::sleep(std::time::Duration::from_millis(20));
    let m = mon.sample();
    assert!(m.ram_total_bytes > 0, "la memoria total del equipo es observable");
    assert!(m.ram_used_bytes <= m.ram_total_bytes, "el uso nunca supera el total");
    assert!((0.0..=100.0).contains(&m.cpu_percent));
    assert!((0.0..=100.0).contains(&m.ram_percent));
    assert!(m.cpu_percent.is_finite() && m.ram_percent.is_finite());
}

#[test]
fn concurrent_samples_share_the_baseline_without_locks_or_panics() {
    let mon = Monitor::default();
    std::thread::scope(|scope| {
        for _ in 0..8 {
            let monitor = &mon;
            scope.spawn(move || {
                let m = monitor.sample();
                assert!((0.0..=100.0).contains(&m.cpu_percent));
                assert!(m.ram_used_bytes <= m.ram_total_bytes);
            });
        }
    });
    let m = mon.sample();
    assert!(m.ram_total_bytes > 0);
}

#[test]
fn sampling_recovers_from_a_poisoned_baseline_lock() {
    let mon = Monitor::default();
    {
        let _baseline = mon.prev.lock().unwrap();
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| {}));
        let poisoned =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| panic!("línea base envenenada a propósito")));
        std::panic::set_hook(previous);
        assert!(poisoned.is_err(), "el cerrojo de la línea base quedó envenenado");
    }
    // `sample` debe recuperarse del envenenamiento (`into_inner`) y seguir
    // reportando métricas acotadas en lugar de propagar el pánico.
    let m = mon.sample();
    assert!((0.0..=100.0).contains(&m.cpu_percent));
    assert!(m.ram_total_bytes > 0);
    assert!(m.ram_percent.is_finite());
}
