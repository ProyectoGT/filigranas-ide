# OA-H3 · Jev, director de operaciones — evidencias para G-OA3

**Rama:** `sesion/orquestacion-h3` desde `origin/main @ f78e7fc` · **Agente:** 2 (orquestación) · **Fecha:** 2026-12-07
**Estado:** el ámbito del agente 2 en H3 está implementado y probado. **G-OA3 no puede declararse todavía**: faltan la sombra sobre ≥ 50 encargos reales, el banco B ejecutado de verdad, los pilotos `on`, la revisión de seguridad independiente y la aprobación del usuario (§6). Jev **no** se ha activado globalmente: `orquestacion.v2` vale `off` en todos los proyectos salvo que el usuario lo cambie por proyecto.

Datos en bruto: [`oa-h3/`](./oa-h3/).

## 1. Qué hace Jev ahora

Jev decide **cómo** se trabaja; no conversa con el usuario ni sustituye al PM, que sigue decidiendo **qué** se hace.

| Escalón | Qué decide | Dónde |
|---|---|---|
| **T0** (reglas, 0 tokens, p95 ≤ 25 ms) | Vía directa o receta, receta, equipo, rol y especialización, proveedor, esfuerzo, skills, revisión e independencia, paralelismo, presupuesto | `jev/planner.rs`, `jev/recetas.rs`, `resources/recetas/catalogo.json` |
| **T1** (ledger local) | Sustituye el esfuerzo de T0 solo con n ≥ 8, mejora ≥ 15 % e intervalo concluyente; si no, «datos insuficientes». Desactivado por defecto (`jev.t1`), congelable por proyecto | `jev/ledger.rs` |
| **T2** (asesor opcional) | Diagnóstico en el peldaño 2 si la decisión es ambigua, el impacto lo justifica y queda presupuesto (≤ 2 % del encargo, ≤ 20/día). Un asesor por consulta y sin cadenas. Desactivado por defecto (`jev.t2`) | `jev/asesor.rs` |

Las **fijaciones** del usuario (`jev_pins`) prevalecen sobre T0, T1 y T2. Una fijación que impide avanzar se **propone** revisar; nunca se sustituye en silencio (OA-T06).

### Modos de `orquestacion.v2` (por proyecto)

| Modo | Efecto en el turno | Registro |
|---|---|---|
| `off` (por defecto) | Ninguno | Solo lo de H1 (`D-SKILL` observar/sombra) |
| `sombra` | Ninguno: el prompt es idéntico a `off` (medido, §4) | Plan, supervisión, Brain y resultado del turno anterior como `sombra` |
| `on` | Añade la nota de rumbo, las reglas aprobadas de Brain y el resumen del PM, fuera del bloque administrado y dentro del manifiesto | Decisiones como `actuar` o `proponer` |

El flag solo decide quién propone. Admisión, permisos, alcance, kill-switch y aislamiento son del runtime y valen igual en los tres modos.

## 2. Paquetes OA-H3 entregados

