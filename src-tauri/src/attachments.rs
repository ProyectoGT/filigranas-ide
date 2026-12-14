use std::{fs, path::{Path, PathBuf}};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::Url;

use crate::{err, CmdResult};

const MAX_ATTACHMENTS: usize = 8;
const MAX_FILE: usize = 10 * 1024 * 1024;
const MAX_TOTAL: usize = 20 * 1024 * 1024;
const MAX_IMAGE: usize = 5_000_000;
const MAX_BLOCKS: usize = 256;
const MAX_LABEL: usize = 256;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Attachment {
    File { name: String, data: String },
    Link { url: String },
}

/// Bloque ordenado del compositor multimodal (CH-01..03).
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MessageBlock {
    Text { text: String },
    File { name: String, data: String },
    Link { url: String },
    Ref { ref_kind: String, target: String, label: Option<String> },
}

/// Capacidades multimodales y de dirección verificadas por adaptador (CH-02, Q-01).
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdapterCapabilities {
    pub vision: bool,
    pub interleaved_images: bool,
    pub steer: bool,
}

impl AdapterCapabilities {
    pub fn for_engine(engine: &str) -> Self {
        match engine {
            "codex" => Self { vision: true, interleaved_images: true, steer: true },
            "claude" => Self { vision: true, interleaved_images: true, steer: false },
            _ => Self { vision: false, interleaved_images: false, steer: false },
        }
    }
}

#[derive(Debug, Clone)]
pub struct StagedImage {
    pub path: PathBuf,
    pub mime: &'static str,
    pub data: String,
    pub sha256: String,
    pub name: String,
    pub bytes: usize,
}

#[derive(Debug, Clone)]
enum PreparedBlock {
    Text(String),
    Image(StagedImage),
    File { name: String, path: PathBuf, sha256: String, bytes: usize },
    Link(String),
    Ref { ref_kind: String, target: String, label: Option<String> },
}

#[derive(Debug, PartialEq)]
pub enum SerializedMessage {
    Interleaved { claude: Vec<Value>, codex: Vec<Value> },
    Mapped { text: String, images: Vec<Value> },
}

struct Staging {
    path: PathBuf,
    retained: bool,
}

