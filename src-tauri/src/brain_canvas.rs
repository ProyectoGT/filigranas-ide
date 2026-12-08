//! Disposición del lienzo de Brain por proyecto (posiciones, grupos y tarjetas propias).
//!
//! Migración aditiva: tabla nueva, sin tocar `brain_entries` ni `brain_links`.
//! El contenido es la disposición visual que ordena el usuario; los recuerdos y sus
//! relaciones siguen viviendo en sus tablas. Se guarda como JSON validado y acotado.
use rusqlite::{params, Connection, OptionalExtension};
use tauri::{AppHandle, State};

use crate::{err, workspace::project_path, AppState, CmdResult};

/// Tope del documento de disposición: suficiente para miles de tarjetas, nunca un vertedero.
pub const MAX_LAYOUT_BYTES: usize = 512 * 1024;

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS brain_canvas (
           project TEXT PRIMARY KEY,
           layout TEXT NOT NULL,
           updated INTEGER NOT NULL DEFAULT(unixepoch())
         );",
    )
}

pub(crate) fn get(conn: &Connection, project: &str) -> CmdResult<Option<String>> {
    conn.query_row("SELECT layout FROM brain_canvas WHERE project=?1", [project], |r| r.get(0)).optional().map_err(err)
}

pub(crate) fn save(conn: &Connection, project: &str, layout: &str) -> CmdResult<()> {
    if project.is_empty() { return Err("elige un proyecto para guardar el lienzo".into()); }
    if layout.len() > MAX_LAYOUT_BYTES { return Err("el lienzo es demasiado grande para guardarlo".into()); }
    let value: serde_json::Value = serde_json::from_str(layout).map_err(|_| "el lienzo no es un JSON válido".to_string())?;
    if !value.is_object() || !value.get("cards").is_some_and(|c| c.is_array()) {
        return Err("el lienzo debe tener una lista de tarjetas".into());
    }
    conn.execute(
        "INSERT INTO brain_canvas(project,layout,updated) VALUES(?1,?2,unixepoch())
         ON CONFLICT(project) DO UPDATE SET layout=excluded.layout, updated=excluded.updated",
        params![project, layout],
    ).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn brain_canvas_get(app: AppHandle, project: String) -> CmdResult<Option<String>> {
    crate::background_db_read(app, move |conn| get(conn, &project_path(conn, &project)?)).await
}

#[tauri::command]
pub fn brain_canvas_save(state: State<AppState>, project: String, layout: String) -> CmdResult<()> {
    let conn = state.db.lock().map_err(err)?;
    save(&conn, &project_path(&conn, &project)?, &layout)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open() -> (Connection, std::path::PathBuf) {
        let path = std::env::temp_dir().join(format!("filigranas-canvas-{}.db", uuid::Uuid::new_v4()));
        (crate::db::open(&path).unwrap(), path)
    }

    #[test]
    fn guarda_y_recupera_por_proyecto_sin_mezclar() {
        let (conn, path) = open();
        save(&conn, "/a", r#"{"cards":[{"id":"c1","x":10,"y":20}],"groups":[],"edges":[]}"#).unwrap();
        save(&conn, "/b", r#"{"cards":[]}"#).unwrap();
        assert!(get(&conn, "/a").unwrap().unwrap().contains("\"x\":10"));
        assert_eq!(get(&conn, "/b").unwrap().unwrap(), r#"{"cards":[]}"#);
        assert!(get(&conn, "/c").unwrap().is_none());
        // Guardar de nuevo sustituye, no duplica.
        save(&conn, "/a", r#"{"cards":[]}"#).unwrap();
        assert_eq!(get(&conn, "/a").unwrap().unwrap(), r#"{"cards":[]}"#);
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn sobrevive_a_reabrir_y_a_migrar_de_nuevo_sin_tocar_otras_tablas() {
        let (conn, path) = open();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        save(&conn, "/a", r#"{"cards":[{"id":"c1","x":1,"y":2}]}"#).unwrap();
        drop(conn);
        // Reabrir vuelve a pasar todas las migraciones (también las de H3/H4) sobre la base existente.
        let conn = crate::db::open(&path).unwrap();
        assert_eq!(conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), version);
        assert!(get(&conn, "/a").unwrap().unwrap().contains("\"x\":1"));
        migrate(&conn).unwrap();
        assert!(get(&conn, "/a").unwrap().is_some());
        for t in ["brain_entries", "brain_links"] {
            let n: i64 = conn.query_row("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1", [t], |r| r.get(0)).unwrap();
            assert_eq!(n, 1, "{t}");
        }
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn aparece_en_perfiles_ya_migrados_sin_la_tabla() {
        // Un perfil existente (cualquier versión) que nunca tuvo el lienzo.
        let (conn, path) = open();
        conn.execute_batch("DROP TABLE brain_canvas").unwrap();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        drop(conn);
        let conn = crate::db::open(&path).unwrap();
        assert_eq!(conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), version, "no cambia la versión del esquema");
        save(&conn, "/a", r#"{"cards":[]}"#).unwrap();
        assert!(get(&conn, "/a").unwrap().is_some());
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn rechaza_contenido_invalido_o_desmesurado() {
        let (conn, path) = open();
        assert!(save(&conn, "", r#"{"cards":[]}"#).is_err());
        assert!(save(&conn, "/a", "no es json").is_err());
        assert!(save(&conn, "/a", r#"{"groups":[]}"#).is_err());
        assert!(save(&conn, "/a", r#"[1,2]"#).is_err());
        let big = format!(r#"{{"cards":[],"x":"{}"}}"#, "a".repeat(MAX_LAYOUT_BYTES));
        assert!(save(&conn, "/a", &big).is_err());
        assert!(get(&conn, "/a").unwrap().is_none());
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    /// Ensayo sobre una copia de una base real: `FILIGRANAS_CANVAS_DB=<copia> cargo test --lib brain_canvas -- --ignored`.
    #[test]
    #[ignore = "requiere FILIGRANAS_CANVAS_DB apuntando a una copia de una base real"]
    fn migra_una_copia_real_sin_perder_recuerdos() {
        let path = std::path::PathBuf::from(std::env::var("FILIGRANAS_CANVAS_DB").expect("FILIGRANAS_CANVAS_DB"));
        let count = |c: &Connection| -> (i64, i64) { (c.query_row("SELECT count(*) FROM brain_entries", [], |r| r.get(0)).unwrap(), c.query_row("SELECT count(*) FROM brain_links", [], |r| r.get(0)).unwrap_or(0)) };
        let before = { let c = Connection::open(&path).unwrap(); count(&c) };
        let conn = crate::db::open(&path).unwrap();
        assert_eq!(count(&conn), before, "los recuerdos y relaciones no cambian");
        save(&conn, "/ensayo", r#"{"cards":[]}"#).unwrap();
        assert_eq!(get(&conn, "/ensayo").unwrap().as_deref(), Some(r#"{"cards":[]}"#));
        let ok: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(ok, "ok");
        eprintln!("recuerdos y relaciones intactos: {before:?}");
    }
}
