use std::io::{ErrorKind, Read};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use super::run_command;
use crate::cli::command;

const ADDRESS: &str = "FILIGRANAS_TEST_UPDATER_ADDRESS";
const LEAF: &str = "FILIGRANAS_TEST_UPDATER_LEAF";

fn fixture() -> std::process::Command {
    let mut cmd = command(std::env::current_exe().unwrap());
    cmd.args([
        "--ignored",
        "--exact",
        "tools::updater_tree::updater_fixture",
    ]);
    cmd
}

#[test]
#[ignore = "solo se lanza como proceso de prueba del actualizador"]
fn updater_fixture() {
    let Ok(address) = std::env::var(ADDRESS) else {
        return;
    };
    if std::env::var_os(LEAF).is_some() {
        let mut connection = TcpStream::connect(address).unwrap();
        connection
            .set_read_timeout(Some(Duration::from_secs(30)))
            .unwrap();
        // Salida de respaldo si el proceso de prueba pierde la conexión o falla la limpieza.
        let _ = connection.read(&mut [0]);
    } else {
        let _ = fixture().env(LEAF, "1").status().unwrap();
    }
}

#[test]
fn updater_timeout_stops_descendants() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    listener.set_nonblocking(true).unwrap();
    let mut cmd = fixture();
    cmd.env(ADDRESS, listener.local_addr().unwrap().to_string())
        .env_remove(LEAF);

    let mut descendant = None;
    let result = run_command(cmd, Duration::from_millis(100), |_| {
        // El plazo de la orden empieza después del callback. Espera al descendiente real
        // para que ni el arranque en CI ni una espera fija decidan el resultado.
        let deadline = Instant::now() + Duration::from_secs(15);
        descendant = loop {
            match listener.accept() {
                Ok((connection, _)) => break Some(connection),
                Err(error)
                    if error.kind() == ErrorKind::WouldBlock && Instant::now() < deadline =>
                {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(_) => break None,
            }
        };
    });

    let mut connection = descendant.expect("el descendiente no llegó a arrancar");
    connection.set_nonblocking(false).unwrap();
    connection
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    let read = connection.read(&mut [0]);
    drop(connection); // Si sobrevivió, el EOF lo libera antes de comprobar el resultado.
    let (ok, detail) = result.expect("no se pudo lanzar el actualizador simulado");
    assert!(
        !ok && detail.starts_with("no respondió a tiempo"),
        "{detail}"
    );
    assert!(
        matches!(&read, Ok(0))
            || read
                .as_ref()
                .is_err_and(|error| error.kind() == ErrorKind::ConnectionReset),
        "el descendiente sobrevivió al plazo: {read:?}"
    );
}
