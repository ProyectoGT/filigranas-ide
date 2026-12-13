# Validación v4.1: contenedores y sandboxes (RF-21, FE-13 · CA-04, CA-08, CA-09; Refs #171 #173 #170)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `sesion/v41-contenedores-rf21`
- **Alcance:** `containers.rs` (DTO Docker de solo lectura y acciones) y `sandbox.rs` (ciclo de vida `sbx`), con pruebas locales deterministas. No se ejecuta, crea ni modifica ningún contenedor real del host, ni se crea una `.app`. La elección entre Docker del sistema e integrado (DEC-08) sigue abierta y no se decide aquí.
- **Modelo efectivo:** el recibo de esta sesión (`opencode.db`, mensaje inicial `msg_26973c04b001qHcTjf3I5572Wy`) registra `deepseek-v4.1-flash-free` de `opencode`, no `opencode-go/glm-5.3` como pedía el encargo. Se deja constancia para que el coordinador decida si el resultado requiere repetirse con el modelo pedido.

## 1. Contraste del código con RF-21 y FE-13

### `src-tauri/src/containers.rs`

| Pieza | Qué hace | Relación |
|---|---|---|
| `run_command` + `ProcessTree` (l. 25-119) | Subproceso acotado por plazo y por 2 MiB de salida; grupo de procesos propio en Unix y *job object* `KILL_ON_JOB_CLOSE` en Windows; el `Drop` mata el árbol también si la futura se cancela | Recursos, cancelación y cleanup (RF-21, CA-08) |
| `classify` (l. 298) | Proyecta `compose`/`linked`/`unlinked` por rutas canónicas del proyecto y asociación manual; el resto de contenedores queda fuera | DTO FE-13 |
| `compose_path_inside` (l. 230) | Traduce rutas WSL2/Docker Desktop y acota al proyecto por ruta canónica; una ruta ya borrada se compara sin admitir `..` | Aislamiento de ámbito (FE-04, CA-08) |
| `failure` (l. 397) | Distingue daemon parado (`stopped`), permiso (`denied`) y error de Docker (`error`) | Error ≠ vacío (FE-13, CA-04) |
| `command_failure` (l. 434) | Traduce fallos del runner: plazo (`timeout`), tope de salida o contención (`error`) y fallo de lanzamiento (`absent`) | Error ≠ CLI ausente (FE-13) |
| `list_with` (l. 485) | Ejecuta `ps`, `inspect`, versión, imágenes y `stats`; devuelve `ok` **solo** si `ps` e `inspect` se leyeron con éxito | Listado vacío válido frente a fallo |
| `ensure_project_owns` | Antes de `start`/`stop`/`restart`/`logs`, vuelve a inspeccionar el contenedor y exige que sea Compose del proyecto o esté vinculado a mano | Un proyecto no gestiona recursos ajenos |

Diseño explícito: los enriquecimientos opcionales (`docker images`, `docker stats`, versión del motor) no convierten un fallo parcial en vacío falso; simplemente no se rellenan, y el estado del catálogo sigue siendo el resultado confirmado de `ps`+`inspect`. La interfaz (`src/`, fuera de la reserva) ya distingue `cargando`, `error` y `dockerStatus !== 'ok'`, y guarda las acciones con una lectura confirmada del mismo proyecto.

### `src-tauri/src/sandbox.rs`

