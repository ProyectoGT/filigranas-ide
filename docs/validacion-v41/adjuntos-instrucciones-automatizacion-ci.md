# Validación v4.1 · Adjuntos, instrucciones, automatizaciones y `qa_timeout_uncertain` en CI (H1 / CA-04 / CA-08 / RF-24)

- **Fecha:** 2026-12-14
- **Base:** `origin/main` @ `de079f05aa82b61bb752df31933309adf050e8f1`
- **Rama:** `BilalGates/v41-adjuntos-instrucciones-auto-ci`
- **Refs:** #172 #175 #170 (no se cierran)
- **Requisitos:** H1 / B-05 (E/S bajo mutex), RF-24, CA-04 y CA-08.
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`, esfuerzo medio).
- **Archivos:** `src-tauri/src/{attachments,instructions,automation}.rs`, `src-tauri/src/browser/runtime.mjs`, `tests/brainUiMontaje.harness.ts`, `src-tauri/tests/seguridad_adjuntos_auto/{attachments,instructions,automation}.rs` y este documento. No se modifican `lib.rs`, `Cargo.toml`, `Cargo.lock`, `package.json` ni el lockfile. Las pruebas nuevas se enlazan con `#[cfg(test)] #[path = "../tests/seguridad_adjuntos_auto/…"]` desde cada módulo auditado. No se crea ninguna `.app`.

## 1. `qa_timeout_uncertain` en Windows CI

**Causa raíz.** `Pipe.call()` en `runtime.mjs` fijaba 10 000 ms por cada llamada CDP. Los montajes basados en `brainUiMontaje.harness.ts` (Home/Kanban y el resto) lanzan Chromium en paralelo. En los runners de Windows, `Page.enable` o `navigate` pueden superar esos 10 s aunque `browser_launched` llegue pronto, y la llamada se rechaza con `qa_timeout_uncertain`.

**Corrección.**

- `launch(config)` acepta un `commandTimeoutMs` opcional. `commandTimeout()` devuelve `10000` (`DEFAULT_COMMAND_TIMEOUT_MS`) cuando se omite y exige un entero entre 1 000 y 120 000 ms. En cualquier otro caso lanza `qa_invalid_command_timeout` antes de abrir el proxy o el navegador.
- El broker de producción/QA (`--broker`, el que lanza Rust) descarta el campo: `launch({ ...msg.config, commandTimeoutMs: undefined })`. La aplicación mantiene siempre los 10 s.
- `brainUiMontaje.harness.ts` pasa `commandTimeoutMs: 30_000`.

**Rojo → verde.** Antes del cambio, `typeof commandTimeout` valía `undefined`, el valor era fijo y el arnés no podía ampliarlo. Después: `commandTimeout(undefined) = 10000` y `commandTimeout(30000) = 30000`, y se rechazan `0`, `999`, `120001`, `1.5`, `"30000"`, `null` y `NaN`. **N/V:** la estabilidad en Windows CI depende de la carga del runner y no se reproduce en local. No se ha consultado ni esperado el CI de la PR.

## 2. Matriz de auditoría

