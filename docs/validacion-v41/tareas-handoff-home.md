# Validación v4.1 · Tareas, Inicio, handoff, bandeja y revisión cruzada (RF-01, RF-05, RF-09, RF-25, CA-04, CA-08)

**Base:** `origin/main @ ef19a03` (desciende de la base exigida `c7d4b42`; los seis módulos auditados no cambian entre ambas) · **Fecha:** 2026-12-13 · **Refs:** #171 #172 #175 #170
**Alcance:** backend Rust `src-tauri/src/{tasks,home,handoff,handoff_tx,inbox,cross_review}.rs`. No se tocaron `src/`, `lib.rs`, `db.rs`, `work.rs`, `workspace.rs`, `brain*.rs`, `delegate.rs` ni `scripts/`.

Las pruebas viven en [`src-tauri/tests/tareas_handoff_home/`](../../src-tauri/tests/tareas_handoff_home/) y se enlazan desde cada módulo con `#[cfg(test)] #[path = "../tests/tareas_handoff_home/<módulo>.rs"] mod tareas_handoff_home_tests;`. Son deterministas, sin `#[ignore]`, sin red ni perfiles reales: SQLite en memoria o en un directorio temporal propio que se borra al terminar.

## Defectos hallados y corregidos (rojo → verde)

Todos se demostraron primero en rojo con `cargo test --locked --lib tareas_handoff_home` (8 fallos: 7 defectos y 1 error de la propia prueba, corregido; ver abajo) y pasaron a verde con el cambio mínimo indicado. No cambia ningún contrato IPC: mismos comandos, argumentos y tipos.

| # | Módulo | Requisito | Defecto demostrado (rojo) | Corrección | Prueba |
|---|---|---|---|---|---|
| D1 | `home.rs` | RF-01, CA-04 | `read_recent_sessions` marcaba `running: true` toda sesión o PM con una fila `task_runs` sin `ended_ms`, incluidos mensajes **en cola** (`queued`) y turnos **pausados** (`paused`). Inicio mostraba como «en marcha» sesiones que no ejecutaban nada. | `is_running` excluye `outcome IN ('queued','paused')`, igual que `runs::session_active` y el índice `task_runs_active`. | `home::…::queued_or_paused_turns_are_not_reported_as_running` |
| D2a | `inbox.rs` | RF-25, CA-04, CA-08 | `inbox_save` con `id` permitía mover a B una idea ya promovida a tarea de A: la bandeja de B mostraba el estado de la tarea de A y `promote_to_task` desde B devolvía la tarea de A como propia. | Si la idea tiene tarea vinculada, `save` rechaza un proyecto distinto del de la tarea. Editarla sin cambiar de proyecto sigue permitido. | `inbox::…::promoted_item_cannot_move_to_another_project` |
| D2b | `inbox.rs` | RF-25, CA-04, CA-08 | `workId` se guardaba sin comprobar su proyecto: una nota de B (o transversal) podía quedar enlazada a una sesión de trabajo de A, y también a un id inexistente. | `save` exige que `work_sessions.project` coincida con el proyecto de la nota. | `inbox::…::work_link_must_belong_to_the_same_project` |
| D3a | `cross_review.rs` | RF-05, CA-04 | `invalidate_for_head` comparaba el SHA de forma exacta: el **mismo commit** en mayúsculas o abreviado (`abcdef1` frente a 40 caracteres) marcaba `stale` aprobaciones vigentes. Aceptaba además SHAs de más de 64 caracteres. | SHA normalizado a minúsculas al crear e invalidar; solo caduca una revisión cuyo SHA no es prefijo del HEAD ni al revés; tope de 64 caracteres; `list_reviews` filtra sin distinguir mayúsculas. | `cross_review::…::same_commit_in_other_case_or_abbreviated_is_not_stale`, `…::reviews_are_isolated_per_project_and_inputs_are_bounded` |
| D3b | `cross_review.rs` | RF-05, CA-04 | Se podían añadir hallazgos a una revisión `stale` (SHA superado) y con número de línea `0` o negativo. | `add_comment` rechaza revisiones `stale` y líneas `< 1`. | `cross_review::…::findings_are_rejected_on_stale_reviews_and_invalid_lines` |
| D4 | `handoff_tx.rs` | RF-05, CA-08 | `advance_handoff` aceptaba como `checkpoint_json` cualquier texto (`"no es json"`, JSON truncado) y con él habilitaba `checkpoint_ready`, `transferring` y `resumed`. | El checkpoint entrante debe ser JSON válido (`handoff_checkpoint_invalid`); el rechazo no modifica la fila (ni `origin_stopped` ni el texto). | `handoff_tx::…::checkpoint_must_be_valid_json_and_failure_leaves_state_intact` |

