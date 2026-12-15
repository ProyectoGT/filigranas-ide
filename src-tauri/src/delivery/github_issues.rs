//! Consulta de solo lectura de issues del repositorio GitHub del proyecto
//! (RF-18 / LAR-07, Refs #173 #170): LISTAR (`issues_list_repo`) y LEER
//! (`issues_detail`) issues reutilizando la autenticación, el cliente `gh`,
//! la clasificación de errores, los timeouts y la seguridad de `delivery`
//! (`api::gh_checked`, `github_pr::repo_slug`, `github_login::authenticated`).
//!
//! Incremento acotado: sin crear ni editar issues reales, sin mutaciones,
//! sin esquema ni almacenamiento paralelo y sin UI; la vinculación a tareas
//! queda pendiente. `gh issue list`/`gh issue view` nunca devuelven Pull
//! Requests, y el contrato lo verifica explícitamente para no presentar PRs
//! disfrazadas de issues. La identidad de cada issue es su Node ID textual de
//! GraphQL (p. ej. `I_kwDOVvsjHc8AAAABmvF6Bw`); una respuesta no vacía con
//! entradas mal formadas es un error explícito, nunca un listado vacío. La
//! identidad canónica del repositorio se observa con `gh repo view` cuando
//! `origin` es un alias (redirección/fork), conservando el slug pedido.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use tauri::AppHandle;

use super::api::{ApiError, ApiErrorKind};
use crate::{err, workspace::project_path, CmdResult};

/// Límite por defecto cuando el consumidor no indica uno (coincide con el
/// límite acotado de `pr_list_repo`).
const DEFAULT_LIMIT: u32 = 40;
/// Límite máximo aceptado por consulta para acotar la respuesta de `gh`.
const MAX_LIMIT: u32 = 100;

/// Transporte `gh` inyectable: en producción cierra sobre
/// `api::gh_checked` (timeout y límites de `pr::run`, cooldown de rate-limit);
/// en pruebas sustituye el proceso por respuestas controladas.
pub(super) type GhExec<'a> = dyn Fn(&[&str]) -> Result<String, ApiError> + 'a;

const LIST_FIELDS: &str = "id,number,title,state,stateReason,url,author,labels,createdAt,updatedAt,closedAt,comments";
const DETAIL_FIELDS: &str = "id,number,title,state,stateReason,body,url,author,labels,milestone,createdAt,updatedAt,closedAt,comments";

pub(super) fn now_ts() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64
}

/// Filtro de estado aceptado por `gh issue list --state` (abierto/cerrado/todos).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IssueStateFilter {
    Open,
    Closed,
    All,
}

impl IssueStateFilter {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "open" => Some(Self::Open),
            "closed" => Some(Self::Closed),
            "all" => Some(Self::All),
            _ => None,
        }
    }

    fn as_gh(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Closed => "closed",
            Self::All => "all",
        }
    }
}

/// Valida el filtro pedido; sin filtro se aplica `open`, el valor por defecto
/// de `gh`. Valores desconocidos se rechazan sin sustitución silenciosa.
fn issue_state_filter(state: Option<&str>) -> Result<IssueStateFilter, String> {
    let raw = state.unwrap_or("open");
    IssueStateFilter::parse(raw)
        .ok_or_else(|| format!("estado de issue no válido: {raw}. Usa open, closed o all"))
}

/// Valida el límite explícito (1..=100); sin límite se aplica el del defecto
/// del módulo. Valores fuera de rango se rechazan sin sustitución silenciosa.
fn applied_limit(limit: Option<u32>) -> Result<u32, String> {
    match limit {
        None => Ok(DEFAULT_LIMIT),
        Some(n) if (1..=MAX_LIMIT).contains(&n) => Ok(n),
        Some(n) => Err(format!("límite de issues no válido: {n}. Debe estar entre 1 y {MAX_LIMIT}")),
    }
}

/// Identificador estable de la clase de error para consumidores posteriores.
pub(super) fn error_kind_id(kind: &ApiErrorKind) -> &'static str {
    match kind {
        ApiErrorKind::RateLimited { .. } => "rate_limited",
        ApiErrorKind::AuthRequired => "auth_required",
        ApiErrorKind::PermissionDenied => "permission_denied",
        ApiErrorKind::NotFound => "not_found",
        ApiErrorKind::ValidationOrConflict => "validation_or_conflict",
        ApiErrorKind::ServerError { .. } => "server_error",
        ApiErrorKind::NetworkOrTimeout => "network_or_timeout",
        ApiErrorKind::CliUnavailable => "cli_unavailable",
        ApiErrorKind::Unknown => "unknown",
    }
}

