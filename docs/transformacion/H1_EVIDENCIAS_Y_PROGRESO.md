# H1 — Consolidación del Núcleo y Sub-gate `G-OA1` (Evidencias del Incremento 1)

- **Rama de trabajo:** `sesion/transformacion-h1` (worktree independiente `../filigranas-ide-worktrees/transformacion-h1`)
- **Base:** `origin/main` tras fusión de PR #137 (`8797ab1`)
- **Coordinación Agente 1 ↔ Agente 2:** Especificación [FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md](./FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md) integrada en el Plan Maestro (§4.2.1) con distribución explícita de responsabilidades, migraciones (`SCHEMA_VERSION = 5`) y contratos compartidos (`jev_decisions`, `context_manifests`).
- **Estado de Gates:** **En curso (`G-H1` y `G-OA1` parcialmente cubiertos; NO se cierra H1 ni se inicia H2 ni se publican releases).**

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

---

## 2. Verificación Ejecutada en `sesion/transformacion-h1`

- `pnpm build`: **PASS** (140 módulos en 263 ms)
- `pnpm test`: **PASS** (166/166)
- `cargo test --locked --offline`: **PASS** (419 passed, 0 failed, 21 ignored + 1 ignored en `updater_download.rs`)
- `cargo clippy --locked --offline --all-targets -- -D warnings`: **PASS** (0 warnings)

---

## 3. Pendiente para Cerrar Completamente `G-H1` y `G-OA1`

1. **Concurrencia y Runtime (`G-H1`):** Pool SQLite R/W (ADR-T06), migración de comandos IPC síncronos restantes a `async`, cierre de `codex`/`claude`/`RemoteRuntime` en `RunEvent::Exit`, `AppError` estructurado y `tracing` con rotación.
2. **Orquestación Agéntica (`G-OA1`):** Extracción de `jev::planner` T0 escribiendo trazas en `jev_decisions` (`OA-H1.1`), registro unificado de skills + huella tecnológica de proyecto (`OA-H1.2`), compositor de segmentos S1–S8 escribiendo `context_manifests` + lint estático de contradicciones `OA-T18` (`OA-H1.3`), catálogo de 8 roles con alias (`OA-H1.4`) y banco de 24 encargos + línea base A (`OA-H1.5`).
3. **Limpieza justificada (`G-H1`):** Retirada de módulos TS muertos verificados, comandos IPC huérfanos y extracción de las 2,1 MB de docs Xcode a extensión instalable bajo demanda.
