//! RF-05 / RF-25 / CA-04: hallazgos de revisión cruzada ligados a un SHA y a un proyecto.
//! Submódulo de `cross_review` vía `#[path]`: no toca `lib.rs`. SQLite en memoria por caso.
use super::*;

fn open() -> Connection {
    crate::db::open(std::path::Path::new(":memory:")).unwrap()
}

fn review(conn: &Connection, project: &str, sha: &str) -> CrossReview {
    create_review(conn, project, CreateCrossReviewInput {
        project: project.into(), head_sha: sha.into(), reviewer_engine: "codex".into(),
        reviewer_model: None, status: Some("approved".into()), summary: "ok".into(),
    }).unwrap()
}

const FULL: &str = "abcdef1234567890abcdef1234567890abcdef12";

/// Defecto D3a (rojo→verde): el mismo commit escrito en mayúsculas o abreviado no es un HEAD
/// distinto; marcarlo `stale` invalidaba aprobaciones vigentes.
#[test]
fn same_commit_in_other_case_or_abbreviated_is_not_stale() {
    let conn = open();
    let upper = review(&conn, "/repo/a", &FULL.to_uppercase());
    let short = review(&conn, "/repo/a", &FULL[..7]);
    assert_eq!(invalidate_for_head(&conn, "/repo/a", FULL).unwrap(), 0);
    assert_eq!(invalidate_for_head(&conn, "/repo/a", &FULL[..10]).unwrap(), 0);
    for r in list_reviews(&conn, "/repo/a", None).unwrap() {
        assert_eq!(r.status, "approved", "{} no debe quedar obsoleta", r.head_sha);
    }
    // La consulta por SHA tampoco depende de mayúsculas.
    assert_eq!(list_reviews(&conn, "/repo/a", Some(FULL)).unwrap().len(), 1);
    assert_eq!(list_reviews(&conn, "/repo/a", Some(&FULL.to_uppercase())).unwrap()[0].id, upper.id);
    // Un HEAD realmente distinto sí invalida ambas.
    assert_eq!(invalidate_for_head(&conn, "/repo/a", "0123456789abcdef").unwrap(), 2);
    assert!(list_reviews(&conn, "/repo/a", None).unwrap().iter().all(|r| r.status == "stale"));
    assert!(read_review(&conn, short.id).unwrap().status == "stale");
}

/// Defecto D3b (rojo→verde): una revisión obsoleta es de solo lectura y las líneas empiezan en 1.
#[test]
fn findings_are_rejected_on_stale_reviews_and_invalid_lines() {
    let conn = open();
    let r = review(&conn, "/repo/a", FULL);
    for line in [Some(0), Some(-3)] {
        assert!(add_comment(&conn, r.id, "src/lib.rs", line, "low", "x").is_err(), "línea {line:?}");
    }
    assert!(add_comment(&conn, r.id, "src/lib.rs", None, "low", "general").is_ok());
    assert!(add_comment(&conn, r.id, "src/lib.rs", Some(1), "high", "primera línea").is_ok());
    invalidate_for_head(&conn, "/repo/a", "0123456789abcdef").unwrap();
    assert!(add_comment(&conn, r.id, "src/lib.rs", Some(3), "high", "tarde").is_err(), "stale es de solo lectura");
    let comments: i64 = conn.query_row("SELECT count(*) FROM cross_review_comments", [], |row| row.get(0)).unwrap();
    assert_eq!(comments, 2);
}

#[test]
fn reviews_are_isolated_per_project_and_inputs_are_bounded() {
    let conn = open();
    let a = review(&conn, "/repo/a", FULL);
    let b = review(&conn, "/repo/b", FULL);
    // Invalidar A no toca B, aunque compartan SHA.
    assert_eq!(invalidate_for_head(&conn, "/repo/a", "0123456789abcdef").unwrap(), 1);
    assert_eq!(read_review(&conn, b.id).unwrap().status, "approved");
    assert_eq!(list_reviews(&conn, "/repo/a", None).unwrap().iter().map(|r| r.id).collect::<Vec<_>>(), [a.id]);
    assert_eq!(list_reviews(&conn, "/repo/b", None).unwrap().iter().map(|r| r.id).collect::<Vec<_>>(), [b.id]);
    assert!(list_reviews(&conn, "/repo/c", None).unwrap().is_empty());

    let bad = |sha: &str, engine: &str, status: Option<&str>| create_review(&conn, "/repo/a", CreateCrossReviewInput {
        project: "/repo/a".into(), head_sha: sha.into(), reviewer_engine: engine.into(),
        reviewer_model: None, status: status.map(Into::into), summary: String::new(),
    }).is_err();
    assert!(bad("abc12", "codex", None));
    assert!(bad(&"a".repeat(65), "codex", None));
    assert!(bad("zzzzzzzz", "codex", None));
    assert!(bad(FULL, "  ", None));
    assert!(bad(FULL, "codex", Some("stale")), "stale solo lo asigna la invalidación");
    assert!(invalidate_for_head(&conn, "/repo/a", "abc").is_err());
    assert!(invalidate_for_head(&conn, "/repo/a", &"a".repeat(65)).is_err());
    assert!(add_comment(&conn, 9999, "a.rs", None, "low", "x").is_err());
    assert!(add_comment(&conn, b.id, "  ", None, "low", "x").is_err());
    assert!(add_comment(&conn, b.id, "a.rs", None, "critical", "x").is_err());
}
