//! H1 / HALL-039: diagnóstico estructurado ligero sin dependencias adicionales.
//!
//! Emite trazas JSON en `stderr` cuando `FILIGRANAS_LOG` está activo (o para nivel `warn`/`error`)
//! sin alterar `Cargo.lock` ni introducir bloqueos en el hilo principal.

use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Level {
    Info,
    Warn,
}

impl Level {
    fn as_str(self) -> &'static str {
        match self {
            Level::Info => "info",
            Level::Warn => "warn",
        }
    }
}

fn info_enabled() -> bool {
    std::env::var("FILIGRANAS_LOG")
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "info" | "debug" | "trace"))
        .unwrap_or(false)
}

const SENSITIVE_KEYS: [&str; 7] = ["token", "password", "passwd", "secret", "api_key", "apikey", "authorization"];

fn is_key_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || "._~+/=-".contains(c)
}

/// `clave=valor`, `clave: valor` o `"clave": "valor"` con valor no vacío.
fn has_sensitive_assignment(lower: &str) -> bool {
    SENSITIVE_KEYS.iter().any(|key| {
        lower.match_indices(key).any(|(pos, _)| {
            let rest = &lower[pos + key.len()..];
            if rest.chars().next().is_some_and(is_key_char) {
                return false; // «tokens», «passwords»…
            }
            let rest = rest.trim_start_matches(['"', '\'']).trim_start();
            let Some(value) = rest.strip_prefix(['=', ':']) else { return false };
            let value = value.trim_start().trim_start_matches(['"', '\'']);
            value.chars().next().is_some_and(|c| !c.is_whitespace() && !"\"',;}".contains(c))
        })
    })
}

/// `Bearer <token>` aunque no vaya en una cabecera `Authorization:`.
fn has_bearer_token(lower: &str) -> bool {
    lower.match_indices("bearer").any(|(pos, _)| {
        let rest = &lower[pos + "bearer".len()..];
        let after = rest.trim_start();
        after.len() < rest.len() && after.chars().take_while(|&c| is_token_char(c)).count() >= 8
    })
}

/// Credenciales en la URL: `esquema://usuario:clave@host`.
fn has_url_credentials(line: &str) -> bool {
    line.match_indices("://").any(|(pos, _)| {
        let authority = line[pos + 3..].split(|c: char| c == '/' || c.is_whitespace()).next().unwrap_or("");
        authority.split_once('@').is_some_and(|(userinfo, _)| userinfo.contains(':'))
    })
}

/// Detecta en una línea patrones obvios de credenciales o tokens. Es
/// conservador: ante la duda, redacta.
pub(crate) fn line_has_secret(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    line.contains("ghp_")
        || line.contains("gho_")
        || line.contains("ghu_")
        || line.contains("ghs_")
        || line.contains("ghr_")
        || line.contains("github_pat_")
        || line.contains("AKIA")
        || line.contains("-----BEGIN ")
        || has_bearer_token(&lower)
        || has_sensitive_assignment(&lower)
        || has_url_credentials(line)
}

const REDACTED: &str = "[redactado]";

fn sensitive_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    lower.contains("api_key") || lower.split(['_', '-', '.']).any(|part| SENSITIVE_KEYS.contains(&part))
}

fn redact_value(value: Value) -> Value {
    match value {
        Value::String(s) if s.lines().any(line_has_secret) => Value::String(REDACTED.into()),
        Value::Array(items) => Value::Array(items.into_iter().map(redact_value).collect()),
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(k, v)| {
                    let v = if sensitive_key(&k) && !v.is_null() { Value::String(REDACTED.into()) } else { redact_value(v) };
                    (k, v)
                })
                .collect(),
        ),
        other => other,
    }
}

/// Registro JSON de una traza, con mensaje y campos ya redactados (CA-08).
pub(crate) fn record(level: Level, target: &str, message: &str, fields: Value) -> Value {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    json!({
        "ts": ts,
        "level": level.as_str(),
        "target": target,
        "message": redact_value(Value::String(message.to_string())),
        "fields": redact_value(fields),
    })
}

pub(crate) fn event(level: Level, target: &str, message: &str, fields: Value) {
    if level == Level::Info && !info_enabled() {
        return;
    }
    let record = record(level, target, message, fields);
    eprintln!("[filigranas] {record}");
}

pub(crate) fn info(target: &str, message: &str, fields: Value) {
    event(Level::Info, target, message, fields);
}

pub(crate) fn warn(target: &str, message: &str, fields: Value) {
    event(Level::Warn, target, message, fields);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_names_are_stable() {
        assert_eq!(Level::Info.as_str(), "info");
        assert_eq!(Level::Warn.as_str(), "warn");
    }
}

/// LAR-09 / CA-08: el diagnóstico no filtra secretos.
#[cfg(test)]
#[path = "../tests/github_pr_browser_pty_h1/diag_redaction.rs"]
mod diag_redaction;
