//! Política de preview aislada para artefactos de Studio (ST-02 / T26).
//!
//! Garantiza que ninguna preview (HTML estático/interactivo, SVG, imagen, Markdown, PDF o texto)
//! tenga acceso a red, sistema de archivos (`file://`), puente IPC de Tauri (`__TAURI__`, `tauri://`,
//! `ipc://`), DOM del IDE ni ejecución implícita de instalaciones o servidores.
//! Permite contenido HTML interactivo legítimo dentro de un iframe con origen opaco (`sandbox="allow-scripts"`,
//! nunca `allow-same-origin`) y CSP estricta (`default-src 'none'; connect-src 'none'`).

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;

use crate::CmdResult;

/// CSP estricta para previews estáticas (SVG, Markdown, imágenes, HTML estático).
pub const STATIC_PREVIEW_CSP: &str =
    "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none';";

/// CSP estricta para HTML interactivo legítimo: permite solo scripts/estilos inline en origen opaco,
/// bloqueando red (`connect-src 'none'`), recursos externos, frames, objetos, formularios y base-uri.
pub const INTERACTIVE_HTML_CSP: &str =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none';";

/// Atributo `sandbox` para previews sin ejecución de script.
pub const STATIC_IFRAME_SANDBOX: &str = "";

/// Atributo `sandbox` para HTML interactivo: origen opaco (`allow-same-origin` PROHIBIDO).
pub const INTERACTIVE_IFRAME_SANDBOX: &str = "allow-scripts";

/// Guardia en tiempo de ejecución inyectado antes del contenido del artefacto en HTML interactivo
/// como defensa en profundidad adicional a la CSP y al origen opaco del iframe.
const RUNTIME_ISOLATION_GUARD: &str = r#"<script>(function(){var b=function(n){return function(){throw new DOMException('Bloqueado por preview aislada de Studio: '+n,'SecurityError');};};var k=['__TAURI__','__TAURI_INTERNALS__','__TAURI_IPC__','__TAURI_METADATA__','__TAURI_PLUGIN_INTERNALS__'];for(var i=0;i<k.length;i++){try{Object.defineProperty(window,k[i],{value:undefined,writable:false,configurable:false});}catch(_){}}var f=['fetch','EventSource'];for(var j=0;j<f.length;j++){try{Object.defineProperty(window,f[j],{value:b(f[j]),writable:false,configurable:false});}catch(_){}}try{Object.defineProperty(window,'XMLHttpRequest',{value:function(){b('XMLHttpRequest')();},writable:false,configurable:false});}catch(_){}try{Object.defineProperty(window,'WebSocket',{value:function(){b('WebSocket')();},writable:false,configurable:false});}catch(_){}try{if(navigator&&'sendBeacon'in navigator){Object.defineProperty(navigator,'sendBeacon',{value:b('sendBeacon'),writable:false,configurable:false});}}catch(_){}try{Object.defineProperty(window,'open',{value:b('window.open'),writable:false,configurable:false});}catch(_){}})();</script>"#;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreparedPreview {
    pub render_mode: String,
    pub csp: &'static str,
    pub iframe_sandbox: &'static str,
    pub html_document: Option<String>,
    pub content_utf8: Option<String>,
    pub content_base64: Option<String>,
    pub blocked_threats: Vec<String>,
    pub implicit_execution_blocked: bool,
}

fn push_unique(list: &mut Vec<String>, item: &str) {
    if !list.iter().any(|existing| existing == item) {
        list.push(item.to_string());
    }
}

