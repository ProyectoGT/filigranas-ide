//! Enganche de la orquestación de Jev en cada turno (OA-H3, flag `orquestacion.v2`).
//!
//! - `off` (por defecto): no hace nada. Jev no se activa globalmente.
//! - `sombra`: calcula el plan, la supervisión y el resultado del turno anterior
//!   y los registra en el diario como `sombra`, sin cambiar el turno.
//! - `on`: además registra las decisiones como `actuar`/`proponer` y añade al
//!   turno los segmentos de Jev (nota de rumbo, reglas aprobadas de Brain).
//!
//! El flag solo decide quién propone: las garantías (admisión, permisos,
//! alcance, kill-switch) son del runtime y valen en los tres modos.
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use super::asesor;
use super::conocimiento;
use super::diario::{anotar, Decision};
use super::fijaciones;
use super::ledger;
use super::planner::{self, Cuota, Entorno, Intencion, Plan, Proveedor};
use super::supervisor::{self, Estado, Turno};
use crate::contexto::Segmento;

pub const FLAG: &str = "orquestacion.v2";
pub const T1: &str = "jev.t1";
pub const T1_CONGELADO: &str = "jev.t1.congelado";
const BRAIN_TOKENS: usize = 600;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Modo { Off, Sombra, On }

impl Modo {
    pub fn as_str(self) -> &'static str { match self { Self::Off => "off", Self::Sombra => "sombra", Self::On => "on" } }
}

fn ajuste(conn: &Connection, clave: &str) -> bool {
    conn.query_row("SELECT value FROM settings WHERE key=?1", [clave], |r| r.get::<_, String>(0)).optional().ok().flatten()
        .is_some_and(|v| matches!(v.as_str(), "1" | "true" | "on"))
}

/// Modo efectivo por proyecto (`settings`: `orquestacion.v2:<proyecto>`), subordinado a restricciones superiores:
/// bloqueo global (`jev_autonomy_mode` = `disabled`/`locked_off`) o cualquier política pausada/revocada del proyecto imponen `off`.
pub fn modo(conn: &Connection, project: &str) -> Modo {
    let global_disabled: bool = conn
        .query_row("SELECT value FROM settings WHERE key='jev_autonomy_mode'", [], |r| r.get::<_, String>(0))
        .optional()
        .ok()
        .flatten()
        .is_some_and(|v| matches!(v.as_str(), "disabled" | "locked_off"));
    if global_disabled {
        return Modo::Off;
    }
    let policy_paused: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM engineering_autonomy_policies WHERE project=?1 AND (COALESCE(paused,0)!=0 OR revoked_at IS NOT NULL))",
            [project],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
        .unwrap_or(false);
    if policy_paused {
        return Modo::Off;
    }
    let v: Option<String> = conn.query_row("SELECT value FROM settings WHERE key=?1", [format!("{FLAG}:{project}")], |r| r.get(0)).optional().ok().flatten();
    match v.as_deref() { Some("sombra") => Modo::Sombra, Some("on") => Modo::On, _ => Modo::Off }
}

pub fn fijar_modo(conn: &Connection, project: &str, modo: &str) -> Result<(), String> {
    if !["off", "sombra", "on"].contains(&modo) { return Err(format!("modo desconocido: {modo}")); }
    if project.trim().is_empty() { return Err("el modo se fija por proyecto; no hay activación global".into()); }
    conn.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![format!("{FLAG}:{project}"), modo]).map(|_| ()).map_err(|e| e.to_string())
}

/// Rutas citadas en el texto (palabras con `/` o extensión de código) más el reparto de la sesión.
pub fn rutas(conn: &Connection, session: i64, texto: &str) -> Vec<String> {
    const EXT: [&str; 14] = [".rs", ".ts", ".tsx", ".js", ".css", ".html", ".md", ".json", ".toml", ".swift", ".py", ".yml", ".yaml", ".sql"];
    let mut v: Vec<String> = texto.split(|c: char| c.is_whitespace() || "`'\"«»(),;".contains(c))
        .map(|w| w.trim_end_matches(['.', ':']))
        .filter(|w| w.len() > 3 && !w.starts_with("http") && (EXT.iter().any(|e| w.ends_with(e)) || (w.contains('/') && !w.contains("//"))))
        .map(str::to_owned).collect();
    let asignadas: Option<String> = conn.query_row("SELECT paths FROM work_agents WHERE session_id=?1", [session], |r| r.get(0)).optional().ok().flatten();
    if let Some(a) = asignadas.and_then(|a| serde_json::from_str::<Vec<String>>(&a).ok()) {
        v.extend(a.into_iter().filter(|p| p != "."));
    }
    v.sort();
    v.dedup();
    v
}

