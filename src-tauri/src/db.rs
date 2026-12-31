use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OpenFlags, OptionalExtension};

/// H1 / ADR-T06: pool ligero de conexiones SQLite de solo lectura sobre WAL (`query_only = ON`,
/// `busy_timeout = 5000`), permitiendo lecturas concurrentes sin bloquear el escritor global.
pub struct DbReadPool {
    path: PathBuf,
    idle: Mutex<Vec<Connection>>,
    max_idle: usize,
}

impl DbReadPool {
    pub fn new(path: impl Into<PathBuf>, max_idle: usize) -> Self {
        Self {
            path: path.into(),
            idle: Mutex::new(Vec::new()),
            max_idle: max_idle.max(1),
        }
    }

    fn checkout(&self) -> rusqlite::Result<Connection> {
        match self.idle.lock().ok().and_then(|mut v| v.pop()) {
            Some(c) => Ok(c),
            None => {
                let c = Connection::open_with_flags(
                    &self.path,
                    OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
                )?;
                c.execute_batch("PRAGMA query_only=ON; PRAGMA busy_timeout=5000;")?;
                Ok(c)
            }
        }
    }

    fn checkin(&self, conn: Connection) {
        if let Ok(mut v) = self.idle.lock() {
            if v.len() < self.max_idle {
                v.push(conn);
            }
        }
    }

    pub fn read<T, F>(&self, f: F) -> rusqlite::Result<T>
    where
        F: FnOnce(&Connection) -> rusqlite::Result<T>,
    {
        let conn = self.checkout()?;
        let res = f(&conn);
        if res.is_ok() {
            self.checkin(conn);
        }
        res
    }

    /// Ejecuta una lectura `CmdResult<T>` descartando la conexión si devuelve `Err`.
    pub fn read_cmd<T, F>(&self, f: F) -> crate::CmdResult<T>
    where
        F: FnOnce(&Connection) -> crate::CmdResult<T>,
    {
        let conn = self.checkout().map_err(crate::err)?;
        let res = f(&conn);
        if res.is_ok() {
            self.checkin(conn);
        }
        res
    }
}

/// Versión del contrato persistido. Una versión futura nunca se abre con este binario.
/// v4 (H0 / HALL-032): incluye las migraciones de `engineering*` dentro de la transacción atómica.
/// v5 (H1 Inc. 1, fusionado en main @ 66ea54a): índices iniciales y tablas preliminares.
/// v6 (H1 / G-OA1 / HALL-036): contrato completo OA §3 (`jev_decisions`, `context_manifests`, `jev_pins`,
///     `brain_entries.regla`, `sessions.role_v2`, `sessions.especializacion`) e índices críticos.
/// v7 (H3): Encargo, presupuesto, resultados y señales de Jev.
/// v8 (H4): pasos aditivos de cada integración en `integrations/migrations.rs`.
pub(crate) const SCHEMA_VERSION: i64 = 8;

fn schema_error(message: impl Into<String>) -> rusqlite::Error {
    rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_SCHEMA), Some(message.into()))
}

/// Crea un archivo nuevo que solo puede leer el usuario.
pub(crate) fn create_private(path: &Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)] {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path)?;
    if let Err(error) = restrict_to_user(path) {
        crate::diag::warn("db.backup", "no se pudieron restringir los permisos", serde_json::json!({ "error": error.to_string() }));
    }
    Ok(file)
}

#[cfg(unix)]
pub(crate) fn restrict_to_user(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
}

/// Sin herencia: usuario actual, SYSTEM y Administradores.
#[cfg(windows)]
pub(crate) fn restrict_to_user(path: &Path) -> std::io::Result<()> {
    use std::{io::Error, os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, LocalFree},
        Security::{Authorization::{ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1},
            GetTokenInformation, SetFileSecurityW, TokenUser, DACL_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, TOKEN_QUERY, TOKEN_USER},
        System::Threading::{GetCurrentProcess, OpenProcessToken},
    };
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // `buffer` (alineado) contiene el SID al que apunta TOKEN_USER; las cadenas de LocalAlloc se liberan aquí.
    unsafe {
        let mut token = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 { return Err(Error::last_os_error()); }
        let mut buffer = [0u64; 32];
        let mut len = 0;
        let ok = GetTokenInformation(token, TokenUser, buffer.as_mut_ptr().cast(), size_of_val(&buffer) as u32, &mut len);
        let error = Error::last_os_error();
        CloseHandle(token);
        if ok == 0 { return Err(error); }
        let mut sid = null_mut();
        if ConvertSidToStringSidW((*buffer.as_ptr().cast::<TOKEN_USER>()).User.Sid, &mut sid) == 0 { return Err(Error::last_os_error()); }
        let chars = (0..).take_while(|&i| *sid.add(i) != 0).count();
        let user = String::from_utf16_lossy(std::slice::from_raw_parts(sid, chars));
        LocalFree(sid.cast());
        let sddl: Vec<u16> = format!("D:P(A;;FA;;;{user})(A;;FA;;;SY)(A;;FA;;;BA)").encode_utf16().chain([0]).collect();
        let mut descriptor = null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.as_ptr(), SDDL_REVISION_1, &mut descriptor, null_mut()) == 0 { return Err(Error::last_os_error()); }
        let ok = SetFileSecurityW(wide.as_ptr(), DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, descriptor);
        let error = Error::last_os_error();
        LocalFree(descriptor.cast());
        if ok == 0 { Err(error) } else { Ok(()) }
    }
}

/// Copia SQLite coherente, incluidos datos que solo están en WAL. Nunca copia el
/// archivo principal a pelo ni reemplaza una copia anterior. Contiene datos privados.
pub(crate) fn backup_database_snapshot(conn: &Connection, path: &Path, label: &str) -> rusqlite::Result<std::path::PathBuf> {
    let name = path.file_name().ok_or_else(|| schema_error("ruta de base inválida"))?;
    let backup = path.with_file_name(format!("{}.{label}-{}.sqlite3", name.to_string_lossy(), uuid::Uuid::new_v4()));
    let file = create_private(&backup).map_err(|e| schema_error(format!("no se pudo reservar copia de seguridad: {e}")))?;
    let result = (|| {
        conn.execute("VACUUM main INTO ?1", [backup.to_string_lossy().as_ref()])?;
        file.sync_all().map_err(|e| schema_error(format!("no se pudo sincronizar copia: {e}")))?;
        let copy = Connection::open_with_flags(&backup, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        check_integrity(&copy)?;
        #[cfg(unix)]
        std::fs::File::open(backup.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new(".")))
            .and_then(|dir| dir.sync_all()).map_err(|e| schema_error(format!("no se pudo sincronizar directorio de copia: {e}")))?;
        Ok(())
    })();
    drop(file);
    if result.is_err() { let _ = std::fs::remove_file(&backup); }
    result.map(|()| backup)
}

fn backup_before_migration(conn: &Connection, path: &Path) -> rusqlite::Result<()> {
    backup_database_snapshot(conn, path, &format!("pre-v{SCHEMA_VERSION}")).map(|_| ())
}

pub(crate) fn check_integrity(conn: &Connection) -> rusqlite::Result<()> {
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if integrity != "ok" {
        return Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
            Some("integridad SQLite inválida; no se migró la base".into())));
    }
    if conn.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY),
            Some("referencias SQLite inválidas; no se migró la base".into())));
    }
    Ok(())
}

/// Abre el perfil bajo su lock exclusivo (lib.rs). Los esquemas anteriores se
/// respaldan antes de escribir; todas las migraciones y su versión se confirman juntas.
pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if !(0..=SCHEMA_VERSION).contains(&version) {
        return Err(schema_error(format!("versión SQLite {version} no compatible (máximo {SCHEMA_VERSION})")));
    }
    let needs_h4_completion = version == SCHEMA_VERSION && crate::integrations::migrations::needs_h4_completion(&conn)?;
    if version < SCHEMA_VERSION || needs_h4_completion {
        check_integrity(&conn)?;
        let existing: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table')", [], |r| r.get(0))?;
        if existing && path != Path::new(":memory:") { backup_before_migration(&conn, path)?; }
    }
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;")?;
    if version < SCHEMA_VERSION || needs_h4_completion {
        let tx = conn.unchecked_transaction()?;
        if version == 0 { migrate_schema(&tx)?; }
        if version < 2 { crate::project_identity::migrate(&tx)?; }
        // v1.3 additions share the versioned transaction and coherent backup.
        // A late failure must not leave an apparently current, partial schema.
        if version < 3 {
            crate::inbox::migrate(&tx)?;
            crate::automation::migrate(&tx)?;
            crate::studio_artifacts::migrate(&tx)?;
            crate::quota_policy::migrate(&tx)?;
            crate::sandbox::migrate(&tx)?;
            crate::qa_policy::migrate(&tx)?;
            crate::context_economy::migrate(&tx)?;
            crate::handoff_tx::migrate(&tx)?;
            crate::cross_review::migrate(&tx)?;
            crate::remote_pairing::migrate(&tx)?;
            crate::coolify::migrate(&tx)?;
            crate::cloudflare::migrate(&tx)?;
            crate::writer_lease::migrate(&tx)?;
            crate::work::migrate_multi_workspace(&tx)?;
        }
        if version < 4 {
            crate::engineering::migrate(&tx)?;
            crate::engineering_flow::migrate(&tx)?;
            crate::engineering_evidence::migrate(&tx)?;
        }
        if version < 6 {
            crate::diag::info("db.migrate", "ejecutando migración de esquema", serde_json::json!({ "from": version, "to": 6 }));
            migrate_v6_oa_orchestration_and_indexes(&tx)?;
        }
        if version < 7 {
            crate::diag::info("db.migrate", "ejecutando migración H3 v7", serde_json::json!({ "from": version, "to": 7 }));
            migrate_v7_h3_agentic_engineering(&tx)?;
        }
        if version < 8 || needs_h4_completion {
            crate::diag::info(
                "db.migrate",
                "ejecutando migración H4 v8",
                serde_json::json!({ "from": version, "to": SCHEMA_VERSION, "completion": needs_h4_completion }),
            );
            crate::integrations::migrations::run(&tx)?;
            crate::integrations::migrations::mark_h4_complete(&tx)?;
        }
        if let Err(e) = check_integrity(&tx) {
            crate::diag::warn("db.migrate", "fallo de integridad tras migración; revertido", serde_json::json!({ "error": e.to_string() }));
            return Err(e);
        }
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.commit()?;
    }
    // Tablas aditivas fuera del esquema versionado (no tocan `user_version` ni las migraciones
    // H3/H4): idempotentes, se aseguran en cada apertura para que también existan en perfiles antiguos.
    crate::brain_canvas::migrate(&conn)?;
    crate::registro_proyecto::migrate(&conn)?;
    Ok(conn)
}

