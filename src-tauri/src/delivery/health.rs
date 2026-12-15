use std::path::{Component, Path};
use std::sync::Mutex;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};

use crate::{err, p5_process, AppState, CmdResult};

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS health_runs (
            id INTEGER PRIMARY KEY, project TEXT NOT NULL, session INTEGER REFERENCES sessions(id),
            task INTEGER REFERENCES tasks(id), tool TEXT NOT NULL, version TEXT, source TEXT NOT NULL,
            revision TEXT, digest TEXT, outcome TEXT NOT NULL, observed INTEGER NOT NULL DEFAULT(unixepoch())
         );
         CREATE INDEX IF NOT EXISTS health_scope ON health_runs(project,session,id);
         CREATE UNIQUE INDEX IF NOT EXISTS health_import ON health_runs(project,ifnull(session,0),digest) WHERE digest IS NOT NULL;
         CREATE TABLE IF NOT EXISTS health_findings (
            run INTEGER NOT NULL REFERENCES health_runs(id) ON DELETE CASCADE, fingerprint TEXT NOT NULL,
            path TEXT, line INTEGER, rule TEXT NOT NULL, severity TEXT NOT NULL,
            PRIMARY KEY(run,fingerprint)
         );
         CREATE TABLE IF NOT EXISTS health_resolution (
            project TEXT NOT NULL, scope INTEGER NOT NULL, fingerprint TEXT NOT NULL,
            status TEXT NOT NULL, resolution TEXT NOT NULL, PRIMARY KEY(project,scope,fingerprint)
         );",
    )?;
    // Título de la regla en el catálogo de la herramienta (aditivo).
    let has_title: i64 = conn.query_row("SELECT count(*) FROM pragma_table_info('health_findings') WHERE name='title'", [], |r| r.get(0))?;
    if has_title == 0 {
        conn.execute_batch("ALTER TABLE health_findings ADD COLUMN title TEXT")?;
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Finding {
    fingerprint: String,
    path: Option<String>,
    line: Option<u32>,
    rule: String,
    title: Option<String>,
    severity: String,
    previous: bool,
    status: String,
    resolution: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    id: i64,
    task: Option<i64>,
    tool: String,
    version: Option<String>,
    source: String,
    revision: Option<String>,
    digest: Option<String>,
    outcome: String,
    observed: i64,
    findings: Vec<Finding>,
}

struct Evidence {
    tool: String,
    version: Option<String>,
    source: String,
    revision: Option<String>,
    digest: Option<String>,
    outcome: &'static str,
    findings: Vec<Finding>,
}

fn relative(path: &str) -> Option<String> {
    let path = path.replace('\\', "/");
    let path = path.strip_prefix("./").unwrap_or(&path);
    if path.is_empty() || path.len() > 1024 || path.contains([':', '%']) || path.chars().any(char::is_control)
        || !Path::new(path).components().all(|part| matches!(part, Component::Normal(_)))
    {
        return None;
    }
    Some(path.into())
}

fn report_path(uri: &str, base: Option<&str>, cwd: &Path) -> Option<String> {
    let absolute = tauri::Url::parse(uri).ok().or_else(|| base.and_then(|base| tauri::Url::parse(base).ok()?.join(uri).ok()));
    if let Some(url) = absolute {
        let path = url.to_file_path().ok()?;
        return relative(path.strip_prefix(cwd).ok()?.to_str()?);
    }
    let decoded = percent_encoding::percent_decode_str(uri).decode_utf8().ok()?;
    let path = Path::new(decoded.as_ref());
    if path.is_absolute() {
        return relative(path.strip_prefix(cwd).ok()?.to_str()?);
    }
    relative(&decoded)
}

fn finding(tool: &str, path: Option<String>, line: Option<u32>, rule: &str, severity: &str) -> Finding {
    let fingerprint = format!("{:x}", Sha256::digest(json!([tool, path, line, rule]).to_string()));
    Finding { fingerprint, path, line, rule: rule.into(), title: None, severity: severity.into(), previous: false,
        status: "open".into(), resolution: String::new() }
}

fn revision(value: &str) -> Option<String> {
    super::ci::full_sha(value)
}

fn identifier(value: &str) -> Option<&str> {
    (!value.is_empty() && value.len() <= 180 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b" -_.:/@#".contains(&b)))
        .then_some(value)
}

/// Descripción corta de la regla en el catálogo de la herramienta. Es texto
/// estático de la regla, no del resultado: una línea, sin controles, acotada.
fn rule_title(rule: Option<&Value>) -> Option<String> {
    let text = rule?["shortDescription"]["text"].as_str()?.trim();
    (!text.is_empty() && text.chars().count() <= 160 && !text.chars().any(char::is_control)).then(|| text.into())
}

