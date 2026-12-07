use std::cell::{Cell, RefCell};

use super::*;

struct Falso { id: &'static str, clase: Clase, r: Result<Respuesta, String>, llamadas: Cell<u32>, visto: RefCell<Option<Consulta>> }

impl Falso {
    fn new(id: &'static str, clase: Clase, r: Result<Respuesta, String>) -> Self {
        Self { id, clase, r, llamadas: Cell::new(0), visto: RefCell::new(None) }
    }
}

impl Asesor for Falso {
    fn id(&self) -> &str { self.id }
    fn clase(&self) -> Clase { self.clase }
    fn consultar(&self, c: &Consulta) -> Result<Respuesta, String> {
        self.llamadas.set(self.llamadas.get() + 1);
        *self.visto.borrow_mut() = Some(c.clone());
        self.r.clone()
    }
}

fn conn(ajustes: &[&str]) -> Connection {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE jev_decisions (tier TEXT, evidence_json TEXT, created_at INTEGER DEFAULT (unixepoch()));").unwrap();
    for k in ajustes { c.execute("INSERT INTO settings VALUES (?1, '1')", [k]).unwrap(); }
    c
}

fn necesidad() -> Necesidad { Necesidad { confianza_t01: 0.4, riesgo_alto: true, tokens_encargo: 100_000, ..Default::default() } }

fn consulta() -> Consulta {
    Consulta { decision: "D-PERF", opciones: vec!["medium".into(), "high".into()], senales: json!({"riesgo": "high"}),
        objetivo: Some("x".repeat(500)) }
}

fn ok(e: &str, conf: f64) -> Result<Respuesta, String> { Ok(Respuesta { eleccion: e.into(), confianza: conf, tokens: 300 }) }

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
