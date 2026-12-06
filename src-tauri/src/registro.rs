//! Registro único de skills (especificación OA §6.1, paquete OA-H1.2).
//!
//! Une en un mismo esquema las skills internas (frontmatter de `SKILL.md`), las
//! extensiones del catálogo y las importadas. En H1 la selección del registro
//! corre **en sombra**: se calcula, se compara con la selección vigente y se
//! anota en el diario de Jev, pero el contexto entregado no cambia.
use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::json;

use crate::capabilities::Manifest;
use crate::huella::Huella;
use crate::skills::Role;

/// Inline hasta este tamaño; por encima, índice (OA §6.5).
pub const INLINE_MAX: u32 = 400;
pub const INLINE_MANDATORY_MAX: u32 = 1_500;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Entrada {
    pub id: String,
    pub version: String,
    pub sha256: String,
    /// interna · catalogo · importada
    pub procedencia: &'static str,
    pub proposito: String,
    pub tipos: Vec<String>,
    /// Claves del catálogo de roles (OA §8.4).
    pub roles: Vec<String>,
    /// Marcadores de la huella; vacío = cualquier proyecto.
    pub tecnologias: Vec<String>,
    /// obligatoria · automatica · manual · desactivada
    pub politica: String,
    pub tokens: u32,
    pub permisos: Vec<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Propuesta {
    pub id: String,
    pub modo: &'static str,
    pub motivo: String,
}

fn field<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    let rest = text.strip_prefix("---")?;
    let end = rest.find("\n---")?;
    rest[..end].lines().find_map(|line| line.strip_prefix(key)?.strip_prefix(':').map(str::trim))
}

fn list(value: Option<&str>) -> Vec<String> {
    value.unwrap_or("").split(',').map(str::trim).filter(|v| !v.is_empty()).map(str::to_owned).collect()
}

fn canonical_roles(keys: &[String]) -> Vec<String> {
    let set: BTreeSet<String> = keys.iter().filter_map(|k| Role::parse_any(k)).map(|r| r.canonical().key.to_owned()).collect();
    set.into_iter().collect()
}

fn politica(policy: &str) -> String {
    match policy { "mandatory" => "obligatoria", "automatic" => "automatica", "disabled" => "desactivada", _ => "manual" }.into()
}

fn hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn interna(text: &str) -> Option<Entrada> {
    let id = field(text, "name")?.to_owned();
    Some(Entrada {
        version: field(text, "version").unwrap_or("0").to_owned(),
        sha256: hex(text.as_bytes()),
        procedencia: "interna",
        proposito: field(text, "description").unwrap_or("").to_owned(),
        tipos: list(field(text, "tipos")),
        roles: list(field(text, "roles")),
        tecnologias: list(field(text, "tecnologias")),
        politica: field(text, "politica").unwrap_or("manual").to_owned(),
        tokens: (text.len() / 4) as u32,
        permisos: Vec::new(),
        id,
    })
}

pub fn de_manifiesto(m: &Manifest, importada: bool) -> Entrada {
    Entrada {
        id: m.id.clone(),
        version: m.version.clone(),
        sha256: m.source.commit.clone(),
        procedencia: if importada { "importada" } else { "catalogo" },
        proposito: m.description.clone(),
        tipos: m.task_kinds.clone(),
        roles: canonical_roles(&m.roles),
        tecnologias: Vec::new(),
        politica: politica(&m.default_policy),
        tokens: m.entry_tokens,
        permisos: m.permissions.clone(),
    }
}

/// Registro completo: internas, catálogo e importadas (sin duplicar ids).
pub fn registro(installed: impl IntoIterator<Item = Manifest>) -> Vec<Entrada> {
    let mut out: Vec<Entrada> = crate::skills::instruction_sources().into_iter().filter_map(|(_, _, text)| interna(text)).collect();
    let catalog: Vec<Manifest> = crate::capabilities::catalog();
    let known: BTreeSet<String> = catalog.iter().map(|m| m.id.clone()).collect();
    out.extend(catalog.iter().map(|m| de_manifiesto(m, false)));
    out.extend(installed.into_iter().filter(|m| !known.contains(&m.id)).map(|m| de_manifiesto(&m, true)));
    out
}

