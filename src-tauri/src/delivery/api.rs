//! Cliente HTTP/API de GitHub, clasificación explícita de errores y límites de
//! uso (`rate-limit` primario y secundario) con ventana de backoff (H4.4 / HALL-139, HALL-183, CI-01).

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::integrations::http::{self, HttpError, Policy, Request, Response};
use crate::integrations::secrets::{self, Secret};
use crate::CmdResult;

/// Política HTTP estricta para la API pública de GitHub (anti-SSRF, TLS estricto, sin redirecciones).
pub const GITHUB_API_POLICY: Policy = Policy {
    hosts: &["api.github.com"],
    private: false,
    loopback: false,
    timeout: Duration::from_secs(20),
    max_response: 4 << 20,
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ApiErrorKind {
    RateLimited {
        retry_after_secs: u64,
        reset_at: Option<u64>,
        secondary: bool,
    },
    AuthRequired,
    PermissionDenied,
    NotFound,
    ValidationOrConflict,
    ServerError {
        status: Option<u16>,
    },
    NetworkOrTimeout,
    CliUnavailable,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub kind: ApiErrorKind,
    pub status: Option<u16>,
    pub message: String,
}

impl ApiError {
    /// Verdadero cuando una mutación pudo haberse aplicado en GitHub sin confirmación fiable.
    #[cfg(test)]
    pub fn is_uncertain(&self) -> bool {
        matches!(
            self.kind,
            ApiErrorKind::ServerError { .. }
                | ApiErrorKind::NetworkOrTimeout
                | ApiErrorKind::RateLimited { .. }
                | ApiErrorKind::Unknown
        )
    }

    /// Verdadero cuando GitHub rechazó definitivamente la petición (no hubo efecto remoto).
    pub fn is_definitive_rejection(&self) -> bool {
        matches!(
            self.kind,
            ApiErrorKind::AuthRequired
                | ApiErrorKind::PermissionDenied
                | ApiErrorKind::NotFound
                | ApiErrorKind::ValidationOrConflict
        )
    }

    #[cfg(test)]
    pub fn backoff_secs(&self) -> Option<u64> {
        match self.kind {
            ApiErrorKind::RateLimited { retry_after_secs, .. } => Some(retry_after_secs.max(1)),
            ApiErrorKind::ServerError { .. } | ApiErrorKind::NetworkOrTimeout => Some(15),
            _ => None,
        }
    }

    pub fn user_message(&self) -> String {
        match &self.kind {
            ApiErrorKind::RateLimited { retry_after_secs, secondary, .. } => {
                let kind = if *secondary { "límite secundario de uso" } else { "límite de uso de la API" };
                format!("github_rate_limited: GitHub aplicó {kind}. Espera {retry_after_secs} s antes de reintentar.")
            }
            ApiErrorKind::AuthRequired => {
                "github_auth_required: la sesión de GitHub no está activa o ha caducado. Inicia sesión de nuevo.".into()
            }
            ApiErrorKind::PermissionDenied => {
                format!("github_permission_denied: permisos insuficientes o rama protegida ({})", self.message)
            }
            ApiErrorKind::NotFound => {
                format!("github_not_found: recurso o repositorio no encontrado ({})", self.message)
            }
            ApiErrorKind::ValidationOrConflict => {
                format!("github_conflict: GitHub rechazó la operación ({})", self.message)
            }
            ApiErrorKind::ServerError { status } => {
                let code = status.map(|s| format!("HTTP {s}")).unwrap_or_else(|| "5xx".into());
                format!("github_server_error: error temporal de GitHub ({code}). Consulta el estado antes de reintentar.")
            }
            ApiErrorKind::NetworkOrTimeout => {
                format!("github_network_uncertain: fallo de red o tiempo de espera ({}). Consulta el estado antes de reintentar.", self.message)
            }
            ApiErrorKind::CliUnavailable => {
                format!("github_cli_unavailable: no se pudo ejecutar GitHub CLI ({})", self.message)
            }
            ApiErrorKind::Unknown => self.message.clone(),
        }
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.user_message())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitInfo {
    pub limit: u64,
    pub remaining: u64,
    pub used: u64,
    pub reset_at: u64,
}

#[derive(Clone, Copy, Debug)]
struct CooldownWindow {
    until_epoch: u64,
    secondary: bool,
}

fn cooldowns() -> &'static Mutex<HashMap<String, CooldownWindow>> {
    static MAP: OnceLock<Mutex<HashMap<String, CooldownWindow>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn check_cooldown(scope: &str) -> Result<(), ApiError> {
    let now = now_epoch();
    let Ok(mut guard) = cooldowns().lock() else {
        return Ok(());
    };
    if let Some(window) = guard.get(scope).copied() {
        if window.until_epoch > now {
            let remaining = window.until_epoch - now;
            return Err(ApiError {
                kind: ApiErrorKind::RateLimited {
                    retry_after_secs: remaining,
                    reset_at: Some(window.until_epoch),
                    secondary: window.secondary,
                },
                status: Some(429),
                message: format!("backoff activo durante {remaining} s"),
            });
        }
        guard.remove(scope);
    }
    Ok(())
}

pub fn record_rate_limit(scope: &str, retry_after_secs: u64, reset_at: Option<u64>, secondary: bool) {
    let now = now_epoch();
    let bounded = retry_after_secs.clamp(1, 3600);
    let until = reset_at
        .filter(|&r| r > now && r <= now + 3600)
        .unwrap_or_else(|| now.saturating_add(bounded));
    if let Ok(mut guard) = cooldowns().lock() {
        guard.insert(scope.to_string(), CooldownWindow { until_epoch: until, secondary });
    }
}

pub fn record_rate_limit_headers(scope: &str, remaining: Option<u64>, reset_at: Option<u64>) {
    if remaining == Some(0) {
        let now = now_epoch();
        let retry = reset_at
            .and_then(|r| r.checked_sub(now))
            .unwrap_or(60)
            .clamp(1, 3600);
        record_rate_limit(scope, retry, reset_at, false);
    }
}

#[cfg(test)]
pub fn clear_cooldown(scope: &str) {
    if let Ok(mut guard) = cooldowns().lock() {
        guard.remove(scope);
    }
}

fn sanitize_error_text(raw: &str) -> String {
    let (redacted, _) = super::github_pr::redact_log(raw, 4096);
    let compact = redacted
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(4)
        .collect::<Vec<_>>()
        .join(" · ");
    compact.chars().take(320).collect()
}

fn extract_http_status(text: &str) -> Option<u16> {
    for marker in ["HTTP ", "http ", "status "] {
        if let Some(idx) = text.find(marker) {
            let tail = &text[idx + marker.len()..];
            let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.len() == 3 {
                if let Ok(code) = digits.parse::<u16>() {
                    if (100..=599).contains(&code) {
                        return Some(code);
                    }
                }
            }
        }
    }
    None
}

fn extract_retry_after_secs(text: &str) -> Option<u64> {
    let lower = text.to_ascii_lowercase();
    for marker in ["retry-after:", "retry after ", "wait ", "espera "] {
        if let Some(idx) = lower.find(marker) {
            let tail = lower[idx + marker.len()..].trim_start();
            let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(secs) = digits.parse::<u64>() {
                if secs > 0 {
                    return Some(secs.min(3600));
                }
            }
        }
    }
    None
}

/// Clasifica un error textual proveniente de `gh` CLI o transporte GitHub en un `ApiError` estructurado.
pub fn classify_cli_error(raw: &str) -> ApiError {
    let clean = sanitize_error_text(raw);
    let lower = raw.to_ascii_lowercase();
    let status = extract_http_status(raw);

    if lower.contains("secondary rate limit") || lower.contains("abuse detection") {
        let retry = extract_retry_after_secs(raw).unwrap_or(60);
        return ApiError {
            kind: ApiErrorKind::RateLimited {
                retry_after_secs: retry,
                reset_at: None,
                secondary: true,
            },
            status: status.or(Some(403)),
            message: clean,
        };
    }

    if status == Some(429)
        || lower.contains("rate limit exceeded")
        || lower.contains("api rate limit")
        || lower.contains("x-ratelimit-remaining: 0")
    {
        let retry = extract_retry_after_secs(raw).unwrap_or(60);
        return ApiError {
            kind: ApiErrorKind::RateLimited {
                retry_after_secs: retry,
                reset_at: None,
                secondary: false,
            },
            status: status.or(Some(429)),
            message: clean,
        };
    }

    if status == Some(401)
        || lower.contains("gh auth login")
        || lower.contains("not logged into")
        || lower.contains("bad credentials")
        || lower.contains("requires authentication")
    {
        return ApiError {
            kind: ApiErrorKind::AuthRequired,
            status: status.or(Some(401)),
            message: clean,
        };
    }

    if status == Some(403)
        || lower.contains("resource not accessible")
        || lower.contains("must have push access")
        || lower.contains("protected branch")
        || lower.contains("required status check")
    {
        return ApiError {
            kind: ApiErrorKind::PermissionDenied,
            status: status.or(Some(403)),
            message: clean,
        };
    }

    if status == Some(404)
        || lower.contains("could not resolve to a repository")
        || lower.contains("could not resolve to a pullrequest")
        || lower.contains("not found")
    {
        return ApiError {
            kind: ApiErrorKind::NotFound,
            status: status.or(Some(404)),
            message: clean,
        };
    }

    if matches!(status, Some(400 | 405 | 409 | 422))
        || lower.contains("already exists")
        || lower.contains("head branch was modified")
        || lower.contains("base branch was modified")
        || lower.contains("pull request is not mergeable")
        || lower.contains("validation failed")
    {
        return ApiError {
            kind: ApiErrorKind::ValidationOrConflict,
            status,
            message: clean,
        };
    }

    if status.is_some_and(|s| s >= 500)
        || lower.contains("internal server error")
        || lower.contains("bad gateway")
        || lower.contains("service unavailable")
        || lower.contains("gateway timeout")
    {
        return ApiError {
            kind: ApiErrorKind::ServerError { status },
            status,
            message: clean,
        };
    }

    if status == Some(408)
        || lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("superó el tiempo")
        || lower.contains("connection reset")
        || lower.contains("connection refused")
        || lower.contains("unexpected eof")
        || lower.contains("dial tcp")
        || lower.contains("no such host")
        || lower.contains("offline")
        || lower.contains("se perdió la respuesta")
    {
        return ApiError {
            kind: ApiErrorKind::NetworkOrTimeout,
            status,
            message: clean,
        };
    }

    if lower.contains("no se pudo abrir")
        || lower.contains("program not found")
        || lower.contains("no such file or directory")
        || lower.contains("cannot find the file")
    {
        return ApiError {
            kind: ApiErrorKind::CliUnavailable,
            status: None,
            message: clean,
        };
    }

    ApiError {
        kind: ApiErrorKind::Unknown,
        status,
        message: clean,
    }
}

/// Clasifica una respuesta HTTP directa de `integrations::http` (incluyendo cabeceras de rate-limit).
pub fn classify_http_response(resp: &Response, scope: &str) -> Option<ApiError> {
    let remaining = resp
        .header("x-ratelimit-remaining")
        .and_then(|v| v.parse::<u64>().ok());
    let reset_at = resp
        .header("x-ratelimit-reset")
        .and_then(|v| v.parse::<u64>().ok());
    let retry_after = resp
        .header("retry-after")
        .and_then(|v| v.parse::<u64>().ok());
    record_rate_limit_headers(scope, remaining, reset_at);

    if (200..=299).contains(&resp.status) {
        return None;
    }

    let body_text = String::from_utf8_lossy(&resp.body);
    let body_msg = resp
        .json()
        .and_then(|v| v["message"].as_str().map(str::to_string))
        .unwrap_or_else(|| sanitize_error_text(&body_text));
    let lower = body_msg.to_ascii_lowercase();

    let is_secondary = lower.contains("secondary rate limit") || lower.contains("abuse detection");
    if resp.status == 429
        || (resp.status == 403 && (remaining == Some(0) || lower.contains("rate limit") || is_secondary))
    {
        let now = now_epoch();
        let retry = retry_after
            .or_else(|| reset_at.and_then(|r| r.checked_sub(now)))
            .unwrap_or(60)
            .clamp(1, 3600);
        record_rate_limit(scope, retry, reset_at, is_secondary);
        return Some(ApiError {
            kind: ApiErrorKind::RateLimited {
                retry_after_secs: retry,
                reset_at,
                secondary: is_secondary,
            },
            status: Some(resp.status),
            message: sanitize_error_text(&body_msg),
        });
    }

    let kind = match resp.status {
        401 => ApiErrorKind::AuthRequired,
        403 => ApiErrorKind::PermissionDenied,
        404 => ApiErrorKind::NotFound,
        400 | 405 | 409 | 422 => ApiErrorKind::ValidationOrConflict,
        408 => ApiErrorKind::NetworkOrTimeout,
        500..=599 => ApiErrorKind::ServerError { status: Some(resp.status) },
        _ => ApiErrorKind::Unknown,
    };

    Some(ApiError {
        kind,
        status: Some(resp.status),
        message: sanitize_error_text(&body_msg),
    })
}

pub fn classify_http_error(err: &HttpError) -> ApiError {
    match err {
        HttpError::Blocked(reason) => ApiError {
            kind: ApiErrorKind::ValidationOrConflict,
            status: None,
            message: (*reason).into(),
        },
        HttpError::NotSent(reason) => ApiError {
            kind: ApiErrorKind::NetworkOrTimeout,
            status: None,
            message: (*reason).into(),
        },
        HttpError::Uncertain { reason, status } => ApiError {
            kind: if status.is_some_and(|s| s >= 500) {
                ApiErrorKind::ServerError { status: *status }
            } else {
                ApiErrorKind::NetworkOrTimeout
            },
            status: *status,
            message: (*reason).into(),
        },
    }
}

/// Obtiene el token de GitHub desde el llavero de `integrations::secrets` o, si
/// no existe ahí, desde la sesión activa de `gh auth token`. Nunca se imprime ni persiste en claro.
pub fn resolve_token() -> Option<Secret> {
    if let Some(secret) = secrets::read("github", "default") {
        return Some(secret);
    }
    #[cfg(not(test))]
    {
        if let Some((true, raw)) = crate::tools::run_for(
            "gh",
            &["auth", "token", "--hostname", "github.com"],
            Duration::from_secs(5),
        ) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                if let Ok(secret) = Secret::new(trimmed) {
                    return Some(secret);
                }
            }
        }
    }
    None
}

