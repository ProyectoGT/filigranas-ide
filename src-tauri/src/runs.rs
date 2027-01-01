use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::{err, tasks, AppState, CmdResult};

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "SAVEPOINT migrate_runs;
         CREATE TABLE IF NOT EXISTS task_runs (
           id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id), session_id INTEGER REFERENCES sessions(id),
           scope TEXT NOT NULL, project TEXT NOT NULL, provider TEXT NOT NULL, model TEXT, turn TEXT,
           started_ms INTEGER NOT NULL, ended_ms INTEGER, outcome TEXT NOT NULL DEFAULT 'running',
           retry INTEGER NOT NULL, input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER,
           cost_estimate_usd REAL, quota_short_percent REAL, quota_long_percent REAL,
           quota_short_minutes INTEGER, quota_long_minutes INTEGER, context_tokens INTEGER
         );
         DROP INDEX IF EXISTS task_runs_active;
         CREATE UNIQUE INDEX IF NOT EXISTS task_runs_active ON task_runs(scope) WHERE ended_ms IS NULL AND outcome NOT IN ('queued', 'paused');
         CREATE INDEX IF NOT EXISTS task_runs_task ON task_runs(task_id,id);
         CREATE INDEX IF NOT EXISTS task_runs_session ON task_runs(session_id,ended_ms);
         CREATE UNIQUE INDEX IF NOT EXISTS task_runs_turn ON task_runs(scope,turn) WHERE turn IS NOT NULL;
         RELEASE migrate_runs;",
    )?;
    crate::db::add_columns(conn, "task_runs", &[
        ("attempt", "INTEGER CHECK(attempt IS NULL OR attempt > 0)"),
        ("prompt", "TEXT"), ("result", "TEXT"), ("dispatched_ms", "INTEGER"),
        ("queue_effort", "TEXT"), ("error", "TEXT"), ("coordinator", "INTEGER NOT NULL DEFAULT 0"),
        ("waiting_permissions", "INTEGER NOT NULL DEFAULT 0"),
        ("queue_blocks_json", "TEXT"),
        ("queue_order", "INTEGER NOT NULL DEFAULT 0"),
        ("queue_revision", "INTEGER NOT NULL DEFAULT 1"),
    ])
}

pub fn session_scope(id: i64) -> String {
    format!("session:{id}")
}

pub(crate) fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

/// Commit the literal input before provider/thread startup or runtime validation.
#[allow(clippy::too_many_arguments)]
pub fn prepare(conn: &Connection, project: &str, scope: &str, provider: &str, session: Option<i64>, task: Option<i64>, prompt: &str, coordinator: bool) -> CmdResult<i64> {
    crate::automation::ensure_not_halted(conn)?;
    if let Some(session) = session {
        let s = crate::db::session(conn, session).map_err(err)?.filter(|s| s.project == project).ok_or("sesión fuera del proyecto")?;
        if s.engine != provider { return Err("proveedor de sesión incorrecto".into()); }
    }
    if let Some(task) = task { tasks::task_in(conn, project, task)?; }
    if active(conn, scope)?.is_some() || session.map(|id| session_executing(conn, id)).transpose().map_err(err)?.unwrap_or(false) {
        return Err("ya hay un turno en marcha; no se duplicó el intento".into());
    }
    let tx = conn.unchecked_transaction().map_err(err)?;
    let attempt: i64 = tx.query_row("SELECT coalesce(max(attempt),0)+1 FROM task_runs WHERE project=?1 AND session_id IS ?2 AND task_id IS ?3 AND coordinator=?4",
        params![project,session,task,coordinator], |r| r.get(0)).map_err(err)?;
    tx.execute("INSERT INTO task_runs(project,scope,provider,session_id,task_id,started_ms,retry,attempt,prompt,outcome,coordinator)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,'preparing',?10)",
        params![project,scope,provider,session,task,now(),attempt>1,attempt,prompt,coordinator]).map_err(err)?;
    let run=tx.last_insert_rowid();
    if !coordinator {
        if let Some(task) = task { tx.execute("UPDATE tasks SET prompt=?2,updated_at=unixepoch() WHERE id=?1",params![task,prompt]).map_err(err)?; }
    }
    if let Some(session)=session { crate::db::set_session_task(&tx,session,prompt).map_err(err)?; }
    tx.commit().map_err(err)?;
    Ok(run)
}

/// Count executions, including unlinked sessions and several sessions of one task.
pub fn technical_active(conn: &Connection, project: &str) -> rusqlite::Result<u32> {
    conn.query_row("SELECT count(*) FROM task_runs r WHERE project=?1 AND ended_ms IS NULL
        AND outcome NOT IN ('preparing','queued','paused') AND coordinator=0
        AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.path=r.project AND p.coordinator_thread=r.scope)
        AND NOT EXISTS(SELECT 1 FROM project_manager_claude p WHERE r.scope='session:'||p.session_id)",
        [project],|r|r.get(0))
}

/// Ejecuciones técnicas reales de un proveedor, en todos los proyectos. Las filas en cola,
/// pausadas o preparándose no ocupan cupo (F05, B-06): el despachador las reserva al pasar a `running`.
pub fn provider_active(conn: &Connection, provider: &str, except: Option<i64>) -> rusqlite::Result<u32> {
    conn.query_row("SELECT count(*) FROM task_runs WHERE provider=?1 AND ended_ms IS NULL
        AND outcome NOT IN ('preparing','queued','paused') AND coordinator=0 AND id IS NOT ?2",params![provider,except],|r|r.get(0))
}

pub fn fail_start(conn: &Connection, run: i64, error: &str) -> rusqlite::Result<()> {
    let ended: bool=conn.query_row("SELECT ended_ms IS NOT NULL FROM task_runs WHERE id=?1",[run],|r|r.get(0))?;
    conn.execute("UPDATE task_runs SET error=coalesce(error,?2) WHERE id=?1 AND outcome!='completed'",params![run,error])?;
    if ended { return Ok(()); }
    let preparing: bool=conn.query_row("SELECT outcome='preparing' FROM task_runs WHERE id=?1",[run],|r|r.get(0))?;
    if preparing { finish(conn, run, start_error_outcome(error)) } else { Ok(()) }
}

pub(crate) fn start_error_outcome(error: &str) -> &'static str {
    if error.starts_with("work_halted:") { "cancelled" } else { "failed" }
}

pub fn result(conn: &Connection, run: i64, text: Option<&str>, error: Option<&str>) -> rusqlite::Result<()> {
    conn.execute("UPDATE task_runs SET result=coalesce(?2,result),error=coalesce(?3,error) WHERE id=?1 AND ended_ms IS NULL",
        params![run,text,error])?;
    Ok(())
}

pub fn append_result(conn: &Connection, run: i64, text: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE task_runs SET result=coalesce(result,'')||?2 WHERE id=?1 AND ended_ms IS NULL",params![run,text])?;
    Ok(())
}

#[cfg(test)]
pub fn begin(tx: &rusqlite::Transaction<'_>, project: &str, scope: &str, provider: &str, session: Option<i64>, task: Option<i64>) -> CmdResult<i64> {
    begin_prepared(tx,project,scope,provider,session,task,None)
}

#[allow(clippy::too_many_arguments)]
pub fn begin_prepared(tx: &rusqlite::Transaction<'_>, project: &str, scope: &str, provider: &str, session: Option<i64>, task: Option<i64>, prepared: Option<i64>) -> CmdResult<i64> {
    // De nuevo al despachar: Detener pudo llegar mientras el turno se preparaba.
    crate::automation::ensure_not_halted(tx)?;
    if let Some(run)=prepared {
        let valid: bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM task_runs WHERE id=?1 AND project=?2 AND provider=?3 AND session_id IS ?4 AND task_id IS ?5 AND outcome='preparing' AND ended_ms IS NULL)",params![run,project,provider,session,task],|r|r.get(0)).map_err(err)?;
        if !valid { return Err("intento inválido o ya despachado".into()); }
    }
    let coordinator = prepared.map(|run|tx.query_row("SELECT coordinator FROM task_runs WHERE id=?1",[run],|r|r.get::<_,bool>(0))).transpose().map_err(err)?.unwrap_or(false);
    if crate::updates::INSTALLING.load(std::sync::atomic::Ordering::SeqCst) { return Err("instalando actualización".into()); }
    if active(tx, scope)?.is_some_and(|id| Some(id)!=prepared) || session.map(|id|
        tx.query_row("SELECT EXISTS(SELECT 1 FROM task_runs WHERE session_id=?1 AND ended_ms IS NULL AND outcome NOT IN ('queued','paused') AND id IS NOT ?2)",params![id,prepared],|r|r.get::<_,bool>(0))).transpose().map_err(err)?.unwrap_or(false) {
        return Err("ya hay un turno en marcha".into());
    }
    crate::work::before_turn(tx, project, session)?;
    let concurrent = provider_active(tx,provider,prepared).map_err(err)?;
    if !coordinator && concurrent >= crate::providers::concurrency_limit(tx,provider) { return Err("se alcanzó el límite de ejecuciones de este proveedor".into()); }
    if let Some(id) = task.filter(|_|!coordinator) {
        tasks::validate_start_for_provider(tx, project, id, provider, session)?;
    }
    if !coordinator && technical_active(tx,project).map_err(err)? >= tasks::parallel_limit(tx,project).map_err(err)? {
        return Err("se alcanzó el límite de ejecuciones técnicas en paralelo".into());
    }
    if let Some(run)=prepared {
        tx.execute("UPDATE task_runs SET scope=?2,outcome='running',dispatched_ms=?3 WHERE id=?1",params![run,scope,now()]).map_err(err)?;
        // La traza de selección del proveedor que originó la sesión acompaña al run (F25).
        if let Some(session) = session {
            tx.execute("INSERT OR IGNORE INTO jev_routes(run_id,data) SELECT ?1,trace FROM provider_assignments WHERE session_id=?2",params![run,session]).map_err(err)?;
        }
        if !coordinator {
            if let Some(task)=task { tx.execute("UPDATE tasks SET status='running',tests=NULL,updated_at=unixepoch() WHERE id=?1",[task]).map_err(err)?; }
        }
        return Ok(run);
    }
    let previous = tx.query_row("SELECT outcome FROM task_runs WHERE scope=?1 AND task_id IS ?2 ORDER BY id DESC LIMIT 1",
        params![scope,task], |r| r.get::<_, String>(0)).optional().map_err(err)?;
    let retry = matches!(previous.as_deref(), Some("failed" | "interrupted" | "paused_quota"));
    tx.execute(
        "INSERT INTO task_runs(project,scope,provider,session_id,task_id,started_ms,retry)
         VALUES(?1,?2,?3,?4,?5,?6,?7)", params![project,scope,provider,session,task,now(),retry],
    ).map_err(err)?;
    let id = tx.last_insert_rowid();
    if let Some(session) = session {
        tx.execute("INSERT OR IGNORE INTO jev_routes(run_id,data) SELECT ?1,trace FROM provider_assignments WHERE session_id=?2",params![id,session]).map_err(err)?;
    }
    if let Some(task) = task {
        tx.execute("UPDATE tasks SET status='running',tests=NULL,updated_at=unixepoch() WHERE id=?1", [task]).map_err(err)?;
    }
    Ok(id)
}

pub fn active(conn: &Connection, scope: &str) -> CmdResult<Option<i64>> {
    conn.query_row("SELECT id FROM task_runs WHERE scope=?1 AND ended_ms IS NULL AND outcome NOT IN ('queued','paused')", [scope], |r| r.get(0)).optional().map_err(err)
}

pub fn task_active(conn: &Connection, task: i64) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM task_runs WHERE task_id=?1 AND ended_ms IS NULL AND outcome NOT IN ('queued','paused'))", [task], |r| r.get(0))
}

pub fn session_active(conn: &Connection, session: i64) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM task_runs WHERE session_id=?1 AND ended_ms IS NULL)", [session], |r| r.get(0))
}

fn session_executing(conn: &Connection, session: i64) -> rusqlite::Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM task_runs WHERE session_id=?1 AND ended_ms IS NULL AND outcome NOT IN ('queued','paused'))", [session], |r| r.get(0))
}

pub fn task_for_thread(conn: &Connection, thread: &str) -> rusqlite::Result<Option<i64>> {
    conn.query_row("SELECT task_id FROM task_runs WHERE scope=?1 AND ended_ms IS NULL AND outcome NOT IN ('queued','paused')", [thread], |r| r.get(0)).optional().map(Option::flatten)
}

pub fn last_task(conn: &Connection, scope: &str) -> rusqlite::Result<Option<i64>> {
    conn.query_row("SELECT CASE WHEN outcome='completed' THEN task_id END FROM task_runs WHERE scope=?1 ORDER BY id DESC LIMIT 1", [scope], |r| r.get(0)).optional().map(Option::flatten)
}

pub fn task_input(tx: &rusqlite::Transaction<'_>, run: i64, project: &str, task: Option<i64>, previous: Option<i64>, text: &str) -> CmdResult<String> {
    let input = match task.filter(|id| Some(*id) != previous) {
        Some(id) => {
            let input = tasks::context(tx, id, text)?;
            crate::brain::augment(tx, run, project, id, text, input)?
        }
        None => text.into(),
    };
    let (session, handoff): (Option<i64>, Option<String>) = tx.query_row(
        "SELECT session_id,(SELECT handoff_context FROM sessions WHERE id=task_runs.session_id) FROM task_runs WHERE id=?1",
        [run], |r| Ok((r.get(0)?,r.get(1)?)),
    ).map_err(err)?;
    let input = match handoff {
        Some(context) => format!("{input}\n\n{context}"),
        None => input,
    };
    crate::work::context(tx, project, session, input)
}

