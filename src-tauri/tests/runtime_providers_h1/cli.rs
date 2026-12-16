//! Higiene de procesos (RF-30): la sonda del `PATH` de inicio no puede colgar
//! los arranques de proveedor ni dejar descendientes vivos. Sin shell del usuario.
#[cfg(unix)]
use super::*;

#[cfg(unix)]
fn alive(pid: i32) -> bool {
    // Un descendiente huérfano lo recoge init/launchd; se espera a que desaparezca.
    unsafe { libc::kill(pid, 0) == 0 }
}

#[cfg(unix)]
#[test]
fn rf30_login_path_probe_reads_only_the_marked_value() {
    let mut probe = command("/bin/sh");
    probe.args(["-c", "echo 'ruido del .zshrc <<falso'; printf '\\n<<%s>>' '/a:/b c'"]);
    assert_eq!(capture_marked_path(probe, std::time::Duration::from_secs(10)).as_deref(), Some("/a:/b c"));
    let mut silent = command("/bin/sh");
    silent.args(["-c", "echo sin marcas"]);
    assert_eq!(capture_marked_path(silent, std::time::Duration::from_secs(10)), None);
}

#[cfg(unix)]
#[test]
fn rf30_login_path_probe_is_bounded_and_kills_its_descendants() {
    use std::time::{Duration, Instant};
    let dir = std::env::temp_dir().join(format!("filigranas-h1-path-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let pid_file = dir.join("pid");
    let mut probe = command("/bin/sh");
    // Un shell de inicio bloqueado con un trabajo en segundo plano que hereda la salida.
    probe.arg("-c").arg(format!("/bin/sleep 30 & echo $! > '{}'; wait", pid_file.display()));
    let started = Instant::now();
    assert_eq!(capture_marked_path(probe, Duration::from_millis(800)), None);
    assert!(started.elapsed() < Duration::from_secs(8), "la sonda del PATH no respetó su plazo: {:?}", started.elapsed());
    let pid: i32 = std::fs::read_to_string(&pid_file).unwrap().trim().parse().unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while alive(pid) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(25));
    }
    assert!(!alive(pid), "el descendiente {pid} de la sonda sigue vivo");
    std::fs::remove_dir_all(dir).unwrap();
}