fn parse_sarif(report: &str, cwd: &Path) -> CmdResult<Vec<Evidence>> {
    let doc: Value = serde_json::from_str(report).map_err(|_| "informe SARIF JSON inválido")?;
    if doc["version"] != "2.1.0" {
        return Err("se requiere SARIF 2.1.0".into());
    }
    let runs = doc["runs"].as_array().filter(|r| !r.is_empty() && r.len() <= 32).ok_or("el informe debe contener entre 1 y 32 ejecuciones")?;
    let hash = format!("{:x}", Sha256::digest(report));
    let mut evidence = Vec::new();
    for (index, run) in runs.iter().enumerate() {
        let driver = &run["tool"]["driver"];
        let tool = driver["name"].as_str().and_then(identifier).ok_or("falta el nombre válido de la herramienta")?;
        let version = driver["semanticVersion"].as_str().or(driver["version"].as_str()).and_then(identifier).map(str::to_owned);
        let mut findings = Vec::new();
        if !run["results"].is_null() && !run["results"].is_array() {
            return Err("resultados SARIF inválidos".into());
        }
        for result in run["results"].as_array().into_iter().flatten() {
            if findings.len() >= 5000 {
                return Err("el informe supera 5000 hallazgos por ejecución".into());
            }
            if matches!(result["kind"].as_str(), Some("pass" | "notApplicable")) { continue; }
            let referenced = result["ruleIndex"].as_u64().and_then(|index| usize::try_from(index).ok())
                .and_then(|index| driver["rules"].get(index)).or_else(|| {
                    let id = result["ruleId"].as_str()?;
                    driver["rules"].as_array()?.iter().find(|rule| rule["id"] == id)
                });
            let rule = result["ruleId"].as_str().or_else(|| referenced?["id"].as_str())
                .and_then(identifier).unwrap_or("regla sin identificador");
            let location = &result["locations"][0]["physicalLocation"];
            let artifact = &location["artifactLocation"];
            let uri = artifact["uri"].as_str().or_else(|| {
                let index = usize::try_from(artifact["index"].as_u64()?).ok()?;
                run["artifacts"].get(index)?["location"]["uri"].as_str()
            });
            let base = artifact["uriBaseId"].as_str().and_then(|id| run["originalUriBaseIds"][id]["uri"].as_str());
            let path = uri.and_then(|uri| report_path(uri, base, cwd));
            let line = location["region"]["startLine"].as_u64().and_then(|n| u32::try_from(n).ok()).filter(|n| *n > 0);
            let severity = match result["level"].as_str().or_else(|| referenced?["defaultConfiguration"]["level"].as_str()) {
                Some("error") => "error",
                Some("warning") | None => "warning",
                Some("note") => "note",
                _ => "unknown",
            };
            // Keep machine evidence and the report digest. Raw SARIF messages
            // and snippets can contain secret values and are never retained.
            let mut item = finding(tool, path, line, rule, severity);
            item.title = rule_title(referenced);
            findings.push(item);
        }
        let rev = run["versionControlProvenance"][0]["revisionId"].as_str().and_then(revision);
        let success = run["invocations"].as_array().filter(|items| !items.is_empty())
            .map(|items| items.iter().all(|item| item["executionSuccessful"] == true));
        let outcome = if success == Some(false) { "incomplete" } else if !findings.is_empty() { "findings" }
            else if success == Some(true) { "passed" } else { "unknown" };
        evidence.push(Evidence { tool: tool.into(), version, source: "SARIF 2.1.0".into(), revision: rev,
            digest: Some(format!("{hash}:{index}")), outcome, findings });
    }
    Ok(evidence)
}

/// Política de retención en SQLite (HALL-144): conserva hasta 100 ejecuciones
/// recientes por ámbito y 90 días de histórico, preservando siempre la última
/// ejecución de cada herramienta (invariante F11).
pub const MAX_RUNS_PER_SCOPE: i64 = 100;
pub const RETENTION_SECONDS: i64 = 90 * 24 * 3600;

/// Resumen de la puerta de entrega SARIF/salud ligado a un `head_sha` exacto (HALL-144).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SarifGateSummary {
    pub head_sha: String,
    pub open_errors: usize,
    pub open_warnings: usize,
    pub failed_checks: usize,
    pub matching_runs: usize,
    pub stale_runs: usize,
    pub blocking: bool,
    pub detail: String,
}

/// Aplica la política de retención sobre `health_runs`, cascada sobre
/// `health_findings` y limpia resoluciones huérfanas de `health_resolution`.
pub fn enforce_retention(conn: &Connection, project: &str, session: Option<i64>) -> CmdResult<usize> {
    enforce_retention_with_limits(conn, project, session, MAX_RUNS_PER_SCOPE, RETENTION_SECONDS)
}