/// H1 / G-OA1 / HALL-036: esquema v6 reconciliado con `COORDINACION_ORQUESTACION_PLAN_MAESTRO.md` §3.
/// Actualiza de forma idempotente tanto perfiles v4 como perfiles v5 de `main @ 66ea54a`.
/// Añade tablas `jev_decisions`, `context_manifests`, `jev_pins`, columnas aditivas
/// (`brain_entries.regla`, `sessions.role_v2`, `sessions.especializacion`) e índices de rendimiento.
fn migrate_v6_oa_orchestration_and_indexes(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS jev_decisions (
             decision_id    TEXT PRIMARY KEY,
             schema_version INTEGER NOT NULL DEFAULT 1,
             encargo_id     TEXT,
             run_id         INTEGER,
             project        TEXT NOT NULL,
             decision_kind  TEXT NOT NULL,
             tier           TEXT NOT NULL,
             mode           TEXT NOT NULL,
             choice_json    TEXT NOT NULL,
             alternatives   TEXT NOT NULL DEFAULT '[]',
             reason         TEXT NOT NULL,
             evidence_json  TEXT NOT NULL DEFAULT '{}',
             constraints    TEXT NOT NULL DEFAULT '[]',
             cost_tokens    INTEGER NOT NULL DEFAULT 0,
             cost_ms        INTEGER NOT NULL DEFAULT 0,
             created_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_jev_decisions_project_time
             ON jev_decisions(project, created_at DESC);
         CREATE INDEX IF NOT EXISTS idx_jev_decisions_encargo
             ON jev_decisions(encargo_id);
         CREATE INDEX IF NOT EXISTS idx_jev_decisions_run
             ON jev_decisions(run_id);

         CREATE TABLE IF NOT EXISTS context_manifests (
             manifest_id    TEXT PRIMARY KEY,
             schema_version INTEGER NOT NULL DEFAULT 1,
             run_id         INTEGER,
             encargo_id     TEXT,
             project        TEXT NOT NULL,
             adapter        TEXT NOT NULL,
             delivery       TEXT NOT NULL,
             segments_json  TEXT NOT NULL,
             native_json    TEXT NOT NULL DEFAULT '[]',
             excluded_json  TEXT NOT NULL DEFAULT '[]',
             hash_total     TEXT NOT NULL,
             tokens_total   INTEGER NOT NULL DEFAULT 0,
             created_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_context_manifests_project_time
             ON context_manifests(project, created_at DESC);
         CREATE INDEX IF NOT EXISTS idx_context_manifests_encargo
             ON context_manifests(encargo_id);
         CREATE INDEX IF NOT EXISTS idx_context_manifests_run
             ON context_manifests(run_id);

         CREATE TABLE IF NOT EXISTS jev_pins (
             pin_id         TEXT PRIMARY KEY,
             schema_version INTEGER NOT NULL DEFAULT 1,
             scope_kind     TEXT NOT NULL CHECK (scope_kind IN ('global', 'project', 'objective', 'encargo')),
             scope_key      TEXT NOT NULL DEFAULT '',
             target_kind    TEXT NOT NULL,
             value_json     TEXT NOT NULL,
             reason         TEXT NOT NULL DEFAULT '',
             active         INTEGER NOT NULL DEFAULT 1,
             created_at     INTEGER NOT NULL DEFAULT (unixepoch()),
             updated_at     INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_jev_pins_scope
             ON jev_pins(scope_kind, scope_key, active);",
    )?;
    // Columnas aditivas OA §3 (solo si la tabla existe en el perfil, compatibilidad v1 -> v5).
    let has_table = |table: &str| -> rusqlite::Result<bool> {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
            [table],
            |r| r.get(0),
        )
    };
    let has_col = |table: &str, col: &str| -> rusqlite::Result<bool> {
        conn.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM pragma_table_info('{table}') WHERE name=?1)"),
            [col],
            |r| r.get(0),
        )
    };
    for (table, col, alter_sql) in [
        ("brain_entries", "regla", "ALTER TABLE brain_entries ADD COLUMN regla INTEGER NOT NULL DEFAULT 0"),
        ("sessions", "role_v2", "ALTER TABLE sessions ADD COLUMN role_v2 TEXT"),
        ("sessions", "especializacion", "ALTER TABLE sessions ADD COLUMN especializacion TEXT"),
    ] {
        if has_table(table)? && !has_col(table, col)? {
            conn.execute(alter_sql, [])?;
        }
    }
    // Índices de rendimiento sobre tablas existentes.
    for (table, sql) in [
        ("tasks", "CREATE INDEX IF NOT EXISTS idx_tasks_project_status ON tasks(project, status)"),
        ("task_runs", "CREATE INDEX IF NOT EXISTS idx_task_runs_session_open ON task_runs(session_id, ended_ms)"),
        ("work_sessions", "CREATE INDEX IF NOT EXISTS idx_work_sessions_project_state ON work_sessions(project, state)"),
    ] {
        if has_table(table)? {
            conn.execute(sql, [])?;
        }
    }
    Ok(())
}

/// H3 / G-H3 / G-OA3: esquema v7 aditivo e idempotente sobre perfiles v6 poblados.
/// Añade traza persistente Intención→Encargo→Admisión→Ejecución→Evidencias→Entrega (`encargo_events`),
/// contabilidad de presupuestos (`budget_ledger`), ledger operativo de Jev (`jev_outcomes`),
/// índice híbrido local de Brain (`brain_vectors`) y columnas de admisión/presupuesto/aislamiento en `engineering_envelopes`.
fn migrate_v7_h3_agentic_engineering(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS encargo_events (
             id          INTEGER PRIMARY KEY,
             encargo_id  INTEGER NOT NULL,
             project     TEXT NOT NULL,
             stage       TEXT NOT NULL
                         CHECK(stage IN ('intencion','encargo','admision','ejecucion','relevo','evidencias','entrega')),
             status      TEXT NOT NULL,
             detail      TEXT NOT NULL DEFAULT '',
             actor       TEXT NOT NULL DEFAULT 'runtime',
             created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_encargo_events_encargo
             ON encargo_events(encargo_id, id DESC);
         CREATE INDEX IF NOT EXISTS idx_encargo_events_project_time
             ON encargo_events(project, created_at DESC);

         CREATE TABLE IF NOT EXISTS budget_ledger (
             id              INTEGER PRIMARY KEY,
             project         TEXT NOT NULL,
             encargo_id      INTEGER,
             run_id          INTEGER,
             provider        TEXT NOT NULL DEFAULT '',
             tokens_in       INTEGER NOT NULL DEFAULT 0,
             tokens_cached   INTEGER NOT NULL DEFAULT 0,
             tokens_out      INTEGER NOT NULL DEFAULT 0,
             cost_cents      INTEGER NOT NULL DEFAULT 0,
             estimated_cents INTEGER NOT NULL DEFAULT 0,
             created_at      INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_budget_ledger_project_time
             ON budget_ledger(project, created_at DESC);
         CREATE INDEX IF NOT EXISTS idx_budget_ledger_encargo
             ON budget_ledger(encargo_id);

         CREATE TABLE IF NOT EXISTS jev_outcomes (
             id                INTEGER PRIMARY KEY,
             encargo_id        INTEGER,
             run_id            INTEGER,
             decision_id       TEXT,
             provider          TEXT NOT NULL DEFAULT '',
             model             TEXT NOT NULL DEFAULT '',
             role_v2           TEXT NOT NULL DEFAULT '',
             recipe            TEXT NOT NULL DEFAULT 'directa',
             outcome           TEXT NOT NULL,
             tokens_in         INTEGER NOT NULL DEFAULT 0,
             tokens_cached     INTEGER NOT NULL DEFAULT 0,
             tokens_out        INTEGER NOT NULL DEFAULT 0,
             cost_cents        INTEGER NOT NULL DEFAULT 0,
             duration_ms       INTEGER NOT NULL DEFAULT 0,
             relevos           INTEGER NOT NULL DEFAULT 0,
             intervenciones    INTEGER NOT NULL DEFAULT 0,
             tests_delta       INTEGER NOT NULL DEFAULT 0,
             hallazgos         INTEGER NOT NULL DEFAULT 0,
             defecto_posterior INTEGER NOT NULL DEFAULT 0,
             fuente_aceptacion TEXT NOT NULL DEFAULT 'tecnica'
                               CHECK(fuente_aceptacion IN ('tecnica','gate','usuario')),
             created_at        INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_jev_outcomes_encargo
             ON jev_outcomes(encargo_id, id DESC);
         CREATE INDEX IF NOT EXISTS idx_jev_outcomes_decision
             ON jev_outcomes(decision_id);

         CREATE TABLE IF NOT EXISTS jev_signals (
             id          INTEGER PRIMARY KEY,
             project     TEXT NOT NULL,
             run_id      INTEGER,
             kind        TEXT NOT NULL,
             firma       TEXT NOT NULL,
             valor       REAL NOT NULL DEFAULT 0,
             created_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS idx_jev_signals_project_time
             ON jev_signals(project, created_at DESC);

         CREATE TABLE IF NOT EXISTS brain_vectors (
             entry_id    INTEGER PRIMARY KEY,
             model       TEXT NOT NULL,
             dims        INTEGER NOT NULL,
             vector_json TEXT NOT NULL,
             updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
         );",
    )?;

    let has_table = |table: &str| -> rusqlite::Result<bool> {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
            [table],
            |r| r.get(0),
        )
    };
    let has_col = |table: &str, col: &str| -> rusqlite::Result<bool> {
        conn.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM pragma_table_info('{table}') WHERE name=?1)"),
            [col],
            |r| r.get(0),
        )
    };

    if has_table("engineering_envelopes")? {
        for (col, alter_sql) in [
            ("budget_tokens", "ALTER TABLE engineering_envelopes ADD COLUMN budget_tokens INTEGER"),
            ("budget_usd", "ALTER TABLE engineering_envelopes ADD COLUMN budget_usd REAL"),
            ("isolation_mode", "ALTER TABLE engineering_envelopes ADD COLUMN isolation_mode TEXT NOT NULL DEFAULT 'worktree'"),
            ("admission_status", "ALTER TABLE engineering_envelopes ADD COLUMN admission_status TEXT NOT NULL DEFAULT 'pending'"),
            ("admission_reason", "ALTER TABLE engineering_envelopes ADD COLUMN admission_reason TEXT"),
            ("handoff_tx_id", "ALTER TABLE engineering_envelopes ADD COLUMN handoff_tx_id TEXT"),
            ("recipe", "ALTER TABLE engineering_envelopes ADD COLUMN recipe TEXT NOT NULL DEFAULT 'directa'"),
            ("parent_encargo_id", "ALTER TABLE engineering_envelopes ADD COLUMN parent_encargo_id INTEGER"),
        ] {
            if !has_col("engineering_envelopes", col)? {
                conn.execute(alter_sql, [])?;
            }
        }
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_engineering_envelopes_admission ON engineering_envelopes(project, admission_status)",
            [],
        )?;
    }

    if has_table("jev_outcomes")? {
        for (col, alter_sql) in [
            ("relevos", "ALTER TABLE jev_outcomes ADD COLUMN relevos INTEGER NOT NULL DEFAULT 0"),
            ("intervenciones", "ALTER TABLE jev_outcomes ADD COLUMN intervenciones INTEGER NOT NULL DEFAULT 0"),
            ("tests_delta", "ALTER TABLE jev_outcomes ADD COLUMN tests_delta INTEGER NOT NULL DEFAULT 0"),
            ("hallazgos", "ALTER TABLE jev_outcomes ADD COLUMN hallazgos INTEGER NOT NULL DEFAULT 0"),
            ("defecto_posterior", "ALTER TABLE jev_outcomes ADD COLUMN defecto_posterior INTEGER NOT NULL DEFAULT 0"),
            ("fuente_aceptacion", "ALTER TABLE jev_outcomes ADD COLUMN fuente_aceptacion TEXT NOT NULL DEFAULT 'tecnica'"),
        ] {
            if !has_col("jev_outcomes", col)? {
                conn.execute(alter_sql, [])?;
            }
        }
    }

    Ok(())
}

