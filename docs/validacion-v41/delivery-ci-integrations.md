# Validación V41 · `delivery` (CI, post-merge, login, health, capability) e `integrations`

Encargo LAR-09 / LAR-10 / RF-23 / H1 (B-05), CA-04 y CA-08. Base `7e15f06`. Rama
`BilalGates/v41-delivery-ci-integrations`. Refs #172 #175 #170.

Todas las pruebas son deterministas y funcionan sin red ni GitHub, Coolify o Cloudflare reales.
Usan SQLite en memoria o temporal, repositorios y carpetas temporales, procesos locales y
servidores HTTP en loopback. No se añadió ningún `#[ignore]`. Antes de cada `remove_dir_all` se
hace `drop(conn)` o `drop(db)` explícito, para Windows. Las pruebas viven en
`src-tauri/tests/delivery_ci_integrations/` y se enlazan con `#[path]` desde cada módulo, sin tocar
`lib.rs`.

## Defectos encontrados (rojo → verde)

En la fase roja fallaron 12 pruebas y pasaron 7 de cobertura (`7 passed; 12 failed`). En la fase
verde pasaron 19 de 19.

| # | Módulo | Defecto | Prueba |
|---|--------|---------|--------|
| 1 | `health.rs` | H1: `scope` y `stored_scope` validaban el proyecto en disco (`project_path`) con `state.db` tomado, en `health_list`, `health_file`, `health_import`, `health_run`, `health_resolve` y `health_ci`. | `h1_scope_validates_the_project_on_disk_without_holding_the_db_lock` |
| 2 | `health.rs` | LAR-10: un SARIF con `revisionId` en mayúsculas no se correlacionaba con el `headRefOid` en minúsculas. Sus errores no bloqueaban la puerta de merge. | `lar10_gate_correlates_the_sha_regardless_of_case` |
| 3 | `health.rs` | `gate_summary` entraba en pánico al cortar un SHA no ASCII (`&head_sha[..7]`). | `lar10_gate_never_panics_on_a_non_ascii_sha` |
| 4 | `post_merge.rs` | LAR-10: una PR desde un fork (`isCrossRepository`) habilitaba borrar `origin/<rama>` y la rama local homónima. Esas ramas son trabajo ajeno a la PR. Tampoco se comprobaba que GitHub devolviera la PR pedida. | `lar10_a_fork_pr_never_authorizes_deleting_a_same_named_local_branch` |
| 5 | `post_merge.rs` | H1: `delivery_cleanup_preview` y `delivery_cleanup_execute` validaban la ruta con `state.db` tomado. | `h1_cleanup_resolves_the_project_without_holding_the_db_lock_and_only_counts_its_sessions` |
| 6 | `ci.rs` | LAR-09: un `headRefOid` no hexadecimal o no ASCII provocaba pánico. Un prefijo corto (por ejemplo de 16 caracteres) habilitaba el autofix sin un SHA completo correlacionable. | `lar09_a_non_hex_or_partial_head_never_panics_nor_enables_autofix` |
| 7 | `ci.rs` | LAR-09: `fetch_sha_ci_diagnosis` aceptaba prefijos de 7 caracteres, que pueden ser ambiguos, y llamaba a `gh` con ellos. | `lar09_sha_ci_queries_require_a_full_sha_before_running_gh` |
| 8 | `ci.rs` | `mark_stale_attempts` marcaba como obsoleto el intento del mismo commit si cambiaban las mayúsculas, y con un SHA no válido marcaba todos. | `lar09_stale_attempts_are_scoped_to_project_and_pr_and_ignore_sha_case` |
| 9 | `capability.rs` | `github.ci` declaraba obsoleto el mismo commit escrito en mayúsculas y entraba en pánico con un `head_sha` no ASCII. | `lar09_expected_sha_is_compared_exactly_but_case_insensitively`, `lar09_untrusted_shas_never_panic` |
| 10 | `integrations/operations.rs` | H1: todos los comandos `integrations_*` validaban el proyecto en disco dentro de `ctx.db(...)`. | `h1_integration_commands_validate_the_project_without_holding_the_db_lock` |
| 11 | `github_login.rs` | RF-23: el error de `gh auth logout` se devolvía tal cual a la interfaz y podía repetir un token (`gho_…`, `ghp_…`, `github_pat_…` o `Bearer …`). | `rf23_logout_errors_never_echo_tokens` |

