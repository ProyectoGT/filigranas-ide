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
| H4.5 Dokploy | `sesion/h4-dokploy` | `dokploy.rs` |
| H4.6 Cloudflare | `sesion/h4-cloudflare` | `cloudflare.rs` |

Las rutas Rust son relativas a `src-tauri/src/`. Contraluz VI (PR #148) conserva `src/app/**` y `src/styles/**`: H4 no los toca hasta que esa PR termine.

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

## Fuera del encargo

Studio (`HALL-143`, `HALL-158`) figura en `G-H4` del Plan Maestro, pero no entre las seis integraciones encargadas. Queda pendiente y `G-H4` no puede declararse superado sin él.

## Acuerdos y peticiones

