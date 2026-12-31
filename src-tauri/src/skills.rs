use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{db, err, workspace::project_path, AppState, CmdResult};

pub const RULES: &str = include_str!("../resources/reglas.md");

const SKILLS: [&str; 7] = [
    include_str!("../resources/skills/implement/SKILL.md"),
    include_str!("../resources/skills/debug/SKILL.md"),
    include_str!("../resources/skills/design-loop/SKILL.md"),
    include_str!("../resources/skills/code-review/SKILL.md"),
    include_str!("../resources/skills/github-flow/SKILL.md"),
    include_str!("../resources/skills/research/SKILL.md"),
    include_str!("../resources/skills/xcode/SKILL.md"),
];

/// Full compiled sources shared with the read-only Settings inspector.
pub fn instruction_sources() -> Vec<(&'static str, &'static str, &'static str)> {
    SKILLS.iter().filter_map(|text| metadata(text).map(|(name, description)| (name, description, *text))).collect()
}

fn metadata(skill: &str) -> Option<(&str, &str)> {
    let mut lines = skill.lines();
    if lines.next()? != "---" {
        return None;
    }
    let (mut name, mut description) = (None, None);
    for line in lines {
        if line == "---" {
            return Some((name?, description?));
        }
        if let Some(value) = line.strip_prefix("name: ") {
            name = Some(value);
        }
        if let Some(value) = line.strip_prefix("description: ") {
            description = Some(value);
        }
    }
    None
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Pm,
    Researcher,
    Designer,
    #[default]
    Senior,
    Junior,
    Auditor,
    Auditor2,
    Architect,
    Graphic,
    Security,
    Verifier,
    Data,
    Documenter,
}

pub const ROLES: [Role; 13] = [Role::Pm, Role::Researcher, Role::Designer, Role::Senior,
    Role::Junior, Role::Auditor, Role::Auditor2, Role::Architect, Role::Graphic,
    Role::Security, Role::Verifier, Role::Data, Role::Documenter];
pub const MARKER: &str = "\n\n[Filigranas IDE: skills administradas del turno]\n";

impl Role {
    pub fn from_key(key: Option<&str>) -> Self {
        ROLES.into_iter().find(|role| Some(role.key()) == key).unwrap_or_default()
    }

    pub fn parse(key: &str) -> Option<Self> {
        ROLES.into_iter().find(|role| role.key() == key)
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Pm => "pm", Self::Researcher => "researcher", Self::Designer => "designer",
            Self::Senior => "senior", Self::Junior => "junior", Self::Auditor => "auditor",
            Self::Auditor2 => "auditor2", Self::Architect => "architect", Self::Graphic => "graphic",
            Self::Security => "security", Self::Verifier => "verifier", Self::Data => "data", Self::Documenter => "documenter",
        }
    }

    /// Rol del catálogo consolidado (especificación OA §8.4) con su especialización
    /// e independencia. El `match` es exhaustivo: un rol nuevo sin correspondencia
    /// no compila (OA-T18).
    pub fn canonical(self) -> Canonical {
        let (key, specialization, independence) = match self {
            Self::Pm => ("pm", None, None),
            Self::Researcher => ("researcher", None, None),
            Self::Architect => ("architect", None, None),
            Self::Designer => ("designer", None, None),
            Self::Graphic => ("designer", Some("graphic"), None),
            Self::Senior | Self::Junior => ("builder", None, None),
            Self::Auditor => ("reviewer", None, None),
            Self::Auditor2 => ("reviewer", None, Some("goldfish")),
            Self::Security => ("reviewer", Some("security"), None),
            Self::Verifier => ("verifier", None, None),
            Self::Data => ("researcher", Some("data"), None),
            Self::Documenter => ("documenter", None, None),
        };
        let label = CATALOG.iter().find(|(k, _, _)| *k == key).map_or(key, |(_, label, _)| *label);
        Canonical { key, label, specialization, independence }
    }

    /// Acepta claves antiguas y claves del catálogo. Una clave del catálogo se
    /// traduce al rol antiguo equivalente; `operator` no existe hasta H3.
    pub fn parse_any(key: &str) -> Option<Self> {
        Self::parse(key).or(match key {
            "builder" => Some(Self::Senior),
            "reviewer" => Some(Self::Auditor),
            _ => None,
        })
    }

    /// Skill interna de rol (nivel 2). El PM recibe la política del coordinador.
    pub fn instructions(self) -> &'static str {
        match self {
            Self::Pm => "",
            Self::Researcher => include_str!("../resources/roles/researcher.md"),
            Self::Designer => include_str!("../resources/roles/designer.md"),
            Self::Senior => include_str!("../resources/roles/senior.md"),
            Self::Junior => include_str!("../resources/roles/junior.md"),
            Self::Auditor => include_str!("../resources/roles/auditor.md"),
            Self::Auditor2 => include_str!("../resources/roles/auditor2.md"),
            Self::Architect => include_str!("../resources/roles/architect.md"),
            Self::Graphic => include_str!("../resources/roles/graphic.md"),
            Self::Security => include_str!("../resources/roles/security.md"),
            Self::Verifier => include_str!("../resources/roles/verifier.md"),
            Self::Data => include_str!("../resources/roles/data.md"),
            Self::Documenter => include_str!("../resources/roles/documenter.md"),
        }
    }
}

