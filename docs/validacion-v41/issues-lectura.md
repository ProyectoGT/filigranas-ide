# Validación v4.1 — Consulta de issues (RF-18 / LAR-07, Refs #173 #170)

- **Referencias:** RF-18, LAR-07 · Refs #173 #170
- **Base:** `origin/main` @ `f90e25c`
- **Estado del requisito LAR-07:** **Parcial (incremento LISTAR/LEER implementado, verificado y corregido con datos reales)**. Este incremento añade el contrato nativo de solo lectura para listar y leer issues del repositorio GitHub del proyecto, reutilizando la autenticación, el cliente `gh` y la seguridad de `delivery`. Quedan pendientes crear/actualizar issues, vincularlos a tareas/sesión/rama y toda la UI: **LAR-07 no está completo**.

## Corrección con evidencia real (dentro de esta misma entrega)

La revisión con datos reales detectó un defecto en la primera versión del módulo: `gh` expone el `id` de issue como **Node ID textual de GraphQL** (`"I_kwDOVvsjHc8AAAABmvF6Bw"`), no como `databaseId` numérico. El parser original leía `id` con `as_u64`, por lo que el `filter_map` del listado descartaba **todas** las issues reales y convertía una respuesta no vacía en un éxito vacío; la «lectura real única» anterior no había probado un vacío legítimo, sino el defecto. La evidencia del revisor (`gh issue list --repo ProyectoGT/filigranas-ide --state all --limit 1` → `[{"id":"I_kwDOVvsjHc8AAAABmvF6Bw","number":176,"title":"Nueva identidad de Filigranas"}]`) y la confirmación del alias (`gh repo view BilalGates/filigranas-ide` → `ProyectoGT/filigranas-ide`; ambos slugs devuelven las mismas issues) motivaron la corrección.

**Reproducción rojo→verde con el formato real:**

1. **Rojo** (fixtures fieles al payload capturado, contra el parser original): `lists_issues_with_real_node_ids_and_faithful_payload` fallaba con `left: 0, right: 2` (listado real declarado vacío); `nonempty_listing_with_malformed_issue_is_an_explicit_error` y `nonempty_listing_with_disguised_pr_is_an_explicit_rejection` fallaban con ``called `unwrap_err()` on an `Ok` value: []`` (pérdida silenciosa); el detalle fallaba con `GitHub no devolvió el id de la issue`. Antes de eso, el propio compilador ya mostraba el defecto de tipo: `can't compare u64 with &str` — el DTO ni siquiera podía expresar la identidad real.
2. **Verde** (tras la corrección): 13/13 pruebas del módulo en verde, incluidas las nuevas de identidad, y la verificación real con las consultas autorizadas.

## Paridad IPC (ADR-T03), corregida con autorización