pub fn bind_turn(conn: &Connection, scope: &str, turn: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE task_runs SET turn=?2 WHERE scope=?1 AND ended_ms IS NULL AND turn IS NULL", [scope,turn])?;
    Ok(())
}

pub fn for_turn(conn: &Connection, scope: &str, turn: &str) -> rusqlite::Result<Option<i64>> {
    conn.query_row("SELECT id FROM task_runs WHERE scope=?1 AND turn=?2", [scope,turn], |r| r.get(0)).optional()
}

pub fn finish(conn: &Connection, run: i64, outcome: &str) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    let ended = tx.execute("UPDATE task_runs SET ended_ms=?2,outcome=?3,waiting_permissions=0 WHERE id=?1 AND ended_ms IS NULL",
        params![run,now(),outcome])? > 0;
    if ended
    {
        let next = match outcome {
            "completed" => {
                tx.execute("UPDATE sessions SET handoff_context=NULL WHERE handoff_context IS NOT NULL
                    AND id=(SELECT session_id FROM task_runs WHERE id=?1)", [run])?;
                "verifying"
            }
            "paused_quota" => "paused_quota",
            // Detener o pausar un turno no cancela la tarea (D01, F04): sigue disponible
            // para Retomar. Cancelar la tarea es una acción explícita aparte.
            "cancelled" | "interrupted" => "ready",
            _ => "failed",
        };
        tx.execute(
            "UPDATE tasks SET status=?2,updated_at=unixepoch() WHERE id=(SELECT task_id FROM task_runs WHERE id=?1 AND coordinator=0)
             AND status IN ('running','waiting_approval') AND NOT EXISTS
             (SELECT 1 FROM task_runs r WHERE r.task_id=tasks.id AND r.ended_ms IS NULL)",
            params![run,next],
        )?;
        // Liberar el lease de escritor de forma atómica dentro de la misma transacción que cierra el run.
        crate::writer_lease::release_for_run(&tx, run)?;
    }
    tx.commit()?;
    // La evidencia de las capacidades se fija al terminar, con lo que dejó esta
    // ejecución, y no cuando alguien abra el panel (F08, D03).
    if ended {
        let _ = crate::capabilities::usage_for_runs(conn, &[run]);
        // H3 / T-5: registrar el resultado en el ledger operativo de Jev al cerrar el turno (idempotente).
        if let Some(o) = crate::jev::ledger::desde_run(conn, run) {
            let _ = crate::jev::ledger::registrar(conn, &o);
        }
    }
    Ok(())
}

pub fn recovery(conn: &Connection) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    // Los pendientes (en cola o pausados) nunca arrancaron: siguen pendientes y una pausa no se reanuda sola (B-06).
    tx.execute("UPDATE task_runs SET ended_ms=?1,outcome='interrupted',waiting_permissions=0 WHERE ended_ms IS NULL AND outcome NOT IN ('queued','paused')", [now()])?;
    tx.execute("UPDATE tasks SET status='ready',updated_at=unixepoch() WHERE status IN ('running','waiting_approval')", [])?;
    crate::writer_lease::mark_all_uncertain_on_recovery(&tx)?;
    tx.commit()
}

pub fn provider_closed(conn: &Connection, provider: &str) -> CmdResult<()> {
    // Los intentos en cola o pausados nunca arrancaron: siguen pendientes, como tras un reinicio.
    let mut stmt = conn.prepare("SELECT id FROM task_runs WHERE provider=?1 AND ended_ms IS NULL AND outcome NOT IN ('queued','paused')").map_err(err)?;
    let ids = stmt.query_map([provider], |row| row.get(0)).map_err(err)?.collect::<rusqlite::Result<Vec<i64>>>().map_err(err)?;
    drop(stmt);
    for run in ids {
        finish(conn, run, "interrupted").map_err(err)?;
    }
    Ok(())
}

pub fn phase(conn: &Connection, run: i64, phase: &str) -> rusqlite::Result<()> {
    conn.execute("UPDATE task_runs SET waiting_permissions=?2 WHERE id=?1 AND ended_ms IS NULL",params![run,phase=="waiting_approval"])?;
    conn.execute(
        "UPDATE tasks SET status=?2,updated_at=unixepoch() WHERE id=
         (SELECT task_id FROM task_runs WHERE id=?1 AND ended_ms IS NULL AND coordinator=0) AND status IN ('running','waiting_approval')",
        params![run,phase],
    )?;
    Ok(())
}

#[derive(Default)]
pub struct Usage {
    pub input: Option<i64>,
    pub cached: Option<i64>,
    pub output: Option<i64>,
    pub cost: Option<f64>,
    pub model: Option<String>,
    pub context: Option<i64>,
}

fn count(value: &Value) -> Option<i64> {
    value.as_i64().filter(|n| *n >= 0)
}

impl Usage {
    pub fn minus(&self, previous: &Self) -> Self {
        let difference = |current: Option<i64>, before: Option<i64>| current.zip(before)
            .and_then(|(current, before)| current.checked_sub(before)).filter(|n| *n >= 0);
        Self { input: difference(self.input, previous.input), cached: difference(self.cached, previous.cached),
            output: difference(self.output, previous.output), ..Self::default() }
    }

    pub fn or(self, fallback: Self) -> Self {
        Self { input: self.input.or(fallback.input), cached: self.cached.or(fallback.cached),
            output: self.output.or(fallback.output), ..self }
    }

    pub fn codex(last: &Value) -> Self {
        Self { input: count(&last["inputTokens"]), cached: count(&last["cachedInputTokens"]),
            output: count(&last["outputTokens"]), ..Self::default() }
    }

    pub fn claude(result: &Value) -> Self {
        let usage = &result["usage"];
        let cached = count(&usage["cache_read_input_tokens"]);
        let input = count(&usage["input_tokens"]).and_then(|n| n.checked_add(count(&usage["cache_creation_input_tokens"]).unwrap_or_default()))
            .and_then(|n| n.checked_add(cached.unwrap_or_default()));
        let model = result["modelUsage"].as_object().filter(|m| m.len() == 1)
            .and_then(|m| m.keys().next()).cloned();
        Self { input, cached, output: count(&usage["output_tokens"]),
            cost: result["total_cost_usd"].as_f64().filter(|n| n.is_finite() && *n >= 0.0), model, context: None }
    }

    pub fn acp_result(result: &Value) -> Self {
        let usage = &result["usage"];
        Self { input: count(&usage["inputTokens"]).and_then(|n|n.checked_add(count(&usage["cachedReadTokens"]).unwrap_or_default()))
                .and_then(|n|n.checked_add(count(&usage["cachedWriteTokens"]).unwrap_or_default())),
            output: count(&usage["outputTokens"]), cached: count(&usage["cachedReadTokens"]), ..Self::default() }
    }

    pub fn acp(update: &Value) -> Self {
        // usage_update.used mide la ocupación de contexto, no consumo API.
        Self { context: count(&update["used"]), ..Self::default() }
    }
}

pub fn usage(conn: &Connection, run: i64, values: Usage) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE task_runs SET input_tokens=coalesce(?2,input_tokens),cached_input_tokens=coalesce(?3,cached_input_tokens),
         output_tokens=coalesce(?4,output_tokens),cost_estimate_usd=coalesce(?5,cost_estimate_usd),
         model=coalesce(?6,model),context_tokens=coalesce(?7,context_tokens) WHERE id=?1",
        params![run,values.input,values.cached,values.output,values.cost,values.model,values.context],
    )?;
    Ok(())
}

#[derive(Clone, Copy, Default)]
pub struct Quota {
    short: Option<(f64, i64)>,
    long: Option<(f64, i64)>,
    blocked: bool,
}

fn window(value: &Value, key: &str, minutes: Option<i64>, scale: f64) -> Option<(f64, i64)> {
    let percent = value[key].as_f64()? * scale;
    let minutes = minutes.or_else(|| count(&value["windowDurationMins"]))?;
    (percent.is_finite() && percent >= 0.0 && minutes > 0).then_some((percent, minutes))
}

impl Quota {
    pub fn exhausted(&self) -> bool {
        self.blocked || self.short.is_some_and(|(p, _)| p >= 99.5) || self.long.is_some_and(|(p, _)| p >= 99.5)
    }

    pub fn codex(limits: &Value) -> Self {
        let blocked = limits["ordinaryUsageAllowed"] == Value::Bool(false)
            || limits["spendControlReached"] == Value::Bool(true)
            || limits["rateLimitReachedType"].as_str().is_some_and(|s| !s.is_empty());
        Self { short: window(&limits["primary"], "usedPercent", None, 1.0),
            long: window(&limits["secondary"], "usedPercent", None, 1.0),
            blocked }
    }

    pub fn claude(limits: &Value) -> Self {
        let windows = &limits["unifiedWindows"];
        let own = limits["rateLimitType"].as_str();
        let rejected = limits["status"] == "rejected";
        let mut short = window(&windows["five_hour"], "utilization", Some(300), 100.0);
        if short.is_none() && own == Some("five_hour") {
            short = window(limits, "utilization", Some(300), 100.0).or_else(|| rejected.then_some((100.0, 300)));
        }
        let mut long = window(&windows["seven_day"], "utilization", Some(10080), 100.0);
        if long.is_none() && own == Some("seven_day") {
            long = window(limits, "utilization", Some(10080), 100.0).or_else(|| rejected.then_some((100.0, 10080)));
        }
        Self { short, long, blocked: rejected }
    }
}

pub fn quota(conn: &Connection, run: i64, snapshot: Quota) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE task_runs SET quota_short_percent=coalesce(?2,quota_short_percent),quota_short_minutes=coalesce(?3,quota_short_minutes),
         quota_long_percent=coalesce(?4,quota_long_percent),quota_long_minutes=coalesce(?5,quota_long_minutes) WHERE id=?1",
        params![run,snapshot.short.map(|w| w.0),snapshot.short.map(|w| w.1),snapshot.long.map(|w| w.0),snapshot.long.map(|w| w.1)],
    )?;
    Ok(())
}

pub fn codex_quota(conn: &Connection, snapshot: Quota) -> rusqlite::Result<()> {
    let mut query = conn.prepare("SELECT id FROM task_runs WHERE provider='codex' AND ended_ms IS NULL")?;
    let rows = query.query_map([], |r| r.get(0))?;
    for row in rows {
        quota(conn, row?, snapshot)?;
    }
    Ok(())
}

pub fn record(app: &AppHandle, update: impl FnOnce(&Connection) -> CmdResult<()>) {
    let state = app.state::<AppState>();
    let result = state.db.lock().map_err(err).and_then(|conn| update(&conn));
    if let Err(error) = result {
        eprintln!("no se pudo registrar el turno: {error}");
    }
    tasks::changed(app);
    wake_queue(app);
}

