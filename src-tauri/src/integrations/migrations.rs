//! Pasos del esquema v8 (H4), dentro de la transacción y la copia previa de `db::open`.
//!
//! Cada `migrate_h4` es aditiva e idempotente: solo `CREATE ... IF NOT EXISTS` y
//! `db::add_columns`. No abre transacciones ni cambia `user_version`.
use rusqlite::Connection;

/// Añade una sola línea debajo del comentario de tu integración.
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

    // H4.5 dokploy
    crate::dokploy::migrate_h4(conn)?;

    // H4.6 cloudflare
    crate::cloudflare::migrate_h4(conn)?;

    // H4.8 studio
    crate::studio::migrate_h4(conn)?;

    // fin
    Ok(())
}
