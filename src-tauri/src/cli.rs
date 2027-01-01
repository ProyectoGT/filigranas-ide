use std::collections::HashSet;
use std::ffi::OsStr;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

/// Plazo de una actualización (descarga incluida).
pub(crate) const UPDATE_LIMIT: Duration = Duration::from_secs(300);

/// Punto único para crear un proceso hijo (`clippy.toml` prohíbe
/// `Command::new` fuera de aquí). La build de release de Windows no tiene
/// consola: sin `CREATE_NO_WINDOW`, cada hijo de consola abriría su ventana.
/// `creation_flags` sustituye el valor: quien lo cambie debe conservar este.
/// Los terminales integrados usan `portable-pty` y no pasan por aquí.
///
/// Ningún hijo hereda las variables con las que Git localiza un repositorio:
/// cada llamada fija su carpeta con `current_dir`. Si Filigranas o sus pruebas
/// se lanzan desde `git rebase -x`, un *hook* o `git bisect run`, `GIT_DIR`
/// apuntaría al repositorio real y los `git init/commit/config/push` de las
/// pruebas lo modificarían (incidente del 2026-12-07). Quien necesite una de
/// estas variables la fija después con `.env(...)`.
pub(crate) fn command(program: impl AsRef<OsStr>) -> Command {
    #[allow(clippy::disallowed_methods)]
    let mut command = Command::new(program);
    for name in GIT_LOCAL_ENV {
        command.env_remove(name);
    }
    #[cfg(test)]
    {
        command.env("GIT_CONFIG_NOSYSTEM", "1");
        #[cfg(windows)]
        command.env("GIT_CONFIG_GLOBAL", "NUL");
        #[cfg(not(windows))]
        command.env("GIT_CONFIG_GLOBAL", "/dev/null");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command
}

/// Salida de `git rev-parse --local-env-vars` (Git 2.54) más variables de cuarentena/espacio de nombres.
const GIT_LOCAL_ENV: [&str; 18] = [
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT",
    "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE",
    "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE",
    "GIT_COMMON_DIR", "GIT_SUPER_PREFIX", "GIT_QUARANTINE_PATH", "GIT_NAMESPACE",
];

/// Programa externo listo para lanzar. En Windows, `Command` solo busca
/// `.exe` en el PATH y las CLI pueden instalarse como `.cmd`: se resuelve la
/// ruta completa a mano. En macOS basta el nombre con el PATH de login.
/// Si la CLI se está actualizando, espera a que termine antes de lanzarla.
pub(crate) fn program(name: &str) -> std::path::PathBuf {
    wait_update(name);
    resolve(name)
}

/// Como [`program`], sin esperar a una actualización en curso.
pub(crate) fn resolve(name: &str) -> std::path::PathBuf {
    #[cfg(windows)]
    {
        let path = login_path().map(std::ffi::OsString::from).or_else(|| std::env::var_os("PATH")).unwrap_or_default();
        for dir in std::env::split_paths(&path) {
            for ext in ["exe", "cmd", "bat"] {
                let candidate = dir.join(format!("{name}.{ext}"));
                if candidate.is_file() {
                    return candidate;
                }
            }
        }
    }
    std::path::PathBuf::from(name)
}

/// Una app abierta desde Finder puede heredar un PATH sin las CLI del usuario.
/// En Windows, el PATH heredado se congela al arrancar el proceso padre
/// (Explorer, terminal, VS Code): una CLI instalada después, como Codex, no
/// aparecería. Se relee del registro en cada llamada.
#[cfg(windows)]
pub(crate) fn login_path() -> Option<&'static str> {
    static PATH: Mutex<Option<&'static str>> = Mutex::new(None);
    let fresh = windows_path(std::env::var("PATH").ok(), registry_path())?;
    let mut cached = PATH.lock().ok()?;
    match *cached {
        Some(old) if old == fresh => {}
        // Solo se reserva memoria nueva cuando el PATH cambia, algo raro.
        _ => *cached = Some(Box::leak(fresh.into_boxed_str())),
    }
    *cached
}

/// PATH heredado seguido del de sistema y el de usuario, sin repetidos.
#[cfg(windows)]
fn windows_path(inherited: Option<String>, registry: [Option<String>; 2]) -> Option<String> {
    let mut seen = HashSet::new();
    let dirs: Vec<String> = inherited
        .into_iter()
        .chain(registry.into_iter().flatten())
        .flat_map(|p| p.split(';').map(str::to_owned).collect::<Vec<_>>())
        .filter(|d| !d.trim().is_empty() && seen.insert(d.trim().trim_end_matches('\\').to_lowercase()))
        .collect();
    (!dirs.is_empty()).then(|| dirs.join(";"))
}