/// Clasifica los fallos locales de resolución del repositorio (mensajes
/// estables de `github_pr::repo_slug`): distingue sin remoto de remoto que no
/// es GitHub. El genérico cubre cualquier otro fallo de resolución.
fn local_resolution_kind(message: &str) -> &'static str {
    if message.contains("no tiene remoto origin") {
        "no_remote"
    } else if message.contains("no apunta a un repositorio de github.com") {
        "not_github"
    } else {
        "resolution_failed"
    }
}

/// Sesión observada tras el transporte real: `Some(false)` solo cuando el
/// proveedor rechazó por credenciales; `None` (desconocido) en fallos de
/// red/CLI donde no se pudo observar nada. Nunca se infiere `true` por
/// descarte: el éxito observa `Some(true)` en el comando.
fn observed_auth(kind: &ApiErrorKind) -> Option<bool> {
    match kind {
        ApiErrorKind::AuthRequired => Some(false),
        _ => None,
    }
}

/// Observa el nombre canónico del repositorio (`owner/name`) con una lectura
/// `gh repo view --json nameWithOwner` a través de `gh_checked`, para expresar
/// la identidad real cuando `origin` es un alias (redirección/fork). Es un
/// dato de identidad best-effort: si la observación falla devuelve `None`
/// (desconocido), sin inventar datos ni afectar a la consulta de issues; el
/// slug pedido/origin se conserva en `repository`.
pub(super) fn fetch_canonical_name(gh: &GhExec<'_>, slug: &str) -> Option<String> {
    let raw = gh(&["repo", "view", slug, "--json", "nameWithOwner"]).ok()?;
    let v: Value = serde_json::from_str(&raw).ok()?;
    v["nameWithOwner"].as_str().filter(|s| !s.is_empty()).map(str::to_string)
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssueSummary {
    /// Id de nodo de GraphQL (textual, p. ej. `I_kwDOVvsjHc8AAAABmvF6Bw`),
    /// estable entre consultas y distinto del `number`, secuencial por
    /// repositorio.
    pub id: String,
    pub number: u64,
    pub title: String,
    pub state: String,
    /// `completed` / `not_planned` cuando la issue está cerrada.
    pub state_reason: Option<String>,
    pub url: String,
    pub author: Option<String>,
    pub labels: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub closed_at: Option<String>,
    pub comments_count: u32,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssueDetail {
    /// Id de nodo de GraphQL (textual), igual que en el listado.
    pub id: String,
    pub number: u64,
    pub title: String,
    pub state: String,
    pub state_reason: Option<String>,
    pub url: String,
    pub author: Option<String>,
    /// Descripción de la issue; ausente cuando GitHub no devolvió cuerpo.
    pub body: Option<String>,
    pub labels: Vec<String>,
    pub milestone: Option<String>,
    pub comments_count: u32,
    pub created_at: String,
    pub updated_at: String,
    pub closed_at: Option<String>,
}

/// Resultado de LISTAR issues con el contexto necesario para consumidores
/// posteriores (UI y vinculación a tareas, pendientes): proyecto registrado,
/// owner/repo resueltos, filtro y límite aplicados, y errores distinguibles
/// sin simular éxito (credenciales, remoto, red, vacío).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RepoIssues {
    pub project: String,
    /// Slug `owner/name` en minúsculas pedido desde `origin`; `None` si no hay remoto o no es GitHub.
    pub repository: Option<String>,
    pub owner: Option<String>,
    pub repo: Option<String>,
    /// Nombre canónico observado vía `gh repo view --json nameWithOwner` cuando
    /// `origin` es un alias (redirección/fork); `None` si no se pudo observar.
    /// El slug pedido se conserva en `repository`.
    pub canonical: Option<String>,
    /// Sesión observada: `Some(true)` solo cuando el transporte funcionó,
    /// `Some(false)` cuando el proveedor rechazó por credenciales y `None`
    /// (desconocido) en fallos de red/CLI donde no se pudo observar nada.
    pub authenticated: Option<bool>,
    /// Filtro aplicado: `open`, `closed` o `all`.
    pub state_filter: String,
    /// Límite explícito aplicado; `gh` pagina internamente hasta este tope.
    pub limit: u32,
    /// Verdadero cuando se alcanzó el límite: puede haber más issues sin listar.
    pub limit_reached: bool,
    /// Mensaje legible del fallo (clasificado por `errorKind`).
    pub error: Option<String>,
    /// `no_remote` / `not_github` / `resolution_failed` en fallos locales, o la
    /// clase de `ApiError` (`auth_required`, `network_or_timeout`, ...) en fallos
    /// de transporte. Ausente solo en éxito (incluido el resultado vacío real).
    pub error_kind: Option<String>,
    pub fetched_at: i64,
    pub issues: Vec<IssueSummary>,
}

/// Resultado de LEER una issue concreta con su contexto de repositorio.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RepoIssue {
    pub project: String,
    /// Slug `owner/name` pedido desde `origin`.
    pub repository: String,
    pub owner: String,
    pub repo: String,
    /// Nombre canónico observado vía `gh repo view`; `None` si no se pudo observar.
    pub canonical: Option<String>,
    pub issue: IssueDetail,
    pub fetched_at: i64,
}