/// Petición GET autenticada sobre el cliente HTTP seguro `integrations::http`
/// (`reqwest` + `rustls`, anti-SSRF con host fijado a `api.github.com`).
pub fn rest_get_json(path: &str, token: &Secret) -> Result<Value, ApiError> {
    let scope = "github.com";
    check_cooldown(scope)?;
    let clean_path = path.trim_start_matches('/');
    let url = format!("https://api.github.com/{clean_path}");
    let req = Request::get(url)
        .header("accept", "application/vnd.github+json")
        .header("x-github-api-version", "2022-11-28")
        .bearer(token);
    let resp = http::send(&GITHUB_API_POLICY, req).map_err(|e| classify_http_error(&e))?;
    if let Some(api_err) = classify_http_response(&resp, scope) {
        return Err(api_err);
    }
    resp.json().ok_or_else(|| ApiError {
        kind: ApiErrorKind::Unknown,
        status: Some(resp.status),
        message: "GitHub devolvió una respuesta JSON no válida".into(),
    })
}

/// Consulta directa de cuota de la API REST de GitHub vía `integrations::http`.
pub fn rest_rate_limit(token: &Secret) -> Result<RateLimitInfo, ApiError> {
    let v = rest_get_json("rate_limit", token)?;
    let core = &v["resources"]["core"];
    Ok(RateLimitInfo {
        limit: core["limit"].as_u64().unwrap_or(0),
        remaining: core["remaining"].as_u64().unwrap_or(0),
        used: core["used"].as_u64().unwrap_or(0),
        reset_at: core["reset"].as_u64().unwrap_or(0),
    })
}

