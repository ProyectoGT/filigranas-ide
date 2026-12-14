//! CA-04 / CA-08 / H1: el alcance de un envelope de delegación (`allowedPaths`) queda dentro
//! del proyecto y acotado, y un valor guardado corrupto falla cerrado en lugar de leerse como
//! «sin rutas» en silencio.
use super::*;

fn envelope(paths: Option<Vec<String>>) -> CreateEnvelopeInput {
    CreateEnvelopeInput {
        project: "/tmp/h1".into(), workspace_key: None, revision_id: 0, task_id: None,
        role: "implementer".into(), read_only: None, checkout_path: "/tmp/h1".into(),
        base_sha: Some("abc1234".into()), risk_profile: None, user_instruction: "Spike".into(),
        allowed_paths: paths, automation_root_id: None, allow_unapproved_spike: Some(true),
        idempotency_key: None, actor_kind: Some("user".into()), actor_id: None,
    }
}

fn revision(conn: &Connection) -> i64 {
    crate::engineering::create_revision(conn, "/tmp/h1", crate::engineering::CreateRevisionInput {
        project: "/tmp/h1".into(), intent: "Núcleo".into(), risk_profile: Some("standard".into()), ..Default::default()
    }).unwrap().id
}

#[test]
fn h1_envelope_allowed_paths_stay_inside_the_project_and_are_bounded() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let rev = revision(&conn);
    let make = |paths: Vec<&str>| create_delegation_envelope(&conn, "/tmp/h1", CreateEnvelopeInput {
        revision_id: rev, ..envelope(Some(paths.into_iter().map(str::to_owned).collect()))
    });
    let long = "a".repeat(2048);
    for bad in [vec!["../../etc/passwd"], vec!["/etc/passwd"], vec!["src/../../x"], vec![""], vec!["src\n/x"], vec![long.as_str()], vec!["C:\\Windows"], vec!["~/.ssh"]] {
        assert!(make(bad.clone()).is_err(), "{:?}", bad.iter().map(|p| &p[..p.len().min(16)]).collect::<Vec<_>>());
    }
    let many: Vec<String> = (0..1000).map(|i| format!("src/{i}.rs")).collect();
    assert!(make(many.iter().map(String::as_str).collect()).is_err(), "más de 256 rutas");
    let ok = make(vec!["src/auth.rs", "./docs/x.md", "tests"]).unwrap();
    assert_eq!(ok.allowed_paths, ["src/auth.rs", "docs/x.md", "tests"]);
    let none = create_delegation_envelope(&conn, "/tmp/h1", CreateEnvelopeInput { revision_id: rev, ..envelope(None) }).unwrap();
    assert!(none.allowed_paths.is_empty());
}

#[test]
fn h1_a_corrupt_envelope_scope_fails_closed() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let rev = revision(&conn);
    let env = create_delegation_envelope(&conn, "/tmp/h1", CreateEnvelopeInput { revision_id: rev, ..envelope(Some(vec!["src/a.rs".into()])) }).unwrap();
    for corrupt in ["{no es json", "\"src/a.rs\"", "[1,2]", "null"] {
        conn.execute("UPDATE engineering_envelopes SET allowed_paths_json=?2 WHERE id=?1", rusqlite::params![env.id, corrupt]).unwrap();
        assert!(read_envelope(&conn, env.id).is_err(), "{corrupt}");
        assert!(update_envelope_status(&conn, "/tmp/h1", env.id, "cancelled").is_err(), "{corrupt}");
    }
    // Otro proyecto nunca cambia el envelope de A.
    conn.execute("UPDATE engineering_envelopes SET allowed_paths_json='[]' WHERE id=?1", [env.id]).unwrap();
    assert!(update_envelope_status(&conn, "/tmp/otro", env.id, "cancelled").is_err());
}
