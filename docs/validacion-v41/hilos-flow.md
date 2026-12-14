# Validación v4.1 · Hilos + Flow (RF-09, RF-08, CA-04, FE-05, FE-06, FE-07)

**Base:** `origin/main @ 8e10366` (incluye `#246` compositores independientes en splits sobre sesiones canónicas y `#247`) · **Fecha:** 2026-12-14 · **Refs:** #171 #172 #170  
**Modelo efectivo:** Gemini 4 Neon (Medium)  
**Requisitos:** RF-09 (Hilos + Flow: raíz, subsesiones anidadas, delegaciones, artifacts, árbol y grafo del mismo dominio, y apertura directa en split), RF-08 / CA-04 (splits multichat sobre sesiones canónicas con compositores independientes, tope de 6 paneles y cierre sin detener runs), FE-05/06/07 (fallo de creación de subhilo sin desvío de envío, paridad de bloques, veracidad sin marcadores demo en modo real).

## Causa y corrección

| Problema | Corrección |
|---|---|
| `Flow.tsx` promovía en `decisions()` los IDs duros `t.id === 'T-11' \|\| t.id === 'T-14'` también en modo real, mostrando decisiones aceptadas falsas en el carril «Tú». | Se extrae `buildFlowDecisions` en [hilosFlow.ts](../../src/next3/data/hilosFlow.ts): en modo real o en build de producción (`!import.meta.env.DEV`) solo entran tareas realmente `blocked` o `waiting`. Los marcadores `T-11`/`T-14` quedan acotados exclusivamente a modo demo DEV. |
| `Flow.tsx` solo proyectaba tareas en carriles/lista y recurría a `t().sessionId ?? 's1'` al pedir corrección, sin vista unificada de árbol y grafo sobre sesiones raíz, hijos, nietos, delegaciones y artifacts. | Se crea la proyección pura única `buildHilosFlowDomain` en [hilosFlow.ts](../../src/next3/data/hilosFlow.ts) y se integra en [Flow.tsx](../../src/next3/views/Flow.tsx) con alternancia **Flujo** (grafo + carriles) / **Árbol** / **Lista** / **Especificación** sobre el mismo conjunto de IDs sin duplicar sesiones ni crear un segundo dominio. `resolveNodeNavigation` navega únicamente a IDs verificados del proyecto activo y elimina el fallback `'s1'`. |
| Al cambiar entre proyectos (A → B → A) o con snapshot desfasado (`sync.project !== projectId`), las tareas o selecciones previas podían mezclarse entre proyectos. | `buildHilosFlowDomain` exige pertenencia a `projectId` y valida `sync.project === projectId` en modo real; ante snapshot ajeno devuelve `stale: true` con vista neutral sin fugas de A ni de B. |
| En [Workspace.tsx](../../src/next3/views/Workspace.tsx) (sección Hilos), las migas solo mostraban un nivel (`a.parent()`) y el formulario `thread-form` llamaba a `a.createThread` sin esperar el resultado real ni mostrar error ante fallo. | Se usa `hilos().ancestorsOf(a.sessionId())` para mostrar la cadena completa raíz › hijo › nieto con navegación exacta, una tira compacta de hilos del árbol activo con acceso directo a **Flujo**, y `submitSubthreadSafe` sobre `a.delegateThread` para que un fallo de creación muestre error inline, no envíe ningún mensaje al hijo anterior y no navegue a sesiones previas. `Context`, `Composer` y `store.ts` no se modificaron. |
| Desde `Flow.tsx` (Árbol, Grafo/Flujo e Inspector) no existía acción directa **Abrir en split** integrada con los paneles canónicos de RF-08 ni gestión reactiva de intención acotada por proyecto. | Se añaden `requestSplitSession`, `consumeSplitSession`, `clearSplitSessionIntent`, `openSessionInSplitLayout` y `splits.openInSplit` en [chatSplits.ts](../../src/next3/data/chatSplits.ts), más `resolveSplitNavigation` en [hilosFlow.ts](../../src/next3/data/hilosFlow.ts). [Flow.tsx](../../src/next3/views/Flow.tsx) añade **Abrir en split** en **Árbol** (sesiones y delegaciones con sesión dueña), **Flujo/Grafo** (nodos de sesión y tareas con `sessionId` dueño) e **Inspector** lateral (sesión y tarea vinculada). [Workspace.tsx](../../src/next3/views/Workspace.tsx) consume la intención solo si coincide `projectId` y el dominio no está `stale`, descarta intenciones obsoletas en `A → B → A` y muestra aviso `toast` cuando se alcanza el límite de 6 paneles sin perder paneles previos. |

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
| Abrir en split desde Árbol, Grafo e Inspector (RF-09/RF-08/CA-04) | Verde | En Chromium headless (`window.__TAURI_INTERNALS__` con `metadata` instalado antes de los imports dinámicos), pulsar **Abrir en split** desde Árbol (sesión `103`), Grafo (tarea `T-30` → sesión `102`) e Inspector (tarea `T-14` → sesión `103`) monta dos `.cs-pane` con compositores independientes sobre sesiones canónicas sin duplicar sesiones ni mezclar borradores. |
| Límite de 6 paneles con aviso explícito | Verde | Al intentar abrir una 7.ª sesión (`107`) con 6 paneles abiertos (`101..106`), `openInSplit` devuelve `{ ok: false, reason: 'max_panes' }`, `Workspace.tsx` muestra `toast` de límite alcanzado y los 6 paneles previos quedan intactos. |
| Descarte de intención obsoleta en A → B → A | Verde | Una intención pendiente para proyecto `A` registrada durante transición a `B` se descarta automáticamente en `Workspace.tsx` y no abre paneles inesperados al regresar a `A`. |
| Cierre de panel sin detener run activo | Verde | Cerrar el panel abierto para `103` mientras `state === 'running'` conserva el estado del run, registra 0 llamadas `session_stop`/`session_cancel`/`session_abort` y no emite aviso de detención. |