fn enforce_retention_with_limits(
    conn: &Connection,
    project: &str,
    session: Option<i64>,
    max_runs: i64,
    retention_secs: i64,
) -> CmdResult<usize> {
    let deleted = conn
        .execute(
            "DELETE FROM health_runs
             WHERE project = ?1 AND session IS ?2
               AND id NOT IN (
                   SELECT max(id) FROM health_runs
                   WHERE project = ?1 AND session IS ?2
                   GROUP BY tool
               )
               AND (
                   id NOT IN (
                       SELECT id FROM health_runs
                       WHERE project = ?1 AND session IS ?2
                       ORDER BY id DESC LIMIT ?3
                   )
                   OR observed < (unixepoch() - ?4)
               )",
            params![project, session, max_runs.max(1), retention_secs.max(1)],
        )
        .map_err(err)?;

    let scope = session.unwrap_or(0);
    conn.execute(
        "DELETE FROM health_resolution
         WHERE project = ?1 AND scope = ?2
           AND fingerprint NOT IN (
               SELECT f.fingerprint
               FROM health_findings f
               JOIN health_runs r ON r.id = f.run
               WHERE r.project = ?1 AND ifnull(r.session, 0) = ?2
           )",
        params![project, scope],
    )
    .map_err(err)?;

    Ok(deleted)
}

