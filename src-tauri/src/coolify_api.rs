//! Contrato HTTP de Coolify fijado a `v4.7.10` (ver `tests/fixtures/coolify/v4.7.10/README.md`).
//!
//! DTOs serde de las respuestas publicadas y juicio puro de un despliegue. Sin red ni SQLite:
//! lo que no encaja con el contrato es un error, nunca un valor por defecto optimista.
use serde::Deserialize;

pub const PINNED_TAG: &str = "v4.7.10";

/// Estados de `App\Enums\ApplicationDeploymentStatus` en el tag fijado.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeploymentStatus {
    Queued,
    InProgress,
    Finished,
    Failed,
    CancelledByUser,
    Skipped,
    Unknown(String),
}

impl DeploymentStatus {
    pub fn parse(raw: &str) -> Self {
        match raw.trim() {
            "queued" => Self::Queued,
            "in_progress" => Self::InProgress,
            "finished" => Self::Finished,
            "failed" => Self::Failed,
            "cancelled-by-user" => Self::CancelledByUser,
            "skipped" => Self::Skipped,
            other => Self::Unknown(other.to_string()),
        }
    }
}

/// `ApplicationDeploymentQueue` (solo los campos que usamos; el resto se ignora).
#[derive(Deserialize, Debug, Clone)]
pub struct DeploymentQueue {
    pub id: Option<i64>,
    pub deployment_uuid: Option<String>,
    pub commit: Option<String>,
    pub status: Option<String>,
    pub logs: Option<String>,
    pub created_at: Option<String>,
}

impl DeploymentQueue {
    pub fn uuid(&self) -> &str {
        self.deployment_uuid.as_deref().unwrap_or("").trim()
    }

    pub fn status(&self) -> DeploymentStatus {
        DeploymentStatus::parse(self.status.as_deref().unwrap_or(""))
    }

    fn validated(self) -> Result<Self, String> {
        if self.uuid().is_empty() || self.status.as_deref().is_none_or(|s| s.trim().is_empty()) {
            return Err("coolify_response_unrecognized: falta deployment_uuid o status".into());
        }
        Ok(self)
    }
}

#[derive(Deserialize)]
struct DeployResponse {
    deployments: Vec<DeployItem>,
}

#[derive(Deserialize)]
struct DeployItem {
    resource_uuid: Option<String>,
    deployment_uuid: Option<String>,
}

#[derive(Deserialize)]
struct RollbackResponse {
    deployment_uuid: Option<String>,
}

#[derive(Deserialize)]
struct DeploymentList {
    deployments: Vec<DeploymentQueue>,
}

#[derive(Deserialize)]
struct CancelResponse {
    deployment_uuid: Option<String>,
    status: Option<String>,
}

