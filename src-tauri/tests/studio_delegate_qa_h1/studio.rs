//! H1/B-05, CA-04 y CA-08 en Studio (`src-tauri/src/studio/`).
//!
//! Submódulo de `studio` enlazado con `#[cfg(test)] #[path]` desde `studio/mod.rs`, así que
//! `lib.rs` no cambia. Cada caso abre su propia SQLite y su almacén en un directorio temporal y
//! los cierra (`drop`) antes de borrarlo. No usa perfiles reales, Chrome ni red.
//!
//! - La sonda `store::io_probe` se dispara al empezar cada lectura o escritura de un blob e intenta
//!   tomar `db` como lo haría un lector concurrente: si está ocupado, el comando retiene el lock
//!   durante la E/S de disco (H1/B-05).
//! - Un fallo de validación o de SQLite después de escribir el blob no deja blobs huérfanos, y
//!   retirar una referencia recoge su blob solo cuando nadie más lo usa.
//! - Las pantallas se resuelven con `workspace::project_path`: un enlace simbólico que sale de la
//!   carpeta de proyectos se rechaza.
use std::cell::Cell;
use std::fs;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};

use super::artifacts::{self, ArtifactFeedbackInput, PublishArtifactInput};
use super::{design, store};
use crate::CmdResult;

const A: &str = "/sintetico/h1-a";
const B: &str = "/sintetico/h1-b";

fn same(_: &Connection, project: &str) -> CmdResult<String> {
    Ok(project.to_owned())
}

fn temp(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("filigranas-h1-{tag}-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn open(dir: &Path) -> Arc<Mutex<Connection>> {
    Arc::new(Mutex::new(crate::db::open(&dir.join("filigranas.db")).unwrap()))
}

fn png(fill: u8) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, 64, 64);
    encoder.set_color(png::ColorType::Rgb);
    encoder.write_header().unwrap().write_image_data(&[fill; 64 * 64 * 3]).unwrap();
    bytes
}

fn blob_exists(dir: &Path, bytes: &[u8]) -> bool {
    store::artifacts_dir(dir).join(store::sha256_hex(bytes)).exists()
}

fn input(project: &str, key: &str, content: &str, parent: Option<i64>) -> PublishArtifactInput {
    PublishArtifactInput {
        project: project.into(),
        logical_key: key.into(),
        title: key.into(),
        mime: "text/html".into(),
        content_utf8: content.into(),
        content_base64: None,
        work_id: None,
        session_id: None,
        run_id: None,
        origin_kind: None,
        origin_ref: None,
        parent_artifact_id: parent,
    }
}

