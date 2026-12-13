# Validación v4.1 · Hilos + Flow (RF-09, FE-05, FE-06, FE-07)

**Base:** `origin/main @ 832adfd` (desciende de `f70e954`) · **Fecha:** 2026-12-13 · **Refs:** #171 #172 #170  
**Requisitos:** RF-09 (Hilos + Flow: raíz, subsesiones anidadas, delegaciones, artifacts, árbol y grafo del mismo dominio), FE-05/06/07 (fallo de creación de subhilo sin desvío de envío, paridad de bloques, veracidad sin marcadores demo en modo real).

## Causa y corrección

| Problema | Corrección |
|---|---|
| `Flow.tsx` promovía en `decisions()` los IDs duros `t.id === 'T-11' \|\| t.id === 'T-14'` también en modo real, mostrando decisiones aceptadas falsas en el carril «Tú». | Se extrae `buildFlowDecisions` en [hilosFlow.ts](../../src/next3/data/hilosFlow.ts): en modo real o en build de producción (`!import.meta.env.DEV`) solo entran tareas realmente `blocked` o `waiting`. Los marcadores `T-11`/`T-14` quedan acotados exclusivamente a modo demo DEV. |
| `Flow.tsx` solo proyectaba tareas en carriles/lista y recurría a `t().sessionId ?? 's1'` al pedir corrección, sin vista unificada de árbol y grafo sobre sesiones raíz, hijos, nietos, delegaciones y artifacts. | Se crea la proyección pura única `buildHilosFlowDomain` en [hilosFlow.ts](../../src/next3/data/hilosFlow.ts) y se integra en [Flow.tsx](../../src/next3/views/Flow.tsx) con alternancia **Flujo** (grafo + carriles) / **Árbol** / **Lista** / **Especificación** sobre el mismo conjunto de IDs sin duplicar sesiones ni crear un segundo dominio. `resolveNodeNavigation` navega únicamente a IDs verificados del proyecto activo y elimina el fallback `'s1'`. |
| Al cambiar entre proyectos (A → B → A) o con snapshot desfasado (`sync.project !== projectId`), las tareas o selecciones previas podían mezclarse entre proyectos. | `buildHilosFlowDomain` exige pertenencia a `projectId` y valida `sync.project === projectId` en modo real; ante snapshot ajeno devuelve `stale: true` con vista neutral sin fugas de A ni de B. |
| En [Workspace.tsx](../../src/next3/views/Workspace.tsx) (sección Hilos), las migas solo mostraban un nivel (`a.parent()`) y el formulario `thread-form` llamaba a `a.createThread` sin esperar el resultado real ni mostrar error ante fallo. | Se usa `hilos().ancestorsOf(a.sessionId())` para mostrar la cadena completa raíz › hijo › nieto con navegación exacta, una tira compacta de hilos del árbol activo con acceso directo a **Flujo**, y `submitSubthreadSafe` sobre `a.delegateThread` para que un fallo de creación muestre error inline, no envíe ningún mensaje al hijo anterior y no navegue a sesiones previas. `Context`, `Composer` y `store.ts` no se modificaron. |

## Escenarios verificados

Pruebas unitarias sobre la proyección pura y montaje real de `Flow.tsx` + `Workspace.tsx` + `createApp` + `RealBackend` + `appActions` en Chromium headless con Vite aislado e IPC Tauri controlado ([hilosFlow.test.ts](../../tests/hilosFlow.test.ts)), más comprobación intacta de [hilosEnvio.test.ts](../../tests/hilosEnvio.test.ts):

| Escenario | Resultado | Verificación |
|---|---|---|
| Raíz + hijo + nieto + delegaciones + artifact | Verde | `buildHilosFlowDomain` y el montaje en Chromium proyectan `101` (Raíz) → `102` (Hilo) → `103` (Subhilo), tareas `T-11`/`T-14`/`T-30` y artifact `scr-a` con aristas de jerarquía, delegación y artifact sin duplicados. |
| Coincidencia de dominio entre Árbol y Flujo (grafo) | Verde | Al alternar `Flujo` ↔ `Árbol` en `Flow.tsx` montado en Chromium, los conjuntos de IDs de sesiones, tareas y artifacts coinciden exactamente. |
| Ausencia de `T-11`/`T-14` falsos en modo real | Verde | En modo real con `T-11` (`done`), `T-14` (`running`) y `T-30` (`blocked`), el carril de decisiones `.dec[data-decision-id]` solo contiene `T-30`. |
| Navegación al ID exacto en Árbol, Flujo y Workspace | Verde | Pulsar el nieto `103` en Árbol abre `103` y muestra migas `101` › `102`; pulsar `102` en grafo Flujo abre `102`; pulsar `scr-a` abre su detalle de artifact. |
| Fallo de creación de subhilo no desvía envío al hijo anterior (FE-05/06/07) | Verde | Con `session_create_subsession` fallando desde el formulario `Nuevo hilo` en `Workspace.tsx`, se muestra `[data-thread-error="true"]`, `session_send` registra 0 envíos y la sesión activa no cambia. `tests/hilosEnvio.test.ts` sigue en verde. |
| Aislamiento A → B → A | Verde | El cambio a proyecto B muestra solo `201`/`202`/`T-40`/`scr-b` (0 restos de A) y navegar a `202` abre `202`; volver a A restaura `101`/`102`/`103`/`scr-a` sin restos de B. |

## Comandos ejecutados

```sh
pnpm install --frozen-lockfile                                          # OK
pnpm build                                                              # OK (tsc --noEmit && vite build)
node --experimental-strip-types --test tests/hilosFlow.test.ts          # 5 passed, 0 failed (incluye Chromium headless)
node --experimental-strip-types --test tests/hilosEnvio.test.ts         # 2 passed, 0 failed
pnpm test                                                               # 260 passed, 0 failed, 1 skipped (browserQaRuntime opt-in)
```

## Límites y alcance pendiente

- **App nativa Tauri:** esta validación es 100 % frontend/TS y montaje en Chromium headless con IPC Tauri controlado; no se ha compilado Rust (`src-tauri/`) ni ejecutado el bundle `.app` nativo. La norma del semáforo macOS (48 pt) y `src-tauri/` permanecen intactos.
- **Drag-and-drop en árbol/grafo:** la reorganización o reparentado por arrastre entre nodos de Hilos/Flow queda fuera de este lote; la vista actual opera por selección y navegación directa sobre la jerarquía persistida.
- **Split multichat (RF-08):** abrir una sesión hija en un nuevo panel split simultáneo depende del contrato multichat de RF-08; en este corte la selección abre la sesión hija en el espacio actual respetando identidad de proyecto.
- **Alcance de reserva:** no se han modificado `src/app/store.ts`, `src/ipc.ts`, `src/mock.ts`, `src/next3/store.ts`, `Context` ni `Composer`, ni hojas CSS compartidas.
