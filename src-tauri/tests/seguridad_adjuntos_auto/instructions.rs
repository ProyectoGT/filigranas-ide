//! CA-04 / CA-08 / H1: lectura de instrucciones (`instructions.rs`).
//! Enlazado con `#[cfg(test)] #[path]` desde el módulo auditado.
use super::*;
#[cfg(unix)]
use std::sync::{mpsc, Arc};
use std::sync::Mutex;
#[cfg(unix)]
use std::time::{Duration, Instant};

fn temp(tag: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("filigranas-seg-instr-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&path).unwrap();
    path
}

#[cfg(unix)]
fn fifo(path: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0, "mkfifo");
}

/// Abre el extremo de escritura solo si alguien está bloqueado leyendo el FIFO.
#[cfg(unix)]
fn writer_if_reader(path: &Path) -> Option<std::fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new().write(true).custom_flags(libc::O_NONBLOCK).open(path).ok()
}

#[cfg(unix)]
#[test]
fn non_regular_sources_fail_closed_without_blocking() {
    let root = temp("fifo");
    let path = root.join("AGENTS.md");
    fifo(&path);
    let (tx, rx) = mpsc::channel();
    let (r, p) = (root.clone(), path.clone());
    let reader = std::thread::spawn(move || tx.send(read_file(&r, &p)).unwrap());
    let result = rx.recv_timeout(Duration::from_secs(5));
    if result.is_err() {
        // Desbloquea el hilo antes de fallar para no colgar la batería.
        drop(writer_if_reader(&path));
    }
    reader.join().unwrap();
    let result = result.expect("leer un FIFO no debe bloquear el inventario de instrucciones");
    assert!(result.unwrap_err().contains("archivo regular"));
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn source_reads_never_hold_the_writer_lock_during_disk_io() {
    let home = temp("lock");
    std::fs::create_dir_all(home.join(".claude")).unwrap();
    let path = home.join(".claude/CLAUDE.md");
    fifo(&path);
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    let db = Arc::new(Mutex::new(conn));
    let id = format!("file:{}", path.to_string_lossy());
    let (tx, rx) = mpsc::channel();
    let (db2, home2) = (db.clone(), home.clone());
    let worker = std::thread::spawn(move || {
        tx.send(read_source(&db2, &home2, None, None, &home2, &id)).unwrap();
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut lock_free_during_io = None;
    let result = loop {
        if let Ok(result) = rx.try_recv() {
            break result;
        }
        if let Some(writer) = writer_if_reader(&path) {
            lock_free_during_io = Some(db.try_lock().is_ok());
            drop(writer);
            break rx.recv().unwrap();
        }
        assert!(Instant::now() < deadline, "la lectura no terminó ni llegó a abrir la fuente");
        std::thread::sleep(Duration::from_millis(10));
    };
    worker.join().unwrap();
    assert_ne!(lock_free_during_io, Some(false), "state.db quedó bloqueado durante la E/S de disco");
    assert!(result.is_err(), "un FIFO nunca es una fuente válida");
    drop(db);
    std::fs::remove_dir_all(home).unwrap();
}

#[cfg(unix)]
#[test]
fn symlinked_rules_folder_or_file_outside_the_project_is_never_read() {
    let project = temp("project");
    let outside = temp("outside");
    std::fs::write(outside.join("secret.md"), "fuera del proyecto").unwrap();
    std::fs::create_dir_all(project.join(".claude")).unwrap();
    std::os::unix::fs::symlink(&outside, project.join(".claude/rules")).unwrap();
    std::os::unix::fs::symlink(outside.join("secret.md"), project.join("CLAUDE.md")).unwrap();
    let conn = crate::db::open(Path::new(":memory:")).unwrap();
    let home = temp("home");
    let installed = capabilities::installed(&conn).unwrap();
    drop(conn);
    let docs = inventory(installed, &home, Some(&project), None, &home).unwrap();
    for doc in docs.into_iter().filter(|d| d.info.scope == "Proyecto") {
        let source = doc.info.source.clone();
        if let Ok(text) = read(doc) {
            assert_ne!(text, "fuera del proyecto", "leyó contenido externo vía {source}");
        }
    }
    for dir in [project, outside, home] {
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[test]
fn unknown_or_out_of_scope_ids_fail_closed() {
    let home = temp("ids");
    let db = Mutex::new(crate::db::open(Path::new(":memory:")).unwrap());
    for id in ["file:/etc/passwd", "../reglas.md", "", "resources/politicas.md\0"] {
        assert!(read_source(&db, &home, None, None, &home, id).is_err(), "id aceptado: {id:?}");
    }
    assert_eq!(
        read_source(&db, &home, None, None, &home, "resources/politicas.md").unwrap(),
        capabilities::POLICIES
    );
    drop(db);
    std::fs::remove_dir_all(home).unwrap();
}