#[derive(Deserialize)]
struct RollbackImages {
    images: Vec<RollbackImage>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct RollbackImage {
    pub tag: String,
    pub created_at: Option<String>,
    pub is_current: Option<bool>,
    pub source: Option<String>,
}

#[derive(Deserialize)]
struct LogEntry {
    output: Option<String>,
    hidden: Option<bool>,
}

fn unrecognized(what: &str, e: impl std::fmt::Display) -> String {
    format!("coolify_response_unrecognized: {what}: {e}")
}

/// `POST /deploy`: el `deployment_uuid` del elemento cuyo `resource_uuid` es nuestra aplicación.
pub fn parse_deploy_response(body: &str, app_uuid: &str) -> Result<String, String> {
    let resp: DeployResponse = serde_json::from_str(body).map_err(|e| unrecognized("deploy", e))?;
    let mut matching = resp
        .deployments
        .into_iter()
        .filter(|d| d.resource_uuid.as_deref().map(str::trim) == Some(app_uuid));
    let item = matching.next().ok_or_else(|| {
        "coolify_response_unrecognized: deploy sin la aplicación solicitada".to_string()
    })?;
    if matching.next().is_some() {
        return Err(
            "coolify_response_unrecognized: deploy ambiguo con varios UUID para la aplicación"
                .into(),
        );
    }
    item.deployment_uuid
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
        .ok_or_else(|| {
            "coolify_response_unrecognized: deploy sin deployment_uuid para la aplicación"
                .to_string()
        })
}

/// `POST /applications/{uuid}/rollback`.
pub fn parse_rollback_response(body: &str) -> Result<String, String> {
    let resp: RollbackResponse =
        serde_json::from_str(body).map_err(|e| unrecognized("rollback", e))?;
    resp.deployment_uuid
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
        .ok_or_else(|| "coolify_response_unrecognized: rollback sin deployment_uuid".to_string())
}

/// `GET /deployments/{uuid}`: objeto suelto.
pub fn parse_deployment(body: &str) -> Result<DeploymentQueue, String> {
    serde_json::from_str::<DeploymentQueue>(body)
        .map_err(|e| unrecognized("deployment", e))?
        .validated()
}

/// `GET /deployments/applications/{uuid}`: `{count, deployments}`. Todo elemento debe ser interpretable.
pub fn parse_deployment_list(body: &str) -> Result<Vec<DeploymentQueue>, String> {
    let list: DeploymentList =
        serde_json::from_str(body).map_err(|e| unrecognized("listado", e))?;
    list.deployments
        .into_iter()
        .map(|d| {
            let d = d.validated()?;
            if d.created_at.as_deref().is_none_or(|s| s.trim().is_empty()) {
                return Err("coolify_response_unrecognized: elemento sin created_at".to_string());
            }
            Ok(d)
        })
        .collect()
}

/// `POST /deployments/{uuid}/cancel`: solo es cancelación confirmada con el uuid pedido y `cancelled-by-user`.
pub fn parse_cancel_response(body: &str, deployment_uuid: &str) -> Result<(), String> {
    let resp: CancelResponse = serde_json::from_str(body).map_err(|e| unrecognized("cancel", e))?;
    if resp.deployment_uuid.as_deref().map(str::trim) != Some(deployment_uuid) {
        return Err("coolify_response_unrecognized: cancel con deployment_uuid distinto".into());
    }
    match resp.status.as_deref().map(DeploymentStatus::parse) {
        Some(DeploymentStatus::CancelledByUser) => Ok(()),
        other => Err(format!(
            "coolify_response_unrecognized: cancel con status {other:?}"
        )),
    }
}

/// `GET /applications/{uuid}/rollback-images`.
pub fn parse_rollback_images(body: &str) -> Result<Vec<RollbackImage>, String> {
    let resp: RollbackImages =
        serde_json::from_str(body).map_err(|e| unrecognized("rollback-images", e))?;
    Ok(resp
        .images
        .into_iter()
        .filter(|i| !i.tag.trim().is_empty())
        .collect())
}

#[derive(Deserialize)]
struct ApplicationStatus {
    status: Option<String>,
}

/// `GET /applications/{uuid}`: solo el campo `status` (texto libre de Coolify, p. ej. `running:healthy`).
pub fn parse_application_status(body: &str) -> Option<String> {
    serde_json::from_str::<ApplicationStatus>(body)
        .ok()
        .and_then(|a| a.status)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// `logs` es un JSON con entradas `{output, hidden}`; las ocultas pueden llevar secretos y se descartan.
/// Si no tiene esa forma se devuelve tal cual (el llamador lo sanea igualmente).
pub fn visible_logs(raw: &str) -> String {
    match serde_json::from_str::<Vec<LogEntry>>(raw) {
        Ok(entries) => entries
            .into_iter()
            .filter(|e| e.hidden != Some(true))
            .filter_map(|e| e.output)
            .collect::<Vec<_>>()
            .join("\n"),
        Err(_) => raw.to_string(),
    }
}

/// Coolify guarda en `commit` el SHA completo de 40 caracteres cuando el job resuelve la rama (`HEAD` mientras
/// está en cola). La aprobación admite SHA abreviados (>= 7 hex), así que se acepta el prefijo: el SHA aprobado
/// debe ser prefijo del observado y el observado debe ser hex de al menos 7 caracteres (`HEAD` o vacío no valen).
/// En rollback el `commit` es la etiqueta de imagen pedida y se compara exacta.
pub fn commit_matches(expected_sha: &str, expected_tag: Option<&str>, observed: &str) -> bool {
    let observed = observed.trim();
    if let Some(tag) = expected_tag.map(str::trim).filter(|t| !t.is_empty()) {
        return observed == tag && commit_matches(expected_sha, None, tag);
    }
    let expected = expected_sha.trim().to_ascii_lowercase();
    let observed = observed.to_ascii_lowercase();
    expected.len() >= 7
        && expected.len() <= 40
        && expected.bytes().all(|b| b.is_ascii_hexdigit())
        && observed.len() == 40
        && observed.bytes().all(|b| b.is_ascii_hexdigit())
        && observed.starts_with(&expected)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Judgement {
    /// `finished` y el commit observado es el autorizado.
    Verified,
    /// `queued` / `in_progress`.
    NotReady(String),
    /// `failed`, `cancelled-by-user` o `skipped`.
    Failed(String),
    /// `finished` pero con otro commit: el despliegue ocurrió, no es el aprobado.
    Mismatch {
        expected: String,
        observed: String,
    },
    UuidMismatch {
        expected: String,
        observed: String,
    },
    /// Hay digest autorizado y esta API no lo expone: no se puede afirmar éxito.
    DigestUnverifiable,
    /// Estado fuera del enum conocido.
    UnknownStatus(String),
}

pub struct Expectation<'a> {
    pub deployment_uuid: &'a str,
    pub revision_sha: &'a str,
    /// Etiqueta de imagen SHA completo de un rollback.
    pub rollback_tag: Option<&'a str>,
    pub image_digest: Option<&'a str>,
}

pub fn judge(q: &DeploymentQueue, exp: &Expectation) -> Judgement {
    if q.uuid() != exp.deployment_uuid {
        return Judgement::UuidMismatch {
            expected: exp.deployment_uuid.into(),
            observed: q.uuid().into(),
        };
    }
    match q.status() {
        DeploymentStatus::Queued => Judgement::NotReady("queued".into()),
        DeploymentStatus::InProgress => Judgement::NotReady("in_progress".into()),
        DeploymentStatus::Failed => Judgement::Failed("failed".into()),
        DeploymentStatus::CancelledByUser => Judgement::Failed("cancelled-by-user".into()),
        DeploymentStatus::Skipped => Judgement::Failed("skipped".into()),
        DeploymentStatus::Unknown(s) => Judgement::UnknownStatus(s),
        DeploymentStatus::Finished => {
            let observed = q.commit.as_deref().unwrap_or("").trim();
            if !commit_matches(exp.revision_sha, exp.rollback_tag, observed) {
                return Judgement::Mismatch {
                    expected: exp.revision_sha.into(),
                    observed: observed.into(),
                };
            }
            if exp.image_digest.is_some() {
                return Judgement::DigestUnverifiable;
            }
            Judgement::Verified
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    macro_rules! fx {
        ($n:literal) => {
            include_str!(concat!("../tests/fixtures/coolify/v4.7.10/", $n))
        };
    }

    const APP: &str = "app0uuid0000000000000001";
    const DEP: &str = "dpl0uuid0000000000000001";
    const SHA40: &str = "0123456789abcdef0123456789abcdef01234567";

    fn exp<'a>(sha: &'a str) -> Expectation<'a> {
        Expectation {
            deployment_uuid: DEP,
            revision_sha: sha,
            rollback_tag: None,
            image_digest: None,
        }
    }

    // --- Los ejemplos cumplen el schema publicado (fuente independiente del consumidor) ---

    fn resolve<'a>(root: &'a Value, schema: &'a Value) -> &'a Value {
        match schema.get("$ref").and_then(Value::as_str) {
            Some(r) => {
                let mut cur = root;
                for part in r.trim_start_matches("#/").split('/') {
                    cur = &cur[part];
                }
                cur
            }
            None => schema,
        }
    }

    fn check(root: &Value, schema: &Value, v: &Value, at: &str) {
        let schema = resolve(root, schema);
        let nullable = schema.get("nullable").and_then(Value::as_bool) == Some(true);
        if v.is_null() {
            assert!(nullable, "{at}: null no admitido por el schema");
            return;
        }
        match schema.get("type").and_then(Value::as_str) {
            Some("object") => {
                let obj = v
                    .as_object()
                    .unwrap_or_else(|| panic!("{at}: se esperaba objeto"));
                let props = schema.get("properties").and_then(Value::as_object);
                for (k, val) in obj {
                    let sub = props
                        .and_then(|p| p.get(k))
                        .unwrap_or_else(|| panic!("{at}.{k}: no existe en el schema"));
                    check(root, sub, val, &format!("{at}.{k}"));
                }
            }
            Some("array") => {
                let arr = v
                    .as_array()
                    .unwrap_or_else(|| panic!("{at}: se esperaba array"));
                for (i, item) in arr.iter().enumerate() {
                    check(root, &schema["items"], item, &format!("{at}[{i}]"));
                }
            }
            Some("string") => assert!(v.is_string(), "{at}: se esperaba string"),
            Some("integer") => assert!(v.is_i64(), "{at}: se esperaba integer"),
            Some("boolean") => assert!(v.is_boolean(), "{at}: se esperaba boolean"),
            _ => {}
        }
    }

    fn response_schema<'a>(root: &'a Value, path: &str, method: &str, code: &str) -> &'a Value {
        &root["paths"][path][method]["responses"][code]["content"]["application/json"]["schema"]
    }

