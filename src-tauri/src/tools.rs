use std::collections::HashMap;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::cli::{login_path, resolve, UpdateGate, UpdateMarker, UPDATE_LIMIT};
use crate::{db, err, AppState, CmdResult};

// Estado de las CLI que usa el IDE: si están instaladas y si tienen la
// sesión iniciada. GitHub utiliza la autorización web de GitHub CLI.

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub id: &'static str,
    pub name: &'static str,
    /// Para qué la usa el IDE.
    pub role: &'static str,
    pub installed: bool,
    /// `None`: la CLI no permite comprobarlo.
    pub logged_in: Option<bool>,
    pub detail: String,
    /// Comando para iniciar sesión en un terminal.
    pub login: Option<&'static str>,
    pub account: Option<String>,
}

struct Spec {
    id: &'static str,
    name: &'static str,
    role: &'static str,
    /// Orden que informa de la sesión (código 0 = comprobable).
    status: Option<&'static [&'static str]>,
    login: Option<&'static str>,
    /// Orden de la propia CLI que busca e instala su última versión; conoce
    /// el método de instalación (npm, instalador nativo, Homebrew…).
    update: Option<&'static [&'static str]>,
}

const SPECS: [Spec; 6] = [
    Spec { id: "codex", name: "Codex", role: "coordinador y Larry", status: Some(&["login", "status"]), login: Some("codex login"), update: Some(&["update"]) },
    Spec { id: "claude", name: "Claude Code", role: "agente ejecutor", status: Some(&["auth", "status"]), login: Some("claude auth login"), update: Some(&["update"]) },
    Spec { id: "opencode", name: "OpenCode", role: "agente ejecutor", status: Some(&["auth", "list"]), login: Some("opencode auth login"), update: Some(&["upgrade"]) },
    Spec { id: "agy", name: "Antigravity", role: "agente ejecutor", status: None, login: Some("agy acp --login"), update: Some(&["update"]) },
    // Sin orden de actualización confirmada.
    Spec { id: "devin", name: "Devin", role: "agente ejecutor", status: Some(&["auth", "status"]), login: Some("devin auth login"), update: None },
    Spec { id: "gh", name: "GitHub", role: "publicar ramas y PR", status: Some(&["auth", "status", "--hostname", "github.com", "--active"]), login: None, update: None },
];

/// Ejecuta una orden corta; `None` si no se pudo lanzar (no instalada).
fn run(name: &str, args: &[&str]) -> Option<(bool, String)> {
    run_for(name, args, Duration::from_secs(25))
}

pub(crate) fn run_for(name: &str, args: &[&str], limit: Duration) -> Option<(bool, String)> {
    run_for_spawned(name, args, limit, |_| {})
}

/// Como [`run_for`]; `spawned` recibe el PID del proceso en cuanto existe.
fn run_for_spawned(name: &str, args: &[&str], limit: Duration, spawned: impl FnOnce(u32)) -> Option<(bool, String)> {
    let mut cmd = crate::cli::command(resolve(name));
    cmd.args(args);
    if name == "gh" {
        cmd.env_remove("GH_DEBUG");
    }
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    run_command(cmd, limit, spawned)
}

fn run_command(mut cmd: Command, limit: Duration, spawned: impl FnOnce(u32)) -> Option<(bool, String)> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().ok()?;
    spawned(child.id());
    // La salida se lee mientras corre: una actualización puede escribir más
    // de lo que cabe en el búfer del pipe y quedarse bloqueada.
    let (tx, rx) = std::sync::mpsc::channel();
    let readers: Vec<Box<dyn std::io::Read + Send>> = [
        child.stdout.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
        child.stderr.take().map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
    ].into_iter().flatten().collect();
    let pipes = readers.len();
    for (i, mut pipe) in readers.into_iter().enumerate() {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            let _ = tx.send((i, buf));
        });
    }
    // Una CLI colgada no debe bloquear la comprobación.
    let deadline = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let detail = if crate::cli::kill_child_tree(child) {
                    "no respondió a tiempo"
                } else {
                    "no respondió a tiempo. No se pudo confirmar el cierre de todo el árbol de procesos"
                };
                return Some((false, detail.into()));
            }
            Err(_) => return Some((false, "no se pudo comprobar el estado del proceso".into())),
        }
    };
    // Un proceso hijo que siga vivo puede retener el pipe: no se le espera.
    let mut parts: Vec<(usize, Vec<u8>)> = (0..pipes).filter_map(|_| rx.recv_timeout(Duration::from_secs(2)).ok()).collect();
    parts.sort_by_key(|(i, _)| *i);
    let text: String = parts.iter().map(|(_, b)| String::from_utf8_lossy(b)).collect();
    Some((status.success(), strip_ansi(&text)))
}