fn normalize_state(raw: &str) -> Option<&'static str> {
    match raw {
        "OPEN" => Some("OPEN"),
        "CLOSED" => Some("CLOSED"),
        _ => None,
    }
}

fn optional_text(raw: Option<&str>) -> Option<String> {
    raw.filter(|s| !s.is_empty()).map(str::to_string)
}

fn label_names(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|l| l["name"].as_str().map(str::to_string))
        .collect()
}

/// `gh` devuelve los comentarios como array en `issue view` y como contador en
/// algunos contextos de `issue list`; se aceptan ambas formas sin inventar datos.
fn comments_count(v: &Value) -> u32 {
    match v {
        Value::Array(items) => items.len() as u32,
        Value::Number(n) => n.as_u64().unwrap_or(0) as u32,
        _ => 0,
    }
}

/// Verdadero cuando la entrada es una Pull Request disfrazada de issue.
/// `gh issue list`/`gh issue view` nunca devuelven PRs: esta comprobación es
/// defensiva para que el contrato no presente PRs como issues si eso cambia.
fn is_disguised_pull(v: &Value) -> bool {
    v["pullRequest"].is_object() || v["url"].as_str().is_some_and(|u| u.contains("/pull/"))
}

/// Analiza una entrada del listado con identidad completa (id de nodo, número,
/// título, estado conocido y url). Una entrada mal formada o una PR disfrazada
/// es un error explícito: nunca se descarta en silencio ni se declara vacío.
fn parse_issue_summary(v: &Value) -> Result<IssueSummary, ApiError> {
    if is_disguised_pull(v) {
        return Err(rejected("el listado de issues incluye una Pull Request disfrazada de issue".into()));
    }
    let missing = |field: &str| invalid_response(&format!("GitHub no devolvió {field} en una issue del listado"));
    let id = v["id"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| missing("el id de nodo"))?;
    let number = v["number"].as_u64().filter(|n| *n > 0).ok_or_else(|| missing("el número"))?;
    let title = v["title"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| missing("el título"))?;
    let url = v["url"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| missing("la url"))?;
    let state = normalize_state(v["state"].as_str().unwrap_or("")).ok_or_else(|| missing("un estado conocido"))?;
    Ok(IssueSummary {
        id: id.into(),
        number,
        title: title.into(),
        state: state.into(),
        state_reason: optional_text(v["stateReason"].as_str()),
        url: url.into(),
        author: v["author"]["login"].as_str().map(str::to_string),
        labels: label_names(&v["labels"]),
        created_at: v["createdAt"].as_str().unwrap_or("").into(),
        updated_at: v["updatedAt"].as_str().unwrap_or("").into(),
        closed_at: optional_text(v["closedAt"].as_str()),
        comments_count: comments_count(&v["comments"]),
    })
}

pub(super) fn invalid_response(message: &str) -> ApiError {
    ApiError { kind: ApiErrorKind::Unknown, status: None, message: message.into() }
}

fn rejected(message: String) -> ApiError {
    ApiError { kind: ApiErrorKind::ValidationOrConflict, status: None, message }
}