/// Ejecución despachada y abierta de una sesión, sea cual sea su scope: Codex
/// usa el id del hilo y Claude/ACP `session:<id>` (F21). El PM Claude no guarda
/// `session_id` en sus ejecuciones y se sigue resolviendo por su scope.
pub fn dispatched_for_session(conn: &Connection, session: i64) -> rusqlite::Result<Option<i64>> {
    conn.query_row("SELECT id FROM task_runs WHERE (session_id=?1 OR scope=?2) AND ended_ms IS NULL AND outcome NOT IN ('preparing','queued','paused')
        ORDER BY id DESC LIMIT 1", params![session, session_scope(session)], |r| r.get(0)).optional()
}

pub fn on_active(app: &AppHandle, session: i64, update: impl FnOnce(&Connection, i64) -> rusqlite::Result<()>) {
    record(app, |conn| {
        if let Some(run) = dispatched_for_session(conn, session).map_err(err)? {
            update(conn, run).map_err(err)?;
        }
        Ok(())
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    error: Option<String>,
    waiting_permissions: u32,
    attempt: Option<i64>,
    prompt: Option<String>,
    result: Option<String>,
    dispatched_ms: Option<i64>,
    id: i64,
    session_id: Option<i64>,
    provider: String,
    model: Option<String>,
    started_ms: i64,
    duration_ms: Option<i64>,
    outcome: String,
    retry: bool,
    coordinator: bool,
    input_tokens: Option<i64>,
    cached_input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    cost_estimate_usd: Option<f64>,
    quota_short: Option<(f64, i64)>,
    quota_long: Option<(f64, i64)>,
    context_tokens: Option<i64>,
    routing: Option<crate::jev::Trace>,
    memory: Vec<crate::brain::Reference>,
}

const COORDINATOR_RUN: &str = "(r.coordinator!=0 OR r.scope LIKE 'pm:%'
     OR EXISTS(SELECT 1 FROM projects p WHERE p.path=r.project AND p.coordinator_thread=r.scope)
     OR EXISTS(SELECT 1 FROM project_manager_claude p WHERE r.scope='session:'||p.session_id))";

const RECENT_FIELDS: &str = "r.id,r.session_id,r.provider,r.model,r.started_ms,max(0,r.ended_ms-r.started_ms),
    r.outcome,r.retry,r.input_tokens,r.cached_input_tokens,r.output_tokens,r.cost_estimate_usd,
    r.quota_short_percent,r.quota_short_minutes,r.quota_long_percent,r.quota_long_minutes,
    r.context_tokens,jev_routes.data,r.attempt,r.prompt,r.result,r.dispatched_ms,r.error,r.waiting_permissions";

fn run_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Run> {
    Ok(Run {
        error: r.get(22)?, waiting_permissions: r.get(23)?, coordinator: r.get(24)?,
        attempt: r.get(18)?, prompt: r.get(19)?, result: r.get(20)?, dispatched_ms: r.get(21)?,
        id: r.get(0)?, session_id: r.get(1)?, provider: r.get(2)?, model: r.get(3)?,
        started_ms: r.get(4)?, duration_ms: r.get(5)?, outcome: r.get(6)?, retry: r.get(7)?,
        input_tokens: r.get(8)?, cached_input_tokens: r.get(9)?, output_tokens: r.get(10)?,
        cost_estimate_usd: r.get(11)?, quota_short: r.get::<_, Option<f64>>(12)?.zip(r.get(13)?),
        quota_long: r.get::<_, Option<f64>>(14)?.zip(r.get(15)?), context_tokens: r.get(16)?,
        routing: r.get::<_, Option<String>>(17)?.and_then(|data| serde_json::from_str(&data).ok()),
        memory: Vec::new(),
    })
}

pub fn recent(conn: &Connection, task: i64) -> rusqlite::Result<Vec<Run>> {
    // Conserva el último resultado técnico aunque la coordinación llene el historial reciente.
    let mut query = conn.prepare(&format!(
        "WITH recent AS (
            SELECT id FROM task_runs WHERE task_id=?1 ORDER BY id DESC LIMIT 30
         ), latest_executor AS (
            SELECT r.id FROM task_runs r WHERE r.task_id=?1 AND NOT {COORDINATOR_RUN} ORDER BY r.id DESC LIMIT 1
         )
         SELECT {RECENT_FIELDS},{COORDINATOR_RUN}
         FROM task_runs r LEFT JOIN jev_routes ON jev_routes.run_id=r.id
         WHERE r.id IN (SELECT id FROM recent UNION SELECT id FROM latest_executor) ORDER BY r.id DESC"
    ))?;
    let rows = query.query_map([task], run_row)?;
    rows.map(|row| {
        let mut run = row?;
        run.memory = crate::brain::references(conn, run.id)?;
        Ok(run)
    }).collect()
}

/// Flow renders the latest traces for many tasks at once. Only the detailed
/// task history loads memory citations, which are unused in the graph.
pub fn recent_for_project(conn: &Connection, project: &str) -> rusqlite::Result<HashMap<i64, Vec<Run>>> {
    let mut query = conn.prepare(&format!(
        "SELECT {RECENT_FIELDS},{COORDINATOR_RUN},t.id
         FROM tasks t JOIN task_runs r ON r.id IN (
            SELECT candidate.id FROM task_runs candidate WHERE candidate.task_id=t.id AND candidate.project=?1
            ORDER BY candidate.id DESC LIMIT 30
         )
         LEFT JOIN jev_routes ON jev_routes.run_id=r.id
         WHERE t.project=?1 ORDER BY t.id,r.id DESC"
    ))?;
    let mut result: HashMap<i64, Vec<Run>> = HashMap::new();
    let mut rows = query.query([project])?;
    while let Some(row) = rows.next()? {
        result.entry(row.get(25)?).or_default().push(run_row(row)?);
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn technical_session(conn: &Connection, project: &str, name: &str) -> i64 {
        let session=crate::db::create_session(conn,project,"claude",name,&[name]).unwrap();
        crate::db::set_session_delegated_by_pm(conn,session.id,None,Some(name)).unwrap();
        session.id
    }

    fn start_prepared(conn: &mut Connection, run: i64, scope: &str, session: Option<i64>, task: Option<i64>) -> CmdResult<i64> {
        let tx=conn.transaction().unwrap();
        let provider: String = tx.query_row("SELECT provider FROM task_runs WHERE id=?1", [run], |r| r.get(0)).map_err(err)?;
        let id=begin_prepared(&tx,"/a",scope,&provider,session,task,Some(run))?;
        tx.commit().unwrap();
        Ok(id)
    }

    #[test]
    fn flow_runtime_capacity_counts_sessions_not_tasks_and_excludes_pm() {
        let mut conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','Task','g','c','normal','low','ready');
            INSERT INTO settings(key,value) VALUES('tasks.parallel:/a','2');").unwrap();
        let pm=prepare(&conn,"/a","pm:/a","claude",None,Some(1),"coordinate",true).unwrap();
        start_prepared(&mut conn,pm,"pm:/a",None,Some(1)).unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),0);
        let first=technical_session(&conn,"/a","first");
        let second=technical_session(&conn,"/a","second");
        let unlinked=technical_session(&conn,"/a","unlinked");
        let a=prepare(&conn,"/a",&session_scope(first),"claude",Some(first),Some(1),"a",false).unwrap();
        start_prepared(&mut conn,a,&session_scope(first),Some(first),Some(1)).unwrap();
        let b=prepare(&conn,"/a",&session_scope(second),"claude",Some(second),Some(1),"b",false).unwrap();
        start_prepared(&mut conn,b,&session_scope(second),Some(second),Some(1)).unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),2);
        let c=prepare(&conn,"/a",&session_scope(unlinked),"claude",Some(unlinked),None,"  preserve me\n",false).unwrap();
        assert!(start_prepared(&mut conn,c,&session_scope(unlinked),Some(unlinked),None).unwrap_err().contains("límite"));
        fail_start(&conn,c,"límite").unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),2);
        finish(&conn,a,"completed").unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),1);
        let retry=prepare(&conn,"/a",&session_scope(unlinked),"claude",Some(unlinked),None,"retry",false).unwrap();
        start_prepared(&mut conn,retry,&session_scope(unlinked),Some(unlinked),None).unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),2);
        finish(&conn,pm,"completed").unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),2);
    }

    #[test]
    fn recent_runs_distinguish_executor_attempts_from_coordinator_turns() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch(
            "INSERT INTO projects(path,coordinator_thread) VALUES('/a','codex-pm-thread');
             INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','Task','g','c','normal','low','ready');",
        )
        .unwrap();
        let exec_session = technical_session(&conn, "/a", "ejecutor");
        let exec_run = prepare(&conn, "/a", &session_scope(exec_session), "claude", Some(exec_session), Some(1), "implementa", false).unwrap();
        start_prepared(&mut conn, exec_run, &session_scope(exec_session), Some(exec_session), Some(1)).unwrap();
        result(&conn, exec_run, Some("resultado técnico"), None).unwrap();
        finish(&conn, exec_run, "completed").unwrap();

        // Turno del coordinador posterior al del ejecutor (más reciente por id).
        let pm_run = prepare(&conn, "/a", "pm:/a", "codex", None, Some(1), "resumen", true).unwrap();
        start_prepared(&mut conn, pm_run, "codex-pm-thread", None, Some(1)).unwrap();
        result(&conn, pm_run, Some("comentario del coordinador"), None).unwrap();
        finish(&conn, pm_run, "completed").unwrap();

        // Fila heredada con coordinator=0 pero scope del coordinador Codex.
        conn.execute(
            "INSERT INTO task_runs(project,scope,provider,task_id,started_ms,ended_ms,outcome,retry,coordinator,result)
             VALUES('/a','codex-pm-thread','codex',1,10,20,'completed',0,0,'coordinación heredada')",
            [],
        )
        .unwrap();

        for runs in [recent(&conn, 1).unwrap(), recent_for_project(&conn, "/a").unwrap().remove(&1).unwrap()] {
            assert_eq!(runs.len(), 3);
            assert!(runs[0].coordinator, "fila heredada del coordinador debe marcarse coordinator=true");
            assert!(runs[1].coordinator, "turno del coordinador debe marcarse coordinator=true");
            assert!(!runs[2].coordinator, "intento ejecutor debe marcarse coordinator=false");
            assert_eq!(runs[2].result.as_deref(), Some("resultado técnico"));
        }

        conn.execute(
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<30)
             INSERT INTO task_runs(project,scope,provider,task_id,started_ms,ended_ms,outcome,retry,coordinator)
             SELECT '/a','codex-pm-thread','codex',1,10,20,'completed',0,1 FROM n",
            [],
        )
        .unwrap();
        let runs = recent(&conn, 1).unwrap();
        assert_eq!(runs.len(), 31);
        assert!(runs[..30].iter().all(|run| run.coordinator));
        assert_eq!(runs[30].result.as_deref(), Some("resultado técnico"));
    }

    #[test]
    fn flow_runtime_preparation_preserves_failure_prompt_attempt_and_project_boundary() {
        let mut conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let session=technical_session(&conn,"/a","agent");
        let prompt="  exact literal\n\nwith trailing space  ";
        let run=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),None,prompt,false).unwrap();
        assert!(prepare(&conn,"/a",&session_scope(session),"claude",Some(session),None,prompt,false).is_err());
        assert!(prepare(&conn,"/b","foreign","claude",Some(session),None,prompt,false).is_err());
        fail_start(&conn,run,"provider missing before begin").unwrap();
        fail_start(&conn,run,"duplicate failure").unwrap();
        let row:(String,String,i64,Option<i64>)=conn.query_row("SELECT prompt,error,attempt,dispatched_ms FROM task_runs WHERE id=?1",[run],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
        assert_eq!(row,(prompt.into(),"provider missing before begin".into(),1,None));
        let run=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),None,prompt,false).unwrap();
        start_prepared(&mut conn,run,"provider-thread",Some(session),None).unwrap();
        assert!(start_prepared(&mut conn,run,"provider-thread",Some(session),None).is_err());
        result(&conn,run,Some("final result"),None).unwrap();
        finish(&conn,run,"completed").unwrap();
        finish(&conn,run,"failed").unwrap();
        result(&conn,run,Some("late duplicate"),Some("late error")).unwrap();
        let row:(String,String,i64,bool)=conn.query_row("SELECT result,outcome,attempt,dispatched_ms IS NOT NULL FROM task_runs WHERE id=?1",[run],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).unwrap();
        assert_eq!(row,("final result".into(),"completed".into(),2,true));
        let third=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),None,"third",false).unwrap();
        assert_eq!(conn.query_row("SELECT attempt FROM task_runs WHERE id=?1",[third],|r|r.get::<_,i64>(0)).unwrap(),3);
    }

    #[test]
    fn flow_runtime_permissions_finish_and_restart_never_leave_waiting() {
        let file=std::env::temp_dir().join(format!("flow-runtime-{}.sqlite",uuid::Uuid::new_v4()));
        let mut conn=crate::db::open(&file).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','Task','g','c','normal','low','ready');").unwrap();
        let session=technical_session(&conn,"/a","agent");
        let run=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"prompt",false).unwrap();
        start_prepared(&mut conn,run,&session_scope(session),Some(session),Some(1)).unwrap();
        phase(&conn,run,"waiting_approval").unwrap();
        let snapshot=serde_json::to_value(tasks::list(&conn,"/a").unwrap()).unwrap();
        assert_eq!(snapshot[0]["phase"],"waiting_permission");
        phase(&conn,run,"running").unwrap();
        assert_eq!(serde_json::to_value(tasks::list(&conn,"/a").unwrap()).unwrap()[0]["phase"],"running");
        append_result(&conn,run,"durable ").unwrap(); append_result(&conn,run,"result").unwrap();
        phase(&conn,run,"waiting_approval").unwrap();
        finish(&conn,run,"completed").unwrap();
        phase(&conn,run,"waiting_approval").unwrap();
        assert_eq!(serde_json::to_value(tasks::list(&conn,"/a").unwrap()).unwrap()[0]["phase"],"verifying");
        let next=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"next",false).unwrap();
        start_prepared(&mut conn,next,&session_scope(session),Some(session),Some(1)).unwrap();
        phase(&conn,next,"waiting_approval").unwrap();
        drop(conn);
        let conn=crate::db::open(&file).unwrap(); recovery(&conn).unwrap(); recovery(&conn).unwrap();
        let runs=recent(&conn,1).unwrap();
        assert_eq!(runs[0].outcome,"interrupted"); assert_eq!(runs[0].waiting_permissions,0);
        assert_eq!(runs[1].result.as_deref(),Some("durable result"));
        assert_eq!(serde_json::to_value(tasks::list(&conn,"/a").unwrap()).unwrap()[0]["phase"],"interrupted");
        assert_eq!(technical_active(&conn,"/a").unwrap(),0);
        let cancelled=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"cancel",false).unwrap();
        let tx=conn.unchecked_transaction().unwrap();
        begin_prepared(&tx,"/a",&session_scope(session),"claude",Some(session),Some(1),Some(cancelled)).unwrap(); tx.commit().unwrap();
        phase(&conn,cancelled,"waiting_approval").unwrap();
        finish(&conn,cancelled,"cancelled").unwrap(); finish(&conn,cancelled,"completed").unwrap();
        // Detener el turno deja la tarea lista para retomar, no cancelada (F04, D01).
        assert_eq!(serde_json::to_value(tasks::list(&conn,"/a").unwrap()).unwrap()[0]["status"],"ready");
        assert_eq!(serde_json::to_value(tasks::list(&conn,"/a").unwrap()).unwrap()[0]["phase"],"interrupted");
        assert_eq!(recent(&conn,1).unwrap()[0].waiting_permissions,0);
        assert_eq!(technical_active(&conn,"/a").unwrap(),0);
        drop(conn); std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn f04_pausing_a_turn_keeps_the_task_resumable_and_a_cancelled_task_is_explained() {
        let file=std::env::temp_dir().join(format!("flow-f04-{}.sqlite",uuid::Uuid::new_v4()));
        let mut conn=crate::db::open(&file).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','Task','g','c','normal','low','ready');").unwrap();
        let session=technical_session(&conn,"/a","agent");
        let run=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"prompt",false).unwrap();
        start_prepared(&mut conn,run,&session_scope(session),Some(session),Some(1)).unwrap();
        // Pausar confirma el turno como cancelled: la tarea no queda cancelada.
        finish(&conn,run,"cancelled").unwrap();
        assert_eq!(conn.query_row("SELECT status FROM tasks WHERE id=1",[],|r|r.get::<_,String>(0)).unwrap(),"ready");
        // Retomar encola un intento que sí puede reclamarse y no bloquea los envíos.
        let resume=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"Continúa",false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='queued' WHERE id=?1",[resume]).unwrap();
        assert_eq!(claim_queued(&conn).unwrap().map(|c|c.0),Some(resume));
        // Una tarea cancelada de forma explícita se explica en lugar de encolar en silencio.
        assert!(tasks::unqueueable("cancelled").unwrap().contains("reábrela"));
        assert!(tasks::unqueueable("ready").is_none());
        drop(conn); std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn f04_stopping_a_turn_cannot_leave_a_queued_attempt_of_that_session_to_start_alone() {
        // Revisión: con Detener la tarea queda en ready; un intento en cola de la misma
        // sesión no puede coexistir con el turno en marcha, así que no arranca solo.
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','Task','g','c','normal','low','ready');").unwrap();
        let session=technical_session(&conn,"/a","agent");
        let run=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"prompt",false).unwrap();
        assert!(prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"en cola",false).is_err(),
            "no se encola un segundo intento mientras el primero sigue activo");
        finish(&conn,run,"cancelled").unwrap();
        assert_eq!(claim_queued(&conn).unwrap(),None,"tras detener no queda nada que arranque solo");
    }

    #[test]
    fn f05_a_closed_provider_keeps_the_attempts_that_were_only_queued() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','T','g','c','normal','low','ready'),(2,'/a','U','g','c','normal','low','ready');").unwrap();
        let (a,b)=(technical_session(&conn,"/a","a"),technical_session(&conn,"/a","b"));
        let running=prepare(&conn,"/a",&session_scope(a),"claude",Some(a),Some(1),"p",false).unwrap();
        let queued=prepare(&conn,"/a",&session_scope(b),"claude",Some(b),Some(2),"q",false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='queued' WHERE id=?1",[queued]).unwrap();
        provider_closed(&conn,"claude").unwrap();
        let outcome=|id:i64|conn.query_row("SELECT outcome FROM task_runs WHERE id=?1",[id],|r|r.get::<_,String>(0)).unwrap();
        assert_eq!(outcome(running),"interrupted");
        assert_eq!(outcome(queued),"queued","el encargo en cola no se pierde");
    }

    #[test]
    fn flow_runtime_legacy_coordinators_do_not_consume_technical_capacity() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO projects(path,coordinator_thread) VALUES('/a','pm-thread');
            INSERT INTO task_runs(scope,project,provider,started_ms,retry) VALUES('pm-thread','/a','codex',1,0);").unwrap();
        let pm=technical_session(&conn,"/a","pm");
        conn.execute("INSERT INTO project_manager_claude(project,session_id,active) VALUES('/a',?1,1)",[pm]).unwrap();
        conn.execute("INSERT INTO task_runs(scope,project,provider,started_ms,retry) VALUES(?1,'/a','claude',1,0)",[session_scope(pm)]).unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),0);
        conn.execute_batch("INSERT INTO task_runs(scope,project,provider,started_ms,retry) VALUES('unlinked-tech','/a','codex',1,0);").unwrap();
        assert_eq!(technical_active(&conn,"/a").unwrap(),1);
    }

    #[test]
    fn flow_queue_claims_same_attempt_after_capacity_and_dependencies_and_restart() {
        let mut conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','a','g','c','normal','low','ready'),(2,'/a','b','g','c','high','low','ready');
            INSERT INTO task_dependencies VALUES(2,1); INSERT INTO settings(key,value) VALUES('tasks.parallel:/a','1');").unwrap();
        let a=technical_session(&conn,"/a","a");let b=technical_session(&conn,"/a","b");
        let first=prepare(&conn,"/a",&session_scope(a),"claude",Some(a),Some(1),"first",false).unwrap();
        start_prepared(&mut conn,first,&session_scope(a),Some(a),Some(1)).unwrap();
        let queued=prepare(&conn,"/a",&session_scope(b),"claude",Some(b),Some(2)," exact queued ",false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='queued' WHERE id=?1",[queued]).unwrap();
        assert!(claim_queued(&conn).unwrap().is_none());
        finish(&conn,first,"completed").unwrap();assert!(claim_queued(&conn).unwrap().is_none());
        recovery(&conn).unwrap();
        assert_eq!(conn.query_row("SELECT outcome FROM task_runs WHERE id=?1",[queued],|r|r.get::<_,String>(0)).unwrap(),"queued");
        conn.execute("UPDATE tasks SET status='done' WHERE id=1",[]).unwrap();
        let claim=claim_queued(&conn).unwrap().unwrap();assert_eq!(claim.0,queued);assert_eq!(claim.2," exact queued ");
        assert!(claim_queued(&conn).unwrap().is_none());
        start_prepared(&mut conn,queued,&session_scope(b),Some(b),Some(2)).unwrap();
        assert_eq!(conn.query_row("SELECT count(*) FROM task_runs WHERE session_id=?1",[b],|r|r.get::<_,i64>(0)).unwrap(),1);
    }

    #[test]
    fn f05_queued_runs_do_not_consume_provider_capacity_across_projects() {
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO settings(key,value) VALUES('tasks.parallel:/a','4'),('tasks.parallel:/b','4'),('provider-concurrency:claude','3');").unwrap();
        let mut queued=Vec::new();
        for (i,project) in ["/a","/a","/b","/b"].into_iter().enumerate() {
            let task=i as i64+1;
            conn.execute("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(?1,?2,'t','g','c','normal','low','ready')",params![task,project]).unwrap();
            let session=technical_session(&conn,project,&format!("s{task}"));
            let run=prepare(&conn,project,&session_scope(session),"claude",Some(session),Some(task),"p",false).unwrap();
            conn.execute("UPDATE task_runs SET outcome='queued' WHERE id=?1",[run]).unwrap();
            queued.push((run,project,session,task));
        }
        assert_eq!(provider_active(&conn,"claude",None).unwrap(),0,"la cola no ocupa cupo");
        let start=|conn:&Connection,run:i64|{
            let &(_,project,session,task)=queued.iter().find(|q|q.0==run).unwrap();
            let tx=conn.unchecked_transaction().unwrap();
            let id=begin_prepared(&tx,project,&session_scope(session),"claude",Some(session),Some(task),Some(run))?;
            tx.commit().unwrap(); Ok::<_,String>(id)
        };
        let mut running=Vec::new();
        for _ in 0..3 {
            let claim=claim_queued(&conn).unwrap().expect("hay cupo");
            start(&conn,claim.0).expect("arranca sin fallo artificial de cupo");
            running.push(claim.0);
        }
        assert_eq!(provider_active(&conn,"claude",None).unwrap(),3);
        assert!(claim_queued(&conn).unwrap().is_none(),"sin cupo el cuarto no se reclama");
        let last=queued.iter().map(|q|q.0).find(|id|!running.contains(id)).unwrap();
        assert_eq!(conn.query_row("SELECT outcome FROM task_runs WHERE id=?1",[last],|r|r.get::<_,String>(0)).unwrap(),"queued");
        finish(&conn,running[0],"completed").unwrap();
        let claim=claim_queued(&conn).unwrap().unwrap(); assert_eq!(claim.0,last);
        start(&conn,last).unwrap();
        for run in running.iter().skip(1).chain([&last]) { finish(&conn,*run,"completed").unwrap(); }
        assert_eq!(conn.query_row("SELECT count(*) FROM task_runs WHERE outcome='failed'",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    }

    #[test]
    fn f25_prepared_delegated_run_exposes_the_provider_selection_trace() {
        let mut conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,'/a','t','g','c','normal','low','ready');").unwrap();
        let session=technical_session(&conn,"/a","delegada");
        let trace:crate::jev::Trace=serde_json::from_value(json!({"source":"jev","reason":"Selección recomendada por Jev","lightweight":false,
            "selectedProvider":"claude","candidates":["claude","codex"]})).unwrap();
        crate::jev::assign_provider(&conn,session,"/a",&trace).unwrap();
        let run=prepare(&conn,"/a",&session_scope(session),"claude",Some(session),Some(1),"p",false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='queued' WHERE id=?1",[run]).unwrap();
        assert_eq!(claim_queued(&conn).unwrap().map(|c|c.0),Some(run));
        start_prepared(&mut conn,run,&session_scope(session),Some(session),Some(1)).unwrap();
        let routing=serde_json::to_value(recent(&conn,1).unwrap()[0].routing.as_ref().expect("el run expone la traza")).unwrap();
        assert_eq!(routing["source"],"jev");
        assert_eq!(routing["selectedProvider"],"claude");
        assert_eq!(routing["candidates"],json!(["claude","codex"]));
        assert!(recent_for_project(&conn,"/a").unwrap()[&1][0].routing.is_some());
    }

    #[test]
    fn flow_run_metadata_roundtrips_in_detail_and_project_queries() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status)
            VALUES(1,'/a','Task','Goal','Criteria','normal','low','verifying');
            INSERT INTO task_runs(task_id,scope,project,provider,started_ms,ended_ms,retry,outcome,attempt,prompt,result,dispatched_ms)
            VALUES(1,'session:1','/a','claude',100,200,0,'completed',2,'  exact prompt  ','verified result',110);").unwrap();
        for run in [recent(&conn, 1).unwrap().remove(0), recent_for_project(&conn, "/a").unwrap().remove(&1).unwrap().remove(0)] {
            assert_eq!(run.attempt, Some(2));
            assert_eq!(run.prompt.as_deref(), Some("  exact prompt  "));
            assert_eq!(run.result.as_deref(), Some("verified result"));
            assert_eq!(run.dispatched_ms, Some(110));
            let json = serde_json::to_value(run).unwrap();
            assert_eq!(json["dispatchedMs"], 110);
        }
        assert!(recent_for_project(&conn, "/b").unwrap().is_empty());
        assert!(conn.execute("UPDATE task_runs SET attempt=0", []).is_err());
    }

    #[test]
    fn acp_usage_preserves_unknown_values_and_counts_observed_cache_semantics() {
        let absent = Usage::acp_result(&json!({"stopReason":"end_turn"}));
        assert!(absent.input.is_none() && absent.output.is_none() && absent.cost.is_none());
        // Captured official 1.5.18 usage: 4489 uncached + 18378 cached + 205 output.
        let observed = Usage::acp_result(&json!({"usage":{"inputTokens":4489,"cachedReadTokens":18378,"cachedWriteTokens":0,"outputTokens":205,"totalTokens":23072}}));
        assert_eq!((observed.input,observed.cached,observed.output),(Some(22867),Some(18378),Some(205)));
        assert!(observed.cost.is_none());
    }

    #[test]
    fn recent_project_runs_keep_the_latest_thirty_for_each_task() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute_batch(
            "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES
              (1,'/a','Uno','','','normal','normal','ready'),
              (2,'/a','Dos','','','normal','normal','ready'),
              (3,'/b','Tres','','','normal','normal','ready'),
              (4,'/a','Sin ejecuciones','','','normal','normal','ready');
             WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<35)
             INSERT INTO task_runs(id,task_id,scope,project,provider,started_ms,ended_ms,retry)
              SELECT i,1,'fixture','/a','codex',i,i+1,0 FROM seq;
             INSERT INTO task_runs(id,task_id,scope,project,provider,started_ms,ended_ms,retry) VALUES
              (36,2,'fixture','/a','claude',36,37,0),
              (37,3,'fixture','/b','codex',37,38,0);",
        ).unwrap();

        let latest = recent_for_project(&conn, "/a").unwrap();
        assert_eq!(latest.len(), 2);
        assert_eq!(latest[&1].iter().map(|run| run.id).collect::<Vec<_>>(), (6..=35).rev().collect::<Vec<_>>());
        assert_eq!(latest[&2][0].id, 36);
    }

    #[test]
    fn observed_tokens_keep_provider_semantics_and_absence() {
        let usage = Usage::claude(&json!({
            "usage": {"input_tokens": 9, "cache_creation_input_tokens": 7, "cache_read_input_tokens": 80, "output_tokens": 8},
            "total_cost_usd": 0.01, "modelUsage": {"provider-model": {}}
        }));
        assert_eq!((usage.input, usage.cached, usage.output, usage.cost), (Some(96), Some(80), Some(8), Some(0.01)));
        assert_eq!(usage.model.as_deref(), Some("provider-model"));
        assert_eq!(Usage::claude(&Value::Null).input, None);
        let acp = Usage::acp(&json!({"used": 100, "size": 1000}));
        assert_eq!((acp.context, acp.input, acp.cost), (Some(100), None, None));
        assert_eq!(Quota::codex(&json!({"primary":{"usedPercent":0,"windowDurationMins":300}})).short, Some((0.0, 300)));
        assert!(Quota::codex(&json!({"ordinaryUsageAllowed":false,"primary":null,"secondary":null})).exhausted());
        assert_eq!(Quota::claude(&json!({"unifiedWindows":{"seven_day":{"utilization":0.25}}})).long, Some((25.0, 10080)));
        assert_eq!(Quota::claude(&json!({"rateLimitType":"five_hour","utilization":0.87})).short, Some((87.0, 300)));
        assert!(Quota::claude(&json!({"rateLimitType":"five_hour","status":"rejected"})).exhausted());
        assert_eq!(Quota::claude(&Value::Null).long, None);
    }
}


