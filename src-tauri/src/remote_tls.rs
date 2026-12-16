//! Transporte de Filigranas Remote: TLS 1.3 mutuo con claves Ed25519 fijadas (RFC 7250).
//!
//! No hay autoridad certificadora: cada equipo tiene una clave y se le reconoce por la
//! huella SHA-256 de su clave pública. El cliente solo acepta la huella que recibió en la
//! invitación; el host identifica al dispositivo por la suya (RM-02).
use std::io::{Read, Write};
use std::net::{IpAddr, TcpStream};
use std::sync::Arc;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{ring as provider, verify_tls13_signature_with_raw_key, CryptoProvider};
use rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer, ServerName, SubjectPublicKeyInfoDer, UnixTime};
use rustls::server::danger::{ClientCertVerified, ClientCertVerifier};
use rustls::{CertificateError, ClientConfig, DigitallySignedStruct, DistinguishedName, Error, ServerConfig, SignatureScheme};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{err, CmdResult};

/// Versión del protocolo; un par con otra versión se rechaza con `remote_incompatible`.
pub const PROTOCOL: u64 = 1;
/// Tope de una trama entre equipos ya autenticados.
pub const MAX_FRAME: usize = 8 * 1024 * 1024;
/// Tope de la primera trama, antes de autenticar.
pub const MAX_HELLO: usize = 4 * 1024;

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Clone)]
pub struct Identity {
    key: Arc<rustls::sign::CertifiedKey>,
    pub fingerprint: String,
}

impl Identity {
    /// Clave privada nueva en PKCS#8; quien llama la guarda en el llavero del sistema.
    pub fn generate() -> CmdResult<Vec<u8>> {
        let doc = ring::signature::Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new())
            .map_err(|_| "remote_identity: no se pudo generar la clave del equipo")?;
        Ok(doc.as_ref().to_vec())
    }

    pub fn from_pkcs8(der: &[u8]) -> CmdResult<Self> {
        let key = provider::sign::any_eddsa_type(&PrivatePkcs8KeyDer::from(der))
            .map_err(|_| "remote_identity: la clave guardada del equipo no es válida")?;
        let spki = key.public_key().ok_or("remote_identity: clave sin parte pública")?.to_vec();
        Ok(Self {
            fingerprint: sha256_hex(&spki),
            key: Arc::new(rustls::sign::CertifiedKey::new(vec![CertificateDer::from(spki)], key)),
        })
    }

    pub fn server_config(&self) -> CmdResult<Arc<ServerConfig>> {
        let provider = Arc::new(provider::default_provider());
        let mut config = ServerConfig::builder_with_provider(provider.clone())
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(err)?
            .with_client_cert_verifier(Arc::new(AnyDeviceKey(provider)))
            .with_cert_resolver(Arc::new(rustls::server::AlwaysResolvesServerRawPublicKeys::new(self.key.clone())));
        // Sin reanudación: cada conexión vuelve a demostrar la posesión de la clave.
        config.session_storage = Arc::new(rustls::server::NoServerSessionStorage {});
        config.send_tls13_tickets = 0;
        Ok(Arc::new(config))
    }

    pub fn client_config(&self, host_fingerprint: &str) -> CmdResult<Arc<ClientConfig>> {
        let fingerprint = pinned_fingerprint(host_fingerprint)?;
        let provider = Arc::new(provider::default_provider());
        let mut config = ClientConfig::builder_with_provider(provider.clone())
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(err)?
            .dangerous() // Sustituye la PKI pública por la huella fijada; no desactiva la verificación.
            .with_custom_certificate_verifier(Arc::new(PinnedHost { provider, fingerprint }))
            .with_client_cert_resolver(Arc::new(rustls::client::AlwaysResolvesClientRawPublicKeys::new(self.key.clone())));
        config.resumption = rustls::client::Resumption::disabled();
        Ok(Arc::new(config))
    }
}

/// Huella SHA-256 que se fija: 64 dígitos hexadecimales, sin espacios alrededor y en minúsculas
/// (la grafía de `sha256_hex`). Una huella mal formada es un error propio antes de marcar, no un
/// fallo de certificado indistinguible de un host suplantado.
fn pinned_fingerprint(raw: &str) -> CmdResult<String> {
    let fingerprint = raw.trim().to_ascii_lowercase();
    if fingerprint.len() == 64 && fingerprint.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(fingerprint)
    } else {
        Err("remote_fingerprint_invalid: la huella del host no es un SHA-256 hexadecimal".into())
    }
}

fn verify_raw(provider: &CryptoProvider, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
    verify_tls13_signature_with_raw_key(message, &SubjectPublicKeyInfoDer::from(cert.as_ref()), dss, &provider.signature_verification_algorithms)
}

