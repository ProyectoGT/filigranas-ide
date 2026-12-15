//! RF-23: la migración de credenciales heredadas mantiene separadas las conexiones A y B,
//! nunca devuelve el valor en el estado y deja la base sin tokens. Llavero simulado.
use std::{cell::RefCell, collections::BTreeMap};

use super::*;

#[derive(Default)]
struct Memory(RefCell<BTreeMap<String, Secret>>);

impl Vault for Memory {
    fn get(&self, integration: &str, name: &str) -> CmdResult<Option<Secret>> {
        Ok(self.0.borrow().get(&format!("{integration}/{name}")).cloned())
    }
    fn put(&self, integration: &str, name: &str, secret: &Secret) -> CmdResult<()> {
        self.0.borrow_mut().insert(format!("{integration}/{name}"), secret.clone());
        Ok(())
    }
}

#[test]
fn rf23_connections_a_and_b_keep_their_own_token_and_status_never_leaks_it() {
    let dir = std::env::temp_dir().join(format!("filigranas-v41-legacy-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("filigranas.db");
    let conn = db::open(&path).unwrap();
    for (key, value) in [("coolify.token.a", "tok-sintetico-AAAA"), ("coolify.token.b", "tok-sintetico-BBBB"), ("cloudflare.api_token", "cf-sintetico-CCCC")] {
        db::set_setting(&conn, key, value).unwrap();
    }
    let vault = Memory::default();
    let first = protect_with(&conn, &path, &vault).unwrap();
    assert!(first.pending.is_empty(), "{:?}", first.pending);
    let stored = |name: &str| vault.0.borrow().get(name).map(|s| s.expose().to_owned());
    assert_eq!(stored("coolify/inst-a").as_deref(), Some("tok-sintetico-AAAA"));
    assert_eq!(stored("coolify/inst-b").as_deref(), Some("tok-sintetico-BBBB"));
    assert_eq!(stored("cloudflare/default").as_deref(), Some("cf-sintetico-CCCC"));
    let mut connections: Vec<_> = first.affected.iter().map(|a| (a.integration.as_str(), a.connection.as_str(), a.current)).collect();
    connections.sort();
    assert_eq!(connections, vec![("cloudflare", "default", true), ("coolify", "a", true), ("coolify", "b", true)]);

    // Ni el estado guardado ni el leído llevan el valor; la base ya no lo contiene.
    let json = serde_json::to_string(&status(&conn).unwrap()).unwrap();
    assert!(!json.contains("sintetico"), "{json}");
    assert_eq!(find(&conn).unwrap().len(), 0);
    // Idempotente: una segunda pasada no duplica ni mueve tokens.
    let again = protect_with(&conn, &path, &vault).unwrap();
    assert_eq!(again.affected.len(), 3);
    assert_eq!(vault.0.borrow().len(), 3);
    drop(conn);
    std::fs::remove_dir_all(&dir).unwrap();
}