/// Evalúa los hallazgos SARIF y comprobaciones locales vinculadas exactamente a `head_sha`.
/// Las ejecuciones de otros SHAs se contabilizan como `stale_runs` y nunca certifican ni bloquean el nuevo SHA.
pub fn gate_summary(
    conn: &Connection,
    project: &str,
    session: Option<i64>,
    head_sha: &str,
) -> CmdResult<SarifGateSummary> {
    let latest_ids: Vec<(i64, Option<String>, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, revision, outcome
                 FROM health_runs
                 WHERE project = ?1 AND (?2 IS NULL OR session IS ?2)
                   AND id IN (
                       SELECT max(id) FROM health_runs
                       WHERE project = ?1 AND (?2 IS NULL OR session IS ?2)
                       GROUP BY tool, ifnull(session, 0)
                   )",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map(params![project, session], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(err)?;
        rows.collect::<rusqlite::Result<_>>().map_err(err)?
    };

    let mut matching_runs = 0usize;
    let mut stale_runs = 0usize;
    let mut failed_checks = 0usize;
    let mut open_errors = 0usize;
    let mut open_warnings = 0usize;

    let mut finding_stmt = conn
        .prepare(
            "SELECT f.severity, COALESCE(s.status, 'open')
             FROM health_findings f
             JOIN health_runs r ON r.id = f.run
             LEFT JOIN health_resolution s
               ON s.fingerprint = f.fingerprint AND s.project = r.project AND s.scope = ifnull(r.session, 0)
             WHERE f.run = ?1",
        )
        .map_err(err)?;

    // Correlación exacta del commit, sin depender de mayúsculas (LAR-10).
    for (run_id, rev, outcome) in latest_ids {
        if !rev.as_deref().is_some_and(|rev| rev.eq_ignore_ascii_case(head_sha)) {
            stale_runs += 1;
            continue;
        }
        matching_runs += 1;
        if outcome == "failed" {
            failed_checks += 1;
        }
        let rows = finding_stmt
            .query_map([run_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(err)?;
        for item in rows {
            let (severity, status) = item.map_err(err)?;
            if status == "open" {
                match severity.as_str() {
                    "error" => open_errors += 1,
                    "warning" => open_warnings += 1,
                    _ => {}
                }
            }
        }
    }

    let blocking = open_errors > 0;
    let short_sha: String = head_sha.chars().take(7).collect();
    let detail = if blocking {
        format!(
            "puerta de entrega bloqueada: {open_errors} hallazgo(s) SARIF de severidad error sin resolver en {short_sha}"
        )
    } else if matching_runs == 0 {
        format!("sin ejecuciones de salud/SARIF registradas para {short_sha} ({stale_runs} de revisiones previas)")
    } else {
        format!(
            "salud verificada en {short_sha}: {matching_runs} ejecución(es), 0 errores abiertos, {open_warnings} aviso(s)"
        )
    };

    Ok(SarifGateSummary {
        head_sha: head_sha.to_string(),
        open_errors,
        open_warnings,
        failed_checks,
        matching_runs,
        stale_runs,
        blocking,
        detail,
    })
}

fn save(conn: &Connection, project: &str, session: Option<i64>, task: Option<i64>, items: Vec<Evidence>) -> CmdResult<()> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    for item in items {
        let inserted = tx.execute(
            "INSERT INTO health_runs(project,session,task,tool,version,source,revision,digest,outcome)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT DO NOTHING",
            params![project,session,task,item.tool,item.version,item.source,item.revision,item.digest,item.outcome],
        ).map_err(err)?;
        if inserted == 0 { continue; }
        let id = tx.last_insert_rowid();
        for row in item.findings {
            tx.execute("INSERT INTO health_findings(run,fingerprint,path,line,rule,severity,title) VALUES(?1,?2,?3,?4,?5,?6,?7)
                        ON CONFLICT(run,fingerprint) DO UPDATE SET severity=excluded.severity WHERE excluded.severity='error'",
                params![id,row.fingerprint,row.path,row.line,row.rule,row.severity,row.title]).map_err(err)?;
        }
    }
    tx.commit().map_err(err)?;
    let _ = enforce_retention(conn, project, session);
    Ok(())
}

/// Hallazgo de un informe de capacidad (p. ej. Grim Prompter): ruta, línea,
/// severidad y título de la sección. No se guarda el texto del informe.
pub(crate) struct ReportFinding { pub path: String, pub line: u32, pub severity: &'static str, pub title: Option<String> }

/// Registra en Entrega los hallazgos de un informe generado por una capacidad,
/// vinculados a la revisión comprobada. El digest evita duplicados.
#[allow(clippy::too_many_arguments)]
pub(crate) fn import_report(conn: &Connection, project: &str, session: Option<i64>, task: Option<i64>, tool: &str, version: &str,
    revision: Option<String>, digest: String, rows: Vec<ReportFinding>) -> CmdResult<()> {
    let findings = rows.into_iter().map(|row| {
        let mut item = finding(tool, Some(row.path), Some(row.line), "threat-model", row.severity);
        item.title = row.title;
        item
    }).collect::<Vec<_>>();
    let outcome = if findings.is_empty() { "passed" } else { "findings" };
    save(conn, project, session, task, vec![Evidence { tool: tool.into(), version: Some(version.into()), source: "Informe de capacidad".into(),
        revision: revision.as_deref().and_then(self::revision), digest: Some(digest), outcome, findings }])
}

/// H1/B-05: la ruta se valida en disco sin `state.db`; después, un lock corto para la sesión.
fn scope(db: &Mutex<Connection>, project: &str, session: Option<i64>) -> CmdResult<(String, String, Option<i64>)> {
    let project = crate::workspace::project_path_db(db, project)?;
    let conn = db.lock().map_err(err)?;
    if let Some(id) = session {
        let item = crate::db::session(&conn, id).map_err(err)?.filter(|item| item.project == project)
            .ok_or("la sesión no pertenece al proyecto")?;
        let cwd = item.cwd().to_owned();
        let task = crate::tasks::linked(&conn, id).map_err(err)?;
        Ok((project, cwd, task))
    } else {
        Ok((project.clone(), project, None))
    }
}

/// Sesión (abierta o cerrada) que pertenece exactamente al proyecto ya validado.
fn session_in(conn: &Connection, project: &str, session: Option<i64>) -> CmdResult<Option<crate::db::Session>> {
    session.map(|id| {
        crate::db::session_any(conn, id).map_err(err)?.filter(|item| item.project == project)
            .ok_or_else(|| "la sesión no pertenece al proyecto".to_string())
    }).transpose()
}

#[cfg(test)]
fn stored_scope(conn: &Connection, project: &str, session: Option<i64>) -> CmdResult<(String, Option<crate::db::Session>)> {
    let project = crate::workspace::project_path(conn, project)?;
    let item = session_in(conn, &project, session)?;
    Ok((project, item))
}

/// H1/B-05: como `scope`, sin retener `state.db` durante la validación en disco.
fn stored_scope_db(db: &Mutex<Connection>, project: &str, session: Option<i64>) -> CmdResult<(String, Option<crate::db::Session>)> {
    let project = crate::workspace::project_path_db(db, project)?;
    let item = session_in(&*db.lock().map_err(err)?, &project, session)?;
    Ok((project, item))
}

fn list(conn: &Connection, project: &str, session: Option<i64>) -> CmdResult<Vec<Run>> {
    let mut runs = conn.prepare(
        "SELECT id,task,tool,version,source,revision,digest,outcome,observed
         FROM health_runs WHERE project=?1 AND session IS ?2
           AND (id IN (SELECT id FROM health_runs WHERE project=?1 AND session IS ?2 ORDER BY id DESC LIMIT 15)
             -- La última de cada herramienta siempre llega, aunque haya muchas más recientes (F11).
             OR id IN (SELECT max(id) FROM health_runs WHERE project=?1 AND session IS ?2 GROUP BY tool))
         ORDER BY id DESC",
    ).map_err(err)?;
    let mut finding_query = conn.prepare(
        "SELECT f.fingerprint,f.path,f.line,f.rule,f.severity,COALESCE(s.status,'open'),COALESCE(s.resolution,''),
         EXISTS(SELECT 1 FROM health_findings p JOIN health_runs r ON r.id=p.run
                WHERE r.project=?1 AND r.session IS ?2 AND r.id<f.run AND p.fingerprint=f.fingerprint),f.title
         FROM health_findings f LEFT JOIN health_resolution s
           ON s.fingerprint=f.fingerprint AND s.project=?1 AND s.scope=ifnull(?2,0)
         WHERE f.run=?3 ORDER BY CASE f.severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,f.path,f.line",
    ).map_err(err)?;
    let rows = runs.query_map(params![project,session], |r| Ok(Run {
        id: r.get(0)?, task: r.get(1)?, tool: r.get(2)?, version: r.get(3)?, source: r.get(4)?,
        revision: r.get(5)?, digest: r.get(6)?, outcome: r.get(7)?, observed: r.get(8)?, findings: Vec::new(),
    })).map_err(err)?;
    let mut result = Vec::new();
    for run in rows {
        let mut run = run.map_err(err)?;
        run.findings = finding_query.query_map(params![project,session,run.id], |r| Ok(Finding {
            fingerprint:r.get(0)?, path:r.get(1)?, line:r.get(2)?, rule:r.get(3)?, severity:r.get(4)?,
            status:r.get(5)?, resolution:r.get(6)?, previous:r.get(7)?, title:r.get(8)?,
        })).map_err(err)?.collect::<rusqlite::Result<_>>().map_err(err)?;
        result.push(run);
    }
    Ok(result)
}

#[tauri::command]
pub async fn health_list(app: AppHandle, project: String, session: Option<i64>) -> CmdResult<Vec<Run>> {
    crate::background_read(app, move |state| {
        let (project, _) = stored_scope_db(&state.db, &project, session)?;
        let conn = state.db.lock().map_err(err)?;
        list(&conn, &project, session)
    }).await
}

#[tauri::command]
pub async fn health_file(app: AppHandle, project: String, session: Option<i64>, path: String) -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (project, item) = stored_scope_db(&state.db, &project, session)?;
        let cwd = item.as_ref().map_or(project.as_str(), |item| item.cwd());
        let path = relative(&path).ok_or("ruta del hallazgo inválida")?;
        let root = Path::new(&cwd);
        let target = crate::paths::inside(root, &root.join(path))?;
        Ok(crate::paths::to_string(&target))
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn health_import(app: AppHandle, project: String, session: Option<i64>, report: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        if report.len() > 8 * 1024 * 1024 { return Err("el informe supera 8 MiB".into()); }
        let state = app.state::<AppState>();
        let (project, cwd, task) = scope(&state.db, &project, session)?;
        let evidence = parse_sarif(&report, Path::new(&cwd))?;
        let conn = state.db.lock().map_err(err)?;
        save(&conn, &project, session, task, evidence)
    }).await.map_err(err)?
}