Error de prueba, no de producto: el primer rojo de `tasks::…::invalid_graphs_are_rejected_atomically` venía de una edición que omitía la dependencia existente `z → y`. `save` sustituye las dependencias completas, así que el ciclo no existía; la prueba se corrigió para conservarla y el ciclo mixto padre/dependencia se rechaza como se esperaba.

## Matriz auditada

| Módulo | Comprobación | Resultado | Evidencia |
|---|---|---|---|
| `tasks.rs` (RF-09, CA-04, CA-08) | Lectura y listado A/B, `task_in` | Correcto | `project_a_cannot_read_update_link_or_depend_on_project_b` |
| | Actualizar por ID ajeno, padre, dependencia o plan de B desde A | Rechazado sin cambios en `tasks` ni `task_dependencies` | ídem |
| | Vincular sesión: tarea ajena o sesión ajena | Rechazado; `task_sessions` intacta | ídem |
| | Arranque y delegación con tarea ajena | Rechazado; la delegación fallida no deja un plan huérfano | ídem |
| | Ciclos: autodependencia, autopadre, directo, transitivo, mixto padre/dependencia | Rechazados; transacción revertida | `invalid_graphs_are_rejected_atomically` |
| | Dependencia inexistente o duplicada | Rechazada o deduplicada | ídem |
| | Estados del runtime (`running`, `waiting_approval`, `queued`) e inventados | No asignables a mano | `status_transitions_follow_runtime_and_closing_rules` |
| | Cierre `done`: exige verificación previa, evidencia y pruebas `passed`/`not_applicable` | Correcto; los rechazos no cambian el estado | ídem |
| | Borrado de tareas | **N/A**: no existe un comando de borrado de tareas en el backend | revisión de `src-tauri/src` |
| `home.rs` (RF-01, CA-04) | Propiedad exacta de proyecto en Kanban, sesiones y actividad | Correcto | `every_item_belongs_to_a_requested_canonical_project` |
| | Estados fantasma de ejecución o pausa | **D1 corregido** | `queued_or_paused_turns_are_not_reported_as_running` |
| | Proyecto vacío, archivado o borrado, fuera de la raíz, ruta no canónica | Se descarta sin error ni filas fantasma | `empty_missing_non_canonical_and_corrupt_projects_are_safe` |
| | Instantánea de PR corrupta | No rompe Inicio ni inventa entregas abiertas | ídem |
| | Locks H1/B-05 | `home.rs` no toma `state.db`; las lecturas usan el pool WAL (`db_read`) y Git se ejecuta después de soltar SQLite | `home_never_holds_the_writer_lock_and_runs_git_after_reading` |
| `handoff.rs` (RF-05, CA-04) | El relevo conserva proyecto, rama, worktree y vínculo de tarea; no toca B | Correcto | `handoff_keeps_project_task_and_worktree_and_never_crosses_projects` |
| | Origen inexistente: sin sesión ni filas a medias | Correcto (transacción de `db::create_handoff`) | ídem |
| | Texto del relevo acotado; detección de cuota conservadora | Correcto | `relevo_text_is_bounded_and_quota_detection_is_conservative` |
| | Locks en `stop`/`session_handoff` | El lock de `state.db` solo envuelve consultas cortas; `progress()` (Git) corre sin él | revisión de código |
| `handoff_tx.rs` (RF-05, CA-04, CA-08) | Mismo hilo lógico en A y B: relevos independientes | Correcto | `handoffs_are_isolated_between_projects` |
| | Techo de permisos: B no se mezcla en A; id de sesión de B nombrado desde A → `read_only`; proyecto falso del cliente ignorado | Correcto | ídem |
| | Reintento duplicado de solicitud o transición, saltos de estado, estados inventados, kill-switch | Rechazados sin estado parcial; abortar sigue permitido | `duplicate_retries_and_failures_never_half_apply` |
| | Checkpoint no JSON | **D4 corregido** | `checkpoint_must_be_valid_json_and_failure_leaves_state_intact` |
| `inbox.rs` (RF-25, CA-04, CA-08) | Listado y búsqueda A/B con y sin transversales | Correcto | `listing_and_promotion_respect_project_boundaries_and_limits` |
| | Mover una idea promovida a otro proyecto | **D2a corregido** | `promoted_item_cannot_move_to_another_project` |
| | `workId` de otro proyecto | **D2b corregido** | `work_link_must_belong_to_the_same_project` |
| | Promoción atómica e idempotente; prioridad inválida no deja tarea | Correcto | `listing_and_promotion_respect_project_boundaries_and_limits` |
| | Límites: título de 240 caracteres, prioridad, estado, ids inexistentes | Correcto | ídem |
| `cross_review.rs` (RF-05, CA-04) | Invalidar A no toca B aunque compartan SHA; listados por proyecto | Correcto | `reviews_are_isolated_per_project_and_inputs_are_bounded` |
| | Mismo commit en otra caja o abreviado | **D3a corregido** | `same_commit_in_other_case_or_abbreviated_is_not_stale` |
| | Hallazgos en revisión obsoleta o con línea < 1 | **D3b corregido** | `findings_are_rejected_on_stale_reviews_and_invalid_lines` |

