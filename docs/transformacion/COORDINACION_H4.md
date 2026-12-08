# Coordinación H4 · Integraciones

Base: `origin/main @ a83bb8a`. Integración: `sesion/transformacion-h4`. Para H4 este flujo sustituye al de `fix/lote-correcciones` de `AGENTS.md`, rama que ya no existe en el remoto.

## Sesiones y propiedad

| Sesión | Rama (PR hacia `sesion/transformacion-h4`) | Archivos propios |
|---|---|---|
| H4.0 Base, Jev e integración | `sesion/transformacion-h4` (PR candidata hacia `main`) | `integrations/{mod,http,secrets,migrations}.rs`, `db.rs`, `admission.rs`, `automation.rs`, `capabilities.rs`, `jev/*`, matriz de trazabilidad |
| H4.1 Docker Sandboxes | `sesion/h4-sandboxes` | `sandbox.rs`, `containers.rs`, `isolate.rs` |
| H4.2 Remote | `sesion/h4-remote` | `remote_pairing.rs`, `runtime_projection.rs`, daemon |
| H4.3 Browser QA | `sesion/h4-browser-qa` | `browser.rs`, `qa_policy.rs` |
| H4.4 GitHub y CI | `sesion/h4-github-ci` | `github*.rs`, `pr.rs`, `larry.rs`, `delivery_auto.rs`, `post_merge.rs`, `health.rs` |
| H4.5 Coolify | `sesion/h4-coolify` | `coolify.rs` |
| H4.6 Cloudflare | `sesion/h4-cloudflare` | `cloudflare.rs` |