fn git_evidence(cwd: &Path) -> CmdResult<Evidence> {
    // No external diff/textconv drivers. Only the diagnostic header escapes
    // the process; added lines may contain secrets.
    let head = crate::pr::value(cwd, &["rev-parse", "--verify", "HEAD"]).ok();
    let mut cmd = crate::cli::command("git");
    cmd.current_dir(cwd).args(["--no-optional-locks", "-c", "color.ui=never", "-c", "core.quotepath=off",
        "diff", "--no-ext-diff", "--no-textconv", "--check"]);
    if head.is_some() { cmd.arg("HEAD"); } else { cmd.arg("--cached"); }
    let output = p5_process::run(cmd, 30)?;
    let text = String::from_utf8_lossy(&output.bytes);
    let findings: Vec<_> = text.lines().filter_map(|row| {
        if row.starts_with('+') { return None; }
        let (location, message) = row.rsplit_once(": ")?;
        if !matches!(message, "trailing whitespace." | "new blank line at EOF." | "leftover conflict marker." |
            "space before tab in indent." | "indent with spaces." | "tab in indent.") { return None; }
        let (path, line) = location.rsplit_once(':')?;
        Some(finding("git", Some(relative(path)?), Some(line.parse().ok()?), message, "warning"))
    }).collect();
    let version = crate::pr::run(cwd, "git", &["--version"]).ok().and_then(|s| identifier(s.trim()).map(str::to_owned));
    let outcome = if output.truncated { "incomplete" } else if !findings.is_empty() { "findings" }
        else if output.success { "passed" } else { "failed" };
    Ok(Evidence { tool: "git".into(), version, source: "diff --check · árbol de trabajo".into(),
        revision: head.as_deref().and_then(revision), digest: None, outcome, findings })
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LocalCheck { Diff, Build, Typecheck, Lint, Test, CargoCheck, CargoTest, CargoClippy }

fn package_manager(manifest: &Value, pnpm_lock: bool) -> &'static str {
    match manifest["packageManager"].as_str().and_then(|value| value.split_once('@')) {
        Some(("pnpm", _)) => "pnpm",
        Some(("npm", _)) => "npm",
        _ if pnpm_lock => "pnpm",
        _ => "npm",
    }
}