| Pieza | Qué hace | Relación |
|---|---|---|
| `detect_host_sandbox` / `evaluate_diagnostics` | Exige `sbx` certificado v0.55.x, flags de aislamiento, daemon vivo y catálogo JSON; nunca cae a Docker Engine | CA-08, CA-09 |
| `validate_sandbox_mount` / `validate_runtime_id` | Bloquea socket Docker, SSH, `.env`, claves, rutas del sistema, `..` y prefijos de flag | Aislamiento |
| `build_create_args_for_provider` | Creación sin montajes, 2 CPU/2g, skills y MCP off; `shell` deniega toda red y `claude` solo deja la API de Anthropic | Recursos y red |
| `stage_revision` + `StagedRevision` | Exporta solo blobs de un commit exacto (sin `.git`, ignorados, enlaces ni submódulos), con topes de 5 000 archivos y 32 MiB; el `Drop` borra siempre la carpeta temporal | Exportación aislada y cleanup |
| `apply_validated_patch` | Valida todas las rutas reales con `git apply --numstat -z`, rechaza symlinks/submódulos/`.env`/`.git`/trayectorias y exige worktree limpio en el `base_sha`; elimina su parche temporal | Exportación y aislamiento |
| `sandbox_exec` / `sandbox_stop` / `sandbox_remove` | Reclaman la operación en SQLite antes del efecto externo, confirman con el resultado y dejan `uncertain` si no se puede confirmar | CA-04 |
| `register_sandbox_for_provider` / `settle_operation` / `reconcile_absence` | Diario de propiedad: retirar una reserva fallida libera capacidad; la ausencia solo se confirma con un catálogo completo y válido | Cleanup y reconciliación |
| `claude_exec_command` | Solo dentro de `/home/agent/…`, sin credenciales heredadas del host | CA-08 |

## 2. Defectos reales encontrados y corregidos (rojo → verde)

### 2.1 Atribución de un contenedor ajeno por prefijo léxico con `..`

`compose_path_inside` usaba `canonical(raw)`, que cae a la ruta tal cual cuando ya no existe, y después `Path::starts_with`. Como `starts_with` compara componentes sin resolver `..`, un `working_dir` de Compose como `/repo/Bitacola/../Bitacola2` (directorio ya borrado, o etiqueta no canónica) se atribuía al proyecto `/repo/Bitacola`: el contenedor aparecía como `compose` en el proyecto equivocado y pasaba `ensure_project_owns`.

Corrección mínima: si la ruta no se puede canonicalizar, se rechaza cualquier componente `.` o `..` antes de comparar; una ruta inexistente pero limpia dentro del proyecto sigue contando como Compose.

**Rojo observado:** la prueba de proyección devolvió `["bitacola-db-1", "bitacola-db-1-copia", "redis"]` en `compose` (incluía el contenedor de `../Bitacola2`). **Verde:** devuelve `["bitacola-db-1", "redis"]`, el ajeno no aparece en ninguna lista y el contenedor con `config_files` dentro del proyecto (carpeta inexistente) sigue clasificándose bien.

### 2.2 Un límite de salida o un fallo de contención se presentaban como «Docker no instalado»

`run_docker_raw` mapeaba todo fallo del runner distinto de `process_timeout:` a `absent`. Un `process_output_limit` (más de 2 MiB en `docker inspect`) o un `process_containment_failed` se mostraban como CLI ausente, ocultando un error real de lectura y confundiendo el estado con «no hay Docker».

Corrección: `command_failure` separa plazo (`timeout`), tope/contención (`error`) y fallo de lanzamiento (`absent`), con mensaje distinto para cada uno.

**Rojo observado:** con una mutación temporal que devolvía el mapeo anterior, la prueba falló con `left: "absent", right: "error"` para `process_output_limit`. Después de restaurar la corrección pasa.

## 3. Pruebas deterministas añadidas

`src-tauri/tests/contenedores_rf21/` se enlaza desde cada módulo con `#[cfg(test)] #[path = …]`; no es una prueba de integración de Cargo porque la carpeta no tiene `main.rs` ni `mod.rs`. Ninguna prueba nueva lleva `#[ignore]` y ninguna necesita daemon Docker, `sbx`, red ni perfil real. Las consultas Docker se inyectan por la trait privada `DockerCli`, con `SystemDocker` como única implementación de producción.

### DTO y estados (`containers.rs`, 9 pruebas)