/// Quita secuencias de terminal (CSI, OSC como los enlaces de `gh`, y escapes de dos bytes) y
/// cualquier byte de control salvo tabulador y saltos de línea.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            match chars.next() {
                // CSI: ESC [ … letra final.
                Some('[') => {
                    for d in chars.by_ref() {
                        if d.is_ascii_alphabetic() {
                            break;
                        }
                    }
                }
                // OSC: ESC ] … BEL o ST (ESC y barra invertida).
                Some(']') => {
                    while let Some(d) = chars.next() {
                        if d == '\u{7}' || (d == '\u{1b}' && chars.next_if_eq(&'\\').is_some()) {
                            break;
                        }
                    }
                }
                _ => {}
            }
            continue;
        }
        if !c.is_control() || matches!(c, '\t' | '\n' | '\r') {
            out.push(c);
        }
    }
    out
}

/// Prefijos de credenciales que una CLI puede imprimir en un error o en su estado.
const TOKEN_PREFIXES: [&str; 11] = ["github_pat_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "sk-", "xoxb-", "xoxp-", "xoxa-", "glpat-"];

/// Sustituye cada credencial reconocible por una marca: el detalle se muestra en la interfaz.
fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut word = String::new();
    let flush = |word: &mut String, out: &mut String| {
        let secret = TOKEN_PREFIXES.iter().any(|p| word.starts_with(p) && word.len() >= p.len() + 16);
        out.push_str(if secret { "[token oculto]" } else { word });
        word.clear();
    };
    for c in text.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '-') {
            word.push(c);
        } else {
            flush(&mut word, &mut out);
            out.push(c);
        }
    }
    flush(&mut word, &mut out);
    out
}

/// Interpreta la salida de la orden de estado de cada CLI.
fn logged_in(id: &str, ok: bool, text: &str) -> bool {
    let lower = text.to_lowercase();
    match id {
        "claude" => ok && serde_json::from_str::<serde_json::Value>(text.trim()).map(|v| v["loggedIn"] == true).unwrap_or(lower.contains("\"loggedin\": true")),
        "codex" | "devin" => ok && lower.contains("logged in") && !lower.contains("not logged in"),
        // Sin credenciales, `auth list` no muestra ningún proveedor (●).
        "opencode" => ok && text.contains('●'),
        _ => ok,
    }
}

fn first_line(text: &str) -> String {
    redact(&strip_ansi(text))
        .lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with(['┌', '│', '{'])).unwrap_or("").chars().take(120).collect()
}

pub(crate) fn github_account(text: &str) -> Option<String> {
    text.lines().filter_map(|line| line.split_once("Logged in to github.com account "))
        .filter_map(|(_, rest)| rest.split_whitespace().next())
        .find(|name| !name.is_empty() && name.len() <= 100
            && name.bytes().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'-' | b'_')))
        .map(str::to_owned)
}

fn check(spec: &Spec) -> Tool {
    let version = run(spec.id, &["--version"]);
    let installed = version.is_some();
    let mut tool = Tool {
        id: spec.id,
        name: spec.name,
        role: spec.role,
        installed,
        logged_in: None,
        detail: version.map(|(_, t)| first_line(&t)).unwrap_or_else(|| "no está instalada o no está en el PATH".into()),
        login: spec.login,
        account: None,
    };
    if !installed {
        return tool;
    }
    if let Some(args) = spec.status {
        if let Some((ok, text)) = run(spec.id, args) {
            let yes = logged_in(spec.id, ok, &text);
            tool.logged_in = Some(yes);
            if !yes {
                tool.detail = first_line(&text);
            } else if spec.id == "gh" {
                tool.account = github_account(&text);
            }
        }
    }
    tool
}

