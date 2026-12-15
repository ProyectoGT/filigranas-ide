//! Cliente HTTP de las integraciones: reqwest + rustls, sin proxy, redirecciones ni reintentos.
//!
//! Valida todas las direcciones del destino y conecta exactamente a ellas, de modo que una
//! segunda resolución DNS no puede desviar la petición. Distingue lo que no llegó a salir
//! (`NotSent`) de lo que pudo tener efecto (`Uncertain`).
use std::{
    fmt,
    net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs},
    sync::mpsc,
    time::Duration,
};

pub use reqwest::Method;
use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION, CONTENT_TYPE, USER_AGENT},
    Url,
};
use serde_json::Value;

use super::secrets::Secret;

#[derive(Clone, Copy, Debug)]
pub struct Policy {
    /// Hosts exactos admitidos. Vacío: cualquiera que supere el filtro de direcciones.
    pub hosts: &'static [&'static str],
    /// Admite RFC 1918 y CGNAT (servidores propios, Tailscale). Nunca metadatos ni enlace local.
    pub private: bool,
    /// Admite `127.0.0.1`, `[::1]` y `localhost`, los únicos destinos con `http://`.
    pub loopback: bool,
    pub timeout: Duration,
    pub max_response: usize,
}

impl Policy {
    /// API pública con hosts fijos, por ejemplo `&["api.cloudflare.com"]`.
    pub const fn public(hosts: &'static [&'static str]) -> Self {
        Self { hosts, private: false, loopback: false, timeout: Duration::from_secs(20), max_response: 4 << 20 }
    }

    /// Servidor elegido por el usuario (Coolify, comprobaciones de salud).
    pub const fn self_hosted() -> Self {
        Self { hosts: &[], private: true, loopback: true, timeout: Duration::from_secs(20), max_response: 4 << 20 }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HttpError {
    /// La política rechazó la petición; no hubo conexión con el destino.
    Blocked(&'static str),
    /// Falló antes de enviar (DNS, conexión o TLS). Seguro que no hubo efecto.
    NotSent(&'static str),
    /// Se envió, o pudo enviarse, sin respuesta completa. Una mutación exige reconciliar.
    Uncertain { reason: &'static str, status: Option<u16> },
}

impl HttpError {
    pub fn is_uncertain(&self) -> bool {
        matches!(self, Self::Uncertain { .. })
    }
}

impl fmt::Display for HttpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Blocked(reason) => write!(f, "integration_http_blocked: {reason}"),
            Self::NotSent(reason) => write!(f, "integration_http_not_sent: {reason}"),
            Self::Uncertain { reason, status: Some(s) } => write!(f, "integration_http_uncertain: {reason} (HTTP {s})"),
            Self::Uncertain { reason, status: None } => write!(f, "integration_http_uncertain: {reason}"),
        }
    }
}

/// Cómo interpretar el estado HTTP de una mutación.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    /// 2xx. El contrato del proveedor aún puede exigir comprobar el cuerpo.
    Accepted,
    /// 4xx salvo 408: el destino la rechazó.
    Rejected,
    /// 3xx, 408 o 5xx: pudo tener efecto.
    Uncertain,
}

#[derive(Debug)]
pub struct Response {
    pub status: u16,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

impl Response {
    pub fn verdict(&self) -> Verdict {
        match self.status {
            200..=299 => Verdict::Accepted,
            408 => Verdict::Uncertain,
            400..=499 => Verdict::Rejected,
            _ => Verdict::Uncertain,
        }
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name)?.to_str().ok()
    }

    pub fn json(&self) -> Option<Value> {
        serde_json::from_slice(&self.body).ok()
    }
}

#[derive(Debug)]
pub struct Request {
    method: Method,
    url: String,
    headers: Result<HeaderMap, HttpError>,
    body: Option<Vec<u8>>,
}

impl Request {
    pub fn new(method: Method, url: impl Into<String>) -> Self {
        Self { method, url: url.into(), headers: Ok(HeaderMap::new()), body: None }
    }

    pub fn get(url: impl Into<String>) -> Self {
        Self::new(Method::GET, url)
    }

