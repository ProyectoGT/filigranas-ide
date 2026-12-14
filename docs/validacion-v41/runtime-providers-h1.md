# Validación v4.1 · Proveedores y runtime frente a H1/B-05 (RF-03, RF-04, RF-30)

- **Fecha:** 2026-12-14
- **Base:** `origin/main` @ `7e15f06df1c3f0c27c8d8b267bf27e56b302be47`
- **Rama:** `BilalGates/v41-runtime-providers-h1`
- **Refs:** #172 #175 #170 (no se cierran)
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`, esfuerzo bajo)
- **Alcance:** `src-tauri/src/{codex,antigravity,cli,watch}.rs`, las pruebas de `src-tauri/tests/runtime_providers_h1/` y este documento. Se auditaron también `acp_projection.rs`, `runtime_daemon.rs`, `runtime_projection.rs` y `p5_process.rs`, que no cambian. No se toca `lib.rs` ni ningún archivo prohibido. No se crea ninguna `.app`. Las pruebas no llaman a ningún proveedor de pago: usan SQLite temporal, JSON sintético y `/bin/sh`.

## 1. Defectos encontrados (rojo → verde)

Cada prueba se ejecutó primero contra el código con la semántica original y falló. Después se aplicó la corrección. Salida roja literal (`cargo test --lib runtime_providers_h1`): `test result: FAILED. 5 passed; 7 failed; 0 ignored … finished in 30.04s`.

| # | Requisito | Módulo | Defecto | Rojo (mensaje literal) | Corrección |
|---|---|---|---|---|---|
| D1 | H1 / B-05 | `codex.rs` | El hilo lector del `app-server` clasificaba cada aprobación con `state.db.lock()` mientras retenía `codex.shared`. Si otro hilo tiene el mutex escritor, se paran todos los eventos y respuestas RPC de Codex. Además se invierte el orden de cerrojos (`shared` → `db`). | `el lector de codex retiene \`shared\` y espera \`state.db\`` | `approval_manager` lee por el pool WAL `db_read` y nunca toma el mutex escritor. Ante un error de lectura cierra como PM (rechaza). |
| D2 | H1 / B-05 | `antigravity.rs` | `command()` y `structured()` canonicalizaban en disco todas las rutas registradas con `state.db.lock()` retenido. Con volúmenes de red o lentos, el mutex quedaba bloqueado. | `canonicalizó /sintetico/a con state.db retenido` | `registered_roots` consulta bajo el mutex, lo suelta y canonicaliza después. La canonicalización del proyecto sale del bucle. |
| D3 | RF-03 | `codex.rs` | `run_lightweight` y `run_structured` daban por buena cualquier `turn/completed` sin `error.message`. Un turno `interrupted`/`failed`, o con un error sin mensaje, contaba como éxito. | `turno interrupted presentado como éxito` | `completed_turn` exige `status` `completed` (o ausente, por compatibilidad) y ningún `error`. |
| D4 | RF-03 | `codex.rs` | `run_structured` devolvía `Ok("")` si el turno terminaba sin mensaje final del agente. Larry y Studio lo recibían como respuesta válida. | `respuesta vacía presentada como éxito` | `structured_reply` rechaza un texto final vacío o en blanco. |
| D5 | RF-04 | `antigravity.rs` | La respuesta de Studio acumulaba sin tope todos los `agent_message_chunk`. | `superó el tope y siguió reteniendo` | `admit_chunk` limita la respuesta a 2 MiB y no retiene nada más después de desbordar. El turno falla con un error explícito. |
| D6 | RF-30 | `cli.rs` | `login_path()` lanzaba `$SHELL -ilc` sin plazo dentro de un `OnceLock`. Un `.zshrc` bloqueado, o un trabajo en segundo plano que hereda la salida, colgaba cualquier arranque de proveedor (`codex::rpc` lo hace con `server` retenido). | `la sonda del PATH no respetó su plazo: 30.033684542s` | `capture_marked_path` usa un grupo de procesos propio, un plazo de 10 s y una salida acotada a 256 KiB. Mata el grupo antes de recoger al hijo, así que no quedan descendientes. |
| D7 | RF-30 | `watch.rs` | `is_noisy` usaba `strip_prefix`, que compara solo el texto de la ruta. `/r/p/../q/a.ts` contaba como cambio del proyecto `p`. | `/r/p/../q/src/a.ts salió de la raíz` | Una ruta relativa con `..` se trata como ajena a la raíz. |

## 2. Pruebas nuevas (`src-tauri/tests/runtime_providers_h1/`)