/// Correspondencia de un rol antiguo con el catálogo consolidado.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Canonical {
    pub key: &'static str,
    /// Etiqueta mostrada (diccionario único, OA §8.4).
    pub label: &'static str,
    pub specialization: Option<&'static str>,
    pub independence: Option<&'static str>,
}

/// Catálogo consolidado de roles (OA §8.4): clave interna estable en inglés,
/// etiqueta mostrada y familia. `operator` se define en H3.
pub const CATALOG: [(&str, &str, &str); 9] = [
    ("pm", "Orquestador", "direccion"),
    ("researcher", "Investigador", "investigacion"),
    ("architect", "Planificador", "investigacion"),
    ("designer", "Diseñador", "diseno"),
    ("builder", "Programador", "construccion"),
    ("reviewer", "Auditor", "verificacion"),
    ("verifier", "Tester", "verificacion"),
    ("documenter", "Documentador", "documentacion"),
    ("operator", "Operador", "operaciones"),
];


pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS skill_assignments (
            scope TEXT NOT NULL, role TEXT NOT NULL, skill TEXT NOT NULL, enabled INTEGER NOT NULL,
            PRIMARY KEY(scope, role, skill)
         );",
    )
}

fn body(skill: &str) -> &str {
    let normalized = skill.strip_prefix("---").and_then(|rest| rest.split_once("\n---").map(|(_, body)| body));
    normalized.unwrap_or(skill).trim()
}

// Matriz base. Los valores guardados prevalecen sobre estos. El PM no recibe
// métodos técnicos: coordina y delega. Git queda en Larry.
fn default_assignment(role: Role, skill: &str, apple: bool) -> bool {
    match skill {
        "implement" => matches!(role, Role::Senior | Role::Junior),
        "debug" => matches!(role, Role::Senior | Role::Junior | Role::Verifier),
        "research" => role == Role::Researcher,
        "design-loop" => matches!(role, Role::Designer | Role::Graphic),
        "code-review" => matches!(role, Role::Auditor | Role::Auditor2 | Role::Security),
        // OA-H1.2 (OA-T07, HALL-096): `xcode` solo llega por defecto a proyectos
        // cuya huella tiene marcadores Apple; fuera de ellos solo por asignación explícita.
        "xcode" => apple && matches!(role, Role::Senior | Role::Junior | Role::Verifier | Role::Designer),
        _ => false,
    }
}

