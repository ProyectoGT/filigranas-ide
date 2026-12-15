//! RF-23: el inicio de sesión de GitHub distingue completado, cancelado y error, y ningún
//! error devuelto a la interfaz incluye un token. Procesos locales, sin GitHub real.
use super::*;

fn process(script_unix: &str, script_windows: &str) -> Child {
    #[cfg(unix)]
    let mut cmd = {
        let _ = script_windows;
        let mut cmd = crate::cli::command("sh");
        cmd.args(["-c", script_unix]);
        cmd
    };
    #[cfg(windows)]
    let mut cmd = {
        let _ = script_unix;
        let mut cmd = crate::cli::command("cmd");
        cmd.args(["/C", script_windows]);
        cmd
    };
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().unwrap()
}

fn tracked(mut child: Child) -> Arc<Mutex<Login>> {
    let stderr = child.stderr.take().unwrap();
    let login = Arc::new(Mutex::new(Login { child: Some(child), status: LoginStatus::Waiting { code: None } }));
    monitor(login.clone(), stderr);
    login
}

fn settled(login: &Mutex<Login>) -> &'static str {
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        match &login.lock().unwrap().status {
            LoginStatus::Complete => return "complete",
            LoginStatus::Cancelled => return "cancelled",
            LoginStatus::Error { .. } => return "error",
            LoginStatus::Waiting { .. } => {}
        }
        assert!(Instant::now() < deadline, "el proceso de prueba no terminó");
        std::thread::sleep(Duration::from_millis(25));
    }
}

#[test]
fn rf23_login_outcomes_are_distinguishable_and_cancel_wins_over_exit() {
    assert_eq!(settled(&tracked(process("exit 0", "exit 0"))), "complete");
    assert_eq!(settled(&tracked(process("exit 3", "exit 3"))), "error");

    // Cancelar mata el proceso y el estado queda «cancelado», no «error».
    let login = tracked(process("sleep 30", "ping -n 31 127.0.0.1 >nul"));
    login.lock().unwrap().stop(LoginStatus::Cancelled);
    assert!(login.lock().unwrap().child.is_none());
    std::thread::sleep(Duration::from_millis(400));
    assert_eq!(settled(&login), "cancelled");

    // Cerrar la app cancela el intento en curso.
    let login = tracked(process("sleep 30", "ping -n 31 127.0.0.1 >nul"));
    let slot = GithubLogin(Mutex::new(Some(login.clone())));
    slot.shutdown();
    assert_eq!(settled(&login), "cancelled");
    assert!(slot.0.lock().unwrap().is_none());
    // El estado serializado nunca lleva más que el código de un solo uso.
    let json = serde_json::to_string(&LoginStatus::Error { message: "x" }).unwrap();
    assert_eq!(json, r#"{"state":"error","message":"x"}"#);
}

#[test]
fn rf23_logout_errors_never_echo_tokens() {
    for text in [
        "error: token gho_16C7e42F292c6912E7710c838347Ae178B4a is invalid\n",
        "\n  failed to revoke ghp_abcdefghijklmnopqrstuvwxyz0123456789 for morent1\n",
        "github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz rejected",
        "Authorization: Bearer sk-secreto-de-prueba-1234567890",
    ] {
        let message = logout_error(text);
        for secret in ["gho_16C7e42F", "ghp_abcdefghij", "github_pat_11ABCDEFG", "sk-secreto-de-prueba"] {
            assert!(!message.contains(secret), "{message:?} filtra un token");
        }
        assert!(!message.is_empty());
    }
    assert_eq!(logout_error("not logged in to github.com account morent1\n"), "not logged in to github.com account morent1");
    assert_eq!(logout_error("\n\n"), "GitHub CLI no cerró la sesión");
    assert!(logout_error(&"x".repeat(1000)).chars().count() <= 200);
}
