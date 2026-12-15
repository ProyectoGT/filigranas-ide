//! Diagnóstico y clasificación determinista de GitHub Actions / CI sobre el SHA
//! vigente de una Pull Request (H4.4 / CI-01, CI-02, CI-03).

use std::collections::HashMap;
use std::path::Path;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::github_pr::{parse_checks, CheckRunItem};
use crate::{err, CmdResult};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CiFailureClass {
    Passing,
    InProgress,
    CodeOrTest,
    InfrastructureTransient,
    Timeout,
    Cancelled,
    ConfigOrCredentials,
    SecurityOrPolicy,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosedCheck {
    pub name: String,
    pub status: String,
    pub conclusion: Option<String>,
    pub workflow: Option<String>,
    pub job_id: Option<u64>,
    pub run_id: Option<u64>,
    pub class: CiFailureClass,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CiDiagnosis {
    pub repository: String,
    pub pr_number: u64,
    pub pr_state: String,
    pub branch: String,
    pub base: String,
    pub head_sha: String,
    pub overall_state: String,
    pub autofix_eligible: bool,
    pub recommend_rerun: bool,
    pub reason: String,
    pub failed_code_checks: Vec<String>,
    pub checks: Vec<DiagnosedCheck>,
}

/// SHA completo de Git (SHA-1 o SHA-256) normalizado a minúsculas. Un prefijo, un nombre de
/// rama o un texto no hexadecimal nunca se correlaciona con un commit (LAR-09).
pub(crate) fn full_sha(value: &str) -> Option<String> {
    (matches!(value.len(), 40 | 64) && value.bytes().all(|b| b.is_ascii_hexdigit())).then(|| value.to_ascii_lowercase())
}

/// Clasifica un check individual de CI combinando estado/conclusión, nombre del
/// check/workflow y (opcionalmente) un fragmento de log tratado solo como datos.
pub fn classify_check(check: &CheckRunItem, log_excerpt: Option<&str>) -> CiFailureClass {
    let status = check.status.to_ascii_uppercase();
    let conclusion = check.conclusion.as_deref().map(str::to_ascii_uppercase);

    if conclusion.is_none()
        && matches!(
            status.as_str(),
            "QUEUED" | "IN_PROGRESS" | "PENDING" | "WAITING" | "REQUESTED" | "EXPECTED"
        )
    {
        return CiFailureClass::InProgress;
    }

    let verdict = conclusion.as_deref().unwrap_or(status.as_str());
    match verdict {
        "SUCCESS" | "NEUTRAL" | "SKIPPED" => return CiFailureClass::Passing,
        "CANCELLED" => return CiFailureClass::Cancelled,
        "TIMED_OUT" => return CiFailureClass::Timeout,
        "STARTUP_FAILURE" => return CiFailureClass::InfrastructureTransient,
        "ACTION_REQUIRED" => return CiFailureClass::SecurityOrPolicy,
        "QUEUED" | "IN_PROGRESS" | "PENDING" | "WAITING" | "REQUESTED" | "EXPECTED" => {
            return CiFailureClass::InProgress
        }
        _ => {}
    }

    let name_lower = format!(
        "{} {}",
        check.name.to_ascii_lowercase(),
        check.workflow.as_deref().unwrap_or("").to_ascii_lowercase()
    );
    if [
        "codeql",
        "semgrep",
        "trivy",
        "snyk",
        "gitleaks",
        "secret-scan",
        "security",
        "sarif",
        "dependency-review",
    ]
    .iter()
    .any(|kw| name_lower.contains(kw))
    {
        return CiFailureClass::SecurityOrPolicy;
    }

    if let Some(log) = log_excerpt {
        let lower = log.to_ascii_lowercase();
        if [
            "resource not accessible by integration",
            "bad credentials",
            "missing secret",
            "invalid workflow file",
            "permission denied (publickey)",
            "authentication failed",
            "http 401",
            "403 forbidden",
        ]
        .iter()
        .any(|p| lower.contains(p))
        {
            return CiFailureClass::ConfigOrCredentials;
        }
        if [
            "secret detected",
            "security gate failed",
            "critical vulnerability",
            "policy violation",
        ]
        .iter()
        .any(|p| lower.contains(p))
        {
            return CiFailureClass::SecurityOrPolicy;
        }
        if [
            "runner has received a shutdown signal",
            "lost communication with the server",
            "502 bad gateway",
            "503 service unavailable",
            "504 gateway timeout",
            "econnreset",
            "etimedout",
            "could not resolve host",
            "api rate limit exceeded",
            "secondary rate limit",
            "network is unreachable",
        ]
        .iter()
        .any(|p| lower.contains(p))
        {
            return CiFailureClass::InfrastructureTransient;
        }
    }

    CiFailureClass::CodeOrTest
}

/// Diagnostica el estado real de CI de una PR a partir de su snapshot JSON de GitHub.
/// Exige estado `OPEN` y `headRefOid` para habilitar `autofix_eligible`.
pub fn diagnose_pr_snapshot(
    repository: &str,
    pr_number: u64,
    pr_json: &Value,
    logs_by_job: &HashMap<u64, String>,
) -> CmdResult<CiDiagnosis> {
    let pr_state = pr_json["state"].as_str().unwrap_or("UNKNOWN").to_string();
    let branch = pr_json["headRefName"].as_str().unwrap_or("").to_string();
    let base = pr_json["baseRefName"].as_str().unwrap_or("main").to_string();
    let head_sha = pr_json["headRefOid"].as_str().and_then(full_sha).unwrap_or_default();

    let (raw_checks, _, _, _, _) = parse_checks(&pr_json["statusCheckRollup"]);
    let mut checks = Vec::with_capacity(raw_checks.len());
    let mut failed_code_checks = Vec::new();
    let mut has_in_progress = false;
    let mut has_infra = false;
    let mut has_timeout = false;
    let mut has_cancelled = false;
    let mut has_config = false;
    let mut has_security = false;
    let mut has_passing = false;

    for c in raw_checks {
        let log_excerpt = c.job_id.and_then(|jid| logs_by_job.get(&jid)).map(String::as_str);
        let class = classify_check(&c, log_excerpt);
        match class {
            CiFailureClass::Passing => has_passing = true,
            CiFailureClass::InProgress => has_in_progress = true,
            CiFailureClass::CodeOrTest => failed_code_checks.push(c.name.clone()),
            CiFailureClass::InfrastructureTransient => has_infra = true,
            CiFailureClass::Timeout => has_timeout = true,
            CiFailureClass::Cancelled => has_cancelled = true,
            CiFailureClass::ConfigOrCredentials => has_config = true,
            CiFailureClass::SecurityOrPolicy => has_security = true,
        }
        checks.push(DiagnosedCheck {
            name: c.name,
            status: c.status,
            conclusion: c.conclusion,
            workflow: c.workflow,
            job_id: c.job_id,
            run_id: c.run_id,
            class,
        });
    }

    let (overall_state, autofix_eligible, recommend_rerun, reason) = if pr_state != "OPEN" {
        (
            "closed_or_merged",
            false,
            false,
            format!("la PR #{pr_number} está en estado {pr_state}; no procede reparación automática"),
        )
    } else if head_sha.is_empty() {
        (
            "unknown",
            false,
            false,
            "GitHub no informó el headRefOid vigente de la PR".into(),
        )
    } else if has_security {
        (
            "failed_security",
            false,
            false,
            "fallo de seguridad o política de rama: requiere revisión humana, nunca auto-fix ni evasión de controles".into(),
        )
    } else if has_config {
        (
            "failed_config",
            false,
            false,
            "fallo de configuración o credenciales de CI: escala al usuario sin modificar secretos ni workflows".into(),
        )
    } else if !failed_code_checks.is_empty() {
        (
            "failed_code",
            true,
            false,
            format!("fallo terminal de código/tests en HEAD {}: {}", &head_sha[..head_sha.len().min(7)], failed_code_checks.join(", ")),
        )
    } else if has_infra || has_timeout {
        (
            "failed_infra",
            false,
            true,
            "fallo transitorio de infraestructura o timeout en GitHub Actions: usa rerun autorizado en lugar de parchear código".into(),
        )
    } else if has_in_progress {
        (
            "in_progress",
            false,
            false,
            "hay comprobaciones de CI todavía en curso sobre el HEAD vigente".into(),
        )
    } else if has_cancelled {
        (
            "cancelled",
            false,
            false,
            "las comprobaciones fueron canceladas; no es un fallo de código elegible para reparación".into(),
        )
    } else if has_passing {
        (
            "passing",
            false,
            false,
            "todos los checks del HEAD vigente han pasado".into(),
        )
    } else {
        (
            "unknown",
            false,
            false,
            "no hay checks registrados todavía para el HEAD vigente".into(),
        )
    };

    Ok(CiDiagnosis {
        repository: repository.to_string(),
        pr_number,
        pr_state,
        branch,
        base,
        head_sha,
        overall_state: overall_state.into(),
        autofix_eligible,
        recommend_rerun,
        reason,
        failed_code_checks,
        checks,
    })
}

/// Marca como `stale` los intentos activos de una PR cuyo `head_sha` ya quedó
/// superado por un nuevo commit (CI-01 / CI-03).
pub fn mark_stale_attempts(
    conn: &Connection,
    project: &str,
    pr_number: u64,
    current_head_sha: &str,
) -> CmdResult<usize> {
    let Some(current_head_sha) = full_sha(current_head_sha) else {
        return Ok(0);
    };
    let changed = conn
        .execute(
            "UPDATE pr_autofix_attempts
             SET status = 'stale',
                 summary = COALESCE(summary, '') || ' [obsoleto: HEAD avanzó]',
                 updated_at = unixepoch()
             WHERE project = ?1 AND pr_number = ?2 AND lower(head_sha) != ?3
               AND status IN ('queued', 'running', 'awaiting_ci')",
            params![project, pr_number as i64, current_head_sha],
        )
        .map_err(err)?;
    Ok(changed)
}

/// Consulta en solo lectura el estado de CI de una PR en GitHub para el repositorio dado.
pub fn fetch_pr_ci_diagnosis(repo: &Path, pr_number: u64) -> CmdResult<CiDiagnosis> {
    let slug = super::github_pr::repo_slug(repo)?;
    let num_s = pr_number.to_string();
    let raw = super::api::into_cmd(super::api::gh_checked(
        repo,
        &[
            "pr",
            "view",
            &num_s,
            "--repo",
            &slug,
            "--json",
            "state,headRefName,baseRefName,headRefOid,statusCheckRollup",
        ],
    ))?;
    let v: Value = serde_json::from_str(&raw).map_err(|_| "GitHub devolvió un estado de PR no válido")?;
    diagnose_pr_snapshot(&slug, pr_number, &v, &HashMap::new())
}

/// Consulta en solo lectura los check-runs de GitHub Actions directamente para un SHA completo.
pub fn fetch_sha_ci_diagnosis(repo: &Path, head_sha: &str) -> CmdResult<CiDiagnosis> {
    let Some(head_sha) = full_sha(head_sha) else {
        return Err("SHA de commit no válido para consultar CI".into());
    };
    let slug = super::github_pr::repo_slug(repo)?;
    let endpoint = format!("repos/{slug}/commits/{head_sha}/check-runs");
    let raw = super::api::into_cmd(super::api::gh_checked(repo, &["api", &endpoint]))?;
    let v: Value = serde_json::from_str(&raw).map_err(|_| "GitHub devolvió check-runs no válidos")?;
    let rollup: Vec<Value> = v["check_runs"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|run| {
            serde_json::json!({
                "name": run["name"],
                "status": run["status"].as_str().unwrap_or("UNKNOWN").to_ascii_uppercase(),
                "conclusion": run["conclusion"].as_str().map(str::to_ascii_uppercase),
                "detailsUrl": run["html_url"],
            })
        })
        .collect();
    let synthetic_pr = serde_json::json!({
        "state": "OPEN",
        "headRefName": "",
        "baseRefName": "",
        "headRefOid": &head_sha,
        "statusCheckRollup": rollup,
    });
    diagnose_pr_snapshot(&slug, 0, &synthetic_pr, &HashMap::new())
}

#[cfg(test)]
#[path = "../../tests/delivery_ci_integrations/ci.rs"]
mod v41_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn distinguishes_code_infra_security_config_cancelled_and_in_progress() {
        let base_pr = |rollup: Value| {
            json!({
                "state": "OPEN",
                "headRefName": "feat/ci",
                "baseRefName": "main",
                "headRefOid": "1111222233334444555566667777888899990000",
                "statusCheckRollup": rollup
            })
        };

        // 1. Código/tests: elegible para autofix.
        let code = diagnose_pr_snapshot(
            "o/r",
            10,
            &base_pr(json!([{ "name": "cargo test", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/o/r/actions/runs/1/job/101" }])),
            &HashMap::from([(101u64, "assertion failed: left == right".into())]),
        )
        .unwrap();
        assert!(code.autofix_eligible);
        assert!(!code.recommend_rerun);
        assert_eq!(code.overall_state, "failed_code");

        // 2. Infraestructura transitoria: recomienda rerun, NO parchear código.
        let infra = diagnose_pr_snapshot(
            "o/r",
            10,
            &base_pr(json!([{ "name": "CI", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/o/r/actions/runs/1/job/102" }])),
            &HashMap::from([(102u64, "Error: The runner has received a shutdown signal (503 Service Unavailable)".into())]),
        )
        .unwrap();
        assert!(!infra.autofix_eligible);
        assert!(infra.recommend_rerun);
        assert_eq!(infra.overall_state, "failed_infra");

        // 3. Seguridad (CodeQL/Semgrep): escala, nunca autofix.
        let sec = diagnose_pr_snapshot(
            "o/r",
            10,
            &base_pr(json!([{ "name": "CodeQL", "status": "COMPLETED", "conclusion": "FAILURE" }])),
            &HashMap::new(),
        )
        .unwrap();
        assert!(!sec.autofix_eligible);
        assert_eq!(sec.overall_state, "failed_security");

        // 4. Credenciales / configuración: escala.
        let cfg = diagnose_pr_snapshot(
            "o/r",
            10,
            &base_pr(json!([{ "name": "Deploy Check", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/o/r/actions/runs/1/job/103" }])),
            &HashMap::from([(103u64, "Error: Resource not accessible by integration (HTTP 403)".into())]),
        )
        .unwrap();
        assert!(!cfg.autofix_eligible);
        assert_eq!(cfg.overall_state, "failed_config");

        // 5. Cancelado / en curso: no elegible.
        let cancelled = diagnose_pr_snapshot(
            "o/r",
            10,
            &base_pr(json!([{ "name": "CI", "status": "COMPLETED", "conclusion": "CANCELLED" }])),
            &HashMap::new(),
        )
        .unwrap();
        assert!(!cancelled.autofix_eligible);
        assert_eq!(cancelled.overall_state, "cancelled");

        let running = diagnose_pr_snapshot(
            "o/r",
            10,
            &base_pr(json!([{ "name": "CI", "status": "IN_PROGRESS", "conclusion": null }])),
            &HashMap::new(),
        )
        .unwrap();
        assert!(!running.autofix_eligible);
        assert_eq!(running.overall_state, "in_progress");

        // 6. PR cerrada: bloqueada incluso con checks fallidos.
        let closed = diagnose_pr_snapshot(
            "o/r",
            10,
            &json!({
                "state": "CLOSED",
                "headRefName": "feat/ci",
                "baseRefName": "main",
                "headRefOid": "1111222233334444",
                "statusCheckRollup": [{ "name": "cargo test", "status": "COMPLETED", "conclusion": "FAILURE" }]
            }),
            &HashMap::new(),
        )
        .unwrap();
        assert!(!closed.autofix_eligible);
        assert_eq!(closed.overall_state, "closed_or_merged");
    }

    #[test]
    fn marks_superseded_sha_attempts_as_stale() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        conn.execute(
            "INSERT INTO pr_autofix_attempts(project, pr_number, head_sha, failure_signature, attempt_no, status)
             VALUES('/p', 42, '1111111111111111111111111111111111111111', 'sig1', 1, 'running')",
            [],
        )
        .unwrap();
        let changed = mark_stale_attempts(&conn, "/p", 42, "2222222222222222222222222222222222222222").unwrap();
        assert_eq!(changed, 1);
        let status: String = conn
            .query_row("SELECT status FROM pr_autofix_attempts WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(status, "stale");
    }
}
