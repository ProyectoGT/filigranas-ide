use std::time::Duration;

use serde_json::Value;

const ORIGIN: &str = "https://api.typesafe.ai";
const MAX_BODY_BYTES: usize = 65_536;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    Credential,
    RateLimit,
    Timeout,
    Unavailable,
    InvalidResponse,
    Http(u16),
}

impl Failure {
    pub fn status(self) -> Option<u16> {
        match self { Self::RateLimit => Some(429), Self::Http(status) => Some(status), _ => None }
    }
    pub fn code(self) -> &'static str {
        match self {
            Self::Credential => "credential",
            Self::RateLimit => "rate_limit",
            Self::Timeout => "timeout",
            Self::Unavailable => "unavailable",
            Self::InvalidResponse => "invalid_response",
            Self::Http(401 | 403) => "credential",
            Self::Http(_) => "http_error",
        }
    }
}

pub fn models(key: &str, timeout: u32) -> Result<Value, Failure> {
    request(&format!("{ORIGIN}/v1/models"), true, key, timeout, None)
}

pub fn evaluate(key: &str, timeout: u32, body: &Value) -> Result<Value, Failure> {
    request(&format!("{ORIGIN}/v1/systemone"), true, key, timeout, Some(body))
}

pub(crate) fn ensure_tls_provider() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

fn build_client(https_only: bool, timeout_secs: u64) -> Result<reqwest::Client, Failure> {
    ensure_tls_provider();
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .https_only(https_only)
        .timeout(Duration::from_secs(timeout_secs.max(1)))
        .build()
        .map_err(|_| Failure::Unavailable)
}

async fn read_bounded(mut resp: reqwest::Response, max_bytes: usize) -> Result<Vec<u8>, Failure> {
    if resp.content_length().is_some_and(|n| n > max_bytes as u64) {
        return Err(Failure::InvalidResponse);
    }
    let mut buf = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(map_reqwest_err)? {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(Failure::InvalidResponse);
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

/// Descarga texto acotado sobre HTTPS sin subprocesos externos (`curl`) para el cambio del BCE.
pub(super) fn fetch_text_https(url: &str, timeout_secs: u64, max_bytes: usize) -> Result<String, Failure> {
    let url = url.to_owned();
    run_async(async move {
        let client = build_client(true, timeout_secs)?;
        let resp = client.get(&url).send().await.map_err(map_reqwest_err)?;
        if !resp.status().is_success() {
            return Err(Failure::Http(resp.status().as_u16()));
        }
        let bytes = read_bounded(resp, max_bytes).await?;
        String::from_utf8(bytes).map_err(|_| Failure::InvalidResponse)
    })
}

fn map_reqwest_err(e: reqwest::Error) -> Failure {
    if e.is_timeout() {
        Failure::Timeout
    } else {
        Failure::Unavailable
    }
}

fn run_async<T: Send + 'static, F>(fut: F) -> Result<T, Failure>
where
    F: std::future::Future<Output = Result<T, Failure>> + Send + 'static,
{
    // Ejecuta en un hilo auxiliar con runtime current_thread dedicado para ser seguro
    // tanto desde hilos síncronos como desde workers Tokio sin bloquear el ejecutor.
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|_| Failure::Unavailable)?;
        rt.block_on(fut)
    })
    .join()
    .map_err(|_| Failure::Unavailable)?
}

