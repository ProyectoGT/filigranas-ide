//! CA-04 / CA-08 / H1: frontera de proyecto y límites de entrada en las esperas de cuota.
use std::path::Path;

use super::*;

fn conn() -> Connection {
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    set_policy(&conn, "/repo/a", "*", "wait_resume", 1).unwrap();
    conn
}

#[test]
fn h1_quota_waits_are_bounded_and_never_cross_projects() {
    let conn = conn();
    // B no tiene política: su valor efectivo es manual aunque A espere sola.
    assert_eq!(effective_policy(&conn, "/repo/b", "*").unwrap(), "manual");
    assert!(schedule_wait(&conn, "/repo/b", "session:1", "codex", QuotaReason::RateLimitTemp, 1, 3, 10, 0).unwrap_err().starts_with("quota_policy_manual"));
    let a = schedule_wait(&conn, "/repo/a", "session:1", "codex", QuotaReason::RateLimitTemp, 1, 3, 10, 0).unwrap();
    assert!(list_waits(&conn, Some("/repo/b")).unwrap().is_empty());
    assert_eq!(list_waits(&conn, Some("/repo/a")).unwrap().len(), 1);
    // El mismo ámbito en otro proyecto no se considera duplicado de A.
    set_policy(&conn, "/repo/b", "*", "wait_resume", 2).unwrap();
    schedule_wait(&conn, "/repo/b", "session:1", "codex", QuotaReason::RateLimitTemp, 1, 3, 10, 0).unwrap();
    assert_eq!(a.project, "/repo/a");

    // Límites de entrada: un ámbito o proveedor enorme o con controles no se guarda.
    let huge = "x".repeat(4096);
    for (scope, provider) in [(huge.as_str(), "codex"), ("session:9", huge.as_str()), ("session:9", ""), ("a\nb", "codex"), ("session:9", "co\u{0}dex")] {
        assert!(schedule_wait(&conn, "/repo/a", scope, provider, QuotaReason::RateLimitTemp, 1, 3, 10, 0).is_err(), "{:?}", (&scope[..scope.len().min(12)], &provider[..provider.len().min(12)]));
        assert!(set_policy(&conn, "/repo/a", scope, "wait_resume", 3).is_err() || scope == "session:9");
    }
    let stored: i64 = conn.query_row("SELECT count(*) FROM quota_waits WHERE length(scope)>256 OR length(provider)>256 OR provider=''", [], |r| r.get(0)).unwrap();
    assert_eq!(stored, 0);
}
