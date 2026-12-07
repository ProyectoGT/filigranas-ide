use super::*;

fn err(e: &str) -> Turno { Turno { error: Some(e.into()), tokens: 1000, ..Default::default() } }

fn base() -> Estado {
    Estado { activo: true, ultimo_evento_ms: 0, ahora_ms: 1_000, dentro_umbral: true, esfuerzo: "medium".into(), ..Default::default() }
}

#[test]
fn firma_normaliza_numeros_rutas_temporales_y_hashes() {
    assert_eq!(firma_error("test foo failed at line 42 in /tmp/x123/a.rs\nmás"), "test foo failed at line ## in <tmp>");
    assert_eq!(firma_error("commit deadbeef12 rejected"), "commit <hash> rejected");
}

/// OA-T19: 3 fallos con la misma firma → nota de rumbo; persiste → replanificar; persiste → relevo.
#[test]
fn escalera_por_error_repetido() {
    let mut e = base();
    e.turnos = vec![err("error[E0502]: borrow at 10"), err("error[E0502]: borrow at 11"), err("error[E0502]: borrow at 12")];
    let p = detectar(&e);
    assert!(matches!(&p[0], Patron::ErrorRepetido { veces: 3, .. }));
    let i = decidir(&e, &p);
    assert_eq!((i.peldano, i.modo, i.automatico), (1, "actuar", true));
    assert!(i.nota.unwrap().contains("3 intentos"));
    e.ultimo_peldano = 1; e.escalados = 1;
    let i = decidir(&e, &p);
    assert_eq!((i.peldano, i.esfuerzo), (2, Some("high")));
    e.ultimo_peldano = 2; e.escalados = 2;
    e.alternativa = Some("claude".into()); e.checkpoint_verificado = true;
    let i = decidir(&e, &p);
    assert_eq!((i.peldano, i.accion, i.modo), (4, "escalar_pm", "proponer"), "máximo 2 escalados automáticos (OA-NF-06)");
}

#[test]
fn dos_fallos_o_firmas_distintas_no_disparan() {
    let mut e = base();
    e.turnos = vec![err("a"), err("b"), err("a")];
    assert!(detectar(&e).is_empty());
    e.turnos = vec![err("x 1"), err("x 2")];
    assert!(detectar(&e).is_empty());
}

/// OA-T20.
#[test]
fn oscilacion_de_diff_dos_ciclos() {
    let mut e = base();
    let h = |x: &str| Turno { diff_hash: Some(x.into()), ..Default::default() };
    e.turnos = vec![h("A"), h("B"), h("A")];
    assert!(detectar(&e).is_empty(), "un ciclo no basta");
    e.turnos.extend([h("B"), h("A")]);
    assert!(detectar(&e).iter().any(|p| matches!(p, Patron::Oscilacion { .. })));
    assert_eq!(avance(&e.turnos).diff_convergente, 0);
}

#[test]
fn bucle_de_herramientas_por_trigrama() {
    let mut e = base();
    let t = Turno { herramientas: vec![("Bash".into(), "cargo test 1".into()), ("Read".into(), "a.rs".into()), ("Edit".into(), "a.rs".into())], ..Default::default() };
    e.turnos = vec![t.clone(), t.clone(), t.clone(), t];
    assert!(detectar(&e).iter().any(|p| matches!(p, Patron::BucleHerramientas { veces: 4, .. })));
}

#[test]
fn consumo_sin_avance_y_avance_real() {
    let mut e = base();
    e.presupuesto_tokens = Some(10_000);
    e.turnos = vec![Turno { tokens: 800, ..Default::default() }; 3];
    assert!(detectar(&e).is_empty(), "24 % del presupuesto no basta");
    e.turnos.push(Turno { tokens: 800, ..Default::default() });
    assert!(detectar(&e).iter().any(|p| matches!(p, Patron::ConsumoSinAvance { .. })));
    e.turnos.last_mut().unwrap().tests_verdes = 2;
    let a = avance(&e.turnos);
    assert_eq!((a.tests, a.total), (4, 4));
    assert!(!detectar(&e).iter().any(|p| matches!(p, Patron::ConsumoSinAvance { .. })), "hay avance");
}

/// OA-T22/T23/T37/T38: atasco o cuota → relevo solo con checkpoint verificado y sin efectos externos.
#[test]
fn atasco_y_cuota_relevan_solo_con_checkpoint() {
    let mut e = base();
    e.ahora_ms = ATASCO_MS + 1;
    let p = detectar(&e);
    assert!(matches!(p[0], Patron::Atasco { .. }));
    assert_eq!(decidir(&e, &p).accion, "esperar", "sin destino");
    e.alternativa = Some("claude".into());
    let i = decidir(&e, &p);
    assert_eq!((i.peldano, i.modo), (5, "proponer"), "checkpoint sin verificar");
    e.checkpoint_verificado = true;
    let i = decidir(&e, &p);
    assert_eq!((i.peldano, i.modo, i.destino.as_deref()), (3, "actuar", Some("claude")));
    e.efectos_externos_inciertos = true;
    assert_eq!(decidir(&e, &p).modo, "proponer", "AE-22");
    let mut c = base();
    c.cuota_agotada = true; c.alternativa = Some("codex".into()); c.checkpoint_verificado = true;
    assert_eq!(decidir(&c, &detectar(&c)).accion, "relevo");
}

#[test]
fn espera_humana_va_a_pulso_sin_consumir_escalados() {
    let mut e = base();
    e.permiso_pendiente = true;
    e.ahora_ms = ATASCO_MS * 3;
    let p = detectar(&e);
    assert_eq!(p, vec![Patron::EsperaHumana], "esperar un permiso no es atasco");
    let i = decidir(&e, &p);
    assert_eq!((i.peldano, i.automatico), (5, false));
}

/// OA-T21.
#[test]
fn redundancia_por_tipo_alcance_y_shingles() {
    let r = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    assert!(redundante("correccion", &r(&["a.rs", "b.rs"]), "corrige el cálculo de cuota en handoff",
        "correccion", &r(&["a.rs"]), "Corrige el cálculo de cuota en handoff_tx").is_some());
    assert!(redundante("correccion", &r(&["a.rs"]), "corrige el cálculo", "implementacion", &r(&["a.rs"]), "corrige el cálculo").is_none());
    assert!(redundante("investigacion", &[], "compara proveedores de embeddings", "investigacion", &[], "diseña la cabecera nueva").is_none());
}
