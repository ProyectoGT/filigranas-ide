//! Logical registration identity; paths remain backend-authorized resources.
use crate::{db, err, workspace, CmdResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

fn invalid(message: impl Into<String>) -> rusqlite::Error {
    rusqlite::Error::SqliteFailure(
        rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_SCHEMA),
        Some(message.into()),
    )
}
pub(crate) fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    db::schema_step(conn, || {
        db::add_columns(conn, "projects", &[("project_id", "TEXT")])?;
        conn.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS projects_identity ON projects(project_id)",
        )?;
        db::add_columns(
            conn,
            "work_sessions",
            &[("project_id", "TEXT REFERENCES projects(project_id)")],
        )?;
        if !conn.prepare("SELECT 1 FROM pragma_foreign_key_list('work_sessions') WHERE \"table\"='projects' AND \"from\"='project_id' AND \"to\"='project_id'")?.exists([])? {
            return Err(invalid("falta la referencia de identidad de trabajo; esquema previo incompatible"));
        }
        // Historical metadata is not evidence that a repository exists or is authorized.
        conn.execute_batch(
            "INSERT INTO projects(path) SELECT DISTINCT w.project FROM work_sessions w
            WHERE NOT EXISTS(SELECT 1 FROM projects p WHERE p.path=w.project)",
        )?;
        let rows = conn
            .prepare("SELECT path,project_id FROM projects ORDER BY path")?
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (path, id) in rows {
            match id {
                Some(id) if !db::valid_identity_uuid(&id) => {
                    return Err(invalid("identidad de proyecto inválida; no se reemplazó"))
                }
                Some(_) => {}
                None => {
                    register(conn, &path)?;
                }
            }
        }
        if conn
            .prepare(
                "SELECT 1 FROM work_sessions w JOIN projects p ON p.path=w.project
            WHERE w.project_id IS NOT NULL AND w.project_id != p.project_id",
            )?
            .exists([])?
        {
            return Err(invalid("identidad de trabajo y ruta legacy discordantes"));
        }
        conn.execute_batch("UPDATE work_sessions SET project_id=(SELECT p.project_id FROM projects p WHERE p.path=work_sessions.project)
            WHERE project_id IS NULL")?;
        if conn
            .prepare(
                "SELECT 1 FROM work_sessions w LEFT JOIN projects p ON p.project_id=w.project_id
            WHERE w.project_id IS NULL OR p.path IS NULL OR p.path!=w.project",
            )?
            .exists([])?
        {
            return Err(invalid("trabajo sin identidad de proyecto coherente"));
        }
        Ok(())
    })
}