Correcciones:

- Hay un único criterio de SHA, `ci::full_sha`: 40 o 64 caracteres hexadecimales, normalizados a minúsculas. Lo usan CI, health y la comparación de intentos.
- Las rutas se validan con `workspace::project_path_db`: la E/S de disco se hace fuera del lock y la raíz se reconfirma después.
- Los SHA se acortan con `chars().take(7)` en vez de cortar por bytes.
- `parse_pr_snapshot` falla de forma cerrada si la PR es de un fork, si falta el dato o si el número no coincide.
- Se redactan los tokens en el error de cierre de sesión.

Además se ajustaron dos fixtures del propio `ci.rs` que usaban SHA ficticios (`sha_old` y uno de 16
caracteres): ahora usan SHA completos.

## Cobertura añadida, ya en verde en la base

- `http.rs` (servidores loopback):
  - Una 307 no se sigue, ni hacia otro puerto loopback.
  - Una respuesta troceada (*chunked*) se corta al superar `max_response`.
  - El plazo también corta un cuerpo lento.
  - Se rechazan `ftp`, `ws`, `wss`, `data`, `javascript`, `gopher`, `http` hacia una IPv4 mapeada, `[::]` y `http` hacia una red privada.
  - Un error nunca repite las credenciales de la URL.
- `github_login.rs`:
  - Los resultados completado, error y cancelado se distinguen.
  - Una cancelación prevalece sobre la salida del proceso.
  - `shutdown` cancela el intento en curso.
- `operations.rs` (A/B): las acciones de A no se listan, ni se reanudan, ni se revisan, ni se cancelan desde B. La acción de A queda intacta.
- `legacy_credentials.rs`:
  - Las conexiones `coolify.token.a` y `coolify.token.b` se guardan por separado en el llavero.
  - El estado nunca lleva el valor.
  - La segunda pasada es idempotente.

## Verificación (tras la última edición)

| Paso | Resultado |
|------|-----------|
| `pnpm install --frozen-lockfile` | `Already up to date`, salida 0 |
| `pnpm build` | `✓ built`, salida 0 |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | `test result: ok. 922 passed; 0 failed; 34 ignored` (los 34 `#[ignore]` ya existían) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | `Finished`, 0 avisos, salida 0 |

## Límites (N/V)

- **`CheckLog`.** La redacción y el límite de los logs de CI viven en `github_pr.rs::redact_log`, un archivo prohibido en este encargo. Se revisó en solo lectura:
  - Recorta a 120 KiB por el final.
  - Redacta líneas con `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`, `AKIA`, `-----BEGIN ` y `authorization: bearer`.
  - No cubre `Bearer` sin la cabecera `Authorization`, ni `token=`, `password=` o `xox*-`. Queda pendiente para el dueño de `github_pr.rs`.
- **Reejecución de CI.** `pr_rerun_checks` está en `github_pr.rs` y el límite de intentos de autofix en `delivery_auto.rs`, ambos prohibidos. `capability.rs` declara `github.ci.rerun` y `github.ci.autofix`, pero `execute` las rechaza (`integration_operation_unavailable`). No se verificó ningún límite de reejecución.
- **`pr_check_log` y la fusión por número** (`github_pr.rs`) siguen llamando a `project_path` con `state.db` tomado. Es el mismo patrón H1 corregido aquí, pero el archivo está fuera de ámbito.
- **Comprobaciones locales fallidas en la puerta.** `gate_summary` cuenta `failed_checks` en el mismo SHA, pero solo bloquea por errores SARIF abiertos. Que una comprobación local fallida no bloquee la integración es una decisión de producto y no se cambió.
- **Credenciales heredadas.** Son globales del perfil, no de cada proyecto: la frontera A/B se aplica entre conexiones (`inst-a` e `inst-b`), no entre proyectos.
- No se hizo ninguna llamada real a GitHub, Coolify ni Cloudflare. La prueba `real_github_read_only_verification`, que ya existía, sigue con `#[ignore]`.
