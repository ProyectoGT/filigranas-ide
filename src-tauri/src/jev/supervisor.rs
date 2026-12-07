//! Supervisión de progreso de Jev (OA §10). Funciones puras: reciben la
//! historia observable de un encargo (turnos, señales) y devuelven patrones
//! detectados y el peldaño de la escalera con su modo. No ejecutan nada: el
//! relevo lo hace `handoff_tx`, la nota de rumbo el runtime y Pulso la UI.
use std::collections::{BTreeSet, HashMap};

use serde::Serialize;

pub const K: usize = 3;
pub const MAX_ESCALADOS: u8 = 2;
pub const ATASCO_MS: i64 = 5 * 60_000;

/// Lo observado en un turno. Sin texto del proyecto salvo la firma normalizada del error.
#[derive(Clone, Debug, Default)]
pub struct Turno {
    pub error: Option<String>,
    /// Hash del contenido del diff no confirmado tras el turno.
    pub diff_hash: Option<String>,
    pub herramientas: Vec<(String, String)>,
    pub criterios: i32,
    pub tests_verdes: i32,
    pub artefacto: bool,
    pub tokens: u64,
}

#[derive(Clone, Debug, Default)]
pub struct Estado {
    pub turnos: Vec<Turno>,
    pub presupuesto_tokens: Option<u64>,
    pub activo: bool,
    pub ultimo_evento_ms: i64,
    pub ahora_ms: i64,
    pub atasco_ms: Option<i64>,
    pub permiso_pendiente: bool,
    pub cuota_agotada: bool,
    /// Peldaño más alto ya aplicado en este encargo y escalados automáticos consumidos.
    pub ultimo_peldano: u8,
    pub escalados: u8,
    pub checkpoint_verificado: bool,
    pub efectos_externos_inciertos: bool,
    pub alternativa: Option<String>,
    pub dentro_umbral: bool,
    pub esfuerzo: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "patron", rename_all = "snake_case")]
pub enum Patron {
    ErrorRepetido { firma: String, veces: usize },
    Oscilacion { ciclos: usize },
    BucleHerramientas { trigrama: String, veces: usize },
    ConsumoSinAvance { tokens: u64, presupuesto: u64 },
    Atasco { sin_eventos_ms: i64 },
    EsperaHumana,
    CuotaAgotada,
}

#[derive(Clone, Debug, Serialize)]
pub struct Avance { pub total: i32, pub criterios: i32, pub tests: i32, pub diff_convergente: i32, pub artefacto: i32 }

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Intervencion {
    pub peldano: u8,
    pub accion: &'static str,
    /// `observar`, `actuar` o `proponer` (Pulso).
    pub modo: &'static str,
    /// Cuenta para el máximo de 2 escalados automáticos (`OA-NF-06`).
    pub automatico: bool,
    pub nota: Option<String>,
    pub esfuerzo: Option<&'static str>,
    pub destino: Option<String>,
    pub motivo: String,
}

/// Firma normalizada (§10.2): primera línea sin números, rutas temporales ni hashes.
pub fn firma_error(s: &str) -> String {
    let linea = s.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let mut out = String::new();
    for palabra in linea.split_whitespace() {
        let w = if palabra.contains("/tmp/") || palabra.contains("/var/folders/") || palabra.contains("/private/") { "<tmp>".to_string() }
            else if palabra.len() >= 7 && palabra.chars().all(|c| c.is_ascii_hexdigit()) { "<hash>".to_string() }
            else { palabra.chars().map(|c| if c.is_ascii_digit() { '#' } else { c }).collect() };
        if !out.is_empty() { out.push(' '); }
        out.push_str(&w);
    }
    out.chars().take(160).collect()
}

/// Puntuación de progreso sobre los últimos K turnos.
pub fn avance(turnos: &[Turno]) -> Avance {
    let n = turnos.len();
    let ventana = &turnos[n.saturating_sub(K + 1)..];
    let (a, b) = (ventana.first(), ventana.last());
    let delta = |f: fn(&Turno) -> i32| match (a, b) { (Some(a), Some(b)) if ventana.len() > 1 => (f(b) - f(a)).max(0), (_, Some(b)) => f(b).max(0), _ => 0 };
    let criterios = delta(|t| t.criterios) * 3;
    let tests = delta(|t| t.tests_verdes) * 2;
    let hashes: Vec<&String> = ventana.iter().filter_map(|t| t.diff_hash.as_ref()).collect();
    let distintos: BTreeSet<&&String> = hashes.iter().collect();
    let diff_convergente = i32::from(hashes.len() >= 2 && distintos.len() == hashes.len() && !oscila(turnos));
    let artefacto = i32::from(ventana.iter().skip(1).any(|t| t.artefacto));
    Avance { total: criterios + tests + diff_convergente + artefacto, criterios, tests, diff_convergente, artefacto }
}

