//! Contrato `ExternalCapability` para la integración GitHub y CI (H4.4 / ADR-T05).
//!
//! Regla de reserva única: cuando se invoca vía dispatcher (`execute`), la reserva
//! de `automation` ya existe y este adaptador nunca crea una segunda reserva.

use std::path::Path;

use serde_json::{json, Value};
use tauri::Manager;

use crate::integrations::{
    Context, Effect, ExternalCapability, Health, HealthState, Invocation, Operation, Outcome, StopReport,
};
use crate::{err, AppState, CmdResult};

pub struct GithubCapability;

pub static CAPABILITY: GithubCapability = GithubCapability;

const OPERATIONS: &[Operation] = &[
    Operation { id: "github.ci", effect: Effect::Read, needs_approval: false },
    Operation { id: "github.health.gate", effect: Effect::Read, needs_approval: false },
    Operation { id: "github.pr.list", effect: Effect::Read, needs_approval: false },
    Operation { id: "github.pr.detail", effect: Effect::Read, needs_approval: false },
    Operation { id: "github.pr.create", effect: Effect::Mutation, needs_approval: true },
    Operation { id: "github.pr.merge", effect: Effect::Mutation, needs_approval: true },
    Operation { id: "github.ci.rerun", effect: Effect::Mutation, needs_approval: false },
    Operation { id: "github.ci.autofix", effect: Effect::Mutation, needs_approval: false },
];

fn input_pr_number(input: &Value) -> Option<u64> {
    input["prNumber"]
        .as_u64()
        .or_else(|| input["pr_number"].as_u64())
        .or_else(|| input["number"].as_u64())
        .filter(|n| *n > 0)
}

fn evaluate_github_ci(call: &Invocation) -> Outcome {
    let repo = Path::new(call.project);
    let diag = if let Some(pr_number) = input_pr_number(call.input) {
        super::ci::fetch_pr_ci_diagnosis(repo, pr_number)
    } else if let Some(sha) = call.head_sha.filter(|s| !s.is_empty()) {
        super::ci::fetch_sha_ci_diagnosis(repo, sha)
    } else {
        return Outcome::Failed("github.ci requiere head_sha o prNumber".into());
    };
    match diag {
        Ok(diag) => {
            if let Some(stale) = stale_sha(&diag.head_sha, call.head_sha) {
                return Outcome::Failed(stale);
            }
            let payload = serde_json::to_value(&diag).unwrap_or_else(|_| json!({}));
            match diag.overall_state.as_str() {
                "passing" => Outcome::Succeeded(payload),
                "in_progress" | "unknown" => Outcome::Running(payload),
                _ => Outcome::Failed(format!("github_ci_{}: {}", diag.overall_state, diag.reason)),
            }
        }
        Err(e) => Outcome::Uncertain(e),
    }
}

/// Correlación por SHA: el diagnóstico debe corresponder exactamente al commit pedido.
fn stale_sha(observed: &str, expected: Option<&str>) -> Option<String> {
    let expected = expected.filter(|s| !s.is_empty())?;
    let short = |sha: &str| sha.chars().take(7).collect::<String>();
    (!observed.eq_ignore_ascii_case(expected)).then(|| format!(
        "github_ci_stale_sha: la referencia está en {} y se pidió {}",
        short(observed),
        short(expected)
    ))
}

