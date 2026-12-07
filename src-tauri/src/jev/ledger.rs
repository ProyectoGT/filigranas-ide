//! Ledger operativo de Jev (OA §11): resultados medidos por encargo y
//! estimador T1. Solo rasgos categóricos y números; nunca texto del proyecto ni
//! autoevaluaciones del agente. Local, por perfil, nunca sale del equipo.
//!
//! Las tablas pertenecen al esquema v7. `migrate_v7` es idempotente y la
//! invoca `db.rs` (agente 1); hasta entonces, escribir sin tabla es un no-op
//! que nunca rompe a quien llama.
use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const RETENCION_DIAS: i64 = 180;
pub const SENALES_DIAS: i64 = 30;
/// T1 solo sustituye a T0 con muestra suficiente y mejora clara (§11.3).
pub const N_MIN: f64 = 8.0;
pub const MEJORA_MIN: f64 = 0.15;
const SEMIVIDA_DIAS: f64 = 60.0;
const Z: f64 = 1.645;

pub fn migrate_v7(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS jev_outcomes (
             outcome_id        TEXT PRIMARY KEY,
             schema_version    INTEGER NOT NULL DEFAULT 1,
             project           TEXT NOT NULL,
             run_id            INTEGER,
             encargo_id        TEXT,
             receta            TEXT NOT NULL DEFAULT 'directa',
             fase              TEXT NOT NULL DEFAULT '',
             rol               TEXT NOT NULL,
             especializacion   TEXT NOT NULL DEFAULT '',
             proveedor         TEXT NOT NULL,
             familia           TEXT NOT NULL DEFAULT '',
             esfuerzo          TEXT NOT NULL DEFAULT '',
             skills_hash       TEXT NOT NULL DEFAULT '',
             riesgo            TEXT NOT NULL DEFAULT 'normal' CHECK (riesgo IN ('low','normal','high','critical')),
             complejidad       TEXT NOT NULL DEFAULT '',
             alcance           INTEGER NOT NULL DEFAULT 0,
             lenguaje          TEXT NOT NULL DEFAULT '',
             tier              TEXT NOT NULL DEFAULT 'T0' CHECK (tier IN ('T0','T1','T2','H1')),
             aceptado_primera  INTEGER NOT NULL CHECK (aceptado_primera IN (0,1)),
             aceptado_final    INTEGER NOT NULL CHECK (aceptado_final IN (0,1)),
             fuente_aceptacion TEXT NOT NULL DEFAULT 'turno' CHECK (fuente_aceptacion IN ('turno','gate','usuario')),
             reintentos        INTEGER NOT NULL DEFAULT 0,
             relevos           INTEGER NOT NULL DEFAULT 0,
             intervenciones    INTEGER NOT NULL DEFAULT 0,
             tokens_entrada    INTEGER,
             tokens_cacheados  INTEGER,
             tokens_salida     INTEGER,
             tokens_jev        INTEGER NOT NULL DEFAULT 0,
             duracion_ms       INTEGER,
             tests_delta       INTEGER,
             fuera_alcance     INTEGER NOT NULL DEFAULT 0,
             hallazgos_json    TEXT NOT NULL DEFAULT '{}',
             defecto_posterior INTEGER CHECK (defecto_posterior IS NULL OR defecto_posterior IN (0,1)),
             skills_ofrecidas  INTEGER NOT NULL DEFAULT 0,
             skills_consultadas INTEGER NOT NULL DEFAULT 0,
             version_cli       TEXT NOT NULL DEFAULT '',
             created_at        INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE UNIQUE INDEX IF NOT EXISTS idx_jev_outcomes_run ON jev_outcomes(run_id) WHERE run_id IS NOT NULL;
         CREATE INDEX IF NOT EXISTS idx_jev_outcomes_celda ON jev_outcomes(project, receta, rol, esfuerzo);
         CREATE TABLE IF NOT EXISTS jev_signals (
             signal_id   INTEGER PRIMARY KEY,
             project     TEXT NOT NULL,
             run_id      INTEGER,
             encargo_id  TEXT,
             kind        TEXT NOT NULL CHECK (kind IN ('progreso','error','diff','herramienta','consumo','estancamiento',
                                                     'espera_humana','redundancia','escalado')),
             firma       TEXT NOT NULL DEFAULT '',
             valor       REAL NOT NULL DEFAULT 0,
             created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_jev_signals_run ON jev_signals(run_id, signal_id);
         CREATE INDEX IF NOT EXISTS idx_jev_signals_project_time ON jev_signals(project, created_at);",
    )
}

fn tabla(conn: &Connection, t: &str) -> bool {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)", [t], |r| r.get(0)).unwrap_or(false)
}

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Outcome {
    pub project: String,
    pub run_id: Option<i64>,
    pub encargo_id: Option<String>,
    pub receta: String,
    pub fase: String,
    pub rol: String,
    pub especializacion: String,
    pub proveedor: String,
    pub familia: String,
    pub esfuerzo: String,
    pub skills_hash: String,
    pub riesgo: String,
    pub complejidad: String,
    pub alcance: i64,
    pub lenguaje: String,
    pub tier: String,
    pub aceptado_primera: bool,
    pub aceptado_final: bool,
    pub fuente_aceptacion: String,
    pub reintentos: i64,
    pub relevos: i64,
    pub intervenciones: i64,
    pub tokens_entrada: Option<i64>,
    pub tokens_cacheados: Option<i64>,
    pub tokens_salida: Option<i64>,
    pub tokens_jev: i64,
    pub duracion_ms: Option<i64>,
    pub tests_delta: Option<i64>,
    pub fuera_alcance: i64,
    pub hallazgos: BTreeMap<String, i64>,
    pub defecto_posterior: Option<bool>,
    pub skills_ofrecidas: i64,
    pub skills_consultadas: i64,
    pub version_cli: String,
}

