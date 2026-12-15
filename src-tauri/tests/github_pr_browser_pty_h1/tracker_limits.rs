//! RF-16 / H1: el texto acumulado de un turno está acotado; un proveedor que
//! emite fragmentos sin fin no puede agotar la memoria del host.

use super::*;

#[test]
fn el_turno_en_curso_no_crece_sin_limite() {
    let t = Tracker::default();
    t.started(7);
    let chunk = "a".repeat(64 * 1024);
    for _ in 0..(MAX_TURN_TEXT / chunk.len() + 8) {
        t.chunk(7, &chunk);
    }
    t.chunk(7, "FINAL");
    t.finished(7, None);
    let track = t.get(7);
    assert!(track.last.len() <= MAX_TURN_TEXT, "turno de {} bytes", track.last.len());
    assert!(track.last.ends_with("FINAL"), "se conserva el final del turno");
}

#[test]
fn la_respuesta_final_tambien_se_acota_en_frontera_utf8() {
    let t = Tracker::default();
    t.started(8);
    let big = "ñ".repeat(MAX_TURN_TEXT); // 2 bytes por carácter
    t.finished(8, Some(&big));
    let last = t.get(8).last;
    assert!(last.len() <= MAX_TURN_TEXT);
    assert!(last.chars().all(|c| c == 'ñ'), "el recorte no parte caracteres");
}
