# H1 — Consolidación del Núcleo y Sub-gate `G-OA1` (Evidencias Incrementos 1–3)

- **Rama de trabajo:** `sesion/transformacion-h1` (worktree independiente `../filigranas-ide-worktrees/transformacion-h1`)
- **Base:** `origin/main` tras fusión de PR #137 (`8797ab1`), PR #138 Incremento 1 (`66ea54a`) y PR #139 (Dokploy DNS SSRF)
- **Coordinación Agente 1 ↔ Agente 2:** Acuerdo formal registrado en [`COORDINACION_ORQUESTACION_PLAN_MAESTRO.md`](./COORDINACION_ORQUESTACION_PLAN_MAESTRO.md) (5 peticiones de §6 respondidas, C1–C6 resueltos en el Plan Maestro, `SCHEMA_VERSION = 6` reconciliado con OA §3 y base común fijada).
- **Estado de Gates:** **En curso (`G-H1` núcleo consolidado; esperando entrega verificada `OA-H1.0..H1.4` de Agente 2 para `G-OA1` y revisión independiente final antes de fusionar H1 o iniciar H2).**

---

## 1. Cambios Verificados en este Incremento de H1

| Hallazgo / OA | Módulo(s) | Cambio Implementado | Prueba / Evidencia |
| :--- | :--- | :--- | :--- |
| **`HALL-056` (cierre DNS)** | `src-tauri/src/dokploy.rs` | Resolución DNS previa (`ToSocketAddrs`), validación de todas las IPs resueltas y pinning `--resolve host:port:ip` en `curl` contra *DNS rebinding* (cherry-pick `911808e`). | `dokploy::tests::h0_rejects_ssrf_plaintext_remote_http_flag_injection_and_bad_app_id` (PASS) |
| **`HALL-029`** | `src-tauri/src/isolate.rs` | `session_integrate` y `session_integrate_merging` liberan `Mutex<Connection>` antes de invocar subprocesos `git`. | `cargo test` + `cargo clippy -D warnings` (PASS) |
| **`HALL-031` (parcial)** | `src-tauri/src/pty.rs`, `src-tauri/src/lib.rs` | Añadido `Ptys::shutdown()` invocado en `RunEvent::Exit` junto a `services` y `acp`. | `cargo test` (PASS) |
| **`HALL-036` + `OA-04`/`OA-17`** | `src-tauri/src/db.rs` | Migración atómica `SCHEMA_VERSION = 5` (con backup `pre-v5` `0o600`): crea `jev_decisions`, `context_manifests` e índices en `tasks(project, status)`, `task_runs(session_id, ended_ms)` y `work_sessions(project, state)` con compatibilidad v1→v5. | `db::host_tests::h0_v3_to_v4_migration_creates_0600_backup_restores_and_is_idempotent` + `project_identity::tests::*` (PASS) |
| **`HALL-094` (`OA-H1.1`)** | `src-tauri/src/routing.rs` | Selección por familias reales del catálogo (`mini`/`nano`/`haiku`/`flash`, `codex`/`gpt-5`/`sonnet`, `pro`/`max`/`opus`) sin depender de modelos ficticios (`gpt-6-luna`). | `routing::tests::explicit_requests_and_unknown_catalogs_remain_honest` (PASS) |
| **`HALL-096` (`OA-T07`)** | `src-tauri/src/skills.rs` | `xcode` deja de asignarse por defecto a proyectos no-Apple (`default_assignment` → `false`, activable por proyecto/rol). | `skills::tests::default_matrix_keeps_technical_methods_away_from_the_pm` + `methods_inline_skill_bodies_with_resolved_references` (PASS) |
| **`HALL-098` (`OA-T08`)** | `src-tauri/src/capabilities.rs` | Clasificación de palabras clave con ventana de negación de 4 palabras (`no`, `sin`, `nunca`, `without`, etc.). | `routing::tests::explicit_requests_and_unknown_catalogs_remain_honest` (`OA-T08`: `"No hagas un modelo de amenazas todavía; corrige el bug del login"` → `correccion`, PASS) |
| **`HALL-101`** | `src-tauri/src/brain.rs` | `decide_inference` fija `draft.share = true` al aprobar una inferencia (alineando backend y UI). | `brain::tests::pending_inferences_are_private_and_can_be_decided_once_in_their_project` (PASS) |
| **`HALL-004`** | `src/puente/v13.ts`, `src/puente/actividad.ts` | Corregidos los 4 bugs activos por `S: any` (ID de sesión en `steer`, extracción de `parts` en compactación, permiso activo en handoff y `ses.project ?? ses.proj`). | `pnpm build` + `pnpm test` (166/166 PASS) |
| **`HALL-005`** | `src/puente/terminales.ts` | `closeTerm` fija `v.abierto = false` y llama a `clearInterval` eliminando la fuga de timers al cerrar terminales. | `pnpm build` + `pnpm test` (PASS) |
| **`HALL-112`** | `src/puente/contraluz6.css`, `src/contraluz/evolucion2.css` | `.th-dark:not(.ms):not(.th-prev)` corrige la colisión CSS que rompía la tarjeta «Grafito» en Ajustes. | `pnpm build` (PASS) |
| **`HALL-117`** | `src/puente/focus.ts`, `public/contraluz/especimen.js` | Guard de atajos globales frente a `e.isComposing`, `.monaco-editor` y `.xterm`. | `pnpm build` + `pnpm test` (PASS) |
| **`HALL-030` (Pool WAL R/W + Async IPC)** | `src-tauri/src/db.rs`, `lib.rs`, `brain.rs`, `brain_links.rs`, `claude.rs`, `tasks.rs`, `home.rs`, `capabilities.rs`, `codex.rs` | Añadido `DbReadPool` sobre WAL (`query_only=ON`, `busy_timeout=5000`) y helper `background_db_read`; migradas 14 lecturas IPC frecuentes (`brain_*`, `tasks_*`, `home_*`, `session_list`, `usage_for_runs`, lookup de sesión en `codex`) fuera del `Mutex<Connection>` escritor. | `db::host_tests::h0_v3_to_v4_migration_*` (4 hilos concurrentes) + `cargo test` (421/421 PASS) |
| **`HALL-031` (Cierre completo en `Exit`)** | `src-tauri/src/lib.rs`, `claude.rs`, `codex.rs`, `cli.rs`, `github_login.rs`, `remote_pairing.rs` | `RunEvent::Exit` detiene ordenadamente watchers, `github_login`, `services`, `acp`, `ptys`, `claude`, `codex` y `RemoteRuntime`; `cli::finish_child` usa `taskkill /F /T /PID` en Windows y evita `kill` tras salida limpia. | `cargo test` + `cargo clippy -D warnings` (PASS) |
| **`HALL-036` + `OA-NF-11` (SQLite v6 OA §3)** | `src-tauri/src/db.rs` | Elevado a `SCHEMA_VERSION = 6` (tras fusión de v5 preliminar en `66ea54a`): migración atómica idempotente `v4/v5 -> v6` con `jev_decisions`, `context_manifests`, `jev_pins`, `brain_entries.regla`, `sessions.role_v2`, `sessions.especializacion`, índices y prueba de rollback atómico por fallo inyectado. | `db::host_tests::h1_oa_nf11_v5_to_v6_populated_upgrade_and_atomic_rollback_on_failure` (PASS) |
| **Guard subsesión (`autoapprove.rs`)** | `src-tauri/src/autoapprove.rs`, `claude.rs`, `codex.rs`, `acp.rs` | `evaluate_for_session` + `is_subsession_git_mutation` cableados en los 3 adaptadores (Claude, Codex, ACP) para denegar `git commit/push/merge/rebase/cherry-pick/reset --hard` en subsesiones delegadas (Petición #4 de Agente 2). | `autoapprove::tests::*` + `cargo test` (PASS) |
| **`HALL-101` (`share` explícito)** | `src-tauri/src/brain.rs`, `src/ipc.ts`, `src/puente/brain.ts` | `brain_decide_inference` acepta `share: Option<bool>`, preservando la preferencia explícita del usuario (`Some(false)` mantiene privada; `Some(true)` comparte; `None` conserva `draft.share`). | `brain::tests::pending_inferences_are_private_and_can_be_decided_once_in_their_project` (PASS) |
| **`HALL-039` + `HALL-051` + Limpieza IPC** | `src-tauri/src/diag.rs`, `lib.rs`, `providers.rs`, `window.rs` | Añadido módulo `diag.rs` (trazas JSON estructuradas en `Exit` y migraciones) + `AppError` base; retirados comandos IPC huérfanos con 0 consumidores (`provider_catalog`, `window_backdrop`). | `diag::tests::level_names_are_stable` + `cargo clippy -D warnings` (0 warnings) |

---

## 2. Verificación Ejecutada en `sesion/transformacion-h1`

- `pnpm build`: **PASS** (140 módulos en 158 ms)
- `pnpm test`: **PASS** (166/166)
- `cargo test --locked --offline`: **PASS** (421 passed, 0 failed, 21 ignored + 1 ignored en `updater_download.rs`)
- `cargo clippy --locked --offline --all-targets -- -D warnings`: **PASS** (0 warnings)

---

## 3. Pendiente para Cerrar Completamente `G-H1` y `G-OA1`

1. **Integración de `OA-H1.0..H1.4` (Agente 2 — `sesion/orquestacion-agentica`):** Revisión e integración del banco de 24 encargos (`OA-H1.0`), `jev::planner` T0 + `jev_decisions` (`OA-H1.1`), huella tecnológica + registro de skills (`OA-H1.2`), compositor S1–S8 + `ContextManifest` + lint `OA-T18` (`OA-H1.3`) y catálogo de roles (`OA-H1.4`).
2. **Revisión independiente final (`G-H1` + `G-OA1`):** Auditoría adversa independiente sobre el diff completo de H1 + CI verde en macOS y Windows antes de autorizar la fusión de H1 o el inicio de H2.
