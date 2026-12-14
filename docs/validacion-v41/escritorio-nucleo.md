# Validación v4.1: núcleo de escritorio (RF-02 · RF-17 · RF-19 · RF-28 · RF-30 · CA-04 · CA-08)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `sesion/v41-escritorio-nucleo-v41`
- **Issues:** Refs #172 #173 #175 #170 (no se cierran)
- **Modelo efectivo:** GLM 5.3 (`opencode-go/glm-5.3`), el requerido por el encargo.
- **Alcance:** auditoría de los 6 módulos Rust del núcleo de escritorio (`updates.rs`, `sysmon.rs`, `close_guard.rs`, `files.rs`, `workspace.rs`, `project_identity.rs`) contra `RF-02`, `RF-17`, `RF-19`, `RF-28`, `RF-30`, `CA-04` y `CA-08`. Correcciones solo de defectos reales demostrados antes con prueba roja. Pruebas deterministas en `src-tauri/tests/escritorio_nucleo_v41/`, enlazadas con `#[cfg(test)] #[path]` desde cada módulo, sin tocar `lib.rs`. Sin red, sin actualizador real, sin abrir perfiles del usuario y sin crear `.app`.

## 1. Matriz auditada

| Módulo | Superficie auditada | Requisitos |
|---|---|---|
| `files.rs` | Frontera del proyecto: `paths::inside` canonicaliza y rechaza `..`, absolutos fuera de la raíz y enlaces que escapan; `inside_strict` (vía `resolve_scoped_file`) rechaza además enlaces internos; límites exactos de tamaño (`MAX_TEXT` = 2 MiB, lectura acotada con `take(MAX_TEXT+1)`) y binarios (byte NUL); escritura atómica (temporal propio + `rename` + limpieza en error); precondición de conflicto por SHA-256 (`write_file_versioned`) y por contenido (`write_text` con `previous`) | RF-17, CA-04, CA-08 |
| `workspace.rs` | Descubrimiento y autorización de rutas: `scan` (profundidad 3, sin entrar en repos ni worktrees, sin seguir enlaces), `is_discovered_project` con paridad exacta, `project_path` (travesía, profundidad, categorías ocultas, worktrees enlazados, rutas inexistentes), `clone_target` (URLs y atajo GitHub acotados), `load`/`auto_group` (elecciones manuales respetadas), archivado que no toca disco | RF-02, CA-04, CA-08 |
| `project_identity.rs` | Aislamiento A/B: identidad lógica por ruta registrada (inmutable ante corrupción, sin reasignar), `resolve` con validación estricta de host/proyecto/trabajo (`work_id` normalizado), proyecto archivado y ruta no descubierta no disponibles; migración conservadora con copia previa y fallo explícito | RF-02, CA-04, CA-08 |
| `close_guard.rs` | Seguimiento de estado no guardado con átomos (sin cerrojos envenenables), reentrada de peticiones de cierre, confirmación de la decisión y reconciliación de una salida que no se efectuó | RF-28, CA-04 |
| `updates.rs` | Validación de canal (`stable`/`development`, fallo cerrado), origen de descarga (`TRUSTED_ORIGINS` + controles, travesías y codificaciones), compuerta de instalación: `UpdateOperation` (una operación a la vez), `Execution`/`PROCESS_GATE` (bajo el mismo cerrojo: `INSTALLING` bloquea reservas nuevas), `blockers` (turnos activos, procesos de agentes, actualización de herramientas, archivos sin guardar, terminales y servicios), checkpoint WAL + copia `pre-update` antes de instalar, mensajes de error saneados sin rutas internas | RF-19, RF-30, CA-04, CA-08 |
| `sysmon.rs` | Seguridad numérica: `calc_percent` sin división por cero (total 0 → 0), sin `NaN`/`Inf` (cocientes de enteros finitos, recorte 0–100), sustracciones saturadas ante contadores que se reinician; consultas acotadas (buffers de tamaño fijo en Mach, `sysctlbyname` con `size_of::<u64>()`); `sample` solo usa su propio `Mutex<Option<CpuTicks>>` (recuperado de envenenamiento) y no toca `state.db` | RF-30, CA-04 |

## 2. Defecto corregido (rojo → verde)

