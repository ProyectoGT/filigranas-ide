//! Mutaciones de issues de GitHub (RF-18 / LAR-07, Refs #172 #175 #170):
//! CREAR (`issues_create`) y ACTUALIZAR (`issues_update`) issues del
//! repositorio del proyecto con la autenticación y el cliente `gh` existentes
//! (`api::gh_checked`, `github_pr::repo_slug`) y la lectura estricta de
//! `github_issues`.
//!
//! Cada mutación sigue la política de aprobación existente (`approval`): un
//! comando `issues_review_*` valida la petición contra el estado remoto y
//! prepara una revisión ligada a la intención concreta (repositorio, campos
//! y, en actualizaciones, Node ID y `updatedAt` observados); el comando de
//! ejecución reconstruye la intención con el estado actual y la consume una
//! sola vez. La huella que se teclea es el SHA-256 de esa intención.
//!
//! Sin reintentos automáticos: ante un fallo no definitivo se reconcilia
//! leyendo GitHub y, si no se puede acreditar el efecto, el resultado es
//! `uncertain`, nunca un éxito. Para no duplicar issues, la creación añade al
//! cuerpo un marcador HTML invisible derivado del contenido y busca ese
//! marcador entre las issues recientes antes de crear y tras un fallo. Tras
//! cada mutación se vuelve a leer la issue para acreditar ID y estado.
//!
//! Sin UI, sin almacenamiento propio: la vinculación a tarea/sesión/rama
//! queda para la siguiente unidad.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

use super::api::ApiError;
use super::github_issues::{self as issues, GhExec, IssueDetail};
use crate::approval::{Proof, Review};
use crate::{err, workspace::project_path, AppState, CmdResult};

/// Límite de GitHub para el título de una issue.
const MAX_TITLE: usize = 256;
/// GitHub admite 65 536 caracteres; se reserva margen para el marcador.
const MAX_BODY: usize = 65_000;
/// Límite de GitHub para el nombre de una etiqueta.
const MAX_LABEL: usize = 50;
const MAX_LABELS: usize = 20;
/// Issues recientes (orden de creación descendente) donde se busca el marcador.
const RECONCILE_WINDOW: &str = "50";
const MARKER_PREFIX: &str = "<!-- filigranas-issue:";

/// Una sola mutación de issues a la vez en el proceso: evita que un doble
/// envío cree dos issues antes de que la primera sea visible.
static MUTATION_GATE: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssueCreateInput {
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub labels: Vec<String>,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct IssueUpdateInput {
    pub number: u64,
    pub title: Option<String>,
    pub body: Option<String>,
    /// `open` (reabrir) o `closed` (cerrar).
    pub state: Option<String>,
    /// Solo al cerrar: `completed` (por defecto) o `not_planned`.
    pub state_reason: Option<String>,
    #[serde(default)]
    pub add_labels: Vec<String>,
    #[serde(default)]
    pub remove_labels: Vec<String>,
}

/// Resultado verificable de una mutación. `confirmed` solo es verdadero cuando
/// una lectura posterior de GitHub acreditó el efecto pedido.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssueMutationResult {
    pub project: String,
    pub repository: String,
    /// `create` o `update`.
    pub action: String,
    /// `created`, `already_existed` (la misma issue ya existía; no se creó
    /// otra), `reconciled` (hubo un error pero la lectura acredita el efecto),
    /// `updated` o `uncertain` (no se pudo acreditar; consulta antes de repetir).
    pub outcome: String,
    pub confirmed: bool,
    pub number: Option<u64>,
    pub url: Option<String>,
    /// Issue leída tras la mutación (Node ID, estado, campos).
    pub issue: Option<IssueDetail>,
    pub error: Option<String>,
    pub error_kind: Option<String>,
    pub observed_at: i64,
}

/// Intención validada de crear una issue; es lo que liga la aprobación.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreatePlan {
    repository: String,
    title: String,
    body: String,
    labels: Vec<String>,
    marker: String,
}

/// Intención validada de actualizar una issue frente a su estado observado.
/// Solo contiene los cambios efectivos (los que difieren del estado actual).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdatePlan {
    repository: String,
    number: u64,
    node_id: String,
    observed_updated_at: String,
    title: Option<String>,
    body: Option<String>,
    state: Option<String>,
    state_reason: Option<String>,
    add_labels: Vec<String>,
    remove_labels: Vec<String>,
}

fn clean_title(raw: &str) -> Result<String, String> {
    let title = raw.trim();
    if title.is_empty() {
        return Err("el título de la issue no puede estar vacío".into());
    }
    if title.contains(['\n', '\r']) {
        return Err("el título de la issue no puede tener saltos de línea".into());
    }
    if title.chars().count() > MAX_TITLE {
        return Err(format!("el título de la issue supera {MAX_TITLE} caracteres"));
    }
    Ok(title.into())
}

fn normalize_body(raw: &str) -> String {
    raw.replace("\r\n", "\n").trim_end().to_string()
}

fn clean_body(raw: &str) -> Result<String, String> {
    if raw.chars().count() > MAX_BODY {
        return Err(format!("la descripción de la issue supera {MAX_BODY} caracteres"));
    }
    if raw.contains(MARKER_PREFIX) {
        return Err("la descripción contiene un marcador reservado de Filigranas".into());
    }
    Ok(normalize_body(raw))
}

/// Etiquetas sin vacíos ni comas (`gh` separa `--label` por comas), sin
/// duplicados (GitHub no distingue mayúsculas) y en orden canónico.
fn clean_labels(raw: &[String]) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = Vec::new();
    for label in raw {
        let label = label.trim();
        if label.is_empty() {
            return Err("las etiquetas no pueden estar vacías".into());
        }
        if label.contains(',') || label.contains(['\n', '\r']) {
            return Err(format!("etiqueta no válida: «{label}»"));
        }
        if label.chars().count() > MAX_LABEL {
            return Err(format!("la etiqueta «{label}» supera {MAX_LABEL} caracteres"));
        }
        if !out.iter().any(|l| l.eq_ignore_ascii_case(label)) {
            out.push(label.into());
        }
    }
    if out.len() > MAX_LABELS {
        return Err(format!("como máximo {MAX_LABELS} etiquetas por operación"));
    }
    out.sort_by_key(|l| l.to_ascii_lowercase());
    Ok(out)
}

fn has_label(labels: &[String], name: &str) -> bool {
    labels.iter().any(|l| l.eq_ignore_ascii_case(name))
}