/// Ejecuta `gh` respetando el cooldown de rate-limit y clasificando errores.
pub fn gh_checked(repo: &Path, args: &[&str]) -> Result<String, ApiError> {
    let scope = "github.com";
    check_cooldown(scope)?;
    match super::pr::run(repo, "gh", args) {
        Ok(out) => Ok(out),
        Err(raw) => {
            let api_err = classify_cli_error(&raw);
            if let ApiErrorKind::RateLimited {
                retry_after_secs,
                reset_at,
                secondary,
            } = api_err.kind
            {
                record_rate_limit(scope, retry_after_secs, reset_at, secondary);
            }
            Err(api_err)
        }
    }
}

/// Convierte un `Result<T, ApiError>` a `CmdResult<T>` con mensaje legible y sanitizado.
pub fn into_cmd<T>(res: Result<T, ApiError>) -> CmdResult<T> {
    res.map_err(|e| e.user_message())
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::header::{HeaderMap, HeaderValue};

    #[test]
    fn classifies_primary_and_secondary_rate_limits_and_enforces_cooldown() {
        let primary = classify_cli_error("gh: API rate limit exceeded for user (HTTP 429) Retry-After: 45");
        assert_eq!(
            primary.kind,
            ApiErrorKind::RateLimited { retry_after_secs: 45, reset_at: None, secondary: false }
        );
        assert!(primary.is_uncertain());
        assert_eq!(primary.backoff_secs(), Some(45));

        let secondary = classify_cli_error("HTTP 403: You have exceeded a secondary rate limit. Please wait 120 seconds.");
        assert_eq!(
            secondary.kind,
            ApiErrorKind::RateLimited { retry_after_secs: 120, reset_at: None, secondary: true }
        );

        let scope = "test.rate-limit.scope";
        clear_cooldown(scope);
        assert!(check_cooldown(scope).is_ok());
        record_rate_limit(scope, 30, None, false);
        let blocked = check_cooldown(scope).unwrap_err();
        assert!(matches!(blocked.kind, ApiErrorKind::RateLimited { .. }));
        clear_cooldown(scope);
        assert!(check_cooldown(scope).is_ok());
    }

    #[test]
    fn classifies_definitive_rejections_vs_uncertain_errors_without_leaking_tokens() {
        let auth = classify_cli_error("HTTP 401: Bad credentials ghp_secret1234567890");
        assert_eq!(auth.kind, ApiErrorKind::AuthRequired);
        assert!(auth.is_definitive_rejection());
        assert!(!auth.is_uncertain());
        assert!(!auth.user_message().contains("ghp_secret"));

        let conflict = classify_cli_error("HTTP 422: Pull Request is not mergeable");
        assert_eq!(conflict.kind, ApiErrorKind::ValidationOrConflict);
        assert!(conflict.is_definitive_rejection());

        let server = classify_cli_error("HTTP 502: Bad Gateway");
        assert_eq!(server.kind, ApiErrorKind::ServerError { status: Some(502) });
        assert!(server.is_uncertain());
        assert!(!server.is_definitive_rejection());

        let net = classify_cli_error("Post https://api.github.com/repos/a/b/pulls: dial tcp: i/o timeout");
        assert_eq!(net.kind, ApiErrorKind::NetworkOrTimeout);
        assert!(net.is_uncertain());
    }

    #[test]
    fn classifies_direct_http_response_headers_and_triggers_cooldown() {
        let scope = "test.http.headers.scope";
        clear_cooldown(scope);
        let mut headers = HeaderMap::new();
        headers.insert("x-ratelimit-remaining", HeaderValue::from_static("0"));
        headers.insert("retry-after", HeaderValue::from_static("90"));
        let resp = Response {
            status: 403,
            headers,
            body: br#"{"message":"API rate limit exceeded"}"#.to_vec(),
        };
        let err = classify_http_response(&resp, scope).unwrap();
        assert!(matches!(
            err.kind,
            ApiErrorKind::RateLimited { retry_after_secs: 90, secondary: false, .. }
        ));
        assert!(check_cooldown(scope).is_err());
        clear_cooldown(scope);
    }
}
