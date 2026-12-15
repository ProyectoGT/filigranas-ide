//! Saca al llavero las credenciales en claro de `settings`, en la base viva y en sus copias
//! `.pre-*.sqlite3`. Ninguna versión publicada las escribió ahí: es defensa en profundidad.
//! Si un paso falla, el original queda intacto y se reintenta en el siguiente arranque.
use std::path::{Path, PathBuf};

use rusqlite::{types::ValueRef, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::secrets::{self, Secret};
use crate::{db, err, CmdResult};

const STATUS_KEY: &str = "credentials.legacy_status";
/// La base viva se compactó después de retirar credenciales: sin restos en páginas libres.
const CLEAN_KEY: &str = "credentials.live_clean";
/// Incluye las claves de la época Dokploy (B-02b): se protegen en su propio espacio del llavero
/// (`dokploy/…`) y nunca se reinterpretan como credenciales de Coolify.
const KEYS: &str = "(key IN ('coolify.api_token','coolify_api_token','coolify.token',
                             'dokploy.api_token','dokploy_api_token','dokploy.token','cloudflare.api_token')
    OR key GLOB 'coolify.token.*' OR key GLOB 'dokploy.token.*') AND trim(value) <> ''";

/// Conexión cuyo token estuvo en claro: hay que rotarlo. Nunca incluye el valor.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Affected {
    pub integration: String,
    pub connection: String,
    /// Nombre en el llavero: `Filigranas IDE/<integration>/<stored_as>`.
    pub stored_as: String,
    /// `false`: es un token distinto del vigente, guardado aparte.
    pub current: bool,
    pub found_in: Vec<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub affected: Vec<Affected>,
    /// Archivos que no se pudieron limpiar; se reintentan al arrancar.
    pub pending: Vec<String>,
}

struct Found {
    key: String,
    integration: &'static str,
    connection: String,
    name: String,
    value: String,
}

/// El llavero, inyectable para probar sus fallos.
pub(crate) trait Vault {
    fn get(&self, integration: &str, name: &str) -> CmdResult<Option<Secret>>;
    fn put(&self, integration: &str, name: &str, secret: &Secret) -> CmdResult<()>;
}

pub(crate) struct OsVault;
impl Vault for OsVault {
    fn get(&self, integration: &str, name: &str) -> CmdResult<Option<Secret>> { secrets::try_read(integration, name) }
    fn put(&self, integration: &str, name: &str, secret: &Secret) -> CmdResult<()> { secrets::save(integration, name, secret) }
}

fn find(conn: &Connection) -> CmdResult<Vec<Found>> {
    if !conn.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'").map_err(err)?.exists([]).map_err(err)? {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(&format!("SELECT key, value FROM settings WHERE {KEYS} ORDER BY key")).map_err(err)?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(err)?;
    rows.map(|row| {
        let (key, value) = row.map_err(err)?;
        let integration = if key.starts_with("cloudflare") { "cloudflare" } else if key.starts_with("dokploy") { "dokploy" } else { "coolify" };
        let connection = key.strip_prefix(&format!("{integration}.token.")).filter(|s| !s.trim().is_empty()).unwrap_or("default").to_owned();
        let name = if integration == "cloudflare" { connection.clone() } else { format!("inst-{connection}") };
        Ok(Found { key, integration, connection, name, value })
    })
    .collect()
}

/// Guarda sin pisar nunca el token vigente y lo verifica leyéndolo.
fn keep(vault: &dyn Vault, found: &Found) -> CmdResult<(String, bool)> {
    let secret = Secret::new(&found.value)?;
    let (name, current) = match vault.get(found.integration, &found.name)? {
        Some(existing) if existing != secret => {
            let hash = format!("{:x}", Sha256::digest(secret.expose().as_bytes()));
            (format!("{}.prev-{}", found.name, &hash[..12]), false)
        }
        Some(_) => return Ok((found.name.clone(), true)),
        None => (found.name.clone(), true),
    };
    vault.put(found.integration, &name, &secret)?;
    if vault.get(found.integration, &name)?.as_ref() != Some(&secret) {
        return Err("legacy_credentials_unverified: el llavero no devolvió la credencial guardada".into());
    }
    Ok((name, current))
}

fn keep_all(vault: &dyn Vault, found: &[Found], place: &str, status: &mut Status) -> CmdResult<()> {
    for item in found {
        let (stored_as, current) = keep(vault, item)?;
        match status.affected.iter_mut().find(|a| a.integration == item.integration && a.stored_as == stored_as) {
            Some(known) if known.found_in.iter().any(|p| p == place) => {}
            Some(known) => known.found_in.push(place.into()),
            None => status.affected.push(Affected {
                integration: item.integration.into(), connection: item.connection.clone(), stored_as, current, found_in: vec![place.into()],
            }),
        }
    }
    Ok(())
}

