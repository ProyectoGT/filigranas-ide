# H1 + OA-H1 — Consolidación Final y Reconciliación de Gates (`G-H1` + `G-OA1`)

- **Candidata única de integración:** rama `sesion/transformacion-h1`, **Draft PR #141** (https://github.com/ProyectoGT/filigranas-ide/pull/141) sobre `origin/main` @ `23aa779`.
- **Contiene 100 % de los commits de Agente 2 (`sesion/orquestacion-agentica` hasta `dec5477`)** más las correcciones de revisión independiente y el cierre de todos los pendientes comunicados por Agente 2.
- **Estado de gobierno:** **Preparada para aceptación definitiva del usuario. NO fusionada, sin releases y sin iniciar H2 hasta autorización expresa.**

> [!WARNING]
> **Registro de desviación de gobierno:** Las PR **#138** (`66ea54a`) y **#140** (`23aa779`) se fusionaron en `main` antes de la aceptación conjunta `G-H1` + `G-OA1`. No se revierten automáticamente porque sus cambios están validados en CI y forman la base de la PR #141; desde este momento se aplica estrictamente el bloqueo de fusión hasta la aprobación explícita de cada puerta.

---

## 1. Pendientes de Agente 2 y Contaminación Git Resueltos en esta Candidata

| Tema | Solución implementada | Evidencia / Prueba |
| :--- | :--- | :--- |
| **Aislamiento definitivo de `GIT_*` en tests** | `cli::command("git")` elimina las 16 variables `GIT_*` heredables de repositorio (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_CONFIG_PARAMETERS`, etc.) y en `#[cfg(test)]` fija `GIT_CONFIG_NOSYSTEM=1` y `GIT_CONFIG_GLOBAL=/dev/null` (`NUL` en Windows). | `cli::tests::h1_git_command_isolates_inherited_git_env_and_never_modifies_parent_repo` (PASS: relanza subproceso envenenado con `GIT_DIR`/`GIT_WORK_TREE` apuntando a un repo principal y verifica `HEAD`, ramas, worktrees, `status` y `.git/config` 100 % intactos) |
| **Cliente HTTP nativo para TypeSafe (`HALL-095`)** | `jev/typesafe.rs` y `jev_euro_rate` (`jev/mod.rs`) sustituyen `curl` por `reqwest 0.13.5` + `rustls 0.23.46` (`ring`, ya presentes en `Cargo.lock`, cero crates nuevos), con `no_proxy()`, `redirect::Policy::none()`, `https_only(true)` en producción y límite estricto de cuerpo (`65_536` / `16_384` bytes). | `jev::typesafe::tests::configures_and_applies_choice_over_the_wire` (des-ignorado y PASS en 0,01 s sobre TCP local) |
| **MCP y hooks personales en chat directo (`S-OA5`)** | `claude.rs` aplica `--strict-mcp-config` y `--setting-sources project,local` también en el chat directo cuando `personal_config != "all"` (valor por defecto), impidiendo que servidores MCP o hooks de `~/.claude` eludan la política `ask`. | `claude.rs:375-387` + `cargo test` + `cargo clippy -D warnings` (PASS) |
| **Eventos de compactación en adaptadores (`OA-T15`)** | Añadidos `capabilities::mark_compacted` y `capabilities::on_compacted`; cableados en `claude.rs` (`compact_boundary`/`microcompact_boundary`), `codex.rs` (`thread/compacted` y `item/completed` con `contextCompaction`) y `acp.rs` (`session_compacted`/`context_compacted`). Se conserva `REFRESH_TURNS = 20` como red de seguridad hasta la verificación con CLI reales en H3. | `capabilities::tests::oa_t15_mark_compacted_forces_full_reinjection_on_next_turn` (PASS) |
| **Contratos de migración (`v6`)** | Reconciliado `SCHEMA_VERSION = 6` entre `db.rs`, `FILIGRANAS_2.0_PLAN_MAESTRO_DE_TRANSFORMACION.md`, `COORDINACION_ORQUESTACION_PLAN_MAESTRO.md` y `OA_H1_EVIDENCIAS_G-OA1.md` (tras `dec5477`). | `db::host_tests::h1_oa_nf11_v5_to_v6_populated_upgrade_and_atomic_rollback_on_failure` (PASS) |

---

## 2. Investigación de los 2 Errores de Clasificación en el Banco OA (`22/24`)

En `docs/transformacion/oa-h1/banco-OA-H1.json`, los únicos 2 encargos cuyo `tipo` inferido difiere del esperado son:
- **`R06`** (*"Revisa el diff de la rama actual y devuelve hallazgos priorizados"*): esperado `revision`, obtenido `implementacion` (nivel `medio`).
- **`A04`** (*"Revisa la gestión de memoria del caché de imágenes"*): esperado `revision`, obtenido `implementacion` (nivel `medio`).

**Causa raíz:** En `capabilities.rs` (`KEYWORDS`), no existe ninguna entrada para el tipo `revision` (`revision` solo se infiere por rol `Auditor` en `role_kind`), por lo que el verbo imperativo `"revisa*"` cae en el valor por defecto `implementacion`.

**Comprobación de seguridad (0 impacto):**
1. `capabilities::classify` **nunca** otorga permisos de herramientas, no relaja `autoapprove.rs`, no modifica `--disallowedTools` ni el sandbox `read-only` de Codex, ni omite las políticas `S1`.
2. Las sesiones de revisión siguen sujetas al modo de permisos de sesión (`ReadOnly`/`Ask`) y al guard de subsesión (`evaluate_for_session`) que prohíbe mutaciones Git de entrega incluso en `Full`.
3. Se mantiene sin alterar `KEYWORDS` en H1 para no introducir cambios de comportamiento no acordados sobre `dorada.json` y se corrige en H3 (`OA-H3.1` / `jev::planner` T0).

---

## 3. Reconciliación Transparente de Criterios `G-H1` y `G-OA1`

| Criterio | Estado real | Justificación / Evidencia |
| :--- | :--- | :--- |
| **`G-H1` — Concurrencia SQLite WAL (`DbReadPool`) + `isolate.rs` sin lock sobre Git** | **CUMPLIDO** | `db.rs`, `lib.rs` (`background_db_read`), `isolate.rs`, 4 hilos concurrentes verificados. |
| **`G-H1` — Cierre ordenado en `RunEvent::Exit` (macOS + Windows)** | **CUMPLIDO** | `lib.rs`, `pty.rs`, `claude.rs`, `codex.rs`, `github_login.rs`, `remote_pairing.rs`, `cli.rs` (`taskkill /F /T`). |
| **`G-H1` — Aislamiento Git en tests (`GIT_*`) + regresión** | **CUMPLIDO** | `cli.rs` + test `h1_git_command_isolates_inherited_git_env_and_never_modifies_parent_repo`. |
| **`G-H1` — TypeSafe HTTP Rust nativo sin `curl` (`HALL-095`)** | **CUMPLIDO** | `jev/typesafe.rs` + `jev/mod.rs` sobre `reqwest` + `rustls` (`ring`). |
| **`G-H1` — Migración atómica `v4/v5 -> v6` con backup `0o600` y rollback (`OA-NF-11`)** | **CUMPLIDO** | `db::host_tests::h0_v3_to_v4_*` y `h1_oa_nf11_v5_to_v6_*`. |
| **`G-H1` — Guard de subsesión contra mutaciones Git de entrega** | **CUMPLIDO** | `autoapprove::evaluate_for_session` cableado en Claude, Codex y ACP. |
| **`G-H1` — Limpieza IPC huérfanos + `diag.rs` + `AppError` + bugs críticos UI (`HALL-004/005/112/117`)** | **CUMPLIDO** | Retirados `provider_catalog` y `window_backdrop`; `diag.rs` activo; 166/166 tests TS. |
| **`G-H1` — Comandos IPC restantes (escrituras/mutaciones) + modularización workspace Cargo (ADR-T04) + 17 módulos TS muertos (`HALL-007`)** | **TRASLADADO A H2/H3 (justificado)** | Las 13 lecturas IPC de alta frecuencia ya operan sobre `DbReadPool` sin contención; los módulos TS muertos y el resto de refactor frontend pertenecen a H2 (Strangler Fig / arquitectura frontend) para no mezclar refactor masivo TS con el cierre del núcleo H1. No bloquean la estabilidad ni la seguridad de H1. |
| **`G-OA1` — Línea base A (`8797ab1`) + banco de 24 encargos + suite dorada (`oa_nf_12`)** | **CUMPLIDO** | `banco-A-8797ab1.json`, `banco-OA-H1.json`, `dorada.json` verde en macOS y Windows. |
| **`G-OA1` — `OA-T07`, `T08`, `T09`, `T14`, `T18`, `T40`** | **CUMPLIDO (6/6)** | Todos en verde en `cargo test --locked --offline`. |
| **`G-OA1` — `OA-T15` (compactación sin reinyección ciega)** | **PARCIALMENTE CUMPLIDO (plumbing en H1; retirada de `REFRESH_TURNS = 20` trasladada a H3)** | Cableado y probado `mark_compacted`/`on_compacted` en los 3 adaptadores (`oa_t15_mark_compacted_*`); se conserva el fallback de 20 turnos hasta verificar el evento real emitido por cada CLI autenticada en el banco B de H3 (criterio de seguridad: nunca arriesgar pérdida silenciosa de `S1`). |
| **`G-OA1` — Diario `jev_decisions` 100 % en sombra/observar + `context_manifests` reproducible** | **CUMPLIDO** | `jev/diario.rs`, `contexto.rs`, `oa_h1_turn_records_*`. |
| **`G-OA1` — Aprobación explícita del diff deliberado de prompts (§5.2)** | **PENDIENTE DEL USUARIO** | Entregado íntegro en [`H1_DIFF_PROMPTS_5_2.md`](./H1_DIFF_PROMPTS_5_2.md). |
