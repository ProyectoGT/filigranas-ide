//! Asesores T2 de Jev (OA §8.2, OA-30). Opcionales, seleccionables y
//! presupuestados. Sin cadenas: una consulta por decisión, un único asesor por
//! consulta y, si falla, T0/T1; nunca otro asesor.
use std::time::Instant;

use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::{json, Value};

/// Consentimiento de texto para modelos propios o locales (el de señales es `jev.routing.v2`, de H1).
pub const CONSENTIMIENTO_TEXTO: &str = "jev.advisor.text.v1";
pub const T2_ACTIVO: &str = "jev.t2";
/// Límite diario por defecto; configurable en `jev.t2.diarias` (RF-06).
pub const DIARIAS_MAX: u32 = 20;
pub const DIARIAS_AJUSTE: &str = "jev.t2.diarias";
pub const DIARIAS_TOPE: u32 = 100;
/// ≤ 2 % de los tokens del encargo (OA-NF-05).
pub const FRACCION_ENCARGO: f64 = 0.02;
pub const CONFIANZA_UMBRAL: f64 = 0.65;
pub const OBJETIVO_MAX: usize = 300;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(not(test), allow(dead_code))] // ModeloPropio/ModeloLocal: sin adaptador conectado aún (ver traspaso H3).
pub enum Clase { Senales, ModeloPropio, ModeloLocal }

