//! RF-28 / CA-03: conservación de perfiles históricos reales en bases temporales en disco.
//!
//! Submódulo de `db` (`mod db` es privado en `lib.rs`), por eso vive en una carpeta sin
//! `main.rs`: Cargo no lo compila como prueba de integración aparte. Nunca abre un perfil
//! del usuario: cada caso crea y borra su propio directorio temporal.
//!
//! Cubre, para `v0.2.70-dev.0` (v2 Dokploy), `v0.2.78-dev.0` (v3 Dokploy), `f75ece5` (v8 Dokploy) y `v0.2.79-dev.0`
//! (v8 Coolify) más datos sintéticos sin vista activa (sesiones cerradas y pausadas,
//! historial, transcripciones, adjuntos de Studio, Brain y sus relaciones, skills,
//! ajustes y disposición, tareas y ejecuciones pausadas, esperas de cuota, ramas):
//! - copia previa `0o600`, coherente y con el contenido original;
//! - migración conservadora (huella SHA-256 por tabla con las columnas originales);
//! - idempotencia al reabrir y reapertura sin corrupción;
//! - fallo tardío forzado: reversión completa, copia intacta y reintento correcto;
//! - restauración desde la copia y comparación antes/después.
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};
use sha2::{Digest, Sha256};

use super::{backup_database_snapshot, check_integrity, get_setting, open, set_session_paused, set_setting, SCHEMA_VERSION};

const PROJECT: &str = "/sintetico/proyecto-a";
const H4_REV: &str = "db.h4_schema_rev";

/// Generados por el `db::open` de cada revisión (`scripts/recuperacion/generar-perfil-historico.sh`).
const HISTORICAL: [(&str, &str, i64); 4] = [
    ("v0.2.70-dev.0 v2 Dokploy", include_str!("../fixtures/perfiles-historicos/v0.2.70-dev.0-v2-dokploy.sql"), 2),
    ("v0.2.78-dev.0 v3 Dokploy", include_str!("../fixtures/perfiles-historicos/v0.2.78-dev.0-v3-dokploy.sql"), 3),
    ("f75ece5 v8 Dokploy", include_str!("../fixtures/perfiles-historicos/f75ece5-v8-dokploy.sql"), 8),
    ("v0.2.79-dev.0 v8 Coolify", include_str!("../fixtures/perfiles-historicos/v0.2.79-dev.0-v8-coolify.sql"), 8),
];

/// Datos que ninguna vista muestra al arrancar, escritos con las columnas presentes en v2.
const SIN_VISTA: &str = r#"
INSERT INTO sessions(id,project,engine,name,provider_session,closed,paused,worktree,branch,base,base_commit,task,title) VALUES
  (2,'/sintetico/proyecto-a','codex','Cerrada','prov-cerrada',1,NULL,'/sintetico/wt-cerrada','sesion/cerrada','main','0000000000000000000000000000000000000001','tarea cerrada','Sesión cerrada sin vista'),
  (3,'/sintetico/proyecto-a','claude','Pausada','prov-pausada',0,'cuota agotada',NULL,'sesion/pausada','main',NULL,'tarea pausada','Sesión pausada');
INSERT INTO chat_history(scope,items,context_run) VALUES
  ('session:2','[{"role":"user","text":"historial sin vista"},{"role":"assistant","text":"respuesta conservada"}]',NULL),
  ('pm:/sintetico/proyecto-a','[{"role":"user","text":"mensaje PM con acentos: ñ, ü, 🧵"}]',NULL);
INSERT INTO acp_transcripts(session_id,events,config) VALUES
  (2,'[{"type":"message","text":"transcripción ACP"}]','{"model":"sintetico"}');
INSERT INTO task_plans(id,project,title,goal,criteria) VALUES (1,'/sintetico/proyecto-a','Plan sin vista','Objetivo','Criterio');
INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status,plan_id,prompt,agent,role) VALUES
  (1,'/sintetico/proyecto-a','Tarea pausada','Objetivo','Criterio','high','medium','ready',1,'prompt pausado','claude','senior'),
  (2,'/sintetico/proyecto-a','Tarea bloqueada','Objetivo','Criterio','normal','low','blocked',NULL,NULL,NULL,NULL);
INSERT INTO task_sessions(session_id,task_id) VALUES (3,1);
INSERT INTO task_runs(id,task_id,session_id,scope,project,provider,started_ms,outcome,retry,prompt) VALUES
  (1,1,3,'session:3','/sintetico/proyecto-a','claude',1700000000000,'paused',0,'prompt pausado'),
  (2,2,2,'session:2','/sintetico/proyecto-a','codex',1700000000000,'completed',0,'hecho');
