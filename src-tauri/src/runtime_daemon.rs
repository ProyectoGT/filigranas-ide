//! Runtime en segundo plano (RM-04, HALL-187): cerrar la ventana no termina los trabajos.
//!
//! El proceso que tiene el cerrojo del perfil es el único runtime: posee SQLite, agentes,
//! terminales y cola. La ventana es una vista que se oculta y se recupera. No se lanza un
//! segundo proceso que duplique esos dueños. Es opt-in y `Detener` sigue siendo explícito.
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::{db, err, AppState, CmdResult};

const KEY: &str = "runtime.background";
const TRAY: &str = "runtime";
/// Arranca sin mostrar la ventana (solo si el modo está activado).
pub const FLAG: &str = "--background";

pub fn enabled(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .and_then(|state| state.db.lock().ok().and_then(|conn| db::get_setting(&conn, KEY).ok().flatten()))
        .as_deref() == Some("true")
}

pub fn started_hidden() -> bool {
    std::env::args().any(|arg| arg == FLAG)
}

/// Al cerrar la ventana: la oculta y devuelve `true` si el runtime debe seguir.
pub fn keep_running(window: &tauri::Window) -> bool {
    enabled(window.app_handle()) && window.hide().is_ok()
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Termina el runtime. Con trabajo activo pide confirmación.
fn stop(app: &AppHandle) {
    let active = crate::updates::update_blockers(app.state()).unwrap_or_default();
    if active.is_empty() {
        app.exit(0);
        return;
    }
    // El cierre con archivos sin guardar se decide en la ventana.
    if crate::close_guard::GUARD.unsaved() > 0 { show(app); }
    let exit = app.clone();
    app.dialog()
        .message(format!("Se interrumpirá el trabajo en curso:\n• {}", active.join("\n• ")))
        .title("Detener Filigranas")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Detener".into(), "Seguir trabajando".into()))
        .show(move |confirmed| if confirmed { exit.exit(0) });
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    if app.tray_by_id(TRAY).is_some() { return Ok(()); }
    let menu = Menu::with_items(app, &[
        &MenuItem::with_id(app, "runtime.show", "Abrir Filigranas", true, None::<&str>)?,
        &MenuItem::with_id(app, "runtime.stop", "Detener runtime…", true, None::<&str>)?,
    ])?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Filigranas sigue trabajando")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "runtime.show" => show(app),
            "runtime.stop" => stop(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = event { show(tray.app_handle()); }
        });
    if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
    tray.build(app)?;
    Ok(())
}

/// Activa el icono de bandeja y la señal para recuperar la ventana.
fn activate(app: &AppHandle) -> CmdResult<()> {
    tray(app).map_err(err)?;
    let control = app.state::<Control>();
    let mut control = control.0.lock().map_err(err)?;
    if control.is_none() {
        let handle = app.clone();
        *control = Some(listen(&app.path().app_data_dir().map_err(err)?, move || show(&handle))?);
    }
    Ok(())
}

/// Al arrancar. Sin el modo activado la ventana siempre se muestra.
pub fn setup(app: &AppHandle) {
    let ready = enabled(app) && activate(app).map_err(|e| {
        crate::diag::warn("runtime", "segundo plano no disponible", json!({ "error": e }));
    }).is_ok();
    if started_hidden() && !ready { show(app); }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    /// Cerrar la ventana deja el runtime trabajando.
    background: bool,
    window_visible: bool,
    pid: u32,
    /// Trabajo que se interrumpiría al detenerlo.
    active: Vec<String>,
}

#[tauri::command]
pub fn runtime_status(app: AppHandle) -> CmdResult<RuntimeStatus> {
    Ok(RuntimeStatus {
        background: enabled(&app),
        window_visible: app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false),
        pid: std::process::id(),
        active: crate::updates::update_blockers(app.state())?,
    })
}

