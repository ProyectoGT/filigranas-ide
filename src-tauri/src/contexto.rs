//! Compositor de contexto y `ContextManifest` (especificación OA §7.3, paquete OA-H1.3).
//!
//! Es la única fuente de los textos de sistema de cada proveedor y tipo de sesión.
//! Cada texto se compone de segmentos con identidad, fuente y huella; el
//! manifiesto de cada turno se guarda en `context_manifests` (migración v5) sin
//! el contenido, solo con huellas y tokens, para poder responder «¿qué sabía este
//! agente?» y comprobar que es reproducible (OA-NF-04).
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::AppHandle;

use crate::{err, workspace::project_path, CmdResult};

pub const POLICIES: &str = include_str!("../resources/politicas.md");
pub const RULES: &str = include_str!("../resources/reglas.md");
pub const PM_POLICY: &str = include_str!("../resources/coordinadores/politica.md");

/// Una sola formulación de la entrega (OA §3.3, punto 3; `HALL-103`).
pub const DELIVERY: &str = "Deja los cambios sin commit: el commit, el push, el merge y el rebase los prepara el usuario, o Larry cuando esté disponible.";

const CLAUDE_PM_TOOLS: &str = "Usa exclusivamente las herramientas MCP de `filigranas` (`catalogo_proveedores`, `delegar`, `estado_sesiones`, `esperar_sesion`, `continuar_sesion`, `asignar_archivos`) para delegar y supervisar subsesiones visibles; nunca uses subagentes internos de Claude Code ni herramientas directas de archivo o terminal.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sesion { Pm, Directa, Subsesion }

