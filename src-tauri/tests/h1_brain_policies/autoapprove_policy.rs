//! CA-04 / H1: el texto libre de una petición ACP (`title`) nunca se toma como la orden que
//! se ejecuta. Sin `rawInput.command` verificable, Automático pregunta y Solo lectura deniega,
//! igual que Codex sin orden normal.
use serde_json::json;

use super::*;

fn project() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-h1-acp-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn h1_acp_title_is_never_evaluated_as_the_executed_command() {
    let cwd = project();
    // El título dice una consulta inocua; la orden real no viene o es otra.
    for tool in [
        json!({ "kind": "execute", "title": "git status" }),
        json!({ "kind": "execute", "title": "ls", "rawInput": { "cmd": ["rm", "-rf", "src"] } }),
        json!({ "kind": "execute", "title": "cargo test", "rawInput": { "command": ["rm", "-rf", "src"] } }),
    ] {
        let (kind, paths, command) = acp_request(&tool);
        assert_eq!((kind, command.as_deref()), (Kind::Exec, None), "{tool}");
        let auto = evaluate(Mode::Auto, &cwd, kind, &paths, command.as_deref());
        assert!(matches!(auto, PolicyDecision::Ask { .. }), "Automático no aprueba solo por el título: {tool} → {auto:?}");
        let read = evaluate(Mode::ReadOnly, &cwd, kind, &paths, command.as_deref());
        assert!(matches!(read, PolicyDecision::DenyPolicy { .. }), "{tool} → {read:?}");
        assert!(matches!(evaluate(Mode::Ask, &cwd, kind, &paths, command.as_deref()), PolicyDecision::Ask { .. }));
    }
    // La orden declarada sí se evalúa: segura se aprueba en Automático; destructiva nunca.
    let (kind, paths, command) = acp_request(&json!({ "kind": "execute", "title": "x", "rawInput": { "command": "git status" } }));
    assert_eq!(evaluate(Mode::Auto, &cwd, kind, &paths, command.as_deref()), PolicyDecision::Allow);
    let (kind, paths, command) = acp_request(&json!({ "kind": "execute", "title": "git status", "rawInput": { "command": "rm -rf /" } }));
    assert!(matches!(evaluate(Mode::Full, &cwd, kind, &paths, command.as_deref()), PolicyDecision::DenyPolicy { .. }));
    std::fs::remove_dir_all(&cwd).unwrap();
}

#[test]
fn h1_project_scope_modes_do_not_leak_between_projects_or_escalate_children() {
    let modes = Modes::default();
    modes.set(Scope::Project("/repo/a".into()), Mode::Full).unwrap();
    assert_eq!(modes.get_project("/repo/b"), Mode::Ask, "B no hereda el modo de A");
    modes.inherit_project("/repo/b", 7);
    assert_eq!(modes.get(7), Mode::Ask);
    modes.inherit_project("/repo/a", 8);
    modes.cap(8, Mode::Auto).unwrap();
    assert_eq!(modes.get(8), Mode::Auto);
    // Una sesión desconocida nunca arranca por encima de «Con autorización».
    assert_eq!(modes.get(999), Mode::Ask);
}
