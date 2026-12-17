use std::cell::{Cell, RefCell};

use super::*;

struct Falso { id: &'static str, clase: Clase, r: Result<Respuesta, Fallo>, llamadas: Cell<u32>, visto: RefCell<Option<Consulta>> }

impl Falso {
    fn new(id: &'static str, clase: Clase, r: Result<Respuesta, Fallo>) -> Self {
        Self { id, clase, r, llamadas: Cell::new(0), visto: RefCell::new(None) }
    }
}

impl Asesor for Falso {
    fn id(&self) -> &str { self.id }
    fn clase(&self) -> Clase { self.clase }
    fn consultar(&self, c: &Consulta) -> Result<Respuesta, Fallo> {
        self.llamadas.set(self.llamadas.get() + 1);
        *self.visto.borrow_mut() = Some(c.clone());
        self.r.clone()
    }
}

fn conn(ajustes: &[&str]) -> Connection {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE jev_decisions (tier TEXT, evidence_json TEXT, created_at INTEGER DEFAULT (unixepoch()), cost_tokens INTEGER NOT NULL DEFAULT 0);").unwrap();
    for k in ajustes { c.execute("INSERT INTO settings VALUES (?1, '1')", [k]).unwrap(); }
    c
}

fn necesidad() -> Necesidad { Necesidad { confianza_t01: 0.4, riesgo_alto: true, tokens_encargo: 100_000, ..Default::default() } }

fn consulta() -> Consulta {
    Consulta { decision: "D-PERF", opciones: vec!["medium".into(), "high".into()], senales: json!({"riesgo": "high"}),
        objetivo: Some("x".repeat(500)) }
}

fn ok(e: &str, conf: f64) -> Result<Respuesta, Fallo> { Ok(Respuesta { eleccion: e.into(), confianza: conf, tokens: 300 }) }

#[test]
fn sin_activar_sin_ambiguedad_o_sin_impacto_no_consulta() {
    let a = Falso::new("propio", Clase::ModeloPropio, ok("high", 0.9));
    assert_eq!(consultar(&conn(&[]), &[&a], &necesidad(), consulta()).motivo, "T2 desactivado");
    let c = conn(&[T2_ACTIVO]);
    let mut n = necesidad();
    n.confianza_t01 = 0.9;
    assert_eq!(consultar(&c, &[&a], &n, consulta()).tier, "T0");
    let mut n = necesidad();
    n.riesgo_alto = false; n.diferencia_coste = 1.0; n.umbral_coste = 5.0;
    assert_eq!(consultar(&c, &[&a], &n, consulta()).motivo, "impacto por debajo del umbral");
    assert_eq!(a.llamadas.get(), 0);
}

/// OA-T32: presupuesto de Jev agotado → T0 sin bloquear; la traza lo indica.
#[test]
fn oa_t32_presupuesto_agotado_vuelve_a_t0() {
    let c = conn(&[T2_ACTIVO]);
    let a = Falso::new("propio", Clase::ModeloPropio, ok("high", 0.9));
    let mut n = necesidad();
    n.tokens_t2_encargo = 2_000;
    let r = consultar(&c, &[&a], &n, consulta());
    assert_eq!(r.tier, "T0");
    assert!(r.motivo.contains("presupuesto de Jev agotado"));
    for _ in 0..DIARIAS_MAX { c.execute("INSERT INTO jev_decisions (tier, evidence_json) VALUES ('T2', '{}')", []).unwrap(); }
    assert!(consultar(&c, &[&a], &necesidad(), consulta()).motivo.contains("límite diario"));
    assert_eq!(a.llamadas.get(), 0);
}

/// OA-T46: local sin contrato no se ofrece; con dos asesores se consulta uno y, si falla, T0.
#[test]
fn oa_t46_un_solo_asesor_y_sin_cadena() {
    let c = conn(&[T2_ACTIVO]);
    let local = Falso::new("ollama", Clase::ModeloLocal, ok("high", 0.9));
    let falla = Falso::new("propio", Clase::ModeloPropio, Err("timeout".into()));
    let otro = Falso::new("otro", Clase::ModeloPropio, ok("high", 0.9));
    let r = consultar(&c, &[&local, &falla, &otro], &necesidad(), consulta());
    assert_eq!((r.tier, r.asesor.as_deref()), ("T0", Some("propio")));
    assert_eq!((local.llamadas.get(), falla.llamadas.get(), otro.llamadas.get()), (0, 1, 0));
    c.execute("INSERT INTO settings VALUES ('jev.asesor.contrato:ollama', '1')", []).unwrap();
    let r = consultar(&c, &[&local, &falla], &necesidad(), consulta());
    assert_eq!((r.tier, r.eleccion.as_deref()), ("T2", Some("high")));
}

#[test]
fn texto_solo_con_consentimiento_y_recortado() {
    let c = conn(&[T2_ACTIVO]);
    c.execute("INSERT INTO settings VALUES ('jev.routing.v2', ?1)", [json!({"mode": "active", "policy": "balanced", "timeoutSecs": 3, "model": "m", "lightModel": null}).to_string()]).unwrap();
    assert!(consentimiento_senales(&c));
    let ts = Falso::new("typesafe", Clase::Senales, ok("high", 0.9));
    consultar(&c, &[&ts], &necesidad(), consulta());
    assert!(ts.visto.borrow().as_ref().unwrap().objetivo.is_none(), "TypeSafe nunca recibe texto");
    let propio = Falso::new("propio", Clase::ModeloPropio, ok("high", 0.9));
    consultar(&c, &[&propio], &necesidad(), consulta());
    assert!(propio.visto.borrow().as_ref().unwrap().objetivo.is_none(), "sin jev.advisor.text.v1");
    c.execute("INSERT INTO settings VALUES (?1, '1')", [CONSENTIMIENTO_TEXTO]).unwrap();
    consultar(&c, &[&propio], &necesidad(), consulta());
    assert_eq!(propio.visto.borrow().as_ref().unwrap().objetivo.as_ref().unwrap().chars().count(), OBJETIVO_MAX);
    let sin = Falso::new("typesafe", Clase::Senales, ok("high", 0.9));
    let c2 = conn(&[T2_ACTIVO]);
    assert!(consultar(&c2, &[&sin], &necesidad(), consulta()).motivo.contains("ningún asesor"), "sin jev.routing.v2");
}

#[test]
fn respuesta_fuera_de_opciones_o_poco_confiada_no_se_aplica() {
    let c = conn(&[T2_ACTIVO]);
    let fuera = Falso::new("p", Clase::ModeloPropio, ok("max", 0.99));
    assert_eq!(consultar(&c, &[&fuera], &necesidad(), consulta()).motivo, "respuesta fuera de las opciones");
    let duda = Falso::new("p", Clase::ModeloPropio, ok("high", 0.5));
    assert_eq!(consultar(&c, &[&duda], &necesidad(), consulta()).tier, "T0");
}

#[test]
fn prueba_de_contrato_y_adaptador_estructurado() {
    let bueno = Estructurado { id: "local".into(), clase: Clase::ModeloLocal, llamar: |_p: &str, s: &Value| {
        assert_eq!(s["properties"]["eleccion"]["enum"], json!(["medium", "high"]));
        Ok((json!({"eleccion": "medium", "confianza": 0.8}), 50))
    } };
    let casos = vec![consulta(); 20];
    assert!(probar_contrato(&bueno, &casos).0);
    let malo = Estructurado { id: "local".into(), clase: Clase::ModeloLocal, llamar: |_: &str, _: &Value| Ok((json!({"eleccion": "x"}), 0)) };
    let (ok, ev) = probar_contrato(&malo, &casos);
    assert!(!ok);
    assert_eq!(ev["validas"], 0);
}

/// Registra una consulta como lo hace `orquestacion::turno` (D-SUP con `evidence.asesor`).
fn anotar_consulta(c: &Connection, run: i64, r: &Resultado) {
    c.execute("INSERT INTO jev_decisions (run_id, tier, evidence_json, cost_tokens) VALUES (?1, ?2, ?3, ?4)",
        params![run, r.tier, json!({"asesor": r.asesor}).to_string(), r.tokens as i64]).unwrap();
}

fn conn_runs(ajustes: &[&str]) -> Connection {
    let c = conn(ajustes);
    c.execute_batch("ALTER TABLE jev_decisions ADD COLUMN run_id INTEGER;
        CREATE TABLE task_runs (id INTEGER PRIMARY KEY, session_id INTEGER);").unwrap();
    c
}

/// RF-06: el límite diario cuenta las consultas hechas, también las que no se aplicaron
/// (confianza baja, fuera de opciones o fallo); si no, los reintentos fallidos lo esquivan.
#[test]
fn rf06_limite_diario_cuenta_intentos_no_aplicados() {
    let c = conn_runs(&[T2_ACTIVO]);
    let duda = Falso::new("p", Clase::ModeloPropio, ok("high", 0.5));
    for _ in 0..DIARIAS_MAX {
        let r = consultar(&c, &[&duda], &necesidad(), consulta());
        assert_eq!((r.tier, r.tokens), ("T0", 300));
        anotar_consulta(&c, 1, &r);
    }
    assert_eq!(duda.llamadas.get(), DIARIAS_MAX);
    let r = consultar(&c, &[&duda], &necesidad(), consulta());
    assert!(r.motivo.contains("límite diario"), "{}", r.motivo);
    assert_eq!(duda.llamadas.get(), DIARIAS_MAX, "rechazo antes de consultar");
}

/// RF-06 / OA-NF-05: el presupuesto del encargo es acumulado: suma los tokens T2 de todos los
/// turnos de la sesión, con o sin respuesta aplicada, y al agotarse se rechaza antes de consultar.
#[test]
fn rf06_presupuesto_acumulado_por_sesion() {
    let c = conn_runs(&[T2_ACTIVO]);
    c.execute_batch("INSERT INTO task_runs VALUES (1, 7), (2, 7), (3, 8);").unwrap();
    let a = Falso::new("p", Clase::ModeloPropio, ok("high", 0.9));
    let duda = Falso::new("p", Clase::ModeloPropio, ok("high", 0.5));
    let mut n = necesidad(); // tope: 2 % de 100 000 = 2 000 tokens
    n.sesion = Some(7);
    for (run, asesor) in [(1, &a), (2, &duda), (1, &a), (2, &duda), (1, &a), (2, &duda)] {
        let r = consultar(&c, &[asesor], &n, consulta());
        anotar_consulta(&c, run, &r);
    }
    assert_eq!(tokens_t2_sesion(&c, 7), Ok(1_800));
    assert_eq!(tokens_t2_sesion(&c, 8), Ok(0), "otra sesión no comparte presupuesto");
    // Techo estricto: 1 800 + 300 (mayor consumo observado) > 2 000 → se rechaza antes de consultar.
    let antes = a.llamadas.get();
    let r = consultar(&c, &[&a], &n, consulta());
    assert!(r.motivo.contains("presupuesto de Jev insuficiente"), "{}", r.motivo);
    assert_eq!((r.tier, r.asesor, a.llamadas.get()), ("T0", None, antes), "sin consulta externa");
    assert_eq!(tokens_t2_sesion(&c, 7), Ok(1_800), "el tope nunca se rebasa");
}

/// RF-06: revocar el consentimiento de H1 (modo `local` o sin modelo) o desactivar T2 impide la
/// consulta a TypeSafe en la siguiente decisión, sin bloquear: T0.
#[test]
fn rf06_consentimiento_revocado_no_consulta() {
    let c = conn(&[T2_ACTIVO]);
    let fijar = |modo: &str, modelo: Option<&str>| c.execute("INSERT INTO settings VALUES ('jev.routing.v2', ?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [json!({"mode": modo, "policy": "balanced", "timeoutSecs": 3, "model": modelo, "lightModel": null}).to_string()]).unwrap();
    fijar("active", Some("m"));
    let ts = Falso::new("typesafe", Clase::Senales, ok("high", 0.9));
    assert!(typesafe(&c).is_some());
    assert_eq!(consultar(&c, &[&ts], &necesidad(), consulta()).tier, "T2");
    fijar("local", Some("m"));
    assert!(typesafe(&c).is_none() && !consentimiento_senales(&c));
    assert!(consultar(&c, &[&ts], &necesidad(), consulta()).motivo.contains("ningún asesor"));
    fijar("active", None);
    assert!(typesafe(&c).is_none());
    assert!(consultar(&c, &[&ts], &necesidad(), consulta()).motivo.contains("ningún asesor"));
    fijar("active", Some("m"));
    c.execute("UPDATE settings SET value='0' WHERE key=?1", [T2_ACTIVO]).unwrap();
    assert_eq!(consultar(&c, &[&ts], &necesidad(), consulta()).motivo, "T2 desactivado");
    assert_eq!(ts.llamadas.get(), 1, "solo la consulta autorizada");
}

/// RF-06: red caída, llave bloqueada o respuesta incompleta → T0/T1 sin otro asesor ni bloqueo.
#[test]
fn rf06_red_caida_y_respuesta_incompleta_degradan_a_t0() {
    let c = conn(&[T2_ACTIVO]);
    for fallo in ["unavailable", "timeout", "credential", "rate_limit", "invalid_response"] {
        let caido = Falso::new("typesafe", Clase::ModeloPropio, Err(fallo.into()));
        let otro = Falso::new("otro", Clase::ModeloPropio, ok("high", 0.9));
        let r = consultar(&c, &[&caido, &otro], &necesidad(), consulta());
        assert_eq!((r.tier, r.eleccion, r.tokens), ("T0", None, 0));
        assert!(r.motivo.contains(fallo) && r.motivo.contains("sin otro asesor"), "{}", r.motivo);
        assert_eq!((caido.llamadas.get(), otro.llamadas.get()), (1, 0));
    }
    // Respuesta HTTP 200 incompleta de TypeSafe: sin `usage` no se inventa consumo.
    assert_eq!(interpretar(&json!({})).unwrap_err().tokens, 0);
    assert_eq!(interpretar(&json!({"answers": {"choice": {"confidence": 0.9}}})).unwrap_err().tokens, 0);
    let sin_conf = interpretar(&json!({"answers": {"choice": {"choice": "high"}}, "usage": {"input_tokens": 10}})).unwrap();
    assert_eq!((sin_conf.confianza, sin_conf.tokens), (0.0, 10));
    let t = Falso::new("t", Clase::ModeloPropio, Ok(sin_conf));
    assert_eq!(consultar(&c, &[&t], &necesidad(), consulta()).motivo, "confianza 0.00 insuficiente");
    let completa = interpretar(&json!({"answers": {"choice": {"choice": "high", "confidence": 0.8}}, "usage": {"input_tokens": 200, "output_tokens": 9}})).unwrap();
    assert_eq!(completa, Respuesta { eleccion: "high".into(), confianza: 0.8, tokens: 209 });
}

/// RF-06: una respuesta 200 inválida con `usage` conserva el consumo observado al degradar a T0,
/// y ese consumo cuenta para el presupuesto acumulado de la sesión.
#[test]
fn rf06_respuesta_invalida_conserva_consumo() {
    let f = interpretar(&json!({"answers": {}, "usage": {"input_tokens": 120, "output_tokens": 5}})).unwrap_err();
    assert_eq!(f, Fallo { motivo: "sin elección".into(), tokens: 125 });
    let c = conn_runs(&[T2_ACTIVO]);
    c.execute("INSERT INTO task_runs VALUES (1, 7)", []).unwrap();
    let t = Falso::new("typesafe", Clase::ModeloPropio, Err(f));
    let mut n = necesidad();
    n.sesion = Some(7);
    let r = consultar(&c, &[&t], &n, consulta());
    assert_eq!((r.tier, r.eleccion.as_deref(), r.tokens), ("T0", None, 125));
    assert!(r.motivo.contains("sin elección"), "{}", r.motivo);
    anotar_consulta(&c, 1, &r);
    assert_eq!(tokens_t2_sesion(&c, 7), Ok(125));
    // Adaptador estructurado: salida inválida con tokens informados.
    let e = Estructurado { id: "l".into(), clase: Clase::ModeloLocal, llamar: |_: &str, _: &Value| Ok((json!({"eleccion": "high"}), 40)) };
    assert_eq!(e.consultar(&consulta()).unwrap_err().tokens, 40);
}

/// RF-06: una confianza fuera de [0,1] (o no finita) es una respuesta inválida, nunca T2.
#[test]
fn rf06_confianza_fuera_de_rango_no_se_aplica() {
    for conf in [7.0, 1.0001, -0.2] {
        let f = interpretar(&json!({"answers": {"choice": {"choice": "high", "confidence": conf}}, "usage": {"output_tokens": 3}})).unwrap_err();
        assert_eq!(f, Fallo { motivo: "confianza fuera de [0,1]".into(), tokens: 3 });
        let e = Estructurado { id: "l".into(), clase: Clase::ModeloLocal, llamar: move |_: &str, _: &Value| Ok((json!({"eleccion": "high", "confianza": conf}), 8)) };
        assert_eq!(e.consultar(&consulta()).unwrap_err().motivo, "confianza fuera de [0,1]");
    }
    let c = conn(&[T2_ACTIVO]);
    for conf in [7.0, f64::NAN, f64::INFINITY] {
        let a = Falso::new("p", Clase::ModeloPropio, ok("high", conf));
        let r = consultar(&c, &[&a], &necesidad(), consulta());
        assert_eq!((r.tier, r.eleccion, r.motivo.as_str()), ("T0", None, "confianza fuera de [0,1]"));
    }
}

/// RF-06: si la contabilidad T2 no se puede leer (error SQL, desbordamiento, suma no entera o
/// negativa), T0/T1 con motivo explícito y cero llamadas externas.
#[test]
fn rf06_contabilidad_ilegible_no_consulta() {
    let a = Falso::new("p", Clase::ModeloPropio, ok("high", 0.9));
    let mut n = necesidad();
    n.sesion = Some(7);
    let casos = [
        ("sin task_runs", "", false),
        ("desbordamiento", "INSERT INTO jev_decisions(run_id,tier,evidence_json,cost_tokens) VALUES (1,'T0','{\"asesor\":\"p\"}',9223372036854775807),(1,'T0','{\"asesor\":\"p\"}',9223372036854775807);", true),
        ("no entera", "INSERT INTO jev_decisions(run_id,tier,evidence_json,cost_tokens) VALUES (1,'T0','{\"asesor\":\"p\"}','abc');", true),
        ("negativa", "INSERT INTO jev_decisions(run_id,tier,evidence_json,cost_tokens) VALUES (1,'T0','{\"asesor\":\"p\"}',-5);", true),
    ];
    for (caso, sql, con_runs) in casos {
        let c = if con_runs { conn_runs(&[T2_ACTIVO]) } else { conn(&[T2_ACTIVO]) };
        if con_runs { c.execute_batch(&format!("INSERT INTO task_runs VALUES (1, 7); {sql}")).unwrap(); }
        assert!(tokens_t2_sesion(&c, 7).is_err(), "{caso}");
        let r = consultar(&c, &[&a], &n, consulta());
        assert_eq!((r.tier, r.asesor.as_deref()), ("T0", None), "{caso}");
        assert!(r.motivo.starts_with(CONTABILIDAD_ILEGIBLE) && r.motivo.contains("sin consulta externa"), "{caso}: {}", r.motivo);
    }
    // Límite diario ilegible: sin tabla `jev_decisions`.
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO settings VALUES ('jev.t2','1');").unwrap();
    assert!(consultar(&c, &[&a], &necesidad(), consulta()).motivo.starts_with(CONTABILIDAD_ILEGIBLE));
    assert_eq!(a.llamadas.get(), 0, "ninguna llamada externa con la contabilidad desconocida");
}

/// RF-06: el límite diario es configurable (1..=100); un valor ausente, ilegible o fuera de rango usa 20.
#[test]
fn rf06_limite_diario_configurable() {
    let c = conn_runs(&[T2_ACTIVO]);
    assert_eq!(diarias_max(&c), DIARIAS_MAX);
    for malo in ["0", "101", "x", "-3"] {
        c.execute("INSERT INTO settings VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [DIARIAS_AJUSTE, malo]).unwrap();
        assert_eq!(diarias_max(&c), DIARIAS_MAX, "{malo}");
    }
    c.execute("UPDATE settings SET value='3' WHERE key=?1", [DIARIAS_AJUSTE]).unwrap();
    let duda = Falso::new("p", Clase::ModeloPropio, ok("high", 0.5));
    for _ in 0..3 { let r = consultar(&c, &[&duda], &necesidad(), consulta()); anotar_consulta(&c, 1, &r); }
    let r = consultar(&c, &[&duda], &necesidad(), consulta());
    assert!(r.motivo.contains("límite diario"), "{}", r.motivo);
    assert_eq!(duda.llamadas.get(), 3);
}

/// RF-06: sin historial no hay reserva (primera consulta permitida); una suma negativa es ilegible, no 0.
#[test]
fn rf06_reserva_sin_historial_y_contabilidad_negativa() {
    let c = conn_runs(&[T2_ACTIVO]);
    let a = Falso::new("p", Clase::ModeloPropio, ok("high", 0.9));
    let mut n = necesidad();
    n.tokens_t2_encargo = 1_999;
    assert_eq!(consultar(&c, &[&a], &n, consulta()).tier, "T2", "sin historial cabe la primera consulta");
    c.execute("INSERT INTO jev_decisions (tier, evidence_json, cost_tokens) VALUES ('T0', ?1, -5)", [json!({"asesor": "p"}).to_string()]).unwrap();
    let r = consultar(&c, &[&a], &necesidad(), consulta());
    assert!(r.motivo.starts_with(CONTABILIDAD_ILEGIBLE), "{}", r.motivo);
}
