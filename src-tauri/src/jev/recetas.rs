//! Recetas de ingeniería proporcionales (OA §9.1). Catálogo versionado y
//! embebido: cambiar una receta es un cambio de código revisado, nunca algo que
//! Jev reescriba en caliente. JSON en lugar de TOML porque el crate ya depende
//! de `serde_json` y no de `toml` (desviación documentada del §9.1).
use std::collections::BTreeMap;
use std::sync::OnceLock;

use serde::Deserialize;

#[derive(Clone, Debug, Deserialize)]
pub struct Fase {
    pub id: String,
    pub rol: String,
    #[serde(default)]
    pub depende: Vec<String>,
    pub opcional_si: Option<String>,
    pub minimo_riesgo: Option<String>,
    pub independencia: Option<String>,
    #[serde(default)]
    pub solo_lectura: bool,
    pub paralelo_max: Option<u8>,
    pub especializacion: Option<String>,
    pub fusionable_con: Option<String>,
    #[serde(default)]
    pub requiere_aprobacion: bool,
    /// Operación de `integrations` que ejecuta el runtime en esta fase, sin agente.
    pub operacion: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Skills {
    #[serde(default)]
    pub obligatorias: Vec<String>,
    #[serde(default)]
    pub sugeridas: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Receta {
    pub id: String,
    pub version: u32,
    pub tipos: Vec<String>,
    pub fases: Vec<Fase>,
    pub skills: Skills,
    pub comprobaciones: BTreeMap<String, Vec<String>>,
}

const CATALOGO: &str = include_str!("../../resources/recetas/catalogo.json");

pub fn catalogo() -> &'static [Receta] {
    static C: OnceLock<Vec<Receta>> = OnceLock::new();
    C.get_or_init(|| serde_json::from_str(CATALOGO).expect("catálogo de recetas válido (cubierto por test)"))
}

pub fn ids() -> Vec<&'static str> { catalogo().iter().map(|r| r.id.as_str()).collect() }

pub fn por_id(id: &str) -> &'static Receta {
    catalogo().iter().find(|r| r.id == id).unwrap_or_else(|| &catalogo()[0])
}

/// Receta del tipo validado; sin tipo, palabras del objetivo como desempate y,
/// si nada encaja, `funcionalidad` (la más general con fases de escritura).
pub fn para_tipo(tipo: Option<&str>, objetivo: &str) -> &'static Receta {
    if let Some(t) = tipo {
        if let Some(r) = catalogo().iter().find(|r| r.tipos.iter().any(|x| x == t)) { return r; }
    }
    let o = objetivo.to_lowercase();
    let pistas = [("refactor", "refactorizacion"), ("rendimiento", "rendimiento"), ("lento", "rendimiento"),
        ("despleg", "despliegue"), ("proyecto nuevo", "proyecto_nuevo")];
    pistas.iter().find(|(p, _)| o.contains(p)).map_or_else(|| por_id("funcionalidad"), |(_, id)| por_id(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalogo_valido_y_coherente() {
        let c = catalogo();
        assert_eq!(c[0].id, "directa");
        let roles = ["auto", "builder", "verifier", "reviewer", "architect", "researcher", "designer", "operator"];
        for r in c {
            for nivel in ["low", "normal", "high", "critical"] {
                assert!(r.comprobaciones.contains_key(nivel), "{} sin comprobaciones {nivel}", r.id);
            }
            for f in &r.fases {
                assert!(roles.contains(&f.rol.as_str()), "{}:{} rol {}", r.id, f.id, f.rol);
                for d in &f.depende { assert!(r.fases.iter().any(|x| &x.id == d), "{}:{} depende de {d}", r.id, f.id); }
            }
            for op in r.fases.iter().filter_map(|f| f.operacion.as_deref()) {
                assert!(!op.contains("prod"), "{}: Jev no propone producción", r.id);
            }
            // Las comprobaciones critical siempre piden aprobación del usuario (§9.3).
            assert!(r.comprobaciones["critical"].iter().any(|x| x == "aprobacion_usuario"), "{}", r.id);
        }
        let mut tipos: Vec<&String> = c.iter().flat_map(|r| &r.tipos).collect();
        let n = tipos.len();
        tipos.dedup();
        tipos.sort();
        tipos.dedup();
        assert_eq!(tipos.len(), n, "un tipo pertenece a una sola receta");
    }

    #[test]
    fn tipos_de_capabilities_tienen_receta() {
        for t in ["correccion", "implementacion", "frontend", "arquitectura", "investigacion", "estadistica", "diseno",
            "logo", "efectos", "auditoria_visual", "threat_model"] {
            assert_ne!(para_tipo(Some(t), "").id, "directa", "{t}");
        }
        assert_eq!(para_tipo(None, "Refactoriza el módulo de cuotas").id, "refactorizacion");
        assert_eq!(para_tipo(None, "añade un botón").id, "funcionalidad");
    }
}
