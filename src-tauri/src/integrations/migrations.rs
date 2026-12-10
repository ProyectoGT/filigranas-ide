//! Pasos del esquema v8 (H4), dentro de la transacción y la copia previa de `db::open`.
//!
//! Cada `migrate_h4` es aditiva e idempotente: solo `CREATE ... IF NOT EXISTS` y
//! `db::add_columns`. No abre transacciones ni cambia `user_version`.
use rusqlite::{Connection, OptionalExtension};

/// Clave en `settings` que registra la revisión exacta del esquema H4 v8 aplicada.
/// Permite detectar y completar automáticamente perfiles v8 intermedios creados antes de
/// integrar todas las capacidades de H4, con copia previa e integridad atómica.
pub const H4_SCHEMA_REV_KEY: &str = "db.h4_schema_rev";
/// `cloudflare-writer-v2` (B-02): reconstruye el CHECK de `cloudflare_zones.dns_writer` en perfiles v8 ya marcados.
pub const H4_SCHEMA_REV: &str = "v8-h4:automation,sandbox-v2,remote,browser_qa,coolify,cloudflare-writer-v2,studio";

pub fn needs_h4_completion(conn: &Connection) -> rusqlite::Result<bool> {
    let has_settings: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings')",
        [],
        |r| r.get(0),
    )?;
    if !has_settings {
        return Ok(false);
    }
    let current: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = ?1", [H4_SCHEMA_REV_KEY], |r| r.get(0))
        .optional()?;
    Ok(current.as_deref() != Some(H4_SCHEMA_REV))
}

pub fn mark_h4_complete(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO settings(key, value) VALUES(?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![H4_SCHEMA_REV_KEY, H4_SCHEMA_REV],
    )?;
    Ok(())
}

/// Añade una sola línea debajo del comentario de tu integración y actualiza `H4_SCHEMA_REV`.
pub fn run(conn: &Connection) -> rusqlite::Result<()> {
    // H4.0 automation
    crate::automation::migrate_h4(conn)?;
    // H4.1 sandbox
    crate::sandbox::migrate_h4(conn)?;
    // H4.2 remote
    crate::remote_pairing::migrate_h4(conn)?;
    // H4.3 browser_qa
    crate::qa_policy::migrate_h4(conn)?;
    // H4.4 github

    // H4.5 coolify: `migrate` crea también las tablas base, ausentes en perfiles v8
    // que usaban Dokploy (sustituido por Coolify), y después aplica `migrate_h4`.
    crate::coolify::migrate(conn)?;

    // H4.6 cloudflare
    crate::cloudflare::migrate_h4(conn)?;

    // H4.8 studio
    crate::studio::migrate_h4(conn)?;

    // fin
    Ok(())
}
