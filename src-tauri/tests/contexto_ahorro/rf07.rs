//! RF-07 / CA-06 (v4.1): evidencia ejecutable de contexto mínimo y ahorro medido.
//!
//! Se compila como prueba de la biblioteca (incluida con `#[path]` desde
//! `context_economy.rs`) porque `contexto`, `context_economy`, `capabilities` y
//! `jev` son módulos privados del crate. Cargo no la descubre como test de
//! integración propio: está en un subdirectorio sin `main.rs`.
//!
//! Sin proveedores, red, `$HOME` ni base real: SQLite en memoria y repositorios
//! de ensayo temporales. Los tokens de estas pruebas son **estimaciones**
//! (`bytes ÷ 4`); los tokens observados solo existen en `task_runs` cuando un
//! proveedor informa su uso, y aquí no hay ninguno.
//!
//! `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib rf07 -- --nocapture`
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use serde_json::Value;

use crate::context_economy::{compact_history, create_compaction, list_compactions, HistoryTurn};
use crate::contexto::{listar_manifiestos, sistema, sistema_texto, Manifiesto, Segmento, Sesion, METODO_TOKENS};
use crate::skills::Role;

const BANCO: &str = include_str!("../orquestacion/banco/encargos.json");

struct Repo(PathBuf);
impl Repo {
    fn new(tag: &str, markers: &[&str]) -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-rf07-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for m in markers {
            let p = dir.join(m);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "").unwrap();
        }
        Self(dir)
    }
    fn path(&self) -> &str { self.0.to_str().unwrap() }
}
impl Drop for Repo {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

fn db() -> Connection { crate::db::open(Path::new(":memory:")).unwrap() }

fn estimado(text: &str) -> usize { text.len() / 4 }

// ------------------------------------------------------------------ manifiesto

fn manifiesto(skill: &str) -> Manifiesto {
    let mut m = Manifiesto::nuevo("claude");
    m.entrega = "system+first_user".into();
    m.agregar("system", &sistema("claude", Sesion::Directa, "A"));
    m.agregar("first_user", &[
        Segmento::new("S4:rol", "resources/roles/senior.md", "## Rol\nsenior\n"),
        Segmento::new("S5:implement", "resources/skills/implement", skill),
        Segmento::new("S7:tipo", "encargo", "Tipo de trabajo: correccion.\n"),
    ]);
    m
}

#[test]
fn rf07_manifest_hash_is_independent_of_run_project_and_time_and_isolates_the_changed_segment() {
    let conn = db();
    let a = manifiesto("cuerpo v1");
    // Mismo contenido guardado en ejecuciones y proyectos distintos: misma huella total.
    a.guardar(&conn, 1, "/repo/a").unwrap();
    manifiesto("cuerpo v1").guardar(&conn, 2, "/repo/b").unwrap();
    let h: Vec<String> = conn.prepare("SELECT hash_total FROM context_manifests ORDER BY run_id").unwrap()
        .query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
    assert_eq!(h, [a.hash_total(), a.hash_total()]);

    // Un único segmento cambiado: cambia la huella total y solo ese segmento.
    let b = manifiesto("cuerpo v2");
    assert_ne!(a.hash_total(), b.hash_total());
    let cambiados: Vec<&str> = a.segmentos.iter().zip(&b.segmentos).filter(|(x, y)| x.sha256 != y.sha256).map(|(x, _)| x.id.as_str()).collect();
    assert_eq!(cambiados, ["S5:implement"]);

    // El orden, el canal de entrega y los nativos forman parte de la huella.
    let mut reordenado = Manifiesto::nuevo("claude");
    reordenado.agregar("system", &sistema("claude", Sesion::Directa, "A"));
    reordenado.agregar("first_user", &[a_seg(&a, 5), a_seg(&a, 4), a_seg(&a, 6)]);
    assert_ne!(reordenado.hash_total(), a.hash_total());
    let mut nativo = manifiesto("cuerpo v1");
    nativo.nativos = vec!["AGENTS.md".into()];
    assert_ne!(nativo.hash_total(), a.hash_total());
    let mut otro_canal = Manifiesto::nuevo("claude");
    otro_canal.agregar("system", &sistema("claude", Sesion::Directa, "A"));
    otro_canal.agregar("vigente", &[a_seg(&a, 4), a_seg(&a, 5), a_seg(&a, 6)]);
    assert_ne!(otro_canal.hash_total(), a.hash_total());
}

/// Reconstruye el segmento `i` del manifiesto `cuerpo v1` (solo para reordenar).
fn a_seg(m: &Manifiesto, i: usize) -> Segmento {
    let e = &m.segmentos[i - 1];
    let texto = match e.id.as_str() {
        "S4:rol" => "## Rol\nsenior\n",
        "S5:implement" => "cuerpo v1",
        _ => "Tipo de trabajo: correccion.\n",
    };
    let s = Segmento::new(e.id.clone(), e.fuente.clone(), texto);
    assert_eq!(s.sha256(), e.sha256);
    s
}

#[test]
fn rf07_manifest_tokens_are_labelled_as_estimates_and_never_as_observed_usage() {
    let conn = db();
    let m = manifiesto("cuerpo v1");
    m.guardar(&conn, 7, "/repo/a").unwrap();
    let rows = listar_manifiestos(&conn, "/repo/a", 10).unwrap();
    let segs: Value = serde_json::from_str(&rows[0].segments_json).unwrap();
    for s in segs.as_array().unwrap() {
        assert_eq!(s["tokens_metodo"], METODO_TOKENS, "segmento sin etiqueta de estimación: {s}");
    }
    assert!(METODO_TOKENS.starts_with("estimado"));
    assert_eq!(rows[0].tokens_total as usize, m.tokens_total());

    // Consumo observado: solo `task_runs` (uso informado por el proveedor). Sin
    // turno real es NULL (desconocido), nunca 0 ni el estimado del manifiesto.
    conn.execute("INSERT INTO task_runs(id,session_id,scope,project,provider,started_ms,retry,outcome) VALUES(7,NULL,'rf07','/repo/a','claude',0,0,'completed')", []).unwrap();
    let (est, obs): (i64, Option<i64>) = conn.query_row(
        "SELECT m.tokens_total, r.input_tokens FROM context_manifests m JOIN task_runs r ON r.id = m.run_id WHERE m.run_id = 7",
        [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert!(est > 0);
    assert_eq!(obs, None);
}

// ------------------------------------------------------------------ compactación

#[test]
fn rf07_compaction_counts_characters_not_utf8_bytes() {
    let turns = vec![
        HistoryTurn { role: "user".into(), text: "Diseña la migración: año, señal, corazón".into(), is_tool_log: false },
        HistoryTurn { role: "assistant".into(), text: "Hecho: ñandú".into(), is_tool_log: false },
    ];
    let (_, out, orig, comp) = compact_history(&turns, "Conserva la ñ", 1);
    let raw: String = turns.iter().map(|t| format!("{}:{}\n", t.role, t.text)).collect();
    assert_eq!(orig, raw.chars().count());
    assert_eq!(comp, out.chars().count());
}

#[test]
fn rf07_compaction_is_deterministic_and_keeps_criteria_and_recent_turns_verbatim() {
    let log = "warning: unused variable `x` in filigranas::runtime::pool ".repeat(12);
    let turns = vec![
        HistoryTurn { role: "user".into(), text: "Encargo inicial".into(), is_tool_log: false },
        HistoryTurn { role: "tool".into(), text: log.clone(), is_tool_log: true },
        HistoryTurn { role: "tool".into(), text: log, is_tool_log: true },
        HistoryTurn { role: "user".into(), text: "Último mensaje con requisito: no tocar migraciones".into(), is_tool_log: false },
    ];
    let a = compact_history(&turns, "cargo test paths\nNo romper el semáforo macOS", 1);
    assert_eq!(a, compact_history(&turns, "cargo test paths\nNo romper el semáforo macOS", 1));
    assert!(a.1.contains("cargo test paths\nNo romper el semáforo macOS"));
    assert!(a.1.contains("[user] Último mensaje con requisito: no tocar migraciones"));
    assert!(a.1.contains("[Ref log:") && a.1.contains("1 bloques redundantes omitidos"));
    assert!(a.3 < a.2);
}

// ------------------------------------------------------------------ banco comparable

#[derive(Debug, PartialEq)]
struct Fila {
    id: String,
    tipo: String,
    base: usize,
    minimo: usize,
    skills: Vec<&'static str>,
}

/// Historial sintético determinista del encargo: el texto, un plan, el mismo log
/// de compilación tres veces y el recordatorio del criterio al final.
fn historial(texto: &str, criterio: &str) -> Vec<HistoryTurn> {
    let log = format!("[{criterio}] INFO compilando y ejecutando la batería del encargo… ").repeat(8);
    let t = |role: &str, text: String, is_tool_log| HistoryTurn { role: role.into(), text, is_tool_log };
    vec![
        t("user", texto.into(), false),
        t("assistant", format!("Plan: leer el código afectado, aplicar el cambio mínimo y comprobar «{criterio}»."), false),
        t("tool", log.clone(), true),
        t("tool", log.clone(), true),
        t("tool", log, true),
        t("assistant", "Cambio aplicado; falta la verificación final.".into(), false),
        t("user", format!("Recuerda: el criterio de aceptación es «{criterio}»."), false),
    ]
}

fn banco() -> Vec<Fila> {
    let banco: Value = serde_json::from_str(BANCO).unwrap();
    let conn = db();
    let skills: Vec<&str> = crate::skills::instruction_sources().into_iter().map(|(n, _, _)| n).collect();
    let mut filas = Vec::new();
    for e in banco["encargos"].as_array().unwrap() {
        let s = |k: &str| e[k].as_str().unwrap().to_owned();
        let (id, tipo, texto, criterio) = (s("id"), s("tipo"), s("texto"), s("criterio"));
        let markers: Vec<&str> = banco["huellas"][e["huella"].as_str().unwrap()].as_array().unwrap().iter().map(|m| m.as_str().unwrap()).collect();
        let repo = Repo::new(&id, &markers);
        // El fixture describe al builder: `xcode` indica si la skill llega a él
        // (mismo criterio que `capabilities::oa_banco`).
        let role = Role::Senior;
        let sistema = sistema_texto("claude", Sesion::Directa, "A");

        // Contexto mínimo: skills que el registro asigna al rol y la huella.
        let elegidas = crate::skills::methods(&conn, repo.path(), role, None).unwrap();
        // Base sin selectividad: todas las skills asignadas en un proyecto gemelo.
        let gemelo = format!("{}-base", repo.path());
        for name in &skills {
            conn.execute("INSERT OR REPLACE INTO skill_assignments(scope,role,skill,enabled) VALUES(?1,?2,?3,1)", params![gemelo, role.key(), name]).unwrap();
        }
        let todas = crate::skills::methods(&conn, &gemelo, role, None).unwrap();
        assert_eq!(todas.len(), skills.len());

        let turns = historial(&texto, &criterio);
        let raw: String = turns.iter().map(|t| format!("{}:{}\n", t.role, t.text)).collect();
        let requisitos = format!("Encargo {id}: {texto}\nCriterio de aceptación: {criterio}");
        let (_, compacto, _, _) = compact_history(&turns, &requisitos, 2);

        // Calidad: requisitos íntegros, últimos turnos intactos, políticas y skill
        // xcode solo donde el banco la espera.
        assert!(compacto.contains(&requisitos), "{id}: requisitos perdidos");
        assert!(compacto.contains(&format!("Recuerda: el criterio de aceptación es «{criterio}».")), "{id}: turno reciente perdido");
        assert!(sistema.contains("Precedencia:"), "{id}: políticas ausentes");
        let nombres: Vec<&'static str> = elegidas.iter().map(|(n, _)| *n).collect();
        assert_eq!(nombres.contains(&"xcode"), e["xcode"].as_bool().unwrap(), "{id}: selección de xcode");

        let cuerpo = |m: &[(&str, String)]| m.iter().map(|(_, b)| b.as_str()).collect::<String>();
        let base = estimado(&format!("{sistema}{}{raw}", cuerpo(&todas)));
        let minimo = estimado(&format!("{sistema}{}{compacto}", cuerpo(&elegidas)));
        filas.push(Fila { id, tipo, base, minimo, skills: nombres });
    }
    filas
}

#[test]
fn rf07_bench_minimal_context_is_smaller_than_baseline_without_losing_requirements() {
    let filas = banco();
    assert_eq!(filas.len(), 24);
    assert_eq!(filas, banco(), "el banco debe ser determinista");
    println!("| Encargo | Tipo | Skills elegidas | Base (estimado) | Mínimo (estimado) | Reducción | Observado |");
    println!("|---|---|---|---:|---:|---:|---|");
    let (mut base, mut minimo) = (0, 0);
    for f in &filas {
        assert!(f.minimo < f.base, "{}: el contexto mínimo no reduce la entrada", f.id);
        base += f.base;
        minimo += f.minimo;
        println!("| {} | {} | {} | {} | {} | {}% | no observado |", f.id, f.tipo,
            if f.skills.is_empty() { "—".into() } else { f.skills.join(", ") }, f.base, f.minimo, (f.base - f.minimo) * 100 / f.base);
    }
    println!("| **Total** | | | {base} | {minimo} | {}% | no observado |", (base - minimo) * 100 / base);
    println!("Método: {METODO_TOKENS}; consumo observado de proveedor: ninguno (sin turnos reales).");
}

// ------------------------------------------------------------------ aislamiento entre proyectos

fn nota(conn: &Connection, project: &str, kind: &str, title: &str, body: &str, regla: bool) {
    conn.execute("INSERT INTO brain_entries (project, kind, title, body, source, share, regla) VALUES (?1,?2,?3,?4,'rf07 2026-12-13',1,?5)",
        params![project, kind, title, body, regla]).unwrap();
}

fn turno(conn: &Connection, project: &str, role: Role, text: &str) -> (String, i64) {
    let s = crate::db::create_session(conn, project, "claude", &format!("prov-{}", uuid::Uuid::new_v4()), &["sesión"]).unwrap();
    crate::skills::assign_session(conn, s.id, role).unwrap();
    let s = crate::db::session(conn, s.id).unwrap().unwrap();
    conn.execute("INSERT INTO task_runs(session_id,scope,project,provider,started_ms,retry,outcome) VALUES(?1,?2,?3,'claude',0,0,'running')",
        params![s.id, format!("session:{}", s.id), project]).unwrap();
    let run = conn.last_insert_rowid();
    (crate::capabilities::prepare(conn, None, None, project, &s, run, text.into()).unwrap(), run)
}

#[test]
fn rf07_project_b_brain_skills_compactions_and_manifests_never_reach_project_a() {
    let a = Repo::new("a", &["Cargo.toml", "package.json"]);
    let b = Repo::new("b", &["Package.swift"]);
    let (pa, pb) = (a.path().to_owned(), b.path().to_owned());
    let mut conn = db();
    for p in [&pa, &pb] {
        crate::db::set_setting(&conn, &format!("{}:{p}", crate::jev::orquestacion::FLAG), "on").unwrap();
    }
    // Brain: reglas aprobadas, decisiones y preferencias de cada proyecto.
    nota(&conn, &pa, "constraint", "REGLA-A tests", "Todo cambio del login lleva test", true);
    nota(&conn, &pb, "constraint", "SECRETO-B regla login", "Usa el llavero del cliente B para el login", true);
    nota(&conn, &pb, "decision", "SECRETO-B decisión login", "El login de B usa OAuth propio", false);
    nota(&conn, &pb, "preference", "SECRETO-B preferencia", "Commits en inglés", false);
    // Skills: asignación explícita solo en B.
    conn.execute("INSERT INTO skill_assignments(scope,role,skill,enabled) VALUES(?1,'senior','github-flow',1)", [&pb]).unwrap();
    // Compactaciones con el mismo ámbito en ambos proyectos.
    let turns = |marca: &str| vec![HistoryTurn { role: "user".into(), text: format!("{marca} historial del login"), is_tool_log: false }];
    let cb = create_compaction(&mut conn, &pb, "session:1", &turns("SECRETO-B"), "SECRETO-B criterio", 0).unwrap();
    let ca = create_compaction(&mut conn, &pa, "session:1", &turns("A"), "criterio A", 0).unwrap();
    assert_eq!((ca.version, cb.version), (1, 1), "la versión es por proyecto");

    let encargo = "Corrige el bug del login con tests";
    let (out_b, run_b) = turno(&conn, &pb, Role::Senior, encargo);
    let (out_a, run_a) = turno(&conn, &pa, Role::Senior, encargo);

    // Control positivo: B sí recibe lo suyo.
    assert!(out_b.contains("SECRETO-B regla login"), "control: la regla de B no llega a B");
    assert!(out_b.contains("- github-flow:") && out_b.contains("- xcode:"));
    // A no recibe nada de B.
    assert!(out_a.contains("REGLA-A tests"));
    assert!(!out_a.contains("SECRETO-B"), "fuga de Brain de B en A");
    assert!(!out_a.contains("- github-flow:") && !out_a.contains("- xcode:"), "fuga de skills de B en A");

    // Manifiestos: cada proyecto lista solo los suyos y sin segmentos de B.
    let ma = listar_manifiestos(&conn, &pa, 50).unwrap();
    assert_eq!(ma.iter().map(|m| m.run_id).collect::<Vec<_>>(), [Some(run_a)]);
    assert!(!ma[0].segments_json.contains("S5:github-flow") && !ma[0].segments_json.contains("S5:xcode"));
    let mb = listar_manifiestos(&conn, &pb, 50).unwrap();
    assert_eq!(mb.iter().map(|m| m.run_id).collect::<Vec<_>>(), [Some(run_b)]);
    assert!(mb[0].segments_json.contains("S5:github-flow"));
    assert!(listar_manifiestos(&conn, &format!("{pa}-otro"), 50).unwrap().is_empty());

    // Compactaciones: el mismo ámbito no cruza proyectos, ni por prefijo.
    let la = list_compactions(&conn, &pa, Some("session:1")).unwrap();
    assert_eq!(la.iter().map(|c| c.id).collect::<Vec<_>>(), [ca.id]);
    assert!(la.iter().all(|c| !c.summary_text.contains("SECRETO-B") && !c.criteria_preserved.contains("SECRETO-B")));
    assert!(list_compactions(&conn, &pa[..pa.len() - 1], None).unwrap().is_empty());

    // Recuperación de Brain directa: tampoco por búsqueda de texto.
    let k = crate::jev::conocimiento::contexto(&conn, &pa, "llavero OAuth login cliente", 2_000);
    let ids: Vec<String> = k.reglas.iter().chain(&k.contexto).map(|i| i.titulo.clone()).collect();
    assert!(ids.iter().all(|t| !t.contains("SECRETO-B")), "{ids:?}");
}
