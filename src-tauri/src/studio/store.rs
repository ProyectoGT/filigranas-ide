//! Almacén direccionado por contenido (SHA-256) para artefactos y capturas de Studio (ADR-T06 / HALL-143).
//!
//! Ningún BLOB binario de más de 64 KiB debe permanecer en `filigranas.db`. Los ficheros se guardan en
//! `<data_root>/artifacts/<sha256>` con permisos `0o600` en Unix, escritura atómica (`sync_all` + `rename`)
//! y verificación de hash tras la escritura antes de retirar cualquier BLOB legado de SQLite.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use std::sync::Mutex;

use rusqlite::{params, Connection};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::{err, paths, CmdResult};

/// Umbral máximo permitido para BLOBs inline en `filigranas.db` según ADR-T06.
pub const MAX_INLINE_BLOB_BYTES: usize = 64 * 1024;

const ARTIFACTS_DIR: &str = "artifacts";
const LEGACY_ARTIFACTS_DIR: &str = "studio-artifacts";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractionReport {
    pub shots_migrated: usize,
    pub references_migrated: usize,
    pub bytes_extracted: u64,
    pub skipped_already_migrated: usize,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn is_valid_sha256(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn artifacts_dir(data_root: &Path) -> PathBuf {
    data_root.join(ARTIFACTS_DIR)
}

fn ensure_private_dir(dir: &Path) -> CmdResult<()> {
    if !dir.exists() {
        #[cfg_attr(not(unix), allow(unused_mut))]
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(dir).map_err(err)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

#[cfg(unix)]
fn sync_parent_dir(dir: &Path) -> CmdResult<()> {
    fs::File::open(dir)
        .and_then(|d| d.sync_all())
        .map_err(|e| format!("no se pudo sincronizar el directorio de artefactos: {e}"))
}

#[cfg(not(unix))]
fn sync_parent_dir(_dir: &Path) -> CmdResult<()> {
    Ok(())
}

/// Escribe `bytes` en `<data_root>/artifacts/<sha256>` con `0o600` (Unix), `sync_all`, `rename` atómico
/// y relectura verificada del SHA-256 y del tamaño. Si falla en cualquier punto, limpia el fichero temporal.
pub fn write_verified(data_root: &Path, bytes: &[u8]) -> CmdResult<(String, PathBuf)> {
    io_probe::fire();
    let hash = sha256_hex(bytes);
    let dir = artifacts_dir(data_root);
    ensure_private_dir(&dir)?;
    let target = dir.join(&hash);

    if target.is_file() {
        if let Ok(existing) = fs::read(&target) {
            if existing.len() == bytes.len() && sha256_hex(&existing) == hash {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&target, fs::Permissions::from_mode(0o600));
                }
                return Ok((hash, target));
            }
        }
    }

    let tmp = dir.join(format!(".{hash}.{}.tmp", uuid::Uuid::new_v4()));
    let write_res = (|| -> CmdResult<()> {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&tmp).map_err(err)?;
        file.write_all(bytes).map_err(err)?;
        file.sync_all().map_err(err)?;
        drop(file);

        // Si existía un fichero previo corrupto en Windows, rename puede fallar si no se retira antes.
        if target.exists() {
            let _ = fs::remove_file(&target);
        }
        if let Err(e) = fs::rename(&tmp, &target) {
            // Carrera benigna: otro escritor ya colocó el mismo SHA-256 íntegro.
            if let Ok(existing) = fs::read(&target) {
                if existing.len() == bytes.len() && sha256_hex(&existing) == hash {
                    let _ = fs::remove_file(&tmp);
                    return Ok(());
                }
            }
            return Err(err(e));
        }
        sync_parent_dir(&dir)?;
        Ok(())
    })();

    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }

    // Verificación obligatoria tras rename (ADR-T06 / H4.10): tamaño + SHA-256 en disco.
    let verified = fs::read(&target).map_err(|e| format!("no se pudo verificar el artefacto en disco: {e}"))?;
    if verified.len() != bytes.len() || sha256_hex(&verified) != hash {
        let _ = fs::remove_file(&target);
        return Err("verificación SHA-256 fallida tras escribir el artefacto en disco".into());
    }

    Ok((hash, target))
}

