//! Registro del proyecto: una sola lista con ideas, tareas, bugs y documentación, y su enlace
//! con las issues de GitHub.
//!
//! No guarda otra copia del trabajo. Lista lo que ya vive en la bandeja (`inbox_items`) y en Flow
//! (`tasks`), sin repetir una tarea que nació de una nota. Lo único propio es `registro_issues`:
//! qué issue corresponde a cada entrada y en qué punto está su creación.
//!
//! Cada proyecto elige si la issue se crea con un clic (así empieza) o sola. En los dos casos:
//! - la entrada se reclama en SQLite antes de llamar a GitHub, para que no salgan dos;
//! - si no se puede acreditar el resultado queda `sin_confirmar` con el texto exacto que se
//!   envió, y reintentar busca primero esa misma issue por su marcador;
//! - un texto que parece contener una credencial no se publica.
//!
//! Una entrada hecha y su issue se cierran juntas, salvo que el proyecto lo apague. Una tarea de Flow
//! no se da por hecha porque se cierre su issue: eso lo decide su verificación.
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::approval::{Proof, Review};
use crate::github_issue_mutations::{self as mutaciones, IssueCreateInput, IssueMutationResult};
use crate::github_issues::{fetch_issue_detail, GhExec, IssueDetail};
use crate::inbox::{self, InboxInput, InboxItem};
use crate::workspace::project_path;
use crate::{db, err, tasks, AppState, CmdResult};

/// Margen para deshacer antes de que una issue automática salga a GitHub.
const ESPERA: Duration = Duration::from_secs(10);
const MAX_TITULO: usize = 240;
/// Máximo de texto por entrada que recibe el orquestador en el listado.
const RESUMEN_AGENTE: usize = 600;

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    db::add_columns(conn, "inbox_items", &[("registro", "TEXT CHECK(registro IS NULL OR registro IN ('bug','doc'))"), ("criterios", "TEXT NOT NULL DEFAULT ''")])?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS registro_issues (
           id         INTEGER PRIMARY KEY,
           project    TEXT NOT NULL,
           item_id    INTEGER UNIQUE REFERENCES inbox_items(id) ON DELETE CASCADE,
           task_id    INTEGER UNIQUE REFERENCES tasks(id) ON DELETE CASCADE,
           estado     TEXT NOT NULL CHECK(estado IN ('programada','descartada','enviando','sin_confirmar','fallida','enlazada')),
           repository TEXT COLLATE NOCASE,
           number     INTEGER,
           url        TEXT,
           issue_state TEXT,
           contenido  TEXT,
           error      TEXT,
           updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
           CHECK((item_id IS NULL) <> (task_id IS NULL)),
           CHECK(estado <> 'enlazada' OR (repository IS NOT NULL AND number IS NOT NULL)),
           UNIQUE(project, repository, number)
         );",
    )
}

/// Issue de una entrada, o el punto en que quedó su creación.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Enlace {
    pub estado: String,
    pub repository: Option<String>,
    pub number: Option<u64>,
    pub url: Option<String>,
    /// `OPEN` o `CLOSED` en la última lectura de GitHub.
    pub issue_state: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entrada {
    /// `nota:<id>` o `tarea:<id>`.
    pub id: String,
    pub item_id: Option<i64>,
    pub task_id: Option<i64>,
    /// `idea`, `tarea`, `bug`, `doc` o `nota`.
    pub tipo: String,
    pub title: String,
    pub body: String,
    pub criteria: String,
    pub priority: String,
    /// Estado de la nota: `open`, `done` o `archived`. Las tareas sin nota usan el de su fase.
    pub status: String,
    /// Fase real de la tarea en Flow, si la hay.
    pub phase: Option<String>,
    pub issue: Option<Enlace>,
    pub updated_at: i64,
}

fn tipo(kind: &str, con_tarea: bool) -> &str {
    match kind {
        "idea" if !con_tarea => "idea",
        "idea" | "todo" => "tarea",
        "note" => "nota",
        otro => otro,
    }
}

fn estado_de_fase(fase: &str) -> &'static str {
    match fase { "done" => "done", "cancelled" => "archived", _ => "open" }
}

/// Lo que puede salir a GitHub. Una idea o una nota personal nunca.
fn publicable(tipo: &str) -> bool {
    matches!(tipo, "tarea" | "bug" | "doc")
}

fn exigir_publicable(tipo: &str) -> CmdResult<()> {
    if !publicable(tipo) {
        return Err("solo las tareas, los bugs y la documentación pueden publicarse en GitHub".into());
    }
    Ok(())
}

pub fn listar(conn: &Connection, project: &str) -> CmdResult<Vec<Entrada>> {
    let mut enlaces = std::collections::HashMap::new();
    let mut q = conn.prepare(
        "SELECT item_id,task_id,estado,repository,number,url,issue_state,error FROM registro_issues WHERE project=?1",
    ).map_err(err)?;
    let filas = q.query_map([project], |r| {
        Ok(((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<i64>>(1)?), Enlace {
            estado: r.get(2)?, repository: r.get(3)?, number: r.get::<_, Option<i64>>(4)?.map(|n| n as u64),
            url: r.get(5)?, issue_state: r.get(6)?, error: r.get(7)?,
        }))
    }).map_err(err)?;
    for fila in filas {
        let (clave, enlace) = fila.map_err(err)?;
        enlaces.insert(clave, enlace);
    }
    let mut tareas: std::collections::BTreeMap<i64, tasks::Task> =
        tasks::list(conn, project)?.into_iter().map(|t| (t.id, t)).collect();
    let mut out = Vec::new();
    for item in inbox::list(conn, Some(project), false, None, None)? {
        let tarea = item.task_id.and_then(|id| tareas.remove(&id));
        let criterios: String = conn.query_row("SELECT criterios FROM inbox_items WHERE id=?1", [item.id], |r| r.get(0)).map_err(err)?;
        out.push(Entrada {
            id: format!("nota:{}", item.id),
            item_id: Some(item.id),
            task_id: tarea.as_ref().map(|t| t.id),
            tipo: tipo(&item.kind, tarea.is_some()).into(),
            title: item.title,
            body: item.body,
            criteria: tarea.as_ref().map_or(criterios, |t| t.criteria.clone()),
            priority: tarea.as_ref().map(|t| t.priority.clone()).or(item.priority).unwrap_or_else(|| "normal".into()),
            status: match &tarea { Some(t) if item.status == "open" => estado_de_fase(&t.phase).into(), _ => item.status },
            updated_at: tarea.as_ref().map_or(item.updated_at, |t| t.updated_at.max(item.updated_at)),
            phase: tarea.map(|t| t.phase),
            issue: enlaces.remove(&(Some(item.id), None)),
        });
    }
    for (id, t) in tareas {
        out.push(Entrada {
            id: format!("tarea:{id}"),
            item_id: None,
            task_id: Some(id),
            tipo: "tarea".into(),
            title: t.title,
            body: t.goal,
            criteria: t.criteria,
            priority: t.priority,
            status: estado_de_fase(&t.phase).into(),
            phase: Some(t.phase),
            issue: enlaces.remove(&(None, Some(id))),
            updated_at: t.updated_at,
        });
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| b.id.cmp(&a.id)));
    Ok(out)
}