#[tauri::command]
pub fn runtime_background(app: AppHandle, enabled: bool) -> CmdResult<RuntimeStatus> {
    if enabled { activate(&app)?; }
    db::set_setting(&*app.state::<AppState>().db.lock().map_err(err)?, KEY, if enabled { "true" } else { "false" }).map_err(err)?;
    if !enabled {
        app.remove_tray_by_id(TRAY);
        *app.state::<Control>().0.lock().map_err(err)? = None;
        show(&app);
    }
    runtime_status(app)
}

/// Detiene el runtime; con trabajo activo lo confirma el usuario en un diálogo del sistema.
#[tauri::command]
pub fn runtime_stop(app: AppHandle) {
    stop(&app);
}

// ---------------------------------------------------------------- segunda apertura

/// Escucha local que recupera la ventana cuando el usuario vuelve a abrir la aplicación.
#[derive(Default)]
pub struct Control(std::sync::Mutex<Option<Listening>>);

pub struct Listening {
    file: PathBuf,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl Drop for Listening {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::SeqCst);
        let _ = std::fs::remove_file(&self.file);
    }
}

#[derive(Serialize, Deserialize)]
struct Endpoint {
    port: u16,
    token: String,
}

fn endpoint(dir: &Path) -> PathBuf {
    dir.join("runtime.json")
}

/// Loopback con un testigo en la carpeta privada del perfil. Solo sabe mostrar la ventana.
fn listen(dir: &Path, on_show: impl Fn() + Send + 'static) -> CmdResult<Listening> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(err)?;
    listener.set_nonblocking(true).map_err(err)?;
    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let info = Endpoint { port: listener.local_addr().map_err(err)?.port(), token: token.clone() };
    let file = endpoint(dir);
    let _ = std::fs::remove_file(&file);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&file).and_then(|mut f| f.write_all(&serde_json::to_vec(&info)?)).map_err(err)?;
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stopping = stop.clone();
    std::thread::Builder::new().name("filigranas-runtime".into()).spawn(move || {
        while !stopping.load(std::sync::atomic::Ordering::SeqCst) {
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            };
            let _ = stream.set_nonblocking(false);
            let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
            let mut given = [0u8; 64];
            if stream.read_exact(&mut given).is_ok() && given == token.as_bytes() {
                on_show();
                let _ = stream.write_all(b"ok");
            }
        }
    }).map_err(err)?;
    Ok(Listening { file, stop })
}

/// Segunda apertura con el perfil ocupado: pide al runtime vivo que muestre su ventana.
pub fn signal_running(dir: &Path) -> bool {
    let Some(info) = std::fs::read(endpoint(dir)).ok().and_then(|raw| serde_json::from_slice::<Endpoint>(&raw).ok()) else { return false };
    let Ok(mut stream) = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, info.port).into(), Duration::from_secs(1)) else { return false };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut reply = [0u8; 2];
    stream.write_all(info.token.as_bytes()).is_ok() && stream.read_exact(&mut reply).is_ok() && &reply == b"ok"
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{atomic::{AtomicUsize, Ordering}, Arc};

    #[test]
    fn reopening_the_app_shows_the_running_window_only_with_the_profile_token() {
        let dir = std::env::temp_dir().join(format!("filigranas-runtime-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!signal_running(&dir), "sin runtime no hay a quién avisar");
        let shown = Arc::new(AtomicUsize::new(0));
        let count = shown.clone();
        let listening = listen(&dir, move || { count.fetch_add(1, Ordering::SeqCst); }).unwrap();
        assert!(signal_running(&dir));
        assert_eq!(shown.load(Ordering::SeqCst), 1);
        let mut info: Endpoint = serde_json::from_slice(&std::fs::read(endpoint(&dir)).unwrap()).unwrap();
        info.token = "0".repeat(64);
        std::fs::write(endpoint(&dir), serde_json::to_vec(&info).unwrap()).unwrap();
        assert!(!signal_running(&dir));
        assert_eq!(shown.load(Ordering::SeqCst), 1);
        drop(listening);
        assert!(!endpoint(&dir).exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
