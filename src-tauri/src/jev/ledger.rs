//! Ledger operativo de Jev (OA §11): resultados medidos por turno y
//! estimador T1. Solo rasgos categóricos y números; nunca texto del proyecto ni
//! autoevaluaciones del agente. Local, por perfil, nunca sale del equipo.
//!
//! Escribe en `jev_outcomes` tal como la define el agente 1 en `db.rs` (v7,
//! `COORDINACION_H3_AGENTE1_AGENTE2.md`). Los rasgos que esa tabla no guarda
//! (proyecto, esfuerzo, tier) se recuperan al leer por `run_id` y
//! `decision_id`, sin duplicarlos. Sin tabla, escribir es un no-op.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const RETENCION_DIAS: i64 = 180;
/// T1 solo sustituye a T0 con muestra suficiente y mejora clara (§11.3).
pub const N_MIN: f64 = 8.0;
pub const MEJORA_MIN: f64 = 0.15;
const SEMIVIDA_DIAS: f64 = 60.0;
const Z: f64 = 1.645;
/// Valores de `jev_outcomes.outcome` que escribe Jev.
pub const RESULTADOS: [&str; 5] = ["aceptado_primera", "aceptado", "fallido", "cancelado", "interrumpido"];

fn tabla(conn: &Connection, t: &str) -> bool {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)", [t], |r| r.get(0)).unwrap_or(false)
}

/// Fila de `jev_outcomes` (contrato v7 del agente 1).
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Outcome {
    pub run_id: i64,
    pub encargo_id: Option<i64>,
    /// Decisión `D-PERF` aplicada en el turno: enlaza esfuerzo y tier.
    pub decision_id: Option<String>,
    pub provider: String,
    pub model: String,
    pub role_v2: String,
    pub recipe: String,
    pub outcome: String,
    pub tokens_in: i64,
    pub tokens_cached: i64,
    pub tokens_out: i64,
    pub duration_ms: i64,
}

/// Registra un resultado. Idempotente por `run_id`. Nunca falla hacia fuera.
pub fn registrar(conn: &Connection, o: &Outcome) -> bool {
    if !tabla(conn, "jev_outcomes") || !RESULTADOS.contains(&o.outcome.as_str()) { return false; }
    let recipe = if o.recipe.is_empty() { "directa" } else { o.recipe.as_str() };
    conn.execute(
        "INSERT INTO jev_outcomes (encargo_id, run_id, decision_id, provider, model, role_v2, recipe, outcome,
           tokens_in, tokens_cached, tokens_out, duration_ms)
         SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12 WHERE NOT EXISTS (SELECT 1 FROM jev_outcomes WHERE run_id=?2)",
        params![o.encargo_id, o.run_id, o.decision_id, o.provider, o.model, o.role_v2, recipe, o.outcome,
            o.tokens_in, o.tokens_cached, o.tokens_out, o.duration_ms],
    ).map(|n| n == 1).unwrap_or(false)
}