fn validate_path_under_root(blob_path: &Path, data_root: &Path) -> CmdResult<()> {
    if blob_path
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("ruta de artefacto fuera del almacén permitido".into());
    }
    let allowed_new = data_root.join(ARTIFACTS_DIR);
    let allowed_legacy = data_root.join(LEGACY_ARTIFACTS_DIR);
    let parent = blob_path.parent().ok_or("ruta de artefacto inválida")?;
    let in_allowed = |allowed: &Path| {
        if parent == allowed {
            return true;
        }
        match (fs::canonicalize(parent), fs::canonicalize(allowed)) {
            (Ok(cp), Ok(ca)) => cp == ca,
            _ => false,
        }
    };
    if !in_allowed(&allowed_new) && !in_allowed(&allowed_legacy) {
        return Err("ruta de artefacto fuera del almacén permitido".into());
    }
    Ok(())
}

/// Lee un artefacto de disco verificando ruta permitida, existencia y coincidencia exacta de SHA-256 (T25).
pub fn read_verified(
    blob_path: &Path,
    expected_sha256: &str,
    data_root: Option<&Path>,
) -> CmdResult<Vec<u8>> {
    if !is_valid_sha256(expected_sha256) {
        return Err("hash SHA-256 registrado inválido".into());
    }
    io_probe::fire();
    if let Some(root) = data_root {
        validate_path_under_root(blob_path, root)?;
    }
    if !blob_path.is_file() {
        return Err("archivo de artefacto desaparecido en disco".into());
    }
    let bytes = fs::read(blob_path).map_err(|e| format!("no se pudo leer el artefacto en disco: {e}"))?;
    let actual = sha256_hex(&bytes);
    if actual != expected_sha256 {
        return Err(format!(
            "integridad de artefacto inválida: hash SHA-256 distinto al registrado ({expected_sha256})"
        ));
    }
    Ok(bytes)
}

/// Sonda de pruebas: se dispara al empezar cada E/S de contenido del almacén (lectura o escritura
/// de un blob). Las pruebas H1 la usan para comprobar que `state.db` no está tomado en ese momento.
pub(crate) mod io_probe {
    #[cfg(test)]
    thread_local! {
        static HOOK: std::cell::RefCell<Option<Box<dyn Fn()>>> = const { std::cell::RefCell::new(None) };
    }

    #[cfg(test)]
    pub(crate) fn set(hook: impl Fn() + 'static) {
        HOOK.with(|h| *h.borrow_mut() = Some(Box::new(hook)));
    }

    #[cfg(test)]
    pub(crate) fn clear() {
        HOOK.with(|h| *h.borrow_mut() = None);
    }

    #[inline]
    pub(super) fn fire() {
        #[cfg(test)]
        HOOK.with(|h| {
            if let Some(hook) = h.borrow().as_ref() {
                hook();
            }
        });
    }
}

/// Filas que referencian el blob `<hash>` en cualquier tabla de Studio. El almacén se comparte
/// entre proyectos y tablas, así que solo se puede borrar un blob sin ninguna referencia.
pub fn blob_references(conn: &Connection, hash: &str) -> CmdResult<i64> {
    conn.query_row(
        "SELECT (SELECT count(*) FROM studio_artifacts WHERE sha256 = ?1)
              + (SELECT count(*) FROM studio_artifact_comments WHERE capture_sha256 = ?1)
              + (SELECT count(*) FROM design_shots WHERE sha256 = ?1)
              + (SELECT count(*) FROM design_references WHERE sha256 = ?1)",
        [hash],
        |r| r.get(0),
    )
    .map_err(err)
}

/// Borra `<data_root>/artifacts/<hash>` si ya no lo referencia ninguna fila (H1/B-05).
///
/// Se llama con el lock de SQLite tomado: la comprobación y el `unlink` (una operación de metadatos,
/// sin E/S de contenido) quedan serializados con la confirmación de cualquier escritor, que vuelve a
/// comprobar bajo ese mismo lock que su blob sigue presente (`write_then_commit`).
pub fn remove_if_unreferenced(conn: &Connection, data_root: &Path, hash: &str) -> CmdResult<bool> {
    if !is_valid_sha256(hash) || blob_references(conn, hash)? > 0 {
        return Ok(false);
    }
    let target = artifacts_dir(data_root).join(hash);
    match fs::remove_file(&target) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("no se pudo retirar el blob huérfano: {e}")),
    }
}

/// Comprobación barata (solo metadatos) de que el blob escrito sigue en su sitio con su tamaño.
fn still_present(path: &Path, len: usize) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && m.len() == len as u64)
}

const COMMIT_ATTEMPTS: usize = 3;

