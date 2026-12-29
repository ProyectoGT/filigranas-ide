//! RF-28: copias de seguridad del perfil, exportación, importación y restauración desde Ajustes.
//!
//! Reutiliza `db::backup_database_snapshot` (VACUUM INTO + integridad), la misma copia que
//! precede a cada migración. Una restauración nunca sustituye la base abierta: valida el
//! origen, lo deja como pendiente y se aplica en el siguiente arranque, antes de `db::open`,
//! tras guardar una copia «pre-restore» de la base vigente.
use std::{collections::HashSet, fs, io, path::{Path, PathBuf}, sync::{Mutex, OnceLock}};

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{db, err, CmdResult};

const DB_FILE: &str = "filigranas.db";
const PENDING: &str = "filigranas.db.restore-pending";
const IN_PROGRESS: &str = "filigranas.db.restore-in-progress";
const RESTORE_ERROR: &str = "filigranas.db.restore-error";
const RESTORE_OVERRIDE: &str = "filigranas.db.restore-override";
const RAW_TEMP_PREFIX: &str = ".restore-raw-";
const RAW_BACKUP_PREFIX: &str = "pre-restore-danada-";
const DELETE_HOLDING_PREFIX: &str = ".backup-delete-";
const SIDECARS: [&str; 3] = ["filigranas.db-wal", "filigranas.db-shm", "filigranas.db-journal"];
static RESTORE_COMMAND: Mutex<()> = Mutex::new(());

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    file: String,
    /// `manual`, `pre-restore` o `pre-vN` (antes de una migración).
    label: String,
    size: Option<u64>,
    modified: Option<u64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreStatus {
    pending: bool,
    schema_version: Option<i64>,
    error: Option<String>,
    raw_backups: Vec<BackupInfo>,
}

fn data_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    if app.try_state::<crate::ProfileLock>().is_none() || app.state::<crate::ProfileStartup>().0.borrow().is_none() {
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
        let Some((label, suffix)) = rest.len().checked_sub(37).and_then(|cut| rest.split_at_checked(cut)) else { continue };
        if label.is_empty() || !suffix.strip_prefix('-').is_some_and(|id| uuid::Uuid::parse_str(id).is_ok()) {
            continue;
        }
        let meta = fs::symlink_metadata(entry.path()).map_err(err)?;
        if !meta.is_file() || is_link(&meta) { continue; }
        out.push(BackupInfo { file: name.clone(), label: label.into(), size: Some(meta.len()), modified: modified(&meta) });
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| b.file.cmp(&a.file)));
    Ok(out)
}

fn modified(meta: &fs::Metadata) -> Option<u64> {
    meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_secs())
}

fn raw_backup_name(name: &str) -> bool {
    name.strip_prefix(RAW_BACKUP_PREFIX)
        .is_some_and(|id| id.len() == 36 && uuid::Uuid::parse_str(id).is_ok())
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
        if ancestor == profile || same_file::is_same_file(ancestor, &profile).unwrap_or(false) { return Ok(true); }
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
    schedule_with(dir, source, |from, to| fs::rename(from, to))
}

