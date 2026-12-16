//! RF-24 / CA-04 / CA-08 / H1: reservas y reconciliación de automatizaciones (`automation.rs`).
//! Enlazado con `#[cfg(test)] #[path]` desde el módulo auditado.
use super::*;

fn req(project: &str, incident: &str, kind: &str, target: &str) -> ReserveRequest {
    ReserveRequest {
        project: project.into(),
        incident_key: incident.into(),
        objective: Some("PR #172 CI".into()),
        policy: Some("manual".into()),
        kind: kind.into(),
        provider: "github".into(),
        target_key: target.into(),
        head_sha: Some("0123456789abcdef0123456789abcdef01234567".into()),
        intent_json: r#"{"op":"autofix"}"#.into(),
    }
}

type Mutate = Box<dyn Fn(&mut ReserveRequest)>;

fn mem() -> Connection {
    db::open(std::path::Path::new(":memory:")).unwrap()
}

#[test]
fn idempotent_operation_never_matches_a_different_intent_by_prefix() {
    let mut conn = mem();
    let first = OperationRef { encargo_id: 7, operation: "github.push", intent: "abc123ff" };
    let a = reserve_operation(&mut conn, req("/repo/a", "inc", "repair", "t1"), "/repo/a", &first).unwrap();
    reconcile_action(&conn, a.id, "running", None).unwrap();
    reconcile_action(&conn, a.id, "succeeded", None).unwrap();
    // La misma intención devuelve la misma acción (idempotencia real).
    let again = reserve_operation(&mut conn, req("/repo/a", "inc", "repair", "t1"), "/repo/a", &first).unwrap();
    assert_eq!(again.id, a.id);
    // Una intención distinta que es prefijo de la anterior debe reservar otra acción.
    let prefix = OperationRef { encargo_id: 7, operation: "github.push", intent: "abc" };
    let b = reserve_operation(&mut conn, req("/repo/a", "inc", "repair", "t1"), "/repo/a", &prefix).unwrap();
    assert_ne!(b.id, a.id, "una intención distinta reutilizó el efecto de otra por prefijo");
}

#[test]
fn invalid_kind_is_rejected_as_such_and_not_reported_as_busy_target() {
    let mut conn = mem();
    let op = OperationRef { encargo_id: 1, operation: "x", intent: "i" };
    let err = reserve_operation(&mut conn, req("/repo/a", "inc", "merge", "t"), "/repo/a", &op).unwrap_err();
    assert!(!err.starts_with("automation_target_busy"), "error engañoso: {err}");
    assert!(err.contains("tipo de acción"), "{err}");
}

#[test]
fn reservation_fields_are_bounded_and_free_of_control_characters() {
    let mut conn = mem();
    let cases: Vec<(&str, Mutate)> = vec![
        ("incident", Box::new(|r| r.incident_key = "i".repeat(10_000))),
        ("incident-nul", Box::new(|r| r.incident_key = "inc\0oculto".into())),
        ("provider", Box::new(|r| r.provider = "p".repeat(1_000))),
        ("target", Box::new(|r| r.target_key = "t".repeat(100_000))),
        ("target-ctrl", Box::new(|r| r.target_key = "zona\r\nX-Inject: 1".into())),
        ("sha-long", Box::new(|r| r.head_sha = Some("a".repeat(4096)))),
        ("sha-ctrl", Box::new(|r| r.head_sha = Some("abc\u{7}".into()))),
        ("sha-empty", Box::new(|r| r.head_sha = Some(" ".into()))),
        ("intent", Box::new(|r| r.intent_json = format!("\"{}\"", "x".repeat(MAX_INTENT + 1)))),
        ("objective", Box::new(|r| r.objective = Some("o".repeat(100_000)))),
        ("policy", Box::new(|r| r.policy = Some("auto; DROP".into()))),
    ];
    for (name, mutate) in cases {
        let mut r = req("/repo/a", "inc-bounds", "repair", "t-bounds");
        mutate(&mut r);
        let result = reserve_action(&mut conn, r, "/repo/a");
        assert!(result.is_err(), "campo {name} sin límite aceptado");
    }
    let st = status(&conn, None).unwrap();
    assert!(st.roots.is_empty(), "un rechazo no debe dejar incidentes creados");
}

#[test]
fn observed_summary_and_revocation_reason_are_bounded() {
    let mut conn = mem();
    let a = reserve_action(&mut conn, req("/repo/a", "inc", "repair", "t"), "/repo/a").unwrap();
    let huge = "ñ".repeat(MAX_OBSERVED * 4);
    let a = reconcile_action(&conn, a.id, "failed", Some(&huge)).unwrap();
    let observed = a.observed.unwrap();
    assert!(observed.chars().count() <= MAX_OBSERVED, "resumen observado sin límite: {}", observed.len());
    assert!(revoke_scope(&conn, "target", "t", &"r".repeat(100_000)).is_err());
    assert!(revoke_scope(&conn, "target", &"t".repeat(100_000), "ok").is_err());
}

#[test]
fn project_a_and_b_with_the_same_incident_key_stay_isolated() {
    let mut conn = mem();
    let a = reserve_action(&mut conn, req("/repo/a", "pr-1", "repair", "a:pr-1"), "/repo/a").unwrap();
    let b = reserve_action(&mut conn, req("/repo/b", "pr-1", "repair", "b:pr-1"), "/repo/b").unwrap();
    assert_ne!(a.root_id, b.root_id);
    assert!(cancel_incident(&mut conn, "/repo/a", "pr-1").unwrap());
    assert_eq!(read_action(&conn, a.id).unwrap().status, "cancelled");
    assert_eq!(read_action(&conn, b.id).unwrap().status, "reserved", "cancelar A no puede tocar B");
    let only_b = status(&conn, Some("/repo/b")).unwrap();
    assert_eq!(only_b.roots.len(), 1);
    assert_eq!(only_b.roots[0].project, "/repo/b");
    // B sigue operativo y su presupuesto es propio.
    reconcile_action(&conn, b.id, "running", None).unwrap();
    assert!(reserve_action(&mut conn, req("/repo/a", "pr-1", "repair", "a:pr-1b"), "/repo/a")
        .unwrap_err()
        .starts_with("automation_incident_cancelled"));
}

#[test]
fn operation_budget_cannot_be_rearmed_and_terminal_states_are_final() {
    let mut conn = mem();
    for n in 0..MAX_ATTEMPTS_PER_OPERATION {
        let op = OperationRef { encargo_id: 9, operation: "ci.fix", intent: &format!("intent{n}") };
        let mut r = req("/repo/a", &format!("inc-{n}"), "external_mutation", &format!("t{n}"));
        r.head_sha = Some(format!("{n:040x}"));
        let a = reserve_operation(&mut conn, r, "/repo/a", &op).unwrap();
        reconcile_action(&conn, a.id, "failed", None).unwrap();
        for denied in ["running", "cancelled", "succeeded"] {
            assert!(reconcile_action(&conn, a.id, denied, None).is_err(), "failed -> {denied}");
        }
    }
    let op = OperationRef { encargo_id: 9, operation: "ci.fix", intent: "nuevo-sha" };
    let err = reserve_operation(&mut conn, req("/repo/a", "inc-x", "external_mutation", "tx"), "/repo/a", &op).unwrap_err();
    assert!(err.starts_with("automation_budget_exhausted"), "{err}");
}
