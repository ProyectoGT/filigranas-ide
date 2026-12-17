//! RF-28: copias de seguridad del perfil, exportación, importación y restauración desde Ajustes.
//!
//! Reutiliza `db::backup_database_snapshot` (VACUUM INTO + integridad), la misma copia que
//! precede a cada migración. Una restauración nunca sustituye la base abierta: valida el
//! origen, lo deja como pendiente y se aplica en el siguiente arranque, antes de `db::open`,
//! tras guardar una copia «pre-restore» de la base vigente.
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{db, err, CmdResult};

const DB_FILE: &str = "filigranas.db";
const PENDING: &str = "filigranas.db.restore-pending";

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    file: String,
    /// `manual`, `pre-restore` o `pre-vN` (antes de una migración).
    label: String,
    size: u64,
    modified: Option<u64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreStatus {
    pending: bool,
    schema_version: Option<i64>,
}

fn data_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    app.path().app_data_dir().map_err(err)
}

/// Copias del perfil: `filigranas.db.<label>-<uuid>.sqlite3`, más recientes primero.
fn list_in(dir: &Path) -> CmdResult<Vec<BackupInfo>> {
    let prefix = format!("{DB_FILE}.");
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(err)? {
        let entry = entry.map_err(err)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(rest) = name.strip_prefix(&prefix).and_then(|r| r.strip_suffix(".sqlite3")) else { continue };
        // La etiqueta es lo anterior al UUID final (36 caracteres) y su guion.
        // `get` y no `[..cut]`: un nombre ajeno con caracteres no ASCII no puede provocar un pánico.
        let Some(label) = rest.len().checked_sub(37).and_then(|cut| rest.get(..cut)).filter(|l| !l.is_empty()) else { continue };
        let meta = entry.metadata().map_err(err)?;
        if !meta.is_file() { continue; }
        let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
        out.push(BackupInfo { file: name.clone(), label: label.into(), size: meta.len(), modified });
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| b.file.cmp(&a.file)));
    Ok(out)
}

/// Solo nombres que `list_in` devolvería: nunca una ruta arbitraria del disco.
fn backup_path(dir: &Path, file: &str) -> CmdResult<PathBuf> {
    if file.contains(['/', '\\']) || !list_in(dir)?.iter().any(|b| b.file == file) {
        return Err("Copia de seguridad desconocida".into());
    }
    Ok(dir.join(file))
}

/// ¿Cae `dest` dentro del perfil? Compara rutas reales (resuelve `..`, symlinks y `\\?\`) y sin
/// distinguir mayúsculas, porque Windows y macOS no las distinguen: escribir ahí podría pisar la base abierta.
fn inside_profile(dir: &Path, dest: &Path) -> CmdResult<bool> {
    let parent = dest.parent().filter(|p| !p.as_os_str().is_empty()).ok_or("Ruta de exportación no válida.")?;
    let real = |p: &Path| p.canonicalize().map(|p| PathBuf::from(p.to_string_lossy().to_lowercase())).map_err(err);
    Ok(real(parent)?.starts_with(real(dir)?))
}

/// Un origen restaurable: SQLite íntegro, con versión que esta app sabe abrir y con perfil de Filigranas.
fn validate_source(path: &Path) -> CmdResult<i64> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| "El archivo no es una base de datos de Filigranas legible.".to_string())?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|_| "El archivo no es una base de datos de Filigranas legible.".to_string())?;
    if !(1..=db::SCHEMA_VERSION).contains(&version) {
        return Err(format!("Versión de datos {version} no compatible con esta app (1–{}).", db::SCHEMA_VERSION));
    }
    let perfil: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings')", [], |r| r.get(0)).map_err(err)?;
    if !perfil { return Err("El archivo no contiene un perfil de Filigranas.".into()); }
    db::check_integrity(&conn).map_err(|e| format!("La copia no supera la comprobación de integridad: {e}"))?;
    Ok(version)
}