/// Patrón H1/B-05 para cualquier alta con blob: escribe y verifica el blob **sin** el lock de SQLite,
/// toma el lock solo para confirmar las filas y, si la confirmación falla, retira el blob si quedó
/// huérfano. Bajo el lock vuelve a comprobar que el blob sigue presente (un recolector concurrente
/// pudo retirarlo entre la escritura y la confirmación); si no, lo reescribe fuera del lock.
pub fn write_then_commit<T>(
    db: &Mutex<Connection>,
    data_root: &Path,
    bytes: &[u8],
    mut commit: impl FnMut(&mut Connection, &str, &str) -> CmdResult<T>,
) -> CmdResult<T> {
    for attempt in 1..=COMMIT_ATTEMPTS {
        // Un recolector puede retirar el blob recién escrito (aún sin filas) incluso durante su
        // verificación: se reintenta, y solo el último fallo de escritura se devuelve.
        let (hash, path) = match write_verified(data_root, bytes) {
            Ok(written) => written,
            Err(e) if attempt == COMMIT_ATTEMPTS => return Err(e),
            Err(_) => continue,
        };
        let mut conn = db.lock().map_err(err)?;
        if !still_present(&path, bytes.len()) {
            continue;
        }
        let path_str = paths::to_string(&path);
        return match commit(&mut conn, &hash, &path_str) {
            Ok(value) => Ok(value),
            Err(e) => {
                let _ = remove_if_unreferenced(&conn, data_root, &hash);
                Err(e)
            }
        };
    }
    Err("el almacén de artefactos cambió durante la escritura; vuelve a intentarlo".into())
}

