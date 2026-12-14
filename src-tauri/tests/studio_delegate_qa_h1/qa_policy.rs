//! RF-14 / RF-24 / CA-04 / CA-08 en `qa_policy.rs`.
//!
//! Submódulo de `qa_policy` enlazado con `#[cfg(test)] #[path]`; usa SQLite en memoria y no abre
//! Chrome, red ni perfiles reales.
use super::*;

const LOCAL: &str = "http://127.0.0.1:19873";

fn conn() -> Connection {
    crate::db::open(std::path::Path::new(":memory:")).unwrap()
}

#[test]
fn take_control_is_atomic_when_invalidating_competing_sessions_fails() {
    let conn = conn();
    let a = open_session(&conn, "/repo/a", "ws", "uno", &[LOCAL.into()]).unwrap();
    let other = open_session(&conn, "/repo/a", "ws", "dos", &[LOCAL.into()]).unwrap();
    // Fallo real de SQLite al invalidar la generación de la sesión competidora.
    conn.execute_batch(&format!(
        "CREATE TRIGGER qa_fail BEFORE UPDATE ON qa_sessions WHEN NEW.id = {} BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END;",
        other.id
    ))
    .unwrap();
    let result = control_session(&conn, a.id, "take_control");
    assert!(result.is_err(), "take_control informa éxito aunque no invalidó la sesión competidora");
    assert_eq!(read_session(&conn, a.id).unwrap(), a, "take_control deja un estado parcial");
    assert_eq!(read_session(&conn, other.id).unwrap(), other);
    conn.execute_batch("DROP TRIGGER qa_fail;").unwrap();
    let taken = control_session(&conn, a.id, "take_control").unwrap();
    assert_eq!(taken.lease_holder, "user");
    assert_eq!(read_session(&conn, other.id).unwrap().lease_generation, other.lease_generation + 1);
    drop(conn);
}

#[test]
fn approvals_and_sessions_reject_unbounded_inputs() {
    let conn = conn();
    let s = open_session(&conn, "/repo/a", "ws", "page", &[LOCAL.into()]).unwrap();
    let huge = "x".repeat(1024 * 1024);
    let grant = |actor: &str, kind: &str, target: &str, params: &str, summary: &str| {
        grant_mutation_approval(&conn, s.id, actor, kind, LOCAL, target, params, summary, 60)
    };
    for (label, result) in [
        ("actor", grant(&huge, "click", "#b", "{}", "Pulsar")),
        ("acción", grant("agent:1", &huge, "#b", "{}", "Pulsar")),
        ("destino", grant("agent:1", "click", &huge, "{}", "Pulsar")),
        ("parámetros", grant("agent:1", "click", "#b", &huge, "Pulsar")),
        ("resumen", grant("agent:1", "click", "#b", "{}", &huge)),
        ("actor con control", grant("agent:\n1", "click", "#b", "{}", "Pulsar")),
    ] {
        assert!(result.is_err(), "{label}: se emite una aprobación con un campo sin límite");
    }
    let stored: i64 = conn.query_row("SELECT count(*) FROM qa_mutation_approvals", [], |r| r.get(0)).unwrap();
    assert_eq!(stored, 0);
    assert!(grant("agent:1", "click", "#b", "{}", "Pulsar").is_ok());

    assert!(open_session(&conn, "/repo/a", &huge, "page", &[LOCAL.into()]).is_err(), "workspaceId sin límite");
    assert!(open_session(&conn, "/repo/a", "ws", &huge, &[LOCAL.into()]).is_err(), "pageKey sin límite");
    let origins: Vec<String> = (0..100).map(|n| format!("http://127.0.0.1:{}", 20000 + n)).collect();
    assert!(open_session(&conn, "/repo/a", "ws", "many", &origins).is_err(), "cien orígenes en la allowlist");
    let long_url = format!("http://127.0.0.1:19873/{}", "a".repeat(9000));
    assert!(validate_target_url(&long_url, std::slice::from_ref(&LOCAL.to_owned())).is_err(), "URL de 9 KB");
    let https = open_session(&conn, "/repo/a", "ws", "https", &["https://example.com".into()]).unwrap();
    assert!(grant_public_origin(&conn, https.id, &huge).is_err(), "actor de 1 MiB en la concesión pública");
    drop(conn);
}

#[test]
fn cloud_metadata_hosts_are_blocked_in_every_ip_spelling() {
    for origin in [
        "http://100.100.100.200",
        "http://[::a9fe:a9fe]",
        "http://[64:ff9b::a9fe:a9fe]",
        "http://[::ffff:169.254.169.254]",
        "http://169.254.169.254",
        "http://0xa9.0xfe.0xa9.0xfe",
    ] {
        assert!(normalize_origin(origin).is_err(), "{origin} no se bloquea");
    }
    for origin in ["http://127.0.0.1:5173", "http://localhost:3000", "https://example.com", "http://10.0.0.5:8080"] {
        assert!(normalize_origin(origin).is_ok(), "{origin} debería admitirse");
    }
}

#[test]
fn sessions_of_project_b_are_unreachable_when_a_is_given() {
    let conn = conn();
    let a = open_session(&conn, "/repo/a", "ws", "page", &[LOCAL.into()]).unwrap();
    let b = open_session(&conn, "/repo/b", "ws", "page", &[LOCAL.into()]).unwrap();
    assert_eq!(session_in_project(&conn, a.id, Some("/repo/a")).unwrap().id, a.id);
    let error = session_in_project(&conn, b.id, Some("/repo/a")).unwrap_err();
    assert!(error.starts_with("qa_project_mismatch"), "{error}");
    // Sin proyecto se conserva el contrato IPC anterior.
    assert_eq!(session_in_project(&conn, b.id, None).unwrap().id, b.id);
    assert!(session_in_project(&conn, 9999, Some("/repo/a")).is_err());
    // `require_project` resuelve la ruta: sin carpeta raíz configurada, una ruta cualquiera falla cerrado.
    assert!(require_project(&conn, a.id, Some("/repo/a")).is_err());
    assert!(require_project(&conn, a.id, None).is_ok());
    drop(conn);
}