/// Acepta únicamente el host cuya huella venía en la invitación.
#[derive(Debug)]
struct PinnedHost {
    provider: Arc<CryptoProvider>,
    fingerprint: String,
}

impl ServerCertVerifier for PinnedHost {
    fn verify_server_cert(&self, key: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: &ServerName<'_>, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, Error> {
        if sha256_hex(key.as_ref()) == self.fingerprint {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure))
        }
    }
    fn verify_tls12_signature(&self, _: &[u8], _: &CertificateDer<'_>, _: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        Err(Error::General("solo TLS 1.3".into()))
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_raw(&self.provider, message, cert, dss)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![SignatureScheme::ED25519]
    }
    fn requires_raw_public_keys(&self) -> bool {
        true
    }
}

/// El host exige que el cliente demuestre poseer su clave. Qué puede hacer esa clave
/// (nada, si no está emparejada) lo decide `remote_host` en cada petición.
#[derive(Debug)]
struct AnyDeviceKey(Arc<CryptoProvider>);

impl ClientCertVerifier for AnyDeviceKey {
    fn root_hint_subjects(&self) -> &[DistinguishedName] {
        &[]
    }
    fn verify_client_cert(&self, _: &CertificateDer<'_>, _: &[CertificateDer<'_>], _: UnixTime) -> Result<ClientCertVerified, Error> {
        Ok(ClientCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, _: &[u8], _: &CertificateDer<'_>, _: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        Err(Error::General("solo TLS 1.3".into()))
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_raw(&self.0, message, cert, dss)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![SignatureScheme::ED25519]
    }
    fn requires_raw_public_keys(&self) -> bool {
        true
    }
}

pub type ServerStream = rustls::StreamOwned<rustls::ServerConnection, TcpStream>;
pub type ClientStream = rustls::StreamOwned<rustls::ClientConnection, TcpStream>;

/// Trama: longitud de 4 bytes (big endian) y un objeto JSON.
pub fn write_frame(stream: &mut impl Write, value: &Value) -> std::io::Result<()> {
    let body = serde_json::to_vec(value)?;
    if body.len() > MAX_FRAME {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "remote_frame_too_large"));
    }
    let mut wire = Vec::with_capacity(body.len() + 4);
    wire.extend_from_slice(&(body.len() as u32).to_be_bytes());
    wire.extend_from_slice(&body);
    stream.write_all(&wire)?;
    stream.flush()
}

pub fn read_frame(stream: &mut impl Read, max: usize) -> std::io::Result<Value> {
    let mut len = [0u8; 4];
    stream.read_exact(&mut len)?;
    let len = u32::from_be_bytes(len) as usize;
    if len > max {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "remote_frame_too_large"));
    }
    // Reserva a medida que llegan datos: una longitud falsa no consume memoria.
    let mut body = Vec::new();
    stream.take(len as u64).read_to_end(&mut body)?;
    if body.len() != len {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    Ok(serde_json::from_slice(&body)?)
}

/// Loopback, LAN privada, enlace local o CGNAT (Tailscale). Nunca Internet.
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_loopback() || v4.is_private() || v4.is_link_local() || (a == 100 && (64..128).contains(&b))
        }
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_private(IpAddr::V4(v4)),
            None => v6.is_loopback() || v6.is_unique_local() || v6.is_unicast_link_local(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_private_networks_are_reachable() {
        for ok in ["127.0.0.1", "192.168.1.4", "10.0.0.2", "172.16.3.3", "100.101.2.3", "169.254.1.1", "::1", "fd00::1", "::ffff:10.0.0.1"] {
            assert!(is_private(ok.parse().unwrap()), "{ok}");
        }
        for no in ["8.8.8.8", "0.0.0.0", "100.128.0.1", "172.32.0.1", "2001:4860::1", "::ffff:8.8.8.8"] {
            assert!(!is_private(no.parse().unwrap()), "{no}");
        }
    }

    #[test]
    fn frames_are_bounded_and_truncation_is_an_error() {
        let mut wire = Vec::new();
        write_frame(&mut wire, &serde_json::json!({ "a": 1 })).unwrap();
        assert_eq!(read_frame(&mut wire.as_slice(), 64).unwrap()["a"], 1);
        assert!(read_frame(&mut wire.as_slice(), 2).is_err());
        assert!(read_frame(&mut &wire[..wire.len() - 1], 64).is_err());
        assert!(read_frame(&mut [0xff, 0xff, 0xff, 0xff].as_slice(), MAX_FRAME).is_err());
    }
}

#[cfg(test)]
#[path = "../tests/git_services_tls_tools_h1/remote_tls_h1.rs"]
mod git_services_tls_tools_h1_tests;