    pub fn post(url: impl Into<String>) -> Self {
        Self::new(Method::POST, url)
    }

    fn insert(mut self, name: HeaderName, value: &str, sensitive: bool) -> Self {
        if let Ok(headers) = &mut self.headers {
            match HeaderValue::from_str(value) {
                Ok(mut value) => {
                    value.set_sensitive(sensitive);
                    headers.insert(name, value);
                }
                Err(_) => self.headers = Err(HttpError::Blocked("cabecera no válida")),
            }
        }
        self
    }

    /// `name` en minúsculas.
    pub fn header(self, name: &'static str, value: &str) -> Self {
        self.insert(HeaderName::from_static(name), value, false)
    }

    /// Por ejemplo `x-api-key`. `name` en minúsculas.
    pub fn secret_header(self, name: &'static str, secret: &Secret) -> Self {
        self.insert(HeaderName::from_static(name), secret.expose(), true)
    }

    pub fn bearer(self, secret: &Secret) -> Self {
        self.insert(AUTHORIZATION, &format!("Bearer {}", secret.expose()), true)
    }

    pub fn json(self, body: &Value) -> Self {
        self.body("application/json", body.to_string().into_bytes())
    }

    pub fn body(mut self, content_type: &str, body: Vec<u8>) -> Self {
        self.body = Some(body);
        self.insert(CONTENT_TYPE, content_type, false)
    }
}

fn forbidden(ip: IpAddr, policy: &Policy) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            let private = v4.is_private() || (o[0] == 100 && (o[1] & 0xc0) == 64);
            (v4.is_loopback() && !policy.loopback)
                || (private && !policy.private)
                || o == [100, 100, 100, 200]
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_documentation()
                || o[0] == 0
                || o[0] >= 240
                || (o[0] == 192 && o[1] == 0 && o[2] == 0)
                || (o[0] == 198 && (o[1] & 0xfe) == 18)
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            if v6.is_loopback() {
                return !policy.loopback;
            }
            // IPv4 mapeada o traducida por NAT64: cuenta la dirección incrustada.
            if let Some(v4) = v6.to_ipv4_mapped() {
                return forbidden(v4.into(), policy);
            }
            if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                let [a, b] = s[6].to_be_bytes();
                let [c, d] = s[7].to_be_bytes();
                return forbidden(Ipv4Addr::new(a, b, c, d).into(), policy);
            }
            // Solo unicast global; fuera Teredo, 6to4 y documentación.
            (s[0] & 0xe000) != 0x2000 || (s[0] == 0x2001 && (s[1] < 0x200 || s[1] == 0xdb8)) || s[0] == 0x2002
        }
    }
}

struct Target {
    url: Url,
    host: String,
    addrs: Vec<SocketAddr>,
}

fn literal_ip(host: &str) -> Option<IpAddr> {
    host.trim_end_matches('.').trim_start_matches('[').trim_end_matches(']').parse().ok()
}

fn check_url(raw: &str, policy: &Policy) -> Result<(Url, String), HttpError> {
    if raw.bytes().any(|b| b <= 0x20 || b == 0x7f || b == b'\\') {
        return Err(HttpError::Blocked("URL con caracteres prohibidos"));
    }
    let url = Url::parse(raw).map_err(|_| HttpError::Blocked("URL no válida"))?;
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return Err(HttpError::Blocked("URL con credenciales o fragmento"));
    }
    let host = url.host_str().ok_or(HttpError::Blocked("URL sin host"))?.to_owned();
    let name = host.trim_end_matches('.');
    let ip = literal_ip(&host);
    // `Url` normaliza 2852039166 o 0xa9fea9fe: solo se admite la forma canónica escrita.
    if matches!(ip, Some(IpAddr::V4(v4)) if !raw.contains(&format!("://{v4}"))) {
        return Err(HttpError::Blocked("dirección IP ofuscada"));
    }
    let local = name == "localhost" || ip.is_some_and(|ip| ip.is_loopback());
    match url.scheme() {
        "https" => {}
        "http" if local && policy.loopback => {}
        _ => return Err(HttpError::Blocked("solo se admite https (http en loopback)")),
    }
    if !policy.hosts.is_empty() && !policy.hosts.contains(&host.as_str()) {
        return Err(HttpError::Blocked("host fuera de la lista admitida"));
    }
    if matches!(name, "metadata" | "metadata.google.internal") {
        return Err(HttpError::Blocked("host de metadatos"));
    }
    if ip.is_some_and(|ip| forbidden(ip, policy)) {
        return Err(HttpError::Blocked("dirección IP no permitida"));
    }
    Ok((url, host))
}

