# OA-H1 · Evidencias para `G-OA1`

| Campo | Valor |
|---|---|
| Fecha | 2026-12-07 |
| Rama | `sesion/orquestacion-agentica`, worktree `../filigranas-ide-worktrees/orquestacion-agentica` |
| Base | Integrada en `main` @ `d66b892` (PR #141: OA-H1.0–H1.4 más `e25b1fe` del agente 1). Las mediciones de `23b7976` se conservan como referencia del Incremento 1 |
| Línea base A | `main` @ `8797ab1` (fusión de H0, PR #137), anterior a toda optimización de H1 |
| Especificación | [OA v1.0 candidata](./FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md), §13.4, §14 y §17.2 |
| Integración | La hace el agente 1. Esta rama no se fusiona ni se publica por su cuenta |
| Verificación de `G-OA1` | Debe hacerla un agente distinto del implementador. Esta página reúne la evidencia; no se declara a sí misma superada |

## 1. Resultado

| Criterio de `G-OA1` (§17.2) | Estado | Evidencia |
|---|---|---|
| 1. Línea base A antes de optimizar, con la semántica de tokens verificada | **Cumplido** para la medición determinista; S-OA1 verificado en código, **pendiente** de confirmar con ejecución real (banco B, H3) | §2, §6 |
| 2. OA-T07, T08, T09, T14, T15, T18 y T40 en verde | **6 de 7.** OA-T15 se traslada a H3 (§5.3) | §3 |
| 3. Diario de Jev con el 100 % de las decisiones actuales | **Cumplido** en los cuatro puntos de decisión vigentes | §4 |
| 4. Manifiesto reproducible (OA-NF-04) | **Cumplido** | `contexto::tests::oa_t14_*`, `capabilities::tests::oa_h1_turn_records_*` |
| 5. Suite dorada: equivalentes idénticos y deliberados con diff aprobado | **Suite creada.** Los cambios deliberados están listados (§5) y esperan la revisión del usuario | `capabilities::oa_banco::oa_nf_12_*` |
| 6. Migración probada sobre bases pobladas | **Cumplido por el agente 1 en v6.** OA no añade DDL (§7) | `db::host_tests::h1_oa_nf11_v5_to_v6_populated_upgrade_and_atomic_rollback_on_failure` (agente 1) |
| 7. Cero regresiones y cero comportamiento operativo nuevo de Jev | **Cumplido.** Jev solo observa y registra en sombra | §8 |
| 8. Tokens del turno 1 del `builder` frente al gate de H3 (≤ 1.200) | **1.026** (Claude, subsesión, sin extensiones) | §2 |

## 2. OA-H1.0 · Banco y línea base

**Método.** Se usa el banco de 24 encargos de `src-tauri/tests/orquestacion/banco/encargos.json`, repartidos así: 6 de Rust/TS, 6 web, 4 Apple, 4 de datos y 4 adversos. La prueba `capabilities::oa_banco` lo ejecuta en un entorno aislado:

- Base de datos en memoria.
- Repositorios de ensayo sintéticos en un directorio temporal.
- Ni `$HOME`, ni red, ni proveedores, ni credenciales, ni proyectos o datos reales.

Se aplica la misma prueba a tres árboles: `8797ab1` (A), `23b7976` (H1 del agente 1) y esta rama (OA-H1). En los árboles antiguos solo se añadió la prueba, sin cambiar código de producción. Los catálogos de modelos son:

- **Codex:** la lista visible de `model/list` observada el 2026-12-07 (solo identificadores).
- **Claude:** los alias que informa Claude Code.
- **Antigravity:** sintético.

El estimador de tokens es bytes ÷ 4, la convención de `measure_context`. Las extensiones se cuentan por los `entry_tokens` declarados.

**Informes:** [`oa-h1/banco-A-8797ab1.json`](./oa-h1/banco-A-8797ab1.json), [`oa-h1/banco-H1-23b7976.json`](./oa-h1/banco-H1-23b7976.json) y [`oa-h1/banco-OA-H1.json`](./oa-h1/banco-OA-H1.json).

Reproducción:

```
OA_BANCO_OUT=/tmp/informe.json cargo test --lib oa_banco -- --ignored
```

| Indicador | A · 8797ab1 | H1 · 23b7976 | OA-H1 |
|---|---|---|---|
| Clasificación correcta del tipo (24) | 20 | 21 | **22** |
| `xcode` correcto para el builder (24) | 4 | 20 | **24** |
| Turno 1 del builder, Claude subsesión, mediana (rango) con extensiones del catálogo | 2.899 (2.024–4.059) | 1.901 (1.025–3.060) | 1.899 (1.024–3.059) |
| Ídem sin extensiones, proyecto no Apple | 2.026 | 1.028 | **1.026** |
| Ídem sin extensiones, proyecto Apple | 2.026 | 1.028 (sin `xcode`) | 2.057 (con `xcode`) |
| Claude directa · `senior`, sin extensiones | 1.693 (sin políticas) | 695 (sin políticas) | 1.073 (con políticas) |
| Codex · `senior`, sin extensiones | 1.952 | 954 | 987 |
| Antigravity subsesión · `senior`, sin extensiones | 1.973 | 974 | 1.022 |
| PM Claude | 1.738 (con reglas del ejecutor y sin políticas) | 1.738 | 1.891 (políticas, sin reglas del ejecutor) |
| PM Codex | 1.798 | 1.798 | 1.813 |

**Fallos de A que el banco hace visibles:**

- `xcode` se inyectaba en línea en todo proyecto, con unos 1.000 tokens por turno 1.
- «No toques el logo.» se clasificaba como `logo`.
- «No hagas un modelo de amenazas todavía» se clasificaba como `threat_model` (nivel `maximo`, Fable).
- El chat directo de Claude no recibía las políticas del núcleo.
- El PM de Claude recibía las reglas del ejecutor, contradictorias con su política.

**Lo que falta medir.** Los indicadores de ejecución real (tokens consumidos, aceptación, reintentos y coste) exigen ejecutar el banco con proveedores reales. Se hará en el banco B de H3 (§14 y §17.4), con repositorios de ensayo y sin datos reales. No se ha ejecutado nada contra proveedores en H1.

## 3. Escenarios de aceptación

| Escenario | Prueba | Resultado |
|---|---|---|
| OA-T07 `xcode` solo con marcadores Apple | `skills::tests::oa_t07_xcode_follows_the_project_fingerprint`, `huella::tests::*` | Verde |
| OA-T08 negación y palabra completa | `routing::tests::explicit_requests_*` (caso del agente 1) + banco X01 y X03 | Verde |
| OA-T09 la importación ignora permisos, hooks y modelo, y lo avisa | `capabilities::tests::oa_t09_imported_skill_cannot_grant_tools_hooks_or_models` | Verde |
| OA-T14 hash reproducible y segmento aislado | `contexto::tests::oa_t14_*`, `capabilities::tests::oa_h1_turn_records_*` | Verde |
| OA-T15 sin reinyección en el turno 20 | — | **Trasladado a H3** (§5.3) |
| OA-T18 lint de roles, precedencia, entrega, herramientas e IDs de modelo | `skills::tests::oa_t18_*`, `contexto::tests::oa_t18_*` | Verde |
| OA-T40 chat directo de Claude con S1 | `contexto::tests::oa_t40_*` + manifiesto en `oa_h1_turn_records_*` | Verde |

## 4. OA-H1.4 · Diario de Jev (`jev_decisions`)

| Decisión vigente | Dónde se decide | Registro | Modo |
|---|---|---|---|
| Proveedor (`D-PROV`) | `jev::provider_choice` → `jev::assign_provider` | Una fila por asignación nueva (no se duplica al reanudar) | `observar`; escalón T2 si consultó a TypeSafe |
| Modelo y esfuerzo de delegación (`D-PERF`) | `routing::prepare` → `routing::record` | Una fila por ejecución | `observar` |
| Esfuerzo del enrutado de Codex (`D-PERF`) | `jev::route` → `jev::record` | Una fila por ejecución | `observar` |
| Tipo y skills del turno (`D-SKILL`) | `capabilities::prepare` | Una fila por turno | `observar` |
| Selección del registro único (`D-SKILL`) | `registro::seleccionar` | Una fila por turno, con la comparación frente a lo vigente | `sombra` (no se aplica) |

Un fallo al escribir en el diario se informa y no interrumpe el turno (`jev::diario::anotar`). Las tablas `provider_assignments`, `jev_routes` y `capability_runs` se mantienen; el diario no las sustituye en H1.

## 5. Cambios equivalentes y deliberados (§13.4)

### 5.1 Equivalentes (salidas idénticas en el banco)

- Compositor único `contexto.rs`. El bloque administrado se construye por segmentos (`S4:rol`, `S5:<skill>`, `S5:ext:<id>`, `S7:tipo`, `S8:no_disponibles`) y su concatenación es byte a byte el texto anterior.
- Catálogo de roles (`Role::canonical`, `Role::parse_any`, `CATALOG`) sin cambiar `Role::parse` ni las claves guardadas.
- Registro único (`registro.rs`) en sombra.
- Diario de Jev.
- Enrutado de Codex y Claude sobre el catálogo real: mismas elecciones que en A en los 24 encargos, salvo donde cambia la clasificación (X01 y X03).

### 5.2 Deliberados (lista cerrada de H1)

| Cambio | Motivo | Efecto medido |
|---|---|---|
| `xcode` solo con marcadores Apple (huella) | OA-T07, `HALL-096` | −1.000 tokens en el turno 1 fuera de Apple; igual que A en Apple |
| Tipo por palabra completa con negación | OA-T08, `HALL-098` | X01 → `correccion` (antes `threat_model`), X03 → `correccion` (antes `logo` en A y `frontend` en H1) |
| Políticas del núcleo en el chat directo y en el PM de Claude (S1) | OA-27, OA-T40 | +380 tokens en el chat directo de Claude |
| El PM no recibe las reglas del ejecutor | §3.3 punto 1 | PM Claude: +153 tokens netos (políticas sí, reglas no) |
| Una sola formulación de la precedencia y de la entrega (Larry sin UI) | §3.3 puntos 2 y 3, `HALL-103` | Texto de `politicas.md` §5 y de la identidad de cada sesión |
| Segmentos de sistema ordenados por estabilidad: S1, S2 y la identidad de la sesión al final | §7.3 | Prefijo común entre sesiones |
| El PM de Claude conoce `asignar_archivos` (ya registrada) | §3.3, «promete lo que no existe» | La herramienta citada existe y está registrada |
| Enrutado: Fable vuelve a ser el máximo de Claude; Antigravity conserva su modelo por defecto | Corrige regresiones de `23b7976` (§6) | Igual que A |
| Ejemplo del esquema `delegar` sin ID de modelo literal | §7.4 | Texto de ayuda |

### 5.3 Trasladado: OA-T15

Para quitar la reinyección cada 20 turnos sin perder el contexto administrado, el adaptador tiene que avisar cuando el proveedor compacta o reinicia el hilo. Hoy ningún adaptador emite ese evento (`claude.rs`, `codex.rs` y `acp.rs` no lo tratan). Retirar `REFRESH_TURNS` sin ese evento sería un cambio de comportamiento con riesgo de perder políticas tras una compactación. Por eso OA-T15 pasa a OA-H3.2 y depende de un evento de compactación en los adaptadores, que son del agente 1. En H1 el manifiesto ya registra cada entrega como `first_user` o `vigente`.

## 6. Revisión de los cambios del agente 1 (`23b7976` y `22bab51..44c81a6`)

| Cambio | Conformidad con OA v1.0 | Acción en esta rama |
|---|---|---|
| Migración v5 (`jev_decisions`, `context_manifests`, índices) | Conforme. Los esquemas coinciden con §7.3 y §8 | Se reutiliza sin cambios. OA no necesita más columnas en v5 (§7) |
| `xcode` fuera de la matriz por defecto | **Parcial.** También lo quitaba a los proyectos Apple; el comentario prometía marcadores que no existían | Huella tecnológica (`huella.rs`) y `xcode` condicional |
| Negación en `classify` | Conforme en la ventana de negación. **Faltaba** la palabra completa (`css` coincidía con «cssom») | Se conserva la ventana, se añade palabra completa con raíces explícitas (`*`) y se excluye «sin embargo» |
| `routing.rs` por familias | **No conforme.** (1) Partía de que `gpt-6.x` era ficticio, pero el catálogo real de Codex lo contiene. (2) Quitó `fable` del nivel máximo de Claude. (3) Cambió el modelo por defecto de Antigravity (elegía `pro` en el nivel medio). (4) El patrón `codex` coincidiría con `codex-auto-review`, un modelo auxiliar oculto, si `model/list` lo devolviera | Familias reales (`luna`, `sol`, `astra`) con la versión más alta, Fable restaurado y Antigravity con su modelo por defecto. Prueba con el catálogo real más el modelo oculto |

| Esquema v6 (`bda8113`): mismas tablas que v5 más `jev_pins`, `brain_entries.regla`, `sessions.role_v2` y `sessions.especializacion` | Conforme. Las columnas de `jev_decisions` y `context_manifests` son idénticas a las de v5 | Los escritores de OA funcionan sin cambios. Las columnas nuevas quedan sin escribir en H1 (§7) |
| `autoapprove::evaluate_for_session` (`e6ae5c3`) | Conforme con la petición de OA. Un `sh -c "git commit"` anidado queda fuera del análisis; se revisa en H3 con el alcance por encargo | Ninguna |
| `delegate.rs` sin ID literal en el ejemplo de `modelo` (`b2507e3`) | Conforme | Se adopta su redacción en lugar de la de OA |

**Corrección de la auditoría:** `HALL-094` partía de que `gpt-6.x` era ficticio. El catálogo de Codex observado el 2026-12-07 incluye `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-sol`, `gpt-6-luna` y otros. El problema real era la dependencia de identificadores fijos; se resuelve eligiendo por familia.

## 7. Migraciones

OA **no añade** DDL. Usa la v6 del agente 1 tal como está:

- **`jev_decisions` y `context_manifests`:** las escribe OA (diario y manifiestos).
- **`sessions.role_v2` y `sessions.especializacion`:** existen pero quedan a `NULL` en H1. El rol del catálogo se deriva al leer (`Role::canonical`) y `skill_role` no se toca. Se rellenan en H3, cuando el planner persista roles.
- **`brain_entries.regla`:** existe. La inyección de decisiones de Brain como reglas de nivel 2 es un cambio de comportamiento y pasa a H3.
- **`jev_pins`:** existe y queda sin uso hasta que Jev tenga fijaciones (H3).

## 8. Verificación ejecutada en esta rama

Sobre `44c81a6` (árbol idéntico a `main` @ `23aa779`; cada commit conserva su árbol tras el último rebase), con `GIT_DIR`, `GIT_WORK_TREE` y `GIT_INDEX_FILE` sin definir (§11):

- `cargo test --locked --offline`: lib 434 superadas, 0 fallidas y 22 ignoradas; `updater_download` 1 ignorada. La base `44c81a6` tiene 422.
- Cada uno de los 10 commits de la rama compila y pasa la lib por separado (422 → 423 → 423 → 428 → 428 → 429 → 433 → 434 → 434 → 434).
- Suite dorada (`oa_nf_12_*`) idéntica tras el rebase: los cambios del agente 1 entre `23b7976` y `44c81a6` no alteran ningún prompt ni decisión del banco.
- `cargo clippy --locked --offline --all-targets -- -D warnings`: 0 avisos.
- `pnpm build`: correcto. `pnpm test`: 166 de 166.
- Jev no cambia ninguna decisión. Lo nuevo corre en `observar` o en `sombra`.

## 9. Spikes

### 9.1 S-OA1 · Semántica de tokens por proveedor (verificada en código)

| Proveedor | Origen | `input_tokens` guardado | `cached_input_tokens` |
|---|---|---|---|
| Codex | `thread/tokenUsage/updated`, total del hilo menos el total previo al turno (`codex.rs:179`) | Suma de **todas las llamadas al modelo del turno**, con la parte en caché incluida | `cachedInputTokens`, subconjunto del anterior |
| Claude | `result.usage` (`runs.rs:312`) | `input_tokens` + `cache_creation_input_tokens` + `cache_read_input_tokens` del turno | `cache_read_input_tokens` |
| Antigravity | `result.usage` (`runs.rs:323`) | `inputTokens` + `cachedReadTokens` + `cachedWriteTokens` | `cachedReadTokens` |

**Consecuencia:** `input_tokens` mide el contexto procesado en todas las llamadas del turno, no el contexto administrado. Por eso la media de producción (≈ 1,24 M, Brain #842) no se compara con las cifras del §2. El banco B debe informar de las dos magnitudes por separado (`TK-02`). Falta confirmarlo con una ejecución real en H3.

### 9.2 S-OA5 · Configuraciones nativas (matriz documental)

| CLI y versión | Lo que impone Filigranas hoy | Brecha |
|---|---|---|
| Claude Code 2.1.337 | `--settings` con `ask` para `Bash`, `Edit`, `Write`, `MultiEdit` y `NotebookEdit`; `--permission-prompt-tool stdio`; `--disallowedTools Agent,Task`. PM y subsesiones: `--setting-sources project,local --strict-mcp-config --disable-slash-commands` | En el **chat directo** se cargan los servidores MCP y los *hooks* personales. Sus herramientas no están en la lista `ask` |
| Codex CLI 0.174.0 | `sandbox: read-only` y `approvalPolicy: untrusted` por hilo | Los servidores MCP y los `hooks.json` personales siguen activos en el chat directo |

**Propuesta para el agente 1**, que es dueño de los adaptadores:

1. Añadir las herramientas MCP a la lista `ask`, si la CLI admite el patrón, o lanzar el chat directo con `--strict-mcp-config` cuando `personal_config` no sea `all`.
2. Desactivar los *hooks* personales en sesiones de Filigranas o marcar la sesión como «fuera de garantía» (§7.5).

La verificación con las CLI reales queda pendiente. Exige lanzar sesiones autenticadas y no se ha hecho en H1.

## 10. Pendiente para cerrar `G-OA1` (y de quién es)

| Punto | Responsable |
|---|---|
| Revisión independiente de esta evidencia y de la rama | Un agente distinto del implementador |
| Aprobación del usuario del diff de prompts (§5.2) | Usuario |
| ~~Integración de la rama y CI en macOS y Windows~~ **Hecho:** PR #141, CI correcta en macOS y Windows | Agente 1 |
| Ajustes del Plan Maestro: OA-T15 a `G-OA3`, «v6 probada», `role_v2` en H3 y TypeSafe sin `curl` fuera de `G-OA1` (coordinación §6) | Agente 1 |
| TypeSafe sin `curl`. Necesita un cliente HTTP en `Cargo.toml`. Hoy usa el `system_curl` endurecido en H0 | Agente 1 decide; OA lo adapta |
| S-OA5 con las CLI reales y la corrección del chat directo (§9.2) | Agente 1 (adaptadores) |
| Integrar `fix(cli)` y `test(capabilities)` de la rama OA (§11, §12) | Agente 1 |

## 11. Incidente durante la verificación por commit

El 2026-12-07 (00:49–00:50, hora de Madrid) la verificación por commit se lanzó con `git rebase -x 'cargo test --lib'`. Git exporta `GIT_DIR` a esas órdenes y las pruebas que crean repositorios temporales (`post_merge.rs`, `git.rs`, `work.rs`, `tasks.rs`, `health.rs`…) operaron sobre el repositorio real:

- `core.bare = true`, identidad `Test` y `commit.gpgsign = false` en `.git/config`.
- 17 ramas de prueba (`ide/*`, `feat/*`, `otra`) y 16 worktrees registrados en carpetas temporales.
- El HEAD del worktree OA movido a commits de prueba y `refs/remotes/origin/main` movido localmente.

**Remoto:** sin cambios. El registro de actividad de GitHub no tiene eventos entre las 23:47 y las 23:50 UTC; los `push` de las pruebas no llegaron.

**Reparación:** se restauraron los valores de la configuración, se borraron las ramas y los registros de worktree (comprobado que todos apuntaban a carpetas temporales y que ninguna rama estaba en el remoto), `origin/main` se actualizó con `fetch` y el worktree OA volvió a su rama sin pérdidas. La carpeta principal del usuario no se tocó y sigue en `main`.

**Causa exacta:** Git exporta `GIT_DIR` a `git rebase -x` solo desde un **worktree enlazado**, que es como trabajan todas las sesiones de este proyecto. Desde un clon normal no lo exporta.

**Corrección en el código** (`fix(cli)`, rama OA): `cli::command`, el único punto por el que Filigranas lanza procesos hijos (`clippy.toml` prohíbe `Command::new`), elimina las 15 variables de `git rev-parse --local-env-vars` (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`…). Protege las pruebas y también la aplicación, Larry y las CLI de agentes lanzadas desde un *hook*. Prueba: `cli::tests::children_never_inherit_the_variables_that_locate_a_git_repository`, que además falla si una versión futura de Git añade variables a la lista.

**Reproducción controlada** en clones desechables sin vínculo con el repositorio real, con `origin` apuntando a un repositorio local, desde un worktree enlazado y con `git rebase -x 'cargo test --lib'`:

| Código | Pruebas | Cambios en el repositorio clonado |
|---|---|---|
| `main` @ `d66b892`, sin la corrección | 385 superadas, **49 fallidas** | **39 líneas**: `core.bare=true`, identidad `Test`, `commit.gpgsign=false`, ramas `feat/*` e `ide/*`, worktrees temporales |
| Rama OA, con la corrección | **436 superadas, 0 fallidas** | **Ninguno** |

## 12. Integración final en `main` (PR #141)

**Commits integrados.** Los 10 commits de OA-H1 están en `main` con el mismo contenido (`git cherry` sin diferencias). Quedan por integrar los de la rama OA posteriores a `d66b892`:
- Documentación: alineación con v6, evidencias, base de entrega, este apartado y [OA_H3_PUNTO_DE_PARTIDA.md](./OA_H3_PUNTO_DE_PARTIDA.md).
- `fix(cli)` (§11) y `test(capabilities)`.

**Revisión de `e25b1fe` (agente 1):**

| Cambio | Veredicto |
|---|---|
| `oa_banco::normalizar`: CRLF y `\` tras `<skills>` | Conforme. Hace reproducible la suite dorada en Windows; la CI de Windows pasa |
| `acp_preamble` busca `POLICY_TITLE` solo después de `skills::MARKER` | Conforme. Cierra la omisión de políticas si el usuario cita el título. Si la sesión del proveedor es nueva y el turno llevaba el bloque corto «sin cambios», las políticas se siguen anteponiendo |
| `fold` elimina apóstrofos (`don't` → `dont`) | Conforme. La ventana va de la palabra más cercana hacia atrás, así que la excepción «sin embargo» sigue siendo correcta. Faltaba la prueba: `capabilities::tests::oa_t08_negations_and_whole_words_do_not_trigger_a_type` (`'` y `’`, «sin embargo» y límite de cláusula) |

**Comprobación de lo integrado** (rama OA = `main` + los commits pendientes; lib 436 superadas, 0 fallidas, 22 ignoradas; clippy sin avisos):

| Área | Resultado |
|---|---|
| Paridad de prompts | Suite dorada idéntica. El banco ejecutado sobre `main` coincide sesión a sesión (texto, segmentos y tokens) con [`oa-h1/banco-OA-H1.json`](./oa-h1/banco-OA-H1.json) |
| Selección de skills | Los 24 encargos coinciden campo a campo: clasificación 22/24, `xcode` 24/24 y propuestas en sombra iguales |
| Reproducibilidad del contexto | `oa_t14_*` y `oa_h1_turn_records_*` en verde: misma huella total para la misma entrada y manifiesto por turno |
| Observabilidad de Jev | `D-PROV`, `D-PERF` y `D-SKILL` en `observar`, y `D-SKILL` en `sombra`, con pruebas. Ninguna decisión cambia de camino |

**Nota de gobierno:** la descripción de PR #141 pedía no fusionar hasta aprobar `G-H1` y `G-OA1`, pero figura fusionada en `main` el 2026-12-07 a las 10:58 UTC. La verificación independiente y la aprobación del diff de prompts (§5.2) siguen pendientes.