fn run_check(cwd: &Path, check: LocalCheck) -> CmdResult<Evidence> {
    let (program, args, source) = match check {
        LocalCheck::Diff => return git_evidence(cwd),
        LocalCheck::CargoCheck | LocalCheck::CargoTest | LocalCheck::CargoClippy => {
            let manifest = ["Cargo.toml", "src-tauri/Cargo.toml"].into_iter()
                .find(|name| cwd.join(name).is_file()).ok_or("no se encontró Cargo.toml")?;
            let subcommand = match check {
                LocalCheck::CargoCheck => "check",
                LocalCheck::CargoTest => "test",
                _ => "clippy",
            };
            ("cargo", vec![subcommand, "--locked", "--offline", "--manifest-path", manifest],
                format!("cargo {subcommand}"))
        }
        check => {
            let script = match check {
                LocalCheck::Build => "build",
                LocalCheck::Typecheck => "typecheck",
                LocalCheck::Lint => "lint",
                _ => "test",
            };
            let manifest = std::fs::read(cwd.join("package.json")).map_err(|_| "no se encontró package.json")?;
            let data: Value = serde_json::from_slice(&manifest).map_err(|_| "package.json inválido")?;
            if data["scripts"][script].as_str().is_none() {
                return Err(format!("el proyecto no declara el script {script}"));
            }
            let program = package_manager(&data, cwd.join("pnpm-lock.yaml").is_file());
            (program, vec!["run", script], format!("{program} run {script}"))
        }
    };
    let command = |args: &[&str]| {
        let mut cmd = crate::cli::command(crate::cli::program(program));
        cmd.current_dir(cwd).args(args).env("CI", "true");
        if let Some(path) = crate::cli::login_path() { cmd.env("PATH", path); }
        cmd
    };
    let head = crate::pr::value(cwd, &["rev-parse", "--verify", "HEAD"]).ok();
    let version = p5_process::run(command(&["--version"]), 10).ok().filter(|out| out.success && !out.truncated)
        .and_then(|out| std::str::from_utf8(&out.bytes).ok().and_then(|s| identifier(s.trim())).map(str::to_owned));
    let outcome = match p5_process::run(command(&args), 180) {
        Ok(result) if result.success => "passed",
        Ok(_) => "failed",
        Err(p5_process::TIMEOUT) => "incomplete",
        Err(error) => return Err(error.into()),
    };
    Ok(Evidence { tool: program.into(), version, source, revision: head.as_deref().and_then(revision),
        digest: None, outcome, findings: Vec::new() })
}

#[tauri::command]
pub async fn health_run(app: AppHandle, project: String, session: Option<i64>, check: LocalCheck) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (project, cwd, task) = scope(&state.db, &project, session)?;
        let evidence = run_check(Path::new(&cwd), check)?;
        let conn = state.db.lock().map_err(err)?;
        save(&conn, &project, session, task, vec![evidence])
    }).await.map_err(err)?
}

#[tauri::command]
pub fn health_resolve(state: State<AppState>, project: String, session: Option<i64>, run: i64, fingerprint: String,
    status: String, resolution: String) -> CmdResult<()> {
    if !matches!(status.as_str(), "open" | "resolved" | "accepted") || resolution.trim().len() > 1200
        || (status != "open" && resolution.trim().is_empty()) {
        return Err("indica una resolución breve para cerrar o aceptar el hallazgo".into());
    }
    let (project, _) = stored_scope_db(&state.db, &project, session)?;
    let conn = state.db.lock().map_err(err)?;
    let changed = conn.execute(
        "INSERT INTO health_resolution(project,scope,fingerprint,status,resolution)
         SELECT r.project,ifnull(r.session,0),f.fingerprint,?5,?6 FROM health_runs r
         JOIN health_findings f ON f.run=r.id WHERE r.project=?1 AND r.session IS ?2 AND r.id=?3 AND f.fingerprint=?4
         ON CONFLICT(project,scope,fingerprint) DO UPDATE SET status=excluded.status,resolution=excluded.resolution",
        params![project,session,run,fingerprint,status,resolution.trim()],
    ).map_err(err)?;
    if changed == 0 { return Err("el hallazgo no pertenece a esta revisión".into()); }
    Ok(())
}

