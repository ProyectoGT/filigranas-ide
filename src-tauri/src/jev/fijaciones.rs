//! Fijaciones del usuario (`jev_pins`, OA §8.3, OA-05). Prevalecen sobre T0, T1
//! y T2. Solo el usuario las crea o levanta: Jev propone revisarlas en Pulso.
//! El ámbito más específico gana: encargo > objetivo > proyecto > global.
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Tipos de fijación (`target_kind`).
pub const KINDS: [&str; 5] = ["proveedor", "esfuerzo", "veto_proveedor", "veto_skill", "exploracion"];
const SCOPES: [&str; 4] = ["encargo", "objective", "project", "global"];

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
pub struct Fijacion {
    pub pin_id: String,
    pub scope_kind: String,
    #[serde(default)]
    pub scope_key: String,
    pub target_kind: String,
    /// `{"valor": "claude", "rol"?: "designer", "tipo"?: "diseno", "hasta"?: unix}`.
    pub value: Value,
    #[serde(default)]
    pub reason: String,
}

impl Fijacion {
    fn valor(&self) -> Option<&str> { self.value.get("valor").and_then(Value::as_str) }
    fn aplica(&self, rol: &str, tipo: &str) -> bool {
        let campo = |k: &str, v: &str| self.value.get(k).and_then(Value::as_str).is_none_or(|x| x == v);
        campo("rol", rol) && campo("tipo", tipo)
    }
    fn rango(&self) -> usize { SCOPES.iter().position(|s| *s == self.scope_kind).unwrap_or(SCOPES.len()) }
}

/// Fijaciones activas ya filtradas al contexto del encargo y ordenadas de más a
/// menos específica.
#[derive(Clone, Debug, Default)]
pub struct Fijaciones(pub Vec<Fijacion>);

impl Fijaciones {
    pub fn new(mut v: Vec<Fijacion>) -> Self {
        v.sort_by_key(Fijacion::rango);
        Self(v)
    }
    fn primera(&self, kind: &str, rol: &str, tipo: &str) -> Option<&Fijacion> {
        self.0.iter().find(|f| f.target_kind == kind && f.aplica(rol, tipo))
    }
    pub fn proveedor_para(&self, rol: &str, tipo: &str) -> Option<String> {
        self.primera("proveedor", rol, tipo).and_then(|f| f.valor()).map(str::to_owned)
    }
    pub fn esfuerzo_para(&self, rol: &str, tipo: &str) -> Option<&'static str> {
        match self.primera("esfuerzo", rol, tipo)?.valor()? { "low" => Some("low"), "medium" => Some("medium"), "high" | "max" => Some("high"), _ => None }
    }
    pub fn proveedores_vetados(&self) -> Vec<String> {
        self.0.iter().filter(|f| f.target_kind == "veto_proveedor").filter_map(|f| f.valor().map(str::to_owned)).collect()
    }
    pub fn skills_vetadas(&self) -> Vec<String> {
        self.0.iter().filter(|f| f.target_kind == "veto_skill").filter_map(|f| f.valor().map(str::to_owned)).collect()
    }
    /// Exploración T1 autorizada y vigente para el proyecto (§11.3). H3 no explora:
    /// la fijación se valida y se muestra, pero Jev aún no usa exploración.
    pub fn exploracion(&self, ahora: i64) -> bool {
        self.0.iter().any(|f| f.target_kind == "exploracion" && f.value.get("hasta").and_then(Value::as_i64).is_none_or(|h| h > ahora))
    }
}

