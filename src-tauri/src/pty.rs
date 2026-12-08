use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use rusqlite::OptionalExtension;
use serde::Serialize;
use tauri::{ipc::Channel, State};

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
    output: Arc<Mutex<Scrollback>>,
    /// Última tecla del usuario local: mientras escribe, un equipo remoto no puede hacerlo.
    local_input: Option<Instant>,
    /// Línea que un equipo remoto va tecleando, para aplicar la política a la orden completa.
    remote_line: String,
}

const SCROLLBACK: usize = 256 * 1024;
const LOCAL_PRIORITY: Duration = Duration::from_secs(2);

/// Últimos KB de salida con la posición absoluta del final, para reconectar sin perder ni repetir.
#[derive(Default)]
struct Scrollback {
    bytes: Vec<u8>,
    end: u64,
}

impl Scrollback {
    fn push(&mut self, text: &str) {
        self.bytes.extend_from_slice(text.as_bytes());
        self.end += text.len() as u64;
        // Recorta por bloques para no mover el búfer en cada lectura.
        if self.bytes.len() > 2 * SCROLLBACK {
            self.bytes.drain(..self.bytes.len() - SCROLLBACK);
        }
    }

    /// Salida desde `cursor`. `gap` avisa de que parte ya no está disponible.
    fn since(&self, cursor: u64) -> PtyOutput {
        let start = self.end - self.bytes.len() as u64;
        let gap = cursor < start || cursor > self.end;
        let from = if gap { 0 } else { (cursor - start) as usize };
        PtyOutput { data: String::from_utf8_lossy(&self.bytes[from..]).into_owned(), cursor: self.end, gap }
    }
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PtyOutput {
    pub data: String,
    pub cursor: u64,
    pub gap: bool,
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
    state: State<AppState>,
    project: String,
    session: Option<i64>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> CmdResult<u32> {
    open(&state, project, session, cols, rows, Some(on_event))
}

/// Sin canal, el terminal lo abre un equipo remoto y su salida se lee de `Scrollback`.
pub(crate) fn open(
    state: &AppState,
    project: String,
    session: Option<i64>,
    cols: u16,
    rows: u16,
    on_event: Option<Channel<PtyEvent>>,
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
            let s = crate::claude::open_session(state, id)?;
            if s.project != project_dir {
                return Err("la sesión no es de este proyecto".into());
            }
            s.worktree.ok_or("la sesión no tiene worktree propio")?
        }
        None => project_dir.clone(),
    };
    let scope = PtyScope { id: 0, host_id, project_id, cwd: dir, session_id: session, runtime: "host" };
    // El shell por defecto como shell de login, para que tenga el PATH del
    // perfil del usuario aunque la app se abra desde el Finder.
    state.ptys.spawn(CommandBuilder::new_default_prog(), project_dir, scope, cols, rows, on_event)
}