impl Drop for Staging {
    fn drop(&mut self) {
        if !self.retained {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

struct Image {
    path: PathBuf,
    mime: &'static str,
    data: String,
}

pub struct Message {
    pub text: String,
    images: Vec<Image>,
    blocks: Vec<PreparedBlock>,
    ordered: bool,
    staging: Option<Staging>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn image_label(index: usize) -> String {
    let mut n = index;
    let mut chars = Vec::new();
    loop {
        chars.push((b'A' + (n % 26) as u8) as char);
        if n < 26 {
            break;
        }
        n = n / 26 - 1;
    }
    chars.reverse();
    let code: String = chars.into_iter().collect();
    format!("Imagen {code}")
}

impl Message {
    pub fn text(text: String) -> Self {
        let blocks = if text.is_empty() { Vec::new() } else { vec![PreparedBlock::Text(text.clone())] };
        Self { text, images: Vec::new(), blocks, ordered: false, staging: None }
    }

    pub fn is_ordered(&self) -> bool {
        self.ordered
    }

    /// Prepara un documento de bloques ordenados sin perder saltos de línea ni
    /// inyectar texto oculto cuando el usuario envía solo imágenes (CH-01..03).
    pub fn prepare_blocks(root: &Path, blocks: Vec<MessageBlock>) -> CmdResult<Self> {
        if blocks.is_empty() {
            return Err("El mensaje no tiene bloques.".into());
        }
        if blocks.len() > MAX_BLOCKS {
            return Err(format!("El mensaje admite hasta {MAX_BLOCKS} bloques."));
        }
        let mut message = Self { text: String::new(), images: Vec::new(), blocks: Vec::with_capacity(blocks.len()), ordered: true, staging: None };
        let mut blob_count = 0usize;
        let mut total = 0usize;
        let mut text_parts: Vec<String> = Vec::new();

        for block in blocks {
            match block {
                MessageBlock::Text { text } => {
                    if !text.is_empty() {
                        text_parts.push(text.clone());
                        message.blocks.push(PreparedBlock::Text(text));
                    }
                }
                MessageBlock::Link { url } => {
                    let url = link(&url)?.to_string();
                    text_parts.push(format!("[Enlace: {url}]"));
                    message.blocks.push(PreparedBlock::Link(url));
                }
                MessageBlock::Ref { ref_kind, target, label } => {
                    let kind = ref_kind.trim();
                    let target = target.trim();
                    if kind.is_empty() || target.is_empty() || kind.len() > 64 || target.len() > 2048
                        || kind.chars().any(char::is_control) || target.chars().any(char::is_control)
                    {
                        return Err("La referencia adjunta no es válida.".into());
                    }
                    let label = label.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    if label.as_ref().is_some_and(|l| l.chars().count() > MAX_LABEL || l.chars().any(char::is_control)) {
                        return Err("La referencia adjunta no es válida.".into());
                    }
                    let display = match &label {
                        Some(l) => format!("[Ref {kind}: {l} ({target})]"),
                        None => format!("[Ref {kind}: {target}]"),
                    };
                    text_parts.push(display);
                    message.blocks.push(PreparedBlock::Ref { ref_kind: kind.into(), target: target.into(), label });
                }
                MessageBlock::File { name, data } => {
                    blob_count += 1;
                    if blob_count > MAX_ATTACHMENTS {
                        return Err("Puedes enviar hasta 8 adjuntos por mensaje.".into());
                    }
                    let name = name.trim();
                    if name.is_empty() || name.len() > 1024 || name.chars().any(char::is_control) {
                        return Err("El nombre de un adjunto no es válido.".into());
                    }
                    if data.len() > MAX_FILE.div_ceil(3) * 4 {
                        return Err(format!("«{name}» supera los 10 MiB."));
                    }
                    let bytes = STANDARD.decode(&data).map_err(|_| format!("No se pudo leer «{name}»."))?;
                    total += bytes.len();
                    if bytes.len() > MAX_FILE || total > MAX_TOTAL {
                        return Err("Los archivos admiten 10 MiB cada uno y 20 MiB en total.".into());
                    }
                    let image = image_format(&bytes);
                    if image.is_some() && bytes.len() > MAX_IMAGE {
                        return Err(format!("La imagen «{name}» supera los 5 MB."));
                    }
                    let sha256 = sha256_hex(&bytes);
                    let byte_len = bytes.len();
                    if message.staging.is_none() {
                        message.staging = Some(staging(root)?);
                    }
                    let dir = &message.staging.as_ref().expect("directorio creado para el mensaje").path;
                    let extension = image.map(|(_, extension)| extension).or_else(|| {
                        Path::new(name).extension().and_then(|ext| ext.to_str())
                            .filter(|ext| ext.len() <= 16 && ext.bytes().all(|c| c.is_ascii_alphanumeric()))
                    });
                    let filename = match extension {
                        Some(ext) => format!("blob-{blob_count}-{}.{ext}", &sha256[..12]),
                        None => format!("blob-{blob_count}-{}", &sha256[..12]),
                    };
                    let path = dir.join(filename);
                    fs::write(&path, bytes).map_err(err)?;
                    if let Some((mime, _)) = image {
                        message.images.push(Image { path: path.clone(), mime, data: data.clone() });
                        message.blocks.push(PreparedBlock::Image(StagedImage {
                            path,
                            mime,
                            data,
                            sha256,
                            name: name.into(),
                            bytes: byte_len,
                        }));
                    } else {
                        let rendered = format!("[Archivo {} · ruta local: {} · sha256: {}]",
                            json!(name), json!(crate::paths::to_string(&path)), &sha256[..12]);
                        text_parts.push(rendered);
                        message.blocks.push(PreparedBlock::File { name: name.into(), path, sha256, bytes: byte_len });
                    }
                }
            }
        }
        if message.blocks.is_empty() {
            return Err("El mensaje no tiene contenido.".into());
        }
        message.text = text_parts.join("\n");
        Ok(message)
    }

    pub fn serialize_for(&self, caps: AdapterCapabilities) -> CmdResult<SerializedMessage> {
        if self.has_images() && !caps.vision {
            return Err("adapter_no_vision: el adaptador actual no admite imágenes; elige un modelo compatible o retira la imagen sin perder tu borrador".into());
        }
        if caps.interleaved_images {
            let mut claude = Vec::with_capacity(self.blocks.len());
            let mut codex = Vec::with_capacity(self.blocks.len());
            for block in &self.blocks {
                match block {
                    PreparedBlock::Text(text) => {
                        claude.push(json!({ "type": "text", "text": text }));
                        codex.push(json!({ "type": "text", "text": text, "text_elements": [] }));
                    }
                    PreparedBlock::Image(img) => {
                        claude.push(json!({
                            "type": "image",
                            "source": { "type": "base64", "media_type": img.mime, "data": img.data }
                        }));
                        codex.push(json!({
                            "type": "localImage",
                            "path": crate::paths::to_string(&img.path)
                        }));
                    }
                    PreparedBlock::File { name, path, sha256, bytes } => {
                        let note = format!("[Archivo {} · {} bytes · sha256:{} · ruta local: {}]",
                            json!(name), bytes, &sha256[..12], json!(crate::paths::to_string(path)));
                        claude.push(json!({ "type": "text", "text": note }));
                        codex.push(json!({ "type": "text", "text": note, "text_elements": [] }));
                    }
                    PreparedBlock::Link(url) => {
                        let note = format!("[Enlace: {url}]");
                        claude.push(json!({ "type": "text", "text": note }));
                        codex.push(json!({ "type": "text", "text": note, "text_elements": [] }));
                    }
                    PreparedBlock::Ref { ref_kind, target, label } => {
                        let note = match label {
                            Some(l) => format!("[Ref {ref_kind}: {l} ({target})]"),
                            None => format!("[Ref {ref_kind}: {target}]"),
                        };
                        claude.push(json!({ "type": "text", "text": note }));
                        codex.push(json!({ "type": "text", "text": note, "text_elements": [] }));
                    }
                }
            }
            return Ok(SerializedMessage::Interleaved { claude, codex });
        }

        // Adaptador con visión pero lista separada de imágenes: mapeo determinista Imagen A/B.
        let mut parts = Vec::with_capacity(self.blocks.len());
        let mut images = Vec::new();
        for block in &self.blocks {
            match block {
                PreparedBlock::Text(text) => parts.push(text.clone()),
                PreparedBlock::Image(img) => {
                    let label = image_label(images.len());
                    parts.push(format!("[{label} · {} · sha256:{}]", json!(img.name), &img.sha256[..12]));
                    images.push(json!({
                        "label": label,
                        "name": img.name,
                        "mime": img.mime,
                        "sha256": img.sha256,
                        "bytes": img.bytes,
                        "path": crate::paths::to_string(&img.path),
                    }));
                }
                PreparedBlock::File { name, path, sha256, bytes } => {
                    parts.push(format!("[Archivo {} · {} bytes · sha256:{} · ruta local: {}]",
                        json!(name), bytes, &sha256[..12], json!(crate::paths::to_string(path))));
                }
                PreparedBlock::Link(url) => parts.push(format!("[Enlace: {url}]")),
                PreparedBlock::Ref { ref_kind, target, label } => {
                    parts.push(match label {
                        Some(l) => format!("[Ref {ref_kind}: {l} ({target})]"),
                        None => format!("[Ref {ref_kind}: {target}]"),
                    });
                }
            }
        }
        Ok(SerializedMessage::Mapped { text: parts.join("\n"), images })
    }

    /// Construye el payload ordenado de Claude preservando tanto el prefijo como el sufijo de contexto
    /// añadidos por el backend (task/PM/work/handoff) sin reordenar los bloques del usuario.
    pub fn claude_ordered_payload(
        &self,
        context_prefix: Option<&str>,
        context_suffix: Option<&str>,
        extra_images: Vec<Value>,
    ) -> CmdResult<Value> {
        let SerializedMessage::Interleaved { mut claude, .. } =
            self.serialize_for(AdapterCapabilities::for_engine("claude"))?
        else {
            return Err("claude debe serializar bloques intercalados".into());
        };
        if let Some(prefix) = context_prefix.map(str::trim).filter(|s| !s.is_empty()) {
            claude.insert(0, json!({ "type": "text", "text": prefix }));
        }
        claude.extend(extra_images);
        if let Some(suffix) = context_suffix.map(str::trim).filter(|s| !s.is_empty()) {
            claude.push(json!({ "type": "text", "text": suffix }));
        }
        Ok(json!(claude))
    }

    /// Construye el payload ordenado de Codex preservando prefijo y sufijo de contexto.
    pub fn codex_ordered_payload(
        &self,
        context_prefix: Option<&str>,
        context_suffix: Option<&str>,
    ) -> CmdResult<Vec<Value>> {
        let SerializedMessage::Interleaved { mut codex, .. } =
            self.serialize_for(AdapterCapabilities::for_engine("codex"))?
        else {
            return Err("codex debe serializar bloques intercalados".into());
        };
        if let Some(prefix) = context_prefix.map(str::trim).filter(|s| !s.is_empty()) {
            codex.insert(0, json!({ "type": "text", "text": prefix, "text_elements": [] }));
        }
        if let Some(suffix) = context_suffix.map(str::trim).filter(|s| !s.is_empty()) {
            codex.push(json!({ "type": "text", "text": suffix, "text_elements": [] }));
        }
        Ok(codex)
    }

    /// Extrae tanto el prefijo como el sufijo añadidos por `task_input`/`with_context`/`work::context`
    /// alrededor del texto plano original del mensaje, evitando perder contexto añadido al final.
    pub fn context_envelope<'a>(&self, decorated_input: &'a str) -> (Option<&'a str>, Option<&'a str>) {
        if self.text.is_empty() {
            let trimmed = decorated_input.trim();
            return ((!trimmed.is_empty()).then_some(trimmed), None);
        }
        if let Some(idx) = decorated_input.find(&self.text) {
            let prefix = decorated_input[..idx].trim();
            let suffix = decorated_input[idx + self.text.len()..].trim();
            return (
                (!prefix.is_empty()).then_some(prefix),
                (!suffix.is_empty()).then_some(suffix),
            );
        }
        (None, None)
    }

    pub fn prepare(root: &Path, text: String, attachments: Vec<Attachment>) -> CmdResult<Self> {
        if attachments.is_empty() {
            return Ok(Self::text(text));
        }
        if attachments.len() > MAX_ATTACHMENTS {
            return Err("Puedes enviar hasta 8 adjuntos por mensaje.".into());
        }
        let mut message = Self::text(if text.trim().is_empty() { "Revisa los adjuntos.".into() } else { text });
        let mut total = 0;
        let mut entries = Vec::with_capacity(attachments.len());
        for (index, attachment) in attachments.into_iter().enumerate() {
            match attachment {
                Attachment::Link { url } => {
                    let url = link(&url)?;
                    entries.push(format!("- Enlace: {url}"));
                }
                Attachment::File { name, data } => {
                    let name = name.trim();
                    if name.is_empty() || name.len() > 1024 || name.chars().any(char::is_control) {
                        return Err("El nombre de un adjunto no es válido.".into());
                    }
                    if data.len() > MAX_FILE.div_ceil(3) * 4 {
                        return Err(format!("«{name}» supera los 10 MiB."));
                    }
                    let bytes = STANDARD.decode(&data).map_err(|_| format!("No se pudo leer «{name}»."))?;
                    total += bytes.len();
                    if bytes.len() > MAX_FILE || total > MAX_TOTAL {
                        return Err("Los archivos admiten 10 MiB cada uno y 20 MiB en total.".into());
                    }
                    let image = image_format(&bytes);
                    if image.is_some() && bytes.len() > MAX_IMAGE {
                        return Err(format!("La imagen «{name}» supera los 5 MB."));
                    }
                    if message.staging.is_none() {
                        message.staging = Some(staging(root)?);
                    }
                    let dir = &message.staging.as_ref().expect("directorio creado para el mensaje").path;
                    let extension = image.map(|(_, extension)| extension).or_else(|| {
                        Path::new(name).extension().and_then(|ext| ext.to_str())
                            .filter(|ext| ext.len() <= 16 && ext.bytes().all(|c| c.is_ascii_alphanumeric()))
                    });
                    let filename = match extension {
                        Some(ext) => format!("adjunto-{}.{ext}", index + 1),
                        None => format!("adjunto-{}", index + 1),
                    };
                    let path = dir.join(filename);
                    fs::write(&path, bytes).map_err(err)?;
                    entries.push(format!("- {} {} · ruta local: {}", if image.is_some() { "Imagen" } else { "Archivo" },
                        json!(name), json!(crate::paths::to_string(&path))));
                    if let Some((mime, _)) = image {
                        message.images.push(Image { path, mime, data });
                    }
                }
            }
        }
        message.text.push_str("\n\nAdjuntos del mensaje:\n");
        message.text.push_str(&entries.join("\n"));
        Ok(message)
    }

    pub fn has_images(&self) -> bool {
        !self.images.is_empty()
    }

    pub fn codex_images(&self) -> impl Iterator<Item = Value> + '_ {
        self.images.iter().map(|image| json!({
            "type": "localImage", "path": crate::paths::to_string(&image.path)
        }))
    }

    pub fn take_claude_images(&mut self) -> impl Iterator<Item = Value> {
        std::mem::take(&mut self.images).into_iter().map(|image| json!({
            "type": "image", "source": { "type": "base64", "media_type": image.mime, "data": image.data }
        }))
    }

    pub fn retain_files(&mut self) {
        if let Some(staging) = &mut self.staging {
            staging.retained = true;
        }
    }
}

/// Devuelve las capacidades multimodales verificadas del adaptador.
#[tauri::command]
pub fn adapter_capabilities(engine: String) -> AdapterCapabilities {
    AdapterCapabilities::for_engine(&engine)
}

fn staging(root: &Path) -> CmdResult<Staging> {
    let dir = root.join("chat-attachments");
    fs::create_dir_all(&dir).map_err(err)?;
    // La carpeta de staging debe ser un directorio real dentro de la raíz: ni un enlace
    // simbólico ni una junction que desvíe los adjuntos fuera de los datos de la app.
    let meta = fs::symlink_metadata(&dir).map_err(err)?;
    let root_c = crate::paths::canonical(root).map_err(err)?;
    if meta.file_type().is_symlink() || !meta.is_dir()
        || crate::paths::canonical(&dir).map_err(err)? != root_c.join("chat-attachments")
    {
        return Err("La carpeta de adjuntos no es segura.".into());
    }
    let path = dir.join(uuid::Uuid::new_v4().to_string());
    #[cfg(unix)]
    let result = {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(&path)
    };
    #[cfg(not(unix))]
    let result = fs::create_dir(&path);
    result.map_err(err)?;
    Ok(Staging { path, retained: false })
}

fn link(value: &str) -> CmdResult<Url> {
    if value.len() <= 4096 {
        if let Ok(url) = Url::parse(value.trim()) {
            if matches!(url.scheme(), "http" | "https") && url.host().is_some() && url.username().is_empty() && url.password().is_none() {
                return Ok(url);
            }
        }
    }
    Err("Introduce un enlace HTTP o HTTPS válido.".into())
}

pub(crate) fn image_format(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", "png"))
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some(("image/jpeg", "jpg"))
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some(("image/webp", "webp"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image/gif", "gif"))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);

    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("filigranas-attachments-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn stages_real_bytes_and_builds_the_two_image_protocols() {
        let root = Temp::new();
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVE0AAAAASUVORK5CYII=";
        let mut message = Message::prepare(&root.0, String::new(), vec![
            Attachment::File { name: "Captura.png".into(), data: png.into() },
            Attachment::File { name: "informe.bin".into(), data: STANDARD.encode([0, 1, 255]) },
            Attachment::Link { url: "https://example.com/docs#guia".into() },
        ]).unwrap();

        assert!(message.text.starts_with("Revisa los adjuntos."));
        assert!(message.text.contains("informe.bin") && message.text.contains("https://example.com/docs#guia"));
        let image = message.codex_images().next().unwrap();
        assert_eq!(image["type"], "localImage");
        let path = PathBuf::from(image["path"].as_str().unwrap());
        assert_eq!(fs::read(&path).unwrap(), STANDARD.decode(png).unwrap());
        assert_eq!(fs::read(path.with_file_name("adjunto-2.bin")).unwrap(), [0, 1, 255]);
        let image = message.take_claude_images().next().unwrap();
        assert_eq!(image["source"], json!({"type":"base64","media_type":"image/png","data":png}));

        message.retain_files();
        drop(message);
        assert!(path.is_file());
    }

    #[test]
    fn rejects_unsafe_links_and_cleans_a_partially_staged_message() {
        let root = Temp::new();
        let result = Message::prepare(&root.0, "prueba".into(), vec![
            Attachment::File { name: "nota.txt".into(), data: STANDARD.encode("una nota") },
            Attachment::Link { url: "file:///etc/hosts".into() },
        ]);
        assert!(result.is_err());
        assert_eq!(fs::read_dir(root.0.join("chat-attachments")).unwrap().count(), 0);
    }

    #[test]
    fn ordered_blocks_preserve_exact_interleaving_for_claude_and_codex() {
        let root = Temp::new();
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVE0AAAAASUVORK5CYII=";
        let message = Message::prepare_blocks(&root.0, vec![
            MessageBlock::Text { text: "Primera línea\n\nSegunda línea".into() },
            MessageBlock::File { name: "foto-1.png".into(), data: png.into() },
            MessageBlock::Text { text: "Instrucción entre fotos".into() },
            MessageBlock::File { name: "foto-2.png".into(), data: png.into() },
            MessageBlock::Text { text: "Cierre".into() },
        ]).unwrap();

        let SerializedMessage::Interleaved { claude, codex } =
            message.serialize_for(AdapterCapabilities::for_engine("claude")).unwrap()
        else {
            panic!("esperaba bloques intercalados");
        };
        assert_eq!(claude.len(), 5);
        assert_eq!(claude[0], json!({ "type": "text", "text": "Primera línea\n\nSegunda línea" }));
        assert_eq!(claude[1]["type"], "image");
        assert_eq!(claude[2], json!({ "type": "text", "text": "Instrucción entre fotos" }));
        assert_eq!(claude[3]["type"], "image");
        assert_eq!(claude[4], json!({ "type": "text", "text": "Cierre" }));

        assert_eq!(codex.len(), 5);
        assert_eq!(codex[0]["type"], "text");
        assert_eq!(codex[1]["type"], "localImage");
        assert_eq!(codex[2]["text"], "Instrucción entre fotos");
        assert_eq!(codex[3]["type"], "localImage");
        assert_eq!(codex[4]["text"], "Cierre");

        // Verificar que context_envelope preserva tanto prefijo como sufijo añadidos por task/work/handoff.
        let decorated = format!("[PREFIJO TAREA]\n\n{}\n\n[SUFIJO WORKSPACE]", message.text);
        let (pref, suff) = message.context_envelope(&decorated);
        assert_eq!(pref, Some("[PREFIJO TAREA]"));
        assert_eq!(suff, Some("[SUFIJO WORKSPACE]"));
        let codex_with_ctx = message.codex_ordered_payload(pref, suff).unwrap();
        assert_eq!(codex_with_ctx.first().unwrap()["text"], "[PREFIJO TAREA]");
        assert_eq!(codex_with_ctx.last().unwrap()["text"], "[SUFIJO WORKSPACE]");
    }

    #[test]
    fn image_only_blocks_do_not_inject_hidden_prompt_and_block_non_vision_adapters() {
        let root = Temp::new();
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVE0AAAAASUVORK5CYII=";
        let message = Message::prepare_blocks(&root.0, vec![
            MessageBlock::File { name: "solo.png".into(), data: png.into() },
        ]).unwrap();

        assert!(message.text.is_empty(), "no debe inyectar texto oculto: {:?}", message.text);
        let err = message.serialize_for(AdapterCapabilities::for_engine("opencode")).unwrap_err();
        assert!(err.starts_with("adapter_no_vision:"), "error inesperado: {err}");
    }

    #[test]
    fn mapped_vision_adapter_assigns_deterministic_labels_in_order() {
        let root = Temp::new();
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVE0AAAAASUVORK5CYII=";
        let message = Message::prepare_blocks(&root.0, vec![
            MessageBlock::Text { text: "Compara:".into() },
            MessageBlock::File { name: "antes.png".into(), data: png.into() },
            MessageBlock::Text { text: "con:".into() },
            MessageBlock::File { name: "despues.png".into(), data: png.into() },
        ]).unwrap();

        let SerializedMessage::Mapped { text, images } = message
            .serialize_for(AdapterCapabilities { vision: true, interleaved_images: false, steer: false })
            .unwrap()
        else {
            panic!("esperaba mapeo determinista");
        };
        assert_eq!(images.len(), 2);
        assert_eq!(images[0]["label"], "Imagen A");
        assert_eq!(images[1]["label"], "Imagen B");
        let pos_a = text.find("[Imagen A").unwrap();
        let pos_mid = text.find("con:").unwrap();
        let pos_b = text.find("[Imagen B").unwrap();
        assert!(pos_a < pos_mid && pos_mid < pos_b, "orden perdido: {text}");
    }

    #[test]
    fn fake_png_extension_is_not_classified_as_image_by_content() {
        let root = Temp::new();
        let message = Message::prepare_blocks(&root.0, vec![
            MessageBlock::File { name: "falsa.png".into(), data: STANDARD.encode("no soy png") },
        ]).unwrap();
        assert!(!message.has_images());
        assert!(message.serialize_for(AdapterCapabilities::for_engine("opencode")).is_ok());
    }
}

#[cfg(test)]
#[path = "../tests/seguridad_adjuntos_auto/attachments.rs"]
mod seguridad_adjuntos_auto;
