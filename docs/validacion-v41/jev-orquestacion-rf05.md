# Validación v4.1: orquestación de Jev (RF-05 · RF-06 local · RF-26 · CA-04 · CA-08)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-jev-work-rf05`
- **Issues:** Refs #172 #175 #170 (no se cierran)
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`). El esfuerzo Medium lo fija el encargo y no se puede comprobar desde la sesión.
- **Alcance:** solo backend Rust (`src-tauri/src/jev/*`, `src-tauri/src/work.rs`). Las pruebas usan SQLite en memoria. No hay red, llavero del sistema ni perfiles reales, y no se crea ninguna `.app`.

## 1. Matriz auditada

| Requisito | Pieza | Comprobado | Resultado |
|---|---|---|---|
| RF-05 modos | `orquestacion::modo`, `fijar_modo`, `en_turno` | `off` (por defecto), `jev_autonomy_mode=disabled/locked_off` y una política pausada imponen `off`: no se registran decisiones, no hay aprendizaje y no se añaden segmentos. `sombra` solo registra `mode='sombra'` y no expone `perfil_aplicado`. `on` registra `actuar`. El modo se guarda por proyecto: una clave vacía o un valor desconocido se rechazan y un valor corrupto se lee como `off` | Correcto |
| RF-05 modos (H1) | `jev::decide`, `provider_choice` | Con `Local` no se consulta. `Shadow` conserva el esfuerzo y el proveedor locales | Correcto |
| RF-05 modos (Compositor) | `jev::classify_composer_with` | En `Shadow` se aplicaba la recomendación: `used_jev=true`, así que la sugerencia salía con `source: jev` y Jev podía pedir el modelo ligero | **Defecto 2, corregido** |
| RF-05 T1 | `orquestacion::turno`, `ledger::estimar`, `mando::jev_aprendizaje_congelar` | Sin `jev.t1` todo es T0. Congelar A no congela B y al descongelar vuelve T1 | Correcto |
| RF-05 olvido | `ledger::olvidar` | Olvidar B no toca A. Olvidar una celda de otro rol no borra la celda del builder | Correcto |
| RF-05 fijaciones | `fijaciones::cargar/fijar`, `planner::proveedor` | Gana la más específica. Una fijación no disponible se *propone* y no se sustituye. Un esfuerzo fijado prevalece sobre T1. Una fijación con JSON corrupto no aplica nada. El plan es determinista (salvo `coste_ms`) | Correcto |
| RF-05 planner | `planner::planificar` | En todas las recetas × 4 riesgos × 3 alcances × causa conocida, cada dependencia apunta a un encargo anterior (grafo acíclico por construcción). Al fusionar `reproducir+corregir` (receta `correccion`), `verificar` y `revisar` perdían su dependencia y quedaban sin orden respecto al escritor | **Defecto 1, corregido** |
| RF-05 supervisor | `supervisor::decidir` | Como máximo 2 escalados automáticos; después, peldaño 4 `proponer`. Un permiso pendiente va al peldaño 5 sin consumir escalados. Un relevo con efecto externo incierto nunca es automático | Correcto |
| RF-06 local / RF-26 ledger | `ledger::registrar`, `desde_run`, `jev::totals`, `jev::record` | Idempotente por `run_id`: no sobrescribe la historia. Rechaza resultados no categóricos. Un turno en marcha, en cola o pausado por cuota no genera resultado. Un modelo sin precio deja el coste en `None` (desconocido, no 0) y el total agregado sigue siendo `None`. `record` no sobrescribe la traza de un run | Correcto |
| CA-04 errores | `jev::decide`, `classify_composer_with`, `configure` | `credential`, `budget`, `busy`, `timeout` y `revoked` dan `source=api_error`, sin modelo, tokens ni coste. Sin modelo, el resultado es `unconfigured`. Configurar sin credencial devuelve un error y nunca deja un modo activo | Correcto |
| CA-04 / CA-08 A/B en Jev | decisiones, señales, outcomes, fijaciones, ledger, estimador | El estimador de A da lo mismo con o sin los datos de B. El turno de A no aprende del turno de B. `diario::listar`, `jev_signals` y las fijaciones no cruzan proyectos | Correcto |
| CA-04 / CA-08 A/B en `work.rs` | `for_session`, `before_turn`, `context`, `join` | Con una sesión de B y el proyecto A: `before_turn` borraba `tests/evidence/reviewed_head` del trabajo de B (o del de A, cuando la sesión de B no estaba vinculada y tenía worktree), `context` filtraba el objetivo de B y `join` podía vincular la sesión de B al trabajo de A | **Defecto 3, corregido** |
| CA-08 `work.rs` | `list_active`, `current`, `reconcile_pull`, `assign`, `idle` | Filtran por proyecto. `assign` rechaza una sesión ajena. `idle(A)` ignora los turnos de B | Correcto |
| SQLite malformado | `modo`, `fijaciones::cargar`, `ledger::*`, `diario::listar`, `jev::settings` | Sin tablas: `off`, un error explícito o una exportación vacía, sin pánico. Si la configuración de Jev está corrupta o el plazo está fuera de rango, se lee como `Local` | Correcto |

## 2. Defectos (rojo → verde)

Fase roja (antes de corregir), con `cargo test --locked --lib jev_rf05`: `15 passed; 4 failed`.

1. **Las fases fusionadas pierden sus dependencias** (`src-tauri/src/jev/planner.rs`). Las dependencias se buscaban por igualdad exacta con `fase`, pero la fusión renombra la fase a `a+b`.
   - Rojo: `rf05_fases_fusionadas_conservan_las_dependencias` daba `[("reproducir+corregir", "builder", []), ("verificar", "verifier", []), ("revisar", "reviewer", [])]`. `rf05_dependencias_validas_y_aciclicas_en_todo_el_catalogo` daba `Some("correccion")/Low: verificar perdió su dependencia ["corregir"]`.
   - Corrección: una dependencia se resuelve contra cualquier parte de una fase fusionada y se deduplica. El cambio ocupa 7 líneas.
2. **El modo sombra aplicaba la clasificación del Compositor** (`src-tauri/src/jev/mod.rs`).
   - Rojo: `rf05_sombra_no_aplica_la_clasificacion_del_compositor` fallaba con «sombra no aplica la recomendación al compositor».
   - Corrección: en `Shadow` se conservan la recomendación y el consumo observado (`input/output_tokens`), pero `used_jev=false` y `reason="shadow"`. La consulta sigue haciéndose y contabilizándose, igual que en `decide` y `provider_choice`. `Active` no cambia.
3. **Contaminación entre proyectos en `work.rs`** (`for_session`, `join`).
   - Rojo: `ca04_una_sesion_de_b_no_altera_ni_lee_el_trabajo_de_a_o_b_desde_a` daba `sesión 1: B intacto — left: (None, None, None)`.
   - Corrección: `for_session` devuelve `None` si la sesión no pertenece a `project`. Comprueba la pertenencia con `session_any` y no cambia nada para las sesiones cerradas del propio proyecto. `join` no vincula una sesión de otro proyecto.
   - El control positivo comprueba que, con su propio proyecto, la sesión de B sigue viendo su objetivo y reiniciando su evidencia.

Fase verde: las 19 pruebas `jev_rf05` pasan.

## 3. Pruebas añadidas

- `src-tauri/tests/jev_rf05/mod.rs` (16 pruebas) se enlaza desde `src-tauri/src/jev/mod.rs`.
- `src-tauri/tests/jev_rf05/work.rs` (3 pruebas) se enlaza desde `src-tauri/src/work.rs`.

Ambos ficheros se enlazan con `#[cfg(test)] #[path]`, sin tocar `lib.rs`. Ninguna prueba lleva `#[ignore]`. Una carpeta sin `main.rs` no la compila Cargo como prueba de integración aparte.

## 4. Comandos y resultados

| Comando | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | `ok. 732 passed; 0 failed; 34 ignored` (los 34 ignorados ya existían y piden red, llavero o binarios reales; ninguno es nuevo). Las 19 `jev_rf05` pasan |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Sin avisos |
| `pnpm install --frozen-lockfile && pnpm build` | `✓ built` (solo el aviso existente `INEFFECTIVE_DYNAMIC_IMPORT`) |
| `cargo clean --manifest-path src-tauri/Cargo.toml` | Ejecutado antes de entregar |

## 5. Límites (N/V: no verificado aquí)

- **Llamadas reales a `api.typesafe.ai`** (`typesafe::models/evaluate`, `asesor::TypeSafe::consultar`, `jev_euro_rate`): sin red. Los caminos se prueban con cierres inyectados (`decide`, `classify_composer_with`, `configure`).
- **Llavero real del sistema** (`credential::read/save/delete`): no se toca. El camino `on` + T2 + peldaño 2 de `orquestacion::turno`, que llama a `asesor::typesafe` y lee la credencial, queda sin ejercitar.
- **Turnos reales de proveedores** (Codex/Claude/ACP), `refresh_stale_health` con CLI reales y la reserva de presupuesto diario contra SQLite compartido por varios hilos.
- **Comandos Tauri con `AppHandle`/`State`** (`mando::*`, `jev_configure`, `work_*`) y su resolución `project_path`. Tampoco se verifica la UI (`src/`).
- **Decisiones abiertas `DEC-03`** (matriz de autonomía y límites de delegación) **y `DEC-06`** (Conexiones y ajustes): no se decide nada. Las correcciones solo hacen cumplir la semántica ya documentada en el código: «sombra conserva la selección local» y la orquestación por proyecto.

Observaciones sin corregir, porque no se ha demostrado un defecto alcanzable dentro de la reserva:

- `mando::jev_fijacion_levantar` recibe solo `pin_id` y no comprueba el proyecto. Los identificadores son UUID y el comando no tiene caso de prueba sin `AppHandle`.
- `conocimiento::sucesor` resuelve el sucesor por id sin filtrar por proyecto. Depende de que `brain_links::save` rechace los enlaces entre proyectos, cosa que ya hace (fuera de la reserva).
- Dos fijaciones del mismo ámbito y tipo creadas en el mismo segundo se ordenan por `pin_id` (UUID). El resultado es determinista para un estado dado de la base, pero no sigue el orden de creación. Es una cuestión de política y no se ha tocado.
- `asesor::TypeSafe::consultar` no toma `jev_gate`, a diferencia de `provider_choice`. Sí comprueba el consentimiento justo antes de la llamada. La carrera con una revocación no se puede reproducir sin red ni llavero.
