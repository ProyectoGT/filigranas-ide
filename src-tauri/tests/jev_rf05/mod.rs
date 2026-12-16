//! RF-05 / RF-06 (contabilidad local) / RF-26 / CA-04 / CA-08: auditoría de Jev.
//!
//! Enlazado desde `src/jev/mod.rs` con `#[cfg(test)] #[path]`. Deterministas:
//! SQLite en memoria, sin red, sin llavero y sin perfiles reales. Ninguna
//! prueba llega a `credential::read` ni a `typesafe::*`: los caminos que lo
//! harían (modo `on` con T2 y TypeSafe configurados) quedan fuera, como N/V.
use super::*;
use super::diario;
use super::fijaciones::{self, Fijacion};
use super::ledger::{self, Olvido, Outcome};
use super::orquestacion::{self, Modo};
use super::planner::{self, Entorno, Intencion, Proveedor, Riesgo};
use super::recetas;
use super::supervisor::{self, Estado, Patron};

const A: &str = "/tmp/filigranas-rf05-proyecto-a";
const B: &str = "/tmp/filigranas-rf05-proyecto-b";

fn db() -> Connection { crate::db::open(std::path::Path::new(":memory:")).unwrap() }

fn session(c: &Connection, project: &str) -> i64 {
    crate::db::create_session(c, project, "codex", &uuid::Uuid::new_v4().to_string(), &["Rahul"]).unwrap().id
}

fn run(c: &Connection, project: &str, session: Option<i64>, outcome: &str, ended: bool) -> i64 {
    c.execute("INSERT INTO task_runs(project,scope,provider,model,session_id,started_ms,ended_ms,outcome,retry,attempt,input_tokens,output_tokens,queue_effort)
        VALUES(?1,?2,'codex','gpt-6.2-sol',?3,1,?4,?5,0,1,1000,200,'medium')",
        params![project, uuid::Uuid::new_v4().to_string(), session, ended.then_some(2), outcome]).unwrap();
    c.last_insert_rowid()
}

/// Filas del ledger que hacen que T1 recomiende `high` frente a T0 `medium` (§11.3).
fn ledger_favorable_a_high(c: &Connection, project: &str) {
    for k in 0..12 {
        for (effort, ok, tokens) in [("medium", k % 3 != 0, 90_000 + k * 1000), ("high", true, 40_000 + k * 500)] {
            let r = run(c, project, None, "completed", true);
            c.execute("UPDATE task_runs SET queue_effort=?2 WHERE id=?1", params![r, effort]).unwrap();
            assert!(ledger::registrar(c, &Outcome { run_id: r, provider: "codex".into(), model: "gpt-6.2-sol".into(),
                role_v2: "builder".into(), recipe: "correccion".into(),
                outcome: if ok { "aceptado_primera" } else { "aceptado" }.into(), tokens_in: tokens, ..Default::default() }));
        }
    }
}