**`close_guard.rs`: una confirmación caducada dejaba el cierre abierto para siempre.** `Guard::confirm()` fijaba `confirmed=true` de forma permanente. Si la salida confirmada no llegaba a efectuarse (otro manejador la pospuso o falló, p. ej. una futura `prevent_exit` ajena al guardián), cualquier trabajo sin guardar reportado después cerraba sin preguntar: la autorización de una decisión anterior se heredaba sobre un efecto que nunca ocurrió, contra la propia promesa del módulo («solo después de esa decisión se sale de verdad») y contra CA-04 (reconciliar el efecto pendiente).

Prueba roja antes de la corrección (`close_guard::escritorio_nucleo_v41::stale_confirmation_rearms_when_new_unsaved_work_arrives`):

```text
thread '...' panicked at tests/escritorio_nucleo_v41/close_guard.rs:34:
una confirmación cuya salida no se efectuó debe rearmarse al reportarse trabajo sin guardar
test result: FAILED. 49 passed; 2 failed
```

Corrección (`set_unsaved` rearma la confirmación; `confirm()` sigue siendo incondicional para la salida en curso, y el flujo real de la interfaz no se altera: en «Guardar y cerrar» y «Descartar» se reporta `editorUnsaved(0)` antes de `closeConfirmed`, y en «Conservar borrador» no se reporta nada nuevo, por lo que la salida nunca se bloquea):

```rust
pub fn set_unsaved(&self, count: usize) {
    self.unsaved.store(count, Ordering::SeqCst);
    // Una confirmación anterior solo autorizó aquel cierre concreto; si la
    // salida no llegó a efectuarse, el trabajo recién reportado vuelve a
    // pedir decisión en lugar de heredar la autorización caducada.
    self.confirmed.store(false, Ordering::SeqCst);
}
```

Verde tras la corrección: la misma prueba y toda la suite pasan (§5). La corrida roja inicial tenía un segundo fallo, `clone_target_bounds_addresses_and_names`, que no era defecto del producto sino una expectativa mal escrita por el auditor: `clone_target` recorta la entrada con `trim()` y por eso acepta `owner/repo\n` normalizado a `owner/repo`. Se sustituyó ese caso por un carácter de control interior (`own\ter/repo`), que sí debe rechazarse, y la prueba pasó sin tocar `workspace.rs`.

## 3. Observaciones sin corrección (sin defecto demostrable)

| Observación | Módulo | Por qué no se corrige aquí |
|---|---|---|
| `get_workspace`/`set_root`/`move_project`/`set_archived` ejecutan `load` (con `scan`, un recorrido de disco de profundidad 3) reteniendo `state.db.lock()` | `workspace.rs` (l. 249-273, 363-389) | Defecto de concurrencia real pero no reproducible en prueba unitaria: los wrappers con `AppHandle`/`State` no son invocables sin la app, y reestructurarlos sería un cambio de comportamiento sin rojo. Misma familia que los pendientes H1 registrados para Studio. Se deja documentado |
| `create_project` ejecuta `git init` con `crate::cli::command("git")` en lugar de `crate::cli::command(crate::cli::program("git"))` (como hace `project_clone`): no espera (`wait_update`) a una actualización de herramientas en curso y en Windows no usa la ruta resuelta | `workspace.rs` (l. 407) | Mismo motivo: el comando requiere `AppHandle` y no hay punto de entrada unitario. Efecto peor caso: un `git init` transientemente fallido, con error explícito al usuario |
| En macOS (FS insensible a mayúsculas) una variante de caja (`/raíz/Repo` vs `/raíz/repo`) se registra como identidad distinta del mismo repositorio físico | `project_identity.rs` | La identidad se ancla deliberadamente a la cadena registrada; la interfaz solo alimenta rutas producidas por `scan` (con la caja del disco). Corregirlo exigiría semántica de plegado por plataforma: cambio de contrato, no un rojo→verde acotado |
| `write_text` sin `previous` guarda sin precondición | `files.rs` (l. 58-76) | Contrato documentado del camino legado; el camino versionado (`scoped_write_text`) exige SHA-256 y el editor real (`WindowChrome.saveAll`) siempre pasa `previous`. La frontera de ruta se cumple igual (canonicalización) |
| `update_check` persiste el canal elegido antes de validar la clave pública de la compilación | `updates.rs` (l. 84) | El canal es una preferencia de usuario y la validación posterior falla cerrado con error explícito; no hay pérdida ni fuga |
| `update_install` deja que el error del instalador llegue sin recortar a la interfaz | `updates.rs` (l. 288) | Los mensajes de `blockers` y del gate sí están saneados; recortar el error del plugin exigiría reproducir una instalación real (red + artefacto firmado), N/V |