fn oscila(turnos: &[Turno]) -> bool { ciclos(turnos) >= 1 }

/// Ciclos A→B→A: un hash vuelve a un estado anterior no inmediato.
fn ciclos(turnos: &[Turno]) -> usize {
    let hs: Vec<&String> = turnos.iter().filter_map(|t| t.diff_hash.as_ref()).collect();
    let mut vistos: Vec<&String> = Vec::new();
    let mut n = 0;
    for h in hs {
        if vistos.last() == Some(&h) { continue; }
        if vistos.contains(&h) { n += 1; }
        vistos.push(h);
    }
    n
}

pub fn detectar(e: &Estado) -> Vec<Patron> {
    let mut p = Vec::new();
    if e.permiso_pendiente { p.push(Patron::EsperaHumana); }
    if e.cuota_agotada { p.push(Patron::CuotaAgotada); }
    // Error repetido: la misma firma en los últimos turnos consecutivos.
    let firmas: Vec<String> = e.turnos.iter().rev().map_while(|t| t.error.as_deref().map(firma_error)).collect();
    if let Some(f) = firmas.first() {
        let veces = firmas.iter().take_while(|x| *x == f).count();
        if veces >= 3 { p.push(Patron::ErrorRepetido { firma: f.clone(), veces }); }
    }
    let c = ciclos(&e.turnos);
    if c >= 2 { p.push(Patron::Oscilacion { ciclos: c }); }
    let llamadas: Vec<String> = e.turnos.iter().flat_map(|t| &t.herramientas).map(|(h, a)| format!("{h}:{}", firma_error(a))).collect();
    let mut tri: HashMap<String, usize> = HashMap::new();
    for w in llamadas.windows(3) { *tri.entry(w.join(" → ")).or_default() += 1; }
    if let Some((t, v)) = tri.into_iter().filter(|(_, v)| *v >= 4).max_by_key(|(t, v)| (*v, t.clone())) {
        p.push(Patron::BucleHerramientas { trigrama: t, veces: v });
    }
    if let Some(pres) = e.presupuesto_tokens {
        let tokens: u64 = e.turnos.iter().map(|t| t.tokens).sum();
        if e.turnos.len() >= K && avance(&e.turnos).total == 0 && tokens * 4 > pres {
            p.push(Patron::ConsumoSinAvance { tokens, presupuesto: pres });
        }
    }
    let limite = e.atasco_ms.unwrap_or(ATASCO_MS);
    if e.activo && !e.permiso_pendiente && e.ahora_ms - e.ultimo_evento_ms >= limite {
        p.push(Patron::Atasco { sin_eventos_ms: e.ahora_ms - e.ultimo_evento_ms });
    }
    p
}

fn subir(esfuerzo: &str) -> Option<&'static str> {
    match esfuerzo { "low" => Some("medium"), "medium" | "" => Some("high"), _ => None }
}

fn nota(p: &Patron) -> String {
    match p {
        Patron::ErrorRepetido { firma, veces } => format!("Llevas {veces} intentos con el mismo fallo «{firma}». Revisa la causa antes de repetir el comando."),
        Patron::Oscilacion { ciclos } => format!("El diff ha vuelto {ciclos} veces a un estado anterior. Decide un enfoque y mantenlo; no alternes entre las mismas versiones."),
        Patron::BucleHerramientas { trigrama, veces } => format!("Has repetido {veces} veces la secuencia {trigrama}. Cambia de estrategia o explica qué te bloquea."),
        Patron::ConsumoSinAvance { .. } => "Llevas varios turnos sin avance verificable. Resume qué falta para cumplir el criterio y ve directo a ello.".into(),
        _ => String::new(),
    }
}

fn inter(peldano: u8, accion: &'static str, modo: &'static str, automatico: bool, motivo: String) -> Intervencion {
    Intervencion { peldano, accion, modo, automatico, nota: None, esfuerzo: None, destino: None, motivo }
}