/// Fila de `registro_issues` a la que apunta una entrada: la nota manda sobre su tarea.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Destino {
    item: Option<i64>,
    task: Option<i64>,
}

fn destino(conn: &Connection, project: &str, id: &str) -> CmdResult<Destino> {
    let ajena = || "la entrada no pertenece a este proyecto".to_string();
    let (clase, numero) = id.split_once(':').ok_or("entrada del registro no válida")?;
    let numero: i64 = numero.parse().map_err(|_| "entrada del registro no válida")?;
    match clase {
        "nota" => conn
            .query_row("SELECT id FROM inbox_items WHERE id=?1 AND project=?2", params![numero, project], |r| r.get(0))
            .optional().map_err(err)?
            .map(|item| Destino { item: Some(item), task: None })
            .ok_or_else(ajena),
        "tarea" => {
            tasks::task_in(conn, project, numero)?;
            let item: Option<i64> = conn
                .query_row("SELECT id FROM inbox_items WHERE task_id=?1 AND project=?2 ORDER BY id LIMIT 1", params![numero, project], |r| r.get(0))
                .optional().map_err(err)?;
            Ok(if item.is_some() { Destino { item, task: None } } else { Destino { item: None, task: Some(numero) } })
        }
        _ => Err("entrada del registro no válida".into()),
    }
}

struct Fila {
    id: i64,
    estado: String,
    repository: Option<String>,
    contenido: Option<String>,
}

fn fila(conn: &Connection, d: Destino) -> CmdResult<Option<Fila>> {
    conn.query_row(
        "SELECT id,estado,repository,contenido FROM registro_issues WHERE item_id IS ?1 AND task_id IS ?2",
        params![d.item, d.task],
        |r| Ok(Fila { id: r.get(0)?, estado: r.get(1)?, repository: r.get(2)?, contenido: r.get(3)? }),
    ).optional().map_err(err)
}

/// Texto de la issue y tipo de la entrada, sin etiquetas (dependen de las que tenga el repositorio).
fn contenido(conn: &Connection, project: &str, d: Destino) -> CmdResult<(IssueCreateInput, String)> {
    let (title, body, criteria, tipo) = if let Some(id) = d.item {
        let item = inbox::read_item(conn, id)?;
        let criteria: String = conn.query_row(
            "SELECT coalesce(t.criteria,i.criterios) FROM inbox_items i LEFT JOIN tasks t ON t.id=i.task_id WHERE i.id=?1", [id], |r| r.get(0),
        ).map_err(err)?;
        let tipo = tipo(&item.kind, item.task_status.is_some()).to_string();
        (item.title, item.body, criteria, tipo)
    } else {
        conn.query_row("SELECT title,goal,criteria FROM tasks WHERE id=?1 AND project=?2", params![d.task, project], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, "tarea".to_string()))
        }).map_err(err)?
    };
    let mut texto = if body.trim() == title.trim() { String::new() } else { body.trim().to_string() };
    if !criteria.trim().is_empty() {
        if !texto.is_empty() { texto.push_str("\n\n"); }
        texto.push_str("## Criterios de aceptación\n\n");
        // Cada condición es una casilla; lo que ya venga con formato se respeta.
        let lineas: Vec<String> = criteria.lines().map(str::trim).filter(|l| !l.is_empty())
            .map(|l| if l.starts_with(['-', '*', '#']) { l.to_string() } else { format!("- [ ] {l}") }).collect();
        texto.push_str(&lineas.join("\n"));
    }
    Ok((IssueCreateInput { title, body: texto, labels: Vec::new() }, tipo))
}

fn sin_credenciales(input: &IssueCreateInput) -> CmdResult<()> {
    let texto = format!("{}\n{}", input.title, input.body);
    if crate::brain::known_secret(&texto) || texto.lines().any(crate::diag::line_has_secret) {
        return Err("el texto parece contener una credencial; quítala antes de crear la issue".into());
    }
    Ok(())
}

/// Etiqueta del tipo, con las mayúsculas que use el repositorio y solo si existe en él:
/// `gh` rechaza la issue entera por una etiqueta desconocida.
fn etiquetas(gh: &GhExec<'_>, slug: &str, tipo: &str) -> CmdResult<Vec<String>> {
    let nombre = match tipo { "bug" => "bug", "doc" => "documentation", _ => return Ok(Vec::new()) };
    let raw = gh(&["label", "list", "--repo", slug, "--search", nombre, "--limit", "100", "--json", "name"]).map_err(|e| e.user_message())?;
    let v: Value = serde_json::from_str(&raw).map_err(|_| "GitHub devolvió unas etiquetas no válidas")?;
    Ok(v.as_array().into_iter().flatten()
        .filter_map(|l| l["name"].as_str())
        .find(|l| l.eq_ignore_ascii_case(nombre))
        .map(|l| vec![l.to_string()])
        .unwrap_or_default())
}

