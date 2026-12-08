//! Secretos de las integraciones en el llavero del sistema operativo.
//! Nunca pasan por SQLite, argumentos, entorno ni registros.
use std::fmt;

use crate::CmdResult;

/// Límite de Credential Manager: 2560 bytes en UTF-16.
const MAX_LEN: usize = 1280;

#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    /// ASCII visible y sin espacios: se puede usar en una cabecera sin escapar.
    /// El material binario (claves mTLS) se guarda en base64.
    pub fn new(value: &str) -> CmdResult<Self> {
        let value = value.trim();
        if value.is_empty() || value.len() > MAX_LEN || !value.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("integration_secret_invalid: formato de credencial no válido".into());
        }
        Ok(Self(value.to_owned()))
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(***)")
    }
}

fn service(integration: &str, name: &str) -> CmdResult<String> {
    let valid = |v: &str| !v.is_empty() && v.len() <= 128 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b));
    if !valid(integration) || !valid(name) {
        return Err("integration_secret_invalid: identificador de credencial no válido".into());
    }
    Ok(format!("Filigranas IDE/{integration}/{name}"))
}

/// `None`: no existe o el llavero está bloqueado. `name` identifica el destino
/// (por ejemplo, el id del vínculo).
pub fn read(integration: &str, name: &str) -> Option<Secret> {
    vault::read_service(&service(integration, name).ok()?).and_then(|v| Secret::new(&v).ok())
}

/// Distingue «no existe» (`None`) de «no se pudo leer» (error).
pub fn try_read(integration: &str, name: &str) -> CmdResult<Option<Secret>> {
    vault::try_read_service(&service(integration, name)?)?.map(|v| Secret::new(&v)).transpose()
}

pub fn save(integration: &str, name: &str, secret: &Secret) -> CmdResult<()> {
    vault::change_service(&service(integration, name)?, Some(secret.expose()))
}

/// Idempotente: borrar un secreto inexistente no es un error.
pub fn delete(integration: &str, name: &str) -> CmdResult<()> {
    vault::change_service(&service(integration, name)?, None)
}

#[cfg(not(test))]
use crate::jev::credential as vault;

/// Las pruebas nunca tocan el llavero del usuario.
#[cfg(test)]
mod vault {
    use std::{collections::BTreeMap, sync::Mutex};

    static ITEMS: Mutex<BTreeMap<String, String>> = Mutex::new(BTreeMap::new());

    pub fn read_service(service: &str) -> Option<String> {
        ITEMS.lock().unwrap().get(service).cloned()
    }

    pub fn try_read_service(service: &str) -> Result<Option<String>, String> { Ok(read_service(service)) }

    pub fn change_service(service: &str, value: Option<&str>) -> Result<(), String> {
        let mut items = ITEMS.lock().unwrap();
        match value {
            Some(v) => items.insert(service.into(), v.into()),
            None => items.remove(service),
        };
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_are_scoped_validated_and_redacted() {
        let key = Secret::new(" token-1 ").unwrap();
        assert_eq!(format!("{key:?}"), "Secret(***)");
        save("fixture", "a", &key).unwrap();
        assert_eq!(read("fixture", "a").unwrap().expose(), "token-1");
        assert!(read("fixture", "b").is_none());
        delete("fixture", "a").unwrap();
        delete("fixture", "a").unwrap();
        assert!(read("fixture", "a").is_none());
        for bad in ["", "a\r\nX: 1", "con espacio", "ñ", &"x".repeat(MAX_LEN + 1)] {
            assert!(Secret::new(bad).is_err());
        }
        assert!(save("fixture/otro", "a", &key).is_err());
    }

    #[test]
    #[ignore = "escribe y borra un elemento desechable en el llavero real"]
    fn real_os_vault_roundtrip() {
        use crate::jev::credential as os;
        let name = service("fixture", &uuid::Uuid::new_v4().to_string()).unwrap();
        assert!(os::read_service(&name).is_none());
        let long = "k".repeat(MAX_LEN);
        let first = os::change_service(&name, Some("fixture-first")).map(|()| os::read_service(&name));
        let replaced = os::change_service(&name, Some(&long)).map(|()| os::read_service(&name));
        os::change_service(&name, None).unwrap();
        assert_eq!(first.unwrap().as_deref(), Some("fixture-first"));
        assert_eq!(replaced.unwrap(), Some(long));
        assert!(os::read_service(&name).is_none());
        println!("VAULT_ROUNDTRIP save=true replace=true delete=true");
    }
}
