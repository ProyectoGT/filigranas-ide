//! Opciones de reparto (#404): el Orquestador presenta varias formas completas de
//! cubrir un encargo y Jev elige una. El núcleo descarta antes las que no se pueden
//! ejecutar, rebajan el mínimo o cambian lo que fijó el usuario. El gasto sale de
//! turnos medidos del proyecto; sin muestra suficiente consta como desconocido.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use super::{fijaciones::Fijaciones, ledger, planner::estimacion_t0};
use crate::{db, err, routing::{Level, Request}, skills::Role, CmdResult};

pub const MIN: usize = 2;
pub const MAX: usize = 4;
pub const MAX_AGENTES: usize = 3;
const MAX_TEXTO: usize = 64 * 1024;
/// A partir de aquí, seguir una sesión ya no se da por más barato que abrir otra.
const CONTEXTO_LARGO: i64 = 100_000;
/// Campos que cada agente de una opción hereda del encargo si no los indica.
const CAMPOS: [&str; 7] = ["rol", "tipo", "agente", "modelo", "nivel", "esfuerzo", "archivos"];
/// Lo que el encargo fija fuera de la lista no lo puede cambiar una opción.
const FIJOS: [&str; 4] = ["agente", "modelo", "nivel", "esfuerzo"];

#[derive(Clone, Debug)]
pub struct Agente {
    /// Encargo listo para `delegar`, sin `opciones`.
    pub args: Value,
    pub rol: Role,
    pub engine: String,
    pub nivel: Level,
    /// Sesión abierta que continúa; `None` = sesión nueva.
    pub sesion: Option<i64>,
    /// Ocupación conocida del contexto de esa sesión.
    contexto_sesion: Option<i64>,
    /// Mediana de tokens de turnos comparables; `None` = desconocida.
    medido: Option<u64>,
    texto: usize,
    archivos: usize,
}

#[derive(Clone, Debug)]
pub struct Opcion {
    /// Posición en la lista del Orquestador, desde 1.
    pub numero: usize,
    pub en_paralelo: bool,
    pub agentes: Vec<Agente>,
}

#[derive(Debug, Default)]
pub struct Lista {
    pub validas: Vec<Opcion>,
    pub descartadas: Vec<(usize, String)>,
}

pub struct Entorno<'a> {
    pub conn: &'a Connection,
    pub project: &'a str,
    pub parent: Option<i64>,
    pub riesgo: &'a str,
    /// Proveedores disponibles, del preferido al último.
    pub proveedores: &'a [String],
    pub fijaciones: &'a Fijaciones,
    /// Catálogo confirmado; `None` significa que no se pudo consultar.
    pub modelos: &'a dyn Fn(&str) -> Option<Vec<String>>,
    /// Catálogo de texto de Codex, con sus esfuerzos compatibles.
    pub modelos_codex: &'a dyn Fn() -> Option<Vec<crate::routing::Model>>,
}

fn texto<'a>(v: &'a Value, k: &str) -> Option<&'a str> { v[k].as_str().map(str::trim).filter(|s| !s.is_empty()) }

/// Nivel mínimo por riesgo y clase de trabajo. Ahorrar nunca lo rebaja.
fn suelo(rol: Role, tipo: Option<&str>, riesgo: &str) -> CmdResult<Level> {
    // Reutiliza la clasificación común: las opciones pueden abaratar el trabajo
    // genérico, pero no los papeles ni tipos que routing eleva a fuerte o máximo.
    let por_trabajo = match Request::from_args(&json!({"rol": rol.key(), "tipo": tipo}))?.nivel {
        Level::Maximo => Level::Maximo,
        Level::Fuerte => Level::Fuerte,
        _ => Level::Barato,
    };
    Ok(por_trabajo.max(match riesgo { "critical" => Level::Maximo, "high" => Level::Fuerte, _ => Level::Barato }))
}

fn modelo_ligero(modelo: &str) -> bool {
    modelo.to_ascii_lowercase().split(['-', '_', '.', '/']).any(|p| matches!(p, "haiku" | "luna" | "mini" | "flash" | "spark"))
}

