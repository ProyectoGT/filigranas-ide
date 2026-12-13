//! RF-18 / política de automatización de Entrega: el tope de reintentos solo
//! lo consumen los intentos reales; los cancelados u obsoletos no cuentan.

use rusqlite::params;

use super::*;

#[test]
fn los_intentos_cancelados_u_obsoletos_no_consumen_el_tope_de_reintentos() {
    let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
    let sig = failure_signature(9, "abcdef1234567890", &["ci".into()], None);

    // Tres intentos terminados sin efecto (cancelados por el usuario u obsoletos
    // porque el SHA avanzó): no consumen cupo ni duplican el siguiente número.
    for status in ["cancelled", "stale", "cancelled"] {
        conn.execute(
            "INSERT INTO pr_autofix_attempts(project, pr_number, head_sha, failure_signature, attempt_no, status)
             VALUES('/p', 9, 'abcdef1234567890', ?1, 1, ?2)",
            params![sig, status],
        )
        .unwrap();
    }
    assert_eq!(
        evaluate_attempt(&conn, "/p", 9, "abcdef1234567890", &sig, 2).unwrap(),
        AttemptDecision::Allowed { next_attempt: 1 }
    );

    // Dos intentos con efecto real sí agotan el tope configurado de 2.
    for sha in ["abcdef1234567890", "bbbbb1234567890"] {
        conn.execute(
            "INSERT INTO pr_autofix_attempts(project, pr_number, head_sha, failure_signature, attempt_no, status)
             VALUES('/p', 9, ?1, 'sig-2', 2, 'failed')",
            params![sha],
        )
        .unwrap();
    }
    assert_eq!(
        evaluate_attempt(&conn, "/p", 9, "1234567890abcdef", "sig-3", 2).unwrap(),
        AttemptDecision::RetryLimitReached { max_retries: 2 }
    );
}
