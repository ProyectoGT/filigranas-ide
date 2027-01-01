use std::fs::File;
use std::io::{self, Write};
use std::time::{Duration, Instant};

use crate::{err, CmdResult};

#[cfg(unix)]
pub(crate) fn pipe() -> io::Result<(File, File)> {
    use std::os::fd::OwnedFd;
    let (reader, writer) = io::pipe()?;
    Ok((File::from(OwnedFd::from(reader)), File::from(OwnedFd::from(writer))))
}

#[cfg(windows)]
pub(crate) fn pipe() -> io::Result<(File, File)> {
    use std::os::windows::{fs::OpenOptionsExt, io::FromRawHandle};
    use std::ptr::null;
    use windows_sys::Win32::{
        Foundation::INVALID_HANDLE_VALUE,
        Storage::FileSystem::{FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_OUTBOUND},
        System::Pipes::{CreateNamedPipeW, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_MESSAGE},
    };

    // Una escritura no bloqueante a una tubería de mensajes entrega la trama entera o cero
    // bytes. El hijo abre el extremo lector en modo byte y recibe el mismo stream por líneas.
    let name = format!(r"\\.\pipe\filigranas-{}", uuid::Uuid::new_v4());
    let wide: Vec<u16> = name.encode_utf16().chain([0]).collect();
    // SAFETY: el nombre termina en NUL y no se proporcionan atributos de seguridad.
    let handle = unsafe {
        CreateNamedPipeW(wide.as_ptr(), PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_MESSAGE | PIPE_REJECT_REMOTE_CLIENTS, 1, 64 * 1024, 0, 0, null())
    };
    if handle == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: el handle válido es propiedad exclusiva de este File.
    let writer = unsafe { File::from_raw_handle(handle) };
    let reader = File::options().read(true).share_mode(0).open(name)?;
    Ok((reader, writer))
}

pub(crate) const DISPATCH_WRITE_LIMIT: Duration = Duration::from_secs(2);

#[cfg(unix)]
fn atomic_limit(writer: &File) -> usize {
    use std::os::fd::AsRawFd;
    // SAFETY: el descriptor se mantiene abierto durante la consulta.
    usize::try_from(unsafe { libc::fpathconf(writer.as_raw_fd(), libc::_PC_PIPE_BUF) }).unwrap_or(0)
}

#[cfg(windows)]
fn atomic_limit(_: &File) -> usize { 4096 }

/// Escribe una única trama sin dejar bytes ni operaciones pendientes si la tubería está llena.
/// El llamador ya posee el lock de escritura del proceso. Solo el envío ordinario puede bloquear.
pub(crate) fn write_before(writer: &mut File, frame: &[u8], deadline: Instant) -> CmdResult<()> {
    check_deadline(deadline)?;
    if frame.len() > atomic_limit(writer) {
        return Err("la cancelación supera el tamaño de escritura atómica".into());
    }
    let restore = nonblocking(writer)?;
    // Incluso la preparación y la adquisición del escritor consumen el mismo plazo.
    let sent = check_deadline(deadline).and_then(|_| match writer.write(frame) {
        Ok(n) if n == frame.len() => Ok(()),
        Ok(_) => Err("la entrada del proveedor está ocupada".into()),
        Err(e) if pipe_busy(&e) => Err("la entrada del proveedor está ocupada".into()),
        Err(e) => Err(err(e)),
    });
    let restored = restore();
    sent.and(restored)
}

fn nonblocking(writer: &File) -> CmdResult<impl FnOnce() -> CmdResult<()> + use<>> {
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        let fd = writer.as_raw_fd();
        // SAFETY: fd sigue abierto bajo el lock y los comandos no usan punteros.
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
            return Err(err(io::Error::last_os_error()));
        }
        Ok(move || {
            if unsafe { libc::fcntl(fd, libc::F_SETFL, flags) } < 0 {
                Err(err(io::Error::last_os_error()))
            } else {
                Ok(())
            }
        })
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::Pipes::{PIPE_NOWAIT, PIPE_WAIT, SetNamedPipeHandleState};
        let handle = writer.as_raw_handle();
        let set_mode = move |mode| {
            // SAFETY: el handle sigue abierto bajo el lock y mode vive durante la llamada.
            if unsafe { SetNamedPipeHandleState(handle, &mode, std::ptr::null(), std::ptr::null()) } == 0 {
                Err(err(io::Error::last_os_error()))
            } else {
                Ok(())
            }
        };
        set_mode(PIPE_NOWAIT)?;
        Ok(move || set_mode(PIPE_WAIT))
    }
}

/// Escribe una trama grande en bloques atómicos. Si el plazo vence tras enviar
/// parte, el llamador debe cerrar la entrada para que no se mezcle con otra trama.
pub(crate) fn write_dispatch(writer: &mut File, frame: &[u8], deadline: Instant) -> Result<(), (String, bool)> {
    let chunk = atomic_limit(writer);
    if chunk < 2 { return Err(("tamaño de escritura atómica no disponible".into(), false)); }
    let restore = nonblocking(writer).map_err(|error| (error, false))?;
    let mut sent = 0;
    let result = loop {
        if sent == frame.len() { break Ok(()); }
        if Instant::now() >= deadline {
            break Err("se agotó el plazo para enviar al proveedor".into());
        }
        let left = frame.len() - sent;
        // El último byte del JSON y el salto de línea se envían juntos.
        let len = if left == chunk + 1 { chunk - 1 } else { left.min(chunk) };
        match writer.write(&frame[sent..sent + len]) {
            Ok(0) => std::thread::sleep(Duration::from_millis(2)),
            Ok(written) => sent += written,
            Err(error) if pipe_busy(&error) => std::thread::sleep(Duration::from_millis(2)),
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => break Err(err(error)),
        }
    };
    let restored = restore();
    let must_close = sent != 0 || restored.is_err();
    result.and(restored).map_err(|error| (error, must_close))
}

fn pipe_busy(error: &io::Error) -> bool {
    if error.kind() == io::ErrorKind::WouldBlock { return true; }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::ERROR_PIPE_BUSY;
        error.raw_os_error() == Some(ERROR_PIPE_BUSY as i32)
    }
    #[cfg(not(windows))]
    false
}

pub(crate) fn check_deadline(deadline: Instant) -> CmdResult<()> {
    if Instant::now() >= deadline {
        return Err("se agotó el plazo para interrumpir al proveedor".into());
    }
    Ok(())
}