/// Estado pedido (`OPEN`/`CLOSED`) y motivo de cierre (`completed`/`not_planned`).
fn target_state(state: Option<&str>, reason: Option<&str>) -> Result<(Option<String>, Option<String>), String> {
    let reason_only_closing = || Err("stateReason solo se admite al cerrar (state: closed)".to_string());
    match (state, reason) {
        (None, None) => Ok((None, None)),
        (None, Some(_)) | (Some("open"), Some(_)) => reason_only_closing(),
        (Some("open"), None) => Ok((Some("OPEN".into()), None)),
        (Some("closed"), None) => Ok((Some("CLOSED".into()), Some("completed".into()))),
        (Some("closed"), Some(r @ ("completed" | "not_planned"))) => Ok((Some("CLOSED".into()), Some(r.into()))),
        (Some("closed"), Some(r)) => Err(format!("motivo de cierre no válido: {r}. Usa completed o not_planned")),
        (Some(s), _) => Err(format!("acción de estado no válida: {s}. Usa open o closed")),
    }
}

fn hex_sha256(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// Huella de la intención: es el código que la persona teclea al aprobar.
fn intent_code(intent: &Value) -> String {
    hex_sha256(&intent.to_string())
}

/// Valida la petición de creación y deriva su marcador de deduplicación del
/// contenido: la misma issue pedida dos veces produce el mismo marcador.
pub(crate) fn plan_create(slug: &str, input: &IssueCreateInput) -> Result<CreatePlan, String> {
    let title = clean_title(&input.title)?;
    let body = clean_body(&input.body)?;
    let labels = clean_labels(&input.labels)?;
    // La identidad de las etiquetas ignora mayúsculas, como has_label y GitHub.
    let label_keys: Vec<String> = labels.iter().map(|l| l.to_ascii_lowercase()).collect();
    let key = hex_sha256(&json!([slug.to_ascii_lowercase(), title, body, label_keys]).to_string());
    let marker = format!("{MARKER_PREFIX}{} -->", &key[..16]);
    Ok(CreatePlan { repository: slug.into(), title, body, labels, marker })
}

/// Descripción de una issue sin el marcador invisible de Filigranas.
pub(crate) fn body_without_marker(body: &str) -> String {
    match existing_marker(body) {
        Some(marker) => normalize_body(&body.replace(marker, "")),
        None => normalize_body(body),
    }
}

/// Crea la issue esperando su turno si hay otra operación de issues en curso.
pub(crate) fn create_waiting(gh: &GhExec<'_>, plan: &CreatePlan) -> Result<IssueMutationResult, String> {
    let _gate = MUTATION_GATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    execute_create(gh, plan)
}

/// Cierra una issue como completada, esperando su turno. Si ya estaba cerrada no hace nada.
pub(crate) fn close_waiting(gh: &GhExec<'_>, slug: &str, number: u64) -> Result<(), String> {
    let _gate = MUTATION_GATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let current = super::api::into_cmd(issues::fetch_issue_detail(gh, slug, number))?;
    if current.state == "CLOSED" { return Ok(()); }
    let input = IssueUpdateInput { number, state: Some("closed".into()), state_reason: Some("completed".into()), ..Default::default() };
    let out = execute_update(gh, &plan_update(slug, &input, &current)?)?;
    if out.confirmed { Ok(()) } else { Err(out.error.unwrap_or_else(|| "GitHub no ha confirmado el cierre".into())) }
}

/// Marcador de deduplicación presente en el cuerpo de una issue creada aquí.
fn existing_marker(body: &str) -> Option<&str> {
    let start = body.find(MARKER_PREFIX)?;
    let len = body[start..].find("-->")? + 3;
    Some(&body[start..start + len])
}

/// Cuerpo nuevo de una actualización: conserva el marcador de la issue (la
/// persona puede devolver el cuerpo leído, con su marcador, o uno sin él).
fn updated_body(raw: &str, current: &IssueDetail) -> Result<String, String> {
    let marker = current.body.as_deref().and_then(existing_marker);
    let content = match marker {
        Some(m) => raw.replace(m, ""),
        None => raw.to_string(),
    };
    let content = clean_body(&content)?;
    Ok(match marker {
        Some(m) if content.is_empty() => m.to_string(),
        Some(m) => format!("{content}\n\n{m}"),
        None => content,
    })
}

fn submitted_body(plan: &CreatePlan) -> String {
    if plan.body.is_empty() {
        plan.marker.clone()
    } else {
        format!("{}\n\n{}", plan.body, plan.marker)
    }
}

/// Valida la petición de actualización contra la issue observada y conserva
/// solo los cambios efectivos; una petición sin efecto se rechaza.
pub(crate) fn plan_update(slug: &str, input: &IssueUpdateInput, current: &IssueDetail) -> Result<UpdatePlan, String> {
    if input.number == 0 || current.number != input.number {
        return Err("número de issue no válido".into());
    }
    let title = input.title.as_deref().map(clean_title).transpose()?;
    let body = input.body.as_deref().map(|b| updated_body(b, current)).transpose()?;
    let add = clean_labels(&input.add_labels)?;
    let remove = clean_labels(&input.remove_labels)?;
    if let Some(dup) = add.iter().find(|l| has_label(&remove, l)) {
        return Err(format!("la etiqueta «{dup}» no puede añadirse y quitarse a la vez"));
    }
    let (state, state_reason) = target_state(input.state.as_deref(), input.state_reason.as_deref())?;
    if title.is_none() && body.is_none() && state.is_none() && add.is_empty() && remove.is_empty() {
        return Err("indica al menos un cambio para la issue".into());
    }

    let title = title.filter(|t| *t != current.title);
    let body = body.filter(|b| *b != normalize_body(current.body.as_deref().unwrap_or("")));
    let add_labels: Vec<String> = add.into_iter().filter(|l| !has_label(&current.labels, l)).collect();
    let remove_labels: Vec<String> = remove.into_iter().filter(|l| has_label(&current.labels, l)).collect();
    let (state, state_reason) = match state.as_deref() {
        Some(s) if s == current.state => {
            let current_reason = current.state_reason.as_deref().map(str::to_ascii_lowercase);
            if s == "CLOSED" && state_reason.is_some() && current_reason.is_some() && state_reason != current_reason {
                return Err("la issue ya está cerrada con otro motivo; reábrela antes de cambiarlo".into());
            }
            (None, None)
        }
        _ => (state, state_reason),
    };
    if title.is_none() && body.is_none() && state.is_none() && add_labels.is_empty() && remove_labels.is_empty() {
        return Err(format!("la issue #{} ya está como se pide; no hay cambios que aplicar", current.number));
    }
    Ok(UpdatePlan {
        repository: slug.into(),
        number: current.number,
        node_id: current.id.clone(),
        observed_updated_at: current.updated_at.clone(),
        title,
        body,
        state,
        state_reason,
        add_labels,
        remove_labels,
    })
}

pub(crate) fn describe_create(plan: &CreatePlan) -> String {
    let labels = if plan.labels.is_empty() { "sin etiquetas".into() } else { plan.labels.join(", ") };
    format!("Crear issue en {}: «{}» · {labels}", plan.repository, plan.title)
}

fn describe_update(plan: &UpdatePlan) -> String {
    let mut changes = Vec::new();
    if let Some(t) = &plan.title {
        changes.push(format!("título → «{t}»"));
    }
    if plan.body.is_some() {
        changes.push("descripción".into());
    }
    match (plan.state.as_deref(), plan.state_reason.as_deref()) {
        (Some("CLOSED"), reason) => changes.push(format!("cerrar ({})", reason.unwrap_or("completed"))),
        (Some(_), _) => changes.push("reabrir".into()),
        _ => {}
    }
    if !plan.add_labels.is_empty() {
        changes.push(format!("+{}", plan.add_labels.join(", +")));
    }
    if !plan.remove_labels.is_empty() {
        changes.push(format!("-{}", plan.remove_labels.join(", -")));
    }
    format!("Actualizar issue #{} en {}: {}", plan.number, plan.repository, changes.join(" · "))
}

fn result(slug: &str, action: &str, outcome: &str, confirmed: bool) -> IssueMutationResult {
    IssueMutationResult {
        project: String::new(),
        repository: slug.into(),
        action: action.into(),
        outcome: outcome.into(),
        confirmed,
        number: None,
        url: None,
        issue: None,
        error: None,
        error_kind: None,
        observed_at: issues::now_ts(),
    }
}

fn with_error(mut r: IssueMutationResult, e: &ApiError) -> IssueMutationResult {
    r.error = Some(e.user_message());
    r.error_kind = Some(issues::error_kind_id(&e.kind).into());
    r
}

fn with_issue(mut r: IssueMutationResult, issue: IssueDetail) -> IssueMutationResult {
    r.number = Some(issue.number);
    r.url = Some(issue.url.clone());
    r.issue = Some(issue);
    r
}

/// Número de issue en la URL que imprime `gh issue create`.
fn issue_number_from_output(out: &str) -> Option<u64> {
    out.lines().rev().find_map(|line| {
        let (_, tail) = line.trim().rsplit_once("/issues/")?;
        tail.split(['?', '#', '/']).next()?.parse().ok().filter(|n| *n > 0)
    })
}

/// Busca entre las issues recientes la que lleva el marcador de esta intención.
fn find_by_marker(gh: &GhExec<'_>, slug: &str, marker: &str) -> Result<Option<IssueDetail>, ApiError> {
    let raw = gh(&["issue", "list", "--repo", slug, "--state", "all", "--limit", RECONCILE_WINDOW, "--json", "number,body"])?;
    let v: Value = serde_json::from_str(&raw)
        .map_err(|_| issues::invalid_response("GitHub devolvió un listado de issues no válido"))?;
    let items = v.as_array().ok_or_else(|| issues::invalid_response("GitHub devolvió un listado de issues no válido"))?;
    let found = items
        .iter()
        .find(|i| i["body"].as_str().is_some_and(|b| b.contains(marker)))
        .and_then(|i| i["number"].as_u64());
    found.map(|n| issues::fetch_issue_detail(gh, slug, n)).transpose()
}

fn created_matches(plan: &CreatePlan, issue: &IssueDetail) -> bool {
    issue.title == plan.title
        && issue.body.as_deref().is_some_and(|b| normalize_body(b) == submitted_body(plan))
        && plan.labels.iter().all(|l| has_label(&issue.labels, l))
}

fn checked_create_result(plan: &CreatePlan, issue: IssueDetail, outcome: &str) -> IssueMutationResult {
    let confirmed = created_matches(plan, &issue);
    let outcome = if outcome == "reconciled" && !confirmed { "uncertain" } else { outcome };
    let mut r = with_issue(result(&plan.repository, "create", outcome, confirmed), issue);
    if !confirmed {
        r.error = Some("la issue encontrada no coincide con lo aprobado; revísala antes de repetir".into());
    }
    r
}

/// Crea la issue sin duplicarla y sin reintentos automáticos.
pub(crate) fn execute_create(gh: &GhExec<'_>, plan: &CreatePlan) -> Result<IssueMutationResult, String> {
    let slug = plan.repository.as_str();
    // Sin poder comprobar si ya existe no se crea nada: crear a ciegas podría duplicarla.
    let existing = find_by_marker(gh, slug, &plan.marker).map_err(|e| {
        format!("no se pudo comprobar si la issue ya existía; no se creó nada: {}", e.user_message())
    })?;
    if let Some(issue) = existing {
        return Ok(checked_create_result(plan, issue, "already_existed"));
    }

    let body = submitted_body(plan);
    let mut args = vec!["issue", "create", "--repo", slug, "--title", plan.title.as_str(), "--body", body.as_str()];
    for label in &plan.labels {
        args.extend(["--label", label.as_str()]);
    }
    match gh(&args) {
        Ok(out) => {
            let Some(number) = issue_number_from_output(&out) else {
                // GitHub respondió sin una URL reconocible: se acredita por el marcador.
                return Ok(match find_by_marker(gh, slug, &plan.marker) {
                    Ok(Some(issue)) => checked_create_result(plan, issue, "created"),
                    Ok(None) => {
                        let mut r = result(slug, "create", "uncertain", false);
                        r.error = Some("GitHub no devolvió la URL de la issue y no se encontró al consultar; revisa antes de repetir".into());
                        r
                    }
                    Err(e) => with_error(result(slug, "create", "uncertain", false), &e),
                });
            };
            let url = out.lines().rev().find(|l| l.contains("/issues/")).map(|l| l.trim().to_string());
            Ok(match issues::fetch_issue_detail(gh, slug, number) {
                Ok(issue) => checked_create_result(plan, issue, "created"),
                Err(e) => {
                    // Creada según GitHub, pero sin lectura que lo acredite.
                    let mut r = with_error(result(slug, "create", "created", false), &e);
                    r.number = Some(number);
                    r.url = url;
                    r
                }
            })
        }
        Err(create_err) => match find_by_marker(gh, slug, &plan.marker) {
            Ok(Some(issue)) => Ok(with_error(checked_create_result(plan, issue, "reconciled"), &create_err)),
            Ok(None) if create_err.is_definitive_rejection() => Err(create_err.user_message()),
            Ok(None) | Err(_) => Ok(with_error(result(slug, "create", "uncertain", false), &create_err)),
        },
    }
}

fn update_applied(plan: &UpdatePlan, issue: &IssueDetail) -> bool {
    issue.id == plan.node_id
        && plan.title.as_ref().is_none_or(|t| issue.title == *t)
        && plan.body.as_ref().is_none_or(|b| normalize_body(issue.body.as_deref().unwrap_or("")) == *b)
        && plan.state.as_ref().is_none_or(|s| issue.state == *s)
        && plan.state_reason.as_ref().is_none_or(|r| {
            issue.state_reason.as_deref().is_some_and(|got| got.eq_ignore_ascii_case(r))
        })
        && plan.add_labels.iter().all(|l| has_label(&issue.labels, l))
        && !plan.remove_labels.iter().any(|l| has_label(&issue.labels, l))
}

/// Aplica los cambios en orden (campos, luego estado), sin reintentos, y
/// acredita el resultado con una lectura posterior.
pub(crate) fn execute_update(gh: &GhExec<'_>, plan: &UpdatePlan) -> Result<IssueMutationResult, String> {
    let slug = plan.repository.as_str();
    let num = plan.number.to_string();
    let mut steps: Vec<Vec<&str>> = Vec::new();
    if plan.title.is_some() || plan.body.is_some() || !plan.add_labels.is_empty() || !plan.remove_labels.is_empty() {
        let mut edit = vec!["issue", "edit", num.as_str(), "--repo", slug];
        if let Some(t) = &plan.title {
            edit.extend(["--title", t.as_str()]);
        }
        if let Some(b) = &plan.body {
            edit.extend(["--body", b.as_str()]);
        }
        for l in &plan.add_labels {
            edit.extend(["--add-label", l.as_str()]);
        }
        for l in &plan.remove_labels {
            edit.extend(["--remove-label", l.as_str()]);
        }
        steps.push(edit);
    }
    match (plan.state.as_deref(), plan.state_reason.as_deref()) {
        (Some("CLOSED"), reason) => {
            let reason = if reason == Some("not_planned") { "not planned" } else { "completed" };
            steps.push(vec!["issue", "close", num.as_str(), "--repo", slug, "--reason", reason]);
        }
        (Some(_), _) => steps.push(vec!["issue", "reopen", num.as_str(), "--repo", slug]),
        _ => {}
    }

    let mut failure: Option<(usize, ApiError)> = None;
    for (i, step) in steps.iter().enumerate() {
        if let Err(e) = gh(step) {
            failure = Some((i, e));
            break;
        }
    }
    // Un rechazo definitivo en el primer paso no tuvo efecto remoto.
    let nothing_applied = failure.as_ref().is_some_and(|(i, e)| *i == 0 && e.is_definitive_rejection());

    match issues::fetch_issue_detail(gh, slug, plan.number) {
        Ok(issue) if update_applied(plan, &issue) => {
            let outcome = if failure.is_some() { "reconciled" } else { "updated" };
            let r = with_issue(result(slug, "update", outcome, true), issue);
            Ok(match &failure {
                Some((_, e)) => with_error(r, e),
                None => r,
            })
        }
        _ if nothing_applied => Err(failure.map(|(_, e)| e.user_message()).unwrap_or_default()),
        Ok(issue) => {
            let r = with_issue(result(slug, "update", "uncertain", false), issue);
            Ok(match &failure {
                Some((_, e)) => with_error(r, e),
                None => {
                    let mut r = r;
                    r.error = Some("GitHub aceptó los cambios, pero la lectura posterior no los refleja; revisa antes de repetir".into());
                    r
                }
            })
        }
        Err(read_err) => {
            let e = failure.map(|(_, e)| e).unwrap_or(read_err);
            let mut r = with_error(result(slug, "update", "uncertain", false), &e);
            r.number = Some(plan.number);
            Ok(r)
        }
    }
}

/// Lee la issue a actualizar (rechaza PRs y números ajenos) y planifica.
fn observe_and_plan_update(gh: &GhExec<'_>, slug: &str, input: &IssueUpdateInput) -> Result<UpdatePlan, String> {
    if input.number == 0 {
        return Err("número de issue no válido".into());
    }
    let current = super::api::into_cmd(issues::fetch_issue_detail(gh, slug, input.number))?;
    plan_update(slug, input, &current)
}

pub(crate) fn review(state: &AppState, intent: Value, message: String) -> CmdResult<Review> {
    let code = intent_code(&intent);
    state.approvals.prepare(intent, message, &code)
}

/// Prepara la aprobación para crear una issue (no muta nada).
#[tauri::command]
pub async fn issues_review_create(app: AppHandle, project: String, input: IssueCreateInput) -> CmdResult<Review> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let slug = super::github_pr::repo_slug(std::path::Path::new(&dir_str))?;
        let plan = plan_create(&slug, &input)?;
        let message = describe_create(&plan);
        review(&state, json!(["issue_create", dir_str, plan]), message)
    })
    .await
    .map_err(err)?
}