INSERT INTO quota_waits(id,project,scope,provider,reason,policy,attempt,max_attempts,next_retry_ms,paused,status,created_ms,updated_ms) VALUES
  (1,'/sintetico/proyecto-a','session:3','claude','cuota','esperar',1,3,1700000600000,1,'paused',1700000000000,1700000000000);
INSERT INTO skill_assignments(scope,role,skill,enabled) VALUES
  ('/sintetico/proyecto-a','senior','tests',1),('global','pm','planificar',0);
INSERT INTO settings(key,value) VALUES
  ('layout.paneles','{"izquierda":280,"derecha":360}'),('skills.extra','["filigrana"]');
INSERT INTO work_sessions(id,project,objective,branch,base_commit,state) VALUES
  (1,'/sintetico/proyecto-a','Rama sin vista','sesion/sin-vista','0000000000000000000000000000000000000002','active');
INSERT INTO studio_artifacts(id,project,logical_key,version,title,mime,sha256,bytes,blob_path,session_id,work_id) VALUES
  (1,'/sintetico/proyecto-a','adjunto/captura',1,'Adjunto','image/png','e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',0,'blobs/e3/b0',2,1);
INSERT INTO studio_artifact_comments(id,artifact_id,region_json,body) VALUES (1,1,'{"x":1}','comentario del adjunto');
INSERT INTO brain_entries(id,project,kind,title,body,source,share) VALUES
  (2,'/sintetico/proyecto-a','decision','Decisión sin vista','cuerpo buscable zanahoria','ensayo RF-28',1),
  (3,NULL,'preference','Preferencia global','sin proyecto','ensayo RF-28',0);
INSERT INTO brain_links(project,from_entry,to_entry,kind,note) VALUES ('/sintetico/proyecto-a',2,1,'refina','relación conservada');
INSERT INTO inbox_items(id,project,title,body,kind,priority) VALUES (1,'/sintetico/proyecto-a','Idea sin vista','cuerpo','idea','high');
"#;

/// Fallo al final de la migración: la marca H4 es lo último que se escribe antes de la versión.
const FALLO_TARDIO: &str = "
CREATE TRIGGER ensayo_fallo_ins BEFORE INSERT ON settings WHEN NEW.key='db.h4_schema_rev'
  BEGIN SELECT RAISE(ABORT,'ensayo RF-28: fallo tardío'); END;
CREATE TRIGGER ensayo_fallo_upd BEFORE UPDATE ON settings WHEN NEW.key='db.h4_schema_rev'
  BEGIN SELECT RAISE(ABORT,'ensayo RF-28: fallo tardío'); END;";

struct Perfil(PathBuf);

impl Perfil {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-rf28-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn db(&self) -> PathBuf { self.0.join("profile.db") }
    fn backups(&self) -> Vec<PathBuf> {
        let mut found: Vec<_> = std::fs::read_dir(&self.0).unwrap().map(|e| e.unwrap().path())
            .filter(|p| p.file_name().unwrap().to_string_lossy().contains(".pre-v")).collect();
        found.sort();
        found
    }
    /// Perfil histórico real + datos sin vista activa, cerrado antes de migrar.
    fn historico(sql: &str) -> Self {
        let p = Self::new();
        // El volcado crea el índice FTS con `writable_schema`: se reabre para recargar el esquema.
        Connection::open(p.db()).unwrap().execute_batch(sql).unwrap();
        let conn = Connection::open(p.db()).unwrap();
        conn.execute_batch(SIN_VISTA).unwrap();
        if version(&conn) >= 3 {
            conn.execute("UPDATE task_runs SET queue_order=1 WHERE id=1", []).unwrap();
        }
        let canvas = r#"{"cards":[{"id":"libre","text":"tarjeta propia"}],"groups":[]}"#;
        if tables(&conn).contains(&"brain_canvas".to_string()) {
            conn.execute("INSERT INTO brain_canvas(project,layout) VALUES(?1,?2)", [PROJECT, canvas]).unwrap();
        }
        check_integrity(&conn).unwrap();
        p
    }
}