/// Lo que se va a enviar. Tras un resultado sin confirmar es exactamente lo que ya se envió, para
/// que su marcador encuentre la issue si llegó a crearse.
fn borrador(conn: &Connection, project: &str, slug: &str, d: Destino) -> CmdResult<(IssueCreateInput, Option<String>)> {
    let (input, tipo) = contenido(conn, project, d)?;
    exigir_publicable(&tipo)?;
    if let Some(f) = fila(conn, d)? {
        match f.estado.as_str() {
            "enlazada" => return Err("esta entrada ya tiene una issue".into()),
            "enviando" => return Err("la issue ya se está creando".into()),
            "sin_confirmar" => {
                if !f.repository.as_deref().is_some_and(|r| r.eq_ignore_ascii_case(slug)) {
                    return Err("la creación anterior quedó sin confirmar en otro repositorio; desenlázala antes de crear otra".into());
                }
                let enviado = f.contenido.ok_or("falta el texto enviado; desenlaza la issue antes de crear otra")?;
                return Ok((serde_json::from_str(&enviado).map_err(err)?, None));
            }
            _ => {}
        }
    }
    sin_credenciales(&input)?;
    Ok((input, Some(tipo)))
}

/// Reserva la entrada antes de llamar a GitHub. Devuelve la fila y si repite un envío sin confirmar.
fn reclamar(conn: &Connection, project: &str, d: Destino, slug: &str, input: &IssueCreateInput) -> CmdResult<(i64, bool)> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    if let Some(item) = d.item {
        let item = inbox::read_item(&tx, item)?;
        exigir_publicable(tipo(&item.kind, item.task_status.is_some()))?;
    }
    let anterior = fila(&tx, d)?;
    if let Some(f) = &anterior {
        if matches!(f.estado.as_str(), "enlazada" | "enviando") {
            return Err("esta entrada ya tiene una issue o se está creando".into());
        }
    }
    let texto = serde_json::to_string(input).map_err(err)?;
    let repite = anterior.as_ref().is_some_and(|f| f.estado == "sin_confirmar");
    if repite && anterior.as_ref().is_some_and(|f| f.contenido.as_deref() != Some(texto.as_str())) {
        return Err("la issue quedó sin confirmar mientras la revisabas; vuelve a intentarlo".into());
    }
    tx.execute(
        "INSERT INTO registro_issues(project,item_id,task_id,estado,repository,contenido) VALUES(?1,?2,?3,'enviando',?4,?5)
         ON CONFLICT DO UPDATE SET project=excluded.project,estado='enviando',repository=excluded.repository,
           contenido=excluded.contenido,error=NULL,updated_at=unixepoch()",
        params![project, d.item, d.task, slug, texto],
    ).map_err(err)?;
    let id = fila(&tx, d)?.ok_or("no se pudo reservar la entrada")?.id;
    tx.commit().map_err(err)?;
    Ok((id, repite))
}

/// Anota el resultado de GitHub en la fila reservada.
fn liquidar(conn: &Connection, id: i64, repite: bool, resultado: &Result<IssueMutationResult, String>) -> CmdResult<()> {
    let marcar = |estado: &str, error: Option<&str>| {
        conn.execute("UPDATE registro_issues SET estado=?2,error=?3,updated_at=unixepoch() WHERE id=?1", params![id, estado, error]).map_err(err)
    };
    match resultado {
        Ok(r) => match r.number {
            Some(number) => {
                let guardada = conn.execute(
                    "UPDATE registro_issues SET estado='enlazada',repository=?2,number=?3,url=?4,issue_state=?5,
                       contenido=NULL,error=?6,updated_at=unixepoch() WHERE id=?1",
                    params![id, r.repository, number as i64, r.url, r.issue.as_ref().map_or("OPEN", |i| i.state.as_str()), r.error],
                );
                match guardada {
                    Ok(_) => {}
                    Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::ConstraintViolation => {
                        marcar("fallida", Some(&format!("la issue #{number} con ese mismo texto ya está enlazada a otra entrada")))?;
                    }
                    Err(e) => return Err(err(e)),
                }
            }
            None => { marcar("sin_confirmar", r.error.as_deref())?; }
        },
        // Un error aquí significa que esta vez no se creó nada; si se repetía un envío dudoso,
        // la duda sigue y hay que conservar su texto.
        Err(e) => { marcar(if repite { "sin_confirmar" } else { "fallida" }, Some(e))?; }
    }
    Ok(())
}

fn clave_auto(project: &str) -> String {
    format!("registro.issues-auto:{project}")
}

fn automatico(conn: &Connection, project: &str) -> CmdResult<bool> {
    Ok(db::get_setting(conn, &clave_auto(project)).map_err(err)?.as_deref() == Some("1"))
}

fn clave_cierre(project: &str) -> String {
    format!("registro.cierre-junto:{project}")
}