#[tauri::command]
pub fn pty_write(state: State<AppState>, id: u32, data: String) -> CmdResult<()> {
    let writer = state.ptys.open.lock().map_err(err)?.get_mut(&id).map(|p| {
        // Las respuestas automáticas de xterm empiezan por ESC y no son teclas del usuario.
        if !data.starts_with('\x1b') { p.local_input = Some(Instant::now()); }
        p.writer.clone()
    }).ok_or("el terminal ya no existe")?;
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
    /// Arranca el programa en un pseudoterminal y guarda su salida, haya o no una vista mirando.
    pub(crate) fn spawn(
        &self,
        mut cmd: CommandBuilder,
        project_root: String,
        mut scope: PtyScope,
        cols: u16,
        rows: u16,
        mut on_event: Option<Channel<PtyEvent>>,
    ) -> CmdResult<u32> {
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(err)?;
        cmd.cwd(&scope.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        let child = pair.slave.spawn_command(cmd).map_err(err)?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(err)?;
        let writer = Arc::new(Mutex::new(pair.master.take_writer().map_err(err)?));
        // ConPTY no arranca el shell hasta que el terminal dice dónde está el cursor. Sin vista
        // local contesta el host, y la pregunta no llega al cliente para que no conteste otra vez.
        let mut greet = (cfg!(windows) && on_event.is_none()).then(|| writer.clone());
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        scope.id = id;
        let output = Arc::new(Mutex::new(Scrollback::default()));
        self.open.lock().map_err(err)?.insert(
            id,
            Pty {
                master: pair.master,
                writer: writer.clone(),
                child,
                project_root,
                scope,
                output: output.clone(),
                local_input: None,
                remote_line: String::new(),
            },
        );
        #[cfg(windows)]
        self.close_console_on_exit(id);
        let ptys = self.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut pending = Vec::new();
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut text = decode(&mut pending, &buf[..n]);
                if text.contains("\x1b[6n") {
                    if let Some(writer) = greet.take() {
                        text = text.replacen("\x1b[6n", "", 1);
                        if let Ok(mut w) = writer.lock() {
                            let _ = w.write_all(b"\x1b[1;1R").and_then(|_| w.flush());
                        }
                    }
                }
                if text.is_empty() {
                    continue;
                }
                if let Ok(mut output) = output.lock() {
                    output.push(&text);
                }
                // RM-04: que la vista desaparezca no termina el shell.
                if on_event.as_ref().is_some_and(|channel| channel.send(PtyEvent::Data(text)).is_err()) {
                    on_event = None;
                }
            }
            // El shell terminó: recoger el proceso.
            let ended = ptys.open.lock().ok().and_then(|mut m| m.remove(&id));
            if let Some(mut pty) = ended {
                let _ = pty.child.wait();
            }
            if let Some(channel) = on_event {
                let _ = channel.send(PtyEvent::Exit);
            }
        });
        Ok(id)
    }

    /// ConPTY no cierra la salida cuando termina el shell: hay que soltar la consola para que
    /// el lector acabe y el terminal deje de figurar como abierto.
    #[cfg(windows)]
    fn close_console_on_exit(&self, id: u32) {
        let open = self.open.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let ended = {
                let Ok(mut open) = open.lock() else { return };
                match open.get_mut(&id).map(|pty| pty.child.try_wait()) {
                    None => return,
                    Some(Ok(None)) => None,
                    Some(_) => open.remove(&id),
                }
            };
            // Fuera del cerrojo: cerrar la consola espera a que se lea su salida.
            if ended.is_some() { return }
        });
    }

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

    /// Ejecuta `f` sobre un terminal vivo tras comprobar que es del proyecto autorizado (RM-04).
    fn in_project<T>(&self, id: u32, project: &str, f: impl FnOnce(&mut Pty) -> CmdResult<T>) -> CmdResult<T> {
        let mut open = self.open.lock().map_err(err)?;
        let Some(pty) = open.get_mut(&id) else {
            return Err("remote_target_not_found: terminal inexistente".into());
        };
        if pty.project_root != project && pty.scope.cwd != project {
            return Err("remote_target_not_found: el terminal pertenece a otro proyecto".into());
        }
        f(pty)
    }

    /// Escritura de un equipo remoto. Aplica la política a la línea acumulada, no solo al
    /// fragmento recibido. Es una barrera contra accidentes: un shell permite otras formas de
    /// ejecutar lo mismo, por eso además exige opt-in del host, rol `control` y lease.
    pub fn write_in_project(&self, id: u32, project: &str, data: &str) -> CmdResult<usize> {
        let writer = self.in_project(id, project, |pty| {
            if pty.local_input.is_some_and(|at| at.elapsed() < LOCAL_PRIORITY) {
                return Err("remote_lease_busy: el usuario del host está escribiendo en este terminal".into());
            }
            let line = format!("{}{data}", pty.remote_line);
            if crate::autoapprove::is_catastrophic_command(&line) || crate::autoapprove::publishes_remotely(&line).is_some() {
                return Err("remote_terminal_policy_denied: comando bloqueado por política de seguridad del host".into());
            }
            let rest = line.rsplit(['\r', '\n', '\x03', '\x15']).next().unwrap_or("");
            pty.remote_line = if rest.len() > 8192 { String::new() } else { rest.into() };
            Ok(pty.writer.clone())
        })?;
        let mut w = writer.lock().map_err(err)?;
        w.write_all(data.as_bytes()).and_then(|_| w.flush()).map_err(err)?;
        Ok(data.len())
    }

    pub fn resize_in_project(&self, id: u32, project: &str, cols: u16, rows: u16) -> CmdResult<()> {
        self.in_project(id, project, |pty| pty.master.resize(size(cols, rows)).map_err(err))
    }

    /// Termina el shell y lo retira de la lista.
    pub fn close_in_project(&self, id: u32, project: &str) -> CmdResult<()> {
        self.in_project(id, project, |pty| pty.child.kill().map_err(err))?;
        // Fuera del cerrojo: en Windows cerrar la consola espera a que se lea su salida.
        let ended = self.open.lock().map_err(err)?.remove(&id);
        if let Some(mut pty) = ended {
            let _ = pty.child.wait();
        }
        Ok(())
    }

    pub fn read_in_project(&self, id: u32, project: &str, cursor: u64) -> CmdResult<PtyOutput> {
        let output = self.in_project(id, project, |pty| Ok(pty.output.clone()))?;
        let output = output.lock().map_err(err)?;
        Ok(output.since(cursor))
    }

    /// Terminales del proyecto autorizado.
    pub fn list_in_project(&self, project: &str) -> CmdResult<Vec<PtyScope>> {
        let open = self.open.lock().map_err(err)?;
        let mut scopes: Vec<PtyScope> = open.values()
            .filter(|p| p.project_root == project || p.scope.cwd == project)
            .map(|p| p.scope.clone())
            .collect();
        scopes.sort_by_key(|s| s.id);
        Ok(scopes)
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
                output: Default::default(),
                local_input: None,
                remote_line: String::new(),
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

    #[test]
    fn scrollback_resumes_from_a_cursor_and_reports_gaps() {
        let mut s = Scrollback::default();
        s.push("hola ");
        let first = s.since(0);
        s.push("mundo");
        assert_eq!(s.since(first.cursor), PtyOutput { data: "mundo".into(), cursor: 10, gap: false });
        assert_eq!(s.since(10).data, "");
        assert!(s.since(99).gap, "un cursor de otra vida del terminal no se da por bueno");
        s.push(&"x".repeat(3 * SCROLLBACK));
        assert!(s.since(first.cursor).gap);
        assert_eq!(s.since(0).data.len(), SCROLLBACK);
    }

    #[cfg(windows)]
    #[test]
    fn a_finished_shell_stops_being_listed() {
        let ptys = Ptys::default();
        let cwd = crate::paths::to_string(&std::env::temp_dir());
        let scope = PtyScope { id: 0, host_id: None, project_id: None, cwd: cwd.clone(), session_id: None, runtime: "host" };
        let mut cmd = CommandBuilder::new("cmd.exe");
        cmd.args(["/c", "exit"]);
        ptys.spawn(cmd, cwd, scope, 80, 24, None).unwrap();
        let start = Instant::now();
        while ptys.has_open().unwrap() {
            assert!(start.elapsed().as_secs() < 30, "el terminal sigue abierto");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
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
                    output: Default::default(),
                    local_input: None,
                    remote_line: String::new(),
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

#[cfg(all(test, windows))]
mod tmp_probe {
    use super::*;
    #[test]
    fn probe_ctrl_c() {
        let ptys = Ptys::default();
        let cwd = crate::paths::to_string(&std::env::temp_dir());
        let (mut bad, mut slowest) = (Vec::new(), 0);
        for round in 0..200u64 {
            let scope = PtyScope { id: 0, host_id: None, project_id: None, cwd: cwd.clone(), session_id: None, runtime: "host" };
            let id = ptys.spawn(CommandBuilder::new_default_prog(), cwd.clone(), scope, 100, 30, None).unwrap();
            let delay = (round / 2 % 25) * 3;
            std::thread::sleep(std::time::Duration::from_millis(delay));
            let ctrl_c = round % 2 == 0;
            let mut writes = String::new();
            for data in ["abc", if ctrl_c { "\u{3}" } else { "" }, "echo hola-x\r"] {
                if let Err(e) = ptys.write_in_project(id, &cwd, data) { writes += &e; }
            }
            let t = Instant::now();
            let mut out;
            loop {
                out = ptys.read_in_project(id, &cwd, 0).map(|o| o.data).unwrap_or("TERMINADO".into());
                if out.contains("hola-x") || out == "TERMINADO" || t.elapsed().as_secs() >= 12 { break; }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            slowest = slowest.max(t.elapsed().as_millis());
            if !out.contains("hola-x") { bad.push(format!("ctrl_c={ctrl_c} delay={delay} {writes} {out:?}")); }
            let _ = ptys.close_in_project(id, &cwd);
            if bad.len() > 7 { break; }
        }
        panic!("SONDA slowest={slowest}ms bad={bad:#?}");
    }
}