La compuerta de instalación se auditó completa: toda vía de ejecución activa queda contada (`Execution` en codex/antigravity/p5, `task_runs` abiertos, claude/acp, `cli::updates_running`, `GUARD` del editor, PTYs y servicios), el conteo `EXECUTIONS` es atómico bajo `PROCESS_GATE`, y `INSTALLING` se mantiene durante el reinicio con guarda RAII ante pánico. No se encontró defecto en ella.

## 4. Pruebas añadidas

`src-tauri/tests/escritorio_nucleo_v41/`, enlazado desde cada módulo auditado con `#[cfg(test)] #[path]` (sin modificar `lib.rs`; la carpeta no tiene `main.rs`, así que Cargo no la compila como prueba de integración aparte). Todas deterministas, sin `#[ignore]`, con SQLite y directorios temporales aislados; ninguna abre perfiles reales ni ejecuta red.

| Prueba | Módulo | Verifica |
|---|---|---|
| `counts_drive_intercept_and_repeated_requests_are_idempotent` | close_guard | Conteos dirigen `intercept`; peticiones repetidas son idempotentes |
| `stale_confirmation_rearms_when_new_unsaved_work_arrives` | close_guard | **Rojo→verde del §2**; tras re-decidir, el cierre sigue |
| `concurrent_reports_never_block_or_lose_the_count` | close_guard | 8 hilos reportando sin bloqueos ni pérdida del conteo (átomos `SeqCst`) |
| `session_roots_are_scoped_and_unknown_sessions_fail_closed` | files | `root_for`: sesión aislada delimita su worktree; sin worktree o inexistente fallan cerrado |
| `scoped_paths_isolate_projects_and_block_cross_leaks` | files | A/B: cada identidad solo resuelve dentro de su repositorio; enlaces de A hacia archivos y carpeta de B rechazados; host ajeno rechazado con motivo |
| `archived_project_scoped_files_are_unavailable` | files | Proyecto archivado: `project_archived` y la carpeta queda intacta |
| `size_limits_are_exact_at_max_text` | files | 2 MiB exacto legible/escribible; por encima rechazado sin escribir ni dejar temporales |
| `versioned_save_fails_closed_when_the_file_vanishes` | files | Archivo desaparecido: fallo cerrado, sin recrearlo ni huérfanos |
| `percent_math_stays_finite_and_bounded_at_extremes` | sysmon | Sin NaN/Inf/división por cero; recorte 0–100; contadores reiniciados/envueltos con sustracción saturada |
| `host_sample_reports_bounded_metrics_without_shared_locks` | sysmon | Métricas reales del equipo acotadas y finitas |
| `concurrent_samples_share_the_baseline_without_locks_or_panics` | sysmon | Muestreo concurrente sin bloqueos ni pánicos |
| `sampling_recovers_from_a_poisoned_baseline_lock` | sysmon | Cerrojo de línea base envenenado: `sample` se recupera (`into_inner`) |
| `install_gate_reports_blockers_and_rejects_executions_while_installing` | updates | `blockers` vacío en reposo; turno activo, pendientes del editor y ejecución externa como motivos diferenciados y liberados; `INSTALLING` rechaza ejecuciones con error explícito; `UpdateOperation` sin reentrada |
| `trusted_origins_reject_encoded_and_control_tricks` | updates | Origen confiable contra identidad de usuario, `?`/`#`, caja, controles, travesías claras y codificadas (`%2e`/`%2f`/`%5c` en minúsculas y mayúsculas) |
| `project_path_rejects_escapes_depth_and_unlisted_candidates` | workspace | Travesía, absolutos fuera, inexistente, anidado sin repo, categoría oculta, worktree enlazado, profundidad 4; acepta hijo directo (legado) y repo en categoría |
| `archiving_hides_without_destroying_work_and_preserves_identity` | workspace | Archivar oculta sin tocar disco; A/B/A conserva identidad y estado |
| `manual_grouping_survives_reloads_and_discovery_autogrouping` | workspace | La elección manual de grupo no se sobrescribe al redescubrir; la autogrupación no duplica categorías |
| `sibling_projects_keep_separate_metadata_without_cross_leaks` | workspace | Archivar alfa no afecta a beta; paridad `is_discovered_project`/`scan` |
| `clone_target_bounds_addresses_and_names` | workspace | URLs ssh/https y atajo; rechaza controles, travesía, partes vacías y `-` inicial |
| `work_contexts_cannot_cross_projects_and_rejections_never_write` | project_identity | Trabajo de A no resuelve con identidad de B (y viceversa); host ajeno rechazado; ningún rechazo escribe |
| `registration_is_idempotent_per_path_and_divergent_per_project` | project_identity | Misma ruta → misma identidad; rutas distintas → identidades distintas; registrar no crea carpetas ni autoriza rutas sin repositorio |
| `identity_stays_anchored_to_the_registered_path_string` | project_identity | La identidad se ancla a la cadena registrada y no reasigna la existente |

