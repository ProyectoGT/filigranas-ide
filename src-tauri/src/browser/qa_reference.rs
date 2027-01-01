//! Capturas de QA frente a una referencia elegida por el usuario.
//!
//! La referencia es una copia de la evidencia, así que sobrevive a su caducidad.
//! Es una ayuda para mirar: no aprueba nada ni cuenta como comprobación de QA
//! (para eso sigue `assertVisual`, que exige el hash exacto).
use std::io::Cursor;
use std::path::{Path, PathBuf};

use base64::Engine;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::{err, AppState, CmdResult};

const MAX_PNG: u64 = 8 * 1024 * 1024;
const MAX_PIXELS: u64 = 16_000_000;
/// Diferencia por canal que se considera ruido del suavizado de bordes.
const NOISE: u8 = 8;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub current: String,
    /// `None`: todavía no hay referencia para esta página.
    pub reference: Option<String>,
    /// Porcentaje de píxeles distintos.
    pub percent: Option<f64>,
}

struct Image {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

fn decode(bytes: &[u8]) -> CmdResult<Image> {
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8() | png::Transformations::ALPHA);
    let mut reader = decoder.read_info().map_err(|_| "La captura no es un PNG válido.")?;
    let (width, height) = (reader.info().width, reader.info().height);
    if u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err("La captura es demasiado grande para compararla.".into());
    }
    let mut buf = vec![0; reader.output_buffer_size().ok_or("La captura es demasiado grande para compararla.")?];
    let frame = reader.next_frame(&mut buf).map_err(|_| "La captura está incompleta.")?;
    buf.truncate(frame.buffer_size());
    let rgba = match frame.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::GrayscaleAlpha => buf.as_chunks::<2>().0.iter().flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        _ => return Err("Formato de captura no admitido.".into()),
    };
    Ok(Image { width, height, rgba })
}

/// Porcentaje de píxeles distintos. Lo que solo existe en una de las dos cuenta
/// como distinto, para que un cambio de tamaño no pase inadvertido.
fn difference(a: &Image, b: &Image) -> f64 {
    let (width, height) = (a.width.min(b.width) as usize, a.height.min(b.height) as usize);
    let total = u64::from(a.width.max(b.width)) * u64::from(a.height.max(b.height));
    if total == 0 {
        return 0.0;
    }
    let mut same = 0u64;
    for y in 0..height {
        let row = |i: &Image| y * i.width as usize * 4;
        let (ra, rb) = (&a.rgba[row(a)..row(a) + width * 4], &b.rgba[row(b)..row(b) + width * 4]);
        same += ra.as_chunks::<4>().0.iter().zip(rb.as_chunks::<4>().0.iter())
            .filter(|(p, q)| p.iter().zip(q.iter()).all(|(x, y)| x.abs_diff(*y) <= NOISE))
            .count() as u64;
    }
    (total - same) as f64 * 100.0 / total as f64
}

fn valid_sha(sha: &str) -> bool {
    sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn read_png(path: &Path) -> CmdResult<Vec<u8>> {
    if std::fs::metadata(path).map_err(err)?.len() > MAX_PNG {
        return Err("La captura es demasiado grande para compararla.".into());
    }
    std::fs::read(path).map_err(err)
}

/// El nombre sale de un hash: ni el proyecto ni la página llegan a la ruta.
fn reference_path(root: &Path, project: &str, page_key: &str, page: &str) -> PathBuf {
    let mut hash = Sha256::new();
    for part in [project, page_key, page] {
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part.as_bytes());
    }
    root.join(format!("{:x}.png", hash.finalize()))
}

/// Bytes de una captura de esa ejecución y el sitio de su referencia.
fn locate(app: &AppHandle, run_id: &str, sha: &str, page: &str) -> CmdResult<(Vec<u8>, PathBuf)> {
    if !valid_sha(sha) || page.len() > 2048 {
        return Err("captura no válida".into());
    }
    let row = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        conn.query_row(
            "SELECT r.evidence_dir, s.project, s.page_key FROM qa_runs r JOIN qa_sessions s ON s.id=r.session_id WHERE r.id=?1",
            params![run_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
        ).optional().map_err(err)?
    };
    let (dir, project, page_key) = row.ok_or("Esa ejecución de QA ya no existe.")?;
    let bytes = read_png(&Path::new(&dir).join(format!("{sha}.png"))).map_err(|_| "Esa captura ya no está guardada.")?;
    if format!("{:x}", Sha256::digest(&bytes)) != sha {
        return Err("La captura guardada no coincide con la original.".into());
    }
    let root = app.path().app_data_dir().map_err(err)?.join("qa-references");
    Ok((bytes, reference_path(&root, &project, &page_key, page)))
}