/// Selección del registro (OA §6.4) sin presupuesto ni utilidad (llegan en H3).
/// `pedidas` son extensiones solicitadas expresamente.
pub fn seleccionar(registro: &[Entrada], role: Role, tipo: Option<&str>, huella: &Huella, pedidas: &[String]) -> Vec<Propuesta> {
    let rol = role.canonical().key;
    let mut out = Vec::new();
    for e in registro {
        let pedida = pedidas.contains(&e.id);
        let rol_ok = e.roles.iter().any(|r| r == rol);
        let tipo_ok = e.tipos.is_empty() || tipo.is_some_and(|t| e.tipos.iter().any(|x| x == t));
        let tec_ok = e.tecnologias.is_empty() || e.tecnologias.iter().any(|t| huella.tiene(t));
        let motivo = match e.politica.as_str() {
            "desactivada" => continue,
            _ if pedida => "pedida".to_owned(),
            "obligatoria" if rol_ok && tipo_ok && tec_ok => format!("obligatoria para {rol}"),
            "automatica" if rol_ok && tipo_ok && tec_ok => format!("automática para {rol}{}", tipo.map(|t| format!(" + {t}")).unwrap_or_default()),
            _ => continue,
        };
        let inline = e.tokens <= INLINE_MAX || (e.politica == "obligatoria" && e.tokens <= INLINE_MANDATORY_MAX);
        out.push(Propuesta { id: e.id.clone(), modo: if inline { "inline" } else { "indice" }, motivo });
    }
    out
}

/// Diferencia entre lo vigente y la propuesta, para el informe de sombra.
pub fn comparar(vigente: &[String], propuesta: &[Propuesta]) -> serde_json::Value {
    let p: BTreeSet<&str> = propuesta.iter().map(|x| x.id.as_str()).collect();
    let v: BTreeSet<&str> = vigente.iter().map(String::as_str).collect();
    json!({
        "solo_vigente": v.difference(&p).collect::<Vec<_>>(),
        "solo_propuesta": p.difference(&v).collect::<Vec<_>>(),
        "iguales": v == p,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn huella(markers: &[&'static str]) -> Huella { Huella { marcadores: markers.iter().copied().collect() } }

    #[test]
    fn internal_and_catalog_skills_share_one_schema() {
        let reg = registro(Vec::new());
        let ids: Vec<&str> = reg.iter().map(|e| e.id.as_str()).collect();
        for id in ["implement", "debug", "xcode", "github-flow", "ponytail", "grim-prompter"] { assert!(ids.contains(&id), "{id}"); }
        let xcode = reg.iter().find(|e| e.id == "xcode").unwrap();
        assert_eq!((xcode.procedencia, xcode.politica.as_str()), ("interna", "automatica"));
        assert!(xcode.tecnologias.contains(&"package_swift".to_owned()));
        let ponytail = reg.iter().find(|e| e.id == "ponytail").unwrap();
        assert_eq!(ponytail.roles, ["builder", "reviewer"], "roles traducidos al catálogo");
        assert!(reg.iter().all(|e| e.roles.iter().all(|r| crate::skills::CATALOG.iter().any(|(k, _, _)| k == r))));
        assert!(reg.iter().all(|e| ["obligatoria", "automatica", "manual", "desactivada"].contains(&e.politica.as_str())));
    }

    #[test]
    fn shadow_selection_uses_role_kind_and_fingerprint() {
        let reg = registro(Vec::new());
        let ids = |role, tipo, h: &Huella| seleccionar(&reg, role, tipo, h, &[]).into_iter().map(|p| p.id).collect::<Vec<_>>();
        let web = huella(&["node", "typescript"]);
        let apple = huella(&["package_swift", "swift"]);
        assert_eq!(ids(Role::Senior, Some("correccion"), &web), ["implement", "debug", "ponytail"]);
        assert_eq!(ids(Role::Senior, Some("correccion"), &apple), ["implement", "debug", "xcode", "ponytail"]);
        assert!(!ids(Role::Junior, Some("frontend"), &web).contains(&"xcode".to_owned()));
        assert_eq!(ids(Role::Security, Some("threat_model"), &web), ["code-review", "grim-prompter"]);
        assert!(ids(Role::Pm, None, &web).iter().all(|id| id == "egm"));
        let xcode = seleccionar(&reg, Role::Senior, Some("implementacion"), &apple, &[]).into_iter().find(|p| p.id == "xcode").unwrap();
        assert_eq!(xcode.modo, "indice", "xcode supera el umbral en línea");
        assert_eq!(comparar(&["implement".into(), "xcode".into()], &seleccionar(&reg, Role::Senior, Some("correccion"), &web, &[]))["solo_vigente"], json!(["xcode"]));
    }
}
