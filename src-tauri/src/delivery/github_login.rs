use std::io::{BufRead, BufReader};
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::{cli::{login_path, program}, err, AppState, CmdResult};

const DEVICE_URL: &str = "https://github.com/login/device";

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub(crate) enum LoginStatus {
    Waiting { code: Option<String> },
    Complete,
    Cancelled,
    Error { message: &'static str },
}

struct Login {
    child: Option<Child>,
    status: LoginStatus,
}

impl Login {
    fn stop(&mut self, status: LoginStatus) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.status = status;
    }
}

#[derive(Default)]
pub(crate) struct GithubLogin(Mutex<Option<Arc<Mutex<Login>>>>);

impl GithubLogin {
    /// Cancela cualquier proceso `gh auth login` en curso al cerrar la aplicación.
    pub(crate) fn shutdown(&self) {
        let active = self.0.lock().ok().and_then(|mut slot| slot.take());
        if let Some(login) = active {
            if let Ok(mut guard) = login.lock() {
                guard.stop(LoginStatus::Cancelled);
            }
        }
    }
}

impl Drop for GithubLogin {
    fn drop(&mut self) {
        if let Ok(Some(login)) = self.0.get_mut() {
            if let Ok(mut login) = login.lock() {
                login.stop(LoginStatus::Cancelled);
            }
        }
    }
}

fn device_code(line: &str) -> Option<String> {
    if !line.contains("one-time code") && !line.contains("One-time code (") {
        return None;
    }
    line.split(|ch: char| !ch.is_ascii_alphanumeric() && ch != '-')
        .find(|word| {
            let bytes = word.as_bytes();
            bytes.len() == 9 && bytes[4] == b'-'
                && bytes[..4].iter().chain(&bytes[5..]).all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
        })
        .map(str::to_owned)
}

fn monitor(login: Arc<Mutex<Login>>, stderr: impl std::io::Read + Send + 'static) {
    let output = login.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Some(code) = device_code(&line) {
                if let Ok(mut login) = output.lock() {
                    if matches!(login.status, LoginStatus::Waiting { .. }) {
                        login.status = LoginStatus::Waiting { code: Some(code) };
                    }
                }
            }
        }
    });
    std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(15 * 60);
        loop {
            {
                let Ok(mut login) = login.lock() else { break };
                let Some(child) = &mut login.child else { break };
                match child.try_wait() {
                    Ok(Some(status)) => {
                        login.child = None;
                        login.status = if status.success() {
                            LoginStatus::Complete
                        } else {
                            LoginStatus::Error { message: "GitHub no completó la autorización. Comprueba la conexión y vuelve a intentarlo." }
                        };
                        break;
                    }
                    Ok(None) if Instant::now() < deadline => {}
                    _ => {
                        login.stop(LoginStatus::Error { message: "La autorización de GitHub ha caducado. Vuelve a intentarlo." });
                        break;
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    });
}

#[tauri::command]
pub(crate) async fn github_login_start(app: AppHandle) -> CmdResult<LoginStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut attempt = state.github_login.0.lock().map_err(err)?;
        if let Some(login) = attempt.as_ref() {
            let login = login.lock().map_err(err)?;
            if matches!(login.status, LoginStatus::Waiting { .. }) {
                return Ok(login.status.clone());
            }
        }
        if ["GH_TOKEN", "GITHUB_TOKEN"].iter()
            .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty())) {
            return Err("GitHub CLI está usando credenciales del entorno. Abre Filigranas sin esas credenciales para iniciar sesión desde aquí.".into());
        }
        let mut cmd = crate::cli::command(program("gh"));
        cmd.args(["auth", "login", "--hostname", "github.com", "--web", "--skip-ssh-key", "--clipboard=false"])
            .env("GH_PROMPT_DISABLED", "1")
            .env("NO_COLOR", "1")
            .env_remove("GH_FORCE_TTY")
            .env_remove("GH_DEBUG")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        if let Some(path) = login_path() {
            cmd.env("PATH", path);
        }
        let mut child = cmd.spawn().map_err(|_| "no se pudo abrir GitHub CLI")?;
        let stderr = child.stderr.take().ok_or("no se pudo leer el código de GitHub")?;
        let login = Arc::new(Mutex::new(Login { child: Some(child), status: LoginStatus::Waiting { code: None } }));
        *attempt = Some(login.clone());
        drop(attempt);
        monitor(login.clone(), stderr);
        Ok(first_status(&login, Duration::from_secs(10)))
    }).await.map_err(err)?
}