fn data_url(bytes: &[u8]) -> String {
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

fn compare(current: &[u8], reference: Option<&[u8]>) -> CmdResult<Comparison> {
    let percent = reference.map(|r| Ok::<_, String>(difference(&decode(r)?, &decode(current)?))).transpose()?;
    Ok(Comparison { current: data_url(current), reference: reference.map(data_url), percent })
}

#[tauri::command]
pub async fn qa_reference_compare(app: AppHandle, run_id: String, sha256: String, page: String) -> CmdResult<Comparison> {
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, path) = locate(&app, &run_id, &sha256, &page)?;
        let reference = if path.is_file() { Some(read_png(&path)?) } else { None };
        compare(&bytes, reference.as_deref())
    }).await.map_err(err)?
}

/// Guarda esa captura como referencia de la página; sustituye a la anterior.
#[tauri::command]
pub async fn qa_reference_set(app: AppHandle, run_id: String, sha256: String, page: String) -> CmdResult<Comparison> {
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, path) = locate(&app, &run_id, &sha256, &page)?;
        decode(&bytes)?;
        save(&path, &bytes)?;
        compare(&bytes, Some(&bytes))
    }).await.map_err(err)?
}

/// Escribe aparte y renombra: un corte a medias no estropea la referencia anterior.
fn save(path: &Path, bytes: &[u8]) -> CmdResult<()> {
    std::fs::create_dir_all(path.parent().ok_or("ruta no válida")?).map_err(err)?;
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = std::fs::write(&temp, bytes).and_then(|()| std::fs::rename(&temp, path));
    if result.is_err() { let _ = std::fs::remove_file(&temp); }
    result.map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_of(width: u32, height: u32, color: png::ColorType, pixel: impl Fn(u32, u32) -> Vec<u8>) -> Vec<u8> {
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(color);
        enc.set_depth(png::BitDepth::Eight);
        let data: Vec<u8> = (0..height).flat_map(|y| (0..width).map(move |x| (x, y))).flat_map(|(x, y)| pixel(x, y)).collect();
        enc.write_header().unwrap().write_image_data(&data).unwrap();
        out
    }

    fn percent(a: &[u8], b: &[u8]) -> f64 {
        compare(b, Some(a)).unwrap().percent.unwrap()
    }

    #[test]
    fn counts_changed_pixels_and_ignores_noise() {
        let base = png_of(10, 10, png::ColorType::Rgb, |_, _| vec![100, 100, 100]);
        assert_eq!(percent(&base, &base), 0.0);
        let noise = png_of(10, 10, png::ColorType::Rgb, |_, _| vec![104, 98, 100]);
        assert_eq!(percent(&base, &noise), 0.0);
        let three = png_of(10, 10, png::ColorType::Rgb, |x, y| if y == 0 && x < 3 { vec![200, 100, 100] } else { vec![100, 100, 100] });
        assert_eq!(percent(&base, &three), 3.0);
        // Chromium puede guardar con o sin alfa: es la misma imagen.
        let alpha = png_of(10, 10, png::ColorType::Rgba, |_, _| vec![100, 100, 100, 255]);
        assert_eq!(percent(&base, &alpha), 0.0);
        let gray = png_of(10, 10, png::ColorType::Grayscale, |_, _| vec![100]);
        assert_eq!(percent(&base, &gray), 0.0);
    }

    #[test]
    fn a_size_change_counts_as_difference() {
        let base = png_of(10, 10, png::ColorType::Rgb, |_, _| vec![0, 0, 0]);
        let taller = png_of(10, 20, png::ColorType::Rgb, |_, _| vec![0, 0, 0]);
        assert_eq!(percent(&base, &taller), 50.0);
        assert_eq!(percent(&taller, &base), 50.0);
    }

    #[test]
    fn without_reference_there_is_no_percentage() {
        let base = png_of(2, 2, png::ColorType::Rgb, |_, _| vec![0, 0, 0]);
        let out = compare(&base, None).unwrap();
        assert!(out.reference.is_none() && out.percent.is_none());
        assert!(out.current.starts_with("data:image/png;base64,"));
        assert!(compare(&base, Some(b"no es png")).is_err());
    }

    #[test]
    fn references_do_not_mix_projects_or_pages() {
        let root = Path::new("/r");
        let one = reference_path(root, "/a", "web", "/");
        assert_ne!(one, reference_path(root, "/b", "web", "/"));
        assert_ne!(one, reference_path(root, "/a", "web", "/x"));
        assert_ne!(reference_path(root, "/a", "bc", "/"), reference_path(root, "/a", "b", "c/"));
        assert_eq!(reference_path(root, "../../x", "..", "../y").parent(), Some(root));
        assert!(!valid_sha("../../etc/passwd") && !valid_sha(&"A".repeat(64)) && valid_sha(&"a".repeat(64)));
    }

    #[test]
    fn saving_replaces_the_previous_reference() {
        let dir = std::env::temp_dir().join(format!("filigranas-ref-{}", uuid::Uuid::new_v4()));
        let path = dir.join("x.png");
        save(&path, b"uno").unwrap();
        save(&path, b"dos").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"dos");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