/// Cerrar juntas la entrada y su issue: encendido salvo que el proyecto lo apague.
fn cierre_junto(conn: &Connection, project: &str) -> CmdResult<bool> {
    Ok(db::get_setting(conn, &clave_cierre(project)).map_err(err)?.as_deref() != Some("0"))
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EntradaInput {
    /// Sin `id` se crea una entrada nueva.
    pub id: Option<String>,
    pub tipo: String,
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub criteria: String,
    pub priority: String,
    pub status: String,
}

/// Crea o edita una entrada. Devuelve su id y la issue que haya quedado programada.
fn guardar(conn: &Connection, project: &str, input: EntradaInput) -> CmdResult<(String, Option<i64>)> {
    let kind = match input.tipo.as_str() {
        "tarea" => "todo",
        "nota" => "note",
        otro @ ("idea" | "bug" | "doc") => otro,
        _ => return Err("tipo no válido (idea, tarea, bug, doc o nota)".into()),
    };
    let tx = conn.unchecked_transaction().map_err(err)?;
    let d = input.id.as_deref().map(|id| destino(&tx, project, id)).transpose()?;
    let antes = d.and_then(|d| d.item).map(|id| inbox::read_item(&tx, id)).transpose()?;
    let task = d.and_then(|d| d.task).or(antes.as_ref().and_then(|a| a.task_status.as_ref().and(a.task_id)));
    let criterios = input.criteria.trim();
    if let Some(task) = task {
        let (title, goal, criteria, priority, status): (String, String, String, String, String) = tx.query_row(
            "SELECT title,goal,criteria,priority,status FROM tasks WHERE id=?1", [task],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        ).map_err(err)?;
        if input.status == "done" && status != "done" {
            return Err("esta tarea se da por hecha al aceptar su resultado".into());
        }
        if antes.is_none() && (kind != "todo" || (input.status == "archived" && status != "cancelled")) {
            return Err("una tarea de Flow no cambia de tipo ni se archiva desde aquí".into());
        }
        let nuevo = input.title.trim();
        if nuevo.is_empty() { return Err("falta el título".into()); }
        if nuevo.len() > MAX_TITULO { return Err("el título es demasiado largo".into()); }
        let meta = if input.body.trim().is_empty() { nuevo } else { input.body.trim() };
        if (nuevo, meta, criterios, input.priority.as_str()) != (title.as_str(), goal.as_str(), criteria.as_str(), priority.as_str()) {
            if !["low", "normal", "high", "urgent"].contains(&input.priority.as_str()) { return Err("prioridad no válida".into()); }
            if crate::runs::task_active(&tx, task).map_err(err)? { return Err("espera a que termine el turno de la tarea".into()); }
            tx.execute("UPDATE tasks SET title=?2,goal=?3,criteria=?4,priority=?5,updated_at=unixepoch() WHERE id=?1",
                params![task, nuevo, meta, criterios, input.priority]).map_err(err)?;
        }
    }
    let (id, programada) = if d.is_some_and(|d| d.item.is_none()) {
        (format!("tarea:{}", task.ok_or("falta la tarea")?), None)
    } else {
        let item = inbox::save(&tx, InboxInput {
            id: antes.as_ref().map(|a| a.id),
            title: input.title,
            body: Some(input.body),
            kind: Some(kind.into()),
            priority: Some(input.priority),
            // Con tarea, «hecha» lo dice la tarea: la nota solo distingue abierta y archivada.
            status: Some(if task.is_some() && input.status == "done" { "open".into() } else { input.status }),
            origin_ref: antes.as_ref().and_then(|a| a.origin_ref.clone()),
            work_id: antes.as_ref().and_then(|a| a.work_id),
            ..Default::default()
        }, Some(project.into()))?;
        tx.execute("UPDATE inbox_items SET criterios=?2 WHERE id=?1", params![item.id, criterios]).map_err(err)?;
        (format!("nota:{}", item.id), tras_guardar(&tx, antes.as_ref(), &item)?)
    };
    tx.commit().map_err(err)?;
    Ok((id, programada))
}

/// Deja la entrada lista para que una sesión la trabaje y devuelve su tarea de Flow.
fn empezar(conn: &mut Connection, project: &str, id: &str) -> CmdResult<(i64, Option<i64>)> {
    let d = destino(conn, project, id)?;
    let mut programada = None;
    let task = match d.item {
        Some(item) => {
            let antes = inbox::read_item(conn, item)?;
            let criterios: String = conn.query_row("SELECT criterios FROM inbox_items WHERE id=?1", [item], |r| r.get(0)).map_err(err)?;
            let r = inbox::promote_to_task(conn, item, None, Some(&criterios), None)?;
            if r.created { programada = tras_guardar(conn, Some(&antes), &r.item)?; }
            r.task_id
        }
        None => d.task.ok_or("falta la tarea")?,
    };
    conn.execute("UPDATE tasks SET status='ready',updated_at=unixepoch() WHERE id=?1 AND status='backlog'", [task]).map_err(err)?;
    Ok((task, programada))
}

/// Issue abierta que hay que cerrar porque su entrada ya está hecha: proyecto, número y fila.
fn por_cerrar(conn: &Connection, project: &str, d: Destino) -> CmdResult<Option<(i64, String, u64)>> {
    if !cierre_junto(conn, project)? { return Ok(None); }
    conn.query_row(
        "SELECT r.id,r.repository,r.number FROM registro_issues r
         LEFT JOIN inbox_items i ON i.id=r.item_id
         LEFT JOIN tasks t ON t.id=coalesce(r.task_id,i.task_id)
         WHERE r.item_id IS ?1 AND r.task_id IS ?2 AND r.estado='enlazada' AND r.issue_state='OPEN'
           AND (t.status='done' OR (t.id IS NULL AND i.status='done'))",
        params![d.item, d.task], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? as u64)),
    ).optional().map_err(err)
}

/// Cierra en GitHub la issue de una entrada hecha. Si falla queda anotado y se puede repetir.
fn cerrar_issue(app: &AppHandle, project: &str, id: &str) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let pendiente = {
        let conn = state.db.lock().map_err(err)?;
        por_cerrar(&conn, project, destino(&conn, project, id)?)?
    };
    let Some((fila, enlazado, number)) = pendiente else { return Ok(()) };
    let dir = std::path::Path::new(project);
    let gh = |args: &[&str]| crate::delivery::api::gh_checked(dir, args);
    let resultado = crate::github_pr::repo_slug(dir).and_then(|slug| {
        if !slug.eq_ignore_ascii_case(&enlazado) { return Err(format!("la issue está en {enlazado}, que ya no es el repositorio del proyecto")); }
        mutaciones::close_waiting(&gh, &slug, number)
    });
    let conn = state.db.lock().map_err(err)?;
    match &resultado {
        Ok(()) => conn.execute("UPDATE registro_issues SET issue_state='CLOSED',error=NULL,updated_at=unixepoch() WHERE id=?1", [fila]),
        Err(e) => conn.execute("UPDATE registro_issues SET error=?2,updated_at=unixepoch() WHERE id=?1", params![fila, format!("No se ha cerrado la issue: {e}")]),
    }.map_err(err)?;
    drop(conn);
    tasks::changed(app);
    resultado
}

/// Lo mismo sin esperar: la entrada ya está hecha y GitHub no debe retener la interfaz.
pub(crate) fn al_terminar(app: &AppHandle, project: &str, id: String) {
    let (app, project) = (app.clone(), project.to_string());
    std::thread::spawn(move || { let _ = cerrar_issue(&app, &project, &id); });
}

