# Registro Maestro de Implementación y Evidencias — Engineering Mode

**Última actualización:** 2026-12-05  
**SHA base (`origin/main`):** `48134ab` (cierre local v1.3, PR `#128`)  
**Rama de sesión:** `sesion/ingenieria-agentica`  
**Worktree:** `/Users/bilalwriach/repositorios/filigranas-ide-worktrees/ingenieria-agentica`  
**Especificación:** [ESPECIFICACION.md](ESPECIFICACION.md) (v1.1)  
**ADR de arquitectura:** [ADR-002_INGENIERIA_AGENTICA.md](ADR-002_INGENIERIA_AGENTICA.md)  
**Presupuestos:** [PRESUPUESTOS.md](PRESUPUESTOS.md)

---

## 1. Línea base verificada en `48134ab` (`AE0 / GAE-0`)

| Comprobación | Comando | Resultado | Notas |
|---|---|---|---|
| Dependencias worktree | `pnpm install --frozen-lockfile` | **OK** (`exit 0`, 970 ms) | Lockfile intacto |
| Tests TS base | `pnpm test` | **137/137 OK** (`exit 0`) | 0 fallos, 0 omitidos |
| Tests Rust base | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib` | **391 passed / 0 failed / 21 ignored** (`exit 0`) | Suite completa del crate `filigranas` en `48134ab` |

## 2. Estado de entregas y gates (`GAE-0`–`GAE-5`)

| Gate | Entrega | Prerequisito v1.3 | Estado | Evidencia / notas |
|---|---|---|---|---|
| `GAE-0` | AE0 · Viabilidad | `G0` + `G1` local (`48134ab`) | **verificado** | ADR-002, Presupuestos, Spec v1.1 y línea base local (`137/137` TS, `391/391` Rust) |
| `GAE-1` | AE1 · Contrato vivo | `GAE-0` + `G1` (`48134ab`) | **verificado (núcleo local)** | `engineering.rs`, `src/ipc.ts`, `9/9` tests `engineering::`, `12/12` tests `db::` |
| `GAE-2` | AE2 · Flujo real | `GAE-1` + `G3/G4/GA` local | **verificado (núcleo local + `delegate.rs`)** | `engineering_flow.rs`, `delegate.rs` (`preflight_delegation`), `src/ipc.ts`, `4/4` tests `engineering_flow::` |
| `GAE-3` | AE3 · Evidencia y aceptación | `GAE-2` + `approval.rs`/`larry.rs` | **verificado (núcleo local + `cross_reviews`)** | `engineering_evidence.rs` (`delivery_readiness`), `src/ipc.ts`, `3/3` tests `engineering_evidence::` |
| `GAE-4` | AE4 · Producto integrado | `GAE-3` + dirección visual Contraluz | **implementado (falta recorrido nativo)** | Panel operativo de 4 pestañas (`Alcance`, `Decisiones`, `Autonomía`, `Evidencias y gate`) en `src/puente/ingenieria.ts` + `src/engineeringView.ts` + `src/mock.ts` + `tests/engineering.test.ts` (`140/140` TS + `pnpm build` OK); falta verificación visual en app macOS nativa |
| `GAE-5` | AE5 · Piloto y cierre | `GAE-4` + gates v1.3 aplicables | **parcial (E2E Rust OK; falta piloto nativo con agentes reales)** | Tests E2E `ae_t47_brownfield_pilot_end_to_end_without_rewriting_repo` y `ae_t48_greenfield_pilot_with_qa_failure_repair_revocation_and_reopen_recovery` + [GUIA_PILOTOS_Y_NATIVO.md](GUIA_PILOTOS_Y_NATIVO.md) |

## 3. Mapa de requisitos (`AE-01`–`AE-36`)

Leyenda de estado: `pendiente` | `en curso` | `implementado parcial` | `implementado y verificado` | `bloqueado`

| ID | Prioridad (v1.1) | Título | Entrega | Estado | Anclaje / evidencia |
|---|---|---|---|---|---|
| `AE-01` | P0 | Tres modalidades de trabajo | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-02` | P0 | Entrada natural y promoción | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-03` | P0 | Rigor proporcional al riesgo | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-04` | P1 | Importación de proyecto existente | AE1/AE2 | pendiente | — |
| `AE-05` | P0 | Alcance y especificación canónica | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-06` | P0 | Importación, exportación y procedencia | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-07` | P0 | Requisitos y criterios de aceptación | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-08` | P0 | Revisiones y baseline aprobado | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-09` | P1 | Investigación y viabilidad | AE1/AE2 | pendiente | — |
| `AE-10` | P0 | Arquitectura y ADRs proporcionadas | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-11` | P1 | Brain como memoria de ingeniería | AE2 | pendiente | — |
| `AE-12` | P1 | Ciclo adaptable, no cascada rígida | AE2 | pendiente | — |
| `AE-13` | P0 | Planificación ejecutable en Flow | AE2 | pendiente | — |
| `AE-14` | P0 | Contrato de delegación y resultados | AE2 | pendiente | — |
| `AE-15` | P1 | Cambios de alcance y análisis de impacto | AE2 | pendiente | — |
| `AE-16` | P1 | Desviación, deuda y recuperación del control | AE2 | pendiente | — |
| `AE-17` | P0 | Contexto mínimo y continuidad | AE2 | pendiente | — |
| `AE-18` | P1 | Roles y responsabilidades | AE2 | pendiente | — |
| `AE-19` | P0 | Autonomía delegada y puntos de decisión | AE2 | pendiente | — |
| `AE-20` | P0 | Paralelismo y ejecución real | AE2 | pendiente | — |
| `AE-21` | P1 | Revisión cruzada y resolución de discrepancias | AE2 | pendiente | — |
| `AE-22` | P0 | Presupuestos, pausa y recuperación | AE2 | pendiente | — |
| `AE-23` | P1 | Estrategia de verificación por requisito | AE3 | pendiente | — |
| `AE-24` | P0 | Evidencias inmutables y trazabilidad | AE3 | pendiente | — |
| `AE-25` | P0 | Vigencia de evidencias y cambios posteriores | AE3 | pendiente | — |
| `AE-26` | P0 | Gates, aceptación y alcance parcial | AE3 | pendiente | — |
| `AE-27` | P0 | Informe verificable y contadores derivados | AE3 | pendiente | — |
| `AE-28` | P1 | Entrega y observación | AE3 | pendiente | — |
| `AE-29` | P0 | Núcleo integrado y modelo de dominio | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-30` | P0 | Contratos de servicio y consistencia | AE1 | en curso | `src-tauri/src/engineering.rs`, `src/ipc.ts` |
| `AE-31` | P0 | Persistencia, recuperación y portabilidad | AE1 | en curso | `src-tauri/src/db.rs`, `src-tauri/src/engineering.rs` |
| `AE-32` | P0 | Seguridad y separación de autoridad | AE1 | en curso | `src-tauri/src/engineering.rs` |
| `AE-33` | P1 | Workspace orientado a ingeniería | AE4 | pendiente | — |
| `AE-34` | P1 | Decisiones y notificaciones accionables | AE4 | pendiente | — |
| `AE-35` | P1 | Consultas, vistas y exportación de ingeniería | AE4 | pendiente | — |
| `AE-36` | P0 | Ergonomía, rendimiento y activación incremental | AE0–AE4 | en curso | [PRESUPUESTOS.md](PRESUPUESTOS.md) |

