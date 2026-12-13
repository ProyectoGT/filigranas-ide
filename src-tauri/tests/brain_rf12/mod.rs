//! RF-12 / CA-04 / CA-08: auditoría del backend de Brain con dos proyectos (A/B).
//!
//! Submódulo de `brain` (enlazado con `#[cfg(test)] #[path]`), por eso vive en una carpeta
//! sin `main.rs`: Cargo no lo compila como prueba de integración aparte. Cada caso crea su
//! propia base SQLite en un directorio temporal y lo borra al terminar; nunca abre un perfil
//! real ni usa red.
use std::path::PathBuf;

use rusqlite::{params, Connection};

use super::*;
use crate::{brain_canvas, brain_links};
use crate::brain_links::Link;

const A: &str = "/tmp-rf12/proyecto-a";
const B: &str = "/tmp-rf12/proyecto-b";

/// Base temporal en disco dentro de su propio directorio; se borra al soltarla.
struct Db {
    conn: Option<Connection>,
    dir: PathBuf,
}

impl Db {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-brain-rf12-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = crate::db::open(&dir.join("filigranas.db")).unwrap();
        conn.execute_batch(&format!(
            "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES
             (1,'{A}','Catálogo A','actualizar catálogo','paginación','normal','normal','ready'),
             (2,'{B}','Catálogo B','actualizar catálogo','paginación','normal','normal','ready');"
        )).unwrap();
        Db { conn: Some(conn), dir }
    }
    fn reopen(&mut self) {
        drop(self.conn.take());
        self.conn = Some(crate::db::open(&self.dir.join("filigranas.db")).unwrap());
    }
}

impl std::ops::Deref for Db {
    type Target = Connection;
    fn deref(&self) -> &Connection { self.conn.as_ref().unwrap() }
}