impl ExternalCapability for GithubCapability {
    fn id(&self) -> &'static str {
        "github"
    }

    fn health_check(&self, _ctx: &Context) -> Health {
        if let Err(rate_err) = super::api::check_cooldown("github.com") {
            return Health {
                state: HealthState::Unavailable,
                detail: rate_err.user_message(),
            };
        }
        if let Some(token) = super::api::resolve_token() {
            return match super::api::rest_rate_limit(&token) {
                Ok(rl) => Health {
                    state: HealthState::Ready,
                    detail: format!(
                        "API de GitHub operativa ({}/{} peticiones disponibles)",
                        rl.remaining, rl.limit
                    ),
                },
                Err(api_err) => Health {
                    state: if api_err.kind == super::api::ApiErrorKind::AuthRequired {
                        HealthState::NotConfigured
                    } else {
                        HealthState::Unavailable
                    },
                    detail: api_err.user_message(),
                },
            };
        }
        #[cfg(not(test))]
        if super::github_login::authenticated() {
            return Health {
                state: HealthState::Ready,
                detail: "Sesión de GitHub CLI activa en github.com".into(),
            };
        }
        Health {
            state: HealthState::NotConfigured,
            detail: "Sin credencial de GitHub configurada en llavero ni sesión activa de gh".into(),
        }
    }

    fn capabilities(&self) -> &'static [Operation] {
        OPERATIONS
    }

    fn revoke_and_stop(&self, ctx: &Context, reason: &str) -> CmdResult<StopReport> {
        let (stopped, uncertain) = ctx.db(|conn| {
            crate::automation::revoke_scope(conn, "provider", "github", reason)?;
            let cancelled_autofix = conn
                .execute(
                    "UPDATE pr_autofix_attempts
                     SET status = 'cancelled',
                         summary = COALESCE(summary, '') || ' [revocado]',
                         updated_at = unixepoch()
                     WHERE status IN ('queued', 'running', 'awaiting_ci')",
                    [],
                )
                .map_err(err)?;
            let pending_pubs: i64 = conn
                .query_row(
                    "SELECT count(*) FROM github_publications WHERE pending_create = 1",
                    [],
                    |r| r.get(0),
                )
                .map_err(err)?;
            Ok((cancelled_autofix, pending_pubs.max(0) as usize))
        })?;

        if let Some(app) = ctx.app {
            app.state::<AppState>().github_login.shutdown();
        }

        Ok(StopReport { stopped, uncertain })
    }

    fn execute(&self, ctx: &Context, call: &Invocation) -> Outcome {
        // Regla común (COORDINACION_H4): valida la reserva existente del dispatcher justo antes del efecto.
        if let Err(reason) = ctx.db(|conn| call.check_reservation(conn)) {
            return Outcome::Failed(reason);
        }
        match call.operation {
            "github.ci" => evaluate_github_ci(call),
            "github.health.gate" => {
                let Some(sha) = call.head_sha.filter(|s| !s.is_empty()) else {
                    return Outcome::Failed("github.health.gate requiere head_sha".into());
                };
                let session = call.input["session"].as_i64();
                match ctx.db(|conn| super::health::gate_summary(conn, call.project, session, sha)) {
                    Ok(summary) if summary.blocking => Outcome::Failed(summary.detail),
                    Ok(summary) => Outcome::Succeeded(serde_json::to_value(summary).unwrap_or_else(|_| json!({}))),
                    Err(e) => Outcome::Failed(e),
                }
            }
            _ => Outcome::Failed(format!("integration_operation_unavailable: {}", call.operation)),
        }
    }

    fn reconcile(&self, _ctx: &Context, call: &Invocation) -> Outcome {
        match call.operation {
            "github.ci" => evaluate_github_ci(call),
            "github.pr.merge" => {
                let Some(pr_number) = input_pr_number(call.input) else {
                    return Outcome::Failed("github.pr.merge reconcile requiere prNumber".into());
                };
                let repo = Path::new(call.project);
                let Ok(slug) = super::github_pr::repo_slug(repo) else {
                    return Outcome::Uncertain("no se pudo resolver el slug del repositorio".into());
                };
                let num_s = pr_number.to_string();
                let raw = match super::api::gh_checked(
                    repo,
                    &["pr", "view", &num_s, "--repo", &slug, "--json", "state,headRefOid,mergeCommit"],
                ) {
                    Ok(raw) => raw,
                    Err(e) => return Outcome::Uncertain(e.user_message()),
                };
                let Ok(v) = serde_json::from_str::<Value>(&raw) else {
                    return Outcome::Uncertain("GitHub devolvió JSON inválido al reconciliar el merge".into());
                };
                let state = v["state"].as_str().unwrap_or("UNKNOWN");
                let head = v["headRefOid"].as_str().unwrap_or("");
                if state == "MERGED" && call.head_sha.is_none_or(|s| s == head) {
                    Outcome::Succeeded(json!({
                        "merged": true,
                        "prNumber": pr_number,
                        "headSha": head,
                        "mergeCommit": v["mergeCommit"]["oid"]
                    }))
                } else if state == "OPEN" {
                    Outcome::Failed(format!("la PR #{pr_number} sigue abierta; el merge no se aplicó"))
                } else {
                    Outcome::Uncertain(format!("estado observado de PR #{pr_number}: {state}"))
                }
            }
            _ => Outcome::Uncertain(format!("integration_reconcile_unavailable: {}", call.operation)),
        }
    }
}

