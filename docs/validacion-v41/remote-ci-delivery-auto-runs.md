# Validación v4.1: causa raíz de `remote_tests.rs:307` y auditoría de Entrega automática, cola, chat y compositor

Referencias: H1 / B-05, RF-22, RF-24, CA-04 y CA-08. Base: `origin/main` @ `7e15f06`. Fecha: 2026-12-14. Modelo: Claude Opus 5.5 (`claude-opus-5-5`), esfuerzo medio.

## 1. Causa raíz de `two_processes_pair_work_recover_and_revoke` (`remote_tests.rs:307`)

**Síntoma en Windows CI (PR #260):** `remote.call("command", turn("latencia-{i}", …))["status"]` devolvió `"running"` en lugar de `"completed"`.

**Cadena causal:**

1. Cada conexión del host abre su propia conexión SQLite con `busy_timeout = 5 s` (`remote_host.rs`, `Host::open_db`).
2. El cliente espera cada respuesta como máximo `REPLY = 4 s`. Si ese plazo vence, `Link::with_wire` repite la petición **con la misma clave** en otra conexión (`remote_client.rs`, `with_wire`, `RETRY = 12 s`).
3. Con el runner de Windows cargado (Defender, fsync lento, cientos de pruebas en paralelo), la primera conexión puede pasar más de 4 s esperando el cerrojo de escritura de SQLite. Mientras tanto, la orden está en `remote_command_queue` con `status = 'running'`.
4. El reenvío llega a otra conexión: `enqueue_remote_command` reconoce la clave y devuelve el mismo `id` (idempotencia correcta). `process_remote_commands(…, Some(id))` no encuentra nada en `queued`, así que no hace nada (correcto: no ejecuta dos veces). Pero `Session::command` devolvía **en ese momento** `command_status(key)`, es decir, el estado intermedio `running`.

El fallo era una carrera entre el reenvío idempotente del cliente y la ejecución todavía en curso en la primera conexión. No es un problema de rendimiento del bucle de 200 acciones: un solo reenvío basta, y el p95 lo absorbe.

**Corrección (`remote_host.rs`):** cuando una orden reenviada sigue en `running` porque otra conexión la ejecuta, `Session::command` espera su desenlace durante `REPLAY_WAIT = 3 s` como máximo (sondeo cada 10 ms). El plazo es inferior al `REPLY` del cliente, así que la respuesta llega antes de otro reenvío. Si la orden no termina dentro del plazo, la respuesta sigue siendo `running`: nunca se inventa un desenlace ni se ejecuta la orden dos veces. El reenvío cubre hasta unos 7 s desde el primer envío (4 s + 3 s), más que los 5 s de `busy_timeout`. No se ha relajado ninguna aserción de idempotencia o completado, ni el presupuesto `p95 ≤ 250 ms`.

**Prueba determinista** (`src-tauri/tests/remote_ci_delivery_auto/remote_host_inflight.rs`, enlazada desde `remote_host.rs`):

- `replayed_command_waits_for_the_inflight_outcome_instead_of_answering_running`: la orden queda en `running` como si otra conexión la estuviera ejecutando, y un hilo la completa a los 300 ms. **Rojo antes de la corrección:** `left: String("running")`, `right: "completed"`, el mismo síntoma de CI. **Verde después.**
- `replayed_command_still_running_after_the_bound_reports_it_honestly`: si la orden no acaba, la respuesta sigue siendo `running` dentro del plazo acotado y hay una sola fila.

**Repetibilidad:** se lanzaron 24 ejecuciones de `remote_tests::two_processes_pair_work_recover_and_revoke` (4 rondas de 6 procesos en paralelo, cada una con su host hijo). Resultado: **24/24 verdes**, `p50` entre 0,8 y 1,1 ms y `p95` entre 1,7 y 2,1 ms.

## 2. Auditoría de `delivery/delivery_auto.rs` (RF-24 / CA-04 / CA-08 / H1)

| Punto | Hallazgo | Acción |
|---|---|---|
| `requireExplicitMerge` | `save_policy` aceptaba `false`, devolvía `Ok` y mostraba `true`. La desactivación se ignoraba en silencio. | Ahora la petición se rechaza con `delivery_merge_locked:` y no guarda nada. |
| `maxRetries` | Se limitaba a 1..5, pero el registro global de automatizaciones corta en 3 reparaciones por incidente (`MAX_REPAIRS_PER_INCIDENT`). La política prometía intentos 4/5 que después fallaban con `automation_budget_exhausted`. | Se limita a `1..=MAX_REPAIRS_PER_INCIDENT` (3) al guardar y al leer filas antiguas. |
| Validación de entradas | `failure_signature` cortaba `&head_sha[..12]` por bytes. Con un SHA no ASCII se producía un **pánico dentro de `state.db.lock()`**, que envenenaba el mutex de toda la aplicación. `pr_number` (`u64` convertido a `i64`), `failedChecks` y `reviewState` llegaban sin validar a SQLite y al encargo del PM. | `failure_signature` y el mensaje de cambio de SHA cortan por caracteres. Nuevo `validate_autofix_request`: PR en 1..=`i64::MAX`, SHA vacío o hexadecimal de 7 a 64 caracteres, como máximo 100 checks de 1 a 200 caracteres sin caracteres de control y `reviewState` dentro de los estados de GitHub. Se aplica antes de tomar el cerrojo. |
| Modos `manual` / `assisted` / `auto` | `manual` bloquea la delegación y un modo desconocido se rechaza. | Correcto; queda cubierto por las pruebas existentes. |
| Aislamiento A/B | Políticas, intentos, cancelación y archivos se filtran por `project`. | Correcto; prueba de guarda añadida. |
| Cerrojo y E/S | `gh`, el envío al PM y los registros se ejecutan fuera de `state.db.lock()`. `delivery_policy_save` y `delivery_cancel_autofix` emitían el evento con el cerrojo tomado. | Se suelta el cerrojo (`drop(conn)`) antes de `app.emit`. |

## 3. Auditoría de `runs.rs`, `chat.rs` y `composer.rs` (CA-04 / CA-08 / H1)

| Módulo | Hallazgo | Acción |
|---|---|---|
| `runs.rs` | `enqueue_queued_row` y `enqueue_session_with_blocks` aceptaban un turno **vacío** (sin texto ni bloques), aunque `edit_queued` sí lo prohibía. En la ruta de `flow_enqueue` también se creaba antes la tarea vinculada. No había tope de tamaño. | Nuevo `validate_queued_prompt`: exige texto o bloques y admite como máximo `MAX_QUEUED_PROMPT_BYTES = 1 MiB`. Se aplica al encolar (antes de crear la tarea), al editar y en `enqueue_queued_row`, que también usa Remote. |
| `runs.rs` | Editar, pausar, reordenar, cancelar y listar filtran por `project` con `ended_ms IS NULL` y estado esperado. Las transiciones de pausa se rechazan si no corresponden al sentido pedido, y los cerrojos son cortos (las interrupciones ocurren fuera del cerrojo). | Correcto; prueba de guarda A/B añadida. |
| `chat.rs` | `validate_session` protege el historial y el cambio de tipo. `save_kind` rechaza tipos desconocidos y sesiones de otro proyecto. La lectura del historial del proveedor ocurre fuera del cerrojo. | Correcto; prueba de guarda añadida. Sin defecto. |
| `composer.rs` | `resolve_scope`, `snapshot_db` y `recall_for_composer` filtran por proyecto, incluida la tarea. Git y el modelo se ejecutan fuera del cerrojo, y los tamaños están acotados (`MAX_MESSAGES`, `MAX_IMPROVE_CHARS` y `valid_model`). | Correcto; prueba de guarda añadida. Sin defecto. |

## 4. Tabla rojo → verde

| Prueba | Rojo (antes) | Verde |
|---|---|---|
| `remote_host::inflight_tests::replayed_command_waits_for_the_inflight_outcome_instead_of_answering_running` | `left: String("running")` / `right: "completed"` | ok |
| `delivery::…::require_explicit_merge_cannot_be_turned_off_silently` | `unwrap_err` sobre `Ok` | ok |
| `delivery::…::max_retries_never_exceeds_the_hard_repair_budget_per_incident` | `left: 5` / `right: 3` | ok |
| `delivery::…::failure_signature_does_not_panic_on_non_ascii_sha` | `end byte index 12 is not a char boundary` | ok |
| `delivery::…::autofix_request_inputs_are_validated_strictly` | Se aceptaba PR 0 (stub sin validación) | ok |
| `runs::…::queued_turn_without_text_or_blocks_is_rejected` | `unwrap_err` sobre `Ok` | ok |
| `runs::…::queued_prompt_has_a_size_cap_on_enqueue_and_edit` | `unwrap_err` sobre `Ok` | ok |
| Guardas A/B: delivery, runs, chat y composer; `…still_running_after_the_bound…` | Verdes desde el principio (no hay defecto) | ok |

Se adaptó la prueba existente `delivery_auto::tests::policy_defaults_and_enforces_explicit_merge` al contrato más estricto: envía `requireExplicitMerge: true` y espera el tope 3 en lugar de 5. Ninguna prueba usa `#[ignore]`.

## 5. Conteos

| Paso | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | exit 0 (`Already up to date`) |
| `pnpm build` | exit 0 (`✓ built`) |
| `node --experimental-strip-types --test tests/ipcParity.test.ts tests/ipcContract.test.ts` | 4 tests, 4 pass, 0 fail |
| `cargo clippy --locked --all-targets … -- -D warnings` | exit 0, 0 avisos (el primer intento detectó `redundant_pattern_matching` en la prueba nueva y se corrigió) |
| `cargo test --locked … --lib` | **915 passed, 0 failed, 34 ignored** (todas las ignoradas son previas: hosts y ensayos manuales; ninguna es nueva) |
| `remote_tests::` | 8 ok, 3 ignored (`host_process`, `lan_host` y `lan_client` son procesos auxiliares o ensayos manuales), 0 failed |
| `delivery::` | 96 ok, 4 ignored (previas), 0 failed |
| `runs::` | 24 ok, 0 failed |
| `chat::` | 9 ok, 0 failed |
| `composer::` | 10 ok, 2 ignored (previas), 0 failed |
| `remote_ci_delivery_auto` | 10 ok, 0 failed |
| `remote_host::inflight_tests` | 2 ok, 0 failed |
| `two_processes_pair_work_recover_and_revoke` repetida | 24/24 ok (4 × 6 en paralelo) |

## 6. Límites (N/V)

- **N/V en Windows:** la carga de Windows CI no se puede reproducir en macOS, donde el bucle real tiene un p95 de unos 2 ms. La causa se demuestra con la prueba determinista, que reproduce el estado exacto (orden `running` en otra conexión con un reenvío de la misma clave). La confirmación en Windows llegará con el CI de la PR, que este encargo no consulta.
- La espera del reenvío está acotada a 3 s. Si en Windows una escritura SQLite tardara más de unos 7 s en total, el cliente seguiría viendo `running`. Sería un estado honesto, no una ejecución duplicada. No se ha cambiado `remote_client.rs` (fuera de la reserva de archivos).
- `mock.ts` no se ha tocado (fuera de la reserva). Su `delivery_policy_save` no reproduce el rechazo de `requireExplicitMerge: false`, aunque ninguna vista de `src/` llama a ese comando.
