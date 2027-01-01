//! Frontera común de las integraciones externas (ADR-T05).
//!
//! Este módulo no decide ni autoriza: `admission` y `automation` son la única autoridad.
//! Cada integración implementa `ExternalCapability` en su propio archivo y ocupa su línea
//! en `registry` y, si necesita tablas, en `migrations::run`.
// El contrato se publica antes que sus consumidores (H4.1-H4.6); retirar al integrar H4.
#![allow(dead_code)]

pub mod http;
pub mod legacy_credentials;
pub mod migrations;
pub mod operations;
pub mod secrets;

use std::sync::{Mutex, RwLockReadGuard};
use std::time::{Duration, Instant};

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use crate::{err, CmdResult};

/// Acceso al perfil. La base solo se presta durante el cierre de `db`: nunca hagas red,
/// Git ni subprocesos dentro (ADR-T06).
pub struct Context<'a> {
    db: &'a Mutex<Connection>,
    stop: Option<StopFence<'a>>,
    /// `None` en pruebas y sin ventana.
    pub app: Option<&'a tauri::AppHandle>,
}

struct StopFence<'a> {
    deadline: Instant,
    halt: Option<(&'a crate::automation::DispatchGate, u64)>,
}

impl<'a> Context<'a> {
    pub fn new(db: &'a Mutex<Connection>, app: Option<&'a tauri::AppHandle>) -> Self {
        Self { db, app, stop: None }
    }

    pub(crate) fn stopping(
        mut self, deadline: Instant, halt: Option<(&'a crate::automation::DispatchGate, u64)>,
    ) -> Self {
        self.stop = Some(StopFence { deadline, halt });
        self
    }

    fn stop_wire(&self) -> CmdResult<Option<RwLockReadGuard<'_, ()>>> {
        let Some(stop) = &self.stop else { return Ok(None); };
        self.stop_time_left()?;
        stop.halt.map(|(gate, generation)| gate.enter_stop_effect(generation, stop.deadline)).transpose()
    }

    fn ensure_stop(&self, conn: &Connection) -> CmdResult<()> {
        self.stop_time_left()?;
        if self.stop.as_ref().is_some_and(|stop| stop.halt.is_some()) && !crate::automation::is_halted(conn)? {
            return Err("la integración ya puede reanudarse".into());
        }
        Ok(())
    }

    pub(crate) fn stop_time_left(&self) -> CmdResult<Option<Duration>> {
        let Some(stop) = &self.stop else { return Ok(None); };
        let left = stop.deadline.saturating_duration_since(Instant::now());
        if left.is_zero() { return Err("ha vencido la orden de detener la integración".into()); }
        Ok(Some(left))
    }

    pub(crate) fn stop_effect<T>(&self, effect: impl FnOnce() -> CmdResult<T>) -> CmdResult<T> {
        let _wire = self.stop_wire()?;
        if let Some(stop) = &self.stop {
            let conn = crate::automation::lock_until(stop.deadline, || self.db.try_lock(), "la base de datos está ocupada")?;
            self.ensure_stop(&conn)?;
        }
        effect()
    }

