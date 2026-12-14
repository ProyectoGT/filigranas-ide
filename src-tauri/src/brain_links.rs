//! Relaciones tipadas entre recuerdos de Brain.
//!
//! Migración aditiva: crea una tabla nueva y no toca `brain_entries`. Solo
//! existen las relaciones que el usuario crea y confirma; nunca se deducen
//! de recuerdos antiguos. Al borrar un recuerdo se borran sus relaciones.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::{err, workspace::{project_path, project_path_db}, AppState, CmdResult};

pub const KINDS: [&str; 5] = ["depende", "refina", "sustituye", "contradice", "relacionado"];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    // Las relaciones son de cada proyecto (D05, F33). Una tabla anterior con la clave
    // única sin proyecto se reconstruye conservando todas sus filas.
    let old: Option<String> = conn.query_row("SELECT sql FROM sqlite_master WHERE type='table' AND name='brain_links'", [], |r| r.get(0)).optional()?;
    if old.is_some_and(|sql| sql.contains("UNIQUE(from_entry, to_entry, kind)")) {
        // Todo o nada, también dentro de la migración global del perfil.
        return crate::db::schema_step(conn, || {
            conn.execute_batch(
                "ALTER TABLE brain_links RENAME TO brain_links_old;
                 DROP INDEX IF EXISTS brain_links_scope;
                 DROP INDEX IF EXISTS brain_links_target_kind;",
            )?;
            create(conn)?;
            // Relaciones huérfanas (posibles en bases creadas sin claves foráneas activas):
            // no se pueden copiar a la tabla nueva y no deben impedir el arranque.
            conn.execute_batch(
                "INSERT INTO brain_links(id,project,from_entry,to_entry,kind,note,created)
                   SELECT id,project,from_entry,to_entry,kind,note,created FROM brain_links_old
                   WHERE from_entry IN (SELECT id FROM brain_entries) AND to_entry IN (SELECT id FROM brain_entries);
                 DROP TABLE brain_links_old;",
            )?;
            Ok(())
        });
    }
    create(conn)
}

fn create(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS brain_links (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           project TEXT NOT NULL,
           from_entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           to_entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           kind TEXT NOT NULL CHECK(kind IN ('depende','refina','sustituye','contradice','relacionado')),
           note TEXT NOT NULL DEFAULT '',
           created INTEGER NOT NULL DEFAULT(unixepoch()),
           CHECK(from_entry <> to_entry),
           UNIQUE(project, from_entry, to_entry, kind)
         );
         CREATE INDEX IF NOT EXISTS brain_links_scope ON brain_links(project);
         CREATE INDEX IF NOT EXISTS brain_links_target_kind ON brain_links(to_entry,kind,project);",
    )
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub id: Option<i64>,
    pub from: i64,
    pub to: i64,
    pub kind: String,
    pub note: String,
    #[serde(default)]
    pub created: i64,
}

fn visible(conn: &Connection, project: &str, id: i64) -> CmdResult<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM brain_entries WHERE id=?1 AND (project=?2 OR project IS NULL))",
        params![id, project], |r| r.get(0)).map_err(err)
}

