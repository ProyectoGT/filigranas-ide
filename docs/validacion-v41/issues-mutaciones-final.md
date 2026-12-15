# Validación v4.1: crear y actualizar issues (RF-18 / LAR-07, Refs #172 #175 #170)

- **Base:** `origin/main` @ `d0badb1`.
- **Estado de LAR-07:** **Parcial.** Esta entrega añade crear y actualizar issues con resultado verificado y su contrato IPC. Ya estaban listar y leer (`issues-lectura.md`) y la UI de lectura (`issues-ui-lar07.md`). Falta vincular issues a tarea, sesión o rama (unidad siguiente `github_issue_links`) y la UI de mutación.

## Alcance

| Archivo | Cambio |
| --- | --- |
| `src-tauri/src/delivery/github_issue_mutations.rs` | Módulo nuevo: comandos `issues_review_create`, `issues_create`, `issues_review_update` e `issues_update`, más 14 pruebas con transporte `gh` controlado. |
| `src-tauri/src/delivery/github_issues.rs` | Solo cambia la visibilidad a `pub(super)` de 7 helpers de lectura (`fetch_issue_detail`, `error_kind_id`, `GhExec`…) para reutilizarlos. La lógica y los DTO de lectura quedan igual. |
| `src-tauri/src/delivery/mod.rs`, `src-tauri/src/lib.rs` | Declaran el módulo y registran los 4 comandos. |
| `src/ipc.ts`, `src/mock.ts` | Añaden los tipos `IssueCreateInput`, `IssueUpdateInput` e `IssueMutationResult`, cuatro wrappers en `githubIssues` y sus simuladores. |
| `tests/issuesMutacionesIpc.test.ts` | Prueba nueva de paridad entre los campos de Rust y TS, los wrappers, los simuladores y los valores de `outcome`. |

No se toca `github_pr.rs`, `Tools.tsx`, `runtime.mjs` ni los arneses compartidos. No hay esquema ni almacenamiento nuevo.

## Contrato

**Aprobación.** Sigue la política existente de `approval::Approvals`:

1. `issues_review_*` valida la petición y devuelve un `Review`. En una actualización, antes lee la issue, rechaza las PR y los números inexistentes, y conserva solo los cambios efectivos.
2. La intención queda ligada al proyecto y al repositorio. En una creación incluye título, cuerpo, etiquetas y marcador. En una actualización incluye número, Node ID, `updatedAt` observado y los cambios.
3. El código que se teclea son los 12 primeros hex del SHA-256 de esa intención.
4. `issues_create` o `issues_update` reconstruye la intención con el estado actual y la consume una sola vez. Si la issue cambió desde la revisión, `updatedAt` es distinto y la aprobación se rechaza con «la operación cambió o caducó».

**Validación.**

- Título: obligatorio, de una línea y con un máximo de 256 caracteres.
- Cuerpo: máximo de 65 000 caracteres, sin el marcador reservado y con saltos de línea normalizados.
- Etiquetas: no vacías, sin comas (`gh` las separa por comas), con un máximo de 50 caracteres y 20 por operación, y sin duplicados aunque cambien las mayúsculas.
- Estado: `state` admite `open` o `closed`. `stateReason` admite `completed` o `not_planned`, y solo al cerrar.
- Se rechaza añadir y quitar la misma etiqueta, pedir cerrar con otro motivo una issue ya cerrada y cualquier petición sin efecto («ya está como se pide»).

**Sin duplicados.** Al crear, se añade al final del cuerpo un comentario HTML invisible, `<!-- filigranas-issue:<16 hex> -->`, derivado del repositorio, el título, el cuerpo y las etiquetas. Antes de crear, se busca ese marcador entre las 50 issues más recientes con `gh issue list --state all`, que ordena por fecha de creación sin depender del índice de búsqueda.

- Si la issue ya existe, se devuelve `already_existed` y no se crea otra.
- Si la comprobación falla, no se crea nada y se informa del error.
- Una actualización del cuerpo conserva el marcador.

**Sin reintentos automáticos.** Cada `gh issue create`, `edit`, `close` o `reopen` se ejecuta una sola vez. Después del fallo:

- Se reconcilia leyendo GitHub.
- Si la lectura acredita el efecto, el resultado es `reconciled` con `confirmed: true`.
- Si GitHub rechazó definitivamente la operación (credenciales, permisos, recurso inexistente o validación) y no hay efecto, el comando devuelve un error.
- En cualquier otro caso (red, 5xx, CLI o desconocido), el resultado es `uncertain` con `confirmed: false` y el error clasificado. Nunca es un éxito.