fn create_in(dir: &Path) -> CmdResult<()> {
    let db_path = dir.join(DB_FILE);
    // Conexión de solo lectura propia: no retiene al escritor mientras se copia.
    let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).map_err(err)?;
    db::backup_database_snapshot(&conn, &db_path, "manual").map_err(err)
}

fn schedule_in(dir: &Path, source: &Path) -> CmdResult<i64> {
    let version = validate_source(source)?;
    let pending = dir.join(PENDING);
    let tmp = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
    let file = db::create_private(&tmp).map_err(err)?;
    drop(file);
    let copied = (|| {
        let src = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
        src.execute("VACUUM main INTO ?1", [tmp.to_string_lossy().as_ref()]).map_err(err)?;
        validate_source(&tmp)?;
        std::fs::rename(&tmp, &pending).map_err(err)
    })();
    if copied.is_err() { let _ = std::fs::remove_file(&tmp); }
    copied.map(|_| version)
}

/// En el arranque, antes de `db::open` y con el perfil bloqueado. Sin pendiente, no hace nada.
/// Con pendiente: valida, guarda una copia «pre-restore» de la base vigente y la sustituye.
/// Si algo falla, la base vigente queda intacta y el pendiente se conserva para reintentar.
pub fn apply_pending(dir: &Path) -> Result<bool, String> {
    let pending = dir.join(PENDING);
    if !pending.exists() { return Ok(false); }
    validate_source(&pending)?;
    let db_path = dir.join(DB_FILE);
    if db_path.exists() {
        let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;
        db::backup_database_snapshot(&conn, &db_path, "pre-restore").map_err(|e| e.to_string())?;
        // Cerrar la última conexión vuelca el WAL en la base que se va a sustituir.
        conn.close().map_err(|(_, e)| e.to_string())?;
    }
    // Un WAL o SHM restante es de la base anterior: aplicarlo a la restaurada la corrompería.
    for suffix in ["-wal", "-shm"] {
        let side = dir.join(format!("{DB_FILE}{suffix}"));
        if side.exists() { std::fs::remove_file(&side).map_err(|e| e.to_string())?; }
    }
    std::fs::rename(&pending, &db_path).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn data_backups_list(app: AppHandle) -> CmdResult<Vec<BackupInfo>> {
    tauri::async_runtime::spawn_blocking(move || list_in(&data_dir(&app)?)).await.map_err(err)?
}

#[tauri::command]
pub async fn data_backup_create(app: AppHandle) -> CmdResult<Vec<BackupInfo>> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        create_in(&dir)?;
        list_in(&dir)
    }).await.map_err(err)?
}

/// Exporta una copia del perfil a la ruta que el usuario eligió en el diálogo de guardar.
#[tauri::command]
pub async fn data_backup_export(app: AppHandle, file: String, dest: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        let src = backup_path(&dir, &file)?;
        let dest = PathBuf::from(dest);
        if inside_profile(&dir, &dest)? { return Err("Elige una carpeta fuera del perfil de Filigranas.".into()); }
        std::fs::copy(&src, &dest).map_err(err)?;
        validate_source(&dest).map(|_| ())
    }).await.map_err(err)?
}