pub fn es_pregunta(texto: &str) -> bool {
    let t = texto.trim();
    let corto = t.chars().count() <= 280;
    let inicio = t.to_lowercase();
    corto && (t.ends_with('?') || ["qué ", "que ", "cómo ", "como ", "por qué", "explica", "dónde ", "cuál "].iter().any(|p| inicio.starts_with(p)))
}

pub fn entorno_de(conn: &Connection, project: &str, engine: &str, huella: &[&str]) -> Entorno {
    let ahora = crate::runs::now() / 1000;
    let proveedores = crate::providers::PROVIDERS.iter().map(|p| {
        let h = crate::providers::health(conn, p.id);
        let sano = h.connected == Some(true) && ahora - h.observed_at <= crate::providers::HEALTH_TTL;
        let cuota = if h.quota_observed_at.is_some_and(|at| ahora - at < 1800) { Cuota::Agotada }
            else if h.quota_model.is_some() { Cuota::Desconocida } else { Cuota::Disponible };
        Proveedor { id: p.id.to_string(), sano, cuota }
    }).collect();
    Entorno { proveedores, actual: Some(engine.to_string()), huella: huella.iter().map(|s| s.to_string()).collect(),
        fijaciones: fijaciones::cargar(conn, project, None, None).unwrap_or_default(),
        operaciones: crate::integrations::registry().filter(|c| crate::integrations::operations::enabled_for_jev(conn, project, *c))
            .flat_map(|c| c.capabilities()).map(|o| o.id.to_string()).collect(), ..Default::default() }
}

/// Historia observable de los turnos anteriores de la sesión para el supervisor.
fn estado(conn: &Connection, session: i64, run: i64, modo_registro: &str) -> Estado {
    let mut turnos = Vec::new();
    if let Ok(mut stmt) = conn.prepare("SELECT id, coalesce(error,''), outcome, coalesce(input_tokens,0)+coalesce(output_tokens,0)
        FROM task_runs WHERE session_id=?1 AND id<?2 AND ended_ms IS NOT NULL ORDER BY id DESC LIMIT 6") {
        let filas: Vec<(i64, String, String, i64)> = stmt.query_map(params![session, run], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .map(|it| it.filter_map(Result::ok).collect()).unwrap_or_default();
        for (id, error, outcome, tokens) in filas.into_iter().rev() {
            let herramientas = conn.prepare("SELECT name, detail FROM capability_tools WHERE run_id=?1 ORDER BY rowid").ok()
                .and_then(|mut s| s.query_map([id], |r| Ok((r.get(0)?, r.get(1)?))).ok().map(|it| it.filter_map(Result::ok).collect::<Vec<_>>()))
                .unwrap_or_default();
            let error = (outcome == "failed" || !error.is_empty()).then(|| if error.is_empty() { outcome.clone() } else { error });
            turnos.push(Turno { error, herramientas, tokens: tokens.max(0) as u64, ..Default::default() });
        }
    }
    let (ultimo, escalados): (i64, i64) = conn.query_row(
        "SELECT coalesce(max(json_extract(d.choice_json,'$.peldano')),0), count(*) FROM jev_decisions d JOIN task_runs r ON r.id=d.run_id
         WHERE r.session_id=?1 AND d.decision_kind='D-SUP' AND d.mode=?2 AND json_extract(d.choice_json,'$.automatico')=1",
        params![session, modo_registro], |r| Ok((r.get(0)?, r.get(1)?))).unwrap_or((0, 0));
    // H3 / T-8: alimentar señales reales del runtime (permiso pendiente, cuota reciente, último evento).
    let (permiso_pendiente, activo, ultimo_evento_ms, provider_id): (bool, bool, i64, String) = conn
        .query_row(
            "SELECT coalesce(waiting_permissions,0)>0, ended_ms IS NULL, coalesce(started_ms,0), coalesce(provider,'')
             FROM task_runs WHERE id=?1",
            [run],
            |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)?.max(0), r.get(3)?)),
        )
        .unwrap_or((false, false, 0, String::new()));
    let ahora_ms = crate::runs::now();
    let ahora_s = ahora_ms / 1000;
    let cuota_agotada = if provider_id.is_empty() {
        false
    } else {
        let h = crate::providers::health(conn, &provider_id);
        h.quota_observed_at.is_some_and(|at| ahora_s - at < 1800)
    };
    Estado {
        turnos,
        ultimo_peldano: ultimo as u8,
        escalados: escalados as u8,
        dentro_umbral: true,
        esfuerzo: "medium".into(),
        cuota_agotada,
        permiso_pendiente,
        activo,
        ultimo_evento_ms,
        ahora_ms: if ultimo_evento_ms >= 1_000_000_000_000 { ahora_ms } else { 0 },
        ..Default::default()
    }
}