fn migrate_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS settings (
             key   TEXT PRIMARY KEY,
             value TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS groups (
             id       INTEGER PRIMARY KEY,
             name     TEXT NOT NULL UNIQUE,
             position INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS projects (
             path     TEXT PRIMARY KEY,
             group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
             archived INTEGER NOT NULL DEFAULT 0
         );
         -- Sesiones de agentes ejecutores. `provider_session` es el id que
         -- usa el motor para reanudarla (p. ej. el UUID de Claude Code).
         CREATE TABLE IF NOT EXISTS sessions (
             id               INTEGER PRIMARY KEY,
             project          TEXT NOT NULL,
             engine           TEXT NOT NULL,
             name             TEXT NOT NULL,
             provider_session TEXT NOT NULL,
             effort           TEXT,
             closed           INTEGER NOT NULL DEFAULT 0,
             created_at       INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE INDEX IF NOT EXISTS sessions_project ON sessions(project, closed);
         -- Contenedores sueltos asociados a mano a un proyecto (por id).
         CREATE TABLE IF NOT EXISTS container_links (
             container_id TEXT PRIMARY KEY,
             project      TEXT NOT NULL,
             name         TEXT NOT NULL
         );",
    )?;
    migrate(conn)?;
    crate::browser::migrate(conn)?;
    crate::tasks::migrate(conn)?;
    crate::acp::migrate(conn)?;
    crate::runs::migrate(conn)?;
    crate::work::migrate(conn)?;
    crate::chat::migrate(conn)?;
    crate::brain::migrate(conn)?;
    crate::brain_links::migrate(conn)?;
    crate::jev::migrate(conn)?;
    crate::health::migrate(conn)?;
    crate::autoapprove::migrate(conn)?;
    crate::design::migrate(conn)?;
    crate::skills::migrate(conn)?;
    crate::capabilities::migrate(conn)?;
    crate::github::migrate(conn)?;
    crate::delivery_auto::migrate(conn)?;
    crate::composer::migrate(conn)?;
    crate::inbox::migrate(conn)?;
    crate::automation::migrate(conn)?;
    crate::studio_artifacts::migrate(conn)?;
    crate::quota_policy::migrate(conn)?;
    crate::sandbox::migrate(conn)?;
    crate::qa_policy::migrate(conn)?;
    crate::context_economy::migrate(conn)?;
    crate::handoff_tx::migrate(conn)?;
    crate::cross_review::migrate(conn)?;
    crate::remote_pairing::migrate(conn)?;
    crate::coolify::migrate(conn)?;
    crate::cloudflare::migrate(conn)?;
    crate::writer_lease::migrate(conn)?;
    crate::engineering::migrate(conn)?;
    crate::engineering_flow::migrate(conn)?;
    crate::engineering_evidence::migrate(conn)?;
    Ok(())
}

/// Savepoint anidable: los módulos también se migran de forma independiente en
/// fixtures históricos. Un error revierte el paso y deja la transacción exterior viva.
pub(crate) fn schema_step<T>(conn: &Connection, step: impl FnOnce() -> rusqlite::Result<T>) -> rusqlite::Result<T> {
    conn.execute_batch("SAVEPOINT filigranas_schema_step")?;
    match step() {
        Ok(value) => { conn.execute_batch("RELEASE filigranas_schema_step")?; Ok(value) }
        Err(error) => {
            conn.execute_batch("ROLLBACK TO filigranas_schema_step; RELEASE filigranas_schema_step")?;
            Err(error)
        }
    }
}

/// Internal schema declarations only; names and types must be static constants.
pub(crate) fn add_columns(conn: &Connection, table: &str, columns: &[(&str, &str)]) -> rusqlite::Result<()> {
    schema_step(conn, || {
        for (column, definition) in columns {
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name=?2)",
                [table, column], |row| row.get(0),
            )?;
            if !exists {
                conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"))?;
            }
        }
        Ok(())
    })
}

/// Cambios aditivos sobre bases ya creadas: solo añaden columnas que falten.
fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let has_in = |table: &str, col: &str| -> rusqlite::Result<bool> {
        conn.query_row("SELECT count(*) FROM pragma_table_info(?1) WHERE name = ?2", [table, col], |r| r.get::<_, i64>(0)).map(|n| n > 0)
    };
    let has = |col: &str| has_in("projects", col);
    if !has("coordinator_thread")? {
        // Hilo de Codex del coordinador del proyecto.
        conn.execute_batch("ALTER TABLE projects ADD COLUMN coordinator_thread TEXT")?;
    }
    if !has("coordinator_profile")? {
        conn.execute_batch("ALTER TABLE projects ADD COLUMN coordinator_profile TEXT NOT NULL DEFAULT 'hansi'")?;
    }
    if !has("coordinator_tools")? {
        // Versión de las herramientas con que se creó el hilo (0: ninguna).
        conn.execute_batch("ALTER TABLE projects ADD COLUMN coordinator_tools INTEGER NOT NULL DEFAULT 0")?;
    }
    // Aislamiento de sesiones (entrega 4): rama y worktree propios, el
    // commit del que parten y la huella del diff integrado.
    // Relevos y pausas: primer encargo, sesión de la que viene y motivo de pausa.
    for (col, ty) in [
        ("worktree", "TEXT"),
        ("branch", "TEXT"),
        ("base", "TEXT"),
        ("base_commit", "TEXT"),
        ("integrated", "TEXT"),
        ("task", "TEXT"),
        ("handoff_from", "INTEGER"),
        ("handoff_context", "TEXT"),
        ("paused", "TEXT"),
        ("skill_role", "TEXT"),
        // Opciones elegidas en un agente ACP (JSON: id de opción → valor).
        ("options", "TEXT"),
        ("other_options", "TEXT"),
        ("other_effort", "TEXT"),
        // Subsesiones delegadas por otra sesión (padre y título corto).
        ("parent_session", "INTEGER"),
        ("title", "TEXT"),
        ("delegated_by_pm", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        if !has_in("sessions", col)? {
            conn.execute_batch(&format!("ALTER TABLE sessions ADD COLUMN {col} {ty}"))?;
        }
    }
    Ok(())
}

/// Canonical UUIDv4 identities use the RFC4122 variant across host/resource boundaries.
pub(crate) fn valid_identity_uuid(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok_and(|id| id.get_version_num() == 4
        && id.get_variant() == uuid::Variant::RFC4122 && id.to_string() == value)
}

/// Identidad del host de ejecución en este perfil. No depende de proyecto,
/// ruta, hostname ni cliente; no es una credencial ni abre acceso remoto.
/// Una identidad dañada exige recuperación explícita: nunca se rota en silencio.
pub(crate) fn host_id(conn: &Connection) -> rusqlite::Result<String> {
    const KEY: &str = "runtime.host-id";
    conn.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO NOTHING",
        params![KEY, uuid::Uuid::new_v4().to_string()])?;
    let id = get_setting(conn, KEY)?.ok_or_else(|| schema_error("falta identidad del host"))?;
    if !valid_identity_uuid(&id) {
        return Err(schema_error("identidad del host inválida; no se reemplazó"));
    }
    Ok(id)
}

/// Hilo guardado y perfil del coordinador de un proyecto.
pub fn coordinator(conn: &Connection, path: &str) -> rusqlite::Result<(Option<String>, String)> {
    conn.query_row("SELECT coordinator_thread, coordinator_profile FROM projects WHERE path = ?1", [path], |r| {
        Ok((r.get(0)?, r.get(1)?))
    })
    .optional()
    .map(|row| row.unwrap_or((None, "pm".into())))
}

/// Guarda el hilo del coordinador y la versión de herramientas con que se creó.
pub fn set_coordinator_thread(conn: &Connection, path: &str, thread: Option<&str>, tools: i64) -> rusqlite::Result<()> {
    crate::project_identity::register(conn, path)?;
    conn.execute(
        "INSERT INTO projects (path, coordinator_thread, coordinator_tools, coordinator_profile) VALUES (?1, ?2, ?3, 'pm')
         ON CONFLICT(path) DO UPDATE SET coordinator_thread = excluded.coordinator_thread,
           coordinator_tools = excluded.coordinator_tools, coordinator_profile = excluded.coordinator_profile",
        params![path, thread, tools],
    )?;
    Ok(())
}

pub fn coordinator_tools(conn: &Connection, path: &str) -> rusqlite::Result<i64> {
    conn.query_row("SELECT coordinator_tools FROM projects WHERE path = ?1", [path], |r| r.get(0)).optional().map(|v| v.unwrap_or(0))
}