/// Resultado de un turno cerrado a partir de `task_runs` y de las decisiones
/// aplicadas (nunca las de sombra). La aceptación es técnica (turno completado,
/// al primer intento o no) hasta que el runtime informe del gate o del usuario.
pub fn desde_run(conn: &Connection, run: i64) -> Option<Outcome> {
    let (provider, model, outcome, attempt, tin, tcache, tout, ini, fin) = conn.query_row(
        "SELECT provider, coalesce(model,''), outcome, coalesce(attempt,1), coalesce(input_tokens,0), coalesce(cached_input_tokens,0),
                coalesce(output_tokens,0), started_ms, ended_ms
         FROM task_runs WHERE id=?1 AND ended_ms IS NOT NULL AND outcome IN ('completed','failed','cancelled','interrupted')",
        [run], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?,
            r.get::<_, i64>(4)?, r.get::<_, i64>(5)?, r.get::<_, i64>(6)?, r.get::<_, i64>(7)?, r.get::<_, i64>(8)?)),
    ).optional().ok()??;
    let outcome = match outcome.as_str() {
        "completed" if attempt == 1 => "aceptado_primera",
        "completed" => "aceptado",
        "failed" => "fallido",
        "cancelled" => "cancelado",
        _ => "interrumpido",
    };
    let mut o = Outcome { run_id: run, provider, model, role_v2: "builder".into(), recipe: "directa".into(), outcome: outcome.into(),
        tokens_in: tin, tokens_cached: tcache, tokens_out: tout, duration_ms: (fin - ini).max(0), ..Default::default() };
    if tabla(conn, "jev_decisions") {
        let mut stmt = conn.prepare("SELECT decision_id, decision_kind, choice_json FROM jev_decisions
            WHERE run_id=?1 AND mode IN ('observar','actuar') AND decision_kind IN ('D-REC','D-ROL','D-PERF') ORDER BY created_at, rowid").ok()?;
        let filas: Vec<(String, String, String)> = stmt.query_map([run], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).ok()?.filter_map(Result::ok).collect();
        for (id, kind, choice) in filas {
            let c: Value = serde_json::from_str(&choice).unwrap_or(Value::Null);
            let s = |k: &str| c.get(k).and_then(Value::as_str).map(str::to_owned);
            match kind.as_str() {
                "D-REC" => if let Some(r) = s("receta") { o.recipe = r },
                "D-ROL" => if let Some(r) = s("rol") { o.role_v2 = r },
                // La última D-PERF aplicada es la que decide el esfuerzo del turno.
                _ => o.decision_id = Some(id),
            }
        }
    }
    Some(o)
}

/// Familia del modelo sin versión: `claude-opus-5-5` → `claude-opus`.
pub fn familia(modelo: &str) -> String {
    let m = modelo.to_ascii_lowercase();
    let partes: Vec<&str> = m.split(['-', '.', '/']).filter(|p| p.chars().next().is_some_and(|c| !c.is_ascii_digit())).take(2).collect();
    partes.join("-")
}

#[derive(Clone, Debug, Serialize)]
pub struct Celda {
    pub esfuerzo: String,
    pub n: f64,
    pub p_aceptado: f64,
    pub p_inferior: f64,
    pub tokens_mediana: f64,
    pub tokens_superior: f64,
    /// Coste por trabajo aceptado esperado y sus límites.
    pub coste: f64,
    pub coste_superior: f64,
    pub coste_inferior: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Recomendacion {
    /// `Some` solo si T1 puede sustituir a T0 (§11.3).
    pub esfuerzo: Option<String>,
    pub base: String,
    pub celdas: Vec<Celda>,
    pub motivo: String,
}

type Fila = (String, bool, f64, i64);

/// Filas medidas de una celda receta × rol del proyecto: (esfuerzo, aceptado a la primera, tokens, fecha).
/// El esfuerzo sale de la D-PERF enlazada o, sin ella, del esfuerzo de la cola del turno.
fn filas(conn: &Connection, project: &str, receta: &str, rol: &str, familia_modelo: Option<&str>) -> Vec<Fila> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT coalesce(json_extract(d.choice_json,'$.esfuerzo'), r.queue_effort, ''), o.outcome='aceptado_primera',
                o.tokens_in + o.tokens_out, o.created_at, o.model
         FROM jev_outcomes o JOIN task_runs r ON r.id=o.run_id LEFT JOIN jev_decisions d ON d.decision_id=o.decision_id
         WHERE r.project=?1 AND o.recipe=?2 AND o.role_v2=?3 AND (o.tokens_in + o.tokens_out) > 0") else { return vec![] };
    stmt.query_map(params![project, receta, rol], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?, r.get::<_, i64>(2)? as f64,
        r.get::<_, i64>(3)?, r.get::<_, String>(4)?)))
        .map(|it| it.filter_map(Result::ok).filter(|f| familia_modelo.is_none_or(|fm| familia(&f.4) == fm)).map(|f| (f.0, f.1, f.2, f.3)).collect())
        .unwrap_or_default()
}