    pub fn db<T>(&self, f: impl FnOnce(&mut Connection) -> CmdResult<T>) -> CmdResult<T> {
        let _wire = self.stop_wire()?;
        let mut conn = match &self.stop {
            Some(stop) => crate::automation::lock_until(stop.deadline, || self.db.try_lock(), "la base de datos está ocupada")?,
            None => self.db.lock().map_err(err)?,
        };
        self.ensure_stop(&conn)?;
        f(&mut conn)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HealthState {
    /// Comprobada ahora contra el destino o runtime real.
    Ready,
    /// Falta vínculo, credencial o software.
    NotConfigured,
    /// Configurada, pero el destino no responde o rechaza la credencial.
    Unavailable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Health {
    pub state: HealthState,
    /// Motivo legible, sin secretos ni URL con consulta.
    pub detail: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Effect {
    /// Solo consulta: se puede repetir.
    Read,
    /// Modifica un destino: exige reserva en `automation` y nunca se repite a ciegas.
    Mutation,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Operation {
    /// `<integración>.<verbo>`, por ejemplo `coolify.deploy_staging`.
    pub id: &'static str,
    pub effect: Effect,
    /// Exige una aprobación humana de un solo uso además de la admisión.
    pub needs_approval: bool,
}

/// Petición ya admitida y reservada. `idempotency_key` es estable entre reanudaciones.
#[derive(Clone, Copy, Debug)]
pub struct Invocation<'a> {
    /// Reserva ya tomada en `automation_actions`. El módulo no reserva otra ni la reconcilia.
    pub action_id: i64,
    pub operation: &'a str,
    pub project: &'a str,
    pub encargo_id: i64,
    pub target: &'a str,
    pub head_sha: Option<&'a str>,
    pub idempotency_key: &'a str,
    pub input: &'a Value,
}

impl Invocation<'_> {
    /// Llámalo en `execute`, en el último préstamo de la base antes del efecto externo. Falla si
    /// la reserva ya no está en curso, no es exactamente esta petición, o hubo pausa, cancelación
    /// o revocación; entonces devuelve `Outcome::Failed` sin tocar el destino.
    pub fn check_reservation(&self, conn: &Connection) -> CmdResult<()> {
        if crate::automation::is_global_paused(conn)? {
            return Err("automation_global_paused: las automatizaciones del perfil están pausadas".into());
        }
        let provider = self.operation.split('.').next().unwrap_or_default();
        let valid: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM automation_actions a JOIN automation_roots r ON r.root_id = a.root_id
                 WHERE a.id = ?1 AND a.status = 'running' AND r.status = 'active' AND r.project = ?2
                   AND a.encargo_id = ?3 AND a.operation = ?4 AND a.provider = ?5 AND a.target_key = ?6
                   AND a.head_sha IS ?7 AND a.idempotency_key = ?8 AND a.intent_json = ?9
                   AND NOT EXISTS(SELECT 1 FROM automation_revocations v
                     WHERE (v.scope_kind = 'provider' AND v.scope_value = a.provider)
                        OR (v.scope_kind = 'target' AND v.scope_value = a.target_key)))",
                rusqlite::params![
                    self.action_id, self.project, self.encargo_id, self.operation, provider, self.target,
                    self.head_sha, self.idempotency_key, self.input.to_string()
                ],
                |r| r.get(0),
            )
            .map_err(err)?;
        if valid { Ok(()) } else { Err("integration_reservation_invalid: la reserva no está activa o no coincide con la operación".into()) }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    /// Confirmado por el destino. La evidencia no contiene secretos.
    Succeeded(Value),
    /// Aceptado y en curso (CI, despliegue). Se consulta con `reconcile`.
    Running(Value),
    /// Seguro que no hubo efecto o el destino lo rechazó.
    Failed(String),
    /// Puede haber tenido efecto. Solo `reconcile` puede resolverlo.
    Uncertain(String),
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct StopReport {
    /// Trabajos, procesos, leases o permisos detenidos.
    pub stopped: usize,
    /// Efectos ya enviados que no se pueden retirar y quedan por reconciliar.
    pub uncertain: usize,
}

pub trait ExternalCapability: Sync {
    /// Coincide con `provider` en `automation_actions`: `sandbox`, `remote`, `browser_qa`,
    /// `github`, `coolify` o `cloudflare`.
    fn id(&self) -> &'static str;

    /// Comprobación de solo lectura y acotada en el tiempo.
    fn health_check(&self, ctx: &Context) -> Health;

    fn capabilities(&self) -> &'static [Operation];

    /// Kill-switch (AU-05): detiene lo que esté en marcha e invalida permisos y leases.
    /// Debe ser idempotente, no hacer mutaciones remotas y no borrar credenciales.
    fn revoke_and_stop(&self, ctx: &Context, reason: &str) -> CmdResult<StopReport>;

    /// Evidencia de la puerta de seguridad superada (por ejemplo, `docs/transformacion/h4/coolify.md`).
    /// `None` mantiene la capacidad deshabilitada para Jev; solo H4.0 lo cambia al integrar.
    fn jev_gate(&self) -> Option<&'static str> {
        None
    }

    /// Ejecuta una operación declarada. Solo la invoca la orquestación tras reservar.
    fn execute(&self, _ctx: &Context, call: &Invocation) -> Outcome {
        Outcome::Failed(format!("integration_operation_unavailable: {}", call.operation))
    }

    /// Consulta el destino, sin mutarlo, para resolver `Running` o `Uncertain`.
    fn reconcile(&self, _ctx: &Context, call: &Invocation) -> Outcome {
        Outcome::Uncertain(format!("integration_reconcile_unavailable: {}", call.operation))
    }
}

/// Sustituye `None` por `Some(&crate::<módulo>::CAPABILITY)` solo en la línea de tu integración.
pub fn registry() -> impl Iterator<Item = &'static dyn ExternalCapability> {
    let slots: [Option<&'static dyn ExternalCapability>; 6] = [
        // H4.1 sandbox
        Some(&crate::sandbox::CAPABILITY),
        // H4.2 remote
        Some(&crate::remote_app::CAPABILITY),
        // H4.3 browser_qa
        Some(&crate::browser::qa_runtime::CAPABILITY),
        // H4.4 github
        Some(&crate::delivery::CAPABILITY),
        // H4.5 coolify
        Some(&crate::coolify::CAPABILITY),
        // H4.6 cloudflare
        Some(&crate::cloudflare::CAPABILITY),
    ];
    slots.into_iter().flatten()
}