/// Proyecto al que pertenece un hilo del coordinador.
pub fn project_for_thread(conn: &Connection, thread: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT path FROM projects WHERE coordinator_thread = ?1", [thread], |r| r.get(0)).optional()
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: i64,
    pub project: String,
    pub engine: String,
    pub name: String,
    pub provider_session: String,
    pub effort: Option<String>,
    /// Copia de trabajo aislada; sin ella la sesión trabaja en el proyecto.
    pub worktree: Option<String>,
    pub branch: Option<String>,
    /// Rama de origen y commit del que partió.
    pub base: Option<String>,
    pub base_commit: Option<String>,
    /// Huella del diff ya integrado en el checkout principal.
    pub integrated: Option<String>,
    /// Primer encargo recibido: el objetivo para un relevo.
    pub task: Option<String>,
    /// Sesión de la que viene por relevo.
    pub handoff_from: Option<i64>,
    /// Motivo de pausa (cuota o manual); `None` si no está pausada.
    pub paused: Option<String>,
    pub skill_role: crate::skills::Role,
    /// Sesión padre si esta conversación es una subsesión delegada.
    pub parent_session: Option<i64>,
    /// Título breve de la subsesión (si se proporcionó al delegar).
    pub title: Option<String>,
    /// Indica si la subsesión fue delegada por el Project Manager (Codex o Claude).
    #[serde(default)]
    pub delegated_by_pm: bool,
    /// Estado observable en tiempo real (solo relleno en `session_list`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}

impl Session {
    /// Carpeta en la que trabaja el agente.
    pub fn cwd(&self) -> &str {
        self.worktree.as_deref().unwrap_or(&self.project)
    }
}

const SESSION_COLS: &str = "id, project, engine, name, provider_session, effort, worktree, branch, base, base_commit, integrated, task, handoff_from, paused, skill_role, parent_session, title, delegated_by_pm";

fn session_row(r: &rusqlite::Row) -> rusqlite::Result<Session> {
    Ok(Session {
        id: r.get(0)?,
        project: r.get(1)?,
        engine: r.get(2)?,
        name: r.get(3)?,
        provider_session: r.get(4)?,
        effort: r.get(5)?,
        worktree: r.get(6)?,
        branch: r.get(7)?,
        base: r.get(8)?,
        base_commit: r.get(9)?,
        integrated: r.get(10)?,
        task: r.get(11)?,
        handoff_from: r.get(12)?,
        paused: r.get(13)?,
        skill_role: crate::skills::Role::from_key(r.get::<_, Option<String>>(14)?.as_deref()),
        parent_session: r.get(15)?,
        title: r.get(16)?,
        delegated_by_pm: r.get::<_, i64>(17)? != 0,
        status: None,
    })
}

pub fn set_session_parent(conn: &Connection, id: i64, parent_id: i64, title: Option<&str>) -> rusqlite::Result<()> {
    conn.execute("UPDATE sessions SET parent_session = ?2, title = ?3 WHERE id = ?1", params![id, parent_id, title])?;
    Ok(())
}

pub fn set_session_delegated_by_pm(conn: &Connection, id: i64, parent_id: Option<i64>, title: Option<&str>) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE sessions SET parent_session = ?2, title = ?3, delegated_by_pm = 1 WHERE id = ?1",
        params![id, parent_id, title],
    )?;
    Ok(())
}

/// Título visible de la sesión (renombrar). Vacío vuelve al nombre del proveedor.
pub fn set_session_title(conn: &Connection, id: i64, title: Option<&str>) -> rusqlite::Result<usize> {
    conn.execute("UPDATE sessions SET title = ?2 WHERE id = ?1", params![id, title])
}

/// Guarda el primer encargo de la sesión (los siguientes no lo cambian).
pub fn set_session_task(conn: &Connection, id: i64, task: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE sessions SET task = ?2 WHERE id = ?1 AND task IS NULL", params![id, task])?;
    Ok(())
}

pub fn set_session_paused(conn: &Connection, id: i64, reason: Option<&str>) -> rusqlite::Result<()> {
    conn.execute("UPDATE sessions SET paused = ?2 WHERE id = ?1", params![id, reason])?;
    Ok(())
}

/// Transfiere la rama y el worktree a una única sesión abierta.
pub fn create_handoff(conn: &mut Connection, id: i64, engine: &str, provider_session: &str, names: &[&str], context: &str) -> rusqlite::Result<Session> {
    let tx = conn.transaction()?;
    let from = session(&tx, id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    let new = create_session(&tx, &from.project, engine, provider_session, names)?;
    tx.execute(
        "UPDATE sessions SET worktree = ?2, branch = ?3, base = ?4, base_commit = ?5, integrated = ?6, task = ?7, handoff_from = ?8, handoff_context = ?9 WHERE id = ?1",
        params![new.id, from.worktree, from.branch, from.base, from.base_commit, from.integrated, from.task, from.id, context],
    )?;
    tx.execute("UPDATE sessions SET skill_role=(SELECT skill_role FROM sessions WHERE id=?1) WHERE id=?2", [from.id,new.id])?;
    tx.execute("INSERT INTO task_sessions(session_id,task_id) SELECT ?1,task_id FROM task_sessions WHERE session_id=?2", [new.id,from.id])?;
    tx.execute("INSERT INTO work_agents(session_id,work_id,paths) SELECT ?1,work_id,paths FROM work_agents WHERE session_id=?2", [new.id,from.id])?;
    let to = session(&tx, new.id)?.ok_or(rusqlite::Error::QueryReturnedNoRows)?;
    close_session(&tx, from.id)?;
    tx.commit()?;
    Ok(to)
}

/// Rama y worktree de una sesión aislada.
pub fn set_session_worktree(conn: &Connection, id: i64, worktree: &str, branch: &str, base: &str, base_commit: &str) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE sessions SET worktree = ?2, branch = ?3, base = ?4, base_commit = ?5 WHERE id = ?1",
        params![id, worktree, branch, base, base_commit],
    )?;
    Ok(())
}

pub fn set_session_integrated(conn: &Connection, id: i64, fingerprint: Option<&str>) -> rusqlite::Result<()> {
    conn.execute("UPDATE sessions SET integrated = ?2 WHERE id = ?1", params![id, fingerprint])?;
    Ok(())
}

/// Sesiones abiertas de un proyecto, de la más antigua a la más nueva.
pub fn sessions(conn: &Connection, project: &str) -> rusqlite::Result<Vec<Session>> {
    let mut stmt = conn.prepare(&format!("SELECT {SESSION_COLS} FROM sessions WHERE project = ?1 AND closed = 0 AND id NOT IN (SELECT session_id FROM project_manager_claude) ORDER BY id"))?;
    let rows = stmt.query_map([project], session_row)?;
    rows.collect()
}

/// Sesiones abiertas de varios proyectos en una sola lectura.
pub fn sessions_in(conn: &Connection, projects: &[String]) -> rusqlite::Result<Vec<Session>> {
    if projects.is_empty() {
        return Ok(Vec::new());
    }
    let scope = serde_json::to_string(projects).unwrap_or_else(|_| "[]".into());
    let mut stmt = conn.prepare(&format!(
        "SELECT {SESSION_COLS} FROM sessions
         WHERE project IN (SELECT value FROM json_each(?1)) AND closed = 0
           AND id NOT IN (SELECT session_id FROM project_manager_claude)
         ORDER BY project, id"
    ))?;
    let rows = stmt.query_map([scope], session_row)?;
    rows.collect()
}

/// Sesiones activas del Project manager en Claude para los proyectos indicados.
pub fn pm_claude_sessions_in(conn: &Connection, projects: &[String]) -> rusqlite::Result<Vec<Session>> {
    if projects.is_empty() {
        return Ok(Vec::new());
    }
    let scope = serde_json::to_string(projects).unwrap_or_else(|_| "[]".into());
    let cols = SESSION_COLS.split(", ").map(|c| format!("s.{c}")).collect::<Vec<_>>().join(", ");
    let mut stmt = conn.prepare(&format!(
        "SELECT {cols} FROM sessions s
         JOIN project_manager_claude pm ON pm.session_id = s.id
         WHERE pm.active = 1 AND s.closed = 0
           AND pm.project IN (SELECT value FROM json_each(?1))
         ORDER BY pm.project"
    ))?;
    let rows = stmt.query_map([scope], session_row)?;
    rows.collect()
}

/// Proyectos que ya tienen hilo guardado del Project manager en Codex.
pub fn pm_codex_projects_in(conn: &Connection, projects: &[String]) -> rusqlite::Result<Vec<String>> {
    if projects.is_empty() {
        return Ok(Vec::new());
    }
    let scope = serde_json::to_string(projects).unwrap_or_else(|_| "[]".into());
    let mut stmt = conn.prepare(
        "SELECT path FROM projects
         WHERE coordinator_thread IS NOT NULL AND coordinator_thread != ''
           AND path IN (SELECT value FROM json_each(?1))
         ORDER BY path",
    )?;
    let rows = stmt.query_map([scope], |r| r.get(0))?;
    rows.collect()
}

pub fn session(conn: &Connection, id: i64) -> rusqlite::Result<Option<Session>> {
    conn.query_row(&format!("SELECT {SESSION_COLS} FROM sessions WHERE id = ?1 AND closed = 0"), [id], session_row).optional()
}

/// Crea una sesión con el primer nombre de `names` que no use otra sesión
/// abierta del proyecto.
pub fn create_session(conn: &Connection, project: &str, engine: &str, provider_session: &str, names: &[&str]) -> rusqlite::Result<Session> {
    let used: Vec<String> = sessions(conn, project)?.into_iter().map(|s| s.name).collect();
    let name = names
        .iter()
        .find(|n| !used.iter().any(|u| u == *n))
        .map(|n| n.to_string())
        .unwrap_or_else(|| format!("{}-{}", names[0], used.len() + 1));
    conn.execute(
        "INSERT INTO sessions (project, engine, name, provider_session) VALUES (?1, ?2, ?3, ?4)",
        params![project, engine, name, provider_session],
    )?;
    Ok(session(conn, conn.last_insert_rowid())?.expect("recién creada"))
}

/// Id de sesión del motor, cuando el motor lo asigna al crearla (ACP).
pub fn set_provider_session(conn: &Connection, id: i64, provider_session: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE sessions SET provider_session = ?2 WHERE id = ?1", params![id, provider_session])?;
    Ok(())
}

pub fn set_session_effort(conn: &Connection, id: i64, effort: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE sessions SET effort = ?2 WHERE id = ?1", params![id, effort])?;
    Ok(())
}

/// Cierra la sesión en el IDE. El motor conserva su transcript.
pub fn close_session(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    conn.execute("UPDATE sessions SET closed = 1 WHERE id = ?1", [id])?;
    Ok(())
}

/// Opciones elegidas para la sesión (modelo, razonamiento…).
pub fn session_options(conn: &Connection, id: i64) -> rusqlite::Result<serde_json::Map<String, serde_json::Value>> {
    let raw: Option<String> = conn.query_row("SELECT options FROM sessions WHERE id = ?1", [id], |r| r.get(0)).optional()?.flatten();
    Ok(raw.and_then(|r| serde_json::from_str(&r).ok()).unwrap_or_default())
}

pub fn set_session_option(conn: &Connection, id: i64, key: &str, value: &str) -> rusqlite::Result<()> {
    update_session_option(conn, id, key, Some(value))
}

pub fn update_session_option(conn: &Connection, id: i64, key: &str, value: Option<&str>) -> rusqlite::Result<()> {
    let mut opts = session_options(conn, id)?;
    if let Some(value) = value {
        opts.insert(key.into(), serde_json::Value::String(value.into()));
    } else {
        opts.remove(key);
    }
    conn.execute("UPDATE sessions SET options = ?2 WHERE id = ?1", params![id, serde_json::Value::Object(opts).to_string()])?;
    Ok(())
}