/// Text delegation queue. The same task_run is claimed and dispatched exactly once.
pub fn enqueue_session(app: &AppHandle, session: i64, prompt: String, effort: Option<String>) -> CmdResult<i64> {
    enqueue_session_with_blocks(app, session, prompt, effort, None)
}

/// Tope de un turno en cola (texto literal): evita filas desmesuradas en SQLite y en el proveedor.
pub(crate) const MAX_QUEUED_PROMPT_BYTES: usize = 1024 * 1024;

/// Un turno en cola lleva texto o bloques, y nunca más de `MAX_QUEUED_PROMPT_BYTES` de texto.
fn validate_queued_prompt(prompt: &str, has_blocks: bool) -> CmdResult<()> {
    if prompt.trim().is_empty() && !has_blocks {
        return Err("el mensaje en cola no puede quedar vacío".into());
    }
    if prompt.len() > MAX_QUEUED_PROMPT_BYTES {
        return Err(format!("el mensaje en cola es demasiado largo (máximo {} KiB)", MAX_QUEUED_PROMPT_BYTES / 1024));
    }
    Ok(())
}

fn ensure_queue_blocks_col(conn: &Connection) -> rusqlite::Result<()> {
    crate::db::add_columns(
        conn,
        "task_runs",
        &[
            ("queue_blocks_json", "TEXT"),
            ("queue_order", "INTEGER NOT NULL DEFAULT 0"),
            ("queue_revision", "INTEGER NOT NULL DEFAULT 1"),
        ],
    )
}