/// Si la CLI se puede lanzar en este equipo.
pub(crate) fn installed(id: &str) -> bool {
    run(id, &["--version"]).is_some()
}

/// Si la propia CLI dice que hay una sesión; no abre conversaciones.
pub(crate) fn has_session(id: &str) -> bool {
    SPECS.iter().find(|spec| spec.id == id).and_then(|spec| spec.status)
        .and_then(|args| run(id, args)).is_some_and(|(ok, text)| logged_in(id, ok, &text))
}

fn claude_account_id(text: &str) -> Option<String> {
    let v = serde_json::from_str::<serde_json::Value>(text.trim()).ok()?;
    if v["loggedIn"] != true {
        return None;
    }
    let method = v["authMethod"].as_str().unwrap_or("");
    let org = v["orgId"].as_str().unwrap_or("");
    let sub = v["subscriptionType"].as_str().or_else(|| v["planTier"].as_str()).unwrap_or("");
    if method.is_empty() && org.is_empty() && sub.is_empty() {
        return None;
    }
    Some(crate::providers::account_hash(&format!("claude:{method}:{org}:{sub}")))
}

pub(crate) struct ProviderProbe {
    pub connected: Option<bool>,
    pub message: String,
    pub account_id: Option<String>,
}

pub(crate) fn probe_provider(id: &str) -> Option<ProviderProbe> {
    let spec = SPECS.iter().find(|s| s.id == id && matches!(id, "claude" | "codex"))?;
    let Some((_, ver_raw)) = run(spec.id, &["--version"]) else {
        return Some(ProviderProbe {
            connected: Some(false),
            message: format!("No se encontró la CLI de {} en este equipo", spec.name),
            account_id: None,
        });
    };
    let ver = first_line(&ver_raw);
    let Some(args) = spec.status else {
        return Some(ProviderProbe {
            connected: None,
            message: if ver.is_empty() { format!("CLI de {} disponible", spec.name) } else { format!("CLI {ver}") },
            account_id: None,
        });
    };
    let Some((ok, text)) = run(spec.id, args) else {
        return Some(ProviderProbe {
            connected: None,
            message: format!("La CLI de {} no respondió al comprobar la sesión", spec.name),
            account_id: None,
        });
    };
    let yes = logged_in(spec.id, ok, &text);
    if yes {
        let account_id = if spec.id == "claude" { claude_account_id(&text) } else { None };
        let msg = if ver.is_empty() { "Sesión iniciada en su CLI".into() } else { format!("Sesión iniciada · {ver}") };
        Some(ProviderProbe { connected: Some(true), message: msg, account_id })
    } else {
        let login_hint = spec.login.map(|cmd| format!(" · ejecuta `{cmd}`")).unwrap_or_default();
        Some(ProviderProbe {
            connected: Some(false),
            message: format!("Sin sesión iniciada en {}{}", spec.name, login_hint),
            account_id: None,
        })
    }
}