/// Crea la issue aprobada y acredita el resultado con una lectura posterior.
#[tauri::command]
pub async fn issues_create(app: AppHandle, project: String, input: IssueCreateInput, proof: Proof) -> CmdResult<IssueMutationResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let _gate = MUTATION_GATE.try_lock().map_err(|_| "ya hay una operación de issues en curso")?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = std::path::Path::new(&dir_str);
        let slug = super::github_pr::repo_slug(dir)?;
        let plan = plan_create(&slug, &input)?;
        state.approvals.consume(json!(["issue_create", dir_str, plan]), &proof)?;
        let gh = |args: &[&str]| super::api::gh_checked(dir, args);
        let mut out = execute_create(&gh, &plan)?;
        out.project = project;
        let _ = app.emit("project-changed", ());
        Ok(out)
    })
    .await
    .map_err(err)?
}

/// Prepara la aprobación para actualizar una issue frente a su estado actual.
#[tauri::command]
pub async fn issues_review_update(app: AppHandle, project: String, input: IssueUpdateInput) -> CmdResult<Review> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = std::path::Path::new(&dir_str);
        let slug = super::github_pr::repo_slug(dir)?;
        let gh = |args: &[&str]| super::api::gh_checked(dir, args);
        let plan = observe_and_plan_update(&gh, &slug, &input)?;
        let message = describe_update(&plan);
        review(&state, json!(["issue_update", dir_str, plan]), message)
    })
    .await
    .map_err(err)?
}