/// Acepta de forma durable un mensaje pendiente en cola separado de la reserva de ejecución.
/// Permite que una sesión tenga un turno activo y múltiples mensajes en cola (T16).
#[allow(clippy::too_many_arguments)]
pub fn enqueue_queued_row(
    conn: &Connection,
    project: &str,
    session: i64,
    task: Option<i64>,
    provider: &str,
    prompt: &str,
    effort: Option<&str>,
    blocks_json: Option<&str>,
) -> CmdResult<i64> {
    let has_blocks = blocks_json.map(str::trim).is_some_and(|b| !b.is_empty() && b != "[]");
    validate_queued_prompt(prompt, has_blocks)?;
    ensure_queue_blocks_col(conn).map_err(err)?;
    let s = crate::db::session(conn, session)
        .map_err(err)?
        .filter(|s| s.project == project)
        .ok_or("sesión fuera del proyecto")?;
    if s.engine != provider {
        return Err("proveedor de sesión incorrecto".into());
    }
    if let Some(t) = task {
        tasks::task_in(conn, project, t)?;
    }
    let scope = session_scope(session);
    let tx = conn.unchecked_transaction().map_err(err)?;
    let attempt: i64 = tx
        .query_row(
            "SELECT coalesce(max(attempt),0)+1 FROM task_runs WHERE project=?1 AND session_id IS ?2 AND task_id IS ?3 AND coordinator=0",
            params![project, Some(session), task],
            |r| r.get(0),
        )
        .map_err(err)?;
    let next_order: i64 = tx
        .query_row(
            "SELECT coalesce(max(queue_order),0)+1 FROM task_runs WHERE project=?1 AND ended_ms IS NULL AND outcome IN ('queued','paused')",
            [project],
            |r| r.get(0),
        )
        .map_err(err)?;
    tx.execute(
        "INSERT INTO task_runs(project,scope,provider,session_id,task_id,started_ms,retry,attempt,prompt,outcome,coordinator,queue_effort,queue_blocks_json,queue_order,queue_revision)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,'queued',0,?10,?11,?12,1)",
        params![
            project,
            scope,
            provider,
            Some(session),
            task,
            now(),
            attempt > 1,
            attempt,
            prompt,
            effort,
            blocks_json,
            next_order
        ],
    )
    .map_err(err)?;
    let run = tx.last_insert_rowid();
    tx.commit().map_err(err)?;
    Ok(run)
}

/// Construye el `Message` real al despachar un turno de cola: si hay `queue_blocks_json`
/// preserva el orden exacto de bloques (texto/imagen/archivo) y valida capacidades del adaptador.
pub(crate) fn prepare_queued_message(
    root: &std::path::Path,
    engine: &str,
    prompt: String,
    blocks_json: Option<&str>,
) -> CmdResult<crate::attachments::Message> {
    if let Some(raw) = blocks_json.map(str::trim).filter(|s| !s.is_empty()) {
        let blocks: Vec<crate::attachments::MessageBlock> =
            serde_json::from_str(raw).map_err(|e| format!("bloques en cola inválidos: {e}"))?;
        let msg = crate::attachments::Message::prepare_blocks(root, blocks)?;
        let caps = crate::attachments::adapter_capabilities(engine.to_string());
        msg.serialize_for(caps)?;
        return Ok(msg);
    }
    Ok(crate::attachments::Message::text(prompt))
}

pub fn enqueue_session_with_blocks(
    app: &AppHandle,
    session: i64,
    prompt: String,
    effort: Option<String>,
    blocks: Option<Vec<crate::attachments::MessageBlock>>,
) -> CmdResult<i64> {
    let blocks_json = match blocks {
        Some(list) if !list.is_empty() => Some(serde_json::to_string(&list).map_err(err)?),
        _ => None,
    };
    // Antes de crear la tarea vinculada: un rechazo no deja encargos huérfanos.
    validate_queued_prompt(&prompt, blocks_json.is_some())?;
    let run = {
        let state = app.state::<AppState>();
        let mut conn = state.db.lock().map_err(err)?;
        ensure_queue_blocks_col(&conn).map_err(err)?;
        let s = crate::db::session(&conn, session).map_err(err)?.ok_or("sesión cerrada")?;
        if crate::chat::is_pm(&conn, session).map_err(err)? {
            return Err("usa el envío del Orquestador".into());
        }
        let task = match tasks::linked(&conn, session).map_err(err)? {
            Some(task) => {
                let status: String = conn
                    .query_row("SELECT status FROM tasks WHERE id=?1", [task], |r| r.get(0))
                    .map_err(err)?;
                if let Some(reason) = tasks::unqueueable(&status) {
                    return Err(reason.into());
                }
                task
            }
            None => {
                let title = prompt
                    .lines()
                    .find(|l| !l.trim().is_empty())
                    .unwrap_or("Encargo")
                    .chars()
                    .take(110)
                    .collect::<String>();
                let task = tasks::delegation(&mut conn, &s.project, None, &title, &prompt, &prompt, &s.engine, "senior")?;
                tasks::link(&conn, &s.project, task, session)?;
                task
            }
        };
        let run = enqueue_queued_row(
            &conn,
            &s.project,
            session,
            Some(task),
            &s.engine,
            &prompt,
            effort.as_deref(),
            blocks_json.as_deref(),
        )?;
        run
    };
    tasks::changed(app);
    wake_queue(app);
    Ok(run)
}

/// Intento reclamado: (run, sesión, prompt literal, esfuerzo).
pub type QueueClaim = (i64, i64, String, Option<String>);

pub fn claim_queued(conn: &Connection) -> CmdResult<Option<QueueClaim>> {
    // Con Detener activo la cola se conserva intacta hasta reanudar.
    if crate::automation::is_halted(conn)? { return Ok(None); }
    ensure_queue_blocks_col(conn).map_err(err)?;
    let mut q=conn.prepare("SELECT r.id,r.session_id,r.prompt,r.queue_effort,r.project,r.task_id,r.provider FROM task_runs r JOIN tasks t ON t.id=r.task_id JOIN sessions s ON s.id=r.session_id
        WHERE r.outcome='queued' AND r.ended_ms IS NULL AND s.closed=0 AND t.status NOT IN ('blocked','done','cancelled','backlog')
        AND NOT EXISTS(SELECT 1 FROM task_runs act WHERE act.scope=r.scope AND act.ended_ms IS NULL AND act.outcome NOT IN ('queued','paused'))
        AND NOT EXISTS(SELECT 1 FROM task_dependencies d JOIN tasks dep ON dep.id=d.requires_id WHERE d.task_id=t.id AND dep.status!='done')
        ORDER BY CASE WHEN r.queue_order > 0 THEN 0 ELSE 1 END, r.queue_order ASC, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, r.id").map_err(err)?;
    let mut rows=q.query([]).map_err(err)?;
    while let Some(row)=rows.next().map_err(err)? {
        let project:String=row.get(4).map_err(err)?;
        if technical_active(conn,&project).map_err(err)? >= tasks::parallel_limit(conn,&project).map_err(err)? {continue;}
        // Sin cupo del proveedor el intento sigue en cola; no se reclama para fallar al arrancar (F05).
        let provider:String=row.get(6).map_err(err)?;
        if provider_active(conn,&provider,None).map_err(err)? >= crate::providers::concurrency_limit(conn,&provider) {continue;}
        let id:i64=row.get(0).map_err(err)?;
        if conn.execute("UPDATE task_runs SET outcome='preparing' WHERE id=?1 AND outcome='queued' AND ended_ms IS NULL",[id]).map_err(err)?==1 {
            return Ok(Some((id,row.get(1).map_err(err)?,row.get(2).map_err(err)?,row.get(3).map_err(err)?)));
        }
    }
    Ok(None)
}

// Detener cambia la generación bajo el mismo lock de SQLite que reclama la fila.
fn claim_for_dispatch(conn: &Connection, gate: &crate::automation::DispatchGate) -> CmdResult<Option<(QueueClaim, u64)>> {
    Ok(claim_queued(conn)?.map(|claim| (claim, gate.generation())))
}

pub fn wake_queue(app: &AppHandle) {
    let queued=app.state::<AppState>().db.lock().ok().and_then(|conn|conn.query_row("SELECT EXISTS(SELECT 1 FROM task_runs WHERE outcome='queued' AND ended_ms IS NULL)",[],|r|r.get::<_,bool>(0)).ok()).unwrap_or(false);
    if !queued {return;}
    let app=app.clone();
    std::thread::spawn(move || {
        let state=app.state::<AppState>();
        let Ok(_worker)=state.flow_dispatch.lock() else {return};
        loop {
            let next=state.db.lock().map_err(err).and_then(|conn|claim_for_dispatch(&conn, &state.dispatch_gate));
            let ((run,id,prompt,effort), generation)=match next {Ok(Some(next))=>next,Ok(None)=>break,Err(e)=>{eprintln!("cola Flow: {e}");break}};
            let result=(|| {
                state.dispatch_gate.ensure_generation(&*state.db.lock().map_err(err)?, generation)?;
                let session=crate::claude::open_session(&state,id)?;
                let effort=crate::routing::prepare(&app,&session,run,effort)?;
                let blocks_json: Option<String> = {
                    let conn = state.db.lock().map_err(err)?;
                    let _ = ensure_queue_blocks_col(&conn);
                    conn.query_row("SELECT queue_blocks_json FROM task_runs WHERE id=?1", [run], |r| r.get(0))
                        .optional()
                        .map_err(err)?
                        .flatten()
                };
                let message = prepare_queued_message(std::path::Path::new(session.cwd()), &session.engine, prompt, blocks_json.as_deref())?;
                if session.engine=="codex" {
                    let task=tasks::linked(&*state.db.lock().map_err(err)?,id).map_err(err)?;
                    crate::codex::send_prepared(&app,&session.project,Some(&session),task,message,effort,(run,generation))
                } else {crate::claude::send_prepared_content(&app,id,message,effort,Vec::new(),None,Some(&session.engine),(run,generation))}
            })();
            if let Err(error)=result {record(&app,|conn|fail_start(conn,run,&error).map_err(err));}
            tasks::changed(&app);
        }
    });
}

#[tauri::command]
pub fn flow_enqueue(
    app: AppHandle,
    project: String,
    session: i64,
    prompt: String,
    effort: Option<String>,
    blocks: Option<Vec<crate::attachments::MessageBlock>>,
) -> CmdResult<i64> {
    {let state=app.state::<AppState>();let conn=state.db.lock().map_err(err)?;
     let project=crate::workspace::project_path(&conn,&project)?;
     if !crate::db::session(&conn,session).map_err(err)?.is_some_and(|s|s.project==project) {return Err("sesión fuera del proyecto".into());}}
    enqueue_session_with_blocks(&app,session,prompt,effort,blocks)
}

/// Qué hacer con un intento abierto al pedir su cancelación.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CancelTarget {
    /// Estaba en cola o pausado y quedó cancelado sin llegar a ejecutarse.
    Cancelled,
    /// Ya se ejecuta: hay que interrumpir al proveedor.
    Live { provider: String, scope: String, session: Option<i64> },
}

/// Decide y aplica la cancelación de un pendiente con un solo lock SQLite (B-06): el
/// despachador no puede reclamarlo entre la lectura del estado y el cierre, así que un
/// intento que ya arrancó nunca se marca `cancelled` mientras su proveedor sigue ejecutándolo.
pub(crate) fn cancel_open_run(conn: &Connection, project: &str, run: i64) -> CmdResult<CancelTarget> {
    let (provider,scope,session,outcome)=conn.query_row("SELECT provider,scope,session_id,outcome FROM task_runs WHERE id=?1 AND project=?2 AND ended_ms IS NULL",params![run,project],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,Option<i64>>(2)?,r.get::<_,String>(3)?))).optional().map_err(err)?.ok_or("intento no activo o ajeno")?;
    match outcome.as_str() {
        "queued" | "paused" => { finish(conn,run,"cancelled").map_err(err)?; Ok(CancelTarget::Cancelled) }
        "preparing" => Err("el intento está arrancando; espera la confirmación de despacho".into()),
        _ => Ok(CancelTarget::Live { provider, scope, session }),
    }
}

