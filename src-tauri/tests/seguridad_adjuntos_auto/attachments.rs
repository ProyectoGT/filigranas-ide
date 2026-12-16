//! CA-04 / CA-08 / H1: blindaje de adjuntos del compositor (`attachments.rs`).
//! Enlazado con `#[cfg(test)] #[path]` desde el módulo auditado.
use super::*;

const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVE0AAAAASUVORK5CYII=";

fn rejected(result: CmdResult<Message>) -> String {
    match result {
        Ok(_) => panic!("se esperaba un rechazo"),
        Err(e) => e,
    }
}

struct Temp(PathBuf);

impl Temp {
    fn new(tag: &str) -> Self {
        let path = std::env::temp_dir().join(format!("filigranas-seg-adj-{tag}-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn reference(label: String) -> MessageBlock {
    MessageBlock::Ref { ref_kind: "issue".into(), target: "#172".into(), label: Some(label) }
}

#[test]
fn ref_label_rejects_control_characters_and_oversize() {
    let root = Temp::new("ref");
    for label in ["título\0oculto".to_string(), "línea\u{1b}[31m".to_string(), "x".repeat(4096)] {
        let result = Message::prepare_blocks(&root.0, vec![reference(label.clone())]);
        assert!(result.is_err(), "etiqueta de referencia insegura aceptada: {:?}", &label[..label.len().min(24)]);
    }
    let ok = Message::prepare_blocks(&root.0, vec![reference("Issue CA-08".into())]).unwrap();
    assert!(ok.text.contains("Issue CA-08"));
}

#[test]
fn ordered_document_bounds_the_number_of_blocks() {
    let root = Temp::new("blocks");
    let blocks: Vec<_> = (0..MAX_BLOCKS + 1)
        .map(|i| MessageBlock::Link { url: format!("https://example.com/{i}") })
        .collect();
    let err = rejected(Message::prepare_blocks(&root.0, blocks));
    assert!(err.contains("bloques"), "{err}");
    let blocks: Vec<_> = (0..MAX_BLOCKS)
        .map(|i| MessageBlock::Text { text: format!("t{i}") })
        .collect();
    assert!(Message::prepare_blocks(&root.0, blocks).is_ok());
}

#[cfg(unix)]
#[test]
fn staging_refuses_a_symlinked_attachments_folder_that_escapes_the_root() {
    let root = Temp::new("root");
    let outside = Temp::new("outside");
    std::os::unix::fs::symlink(&outside.0, root.0.join("chat-attachments")).unwrap();
    let result = Message::prepare_blocks(&root.0, vec![
        MessageBlock::File { name: "nota.txt".into(), data: STANDARD.encode("secreto") },
    ]);
    assert!(result.is_err(), "escribió adjuntos fuera de la raíz a través de un enlace simbólico");
    assert_eq!(fs::read_dir(&outside.0).unwrap().count(), 0, "no debe dejar nada fuera de la raíz");
}

#[test]
fn file_names_with_nul_or_traversal_never_shape_the_staged_path() {
    let root = Temp::new("names");
    for bad in ["nota\0.txt", "  ", "a\nb.txt"] {
        assert!(Message::prepare_blocks(&root.0, vec![
            MessageBlock::File { name: bad.into(), data: STANDARD.encode("x") },
        ]).is_err(), "nombre aceptado: {bad:?}");
    }
    let message = Message::prepare_blocks(&root.0, vec![
        MessageBlock::File { name: "../../../etc/cron.d/evil.sh".into(), data: STANDARD.encode("x") },
        MessageBlock::File { name: "informe.p../../x".into(), data: STANDARD.encode("y") },
    ]).unwrap();
    let staging = message.staging.as_ref().unwrap().path.clone();
    for block in &message.blocks {
        let PreparedBlock::File { path, .. } = block else { panic!("esperaba archivo") };
        assert_eq!(path.parent().unwrap(), staging, "ruta escapó del staging: {path:?}");
        assert!(path.file_name().unwrap().to_string_lossy().starts_with("blob-"));
    }
}

#[test]
fn size_count_and_image_limits_fail_closed_without_leaving_files() {
    let root = Temp::new("limits");
    let big = STANDARD.encode(vec![0u8; MAX_FILE + 1]);
    assert!(Message::prepare_blocks(&root.0, vec![MessageBlock::File { name: "big.bin".into(), data: big }]).is_err());
    let mut image = STANDARD.decode(PNG).unwrap();
    image.resize(MAX_IMAGE + 1, 0);
    assert!(rejected(Message::prepare_blocks(&root.0, vec![
        MessageBlock::File { name: "grande.png".into(), data: STANDARD.encode(&image) },
    ])).contains("5 MB"));
    let nine: Vec<_> = (0..MAX_ATTACHMENTS + 1)
        .map(|i| MessageBlock::File { name: format!("f{i}.txt"), data: STANDARD.encode("z") })
        .collect();
    assert!(rejected(Message::prepare_blocks(&root.0, nine)).contains("8 adjuntos"));
    let staged = root.0.join("chat-attachments");
    let left = fs::read_dir(&staged).map(|d| d.count()).unwrap_or(0);
    assert_eq!(left, 0, "un rechazo no debe dejar adjuntos preparados");
}

#[test]
fn messages_a_and_b_use_isolated_staging_folders() {
    let root = Temp::new("ab");
    let a = Message::prepare_blocks(&root.0, vec![MessageBlock::File { name: "a.png".into(), data: PNG.into() }]).unwrap();
    let mut b = Message::prepare_blocks(&root.0, vec![MessageBlock::File { name: "b.png".into(), data: PNG.into() }]).unwrap();
    let dir_a = a.staging.as_ref().unwrap().path.clone();
    let dir_b = b.staging.as_ref().unwrap().path.clone();
    assert_ne!(dir_a, dir_b);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(&dir_b).unwrap().permissions().mode() & 0o777, 0o700);
    }
    b.retain_files();
    drop(a);
    assert!(!dir_a.exists(), "A no retenido debe limpiarse");
    assert!(dir_b.exists(), "limpiar A no puede borrar B");
}