| Paquete | Entrega | Commit |
|---|---|---|
| Selección de modelos, roles, especialización y esfuerzo | Planificador T0 con riesgo efectivo calculado desde rutas sensibles (nunca por debajo del percibido), suelo de perfil por riesgo y rol, D-PROV con fijaciones | `9980a98`, `f57f8b7`, `aa5d5ff` |
| Recetas proporcionales | 11 recetas como datos versionados; mínimos por riesgo sin excepción en `high`/`critical`; `planificacion_critica`; límite anti-burocracia solo por encima del umbral de coste (OA-08) | `9980a98` |
| Skills progresivas | D-SKILL: obligatorias de la receta + pedidas − vetadas; sugeridas en modo índice | `f57f8b7` |
| Contexto optimizado y reproducible | Reinyección solo tras compactación (OA-T15), orden del compositor confirmado por S-OA3, segmentos de Jev en el manifiesto | `3c62124`, `b1d3ff8` |
| Supervisión real del progreso | Avance por componentes; detectores de error repetido, oscilación, bucle de herramientas, consumo sin avance, atasco, espera humana y redundancia | `96331bf`, `b1d3ff8` |
| Bloqueos y escalado controlado | Escalera 0–5, un peldaño por evaluación, máximo 2 escalados automáticos, relevo solo con checkpoint verificado y sin efectos externos inciertos | `96331bf` |
| Relevos por cuota y continuidad | Decisión de relevo o espera (la ejecución es de `handoff_tx`, agente 1) | `96331bf` |
| Revisiones independientes por riesgo | `high` → proveedor distinto si existe (si no, limitación AE-21 registrada); `critical` → *goldfish* + aprobación | `9980a98`, `f57f8b7` |
| Aprendizaje y registro de decisiones | `jev_outcomes`/`jev_signals` (v7), estimador T1, olvidar/congelar/exportar, catálogo §8.1 completo en el diario | `64f8eb0`, `b63bc30`, `b1d3ff8` |
| Conocimiento (Brain) | Reglas aprobadas (`regla = 1`) como únicas normativas; decisiones, preferencias, hechos y evidencias como contexto citado; nunca inferencias, privados (`share = 0`), caducados ni sustituidos; conflictos marcados; resumen del PM ≤ 400 tokens | `017e868` |
| Asesores T2 | Trait `Asesor`, TypeSafe (solo señales, `jev.routing.v2`), modelos propios o locales con prueba de contrato; texto solo con `jev.advisor.text.v1` y recortado a 300 caracteres | `d71c2bc` |
| Control del usuario | Comandos para modo, fijaciones, aprendizaje y vista previa del plan | `5cbe59a` |

## 3. Escenarios OA-T

Verde = prueba automática en esta rama. Todas se ejecutan con `cargo test --lib` (497 pruebas, 0 fallos; `clippy --all-targets -D warnings` limpio).