#[cfg(test)]
#[path = "../../tests/delivery_ci_integrations/capability.rs"]
mod v41_tests;

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    #[test]
    fn capability_contract_and_revoke_and_stop_are_idempotent() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        conn.execute(
            "INSERT INTO pr_autofix_attempts(project, pr_number, head_sha, failure_signature, attempt_no, status)
             VALUES('/p', 5, 'sha1', 'sig', 1, 'running')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO github_publications(project, repository, branch, base, oid, pending_create)
             VALUES('/p', 'o/r', 'feat/a', 'main', 'sha1', 1)",
            [],
        )
        .unwrap();

        let db = Mutex::new(conn);
        let ctx = Context::new(&db, None);

        assert_eq!(CAPABILITY.id(), "github");
        assert!(CAPABILITY.capabilities().iter().any(|op| op.id == "github.ci"));
        assert!(crate::integrations::registry().any(|cap| cap.id() == "github"));

        let report = CAPABILITY.revoke_and_stop(&ctx, "kill-switch test").unwrap();
        assert_eq!(report, StopReport { stopped: 1, uncertain: 1 });

        // Idempotente: segunda llamada detiene 0 nuevos y mantiene el conteo incierto pendiente de reconciliar.
        let report2 = CAPABILITY.revoke_and_stop(&ctx, "kill-switch test").unwrap();
        assert_eq!(report2, StopReport { stopped: 0, uncertain: 1 });
    }

    #[test]
    fn execute_health_gate_reflects_sarif_blocking_without_extra_reservation() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let report = json!({
            "version": "2.1.0",
            "runs": [{
                "tool": { "driver": { "name": "Semgrep", "version": "1.0.0" } },
                "versionControlProvenance": [{ "revisionId": sha }],
                "results": [{
                    "ruleId": "sec.rule",
                    "level": "error",
                    "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "src/lib.rs" }, "region": { "startLine": 3 } } }]
                }]
            }]
        })
        .to_string();
        let input = json!({});
        conn.execute(
            "INSERT INTO automation_roots(root_id, project, incident_key, objective, policy, status)
             VALUES('root-1', 'proj', 'inc-1', 'obj', 'auto', 'active')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO automation_actions(id, root_id, kind, provider, target_key, head_sha, intent_json, status, encargo_id, operation, idempotency_key)
             VALUES(77, 'root-1', 'external_mutation', 'github', 'proj', ?1, ?2, 'running', 1, 'github.health.gate', 'k1')",
            rusqlite::params![sha, input.to_string()],
        )
        .unwrap();
        let db = Mutex::new(conn);
        let ctx = Context::new(&db, None);

        // Reserva inexistente se rechaza antes de consultar nada.
        let invalid = Invocation {
            action_id: 999,
            operation: "github.health.gate",
            project: "proj",
            encargo_id: 1,
            target: "proj",
            head_sha: Some(sha),
            idempotency_key: "k1",
            input: &input,
        };
        assert!(matches!(CAPABILITY.execute(&ctx, &invalid), Outcome::Failed(ref m) if m.contains("integration_reservation_invalid")));

        // Con reserva activa válida y sin hallazgos: pasa.
        let inv = Invocation {
            action_id: 77,
            operation: "github.health.gate",
            project: "proj",
            encargo_id: 1,
            target: "proj",
            head_sha: Some(sha),
            idempotency_key: "k1",
            input: &input,
        };
        assert!(matches!(CAPABILITY.execute(&ctx, &inv), Outcome::Succeeded(_)));

        // Con hallazgo SARIF de severidad error: bloquea.
        {
            let conn = db.lock().unwrap();
            let ev = super::super::health::tests_import_sarif_for_gate(&conn, "proj", &report);
            assert!(ev.is_ok());
        }
        assert!(matches!(CAPABILITY.execute(&ctx, &inv), Outcome::Failed(_)));
    }

    /// Verificación real en modo solo lectura contra `api.github.com` y `ProyectoGT/filigranas-ide`
    /// usando la sesión activa de `gh`. Nunca realiza mutaciones en GitHub.
    #[test]
    #[ignore]
    fn real_github_read_only_verification() {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let slug = super::super::github_pr::repo_slug(repo).unwrap();
        println!("REPO_SLUG: {slug}");

        // 1. Cliente HTTP Rust seguro (integrations::http -> api.github.com/rate_limit)
        let (_, raw_token) = crate::tools::run_for(
            "gh",
            &["auth", "token", "--hostname", "github.com"],
            std::time::Duration::from_secs(5),
        )
        .expect("se requiere sesión activa de gh");
        let secret = crate::integrations::secrets::Secret::new(raw_token.trim()).unwrap();
        let rl = super::super::api::rest_rate_limit(&secret).unwrap();
        println!("RATE_LIMIT_HTTP: remaining={}/{} used={} reset={}", rl.remaining, rl.limit, rl.used, rl.reset_at);
        assert!(rl.limit > 0);

        // 2. Diagnóstico real de PR #147 (MERGED) — nunca elegible para autofix.
        let d147 = super::super::ci::fetch_pr_ci_diagnosis(repo, 147).unwrap();
        println!(
            "PR #147: state={} head={} overall={} autofix_eligible={} checks={}",
            d147.pr_state,
            &d147.head_sha[..d147.head_sha.len().min(7)],
            d147.overall_state,
            d147.autofix_eligible,
            d147.checks.len()
        );
        assert_eq!(d147.pr_state, "MERGED");
        assert!(!d147.autofix_eligible);

        // 3. Diagnóstico real de PR #148 (OPEN) — lectura de checks reales de GitHub Actions.
        let d148 = super::super::ci::fetch_pr_ci_diagnosis(repo, 148).unwrap();
        println!(
            "PR #148: state={} head={} overall={} autofix_eligible={} checks={}",
            d148.pr_state,
            &d148.head_sha[..d148.head_sha.len().min(7)],
            d148.overall_state,
            d148.autofix_eligible,
            d148.checks.len()
        );
        assert!(!d148.head_sha.is_empty());
    }
}