#[tauri::command]
pub fn flow_cancel_run(app: AppHandle, project: String, run: i64) -> CmdResult<()> {
    let state=app.state::<AppState>();
    let target={let conn=state.db.lock().map_err(err)?;
        let project=crate::workspace::project_path(&conn,&project)?;
        cancel_open_run(&conn,&project,run)?};
    let CancelTarget::Live{provider,scope,session}=target else {tasks::changed(&app);wake_queue(&app);return Ok(());};
    if provider=="codex" {crate::codex::interrupt(&app,&scope)} else {
        let id=run_session(&scope,session).ok_or("falta identidad de sesión")?;
        if provider=="claude" {state.claude.interrupt(id)} else {state.acp.interrupt(id)}
    }
}

fn run_session(scope: &str, session: Option<i64>) -> Option<i64> {
    session.or_else(||scope.strip_prefix("session:").and_then(|s|s.parse().ok()))
}

const STOP_POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(200);
const STOP_RETRY_INTERVAL: std::time::Duration = std::time::Duration::from_secs(1);

fn interrupt_live(
    app: &AppHandle,
    (run, provider, scope, session, _): &LiveRun,
    deadline: std::time::Instant,
    first: bool,
) -> CmdResult<()> {
    if provider == "codex" {
        return crate::codex::interrupt_run(app, scope, *run, deadline);
    }
    let state = app.state::<AppState>();
    let id = run_session(scope, *session).ok_or("falta identidad de sesión")?;
    if provider == "claude" {
        state.claude.interrupt_run(id, *run, deadline)
    } else {
        state.acp.interrupt_for_halt(app, id, *run, deadline, first)
    }
}

/// Turno interrumpido por Detener. `error` queda si el proveedor no confirmó la parada.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StoppedRun {
    pub run: i64,
    pub session_id: Option<i64>,
    pub project: String,
    pub error: Option<String>,
}

pub(crate) type LiveRun = (i64, String, String, Option<i64>, String);

