//! Contrato explícito de publicación de artefactos versionados, preview aislada (T25/T26)
//! y ciclo de revisión con origen (ST-01..03) en el subsistema unificado Studio.

use std::path::Path;
use std::sync::Mutex;

use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::studio::preview::{self, PreparedPreview, STATIC_IFRAME_SANDBOX, STATIC_PREVIEW_CSP};
use crate::studio::{store, Resolve};
use crate::{err, paths, workspace, AppState, CmdResult};

const MAX_ARTIFACT_BYTES: usize = 10 * 1024 * 1024;
const ALLOWED_MIMES: [&str; 10] = [
    "text/html",
    "image/svg+xml",
    "text/markdown",
    "text/plain",
    "text/x-diff",
    "application/json",
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/webp",
];
const ALLOWED_REVIEW_STATES: [&str; 4] = ["draft", "approved", "changes_requested", "discarded"];
const MAX_COMMENT_BYTES: usize = 4000;
const MAX_REGION_JSON_BYTES: usize = 4096;

/// Política CSP estricta para preview aislado sin puente Tauri ni red externa por defecto (ST-02).
pub const ISOLATED_PREVIEW_CSP: &str = STATIC_PREVIEW_CSP;
pub const ISOLATED_IFRAME_SANDBOX: &str = STATIC_IFRAME_SANDBOX;

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS studio_artifacts (
           id          INTEGER PRIMARY KEY,
           project     TEXT NOT NULL,
           logical_key TEXT NOT NULL,
           version     INTEGER NOT NULL CHECK(version > 0),
           title       TEXT NOT NULL,
           mime        TEXT NOT NULL,
           sha256      TEXT NOT NULL,
           bytes       INTEGER NOT NULL,
           blob_path   TEXT NOT NULL,
           work_id     INTEGER REFERENCES work_sessions(id) ON DELETE SET NULL,
           session_id  INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
           run_id      INTEGER REFERENCES task_runs(id) ON DELETE SET NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
           UNIQUE(project, logical_key, version)
         );
         CREATE INDEX IF NOT EXISTS studio_artifacts_project
           ON studio_artifacts(project, logical_key, version DESC);
         CREATE TABLE IF NOT EXISTS studio_artifact_comments (
           id          INTEGER PRIMARY KEY,
           artifact_id INTEGER NOT NULL REFERENCES studio_artifacts(id) ON DELETE CASCADE,
           region_json TEXT,
           body        TEXT NOT NULL,
           created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );",
    )
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StudioArtifact {
    pub id: i64,
    pub project: String,
    pub logical_key: String,
    pub version: i64,
    pub title: String,
    pub mime: String,
    pub sha256: String,
    pub bytes: i64,
    pub work_id: Option<i64>,
    pub session_id: Option<i64>,
    pub run_id: Option<i64>,
    pub origin_kind: Option<String>,
    pub origin_ref: Option<String>,
    pub parent_artifact_id: Option<i64>,
    pub status: String,
    pub review_state: String,
    pub approved_at: Option<i64>,
    pub preview_csp: &'static str,
    pub iframe_sandbox: &'static str,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactComment {
    pub id: i64,
    pub artifact_id: i64,
    pub region_json: Option<String>,
    pub body: String,
    pub author: String,
    pub origin_session_id: Option<i64>,
    pub capture_sha256: Option<String>,
    pub created_at: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StudioArtifactPreview {
    pub artifact: StudioArtifact,
    pub preview: PreparedPreview,
    pub verified_sha256: bool,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PublishArtifactInput {
    pub project: String,
    pub logical_key: String,
    pub title: String,
    pub mime: String,
    #[serde(default)]
    pub content_utf8: String,
    #[serde(default)]
    pub content_base64: Option<String>,
    pub work_id: Option<i64>,
    pub session_id: Option<i64>,
    pub run_id: Option<i64>,
    #[serde(default)]
    pub origin_kind: Option<String>,
    #[serde(default)]
    pub origin_ref: Option<String>,
    #[serde(default)]
    pub parent_artifact_id: Option<i64>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactFeedbackInput {
    pub project: String,
    pub artifact_id: i64,
    pub region_json: Option<String>,
    pub comment: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub origin_session_id: Option<i64>,
    #[serde(default)]
    pub capture_png_base64: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactReviewDispatch {
    pub comment: ArtifactComment,
    pub artifact_id: i64,
    pub logical_key: String,
    pub version: i64,
    pub sha256: String,
    pub stable_ref: String,
    pub work_id: Option<i64>,
    pub session_id: Option<i64>,
    pub run_id: Option<i64>,
    pub origin_kind: Option<String>,
    pub origin_ref: Option<String>,
}

fn artifact_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<StudioArtifact> {
    Ok(StudioArtifact {
        id: r.get(0)?,
        project: r.get(1)?,
        logical_key: r.get(2)?,
        version: r.get(3)?,
        title: r.get(4)?,
        mime: r.get(5)?,
        sha256: r.get(6)?,
        bytes: r.get(7)?,
        work_id: r.get(8)?,
        session_id: r.get(9)?,
        run_id: r.get(10)?,
        origin_kind: r.get(11)?,
        origin_ref: r.get(12)?,
        parent_artifact_id: r.get(13)?,
        status: r.get::<_, Option<String>>(14)?.unwrap_or_else(|| "ready".into()),
        review_state: r.get::<_, Option<String>>(15)?.unwrap_or_else(|| "draft".into()),
        approved_at: r.get(16)?,
        preview_csp: ISOLATED_PREVIEW_CSP,
        iframe_sandbox: ISOLATED_IFRAME_SANDBOX,
        created_at: r.get(17)?,
    })
}

fn read_artifact_with_path(conn: &Connection, id: i64) -> CmdResult<(StudioArtifact, String)> {
    conn.query_row(
        "SELECT id, project, logical_key, version, title, mime, sha256, bytes,
                work_id, session_id, run_id, origin_kind, origin_ref, parent_artifact_id,
                status, review_state, approved_at, created_at, blob_path
         FROM studio_artifacts WHERE id = ?1",
        [id],
        |r| Ok((artifact_from_row(r)?, r.get::<_, String>(18)?)),
    )
    .optional()
    .map_err(err)?
    .ok_or_else(|| "artefacto no encontrado".into())
}

fn read_artifact(conn: &Connection, id: i64) -> CmdResult<StudioArtifact> {
    read_artifact_with_path(conn, id).map(|(a, _)| a)
}

fn require_workspace_artifact(
    conn: &Connection,
    resolved_project: &str,
    artifact_id: i64,
) -> CmdResult<(StudioArtifact, String)> {
    let (artifact, blob_path) = read_artifact_with_path(conn, artifact_id)?;
    if artifact.project != resolved_project {
        return Err("el artefacto pertenece a otro workspace".into());
    }
    Ok((artifact, blob_path))
}

fn validate_payload(mime: &str, bytes: &[u8]) -> CmdResult<()> {
    if bytes.is_empty() || bytes.len() > MAX_ARTIFACT_BYTES {
        return Err("el artefacto está vacío o supera los 10 MiB".into());
    }
    match mime {
        "image/png" | "image/jpeg" | "image/webp" => {
            let (detected, _) = crate::attachments::image_format(bytes)
                .ok_or("artefacto de imagen inválido")?;
            if detected != mime {
                return Err(format!("el contenido ({detected}) no coincide con el MIME ({mime})"));
            }
        }
        "application/pdf" => {
            if !bytes.starts_with(b"%PDF-") {
                return Err("artefacto PDF inválido".into());
            }
        }
        "image/svg+xml" => {
            let text = std::str::from_utf8(bytes).map_err(|_| "SVG UTF-8 inválido")?;
            if !text.to_ascii_lowercase().contains("<svg") {
                return Err("artefacto SVG inválido: falta <svg>".into());
            }
        }
        "text/html" | "text/markdown" | "text/plain" | "text/x-diff" | "application/json" => {
            let _ = std::str::from_utf8(bytes).map_err(|_| "artefacto de texto UTF-8 inválido")?;
        }
        _ => {}
    }
    Ok(())
}

/// Entrada de publicación ya validada y decodificada, sin tocar SQLite ni el disco.
struct PreparedPublish {
    key: String,
    title: String,
    mime: String,
    bytes: Vec<u8>,
    origin_kind: Option<String>,
    origin_ref: Option<String>,
    work_id: Option<i64>,
    session_id: Option<i64>,
    run_id: Option<i64>,
    parent_artifact_id: Option<i64>,
}

fn prepare_publish(input: PublishArtifactInput) -> CmdResult<PreparedPublish> {
    let key = input.logical_key.trim();
    let title = input.title.trim();
    let mime = input.mime.trim();
    if key.is_empty() || key.len() > 128 || key.chars().any(char::is_control) {
        return Err("clave lógica de artefacto no válida".into());
    }
    if title.is_empty() || title.len() > 240 {
        return Err("título de artefacto obligatorio (máx. 240 caracteres)".into());
    }
    if !ALLOWED_MIMES.contains(&mime) {
        return Err("tipo MIME no admitido en Studio".into());
    }

    let bytes: Vec<u8> = if let Some(b64) = input.content_base64.as_deref() {
        if b64.len() > MAX_ARTIFACT_BYTES.div_ceil(3) * 4 {
            return Err("el artefacto supera los 10 MiB".into());
        }
        STANDARD
            .decode(b64)
            .map_err(|_| "contenido base64 de artefacto inválido")?
    } else {
        input.content_utf8.as_bytes().to_vec()
    };
    validate_payload(mime, &bytes)?;

    let bounded = |value: Option<String>, max: usize| {
        value
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= max)
            .map(str::to_owned)
    };
    Ok(PreparedPublish {
        key: key.to_owned(),
        title: title.to_owned(),
        mime: mime.to_owned(),
        bytes,
        origin_kind: bounded(input.origin_kind, 64),
        origin_ref: bounded(input.origin_ref, 256),
        work_id: input.work_id,
        session_id: input.session_id,
        run_id: input.run_id,
        parent_artifact_id: input.parent_artifact_id,
    })
}

/// Confirma la versión en una transacción corta. Vuelve a validar el padre bajo el lock.
fn commit_publish(
    conn: &mut Connection,
    resolved_project: &str,
    prepared: &PreparedPublish,
    hash: &str,
    blob_path: &str,
) -> CmdResult<StudioArtifact> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;

    let prev: Option<(i64, i64)> = tx
        .query_row(
            "SELECT id, version FROM studio_artifacts
             WHERE project = ?1 AND logical_key = ?2
             ORDER BY version DESC LIMIT 1",
            params![resolved_project, prepared.key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;

    let (next_version, inferred_parent) = match prev {
        Some((prev_id, prev_ver)) => (prev_ver + 1, Some(prev_id)),
        None => (1, None),
    };
    let parent_id = match prepared.parent_artifact_id {
        Some(pid) => {
            let (parent, _) = require_workspace_artifact(&tx, resolved_project, pid)?;
            Some(parent.id)
        }
        None => inferred_parent,
    };

    tx.execute(
        "INSERT INTO studio_artifacts(
            project, logical_key, version, title, mime, sha256, bytes, blob_path,
            work_id, session_id, run_id, origin_kind, origin_ref, parent_artifact_id,
            status, review_state
         )
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'ready', 'draft')",
        params![
            resolved_project,
            prepared.key,
            next_version,
            prepared.title,
            prepared.mime,
            hash,
            prepared.bytes.len() as i64,
            blob_path,
            prepared.work_id,
            prepared.session_id,
            prepared.run_id,
            prepared.origin_kind,
            prepared.origin_ref,
            parent_id
        ],
    )
    .map_err(err)?;
    let id = tx.last_insert_rowid();
    let artifact = read_artifact(&tx, id)?;
    tx.commit().map_err(err)?;
    Ok(artifact)
}

/// Publicación sobre una conexión ya tomada (pruebas y llamadas internas). Si la confirmación
/// falla después de escribir el blob, lo retira cuando ninguna fila lo usa.
#[cfg_attr(not(test), allow(dead_code))] // Variante sobre una conexión ya tomada; los comandos usan `*_shared` (H1).
pub fn publish(
    conn: &mut Connection,
    data_root: &Path,
    resolved_project: &str,
    input: PublishArtifactInput,
) -> CmdResult<StudioArtifact> {
    let prepared = prepare_publish(input)?;
    if let Some(pid) = prepared.parent_artifact_id {
        require_workspace_artifact(conn, resolved_project, pid)?;
    }
    let (hash, blob_path) = store::write_verified(data_root, &prepared.bytes)?;
    let blob_str = paths::to_string(&blob_path);
    commit_publish(conn, resolved_project, &prepared, &hash, &blob_str).inspect_err(|_| {
        let _ = store::remove_if_unreferenced(conn, data_root, &hash);
    })
}

pub fn list(conn: &Connection, project: &str, logical_key: Option<&str>) -> CmdResult<Vec<StudioArtifact>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project, logical_key, version, title, mime, sha256, bytes,
                    work_id, session_id, run_id, origin_kind, origin_ref, parent_artifact_id,
                    status, review_state, approved_at, created_at
             FROM studio_artifacts
             WHERE project = ?1 AND (?2 IS NULL OR logical_key = ?2)
             ORDER BY logical_key ASC, version DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![project, logical_key], artifact_from_row)
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

/// Abre la preview aislada de un artefacto verificando workspace, existencia en disco, SHA-256
/// y política de aislamiento (T25 + T26).
#[cfg_attr(not(test), allow(dead_code))] // Variante sobre una conexión ya tomada; los comandos usan `*_shared` (H1).
pub fn preview_artifact(
    conn: &Connection,
    data_root: &Path,
    resolved_project: &str,
    artifact_id: i64,
    interactive: bool,
) -> CmdResult<StudioArtifactPreview> {
    let (artifact, blob_path) = require_workspace_artifact(conn, resolved_project, artifact_id)?;
    let bytes = store::read_verified(Path::new(&blob_path), &artifact.sha256, Some(data_root))?;
    let prepared = preview::prepare_preview(&artifact.mime, &bytes, interactive)?;
    Ok(StudioArtifactPreview {
        artifact,
        preview: prepared,
        verified_sha256: true,
    })
}

/// Cambia el estado de revisión de una versión concreta de un artefacto (ST-03).
pub fn review_artifact(
    conn: &Connection,
    resolved_project: &str,
    artifact_id: i64,
    review_state: &str,
    note: Option<&str>,
) -> CmdResult<StudioArtifact> {
    let state = review_state.trim();
    if !ALLOWED_REVIEW_STATES.contains(&state) {
        return Err("estado de revisión no válido (draft, approved, changes_requested, discarded)".into());
    }
    let _ = require_workspace_artifact(conn, resolved_project, artifact_id)?;
    // El cambio de estado y la nota se confirman juntos: una nota rechazada no deja el estado cambiado.
    let tx = conn.unchecked_transaction().map_err(err)?;
    if state == "approved" {
        tx.execute(
            "UPDATE studio_artifacts SET review_state = ?1, approved_at = unixepoch() WHERE id = ?2",
            params![state, artifact_id],
        )
        .map_err(err)?;
    } else {
        tx.execute(
            "UPDATE studio_artifacts SET review_state = ?1, approved_at = NULL WHERE id = ?2",
            params![state, artifact_id],
        )
        .map_err(err)?;
    }
    if let Some(body) = note.map(str::trim).filter(|s| !s.is_empty()) {
        let _ = add_comment(&tx, Some(resolved_project), artifact_id, None, body)?;
    }
    let artifact = read_artifact(&tx, artifact_id)?;
    tx.commit().map_err(err)?;
    Ok(artifact)
}

/// Añade un comentario. Con `resolved_project`, el artefacto debe pertenecer a ese proyecto (CA-04).
pub fn add_comment(
    conn: &Connection,
    resolved_project: Option<&str>,
    artifact_id: i64,
    region_json: Option<&str>,
    body: &str,
) -> CmdResult<ArtifactComment> {
    add_comment_full(conn, resolved_project, artifact_id, region_json, body, "user", None, None)
}

#[allow(clippy::too_many_arguments)]
fn add_comment_full(
    conn: &Connection,
    resolved_project: Option<&str>,
    artifact_id: i64,
    region_json: Option<&str>,
    body: &str,
    author: &str,
    origin_session_id: Option<i64>,
    capture_sha256: Option<&str>,
) -> CmdResult<ArtifactComment> {
    check_comment_body(body)?;
    let body = body.trim();
    validate_region(region_json)?;
    if let Some(project) = resolved_project {
        let _ = require_workspace_artifact(conn, project, artifact_id)?;
    } else {
        let _ = read_artifact(conn, artifact_id)?;
    }
    let author = author.trim();
    let author = if author.is_empty() || author.len() > 64 { "user" } else { author };
    conn.execute(
        "INSERT INTO studio_artifact_comments(artifact_id, region_json, body, author, origin_session_id, capture_sha256)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
        params![artifact_id, region_json, body, author, origin_session_id, capture_sha256],
    )
    .map_err(err)?;
    let id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, artifact_id, region_json, body, author, origin_session_id, capture_sha256, created_at
         FROM studio_artifact_comments WHERE id = ?1",
        [id],
        |r| {
            Ok(ArtifactComment {
                id: r.get(0)?,
                artifact_id: r.get(1)?,
                region_json: r.get(2)?,
                body: r.get(3)?,
                author: r.get::<_, Option<String>>(4)?.unwrap_or_else(|| "user".into()),
                origin_session_id: r.get(5)?,
                capture_sha256: r.get(6)?,
                created_at: r.get(7)?,
            })
        },
    )
    .map_err(err)
}

