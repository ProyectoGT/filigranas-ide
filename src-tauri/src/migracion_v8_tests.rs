//! Pruebas exhaustivas de la migración SQLite v7 → v8 (H4.10).
//!
//! Valida con una base v7 sintética representativa (sesiones, tareas, Brain,
//! aprobaciones, Remote, tokens heredados y capturas de Studio de varios MiB):
//! - copia previa `.pre-v8-*.sqlite3` completa y legible con WAL pendiente;
//! - `PRAGMA integrity_check` y `PRAGMA foreign_key_check` antes y después;
//! - conteos exactos y huellas SHA-256 de contenido antes y después;
//! - idempotencia al reabrir y al repetir `integrations::migrations::run`;
//! - aborto seguro cuando falla la copia previa o el destino no admite escritura;
//! - corte a mitad de migración y reversión atómica sin columnas a medias;
//! - restauración real de la copia previa y semántica de vuelta a v7 cuando
//!   existen datos externalizados fuera de SQLite (llavero y artefactos en disco).

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OpenFlags};
use sha2::{Digest, Sha256};

use crate::db::{self, SCHEMA_VERSION};
use crate::dokploy;
use crate::integrations::{migrations, secrets};
use crate::studio;

struct TestProfile(PathBuf);

impl TestProfile {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-mig-v8-{tag}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("crear directorio temporal de perfil");
        Self(dir)
    }

    fn db_path(&self) -> PathBuf {
        self.0.join("filigranas.db")
    }

    fn backups(&self) -> Vec<PathBuf> {
        let mut found: Vec<_> = fs::read_dir(&self.0)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("filigranas.db.pre-v8-") && n.ends_with(".sqlite3"))
            })
            .collect();
        found.sort();
        found
    }
}

impl Drop for TestProfile {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    format!("{:x}", h.finalize())
}

fn user_version(conn: &Connection) -> i64 {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap()
}

fn assert_sqlite_healthy(conn: &Connection) {
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
    assert_eq!(integrity, "ok", "PRAGMA integrity_check debe ser 'ok'");
    let fk_violations: Vec<(String, i64, String, i64)> = conn
        .prepare("PRAGMA foreign_key_check")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(fk_violations.is_empty(), "PRAGMA foreign_key_check encontró violaciones: {fk_violations:?}");
}

/// Genera un PNG válido y determinista de al menos `min_bytes` (varios MiB)
/// usando compresión mínima (`Compression::Fast` + ruido determinista) para
/// representar capturas pesadas de Studio en v7 sin tardar en tests.
fn synthetic_large_png(seed: u8, width: u32, height: u32) -> Vec<u8> {
    let mut raw = vec![0u8; (width as usize) * (height as usize) * 4];
    let mut state: u32 = 0x9E37_79B9u32 ^ u32::from(seed).wrapping_mul(0x0101_0101);
    for chunk in raw.as_chunks_mut::<4>().0 {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        chunk[0] = (state >> 24) as u8;
        chunk[1] = (state >> 16) as u8;
        chunk[2] = (state >> 8) as u8;
        chunk[3] = 255;
    }
    let mut out = Vec::with_capacity(raw.len() + 1024);
    {
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut writer = enc.write_header().expect("cabecera PNG");
        writer.write_image_data(&raw).expect("escribir píxeles PNG");
    }
    out
}

/// Revierte una base recién abierta por el código actual al estado exacto v7
/// (`origin/main @ a83bb8a`), eliminando únicamente los pasos v8 de `automation::migrate_h4`.
fn downgrade_schema_to_v7(conn: &Connection) {
    conn.execute_batch(
        "DROP INDEX IF EXISTS automation_actions_idempotency;
         ALTER TABLE automation_actions DROP COLUMN encargo_id;
         ALTER TABLE automation_actions DROP COLUMN operation;
         ALTER TABLE automation_actions DROP COLUMN idempotency_key;
         PRAGMA user_version = 7;",
    )
    .expect("bajar esquema a v7");
}

#[derive(Debug, PartialEq, Eq)]
struct ProfileSnapshot {
    counts: BTreeMap<&'static str, i64>,
    settings_hash: String,
    sessions_hash: String,
    tasks_hash: String,
    brain_hash: String,
    approvals_hash: String,
    remote_hash: String,
    studio_shot_hashes: Vec<(i64, usize, String)>,
    studio_ref_hashes: Vec<(i64, usize, String)>,
}

