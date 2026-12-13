//! RF-13 / CA-04 / CA-08: auditoría del backend de Studio (`src-tauri/src/studio/`).
//!
//! Submódulo de `studio` enlazado con `#[cfg(test)] #[path]` desde `studio/mod.rs` (no es una
//! prueba de integración de Cargo: no hay `main.rs`). Cada caso abre su propia base SQLite en un
//! directorio temporal y lo borra al terminar; nunca abre perfiles reales ni usa red.
//!
//! Cubre:
//! - Aislamiento A/B por proyecto de pantallas, capturas, referencias, artefactos y comentarios.
//! - Fronteras de integridad: rutas de blobs fuera del almacén, hashes inválidos, MIME/contenido,
//!   límites de tamaño, JSON de región y clave lógica con separadores.
//! - Continuidad: blobs ausentes o corruptos, mapas de componentes con JSON inválido y revisiones
//!   que fallan sin dejar estado parcial.
use std::fs;
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};

use super::artifacts::{self, ArtifactFeedbackInput, PublishArtifactInput};
use super::{design, store};

const A: &str = "/sintetico/proyecto-a";
const B: &str = "/sintetico/proyecto-b";

struct Temp(PathBuf);

impl Temp {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("filigranas-studio-rf13-{tag}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn db(&self) -> Connection {
        crate::db::open(&self.0.join("filigranas.db")).unwrap()
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn png(w: u32, h: u32, fill: u8) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, w, h);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&vec![fill; (w * h * 3) as usize])
        .unwrap();
    bytes
}

fn input(project: &str, key: &str, mime: &str, utf8: &str, b64: Option<String>) -> PublishArtifactInput {
    PublishArtifactInput {
        project: project.into(),
        logical_key: key.into(),
        title: format!("{key} título"),
        mime: mime.into(),
        content_utf8: utf8.into(),
        content_base64: b64,
        work_id: None,
        session_id: None,
        run_id: None,
        origin_kind: None,
        origin_ref: None,
        parent_artifact_id: None,
    }
}

fn feedback(project: &str, artifact_id: i64, region: Option<&str>) -> ArtifactFeedbackInput {
    ArtifactFeedbackInput {
        project: project.into(),
        artifact_id,
        region_json: region.map(str::to_owned),
        comment: "Revisa el contraste".into(),
        author: None,
        origin_session_id: None,
        capture_png_base64: None,
    }
}

fn snapshot(conn: &Connection, sql: &str) -> Vec<String> {
    let mut stmt = conn.prepare(sql).unwrap();
    let rows = stmt
        .query_map([], |r| {
            let n = r.as_ref().column_count();
            let mut parts = Vec::with_capacity(n);
            for i in 0..n {
                let v: rusqlite::types::Value = r.get(i)?;
                parts.push(format!("{v:?}"));
            }
            Ok(parts.join("|"))
        })
        .unwrap();
    rows.collect::<rusqlite::Result<_>>().unwrap()
}

fn artifacts_state(conn: &Connection) -> (Vec<String>, Vec<String>) {
    (
        snapshot(conn, "SELECT * FROM studio_artifacts ORDER BY id"),
        snapshot(conn, "SELECT * FROM studio_artifact_comments ORDER BY id"),
    )
}

fn seed_screens(conn: &Connection) {
    for (id, project) in [(1, A), (2, B)] {
        conn.execute(
            "INSERT INTO design_screens(id,project,name,url,constraints) VALUES(?1,?2,'Home','','Cabecera fija')",
            params![id, project],
        )
        .unwrap();
    }
}

// ---------------------------------------------------------------------------------------------
// Aislamiento A/B de artefactos y comentarios
// ---------------------------------------------------------------------------------------------