| Escenario | Estado | Prueba |
|---|---|---|
| OA-T01 typo → un agente, sin plan | Verde | `jev::planner::tests::oa_t01_typo_es_directa_con_un_agente` |
| OA-T02 multimódulo → equipo pequeño | Verde | `oa_t02_funcionalidad_multimodulo_forma_equipo_pequeno` |
| OA-T03 `autoapprove.rs` → `high` + revisión independiente | Verde | `oa_t03_ruta_sensible_eleva_riesgo_y_anade_revision_independiente` |
| OA-T04 quitar mínimo `critical` → rechazo con 3 opciones | Verde | `oa_t04_quitar_minimo_critical_se_rechaza_con_opciones` |
| OA-T05 PM de Claude o de Codex → mismas decisiones T0 | Verde | `oa_t05_mismas_decisiones_desde_claude_o_codex` |
| OA-T06 fijación sin cuota → propone, no sustituye | Verde | `oa_t06_fijacion_sin_cuota_no_se_sustituye` |
| OA-T15 30 turnos sin reinyección; compactación → reinyección | Verde + evento real (§4.2) | `oa_t15_treinta_turnos_sin_cambios_no_reinyectan`, `oa_t15_mark_compacted_forces_full_reinjection_on_next_turn` |
| OA-T16 regla sustituida cede a la sucesora | Verde | `jev::conocimiento::tests::oa_t16_regla_sustituida_cede_a_su_sucesora` |
| OA-T17 «sin tests» frente a regla aprobada → conflicto | Verde (marca); «Decide» en Pulso es UI | `oa_t17_conflicto_con_regla_aprobada` |
| OA-T19 bucle → nota, escalado, PM | Verde (decisión); la parada la ejecuta el runtime | `jev::supervisor::tests::escalera_por_error_repetido`, `orquestacion::tests::on_anade_nota_de_rumbo_y_reglas_aprobadas` |
| OA-T20 oscilación A→B→A | Verde | `oscilacion_de_diff_dos_ciclos` |
| OA-T21 intención duplicada | Verde (detección y `duplicado_de` propuesto); el rechazo en la admisión es del agente 1 | `oa_t21_intencion_duplicada_entre_sesiones` |
| OA-T22/T23/T37/T38 cuota y relevo | Verde (decisión); la transacción es de `handoff_tx` | `atasco_y_cuota_relevan_solo_con_checkpoint` |
| OA-T27 un solo proveedor con riesgo `high` | Verde | `ae_21_un_solo_proveedor_registra_limitacion` |
| OA-T28 afirmar «tests verdes» no cuenta | Verde | `desde_run_toma_traits_aplicados_y_no_los_de_sombra` |
| OA-T29 n = 5 → T0 y «datos insuficientes» | Verde | `sin_tabla_no_rompe_y_sin_muestra_dice_datos_insuficientes` |
| OA-T30 olvidar | Verde | `olvidar_y_exportar_sin_texto_libre` |
| OA-T31 sin texto del proyecto en esquema y exportación | Verde | `olvidar_y_exportar_sin_texto_libre` |
| OA-T32 presupuesto de Jev agotado → T0 | Verde | `oa_t32_presupuesto_agotado_vuelve_a_t0` |
| OA-T34 resumen del PM ≤ 400 tokens | Verde | `oa_t34_resumen_pm_acotado`, `oa_t34_pm_recibe_resumen_en_su_primer_turno` |
| OA-T36 pánico en el planificador | Implementado (`catch_unwind` → camino de `off`), **sin prueba de inyección** | — |
| OA-T42 proyección sobre lo aprobado | Parcial: D-PRES propone si la estimación supera lo aprobado; el umbral sobre lo observado y la parada con checkpoint son del runtime | `d_pres_propone_si_supera_lo_aprobado` |
| OA-T46 asesor sin contrato; uno por decisión; fallo → T0 | Verde | `oa_t46_un_solo_asesor_y_sin_cadena` |
| OA-T45 v6 poblada → v7 | Parcial: subida probada; *downgrade* sin probar | `db::tests::h3_v6_to_v7_adds_jev_ledger_preserving_data` |
| OA-T07–T14, T18, T40 | Verdes desde H1 (suite dorada sin regenerar) | `cargo test oa_` (24 pruebas) |
| OA-T24, T25, T26, T33, T35, T39, T41, T43, T44 | Del agente 1 (runtime, admisión, UI, adaptadores) | — |

## 4. Pruebas con proveedores reales

Todas sobre un repositorio sintético en el directorio temporal, sin herramientas (`--tools ""`), sin MCP (`--strict-mcp-config`) y sin ajustes de usuario (`--setting-sources project`). Ningún proyecto ni credencial real se tocó; la autenticación es la de la CLI instalada.

### 4.1 S-OA3 · Orden de segmentos y reinyección frente a la caché (Claude)

Claude Code 2.1.339, `haiku` (claude-haiku-5-5), 3 encargos largos del banco (R02, R03, W04) × 4 turnos × 3 variantes + 1 calentamiento = 37 llamadas, 0 errores. Datos: [`oa-h3/s-oa3-claude.json`](./oa-h3/s-oa3-claude.json).

| Variante | Creación de caché T1 | Lectura T1 | Creación T2–T4 | Entrada ponderada* | Coste nocional |
|---|---|---|---|---|---|
| A · orden actual (texto + bloque; marcador «sin cambios») | 1.448 / 1.455 / 1.442 | 4.497 | 3.486 | **22.649** | 0,01217 $ |
| B · bloque estable primero | 1.448 / 1.456 / 1.442 | 4.497 | 4.245 | 24.076 (+6 %) | 0,01250 $ |
| C · reinyección del bloque en cada turno | 769 / 765 / 766 | 5.180 | 6.958 | 26.039 (+15 %) | 0,01202 $ |

\* entrada + 2 × creación (caché de 1 h) + 0,1 × lectura, la ponderación de tarifas de la API. Coste nocional: lo que informa la CLI; con suscripción no es un cobro.