## 5. Comandos y resultados reales

Apple M4, macOS 27.2.1. Todos desde la raíz del worktree, base `c7d4b42`.

| Comando | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- updates::` | `ok. 4 passed; 0 failed; 1 ignored` (preexistente `release_artifacts_verify`) |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- sysmon::` | `ok. 6 passed; 0 failed` |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- close_guard::` | `ok. 4 passed; 0 failed` |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- files::` | `ok. 12 passed; 0 failed` |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- workspace::` | `ok. 11 passed; 0 failed` |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- project_identity::` | `ok. 14 passed; 0 failed` |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` (completo) | `ok. 735 passed; 0 failed; 34 ignored` (ignorados preexistentes; ninguno nuevo) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Sin avisos, `Finished dev profile in 43.12s` |
| `pnpm install --frozen-lockfile && pnpm build` | `Already up to date` + `✓ built in 2.13s` |

## 6. Límites explícitos (N/V)

- **Actualizador real y firma (RF-19/RF-30):** no se ejecutó red ni el actualizador: `update_check`/`update_download`/`update_install` requieren `AppHandle`, endpoint publicado y artefactos firmados. La firma minisign y la instalación A→B real del SO no se verifican aquí; el camino queda cubierto por la prueba `#[ignore]` preexistente `release_artifacts_verify`, que exige `FILIGRANAS_UPDATER_PUBLIC_KEY` y `RELEASE_ARTIFACT_DIR`.
- **Instalación A→B por plataforma y DEC-09:** instaladores macOS/Windows y Linux completo siguen N/V; DEC-09 (alcance final de Linux) sigue en manos del usuario.
- **Diálogo nativo WKWebView de cierre:** `request`/`on_menu`/`app_menu` y el evento `close-guard` requieren la ventana real; se probó la lógica pura de `Guard`, no la capa nativa. La salida «Salir» desde el Dock usa `terminate:` y sigue documentada como limitación del módulo.
- **Carga real del sistema y notificaciones del SO:** `system_metrics` (con `AppHandle`) y el muestreo sostenido no se midieron; las pruebas usan lecturas reales del equipo pero no simulan carga prolongada. La afirmación «`sample` no retiene `state.db.lock()`» es de inspección de código (`sysmon.rs` no referencia `state.db`), no de medición con la app corriendo.
- **Comandos con `AppHandle`:** los wrappers IPC (`get_workspace`, `set_archived`, `create_project`, `project_clone`, `read_text`, `write_text`, `list_dir`, `scoped_*`, `update_*`, `close_confirmed`) no son invocables sin la aplicación; se probó su lógica residente. Los defectos que solo se manifiestan en el wrapper quedan como observaciones (§3), no como correcciones.
- **Red y perfiles:** ninguna prueba abre perfiles del usuario ni accede a la red; `git clone`/`git init` reales tampoco se ejecutaron (fuera de alcance).