/// Comprueba en paralelo las CLI del panel Herramientas.
#[tauri::command]
pub async fn tools_status(app: AppHandle) -> CmdResult<Vec<Tool>> {
    tauri::async_runtime::spawn_blocking(move || {
        let handles: Vec<_> = SPECS.iter()
            .filter(|s| matches!(s.id, "codex" | "claude" | "opencode" | "agy" | "gh"))
            .map(|s| { let app = app.clone(); std::thread::spawn(move || {
                if matches!(s.id, "claude" | "codex") {
                    let mut tool = check(s);
                    if let Some(p) = probe_provider(s.id) {
                        let old = crate::providers::health(&*app.state::<AppState>().db.lock().map_err(err)?, s.id);
                        let same_account = p.account_id.is_some() && p.account_id == old.account_id;
                        let _ = crate::providers::observe(&app, crate::providers::Health {
                            id: s.id.into(),
                            connected: p.connected,
                            observed_at: crate::providers::now(),
                            message: p.message,
                            config: old.config,
                            capabilities: old.capabilities,
                            quota_model: if p.connected == Some(false) || (!same_account && p.account_id.is_some()) { None } else { old.quota_model },
                            quota_observed_at: if p.connected == Some(false) || (!same_account && p.account_id.is_some()) { None } else { old.quota_observed_at },
                            account_id: if p.connected == Some(false) { None } else { p.account_id.or(old.account_id) },
                        });
                        if let Some(conn) = p.connected { tool.logged_in = Some(conn); }
                    }
                    return Ok::<_, String>(tool);
                }
                let mut tool = check(s);
                if s.id == "agy" && tool.installed {
                    if let Ok(health) = crate::providers::diagnose(&app) { tool.logged_in = health.connected; tool.detail = format!("{} · {}",tool.detail,health.message); }
                } else if s.id == "agy" {
                    let old = crate::providers::health(&*app.state::<AppState>().db.lock().map_err(err)?,s.id);
                    let _ = crate::providers::observe(&app,crate::providers::Health{id:s.id.into(),connected:Some(false),observed_at:crate::providers::now(),message:"No se encontró la CLI de Antigravity en este equipo".into(),quota_model:None,quota_observed_at:None,account_id:None,..old});
                } else if s.id == "opencode" && tool.installed {
                    if let Ok(health) = crate::providers::diagnose_opencode(&app) { tool.logged_in = health.connected; tool.detail = format!("{} · {}",tool.detail,health.message); }
                } else if s.id == "opencode" {
                    let old = crate::providers::health(&*app.state::<AppState>().db.lock().map_err(err)?,s.id);
                    let _ = crate::providers::observe(&app,crate::providers::Health{id:s.id.into(),connected:Some(false),observed_at:crate::providers::now(),message:"No se encontró la CLI de OpenCode en este equipo".into(),quota_model:None,quota_observed_at:None,account_id:None,..old});
                }
                Ok::<_,String>(tool)
            }) })
            .collect();
        handles.into_iter().map(|h| h.join().map_err(|_| "falló una comprobación".to_string())?).collect()
    })
    .await
    .map_err(err)?
}

/// Conexión observada de Claude o Codex con las mismas comprobaciones locales que el panel
/// (versión y estado de sesión de la CLI): no envía prompts ni consume cupo (F26).
pub fn cli_connected(id: &str) -> Option<bool> {
    let spec = SPECS.iter().find(|s| s.id == id && matches!(id, "claude" | "codex"))?;
    let tool = check(spec);
    if tool.installed { tool.logged_in } else { Some(false) }
}

// Actualización de las CLI de los proveedores de IA. Cada CLI se actualiza
// con su propia orden y se compara `--version` antes y después. No se toca
// una CLI que el IDE tenga abierta: en Windows su ejecutable está bloqueado.

/// Cada cuánto se vuelve a buscar una versión nueva de cada CLI.
const RECHECK: Duration = Duration::from_secs(6 * 3600);
/// Cada cuánto despierta el bucle para reintentar las CLI que estaban en uso.
const TICK: Duration = Duration::from_secs(30 * 60);
const AUTO_KEY: &str = "cli_auto_update";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    pub id: &'static str,
    pub name: &'static str,
    /// `updated`, `current`, `busy` o `failed`.
    pub outcome: &'static str,
    pub from: String,
    pub to: Option<String>,
    pub detail: String,
}

/// Si el IDE tiene abierto un proceso de esa CLI.
fn in_use(app: &AppHandle, id: &str) -> bool {
    let state = app.state::<AppState>();
    match id {
        "codex" => state.codex.running(),
        "claude" => state.claude.running(),
        engine => state.acp.running(engine),
    }
}

fn last_line(text: &str) -> String {
    redact(&strip_ansi(text)).lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("sin salida").chars().take(160).collect()
}

/// Resultado de una actualización a partir de las versiones y la salida.
fn outcome(spec: &Spec, from: String, ok: bool, text: &str, to: Option<String>) -> Update {
    let (outcome, detail) = match &to {
        _ if !ok => ("failed", last_line(text)),
        Some(to) if *to != from => ("updated", format!("{from} → {to}")),
        _ => ("current", from.clone()),
    };
    Update { id: spec.id, name: spec.name, outcome, from, to, detail }
}