pub(crate) fn list(conn: &Connection, project: &str) -> CmdResult<Vec<Link>> {
    let mut stmt = conn.prepare(
        "SELECT id,from_entry,to_entry,kind,note,created FROM brain_links WHERE project=?1 ORDER BY id").map_err(err)?;
    let rows = stmt.query_map([project], |r| Ok(Link {
        id: r.get(0)?, from: r.get(1)?, to: r.get(2)?, kind: r.get(3)?, note: r.get(4)?, created: r.get(5)?,
    })).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

pub(crate) fn save(conn: &Connection, project: &str, link: &Link) -> CmdResult<i64> {
    if project.is_empty() { return Err("elige un proyecto para relacionar recuerdos".into()); }
    if !KINDS.contains(&link.kind.as_str()) { return Err("tipo de relación desconocido".into()); }
    if link.from == link.to { return Err("un recuerdo no puede relacionarse consigo mismo".into()); }
    if link.note.chars().count() > 400 { return Err("la nota de la relación es demasiado larga".into()); }
    if !visible(conn, project, link.from)? || !visible(conn, project, link.to)? {
        return Err("los dos recuerdos deben estar disponibles en este proyecto".into());
    }
    let existing: Option<i64> = conn.query_row(
        "SELECT id FROM brain_links WHERE project=?4 AND from_entry=?1 AND to_entry=?2 AND kind=?3",
        params![link.from, link.to, link.kind, project], |r| r.get(0)).optional().map_err(err)?;
    if let Some(id) = existing {
        conn.execute("UPDATE brain_links SET note=?2 WHERE id=?1", params![id, link.note.trim()]).map_err(err)?;
        return Ok(id);
    }
    conn.execute("INSERT INTO brain_links(project,from_entry,to_entry,kind,note) VALUES(?1,?2,?3,?4,?5)",
        params![project, link.from, link.to, link.kind, link.note.trim()]).map_err(err)?;
    Ok(conn.last_insert_rowid())
}

pub(crate) fn remove(conn: &Connection, project: &str, id: i64) -> CmdResult<()> {
    let n = conn.execute("DELETE FROM brain_links WHERE id=?1 AND project=?2", params![id, project]).map_err(err)?;
    if n != 1 { return Err("la relación ya no existe en este proyecto".into()); }
    Ok(())
}

#[tauri::command]
pub async fn brain_links(app: AppHandle, project: String) -> CmdResult<Vec<Link>> {
    crate::background_db_read(app, move |conn| {
        list(conn, &project_path(conn, &project)?)
    }).await
}

/// Read-only relationships for the complete library, across visible projects.
/// Nota: `workspace::project_names_db` puede registrar proyectos recién descubiertos; por eso usa
/// el escritor `state.db` en lugar del pool RO, pero solo con locks cortos (H1/B-05, L1).
#[tauri::command]
pub async fn brain_memory_links(app: AppHandle, project: Option<String>) -> CmdResult<Vec<Link>> {
    crate::background_read(app, move |state| memory_links_db(&state.db, project)).await
}

pub(crate) fn memory_links_db(db: &std::sync::Mutex<Connection>, project: Option<String>) -> CmdResult<Vec<Link>> {
    let project = project.map(|p| project_path_db(db, &p)).transpose()?;
    let workspace = serde_json::to_string(&crate::workspace::project_names_db(db)?).map_err(err)?;
    memory_links(&*db.lock().map_err(err)?, project.as_deref(), &workspace)
}

fn memory_links(conn: &Connection, project: Option<&str>, workspace: &str) -> CmdResult<Vec<Link>> {
    let mut stmt = conn.prepare("SELECT MIN(l.id),l.from_entry,l.to_entry,l.kind,MIN(l.note),MIN(l.created)
        FROM brain_links l JOIN brain_entries a ON a.id=l.from_entry JOIN brain_entries b ON b.id=l.to_entry
        WHERE (?1 IS NULL OR l.project=?1) AND l.project IN (SELECT key FROM json_each(?2))
          AND (a.project IS NULL OR a.project IN (SELECT key FROM json_each(?2)))
          AND (b.project IS NULL OR b.project IN (SELECT key FROM json_each(?2)))
        GROUP BY l.from_entry,l.to_entry,l.kind ORDER BY MIN(l.id)").map_err(err)?;
    let rows = stmt.query_map(params![project,workspace], |r| {
        let id:i64=r.get(0)?;
        Ok(Link {id:Some(if project.is_none() {-id} else {id}),from:r.get(1)?,to:r.get(2)?,kind:r.get(3)?,note:r.get(4)?,created:r.get(5)?})
    }).map_err(err)?;
    rows.collect::<Result<_,_>>().map_err(err)
}

#[tauri::command]
pub fn brain_link_save(state: State<AppState>, project: String, link: Link, confirmed: bool) -> CmdResult<i64> {
    if !confirmed { return Err("confirma la relación antes de guardarla".into()); }
    let project = project_path_db(&state.db, &project)?;
    save(&*state.db.lock().map_err(err)?, &project, &link)
}

#[tauri::command]
pub fn brain_link_remove(state: State<AppState>, project: String, id: i64) -> CmdResult<()> {
    let project = project_path_db(&state.db, &project)?;
    remove(&*state.db.lock().map_err(err)?, &project, id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(conn: &Connection, project: Option<&str>, title: &str) -> i64 {
        conn.execute("INSERT INTO brain_entries(project,kind,title,body,source,share) VALUES(?1,'decision',?2,'cuerpo','acta',1)",
            params![project, title]).unwrap();
        conn.last_insert_rowid()
    }
    fn link(from: i64, to: i64, kind: &str) -> Link {
        Link { id: None, from, to, kind: kind.into(), note: String::new(), created: 0 }
    }
    fn open() -> (Connection, std::path::PathBuf) {
        let path = std::env::temp_dir().join(format!("filigranas-links-{}.db", uuid::Uuid::new_v4()));
        (crate::db::open(&path).unwrap(), path)
    }

    #[test]
    fn complete_library_links_include_visible_projects_without_duplicates_or_leaks() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO brain_entries(id,project,kind,title,body,source,share) VALUES
            (1,'alpha','fact','A','a','s',0),(2,'beta','fact','B','b','s',0),
            (3,'hidden','fact','H','h','s',0),(4,NULL,'fact','G','g','s',0),(5,NULL,'fact','G2','g','s',0);
            INSERT INTO brain_links(project,from_entry,to_entry,kind,note) VALUES
            ('alpha',1,4,'relacionado',''),('beta',2,4,'relacionado',''),('hidden',3,4,'relacionado',''),
            ('alpha',4,5,'relacionado',''),('beta',4,5,'relacionado','');").unwrap();
        let workspace=r#"{"alpha":"A","beta":"B"}"#;
        let all=memory_links(&conn,None,workspace).unwrap();
        assert_eq!(all.len(),3);
        assert!(all.iter().all(|l| l.from!=3 && l.to!=3 && l.id.unwrap()<0));
        let local=memory_links(&conn,Some("alpha"),workspace).unwrap();
        assert_eq!(local.len(),2);
        assert!(local.iter().all(|l| l.id.unwrap()>0));
    }

    #[test]
    fn la_migracion_es_aditiva_e_idempotente() {
        let (conn, path) = open();
        let a = entry(&conn, Some("web"), "Antes de la migración");
        drop(conn);
        let conn = crate::db::open(&path).unwrap();
        migrate(&conn).unwrap();
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM brain_entries", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 1);
        let title: String = conn.query_row("SELECT title FROM brain_entries WHERE id=?1", [a], |r| r.get(0)).unwrap();
        assert_eq!(title, "Antes de la migración");
        assert!(list(&conn, "web").unwrap().is_empty(), "no se infiere ninguna relación");
    }

    #[test]
    fn guarda_lista_y_borra_relaciones_del_proyecto() {
        let (conn, _) = open();
        let a = entry(&conn, Some("web"), "A");
        let b = entry(&conn, Some("web"), "B");
        let g = entry(&conn, None, "Global");
        let id = save(&conn, "web", &link(a, b, "sustituye")).unwrap();
        save(&conn, "web", &link(b, g, "refina")).unwrap();
        assert_eq!(save(&conn, "web", &Link { note: "nota".into(), ..link(a, b, "sustituye") }).unwrap(), id, "no duplica");
        let all = list(&conn, "web").unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].note, "nota");
        assert!(list(&conn, "other").unwrap().is_empty());
        assert!(remove(&conn, "other", id).is_err());
        remove(&conn, "web", id).unwrap();
        assert_eq!(list(&conn, "web").unwrap().len(), 1);
    }

    #[test]
    fn f33_la_misma_relacion_entre_recuerdos_globales_es_de_cada_proyecto() {
        let (conn, _) = open();
        let g1 = entry(&conn, None, "Global 1");
        let g2 = entry(&conn, None, "Global 2");
        let a = save(&conn, "web", &Link { note: "de web".into(), ..link(g1, g2, "refina") }).unwrap();
        // Guardar desde otro proyecto crea su propia relación y no toca la de web.
        let b = save(&conn, "other", &Link { note: "de other".into(), ..link(g1, g2, "refina") }).unwrap();
        assert_ne!(a, b);
        assert_eq!(list(&conn, "web").unwrap()[0].note, "de web");
        assert_eq!(list(&conn, "other").unwrap()[0].note, "de other");
        remove(&conn, "other", b).unwrap();
        assert_eq!(list(&conn, "web").unwrap().len(), 1);
    }

    #[test]
    fn f33_migra_la_clave_antigua_conservando_las_relaciones() {
        let path = std::env::temp_dir().join(format!("filigranas-links-{}.db", uuid::Uuid::new_v4()));
        let conn = crate::db::open(&path).unwrap();
        let g1 = entry(&conn, None, "Global 1");
        let g2 = entry(&conn, None, "Global 2");
        // Simula la tabla anterior con su clave única sin proyecto.
        conn.execute_batch("DROP TABLE brain_links; CREATE TABLE brain_links (
           id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL,
           from_entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           to_entry INTEGER NOT NULL REFERENCES brain_entries(id) ON DELETE CASCADE,
           kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL DEFAULT(unixepoch()),
           CHECK(from_entry <> to_entry), UNIQUE(from_entry, to_entry, kind));").unwrap();
        conn.execute("INSERT INTO brain_links(project,from_entry,to_entry,kind,note) VALUES('web',?1,?2,'refina','antigua')", [g1, g2]).unwrap();
        // Fila huérfana de una base creada sin claves foráneas activas.
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        conn.execute("INSERT INTO brain_links(project,from_entry,to_entry,kind) VALUES('web',?1,99999,'depende')", [g1]).unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        drop(conn);
        let conn = crate::db::open(&path).unwrap();
        migrate(&conn).unwrap();
        let links = list(&conn, "web").unwrap();
        assert_eq!(links.len(), 1, "la huérfana no impide migrar ni se copia");
        assert_eq!(links[0].note, "antigua");
        save(&conn, "other", &link(g1, g2, "refina")).unwrap();
        assert_eq!(list(&conn, "other").unwrap().len(), 1);
        // Borrar el recuerdo sigue borrando sus relaciones tras la migración.
        conn.execute("DELETE FROM brain_entries WHERE id=?1", [g2]).unwrap();
        assert!(list(&conn, "web").unwrap().is_empty() && list(&conn, "other").unwrap().is_empty());
    }

    #[test]
    fn rechaza_relaciones_invalidas() {
        let (conn, _) = open();
        let a = entry(&conn, Some("web"), "A");
        let b = entry(&conn, Some("web"), "B");
        let other = entry(&conn, Some("other"), "Ajeno");
        assert!(save(&conn, "web", &link(a, a, "depende")).is_err());
        assert!(save(&conn, "web", &link(a, b, "inventada")).is_err());
        assert!(save(&conn, "web", &link(a, other, "depende")).is_err());
        assert!(save(&conn, "", &link(a, b, "depende")).is_err());
    }

    #[test]
    fn olvidar_un_recuerdo_borra_sus_relaciones() {
        let (conn, _) = open();
        let a = entry(&conn, Some("web"), "A");
        let b = entry(&conn, Some("web"), "B");
        save(&conn, "web", &link(a, b, "contradice")).unwrap();
        conn.execute("DELETE FROM brain_entries WHERE id=?1", [b]).unwrap();
        assert!(list(&conn, "web").unwrap().is_empty());
    }
}
