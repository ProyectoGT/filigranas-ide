//! Una sesión de trabajo coordina turnos, copias de trabajo y entrega.
use std::collections::HashSet;
use std::path::{Component, Path};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{db, err, pr, runs, AppState, CmdResult};

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS work_sessions (
           id INTEGER PRIMARY KEY, project TEXT NOT NULL, objective TEXT NOT NULL,
           branch TEXT NOT NULL, base_commit TEXT, state TEXT NOT NULL DEFAULT 'active',
           tests TEXT, evidence TEXT, reviewed_head TEXT, pr_url TEXT,
           created_at INTEGER NOT NULL DEFAULT (unixepoch())
         );
         CREATE TABLE IF NOT EXISTS work_agents (
           session_id INTEGER PRIMARY KEY REFERENCES sessions(id),
           work_id INTEGER NOT NULL REFERENCES work_sessions(id),
           paths TEXT NOT NULL DEFAULT '[\".\"]'
         );",
    )?;
    migrate_multi_workspace(conn)
}

/// Evolución aditiva WS-01: permite múltiples `work_sessions` activas por proyecto
/// cuando cada una opera en su propio `checkout` aislado, manteniendo exclusión
/// estricta por `(project, COALESCE(checkout, project))`.
pub(crate) fn migrate_multi_workspace(conn: &Connection) -> rusqlite::Result<()> {
    crate::db::add_columns(conn, "work_sessions", &[("checkout", "TEXT")])?;
    conn.execute_batch(
        "DROP INDEX IF EXISTS work_project_active;
         CREATE UNIQUE INDEX IF NOT EXISTS work_checkout_active
             ON work_sessions(project, COALESCE(checkout, project)) WHERE state != 'finished';",
    )
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub id: i64,
    pub objective: String,
    pub branch: String,
    pub base_commit: Option<String>,
    pub state: String,
    pub tests: Option<String>,
    pub evidence: Option<String>,
    pub reviewed_head: Option<String>,
    pub pr_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checkout: Option<String>,
    pub agents: Vec<Agent>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub session_id: i64,
    pub name: String,
    pub paths: Vec<String>,
    pub running: bool,
    pub closed: bool,
    pub isolated: bool,
}

fn load_agents(conn: &Connection, work_id: i64) -> CmdResult<Vec<Agent>> {
    let mut stmt = conn
        .prepare(
            "SELECT a.session_id,s.name,a.paths,s.closed,EXISTS(SELECT 1 FROM task_runs r WHERE r.session_id=s.id AND r.ended_ms IS NULL),s.worktree IS NOT NULL
             FROM work_agents a JOIN sessions s ON s.id=a.session_id WHERE a.work_id=?1 ORDER BY s.id",
        )
        .map_err(err)?;
    let agents = stmt
        .query_map([work_id], |r| {
            let paths: String = r.get(2)?;
            Ok(Agent {
                session_id: r.get(0)?,
                name: r.get(1)?,
                paths: serde_json::from_str(&paths).unwrap_or_else(|_| vec![".".into()]),
                closed: r.get(3)?,
                running: r.get(4)?,
                isolated: r.get(5)?,
            })
        })
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    Ok(agents)
}

fn read_work_row(r: &rusqlite::Row) -> rusqlite::Result<Work> {
    Ok(Work {
        id: r.get(0)?,
        objective: r.get(1)?,
        branch: r.get(2)?,
        base_commit: r.get(3)?,
        state: r.get(4)?,
        tests: r.get(5)?,
        evidence: r.get(6)?,
        reviewed_head: r.get(7)?,
        pr_url: r.get(8)?,
        checkout: r.get(9)?,
        agents: Vec::new(),
    })
}

fn by_id(conn: &Connection, work_id: i64) -> CmdResult<Option<Work>> {
    let work = conn
        .query_row(
            "SELECT id,objective,branch,base_commit,state,tests,evidence,reviewed_head,pr_url,checkout
             FROM work_sessions WHERE id=?1",
            [work_id],
            read_work_row,
        )
        .optional()
        .map_err(err)?;
    work.map(|mut w| {
        w.agents = load_agents(conn, w.id)?;
        Ok(w)
    })
    .transpose()
}

fn canonical_or_raw(path: &str) -> String {
    let p = Path::new(path);
    if p.exists() {
        crate::paths::canonical(p)
            .map(|c| crate::paths::to_string(&c))
            .unwrap_or_else(|_| path.to_string())
    } else {
        path.to_string()
    }
}