/// Comprueba una URL al guardarla, sin resolver DNS. `send` vuelve a validarla siempre.
pub fn validate_url(raw: &str, policy: &Policy) -> Result<(), HttpError> {
    check_url(raw, policy).map(|_| ())
}

type Resolver = fn(&str, u16) -> std::io::Result<Vec<SocketAddr>>;

fn system_resolver(host: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
    Ok((host, port).to_socket_addrs()?.collect())
}

fn resolve(raw: &str, policy: &Policy, resolver: Resolver) -> Result<Target, HttpError> {
    let (url, host) = check_url(raw, policy)?;
    let port = url.port_or_known_default().ok_or(HttpError::Blocked("puerto no válido"))?;
    if let Some(ip) = literal_ip(&host) {
        return Ok(Target { url, host, addrs: vec![SocketAddr::new(ip, port)] });
    }
    // El resolutor del sistema no tiene plazo propio.
    let (tx, rx) = mpsc::channel();
    let name = host.clone();
    std::thread::spawn(move || tx.send(resolver(&name, port)));
    let addrs = rx
        .recv_timeout(policy.timeout.min(Duration::from_secs(10)))
        .map_err(|_| HttpError::NotSent("DNS sin respuesta"))?
        .map_err(|_| HttpError::NotSent("DNS no resuelve el host"))?;
    if addrs.is_empty() {
        return Err(HttpError::NotSent("DNS no resuelve el host"));
    }
    // Un dominio remoto nunca puede apuntar al propio equipo, aunque la política admita loopback.
    let by_name = Policy { loopback: policy.loopback && host.trim_end_matches('.') == "localhost", ..*policy };
    if addrs.iter().any(|a| forbidden(a.ip(), &by_name)) {
        return Err(HttpError::Blocked("el host resuelve a una dirección no permitida"));
    }
    // `localhost` podría resolverse fuera del equipo y allí se admite `http://`.
    if by_name.loopback && addrs.iter().any(|a| !a.ip().is_loopback()) {
        return Err(HttpError::Blocked("localhost no resuelve a loopback"));
    }
    Ok(Target { url, host, addrs })
}

/// Direcciones ya validadas de un destino, para quien abre su propia conexión (proxy `CONNECT`
/// de Browser QA). Hay que conectar a ellas, sin volver a resolver el nombre.
pub fn pinned_addresses(raw: &str, policy: &Policy) -> Result<Vec<SocketAddr>, HttpError> {
    resolve(raw, policy, system_resolver).map(|target| target.addrs)
}

/// Bloquea el hilo actual; DNS y petición tienen plazo. Llámalo sin el mutex de la base tomado.
pub fn send(policy: &Policy, request: Request) -> Result<Response, HttpError> {
    send_with(policy, request, system_resolver)
}

fn send_with(policy: &Policy, request: Request, resolver: Resolver) -> Result<Response, HttpError> {
    let Request { method, url, headers, body } = request;
    let mut headers = headers?;
    headers.entry(USER_AGENT).or_insert(HeaderValue::from_static("Filigranas"));
    let target = resolve(&url, policy, resolver)?;
    let policy = *policy;
    // Runtime propio: seguro desde hilos síncronos y desde workers de Tokio.
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|_| HttpError::NotSent("runtime no disponible"))?;
        runtime.block_on(exchange(policy, target, method, headers, body))
    })
    .join()
    .unwrap_or(Err(HttpError::Uncertain { reason: "fallo interno durante el envío", status: None }))
}