/// Tras guardar una nota: si el proyecto crea las issues solas y la entrada acaba de pasar a ser
/// tarea, bug o documentación, la programa. Editar algo antiguo no publica nada.
pub(crate) fn tras_guardar(conn: &Connection, antes: Option<&InboxItem>, item: &InboxItem) -> CmdResult<Option<i64>> {
    let era = antes.is_some_and(|a| a.project.is_some() && publicable(tipo(&a.kind, a.task_status.is_some())));
    let es = publicable(tipo(&item.kind, item.task_status.is_some())) && item.status == "open";
    let Some(project) = item.project.as_deref().filter(|_| es && !era) else { return Ok(None) };
    if !automatico(conn, project)? { return Ok(None); }
    let creada = conn.execute(
        "INSERT INTO registro_issues(project,item_id,estado) VALUES(?1,?2,'programada') ON CONFLICT DO NOTHING",
        params![project, item.id],
    ).map_err(err)?;
    Ok((creada == 1).then(|| conn.last_insert_rowid()))
}

/// Una nota con issue no cambia de proyecto; lo que aún no salió se olvida.
pub(crate) fn antes_de_mover(conn: &Connection, item: i64, project: Option<&str>) -> CmdResult<()> {
    let Some((id, actual, estado)) = conn.query_row(
        "SELECT id,project,estado FROM registro_issues WHERE item_id=?1", [item],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
    ).optional().map_err(err)? else { return Ok(()) };
    if Some(actual.as_str()) == project { return Ok(()); }
    if matches!(estado.as_str(), "enviando" | "sin_confirmar" | "enlazada") {
        return Err("la entrada tiene una issue en su proyecto; desenlázala antes de moverla".into());
    }
    conn.execute("DELETE FROM registro_issues WHERE id=?1", [id]).map_err(err)?;
    Ok(())
}

/// Al borrar una nota, su issue pasa a la tarea que salió de ella.
pub(crate) fn antes_de_borrar(conn: &Connection, item: i64) -> CmdResult<()> {
    let enviando: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM registro_issues WHERE item_id=?1 AND estado='enviando')", [item], |r| r.get(0),
    ).map_err(err)?;
    if enviando { return Err("se está creando la issue de esta entrada; espera a que termine".into()); }
    conn.execute(
        "UPDATE registro_issues SET task_id=(SELECT task_id FROM inbox_items WHERE id=?1),item_id=NULL
         WHERE item_id=?1 AND estado<>'programada'
           AND EXISTS(SELECT 1 FROM inbox_items i JOIN tasks t ON t.id=i.task_id WHERE i.id=?1)",
        [item],
    ).map_err(err)?;
    Ok(())
}

/// Al arrancar: lo que estaba a medio enviar queda sin confirmar y lo programado vuelve a esperar.
pub(crate) fn recuperar(conn: &Connection) -> CmdResult<Vec<i64>> {
    conn.execute(
        "UPDATE registro_issues SET estado='sin_confirmar',error='Filigranas se cerró mientras se creaba la issue',updated_at=unixepoch() WHERE estado='enviando'",
        [],
    ).map_err(err)?;
    let mut q = conn.prepare("SELECT id FROM registro_issues WHERE estado='programada' ORDER BY id").map_err(err)?;
    let ids = q.query_map([], |r| r.get(0)).map_err(err)?.collect::<rusqlite::Result<_>>().map_err(err)?;
    Ok(ids)
}

/// Comprueba que una issue programada sigue teniendo que salir. `None`: ya no.
fn vigente(conn: &Connection, id: i64) -> CmdResult<Option<(String, Destino)>> {
    let Some((project, d)) = conn.query_row(
        "SELECT project,item_id,task_id FROM registro_issues WHERE id=?1 AND estado='programada'", [id],
        |r| Ok((r.get::<_, String>(0)?, Destino { item: r.get(1)?, task: r.get(2)? })),
    ).optional().map_err(err)? else { return Ok(None) };
    let abierta: bool = match d.item {
        Some(item) => inbox::read_item(conn, item)?.status == "open",
        None => true,
    };
    if !abierta || !automatico(conn, &project)? || !publicable(&contenido(conn, &project, d)?.1) {
        conn.execute("DELETE FROM registro_issues WHERE id=?1", [id]).map_err(err)?;
        return Ok(None);
    }
    if crate::automation::is_global_paused(conn)? {
        return Err("las automatizaciones están en pausa".into());
    }
    Ok(Some((project, d)))
}

fn enviar_programada(app: &AppHandle, id: i64) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let Some((project, d)) = vigente(&*state.db.lock().map_err(err)?, id)? else { return Ok(()) };
    let dir = std::path::Path::new(&project);
    let slug = crate::github_pr::repo_slug(dir)?;
    let gh = |args: &[&str]| crate::delivery::api::gh_checked(dir, args);
    let (mut input, tipo) = borrador(&*state.db.lock().map_err(err)?, &project, &slug, d)?;
    if let Some(tipo) = tipo { input.labels = etiquetas(&gh, &slug, &tipo)?; }
    let plan = mutaciones::plan_create(&slug, &input)?;
    let (fila, repite) = {
        let conn = state.db.lock().map_err(err)?;
        // Pudo deshacerse, editarse o apagarse mientras se consultaban las etiquetas.
        if vigente(&conn, id)?.is_none() { return Ok(()); }
        let (ahora, _) = contenido(&conn, &project, d)?;
        if (&ahora.title, &ahora.body) != (&input.title, &input.body) {
            return Err("la entrada cambió mientras se enviaba; crea la issue cuando la termines".into());
        }
        reclamar(&conn, &project, d, &slug, &input)?
    };
    let resultado = mutaciones::create_waiting(&gh, &plan);
    let conn = state.db.lock().map_err(err)?;
    liquidar(&conn, fila, repite, &resultado)
}

