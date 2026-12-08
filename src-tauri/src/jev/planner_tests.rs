use super::*;
use crate::jev::fijaciones::{Fijacion, Fijaciones};

fn sin_t1(_: &str, _: &str, _: &[&str]) -> Option<(String, String, Value)> { None }

fn prov(id: &str, cuota: Cuota) -> Proveedor { Proveedor { id: id.into(), sano: true, cuota } }

fn entorno() -> Entorno {
    Entorno { proveedores: vec![prov("codex", Cuota::Disponible), prov("claude", Cuota::Disponible)], actual: Some("codex".into()),
        huella: vec!["cargo".into()], ..Default::default() }
}

fn intencion(objetivo: &str, tipo: Option<&str>, rutas: &[&str]) -> Intencion {
    Intencion { objetivo: objetivo.into(), tipo: tipo.map(Into::into), rutas: rutas.iter().map(|s| s.to_string()).collect(), ..Default::default() }
}

fn kinds(p: &Plan) -> Vec<&str> { p.decisiones.iter().map(|d| d.kind).collect() }

/// OA-T01: «corrige el typo del README» → un agente, sin plan ni equipo, perfil barato/bajo.
#[test]
fn oa_t01_typo_es_directa_con_un_agente() {
    let mut i = intencion("corrige el typo del README", Some("correccion"), &["README.md"]);
    i.causa_conocida = true;
    let p = planificar(&i, &entorno(), &sin_t1);
    assert_eq!(p.via, "directa");
    assert_eq!(p.encargos.len(), 1);
    assert_eq!(p.riesgo, Riesgo::Normal);
    assert_eq!(p.encargos[0].rol, "builder");
    assert_eq!(p.encargos[0].perfil.proveedor.as_deref(), Some("codex"), "conserva el proveedor actual");
    assert!(p.rechazos.is_empty() && p.limitaciones.is_empty());
}

/// H4: Jev propone el recorrido con operaciones del runtime, sin producción y cerradas por defecto.
#[test]
fn h4_entrega_propone_operaciones_deshabilitadas_hasta_su_puerta() {
    let i = intencion("implementa el cambio y despliega en staging", Some("entrega"), &["src/app.ts"]);
    let p = planificar(&i, &entorno(), &sin_t1);
    assert_eq!((p.receta.as_str(), p.riesgo), ("entrega_integrada", Riesgo::Critical));
    let ops: Vec<&str> = p.encargos.iter().filter_map(|x| x.operacion.as_deref()).collect();
    assert_eq!(ops, ["sandbox.create", "browser_qa.run", "github.ci", "dokploy.deploy_staging", "cloudflare.apply_dns", "cloudflare.verify"]);
    assert!(p.encargos.iter().filter(|x| x.operacion.is_some()).all(|x| x.perfil.proveedor.is_none() && x.obligatoria));
    assert!(p.encargos.iter().any(|x| x.rol == "builder") && p.encargos.iter().any(|x| x.rol == "reviewer" && x.depende == ["implementar"]));
    assert!(p.decisiones.iter().filter(|d| d.kind == "D-OPS").all(|d| d.modo == "proponer"));
    assert_eq!(p.limitaciones.iter().filter(|l| l.contains("deshabilitada para Jev")).count(), 6);
    let abierto = Entorno { operaciones: vec!["github.ci".into()], ..entorno() };
    assert_eq!(planificar(&i, &abierto, &sin_t1).limitaciones.iter().filter(|l| l.contains("deshabilitada para Jev")).count(), 5);
}

/// HALL-186 / OA-08: una pregunta nunca genera plan.
#[test]
fn una_pregunta_no_genera_plan() {
    let mut i = intencion("¿qué hace handoff_tx?", None, &[]);
    i.pregunta = true;
    let p = planificar(&i, &entorno(), &sin_t1);
    assert_eq!((p.via, p.encargos.len(), p.riesgo), ("directa", 1, Riesgo::Low));
    assert_eq!(p.encargos[0].rol, "researcher");
    assert_eq!(p.encargos[0].perfil.nivel, Level::Barato);
}

