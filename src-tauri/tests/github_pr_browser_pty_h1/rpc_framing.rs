//! RF-16 / H1: el transporte por líneas tolera bytes no UTF-8 y descarta
//! líneas desmesuradas sin cerrar la sesión ni crecer sin límite.

use std::io::Cursor;
use std::sync::mpsc::channel;

use super::*;

fn collect(input: Vec<u8>, max_line: usize) -> Vec<String> {
    let (tx, rx) = channel();
    let _rpc = Rpc::start_bounded(Cursor::new(input), std::io::sink(), move |_, msg| {
        let _ = tx.send(match msg {
            Incoming::Notification { method, .. } => method,
            Incoming::Request { method, .. } => format!("req:{method}"),
            Incoming::Closed => "closed".into(),
        });
    }, false, max_line);
    let mut seen = Vec::new();
    while let Ok(m) = rx.recv_timeout(Duration::from_secs(10)) {
        let done = m == "closed";
        seen.push(m);
        if done {
            break;
        }
    }
    seen
}

#[test]
fn una_linea_no_utf8_no_cierra_el_transporte() {
    let mut input = b"{\"method\":\"antes\"}\n".to_vec();
    input.extend_from_slice(b"\xff\xfe basura\n");
    input.extend_from_slice(b"{\"method\":\"despues\"}\n");
    assert_eq!(collect(input, MAX_LINE), vec!["antes", "despues", "closed"]);
}

#[test]
fn una_linea_desmesurada_se_descarta_y_la_siguiente_llega() {
    let big = format!("{{\"method\":\"enorme\",\"params\":\"{}\"}}\n", "x".repeat(4096));
    let mut input = big.into_bytes();
    input.extend_from_slice(b"{\"method\":\"normal\"}\n");
    assert_eq!(collect(input, 1024), vec!["normal", "closed"]);
}

#[test]
fn el_limite_de_produccion_es_finito_y_holgado() {
    const { assert!(MAX_LINE >= 8 * 1024 * 1024 && MAX_LINE <= 64 * 1024 * 1024) };
}