/// Escalera §10.3. Un único peldaño por evaluación; nunca más de 2 escalados
/// automáticos por encargo; los peldaños 4 y 5 son siempre explícitos.
pub fn decidir(e: &Estado, patrones: &[Patron]) -> Intervencion {
    if patrones.is_empty() { return inter(0, "observar", "observar", false, "sin patrones".into()); }
    if patrones.contains(&Patron::EsperaHumana) {
        return inter(5, "pulso_permiso", "proponer", false, "permiso pendiente: va a Pulso sin consumir escalados".into());
    }
    let relevo = |motivo: &str| -> Intervencion {
        match &e.alternativa {
            Some(dest) if e.checkpoint_verificado && !e.efectos_externos_inciertos && e.dentro_umbral && e.escalados < MAX_ESCALADOS => Intervencion {
                destino: Some(dest.clone()), ..inter(3, "relevo", "actuar", true, format!("{motivo}: checkpoint verificado, relevo a {dest}")) },
            Some(dest) => Intervencion { destino: Some(dest.clone()), ..inter(5, "relevo", "proponer", false, format!("{motivo}: {}",
                if e.efectos_externos_inciertos { "efecto externo incierto, decide el usuario" }
                else if !e.checkpoint_verificado { "checkpoint sin verificar" }
                else if e.escalados >= MAX_ESCALADOS { "máximo de escalados automáticos alcanzado" }
                else { "relevo por encima del umbral de coste" })) },
            None => inter(5, "esperar", "proponer", false, format!("{motivo}: sin destino sano; el runtime programa la espera")),
        }
    };
    if patrones.contains(&Patron::CuotaAgotada) { return relevo("cuota agotada"); }
    if let Some(Patron::Atasco { sin_eventos_ms }) = patrones.iter().find(|p| matches!(p, Patron::Atasco { .. })) {
        return relevo(&format!("sin eventos del proveedor durante {} s", sin_eventos_ms / 1000));
    }
    let principal = &patrones[0];
    if e.escalados >= MAX_ESCALADOS {
        return inter(4, "escalar_pm", "proponer", false, "el patrón persiste tras 2 escalados automáticos: es de alcance o criterio".into());
    }
    match e.ultimo_peldano {
        0 => Intervencion { nota: Some(nota(principal)), ..inter(1, "nota_de_rumbo", "actuar", true, format!("{principal:?}")) },
        1 => match subir(&e.esfuerzo) {
            Some(esf) if e.dentro_umbral => Intervencion { esfuerzo: Some(esf), ..inter(2, "replanificar", "actuar", true, format!("persiste tras la nota: esfuerzo {} → {esf}", e.esfuerzo)) },
            Some(esf) => Intervencion { esfuerzo: Some(esf), ..inter(2, "replanificar", "proponer", false, "subir esfuerzo supera el umbral de coste".into()) },
            None => relevo("persiste con esfuerzo máximo"),
        },
        _ => relevo("persiste tras replanificar"),
    }
}

/// Redundancia (§10.2): mismo tipo, alcance solapado ≥ 60 % y objetivo similar por shingles.
pub fn redundante(tipo_a: &str, rutas_a: &[String], obj_a: &str, tipo_b: &str, rutas_b: &[String], obj_b: &str) -> Option<f64> {
    if tipo_a != tipo_b { return None; }
    let (ra, rb): (BTreeSet<&String>, BTreeSet<&String>) = (rutas_a.iter().collect(), rutas_b.iter().collect());
    let solape = if ra.is_empty() && rb.is_empty() { 1.0 } else {
        ra.intersection(&rb).count() as f64 / ra.len().min(rb.len()).max(1) as f64 };
    let sim = jaccard(&shingles(obj_a), &shingles(obj_b));
    (solape >= 0.6 && sim >= 0.5).then_some(sim)
}

fn shingles(s: &str) -> BTreeSet<String> {
    let norm: String = s.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    let w: Vec<&str> = norm.split_whitespace().filter(|w| w.len() > 2).collect();
    if w.len() < 2 { return w.iter().map(|x| x.to_string()).collect(); }
    w.windows(2).map(|p| p.join(" ")).collect()
}

fn jaccard(a: &BTreeSet<String>, b: &BTreeSet<String>) -> f64 {
    let u = a.union(b).count();
    if u == 0 { 0.0 } else { a.intersection(b).count() as f64 / u as f64 }
}

#[cfg(test)]
#[path = "supervisor_tests.rs"]
mod tests;
