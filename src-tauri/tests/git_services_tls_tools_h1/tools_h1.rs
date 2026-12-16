//! Descubrimiento de herramientas: el detalle que llega a la interfaz no lleva secuencias de
//! terminal ni credenciales que la CLI haya impreso.
use super::*;

#[test]
fn osc_hyperlinks_and_control_bytes_never_reach_the_detail() {
    let gh = "\u{1b}]8;;https://github.com/login/device\u{7}Iniciar sesión\u{1b}]8;;\u{7} \u{1b}[1mahora\u{1b}[0m";
    assert_eq!(strip_ansi(gh), "Iniciar sesión ahora");
    // OSC terminado en ST (ESC \) y bytes de control sueltos (BEL, BS) también desaparecen.
    assert_eq!(strip_ansi("\u{1b}]0;titulo\u{1b}\\codex 1.2\u{7}\u{8}"), "codex 1.2");
    assert_eq!(first_line("\u{1b}]8;;x\u{7}\u{1b}]8;;\u{7}\nclaude 2.0"), "claude 2.0");
    // Lo que no es control se conserva, incluido el texto no ASCII.
    assert_eq!(strip_ansi("● anthropic\tok"), "● anthropic\tok");
}

#[test]
fn credentials_printed_by_a_cli_are_redacted_from_detail_and_update_output() {
    // Valores sintéticos montados en ejecución: ningún literal del repositorio parece una credencial.
    let body = "0123456789abcdefghijABCDEFGHIJ012345";
    let secrets: Vec<String> = ["ghp_", "gho_", "github_pat_11", "sk-proj-", "sk-ant-api03-", "xoxb-12345-", "glpat-"]
        .iter().map(|prefix| format!("{prefix}{body}")).collect();
    for secret in &secrets {
        let line = format!("error: token inválido {secret} (401)");
        let shown = first_line(&line);
        assert!(!shown.contains(secret), "first_line filtró {secret}: {shown}");
        assert!(shown.starts_with("error: token inválido ") && shown.ends_with(" (401)"), "{shown}");
        let tail = last_line(&format!("descargando…\n{line}\n"));
        assert!(!tail.contains(secret), "last_line filtró {secret}: {tail}");
    }
    // Las versiones, rutas y cuentas no se tocan.
    assert_eq!(first_line("codex-cli 0.98.0"), "codex-cli 0.98.0");
    assert_eq!(first_line("2.1.3 (Claude Code)"), "2.1.3 (Claude Code)");
    assert_eq!(last_line("Logged in to github.com account octo-cat (keyring)"), "Logged in to github.com account octo-cat (keyring)");
    assert_eq!(first_line("sk-"), "sk-");
}