**Lectura posterior.** Después de cada mutación se lee la issue con `gh issue view`, que rechaza las PR, y se comprueba el Node ID, el título, el cuerpo, el estado, el motivo y las etiquetas.

- Si la issue se creó pero no se puede leer, se devuelve `created` con `confirmed: false`, el número y la URL que imprimió `gh`.
- Si GitHub aceptó los cambios pero la lectura no los refleja, el resultado es `uncertain`.

**DTO `IssueMutationResult`.** Campos `project`, `repository`, `action`, `outcome` (`created`, `already_existed`, `reconciled`, `updated` o `uncertain`), `confirmed`, `number`, `url`, `issue` (el `IssueDetail` de lectura, sin cambios), `error`, `errorKind` (las mismas clases que en la lectura) y `observedAt`.

Las mutaciones se serializan con un cerrojo del proceso para que un doble envío no cree dos issues en la misma ventana.

## Pruebas

Todas usan un transporte `gh` controlado: responde por orden, registra los argumentos exactos y falla ante una llamada no prevista. Los payloads tienen la forma real de `gh issue view --json`, con Node ID textual, etiquetas como objetos y `stateReason` en mayúsculas. Los errores usan textos reales de `gh` y pasan por el clasificador compartido. **No se mutó ninguna issue real.**

| Prueba | Qué acredita |
| --- | --- |
| `create_inputs_are_validated_and_canonicalized` | Validaciones del alta, forma canónica de las etiquetas y marcador determinista por contenido. |
| `create_runs_exact_gh_call_and_verifies_by_reading_back` | Orden comprobación → `issue create` (argumentos exactos) → `issue view`; Node ID y estado acreditados. |
| `repeated_create_returns_existing_issue_without_duplicating` | Si el marcador ya existe, devuelve `already_existed` sin ejecutar `issue create`. |
| `create_is_not_attempted_when_duplicates_cannot_be_checked` | Si la comprobación previa falla por red, no hay `create`. |
| `network_failure_on_create_is_reconciled_or_uncertain_never_retried` | Un timeout con la issue presente da `reconciled`. Sin la issue da `uncertain` con un solo `create`. Un 502 sin poder consultar da `uncertain`. |
| `definitive_rejection_on_create_is_an_error` | Una etiqueta inexistente da `github_not_found` y un 401 da `github_auth_required`, sin éxito. |
| `created_but_unreadable_is_reported_unconfirmed` | `created` con `confirmed: false`, el número y la URL de `gh`. |
| `update_plan_keeps_only_effective_changes_and_validates_action` | Solo quedan los cambios efectivos. Se validan el estado, el motivo, las etiquetas en conflicto, el número, la petición vacía o sin efecto y el cierre con otro motivo. |
| `update_keeps_the_dedup_marker_of_issues_created_here` | El marcador se conserva al editar el cuerpo. Devolver el cuerpo leído no cuenta como cambio. |
| `update_runs_edit_then_close_and_verifies_by_reading_back` | Argumentos exactos de `issue edit`, `issue close --reason "not planned"` e `issue reopen`. |
| `update_failures_are_rejected_reconciled_or_uncertain` | 403 en el primer paso da error. Fallo de red con el efecto aplicado da `reconciled`. Un efecto parcial da `uncertain` con la issue observada. Sin lectura posible da `uncertain`. Si la lectura no refleja los cambios, también da `uncertain`. |
| `update_rejects_pull_requests_and_missing_issues` | PR, número inexistente y número 0. |
| `approval_is_bound_to_the_concrete_intent_and_observed_state` | Otra intención no consume la aprobación; un `updatedAt` distinto la invalida; la intención idéntica la consume. |
| `review_messages_describe_the_concrete_change`, `issue_number_is_parsed_from_gh_output` | Texto de la revisión y lectura de la URL que imprime `gh`. |

## Ejecuciones

- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib delivery::github_issue`: 28 pasadas, 0 fallidas y 1 ignorada (la lectura real existente).
- `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib delivery::`: 123 pasadas, 0 fallidas y 4 ignoradas. Cubre el subsistema completo, no toda la suite.
- `cargo clippy --locked --offline --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: sin avisos.
- `node --experimental-strip-types --test tests/issuesMutacionesIpc.test.ts tests/ipcParity.test.ts tests/ipcContract.test.ts tests/issuesUiMontaje.test.ts`: 20 de 20 pasadas, incluidas la paridad ADR-T03 y el contrato de parámetros.
- `pnpm install --frozen-lockfile` y `pnpm build`: correctos.

