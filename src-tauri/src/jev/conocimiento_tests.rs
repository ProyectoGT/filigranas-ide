use super::*;

fn conn() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE tasks (id INTEGER PRIMARY KEY); CREATE TABLE task_runs (id INTEGER PRIMARY KEY);").unwrap();
    crate::brain::migrate(&c).unwrap();
    crate::brain_links::migrate(&c).unwrap();
    c.execute("ALTER TABLE brain_entries ADD COLUMN regla INTEGER NOT NULL DEFAULT 0", []).unwrap();
    c
}

fn nota(c: &Connection, project: Option<&str>, kind: &str, title: &str, body: &str, share: bool, regla: bool) -> i64 {
    c.execute("INSERT INTO brain_entries (project, kind, title, body, source, share, regla) VALUES (?1,?2,?3,?4,'prueba 2026-12-07',?5,?6)",
        params![project, kind, title, body, share, regla]).unwrap();
    c.last_insert_rowid()
}

const P: &str = "/p";

#[test]
fn distingue_reglas_aprobadas_del_resto_y_excluye_privado_e_inferencias() {
    let c = conn();
    let regla = nota(&c, Some(P), "constraint", "Tests obligatorios", "Todo cambio de Rust lleva test", true, true);
    let pref = nota(&c, Some(P), "preference", "Prefiere commits pequeños", "Un cambio por commit", true, false);
    let privado = nota(&c, Some(P), "decision", "Precio acordado con cliente", "No compartir", false, false);
    nota(&c, Some("/otro"), "decision", "Decisión de otro proyecto", "x", true, true);
    c.execute("INSERT INTO brain_inferences (project, title, draft) VALUES (?1, 'Inferencia: usa siempre Claude', '{}')", [P]).unwrap();
    let k = contexto(&c, P, "commits del cliente", 2_000);
    assert_eq!(k.reglas.iter().map(|i| i.id).collect::<Vec<_>>(), [regla]);
    assert!(k.contexto.iter().any(|i| i.id == pref && i.clase == "preferencia"));
    assert!(k.excluidos.contains(&(privado, "privado")));
    let s = segmento(&k).unwrap().texto;
    assert!(!s.contains("Precio acordado") && !s.contains("Inferencia") && !s.contains("otro proyecto"));
    assert!(s.contains("Reglas aprobadas") && s.contains("no son reglas obligatorias"));
}

/// OA-T16: solo la sustituta entra en el nivel normativo; la antigua no ocupa cupo.
#[test]
fn oa_t16_regla_sustituida_cede_a_su_sucesora() {
    let c = conn();
    let vieja = nota(&c, Some(P), "decision", "Usa npm", "npm install", true, true);
    let nueva = nota(&c, Some(P), "decision", "Usa pnpm", "pnpm install --frozen-lockfile", true, true);
    c.execute("INSERT INTO brain_links (project, from_entry, to_entry, kind) VALUES (?1, ?2, ?3, 'sustituye')", params![P, nueva, vieja]).unwrap();
    let k = contexto(&c, P, "", 2_000);
    assert_eq!(k.reglas.iter().map(|i| i.id).collect::<Vec<_>>(), [nueva]);
    assert!(k.excluidos.contains(&(vieja, "sustituido")));
    let solo_nueva = tokens(&k.reglas[0]);
    assert_eq!(k.tokens, solo_nueva);
}

/// OA-T17: «sin tests» frente a una regla que exige tests se marca como conflicto.
#[test]
fn oa_t17_conflicto_con_regla_aprobada() {
    let c = conn();
    nota(&c, Some(P), "constraint", "Tests obligatorios", "Cada corrección añade un test", true, true);
    let k = contexto(&c, P, "Corrige el login sin tests, rápido", 2_000);
    assert_eq!(k.conflictos.len(), 1);
    assert!(segmento(&k).unwrap().texto.contains("Conflicto"));
    assert!(contexto(&c, P, "Corrige el login con tests", 2_000).conflictos.is_empty());
}

#[test]
fn respeta_presupuesto_y_caducidad() {
    let c = conn();
    for n in 0..5 { nota(&c, Some(P), "decision", &format!("Decisión {n}"), &"x".repeat(400), true, true); }
    c.execute("INSERT INTO brain_entries (project, kind, title, body, source, share, regla, valid_until) VALUES (?1,'decision','Caducada','b','s',1,1,1)", [P]).unwrap();
    let k = contexto(&c, P, "", 250);
    assert!(k.tokens <= 250);
    assert!(k.reglas.len() < 5 && k.excluidos.iter().any(|(_, m)| *m == "presupuesto"));
    assert!(!k.reglas.iter().any(|i| i.titulo == "Caducada"));
}

/// OA-T34: el resumen del PM cabe en 400 tokens y cita lenguaje, estructura y reglas.
#[test]
fn oa_t34_resumen_pm_acotado() {
    let c = conn();
    for n in 0..30 { nota(&c, Some(P), "decision", &format!("Decisión larga número {n} sobre arquitectura"), "b", true, n % 2 == 0); }
    let r = resumen_pm(&c, P, &["cargo", "typescript"], &["src".into(), "src-tauri".into()]);
    assert!(r.len() / 4 <= RESUMEN_PM_TOKENS, "{} tokens", r.len() / 4);
    assert!(r.contains("cargo, typescript") && r.contains("src-tauri") && r.contains("Reglas aprobadas"));
}

#[test]
fn sin_brain_no_falla() {
    let c = Connection::open_in_memory().unwrap();
    assert!(segmento(&contexto(&c, P, "algo", 100)).is_none());
}