fn assignment(conn: &Connection, scope: &str, role: Role, skill: &str) -> rusqlite::Result<Option<bool>> {
    conn.query_row(
        "SELECT enabled FROM skill_assignments WHERE scope=?1 AND role=?2 AND skill=?3",
        params![scope, role.key(), skill], |row| row.get(0),
    ).optional()
}

pub fn session_role(conn: &Connection, id: i64) -> rusqlite::Result<Role> {
    if crate::chat::is_pm(conn, id)? { return Ok(Role::Pm); }
    let key: Option<String> = conn.query_row("SELECT skill_role FROM sessions WHERE id=?1", [id], |row| row.get(0))?;
    let role = Role::from_key(key.as_deref());
    Ok(if role == Role::Pm { Role::Senior } else { role })
}

pub fn assign_session(conn: &Connection, id: i64, role: Role) -> CmdResult<()> {
    conn.execute("UPDATE sessions SET skill_role=?2 WHERE id=?1", params![id, role.key()]).map_err(err)?;
    Ok(())
}

/// Carpeta de recursos de las skills internas (empaquetada o del repositorio en desarrollo).
pub fn resource_root(app: &AppHandle) -> Option<std::path::PathBuf> {
    let bundled = app.path().resource_dir().ok().map(|dir| dir.join("src-tauri/resources/skills"));
    bundled.filter(|dir| dir.is_dir()).or_else(|| {
        cfg!(dev).then(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/skills"))
    })
}

/// Métodos internos habilitados para el rol, con su texto completo y las
/// referencias relativas resueltas a rutas reales.
pub fn methods(conn: &Connection, project: &str, role: Role, root: Option<&Path>) -> CmdResult<Vec<(&'static str, String)>> {
    let mut result = Vec::new();
    let apple = !project.is_empty() && crate::huella::de(Path::new(project)).apple();
    for skill in SKILLS {
        let Some((name, _)) = metadata(skill) else { continue };
        let enabled = assignment(conn, project, role, name).map_err(err)?
            .or(assignment(conn, "", role, name).map_err(err)?).unwrap_or_else(|| default_assignment(role, name, apple));
        if enabled {
            let mut text = body(skill).to_owned();
            if let Some(root) = root {
                text = text.replace("](references/", &format!("]({}/", root.join(name).join("references").display()));
            }
            result.push((name, text));
        }
    }
    Ok(result)
}

const MAC_TRAFFIC_REFERENCE: &str = include_str!("../resources/skills/design-loop/references/semaforo-macos.md");

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleStatus {
    agents_file: bool,
    copied_traffic_rule: bool,
    links_traffic_reference: bool,
}

fn rule_status(text: Option<&str>) -> RuleStatus {
    let agents_file = text.is_some();
    let text = text.unwrap_or("");
    let canonical = MAC_TRAFFIC_REFERENCE.lines().find(|line| line.starts_with("- Usa 16 puntos"))
        .unwrap_or("").trim_start_matches("- ");
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    RuleStatus {
        agents_file,
        copied_traffic_rule: !canonical.is_empty() && normalized.contains(canonical),
        links_traffic_reference: text.contains("semaforo-macos.md"),
    }
}

#[tauri::command]
pub async fn skills_rule_status(app: AppHandle, project: String) -> CmdResult<RuleStatus> {
    crate::background_read(app, move |state| {
        let project = {
            let conn = state.db.lock().map_err(err)?;
            project_path(&conn, &project)?
        };
        let root = Path::new(&project);
        let file = root.join("AGENTS.md");
        match std::fs::symlink_metadata(&file) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(rule_status(None)),
            Err(error) => Err(err(error)),
            Ok(_) => {
                let file = crate::paths::inside(root, &file)?;
                let text = crate::files::read_file(&file)?;
                Ok(rule_status(Some(&text)))
            }
        }
    }).await
}