/// H1 / HALL-095: cliente HTTP Rust nativo (`reqwest` + `rustls`), sin `curl` ni proxy heredado,
/// sin redirecciones y con límite estricto de tamaño de respuesta.
fn request(url: &str, https_only: bool, key: &str, timeout: u32, body: Option<&Value>) -> Result<Value, Failure> {
    if key.is_empty() || key.len() > 2048 || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~+/=".contains(&b)) {
        return Err(Failure::Credential);
    }
    let url = url.to_owned();
    let auth = format!("Bearer {key}");
    let payload = body.map(|v| v.to_string());
    let timeout_secs = u64::from(timeout.max(1));
    run_async(async move {
        let client = build_client(https_only, timeout_secs)?;
        let req = match payload {
            Some(json_body) => client
                .post(&url)
                .header("Authorization", auth)
                .header("Content-Type", "application/json")
                .body(json_body),
            None => client.get(&url).header("Authorization", auth),
        };
        let resp = req.send().await.map_err(map_reqwest_err)?;
        let status = resp.status().as_u16();
        match status {
            200 => {
                let bytes = read_bounded(resp, MAX_BODY_BYTES).await?;
                serde_json::from_slice(&bytes).map_err(|_| Failure::InvalidResponse)
            }
            401 => Err(Failure::Http(401)),
            403 => Err(Failure::Http(403)),
            429 => Err(Failure::RateLimit),
            code => Err(Failure::Http(code)),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{BufRead, BufReader, Read, Write}, net::TcpListener, thread, time::Duration};
    use super::super::{configure, decide, Change, Mode, Policy, Signals};

    #[test]
    fn configures_and_applies_choice_over_the_wire() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.local_addr().unwrap());
        let worker = thread::spawn(move || {
            for post in [false, true] {
                let (mut stream, _) = server.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut headers = String::new();
                loop {
                    let mut line = String::new();
                    assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                    if line == "\r\n" { break; }
                    headers.push_str(&line);
                }
                let lower_headers = headers.to_ascii_lowercase();
                assert!(lower_headers.contains("authorization: bearer fixture-token\r\n"), "{headers}");
                let body = if post {
                    assert!(headers.starts_with("POST /v1/systemone HTTP/"));
                    let size: usize = headers
                        .lines()
                        .find_map(|line| {
                            let (k, v) = line.split_once(':')?;
                            k.eq_ignore_ascii_case("content-length").then(|| v.trim())
                        })
                        .unwrap()
                        .parse()
                        .unwrap();
                    let mut data = vec![0; size];
                    reader.read_exact(&mut data).unwrap();
                    let payload: Value = serde_json::from_slice(&data).unwrap();
                    assert_eq!(payload["model"], "jev-latest");
                    assert_eq!(payload["questions"]["route"]["type"], "choice");
                    assert_eq!(payload["state"], serde_json::json!({
                        "risk":"low","priority":"normal","scope":"small","policy":"balanced","available_efforts":["low","medium","high"],
                        "history":"fresh","ambiguous_failure":false,"lightweight_available":false
                    }));
                    r#"{"model":"jev-1.14.0","answers":{"route":{"type":"choice","choice":"low","confidence":0.93}},"usage":{"input_tokens":220,"output_tokens":9}}"#
                } else {
                    assert!(headers.starts_with("GET /v1/models HTTP/"));
                    r#"{"models":[{"name":"jev-latest","description":"stable","release_date":"2026-09-15"}]}"#
                };
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let settings = configure(Change { mode: Mode::Active, policy: Policy::Balanced, timeout_secs: 2, consent: true, light_model: None, advisor: None, advisor_daily: None }, |timeout| {
            request(&format!("{url}/v1/models"), false, "fixture-token", timeout, None)
        }).unwrap();
        let signals = Signals { risk: "low", priority: "normal", scope: "small", history: "fresh", ambiguous_failure: false };
        let trace = decide(&settings, &signals, &["low".into(), "medium".into(), "high".into()], false, |body| {
            request(&format!("{url}/v1/systemone"), false, "fixture-token", 2, Some(body)).map_err(Failure::code)
        });
        assert_eq!((trace.source.as_str(), trace.effort.as_deref(), trace.input_tokens), ("jev", Some("low"), Some(220)));
        worker.join().unwrap();
        assert_eq!(request(&url, false, "injected\nheader", 1, None), Err(Failure::Credential));
        assert_eq!(request(&url, true, "fixture-token", 1, None), Err(Failure::Unavailable));
    }
}