| Archivo | Prueba | Cubre |
|---|---|---|
| `codex.rs` | `h1_approval_classification_reads_without_waiting_for_the_writer_lock` | D1, con el mutex escritor retenido en otro hilo. Comprueba el ejecutor de A, el PM de B, el PM de proyecto, una sesión inexistente (cierra) y un hilo desconocido. |
| `codex.rs` | `h1_approval_handler_never_takes_the_writer_lock_while_holding_shared` | D1: guarda de código en la rama de aprobaciones. |
| `codex.rs` | `rf03_ephemeral_turn_is_only_a_success_when_completed_without_error` | D3 |
| `codex.rs` | `rf03_structured_turn_without_final_text_is_not_a_success` | D4 |
| `codex.rs` | `ca02_pm_classification_never_crosses_projects_by_thread_identity` | CA-02: la identidad del hilo nunca mezcla A y B. |
| `antigravity.rs` | `h1_registered_roots_resolve_disk_paths_after_releasing_the_db_lock` | D2. Una ruta inexistente se omite y no se sustituye por otra. |
| `antigravity.rs` | `rf04_studio_reply_is_bounded_and_stays_rejected_once_exceeded` | D5, incluido el desbordamiento de `usize`. |
| `antigravity.rs` | `rf04_structured_result_rejects_reasoning_like_prose_and_missing_keys` | RF-04: texto previo al JSON y claves que faltan. |
| `cli.rs` (Unix) | `rf30_login_path_probe_reads_only_the_marked_value` | D6: marcadores falsos del rc. |
| `cli.rs` (Unix) | `rf30_login_path_probe_is_bounded_and_kills_its_descendants` | D6: plazo y ningún descendiente vivo. |
| `watch.rs` | `rf30_event_paths_escaping_the_root_never_count_as_project_changes` | D7 |
| `watch.rs` | `rf30_coalescer_ends_when_the_watcher_is_dropped_without_a_spurious_event` | Al sustituir un observador no se emite un aviso fantasma. |

Las pruebas no añaden ningún `#[ignore]` y son deterministas en paralelo. Cada SQLite temporal se libera (`drop`) antes de `remove_dir_all`, para que funcionen en Windows. Las pruebas de `cli.rs` solo compilan en Unix. Windows conserva sus pruebas de `PATH` y consola.

## 3. Auditoría sin defecto (sin cambios)

- **`codex.rs`, resto de `state.db.lock()`:** todos son temporales de una sentencia o se sueltan (`drop(conn)`) antes de `rpc.request`. `thread()` suelta `conn` en la rama de error antes de `thread/start`. `coordinator_open` y `codex_pin_model` retienen `chat_gate` (no `state.db`) durante la llamada RPC, por diseño de serialización.
- **Frontera A/B en `codex.rs`:** `direct_session` exige que la sesión sea del proyecto y de motor `codex` en `coordinator_open`, `send_prepared`, `coordinator_interrupt`, `coordinator_steer` y `codex_pin_model`. Fijar el modelo solo escribe en `session_options` de esa sesión o en `codex.pm.model:{proyecto}`.
- **`acp_projection.rs`:** las lecturas con otro `scope` devuelven `process_scope_changed`. Un cursor de otra época, generación o ámbito obliga a resincronizar. Solo se proyecta `agent_message_chunk` de tipo `text`: el razonamiento (`agent_thought_chunk`) queda fuera. Las pruebas que ya existían cubren los topes de 64 KiB y 128 eventos.
- **`runtime_projection.rs`:** es un experimento que solo se compila en pruebas. No toma cerrojos externos ni hace E/S con `resources` retenido.
- **`p5_process.rs`:** usa un grupo de procesos propio, mata el grupo al vencer el plazo o al cancelar y acota la salida. No toma `state.db`.
- **`runtime_daemon.rs`:** `enabled` y `runtime_background` solo hacen consultas breves. El testigo vive en un archivo `0600` creado con `create_new`, y `Drop` detiene la escucha y borra el archivo.
- **`watch.rs`:** `watch_project` retiene `project_watcher`, no `state.db`. `work_dir` valida que la sesión sea del proyecto (CA-02).

## 4. Límites N/V

- **`coordinator_respond` y `coordinator_pending_approvals`** reciben solo `request_id` o `thread`, sin proyecto. Validar la frontera A/B ahí exige cambiar la firma IPC y el frontend (`src/`), que están fuera de este encargo.
- **`cli::finish_child`:** si el líder sale por su cuenta, sus descendientes no se matan. Matar el grupo después de recoger al líder podría alcanzar un pid reutilizado. Hacerlo sin carrera requiere `waitid(WNOWAIT)` y queda propuesto.
- **Prueba de orden de cerrojos `db` → `shared`:** no se encontró ningún camino que la invierta, pero no hay una prueba de concurrencia de extremo a extremo con `AppHandle` real.
- **Windows:** D6 solo aplica en Unix (`login_path` en Windows lee el registro). La prueba de sandbox de macOS con `#[ignore]` ya existía y no se ejecuta.

## 5. Verificación

Resultados tras la última edición:

| Orden | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | `Already up to date` · `Done in 34ms` (salida 0) |
| `pnpm build` | salida 0 |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | `test result: ok. 915 passed; 0 failed; 34 ignored; 0 measured; 0 filtered out; finished in 169.34s` (las 34 ignoradas ya existían; 12 pruebas nuevas, todas en verde) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | salida 0, 0 avisos y 0 errores |
| `cargo clean --manifest-path src-tauri/Cargo.toml` | `Removed 9104 files, 4.1GiB total` |
