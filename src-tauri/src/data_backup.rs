//! RF-28: copias de seguridad del perfil, exportación, importación y restauración desde Ajustes.
//!
//! Reutiliza `db::backup_database_snapshot` (VACUUM INTO + integridad), la misma copia que
//! precede a cada migración. Una restauración nunca sustituye la base abierta: valida el
//! origen, lo deja como pendiente y se aplica en el siguiente arranque, antes de `db::open`,
//! tras guardar una copia «pre-restore» de la base vigente.
use std::{collections::HashSet, fs, io, path::{Path, PathBuf}, sync::{Mutex, OnceLock}};

use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{db, err, CmdResult};

const DB_FILE: &str = "filigranas.db";
const PENDING: &str = "filigranas.db.restore-pending";
const RESTORE_ERROR: &str = "filigranas.db.restore-error";
const SIDECARS: [&str; 3] = ["filigranas.db-wal", "filigranas.db-shm", "filigranas.db-journal"];
static RESTORE_COMMAND: Mutex<()> = Mutex::new(());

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
    error: Option<String>,
}

fn data_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    if app.state::<crate::ProfileStartup>().0.borrow().is_none() {
        return Err("Espera a que termine de abrirse el perfil.".into());
    }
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

/// ¿Cae la carpeta de `dest` dentro del perfil, incluso a través de un alias del volumen?
fn inside_profile(dir: &Path, dest: &Path) -> CmdResult<bool> {
    let parent = dest.parent().filter(|p| !p.as_os_str().is_empty()).ok_or("Ruta de exportación no válida.")?;
    let parent = parent.canonicalize().map_err(|e| format!("No se pudo resolver la carpeta de exportación: {e}"))?;
    let profile = dir.canonicalize().map_err(err)?;
    // Los ancestros ya resueltos permiten comparar también la identidad de la carpeta
    // en volúmenes que distinguen mayúsculas o usan reglas propias para los nombres.
    for ancestor in parent.ancestors() {
        if same_file::is_same_file(ancestor, &profile).map_err(err)? { return Ok(true); }
    }
    Ok(false)
}

fn read_source(path: &Path) -> CmdResult<Connection> {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| "El archivo no es una base de datos de Filigranas legible.".into())
}

fn source_version(conn: &Connection) -> CmdResult<i64> {
    conn.pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|_| "El archivo no es una base de datos de Filigranas legible.".into())
}

fn executable_schema(conn: &Connection) -> rusqlite::Result<HashSet<String>> {
    let mut statement = conn.prepare(
        "SELECT sql FROM sqlite_schema WHERE type IN ('trigger', 'view')
         OR (type = 'table' AND name IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'virtual'))",
    )?;
    let rows = statement.query_map([], |row| row.get(0))?;
    rows.collect()
}

fn validate_executable_schema(conn: &Connection) -> CmdResult<()> {
    static EXPECTED: OnceLock<CmdResult<HashSet<String>>> = OnceLock::new();
    let actual = executable_schema(conn).map_err(err)?;
    if actual.is_empty() { return Ok(()); }
    let expected = EXPECTED.get_or_init(|| {
        let canonical = db::open(Path::new(":memory:")).map_err(err)?;
        executable_schema(&canonical).map_err(err)
    }).as_ref().map_err(Clone::clone)?;
    if !actual.is_subset(expected) {
        return Err("La copia contiene vistas, triggers o tablas virtuales ajenos al esquema de Filigranas.".into());
    }
    Ok(())
}

/// Un origen restaurable: SQLite íntegro, con versión que esta app sabe abrir y con perfil de Filigranas.
fn validate_source(path: &Path) -> CmdResult<i64> {
    let conn = read_source(path)?;
    let version = source_version(&conn)?;
    if !(1..=db::SCHEMA_VERSION).contains(&version) {
        return Err(format!("Versión de datos {version} no compatible con esta app (1–{}).", db::SCHEMA_VERSION));
    }
    let perfil: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings')", [], |r| r.get(0)).map_err(err)?;
    if !perfil { return Err("El archivo no contiene un perfil de Filigranas.".into()); }
    validate_executable_schema(&conn)?;
    db::check_integrity(&conn).map_err(|e| format!("La copia no supera la comprobación de integridad: {e}"))?;
    Ok(version)
}

fn create_in(dir: &Path) -> CmdResult<()> {
    let db_path = dir.join(DB_FILE);
    // Conexión de solo lectura propia: no retiene al escritor mientras se copia.
    let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(err)?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).map_err(err)?;
    db::backup_database_snapshot(&conn, &db_path, "manual").map(|_| ()).map_err(err)
}