/// Estimador T1 por celda receta × rol × esfuerzo (y familia si se indica), con
/// decaimiento temporal y contracción hacia la celda receta × rol.
#[allow(clippy::too_many_arguments)]
pub fn estimar(conn: &Connection, project: &str, receta: &str, rol: &str, familia_modelo: Option<&str>, t0: &str, permitidos: &[&str], ahora: i64) -> Recomendacion {
    let vacia = |motivo: &str| Recomendacion { esfuerzo: None, base: t0.into(), celdas: vec![], motivo: motivo.into() };
    if !tabla(conn, "jev_outcomes") { return vacia("datos insuficientes: ledger sin migrar"); }
    let filas = filas(conn, project, receta, rol, familia_modelo);
    let peso = |t: i64| 0.5f64.powf(((ahora - t).max(0) as f64 / 86_400.0) / SEMIVIDA_DIAS);
    let (mut wf, mut af, mut lf) = (0.0, 0.0, 0.0);
    for (_, ok, tok, t) in &filas { let w = peso(*t); wf += w; af += w * f64::from(u8::from(*ok)); lf += w * tok.max(1.0).ln(); }
    if wf == 0.0 { return vacia("datos insuficientes"); }
    let (p0, mu0) = (af / wf, lf / wf);
    const K: f64 = 4.0; // fuerza de la contracción (pseudo-observaciones)
    let mut esfuerzos: Vec<&str> = permitidos.to_vec();
    if !esfuerzos.contains(&t0) { esfuerzos.push(t0); }
    let celdas: Vec<Celda> = esfuerzos.into_iter().map(|esf| {
        let (mut n, mut a, mut s1, mut s2) = (0.0, 0.0, 0.0, 0.0);
        for (e, ok, tok, t) in &filas {
            if e != esf { continue; }
            let w = peso(*t);
            n += w; a += w * f64::from(u8::from(*ok));
            let l = tok.max(1.0).ln(); s1 += w * l; s2 += w * l * l;
        }
        let p = (a + K * p0) / (n + K);
        let margen = Z * (p * (1.0 - p) / (n + K)).sqrt();
        let (p_inf, p_sup) = ((p - margen).max(0.01), (p + margen).min(1.0));
        let mu = (s1 + K * mu0) / (n + K);
        let var = if n > 1.0 { ((s2 - s1 * s1 / n) / (n - 1.0)).max(0.0) } else { 1.0 };
        let se = (var / (n + K)).sqrt();
        let (med, sup, inf) = (mu.exp(), (mu + Z * se).exp(), (mu - Z * se).exp());
        Celda { esfuerzo: esf.to_string(), n, p_aceptado: p, p_inferior: p_inf, tokens_mediana: med, tokens_superior: sup,
            coste: med / p, coste_superior: sup / p_inf, coste_inferior: inf / p_sup }
    }).collect();
    let base = celdas.iter().find(|c| c.esfuerzo == t0);
    let mejor = celdas.iter().filter(|c| c.esfuerzo != t0 && c.n >= N_MIN)
        .min_by(|a, b| a.coste_superior.total_cmp(&b.coste_superior));
    let (esfuerzo, motivo) = match (base, mejor) {
        (Some(b), Some(m)) if b.n >= N_MIN => {
            let mejora = (b.coste - m.coste) / b.coste;
            // El pesimista del candidato bate al optimista de la base: el intervalo de la diferencia no cruza 0.
            if mejora >= MEJORA_MIN && m.coste_superior < b.coste_inferior {
                (Some(m.esfuerzo.clone()), format!("{:.0} encargos similares · {:.0} % aceptados a la primera · mediana {:.0}k tokens · mejora {:.0} %",
                    m.n, m.p_aceptado * 100.0, m.tokens_mediana / 1000.0, mejora * 100.0))
            } else { (None, format!("se mantiene T0: mejora {:.0} % sin intervalo concluyente", mejora * 100.0)) }
        }
        _ => (None, "datos insuficientes".into()),
    };
    Recomendacion { esfuerzo, base: t0.into(), celdas, motivo }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "alcance", rename_all = "snake_case")]
