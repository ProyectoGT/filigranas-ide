# Validación v4.1 — Consulta de issues (RF-18 / LAR-07, Refs #173 #170)

- **Referencias:** RF-18, LAR-07 · Refs #173 #170
- **Base:** `origin/main` @ `f90e25c`
- **Estado del requisito LAR-07:** **Parcial (incremento LISTAR/LEER implementado y verificado)**. Este incremento añade el contrato nativo de solo lectura para listar y leer issues del repositorio GitHub del proyecto, reutilizando la autenticación, el cliente `gh` y la seguridad de `delivery`. Quedan pendientes crear/actualizar issues, vincularlos a tareas/sesión/rama y toda la UI: **LAR-07 no está completo**.

## Alcance implementado

| Archivo | Propósito |
| --- | --- |
| `src-tauri/src/delivery/github_issues.rs` | Módulo nuevo y exclusivo: comandos `issues_list_repo` (LISTAR vía `gh issue list --state open\|closed\|all --limit <1..100>`) e `issues_detail` (LEER vía `gh issue view`), DTOs propios (`IssueSummary`, `IssueDetail`, `RepoIssues`, `RepoIssue`), clasificación de errores distinguible, pruebas con transporte controlado y una prueba real `#[ignore]` de solo lectura. Sin mutaciones, sin esquema ni almacenamiento paralelo. |
| `src-tauri/src/delivery/mod.rs` | Solo la declaración `pub mod github_issues;`. |
| `src-tauri/src/lib.rs` | Solo el import del módulo y el registro de los dos comandos junto a los de `github_pr` (ámbito `main_webview_only`). |
| `docs/validacion-v41/issues-lectura.md` | Esta evidencia. |

Reutilizado sin modificar: `api::gh_checked` (timeout 90 s, límite 8 MiB, cooldown de rate-limit y clasificación de errores), `pr::run` (argumentos vectoriales, sin shell interpolado, `GH_PROMPT_DISABLED`, `GIT_TERMINAL_PROMPT=0`), `github_pr::repo_slug` (resolución `owner/name` desde `origin`), `github_login::authenticated()`, `background_read` y `workspace::project_path`.

## Contrato

- **IDs estables:** cada issue lleva `id` (databaseId de GitHub, estable entre consultas) y `number` (secuencial por repositorio), además de `title`, `state` (`OPEN`/`CLOSED`), `stateReason`, `url`, `author`, `labels`, marcas de tiempo y `commentsCount`.
- **Contexto para consumidores posteriores:** `RepoIssues`/`RepoIssue` incluyen `project`, `repository` (slug), `owner`, `repo`, `authenticated`, `fetchedAt`.
- **Paginación/límite explícitos:** `limit` obligatorio en 1..=100 (por defecto 40) y `state` explícito (`open`/`closed`/`all`, por defecto `open`, valor de `gh`); valores fuera de contrato se rechazan sin sustitución silenciosa. `gh` pagina internamente hasta el límite pedido y `limitReached` indica que puede haber más issues sin listar.
- **Errores distinguibles, sin simular éxito:** `errorKind` expone `no_remote` / `not_github` (fallos locales de resolución, con `repository: null`), `auth_required` (sin credenciales), `network_or_timeout` / `server_error` / `rate_limited` (red/transporte), `cli_unavailable`, `not_found`, `validation_or_conflict`, `unknown`; `errorKind: null` solo en éxito, incluido el **resultado vacío real** (`issues: []` con `error: null`).
- **Sin PRs disfrazadas:** `gh issue list`/`gh issue view` nunca devuelven Pull Requests; el contrato lo verifica defensivamente (entrada con `pullRequest` o url `/pull/` se descarta en listado y se rechaza con error en detalle) y comprueba que el número devuelto coincide con el consultado.

## Criterios comprobados

