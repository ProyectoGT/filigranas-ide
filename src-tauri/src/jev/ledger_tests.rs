use super::*;

fn conn() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    migrate_v7(&c).unwrap();
    migrate_v7(&c).unwrap(); // idempotente
    c
}

fn fila(c: &Connection, esfuerzo: &str, ok: bool, tokens: i64, hace_dias: i64, ahora: i64) {
    let o = Outcome { project: "/p".into(), receta: "correccion".into(), rol: "builder".into(), proveedor: "codex".into(),
        esfuerzo: esfuerzo.into(), aceptado_primera: ok, aceptado_final: true, tokens_entrada: Some(tokens), tokens_salida: Some(0),
        ..Default::default() };
    assert!(registrar(c, &o));
    c.execute("UPDATE jev_outcomes SET created_at=?1 WHERE rowid=last_insert_rowid()", [ahora - hace_dias * 86_400]).unwrap();
}

const AHORA: i64 = 1_800_000_000;

#[test]
fn sin_tabla_no_rompe_y_sin_muestra_dice_datos_insuficientes() {
    let vacia = Connection::open_in_memory().unwrap();
    assert!(!registrar(&vacia, &Outcome::default()));
    assert!(!senal(&vacia, "/p", None, "error", "x", 1.0));
    assert_eq!(estimar(&vacia, "/p", "correccion", "builder", None, "medium", &["medium", "high"], AHORA).esfuerzo, None);
    let c = conn();
    for _ in 0..5 { fila(&c, "high", true, 20_000, 1, AHORA); fila(&c, "medium", true, 90_000, 1, AHORA); }
    let r = estimar(&c, "/p", "correccion", "builder", None, "medium", &["medium", "high"], AHORA);
    assert_eq!(r.esfuerzo, None, "n < 8 nunca sustituye a T0");
    assert_eq!(r.motivo, "datos insuficientes");
}

#[test]
fn t1_sustituye_solo_con_n_suficiente_y_mejora_concluyente() {
    let c = conn();
    for k in 0..12 {
        fila(&c, "medium", k % 3 != 0, 90_000 + k * 1000, 2, AHORA);
        fila(&c, "high", true, 40_000 + k * 500, 2, AHORA);
    }
    let r = estimar(&c, "/p", "correccion", "builder", None, "medium", &["medium", "high"], AHORA);
    assert_eq!(r.esfuerzo.as_deref(), Some("high"), "{}", r.motivo);
    assert!(r.motivo.contains("encargos similares"));
    // Diferencias pequeñas no bastan: el intervalo cruza 0.
    let c2 = conn();
    for k in 0..12 { fila(&c2, "medium", true, 50_000 + k * 3000, 2, AHORA); fila(&c2, "high", true, 46_000 + k * 3000, 2, AHORA); }
    assert_eq!(estimar(&c2, "/p", "correccion", "builder", None, "medium", &["medium", "high"], AHORA).esfuerzo, None);
}

#[test]
fn los_datos_antiguos_pesan_menos_y_la_retencion_purga() {
    let c = conn();
    for _ in 0..10 { fila(&c, "medium", true, 50_000, 120, AHORA); }
    let r = estimar(&c, "/p", "correccion", "builder", None, "medium", &["medium"], AHORA);
    let n = r.celdas.iter().find(|x| x.esfuerzo == "medium").unwrap().n;
    assert!((n - 2.5).abs() < 0.01, "10 filas de hace 120 días pesan 2,5 (semivida 60 días): {n}");
    assert_eq!(purgar(&c, AHORA, 90).unwrap(), 10);
}

#[test]
fn olvidar_y_exportar_sin_texto_libre() {
    let c = conn();
    fila(&c, "medium", true, 10_000, 0, AHORA);
    let mut otro = Outcome { project: "/q".into(), rol: "reviewer".into(), proveedor: "claude".into(), ..Default::default() };
    otro.run_id = Some(7);
    assert!(registrar(&c, &otro));
    assert!(!registrar(&c, &otro), "idempotente por run_id");
    let e = exportar(&c, Some("/p")).unwrap();
    assert_eq!(e["outcomes"].as_array().unwrap().len(), 1);
    assert!(e["outcomes"][0].get("hallazgos_json").is_none());
    assert_eq!(olvidar(&c, &Olvido::Celda { project: "/p".into(), receta: "correccion".into(), rol: "builder".into() }).unwrap(), 1);
    assert_eq!(olvidar(&c, &Olvido::Todo).unwrap(), 1);
}

#[test]
fn desde_run_toma_traits_aplicados_y_no_los_de_sombra() {
    let c = conn();
    c.execute_batch("CREATE TABLE task_runs (id INTEGER PRIMARY KEY, project TEXT, provider TEXT, model TEXT, queue_effort TEXT,
        outcome TEXT, attempt INTEGER, input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER, started_ms INTEGER,
        ended_ms INTEGER, task_id INTEGER);
        INSERT INTO task_runs VALUES (1,'/p','codex','gpt-5.5-codex','medium','completed',2,1000,200,300,0,5000,NULL);
        CREATE TABLE jev_decisions (decision_id TEXT, run_id INTEGER, decision_kind TEXT, tier TEXT, mode TEXT, choice_json TEXT,
        cost_tokens INTEGER, created_at INTEGER);
        INSERT INTO jev_decisions VALUES ('a',1,'D-SKILL','T0','observar','{\"skills\":[\"debug\",\"ponytail\"]}',0,1),
          ('b',1,'D-PERF','T0','sombra','{\"esfuerzo\":\"high\"}',0,2),
          ('c',1,'D-PERF','T1','actuar','{\"esfuerzo\":\"low\"}',50,3);").unwrap();
    let o = desde_run(&c, 1).unwrap();
    assert_eq!((o.esfuerzo.as_str(), o.tier.as_str(), o.tokens_jev), ("low", "T1", 50));
    assert_eq!((o.aceptado_primera, o.aceptado_final, o.reintentos), (false, true, 1));
    assert_eq!((o.skills_ofrecidas, o.familia.as_str(), o.duracion_ms), (2, "gpt-codex", Some(5000)));
    assert_eq!(o.skills_hash.len(), 12);
    assert_eq!(o.tests_delta, None, "OA-T28: sin verificación del runtime, tests_delta es desconocido; lo que afirme el agente no cuenta");
    assert!(desde_run(&c, 99).is_none());
}

#[test]
fn familia_sin_version() {
    assert_eq!(familia("claude-opus-5-5"), "claude-opus");
    assert_eq!(familia("gpt-5.5"), "gpt");
    assert_eq!(familia(""), "");
}