/// PATH de sistema y de usuario del registro, con variables expandidas.
#[cfg(windows)]
fn registry_path() -> [Option<String>; 2] {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};
    fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }
    fn read(root: HKEY, key: &str) -> Option<String> {
        let (key, name) = (wide(key), wide("Path"));
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ;
        let mut size = 0u32;
        // SAFETY: cadenas terminadas en NUL; la primera llamada solo pide el tamaño.
        if unsafe { RegGetValueW(root, key.as_ptr(), name.as_ptr(), flags, std::ptr::null_mut(), std::ptr::null_mut(), &mut size) } != 0 { return None; }
        let mut buf = vec![0u16; size as usize / 2 + 1];
        size = (buf.len() * 2) as u32;
        // SAFETY: `buf` tiene `size` bytes disponibles.
        if unsafe { RegGetValueW(root, key.as_ptr(), name.as_ptr(), flags, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) } != 0 { return None; }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }
    [
        read(HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
        read(HKEY_CURRENT_USER, "Environment"),
    ]
}

/// Una app abierta desde Finder puede heredar un PATH sin las CLI del usuario.
#[cfg(not(windows))]
pub(crate) fn login_path() -> Option<&'static str> {
    static PATH: OnceLock<Option<String>> = OnceLock::new();
    PATH.get_or_init(|| {
        #[cfg(unix)]
        {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
            let mut probe = command(shell);
            probe.args(["-ilc", "printf '\\n<<%s>>' \"$PATH\""]);
            let found = capture_marked_path(probe, LOGIN_PATH_LIMIT);
            with_install_dirs(found.or_else(|| std::env::var("PATH").ok()), std::env::var_os("HOME").map(Into::into))
        }
        #[cfg(not(unix))]
        None
    })
    .as_deref()
}

/// Añade al final las carpetas donde dejan sus CLI los instaladores oficiales (#405). El PATH
/// se lee una sola vez: sin ellas, un agente instalado desde la app no se vería hasta reiniciar.
#[cfg(unix)]
fn with_install_dirs(path: Option<String>, home: Option<std::path::PathBuf>) -> Option<String> {
    let (mut path, home) = (path?, home?);
    for dir in [".local/bin", ".opencode/bin"].map(|dir| home.join(dir).to_string_lossy().into_owned()) {
        if !path.split(':').any(|known| known == dir) {
            path.push(':');
            path.push_str(&dir);
        }
    }
    Some(path)
}

/// Plazo del shell de inicio que descubre el `PATH`. Un `.zshrc` bloqueado no puede
/// dejar colgado cada arranque de proveedor (el resultado se guarda en un `OnceLock`).
#[cfg(unix)]
const LOGIN_PATH_LIMIT: Duration = Duration::from_secs(10);

/// Ejecuta la sonda del `PATH` y devuelve el texto entre `<<` y `>>`.
#[cfg(unix)]
fn capture_marked_path(mut probe: Command, limit: Duration) -> Option<String> {
    use std::io::Read;
    use std::os::unix::process::CommandExt;
    let mut child = probe.process_group(0).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let stdout = child.stdout.take()?;
    let (sender, received) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.take(256 * 1024).read_to_end(&mut bytes);
        let _ = sender.send(bytes);
    });
    let bytes = received.recv_timeout(limit).ok();
    // Antes de recoger al hijo su pid sigue reservado: el grupo no puede ser ajeno.
    // Así no quedan vivos trabajos en segundo plano lanzados por los ficheros rc.
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
    let bytes = bytes?;
    let text = String::from_utf8_lossy(&bytes);
    let start = text.rfind("<<")? + 2;
    let end = start + text[start..].find(">>")?;
    Some(text[start..end].to_string())
}