fn capture_snapshot(conn: &Connection) -> ProfileSnapshot {
    let tables = [
        "projects",
        "sessions",
        "chat_history",
        "task_plans",
        "tasks",
        "task_sessions",
        "brain_entries",
        "brain_inferences",
        "session_permission_modes",
        "automation_roots",
        "automation_actions",
        "dokploy_links",
        "dokploy_approvals",
        "qa_sessions",
        "qa_mutation_approvals",
        "remote_invites",
        "remote_devices",
        "remote_device_projects",
        "design_screens",
        "design_shots",
        "design_references",
        "studio_artifacts",
    ];
    let mut counts = BTreeMap::new();
    for table in tables {
        let n: i64 = conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap();
        counts.insert(table, n);
    }

    let hash_query = |sql: &str| -> String {
        let mut stmt = conn.prepare(sql).unwrap();
        let rows: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        sha256_hex(rows.join("\n").as_bytes())
    };

    let settings_hash = hash_query(
        "SELECT key || '=' || value FROM settings
         WHERE key NOT IN ('dokploy.api_token', 'dokploy_api_token', 'dokploy.token', 'db.h4_schema_rev')
           AND key NOT LIKE 'dokploy.token.%'
         ORDER BY key",
    );
    let sessions_hash = hash_query("SELECT id || '|' || project || '|' || engine || '|' || name || '|' || provider_session FROM sessions ORDER BY id");
    let tasks_hash = hash_query("SELECT id || '|' || project || '|' || title || '|' || status || '|' || priority FROM tasks ORDER BY id");
    let brain_hash = hash_query("SELECT id || '|' || coalesce(project,'') || '|' || kind || '|' || title || '|' || body FROM brain_entries ORDER BY id");
    let approvals_hash = hash_query(
        "SELECT 'perm:' || session_id || ':' || mode FROM session_permission_modes
         UNION ALL
         SELECT 'dok:' || token_hash || ':' || action || ':' || revision_sha FROM dokploy_approvals
         UNION ALL
         SELECT 'qa:' || token_hash || ':' || session_id FROM qa_mutation_approvals
         UNION ALL
         SELECT 'auto:' || root_id || ':' || kind || ':' || provider || ':' || target_key FROM automation_actions
         ORDER BY 1",
    );
    let remote_hash = hash_query(
        "SELECT 'dev:' || id || ':' || device_name || ':' || token_hash FROM remote_devices ORDER BY id",
    );

    let studio_shot_hashes: Vec<(i64, usize, String)> = conn
        .prepare("SELECT id, png FROM design_shots ORDER BY id")
        .unwrap()
        .query_map([], |r| {
            let id: i64 = r.get(0)?;
            let blob: Vec<u8> = r.get(1)?;
            Ok((id, blob.len(), sha256_hex(&blob)))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();

    let studio_ref_hashes: Vec<(i64, usize, String)> = conn
        .prepare("SELECT id, bytes FROM design_references ORDER BY id")
        .unwrap()
        .query_map([], |r| {
            let id: i64 = r.get(0)?;
            let blob: Vec<u8> = r.get(1)?;
            Ok((id, blob.len(), sha256_hex(&blob)))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();

    ProfileSnapshot {
        counts,
        settings_hash,
        sessions_hash,
        tasks_hash,
        brain_hash,
        approvals_hash,
        remote_hash,
        studio_shot_hashes,
        studio_ref_hashes,
    }
}

/// Crea una base v7 poblada con datos sintéticos representativos y capturas
/// PNG de varios MiB (total > 5 MiB en SQLite).
fn populate_synthetic_v7(db_path: &Path) -> (ProfileSnapshot, Vec<u8>) {
    let conn = db::open(db_path).expect("inicializar esquema base");
    downgrade_schema_to_v7(&conn);

    // 1. Proyectos, sesiones e historial de chat
    conn.execute_batch(
        "INSERT INTO projects(path, archived) VALUES
           ('/proyectos/alpha', 0),
           ('/proyectos/beta', 0);
         INSERT INTO sessions(id, project, engine, name, provider_session, effort) VALUES
           (1, '/proyectos/alpha', 'claude', 'Sesión principal', 'prov-claude-001', 'high'),
           (2, '/proyectos/beta', 'codex', 'Revisión CI', 'prov-codex-002', 'medium');
         INSERT INTO chat_history(scope, items) VALUES
           ('session:1', '[{\"role\":\"user\",\"text\":\"Verifica migración v7\"}]'),
           ('pm:/proyectos/alpha', '[{\"role\":\"assistant\",\"text\":\"Plan preparado\"}]');",
    )
    .expect("insertar proyectos y sesiones");

    // 2. Planes y tareas
    conn.execute_batch(
        "INSERT INTO task_plans(id, project, title, goal, criteria) VALUES
           (1, '/proyectos/alpha', 'Entrega H4', 'Validar persistencia', 'Cero pérdidas');
         INSERT INTO tasks(id, project, plan_id, title, goal, criteria, priority, risk, status) VALUES
           (10, '/proyectos/alpha', 1, 'Migrar esquema', 'Subir a v8', 'integrity_check ok', 'high', 'medium', 'in_progress'),
           (11, '/proyectos/beta', NULL, 'Revisar staging', 'Verificar health', 'HTTP 200', 'medium', 'low', 'pending');
         INSERT INTO task_sessions(session_id, task_id) VALUES (1, 10), (2, 11);",
    )
    .expect("insertar tareas");

    // 3. Brain
    conn.execute_batch(
        "INSERT INTO brain_entries(id, project, task, kind, title, body, source, share) VALUES
           (100, '/proyectos/alpha', 10, 'decision', 'Respaldo obligatorio', 'VACUUM INTO antes de migrar', 'user', 1),
           (101, '/proyectos/beta', 11, 'constraint', 'Sin producción automática', 'Solo staging bajo política', 'user', 1);
         INSERT INTO brain_inferences(project, title, draft) VALUES
           ('/proyectos/alpha', 'Resumen H4', 'Borrador sintético de inferencia');",
    )
    .expect("insertar Brain");

    // 4. Aprobaciones y automatización
    conn.execute_batch(
        "INSERT INTO session_permission_modes(session_id, mode) VALUES (1, 'ask'), (2, 'auto_safe');
         INSERT INTO automation_roots(root_id, project, incident_key, objective, policy, status) VALUES
           ('root-alpha-1', '/proyectos/alpha', 'inc-ci-42', 'Reparar CI', 'staging_only', 'active');
         INSERT INTO automation_actions(root_id, kind, provider, target_key, intent_json, status) VALUES
           ('root-alpha-1', 'repair', 'github', 'repo/alpha#42', '{\"sha\":\"abc1234\"}', 'succeeded');
         INSERT INTO dokploy_links(id, project, environment, app_id, endpoint_url) VALUES
           (1, '/proyectos/alpha', 'staging', 'app-stg-01', 'https://staging.example.invalid');
         INSERT INTO dokploy_approvals(token_hash, link_id, action, revision_sha, expires_at) VALUES
           ('sha256-dok-appr-1', 1, 'deploy', '1111111111111111111111111111111111111111', 1893456000);
         INSERT INTO qa_sessions(id, project, workspace_id, page_key, lease_holder, status) VALUES
           (1, '/proyectos/alpha', 'ws-1', 'main', 'agent', 'idle');
         INSERT INTO qa_mutation_approvals(token_hash, session_id, origin, action_kind, target_selector, action_summary, expires_at) VALUES
           ('sha256-qa-appr-1', 1, 'http://127.0.0.1:4173', 'click', 'button#deploy', 'Aprobación sintética QA', 1893456000);",
    )
    .expect("insertar aprobaciones y automatización");

    // 5. Remote (dispositivo heredado no-mTLS + dispositivo mTLS spki)
    conn.execute_batch(
        "INSERT INTO remote_invites(id, code_hash, host_id, host_fingerprint, created_at, expires_at) VALUES
           (1, 'invite-hash-v7', 'host-mac-01', 'fp-mac-01', 1760000000, 1760000300);
         INSERT INTO remote_devices(id, device_name, token_hash, host_id, created_at, last_seen_at) VALUES
           (1, 'ThinkPad heredado', 'legacy-bearer-hash-v7', 'host-mac-01', 1760000010, 1760000100),
           (2, 'ThinkPad mTLS', 'spki:abcdef0123456789', 'host-mac-01', 1760000020, 1760000200);
         INSERT INTO remote_leases(host_id, resource_key, device_id, generation, acquired_at) VALUES
           ('host-mac-01', 'pty:1', 1, 1, 1760000100);
         INSERT INTO remote_device_projects(device_id, project, role, granted_at) VALUES
           (1, '/proyectos/alpha', 'control', 1760000050),
           (2, '/proyectos/alpha', 'read', 1760000060);",
    )
    .expect("insertar Remote");

    // 6. Tokens heredados en `settings` (sintéticos, nunca reales)
    db::set_setting(&conn, "dokploy.api_token", "dk-synthetic-legacy-v7-default").unwrap();
    db::set_setting(&conn, "dokploy.token.staging-eu", "dk-synthetic-legacy-v7-staging").unwrap();
    db::set_setting(&conn, "cloudflare.api_token", "cf-synthetic-legacy-v7-zone").unwrap();
    db::set_setting(&conn, "ui.theme", "contraluz-dark").unwrap();

    // 7. Capturas de Studio de varios MiB (~2,4 MiB + ~3,0 MiB + referencia ~1,2 MiB)
    let png_large_1 = synthetic_large_png(1, 800, 760);
    let png_large_2 = synthetic_large_png(2, 900, 840);
    let ref_blob = vec![0xA5u8; 1_250_000];
    assert!(png_large_1.len() >= 2 * 1024 * 1024, "captura 1 debe superar 2 MiB (fue {})", png_large_1.len());
    assert!(png_large_2.len() >= 2 * 1024 * 1024, "captura 2 debe superar 2 MiB (fue {})", png_large_2.len());

    conn.execute(
        "INSERT INTO design_screens(id, project, name, url, constraints) VALUES (1, '/proyectos/alpha', 'Panel control', 'http://127.0.0.1:4173', '1440x900')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO design_shots(id, screen, png, width, height, source, url, note) VALUES (1, 1, ?1, 800, 760, 'Chrome', 'http://127.0.0.1:4173', 'Captura principal v7')",
        params![&png_large_1],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO design_shots(id, screen, png, width, height, source, url, note) VALUES (2, 1, ?1, 900, 840, 'PNG importado', NULL, 'Segunda captura pesada v7')",
        params![&png_large_2],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO design_references(id, screen, name, mime, bytes) VALUES (1, 1, 'guia-visual.bin', 'application/octet-stream', ?1)",
        params![&ref_blob],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO studio_artifacts(project, logical_key, version, title, mime, sha256, bytes, blob_path)
         VALUES ('/proyectos/alpha', 'mockup-home', 1, 'Mockup inicio', 'text/html', ?1, 128, 'artifacts/mockup-home.html')",
        params![sha256_hex(b"<html><body>v7</body></html>")],
    )
    .unwrap();

    // Garantizar que el estado base quede en disco y luego dejar tramas pendientes en WAL.
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").unwrap();
    let reader = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    reader.execute_batch("BEGIN DEFERRED; SELECT count(*) FROM settings;").unwrap();

    conn.execute_batch("PRAGMA wal_autocheckpoint = 0;").unwrap();
    db::set_setting(&conn, "wal_pending_sentinel", "presente-solo-en-wal-v7").unwrap();
    let wal_path = PathBuf::from(format!("{}-wal", db_path.display()));
    let wal_size = fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
    assert!(wal_size > 0, "debe haber tramas pendientes en -wal antes de migrar");

    assert_sqlite_healthy(&conn);
    assert_eq!(user_version(&conn), 7);
    let snapshot = capture_snapshot(&conn);

    // Cerrar lector antes de soltar el escritor; el autocheckpoint sigue desactivado
    // y verificamos que la copia previa capture `wal_pending_sentinel`.
    drop(reader);
    drop(conn);
    (snapshot, png_large_1)
}

#[test]
fn v7_to_v8_full_synthetic_profile_preserves_data_wal_and_studio_blobs() {
    let profile = TestProfile::new("full");
    let db_path = profile.db_path();
    let (before, png_1_bytes) = populate_synthetic_v7(&db_path);

    // Ejecutar migración real v7 -> v8
    let conn = db::open(&db_path).expect("migrar v7 -> v8");
    assert_eq!(user_version(&conn), SCHEMA_VERSION);
    assert_sqlite_healthy(&conn);

    // Verificar nuevas columnas e índice único de v8
    let v8_cols: i64 = conn
        .query_row(
            "SELECT count(*) FROM pragma_table_info('automation_actions')
             WHERE name IN ('encargo_id', 'operation', 'idempotency_key')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(v8_cols, 3, "v8 debe añadir encargo_id, operation e idempotency_key");
    let has_idx: bool = conn
        .prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='automation_actions_idempotency'")
        .unwrap()
        .exists([])
        .unwrap();
    assert!(has_idx, "v8 debe crear el índice único automation_actions_idempotency");

    // Verificar conteos exactos y huellas SHA-256 antes y después
    let after = capture_snapshot(&conn);
    assert_eq!(after, before, "la migración v7 -> v8 debe preservar el 100 % de conteos, textos y BLOBs");
    assert_eq!(
        db::get_setting(&conn, "wal_pending_sentinel").unwrap().as_deref(),
        Some("presente-solo-en-wal-v7")
    );
    drop(conn);

    // Verificar copia previa `.pre-v8-*.sqlite3` completa, legible y con los datos WAL + PNGs
    let backups = profile.backups();
    assert_eq!(backups.len(), 1, "debe generarse exactamente una copia pre-v8");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&backups[0]).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "la copia pre-v8 debe tener permisos 0o600 en Unix");
    }

    let backup_conn = Connection::open_with_flags(&backups[0], OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    assert_eq!(user_version(&backup_conn), 7, "la copia previa debe conservar user_version = 7");
    assert_sqlite_healthy(&backup_conn);
    let backup_snapshot = capture_snapshot(&backup_conn);
    assert_eq!(backup_snapshot, before, "la copia previa debe contener todos los datos v7 incluyendo WAL pendiente");
    let backup_png_1: Vec<u8> = backup_conn
        .query_row("SELECT png FROM design_shots WHERE id = 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sha256_hex(&backup_png_1), sha256_hex(&png_1_bytes));
}

#[test]
fn v7_to_v8_is_idempotent_on_reopen_and_repeated_migration() {
    let profile = TestProfile::new("idempotent");
    let db_path = profile.db_path();
    let (before, _) = populate_synthetic_v7(&db_path);

    let first = db::open(&db_path).expect("primera apertura v7 -> v8");
    assert_eq!(user_version(&first), SCHEMA_VERSION);
    assert_eq!(profile.backups().len(), 1);
    drop(first);

    // Reabrir dos veces ya en v8: sin nuevas copias ni cambios en datos
    for _ in 0..2 {
        let reopened = db::open(&db_path).expect("reapertura idempotente en v8");
        assert_eq!(user_version(&reopened), SCHEMA_VERSION);
        assert_sqlite_healthy(&reopened);
        assert_eq!(capture_snapshot(&reopened), before);
        // Repetir los pasos aditivos H4 explícitamente también es idempotente
        migrations::run(&reopened).expect("repetir integrations::migrations::run debe ser idempotente");
        assert_sqlite_healthy(&reopened);
        assert_eq!(capture_snapshot(&reopened), before);
    }
    assert_eq!(profile.backups().len(), 1, "reabrir en v8 no debe crear copias redundantes");
}

#[test]
fn v7_to_v8_aborts_cleanly_when_backup_fails_or_destination_is_unwritable() {
    let profile = TestProfile::new("backup-fail");
    let db_path = profile.db_path();
    let (before, _) = populate_synthetic_v7(&db_path);

    // 1. Fallo directo al crear copia en destino inexistente/inaccesible (simula disco lleno o EACCES)
    let conn = Connection::open(&db_path).unwrap();
    let err = db::backup_database_snapshot(&conn, &db_path, "subdirectorio-inexistente/pre-v8")
        .expect_err("la copia previa debe fallar si no puede reservar el archivo");
    assert!(
        err.to_string().contains("no se pudo reservar copia de seguridad"),
        "error inesperado: {err}"
    );
    assert_eq!(user_version(&conn), 7, "un fallo de copia no debe alterar user_version");
    assert_eq!(capture_snapshot(&conn), before);
    assert!(profile.backups().is_empty(), "no debe quedar ninguna copia parcial tras fallo");
    drop(conn);

    // 2. En Unix, además bloqueamos escritura en el directorio completo para verificar
    //    que `db::open` aborta antes de migrar.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&profile.0, fs::Permissions::from_mode(0o500)).unwrap();
        let open_res = db::open(&db_path);
        fs::set_permissions(&profile.0, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(open_res.is_err(), "db::open debe abortar si el directorio no permite crear copia");
        let check = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(user_version(&check), 7);
        assert_eq!(capture_snapshot(&check), before);
        assert!(profile.backups().is_empty());
    }
}

#[test]
fn v7_to_v8_rolls_back_atomically_on_mid_migration_failure_and_simulated_crash() {
    // Caso A: fallo a mitad de migración (después de añadir columnas, falla el índice único por colisión)
    let profile_fail = TestProfile::new("mid-fail");
    let db_path = profile_fail.db_path();
    let (before, _) = populate_synthetic_v7(&db_path);

    {
        let conn = Connection::open(&db_path).unwrap();
        // Provoca fallo exactamente al crear `automation_actions_idempotency` tras `add_columns`.
        conn.execute_batch("CREATE TABLE automation_actions_idempotency(bloqueo TEXT);").unwrap();
    }

    let err = db::open(&db_path).expect_err("debe fallar y revertir atómicamente");
    assert!(!err.to_string().is_empty());

    let check = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    assert_eq!(user_version(&check), 7, "el rollback atómico debe dejar user_version en 7");
    let partial_cols: i64 = check
        .query_row(
            "SELECT count(*) FROM pragma_table_info('automation_actions')
             WHERE name IN ('encargo_id', 'operation', 'idempotency_key')",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(partial_cols, 0, "no deben quedar columnas v8 a medias tras rollback");
    assert_sqlite_healthy(&check);
    assert_eq!(capture_snapshot(&check), before, "los datos v7 deben quedar íntegros tras el fallo");
    assert_eq!(profile_fail.backups().len(), 1, "la copia previa debe conservarse tras un fallo");
    drop(check);

    // Caso B: corte abrupto (transacción v8 iniciada y abandonada sin commit, simulando SIGKILL/corte eléctrico)
    let profile_crash = TestProfile::new("crash");
    let crash_db = profile_crash.db_path();
    let (crash_before, _) = populate_synthetic_v7(&crash_db);
    {
        let conn = Connection::open(&crash_db).unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        migrations::run(&tx).unwrap();
        // Abandono explícito sin commit (drop de tx = ROLLBACK automático en SQLite / journal recovery)
        drop(tx);
    }
    let after_crash = Connection::open_with_flags(&crash_db, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    assert_eq!(user_version(&after_crash), 7, "un corte sin commit debe dejar user_version en 7");
    assert_sqlite_healthy(&after_crash);
    assert_eq!(capture_snapshot(&after_crash), crash_before);
    drop(after_crash);

    // Tras el corte, una reapertura normal con `db::open` migra limpiamente a v8
    let recovered = db::open(&crash_db).expect("migración limpia tras corte previo");
    assert_eq!(user_version(&recovered), SCHEMA_VERSION);
    assert_sqlite_healthy(&recovered);
    assert_eq!(capture_snapshot(&recovered), crash_before);
}

#[test]
fn v7_backup_restore_recovers_externalized_tokens_and_studio_blobs_for_main_v7() {
    let profile = TestProfile::new("restore-ext");
    let db_path = profile.db_path();
    let (before, png_1_bytes) = populate_synthetic_v7(&db_path);

    // 1. Migrar a v8
    let conn = db::open(&db_path).expect("migrar v7 -> v8");
    assert_eq!(user_version(&conn), SCHEMA_VERSION);

    // 2. Simular efectos externos propios de H4 tras abrir v8:
    //    a) Token heredado movido de SQLite `settings` al llavero (`integrations::secrets`)
    //       (si `dokploy::migrate_h4` ya está integrado, puede haberlo trasladado ya)
    let legacy_token = db::get_setting(&conn, "dokploy.api_token")
        .unwrap()
        .unwrap_or_else(|| "dk-synthetic-legacy-v7-default".to_string());
    let key_name = format!("mig-v8-test-{}", uuid::Uuid::new_v4());
    let secret = secrets::Secret::new(&legacy_token).unwrap();
    secrets::save("dokploy", &key_name, &secret).unwrap();
    conn.execute("DELETE FROM settings WHERE key = 'dokploy.api_token'", []).unwrap();

    //    b) Captura Studio de varios MiB extraída a disco (`artifacts/<sha256>`) y vaciada en SQLite
    let artifacts_dir = profile.0.join("artifacts");
    fs::create_dir_all(&artifacts_dir).unwrap();
    let png_hash = sha256_hex(&png_1_bytes);
    let artifact_file = artifacts_dir.join(&png_hash);
    fs::write(&artifact_file, &png_1_bytes).unwrap();
    assert_eq!(sha256_hex(&fs::read(&artifact_file).unwrap()), png_hash);
    conn.execute("UPDATE design_shots SET png = X'' WHERE id = 1", []).unwrap();

    // Confirmar que en v8 los datos salieron de SQLite
    assert_eq!(db::get_setting(&conn, "dokploy.api_token").unwrap(), None);
    let v8_blob_len: i64 = conn
        .query_row("SELECT length(png) FROM design_shots WHERE id = 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(v8_blob_len, 0);
    drop(conn);

    // 3. Simular rechazo si un binario v7 (`origin/main`) intenta abrir directamente la base v8
    let v8_reader = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let v8_ver = user_version(&v8_reader);
    assert!(v8_ver > 7, "un binario v7 rechaza abrir directamente user_version={v8_ver}");
    drop(v8_reader);

    // 4. Restaurar la copia `.pre-v8-*.sqlite3` para volver a v7 (`main`)
    let backups = profile.backups();
    assert_eq!(backups.len(), 1);
    let restored_v7 = profile.0.join("restored-main-v7.db");
    fs::copy(&backups[0], &restored_v7).unwrap();

    let v7_conn = Connection::open(&restored_v7).unwrap();
    assert_eq!(user_version(&v7_conn), 7);
    assert_sqlite_healthy(&v7_conn);
    assert_eq!(capture_snapshot(&v7_conn), before);
    // El token heredado vuelve a estar en `settings` para que v7 pueda leerlo
    assert_eq!(
        db::get_setting(&v7_conn, "dokploy.api_token").unwrap().as_deref(),
        Some("dk-synthetic-legacy-v7-default")
    );
    // La captura PNG completa de varios MiB vuelve a estar en `design_shots.png`
    let restored_png: Vec<u8> = v7_conn
        .query_row("SELECT png FROM design_shots WHERE id = 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sha256_hex(&restored_png), png_hash);
    drop(v7_conn);

    // 5. Documentado y verificado: los artefactos ya escritos en disco y el secreto en llavero
    //    permanecen como huérfanos inocuos al restaurar v7, y pueden limpiarse explícitamente.
    assert!(artifact_file.exists(), "el artefacto en disco sigue presente como huérfano inocuo");
    assert_eq!(
        secrets::read("dokploy", &key_name).unwrap().expose(),
        "dk-synthetic-legacy-v7-default"
    );
    secrets::delete("dokploy", &key_name).unwrap();
    assert!(secrets::read("dokploy", &key_name).is_none());
}

#[test]
fn v7_to_v8_studio_blob_extraction_dokploy_tokens_and_restore_to_v7() {
    let profile = TestProfile::new("studio-dokploy-full");
    let db_path = profile.db_path();
    let (before, png_1_bytes) = populate_synthetic_v7(&db_path);
    let png_1_hash = sha256_hex(&png_1_bytes);

    // 1. Migración v7 -> v8 (DDL puro para Studio y Dokploy dentro de la transacción)
    let conn = db::open(&db_path).expect("migrar v7 -> v8 sobre rama integrada");
    assert_eq!(user_version(&conn), SCHEMA_VERSION);
    assert_sqlite_healthy(&conn);
    assert_eq!(
        studio::count_oversized_blobs(&conn).unwrap(),
        3,
        "studio::migrate_h4 debe ser DDL puro y no extraer BLOBs dentro de la transacción v8"
    );
    assert_eq!(
        db::get_setting(&conn, "dokploy.api_token").unwrap().as_deref(),
        Some("dk-synthetic-legacy-v7-default"),
        "dokploy::migrate_h4 debe ser DDL puro y no mover tokens dentro de la transacción v8"
    );

    // 2. Extracción real de BLOBs de Studio a disco fuera de la transacción
    let report = studio::extract_legacy_blobs(&conn, &profile.0).expect("extraer BLOBs Studio");
    assert_eq!(report.shots_migrated, 2);
    assert_eq!(report.references_migrated, 1);
    assert!(report.bytes_extracted > 6 * 1024 * 1024);
    assert_eq!(report.skipped_already_migrated, 0);
    assert_eq!(
        studio::count_oversized_blobs(&conn).unwrap(),
        0,
        "ADR-T06: 0 BLOBs > 64 KiB en filigranas.db tras extract_legacy_blobs"
    );

    // Verificar fichero en disco, SHA-256 exacto y permisos 0o600 en Unix
    let extracted_png_1 = studio::store::artifacts_dir(&profile.0).join(&png_1_hash);
    assert!(extracted_png_1.is_file(), "la captura 1 debe existir en artifacts/<sha256>");
    assert_eq!(sha256_hex(&fs::read(&extracted_png_1).unwrap()), png_1_hash);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&extracted_png_1).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "el artefacto extraído debe tener permisos 0o600 en Unix");
    }

    // Idempotencia al repetir extract_legacy_blobs
    let report_2 = studio::extract_legacy_blobs(&conn, &profile.0).expect("segunda extracción idempotente");
    assert_eq!(report_2.shots_migrated, 0);
    assert_eq!(report_2.references_migrated, 0);
    assert_eq!(report_2.bytes_extracted, 0);
    assert_eq!(report_2.skipped_already_migrated, 3);

    // 3. Migración real de tokens heredados de Dokploy fuera de la transacción
    let moved = dokploy::migrate_legacy_tokens(&conn).expect("migrar tokens heredados Dokploy");
    assert_eq!(moved, 2);
    assert_eq!(db::get_setting(&conn, "dokploy.api_token").unwrap(), None);
    assert_eq!(db::get_setting(&conn, "dokploy.token.staging-eu").unwrap(), None);
    assert_eq!(dokploy::migrate_legacy_tokens(&conn).unwrap(), 0, "migrate_legacy_tokens debe ser idempotente");
    assert_sqlite_healthy(&conn);
    drop(conn);

    // 4. Restaurar `.pre-v8-*.sqlite3` y comprobar que v7 recupera 100 % de PNGs y tokens
    let backups = profile.backups();
    assert_eq!(backups.len(), 1);
    let restored = profile.0.join("restored-v7-after-studio.db");
    fs::copy(&backups[0], &restored).unwrap();

    let v7 = Connection::open_with_flags(&restored, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    assert_eq!(user_version(&v7), 7);
    assert_sqlite_healthy(&v7);
    assert_eq!(capture_snapshot(&v7), before);
    assert_eq!(
        db::get_setting(&v7, "dokploy.api_token").unwrap().as_deref(),
        Some("dk-synthetic-legacy-v7-default")
    );
    let restored_png_1: Vec<u8> = v7
        .query_row("SELECT png FROM design_shots WHERE id = 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sha256_hex(&restored_png_1), png_1_hash);
    assert!(extracted_png_1.is_file(), "los artefactos extraídos quedan como huérfanos inocuos al restaurar v7");
}

/// Ensayo cruzado contra una base v7 real generada por `origin/main @ a83bb8a`.
/// Se ejecuta explícitamente con `FILIGRANAS_MIGRATION_V8_DB=<ruta_db> cargo test ... -- --ignored --nocapture`.
#[test]
#[ignore = "requiere FILIGRANAS_MIGRATION_V8_DB apuntando a una base v7 de ensayo"]
fn migrate_external_v7_db_and_prepare_restore() {
    let raw = std::env::var("FILIGRANAS_MIGRATION_V8_DB")
        .expect("define FILIGRANAS_MIGRATION_V8_DB con la ruta a una base v7 sintética");
    let db_path = PathBuf::from(raw);
    let dir = db_path.parent().expect("directorio padre de la base").to_path_buf();

    // 1. Foto previa en solo lectura (v7)
    let before = {
        let pre = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(user_version(&pre), 7, "la base de entrada debe estar en user_version = 7");
        assert_sqlite_healthy(&pre);
        capture_snapshot(&pre)
    };

    // 2. Migración real v7 -> v8
    let conn = db::open(&db_path).expect("migrar base externa v7 -> v8");
    assert_eq!(user_version(&conn), SCHEMA_VERSION);
    assert_sqlite_healthy(&conn);
    let after = capture_snapshot(&conn);
    assert_eq!(after, before, "el contenido antes y después de v7 -> v8 debe ser idéntico");

    // 3. Extracción real de BLOBs de Studio y tokens heredados de Dokploy fuera de la transacción
    let extraction = studio::extract_legacy_blobs(&conn, &dir).expect("extraer BLOBs Studio en ensayo cruzado");
    assert_eq!(studio::count_oversized_blobs(&conn).unwrap(), 0);
    let tokens_moved = dokploy::migrate_legacy_tokens(&conn).expect("migrar tokens Dokploy en ensayo cruzado");
    assert_sqlite_healthy(&conn);
    drop(conn);

    // 4. Localizar copia pre-v8 y preparar archivo restaurado para abrir con `origin/main` (v7)
    let mut backups: Vec<PathBuf> = fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.contains(".pre-v8-") && n.ends_with(".sqlite3"))
        })
        .collect();
    backups.sort();
    assert_eq!(backups.len(), 1, "debe existir exactamente una copia .pre-v8-*.sqlite3");

    let restored = dir.join("restored-for-main-v7.db");
    fs::copy(&backups[0], &restored).unwrap();
    let check_backup = Connection::open_with_flags(&restored, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    assert_eq!(user_version(&check_backup), 7);
    assert_sqlite_healthy(&check_backup);
    assert_eq!(capture_snapshot(&check_backup), before);
    println!(
        "CROSS_V7_TO_V8 ok=true backup={} restored={} studio_shots_migrated={} studio_refs_migrated={} bytes_extracted={} oversized_after=0 dokploy_tokens_moved={}",
        backups[0].display(),
        restored.display(),
        extraction.shots_migrated,
        extraction.references_migrated,
        extraction.bytes_extracted,
        tokens_moved,
    );
}