fn registrar_plan(conn: &Connection, project: &str, run: i64, plan: &Plan, modo: Modo) {
    for d in &plan.decisiones {
        let mode = if modo == Modo::On { d.modo } else { "sombra" };
        anotar(conn, &Decision { kind: d.kind, tier: d.tier, mode, project, run: Some(run), choice: d.eleccion.clone(),
            alternatives: d.alternativas.clone(), reason: d.por_que.clone(),
            evidence: json!({"receta": plan.receta, "version": plan.receta_version, "restricciones": d.restricciones,
                "rechazos": plan.rechazos, "limitaciones": plan.limitaciones, "deuda": plan.deuda}),
            cost_tokens: 0, cost_ms: plan.coste_ms as i64 });
    }
}

/// Punto único de entrada desde `capabilities::prepare`. Nunca falla hacia fuera:
/// un pánico o error deja el turno como en `off` (OA-T36).
#[allow(clippy::too_many_arguments)]
pub fn en_turno(conn: &Connection, project: &str, session: i64, engine: &str, run: i64, texto: &str, tipo: Option<&str>, rol: &str) -> Vec<Segmento> {
    let modo = modo(conn, project);
    if modo == Modo::Off { return vec![]; }
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| turno(conn, project, session, engine, run, texto, tipo, rol, modo)));
    r.unwrap_or_else(|_| {
        anotar(conn, &Decision { kind: "D-VIA", tier: "T0", mode: "observar", project, run: Some(run), choice: json!("off"),
            alternatives: json!([]), reason: "pánico en el planificador: camino T0 mínimo".into(), evidence: json!({}), cost_tokens: 0, cost_ms: 0 });
        vec![]
    })
}

