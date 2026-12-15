//! RF-16 / H1 / CA-08: tamaño de pseudoterminal acotado y escritura remota que
//! falla cerrada: una línea desmesurada ya no reinicia el filtro de política.

use super::*;

/// Vacía la salida (eco incluido) para que el PTY nunca se bloquee por búfer lleno.
#[cfg(unix)]
fn drain(mut reader: Box<dyn Read + Send>) {
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
    });
}

#[test]
fn el_tamano_del_pty_esta_acotado_por_ambos_lados() {
    let s = size(u16::MAX, u16::MAX);
    assert_eq!((s.cols, s.rows), (MAX_COLS, MAX_ROWS));
    let s = size(0, 0);
    assert_eq!((s.cols, s.rows), (2, 1));
    let s = size(120, 40);
    assert_eq!((s.cols, s.rows), (120, 40));
}

#[cfg(unix)]
#[test]
fn una_linea_remota_desmesurada_no_salta_la_politica() {
    let ptys = Ptys::default();
    let (id, reader) = ptys.open_test_shell("/proyecto/a", "cat >/dev/null").unwrap();
    drain(reader);
    // Relleno sin salto de línea: antes vaciaba la línea acumulada y el resto
    // de la orden llegaba al shell sin pasar por la política.
    let padding = format!("{}rm -rf", " ".repeat(9000));
    let first = ptys.write_in_project(id, "/proyecto/a", &padding);
    let second = ptys.write_in_project(id, "/proyecto/a", " /\n");
    ptys.close_test_pty(id);
    assert!(
        first.as_ref().err().is_some_and(|e| e.starts_with("remote_terminal_line_too_long")),
        "la línea desmesurada debe rechazarse: {first:?}"
    );
    assert!(second.is_err() || first.is_err(), "la orden peligrosa no puede completarse");
}

#[cfg(unix)]
#[test]
fn una_escritura_remota_desmesurada_se_rechaza_y_otro_proyecto_no_ve_el_terminal() {
    let ptys = Ptys::default();
    let (id, reader) = ptys.open_test_shell("/proyecto/a", "cat >/dev/null").unwrap();
    drain(reader);
    let huge = "echo hola\n".repeat(MAX_REMOTE_WRITE / 10 + 1);
    let res = ptys.write_in_project(id, "/proyecto/a", &huge);
    let other = ptys.write_in_project(id, "/proyecto/b", "echo hola\n");
    let ok = ptys.write_in_project(id, "/proyecto/a", "echo hola\n");
    ptys.close_test_pty(id);
    assert!(res.as_ref().err().is_some_and(|e| e.starts_with("remote_terminal_payload_too_large")), "{res:?}");
    assert!(other.as_ref().err().is_some_and(|e| e.starts_with("remote_target_not_found")), "{other:?}");
    assert_eq!(ok, Ok(10));
}
