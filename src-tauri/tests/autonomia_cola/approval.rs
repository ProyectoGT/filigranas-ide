//! RF-24: una revisión aprueba exactamente una intención, una vez, y no se desvía.

use super::*;

const HEAD: &str = "abcdef1234567890";

fn prueba(r: &Review) -> Proof {
    Proof { id: r.id.clone(), typed: r.code.clone() }
}

#[test]
fn rf24_sin_revision_previa_no_hay_aprobacion() {
    let a = Approvals::default();
    let falsa = Proof { id: uuid::Uuid::new_v4().to_string(), typed: HEAD[..12].into() };
    assert!(a.consume(("publish", "/repo/a", HEAD), &falsa).is_err());
    assert!(a.prepare(("publish", "/repo/a", "HEAD"), String::new(), "HEAD").is_err(), "exige un SHA real");
    assert!(a.prepare(("publish", "/repo/a", "abc"), String::new(), "abc").is_err(), "exige 12 hex");
}

#[test]
fn rf24_una_aprobacion_no_se_desvia_a_otro_proyecto_y_el_intento_la_invalida() {
    let a = Approvals::default();
    let r = a.prepare(("publish", "/repo/a", HEAD), String::new(), HEAD).unwrap();
    assert!(a.consume(("publish", "/repo/b", HEAD), &prueba(&r)).is_err());
    assert!(a.consume(("publish", "/repo/a", HEAD), &prueba(&r)).is_err(), "tras un desvío hay que revisar de nuevo");
}

#[test]
fn rf24_otra_accion_u_otro_commit_no_heredan_la_aprobacion() {
    let a = Approvals::default();
    let otro = "1234567890abcdef";
    for intent in [("merge", "/repo/a", HEAD), ("publish", "/repo/a", otro)] {
        let r = a.prepare(("publish", "/repo/a", HEAD), String::new(), HEAD).unwrap();
        assert!(a.consume(intent, &prueba(&r)).is_err(), "{intent:?}");
    }
}

#[test]
fn rf24_codigo_erroneo_no_aprueba_y_la_aprobacion_es_de_un_uso() {
    let a = Approvals::default();
    let r = a.prepare(("publish", "/repo/a", HEAD), String::new(), HEAD).unwrap();
    let mal = Proof { id: r.id.clone(), typed: "000000000000".into() };
    assert!(a.consume(("publish", "/repo/a", HEAD), &mal).is_err());
    assert!(a.consume(("publish", "/repo/a", HEAD), &prueba(&r)).is_ok(), "un error al teclear no la gasta");
    assert!(a.consume(("publish", "/repo/a", HEAD), &prueba(&r)).is_err(), "un solo uso");
}

#[test]
fn rf24_una_revision_revocada_no_se_reutiliza_ni_afecta_a_otra() {
    let a = Approvals::default();
    let r1 = a.prepare(("publish", "/repo/a", HEAD), String::new(), HEAD).unwrap();
    let r2 = a.prepare(("publish", "/repo/a", HEAD), String::new(), HEAD).unwrap();
    // Mismo efecto que el comando `cancel_review`.
    a.0.lock().unwrap().remove(&r1.id);
    assert!(a.consume(("publish", "/repo/a", HEAD), &prueba(&r1)).is_err());
    assert!(a.consume(("publish", "/repo/a", HEAD), &prueba(&r2)).is_ok(), "revocar una no toca la otra");
}