    #[test]
    fn fixtures_conform_to_published_openapi_extract() {
        let root: Value = serde_json::from_str(fx!("openapi-extract.json")).unwrap();
        let cases: [(&str, &str, &str, &str, &str); 12] = [
            (
                fx!("deploy-200.json"),
                "/deploy",
                "post",
                "200",
                "deploy-200",
            ),
            (
                fx!("deploy-200-other-resource.json"),
                "/deploy",
                "post",
                "200",
                "deploy-other",
            ),
            (
                fx!("rollback-200.json"),
                "/applications/{uuid}/rollback",
                "post",
                "200",
                "rollback-200",
            ),
            (
                fx!("rollback-images-200.json"),
                "/applications/{uuid}/rollback-images",
                "get",
                "200",
                "images",
            ),
            (
                fx!("deployment-queued.json"),
                "/deployments/{uuid}",
                "get",
                "200",
                "queued",
            ),
            (
                fx!("deployment-in-progress.json"),
                "/deployments/{uuid}",
                "get",
                "200",
                "in-progress",
            ),
            (
                fx!("deployment-finished.json"),
                "/deployments/{uuid}",
                "get",
                "200",
                "finished",
            ),
            (
                fx!("deployment-failed.json"),
                "/deployments/{uuid}",
                "get",
                "200",
                "failed",
            ),
            (
                fx!("deployment-cancelled.json"),
                "/deployments/{uuid}",
                "get",
                "200",
                "cancelled",
            ),
            (
                fx!("deployments-by-app-200.json"),
                "/deployments/applications/{uuid}",
                "get",
                "200",
                "list",
            ),
            (
                fx!("deployments-running-200.json"),
                "/deployments",
                "get",
                "200",
                "running",
            ),
            (
                fx!("cancel-200.json"),
                "/deployments/{uuid}/cancel",
                "post",
                "200",
                "cancel",
            ),
        ];
        for (body, path, method, code, name) in cases {
            let v: Value = serde_json::from_str(body).unwrap();
            check(&root, response_schema(&root, path, method, code), &v, name);
        }
        // Los extras de estado y de commit usan el mismo schema.
        for body in [
            fx!("deployment-skipped.json"),
            fx!("deployment-finished-other-commit.json"),
        ] {
            let v: Value = serde_json::from_str(body).unwrap();
            check(
                &root,
                response_schema(&root, "/deployments/{uuid}", "get", "200"),
                &v,
                "extra",
            );
        }
    }

