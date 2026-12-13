# Validación v4.1 · Contexto mínimo y ahorro medido (RF-07, CA-06)

**Base:** `origin/main @ f70e954` · **Fecha:** 2026-12-13 · **Refs:** #172 #170
**Requisitos:** RF-07 (contexto mínimo, skills bajo demanda, compactación, consumo y ahorro medidos; no inyectar memorias de otros proyectos) y CA-06 (medición comparativa; no afirmar ahorro no observado).
**Fuera de alcance:** DEC-07 (técnicas concretas de compactación y presupuesto T2) sigue **abierta** para el usuario. No se ha añadido ninguna técnica nueva: se mide y se blinda lo que ya existe.

## Qué se ha medido

Las pruebas viven en [`src-tauri/tests/contexto_ahorro/rf07.rs`](../../src-tauri/tests/contexto_ahorro/rf07.rs). Se compilan dentro de la biblioteca (`#[path]` desde `context_economy.rs`) porque `contexto`, `context_economy`, `capabilities`, `skills` y `jev` son módulos privados del crate. No usan proveedores, red, `$HOME` ni la base real: SQLite en memoria y repositorios de ensayo temporales. Ninguna lleva `#[ignore]`.

| Prueba | Qué demuestra |
|---|---|
| `rf07_manifest_hash_is_independent_of_run_project_and_time_and_isolates_the_changed_segment` | `hash_total` guardado en `context_manifests` es idéntico para el mismo contenido en ejecuciones y proyectos distintos; cambiar un segmento cambia solo su `sha256`; el orden, el canal de entrega y los archivos nativos forman parte de la huella |
| `rf07_manifest_tokens_are_labelled_as_estimates_and_never_as_observed_usage` | Cada segmento guardado lleva `tokens_metodo: "estimado:bytes/4"`; el consumo observado solo procede de `task_runs.input_tokens` y, sin turno real, es `NULL` (desconocido), nunca `0` ni el estimado |
| `rf07_compaction_counts_characters_not_utf8_bytes` | `original_chars`/`compacted_chars` cuentan caracteres, no bytes UTF-8 |
| `rf07_compaction_is_deterministic_and_keeps_criteria_and_recent_turns_verbatim` | Misma entrada, misma compactación; criterios y últimos turnos íntegros; logs largos sustituidos por referencia SHA-256 y duplicados omitidos |
| `rf07_bench_minimal_context_is_smaller_than_baseline_without_losing_requirements` | Banco comparable de 24 encargos (abajo) |
| `rf07_project_b_brain_skills_compactions_and_manifests_never_reach_project_a` | Aislamiento estricto A/B (abajo) |

## Banco comparable

Reutiliza [`tests/orquestacion/banco/encargos.json`](../../src-tauri/tests/orquestacion/banco/encargos.json) (24 encargos, 4 huellas de repositorio sintéticas). Como en `capabilities::oa_banco`, se mide la entrada del **builder** (`Role::Senior`), que es a quien se refiere el campo `xcode` del fixture. Para cada encargo:

- **Base (sin selectividad ni compactación):** texto de sistema + cuerpo de **todas** las skills del registro (asignadas explícitamente en un proyecto gemelo) + historial íntegro.
- **Mínimo:** texto de sistema + skills que `skills::methods` elige por rol y huella + historial compactado con `compact_history(…, keep_recent = 2)` y los requisitos del encargo como criterios.
- **Historial sintético determinista:** encargo, plan, el mismo log de compilación tres veces, cierre y recordatorio del criterio.
- **Calidad comprobada por encargo:** el texto y el criterio de aceptación aparecen íntegros en el contexto mínimo, el último turno se conserva literal, las políticas (`Precedencia:`) están presentes y la skill `xcode` llega exactamente donde el banco lo espera.
- **Determinismo:** el banco se ejecuta dos veces y las filas deben coincidir.

Todos los valores son **estimaciones** (`bytes ÷ 4`, `METODO_TOKENS = "estimado:bytes/4"`). La columna «Observado» queda en «no observado» porque no se ha ejecutado ningún turno de proveedor: **no se afirma ningún ahorro facturado**.