/// Resuelve el workspace activo exacto para un `checkout` dentro de `project` (WS-01).
/// Nunca devuelve un workspace perteneciente a otro checkout del mismo proyecto.
fn active_for_checkout(conn: &Connection, project: &str, checkout: &str) -> CmdResult<Option<Work>> {
    let target = canonical_or_raw(checkout);
    let proj_canon = canonical_or_raw(project);
    let is_main = target == proj_canon || checkout == project;
    let mut stmt = conn
        .prepare(
            "SELECT id,objective,branch,base_commit,state,tests,evidence,reviewed_head,pr_url,checkout
             FROM work_sessions WHERE project=?1 AND state!='finished' ORDER BY id ASC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([project], read_work_row)
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    for mut w in rows {
        let matches = match w.checkout.as_deref() {
            Some(c) => canonical_or_raw(c) == target || c == checkout,
            None => is_main,
        };
        if matches {
            w.agents = load_agents(conn, w.id)?;
            return Ok(Some(w));
        }
    }
    Ok(None)
}

/// Resuelve el workspace explícito al que pertenece una sesión: primero por vínculo
/// persistido en `work_agents.work_id`, y si aún no está vinculada, por su `cwd()` exacto.
fn for_session(conn: &Connection, project: &str, session_id: i64) -> CmdResult<Option<Work>> {
    // Una sesión de otro proyecto nunca resuelve un workspace de este (CA-04).
    if db::session_any(conn, session_id).map_err(err)?.is_none_or(|s| s.project != project) {
        return Ok(None);
    }
    let linked: Option<i64> = conn
        .query_row(
            "SELECT work_id FROM work_agents WHERE session_id=?1",
            [session_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(work_id) = linked {
        return by_id(conn, work_id);
    }
    let Some(s) = db::session(conn, session_id).map_err(err)? else {
        return Ok(None);
    };
    if let Some(w) = active_for_checkout(conn, project, s.cwd())? {
        return Ok(Some(w));
    }
    if s.worktree.is_some() {
        return active_for_checkout(conn, project, project);
    }
    Ok(None)
}

pub fn current(conn: &Connection, project: &str) -> CmdResult<Option<Work>> {
    // Los comandos heredados operan sobre la carpeta principal. Los objetivos
    // aislados se consultan con list_active y no deben sustituir su trabajo Git.
    let work = conn
        .query_row(
            "SELECT id,objective,branch,base_commit,state,tests,evidence,reviewed_head,pr_url,checkout
             FROM work_sessions WHERE project=?1 AND COALESCE(checkout,project)=project
             ORDER BY (state!='finished') DESC,id DESC LIMIT 1",
            [project],
            read_work_row,
        )
        .optional()
        .map_err(err)?;
    work.map(|mut w| {
        w.agents = load_agents(conn, w.id)?;
        Ok(w)
    })
    .transpose()
}

/// Lista todos los workspaces/sesiones de trabajo activos en paralelo de un proyecto (WS-01).
pub fn list_active(conn: &Connection, project: &str) -> CmdResult<Vec<Work>> {
    let mut stmt = conn
        .prepare(
            "SELECT id,objective,branch,base_commit,state,tests,evidence,reviewed_head,pr_url,checkout
             FROM work_sessions WHERE project=?1 AND state!='finished' ORDER BY id ASC",
        )
        .map_err(err)?;
    let mut works = stmt
        .query_map([project], read_work_row)
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    for w in &mut works {
        w.agents = load_agents(conn, w.id)?;
    }
    Ok(works)
}

fn resolve_git_common_dir(dir: &Path) -> CmdResult<String> {
    let raw = pr::value(dir, &["rev-parse", "--git-common-dir"])
        .map_err(|_| "work_checkout_not_repo_worktree: el directorio no pertenece a un repositorio Git válido".to_string())?;
    let p = Path::new(raw.trim());
    let abs = if p.is_absolute() {
        p.to_path_buf()
    } else {
        dir.join(p)
    };
    let canon = crate::paths::canonical(&abs).map_err(err)?;
    Ok(crate::paths::to_string(&canon))
}

struct ValidatedIsolatedCheckout {
    objective: String,
    branch: String,
    canonical: String,
    base_commit: String,
}

/// Valida pertenencia real del worktree Git, rama activa y revisión HEAD sin retener bloqueos SQLite.
fn validate_isolated_checkout(
    project: &str,
    objective: &str,
    branch: &str,
    checkout: &str,
) -> CmdResult<ValidatedIsolatedCheckout> {
    let objective = objective.trim();
    let branch = branch.trim();
    if objective.is_empty() {
        return Err("falta el objetivo del workspace".into());
    }
    if branch.is_empty() {
        return Err("falta la rama del workspace".into());
    }
    let checkout_path = Path::new(checkout);
    if !checkout_path.is_dir() {
        return Err("el checkout del workspace no existe".into());
    }
    let canonical = crate::paths::to_string(&crate::paths::canonical(checkout_path).map_err(err)?);
    let project_canon = canonical_or_raw(project);
    if canonical == project_canon {
        return Err("work_checkout_must_be_isolated: el workspace aislado debe usar un worktree distinto del checkout principal".into());
    }
    let project_common = resolve_git_common_dir(Path::new(project))?;
    let checkout_common = resolve_git_common_dir(checkout_path)?;
    if project_common != checkout_common {
        return Err("work_checkout_foreign_repo: el worktree no pertenece al mismo repositorio Git".into());
    }
    // Verificar que `checkout` es exactamente la raíz del worktree Git (rechaza subdirectorios del principal o de otro worktree).
    let toplevel_raw = pr::value(checkout_path, &["rev-parse", "--show-toplevel"])
        .map_err(|_| "work_checkout_not_repo_worktree: la ruta no pertenece a un worktree Git válido".to_string())?;
    let toplevel_canon = canonical_or_raw(&toplevel_raw);
    if toplevel_canon != canonical {
        return Err("work_checkout_not_worktree_root: debes indicar la raíz del worktree aislado, no un subdirectorio".into());
    }
    // Verificar que la ruta figura en el registro real de `git worktree list --porcelain`.
    let worktree_bytes = crate::git::git(Path::new(project), &["worktree", "list", "--porcelain"])
        .map_err(|_| "work_checkout_worktree_list_unavailable: no se pudo leer el registro de worktrees Git".to_string())?;
    let worktree_list = String::from_utf8_lossy(&worktree_bytes);
    let registered = worktree_list.lines().any(|line| {
        line.strip_prefix("worktree ")
            .map(|p| canonical_or_raw(p.trim()) == canonical)
            .unwrap_or(false)
    });
    if !registered {
        return Err("work_checkout_not_registered_worktree: la ruta no figura como worktree registrado del repositorio".into());
    }
    let actual_branch = pr::value(checkout_path, &["branch", "--show-current"])
        .map_err(|_| "work_checkout_branch_unavailable: no se pudo leer la rama del worktree".to_string())?;
    if actual_branch != branch {
        return Err(format!(
            "work_checkout_branch_mismatch: la rama del worktree es '{actual_branch}', esperada '{branch}'"
        ));
    }
    let base_commit = pr::value(checkout_path, &["rev-parse", "--verify", "HEAD"])
        .map_err(|_| "work_checkout_head_unavailable: el worktree no tiene un commit HEAD válido".to_string())?;
    Ok(ValidatedIsolatedCheckout {
        objective: objective.to_string(),
        branch: branch.to_string(),
        canonical,
        base_commit,
    })
}

fn insert_isolated_work(conn: &Connection, project: &str, v: &ValidatedIsolatedCheckout) -> CmdResult<Work> {
    let project_id = crate::project_identity::authorized_id_for_path(conn, project)?;
    let inserted = conn.execute(
        "INSERT INTO work_sessions(project, objective, branch, base_commit, state, project_id, checkout)
         VALUES(?1, ?2, ?3, ?4, 'active', ?5, ?6)",
        params![project, v.objective, v.branch, v.base_commit, project_id, v.canonical],
    );
    match inserted {
        Ok(1) => {}
        Err(rusqlite::Error::SqliteFailure(code, _))
            if code.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
                || code.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_PRIMARYKEY =>
        {
            return Err("ya existe un workspace activo en ese checkout".into());
        }
        Err(e) => return Err(err(e)),
        other => return Err(format!("inserción inesperada de workspace: {other:?}")),
    }
    let id = conn.last_insert_rowid();
    let mut work = conn
        .query_row(
            "SELECT id,objective,branch,base_commit,state,tests,evidence,reviewed_head,pr_url,checkout
             FROM work_sessions WHERE id=?1",
            [id],
            read_work_row,
        )
        .map_err(err)?;
    work.agents = load_agents(conn, work.id)?;
    Ok(work)
}

/// Registra un workspace/objetivo adicional aislado en su propio `checkout` (WS-01).
/// Valida pertenencia real del worktree al repositorio `project`, rama activa y revisión HEAD.
#[cfg(test)]
pub fn create_isolated(
    conn: &Connection,
    project: &str,
    objective: &str,
    branch: &str,
    checkout: &str,
) -> CmdResult<Work> {
    let validated = validate_isolated_checkout(project, objective, branch, checkout)?;
    insert_isolated_work(conn, project, &validated)
}

/// Comprueba que no existan ejecuciones activas sobre el checkout principal del proyecto,
/// permitiendo que worktrees aislados con su propia `work_session` sigan ejecutándose en paralelo.
pub fn idle(conn: &Connection, project: &str) -> CmdResult<()> {
    let busy: bool = conn
        .query_row(
            "SELECT EXISTS(
                SELECT 1 FROM task_runs r
                LEFT JOIN sessions s ON s.id = r.session_id
                WHERE r.project = ?1
                  AND r.ended_ms IS NULL
                  AND NOT (
                      s.worktree IS NOT NULL
                      AND s.worktree != ?1
                      AND EXISTS (
                          SELECT 1 FROM work_sessions w
                          WHERE w.project = ?1 AND w.state != 'finished' AND w.checkout = s.worktree
                      )
                  )
            )",
            [project],
            |r| r.get(0),
        )
        .map_err(err)?;
    if busy { return Err("espera a que terminen los agentes y el coordinador".into()); }
    Ok(())
}

fn active(conn: &Connection, project: &str) -> CmdResult<Work> {
    active_for_checkout(conn, project, project)?
        .ok_or_else(|| "no hay una sesión de trabajo Git activa; si quieres coordinar una rama de entrega compartida, iníciala desde Entrega".into())
}

fn check_branch(project: &str, work: &Work) -> CmdResult<()> {
    if pr::value(Path::new(project), &["branch", "--show-current"])? != work.branch {
        return Err(format!("la sesión de trabajo requiere la rama {}. Recupera esa rama antes de continuar", work.branch));
    }
    Ok(())
}

/// Al abrir un chat no se crea ninguna copia ni se cambia la rama.
/// Vincula la sesión exclusivamente al workspace correspondiente a su propio checkout.
pub fn join(conn: &Connection, project: &str, session: i64) -> CmdResult<()> {
    let Some(s) = db::session(conn, session).map_err(err)? else { return Ok(()); };
    if s.project != project { return Ok(()); }
    let target = match active_for_checkout(conn, project, s.cwd())? {
        Some(w) => Some(w),
        None if s.worktree.is_some() => active_for_checkout(conn, project, project)?,
        None => None,
    };
    let Some(work) = target else { return Ok(()); };
    conn.execute("INSERT INTO work_agents(session_id,work_id) VALUES(?1,?2)
                  ON CONFLICT(session_id) DO NOTHING", params![session,work.id]).map_err(err)?;
    let assigned: i64 = conn.query_row("SELECT work_id FROM work_agents WHERE session_id=?1", [session], |r| r.get(0)).map_err(err)?;
    if assigned != work.id { return Err("este chat pertenece a una sesión de trabajo anterior; abre un chat nuevo para el objetivo actual".into()); }
    conn.execute("UPDATE sessions SET branch=?2,base='main',base_commit=?3 WHERE id=?1 AND worktree IS NULL",
        params![session,work.branch,work.base_commit]).map_err(err)?;
    Ok(())
}

pub fn branch_name(kind: &str, objective: &str) -> CmdResult<String> {
    if !["feat", "fix", "refactor", "docs", "test", "chore"].contains(&kind) {
        return Err("tipo de rama no válido".into());
    }
    let slug: String = objective.to_lowercase().chars().map(|c| match c {
        'á' | 'à' => 'a', 'é' | 'è' => 'e', 'í' | 'ï' => 'i', 'ó' | 'ò' => 'o',
        'ú' | 'ü' => 'u', 'ñ' => 'n', 'ç' => 'c',
        c if c.is_ascii_alphanumeric() => c, _ => '-',
    }).collect();
    let slug = slug.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    let slug = slug.chars().take(72).collect::<String>();
    let slug = slug.trim_matches('-');
    if slug.len() < 3 { return Err("describe el objetivo para dar nombre a la rama".into()); }
    Ok(format!("{kind}/{slug}"))
}

fn start(conn: &mut Connection, project: &str, objective: &str, kind: &str, description: &str, include_existing: bool) -> CmdResult<Work> {
    let objective = objective.trim();
    if objective.is_empty() { return Err("falta el objetivo de la sesión".into()); }
    let project_id = crate::project_identity::authorized_id_for_path(conn, project)?;
    idle(conn, project)?;
    if active_for_checkout(conn, project, project)?.is_some() {
        return Err("ya hay una sesión de trabajo abierta en este proyecto".into());
    }
    let repo = Path::new(project);
    let branch = branch_name(kind, description)?;
    pr::value(repo, &["check-ref-format", "--branch", &branch])?;
    let dirty = !pr::value(repo, &["status", "--porcelain"])?.is_empty();
    if dirty && !include_existing {
        return Err("hay cambios previos: revísalos y marca incluir cambios existentes para incorporarlos a esta sesión".into());
    }
    let previous = pr::value(repo, &["symbolic-ref", "--short", "HEAD"])
        .map_err(|_| "cambia a una rama antes de iniciar la sesión")?;
    let head = pr::value(repo, &["rev-parse", "--verify", "HEAD"]).ok();
    // Nunca trasladar un árbol sucio a otra base ni descartar sus cambios.
    let base = if include_existing { "HEAD" } else if pr::value(repo, &["rev-parse", "--verify", "refs/remotes/origin/main"]).is_ok() {
        "refs/remotes/origin/main"
    } else if pr::value(repo, &["rev-parse", "--verify", "refs/heads/main"]).is_ok() { "refs/heads/main" } else { "HEAD" };
    let base_commit = if head.is_some() { Some(pr::value(repo, &["rev-parse", base])?) } else { None };
    let tx = conn.transaction().map_err(err)?;
    tx.execute("INSERT INTO work_sessions(project,objective,branch,base_commit,project_id) VALUES(?1,?2,?3,?4,?5)",
        params![project,objective,branch,base_commit,project_id]).map_err(err)?;
    let id = tx.last_insert_rowid();
    // Vincula chats todavía sin sesión de trabajo; conserva su historia al cerrar.
    tx.execute("INSERT INTO work_agents(session_id,work_id)
                SELECT id,?2 FROM sessions WHERE project=?1 AND worktree IS NULL AND closed=0
                AND id NOT IN (SELECT session_id FROM project_manager_claude)
                AND id NOT IN (SELECT session_id FROM work_agents)",
        params![project,id]).map_err(err)?;
    tx.execute("UPDATE sessions SET branch=?2,base='main',base_commit=?3 WHERE id IN (SELECT session_id FROM work_agents WHERE work_id=?4)",
        params![project,branch,base_commit,id]).map_err(err)?;
    if head.is_some() { pr::value(repo, &["switch", "--no-track", "-c", &branch, base])?; }
    else { pr::value(repo, &["switch", "--no-track", "-c", &branch])?; }
    if let Err(error) = tx.commit() {
        let restored = pr::value(repo, &["switch", &previous]);
        return Err(format!("no se pudo guardar la sesión: {error}. Recuperación de rama: {restored:?}. La rama {branch} se conserva"));
    }
    by_id(conn, id)?.ok_or_else(|| "no se guardó la sesión".into())
}

pub(crate) fn normalize_paths(paths: Vec<String>) -> CmdResult<Vec<String>> {
    if paths.is_empty() { return Err("asigna al menos un archivo o carpeta; usa . para todo el proyecto".into()); }
    let mut result = Vec::new();
    for path in paths {
        let path = path.trim().trim_end_matches('/');
        if path != "." && (path.is_empty() || path.contains(['\\', '*', '\0']) || !Path::new(path).components().all(|c| matches!(c, Component::Normal(_)))
            || path.split('/').any(|p| p.eq_ignore_ascii_case(".git") || p == "." || p == "..")) {
            return Err(format!("asignación no válida: {path}. Usa rutas relativas sin comodines"));
        }
        if !result.iter().any(|p| p == path) { result.push(path.to_string()); }
    }
    Ok(result)
}

pub(crate) fn overlap(a: &str, b: &str) -> bool {
    // Conservador también para volúmenes insensibles a mayúsculas.
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    a == "." || b == "." || Path::new(&a).starts_with(&b) || Path::new(&b).starts_with(&a)
}

/// Resuelve el destino efectivo de cada ruta dentro del checkout compartido.
/// Los padres deben existir; se permite una hoja nueva para poder asignar archivos
/// que todavía no se han creado. Los enlaces se canonizan y los destinos externos
/// o no comprobables se rechazan incluso si no hay una sesión Git activa.
pub(crate) fn effective_paths(project: &str, paths: &[String]) -> CmdResult<Vec<String>> {
    let paths = normalize_paths(paths.to_vec()).map_err(|_| "ruta no comprobable")?;
    let root = dunce::canonicalize(project).map_err(|_| "checkout no comprobable")?;
    paths.into_iter().map(|relative| {
        let target = if relative == "." {
            root.clone()
        } else {
            let path = root.join(&relative);
            match std::fs::symlink_metadata(&path) {
                Ok(_) => dunce::canonicalize(&path).map_err(|_| "destino no comprobable")?,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    let parent = path.parent().ok_or("destino no comprobable")?;
                    dunce::canonicalize(parent).map_err(|_| "destino no comprobable")?
                        .join(path.file_name().ok_or("destino no comprobable")?)
                }
                Err(_) => return Err("destino no comprobable".into()),
            }
        };
        let root_lower = root.to_string_lossy().to_lowercase();
        let target_lower = target.to_string_lossy().to_lowercase();
        if !Path::new(&target_lower).starts_with(&root_lower) {
            return Err("destino fuera del checkout".into());
        }
        Ok(target.to_string_lossy().into_owned())
    }).collect()
}

/// Comprueba una asignación de rutas antes de crear la sesión que la recibirá (F27).
pub fn validate_paths(conn: &Connection, project: &str, paths: &[String]) -> CmdResult<()> {
    if let Some(work) = current(conn, project)?.filter(|w| w.state != "finished") {
        if work.state != "active" { return Err("reanuda la sesión antes de cambiar el reparto".into()); }
        // La sesión nueva trabajará sobre el mismo árbol: los enlaces simbólicos se
        // detectan ya en la raíz del proyecto, antes de crear nada.
        reject_symlinks(Path::new(project), &normalize_paths(paths.to_vec())?)?;
    }
    Ok(())
}

fn reject_symlinks(base: &Path, paths: &[String]) -> CmdResult<()> {
    for path in paths {
        let mut ancestor = base.to_path_buf();
        for component in Path::new(path).components() {
            ancestor.push(component);
            if std::fs::symlink_metadata(&ancestor).is_ok_and(|m| m.file_type().is_symlink()) {
                return Err("asigna rutas reales en lugar de enlaces simbólicos para evitar ámbitos duplicados".into());
            }
        }
    }
    Ok(())
}

pub fn assign(conn: &Connection, project: &str, session: i64, paths: Vec<String>) -> CmdResult<()> {
    if runs::session_active(conn, session).map_err(err)? { return Err("espera a que termine el turno para cambiar su asignación".into()); }
    let s = db::session(conn, session).map_err(err)?.ok_or("sesión cerrada o inexistente")?;
    if s.project != project || crate::chat::is_pm(conn, session).map_err(err)? {
        return Err("el agente no pertenece a este proyecto".into());
    }
    let work = for_session(conn, project, session)?
        .filter(|w| w.state != "finished")
        .ok_or_else(|| "no hay una sesión de trabajo Git activa; si quieres coordinar una rama de entrega compartida, iníciala desde Entrega".to_string())?;
    if work.state != "active" { return Err("reanuda la sesión antes de cambiar el reparto".into()); }
    let paths = normalize_paths(paths)?;
    reject_symlinks(Path::new(&s.cwd()), &paths)?;
    let tx = conn.unchecked_transaction().map_err(err)?;
    join(&tx, project, session)?;
    tx.execute("UPDATE work_agents SET paths=?3 WHERE session_id=?1 AND work_id=?2",
        params![session,work.id,serde_json::to_string(&paths).map_err(err)?]).map_err(err)?;
    tx.commit().map_err(err)
}

pub fn check_merge(repo: &Path, base: &str, head: &str) -> CmdResult<()> {
    let base_ref = format!("refs/remotes/origin/{base}");
    let out = crate::git::git_output(repo, &["merge-tree", "--write-tree", "--no-messages", &base_ref, head])?;
    match out.status.code() {
        Some(0) => Ok(()),
        Some(1) => Err(format!("hay conflictos con origin/{base}. Resuélvelos en la rama de trabajo y vuelve a ejecutar las pruebas")),
        _ => Err(format!("no se pudo comprobar la integración con origin/{base}. Comprueba la referencia y la versión de Git (2.38 o posterior)")),
    }
}

/// Se llama dentro de la misma transacción que registra el turno.
/// Aísla las comprobaciones por identidad explícita del workspace de la sesión/checkout (WS-01).
pub fn before_turn(conn: &Connection, project: &str, session: Option<i64>) -> CmdResult<()> {
    if let Some(id) = session {
        let s = db::session(conn, id).map_err(err)?.ok_or("sesión inexistente")?;
        let target_work = for_session(conn, project, id)?.filter(|w| w.state != "finished");
        // Una subsesión (de un PM o de otra sesión) comparte la carpeta y la rama
        // de su padre: no se une al reparto, pero invalida las pruebas de su propio workspace.
        if s.parent_session.is_some() || s.delegated_by_pm {
            if let Some(work) = target_work {
                if work.state == "review" {
                    return Err("El trabajo Git está en revisión. reanuda desde Entrega antes de iniciar otro turno.".into());
                }
                if work.state == "active" {
                    conn.execute("UPDATE work_sessions SET tests=NULL,evidence=NULL,reviewed_head=NULL WHERE id=?1", [work.id]).map_err(err)?;
                }
            }
            return Ok(());
        }
        if s.worktree.is_some() {
            if let Some(work) = target_work {
                if work.state != "active" { return Err("reanuda el trabajo antes de ejecutar otro turno en esta sesión aislada".into()); }
                conn.execute("UPDATE work_sessions SET tests=NULL,evidence=NULL,reviewed_head=NULL WHERE id=?1", [work.id]).map_err(err)?;
            }
            return Ok(());
        }
        // Una sesión independiente puede conversar y trabajar sobre el checkout actual
        // sin exigir una sesión de trabajo Git activa. Solo si existe un workspace
        // abierto en ESTE checkout se aplican sus controles de revisión, rama y reparto.
        let Some(work) = active_for_checkout(conn, project, s.cwd())? else {
            return Ok(());
        };
        if work.state == "review" {
            return Err("El trabajo Git está en revisión. reanuda desde Entrega antes de iniciar otro turno.".into());
        }
        if work.state != "active" { return Err("la sesión de trabajo está en revisión para su PR; reanúdala desde Entrega para seguir trabajando".into()); }
        check_branch(s.cwd(), &work)?;
        join(conn, project, id)?;
        let paths = work.agents.iter().find(|a| a.session_id == id).map(|a| a.paths.clone()).unwrap_or_else(|| vec![".".into()]);
        for agent in &work.agents {
            if agent.session_id != id && agent.running && !agent.isolated && paths.iter().any(|a| agent.paths.iter().any(|b| overlap(a,b))) {
                return Err(format!("{} está trabajando en archivos que se solapan con tu asignación. Espera a que termine o reparte áreas distintas", agent.name));
            }
        }
        conn.execute("UPDATE work_sessions SET tests=NULL,evidence=NULL,reviewed_head=NULL WHERE id=?1", [work.id]).map_err(err)?;
    } else if let Some(work) = active_for_checkout(conn, project, project)? {
        if work.state == "review" {
            return Err("El trabajo Git está en revisión. reanuda desde Entrega antes de iniciar otro turno.".into());
        }
        if work.state != "active" { return Err("la sesión está en revisión para publicar su PR; reanúdala para abrir otro turno".into()); }
        check_branch(project, &work)?;
    }
    Ok(())
}

pub fn context(conn: &Connection, project: &str, session: Option<i64>, input: String) -> CmdResult<String> {
    let isolated = session.map(|id| db::session(conn, id)).transpose().map_err(err)?.flatten().is_some_and(|s| s.worktree.is_some());
    let work = match session {
        Some(id) => for_session(conn, project, id)?,
        None => active_for_checkout(conn, project, project)?,
    };
    let Some(work) = work.filter(|w| w.state != "finished") else { return Ok(input); };
    let scope = session.and_then(|id| work.agents.iter().find(|a| a.session_id == id));
    if isolated {
        return Ok(match scope {
            Some(agent) => format!("{input}\n\nTrabajas en una copia aislada (workspace #{}: {} · {}). Área asignada: {}. Mantén los cambios en esta copia. Deja la integración al usuario.", work.id, work.objective, work.branch, agent.paths.join(", ")),
            None => input,
        });
    }
    let rules = match scope {
        Some(agent) => format!("Tu área asignada: {}. Modifica solo estas rutas. Si necesitas otra área, pide al coordinador que cambie el reparto y espera. No hagas commits, push, merge, checkout, stash ni operaciones del índice; los gestiona Larry desde el IDE. Conserva el trabajo ajeno.", agent.paths.join(", ")),
        None => "Coordina el reparto y revisa resultados. Mientras haya ejecutores activos, no edites archivos ni ejecutes operaciones Git que escriban. Usa los chats ejecutores para implementar. El cierre se realiza desde Entrega con una PR a main.".into(),
    };
    Ok(format!("{input}\n\n[Sesión de trabajo compartida #{}]\nObjetivo: {}\nRama: {} · destino: main\nTodos los agentes usan la carpeta del proyecto. {rules}", work.id, work.objective, work.branch))
}

/// Protege Git del IDE; las CLI externas no pasan por este bloqueo.
pub fn git_idle(conn: &Connection, project: &str) -> CmdResult<()> {
    idle(conn, project)?;
    if let Some(work) = active_for_checkout(conn, project, project)? {
        if work.state != "active" { return Err("la sesión está en revisión; reanúdala antes de modificar Git".into()); }
        check_branch(project, &work)?;
    }
    Ok(())
}

fn require_integrated(conn: &Connection, work: &Work) -> CmdResult<()> {
    let mut checked = HashSet::new();
    // Un relevo conserva el mismo worktree. Solo su último titular puede
    // haber actualizado la huella de la integración.
    for agent in work.agents.iter().rev().filter(|agent| agent.isolated) {
        let Some(session) = db::session_any(conn, agent.session_id).map_err(err)? else { continue };
        if session.worktree.as_ref().is_some_and(|path| checked.insert(path.clone()))
            && !crate::isolate::integration_verified(&session)? {
            return Err(format!("integra primero los cambios de {}", session.name));
        }
    }
    Ok(())
}

fn prepare(conn: &Connection, project: &str, tests: &str, evidence: &str) -> CmdResult<()> {
    let work = active(conn, project)?;
    idle(conn, project)?;
    check_branch(project, &work)?;
    if !["passed", "not_applicable"].contains(&tests) || evidence.trim().is_empty() {
        return Err("registra pruebas correctas o no aplicables y su evidencia antes de finalizar".into());
    }
    require_integrated(conn, &work)?;
    let repo = Path::new(project);
    if !pr::value(repo, &["status", "--porcelain"])?.is_empty() {
        return Err("revisa y crea los commits con Larry antes de finalizar; quedan cambios sin commit".into());
    }
    pr::value(repo, &["diff", "--check", "refs/remotes/origin/main...HEAD"])?;
    let commits = pr::value(repo, &["rev-list", "--count", "refs/remotes/origin/main..HEAD"])?;
    if commits == "0" { return Err("no hay commits nuevos hacia main; la sesión se conserva abierta".into()); }
    let head = pr::value(repo, &["rev-parse", "HEAD"])?;
    check_merge(repo, "main", &head)?;
    conn.execute("UPDATE work_sessions SET state='review',tests=?2,evidence=?3,reviewed_head=?4 WHERE id=?1",
        params![work.id,tests,evidence.trim(),head]).map_err(err)?;
    Ok(())
}

pub fn publication(conn: &Connection, project: &str, dir: &Path, base: &str) -> CmdResult<Option<i64>> {
    if dir != Path::new(project) { return Ok(None); }
    let Some(work) = current(conn, project)?.filter(|w| w.state != "finished") else { return Ok(None); };
    idle(conn, project)?;
    check_branch(project, &work)?;
    if work.state != "review" || base != "main" { return Err("finaliza la sesión desde Entrega para revisar su PR hacia main".into()); }
    require_integrated(conn, &work)?;
    if !pr::value(dir, &["status", "--porcelain"])?.is_empty() || work.reviewed_head.as_deref() != Some(pr::value(dir, &["rev-parse", "HEAD"])?.as_str()) {
        return Err("el trabajo cambió después de las pruebas. Reanuda la sesión y vuelve a verificarlo".into());
    }
    Ok(Some(work.id))
}

pub fn complete(conn: &Connection, id: i64, pull: &crate::github::Pull) -> CmdResult<()> {
    let changed = conn.execute("UPDATE work_sessions SET state='finished',pr_url=?2 WHERE id=?1 AND state='review'
        AND branch=?3 AND reviewed_head=?4 AND ?5='main' AND ?6 IN ('OPEN','MERGED')",
        params![id,pull.url,pull.branch,pull.head,pull.base,pull.state]).map_err(err)?;
    if changed != 1 { return Err("la PR no coincide con el cierre revisado; consulta su estado y reintenta".into()); }
    Ok(())
}

/// La PR moderna de Entrega reconcilia la sesión de trabajo en revisión (F46, D01): si
/// publica exactamente la rama y el HEAD revisados hacia main, la sesión queda cerrada con
/// esa PR, igual que el cierre formal. Devuelve si se cerró alguna.
pub fn reconcile_pull(conn: &Connection, project: &str, branch: &str, head: &str, base: &str, url: &str) -> CmdResult<bool> {
    let changed = conn.execute("UPDATE work_sessions SET state='finished',pr_url=?5 WHERE project=?1 AND state='review'
        AND branch=?2 AND reviewed_head=?3 AND ?4='main'",
        params![project, branch, head, base, url]).map_err(err)?;
    Ok(changed == 1)
}

fn changed(app: &AppHandle, project: &str) {
    crate::tasks::changed(app);
    let _ = app.emit("sessions-changed", serde_json::json!({"project":project}));
    let _ = app.emit("project-changed", ());
}

#[tauri::command]
pub fn work_current(state: State<AppState>, project: String) -> CmdResult<Option<Work>> {
    let conn = state.db.lock().map_err(err)?;
    let project = crate::workspace::project_path(&conn, &project)?;
    current(&conn, &project)
}

#[tauri::command]
pub fn work_list_active(state: State<AppState>, project: String) -> CmdResult<Vec<Work>> {
    let conn = state.db.lock().map_err(err)?;
    let project = crate::workspace::project_path(&conn, &project)?;
    list_active(&conn, &project)
}

/// Attach a new logical chat to an explicit, still-active objective. Scope is
/// checked again inside the same transaction that persists the session link.
fn create_session_for_work(conn: &mut Connection, project: &str, work_id: i64, engine: &str) -> CmdResult<db::Session> {
    let provider = match engine {
        "claude" => uuid::Uuid::new_v4().to_string(),
        "codex" => String::new(),
        e if crate::acp::ENGINES.contains(&e) => String::new(),
        _ => return Err("motor desconocido".into()),
    };
    let tx = conn.transaction().map_err(err)?;
    let work = by_id(&tx, work_id)?.ok_or("objetivo no encontrado")?;
    let owner: String = tx.query_row("SELECT project FROM work_sessions WHERE id=?1", [work_id], |r| r.get(0)).map_err(err)?;
    if owner != project || work.state != "active" { return Err("objetivo ajeno o no disponible para nuevos turnos".into()); }
    let checkout = work.checkout.as_deref().ok_or("el objetivo no tiene checkout aislado")?;
    let session = db::create_session(&tx, project, engine, &provider, &["Agente"]).map_err(err)?;
    db::set_session_worktree(&tx, session.id, checkout, &work.branch, "main", work.base_commit.as_deref().ok_or("objetivo sin revisión base")?).map_err(err)?;
    join(&tx, project, session.id)?;
    let session = db::session(&tx, session.id).map_err(err)?.ok_or("no se guardó la sesión")?;
    tx.commit().map_err(err)?;
    Ok(session)
}

#[tauri::command]
pub async fn work_open_session(app: AppHandle, project: String, work_id: i64, engine: String) -> CmdResult<db::Session> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.chat_gate.lock().map_err(err)?;
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let (project, work) = {
            let conn = state.db.lock().map_err(err)?;
            let project = crate::workspace::project_path(&conn, &project)?;
            let work = list_active(&conn, &project)?.into_iter().find(|w| w.id == work_id).ok_or("objetivo ajeno o inactivo")?;
            (project, work)
        };
        validate_isolated_checkout(&project, &work.objective, &work.branch, work.checkout.as_deref().ok_or("objetivo sin checkout")?)?;
        let session = {
            let mut conn = state.db.lock().map_err(err)?;
            create_session_for_work(&mut conn, &project, work_id, &engine)?
        };
        state.permissions.inherit_project(&project, session.id);
        changed(&app, &project);
        Ok(session)
    }).await.map_err(err)?
}

