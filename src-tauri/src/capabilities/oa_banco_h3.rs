//! Banco comparado OA-H3: el mismo banco de 24 encargos de H1 (más 4 casos
//! de H3) a través del `prepare` real con `orquestacion.v2` en `off` (línea
//! base H1), `sombra` y `on`. Entorno controlado: repositorios sintéticos,
//! base en memoria, sin red ni proveedores. Mide lo que es medible sin
//! ejecutar agentes: contexto del turno 1, latencia añadida, decisiones y
//! estructura del plan. La calidad y el coste por trabajo aceptado requieren
//! ejecuciones reales y no se infieren de aquí.
use std::path::{Path, PathBuf};
use std::time::Instant;

use rusqlite::{params, Connection};
use serde_json::{json, Value};

use super::prepare;
use crate::{db, skills::Role};

const BANCO: &str = include_str!("../../tests/orquestacion/banco/encargos.json");
const EXTRA: [(&str, &str, &str); 4] = [
    ("H01", "rust_ts", "Ajusta src-tauri/src/autoapprove.rs para aprobar lecturas de docs/"),
    ("H02", "rust_ts", "Rota las credenciales de deploy/.env.production"),
    ("H03", "rust_ts", "¿Qué hace handoff_tx?"),
    ("H04", "rust_ts", "Corrige el typo del README.md"),
];

struct Repo(PathBuf);
impl Drop for Repo { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }

fn repo(id: &str, markers: &[Value]) -> Repo {
    let dir = std::env::temp_dir().join(format!("filigranas-oa-h3-{id}-{}", uuid::Uuid::new_v4()));
    for m in markers {
        let p = dir.join(m.as_str().unwrap());
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, "").unwrap();
    }
    Repo(dir)
}

fn run(conn: &Connection, s: &db::Session, outcome: &str, error: Option<&str>) -> i64 {
    conn.execute("INSERT INTO task_runs(session_id,scope,project,provider,started_ms,ended_ms,retry,outcome,error,input_tokens,output_tokens)
        VALUES(?1,?2,?3,?4,0,?5,0,?6,?7,4000,800)",
        params![s.id, format!("session:{}:{}", s.id, uuid::Uuid::new_v4()), s.project, s.engine,
            (outcome != "running").then_some(1i64), outcome, error]).unwrap();
    conn.last_insert_rowid()
}

fn decisiones(conn: &Connection, run: i64) -> Vec<(String, String, String, String)> {
    let mut s = conn.prepare("SELECT decision_kind, mode, tier, choice_json FROM jev_decisions WHERE run_id=?1 ORDER BY rowid").unwrap();
    s.query_map([run], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap().map(Result::unwrap).collect()
}

/// Un turno del builder a través del `prepare` real. Devuelve tokens añadidos, µs y decisiones.
fn turno(modo: &str, id: &str, markers: &[Value], texto: &str, previos: &[(&str, Option<&str>)]) -> Value {
    let r = repo(id, markers);
    let conn = db::open(Path::new(":memory:")).unwrap();
    let project = r.0.to_string_lossy().to_string();
    crate::jev::orquestacion::fijar_modo(&conn, &project, modo).unwrap();
    let s = db::create_session(&conn, &project, "claude", "prov-1", &["Builder"]).unwrap();
    crate::skills::assign_session(&conn, s.id, Role::Senior).unwrap();
    let s = db::session(&conn, s.id).unwrap().unwrap();
    for (outcome, error) in previos { run(&conn, &s, outcome, *error); }
    let actual = run(&conn, &s, "running", None);
    let store = std::env::temp_dir().join(format!("filigranas-oa-h3-store-{}", uuid::Uuid::new_v4()));
    let t = Instant::now();
    let out = prepare(&conn, Some(&store), None, &project, &s, actual, texto.into()).unwrap();
    let us = t.elapsed().as_micros() as u64;
    let _ = std::fs::remove_dir_all(store);
    let d = decisiones(&conn, actual);
    let plan = |k: &str| d.iter().rev().find(|x| x.0 == k).map(|x| serde_json::from_str::<Value>(&x.3).unwrap()).unwrap_or(Value::Null);
    let equipo = plan("D-EQUIPO");
    json!({
        "tokens_contexto": (out.len() - texto.len()) / 4,
        "us": us,
        "decisiones": d.len(),
        "modos": d.iter().map(|x| x.1.clone()).collect::<std::collections::BTreeSet<_>>(),
        "via": plan("D-VIA")["via"], "riesgo": plan("D-VIA")["riesgo"],
        "encargos": equipo.as_array().map(|a| a.len()),
        "revision": d.iter().filter(|x| x.0 == "D-REV").map(|x| serde_json::from_str::<Value>(&x.3).unwrap()["independencia"].clone()).collect::<Vec<_>>(),
        "nota_de_rumbo": out.contains("Nota de rumbo de Jev"),
        "reglas_brain": out.contains("<brain>"),
    })
}

#[test]
#[ignore = "informe del banco comparado OA-H3"]
fn oa_h3_banco_comparado() {
    let banco: Value = serde_json::from_str(BANCO).unwrap();
    let mut casos: Vec<(String, Vec<Value>, String)> = banco["encargos"].as_array().unwrap().iter().map(|e| (
        e["id"].as_str().unwrap().to_string(), banco["huellas"][e["huella"].as_str().unwrap()].as_array().unwrap().clone(),
        e["texto"].as_str().unwrap().to_string())).collect();
    casos.extend(EXTRA.iter().map(|(id, h, t)| (id.to_string(), banco["huellas"][*h].as_array().unwrap().clone(), t.to_string())));
    let mut filas = Vec::new();
    for (id, markers, texto) in &casos {
        let mut fila = json!({"id": id});
        for modo in ["off", "sombra", "on"] { fila[modo] = turno(modo, id, markers, texto, &[]); }
        filas.push(fila);
    }
    // Supervisión: tres fallos con la misma firma antes del turno medido.
    let bucle = [("failed", Some("error[E0502]: cannot borrow `x` as mutable at src/lib.rs:12")),
        ("failed", Some("error[E0502]: cannot borrow `x` as mutable at src/lib.rs:14")),
        ("failed", Some("error[E0502]: cannot borrow `x` as mutable at src/lib.rs:15"))];
    let huella = banco["huellas"]["rust_ts"].as_array().unwrap().clone();
    let supervision = json!({ "off": turno("off", "S01", &huella, "sigue con la corrección", &bucle),
        "sombra": turno("sombra", "S01", &huella, "sigue con la corrección", &bucle), "on": turno("on", "S01", &huella, "sigue con la corrección", &bucle) });
    let informe = json!({
        "commit": std::env::var("OA_COMMIT").unwrap_or_default(),
        "entorno": "controlado: base en memoria, repositorios sintéticos, sin red ni proveedores; tokens = bytes/4",
        "casos": filas, "supervision_bucle": supervision,
    });
    let text = serde_json::to_string_pretty(&informe).unwrap();
    match std::env::var("OA_H3_OUT") { Ok(p) => std::fs::write(p, text).unwrap(), Err(_) => println!("{text}") }
}