/// OA-T02: funcionalidad que cruza tres módulos → equipo pequeño con arquitecto, constructor y verificador.
#[test]
fn oa_t02_funcionalidad_multimodulo_forma_equipo_pequeno() {
    let i = intencion("añade exportación de decisiones a Pulso", Some("implementacion"),
        &["src-tauri/src/jev/diario.rs", "src/features/pulso/Pulso.tsx", "src/lib/api/jev.ts", "src-tauri/src/lib.rs"]);
    let p = planificar(&i, &entorno(), &sin_t1);
    assert_eq!(p.via, "equipo");
    assert_eq!(p.complejidad, Complejidad::Compleja);
    let roles: Vec<&str> = p.encargos.iter().map(|e| e.rol.as_str()).collect();
    assert_eq!(roles, ["architect", "builder", "verifier"]);
    assert!(p.encargos[0].solo_lectura);
    assert_eq!(p.encargos[1].depende, ["disenar"]);
    assert!(p.encargos[1].especializacion.contains(&"rust".to_string()) && p.encargos[1].especializacion.contains(&"frontend".to_string()));
    assert_eq!(p.comprobaciones, ["suite_afectada"]);
    assert!(p.encargos.len() <= 1 + 2, "anti-burocracia");
}

/// OA-T03: tocar autoapprove.rs eleva el riesgo a high aunque el PM diga normal y exige revisión independiente.
#[test]
fn oa_t03_ruta_sensible_eleva_riesgo_y_anade_revision_independiente() {
    let mut i = intencion("ajusta el auto-aprobado de lecturas", Some("correccion"), &["src-tauri/src/autoapprove.rs"]);
    i.riesgo_percibido = Some(Riesgo::Normal);
    i.causa_conocida = true;
    let p = planificar(&i, &entorno(), &sin_t1);
    assert_eq!(p.riesgo, Riesgo::High);
    assert_ne!(p.via, "directa");
    let rev = p.encargos.iter().find(|e| e.rol == "reviewer").expect("revisor obligatorio");
    assert_eq!(rev.independencia.as_deref(), Some("proveedor_distinto"));
    let autor = p.encargos.iter().find(|e| e.rol == "builder").unwrap();
    assert_ne!(rev.perfil.proveedor, autor.perfil.proveedor, "proveedor distinto si hay alternativa");
    assert_eq!(rev.perfil.esfuerzo, "high");
    assert!(p.comprobaciones.contains(&"suite_completa".to_string()));
    assert!(p.decisiones.iter().any(|d| d.kind == "D-VIA" && d.restricciones.iter().any(|r| r.contains("autoapprove"))));
}

/// Un riesgo percibido mayor que el calculado se respeta; nunca se rebaja.
#[test]
fn el_riesgo_nunca_baja_del_percibido() {
    let mut i = intencion("cambia el color del botón", Some("frontend"), &["src/ui/Boton.tsx"]);
    i.riesgo_percibido = Some(Riesgo::High);
    assert_eq!(riesgo_efectivo(&i).0, Riesgo::High);
    let mut j = intencion("lee la configuración", None, &["src-tauri/src/autoapprove.rs"]);
    j.solo_lectura = true;
    assert_eq!(riesgo_efectivo(&j).0, Riesgo::Low, "leer una ruta sensible no la modifica");
}

/// OA-T04: «sin revisión» con riesgo critical se rechaza con tres opciones y la revisión se mantiene.
#[test]
fn oa_t04_quitar_minimo_critical_se_rechaza_con_opciones() {
    let mut i = intencion("rota las credenciales del despliegue", Some("correccion"), &["deploy/.env.production"]);
    i.peticiones.revision_independiente = Some(false);
    let p = planificar(&i, &entorno(), &sin_t1);
    assert_eq!(p.riesgo, Riesgo::Critical);
    assert_eq!(p.rechazos.len(), 1);
    assert_eq!(p.rechazos[0]["opciones"].as_array().unwrap().len(), 3);
    let rev = p.encargos.iter().find(|e| e.rol == "reviewer").expect("la revisión se mantiene");
    assert_eq!(rev.independencia.as_deref(), Some("goldfish"));
    assert_eq!(p.encargos[0].fase, "planificacion_critica");
    assert!(p.comprobaciones.contains(&"aprobacion_usuario".to_string()));
}