    #[test]
    fn fixture_statuses_are_in_the_pinned_enum_source() {
        let php = fx!("ApplicationDeploymentStatus.php");
        for f in [
            fx!("deployment-queued.json"),
            fx!("deployment-in-progress.json"),
            fx!("deployment-finished.json"),
            fx!("deployment-failed.json"),
            fx!("deployment-cancelled.json"),
            fx!("deployment-skipped.json"),
        ] {
            let st = serde_json::from_str::<Value>(f).unwrap()["status"]
                .as_str()
                .unwrap()
                .to_string();
            assert!(
                php.contains(&format!("= '{st}';")),
                "{st} no está en el enum fijado"
            );
            assert!(
                !matches!(DeploymentStatus::parse(&st), DeploymentStatus::Unknown(_)),
                "{st}"
            );
        }
    }

    #[test]
    fn pinned_api_has_commit_pinning_and_rollback_endpoints() {
        let root: Value = serde_json::from_str(fx!("openapi-extract.json")).unwrap();
        assert!(
            root["paths"]["/applications/{uuid}"]["patch"]["requestBody_properties_extract"]
                ["git_commit_sha"]
                .is_object()
        );
        assert_eq!(
            root["paths"]["/applications/{uuid}/rollback"]["post"]["requestBody"]["content"]
                ["application/json"]["schema"]["required"],
            serde_json::json!(["commit"])
        );
        // POST /deploy no declara cuerpo: el SHA no viaja en el despliegue.
        assert!(root["paths"]["/deploy"]["post"]
            .get("requestBody")
            .is_none());
    }