pub enum Olvido { Celda { project: String, receta: String, rol: String }, Proyecto { project: String }, Todo }

pub fn olvidar(conn: &Connection, o: &Olvido) -> rusqlite::Result<usize> {
    if !tabla(conn, "jev_outcomes") { return Ok(0); }
    const DEL: &str = "DELETE FROM jev_outcomes WHERE run_id IN (SELECT id FROM task_runs WHERE project=?1)";
    Ok(match o {
        Olvido::Celda { project, receta, rol } => conn.execute(&format!("{DEL} AND recipe=?2 AND role_v2=?3"), params![project, receta, rol])?,
        Olvido::Proyecto { project } => conn.execute(DEL, [project])?,
        Olvido::Todo => conn.execute("DELETE FROM jev_outcomes", [])?,
    })
}

/// Retención de los resultados (180 días por defecto).
pub fn purgar(conn: &Connection, ahora: i64, retencion_dias: i64) -> rusqlite::Result<usize> {
    if !tabla(conn, "jev_outcomes") { return Ok(0); }
    conn.execute("DELETE FROM jev_outcomes WHERE created_at < ?1", [ahora - retencion_dias * 86_400])
}

/// Exportación JSON de lo aprendido (§11.4). Sin texto libre: solo columnas categóricas y números.
pub fn exportar(conn: &Connection, project: Option<&str>) -> rusqlite::Result<Value> {
    if !tabla(conn, "jev_outcomes") { return Ok(json!({"schema": "jev.ledger.v1", "outcomes": []})); }
    let mut stmt = conn.prepare("SELECT o.recipe, o.role_v2, o.provider, o.model, o.outcome, o.tokens_in, o.tokens_cached, o.tokens_out,
        o.duration_ms, o.created_at, r.project, coalesce(json_extract(d.choice_json,'$.esfuerzo'), r.queue_effort), d.tier
        FROM jev_outcomes o JOIN task_runs r ON r.id=o.run_id LEFT JOIN jev_decisions d ON d.decision_id=o.decision_id
        WHERE ?1 IS NULL OR r.project=?1 ORDER BY o.created_at, o.id")?;
    let filas = stmt.query_map([project], |r| Ok(json!({
        "receta": r.get::<_, String>(0)?, "rol": r.get::<_, String>(1)?, "proveedor": r.get::<_, String>(2)?,
        "familia": familia(&r.get::<_, String>(3)?), "resultado": r.get::<_, String>(4)?,
        "tokens": {"entrada": r.get::<_, i64>(5)?, "cacheados": r.get::<_, i64>(6)?, "salida": r.get::<_, i64>(7)?},
        "duracion_ms": r.get::<_, i64>(8)?, "created_at": r.get::<_, i64>(9)?, "project": r.get::<_, String>(10)?,
        "esfuerzo": r.get::<_, Option<String>>(11)?, "tier": r.get::<_, Option<String>>(12)?,
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"schema": "jev.ledger.v1", "outcomes": filas}))
}

/// Señal de supervisión (categórica; la firma es un hash, nunca el texto). La
/// tabla `jev_signals` no está en el contrato v7: hasta que el agente 1 la
/// añada, la señal queda solo en la evidencia de la decisión `D-SUP`.
pub fn senal(conn: &Connection, project: &str, run: Option<i64>, kind: &str, firma: &str, valor: f64) -> bool {
    tabla(conn, "jev_signals") && conn.execute("INSERT INTO jev_signals (project, run_id, kind, firma, valor) VALUES (?1,?2,?3,?4,?5)",
        params![project, run, kind, firma, valor]).is_ok()
}

#[cfg(test)]
#[path = "ledger_tests.rs"]
mod tests;