1. **Listado con transporte controlado** (`lists_issues_with_explicit_state_and_limit_and_drops_disguised_prs`): la llamada a `gh` lleva `--repo`, `--state` y `--limit` explícitos; dos issues reales se analizan completas (id, etiquetas, autor, `stateReason`, `closedAt`, comentarios como array o contador); una PR disfrazada y una entrada mal formada se descartan sin contabilizarse.
2. **Detalle con transporte controlado** (`detail_parses_body_labels_and_milestone_and_verifies_number`): `gh issue view` con número y repo explícitos; cuerpo, hito, etiquetas y contador de comentarios analizados; número devuelto verificado contra el consultado.
3. **PR disfrazada rechazada** (`detail_rejects_prs_disguised_as_issues`) y **número inconsistente o payload incompleto rechazados** (`detail_rejects_number_mismatch_and_incomplete_payload`): nunca se devuelve un éxito parcial.
4. **Errores propagados sin simular éxito** (`transport_errors_propagate_classified_without_success`): sin sesión (`gh auth login`) clasifica `auth_required`; timeout de red clasifica `network_or_timeout`; binario ausente clasifica `cli_unavailable` (`no such file or directory`). Nota honesta: el clasificador compartido reutilizado mapea el texto `executable file not found in $PATH` a `not_found` (regla `contains("not found")`); se documenta el comportamiento heredado en lugar de modificar `classify_cli_error`, fuera de la reserva de este encargo.
5. **Resultado vacío real vs error** (`empty_result_is_success_without_simulated_data`, `unexpected_payload_shape_is_an_error_not_an_empty_list`): `[]` es éxito vacío; un payload con forma inesperada es error `unknown`, nunca un listado vacío inventado.
6. **Validaciones explícitas** (`state_filter_and_limit_are_validated_explicitly`, `local_resolution_errors_are_distinguishable`): `open`/`closed`/`all` aceptados (por defecto `open`), otros valores y mayúsculas rechazados; límite 1..=100 (por defecto 40), 0 y 101 rechazados; fallos locales clasificados en `no_remote` / `not_github` / `resolution_failed`.
7. **Lectura real única (permitida una sola consulta):** `real_github_issues_read_only` (marcada `#[ignore]`) ejecutó una única consulta `gh issue list --state all --limit 100` con la sesión activa de `gh` sobre el slug resuelto de `origin` de este checkout. Resultado observado: **éxito HTTP con 0 issues** (`repo=bilalgates/filigranas-ide`), es decir, el camino real de «resultado vacío» funcionó sin simular datos y sin cambios externos ni consumo de IA.

## Ejecuciones de verificación

- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib delivery::github_issues` → 9 pasadas, 0 fallidas, 1 ignorada (la real).
- La consulta real una sola vez: `cargo test ... --lib delivery::github_issues::tests::real_github_issues_read_only -- --ignored --nocapture` → 1 pasada (`ISSUES_REAL: repo=bilalgates/filigranas-ide count=0`).
- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib delivery::` → 58 pasadas, 0 fallidas, 4 ignoradas (subsistema tocado, sin repetir la suite completa).
- `cargo clippy --locked --offline --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` → sin avisos.
- `cargo build --locked --offline --manifest-path src-tauri/Cargo.toml` → correcto.
- `pnpm install --frozen-lockfile` + `pnpm build` (raíz) → correcto; el frontend no se modificó.

## Límites y trabajo pendiente para cerrar LAR-07

- **LAR-07 incompleto por diseño de este encargo:** falta crear/actualizar issues (mutaciones), vincular issues a tareas/sesión/rama y toda la UI. Este incremento solo entrega LISTAR/LEER de solo lectura; no se declara LAR-07 completo.
- **Frontend omitido:** no se añadió módulo cliente porque `src/ipc.ts` está reservado a otro escritor (Opus localServices) y la UI queda pendiente; los DTO se serializan en camelCase listos para el consumidor futuro.
- **Ambigüedad del repositorio consultado:** el historial de PRs y merges del proyecto referencia `ProyectoGT/filigranas-ide` (p. ej. «Merge pull request #204 from ProyectoGT/…» en `f90e25c`), mientras que `origin` de este checkout es `https://github.com/BilalGates/filigranas-ide.git`, que `repo_slug` resuelve como `bilalgates/filigranas-ide` (la misma resolución que ya usan `pr_list_repo`/`pr_detail`). La única consulta real permitida devolvió éxito con 0 issues sobre ese slug; no se distingue con los datos disponibles si el tracker con los issues del proyecto (p. ej. #170/#173) está en `ProyectoGT/filigranas-ide` (fork/redirección de `origin`, o issues cerradas desde la revisión del 9/12). El contrato devuelve siempre el resultado real del slug resuelto, sin inventar issues; decidir la selección de repositorio (origin vs upstream) corresponde al incremento de UI/vinculación.
- **Comentarios:** solo se expone `commentsCount`; listar cuerpos de comentarios queda para un incremento posterior.
- **Paginación:** `gh issue list` pagina internamente hasta el `limit` explícito; no hay parámetro de página (el CLI no lo ofrece) y `limitReached` es la señal disponible de que puede haber más.
- **Sin almacenamiento:** no hay caché en SQLite de issues ni migración nueva; cada consulta lee en vivo, igual que `pr_list_repo`.
- **Validación nativa:** no se creó ni reemplazó la aplicación `.app`, ni se usaron perfiles reales o secretos; la sesión de `gh` existente se usó solo para la lectura única autorizada.