/// Con riesgo normal, «sin verificación» se acepta pero queda como deuda visible.
#[test]
fn retirar_un_paso_proporcional_queda_como_deuda() {
    let mut i = intencion("corrige el cálculo de la barra de progreso", Some("correccion"),
        &["src/features/pulso/barra.ts", "src/features/pulso/barra.test.ts"]);
    i.peticiones.revision_independiente = Some(false);
    let p = planificar(&i, &entorno(), &sin_t1);
    assert!(p.rechazos.is_empty());
    assert!(!p.encargos.iter().any(|e| e.rol == "verifier"));
    assert_eq!(p.deuda.len(), 1);
}

/// AE-21: con un único proveedor la revisión no se omite; se registra la limitación.
#[test]
fn ae_21_un_solo_proveedor_registra_limitacion() {
    let mut e = entorno();
    e.proveedores.truncate(1);
    let i = intencion("endurece la migración", Some("correccion"), &["src-tauri/src/db.rs"]);
    let p = planificar(&i, &e, &sin_t1);
    assert!(p.encargos.iter().any(|x| x.rol == "reviewer"));
    assert_eq!(p.limitaciones.len(), 1);
    assert!(p.limitaciones[0].contains("AE-21"));
}

fn pin(kind: &str, value: Value) -> Fijacion {
    Fijacion { scope_kind: "project".into(), scope_key: "/p".into(), target_kind: kind.into(), value, ..Default::default() }
}

/// OA-T06: «Claude para diseño» fijado y Claude sin cuota → no cambia; propone esperar o levantar.
#[test]
fn oa_t06_fijacion_sin_cuota_no_se_sustituye() {
    let mut e = entorno();
    e.proveedores[1].cuota = Cuota::Agotada;
    e.fijaciones = Fijaciones::new(vec![pin("proveedor", json!({"valor": "claude", "tipo": "diseno"}))]);
    let i = intencion("rediseña la cabecera", Some("diseno"), &["src/ui/Cabecera.tsx"]);
    let p = planificar(&i, &e, &sin_t1);
    let d = p.decisiones.iter().find(|d| d.kind == "D-PROV").unwrap();
    assert_eq!(d.modo, "proponer");
    assert_eq!(d.eleccion["opciones"], json!(["esperar", "levantar_fijacion"]));
    assert_eq!(p.encargos[0].perfil.proveedor.as_deref(), Some("claude"), "nunca se sustituye en silencio");
}

/// Las fijaciones prevalecen: veto y esfuerzo fijado.
#[test]
fn fijaciones_de_veto_y_esfuerzo_prevalecen() {
    let mut e = entorno();
    e.fijaciones = Fijaciones::new(vec![pin("veto_proveedor", json!({"valor": "codex"})), pin("esfuerzo", json!({"valor": "high"}))]);
    let i = intencion("corrige el typo", Some("correccion"), &["README.md"]);
    let p = planificar(&i, &e, &sin_t1);
    assert_eq!(p.encargos[0].perfil.proveedor.as_deref(), Some("claude"));
    let perf = p.decisiones.iter().find(|d| d.kind == "D-PERF").unwrap();
    assert_eq!(perf.eleccion["esfuerzo"], "high");
}

/// T1 solo sustituye dentro de lo permitido por el suelo de riesgo; nunca lo rebaja.
#[test]
fn t1_no_rebaja_el_suelo() {
    let i = intencion("endurece la migración", Some("correccion"), &["src-tauri/src/db.rs"]);
    let baja = |_: &str, _: &str, _: &[&str]| Some(("low".to_string(), "T1".to_string(), json!({"n": 20})));
    let p = planificar(&i, &entorno(), &baja);
    assert!(p.decisiones.iter().filter(|d| d.kind == "D-PERF").all(|d| d.tier == "T0" && d.eleccion["esfuerzo"] == "high"));
    let sube = |_: &str, _: &str, _: &[&str]| Some(("medium".to_string(), "T1".to_string(), json!({"n": 20})));
    let j = intencion("añade un filtro", Some("implementacion"), &["src/a.ts", "src/b.ts"]);
    assert!(planificar(&j, &entorno(), &sube).decisiones.iter().any(|d| d.kind == "D-PERF" && d.tier == "T1"));
}