/// Registra un resultado. Idempotente por `run_id`. Nunca falla hacia fuera.
pub fn registrar(conn: &Connection, o: &Outcome) -> bool {
    if !tabla(conn, "jev_outcomes") { return false; }
    let def = |s: &str, d: &str| if s.is_empty() { d.to_string() } else { s.to_string() };
    conn.execute(
        "INSERT OR IGNORE INTO jev_outcomes (outcome_id, project, run_id, encargo_id, receta, fase, rol, especializacion, proveedor,
           familia, esfuerzo, skills_hash, riesgo, complejidad, alcance, lenguaje, tier, aceptado_primera, aceptado_final,
           fuente_aceptacion, reintentos, relevos, intervenciones, tokens_entrada, tokens_cacheados, tokens_salida, tokens_jev,
           duracion_ms, tests_delta, fuera_alcance, hallazgos_json, defecto_posterior, skills_ofrecidas, skills_consultadas, version_cli)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30,?31,?32,?33,?34,?35)",
        rusqlite::params_from_iter([
            &format!("out-{}", uuid::Uuid::new_v4()) as &dyn rusqlite::ToSql, &o.project, &o.run_id, &o.encargo_id,
            &def(&o.receta, "directa"), &o.fase, &o.rol, &o.especializacion, &o.proveedor, &o.familia, &o.esfuerzo, &o.skills_hash,
            &def(&o.riesgo, "normal"), &o.complejidad, &o.alcance, &o.lenguaje, &def(&o.tier, "T0"), &o.aceptado_primera,
            &o.aceptado_final, &def(&o.fuente_aceptacion, "turno"), &o.reintentos, &o.relevos, &o.intervenciones, &o.tokens_entrada,
            &o.tokens_cacheados, &o.tokens_salida, &o.tokens_jev, &o.duracion_ms, &o.tests_delta, &o.fuera_alcance,
            &serde_json::to_string(&o.hallazgos).unwrap_or_else(|_| "{}".into()), &o.defecto_posterior, &o.skills_ofrecidas,
            &o.skills_consultadas, &o.version_cli,
        ]),
    ).map(|n| n == 1).unwrap_or(false)
}