#[tauri::command]
pub async fn work_create_isolated(
    app: AppHandle,
    project: String,
    objective: String,
    branch: String,
    checkout: String,
) -> CmdResult<Work> {
    tauri::async_runtime::spawn_blocking(move || {
        let project = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            crate::workspace::project_path(&conn, &project)?
        };
        // Validar Git (common-dir, rama, HEAD) fuera del lock de SQLite.
        let validated = validate_isolated_checkout(&project, &objective, &branch, &checkout)?;
        let work = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            insert_isolated_work(&conn, &project, &validated)?
        };
        changed(&app, &project);
        Ok(work)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn work_start(app: AppHandle, project: String, objective: String, kind: String, description: String, include_existing: bool) -> CmdResult<Work> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _gate = state.chat_gate.lock().map_err(err)?;
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let mut conn = state.db.lock().map_err(err)?;
        let project = crate::workspace::project_path(&conn, &project)?;
        let work = start(&mut conn, &project, &objective, &kind, &description, include_existing)?;
        drop(conn);
        changed(&app, &project);
        Ok(work)
    }).await.map_err(err)?
}

#[tauri::command]
pub fn work_assign(app: AppHandle, project: String, session: i64, paths: Vec<String>) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let project = crate::workspace::project_path(&conn, &project)?;
    assign(&conn, &project, session, paths)?;
    drop(conn);
    changed(&app, &project);
    Ok(())
}

