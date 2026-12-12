use super::*;

const P: &str = "/tmp/filigranas-oa-h3-proyecto";

fn open() -> (Connection, std::path::PathBuf, i64) {
    let path = std::env::temp_dir().join(format!("filigranas-oa-h3-{}.db", uuid::Uuid::new_v4()));
    let conn = crate::db::open(&path).unwrap();
    let s = crate::db::create_session(&conn, P, "codex", "thread-1", &["Rahul"]).unwrap();
    (conn, path, s.id)
}

fn run(c: &Connection, session: i64, outcome: &str, error: Option<&str>, ended: bool) -> i64 {
    c.execute("INSERT INTO task_runs(project,scope,provider,session_id,started_ms,ended_ms,outcome,retry,attempt,error,input_tokens,output_tokens)
        VALUES(?1,?2,'codex',?3,1,?4,?5,0,1,?6,1000,200)",
        params![P, format!("session:{session}:{}", uuid::Uuid::new_v4()), session, ended.then_some(2), outcome, error]).unwrap();
    c.last_insert_rowid()
}

fn decisiones(c: &Connection, run: i64) -> Vec<(String, String, String)> {
    let mut s = c.prepare("SELECT decision_kind, mode, choice_json FROM jev_decisions WHERE run_id=?1 ORDER BY rowid").unwrap();
    s.query_map([run], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(Result::unwrap).collect()
}

#[test]
fn off_por_defecto_no_hace_nada() {
    let (c, path, s) = open();
    let r = run(&c, s, "running", None, false);
    assert_eq!(modo(&c, P), Modo::Off);
    assert!(en_turno(&c, P, s, "codex", r, "corrige src-tauri/src/autoapprove.rs", Some("correccion"), "senior").is_empty());
    assert!(decisiones(&c, r).is_empty());
    let _ = std::fs::remove_file(path);
}

#[test]
fn el_modo_se_fija_por_proyecto_nunca_global() {
    let (c, path, _) = open();
    assert!(fijar_modo(&c, "", "on").is_err());
    assert!(fijar_modo(&c, P, "turbo").is_err());
    fijar_modo(&c, P, "sombra").unwrap();
    assert_eq!(modo(&c, P), Modo::Sombra);
    assert_eq!(modo(&c, "/otro"), Modo::Off);
    let _ = std::fs::remove_file(path);
}

#[test]
fn sombra_registra_plan_y_aprendizaje_sin_cambiar_el_turno() {
    let (c, path, s) = open();
    fijar_modo(&c, P, "sombra").unwrap();
    let previo = run(&c, s, "completed", None, true);
    let r = run(&c, s, "running", None, false);
    let segs = en_turno(&c, P, s, "codex", r, "ajusta el auto-aprobado en src-tauri/src/autoapprove.rs", Some("correccion"), "senior");
    assert!(segs.is_empty(), "sombra no añade nada al turno");
    let d = decisiones(&c, r);
    assert!(d.iter().all(|(_, m, _)| m == "sombra"), "{d:?}");
    let via = d.iter().find(|(k, _, _)| k == "D-VIA").unwrap();
    assert!(via.2.contains("\"riesgo\":\"high\""), "{}", via.2);
    assert!(d.iter().any(|(k, _, _)| k == "D-REV"));
    let n: i64 = c.query_row("SELECT count(*) FROM jev_outcomes WHERE run_id=?1", [previo], |r| r.get(0)).unwrap();
    assert_eq!(n, 1, "resultado del turno anterior en el ledger");
    let _ = std::fs::remove_file(path);
}

#[test]
fn on_anade_nota_de_rumbo_y_reglas_aprobadas() {
    let (c, path, s) = open();
    fijar_modo(&c, P, "on").unwrap();
    for _ in 0..3 { run(&c, s, "failed", Some("error[E0502]: cannot borrow `x` at line 12"), true); }
    c.execute("INSERT INTO brain_entries (project, kind, title, body, source, share, regla) VALUES (?1,'constraint','Tests obligatorios','Cada corrección añade un test','usuario 2026-12-07',1,1)", [P]).unwrap();
    let r = run(&c, s, "running", None, false);
    let segs = en_turno(&c, P, s, "codex", r, "corrige el préstamo en src/lib.rs", Some("correccion"), "senior");
    let ids: Vec<&str> = segs.iter().map(|x| x.id.as_str()).collect();
    assert_eq!(ids, ["S8.jev.rumbo", "S5.brain"]);
    assert!(segs[0].texto.contains("3 intentos"));
    assert!(segs[1].texto.contains("Tests obligatorios"));
    let d = decisiones(&c, r);
    assert!(d.iter().any(|(k, m, _)| k == "D-SUP" && m == "actuar"));
    assert!(d.iter().any(|(k, m, _)| k == "D-PERF" && m == "actuar"));
    assert!(perfil_aplicado(&c, r).is_some());
    // El siguiente turno con el mismo patrón sube al peldaño 2, no repite la nota.
    let r2 = run(&c, s, "running", None, false);
    c.execute("UPDATE task_runs SET ended_ms=3, outcome='failed', error='error[E0502]: cannot borrow `x` at line 13' WHERE id=?1", [r]).unwrap();
    let segs2 = en_turno(&c, P, s, "codex", r2, "sigue", Some("correccion"), "senior");
    assert!(!segs2.iter().any(|x| x.id == "S8.jev.rumbo"));
    assert!(decisiones(&c, r2).iter().any(|(k, _, ch)| k == "D-SUP" && ch.contains("\"peldano\":2")));
    let _ = std::fs::remove_file(path);
}

#[test]
fn rutas_y_preguntas() {
    let (c, path, s) = open();
    assert_eq!(rutas(&c, s, "Revisa `src-tauri/src/db.rs` y README.md, ver https://x.y/z."), ["README.md", "src-tauri/src/db.rs"]);
    assert!(es_pregunta("¿qué hace handoff_tx?"));
    assert!(es_pregunta("Explica el flujo de cuotas"));
    assert!(!es_pregunta("Implementa el flujo de cuotas"));
    let _ = std::fs::remove_file(path);
}

/// OA-T21: dos intenciones casi idénticas en sesiones distintas → `duplicado_de`.
#[test]
fn oa_t21_intencion_duplicada_entre_sesiones() {
    let (c, path, s) = open();
    fijar_modo(&c, P, "on").unwrap();
    let otra = crate::db::create_session(&c, P, "claude", "thread-2", &["Ana"]).unwrap();
    let activo = run(&c, otra.id, "running", None, false);
    c.execute("UPDATE task_runs SET prompt='Corrige el cálculo de cuota en src-tauri/src/quota_policy.rs' WHERE id=?1", [activo]).unwrap();
    let r = run(&c, s, "running", None, false);
    en_turno(&c, P, s, "codex", r, "corrige el cálculo de cuota en src-tauri/src/quota_policy.rs", Some("correccion"), "builder");
    let d = decisiones(&c, r);
    let dup = d.iter().find(|(k, _, ch)| k == "D-SUP" && ch.contains("duplicado_de")).expect("duplicado detectado");
    assert_eq!(dup.1, "proponer");
    assert!(dup.2.contains(&activo.to_string()));
    // H3 / T-4: `jev_signals` ya forma parte del contrato v7 y persiste la señal de supervisión.
    assert!(ledger::senal(&c, P, Some(r), "redundancia", "x", 1.0));
    let n_sig: i64 = c.query_row("SELECT count(*) FROM jev_signals WHERE run_id=?1 AND kind='redundancia'", [r], |row| row.get(0)).unwrap();
    assert_eq!(n_sig, 2, "1 señal automática de en_turno + 1 señal explícita en jev_signals");
    let _ = std::fs::remove_file(path);
}

/// OA-T34: el primer turno del PM recibe el resumen operativo (≤ 400 tokens).
#[test]
fn oa_t34_pm_recibe_resumen_en_su_primer_turno() {
    let (c, path, s) = open();
    fijar_modo(&c, P, "on").unwrap();
    let r = run(&c, s, "running", None, false);
    let segs = en_turno(&c, P, s, "claude", r, "Nuevo objetivo: exportar decisiones", Some("planificacion"), "pm");
    let resumen = segs.iter().find(|x| x.id == "S5.jev.resumen").expect("resumen del PM");
    assert!(resumen.tokens() <= conocimiento::RESUMEN_PM_TOKENS);
    c.execute("UPDATE task_runs SET ended_ms=2, outcome='completed' WHERE id=?1", [r]).unwrap();
    let r2 = run(&c, s, "running", None, false);
    assert!(!en_turno(&c, P, s, "claude", r2, "sigue", None, "pm").iter().any(|x| x.id == "S5.jev.resumen"), "solo al empezar");
    let _ = std::fs::remove_file(path);
}

/// RF-06: el presupuesto T2 que pasa el peldaño 2 es el acumulado de la sesión sobre el esquema real.
#[test]
fn rf06_presupuesto_t2_acumulado_con_esquema_real() {
    let (c, path, s) = open();
    let r1 = run(&c, s, "completed", None, true);
    let r2 = run(&c, s, "running", None, false);
    let otra = crate::db::create_session(&c, P, "codex", "thread-2", &["Rahul"]).unwrap().id;
    let r3 = run(&c, otra, "running", None, false);
    for (r, tier, asesor, tokens) in [(r1, "T2", json!("typesafe"), 700), (r2, "T0", json!("typesafe"), 500), (r2, "T0", Value::Null, 9_000), (r3, "T2", json!("typesafe"), 400)] {
        anotar(&c, &Decision { kind: "D-SUP", tier, mode: "actuar", project: P, run: Some(r), choice: json!({}), alternatives: json!([]),
            reason: String::new(), evidence: json!({"asesor": asesor}), cost_tokens: tokens, cost_ms: 0 });
    }
    assert_eq!(asesor::tokens_t2_sesion(&c, s), Ok(1_200), "aplicadas y no aplicadas; sin decisiones sin asesor");
    assert_eq!(asesor::tokens_t2_sesion(&c, otra), Ok(400));
    let _ = std::fs::remove_file(path);
}