Las rutas Rust son relativas a `src-tauri/src/`. Contraluz VI (PR #148) conserva `src/app/**` y `src/styles/**`: H4 no los toca hasta que esa PR termine.

## Consolidación (decisión del usuario, 2026-12-08)

El usuario encarga la consolidación integral de H4 e incorpora Studio y la interfaz de control. Este apartado prevalece sobre la tabla anterior.

| Sesión | Rama | Archivos propios |
|---|---|---|
| H4.7 Auditoría e integración | `sesion/transformacion-h4` (única que escribe en ella) | Los de H4.0: `integrations/*`, `db.rs`, `admission.rs`, `automation.rs`, `capabilities.rs`, `jev/*`; `H4_DOCUMENTO_MAESTRO.md` y matriz |
| H4.8 Studio | `sesion/h4-studio` | `design.rs`, `design_components.rs`, `studio_artifacts.rs`, `designCanvasModel.ts` |
| H4.9 Interfaz de control | `sesion/h4-control-ui` | Archivos nuevos en `src/app/control/`; montaje mínimo en `App.tsx`, `Rail.tsx` o `Titlebar.tsx` |
| H4.10 Certificación y migración v8 | `sesion/h4-certificacion` | `docs/transformacion/h4/CERTIFICACION_REAL.md`, `docs/transformacion/h4/migracion-v8.md`, pruebas nuevas de migración |

- H4.0 queda como consulta y deja de escribir. H4.1 a H4.6 conservan sus archivos.
- Los demás archivos de `src/app/**` y `src/styles/**` siguen reservados a Contraluz (PR #148).
- H4.7 puede integrar en `sesion/transformacion-h4` cada PR auditada y con CI verde. Nadie fusiona en `main`.
- Orden previsto, que H4.7 ajusta según dependencias: #149 Coolify, #150 GitHub, #151 Remote, Cloudflare (después de Coolify), Sandboxes, Browser QA, Studio, Interfaz, Certificación.
- Los procesos se cierran por PID propio, nunca por nombre: los binarios de prueba se llaman igual en todos los worktrees.

## Archivos compartidos

- `integrations/`: H4.0 publica primero en la rama de integración el contrato `ExternalCapability` (`health_check`, `capabilities`, `revoke_and_stop`), el cliente HTTP (reqwest + rustls, anti-SSRF con DNS fijado, sin redirecciones, respuesta acotada) y los secretos en el llavero del sistema. Las demás sesiones lo incorporan con `git merge origin/sesion/transformacion-h4`; no crean otro.
- SQLite: solo H4.0 cambia `SCHEMA_VERSION` (7 → 8). Cada módulo que necesite tablas expone `migrate_h4(&Connection)`, aditiva e idempotente, y añade una sola línea en `integrations/migrations.rs`.
- `lib.rs`, `ipc.ts`, `mock.ts`, `Cargo.toml`: solo añadidos mínimos y agrupados por integración, sin reformatear ni reordenar.
- Un cambio necesario en un archivo ajeno se pide a su propietario y se anota abajo.

## Reglas comunes

- `admission` y `automation` (reservas, presupuesto, kill-switch) son la única autoridad. Jev sigue desactivado por defecto.
- Un efecto externo de resultado incierto se reconcilia consultando el destino; nunca se repite automáticamente.
- Cada sesión anota sus evidencias en `docs/transformacion/h4/<integración>.md`, separando implementado, probado automáticamente y comprobado en infraestructura real.

## Estado conocido del host Windows (2026-12-08)

`sbx` no está instalado y Docker Desktop está parado.

## Tareas pendientes de Bilal

### Coolify: entorno de staging y prueba real

El código está en la PR #149, probado solo contra un servidor simulado. Sin esta prueba no se puede cerrar `G-H4`.

- [ ] Disponer de una instancia Coolify accesible por HTTPS con certificado válido.
- [ ] Crear en ella un proyecto de ensayo con una aplicación de prueba, separado de producción y sin datos reales.
- [ ] Generar una API key para esa instancia y guardarla desde Filigranas en el llavero. No va en Git, en PR ni en chats.
- [ ] Ejecutar `T67`–`T74`: despliegue, health check, logs, variables de entorno y rollback.
- [ ] Anotar los resultados en `docs/transformacion/h4/coolify.md`.

## Acuerdos y peticiones


### Base común publicada por H4.0 (fase 1)

Todo está en `src-tauri/src/integrations/`. Pruebas en memoria: `secrets` no toca el llavero en `cargo test`.

```rust
// mod.rs: implementa el trait en tu módulo y expón `pub static CAPABILITY: …`.
trait ExternalCapability: Sync {
    fn id(&self) -> &'static str; // sandbox | remote | browser_qa | github | coolify | cloudflare
    fn health_check(&self, ctx: &Context) -> Health;              // Ready | NotConfigured | Unavailable
    fn capabilities(&self) -> &'static [Operation];               // { id: "<integración>.<verbo>", effect: Read|Mutation, needs_approval }
    fn revoke_and_stop(&self, ctx: &Context, reason: &str) -> CmdResult<StopReport>;
    fn execute(&self, ctx: &Context, call: &Invocation) -> Outcome;   // opcional
    fn reconcile(&self, ctx: &Context, call: &Invocation) -> Outcome; // opcional; consulta, nunca muta
}
// Outcome: Succeeded(Value) | Running(Value) | Failed(String) | Uncertain(String)
// Context::db(|conn| …): préstamo corto; nunca red, Git ni subprocesos dentro.

// http.rs
http::send(&Policy, Request) -> Result<Response, HttpError>       // HttpError: Blocked | NotSent | Uncertain
Policy::public(&["api.cloudflare.com"]) / Policy::self_hosted()   // campos públicos: timeout, max_response…
Request::get(url) / post(url) / new(Method::PUT, url) .bearer(&secret) .secret_header("x-api-key", &secret) .header(..) .json(&v) .body(tipo, bytes)
Response { status, headers, body } .verdict() -> Accepted | Rejected | Uncertain, .json(), .header("retry-after")
http::pinned_addresses(url, &Policy) -> Result<Vec<SocketAddr>, HttpError> // conexión propia sin segunda resolución
http::validate_url(url, &Policy)                                  // al guardar un vínculo

// secrets.rs: elemento «Filigranas IDE/<integración>/<nombre>» del llavero
secrets::{read(integración, nombre) -> Option<Secret>, save(.., &Secret), delete(..)}
Secret::new(&str) -> CmdResult<Secret>                            // ASCII visible, máx. 1280; Debug redactado
```

- Registro: sustituye el `None` de tu línea en `integrations::registry` por `Some(&crate::<módulo>::CAPABILITY)`.
- Esquema v8: añade `crate::<módulo>::migrate_h4(conn)?;` bajo tu comentario en `migrations::run`. Un perfil de pruebas que ya esté en v8 no vuelve a ejecutar los pasos: bórralo al incorporar columnas nuevas.
- Operaciones que espera el recorrido de entrega: `sandbox.create`, `browser_qa.run`, `github.ci`, `coolify.deploy_staging`, `cloudflare.apply_dns` y `cloudflare.verify`.
- Comprobar el hostname público de un despliegue (DNS, HTTPS): `Policy::public(&[])` admite cualquier host, con IP validada y fijada, TLS estricto y sin direcciones privadas, loopback ni metadatos.
- Los secretos van por destino: `secrets::read("cloudflare", connection_id)`.
- `reconcile` devuelve `Failed` solo si el destino confirma que el efecto no existe ni puede aparecer después; ante la duda, `Uncertain`.
- Una mutación con `HttpError::Uncertain` o `Verdict::Uncertain` devuelve `Outcome::Uncertain`; `Blocked` y `NotSent` devuelven `Outcome::Failed`.

### Una sola reserva por efecto externo

- Entrada por Jev o el recorrido (`execute`): reserva el dispatcher y pasa `Invocation::action_id`. El módulo no llama a `reserve_action` ni a `reconcile_action`. Antes del efecto ejecuta `ctx.db(|conn| call.check_reservation(conn))?`, que exige la acción en curso con el mismo proyecto, encargo, operación, destino, SHA y datos (`input`, donde va el id del plan), sin pausa, cancelación ni revocación. Si falla, devuelve `Outcome::Failed`.
- Entrada manual por IPC: el módulo reserva con `automation::reserve_action`.
- Quien reserva, reconcilia. Se aplica a las seis integraciones; QA y sandbox solo si su ejecución reserva en `automation`.

### Sandbox y lanzamiento (H4.0 ↔ H4.1)

- `sandbox::bind_runtime(conn, runtime_id, project, task_id, session_id) -> CmdResult<()>`.
- `sandbox::verified_runtime(conn, project, task_id, session_id) -> CmdResult<VerifiedSandboxRuntime>`: solo SQLite; exige una comprobación viva de 30 s como máximo.
- `sandbox::probe_runtime(&VerifiedSandboxRuntime) -> CmdResult<()>`: `sbx` vivo, sin `Connection`.
- `VerifiedSandboxRuntime { runtime_id, workspace_id, guest_checkout, base_sha }`. Los IDs son `tasks.id` y `sessions.id`.
- H4.0 cierra el lanzamiento en el host de los encargos `isolation_mode = 'sandbox'` (`sandbox_requerido`). Siguen bloqueados mientras no haya transporte de proveedor dentro de `sbx`.
