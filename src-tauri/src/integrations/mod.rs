//! Frontera común de las integraciones externas (ADR-T05).
//!
//! Este módulo no decide ni autoriza: `admission` y `automation` son la única autoridad.
//! Cada integración implementa `ExternalCapability` en su propio archivo y ocupa su línea
//! en `registry` y, si necesita tablas, en `migrations::run`.
// El contrato se publica antes que sus consumidores (H4.1-H4.6); retirar al integrar H4.
#![allow(dead_code)]

pub mod http;
pub mod migrations;
pub mod secrets;

use std::sync::Mutex;

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use crate::{err, CmdResult};

/// Acceso al perfil. La base solo se presta durante el cierre de `db`: nunca hagas red,
/// Git ni subprocesos dentro (ADR-T06).
pub struct Context<'a> {
    db: &'a Mutex<Connection>,
    /// `None` en pruebas y sin ventana.
    pub app: Option<&'a tauri::AppHandle>,
}

impl<'a> Context<'a> {
    pub fn new(db: &'a Mutex<Connection>, app: Option<&'a tauri::AppHandle>) -> Self {
        Self { db, app }
    }

    pub fn db<T>(&self, f: impl FnOnce(&mut Connection) -> CmdResult<T>) -> CmdResult<T> {
        let mut conn = self.db.lock().map_err(err)?;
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
    /// `<integración>.<verbo>`, por ejemplo `dokploy.deploy_staging`.
    pub id: &'static str,
    pub effect: Effect,
    /// Exige una aprobación humana de un solo uso además de la admisión.
    pub needs_approval: bool,
}

/// Petición ya admitida y reservada. `idempotency_key` es estable entre reanudaciones.
#[derive(Clone, Copy, Debug)]
pub struct Invocation<'a> {
    pub operation: &'a str,
    pub project: &'a str,
    pub encargo_id: i64,
    pub target: &'a str,
    pub head_sha: Option<&'a str>,
    pub idempotency_key: &'a str,
    pub input: &'a Value,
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
    /// `github`, `dokploy` o `cloudflare`.
    fn id(&self) -> &'static str;

    /// Comprobación de solo lectura y acotada en el tiempo.
    fn health_check(&self, ctx: &Context) -> Health;

    fn capabilities(&self) -> &'static [Operation];

    /// Kill-switch (AU-05): detiene lo que esté en marcha e invalida permisos y leases.
    /// Debe ser idempotente, no hacer mutaciones remotas y no borrar credenciales.
    fn revoke_and_stop(&self, ctx: &Context, reason: &str) -> CmdResult<StopReport>;

    /// Evidencia de la puerta de seguridad superada (por ejemplo, `docs/transformacion/h4/dokploy.md`).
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
        None,
        // H4.2 remote
        None,
        // H4.3 browser_qa
        None,
        // H4.4 github
        None,
        // H4.5 dokploy
        Some(&crate::dokploy::CAPABILITY),
        // H4.6 cloudflare
        Some(&crate::cloudflare::CAPABILITY),
    ];
    slots.into_iter().flatten()
}