/// Actualiza la issue aprobada; si cambió desde la revisión la aprobación no vale.
#[tauri::command]
pub async fn issues_update(app: AppHandle, project: String, input: IssueUpdateInput, proof: Proof) -> CmdResult<IssueMutationResult> {
    tauri::async_runtime::spawn_blocking(move || {
        let _gate = MUTATION_GATE.try_lock().map_err(|_| "ya hay una operación de issues en curso")?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = std::path::Path::new(&dir_str);
        let slug = super::github_pr::repo_slug(dir)?;
        let gh = |args: &[&str]| super::api::gh_checked(dir, args);
        // Se replanifica con el estado actual: si la issue cambió, la intención
        // ya no coincide con la aprobada y `consume` la rechaza.
        let plan = observe_and_plan_update(&gh, &slug, &input)?;
        state.approvals.consume(json!(["issue_update", dir_str, plan]), &proof)?;
        let mut out = execute_update(&gh, &plan)?;
        out.project = project;
        let _ = app.emit("project-changed", ());
        Ok(out)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::collections::VecDeque;

    use super::super::api::classify_cli_error;
    use super::*;
    use crate::approval::Approvals;

    const SLUG: &str = "proyectogt/filigranas-ide";

    /// Transporte `gh` controlado: responde en orden y registra los argumentos
    /// exactos; una llamada no prevista es un fallo de la prueba.
    struct Script {
        replies: RefCell<VecDeque<Result<String, ApiError>>>,
        calls: RefCell<Vec<Vec<String>>>,
    }

    impl Script {
        fn new(replies: Vec<Result<String, &str>>) -> Self {
            let replies = replies.into_iter().map(|r| r.map_err(classify_cli_error)).collect();
            Self { replies: RefCell::new(replies), calls: RefCell::new(Vec::new()) }
        }
        fn gh(&self) -> impl Fn(&[&str]) -> Result<String, ApiError> + '_ {
            move |args| {
                self.calls.borrow_mut().push(args.iter().map(|s| s.to_string()).collect());
                self.replies.borrow_mut().pop_front().expect("llamada a gh no prevista")
            }
        }
        fn calls(&self) -> Vec<Vec<String>> {
            self.calls.borrow().clone()
        }
        fn verbs(&self) -> Vec<String> {
            self.calls().iter().map(|c| format!("{} {}", c[0], c[1])).collect()
        }
    }

    /// Payload con la forma real de `gh issue view --json` (Node ID textual).
    fn view(number: u64, title: &str, body: &str, state: &str, reason: Option<&str>, labels: &[&str], updated: &str) -> String {
        let closed = if state == "CLOSED" { json!("2026-12-15T11:00:00Z") } else { Value::Null };
        json!({
            "id": format!("I_kwDOVvsjHc8AAAABmvF{number:03}"),
            "number": number,
            "title": title,
            "state": state,
            "stateReason": reason.unwrap_or(""),
            "body": body,
            "url": format!("https://github.com/ProyectoGT/filigranas-ide/issues/{number}"),
            "author": {"login": "BilalGates"},
            "labels": labels.iter().map(|l| json!({"id": "LA_x", "name": l, "color": "ededed", "description": ""})).collect::<Vec<_>>(),
            "milestone": null,
            "comments": [],
            "createdAt": "2026-12-15T10:00:00Z",
            "updatedAt": updated,
            "closedAt": closed,
        })
        .to_string()
    }

    fn listing(entries: &[(u64, &str)]) -> String {
        json!(entries.iter().map(|(n, b)| json!({"number": n, "body": b})).collect::<Vec<_>>()).to_string()
    }

    fn create_input() -> IssueCreateInput {
        IssueCreateInput {
            title: "  Fallo al publicar  ".into(),
            body: "Pasos:\r\n1. Publicar\r\n".into(),
            labels: vec!["bug".into(), "Delivery".into(), "BUG".into()],
        }
    }

    fn current(state: &str, reason: Option<&str>, labels: &[&str]) -> IssueDetail {
        let v: Value = serde_json::from_str(&view(42, "Título", "Cuerpo", state, reason, labels, "2026-12-15T10:30:00Z")).unwrap();
        let mut d = IssueDetail {
            id: v["id"].as_str().unwrap().into(),
            number: 42,
            title: "Título".into(),
            state: state.into(),
            state_reason: reason.map(str::to_string),
            url: v["url"].as_str().unwrap().into(),
            author: Some("BilalGates".into()),
            body: Some("Cuerpo".into()),
            labels: labels.iter().map(|l| l.to_string()).collect(),
            milestone: None,
            comments_count: 0,
            created_at: "2026-12-15T10:00:00Z".into(),
            updated_at: "2026-12-15T10:30:00Z".into(),
            closed_at: None,
        };
        d.closed_at = (state == "CLOSED").then(|| "2026-12-15T11:00:00Z".into());
        d
    }

    #[test]
    fn create_inputs_are_validated_and_canonicalized() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        assert_eq!(plan.title, "Fallo al publicar");
        assert_eq!(plan.body, "Pasos:\n1. Publicar");
        assert_eq!(plan.labels, vec!["bug", "Delivery"]);
        assert!(plan.marker.starts_with(MARKER_PREFIX) && plan.marker.ends_with(" -->"));
        // Mismo contenido → mismo marcador (deduplicación); otro contenido → otro.
        assert_eq!(plan_create(SLUG, &create_input()).unwrap().marker, plan.marker);
        let other = IssueCreateInput { title: "Otro".into(), ..create_input() };
        assert_ne!(plan_create(SLUG, &other).unwrap().marker, plan.marker);

        let bad = |input: IssueCreateInput| plan_create(SLUG, &input).unwrap_err();
        assert!(bad(IssueCreateInput { title: "   ".into(), ..Default::default() }).contains("vacío"));
        assert!(bad(IssueCreateInput { title: "a\nb".into(), ..Default::default() }).contains("saltos"));
        assert!(bad(IssueCreateInput { title: "x".repeat(257), ..Default::default() }).contains("256"));
        assert!(bad(IssueCreateInput { title: "t".into(), labels: vec!["a,b".into()], ..Default::default() }).contains("etiqueta"));
        assert!(bad(IssueCreateInput { title: "t".into(), labels: vec![" ".into()], ..Default::default() }).contains("vacías"));
        assert!(bad(IssueCreateInput { title: "t".into(), body: format!("{MARKER_PREFIX}x -->"), ..Default::default() }).contains("reservado"));
        let many = (0..21).map(|i| format!("l{i}")).collect();
        assert!(bad(IssueCreateInput { title: "t".into(), labels: many, ..Default::default() }).contains("20"));
    }

    #[test]
    fn create_runs_exact_gh_call_and_verifies_by_reading_back() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let body = submitted_body(&plan);
        let s = Script::new(vec![
            Ok(listing(&[(41, "otra issue")])),
            Ok("https://github.com/ProyectoGT/filigranas-ide/issues/43\n".into()),
            Ok(view(43, "Fallo al publicar", &body, "OPEN", None, &["bug", "Delivery"], "2026-12-15T12:00:00Z")),
        ]);
        let r = execute_create(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed, r.number), ("created", true, Some(43)));
        let issue = r.issue.unwrap();
        assert_eq!(issue.id, "I_kwDOVvsjHc8AAAABmvF043");
        assert_eq!(issue.state, "OPEN");
        assert_eq!(
            s.calls()[1],
            vec!["issue", "create", "--repo", SLUG, "--title", "Fallo al publicar", "--body", body.as_str(), "--label", "bug", "--label", "Delivery"]
        );
        assert_eq!(s.calls()[0], vec!["issue", "list", "--repo", SLUG, "--state", "all", "--limit", "50", "--json", "number,body"]);
        assert_eq!(s.verbs(), vec!["issue list", "issue create", "issue view"]);
    }

    #[test]
    fn repeated_create_returns_existing_issue_without_duplicating() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let body = submitted_body(&plan);
        let s = Script::new(vec![
            Ok(listing(&[(43, &body), (41, "otra")])),
            Ok(view(43, "Fallo al publicar", &body, "OPEN", None, &["bug", "Delivery"], "2026-12-15T12:00:00Z")),
        ]);
        let r = execute_create(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed, r.number), ("already_existed", true, Some(43)));
        assert!(!s.verbs().contains(&"issue create".to_string()));
    }

    #[test]
    fn repeated_create_with_different_label_case_does_not_duplicate() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let body = submitted_body(&plan);
        let input = IssueCreateInput { labels: vec!["BUG".into(), "delivery".into()], ..create_input() };
        let retry = plan_create(SLUG, &input).unwrap();
        let script = Script::new(vec![
            Ok(listing(&[(43, &body)])),
            Ok(view(43, &plan.title, &body, "OPEN", None, &["bug", "Delivery"], "2026-12-15T12:00:00Z")),
        ]);
        let transport = script.gh();
        let result = execute_create(&|args| {
            assert_ne!(&args[..2], &["issue", "create"], "cambiar mayúsculas de etiquetas no autoriza duplicar");
            transport(args)
        }, &retry).unwrap();
        assert_eq!((result.outcome.as_str(), result.confirmed), ("already_existed", true));
        assert_eq!(script.verbs(), vec!["issue list", "issue view"]);
    }

    #[test]
    fn create_never_confirms_a_marker_with_different_approved_content() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let changed_body = format!("Contenido cambiado\n\n{}", plan.marker);
        let detail = view(43, &plan.title, &changed_body, "OPEN", None, &["bug", "Delivery"], "2026-12-15T12:00:00Z");
        // El marcador conserva la identidad para deduplicar, pero no acredita el cuerpo.
        for (replies, outcome) in [
            (vec![Ok(listing(&[(43, &changed_body)])), Ok(detail.clone())], "already_existed"),
            (vec![Ok(listing(&[])), Ok("https://github.com/ProyectoGT/filigranas-ide/issues/43\n".into()), Ok(detail.clone())], "created"),
            (vec![Ok(listing(&[])), Ok(String::new()), Ok(listing(&[(43, &changed_body)])), Ok(detail.clone())], "created"),
            (vec![Ok(listing(&[])), Err("HTTP 502: Bad Gateway"), Ok(listing(&[(43, &changed_body)])), Ok(detail.clone())], "uncertain"),
        ] {
            let script = Script::new(replies);
            let result = execute_create(&script.gh(), &plan).unwrap();
            assert!(!result.confirmed, "no debe confirmar contenido diferente: {result:?}");
            assert_eq!(result.outcome, outcome);
            assert_eq!(result.number, Some(43));
            assert!(result.error.is_some());
            assert!(script.verbs().iter().filter(|v| *v == "issue create").count() <= 1);
        }
    }

    #[test]
    fn create_is_not_attempted_when_duplicates_cannot_be_checked() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let s = Script::new(vec![Err("Post \"https://api.github.com/graphql\": dial tcp: lookup api.github.com: no such host")]);
        let e = execute_create(&s.gh(), &plan).unwrap_err();
        assert!(e.contains("no se creó nada"), "{e}");
        assert_eq!(s.verbs(), vec!["issue list"]);
    }

    #[test]
    fn network_failure_on_create_is_reconciled_or_uncertain_never_retried() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let body = submitted_body(&plan);
        let timeout = "Post \"https://api.github.com/graphql\": net/http: request canceled (Client.Timeout exceeded)";

        // La issue sí llegó a crearse: la lectura lo acredita como reconciliada.
        let s = Script::new(vec![
            Ok(listing(&[])),
            Err(timeout),
            Ok(listing(&[(44, &body)])),
            Ok(view(44, "Fallo al publicar", &body, "OPEN", None, &["bug", "Delivery"], "2026-12-15T12:00:00Z")),
        ]);
        let r = execute_create(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed, r.number), ("reconciled", true, Some(44)));
        assert_eq!(r.error_kind.as_deref(), Some("network_or_timeout"));

        // No aparece: incierto, sin éxito y sin segundo `issue create`.
        let s = Script::new(vec![Ok(listing(&[])), Err(timeout), Ok(listing(&[]))]);
        let r = execute_create(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed, r.number), ("uncertain", false, None));
        assert!(r.error.unwrap().contains("Consulta el estado"));
        assert_eq!(s.verbs().iter().filter(|v| *v == "issue create").count(), 1);

        // Tampoco se puede consultar después: sigue siendo incierto.
        let s = Script::new(vec![Ok(listing(&[])), Err("HTTP 502: Bad Gateway"), Err(timeout)]);
        let r = execute_create(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed), ("uncertain", false));
        assert_eq!(r.error_kind.as_deref(), Some("server_error"));
    }

    #[test]
    fn definitive_rejection_on_create_is_an_error() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let s = Script::new(vec![
            Ok(listing(&[])),
            Err("could not add label: 'Delivery' not found"),
            Ok(listing(&[])),
        ]);
        let e = execute_create(&s.gh(), &plan).unwrap_err();
        assert!(e.starts_with("github_not_found"), "{e}");
        let s = Script::new(vec![Ok(listing(&[])), Err("HTTP 401: Bad credentials (https://api.github.com/graphql)"), Ok(listing(&[]))]);
        assert!(execute_create(&s.gh(), &plan).unwrap_err().starts_with("github_auth_required"));
    }

    #[test]
    fn created_but_unreadable_is_reported_unconfirmed() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let s = Script::new(vec![
            Ok(listing(&[])),
            Ok("https://github.com/ProyectoGT/filigranas-ide/issues/45\n".into()),
            Err("Get \"https://api.github.com/graphql\": context deadline exceeded (Client.Timeout exceeded)"),
        ]);
        let r = execute_create(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed, r.number), ("created", false, Some(45)));
        assert_eq!(r.url.as_deref(), Some("https://github.com/ProyectoGT/filigranas-ide/issues/45"));
        assert!(r.issue.is_none());
    }

    #[test]
    fn update_plan_keeps_only_effective_changes_and_validates_action() {
        let cur = current("OPEN", None, &["bug"]);
        let input = IssueUpdateInput {
            number: 42,
            title: Some("Título".into()),
            body: Some("Nuevo cuerpo".into()),
            state: Some("closed".into()),
            state_reason: Some("not_planned".into()),
            add_labels: vec!["BUG".into(), "wontfix".into()],
            remove_labels: vec!["triage".into()],
        };
        let plan = plan_update(SLUG, &input, &cur).unwrap();
        assert_eq!(plan.title, None);
        assert_eq!(plan.body.as_deref(), Some("Nuevo cuerpo"));
        assert_eq!((plan.state.as_deref(), plan.state_reason.as_deref()), (Some("CLOSED"), Some("not_planned")));
        assert_eq!(plan.add_labels, vec!["wontfix"]);
        assert!(plan.remove_labels.is_empty());
        assert_eq!(plan.node_id, cur.id);
        assert_eq!(plan.observed_updated_at, cur.updated_at);

        let err = |input: IssueUpdateInput, cur: &IssueDetail| plan_update(SLUG, &input, cur).unwrap_err();
        let base = || IssueUpdateInput { number: 42, ..Default::default() };
        assert!(err(base(), &cur).contains("al menos un cambio"));
        assert!(err(IssueUpdateInput { state: Some("open".into()), ..base() }, &cur).contains("ya está como se pide"));
        assert!(err(IssueUpdateInput { state: Some("merged".into()), ..base() }, &cur).contains("open o closed"));
        assert!(err(IssueUpdateInput { state: Some("closed".into()), state_reason: Some("duplicate".into()), ..base() }, &cur).contains("motivo"));
        assert!(err(IssueUpdateInput { state_reason: Some("completed".into()), ..base() }, &cur).contains("solo se admite"));
        assert!(err(IssueUpdateInput { add_labels: vec!["x".into()], remove_labels: vec!["X".into()], ..base() }, &cur).contains("a la vez"));
        assert!(err(IssueUpdateInput { number: 7, title: Some("t".into()), ..base() }, &cur).contains("número"));
        assert!(err(IssueUpdateInput { title: Some(" ".into()), ..base() }, &cur).contains("vacío"));
        let closed = current("CLOSED", Some("COMPLETED"), &[]);
        assert!(err(IssueUpdateInput { state: Some("closed".into()), state_reason: Some("not_planned".into()), ..base() }, &closed).contains("reábrela"));
        assert!(err(IssueUpdateInput { state: Some("closed".into()), ..base() }, &closed).contains("ya está como se pide"));
    }

    #[test]
    fn update_keeps_the_dedup_marker_of_issues_created_here() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let mut cur = current("OPEN", None, &[]);
        cur.body = Some(submitted_body(&plan));
        let expect = format!("Otro cuerpo\n\n{}", plan.marker);
        for raw in ["Otro cuerpo".to_string(), format!("Otro cuerpo\n\n{}", plan.marker)] {
            let input = IssueUpdateInput { number: 42, body: Some(raw), ..Default::default() };
            assert_eq!(plan_update(SLUG, &input, &cur).unwrap().body.as_deref(), Some(expect.as_str()));
        }
        // Devolver el cuerpo leído sin cambios no es un cambio.
        let input = IssueUpdateInput { number: 42, body: cur.body.clone(), ..Default::default() };
        assert!(plan_update(SLUG, &input, &cur).unwrap_err().contains("ya está como se pide"));
        // Un marcador ajeno sigue siendo reservado.
        let input = IssueUpdateInput { number: 42, body: Some(format!("{MARKER_PREFIX}0000 -->")), ..Default::default() };
        assert!(plan_update(SLUG, &input, &cur).unwrap_err().contains("reservado"));
    }

    #[test]
    fn update_runs_edit_then_close_and_verifies_by_reading_back() {
        let cur = current("OPEN", None, &["bug", "triage"]);
        let input = IssueUpdateInput {
            number: 42,
            title: Some("Nuevo título".into()),
            state: Some("closed".into()),
            state_reason: Some("not_planned".into()),
            add_labels: vec!["wontfix".into()],
            remove_labels: vec!["triage".into()],
            ..Default::default()
        };
        let plan = plan_update(SLUG, &input, &cur).unwrap();
        let s = Script::new(vec![
            Ok("https://github.com/ProyectoGT/filigranas-ide/issues/42\n".into()),
            Ok(String::new()),
            Ok(view(42, "Nuevo título", "Cuerpo", "CLOSED", Some("NOT_PLANNED"), &["bug", "wontfix"], "2026-12-15T12:00:00Z")),
        ]);
        let r = execute_update(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed, r.number), ("updated", true, Some(42)));
        assert_eq!(r.issue.as_ref().unwrap().state, "CLOSED");
        assert_eq!(
            s.calls()[0],
            vec!["issue", "edit", "42", "--repo", SLUG, "--title", "Nuevo título", "--add-label", "wontfix", "--remove-label", "triage"]
        );
        assert_eq!(s.calls()[1], vec!["issue", "close", "42", "--repo", SLUG, "--reason", "not planned"]);

        let reopen = plan_update(SLUG, &IssueUpdateInput { number: 42, state: Some("open".into()), ..Default::default() }, &current("CLOSED", Some("COMPLETED"), &[])).unwrap();
        let s = Script::new(vec![Ok(String::new()), Ok(view(42, "Título", "Cuerpo", "OPEN", Some("REOPENED"), &[], "2026-12-15T12:00:00Z"))]);
        let r = execute_update(&s.gh(), &reopen).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed), ("updated", true));
        assert_eq!(s.calls()[0], vec!["issue", "reopen", "42", "--repo", SLUG]);
    }

    #[test]
    fn update_failures_are_rejected_reconciled_or_uncertain() {
        let cur = current("OPEN", None, &[]);
        let input = IssueUpdateInput { number: 42, title: Some("Nuevo".into()), state: Some("closed".into()), ..Default::default() };
        let plan = plan_update(SLUG, &input, &cur).unwrap();
        let unchanged = view(42, "Título", "Cuerpo", "OPEN", None, &[], "2026-12-15T10:30:00Z");

        // Rechazo definitivo en el primer paso: error, nada aplicado.
        let s = Script::new(vec![Err("HTTP 403: Resource not accessible by integration"), Ok(unchanged.clone())]);
        assert!(execute_update(&s.gh(), &plan).unwrap_err().starts_with("github_permission_denied"));
        assert_eq!(s.verbs(), vec!["issue edit", "issue view"]);

        // Fallo de red en el cierre pero GitHub sí lo aplicó: reconciliado.
        let s = Script::new(vec![
            Ok(String::new()),
            Err("Post \"https://api.github.com/graphql\": read tcp: connection reset by peer"),
            Ok(view(42, "Nuevo", "Cuerpo", "CLOSED", Some("COMPLETED"), &[], "2026-12-15T12:00:00Z")),
        ]);
        let r = execute_update(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed), ("reconciled", true));

        // Título aplicado, cierre rechazado: parcial ⇒ incierto con la issue observada.
        let s = Script::new(vec![
            Ok(String::new()),
            Err("HTTP 403: Resource not accessible by integration"),
            Ok(view(42, "Nuevo", "Cuerpo", "OPEN", None, &[], "2026-12-15T12:00:00Z")),
        ]);
        let r = execute_update(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed), ("uncertain", false));
        assert_eq!(r.issue.unwrap().title, "Nuevo");
        assert_eq!(r.error_kind.as_deref(), Some("permission_denied"));

        // Sin lectura posterior posible: incierto, sin éxito ni reintento.
        let s = Script::new(vec![Err("HTTP 502: Bad Gateway"), Err("HTTP 502: Bad Gateway")]);
        let r = execute_update(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed, r.number), ("uncertain", false, Some(42)));
        assert_eq!(s.verbs(), vec!["issue edit", "issue view"]);

        // Aceptado pero la lectura no lo refleja: incierto, no éxito.
        let s = Script::new(vec![Ok(String::new()), Ok(String::new()), Ok(unchanged)]);
        let r = execute_update(&s.gh(), &plan).unwrap();
        assert_eq!((r.outcome.as_str(), r.confirmed), ("uncertain", false));
    }

    #[test]
    fn update_rejects_pull_requests_and_missing_issues() {
        let pr = json!({"id": "PR_x", "number": 7, "title": "PR", "state": "OPEN", "url": "https://github.com/o/r/pull/7"}).to_string();
        let s = Script::new(vec![Ok(pr)]);
        let input = IssueUpdateInput { number: 7, title: Some("x".into()), ..Default::default() };
        assert!(observe_and_plan_update(&s.gh(), SLUG, &input).unwrap_err().contains("Pull Request"));
        let s = Script::new(vec![Err("GraphQL: Could not resolve to an issue or pull request with the number of 9999. (repository.issue)")]);
        let input = IssueUpdateInput { number: 9999, title: Some("x".into()), ..Default::default() };
        assert!(observe_and_plan_update(&s.gh(), SLUG, &input).is_err());
        let s = Script::new(vec![]);
        assert!(observe_and_plan_update(&s.gh(), SLUG, &IssueUpdateInput::default()).unwrap_err().contains("no válido"));
    }

    #[test]
    fn approval_is_bound_to_the_concrete_intent_and_observed_state() {
        let approvals = Approvals::default();
        let plan = plan_create(SLUG, &create_input()).unwrap();
        let intent = json!(["issue_create", "/p", plan]);
        let code = intent_code(&intent);
        let rev = serde_json::to_value(approvals.prepare(intent.clone(), String::new(), &code).unwrap()).unwrap();
        assert_eq!(rev["code"].as_str().unwrap(), &code[..12]);
        let proof = |typed: &str| serde_json::from_value::<Proof>(json!({"id": rev["id"], "typed": typed})).unwrap();
        // Otra intención (otro título) no consume la aprobación.
        let other = plan_create(SLUG, &IssueCreateInput { title: "Otro".into(), ..create_input() }).unwrap();
        assert!(approvals.consume(json!(["issue_create", "/p", other]), &proof(&code[..12])).is_err());

        // Actualización: si la issue cambió (otro updatedAt) la intención difiere.
        let cur = current("OPEN", None, &[]);
        let input = IssueUpdateInput { number: 42, state: Some("closed".into()), ..Default::default() };
        let plan = plan_update(SLUG, &input, &cur).unwrap();
        let intent = json!(["issue_update", "/p", plan]);
        let code = intent_code(&intent);
        let rev = serde_json::to_value(approvals.prepare(intent, String::new(), &code).unwrap()).unwrap();
        let mut changed = cur.clone();
        changed.updated_at = "2026-12-15T10:45:00Z".into();
        let stale = plan_update(SLUG, &input, &changed).unwrap();
        let proof = serde_json::from_value::<Proof>(json!({"id": rev["id"], "typed": &code[..12]})).unwrap();
        assert!(approvals.consume(json!(["issue_update", "/p", stale]), &proof).unwrap_err().contains("cambió"));
        let plan = plan_update(SLUG, &input, &cur).unwrap();
        let rev = serde_json::to_value(approvals.prepare(json!(["issue_update", "/p", &plan]), String::new(), &code).unwrap()).unwrap();
        let proof = serde_json::from_value::<Proof>(json!({"id": rev["id"], "typed": &code[..12]})).unwrap();
        approvals.consume(json!(["issue_update", "/p", plan]), &proof).unwrap();
    }

    #[test]
    fn review_messages_describe_the_concrete_change() {
        let plan = plan_create(SLUG, &create_input()).unwrap();
        assert_eq!(describe_create(&plan), format!("Crear issue en {SLUG}: «Fallo al publicar» · bug, Delivery"));
        let cur = current("OPEN", None, &["triage"]);
        let input = IssueUpdateInput {
            number: 42,
            title: Some("Nuevo".into()),
            state: Some("closed".into()),
            add_labels: vec!["bug".into()],
            remove_labels: vec!["triage".into()],
            ..Default::default()
        };
        assert_eq!(
            describe_update(&plan_update(SLUG, &input, &cur).unwrap()),
            format!("Actualizar issue #42 en {SLUG}: título → «Nuevo» · cerrar (completed) · +bug · -triage")
        );
    }

    #[test]
    fn issue_number_is_parsed_from_gh_output() {
        assert_eq!(issue_number_from_output("\nCreating issue in o/r\n\nhttps://github.com/o/r/issues/176\n"), Some(176));
        assert_eq!(issue_number_from_output("https://github.com/o/r/pull/3"), None);
        assert_eq!(issue_number_from_output(""), None);
    }
}