#[allow(clippy::too_many_arguments)]
fn turno(conn: &Connection, project: &str, session: i64, engine: &str, run: i64, texto: &str, tipo: Option<&str>, rol: &str, modo: Modo) -> Vec<Segmento> {
    let mut segmentos = Vec::new();
    // 1. Aprendizaje: resultado del turno anterior de la sesión (idempotente por run).
    let previo: Option<i64> = conn.query_row("SELECT max(id) FROM task_runs WHERE session_id=?1 AND id<?2 AND ended_ms IS NOT NULL",
        params![session, run], |r| r.get(0)).ok().flatten();
    if let Some(o) = previo.and_then(|p| ledger::desde_run(conn, p)) { ledger::registrar(conn, &o); }
    let ahora_purga = crate::runs::now() / 1000;
    let _ = ledger::purgar(conn, ahora_purga, ledger::RETENCION_DIAS);
    super::diario::purgar(conn, ahora_purga, 180, 30);

    // 2. Plan T0 de la intención de este turno.
    let huella = crate::huella::de(Path::new(project));
    let lista = huella.lista();
    let mut i = Intencion { objetivo: texto.chars().take(600).collect(), tipo: tipo.map(str::to_owned), rutas: rutas(conn, session, texto),
        pregunta: es_pregunta(texto), ..Default::default() };
    i.solo_lectura = matches!(rol, "researcher" | "reviewer" | "auditor" | "auditor2");
    // T1 (§11.3): solo con `jev.t1` activo y sin congelar; si no, T0 y «datos insuficientes».
    let t1_aplica = ajuste(conn, T1) && !ajuste(conn, &format!("{T1_CONGELADO}:{project}"));
    let ahora = crate::runs::now() / 1000;
    let t1 = |rol: &str, receta: &str, permitidos: &[&str]| -> Option<(String, String, Value)> {
        if !t1_aplica { return None; }
        let r = ledger::estimar(conn, project, receta, rol, None, permitidos.first()?, permitidos, ahora);
        r.esfuerzo.clone().map(|e| (e, "T1".into(), json!({"t1": r.motivo})))
    };
    let plan = planner::planificar(&i, &entorno_de(conn, project, engine, &lista), &t1);
    registrar_plan(conn, project, run, &plan, modo);

    // Redundancia (§10.2): otra sesión activa del proyecto con la misma intención.
    if let Some(dup) = duplicado(conn, project, session, &i) {
        ledger::senal(conn, project, Some(run), "redundancia", &huella_corta(&dup.to_string()), 1.0);
        anotar(conn, &Decision { kind: "D-SUP", tier: "T0", mode: if modo == Modo::On { "proponer" } else { "sombra" }, project, run: Some(run),
            choice: json!({"duplicado_de": dup}), alternatives: json!(["reutilizar el resultado", "continuar"]),
            reason: "misma intención que un turno activo: mismo tipo, alcance solapado y objetivo similar".into(), evidence: json!({}),
            cost_tokens: 0, cost_ms: 0 });
    }

    // 3. Supervisión sobre los turnos anteriores.
    let reg = if modo == Modo::On { "actuar" } else { "sombra" };
    let e = estado(conn, session, run, reg);
    let patrones = supervisor::detectar(&e);
    for p in &patrones {
        let (kind, firma) = match p {
            supervisor::Patron::ErrorRepetido { firma, .. } => ("error", firma.clone()),
            supervisor::Patron::Oscilacion { .. } => ("diff", String::new()),
            supervisor::Patron::BucleHerramientas { trigrama, .. } => ("herramienta", trigrama.clone()),
            supervisor::Patron::ConsumoSinAvance { .. } => ("consumo", String::new()),
            supervisor::Patron::Atasco { .. } => ("estancamiento", String::new()),
            supervisor::Patron::EsperaHumana => ("espera_humana", String::new()),
            supervisor::Patron::CuotaAgotada => ("escalado", "cuota".into()),
        };
        ledger::senal(conn, project, Some(run), kind, &huella_corta(&firma), 1.0);
    }
    let inter = supervisor::decidir(&e, &patrones);
    if inter.peldano > 0 {
        let mode = if modo == Modo::On { inter.modo } else { "sombra" };
        anotar(conn, &Decision { kind: "D-SUP", tier: "T0", mode, project, run: Some(run),
            choice: json!({"peldano": inter.peldano, "accion": inter.accion, "automatico": inter.automatico, "esfuerzo": inter.esfuerzo, "destino": inter.destino}),
            alternatives: json!([]), reason: inter.motivo.clone(), evidence: json!({"patrones": patrones, "avance": supervisor::avance(&e.turnos)}),
            cost_tokens: 0, cost_ms: 0 });
        if modo == Modo::On && inter.modo == "actuar" {
            if let Some(n) = &inter.nota { segmentos.push(Segmento::new("S8.jev.rumbo", "jev", format!("Nota de rumbo de Jev: {n}"))); }
            // Diagnóstico opcional con T2 al replanificar (§10.3): un asesor, presupuestado y sin cadena.
            if inter.peldano == 2 {
                if let Some(ts) = asesor::typesafe(conn) {
                    let consulta = asesor::Consulta { decision: "D-SUP", opciones: vec!["inspect".into(), "retry_after_checks".into(), "ask_user".into()],
                        senales: json!({"riesgo": plan.riesgo, "patrones": patrones.len(), "peldano": inter.peldano}), objetivo: None };
                    let n = asesor::Necesidad { confianza_t01: 0.5, riesgo_alto: plan.riesgo >= planner::Riesgo::High,
                        diferencia_coste: 0.0, umbral_coste: 0.0, tokens_encargo: plan.estimacion_tokens, tokens_t2_encargo: 0, sesion: Some(session) };
                    let r = asesor::consultar(conn, &[&ts], &n, consulta);
                    // También se registra el rechazo por contabilidad ilegible, sin `asesor` (no cuenta como consulta).
                    if r.asesor.is_some() || r.motivo.starts_with(asesor::CONTABILIDAD_ILEGIBLE) {
                        anotar(conn, &Decision { kind: "D-SUP", tier: r.tier, mode: "actuar", project, run: Some(run),
                            choice: json!({"diagnostico": r.eleccion}), alternatives: json!(["inspect", "retry_after_checks", "ask_user"]),
                            reason: r.motivo.clone(), evidence: json!({"asesor": r.asesor}), cost_tokens: r.tokens as i64, cost_ms: r.ms as i64 });
                    }
                }
            }
        }
    }

    // 4. Conocimiento: reglas aprobadas y conflictos (el resto llega por la recuperación de Brain).
    let k = conocimiento::contexto(conn, project, texto, BRAIN_TOKENS);
    anotar(conn, &Decision { kind: "D-CTX", tier: "T0", mode: if modo == Modo::On { "actuar" } else { "sombra" }, project, run: Some(run),
        choice: json!({"reglas": k.reglas.iter().map(|x| x.id).collect::<Vec<_>>(), "contexto": k.contexto.iter().map(|x| x.id).collect::<Vec<_>>(), "tokens": k.tokens}),
        alternatives: json!(k.excluidos.iter().map(|(id, m)| json!({"id": id, "motivo": m})).collect::<Vec<_>>()),
        reason: "Brain: reglas aprobadas normativas; resto como contexto citado".into(), evidence: json!({"conflictos": k.conflictos}),
        cost_tokens: 0, cost_ms: 0 });
    if modo == Modo::On {
        let solo_reglas = conocimiento::Conocimiento { contexto: vec![], ..k };
        segmentos.extend(conocimiento::segmento(&solo_reglas));
    }

    // 5. Resumen operativo del PM al empezar (OA-T34): sin delegar un researcher para conocer el repo.
    if rol == "pm" && previo.is_none() {
        let dirs = directorios(Path::new(project));
        let resumen = conocimiento::resumen_pm(conn, project, &lista, &dirs);
        anotar(conn, &Decision { kind: "D-CTX", tier: "T0", mode: if modo == Modo::On { "actuar" } else { "sombra" }, project, run: Some(run),
            choice: json!({"resumen_pm_tokens": resumen.len() / 4}), alternatives: json!(["delegar researcher"]),
            reason: format!("resumen operativo ≤ {} tokens", conocimiento::RESUMEN_PM_TOKENS), evidence: json!({}), cost_tokens: 0, cost_ms: 0 });
        if modo == Modo::On { segmentos.push(Segmento::new("S5.jev.resumen", "jev", resumen)); }
    }
    segmentos
}

