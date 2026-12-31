//! RF-18 / LAR-CA-01..LAR-CA-10: casos de aceptación de la especificación v4.1
//! (commit de un agente, dos agentes, repetición, subconjunto staged, manual,
//! identidad desconocida, commit nativo, amend, squash, externo incumplidor,
//! redacción de secretos) y aislamiento A/B entre proyectos (CA-04).
//!
//! SQLite en memoria y repositorios Git temporales locales; sin red.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::*;
use crate::larry::{commit_attributed, Commit, Outcome, PlanTarget};

const CLAUDE: &str = "modelo-claude@example.com";
const CODEX: &str = "modelo-codex@example.com";

fn db() -> Mutex<Connection> {
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    for (provider, email) in [("claude", CLAUDE), ("codex", CODEX)] {
        save_identity(
            &conn,
            &Identity {
                provider: provider.into(),
                model_pattern: "*".into(),
                display_name: "{model}".into(),
                email: email.into(),
                enabled: true,
                is_default: false,
            },
        )
        .unwrap();
    }
    Mutex::new(conn)
}

fn repo(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-lar-ca-{name}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "humano@example.com"],
        &["config", "user.name", "Humano"],
        &["config", "commit.gpgsign", "false"],
    ] {
        git(&dir, args).unwrap();
    }
    std::fs::write(dir.join("a.rs"), "a\n").unwrap();
    std::fs::write(dir.join("b.rs"), "b\n").unwrap();
    git(&dir, &["add", "."]).unwrap();
    git(&dir, &["commit", "-qm", "inicio"]).unwrap();
    dir
}

fn key(dir: &Path) -> String {
    dir.to_string_lossy().into_owned()
}

fn prov(db: &Mutex<Connection>, dir: &Path, provider: &str, model: Option<&str>, files: &[&str]) {
    let input = ProvenanceInput {
        provider: provider.into(),
        model: model.map(str::to_string),
        session_id: Some("sesion-1".into()),
        task_id: Some("tarea-7".into()),
        run_id: Some("run-3".into()),
        files: files.iter().map(|f| f.to_string()).collect(),
    };
    record_provenance(&db.lock().unwrap(), "proyecto", &key(dir), &input).unwrap();
}

fn c(message: &str, files: &[&str]) -> Commit {
    Commit { message: message.into(), files: files.iter().map(|f| f.to_string()).collect() }
}

fn larry(db: &Mutex<Connection>, dir: &Path, commits: &[Commit], options: Option<CoauthorOptions>) -> Outcome {
    let a = LarryAttribution { db, project: "proyecto".into(), checkout: key(dir), options };
    commit_attributed(dir, &PlanTarget::capture(dir).unwrap(), commits, true, Some(&a), |_, _| Ok(())).unwrap()
}

fn head(dir: &Path) -> String {
    object_message(dir, "HEAD").unwrap()
}

fn verify(db: &Mutex<Connection>, dir: &Path, rev: &str) -> Verification {
    verify_commit(&db.lock().unwrap(), "proyecto", &key(dir), dir, rev).unwrap()
}

fn coauthor_lines(msg: &str) -> Vec<String> {
    msg.lines().filter(|l| l.starts_with("Co-authored-by:")).map(str::to_string).collect()
}

fn edit(dir: &Path, file: &str) {
    let path = dir.join(file);
    let mut text = std::fs::read_to_string(&path).unwrap_or_default();
    text.push_str("cambio\n");
    std::fs::write(path, text).unwrap();
}