/// Deja pasar el margen para deshacer y crea la issue. No reintenta: un fallo queda anotado.
pub(crate) fn esperar_y_enviar(app: &AppHandle, id: i64) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(ESPERA);
        if let Err(error) = enviar_programada(&app, id) {
            if let Ok(conn) = app.state::<AppState>().db.lock() {
                let _ = conn.execute(
                    "UPDATE registro_issues SET estado='fallida',error=?2,updated_at=unixepoch() WHERE id=?1 AND estado='programada'",
                    params![id, error],
                );
            }
        }
        tasks::changed(&app);
    });
}

/// Guarda el enlace con una issue que ya existe.
fn enlazar(conn: &Connection, project: &str, d: Destino, slug: &str, issue: &IssueDetail) -> CmdResult<()> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    if let Some(f) = fila(&tx, d)? {
        if matches!(f.estado.as_str(), "enlazada" | "enviando") {
            return Err("esta entrada ya tiene una issue o se está creando".into());
        }
        tx.execute("DELETE FROM registro_issues WHERE id=?1", [f.id]).map_err(err)?;
    }
    if enlazada_a(&tx, project, slug, issue.number)?.is_some() {
        return Err(format!("la issue #{} ya está enlazada a otra entrada", issue.number));
    }
    tx.execute(
        "INSERT INTO registro_issues(project,item_id,task_id,estado,repository,number,url,issue_state) VALUES(?1,?2,?3,'enlazada',?4,?5,?6,?7)",
        params![project, d.item, d.task, slug, issue.number as i64, issue.url, issue.state],
    ).map_err(err)?;
    tx.commit().map_err(err)
}

fn enlazada_a(conn: &Connection, project: &str, slug: &str, number: u64) -> CmdResult<Option<String>> {
    conn.query_row(
        "SELECT CASE WHEN item_id IS NULL THEN 'tarea:'||task_id ELSE 'nota:'||item_id END
         FROM registro_issues WHERE project=?1 AND repository=?2 AND number=?3",
        params![project, slug, number as i64], |r| r.get(0),
    ).optional().map_err(err)
}

/// Deshace una issue programada, descarta un fallo o quita el enlace. No toca GitHub. La entrada
/// queda marcada para que el modo automático no la vuelva a publicar.
fn soltar(conn: &Connection, d: Destino, permitidos: &[&str]) -> CmdResult<()> {
    let f = fila(conn, d)?.ok_or("esta entrada no tiene ninguna issue")?;
    if !permitidos.contains(&f.estado.as_str()) {
        return Err(match f.estado.as_str() {
            "enviando" => "la issue ya se está creando",
            "enlazada" => "la issue ya está creada",
            _ => "no hay nada que deshacer",
        }.into());
    }
    conn.execute(
        "UPDATE registro_issues SET estado='descartada',repository=NULL,number=NULL,url=NULL,issue_state=NULL,
           contenido=NULL,error=NULL,updated_at=unixepoch() WHERE id=?1",
        [f.id],
    ).map_err(err)?;
    Ok(())
}

/// Añade al registro una issue del repositorio. Si ya estaba, devuelve su entrada.
fn traer(conn: &Connection, project: &str, slug: &str, issue: &IssueDetail) -> CmdResult<String> {
    if let Some(id) = enlazada_a(conn, project, slug, issue.number)? { return Ok(id); }
    let tiene = |n: &str| issue.labels.iter().any(|l| l.eq_ignore_ascii_case(n));
    let kind = if tiene("bug") { "bug" } else if tiene("documentation") { "doc" } else { "todo" };
    let mut title = issue.title.trim().to_string();
    if title.len() > MAX_TITULO {
        let corte = (0..=MAX_TITULO - '…'.len_utf8()).rev().find(|i| title.is_char_boundary(*i)).unwrap_or(0);
        title.truncate(corte);
        title.push('…');
    }
    db::schema_step(conn, || {
        let item = inbox::save(conn, InboxInput {
            title,
            body: Some(mutaciones::body_without_marker(issue.body.as_deref().unwrap_or(""))),
            kind: Some(kind.into()),
            status: Some(if issue.state == "CLOSED" { "done" } else { "open" }.into()),
            ..Default::default()
        }, Some(project.into())).map_err(fallo)?;
        conn.execute(
            "INSERT INTO registro_issues(project,item_id,estado,repository,number,url,issue_state) VALUES(?1,?2,'enlazada',?3,?4,?5,?6)",
            params![project, item.id, slug, issue.number as i64, issue.url, issue.state],
        )?;
        Ok(format!("nota:{}", item.id))
    }).map_err(err)
}

fn fallo(mensaje: String) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(mensaje.into())
}

/// Relee el estado de las issues enlazadas entre las últimas 200 del repositorio.
fn refrescar(conn: &Connection, project: &str, slug: &str, listado: &str) -> CmdResult<usize> {
    let v: Value = serde_json::from_str(listado).map_err(|_| "GitHub devolvió un listado de issues no válido")?;
    let issues = v.as_array().ok_or("GitHub devolvió un listado de issues no válido")?;
    let mut cambiadas = 0;
    for i in issues {
        let (Some(number), Some(estado @ ("OPEN" | "CLOSED"))) = (i["number"].as_u64(), i["state"].as_str()) else { continue };
        if estado == "CLOSED" && cierre_junto(conn, project)? {
            conn.execute(
                "UPDATE inbox_items SET status='done',updated_at=unixepoch() WHERE status='open' AND task_id IS NULL AND id=(
                   SELECT item_id FROM registro_issues WHERE project=?1 AND repository=?2 AND number=?3 AND estado='enlazada' AND issue_state='OPEN')",
                params![project, slug, number as i64],
            ).map_err(err)?;
        }
        cambiadas += conn.execute(
            "UPDATE registro_issues SET issue_state=?4,updated_at=unixepoch()
             WHERE project=?1 AND repository=?2 AND number=?3 AND estado='enlazada' AND issue_state IS NOT ?4",
            params![project, slug, number as i64, estado],
        ).map_err(err)?;
    }
    Ok(cambiadas)
}