/// Turno activo de otra sesión del proyecto con la misma intención.
fn duplicado(conn: &Connection, project: &str, session: i64, i: &Intencion) -> Option<i64> {
    let mut stmt = conn.prepare("SELECT id, session_id, coalesce(prompt,'') FROM task_runs WHERE project=?1 AND ended_ms IS NULL
        AND session_id IS NOT NULL AND session_id<>?2 AND outcome IN ('running','preparing','queued') ORDER BY id DESC LIMIT 20").ok()?;
    let filas: Vec<(i64, i64, String)> = stmt.query_map(params![project, session], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .ok()?.filter_map(Result::ok).collect();
    let tipo = i.tipo.as_deref().unwrap_or("");
    filas.into_iter().find(|(_, otra, prompt)| {
        let t = crate::capabilities::classify(prompt).map(|(k, _)| k).unwrap_or("");
        supervisor::redundante(tipo, &i.rutas, &i.objetivo, t, &rutas(conn, *otra, prompt), prompt).is_some()
    }).map(|(id, _, _)| id)
}

/// Directorios de primer nivel visibles (sin ocultos ni dependencias), ordenados.
fn directorios(root: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(root).into_iter().flatten().flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.') && !matches!(n.as_str(), "node_modules" | "target" | "dist" | "build"))
        .collect();
    v.sort();
    v
}

/// Firma de señal: hash corto, nunca el texto (§11.1).
pub fn huella_corta(s: &str) -> String {
    use sha2::{Digest, Sha256};
    if s.is_empty() { return String::new(); }
    Sha256::digest(s.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// Perfil que Jev aplicó a un turno en `on` (esfuerzo y nivel), consumido por `routing::prepare` (T-6).
pub fn perfil_aplicado(conn: &Connection, run: i64) -> Option<Value> {
    conn.query_row("SELECT choice_json FROM jev_decisions WHERE run_id=?1 AND decision_kind='D-PERF' AND mode='actuar' ORDER BY created_at LIMIT 1",
        [run], |r| r.get::<_, String>(0)).optional().ok().flatten().and_then(|s| serde_json::from_str(&s).ok())
}

#[cfg(test)]
#[path = "orquestacion_tests.rs"]
mod tests;