/// Actualiza una CLI. `None` si no tiene orden de actualización o no está instalada.
fn update_one(app: &AppHandle, spec: &'static Spec) -> Option<Update> {
    let args = spec.update?;
    let busy = |detail: &str| Update { id: spec.id, name: spec.name, outcome: "busy", from: String::new(), to: None, detail: detail.into() };
    // La marca va antes de mirar si está en uso: un arranque posterior espera.
    let Some(gate) = UpdateGate::take(spec.id) else { return Some(busy("ya se está actualizando")) };
    if in_use(app, spec.id) {
        return Some(busy("se actualizará cuando quede libre"));
    }
    // #304: otra instancia (o una anterior ya cerrada) puede seguir actualizándola.
    let Some(marker) = UpdateMarker::take(spec.id) else { return Some(busy("otra instancia de Filigranas la está actualizando")) };
    let from = first_line(&run(spec.id, &["--version"])?.1);
    let (ok, text) = run_for_spawned(spec.id, args, UPDATE_LIMIT, |pid| marker.owner(pid))
        .unwrap_or((false, "no se pudo lanzar la actualización".into()));
    let to = run(spec.id, &["--version"]).map(|(_, t)| first_line(&t));
    drop(marker);
    drop(gate);
    Some(outcome(spec, from, ok, &text, to))
}

/// Actualiza en paralelo las CLI indicadas.
fn update_all(app: &AppHandle, specs: Vec<&'static Spec>) -> Vec<(&'static str, Option<Update>)> {
    let handles: Vec<_> = specs.into_iter()
        .map(|s| { let app = app.clone(); (s.id, std::thread::spawn(move || update_one(&app, s))) })
        .collect();
    handles.into_iter().map(|(id, h)| (id, h.join().ok().flatten())).collect()
}

fn auto_update_setting(conn: &rusqlite::Connection, development: bool) -> CmdResult<bool> {
    let value = db::get_setting(conn, AUTO_KEY).map_err(err)?;
    // Las CLI pertenecen al equipo, no al perfil: un ensayo no las actualiza sin activación expresa.
    Ok(match value.as_deref() {
        Some("0") => false,
        Some("1") => true,
        _ => !development,
    })
}

/// Identificador del perfil de producción (`tauri.conf.json`).
const PRODUCTION_ID: &str = "com.filigranas.ide";

/// Un ensayo es una build de desarrollo o cualquier perfil distinto del de
/// producción (validación, certificación, P0…): no actualiza las CLI del equipo
/// sin activación expresa (#305).
fn trial(identifier: &str) -> bool {
    cfg!(debug_assertions) || identifier != PRODUCTION_ID
}

fn auto_enabled(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    let trial = trial(&app.config().identifier);
    state.db.lock().ok().and_then(|conn| auto_update_setting(&conn, trial).ok()).unwrap_or(false)
}

/// Bucle en segundo plano: al arrancar y cada [`RECHECK`] actualiza las CLI
/// de IA instaladas; las que estaban en uso se reintentan cada [`TICK`].
/// Avisa con `cli-updates` de las actualizadas y de los fallos nuevos.
pub fn start_auto(app: AppHandle) {
    std::thread::spawn(move || {
        let mut checked: HashMap<&'static str, Instant> = HashMap::new();
        let mut failures: HashMap<&'static str, String> = HashMap::new();
        loop {
            if auto_enabled(&app) {
                let due = SPECS.iter()
                    .filter(|s| s.update.is_some() && checked.get(s.id).is_none_or(|t| t.elapsed() >= RECHECK))
                    .collect();
                let mut notable = Vec::new();
                for (id, result) in update_all(&app, due) {
                    if result.as_ref().is_some_and(|u| u.outcome == "busy") {
                        continue;
                    }
                    checked.insert(id, Instant::now());
                    match result {
                        Some(u) if u.outcome == "failed" => {
                            if failures.insert(id, u.detail.clone()).as_ref() != Some(&u.detail) {
                                notable.push(u);
                            }
                        }
                        Some(u) => {
                            failures.remove(id);
                            if u.outcome == "updated" {
                                notable.push(u);
                            }
                        }
                        None => {}
                    }
                }
                if !notable.is_empty() {
                    let _ = app.emit("cli-updates", &notable);
                }
            }
            std::thread::sleep(TICK);
        }
    });
}

