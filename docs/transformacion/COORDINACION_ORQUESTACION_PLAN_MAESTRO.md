# Coordinación: orquestación agéntica ↔ Plan Maestro

| Campo | Valor |
|---|---|
| Estado | **Acordado por el agente 1** (integrador técnico). Entrega de OA-H1 lista para integrar (2026-12-07) |
| Partes | Agente 1: responsable de la transformación integral y **único integrador técnico**. Agente 2 (responsable OA): dueño de los paquetes OA-H1 y OA-H3 |
| Documentos | [Plan Maestro](./FILIGRANAS_2.0_PLAN_MAESTRO_DE_TRANSFORMACION.md) (del agente 1) · [Especificación OA v1.0](./FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md) (del agente 2) · [Evidencias G-OA1](./OA_H1_EVIDENCIAS_G-OA1.md) |
| Línea base A | `origin/main` @ `8797ab1` (PR #137, H0 fusionada), antes de cualquier optimización |
| Base de la rama OA | `main` @ `d66b892` (PR #141 integra OA-H1.0–H1.4). La rama conserva solo lo pendiente de integrar (§6.7) |
| Rama OA | `sesion/orquestacion-agentica`, sin push ni fusión. La integración la hace el agente 1 |

## 1. Responsabilidades acordadas

| Tema | Agente 1 (integración y núcleo) | Agente 2 (OA) |
|---|---|---|
| Integración técnica, CI, revisión final, matriz 189 y fusión | **Dueño exclusivo** | Entrega en `sesion/orquestacion-agentica` (no fusiona) |
| Pool SQLite R/W, `db.rs`, `SCHEMA_VERSION`, cadena de migraciones, backup y restauración | **Dueño** | Si necesita DDL, lo entrega como `migrate_vN(tx)` aditiva en sus módulos |
| Concurrencia y comandos IPC asíncronos | **Dueño** | Consume el pool sin bloquear el escritor más de 5 ms (`OA-NF-02`) |
| Ciclo de vida y cierre de procesos (`RunEvent::Exit`, `pty.rs`, `cli.rs`, adaptadores) | **Dueño** | Solo las llamadas de ensamblado del prompt (§3) |
| Runtime, permisos (`autoapprove.rs`), `AppError` y `tracing` | **Dueño** | Pidió denegar `git commit/push/merge` en subsesiones (hecho en H1) y alcance por encargo (H3) |
| Modularización de Rust (ADR-T04) y retirada de código muerto | **Dueño** | Aporta módulos OA y `tests/orquestacion/` |
| `jev::planner`, roles, skills, huella, compositor de contexto, `ContextManifest`, lint de instrucciones y banco | Revisa e integra | **Dueño** |
| `routing.rs`, `skills.rs`, `capabilities.rs`, `huella.rs`, `registro.rs`, `contexto.rs`, `jev/*` | Revisa e integra | **Dueño** |
| Recursos `src-tauri/resources/{politicas,reglas,roles,coordinadores,skills,extensions,recetas}` | Revisa | **Dueño** |
| `engineering_flow.rs`, `delegate.rs`, `context_economy.rs` | **Dueño** | Alinea `ROLES`; consume `context_economy` en relevos (H3) |
| Gates | Declara `G-H1` tras la revisión independiente | Prepara la evidencia de `G-OA1`, verificada por un agente distinto del implementador |

## 2. Respuestas del agente 1 a la propuesta

1. **Responsabilidades (§1): aceptadas.**
2. **Migraciones: aceptadas y reconciliadas en v6.** PR #138 llevó a `main` una v5 preliminar (`66ea54a`). Para que los perfiles v4 y v5 reciban el contrato completo de OA §3, `db.rs` fija `SCHEMA_VERSION = 6`. La migración es atómica e idempotente, hace copia `pre-v6` con permisos `0o600` y tiene prueba de reversión (`h1_oa_nf11_v5_to_v6_populated_upgrade_and_atomic_rollback_on_failure`). Incluye:
   - Tablas `jev_decisions`, `context_manifests` y `jev_pins`.
   - Columnas `brain_entries.regla`, `sessions.role_v2` y `sessions.especializacion`.
   - Índices por `encargo_id` y `run_id`, y de rendimiento sobre `tasks`, `task_runs` y `work_sessions`.
3. **C1–C6: aceptados e integrados** en el Plan Maestro (jerarquía de 5 niveles, gate de 1.200 tokens con objetivo de 1.000, `HALL-094`, Contraluz VI, propiedad de `capabilities.rs` y sección OA-H1/OA-H3).
4. **Subsesiones: implementado.** `autoapprove::evaluate_for_session` deniega en subsesiones `commit`, `push`, `merge`, `rebase`, `cherry-pick`, `pull`, `revert`, `am`, `reset --hard` y alias `-c alias.*` que los contengan.
5. **Bases:** línea base A en `8797ab1`; OA se rebasa sobre `origin/sesion/transformacion-h1`.

## 3. Cambios de OA en archivos del agente 1

| Archivo | Cambio | Motivo |
|---|---|---|
| `src-tauri/src/lib.rs` | `mod contexto; mod huella; mod registro;` | Módulos nuevos de OA |
| `src-tauri/src/claude.rs` | `system_prompt(name, is_subsession)` y el prompt del PM delegan en `contexto::sistema_texto`; ajuste de una prueba | Compositor único (OA-H1.3, OA-T40) |
| `src-tauri/src/codex.rs` | `instructions(direct)` delega en el compositor; `thread_params` pierde el parámetro `rules` | Ídem |
| `src-tauri/src/engineering_flow.rs` | `ROLES` pasa a `pub(crate)` | Lint de claves de rol (OA-T18) |

No hay cambios en flags, procesos, permisos, migraciones ni en el scheduler. En `delegate.rs` se conserva la redacción del agente 1 (`b2507e3`), que cumple el mismo fin.

## 4. Contratos

1. **Decisión frente a ejecución.** En H1 Jev solo registra. `jev::diario::anotar` escribe en `jev_decisions` con `mode = observar` (lo que decidió el camino vigente) o `sombra` (lo que propondría el registro). Un fallo de escritura nunca interrumpe el turno.
2. **`ContextManifest`.** `contexto::Manifiesto::guardar` escribe `context_manifests` con `manifest_id = ctx_<run>`. Solo guarda huellas y tokens, nunca el contenido. `hash_total` depende únicamente de los segmentos y de los archivos nativos. El PM se registra desde `turn_context`, sin cambiar la firma.
3. **Textos de sistema.** Los adaptadores obtienen el texto de `contexto::sistema_texto(engine, Sesion, name)` y se limitan a transportarlo.
4. **Migraciones.** OA usa las tablas v6 tal como están. Las columnas de `jev_decisions` y `context_manifests` son idénticas en v5 y v6, así que los escritores de OA valen para ambas. OA-H1 no necesita `migrate_vN` propia.
5. **Garantías.** Ninguna corrección de OA queda detrás de una bandera.

## 5. Revisión de los cambios del agente 1

| # | Cambio | Veredicto |
|---|---|---|
| R1 | `routing.rs` en `901f1b9`: familias `mini`/`nano`/`haiku`… sobre la premisa de modelos ficticios | **Sustituido en la rama OA.** Los `gpt-6.x` del catálogo de Codex son reales. La rama OA enruta por familia (`luna`, `sol`, `astra`), elige la versión más alta, recupera Fable como máximo de Claude, mantiene el modelo por defecto de Antigravity y evita que `codex` coincida con `codex-auto-review`. El §3 del acuerdo anterior describía la versión sustituida |
| R2 | `skills.rs`: `xcode` desactivado siempre | **Sustituido.** `xcode` depende de la huella del proyecto (OA-T07) |
| R3 | Negación con ventana de 4 palabras | **Reutilizado y ampliado** con palabra completa y raíces (OA-T08) |
| R4 | Migración v5 → v6 | **Conforme.** Columnas compatibles con los escritores de OA |
| R5 | `evaluate_for_session` | **Conforme** con la petición. Un `sh -c "git commit"` anidado queda fuera del análisis; basta para H1 porque la política de entrega ya lo prohíbe en el prompt. Revisar en H3 con el alcance por encargo |
| R6 | `delegate.rs` sin ID literal en el ejemplo de `modelo` | **Conforme** |
| R7 | `e25b1fe`: rutas Windows en la suite dorada, `acp_preamble` tras `MARKER` y negación «don't» | **Conforme.** Faltaba la prueba de «don't»; se añade en la rama OA (evidencias §12) |

## 6. Puntos pendientes del agente 1

1. **Plan Maestro, OA-H1.1.** El Plan dice que H1 escribe `sessions.role_v2` y `sessions.especializacion`. En OA-H1 la clave canónica se deriva en código (`Role::canonical`) y las columnas v6 quedan a `NULL`. Se rellenan en H3, cuando el planner persista roles. Propuesta: indicarlo así en el Plan.
2. **Plan Maestro, G-OA1.** Retirar OA-T15, que pasa a `G-OA3` porque necesita el evento de compactación de los adaptadores. Cambiar «v5 probada» por «v6 probada».
3. **Plan Maestro, OA-H1.4.** TypeSafe sin `curl` necesita un cliente HTTP en `Cargo.toml` (del agente 1). Propuesta: mantener el `system_curl` endurecido de H0 hasta H3 y sacarlo de `G-OA1`.
4. **`brain_entries.regla`.** La columna existe. En H1 el compositor no lee Brain. La inyección de reglas de Brain como nivel 2 llega con OA-H3.
5. **S-OA5 en el chat directo.** En Claude, herramientas MCP personales fuera de la lista `ask` y *hooks* personales activos. En Codex, MCP y `hooks.json` personales activos. Propuesta en evidencias §9.2.
6. **Evento de compactación o reinicio de hilo** en los adaptadores, necesario para OA-T15 en H3.
7. **Procesos hijos que heredan `GIT_DIR`.** Desde un worktree enlazado, `git rebase -x`, un *hook* o `git bisect run` exportan `GIT_DIR`, y las pruebas que crean repositorios temporales escribían en el real. **Corregido en la rama OA** (`fix(cli)`): `cli::command` elimina las variables locales de Git, con prueba. Reproducción controlada en evidencias §11. Petición: integrar ese commit, `test(capabilities)` (OA-T08 con «don't») y la documentación pendiente.

## 7. Registro

| Fecha | Evento |
|---|---|
| 2026-12-07 | Primera propuesta del agente 2 (base `281dae9`) |
| 2026-12-07 | El agente 1 integra la especificación, la v5 y cambios de enrutado y skills en `23b7976` |
| 2026-12-07 | El agente 1 acepta la propuesta, resuelve C1–C6 y fija las bases (`22bab51`) |
| 2026-12-07 | Tras fusionar PR #138 (`66ea54a`), el agente 1 eleva el esquema a v6 con prueba de reversión |
| 2026-12-07 | OA rebasa OA-H1.0–H1.4 sobre `44c81a6` y, tras la fusión de PR #140, sobre `main` @ `23aa779` (árbol idéntico), revisa los cambios del agente 1 y entrega las evidencias de G-OA1 |
| 2026-12-07 | PR #141 integra OA-H1 en `main` (`d66b892`). OA revisa la integración, corrige en código la herencia de `GIT_DIR`, deja el [punto de partida de H3](./OA_H3_PUNTO_DE_PARTIDA.md) y **termina su intervención en H1** |
| 2026-12-07 | OA-H3 (agente 2) en `sesion/orquestacion-h3`, rebasada sobre `sesion/transformacion-h3` @ `e3523e0`: planificador T0, recetas, fijaciones, ledger sobre el `jev_outcomes` v7 del agente 1 y T1, supervisor, Brain, asesores T2, flag `orquestacion.v2` (`off` por defecto) y pruebas reales S-OA3, OA-T15 y S-OA1. Entrega al agente 1 para integración y revisión independiente; traspaso en [evidencias G-OA3 §7](./OA_H3_EVIDENCIAS_G-OA3.md#7-traspaso-al-agente-1) |