fn updating() -> &'static (Mutex<HashSet<&'static str>>, Condvar) {
    static UPDATING: OnceLock<(Mutex<HashSet<&'static str>>, Condvar)> = OnceLock::new();
    UPDATING.get_or_init(Default::default)
}

/// Bloquea hasta que termine la actualización en curso de `name`, si la hay,
/// para no lanzar la CLI mientras se reemplaza su ejecutable.
fn wait_update(name: &str) {
    let (lock, done) = updating();
    if let Ok(guard) = lock.lock() {
        let _ = done.wait_timeout_while(guard, UPDATE_LIMIT + Duration::from_secs(30), |set| set.contains(name));
    }
}

fn update_in_progress(name: &str) -> bool {
    updating().0.lock().map(|set| set.contains(name)).unwrap_or(false)
}

/// Como [`program`], pero devuelve además `lock` tomado sin ninguna
/// actualización de `name` en curso. La espera se hace **sin** el cerrojo:
/// quien lo necesite mientras tanto (p. ej. `shutdown` al cerrar la app) no
/// queda detrás de una actualización que puede durar minutos (#301).
pub(crate) fn program_locked<'a, T>(name: &str, lock: &'a Mutex<T>) -> Result<(std::path::PathBuf, MutexGuard<'a, T>), String> {
    // Una actualización puede empezar entre la espera y el cerrojo: se vuelve a esperar.
    for _ in 0..3 {
        wait_update(name);
        let guard = lock.lock().map_err(|e| e.to_string())?;
        if !update_in_progress(name) {
            return Ok((resolve(name), guard));
        }
    }
    // Como `program`: tras una última espera se lanza igualmente.
    wait_update(name);
    let guard = lock.lock().map_err(|e| e.to_string())?;
    Ok((resolve(name), guard))
}

/// Marca de actualización en curso; se retira al soltarla.
pub(crate) struct UpdateGate(&'static str);

impl UpdateGate {
    pub(crate) fn take(id: &'static str) -> Option<Self> {
        // Sin `then_some`: crearía la marca aunque ya hubiera otra, y al
        // soltarla, con el cerrojo aún tomado, se bloquearía y borraría la ajena.
        let _install = crate::updates::PROCESS_GATE.lock().ok()?;
        if crate::updates::INSTALLING.load(std::sync::atomic::Ordering::SeqCst) { return None; }
        let fresh = updating().0.lock().ok()?.insert(id);
        if fresh { Some(Self(id)) } else { None }
    }
}

impl Drop for UpdateGate {
    fn drop(&mut self) {
        let (lock, done) = updating();
        if let Ok(mut set) = lock.lock() {
            set.remove(self.0);
        }
        done.notify_all();
    }
}

/// Marca **entre instancias** de una actualización en curso (#304). `UpdateGate`
/// solo vive en este proceso; tras cerrar la app, su actualización sigue (para no
/// dejar la CLI a medias) y otra instancia no debe lanzar una segunda. El archivo
/// guarda el PID del proceso de actualización: mientras viva, nadie más actualiza
/// esa CLI. Una marca cuyo proceso murió, o más antigua que el plazo, se descarta.
pub(crate) struct UpdateMarker {
    /// `None` si no hay carpeta temporal utilizable: no se bloquea ni se toca nada.
    path: Option<std::path::PathBuf>,
    /// PID escrito en la marca: `Drop` solo la retira si sigue siendo la suya.
    pid: std::sync::atomic::AtomicU32,
}

/// Plazo máximo de una marca: el de la actualización con margen.
const MARKER_MAX_AGE: Duration = Duration::from_secs(2 * UPDATE_LIMIT.as_secs() + 60);
/// Una marca recién creada puede estar aún vacía: mientras tanto cuenta como vigente.
const MARKER_WRITE_GRACE: Duration = Duration::from_secs(5);

impl UpdateMarker {
    pub(crate) fn take(id: &str) -> Option<Self> {
        Self::take_at(std::env::temp_dir().join(format!("filigranas-actualizando-{id}.pid")), MARKER_MAX_AGE)
    }

    fn take_at(path: std::path::PathBuf, max_age: Duration) -> Option<Self> {
        Self::take_at_with(path, max_age, || {})
    }

    fn take_at_with(
        path: std::path::PathBuf,
        max_age: Duration,
        before_remove: impl Fn(),
    ) -> Option<Self> {
        // El archivo se conserva para que todas las instancias tomen el mismo cerrojo.
        let lock = std::fs::OpenOptions::new().write(true).create(true).truncate(false)
            .open(path.with_extension("lock"));
        if lock.as_ref().is_ok_and(|file| matches!(file.try_lock(), Err(std::fs::TryLockError::WouldBlock))) {
            return None;
        }
        // Si el sistema no permite usar el cerrojo, sigue vigente la comprobación por PID.
        // Si se tomó, el cierre del archivo al salir libera el cerrojo.
        let own = std::process::id();
        for _ in 0..2 {
            // `create_new` es atómico: de dos instancias simultáneas solo gana una.
            match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(mut file) => {
                    use std::io::Write;
                    let _ = write!(file, "{own}");
                    return Some(Self { path: Some(path), pid: own.into() });
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    if marker_in_force(&path, max_age) { return None; }
                    before_remove();
                    let _ = std::fs::remove_file(&path); // marca abandonada
                }
                // Sin carpeta temporal utilizable no se bloquea la actualización.
                Err(_) => return Some(Self { path: None, pid: own.into() }),
            }
        }
        None
    }

    /// Apunta la marca al proceso que actualiza, que puede sobrevivir a la app.
    /// Se escribe aparte y se renombra: nadie la lee nunca a medio escribir.
    pub(crate) fn owner(&self, pid: u32) {
        let Some(path) = &self.path else { return };
        let tmp = path.with_extension(format!("pid.{}.tmp", std::process::id()));
        if std::fs::write(&tmp, pid.to_string()).is_ok() && std::fs::rename(&tmp, path).is_ok() {
            self.pid.store(pid, std::sync::atomic::Ordering::SeqCst);
        } else {
            let _ = std::fs::remove_file(&tmp);
        }
    }
}

