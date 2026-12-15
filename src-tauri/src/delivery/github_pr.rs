//! Gestión completa de Pull Requests, revisiones, hilos inline, checks y logs
//! de GitHub sin acoplamiento a la rama en checkout (`HEAD`).

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::approval::{Proof, Review};
use crate::git::git;
use crate::github::Publication;
use crate::pr;
use crate::{err, workspace::project_path, AppState, CmdResult};

fn now_ts() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64
}

pub(crate) fn repo_slug(repo: &Path) -> CmdResult<String> {
    let fetch = pr::value(repo, &["remote", "get-url", "origin"])
        .map_err(|_| "el repositorio no tiene remoto origin")?;
    let slug = pr::repository(&fetch).ok_or("origin no apunta a un repositorio de github.com")?;
    if let Ok(push) = pr::push_url(repo, "origin") {
        if pr::repository(&push).as_deref() != Some(slug.as_str()) {
            return Err("origin usa repositorios distintos para lectura y publicación".into());
        }
    }
    Ok(slug)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckRunItem {
    pub name: String,
    pub status: String,
    pub conclusion: Option<String>,
    pub workflow: Option<String>,
    pub url: Option<String>,
    pub job_id: Option<u64>,
    pub run_id: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PullSummary {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: String,
    pub is_draft: bool,
    pub branch: String,
    pub base: String,
    pub head_oid: String,
    pub author: String,
    pub updated_at: String,
    pub merged_at: Option<String>,
    pub merge_commit_oid: Option<String>,
    pub review_decision: Option<String>,
    pub merge_state: String,
    pub checks_passed: u32,
    pub checks_failed: u32,
    pub checks_pending: u32,
    pub checks_state: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RepoPulls {
    pub repository: Option<String>,
    pub authenticated: bool,
    pub error: Option<String>,
    pub fetched_at: i64,
    pub pulls: Vec<PullSummary>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PullFile {
    pub path: String,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PullCommit {
    pub oid: String,
    pub short_oid: String,
    pub headline: String,
    pub author: String,
    pub committed_at: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PullComment {
    pub id: String,
    pub author: String,
    pub body: String,
    pub created_at: String,
    pub kind: String,
    pub state: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReviewThreadComment {
    pub id: String,
    pub database_id: Option<u64>,
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReviewThread {
    pub id: String,
    pub path: String,
    pub line: Option<u32>,
    pub is_resolved: bool,
    pub is_outdated: bool,
    pub comments: Vec<ReviewThreadComment>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergeSettings {
    pub allow_merge: bool,
    pub allow_squash: bool,
    pub allow_rebase: bool,
    pub delete_branch_on_merge: bool,
    pub default_branch: String,
    pub can_push: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PullDetail {
    pub repository: String,
    pub number: u64,
    pub title: String,
    pub body: String,
    pub url: String,
    pub state: String,
    pub is_draft: bool,
    pub branch: String,
    pub base: String,
    pub head_oid: String,
    pub author: String,
    pub created_at: String,
    pub updated_at: String,
    pub merged_at: Option<String>,
    pub merge_commit_oid: Option<String>,
    pub mergeable: String,
    pub merge_state: String,
    pub review_decision: Option<String>,
    pub requested_reviewers: Vec<String>,
    pub checks: Vec<CheckRunItem>,
    pub checks_passed: u32,
    pub checks_failed: u32,
    pub checks_pending: u32,
    pub checks_state: String,
    pub files: Vec<PullFile>,
    pub commits: Vec<PullCommit>,
    pub comments: Vec<PullComment>,
    pub review_threads: Vec<ReviewThread>,
    pub merge_settings: MergeSettings,
    /// Indica si hacer merge sobre esta rama destino dispara un workflow de release.
    pub triggers_release: bool,
    /// Relación de la rama local homónima respecto al `headRefOid` de la PR.
    pub local_ahead: u32,
    pub local_behind: u32,
    pub local_exists: bool,
    /// `false` cuando el `headRefOid` no está disponible en el clon local:
    /// la divergencia es desconocida, nunca cero.
    pub local_divergence_known: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CheckLog {
    pub content: String,
    pub truncated: bool,
    pub untrusted: bool,
}

/// Divergencia de la rama local homónima respecto al `headRefOid` de la PR.
/// `known` indica si `ahead`/`behind` se calcularon de verdad sobre el SHA
/// exacto; cuando el SHA no está disponible localmente la divergencia es
/// desconocida y no se inventan ceros (LAR-11 / CA-04).
pub(crate) struct LocalDivergence {
    pub exists: bool,
    pub ahead: u32,
    pub behind: u32,
    pub known: bool,
}

pub(crate) fn local_divergence(dir: &Path, branch: &str, head_oid: &str) -> LocalDivergence {
    if branch.is_empty()
        || git(dir, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_err()
    {
        return LocalDivergence { exists: false, ahead: 0, behind: 0, known: false };
    }
    if head_oid.is_empty() || git(dir, &["cat-file", "-e", &format!("{head_oid}^{{commit}}")]).is_err() {
        // El SHA de la PR no está disponible en el clon local (hace falta fetch):
        // la divergencia es desconocida, nunca cero.
        return LocalDivergence { exists: true, ahead: 0, behind: 0, known: false };
    }
    let Some(out) = git(dir, &["rev-list", "--left-right", "--count", &format!("{head_oid}...refs/heads/{branch}")])
        .ok()
        .map(|b| String::from_utf8_lossy(&b).trim().to_string())
    else {
        return LocalDivergence { exists: true, ahead: 0, behind: 0, known: false };
    };
    let mut parts = out.split_whitespace().map(|n| n.parse::<u32>().unwrap_or(0));
    let behind = parts.next().unwrap_or(0);
    let ahead = parts.next().unwrap_or(0);
    LocalDivergence { exists: true, ahead, behind, known: true }
}

/// Extrae `run_id` y `job_id` desde una URL de GitHub Actions
/// (`https://github.com/o/r/actions/runs/12345/job/67890`).
pub(crate) fn parse_actions_ids(url: &str) -> (Option<u64>, Option<u64>) {
    let mut run_id = None;
    let mut job_id = None;
    let parts: Vec<&str> = url.split('/').collect();
    for win in parts.windows(2) {
        if win[0] == "runs" && run_id.is_none() {
            run_id = win[1].split(['?', '#']).next().and_then(|s| s.parse().ok());
        } else if (win[0] == "job" || win[0] == "jobs") && job_id.is_none() {
            job_id = win[1].split(['?', '#']).next().and_then(|s| s.parse().ok());
        }
    }
    (run_id, job_id)
}

pub(crate) fn parse_checks(rollup: &Value) -> (Vec<CheckRunItem>, u32, u32, u32, String) {
    let mut items = Vec::new();
    let (mut passed, mut failed, mut pending) = (0u32, 0u32, 0u32);
    for c in rollup.as_array().into_iter().flatten() {
        let name = c["name"]
            .as_str()
            .or_else(|| c["context"].as_str())
            .unwrap_or("comprobación")
            .to_string();
        let status = c["status"]
            .as_str()
            .or_else(|| c["state"].as_str())
            .unwrap_or("UNKNOWN")
            .to_string();
        let conclusion = c["conclusion"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| c["state"].as_str().filter(|s| matches!(*s, "SUCCESS" | "FAILURE" | "ERROR")))
            .map(str::to_string);
        let workflow = c["workflowName"].as_str().filter(|s| !s.is_empty()).map(str::to_string);
        let url = c["detailsUrl"]
            .as_str()
            .or_else(|| c["targetUrl"].as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let (run_id, job_id) = url.as_deref().map(parse_actions_ids).unwrap_or((None, None));
        let verdict = conclusion.as_deref().unwrap_or(status.as_str());
        match verdict {
            "SUCCESS" | "NEUTRAL" | "SKIPPED" => passed += 1,
            "FAILURE" | "ERROR" | "CANCELLED" | "TIMED_OUT" | "ACTION_REQUIRED" | "STALE" | "STARTUP_FAILURE" => failed += 1,
            _ => pending += 1,
        }
        items.push(CheckRunItem { name, status, conclusion, workflow, url, job_id, run_id });
    }
    let state = if failed > 0 {
        "failure"
    } else if pending > 0 {
        "pending"
    } else if passed > 0 {
        "success"
    } else {
        "unknown"
    }
    .to_string();
    (items, passed, failed, pending, state)
}

pub(crate) fn parse_pull_summary(v: &Value) -> Option<PullSummary> {
    let number = v["number"].as_u64().filter(|n| *n > 0)?;
    let (_, passed, failed, pending, checks_state) = parse_checks(&v["statusCheckRollup"]);
    Some(PullSummary {
        number,
        title: v["title"].as_str().unwrap_or("").to_string(),
        url: v["url"].as_str().unwrap_or("").to_string(),
        state: v["state"].as_str().unwrap_or("OPEN").to_string(),
        is_draft: v["isDraft"].as_bool().unwrap_or(false),
        branch: v["headRefName"].as_str().unwrap_or("").to_string(),
        base: v["baseRefName"].as_str().unwrap_or("").to_string(),
        head_oid: v["headRefOid"].as_str().unwrap_or("").to_string(),
        author: v["author"]["login"].as_str().unwrap_or("").to_string(),
        updated_at: v["updatedAt"].as_str().unwrap_or("").to_string(),
        merged_at: v["mergedAt"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
        merge_commit_oid: v["mergeCommit"]["oid"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
        review_decision: v["reviewDecision"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
        merge_state: v["mergeStateStatus"].as_str().unwrap_or("UNKNOWN").to_string(),
        checks_passed: passed,
        checks_failed: failed,
        checks_pending: pending,
        checks_state,
    })
}

/// Redacta patrones obvios de credenciales/tokens en logs externos de CI.
pub(crate) fn redact_log(input: &str, max_bytes: usize) -> (String, bool) {
    let truncated = input.len() > max_bytes;
    let slice = if truncated {
        // Conserva el final del log donde suele estar el error real.
        let mut start = input.len().saturating_sub(max_bytes);
        while !input.is_char_boundary(start) && start < input.len() {
            start += 1;
        }
        &input[start..]
    } else {
        input
    };
    let mut out = String::with_capacity(slice.len());
    for line in slice.lines() {
        let has_token = crate::diag::line_has_secret(line);
        if has_token {
            out.push_str("[línea redactada por seguridad]\n");
        } else {
            out.push_str(line);
            out.push('\n');
        }
    }
    (out, truncated)
}

fn fetch_review_threads(repo: &Path, slug: &str, number: u64) -> Vec<ReviewThread> {
    let Some((owner, name)) = slug.split_once('/') else { return Vec::new() };
    let query = r#"query($owner:String!,$name:String!,$num:Int!){
      repository(owner:$owner,name:$name){
        pullRequest(number:$num){
          reviewThreads(first:50){
            nodes{
              id path line isResolved isOutdated
              comments(first:20){
                nodes{ id databaseId body createdAt author{ login } }
              }
            }
          }
        }
      }
    }"#;
    let num_str = number.to_string();
    let Ok(raw) = pr::run(
        repo,
        "gh",
        &[
            "api",
            "graphql",
            "-f",
            &format!("query={query}"),
            "-f",
            &format!("owner={owner}"),
            "-f",
            &format!("name={name}"),
            "-F",
            &format!("num={num_str}"),
        ],
    ) else {
        return Vec::new();
    };
    let Ok(v) = serde_json::from_str::<Value>(&raw) else { return Vec::new() };
    let nodes = v["data"]["repository"]["pullRequest"]["reviewThreads"]["nodes"].as_array();
    let mut out = Vec::new();
    for node in nodes.into_iter().flatten() {
        let comments = node["comments"]["nodes"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|c| ReviewThreadComment {
                id: c["id"].as_str().unwrap_or("").to_string(),
                database_id: c["databaseId"].as_u64(),
                author: c["author"]["login"].as_str().unwrap_or("desconocido").to_string(),
                body: c["body"].as_str().unwrap_or("").to_string(),
                created_at: c["createdAt"].as_str().unwrap_or("").to_string(),
            })
            .collect();
        out.push(ReviewThread {
            id: node["id"].as_str().unwrap_or("").to_string(),
            path: node["path"].as_str().unwrap_or("").to_string(),
            line: node["line"].as_u64().and_then(|n| u32::try_from(n).ok()),
            is_resolved: node["isResolved"].as_bool().unwrap_or(false),
            is_outdated: node["isOutdated"].as_bool().unwrap_or(false),
            comments,
        });
    }
    out
}

fn fetch_merge_settings(repo: &Path, slug: &str) -> MergeSettings {
    let fallback_default = crate::git::default_branch_info(repo).0;
    let Ok(raw) = pr::run(repo, "gh", &["api", &format!("repos/{slug}")]) else {
        return MergeSettings {
            allow_merge: true,
            allow_squash: true,
            allow_rebase: true,
            delete_branch_on_merge: false,
            default_branch: fallback_default,
            can_push: true,
        };
    };
    let Ok(v) = serde_json::from_str::<Value>(&raw) else {
        return MergeSettings {
            allow_merge: true,
            allow_squash: true,
            allow_rebase: true,
            delete_branch_on_merge: false,
            default_branch: fallback_default,
            can_push: true,
        };
    };
    MergeSettings {
        allow_merge: v["allow_merge_commit"].as_bool().unwrap_or(true),
        allow_squash: v["allow_squash_merge"].as_bool().unwrap_or(true),
        allow_rebase: v["allow_rebase_merge"].as_bool().unwrap_or(true),
        delete_branch_on_merge: v["delete_branch_on_merge"].as_bool().unwrap_or(false),
        default_branch: v["default_branch"].as_str().unwrap_or(&fallback_default).to_string(),
        can_push: v["permissions"]["push"].as_bool().unwrap_or(true)
            || v["permissions"]["admin"].as_bool().unwrap_or(false)
            || v["permissions"]["maintain"].as_bool().unwrap_or(false),
    }
}

/// Errores de `gh` que significan que falta la sesión o que ya no es válida.
fn auth_error(message: &str) -> bool {
    message.contains("gh auth login") || message.contains("not logged into")
        || message.contains("HTTP 401") || message.contains("Bad credentials")
}


/// Destino de un log de CI: exactamente un job o una ejecución.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LogTarget {
    Job(u64),
    Run(u64),
}

pub(crate) const MAX_COMMENT_CHARS: usize = 65_536;
pub(crate) const RERUN_MAX_PER_WINDOW: usize = 3;
pub(crate) const RERUN_PROJECT_MAX_PER_WINDOW: usize = 10;
pub(crate) const RERUN_WINDOW_SECS: i64 = 15 * 60;
pub(crate) const RERUN_MIN_SPACING_SECS: i64 = 30;

pub(crate) fn valid_pr_number(number: u64) -> CmdResult<u64> {
    if number == 0 || number > u64::from(u32::MAX) {
        return Err("número de Pull Request no válido".into());
    }
    Ok(number)
}

/// Identificadores de Actions y de comentarios: positivos y representables como `i64`.
fn valid_github_id(id: u64, what: &str) -> CmdResult<u64> {
    if id == 0 || id > i64::MAX as u64 {
        return Err(format!("{what} no válido"));
    }
    Ok(id)
}

pub(crate) fn log_target(job_id: Option<u64>, run_id: Option<u64>) -> CmdResult<LogTarget> {
    match (job_id, run_id) {
        (Some(j), None) => Ok(LogTarget::Job(valid_github_id(j, "jobId")?)),
        (None, Some(r)) => Ok(LogTarget::Run(valid_github_id(r, "runId")?)),
        (Some(_), Some(_)) => Err("indica solo jobId o runId para consultar el log de CI, no ambos".into()),
        (None, None) => Err("se necesita jobId o runId para consultar el log de CI".into()),
    }
}

pub(crate) fn valid_comment_body(body: &str) -> CmdResult<String> {
    let body = body.trim();
    if body.is_empty() {
        return Err("el comentario no puede estar vacío".into());
    }
    if body.chars().count() > MAX_COMMENT_CHARS {
        return Err(format!("el comentario supera {MAX_COMMENT_CHARS} caracteres"));
    }
    Ok(body.to_string())
}

fn valid_login(login: &str) -> bool {
    (1..=39).contains(&login.len())
        && login.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !login.starts_with('-')
        && !login.ends_with('-')
}

fn valid_team_slug(slug: &str) -> bool {
    (1..=100).contains(&slug.len())
        && slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        && !slug.starts_with('-')
}

/// Revisores como logins (`ana`) o equipos (`org/equipo`), sin opciones ni listas incrustadas.
pub(crate) fn valid_reviewers(reviewers: Vec<String>) -> CmdResult<Vec<String>> {
    let clean: Vec<String> = reviewers.into_iter().map(|r| r.trim().trim_start_matches('@').to_string()).filter(|r| !r.is_empty()).collect();
    if clean.is_empty() {
        return Err("indica al menos un revisor".into());
    }
    if clean.len() > 15 {
        return Err("como mucho 15 revisores por petición".into());
    }
    for r in &clean {
        let ok = match r.split_once('/') {
            Some((org, team)) => valid_login(org) && valid_team_slug(team),
            None => valid_login(r),
        };
        if !ok {
            return Err(format!("revisor no válido: «{r}»"));
        }
    }
    Ok(clean)
}

/// Reejecuciones admitidas por proyecto en la ventana: `(run_id, instante)`.
#[derive(Default)]
pub(crate) struct RerunLedger {
    by_project: std::collections::HashMap<String, Vec<(u64, i64)>>,
}

impl RerunLedger {
    /// Admite y registra una reejecución, o explica qué límite la impide.
    fn admit(&mut self, project: &str, run_id: u64, now: i64) -> CmdResult<()> {
        let entries = self.by_project.entry(project.to_string()).or_default();
        entries.retain(|&(_, at)| now - at < RERUN_WINDOW_SECS);
        let last = entries.iter().filter(|(rid, _)| *rid == run_id).map(|&(_, at)| at).max();
        if let Some(last) = last {
            let wait = RERUN_MIN_SPACING_SECS - (now - last);
            if wait > 0 {
                return Err(format!("rerun_limit: espera {wait} s antes de volver a reejecutar esta ejecución"));
            }
        }
        if entries.iter().filter(|(rid, _)| *rid == run_id).count() >= RERUN_MAX_PER_WINDOW {
            return Err(format!("rerun_limit: esta ejecución ya se reejecutó {RERUN_MAX_PER_WINDOW} veces en {} min", RERUN_WINDOW_SECS / 60));
        }
        if entries.len() >= RERUN_PROJECT_MAX_PER_WINDOW {
            return Err(format!("rerun_limit: el proyecto alcanzó {RERUN_PROJECT_MAX_PER_WINDOW} reejecuciones en {} min", RERUN_WINDOW_SECS / 60));
        }
        entries.push((run_id, now));
        Ok(())
    }
}

fn rerun_ledger() -> &'static std::sync::Mutex<RerunLedger> {
    static LEDGER: std::sync::OnceLock<std::sync::Mutex<RerunLedger>> = std::sync::OnceLock::new();
    LEDGER.get_or_init(Default::default)
}

/// Reejecuta una ejecución de Actions tras validar el identificador, comprobar
/// que pertenece al repositorio del proyecto (`--repo` y URL), que ha terminado
/// y que quedan límites. El intento cuenta aunque `gh` falle después.
pub(crate) fn rerun_checks_with_policy(
    exec: &dyn Fn(&[&str]) -> CmdResult<String>,
    ledger: &std::sync::Mutex<RerunLedger>,
    project: &str,
    slug: &str,
    run_id: u64,
    failed_only: bool,
    now: i64,
) -> CmdResult<String> {
    let run_id = valid_github_id(run_id, "runId").map_err(|e| format!("rerun_invalid_run: {e}"))?;
    let rid = run_id.to_string();
    let raw = exec(&["run", "view", &rid, "--repo", slug, "--json", "databaseId,status,conclusion,url"])?;
    let v: Value = serde_json::from_str(&raw).map_err(|_| "rerun_run_mismatch: GitHub no devolvió la ejecución pedida")?;
    let url = v["url"].as_str().unwrap_or("").to_ascii_lowercase();
    let path = format!("/{}/actions/runs/{rid}", slug.to_ascii_lowercase());
    let same_repo = url.match_indices(&path).any(|(i, _)| matches!(url[i + path.len()..].chars().next(), None | Some('/' | '?' | '#')));
    if v["databaseId"].as_u64() != Some(run_id) || !same_repo {
        return Err(format!("rerun_run_mismatch: la ejecución {rid} no pertenece a {slug}"));
    }
    if v["status"].as_str() != Some("completed") {
        return Err(format!("rerun_run_active: la ejecución {rid} sigue en curso"));
    }
    if failed_only && matches!(v["conclusion"].as_str(), Some("success" | "skipped" | "neutral")) {
        return Err(format!("rerun_nothing_failed: la ejecución {rid} no tiene jobs fallidos"));
    }
    ledger.lock().map_err(err)?.admit(project, run_id, now)?;
    let mut args = vec!["run", "rerun", &rid, "--repo", slug];
    if failed_only {
        args.push("--failed");
    }
    Ok(exec(&args)?.trim().to_string())
}

/// `gh` con cooldown de rate-limit y errores clasificados y redactados.
fn gh(dir: &Path, args: &[&str]) -> CmdResult<String> {
    super::api::into_cmd(super::api::gh_checked(dir, args))
}

fn has_release_workflow(repo: &Path) -> bool {
    repo.join(".github/workflows/release.yml").exists() || repo.join(".github/workflows/release.yaml").exists()
}

/// Lista las PRs del repositorio en una sola llamada a `gh` para alimentar el
/// explorador de ramas y el resumen de Entrega.
#[tauri::command]
pub async fn pr_list_repo(app: AppHandle, project: String) -> CmdResult<RepoPulls> {
    crate::background_read(app, move |state| {
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = match repo_slug(dir) {
            Ok(s) => s,
            Err(e) => {
                // Un repositorio sin remoto de GitHub no dice nada de la sesión:
                // marcarlo como «sin conectar» pedía un inicio de sesión que no
                // cambiaba nada.
                return Ok(RepoPulls {
                    repository: None,
                    authenticated: crate::github_login::authenticated(),
                    error: Some(e),
                    fetched_at: now_ts(),
                    pulls: Vec::new(),
                });
            }
        };
        let fields = "number,title,url,state,isDraft,headRefName,baseRefName,headRefOid,mergeStateStatus,reviewDecision,author,updatedAt,mergedAt,mergeCommit,statusCheckRollup";
        match super::api::gh_checked(dir, &["pr", "list", "--repo", &slug, "--state", "all", "--limit", "40", "--json", fields]) {
            Ok(raw) => {
                let arr: Value = serde_json::from_str(&raw).map_err(|_| "GitHub devolvió un listado de PRs no válido")?;
                let pulls: Vec<PullSummary> = arr.as_array().into_iter().flatten().filter_map(parse_pull_summary).collect();
                if let Ok(conn) = state.db.lock() {
                    for p in &pulls {
                        let cached = crate::github::Pull {
                            number: p.number,
                            url: p.url.clone(),
                            state: p.state.clone(),
                            is_draft: p.is_draft,
                            branch: p.branch.clone(),
                            base: p.base.clone(),
                            head: p.head_oid.clone(),
                            checks: (p.checks_passed, p.checks_failed, p.checks_pending),
                            checks_state: p.checks_state.clone(),
                            checks_known: true,
                            review: p.review_decision.clone(),
                            merge_state: p.merge_state.clone(),
                            observed_at: now_ts(),
                        };
                        let _ = crate::github::remember(&conn, &dir_str, &slug, &cached);
                    }
                }
                Ok(RepoPulls {
                    repository: Some(slug),
                    authenticated: true,
                    error: None,
                    fetched_at: now_ts(),
                    pulls,
                })
            }
            Err(api_err) => {
                let auth_err = api_err.kind == super::api::ApiErrorKind::AuthRequired || auth_error(&api_err.message);
                Ok(RepoPulls {
                    repository: Some(slug),
                    authenticated: !auth_err,
                    error: Some(api_err.user_message()),
                    fetched_at: now_ts(),
                    pulls: Vec::new(),
                })
            }
        }
    })
    .await
}

/// Detalle completo de una PR concreta, independientemente de qué rama esté en checkout.
#[tauri::command]
pub async fn pr_detail(app: AppHandle, project: String, number: u64) -> CmdResult<PullDetail> {
    crate::background_read(app, move |state| {
        if number == 0 {
            return Err("número de Pull Request no válido".into());
        }
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num_str = number.to_string();
        let fields = "number,title,body,url,state,isDraft,headRefName,baseRefName,headRefOid,mergeable,mergeStateStatus,reviewDecision,author,createdAt,updatedAt,mergedAt,mergeCommit,commits,files,comments,reviews,reviewRequests,statusCheckRollup";
        let raw = super::api::into_cmd(super::api::gh_checked(dir, &["pr", "view", &num_str, "--repo", &slug, "--json", fields]))?;
        let v: Value = serde_json::from_str(&raw).map_err(|_| "GitHub devolvió un detalle de PR no válido")?;

        let (checks, passed, failed, pending, checks_state) = parse_checks(&v["statusCheckRollup"]);
        let files = v["files"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|f| {
                Some(PullFile {
                    path: f["path"].as_str()?.to_string(),
                    additions: f["additions"].as_u64().unwrap_or(0) as u32,
                    deletions: f["deletions"].as_u64().unwrap_or(0) as u32,
                })
            })
            .collect();
        let commits = v["commits"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| {
                let oid = c["oid"].as_str()?.to_string();
                let short_oid: String = oid.chars().take(7).collect();
                let author = c["authors"]
                    .as_array()
                    .and_then(|a| a.first())
                    .and_then(|a| a["login"].as_str().or_else(|| a["name"].as_str()))
                    .unwrap_or("")
                    .to_string();
                Some(PullCommit {
                    oid,
                    short_oid,
                    headline: c["messageHeadline"].as_str().unwrap_or("").to_string(),
                    author,
                    committed_at: c["committedDate"].as_str().unwrap_or("").to_string(),
                })
            })
            .collect();

        let mut comments = Vec::new();
        for c in v["comments"].as_array().into_iter().flatten() {
            comments.push(PullComment {
                id: c["id"].as_str().unwrap_or("").to_string(),
                author: c["author"]["login"].as_str().unwrap_or("").to_string(),
                body: c["body"].as_str().unwrap_or("").to_string(),
                created_at: c["createdAt"].as_str().unwrap_or("").to_string(),
                kind: "comment".into(),
                state: None,
            });
        }
        for r in v["reviews"].as_array().into_iter().flatten() {
            let body = r["body"].as_str().unwrap_or("").trim();
            let state = r["state"].as_str().map(str::to_string);
            if body.is_empty() && state.as_deref() == Some("COMMENTED") {
                continue;
            }
            comments.push(PullComment {
                id: r["id"].as_str().unwrap_or("").to_string(),
                author: r["author"]["login"].as_str().unwrap_or("").to_string(),
                body: body.to_string(),
                created_at: r["submittedAt"].as_str().unwrap_or("").to_string(),
                kind: "review".into(),
                state,
            });
        }
        comments.sort_by(|a, b| a.created_at.cmp(&b.created_at));

        let requested_reviewers = v["reviewRequests"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| r["login"].as_str().or_else(|| r["name"].as_str()).map(str::to_string))
            .collect();

        let branch = v["headRefName"].as_str().unwrap_or("").to_string();
        let base = v["baseRefName"].as_str().unwrap_or("").to_string();
        let head_oid = v["headRefOid"].as_str().unwrap_or("").to_string();

        let local = local_divergence(dir, &branch, &head_oid);

        let review_threads = fetch_review_threads(dir, &slug, number);
        let merge_settings = fetch_merge_settings(dir, &slug);
        let triggers_release = base == merge_settings.default_branch && has_release_workflow(dir);

        Ok(PullDetail {
            repository: slug,
            number,
            title: v["title"].as_str().unwrap_or("").to_string(),
            body: v["body"].as_str().unwrap_or("").to_string(),
            url: v["url"].as_str().unwrap_or("").to_string(),
            state: v["state"].as_str().unwrap_or("OPEN").to_string(),
            is_draft: v["isDraft"].as_bool().unwrap_or(false),
            branch,
            base,
            head_oid,
            author: v["author"]["login"].as_str().unwrap_or("").to_string(),
            created_at: v["createdAt"].as_str().unwrap_or("").to_string(),
            updated_at: v["updatedAt"].as_str().unwrap_or("").to_string(),
            merged_at: v["mergedAt"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
            merge_commit_oid: v["mergeCommit"]["oid"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
            mergeable: v["mergeable"].as_str().unwrap_or("UNKNOWN").to_string(),
            merge_state: v["mergeStateStatus"].as_str().unwrap_or("UNKNOWN").to_string(),
            review_decision: v["reviewDecision"].as_str().filter(|s| !s.is_empty()).map(str::to_string),
            requested_reviewers,
            checks,
            checks_passed: passed,
            checks_failed: failed,
            checks_pending: pending,
            checks_state,
            files,
            commits,
            comments,
            review_threads,
            merge_settings,
            triggers_release,
            local_ahead: local.ahead,
            local_behind: local.behind,
            local_exists: local.exists,
            local_divergence_known: local.known,
        })
    })
    .await
}

#[derive(Serialize)]
struct BranchPrPlan {
    repository: String,
    branch: String,
    base: String,
    head: String,
    title: String,
    body: String,
    draft: bool,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_review_create_for_branch(
    app: AppHandle,
    project: String,
    branch: String,
    base: String,
    title: String,
    body: String,
    draft: bool,
) -> CmdResult<Review> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let branch = crate::git::valid_ref(&branch)?.to_string();
        let base = crate::git::valid_ref(&base)?.to_string();
        if branch == base {
            return Err("la rama de origen y la rama base no pueden ser la misma".into());
        }
        let title = title.trim().to_string();
        if title.is_empty() {
            return Err("el título de la Pull Request no puede estar vacío".into());
        }
        let slug = repo_slug(dir)?;
        let head = pr::value(dir, &["rev-parse", "--verify", &format!("refs/heads/{branch}")])
            .or_else(|_| pr::value(dir, &["rev-parse", "--verify", &format!("refs/remotes/origin/{branch}")]))
            .map_err(|_| format!("no se encontró la rama «{branch}»"))?;
        let plan = BranchPrPlan { repository: slug.clone(), branch: branch.clone(), base: base.clone(), head: head.clone(), title, body, draft };
        state.approvals.prepare(
            ("pr_create_for_branch", &dir_str, &plan),
            format!("Crear PR en {slug}: {branch} → {base} · {}", &head[..head.len().min(7)]),
            &head,
        )
    })
    .await
    .map_err(err)?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pr_create_for_branch(
    app: AppHandle,
    project: String,
    branch: String,
    base: String,
    title: String,
    body: String,
    draft: bool,
    proof: Proof,
) -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.publication.try_lock().map_err(|_| "ya hay una operación de publicación en curso")?;
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let branch = crate::git::valid_ref(&branch)?.to_string();
        let base = crate::git::valid_ref(&base)?.to_string();
        let title = title.trim().to_string();
        let slug = repo_slug(dir)?;
        let has_local = pr::value(dir, &["rev-parse", "--verify", &format!("refs/heads/{branch}")]).ok();
        let head = has_local
            .clone()
            .or_else(|| pr::value(dir, &["rev-parse", "--verify", &format!("refs/remotes/origin/{branch}")]).ok())
            .ok_or_else(|| format!("no se encontró la rama «{branch}»"))?;
        let plan = BranchPrPlan {
            repository: slug.clone(),
            branch: branch.clone(),
            base: base.clone(),
            head: head.clone(),
            title: title.clone(),
            body: body.clone(),
            draft,
        };
        state.approvals.consume(("pr_create_for_branch", &dir_str, &plan), &proof)?;

        if has_local.is_some() {
            let push_url = pr::push_url(dir, "origin")?;
            let exec = |program: &str, args: &[&str]| pr::run(dir, program, args);
            pr::push_exact(&exec, &push_url, &head, &branch)?;
            let _ = pr::configure_tracking(dir, &branch, "origin", &branch, &head);
        }

        let mut set_pending = |pending: bool| -> CmdResult<()> {
            let conn = state.db.lock().map_err(err)?;
            let journal = Publication { project: &dir_str, repository: &slug, branch: &branch, base: &base, oid: &head };
            journal.set_pending(&conn, pending)
        };
        let gh_exec = |args: &[&str]| super::api::into_cmd(super::api::gh_checked(dir, args));
        let url = create_pr_with_reconcile(
            &gh_exec,
            &mut set_pending,
            &slug,
            &branch,
            &base,
            &title,
            &body,
            draft,
        )?;
        let mut reconciled = false;
        if let Ok(conn) = state.db.lock() {
            reconciled = crate::work::reconcile_pull(&conn, &dir_str, &branch, &head, &base, &url).unwrap_or(false);
        }
        if reconciled { crate::tasks::changed(&app); let _ = app.emit("sessions-changed", serde_json::json!({"project": dir_str})); }
        let _ = app.emit("project-changed", ());
        Ok(url)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_update(app: AppHandle, project: String, number: u64, title: Option<String>, body: Option<String>) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let number = valid_pr_number(number)?;
        if body.as_deref().is_some_and(|b| b.chars().count() > MAX_COMMENT_CHARS) {
            return Err(format!("la descripción supera {MAX_COMMENT_CHARS} caracteres"));
        }
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num = number.to_string();
        let mut args: Vec<String> = vec!["pr".into(), "edit".into(), num, "--repo".into(), slug];
        if let Some(t) = title.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            args.push("--title".into());
            args.push(t);
        }
        if let Some(b) = body {
            args.push("--body".into());
            args.push(b);
        }
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        gh(dir, &refs)?;
        let _ = app.emit("project-changed", ());
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_set_draft(app: AppHandle, project: String, number: u64, draft: bool) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let number = valid_pr_number(number)?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num = number.to_string();
        let mut args = vec!["pr", "ready", &num, "--repo", &slug];
        if draft {
            args.push("--undo");
        }
        gh(dir, &args)?;
        let _ = app.emit("project-changed", ());
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_comment(app: AppHandle, project: String, number: u64, body: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let number = valid_pr_number(number)?;
        let body = valid_comment_body(&body)?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num = number.to_string();
        gh(dir, &["pr", "comment", &num, "--repo", &slug, "--body", &body])?;
        let _ = app.emit("project-changed", ());
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_reply_thread(app: AppHandle, project: String, number: u64, comment_id: u64, body: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let number = valid_pr_number(number)?;
        let comment_id = valid_github_id(comment_id, "comentario")?;
        let body = valid_comment_body(&body).map_err(|e| e.replace("el comentario", "la respuesta"))?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let endpoint = format!("repos/{slug}/pulls/{number}/comments/{comment_id}/replies");
        gh(dir, &["api", "-X", "POST", &endpoint, "-f", &format!("body={body}")])?;
        let _ = app.emit("project-changed", ());
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_request_reviewers(app: AppHandle, project: String, number: u64, reviewers: Vec<String>) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let number = valid_pr_number(number)?;
        let clean = valid_reviewers(reviewers)?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num = number.to_string();
        let joined = clean.join(",");
        gh(dir, &["pr", "edit", &num, "--repo", &slug, "--add-reviewer", &joined])?;
        let _ = app.emit("project-changed", ());
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_set_state(app: AppHandle, project: String, number: u64, action: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let cmd = match action.as_str() {
            "close" => "close",
            "reopen" => "reopen",
            _ => return Err("acción no válida (usa close o reopen)".into()),
        };
        let number = valid_pr_number(number)?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num = number.to_string();
        gh(dir, &["pr", cmd, &num, "--repo", &slug])?;
        let _ = app.emit("project-changed", ());
        Ok(())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_rerun_checks(app: AppHandle, project: String, run_id: u64, failed_only: bool) -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let exec = |args: &[&str]| gh(dir, args);
        let out = rerun_checks_with_policy(&exec, rerun_ledger(), &dir_str, &slug, run_id, failed_only, now_ts())?;
        let _ = app.emit("project-changed", ());
        Ok(out)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_check_log(app: AppHandle, project: String, job_id: Option<u64>, run_id: Option<u64>) -> CmdResult<CheckLog> {
    crate::background_read(app, move |state| {
        let target = log_target(job_id, run_id)?;
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let raw = match target {
            LogTarget::Job(jid) => gh(dir, &["api", &format!("repos/{slug}/actions/jobs/{jid}/logs")])?,
            LogTarget::Run(rid) => gh(dir, &["run", "view", &rid.to_string(), "--repo", &slug, "--log-failed"])?,
        };
        let (content, truncated) = redact_log(&raw, 120 * 1024);
        Ok(CheckLog { content, truncated, untrusted: true })
    })
    .await
}

#[derive(Serialize)]
struct MergeByNumberPlan {
    repository: String,
    number: u64,
    head_oid: String,
    base: String,
    method: String,
}

fn validate_merge_method(method: &str) -> CmdResult<&'static str> {
    match method {
        "merge" => Ok("merge"),
        "squash" => Ok("squash"),
        "rebase" => Ok("rebase"),
        _ => Err("método de integración no válido (usa merge, squash o rebase)".into()),
    }
}

#[tauri::command]
pub async fn pr_review_merge_number(app: AppHandle, project: String, number: u64, method: String) -> CmdResult<Review> {
    tauri::async_runtime::spawn_blocking(move || {
        let method = validate_merge_method(&method)?;
        let number = valid_pr_number(number)?;
        let state = app.state::<AppState>();
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num_s = number.to_string();
        let raw = super::api::into_cmd(super::api::gh_checked(
            dir,
            &["pr", "view", &num_s, "--repo", &slug, "--json", "state,isDraft,headRefOid,baseRefName,mergeStateStatus"],
        ))?;
        let v: Value = serde_json::from_str(&raw).map_err(|_| "GitHub no devolvió el estado de la PR")?;
        if v["state"].as_str() != Some("OPEN") {
            return Err("la Pull Request no está abierta".into());
        }
        if v["isDraft"].as_bool().unwrap_or(false) {
            return Err("marca la PR como lista para revisión antes de integrarla".into());
        }
        let head_oid = v["headRefOid"].as_str().filter(|s| !s.is_empty()).ok_or("falta headRefOid")?.to_string();
        let base = v["baseRefName"].as_str().unwrap_or("main").to_string();
        {
            let conn = state.db.lock().map_err(err)?;
            let sarif_gate = super::health::gate_summary(&conn, &dir_str, None, &head_oid)?;
            if sarif_gate.blocking {
                return Err(sarif_gate.detail);
            }
        }
        let release_note = if base == crate::git::default_branch_info(dir).0 && has_release_workflow(dir) {
            " · Atención: integrará en rama de publicación automática"
        } else {
            ""
        };
        let plan = MergeByNumberPlan { repository: slug.clone(), number, head_oid: head_oid.clone(), base: base.clone(), method: method.into() };
        state.approvals.prepare(
            ("pr_merge_number", &dir_str, &plan),
            format!("Integrar PR #{number} ({method}) → {base} · {}{release_note}", &head_oid[..head_oid.len().min(7)]),
            &head_oid,
        )
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn pr_merge_number(app: AppHandle, project: String, number: u64, method: String, proof: Proof) -> CmdResult<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let method = validate_merge_method(&method)?;
        let number = valid_pr_number(number)?;
        let state = app.state::<AppState>();
        let _gate = state.publication.try_lock().map_err(|_| "ya hay una operación de publicación en curso")?;
        let dir_str = project_path(&*state.db.lock().map_err(err)?, &project)?;
        let dir = Path::new(&dir_str);
        let slug = repo_slug(dir)?;
        let num_s = number.to_string();
        let raw = super::api::into_cmd(super::api::gh_checked(
            dir,
            &["pr", "view", &num_s, "--repo", &slug, "--json", "state,isDraft,headRefOid,baseRefName"],
        ))?;
        let v: Value = serde_json::from_str(&raw).map_err(|_| "GitHub no devolvió el estado de la PR")?;
        let head_oid = v["headRefOid"].as_str().filter(|s| !s.is_empty()).ok_or("falta headRefOid")?.to_string();
        let base = v["baseRefName"].as_str().unwrap_or("main").to_string();
        let plan = MergeByNumberPlan { repository: slug.clone(), number, head_oid: head_oid.clone(), base: base.clone(), method: method.into() };
        state.approvals.consume(("pr_merge_number", &dir_str, &plan), &proof)?;
        {
            let conn = state.db.lock().map_err(err)?;
            let sarif_gate = super::health::gate_summary(&conn, &dir_str, None, &head_oid)?;
            if sarif_gate.blocking {
                return Err(sarif_gate.detail);
            }
        }

        let gh_exec = |args: &[&str]| super::api::into_cmd(super::api::gh_checked(dir, args));
        let parsed = merge_pr_with_reconcile(&gh_exec, &slug, number, &head_oid, &base, method)?;
        let _ = app.emit("project-changed", ());
        crate::tasks::changed(&app);
        Ok(parsed)
    })
    .await
    .map_err(err)?
}

/// Busca una PR abierta existente para `(branch, base)` en el repositorio antes o después de crear.
fn find_existing_open_pr(
    exec: &dyn Fn(&[&str]) -> CmdResult<String>,
    slug: &str,
    branch: &str,
    base: &str,
) -> CmdResult<Option<String>> {
    let raw = exec(&[
        "pr",
        "list",
        "--repo",
        slug,
        "--head",
        branch,
        "--base",
        base,
        "--state",
        "open",
        "--limit",
        "5",
        "--json",
        "number,url,headRefName,baseRefName,state",
    ])?;
    let arr: Value = serde_json::from_str(&raw).map_err(|_| "GitHub devolvió una lista de PRs no válida")?;
    let found = arr.as_array().into_iter().flatten().find_map(|item| {
        let same_head = item["headRefName"].as_str() == Some(branch);
        let same_base = item["baseRefName"].as_str() == Some(base);
        let open = item["state"].as_str() == Some("OPEN");
        if same_head && same_base && open {
            item["url"].as_str().filter(|u| !u.is_empty()).map(str::to_string)
        } else {
            None
        }
    });
    Ok(found)
}

/// Crea una PR consultando primero si ya existe una abierta y reconciliando el estado
/// remoto si `gh pr create` termina con un error incierto (red, timeout, 5xx, rate-limit).
#[allow(clippy::too_many_arguments)]
pub(crate) fn create_pr_with_reconcile(
    exec: &dyn Fn(&[&str]) -> CmdResult<String>,
    set_pending: &mut dyn FnMut(bool) -> CmdResult<()>,
    slug: &str,
    branch: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
) -> CmdResult<String> {
    if let Ok(Some(existing_url)) = find_existing_open_pr(exec, slug, branch, base) {
        let _ = set_pending(false);
        return Ok(existing_url);
    }

    let _ = set_pending(true);
    let mut args = vec!["pr", "create", "--repo", slug, "--head", branch, "--base", base, "--title", title, "--body", body];
    if draft {
        args.push("--draft");
    }

    match exec(&args) {
        Ok(created_url) => {
            let _ = set_pending(false);
            Ok(created_url.trim().to_string())
        }
        Err(raw_err) => {
            let classified = super::api::classify_cli_error(&raw_err);
            // Reconciliación obligatoria tras error al crear: consulta el destino antes de decidir.
            if let Ok(Some(reconciled_url)) = find_existing_open_pr(exec, slug, branch, base) {
                let _ = set_pending(false);
                return Ok(reconciled_url);
            }
            if classified.is_definitive_rejection() {
                let _ = set_pending(false);
                return Err(classified.user_message());
            }
            Err(format!(
                "la rama está publicada, pero GitHub no confirmó la creación de la PR (estado incierto). Se consultará el estado antes de reintentar: {}",
                classified.user_message()
            ))
        }
    }
}

/// Fusiona una PR por número verificando estado `OPEN` (o reconciliando si ya es `MERGED`
/// sobre el SHA aprobado) y consultando el estado remoto si `PUT /merge` resulta incierto.
pub(crate) fn merge_pr_with_reconcile(
    exec: &dyn Fn(&[&str]) -> CmdResult<String>,
    slug: &str,
    number: u64,
    expected_head: &str,
    expected_base: &str,
    method: &str,
) -> CmdResult<Value> {
    let num_s = number.to_string();
    let observe = || -> CmdResult<Value> {
        let raw = exec(&[
            "pr",
            "view",
            &num_s,
            "--repo",
            slug,
            "--json",
            "state,isDraft,headRefOid,baseRefName,mergeStateStatus",
        ])?;
        serde_json::from_str(&raw).map_err(|_| "GitHub no devolvió el estado de la PR".into())
    };

    let current = observe()?;
    let cur_state = current["state"].as_str().unwrap_or("UNKNOWN");
    let cur_head = current["headRefOid"].as_str().unwrap_or("");
    let cur_base = current["baseRefName"].as_str().unwrap_or("");

    if cur_state == "MERGED" && cur_head == expected_head && cur_base == expected_base {
        return Ok(json!({ "merged": true, "reconciled": true, "sha": expected_head }));
    }
    if cur_state != "OPEN" {
        return Err(format!("la Pull Request #{number} no está abierta (estado actual: {cur_state})"));
    }
    if current["isDraft"].as_bool().unwrap_or(false) {
        return Err("marca la PR como lista para revisión antes de integrarla".into());
    }
    if cur_head != expected_head || cur_base != expected_base {
        return Err("el commit o la base de la PR cambió desde la aprobación. Vuelve a revisar antes de fusionar".into());
    }

    let endpoint = format!("repos/{slug}/pulls/{number}/merge");
    let sha_arg = format!("sha={expected_head}");
    let method_arg = format!("merge_method={method}");
    match exec(&["api", "-X", "PUT", &endpoint, "-f", &sha_arg, "-f", &method_arg]) {
        Ok(resp) => Ok(serde_json::from_str(&resp).unwrap_or_else(|_| json!({ "merged": true }))),
        Err(raw_err) => {
            let classified = super::api::classify_cli_error(&raw_err);
            // Reconciliación obligatoria tras resultado incierto al fusionar.
            if let Ok(after) = observe() {
                if after["state"].as_str() == Some("MERGED") && after["headRefOid"].as_str() == Some(expected_head) {
                    return Ok(json!({ "merged": true, "reconciled": true, "sha": expected_head }));
                }
            }
            if classified.is_definitive_rejection() {
                return Err(classified.user_message());
            }
            Err(format!(
                "resultado incierto al fusionar la PR #{number}: GitHub no confirmó el merge tras consultar el estado. Revisa antes de reintentar: {}",
                classified.user_message()
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_session_errors_mean_github_is_disconnected() {
        assert!(auth_error("To get started with GitHub CLI, please run:  gh auth login"));
        assert!(auth_error("You are not logged into any GitHub hosts. To log in, run: gh auth login"));
        assert!(auth_error("HTTP 401: Bad credentials (https://api.github.com/graphql)"));
        assert!(!auth_error("GraphQL: Could not resolve to a Repository with the name 'a/b'."));
        assert!(!auth_error("el repositorio no tiene remoto origin"));
    }

    #[test]
    fn parses_actions_run_and_job_ids() {
        let (r, j) = parse_actions_ids("https://github.com/BilalGates/filigranas-ide/actions/runs/987654/job/123456?pr=12");
        assert_eq!((r, j), (Some(987654), Some(123456)));
        assert_eq!(parse_actions_ids("https://example.com/status"), (None, None));
    }

    #[test]
    fn redacts_tokens_and_truncates_from_tail() {
        let log = "ok line\nAuthorization: Bearer secret123\nghp_abcdefgh123456\nerror: test failed\n";
        let (redacted, trunc) = redact_log(log, 1024);
        assert!(!trunc);
        assert!(!redacted.contains("secret123"));
        assert!(!redacted.contains("ghp_"));
        assert!(redacted.contains("error: test failed"));

        let big = format!("{}FINAL_ERROR\n", "x\n".repeat(200));
        let (tail, trunc2) = redact_log(&big, 64);
        assert!(trunc2);
        assert!(tail.contains("FINAL_ERROR"));
    }

    #[test]
    fn parses_pull_summary_and_check_counts() {
        let v = json!({
            "number": 42,
            "title": "feat: entrega",
            "url": "https://github.com/o/r/pull/42",
            "state": "OPEN",
            "isDraft": false,
            "headRefName": "feat/entrega",
            "baseRefName": "main",
            "headRefOid": "abcdef1234567890",
            "mergeStateStatus": "CLEAN",
            "reviewDecision": "APPROVED",
            "author": { "login": "bilal" },
            "updatedAt": "2026-11-27T10:00:00Z",
            "statusCheckRollup": [
                { "name": "macOS", "status": "COMPLETED", "conclusion": "SUCCESS" },
                { "name": "Windows", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/o/r/actions/runs/10/job/20" }
            ]
        });
        let p = parse_pull_summary(&v).unwrap();
        assert_eq!(p.number, 42);
        assert_eq!((p.checks_passed, p.checks_failed, p.checks_pending), (1, 1, 0));
        assert_eq!(p.checks_state, "failure");
    }

    #[test]
    fn create_pr_reconciles_after_uncertain_error_without_duplicating() {
        use std::cell::RefCell;

        let created = RefCell::new(false);
        let create_calls = RefCell::new(0usize);
        let pending_states = RefCell::new(Vec::<bool>::new());

        let exec = |args: &[&str]| -> CmdResult<String> {
            match (args.first().copied(), args.get(1).copied()) {
                (Some("pr"), Some("list")) => {
                    if *created.borrow() {
                        Ok(json!([{
                            "number": 91,
                            "url": "https://github.com/o/r/pull/91",
                            "headRefName": "feat/x",
                            "baseRefName": "main",
                            "state": "OPEN"
                        }])
                        .to_string())
                    } else {
                        Ok("[]".into())
                    }
                }
                (Some("pr"), Some("create")) => {
                    *create_calls.borrow_mut() += 1;
                    // Simula que GitHub creó la PR pero la respuesta se perdió por timeout.
                    *created.borrow_mut() = true;
                    Err("Post https://api.github.com/repos/o/r/pulls: dial tcp: i/o timeout".into())
                }
                _ => panic!("args inesperados: {args:?}"),
            }
        };
        let mut set_pending = |p: bool| -> CmdResult<()> {
            pending_states.borrow_mut().push(p);
            Ok(())
        };

        let url = create_pr_with_reconcile(
            &exec,
            &mut set_pending,
            "o/r",
            "feat/x",
            "main",
            "feat: x",
            "body",
            false,
        )
        .unwrap();
        assert_eq!(url, "https://github.com/o/r/pull/91");
        assert_eq!(*create_calls.borrow(), 1);
        assert_eq!(*pending_states.borrow(), vec![true, false]);

        // Un segundo intento encuentra la PR existente y nunca vuelve a invocar `pr create`.
        let url2 = create_pr_with_reconcile(
            &exec,
            &mut set_pending,
            "o/r",
            "feat/x",
            "main",
            "feat: x",
            "body",
            false,
        )
        .unwrap();
        assert_eq!(url2, "https://github.com/o/r/pull/91");
        assert_eq!(*create_calls.borrow(), 1);
    }

    #[test]
    fn merge_pr_reconciles_after_uncertain_error_and_is_idempotent() {
        use std::cell::RefCell;

        let merged = RefCell::new(false);
        let put_calls = RefCell::new(0usize);

        let exec = |args: &[&str]| -> CmdResult<String> {
            match (args.first().copied(), args.get(1).copied()) {
                (Some("pr"), Some("view")) => Ok(json!({
                    "state": if *merged.borrow() { "MERGED" } else { "OPEN" },
                    "isDraft": false,
                    "headRefOid": "abc1234567890",
                    "baseRefName": "main",
                    "mergeStateStatus": "CLEAN"
                })
                .to_string()),
                (Some("api"), Some("-X")) => {
                    *put_calls.borrow_mut() += 1;
                    // Simula merge aplicado en GitHub con 502 en la respuesta.
                    *merged.borrow_mut() = true;
                    Err("HTTP 502: Bad Gateway".into())
                }
                _ => panic!("args inesperados: {args:?}"),
            }
        };

        let res = merge_pr_with_reconcile(&exec, "o/r", 15, "abc1234567890", "main", "squash").unwrap();
        assert_eq!(res["merged"], true);
        assert_eq!(res["reconciled"], true);
        assert_eq!(*put_calls.borrow(), 1);

        // Repetir sobre la PR ya fusionada reconcilia sin volver a invocar PUT.
        let res2 = merge_pr_with_reconcile(&exec, "o/r", 15, "abc1234567890", "main", "squash").unwrap();
        assert_eq!(res2["reconciled"], true);
        assert_eq!(*put_calls.borrow(), 1);
    }
}

/// RF-18 / LAR-09, LAR-11 / CA-08: redacción de logs y divergencia sin inventar ceros.
#[cfg(test)]
#[path = "../../tests/delivery_rf18/github_pr_ci.rs"]
mod github_pr_ci;

/// LAR-09 / RF-18 / CA-08 / H1: redacción ampliada, límites de reejecución y
/// validación de entradas sin red ni `gh` reales.
#[cfg(test)]
#[path = "../../tests/github_pr_browser_pty_h1/github_pr_policies.rs"]
mod github_pr_policies;
