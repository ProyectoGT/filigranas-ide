//! RF-22 / CA-08: mTLS con huella fijada. Una huella mal formada se distingue de una huella
//! que no coincide, y la misma huella en otra grafía (mayúsculas, espacios) fija la misma clave.
use super::*;

fn identity() -> Identity {
    Identity::from_pkcs8(&Identity::generate().unwrap()).unwrap()
}

/// Apretón de manos TLS 1.3 completo en memoria; devuelve el primer error de cualquiera de los lados.
fn handshake(client: Arc<ClientConfig>, server: Arc<ServerConfig>) -> Result<(), Error> {
    let mut c = rustls::ClientConnection::new(client, ServerName::try_from("filigranas.remote").unwrap())?;
    let mut s = rustls::ServerConnection::new(server)?;
    macro_rules! pump {
        ($from:expr, $to:expr) => {{
            let mut wire = Vec::new();
            while $from.wants_write() { $from.write_tls(&mut wire).unwrap(); }
            let mut rest = wire.as_slice();
            while !rest.is_empty() { $to.read_tls(&mut rest).unwrap(); }
            $to.process_new_packets()?;
        }};
    }
    for _ in 0..16 {
        pump!(c, s);
        pump!(s, c);
        if !c.is_handshaking() && !s.is_handshaking() {
            return Ok(());
        }
    }
    Err(Error::General("el apretón de manos no terminó".into()))
}

#[test]
fn the_pinned_fingerprint_is_normalised_and_still_verified() {
    let (host, device) = (identity(), identity());
    let server = host.server_config().unwrap();
    assert_eq!(host.fingerprint.len(), 64);
    handshake(device.client_config(&host.fingerprint).unwrap(), server.clone()).unwrap();
    for spelling in [host.fingerprint.to_uppercase(), format!("  {}\n", host.fingerprint)] {
        let config = device.client_config(&spelling).unwrap();
        handshake(config, server.clone()).unwrap_or_else(|e| panic!("la huella {spelling:?} no fijó la clave del host: {e}"));
    }
}

#[test]
fn a_malformed_fingerprint_is_rejected_before_dialing_with_its_own_error() {
    let device = identity();
    let host = identity();
    for bad in ["", "abc", &host.fingerprint[..63], &format!("{}0", host.fingerprint), &host.fingerprint.replace(|c: char| c.is_ascii_digit(), "g"), &format!("{}é", &host.fingerprint[..62])] {
        let error = device.client_config(bad).err().unwrap_or_else(|| panic!("huella mal formada aceptada: {bad:?}"));
        assert!(error.starts_with("remote_fingerprint_invalid"), "{bad:?}: {error}");
    }
}

#[test]
fn a_well_formed_but_different_fingerprint_fails_as_a_certificate_mismatch() {
    let (host, other, device) = (identity(), identity(), identity());
    let error = handshake(device.client_config(&other.fingerprint).unwrap(), host.server_config().unwrap()).unwrap_err();
    assert_eq!(error, Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure));
}