El CI del SHA `5fe9efc` (run 49039088442) falló en `tests/ipcParity.test.ts:25`: «Comandos Rust sin wrapper en src/ipc.ts: issues_list_repo, issues_detail». La paridad ADR-T03 exige que todo comando registrado en `generate_handler!` tenga wrapper en `src/ipc.ts` y simulador en `src/mock.ts`. El coordinador autorizó la ampliación mínima imprescindible — solo el grupo/tipos `githubIssues` de esos dos comandos en `src/ipc.ts` y solo sus dos handlers en `src/mock.ts` — sin tocar `localServices` (Opus #207), otros comandos ni relajar el test. Los wrappers y mocks se alinearon con los DTO corregidos (`id` String Node ID textual, repositorio canónico, `authenticated` nullable, errores distinguibles sin falso vacío). Verificación real de este cambio de registro: `node --experimental-strip-types --test tests/ipcParity.test.ts tests/ipcContract.test.ts` → 4/4 en verde, incluida la prueba de paridad que falló en CI; además `pnpm build` re-ejecutado y Rust en verde (62/0/4 ignoradas en `delivery::`). Sin UI todavía.

## Alcance implementado

| Archivo | Propósito |
| --- | --- |
| `src-tauri/src/delivery/github_issues.rs` | Módulo nuevo y exclusivo: comandos `issues_list_repo` (LISTAR vía `gh issue list --state open\|closed\|all --limit <1..100>`) e `issues_detail` (LEER vía `gh issue view`), DTOs propios con `id` String (Node ID textual), clasificación de errores distinguible, identidad canónica observada, pruebas con transporte controlado (fixtures fieles al payload real capturado) y una prueba real `#[ignore]` de solo lectura (listado + detalle + alias). Sin mutaciones, sin esquema ni almacenamiento paralelo. |
| `src-tauri/src/delivery/mod.rs` | Solo la declaración `pub mod github_issues;`. |
| `src-tauri/src/lib.rs` | Solo el import del módulo y el registro de los dos comandos junto a los de `github_pr` (ámbito `main_webview_only`). |
| `src/ipc.ts` | Solo el grupo nuevo `githubIssues` con los wrappers `listRepo`/`detail` y los tipos `IssueSummary`/`IssueDetail`/`RepoIssues`/`RepoIssue` alineados con los DTO corregidos (`id` String, `canonical`, `authenticated` nullable). Añadido con autorización expresa del coordinador tras el fallo de paridad ADR-T03 en CI; `localServices` (Opus #207), otros comandos y el resto del archivo quedaron intactos. |
| `src/mock.ts` | Solo los handlers `issues_list_repo` e `issues_detail` en paridad con los DTO corregidos (Node ID textual, repositorio canónico, errores distinguibles sin falso vacío). |
| `docs/validacion-v41/issues-lectura.md` | Esta evidencia. |

Reutilizado sin modificar: `api::gh_checked` (timeout 90 s, límite 8 MiB, cooldown de rate-limit y clasificación de errores), `pr::run` (argumentos vectoriales, sin shell interpolado, `GH_PROMPT_DISABLED`, `GIT_TERMINAL_PROMPT=0`), `github_pr::repo_slug` (resolución `owner/name` desde `origin`), `github_login::authenticated()`, `background_read` y `workspace::project_path`.

## Contrato

- **Identidad real:** cada issue lleva `id` como **Node ID textual de GraphQL** (p. ej. `I_kwDOVvsjHc8AAAABmvF6Bw`), estable entre consultas, junto a `number` (secuencial por repositorio), `title`, `state` (`OPEN`/`CLOSED`), `stateReason`, `url`, `author`, `labels`, marcas de tiempo y `commentsCount`.
- **Contexto para consumidores posteriores:** `RepoIssues`/`RepoIssue` incluyen `project`, `repository` (slug pedido desde `origin`), `canonical` (nombre canónico observado vía `gh repo view --json nameWithOwner`, `None` si no se pudo observar), `owner`, `repo`, `authenticated`, `fetchedAt`.
- **Parsing estricto, sin simulación de éxito:** una respuesta no vacía con una entrada mal formada es un **error explícito** (`unknown` con el campo que falta), nunca un listado vacío; solo un array vacío real es un listado vacío (`errorKind: null`). Una PR disfrazada en el listado o en el detalle se **rechaza explícitamente** (`validation_or_conflict`) sin inventar datos, y el detalle comprueba que el número devuelto coincide con el consultado.
- **Sesión observada, no inferida:** `authenticated` es `Option<bool>`: `Some(true)` solo cuando el transporte funcionó, `Some(false)` cuando el proveedor rechazó por credenciales (`auth_required`) y `None` (desconocido) en fallos de red/CLI donde no se pudo observar nada.
- **Paginación/límite explícitos:** `limit` obligatorio en 1..=100 (por defecto 40) y `state` explícito (`open`/`closed`/`all`, por defecto `open`, valor de `gh`); valores fuera de contrato se rechazan sin sustitución silenciosa. `gh` pagina internamente hasta el límite pedido y `limitReached` indica que puede haber más issues sin listar.

## Criterios comprobados

1. **Listado con el formato real** (`lists_issues_with_real_node_ids_and_faithful_payload`): fixture fiel al payload capturado (`"I_kwDOVvsjHc8AAAABmvF6Bw"`, #176, «Nueva identidad de Filigranas»); la llamada a `gh` lleva `--repo`, `--state` y `--limit` explícitos; dos issues se analizan completas (Node ID, etiquetas, autor, `stateReason`, `closedAt`, comentarios como array o contador).
2. **Respuesta no vacía con entradas mal formadas = error explícito** (`nonempty_listing_with_malformed_issue_is_an_explicit_error`): nunca se descarta en silencio ni se declara vacío; el mensaje nombra el campo que falta.
3. **PR disfrazada = rechazo explícito** (`nonempty_listing_with_disguised_pr_is_an_explicit_rejection`, `detail_rejects_prs_disguised_as_issues`): `gh issue list`/`view` nunca devuelven PRs; si apareciera una, el contrato la rechaza con `validation_or_conflict` sin presentarla como issue.
4. **Detalle completo y verificado** (`detail_parses_body_labels_and_milestone_and_verifies_number`): cuerpo, hito, etiquetas y contador de comentarios analizados; número devuelto verificado contra el consultado; número inconsistente o payload incompleto rechazados (`detail_rejects_number_mismatch_and_incomplete_payload`).
5. **Resultado vacío real vs error** (`empty_result_is_success_without_simulated_data`, `unexpected_payload_shape_is_an_error_not_an_empty_list`): `[]` es éxito vacío; un payload con forma inesperada es error `unknown`, nunca un listado vacío inventado.
6. **Errores de transporte propagados sin éxito** (`transport_errors_propagate_classified_without_success`): sin sesión (`gh auth login`) clasifica `auth_required`; timeout de red clasifica `network_or_timeout`; binario ausente clasifica `cli_unavailable` (`no such file or directory`). Nota honesta: el clasificador compartido reutilizado mapea el texto `executable file not found in $PATH` a `not_found` (regla `contains("not found")`); se documenta el comportamiento heredado en lugar de modificar `classify_cli_error`, fuera de la reserva de este encargo.
7. **Sesión observada, no inferida** (`observed_auth_distinguishes_rejection_from_unknown`): `auth_required` → `Some(false)`; red, rate-limit, CLI ausente y desconocido → `None`. Nunca se infiere sesión activa por descarte.
8. **Identidad canónica vía alias** (`canonical_name_resolved_via_repo_view_or_unknown`): `gh repo view --json nameWithOwner` observa el nombre canónico conservando el slug pedido; observación fallida o ilegible → `None` (desconocido), sin inventar.
9. **Validaciones explícitas** (`state_filter_and_limit_are_validated_explicitly`, `local_resolution_errors_are_distinguishable`): `open`/`closed`/`all` aceptados (por defecto `open`), otros valores y mayúsculas rechazados; límite 1..=100 (por defecto 40), 0 y 101 rechazados; fallos locales clasificados en `no_remote` / `not_github` / `resolution_failed`.
10. **Lectura real autorizada (listado + detalle + alias):** `real_github_issues_read_only` (`#[ignore]`) ejecutó tres consultas reales de solo lectura con la sesión activa de `gh`: alias (`REPO_ALIAS: pedido=bilalgates/filigranas-ide canonico=ProyectoGT/filigranas-ide`), listado completo (`ISSUES_REAL: count=9`, con #176 [OPEN] «Nueva identidad de Filigranas» y `#173` entre las devueltas) y detalle de la primera issue (`DETAIL_REAL: #176 id=I_kwDOVvsjHc8AAAABmvF6Bw`, con `id` y número coincidentes con el listado). La prueba afirma explícitamente que un listado vacío de este repositorio sería un defecto de parsing.

## Ejecuciones de verificación

- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib delivery::github_issues` → **13 pasadas, 0 fallidas, 1 ignorada** (antes de la corrección: 5 fallidas en rojo con el formato real).
- Consultas reales autorizadas, una sola ejecución de `real_github_issues_read_only` → 1 pasada con las tres lecturas (alias + listado + detalle) descritas arriba; sin mutaciones ni consumo de IA.
- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib delivery::` → 62 pasadas, 0 fallidas, 4 ignoradas (subsistema tocado, sin repetir la suite completa).
- `cargo clippy --locked --offline --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` → sin avisos.
- `cargo build --locked --offline --manifest-path src-tauri/Cargo.toml` → correcto.
- `node --experimental-strip-types --test tests/ipcParity.test.ts tests/ipcContract.test.ts` → **4/4 pasadas**, incluida la paridad ADR-T03 que falló en CI en `5fe9efc`.
- `pnpm install --frozen-lockfile` + `pnpm build` (raíz) → correcto; el build se re-ejecutó tras añadir el registro IPC.

## Límites y trabajo pendiente para cerrar LAR-07

- **LAR-07 incompleto por diseño de este encargo:** falta crear/actualizar issues (mutaciones), vincular issues a tareas/sesión/rama y toda la UI. Este incremento solo entrega LISTAR/LEER de solo lectura; no se declara LAR-07 completo.
- **Frontend limitado al registro IPC:** `src/ipc.ts` y `src/mock.ts` solo recibieron el grupo `githubIssues` y sus dos handlers (autorización expresa del coordinador tras el fallo de paridad ADR-T03 en CI); `localServices` (Opus #207), `app/store.ts`, `Tools.tsx`, proveedores y otros comandos quedaron intactos. La UI y los consumidores visuales siguen pendientes; los DTO están listos en camelCase.
- **Comentarios:** solo se expone `commentsCount`; listar cuerpos de comentarios queda para un incremento posterior.
- **Paginación:** `gh issue list` pagina internamente hasta el `limit` explícito; no hay parámetro de página (el CLI no lo ofrece) y `limitReached` es la señal disponible de que puede haber más.
- **Identidad canónica best-effort:** las consultas usan el slug resuelto de `origin` (el alias funciona: mismo listado en ambos slugs, confirmado por el revisor y por la lectura real) y `canonical` expresa el nombre observado; si la observación falla se declara `None`, nunca se inventa. No se modifica el remoto Git ni el `repo_slug` común.
- **Sin almacenamiento:** no hay caché en SQLite de issues ni migración nueva; cada consulta lee en vivo, igual que `pr_list_repo`.
- **Validación nativa:** no se creó ni reemplazó la aplicación `.app`, ni se usaron perfiles reales o secretos; la sesión de `gh` existente se usó solo para las lecturas reales autorizadas.
