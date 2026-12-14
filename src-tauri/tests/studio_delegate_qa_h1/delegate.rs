//! RF-24 / CA-04 / CA-08 en `delegate.rs`: límites de entrada antes del primer efecto.
//!
//! Submódulo de `delegate` enlazado con `#[cfg(test)] #[path]`; usa SQLite en memoria y no abre
//! procesos, red ni perfiles reales.
use serde_json::json;

use super::*;

#[test]
fn oversized_or_malformed_delegations_are_rejected_before_any_effect() {
    let conn = db::open(std::path::Path::new(":memory:")).unwrap();
    let huge = "x".repeat(2 * 1024 * 1024);
    let many: Vec<String> = (0..1000).map(|n| format!("src/{n}.rs")).collect();
    let long_path = format!("src/{}", "a".repeat(5000));
    let cases = [
        ("tarea de 2 MiB", json!({"tarea": huge})),
        ("objetivo de 2 MiB", json!({"tarea": "t", "objetivo": huge})),
        ("mil rutas", json!({"tarea": "t", "archivos": many})),
        ("ruta de 5000 bytes", json!({"tarea": "t", "archivos": [long_path]})),
        ("ruta con NUL", json!({"tarea": "t", "archivos": ["src/\u{0}x"]})),
        ("esfuerzo inventado", json!({"tarea": "t", "esfuerzo": "infinito"})),
        ("sesión de 2 MiB", json!({"tarea": "t", "sesion": huge})),
    ];
    for (label, args) in cases {
        let (kind, capabilities) = capability_args(&args).unwrap();
        let result = validate_side_effects(&conn, "/a", kind.as_deref(), &capabilities, &args);
        assert!(result.is_err(), "{label}: se acepta antes de crear tarea y sesión");
    }
    let too_many_capabilities = json!({"tarea": "t", "capacidades": (0..100).map(|n| format!("c{n}")).collect::<Vec<_>>()});
    assert!(capability_args(&too_many_capabilities).is_err(), "cien capacidades se aceptan");
    // Las entradas normales siguen pasando.
    let ok = json!({"tarea": "Revisa el módulo", "objetivo": "Auditar", "archivos": ["src"], "esfuerzo": "high"});
    assert!(validate_side_effects(&conn, "/a", None, &[], &ok).is_ok());
    // Ninguna validación dejó tareas, planes ni sesiones.
    let effects: i64 = conn
        .query_row("SELECT (SELECT count(*) FROM tasks) + (SELECT count(*) FROM task_plans) + (SELECT count(*) FROM sessions)", [], |r| r.get(0))
        .unwrap();
    assert_eq!(effects, 0);
    drop(conn);
}

#[test]
fn follow_ups_are_bounded_like_delegations() {
    assert!(follow_up_text(&json!({"tarea": "sigue"})).is_ok());
    assert!(follow_up_text(&json!({"tarea": "   "})).is_err());
    assert!(follow_up_text(&json!({})).is_err());
    assert!(follow_up_text(&json!({"tarea": "x".repeat(MAX_TASK_BYTES + 1)})).is_err());
}