#[test]
fn artifacts_of_b_cannot_be_read_reviewed_commented_or_parented_from_a() {
    let tmp = Temp::new("art-ab");
    let mut conn = tmp.db();

    let a1 = artifacts::publish(&mut conn, &tmp.0, A, input(A, "landing", "text/html", "<h1>A</h1>", None)).unwrap();
    let b1 = artifacts::publish(&mut conn, &tmp.0, B, input(B, "landing", "text/html", "<h1>B</h1>", None)).unwrap();
    // La misma clave lógica versiona por separado en cada proyecto.
    assert_eq!((a1.version, b1.version), (1, 1));
    assert_eq!(b1.parent_artifact_id, None);
    artifacts::add_comment(&conn, Some(B), b1.id, None, "Comentario privado de B").unwrap();

    let listed_a = artifacts::list(&conn, A, None).unwrap();
    assert_eq!(listed_a.iter().map(|a| a.id).collect::<Vec<_>>(), vec![a1.id]);
    assert!(artifacts::list(&conn, A, Some("landing")).unwrap().iter().all(|a| a.project == A));

    let before = artifacts_state(&conn);

    assert!(artifacts::preview_artifact(&conn, &tmp.0, A, b1.id, true).unwrap_err().contains("otro workspace"));
    assert!(artifacts::review_artifact(&conn, A, b1.id, "approved", Some("aprobado desde A")).is_err());
    assert!(artifacts::send_feedback(&conn, &tmp.0, A, feedback(A, b1.id, None)).is_err());
    assert!(artifacts::add_comment(&conn, Some(A), b1.id, None, "intrusión").is_err());
    assert!(artifacts::list_comments(&conn, Some(A), b1.id).is_err());

    let mut child = input(A, "otra", "text/plain", "hija", None);
    child.parent_artifact_id = Some(b1.id);
    assert!(artifacts::publish(&mut conn, &tmp.0, A, child).is_err());

    // Ninguna operación rechazada dejó rastro en B ni en A.
    assert_eq!(artifacts_state(&conn), before);
    assert_eq!(artifacts::list_comments(&conn, Some(B), b1.id).unwrap().len(), 1);
}

#[test]
fn identical_content_in_a_and_b_shares_one_verified_blob_and_tampering_affects_both_safely() {
    let tmp = Temp::new("art-cas");
    let mut conn = tmp.db();
    let a = artifacts::publish(&mut conn, &tmp.0, A, input(A, "doc", "text/markdown", "# Igual", None)).unwrap();
    let b = artifacts::publish(&mut conn, &tmp.0, B, input(B, "doc", "text/markdown", "# Igual", None)).unwrap();
    assert_eq!(a.sha256, b.sha256);
    let blob = store::artifacts_dir(&tmp.0).join(&a.sha256);
    assert!(blob.is_file());
    // Un blob alterado no se sirve a ningún proyecto (T25) y no provoca pánico.
    fs::write(&blob, b"# Distinto").unwrap();
    assert!(artifacts::preview_artifact(&conn, &tmp.0, A, a.id, false).unwrap_err().contains("SHA-256"));
    assert!(artifacts::preview_artifact(&conn, &tmp.0, B, b.id, false).unwrap_err().contains("SHA-256"));
    // Republicar el contenido original repara el blob sin cambiar los registros previos.
    let a2 = artifacts::publish(&mut conn, &tmp.0, A, input(A, "doc", "text/markdown", "# Igual", None)).unwrap();
    assert_eq!(a2.version, 2);
    assert!(artifacts::preview_artifact(&conn, &tmp.0, B, b.id, false).is_ok());
}

// ---------------------------------------------------------------------------------------------
// Fronteras de integridad (CA-08)
// ---------------------------------------------------------------------------------------------

#[test]
fn recorded_blob_paths_outside_the_store_are_rejected_even_with_a_matching_hash() {
    let tmp = Temp::new("art-path");
    let mut conn = tmp.db();
    let art = artifacts::publish(&mut conn, &tmp.0, A, input(A, "nota", "text/plain", "secreto", None)).unwrap();

    let outside = tmp.0.join("fuera.txt");
    fs::write(&outside, "secreto").unwrap();
    let traversal = store::artifacts_dir(&tmp.0).join("..").join("fuera.txt");
    for forged in [paths_to_string(&outside), paths_to_string(&traversal)] {
        conn.execute("UPDATE studio_artifacts SET blob_path=?1 WHERE id=?2", params![forged, art.id]).unwrap();
        let e = artifacts::preview_artifact(&conn, &tmp.0, A, art.id, false).unwrap_err();
        assert!(e.contains("fuera del almacén"), "{forged}: {e}");
        assert!(artifacts::send_feedback(&conn, &tmp.0, A, feedback(A, art.id, None)).is_err());
    }
    assert!(store::read_verified(&outside, &store::sha256_hex(b"secreto"), Some(&tmp.0)).is_err());
}

