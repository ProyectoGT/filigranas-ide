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

pub(crate) fn event(level: Level, target: &str, message: &str, fields: Value) {
    if level == Level::Info && !info_enabled() {
        return;
    }
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let record = json!({
        "ts": ts,
        "level": level.as_str(),
        "target": target,
        "message": message,
        "fields": fields,
    });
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