/// Construye el resultado de un turno cerrado a partir de `task_runs` y de las
/// decisiones de Jev de ese turno. Sin decisiones, el turno es de la línea base
/// (tier `H1`). La aceptación es técnica (turno completado) hasta que el
/// runtime informe del gate o del usuario: se etiqueta en `fuente_aceptacion`.
pub fn desde_run(conn: &Connection, run: i64) -> Option<Outcome> {
    let row = conn.query_row(
        "SELECT project, provider, coalesce(model,''), coalesce(queue_effort,''), outcome, coalesce(attempt,1), input_tokens,
                cached_input_tokens, output_tokens, started_ms, ended_ms, task_id
         FROM task_runs WHERE id=?1 AND ended_ms IS NOT NULL AND outcome IN ('completed','failed','cancelled','interrupted')",
        [run], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?,
            r.get::<_, String>(4)?, r.get::<_, i64>(5)?, r.get::<_, Option<i64>>(6)?, r.get::<_, Option<i64>>(7)?,
            r.get::<_, Option<i64>>(8)?, r.get::<_, i64>(9)?, r.get::<_, Option<i64>>(10)?, r.get::<_, Option<i64>>(11)?)),
    ).optional().ok()??;
    let (project, proveedor, modelo, esfuerzo_cola, outcome, attempt, tin, tcache, tout, ini, fin, _task) = row;
    let mut o = Outcome { project, run_id: Some(run), proveedor, familia: familia(&modelo), esfuerzo: esfuerzo_cola,
        rol: "builder".into(), tier: "H1".into(), aceptado_final: outcome == "completed",
        aceptado_primera: outcome == "completed" && attempt == 1, reintentos: attempt - 1, tokens_entrada: tin,
        tokens_cacheados: tcache, tokens_salida: tout, duracion_ms: fin.map(|f| f - ini), ..Default::default() };
    if tabla(conn, "jev_decisions") {
        let mut stmt = conn.prepare("SELECT decision_kind, tier, choice_json, cost_tokens FROM jev_decisions WHERE run_id=?1 AND mode IN ('observar','actuar') ORDER BY created_at").ok()?;
        let filas: Vec<(String, String, String, i64)> = stmt.query_map([run], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .ok()?.filter_map(Result::ok).collect();
        for (kind, tier, choice, coste) in filas {
            let c: Value = serde_json::from_str(&choice).unwrap_or(Value::Null);
            o.tokens_jev += coste;
            let s = |k: &str| c.get(k).and_then(Value::as_str).map(str::to_owned);
            match kind.as_str() {
                "D-REC" => if let Some(r) = s("receta") { o.receta = r },
                "D-ROL" => {
                    if let Some(r) = s("rol") { o.rol = r }
                    if let Some(f) = s("fase") { o.fase = f }
                    if let Some(e) = c.get("especializacion").and_then(Value::as_array) {
                        o.especializacion = e.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("+") } }
                "D-PERF" => { if let Some(e) = s("esfuerzo") { o.esfuerzo = e } o.tier = tier }
                "D-VIA" => if let Some(r) = c.get("riesgo").and_then(Value::as_str) { o.riesgo = r.into() },
                "D-SKILL" => {
                    let mut skills: Vec<&str> = c.get("skills").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
                    skills.sort_unstable();
                    o.skills_ofrecidas = skills.len() as i64;
                    o.skills_hash = hash_skills(&skills);
                }
                _ => {}
            }
        }
    }
    Some(o)
}