/// Carga las fijaciones activas que alcanzan a un encargo.
pub fn cargar(conn: &Connection, project: &str, objetivo: Option<&str>, encargo: Option<&str>) -> rusqlite::Result<Fijaciones> {
    let mut stmt = conn.prepare(
        "SELECT pin_id, scope_kind, scope_key, target_kind, value_json, reason FROM jev_pins
         WHERE active = 1 AND (scope_kind = 'global'
            OR (scope_kind = 'project' AND scope_key = ?1)
            OR (scope_kind = 'objective' AND scope_key = ?2)
            OR (scope_kind = 'encargo' AND scope_key = ?3))
         ORDER BY created_at, pin_id")?;
    let v = stmt.query_map(params![project, objetivo.unwrap_or("\u{0}"), encargo.unwrap_or("\u{0}")], |r| {
        let raw: String = r.get(4)?;
        Ok(Fijacion { pin_id: r.get(0)?, scope_kind: r.get(1)?, scope_key: r.get(2)?, target_kind: r.get(3)?,
            value: serde_json::from_str(&raw).unwrap_or(Value::Null), reason: r.get(5)? })
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Fijaciones::new(v))
}

/// Crea una fijación. Solo la llama una acción explícita del usuario (UI o comando).
pub fn fijar(conn: &Connection, f: &Fijacion) -> Result<String, String> {
    if !KINDS.contains(&f.target_kind.as_str()) { return Err(format!("tipo de fijación desconocido: {}", f.target_kind)); }
    if !SCOPES.contains(&f.scope_kind.as_str()) { return Err(format!("ámbito desconocido: {}", f.scope_kind)); }
    if (f.scope_kind == "global") != f.scope_key.is_empty() { return Err("el ámbito global no lleva clave y el resto sí".into()); }
    if f.target_kind != "exploracion" && f.valor().is_none() { return Err("la fijación necesita `valor`".into()); }
    if f.target_kind == "exploracion" && f.scope_kind != "project" { return Err("la exploración se autoriza por proyecto".into()); }
    let id = if f.pin_id.is_empty() { format!("pin-{}", uuid::Uuid::new_v4()) } else { f.pin_id.clone() };
    conn.execute("INSERT INTO jev_pins (pin_id, scope_kind, scope_key, target_kind, value_json, reason) VALUES (?1,?2,?3,?4,?5,?6)",
        params![id, f.scope_kind, f.scope_key, f.target_kind, f.value.to_string(), f.reason]).map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn levantar(conn: &Connection, pin_id: &str) -> rusqlite::Result<bool> {
    Ok(conn.execute("UPDATE jev_pins SET active = 0, updated_at = unixepoch() WHERE pin_id = ?1 AND active = 1", [pin_id])? == 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pin(scope: &str, key: &str, kind: &str, value: Value) -> Fijacion {
        Fijacion { scope_kind: scope.into(), scope_key: key.into(), target_kind: kind.into(), value, ..Default::default() }
    }

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE jev_pins (pin_id TEXT PRIMARY KEY, schema_version INTEGER NOT NULL DEFAULT 1,
            scope_kind TEXT NOT NULL CHECK (scope_kind IN ('global','project','objective','encargo')), scope_key TEXT NOT NULL DEFAULT '',
            target_kind TEXT NOT NULL, value_json TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()));").unwrap();
        c
    }

    #[test]
    fn el_ambito_mas_especifico_gana_y_respeta_rol_y_tipo() {
        let c = conn();
        fijar(&c, &pin("global", "", "proveedor", json!({"valor": "codex"}))).unwrap();
        fijar(&c, &pin("project", "/p", "proveedor", json!({"valor": "claude", "tipo": "diseno"}))).unwrap();
        fijar(&c, &pin("project", "/otro", "proveedor", json!({"valor": "agy"}))).unwrap();
        fijar(&c, &pin("project", "/p", "veto_proveedor", json!({"valor": "agy"}))).unwrap();
        let f = cargar(&c, "/p", None, None).unwrap();
        assert_eq!(f.proveedor_para("designer", "diseno").as_deref(), Some("claude"));
        assert_eq!(f.proveedor_para("builder", "correccion").as_deref(), Some("codex"));
        assert_eq!(f.proveedores_vetados(), vec!["agy".to_string()]);
        let id = fijar(&c, &pin("encargo", "e1", "proveedor", json!({"valor": "opencode"}))).unwrap();
        assert_eq!(cargar(&c, "/p", None, Some("e1")).unwrap().proveedor_para("designer", "diseno").as_deref(), Some("opencode"));
        assert!(levantar(&c, &id).unwrap());
        assert!(!levantar(&c, &id).unwrap());
        assert_eq!(cargar(&c, "/p", None, Some("e1")).unwrap().proveedor_para("designer", "diseno").as_deref(), Some("claude"));
    }

    #[test]
    fn valida_tipo_ambito_y_exploracion() {
        let c = conn();
        assert!(fijar(&c, &pin("global", "", "inventado", json!({"valor": "x"}))).is_err());
        assert!(fijar(&c, &pin("global", "/p", "proveedor", json!({"valor": "x"}))).is_err());
        assert!(fijar(&c, &pin("global", "", "exploracion", json!({}))).is_err());
        fijar(&c, &pin("project", "/p", "exploracion", json!({"hasta": 2_000}))).unwrap();
        let f = cargar(&c, "/p", None, None).unwrap();
        assert!(f.exploracion(1_000));
        assert!(!f.exploracion(3_000), "una autorización caducada no permite explorar");
        assert!(!cargar(&c, "/q", None, None).unwrap().exploracion(1_000));
    }
}