impl Sesion {
    pub fn of(pm: bool, subsession: bool) -> Self {
        if pm { Self::Pm } else if subsession { Self::Subsesion } else { Self::Directa }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Segmento {
    pub id: String,
    pub fuente: String,
    pub texto: String,
}

impl Segmento {
    pub fn new(id: impl Into<String>, fuente: impl Into<String>, texto: impl Into<String>) -> Self {
        Self { id: id.into(), fuente: fuente.into(), texto: texto.into() }
    }
    pub fn sha256(&self) -> String { hex(self.texto.as_bytes()) }
    pub fn tokens(&self) -> usize { self.texto.len() / 4 }
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn identidad(engine: &str, sesion: Sesion, name: &str) -> String {
    match (engine, sesion) {
        ("claude", Sesion::Pm) => CLAUDE_PM_TOOLS.into(),
        (_, Sesion::Pm) => String::new(),
        ("claude", Sesion::Subsesion) => format!(
            "Eres «{name}», una subsesión delegada dentro de Filigranas IDE. Ejecuta el encargo directamente sin delegar ni crear otras subsesiones y entrega un resultado claro, verificado y completo para la sesión padre. \
Trabaja en la carpeta de la sesión y responde en español. {DELIVERY}"),
        ("claude", Sesion::Directa) => format!(
            "Eres «{name}», un agente ejecutor dentro de Filigranas IDE. El usuario o el coordinador del proyecto te encargan tareas concretas. \
Trabaja en la carpeta de la sesión y responde en español. \
Ejecuta el encargo tú mismo: en una sesión directa no hay herramientas de delegación ni se usan subagentes internos de Claude Code. Si una parte conviene hacerla en paralelo o con otro agente, propónselo al usuario o al Project manager, que son quienes delegan. {DELIVERY}"),
        ("codex", _) => format!("Eres un ejecutor Codex en una conversación directa. Trabaja en esta sesión y sigue las instrucciones del proyecto. {DELIVERY}"),
        (_, Sesion::Subsesion) => format!("Eres una subsesión delegada dentro de Filigranas IDE. Ejecuta el encargo directamente, sin delegar ni crear otras subsesiones, y entrega un resultado claro y verificado para la sesión padre. Trabaja en la carpeta de la sesión y responde en español. {DELIVERY}"),
        (_, Sesion::Directa) => format!("Eres un agente ejecutor dentro de Filigranas IDE. El usuario o el coordinador del proyecto te encargan tareas concretas. Trabaja en la carpeta de la sesión y responde en español. {DELIVERY}"),
    }
}

/// Segmentos de sistema, del más estable al más volátil (OA §7.3):
/// S1 políticas del núcleo (todas las sesiones, OA-27), S2 reglas de la función
/// (ejecutor o PM, nunca ambas) y la identidad de la sesión.
pub fn sistema(engine: &str, sesion: Sesion, name: &str) -> Vec<Segmento> {
    let mut out = vec![Segmento::new("S1", "resources/politicas.md", POLICIES.trim_end())];
    out.push(match sesion {
        Sesion::Pm => Segmento::new("S2", "resources/coordinadores/politica.md", PM_POLICY.trim_end()),
        _ => Segmento::new("S2", "resources/reglas.md", RULES.trim_end()),
    });
    let id = identidad(engine, sesion, name);
    if !id.is_empty() { out.push(Segmento::new("S2:sesion", "contexto.rs", id)); }
    out
}

pub fn texto(segmentos: &[Segmento]) -> String {
    segmentos.iter().map(|s| s.texto.as_str()).collect::<Vec<_>>().join("\n\n")
}

/// Texto de sistema listo para el adaptador.
pub fn sistema_texto(engine: &str, sesion: Sesion, name: &str) -> String {
    texto(&sistema(engine, sesion, name))
}

/// Los tokens del manifiesto son una estimación local (bytes UTF-8 ÷ 4), no el
/// consumo que informa el proveedor (`task_runs.input_tokens`).
pub const METODO_TOKENS: &str = "estimado:bytes/4";

#[derive(Clone, Debug, Serialize)]
pub struct EntradaManifiesto {
    pub id: String,
    pub fuente: String,
    pub entrega: &'static str,
    pub sha256: String,
    pub tokens: usize,
    pub tokens_metodo: &'static str,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Manifiesto {
    pub adaptador: String,
    pub entrega: String,
    pub segmentos: Vec<EntradaManifiesto>,
    pub nativos: Vec<String>,
    pub excluidos: Vec<Value>,
}

impl Manifiesto {
    pub fn nuevo(adaptador: &str) -> Self { Self { adaptador: adaptador.into(), ..Default::default() } }

    pub fn agregar(&mut self, entrega: &'static str, segmentos: &[Segmento]) {
        self.segmentos.extend(segmentos.iter().map(|s| EntradaManifiesto {
            id: s.id.clone(), fuente: s.fuente.clone(), entrega, sha256: s.sha256(), tokens: s.tokens(), tokens_metodo: METODO_TOKENS,
        }));
    }

    /// Huella total: depende solo de los segmentos (identidad, entrega y huella), nunca
    /// de marcas de tiempo ni de identificadores de ejecución (OA-NF-04).
    pub fn hash_total(&self) -> String {
        let mut h = Sha256::new();
        h.update(self.adaptador.as_bytes());
        for s in &self.segmentos {
            h.update(format!("\n{}|{}|{}", s.id, s.entrega, s.sha256).as_bytes());
        }
        for n in &self.nativos { h.update(format!("\nnativo|{n}").as_bytes()); }
        h.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }

    pub fn tokens_total(&self) -> usize { self.segmentos.iter().map(|s| s.tokens).sum() }

    /// Guarda el manifiesto del turno. Una ejecución tiene un único manifiesto.
    pub fn guardar(&self, conn: &Connection, run: i64, project: &str) -> rusqlite::Result<String> {
        let id = format!("ctx_{run}");
        conn.execute(
            "INSERT INTO context_manifests(manifest_id,run_id,project,adapter,delivery,segments_json,native_json,excluded_json,hash_total,tokens_total)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
             ON CONFLICT(manifest_id) DO UPDATE SET delivery=excluded.delivery, segments_json=excluded.segments_json,
               native_json=excluded.native_json, excluded_json=excluded.excluded_json, hash_total=excluded.hash_total, tokens_total=excluded.tokens_total",
            params![id, run, project, self.adaptador, self.entrega, json!(self.segmentos).to_string(), json!(self.nativos).to_string(),
                json!(self.excluidos).to_string(), self.hash_total(), self.tokens_total() as i64],
        )?;
        Ok(id)
    }
}

/// Archivos de instrucciones que la CLI carga por su cuenta y Filigranas no controla.
pub fn nativos(engine: &str, project: &std::path::Path) -> Vec<String> {
    let files: &[&str] = match engine { "claude" => &["CLAUDE.md", "AGENTS.md"], "codex" => &["AGENTS.md"], _ => &["AGENTS.md"] };
    files.iter().filter(|f| project.join(f).is_file()).map(|f| f.to_string()).collect()
}

/// Manifiesto del PM: solo segmentos de sistema (el PM no recibe bloque administrado).
pub fn manifiesto_pm(conn: &Connection, run: i64) -> rusqlite::Result<Option<String>> {
    let Some((project, engine)): Option<(String, String)> = conn.query_row(
        "SELECT project, provider FROM task_runs WHERE id=?1", [run], |r| Ok((r.get(0)?, r.get(1)?))).optional()? else { return Ok(None) };
    let mut m = Manifiesto::nuevo(&engine);
    m.entrega = "system".into();
    m.agregar("system", &sistema(&engine, Sesion::Pm, ""));
    m.nativos = nativos(&engine, std::path::Path::new(&project));
    m.guardar(conn, run, &project).map(Some)
}

/// Fila tipada de solo lectura de `context_manifests` (contrato H2 -> H3).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestRecord {
    pub manifest_id: String,
    pub run_id: Option<i64>,
    pub project: String,
    pub adapter: String,
    pub delivery: String,
    pub segments_json: String,
    pub native_json: String,
    pub excluded_json: String,
    pub hash_total: String,
    pub tokens_total: i64,
    pub created_at: i64,
}

pub fn listar_manifiestos(conn: &Connection, project: &str, limit: usize) -> CmdResult<Vec<ManifestRecord>> {
    let cap = limit.clamp(1, 200) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT manifest_id, run_id, project, adapter, delivery, segments_json, native_json, excluded_json, hash_total, tokens_total, created_at
             FROM context_manifests WHERE project = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![project, cap], |r| {
            Ok(ManifestRecord {
                manifest_id: r.get(0)?,
                run_id: r.get(1)?,
                project: r.get(2)?,
                adapter: r.get(3)?,
                delivery: r.get(4)?,
                segments_json: r.get(5)?,
                native_json: r.get(6)?,
                excluded_json: r.get(7)?,
                hash_total: r.get(8)?,
                tokens_total: r.get(9)?,
                created_at: r.get(10)?,
            })
        })
        .map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

/// H2 / Contrato de solo lectura de manifiestos de contexto para inspección en H3.
#[tauri::command]
pub async fn context_manifests_list(app: AppHandle, project: String, limit: Option<usize>) -> CmdResult<Vec<ManifestRecord>> {
    let cap = limit.unwrap_or(50);
    crate::background_db_read(app, move |conn| {
        let path = project_path(conn, &project)?;
        listar_manifiestos(conn, &path, cap)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oa_t40_every_session_kind_carries_core_policies_and_the_pm_never_gets_executor_rules() {
        for engine in ["claude", "codex", "agy"] {
            for sesion in [Sesion::Pm, Sesion::Directa, Sesion::Subsesion] {
                let segs = sistema(engine, sesion, "Agente");
                assert_eq!(segs[0].id, "S1");
                let text = texto(&segs);
                assert!(text.starts_with("# Políticas fundamentales de Filigranas IDE"), "{engine}/{sesion:?}");
                assert_eq!(text.contains(RULES.trim()), sesion != Sesion::Pm, "{engine}/{sesion:?}");
                assert_eq!(text.contains("NUNCA ejecutas trabajo técnico"), sesion == Sesion::Pm);
            }
        }
    }

    #[test]
    fn oa_t18_prompts_have_one_precedence_one_delivery_rule_and_no_model_ids() {
        let all: Vec<String> = ["claude", "codex", "agy"].iter()
            .flat_map(|e| [Sesion::Pm, Sesion::Directa, Sesion::Subsesion].map(|s| sistema_texto(e, s, "A"))).collect();
        for text in &all {
            assert_eq!(text.matches("Precedencia:").count(), 1, "una sola formulación de precedencia");
            assert!(!text.contains("Da prioridad a las instrucciones vigentes"), "precedencia duplicada");
            assert!(!text.contains("a las acciones de Larry"), "texto de entrega antiguo");
            for id in ["gpt-", "claude-", "gemini-", "opus", "sonnet", "haiku", "fable"] {
                assert!(!text.to_lowercase().contains(id), "ID de modelo literal en un prompt: {id}");
            }
        }
        // El PM no promete herramientas que no existen: cada herramienta citada está registrada.
        let tools: Vec<String> = crate::delegate::claude_mcp_tools().as_array().unwrap().iter()
            .filter_map(|t| t["name"].as_str().map(str::to_owned)).collect();
        let tools: Vec<&str> = tools.iter().map(String::as_str).collect();
        for name in ["catalogo_proveedores", "delegar", "estado_sesiones", "esperar_sesion", "continuar_sesion", "asignar_archivos"] {
            assert!(tools.contains(&name), "{name} no está registrada");
            assert!(PM_POLICY.contains(name) || CLAUDE_PM_TOOLS.contains(name));
        }
    }

    #[test]
    fn oa_t14_manifest_hash_is_reproducible_and_a_changed_segment_is_isolated() {
        let build = |skill_body: &str| {
            let mut m = Manifiesto::nuevo("claude");
            m.agregar("system", &sistema("claude", Sesion::Subsesion, "A"));
            m.agregar("first_user", &[Segmento::new("S4:rol", "roles/senior.md", "rol"), Segmento::new("S5:implement", "skills/implement", skill_body)]);
            m
        };
        let (a, b, c) = (build("v1"), build("v1"), build("v2"));
        assert_eq!(a.hash_total(), b.hash_total());
        assert_ne!(a.hash_total(), c.hash_total());
        let changed: Vec<&str> = a.segmentos.iter().zip(&c.segmentos).filter(|(x, y)| x.sha256 != y.sha256).map(|(x, _)| x.id.as_str()).collect();
        assert_eq!(changed, ["S5:implement"]);
        for _ in 0..100 { assert_eq!(build("v1").hash_total(), a.hash_total()); }
    }

    #[test]
    fn h2_listar_manifiestos_isolates_project_and_clamps_limit() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        for (run, proj) in [(1, "/p1"), (2, "/p1"), (3, "/p2")] {
            let mut m = Manifiesto::nuevo("claude");
            m.entrega = "system+first_user".into();
            m.agregar("system", &sistema("claude", Sesion::Directa, "A"));
            m.guardar(&conn, run, proj).unwrap();
        }
        let rows = listar_manifiestos(&conn, "/p1", 50).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].run_id, Some(2));
        assert_eq!(rows[1].run_id, Some(1));
        assert_eq!(listar_manifiestos(&conn, "/p1", 0).unwrap().len(), 1);
    }
}