/// La región de un comentario, si existe, es un objeto JSON acotado (CA-08).
fn validate_region(region_json: Option<&str>) -> CmdResult<()> {
    let Some(region) = region_json else { return Ok(()) };
    if region.len() > MAX_REGION_JSON_BYTES {
        return Err("la región del comentario supera 4 KiB".into());
    }
    match serde_json::from_str::<serde_json::Value>(region) {
        Ok(serde_json::Value::Object(_)) => Ok(()),
        _ => Err("la región del comentario debe ser un objeto JSON".into()),
    }
}

/// Lista comentarios. Con `resolved_project`, el artefacto debe pertenecer a ese proyecto (CA-04).
pub fn list_comments(
    conn: &Connection,
    resolved_project: Option<&str>,
    artifact_id: i64,
) -> CmdResult<Vec<ArtifactComment>> {
    if let Some(project) = resolved_project {
        let _ = require_workspace_artifact(conn, project, artifact_id)?;
    }
    let mut stmt = conn
        .prepare(
            "SELECT id, artifact_id, region_json, body, author, origin_session_id, capture_sha256, created_at
             FROM studio_artifact_comments WHERE artifact_id = ?1 ORDER BY id ASC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([artifact_id], |r| {
            Ok(ArtifactComment {
                id: r.get(0)?,
                artifact_id: r.get(1)?,
                region_json: r.get(2)?,
                body: r.get(3)?,
                author: r.get::<_, Option<String>>(4)?.unwrap_or_else(|| "user".into()),
                origin_session_id: r.get(5)?,
                capture_sha256: r.get(6)?,
                created_at: r.get(7)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

fn check_comment_body(body: &str) -> CmdResult<()> {
    let body = body.trim();
    if body.is_empty() || body.len() > MAX_COMMENT_BYTES {
        return Err("el comentario es obligatorio (máx. 4000 caracteres)".into());
    }
    Ok(())
}

/// Valida la región, el comentario y la captura del feedback antes de tocar SQLite o el disco.
fn prepare_feedback(input: &ArtifactFeedbackInput) -> CmdResult<Option<Vec<u8>>> {
    validate_region(input.region_json.as_deref())?;
    check_comment_body(&input.comment)?;
    let Some(b64) = input.capture_png_base64.as_deref().filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if b64.len() > MAX_ARTIFACT_BYTES.div_ceil(3) * 4 {
        return Err("la captura adjunta supera los 10 MiB".into());
    }
    let png = STANDARD
        .decode(b64)
        .map_err(|_| "captura PNG base64 inválida")?;
    let (detected, _) = crate::attachments::image_format(&png)
        .ok_or("la captura adjunta debe ser una imagen válida")?;
    if detected != "image/png" {
        return Err("la captura de revisión debe ser PNG".into());
    }
    Ok(Some(png))
}

fn feedback_comment(
    conn: &Connection,
    resolved_project: &str,
    artifact_id: i64,
    input: &ArtifactFeedbackInput,
    capture_sha: Option<&str>,
) -> CmdResult<ArtifactComment> {
    add_comment_full(
        conn,
        Some(resolved_project),
        artifact_id,
        input.region_json.as_deref(),
        &input.comment,
        input.author.as_deref().unwrap_or("user"),
        input.origin_session_id,
        capture_sha,
    )
}

fn review_dispatch(artifact: StudioArtifact, comment: ArtifactComment) -> ArtifactReviewDispatch {
    let short_sha = artifact.sha256.get(..12).unwrap_or(&artifact.sha256);
    let stable_ref = format!(
        "studio:{}@v{}#{}",
        artifact.logical_key, artifact.version, short_sha
    );
    ArtifactReviewDispatch {
        comment,
        artifact_id: artifact.id,
        logical_key: artifact.logical_key,
        version: artifact.version,
        sha256: artifact.sha256,
        stable_ref,
        work_id: artifact.work_id,
        session_id: artifact.session_id,
        run_id: artifact.run_id,
        origin_kind: artifact.origin_kind,
        origin_ref: artifact.origin_ref,
    }
}

/// Registra feedback de revisión (región + comentario + captura opcional en disco) y construye
/// la referencia estable para enviar al agente conservando versión y origen (ST-03).
#[cfg_attr(not(test), allow(dead_code))] // Variante sobre una conexión ya tomada; los comandos usan `*_shared` (H1).
pub fn send_feedback(
    conn: &Connection,
    data_root: &Path,
    resolved_project: &str,
    input: ArtifactFeedbackInput,
) -> CmdResult<ArtifactReviewDispatch> {
    let (artifact, blob_path) = require_workspace_artifact(conn, resolved_project, input.artifact_id)?;
    // Verificar integridad antes de emitir referencia de revisión (T25).
    let _ = store::read_verified(Path::new(&blob_path), &artifact.sha256, Some(data_root))?;
    // Toda la validación ocurre antes de escribir la captura: un rechazo no deja blobs.
    let capture = prepare_feedback(&input)?;
    let comment = match capture {
        Some(png) => {
            let (sha, _) = store::write_verified(data_root, &png)?;
            feedback_comment(conn, resolved_project, artifact.id, &input, Some(&sha)).inspect_err(|_| {
                let _ = store::remove_if_unreferenced(conn, data_root, &sha);
            })?
        }
        None => feedback_comment(conn, resolved_project, artifact.id, &input, None)?,
    };
    Ok(review_dispatch(artifact, comment))
}

/// `studio_artifact_publish` sin retener `state.db` durante la E/S (H1/B-05): valida y decodifica
/// sin lock, resuelve el proyecto y el padre con un lock corto, escribe el blob sin lock y confirma
/// con otro lock corto que vuelve a validar el padre. Si la confirmación falla, no queda blob huérfano.
pub fn publish_shared(
    db: &Mutex<Connection>,
    data_root: &Path,
    input: PublishArtifactInput,
    resolve: Resolve<'_>,
) -> CmdResult<StudioArtifact> {
    let raw_project = input.project.clone();
    let prepared = prepare_publish(input)?;
    let project = {
        let conn = db.lock().map_err(err)?;
        let project = resolve(&conn, &raw_project)?;
        if let Some(pid) = prepared.parent_artifact_id {
            require_workspace_artifact(&conn, &project, pid)?;
        }
        project
    };
    store::write_then_commit(db, data_root, &prepared.bytes, |conn, hash, path| {
        commit_publish(conn, &project, &prepared, hash, path)
    })
}

/// `studio_artifact_preview`: lee la fila con un lock corto; la lectura, el hash y la preparación
/// de la preview ocurren sin lock.
pub fn preview_shared(
    db: &Mutex<Connection>,
    data_root: &Path,
    project: &str,
    artifact_id: i64,
    interactive: bool,
    resolve: Resolve<'_>,
) -> CmdResult<StudioArtifactPreview> {
    let (artifact, blob_path) = {
        let conn = db.lock().map_err(err)?;
        let project = resolve(&conn, project)?;
        require_workspace_artifact(&conn, &project, artifact_id)?
    };
    let bytes = store::read_verified(Path::new(&blob_path), &artifact.sha256, Some(data_root))?;
    let prepared = preview::prepare_preview(&artifact.mime, &bytes, interactive)?;
    Ok(StudioArtifactPreview {
        artifact,
        preview: prepared,
        verified_sha256: true,
    })
}

/// `studio_artifact_send_feedback`: valida sin lock, lee la fila con un lock corto, verifica el blob y
/// escribe la captura sin lock, y confirma el comentario con otro lock corto que vuelve a exigir el
/// proyecto del artefacto.
pub fn send_feedback_shared(
    db: &Mutex<Connection>,
    data_root: &Path,
    input: ArtifactFeedbackInput,
    resolve: Resolve<'_>,
) -> CmdResult<ArtifactReviewDispatch> {
    let capture = prepare_feedback(&input)?;
    let (project, artifact, blob_path) = {
        let conn = db.lock().map_err(err)?;
        let project = resolve(&conn, &input.project)?;
        let (artifact, blob_path) = require_workspace_artifact(&conn, &project, input.artifact_id)?;
        (project, artifact, blob_path)
    };
    let _ = store::read_verified(Path::new(&blob_path), &artifact.sha256, Some(data_root))?;
    let comment = match capture {
        Some(png) => store::write_then_commit(db, data_root, &png, |conn, sha, _| {
            feedback_comment(conn, &project, artifact.id, &input, Some(sha))
        })?,
        None => feedback_comment(&*db.lock().map_err(err)?, &project, artifact.id, &input, None)?,
    };
    Ok(review_dispatch(artifact, comment))
}

#[tauri::command]
pub fn studio_artifact_publish(app: AppHandle, input: PublishArtifactInput) -> CmdResult<StudioArtifact> {
    let state = app.state::<AppState>();
    let data_root = app.path().app_data_dir().map_err(err)?;
    publish_shared(&state.db, &data_root, input, &workspace::project_path)
}

#[tauri::command]
pub fn studio_artifact_list(app: AppHandle, project: String, logical_key: Option<String>) -> CmdResult<Vec<StudioArtifact>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    list(&conn, &project, logical_key.as_deref())
}

#[tauri::command]
pub fn studio_artifact_preview(
    app: AppHandle,
    project: String,
    artifact_id: i64,
    interactive: Option<bool>,
) -> CmdResult<StudioArtifactPreview> {
    let state = app.state::<AppState>();
    let data_root = app.path().app_data_dir().map_err(err)?;
    preview_shared(&state.db, &data_root, &project, artifact_id, interactive.unwrap_or(false), &workspace::project_path)
}

#[tauri::command]
pub fn studio_artifact_review(
    app: AppHandle,
    project: String,
    artifact_id: i64,
    review_state: String,
    note: Option<String>,
) -> CmdResult<StudioArtifact> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = workspace::project_path(&conn, &project)?;
    review_artifact(&conn, &project, artifact_id, &review_state, note.as_deref())
}

#[tauri::command]
pub fn studio_artifact_comment_add(
    app: AppHandle,
    project: Option<String>,
    artifact_id: i64,
    region_json: Option<String>,
    body: String,
) -> CmdResult<ArtifactComment> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    // `project` es opcional para no romper el contrato IPC vigente; si llega, se exige (CA-04).
    let project = project.map(|p| workspace::project_path(&conn, &p)).transpose()?;
    add_comment(&conn, project.as_deref(), artifact_id, region_json.as_deref(), &body)
}

#[tauri::command]
pub fn studio_artifact_comment_list(
    app: AppHandle,
    project: Option<String>,
    artifact_id: i64,
) -> CmdResult<Vec<ArtifactComment>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = project.map(|p| workspace::project_path(&conn, &p)).transpose()?;
    list_comments(&conn, project.as_deref(), artifact_id)
}

#[tauri::command]
pub fn studio_artifact_send_feedback(
    app: AppHandle,
    input: ArtifactFeedbackInput,
) -> CmdResult<ArtifactReviewDispatch> {
    let state = app.state::<AppState>();
    let data_root = app.path().app_data_dir().map_err(err)?;
    send_feedback_shared(&state.db, &data_root, input, &workspace::project_path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn sample_png() -> Vec<u8> {
        let mut bytes = Vec::new();
        let mut encoder = png::Encoder::new(&mut bytes, 64, 64);
        encoder.set_color(png::ColorType::Rgb);
        encoder.write_header().unwrap().write_image_data(&[12u8; 64 * 64 * 3]).unwrap();
        bytes
    }

    #[test]
    fn publishes_versioned_artifacts_with_sha256_isolation_policy_and_review_comments() {
        let dir = std::env::temp_dir().join(format!("filigranas-studio-art-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let mut conn = crate::db::open(Path::new(":memory:")).unwrap();

        let v1 = publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "landing-mockup".into(),
                title: "Landing v1".into(),
                mime: "text/html".into(),
                content_utf8: "<h1>Hola v1</h1>".into(),
                content_base64: None,
                work_id: None,
                session_id: None,
                run_id: None,
                origin_kind: Some("agent".into()),
                origin_ref: Some("thread:1/msg:10".into()),
                parent_artifact_id: None,
            },
        )
        .unwrap();
        assert_eq!(v1.version, 1);
        assert_eq!(v1.sha256.len(), 64);
        assert_eq!(v1.origin_kind.as_deref(), Some("agent"));
        assert_eq!(v1.origin_ref.as_deref(), Some("thread:1/msg:10"));
        assert_eq!(v1.parent_artifact_id, None);
        assert!(v1.preview_csp.contains("default-src 'none'"));
        assert_eq!(v1.iframe_sandbox, "");

        let v2 = publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "landing-mockup".into(),
                title: "Landing v2".into(),
                mime: "text/html".into(),
                content_utf8: "<h1>Hola v2</h1>".into(),
                content_base64: None,
                work_id: None,
                session_id: None,
                run_id: None,
                origin_kind: Some("agent".into()),
                origin_ref: Some("thread:1/msg:14".into()),
                parent_artifact_id: None,
            },
        )
        .unwrap();
        assert_eq!(v2.version, 2);
        assert_eq!(v2.parent_artifact_id, Some(v1.id));
        assert_ne!(v1.sha256, v2.sha256);

        let versions = list(&conn, "/repo/a", Some("landing-mockup")).unwrap();
        assert_eq!(versions.iter().map(|a| a.version).collect::<Vec<_>>(), vec![2, 1]);

        let c = add_comment(&conn, Some("/repo/a"), v2.id, Some(r#"{"x":10,"y":20}"#), "Ajusta contraste del titular").unwrap();
        assert_eq!(c.artifact_id, v2.id);
        assert_eq!(list_comments(&conn, Some("/repo/a"), v2.id).unwrap().len(), 1);

        // Rechaza MIME no permitido.
        assert!(publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "bad".into(),
                title: "Script".into(),
                mime: "application/javascript".into(),
                content_utf8: "alert(1)".into(),
                content_base64: None,
                work_id: None,
                session_id: None,
                run_id: None,
                origin_kind: None,
                origin_ref: None,
                parent_artifact_id: None,
            },
        )
        .is_err());

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn t24_t25_t26_full_artifact_lifecycle_integrity_workspace_isolation_and_review() {
        let dir = std::env::temp_dir().join(format!("filigranas-studio-t24-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let mut conn = crate::db::open(Path::new(":memory:")).unwrap();

        // T24: publicar HTML interactivo, PNG real y documento Markdown.
        let html = publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "checkout-mockup".into(),
                title: "Checkout interactivo".into(),
                mime: "text/html".into(),
                content_utf8: "<button id='b'>0</button><script>b.onclick=()=>b.textContent='1'</script>".into(),
                content_base64: None,
                work_id: None,
                session_id: None,
                run_id: None,
                origin_kind: Some("agent".into()),
                origin_ref: Some("thread:7/msg:3".into()),
                parent_artifact_id: None,
            },
        )
        .unwrap();

        let png_bytes = sample_png();
        let png_art = publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "hero-shot".into(),
                title: "Captura Hero".into(),
                mime: "image/png".into(),
                content_utf8: String::new(),
                content_base64: Some(STANDARD.encode(&png_bytes)),
                work_id: None,
                session_id: None,
                run_id: None,
                origin_kind: Some("design_shot".into()),
                origin_ref: Some("screen:1/shot:2".into()),
                parent_artifact_id: None,
            },
        )
        .unwrap();

        let doc_art = publish(
            &mut conn,
            &dir,
            "/repo/a",
            PublishArtifactInput {
                project: "/repo/a".into(),
                logical_key: "spec-doc".into(),
                title: "Especificación".into(),
                mime: "text/markdown".into(),
                content_utf8: "# Resumen\n- Punto 1".into(),
                content_base64: None,
                work_id: None,
                session_id: None,
                run_id: None,
                origin_kind: Some("agent".into()),
                origin_ref: Some("thread:7/msg:4".into()),
                parent_artifact_id: None,
            },
        )
        .unwrap();

        // T26: preview interactiva aislada de HTML funciona y bloquea red/IPC.
        let prev_html = preview_artifact(&conn, &dir, "/repo/a", html.id, true).unwrap();
        assert!(prev_html.verified_sha256);
        assert_eq!(prev_html.preview.render_mode, "html_interactive");
        assert_eq!(prev_html.preview.iframe_sandbox, "allow-scripts");
        assert!(prev_html.preview.html_document.as_deref().unwrap().contains("b.onclick"));

        let prev_png = preview_artifact(&conn, &dir, "/repo/a", png_art.id, false).unwrap();
        assert_eq!(prev_png.preview.render_mode, "image");
        let prev_doc = preview_artifact(&conn, &dir, "/repo/a", doc_art.id, false).unwrap();
        assert_eq!(prev_doc.preview.render_mode, "markdown");

        // ST-03: enviar feedback con captura inline y aprobar versión.
        let dispatch = send_feedback(
            &conn,
            &dir,
            "/repo/a",
            ArtifactFeedbackInput {
                project: "/repo/a".into(),
                artifact_id: html.id,
                region_json: Some(r#"{"x":10,"y":15,"width":40,"height":20}"#.into()),
                comment: "Sube el contraste del botón".into(),
                author: Some("user".into()),
                origin_session_id: None,
                capture_png_base64: Some(STANDARD.encode(&png_bytes)),
            },
        )
        .unwrap();
        assert!(dispatch.stable_ref.starts_with("studio:checkout-mockup@v1#"));
        assert!(dispatch.comment.capture_sha256.is_some());

        let approved = review_artifact(&conn, "/repo/a", html.id, "approved", Some("Aprobado v1")).unwrap();
        assert_eq!(approved.review_state, "approved");
        assert!(approved.approved_at.is_some());

        // T25: rechazo de artefacto de otro workspace.
        let err_ws = preview_artifact(&conn, &dir, "/repo/otro", html.id, true).unwrap_err();
        assert!(err_ws.contains("otro workspace"), "error inesperado: {err_ws}");
        assert!(review_artifact(&conn, "/repo/otro", html.id, "discarded", None).is_err());

        // T25: rechazo de hash distinto (archivo manipulado en disco).
        let blob_path = dir.join("artifacts").join(&html.sha256);
        fs::write(&blob_path, b"<h1>manipulado</h1>").unwrap();
        let err_hash = preview_artifact(&conn, &dir, "/repo/a", html.id, true).unwrap_err();
        assert!(err_hash.contains("SHA-256"), "error inesperado: {err_hash}");

        // T25: rechazo de archivo desaparecido en disco.
        fs::remove_file(&blob_path).unwrap();
        let err_missing = preview_artifact(&conn, &dir, "/repo/a", html.id, true).unwrap_err();
        assert!(err_missing.contains("desaparecido"), "error inesperado: {err_missing}");

        drop(conn);
        let _ = fs::remove_dir_all(&dir);
    }
}