fn hash_skills(skills: &[&str]) -> String {
    use sha2::{Digest, Sha256};
    if skills.is_empty() { return String::new(); }
    let h = Sha256::digest(skills.join("\n").as_bytes());
    h.iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// Familia del modelo sin versión: `gpt-5.5-codex` → `gpt`, `claude-opus-5-5` → `claude-opus`.
pub fn familia(modelo: &str) -> String {
    let m = modelo.to_ascii_lowercase();
    let partes: Vec<&str> = m.split(['-', '.', '/']).filter(|p| !p.is_empty() && !p.chars().next().unwrap().is_ascii_digit()).take(2).collect();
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
    /// Coste por trabajo aceptado esperado y pesimista (límite superior).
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

/// Estimador T1 por celda receta × rol × esfuerzo (y familia si se indica), con
/// decaimiento temporal y contracción hacia la familia receta × rol.
#[allow(clippy::too_many_arguments)]
pub fn estimar(conn: &Connection, project: &str, receta: &str, rol: &str, familia: Option<&str>, t0: &str, permitidos: &[&str], ahora: i64) -> Recomendacion {
    let vacia = |motivo: &str| Recomendacion { esfuerzo: None, base: t0.into(), celdas: vec![], motivo: motivo.into() };
    if !tabla(conn, "jev_outcomes") { return vacia("datos insuficientes: ledger sin migrar"); }
    let Ok(mut stmt) = conn.prepare(
        "SELECT esfuerzo, aceptado_primera, coalesce(tokens_entrada,0)+coalesce(tokens_salida,0)+tokens_jev, created_at,
                coalesce(defecto_posterior,0), intervenciones
         FROM jev_outcomes WHERE project=?1 AND receta=?2 AND rol=?3 AND (?4 IS NULL OR familia=?4)
           AND (tokens_entrada IS NOT NULL OR tokens_salida IS NOT NULL)") else { return vacia("datos insuficientes") };
    let filas: Vec<(String, bool, f64, i64, bool, i64)> = stmt.query_map(params![project, receta, rol, familia],
        |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? as f64, r.get(3)?, r.get(4)?, r.get(5)?)))
        .map(|it| it.filter_map(Result::ok).collect()).unwrap_or_default();
    let peso = |t: i64| 0.5f64.powf(((ahora - t).max(0) as f64 / 86_400.0) / SEMIVIDA_DIAS);
    // Prior de familia (receta × rol): tasa y log-tokens agregados.
    let (mut wf, mut af, mut lf) = (0.0, 0.0, 0.0);
    for (_, ok, tok, t, _, _) in &filas { let w = peso(*t); wf += w; af += w * f64::from(u8::from(*ok)); lf += w * tok.max(1.0).ln(); }
    if wf == 0.0 { return vacia("datos insuficientes: sin resultados medidos"); }
    let (p0, mu0) = (af / wf, lf / wf);
    const K: f64 = 4.0; // fuerza de la contracción (pseudo-observaciones)
    let celdas: Vec<Celda> = permitidos.iter().chain(std::iter::once(&t0)).collect::<std::collections::BTreeSet<_>>().into_iter().map(|esf| {
        let (mut n, mut a, mut s1, mut s2) = (0.0, 0.0, 0.0, 0.0);
        for (e, ok, tok, t, defecto, interv) in &filas {
            if e != *esf { continue; }
            let w = peso(*t);
            // Penalización (§11.3): un defecto posterior o una intervención humana no cuentan como aceptado limpio.
            let limpio = *ok && !*defecto && *interv == 0;
            n += w; a += w * f64::from(u8::from(limpio));
            let l = tok.max(1.0).ln(); s1 += w * l; s2 += w * l * l;
        }
        let p = (a + K * p0) / (n + K);
        let p_inf = (p - Z * (p * (1.0 - p) / (n + K)).sqrt()).max(0.01);
        let p_sup = (p + Z * (p * (1.0 - p) / (n + K)).sqrt()).min(1.0);
        let mu = (s1 + K * mu0) / (n + K);
        let var = if n > 1.0 { ((s2 - s1 * s1 / n) / (n - 1.0)).max(0.0) } else { 1.0 };
        let se = (var / (n + K)).sqrt();
        let (med, sup, inf) = (mu.exp(), (mu + Z * se).exp(), (mu - Z * se).exp());
        Celda { esfuerzo: esf.to_string(), n, p_aceptado: p, p_inferior: p_inf, tokens_mediana: med, tokens_superior: sup,
            coste: med / p, coste_superior: sup / p_inf, coste_inferior: inf / p_sup }
    }).collect();
    let base = celdas.iter().find(|c| c.esfuerzo == t0);
    let mejor = celdas.iter().filter(|c| c.esfuerzo != t0 && permitidos.contains(&c.esfuerzo.as_str()) && c.n >= N_MIN)
        .min_by(|a, b| a.coste_superior.total_cmp(&b.coste_superior));
    let (esfuerzo, motivo) = match (base, mejor) {
        (Some(b), Some(m)) if b.n >= N_MIN => {
            let mejora = (b.coste - m.coste) / b.coste;
            // El intervalo de la diferencia no cruza 0: el pesimista del candidato bate al optimista de la base.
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
    Ok(match o {
        Olvido::Celda { project, receta, rol } => conn.execute("DELETE FROM jev_outcomes WHERE project=?1 AND receta=?2 AND rol=?3", params![project, receta, rol])?,
        Olvido::Proyecto { project } => conn.execute("DELETE FROM jev_outcomes WHERE project=?1", [project])?
            + conn.execute("DELETE FROM jev_signals WHERE project=?1", [project])?,
        Olvido::Todo => conn.execute("DELETE FROM jev_outcomes", [])? + conn.execute("DELETE FROM jev_signals", [])?,
    })
}

/// Retención: resultados 180 días (configurable), señales 30 días.
pub fn purgar(conn: &Connection, ahora: i64, retencion_dias: i64) -> rusqlite::Result<usize> {
    if !tabla(conn, "jev_outcomes") { return Ok(0); }
    Ok(conn.execute("DELETE FROM jev_outcomes WHERE created_at < ?1", [ahora - retencion_dias * 86_400])?
        + conn.execute("DELETE FROM jev_signals WHERE created_at < ?1", [ahora - SENALES_DIAS * 86_400])?)
}

/// Exportación JSON de lo aprendido (§11.4). Sin texto libre: solo columnas categóricas y números.
pub fn exportar(conn: &Connection, project: Option<&str>) -> rusqlite::Result<Value> {
    if !tabla(conn, "jev_outcomes") { return Ok(json!({"schema": "jev.ledger.v1", "outcomes": []})); }
    let mut stmt = conn.prepare("SELECT receta, rol, especializacion, proveedor, familia, esfuerzo, riesgo, tier, aceptado_primera,
        aceptado_final, fuente_aceptacion, reintentos, relevos, tokens_entrada, tokens_cacheados, tokens_salida, tokens_jev,
        duracion_ms, created_at, project FROM jev_outcomes WHERE ?1 IS NULL OR project=?1 ORDER BY created_at")?;
    let filas = stmt.query_map([project], |r| Ok(json!({
        "receta": r.get::<_, String>(0)?, "rol": r.get::<_, String>(1)?, "especializacion": r.get::<_, String>(2)?,
        "proveedor": r.get::<_, String>(3)?, "familia": r.get::<_, String>(4)?, "esfuerzo": r.get::<_, String>(5)?,
        "riesgo": r.get::<_, String>(6)?, "tier": r.get::<_, String>(7)?, "aceptado_primera": r.get::<_, bool>(8)?,
        "aceptado_final": r.get::<_, bool>(9)?, "fuente_aceptacion": r.get::<_, String>(10)?, "reintentos": r.get::<_, i64>(11)?,
        "relevos": r.get::<_, i64>(12)?, "tokens": {"entrada": r.get::<_, Option<i64>>(13)?, "cacheados": r.get::<_, Option<i64>>(14)?,
        "salida": r.get::<_, Option<i64>>(15)?, "jev": r.get::<_, i64>(16)?}, "duracion_ms": r.get::<_, Option<i64>>(17)?,
        "created_at": r.get::<_, i64>(18)?, "project": r.get::<_, String>(19)?,
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"schema": "jev.ledger.v1", "outcomes": filas}))
}

/// Señal de supervisión (categórica; la firma es un hash, nunca el texto).
pub fn senal(conn: &Connection, project: &str, run: Option<i64>, kind: &str, firma: &str, valor: f64) -> bool {
    tabla(conn, "jev_signals") && conn.execute("INSERT INTO jev_signals (project, run_id, kind, firma, valor) VALUES (?1,?2,?3,?4,?5)",
        params![project, run, kind, firma, valor]).is_ok()
}

#[cfg(test)]
#[path = "ledger_tests.rs"]
mod tests;