impl Drop for Perfil {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

fn version(conn: &Connection) -> i64 { conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap() }

/// Tablas ordinarias: sin internas de SQLite ni FTS (el índice se comprueba por búsqueda).
fn tables(conn: &Connection) -> Vec<String> {
    conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
                  AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT LIKE 'brain_search_%' ORDER BY name").unwrap()
        .query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap()
}

fn columns(conn: &Connection, table: &str) -> Vec<String> {
    conn.prepare(&format!("SELECT name FROM pragma_table_info('{table}') ORDER BY cid")).unwrap()
        .query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap()
}

/// Filas y SHA-256 del contenido con `cols`, en orden independiente del `rowid`.
fn digest(conn: &Connection, table: &str, cols: &[String], skip_h4_rev: bool) -> (i64, String) {
    let row = cols.iter().map(|c| format!("quote(\"{c}\")")).collect::<Vec<_>>().join("||'|'||");
    let filter = if skip_h4_rev && table == "settings" { format!(" WHERE key <> '{H4_REV}'") } else { String::new() };
    let mut stmt = conn.prepare(&format!("SELECT {row} AS r FROM \"{table}\"{filter} ORDER BY r")).unwrap();
    let rows: Vec<String> = stmt.query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap();
    let mut hash = Sha256::new();
    for r in &rows { hash.update(r.as_bytes()); hash.update([0]); }
    (rows.len() as i64, format!("{:x}", hash.finalize()))
}

type Huellas = BTreeMap<String, (Vec<String>, i64, String)>;

/// Huella de todas las tablas con sus columnas actuales. `settings` excluye la marca H4,
/// que la migración tiene que escribir o actualizar.
fn huellas(conn: &Connection) -> Huellas {
    tables(conn).into_iter().map(|t| {
        let cols = columns(conn, &t);
        let (n, h) = digest(conn, &t, &cols, true);
        (t, (cols, n, h))
    }).collect()
}

/// Cada tabla de `before` sigue con las mismas filas y valores en sus columnas originales.
fn conserva(label: &str, before: &Huellas, conn: &Connection) {
    let now = tables(conn);
    for (table, (cols, n, h)) in before {
        assert!(now.contains(table), "{label}: la tabla {table} desapareció");
        assert_eq!(&digest(conn, table, cols, true), &(*n, h.clone()), "{label}: contenido de {table}");
    }
}

fn schema(conn: &Connection) -> Vec<(String, String)> {
    conn.prepare("SELECT name, coalesce(sql,'') FROM sqlite_master ORDER BY name").unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<rusqlite::Result<_>>().unwrap()
}

fn read_only(path: &Path) -> Connection {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap()
}

#[cfg(unix)]
fn mode(path: &Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

fn buscable(conn: &Connection, term: &str) -> bool {
    conn.query_row("SELECT count(*) FROM brain_search WHERE brain_search MATCH ?1", [term], |r| r.get::<_, i64>(0)).unwrap() > 0
}

/// Lo que el usuario vería en cada superficie, leído por clave estable (no por recuento).
fn sin_vista_presente(label: &str, conn: &Connection) {
    let one = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, String>(0)).unwrap_or_else(|e| panic!("{label}: {sql}: {e}"));
    assert_eq!(one("SELECT closed||':'||branch||':'||title FROM sessions WHERE id=2"), "1:sesion/cerrada:Sesión cerrada sin vista", "{label}");
    assert_eq!(one("SELECT paused||':'||branch FROM sessions WHERE id=3"), "cuota agotada:sesion/pausada", "{label}");
    assert!(one("SELECT items FROM chat_history WHERE scope='session:2'").contains("respuesta conservada"), "{label}");
    assert!(one("SELECT items FROM chat_history WHERE scope='pm:/sintetico/proyecto-a'").contains("ñ, ü, 🧵"), "{label}");
    assert!(one("SELECT events FROM acp_transcripts WHERE session_id=2").contains("transcripción ACP"), "{label}");
    assert_eq!(one("SELECT t.status||':'||r.outcome||':'||r.prompt FROM tasks t JOIN task_runs r ON r.task_id=t.id WHERE t.id=1"),
        "ready:paused:prompt pausado", "{label}");
    assert_eq!(one("SELECT status||':'||paused FROM quota_waits WHERE id=1"), "paused:1", "{label}");
    assert_eq!(one("SELECT group_concat(scope||'/'||role||'/'||skill||'='||enabled, ',') FROM (SELECT * FROM skill_assignments ORDER BY scope)"),
        "/sintetico/proyecto-a/senior/tests=1,global/pm/planificar=0", "{label}");
    assert_eq!(get_setting(conn, "layout.paneles").unwrap().as_deref(), Some(r#"{"izquierda":280,"derecha":360}"#), "{label}");
    assert_eq!(get_setting(conn, "ui.sintetico").unwrap().as_deref(), Some("conservar"), "{label}");
    assert_eq!(one("SELECT branch||':'||state FROM work_sessions WHERE id=1"), "sesion/sin-vista:active", "{label}");
    assert_eq!(one("SELECT a.blob_path||':'||c.body FROM studio_artifacts a JOIN studio_artifact_comments c ON c.artifact_id=a.id"),
        "blobs/e3/b0:comentario del adjunto", "{label}");
    assert_eq!(one("SELECT kind||':'||note FROM brain_links WHERE from_entry=2 AND to_entry=1"), "refina:relación conservada", "{label}");
    assert!(buscable(conn, "zanahoria"), "{label}: el índice de Brain debe encontrar el recuerdo sin vista");
    assert_eq!(conn.query_row("SELECT count(*) FROM cloudflare_dns_plans", [], |r| r.get::<_, i64>(0)).unwrap(), 2, "{label}");
}

#[test]
fn perfiles_historicos_migran_conservando_datos_sin_vista_y_restauran_desde_la_copia() {
    for (label, sql, from) in HISTORICAL {
        let p = Perfil::historico(sql);
        let (before, zonas_antes) = {
            let old = read_only(&p.db());
            assert_eq!(version(&old), from, "{label}");
            sin_vista_presente(label, &old);
            (huellas(&old), digest(&old, "cloudflare_zones", &columns(&old, "cloudflare_zones"), false))
        };

        // 1. Migración con copia previa.
        let conn = open(&p.db()).unwrap_or_else(|e| panic!("{label}: el perfil debe abrirse: {e}"));
        assert_eq!(version(&conn), SCHEMA_VERSION, "{label}");
        conserva(label, &before, &conn);
        sin_vista_presente(label, &conn);
        check_integrity(&conn).unwrap();
        let after = huellas(&conn);
        let schema_after = schema(&conn);
        drop(conn);

        let backups = p.backups();
        assert_eq!(backups.len(), 1, "{label}: una copia previa");
        #[cfg(unix)]
        assert_eq!(mode(&backups[0]), 0o600, "{label}: la copia solo la lee el usuario");
        {
            let copy = read_only(&backups[0]);
            check_integrity(&copy).unwrap();
            assert_eq!(version(&copy), from, "{label}: la copia es el perfil anterior");
            assert_eq!(huellas(&copy), before, "{label}: la copia es idéntica al original");
            assert_eq!(digest(&copy, "cloudflare_zones", &columns(&copy, "cloudflare_zones"), false), zonas_antes, "{label}");
        }

        // 2. Reinicio: idempotente, sin copia nueva ni cambios, y sin corrupción.
        let again = open(&p.db()).unwrap();
        assert_eq!((huellas(&again), schema(&again)), (after.clone(), schema_after.clone()), "{label}: reapertura idempotente");
        assert_eq!(p.backups().len(), 1, "{label}: sin copia redundante");
        // Escrituras del esquema actual que tampoco tienen vista activa al reiniciar.
        crate::brain_canvas::save(&again, PROJECT, r#"{"cards":[{"id":"nueva"}]}"#).unwrap();
        set_session_paused(&again, 2, Some("pausa tras migrar")).unwrap();
        set_setting(&again, "layout.paneles", r#"{"izquierda":300}"#).unwrap();
        drop(again);
        let reopened = open(&p.db()).unwrap();
        check_integrity(&reopened).unwrap();
        assert_eq!(crate::brain_canvas::get(&reopened, PROJECT).unwrap().as_deref(), Some(r#"{"cards":[{"id":"nueva"}]}"#), "{label}");
        assert_eq!(reopened.query_row("SELECT paused FROM sessions WHERE id=2", [], |r| r.get::<_, String>(0)).unwrap(), "pausa tras migrar");
        drop(reopened);

        // 3. Restauración: cerrar, quitar el perfil con su WAL/SHM y poner la copia en su lugar.
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(PathBuf::from(format!("{}{suffix}", p.db().display())));
        }
        std::fs::copy(&backups[0], p.db()).unwrap();
        {
            let restored = read_only(&p.db());
            assert_eq!((version(&restored), huellas(&restored)), (from, before.clone()), "{label}: restaurado = original");
        }
        let migrated = open(&p.db()).unwrap();
        assert_eq!(huellas(&migrated), after, "{label}: restaurar y migrar da el mismo resultado");
        sin_vista_presente(label, &migrated);
        assert_eq!(p.backups().len(), 2, "{label}: la nueva migración vuelve a copiar sin reemplazar la anterior");
        eprintln!("RF28 matriz {label}: v{from}->v{SCHEMA_VERSION} tablas_antes={} tablas_despues={} filas_antes={} filas_despues={}",
            before.len(), after.len(), before.values().map(|v| v.1).sum::<i64>(), after.values().map(|v| v.1).sum::<i64>());
    }
}

#[test]
fn fallo_tardio_de_migracion_revierte_todo_y_conserva_la_copia() {
    for (label, sql, from) in HISTORICAL {
        let p = Perfil::historico(sql);
        let before = {
            let old = Connection::open(p.db()).unwrap();
            old.execute_batch(FALLO_TARDIO).unwrap();
            (schema(&old), huellas(&old), get_setting(&old, H4_REV).unwrap())
        };

        let error = open(&p.db()).err().unwrap_or_else(|| panic!("{label}: la migración debía fallar"));
        assert!(error.to_string().contains("ensayo RF-28"), "{label}: {error}");
        {
            let check = Connection::open(p.db()).unwrap();
            assert_eq!(version(&check), from, "{label}: versión intacta");
            assert_eq!((schema(&check), huellas(&check), get_setting(&check, H4_REV).unwrap()), before, "{label}: reversión completa");
            check_integrity(&check).unwrap();
            sin_vista_presente(label, &check);
        }
        let backups = p.backups();
        assert_eq!(backups.len(), 1, "{label}: la copia previa queda");
        #[cfg(unix)]
        assert_eq!(mode(&backups[0]), 0o600, "{label}");
        assert_eq!(huellas(&read_only(&backups[0])), before.1, "{label}: copia = estado previo al fallo");

        // Sin la causa del fallo, el mismo perfil migra conservando todo.
        Connection::open(p.db()).unwrap().execute_batch("DROP TRIGGER ensayo_fallo_ins; DROP TRIGGER ensayo_fallo_upd;").unwrap();
        let conn = open(&p.db()).unwrap();
        assert_eq!(version(&conn), SCHEMA_VERSION, "{label}");
        conserva(label, &before.1, &conn);
        sin_vista_presente(label, &conn);
        assert_eq!(p.backups().len(), 2, "{label}: cada intento copia antes de escribir");
    }
}

#[test]
fn copia_de_perfil_migrado_incluye_wal_es_privada_y_no_reemplaza_otra() {
    let &(label, sql, _) = HISTORICAL.last().unwrap();
    let p = Perfil::historico(sql);
    let conn = open(&p.db()).unwrap();
    // Datos solo en WAL: la copia debe leerlos sin checkpoint previo.
    conn.execute_batch("PRAGMA wal_autocheckpoint=0;").unwrap();
    set_setting(&conn, "solo.wal", "pendiente").unwrap();
    assert!(std::fs::metadata(format!("{}-wal", p.db().display())).unwrap().len() > 0, "{label}: hay WAL pendiente");
    let estado = huellas(&conn);

    backup_database_snapshot(&conn, &p.db(), "pre-update").unwrap();
    backup_database_snapshot(&conn, &p.db(), "pre-update").unwrap();
    let copies: Vec<_> = std::fs::read_dir(&p.0).unwrap().map(|e| e.unwrap().path())
        .filter(|f| f.file_name().unwrap().to_string_lossy().contains(".pre-update-")).collect();
    assert_eq!(copies.len(), 2, "{label}: nunca reemplaza una copia anterior");
    for copy in &copies {
        #[cfg(unix)]
        assert_eq!(mode(copy), 0o600, "{label}");
        let c = read_only(copy);
        check_integrity(&c).unwrap();
        assert_eq!(version(&c), SCHEMA_VERSION);
        assert_eq!(get_setting(&c, "solo.wal").unwrap().as_deref(), Some("pendiente"), "{label}");
        assert_eq!(huellas(&c), estado, "{label}: copia = perfil vivo");
        assert_eq!(c.query_row("PRAGMA journal_mode", [], |r| r.get::<_, String>(0)).unwrap(), "delete", "{label}: copia autocontenida");
    }
    drop(conn);
    // El perfil original sigue íntegro y su copia restaura sin migrar de nuevo.
    let reopened = open(&p.db()).unwrap();
    assert_eq!(huellas(&reopened), estado, "{label}");
    let restored = p.0.join("restaurado.db");
    std::fs::copy(&copies[0], &restored).unwrap();
    let r = open(&restored).unwrap();
    assert_eq!(huellas(&r), estado, "{label}: restaurar una copia actual no altera nada");
    sin_vista_presente(label, &r);
}
