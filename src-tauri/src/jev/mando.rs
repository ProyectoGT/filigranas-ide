//! Comandos de control de Jev para Ajustes › Agentes y Equipo (OA §11.4, §12).
//! Solo acciones explícitas del usuario: modo por proyecto, fijaciones, ver,
//! olvidar, congelar y exportar lo aprendido, y vista previa del plan.
//!
//! `lib.rs` es del agente 1: el registro en `generate_handler!` está pedido en
//! `OA_H3_EVIDENCIAS_G-OA3.md` (traspaso T-1). Hasta entonces no son alcanzables.
#![allow(dead_code)]
use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};

use super::fijaciones::{self, Fijacion};
use super::ledger::{self, Olvido};
use super::orquestacion::{self, T1, T1_CONGELADO};
use super::planner::{self, Intencion, Plan};
use crate::{background_db_read, err, workspace::project_path, AppState, CmdResult};

#[derive(Serialize)]
pub struct EstadoOrquestacion { pub modo: &'static str, pub t1: bool, pub t1_congelado: bool, pub exploracion_autorizada: bool }

#[tauri::command]
pub async fn jev_orquestacion_estado(app: AppHandle, project: String) -> CmdResult<EstadoOrquestacion> {
    background_db_read(app, move |conn| {
        let p = project_path(conn, &project)?;
        let on = |k: &str| crate::db::get_setting(conn, k).ok().flatten().is_some_and(|v| v == "1");
        let exploracion = fijaciones::cargar(conn, &p, None, None).map_err(err)?.exploracion(crate::runs::now() / 1000);
        Ok(EstadoOrquestacion { modo: orquestacion::modo(conn, &p).as_str(), t1: on(T1), t1_congelado: on(&format!("{T1_CONGELADO}:{p}")),
            exploracion_autorizada: exploracion })
    }).await
}

/// `off`, `sombra` u `on` para un proyecto. Nunca global.
#[tauri::command]
pub fn jev_orquestacion_fijar(state: State<AppState>, project: String, modo: String) -> CmdResult<()> {
    let conn = state.db.lock().map_err(err)?;
    let p = project_path(&conn, &project)?;
    orquestacion::fijar_modo(&conn, &p, &modo)
}

#[tauri::command]
pub async fn jev_fijaciones_listar(app: AppHandle, project: String) -> CmdResult<Vec<Fijacion>> {
    background_db_read(app, move |conn| {
        let p = project_path(conn, &project)?;
        Ok(fijaciones::cargar(conn, &p, None, None).map_err(err)?.0)
    }).await
}

#[tauri::command]
pub fn jev_fijacion_crear(state: State<AppState>, project: String, mut fijacion: Fijacion) -> CmdResult<String> {
    let conn = state.db.lock().map_err(err)?;
    let p = project_path(&conn, &project)?;
    if fijacion.scope_kind == "project" { fijacion.scope_key = p; }
    fijaciones::fijar(&conn, &fijacion)
}

#[tauri::command]
pub fn jev_fijacion_levantar(state: State<AppState>, pin_id: String) -> CmdResult<bool> {
    let conn = state.db.lock().map_err(err)?;
    fijaciones::levantar(&conn, &pin_id).map_err(err)
}

#[tauri::command]
pub async fn jev_aprendizaje_exportar(app: AppHandle, project: Option<String>) -> CmdResult<Value> {
    background_db_read(app, move |conn| {
        let p = project.map(|p| project_path(conn, &p)).transpose()?;
        ledger::exportar(conn, p.as_deref()).map_err(err)
    }).await
}

#[tauri::command]
pub fn jev_aprendizaje_olvidar(state: State<AppState>, olvido: Olvido) -> CmdResult<usize> {
    let conn = state.db.lock().map_err(err)?;
    let olvido = match olvido {
        Olvido::Celda { project, receta, rol } => Olvido::Celda { project: project_path(&conn, &project)?, receta, rol },
        Olvido::Proyecto { project } => Olvido::Proyecto { project: project_path(&conn, &project)? },
        Olvido::Todo => Olvido::Todo,
    };
    ledger::olvidar(&conn, &olvido).map_err(err)
}

/// Congela T1 en un proyecto (T1 pasa a observar) o lo descongela.
#[tauri::command]
pub fn jev_aprendizaje_congelar(state: State<AppState>, project: String, congelar: bool) -> CmdResult<()> {
    let conn = state.db.lock().map_err(err)?;
    let p = project_path(&conn, &project)?;
    conn.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![format!("{T1_CONGELADO}:{p}"), if congelar { "1" } else { "0" }]).map(|_| ()).map_err(err)
}

/// Vista previa del plan T0 de una intención, sin registrar nada (para «¿Por qué?»).
#[tauri::command]
pub async fn jev_plan_previsualizar(app: AppHandle, project: String, objetivo: String, tipo: Option<String>) -> CmdResult<Plan> {
    background_db_read(app, move |conn| {
        let p = project_path(conn, &project)?;
        let tipo = tipo.or_else(|| crate::capabilities::classify(&objetivo).map(|(k, _)| k.to_string()));
        let i = Intencion { rutas: orquestacion::rutas(conn, -1, &objetivo), pregunta: orquestacion::es_pregunta(&objetivo),
            tipo, objetivo, ..Default::default() };
        let huella = crate::huella::de(std::path::Path::new(&p));
        Ok(planner::planificar(&i, &orquestacion::entorno_de(conn, &p, "codex", &huella.lista()), &|_, _, _| None))
    }).await
}
