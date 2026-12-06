use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use rusqlite::OptionalExtension;
use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Manager, State};

use crate::{db, err, workspace::project_path, AppState, CmdResult};

// Terminales reales: el shell del usuario en un pseudoterminal, con la
// carpeta del proyecto como directorio de trabajo. La salida llega a la
// interfaz por un canal propio de cada terminal.

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PtyScope {
    pub id: u32,
    pub host_id: Option<String>,
    pub project_id: Option<String>,
    pub cwd: String,
    pub session_id: Option<i64>,
    pub runtime: &'static str,
}

struct Pty {
    master: Box<dyn MasterPty + Send>,
    /// Bloqueo propio: escribir puede bloquear si el programa no lee, y no
    /// debe frenar a los demás terminales.
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Box<dyn Child + Send + Sync>,
    project_root: String,
    scope: PtyScope,
}

#[derive(Default, Clone)]
pub struct Ptys {
    next: Arc<AtomicU32>,
    open: Arc<Mutex<HashMap<u32, Pty>>>,
}

impl Ptys {
    /// H1 / HALL-031: termina todos los pseudoterminales abiertos al salir de la aplicación.
    pub fn shutdown(&self) {
        if let Ok(mut map) = self.open.lock() {
            for (_, mut pty) in map.drain() {
                let _ = pty.child.kill();
            }
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", content = "data", rename_all = "camelCase")]
pub enum PtyEvent {
    Data(String),
    Exit,
}

/// Separa la parte UTF-8 válida de un bloque leído. Un carácter partido
/// entre dos lecturas se guarda en `pending` para la siguiente; los bytes
/// que nunca serán válidos se sustituyen por «�».
fn decode(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();
    let mut rest: &[u8] = pending;
    loop {
        match std::str::from_utf8(rest) {
            Ok(s) => {
                out.push_str(s);
                rest = &[];
                break;
            }
            Err(e) => {
                let (ok, bad) = rest.split_at(e.valid_up_to());
                out.push_str(std::str::from_utf8(ok).unwrap_or_default());
                match e.error_len() {
                    Some(n) => {
                        out.push('\u{FFFD}');
                        rest = &bad[n..];
                    }
                    None => {
                        rest = bad; // incompleto: esperar más bytes
                        break;
                    }
                }
            }
        }
    }
    *pending = rest.to_vec();
    out
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

/// Abre un terminal en el proyecto y devuelve su identificador.
#[tauri::command]
pub fn pty_open(
    app: AppHandle,
    state: State<AppState>,
    project: String,
    session: Option<i64>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> CmdResult<u32> {
    let _update = crate::updates::PROCESS_GATE.lock().map_err(err)?;
    if crate::updates::INSTALLING.load(Ordering::SeqCst) { return Err("instalando actualización".into()); }
    let (project_dir, host_id, project_id) = {
        let conn = state.db.lock().map_err(err)?;
        let dir = project_path(&conn, &project)?;
        let host_id = db::get_setting(&conn, "runtime.host-id").map_err(err)?;
        let project_id = conn
            .query_row("SELECT project_id FROM projects WHERE path=?1", [&dir], |r| {
                r.get::<_, Option<String>>(0)
            })
            .optional()
            .map_err(err)?
            .flatten();
        (dir, host_id, project_id)
    };
    // Terminal de una sesión aislada: en su worktree (registrado por el IDE).
    let dir = match session {
        Some(id) => {
            let s = crate::claude::open_session(&state, id)?;
            if s.project != project_dir {
                return Err("la sesión no es de este proyecto".into());
            }
            s.worktree.ok_or("la sesión no tiene worktree propio")?
        }
        None => project_dir.clone(),
    };
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(err)?;
    // El shell por defecto como shell de login, para que tenga el PATH del
    // perfil del usuario aunque la app se abra desde el Finder.
    let mut cmd = CommandBuilder::new_default_prog();
    cmd.cwd(&dir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    let child = pair.slave.spawn_command(cmd).map_err(err)?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(err)?;
    let writer = pair.master.take_writer().map_err(err)?;

    let ptys = &state.ptys;
    let id = ptys.next.fetch_add(1, Ordering::Relaxed);
    let scope = PtyScope {
        id,
        host_id,
        project_id,
        cwd: dir,
        session_id: session,
        runtime: "host",
    };
    ptys.open.lock().map_err(err)?.insert(
        id,
        Pty {
            master: pair.master,
            writer: Arc::new(Mutex::new(writer)),
            child,
            project_root: project_dir,
            scope,
        },
    );

    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut pending = Vec::new();
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            let text = decode(&mut pending, &buf[..n]);
            if !text.is_empty() && on_event.send(PtyEvent::Data(text)).is_err() {
                break;
            }
        }
        // El shell terminó (o la ventana se cerró): recoger el proceso.
        if let Some(mut pty) = app.state::<AppState>().ptys.open.lock().ok().and_then(|mut m| m.remove(&id)) {
            let _ = pty.child.wait();
        }
        let _ = on_event.send(PtyEvent::Exit);
    });
    Ok(id)
}

#[tauri::command]
pub fn pty_write(state: State<AppState>, id: u32, data: String) -> CmdResult<()> {
    let writer = state.ptys.open.lock().map_err(err)?.get(&id).map(|p| p.writer.clone()).ok_or("el terminal ya no existe")?;
    let mut w = writer.lock().map_err(err)?;
    w.write_all(data.as_bytes()).and_then(|_| w.flush()).map_err(err)
}

#[tauri::command]
pub fn pty_resize(state: State<AppState>, id: u32, cols: u16, rows: u16) -> CmdResult<()> {
    let open = state.ptys.open.lock().map_err(err)?;
    match open.get(&id) {
        Some(pty) => pty.master.resize(size(cols, rows)).map_err(err),
        None => Ok(()),
    }
}

/// Termina el shell. El hilo lector ve el fin de la salida y lo recoge.
#[tauri::command]
pub fn pty_close(state: State<AppState>, id: u32) -> CmdResult<()> {
    if let Some(pty) = state.ptys.open.lock().map_err(err)?.get_mut(&id) {
        let _ = pty.child.kill();
    }
    Ok(())
}

/// PID del shell de un terminal, para mostrarlo en su cabecera.
#[tauri::command]
pub fn pty_pid(state: State<AppState>, id: u32) -> CmdResult<Option<u32>> {
    Ok(state.ptys.open.lock().map_err(err)?.get(&id).and_then(|pty| pty.child.process_id()))
}

/// Si el terminal tiene una orden en primer plano (el grupo de procesos del
/// terminal ya no es el del shell). En Windows, si el shell tiene procesos hijos.
#[tauri::command]
pub fn pty_busy(state: State<AppState>, id: u32) -> CmdResult<Option<bool>> {
    let open = state.ptys.open.lock().map_err(err)?;
    let Some(pty) = open.get(&id) else { return Ok(None) };
    #[cfg(unix)]
    {
        let shell = pty.child.process_id();
        Ok(match (pty.master.process_group_leader(), shell) { (Some(fg), Some(sh)) => Some(fg as u32 != sh), _ => None })
    }
    #[cfg(windows)]
    { Ok(pty.child.process_id().and_then(has_children)) }
    #[cfg(not(any(unix, windows)))]
    { let _ = pty; Ok(None) }
}

/// Windows: hay una orden en marcha si el shell tiene algún proceso hijo
/// (salvo el anfitrión de consola).
#[cfg(windows)]
fn has_children(pid: u32) -> Option<bool> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    // SAFETY: instantánea de procesos de solo lectura; la estructura se
    // inicializa con su tamaño y el identificador se cierra siempre.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE { return None; }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = false;
        let mut ok = Process32FirstW(snap, &mut e) != 0;
        while ok {
            if e.th32ParentProcessID == pid {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                let name = String::from_utf16_lossy(&e.szExeFile[..len]).to_ascii_lowercase();
                if name != "conhost.exe" && name != "openconsole.exe" { found = true; break; }
            }
            ok = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
        Some(found)
    }
}

/// Lista los terminales activos con su identidad y ámbito de host/proyecto/checkout.
#[tauri::command]
pub fn pty_scopes(state: State<AppState>) -> CmdResult<Vec<PtyScope>> {
    state.ptys.list_scopes()
}

impl Ptys {
    pub fn has_open(&self) -> CmdResult<bool> {
        Ok(!self.open.lock().map_err(err)?.is_empty())
    }

    pub fn list_scopes(&self) -> CmdResult<Vec<PtyScope>> {
        let mut scopes: Vec<PtyScope> = self
            .open
            .lock()
            .map_err(err)?
            .values()
            .map(|p| p.scope.clone())
            .collect();
        scopes.sort_by_key(|s| s.id);
        Ok(scopes)
    }

    /// Escribe en un terminal vivo verificando que pertenece al proyecto autorizado (Remote RM-04).
    pub fn write_in_project(&self, id: u32, project: &str, data: &str) -> CmdResult<usize> {
        let writer = {
            let open = self.open.lock().map_err(err)?;
            let Some(pty) = open.get(&id) else {
                return Err("remote_target_not_found: terminal inexistente".into());
            };
            if pty.project_root != project && pty.scope.cwd != project {
                return Err("remote_target_not_found: el terminal pertenece a otro proyecto".into());
            }
            pty.writer.clone()
        };
        let mut w = writer.lock().map_err(err)?;
        w.write_all(data.as_bytes()).and_then(|_| w.flush()).map_err(err)?;
        Ok(data.len())
    }

    /// Redimensiona un terminal vivo verificando que pertenece al proyecto autorizado (Remote RM-04).
    pub fn resize_in_project(&self, id: u32, project: &str, cols: u16, rows: u16) -> CmdResult<()> {
        let open = self.open.lock().map_err(err)?;
        let Some(pty) = open.get(&id) else {
            return Err("remote_target_not_found: terminal inexistente".into());
        };
        if pty.project_root != project && pty.scope.cwd != project {
            return Err("remote_target_not_found: el terminal pertenece a otro proyecto".into());
        }
        pty.master.resize(size(cols, rows)).map_err(err)
    }

    #[cfg(all(test, unix))]
    pub fn open_test_shell(
        &self,
        project: &str,
        script: &str,
    ) -> CmdResult<(u32, Box<dyn Read + Send>)> {
        let dir = std::env::temp_dir();
        let pair = native_pty_system().openpty(size(80, 24)).map_err(err)?;
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", script]);
        cmd.cwd(&dir);
        let child = pair.slave.spawn_command(cmd).map_err(err)?;
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(err)?;
        let writer = pair.master.take_writer().map_err(err)?;
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.open.lock().map_err(err)?.insert(
            id,
            Pty {
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                child,
                project_root: project.to_string(),
                scope: PtyScope {
                    id,
                    host_id: Some("test-host".into()),
                    project_id: Some(project.to_string()),
                    cwd: crate::paths::to_string(&dir),
                    session_id: None,
                    runtime: "host",
                },
            },
        );
        Ok((id, reader))
    }

    #[cfg(all(test, unix))]
    pub fn close_test_pty(&self, id: u32) {
        if let Some(mut pty) = self.open.lock().ok().and_then(|mut m| m.remove(&id)) {
            let _ = pty.child.kill();
            let _ = pty.child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_joins_split_characters() {
        let bytes = "añ€".as_bytes(); // 1 + 2 + 3 bytes
        let mut pending = Vec::new();
        assert_eq!(decode(&mut pending, &bytes[..2]), "a");
        assert_eq!(decode(&mut pending, &bytes[2..4]), "ñ");
        assert_eq!(decode(&mut pending, &bytes[4..]), "€");
        assert!(pending.is_empty());
        assert_eq!(decode(&mut pending, b"x\xffy"), "x\u{FFFD}y");
    }

    #[cfg(unix)]
    #[test]
    fn shell_runs_in_project_dir() {
        let dir = std::env::temp_dir();
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", "pwd"]);
        cmd.cwd(&dir);
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let (mut out, mut pending, mut buf) = (String::new(), Vec::new(), [0u8; 1024]);
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            out += &decode(&mut pending, &buf[..n]);
            if out.contains('\n') {
                break;
            }
        }
        child.wait().unwrap();
        let want = crate::paths::canonical(&dir).unwrap();
        assert_eq!(crate::paths::canonical(std::path::Path::new(out.trim())).unwrap(), want);
    }

    #[cfg(unix)]
    #[test]
    fn list_scopes_returns_sorted_metadata_and_clears_on_remove() {
        let dir = std::env::temp_dir();
        let dir_str = crate::paths::to_string(&dir);
        let ptys = Ptys::default();

        for (id, project_id, session_id) in [(2u32, "proj-b", Some(10)), (1u32, "proj-a", None)] {
            let pair = native_pty_system().openpty(size(80, 24)).unwrap();
            let mut cmd = CommandBuilder::new("/bin/sh");
            cmd.args(["-c", "true"]);
            cmd.cwd(&dir);
            let child = pair.slave.spawn_command(cmd).unwrap();
            drop(pair.slave);
            let writer = pair.master.take_writer().unwrap();
            ptys.open.lock().unwrap().insert(
                id,
                Pty {
                    master: pair.master,
                    writer: Arc::new(Mutex::new(writer)),
                    child,
                    project_root: dir_str.clone(),
                    scope: PtyScope {
                        id,
                        host_id: Some("host-1".into()),
                        project_id: Some(project_id.into()),
                        cwd: dir_str.clone(),
                        session_id,
                        runtime: "host",
                    },
                },
            );
        }

        let scopes = ptys.list_scopes().unwrap();
        assert_eq!(scopes.len(), 2);
        assert_eq!(scopes[0].id, 1);
        assert_eq!(scopes[0].project_id.as_deref(), Some("proj-a"));
        assert_eq!(scopes[0].runtime, "host");
        assert_eq!(scopes[1].id, 2);
        assert_eq!(scopes[1].session_id, Some(10));

        for id in [1u32, 2u32] {
            if let Some(mut pty) = ptys.open.lock().unwrap().remove(&id) {
                let _ = pty.child.wait();
            }
        }
        assert!(ptys.list_scopes().unwrap().is_empty());
    }
}