| Módulo | Comprobación | Resultado | Prueba |
|---|---|---|---|
| attachments | Límite de 8 adjuntos, 10 MiB por archivo, 20 MiB en total y 5 MB por imagen, sin dejar archivos preparados al rechazar | ya correcto | `size_count_and_image_limits_fail_closed_without_leaving_files` |
| attachments | MIME por firma de contenido (PNG/JPEG/WebP/GIF) y no por la extensión declarada | ya correcto | `fake_png_extension_is_not_classified_as_image_by_content` (previa) |
| attachments | Nombres con `NUL`/control o vacíos, y nombres con `..` que no deciden la ruta guardada (`blob-N-sha.ext`) | ya correcto | `file_names_with_nul_or_traversal_never_shape_the_staged_path` |
| attachments | **Etiqueta de `Ref` sin límite y con caracteres de control** | **defecto D1 → corregido** | `ref_label_rejects_control_characters_and_oversize` |
| attachments | **Número de bloques ilimitado en `prepare_blocks`** | **defecto D2 → corregido** | `ordered_document_bounds_the_number_of_blocks` |
| attachments | **`chat-attachments` como enlace simbólico fuera de la raíz** | **defecto D3 → corregido** | `staging_refuses_a_symlinked_attachments_folder_that_escapes_the_root` |
| attachments | Aislamiento A/B: carpetas de staging distintas (`0700`) y limpiar A no borra B | ya correcto | `messages_a_and_b_use_isolated_staging_folders` |
| attachments | `state.db.lock()` durante la E/S | no aplica: el módulo no toma el lock | revisión de código |
| instructions | Lectura por id resuelto contra la allowlist; ids desconocidos, `NUL` o fuera de ámbito fallan cerrados | ya correcto | `unknown_or_out_of_scope_ids_fail_closed` |
| instructions | Carpeta de reglas o archivo del proyecto enlazados fuera del proyecto | ya correcto (`paths::inside`) | `symlinked_rules_folder_or_file_outside_the_project_is_never_read` y `reads_full_text_and_rejects_…` (previa) |
| instructions | Límites de 512 KiB por fuente, 2 000 fuentes y 12 niveles; UTF-8 obligatorio | ya correcto | `reads_full_text_and_rejects_missing_large_binary_and_outside_sources` (previa) |
| instructions | **FIFO o dispositivo como fuente: `open` antes de comprobar el tipo bloquea el hilo** | **defecto D4 → corregido** | `non_regular_sources_fail_closed_without_blocking` |
| instructions | **`state.db.lock()` retenido durante el recorrido y la lectura de disco** | **defecto D5 → corregido** | `source_reads_never_hold_the_writer_lock_during_disk_io` |
| automation | **La idempotencia compara la intención por prefijo (`starts_with`)** | **defecto D6 → corregido** | `idempotent_operation_never_matches_a_different_intent_by_prefix` |
| automation | **Un `kind` inválido en `reserve_operation` viola el CHECK y se informa como `automation_target_busy`** | **defecto D7 → corregido** | `invalid_kind_is_rejected_as_such_and_not_reported_as_busy_target` |
| automation | **Campos sin límite ni filtro de control (incidente, proveedor, destino, SHA, intención, objetivo, política)** | **defecto D8 → corregido** | `reservation_fields_are_bounded_and_free_of_control_characters` |
| automation | **Resumen `observed`, `scope_value` y motivo de revocación sin límite** | **defecto D9 → corregido** | `observed_summary_and_revocation_reason_are_bounded` |
| automation | Frontera de proyecto A/B con la misma clave de incidente: cancelar A no toca B y `status` filtra | ya correcto | `project_a_and_b_with_the_same_incident_key_stay_isolated` |
| automation | Presupuesto por operación (`1 + 3`) que no se rearma con una intención o SHA nuevos; los estados terminales son finales | ya correcto | `operation_budget_cannot_be_rearmed_and_terminal_states_are_final` |
| automation | Kill switch, revocación, incierto y cancelación bloquean nuevas reservas | ya correcto | `kill_switch_revocation_cancellation_and_uncertain_block_new_reservations` (previa) |
| automation | Locks: `kill_switch`, `set_global_paused` y `revoke` liberan el guard antes de `stop_all` (E/S de red) | ya correcto | revisión de código (el temporal muere al final de la sentencia) |

## 3. Defectos rojo → verde

Rojo registrado con `cargo test --lib seguridad_adjuntos_auto` sobre la base, con solo el andamiaje necesario para compilar (constantes y la extracción de `read_source`/`list_sources`, que mantenía el lock durante toda la función): **7 pasadas y 9 fallidas**. Después de corregir: **16/16 pasadas**.

| ID | Rojo observado | Corrección |
|---|---|---|
| D1 | Se aceptaba la etiqueta `"título\0oculto"`, que acababa en el prompt | `MAX_LABEL = 256` caracteres y rechazo de caracteres de control |
| D2 | Se aceptaban 257 bloques de enlace | `MAX_BLOCKS = 256` bloques por mensaje |
| D3 | Con `chat-attachments` → directorio externo, el adjunto se escribía fuera de la raíz | `symlink_metadata` y ruta canónica igual a `raíz/chat-attachments`; si no se cumple, «La carpeta de adjuntos no es segura.» |
| D4 | `read_file` sobre un FIFO no volvía en 5 s | `metadata().is_file()` antes de abrir, y `O_NONBLOCK` en Unix para cerrar el TOCTOU; la comprobación tras abrir se mantiene |
| D5 | `try_lock()` de `state.db` fallaba mientras la lectura estaba bloqueada en disco | `scope()` es la única sección con el lock: resuelve el proyecto y copia `capabilities::installed`. `inventory()` ya no recibe `Connection` y el recorrido y la lectura ocurren sin el lock |
| D6 | La intención `abc` reutilizaba la acción de `abc123ff` | Comparación exacta de `{intent}` en `{intent}-{n}` (`rsplit_once('-')`) |
| D7 | `automation_target_busy: ya existe una mutación activa…` para `kind = "merge"` | Validación de `kind` en `reserve_in_tx`. Solo `SQLITE_CONSTRAINT_UNIQUE` se traduce como destino ocupado |
| D8 | Se aceptaba un incidente de 10 000 caracteres | `validate_request`: incidente y destino ≤ 512, proveedor ≤ 64, objetivo ≤ 1 024, sin caracteres de control; política `[a-z0-9_.-]{1,64}`; SHA `[A-Za-z0-9_.-]{1,128}`; intención ≤ 256 KiB. El rechazo ocurre antes de crear el incidente |
| D9 | Se guardaba un `observed` de 16 384 caracteres | `observed` se recorta a 4 096 caracteres (nunca bloquea una reconciliación). `scope_value` ≤ 512 sin controles y motivo ≤ 1 024 |