fn feedback(project: &str, artifact_id: i64, comment: &str, capture: Option<&[u8]>) -> ArtifactFeedbackInput {
    ArtifactFeedbackInput {
        project: project.into(),
        artifact_id,
        region_json: Some(r#"{"x":1,"y":2}"#.into()),
        comment: comment.into(),
        author: None,
        origin_session_id: None,
        capture_png_base64: capture.map(|c| STANDARD.encode(c)),
    }
}

fn screen(db: &Mutex<Connection>, project: &str, name: &str) -> i64 {
    let conn = db.lock().unwrap();
    conn.execute(
        "INSERT INTO design_screens(project,name,url,constraints) VALUES(?1,?2,'http://localhost:5173/','')",
        params![project, name],
    )
    .unwrap();
    conn.last_insert_rowid()
}

/// Lector concurrente simulado: cuenta las E/S de blobs y cuántas ocurrieron con `db` tomado.
struct Probe {
    calls: Rc<Cell<u32>>,
    held: Rc<Cell<u32>>,
}

impl Probe {
    fn new(db: &Arc<Mutex<Connection>>) -> Self {
        let (calls, held) = (Rc::new(Cell::new(0)), Rc::new(Cell::new(0)));
        let (c, h, db) = (calls.clone(), held.clone(), db.clone());
        store::io_probe::set(move || {
            c.set(c.get() + 1);
            if db.try_lock().is_err() {
                h.set(h.get() + 1);
            }
        });
        Self { calls, held }
    }

    /// Devuelve `(E/S observadas, E/S con el lock tomado)` y pone los contadores a cero.
    fn take(&self) -> (u32, u32) {
        (self.calls.replace(0), self.held.replace(0))
    }
}

impl Drop for Probe {
    fn drop(&mut self) {
        store::io_probe::clear();
    }
}

#[test]
fn h1_artifact_publish_preview_and_feedback_do_blob_io_without_holding_the_db_lock() {
    let dir = temp("artifacts");
    let db = open(&dir);
    let probe = Probe::new(&db);

    let art = artifacts::publish_shared(&db, &dir, input(A, "landing", "<h1>v1</h1>", None), &same).unwrap();
    let (calls, held) = probe.take();
    assert!(calls >= 1, "publish no escribió ningún blob");
    assert_eq!(held, 0, "publish retiene state.db durante la escritura del blob");

    let preview = artifacts::preview_shared(&db, &dir, A, art.id, false, &same).unwrap();
    assert!(preview.verified_sha256);
    let (calls, held) = probe.take();
    assert!(calls >= 1);
    assert_eq!(held, 0, "preview retiene state.db durante la lectura y el hash del blob");

    let capture = png(7);
    let dispatch = artifacts::send_feedback_shared(&db, &dir, feedback(A, art.id, "Sube el contraste", Some(&capture)), &same).unwrap();
    assert_eq!(dispatch.comment.capture_sha256.as_deref(), Some(store::sha256_hex(&capture).as_str()));
    let (calls, held) = probe.take();
    assert!(calls >= 2, "feedback debe leer el artefacto y escribir la captura");
    assert_eq!(held, 0, "feedback retiene state.db durante la E/S de blobs");

    drop(probe);
    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn h1_design_reference_import_capture_and_brief_do_blob_io_without_holding_the_db_lock() {
    let dir = temp("design");
    let db = open(&dir);
    let sc = screen(&db, A, "Inicio");
    let session = crate::db::create_session(&db.lock().unwrap(), A, "claude", "h1", &["h1"]).unwrap().id;
    let probe = Probe::new(&db);

    let reference = design::reference_add_shared(&db, &dir, A, sc, "ref.png", &STANDARD.encode(png(1)), &same).unwrap();
    let (calls, held) = probe.take();
    assert!(calls >= 1);
    assert_eq!(held, 0, "design_reference_add retiene state.db durante la escritura del blob");

    design::import_shared(&db, &dir, A, sc, &STANDARD.encode(png(2)), "importada", &same).unwrap();
    let (calls, held) = probe.take();
    assert!(calls >= 1);
    assert_eq!(held, 0, "design_import retiene state.db durante la escritura del blob");

    let shot = design::store_capture(&db, &dir, A, sc, "http://localhost:5173/", &png(3), (64, 64), "http://localhost:5173/", "chrome", &[], &same).unwrap();
    let (calls, held) = probe.take();
    assert!(calls >= 1);
    assert_eq!(held, 0, "design_capture retiene state.db durante la escritura del blob");

    let brief: design::Brief = serde_json::from_value(serde_json::json!({
        "session": session, "screen": sc, "shot": shot,
        "region": {"x": 0, "y": 0, "width": 10, "height": 10},
        "request": "Ajusta el título", "compare": false, "confirmed": true,
        "references": [reference], "component": null
    }))
    .unwrap();
    let inputs = design::collect_brief(&db, &dir, A, &brief, &same).unwrap();
    assert_eq!((inputs.pngs.len(), inputs.references.len()), (1, 1));
    assert_eq!(inputs.pngs[0], png(3));
    let (calls, held) = probe.take();
    assert!(calls >= 2);
    assert_eq!(held, 0, "design_send retiene state.db mientras lee capturas y referencias");

    drop(probe);
    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn h1_failed_commits_after_writing_do_not_leave_orphan_blobs() {
    let dir = temp("orphans");
    let db = open(&dir);
    let b_art = artifacts::publish_shared(&db, &dir, input(B, "b", "<p>contenido de B</p>", None), &same).unwrap();

    // Padre de otro proyecto: se rechaza y el blob nuevo no queda en disco.
    let content = "<p>huérfano por padre ajeno</p>";
    let error = artifacts::publish_shared(&db, &dir, input(A, "a", content, Some(b_art.id)), &same).unwrap_err();
    assert!(error.contains("otro workspace"), "{error}");
    assert!(!blob_exists(&dir, content.as_bytes()), "publish deja un blob huérfano tras rechazar el padre");
    // También con la función sobre una conexión directa.
    {
        let mut conn = db.lock().unwrap();
        assert!(artifacts::publish(&mut conn, &dir, A, input(A, "a", content, Some(b_art.id))).is_err());
    }
    assert!(!blob_exists(&dir, content.as_bytes()), "publish (conexión directa) deja un blob huérfano");

    // El mismo contenido que ya usa B no se borra al fallar en A.
    let error = artifacts::publish_shared(&db, &dir, input(A, "a", "<p>contenido de B</p>", Some(b_art.id)), &same).unwrap_err();
    assert!(error.contains("otro workspace"), "{error}");
    assert!(blob_exists(&dir, b"<p>contenido de B</p>"), "se borró un blob que B sigue usando");
    artifacts::preview_shared(&db, &dir, B, b_art.id, false, &same).unwrap();

    // Fallo real de SQLite al insertar: tampoco queda el blob.
    db.lock().unwrap().execute_batch(
        "CREATE TRIGGER h1_fail BEFORE INSERT ON studio_artifacts BEGIN SELECT RAISE(ABORT, 'fallo simulado'); END;",
    ).unwrap();
    let content = "<p>fallo de SQLite</p>";
    let error = artifacts::publish_shared(&db, &dir, input(A, "sqlite", content, None), &same).unwrap_err();
    assert!(error.contains("fallo simulado"), "{error}");
    assert!(!blob_exists(&dir, content.as_bytes()), "un fallo de SQLite deja el blob huérfano");
    db.lock().unwrap().execute_batch("DROP TRIGGER h1_fail;").unwrap();

    // Feedback con comentario vacío: antes escribía la captura y después rechazaba el comentario.
    let capture = png(9);
    for result in [
        artifacts::send_feedback_shared(&db, &dir, feedback(B, b_art.id, "   ", Some(&capture)), &same),
        artifacts::send_feedback(&db.lock().unwrap(), &dir, B, feedback(B, b_art.id, "   ", Some(&capture))),
    ] {
        assert!(result.unwrap_err().contains("comentario"));
        assert!(!blob_exists(&dir, &capture), "feedback rechazado deja la captura huérfana");
    }
    let comments: i64 = db.lock().unwrap().query_row("SELECT count(*) FROM studio_artifact_comments", [], |r| r.get(0)).unwrap();
    assert_eq!(comments, 0);

    // Captura cuya URL cambió durante la captura: no queda la fila ni el blob.
    let sc = screen(&db, A, "Inicio");
    let shot = png(11);
    let error = design::store_capture(&db, &dir, A, sc, "http://localhost:9999/", &shot, (64, 64), "http://localhost:9999/", "", &[], &same).unwrap_err();
    assert!(error.contains("URL cambió"), "{error}");
    assert!(!blob_exists(&dir, &shot), "una captura rechazada deja su blob");

    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn removing_a_reference_collects_its_blob_only_when_nothing_else_uses_it() {
    let dir = temp("gc");
    let db = open(&dir);
    let sc = screen(&db, A, "Inicio");
    let other = screen(&db, B, "Inicio");
    let image = png(21);
    let data = STANDARD.encode(&image);
    let r1 = design::reference_add_shared(&db, &dir, A, sc, "uno.png", &data, &same).unwrap();
    let r2 = design::reference_add_shared(&db, &dir, A, sc, "dos.png", &data, &same).unwrap();
    let rb = design::reference_add_shared(&db, &dir, B, other, "b.png", &data, &same).unwrap();
    assert!(blob_exists(&dir, &image));

    // Desde A no se puede retirar la referencia de B.
    assert!(design::reference_remove_shared(&db, &dir, A, other, rb, &same).is_err());
    design::reference_remove_shared(&db, &dir, A, sc, r1, &same).unwrap();
    assert!(blob_exists(&dir, &image), "se borró un blob que otra referencia usa");
    design::reference_remove_shared(&db, &dir, A, sc, r2, &same).unwrap();
    assert!(blob_exists(&dir, &image), "se borró un blob que B usa");
    design::reference_remove_shared(&db, &dir, B, other, rb, &same).unwrap();
    assert!(!blob_exists(&dir, &image), "retirar la última referencia deja el blob huérfano");

    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn reference_limit_is_rechecked_when_committing_after_the_unlocked_write() {
    let dir = temp("recheck");
    let db = open(&dir);
    let sc = screen(&db, A, "Inicio");
    for n in 0..5u8 {
        design::reference_add_shared(&db, &dir, A, sc, &format!("r{n}.png"), &STANDARD.encode(png(40 + n)), &same).unwrap();
    }
    // Durante la escritura del sexto blob, otro escritor añade la sexta referencia.
    let racer = db.clone();
    let done = Rc::new(Cell::new(false));
    let flag = done.clone();
    store::io_probe::set(move || {
        if flag.get() {
            return;
        }
        if let Ok(conn) = racer.try_lock() {
            conn.execute(
                "INSERT INTO design_references(screen,name,mime,bytes) VALUES(?1,'carrera.png','image/png',X'00')",
                [sc],
            )
            .unwrap();
            flag.set(true);
        }
    });
    let image = png(99);
    let result = design::reference_add_shared(&db, &dir, A, sc, "septima.png", &STANDARD.encode(&image), &same);
    store::io_probe::clear();
    assert!(done.get(), "el escritor concurrente no pudo entrar: el lock sigue tomado durante la E/S");
    assert!(result.unwrap_err().contains("seis referencias"));
    let count: i64 = db.lock().unwrap().query_row("SELECT count(*) FROM design_references WHERE screen=?1", [sc], |r| r.get(0)).unwrap();
    assert_eq!(count, 6);
    assert!(!blob_exists(&dir, &image), "la carrera perdida deja el blob huérfano");

    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn commit_rewrites_a_blob_collected_between_the_unlocked_write_and_the_commit() {
    let dir = temp("collector");
    let db = open(&dir);
    let bytes = b"<p>recogido a mitad</p>".to_vec();
    let target = store::artifacts_dir(&dir).join(store::sha256_hex(&bytes));

    // Un «recolector» toma el lock, espera a que aparezca el blob y lo retira antes de soltarlo.
    let (ready_tx, ready_rx) = std::sync::mpsc::channel();
    let collector = {
        let (db, target) = (db.clone(), target.clone());
        std::thread::spawn(move || {
            let guard = db.lock().unwrap();
            ready_tx.send(()).unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
            while !target.exists() && std::time::Instant::now() < deadline {
                std::thread::yield_now();
            }
            let removed = fs::remove_file(&target).is_ok();
            drop(guard);
            removed
        })
    };
    ready_rx.recv().unwrap();
    let mut commits = 0;
    let hash = store::write_then_commit(&db, &dir, &bytes, |_, hash, _| {
        commits += 1;
        Ok(hash.to_owned())
    })
    .unwrap();
    assert!(collector.join().unwrap(), "el recolector no llegó a retirar el blob");
    assert_eq!(commits, 1, "solo se confirma una vez, con el blob presente");
    assert_eq!(fs::read(&target).unwrap(), bytes, "se confirmó una fila sin su blob");
    assert_eq!(hash, store::sha256_hex(&bytes));

    drop(db);
    let _ = fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn screens_resolve_the_project_path_and_reject_symlink_escapes() {
    let dir = temp("screens");
    let root = dir.join("raiz");
    let outside = dir.join("fuera");
    fs::create_dir_all(root.join("a")).unwrap();
    fs::create_dir_all(root.join("b")).unwrap();
    fs::create_dir_all(&outside).unwrap();
    std::os::unix::fs::symlink(root.join("a"), root.join("alias")).unwrap();
    std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
    let db = open(&dir);
    crate::db::set_setting(&db.lock().unwrap(), "root", &crate::paths::to_string(&root)).unwrap();
    let resolve = |conn: &Connection, p: &str| crate::workspace::project_path(conn, p);
    let a = resolve(&db.lock().unwrap(), &crate::paths::to_string(&root.join("a"))).unwrap();
    let b = resolve(&db.lock().unwrap(), &crate::paths::to_string(&root.join("b"))).unwrap();
    let sa = screen(&db, &a, "Inicio");
    let sb = screen(&db, &b, "Inicio");

    let path = |p: &Path| crate::paths::to_string(p);
    assert!(design::screen_for(&db, &path(&root.join("a")), sa, &resolve).is_ok());
    // Un alias dentro de la raíz resuelve al mismo proyecto, como en design_list y design_save.
    assert!(design::screen_for(&db, &path(&root.join("alias")), sa, &resolve).is_ok(), "el alias de A no resuelve como en design_list");
    // Un enlace que sale de la carpeta de proyectos o un `..` se rechazan como ruta, no como pantalla.
    let escape = design::screen_for(&db, &path(&root.join("escape")), sa, &resolve).err().unwrap();
    assert!(escape.contains("fuera de la carpeta de proyectos"), "{escape}");
    let dotdot = design::screen_for(&db, &path(&root.join("a").join("..").join("..").join("fuera")), sa, &resolve).err().unwrap();
    assert!(dotdot.contains("fuera de la carpeta de proyectos"), "{dotdot}");
    // Aislamiento A/B: la pantalla de B no se alcanza desde A ni desde su alias.
    assert!(design::screen_for(&db, &path(&root.join("a")), sb, &resolve).is_err());
    assert!(design::screen_for(&db, &path(&root.join("alias")), sb, &resolve).is_err());
    // Retirar referencias usa la misma frontera.
    let image = STANDARD.encode(png(5));
    let reference = design::reference_add_shared(&db, &dir, &path(&root.join("alias")), sa, "r.png", &image, &resolve).unwrap();
    assert!(design::reference_remove_shared(&db, &dir, &path(&root.join("escape")), sa, reference, &resolve).is_err());
    design::reference_remove_shared(&db, &dir, &path(&root.join("alias")), sa, reference, &resolve).unwrap();

    drop(db);
    let _ = fs::remove_dir_all(&dir);
}