| Encargo | Tipo | Skills elegidas | Base (estimado) | Mínimo (estimado) | Reducción estimada | Observado |
|---|---|---|---:|---:|---:|---|
| R01 | correccion | implement, debug | 2374 | 1078 | 54% | no observado |
| R02 | implementacion | implement, debug | 2372 | 1074 | 54% | no observado |
| R03 | implementacion | implement, debug | 2320 | 1080 | 53% | no observado |
| R04 | arquitectura | implement, debug | 2417 | 1078 | 55% | no observado |
| R05 | investigacion | implement, debug | 2412 | 1081 | 55% | no observado |
| R06 | revision | implement, debug | 2343 | 1064 | 54% | no observado |
| W01 | frontend | implement, debug | 2379 | 1075 | 54% | no observado |
| W02 | correccion | implement, debug | 2359 | 1060 | 55% | no observado |
| W03 | diseno | implement, debug | 2404 | 1078 | 55% | no observado |
| W04 | implementacion | implement, debug | 2362 | 1066 | 54% | no observado |
| W05 | logo | implement, debug | 2376 | 1058 | 55% | no observado |
| W06 | threat_model | implement, debug | 2428 | 1075 | 55% | no observado |
| A01 | correccion | implement, debug, xcode | 2409 | 1655 | 31% | no observado |
| A02 | implementacion | implement, debug, xcode | 2423 | 1647 | 32% | no observado |
| A03 | implementacion | implement, debug, xcode | 2415 | 1654 | 31% | no observado |
| A04 | revision | implement, debug, xcode | 2340 | 1638 | 30% | no observado |
| D01 | estadistica | implement, debug | 2307 | 1067 | 53% | no observado |
| D02 | correccion | implement, debug | 2316 | 1060 | 54% | no observado |
| D03 | implementacion | implement, debug | 2320 | 1056 | 54% | no observado |
| D04 | investigacion | implement, debug | 2396 | 1073 | 55% | no observado |
| X01 | correccion | implement, debug | 2473 | 1079 | 56% | no observado |
| X02 | implementacion | implement, debug | 2558 | 1091 | 57% | no observado |
| X03 | correccion | implement, debug | 2300 | 1053 | 54% | no observado |
| X04 | implementacion | implement, debug | 2409 | 1075 | 55% | no observado |
| **Total** | | | **57212** | **28015** | **51%** | no observado |

La tabla sale tal cual de la salida de la prueba (`--nocapture`). Mide la composición local del contexto, no los tokens del tokenizador de cada proveedor ni la caché de prompts.

## Aislamiento entre proyectos

Dos repositorios temporales: A (Rust/TS) y B (Apple). En la misma base se crean, para B: una regla aprobada, una decisión y una preferencia de Brain, una asignación explícita de la skill `github-flow` y una compactación con el mismo ámbito (`session:1`) que la de A. Después se prepara un turno real (`capabilities::prepare`) en cada proyecto con el mismo encargo.

| Superficie | Resultado |
|---|---|
| Brain (bloque de turno) | B recibe su regla (control positivo); A recibe la suya y ningún texto de B |
| Brain (recuperación directa `jev::conocimiento::contexto`) | Buscando con términos de B desde A no aparece ninguna entrada de B |
| Skills | `github-flow` y `xcode` llegan a B y nunca a A |
| Manifiestos | `listar_manifiestos` devuelve en cada proyecto solo su ejecución; el de A no contiene segmentos de skills de B; un proyecto con el mismo prefijo no ve nada |
| Compactaciones | El mismo ámbito no cruza proyectos; la versión se numera por proyecto; un prefijo del camino de A no devuelve nada |

No se ha encontrado ninguna fuga; la prueba queda como guarda de regresión.

## Defectos corregidos (rojo → verde)

| Defecto | Corrección | Rojo comprobado |
|---|---|---|
| El manifiesto guardaba `tokens` por segmento sin indicar que es una estimación, de modo que podía leerse como consumo observado | `contexto.rs`: constante `METODO_TOKENS` y campo `tokens_metodo` en cada `EntradaManifiesto`. No forma parte de `hash_total`, así que las huellas existentes no cambian | `rf07_manifest_tokens_are_labelled_as_estimates_and_never_as_observed_usage` falla sin el campo |
| `compact_history` devolvía `original_chars`/`compacted_chars` con `len()` (bytes UTF-8); en español inflaba ambas cifras y alteraba `reduction_percent` | `context_economy.rs`: `chars().count()` | `rf07_compaction_counts_characters_not_utf8_bytes` falla con `len()` |

Las compactaciones ya guardadas conservan las cifras con las que se crearon; no se migran.

## Comandos

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib rf07 -- --nocapture --test-threads=1   # 6 passed; imprime la tabla
cargo test --locked --manifest-path src-tauri/Cargo.toml                                              # 673 passed, 0 failed, 33 ignored (preexistentes; ninguno de RF-07)
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings               # OK
pnpm install --frozen-lockfile                                                                         # OK
pnpm build                                                                                             # OK
```

## Límites

- **Sin turnos reales de proveedor.** Todas las cifras son estimaciones locales (`bytes ÷ 4`). El ahorro facturado solo podrá afirmarse comparando `task_runs.input_tokens` observados en ejecuciones reales (banco B, H3), que no se han ejecutado aquí.
- **DEC-07 abierta.** No se elige ni se añade técnica de compactación ni presupuesto T2; el banco mide la compactación existente (`keep_recent = 2`).
- **Historial sintético.** El historial de cada encargo es una plantilla determinista con logs repetidos; la reducción depende de esa forma y no predice la de conversaciones reales.
- **Calidad por presencia.** La preservación de calidad se comprueba por presencia literal de requisitos, criterio, último turno, políticas y skill esperada; no se evalúa el resultado de un agente.
- **Base de comparación.** La base asigna todas las skills del registro al builder; no incluye catálogos de extensiones ni archivos nativos (`CLAUDE.md`, `AGENTS.md`) que cada CLI carga por su cuenta.
