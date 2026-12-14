//! Subsistema unificado Studio (HALL-143, HALL-158, ADR-T06, ST-01..03, T24..T26).
//!
//! Consolida:
//! - `design`: pantallas, capturas, referencias visuales, generación de lienzo y envío al agente.
//! - `components`: extracción de árbol de componentes del viewport renderizado.
//! - `artifacts`: publicación versionada, verificación de integridad (T25) y ciclo de revisión (ST-03).
//! - `store`: almacenamiento en disco direccionado por SHA-256 (`<profile>/artifacts/<sha256>`) y
//!   extracción reanudable de BLOBs legados fuera de la transacción de esquema v8.
//! - `preview`: política de preview aislada (T26) sin red, archivos, IPC ni instalación implícita.

pub mod artifacts;
pub mod components;
pub mod design;
pub mod preview;
pub mod store;

use rusqlite::Connection;

use crate::CmdResult;

/// Resuelve el proyecto recibido por IPC a su ruta canónica de proyecto. Los comandos pasan
/// `workspace::project_path`; las pruebas, un resolvedor sintético.
pub type Resolve<'a> = &'a dyn Fn(&Connection, &str) -> CmdResult<String>;

#[allow(unused_imports)]
pub use store::{count_oversized_blobs, extract_legacy_blobs, ExtractionReport, MAX_INLINE_BLOB_BYTES};

/// Migración aditiva e idempotente de Studio para el esquema v8 (`integrations/migrations.rs`).
///
/// Solo ejecuta DDL (`db::add_columns` y `CREATE INDEX IF NOT EXISTS`); nunca realiza I/O de disco
/// dentro de la transacción de esquema. La extracción de BLOBs existentes a disco se ejecuta
/// después de `db::open` mediante `studio::extract_legacy_blobs`.
pub fn migrate_h4(conn: &Connection) -> rusqlite::Result<()> {
    // Asegura de forma aditiva e idempotente que las tablas base existen también al migrar
    // perfiles históricos (p. ej. fixtures v1 previos a `design_shots`).
    design::migrate(conn)?;
    artifacts::migrate(conn)?;
    crate::db::add_columns(
        conn,
        "design_shots",
        &[
            ("sha256", "TEXT"),
            ("blob_path", "TEXT"),
            ("size_bytes", "INTEGER"),
        ],
    )?;
    crate::db::add_columns(
        conn,
        "design_references",
        &[
            ("sha256", "TEXT"),
            ("blob_path", "TEXT"),
            ("size_bytes", "INTEGER"),
        ],
    )?;
    crate::db::add_columns(
        conn,
        "studio_artifacts",
        &[
            ("origin_kind", "TEXT"),
            ("origin_ref", "TEXT"),
            ("parent_artifact_id", "INTEGER"),
            ("status", "TEXT NOT NULL DEFAULT 'ready'"),
            ("review_state", "TEXT NOT NULL DEFAULT 'draft'"),
            ("approved_at", "INTEGER"),
        ],
    )?;
    crate::db::add_columns(
        conn,
        "studio_artifact_comments",
        &[
            ("author", "TEXT NOT NULL DEFAULT 'user'"),
            ("origin_session_id", "INTEGER"),
            ("capture_sha256", "TEXT"),
        ],
    )?;
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_design_shots_sha256
           ON design_shots(sha256);
         CREATE INDEX IF NOT EXISTS idx_design_references_sha256
           ON design_references(sha256);
         CREATE INDEX IF NOT EXISTS idx_studio_artifacts_origin
           ON studio_artifacts(project, work_id, session_id);",
    )
}

#[cfg(test)]
#[path = "../../tests/studio_rf13/mod.rs"]
mod studio_rf13;

#[cfg(test)]
#[path = "../../tests/studio_delegate_qa_h1/studio.rs"]
mod studio_delegate_qa_h1;