async fn exchange(policy: Policy, target: Target, method: Method, headers: HeaderMap, body: Option<Vec<u8>>) -> Result<Response, HttpError> {
    crate::jev::typesafe::ensure_tls_provider();
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .resolve_to_addrs(&target.host, &target.addrs)
        // Menor que el plazo total para que un fallo de conexión se reconozca como no enviado.
        .connect_timeout(policy.timeout / 2)
        .timeout(policy.timeout)
        .build()
        .map_err(|_| HttpError::NotSent("cliente no disponible"))?;
    let mut request = client.request(method, target.url).headers(headers);
    if let Some(body) = body {
        request = request.body(body);
    }
    let mut response = request.send().await.map_err(|e| {
        if e.is_connect() || e.is_builder() {
            HttpError::NotSent("no se pudo conectar con el destino")
        } else if e.is_timeout() {
            HttpError::Uncertain { reason: "sin respuesta en el plazo", status: None }
        } else {
            HttpError::Uncertain { reason: "conexión interrumpida", status: None }
        }
    })?;
    let status = response.status().as_u16();
    let headers = response.headers().clone();
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| HttpError::Uncertain { reason: "respuesta incompleta", status: Some(status) })?
    {
        if body.len() + chunk.len() > policy.max_response {
            return Err(HttpError::Uncertain { reason: "respuesta demasiado grande", status: Some(status) });
        }
        body.extend_from_slice(&chunk);
    }
    Ok(Response { status, headers, body })
}