#[derive(Serialize)]
pub struct SkillInfo {
    name: String,
    description: String,
}

#[tauri::command]
pub fn skills_list() -> Vec<SkillInfo> {
    SKILLS.iter().filter_map(|skill| metadata(skill))
        .map(|(name, description)| SkillInfo { name: name.into(), description: description.into() }).collect()
}

#[derive(Serialize)]
pub struct Assignment {
    skill: String,
    role: Role,
    enabled: bool,
    inherited: bool,
}

#[tauri::command]
pub fn skills_assignments(state: State<AppState>, project: Option<String>) -> CmdResult<Vec<Assignment>> {
    let conn = state.db.lock().map_err(err)?;
    let scope = project.map(|path| project_path(&conn, &path)).transpose()?;
    let apple = scope.as_deref().is_some_and(|path| crate::huella::de(Path::new(path)).apple());
    let mut result = Vec::new();
    for (skill, _) in SKILLS.iter().filter_map(|skill| metadata(skill)) {
        for role in ROLES {
            let global = assignment(&conn, "", role, skill).map_err(err)?.unwrap_or_else(|| default_assignment(role, skill, apple));
            let local = scope.as_ref().map(|path| assignment(&conn, path, role, skill)).transpose().map_err(err)?.flatten();
            result.push(Assignment { skill: skill.into(), role, enabled: local.unwrap_or(global), inherited: scope.is_some() && local.is_none() });
        }
    }
    Ok(result)
}

#[tauri::command]
pub fn skills_set_assignment(state: State<AppState>, project: Option<String>, role: Role, skill: String, enabled: Option<bool>) -> CmdResult<()> {
    if !SKILLS.iter().filter_map(|skill| metadata(skill)).any(|(name, _)| name == skill) {
        return Err("skill de Filigranas desconocida".into());
    }
    let conn = state.db.lock().map_err(err)?;
    let scope = project.map(|path| project_path(&conn, &path)).transpose()?.unwrap_or_default();
    set_assignment(&conn, &scope, role, &skill, enabled)
}

fn set_assignment(conn: &Connection, scope: &str, role: Role, skill: &str, enabled: Option<bool>) -> CmdResult<()> {
    if let Some(enabled) = enabled {
        conn.execute("INSERT INTO skill_assignments(scope,role,skill,enabled) VALUES(?1,?2,?3,?4)
          ON CONFLICT(scope,role,skill) DO UPDATE SET enabled=excluded.enabled",
            params![scope,role.key(),skill,enabled]).map_err(err)?;
    } else {
        conn.execute("DELETE FROM skill_assignments WHERE scope=?1 AND role=?2 AND skill=?3",
            params![scope,role.key(),skill]).map_err(err)?;
    }
    Ok(())
}