/// Extrae todos los BLOBs existentes de `design_shots.png` y `design_references.bytes` a disco
/// (`<data_root>/artifacts/<sha256>`), sincroniza y verifica SHA-256 fila por fila antes de vaciar el BLOB (`X''`).
///
/// Es idempotente y reanudable tras un corte: si falla una fila, su BLOB permanece íntegro en SQLite.
pub fn extract_legacy_blobs(conn: &Connection, data_root: &Path) -> CmdResult<ExtractionReport> {
    let mut report = ExtractionReport::default();

    // 1. design_shots
    let mut stmt = conn
        .prepare("SELECT id, png FROM design_shots WHERE length(png) > 0 ORDER BY id ASC")
        .map_err(err)?;
    let shots: Vec<(i64, Vec<u8>)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    drop(stmt);

    for (id, png) in shots {
        let size = png.len() as i64;
        let (hash, path) = write_verified(data_root, &png)?;
        let path_str = paths::to_string(&path);
        let updated = conn
            .execute(
                "UPDATE design_shots
                 SET png = X'', sha256 = ?1, blob_path = ?2, size_bytes = ?3
                 WHERE id = ?4 AND length(png) > 0",
                params![hash, path_str, size, id],
            )
            .map_err(err)?;
        if updated > 0 {
            report.shots_migrated += 1;
            report.bytes_extracted += size as u64;
        }
    }

    // 2. design_references
    let mut stmt = conn
        .prepare("SELECT id, bytes FROM design_references WHERE length(bytes) > 0 ORDER BY id ASC")
        .map_err(err)?;
    let refs: Vec<(i64, Vec<u8>)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    drop(stmt);

    for (id, raw) in refs {
        let size = raw.len() as i64;
        let (hash, path) = write_verified(data_root, &raw)?;
        let path_str = paths::to_string(&path);
        let updated = conn
            .execute(
                "UPDATE design_references
                 SET bytes = X'', sha256 = ?1, blob_path = ?2, size_bytes = ?3
                 WHERE id = ?4 AND length(bytes) > 0",
                params![hash, path_str, size, id],
            )
            .map_err(err)?;
        if updated > 0 {
            report.references_migrated += 1;
            report.bytes_extracted += size as u64;
        }
    }

    let skipped_shots: i64 = conn
        .query_row(
            "SELECT count(*) FROM design_shots WHERE length(png) = 0 AND sha256 IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    let skipped_refs: i64 = conn
        .query_row(
            "SELECT count(*) FROM design_references WHERE length(bytes) = 0 AND sha256 IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    report.skipped_already_migrated =
        (skipped_shots as usize).saturating_sub(report.shots_migrated)
            + (skipped_refs as usize).saturating_sub(report.references_migrated);

    Ok(report)
}

/// Cuenta cuántos BLOBs binarios de Studio superan el límite de 64 KiB en SQLite (ADR-T06).
#[allow(dead_code)]
pub fn count_oversized_blobs(conn: &Connection) -> CmdResult<usize> {
    let limit = MAX_INLINE_BLOB_BYTES as i64;
    let shots: i64 = conn
        .query_row(
            "SELECT count(*) FROM design_shots WHERE length(png) > ?1",
            [limit],
            |r| r.get(0),
        )
        .map_err(err)?;
    let refs: i64 = conn
        .query_row(
            "SELECT count(*) FROM design_references WHERE length(bytes) > ?1",
            [limit],
            |r| r.get(0),
        )
        .map_err(err)?;
    Ok((shots + refs) as usize)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_and_read_verified_roundtrip_and_tamper_detection() {
        let dir = std::env::temp_dir().join(format!("filigranas-store-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let payload = vec![0x42u8; 96 * 1024]; // 96 KiB (> 64 KiB)

        let (hash, path) = write_verified(&dir, &payload).unwrap();
        assert!(is_valid_sha256(&hash));
        assert_eq!(path, dir.join("artifacts").join(&hash));
        assert_eq!(read_verified(&path, &hash, Some(&dir)).unwrap(), payload);

        // T25: archivo manipulado -> rechazo por hash distinto.
        fs::write(&path, b"corrupted").unwrap();
        let err_msg = read_verified(&path, &hash, Some(&dir)).unwrap_err();
        assert!(err_msg.contains("SHA-256"), "error inesperado: {err_msg}");

        // T25: archivo desaparecido -> rechazo explícito.
        fs::remove_file(&path).unwrap();
        let err_missing = read_verified(&path, &hash, Some(&dir)).unwrap_err();
        assert!(err_missing.contains("desaparecido"), "error inesperado: {err_missing}");

        // T25: ruta fuera del almacén permitido -> rechazo.
        let outside = dir.join("outside.bin");
        fs::write(&outside, &payload).unwrap();
        assert!(read_verified(&outside, &hash, Some(&dir)).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_legacy_blobs_is_resumable_idempotent_and_preserves_data_on_failure() {
        let dir = std::env::temp_dir().join(format!("filigranas-extract-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(Path::new(":memory:")).unwrap();

        conn.execute(
            "INSERT INTO design_screens(id, project, name, url, constraints) VALUES(1, '/repo/a', 'Home', '', '')",
            [],
        )
        .unwrap();
        let big_shot = vec![0xABu8; 128 * 1024]; // 128 KiB
        let big_ref = vec![0xCDu8; 96 * 1024]; // 96 KiB
        conn.execute(
            "INSERT INTO design_shots(id, screen, png, width, height, source, note) VALUES(1, 1, ?1, 64, 64, 'legacy', 'v1')",
            [&big_shot],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO design_references(id, screen, name, mime, bytes) VALUES(1, 1, 'ref.png', 'image/png', ?1)",
            [&big_ref],
        )
        .unwrap();
        assert_eq!(count_oversized_blobs(&conn).unwrap(), 2);

        // Si el destino falla (ruta inválida: fichero regular en lugar de directorio), no pierde ningún BLOB.
        let blocking_file = dir.join("not-a-dir");
        fs::write(&blocking_file, b"lock").unwrap();
        assert!(extract_legacy_blobs(&conn, &blocking_file).is_err());
        assert_eq!(count_oversized_blobs(&conn).unwrap(), 2);

        // Extracción normal: escribe, sincroniza, verifica y vacía los BLOBs en SQLite.
        let report1 = extract_legacy_blobs(&conn, &dir).unwrap();
        assert_eq!(report1.shots_migrated, 1);
        assert_eq!(report1.references_migrated, 1);
        assert_eq!(report1.bytes_extracted, (big_shot.len() + big_ref.len()) as u64);
        assert_eq!(count_oversized_blobs(&conn).unwrap(), 0);

        // Re-ejecución idempotente: no migra nada nuevo, contabiliza omitidos.
        let report2 = extract_legacy_blobs(&conn, &dir).unwrap();
        assert_eq!(report2.shots_migrated, 0);
        assert_eq!(report2.references_migrated, 0);
        assert_eq!(report2.skipped_already_migrated, 2);

        // Verificar que los ficheros en disco contienen los bytes originales intactos.
        let (shot_sha, shot_path): (String, String) = conn
            .query_row("SELECT sha256, blob_path FROM design_shots WHERE id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(
            read_verified(Path::new(&shot_path), &shot_sha, Some(&dir)).unwrap(),
            big_shot
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