#[cfg(test)]
#[path = "../../tests/delivery_ci_integrations/http.rs"]
mod v41_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    fn local() -> Policy {
        Policy { timeout: Duration::from_secs(4), max_response: 64, ..Policy::self_hosted() }
    }

    /// Servidor de una sola conexión: devuelve la petición recibida, en minúsculas.
    fn serve(reply: &'static [u8]) -> (String, thread::JoinHandle<String>) {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/x", server.local_addr().unwrap());
        let worker = thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut data = Vec::new();
            let mut buf = [0; 1024];
            while !data.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = stream.read(&mut buf).unwrap();
                assert_ne!(n, 0);
                data.extend_from_slice(&buf[..n]);
            }
            stream.write_all(reply).unwrap();
            String::from_utf8_lossy(&data).to_ascii_lowercase()
        });
        (url, worker)
    }

    #[test]
    fn rejects_ssrf_destinations_before_connecting() {
        let public = Policy::public(&[]);
        let hosted = Policy::self_hosted();
        for url in [
            "https://169.254.169.254/", "https://100.100.100.200/", "https://2852039166/", "https://0xa9fea9fe/",
            "https://0251.0376.0251.0376/", "https://127.1/", "https://0.0.0.0/",
            "https://[::ffff:169.254.169.254]/", "https://[64:ff9b::a9fe:a9fe]/", "https://[::169.254.169.254]/",
            "https://[fe80::1]/", "https://[fd00:ec2::254]/", "https://[2002:7f00:1::]/",
            "https://metadata.google.internal./", "https://user:pass@example.com/", "http://example.com/",
            "file:///etc/passwd", "https://example.com/\r\nX: 1", "https://example.com\\@evil.test/",
        ] {
            for policy in [&public, &hosted] {
                assert!(matches!(validate_url(url, policy), Err(HttpError::Blocked(_))), "{url}");
            }
        }
        for url in [
            "https://10.0.0.5/", "https://192.168.1.2:3000/", "https://100.101.1.1/", "https://[2606:4700::1111]/",
            "http://127.0.0.1:3000/", "http://[::1]:3000/", "http://localhost:3000/",
        ] {
            assert!(validate_url(url, &hosted).is_ok(), "{url}");
        }
        for url in ["https://10.0.0.5/", "https://100.101.1.1/", "https://127.0.0.1/", "https://[::1]/"] {
            assert!(validate_url(url, &public).is_err(), "{url}");
        }
        let fixed = Policy::public(&["api.cloudflare.com"]);
        assert!(validate_url("https://api.cloudflare.com/client/v4", &fixed).is_ok());
        assert!(validate_url("https://api.cloudflare.com.evil.test/", &fixed).is_err());
    }

    #[test]
    fn dns_answers_are_all_validated_and_remote_names_never_reach_loopback() {
        fn mixed(_: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
            Ok(vec![SocketAddr::from(([93, 184, 216, 34], port)), SocketAddr::from(([169, 254, 169, 254], port))])
        }
        fn loopback(_: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
            Ok(vec![SocketAddr::from(([127, 0, 0, 1], port))])
        }
        fn public(_: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
            Ok(vec![SocketAddr::from(([93, 184, 216, 34], port))])
        }
        fn missing(_: &str, _: u16) -> std::io::Result<Vec<SocketAddr>> {
            Err(std::io::ErrorKind::NotFound.into())
        }
        let send = |url: &str, resolver| send_with(&local(), Request::post(url), resolver).unwrap_err();
        assert!(matches!(send("https://panel.example.test/", mixed), HttpError::Blocked(_)));
        assert!(matches!(send("https://panel.example.test/", loopback), HttpError::Blocked(_)));
        assert!(matches!(send("http://localhost/", public), HttpError::Blocked(_)));
        assert!(matches!(send("https://panel.example.test/", missing), HttpError::NotSent(_)));
    }

    #[test]
    fn pinned_addresses_returns_only_validated_destinations() {
        let policy = Policy::public(&[]);
        assert_eq!(pinned_addresses("https://93.184.216.34/", &policy), Ok(vec![SocketAddr::from(([93, 184, 216, 34], 443))]));
        for url in ["https://localhost/", "https://10.0.0.5/", "https://169.254.169.254/", "http://93.184.216.34/"] {
            assert!(matches!(pinned_addresses(url, &policy), Err(HttpError::Blocked(_))), "{url}");
        }
        assert!(pinned_addresses("http://localhost:3000/", &local()).unwrap().iter().all(|a| a.ip().is_loopback() && a.port() == 3000));
    }

    /// El nombre no existe en DNS: solo se llega si se usa la dirección validada.
    #[test]
    fn connects_to_the_validated_address_without_resolving_again() {
        let (url, worker) = serve(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
        let mut target = resolve(&url, &local(), system_resolver).unwrap();
        target.url = Url::parse(&url.replace("127.0.0.1", "rebind.invalid")).unwrap();
        target.host = "rebind.invalid".into();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let response = runtime.block_on(exchange(local(), target, Method::GET, HeaderMap::new(), None)).unwrap();
        assert_eq!((response.status, response.verdict()), (200, Verdict::Accepted));
        assert!(worker.join().unwrap().contains("host: rebind.invalid"));
    }

    #[test]
    fn sends_secrets_only_in_redacted_headers_and_does_not_follow_redirects() {
        let (url, worker) = serve(b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 0\r\n\r\n");
        let request = Request::post(url).secret_header("x-api-key", &Secret::new("clave-fixture").unwrap());
        assert!(!format!("{request:?}").contains("clave-fixture"));
        let response = send(&local(), request).unwrap();
        assert_eq!((response.status, response.verdict()), (302, Verdict::Uncertain));
        assert!(worker.join().unwrap().contains("x-api-key: clave-fixture"));
    }

    #[test]
    fn distinguishes_not_sent_from_uncertain() {
        let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let refused = send(&local(), Request::post(format!("http://{closed}/"))).unwrap_err();
        assert!(matches!(refused, HttpError::NotSent(_)), "{refused}");

        let cases: [(&[u8], Option<u16>); 3] = [
            (b"", None),
            (b"HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\ncorta", Some(200)),
            (b"HTTP/1.1 200 OK\r\nContent-Length: 70\r\n\r\n0123456789012345678901234567890123456789012345678901234567890123456789", Some(200)),
        ];
        for (reply, expected) in cases {
            let (url, worker) = serve(reply);
            match send(&local(), Request::post(url)).unwrap_err() {
                HttpError::Uncertain { status, .. } => assert_eq!(status, expected),
                other => panic!("{other}"),
            }
            worker.join().unwrap();
        }

        // Acepta y calla: el plazo vence después de enviar.
        let silent = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", silent.local_addr().unwrap());
        let policy = Policy { timeout: Duration::from_millis(800), ..local() };
        assert!(send(&policy, Request::post(url)).unwrap_err().is_uncertain());
    }
}