/// Asociaciones manuales: id corto de contenedor → proyecto.
pub fn container_links(conn: &Connection) -> rusqlite::Result<std::collections::HashMap<String, String>> {
    let mut stmt = conn.prepare("SELECT container_id, project FROM container_links")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

pub fn link_container(conn: &Connection, id: &str, project: &str, name: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO container_links (container_id, project, name) VALUES (?1, ?2, ?3)
         ON CONFLICT(container_id) DO UPDATE SET project = excluded.project, name = excluded.name",
        params![id, project, name],
    )?;
    Ok(())
}

pub fn unlink_container(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM container_links WHERE container_id = ?1", [id])?;
    Ok(())
}

/// Sesión abierta o cerrada (las ramas pendientes son sesiones cerradas).
pub fn session_any(conn: &Connection, id: i64) -> rusqlite::Result<Option<Session>> {
    conn.query_row(&format!("SELECT {SESSION_COLS} FROM sessions WHERE id = ?1"), [id], session_row).optional()
}

/// Sesiones cerradas que conservan su rama y worktree: por cada worktree, la
/// última que lo usó, y solo si ninguna sesión abierta lo usa (un relevo
/// cierra la anterior pero la nueva sigue en la misma carpeta).
pub fn orphans(conn: &Connection, project: &str) -> rusqlite::Result<Vec<Session>> {
    let cols = SESSION_COLS.split(", ").map(|c| format!("s.{c}")).collect::<Vec<_>>().join(", ");
    let mut stmt = conn.prepare(&format!(
        "SELECT {cols} FROM sessions s
         WHERE s.project = ?1 AND s.closed = 1 AND s.worktree IS NOT NULL AND s.parent_session IS NULL
           AND NOT EXISTS (SELECT 1 FROM sessions o WHERE o.worktree = s.worktree AND (o.closed = 0 OR o.id > s.id))
         ORDER BY s.id"
    ))?;
    let rows = stmt.query_map([project], session_row)?;
    rows.collect()
}

/// Vuelve a abrir una sesión cerrada. Si otra abierta del proyecto usa ya su
/// nombre, recibe el primero libre de `names`.
pub fn reopen_session(conn: &Connection, id: i64, names: &[&str]) -> rusqlite::Result<Option<Session>> {
    let Some(s) = session_any(conn, id)? else { return Ok(None) };
    let used: Vec<String> = sessions(conn, &s.project)?.into_iter().map(|o| o.name).collect();
    let name = if used.contains(&s.name) {
        names.iter().find(|n| !used.iter().any(|u| u == *n)).map(|n| n.to_string()).unwrap_or_else(|| format!("{}-{}", s.name, s.id))
    } else {
        s.name.clone()
    };
    conn.execute("UPDATE sessions SET closed = 0, name = ?2 WHERE id = ?1", params![id, name])?;
    session(conn, id)
}