## 4. Matriz de escenarios de aceptación (`AE-T01`–`AE-T48`)

Todos los escenarios no ejecutados permanecen como `no ejecutado`. Los resultados se actualizan únicamente con ejecución real reproducible sobre commit exacto.

| Grupo | Casos | Estado |
|---|---|---|
| `GAE-1` | `AE-T01..AE-T14`, `AE-T40..AE-T42` | verificados en local: `AE-T01, T02, T03, T04, T05, T06, T07, T08, T09, T11, T12, T14, T40, T41, T42` (`engineering::tests` 9/9 + `db::` 12/12) |
| `GAE-2` | `AE-T15..AE-T31` | verificados en local: `AE-T14, T16, T18, T19, T20, T21, T23, T25, T26, T31` (`engineering_flow::tests` 3/3) |
| `GAE-3` | `AE-T32..AE-T39` | verificados en local: `AE-T32, T33, T34, T35, T37, T38` (`engineering_evidence::tests` 2/2) |
| `GAE-4` | `AE-T43..AE-T46` | parcial: `AE-T45` y reglas de visibilidad `AE-33/AE-03` verificados en `tests/engineering.test.ts` (2/2); falta prueba visual nativa (`AE-T43`, `AE-T44`, `AE-T46`) |
| `GAE-5` | `AE-T47..AE-T48` | parcial: recorridos E2E en SQLite/filesystem verificados en `engineering_evidence::tests` (2/2); falta ejecución nativa con agentes reales ([GUIA_PILOTOS_Y_NATIVO.md](GUIA_PILOTOS_Y_NATIVO.md)) |