#[tauri::command]
pub fn skills_set_session_role(app: AppHandle, project: String, session: i64, role: Role) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = project_path(&conn, &project)?;
    db::session(&conn, session).map_err(err)?.filter(|s| s.project == project)
        .ok_or("la sesión no pertenece al proyecto")?;
    if crate::chat::is_pm(&conn, session).map_err(err)? {
        return Err("el papel del Orquestador no se asigna a mano".into());
    }
    assign_session(&conn, session, role)?;
    drop(conn);
    let _ = app.emit("sessions-changed", serde_json::json!({"project":project}));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traffic_rules_report_distinguishes_a_reference_from_a_repeated_rule() {
        assert!(!rule_status(None).agents_file);
        let linked = rule_status(Some("Aplica [la norma](references/semaforo-macos.md)."));
        assert!(linked.agents_file && linked.links_traffic_reference && !linked.copied_traffic_rule);
        let repeated = rule_status(Some(MAC_TRAFFIC_REFERENCE));
        assert!(repeated.agents_file && repeated.copied_traffic_rule);
    }

    #[test]
    fn methods_inline_skill_bodies_with_resolved_references() {
        let db = crate::db::open(Path::new(":memory:")).unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/skills");
        let mut names = std::collections::BTreeSet::new();
        for skill in SKILLS {
            let (name, _) = metadata(skill).unwrap();
            assert!(names.insert(name));
            assert_eq!(std::fs::read_to_string(root.join(name).join("SKILL.md")).unwrap(), skill);
        }
        assert_eq!(names, ["code-review", "debug", "design-loop", "github-flow", "implement", "research", "xcode"].into());
        assert_eq!(metadata("---\r\nname: debug\r\ndescription: Diagnóstico\r\n---\r\n"), Some(("debug", "Diagnóstico")));
        let designer = methods(&db, "p", Role::Designer, Some(&root)).unwrap();
        let (_, text) = designer.iter().find(|(n, _)| *n == "design-loop").unwrap();
        assert!(!text.starts_with("---") && !text.contains("description:"));
        let references = root.join("design-loop").join("references");
        assert!(text.contains(&format!("{}/semaforo-macos.md", references.display())) && references.join("semaforo-macos.md").is_file());
        // H1 / OA-T07: `xcode` ya no se asigna por defecto; solo se inyecta si se habilita para el proyecto/rol.
        set_assignment(&db, "p", Role::Designer, "xcode", Some(true)).unwrap();
        let designer = methods(&db, "p", Role::Designer, Some(&root)).unwrap();
        let (_, xcode) = designer.iter().find(|(n, _)| *n == "xcode").unwrap();
        let guides = root.join("xcode").join("references").join("apple");
        let linked: Vec<_> = xcode.split("](").skip(1).filter_map(|rest| rest.split_once(')')).map(|(path, _)| path).collect();
        assert_eq!(linked.len(), std::fs::read_dir(&guides).unwrap().count());
        assert!(linked.iter().all(|path| Path::new(path).starts_with(&guides) && Path::new(path).is_file()));
    }

    #[test]
    fn default_matrix_keeps_technical_methods_away_from_the_pm() {
        let db = crate::db::open(Path::new(":memory:")).unwrap();
        let names = |role| methods(&db, "p", role, None).unwrap().into_iter().map(|(n, _)| n).collect::<Vec<_>>();
        assert!(names(Role::Pm).is_empty());
        assert_eq!(names(Role::Senior), ["implement", "debug"]);
        assert_eq!(names(Role::Researcher), ["research"]);
        assert_eq!(names(Role::Designer), ["design-loop"]);
        assert_eq!(names(Role::Security), ["code-review"]);
        assert_eq!(names(Role::Verifier), ["debug"]);
        assert!(ROLES.iter().all(|role| names(*role).iter().all(|n| *n != "github-flow")));
        assert!(ROLES.iter().filter(|r| **r != Role::Pm).all(|r| !r.instructions().trim().is_empty()));
    }

    #[test]
    fn oa_t07_xcode_follows_the_project_fingerprint() {
        let db = crate::db::open(Path::new(":memory:")).unwrap();
        let make = |files: &[&str]| {
            let dir = std::env::temp_dir().join(format!("filigranas-oa-t07-{}", uuid::Uuid::new_v4()));
            for f in files { let p = dir.join(f); std::fs::create_dir_all(p.parent().unwrap()).unwrap(); std::fs::write(p, "").unwrap(); }
            dir
        };
        let (apple, web) = (make(&["Package.swift"]), make(&["Cargo.toml", "package.json"]));
        let names = |p: &Path, role| methods(&db, &p.to_string_lossy(), role, None).unwrap().into_iter().map(|(n, _)| n).collect::<Vec<_>>();
        assert_eq!(names(&apple, Role::Senior), ["implement", "debug", "xcode"]);
        assert_eq!(names(&apple, Role::Designer), ["design-loop", "xcode"]);
        assert_eq!(names(&apple, Role::Researcher), ["research"]);
        assert!(ROLES.iter().all(|role| !names(&web, *role).contains(&"xcode")));
        set_assignment(&db, &apple.to_string_lossy(), Role::Senior, "xcode", Some(false)).unwrap();
        assert!(!names(&apple, Role::Senior).contains(&"xcode"), "la asignación explícita prevalece");
        for dir in [apple, web] { std::fs::remove_dir_all(dir).unwrap(); }
    }

    /// Claves de `engineering_flow::ROLES` que difieren del catálogo.
    const ENGINEERING_ALIASES: [(&str, &str); 2] = [("implementer", "builder"), ("qa", "verifier")];
    /// Especializaciones conocidas (claves en inglés).
    const SPECIALIZATIONS: [&str; 3] = ["graphic", "security", "data"];

    #[test]
    fn oa_t18_every_role_key_in_every_source_belongs_to_the_catalog() {
        let catalog: Vec<&str> = CATALOG.iter().map(|(k, _, _)| *k).collect();
        for role in ROLES {
            let c = role.canonical();
            assert!(catalog.contains(&c.key), "{:?} sin rol del catálogo", role);
            assert!(c.specialization.is_none_or(|s| SPECIALIZATIONS.contains(&s)));
            assert_eq!(Role::parse_any(role.key()), Some(role));
        }
        assert_eq!(ROLES.len(), 13, "un rol nuevo debe añadirse a ROLES y a canonical()");
        for (key, label, _) in CATALOG {
            assert!(!label.is_empty());
            assert!(key == "operator" || Role::parse_any(key).is_some_and(|r| r.canonical().key == key));
        }
        // Las claves que el PM puede pedir en `delegar` son claves conocidas.
        let pm = include_str!("../resources/coordinadores/politica.md");
        for quoted in pm.split('"').skip(1).step_by(2).filter(|w| w.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())) {
            if ["researcher", "architect", "senior", "junior", "designer", "graphic", "security", "auditor", "auditor2", "verifier", "data", "documenter"].contains(&quoted) {
                assert!(Role::parse_any(quoted).is_some(), "{quoted}");
            }
        }
        // Los roles de los sobres de ingeniería tienen equivalente en el catálogo
        // (el `CHECK` de la tabla adopta el catálogo en la migración v6, H3).
        for key in crate::engineering_flow::ROLES {
            let canonical = ENGINEERING_ALIASES.iter().find(|(old, _)| *old == key).map_or(key, |(_, new)| *new);
            assert!(catalog.contains(&canonical), "engineering_flow::ROLES: {key}");
        }
        // Las extensiones del catálogo solo nombran roles conocidos.
        for m in crate::capabilities::catalog() {
            for r in &m.roles { assert!(Role::parse_any(r).is_some(), "{}: rol {r} desconocido", m.id); }
        }
    }

    #[test]
    fn methods_apply_role_and_project_overrides_without_changing_global_rules() {
        let db = crate::db::open(Path::new(":memory:")).unwrap();
        let has = |p, role| methods(&db, p, role, None).unwrap().iter().any(|(n, _)| *n == "design-loop");
        assert!(has("a", Role::Designer));
        set_assignment(&db, "", Role::Designer, "design-loop", Some(false)).unwrap();
        assert!(!has("a", Role::Designer));
        assert!(has("a", Role::Graphic));
        set_assignment(&db, "", Role::Researcher, "design-loop", Some(true)).unwrap();
        assert!(has("a", Role::Researcher));
        set_assignment(&db, "a", Role::Designer, "design-loop", Some(true)).unwrap();
        assert!(has("a", Role::Designer) && !has("b", Role::Designer));
        set_assignment(&db, "a", Role::Designer, "design-loop", None).unwrap();
        assert!(!has("a", Role::Designer));
    }
}

#[cfg(test)]
#[path = "../tests/skills_mcp_rf11/skills.rs"]
mod skills_mcp_rf11;