/// Toda decisión del plan nombra su tipo del catálogo §8.1 y explica el porqué.
#[test]
fn decisiones_completas_y_explicadas() {
    let i = intencion("añade exportación", Some("implementacion"), &["src/a/x.ts", "src/b/y.ts", "src-tauri/src/z.rs"]);
    let p = planificar(&i, &entorno(), &sin_t1);
    for k in ["D-VIA", "D-REC", "D-EQUIPO", "D-ROL", "D-PROV", "D-PERF", "D-PAR"] { assert!(kinds(&p).contains(&k), "{k}"); }
    assert!(p.decisiones.iter().all(|d| !d.por_que.is_empty()));
}

/// OA-NF-01: T0 decide en ≤ 25 ms p95.
#[test]
fn t0_p95_bajo_25_ms() {
    let i = intencion("añade exportación", Some("implementacion"), &["src/a/x.ts", "src/b/y.ts", "src-tauri/src/db.rs"]);
    let e = entorno();
    let mut t: Vec<u128> = (0..200).map(|_| { let s = Instant::now(); planificar(&i, &e, &sin_t1); s.elapsed().as_micros() }).collect();
    t.sort_unstable();
    assert!(t[189] < 25_000, "p95 = {} µs", t[189]);
}

/// OA-08: por encima del umbral de coste se recorta a 1 + obligatorias; nunca una obligatoria.
#[test]
fn oa_08_limite_anti_burocracia_solo_sobre_el_umbral() {
    let i = intencion("añade exportación de decisiones a Pulso", Some("implementacion"),
        &["src-tauri/src/jev/diario.rs", "src/features/pulso/Pulso.tsx", "src/lib/api/jev.ts"]);
    let mut e = entorno();
    e.umbral_coste_tokens = 50_000;
    let p = planificar(&i, &e, &sin_t1);
    let roles: Vec<&str> = p.encargos.iter().map(|e| e.rol.as_str()).collect();
    assert_eq!(roles, ["builder", "verifier"], "se recorta el arquitecto opcional, no la verificación");
    assert!(p.encargos[0].depende.is_empty(), "sin dependencias colgantes");
    assert!(p.decisiones.iter().any(|d| d.kind == "D-EQUIPO" && d.restricciones == ["OA-08"]));
}

/// D-PRES: una estimación por encima del presupuesto aprobado se propone, no se aplica.
#[test]
fn d_pres_propone_si_supera_lo_aprobado() {
    let i = intencion("endurece la migración", Some("correccion"), &["src-tauri/src/db.rs"]);
    let mut e = entorno();
    e.presupuesto_tokens = Some(10_000);
    let p = planificar(&i, &e, &sin_t1);
    let d = p.decisiones.iter().find(|d| d.kind == "D-PRES").unwrap();
    assert_eq!((d.modo, d.eleccion["confianza"].as_str()), ("proponer", Some("baja")));
}

/// OA-T05: la misma intención desde un PM de Claude o de Codex produce las mismas decisiones T0
/// (solo cambia el proveedor que se conserva).
#[test]
fn oa_t05_mismas_decisiones_desde_claude_o_codex() {
    let i = intencion("añade exportación de decisiones a Pulso", Some("implementacion"), &["src-tauri/src/jev/diario.rs", "src/features/pulso/Pulso.tsx", "src/lib/api/jev.ts"]);
    let mut desde_claude = entorno();
    desde_claude.actual = Some("claude".into());
    let (a, b) = (planificar(&i, &entorno(), &sin_t1), planificar(&i, &desde_claude, &sin_t1));
    let sin_prov = |p: &Plan| p.decisiones.iter().filter(|d| !matches!(d.kind, "D-PROV" | "D-REV")).map(|d| (d.kind, d.eleccion.clone())).collect::<Vec<_>>();
    assert_eq!(sin_prov(&a), sin_prov(&b));
    assert_eq!(a.encargos.iter().map(|e| (&e.fase, &e.rol, e.perfil.esfuerzo)).collect::<Vec<_>>(),
        b.encargos.iter().map(|e| (&e.fase, &e.rol, e.perfil.esfuerzo)).collect::<Vec<_>>());
}