/// Lectura del registro para el orquestador: sin rutas ni detalles internos del envío.
pub(crate) fn para_agente(conn: &Connection, project: &str, filtro: &Value) -> CmdResult<Value> {
    let pide = |clave: &str| filtro[clave].as_str().map(str::trim).filter(|v| !v.is_empty());
    let (id, tipo, texto) = (pide("id"), pide("tipo"), pide("buscar").map(str::to_lowercase));
    let estado = pide("estado").unwrap_or("open");
    if !["open", "done", "archived", "todas"].contains(&estado) {
        return Err("estado no válido (open, done, archived o todas)".into());
    }
    if tipo.is_some_and(|t| !["idea", "tarea", "bug", "doc", "nota"].contains(&t)) {
        return Err("tipo no válido (idea, tarea, bug, doc o nota)".into());
    }
    let entradas: Vec<Value> = listar(conn, project)?.into_iter()
        .filter(|e| match id {
            Some(id) => e.id == id,
            None => (estado == "todas" || e.status == estado)
                && tipo.is_none_or(|t| e.tipo == t)
                && texto.as_deref().is_none_or(|t| e.title.to_lowercase().contains(t) || e.body.to_lowercase().contains(t)),
        })
        .map(|e| {
            let recortado = id.is_none() && e.body.chars().count() > RESUMEN_AGENTE;
            let body: String = if recortado { e.body.chars().take(RESUMEN_AGENTE).collect() } else { e.body };
            json!({
                "id": e.id, "tipo": e.tipo, "titulo": e.title, "texto": body, "recortado": recortado,
                "criterios": e.criteria, "prioridad": e.priority, "estado": e.status,
                "tarea": e.task_id, "fase": e.phase,
                "issue": e.issue.filter(|i| i.estado == "enlazada").map(|i| json!({"numero": i.number, "url": i.url, "estado": i.issue_state})),
            })
        })
        .collect();
    if id.is_some() && entradas.is_empty() { return Err("la entrada no pertenece a este proyecto".into()); }
    Ok(json!({ "entradas": entradas }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ajustes {
    pub issues_auto: bool,
    /// La entrada y su issue se cierran juntas.
    pub cierre_junto: bool,
    /// `true` si cualquiera puede leer el repositorio; `None` si no se pudo saber.
    pub publico: Option<bool>,
    /// Repositorio de GitHub del proyecto; `None` si no tiene.
    pub repository: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionIssue {
    pub review: Review,
    pub repository: String,
    /// `true` si cualquiera puede leer el repositorio; `None` si no se pudo saber.
    pub publico: Option<bool>,
    /// Texto exacto que se enviará.
    pub contenido: IssueCreateInput,
}

/// Contexto de una operación con GitHub, resuelto sin retener la base de datos.
fn repositorio(app: &AppHandle, project: &str) -> CmdResult<(String, String)> {
    let dir = project_path(&*app.state::<AppState>().db.lock().map_err(err)?, project)?;
    let slug = crate::github_pr::repo_slug(std::path::Path::new(&dir))?;
    Ok((dir, slug))
}

async fn en_segundo_plano<T: Send + 'static>(f: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

#[tauri::command]
pub async fn registro_listar(app: AppHandle, project: String) -> CmdResult<Vec<Entrada>> {
    crate::background_db_read(app, move |conn| listar(conn, &project_path(conn, &project)?)).await
}

/// Crea o edita una entrada y devuelve su id.
#[tauri::command]
pub async fn registro_guardar(app: AppHandle, project: String, input: EntradaInput) -> CmdResult<String> {
    en_segundo_plano(move || {
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        let dir = project_path(&conn, &project)?;
        let (id, programada) = guardar(&conn, &dir, input)?;
        let cerrar = por_cerrar(&conn, &dir, destino(&conn, &dir, &id)?)?.is_some();
        drop(conn);
        if let Some(fila) = programada { esperar_y_enviar(&app, fila); }
        if cerrar { al_terminar(&app, &dir, id.clone()); }
        tasks::changed(&app);
        Ok(id)
    }).await
}

/// Convierte la entrada en tarea de Flow si aún no lo es y la deja lista. No abre ninguna sesión.
#[tauri::command]
pub async fn registro_empezar(app: AppHandle, project: String, id: String) -> CmdResult<i64> {
    en_segundo_plano(move || {
        let state = app.state::<AppState>();
        let mut conn = state.db.lock().map_err(err)?;
        let dir = project_path(&conn, &project)?;
        let (task, programada) = empezar(&mut conn, &dir, &id)?;
        drop(conn);
        if let Some(fila) = programada { esperar_y_enviar(&app, fila); }
        tasks::changed(&app);
        Ok(task)
    }).await
}

/// Repite el cierre de la issue de una entrada hecha.
#[tauri::command]
pub async fn registro_issue_cerrar(app: AppHandle, project: String, id: String) -> CmdResult<()> {
    en_segundo_plano(move || {
        let dir = project_path(&*app.state::<AppState>().db.lock().map_err(err)?, &project)?;
        cerrar_issue(&app, &dir, &id)
    }).await
}

fn es_publico(gh: &GhExec<'_>, slug: &str) -> Option<bool> {
    let raw = gh(&["repo", "view", slug, "--json", "visibility"]).ok()?;
    let v: Value = serde_json::from_str(&raw).ok()?;
    v["visibility"].as_str().map(|v| v.eq_ignore_ascii_case("public"))
}

/// `visibilidad` pregunta además a GitHub si el repositorio es público.
#[tauri::command]
pub async fn registro_ajustes(app: AppHandle, project: String, visibilidad: bool) -> CmdResult<Ajustes> {
    en_segundo_plano(move || {
        let (dir, issues_auto, cierre_junto) = {
            let state = app.state::<AppState>();
            let conn = state.db.lock().map_err(err)?;
            let dir = project_path(&conn, &project)?;
            (dir.clone(), automatico(&conn, &dir)?, cierre_junto(&conn, &dir)?)
        };
        let path = std::path::Path::new(&dir);
        let repository = crate::github_pr::repo_slug(path).ok();
        let gh = |args: &[&str]| crate::delivery::api::gh_checked(path, args);
        let publico = repository.as_deref().filter(|_| visibilidad).and_then(|slug| es_publico(&gh, slug));
        Ok(Ajustes { issues_auto, cierre_junto, publico, repository })
    }).await
}

#[tauri::command]
pub async fn registro_ajustes_guardar(app: AppHandle, project: String, issues_auto: bool, cierre_junto: bool) -> CmdResult<()> {
    en_segundo_plano(move || {
        let state = app.state::<AppState>();
        let dir = project_path(&*state.db.lock().map_err(err)?, &project)?;
        if issues_auto { crate::github_pr::repo_slug(std::path::Path::new(&dir))?; }
        let conn = state.db.lock().map_err(err)?;
        for (clave, valor) in [(clave_auto(&dir), issues_auto), (clave_cierre(&dir), cierre_junto)] {
            db::set_setting(&conn, &clave, if valor { "1" } else { "0" }).map_err(err)?;
        }
        Ok(())
    }).await
}

/// Enseña el texto exacto de la issue y prepara su aprobación. No crea nada.
#[tauri::command]
pub async fn registro_issue_revisar(app: AppHandle, project: String, id: String) -> CmdResult<RevisionIssue> {
    en_segundo_plano(move || {
        let state = app.state::<AppState>();
        let (dir, slug) = repositorio(&app, &project)?;
        let gh = |args: &[&str]| crate::delivery::api::gh_checked(std::path::Path::new(&dir), args);
        let (mut input, tipo) = {
            let conn = state.db.lock().map_err(err)?;
            borrador(&conn, &dir, &slug, destino(&conn, &dir, &id)?)?
        };
        if let Some(tipo) = tipo { input.labels = etiquetas(&gh, &slug, &tipo)?; }
        let plan = mutaciones::plan_create(&slug, &input)?;
        let review = mutaciones::review(&state, json!(["registro_issue", dir, id, plan]), mutaciones::describe_create(&plan))?;
        let publico = es_publico(&gh, &slug);
        Ok(RevisionIssue { review, repository: slug, publico, contenido: input })
    }).await
}

/// Crea la issue revisada y la enlaza. El resultado queda en la entrada aunque la app se cierre.
#[tauri::command]
pub async fn registro_issue_crear(app: AppHandle, project: String, id: String, contenido: IssueCreateInput, proof: Proof) -> CmdResult<Vec<Entrada>> {
    en_segundo_plano(move || {
        let state = app.state::<AppState>();
        let (dir, slug) = repositorio(&app, &project)?;
        let gh = |args: &[&str]| crate::delivery::api::gh_checked(std::path::Path::new(&dir), args);
        // La aprobación liga el texto que se enseñó: cualquier diferencia la invalida.
        let plan = mutaciones::plan_create(&slug, &contenido)?;
        state.approvals.consume(json!(["registro_issue", dir, id, plan]), &proof)?;
        let (fila, repite) = {
            let conn = state.db.lock().map_err(err)?;
            reclamar(&conn, &dir, destino(&conn, &dir, &id)?, &slug, &contenido)?
        };
        let resultado = mutaciones::create_waiting(&gh, &plan);
        let conn = state.db.lock().map_err(err)?;
        liquidar(&conn, fila, repite, &resultado)?;
        tasks::changed(&app);
        listar(&conn, &dir)
    }).await
}

/// Deshace una issue programada o descarta un intento fallido.
#[tauri::command]
pub fn registro_issue_cancelar(app: AppHandle, project: String, id: String) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let dir = project_path(&conn, &project)?;
    soltar(&conn, destino(&conn, &dir, &id)?, &["programada", "fallida"])?;
    tasks::changed(&app);
    Ok(())
}

/// Quita el enlace; la issue sigue en GitHub.
#[tauri::command]
pub fn registro_issue_desenlazar(app: AppHandle, project: String, id: String) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().map_err(err)?;
    let dir = project_path(&conn, &project)?;
    soltar(&conn, destino(&conn, &dir, &id)?, &["enlazada", "sin_confirmar"])?;
    tasks::changed(&app);
    Ok(())
}

#[tauri::command]
pub async fn registro_issue_enlazar(app: AppHandle, project: String, id: String, number: u64) -> CmdResult<()> {
    en_segundo_plano(move || {
        let (dir, slug) = repositorio(&app, &project)?;
        let gh = |args: &[&str]| crate::delivery::api::gh_checked(std::path::Path::new(&dir), args);
        let issue = fetch_issue_detail(&gh, &slug, number).map_err(|e| e.user_message())?;
        let state = app.state::<AppState>();
        let conn = state.db.lock().map_err(err)?;
        enlazar(&conn, &dir, destino(&conn, &dir, &id)?, &slug, &issue)?;
        tasks::changed(&app);
        Ok(())
    }).await
}

/// Añade una issue del repositorio al registro y devuelve el id de su entrada.
#[tauri::command]
pub async fn registro_issue_traer(app: AppHandle, project: String, number: u64) -> CmdResult<String> {
    en_segundo_plano(move || {
        let (dir, slug) = repositorio(&app, &project)?;
        let gh = |args: &[&str]| crate::delivery::api::gh_checked(std::path::Path::new(&dir), args);
        let issue = fetch_issue_detail(&gh, &slug, number).map_err(|e| e.user_message())?;
        let id = traer(&*app.state::<AppState>().db.lock().map_err(err)?, &dir, &slug, &issue)?;
        tasks::changed(&app);
        Ok(id)
    }).await
}

/// Actualiza el estado de las issues enlazadas. Devuelve cuántas cambiaron.
#[tauri::command]
pub async fn registro_issues_refrescar(app: AppHandle, project: String) -> CmdResult<usize> {
    en_segundo_plano(move || {
        let (dir, slug) = repositorio(&app, &project)?;
        let listado = crate::delivery::api::gh_checked(std::path::Path::new(&dir),
            &["issue", "list", "--repo", &slug, "--state", "all", "--limit", "200", "--json", "number,state"]).map_err(|e| e.user_message())?;
        let cambiadas = refrescar(&*app.state::<AppState>().db.lock().map_err(err)?, &dir, &slug, &listado)?;
        if cambiadas > 0 { tasks::changed(&app); }
        Ok(cambiadas)
    }).await
}

#[cfg(test)]
#[path = "../tests/tareas_handoff_home/registro_proyecto.rs"]
mod tests;
