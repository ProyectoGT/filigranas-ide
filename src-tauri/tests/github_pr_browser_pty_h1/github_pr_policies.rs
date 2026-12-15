//! LAR-09 / RF-18 / CA-08 / H1: redacción ampliada de logs de CI, límites y
//! correlación estricta de reejecuciones y validación de entradas de PR.
//! Sin red ni `gh`: el ejecutor es falso y el reloj se inyecta.

use std::cell::RefCell;
use std::sync::Mutex;

use serde_json::json;

use super::*;

#[test]
fn redact_log_cubre_bearer_suelto_token_y_password() {
    let log = "inicio\n\
        curl --oauth2-bearer x Bearer abcdefgh12345678\n\
        export token=s3cr3tvalue\n\
        DB password=hunter22 conectado\n\
        clonando https://bot:pat123@github.com/o/r.git\n\
        error: test failed\n";
    let (redacted, truncated) = redact_log(log, 4096);
    assert!(!truncated);
    for leaked in ["abcdefgh12345678", "s3cr3tvalue", "hunter22", "pat123"] {
        assert!(!redacted.contains(leaked), "se filtra «{leaked}»:\n{redacted}");
    }
    assert!(redacted.contains("inicio"));
    assert!(redacted.contains("error: test failed"));
    assert_eq!(redacted.matches("[línea redactada por seguridad]").count(), 4);
}

#[test]
fn los_errores_de_la_api_tambien_quedan_redactados() {
    let e = super::super::api::classify_cli_error("HTTP 500: fallo con password=hunter22 y token=abcdef12");
    let msg = e.user_message();
    assert!(!msg.contains("hunter22") && !msg.contains("abcdef12"), "{msg}");
}

fn run_view(id: u64, slug: &str, status: &str, conclusion: &str) -> String {
    json!({
        "databaseId": id,
        "status": status,
        "conclusion": conclusion,
        "url": format!("https://github.com/{slug}/actions/runs/{id}"),
    })
    .to_string()
}

struct FakeGh {
    calls: RefCell<Vec<Vec<String>>>,
    view: String,
}

impl FakeGh {
    fn new(view: String) -> Self {
        Self { calls: RefCell::new(Vec::new()), view }
    }
    fn exec(&self, args: &[&str]) -> CmdResult<String> {
        self.calls.borrow_mut().push(args.iter().map(|s| s.to_string()).collect());
        match (args.first().copied(), args.get(1).copied()) {
            (Some("run"), Some("view")) => Ok(self.view.clone()),
            (Some("run"), Some("rerun")) => Ok("✓ reejecución solicitada\n".into()),
            _ => Err("orden inesperada".into()),
        }
    }
    fn reruns(&self) -> usize {
        self.calls.borrow().iter().filter(|c| c.get(1).map(String::as_str) == Some("rerun")).count()
    }
}

#[test]
fn reejecutar_valida_el_run_id_antes_de_llamar_a_gh() {
    let gh = FakeGh::new(run_view(0, "o/r", "completed", "failure"));
    let ledger = Mutex::new(RerunLedger::default());
    let exec = |a: &[&str]| gh.exec(a);
    for bad in [0u64, u64::MAX] {
        let e = rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", bad, false, 1_000).unwrap_err();
        assert!(e.starts_with("rerun_invalid_run"), "{e}");
    }
    assert!(gh.calls.borrow().is_empty(), "no se invoca gh con identificadores inválidos");
}

#[test]
fn reejecutar_exige_correlacion_estricta_con_el_repositorio() {
    let ledger = Mutex::new(RerunLedger::default());
    // `gh` devuelve otra ejecución (otro id) o la de otro repositorio.
    for view in [run_view(99, "o/r", "completed", "failure"), run_view(42, "otro/repo", "completed", "failure")] {
        let gh = FakeGh::new(view);
        let exec = |a: &[&str]| gh.exec(a);
        let e = rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 42, false, 1_000).unwrap_err();
        assert!(e.starts_with("rerun_run_mismatch"), "{e}");
        assert_eq!(gh.reruns(), 0);
    }
    // La vista previa siempre va acotada a `--repo <slug>`.
    let gh = FakeGh::new(run_view(42, "o/r", "completed", "failure"));
    let exec = |a: &[&str]| gh.exec(a);
    rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 42, true, 1_000).unwrap();
    for call in gh.calls.borrow().iter() {
        let pos = call.iter().position(|a| a == "--repo").expect("toda llamada lleva --repo");
        assert_eq!(call[pos + 1], "o/r");
    }
    assert_eq!(gh.reruns(), 1);
}

