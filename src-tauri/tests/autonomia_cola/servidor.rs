//! Servidor HTTP de loopback controlado por la prueba (B-05). Cada paso puede quedar
//! retenido tras recibir la petición hasta que la prueba lo libere: así la petición HTTP
//! está «en vuelo» durante un intervalo determinista, sin `sleep` ni red externa.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::thread::JoinHandle;
use std::time::Duration;

const ESPERA: Duration = Duration::from_secs(30);

pub struct Paso {
    pub retener: bool,
    pub status: u16,
    pub body: String,
}

pub fn paso(retener: bool, status: u16, body: &str) -> Paso {
    Paso { retener, status, body: body.to_string() }
}

pub struct Servidor {
    pub url: String,
    llegadas: Receiver<String>,
    liberar: Sender<()>,
    hilo: JoinHandle<Vec<String>>,
}

impl Servidor {
    /// Bloquea hasta que llega la siguiente petición y devuelve su texto.
    pub fn llegada(&self) -> String {
        self.llegadas.recv_timeout(ESPERA).expect("no llegó la petición HTTP esperada")
    }

    /// Deja responder al paso retenido.
    pub fn liberar(&self) {
        self.liberar.send(()).expect("el servidor de prueba terminó antes de tiempo");
    }

    /// Espera al servidor y devuelve todas las peticiones recibidas.
    pub fn terminar(self) -> Vec<String> {
        self.hilo.join().expect("el servidor de prueba falló")
    }
}

pub fn arrancar(pasos: Vec<Paso>) -> Servidor {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (llegada_tx, llegadas) = channel();
    let (liberar, liberar_rx) = channel::<()>();
    let hilo = std::thread::spawn(move || {
        let mut recibidas = Vec::new();
        for Paso { retener, status, body } in pasos {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_nonblocking(false).unwrap();
            stream.set_read_timeout(Some(ESPERA)).unwrap();
            let mut raw = Vec::new();
            loop {
                let mut buf = [0; 8192];
                let n = stream.read(&mut buf).unwrap();
                if n == 0 { break; }
                raw.extend_from_slice(&buf[..n]);
                if let Some(end) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&raw[..end]).to_ascii_lowercase();
                    let size = head.lines()
                        .find_map(|l| l.strip_prefix("content-length:").and_then(|n| n.trim().parse::<usize>().ok()))
                        .unwrap_or(0);
                    if raw.len() >= end + 4 + size { break; }
                }
            }
            let request = String::from_utf8_lossy(&raw).to_string();
            recibidas.push(request.clone());
            let _ = llegada_tx.send(request);
            if retener {
                liberar_rx.recv_timeout(ESPERA).expect("la prueba no liberó la respuesta");
            }
            let _ = write!(
                stream,
                "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
        recibidas
    });
    Servidor { url, llegadas, liberar, hilo }
}