impl Drop for UpdateMarker {
    fn drop(&mut self) {
        let Some(path) = &self.path else { return };
        // Solo la propia: otra instancia pudo descartarla por abandonada y crear la suya.
        if marker_pid(path) == Some(self.pid.load(std::sync::atomic::Ordering::SeqCst)) {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn marker_pid(path: &std::path::Path) -> Option<u32> {
    std::fs::read_to_string(path).ok()?.trim().parse().ok()
}

fn marker_in_force(path: &std::path::Path, max_age: Duration) -> bool {
    let Some(age) = std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()) else {
        return false;
    };
    match marker_pid(path) {
        Some(pid) => age < max_age && process_alive(pid),
        // Vacía o ilegible: otra instancia la está escribiendo ahora mismo.
        None => age < MARKER_WRITE_GRACE,
    }
}

/// Si el proceso `pid` sigue vivo.
///
/// Sin permiso para consultarlo, Unix lo da por vivo (`EPERM` confirma que existe) y
/// Windows por muerto (no se consulta `GetLastError`, que distinguiría
/// `ERROR_ACCESS_DENIED`). Un falso vivo caduca a los `MARKER_MAX_AGE`; un falso muerto
/// permitiría otra actualización, pero no se da con un actualizador del propio usuario,
/// que es quien escribe la marca en su carpeta temporal.
pub(crate) fn process_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
        use windows_sys::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE};
        // SAFETY: el handle se comprueba y se cierra; solo se espera 0 ms a su señal de fin.
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid);
            if handle.is_null() { return false; }
            let alive = WaitForSingleObject(handle, 0) == WAIT_TIMEOUT;
            CloseHandle(handle);
            alive
        }
    }
    #[cfg(unix)]
    {
        // `kill(0)` y `kill(-1)` señalarían grupos, no un proceso.
        let Ok(pid) = i32::try_from(pid) else { return false };
        if pid <= 0 { return false; }
        // SAFETY: la señal 0 solo comprueba la existencia del proceso.
        unsafe { libc::kill(pid, 0) == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
    }
}

pub(crate) fn updates_running() -> bool {
    updating().0.lock().map(|s| !s.is_empty()).unwrap_or(true)
}

const CHILD_CLEANUP_LIMIT: Duration = Duration::from_secs(4);

fn wait_for_child(child: &mut Child, limit: Duration) -> std::io::Result<Option<ExitStatus>> {
    let deadline = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            result => return result,
        }
    }
}

#[cfg(unix)]
fn child_group_target(pid: u32) -> Option<i32> {
    let pid = i32::try_from(pid).ok()?;
    // kill(0) señala al grupo actual y kill(-1) a todos los procesos permitidos.
    (pid > 1).then_some(-pid)
}