#[test]
fn reejecutar_rechaza_ejecuciones_en_curso_y_failed_sin_fallos() {
    let ledger = Mutex::new(RerunLedger::default());
    let gh = FakeGh::new(run_view(5, "o/r", "in_progress", ""));
    let exec = |a: &[&str]| gh.exec(a);
    let e = rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 5, false, 1_000).unwrap_err();
    assert!(e.starts_with("rerun_run_active"), "{e}");
    let gh = FakeGh::new(run_view(6, "o/r", "completed", "success"));
    let exec = |a: &[&str]| gh.exec(a);
    let e = rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 6, true, 1_000).unwrap_err();
    assert!(e.starts_with("rerun_nothing_failed"), "{e}");
    assert_eq!(gh.reruns(), 0);
}

#[test]
fn reejecutar_respeta_espaciado_cupo_por_run_y_cupo_por_proyecto() {
    let ledger = Mutex::new(RerunLedger::default());
    let gh = FakeGh::new(run_view(7, "o/r", "completed", "failure"));
    let exec = |a: &[&str]| gh.exec(a);
    let t0 = 10_000;
    rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 7, false, t0).unwrap();
    // Demasiado pronto.
    let e = rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 7, false, t0 + 1).unwrap_err();
    assert!(e.starts_with("rerun_limit"), "{e}");
    let mut t = t0;
    for _ in 1..RERUN_MAX_PER_WINDOW {
        t += RERUN_MIN_SPACING_SECS;
        rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 7, false, t).unwrap();
    }
    t += RERUN_MIN_SPACING_SECS;
    let e = rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 7, false, t).unwrap_err();
    assert!(e.starts_with("rerun_limit"), "cupo por ejecución agotado: {e}");
    assert_eq!(gh.reruns(), RERUN_MAX_PER_WINDOW);
    // Pasada la ventana, vuelve a admitirse.
    rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 7, false, t0 + RERUN_WINDOW_SECS + 1).unwrap();

    // Aislamiento A/B: el cupo de un proyecto no consume el de otro y el
    // cupo agregado del proyecto limita la ráfaga sobre ejecuciones distintas.
    let ledger = Mutex::new(RerunLedger::default());
    let mut admitted = 0;
    for rid in 1..=(RERUN_PROJECT_MAX_PER_WINDOW as u64 + 3) {
        let gh = FakeGh::new(run_view(rid, "o/r", "completed", "failure"));
        let exec = |a: &[&str]| gh.exec(a);
        if rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", rid, false, t0).is_ok() {
            admitted += 1;
        }
    }
    assert_eq!(admitted, RERUN_PROJECT_MAX_PER_WINDOW);
    let gh = FakeGh::new(run_view(1, "o/r", "completed", "failure"));
    let exec = |a: &[&str]| gh.exec(a);
    rerun_checks_with_policy(&exec, &ledger, "/p/b", "o/r", 1, false, t0).expect("el proyecto B no comparte cupo con A");
}

#[test]
fn un_rerun_fallido_no_libera_cupo_pero_si_queda_registrado() {
    let ledger = Mutex::new(RerunLedger::default());
    let exec = |a: &[&str]| -> CmdResult<String> {
        match a.get(1).copied() {
            Some("view") => Ok(run_view(9, "o/r", "completed", "failure")),
            _ => Err("HTTP 502".into()),
        }
    };
    assert!(rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 9, false, 100).is_err());
    let e = rerun_checks_with_policy(&exec, &ledger, "/p/a", "o/r", 9, false, 101).unwrap_err();
    assert!(e.starts_with("rerun_limit"), "{e}");
}

#[test]
fn valida_entradas_de_comandos_de_pr() {
    assert!(valid_pr_number(0).is_err());
    assert!(valid_pr_number(u64::from(u32::MAX) + 1).is_err());
    assert_eq!(valid_pr_number(12), Ok(12));

    assert!(log_target(None, None).is_err());
    assert!(log_target(Some(1), Some(2)).is_err(), "jobId y runId a la vez son ambiguos");
    assert!(log_target(Some(0), None).is_err());
    assert!(log_target(None, Some(0)).is_err());
    assert_eq!(log_target(Some(3), None), Ok(LogTarget::Job(3)));
    assert_eq!(log_target(None, Some(4)), Ok(LogTarget::Run(4)));

    assert!(valid_comment_body("   ").is_err());
    assert!(valid_comment_body(&"x".repeat(MAX_COMMENT_CHARS + 1)).is_err());
    assert_eq!(valid_comment_body("  hola  "), Ok("hola".to_string()));

    assert_eq!(valid_reviewers(vec!["@ana".into(), " org/equipo ".into(), "".into()]), Ok(vec!["ana".to_string(), "org/equipo".to_string()]));
    for bad in ["--admin", "ana,bob", "a b", "-ana", &"a".repeat(40)] {
        assert!(valid_reviewers(vec![bad.to_string()]).is_err(), "revisor inválido aceptado: {bad}");
    }
    assert!(valid_reviewers(vec![]).is_err());
    assert!(valid_reviewers((0..16).map(|i| format!("u{i}")).collect()).is_err());
}