#[tauri::command]
pub async fn health_ci(app: AppHandle, project: String, session: Option<i64>) -> CmdResult<Vec<crate::github::Pull>> {
    crate::background_read(app, move |state| {
        let (project, item) = stored_scope_db(&state.db, &project, session)?;
        let cwd = item.as_ref().map_or(project.as_str(), |item| item.cwd());
        let branch = crate::pr::value(Path::new(cwd), &["symbolic-ref", "--quiet", "--short", "HEAD"]).ok()
            .or_else(|| item.as_ref().and_then(|item| item.branch.clone()));
        let Some(branch) = branch else { return Ok(Vec::new()); };
        let conn = state.db.lock().map_err(err)?;
        crate::github::pulls(&conn, &project, None, &branch)
    }).await
}

#[cfg(test)]
pub(crate) fn tests_import_sarif_for_gate(conn: &Connection, project: &str, report: &str) -> CmdResult<()> {
    let ev = parse_sarif(report, Path::new("/tmp/project"))?;
    save(conn, project, None, None, ev)
}

#[cfg(test)]
#[path = "../../tests/delivery_ci_integrations/health.rs"]
mod v41_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_pnpm_with_a_pin_or_lock_and_preserves_npm_projects() {
        assert_eq!(package_manager(&json!({"packageManager":"pnpm@11.13.1"}), false), "pnpm");
        assert_eq!(package_manager(&json!({}), true), "pnpm");
        assert_eq!(package_manager(&json!({"packageManager":"npm@11.0.0"}), true), "npm");
        assert_eq!(package_manager(&json!({}), false), "npm");
    }

    #[test]
    fn imports_traceable_sarif_and_deduplicates_without_saving_secret_content() {
        let report = json!({"version":"2.1.0","runs":[{"tool":{"driver":{"name":"Semgrep","version":"1.2.3",
            "rules":[{"id":"example.rule","shortDescription":{"text":"Regla de ejemplo"}}]}},
            "results":[{"ruleId":"example.rule","level":"error","message":{"text":"SECRET SAMPLE"},
            "locations":[{"physicalLocation":{"artifactLocation":{"uri":"src/main.rs"},"region":{"startLine":7}}}]}]}]}).to_string();
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        for _ in 0..2 {
            save(&conn, "fixture", None, None, parse_sarif(&report, Path::new("/tmp/project")).unwrap()).unwrap();
        }
        let rows = list(&conn, "fixture", None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].findings[0].path.as_deref(), Some("src/main.rs"));
        assert_eq!(rows[0].findings[0].line, Some(7));
        assert_eq!(rows[0].version.as_deref(), Some("1.2.3"));
        assert_eq!(rows[0].findings[0].title.as_deref(), Some("Regla de ejemplo"));
        assert_eq!(rule_title(Some(&json!({"shortDescription":{"text":"dos\nlíneas"}}))), None);
        assert!(!serde_json::to_string(&rows).unwrap().contains("SECRET SAMPLE"));
        assert!(relative("../outside").is_none());
        assert!(report_path("%2e%2e/outside", None, Path::new("/tmp/project")).is_none());
    }

    #[test]
    fn f11_the_latest_run_of_each_tool_is_listed_even_after_many_other_checks() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let ev = |tool: &str, outcome: &'static str| vec![Evidence {
            tool: tool.into(), version: None, source: "local".into(), revision: Some("H".into()),
            digest: None, outcome, findings: vec![],
        }];
        save(&conn, "fixture", None, None, ev("pnpm test", "failed")).unwrap();
        for _ in 0..20 { save(&conn, "fixture", None, None, ev("git diff --check", "passed")).unwrap(); }
        let rows = list(&conn, "fixture", None).unwrap();
        assert!(rows.iter().any(|r| r.tool == "pnpm test" && r.outcome == "failed"), "el fallo no sale de la ventana");
        assert_eq!(rows.len(), 16, "las 15 últimas más la última de cada herramienta");
    }

    #[test]
    fn reads_closed_evidence_only_within_the_owning_project() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let project = root.join("one");
        let other = root.join("two");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir(&other).unwrap();
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        crate::db::set_setting(&conn, "root", &crate::paths::to_string(&root)).unwrap();
        let project = project.to_str().unwrap();
        let id = crate::db::create_session(&conn, project, "claude", "", &["xavi"]).unwrap().id;
        let (canonical, _) = stored_scope(&conn, project, Some(id)).unwrap();
        save(&conn, &canonical, Some(id), None, vec![Evidence {
            tool: "git".into(), version: None, source: "local".into(), revision: None,
            digest: None, outcome: "passed", findings: vec![],
        }]).unwrap();
        crate::db::close_session(&conn, id).unwrap();

        assert!(crate::db::session(&conn, id).unwrap().is_none());
        let (canonical, item) = stored_scope(&conn, project, Some(id)).unwrap();
        assert_eq!(item.unwrap().id, id);
        assert_eq!(list(&conn, &canonical, Some(id)).unwrap().len(), 1);
        assert!(list(&conn, &canonical, None).unwrap().is_empty());
        assert!(stored_scope(&conn, other.to_str().unwrap(), Some(id)).is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn real_git_check_reports_location_without_worktree_content() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        crate::pr::run(&root,"git",&["init","-q"]).unwrap();
        std::fs::write(root.join("known.txt"), "base\n").unwrap();
        crate::pr::run(&root,"git",&["add","known.txt"]).unwrap();
        crate::pr::run(&root,"git",&["-c","user.name=Fixture","-c","user.email=fixture@example.invalid",
            "-c","commit.gpgsign=false","commit","-qm","base"]).unwrap();
        std::fs::write(root.join("known.txt"), "base\nsensitive content   \n").unwrap();
        let result = git_evidence(&root).unwrap();
        assert_eq!(result.outcome, "findings");
        assert_eq!(result.findings[0].line, Some(2));
        assert!(!serde_json::to_string(&result.findings).unwrap().contains("sensitive content"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sarif_gate_blocks_open_errors_for_matching_sha_and_unblocks_when_resolved_or_sha_changes() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let sha_a = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let sha_b = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        let report = json!({
            "version": "2.1.0",
            "runs": [{
                "tool": { "driver": { "name": "Semgrep", "version": "1.0.0" } },
                "versionControlProvenance": [{ "revisionId": sha_a }],
                "results": [{
                    "ruleId": "sec.sql-injection",
                    "level": "error",
                    "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "src/db.rs" }, "region": { "startLine": 12 } } }]
                }]
            }]
        })
        .to_string();
        let ev = parse_sarif(&report, Path::new("/tmp/project")).unwrap();
        let fp = ev[0].findings[0].fingerprint.clone();
        save(&conn, "fixture", None, None, ev).unwrap();

        let gate_a = gate_summary(&conn, "fixture", None, sha_a).unwrap();
        assert!(gate_a.blocking);
        assert_eq!(gate_a.open_errors, 1);
        assert_eq!(gate_a.matching_runs, 1);

        // Otro SHA no queda bloqueado ni certificado por hallazgos del SHA antiguo.
        let gate_b = gate_summary(&conn, "fixture", None, sha_b).unwrap();
        assert!(!gate_b.blocking);
        assert_eq!(gate_b.matching_runs, 0);
        assert_eq!(gate_b.stale_runs, 1);

        // Resolver el hallazgo desbloquea la puerta para sha_a.
        conn.execute(
            "INSERT INTO health_resolution(project, scope, fingerprint, status, resolution)
             VALUES('fixture', 0, ?1, 'resolved', 'corregido con parámetros preparados')",
            [&fp],
        )
        .unwrap();
        let gate_a_resolved = gate_summary(&conn, "fixture", None, sha_a).unwrap();
        assert!(!gate_a_resolved.blocking);
        assert_eq!(gate_a_resolved.open_errors, 0);
    }

    #[test]
    fn retention_prunes_excess_runs_and_orphaned_resolutions_while_preserving_latest_per_tool() {
        let conn = crate::db::open(Path::new(":memory:")).unwrap();
        let make = |tool: &str, rule: &str| {
            vec![Evidence {
                tool: tool.into(),
                version: None,
                source: "SARIF 2.1.0".into(),
                revision: None,
                digest: None,
                outcome: "findings",
                findings: vec![finding(tool, Some("a.rs".into()), Some(1), rule, "warning")],
            }]
        };
        save(&conn, "fixture", None, None, make("semgrep", "old.rule")).unwrap();
        for i in 0..8 {
            save(&conn, "fixture", None, None, make("clippy", &format!("r{i}"))).unwrap();
        }
        // Inserta una resolución huérfana que ya no tiene hallazgo asociado.
        conn.execute(
            "INSERT INTO health_resolution(project, scope, fingerprint, status, resolution)
             VALUES('fixture', 0, 'orphan-fp', 'accepted', 'obsoleto')",
            [],
        )
        .unwrap();

        let deleted = enforce_retention_with_limits(&conn, "fixture", None, 3, RETENTION_SECONDS).unwrap();
        assert_eq!(deleted, 5, "debe purgar los 5 runs excedentes de clippy y conservar semgrep + 3 últimos");
        let remaining: Vec<String> = list(&conn, "fixture", None)
            .unwrap()
            .into_iter()
            .map(|r| r.tool)
            .collect();
        assert!(remaining.contains(&"semgrep".to_string()), "la última ejecución de semgrep se conserva (F11)");
        assert_eq!(remaining.len(), 4);
        let orphan_count: i64 = conn
            .query_row("SELECT count(*) FROM health_resolution WHERE fingerprint = 'orphan-fp'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(orphan_count, 0, "la resolución huérfana debe limpiarse");
    }
}