/// Deja una copia propia (`file`) o un archivo importado (`path`) para restaurar al reiniciar.
#[tauri::command]
pub async fn data_restore_schedule(app: AppHandle, file: Option<String>, path: Option<String>) -> CmdResult<RestoreStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        let source = match (file, path) {
            (Some(f), None) => backup_path(&dir, &f)?,
            (None, Some(p)) => PathBuf::from(p),
            _ => return Err("Indica una copia o un archivo a importar.".into()),
        };
        let version = schedule_in(&dir, &source)?;
        Ok(RestoreStatus { pending: true, schema_version: Some(version) })
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn data_restore_cancel(app: AppHandle) -> CmdResult<RestoreStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let pending = data_dir(&app)?.join(PENDING);
        if pending.exists() { std::fs::remove_file(&pending).map_err(err)?; }
        Ok(RestoreStatus { pending: false, schema_version: None })
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn data_restore_status(app: AppHandle) -> CmdResult<RestoreStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let pending = data_dir(&app)?.join(PENDING);
        let schema_version = pending.exists().then(|| validate_source(&pending).ok()).flatten();
        Ok(RestoreStatus { pending: pending.exists(), schema_version })
    }).await.map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn perfil() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fil-rf28-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = db::open(&dir.join(DB_FILE)).unwrap();
        db::set_setting(&conn, "marca", "original").unwrap();
        dir
    }

    fn marca(dir: &Path) -> Option<String> {
        let conn = db::open(&dir.join(DB_FILE)).unwrap();
        db::get_setting(&conn, "marca").unwrap()
    }

    #[test]
    fn manual_backup_is_listed_and_restores_the_saved_state_after_restart() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let copias = list_in(&dir).unwrap();
        assert_eq!(copias.iter().filter(|c| c.label == "manual").count(), 1);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "cambiada").unwrap();
        let manual = copias.iter().find(|c| c.label == "manual").unwrap();
        schedule_in(&dir, &backup_path(&dir, &manual.file).unwrap()).unwrap();
        assert_eq!(marca(&dir).as_deref(), Some("cambiada"), "programar no toca la base abierta");
        assert!(apply_pending(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(list_in(&dir).unwrap().iter().any(|c| c.label == "pre-restore"), "la base sustituida queda guardada");
        assert!(!apply_pending(&dir).unwrap(), "sin pendiente no hace nada");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn invalid_sources_are_rejected_without_leaving_a_pending_restore() {
        let dir = perfil();
        let basura = dir.join("basura.sqlite3");
        std::fs::write(&basura, b"no es sqlite").unwrap();
        assert!(schedule_in(&dir, &basura).is_err());
        let ajena = dir.join("ajena.sqlite3");
        Connection::open(&ajena).unwrap().execute_batch("CREATE TABLE x(a); PRAGMA user_version=3;").unwrap();
        assert!(schedule_in(&dir, &ajena).unwrap_err().contains("perfil"));
        let futura = dir.join("futura.sqlite3");
        Connection::open(&futura).unwrap().execute_batch(&format!("CREATE TABLE settings(key, value); PRAGMA user_version={};", db::SCHEMA_VERSION + 1)).unwrap();
        assert!(schedule_in(&dir, &futura).unwrap_err().contains("no compatible"));
        assert!(!dir.join(PENDING).exists());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_listed_backups_can_be_used_by_name() {
        let dir = perfil();
        for nombre in ["../x", "filigranas.db", "otro.sqlite3", "filigranas.db.restore-pending"] {
            assert!(backup_path(&dir, nombre).is_err(), "{nombre}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn export_refuses_any_spelling_of_the_profile_folder() {
        let dir = perfil();
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        for dest in [dir.join(DB_FILE), dir.join("sub").join("..").join(DB_FILE), dir.join("sub").join("x.sqlite3")] {
            assert!(inside_profile(&dir, &dest).unwrap(), "{}", dest.display());
        }
        if cfg!(any(windows, target_os = "macos")) {
            let mayusculas = PathBuf::from(dir.to_string_lossy().to_uppercase());
            assert!(inside_profile(&dir, &mayusculas.join(DB_FILE)).unwrap(), "mayúsculas distintas");
        }
        assert!(!inside_profile(&dir, &std::env::temp_dir().join("copia.sqlite3")).unwrap());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn non_ascii_names_in_the_profile_do_not_break_the_list() {
        let dir = perfil();
        std::fs::write(dir.join(format!("{DB_FILE}.é{}.sqlite3", "x".repeat(36))), b"").unwrap();
        assert!(list_in(&dir).unwrap().iter().all(|c| !c.file.contains('é')));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_corrupted_pending_file_keeps_the_current_database() {
        let dir = perfil();
        std::fs::write(dir.join(PENDING), b"corrupto").unwrap();
        assert!(apply_pending(&dir).is_err());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
