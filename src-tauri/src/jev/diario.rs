//! Diario de decisiones de Jev (especificación OA §8, paquete OA-H1.4).
//!
//! En H1 Jev **no decide nada nuevo**. El diario registra en `jev_decisions`
//! (migración v5) lo que decide el camino actual (`modo = observar`) y lo que
//! Jev habría decidido sin aplicarlo (`modo = sombra`). Un fallo al registrar
//! nunca interrumpe el turno: se informa por `stderr` y se sigue.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

/// Códigos del catálogo de decisiones (OA §8.1) que se registran en H1.
pub const KINDS: [&str; 4] = ["D-PROV", "D-PERF", "D-SKILL", "D-CTX"];
pub const TIERS: [&str; 3] = ["T0", "T1", "T2"];
pub const MODES: [&str; 2] = ["observar", "sombra"];

pub struct Decision<'a> {
    pub kind: &'a str,
    pub tier: &'a str,
    pub mode: &'a str,
    pub project: &'a str,
    pub run: Option<i64>,
    pub choice: Value,
    pub alternatives: Value,
    pub reason: String,
    pub evidence: Value,
    pub cost_tokens: i64,
    pub cost_ms: i64,
}

pub fn registrar(conn: &Connection, d: &Decision) -> rusqlite::Result<String> {
    debug_assert!(KINDS.contains(&d.kind) && TIERS.contains(&d.tier) && MODES.contains(&d.mode));
    let id = format!("dec_{}", uuid::Uuid::new_v4().simple());
    conn.execute(
        "INSERT INTO jev_decisions(decision_id,run_id,project,decision_kind,tier,mode,choice_json,alternatives,reason,evidence_json,cost_tokens,cost_ms)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
        params![id, d.run, d.project, d.kind, d.tier, d.mode, d.choice.to_string(), d.alternatives.to_string(),
            d.reason, d.evidence.to_string(), d.cost_tokens, d.cost_ms],
    )?;
    Ok(id)
}

/// Registra sin propagar el error: la observabilidad no puede romper la ejecución.
pub fn anotar(conn: &Connection, d: &Decision) -> Option<String> {
    match registrar(conn, d) {
        Ok(id) => Some(id),
        Err(error) => { eprintln!("[jev] no se pudo registrar {}: {error}", d.kind); None }
    }
}

pub fn project_of_run(conn: &Connection, run: i64) -> String {
    conn.query_row("SELECT project FROM task_runs WHERE id=?1", [run], |r| r.get(0)).optional().ok().flatten().unwrap_or_default()
}

pub fn project_of_session(conn: &Connection, session: i64) -> String {
    conn.query_row("SELECT project FROM sessions WHERE id=?1", [session], |r| r.get(0)).optional().ok().flatten().unwrap_or_default()
}

/// Escalón de una traza de enrutado: `jev` y `shadow` consultaron al asesor (T2).
pub fn tier_of(source: &str) -> &'static str {
    if matches!(source, "jev" | "shadow") { "T2" } else { "T0" }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn records_observed_and_shadow_decisions_and_never_breaks_the_caller() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let d = Decision { kind: "D-SKILL", tier: "T0", mode: "sombra", project: "/p", run: Some(7), choice: json!(["implement"]),
            alternatives: json!([]), reason: "prueba".into(), evidence: json!({"tipo": "correccion"}), cost_tokens: 0, cost_ms: 1 };
        let id = registrar(&conn, &d).unwrap();
        let (kind, mode, run): (String, String, i64) = conn.query_row("SELECT decision_kind,mode,run_id FROM jev_decisions WHERE decision_id=?1", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!((kind.as_str(), mode.as_str(), run), ("D-SKILL", "sombra", 7));
        conn.execute("DROP TABLE jev_decisions", []).unwrap();
        assert!(anotar(&conn, &d).is_none());
        assert_eq!(tier_of("jev"), "T2");
        assert_eq!(tier_of("local"), "T0");
    }
}