pub fn get_setting(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
        .optional()
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rename_sets_and_clears_session_title() {
        let dir = std::env::temp_dir().join(format!("filigranas-db-rename-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open(&dir.join("app.db")).unwrap();
        let s = create_session(&conn, "/p", "claude", "", &["Ana"]).unwrap();
        assert_eq!(set_session_title(&conn, s.id, Some("Validación de permisos")).unwrap(), 1);
        assert_eq!(session(&conn, s.id).unwrap().unwrap().title.as_deref(), Some("Validación de permisos"));
        set_session_title(&conn, s.id, None).unwrap();
        assert_eq!(session(&conn, s.id).unwrap().unwrap().title, None);
        assert_eq!(set_session_title(&conn, s.id + 999, Some("x")).unwrap(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn migration_keeps_existing_rows() {
        let dir = std::env::temp_dir().join(format!("filigranas-db-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("app.db");
        // Base con el esquema de la entrega 1 y datos.
        let old = Connection::open(&file).unwrap();
        old.execute_batch(
            "CREATE TABLE projects (path TEXT PRIMARY KEY, group_id INTEGER, archived INTEGER NOT NULL DEFAULT 0);
             INSERT INTO projects (path, archived) VALUES ('/r/a', 1);",
        )
        .unwrap();
        drop(old);

        let conn = open(&file).unwrap();
        open(&file).unwrap(); // idempotente
        assert_eq!(coordinator(&conn, "/r/a").unwrap(), (None, "hansi".into()));
        assert_eq!(coordinator(&conn, "/r/nuevo").unwrap(), (None, "pm".into()));
        set_coordinator_thread(&conn, "/r/a", Some("t1"), 1).unwrap();
        assert_eq!(coordinator_tools(&conn, "/r/a").unwrap(), 1);
        assert_eq!(project_for_thread(&conn, "t1").unwrap().as_deref(), Some("/r/a"));
        assert_eq!(coordinator(&conn, "/r/a").unwrap(), (Some("t1".into()), "pm".into()));
        let archived: i64 = conn.query_row("SELECT archived FROM projects WHERE path = '/r/a'", [], |r| r.get(0)).unwrap();
        assert_eq!(archived, 1);
        drop(conn);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn session_names_are_unique_among_open_sessions() {
        let mut conn = open(Path::new(":memory:")).unwrap();
        let names = ["xavi", "iniesta"];
        let a = create_session(&conn, "/r/p", "claude", "u1", &names).unwrap();
        let b = create_session(&conn, "/r/p", "claude", "u2", &names).unwrap();
        let other = create_session(&conn, "/r/q", "claude", "u3", &names).unwrap();
        assert_eq!((a.name.as_str(), b.name.as_str(), other.name.as_str()), ("xavi", "iniesta", "xavi"));
        assert_eq!(create_session(&conn, "/r/p", "claude", "u4", &names).unwrap().name, "xavi-3");
        close_session(&conn, a.id).unwrap();
        assert_eq!(create_session(&conn, "/r/p", "claude", "u5", &names).unwrap().name, "xavi");
        set_session_effort(&conn, b.id, "high").unwrap();
        assert_eq!(session(&conn, b.id).unwrap().unwrap().effort.as_deref(), Some("high"));
        assert!(session(&conn, a.id).unwrap().is_none());
        assert_eq!(sessions(&conn, "/r/p").unwrap().len(), 3);
        set_session_option(&conn, b.id, "model", "opencode/big-pickle").unwrap();
        set_session_option(&conn, b.id, "thought_level", "high").unwrap();
        set_session_option(&conn, b.id, "model", "otro").unwrap();
        let opts = session_options(&conn, b.id).unwrap();
        assert_eq!((opts["model"].as_str(), opts["thought_level"].as_str()), (Some("otro"), Some("high")));

        // El primer encargo se conserva; el relevo hereda rama y objetivo.
        conn.execute("UPDATE sessions SET worktree = '/w', branch = 'ide/iniesta-2' WHERE id = ?1", [b.id]).unwrap();
        set_session_task(&conn, b.id, "arregla la cola").unwrap();
        set_session_task(&conn, b.id, "otra cosa").unwrap();
        conn.execute_batch("CREATE TEMP TRIGGER reject_close BEFORE UPDATE OF closed ON sessions
            BEGIN SELECT RAISE(ABORT, 'fallo al cerrar'); END;").unwrap();
        let open_before = sessions(&conn, "/r/p").unwrap().len();
        assert!(create_handoff(&mut conn, b.id, "opencode", "", &names, "contexto persistido").is_err());
        assert_eq!(sessions(&conn, "/r/p").unwrap().len(), open_before);
        assert!(session(&conn, b.id).unwrap().is_some());
        conn.execute_batch("DROP TRIGGER reject_close").unwrap();
        let to = create_handoff(&mut conn, b.id, "opencode", "", &names, "contexto persistido").unwrap();
        assert_eq!((to.worktree.as_deref(), to.branch.as_deref(), to.task.as_deref(), to.handoff_from), (Some("/w"), Some("ide/iniesta-2"), Some("arregla la cola"), Some(b.id)));
        assert!(session(&conn, b.id).unwrap().is_none());
        assert!(create_handoff(&mut conn, b.id, "opencode", "", &names, "contexto persistido").is_err());
        set_session_paused(&conn, to.id, Some("cuota")).unwrap();

        // Pendientes: la sesión relevada no cuenta mientras la nueva siga
        // abierta en su worktree; al cerrar la nueva, aparece solo ella.
        assert!(orphans(&conn, "/r/p").unwrap().is_empty());
        close_session(&conn, to.id).unwrap();
        let pending: Vec<i64> = orphans(&conn, "/r/p").unwrap().iter().map(|s| s.id).collect();
        assert_eq!(pending, vec![to.id]);
        // Reabrir con el nombre ocupado da otro libre.
        let clash = create_session(&conn, "/r/p", "claude", "u9", &names).unwrap();
        conn.execute("UPDATE sessions SET name = ?2 WHERE id = ?1", params![clash.id, to.name]).unwrap();
        let back = reopen_session(&conn, to.id, &["xavi", "iniesta", "puyol"]).unwrap().unwrap();
        assert_ne!(back.name, to.name);
        assert!(orphans(&conn, "/r/p").unwrap().is_empty());
        assert_eq!(session(&conn, to.id).unwrap().unwrap().paused.as_deref(), Some("cuota"));
    }

    #[test]
    fn bulk_catalog_queries_scope_to_requested_projects() {
        let conn = open(Path::new(":memory:")).unwrap();
        let names = ["xavi", "iniesta"];
        let s1 = create_session(&conn, "/r/a", "claude", "u1", &names).unwrap();
        let s2 = create_session(&conn, "/r/b", "codex", "u2", &names).unwrap();
        let s3 = create_session(&conn, "/r/c", "claude", "u3", &names).unwrap();
        let pm_a = create_session(&conn, "/r/a", "claude", "pm-u1", &["Project manager"]).unwrap();
        conn.execute(
            "INSERT INTO project_manager_claude (project, session_id, active) VALUES (?1, ?2, 1)",
            params!["/r/a", pm_a.id],
        )
        .unwrap();
        set_coordinator_thread(&conn, "/r/b", Some("thread-b"), 0).unwrap();
        set_coordinator_thread(&conn, "/r/c", Some("thread-c"), 0).unwrap();

        let paths = vec!["/r/a".to_string(), "/r/b".to_string()];
        let listed = sessions_in(&conn, &paths).unwrap();
        let ids: Vec<i64> = listed.iter().map(|s| s.id).collect();
        assert_eq!(ids, vec![s1.id, s2.id]);
        assert!(!ids.contains(&s3.id));
        assert!(!ids.contains(&pm_a.id));

        let pm_claude = pm_claude_sessions_in(&conn, &paths).unwrap();
        assert_eq!(pm_claude.len(), 1);
        assert_eq!(pm_claude[0].project, "/r/a");
        assert_eq!(pm_claude[0].id, pm_a.id);

        let pm_codex = pm_codex_projects_in(&conn, &paths).unwrap();
        assert_eq!(pm_codex, vec!["/r/b".to_string()]);

        assert!(sessions_in(&conn, &[]).unwrap().is_empty());
        assert!(pm_claude_sessions_in(&conn, &[]).unwrap().is_empty());
        assert!(pm_codex_projects_in(&conn, &[]).unwrap().is_empty());
    }
}

#[cfg(test)]
mod schema_tests {
    use super::*;
    use std::path::PathBuf;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("filigranas-schema-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn db(&self) -> PathBuf { self.0.join("profile.db") }
        fn backups(&self) -> Vec<PathBuf> {
            std::fs::read_dir(&self.0).unwrap().map(|e| e.unwrap().path())
                .filter(|p| p.file_name().unwrap().to_string_lossy().contains(".pre-v")).collect()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }
    fn version(conn: &Connection) -> i64 {
        conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn fresh_and_reopened_profile_is_versioned_without_redundant_backup() {
        let f = Fixture::new();
        let conn = open(&f.db()).unwrap();
        assert_eq!(version(&conn), SCHEMA_VERSION);
        set_setting(&conn, "draft", "texto\ncon saltos").unwrap();
        drop(conn);
        let conn = open(&f.db()).unwrap();
        assert_eq!(get_setting(&conn, "draft").unwrap().as_deref(), Some("texto\ncon saltos"));
        assert!(f.backups().is_empty());
        check_integrity(&conn).unwrap();
    }

    #[test]
    fn legacy_wal_backup_can_be_restored_and_migrated_without_losing_committed_data() {
        let f = Fixture::new();
        let old = Connection::open(f.db()).unwrap();
        old.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
            CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO settings VALUES('checkpoint','en WAL');").unwrap();
        // Mantener la conexión abierta garantiza que VACUUM debe leer también WAL.
        let conn = open(&f.db()).unwrap();
        assert_eq!(get_setting(&conn, "checkpoint").unwrap().as_deref(), Some("en WAL"));
        let backups = f.backups();
        assert_eq!(backups.len(), 1);
        let backup = Connection::open(&backups[0]).unwrap();
        assert_eq!(version(&backup), 0);
        assert_eq!(get_setting(&backup, "checkpoint").unwrap().as_deref(), Some("en WAL"));
        assert!(!backup.prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'").unwrap().exists([]).unwrap());
        #[cfg(unix)] {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&backups[0]).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let restored = f.0.join("restored.db");
        drop(backup);
        std::fs::copy(&backups[0], &restored).unwrap();
        let restored = open(&restored).unwrap();
        assert_eq!(version(&restored), SCHEMA_VERSION);
        assert_eq!(get_setting(&restored, "checkpoint").unwrap().as_deref(), Some("en WAL"));
        drop(old);
    }

    #[test]
    fn failure_late_in_migration_rolls_back_all_modules_and_preserves_backup() {
        let f = Fixture::new();
        let old = Connection::open(f.db()).unwrap();
        // Impide la migración de Brain después de haber migrado sesiones, tareas y runs.
        old.execute_batch("CREATE TABLE brain_entries(id INTEGER PRIMARY KEY, sentinel TEXT);
            INSERT INTO brain_entries VALUES(7,'conservar');").unwrap();
        assert!(open(&f.db()).is_err());
        assert_eq!(version(&old), 0);
        assert_eq!(old.query_row("SELECT count(*) FROM sqlite_master WHERE type='table'", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(old.query_row("SELECT sentinel FROM brain_entries WHERE id=7", [], |r| r.get::<_, String>(0)).unwrap(), "conservar");
        assert_eq!(f.backups().len(), 1);
        check_integrity(&old).unwrap();
    }

    #[test]
    fn v13_additive_migration_failure_preserves_version_schema_and_backup() {
        let f = Fixture::new();
        let old = open(&f.db()).unwrap();
        old.execute_batch("PRAGMA user_version=2;
            DROP TABLE inbox_items;
            DROP TABLE checkout_writer_leases;
            CREATE TABLE checkout_writer_leases(sentinel TEXT);
            INSERT INTO checkout_writer_leases VALUES('keep');").unwrap();
        let before: i64 = old.query_row("SELECT count(*) FROM sqlite_master WHERE type='table'", [], |r| r.get(0)).unwrap();
        assert!(open(&f.db()).is_err());
        assert_eq!(version(&old), 2);
        assert_eq!(old.query_row("SELECT count(*) FROM sqlite_master WHERE type='table'", [], |r| r.get::<_, i64>(0)).unwrap(), before);
        assert_eq!(old.query_row("SELECT sentinel FROM checkout_writer_leases", [], |r| r.get::<_, String>(0)).unwrap(), "keep");
        assert_eq!(f.backups().len(), 1);
    }

    #[test]
    fn h4_v7_to_v8_is_backed_up_restorable_idempotent_and_atomic() {
        let columns = |conn: &Connection| -> i64 {
            conn.query_row("SELECT count(*) FROM pragma_table_info('automation_actions') WHERE name IN ('encargo_id','operation','idempotency_key')", [], |r| r.get(0)).unwrap()
        };
        let to_v7 = |conn: &Connection| conn.execute_batch("DROP INDEX automation_actions_idempotency;
            ALTER TABLE automation_actions DROP COLUMN encargo_id;
            ALTER TABLE automation_actions DROP COLUMN operation;
            ALTER TABLE automation_actions DROP COLUMN idempotency_key;
            PRAGMA user_version=7;").unwrap();
        let f = Fixture::new();
        let old = open(&f.db()).unwrap();
        set_setting(&old, "h4_sentinel", "v7").unwrap();
        old.execute_batch("INSERT INTO automation_roots(root_id,project,incident_key) VALUES('r','/p','i');
            INSERT INTO automation_actions(root_id,kind,provider,target_key,intent_json) VALUES('r','repair','github','t','{}');").unwrap();
        to_v7(&old);
        drop(old);

        let conn = open(&f.db()).unwrap();
        assert_eq!((version(&conn), columns(&conn)), (8, 3));
        crate::integrations::migrations::run(&conn).unwrap();
        assert_eq!(conn.query_row("SELECT count(*) FROM automation_actions WHERE provider='github'", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        drop(conn);

        // Reversión: la copia previa sigue siendo un perfil v7 completo y vuelve a migrar.
        let backups = f.backups();
        assert_eq!(backups.len(), 1);
        let restored = f.0.join("restored.db");
        std::fs::copy(&backups[0], &restored).unwrap();
        let copy = Connection::open(&restored).unwrap();
        assert_eq!((version(&copy), columns(&copy)), (7, 0));
        assert_eq!(get_setting(&copy, "h4_sentinel").unwrap().as_deref(), Some("v7"));
        drop(copy);
        assert_eq!(version(&open(&restored).unwrap()), 8);

        // Un fallo dentro de v8 deja el perfil en v7, sin columnas a medias.
        let broken = f.0.join("broken.db");
        let conn = open(&broken).unwrap();
        to_v7(&conn);
        conn.execute_batch("CREATE TABLE automation_actions_idempotency(sentinel TEXT);").unwrap();
        drop(conn);
        assert!(open(&broken).is_err());
        let check = Connection::open(&broken).unwrap();
        assert_eq!((version(&check), columns(&check)), (7, 0));
    }

    #[test]
    fn v8_profile_from_dokploy_era_gets_coolify_tables_on_open() {
        let f = Fixture::new();
        let conn = open(&f.db()).unwrap();
        // Perfil v8 de la época Dokploy: sin ninguna tabla de Coolify y con la marca anterior.
        conn.execute_batch(
            "PRAGMA foreign_keys=OFF;
             DROP TABLE coolify_deployment_events;
             DROP TABLE coolify_env_refs;
             DROP TABLE coolify_approvals;
             DROP TABLE coolify_deployments;
             DROP TABLE coolify_links;
             DROP TABLE coolify_instances;
             UPDATE settings SET value = 'v8-h4:automation,sandbox-v2,remote,browser_qa,dokploy,cloudflare,studio'
               WHERE key = 'db.h4_schema_rev';",
        )
        .unwrap();
        drop(conn);

        let completed = open(&f.db()).expect("un perfil v8 sin tablas de Coolify debe abrirse");
        assert_eq!(version(&completed), SCHEMA_VERSION);
        assert_eq!(f.backups().len(), 1, "debe crear copia previa antes de completar v8");
        completed
            .prepare("SELECT id, terminal_detected_at FROM coolify_deployments")
            .expect("coolify_deployments debe crearse con las columnas H4");
        completed.prepare("SELECT id FROM coolify_deployment_events").expect("coolify_deployment_events debe crearse");
        assert_eq!(
            get_setting(&completed, crate::integrations::migrations::H4_SCHEMA_REV_KEY).unwrap().as_deref(),
            Some(crate::integrations::migrations::H4_SCHEMA_REV)
        );
    }

    /// Perfiles generados por el `db::open` real de releases y revisiones anteriores
    /// (`scripts/recuperacion/generar-perfil-historico.sh`), no derivados del esquema actual.
    const HISTORICAL: [(&str, &str, i64); 3] = [
        ("v0.2.78-dev.0 v3 Dokploy", include_str!("../tests/fixtures/perfiles-historicos/v0.2.78-dev.0-v3-dokploy.sql"), 3),
        ("f75ece5 v8 Dokploy", include_str!("../tests/fixtures/perfiles-historicos/f75ece5-v8-dokploy.sql"), 8),
        ("v0.2.79-dev.0 v8 Coolify", include_str!("../tests/fixtures/perfiles-historicos/v0.2.79-dev.0-v8-coolify.sql"), 8),
    ];

    fn load_historical(path: &Path, sql: &str) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(sql).unwrap();
    }

    /// Filas por tabla ordinaria (sin tablas internas de FTS ni de SQLite).
    fn row_counts(conn: &Connection) -> Vec<(String, i64)> {
        let names: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
                      AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE 'brain_search_%' ORDER BY name")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        names.into_iter().map(|n| { let c = conn.query_row(&format!("SELECT count(*) FROM \"{n}\""), [], |r| r.get(0)).unwrap(); (n, c) }).collect()
    }

    fn zone_writers(conn: &Connection) -> Vec<(String, String)> {
        conn.prepare("SELECT zone_id, dns_writer FROM cloudflare_zones ORDER BY zone_id").unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<rusqlite::Result<_>>().unwrap()
    }

    #[test]
    fn historical_profiles_upgrade_preserving_rows_cloudflare_writer_and_backup() {
        for (label, sql, from) in HISTORICAL {
            let f = Fixture::new();
            load_historical(&f.db(), sql);
            let (before, writers_before) = {
                let old = Connection::open(f.db()).unwrap();
                assert_eq!(version(&old), from, "{label}");
                (row_counts(&old), zone_writers(&old))
            };

            let conn = open(&f.db()).unwrap_or_else(|e| panic!("{label}: el perfil histórico debe abrirse: {e}"));
            assert_eq!(version(&conn), SCHEMA_VERSION, "{label}");
            assert_eq!(
                get_setting(&conn, crate::integrations::migrations::H4_SCHEMA_REV_KEY).unwrap().as_deref(),
                Some(crate::integrations::migrations::H4_SCHEMA_REV),
                "{label}"
            );
            assert_eq!(f.backups().len(), 1, "{label}: copia previa");
            // Ninguna tabla ni fila histórica se pierde (incluidas las tablas Dokploy, que se conservan sin reinterpretar).
            let after: std::collections::BTreeMap<_, _> = row_counts(&conn).into_iter().collect();
            for (table, count) in &before {
                // `settings` solo puede ganar la marca `db.h4_schema_rev`.
                let added = i64::from(table == "settings" && from < SCHEMA_VERSION);
                assert_eq!(after.get(table), Some(&(count + added)), "{label}: filas de {table}");
            }
            assert_eq!(get_setting(&conn, "ui.sintetico").unwrap().as_deref(), Some("conservar"), "{label}");
            // B-02: el escritor DNS histórico se conserva y el CHECK admite el valor actual.
            assert_eq!(zone_writers(&conn), writers_before, "{label}");
            assert_eq!(conn.query_row("SELECT count(*) FROM cloudflare_dns_plans", [], |r| r.get::<_, i64>(0)).unwrap(), 2, "{label}");
            conn.execute("UPDATE cloudflare_zones SET dns_writer='coolify_delegated' WHERE zone_id='zona-directa'", []).unwrap();
            conn.execute("UPDATE cloudflare_zones SET dns_writer='cloudflare_direct' WHERE zone_id='zona-directa'", []).unwrap();
            assert!(conn.execute("UPDATE cloudflare_zones SET dns_writer='otro' WHERE zone_id='zona-directa'", []).is_err(), "{label}");
            assert!(!conn.prepare("PRAGMA foreign_key_check").unwrap().exists([]).unwrap(), "{label}");
            conn.prepare("SELECT id, terminal_detected_at FROM coolify_deployments").expect("tablas Coolify H4");
            drop(conn);

            // Segundo arranque: idempotente, sin otra copia ni cambios.
            let again = open(&f.db()).unwrap();
            assert_eq!(f.backups().len(), 1, "{label}: sin copia redundante");
            assert_eq!(row_counts(&again).into_iter().collect::<std::collections::BTreeMap<_, _>>(), after, "{label}");
            drop(again);

            // Restauración: la copia previa es el perfil original y vuelve a migrar.
            let restored = f.0.join("restored.db");
            std::fs::copy(&f.backups()[0], &restored).unwrap();
            let copy = Connection::open(&restored).unwrap();
            assert_eq!((version(&copy), row_counts(&copy)), (from, before.clone()), "{label}: copia previa");
            drop(copy);
            assert_eq!(version(&open(&restored).unwrap()), SCHEMA_VERSION, "{label}");
        }
    }

    #[test]
    fn historical_profile_failure_after_cloudflare_check_change_rolls_back_everything() {
        let (label, sql, from) = HISTORICAL[0];
        let f = Fixture::new();
        load_historical(&f.db(), sql);
        let schema = |conn: &Connection| -> Vec<(String, String)> {
            conn.prepare("SELECT name, coalesce(sql,'') FROM sqlite_master ORDER BY name").unwrap()
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<rusqlite::Result<_>>().unwrap()
        };
        let before = {
            let old = Connection::open(f.db()).unwrap();
            // Studio corre después de Cloudflare: este objeto hace fallar la migración a mitad.
            old.execute_batch("CREATE TABLE idx_studio_artifacts_origin(sentinel TEXT);").unwrap();
            (schema(&old), row_counts(&old))
        };
        assert!(open(&f.db()).is_err(), "{label}: la migración debe fallar");
        let check = Connection::open(f.db()).unwrap();
        assert_eq!(version(&check), from);
        assert_eq!((schema(&check), row_counts(&check)), before, "{label}: rollback completo");
        assert_eq!(zone_writers(&check)[0], ("zona-delegada".into(), "dokploy_delegated".into()));
    }

    #[test]
    fn h4_intermediate_v8_database_is_completed_atomically_with_backup_and_passes_kill_switch() {
        let f = Fixture::new();
        let conn = open(&f.db()).unwrap();
        // Simula un perfil v8 intermedio: conserva `user_version = 8`, pero sin las tablas y
        // columnas de Sandboxes, Coolify y Remote, y con la marca anterior a Remote.
        conn.execute_batch(
            "DROP TABLE sandbox_ownership;
             ALTER TABLE coolify_deployments DROP COLUMN terminal_detected_at;
             DROP INDEX remote_command_client_key;
             ALTER TABLE remote_command_queue DROP COLUMN client_key;
             DROP TABLE remote_hosts;
             UPDATE settings SET value = 'v8-h4:automation,sandbox-v2,browser_qa,coolify,cloudflare,studio'
               WHERE key = 'db.h4_schema_rev';",
        )
        .unwrap();
        assert_eq!(version(&conn), 8);
        drop(conn);

        // Al reabrir: detecta v8 incompleto, crea copia previa y completa DDL atómicamente.
        let completed = open(&f.db()).unwrap();
        assert_eq!(f.backups().len(), 1, "debe crear copia previa antes de completar v8");
        assert_eq!(
            get_setting(&completed, crate::integrations::migrations::H4_SCHEMA_REV_KEY).unwrap().as_deref(),
            Some(crate::integrations::migrations::H4_SCHEMA_REV)
        );
        let has_sandbox_ownership: bool = completed
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='sandbox_ownership')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let has_terminal_detected_at: bool = completed
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('coolify_deployments') WHERE name='terminal_detected_at')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        completed.prepare("SELECT host_id, (SELECT client_key FROM remote_command_queue) FROM remote_hosts").expect("el esquema de Remote debe completarse");
        assert!(has_sandbox_ownership, "sandbox_ownership debe completarse");
        assert!(has_terminal_detected_at, "coolify_deployments.terminal_detected_at debe completarse");

        // Todas las integraciones registradas deben confirmar revoke_and_stop sin errores de esquema.
        let db_mutex = std::sync::Mutex::new(completed);
        let ctx = crate::integrations::Context::new(&db_mutex, None);
        let caps: Vec<_> = crate::integrations::registry().collect();
        let ids: Vec<_> = caps.iter().map(|cap| cap.id()).collect();
        assert_eq!(ids, ["sandbox", "remote", "browser_qa", "github", "coolify", "cloudflare"], "la parada global cubre las seis");
        for cap in caps {
            let res = cap.revoke_and_stop(&ctx, "verificación esquema v8");
            assert!(res.is_ok(), "revoke_and_stop falló en {}: {:?}", cap.id(), res);
        }
        drop(db_mutex);

        // Reabrir una segunda vez es idempotente y no crea copia adicional.
        let _reopened = open(&f.db()).unwrap();
        assert_eq!(f.backups().len(), 1, "reabrir v8 completo no debe crear copia extra");
    }

    #[test]
    fn backup_database_snapshot_removes_partial_file_on_failure() {
        let f = Fixture::new();
        let conn = open(&f.db()).unwrap();
        // VACUUM INTO falla siempre dentro de una transacción activa: comprueba que `drop(file)`
        // permite borrar la copia vacía en Windows y Unix sin dejar huérfanos `.sqlite3`.
        conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        let res = backup_database_snapshot(&conn, &f.db(), "fail-clean");
        let _ = conn.execute_batch("ROLLBACK");
        assert!(res.is_err());
        let orphans: Vec<_> = std::fs::read_dir(&f.0)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".fail-clean-"))
            .collect();
        assert!(orphans.is_empty(), "no debe quedar ninguna copia parcial huérfana: {orphans:?}");
    }

    #[test]
    fn future_version_is_rejected_without_writing_or_creating_backup() {
        let f = Fixture::new();
        let old = Connection::open(f.db()).unwrap();
        old.execute_batch("PRAGMA user_version=999; CREATE TABLE future(data TEXT);").unwrap();
        drop(old);
        let before = std::fs::read(f.db()).unwrap();
        assert!(open(&f.db()).unwrap_err().to_string().contains("999"));
        assert_eq!(std::fs::read(f.db()).unwrap(), before);
        assert!(f.backups().is_empty());
    }

    #[test]
    fn invalid_foreign_keys_are_rejected_without_migrating_or_deleting_data() {
        let f = Fixture::new();
        let old = Connection::open(f.db()).unwrap();
        old.execute_batch("PRAGMA foreign_keys=OFF; CREATE TABLE parent(id INTEGER PRIMARY KEY);
            CREATE TABLE child(id INTEGER REFERENCES parent(id)); INSERT INTO child VALUES(42);").unwrap();
        assert!(open(&f.db()).unwrap_err().to_string().contains("referencias"));
        assert_eq!(version(&old), 0);
        assert_eq!(old.query_row("SELECT id FROM child", [], |r| r.get::<_, i64>(0)).unwrap(), 42);
        assert!(f.backups().is_empty());
    }

    #[test]
    fn nested_column_failure_rolls_back_step_and_keeps_outer_transaction_usable() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE sample(id INTEGER);").unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        assert!(add_columns(&tx, "sample", &[("valid", "TEXT"), ("broken", "TEXT CHECK(")]).is_err());
        assert!(!conn.prepare("SELECT 1 FROM pragma_table_info('sample') WHERE name='valid'").unwrap().exists([]).unwrap());
        add_columns(&tx, "sample", &[("recovered", "TEXT")]).unwrap();
        tx.commit().unwrap();
        assert!(conn.prepare("SELECT 1 FROM pragma_table_info('sample') WHERE name='recovered'").unwrap().exists([]).unwrap());
    }
}

#[cfg(test)]
mod host_tests {
    use super::*;

    #[test]
    fn identity_survives_reopen_and_project_changes_but_is_distinct_per_profile() {
        let dir = std::env::temp_dir().join(format!("filigranas-host-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("profile.db");
        let conn = open(&file).unwrap();
        let id = host_id(&conn).unwrap();
        set_setting(&conn, "root", "/another/root").unwrap();
        set_coordinator_thread(&conn, "/project", Some("native-thread"), 1).unwrap();
        assert_eq!(host_id(&conn).unwrap(), id);
        drop(conn);
        let conn = open(&file).unwrap();
        assert_eq!(host_id(&conn).unwrap(), id);
        let other = open(Path::new(":memory:")).unwrap();
        assert_ne!(host_id(&other).unwrap(), id);
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn invalid_identity_fails_without_rotating_or_touching_conversations() {
        let conn = open(Path::new(":memory:")).unwrap();
        set_setting(&conn, "runtime.host-id", "corrupt").unwrap();
        let session = create_session(&conn, "/p", "claude", "native", &["Ana"]).unwrap();
        assert!(host_id(&conn).is_err());
        assert_eq!(get_setting(&conn, "runtime.host-id").unwrap().as_deref(), Some("corrupt"));
        assert_eq!(super::session(&conn, session.id).unwrap().unwrap().provider_session, "native");
        let non_rfc = "00000000-0000-4000-c000-000000000000";
        set_setting(&conn, "runtime.host-id", non_rfc).unwrap();
        assert!(host_id(&conn).is_err());
        assert_eq!(get_setting(&conn, "runtime.host-id").unwrap().as_deref(), Some(non_rfc));
        assert_eq!(super::session(&conn, session.id).unwrap().unwrap().provider_session, "native");
    }

    #[test]
    fn h0_v3_to_v4_migration_creates_0600_backup_restores_and_is_idempotent() {
        let dir = std::env::temp_dir().join(format!("filigranas-v3v4-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("profile.db");
        // 1. Crear BD real en disco simulando una instalación existente v3 (con tablas engineering ya creadas).
        let conn = open(&file).unwrap();
        set_setting(&conn, "sentinel", "keep-me-v3").unwrap();
        conn.pragma_update(None, "user_version", 3).unwrap();
        drop(conn);

        // 2. Reabrir: debe migrar atómicamente v3 -> v4, crear backup pre-v4 con 0o600 y preservar datos.
        let conn = open(&file).unwrap();
        let ver: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        let busy_to: i64 = conn.query_row("PRAGMA busy_timeout", [], |r| r.get(0)).unwrap();
        assert_eq!(ver, SCHEMA_VERSION);
        assert_eq!(busy_to, 5000);
        assert_eq!(get_setting(&conn, "sentinel").unwrap().as_deref(), Some("keep-me-v3"));
        drop(conn);

        // 3. Verificar que existe el backup pre-v5, sus permisos Unix 0o600 y que puede restaurarse íntegramente.
        let backups: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.contains(&format!(".pre-v{SCHEMA_VERSION}-"))))
            .collect();
        assert_eq!(backups.len(), 1, "debe crearse exactamente una copia pre-v{SCHEMA_VERSION}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&backups[0]).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "la copia de seguridad debe tener permisos 0o600");
        }
        let restored_path = dir.join("restored.db");
        std::fs::copy(&backups[0], &restored_path).unwrap();
        let restored = open(&restored_path).unwrap();
        assert_eq!(get_setting(&restored, "sentinel").unwrap().as_deref(), Some("keep-me-v3"));
        // Verificar esquema OA v5 reconciliado (`jev_decisions`, `context_manifests`, `jev_pins`, columnas aditivas)
        // y lecturas concurrentes sin contención mediante `DbReadPool`.
        for tbl in ["jev_decisions", "context_manifests", "jev_pins"] {
            let exists: bool = restored
                .query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)", [tbl], |r| r.get(0))
                .unwrap();
            assert!(exists, "falta tabla OA v5 {tbl}");
        }
        let pool = DbReadPool::new(&restored_path, 4);
        let pool_arc = std::sync::Arc::new(pool);
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let p = std::sync::Arc::clone(&pool_arc);
                std::thread::spawn(move || {
                    p.read(|c| c.query_row("SELECT value FROM settings WHERE key='sentinel'", [], |r| r.get::<_, String>(0)))
                        .unwrap()
                })
            })
            .collect();
        for h in handles {
            assert_eq!(h.join().unwrap(), "keep-me-v3");
        }
        // En Windows los descriptores abiertos del pool impiden borrar el directorio temporal.
        drop(pool_arc);
        drop(restored);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn h1_oa_nf11_v5_to_v6_populated_upgrade_and_atomic_rollback_on_failure() {
        let dir = std::env::temp_dir().join(format!("filigranas-v5v6-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("profile.db");

        // 1. Poblar una BD real simulando un perfil v5 de main @ 66ea54a (sin tablas/columnas OA v6).
        let conn = open(&file).unwrap();
        set_setting(&conn, "oa_sentinel", "valor-previo-v5").unwrap();
        let session = create_session(&conn, "/proj/demo", "claude", "prov-1", &["Ana"]).unwrap();
        conn.execute(
            "INSERT INTO brain_entries(project, kind, title, body, source, share, created, updated) VALUES('/proj/demo', 'decision', 'Regla previa', 'Cuerpo intacto', 'manual', 0, 100, 100)",
            [],
        )
        .unwrap();
        conn.execute_batch(
            "DROP TABLE IF EXISTS jev_decisions;
             DROP TABLE IF EXISTS context_manifests;
             DROP TABLE IF EXISTS jev_pins;",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 5).unwrap();
        drop(conn);

        // 2. Reabrir: migra atómicamente v5 -> v6 preservando todos los datos y añadiendo el esquema OA §3.
        let conn = open(&file).unwrap();
        let ver: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(ver, SCHEMA_VERSION);
        assert_eq!(get_setting(&conn, "oa_sentinel").unwrap().as_deref(), Some("valor-previo-v5"));
        assert_eq!(super::session(&conn, session.id).unwrap().unwrap().provider_session, "prov-1");
        let body: String = conn
            .query_row("SELECT body FROM brain_entries WHERE title='Regla previa'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(body, "Cuerpo intacto");
        for tbl in ["jev_decisions", "context_manifests", "jev_pins"] {
            let exists: bool = conn
                .query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)", [tbl], |r| r.get(0))
                .unwrap();
            assert!(exists, "falta tabla OA v6 {tbl}");
        }
        for (tbl, col) in [("brain_entries", "regla"), ("sessions", "role_v2"), ("sessions", "especializacion")] {
            let exists: bool = conn
                .query_row(&format!("SELECT EXISTS(SELECT 1 FROM pragma_table_info('{tbl}') WHERE name=?1)"), [col], |r| r.get(0))
                .unwrap();
            assert!(exists, "falta columna OA v6 {tbl}.{col}");
        }
        drop(conn);

        // 3. Inyección de fallo: crear una vista `jev_pins` en un perfil v5 para forzar fallo en CREATE INDEX
        //    y verificar rollback atómico completo (user_version sigue en 5 y datos intactos).
        let fail_file = dir.join("fail-rollback.db");
        let conn = open(&fail_file).unwrap();
        set_setting(&conn, "rollback_sentinel", "intacto-tras-fallo").unwrap();
        conn.execute_batch(
            "DROP TABLE IF EXISTS jev_pins;
             CREATE VIEW jev_pins AS SELECT 1 AS dummy;",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 5).unwrap();
        drop(conn);

        assert!(open(&fail_file).is_err(), "la migración con conflicto debe fallar y revertirse");
        let check = Connection::open(&fail_file).unwrap();
        let ver_after_fail: i64 = check.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(ver_after_fail, 5, "el rollback atómico debe preservar user_version=5");
        let sentinel: String = check
            .query_row("SELECT value FROM settings WHERE key='rollback_sentinel'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sentinel, "intacto-tras-fallo");
        drop(check);

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn h3_v6_to_v7_populated_upgrade_preserves_data_and_atomic_rollback() {
        let dir = std::env::temp_dir().join(format!("filigranas-v6v7-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("profile-v6.db");

        // 1. Poblar una BD real simulando un perfil v6 de main @ f78e7fc (sin tablas v7).
        let conn = open(&file).unwrap();
        set_setting(&conn, "h3_sentinel", "valor-previo-v6").unwrap();
        let session = create_session(&conn, "/proj/h3", "claude", "prov-h3", &["H3"]).unwrap();
        conn.execute(
            "INSERT INTO brain_entries(project, kind, title, body, source, share, created, updated) VALUES('/proj/h3', 'decision', 'Contrato H2', 'Preservado en v7', 'manual', 0, 200, 200)",
            [],
        )
        .unwrap();
        conn.execute_batch(
            "DROP TABLE IF EXISTS encargo_events;
             DROP TABLE IF EXISTS budget_ledger;
             DROP TABLE IF EXISTS jev_outcomes;
             DROP TABLE IF EXISTS brain_vectors;",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 6).unwrap();
        drop(conn);

        // 2. Reabrir: migra atómicamente v6 -> v7 preservando todos los datos y creando backup pre-v7.
        let conn = open(&file).unwrap();
        let ver: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(ver, SCHEMA_VERSION);
        assert_eq!(get_setting(&conn, "h3_sentinel").unwrap().as_deref(), Some("valor-previo-v6"));
        assert_eq!(super::session(&conn, session.id).unwrap().unwrap().provider_session, "prov-h3");
        let body: String = conn
            .query_row("SELECT body FROM brain_entries WHERE title='Contrato H2'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(body, "Preservado en v7");
        for tbl in ["encargo_events", "budget_ledger", "jev_outcomes", "jev_signals", "brain_vectors"] {
            let exists: bool = conn
                .query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)", [tbl], |r| r.get(0))
                .unwrap();
            assert!(exists, "falta tabla H3 v7 {tbl}");
        }
        for col in ["relevos", "intervenciones", "tests_delta", "hallazgos", "defecto_posterior", "fuente_aceptacion"] {
            let exists: bool = conn
                .query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('jev_outcomes') WHERE name=?1)", [col], |r| r.get(0))
                .unwrap();
            assert!(exists, "falta columna calidad v7 jev_outcomes.{col}");
        }
        for col in [
            "budget_tokens",
            "budget_usd",
            "isolation_mode",
            "admission_status",
            "admission_reason",
            "handoff_tx_id",
            "recipe",
            "parent_encargo_id",
        ] {
            let exists: bool = conn
                .query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('engineering_envelopes') WHERE name=?1)", [col], |r| r.get(0))
                .unwrap();
            assert!(exists, "falta columna H3 v7 engineering_envelopes.{col}");
        }
        drop(conn);

        // 3. Inyección de fallo en v6 -> v7: conflicto en `jev_outcomes` provoca rollback atómico total.
        let fail_file = dir.join("fail-v6v7.db");
        let conn = open(&fail_file).unwrap();
        set_setting(&conn, "v7_rollback_sentinel", "intacto-v6").unwrap();
        conn.execute_batch(
            "DROP TABLE IF EXISTS jev_outcomes;
             CREATE VIEW jev_outcomes AS SELECT 1 AS dummy;",
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 6).unwrap();
        drop(conn);

        assert!(open(&fail_file).is_err(), "la migración v6->v7 con conflicto debe revertirse");
        let check = Connection::open(&fail_file).unwrap();
        let ver_after: i64 = check.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(ver_after, 6, "rollback atómico debe preservar user_version=6");
        let sentinel: String = check
            .query_row("SELECT value FROM settings WHERE key='v7_rollback_sentinel'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sentinel, "intacto-v6");
        drop(check);

        std::fs::remove_dir_all(dir).unwrap();
    }
}

/// RF-28 / CA-03: perfiles históricos reales con datos sin vista activa (`docs/validacion-v41/persistencia.md`).
#[cfg(test)]
#[path = "../tests/persistencia_rf28/mod.rs"]
mod persistencia_rf28;