/// Analiza el detalle de una issue con identidad completa y estricta: la
/// respuesta incompleta es un error, no un éxito parcial.
fn parse_issue_detail(v: &Value) -> Result<IssueDetail, ApiError> {
    let missing = |field: &str| invalid_response(&format!("GitHub no devolvió {field}"));
    let id = v["id"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| missing("el id de nodo de la issue"))?;
    let number = v["number"].as_u64().filter(|n| *n > 0).ok_or_else(|| missing("el número de issue"))?;
    let title = v["title"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| missing("el título de la issue"))?;
    let state = normalize_state(v["state"].as_str().unwrap_or("")).ok_or_else(|| missing("un estado de issue conocido"))?;
    let url = v["url"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| missing("la url de la issue"))?;
    Ok(IssueDetail {
        id: id.into(),
        number,
        title: title.into(),
        state: state.into(),
        state_reason: optional_text(v["stateReason"].as_str()),
        url: url.into(),
        author: v["author"]["login"].as_str().map(str::to_string),
        body: v["body"].as_str().map(str::to_string),
        labels: label_names(&v["labels"]),
        milestone: v["milestone"]["title"].as_str().map(str::to_string),
        comments_count: comments_count(&v["comments"]),
        created_at: v["createdAt"].as_str().unwrap_or("").into(),
        updated_at: v["updatedAt"].as_str().unwrap_or("").into(),
        closed_at: optional_text(v["closedAt"].as_str()),
    })
}

/// LISTAR issues del repositorio en una sola llamada a `gh issue list`.
fn fetch_issue_summaries(
    gh: &GhExec<'_>,
    slug: &str,
    filter: IssueStateFilter,
    limit: u32,
) -> Result<Vec<IssueSummary>, ApiError> {
    let limit_s = limit.to_string();
    let raw = gh(&[
        "issue",
        "list",
        "--repo",
        slug,
        "--state",
        filter.as_gh(),
        "--limit",
        &limit_s,
        "--json",
        LIST_FIELDS,
    ])?;
    let v: Value = serde_json::from_str(&raw)
        .map_err(|_| invalid_response("GitHub devolvió un listado de issues no válido"))?;
    let items = v
        .as_array()
        .ok_or_else(|| invalid_response("GitHub devolvió un listado de issues no válido"))?;
    // Parsing estricto: una respuesta no vacía con entradas mal formadas o PRs
    // disfrazadas es un error explícito; solo un array vacío real es un
    // listado vacío, y nunca se declara vacío lo que no se pudo analizar.
    let mut issues = Vec::with_capacity(items.len());
    for item in items {
        issues.push(parse_issue_summary(item)?);
    }
    Ok(issues)
}

/// LEER una issue concreta en una sola llamada a `gh issue view`, verificando
/// que el número devuelto es el consultado y que no es una PR disfrazada.
pub(super) fn fetch_issue_detail(gh: &GhExec<'_>, slug: &str, number: u64) -> Result<IssueDetail, ApiError> {
    let num = number.to_string();
    let raw = gh(&["issue", "view", &num, "--repo", slug, "--json", DETAIL_FIELDS])?;
    let v: Value = serde_json::from_str(&raw)
        .map_err(|_| invalid_response("GitHub devolvió un detalle de issue no válido"))?;
    if is_disguised_pull(&v) {
        return Err(rejected(format!("el número {number} corresponde a una Pull Request, no a una issue")));
    }
    let issue = parse_issue_detail(&v)?;
    if issue.number != number {
        return Err(rejected("la issue devuelta no corresponde al número consultado".into()));
    }
    Ok(issue)
}

pub(super) fn owner_repo(slug: &str) -> (String, String) {
    match slug.split_once('/') {
        Some((owner, repo)) => (owner.into(), repo.into()),
        None => (slug.into(), String::new()),
    }
}