## Comandos ejecutados

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib tareas_handoff_home   # rojo: 10 passed, 8 failed → verde: 18 passed, 0 failed
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib tasks::               # 13 passed, 0 failed
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib home::                # 6 passed, 0 failed
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib handoff::             # 5 passed, 0 failed
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib handoff_tx::          # 6 passed, 0 failed
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib inbox::               # 5 passed, 0 failed
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib cross_review::        # 4 passed, 0 failed
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib                       # 767 passed, 0 failed, 34 ignored (todos previos, ninguno de esta suite)
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings   # OK
pnpm install --frozen-lockfile && pnpm build                                         # OK
cargo clean --manifest-path src-tauri/Cargo.toml                                     # target/ liberado
```

## Límites explícitos (N/V: no verificado aquí)

- **Comandos Tauri con `AppHandle`** (`task_save`, `task_link`, `home_summary`, `recent_sessions`, `home_activity`, `session_pause`, `session_resume`, `session_handoff`, `handoff_tx_*`, `inbox_*`, `cross_review_*`): se verificó la lógica que invocan, no la capa IPC ni la resolución de `project_path` en la app real.
- **Ámbito por proyecto en comandos que solo reciben un id**: `handoff_tx_advance`, `inbox_delete`, `inbox_save` (con `id`) y `cross_review_comment_add` no reciben proyecto, así que el backend no puede exigir que el id pertenezca al proyecto activo. Añadirlo cambiaría el contrato IPC y queda fuera de este encargo; hoy lo mitiga que la app es local y monousuario.
- **UI** `Home.tsx`, `Flow.tsx` y `Workspace.tsx`: no se montaron ni se modificaron.
- **Sesiones reales con agentes** (Claude, Codex, ACP), interrupción del proveedor y `send_message` tras el relevo: no se ejecutaron.
- **Perfiles reales de usuario** y bases de datos reales: no se abrieron.
- **Concurrencia entre procesos**: la ausencia de duplicados en `request_handoff` y la idempotencia de `promote_to_task` dependen del escritor único `state.db` (mutex). No hay índice único que lo garantice si otro proceso escribiera en la misma base.