    // --- Parsers ---

    #[test]
    fn deploy_response_picks_deployment_of_our_resource() {
        assert_eq!(
            parse_deploy_response(fx!("deploy-200.json"), APP).unwrap(),
            DEP
        );
        assert!(parse_deploy_response(fx!("deploy-200-other-resource.json"), APP).is_err());
    }

    #[test]
    fn non_contract_shapes_are_rejected() {
        let dokploy = fx!("negative-dokploy-deploy.json");
        assert!(parse_deploy_response(dokploy, APP).is_err());
        assert!(parse_rollback_response(dokploy).is_err());
        assert!(parse_deployment(fx!("negative-dokploy-status.json")).is_err());
        assert!(parse_deployment_list(dokploy).is_err());
        assert!(
            parse_deployment_list("[]").is_err(),
            "array raíz no es el listado por aplicación"
        );
        assert!(parse_deploy_response(r#"{"deployments":[]}"#, APP).is_err());
        assert!(parse_deploy_response("<html>502</html>", APP).is_err());
        assert!(parse_cancel_response(r#"{"ok":true}"#, DEP).is_err());
        assert!(parse_rollback_images(dokploy).is_err());
    }

    #[test]
    fn list_cancel_rollback_and_images_parse_published_shapes() {
        let list = parse_deployment_list(fx!("deployments-by-app-200.json")).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].uuid(), DEP);
        assert_eq!(
            parse_rollback_response(fx!("rollback-200.json")).unwrap(),
            "dpl0uuid0000000000000002"
        );
        parse_cancel_response(fx!("cancel-200.json"), DEP).unwrap();
        assert!(parse_cancel_response(fx!("cancel-200.json"), "otro").is_err());
        assert!(parse_cancel_response(fx!("cancel-400.json"), DEP).is_err());
        let images = parse_rollback_images(fx!("rollback-images-200.json")).unwrap();
        assert_eq!(images.len(), 3);
        assert_eq!(images[0].is_current, Some(true));
    }

    #[test]
    fn hidden_log_entries_are_dropped() {
        let q = parse_deployment(fx!("deployment-finished.json")).unwrap();
        let logs = visible_logs(q.logs.as_deref().unwrap());
        assert_eq!(logs, "Build ok\nContainer up");
        assert_eq!(visible_logs("texto plano"), "texto plano");
    }

    // --- Juicio ---

    #[test]
    fn finished_with_matching_commit_verifies_and_abbreviations_follow_the_documented_prefix_rule()
    {
        let q = parse_deployment(fx!("deployment-finished.json")).unwrap();
        assert_eq!(judge(&q, &exp(SHA40)), Judgement::Verified);
        assert_eq!(judge(&q, &exp("0123456")), Judgement::Verified);
        assert_eq!(judge(&q, &exp("0123456789ABCDEF")), Judgement::Verified);
        // Menos de 7 caracteres, o SHA distinto: no.
        assert!(matches!(
            judge(&q, &exp("012345")),
            Judgement::Mismatch { .. }
        ));
        assert!(matches!(
            judge(&q, &exp("0123457")),
            Judgement::Mismatch { .. }
        ));
    }

    #[test]
    fn finished_with_other_commit_is_a_mismatch_not_success() {
        let q = parse_deployment(fx!("deployment-finished-other-commit.json")).unwrap();
        assert!(matches!(judge(&q, &exp(SHA40)), Judgement::Mismatch { .. }));
    }

    #[test]
    fn head_or_missing_commit_never_verifies() {
        let mut q = parse_deployment(fx!("deployment-finished.json")).unwrap();
        for c in [Some("HEAD".to_string()), Some(String::new()), None] {
            q.commit = c;
            assert!(matches!(
                judge(&q, &exp("0123456")),
                Judgement::Mismatch { .. }
            ));
        }
    }

    #[test]
    fn non_terminal_and_failed_statuses_are_classified() {
        let not_ready = [
            fx!("deployment-queued.json"),
            fx!("deployment-in-progress.json"),
        ];
        for f in not_ready {
            assert!(matches!(
                judge(&parse_deployment(f).unwrap(), &exp(SHA40)),
                Judgement::NotReady(_)
            ));
        }
        let failed = [
            fx!("deployment-failed.json"),
            fx!("deployment-cancelled.json"),
            fx!("deployment-skipped.json"),
        ];
        for f in failed {
            assert!(matches!(
                judge(&parse_deployment(f).unwrap(), &exp(SHA40)),
                Judgement::Failed(_)
            ));
        }
        let mut q = parse_deployment(fx!("deployment-finished.json")).unwrap();
        q.status = Some("done".into());
        assert_eq!(
            judge(&q, &exp(SHA40)),
            Judgement::UnknownStatus("done".into())
        );
    }

    #[test]
    fn other_deployment_uuid_digest_and_rollback_tag_rules() {
        let q = parse_deployment(fx!("deployment-finished.json")).unwrap();
        let other = Expectation {
            deployment_uuid: "otro",
            ..exp(SHA40)
        };
        assert!(matches!(judge(&q, &other), Judgement::UuidMismatch { .. }));
        let with_digest = Expectation {
            image_digest: Some("sha256:aaa"),
            ..exp(SHA40)
        };
        assert_eq!(judge(&q, &with_digest), Judgement::DigestUnverifiable);
        let rb_ok = Expectation {
            rollback_tag: Some(SHA40),
            ..exp(SHA40)
        };
        assert_eq!(judge(&q, &rb_ok), Judgement::Verified);
        let rb_bad = Expectation {
            rollback_tag: Some("otra-etiqueta"),
            ..exp(SHA40)
        };
        assert!(matches!(judge(&q, &rb_bad), Judgement::Mismatch { .. }));
    }
}
