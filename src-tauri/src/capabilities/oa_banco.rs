//! Banco OA (especificación OA §14.1, paquete OA-H1.0): medición determinista y
//! aislada del contexto administrado, la clasificación, las skills y el enrutado.
//!
//! No lanza proveedores, no lee `$HOME`, no usa red ni la base de datos real:
//! trabaja con una base en memoria y repositorios de ensayo temporales.
//! `OA_BANCO_OUT=/ruta/informe.json cargo test --lib oa_banco -- --ignored --nocapture`
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::*;
use crate::skills::{Role, ROLES};

const BANCO: &str = include_str!("../../tests/orquestacion/banco/encargos.json");
/// Convención del repositorio (`measure_context`): bytes ÷ 4.
fn tokens(text: &str) -> usize { text.len() / 4 }

struct Repo(PathBuf);
impl Repo {
    fn new(id: &str, markers: &[Value]) -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-oa-banco-{id}-{}", uuid::Uuid::new_v4()));
        for marker in markers {
            let path = dir.join(marker.as_str().unwrap());
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
        }
        Self(dir)
    }
}
impl Drop for Repo {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

/// Puntos de acceso que cambian entre versiones; el resto del banco es idéntico.
mod acceso {
    /// Versión con compositor (OA-H1.3): todos los textos salen de `contexto`.
    pub fn sistema(engine: &str, tipo: &str, name: &str) -> String {
        use crate::contexto::{sistema_texto, Sesion};
        match (engine, tipo) {
            ("agy", _) => String::new(),
            ("claude", "pm") | ("codex", "pm") => sistema_texto(engine, Sesion::Pm, name),
            ("claude", t) => crate::claude::system_prompt(name, t == "subsesion"),
            ("codex", _) => crate::codex::instructions(true),
            _ => String::new(),
        }
    }
}

fn catalog_tokens(role: Role, kind: Option<&str>) -> u32 {
    catalog().iter()
        .filter(|m| m.roles.iter().any(|r| r == role.key()) && kind.is_some_and(|k| m.task_kinds.iter().any(|t| t == k)) && m.default_policy != "manual")
        .map(|m| m.entry_tokens).sum()
}

fn bloque(conn: &Connection, project: &str, root: &Path, role: Role, kind: Option<String>, engine: &str, subsession: bool) -> String {
    let methods = crate::skills::methods(conn, project, role, Some(root)).unwrap();
    let res = Resolution { role: role.key().into(), kind, kind_origin: "banco".into(), ..Default::default() };
    let built = build(None, conn, &res, role, &methods, engine == "agy", subsession).unwrap();
    let hash = hex(built.text.as_bytes());
    format!("{}Contexto administrado por Filigranas (huella {}). Sustituye a bloques administrados anteriores.\n\n{}", crate::skills::MARKER, &hash[..12], built.text)
}

/// Catálogos de referencia. Codex: lista visible de `model/list` observada el
/// 2026-12-07 (solo identificadores). Claude: alias que informa Claude Code.
/// Antigravity: sintético (no se ha observado su catálogo).
fn modelos(engine: &str) -> Vec<crate::routing::Model> {
    let ids: &[&str] = match engine {
        "codex" => &["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-luna"],
        "claude" => &["default", "fable", "opus", "sonnet", "haiku"],
        _ => &["gemini-3-flash", "gemini-3-pro"],
    };
    ids.iter().enumerate().map(|(i, id)| crate::routing::Model {
        id: (*id).into(), efforts: vec!["low".into(), "medium".into(), "high".into()], current: i == 0,
    }).collect()
}

/// Texto normalizado para la suite dorada: sin rutas de la máquina ni la huella
/// del bloque (que depende de esas rutas).
fn normalizar(text: &str, root: &Path) -> String {
    let mut out = text.replace("\r\n", "\n").replace(&root.display().to_string(), "<skills>");
    // En Windows `Path::join` introduce `\` tras `<skills>`; normalizar a `/` para hashes reproducibles.
    let mut search_from = 0;
    while let Some(rel) = out[search_from..].find("<skills>") {
        let start = search_from + rel;
        let end = out[start..]
            .find(|c: char| c.is_whitespace() || matches!(c, ')' | ']' | '"' | '\'' | '`'))
            .map_or(out.len(), |off| start + off);
        if out[start..end].contains('\\') {
            let fixed = out[start..end].replace('\\', "/");
            out.replace_range(start..end, &fixed);
        }
        search_from = start + 8;
    }
    while let Some(i) = out.find("(huella ").filter(|i| out[i + 8..].len() >= 12 && !out[i + 8..].starts_with('<')) {
        out.replace_range(i + 8..i + 20, "<h>");
    }
    out
}

fn informe() -> (Value, BTreeMap<String, String>) {
    let banco: Value = serde_json::from_str(BANCO).unwrap();
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/skills");
    let mut golden: BTreeMap<String, String> = BTreeMap::new();

    // 1. Contexto administrado del turno 1 por proveedor, tipo de sesión y rol.
    let mut sesiones = Vec::new();
    for engine in ["claude", "codex", "agy"] {
        for tipo in ["pm", "directa", "subsesion"] {
            let roles: Vec<Role> = if tipo == "pm" { vec![Role::Pm] } else { ROLES.into_iter().filter(|r| *r != Role::Pm).collect() };
            for role in roles {
                if tipo == "pm" && engine == "agy" { continue; }
                let sistema = acceso::sistema(engine, tipo, "Agente");
                let bloque = if tipo == "pm" { String::new() } else {
                    bloque(&conn, "/banco", &root, role, role_kind(role).map(str::to_owned), engine, tipo == "subsesion")
                };
                let total = format!("{sistema}{bloque}");
                let key = format!("sesion/{engine}/{tipo}/{}", role.key());
                sesiones.push(json!({
                    "engine": engine, "tipo": tipo, "rol": role.key(),
                    "tokens_sistema": tokens(&sistema), "tokens_bloque": tokens(&bloque),
                    "tokens_extensiones_catalogo": catalog_tokens(role, role_kind(role)),
                    "tokens_turno1": tokens(&total) + catalog_tokens(role, role_kind(role)) as usize,
                    "politicas_nucleo": total.contains(POLICY_TITLE),
                    "reglas_ejecutor": total.contains(crate::skills::RULES.trim()),
                    "sha256": hex(total.as_bytes()),
                }));
                golden.insert(key, total);
            }
        }
    }

    // 2. Encargos: clasificación, skills del builder y enrutado.
    let mut encargos = Vec::new();
    let (mut aciertos, mut xcode_ok) = (0, 0);
    for e in banco["encargos"].as_array().unwrap() {
        let id = e["id"].as_str().unwrap();
        let repo = Repo::new(id, banco["huellas"][e["huella"].as_str().unwrap()].as_array().unwrap());
        let project = repo.0.to_string_lossy().to_string();
        let texto = e["texto"].as_str().unwrap();
        let clasificado = classify(texto).map(|(k, w)| (k.to_string(), w.trim().to_string()));
        let kind = clasificado.as_ref().map(|(k, _)| k.clone()).or_else(|| role_kind(Role::Senior).map(str::to_owned));
        let acierto = kind.as_deref() == e["tipo"].as_str();
        aciertos += acierto as usize;
        let skills: Vec<&str> = crate::skills::methods(&conn, &project, Role::Senior, Some(&root)).unwrap().into_iter().map(|(n, _)| n).collect();
        let xcode = skills.contains(&"xcode");
        xcode_ok += (xcode == e["xcode"].as_bool().unwrap()) as usize;
        let sistema = acceso::sistema("claude", "subsesion", "Agente");
        let b = bloque(&conn, &project, &root, Role::Senior, kind.clone(), "claude", true)
            .replace(&project, "<repo>");
        let total = format!("{sistema}{b}");
        let ext = catalog_tokens(Role::Senior, kind.as_deref());
        let args = json!({"tipo": kind, "rol": "senior"});
        let request = crate::routing::Request::from_args(&args).unwrap();
        let mut rutas = BTreeMap::new();
        for engine in ["codex", "claude", "agy"] {
            let sel = crate::routing::select(engine, &request, None, None, &modelos(engine)).unwrap();
            rutas.insert(engine, json!({"modelo": sel.model, "esfuerzo": sel.effort}));
        }
        encargos.push(json!({
            "id": id, "huella": e["huella"], "tipo_esperado": e["tipo"], "tipo": kind,
            "palabra": clasificado.map(|(_, w)| w), "acierto_tipo": acierto,
            "skills_builder": skills, "xcode": xcode, "xcode_esperado": e["xcode"],
            "tokens_turno1_builder_claude": tokens(&total) + ext as usize, "tokens_extensiones_catalogo": ext,
            "nivel": request.nivel, "rutas": rutas, "sha256": hex(total.as_bytes()),
        }));
        golden.insert(format!("encargo/{id}"), total);
    }

    let informe = json!({
        "banco_version": banco["version"],
        "commit": std::env::var("OA_COMMIT").unwrap_or_default(),
        "estimador": "bytes/4 (convención measure_context); extensiones del catálogo por entry_tokens declarados",
        "resumen": {
            "clasificacion_aciertos": aciertos, "xcode_correcto": xcode_ok, "encargos": encargos.len(),
        },
        "sesiones": sesiones, "encargos": encargos,
    });
    let golden = golden.into_iter().map(|(k, v)| { let n = normalizar(&v, &root); (k, n) }).collect();
    (informe, golden)
}

#[test]
#[ignore = "informe del banco OA"]
fn oa_banco() {
    let (informe, golden) = informe();
    let text = serde_json::to_string_pretty(&informe).unwrap();
    match std::env::var("OA_BANCO_OUT") {
        Ok(path) => {
            std::fs::write(&path, &text).unwrap();
            let dir = PathBuf::from(format!("{path}.golden"));
            std::fs::create_dir_all(&dir).unwrap();
            for (key, value) in golden {
                std::fs::write(dir.join(key.replace('/', "__")), value).unwrap();
            }
        }
        Err(_) => println!("{text}"),
    }
}

const DORADA: &str = include_str!("../../tests/orquestacion/dorada.json");

/// Suite dorada (OA-NF-12): cualquier cambio en un prompt compuesto o en una
/// decisión del banco hace fallar la prueba hasta que se revisa y se actualiza a
/// propósito con `OA_DORADA_ACTUALIZAR=1 cargo test --lib oa_nf_12`.
#[test]
fn oa_nf_12_golden_suite_detects_any_prompt_or_decision_change() {
    let (informe, golden) = informe();
    let mut actual: BTreeMap<String, String> = golden.iter().map(|(k, v)| (k.clone(), hex(v.as_bytes()))).collect();
    for e in informe["encargos"].as_array().unwrap() {
        let id = e["id"].as_str().unwrap();
        actual.insert(format!("decision/{id}"), json!({"tipo": e["tipo"], "skills": e["skills_builder"], "nivel": e["nivel"], "rutas": e["rutas"]}).to_string());
    }
    if std::env::var("OA_DORADA_ACTUALIZAR").is_ok() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/orquestacion/dorada.json");
        std::fs::write(path, serde_json::to_string_pretty(&actual).unwrap() + "\n").unwrap();
        return;
    }
    let expected: BTreeMap<String, String> = serde_json::from_str(DORADA).unwrap();
    let changed: Vec<&String> = actual.keys().chain(expected.keys()).filter(|k| actual.get(*k) != expected.get(*k)).collect();
    assert!(changed.is_empty(), "la suite dorada cambió en: {changed:?}");
}