#[cfg(windows)]
fn taskkill_tree(pid: u32) -> bool {
    // Si el padre sale antes de que taskkill consulte el árbol, no encuentra a sus descendientes.
    let Ok(mut killer) = command("taskkill")
        .args(["/F", "/T", "/PID", &pid.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    match wait_for_child(&mut killer, CHILD_CLEANUP_LIMIT) {
        Ok(Some(status)) => status.success(),
        Ok(None) | Err(_) => {
            let _ = killer.kill();
            false
        }
    }
}

/// Solicita la terminación forzada del árbol de un hijo que aún no se ha recogido.
/// En Unix el llamador debe haber creado un grupo propio para el hijo.
pub(crate) fn kill_child_tree(mut child: Child) -> bool {
    #[cfg(unix)]
    let tree_signalled = child_group_target(child.id())
        .is_some_and(|group| unsafe { libc::kill(group, libc::SIGKILL) == 0 });
    #[cfg(windows)]
    let tree_signalled = taskkill_tree(child.id());
    // Intenta terminar el hijo directo incluso si falla la orden al árbol.
    let _ = child.kill();
    let exited = matches!(wait_for_child(&mut child, CHILD_CLEANUP_LIMIT), Ok(Some(_)));
    #[cfg(unix)]
    if !exited {
        // Recoge al hijo si acaba más tarde, sin retener la marca mientras tanto.
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
    tree_signalled && exited
}

/// Como [`kill_child_tree`] cuando el `Child` lo tiene otro hilo, que es quien lo recoge.
pub(crate) fn kill_pid_tree(pid: u32) {
    #[cfg(unix)]
    if let Some(group) = child_group_target(pid) {
        unsafe { libc::kill(group, libc::SIGKILL); }
    }
    #[cfg(windows)]
    taskkill_tree(pid);
}

/// Bounded graceful shutdown, followed by cleanup of our own process group (H1 / HALL-031).
/// Solo envía señales al grupo/árbol si el proceso hijo aún no ha terminado, evitando
/// señalizar un PID ya reciclado; en Windows usa `taskkill /F /T` para matar descendientes.
pub(crate) fn finish_child(child: &mut Child) {
    if matches!(wait_for_child(child, CHILD_CLEANUP_LIMIT), Ok(None)) {
        #[cfg(unix)]
        if let Some(group) = child_group_target(child.id()) {
            unsafe { libc::kill(group, libc::SIGTERM); }
        }
        #[cfg(windows)]
        taskkill_tree(child.id());
        if matches!(child.try_wait(), Ok(None)) {
            let _ = child.kill();
        }
    }
    let _ = child.wait();
}

/// RAII also covers failures before a process has been registered with an adapter.
pub(crate) struct ChildProcess(pub std::process::Child);
impl std::ops::Deref for ChildProcess { type Target=std::process::Child; fn deref(&self)->&Self::Target { &self.0 } }
impl std::ops::DerefMut for ChildProcess { fn deref_mut(&mut self)->&mut Self::Target { &mut self.0 } }
impl Drop for ChildProcess { fn drop(&mut self) { finish_child(&mut self.0); } }

#[cfg(test)]
#[path = "../tests/runtime_providers_h1/cli.rs"]
mod runtime_providers_h1;

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    #[test]
    fn child_group_target_rejects_reserved_and_out_of_range_pids() {
        assert_eq!(super::child_group_target(0), None);
        assert_eq!(super::child_group_target(1), None);
        assert_eq!(super::child_group_target(2), Some(-2));
        assert_eq!(super::child_group_target(i32::MAX as u32), Some(-i32::MAX));
        assert_eq!(super::child_group_target(i32::MAX as u32 + 1), None);
        assert_eq!(super::child_group_target(u32::MAX), None);
    }

    use super::*;
    use std::time::Instant;

    #[test]
    fn children_never_inherit_the_variables_that_locate_a_git_repository() {
        let cmd = command("git");
        let removed: Vec<String> = cmd.get_envs()
            .filter(|(_, v)| v.is_none())
            .map(|(k, _)| k.to_string_lossy().into_owned())
            .collect();
        for name in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"] {
            assert!(removed.iter().any(|r| r == name), "{name} se heredaría");
        }
        // La lista sigue a la de Git instalado, si lo hay.
        if let Ok(out) = command("git").args(["rev-parse", "--local-env-vars"]).output() {
            for name in String::from_utf8_lossy(&out.stdout).split_whitespace() {
                assert!(GIT_LOCAL_ENV.contains(&name), "falta {name} en GIT_LOCAL_ENV");
            }
        }
        // Quien necesite una de ellas la fija después.
        let mut explicit = command("git");
        explicit.env("GIT_INDEX_FILE", "/tmp/index");
        assert!(explicit.get_envs().any(|(k, v)| k == "GIT_INDEX_FILE" && v.is_some()));
    }

    #[test]
    fn a_launch_waits_for_the_update_in_progress() {
        let gate = UpdateGate::take("fixture-cli").unwrap();
        assert!(UpdateGate::take("fixture-cli").is_none(), "dos actualizaciones a la vez");
        let start = Instant::now();
        let waiter = std::thread::spawn(|| wait_update("fixture-cli"));
        std::thread::sleep(Duration::from_millis(200));
        drop(gate);
        waiter.join().unwrap();
        assert!(start.elapsed() >= Duration::from_millis(200) && start.elapsed() < Duration::from_secs(5));
        wait_update("otra-cli"); // sin actualización en curso no espera
    }

    /// #301: mientras se espera la actualización, el cerrojo del llamante queda
    /// libre (el cierre de la app lo necesita); al terminar se devuelve tomado.
    #[test]
    fn waiting_for_an_update_does_not_hold_the_callers_lock() {
        static SERVER: Mutex<u32> = Mutex::new(0);
        let gate = UpdateGate::take("fixture-cli-301").unwrap();
        let waiter = std::thread::spawn(|| {
            let (_, mut guard) = program_locked("fixture-cli-301", &SERVER).unwrap();
            *guard += 1;
        });
        std::thread::sleep(Duration::from_millis(200));
        assert!(!waiter.is_finished(), "debe esperar a la actualización");
        // Lo que haría `shutdown`: toma el cerrojo sin esperar a la actualización.
        let start = Instant::now();
        drop(SERVER.lock().unwrap());
        assert!(start.elapsed() < Duration::from_millis(100), "el cerrojo no debe quedar retenido durante la espera");
        drop(gate);
        waiter.join().unwrap();
        assert_eq!(*SERVER.lock().unwrap(), 1, "tras la actualización se lanza con el cerrojo tomado");
        // Sin actualización en curso no espera.
        let start = Instant::now();
        drop(program_locked("otra-cli-301", &SERVER).unwrap());
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    /// #304: la marca entre instancias deja pasar una sola actualización mientras viva
    /// su proceso, y no bloquea para siempre si ese proceso murió o es muy antigua.
    #[test]
    fn a_single_update_runs_across_instances_while_its_process_lives() {
        let fixture = MarkerFixture::new();
        let path = fixture.path();
        let hour = Duration::from_secs(3600);

        // Dos instancias: la segunda no actualiza mientras la primera (este proceso) vive.
        let first = UpdateMarker::take_at(path.clone(), hour).expect("la primera actualiza");
        assert!(UpdateMarker::take_at(path.clone(), hour).is_none(), "la segunda espera");

        // La primera se cierra, pero el proceso que actualiza sigue vivo: la marca sigue en vigor.
        // `git hash-object --stdin` espera a su entrada: hace de actualizador vivo.
        let mut updater = command("git").args(["hash-object", "--stdin"])
            .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).spawn().unwrap();
        first.owner(updater.id());
        std::mem::forget(first); // como al salir de la app sin soltar la marca
        assert!(process_alive(updater.id()));
        assert!(UpdateMarker::take_at(path.clone(), hour).is_none(), "el actualizador vivo mantiene la marca");

        // Terminado el actualizador, la marca abandonada no bloquea.
        let _ = updater.kill();
        let _ = updater.wait();
        assert!(!process_alive(updater.id()));
        let next = UpdateMarker::take_at(path.clone(), hour).expect("una marca de un proceso muerto se descarta");
        drop(next);
        assert!(!path.exists(), "al terminar se retira la marca");

        // Una marca demasiado antigua tampoco bloquea, aunque su PID siga vivo.
        std::fs::write(&path, std::process::id().to_string()).unwrap();
        std::thread::sleep(Duration::from_millis(20));
        assert!(UpdateMarker::take_at(path.clone(), Duration::from_millis(1)).is_some(), "la marca caducada se descarta");
        assert!(!path.exists());

        // Una marca recién creada y aún vacía (otra instancia escribiéndola) cuenta como vigente.
        std::fs::write(&path, "").unwrap();
        assert!(UpdateMarker::take_at(path.clone(), hour).is_none(), "marca vacía reciente");
        std::fs::remove_file(&path).unwrap();

        // Al soltarla solo se retira si sigue siendo la propia.
        let mine = UpdateMarker::take_at(path.clone(), hour).unwrap();
        std::fs::write(&path, "4294967295").unwrap(); // la sustituyó otra instancia
        drop(mine);
        assert!(path.exists(), "no se borra la marca ajena");
        std::fs::remove_file(&path).unwrap();
    }

    struct MarkerFixture(std::path::PathBuf);

    impl MarkerFixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("filigranas-marca-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> std::path::PathBuf {
            self.0.join("actualizando.pid")
        }
    }

    impl Drop for MarkerFixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn only_one_instance_replaces_an_abandoned_update_marker() {
        let fixture = MarkerFixture::new();
        let path = fixture.path();
        let max_age = Duration::from_secs(3600);
        std::fs::write(&path, u32::MAX.to_string()).unwrap();
        let (checked_tx, checked_rx) = std::sync::mpsc::channel();
        let (resume_tx, resume_rx) = std::sync::mpsc::channel();

        let first = std::thread::spawn({
            let path = path.clone();
            move || UpdateMarker::take_at_with(path, max_age, || {
                checked_tx.send(()).unwrap();
                resume_rx.recv_timeout(Duration::from_secs(10)).unwrap();
            })
        });
        // La primera instancia ya juzgó abandonada la marca, pero aún no la borró.
        checked_rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let second = UpdateMarker::take_at(path, max_age);
        resume_tx.send(()).unwrap();
        let first = first.join().unwrap();

        assert!(first.is_some());
        assert!(second.is_none(), "dos instancias adquirieron la marca");
    }

    #[test]
    fn an_occupied_update_marker_lock_allows_a_later_attempt() {
        let fixture = MarkerFixture::new();
        let path = fixture.path();
        let max_age = Duration::from_secs(3600);
        let lock = std::fs::File::create(path.with_extension("lock")).unwrap();
        lock.try_lock().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let contender = std::thread::spawn({
            let path = path.clone();
            move || tx.send(UpdateMarker::take_at(path, max_age))
        });

        let result = rx.recv_timeout(Duration::from_secs(10));
        drop(lock);
        contender.join().unwrap().unwrap();
        assert!(result.expect("la instancia no debe esperar por el cerrojo").is_none());
        assert!(!path.exists());
        assert!(UpdateMarker::take_at(path, max_age).is_some());
    }

    #[test]
    fn an_unusable_update_marker_lock_preserves_pid_checks() {
        let fixture = MarkerFixture::new();
        let path = fixture.path();
        let max_age = Duration::from_secs(3600);
        std::fs::create_dir(path.with_extension("lock")).unwrap();

        std::fs::write(&path, std::process::id().to_string()).unwrap();
        assert!(UpdateMarker::take_at(path.clone(), max_age).is_none());
        std::fs::write(&path, u32::MAX.to_string()).unwrap();
        assert!(UpdateMarker::take_at(path, max_age).is_some());
    }

    /// Una CLI instalada después de arrancar (solo en el PATH del registro)
    /// se encuentra sin reiniciar, y el PATH heredado conserva la prioridad.
    #[cfg(windows)]
    #[test]
    fn the_windows_path_adds_the_registry_entries_to_the_inherited_one() {
        let merged = windows_path(
            Some(r"C:\Heredado;C:\Comun\".into()),
            [Some(r"c:\comun;C:\Sistema".into()), Some(r"C:\Users\u\AppData\Local\Programs\OpenAI\Codex\bin;;".into())],
        );
        assert_eq!(merged.as_deref(), Some(r"C:\Heredado;C:\Comun\;C:\Sistema;C:\Users\u\AppData\Local\Programs\OpenAI\Codex\bin"));
        assert_eq!(windows_path(None, [None, None]), None);
        assert!(registry_path()[1].is_some(), "el usuario siempre tiene la clave Environment");
    }

    /// El ejecutable de pruebas se relanza dos veces: «app» no tiene consola,
    /// como la build de release, y su hijo informa de si ha recibido ventana.
    #[cfg(windows)]
    #[test]
    fn a_child_of_the_windows_app_gets_no_console_window() {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const PROBE: &str = "FILIGRANAS_CONSOLE_PROBE";
        #[link(name = "kernel32")]
        extern "system" {
            fn GetConsoleWindow() -> *mut std::ffi::c_void;
        }
        let role = std::env::var(PROBE).unwrap_or_default();
        if role == "child" {
            // SAFETY: no recibe argumentos ni tiene precondiciones.
            println!("console_window={}", !unsafe { GetConsoleWindow() }.is_null());
            return;
        }
        let mut probe = command(std::env::current_exe().unwrap());
        probe.args(["--exact", "cli::tests::a_child_of_the_windows_app_gets_no_console_window", "--nocapture"]);
        if role == "app" {
            probe.env(PROBE, "child");
        } else {
            probe.env(PROBE, "app").creation_flags(DETACHED_PROCESS);
        }
        let out = probe.output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        if role == "app" {
            print!("{text}");
        } else {
            assert!(out.status.success() && text.contains("console_window=false"), "{text}");
        }
    }

    /// Regresión H1: aunque el proceso padre herede `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`,
    /// `GIT_COMMON_DIR` y `GIT_CONFIG_PARAMETERS` apuntando a un repositorio principal (como ocurre
    /// dentro de un hook o `git rebase -x`), `cli::command("git")` los elimina y aísla la configuración
    /// para que los tests nunca muten el repositorio principal, sus ramas, worktrees ni `.git/config`.
    #[test]
    fn h1_git_command_isolates_inherited_git_env_and_never_modifies_parent_repo() {
        const CHILD_TEMP: &str = "FILIGRANAS_GIT_ISOLATION_TEMP_REPO";
        if let Ok(temp_repo) = std::env::var(CHILD_TEMP) {
            let dir = std::path::PathBuf::from(temp_repo);
            let run = |args: &[&str]| {
                let out = command("git").args(args).current_dir(&dir).output().unwrap();
                assert!(out.status.success(), "git {args:?} falló: {}", String::from_utf8_lossy(&out.stderr));
            };
            run(&["init", "-q", "-b", "temp-main"]);
            run(&["config", "user.name", "TempBot"]);
            run(&["config", "user.email", "temp@example.invalid"]);
            std::fs::write(dir.join("archivo.txt"), "aislado\n").unwrap();
            run(&["add", "archivo.txt"]);
            run(&["commit", "-q", "-m", "commit en repo temporal"]);
            run(&["branch", "rama-temporal-contaminante"]);
            let wt = dir.join("wt-temporal");
            run(&["worktree", "add", "-q", "-b", "rama-wt", wt.to_str().unwrap()]);
            return;
        }

        let base = std::env::temp_dir().join(format!("filigranas-git-iso-{}", uuid::Uuid::new_v4()));
        let parent = base.join("parent");
        let temp = base.join("temp");
        std::fs::create_dir_all(&parent).unwrap();
        std::fs::create_dir_all(&temp).unwrap();

        let run_parent = |args: &[&str]| -> String {
            let out = command("git").args(args).current_dir(&parent).output().unwrap();
            assert!(out.status.success(), "git parent {args:?} falló: {}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        run_parent(&["init", "-q", "-b", "main"]);
        run_parent(&["config", "user.name", "ParentUser"]);
        run_parent(&["config", "user.email", "parent@example.invalid"]);
        std::fs::write(parent.join("README.md"), "principal\n").unwrap();
        run_parent(&["add", "README.md"]);
        run_parent(&["commit", "-q", "-m", "inicial"]);

        let head_before = run_parent(&["rev-parse", "HEAD"]);
        let branches_before = run_parent(&["branch", "--list"]);
        let worktrees_before = run_parent(&["worktree", "list", "--porcelain"]);
        let config_before = std::fs::read_to_string(parent.join(".git/config")).unwrap();

        let mut child = command(std::env::current_exe().unwrap());
        child
            .args(["--exact", "cli::tests::h1_git_command_isolates_inherited_git_env_and_never_modifies_parent_repo", "--nocapture"])
            .env(CHILD_TEMP, &temp)
            .env("GIT_DIR", parent.join(".git"))
            .env("GIT_WORK_TREE", &parent)
            .env("GIT_INDEX_FILE", parent.join(".git/index"))
            .env("GIT_COMMON_DIR", parent.join(".git"))
            .env("GIT_CONFIG_PARAMETERS", "'user.name=Poisoned'");
        let out = child.output().unwrap();
        assert!(out.status.success(), "subproceso falló:\n{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));

        assert_eq!(run_parent(&["rev-parse", "HEAD"]), head_before, "HEAD del repo principal mutado");
        assert_eq!(run_parent(&["branch", "--list"]), branches_before, "ramas del repo principal mutadas");
        assert_eq!(run_parent(&["worktree", "list", "--porcelain"]), worktrees_before, "worktrees del repo principal mutados");
        assert_eq!(run_parent(&["status", "--porcelain"]), "", "árbol del repo principal ensuciado");
        assert_eq!(std::fs::read_to_string(parent.join(".git/config")).unwrap(), config_before, ".git/config del repo principal mutado");
        assert!(temp.join(".git").exists(), "el repo temporal debe haberse creado de forma aislada");

        let _ = std::fs::remove_dir_all(&base);
    }
}