fn schedule_with(dir: &Path, source: &Path, publish: impl FnOnce(&Path, &Path) -> io::Result<()>) -> CmdResult<i64> {
    validate_source(source)?;
    let pending = dir.join(PENDING);
    let tmp = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
    let file = db::create_private(&tmp).map_err(err)?;
    let copied = (|| {
        let src = read_source(source)?;
        src.execute("VACUUM main INTO ?1", [tmp.to_string_lossy().as_ref()]).map_err(err)?;
        drop(src);
        let version = validate_source(&tmp)?;
        file.sync_all().map_err(err)?;
        drop(file);
        let notice = dir.join(RESTORE_ERROR);
        let marker = dir.join(IN_PROGRESS);
        let override_flag = dir.join(RESTORE_OVERRIDE);
        let has_marker = marker.try_exists().map_err(err)?;
        if notice.try_exists().map_err(err)? || has_marker || override_flag.try_exists().map_err(err)? {
            // Retira el pendiente antiguo antes de quitar el aviso que impedía aplicarlo.
            // El marcador se conserva hasta que una restauración aplicada lo sustituya.
            remove_if_present(&override_flag).map_err(err)?;
            remove_if_present(&pending).map_err(err)?;
            sync_directory(dir).map_err(err)?;
            remove_if_present(&notice).map_err(err)?;
        }
        publish(&tmp, &pending).map_err(err)?;
        if has_marker {
            let flag = db::create_private(&override_flag).map_err(err)?;
            flag.sync_all().map_err(err)?;
        }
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

#[derive(Debug, Deserialize, Serialize)]
enum Previous {
    Absent,
    Snapshot(PathBuf),
    Raw(PathBuf),
}

fn preserve_previous(dir: &Path) -> CmdResult<Previous> {
    let path = dir.join(DB_FILE);
    if !path.try_exists().map_err(err)? { return Ok(Previous::Absent); }
    // SQLite puede rehacer el SHM o recuperar un journal al abrir. Guardamos los
    // archivos originales primero; este temporal solo se publica si hay corrupción.
    let staging = dir.join(format!("{RAW_TEMP_PREFIX}{}", uuid::Uuid::new_v4()));
    fs::create_dir(&staging).map_err(err)?;
    let snapshot = (|| {
        copy_private(&path, &staging.join(DB_FILE)).map_err(err)?;
        for name in SIDECARS {
            if dir.join(name).try_exists().map_err(err)? {
                copy_private(&dir.join(name), &staging.join(name)).map_err(err)?;
            }
        }
        sync_directory(&staging).map_err(err)?;
        let snapshot = (|| {
            let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
            conn.set_db_config(rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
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
        let raw = dir.join(format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::rename(&staging, &raw).map_err(err)?;
        sync_directory(dir).map_err(err)?;
        Ok(Previous::Raw(raw))
    })();
    // Solo se retiran los temporales que acaba de crear este intento.
    for name in std::iter::once(DB_FILE).chain(SIDECARS) {
        let _ = remove_if_present(&staging.join(name));
    }
    let _ = fs::remove_dir(&staging);
    snapshot
}

fn sync_directory(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    fs::File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn clean_raw_temp(path: &Path) -> io::Result<()> {
    let mut files = Vec::new();
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        let name = entry.file_name();
        let metadata = fs::symlink_metadata(entry.path())?;
        if !metadata.is_file() || is_link(&metadata)
            || !std::iter::once(DB_FILE).chain(SIDECARS).any(|known| name == known)
        {
            return Ok(());
        }
        files.push(entry.path());
    }
    for file in files { fs::remove_file(file)?; }
    fs::remove_dir(path)
}

fn clean_delete_holding(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() || is_link(&meta) {
        return Ok(());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(path)? {
        entries.push(entry?);
        if entries.len() > 1 { return Ok(()); }
    }
    if let Some(entry) = entries.pop() {
        if entry.file_name() != "respaldo" { return Ok(()); }
        let respaldo = entry.path();
        let meta = fs::symlink_metadata(&respaldo)?;
        if !meta.is_dir() || is_link(&meta) { return Ok(()); }
        let mut files = Vec::new();
        for child in fs::read_dir(&respaldo)? {
            let child = child?;
            let name = child.file_name();
            let child_meta = fs::symlink_metadata(child.path())?;
            if !child_meta.is_file() || is_link(&child_meta)
                || !std::iter::once(DB_FILE).chain(SIDECARS).any(|known| name == known)
            {
                return Ok(());
            }
            files.push(child.path());
        }
        for file in files { fs::remove_file(file)?; }
        fs::remove_dir(&respaldo)?;
    }
    fs::remove_dir(path)
}

fn clean_delete_holdings(dir: &Path) -> io::Result<()> {
    let marker = fs::symlink_metadata(dir.join(IN_PROGRESS));
    if !matches!(marker, Err(e) if e.kind() == io::ErrorKind::NotFound) {
        return Ok(());
    }
    let live = match fs::symlink_metadata(dir.join(DB_FILE)) {
        Ok(metadata) => metadata,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    if !live.is_file() || is_link(&live) {
        return Ok(());
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let valid = name.strip_prefix(DELETE_HOLDING_PREFIX)
            .is_some_and(|id| id.len() == 36 && uuid::Uuid::parse_str(id).is_ok());
        if !valid { continue; }
        if let Err(e) = clean_delete_holding(&entry.path()) {
            crate::diag::warn("datos.backup", "no se pudo retirar un resto de borrado", serde_json::json!({ "file": name, "error": e.to_string() }));
        }
    }
    Ok(())
}

fn clean_restore_temps(dir: &Path) -> io::Result<()> {
    let marker = fs::symlink_metadata(dir.join(IN_PROGRESS));
    if !matches!(marker, Err(e) if e.kind() == io::ErrorKind::NotFound) {
        return Ok(());
    }
    let live = match fs::symlink_metadata(dir.join(DB_FILE)) {
        Ok(metadata) => metadata,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    if !live.is_file() || is_link(&live) {
        return Ok(());
    }
    let pending_prefix = format!("{PENDING}.");
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let exact = |prefix| name.strip_prefix(prefix)
            .is_some_and(|id| id.len() == 36 && uuid::Uuid::parse_str(id).is_ok());
        let raw = exact(RAW_TEMP_PREFIX);
        if !raw && !exact(pending_prefix.as_str()) { continue; }
        let path = entry.path();
        let result = (|| {
            let metadata = fs::symlink_metadata(&path)?;
            if is_link(&metadata) { return Ok(()); }
            if raw && metadata.is_dir() {
                clean_raw_temp(&path)
            } else if !raw && metadata.is_file() {
                fs::remove_file(&path)
            } else {
                Ok(())
            }
        })();
        if let Err(e) = result {
            crate::diag::warn("datos.restore", "no se pudo retirar un temporal", serde_json::json!({ "file": name, "error": e.to_string() }));
        }
    }
    Ok(())
}

fn rollback(dir: &Path, previous: &Previous) -> io::Result<()> {
    let source = match previous {
        Previous::Absent => {
            for name in SIDECARS { remove_if_present(&dir.join(name))?; }
            return remove_if_present(&dir.join(DB_FILE)).map(|_| ());
        }
        Previous::Snapshot(path) => path.clone(),
        Previous::Raw(raw) => {
            if !fs::symlink_metadata(raw)?.is_dir() {
                return Err(io::Error::other("El respaldo en bruto no es un directorio del perfil."));
            }
            raw.join(DB_FILE)
        }
    };
    if !fs::symlink_metadata(&source)?.is_file() {
        return Err(io::Error::other("El respaldo anterior no es un archivo del perfil."));
    }
    let tmp = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
    let result = (|| {
        // Si el origen ha desaparecido o no se puede leer, no se toca la base vigente.
        copy_private(&source, &tmp)?;
        for name in SIDECARS { remove_if_present(&dir.join(name))?; }
        fs::rename(&tmp, dir.join(DB_FILE))
    })();
    if result.is_err() { let _ = remove_if_present(&tmp); }
    result?;
    // Los auxiliares solo aparecen después de sustituir la base. Si el rename
    // falla, ninguno puede acabar asociado a la base que se intentaba retirar.
    if let Previous::Raw(raw) = previous {
        for name in SIDECARS {
            if raw.join(name).try_exists()? { copy_private(&raw.join(name), &dir.join(name))?; }
        }
    }
    sync_directory(dir)
}

fn mark_in_progress(dir: &Path, previous: &Previous) -> CmdResult<()> {
    use io::Write;
    let name = |path: &Path| path.file_name().map(PathBuf::from).ok_or("Falta el nombre del respaldo anterior.");
    let marker = match previous {
        Previous::Absent => Previous::Absent,
        Previous::Snapshot(path) => Previous::Snapshot(name(path)?),
        Previous::Raw(path) => Previous::Raw(name(path)?),
    };
    let tmp = dir.join(format!("{IN_PROGRESS}.{}", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = db::create_private(&tmp).map_err(err)?;
        serde_json::to_writer(&mut file, &marker).map_err(err)?;
        file.flush().map_err(err)?;
        file.sync_all().map_err(err)?;
        drop(file);
        fs::rename(&tmp, dir.join(IN_PROGRESS)).map_err(err)?;
        sync_directory(dir).map_err(err)
    })();
    if result.is_err() { let _ = remove_if_present(&tmp); }
    result
}

fn read_in_progress(dir: &Path) -> CmdResult<Option<Previous>> {
    let file = match fs::File::open(dir.join(IN_PROGRESS)) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(err(e)),
    };
    let mut previous = serde_json::from_reader(file)
        .map_err(|e| format!("No se pudo leer el marcador de restauración. Puedes elegir otra copia. {e}"))?;
    let (path, prefix, suffix) = match &mut previous {
        Previous::Absent => return Ok(Some(previous)),
        Previous::Snapshot(path) => (path, "filigranas.db.pre-restore-", ".sqlite3"),
        Previous::Raw(path) => (path, "pre-restore-danada-", ""),
    };
    let valid_path = if path.is_absolute() {
        // Los marcadores antiguos guardaban la ruta absoluta. Solo se usa su nombre.
        !path.components().any(|part| matches!(part, std::path::Component::ParentDir))
    } else {
        path.to_str().is_some_and(|name| !name.contains(['/', '\\']) && !name.contains(".."))
    };
    let name = path.file_name().and_then(|name| name.to_str());
    let valid_name = name.and_then(|name| name.strip_prefix(prefix))
        .and_then(|name| name.strip_suffix(suffix))
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok());
    let Some(name) = name.filter(|_| valid_path && valid_name) else {
        return Err("El marcador de restauración no identifica una copia anterior del perfil.".into());
    };
    *path = dir.join(name);
    Ok(Some(previous))
}

fn save_restore_error(dir: &Path, cause: &str) -> io::Result<()> {
    use io::Write;
    let path = dir.join(RESTORE_ERROR);
    remove_if_present(&path)?;
    let mut file = db::create_private(&path)?;
    file.write_all(cause.as_bytes())?;
    file.sync_all()?;
    sync_directory(dir)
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
fn apply_pending(dir: &Path, keep_existing_marker: bool) -> Result<Connection, RestoreFailure> {
    let pending = dir.join(PENDING);
    validate_source(&pending)?;
    if let Err(e) = clean_restore_temps(dir) {
        crate::diag::warn("datos.restore", "no se pudieron revisar los temporales", serde_json::json!({ "error": e.to_string() }));
    }
    let db_path = dir.join(DB_FILE);
    let tmp = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
    let result = (|| {
        copy_private(&pending, &tmp).map_err(err)?;
        let previous = preserve_previous(dir)?;
        // Con un marcador previo sin resolver, nunca se sustituye por uno que apunte a la base vigente (A).
        if !keep_existing_marker {
            mark_in_progress(dir, &previous)?;
        }
        let mut replaced = false;
        let mut removed_sidecars = false;
        let applied = (|| {
            for name in SIDECARS {
                removed_sidecars |= remove_if_present(&dir.join(name)).map_err(err)?;
            }
            fs::rename(&tmp, &db_path).map_err(err)?;
            replaced = true;
            let conn = db::open(&db_path).map_err(err)?;
            remove_if_present(&pending).map_err(err)?;
            sync_directory(dir).map_err(err)?;
            remove_if_present(&dir.join(IN_PROGRESS)).map_err(err)?;
            // Confirmada la nueva base (sin pendiente ni marcador), ningún fallo posterior
            // de limpieza puede deshacerla ni devolverla a la base anterior.
            if let Err(e) = remove_if_present(&dir.join(RESTORE_OVERRIDE)) {
                crate::diag::warn("datos.restore", "no se pudo retirar el indicador de sustitución", serde_json::json!({ "error": e.to_string() }));
            }
            if let Err(e) = sync_directory(dir) {
                crate::diag::warn("datos.restore", "no se pudo sincronizar el directorio tras confirmar la restauración", serde_json::json!({ "error": e.to_string() }));
            }
            if let Err(e) = clean_delete_holdings(dir) {
                crate::diag::warn("datos.backup", "no se pudieron revisar los restos de borrado", serde_json::json!({ "error": e.to_string() }));
            }
            Ok(conn)
        })();
        applied.map_err(|cause: String| {
            if !(replaced || (removed_sidecars && matches!(previous, Previous::Raw(_)))) {
                return cause.into();
            }
            let had_previous = !matches!(previous, Previous::Absent);
            match rollback(dir, &previous) {
                Ok(()) if replaced && had_previous && !keep_existing_marker => format!("{cause}. Se ha recuperado la base anterior.").into(),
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
    // El setup ya ha tomado el cerrojo del perfil. Este mutex también excluye
    // los comandos que crean un temporal de programación o cancelan el pendiente.
    let _lock = RESTORE_COMMAND.lock().map_err(err)?;
    let pending_is_new = dir.join(PENDING).try_exists().map_err(err)?
        && !dir.join(RESTORE_ERROR).try_exists().map_err(err)?;
    let override_marker = pending_is_new && dir.join(RESTORE_OVERRIDE).try_exists().map_err(err)?;
    let mut unresolved_marker = false;
    let failure = match read_in_progress(dir) {
        Ok(Some(previous)) => match rollback(dir, &previous) {
            Ok(()) if override_marker => {
                remove_if_present(&dir.join(RESTORE_OVERRIDE)).map_err(err)?;
                if remove_if_present(&dir.join(IN_PROGRESS)).map_err(err)? {
                    sync_directory(dir).map_err(err)?;
                }
                match apply_pending(dir, false) {
                    Ok(conn) => return Ok(conn),
                    Err(failure) => Some(failure),
                }
            }
            Ok(()) => Some(RestoreFailure {
                cause: "La restauración se interrumpió. Se ha recuperado el estado anterior del perfil.".into(),
                rollback_failed: false,
            }),
            Err(_) if override_marker => {
                unresolved_marker = true;
                match apply_pending(dir, true) {
                    Ok(conn) => return Ok(conn),
                    Err(failure) => Some(failure),
                }
            }
            Err(e) => return Err(format!("No se pudo revertir la restauración interrumpida: {e}")),
        },
        Err(_) if override_marker => {
            unresolved_marker = true;
            match apply_pending(dir, true) {
                Ok(conn) => return Ok(conn),
                Err(failure) => Some(failure),
            }
        }
        Err(e) => return Err(e),
        Ok(None) if pending_is_new => match apply_pending(dir, false) {
            Ok(conn) => return Ok(conn),
            Err(failure) => Some(failure),
        },
        Ok(None) => None,
    };
    if let Some(RestoreFailure { cause, rollback_failed }) = failure {
        crate::diag::warn("datos.restore", "falló la restauración", serde_json::json!({ "error": cause }));
        if remove_if_present(&dir.join(RESTORE_OVERRIDE)).map_err(err)? {
            sync_directory(dir).map_err(err)?;
        }
        if let Err(e) = save_restore_error(dir, &cause) {
            crate::diag::warn("datos.restore", "no se pudo guardar el aviso", serde_json::json!({ "error": e.to_string() }));
            if remove_if_present(&dir.join(PENDING)).map_err(err)? {
                sync_directory(dir).map_err(err)?;
            }
        }
        if rollback_failed || unresolved_marker { return Err(cause); }
        // Nunca dejar un marcador activo mientras se aceptan nuevas escrituras.
        // Un reinicio posterior podría aplicar de nuevo la copia anterior.
        if remove_if_present(&dir.join(IN_PROGRESS)).map_err(err)? {
            sync_directory(dir).map_err(err)?;
        }
    }
    let had_live_db = matches!(fs::symlink_metadata(dir.join(DB_FILE)), Ok(meta) if meta.is_file() && !is_link(&meta));
    let conn = db::open(&dir.join(DB_FILE)).map_err(err)?;
    if had_live_db {
        if let Err(e) = clean_delete_holdings(dir) {
            crate::diag::warn("datos.backup", "no se pudieron revisar los restos de borrado", serde_json::json!({ "error": e.to_string() }));
        }
    }
    Ok(conn)
}

pub(crate) fn should_restore(dir: &Path) -> CmdResult<bool> {
    Ok(dir.join(IN_PROGRESS).try_exists().map_err(err)?
        || (dir.join(PENDING).try_exists().map_err(err)? && !dir.join(RESTORE_ERROR).try_exists().map_err(err)?))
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
    let mut raw_backups = Vec::new();
    for entry in fs::read_dir(dir).map_err(err)? {
        let entry = entry.map_err(err)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !raw_backup_name(&name) { continue; }
        let path = entry.path();
        let meta = fs::symlink_metadata(&path).map_err(err)?;
        if !meta.is_dir() || is_link(&meta) { continue; }
        let size = raw_backup_files(&path).ok().map(|files| files.iter().map(|(_, size)| size).sum());
        raw_backups.push(BackupInfo { file: name, label: "raw".into(), size, modified: modified(&meta) });
    }
    raw_backups.sort_unstable_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.file.cmp(&b.file)));
    Ok(RestoreStatus { pending: exists, schema_version, error, raw_backups })
}

fn cancel_in(dir: &Path) -> CmdResult<RestoreStatus> {
    remove_if_present(&dir.join(RESTORE_OVERRIDE)).map_err(err)?;
    remove_if_present(&dir.join(PENDING)).map_err(err)?;
    remove_if_present(&dir.join(RESTORE_ERROR)).map_err(err)?;
    status_in(dir)
}

#[tauri::command]
pub async fn data_backups_list(app: AppHandle) -> CmdResult<Vec<BackupInfo>> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        list_in(&data_dir(&app)?)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn data_backup_create(app: AppHandle) -> CmdResult<Vec<BackupInfo>> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        let dir = data_dir(&app)?;
        create_in(&dir)?;
        list_in(&dir)
    }).await.map_err(err)?
}

fn export_in(dir: &Path, source: &Path, dest: &Path) -> CmdResult<()> {
    if inside_profile(dir, dest)? { return Err("Elige una carpeta fuera del perfil de Filigranas.".into()); }
    let tmp = dest.with_file_name(format!(".filigranas-export-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut input = fs::File::open(source).map_err(err)?;
        let mut output = fs::File::create_new(&tmp).map_err(err)?;
        io::copy(&mut input, &mut output).map_err(err)?;
        output.sync_all().map_err(err)?;
        drop(output);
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
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        let dir = data_dir(&app)?;
        let src = backup_path(&dir, &file)?;
        export_in(&dir, &src, Path::new(&dest))
    }).await.map_err(err)?
}

fn check_raw_backup_dir(path: &Path) -> CmdResult<()> {
    let meta = fs::symlink_metadata(path).map_err(err)?;
    if !meta.is_dir() || is_link(&meta) {
        return Err("El respaldo en bruto no es un directorio del perfil.".into());
    }
    Ok(())
}

fn raw_backup_files(path: &Path) -> CmdResult<Vec<(PathBuf, u64)>> {
    check_raw_backup_dir(path)?;
    let mut files = Vec::new();
    for entry in fs::read_dir(path).map_err(err)? {
        let entry = entry.map_err(err)?;
        let child = entry.path();
        let meta = fs::symlink_metadata(&child).map_err(err)?;
        if !meta.is_file() || is_link(&meta)
            || !std::iter::once(DB_FILE).chain(SIDECARS).any(|known| entry.file_name() == known)
        {
            return Err("El respaldo en bruto contiene archivos inesperados. No se ha borrado ningún archivo.".into());
        }
        files.push((child, meta.len()));
    }
    Ok(files)
}

fn delete_raw_backup(dir: &Path, path: &Path) -> CmdResult<()> {
    delete_raw_backup_with(dir, path, |file| fs::remove_file(file), |d| fs::remove_dir(d), |from, to| fs::rename(from, to))
}

fn delete_raw_backup_with(
    dir: &Path,
    path: &Path,
    mut remove_file: impl FnMut(&Path) -> io::Result<()>,
    mut remove_dir: impl FnMut(&Path) -> io::Result<()>,
    mut restore_moved: impl FnMut(&Path, &Path) -> io::Result<()>,
) -> CmdResult<()> {
    check_raw_backup_dir(path)?;
    // Aparta el directorio bajo un nombre nuevo antes de borrar sus hijos.
    // Volvemos a comprobar la entrada y su contenido tras el movimiento.
    let holding = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut private = builder;
        private.mode(0o700);
        private
    };
    builder.create(&holding).map_err(err)?;
    let moved = holding.join("respaldo");
    let result = (|| {
        fs::rename(path, &moved).map_err(err)?;
        let mut validated = false;
        let mut total_files = 0usize;
        let mut deleted_files = 0usize;
        let deletion = (|| {
            let files = raw_backup_files(&moved)?;
            validated = true;
            total_files = files.len();
            for (file, _) in files {
                remove_file(&file).map_err(err)?;
                deleted_files += 1;
            }
            remove_dir(&moved).map_err(err)
        })();
        if let Err(cause) = deletion {
            let state = if !validated {
                ""
            } else if deleted_files == 0 && total_files == 0 {
                " La carpeta del respaldo ya estaba vacía, pero no se pudo quitar."
            } else if deleted_files == 0 {
                " No se ha borrado ningún archivo del respaldo."
            } else if deleted_files < total_files {
                " El respaldo quedó incompleto porque parte de sus archivos ya se había borrado."
            } else {
                " Se borraron todos los archivos del respaldo, pero no se pudo quitar la carpeta vacía."
            };
            if matches!(fs::symlink_metadata(path), Err(e) if e.kind() == io::ErrorKind::NotFound)
                && restore_moved(&moved, path).is_ok()
            {
                return Err(format!("{cause}{state}"));
            }
            let holding_note = if validated {
                " Quedó apartado y Filigranas lo eliminará en un próximo inicio, cuando sea posible."
            } else {
                " Quedó apartado en la carpeta del perfil."
            };
            return Err(format!("{cause}{state}{holding_note}"));
        }
        Ok(())
    })();
    let _ = fs::remove_dir(&holding);
    result
}

fn delete_backup_in(dir: &Path, file: &str) -> CmdResult<()> {
    if file.is_empty() || file.contains(['/', '\\', ':']) || file.contains("..") {
        return Err("Nombre de copia de seguridad no válido.".into());
    }
    let dir = dir.canonicalize().map_err(err)?;
    let path = dir.join(file);
    match fs::symlink_metadata(dir.join(IN_PROGRESS)) {
        Ok(meta) if is_link(&meta) => return Err("El marcador de restauración es un enlace.".into()),
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(err(e)),
    }
    let previous = read_in_progress(&dir)
        .map_err(|e| format!("No se puede comprobar el respaldo de la restauración en curso. {e}"))?;
    if matches!(previous, Some(Previous::Snapshot(ref backup) | Previous::Raw(ref backup))
        if backup == &path || (cfg!(any(windows, target_os = "macos"))
            && backup.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.eq_ignore_ascii_case(file)))) {
        return Err("Esta copia es necesaria para recuperar una restauración interrumpida.".into());
    }
    // Un pendiente normal ya es una instantánea independiente, creada al programar.
    if raw_backup_name(file) {
        let mut exact = false;
        for entry in fs::read_dir(&dir).map_err(err)? {
            if entry.map_err(err)?.file_name() == file { exact = true; break; }
        }
        if !exact { return Err("Copia de seguridad desconocida".into()); }
        return delete_raw_backup(&dir, &path);
    }
    let backup = backup_path(&dir, file)?;
    let meta = fs::symlink_metadata(&backup).map_err(err)?;
    if !meta.is_file() || is_link(&meta) { return Err("La copia no es un archivo del perfil.".into()); }
    fs::remove_file(backup).map_err(err)
}

#[tauri::command]
pub async fn data_backup_delete(app: AppHandle, file: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        delete_backup_in(&data_dir(&app)?, &file)
    }).await.map_err(err)?
}

/// ¿Se quedaría el perfil sin ninguna copia restaurable al borrar `file`?
///
/// Solo cuenta como alternativa otra copia de `list_in` que supere `validate_source`, lo mismo
/// que se exige para restaurarla. Si no se puede comprobar, no cuenta. La elegida no se valida:
/// si fallara por estar ocupada, callar el aviso tranquilizaría sin base.
fn is_last_recoverable_in(dir: &Path, file: &str) -> CmdResult<bool> {
    // Un respaldo en bruto no se puede restaurar: borrarlo no quita ninguna opción de recuperación.
    if raw_backup_name(file) { return Ok(false); }
    backup_path(dir, file)?;
    // De la más reciente a la más antigua; termina en la primera que sirve.
    Ok(!list_in(dir)?.iter().any(|b| b.file != file && validate_source(&dir.join(&b.file)).is_ok()))
}

#[tauri::command]
pub async fn data_backup_is_last_recoverable(app: AppHandle, file: String) -> CmdResult<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = RESTORE_COMMAND.lock().map_err(err)?;
        is_last_recoverable_in(&data_dir(&app)?, &file)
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
        schedule_in(&dir, &source)?;
        status_in(&dir)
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
        assert_eq!(cancel_in(&dir).unwrap(), RestoreStatus { pending: false, schema_version: None, error: None, raw_backups: vec![] });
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
        let status = status_in(&dir).unwrap();
        assert!(!status.pending);
        assert_eq!(status.raw_backups[0].file, raw.file_name().to_string_lossy());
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
    fn damaged_database_and_live_wal_are_preserved_byte_for_byte() {
        let dir = perfil();
        let path = dir.join(DB_FILE);
        let conn = db::open(&path).unwrap();
        conn.execute_batch("CREATE TABLE damaged(value); INSERT INTO damaged VALUES ('base'); PRAGMA wal_checkpoint(TRUNCATE);").unwrap();
        let offset: i64 = conn.query_row(
            "SELECT (rootpage - 1) * (SELECT page_size FROM pragma_page_size) FROM sqlite_schema WHERE name='damaged'",
            [], |r| r.get(0),
        ).unwrap();
        conn.set_db_config(rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true).unwrap();
        db::set_setting(&conn, "marca", "solo-en-wal").unwrap();
        conn.close().unwrap();
        let mut bytes = fs::read(&path).unwrap();
        bytes[offset as usize] = 0;
        fs::write(&path, &bytes).unwrap();
        let wal = fs::read(dir.join(SIDECARS[0])).unwrap();
        let shm = fs::read(dir.join(SIDECARS[1])).unwrap();
        let Previous::Raw(raw) = preserve_previous(&dir).unwrap() else { panic!("falta la copia en bruto") };
        assert_eq!(fs::read(raw.join(SIDECARS[0])).unwrap(), wal);
        assert_eq!(fs::read(raw.join(SIDECARS[1])).unwrap(), shm);
        assert!(fs::read(raw.join(DB_FILE)).unwrap() == bytes);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn raw_rollback_copies_auxiliaries_only_after_replacing_the_database() {
        let dir = perfil();
        let raw = dir.join("raw");
        fs::create_dir(&raw).unwrap();
        fs::write(raw.join(DB_FILE), b"base original danada").unwrap();
        fs::write(raw.join(SIDECARS[0]), b"wal original").unwrap();
        let previous = Previous::Raw(raw.clone());
        let live = dir.join(DB_FILE);
        fs::remove_file(&live).unwrap();
        fs::create_dir(&live).unwrap(); // NTFS y Unix impiden sustituir este directorio por un archivo.
        assert!(rollback(&dir, &previous).is_err());
        assert!(!dir.join(SIDECARS[0]).exists());
        assert_eq!(fs::read(raw.join(SIDECARS[0])).unwrap(), b"wal original");
        fs::remove_dir(&live).unwrap();
        fs::write(&live, b"otra base").unwrap();
        rollback(&dir, &previous).unwrap();
        assert_eq!(fs::read(live).unwrap(), b"base original danada");
        assert_eq!(fs::read(dir.join(SIDECARS[0])).unwrap(), b"wal original");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn interrupted_restore_recovers_the_same_previous_snapshot_at_each_step() {
        for legacy in [false, true] {
            for step in 0..=4 {
                let dir = perfil();
                schedule_in(&dir, &dir.join(DB_FILE)).unwrap();
                db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "anterior al cambio").unwrap();
                let previous = preserve_previous(&dir).unwrap();
                if legacy {
                    fs::write(dir.join(IN_PROGRESS), serde_json::to_vec(&previous).unwrap()).unwrap();
                } else {
                    mark_in_progress(&dir, &previous).unwrap();
                }
                if step >= 1 {
                    for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
                }
                if step >= 2 { fs::copy(dir.join(PENDING), dir.join(DB_FILE)).unwrap(); }
                if step >= 3 { drop(db::open(&dir.join(DB_FILE)).unwrap()); }
                if step >= 4 { fs::remove_file(dir.join(PENDING)).unwrap(); }
                drop(open_profile(&dir).unwrap());
                assert_eq!(marca(&dir).as_deref(), Some("anterior al cambio"), "legacy={legacy} paso {step}");
                assert!(!should_restore(&dir).unwrap(), "legacy={legacy} paso {step}");
                assert!(status_in(&dir).unwrap().error.unwrap().contains("interrumpió"));
                fs::remove_dir_all(dir).unwrap();
            }
        }
    }

    #[test]
    fn deletion_accepts_only_one_exact_listed_copy_and_spares_profile_files() {
        let dir = perfil();
        create_in(&dir).unwrap();
        create_in(&dir).unwrap();
        let copies = list_in(&dir).unwrap();
        let chosen = &copies[0].file;
        let retained = dir.join(&copies[1].file);
        for name in [PENDING, RESTORE_ERROR, RESTORE_OVERRIDE, SIDECARS[0], SIDECARS[1], SIDECARS[2]] {
            fs::write(dir.join(name), b"conservar").unwrap();
        }
        let db_bytes = fs::read(dir.join(DB_FILE)).unwrap();
        for name in [DB_FILE, PENDING, IN_PROGRESS, RESTORE_ERROR, RESTORE_OVERRIDE, SIDECARS[0], SIDECARS[1], SIDECARS[2],
            "../copia", "sub/copia", "sub\\copia", "C:copia", "pre-restore-danada-no-es-uuid"] {
            assert!(delete_backup_in(&dir, name).is_err(), "{name}");
        }
        let impostor = dir.join("filigranas.db.manual-no-es-una-copia.sqlite3");
        fs::write(&impostor, b"conservar").unwrap();
        assert!(delete_backup_in(&dir, impostor.file_name().unwrap().to_str().unwrap()).is_err());
        assert!(impostor.is_file());
        delete_backup_in(&dir, chosen).unwrap();
        assert!(delete_backup_in(&dir, chosen).is_err());
        assert!(retained.is_file());
        assert_eq!(fs::read(dir.join(DB_FILE)).unwrap(), db_bytes);
        for name in [PENDING, RESTORE_ERROR, RESTORE_OVERRIDE, SIDECARS[0], SIDECARS[1], SIDECARS[2]] {
            assert_eq!(fs::read(dir.join(name)).unwrap(), b"conservar");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn last_recoverable_warning_ignores_copies_that_could_not_be_restored() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let chosen = list_in(&dir).unwrap().pop().unwrap().file;
        assert!(is_last_recoverable_in(&dir, &chosen).unwrap(), "es la única copia");

        create_in(&dir).unwrap();
        let other = list_in(&dir).unwrap().into_iter().find(|b| b.file != chosen).unwrap().file;
        assert!(!is_last_recoverable_in(&dir, &chosen).unwrap(), "queda otra que sirve");
        assert!(!is_last_recoverable_in(&dir, &other).unwrap());

        // Dañada, incompleta, recién reservada, de otra versión o de otra aplicación.
        let valid = fs::read(dir.join(&other)).unwrap();
        let mut damaged = valid.clone();
        for byte in &mut damaged[4096..] { *byte = 0xff; }
        for (case, bytes) in [("dañada", damaged), ("incompleta", valid[..valid.len() / 2].to_vec()), ("en curso", Vec::new())] {
            fs::write(dir.join(&other), bytes).unwrap();
            assert!(is_last_recoverable_in(&dir, &chosen).unwrap(), "{case}");
        }
        for sql in [format!("PRAGMA user_version={}", db::SCHEMA_VERSION + 1), "DROP TABLE settings".into()] {
            fs::write(dir.join(&other), &valid).unwrap();
            Connection::open(dir.join(&other)).unwrap().execute_batch(&sql).unwrap();
            assert!(is_last_recoverable_in(&dir, &chosen).unwrap(), "{sql}");
        }

        // Se decide con lo que hay ahora en el disco, no con una respuesta anterior.
        fs::write(dir.join(&other), &valid).unwrap();
        assert!(!is_last_recoverable_in(&dir, &chosen).unwrap());
        // Una elegida dañada no oculta que tampoco queda otra.
        fs::write(dir.join(&other), b"basura").unwrap();
        fs::write(dir.join(&chosen), b"basura").unwrap();
        assert!(is_last_recoverable_in(&dir, &chosen).unwrap());
        assert!(dir.join(&chosen).is_file() && dir.join(&other).is_file(), "comprobar no borra nada");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn last_recoverable_warning_counts_any_listed_label_but_not_raw_pending_or_set_aside() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let chosen = list_in(&dir).unwrap().pop().unwrap().file;
        let bytes = fs::read(dir.join(&chosen)).unwrap();
        // Contenido válido, pero en sitios desde los que no se puede elegir para restaurar.
        let raw = format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4());
        let holding = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4())).join("respaldo");
        fs::create_dir(dir.join(&raw)).unwrap();
        fs::create_dir_all(&holding).unwrap();
        for path in [dir.join(&raw).join(DB_FILE), holding.join(DB_FILE), dir.join(PENDING)] {
            fs::write(path, &bytes).unwrap();
        }
        assert!(is_last_recoverable_in(&dir, &chosen).unwrap());
        assert!(!is_last_recoverable_in(&dir, &raw).unwrap(), "un respaldo en bruto no es recuperable");
        for name in ["filigranas.db", "../copia", "filigranas.db.manual-desconocida.sqlite3"] {
            assert!(is_last_recoverable_in(&dir, name).is_err(), "{name}");
        }

        for label in ["manual", "pre-restore", "pre-v8", "pre-update"] {
            let other = dir.join(format!("{DB_FILE}.{label}-{}.sqlite3", uuid::Uuid::new_v4()));
            fs::write(&other, &bytes).unwrap();
            assert!(!is_last_recoverable_in(&dir, &chosen).unwrap(), "{label}");
            fs::remove_file(other).unwrap();
        }
        // La copia protegida por una restauración interrumpida sigue en la lista y se puede restaurar.
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        assert!(!is_last_recoverable_in(&dir, &chosen).unwrap(), "protegida");
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_copy_that_cannot_be_checked_does_not_count_as_an_alternative() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = perfil();
        create_in(&dir).unwrap();
        create_in(&dir).unwrap();
        let copies = list_in(&dir).unwrap();
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(dir.join(&copies[1].file)).unwrap();
        assert!(is_last_recoverable_in(&dir, &copies[0].file).unwrap());
        drop(held);
        assert!(!is_last_recoverable_in(&dir, &copies[0].file).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_source_of_a_pending_restore_can_be_deleted_without_invalidating_it() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let name = list_in(&dir).unwrap().pop().unwrap().file;
        schedule_in(&dir, &dir.join(&name)).unwrap();
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "vigente").unwrap();
        delete_backup_in(&dir, &name).unwrap();
        assert!(dir.join(PENDING).is_file());
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn interrupted_restore_protects_its_backup_and_invalid_markers_fail_closed() {
        let dir = perfil();
        let previous = preserve_previous(&dir).unwrap();
        let raw = dir.join(format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir(&raw).unwrap();
        fs::write(raw.join(DB_FILE), b"respaldo bruto").unwrap();
        let Previous::Snapshot(snapshot) = &previous else { panic!("falta la instantánea") };
        let file = snapshot.file_name().unwrap().to_str().unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        assert!(delete_backup_in(&dir, file).unwrap_err().contains("necesaria"));
        assert!(snapshot.exists());
        mark_in_progress(&dir, &Previous::Raw(raw.clone())).unwrap();
        assert!(delete_backup_in(&dir, raw.file_name().unwrap().to_str().unwrap()).unwrap_err().contains("necesaria"));
        assert!(raw.join(DB_FILE).exists());
        fs::write(dir.join(IN_PROGRESS), b"").unwrap();
        assert!(delete_backup_in(&dir, file).is_err());
        assert!(delete_backup_in(&dir, IN_PROGRESS).is_err());
        assert!(snapshot.exists() && dir.join(IN_PROGRESS).exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn valid_marker_keeps_protecting_its_backup_with_pending_or_after_cancel() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let manual = list_in(&dir).unwrap().pop().unwrap().file;
        let previous = preserve_previous(&dir).unwrap();
        let Previous::Snapshot(snapshot) = &previous else { panic!("falta la instantánea") };
        let protected = snapshot.file_name().unwrap().to_str().unwrap().to_owned();
        schedule_in(&dir, &dir.join(&manual)).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        assert!(dir.join(PENDING).is_file() && dir.join(IN_PROGRESS).is_file());
        assert!(delete_backup_in(&dir, &protected).unwrap_err().contains("necesaria"));
        assert!(snapshot.is_file());
        cancel_in(&dir).unwrap();
        assert!(!dir.join(PENDING).exists() && dir.join(IN_PROGRESS).is_file());
        assert!(delete_backup_in(&dir, &protected).unwrap_err().contains("necesaria"));
        assert!(snapshot.is_file());
        fs::remove_file(dir.join(IN_PROGRESS)).unwrap();
        delete_backup_in(&dir, &protected).unwrap();
        assert!(!snapshot.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restore_override_and_marker_keep_protected_backups_undeletable() {
        for use_raw in [false, true] {
            let dir = perfil();
            create_in(&dir).unwrap();
            let manual = list_in(&dir).unwrap().pop().unwrap().file;
            let (previous, protected_path, protected_name) = if use_raw {
                let name = format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4());
                let raw = dir.join(&name);
                fs::create_dir(&raw).unwrap();
                fs::write(raw.join(DB_FILE), b"respaldo bruto").unwrap();
                (Previous::Raw(raw.clone()), raw, name)
            } else {
                let previous = preserve_previous(&dir).unwrap();
                let Previous::Snapshot(ref snapshot) = previous else { panic!("falta la instantánea") };
                let name = snapshot.file_name().unwrap().to_str().unwrap().to_owned();
                let path = snapshot.clone();
                (previous, path, name)
            };
            mark_in_progress(&dir, &previous).unwrap();
            // Al programar otra copia con un marcador activo, #342 crea RESTORE_OVERRIDE y conserva IN_PROGRESS.
            schedule_in(&dir, &dir.join(&manual)).unwrap();
            assert!(dir.join(PENDING).is_file());
            assert!(dir.join(IN_PROGRESS).is_file());
            assert!(dir.join(RESTORE_OVERRIDE).is_file());
            assert!(delete_backup_in(&dir, RESTORE_OVERRIDE).is_err());
            assert!(delete_backup_in(&dir, &protected_name).unwrap_err().contains("necesaria"));
            assert!(protected_path.exists());
            assert!(dir.join(RESTORE_OVERRIDE).is_file());

            cancel_in(&dir).unwrap();
            assert!(!dir.join(PENDING).exists() && !dir.join(RESTORE_OVERRIDE).exists());
            assert!(dir.join(IN_PROGRESS).is_file());
            assert!(delete_backup_in(&dir, &protected_name).unwrap_err().contains("necesaria"));
            assert!(protected_path.exists());
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn raw_backup_partial_deletion_reports_incomplete_state() {
        let dir = perfil();
        let make_raw = |files: &[(&str, &[u8])]| {
            let name = format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4());
            let raw = dir.join(&name);
            fs::create_dir(&raw).unwrap();
            for (f, bytes) in files { fs::write(raw.join(f), bytes).unwrap(); }
            raw
        };
        let denied = || io::Error::new(io::ErrorKind::PermissionDenied, "permiso denegado");

        // 1. Fallo antes de borrar ningún archivo, devuelto a su sitio.
        let raw = make_raw(&[(DB_FILE, b"base"), (SIDECARS[0], b"wal")]);
        let err_before = delete_raw_backup_with(&dir, &raw, |_| Err(denied()), |d| fs::remove_dir(d), |a, b| fs::rename(a, b)).unwrap_err();
        assert!(err_before.contains("No se ha borrado ningún archivo"), "{err_before}");
        assert!(!err_before.contains("incompleto") && !err_before.contains("apartado"), "{err_before}");
        assert!(raw.join(DB_FILE).is_file() && raw.join(SIDECARS[0]).is_file());

        // 2. Fallo antes de borrar ningún archivo, sin poder devolverlo: avisa de limpieza en un próximo inicio, sin nombre interno.
        let err_apart = delete_raw_backup_with(&dir, &raw, |_| Err(denied()), |d| fs::remove_dir(d), |_, _| Err(denied())).unwrap_err();
        assert!(err_apart.contains("No se ha borrado ningún archivo"), "{err_apart}");
        assert!(err_apart.contains("en un próximo inicio, cuando sea posible") && !err_apart.contains(DELETE_HOLDING_PREFIX), "{err_apart}");
        clean_delete_holdings(&dir).unwrap();

        // 3. Fallo tras borrar parte de los archivos, devuelto a su sitio.
        let raw = make_raw(&[(DB_FILE, b"base"), (SIDECARS[0], b"wal")]);
        let mut calls = 0usize;
        let err_partial = delete_raw_backup_with(&dir, &raw, |file| {
            calls += 1;
            if calls == 1 { fs::remove_file(file) } else { Err(denied()) }
        }, |d| fs::remove_dir(d), |a, b| fs::rename(a, b)).unwrap_err();
        assert!(err_partial.contains("incompleto") && !err_partial.contains("todos los archivos"), "{err_partial}");
        assert!(raw.is_dir() && fs::read_dir(&raw).unwrap().count() == 1);
        fs::remove_dir_all(&raw).unwrap();

        // 4. B1: todos los archivos borrados y falla quitar la carpeta vacía (devuelta y apartada).
        let raw = make_raw(&[(DB_FILE, b"base"), (SIDECARS[0], b"wal")]);
        let err_empty_returned = delete_raw_backup_with(&dir, &raw, |f| fs::remove_file(f), |_| Err(denied()), |a, b| fs::rename(a, b)).unwrap_err();
        assert!(err_empty_returned.contains("todos los archivos") && err_empty_returned.contains("carpeta vacía"), "{err_empty_returned}");
        assert!(!err_empty_returned.contains("parte") && !err_empty_returned.contains("incompleto"), "{err_empty_returned}");
        assert!(raw.is_dir() && fs::read_dir(&raw).unwrap().count() == 0);

        // 5. Carpeta ya vacía y falla quitarla, devuelta a su sitio.
        let err_already_empty = delete_raw_backup_with(&dir, &raw, |f| fs::remove_file(f), |_| Err(denied()), |a, b| fs::rename(a, b)).unwrap_err();
        assert!(err_already_empty.contains("ya estaba vacía") && !err_already_empty.contains("parte"), "{err_already_empty}");
        fs::remove_dir(&raw).unwrap();

        // 6. B1 + M1: todos borrados, falla remove_dir y no se puede devolver.
        let raw = make_raw(&[(DB_FILE, b"base"), (SIDECARS[0], b"wal")]);
        let err_empty_apart = delete_raw_backup_with(&dir, &raw, |f| fs::remove_file(f), |_| Err(denied()), |_, _| Err(denied())).unwrap_err();
        assert!(err_empty_apart.contains("todos los archivos") && err_empty_apart.contains("en un próximo inicio, cuando sea posible"), "{err_empty_apart}");
        assert!(!err_empty_apart.contains("parte") && !err_empty_apart.contains(DELETE_HOLDING_PREFIX), "{err_empty_apart}");
        clean_delete_holdings(&dir).unwrap();

        // 7. Contenido inesperado y no se puede devolver -> NO promete borrado en un próximo inicio.
        let raw = make_raw(&[(DB_FILE, b"base"), ("ajeno", b"dato")]);
        let err_unexpected_apart = delete_raw_backup_with(&dir, &raw, |f| fs::remove_file(f), |d| fs::remove_dir(d), |_, _| Err(denied())).unwrap_err();
        assert!(err_unexpected_apart.contains("inesperados") && err_unexpected_apart.contains("apartado en la carpeta del perfil"), "{err_unexpected_apart}");
        assert!(!err_unexpected_apart.contains("próximo inicio") && !err_unexpected_apart.contains(DELETE_HOLDING_PREFIX), "{err_unexpected_apart}");

        // 8. Sin base vigente y no se puede devolver -> usa la misma frase condicionada a cuando sea posible.
        let raw = make_raw(&[(DB_FILE, b"base")]);
        fs::remove_file(dir.join(DB_FILE)).unwrap();
        let err_no_db_apart = delete_raw_backup_with(&dir, &raw, |_| Err(denied()), |d| fs::remove_dir(d), |_, _| Err(denied())).unwrap_err();
        assert!(err_no_db_apart.contains("en un próximo inicio, cuando sea posible"), "{err_no_db_apart}");
        assert!(!err_no_db_apart.contains(DELETE_HOLDING_PREFIX), "{err_no_db_apart}");

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn clean_delete_holdings_removes_only_verified_orphans() {
        let dir = perfil();
        let outside = perfil();

        let empty_orphan = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir(&empty_orphan).unwrap();

        let valid_orphan = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(valid_orphan.join("respaldo")).unwrap();
        fs::write(valid_orphan.join("respaldo").join(DB_FILE), b"base").unwrap();
        fs::write(valid_orphan.join("respaldo").join(SIDECARS[0]), b"wal").unwrap();

        let unexpected_inner = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(unexpected_inner.join("respaldo")).unwrap();
        fs::write(unexpected_inner.join("respaldo").join(DB_FILE), b"base").unwrap();
        fs::write(unexpected_inner.join("respaldo").join("ajeno"), b"conservar").unwrap();

        let unexpected_child = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(unexpected_child.join("otro")).unwrap();

        let bad_name = dir.join(format!("{DELETE_HOLDING_PREFIX}no-es-uuid"));
        fs::create_dir(&bad_name).unwrap();

        let link_orphan = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, &link_orphan).unwrap();
        #[cfg(windows)]
        {
            let res = crate::cli::command("cmd.exe")
                .args(["/d", "/c", "mklink", "/J"]).arg(&link_orphan).arg(&outside).output().unwrap();
            assert!(res.status.success());
        }

        // M3: directorio real de primer nivel con `respaldo` como enlace/junction hacia otro perfil.
        let linked_respaldo_holder = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir(&linked_respaldo_holder).unwrap();
        let linked_respaldo = linked_respaldo_holder.join("respaldo");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, &linked_respaldo).unwrap();
        #[cfg(windows)]
        {
            let res = crate::cli::command("cmd.exe")
                .args(["/d", "/c", "mklink", "/J"]).arg(&linked_respaldo).arg(&outside).output().unwrap();
            assert!(res.status.success());
        }

        // Con un marcador activo no se toca ningún resto.
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        clean_delete_holdings(&dir).unwrap();
        assert!(empty_orphan.exists() && valid_orphan.exists());
        fs::remove_file(dir.join(IN_PROGRESS)).unwrap();

        // Al abrir el perfil sin marcador activo se limpian solo los restos verificados.
        drop(open_profile(&dir).unwrap());
        assert!(!empty_orphan.exists());
        assert!(!valid_orphan.exists());
        assert_eq!(fs::read(unexpected_inner.join("respaldo").join("ajeno")).unwrap(), b"conservar");
        assert!(unexpected_child.join("otro").is_dir());
        assert!(bad_name.is_dir());
        assert!(linked_respaldo_holder.is_dir() && fs::symlink_metadata(&linked_respaldo).is_ok());
        assert_eq!(marca(&outside).as_deref(), Some("original"));

        #[cfg(unix)]
        {
            fs::remove_file(&link_orphan).unwrap();
            fs::remove_file(&linked_respaldo).unwrap();
        }
        #[cfg(windows)]
        {
            fs::remove_dir(&link_orphan).unwrap();
            fs::remove_dir(&linked_respaldo).unwrap();
        }
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn clean_delete_holdings_waits_for_valid_live_db_and_runs_after_apply_pending() {
        // M2: con base vigente dañada, los restos se conservan en sucesivas aperturas fallidas.
        let dir = perfil();
        let orphan = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(orphan.join("respaldo")).unwrap();
        fs::write(orphan.join("respaldo").join(DB_FILE), b"base").unwrap();
        fs::write(dir.join(DB_FILE), b"base corrupta").unwrap();
        assert!(open_profile(&dir).is_err());
        assert!(orphan.join("respaldo").join(DB_FILE).is_file());
        assert!(open_profile(&dir).is_err());
        assert!(orphan.join("respaldo").join(DB_FILE).is_file());
        fs::remove_dir_all(dir).unwrap();

        // M2 + M3: sin base vigente, ni clean_delete_holdings ni open_profile eliminan los restos.
        let dir = perfil();
        let orphan = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(orphan.join("respaldo")).unwrap();
        fs::write(orphan.join("respaldo").join(DB_FILE), b"base").unwrap();
        fs::remove_file(dir.join(DB_FILE)).unwrap();
        clean_delete_holdings(&dir).unwrap();
        assert!(orphan.join("respaldo").join(DB_FILE).is_file());
        drop(open_profile(&dir).unwrap());
        assert!(orphan.join("respaldo").join(DB_FILE).is_file());
        fs::remove_dir_all(dir).unwrap();

        // M3: tras aplicar una restauración pendiente con éxito (apply_pending), se limpian los restos verificados.
        let dir = perfil();
        schedule_in(&dir, &dir.join(DB_FILE)).unwrap();
        let orphan = dir.join(format!("{DELETE_HOLDING_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(orphan.join("respaldo")).unwrap();
        fs::write(orphan.join("respaldo").join(DB_FILE), b"base").unwrap();
        drop(open_profile(&dir).unwrap());
        assert!(!orphan.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn raw_backup_rejects_an_unexpected_child_before_deleting_any_file() {
        let dir = perfil();
        let name = format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4());
        let raw = dir.join(&name);
        fs::create_dir(&raw).unwrap();
        fs::write(raw.join(DB_FILE), b"base").unwrap();
        fs::write(raw.join(SIDECARS[0]), b"wal").unwrap();
        let unexpected = raw.join("otro");
        fs::write(&unexpected, b"ajeno").unwrap();
        assert!(delete_backup_in(&dir, &name).unwrap_err().contains("inesperados"));
        assert_eq!(fs::read(raw.join(DB_FILE)).unwrap(), b"base");
        assert_eq!(fs::read(raw.join(SIDECARS[0])).unwrap(), b"wal");
        assert_eq!(fs::read(&unexpected).unwrap(), b"ajeno");
        fs::remove_file(unexpected).unwrap();
        let state = status_in(&dir).unwrap();
        assert_eq!(state.raw_backups[0].size, Some(7));
        delete_backup_in(&dir, &name).unwrap();
        assert!(!raw.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn deletion_refuses_links_for_the_backup_folder_and_its_children() {
        use std::os::unix::fs::symlink;
        let dir = perfil();
        let outside = perfil();
        let name = format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4());
        let raw = dir.join(&name);
        symlink(&outside, &raw).unwrap();
        assert!(delete_backup_in(&dir, &name).is_err());
        fs::remove_file(&raw).unwrap();
        fs::create_dir(&raw).unwrap();
        symlink(outside.join(DB_FILE), raw.join(DB_FILE)).unwrap();
        assert!(delete_backup_in(&dir, &name).is_err());
        let fake = format!("filigranas.db.manual-{}.sqlite3", uuid::Uuid::new_v4());
        symlink(outside.join(DB_FILE), dir.join(&fake)).unwrap();
        assert!(delete_backup_in(&dir, &fake).is_err());
        assert_eq!(marca(&outside).as_deref(), Some("original"));
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn deletion_refuses_a_junction_to_another_profile() {
        let dir = perfil();
        let outside = perfil();
        let name = format!("{RAW_BACKUP_PREFIX}{}", uuid::Uuid::new_v4());
        let junction = dir.join(&name);
        let result = crate::cli::command("cmd.exe")
            .args(["/d", "/c", "mklink", "/J"]).arg(&junction).arg(&outside).output().unwrap();
        assert!(result.status.success(), "no se pudo crear la junction temporal");
        assert!(delete_backup_in(&dir, &name).is_err());
        assert_eq!(marca(&outside).as_deref(), Some("original"));
        fs::remove_dir(&junction).unwrap();
        fs::create_dir(&junction).unwrap();
        let child_junction = junction.join(DB_FILE);
        let child_result = crate::cli::command("cmd.exe")
            .args(["/d", "/c", "mklink", "/J"]).arg(&child_junction).arg(&outside).output().unwrap();
        assert!(child_result.status.success(), "no se pudo crear la junction hija temporal");
        assert!(delete_backup_in(&dir, &name).is_err());
        assert_eq!(marca(&outside).as_deref(), Some("original"));
        fs::remove_dir(&child_junction).unwrap();
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn cleanup_removes_only_exact_temporaries_with_expected_contents() {
        let dir = perfil();
        let id = uuid::Uuid::new_v4();
        let raw = dir.join(format!("{RAW_TEMP_PREFIX}{id}"));
        let pending_tmp = dir.join(format!("{PENDING}.{id}"));
        let unexpected = dir.join(format!("{RAW_TEMP_PREFIX}{}", uuid::Uuid::new_v4()));
        for folder in [&raw, &unexpected] { fs::create_dir(folder).unwrap(); }
        fs::write(raw.join(DB_FILE), b"base temporal").unwrap();
        fs::write(raw.join(SIDECARS[0]), b"wal temporal").unwrap();
        fs::write(&pending_tmp, b"pendiente temporal").unwrap();
        fs::write(unexpected.join(DB_FILE), b"base temporal").unwrap();
        fs::write(unexpected.join("ajeno"), b"ajeno").unwrap();
        let backups = [
            format!("filigranas.db.pre-restore-{id}.sqlite3"),
            format!("filigranas.db.manual-{id}.sqlite3"),
            format!("filigranas.db.pre-v8-{id}.sqlite3"),
            format!("{PENDING}.{id}.tmp"),
            format!("{RAW_TEMP_PREFIX}no-es-uuid"),
            PENDING.into(),
            RESTORE_ERROR.into(),
        ];
        for name in backups.iter().map(String::as_str).chain(SIDECARS) {
            fs::write(dir.join(name), b"conservar").unwrap();
        }
        let damaged = dir.join(format!("pre-restore-danada-{id}"));
        fs::create_dir(&damaged).unwrap();
        fs::write(damaged.join(DB_FILE), b"conservar").unwrap();
        let live = fs::read(dir.join(DB_FILE)).unwrap();
        #[cfg(unix)]
        {
            let link = dir.join(format!("{RAW_TEMP_PREFIX}{}", uuid::Uuid::new_v4()));
            std::os::unix::fs::symlink(&damaged, &link).unwrap();
            clean_restore_temps(&dir).unwrap();
            assert!(fs::symlink_metadata(link).unwrap().file_type().is_symlink());
        }
        clean_restore_temps(&dir).unwrap();
        assert!(!pending_tmp.exists());
        assert!(!raw.exists());
        assert_eq!(fs::read(unexpected.join(DB_FILE)).unwrap(), b"base temporal");
        assert_eq!(fs::read(unexpected.join("ajeno")).unwrap(), b"ajeno");
        assert_eq!(fs::read(damaged.join(DB_FILE)).unwrap(), b"conservar");
        assert_eq!(fs::read(dir.join(DB_FILE)).unwrap(), live);
        for name in backups.iter().map(String::as_str).chain(SIDECARS) {
            assert_eq!(fs::read(dir.join(name)).unwrap(), b"conservar");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cleanup_keeps_temporaries_with_a_legacy_marker_or_without_a_live_database() {
        let dir = perfil();
        let raw = dir.join(format!("{RAW_TEMP_PREFIX}{}", uuid::Uuid::new_v4()));
        fs::create_dir(&raw).unwrap();
        fs::write(raw.join(DB_FILE), b"copia interrumpida").unwrap();
        let marker = serde_json::to_vec(&Previous::Raw(raw.clone())).unwrap();
        fs::write(dir.join(IN_PROGRESS), &marker).unwrap();
        clean_restore_temps(&dir).unwrap();
        assert!(raw.exists());
        assert_eq!(fs::read(dir.join(IN_PROGRESS)).unwrap(), marker);
        fs::remove_file(dir.join(IN_PROGRESS)).unwrap();
        fs::remove_file(dir.join(DB_FILE)).unwrap();
        clean_restore_temps(&dir).unwrap();
        assert!(raw.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn locked_temporary_does_not_prevent_applying_a_restore() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = perfil();
        schedule_in(&dir, &dir.join(DB_FILE)).unwrap();
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "vigente").unwrap();
        let path = dir.join(format!("{PENDING}.{}", uuid::Uuid::new_v4()));
        let locked = fs::OpenOptions::new().write(true).create_new(true).share_mode(0).open(&path).unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        drop(locked);
        assert!(path.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unreadable_marker_can_be_superseded_by_a_new_selection() {
        for bytes in [b"".as_slice(), b"no es JSON", b"\xff", br#"{"Snapshot":"../filigranas.db"}"#] {
            let dir = perfil();
            fs::write(dir.join(IN_PROGRESS), bytes).unwrap();
            assert!(open_profile(&dir).is_err());
            schedule_in(&dir, &dir.join(DB_FILE)).unwrap();
            drop(open_profile(&dir).unwrap());
            assert!(!should_restore(&dir).unwrap());
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn missing_marker_backup_leaves_sidecars_and_allows_a_new_selection() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let source = dir.join(&list_in(&dir).unwrap()[0].file);
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        let Previous::Snapshot(path) = previous else { panic!("falta la instantánea") };
        fs::remove_file(path).unwrap();
        let wal = dir.join(SIDECARS[0]);
        fs::write(&wal, b"wal vigente").unwrap();
        assert!(open_profile(&dir).is_err());
        assert_eq!(fs::read(&wal).unwrap(), b"wal vigente");
        fs::remove_file(wal).unwrap();
        schedule_in(&dir, &source).unwrap();
        drop(open_profile(&dir).unwrap());
        assert!(!should_restore(&dir).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn moving_the_profile_keeps_new_and_legacy_markers_usable() {
        for legacy in [true, false] {
            let dir = perfil();
            let previous = preserve_previous(&dir).unwrap();
            if legacy {
                fs::write(dir.join(IN_PROGRESS), serde_json::to_vec(&previous).unwrap()).unwrap();
            } else {
                mark_in_progress(&dir, &previous).unwrap();
                let Previous::Snapshot(path) = &previous else { panic!("falta la instantánea") };
                let marker: serde_json::Value = serde_json::from_slice(&fs::read(dir.join(IN_PROGRESS)).unwrap()).unwrap();
                assert_eq!(marker["Snapshot"], path.file_name().unwrap().to_str().unwrap());
            }
            db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "interrumpida").unwrap();
            let moved = dir.with_extension("movido");
            fs::rename(&dir, &moved).unwrap();
            drop(open_profile(&moved).unwrap());
            assert_eq!(marca(&moved).as_deref(), Some("original"));
            fs::remove_dir_all(moved).unwrap();
        }
    }

    #[test]
    fn new_selection_is_applied_and_preserves_the_current_database() {
        // Con marcador válido: primero revierte a la base anterior y luego aplica la nueva copia.
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
        create_in(&dir).unwrap();
        let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
            let conn = read_source(&dir.join(&b.file)).unwrap();
            db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
        }).unwrap().file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "respaldo anterior").unwrap();
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
        fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();
        schedule_in(&dir, &copy_b).unwrap();
        assert!(dir.join(IN_PROGRESS).exists(), "el marcador válido se conserva hasta aplicar la nueva copia");
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        let backups = list_in(&dir).unwrap();
        assert!(backups.iter().filter(|b| b.label == "pre-restore").any(|b| {
            let conn = read_source(&dir.join(&b.file)).unwrap();
            db::get_setting(&conn, "marca").unwrap().as_deref() == Some("respaldo anterior")
        }));
        fs::remove_dir_all(dir).unwrap();

        // Con marcador inválido (sin vuelta atrás posible): preserva la base vigente antes de sustituirla.
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "base vigente").unwrap();
        fs::write(dir.join(IN_PROGRESS), b"no es JSON").unwrap();
        schedule_in(&dir, &copy_b).unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        let backups = list_in(&dir).unwrap();
        assert!(backups.iter().filter(|b| b.label == "pre-restore").any(|b| {
            let conn = read_source(&dir.join(&b.file)).unwrap();
            db::get_setting(&conn, "marca").unwrap().as_deref() == Some("base vigente")
        }));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cancelling_a_new_selection_keeps_the_valid_marker_and_recovers_previous() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
        create_in(&dir).unwrap();
        let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
            let conn = read_source(&dir.join(&b.file)).unwrap();
            db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
        }).unwrap().file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "trabajo anterior").unwrap();
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
        fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();

        schedule_in(&dir, &copy_b).unwrap();
        assert!(dir.join(IN_PROGRESS).exists());
        cancel_in(&dir).unwrap();
        assert!(dir.join(IN_PROGRESS).exists());

        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("trabajo anterior"));
        assert!(status_in(&dir).unwrap().error.unwrap().contains("interrumpió"));
        assert!(!should_restore(&dir).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn unreadable_marker_stays_blocked_when_new_selection_is_cancelled_or_fails() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_c = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
        fs::write(dir.join(IN_PROGRESS), b"").unwrap();

        schedule_in(&dir, &copy_c).unwrap();
        cancel_in(&dir).unwrap();
        assert!(open_profile(&dir).is_err(), "cancelar no debe abrir con un marcador inválido");
        assert!(open_profile(&dir).is_err(), "el segundo arranque tras cancelar tampoco debe abrir");

        // Caso B2-2: marcador inválido + copia B que falla al migrar -> 1.er, 2.º y 3.er arranque bloqueados.
        let unmigratable = dir.join("no-migra.sqlite3");
        Connection::open(&unmigratable).unwrap().execute_batch(
            "CREATE TABLE settings(key, value); PRAGMA user_version=1;",
        ).unwrap();
        schedule_in(&dir, &unmigratable).unwrap();
        assert!(open_profile(&dir).is_err(), "1.er arranque: si B falla al migrar con marcador inválido, no debe abrir");
        assert_eq!(fs::read(dir.join(IN_PROGRESS)).unwrap(), b"", "el marcador inválido no debe sustituirse por uno válido hacia A");
        let err_msg = status_in(&dir).unwrap().error.unwrap();
        assert!(!err_msg.contains("Se ha recuperado"), "no debe presentar A como estado recuperado: {err_msg}");
        assert!(open_profile(&dir).is_err(), "2.º arranque: no debe abrir A");
        cancel_in(&dir).unwrap();
        assert!(open_profile(&dir).is_err(), "3.er arranque (tras cancelar): tampoco debe abrir A");

        // Salida desde la pantalla de recuperación eligiendo otra copia válida C.
        schedule_in(&dir, &copy_c).unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(!should_restore(&dir).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn unreadable_marker_with_locked_db_stays_blocked_on_subsequent_startups() {
        use std::os::windows::fs::OpenOptionsExt;
        // Caso B2-1: marcador vacío + otro programa bloquea el rename (share_mode 3) -> 1.er, 2.º y 3.er arranque bloqueados.
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
        fs::write(dir.join(IN_PROGRESS), b"").unwrap();

        let locked = fs::OpenOptions::new().read(true).share_mode(3).open(dir.join(DB_FILE)).unwrap();
        schedule_in(&dir, &copy_b).unwrap();
        assert!(open_profile(&dir).is_err(), "1.er arranque: bloqueado en el rename");
        assert_eq!(fs::read(dir.join(IN_PROGRESS)).unwrap(), b"", "el marcador vacío no debe sustituirse por uno válido hacia A");
        assert!(status_in(&dir).unwrap().error.is_some());
        drop(locked);

        assert!(open_profile(&dir).is_err(), "2.º arranque (sin bloqueo): no debe abrir A");
        cancel_in(&dir).unwrap();
        assert!(open_profile(&dir).is_err(), "3.er arranque (tras cancelar): no debe abrir A");

        // Salida desde recuperación eligiendo otra copia válida.
        schedule_in(&dir, &copy_b).unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(!should_restore(&dir).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn valid_marker_with_blocked_backup_and_unmigratable_copy_recovers_original() {
        // Caso B2-3: marcador válido con su respaldo bloqueado/inaccesible + B falla al migrar.
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_c = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
        create_in(&dir).unwrap();
        let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
            let conn = read_source(&dir.join(&b.file)).unwrap();
            db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
        }).unwrap().file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "trabajo anterior").unwrap();
        let previous = preserve_previous(&dir).unwrap();
        let Previous::Snapshot(ref prev_path) = previous else { panic!("falta la instantánea") };
        mark_in_progress(&dir, &previous).unwrap();
        let original_marker = fs::read(dir.join(IN_PROGRESS)).unwrap();
        for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
        fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();

        let unmigratable = dir.join("no-migra.sqlite3");
        Connection::open(&unmigratable).unwrap().execute_batch(
            "CREATE TABLE settings(key, value); PRAGMA user_version=1;",
        ).unwrap();

        // Bloquea el respaldo del marcador (en Windows con share_mode(0); en Unix moviéndolo temporalmente).
        #[cfg(windows)]
        let _guard = {
            use std::os::windows::fs::OpenOptionsExt;
            fs::OpenOptions::new().read(true).share_mode(0).open(prev_path).unwrap()
        };
        #[cfg(not(windows))]
        let backup_aside = {
            let aside = dir.join("respaldo-apartado.tmp");
            fs::rename(prev_path, &aside).unwrap();
            aside
        };

        schedule_in(&dir, &unmigratable).unwrap();
        assert!(open_profile(&dir).is_err(), "1.er arranque: B falla al migrar y el respaldo anterior está bloqueado");
        assert_eq!(fs::read(dir.join(IN_PROGRESS)).unwrap(), original_marker, "el marcador debe seguir apuntando al trabajo anterior");
        assert!(!status_in(&dir).unwrap().error.unwrap().contains("Se ha recuperado"));
        assert!(open_profile(&dir).is_err(), "2.º arranque (respaldo aún bloqueado): no debe abrir A");

        // Se libera el respaldo: el 3.er arranque recupera el trabajo anterior, no A.
        #[cfg(windows)]
        drop(_guard);
        #[cfg(not(windows))]
        fs::rename(&backup_aside, prev_path).unwrap();

        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("trabajo anterior"), "3.er arranque: debe recuperar el trabajo anterior");
        assert!(status_in(&dir).unwrap().error.unwrap().contains("interrumpió"));
        assert!(!should_restore(&dir).unwrap());

        // También se puede salir desde recuperación eligiendo C mientras el respaldo siga bloqueado.
        mark_in_progress(&dir, &previous).unwrap();
        for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
        fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();
        #[cfg(windows)]
        let _guard2 = {
            use std::os::windows::fs::OpenOptionsExt;
            fs::OpenOptions::new().read(true).share_mode(0).open(prev_path).unwrap()
        };
        #[cfg(not(windows))]
        let backup_aside2 = {
            let aside = dir.join("respaldo-apartado-2.tmp");
            fs::rename(prev_path, &aside).unwrap();
            aside
        };
        schedule_in(&dir, &copy_c).unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(!should_restore(&dir).unwrap());
        #[cfg(windows)]
        drop(_guard2);
        #[cfg(not(windows))]
        let _ = fs::remove_file(backup_aside2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cuts_during_override_substitution_never_open_half_restored_database() {
        // Comprueba cómo responde `open_profile` (en 1.er y 2.º arranque) a cada estado
        // intermedio en disco del orden de limpieza con `restore-override` (válido e inválido).
        // Que `apply_pending` conserve el marcador sin resolver hasta abrir B se prueba en los tests de B2.
        for valid_marker in [false, true] {
            for cut in 0..=4 {
                let dir = perfil();
                create_in(&dir).unwrap();
                let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
                db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
                create_in(&dir).unwrap();
                let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
                    let conn = read_source(&dir.join(&b.file)).unwrap();
                    db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
                }).unwrap().file);
                db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "trabajo anterior").unwrap();
                let previous = preserve_previous(&dir).unwrap();
                if valid_marker {
                    mark_in_progress(&dir, &previous).unwrap();
                } else {
                    fs::write(dir.join(IN_PROGRESS), b"").unwrap();
                }
                for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
                fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();

                schedule_in(&dir, &copy_b).unwrap();
                match cut {
                    // 0: corte antes de crear restore-override
                    0 => { remove_if_present(&dir.join(RESTORE_OVERRIDE)).unwrap(); }
                    // 1: corte tras preserve_previous, antes de rename
                    1 => { let _ = preserve_previous(&dir).unwrap(); }
                    // 2: corte tras sustituir DB por B y abrirla, antes de retirar pending
                    2 => {
                        fs::copy(dir.join(PENDING), dir.join(DB_FILE)).unwrap();
                        drop(db::open(&dir.join(DB_FILE)).unwrap());
                    }
                    // 3: corte tras retirar pending, antes de retirar marcador y restore-override
                    3 => {
                        fs::copy(dir.join(PENDING), dir.join(DB_FILE)).unwrap();
                        drop(db::open(&dir.join(DB_FILE)).unwrap());
                        remove_if_present(&dir.join(PENDING)).unwrap();
                    }
                    // 4: corte tras retirar pending y marcador, con restore-override huérfano
                    4 => {
                        fs::copy(dir.join(PENDING), dir.join(DB_FILE)).unwrap();
                        drop(db::open(&dir.join(DB_FILE)).unwrap());
                        remove_if_present(&dir.join(PENDING)).unwrap();
                        remove_if_present(&dir.join(IN_PROGRESS)).unwrap();
                    }
                    _ => unreachable!(),
                }

                let first = open_profile(&dir);
                match (valid_marker, cut) {
                    (false, 0) | (false, 3) => {
                        assert!(first.is_err(), "valid={valid_marker} cut={cut}: 1.er arranque debe seguir bloqueado");
                        assert!(open_profile(&dir).is_err(), "valid={valid_marker} cut={cut}: 2.º arranque también bloqueado");
                        // Salida desde recuperación
                        schedule_in(&dir, &copy_b).unwrap();
                        drop(open_profile(&dir).unwrap());
                        assert_eq!(marca(&dir).as_deref(), Some("original"));
                    }
                    (true, 0) | (true, 3) => {
                        drop(first.unwrap());
                        assert_eq!(marca(&dir).as_deref(), Some("trabajo anterior"), "valid={valid_marker} cut={cut}: 1.er arranque recupera trabajo anterior");
                        drop(open_profile(&dir).unwrap());
                        assert_eq!(marca(&dir).as_deref(), Some("trabajo anterior"), "valid={valid_marker} cut={cut}: 2.º arranque mantiene trabajo anterior");
                    }
                    (_, 1) | (_, 2) | (_, 4) => {
                        drop(first.unwrap());
                        assert_eq!(marca(&dir).as_deref(), Some("original"), "valid={valid_marker} cut={cut}: 1.er arranque abre B");
                        drop(open_profile(&dir).unwrap());
                        assert_eq!(marca(&dir).as_deref(), Some("original"), "valid={valid_marker} cut={cut}: 2.º arranque mantiene B");
                    }
                    _ => unreachable!(),
                }
                fs::remove_dir_all(dir).unwrap();
            }
        }
    }

    #[test]
    fn failed_override_cleanup_after_confirmation_keeps_new_copy_and_orphan_is_harmless() {
        // Multiplataforma: un directorio en lugar de `restore-override` hace fallar `remove_file`
        // justo después de retirar `pending` y el marcador (B3).
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
        create_in(&dir).unwrap();
        let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
            let conn = read_source(&dir.join(&b.file)).unwrap();
            db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
        }).unwrap().file);
        fs::write(dir.join(IN_PROGRESS), b"").unwrap();
        for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
        fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();

        schedule_in(&dir, &copy_b).unwrap();
        let flag = dir.join(RESTORE_OVERRIDE);
        fs::remove_file(&flag).unwrap();
        fs::create_dir(&flag).unwrap();

        // 1.er arranque: B queda confirmada y abre pese al fallo al retirar `restore-override`.
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(!dir.join(PENDING).exists());
        assert!(!dir.join(IN_PROGRESS).exists());
        assert!(status_in(&dir).unwrap().error.is_none());

        // 2.º arranque con `restore-override` huérfano: sigue abriendo B sin falso error.
        fs::remove_dir(&flag).unwrap();
        fs::write(&flag, b"").unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(status_in(&dir).unwrap().error.is_none());
        assert!(!should_restore(&dir).unwrap());

        // Una restauración posterior retira el `restore-override` huérfano y se aplica con normalidad.
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "despues de B").unwrap();
        schedule_in(&dir, &copy_a).unwrap();
        assert!(!flag.exists(), "programar una copia posterior debe retirar el restore-override huérfano");
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("copia A"));
        assert!(status_in(&dir).unwrap().error.is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn locked_override_after_confirmation_opens_new_copy_across_startups() {
        use std::os::windows::fs::OpenOptionsExt;
        // Reproducción real en Windows de B3: `restore-override` retenido con share_mode(3)
        // tanto con marcador vacío como con marcador válido cuyo respaldo está bloqueado.
        for valid_marker in [false, true] {
            let dir = perfil();
            create_in(&dir).unwrap();
            let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
            db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
            create_in(&dir).unwrap();
            let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
                let conn = read_source(&dir.join(&b.file)).unwrap();
                db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
            }).unwrap().file);
            db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "trabajo anterior").unwrap();
            let previous = preserve_previous(&dir).unwrap();
            let Previous::Snapshot(ref prev_path) = previous else { panic!("falta la instantánea") };
            if valid_marker {
                mark_in_progress(&dir, &previous).unwrap();
            } else {
                fs::write(dir.join(IN_PROGRESS), b"").unwrap();
            }
            for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
            fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();

            let _backup_lock = if valid_marker {
                Some(fs::OpenOptions::new().read(true).share_mode(0).open(prev_path).unwrap())
            } else {
                None
            };
            schedule_in(&dir, &copy_b).unwrap();
            let override_lock = fs::OpenOptions::new().read(true).share_mode(3).open(dir.join(RESTORE_OVERRIDE)).unwrap();

            // 1.er arranque: B abre bien aunque el borrado de `restore-override` falle por bloqueo.
            drop(open_profile(&dir).unwrap());
            assert_eq!(marca(&dir).as_deref(), Some("original"), "valid={valid_marker}: 1.er arranque debe abrir B");
            assert!(dir.join(RESTORE_OVERRIDE).exists());
            assert!(!dir.join(IN_PROGRESS).exists());
            assert!(!dir.join(PENDING).exists());
            assert!(status_in(&dir).unwrap().error.is_none());
            drop(override_lock);
            drop(_backup_lock);

            // 2.º arranque: sigue abriendo B sin aviso falso, con `restore-override` aún huérfano.
            drop(open_profile(&dir).unwrap());
            assert_eq!(marca(&dir).as_deref(), Some("original"), "valid={valid_marker}: 2.º arranque debe abrir B");
            assert!(status_in(&dir).unwrap().error.is_none());

            // Una restauración posterior retira el `restore-override` huérfano sin interferencias.
            schedule_in(&dir, &copy_a).unwrap();
            assert!(!dir.join(RESTORE_OVERRIDE).exists());
            drop(open_profile(&dir).unwrap());
            assert_eq!(marca(&dir).as_deref(), Some("copia A"), "valid={valid_marker}: restauración posterior");
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn failed_new_selection_keeps_valid_marker_and_recovers_previous_when_unblocked() {
        let dir = perfil();
        create_in(&dir).unwrap();
        let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
        create_in(&dir).unwrap();
        let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
            let conn = read_source(&dir.join(&b.file)).unwrap();
            db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
        }).unwrap().file);
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "trabajo anterior").unwrap();
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
        fs::remove_file(dir.join(DB_FILE)).unwrap();
        // Un directorio en lugar de la base bloquea tanto la vuelta atrás como la sustitución.
        fs::create_dir(dir.join(DB_FILE)).unwrap();

        assert!(open_profile(&dir).is_err());
        schedule_in(&dir, &copy_b).unwrap();
        assert!(open_profile(&dir).is_err(), "el perfil no debe abrir si falla la nueva selección");
        assert!(dir.join(IN_PROGRESS).exists());
        assert!(status_in(&dir).unwrap().error.is_some());

        // Cesa el bloqueo: vuelve la base A a medio restaurar y el siguiente arranque recupera el trabajo anterior.
        fs::remove_dir(dir.join(DB_FILE)).unwrap();
        fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("trabajo anterior"));
        assert!(!should_restore(&dir).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn locked_database_during_new_selection_keeps_valid_marker_and_recovers_previous() {
        use std::os::windows::fs::OpenOptionsExt;
        // 0 = bloqueo exclusivo (falla en preserve_previous); 3 = lectura/escritura compartida sin borrado (falla en rename).
        for share in [0u32, 3u32] {
            let dir = perfil();
            create_in(&dir).unwrap();
            let copy_b = dir.join(&list_in(&dir).unwrap()[0].file);
            db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "copia A").unwrap();
            create_in(&dir).unwrap();
            let copy_a = dir.join(&list_in(&dir).unwrap().into_iter().find(|b| {
                let conn = read_source(&dir.join(&b.file)).unwrap();
                db::get_setting(&conn, "marca").unwrap().as_deref() == Some("copia A")
            }).unwrap().file);
            db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "trabajo anterior").unwrap();
            let previous = preserve_previous(&dir).unwrap();
            mark_in_progress(&dir, &previous).unwrap();
            for name in SIDECARS { remove_if_present(&dir.join(name)).unwrap(); }
            fs::copy(&copy_a, dir.join(DB_FILE)).unwrap();

            let locked = fs::OpenOptions::new().read(true).share_mode(share).open(dir.join(DB_FILE)).unwrap();
            assert!(open_profile(&dir).is_err(), "share={share}: la vuelta atrás debe fallar con bloqueo");
            schedule_in(&dir, &copy_b).unwrap();
            assert!(open_profile(&dir).is_err(), "share={share}: no debe abrir con la base A si B falla por bloqueo");
            assert!(dir.join(IN_PROGRESS).exists(), "share={share}: el marcador válido debe conservarse");
            assert!(status_in(&dir).unwrap().error.is_some(), "share={share}: debe quedar aviso del fallo");
            drop(locked);

            drop(open_profile(&dir).unwrap());
            assert_eq!(marca(&dir).as_deref(), Some("trabajo anterior"), "share={share}: debe recuperar el trabajo anterior y no aplicar B fallido");
            assert!(!should_restore(&dir).unwrap(), "share={share}");
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn a_failed_notice_cannot_reactivate_the_pending_copy() {
        let dir = perfil();
        schedule_in(&dir, &dir.join(DB_FILE)).unwrap();
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        fs::create_dir(dir.join(RESTORE_ERROR)).unwrap();
        drop(open_profile(&dir).unwrap());
        fs::remove_dir(dir.join(RESTORE_ERROR)).unwrap();
        db::set_setting(&db::open(&dir.join(DB_FILE)).unwrap(), "marca", "escritura nueva").unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("escritura nueva"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_publication_does_not_clear_the_old_failure() {
        // Fallo real en el rename tras retirar el pendiente antiguo y el aviso.
        let dir = perfil();
        fs::write(dir.join(PENDING), b"pendiente fallido").unwrap();
        fs::write(dir.join(RESTORE_ERROR), b"aviso anterior").unwrap();
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        let result = schedule_with(&dir, &dir.join(DB_FILE), |_, _| {
            Err(io::Error::new(io::ErrorKind::PermissionDenied, "rename fallido"))
        });
        assert!(result.is_err());
        assert!(!dir.join(PENDING).exists(), "el pendiente fallido antiguo debe haberse retirado antes del rename");
        assert!(dir.join(IN_PROGRESS).exists(), "el marcador válido debe seguir intacto si falla el rename");
        fs::remove_file(dir.join(IN_PROGRESS)).unwrap();
        assert!(!should_restore(&dir).unwrap(), "un fallo en rename no puede reactivar el pendiente fallido");
        fs::remove_dir_all(dir).unwrap();

        // Fallo al retirar el pendiente antiguo (directorio): tampoco borra el aviso previo.
        let dir = perfil();
        fs::create_dir(dir.join(PENDING)).unwrap();
        fs::write(dir.join(RESTORE_ERROR), b"aviso anterior").unwrap();
        assert!(schedule_in(&dir, &dir.join(DB_FILE)).is_err());
        assert!(!should_restore(&dir).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_notice_does_not_prevent_opening_the_recovered_profile() {
        let dir = perfil();
        let previous = preserve_previous(&dir).unwrap();
        mark_in_progress(&dir, &previous).unwrap();
        fs::create_dir(dir.join(RESTORE_ERROR)).unwrap();
        drop(open_profile(&dir).unwrap());
        assert_eq!(marca(&dir).as_deref(), Some("original"));
        assert!(!dir.join(IN_PROGRESS).exists(), "un cierre posterior no debe revertir nuevas escrituras");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn import_accepts_previous_version_and_rejects_an_unknown_virtual_table() {
        let dir = perfil();
        let path = dir.join(DB_FILE);
        let conn = Connection::open(&path).unwrap();
        conn.pragma_update(None, "user_version", db::SCHEMA_VERSION - 1).unwrap();
        assert!(executable_schema(&conn).unwrap().iter().any(|sql| sql.starts_with("CREATE TRIGGER")));
        assert_eq!(schedule_in(&dir, &path).unwrap(), db::SCHEMA_VERSION - 1);
        conn.execute_batch("CREATE VIRTUAL TABLE local_index USING fts5(title);").unwrap();
        assert!(validate_source(&path).unwrap_err().contains("ajenos"));
        drop(conn);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn schedule_does_not_activate_a_pending_when_the_old_error_cannot_be_removed() {
        let dir = perfil();
        fs::write(dir.join(PENDING), b"pendiente anterior").unwrap();
        fs::create_dir(dir.join(RESTORE_ERROR)).unwrap();
        assert!(schedule_in(&dir, &dir.join(DB_FILE)).is_err());
        assert!(dir.join(RESTORE_ERROR).is_dir());
        assert!(!should_restore(&dir).unwrap());
        fs::remove_dir_all(dir).unwrap();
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

        drop(apply_pending(&dir, false).unwrap());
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