pub fn status(conn: &Connection) -> CmdResult<Status> {
    Ok(db::get_setting(conn, STATUS_KEY).map_err(err)?.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default())
}

fn store_status(conn: &Connection, status: &Status) -> CmdResult<()> {
    db::set_setting(conn, STATUS_KEY, &serde_json::to_string(status).map_err(err)?).map_err(err)
}

fn protect_live(conn: &Connection, vault: &dyn Vault, status: &mut Status) -> CmdResult<usize> {
    let found = find(conn)?;
    if !found.is_empty() {
        keep_all(vault, &found, "base", status)?;
        let tx = conn.unchecked_transaction().map_err(err)?;
        // Retira la marca y los tokens a la vez: un corte aquí obliga a compactar después.
        tx.execute(&format!("DELETE FROM settings WHERE key = '{CLEAN_KEY}' OR ({KEYS})"), []).map_err(err)?;
        store_status(&tx, status)?;
        tx.commit().map_err(err)?;
    }
    if db::get_setting(conn, CLEAN_KEY).map_err(err)?.is_none() {
        conn.execute_batch("VACUUM").map_err(err)?;
        let busy: i64 = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0)).map_err(err)?;
        if busy != 0 { return Err("legacy_credentials_wal_busy".into()); }
        db::set_setting(conn, CLEAN_KEY, "1").map_err(err)?;
    }
    Ok(found.len())
}