/// Elimina bloques `<tag ...>...</tag>` o `<tag .../>` sin distinguir mayúsculas/minúsculas.
fn strip_tag_blocks(input: &str, tag: &str) -> (String, bool) {
    let lower_tag = tag.to_ascii_lowercase();
    let open_pat = format!("<{lower_tag}");
    let close_pat = format!("</{lower_tag}>");
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    let mut stripped = false;

    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(start) = lower.find(&open_pat) else {
            out.push_str(rest);
            break;
        };
        // Verificar frontera tras el nombre de etiqueta (espacio, '>', '/', '\t', '\n', '\r')
        let after_name = start + open_pat.len();
        let next_byte = lower.as_bytes().get(after_name).copied();
        if !matches!(next_byte, Some(b' ' | b'>' | b'/' | b'\t' | b'\n' | b'\r')) {
            out.push_str(&rest[..after_name]);
            rest = &rest[after_name..];
            continue;
        }
        out.push_str(&rest[..start]);
        stripped = true;
        let from_open = &rest[start..];
        let lower_from_open = &lower[start..];
        let Some(open_end) = lower_from_open.find('>') else {
            break;
        };
        let self_closing = from_open[..open_end].trim_end().ends_with('/');
        if self_closing {
            rest = &from_open[open_end + 1..];
            continue;
        }
        if let Some(close_pos) = lower_from_open[open_end + 1..].find(&close_pat) {
            rest = &from_open[open_end + 1 + close_pos + close_pat.len()..];
        } else {
            // Etiqueta sin cierre: descartar hasta el final para evitar inyección.
            break;
        }
    }
    (out, stripped)
}

/// Elimina etiquetas sueltas `<tag ...>` (como `<base ...>` o `<meta http-equiv="Content-Security-Policy" ...>`).
fn strip_void_tags(input: &str, tag: &str, must_contain: Option<&str>) -> (String, bool) {
    let lower_tag = tag.to_ascii_lowercase();
    let open_pat = format!("<{lower_tag}");
    let filter_lower = must_contain.map(|s| s.to_ascii_lowercase());
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    let mut stripped = false;

    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(start) = lower.find(&open_pat) else {
            out.push_str(rest);
            break;
        };
        let after_name = start + open_pat.len();
        let next_byte = lower.as_bytes().get(after_name).copied();
        if !matches!(next_byte, Some(b' ' | b'>' | b'/' | b'\t' | b'\n' | b'\r')) {
            out.push_str(&rest[..after_name]);
            rest = &rest[after_name..];
            continue;
        }
        let Some(rel_end) = lower[start..].find('>') else {
            out.push_str(&rest[..start]);
            stripped = true;
            break;
        };
        let end = start + rel_end + 1;
        let tag_lower = &lower[start..end];
        let matches_filter = filter_lower
            .as_deref()
            .is_none_or(|needle| tag_lower.contains(needle));
        if matches_filter {
            out.push_str(&rest[..start]);
            stripped = true;
        } else {
            out.push_str(&rest[..end]);
        }
        rest = &rest[end..];
    }
    (out, stripped)
}