#[tauri::command]
pub async fn work_prepare(app: AppHandle, project: String, tests: String, evidence: String) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _git = state.publication.try_lock().map_err(|_| "hay una operación Git en curso")?;
        let conn = state.db.lock().map_err(err)?;
        let project = crate::workspace::project_path(&conn, &project)?;
        prepare(&conn, &project, &tests, &evidence)?;
        drop(conn);
        changed(&app, &project);
        Ok(())
    }).await.map_err(err)?
}

#[tauri::command]
pub fn work_resume(app: AppHandle, project: String) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let _git = state.publication.try_lock().map_err(|_| "hay una operación de publicación en curso")?;
    let conn = state.db.lock().map_err(err)?;
    let project = crate::workspace::project_path(&conn, &project)?;
    let work = active(&conn, &project)?;
    conn.execute("UPDATE work_sessions SET state='active',tests=NULL,evidence=NULL,reviewed_head=NULL WHERE id=?1", [work.id]).map_err(err)?;
    drop(conn);
    changed(&app, &project);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn f27_a_symlinked_path_is_rejected_before_the_delegation_creates_anything() {
        let root = std::env::temp_dir().join(format!("f27-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("real")).unwrap();
        std::os::unix::fs::symlink(root.join("real"), root.join("vendor")).unwrap();
        let project = root.to_string_lossy().into_owned();
        let conn = db::open(Path::new(":memory:")).unwrap();
        conn.execute("INSERT INTO work_sessions(project,objective,branch,state) VALUES(?1,'o','feat/x','active')", [&project]).unwrap();
        let error = validate_paths(&conn, &project, &["vendor/lib".into()]).unwrap_err();
        assert!(error.contains("enlaces simbólicos"), "{error}");
        validate_paths(&conn, &project, &["real".into()]).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    fn fixture() -> (std::path::PathBuf, String, Connection) {
        let dir = std::env::temp_dir().join(format!("filigranas-work-{}", uuid::Uuid::new_v4()));
        let repo = dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        let project = repo.to_string_lossy().into_owned();
        pr::value(&repo, &["init", "-q", "-b", "main"]).unwrap();
        pr::value(&repo, &["config", "user.name", "Test"]).unwrap();
        pr::value(&repo, &["config", "user.email", "test@example.invalid"]).unwrap();
        pr::value(&repo, &["config", "commit.gpgsign", "false"]).unwrap();
        pr::value(&repo, &["commit", "--allow-empty", "-qm", "base"]).unwrap();
        pr::value(&repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]).unwrap();
        let conn = db::open(&dir.join("app.db")).unwrap();
        db::set_setting(&conn, "root", &dir.to_string_lossy()).unwrap();
        crate::project_identity::register(&conn, &project).unwrap();
        (dir, project, conn)
    }

    fn begin(conn: &mut Connection, project: &str, id: i64) -> CmdResult<i64> {
        let tx = conn.transaction().map_err(err)?;
        let run = runs::begin(&tx, project, &runs::session_scope(id), "claude", Some(id), None)?;
        tx.commit().map_err(err)?;
        Ok(run)
    }

    fn commit(project: &str) {
        let repo = Path::new(project);
        std::fs::write(repo.join("feature.txt"), "resultado\n").unwrap();
        pr::value(repo, &["add", "feature.txt"]).unwrap();
        pr::value(repo, &["commit", "-qm", "feat: resultado compartido"]).unwrap();
    }

    #[test]
    fn identity_preflight_fails_before_git_and_existing_start_persists_its_fk() {
        let (dir,project,mut conn)=fixture();
        let head=pr::value(Path::new(&project), &["rev-parse","HEAD"]).unwrap();
        conn.execute("UPDATE projects SET project_id='corrupt' WHERE path=?1",[&project]).unwrap();
        let error=start(&mut conn,&project,"Objetivo","feat","identidad",false).unwrap_err();
        assert!(error.contains("identidad"),"{error}");
        assert_eq!(pr::value(Path::new(&project), &["rev-parse","HEAD"]).unwrap(),head);
        assert_eq!(pr::value(Path::new(&project), &["branch","--show-current"]).unwrap(),"main");
        assert_eq!(conn.query_row("SELECT COUNT(*) FROM work_sessions",[],|r|r.get::<_,i64>(0)).unwrap(),0);
        // Explicit fixture repair only; production never replaces a damaged ID.
        let id=uuid::Uuid::new_v4().to_string();
        conn.execute("UPDATE projects SET project_id=?2 WHERE path=?1",params![project,id]).unwrap();
        let work=start(&mut conn,&project,"Objetivo","feat","identidad",false).unwrap();
        assert_eq!(conn.query_row("SELECT project_id FROM work_sessions WHERE id=?1",[work.id],|r|r.get::<_,String>(0)).unwrap(),id);
        drop(conn); std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_subsession_starts_while_its_parent_works_on_the_shared_checkout() {
        let (_dir, project, mut conn) = fixture();
        let parent = db::create_session(&conn, &project, "claude", "p", &["padre"]).unwrap();
        start(&mut conn, &project, "Delegar en paralelo", "feat", "delegacion", false).unwrap();
        let running = begin(&mut conn, &project, parent.id).unwrap();
        let child = db::create_session(&conn, &project, "codex", "h", &["hija"]).unwrap();
        db::set_session_parent(&conn, child.id, parent.id, Some("hija")).unwrap();
        assert!(begin(&mut conn, &project, child.id).is_ok(), "la subsesión no debe chocar con el turno del padre");
        runs::finish(&conn, running, "completed").unwrap();
    }

    #[test]
    fn shared_checkout_reservations_restart_and_handoff() {
        let (dir, project, mut conn) = fixture();
        let a = db::create_session(&conn, &project, "claude", "a", &["uno"]).unwrap();
        let b = db::create_session(&conn, &project, "opencode", "b", &["dos"]).unwrap();
        let c = db::create_session(&conn, &project, "codex", "c", &["tres"]).unwrap();
        // Una sesión independiente puede iniciar turnos sin sesión de trabajo previa.
        let standalone = begin(&mut conn, &project, a.id).unwrap();
        runs::finish(&conn, standalone, "completed").unwrap();
        let work = start(&mut conn, &project, "Compartir el trabajo", "refactor", "agentes rama compartida", false).unwrap();
        assert_eq!(work.branch, "refactor/agentes-rama-compartida");
        assert!(pr::value(Path::new(&project), &["rev-parse", "--abbrev-ref", "@{upstream}"]).is_err());
        assert_eq!(work.agents.len(), 3);
        for id in [a.id,b.id,c.id] {
            let s = db::session(&conn, id).unwrap().unwrap();
            assert!(s.worktree.is_none());
            assert_eq!(s.cwd(), project);
            assert_eq!(s.branch.as_deref(), Some(work.branch.as_str()));
        }
        assign(&conn, &project, a.id, vec!["src".into()]).unwrap();
        assign(&conn, &project, b.id, vec!["SRC/api.rs".into()]).unwrap();
        assign(&conn, &project, c.id, vec!["docs".into()]).unwrap();
        let first = begin(&mut conn, &project, a.id).unwrap();
        assert!(begin(&mut conn, &project, b.id).unwrap_err().contains("solapan"));
        let third = begin(&mut conn, &project, c.id).unwrap();
        assert!(git_idle(&conn, &project).is_err());
        assert!(assign(&conn, &project, a.id, vec!["other".into()]).is_err());
        assert!(prepare(&conn, &project, "passed", "pruebas").is_err());
        let instructions = context(&conn, &project, Some(a.id), "implementa".into()).unwrap();
        assert!(instructions.contains("Tu área asignada: src") && instructions.contains(&work.branch));
        runs::finish(&conn, first, "completed").unwrap();
        runs::finish(&conn, third, "completed").unwrap();
        let second = begin(&mut conn, &project, b.id).unwrap();
        runs::finish(&conn, second, "completed").unwrap();
        let next = db::create_handoff(&mut conn, a.id, "codex", "next", &["relevo"], "Decisión pendiente del relevo").unwrap();
        let after = current(&conn, &project).unwrap().unwrap();
        assert_eq!(after.agents.iter().find(|a| a.session_id == next.id).unwrap().paths, vec!["src"]);
        drop(conn);
        let mut conn = db::open(&dir.join("app.db")).unwrap();
        let restarted = current(&conn, &project).unwrap().unwrap();
        assert_eq!(restarted.id, work.id);
        assert_eq!(restarted.agents.len(), 4);
        let interrupted = begin(&mut conn, &project, next.id).unwrap();
        runs::recovery(&conn).unwrap();
        assert_eq!(runs::active(&conn, &runs::session_scope(next.id)).unwrap(), None);
        assert!(interrupted > 0);
        let tx = conn.transaction().unwrap();
        let retry = runs::begin(&tx, &project, &runs::session_scope(next.id), "codex", Some(next.id), None).unwrap();
        let input = runs::task_input(&tx, retry, &project, None, None, "Continúa").unwrap();
        assert!(input.contains("Decisión pendiente del relevo"));
        tx.commit().unwrap();
        runs::finish(&conn, retry, "completed").unwrap();
        let tx = conn.transaction().unwrap();
        let resumed = runs::begin(&tx, &project, &runs::session_scope(next.id), "codex", Some(next.id), None).unwrap();
        let input = runs::task_input(&tx, resumed, &project, None, None, "Nueva orden").unwrap();
        assert!(!input.contains("Decisión pendiente del relevo"));
        tx.rollback().unwrap();
        assert_eq!(pr::value(Path::new(&project), &["worktree", "list", "--porcelain"]).unwrap().matches("worktree ").count(), 1);
        drop(conn); // Windows no borra la base mientras siga abierta.
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn isolated_handoff_blocks_review_until_its_latest_owner_integrates() {
        let (dir, project, mut conn) = fixture();
        start(&mut conn, &project, "Aislar cambios", "feat", "cambio aislado", false).unwrap();
        let first = db::create_session(&conn, &project, "claude", "a", &["uno"]).unwrap();
        let checkout = crate::isolate::create_task_checkout(&dir, Path::new(&project), "claude").unwrap();
        db::set_session_worktree(&conn, first.id, &checkout.worktree, &checkout.branch, &checkout.base, &checkout.base_commit).unwrap();
        assign(&conn, &project, first.id, vec!["isolated.txt".into()]).unwrap();
        let handoff = db::create_handoff(&mut conn, first.id, "codex", "b", &["dos"], "").unwrap();
        std::fs::write(Path::new(&checkout.worktree).join("isolated.txt"), "contenido\n").unwrap();
        assert!(prepare(&conn, &project, "passed", "verificado").unwrap_err().contains("integra primero"));
        let (_, fingerprint) = crate::isolate::integrate(&handoff).unwrap();
        db::set_session_integrated(&conn, handoff.id, Some(&fingerprint)).unwrap();
        pr::value(Path::new(&project), &["add", "isolated.txt"]).unwrap();
        pr::value(Path::new(&project), &["commit", "-qm", "feat: trabajo aislado"]).unwrap();
        prepare(&conn, &project, "passed", "verificado").unwrap();
        assert!(begin(&mut conn, &project, handoff.id).unwrap_err().contains("reanuda"));
        let repo = Path::new(&project);
        assert!(publication(&conn, &project, repo, "main").unwrap().is_some());
        std::fs::write(Path::new(&checkout.worktree).join("isolated.txt"), "cambio posterior\n").unwrap();
        assert!(publication(&conn, &project, repo, "main").unwrap_err().contains("integra primero"));
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn closing_checks_evidence_sha_dirty_work_and_exact_pull() {
        let (dir, project, mut conn) = fixture();
        let s = db::create_session(&conn, &project, "claude", "a", &["uno"]).unwrap();
        let work = start(&mut conn, &project, "Brain global", "feat", "brain global", false).unwrap();
        assert!(prepare(&conn, &project, "passed", "sin commits").is_err());
        commit(&project);
        assert!(prepare(&conn, &project, "failed", "fallos").is_err());
        assert!(prepare(&conn, &project, "passed", " ").is_err());
        prepare(&conn, &project, "passed", "cargo test: correcto").unwrap();
        assert!(begin(&mut conn, &project, s.id).unwrap_err().contains("revisión"));
        let repo = Path::new(&project);
        assert_eq!(publication(&conn, &project, repo, "main").unwrap(), Some(work.id));
        assert!(publication(&conn, &project, repo, "other").is_err());
        std::fs::write(repo.join("later.txt"), "cambio externo").unwrap();
        assert!(publication(&conn, &project, repo, "main").is_err());
        std::fs::remove_file(repo.join("later.txt")).unwrap();
        pr::value(repo, &["commit", "--allow-empty", "-qm", "cambio posterior"]).unwrap();
        assert!(publication(&conn, &project, repo, "main").is_err());
        prepare(&conn, &project, "passed", "pruebas repetidas").unwrap();
        let head = pr::value(repo, &["rev-parse", "HEAD"]).unwrap();
        let mut pull = crate::github::Pull { number: 1, url: "https://github.com/example/repo/pull/1".into(),
            state: "OPEN".into(), is_draft: true, branch: work.branch.clone(), base: "main".into(), head,
            checks: (0,0,0), checks_state: "unknown".into(), checks_known: false, review: None,
            merge_state: "UNKNOWN".into(), observed_at: 0 };
        pull.base = "other".into();
        assert!(complete(&conn, work.id, &pull).is_err());
        pull.base = "main".into();
        complete(&conn, work.id, &pull).unwrap();
        assert_eq!(current(&conn, &project).unwrap().unwrap().state, "finished");
        let next = start(&mut conn, &project, "Corregir editor", "fix", "guardado editor", false).unwrap();
        assert_eq!(next.branch, "fix/guardado-editor");
        assert!(current(&conn, &project).unwrap().unwrap().agents.is_empty());
        assert!(begin(&mut conn, &project, s.id).unwrap_err().contains("sesión de trabajo anterior"));
        assert_eq!(db::session(&conn, s.id).unwrap().unwrap().branch.as_deref(), Some(work.branch.as_str()));
        drop(conn); // Windows no borra la base mientras siga abierta.
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn review_rejects_conflicts_without_changing_the_checkout() {
        let (dir, project, mut conn) = fixture();
        let repo = Path::new(&project);
        start(&mut conn, &project, "Entrega", "feat", "entrega", false).unwrap();
        commit(&project);
        let head = pr::value(repo, &["rev-parse", "HEAD"]).unwrap();
        pr::value(repo, &["switch", "main"]).unwrap();
        std::fs::write(repo.join("feature.txt"), "otro resultado\n").unwrap();
        pr::value(repo, &["add", "feature.txt"]).unwrap();
        pr::value(repo, &["commit", "-qm", "cambio de main"]).unwrap();
        pr::value(repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]).unwrap();
        pr::value(repo, &["switch", "feat/entrega"]).unwrap();

        assert!(prepare(&conn, &project, "passed", "pruebas").unwrap_err().contains("conflictos"));
        assert_eq!(current(&conn, &project).unwrap().unwrap().state, "active");
        assert_eq!(pr::value(repo, &["rev-parse", "HEAD"]).unwrap(), head);
        assert_eq!(pr::value(repo, &["status", "--porcelain"]).unwrap(), "");
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn dirty_start_is_explicit_and_failed_start_preserves_work() {
        let (dir, project, mut conn) = fixture();
        let repo = Path::new(&project);
        std::fs::write(repo.join("prior.txt"), "trabajo previo\n").unwrap();
        assert!(start(&mut conn, &project, "Mejorar editor", "fix", "mejorar editor", false).is_err());
        assert!(current(&conn, &project).unwrap().is_none());
        start(&mut conn, &project, "Mejorar editor", "fix", "mejorar editor", true).unwrap();
        assert_eq!(std::fs::read_to_string(repo.join("prior.txt")).unwrap(), "trabajo previo\n");
        assert!(start(&mut conn, &project, "Otra sesión", "feat", "otra sesion", true).is_err());
        assert_eq!(pr::value(repo, &["branch", "--show-current"]).unwrap(), "fix/mejorar-editor");
        drop(conn); // Windows no borra la base mientras siga abierta.
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn f46_a_modern_pr_of_the_reviewed_head_closes_the_work_session() {
        let conn = db::open(&std::env::temp_dir().join(format!("filigranas-f46-{}.db", uuid::Uuid::new_v4()))).unwrap();
        conn.execute("INSERT INTO work_sessions(project,objective,branch,state,reviewed_head) VALUES('/p','Objetivo','feat/x','review','abc')", []).unwrap();
        assert!(before_turn(&conn, "/p", None).is_err(), "en revisión, los turnos esperan");
        // Otra rama, otro HEAD u otra base no cierran la sesión revisada.
        assert!(!reconcile_pull(&conn, "/p", "feat/y", "abc", "main", "u").unwrap());
        assert!(!reconcile_pull(&conn, "/p", "feat/x", "def", "main", "u").unwrap());
        assert!(!reconcile_pull(&conn, "/p", "feat/x", "abc", "develop", "u").unwrap());
        assert!(!reconcile_pull(&conn, "/q", "feat/x", "abc", "main", "u").unwrap());
        assert_eq!(current(&conn, "/p").unwrap().unwrap().state, "review");
        // La PR moderna de exactamente lo revisado la cierra y libera los turnos.
        assert!(reconcile_pull(&conn, "/p", "feat/x", "abc", "main", "https://example.invalid/pr/1").unwrap());
        let work = current(&conn, "/p").unwrap().unwrap();
        assert_eq!((work.state.as_str(), work.pr_url.as_deref()), ("finished", Some("https://example.invalid/pr/1")));
        assert!(before_turn(&conn, "/p", None).is_ok());
    }

    #[test]
    fn descriptive_names_and_path_boundaries() {
        assert_eq!(branch_name("fix", "Guardado del éditor").unwrap(), "fix/guardado-del-editor");
        assert!(branch_name("ide", "xavi 1").is_err());
        assert!(branch_name("feat", "---").is_err());
        for invalid in ["/tmp", "../src", ".git/config", ".GIT/config", "src/../docs", "src/*.rs", "src\\api"] {
            assert!(normalize_paths(vec![invalid.into()]).is_err(), "{invalid}");
        }
        assert!(overlap("src", "src/api.rs"));
        assert!(!overlap("src/ui", "src/ui2"));
        assert!(overlap(".", "docs"));
    }

    fn add_worktree(project: &str, path: &Path, branch: &str) {
        let p = path.to_string_lossy().into_owned();
        pr::value(Path::new(project), &["worktree", "add", "-q", "-b", branch, &p, "HEAD"]).unwrap();
    }

    #[test]
    fn objective_chat_keeps_exact_checkout_and_rejects_foreign_or_finished_work() {
        let (dir, project, mut conn) = fixture();
        let a = dir.join("objective-a"); let b = dir.join("objective-b");
        add_worktree(&project, &a, "feat/objective-a");
        add_worktree(&project, &b, "feat/objective-b");
        let wa = create_isolated(&conn, &project, "A", "feat/objective-a", &a.to_string_lossy()).unwrap();
        let wb = create_isolated(&conn, &project, "B", "feat/objective-b", &b.to_string_lossy()).unwrap();
        let first = create_session_for_work(&mut conn, &project, wa.id, "claude").unwrap();
        let second = create_session_for_work(&mut conn, &project, wb.id, "codex").unwrap();
        // El chat conserva el checkout exacto del objetivo, sin normalizarlo a
        // otra forma (en Windows `canonicalize` añade el prefijo verbatim `\\?\`).
        assert_eq!(first.cwd(), wa.checkout.as_deref().unwrap());
        assert_eq!(second.cwd(), wb.checkout.as_deref().unwrap());
        assert_eq!(for_session(&conn, &project, first.id).unwrap().unwrap().id, wa.id);
        let before: i64 = conn.query_row("SELECT count(*) FROM sessions", [], |r| r.get(0)).unwrap();
        assert!(create_session_for_work(&mut conn, "/foreign", wa.id, "claude").is_err());
        conn.execute("UPDATE work_sessions SET state='finished' WHERE id=?1", [wa.id]).unwrap();
        assert!(create_session_for_work(&mut conn, &project, wa.id, "claude").is_err());
        assert_eq!(conn.query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, i64>(0)).unwrap(), before);
        drop(conn); // Windows bloquea app.db mientras la conexión sigue abierta.
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn multi_workspace_allows_distinct_checkouts_and_blocks_duplicate_checkout() {
        let (dir, project, mut conn) = fixture();
        let wt_a = dir.join("wt-a");
        let wt_b = dir.join("wt-b");
        add_worktree(&project, &wt_a, "feat/aislado-a");
        add_worktree(&project, &wt_b, "feat/aislado-b");

        // Rechaza carpeta sin Git, repo ajeno, checkout principal y rama distinta.
        let plain = dir.join("no-git");
        std::fs::create_dir_all(&plain).unwrap();
        assert!(create_isolated(&conn, &project, "NoGit", "feat/x", &plain.to_string_lossy())
            .unwrap_err()
            .starts_with("work_checkout_not_repo_worktree:"));
        assert!(create_isolated(&conn, &project, "Main", "main", &project)
            .unwrap_err()
            .starts_with("work_checkout_must_be_isolated:"));
        // Un subdirectorio del checkout principal NUNCA puede registrarse como worktree aislado.
        let sub_in_main = Path::new(&project).join("subdir_inside_main");
        std::fs::create_dir_all(&sub_in_main).unwrap();
        let main_branch = pr::value(Path::new(&project), &["branch", "--show-current"]).unwrap();
        assert!(create_isolated(&conn, &project, "Subdir", &main_branch, &sub_in_main.to_string_lossy())
            .unwrap_err()
            .starts_with("work_checkout_not_worktree_root:"));
        assert!(create_isolated(&conn, &project, "BadBranch", "feat/otra", &wt_a.to_string_lossy())
            .unwrap_err()
            .starts_with("work_checkout_branch_mismatch:"));
        let foreign = dir.join("foreign-repo");
        std::fs::create_dir_all(&foreign).unwrap();
        pr::value(&foreign, &["init", "-q", "-b", "feat/aislado-a"]).unwrap();
        assert!(create_isolated(&conn, &project, "Foreign", "feat/aislado-a", &foreign.to_string_lossy())
            .unwrap_err()
            .starts_with("work_checkout_foreign_repo:"));

        let main_w = start(&mut conn, &project, "Principal", "feat", "principal", false).unwrap();
        let iso_a = create_isolated(
            &conn,
            &project,
            "Objetivo aislado A",
            "feat/aislado-a",
            &wt_a.to_string_lossy(),
        )
        .unwrap();
        let iso_b = create_isolated(
            &conn,
            &project,
            "Objetivo aislado B",
            "feat/aislado-b",
            &wt_b.to_string_lossy(),
        )
        .unwrap();
        assert_ne!(iso_a.id, iso_b.id);
        assert_ne!(iso_a.checkout, iso_b.checkout);

        let active = list_active(&conn, &project).unwrap();
        let ids: Vec<i64> = active.iter().map(|w| w.id).collect();
        assert_eq!(ids, vec![main_w.id, iso_a.id, iso_b.id]);

        // El objetivo aislado más reciente no redirige Git ni el reparto del principal.
        assert_eq!(current(&conn, &project).unwrap().unwrap().id, main_w.id);
        git_idle(&conn, &project).unwrap();
        conn.execute("UPDATE work_sessions SET state='review' WHERE id=?1", [iso_b.id]).unwrap();
        let chat = db::create_session(&conn, &project, "claude", "principal", &["principal"]).unwrap();
        before_turn(&conn, &project, Some(chat.id)).unwrap();
        let assigned: i64 = conn.query_row("SELECT work_id FROM work_agents WHERE session_id=?1", [chat.id], |r| r.get(0)).unwrap();
        assert_eq!(assigned, main_w.id);
        commit(&project);
        prepare(&conn, &project, "passed", "regresión de workspaces paralelos").unwrap();
        assert_eq!(current(&conn, &project).unwrap().unwrap().state, "review");
        let isolated_state: String = conn.query_row("SELECT state FROM work_sessions WHERE id=?1", [iso_a.id], |r| r.get(0)).unwrap();
        assert_eq!(isolated_state, "active");

        // Duplicate active workspace on the same checkout must be rejected.
        let dup = create_isolated(
            &conn,
            &project,
            "Duplicado en A",
            "feat/aislado-a",
            &wt_a.to_string_lossy(),
        )
        .unwrap_err();
        assert!(dup.contains("ya existe un workspace activo"), "{dup}");

        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn multi_workspace_isolates_join_assign_before_turn_and_context() {
        let (dir, project, mut conn) = fixture();
        let wt_a = dir.join("wt-iso-a");
        add_worktree(&project, &wt_a, "feat/aislado-a");

        let _main_w = start(&mut conn, &project, "Principal", "feat", "principal", false).unwrap();
        let iso_a = create_isolated(
            &conn,
            &project,
            "Objetivo aislado A",
            "feat/aislado-a",
            &wt_a.to_string_lossy(),
        )
        .unwrap();

        let s_main = db::create_session(&conn, &project, "claude", "p-main", &["main-agent"]).unwrap();
        let s_wt_a = db::create_session(&conn, &project, "claude", "p-wta", &["wta-agent"]).unwrap();
        db::set_session_worktree(&conn, s_wt_a.id, &wt_a.to_string_lossy(), "feat/aislado-a", "main", "base").unwrap();

        assign(&conn, &project, s_main.id, vec!["src".into()]).unwrap();
        assign(&conn, &project, s_wt_a.id, vec!["docs".into()]).unwrap();

        let ctx_main = context(&conn, &project, Some(s_main.id), "hola".into()).unwrap();
        let ctx_wta = context(&conn, &project, Some(s_wt_a.id), "hola".into()).unwrap();
        assert!(ctx_main.contains("Principal") && !ctx_main.contains("Objetivo aislado A"), "{ctx_main}");
        assert!(ctx_wta.contains("Objetivo aislado A") && !ctx_wta.contains("Principal"), "{ctx_wta}");

        // Poner iso_a en `review` bloquea a s_wt_a pero NO bloquea a s_main ni al coordinador en main.
        conn.execute("UPDATE work_sessions SET state='review' WHERE id=?1", [iso_a.id]).unwrap();
        assert!(before_turn(&conn, &project, Some(s_wt_a.id)).is_err());
        assert!(before_turn(&conn, &project, Some(s_main.id)).is_ok());
        assert!(before_turn(&conn, &project, None).is_ok());

        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn isolated_workspace_does_not_prevent_starting_shared_work() {
        let (dir, project, mut conn) = fixture();
        let checkout = dir.join("aislado");
        add_worktree(&project, &checkout, "feat/aislado");
        let isolated = create_isolated(&conn, &project, "Aislado", "feat/aislado", &checkout.to_string_lossy()).unwrap();
        assert!(current(&conn, &project).unwrap().is_none());
        let shared = start(&mut conn, &project, "Principal", "feat", "principal", false).unwrap();
        assert_eq!(current(&conn, &project).unwrap().unwrap().id, shared.id);
        assert_eq!(list_active(&conn, &project).unwrap().iter().map(|w| w.id).collect::<Vec<_>>(), vec![isolated.id, shared.id]);
        drop(conn);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
#[path = "../tests/jev_rf05/work.rs"]
mod jev_rf05;
