//! CA-04 / CA-08: una aprobación preparada para el proyecto A no se consume con la intención
//! de B, ni sobrevive a un intento con otra intención (no hay escalado implícito).
use super::*;

#[test]
fn h1_an_approval_for_project_a_cannot_be_spent_on_project_b() {
    let approvals = Approvals::default();
    let head = "abcdefabcdef0000";
    let review = approvals.prepare(("pr_merge", "/repo/a", 1, "main"), String::new(), head).unwrap();
    let proof = Proof { id: review.id.clone(), typed: review.code.clone() };
    assert!(approvals.consume(("pr_merge", "/repo/b", 1, "main"), &proof).is_err());
    // Tras el intento con otra intención la revisión queda invalidada, también para A.
    assert!(approvals.consume(("pr_merge", "/repo/a", 1, "main"), &proof).is_err());
    // Otra sesión del mismo proyecto tampoco puede gastar la aprobación.
    let review = approvals.prepare(("pr_merge", "/repo/a", 1, "main"), String::new(), head).unwrap();
    let proof = Proof { id: review.id, typed: review.code };
    assert!(approvals.consume(("pr_merge", "/repo/a", 2, "main"), &proof).is_err());
    // Un SHA no hexadecimal nunca abre una revisión.
    assert!(approvals.prepare(("x", "/repo/a"), String::new(), "zzzzzzzzzzzz").is_err());
    assert!(approvals.prepare(("x", "/repo/a"), String::new(), "abc").is_err());
}