/// `gh` escribe el código un instante después de arrancar: se espera a él
/// (o a que el intento termine) para que la interfaz lo muestre al abrirse.
fn first_status(login: &Mutex<Login>, limit: Duration) -> LoginStatus {
    let deadline = Instant::now() + limit;
    loop {
        let Ok(status) = login.lock().map(|login| login.status.clone()) else {
            return LoginStatus::Waiting { code: None };
        };
        if !matches!(status, LoginStatus::Waiting { code: None }) || Instant::now() >= deadline {
            return status;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[tauri::command]
pub(crate) fn github_login_status(state: State<AppState>) -> CmdResult<Option<LoginStatus>> {
    let attempt = state.github_login.0.lock().map_err(err)?;
    attempt.as_ref().map(|login| login.lock().map(|login| login.status.clone()).map_err(err)).transpose()
}

#[tauri::command]
pub(crate) fn github_login_cancel(state: State<AppState>) -> CmdResult<()> {
    let attempt = state.github_login.0.lock().map_err(err)?;
    if let Some(login) = attempt.as_ref() {
        let mut login = login.lock().map_err(err)?;
        if login.child.is_some() {
            login.stop(LoginStatus::Cancelled);
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn github_login_open(app: AppHandle) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        if !matches!(github_login_status(state)?, Some(LoginStatus::Waiting { code: Some(_) })) {
            return Err("inicia primero la autorización de GitHub".into());
        }
        crate::pr::open_browser(DEVICE_URL)
    }).await.map_err(err)?
}

/// Cuenta activa de GitHub CLI, para el avatar de la cabecera.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Account {
    login: String,
    name: Option<String>,
    avatar_url: String,
    profile_url: String,
}

fn valid_login(login: &str) -> bool {
    !login.is_empty() && login.len() <= 100 && !login.starts_with('-') && login.bytes().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_'))
}

impl Account {
    fn new(login: &str) -> Self {
        Self {
            login: login.to_owned(),
            name: None,
            avatar_url: format!("https://avatars.githubusercontent.com/{login}?s=64"),
            profile_url: format!("https://github.com/{login}"),
        }
    }
}

/// Fila `login\tnombre\tavatar` de `gh api user`. El avatar solo se acepta
/// del dominio de avatares de GitHub, el único que permite la CSP.
fn parse_user(line: &str, login: &str) -> Account {
    let mut account = Account::new(login);
    let mut fields = line.trim_end_matches(['\r', '\n']).split('\t');
    if fields.next() != Some(login) {
        return account;
    }
    account.name = fields.next().map(str::trim).filter(|n| !n.is_empty()).map(|n| n.chars().take(80).collect());
    if let Some(url) = fields.next().map(str::trim).filter(|u| u.starts_with("https://avatars.githubusercontent.com/")) {
        account.avatar_url = url.to_owned();
    }
    account
}

/// Salida de `gh auth status` si hay una cuenta activa de github.com.
fn active_status() -> Option<String> {
    match crate::tools::run_for("gh", &["auth", "status", "--hostname", "github.com", "--active"], Duration::from_secs(15)) {
        Some((true, text)) => Some(text),
        _ => None,
    }
}

/// Si GitHub CLI tiene una sesión válida en github.com, sin depender del repositorio.
pub(crate) fn authenticated() -> bool {
    active_status().is_some()
}

#[tauri::command]
pub(crate) async fn github_account() -> CmdResult<Option<Account>> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(text) = active_status() else { return Ok(None) };
        let Some(login) = crate::tools::github_account(&text).filter(|l| valid_login(l)) else { return Ok(None) };
        // Sin red, el perfil se queda con el avatar público del usuario.
        let user = crate::tools::run_for("gh", &["api", "user", "--jq", r#"[.login, (.name // ""), .avatar_url] | @tsv"#], Duration::from_secs(15));
        Ok(Some(match user {
            Some((true, text)) => parse_user(text.lines().next().unwrap_or(""), &login),
            _ => Account::new(&login),
        }))
    }).await.map_err(err)?
}

#[tauri::command]
pub(crate) async fn github_profile_open(login: String) -> CmdResult<()> {
    if !valid_login(&login) {
        return Err("cuenta de GitHub no válida".into());
    }
    tauri::async_runtime::spawn_blocking(move || crate::pr::open_browser(&format!("https://github.com/{login}"))).await.map_err(err)?
}

const TOKEN_PREFIXES: [&str; 7] = ["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "sk-"];

/// Primera línea útil del error de `gh auth logout`, acotada y sin tokens (RF-23): se
/// redactan las palabras con prefijo de token y la que sigue a `Bearer`.
fn logout_error(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("GitHub CLI no cerró la sesión");
    let mut after_bearer = false;
    let words: Vec<&str> = line
        .split(' ')
        .map(|word| {
            let bare = word.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '-');
            let secret = after_bearer || TOKEN_PREFIXES.iter().any(|p| bare.starts_with(p));
            after_bearer = bare.eq_ignore_ascii_case("bearer");
            if secret { "[redactado]" } else { word }
        })
        .collect();
    words.join(" ").chars().take(200).collect()
}

#[tauri::command]
pub(crate) async fn github_logout(login: String) -> CmdResult<()> {
    if !valid_login(&login) {
        return Err("cuenta de GitHub no válida".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        match crate::tools::run_for("gh", &["auth", "logout", "--hostname", "github.com", "--user", &login], Duration::from_secs(20)) {
            Some((true, _)) => Ok(()),
            Some((false, text)) => Err(logout_error(&text)),
            None => Err("no se pudo abrir GitHub CLI".into()),
        }
    }).await.map_err(err)?
}

#[cfg(test)]
#[path = "../../tests/delivery_ci_integrations/github_login.rs"]
mod v41_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_profile_of_the_active_account() {
        let account = parse_user("morent1\tMarc M\thttps://avatars.githubusercontent.com/u/1?v=4\n", "morent1");
        assert_eq!(account.name.as_deref(), Some("Marc M"));
        assert_eq!(account.avatar_url, "https://avatars.githubusercontent.com/u/1?v=4");
        assert_eq!(account.profile_url, "https://github.com/morent1");
        // Otra cuenta, un avatar fuera de la CSP o una salida vacía: avatar público.
        assert_eq!(parse_user("otro\t\thttps://avatars.githubusercontent.com/u/2", "morent1"), Account::new("morent1"));
        let foreign = parse_user("morent1\t\thttps://example.com/a.png", "morent1");
        assert_eq!(foreign.avatar_url, "https://avatars.githubusercontent.com/morent1?s=64");
        assert_eq!(foreign.name, None);
        assert_eq!(parse_user("", "morent1"), Account::new("morent1"));
        assert!(valid_login("morent1") && valid_login("a-b_c"));
        assert!(!valid_login("") && !valid_login("a b") && !valid_login("a/b") && !valid_login("--hostname"));
    }

    #[test]
    fn returns_only_the_oauth_code() {
        assert_eq!(device_code("! First copy your one-time code: ABCD-EFGH").as_deref(), Some("ABCD-EFGH"));
        assert_eq!(device_code("! One-time code (0123-4567) copied to clipboard").as_deref(), Some("0123-4567"));
        assert_eq!(device_code("Token: ghp_example CDEF-1234"), None);
    }

    #[test]
    fn the_first_status_waits_for_the_code() {
        let login = Arc::new(Mutex::new(Login { child: None, status: LoginStatus::Waiting { code: None } }));
        let writer = login.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            writer.lock().unwrap().status = LoginStatus::Waiting { code: Some("ABCD-EFGH".into()) };
        });
        assert!(matches!(first_status(&login, Duration::from_secs(5)), LoginStatus::Waiting { code: Some(c) } if c == "ABCD-EFGH"));
        // Sin código dentro del plazo, responde igualmente.
        let quiet = Mutex::new(Login { child: None, status: LoginStatus::Waiting { code: None } });
        assert!(matches!(first_status(&quiet, Duration::from_millis(100)), LoginStatus::Waiting { code: None }));
    }

    /// Como en la app de Windows: proceso sin consola y código por stderr.
    #[cfg(windows)]
    #[test]
    fn reads_the_code_of_a_windows_login_process() {
        let mut child = crate::cli::command("cmd")
            .args(["/C", "echo ! First copy your one-time code: ABCD-EFGH 1>&2 & ping -n 2 127.0.0.1 >nul"])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().unwrap();
        let stderr = child.stderr.take().unwrap();
        let login = Arc::new(Mutex::new(Login { child: Some(child), status: LoginStatus::Waiting { code: None } }));
        monitor(login.clone(), stderr);
        assert!(matches!(first_status(&login, Duration::from_secs(5)), LoginStatus::Waiting { code: Some(c) } if c == "ABCD-EFGH"));
        let deadline = Instant::now() + Duration::from_secs(10);
        while !matches!(login.lock().unwrap().status, LoginStatus::Complete) {
            assert!(Instant::now() < deadline, "el proceso de prueba no terminó");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    #[cfg(unix)]
    #[test]
    fn tracks_a_login_process_and_clears_its_code_on_completion() {
        let mut child = crate::cli::command("sh").args(["-c", "echo 'First copy your one-time code: ABCD-EFGH' >&2; sleep 1"])
            .stderr(Stdio::piped()).spawn().unwrap();
        let stderr = child.stderr.take().unwrap();
        let login = Arc::new(Mutex::new(Login { child: Some(child), status: LoginStatus::Waiting { code: None } }));
        monitor(login.clone(), stderr);
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut saw_code = false;
        loop {
            match &login.lock().unwrap().status {
                LoginStatus::Waiting { code: Some(code) } => {
                    assert_eq!(code, "ABCD-EFGH");
                    saw_code = true;
                }
                LoginStatus::Complete => break,
                LoginStatus::Waiting { code: None } => {}
                _ => panic!("el inicio de sesión de prueba no terminó"),
            }
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(saw_code);
    }
}