/// Elimina atributos de evento inline `on*="..."` / `on*='...'` en SVG.
fn strip_inline_event_handlers(input: &str) -> (String, bool) {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut stripped = false;

    while i < bytes.len() {
        if bytes[i].is_ascii_whitespace()
            && i + 3 < bytes.len()
            && bytes[i + 1].eq_ignore_ascii_case(&b'o')
            && bytes[i + 2].eq_ignore_ascii_case(&b'n')
            && bytes[i + 3].is_ascii_alphabetic()
        {
            let mut j = i + 3;
            while j < bytes.len() && bytes[j].is_ascii_alphabetic() {
                j += 1;
            }
            let mut k = j;
            while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                k += 1;
            }
            if k < bytes.len() && bytes[k] == b'=' {
                k += 1;
                while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < bytes.len() && (bytes[k] == b'"' || bytes[k] == b'\'') {
                    let quote = bytes[k];
                    k += 1;
                    while k < bytes.len() && bytes[k] != quote {
                        k += 1;
                    }
                    if k < bytes.len() {
                        k += 1;
                    }
                } else {
                    while k < bytes.len() && !bytes[k].is_ascii_whitespace() && bytes[k] != b'>' {
                        k += 1;
                    }
                }
                stripped = true;
                i = k;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    (out, stripped)
}

/// Neutraliza esquemas prohibidos (`javascript:`, `vbscript:`, `file://`, `tauri://`, `ipc://`, `http://`, `https://`)
/// en atributos de recursos (`href`, `xlink:href`, `src`).
fn neutralize_forbidden_urls(input: &str, threats: &mut Vec<String>) -> String {
    let mut out = input.to_string();
    let replacements: &[(&str, &str, &str)] = &[
        ("javascript:", "blocked-js-scheme:", "javascript_scheme"),
        ("vbscript:", "blocked-vbs-scheme:", "vbscript_scheme"),
        ("file://", "blocked-file-scheme:", "file_scheme"),
        ("tauri://", "blocked-tauri-scheme:", "tauri_ipc_bridge"),
        ("ipc://", "blocked-ipc-scheme:", "tauri_ipc_bridge"),
    ];
    for (needle, replacement, threat) in replacements {
        let lower = out.to_ascii_lowercase();
        if lower.contains(needle) {
            push_unique(threats, threat);
            out = replace_ascii_case_insensitive(&out, needle, replacement);
        }
    }
    out
}

fn replace_ascii_case_insensitive(input: &str, needle: &str, replacement: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle_lower = needle.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut last = 0;
    for (idx, _) in lower.match_indices(&needle_lower) {
        out.push_str(&input[last..idx]);
        out.push_str(replacement);
        last = idx + needle_lower.len();
    }
    out.push_str(&input[last..]);
    out
}

fn scan_forbidden_patterns(text: &str, threats: &mut Vec<String>) {
    let lower = text.to_ascii_lowercase();
    if lower.contains("__tauri__")
        || lower.contains("__tauri_internals__")
        || lower.contains("__tauri_ipc__")
        || lower.contains("tauri://")
        || lower.contains("ipc://")
    {
        push_unique(threats, "tauri_ipc_bridge");
    }
    if lower.contains("file://") {
        push_unique(threats, "file_scheme");
    }
    if lower.contains("fetch(")
        || lower.contains("xmlhttprequest")
        || lower.contains("new websocket")
        || lower.contains("new eventsource")
        || lower.contains("sendbeacon(")
        || lower.contains("http://")
        || lower.contains("https://")
    {
        push_unique(threats, "network_request_or_external_url");
    }
    if lower.contains("npm install")
        || lower.contains("pnpm install")
        || lower.contains("yarn add")
        || lower.contains("child_process")
    {
        push_unique(threats, "implicit_install_or_exec");
    }
}

/// Sanitiza un SVG para render aislado sin scripts ni URLs externas/prohibidas (T26).
pub fn sanitize_svg(raw_svg: &str) -> CmdResult<(String, Vec<String>)> {
    if !raw_svg.to_ascii_lowercase().contains("<svg") {
        return Err("artefacto SVG inválido: falta el elemento raíz <svg>".into());
    }
    let mut threats = Vec::new();
    let (s, had_script) = strip_tag_blocks(raw_svg, "script");
    if had_script {
        push_unique(&mut threats, "script_in_svg");
    }
    let (s, had_foreign) = strip_tag_blocks(&s, "foreignobject");
    if had_foreign {
        push_unique(&mut threats, "foreign_object_in_svg");
    }
    let (s, had_iframe) = strip_tag_blocks(&s, "iframe");
    if had_iframe {
        push_unique(&mut threats, "embedded_frame_or_object");
    }
    let (s, had_events) = strip_inline_event_handlers(&s);
    if had_events {
        push_unique(&mut threats, "event_handler_in_svg");
    }
    scan_forbidden_patterns(&s, &mut threats);
    let mut s = neutralize_forbidden_urls(&s, &mut threats);
    for scheme in ["http://", "https://"] {
        if s.to_ascii_lowercase().contains(scheme) {
            push_unique(&mut threats, "network_request_or_external_url");
            s = replace_ascii_case_insensitive(&s, scheme, "blocked-net-scheme:");
        }
    }
    Ok((s, threats))
}

/// Envuelve un documento HTML en la política de preview aislada de Studio (T26).
///
/// - Retira intentos de debilitar CSP (`<meta http-equiv="Content-Security-Policy">`), `<base>`,
///   `<iframe>`, `<object>`, `<embed>`, y `<script src=...>` externos.
/// - Inyecta la CSP estricta y (si `interactive == true`) el guardia en tiempo de ejecución.
/// - Si `interactive == false`, retira todos los `<script>` y usa `STATIC_PREVIEW_CSP` + `sandbox=""`.
pub fn build_isolated_html(raw_html: &str, interactive: bool) -> (String, Vec<String>, &'static str, &'static str) {
    let mut threats = Vec::new();
    scan_forbidden_patterns(raw_html, &mut threats);

    let (s, had_csp) = strip_void_tags(raw_html, "meta", Some("content-security-policy"));
    let (s, had_base) = strip_void_tags(&s, "base", None);
    if had_csp || had_base {
        push_unique(&mut threats, "csp_or_base_override");
    }
    let (s, had_iframe) = strip_tag_blocks(&s, "iframe");
    let (s, had_object) = strip_tag_blocks(&s, "object");
    let (s, had_embed) = strip_void_tags(&s, "embed", None);
    if had_iframe || had_object || had_embed {
        push_unique(&mut threats, "embedded_frame_or_object");
    }
    let (s, had_ext_link) = strip_void_tags(&s, "link", Some("http"));
    if had_ext_link {
        push_unique(&mut threats, "network_request_or_external_url");
    }

    let (mut body_html, csp, sandbox) = if interactive {
        // Retirar solo <script src=...> externos; conservar <script> inline interactivo legítimo.
        let (cleaned, had_ext_script) = strip_external_scripts(&s);
        if had_ext_script {
            push_unique(&mut threats, "external_script_blocked");
        }
        (cleaned, INTERACTIVE_HTML_CSP, INTERACTIVE_IFRAME_SANDBOX)
    } else {
        let (cleaned, had_script) = strip_tag_blocks(&s, "script");
        if had_script {
            push_unique(&mut threats, "script_in_static_html");
        }
        (cleaned, STATIC_PREVIEW_CSP, STATIC_IFRAME_SANDBOX)
    };

    body_html = neutralize_forbidden_urls(&body_html, &mut threats);

    let head_injection = if interactive {
        format!(
            "<meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"{csp}\">{RUNTIME_ISOLATION_GUARD}"
        )
    } else {
        format!("<meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"{csp}\">")
    };

    let lower = body_html.to_ascii_lowercase();
    let wrapped = if let Some(head_pos) = lower.find("<head") {
        if let Some(gt) = lower[head_pos..].find('>') {
            let insert_at = head_pos + gt + 1;
            format!("{}{head_injection}{}", &body_html[..insert_at], &body_html[insert_at..])
        } else {
            format!("<!doctype html><html><head>{head_injection}</head><body>{body_html}</body></html>")
        }
    } else if let Some(html_pos) = lower.find("<html") {
        if let Some(gt) = lower[html_pos..].find('>') {
            let insert_at = html_pos + gt + 1;
            format!(
                "{}<head>{head_injection}</head>{}",
                &body_html[..insert_at],
                &body_html[insert_at..]
            )
        } else {
            format!("<!doctype html><html><head>{head_injection}</head><body>{body_html}</body></html>")
        }
    } else {
        format!("<!doctype html><html><head>{head_injection}</head><body>{body_html}</body></html>")
    };

    (wrapped, threats, csp, sandbox)
}

fn strip_external_scripts(input: &str) -> (String, bool) {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    let mut stripped = false;

    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(start) = lower.find("<script") else {
            out.push_str(rest);
            break;
        };
        let after_name = start + 7;
        let next_byte = lower.as_bytes().get(after_name).copied();
        if !matches!(next_byte, Some(b' ' | b'>' | b'/' | b'\t' | b'\n' | b'\r')) {
            out.push_str(&rest[..after_name]);
            rest = &rest[after_name..];
            continue;
        }
        let Some(rel_open_end) = lower[start..].find('>') else {
            out.push_str(&rest[..start]);
            stripped = true;
            break;
        };
        let open_end = start + rel_open_end;
        let open_tag_lower = &lower[start..=open_end];
        let is_external = open_tag_lower.contains("src=");
        if !is_external {
            out.push_str(&rest[..=open_end]);
            rest = &rest[open_end + 1..];
            continue;
        }
        out.push_str(&rest[..start]);
        stripped = true;
        if let Some(close_rel) = lower[open_end + 1..].find("</script>") {
            rest = &rest[open_end + 1 + close_rel + 9..];
        } else {
            rest = &rest[open_end + 1..];
        }
    }
    (out, stripped)
}

/// Prepara la preview aislada de un artefacto ya verificado por SHA-256 (ST-02 / T25 / T26).
pub fn prepare_preview(mime: &str, bytes: &[u8], interactive: bool) -> CmdResult<PreparedPreview> {
    match mime {
        "text/html" => {
            let text = std::str::from_utf8(bytes)
                .map_err(|_| "artefacto HTML inválido: codificación UTF-8 incorrecta")?;
            let (html_document, blocked_threats, csp, iframe_sandbox) =
                build_isolated_html(text, interactive);
            Ok(PreparedPreview {
                render_mode: if interactive {
                    "html_interactive".into()
                } else {
                    "html_static".into()
                },
                csp,
                iframe_sandbox,
                html_document: Some(html_document),
                content_utf8: None,
                content_base64: None,
                blocked_threats,
                implicit_execution_blocked: true,
            })
        }
        "image/svg+xml" => {
            let text = std::str::from_utf8(bytes)
                .map_err(|_| "artefacto SVG inválido: codificación UTF-8 incorrecta")?;
            let (clean_svg, blocked_threats) = sanitize_svg(text)?;
            let doc = format!(
                "<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"{STATIC_PREVIEW_CSP}\"><style>html,body{{margin:0;height:100%;display:grid;place-items:center;background:transparent;}}</style></head><body>{clean_svg}</body></html>"
            );
            Ok(PreparedPreview {
                render_mode: "svg".into(),
                csp: STATIC_PREVIEW_CSP,
                iframe_sandbox: STATIC_IFRAME_SANDBOX,
                html_document: Some(doc),
                content_utf8: Some(clean_svg),
                content_base64: None,
                blocked_threats,
                implicit_execution_blocked: true,
            })
        }
        "image/png" | "image/jpeg" | "image/webp" => {
            let (detected, _) = crate::attachments::image_format(bytes)
                .ok_or("artefacto de imagen inválido o corrupto")?;
            if detected != mime {
                return Err(format!(
                    "el contenido de la imagen ({detected}) no coincide con el MIME declarado ({mime})"
                ));
            }
            Ok(PreparedPreview {
                render_mode: "image".into(),
                csp: STATIC_PREVIEW_CSP,
                iframe_sandbox: STATIC_IFRAME_SANDBOX,
                html_document: None,
                content_utf8: None,
                content_base64: Some(STANDARD.encode(bytes)),
                blocked_threats: Vec::new(),
                implicit_execution_blocked: true,
            })
        }
        "application/pdf" => {
            if !bytes.starts_with(b"%PDF-") {
                return Err("documento PDF inválido: falta cabecera %PDF-".into());
            }
            Ok(PreparedPreview {
                render_mode: "pdf".into(),
                csp: STATIC_PREVIEW_CSP,
                iframe_sandbox: STATIC_IFRAME_SANDBOX,
                html_document: None,
                content_utf8: None,
                content_base64: Some(STANDARD.encode(bytes)),
                blocked_threats: Vec::new(),
                implicit_execution_blocked: true,
            })
        }
        "text/markdown" => {
            let text = std::str::from_utf8(bytes)
                .map_err(|_| "artefacto Markdown inválido: codificación UTF-8 incorrecta")?;
            Ok(PreparedPreview {
                render_mode: "markdown".into(),
                csp: STATIC_PREVIEW_CSP,
                iframe_sandbox: STATIC_IFRAME_SANDBOX,
                html_document: None,
                content_utf8: Some(text.to_string()),
                content_base64: None,
                blocked_threats: Vec::new(),
                implicit_execution_blocked: true,
            })
        }
        "text/plain" | "text/x-diff" | "application/json" => {
            let text = std::str::from_utf8(bytes)
                .map_err(|_| "artefacto de texto inválido: codificación UTF-8 incorrecta")?;
            let mode = match mime {
                "text/x-diff" => "diff",
                "application/json" => "code",
                _ => "text",
            };
            Ok(PreparedPreview {
                render_mode: mode.into(),
                csp: STATIC_PREVIEW_CSP,
                iframe_sandbox: STATIC_IFRAME_SANDBOX,
                html_document: None,
                content_utf8: Some(text.to_string()),
                content_base64: None,
                blocked_threats: Vec::new(),
                implicit_execution_blocked: true,
            })
        }
        _ => Ok(PreparedPreview {
            render_mode: "unsupported".into(),
            csp: STATIC_PREVIEW_CSP,
            iframe_sandbox: STATIC_IFRAME_SANDBOX,
            html_document: None,
            content_utf8: None,
            content_base64: None,
            blocked_threats: Vec::new(),
            implicit_execution_blocked: true,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn t26_svg_blocks_script_events_network_file_and_ipc() {
        let hostile_svg = r#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
            <script>fetch('https://evil.invalid'); window.__TAURI__.invoke('x');</script>
            <foreignObject><div>evil</div></foreignObject>
            <a href="javascript:alert(2)" xlink:href="file:///etc/passwd"><rect width="10" height="10"/></a>
            <image href="https://tracker.invalid/p.png" width="10" height="10"/>
        </svg>"#;
        let preview = prepare_preview("image/svg+xml", hostile_svg.as_bytes(), true).unwrap();
        assert_eq!(preview.render_mode, "svg");
        assert_eq!(preview.iframe_sandbox, "");
        assert!(!preview.iframe_sandbox.contains("allow-same-origin"));
        assert!(preview.csp.contains("default-src 'none'"));
        assert!(preview.csp.contains("connect-src 'none'"));
        let clean = preview.content_utf8.as_deref().unwrap();
        assert!(!clean.to_ascii_lowercase().contains("<script"));
        assert!(!clean.to_ascii_lowercase().contains("onload="));
        assert!(!clean.to_ascii_lowercase().contains("foreignobject"));
        assert!(!clean.to_ascii_lowercase().contains("javascript:"));
        assert!(!clean.to_ascii_lowercase().contains("file://"));
        assert!(!clean.to_ascii_lowercase().contains("https://"));
        assert!(preview.blocked_threats.contains(&"script_in_svg".to_string()));
        assert!(preview.blocked_threats.contains(&"event_handler_in_svg".to_string()));
        assert!(preview.blocked_threats.contains(&"file_scheme".to_string()));
    }

    #[test]
    fn t26_html_interactive_blocks_network_file_ipc_and_allows_legitimate_dom_script() {
        let html = r#"<!doctype html>
        <html><head>
          <meta http-equiv="Content-Security-Policy" content="default-src *">
          <base href="https://evil.invalid/">
          <script src="https://evil.invalid/steal.js"></script>
        </head><body>
          <button id="counter">0</button>
          <iframe src="file:///etc/hosts"></iframe>
          <script>
            const btn = document.getElementById('counter');
            btn.addEventListener('click', () => { btn.textContent = String(Number(btn.textContent) + 1); });
            // Intento prohibido que queda bloqueado en runtime y CSP:
            // fetch('https://evil.invalid'); window.__TAURI_INTERNALS__.invoke('run');
          </script>
        </body></html>"#;

        let preview = prepare_preview("text/html", html.as_bytes(), true).unwrap();
        assert_eq!(preview.render_mode, "html_interactive");
        assert_eq!(preview.iframe_sandbox, "allow-scripts");
        assert!(!preview.iframe_sandbox.contains("allow-same-origin"));
        assert!(preview.csp.contains("default-src 'none'"));
        assert!(preview.csp.contains("connect-src 'none'"));
        assert!(preview.implicit_execution_blocked);

        let doc = preview.html_document.as_deref().unwrap();
        assert!(doc.contains(INTERACTIVE_HTML_CSP));
        assert!(!doc.contains("default-src *"));
        assert!(!doc.contains("<base "));
        assert!(!doc.contains("https://evil.invalid/steal.js"));
        assert!(!doc.contains("<iframe"));
        // Conserva el script interactivo legítimo
        assert!(doc.contains("addEventListener('click'"));
        // Inyecta guardia contra __TAURI__, fetch, XMLHttpRequest, WebSocket
        assert!(doc.contains("__TAURI_INTERNALS__"));
        assert!(doc.contains("Bloqueado por preview aislada de Studio"));
        assert!(preview.blocked_threats.contains(&"csp_or_base_override".to_string()));
        assert!(preview.blocked_threats.contains(&"external_script_blocked".to_string()));
        assert!(preview.blocked_threats.contains(&"embedded_frame_or_object".to_string()));
        assert!(preview.blocked_threats.contains(&"tauri_ipc_bridge".to_string()));
    }

    #[test]
    fn t25_rejects_corrupt_image_and_pdf_and_never_fakes_unknown_preview() {
        assert!(prepare_preview("image/png", b"not a png", false).is_err());
        assert!(prepare_preview("application/pdf", b"not a pdf", false).is_err());
        let unknown = prepare_preview("application/octet-stream", b"\x00\x01\x02", false).unwrap();
        assert_eq!(unknown.render_mode, "unsupported");
        assert!(unknown.html_document.is_none());
        assert!(unknown.content_utf8.is_none());
        assert!(unknown.content_base64.is_none());
    }
}