impl Drop for Db {
    fn drop(&mut self) {
        drop(self.conn.take());
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn draft(title: &str) -> Draft {
    Draft { id: None, version: None, global: false, task: None, kind: "decision".into(),
        title: title.into(), body: "Contenido acordado".into(), source: "acta".into(),
        source_task: None, source_run: None, share: true, valid_until: None }
}

fn link(from: i64, to: i64, kind: &str) -> Link {
    Link { id: None, from, to, kind: kind.into(), note: String::new(), created: 0 }
}

fn count(conn: &Connection, sql: &str) -> i64 {
    conn.query_row(sql, [], |r| r.get(0)).unwrap()
}

/// Huella de todo lo que Brain escribe: sirve para afirmar «cero escrituras».
fn snapshot(conn: &Connection) -> Vec<String> {
    let mut out = Vec::new();
    for table in ["brain_entries", "brain_inferences", "brain_links", "brain_canvas", "brain_recall"] {
        let mut q = conn.prepare(&format!("SELECT * FROM {table} ORDER BY rowid")).unwrap();
        let n = q.column_count();
        let rows = q.query_map([], |r| {
            (0..n).map(|i| r.get_ref(i).map(|v| format!("{v:?}"))).collect::<rusqlite::Result<Vec<_>>>()
        }).unwrap();
        for row in rows { out.push(format!("{table}:{}", row.unwrap().join("|"))); }
    }
    out
}

// --- Defecto hallado (rojo → verde) -------------------------------------------------

/// Un recuerdo global relacionado en B pasa a ser de A al editarlo desde A. Antes de la
/// corrección, la relación de B seguía apuntando a un recuerdo privado de A: `list(B)`
/// exponía su id y `superseded_by(B, …)` llevaba su título al contexto de agentes de B.
#[test]
fn ca04_cambiar_un_global_a_proyecto_retira_las_relaciones_de_otros_proyectos() {
    let db = Db::new();
    let viejo = save(&db, A, Draft { global: true, ..draft("Regla común antigua") }).unwrap();
    let nuevo = save(&db, A, Draft { global: true, ..draft("Regla común nueva") }).unwrap();
    let otro = save(&db, A, draft("Contexto de A")).unwrap();
    brain_links::save(&db, B, &link(nuevo, viejo, "sustituye")).unwrap();
    brain_links::save(&db, A, &link(nuevo, viejo, "sustituye")).unwrap();
    brain_links::save(&db, A, &link(otro, nuevo, "relacionado")).unwrap();
    assert_eq!(superseded_by(&db, B, viejo).unwrap().map(|(id, _)| id), Some(nuevo));

    // A lo hace privado y le pone contenido que B no debe ver.
    save(&db, A, Draft { id: Some(nuevo), version: Some(1), ..draft("Secreto operativo de A") }).unwrap();

    assert_eq!(superseded_by(&db, B, viejo).unwrap(), None, "B no recibe el título privado de A");
    assert!(brain_links::list(&db, B).unwrap().is_empty(), "B no conserva relaciones hacia un recuerdo de A");
    assert!(recall_for_composer(&db, B, None, "regla común antigua", 6).unwrap()
        .iter().all(|m| m.superseded_by.is_none() && !m.title.contains("Secreto")));
    // Las relaciones del propio proyecto A siguen intactas.
    assert_eq!(brain_links::list(&db, A).unwrap().len(), 2);
    assert_eq!(superseded_by(&db, A, viejo).unwrap().map(|(id, _)| id), Some(nuevo));
    // Pasar a global no retira nada: sigue visible desde todos los proyectos.
    save(&db, A, Draft { id: Some(nuevo), version: Some(2), global: true, ..draft("Otra vez común") }).unwrap();
    assert_eq!(brain_links::list(&db, A).unwrap().len(), 2);
}

/// La edición que falla (versión obsoleta) no retira relaciones ni cambia el recuerdo.
#[test]
fn ca04_un_cambio_de_ambito_rechazado_no_escribe_nada() {
    let db = Db::new();
    let g1 = save(&db, A, Draft { global: true, ..draft("Global uno") }).unwrap();
    let g2 = save(&db, A, Draft { global: true, ..draft("Global dos") }).unwrap();
    brain_links::save(&db, B, &link(g1, g2, "refina")).unwrap();
    let before = snapshot(&db);
    assert!(save(&db, A, Draft { id: Some(g1), version: Some(7), ..draft("Privado") }).is_err());
    assert!(save(&db, B, Draft { id: Some(g1), version: Some(1), task: Some(1), ..draft("Tarea ajena") }).is_err());
    assert_eq!(snapshot(&db), before);
}

// --- Aislamiento A/B (CA-04) --------------------------------------------------------

#[test]
fn ca04_matriz_de_aislamiento_de_recuerdos_entre_proyectos() {
    let db = Db::new();
    let a = save(&db, A, Draft { task: Some(1), source_task: Some(1), ..draft("Catálogo privado de A") }).unwrap();
    let a2 = save(&db, A, draft("Catálogo segundo de A")).unwrap();
    let b = save(&db, B, draft("Catálogo de B")).unwrap();
    let before = snapshot(&db);

    // Leer / buscar / recuperar.
    assert!(search(&db, B, "catalogo", None).unwrap().iter().all(|e| e.draft.id == Some(b)));
    assert!(search(&db, B, "", None).unwrap().iter().all(|e| e.draft.id == Some(b)));
    assert!(recall(&db, B, 1, "catálogo").is_err(), "una tarea de A no se usa desde B");
    assert!(recall(&db, B, 2, "catálogo privado").unwrap().iter().all(|e| e.draft.id == Some(b)));
    assert!(recall_for_composer(&db, B, Some(1), "catálogo privado", 6).unwrap().iter().all(|m| m.title == "Catálogo de B"));
    // Actualizar / mover / eliminar.
    assert!(save(&db, B, Draft { id: Some(a), version: Some(1), ..draft("Robado") }).is_err());
    assert!(save(&db, B, Draft { id: Some(a), version: Some(1), global: true, ..draft("Robado") }).is_err());
    assert!(save(&db, B, Draft { task: Some(1), ..draft("Tarea de A") }).is_err());
    assert!(save(&db, B, Draft { source_task: Some(1), ..draft("Fuente de A") }).is_err());
    assert!(forget(&db, B, a, 1).is_err());
    // Enlazar.
    assert!(brain_links::save(&db, B, &link(b, a, "depende")).is_err());
    assert!(brain_links::save(&db, B, &link(a, b, "depende")).is_err());
    assert!(brain_links::save(&db, B, &link(a, a2, "depende")).is_err());
    assert_eq!(snapshot(&db), before, "ningún intento desde B escribe");

    let la = brain_links::save(&db, A, &link(a, a2, "sustituye")).unwrap();
    assert!(brain_links::remove(&db, B, la).is_err());
    assert!(brain_links::list(&db, B).unwrap().is_empty());
    assert_eq!(superseded_by(&db, B, a2).unwrap(), None);
    assert!(forget(&db, A, a, 1).is_ok());
    assert!(brain_links::list(&db, A).unwrap().is_empty(), "olvidar borra sus relaciones");
}

#[test]
fn ca04_inferencias_pendientes_solo_se_corrigen_y_deciden_en_su_proyecto() {
    let db = Db::new();
    let pa = propose(&db, A, draft("Pendiente de A")).unwrap();
    assert!(propose(&db, B, Draft { task: Some(1), ..draft("Pendiente con tarea de A") }).is_err());
    let before = snapshot(&db);
    assert!(inference_draft(&db, B, pa).is_err());
    assert!(correct_inference(&db, B, pa, "Cambio desde B".into()).is_err());
    assert!(decide_inference(&db, B, pa, true, Some(true)).is_err());
    assert!(decide_inference(&db, B, pa, false, None).is_err());
    assert_eq!(snapshot(&db), before);
    // La pendiente no alimenta contexto hasta aprobarse, ni en A ni en B.
    assert!(search(&db, A, "pendiente", None).unwrap().is_empty());
    let entry = decide_inference(&db, A, pa, true, None).unwrap().unwrap();
    assert!(search(&db, B, "pendiente", None).unwrap().is_empty());
    assert_eq!(search(&db, A, "pendiente", None).unwrap()[0].draft.id, Some(entry));
}

#[test]
fn ca04_lienzo_por_proyecto_sin_mezclar_ni_pisar() {
    let db = Db::new();
    brain_canvas::save(&db, A, r#"{"cards":[{"id":"m:1","x":1,"y":2}]}"#).unwrap();
    assert_eq!(brain_canvas::get(&db, B).unwrap(), None);
    brain_canvas::save(&db, B, r#"{"cards":[]}"#).unwrap();
    assert!(brain_canvas::get(&db, A).unwrap().unwrap().contains("\"x\":1"));
    assert_eq!(brain_canvas::get(&db, B).unwrap().as_deref(), Some(r#"{"cards":[]}"#));
}

// --- Transiciones, idempotencia y atomicidad ---------------------------------------

#[test]
fn rf12_transiciones_de_inferencia_son_unicas_y_atomicas() {
    let mut db = Db::new();
    let id = propose(&db, A, Draft { task: Some(1), ..draft("Decisión con tarea") }).unwrap();
    assert_eq!(propose(&db, A, Draft { task: Some(1), ..draft("Decisión con tarea") }).unwrap(), id, "idempotente");
    // La aprobación falla a mitad (la tarea desapareció): cero escrituras.
    db.execute_batch("PRAGMA foreign_keys=OFF; UPDATE tasks SET project='/otro' WHERE id=1; PRAGMA foreign_keys=ON;").unwrap();
    let before = snapshot(&db);
    assert!(decide_inference(&db, A, id, true, Some(true)).is_err());
    assert_eq!(snapshot(&db), before, "fallo al aprobar: ni recuerdo nuevo ni pendiente borrada");
    db.execute_batch("UPDATE tasks SET project='/tmp-rf12/proyecto-a' WHERE id=1").unwrap();
    let entry = decide_inference(&db, A, id, true, Some(true)).unwrap().unwrap();
    assert!(decide_inference(&db, A, id, true, Some(true)).is_err(), "no se aprueba dos veces");
    assert!(decide_inference(&db, A, id, false, None).is_err(), "ni se rechaza después");
    // Reabrir recupera la versión aprobada.
    db.reopen();
    let found = search(&db, A, "decision tarea", None).unwrap();
    assert_eq!((found[0].draft.id, found[0].draft.version, found[0].draft.share), (Some(entry), Some(1), true));
    assert_eq!(count(&db, "SELECT count(*) FROM brain_inferences"), 0);
}

#[test]
fn rf12_versiones_optimistas_y_olvido_idempotente() {
    let db = Db::new();
    let id = save(&db, A, draft("Original")).unwrap();
    save(&db, A, Draft { id: Some(id), version: Some(1), ..draft("Revisada") }).unwrap();
    let before = snapshot(&db);
    assert!(save(&db, A, Draft { id: Some(id), version: Some(1), ..draft("Pisada") }).is_err());
    assert!(save(&db, A, Draft { id: Some(id), version: None, ..draft("Sin versión") }).is_err());
    assert!(forget(&db, A, id, 1).is_err());
    assert_eq!(snapshot(&db), before);
    forget(&db, A, id, 2).unwrap();
    assert!(forget(&db, A, id, 2).is_err(), "olvidar dos veces informa, no finge éxito");
    let l1 = save(&db, A, draft("Uno")).unwrap();
    let l2 = save(&db, A, draft("Dos")).unwrap();
    let first = brain_links::save(&db, A, &link(l1, l2, "depende")).unwrap();
    assert_eq!(brain_links::save(&db, A, &Link { note: " nota ".into(), ..link(l1, l2, "depende") }).unwrap(), first);
    assert_eq!(brain_links::list(&db, A).unwrap()[0].note, "nota");
    brain_links::remove(&db, A, first).unwrap();
    assert!(brain_links::remove(&db, A, first).is_err());
}

// --- Consultas FTS5 / SQL ----------------------------------------------------------

#[test]
fn ca08_consultas_hostiles_no_rompen_fts_ni_escapan_del_proyecto() {
    let db = Db::new();
    save(&db, A, draft("Árbol accesible de A")).unwrap();
    let b = save(&db, B, draft("Árbol accesible de B")).unwrap();
    for query in ["\"", "\"\"", "*", "arbol\" OR \"accesible", "NEAR(arbol accesible)", "title:arbol", "-arbol",
        "^arbol", "arbol AND", "OR", "(", "' OR 1=1 --", "arbol'); DROP TABLE brain_entries; --", "\u{0}arbol",
        "{title body}: arbol", "ARBOL*", "árbol – accésible"] {
        let found = search(&db, B, query, None).unwrap_or_else(|e| panic!("{query:?}: {e}"));
        assert!(found.iter().all(|e| e.draft.id == Some(b)), "{query:?}");
    }
    assert_eq!(search(&db, B, "ARBOL acces", None).unwrap().len(), 1);
    assert!(search(&db, B, &"a".repeat(301), None).is_err());
    assert!(search(&db, B, &"á".repeat(300), None).is_ok(), "el límite cuenta caracteres, no bytes");
    assert!(search(&db, B, "arbol", Some("x' OR '1'='1")).unwrap().is_empty());
    assert_eq!(count(&db, "SELECT count(*) FROM brain_entries"), 2);
    // Muchos términos se acotan a 24 sin error.
    let many = (0..200).map(|i| format!("t{i:03}")).collect::<Vec<_>>().join(" ");
    assert!(keywords(&many, true).matches(" AND ").count() == 23);
    assert!(recall_for_composer(&db, B, None, &many.repeat(10), 6).is_ok());
}

// --- Validación, límites y JSON malformado -------------------------------------------

#[test]
fn ca08_limites_de_tamano_se_aplican_en_caracteres_en_el_borde() {
    let db = Db::new();
    assert!(save(&db, A, draft(&"é".repeat(160))).is_ok());
    assert!(save(&db, A, draft(&"é".repeat(161))).is_err());
    assert!(save(&db, A, Draft { body: "ñ".repeat(1200), ..draft("Cuerpo límite") }).is_ok());
    assert!(save(&db, A, Draft { body: "ñ".repeat(1201), ..draft("Cuerpo excedido") }).is_err());
    assert!(save(&db, A, Draft { source: "s".repeat(401), ..draft("Fuente excedida") }).is_err());
    assert!(save(&db, A, draft("   ")).is_err());
    assert!(save(&db, A, draft("Dos\nlíneas")).is_err());
    assert!(save(&db, A, Draft { kind: "secreto".into(), ..draft("Tipo") }).is_err());
    assert!(save(&db, A, Draft { valid_until: Some(-1), ..draft("Fecha") }).is_err());
    assert!(save(&db, A, Draft { valid_until: Some(253_402_300_800), ..draft("Fecha") }).is_err());
    assert!(save(&db, A, Draft { body: "token: ghp_0123456789abcdefghijABCDEF".into(), ..draft("Credencial") }).is_err());
    let x = save(&db, A, draft("Origen")).unwrap();
    let y = save(&db, A, draft("Destino")).unwrap();
    assert!(brain_links::save(&db, A, &Link { note: "n".repeat(400), ..link(x, y, "depende") }).is_ok());
    assert!(brain_links::save(&db, A, &Link { note: "n".repeat(401), ..link(x, y, "refina") }).is_err());
    assert!(brain_links::save(&db, A, &link(x, i64::MAX, "refina")).is_err());
    assert_eq!(brain_links::list(&db, A).unwrap().len(), 1);
}

#[test]
fn ca08_json_malformado_o_desmesurado_no_escribe_ni_entra_en_panico() {
    let db = Db::new();
    let good = r#"{"cards":[{"id":"m:1","x":0,"y":0}]}"#;
    brain_canvas::save(&db, A, good).unwrap();
    let deep = format!("{{\"cards\":[],\"g\":{}{}}}", "[".repeat(5000), "]".repeat(5000));
    let exact = format!(r#"{{"cards":[],"p":"{}"}}"#, "a".repeat(brain_canvas::MAX_LAYOUT_BYTES - 19));
    assert_eq!(exact.len(), brain_canvas::MAX_LAYOUT_BYTES);
    for bad in ["", "null", "{", r#"{"cards":{}}"#, r#"{"cards":null}"#, "\u{feff}{\"cards\":[]}", deep.as_str(),
        &format!("{exact} ")] {
        assert!(brain_canvas::save(&db, A, bad).is_err(), "{}", &bad[..bad.len().min(40)]);
        assert_eq!(brain_canvas::get(&db, A).unwrap().as_deref(), Some(good), "el lienzo anterior sigue intacto");
    }
    brain_canvas::save(&db, A, &exact).unwrap();
    // Una pendiente corrupta en disco se informa como error y no se aplica a medias.
    let id = propose(&db, A, draft("Pendiente corrupta")).unwrap();
    db.execute("UPDATE brain_inferences SET draft='{\"title\":' WHERE id=?1", params![id]).unwrap();
    let before = snapshot(&db);
    assert!(decide_inference(&db, A, id, true, Some(true)).is_err());
    assert!(correct_inference(&db, A, id, "Corregida".into()).is_err());
    assert_eq!(snapshot(&db), before);
    // Rechazar sigue necesitando leer el borrador: la corrupción no se descarta en silencio.
    assert!(decide_inference(&db, A, id, false, None).is_err());
}