**Decisión:** se mantiene el orden actual y se elimina el refresco periódico (`3c62124`). B no aprovecha la caché entre encargos porque Claude Code no pone el punto de caché tras el bloque. C es más caro. La creación más baja de C en T1 se explica porque su primer mensaje es idéntico al de A, ejecutado antes en la misma hora de caché: confirma que la caché entre sesiones solo se aprovecha con prefijos idénticos.

**Límites:** un modelo (haiku), una repetición, solo Claude. No mide calidad.

### 4.2 OA-T15 · Evento real de compactación (Claude)

Sesión real de 2 turnos y `/compact` con `--resume`. La CLI emite `{"type":"system","subtype":"compact_boundary"}` con `trigger: manual`, 6.625 → 1.855 tokens. Coincide con la condición del adaptador (`claude.rs`, `compact_boundary | microcompact_boundary`), que llama a `capabilities::on_compacted`. Datos: [`oa-h3/oa-t15-claude-compact-boundary.json`](./oa-h3/oa-t15-claude-compact-boundary.json).

Codex (`thread/compacted`, `contextCompaction`) y Antigravity (`session_compacted`) se cubren con las pruebas unitarias del agente 1. Su evento real no se ha capturado aquí.

### 4.3 S-OA1 · Semántica de tokens de Codex

`codex-cli 0.174.0`, `codex exec --json` + `exec resume`, 3 turnos: el `usage` de `turn.completed` es **acumulado del hilo** (entrada 19.621 → 39.378 → 59.353; caché 13.440 → 33.024 → 52.736). El adaptador de Filigranas usa el protocolo `app-server` (`thread/tokenUsage/updated`, con `last` por turno y `total` acumulado) y guarda `last`, así que no le afecta. Si algún camino usara `exec --json`, debe restar turnos. Datos: [`oa-h3/s-oa1-codex-exec.json`](./oa-h3/s-oa1-codex-exec.json).

Pendiente: confirmar `last`/`total` con el `app-server` real dentro de Filigranas (modo desarrollo).

## 5. Banco comparado en entorno controlado (H1 = `off`, `sombra`, `on`)

Los 24 encargos del banco de H1 más 4 casos de H3 pasan por el `prepare` real, con base en memoria, repositorios sintéticos y sin red. Esta prueba **no ejecuta agentes**, así que no mide calidad ni coste por trabajo aceptado. Datos: [`oa-h3/banco-h3-comparado.json`](./oa-h3/banco-h3-comparado.json) (commit `dbf26bd`).

| Medida | off (H1) | sombra | on |
|---|---|---|---|
| Tokens del bloque administrado del turno 1 (mediana · rango, 24 encargos) | 338 · 287–923 | 338 · idéntico | 338 · idéntico |
| Latencia de `prepare` (mediana · p95) | 2,25 · 2,46 ms | 2,96 · 3,16 ms | 2,92 · 3,10 ms |
| Decisiones registradas por turno (mediana) | 2 | 11 | 11 |
| Bucle de 3 fallos iguales | sin reacción | registrado, sin efecto | nota de rumbo (+42 tokens) |

Estructura del plan: 26 de 28 casos son `directa` con un solo agente; la anti-burocracia funciona. Tocar `autoapprove.rs` da `high` con 3 encargos y revisor de proveedor distinto. Las credenciales de despliegue dan `critical` con 4 encargos, revisión *goldfish* y aprobación del usuario. Una pregunta da `low` y un *researcher*.

**Lectura honesta:** `sombra` es inocuo (mismo prompt, +0,7 ms). `on` solo añade contexto cuando aporta (nota de rumbo, reglas aprobadas existentes, resumen del PM). El banco no contiene reglas de Brain y por eso Δ = 0. **No se declara ninguna mejora de coste ni de calidad**: requiere el banco B real (§6).

Sobre la línea base de H1: `banco-OA-H1.json` difiere del banco actual solo en los encargos Apple. El banco cuenta las rutas absolutas del checkout, ±51 caracteres × 16 rutas. La suite dorada las normaliza y pasa sin regenerar.

## 6. Estado de G-OA3 (§17.4)