fn decisiones(c: &Connection, run: i64) -> Vec<(String, String, String, String)> {
    let mut s = c.prepare("SELECT decision_kind, tier, mode, choice_json FROM jev_decisions WHERE run_id=?1 ORDER BY rowid").unwrap();
    s.query_map([run], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap().map(Result::unwrap).collect()
}

fn total(c: &Connection, sql: &str) -> i64 { c.query_row(sql, [], |r| r.get(0)).unwrap() }

const ENCARGO: &str = "corrige el fallo de cuotas en src/cuotas.rs y src/limites.rs";

// ---------------------------------------------------------------------------
// Modos de gobierno: off, sombra, on (RF-05, CA-04)
// ---------------------------------------------------------------------------

#[test]
fn rf05_off_y_bloqueo_global_no_escriben_ni_anaden_nada() {
    let c = db();
    let s = session(&c, A);
    run(&c, A, Some(s), "completed", true);
    let r = run(&c, A, Some(s), "running", false);
    assert_eq!(orquestacion::modo(&c, A), Modo::Off, "off por defecto");
    assert!(orquestacion::en_turno(&c, A, s, "codex", r, ENCARGO, Some("correccion"), "builder").is_empty());
    // El bloqueo global prevalece sobre el modo `on` del proyecto.
    orquestacion::fijar_modo(&c, A, "on").unwrap();
    for bloqueo in ["disabled", "locked_off"] {
        c.execute("INSERT INTO settings(key,value) VALUES('jev_autonomy_mode',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [bloqueo]).unwrap();
        assert_eq!(orquestacion::modo(&c, A), Modo::Off, "{bloqueo}");
        assert!(orquestacion::en_turno(&c, A, s, "codex", r, ENCARGO, Some("correccion"), "builder").is_empty());
    }
    // Una política del proyecto pausada o revocada también impone off.
    c.execute("DELETE FROM settings WHERE key='jev_autonomy_mode'", []).unwrap();
    c.execute("INSERT INTO engineering_autonomy_policies (project, workspace_key, paused) VALUES (?1, 'default', 1)", [A]).unwrap();
    assert_eq!(orquestacion::modo(&c, A), Modo::Off);
    assert!(orquestacion::en_turno(&c, A, s, "codex", r, ENCARGO, Some("correccion"), "builder").is_empty());
    assert_eq!(total(&c, "SELECT count(*) FROM jev_decisions"), 0, "off no registra decisiones");
    assert_eq!(total(&c, "SELECT count(*) FROM jev_outcomes"), 0, "off no aprende");
}

#[test]
fn rf05_sombra_solo_registra_en_sombra_y_on_aplica() {
    let c = db();
    let s = session(&c, A);
    orquestacion::fijar_modo(&c, A, "sombra").unwrap();
    let r = run(&c, A, Some(s), "running", false);
    assert!(orquestacion::en_turno(&c, A, s, "codex", r, ENCARGO, Some("correccion"), "builder").is_empty(), "sombra no cambia el turno");
    let d = decisiones(&c, r);
    assert!(!d.is_empty());
    assert!(d.iter().all(|(_, _, m, _)| m == "sombra"), "sombra nunca registra actuar/proponer: {d:?}");
    assert!(orquestacion::perfil_aplicado(&c, r).is_none(), "routing::prepare no recibe un perfil desde sombra");
    // `on` en el mismo proyecto sí registra decisiones aplicadas y expone el perfil.
    orquestacion::fijar_modo(&c, A, "on").unwrap();
    let r2 = run(&c, A, Some(s), "running", false);
    orquestacion::en_turno(&c, A, s, "codex", r2, ENCARGO, Some("correccion"), "builder");
    assert!(decisiones(&c, r2).iter().any(|(k, _, m, _)| k == "D-PERF" && m == "actuar"));
    assert!(orquestacion::perfil_aplicado(&c, r2).is_some());
}

#[test]
fn rf05_el_modo_es_por_proyecto_y_rechaza_valores_desconocidos() {
    let c = db();
    orquestacion::fijar_modo(&c, A, "on").unwrap();
    assert_eq!((orquestacion::modo(&c, A), orquestacion::modo(&c, B)), (Modo::On, Modo::Off));
    for malo in ["ON", "activo", "", "sombra "] { assert!(orquestacion::fijar_modo(&c, B, malo).is_err(), "{malo:?}"); }
    assert!(orquestacion::fijar_modo(&c, "  ", "on").is_err(), "nunca global");
    // Un valor corrupto guardado se lee como off, no como on.
    c.execute("INSERT INTO settings(key,value) VALUES(?1,'turbo')", [format!("{}:{B}", orquestacion::FLAG)]).unwrap();
    assert_eq!(orquestacion::modo(&c, B), Modo::Off);
}

// ---------------------------------------------------------------------------
// Aprendizaje T1: congelar, olvidar y aislamiento A/B (RF-05, CA-04, CA-08)
// ---------------------------------------------------------------------------

fn tier_builder(c: &Connection, project: &str) -> String {
    let s = session(c, project);
    let r = run(c, project, Some(s), "running", false);
    orquestacion::en_turno(c, project, s, "codex", r, ENCARGO, Some("correccion"), "builder");
    decisiones(c, r).into_iter().find(|(k, _, _, ch)| k == "D-PERF" && ch.contains("corregir")).map(|d| d.1)
        .unwrap_or_else(|| panic!("sin D-PERF del builder en {project}"))
}

#[test]
fn ca04_t1_congelado_y_olvido_son_por_proyecto() {
    let c = db();
    for p in [A, B] { orquestacion::fijar_modo(&c, p, "on").unwrap(); ledger_favorable_a_high(&c, p); }
    // Sin `jev.t1` global, T1 nunca sustituye a T0.
    assert_eq!(tier_builder(&c, A), "T0");
    crate::db::set_setting(&c, orquestacion::T1, "1").unwrap();
    assert_eq!((tier_builder(&c, A), tier_builder(&c, B)), ("T1".into(), "T1".into()));
    // Congelar A no congela B, y descongelar devuelve T1 a A.
    crate::db::set_setting(&c, &format!("{}:{A}", orquestacion::T1_CONGELADO), "1").unwrap();
    assert_eq!((tier_builder(&c, A), tier_builder(&c, B)), ("T0".into(), "T1".into()));
    crate::db::set_setting(&c, &format!("{}:{A}", orquestacion::T1_CONGELADO), "0").unwrap();
    assert_eq!(tier_builder(&c, A), "T1");
    // Olvidar B no toca A.
    let a_antes = ledger::exportar(&c, Some(A)).unwrap()["outcomes"].as_array().unwrap().len();
    assert!(ledger::olvidar(&c, &Olvido::Proyecto { project: B.into() }).unwrap() >= 24);
    assert_eq!(ledger::exportar(&c, Some(B)).unwrap()["outcomes"].as_array().unwrap().len(), 0);
    assert_eq!(ledger::exportar(&c, Some(A)).unwrap()["outcomes"].as_array().unwrap().len(), a_antes);
    assert_eq!((tier_builder(&c, A), tier_builder(&c, B)), ("T1".into(), "T0".into()));
    // Olvidar una celda de A en otro rol no borra la celda builder.
    assert_eq!(ledger::olvidar(&c, &Olvido::Celda { project: A.into(), receta: "correccion".into(), rol: "reviewer".into() }).unwrap(), 0);
    assert_eq!(tier_builder(&c, A), "T1");
}

#[test]
fn ca04_el_estimador_de_a_no_lee_resultados_de_b() {
    let c = db();
    ledger_favorable_a_high(&c, B);
    // `ahora = 0`: peso 1 para todas las filas, para comparar dos bases sin depender del reloj.
    let est = |c: &Connection| ledger::estimar(c, A, "correccion", "builder", None, "medium", &["medium", "high"], 0);
    let r = est(&c);
    assert_eq!((r.esfuerzo, r.motivo.as_str()), (None, "datos insuficientes"), "A no hereda la muestra de B");
    ledger_favorable_a_high(&c, A);
    let con_b = est(&c);
    let solo_a = db();
    ledger_favorable_a_high(&solo_a, A);
    let sin_b = est(&solo_a);
    assert_eq!(con_b.esfuerzo, sin_b.esfuerzo);
    let n = |r: &ledger::Recomendacion| r.celdas.iter().map(|x| (x.esfuerzo.clone(), (x.n * 1e6).round() as i64)).collect::<Vec<_>>();
    assert_eq!(n(&con_b), n(&sin_b), "las celdas de A son idénticas con o sin datos de B");
}

#[test]
fn ca04_decisiones_fijaciones_y_senales_no_cruzan_proyectos() {
    let c = db();
    // Fijaciones de B (proveedor, vetos y exploración) no alcanzan a A.
    let pin = |scope: &str, key: &str, kind: &str, value: Value| Fijacion { scope_kind: scope.into(), scope_key: key.into(),
        target_kind: kind.into(), value, ..Default::default() };
    fijaciones::fijar(&c, &pin("project", B, "proveedor", json!({"valor": "claude"}))).unwrap();
    fijaciones::fijar(&c, &pin("project", B, "veto_proveedor", json!({"valor": "codex"}))).unwrap();
    fijaciones::fijar(&c, &pin("project", B, "veto_skill", json!({"valor": "tests"}))).unwrap();
    fijaciones::fijar(&c, &pin("project", B, "exploracion", json!({}))).unwrap();
    let fa = fijaciones::cargar(&c, A, None, None).unwrap();
    assert!(fa.0.is_empty(), "{:?}", fa.0);
    assert!(fa.proveedor_para("builder", "correccion").is_none() && fa.proveedores_vetados().is_empty() && !fa.exploracion(0));
    let fb = fijaciones::cargar(&c, B, None, None).unwrap();
    assert_eq!((fb.proveedor_para("builder", "x").as_deref(), fb.proveedores_vetados()), (Some("claude"), vec!["codex".to_string()]));
    // Decisiones y señales del turno de A quedan en A.
    orquestacion::fijar_modo(&c, A, "sombra").unwrap();
    let s = session(&c, A);
    let r = run(&c, A, Some(s), "running", false);
    orquestacion::en_turno(&c, A, s, "codex", r, ENCARGO, Some("correccion"), "builder");
    assert!(!diario::listar(&c, A, 200).unwrap().is_empty());
    assert!(diario::listar(&c, B, 200).unwrap().is_empty());
    assert_eq!(total(&c, &format!("SELECT count(*) FROM jev_decisions WHERE project <> '{A}'")), 0);
    assert!(ledger::senal(&c, A, Some(r), "error", "abc", 1.0));
    assert_eq!(c.query_row("SELECT count(*) FROM jev_signals WHERE project=?1", [B], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

#[test]
fn ca04_el_turno_de_a_no_aprende_del_turno_de_b() {
    let c = db();
    orquestacion::fijar_modo(&c, A, "sombra").unwrap();
    let sa = session(&c, A);
    let sb = session(&c, B);
    let previo_b = run(&c, B, Some(sb), "completed", true);
    let r = run(&c, A, Some(sa), "running", false);
    orquestacion::en_turno(&c, A, sa, "codex", r, ENCARGO, Some("correccion"), "builder");
    assert_eq!(c.query_row("SELECT count(*) FROM jev_outcomes WHERE run_id=?1", [previo_b], |r| r.get::<_, i64>(0)).unwrap(), 0,
        "el ledger solo recoge el turno anterior de la misma sesión");
}

// ---------------------------------------------------------------------------
// Ledger y contabilidad local (RF-06 local, RF-26)
// ---------------------------------------------------------------------------

#[test]
fn rf26_ledger_no_sobrescribe_historia_ni_inventa_resultados() {
    let c = db();
    let r = run(&c, A, None, "completed", true);
    let original = Outcome { run_id: r, provider: "codex".into(), model: "m".into(), role_v2: "builder".into(), recipe: "correccion".into(),
        outcome: "aceptado_primera".into(), tokens_in: 10, ..Default::default() };
    assert!(ledger::registrar(&c, &original));
    assert!(!ledger::registrar(&c, &Outcome { outcome: "fallido".into(), tokens_in: 999, ..original.clone() }), "idempotente");
    let (outcome, tokens): (String, i64) = c.query_row("SELECT outcome, tokens_in FROM jev_outcomes WHERE run_id=?1", [r], |x| Ok((x.get(0)?, x.get(1)?))).unwrap();
    assert_eq!((outcome.as_str(), tokens), ("aceptado_primera", 10), "el dato histórico no se sobrescribe");
    // Un turno en marcha, en cola o pausado por cuota no produce resultado.
    for estado in ["running", "queued", "paused_quota", "preparing"] {
        let r = run(&c, A, None, estado, estado == "paused_quota");
        assert!(ledger::desde_run(&c, r).is_none(), "{estado}");
    }
    // Un resultado no categórico se rechaza.
    let r2 = run(&c, A, None, "completed", true);
    assert!(!ledger::registrar(&c, &Outcome { run_id: r2, outcome: "excelente".into(), ..Default::default() }));
}

#[test]
fn rf26_coste_estimado_desconocido_no_se_inventa() {
    let settings = Settings { mode: Mode::Active, model: Some("jev-latest".into()), ..Settings::default() };
    let signals = Signals { risk: "low", priority: "normal", scope: "small", history: "fresh", ambiguous_failure: false };
    let efforts: Vec<String> = EFFORTS.map(str::to_owned).to_vec();
    let respuesta = |model: &str| json!({"model": model, "answers": {"route": {"type": "choice", "choice": "low", "confidence": 0.9}},
        "usage": {"input_tokens": 300, "output_tokens": 5}});
    let sin_precio = decide(&settings, &signals, &efforts, false, |_| Ok(respuesta("jev-9.9.9")));
    assert_eq!((sin_precio.input_tokens, sin_precio.cost_estimate_usd), (Some(300), None), "modelo sin precio: coste desconocido, no 0");
    let con_precio = decide(&settings, &signals, &efforts, false, |_| Ok(respuesta("jev-1.14.0")));
    assert!(con_precio.cost_estimate_usd.is_some_and(|c| c > 0.0));
    // La suma agregada no convierte un coste desconocido en 0.
    let c = db();
    for (trace, id) in [(&con_precio, run(&c, A, None, "completed", true)), (&sin_precio, run(&c, A, None, "completed", true))] {
        c.execute("INSERT INTO jev_routes(run_id,data) VALUES(?1,?2)", params![id, serde_json::to_string(trace).unwrap()]).unwrap();
    }
    let usage = totals(&c).unwrap();
    assert_eq!((usage.tokens, usage.cost_usd), (610, None));
    // La traza registrada no se sobrescribe por un segundo intento del mismo run.
    let id = run(&c, A, None, "completed", true);
    record(&c, id, &con_precio).unwrap();
    assert!(record(&c, id, &sin_precio).is_err());
}

#[test]
fn ca04_credencial_ausente_o_fallo_no_se_maquilla_como_exito() {
    let settings = Settings { mode: Mode::Active, model: Some("jev-latest".into()), ..Settings::default() };
    let signals = Signals { risk: "normal", priority: "normal", scope: "medium", history: "fresh", ambiguous_failure: false };
    let efforts: Vec<String> = EFFORTS.map(str::to_owned).to_vec();
    for motivo in ["credential", "budget", "busy", "timeout", "revoked"] {
        let t = decide(&settings, &signals, &efforts, false, |_| Err(motivo));
        assert_eq!((t.source.as_str(), t.reason.as_deref()), ("api_error", Some(motivo)));
        assert!(t.model.is_none() && t.recommended_effort.is_none() && t.input_tokens.is_none() && t.cost_estimate_usd.is_none());
        let composer = classify_composer_with(&settings, &json!({}), |_| Err(motivo));
        assert!(!composer.used_jev && composer.next_action.is_none());
        assert_eq!(composer.reason.as_deref(), Some(motivo));
    }
    // Sin modelo configurado no hay consulta ni éxito aparente.
    let sin_modelo = Settings { model: None, ..settings };
    assert_eq!(decide(&sin_modelo, &signals, &efforts, false, |_| unreachable!()).source, "unconfigured");
    // Configurar sin credencial devuelve error, nunca un modo activo.
    let error = configure(Change { mode: Mode::Active, policy: Policy::Balanced, timeout_secs: 3, consent: true, light_model: None, advisor: None, advisor_daily: None },
        |_| Err(typesafe::Failure::Credential)).err().unwrap();
    assert!(error.contains("clave"), "{error}");
}

/// Defecto 2 (rojo→verde): en `sombra`, la clasificación del Compositor se
/// aplicaba (sugerencia con `source: jev` y modelo ligero pedido por Jev).
#[test]
fn rf05_sombra_no_aplica_la_clasificacion_del_compositor() {
    let shadow = Settings { mode: Mode::Shadow, model: Some("jev-latest".into()), ..Settings::default() };
    let mut consultado = false;
    let out = classify_composer_with(&shadow, &json!({"event": "turn_end"}), |_| {
        consultado = true;
        Ok(json!({"model": "jev-1.14.0", "usage": {"input_tokens": 90, "output_tokens": 4}, "answers": {
            "next_action": {"type": "choice", "choice": "fix_audit", "confidence": 0.9},
            "generation_tier": {"type": "choice", "choice": "light_model", "confidence": 0.9}}}))
    });
    assert!(consultado, "sombra observa: la consulta autorizada se hace y se contabiliza");
    assert!(!out.used_jev, "sombra no aplica la recomendación al compositor");
    assert_eq!(out.reason.as_deref(), Some("shadow"));
    assert_eq!((out.input_tokens, out.output_tokens), (Some(90), Some(4)), "el consumo observado se conserva");
}

// ---------------------------------------------------------------------------
// Planner, recetas y supervisor (RF-05)
// ---------------------------------------------------------------------------

fn entorno() -> Entorno {
    let p = |id: &str| Proveedor { id: id.into(), sano: true, cuota: planner::Cuota::Disponible };
    Entorno { proveedores: vec![p("codex"), p("claude")], actual: Some("codex".into()), ..Default::default() }
}

fn intencion(tipo: Option<&str>, riesgo: Riesgo, rutas: &[&str]) -> Intencion {
    Intencion { objetivo: "ajusta el comportamiento descrito".into(), tipo: tipo.map(str::to_owned), riesgo_percibido: Some(riesgo),
        rutas: rutas.iter().map(|s| s.to_string()).collect(), ..Default::default() }
}

/// Defecto 1 (rojo→verde): al fusionar `reproducir+corregir`, `verificar` y
/// `revisar` perdían su dependencia y quedaban como encargos sin orden.
#[test]
fn rf05_fases_fusionadas_conservan_las_dependencias() {
    let plan = planner::planificar(&intencion(Some("correccion"), Riesgo::High, &["src/a.rs", "src/b.rs"]), &entorno(), &|_, _, _| None);
    let fases: Vec<(&str, &str, Vec<String>)> = plan.encargos.iter().map(|x| (x.fase.as_str(), x.rol.as_str(), x.depende.clone())).collect();
    assert!(fases.iter().any(|(f, _, _)| *f == "reproducir+corregir"), "{fases:?}");
    for (fase, rol, depende) in &fases {
        if matches!(*rol, "verifier" | "reviewer") {
            assert_eq!(depende, &vec!["reproducir+corregir".to_string()], "{fase} depende de la corrección: {fases:?}");
        }
    }
}

/// Para todas las recetas y riesgos: las dependencias apuntan a encargos
/// anteriores del plan (grafo acíclico) y no se pierde ninguna declarada.
#[test]
fn rf05_dependencias_validas_y_aciclicas_en_todo_el_catalogo() {
    let tipos: Vec<Option<&str>> = std::iter::once(None).chain(recetas::catalogo().iter().flat_map(|r| r.tipos.iter().map(|t| Some(t.as_str())))).collect();
    let rutas: [&[&str]; 3] = [&[], &["src/a.rs", "src/b.rs"], &["a/x/1.rs", "b/y/2.rs", "c/z/3.rs"]];
    for tipo in &tipos {
        for riesgo in [Riesgo::Low, Riesgo::Normal, Riesgo::High, Riesgo::Critical] {
            for r in rutas {
                for causa in [false, true] {
                    let mut i = intencion(*tipo, riesgo, r);
                    i.causa_conocida = causa;
                    let plan = planner::planificar(&i, &entorno(), &|_, _, _| None);
                    let receta = recetas::por_id(&plan.receta);
                    for (n, x) in plan.encargos.iter().enumerate() {
                        for d in &x.depende {
                            let pos = plan.encargos.iter().position(|y| &y.fase == d);
                            assert!(pos.is_some_and(|p| p < n), "{tipo:?}/{riesgo:?}: {} depende de {d} inexistente o posterior", x.fase);
                        }
                        let Some(f) = receta.fases.iter().find(|f| f.id == x.fase) else { continue };
                        let previas = &plan.encargos[..n];
                        let presente = f.depende.iter().any(|d| previas.iter().any(|y| y.fase.split('+').any(|p| p == d)));
                        assert!(!presente || !x.depende.is_empty(), "{tipo:?}/{riesgo:?}: {} perdió su dependencia {:?}", x.fase, f.depende);
                    }
                }
            }
        }
    }
}

#[test]
fn rf05_el_plan_es_determinista_y_respeta_fijaciones() {
    let i = intencion(Some("correccion"), Riesgo::Normal, &["src/a.rs", "src/b.rs"]);
    let quitar_ms = |p: &planner::Plan| { let mut v = serde_json::to_value(p).unwrap(); v["coste_ms"] = json!(0); v };
    let a = quitar_ms(&planner::planificar(&i, &entorno(), &|_, _, _| None));
    let b = quitar_ms(&planner::planificar(&i, &entorno(), &|_, _, _| None));
    assert_eq!(a, b);
    // Fijación de proveedor no disponible: se propone, no se sustituye en silencio.
    let mut e = entorno();
    e.fijaciones = fijaciones::Fijaciones::new(vec![Fijacion { scope_kind: "project".into(), scope_key: A.into(),
        target_kind: "proveedor".into(), value: json!({"valor": "agy"}), ..Default::default() }]);
    let plan = planner::planificar(&i, &e, &|_, _, _| None);
    let prov: Vec<_> = plan.decisiones.iter().filter(|d| d.kind == "D-PROV").collect();
    assert!(!prov.is_empty() && prov.iter().all(|d| d.modo == "proponer"), "{prov:?}");
    assert!(plan.encargos.iter().all(|x| x.perfil.proveedor.as_deref() == Some("agy")));
    // Un esfuerzo fijado prevalece sobre una recomendación T1.
    e.fijaciones = fijaciones::Fijaciones::new(vec![Fijacion { scope_kind: "project".into(), scope_key: A.into(),
        target_kind: "esfuerzo".into(), value: json!({"valor": "medium", "rol": "builder"}), ..Default::default() }]);
    let plan = planner::planificar(&i, &e, &|_, _, _| Some(("high".into(), "T1".into(), json!({}))));
    let builder = plan.encargos.iter().find(|x| x.rol == "builder").unwrap();
    assert_eq!(builder.perfil.esfuerzo, "medium");
}

#[test]
fn rf05_supervisor_respeta_el_limite_de_escalados_y_la_espera_humana() {
    let error = supervisor::Turno { error: Some("error[E0502] en línea 12".into()), ..Default::default() };
    let mut e = Estado { turnos: vec![error.clone(), error.clone(), error], dentro_umbral: true, esfuerzo: "medium".into(), ..Default::default() };
    let p = supervisor::detectar(&e);
    assert!(matches!(p.first(), Some(Patron::ErrorRepetido { veces: 3, .. })));
    let mut automaticos = 0;
    for peldano in 0..4u8 {
        e.ultimo_peldano = peldano;
        let i = supervisor::decidir(&e, &p);
        if i.automatico { automaticos += 1; e.escalados += 1; }
        assert!(e.escalados <= supervisor::MAX_ESCALADOS);
    }
    assert!(automaticos <= supervisor::MAX_ESCALADOS as usize);
    e.escalados = supervisor::MAX_ESCALADOS;
    let tope = supervisor::decidir(&e, &p);
    assert_eq!((tope.peldano, tope.modo, tope.automatico), (4, "proponer", false));
    e.permiso_pendiente = true;
    let espera = supervisor::decidir(&e, &supervisor::detectar(&e));
    assert_eq!((espera.peldano, espera.modo, espera.automatico), (5, "proponer", false));
    // Relevo con efecto externo incierto: nunca automático.
    let incierto = Estado { cuota_agotada: true, alternativa: Some("claude".into()), checkpoint_verificado: true,
        efectos_externos_inciertos: true, dentro_umbral: true, ..Default::default() };
    let i = supervisor::decidir(&incierto, &supervisor::detectar(&incierto));
    assert_eq!((i.modo, i.automatico), ("proponer", false));
}

#[test]
fn rf05_entradas_malformadas_y_sqlite_sin_tablas_no_rompen_ni_inventan() {
    // SQLite sin el esquema de Jev: todo degrada a vacío/off, sin pánico.
    let vacia = Connection::open_in_memory().unwrap();
    vacia.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)").unwrap();
    assert_eq!(orquestacion::modo(&vacia, A), Modo::Off);
    assert!(fijaciones::cargar(&vacia, A, None, None).is_err(), "sin tabla de fijaciones es un error, no una lista vacía aparente");
    assert!(ledger::olvidar(&vacia, &Olvido::Todo).unwrap() == 0 && !ledger::senal(&vacia, A, None, "x", "y", 1.0));
    assert_eq!(ledger::exportar(&vacia, None).unwrap()["outcomes"], json!([]));
    assert!(diario::listar(&vacia, A, 10).is_err());
    // Una fijación con JSON corrupto no aplica nada.
    let c = db();
    c.execute("INSERT INTO jev_pins(pin_id,scope_kind,scope_key,target_kind,value_json) VALUES('x','project',?1,'proveedor','{no-json')", [A]).unwrap();
    let f = fijaciones::cargar(&c, A, None, None).unwrap();
    assert_eq!((f.0.len(), f.proveedor_para("builder", "")), (1, None));
    // Configuración de Jev corrupta: se lee como Local (sin consultas).
    crate::db::set_setting(&c, SETTING, "{corrupto").unwrap();
    assert_eq!(settings(&c).unwrap().mode, Mode::Local);
    crate::db::set_setting(&c, SETTING, &json!({"mode":"active","policy":"balanced","timeoutSecs":99,"model":"jev-latest","lightModel":null}).to_string()).unwrap();
    assert_eq!(settings(&c).unwrap().mode, Mode::Local, "plazo fuera de rango: configuración descartada");
}