## Límites

- **Sin verificación contra GitHub real.** El encargo prohíbe mutar issues de este repositorio, así que la fidelidad depende del transporte controlado.
- **Ventana de deduplicación.** Se buscan las 50 issues más recientes. Si se crearon más de 50 issues entre dos peticiones idénticas, se puede crear otra.
- **Reintento manual del usuario.** Si el resultado fue `uncertain` y el usuario vuelve a pedir la misma creación, no se duplica: el marcador se busca antes de crear.
- **Cuerpos idénticos a propósito.** Dos issues con el mismo título, cuerpo y etiquetas en el mismo repositorio se consideran la misma.
- **Código de aprobación.** Es la huella de la intención, no un SHA de commit. El texto heredado de `approval` («escribe el SHA que se muestra») sigue sirviendo para teclearlo.
- **Pendiente.** Faltan la vinculación a tarea, sesión o rama (`github_issue_links`, otra unidad que registrará esta rama en un seguimiento) y la UI de mutación.


## Revisión independiente de PR #279 (2026-12-15)

Revisión acotada sobre `adc38e84c76c4625c1216cb53ed4c0c747d44cfa`: aprobación por intención y ruta de proyecto/repositorio, Node ID y `updatedAt`, exclusión local, comandos `gh`, deduplicación y resultados. Se consultó el recuerdo Brain #903 como contexto del diseño y se contrastó con el código.

**Defecto reproducido y corregido:** una issue cuyo cuerpo había cambiado conservando el marcador se declaraba confirmada. La prueba `create_never_confirms_a_marker_with_different_approved_content` falló sobre la implementación original (0 pasadas, 1 fallida: `already_existed`, `confirmed: true` con cuerpo diferente). La corrección comprueba el cuerpo completo normalizado, título y etiquetas pedidas en todos los caminos. Un marcador evita duplicar, pero no acredita el contenido; si la reconciliación observa contenido distinto devuelve `uncertain`. La regresión cubre deduplicación, creación con URL, sin URL y fallo 502, sin crear más de una vez.

**Verificación de esta revisión:** `pnpm install --frozen-lockfile` y `pnpm build` correctos; Rust dirigido final `delivery::github_issue`: 29 pasadas, 0 fallidas y 1 ignorada (lectura real opt-in existente), incluida la regresión ampliada al camino sin URL. El contrato IPC y los argumentos de transporte permanecen intactos.

**CI, una única consulta:** en `adc38e8`, PR abierta y `MERGEABLE`; Dependency security correcto, Desktop macOS en cola y Desktop Windows ejecutándose. Esta observación es anterior al commit corrector; no se esperó ni se volvió a consultar CI.

**Límites de concurrencia y aprobación:** se vuelve a observar antes de consumir la aprobación, comparando repositorio, ruta, Node ID, `updatedAt` y cambios efectivos. No se pierde ningún cambio efectivo al reconstruir la intención. `gh` no ofrece aquí una escritura condicional atómica: cambios externos entre esa lectura y la mutación, o con la misma precisión de `updatedAt`, siguen siendo una ventana de carrera; la lectura posterior acredita el estado observado, no la ausencia de concurrencia. El cerrojo solo excluye mutaciones de este proceso. Se mantiene la ventana de deduplicación de 50 issues. Sin mutaciones GitHub reales, UI, .app ni archivos de runtime.


**Segundo defecto de deduplicación:** el marcador incorporaba las mayúsculas originales de las etiquetas, aunque la comparación de etiquetas no las distingue. Repetir la misma petición con `bug`/`Delivery` como `BUG`/`delivery` intentaba ejecutar otro `issue create`. La regresión de transporte `repeated_create_with_different_label_case_does_not_duplicate` falló explícitamente ante esa llamada (0 pasadas, 1 fallida). Se normaliza únicamente la identidad de las etiquetas al derivar el marcador; se conservan los nombres aprobados en el plan y en los argumentos de `gh`.

Resultado final tras ambas correcciones: `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib delivery::github_issue`: 30 pasadas, 0 fallidas, 1 ignorada; sin suites masivas ni mutaciones reales. Dos correcciones funcionales independientes en commits separados, con hooks habilitados y sin coautores.