/// Only existing metadata writers/discovery call this, never the identity resolver.
pub(crate) fn register(conn: &Connection, path: &str) -> rusqlite::Result<String> {
    let existing = conn
        .query_row(
            "SELECT project_id FROM projects WHERE path=?1",
            [path],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?;
    if let Some(Some(id)) = existing {
        return if db::valid_identity_uuid(&id) {
            Ok(id)
        } else {
            Err(invalid("identidad de proyecto inválida; no se reemplazó"))
        };
    }
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute("INSERT INTO projects(path,project_id) VALUES(?1,?2)
        ON CONFLICT(path) DO UPDATE SET project_id=excluded.project_id WHERE projects.project_id IS NULL", params![path,id])?;
    registered(conn, path)
}

fn registered(conn: &Connection, path: &str) -> rusqlite::Result<String> {
    let id = conn
        .query_row(
            "SELECT project_id FROM projects WHERE path=?1",
            [path],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten()
        .ok_or_else(|| invalid("proyecto sin identidad registrada"))?;
    if !db::valid_identity_uuid(&id) {
        return Err(invalid("identidad de proyecto inválida; no se reemplazó"));
    }
    Ok(id)
}

pub(crate) fn authorized_id_for_path(conn: &Connection, path: &str) -> CmdResult<String> {
    let id = registered(conn, path).map_err(err)?;
    authorized_path(conn, path)?;
    Ok(id)
}
fn authorized_path(conn: &Connection, path: &str) -> CmdResult<()> {
    let backend = workspace::project_path(conn, path)?;
    if backend != path {
        return Err("ruta de proyecto discordante".into());
    }
    if workspace::is_outside_project(conn, path) { return Ok(()); }
    let root = workspace::root_of(conn)?;
    if !workspace::is_discovered_project(&root, std::path::Path::new(path)) {
        return Err("no es un repositorio principal descubierto en la raíz".into());
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum ContextKey {
    General {},
    Work {
        #[serde(rename = "workId")]
        work_id: String,
    },
}
#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum ContextResolution {
    Available {
        #[serde(rename = "hostId")]
        host_id: String,
        #[serde(rename = "projectId")]
        project_id: String,
        context: ContextKey,
        #[serde(rename = "projectPath")]
        project_path: String,
    },
    Unavailable {
        reason: String,
    },
}
fn unavailable(reason: &str) -> ContextResolution {
    ContextResolution::Unavailable {
        reason: reason.into(),
    }
}
fn work_id(value: &str) -> Option<i64> {
    value
        .parse::<i64>()
        .ok()
        .filter(|id| *id > 0 && id.to_string() == value)
}

pub(crate) fn resolve(
    conn: &Connection,
    expected_host_id: &str,
    project_id: &str,
    context: ContextKey,
) -> CmdResult<ContextResolution> {
    if !db::valid_identity_uuid(expected_host_id) || !db::valid_identity_uuid(project_id) {
        return Ok(unavailable("invalid_identity"));
    }
    // Host initialization belongs to startup; this read must not create even a missing host.
    let Some(host) = db::get_setting(conn, "runtime.host-id").map_err(err)? else {
        return Ok(unavailable("host_identity_unavailable"));
    };
    if !db::valid_identity_uuid(&host) {
        return Ok(unavailable("host_identity_invalid"));
    }
    if host != expected_host_id {
        return Ok(unavailable("host_mismatch"));
    }
    let project = conn
        .query_row(
            "SELECT path,archived FROM projects WHERE project_id=?1",
            [project_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)),
        )
        .optional()
        .map_err(err)?;
    let Some((path, archived)) = project else {
        return Ok(unavailable("project_unavailable"));
    };
    if archived {
        return Ok(unavailable("project_archived"));
    }
    if let ContextKey::Work { ref work_id } = context {
        let Some(id) = self::work_id(work_id) else {
            return Ok(unavailable("invalid_work_id"));
        };
        let work = conn
            .query_row(
                "SELECT project,project_id FROM work_sessions WHERE id=?1",
                [id],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
            )
            .optional()
            .map_err(err)?;
        if !matches!(work, Some((ref legacy, Some(ref identity))) if legacy == &path && identity == project_id)
        {
            return Ok(unavailable("context_mismatch"));
        }
    }
    if authorized_path(conn, &path).is_err() {
        return Ok(unavailable("project_path_unavailable"));
    }
    Ok(ContextResolution::Available {
        host_id: host,
        project_id: project_id.into(),
        context,
        project_path: path,
    })
}

#[tauri::command]
pub async fn workspace_context_identity(
    app: AppHandle,
    expected_host_id: String,
    project_id: String,
    context: ContextKey,
) -> CmdResult<ContextResolution> {
    crate::background_read(app, move |state| {
        resolve(
            &*state.db.lock().map_err(err)?,
            &expected_host_id,
            &project_id,
            context,
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("filigranas-identity-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&root).unwrap();
            Self(crate::paths::canonical(&root).unwrap())
        }
        fn path(&self, name: &str) -> String {
            crate::paths::to_string(&self.0.join(name))
        }
        fn repo(&self, name: &str) -> String {
            std::fs::create_dir_all(self.0.join(name).join(".git")).unwrap();
            self.path(name)
        }
        fn connection(&self) -> Connection {
            let conn = db::open(&self.0.join("profile.db")).unwrap();
            db::set_setting(&conn, "root", &crate::paths::to_string(&self.0)).unwrap();
            db::host_id(&conn).unwrap();
            conn
        }
        fn legacy(&self) -> Connection {
            let conn = Connection::open(self.0.join("profile.db")).unwrap();
            conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
                CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
                CREATE TABLE groups(id INTEGER PRIMARY KEY,name TEXT);
                CREATE TABLE projects(path TEXT PRIMARY KEY,group_id INTEGER REFERENCES groups(id),archived INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE sessions(id INTEGER PRIMARY KEY,project TEXT,provider_session TEXT,worktree TEXT,closed INTEGER);
                CREATE TABLE work_sessions(id INTEGER PRIMARY KEY,project TEXT NOT NULL,objective TEXT NOT NULL,branch TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'active');
                CREATE UNIQUE INDEX work_project_active ON work_sessions(project) WHERE state!='finished';
                CREATE TABLE work_agents(session_id INTEGER PRIMARY KEY REFERENCES sessions(id),work_id INTEGER REFERENCES work_sessions(id),paths TEXT);
                INSERT INTO sessions VALUES(71,'/legacy/repo','provider-native','/legacy/worktrees/keep',1);
                INSERT INTO work_sessions VALUES(42,'/legacy/repo','objetivo','feat/legacy','finished');
                INSERT INTO work_agents VALUES(71,42,'[\"src\"]');
                PRAGMA user_version=1;") .unwrap();
            conn
        }
        fn backups(&self) -> Vec<PathBuf> {
            std::fs::read_dir(&self.0)
                .unwrap()
                .map(|p| p.unwrap().path())
                .filter(|p| {
                    p.file_name()
                        .unwrap()
                        .to_string_lossy()
                        .contains(".pre-v")
                })
                .collect()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn available(result: ContextResolution) -> String {
        match result {
            ContextResolution::Available { project_path, .. } => project_path,
            other => panic!("{other:?}"),
        }
    }
    fn reason(result: ContextResolution) -> String {
        match result {
            ContextResolution::Unavailable { reason } => reason,
            other => panic!("{other:?}"),
        }
    }
    fn host(conn: &Connection) -> String {
        db::get_setting(conn, "runtime.host-id").unwrap().unwrap()
    }
    fn key(id: i64) -> ContextKey {
        ContextKey::Work {
            work_id: id.to_string(),
        }
    }

    #[test]
    fn new_database_general_and_finished_work_resolve_without_writes_or_resources() {
        let f = Fixture::new();
        let path = f.repo("repo");
        let conn = f.connection();
        let id = register(&conn, &path).unwrap();
        conn.execute("INSERT INTO work_sessions(id,project,project_id,objective,branch,state) VALUES(9,?1,?2,'o','feat/x','finished')", params![path,id]).unwrap();
        let changes = conn.total_changes();
        let before = std::fs::read_dir(&f.0).unwrap().count();
        assert_eq!(
            available(resolve(&conn, &host(&conn), &id, ContextKey::General {}).unwrap()),
            path
        );
        assert_eq!(
            available(resolve(&conn, &host(&conn), &id, key(9)).unwrap()),
            path
        );
        assert_eq!(conn.total_changes(), changes);
        assert_eq!(std::fs::read_dir(&f.0).unwrap().count(), before);
        assert!(Path::new(&path)
            .join(".git")
            .read_dir()
            .unwrap()
            .next()
            .is_none());
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            db::SCHEMA_VERSION
        );
    }
    #[test]
    fn version_one_backfills_historical_metadata_and_preserves_native_history_and_index() {
        let f = Fixture::new();
        let old = f.legacy();
        old.execute(
            "INSERT INTO settings VALUES('sentinel','committed WAL')",
            [],
        )
        .unwrap();
        let conn = db::open(&f.0.join("profile.db")).unwrap();
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            db::SCHEMA_VERSION
        );
        let id = registered(&conn, "/legacy/repo").unwrap();
        assert_eq!(
            conn.query_row(
                "SELECT project_id FROM work_sessions WHERE id=42",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            id
        );
        assert_eq!(
            conn.query_row(
                "SELECT provider_session||'|'||worktree FROM sessions WHERE id=71",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "provider-native|/legacy/worktrees/keep"
        );
        assert_eq!(
            conn.query_row(
                "SELECT work_id FROM work_agents WHERE session_id=71",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            42
        );
        conn.execute("INSERT INTO work_sessions(project,project_id,objective,branch) VALUES('/legacy/repo',?1,'next','feat/next')", [&id]).unwrap();
        assert!(conn.execute("INSERT INTO work_sessions(project,project_id,objective,branch) VALUES('/legacy/repo',?1,'duplicate','feat/dup')", [&id]).is_err());
        assert_eq!(f.backups().len(), 1);
        let backup = Connection::open_with_flags(
            &f.backups()[0],
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        assert_eq!(
            db::get_setting(&backup, "sentinel").unwrap().as_deref(),
            Some("committed WAL")
        );
        assert_eq!(
            backup
                .query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        // A v1-only fixture lacks capabilities, etc.; dispatch must not rerun v0 modules.
        assert!(!conn
            .prepare("SELECT 1 FROM sqlite_master WHERE name='browser_sessions'")
            .unwrap()
            .exists([])
            .unwrap());
        drop(conn);
        let reopened = db::open(&f.0.join("profile.db")).unwrap();
        assert_eq!(registered(&reopened, "/legacy/repo").unwrap(), id);
    }
    #[test]
    fn late_backfill_failure_rolls_back_schema_version_and_rows_with_backup() {
        let f = Fixture::new();
        let old = f.legacy();
        old.execute_batch("INSERT INTO projects(path) VALUES('/legacy/repo');
            CREATE TRIGGER fail_identity BEFORE UPDATE ON projects BEGIN SELECT RAISE(ABORT,'fixture identity failure'); END;").unwrap();
        assert!(db::open(&f.0.join("profile.db")).is_err());
        assert_eq!(
            old.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert!(!old
            .prepare("SELECT 1 FROM pragma_table_info('projects') WHERE name='project_id'")
            .unwrap()
            .exists([])
            .unwrap());
        assert_eq!(
            old.query_row(
                "SELECT COUNT(*) FROM work_sessions WHERE id=42 AND project='/legacy/repo'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        assert_eq!(f.backups().len(), 1);
    }
    #[test]
    fn malformed_or_duplicate_existing_uuid_is_not_repaired_by_migration() {
        for duplicate in [false, true] {
            let f = Fixture::new();
            let old = f.legacy();
            old.execute_batch("ALTER TABLE projects ADD COLUMN project_id TEXT")
                .unwrap();
            let id = if duplicate {
                uuid::Uuid::new_v4().to_string()
            } else {
                "damaged".into()
            };
            old.execute(
                "INSERT INTO projects(path,project_id) VALUES('/legacy/repo',?1)",
                [&id],
            )
            .unwrap();
            if duplicate {
                old.execute(
                    "INSERT INTO projects(path,project_id) VALUES('/other',?1)",
                    [&id],
                )
                .unwrap();
            }
            assert!(db::open(&f.0.join("profile.db")).is_err());
            assert_eq!(
                old.query_row(
                    "SELECT project_id FROM projects WHERE path='/legacy/repo'",
                    [],
                    |r| r.get::<_, String>(0)
                )
                .unwrap(),
                id
            );
            assert_eq!(
                old.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                    .unwrap(),
                1
            );
        }
    }
    #[test]
    fn partial_identity_column_without_foreign_key_is_not_promoted_to_version_two() {
        let f = Fixture::new();
        let old = f.legacy();
        old.execute_batch("ALTER TABLE work_sessions ADD COLUMN project_id TEXT")
            .unwrap();
        assert!(db::open(&f.0.join("profile.db")).is_err());
        assert_eq!(
            old.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert!(!old
            .prepare("SELECT 1 FROM pragma_table_info('projects') WHERE name='project_id'")
            .unwrap()
            .exists([])
            .unwrap());
    }
    #[test]
    fn preexisting_identity_disagreement_fails_migration_without_reassociation() {
        let f = Fixture::new();
        let old = f.legacy();
        old.execute_batch("ALTER TABLE projects ADD COLUMN project_id TEXT; CREATE UNIQUE INDEX projects_identity ON projects(project_id); ALTER TABLE work_sessions ADD COLUMN project_id TEXT REFERENCES projects(project_id)").unwrap();
        let a = uuid::Uuid::new_v4().to_string();
        let b = uuid::Uuid::new_v4().to_string();
        old.execute(
            "INSERT INTO projects(path,project_id) VALUES('/legacy/repo',?1),('/other',?2)",
            params![a, b],
        )
        .unwrap();
        old.execute("UPDATE work_sessions SET project_id=?1", [&b])
            .unwrap();
        assert!(db::open(&f.0.join("profile.db")).is_err());
        assert_eq!(
            old.query_row(
                "SELECT project_id FROM work_sessions WHERE id=42",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            b
        );
    }
    #[test]
    fn host_project_context_uuid_and_work_id_boundaries_are_strict() {
        let f = Fixture::new();
        let a = f.repo("a");
        let b = f.repo("b");
        let conn = f.connection();
        let ai = register(&conn, &a).unwrap();
        let bi = register(&conn, &b).unwrap();
        let h = host(&conn);
        conn.execute("INSERT INTO work_sessions(id,project,project_id,objective,branch) VALUES(4,?1,?2,'o','feat/a')",params![a,ai]).unwrap();
        assert_eq!(
            reason(
                resolve(
                    &conn,
                    &uuid::Uuid::new_v4().to_string(),
                    &ai,
                    ContextKey::General {}
                )
                .unwrap()
            ),
            "host_mismatch"
        );
        assert_eq!(
            reason(resolve(&conn, &h, &bi, key(4)).unwrap()),
            "context_mismatch"
        );
        assert_eq!(
            reason(resolve(&conn, &h, &ai, key(999)).unwrap()),
            "context_mismatch"
        );
        for value in [
            "4 ",
            "+4",
            "04",
            "0",
            "-1",
            "9223372036854775808",
            "c4",
            "provider",
            "4.0",
        ] {
            assert_eq!(
                reason(
                    resolve(
                        &conn,
                        &h,
                        &ai,
                        ContextKey::Work {
                            work_id: value.into()
                        }
                    )
                    .unwrap()
                ),
                "invalid_work_id"
            );
        }
        assert_eq!(
            reason(
                resolve(
                    &conn,
                    &h,
                    "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
                    ContextKey::General {}
                )
                .unwrap()
            ),
            "invalid_identity"
        );
        assert_eq!(
            reason(
                resolve(
                    &conn,
                    &h,
                    "00000000-0000-4000-0000-000000000001",
                    ContextKey::General {}
                )
                .unwrap()
            ),
            "invalid_identity"
        );
        assert!(serde_json::from_value::<ContextKey>(
            serde_json::json!({"kind":"general","workId":"4"})
        )
        .is_err());
        let changes = conn.total_changes();
        conn.execute("DELETE FROM settings WHERE key='runtime.host-id'", [])
            .unwrap();
        let after_delete = conn.total_changes();
        assert_eq!(
            reason(resolve(&conn, &h, &ai, ContextKey::General {}).unwrap()),
            "host_identity_unavailable"
        );
        assert_eq!(conn.total_changes(), after_delete);
        assert!(after_delete > changes);
    }
    #[test]
    fn current_root_archived_missing_and_legacy_path_mismatch_are_unavailable() {
        let f = Fixture::new();
        let path = f.repo("repo");
        let conn = f.connection();
        let id = register(&conn, &path).unwrap();
        let h = host(&conn);
        conn.execute("INSERT INTO work_sessions(id,project,project_id,objective,branch) VALUES(1,'/different',?1,'o','feat/x')",[&id]).unwrap();
        assert_eq!(
            reason(resolve(&conn, &h, &id, key(1)).unwrap()),
            "context_mismatch"
        );
        conn.execute("UPDATE projects SET archived=1 WHERE project_id=?1", [&id])
            .unwrap();
        assert_eq!(
            reason(resolve(&conn, &h, &id, ContextKey::General {}).unwrap()),
            "project_archived"
        );
        conn.execute("UPDATE projects SET archived=0 WHERE project_id=?1", [&id])
            .unwrap();
        let other = f.0.join("otherroot");
        std::fs::create_dir(&other).unwrap();
        db::set_setting(&conn, "root", &crate::paths::to_string(&other)).unwrap();
        assert_eq!(
            reason(resolve(&conn, &h, &id, ContextKey::General {}).unwrap()),
            "project_path_unavailable"
        );
        db::set_setting(&conn, "root", &crate::paths::to_string(&f.0)).unwrap();
        std::fs::rename(&path, f.0.join("moved")).unwrap();
        assert_eq!(
            reason(resolve(&conn, &h, &id, ContextKey::General {}).unwrap()),
            "project_path_unavailable"
        );
        assert_ne!(register(&conn, &f.path("moved")).unwrap(), id);
        assert_eq!(registered(&conn, &path).unwrap(), id);
        assert!(!f.0.join("repo").exists());
    }
    #[test]
    fn resolver_rejects_non_discovered_resources_without_recreating_them() {
        let f = Fixture::new();
        let conn = f.connection();
        let h = host(&conn);
        let names = [
            "plain",
            "linked",
            "a/b/c/deep",
            ".hidden/repo",
            "node_modules/repo",
            "parent/child",
        ];
        for name in names {
            f.repo(name);
        }
        f.repo("parent");
        std::fs::remove_dir_all(f.0.join("plain/.git")).unwrap();
        std::fs::remove_dir_all(f.0.join("linked/.git")).unwrap();
        std::fs::write(f.0.join("linked/.git"), "gitdir: legacy-worktree").unwrap();
        for name in names {
            let path = f.path(name);
            let id = register(&conn, &path).unwrap();
            assert_eq!(
                reason(resolve(&conn, &h, &id, ContextKey::General {}).unwrap()),
                "project_path_unavailable",
                "{name}"
            );
        }
        #[cfg(unix)]
        {
            let outside = Fixture::new();
            let external = outside.repo("external");
            std::os::unix::fs::symlink(&external, f.0.join("escape")).unwrap();
            std::os::unix::fs::symlink(f.0.join("parent"), f.0.join("alias")).unwrap();
            for name in ["escape", "alias"] {
                let id = register(&conn, &f.path(name)).unwrap();
                assert_eq!(
                    reason(resolve(&conn, &h, &id, ContextKey::General {}).unwrap()),
                    "project_path_unavailable"
                );
            }
        }
    }
    #[test]
    fn future_version_is_rejected_before_writes_and_historical_resource_is_not_live() {
        let f = Fixture::new();
        let old = f.legacy();
        drop(old);
        let conn = db::open(&f.0.join("profile.db")).unwrap();
        let id = registered(&conn, "/legacy/repo").unwrap();
        let h = db::host_id(&conn).unwrap();
        db::set_setting(&conn, "root", &crate::paths::to_string(&f.0)).unwrap();
        let changes = conn.total_changes();
        assert_eq!(
            reason(resolve(&conn, &h, &id, key(42)).unwrap()),
            "project_path_unavailable"
        );
        assert_eq!(conn.total_changes(), changes);
        let backups = f.backups().len();
        conn.pragma_update(None, "user_version", db::SCHEMA_VERSION + 1).unwrap();
        assert!(db::open(&f.0.join("profile.db")).is_err());
        assert_eq!(f.backups().len(), backups);
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            db::SCHEMA_VERSION + 1
        );
    }
    #[test]
    fn foreign_key_and_live_corrupt_identity_fail_explicitly() {
        let f = Fixture::new();
        let path = f.repo("repo");
        let conn = f.connection();
        let id = register(&conn, &path).unwrap();
        assert!(conn.execute("INSERT INTO work_sessions(project,project_id,objective,branch) VALUES(?1,?2,'o','feat/x')",params![path,uuid::Uuid::new_v4().to_string()]).is_err());
        conn.execute(
            "UPDATE projects SET project_id='corrupt' WHERE project_id=?1",
            [&id],
        )
        .unwrap();
        assert!(register(&conn, &path).is_err());
        assert_eq!(
            conn.query_row(
                "SELECT project_id FROM projects WHERE path=?1",
                [&path],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "corrupt"
        );
    }
}

/// RF-02 / CA-04 / CA-08: identidad lógica y aislamiento A/B (`docs/validacion-v41/escritorio-nucleo.md`).
#[cfg(test)]
#[path = "../tests/escritorio_nucleo_v41/project_identity.rs"]
mod escritorio_nucleo_v41;