| Criterio | Estado |
|---|---|
| 46 escenarios OA-T en verde en `on` sobre 2 proyectos reales | **Pendiente.** Los del agente 2 están en verde en pruebas (§3); faltan los del agente 1 y la ejecución sobre proyectos reales |
| Sombra ≥ 50 encargos reales con informe de discrepancias | **Pendiente.** Necesita que el usuario active `sombra` en 2 proyectos y trabaje con normalidad; `jev_decisions` ya guarda lo necesario |
| Banco B real frente a A (3 repeticiones) y pilotos `on` | **Pendiente.** Solo se han ejecutado S-OA3, OA-T15 y S-OA1. El banco de 24 necesita repositorios de ensayo con código real para sus criterios deterministas |
| Migración v7 probada sobre bases pobladas, con *downgrade* | Subida probada; *downgrade* pendiente (agente 1, junto con las columnas v7 de `engineering_envelopes`) |
| Revisión de seguridad independiente | Pendiente (admisión, `sbx`, configuraciones nativas y registro de skills) |
| Aprobación del usuario para `on` por defecto | No solicitada: los criterios anteriores van primero |

## 7. Traspaso al agente 1

Contratos que el agente 2 deja listos y que el agente 1 conecta en el runtime, en la base de datos o en la UI. No se ha creado otro planificador, otra base autoritativa ni otra infraestructura de ejecución.

1. **`feat(db)` `b63bc30`, para revisar:** `SCHEMA_VERSION = 7` y `jev::ledger::migrate_v7` en el bloque `version < 7`. Las columnas v7 de `engineering_envelopes` (OA-H3.1) van en el mismo bloque antes de publicar. Falta el *downgrade* de OA-T45.
2. **Esfuerzo aplicado en `on`:** `jev::orquestacion::perfil_aplicado(conn, run)` devuelve el `D-PERF` en modo `actuar`. `routing::prepare` puede leerlo para fijar `queue_effort`. Hoy Jev lo decide y lo registra, pero no lo aplica.
3. **Admisión:** cuando exista un `D-SUP` con `duplicado_de` (OA-T21), rechazar o reutilizar en la admisión. Para un `D-SUP` de relevo en modo `actuar`, llamar a `handoff_tx::request_handoff`.
4. **Entradas del supervisor que solo conoce el runtime:** `cuota_agotada`, `activo` + `ultimo_evento_ms` (atasco), `permiso_pendiente`, `checkpoint_verificado`, `efectos_externos_inciertos` y `diff_hash` por turno. `supervisor::Estado` ya los admite; hoy `orquestacion` solo rellena errores, herramientas y tokens.
5. **Ledger al cerrar el turno:** llamar a `jev::ledger::registrar(conn, &desde_run(conn, run)?)` en `runs::finish` (hoy se registra de forma diferida en el turno siguiente) y pasar `fuente_aceptacion = gate | usuario` y `tests_delta` del verificador.
6. **UI (Ajustes › Agentes, Equipo y Pulso):** comandos `jev_orquestacion_estado/fijar`, `jev_fijaciones_listar`, `jev_fijacion_crear/levantar`, `jev_aprendizaje_exportar/olvidar/congelar` y `jev_plan_previsualizar` (registrados en `lib.rs`), más las decisiones en modo `proponer` en Pulso.
7. **Retención de `jev_decisions`:** con `sombra`/`on` son unas 11 filas por turno. Conviene una purga como la del ledger (180 días).
8. **Asesor de modelo propio:** `asesor::Estructurado` espera una función `run_structured`. Conectarlo con el proveedor elegido por el usuario y ejecutar S-OA4.

## 8. Reproducir

```sh
cd src-tauri
env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE cargo test --locked --offline --lib
env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE cargo clippy --locked --all-targets -- -D warnings
OA_H3_OUT=/tmp/banco-h3.json cargo test --locked --offline --lib -q -- --ignored --exact capabilities::oa_banco_h3::oa_h3_banco_comparado
```

Los arneses de S-OA3 y de la compactación usan la CLI de Claude sobre un repositorio sintético y no forman parte de la suite. Sus parámetros están en §4.