/// Busca e instala ahora las versiones nuevas de las CLI de IA instaladas.
#[tauri::command]
pub async fn tools_update(app: AppHandle) -> CmdResult<Vec<Update>> {
    tauri::async_runtime::spawn_blocking(move || {
        update_all(&app, SPECS.iter().filter(|s| s.update.is_some()).collect()).into_iter().filter_map(|(_, u)| u).collect()
    })
    .await
    .map_err(err)
}

/// Lee (sin `enabled`) o cambia la actualización automática de las CLI.
#[tauri::command]
pub fn tools_auto_update(app: AppHandle, state: tauri::State<AppState>, enabled: Option<bool>) -> CmdResult<bool> {
    let conn = state.db.lock().map_err(err)?;
    if let Some(on) = enabled {
        db::set_setting(&conn, AUTO_KEY, if on { "1" } else { "0" }).map_err(err)?;
    }
    auto_update_setting(&conn, trial(&app.config().identifier))
}

#[cfg(test)]
#[path = "../tests/runtime_providers_h1/updater_tree.rs"]
mod updater_tree;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn development_profile_does_not_update_shared_clis_without_explicit_opt_in() {
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        assert!(!auto_update_setting(&conn, true).unwrap(), "un perfil de desarrollo nuevo no actualiza las CLI del equipo");
        assert!(auto_update_setting(&conn, false).unwrap(), "release conserva el comportamiento anterior");
        db::set_setting(&conn, AUTO_KEY, "1").unwrap();
        assert!(auto_update_setting(&conn, true).unwrap(), "se respeta la activación explícita");
        db::set_setting(&conn, AUTO_KEY, "0").unwrap();
        assert!(!auto_update_setting(&conn, true).unwrap());
        assert!(!auto_update_setting(&conn, false).unwrap());
    }

    /// #305: un perfil aislado en release es un ensayo; producción conserva su valor por defecto.
    #[test]
    fn an_isolated_profile_is_a_trial_and_does_not_update_clis_by_default() {
        for id in ["com.filigranas.ide.validacion", "com.filigranas.ide.cert", "com.filigranas.ide.dev.p0"] {
            assert!(trial(id), "{id} es un ensayo");
        }
        assert_eq!(trial(PRODUCTION_ID), cfg!(debug_assertions), "producción solo es ensayo en desarrollo");
        let conn = db::open(std::path::Path::new(":memory:")).unwrap();
        assert!(!auto_update_setting(&conn, trial("com.filigranas.ide.validacion")).unwrap());
        db::set_setting(&conn, AUTO_KEY, "1").unwrap();
        assert!(auto_update_setting(&conn, trial("com.filigranas.ide.validacion")).unwrap(), "se respeta la activación expresa");
    }

    #[test]
    fn reads_each_cli_status() {
        assert!(logged_in("claude", true, "{\n  \"loggedIn\": true,\n  \"authMethod\": \"claude.ai\"\n}"));
        assert!(!logged_in("claude", true, "{ \"loggedIn\": false }"));
        assert!(logged_in("codex", true, "Logged in using ChatGPT"));
        assert!(!logged_in("codex", false, "Not logged in"));
        assert!(logged_in("devin", true, "Logged in (via Devin)."));
        assert!(logged_in("opencode", true, "┌  Credentials ~/.local/share/opencode/auth.json\n│\n●  OpenCode api\n"));
        assert!(!logged_in("opencode", true, "┌  Credentials\n│\n└  0 credentials\n"));
        assert!(logged_in("gh", true, "github.com\n  ✓ Logged in"));
        assert!(!logged_in("gh", false, "You are not logged into any GitHub hosts"));
    }

    #[test]
    fn classifies_each_update() {
        let codex = &SPECS[0];
        let v = |s: &str| Some(s.to_string());
        let up = outcome(codex, "codex-cli 0.169.0".into(), true, "Updated", v("codex-cli 0.170.0"));
        assert_eq!((up.outcome, up.detail.as_str()), ("updated", "codex-cli 0.169.0 → codex-cli 0.170.0"));
        assert_eq!(outcome(codex, "codex-cli 0.170.0".into(), true, "up to date", v("codex-cli 0.170.0")).outcome, "current");
        let failed = outcome(codex, "codex-cli 0.170.0".into(), false, "Checking…\nEBUSY: resource busy\n\n", v("codex-cli 0.170.0"));
        assert_eq!((failed.outcome, failed.detail.as_str()), ("failed", "EBUSY: resource busy"));
        assert!(SPECS.iter().filter(|s| s.update.is_some()).all(|s| matches!(s.id, "codex" | "claude" | "opencode" | "agy")));
    }



    #[test]
    fn strips_terminal_colors() {
        assert_eq!(strip_ansi("\u{1b}[0m●  OpenCode \u{1b}[90mapi"), "●  OpenCode api");
        assert_eq!(first_line("\u{1b}[0m\n┌  Credentials\n│\n●  OpenCode"), "●  OpenCode");
    }

    /// #304: la marca entre instancias pasa al PID del proceso que actualiza en cuanto existe,
    /// antes de esperar su salida.
    #[test]
    fn the_update_process_pid_is_handed_over_as_soon_as_it_is_spawned() {
        let mut seen = Vec::new();
        let out = run_for_spawned("git", &["--version"], Duration::from_secs(30), |pid| {
            // Sin `wait` aún, en Unix el hijo sigue existiendo (como mínimo, zombi). En Windows
            // un hijo ya terminado deja su handle señalado y daría `false`: no se comprueba.
            #[cfg(unix)]
            assert!(crate::cli::process_alive(pid), "el PID entregado es el del hijo");
            seen.push(pid);
        });
        assert_eq!(seen.len(), 1, "el PID se entrega una sola vez");
        assert!(seen[0] != 0 && seen[0] != std::process::id(), "es el PID del hijo, no el de la app");
        let (ok, text) = out.expect("git disponible en el entorno de pruebas");
        assert!(ok && text.contains("git version"), "la salida llega después de entregar el PID: {text}");
    }

    /// Contra las CLI instaladas: `cargo test -- --ignored real_tools --nocapture`.
    #[test]
    #[ignore]
    fn real_tools() {
        for s in &SPECS {
            let t = check(s);
            println!("{:10} instalada={} sesión={:?} · {}", t.id, t.installed, t.logged_in, t.detail);
        }
    }
}