fn paths_to_string(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

#[test]
fn corrupted_hash_column_fails_closed_without_panicking() {
    let tmp = Temp::new("art-hash");
    let mut conn = tmp.db();
    let art = artifacts::publish(&mut conn, &tmp.0, A, input(A, "nota", "text/plain", "hola", None)).unwrap();
    for bad in ["", "abc", "../../etc/passwd", &"G".repeat(64)] {
        conn.execute("UPDATE studio_artifacts SET sha256=?1 WHERE id=?2", params![bad, art.id]).unwrap();
        assert!(artifacts::preview_artifact(&conn, &tmp.0, A, art.id, false).is_err());
        // `send_feedback` recorta el hash a 12 caracteres: debe fallar antes, nunca por pánico.
        assert!(artifacts::send_feedback(&conn, &tmp.0, A, feedback(A, art.id, None)).is_err());
    }
    assert!(!store::is_valid_sha256(&"A".repeat(64)), "solo hexadecimal en minúsculas");
}

#[test]
fn publish_validates_key_mime_content_and_size_and_never_writes_outside_the_store() {
    let tmp = Temp::new("art-val");
    let mut conn = tmp.db();
    let cases: Vec<(PublishArtifactInput, &str)> = vec![
        (input(A, "", "text/plain", "x", None), "clave vacía"),
        (input(A, "a\u{0}b", "text/plain", "x", None), "clave con control"),
        (input(A, &"k".repeat(129), "text/plain", "x", None), "clave larga"),
        (input(A, "k", "application/javascript", "x", None), "MIME prohibido"),
        (input(A, "k", "text/plain", "", None), "contenido vacío"),
        (input(A, "k", "image/png", "", Some(STANDARD.encode(b"no es png"))), "PNG falso"),
        (input(A, "k", "image/jpeg", "", Some(STANDARD.encode(png(64, 64, 1)))), "MIME distinto"),
        (input(A, "k", "application/pdf", "", Some(STANDARD.encode(b"<html>"))), "PDF falso"),
        (input(A, "k", "image/svg+xml", "<html></html>", None), "SVG sin raíz"),
        (input(A, "k", "text/plain", "", Some(STANDARD.encode([0xff, 0xfe, 0xfd]))), "UTF-8 inválido"),
        (input(A, "k", "text/plain", "", Some("%%%".into())), "base64 inválido"),
        (input(A, "k", "text/plain", "", Some("A".repeat(10 * 1024 * 1024 / 3 * 4 + 8))), "más de 10 MiB"),
    ];
    for (case, label) in cases {
        assert!(artifacts::publish(&mut conn, &tmp.0, A, case).is_err(), "{label} debería rechazarse");
    }
    assert!(artifacts::list(&conn, A, None).unwrap().is_empty());
    assert!(!store::artifacts_dir(&tmp.0).exists() || fs::read_dir(store::artifacts_dir(&tmp.0)).unwrap().next().is_none());

    // Una clave lógica con separadores no influye en la ruta: el blob se direcciona por SHA-256.
    let art = artifacts::publish(&mut conn, &tmp.0, A, input(A, "../../escape/..\\x", "text/plain", "ok", None)).unwrap();
    let path: String = conn.query_row("SELECT blob_path FROM studio_artifacts WHERE id=?1", [art.id], |r| r.get(0)).unwrap();
    assert_eq!(Path::new(&path), store::artifacts_dir(&tmp.0).join(&art.sha256));
    assert!(!tmp.0.join("escape").exists() && !tmp.0.parent().unwrap().join("escape").exists());
}

#[test]
fn comment_region_must_be_a_bounded_json_object() {
    let tmp = Temp::new("art-region");
    let mut conn = tmp.db();
    let art = artifacts::publish(&mut conn, &tmp.0, A, input(A, "nota", "text/plain", "hola", None)).unwrap();
    let huge = format!(r#"{{"x":1,"pad":"{}"}}"#, "x".repeat(8 * 1024));
    for bad in ["no es json", "[1,2]", "42", "{\"x\":", huge.as_str()] {
        assert!(artifacts::add_comment(&conn, Some(A), art.id, Some(bad), "cuerpo").is_err(), "{bad:.20}");
        assert!(artifacts::send_feedback(&conn, &tmp.0, A, feedback(A, art.id, Some(bad))).is_err(), "{bad:.20}");
    }
    assert!(artifacts::list_comments(&conn, Some(A), art.id).unwrap().is_empty());
    let ok = artifacts::add_comment(&conn, Some(A), art.id, Some(r#"{"x":1,"y":2,"width":3,"height":4}"#), "cuerpo").unwrap();
    assert!(ok.region_json.is_some());
    assert!(artifacts::add_comment(&conn, Some(A), art.id, None, "sin región").is_ok());
}

#[test]
fn feedback_capture_must_be_png_and_bounded() {
    let tmp = Temp::new("art-capture");
    let mut conn = tmp.db();
    let art = artifacts::publish(&mut conn, &tmp.0, A, input(A, "nota", "text/plain", "hola", None)).unwrap();
    let mut fb = feedback(A, art.id, None);
    fb.capture_png_base64 = Some(STANDARD.encode(b"GIF89a....."));
    assert!(artifacts::send_feedback(&conn, &tmp.0, A, fb).is_err());
    let mut fb = feedback(A, art.id, None);
    fb.capture_png_base64 = Some("A".repeat(10 * 1024 * 1024 / 3 * 4 + 8));
    assert!(artifacts::send_feedback(&conn, &tmp.0, A, fb).is_err());
    let mut fb = feedback(A, art.id, None);
    let capture = png(64, 64, 9);
    fb.capture_png_base64 = Some(STANDARD.encode(&capture));
    let dispatch = artifacts::send_feedback(&conn, &tmp.0, A, fb).unwrap();
    assert_eq!(dispatch.comment.capture_sha256.as_deref(), Some(store::sha256_hex(&capture).as_str()));
    assert!(dispatch.stable_ref.starts_with("studio:nota@v1#"));
}

// ---------------------------------------------------------------------------------------------
// Atomicidad y continuidad
// ---------------------------------------------------------------------------------------------

#[test]
fn rejected_review_note_does_not_leave_the_review_state_changed() {
    let tmp = Temp::new("art-review");
    let mut conn = tmp.db();
    let art = artifacts::publish(&mut conn, &tmp.0, A, input(A, "nota", "text/plain", "hola", None)).unwrap();
    let before = artifacts_state(&conn);
    let long_note = "n".repeat(4001);
    assert!(artifacts::review_artifact(&conn, A, art.id, "approved", Some(&long_note)).is_err());
    assert_eq!(artifacts_state(&conn), before, "la revisión rechazada no debe aprobar el artefacto");
    assert!(artifacts::review_artifact(&conn, A, art.id, "aprobado", None).is_err());
    assert_eq!(artifacts_state(&conn), before);

    let approved = artifacts::review_artifact(&conn, A, art.id, "approved", Some("ok")).unwrap();
    assert_eq!(approved.review_state, "approved");
    assert!(approved.approved_at.is_some());
    let reopened = artifacts::review_artifact(&conn, A, art.id, "changes_requested", None).unwrap();
    assert_eq!(reopened.approved_at, None);
    assert_eq!(artifacts::list_comments(&conn, Some(A), art.id).unwrap().len(), 1);
}

// ---------------------------------------------------------------------------------------------
// Diseño: pantallas, capturas, referencias y componentes
// ---------------------------------------------------------------------------------------------

#[test]
fn design_resources_of_b_are_unreachable_with_project_a() {
    let tmp = Temp::new("design-ab");
    let conn = tmp.db();
    seed_screens(&conn);
    let image = png(64, 64, 3);
    let shot_b = design::save_image(&conn, Some(&tmp.0), 2, &image, (64, 64), "fixture", None, "B").unwrap();
    let ref_b = design::add_reference(&conn, Some(&tmp.0), B, 2, "b.png", &STANDARD.encode(&image)).unwrap();
    conn.execute(
        "INSERT INTO design_component_maps(shot,components) VALUES(?1,'[]')",
        [shot_b],
    )
    .unwrap();
    let snapshot_all = |c: &Connection| {
        (
            snapshot(c, "SELECT id,project,name,url,constraints,revision,approved FROM design_screens ORDER BY id"),
            snapshot(c, "SELECT id,screen,status,sha256,blob_path FROM design_shots ORDER BY id"),
            snapshot(c, "SELECT id,screen,name,sha256 FROM design_references ORDER BY id"),
        )
    };
    let before = snapshot_all(&conn);

    assert!(design::read_screen(&conn, A, 2).is_err());
    assert!(design::add_reference(&conn, Some(&tmp.0), A, 2, "x.png", &STANDARD.encode(&image)).is_err());
    let review: design::Review = serde_json::from_value(serde_json::json!({
        "shot": shot_b, "baseline": null, "revision": 1, "approve": true, "confirmed": true
    }))
    .unwrap();
    assert!(design::review_shot(&conn, A, 2, review).is_err());
    // Con una pantalla propia de A tampoco se alcanzan capturas, referencias ni componentes de B.
    assert!(design::image(&conn, Some(&tmp.0), 1, shot_b).is_err());
    assert!(design::brief_references(&conn, Some(&tmp.0), 1, &[ref_b]).is_err());
    assert!(design::components(&conn, 1, shot_b).is_err());
    let review: design::Review = serde_json::from_value(serde_json::json!({
        "shot": shot_b, "baseline": null, "revision": 1, "approve": false, "confirmed": true
    }))
    .unwrap();
    assert!(design::review_shot(&conn, A, 1, review).is_err());

    assert_eq!(snapshot_all(&conn), before);
    // B sigue leyendo sus propios datos.
    assert_eq!(design::image(&conn, Some(&tmp.0), 2, shot_b).unwrap(), image);
    assert_eq!(design::brief_references(&conn, Some(&tmp.0), 2, &[ref_b]).unwrap()[0].2, image);
}

#[test]
fn design_blobs_missing_corrupt_or_out_of_store_fail_closed() {
    let tmp = Temp::new("design-blob");
    let conn = tmp.db();
    seed_screens(&conn);
    let image = png(64, 64, 5);
    let shot = design::save_image(&conn, Some(&tmp.0), 1, &image, (64, 64), "fixture", None, "A").unwrap();
    let path: String = conn.query_row("SELECT blob_path FROM design_shots WHERE id=?1", [shot], |r| r.get(0)).unwrap();

    // Ruta registrada fuera del almacén con el mismo contenido: rechazada.
    let outside = tmp.0.join("robada.png");
    fs::write(&outside, &image).unwrap();
    conn.execute("UPDATE design_shots SET blob_path=?1 WHERE id=?2", params![paths_to_string(&outside), shot]).unwrap();
    assert!(design::image(&conn, Some(&tmp.0), 1, shot).unwrap_err().contains("fuera del almacén"));
    conn.execute("UPDATE design_shots SET blob_path=?1 WHERE id=?2", params![path, shot]).unwrap();

    // Blob ausente: error explícito, sin caer al BLOB inline vacío.
    fs::remove_file(&path).unwrap();
    assert!(design::image(&conn, Some(&tmp.0), 1, shot).unwrap_err().contains("desaparecido"));

    // Fila sin blob ni hash ni bytes inline: error explícito.
    conn.execute("UPDATE design_shots SET sha256=NULL, blob_path=NULL WHERE id=?1", [shot]).unwrap();
    assert!(design::image(&conn, Some(&tmp.0), 1, shot).is_err());

    // Mapa de componentes con JSON inválido: error, no pánico ni lista vacía silenciosa.
    let shot2 = design::save_image(&conn, Some(&tmp.0), 1, &image, (64, 64), "fixture", None, "A2").unwrap();
    conn.execute("INSERT INTO design_component_maps(shot,components) VALUES(?1,'{roto')", [shot2]).unwrap();
    assert!(design::components(&conn, 1, shot2).is_err());
}

#[test]
fn design_inputs_respect_formats_and_limits() {
    let tmp = Temp::new("design-limits");
    let conn = tmp.db();
    seed_screens(&conn);
    let ok = STANDARD.encode(png(64, 64, 7));
    for name in ["", " ", "a\nb", &"n".repeat(256)] {
        assert!(design::add_reference(&conn, Some(&tmp.0), A, 1, name, &ok).is_err(), "{name:?}");
    }
    assert!(design::add_reference(&conn, Some(&tmp.0), A, 1, "x.png", "%%%").is_err());
    assert!(design::add_reference(&conn, Some(&tmp.0), A, 1, "x.png", &STANDARD.encode(b"texto")).is_err());
    assert!(design::add_reference(&conn, Some(&tmp.0), A, 1, "x.png", &"A".repeat(3 * 1024 * 1024)).is_err());
    // El nombre con separadores es solo metadato: el blob queda en `artifacts/<sha256>`.
    let id = design::add_reference(&conn, Some(&tmp.0), A, 1, "../../fuera.png", &ok).unwrap();
    let path: String = conn.query_row("SELECT blob_path FROM design_references WHERE id=?1", [id], |r| r.get(0)).unwrap();
    assert_eq!(Path::new(&path).parent().unwrap(), store::artifacts_dir(&tmp.0));
    for i in 0..5 {
        design::add_reference(&conn, Some(&tmp.0), A, 1, &format!("r{i}.png"), &ok).unwrap();
    }
    assert!(design::add_reference(&conn, Some(&tmp.0), A, 1, "septima.png", &ok).unwrap_err().contains("seis"));
    // Sin almacén en disco no se aceptan blobs mayores de 64 KiB inline (ADR-T06).
    let big = vec![0u8; store::MAX_INLINE_BLOB_BYTES + 1];
    assert!(design::save_image(&conn, None, 1, &big, (64, 64), "fixture", None, "").is_err());
    assert!(design::save_image(&conn, Some(&tmp.0), 1, &png(64, 64, 1), (64, 64), "fixture", None, &"n".repeat(1001)).is_err());
}
