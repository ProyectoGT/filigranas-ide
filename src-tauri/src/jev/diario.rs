//! Diario de decisiones de Jev (especificación OA §8, paquete OA-H1.4).
//!
//! En H1 Jev **no decide nada nuevo**. El diario registra en `jev_decisions`
//! (migración v5) lo que decide el camino actual (`modo = observar`) y lo que
//! Jev habría decidido sin aplicarlo (`modo = sombra`). Un fallo al registrar
//! nunca interrumpe el turno: se informa por `stderr` y se sigue.
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use tauri::AppHandle;

use crate::{err, workspace::project_path, CmdResult};

/// Catálogo de decisiones (OA §8.1). H1 registraba D-PROV/D-PERF/D-SKILL/D-CTX; H3, todo. H4 añade D-OPS (operaciones externas).
pub const KINDS: [&str; 15] = ["D-VIA", "D-REC", "D-EQUIPO", "D-ROL", "D-PROV", "D-PERF", "D-SKILL", "D-CTX", "D-PAR",
    "D-PRES", "D-REV", "D-SUP", "D-RELEVO", "D-OPT", "D-OPS"];
pub const TIERS: [&str; 3] = ["T0", "T1", "T2"];
/// `observar` (camino vigente), `sombra` (lo que Jev habría hecho), `proponer` y `actuar` (H3, `orquestacion.v2 = on`).
pub const MODES: [&str; 4] = ["observar", "sombra", "proponer", "actuar"];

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

/// Retención de `jev_decisions` (180 días, T-9) y `jev_signals` (30 días, T-4).
pub fn purgar(conn: &Connection, ahora_s: i64, dias_decisiones: i64, dias_senales: i64) {
    let corte_dec = ahora_s - dias_decisiones.max(1) * 86_400;
    let _ = conn.execute("DELETE FROM jev_decisions WHERE created_at < ?1", [corte_dec]);
    let corte_sig = ahora_s - dias_senales.max(1) * 86_400;
    let _ = conn.execute("DELETE FROM jev_signals WHERE created_at < ?1", [corte_sig]);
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

/// Fila tipada de solo lectura de `jev_decisions` (contrato H2 -> H3, sin activar autonomía H3).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecisionRecord {
    pub decision_id: String,
    pub run_id: Option<i64>,
    pub project: String,
    pub decision_kind: String,
    pub tier: String,
    pub mode: String,
    pub choice_json: String,
    pub alternatives: String,
    pub reason: String,
    pub evidence_json: String,
    pub cost_tokens: i64,
    pub cost_ms: i64,
    pub created_at: i64,
}

pub fn listar(conn: &Connection, project: &str, limit: usize) -> CmdResult<Vec<DecisionRecord>> {
    let cap = limit.clamp(1, 200) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT decision_id, run_id, project, decision_kind, tier, mode, choice_json, alternatives, reason, evidence_json, cost_tokens, cost_ms, created_at
             FROM jev_decisions WHERE project = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![project, cap], |r| {
            Ok(DecisionRecord {
                decision_id: r.get(0)?,
                run_id: r.get(1)?,
                project: r.get(2)?,
                decision_kind: r.get(3)?,
                tier: r.get(4)?,
                mode: r.get(5)?,
                choice_json: r.get(6)?,
                alternatives: r.get(7)?,
                reason: r.get(8)?,
                evidence_json: r.get(9)?,
                cost_tokens: r.get(10)?,
                cost_ms: r.get(11)?,
                created_at: r.get(12)?,
            })
        })
        .map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

/// H2 / Contrato de solo lectura para superficies H3 de Jev (Equipo / Pulso). No ejecuta ni cambia decisiones.
#[tauri::command]
pub async fn jev_decisions_list(app: AppHandle, project: String, limit: Option<usize>) -> CmdResult<Vec<DecisionRecord>> {
    let cap = limit.unwrap_or(50);
    crate::background_db_read(app, move |conn| {
        let path = project_path(conn, &project)?;
        listar(conn, &path, cap)
    })
    .await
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

    #[test]
    fn h2_listar_isolates_project_and_clamps_limit() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        for (proj, reason) in [("/p1", "uno"), ("/p1", "dos"), ("/p2", "otro")] {
            let d = Decision {
                kind: "D-SKILL",
                tier: "T0",
                mode: "observar",
                project: proj,
                run: None,
                choice: json!([]),
                alternatives: json!([]),
                reason: reason.into(),
                evidence: json!({}),
                cost_tokens: 0,
                cost_ms: 0,
            };
            registrar(&conn, &d).unwrap();
        }
        let rows = listar(&conn, "/p1", 10).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].reason, "dos");
        assert_eq!(rows[1].reason, "uno");
        let clamped = listar(&conn, "/p1", 0).unwrap();
        assert_eq!(clamped.len(), 1, "limit=0 se acota al mínimo 1");
    }
}