/// Pregunta de elección cerrada. `senales` son categóricas; `objetivo` solo
/// viaja si el asesor admite texto y hay consentimiento `jev.advisor.text.v1`.
#[derive(Clone, Debug, Serialize)]
pub struct Consulta {
    pub decision: &'static str,
    pub opciones: Vec<String>,
    pub senales: Value,
    pub objetivo: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Respuesta { pub eleccion: String, pub confianza: f64, pub tokens: u64 }

/// Fallo de una consulta. `tokens` conserva el consumo observado (p. ej. `usage` de una
/// respuesta 200 inválida); 0 si no hubo respuesta o no informó consumo.
#[derive(Clone, Debug, PartialEq)]
pub struct Fallo { pub motivo: String, pub tokens: u64 }

impl From<String> for Fallo { fn from(motivo: String) -> Self { Self { motivo, tokens: 0 } } }
impl From<&str> for Fallo { fn from(motivo: &str) -> Self { motivo.to_string().into() } }

/// Motivo de T0 cuando no se puede leer el consumo T2 (error SQL, desbordamiento o suma ilegible).
pub const CONTABILIDAD_ILEGIBLE: &str = "contabilidad T2 ilegible";

fn confianza_valida(c: f64) -> bool { (0.0..=1.0).contains(&c) }

pub trait Asesor {
    fn id(&self) -> &str;
    fn clase(&self) -> Clase;
    fn consultar(&self, c: &Consulta) -> Result<Respuesta, Fallo>;
}

/// Estado de la decisión que pide asesoramiento (§8.2: a, b y c).
#[derive(Clone, Debug, Default)]
pub struct Necesidad {
    pub confianza_t01: f64,
    pub diferencia_coste: f64,
    pub umbral_coste: f64,
    pub riesgo_alto: bool,
    pub tokens_encargo: u64,
    pub tokens_t2_encargo: u64,
    /// Sesión del encargo: si se da, se suma su consumo T2 registrado (`tokens_t2_sesion`).
    pub sesion: Option<i64>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Resultado {
    /// `T2` si se aplicó la respuesta; `T0` si se mantuvo la decisión local.
    pub tier: &'static str,
    pub asesor: Option<String>,
    pub eleccion: Option<String>,
    pub motivo: String,
    pub tokens: u64,
    pub ms: u64,
}

/// RF-06: límite diario vigente. Un valor ausente, ilegible o fuera de 1..=100 vuelve al valor por defecto.
pub fn diarias_max(conn: &Connection) -> u32 {
    ajuste(conn, DIARIAS_AJUSTE).and_then(|v| v.parse().ok()).filter(|d| (1..=DIARIAS_TOPE).contains(d)).unwrap_or(DIARIAS_MAX)
}

/// RF-06: mayor consumo observado de una consulta de este asesor. Se reserva antes de consultar
/// para que una consulta no rebase el tope del encargo con sus propios tokens.
fn reserva(conn: &Connection, asesor: &str) -> Result<u64, String> {
    let t: Option<i64> = conn.query_row("SELECT max(cost_tokens) FROM jev_decisions WHERE json_extract(evidence_json,'$.asesor') = ?1",
        [asesor], |r| r.get(0)).map_err(|e| e.to_string())?;
    u64::try_from(t.unwrap_or(0)).map_err(|_| format!("consumo negativo ({})", t.unwrap_or(0)))
}

fn ajuste(conn: &Connection, clave: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key=?1", [clave], |r| r.get(0)).ok()
}

fn activo(conn: &Connection, clave: &str) -> bool {
    ajuste(conn, clave).is_some_and(|v| matches!(v.as_str(), "1" | "true" | "on"))
}

/// Consentimiento de H1 para TypeSafe: `jev.routing.v2` guarda la configuración
/// (modo distinto de `local` y modelo elegido). Sin ella, TypeSafe no se consulta.
pub fn consentimiento_senales(conn: &Connection) -> bool {
    super::settings(conn).is_ok_and(|s| s.mode != super::Mode::Local && s.model.is_some())
}

/// TypeSafe como asesor si el usuario lo configuró en H1.
pub fn typesafe(conn: &Connection) -> Option<TypeSafe> {
    let s = super::settings(conn).ok()?;
    (s.mode != super::Mode::Local).then_some(())?;
    s.model.map(|modelo| TypeSafe { modelo })
}

/// Un asesor local solo se ofrece si superó la prueba de contrato (OA-T46).
pub fn contrato_superado(conn: &Connection, id: &str) -> bool { activo(conn, &format!("jev.asesor.contrato:{id}")) }

#[cfg_attr(not(test), allow(dead_code))]
/// Prueba de contrato del asesor local: esquema válido, latencia ≤ 5 s y ≥ 95 % de respuestas válidas.
pub fn probar_contrato(a: &dyn Asesor, casos: &[Consulta]) -> (bool, Value) {
    let (mut validas, mut lento) = (0usize, false);
    for c in casos {
        let t = Instant::now();
        let ok = a.consultar(c).is_ok_and(|r| c.opciones.contains(&r.eleccion) && confianza_valida(r.confianza));
        lento |= t.elapsed().as_millis() > 5_000;
        validas += usize::from(ok);
    }
    let tasa = if casos.is_empty() { 0.0 } else { validas as f64 / casos.len() as f64 };
    (!casos.is_empty() && !lento && tasa >= 0.95, json!({"casos": casos.len(), "validas": validas, "tasa": tasa, "lento": lento}))
}

/// Consultas T2 de las últimas 24 h: las aplicadas (`tier='T2'`) y también las hechas que
/// volvieron a T0 (fallo, confianza baja o fuera de opciones), que llevan `evidence.asesor`.
pub fn usadas_hoy(conn: &Connection, asesor: Option<&str>) -> Result<u32, String> {
    conn.query_row("SELECT count(*) FROM jev_decisions WHERE (tier='T2' OR json_extract(evidence_json,'$.asesor') IS NOT NULL)
        AND created_at > unixepoch()-86400 AND (?1 IS NULL OR json_extract(evidence_json,'$.asesor') = ?1)", params![asesor], |r| r.get(0))
        .map_err(|e| e.to_string())
}

/// Tokens T2 ya consumidos en el encargo (todos los turnos de la sesión), aplicados o no (OA-NF-05).
/// Un error SQL, un desbordamiento, una suma no entera o negativa es un error, nunca 0.
pub fn tokens_t2_sesion(conn: &Connection, session: i64) -> Result<u64, String> {
    let t: i64 = conn.query_row("SELECT coalesce(sum(d.cost_tokens),0) FROM jev_decisions d JOIN task_runs r ON r.id=d.run_id
        WHERE r.session_id=?1 AND json_extract(d.evidence_json,'$.asesor') IS NOT NULL", [session], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    u64::try_from(t).map_err(|_| format!("suma negativa ({t})"))
}

/// Decide si se consulta a T2 y a cuál, y aplica la respuesta dentro de las
/// opciones permitidas. Nunca bloquea: cualquier fallo devuelve T0.
pub fn consultar(conn: &Connection, asesores: &[&dyn Asesor], n: &Necesidad, mut c: Consulta) -> Resultado {
    let t0 = |motivo: String| Resultado { tier: "T0", asesor: None, eleccion: None, motivo, tokens: 0, ms: 0 };
    if !activo(conn, T2_ACTIVO) { return t0("T2 desactivado".into()); }
    if n.confianza_t01 >= CONFIANZA_UMBRAL { return t0("decisión no ambigua".into()); }
    if !(n.riesgo_alto || n.diferencia_coste > n.umbral_coste) { return t0("impacto por debajo del umbral".into()); }
    let ilegible = |e: String| t0(format!("{CONTABILIDAD_ILEGIBLE} ({e}): se aplica T0/T1 sin consulta externa"));
    let tope = (n.tokens_encargo as f64 * FRACCION_ENCARGO) as u64;
    let previos = match n.sesion.map(|s| tokens_t2_sesion(conn, s)).transpose() {
        Ok(t) => n.tokens_t2_encargo.max(t.unwrap_or(0)),
        Err(e) => return ilegible(e),
    };
    if previos >= tope { return t0(format!("presupuesto de Jev agotado en el encargo ({tope} tokens)")); }
    let diarias = diarias_max(conn);
    match usadas_hoy(conn, None) {
        Err(e) => return ilegible(e),
        Ok(u) if u >= diarias => return t0("límite diario de consultas T2 alcanzado".into()),
        Ok(_) => {}
    }
    let texto = activo(conn, CONSENTIMIENTO_TEXTO);
    // El primero disponible en el orden del usuario. Nunca un segundo si este falla.
    let mut elegido = None;
    for a in asesores {
        let permitido = match a.clase() {
            Clase::Senales => consentimiento_senales(conn),
            Clase::ModeloPropio => true,
            Clase::ModeloLocal => contrato_superado(conn, a.id()),
        };
        if !permitido { continue; }
        match usadas_hoy(conn, Some(a.id())) {
            Err(e) => return ilegible(e),
            Ok(u) if u < diarias => { elegido = Some(a); break; }
            Ok(_) => {}
        }
    }
    let Some(a) = elegido else { return t0("ningún asesor disponible con consentimiento y contrato".into()) };
    // Techo estricto: el saldo debe cubrir también el mayor consumo observado de una consulta de este asesor.
    match reserva(conn, a.id()) {
        Err(e) => return ilegible(e),
        Ok(r) if previos.saturating_add(r) > tope =>
            return t0(format!("presupuesto de Jev insuficiente para otra consulta ({previos}+{r} > {tope} tokens)")),
        Ok(_) => {}
    }
    if a.clase() == Clase::Senales || !texto { c.objetivo = None; }
    if let Some(o) = c.objetivo.as_mut() { *o = o.chars().take(OBJETIVO_MAX).collect(); }
    let inicio = Instant::now();
    let r = a.consultar(&c);
    let ms = inicio.elapsed().as_millis() as u64;
    match r {
        Ok(r) if c.opciones.contains(&r.eleccion) && confianza_valida(r.confianza) && r.confianza >= CONFIANZA_UMBRAL =>
            Resultado { tier: "T2", asesor: Some(a.id().into()), eleccion: Some(r.eleccion), motivo: format!("confianza {:.2}", r.confianza), tokens: r.tokens, ms },
        Ok(r) => Resultado { tier: "T0", asesor: Some(a.id().into()), eleccion: None, tokens: r.tokens, ms,
            motivo: if !c.opciones.contains(&r.eleccion) { "respuesta fuera de las opciones".into() }
                else if !confianza_valida(r.confianza) { "confianza fuera de [0,1]".into() }
                else { format!("confianza {:.2} insuficiente", r.confianza) } },
        Err(e) => Resultado { tier: "T0", asesor: Some(a.id().into()), eleccion: None, tokens: e.tokens, ms,
            motivo: format!("asesor falló ({}): se aplica T0/T1 sin otro asesor", e.motivo) },
    }
}

/// TypeSafe como asesor de señales categóricas (sin texto). Reutiliza el cliente
/// HTTP en Rust de H1 y la llave del llavero sin diálogos.
pub struct TypeSafe { pub modelo: String }

impl Asesor for TypeSafe {
    fn id(&self) -> &str { "typesafe" }
    fn clase(&self) -> Clase { Clase::Senales }
    fn consultar(&self, c: &Consulta) -> Result<Respuesta, Fallo> {
        let key = super::credential::read().ok_or("sin llave o llave bloqueada")?;
        let criterios: serde_json::Map<String, Value> = c.opciones.iter().map(|o| (o.clone(), json!(o))).collect();
        let body = json!({"model": self.modelo, "state": c.senales, "questions": {"choice": {"type": "choice",
            "instructions": format!("Choose the option for decision {} using only these categorical signals.", c.decision), "criteria": criterios}}});
        interpretar(&super::typesafe::evaluate(&key, 10, &body).map_err(|f| f.code().to_string())?)
    }
}

/// Respuesta de `/v1/systemone`. El consumo de `usage` se conserva también si la respuesta es
/// inválida (sin elección o confianza fuera de [0,1]); sin `usage`, 0. Sin confianza: 0 (no se aplica).
fn interpretar(a: &Value) -> Result<Respuesta, Fallo> {
    let tokens = a["usage"]["input_tokens"].as_u64().unwrap_or(0).saturating_add(a["usage"]["output_tokens"].as_u64().unwrap_or(0));
    let ans = &a["answers"]["choice"];
    let fallo = |motivo: &str| Fallo { motivo: motivo.into(), tokens };
    let eleccion = ans["choice"].as_str().ok_or_else(|| fallo("sin elección"))?;
    let confianza = ans["confidence"].as_f64().unwrap_or(0.0);
    if !confianza_valida(confianza) { return Err(fallo("confianza fuera de [0,1]")); }
    Ok(Respuesta { eleccion: eleccion.into(), confianza, tokens })
}

/// Modelo propio o local a través de una función de salida estructurada
/// (`run_structured` del proveedor conectado o adaptador local). Punto de
/// extensión: el runtime lo construye cuando exista el adaptador.
#[cfg_attr(not(test), allow(dead_code))]
pub struct Estructurado<F: Fn(&str, &Value) -> Result<(Value, u64), String>> { pub id: String, pub clase: Clase, pub llamar: F }

impl<F: Fn(&str, &Value) -> Result<(Value, u64), String>> Asesor for Estructurado<F> {
    fn id(&self) -> &str { &self.id }
    fn clase(&self) -> Clase { self.clase }
    fn consultar(&self, c: &Consulta) -> Result<Respuesta, Fallo> {
        let schema = json!({"type": "object", "additionalProperties": false, "required": ["eleccion", "confianza"],
            "properties": {"eleccion": {"type": "string", "enum": c.opciones}, "confianza": {"type": "number", "minimum": 0, "maximum": 1}}});
        let prompt = json!({"decision": c.decision, "opciones": c.opciones, "senales": c.senales, "objetivo": c.objetivo}).to_string();
        let (v, tokens) = (self.llamar)(&prompt, &schema)?;
        let fallo = |motivo: &str| Fallo { motivo: motivo.into(), tokens };
        let eleccion = v["eleccion"].as_str().ok_or_else(|| fallo("sin elección"))?;
        let confianza = v["confianza"].as_f64().ok_or_else(|| fallo("sin confianza"))?;
        if !confianza_valida(confianza) { return Err(fallo("confianza fuera de [0,1]")); }
        Ok(Respuesta { eleccion: eleccion.into(), confianza, tokens })
    }
}

#[cfg(test)]
#[path = "asesor_tests.rs"]
mod tests;