/// Huella del esquema y de todas las filas, salvo las credenciales.
fn fingerprint(conn: &Connection) -> CmdResult<String> {
    let mut hash = Sha256::new();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(err)?;
    hash.update(version.to_le_bytes());
    let mut stmt = conn.prepare("SELECT type, name, coalesce(sql,'') FROM sqlite_master ORDER BY type, name").map_err(err)?;
    let schema: Vec<(String, String, String)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(err)?.collect::<Result<_, _>>().map_err(err)?;
    for (kind, name, sql) in schema {
        hash.update(format!("{kind}\0{name}\0{sql}\0"));
        // Los datos de una tabla virtual están en sus tablas internas, que sí se recorren.
        if kind != "table" || sql.to_ascii_uppercase().starts_with("CREATE VIRTUAL") { continue; }
        let filter = if name == "settings" { format!(" WHERE NOT ({KEYS})") } else { String::new() };
        let mut stmt = conn.prepare(&format!("SELECT * FROM \"{}\"{filter}", name.replace('"', "\"\""))).map_err(err)?;
        let columns = stmt.column_count();
        let mut rows = stmt.query([]).map_err(err)?;
        while let Some(row) = rows.next().map_err(err)? {
            for i in 0..columns {
                let (tag, bytes) = match row.get_ref(i).map_err(err)? {
                    ValueRef::Null => (0u8, Vec::new()),
                    ValueRef::Integer(v) => (1, v.to_le_bytes().to_vec()),
                    ValueRef::Real(v) => (2, v.to_le_bytes().to_vec()),
                    ValueRef::Text(v) => (3, v.to_vec()),
                    ValueRef::Blob(v) => (4, v.to_vec()),
                };
                hash.update([tag]);
                hash.update((bytes.len() as u64).to_le_bytes());
                hash.update(bytes);
            }
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

fn protect_copy(copy: &Path, place: &str, vault: &dyn Vault, status: &mut Status) -> CmdResult<()> {
    db::restrict_to_user(copy).map_err(err)?;
    // Un WAL o diario ajeno se aplicaría sobre el archivo sustituido y lo corrompería.
    if ["-wal", "-journal"].iter().any(|s| std::fs::metadata(with_suffix(copy, s)).is_ok_and(|m| m.len() > 0)) {
        return Err("legacy_credentials_copy_in_use".into());
    }
    let source = Connection::open_with_flags(copy, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    let found = find(&source)?;
    if found.is_empty() { return Ok(()); }
    db::check_integrity(&source).map_err(err)?;
    keep_all(vault, &found, place, status)?;

    let temp = with_suffix(copy, ".scrub");
    let result = (|| {
        db::create_private(&temp).map_err(err)?;
        source.execute("VACUUM main INTO ?1", [temp.to_string_lossy().as_ref()]).map_err(err)?;
        let clean = Connection::open(&temp).map_err(err)?;
        clean.execute_batch(&format!("PRAGMA journal_mode=MEMORY; PRAGMA secure_delete=ON; DELETE FROM settings WHERE {KEYS}; VACUUM;")).map_err(err)?;
        db::check_integrity(&clean).map_err(err)?;
        if !find(&clean)?.is_empty() || fingerprint(&clean)? != fingerprint(&source)? {
            return Err("legacy_credentials_copy_mismatch".to_string());
        }
        clean.close().map_err(|(_, e)| err(e))?;
        std::fs::OpenOptions::new().write(true).open(&temp).and_then(|f| f.sync_all()).map_err(err)?;
        source.close().map_err(|(_, e)| err(e))?;
        std::fs::rename(&temp, copy).map_err(err)?;
        #[cfg(unix)]
        if let Some(dir) = copy.parent() { std::fs::File::open(dir).and_then(|d| d.sync_all()).map_err(err)?; }
        Ok(())
    })();
    if result.is_err() { let _ = std::fs::remove_file(&temp); }
    result
}

/// Base viva y copias, al arrancar y con el cerrojo del perfil. No impide abrir la app.
pub fn protect(conn: &Connection, db_path: &Path) -> CmdResult<Status> { protect_with(conn, db_path, &OsVault) }

fn protect_with(conn: &Connection, db_path: &Path, vault: &dyn Vault) -> CmdResult<Status> {
    let mut status = status(conn)?;
    status.pending.clear();
    let failed = |status: &mut Status, place: &str, error: String| {
        crate::diag::warn("credentials.legacy", "credencial heredada sin proteger; se reintentará", serde_json::json!({ "file": place, "error": error }));
        status.pending.push(place.into());
    };
    if let Err(error) = protect_live(conn, vault, &mut status) { failed(&mut status, "base", error); }
    let prefix = format!("{}.pre-", db_path.file_name().unwrap_or_default().to_string_lossy());
    let mut copies: Vec<_> = std::fs::read_dir(db_path.parent().unwrap_or(Path::new("."))).map_err(err)?.flatten().map(|e| e.path()).collect();
    copies.sort();
    // Resto de una limpieza interrumpida: el original sigue intacto.
    let is_rest = |p: &PathBuf| p.file_name().is_some_and(|n| { let n = n.to_string_lossy(); n.starts_with(&prefix) && n.ends_with(".sqlite3.scrub") });
    for rest in copies.iter().filter(|p| is_rest(p)) { let _ = std::fs::remove_file(rest); }
    for path in copies {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        if !name.starts_with(&prefix) || !name.ends_with(".sqlite3") { continue; }
        if let Err(error) = protect_copy(&path, &name, vault, &mut status) { failed(&mut status, &name, error); }
    }
    store_status(conn, &status)?;
    Ok(status)
}

#[tauri::command]
pub fn legacy_credentials_status(state: tauri::State<crate::AppState>) -> CmdResult<Status> {
    status(&*state.db.lock().map_err(err)?)
}

#[cfg(test)]
#[path = "../../tests/delivery_ci_integrations/legacy_credentials.rs"]
mod v41_tests;

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::{cell::{Cell, RefCell}, collections::BTreeMap};

    #[derive(Default)]
    struct Fake { items: RefCell<BTreeMap<String, Secret>>, locked: Cell<bool>, forgets: Cell<bool> }
    impl Vault for Fake {
        fn get(&self, i: &str, n: &str) -> CmdResult<Option<Secret>> {
            if self.locked.get() { return Err("locked".into()); }
            Ok(self.items.borrow().get(&format!("{i}/{n}")).cloned())
        }
        fn put(&self, i: &str, n: &str, s: &Secret) -> CmdResult<()> {
            if !self.forgets.get() { self.items.borrow_mut().insert(format!("{i}/{n}"), s.clone()); }
            Ok(())
        }
    }
    impl Fake {
        fn value(&self, name: &str) -> Option<String> { self.items.borrow().get(name).map(|s| s.expose().to_owned()) }
    }

    fn contains(path: &Path, needle: &str) -> bool {
        std::fs::read(path).is_ok_and(|b| b.windows(needle.len()).any(|w| w == needle.as_bytes()))
    }

    /// B-02b: las claves de la época Dokploy se protegen en su propio espacio, sin pasar a Coolify.
    #[test]
    fn dokploy_era_tokens_are_found_and_kept_under_dokploy_namespace() {
        let dir = std::env::temp_dir().join(format!("filigranas-legacy-dk-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("filigranas.db");
        let conn = db::open(&path).unwrap();
        for (k, v) in [("dokploy.api_token", "dk-sintetico-1"), ("dokploy.token.eu", "dk-sintetico-eu"), ("coolify.api_token", "co-sintetico-1")] {
            db::set_setting(&conn, k, v).unwrap();
        }
        let found: Vec<_> = find(&conn).unwrap().into_iter().map(|f| (f.key, f.integration, f.name)).collect();
        assert_eq!(found, vec![
            ("coolify.api_token".into(), "coolify", "inst-default".into()),
            ("dokploy.api_token".into(), "dokploy", "inst-default".into()),
            ("dokploy.token.eu".into(), "dokploy", "inst-eu".into()),
        ]);
        let vault = Fake::default();
        let status = protect_with(&conn, &path, &vault).unwrap();
        assert_eq!(vault.value("dokploy/inst-default").as_deref(), Some("dk-sintetico-1"));
        assert_eq!(vault.value("dokploy/inst-eu").as_deref(), Some("dk-sintetico-eu"));
        assert_eq!(vault.value("coolify/inst-default").as_deref(), Some("co-sintetico-1"));
        assert!(status.affected.iter().any(|a| a.integration == "dokploy"));
        assert_eq!(db::get_setting(&conn, "dokploy.api_token").unwrap(), None);
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copies_and_live_database_lose_tokens_without_losing_data_or_the_current_token() {
        let dir = std::env::temp_dir().join(format!("filigranas-legacy-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("filigranas.db");
        let conn = db::open(&path).unwrap();
        let long = format!("cf-{}", "x7".repeat(600));
        for (k, v) in [("coolify.api_token", "dk-old-token-111"), ("coolify.token.eu", "dk-eu-token-222"), ("cloudflare.api_token", &long), ("ui.theme", "negro")] {
            db::set_setting(&conn, k, v).unwrap();
        }
        for label in ["pre-v2", "pre-v8"] { db::backup_database_snapshot(&conn, &path, label).unwrap(); }
        db::set_setting(&conn, "coolify.api_token", "dk-live-token-333").unwrap();
        let copies = || -> Vec<PathBuf> {
            let mut v: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.to_string_lossy().contains(".pre-")).collect();
            v.sort(); v
        };
        let before: Vec<_> = copies().iter().map(|p| std::fs::read(p).unwrap()).collect();
        let prints: Vec<_> = copies().iter().map(|p| fingerprint(&Connection::open(p).unwrap()).unwrap()).collect();

        // Llavero bloqueado o que no conserva lo guardado: todo intacto y pendiente.
        let vault = Fake::default();
        for flag in [&vault.locked, &vault.forgets] {
            flag.set(true);
            assert_eq!(protect_with(&conn, &path, &vault).unwrap().pending.len(), 3);
            assert_eq!(copies().iter().map(|p| std::fs::read(p).unwrap()).collect::<Vec<_>>(), before);
            assert_eq!(db::get_setting(&conn, "coolify.api_token").unwrap().as_deref(), Some("dk-live-token-333"));
            flag.set(false);
        }
        // Una copia con WAL pendiente no se toca.
        let wal = with_suffix(&copies()[0], "-wal");
        std::fs::write(&wal, "pendiente").unwrap();
        assert_eq!(protect_with(&conn, &path, &vault).unwrap().pending.len(), 1);
        std::fs::remove_file(&wal).unwrap();
        std::fs::write(with_suffix(&copies()[0], ".scrub"), "resto").unwrap();

        let status = protect_with(&conn, &path, &vault).unwrap();
        assert!(status.pending.is_empty(), "{:?}", status.pending);
        assert_eq!(vault.value("coolify/inst-default").as_deref(), Some("dk-live-token-333"));
        let old = status.affected.iter().find(|a| !a.current).unwrap();
        assert_eq!(vault.value(&format!("coolify/{}", old.stored_as)).as_deref(), Some("dk-old-token-111"));
        assert_eq!(old.found_in.len(), 2);
        assert_eq!(status.affected.len(), 4);

        assert_eq!(copies().len(), 2, "sin temporales");
        for (copy, print) in copies().iter().zip(prints) {
            let c = Connection::open(copy).unwrap();
            assert_eq!(fingerprint(&c).unwrap(), print);
            assert_eq!(db::get_setting(&c, "ui.theme").unwrap().as_deref(), Some("negro"));
        }
        let files: Vec<_> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).collect();
        for file in &files {
            for token in ["old-token-111", "eu-token-222", "live-token-333", "x7x7x7x7x7x7"] {
                assert!(!contains(file, token), "{token} en {}", file.display());
            }
            #[cfg(unix)]
            if file.to_string_lossy().contains(".pre-") {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(std::fs::metadata(file).unwrap().permissions().mode() & 0o777, 0o600);
            }
        }
        let json = serde_json::to_string(&status).unwrap();
        assert!(!json.contains("-token-") && !json.contains("x7x7"));
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