### Registro rojo → verde

- En la primera ejecución del montaje Chromium de **Abrir en split**, la prueba detectó una condición de carrera en el propio harness entre el cierre rápido de paneles (`closeAllSplits`) y la resolución asíncrona de `app.openSession('103')` previa al cambio a `'101'`, abriendo `103,102` en vez de `101,102`. Al esperar a que `app.sessionId()` convergiera tras cada transición en el harness, las 28 pruebas dirigidas y toda la suite pasaron a verde (0 fallos).

## Comandos ejecutados

```sh
pnpm install --frozen-lockfile                                                                    # OK
pnpm build                                                                                        # OK (tsc --noEmit && vite build)
node --experimental-strip-types --test tests/hilosFlow.test.ts tests/splitsWorkspaceMontaje.test.ts tests/chatPanels.test.ts
                                                                                                  # 28 passed, 0 failed, 0 skipped
pnpm test                                                                                         # 376 passed, 0 failed, 1 skipped (browserQaRuntime opt-in preexistente)
```

## Límites y alcance pendiente (N/V)

- **Ventana nativa WKWebView / bundle macOS (N/V):** esta validación es 100 % frontend/TS y montaje en Chromium headless con IPC Tauri controlado; no se ha compilado Rust (`src-tauri/`) ni ejecutado la app `.app` nativa en WKWebView. La norma del semáforo macOS (48 pt) y `src-tauri/` permanecen intactos.
- **Drag-and-drop en árbol/grafo (N/V):** la reorganización o reparentado por arrastre entre nodos de Hilos/Flow queda fuera de este lote; la vista opera por selección, navegación directa y **Abrir en split** sobre la jerarquía persistida.
- **Alcance de reserva:** solo se modificaron `src/next3/data/chatSplits.ts`, `src/next3/data/hilosFlow.ts`, `src/next3/views/Flow.tsx`, `src/next3/views/Workspace.tsx` (consumo de intención y aviso de tope), `tests/hilosFlow.test.ts` y `docs/validacion-v41/hilos-flow.md`. No se tocaron `Composer`, `SessionBar`, `MessageView`, `reasoning`, `store.ts`, `src-tauri/` ni `package.json`.