Las pruebas que usan SQLite y directorios temporales hacen `drop(conn)`/`drop(db)` antes de `remove_dir_all` (regla de Windows `Os code 32`). Las pruebas de FIFO y de enlaces simbólicos son `#[cfg(unix)]`.

## 4. Conteos exactos

| Paso | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | exit 0 («Already up to date») |
| `pnpm build` | exit 0 |
| `node --experimental-strip-types --test tests/ipcParity.test.ts tests/ipcContract.test.ts tests/browserQaRuntime.test.ts tests/browserQaMontaje.test.ts tests/homeKanbanMontaje.test.ts tests/brainUiMontaje.test.ts` | 10 pruebas: 9 pasan, 0 fallan y 1 se omite (la de Chromium real, que requiere `FILIGRANAS_REAL_BROWSER_QA=1`) |
| Lo mismo con `FILIGRANAS_REAL_BROWSER_QA=1 … tests/browserQaRuntime.test.ts` | 3 pruebas: 3 pasan y 0 fallan (Chromium real con el `runtime.mjs` modificado) |
| `cargo clippy --locked --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings` | exit 0, 0 avisos |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | **893 pasan, 0 fallan y 34 se ignoran** (todas las ignoradas son previas y de otros módulos: proveedores reales, sandbox macOS, bancos de medición) |
| ↳ `attachments::` | 12 pasan (6 previas y 6 `seguridad_adjuntos_auto`), 0 ignoradas |
| ↳ `instructions::` | 8 pasan (4 previas y 4 `seguridad_adjuntos_auto`), 0 ignoradas |
| ↳ `automation::` | 8 pasan (2 previas y 6 `seguridad_adjuntos_auto`), 0 ignoradas |
| ↳ `seguridad_adjuntos_auto` | 16 pasan, 0 ignoradas, ninguna con `#[ignore]` |

El encargo nombra `tests/browserQa.test.ts`, que no existe en la base. Se ejecutaron en su lugar `browserQaRuntime.test.ts` y `browserQaMontaje.test.ts`, que cubren `runtime.mjs`, junto con `brainUiMontaje.test.ts`, que usa el arnés modificado.

## 5. Límites honestos (N/V)

- **`manual` / `assisted` / `auto` y `requireExplicitMerge`** no viven en `automation.rs`. Están en `delivery/delivery_auto.rs`, que queda fuera de la reserva: `require_explicit_merge` siempre es `true` y `max_retries` se limita a `1..=5`. Aquí no se modifican. En `automation.rs` la política del incidente es un texto informativo; ahora tiene formato y longitud acotados.
- **`automation_reconcile` (IPC)** recibe solo `actionId`, sin proyecto. Cualquier vista puede reconciliar una acción de otro proyecto. Exigir el proyecto cambiaría `src/ipc.ts` (prohibido en esta reserva). Queda pendiente para un encargo que incluya el frontend.
- **El índice único de destino activo es global**: un destino externo (zona DNS, app de Coolify) ocupado por A bloquea a B. Es intencional, porque el recurso externo es el mismo.
- **`workspace::project_path`** canonicaliza rutas con `state.db` tomado en los comandos `automation_*` y en `scope()`. Es E/S de metadatos breve y es el patrón común del repositorio, así que no se cambia aquí.
- **El texto de los bloques** del compositor no tiene límite propio de tamaño. Se serializa como JSON y no se pasa por argumentos de proceso, así que no se ha demostrado ningún defecto.
- **En Windows**, la comprobación de D3 compara la ruta canónica (cubre las junctions), pero la prueba es solo Unix. D4 usa `metadata().is_file()` y en Windows no hay `O_NONBLOCK`.