fn schedule_in(dir: &Path, source: &Path) -> CmdResult<i64> {
    validate_source(source)?;
    let pending = dir.join(PENDING);
    let tmp = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
    let file = db::create_private(&tmp).map_err(err)?;
    let copied = (|| {
        let src = read_source(source)?;
        src.execute("VACUUM main INTO ?1", [tmp.to_string_lossy().as_ref()]).map_err(err)?;
        let version = validate_source(&tmp)?;
        file.sync_all().map_err(err)?;
        drop(file);
        fs::rename(&tmp, &pending).map_err(err)?;
        remove_if_present(&dir.join(RESTORE_ERROR)).map_err(err)?;
        if let Err(e) = sync_directory(dir) {
            crate::diag::warn("datos.restore", "no se pudo sincronizar el directorio del pendiente", serde_json::json!({ "error": e.to_string() }));
        }
        Ok(version)
    })();
    if copied.is_err() { let _ = std::fs::remove_file(&tmp); }
    copied
}

fn remove_if_present(path: &Path) -> io::Result<bool> {
    match fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn copy_private(source: &Path, dest: &Path) -> io::Result<()> {
    let mut input = fs::File::open(source)?;
    let mut output = db::create_private(dest)?;
    io::copy(&mut input, &mut output)?;
    output.sync_all()
}

enum Previous {
    Absent,
    Snapshot(PathBuf),
    Raw(PathBuf),
}

fn preserve_previous(dir: &Path) -> CmdResult<Previous> {
    let path = dir.join(DB_FILE);
    if !path.try_exists().map_err(err)? { return Ok(Previous::Absent); }
    let snapshot = (|| {
        let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let backup = db::backup_database_snapshot(&conn, &path, "pre-restore")?;
        // Que un lector externo no impida volcar las escrituras antes de retirar el WAL.
        let busy: i64 = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
        conn.close().map_err(|(_, e)| e)?;
        Ok::<_, rusqlite::Error>((backup, busy))
    })();
    match snapshot {
        Ok((backup, 0)) => return Ok(Previous::Snapshot(backup)),
        Ok(_) => return Err("La base actual está ocupada y no se pudo cerrar su WAL.".into()),
        Err(e) if matches!(e.sqlite_error_code(), Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase))
            || matches!(&e, rusqlite::Error::SqliteFailure(code, _) if code.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY) => {}
        Err(e) => return Err(format!("No se pudo guardar la base actual: {e}")),
    }
    let raw = dir.join(format!("pre-restore-danada-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&raw).map_err(err)?;
    copy_private(&path, &raw.join(DB_FILE)).map_err(err)?;
    for name in SIDECARS {
        if dir.join(name).try_exists().map_err(err)? {
            copy_private(&dir.join(name), &raw.join(name)).map_err(err)?;
        }
    }
    sync_directory(&raw).map_err(err)?;
    sync_directory(dir).map_err(err)?;
    Ok(Previous::Raw(raw))
}

fn sync_directory(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    fs::File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn rollback(dir: &Path, previous: Previous) -> io::Result<()> {
    for name in SIDECARS { remove_if_present(&dir.join(name))?; }
    let source = match previous {
        Previous::Absent => return remove_if_present(&dir.join(DB_FILE)).map(|_| ()),
        Previous::Snapshot(path) => path,
        Previous::Raw(raw) => {
            for name in SIDECARS {
                if raw.join(name).try_exists()? { copy_private(&raw.join(name), &dir.join(name))?; }
            }
            raw.join(DB_FILE)
        }
    };
    let tmp = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
    let result = copy_private(&source, &tmp).and_then(|()| fs::rename(&tmp, dir.join(DB_FILE)));
    if result.is_err() { let _ = remove_if_present(&tmp); }
    result
}

#[derive(Debug)]
struct RestoreFailure {
    cause: String,
    rollback_failed: bool,
}

impl From<String> for RestoreFailure {
    fn from(cause: String) -> Self {
        Self { cause, rollback_failed: false }
    }
}

/// Conserva el pendiente hasta que la base restaurada supera la apertura y las migraciones.
fn apply_pending(dir: &Path) -> Result<Connection, RestoreFailure> {
    let pending = dir.join(PENDING);
    validate_source(&pending)?;
    let db_path = dir.join(DB_FILE);
    let tmp = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
    let result = (|| {
        copy_private(&pending, &tmp).map_err(err)?;
        let previous = preserve_previous(dir)?;
        let mut removed_sidecars = false;
        let mut replaced = false;
        let applied = (|| {
            for name in SIDECARS {
                removed_sidecars |= remove_if_present(&dir.join(name)).map_err(err)?;
            }
            fs::rename(&tmp, &db_path).map_err(err)?;
            replaced = true;
            let conn = db::open(&db_path).map_err(err)?;
            remove_if_present(&pending).map_err(err)?;
            Ok(conn)
        })();
        applied.map_err(|cause: String| {
            if !replaced && !(removed_sidecars && matches!(previous, Previous::Raw(_))) {
                return cause.into();
            }
            let had_previous = !matches!(previous, Previous::Absent);
            match rollback(dir, previous) {
                Ok(()) if replaced && had_previous => format!("{cause}. Se ha recuperado la base anterior.").into(),
                Ok(()) => cause.into(),
                Err(recovery) => RestoreFailure {
                    cause: format!("{cause}. No se pudo revertir la restauración: {recovery}. La copia anterior sigue guardada en el perfil."),
                    rollback_failed: true,
                },
            }
        })
    })();
    if result.is_err() { let _ = remove_if_present(&tmp); }
    result
}

/// Solo se intenta una vez por programación. Tras un fallo se puede cancelar o elegir otra copia.
pub(crate) fn open_profile(dir: &Path) -> CmdResult<Connection> {
    if should_restore(dir)? {
        match apply_pending(dir) {
            Ok(conn) => return Ok(conn),
            Err(RestoreFailure { cause, rollback_failed }) => {
                crate::diag::warn("datos.restore", "falló la restauración", serde_json::json!({ "error": cause }));
                let mut file = db::create_private(&dir.join(RESTORE_ERROR)).map_err(|e| format!("{cause}. No se pudo guardar el aviso: {e}"))?;
                io::Write::write_all(&mut file, cause.as_bytes()).map_err(err)?;
                file.sync_all().map_err(err)?;
                if rollback_failed { return Err(cause); }
            }
        }
    }
    db::open(&dir.join(DB_FILE)).map_err(err)
}

pub(crate) fn should_restore(dir: &Path) -> CmdResult<bool> {
    Ok(dir.join(PENDING).try_exists().map_err(err)? && !dir.join(RESTORE_ERROR).try_exists().map_err(err)?)
}

fn status_in(dir: &Path) -> CmdResult<RestoreStatus> {
    let pending = dir.join(PENDING);
    let exists = pending.try_exists().map_err(err)?;
    let error = match fs::read_to_string(dir.join(RESTORE_ERROR)) {
        Ok(cause) if cause.is_empty() => Some("La restauración se interrumpió antes de registrar la causa.".into()),
        Ok(cause) => Some(cause),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(err(e)),
    };
    let schema_version = if exists { read_source(&pending).and_then(|conn| source_version(&conn)).ok() } else { None };
    Ok(RestoreStatus { pending: exists, schema_version, error })
}

fn cancel_in(dir: &Path) -> CmdResult<RestoreStatus> {
    remove_if_present(&dir.join(PENDING)).map_err(err)?;
    remove_if_present(&dir.join(RESTORE_ERROR)).map_err(err)?;
    status_in(dir)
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

fn export_in(dir: &Path, source: &Path, dest: &Path) -> CmdResult<()> {
    if inside_profile(dir, dest)? { return Err("Elige una carpeta fuera del perfil de Filigranas.".into()); }
    let tmp = dest.with_file_name(format!(".filigranas-export-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        copy_private(source, &tmp).map_err(err)?;
        validate_source(&tmp)?;
        // Sustituye la entrada del destino, sin escribir a través de un enlace existente.
        fs::rename(&tmp, dest).map_err(err)
    })();
    if result.is_err() { let _ = remove_if_present(&tmp); }
    result
}

/// Exporta una copia del perfil a la ruta que el usuario eligió en el diálogo de guardar.
#[tauri::command]
pub async fn data_backup_export(app: AppHandle, file: String, dest: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        let src = backup_path(&dir, &file)?;
        export_in(&dir, &src, Path::new(&dest))
    }).await.map_err(err)?
}

/// Deja una copia propia (`file`) o un archivo importado (`path`) para restaurar al reiniciar.
#[tauri::command]
pub async fn data_restore_schedule(app: AppHandle, file: Option<String>, path: Option<String>) -> CmdResult<RestoreStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = data_dir(&app)?;
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        let source = match (file, path) {
            (Some(f), None) => backup_path(&dir, &f)?,
            (None, Some(p)) => PathBuf::from(p),
            _ => return Err("Indica una copia o un archivo a importar.".into()),
        };
        let version = schedule_in(&dir, &source)?;
        Ok(RestoreStatus { pending: true, schema_version: Some(version), error: None })
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn data_restore_cancel(app: AppHandle) -> CmdResult<RestoreStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        cancel_in(&data_dir(&app)?)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn data_restore_status(app: AppHandle) -> CmdResult<RestoreStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        status_in(&data_dir(&app)?)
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
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(list_in(&dir).unwrap().iter().any(|c| c.label == "pre-restore"), "la base sustituida queda guardada");
        assert!(!should_restore(&dir).unwrap(), "sin pendiente no hace nada");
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
        let mayusculas = dir.with_file_name(dir.file_name().unwrap().to_string_lossy().to_uppercase());
        if mayusculas.exists() {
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
    fn a_failed_restore_reports_the_cause_until_cancelled_or_replaced() {
        let dir = perfil();
        std::fs::write(dir.join(PENDING), b"corrupto").unwrap();
        drop(open_profile(&dir).unwrap());
        let status = status_in(&dir).unwrap();
        assert!(status.pending);
        assert!(status.error.as_deref().unwrap().contains("legible"));
        assert!(!should_restore(&dir).unwrap(), "un reinicio no vuelve a intentar el mismo pendiente");
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert_eq!(cancel_in(&dir).unwrap(), RestoreStatus { pending: false, schema_version: None, error: None });
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_corrupted_live_database_is_saved_raw_and_replaced() {
        let dir = perfil();
        schedule_in(&dir, &dir.join(DB_FILE)).unwrap();
        fs::write(dir.join(DB_FILE), b"base danada").unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        let raw = fs::read_dir(&dir).unwrap().map(Result::unwrap)
            .find(|entry| entry.file_name().to_string_lossy().starts_with("pre-restore-danada-")).unwrap();
        assert_eq!(fs::read(raw.path().join(DB_FILE)).unwrap(), b"base danada");
        assert!(!status_in(&dir).unwrap().pending);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_valid_copy_that_cannot_open_rolls_back_to_the_previous_profile() {
        let dir = perfil();
        let source = dir.join("no-migra.sqlite3");
        Connection::open(&source).unwrap().execute_batch(
            "CREATE TABLE settings(key, value); PRAGMA user_version=1;",
        ).unwrap();
        schedule_in(&dir, &source).unwrap();
        assert!(db::open(&source).is_err(), "el fallo ocurre al migrar, no al programar");
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        let status = status_in(&dir).unwrap();
        assert!(status.pending);
        assert!(status.error.as_deref().unwrap().contains("Se ha recuperado la base anterior"));
        assert!(list_in(&dir).unwrap().iter().any(|b| b.label == "pre-restore"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_restore_preserves_uncheckpointed_writes_in_the_previous_snapshot() {
        let dir = perfil();
        schedule_in(&dir, &dir.join(DB_FILE)).unwrap();
        let conn = db::open(&dir.join(DB_FILE)).unwrap();
        conn.set_db_config(rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true).unwrap();
        db::set_setting(&conn, "marca", "solo-en-wal").unwrap();
        conn.close().unwrap();
        assert!(fs::metadata(dir.join(SIDECARS[0])).unwrap().len() > 0);
        assert!(dir.join(SIDECARS[1]).exists());

        drop(apply_pending(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        let copia = list_in(&dir).unwrap().into_iter().find(|b| b.label == "pre-restore").unwrap();
        let conn = read_source(&dir.join(copia.file)).unwrap();
        assert_eq!(db::get_setting(&conn, "marca").unwrap().as_deref(), Some("solo-en-wal"));
        drop(conn);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_import_accepts_native_schema_objects_but_refuses_unknown_views_and_triggers() {
        let dir = perfil();
        let path = dir.join(DB_FILE);
        assert!(validate_source(&path).is_ok());
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("CREATE VIEW local_view AS SELECT 1;").unwrap();
        assert!(validate_source(&path).unwrap_err().contains("ajenos"));
        conn.execute_batch("DROP VIEW local_view; CREATE TRIGGER local_trigger AFTER INSERT ON settings BEGIN SELECT 1; END;").unwrap();
        assert!(validate_source(&path).unwrap_err().contains("ajenos"));
        drop(conn);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_invalid_export_does_not_replace_the_destination_or_leave_a_temporary_file() {
        let dir = perfil();
        let parent = dir.with_extension("export");
        fs::create_dir(&parent).unwrap();
        let dest = parent.join("copia.sqlite3");
        let source = dir.join("invalida.sqlite3");
        fs::write(&source, b"invalida").unwrap();
        fs::write(&dest, b"existente").unwrap();
        assert!(export_in(&dir, &source, &dest).is_err());
        assert_eq!(fs::read(&dest).unwrap(), b"existente");
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 1);
        // El enlace apunta al inode de la base activa. Sustituir el nombre conserva el original.
        fs::remove_file(&dest).unwrap();
        fs::hard_link(dir.join(DB_FILE), &dest).unwrap();
        create_in(&dir).unwrap();
        let copy = list_in(&dir).unwrap().pop().unwrap();
        export_in(&dir, &dir.join(copy.file), &dest).unwrap();
        assert!(!same_file::is_same_file(dir.join(DB_FILE), &dest).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        fs::remove_dir_all(parent).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