| Prueba | Verifica |
|---|---|
| `an_empty_catalog_is_a_valid_ok_listing_but_the_daemon_is_never_queried_for_it_twice` | `ps` vacío ⇒ `ok` válido, sin `inspect`/`stats`; motor y `composeFiles` presentes |
| `disconnection_absence_denial_and_timeout_are_distinct_states_never_an_empty_ok` | `stopped`, `absent`, `denied`, `error` y `timeout` son estados distintos, nunca `ok` ni listas vacías silenciosas; tras el fallo no se consulta nada más |
| `a_runner_limit_or_containment_failure_is_an_error_not_a_missing_cli` | Regresión del defecto 2.2 |
| `a_failed_or_malformed_inspect_after_listing_ids_is_an_error_not_an_empty_listing` | Fallo de `inspect`, JSON roto y forma inesperada ⇒ error, no vacío |
| `compose_linked_and_unlinked_are_scoped_to_the_project_and_no_env_reaches_the_dto` | Proyección exacta, orden, puertos, salud, servicio, vínculo manual, ajeno excluido, `stats` solo de contenedores en marcha del proyecto, claves camelCase y ninguna variable de entorno |
| `engine_detection_failure_keeps_the_container_listing_valid` | Fallo del motor o de imágenes no invalida el catálogo ya leído ni inventa datos |
| `images_are_capped_deduplicated_and_sorted_and_stats_ignore_invalid_lines` | Tope de 40 imágenes, orden estable y tolerancia a líneas inválidas |
| `log_truncation_respects_utf8_boundaries` | Recorte de logs sin romper UTF-8 |
| `a_cancelled_runner_kills_its_whole_process_group` (Unix) | Cancelar la futura mata el grupo completo, no solo el proceso raíz |

### Aislamiento, exportación y cleanup (`sandbox.rs`, 8 pruebas)

| Prueba | Verifica |
|---|---|
| `mounts_runtime_ids_and_create_args_fail_closed_against_host_capabilities` | Rechazo de socket Docker, SSH, `.env`, claves, rutas del sistema, `..`, flags y controles; creación sin montajes con 2 CPU/2g; red `shell` deny-all y hosts extra denegados en `claude` |
| `claude_transport_runs_only_inside_the_guest_checkout_and_strips_host_credentials` | Solo `/home/agent/…`, runtime y proveedor correctos; variables sensibles eliminadas del hijo |
| `secrets_attestation_only_accepts_the_anthropic_proxy_for_claude` | Sin secretos automáticos, custom ni shadowed; solo el proxy `anthropic` |
| `staged_export_uses_the_exact_commit_ignores_dirty_and_ignored_files_and_removes_its_directory` | Exporta el commit exacto, ignora el árbol sucio y `.env`, manifiesto SHA-256, el `Drop` borra la carpeta incluso cuando la exportación se rechaza |
| `staged_export_rejects_links_in_the_revision` (Unix) | Un symlink en la revisión bloquea la exportación |
| `diff_export_rejects_symlinks_submodules_secret_paths_and_dirty_worktrees_without_leaking_temp_patches` | Parches con symlink, submódulo, `.env`, `.git`, `..` o ruta absoluta se rechazan; un worktree sucio exige revisión; el parche temporal nunca queda en disco |
| `a_failed_staging_retires_its_reservation_and_frees_capacity_without_reusing_identity` | Una reserva cuya preparación falla se retira, libera capacidad y no reutiliza su identidad; tope de 2 por host |
| `reconciliation_only_settles_absence_with_a_complete_valid_catalog` | Presencia no retira nada; un catálogo inválido no autoriza retirar; la ausencia completa sí, una sola vez |

## 4. Verificación ejecutada

Todas las órdenes se ejecutaron en el worktree de la rama, con el árbol limpio salvo los archivos de esta entrega:

| Orden | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | **730 pasan, 0 fallan, 34 omitidas** (`#[ignore]` preexistentes, incluidas las de Docker/sbx reales) |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib contenedores_rf21` | **17 pasan, 0 fallan** (9 + 8 nuevas) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Sin avisos |
| `pnpm install --frozen-lockfile` | Sin cambios |
| `pnpm build` | Correcto |
| `cargo clean --manifest-path src-tauri/Cargo.toml` | Ejecutado al terminar, tras pasar pruebas y Clippy |

## 5. Matriz de evidencia

| Requisito | Qué cubre esta entrega | Límite |
|---|---|---|
| RF-21 | DTO de contenedores, creación sin montajes, ejecución acotada, exportación por diff validada, recursos (2 CPU/2g, topes de salida/archivos/bytes) y cleanup del árbol de procesos y de las carpetas temporales | Sin Docker ni microVM reales en esta máquina |
| FE-13 | `compose`/`linked`/`unlinked` con ámbito por proyecto, refresco confirmado por `ps`+`inspect` y error/desconexión/CLI ausente/timeout distintos de un vacío válido | La vista de UI no se modifica (fuera de la reserva) |
| CA-04 | Un fallo de lectura o de operación no simula éxito; la incertidumbre se conserva para reconciliar | Los comandos con `AppHandle` se cubren por sus piezas puras y el diario SQLite |
| CA-08 | Ámbito de rutas, secretos, socket Docker, symlinks/submódulos, credenciales del host, revocación y tope de entornos | Windows y Linux no ejecutados |
| CA-09 | Ciclo `sbx` auditado y sus piezas puras probadas | La certificación real con `sbx` sigue en las pruebas `#[ignore]` existentes |

## 6. Límites y pendientes

- **Docker daemon real:** no se arranca ni se consulta. Las pruebas inyectan la CLI; los escenarios de daemon parado, permiso, plazo y salida excesiva se validan por los mismos estados que produce el código de producción. No se altera ningún contenedor del host del usuario.
- **DEC-08 abierta:** no se decide si Filigranas usa el Docker del sistema o uno integrado. Esta entrega solo respeta el contrato actual (CLI del usuario, sin fallback).
- **`sbx` real:** crear/ejecutar/exportar en una microVM real exige `sbx` v0.55.x instalado y daemon propio; eso son las pruebas `#[ignore]` ya existentes y no se ejecutaron aquí. No se afirma certificación CA-09.
- **UI de contenedores:** `src/` queda fuera de la reserva. La auditoría de lectura confirma que ya distingue carga, error, estado no disponible y vacío; no se cambió ni se recorrió en ventana nativa.
- **Plataforma:** ejecución en macOS arm64. La cancelación por grupo de procesos se prueba solo en Unix; la variante Windows (`job object`) queda a la suite existente y a CI.
- **Enriquecimientos opcionales:** un fallo de `docker images` o `docker stats` no invalida el catálogo confirmado; hoy la UI no consume imágenes. Se documenta como decisión, no como éxito vacío del listado principal.
- **Acciones:** `container_action` anuncia éxito solo tras el código 0 de la CLI; el refresco periódico y la guarda de la UI son preexistentes y no se modificaron.

## 7. Archivos

| Archivo | Cambio |
|---|---|
| `src-tauri/src/containers.rs` | Trait `DockerCli` + `SystemDocker` y `list_with` inyectable; `command_failure` (defecto 2.2); `compose_path_inside` sin atribución por `..` (defecto 2.1); enlace al módulo de pruebas |
| `src-tauri/src/sandbox.rs` | Solo el enlace `#[cfg(test)] #[path = "../tests/contenedores_rf21/sandbox.rs"]` |
| `src-tauri/tests/contenedores_rf21/containers.rs` | Nuevo: 9 pruebas del DTO, estados, límites y cancelación |
| `src-tauri/tests/contenedores_rf21/sandbox.rs` | Nuevo: 8 pruebas de aislamiento, exportación y cleanup |
| `docs/validacion-v41/contenedores-sandbox.md` | Esta evidencia |