/// Mediana de tokens de turnos completados comparables: mismo proyecto, proveedor,
/// papel y clase de turno (primero de la sesión o continuación).
fn medir(conn: &Connection, project: &str, engine: &str, rol: Role, continua: bool, modelo: Option<&str>) -> Option<u64> {
    let mut stmt = conn.prepare(
        "SELECT r.input_tokens + r.output_tokens, coalesce(r.model,'') FROM task_runs r JOIN sessions s ON s.id=r.session_id
         WHERE r.project=?1 AND r.provider=?2 AND s.skill_role=?3 AND r.outcome='completed'
           AND r.input_tokens + r.output_tokens > 0
           AND EXISTS(SELECT 1 FROM task_runs p WHERE p.session_id=r.session_id AND p.id<r.id)=?4
         ORDER BY r.id DESC LIMIT 100").ok()?;
    let familia = modelo.map(ledger::familia);
    let mut v: Vec<i64> = stmt.query_map(params![project, engine, rol.key(), continua], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).ok()?
        .filter_map(Result::ok).filter(|(_, m)| familia.as_ref().is_none_or(|f| *f == ledger::familia(m))).map(|(t, _)| t).collect();
    if (v.len() as f64) < ledger::N_MIN { return None; }
    v.sort_unstable();
    u64::try_from(v[v.len() / 2]).ok()
}

fn agente(e: &Entorno, args: &Value, a: &Value, varios: bool) -> CmdResult<Agente> {
    if !a.is_object() { return Err("cada agente debe ser un objeto".into()); }
    let mut m = args.clone();
    if texto(a, "modelo").is_some() && texto(a, "agente").or(texto(args, "agente")).is_none_or(|v| v == "auto") {
        return Err("un modelo concreto necesita su proveedor".into());
    }
    let mapa = m.as_object_mut().ok_or("encargo no válido")?;
    mapa.remove("opciones");
    for k in CAMPOS {
        let Some(v) = a.get(k).filter(|v| !v.is_null()) else { continue };
        let fijado = args.get(k).filter(|f| !f.is_null() && *f != "auto");
        if FIJOS.contains(&k) && fijado.is_some_and(|f| f != v) { return Err(format!("cambia «{k}», que el encargo ya fija")); }
        mapa.insert(k.into(), v.clone());
    }
    let rol = crate::tasks::executor_role(texto(&m, "rol").unwrap_or("senior")).ok_or("papel no válido")?;
    let clave = rol.key();
    let tipo = texto(&m, "tipo").map(str::to_owned);
    let (canonico, tipo_s) = (rol.canonical().key, tipo.as_deref().unwrap_or(""));

    let sesion = texto(a, "sesion").map(|q| -> CmdResult<db::Session> {
        let id: i64 = q.trim_start_matches('#').parse().map_err(|_| "«sesion» debe ser el número de una sesión")?;
        let s = db::session(e.conn, id).map_err(err)?
            .filter(|s| s.project == e.project && s.parent_session == e.parent && s.delegated_by_pm)
            .ok_or("esa sesión no está abierta o no la creó esta conversación")?;
        if crate::runs::session_active(e.conn, id).map_err(err)? { return Err("esa sesión sigue trabajando".into()); }
        if s.paused.is_some() { return Err("esa sesión está en pausa".into()); }
        // Quien revisa llega sin el contexto del autor, y un autor no revisa lo suyo.
        if tipo_s == "revision_independiente" || rol == Role::Auditor2 { return Err("una revisión independiente necesita una sesión nueva".into()); }
        if s.skill_role != rol { return Err("esa sesión tiene otro papel".into()); }
        Ok(s)
    }).transpose()?;

    // Lo fijado por el usuario prevalece sobre cualquier ahorro.
    let fijado = e.fijaciones.proveedor_para(canonico, tipo_s).or_else(|| e.fijaciones.proveedor_para(clave, tipo_s));
    let pedido = texto(&m, "agente").filter(|v| *v != "auto").map(str::to_owned);
    let vetados = e.fijaciones.proveedores_vetados();
    let engine = match (&sesion, pedido) {
        (Some(s), Some(p)) if p != s.engine => return Err("cambia el proveedor de una sesión abierta".into()),
        (Some(s), _) => s.engine.clone(),
        (None, Some(p)) => p,
        (None, None) => fijado.clone().or_else(|| e.proveedores.iter().find(|p| !vetados.contains(p)).cloned())
            .ok_or("no hay proveedores disponibles")?,
    };
    if fijado.is_some_and(|f| f != engine) { return Err("el usuario ha fijado otro proveedor".into()); }
    if vetados.contains(&engine) { return Err(format!("el usuario ha vetado {engine}")); }
    if !e.proveedores.contains(&engine) { return Err(format!("{engine} no está disponible ahora")); }
    m["agente"] = json!(engine);

    if let Some(esfuerzo) = e.fijaciones.esfuerzo_para(canonico, tipo_s).or_else(|| e.fijaciones.esfuerzo_para(clave, tipo_s)) {
        if texto(&m, "esfuerzo").is_some_and(|v| v != esfuerzo) { return Err("el usuario ha fijado otro esfuerzo".into()); }
        m["esfuerzo"] = json!(esfuerzo);
    }
    let pedida = Request::from_args(&m)?;
    let (nivel, minimo) = (pedida.nivel, suelo(rol, tipo.as_deref(), e.riesgo)?);
    if nivel < minimo { return Err(format!("baja del nivel mínimo para este trabajo ({minimo:?})").to_lowercase()); }
    if let Some(modelo) = &pedida.modelo {
        if sesion.is_some() { return Err("no se puede cambiar el modelo de una sesión abierta".into()); }
        if minimo >= Level::Fuerte && modelo_ligero(modelo) { return Err("usa un modelo ligero en un trabajo que pide más".into()); }
        if engine == "codex" {
            let catalogo = (e.modelos_codex)().ok_or("no se pudo confirmar el modelo en el catálogo de Codex")?;
            crate::routing::select("codex", &pedida, None, texto(&m, "esfuerzo"), &catalogo)?;
        } else {
            let catalogo = (e.modelos)(&engine).ok_or("no se pudo confirmar el modelo en el catálogo")?;
            if !catalogo.contains(modelo) { return Err("ese modelo no está en el catálogo".into()); }
        }
    }
    // En Codex el nivel máximo ya trabaja con esfuerzo bajo; en el resto, no.
    if minimo >= Level::Fuerte && texto(&m, "esfuerzo") == Some("low") && !(engine == "codex" && nivel == Level::Maximo) {
        return Err("usa un esfuerzo bajo en un trabajo que pide más".into());
    }

    let parte = texto(a, "parte");
    if varios && parte.is_none() { return Err("con varios agentes, cada uno necesita su «parte»".into()); }
    let contexto = texto(a, "contexto");
    if [parte, contexto].into_iter().flatten().any(|t| t.len() > MAX_TEXTO) { return Err("parte o contexto superan 64 KiB".into()); }
    let mut encargo = texto(&m, "tarea").ok_or("falta el encargo")?.to_owned();
    if let Some(p) = parte { encargo.push_str(&format!("\n\n## Tu parte\n\nHaz solo esto:\n{p}")); }
    if let Some(c) = contexto { encargo.push_str(&format!("\n\n## Contexto\n\n{c}")); }
    let len = encargo.len();
    m["tarea"] = json!(encargo);
    if let (true, Some(p)) = (varios, parte) {
        let titulo = [texto(args, "titulo"), p.lines().next()].into_iter().flatten().collect::<Vec<_>>().join(": ");
        m["titulo"] = json!(titulo);
    }
    let contexto_sesion = sesion.as_ref().and_then(|s| e.conn.query_row(
        "SELECT context_tokens FROM task_runs WHERE session_id=?1 ORDER BY id DESC LIMIT 1", [s.id], |r| r.get::<_, Option<i64>>(0)).optional().ok().flatten().flatten());
    Ok(Agente {
        medido: medir(e.conn, e.project, &engine, rol, sesion.is_some(), pedida.modelo.as_deref()),
        archivos: m["archivos"].as_array().map_or(0, Vec::len),
        rol, engine, nivel, sesion: sesion.map(|s| s.id), contexto_sesion, texto: len, args: m,
    })
}

fn rutas_paralelas(project: &str, a: &Agente) -> CmdResult<Vec<String>> {
    let rutas = a.args["archivos"].as_array().ok_or("el trabajo en paralelo necesita rutas relativas fiables por agente")?
        .iter().map(|p| p.as_str().map(str::to_owned).ok_or_else(|| "ruta de archivo no válida".to_string()))
        .collect::<CmdResult<Vec<_>>>()?;
    crate::work::effective_paths(project, &rutas)
        .map_err(|_| "el trabajo en paralelo necesita rutas relativas fiables y comprobables en el checkout".into())
}

fn opcion(e: &Entorno, args: &Value, numero: usize, v: &Value) -> CmdResult<Opcion> {
    let lista = v["agentes"].as_array().ok_or("falta la lista de agentes")?;
    if lista.is_empty() || lista.len() > MAX_AGENTES { return Err(format!("indica entre 1 y {MAX_AGENTES} agentes")); }
    let agentes = lista.iter().map(|a| agente(e, args, a, lista.len() > 1)).collect::<CmdResult<Vec<_>>>()?;
    if let Some(tipo) = texto(args, "tipo") {
        if !agentes.iter().any(|a| texto(&a.args, "tipo") == Some(tipo)) { return Err(format!("quita el trabajo pedido ({tipo})")); }
    }
    let mut abiertas: Vec<i64> = agentes.iter().filter_map(|a| a.sesion).collect();
    abiertas.sort_unstable();
    if abiertas.windows(2).any(|w| w[0] == w[1]) { return Err("usa dos veces la misma sesión".into()); }
    let en_paralelo = v["en_paralelo"].as_bool().unwrap_or(false) && agentes.len() > 1;
    if en_paralelo {
        let rutas = agentes.iter().map(|a| rutas_paralelas(e.project, a)).collect::<CmdResult<Vec<_>>>()?;
        if rutas.iter().enumerate().any(|(i, a)| rutas[i + 1..].iter().any(|b|
            a.iter().any(|p| b.iter().any(|q| crate::work::overlap(p, q))))) {
            return Err("pone a dos agentes a la vez en los mismos archivos".into());
        }
    }
    Ok(Opcion { numero, en_paralelo, agentes })
}

/// Valida la lista. Solo falla si está mal formada; una opción inviable se descarta con su motivo.
pub fn preparar(e: &Entorno, args: &Value) -> CmdResult<Lista> {
    let lista = args["opciones"].as_array().ok_or("«opciones» debe ser una lista")?;
    if !(MIN..=MAX).contains(&lista.len()) { return Err(format!("presenta entre {MIN} y {MAX} opciones")); }
    if texto(args, "sesion").is_some() { return Err("para retomar un intento fallido llama a delegar sin opciones".into()); }
    let mut out = Lista::default();
    for (i, v) in lista.iter().enumerate() {
        match opcion(e, args, i + 1, v) {
            Ok(o) if out.validas.iter().any(|x| x.huella() == o.huella()) => out.descartadas.push((i + 1, "repite otra opción".into())),
            Ok(o) => out.validas.push(o),
            Err(motivo) => out.descartadas.push((i + 1, motivo)),
        }
    }
    if out.validas.is_empty() {
        return Err(format!("ninguna opción se puede usar. {}", out.descartes()));
    }
    Ok(out)
}

impl Lista {
    pub fn descartes(&self) -> String {
        self.descartadas.iter().map(|(n, m)| format!("Opción {n}: {m}.")).collect::<Vec<_>>().join(" ")
    }

    /// La más barata que cumple. Con medidas de todas se comparan tokens; si falta
    /// alguna, no se mezclan con cifras supuestas: cuentan los agentes y su nivel, luego
    /// aprovechar una sesión con contexto corto, el esfuerzo y el texto enviado.
    pub fn mas_barata(&self) -> &Opcion {
        let medidas = self.validas.iter().all(|o| o.medido().is_some());
        self.validas.iter().min_by_key(|o| if medidas { (o.medido().unwrap_or(u64::MAX), 0, 0, 0, o.numero) } else {
            let nuevas = o.agentes.iter().filter(|a| a.sesion.is_none() || a.contexto_sesion.is_none_or(|c| c > CONTEXTO_LARGO)).count();
            (o.agentes.iter().map(|a| estimacion_t0(a.nivel)).sum(), nuevas, o.agentes.iter().map(Agente::esfuerzo_orden).sum(),
                o.agentes.iter().map(|a| a.texto).sum(), o.numero)
        }).expect("preparar garantiza al menos una opción")
    }
}

impl Agente {
    pub fn resumen(&self) -> String {
        let sesion = self.sesion.map_or("en sesión nueva".into(), |id| format!("en la sesión #{id}"));
        format!("{} con {}, nivel {}, {sesion}", self.rol.canonical().label, self.engine, format!("{:?}", self.nivel).to_lowercase())
    }

    fn esfuerzo_orden(&self) -> usize {
        match texto(&self.args, "esfuerzo") {
            Some("low") => 0, Some("medium") => 1, Some("high") => 2, Some("xhigh") => 3, Some("max") => 4,
            _ => match self.nivel { Level::Barato => 0, Level::Medio => 1, _ => 2 },
        }
    }
}

fn tramo(n: i64, cortes: [(i64, &'static str); 3], resto: &'static str) -> &'static str {
    cortes.iter().find(|(c, _)| n <= *c).map_or(resto, |(_, l)| l)
}
fn tramo_tokens(n: i64) -> &'static str { tramo(n, [(20_000, "under_20k"), (60_000, "20k_60k"), (150_000, "60k_150k")], "over_150k") }

impl Opcion {
    /// Suma de medidas; desconocida si falta la de algún agente.
    pub fn medido(&self) -> Option<u64> { self.agentes.iter().map(|a| a.medido).sum() }

    fn huella(&self) -> String {
        json!([self.en_paralelo, self.agentes.iter().map(|a| json!([a.args, a.sesion])).collect::<Vec<_>>()]).to_string()
    }

    /// Lo único que ve Jev: categorías y tramos. Ni textos, ni rutas, ni nombres, ni números de sesión.
    pub fn senales(&self) -> Value {
        json!({
            "parallel": self.en_paralelo,
            "measuredTokens": self.medido().map_or("unknown", |n| tramo_tokens(n as i64)),
            "agents": self.agentes.iter().map(|a| json!({
                "role": a.rol.canonical().key, "provider": a.engine, "level": a.nivel,
                "modelFamily": texto(&a.args, "modelo").map(ledger::familia),
                "effort": texto(&a.args, "esfuerzo").unwrap_or("default"),
                "session": if a.sesion.is_some() { "existing" } else { "new" },
                "existingContext": a.sesion.map(|_| a.contexto_sesion.map_or("unknown", tramo_tokens)),
                "briefSize": tramo(a.texto as i64, [(2_000, "small"), (8_000, "medium"), (32_000, "large")], "very_large"),
                "files": tramo(a.archivos as i64, [(0, "unspecified"), (3, "few"), (10, "several")], "many"),
            })).collect::<Vec<_>>(),
        })
    }

    /// Resumen para el Orquestador.
    pub fn resumen(&self) -> String {
        let agentes: Vec<String> = self.agentes.iter().map(Agente::resumen).collect();
        agentes.join(if self.en_paralelo { " a la vez que " } else { ", después " })
    }
}

/// Pregunta cerrada para Jev con las opciones que ya pasaron la validación.
pub fn pregunta(lista: &Lista, estado: Value) -> (Value, Value) {
    let criterios: serde_json::Map<String, Value> = lista.validas.iter()
        .map(|o| (clave(o.numero), o.senales().to_string().into())).collect();
    (estado, json!({"option": {"type": "choice",
        "instructions": "Choose the delegation option that completes the work with the fewest total tokens. Every option already meets the required quality floor. Prefer fewer agents, reusing a session with a short relevant context and smaller briefs, unless scope or risk needs more. Measured tokens come from past turns; unknown means no data, do not guess it.",
        "criteria": criterios}}))
}

pub fn clave(numero: usize) -> String { format!("option_{numero}") }

#[cfg(test)]
#[path = "opciones_tests.rs"]
mod tests;