/// Turnos ya despachados y sin cerrar, de cualquier proyecto.
fn live_runs(conn: &Connection) -> CmdResult<Vec<LiveRun>> {
    let mut q=conn.prepare("SELECT id,provider,scope,session_id,project FROM task_runs
        WHERE ended_ms IS NULL AND outcome NOT IN ('preparing','queued','paused') ORDER BY id").map_err(err)?;
    let rows=q.query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}

/// Persiste las pausas de las sesiones activas en la misma transacción de Detener.
pub(crate) fn pause_live(conn: &Connection) -> CmdResult<Vec<LiveRun>> {
    let live = live_runs(conn)?;
    for (_, _, scope, session, _) in &live {
        if let Some(id) = run_session(scope, *session) {
            crate::db::set_session_paused(conn, id, Some("detener todo")).map_err(err)?;
        }
    }
    Ok(live)
}

struct StopAttempt {
    report: StoppedRun,
    next_retry: std::time::Instant,
    in_flight: bool,
    sent: bool,
}

/// El plazo incluye las respuestas y las escrituras bloqueadas al proveedor.
/// Cada intento en vuelo se liga al ID del turno y no se espera al hilo al vencer el plazo.
fn stop_live_with(
    deadline: std::time::Instant,
    poll_interval: std::time::Duration,
    retry_interval: std::time::Duration,
    initial: Vec<LiveRun>,
    mut read_live: impl FnMut() -> CmdResult<Vec<LiveRun>>,
    interrupt: impl Fn(&LiveRun, std::time::Instant, bool) -> CmdResult<()> + Send + Sync + 'static,
) -> CmdResult<Vec<StoppedRun>> {
    use std::{collections::BTreeMap, sync::{Arc, mpsc}, time::Instant};

    let interrupt = Arc::new(interrupt);
    let (tx, rx) = mpsc::channel::<(i64, CmdResult<()>)>();
    let new_attempt = |(run, _, scope, session, project): &LiveRun| StopAttempt {
        report: StoppedRun { run: *run, session_id: run_session(scope, *session), project: project.clone(), error: None },
        next_retry: Instant::now(),
        in_flight: false,
        sent: false,
    };
    let mut attempts: BTreeMap<_, _> = initial.iter().map(|row| (row.0, new_attempt(row))).collect();

    let mut received: Option<(i64, CmdResult<()>)> = None;
    loop {
        for (run, result) in received.take().into_iter().chain(rx.try_iter()) {
            if let Some(attempt) = attempts.get_mut(&run) {
                attempt.in_flight = false;
                attempt.sent |= result.is_ok();
                attempt.report.error = result.err();
                attempt.next_retry = Instant::now() + if attempt.sent { retry_interval } else { poll_interval };
            }
        }

        let live = read_live()?;
        let now = Instant::now();
        for row in &live {
            let attempt = attempts.entry(row.0).or_insert_with(|| new_attempt(row));
            if now >= deadline || attempt.in_flight || now < attempt.next_retry {
                continue;
            }

            let (tx, interrupt, row, first) = (tx.clone(), Arc::clone(&interrupt), row.clone(), !attempt.sent);
            attempt.in_flight = true;
            std::thread::spawn(move || {
                if Instant::now() < deadline {
                    let result = interrupt(&row, deadline, first);
                    let _ = tx.send((row.0, result));
                }
            });
        }

        if live.is_empty() || Instant::now() >= deadline {
            return Ok(attempts.into_values().map(|mut attempt| {
                if live.iter().any(|r| r.0 == attempt.report.run) {
                    attempt.report.error.get_or_insert_with(|| "el proveedor aún no ha confirmado la parada".into());
                } else {
                    attempt.report.error = None;
                }
                attempt.report
            }).collect());
        }
        let left = deadline.saturating_duration_since(Instant::now());
        received = rx.recv_timeout(poll_interval.min(left)).ok();
    }
}

pub(crate) fn stop_live(app: &AppHandle, deadline: std::time::Instant, initial: Vec<LiveRun>) -> CmdResult<Vec<StoppedRun>> {
    let state = app.state::<AppState>();
    let handle = app.clone();
    let stopped = stop_live_with(
        deadline,
        STOP_POLL_INTERVAL,
        STOP_RETRY_INTERVAL,
        initial,
        || state.db_read.read_cmd(live_runs),
        move |row, deadline, first| interrupt_live(&handle, row, deadline, first),
    )?;
    for run in &stopped {
        if let Some(id) = run.session_id {
            crate::handoff::notify_paused(app, id, "detener todo");
        }
    }
    Ok(stopped)
}

/// Elemento pendiente en la cola persistente (`queued` o `paused`) antes de despacho (Q-02).
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QueuedItem {
    pub id: i64,
    pub session_id: Option<i64>,
    pub task_id: Option<i64>,
    pub project: String,
    pub provider: String,
    pub prompt: String,
    pub effort: Option<String>,
    pub outcome: String,
    pub started_ms: i64,
    pub queue_order: i64,
    pub revision: i64,
    pub blocks: Option<Vec<crate::attachments::MessageBlock>>,
}

pub fn list_queued(conn: &Connection, project: &str, session: Option<i64>) -> CmdResult<Vec<QueuedItem>> {
    ensure_queue_blocks_col(conn).map_err(err)?;
    let mut stmt = conn.prepare(
        "SELECT r.id, r.session_id, r.task_id, r.project, r.provider, coalesce(r.prompt,''), r.queue_effort, r.outcome, r.started_ms, coalesce(r.queue_order, 0), coalesce(r.queue_revision, 1), r.queue_blocks_json
         FROM task_runs r LEFT JOIN tasks t ON t.id = r.task_id
         WHERE r.project = ?1 AND r.ended_ms IS NULL AND r.outcome IN ('queued', 'paused')
           AND (?2 IS NULL OR r.session_id = ?2)
         ORDER BY CASE WHEN r.queue_order > 0 THEN 0 ELSE 1 END, r.queue_order ASC, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, r.id",
    ).map_err(err)?;
    let rows = stmt
        .query_map(params![project, session], |r| {
            let raw_blocks: Option<String> = r.get(11)?;
            let blocks = raw_blocks
                .as_deref()
                .and_then(|s| serde_json::from_str::<Vec<crate::attachments::MessageBlock>>(s).ok());
            Ok(QueuedItem {
                id: r.get(0)?,
                session_id: r.get(1)?,
                task_id: r.get(2)?,
                project: r.get(3)?,
                provider: r.get(4)?,
                prompt: r.get(5)?,
                effort: r.get(6)?,
                outcome: r.get(7)?,
                started_ms: r.get(8)?,
                queue_order: r.get(9)?,
                revision: r.get(10)?,
                blocks,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(rows)
}

/// Reordena elementos pendientes en cola (`queued`/`paused`) dentro de `project` (T16).
pub fn reorder_queued(conn: &Connection, project: &str, ordered_ids: &[i64]) -> CmdResult<()> {
    ensure_queue_blocks_col(conn).map_err(err)?;
    let tx = conn.unchecked_transaction().map_err(err)?;
    for (idx, run_id) in ordered_ids.iter().enumerate() {
        let updated = tx
            .execute(
                "UPDATE task_runs SET queue_order = ?3, queue_revision = coalesce(queue_revision,1) + 1
                 WHERE id = ?1 AND project = ?2 AND ended_ms IS NULL AND outcome IN ('queued', 'paused')",
                params![run_id, project, (idx as i64) + 1],
            )
            .map_err(err)?;
        if updated != 1 {
            return Err(format!("el intento {run_id} ya no está pendiente en cola o pertenece a otro proyecto"));
        }
    }
    tx.commit().map_err(err)?;
    Ok(())
}

/// Edita el prompt, esfuerzo y/o bloques multimodales de un elemento aún en cola (`queued` o `paused`).
/// Nunca muta un intento ya en `preparing`, `running` o finalizado.
/// - Si se proporciona `blocks`, reemplaza el documento completo de bloques sin duplicaciones.
/// - Si solo se edita texto (`blocks = None`) sobre un turno con imágenes/archivos/enlaces,
///   actualiza los bloques textuales sin conservar instrucciones antiguas duplicadas:
///   si `prompt` contiene segmentos separados por `\n\n` que coinciden con las ranuras de texto
///   existentes, actualiza cada ranura en su sitio; en caso contrario sustituye todo el texto
///   antiguo por `prompt` y conserva todos los bloques no textuales en su orden relativo.
pub fn edit_queued(
    conn: &Connection,
    project: &str,
    run: i64,
    prompt: &str,
    effort: Option<&str>,
    blocks: Option<Vec<crate::attachments::MessageBlock>>,
) -> CmdResult<()> {
    validate_queued_prompt(prompt, blocks.as_ref().is_some_and(|b| !b.is_empty()))?;
    ensure_queue_blocks_col(conn).map_err(err)?;
    let (effective_prompt, next_blocks_json): (String, Option<String>) = match blocks {
        Some(b) if !b.is_empty() => {
            let derived = if prompt.trim().is_empty() {
                b.iter()
                    .filter_map(|blk| match blk {
                        crate::attachments::MessageBlock::Text { text } if !text.trim().is_empty() => Some(text.as_str()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("\n\n")
            } else {
                prompt.to_string()
            };
            (derived, Some(serde_json::to_string(&b).map_err(err)?))
        }
        Some(_) => (prompt.to_string(), None),
        None => {
            let existing: Option<String> = conn
                .query_row(
                    "SELECT queue_blocks_json FROM task_runs
                     WHERE id = ?1 AND project = ?2 AND ended_ms IS NULL AND outcome IN ('queued', 'paused')",
                    params![run, project],
                    |r| r.get(0),
                )
                .optional()
                .map_err(err)?
                .flatten();
            if let Some(raw) = existing {
                if let Ok(parsed) = serde_json::from_str::<Vec<crate::attachments::MessageBlock>>(&raw) {
                    let has_non_text = parsed
                        .iter()
                        .any(|b| !matches!(b, crate::attachments::MessageBlock::Text { .. }));
                    if has_non_text {
                        let text_slots = parsed
                            .iter()
                            .filter(|b| matches!(b, crate::attachments::MessageBlock::Text { .. }))
                            .count();
                        let parts: Vec<&str> = prompt.split("\n\n").collect();
                        let updated_blocks: Vec<crate::attachments::MessageBlock> = if text_slots > 0 && parts.len() == text_slots {
                            let mut part_idx = 0usize;
                            parsed
                                .into_iter()
                                .map(|b| match b {
                                    crate::attachments::MessageBlock::Text { .. } => {
                                        let next = parts[part_idx].to_string();
                                        part_idx += 1;
                                        crate::attachments::MessageBlock::Text { text: next }
                                    }
                                    other => other,
                                })
                                .collect()
                        } else {
                            // Reemplaza todo el texto anterior sin conservar instrucciones obsoletas,
                            // manteniendo intactos todos los bloques no textuales en su orden relativo.
                            let mut kept = Vec::with_capacity(parsed.len());
                            let mut inserted_text = false;
                            for b in parsed {
                                match b {
                                    crate::attachments::MessageBlock::Text { .. } => {
                                        if !inserted_text {
                                            kept.push(crate::attachments::MessageBlock::Text { text: prompt.to_string() });
                                            inserted_text = true;
                                        }
                                    }
                                    other => kept.push(other),
                                }
                            }
                            if !inserted_text {
                                kept.insert(0, crate::attachments::MessageBlock::Text { text: prompt.to_string() });
                            }
                            kept
                        };
                        (prompt.to_string(), Some(serde_json::to_string(&updated_blocks).map_err(err)?))
                    } else {
                        (prompt.to_string(), None)
                    }
                } else {
                    (prompt.to_string(), None)
                }
            } else {
                (prompt.to_string(), None)
            }
        }
    };
    let updated = conn.execute(
        "UPDATE task_runs SET prompt = ?3, queue_effort = ?4, queue_blocks_json = ?5, queue_revision = coalesce(queue_revision,1) + 1
         WHERE id = ?1 AND project = ?2 AND ended_ms IS NULL AND outcome IN ('queued', 'paused')",
        params![run, project, effective_prompt, effort, next_blocks_json],
    ).map_err(err)?;
    if updated != 1 {
        return Err("el intento ya no está pendiente en cola o pertenece a otro proyecto".into());
    }
    Ok(())
}

/// Pausa o reanuda un elemento pendiente en cola. Un elemento en `paused` no es
/// reclamado por `claim_queued` hasta que se reanuda explícitamente.
pub fn set_queued_paused(conn: &Connection, project: &str, run: i64, paused: bool) -> CmdResult<()> {
    let (from, to) = if paused { ("queued", "paused") } else { ("paused", "queued") };
    let updated = conn.execute(
        "UPDATE task_runs SET outcome = ?4
         WHERE id = ?1 AND project = ?2 AND ended_ms IS NULL AND outcome = ?3",
        params![run, project, from, to],
    ).map_err(err)?;
    if updated != 1 {
        return Err("el intento no puede cambiar de estado de pausa o pertenece a otro proyecto".into());
    }
    Ok(())
}

#[tauri::command]
pub fn flow_queue_list(app: AppHandle, project: String, session: Option<i64>) -> CmdResult<Vec<QueuedItem>> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = crate::workspace::project_path(&conn, &project)?;
    list_queued(&conn, &project, session)
}

#[tauri::command]
pub fn flow_queue_edit(
    app: AppHandle,
    project: String,
    run: i64,
    prompt: String,
    effort: Option<String>,
    blocks: Option<Vec<crate::attachments::MessageBlock>>,
) -> CmdResult<()> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(err)?;
        let project = crate::workspace::project_path(&conn, &project)?;
        edit_queued(&conn, &project, run, &prompt, effort.as_deref(), blocks)?;
    }
    tasks::changed(&app);
    Ok(())
}

#[tauri::command]
pub fn flow_queue_reorder(app: AppHandle, project: String, ordered_ids: Vec<i64>) -> CmdResult<()> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(err)?;
        let project = crate::workspace::project_path(&conn, &project)?;
        reorder_queued(&conn, &project, &ordered_ids)?;
    }
    tasks::changed(&app);
    Ok(())
}

#[tauri::command]
pub fn flow_queue_pause(app: AppHandle, project: String, run: i64, paused: bool) -> CmdResult<()> {
    let state = app.state::<AppState>();
    {
        let conn = state.db.lock().map_err(err)?;
        let project = crate::workspace::project_path(&conn, &project)?;
        set_queued_paused(&conn, &project, run, paused)?;
    }
    tasks::changed(&app);
    if !paused {
        wake_queue(&app);
    }
    Ok(())
}

#[cfg(test)]
mod queue_control_tests {
    use super::*;

    #[test]
    fn halt_rejects_new_and_prepared_turns_and_keeps_the_queue_until_resume() {
        let mut conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let s1 = crate::db::create_session(&conn, "/proj-a", "claude", "A", &["A"]).unwrap().id;
        let s2 = crate::db::create_session(&conn, "/proj-a", "claude", "B", &["B"]).unwrap().id;
        conn.execute_batch(
            "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES
              (1,'/proj-a','T1','G1','C1','normal','low','ready'),
              (2,'/proj-a','T2','G2','C2','normal','low','ready');",
        ).unwrap();
        let queued = prepare(&conn, "/proj-a", &session_scope(s1), "claude", Some(s1), Some(1), "en cola", false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='queued' WHERE id=?1", [queued]).unwrap();
        let starting = prepare(&conn, "/proj-a", &session_scope(s2), "claude", Some(s2), Some(2), "arrancando", false).unwrap();
        assert!(live_runs(&conn).unwrap().is_empty(), "lo que no se ha despachado no se interrumpe");

        crate::automation::set_halted(&mut conn, true).unwrap();
        assert!(prepare(&conn, "/proj-a", "otro", "claude", None, None, "nuevo", false).unwrap_err().starts_with("work_halted:"));
        assert_eq!(claim_queued(&conn).unwrap(), None, "la cola espera");
        let tx = conn.transaction().unwrap();
        let late = begin_prepared(&tx, "/proj-a", &session_scope(s2), "claude", Some(s2), Some(2), Some(starting)).unwrap_err();
        assert!(late.starts_with("work_halted:"), "{late}");
        tx.commit().unwrap();

        crate::automation::set_halted(&mut conn, false).unwrap();
        assert_eq!(claim_queued(&conn).unwrap().map(|c| c.0), Some(queued), "al reanudar sale lo que esperaba");
        conn.execute("UPDATE task_runs SET outcome='running' WHERE id=?1", [starting]).unwrap();
        assert_eq!(live_runs(&conn).unwrap().iter().map(|r| r.0).collect::<Vec<_>>(), [starting]);
        crate::automation::set_halted(&mut conn, true).unwrap();
        assert_eq!(crate::db::session(&conn, s2).unwrap().unwrap().paused.as_deref(), Some("detener todo"));
        assert_eq!(crate::db::session(&conn, s1).unwrap().unwrap().paused, None);
    }

    #[test]
    fn halt_cancels_the_claimed_flow_attempt_even_after_resume() {
        use std::{sync::Mutex, time::{Duration, Instant}};

        let db = Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap());
        let gate = crate::automation::DispatchGate::default();
        let (run, next, generation) = {
            let conn = db.lock().unwrap();
            let id = crate::db::create_session(&conn, "/proj-a", "opencode", "A", &["A"]).unwrap().id;
            conn.execute("INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status)
                VALUES (1,'/proj-a','T','G','C','normal','low','ready')", []).unwrap();
            let run = enqueue_queued_row(&conn, "/proj-a", id, Some(1), "opencode", "primero", None, None).unwrap();
            let next = enqueue_queued_row(&conn, "/proj-a", id, Some(1), "opencode", "segundo", None, None).unwrap();
            let (claim, generation) = claim_for_dispatch(&conn, &gate).unwrap().unwrap();
            assert_eq!(claim.0, run);
            (run, next, generation)
        };
        let limit = || Instant::now() + Duration::from_secs(5);
        gate.set_halted(&db, true, limit()).unwrap();
        assert!(claim_for_dispatch(&db.lock().unwrap(), &gate).unwrap().is_none());
        gate.set_halted(&db, false, limit()).unwrap();
        let error = gate.enter(&db, generation).unwrap_err();
        assert!(error.starts_with("work_halted:"), "{error}");

        let conn = db.lock().unwrap();
        fail_start(&conn, run, &error).unwrap();
        let (outcome, reason, dispatched): (String, String, Option<i64>) =
            conn.query_row("SELECT outcome,error,dispatched_ms FROM task_runs WHERE id=?1", [run],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!((outcome.as_str(), reason.as_str(), dispatched), ("cancelled", error.as_str(), None));
        let (claim, generation) = claim_for_dispatch(&conn, &gate).unwrap().unwrap();
        assert_eq!(claim.0, next);
        gate.ensure_generation(&conn, generation).unwrap();
    }

    #[test]
    fn stop_live_retries_after_ok_interrupt_until_run_closes() {
        use std::{sync::{Arc, Mutex}, time::{Duration, Instant}};

        let conn = Arc::new(Mutex::new(crate::db::open(std::path::Path::new(":memory:")).unwrap()));
        let (session, run) = {
            let db = conn.lock().unwrap();
            let session = crate::db::create_session(&db, "/proj-a", "opencode", "A", &["A"]).unwrap().id;
            let run = prepare(&db, "/proj-a", &session_scope(session), "opencode", Some(session), None, "hola", false).unwrap();
            db.execute("UPDATE task_runs SET outcome='running' WHERE id=?1", [run]).unwrap();
            (session, run)
        };
        let flags = Arc::new(Mutex::new(Vec::new()));
        let (worker_db, worker_flags) = (conn.clone(), flags.clone());
        let stopped = stop_live_with(
            Instant::now() + Duration::from_secs(2),
            Duration::from_millis(15),
            Duration::from_millis(50),
            Vec::new(),
            || live_runs(&conn.lock().unwrap()),
            move |live, _deadline, first| {
                worker_flags.lock().unwrap().push(first);
                if !first {
                    finish(&worker_db.lock().unwrap(), live.0, "cancelled").unwrap();
                }
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(*flags.lock().unwrap(), [true, false]);
        assert_eq!(stopped, [StoppedRun { run, session_id: Some(session), project: "/proj-a".into(), error: None }]);
    }

    #[test]
    fn halt_reports_a_paused_session_even_if_its_turn_ends_before_polling() {
        use std::time::{Duration, Instant};
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let session = crate::db::create_session(&conn, "/proj-a", "opencode", "A", &["A"]).unwrap().id;
        let run = prepare(&conn, "/proj-a", &session_scope(session), "opencode", Some(session), None, "hola", false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='running' WHERE id=?1", [run]).unwrap();

        let initial = pause_live(&conn).unwrap();
        finish(&conn, run, "completed").unwrap();
        let report = stop_live_with(
            Instant::now() + Duration::from_secs(1),
            Duration::from_millis(15),
            Duration::from_millis(50),
            initial,
            || live_runs(&conn),
            |_, _, _| panic!("un turno terminado no se debe interrumpir"),
        ).unwrap();
        assert_eq!(report, [StoppedRun { run, session_id: Some(session), project: "/proj-a".into(), error: None }]);
    }

    #[test]
    fn stop_live_bounds_total_budget_even_with_stalled_codex_rpc() {
        use std::{sync::{mpsc, Arc, Mutex}, time::{Duration, Instant}};

        let (seen_tx, seen_rx) = mpsc::channel();
        let (reader, writer) = crate::rpc::tests::fake(move |msg, _w| {
            assert_eq!(msg["method"], "turn/interrupt");
            let _ = seen_tx.send(msg["params"]["threadId"].as_str().unwrap().to_string());
        });
        let rpc = crate::rpc::Rpc::start(reader, writer, |_, _| {});
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let r1 = prepare(&conn, "/proj-a", "thread-1", "codex", None, None, "uno", false).unwrap();
        let r2 = prepare(&conn, "/proj-a", "thread-2", "codex", None, None, "dos", false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='running' WHERE id IN (?1, ?2)", params![r1, r2]).unwrap();

        // Mantiene un intento en vuelo para comprobar que la parada no espera a su hilo.
        let (release_tx, release_rx) = mpsc::channel();
        let release_rx = Arc::new(Mutex::new(release_rx));
        let started = Instant::now();
        let stopped = stop_live_with(
            started + Duration::from_millis(250),
            Duration::from_millis(20),
            Duration::from_millis(120),
            Vec::new(),
            || live_runs(&conn),
            move |live, deadline, _first| {
                let pending = rpc.send_request(
                    "turn/interrupt",
                    serde_json::json!({ "threadId": live.2, "turnId": "turn-1" }),
                )?;
                if live.0 == r1 {
                    let _ = release_rx.lock().unwrap().recv_timeout(Duration::from_secs(5));
                }
                pending.wait(deadline.saturating_duration_since(Instant::now())).map(|_| ())
            },
        )
        .unwrap();
        let elapsed = started.elapsed();
        assert!(elapsed < Duration::from_secs(2), "el plazo total tardó {elapsed:?}");
        assert_eq!(stopped.iter().map(|s| s.run).collect::<Vec<_>>(), [r1, r2]);
        assert!(stopped.iter().all(|s| s.error.is_some()), "sin confirmación: {stopped:?}");
        let mut received: Vec<String> = (0..2).map(|_| seen_rx.recv_timeout(Duration::from_secs(1)).unwrap()).collect();
        received.sort_unstable();
        assert_eq!(received, ["thread-1", "thread-2"]);
        release_tx.send(()).unwrap();
    }

    /// B-06: un pendiente pausado no ocupa cupo ni deja de estar pendiente al reiniciar o
    /// cerrarse su proveedor; al reanudarlo vuelve a la misma cola sin arrancar solo.
    #[test]
    fn paused_items_keep_no_capacity_and_survive_restart_and_provider_close() {
        let file = std::env::temp_dir().join(format!("b06-paused-{}.sqlite", uuid::Uuid::new_v4()));
        let conn = crate::db::open(&file).unwrap();
        let s1 = crate::db::create_session(&conn, "/proj-a", "claude", "A", &["A"]).unwrap().id;
        let s2 = crate::db::create_session(&conn, "/proj-a", "claude", "B", &["B"]).unwrap().id;
        let s3 = crate::db::create_session(&conn, "/proj-a", "claude", "C", &["C"]).unwrap().id;
        conn.execute_batch(
            "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES
              (1,'/proj-a','T1','G1','C1','normal','low','ready'),
              (2,'/proj-a','T2','G2','C2','normal','low','ready'),
              (3,'/proj-a','T3','G3','C3','normal','low','ready');",
        ).unwrap();
        let paused = prepare(&conn, "/proj-a", &session_scope(s1), "claude", Some(s1), Some(1), "pausado", false).unwrap();
        let queued = prepare(&conn, "/proj-a", &session_scope(s2), "claude", Some(s2), Some(2), "en cola", false).unwrap();
        for run in [paused, queued] {
            conn.execute("UPDATE task_runs SET outcome='queued' WHERE id=?1", [run]).unwrap();
        }
        set_queued_paused(&conn, "/proj-a", paused, true).unwrap();
        assert_eq!(technical_active(&conn, "/proj-a").unwrap(), 0, "nada se está ejecutando");
        assert_eq!(provider_active(&conn, "claude", None).unwrap(), 0, "un pausado no ocupa cupo del proveedor");
        assert_eq!(dispatched_for_session(&conn, s1).unwrap(), None, "un pausado no está despachado");

        // Cierre del proveedor: una ejecución real se interrumpe; los pendientes no.
        let running = prepare(&conn, "/proj-a", &session_scope(s3), "claude", Some(s3), Some(3), "en marcha", false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='running' WHERE id=?1", [running]).unwrap();
        provider_closed(&conn, "claude").unwrap();
        let outcome = |c: &Connection, id: i64| c.query_row("SELECT outcome || ':' || (ended_ms IS NULL) FROM task_runs WHERE id=?1", [id], |r| r.get::<_, String>(0)).unwrap();
        assert_eq!(outcome(&conn, running), "interrupted:0");
        assert_eq!(outcome(&conn, paused), "paused:1");
        assert_eq!(outcome(&conn, queued), "queued:1");
        drop(conn);

        // Reinicio: la recuperación conserva la pausa sin reanudarla.
        let conn = crate::db::open(&file).unwrap();
        recovery(&conn).unwrap();
        assert_eq!(outcome(&conn, paused), "paused:1");
        assert!(list_queued(&conn, "/proj-a", None).unwrap().iter().any(|i| i.id == paused), "sigue en la cola");
        assert_eq!(claim_queued(&conn).unwrap().map(|c| c.0), Some(queued), "solo arranca lo que no está pausado");
        finish(&conn, queued, "completed").unwrap();
        assert_eq!(claim_queued(&conn).unwrap(), None, "el pausado no se reanuda solo");

        // Reanudar actualiza la misma fila y vuelve a ser reclamable con su prompt.
        set_queued_paused(&conn, "/proj-a", paused, false).unwrap();
        let claimed = claim_queued(&conn).unwrap().unwrap();
        assert_eq!((claimed.0, claimed.2.as_str()), (paused, "pausado"));
        drop(conn);
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn queued_items_can_be_listed_edited_paused_and_resumed_within_project_scope() {
        let conn = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let s1 = crate::db::create_session(&conn, "/proj-a", "claude", "A", &["A"]).unwrap().id;
        let s2 = crate::db::create_session(&conn, "/proj-a", "codex", "B", &["B"]).unwrap().id;
        conn.execute_batch(
            "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES
              (1,'/proj-a','T1','G1','C1','normal','low','ready'),
              (2,'/proj-a','T2','G2','C2','urgent','low','ready');",
        ).unwrap();
        let r1 = prepare(&conn, "/proj-a", &session_scope(s1), "claude", Some(s1), Some(1), "original 1", false).unwrap();
        let r2 = prepare(&conn, "/proj-a", &session_scope(s2), "codex", Some(s2), Some(2), "original 2", false).unwrap();
        conn.execute("UPDATE task_runs SET outcome='queued', queue_effort='low' WHERE id=?1", [r1]).unwrap();
        conn.execute("UPDATE task_runs SET outcome='queued', queue_effort='medium' WHERE id=?1", [r2]).unwrap();

        // Orden por prioridad de tarea: urgent (r2) antes que normal (r1).
        let items = list_queued(&conn, "/proj-a", None).unwrap();
        assert_eq!(items.iter().map(|i| i.id).collect::<Vec<_>>(), vec![r2, r1]);

        // Editar en cola funciona y rechaza otro proyecto o texto vacío.
        edit_queued(&conn, "/proj-a", r2, "editado 2", Some("high"), None).unwrap();
        assert!(edit_queued(&conn, "/proj-b", r2, "ajeno", None, None).is_err());
        assert!(edit_queued(&conn, "/proj-a", r2, "   ", None, None).is_err());
        let only_s2 = list_queued(&conn, "/proj-a", Some(s2)).unwrap();
        assert_eq!(only_s2.len(), 1);
        assert_eq!(only_s2[0].prompt, "editado 2");
        assert_eq!(only_s2[0].effort.as_deref(), Some("high"));

        // Pausar r2 hace que claim_queued salte r2 y reclame r1.
        set_queued_paused(&conn, "/proj-a", r2, true).unwrap();
        let claimed = claim_queued(&conn).unwrap().unwrap();
        assert_eq!(claimed.0, r1);
        // r1 ahora está en 'preparing': no puede editarse ni pausarse.
        assert!(edit_queued(&conn, "/proj-a", r1, "tarde", None, None).is_err());
        assert!(set_queued_paused(&conn, "/proj-a", r1, true).is_err());

        // Reanudar r2 lo devuelve a 'queued' y permite reclamarlo.
        finish(&conn, r1, "completed").unwrap();
        set_queued_paused(&conn, "/proj-a", r2, false).unwrap();
        let claimed2 = claim_queued(&conn).unwrap().unwrap();
        assert_eq!(claimed2.0, r2);
        assert_eq!(claimed2.2, "editado 2");
        assert_eq!(claimed2.3.as_deref(), Some("high"));
    }

    #[test]
    fn queued_ordered_blocks_preserve_interleaved_images_and_block_non_vision_adapters() {
        let dir = std::env::temp_dir().join(format!("filigranas-qblocks-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        // Minimal valid 1x1 PNG encoded in base64.
        let png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
        let blocks = vec![
            crate::attachments::MessageBlock::Text { text: "antes".into() },
            crate::attachments::MessageBlock::File { name: "captura.png".into(), data: png_b64.into() },
            crate::attachments::MessageBlock::Text { text: "despues".into() },
        ];
        let raw = serde_json::to_string(&blocks).unwrap();

        let ok = prepare_queued_message(&dir, "claude", "fallback".into(), Some(&raw)).unwrap();
        assert!(ok.is_ordered());
        assert!(ok.has_images());

        let denied = prepare_queued_message(&dir, "opencode", "fallback".into(), Some(&raw))
            .err()
            .expect("debe rechazar adaptador sin visión");
        assert!(denied.starts_with("adapter_no_vision:"), "{denied}");

        // Recorrido completo: imagen A + instrucción A + imagen B + instrucción B -> encolar -> editar -> reiniciar (reabrir SQLite) -> despachar.
        let proj = dir.to_string_lossy().to_string();
        let db_file = dir.join("queue-restart.sqlite");
        let run_id = {
            let disk = crate::db::open(&db_file).unwrap();
            ensure_queue_blocks_col(&disk).unwrap();
            let sid = crate::db::create_session(&disk, &proj, "claude", "S-restart", &["S-restart"]).unwrap().id;
            let rid = prepare(&disk, &proj, &session_scope(sid), "claude", Some(sid), None, "instrucción A\ninstrucción B", false).unwrap();
            let initial_blocks = serde_json::to_string(&vec![
                crate::attachments::MessageBlock::File { name: "img-a.png".into(), data: png_b64.into() },
                crate::attachments::MessageBlock::Text { text: "instrucción A".into() },
                crate::attachments::MessageBlock::File { name: "img-b.png".into(), data: png_b64.into() },
                crate::attachments::MessageBlock::Text { text: "instrucción B".into() },
            ])
            .unwrap();
            disk.execute(
                "UPDATE task_runs SET outcome='queued', queue_effort='high', queue_blocks_json=?2 WHERE id=?1",
                params![rid, initial_blocks],
            )
            .unwrap();
            // Editar texto con 2 ranuras (\n\n) preserva imágenes A y B y actualiza ranura 1 sin duplicar.
            edit_queued(&disk, &proj, rid, "instrucción A editada\n\ninstrucción B", Some("high"), None).unwrap();
            rid
        };
        let reopened = crate::db::open(&db_file).unwrap();
        let (stored_prompt, stored_blocks): (String, Option<String>) = reopened
            .query_row("SELECT prompt, queue_blocks_json FROM task_runs WHERE id=?1", [run_id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        let dispatched = prepare_queued_message(&dir, "claude", stored_prompt, stored_blocks.as_deref()).unwrap();
        assert!(dispatched.is_ordered());
        let crate::attachments::SerializedMessage::Interleaved { claude: c2, .. } =
            dispatched.serialize_for(crate::attachments::AdapterCapabilities::for_engine("claude")).unwrap()
        else {
            panic!("esperaba bloques intercalados tras reinicio");
        };
        assert_eq!(c2.len(), 4);
        assert_eq!(c2[0]["type"], "image");
        assert_eq!(c2[1]["text"], "instrucción A editada");
        assert_eq!(c2[2]["type"], "image");
        assert_eq!(c2[3]["text"], "instrucción B");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn t16_active_turn_plus_three_queued_supports_second_text_edit_reorder_cancel_restart_and_single_dispatch() {
        let dir = std::env::temp_dir().join(format!("filigranas-t16-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let proj = dir.to_string_lossy().to_string();
        let db_file = dir.join("t16.sqlite");
        let png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVE0AAAAASUVORK5CYII=";

        let (active_run, q1, q2, q3) = {
            let conn = crate::db::open(&db_file).unwrap();
            let sid = crate::db::create_session(&conn, &proj, "claude", "S-T16", &["S-T16"]).unwrap().id;
            conn.execute(
                "INSERT INTO tasks(id,project,title,goal,criteria,priority,risk,status) VALUES(1,?1,'T16','G','C','normal','low','ready')",
                [&proj],
            )
            .unwrap();
            // 1 turno activo en ejecución.
            let active_id = prepare(&conn, &proj, &session_scope(sid), "claude", Some(sid), Some(1), "turno activo", false).unwrap();
            conn.execute("UPDATE task_runs SET outcome='running' WHERE id=?1", [active_id]).unwrap();

            // 3 mensajes en cola sobre la MISMA sesión (q2 contiene imagen A + instr A + imagen B + instr B).
            let r1 = enqueue_queued_row(&conn, &proj, sid, Some(1), "claude", "pendiente 1", None, None).unwrap();
            let blocks_q2 = serde_json::to_string(&vec![
                crate::attachments::MessageBlock::File { name: "a.png".into(), data: png_b64.into() },
                crate::attachments::MessageBlock::Text { text: "instrucción A".into() },
                crate::attachments::MessageBlock::File { name: "b.png".into(), data: png_b64.into() },
                crate::attachments::MessageBlock::Text { text: "instrucción B".into() },
            ])
            .unwrap();
            let r2 = enqueue_queued_row(
                &conn,
                &proj,
                sid,
                Some(1),
                "claude",
                "instrucción A\n\ninstrucción B",
                Some("high"),
                Some(&blocks_q2),
            )
            .unwrap();
            let r3 = enqueue_queued_row(&conn, &proj, sid, Some(1), "claude", "pendiente 3", None, None).unwrap();

            // Mientras el turno activo corre, claim_queued NO puede reclamar ningún pendiente de esa sesión.
            assert!(claim_queued(&conn).unwrap().is_none());

            // Editar el SEGUNDO texto de q2 usando prompt con dos ranuras (\n\n): no duplica ni borra imágenes.
            edit_queued(&conn, &proj, r2, "instrucción A\n\ninstrucción B corregida", Some("high"), None).unwrap();

            // Reordenar cola: q3 primero, q2 segundo, q1 tercero; luego cancelar q1 sin cancelar el turno activo.
            reorder_queued(&conn, &proj, &[r3, r2, r1]).unwrap();
            finish(&conn, r1, "cancelled").unwrap();

            // El turno activo sigue vivo.
            assert_eq!(active(&conn, &session_scope(sid)).unwrap(), Some(active_id));
            (active_id, r1, r2, r3)
        };

        // Reinicio: reabrir SQLite desde disco.
        let reopened = crate::db::open(&db_file).unwrap();
        let queued = list_queued(&reopened, &proj, None).unwrap();
        assert_eq!(queued.iter().map(|i| i.id).collect::<Vec<_>>(), vec![q3, q2]);
        assert!(queued.iter().all(|i| i.id != q1));
        assert!(queued[1].revision >= 3); // edit + reorder

        // Finalizar el turno activo habilita el despacho único en el orden reordenado (q3 -> q2).
        finish(&reopened, active_run, "completed").unwrap();

        let first = claim_queued(&reopened).unwrap().expect("debe reclamar q3");
        assert_eq!(first.0, q3);
        // Mientras q3 está en preparing, q2 no se reclama (despacho único por sesión).
        assert!(claim_queued(&reopened).unwrap().is_none());
        finish(&reopened, q3, "completed").unwrap();

        let second = claim_queued(&reopened).unwrap().expect("debe reclamar q2");
        assert_eq!(second.0, q2);
        let raw_blocks: Option<String> = reopened
            .query_row("SELECT queue_blocks_json FROM task_runs WHERE id=?1", [q2], |r| r.get(0))
            .unwrap();
        let msg = prepare_queued_message(&dir, "claude", second.2, raw_blocks.as_deref()).unwrap();
        let crate::attachments::SerializedMessage::Interleaved { claude, .. } =
            msg.serialize_for(crate::attachments::AdapterCapabilities::for_engine("claude")).unwrap()
        else {
            panic!("esperaba bloques intercalados");
        };
        assert_eq!(claude.len(), 4);
        assert_eq!(claude[0]["type"], "image");
        assert_eq!(claude[1]["text"], "instrucción A");
        assert_eq!(claude[2]["type"], "image");
        assert_eq!(claude[3]["text"], "instrucción B corregida");

        // No quedan más pendientes (despacho único).
        finish(&reopened, q2, "completed").unwrap();
        assert!(claim_queued(&reopened).unwrap().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
#[path = "../tests/autonomia_cola/runs.rs"]
mod autonomia_cola_tests;

/// CA-04 / CA-08 / H1: frontera de proyecto y validación de la cola.
#[cfg(test)]
#[path = "../tests/remote_ci_delivery_auto/runs.rs"]
mod remote_ci_delivery_auto;
