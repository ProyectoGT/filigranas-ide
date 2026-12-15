//! LAR-09: correlación exacta de CI por SHA completo y PR, sin pánicos ante datos de GitHub
//! no confiables, y aislamiento A/B de los intentos de autofix. Sin red ni `gh` real.
use std::panic::{catch_unwind, AssertUnwindSafe};

use serde_json::json;

use super::*;

const FULL: &str = "abcdef0123456789abcdef0123456789abcdef01";

fn failing_pr(head: &str) -> Value {
    json!({
        "state": "OPEN",
        "headRefName": "feat/ci",
        "baseRefName": "main",
        "headRefOid": head,
        "statusCheckRollup": [{ "name": "cargo test", "status": "COMPLETED", "conclusion": "FAILURE" }]
    })
}

#[test]
fn lar09_a_non_hex_or_partial_head_never_panics_nor_enables_autofix() {
    for head in ["ñññññññññ", "1111222233334444", "abc", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", "abcdef01 abcdef0123456789abcdef0123456789"] {
        let diag = catch_unwind(AssertUnwindSafe(|| diagnose_pr_snapshot("o/r", 7, &failing_pr(head), &HashMap::new())))
            .unwrap_or_else(|_| panic!("diagnose_pr_snapshot entró en pánico con headRefOid {head:?}"))
            .unwrap();
        assert!(!diag.autofix_eligible, "{head:?} habilitó autofix sin SHA completo");
        assert_eq!(diag.overall_state, "unknown", "{head:?}");
        assert_eq!(diag.head_sha, "", "{head:?} no es un SHA correlacionable");
    }
    // El SHA completo se normaliza a minúsculas y sí se correlaciona.
    let diag = diagnose_pr_snapshot("o/r", 7, &failing_pr(&FULL.to_ascii_uppercase()), &HashMap::new()).unwrap();
    assert_eq!((diag.head_sha.as_str(), diag.overall_state.as_str(), diag.autofix_eligible), (FULL, "failed_code", true));
}

#[test]
fn lar09_sha_ci_queries_require_a_full_sha_before_running_gh() {
    let missing = std::env::temp_dir().join(format!("filigranas-v41-ci-{}", uuid::Uuid::new_v4()));
    for sha in ["abcdef1", "abcdef0123456789", "ñ", "", "HEAD", "../../etc"] {
        let error = fetch_sha_ci_diagnosis(&missing, sha).unwrap_err();
        assert_eq!(error, "SHA de commit no válido para consultar CI", "{sha:?}");
    }
    assert!(!missing.exists());
}

#[test]
fn lar09_stale_attempts_are_scoped_to_project_and_pr_and_ignore_sha_case() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    for (project, pr, sha) in [("/a", 42, FULL), ("/a", 42, "1111111111111111111111111111111111111111"), ("/b", 42, "1111111111111111111111111111111111111111"), ("/a", 43, "1111111111111111111111111111111111111111")] {
        conn.execute(
            "INSERT INTO pr_autofix_attempts(project, pr_number, head_sha, failure_signature, attempt_no, status)
             VALUES(?1, ?2, ?3, 'sig', 1, 'running')",
            rusqlite::params![project, pr, sha],
        )
        .unwrap();
    }
    // Mismo commit en mayúsculas: solo el intento antiguo de A/#42 queda obsoleto.
    assert_eq!(mark_stale_attempts(&conn, "/a", 42, &FULL.to_ascii_uppercase()).unwrap(), 1);
    let states: Vec<(String, i64, String)> = conn
        .prepare("SELECT project, pr_number, status FROM pr_autofix_attempts ORDER BY id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    assert_eq!(states, vec![
        ("/a".into(), 42, "running".into()),
        ("/a".into(), 42, "stale".into()),
        ("/b".into(), 42, "running".into()),
        ("/a".into(), 43, "running".into()),
    ]);
    // Un SHA no válido nunca invalida intentos.
    assert_eq!(mark_stale_attempts(&conn, "/a", 43, "ñ").unwrap(), 0);
    drop(conn);
}