/// Lista las issues del repositorio GitHub del proyecto (RF-18 / LAR-07,
/// Refs #173 #170). Solo lectura con autenticación y cliente `gh` existentes;
/// distingue sin credenciales, sin remoto, remoto no GitHub, fallos de red y
/// resultado vacío real sin simular éxito.
#[tauri::command]
pub async fn issues_list_repo(
    app: AppHandle,
    project: String,
    state: Option<String>,
    limit: Option<u32>,
) -> CmdResult<RepoIssues> {
    let filter = issue_state_filter(state.as_deref())?;
    let limit = applied_limit(limit)?;
    crate::background_read(app, move |app_state| {
        let dir_str = project_path(&*app_state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let fetched_at = now_ts();
        let slug = match super::github_pr::repo_slug(dir) {
            Ok(s) => s,
            Err(e) => {
                // Un repositorio local sin remoto de GitHub no dice nada de la
                // sesión: se informa sin pedir un inicio de sesión inútil.
                return Ok(RepoIssues {
                    project,
                    repository: None,
                    owner: None,
                    repo: None,
                    canonical: None,
                    authenticated: Some(crate::github_login::authenticated()),
                    state_filter: filter.as_gh().into(),
                    limit,
                    limit_reached: false,
                    error: Some(e.clone()),
                    error_kind: Some(local_resolution_kind(&e).into()),
                    fetched_at,
                    issues: Vec::new(),
                });
            }
        };
        let (owner, repo) = owner_repo(&slug);
        let gh = |args: &[&str]| super::api::gh_checked(dir, args);
        // Identidad canónica observada: `origin` puede ser un alias del
        // repositorio real (redirección/fork); el slug pedido se conserva.
        let canonical = fetch_canonical_name(&gh, &slug);
        match fetch_issue_summaries(&gh, &slug, filter, limit) {
            Ok(issues) => Ok(RepoIssues {
                project,
                repository: Some(slug),
                owner: Some(owner),
                repo: Some(repo),
                canonical,
                // El transporte funcionó: sesión realmente observada.
                authenticated: Some(true),
                state_filter: filter.as_gh().into(),
                limit,
                limit_reached: issues.len() == limit as usize,
                error: None,
                error_kind: None,
                fetched_at,
                issues,
            }),
            Err(api_err) => {
                // En fallos de red/CLI no se pudo observar la sesión: se
                // declara desconocido (`None`) en lugar de inferirla.
                let authenticated = observed_auth(&api_err.kind);
                Ok(RepoIssues {
                    project,
                    repository: Some(slug),
                    owner: Some(owner),
                    repo: Some(repo),
                    canonical,
                    authenticated,
                    state_filter: filter.as_gh().into(),
                    limit,
                    limit_reached: false,
                    error: Some(api_err.user_message()),
                    error_kind: Some(error_kind_id(&api_err.kind).into()),
                    fetched_at,
                    issues: Vec::new(),
                })
            }
        }
    })
    .await
}

/// Detalle de una issue concreta del repositorio GitHub del proyecto, con
/// cuerpo, etiquetas e hito. Igual que `pr_detail`, es independiente de la
/// rama en checkout y rechaza números de PR.
#[tauri::command]
pub async fn issues_detail(app: AppHandle, project: String, number: u64) -> CmdResult<RepoIssue> {
    if number == 0 {
        return Err("número de issue no válido".into());
    }
    crate::background_read(app, move |app_state| {
        let dir_str = project_path(&*app_state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = super::github_pr::repo_slug(dir)?;
        let gh = |args: &[&str]| super::api::gh_checked(dir, args);
        // Identidad canónica observada; el slug pedido se conserva en `repository`.
        let canonical = fetch_canonical_name(&gh, &slug);
        let issue = super::api::into_cmd(fetch_issue_detail(&gh, &slug, number))?;
        let (owner, repo) = owner_repo(&slug);
        Ok(RepoIssue { project, repository: slug, owner, repo, canonical, issue, fetched_at: now_ts() })
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::super::api::classify_cli_error;
    use super::*;

    fn gh_returning(raw: String) -> impl Fn(&[&str]) -> Result<String, ApiError> {
        move |_args| Ok(raw.clone())
    }

    #[test]
    fn lists_issues_with_real_node_ids_and_faithful_payload() {
        let seen: RefCell<Vec<String>> = RefCell::new(Vec::new());
        // Payload real capturado de `gh issue list --repo ProyectoGT/filigranas-ide
        // --state all --limit 1 --json id,number,title`:
        // [{"id":"I_kwDOVvsjHc8AAAABmvF6Bw","number":176,"title":"Nueva identidad de Filigranas"}]
        // `id` es el Node ID textual de GraphQL, no un databaseId numérico.
        let raw = serde_json::json!([
            {
                "id": "I_kwDOVvsjHc8AAAABmvF6Bw", "number": 176,
                "title": "Nueva identidad de Filigranas", "state": "OPEN",
                "stateReason": "", "url": "https://github.com/ProyectoGT/filigranas-ide/issues/176",
                "author": { "login": "bilal" }, "labels": [ { "name": "delivery" }, { "name": "v4.1" } ],
                "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z",
                "closedAt": null, "comments": [ { "body": "uno" }, { "body": "dos" } ]
            },
            {
                "id": "I_kwDOABcDEf8AAAAexample00", "number": 170, "title": "Antigua", "state": "CLOSED",
                "stateReason": "completed", "url": "https://github.com/ProyectoGT/filigranas-ide/issues/170",
                "author": null, "labels": [],
                "createdAt": "2026-11-01T10:00:00Z", "updatedAt": "2026-11-02T10:00:00Z",
                "closedAt": "2026-11-03T10:00:00Z", "comments": 7
            }
        ])
        .to_string();
        let gh = |args: &[&str]| {
            seen.borrow_mut().push(args.join(" "));
            Ok(raw.clone())
        };

        let issues = fetch_issue_summaries(&gh, "o/r", IssueStateFilter::Closed, 25).unwrap();

        // La llamada a `gh` lleva el repo, el filtro y el límite explícitos.
        let cmd = seen.borrow()[0].clone();
        assert!(cmd.contains("issue list"));
        assert!(cmd.contains("--repo o/r"));
        assert!(cmd.contains("--state closed"));
        assert!(cmd.contains("--limit 25"));
        assert!(cmd.contains("--json"));
        assert!(cmd.contains("stateReason"));

        assert_eq!(issues.len(), 2);
        assert_eq!(issues[0].id, "I_kwDOVvsjHc8AAAABmvF6Bw");
        assert_eq!(issues[0].number, 176);
        assert_eq!(issues[0].title, "Nueva identidad de Filigranas");
        assert_eq!(issues[0].state, "OPEN");
        assert_eq!(issues[0].state_reason, None);
        assert_eq!(issues[0].author.as_deref(), Some("bilal"));
        assert_eq!(issues[0].labels, vec!["delivery".to_string(), "v4.1".to_string()]);
        assert_eq!(issues[0].comments_count, 2);
        assert_eq!(issues[0].closed_at, None);
        assert_eq!(issues[1].id, "I_kwDOABcDEf8AAAAexample00");
        assert_eq!(issues[1].state, "CLOSED");
        assert_eq!(issues[1].state_reason.as_deref(), Some("completed"));
        assert_eq!(issues[1].author, None);
        assert_eq!(issues[1].comments_count, 7);
        assert_eq!(issues[1].closed_at.as_deref(), Some("2026-11-03T10:00:00Z"));
    }

    #[test]
    fn nonempty_listing_with_malformed_issue_is_an_explicit_error() {
        let raw = serde_json::json!([
            {
                "id": "I_kwDOVvsjHc8AAAABmvF6Bw", "number": 176,
                "title": "Nueva identidad de Filigranas", "state": "OPEN",
                "url": "https://github.com/o/r/issues/176",
                "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z"
            },
            { "id": "I_kwDOmalformed000000000", "title": "sin número ni estado" }
        ])
        .to_string();
        let err = fetch_issue_summaries(&gh_returning(raw), "o/r", IssueStateFilter::All, 40).unwrap_err();
        assert_eq!(error_kind_id(&err.kind), "unknown");
        assert!(err.message.contains("GitHub no devolvió"));
    }

    #[test]
    fn nonempty_listing_with_disguised_pr_is_an_explicit_rejection() {
        let raw = serde_json::json!([
            {
                "id": "I_kwDOVvsjHc8AAAABmvF6Bw", "number": 176,
                "title": "Nueva identidad de Filigranas", "state": "OPEN",
                "url": "https://github.com/o/r/issues/176",
                "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z"
            },
            {
                "id": "PR_kwDODisguised000000000", "number": 9, "title": "PR disfrazada", "state": "OPEN",
                "url": "https://github.com/o/r/pull/9",
                "pullRequest": { "url": "https://github.com/o/r/pull/9" }
            }
        ])
        .to_string();
        let err = fetch_issue_summaries(&gh_returning(raw), "o/r", IssueStateFilter::All, 40).unwrap_err();
        assert_eq!(error_kind_id(&err.kind), "validation_or_conflict");
        assert!(err.message.contains("Pull Request"));
    }

    #[test]
    fn empty_result_is_success_without_simulated_data() {
        let issues = fetch_issue_summaries(&gh_returning("[]".into()), "o/r", IssueStateFilter::All, 40).unwrap();
        assert!(issues.is_empty());
    }

    #[test]
    fn unexpected_payload_shape_is_an_error_not_an_empty_list() {
        let err = fetch_issue_summaries(
            &gh_returning(serde_json::json!({ "message": "inesperado" }).to_string()),
            "o/r",
            IssueStateFilter::Open,
            40,
        )
        .unwrap_err();
        assert_eq!(error_kind_id(&err.kind), "unknown");
    }

    #[test]
    fn transport_errors_propagate_classified_without_success() {
        let gh = |_args: &[&str]| -> Result<String, ApiError> {
            Err(classify_cli_error(
                "You are not logged into any GitHub hosts. To log in, run: gh auth login",
            ))
        };
        let err = fetch_issue_summaries(&gh, "o/r", IssueStateFilter::Open, 40).unwrap_err();
        assert_eq!(error_kind_id(&err.kind), "auth_required");
        assert!(err.user_message().contains("github_auth_required"));

        let net = classify_cli_error("Post https://api.github.com/repos/o/r/issues: dial tcp: i/o timeout");
        assert_eq!(error_kind_id(&net.kind), "network_or_timeout");

        // Clasificador compartido reutilizado sin modificar: este texto cae en
        // `not_found` (regla `contains("not found")`) y no en `cli_unavailable`.
        let exe = classify_cli_error("gh: executable file not found in $PATH");
        assert_eq!(error_kind_id(&exe.kind), "not_found");

        let missing = classify_cli_error("gh: no such file or directory");
        assert_eq!(error_kind_id(&missing.kind), "cli_unavailable");
    }

    #[test]
    fn detail_parses_body_labels_and_milestone_and_verifies_number() {
        let seen: RefCell<Vec<String>> = RefCell::new(Vec::new());
        let raw = serde_json::json!({
            "id": "I_kwDOVvsjHc8AAAABmvF6Bw", "number": 173, "title": "Consulta de issues", "state": "OPEN",
            "stateReason": "", "body": "Descripción de la issue",
            "url": "https://github.com/o/r/issues/173", "author": { "login": "bilal" },
            "labels": [ { "name": "delivery" } ], "milestone": { "title": "v4.1" },
            "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z",
            "closedAt": null, "comments": [ { "body": "uno" }, { "body": "dos" }, { "body": "tres" } ]
        })
        .to_string();
        let gh = |args: &[&str]| {
            seen.borrow_mut().push(args.join(" "));
            Ok(raw.clone())
        };

        let issue = fetch_issue_detail(&gh, "o/r", 173).unwrap();
        let cmd = seen.borrow()[0].clone();
        assert!(cmd.contains("issue view"));
        assert!(cmd.contains("--repo o/r"));
        assert!(cmd.contains("--json"));
        assert!(cmd.contains("milestone"));

        assert_eq!(issue.id, "I_kwDOVvsjHc8AAAABmvF6Bw");
        assert_eq!(issue.number, 173);
        assert_eq!(issue.body.as_deref(), Some("Descripción de la issue"));
        assert_eq!(issue.milestone.as_deref(), Some("v4.1"));
        assert_eq!(issue.labels, vec!["delivery".to_string()]);
        assert_eq!(issue.comments_count, 3);
    }

    #[test]
    fn detail_rejects_prs_disguised_as_issues() {
        let raw = serde_json::json!({
            "id": "PR_kwDODisguised000000000", "number": 9, "title": "PR", "state": "OPEN",
            "url": "https://github.com/o/r/pull/9",
            "pullRequest": { "url": "https://github.com/o/r/pull/9" },
            "createdAt": "2026-12-01T10:00:00Z", "updatedAt": "2026-12-02T10:00:00Z"
        })
        .to_string();
        let err = fetch_issue_detail(&gh_returning(raw), "o/r", 9).unwrap_err();
        assert_eq!(error_kind_id(&err.kind), "validation_or_conflict");
        assert!(err.message.contains("Pull Request"));
    }

    #[test]
    fn detail_rejects_number_mismatch_and_incomplete_payload() {
        let other = serde_json::json!({
            "id": "I_kwDOABcDEf8AAAAexample00", "number": 170, "title": "Otra", "state": "CLOSED",
            "url": "https://github.com/o/r/issues/170",
            "createdAt": "2026-11-01T10:00:00Z", "updatedAt": "2026-11-02T10:00:00Z"
        })
        .to_string();
        let mismatch = fetch_issue_detail(&gh_returning(other), "o/r", 173).unwrap_err();
        assert!(mismatch.message.contains("no corresponde al número consultado"));

        let incomplete = serde_json::json!({ "number": 5 }).to_string();
        let missing = fetch_issue_detail(&gh_returning(incomplete), "o/r", 5).unwrap_err();
        assert_eq!(error_kind_id(&missing.kind), "unknown");
        assert!(missing.message.contains("GitHub no devolvió"));
    }

    #[test]
    fn state_filter_and_limit_are_validated_explicitly() {
        assert_eq!(issue_state_filter(None).unwrap(), IssueStateFilter::Open);
        assert_eq!(issue_state_filter(Some("open")).unwrap(), IssueStateFilter::Open);
        assert_eq!(issue_state_filter(Some("closed")).unwrap(), IssueStateFilter::Closed);
        assert_eq!(issue_state_filter(Some("all")).unwrap(), IssueStateFilter::All);
        assert!(issue_state_filter(Some("Open")).is_err());
        assert!(issue_state_filter(Some("draft")).is_err());
        assert_eq!(IssueStateFilter::All.as_gh(), "all");

        assert_eq!(applied_limit(None).unwrap(), DEFAULT_LIMIT);
        assert_eq!(applied_limit(Some(1)).unwrap(), 1);
        assert_eq!(applied_limit(Some(MAX_LIMIT)).unwrap(), MAX_LIMIT);
        assert!(applied_limit(Some(0)).is_err());
        assert!(applied_limit(Some(MAX_LIMIT + 1)).is_err());
    }

    #[test]
    fn local_resolution_errors_are_distinguishable() {
        assert_eq!(local_resolution_kind("el repositorio no tiene remoto origin"), "no_remote");
        assert_eq!(local_resolution_kind("origin no apunta a un repositorio de github.com"), "not_github");
        assert_eq!(local_resolution_kind("otro fallo de resolución"), "resolution_failed");
    }

    #[test]
    fn observed_auth_distinguishes_rejection_from_unknown() {
        // Solo el rechazo por credenciales observa `false`; los fallos de
        // red/CLI declaran desconocido y nunca infieren sesión activa.
        assert_eq!(observed_auth(&ApiErrorKind::AuthRequired), Some(false));
        let net = classify_cli_error("Post https://api.github.com/repos/o/r/issues: dial tcp: i/o timeout");
        assert_eq!(observed_auth(&net.kind), None);
        assert_eq!(
            observed_auth(&ApiErrorKind::RateLimited { retry_after_secs: 60, reset_at: None, secondary: false }),
            None
        );
        assert_eq!(observed_auth(&ApiErrorKind::CliUnavailable), None);
        assert_eq!(observed_auth(&ApiErrorKind::Unknown), None);
    }

    #[test]
    fn canonical_name_resolved_via_repo_view_or_unknown() {
        let raw = serde_json::json!({ "nameWithOwner": "ProyectoGT/filigranas-ide" }).to_string();
        let seen: RefCell<Vec<String>> = RefCell::new(Vec::new());
        let gh = |args: &[&str]| {
            seen.borrow_mut().push(args.join(" "));
            Ok(raw.clone())
        };
        let canonical = fetch_canonical_name(&gh, "bilalgates/filigranas-ide");
        assert_eq!(canonical.as_deref(), Some("ProyectoGT/filigranas-ide"));
        let cmd = seen.borrow()[0].clone();
        assert!(cmd.contains("repo view"));
        assert!(cmd.contains("bilalgates/filigranas-ide"));
        assert!(cmd.contains("nameWithOwner"));

        // Observación fallida o ilegible: desconocido explícito, sin inventar.
        assert_eq!(fetch_canonical_name(&gh_returning("no es json".into()), "o/r"), None);
        let failing = |_args: &[&str]| -> Result<String, ApiError> {
            Err(classify_cli_error("HTTP 404: Not Found"))
        };
        assert_eq!(fetch_canonical_name(&failing, "o/r"), None);
    }

    /// Verificación real en modo solo lectura contra el repositorio del propio
    /// proyecto con la sesión activa de `gh`: alias canónico (`gh repo view`),
    /// listado completo y detalle de la primera issue. Nunca realiza
    /// mutaciones ni consume cuota de IA.
    #[test]
    #[ignore]
    fn real_github_issues_read_only() {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let slug = super::super::github_pr::repo_slug(repo).unwrap();
        let gh = |args: &[&str]| super::super::api::gh_checked(repo, args);

        let canonical = fetch_canonical_name(&gh, &slug);
        println!(
            "REPO_ALIAS: pedido={slug} canonico={}",
            canonical.as_deref().unwrap_or("<desconocido>")
        );

        let issues = fetch_issue_summaries(&gh, &slug, IssueStateFilter::All, 100).unwrap();
        println!("ISSUES_REAL: repo={slug} count={}", issues.len());
        for i in issues.iter().take(5) {
            println!("  #{} [{}] {} ({})", i.number, i.state, i.title, i.url);
        }
        // Este repositorio tiene issues reales: un listado vacío sería un
        // defecto de parsing, no un estado legítimo que declarar.
        assert!(!issues.is_empty());
        for i in &issues {
            assert!(!i.id.is_empty());
            assert!(i.number > 0);
            assert!(matches!(i.state.as_str(), "OPEN" | "CLOSED"));
            assert!(i.url.contains("/issues/"));
        }

        let first = &issues[0];
        let detail = fetch_issue_detail(&gh, &slug, first.number).unwrap();
        println!("DETAIL_REAL: #{} id={} titulo={}", detail.number, detail.id, detail.title);
        assert_eq!(detail.id, first.id);
        assert_eq!(detail.number, first.number);
        assert_eq!(detail.title, first.title);
    }
}
