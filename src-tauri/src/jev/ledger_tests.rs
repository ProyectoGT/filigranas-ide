use super::*;

/// Base real con el esquema v7 del agente 1 (`db.rs`).
fn conn() -> Connection { crate::db::open(std::path::Path::new(":memory:")).unwrap() }

const AHORA: i64 = 1_800_000_000;
const P: &str = "/p";

fn run(c: &Connection, project: &str, effort: &str) -> i64 {
    c.execute("INSERT INTO task_runs(project,scope,provider,model,started_ms,ended_ms,retry,attempt,outcome,queue_effort)
        VALUES(?1,?2,'codex','gpt-6.2-sol',0,10,0,1,'completed',?3)", params![project, uuid::Uuid::new_v4().to_string(), effort]).unwrap();
    c.last_insert_rowid()
}

fn fila(c: &Connection, esfuerzo: &str, ok: bool, tokens: i64, hace_dias: i64) {
    let r = run(c, P, esfuerzo);
    let o = Outcome { run_id: r, provider: "codex".into(), model: "gpt-6.2-sol".into(), role_v2: "builder".into(), recipe: "correccion".into(),
        outcome: if ok { "aceptado_primera" } else { "aceptado" }.into(), tokens_in: tokens, ..Default::default() };
    assert!(registrar(c, &o));
    c.execute("UPDATE jev_outcomes SET created_at=?1 WHERE run_id=?2", params![AHORA - hace_dias * 86_400, r]).unwrap();
}

/// OA-T29: con n < 8, T0 y «datos insuficientes».
#[test]
fn sin_tabla_no_rompe_y_sin_muestra_dice_datos_insuficientes() {
    let vacia = Connection::open_in_memory().unwrap();
    assert!(!registrar(&vacia, &Outcome { outcome: "aceptado".into(), ..Default::default() }));
    assert!(!senal(&vacia, P, None, "error", "x", 1.0));
    assert_eq!(estimar(&vacia, P, "correccion", "builder", None, "medium", &["medium", "high"], AHORA).esfuerzo, None);
    let c = conn();
    for _ in 0..5 { fila(&c, "high", true, 20_000, 1); fila(&c, "medium", true, 90_000, 1); }
    let r = estimar(&c, P, "correccion", "builder", None, "medium", &["medium", "high"], AHORA);
    assert_eq!(r.esfuerzo, None, "n < 8 nunca sustituye a T0");
    assert_eq!(r.motivo, "datos insuficientes");
}

#[test]
fn t1_sustituye_solo_con_n_suficiente_y_mejora_concluyente() {
    let c = conn();
    for k in 0..12 { fila(&c, "medium", k % 3 != 0, 90_000 + k * 1000, 2); fila(&c, "high", true, 40_000 + k * 500, 2); }
    let r = estimar(&c, P, "correccion", "builder", None, "medium", &["medium", "high"], AHORA);
    assert_eq!(r.esfuerzo.as_deref(), Some("high"), "{}", r.motivo);
    assert!(r.motivo.contains("encargos similares"));
    assert_eq!(estimar(&c, P, "correccion", "builder", Some("claude-opus"), "medium", &["medium", "high"], AHORA).esfuerzo, None, "otra familia");
    let c2 = conn();
    for k in 0..12 { fila(&c2, "medium", true, 50_000 + k * 3000, 2); fila(&c2, "high", true, 46_000 + k * 3000, 2); }
    assert_eq!(estimar(&c2, P, "correccion", "builder", None, "medium", &["medium", "high"], AHORA).esfuerzo, None, "intervalo cruza 0");
}

#[test]
fn los_datos_antiguos_pesan_menos_y_la_retencion_purga() {
    let c = conn();
    for _ in 0..10 { fila(&c, "medium", true, 50_000, 120); }
    let r = estimar(&c, P, "correccion", "builder", None, "medium", &["medium"], AHORA);
    let n = r.celdas.iter().find(|x| x.esfuerzo == "medium").unwrap().n;
    assert!((n - 2.5).abs() < 0.01, "10 filas de hace 120 días pesan 2,5 (semivida 60 días): {n}");
    assert_eq!(purgar(&c, AHORA, 90).unwrap(), 10);
}

/// OA-T30 y OA-T31: olvidar por celda, proyecto o todo; exportación sin texto libre.
#[test]
fn olvidar_y_exportar_sin_texto_libre() {
    let c = conn();
    fila(&c, "medium", true, 10_000, 0);
    let otro = run(&c, "/q", "high");
    let o = Outcome { run_id: otro, provider: "claude".into(), role_v2: "reviewer".into(), outcome: "fallido".into(), ..Default::default() };
    assert!(registrar(&c, &o));
    assert!(!registrar(&c, &o), "idempotente por run_id");
    assert!(!registrar(&c, &Outcome { run_id: otro + 1, outcome: "genial".into(), ..Default::default() }), "solo resultados categóricos");
    let e = exportar(&c, Some(P)).unwrap();
    assert_eq!(e["outcomes"].as_array().unwrap().len(), 1);
    assert_eq!(e["outcomes"][0]["esfuerzo"], "medium");
    assert_eq!(olvidar(&c, &Olvido::Celda { project: P.into(), receta: "correccion".into(), rol: "builder".into() }).unwrap(), 1);
    assert_eq!(olvidar(&c, &Olvido::Proyecto { project: "/q".into() }).unwrap(), 1);
    assert_eq!(exportar(&c, None).unwrap()["outcomes"].as_array().unwrap().len(), 0);
}

/// OA-T28: los rasgos vienen de decisiones aplicadas, nunca de sombra ni de lo que afirme el agente.
#[test]
fn desde_run_toma_traits_aplicados_y_no_los_de_sombra() {
    let c = conn();
    c.execute("INSERT INTO task_runs(id,project,scope,provider,model,started_ms,ended_ms,retry,attempt,outcome,input_tokens,cached_input_tokens,output_tokens,result)
        VALUES(1,?1,'s1','codex','gpt-6.2-sol',0,5000,1,2,'completed',1000,200,300,'He verificado: todos los tests en verde')", [P]).unwrap();
    for (id, kind, mode, choice) in [("a", "D-REC", "actuar", r#"{"receta":"correccion"}"#), ("b", "D-PERF", "sombra", r#"{"esfuerzo":"high"}"#),
        ("c", "D-PERF", "actuar", r#"{"esfuerzo":"low"}"#), ("d", "D-ROL", "actuar", r#"{"rol":"verifier"}"#)] {
        c.execute("INSERT INTO jev_decisions(decision_id,run_id,project,decision_kind,tier,mode,choice_json,reason) VALUES(?1,1,?2,?3,'T1',?4,?5,'x')",
            params![id, P, kind, mode, choice]).unwrap();
    }
    let o = desde_run(&c, 1).unwrap();
    assert_eq!((o.recipe.as_str(), o.role_v2.as_str(), o.decision_id.as_deref()), ("correccion", "verifier", Some("c")));
    assert_eq!((o.outcome.as_str(), o.tokens_in, o.tokens_cached, o.tokens_out, o.duration_ms), ("aceptado", 1000, 200, 300, 5000));
    assert!(registrar(&c, &o));
    let e = exportar(&c, Some(P)).unwrap();
    assert_eq!((e["outcomes"][0]["esfuerzo"].as_str(), e["outcomes"][0]["tier"].as_str()), (Some("low"), Some("T1")));
    assert!(!e.to_string().contains("verificado"), "la afirmación del agente no entra en el ledger");
    assert!(desde_run(&c, 99).is_none());
}

#[test]
fn familia_sin_version() {
    assert_eq!(familia("claude-opus-5-5"), "claude-opus");
    assert_eq!(familia("gpt-5.5"), "gpt");
    assert_eq!(familia(""), "");
}
