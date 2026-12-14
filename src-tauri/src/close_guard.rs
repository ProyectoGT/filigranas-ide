//! Cierre con archivos sin guardar (F09, D04).
//!
//! El editor avisa al núcleo cuántos archivos tiene modificados. Mientras
//! haya alguno, cerrar la ventana o salir de la app (⌘Q, menú, botón de
//! Windows) se detiene y la interfaz pregunta: Guardar, Conservar borrador o
//! Descartar. Solo después de esa decisión se sale de verdad.
//!
//! Fuera de alcance: una caída o un cierre forzoso del sistema no pasan por
//! aquí; el borrador conservado solo existe si el usuario lo eligió.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tauri::menu::{Menu, MenuEvent, MenuItem, MenuItemKind};
use tauri::{AppHandle, Emitter, Runtime};

/// Evento que pide a la interfaz decidir qué hacer con lo pendiente.
pub const EVENT: &str = "close-guard";

#[derive(Default)]
pub struct Guard {
    unsaved: AtomicUsize,
    confirmed: AtomicBool,
}

impl Guard {
    pub fn set_unsaved(&self, count: usize) {
        self.unsaved.store(count, Ordering::SeqCst);
        // Una confirmación anterior solo autorizó aquel cierre concreto; si la
        // salida no llegó a efectuarse, el trabajo recién reportado vuelve a
        // pedir decisión en lugar de heredar la autorización caducada.
        self.confirmed.store(false, Ordering::SeqCst);
    }

    pub fn unsaved(&self) -> usize {
        self.unsaved.load(Ordering::SeqCst)
    }

    /// Una petición de cierre debe detenerse si hay trabajo sin decidir.
    pub fn intercept(&self) -> bool {
        !self.confirmed.load(Ordering::SeqCst) && self.unsaved() > 0
    }

    pub fn confirm(&self) {
        self.confirmed.store(true, Ordering::SeqCst);
    }
}

pub static GUARD: Guard = Guard { unsaved: AtomicUsize::new(0), confirmed: AtomicBool::new(false) };

/// Avisa a la interfaz; devuelve si el cierre debe detenerse.
pub fn request<R: Runtime>(app: &AppHandle<R>) -> bool {
    if !GUARD.intercept() {
        return false;
    }
    let _ = app.emit(EVENT, GUARD.unsaved());
    true
}

/// Identificador del «Salir» propio del menú de macOS.
pub const QUIT_ID: &str = "filigranas.quit";

/// macOS: el «Salir» predefinido (⌘Q) llama a `terminate:` y termina el
/// proceso sin emitir `ExitRequested`, así que se salta la protección. Se
/// sustituye por un elemento propio que pasa por [`request`].
/// Limitación conocida: «Salir» desde el Dock sigue usando `terminate:`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(first)) = menu.items()?.into_iter().next() {
        let items = first.items()?;
        if let Some(pos) = items.iter().rposition(|i| matches!(i, MenuItemKind::Predefined(_))) {
            first.remove_at(pos)?;
            let name = app.package_info().name.clone();
            let quit = MenuItem::with_id(app, QUIT_ID, format!("Salir de {name}"), true, Some("CmdOrCtrl+Q"))?;
            first.insert(&quit, pos)?;
        }
    }
    Ok(menu)
}

pub fn on_menu<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    if event.id() == QUIT_ID && !request(app) {
        app.exit(0);
    }
}

#[tauri::command]
pub fn editor_unsaved(count: usize) {
    GUARD.set_unsaved(count);
}

/// La interfaz ya resolvió lo pendiente (guardado, conservado o descartado).
#[tauri::command]
pub fn close_confirmed(app: AppHandle) {
    GUARD.confirm();
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn f09_closing_with_unsaved_files_waits_for_a_decision() {
        let guard = Guard::default();
        assert!(!guard.intercept(), "sin cambios se cierra directamente");
        guard.set_unsaved(2);
        assert!(guard.intercept(), "con archivos sin guardar el cierre espera una decisión");
        guard.set_unsaved(0);
        assert!(!guard.intercept(), "al guardarlo todo vuelve a cerrar sin preguntar");
        guard.set_unsaved(1);
        guard.confirm();
        assert!(!guard.intercept(), "tras decidir, el cierre sigue adelante");
    }
}

/// RF-28 / CA-04: matriz de cierre sin guardar (`docs/validacion-v41/escritorio-nucleo.md`).
#[cfg(test)]
#[path = "../tests/escritorio_nucleo_v41/close_guard.rs"]
mod escritorio_nucleo_v41;
