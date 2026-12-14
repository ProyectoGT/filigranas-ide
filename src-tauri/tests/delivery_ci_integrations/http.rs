//! RF-23: el cliente HTTP de integraciones no sigue redirecciones, corta respuestas grandes
//! aunque lleguen troceadas, respeta el plazo también durante el cuerpo y rechaza esquemas no
//! admitidos. Solo servidores loopback locales: sin red externa.
use std::{
    io::{ErrorKind, Read, Write},
    net::TcpListener,
    thread,
};

use super::*;

fn local(timeout_ms: u64) -> Policy {
    Policy { timeout: Duration::from_millis(timeout_ms), max_response: 64, ..Policy::self_hosted() }
}

/// Servidor de una conexión que responde con `parts`, esperando `pause` entre ellas.
fn serve(parts: Vec<Vec<u8>>, pause: Duration) -> (String, thread::JoinHandle<()>) {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/x", server.local_addr().unwrap());
    let worker = thread::spawn(move || {
        let (mut stream, _) = server.accept().unwrap();
        let mut data = Vec::new();
        let mut buf = [0; 1024];
        while !data.windows(4).any(|w| w == b"\r\n\r\n") {
            match stream.read(&mut buf) {
                Ok(0) | Err(_) => return,
                Ok(n) => data.extend_from_slice(&buf[..n]),
            }
        }
        for (i, part) in parts.iter().enumerate() {
            if i > 0 {
                thread::sleep(pause);
            }
            if stream.write_all(part).and_then(|_| stream.flush()).is_err() {
                return;
            }
        }
    });
    (url, worker)
}

#[test]
fn rf23_redirects_are_returned_not_followed_even_to_loopback() {
    let second = TcpListener::bind("127.0.0.1:0").unwrap();
    second.set_nonblocking(true).unwrap();
    let reply = format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: http://{}/robado\r\nContent-Length: 0\r\n\r\n", second.local_addr().unwrap());
    let (url, worker) = serve(vec![reply.into_bytes()], Duration::ZERO);
    let response = send(&local(4000), Request::get(url)).unwrap();
    assert_eq!((response.status, response.verdict()), (307, Verdict::Uncertain));
    worker.join().unwrap();
    thread::sleep(Duration::from_millis(200));
    assert!(matches!(second.accept(), Err(e) if e.kind() == ErrorKind::WouldBlock), "se siguió la redirección");
}

#[test]
fn rf23_chunked_responses_are_capped_by_size() {
    let chunk = format!("32\r\n{}\r\n", "a".repeat(50)).into_bytes();
    let (url, worker) = serve(
        vec![b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n".to_vec(), chunk.clone(), chunk, b"0\r\n\r\n".to_vec()],
        Duration::from_millis(20),
    );
    match send(&local(4000), Request::get(url)).unwrap_err() {
        HttpError::Uncertain { reason, status } => {
            assert_eq!(status, Some(200));
            assert_eq!(reason, "respuesta demasiado grande");
        }
        other => panic!("{other}"),
    }
    worker.join().unwrap();
}

#[test]
fn rf23_the_deadline_also_covers_a_slow_body() {
    let (url, worker) = serve(
        vec![b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n01".to_vec(), b"23456789".to_vec()],
        Duration::from_millis(3000),
    );
    let started = std::time::Instant::now();
    let error = send(&local(600), Request::get(url)).unwrap_err();
    assert!(error.is_uncertain(), "{error}");
    assert!(started.elapsed() < Duration::from_millis(2500), "el plazo no cortó el cuerpo lento");
    worker.join().unwrap();
}

#[test]
fn rf23_only_https_or_loopback_http_schemes_are_allowed() {
    for url in [
        "ftp://example.com/", "ws://127.0.0.1:1/", "wss://example.com/", "data:text/plain,hola", "javascript:alert(1)",
        "gopher://127.0.0.1:70/", "http://[::ffff:127.0.0.1]:1/", "https://[::]/", "http://10.0.0.5/",
    ] {
        assert!(matches!(validate_url(url, &Policy::self_hosted()), Err(HttpError::Blocked(_))), "{url}");
    }
    // Un error nunca repite la URL (puede llevar datos del usuario).
    let error = validate_url("https://user:clave-secreta@example.com/", &Policy::self_hosted()).unwrap_err();
    assert!(!error.to_string().contains("clave-secreta"));
}