// Destinos fijos: la interfaz no puede enviar una URL arbitraria al sistema.
fn provider_usage_url(provider: &str) -> CmdResult<&'static str> {
    match provider {
        "codex" => Ok("https://chatgpt.com/codex/settings/usage"),
        "claude" => Ok("https://claude.ai/settings/usage"),
        "agy" => Ok("https://antigravity.google/docs/plans/"),
        _ => Err("proveedor de cuota desconocido".into()),
    }
}

#[tauri::command]
pub fn provider_usage_open(provider: String) -> CmdResult<()> {
    crate::pr::open_browser(provider_usage_url(&provider)?)
}

#[cfg(test)]
mod usage_link_tests {
    use super::provider_usage_url;

    #[test]
    fn usage_management_only_opens_known_provider_destinations() {
        assert_eq!(provider_usage_url("codex").unwrap(), "https://chatgpt.com/codex/settings/usage");
        assert_eq!(provider_usage_url("claude").unwrap(), "https://claude.ai/settings/usage");
        assert_eq!(provider_usage_url("agy").unwrap(), "https://antigravity.google/docs/plans/");
        for value in ["", "https://example.com", "codex --help", "Codex"] {
            assert!(provider_usage_url(value).is_err());
        }
    }
}

#[cfg(test)]
#[path = "../tests/git_services_tls_tools_h1/tools_h1.rs"]
mod git_services_tls_tools_h1_tests;
