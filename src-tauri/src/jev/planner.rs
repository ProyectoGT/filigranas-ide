//! Planificador de Jev (OA §8–§9, paquetes OA-H3.1 y OA-H3.3).
//!
//! Funciones puras: reciben una intención y el estado observable del entorno y
//! devuelven un plan con sus decisiones `D-*` explicadas. No tocan SQLite, ni
//! red, ni Tauri (OA-NF-10). Quien llama decide si el plan se registra en
//! `sombra` o se aplica (`orquestacion.v2 = on`). El runtime sigue siendo quien
//! admite, aísla y ejecuta.
use std::time::Instant;

use serde::Serialize;
use serde_json::{json, Value};

use super::fijaciones::Fijaciones;
use super::recetas::{self, Fase, Receta};
use crate::routing::Level;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Riesgo { Low, Normal, High, Critical }

impl Riesgo {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s { "low" => Self::Low, "normal" => Self::Normal, "high" => Self::High, "critical" => Self::Critical, _ => return None })
    }
    pub fn as_str(self) -> &'static str {
        match self { Self::Low => "low", Self::Normal => "normal", Self::High => "high", Self::Critical => "critical" }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Complejidad { Trivial, Acotada, Estandar, Compleja, Critica }

/// Restricciones blandas del PM o del usuario (§5.1). Ninguna rebaja una garantía.
#[derive(Clone, Debug, Default)]
pub struct Peticiones {
    pub proveedor: Option<String>,
    pub rol: Option<String>,
    /// `Some(false)` = «sin revisión»; `Some(true)` = la pide.
    pub revision_independiente: Option<bool>,
    pub skills: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Intencion {
    pub objetivo: String,
    /// Tipo validado por `capabilities::classify` (palabra completa y negación).
    pub tipo: Option<String>,
    pub riesgo_percibido: Option<Riesgo>,
    pub rutas: Vec<String>,
    pub solo_lectura: bool,
    /// Pregunta o explicación: nunca genera plan (`HALL-186`).
    pub pregunta: bool,
    pub causa_conocida: bool,
    pub peticiones: Peticiones,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Cuota { Disponible, Desconocida, Agotada }

#[derive(Clone, Debug)]
pub struct Proveedor { pub id: String, pub sano: bool, pub cuota: Cuota }

#[derive(Clone, Debug, Default)]
pub struct Entorno {
    pub proveedores: Vec<Proveedor>,
    /// Proveedor de la sesión que origina el encargo (se conserva si es válido).
    pub actual: Option<String>,
    /// Marcadores de `huella.rs` (p. ej. `rust`, `typescript`, `swift`).
    pub huella: Vec<String>,
    pub fijaciones: Fijaciones,
    /// Presupuesto aprobado en tokens para la raíz causal (§8.5). Jev nunca lo amplía.
    pub presupuesto_tokens: Option<u64>,
    /// Umbral de coste de la política del proyecto; 0 = `UMBRAL_COSTE_TOKENS`.
    pub umbral_coste_tokens: u64,
    /// Operaciones externas habilitadas para Jev en el proyecto (puerta superada y permiso del usuario).
    pub operaciones: Vec<String>,
}

/// Umbral de coste por defecto por intención (tokens estimados) a partir del cual
/// se aplica el límite anti-burocracia (OA-08). Configurable por proyecto.
pub const UMBRAL_COSTE_TOKENS: u64 = 400_000;

/// Estimación T0 por encargo según nivel (confianza `baja`): solo ordena y avisa,
/// nunca se presenta como medida (§8.5). T1 la sustituye cuando hay muestra.
pub fn estimacion_t0(nivel: Level) -> u64 {
    match nivel { Level::Barato => 15_000, Level::Medio => 60_000, Level::Fuerte => 100_000, Level::Maximo => 160_000 }
}

#[derive(Clone, Debug, Serialize)]
pub struct Perfil { pub proveedor: Option<String>, pub nivel: Level, pub esfuerzo: &'static str }

#[derive(Clone, Debug, Serialize)]
pub struct EncargoPlan {
    pub fase: String,
    pub rol: String,
    pub especializacion: Vec<String>,
    pub perfil: Perfil,
    pub depende: Vec<String>,
    pub solo_lectura: bool,
    pub independencia: Option<String>,
    /// Exigida por el riesgo o por la receta (no la recorta el límite anti-burocracia).
    pub obligatoria: bool,
    /// Instancias en paralelo permitidas por la receta (solo lectura).
    pub paralelo_max: u8,
    /// La ejecuta el runtime por su contrato; no consume agente ni proveedor.
    pub operacion: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DecisionPlan {
    pub kind: &'static str,
    pub tier: &'static str,
    /// `actuar` (ordinaria y reversible) o `proponer` (§8.3: necesita al usuario).
    pub modo: &'static str,
    pub eleccion: Value,
    pub alternativas: Value,
    pub por_que: String,
    pub restricciones: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Plan {
    pub via: &'static str,
    pub receta: String,
    pub receta_version: u32,
    pub riesgo: Riesgo,
    pub complejidad: Complejidad,
    pub encargos: Vec<EncargoPlan>,
    pub comprobaciones: Vec<String>,
    pub skills_obligatorias: Vec<String>,
    pub decisiones: Vec<DecisionPlan>,
    /// Peticiones rechazadas porque eliminarían una garantía (§9.3).
    pub rechazos: Vec<Value>,
    /// Limitaciones registradas sin omitir la garantía (`AE-21`).
    pub limitaciones: Vec<String>,
    /// Pasos proporcionales retirados a petición: cuentan como «no ejecutado».
    pub deuda: Vec<String>,
    pub estimacion_tokens: u64,
    pub coste_ms: u64,
}

/// Rutas cuyo cambio eleva el riesgo de forma determinista (`AE-03`).
const RIESGO_ALTO: [&str; 12] = ["autoapprove", "sandbox", "approval", "permission", "permiso", "auth", "db.rs",
    "migrat", "schema", "handoff_tx", "writer_lease", ".github/workflows"];
const RIESGO_CRITICO: [&str; 7] = [".env", "secret", "credential", "keychain", "deploy", "coolify", "release"];

/// Riesgo efectivo: el mayor entre el percibido y el calculado. Nunca lo rebaja (`AE-T04`).
pub fn riesgo_efectivo(i: &Intencion) -> (Riesgo, Vec<String>) {
    let mut motivos = Vec::new();
    let mut calculado = if i.solo_lectura || i.pregunta { Riesgo::Low } else { Riesgo::Normal };
    for ruta in &i.rutas {
        let r = ruta.to_ascii_lowercase();
        if let Some(p) = RIESGO_CRITICO.iter().find(|p| r.contains(*p)) {
            if !i.solo_lectura { calculado = calculado.max(Riesgo::Critical); motivos.push(format!("{ruta}: «{p}» → critical")); }
        } else if let Some(p) = RIESGO_ALTO.iter().find(|p| r.contains(*p)) {
            if !i.solo_lectura { calculado = calculado.max(Riesgo::High); motivos.push(format!("{ruta}: «{p}» → high")); }
        }
    }
    if matches!(i.tipo.as_deref(), Some("despliegue" | "entrega")) && !i.solo_lectura { calculado = calculado.max(Riesgo::Critical); motivos.push("despliegue → critical".into()); }
    let efectivo = i.riesgo_percibido.map_or(calculado, |p| p.max(calculado));
    if i.riesgo_percibido.is_some_and(|p| p < calculado) {
        motivos.push(format!("el riesgo percibido {} no rebaja el calculado {}", i.riesgo_percibido.unwrap().as_str(), calculado.as_str()));
    }
    (efectivo, motivos)
}

pub fn complejidad(i: &Intencion, riesgo: Riesgo) -> Complejidad {
    if riesgo == Riesgo::Critical { return Complejidad::Critica; }
    if i.pregunta { return Complejidad::Trivial; }
    // Módulo = los dos primeros segmentos del directorio (`src/jev`, `src-tauri/src`).
    let modulos: std::collections::BTreeSet<String> = i.rutas.iter().map(|r| {
        let dir: Vec<&str> = r.rsplit_once('/').map_or("", |(d, _)| d).split('/').collect();
        dir.iter().take(2).copied().collect::<Vec<_>>().join("/")
    }).collect();
    match (i.rutas.len(), modulos.len(), i.objetivo.chars().count()) {
        (0..=1, _, 0..=240) => Complejidad::Acotada,
        (_, 3.., _) | (9.., _, _) => Complejidad::Compleja,
        _ => Complejidad::Estandar,
    }
}

fn especializacion(i: &Intencion, huella: &[String]) -> Vec<String> {
    let mut e = Vec::new();
    let add = |e: &mut Vec<String>, s: &str| if !e.iter().any(|x| x == s) { e.push(s.to_string()) };
    match i.tipo.as_deref() {
        Some("frontend") => add(&mut e, "frontend"),
        Some("threat_model" | "seguridad") => add(&mut e, "security"),
        Some("estadistica") => add(&mut e, "data"),
        Some("logo" | "efectos" | "diseno" | "auditoria_visual") => add(&mut e, "graphic"),
        _ => {}
    }
    for r in &i.rutas {
        if r.ends_with(".rs") { add(&mut e, "rust") }
        if [".ts", ".tsx", ".css", ".html"].iter().any(|x| r.ends_with(x)) { add(&mut e, "frontend") }
        if r.ends_with(".swift") { add(&mut e, "apple") }
        if r.ends_with(".py") || r.ends_with(".ipynb") { add(&mut e, "data") }
    }
    if e.is_empty() && i.rutas.is_empty() {
        for h in huella {
            match h.as_str() { "cargo" => add(&mut e, "rust"), "typescript" | "node" => add(&mut e, "frontend"), "swift" | "package_swift" | "xcodeproj" => add(&mut e, "apple"), _ => {} }
        }
    }
    e
}

fn rol_directo(i: &Intencion) -> &'static str {
    if i.pregunta || (i.solo_lectura && matches!(i.tipo.as_deref(), None | Some("investigacion"))) { return "researcher"; }
    match i.tipo.as_deref() {
        Some("revision" | "revision_independiente") => "reviewer",
        Some("diseno" | "logo" | "efectos" | "auditoria_visual") => "designer",
        Some("arquitectura" | "planificacion") => "architect",
        Some("threat_model" | "seguridad") => "reviewer",
        Some("investigacion" | "estadistica") => "researcher",
        _ => "builder",
    }
}

/// Suelo de perfil por riesgo y rol (amplía `Signals::floor`, §8.2 T0).
pub fn perfil_t0(rol: &str, riesgo: Riesgo, tipo: Option<&str>) -> (Level, &'static str) {
    let nivel = match (rol, tipo) {
        (_, Some("arquitectura" | "threat_model" | "planificacion")) | ("architect", _) => Level::Maximo,
        ("reviewer" | "designer", _) => Level::Fuerte,
        ("researcher", _) if riesgo <= Riesgo::Normal => Level::Barato,
        _ => Level::Medio,
    };
    let nivel = match riesgo { Riesgo::High if nivel < Level::Fuerte => Level::Fuerte, Riesgo::Critical => Level::Maximo, _ => nivel };
    let esfuerzo = match riesgo { Riesgo::Low => "low", Riesgo::Normal => "medium", Riesgo::High | Riesgo::Critical => "high" };
    (nivel, esfuerzo)
}

fn disponible(p: &Proveedor) -> bool { p.sano && p.cuota != Cuota::Agotada }

/// D-PROV (T0): fijación > petición > proveedor actual > primero sano. Una fijación
/// nunca se sustituye en silencio (§4.3, OA-T06): si no hay cuota, se propone.
fn proveedor(i: &Intencion, e: &Entorno, rol: &str, excluir: Option<&str>) -> (Option<String>, DecisionPlan) {
    let tipo = i.tipo.as_deref().unwrap_or("");
    let vetados = e.fijaciones.proveedores_vetados();
    let candidatos: Vec<&Proveedor> = e.proveedores.iter()
        .filter(|p| !vetados.contains(&p.id) && Some(p.id.as_str()) != excluir).collect();
    let alternativas = json!(e.proveedores.iter().map(|p| json!({"valor": p.id, "sano": p.sano, "cuota": p.cuota,
        "vetado": vetados.contains(&p.id)})).collect::<Vec<_>>());
    if let Some(fijado) = e.fijaciones.proveedor_para(rol, tipo) {
        let p = e.proveedores.iter().find(|p| p.id == fijado);
        if p.is_some_and(disponible) {
            return (Some(fijado.clone()), dec("D-PROV", "actuar", json!(fijado), alternativas,
                format!("fijación del usuario: {fijado} para {rol}/{tipo}"), vec!["fijación del usuario".into()]));
        }
        let estado = p.map_or("no conectado", |p| if !p.sano { "sin salud" } else { "sin cuota" });
        return (Some(fijado.clone()), dec("D-PROV", "proponer", json!({"fijado": fijado, "opciones": ["esperar", "levantar_fijacion"]}),
            alternativas, format!("{fijado} está fijado y {estado}: Jev no cambia de proveedor; propone esperar o levantar la fijación"),
            vec!["solo el usuario levanta una fijación".into()]));
    }
    if let Some(pedido) = i.peticiones.proveedor.as_deref() {
        if candidatos.iter().any(|p| p.id == pedido && disponible(p)) {
            return (Some(pedido.into()), dec("D-PROV", "actuar", json!(pedido), alternativas, "petición del Orquestador satisfecha".into(), vec![]));
        }
    }
    let actual = e.actual.as_deref().filter(|a| candidatos.iter().any(|p| p.id == *a && disponible(p)));
    let elegido = actual.map(str::to_owned).or_else(|| candidatos.iter().find(|p| disponible(p)).map(|p| p.id.clone()));
    let mut restricciones = vec![];
    if let Some(pedido) = i.peticiones.proveedor.as_deref() { restricciones.push(format!("petición {pedido} no satisfacible: sin salud, sin cuota o vetado")); }
    let por_que = match (&elegido, actual) {
        (Some(p), Some(_)) => format!("se conserva {p}: sano y con cuota"),
        (Some(p), None) => format!("{p}: primer proveedor sano con cuota"),
        (None, _) => "ningún proveedor sano con cuota: el runtime programará la espera".into(),
    };
    (elegido.clone(), dec("D-PROV", "actuar", json!(elegido), alternativas, por_que, restricciones))
}

fn dec(kind: &'static str, modo: &'static str, eleccion: Value, alternativas: Value, por_que: String, restricciones: Vec<String>) -> DecisionPlan {
    DecisionPlan { kind, tier: "T0", modo, eleccion, alternativas, por_que, restricciones }
}

fn fase_activa(f: &Fase, i: &Intencion, riesgo: Riesgo, cx: Complejidad) -> Option<&'static str> {
    if let Some(min) = f.minimo_riesgo.as_deref().and_then(Riesgo::parse) {
        if riesgo < min { return Some("por debajo del riesgo mínimo de la fase"); }
    }
    match f.opcional_si.as_deref() {
        Some("riesgo_bajo_y_causa_conocida") if riesgo <= Riesgo::Normal && (i.causa_conocida || cx <= Complejidad::Acotada) => Some("causa conocida y riesgo bajo"),
        Some("sin_cruce_de_modulos") if cx < Complejidad::Compleja && i.tipo.as_deref() != Some("arquitectura") => Some("no cruza módulos"),
        _ => None,
    }
}

/// Compila el plan de un encargo con T0. `t1` permite sustituir el esfuerzo de
/// un encargo por una recomendación del ledger (§11.3); devuelve `None` si la
/// celda no tiene muestra suficiente.
/// Recomendación T1 por (rol, receta, esfuerzos permitidos): `(esfuerzo, tier, evidencia)`.
pub type T1<'a> = dyn Fn(&str, &str, &[&str]) -> Option<(String, String, Value)> + 'a;

pub fn planificar(i: &Intencion, e: &Entorno, t1: &T1) -> Plan {
    let inicio = Instant::now();
    let (riesgo, motivos) = riesgo_efectivo(i);
    let cx = complejidad(i, riesgo);
    let mut decisiones = Vec::new();
    let mut rechazos = Vec::new();
    let mut limitaciones = Vec::new();
    let mut deuda = Vec::new();

    // D-VIA: una pregunta o un cambio acotado de riesgo ≤ normal es un único agente.
    let directa = i.pregunta || (cx <= Complejidad::Acotada && riesgo <= Riesgo::Normal)
        || (riesgo <= Riesgo::Normal && i.tipo.is_none());
    let receta: &Receta = if directa { recetas::por_id("directa") } else { recetas::para_tipo(i.tipo.as_deref(), &i.objetivo) };
    decisiones.push(dec("D-VIA", "actuar", json!({"via": if directa { "directa" } else { "receta" }, "riesgo": riesgo, "complejidad": cx}), json!(["directa", "receta", "equipo"]),
        format!("riesgo {} · complejidad {:?}{}", riesgo.as_str(), cx, if i.pregunta { " · pregunta: sin plan" } else { "" }),
        motivos.clone()));
    decisiones.push(dec("D-REC", "actuar", json!({"receta": receta.id, "version": receta.version}), json!(recetas::ids()),
        format!("tipo {}", i.tipo.as_deref().unwrap_or("sin tipo")), vec![]));

    let espec = especializacion(i, &e.huella);
    let mut encargos: Vec<EncargoPlan> = Vec::new();
    {
        let mut activas: Vec<&Fase> = Vec::new();
        for f in &receta.fases {
            match fase_activa(f, i, riesgo, cx) {
                None => activas.push(f),
                Some(motivo) => decisiones.push(dec("D-REC", "actuar", json!({"omitir": f.id}), json!([]), format!("fase {} omitida: {motivo}", f.id), vec![])),
            }
        }
        for f in activas {
            let rol = if f.rol == "auto" { i.peticiones.rol.clone().unwrap_or_else(|| rol_directo(i).into()) } else { f.rol.clone() };
            // Una fase fusionada (`a+b`) sigue satisfaciendo las dependencias de `a` y de `b`.
            let mut depende: Vec<String> = Vec::new();
            for d in &f.depende {
                if let Some(x) = encargos.iter().find(|x| x.fase.split('+').any(|p| p == d)) {
                    if !depende.contains(&x.fase) { depende.push(x.fase.clone()); }
                }
            }
            // Fusiona fases consecutivas del mismo rol (§9.4): un arranque de contexto, no dos.
            if let Some(prev) = encargos.last_mut().filter(|p| p.rol == rol && f.fusionable_con.as_deref() == Some(p.fase.as_str())) {
                prev.fase = format!("{}+{}", prev.fase, f.id);
                continue;
            }
            let mut es = espec.clone();
            if let Some(x) = &f.especializacion { if !es.contains(x) { es.push(x.clone()) } }
            encargos.push(EncargoPlan {
                fase: f.id.clone(), rol, especializacion: es, perfil: Perfil { proveedor: None, nivel: Level::Medio, esfuerzo: "medium" },
                depende, solo_lectura: f.solo_lectura || i.solo_lectura, independencia: f.independencia.clone(),
                obligatoria: f.minimo_riesgo.is_some() || f.independencia.is_some() || f.requiere_aprobacion || f.operacion.is_some(),
                paralelo_max: if f.solo_lectura { f.paralelo_max.unwrap_or(1) } else { 1 }, operacion: f.operacion.clone(),
            });
        }
    }

    // Mínimos por riesgo (§9.3): garantías que ninguna petición elimina.
    let tiene_revisor = encargos.iter().any(|x| x.rol == "reviewer");
    if riesgo >= Riesgo::High && !tiene_revisor && !i.pregunta && !i.solo_lectura {
        let autor = encargos.iter().rfind(|x| x.operacion.is_none()).map(|x| x.fase.clone()).into_iter().collect();
        encargos.push(EncargoPlan { fase: "revisar".into(), rol: "reviewer".into(), especializacion: espec.clone(),
            perfil: Perfil { proveedor: None, nivel: Level::Fuerte, esfuerzo: "high" }, depende: autor, solo_lectura: true, obligatoria: true, paralelo_max: 1, operacion: None,
            independencia: Some(if riesgo == Riesgo::Critical { "goldfish" } else { "proveedor_distinto" }.into()) });
    }
    if riesgo == Riesgo::Critical && !i.pregunta {
        encargos.insert(0, EncargoPlan { fase: "planificacion_critica".into(), rol: "architect".into(), especializacion: espec.clone(),
            perfil: Perfil { proveedor: None, nivel: Level::Maximo, esfuerzo: "high" }, depende: vec![], solo_lectura: true, independencia: None, obligatoria: true, paralelo_max: 1, operacion: None });
        if let Some(r) = encargos.iter_mut().find(|x| x.rol == "reviewer") { r.independencia = Some("goldfish".into()); }
    }
    match i.peticiones.revision_independiente {
        Some(false) if riesgo >= Riesgo::High => rechazos.push(json!({
            "peticion": "sin revisión", "motivo": format!("la revisión es obligatoria con riesgo {}", riesgo.as_str()),
            "opciones": ["mantener la revisión", "reducir el alcance para que deje de tocar lo que lo hace crítico (se recalcula el riesgo)", "cancelar"],
        })),
        Some(false) => {
            let antes = encargos.len();
            encargos.retain(|x| x.rol != "reviewer" && x.rol != "verifier");
            if encargos.len() < antes { deuda.push("verificación o revisión retirada a petición: el gate la cuenta como «no ejecutada»".into()); }
        }
        Some(true) if !encargos.iter().any(|x| x.rol == "reviewer") => {
            let autor = encargos.iter().rfind(|x| x.operacion.is_none()).map(|x| x.fase.clone()).into_iter().collect();
            encargos.push(EncargoPlan { fase: "revisar".into(), rol: "reviewer".into(), especializacion: espec.clone(),
                perfil: Perfil { proveedor: None, nivel: Level::Fuerte, esfuerzo: "high" }, depende: autor, solo_lectura: true, independencia: Some("proveedor_distinto".into()), obligatoria: false, paralelo_max: 1, operacion: None });
        }
        _ => {}
    }

    // Regla anti-burocracia (OA-08): por encima del umbral de coste, como máximo
    // 1 + fases obligatorias. Dentro del umbral se aplica la receta sin consultar.
    let umbral = if e.umbral_coste_tokens == 0 { UMBRAL_COSTE_TOKENS } else { e.umbral_coste_tokens };
    let estimar = |v: &[EncargoPlan]| v.iter().filter(|x| x.operacion.is_none()).map(|x| estimacion_t0(perfil_t0(&x.rol, riesgo, i.tipo.as_deref()).0)).sum::<u64>();
    let obligatorias = encargos.iter().filter(|x| x.obligatoria).count();
    let tope = 1 + obligatorias;
    if encargos.len() > tope && estimar(&encargos) > umbral {
        // Se conserva la fase principal (la primera de escritura) y las obligatorias.
        let principal = encargos.iter().position(|x| !x.solo_lectura && !x.obligatoria).unwrap_or(0);
        let sobran: Vec<String> = encargos.iter().enumerate().filter(|(n, x)| *n != principal && !x.obligatoria).map(|(_, x)| x.fase.clone()).collect();
        encargos.retain(|x| !sobran.contains(&x.fase));
        for x in encargos.iter_mut() { x.depende.retain(|d| !sobran.contains(d)); }
        decisiones.push(dec("D-EQUIPO", "actuar", json!({"recortadas": sobran}), json!([]),
            format!("límite anti-burocracia: {tope} encargos por encima del umbral de {umbral} tokens"), vec!["OA-08".into()]));
    }

    // D-ROL, D-PROV y D-PERF por encargo; independencia del revisor (§8.4).
    {
        let mut prov_autor: Option<String> = None;
        for x in encargos.iter_mut() {
            // Jev solo propone la operación: `admission` y `automation` deciden y el runtime la ejecuta.
            if let Some(op) = &x.operacion {
                let lista = e.operaciones.contains(op);
                if !lista { limitaciones.push(format!("{op}: deshabilitada para Jev hasta superar su puerta y tener permiso en el proyecto")); }
                decisiones.push(dec("D-OPS", "proponer", json!({"fase": x.fase, "operacion": op, "habilitada": lista}), json!([]),
                    format!("fase {} de la receta {}", x.fase, receta.id), vec!["la ejecuta el runtime tras la admisión".into()]));
                continue;
            }
            let (nivel, esfuerzo) = perfil_t0(&x.rol, riesgo, i.tipo.as_deref());
            let excluir = if x.independencia.as_deref() == Some("proveedor_distinto") || (x.rol == "reviewer" && riesgo >= Riesgo::High) { prov_autor.as_deref() } else { None };
            let (p, d) = proveedor(i, e, &x.rol, excluir);
            let p = match (p, excluir) {
                (None, Some(autor)) => {
                    limitaciones.push(format!("independencia: solo {autor} disponible; la revisión se hace con él (AE-21)"));
                    Some(autor.to_string())
                }
                (p, _) => p,
            };
            decisiones.push(d);
            let permitidos: &[&str] = match esfuerzo { "low" => &["low", "medium", "high"], "medium" => &["medium", "high"], _ => &["high"] };
            let (esf, tier, base) = match t1(&x.rol, receta.id.as_str(), permitidos) {
                Some((esf, _, ev)) if permitidos.contains(&esf.as_str()) => (leak(esf), "T1", ev),
                _ => (esfuerzo, "T0", json!({"t1": "datos insuficientes"})),
            };
            let esfuerzo = e.fijaciones.esfuerzo_para(&x.rol, i.tipo.as_deref().unwrap_or("")).unwrap_or(esf);
            decisiones.push(DecisionPlan { kind: "D-PERF", tier, modo: "actuar",
                eleccion: json!({"fase": x.fase, "nivel": nivel, "esfuerzo": esfuerzo}), alternativas: json!(permitidos),
                por_que: format!("suelo por riesgo {} y rol {}", riesgo.as_str(), x.rol), restricciones: vec![base.to_string()] });
            decisiones.push(dec("D-ROL", "actuar", json!({"fase": x.fase, "rol": x.rol, "especializacion": x.especializacion}), json!([]),
                format!("fase {} de la receta {}", x.fase, receta.id), vec![]));
            if x.rol == "builder" && prov_autor.is_none() { prov_autor = p.clone(); }
            x.perfil = Perfil { proveedor: p, nivel, esfuerzo };
        }
    }
    for x in encargos.iter().filter(|x| x.rol == "reviewer") {
        decisiones.push(dec("D-REV", "actuar", json!({"fase": x.fase, "independencia": x.independencia, "proveedor": x.perfil.proveedor}),
            json!(["proveedor_distinto", "goldfish", "mismo_proveedor"]),
            if riesgo >= Riesgo::High { format!("mínimo obligatorio del riesgo {}", riesgo.as_str()) } else { "fase de la receta".into() },
            if riesgo >= Riesgo::High { vec!["§9.3".into()] } else { vec![] }));
    }
    decisiones.push(dec("D-EQUIPO", "actuar", json!(encargos.iter().map(|x| format!("{}:{}", x.fase, x.rol)).collect::<Vec<_>>()), json!([]),
        format!("{} encargo(s) para riesgo {}", encargos.len(), riesgo.as_str()), vec![]));
    let paralelos: Vec<Value> = encargos.iter().filter(|x| x.depende.is_empty() && x.solo_lectura)
        .map(|x| json!({"fase": x.fase, "paralelo_max": x.paralelo_max})).collect();
    decisiones.push(dec("D-PAR", "actuar", json!({"sin_dependencias_solo_lectura": paralelos}), json!([]),
        "un escritor por checkout; solo lectura en paralelo".into(), vec![]));

    // D-PRES (§8.5): estimación inicial con confianza baja; nunca supera lo aprobado.
    let estimacion = estimar(&encargos);
    let (modo, por_que) = match e.presupuesto_tokens {
        Some(p) if estimacion > p => ("proponer", format!("la estimación ({estimacion}) supera el presupuesto aprobado ({p}): reducir alcance o ampliar, decide el usuario")),
        Some(p) => ("actuar", format!("estimación {estimacion} dentro del presupuesto aprobado {p}")),
        None => ("actuar", format!("estimación {estimacion} sin presupuesto aprobado: se vigila lo observado")),
    };
    decisiones.push(dec("D-PRES", modo, json!({"estimacion_tokens": estimacion, "confianza": "baja", "origen": "T0"}),
        json!([]), por_que, vec!["Jev no amplía el presupuesto aprobado".into()]));

    // D-SKILL: obligatorias de la receta más las pedidas, menos las vetadas por el usuario.
    let vetadas = e.fijaciones.skills_vetadas();
    let mut skills: Vec<String> = receta.skills.obligatorias.iter().chain(&i.peticiones.skills).cloned().collect();
    skills.dedup();
    let retiradas: Vec<String> = skills.iter().filter(|s| vetadas.contains(s)).cloned().collect();
    skills.retain(|s| !vetadas.contains(s));
    if !directa || !skills.is_empty() {
        decisiones.push(dec("D-SKILL", "actuar", json!({"obligatorias": skills}), json!(receta.skills.sugeridas),
            format!("receta {}; sugeridas en modo índice", receta.id),
            retiradas.iter().map(|s| format!("{s}: vetada por fijación del usuario")).collect()));
    }

    let comprobaciones = receta.comprobaciones.get(riesgo.as_str()).cloned().unwrap_or_default();
    Plan {
        via: if directa { "directa" } else if encargos.len() > 1 { "equipo" } else { "receta" },
        receta: receta.id.clone(), receta_version: receta.version, riesgo, complejidad: cx, encargos, comprobaciones,
        skills_obligatorias: skills, decisiones, rechazos, limitaciones, deuda,
        estimacion_tokens: estimacion, coste_ms: inicio.elapsed().as_millis() as u64,
    }
}

fn leak(s: String) -> &'static str {
    match s.as_str() { "low" => "low", "medium" => "medium", "high" => "high", _ => "medium" }
}

#[cfg(test)]
#[path = "planner_tests.rs"]
mod tests;
