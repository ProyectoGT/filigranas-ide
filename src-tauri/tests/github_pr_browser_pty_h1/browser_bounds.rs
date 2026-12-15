//! RF-14 / CA-08: el área nativa del navegador está acotada por arriba; un
//! payload con dimensiones desmesuradas se rechaza con un error distinguible.

use super::*;

fn b(x: f64, y: f64, width: f64, height: f64) -> Bounds {
    Bounds { x, y, width, height }
}

#[test]
fn rechaza_dimensiones_y_posiciones_desmesuradas() {
    assert!(b(0.0, 0.0, 1280.0, 800.0).validate().is_ok());
    assert!(b(0.0, 0.0, MAX_BOUND, MAX_BOUND).validate().is_ok());
    for bad in [
        b(0.0, 0.0, 1e9, 800.0),
        b(0.0, 0.0, 800.0, MAX_BOUND + 1.0),
        b(MAX_BOUND * 4.0, 0.0, 800.0, 600.0),
        b(0.0, f64::MAX, 800.0, 600.0),
    ] {
        assert!(bad.validate().is_err(), "debería rechazarse");
    }
}