#[test]
fn caso_01_commit_de_un_agente_con_trailer_y_objeto_verificado() {
    let db = db();
    let dir = repo("uno");
    edit(&dir, "a.rs");
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["a.rs"]);
    let out = larry(&db, &dir, &[c("fix: corrige a", &["a.rs"])], None);
    assert_eq!(out.stopped, None);
    assert!(out.notes.is_empty(), "{:?}", out.notes);
    assert_eq!(head(&dir), format!("fix: corrige a\n\nCo-authored-by: claude-opus-5-5 <{CLAUDE}>\n"));
    // Autor humano legítimo intacto.
    assert_eq!(crate::pr::value(&dir, &["log", "-1", "--format=%an <%ae>"]).unwrap(), "Humano <humano@example.com>");
    let v = verify(&db, &dir, "HEAD");
    assert_eq!((v.status.as_str(), v.mode.as_deref()), ("conforme", Some("ai")), "{v:?}");
    // La procedencia queda consumida: un cambio posterior no hereda el trailer.
    edit(&dir, "a.rs");
    let p = preview_for(&db.lock().unwrap(), "proyecto", &key(&dir), &["a.rs".into()], "fix: otra", "", false).unwrap();
    assert!(p.coauthors.is_empty() && p.needs_human_confirmation);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_02_dos_agentes_relevo_conserva_ambos_trailers() {
    let db = db();
    let dir = repo("dos");
    edit(&dir, "a.rs");
    edit(&dir, "b.rs");
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["a.rs"]);
    prov(&db, &dir, "codex", Some("gpt-5.5-codex"), &["a.rs", "b.rs"]);
    let out = larry(&db, &dir, &[c("feat: relevo", &["a.rs", "b.rs"])], None);
    assert_eq!(out.stopped, None);
    assert_eq!(
        coauthor_lines(&head(&dir)),
        vec![format!("Co-authored-by: claude-opus-5-5 <{CLAUDE}>"), format!("Co-authored-by: gpt-5.5-codex <{CODEX}>")]
    );
    assert_eq!(verify(&db, &dir, "HEAD").status, "conforme");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_03_repeticion_del_mismo_modelo_se_deduplica_sin_perder_trailers_previos() {
    let db = db();
    let dir = repo("repite");
    edit(&dir, "a.rs");
    edit(&dir, "b.rs");
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["a.rs"]);
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["a.rs", "b.rs"]);
    // El usuario ya escribió el mismo coautor (otro caso de correo), un
    // coautor humano previo y su sign-off.
    let msg = format!(
        "fix: dedup\n\nCuerpo.\n\nCo-authored-by: claude-opus-5-5 <{}>\nCo-authored-by: Ana <ana@example.com>\nSigned-off-by: Humano <humano@example.com>",
        CLAUDE.to_uppercase()
    );
    let out = larry(&db, &dir, &[c(&msg, &["a.rs", "b.rs"])], None);
    assert_eq!(out.stopped, None);
    let m = head(&dir);
    assert_eq!(coauthor_lines(&m).len(), 2, "{m}");
    assert!(m.contains("Co-authored-by: Ana <ana@example.com>") && m.contains("Signed-off-by: Humano <humano@example.com>"));
    assert!(m.contains("\n\nCuerpo.\n\n"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_04_subconjunto_staged_atribuible_a_un_solo_modelo() {
    let db = db();
    let dir = repo("subconjunto");
    edit(&dir, "a.rs");
    edit(&dir, "b.rs");
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["a.rs"]);
    prov(&db, &dir, "codex", Some("gpt-5.5-codex"), &["b.rs"]);
    git(&dir, &["add", "a.rs"]).unwrap();
    let staged = staged_files(&dir).unwrap();
    let p = preview_for(&db.lock().unwrap(), "proyecto", &key(&dir), &staged, "fix: a", "", false).unwrap();
    assert_eq!(p.coauthors.iter().map(|c| c.email.as_str()).collect::<Vec<_>>(), vec![CLAUDE]);
    assert!(!p.needs_human_confirmation, "{:?}", p.reasons);
    git(&dir, &["reset", "-q"]).unwrap();
    let out = larry(&db, &dir, &[c("fix: a", &["a.rs"]), c("fix: b", &["b.rs"])], None);
    assert_eq!(out.stopped, None);
    assert_eq!(coauthor_lines(&head(&dir)), vec![format!("Co-authored-by: gpt-5.5-codex <{CODEX}>")]);
    assert_eq!(coauthor_lines(&object_message(&dir, "HEAD~1").unwrap()), vec![format!("Co-authored-by: claude-opus-5-5 <{CLAUDE}>")]);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_05_commit_manual_sin_ia_no_fabrica_coautor() {
    let db = db();
    let dir = repo("manual");
    edit(&dir, "a.rs");
    let manual = Some(CoauthorOptions { manual_no_ai: true, human_confirmed: false });
    let out = larry(&db, &dir, &[c("docs: manual", &["a.rs"])], manual);
    assert_eq!(out.stopped, None);
    assert_eq!(head(&dir), "docs: manual\n");
    let v = verify(&db, &dir, "HEAD");
    assert_eq!((v.status.as_str(), v.mode.as_deref()), ("manual", Some("manual")));
    // Con procedencia de IA para lo preparado no puede declararse manual.
    edit(&dir, "b.rs");
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["b.rs"]);
    let out = larry(&db, &dir, &[c("docs: falso manual", &["b.rs"])], manual);
    assert!(out.created.is_empty());
    assert!(out.stopped.unwrap().contains("no puede registrarse como manual"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_06_identidad_desconocida_o_sin_procedencia_exige_confirmacion() {
    let db = db();
    let dir = repo("desconocida");
    edit(&dir, "a.rs");
    prov(&db, &dir, "opencode", None, &["a.rs"]);
    // El modelo no revelado queda marcado como desconocido, sin inventarlo.
    let known: (Option<String>, bool) = db
        .lock()
        .unwrap()
        .query_row("SELECT model, model_known FROM commit_provenance WHERE provider='opencode'", [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    assert_eq!(known, (None, false));
    let explicit = Some(CoauthorOptions::default());
    let out = larry(&db, &dir, &[c("fix: a", &["a.rs"])], explicit);
    assert!(out.created.is_empty());
    let why = out.stopped.unwrap();
    assert!(why.contains("confirmación humana") && why.contains("opencode/modelo desconocido"), "{why}");
    // Sin ninguna procedencia: tampoco se declara manual por defecto.
    edit(&dir, "b.rs");
    let p = preview_for(&db.lock().unwrap(), "proyecto", &key(&dir), &["b.rs".into()], "fix: b", "", false).unwrap();
    assert!(p.needs_human_confirmation && !p.manual_no_ai && p.coauthors.is_empty());
    assert_eq!(p.unattributed, vec!["b.rs".to_string()]);
    // Llamadores anteriores (sin opciones): se crea, pero queda pendiente.
    git(&dir, &["reset", "-q"]).unwrap();
    let out = larry(&db, &dir, &[c("fix: b", &["b.rs"])], None);
    assert_eq!(out.stopped, None);
    assert!(out.notes[0].contains("pendiente de confirmación humana"), "{:?}", out.notes);
    assert_eq!(head(&dir), "fix: b\n");
    assert_eq!(verify(&db, &dir, "HEAD").status, "pendiente");
    // Con confirmación humana explícita sí se crea, sin coautor inventado.
    let confirmed = Some(CoauthorOptions { manual_no_ai: false, human_confirmed: true });
    let out = larry(&db, &dir, &[c("fix: a", &["a.rs"])], confirmed);
    assert_eq!(out.stopped, None);
    assert!(coauthor_lines(&head(&dir)).is_empty());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_07_commit_nativo_de_proveedor_con_procedencia_es_conforme() {
    let db = db();
    let dir = repo("nativo");
    edit(&dir, "a.rs");
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["a.rs"]);
    git(&dir, &["add", "a.rs"]).unwrap();
    // El agente commitea por su cuenta (clave en otro formato de mayúsculas).
    let msg = format!("fix: nativo\n\nCo-Authored-By: claude-opus-5-5 <{CLAUDE}>");
    git(&dir, &["commit", "-qm", &msg]).unwrap();
    let v = verify(&db, &dir, "HEAD");
    assert_eq!((v.status.as_str(), v.mode.as_deref()), ("conforme", Some("native")), "{v:?}");
    // Queda registrado y la procedencia consumida.
    assert_eq!(verify(&db, &dir, "HEAD").mode.as_deref(), Some("native"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_08_amend_conserva_trailers_previos_y_signed_off_by() {
    let db = db();
    let dir = repo("amend");
    edit(&dir, "a.rs");
    prov(&db, &dir, "claude", Some("claude-opus-5-5"), &["a.rs"]);
    let msg = "fix: a\n\nSigned-off-by: Humano <humano@example.com>";
    assert_eq!(larry(&db, &dir, &[c(msg, &["a.rs"])], None).stopped, None);
    let old = head(&dir);
    // Codex amplía el commit: amend con trailers reconciliados.
    edit(&dir, "a.rs");
    git(&dir, &["add", "a.rs"]).unwrap();
    let new = format!("fix: a ampliado\n\nCo-authored-by: gpt-5.5-codex <{CODEX}>");
    let reconciled = reconcile_messages(&new, &[old]);
    git(&dir, &["commit", "-q", "--amend", "-m", &reconciled]).unwrap();
    let m = head(&dir);
    assert!(m.starts_with("fix: a ampliado\n\n"));
    assert!(m.contains(&format!("Co-authored-by: gpt-5.5-codex <{CODEX}>")));
    assert!(m.contains(&format!("Co-authored-by: claude-opus-5-5 <{CLAUDE}>")));
    assert!(m.contains("Signed-off-by: Humano <humano@example.com>"));
    assert!(verify_head_message(&dir, &reconciled).is_empty());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_09_squash_reconcilia_todas_las_contribuciones() {
    let dir = repo("squash");
    let messages = vec![
        format!("feat: uno\n\nCo-authored-by: claude-opus-5-5 <{CLAUDE}>"),
        format!("fix: dos\n\nCo-authored-by: gpt-5.5-codex <{CODEX}>\nSigned-off-by: Humano <humano@example.com>"),
        format!("fix: tres\n\nCo-authored-by: claude-opus-5-5 <{CLAUDE}>"),
    ];
    for (i, m) in messages.iter().enumerate() {
        std::fs::write(dir.join(format!("f{i}.rs")), "x\n").unwrap();
        git(&dir, &["add", "."]).unwrap();
        git(&dir, &["commit", "-qm", m]).unwrap();
    }
    git(&dir, &["reset", "-q", "--soft", "HEAD~3"]).unwrap();
    let squashed = reconcile_messages("feat: todo junto", &messages);
    git(&dir, &["commit", "-qm", &squashed]).unwrap();
    let m = head(&dir);
    assert_eq!(coauthor_lines(&m).len(), 2, "{m}");
    assert!(m.contains("Signed-off-by: Humano <humano@example.com>"));
    assert!(verify_head_message(&dir, &squashed).is_empty());
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_10_commit_externo_incumplidor_se_marca_sin_inventar_modelo() {
    let db = db();
    let dir = repo("externo");
    edit(&dir, "a.rs");
    git(&dir, &["commit", "-qam", "fix: desde terminal"]).unwrap();
    let v = verify(&db, &dir, "HEAD");
    assert_eq!(v.status, "incumple");
    assert!(v.mode.is_none() && v.coauthors.is_empty());
    assert!(v.issues.iter().any(|i| i.contains("no se inventa un modelo")), "{v:?}");
    let rows: i64 = db.lock().unwrap().query_row("SELECT COUNT(*) FROM commit_attribution", [], |r| r.get(0)).unwrap();
    assert_eq!(rows, 0);
    // Un trailer sin procedencia tampoco es atribución verificable.
    edit(&dir, "b.rs");
    git(&dir, &["commit", "-qam", &format!("fix: b\n\nCo-authored-by: claude-opus-5-5 <{CLAUDE}>")]).unwrap();
    assert_eq!(verify(&db, &dir, "HEAD").status, "incumple");
    // Trailer mal formado o correo de marcador: incumple.
    edit(&dir, "b.rs");
    git(&dir, &["commit", "-qam", "fix: c\n\nCo-authored-by: Modelo <configura-claude@coautoria.invalid>"]).unwrap();
    assert!(verify(&db, &dir, "HEAD").issues.iter().any(|i| i.contains("marcador")));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn caso_11_redaccion_de_secretos_prompts_y_rutas_personales() {
    let token = format!("ghp_{}", "A1b2C3d4E5f6G7h8I9j0K1");
    let text = format!(
        "fix: usa {token}\nAuthorization: Bearer abcDEF123456ghiJKL\npassword=hunter22secret\nverlo en /Users/alguien/proyecto/a.rs\nPrompt: haz esto en privado\n-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----\nrenueva el token: ahora caduca"
    );
    let (clean, kinds) = scrub(&text);
    for leaked in [token.as_str(), "abcDEF123456ghiJKL", "hunter22secret", "/Users/alguien", "haz esto", "AAAA"] {
        assert!(!clean.contains(leaked), "{leaked} en {clean}");
    }
    assert!(clean.contains("renueva el token: ahora caduca"), "sin falsos positivos: {clean}");
    assert_eq!(kinds.len(), 5, "{kinds:?}");
    // La procedencia rechaza secretos, rutas absolutas o fuera del repo.
    let db = db();
    let conn = db.lock().unwrap();
    let mut input = ProvenanceInput { provider: "claude".into(), files: vec!["a.rs".into()], ..Default::default() };
    input.session_id = Some(token.clone());
    assert!(record_provenance(&conn, "p", "c", &input).unwrap_err().contains("sensibles"));
    input.session_id = None;
    for bad in ["/Users/alguien/a.rs", "../fuera.rs", "~/a.rs", "C:\\x.rs", "a/../../b"] {
        input.files = vec![bad.into()];
        assert!(record_provenance(&conn, "p", "c", &input).is_err(), "{bad}");
    }
    // Jev/TypeSafe solo seleccionan: nunca son coautores.
    input.files = vec!["a.rs".into()];
    input.provider = "Jev".into();
    assert!(record_provenance(&conn, "p", "c", &input).unwrap_err().contains("efectivos"));
    // La vista previa redacta y lo explica; Larry no commitea un secreto.
    let p = preview_for(&conn, "p", "c", &["a.rs".into()], &format!("fix: {token}"), "", false).unwrap();
    assert!(!p.message.contains(&token) && p.reasons.iter().any(|r| r.contains("token de acceso")));
    drop(conn);
    let dir = repo("secreto");
    edit(&dir, "a.rs");
    let out = larry(&db, &dir, &[c(&format!("fix: {token}"), &["a.rs"])], None);
    assert!(out.created.is_empty() && out.stopped.unwrap().contains("token de acceso"));
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn ca_04_aislamiento_entre_proyectos_y_checkouts() {
    let db = db();
    let a = repo("proyecto-a");
    let b = repo("proyecto-b");
    prov(&db, &a, "claude", Some("claude-opus-5-5"), &["a.rs"]);
    let conn = db.lock().unwrap();
    let in_b = preview_for(&conn, "proyecto", &key(&b), &["a.rs".into()], "fix: a", "", false).unwrap();
    assert!(in_b.coauthors.is_empty() && in_b.unattributed == vec!["a.rs".to_string()]);
    let other_project = preview_for(&conn, "otro", &key(&a), &["a.rs".into()], "fix: a", "", false).unwrap();
    assert!(other_project.coauthors.is_empty());
    let in_a = preview_for(&conn, "proyecto", &key(&a), &["a.rs".into()], "fix: a", "", false).unwrap();
    assert_eq!(in_a.coauthors.len(), 1);
    drop(conn);
    std::fs::remove_dir_all(&a).unwrap();
    std::fs::remove_dir_all(&b).unwrap();
}

#[test]
fn identidades_por_defecto_son_marcadores_configurables() {
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    let defaults = identities(&conn).unwrap();
    assert_eq!(defaults.len(), 2);
    assert!(defaults.iter().all(|i| !i.enabled && i.is_default && i.email.ends_with(".invalid")));
    // No se activa un marcador sin correo autorizado (DEC-05).
    let mut placeholder = defaults[0].clone();
    placeholder.enabled = true;
    assert!(save_identity(&conn, &placeholder).unwrap_err().contains("DEC-05"));
    // Patrón más específico gana; el desactivado no se usa para atribuir.
    for (pattern, email, enabled) in [("*", "general@example.com", true), ("claude-opus-*", "opus@example.com", true), ("claude-opus-5-5", "exacto@example.com", false)] {
        let id = Identity { provider: "claude".into(), model_pattern: pattern.into(), display_name: "{model}".into(), email: email.into(), enabled, is_default: false };
        save_identity(&conn, &id).unwrap();
    }
    assert_eq!(resolve(&conn, "claude", Some("claude-opus-4")).unwrap().unwrap().email, "opus@example.com");
    assert!(!resolve(&conn, "claude", Some("claude-opus-5-5")).unwrap().unwrap().enabled);
    assert_eq!(resolve(&conn, "claude", None).unwrap().unwrap().email, "general@example.com");
    for bad in [("jev", "*", "x@example.com"), ("claude", "a*b", "x@example.com"), ("claude", "*", "no-es-correo")] {
        let id = Identity { provider: bad.0.into(), model_pattern: bad.1.into(), display_name: "X".into(), email: bad.2.into(), enabled: false, is_default: false };
        assert!(save_identity(&conn, &id).is_err(), "{bad:?}");
    }
    reset_identities(&conn).unwrap();
    assert_eq!(identities(&conn).unwrap(), defaults);
}

#[test]
fn reconciliacion_y_formato_de_trailers() {
    let msg = merge_trailers("feat: x\n\ncuerpo\n", [(TRAILER.to_string(), format!("M <{CLAUDE}>"))]);
    assert_eq!(msg, format!("feat: x\n\ncuerpo\n\nCo-authored-by: M <{CLAUDE}>\n"));
    // Un asunto «tipo: algo» no se confunde con un trailer.
    assert!(parse_message("fix: algo").trailers.is_empty());
    assert_eq!(validate_outgoing("fix: x\n\nCo-authored-by: Sin correo").len(), 1);
    assert_eq!(delivery_reconcile_trailers("fix: x".into(), vec!["fix: y\n\nSigned-off-by: H <h@example.com>".into()]).unwrap(), "fix: x\n\nSigned-off-by: H <h@example.com>\n");
}

#[cfg(unix)]
#[test]
fn lar_ca_06_hook_gestionado_con_consentimiento_y_sin_sobrescribir() {
    let dir = repo("hook");
    let path = dir.join(".git/hooks/commit-msg");
    let out = install_hook(&dir, false).unwrap();
    assert!(!out.installed && !path.exists());
    let out = install_hook(&dir, true).unwrap();
    assert!(out.installed, "{out:?}");
    assert!(install_hook(&dir, true).unwrap().detail.contains("ya estaba"));
    edit(&dir, "a.rs");
    let err = git(&dir, &["commit", "-qam", "fix: x\n\nCo-authored-by: Sin correo"]).unwrap_err();
    assert!(err.contains("mal formado"), "{err}");
    let token = format!("ghp_{}", "A1b2C3d4E5f6G7h8I9j0K1");
    assert!(git(&dir, &["commit", "-qam", &format!("fix: {token}")]).unwrap_err().contains("secreto"));
    git(&dir, &["commit", "-qam", &format!("fix: x\n\nCo-authored-by: M <{CLAUDE}>")]).unwrap();
    // Un hook ajeno existente nunca se sobrescribe.
    let other = repo("hook-ajeno");
    let own = other.join(".git/hooks/commit-msg");
    std::fs::write(&own, "#!/bin/sh\nexit 0\n").unwrap();
    let out = install_hook(&other, true).unwrap();
    assert!(!out.installed && out.detail.contains("no se sobrescribe"));
    assert_eq!(std::fs::read_to_string(&own).unwrap(), "#!/bin/sh\nexit 0\n");
    std::fs::remove_dir_all(&dir).unwrap();
    std::fs::remove_dir_all(&other).unwrap();
}
