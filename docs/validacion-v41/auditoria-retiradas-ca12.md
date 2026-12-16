# Validación v4.1 · Auditoría de retiradas y datos preservados (CA-12)

- **Fecha:** 2026-12-13 · **actualización de evidencia:** 2026-12-15
- **Base:** `origin/main` @ `d0badb1d0cb39f2616eb634e626cba44a9357830` (la auditoría inicial usó `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`; entre ambas fusionaron #222, #223, #246 y #248)
- **Rama:** `sesion/v41-ca12-paridad-final`
- **Refs:** #172 #175 #170 (no se cierran)
- **Requisito:** CA-12 («Limpieza: cada retirada tiene justificación, reemplazo o prueba de ausencia de consumidores, datos preservados y regresión cubierta. Mocks no alcanzan producción») y RF-20/RF-10/UX-34/UX-39 en lo que condicionan las retiradas.
- **Modelo efectivo:** `opencode/mimo-v2.6-flash-free` (OpenCode; el esfuerzo no está soportado según la CLI). La auditoría inicial la hizo OpenCode API / DeepSeek V4.1 Flash Free con relevo posterior a Claude Opus 5.5; este repaso no usa ningún proveedor de pago.
- **Alcance de esta actualización:** solo este documento, `docs/validacion-v41/ca12-paridad-final.md`, `tests/ca12ParidadFinal.test.ts` y `scripts/validacion-v41/ca12-paridad-final.mjs`. No se toca `src/`, `src-tauri/`, `README.md`, `estado-requisitos.*`, otros tests ni otros documentos; no se compila Rust, no se crea ni reemplaza una `.app` y no se retira código nuevo.
- **Resultado:** CA-12 **avanza a parcial-alto**. Las tres retiradas de presentación que esta auditoría dejó «en curso» están **fusionadas** en `d0badb1` (Negro intenso en #222, paneles libres en #223/#246, Observar en #248) y sus condiciones tienen prueba de consumidores, datos preservados y regresión. Dokploy sigue sin ser el proveedor activo, con su historia SQLite y credenciales conservadas. Quedan **abiertos** los límites nativos (WKWebView/WebView2), Linux, proveedores externos y la validación con CI, detallados en §7 y en `ca12-paridad-final.md`.

## 0. Cómo leer esta auditoría

| Estado | Significado |
|---|---|
| **Retirado en la base** | No hay registro, ruta ni consumidor de runtime en `d0badb1`. |
| **En curso, no fusionado** | Existe una rama o commit con la retirada, pero no es ancestro de esta base. No se presenta como hecho. En `d0badb1` **ninguna** de las retiradas de este documento queda en este estado: #222, #223, #246 y #248 son ancestros verificados con `git merge-base --is-ancestor`. |
| **Conservado a propósito** | Dato, migración o valor histórico que no debe borrarse aunque la superficie de producto desaparezca. |
| **N/V** | No verificado en esta ejecución. No equivale a aprobado. |

La auditoría es de **solo lectura** sobre el código. Las únicas escrituras de esta actualización son este documento, `docs/validacion-v41/ca12-paridad-final.md`, `tests/ca12ParidadFinal.test.ts` y `scripts/validacion-v41/ca12-paridad-final.mjs`. No se ha borrado ningún archivo de producto ni ninguna tabla.

## 1. Núcleo simulado: `src/mock.ts` y la barrera DEV (#208)

*Re-verificado en `d0badb1` (2026-12-15): la barrera DEV de `src/main.ts:64-84` sigue intacta, `pnpm build` vuelve a emitir 105 archivos en `dist/assets/` sin ningún `mock-*.js` ni `mocks-*.js`, y `tests/ca12Retiradas.test.ts` sigue en verde. Nada de esta sección cambió entre `c7d4b42` y `d0badb1`.*

### 1.1. Estado y consumidores

| Elemento | Estado | Evidencia |
|---|---|---|
| `src/mock.ts` | **Conservado**, solo para desarrollo/pruebas | Implementa el núcleo simulado y `mockIPC` de `@tauri-apps/api/mocks`. No se elimina: sigue siendo necesario para el recorrido de navegador en desarrollo y para las pruebas de paridad IPC. |
| `src/main.ts` | **Barrera de producción** | `nativo` arranca Tauri; `!nativo && import.meta.env.DEV` carga `@tauri-apps/api/mocks` y `./mock` mediante `import()` dinámico; `!nativo && !DEV` no simula, no arranca y muestra un mensaje mínimo (`src/main.ts:64-84`). |
| `tests/ipcParity.test.ts` | Consumidor de **texto fuente** | Lee `src/mock.ts` con `readFileSync` para comparar comandos con `src/ipc.ts`; no lo importa en runtime. |
| `tests/mockProduccion.test.ts` | Consumidor de **texto fuente + build temporal** | Extrae el bloque de arranque de `src/main.ts`, inyecta cargadores de prueba y compila un build de producción en un directorio temporal. No forma parte del bundle. |
| `tests/quickRunCabecera.test.ts` | Referencia documental | El comentario cita la cadena `index.html → src/main.ts → src/mock.ts`; no importa el mock. |

**Inventario de importadores reales de `src/mock.ts`:** solo `src/main.ts`, y solo mediante `await import('./mock')` dentro de la rama DEV. No hay `import` estático desde `src/main.ts` ni desde otro archivo de `src/`.

### 1.2. Build de producción

- `pnpm build` ejecuta `tsc --noEmit && vite build`.
- La constante `import.meta.env.DEV` se sustituye por `false` en producción y Vite elimina la rama con los `import()` dinámicos. El resultado esperado es que no existan chunks `mock-*.js` ni `mocks-*.js` en `dist/`.
- `tests/mockProduccion.test.ts` ya compila un build temporal y comprueba marcadores del mock (`Users/demo/repositorios`, `mockWindows`, `mockIPC`, `bitacola/src/lib/queue.ts`).
- `tests/ca12Retiradas.test.ts` añade la comprobación directa sobre `dist/` cuando existe: ningún archivo `mock-*.js` o `mocks-*.js`.
- La evidencia previa de #208 (`docs/validacion-v41/mock-produccion.md`) documenta que antes de la barrera se emitía `mock-CoQVo7mN.js` (2.044,64 kB) y `mocks-BqZLzJ5v.js` (1,5 kB); después dejaron de emitirse.

### 1.3. Datos preservados

El mock no posee tablas ni claves propias. El recorrido de navegador usa preferencias generales que **no se borran**:

- `fn3.theme`, `fn3.sideW`, `fn3.sideOpen` (`src/next3/store.ts`).
- `filigranas.ui.v1` (`src/ui/store.ts`) y sus claves v0 de tema, calma y borradores.
- `filigranas.borradores` (`src/drafts.ts`).

**Límite:** el modo de producción fuera de Tauri no es un recorrido de producto; muestra un mensaje y no simula datos. La validación nativa del arranque no se repite aquí (N/V).

## 2. Backend de demostración: `src/next3/data/demo.ts` y `DemoBackend`

*Re-verificado en `d0badb1`: el inventario determinista de importadores sigue siendo exactamente `src/mock.ts ← src/main.ts` y `src/next3/data/demo.ts ← src/next3/data/backend.ts`, y `backend.ts` no tiene importadores de runtime. Nada de esta sección cambió.*

### 2.1. Inventario de importadores

| Archivo | Relación | ¿Runtime de producción? |
|---|---|---|
| `src/next3/data/backend.ts` | `import * as demo from './demo'`; define `DemoBackend` y lo usa para `world()`, `messages()` y el stream simulado | **No**: `backend.ts` no tiene ningún importador de runtime. |
| `src/next3/data/real.ts` | `import type { World, LiveEvent, FiligranasBackend, LarryStatus, LarryDiff } from './backend'` | No: import de tipos, se borra al compilar. |
| `src/next3/data/contextoReal.ts` | `import type { World } from './backend'` | No. |
| `src/next3/data/hilosFlow.ts` | `import type { World } from './backend'` | No. |
| `src/next3/store.ts` | `import type { FiligranasBackend, World } from './data/backend'` | No. |
| `src/next3/views/Tools.tsx` | `import type { LarryStatus } from '../data/backend'` | No. |
| `tests/contextoReal.test.ts` | `import type { World } from '../src/next3/data/backend.ts'` | No: prueba de tipos. |

- No existe ningún `new DemoBackend()` fuera de `backend.ts`; la clase solo se declara allí.
- `demo.ts` exporta fixtures de proyectos, sesiones, agentes, mensajes, notas, canvas, tareas, flows, runs, commits, cambios, diffs, PRs, releases, artifacts, contenedores, logs, QA y `away`.
- `backend.ts` contiene textos de fixture como «Desplegando en Dokploy…»; son datos de demostración, no un proveedor activo ni una llamada real.

### 2.2. Separación entre pruebas/desarrollo y bundle

| Contexto | Uso | Resultado |
|---|---|---|
| Pruebas Node | `tests/contextoReal.test.ts` importa solo tipos; otras pruebas leen fuentes o usan dobles propios | `demo.ts` no se ejecuta por el mero hecho de correr `pnpm test` salvo que una prueba lo importe expresamente. |
| Desarrollo en navegador | El arranque de `src/main.ts` usa `src/mock.ts`, no `DemoBackend` | `DemoBackend` no es el núcleo simulado de `index.html`. |
| Producción Tauri | `src/next3/data/real.ts` es el backend real; `backend.ts` solo aporta tipos | `demo.ts` y `DemoBackend` no entran por una arista de runtime. |
| Bundle de producción | Sin importador de runtime de `backend.ts`, Vite no debe emitir el módulo de demo | Se comprueba con el inventario determinista y con la ausencia de chunks mock en `dist/`. |

### 2.3. Datos preservados

`demo.ts` y `DemoBackend` **no poseen** tablas SQLite ni claves `localStorage` propias. Si en el futuro se retiran, no se pierde ningún dato de usuario. Las preferencias que usa la app de demostración son las generales de Next (`fn3.theme`, `fn3.sideW`, `fn3.sideOpen`) y no se eliminan con el fixture.

**Decisión:** se conserva el fixture para pruebas y desarrollo explícito; no se conecta a la ruta de producción. La ausencia de consumidor de runtime lo convierte en candidato a limpieza posterior, pero retirarlo ahora exigiría demostrar antes que ninguna prueba o rama lo necesita. **No se retira en este encargo.**

**Límite:** `src/next3/views/Simple.tsx` solo exporta hoy `Terminal` y `Archivos` (lo comprueba `tests/ca12Retiradas.test.ts:188-189`, que prohíbe `export function Observar`); ya no hay demo de Observar que validar. Cualquier componente de demostración nuevo exige su propia paridad antes de entrar en el bundle de producción.

## 3. Observar (RF-10): retirada ejecutada con paridad verificada

### 3.1. Estado en la base

**Retirado en la base.** `src/next3/views/Observar.tsx` fue eliminado por `94ed909` (`refactor(next3): retira Observar trasladando paridad a Pulso y Ajustes`) y fusionado en PR #248 (`de079f0`, ancestro verificado de `d0badb1`). El Pulso compacto de `src/next3/views/Pulso.tsx` sigue montado en la barra lateral (PR #204) y la paridad restante vive en `Ajustes > Jev` (`JevOrquestacionProyecto` en `src/next3/views/Tools.tsx`). El detalle del traspaso, la evidencia Chromium y los límites están en `docs/validacion-v41/retiro-observar-archivar-focus.md` (fusionado en `658cb81`); este documento registra la condición contrastada contra `d0badb1`.

### 3.2. Consumidores y puntos de entrada

| Consumidor | Estado en `d0badb1` | Evidencia |
|---|---|---|
| `src/next3/views/Observar.tsx` | **Eliminado** | `git log --diff-filter=D` lo registra en `94ed909`; `existsSync` → `false` (`tests/ca12Retiradas.test.ts`). |
| `src/next3/views/Desk.tsx:25,66,68` | **Ruta heredada resuelta** | `ActiveToolId = Exclude<ToolId, 'observar'>`; `raw === 'observar' ? 'ajustes' : raw` y un efecto que migra `a.tool() === 'observar'` a `'ajustes'`. |
| `src/next3/views/Palette.tsx:10` | **Sin comando** | `TOOLS` se declara como `Exclude<ToolId, 'observar'>` y no incluye la entrada. |
| `src/next3/views/Tools.tsx` | **Sin «Abrir en Observar»** | El botón de `Tools.tsx:1051` (antigua base) ya no existe; `JevOrquestacionProyecto` (`Tools.tsx:1066`) es la superficie inline. |
| `src/next3/views/Simple.tsx` | **Sin demo** | No exporta `Observar` para `!app.real`. |
| `src/next3/types.ts:22` | **Conservado como legado** | `ToolId` mantiene `'observar'` para no romper contratos; Desk lo excluye del estado activo. No es un consumidor de la pantalla. |
| `src/next3/ui/Icon.tsx:62`, `src/next3/ui/Composer.tsx:331` | **Icono, no pantalla** | El nombre de icono `observar` sigue pintando «equipo» en el compositor; retirarlo rompería un icono ajeno a RF-10. |
| `src/next3/store.ts:55` | **Estado heredado en memoria** | `modes.observar` se conserva con su valor `pulso`; nadie lo lee y Desk resuelve cualquier `'observar'` a `'ajustes'`. |
| `tests/controlUi.test.ts:334` | **Reorientado** | Audita `Pulso.tsx` y `Tools.tsx` en lugar del archivo eliminado (ampliación de reserva registrada en `retiro-observar-archivar-focus.md`). |
| `tests/ca12Retiradas.test.ts:177`, `tests/ca12ParidadFinal.test.ts`, `tests/observarRetiroFocusArchivarMontaje.test.ts` | **Regresión** | Ausencia de consumidores, contrato de rutas heredadas y montaje real en Chromium. |

**Inventario de importadores reales:** `grep -rn "Observar" src/` solo devuelve la etiqueta del modo sombra `«Observar»` en `src/next3/views/Cuentas.tsx:503,506` y el comentario histórico de `src/next3/patches/after.css:25`. Ningún archivo de `src/` importa `ObservarReal` ni `views/Observar` (lo comprueba `tests/ca12Retiradas.test.ts` recorriendo `src/` completo).

### 3.3. Paridad verificada antes de retirar

Cada fila tiene ubicación alternativa, contrato reutilizado y prueba ejecutada en esta base. Las suites de montaje se omiten sin Chromium (`skip: !hasChromium()`), por eso `tests/ca12ParidadFinal.test.ts` acredita de forma determinista las filas que ninguna otra suite cubre.

| Capacidad | Nueva ubicación canónica | Contrato reutilizado | Evidencia en `d0badb1` |
|---|---|---|---|
| **Equipo**: entorno nativo, sandboxes `sbx`, autonomía, proveedores, sesiones en marcha y zona EQUIPO | `Ajustes > Jev` (`Tools.tsx:1066`); zona EQUIPO en `Pulso.tsx` | `appState.nativeRuntime`, `appState.h3Supervision`, `appState.providersHealth`, `appState.localServices`, `EXECUTION_PROVIDERS`, `buildConsoleEquipoZone` | Chromium: `[data-console-zone="equipo"]` montado (`observarRetiroFocusArchivarMontaje`); determinista: `ca12ParidadFinal` «Equipo». |
| **Jev**: modo `off`/`sombra`/`on`, congelar/descongelar T1, olvidar con doble confirmación, fijaciones, política del objetivo y decisiones | `Ajustes > Jev` | `jevMando.estado`, `fijarModo`, `congelarAprendizaje`, `olvidarAprendizaje`, `listarFijaciones`, `levantarFijacion`, `appActions.setObjectivePolicy` | Chromium: `jev_orquestacion_fijar` invocado con `sombra` y botón de olvido con dos pasos; `ca12Retiradas` «fijarModo». |
| **Sesiones**: pausar y traspasar a otro motor | `Ajustes > Jev`, fila «Sesiones del proyecto» (`Tools.tsx:1164-1170`) | `appActions.pauseSession` → `sessions.pause` → IPC `session_pause`; `appActions.handoffSession` → `sessions.handoff` → IPC `session_handoff`; opciones de `EXECUTION_PROVIDERS` sin el motor actual | Determinista: `ca12ParidadFinal` «Sesiones» verifica la cadena UI → acción → IPC completa (laguna acreditada: ninguna suite existente la cubría). |
| **Detener todo**: bloquear nuevos efectos y pausar lo que corre | `Pulso.tsx` (`[data-pulso-halt]`) y `Ajustes > Jev` (`Tools.tsx:1112-1113`) | `appState.halt`, `appActions.toggleHalt()` | Chromium: activar y reanudar con `appState.halt` real (`observarRetiroFocusArchivarMontaje`); `ca12Retiradas` en ambos archivos. |
| **Pausa global**: pausar/reanudar automatizaciones con confirmación | `Pulso.tsx` (`[data-pulso-pause]`, `aria-pressed`) y `Ajustes > Jev` (`Tools.tsx:1114-1115`) | `globallyPaused()`, `controlActions.togglePause(appState.activeProject)` | `ca12Retiradas` + invariante de `controlUi.test.ts` (sin pausa solo-UI). |
| **Aprobaciones y permisos**: revisar aprobación/incierto, permitir/rechazar | `Ajustes > Jev` (`Tools.tsx:1119-1129`) + `Pulso` (navegación de solo lectura) + Control H4 | `pendingAttention`, `appState.permissionsBySession`, `appActions.respondPermission(sid, requestId, …)`, `controlActions.open` | Determinista: `ca12ParidadFinal` «Atención» acredita la deduplicación por `requestId` en `src/app/store.ts:871` y los tres desenlaces (`once`/`session`/rechazo); `pulso.test.ts` deduplica el permiso repetido por `requestId` canónico. |
| **Enlaces profundos y estado** | `Desk.tsx` resuelve `'observar'` → `'ajustes'`; paleta y lateral sin la ruta | `modes.observar` heredado en memoria, `openTool('observar')` | Chromium: `app.openTool('observar')` → `.sheet-ajustes.shown`; determinista: ninguna clave `localStorage` contiene `observar`. |
| **Accesibilidad y tamaño** | Regiones y etiquetas de `Pulso` y `Ajustes > Jev`; teclado en el divisor de `Desk` | `role="region"` + `aria-label="Zona EQUIPO"`, `aria-pressed`, `role="radiogroup"`, `role="separator"` | Chromium: montaje real; `quickRunCabecera.test.ts` conserva la norma del semáforo. |

**Paridad no demostrable → no retirado:** nada del código de `Observar` se retiró en este encargo; la retirada la ejecutó PR #248 y aquí solo se contrasta que sus condiciones siguen cumplidas. Si alguna fila perdiera su ubicación, CA-12 volvería a quedar parcial y no procedería ninguna retirada adicional.

### 3.4. Datos preservados

- `modes.observar` es estado **en memoria** de `createApp`; no está en `localStorage` ni en SQLite. Se conserva con su valor heredado y cualquiera que lo lea termina en `'ajustes'`. `tests/ca12ParidadFinal.test.ts` comprueba además que **ninguna** llamada de persistencia en `src/` usa una clave que contenga `observar`, `expanded` o `wide`.
- Observar **no posee tablas**. Lee datos canónicos que siguen intactos: `sessions`, `chat_history`, `session_permission_modes`, `jev_decisions`, `jev_pins`, `jev_outcomes`, `jev_signals`, `automation_roots`, `automation_actions`, `qa_sessions`, `qa_mutation_approvals`, `remote_devices`, `remote_invites`, `remote_device_projects`, `design_screens`, `design_shots`, `design_references` y `studio_artifacts`.
- Las preferencias generales (`filigranas.ui.v1`, `fn3.*`, `filigranas.borradores`) no pertenecen a Observar y no se tocan; `filigranas.ui.v1` sigue declarada en `src/ui/store.ts:13`.

**Decisión:** la retirada está **ejecutada y verificada** en `d0badb1` (PR #248). El criterio de salida —paridad de Equipo, Jev, Sesiones, Detener todo y Pausa global— se acredita en §3.3 con pruebas de comportamiento; este encargo no retira código adicional ni cierra RF-10: el cierre de issues queda fuera.

## 4. Tema Codex → Negro intenso (UX-34)

### 4.1. Estado en la base

**Fusionada y verificada en la base.** PR #222 (`1271800 Merge pull request #222 … v41-ux34-tema-negro`) es ancestro verificado de `d0badb1`.

| Superficie | Estado en `d0badb1` | Evidencia |
|---|---|---|
| Ajustes → Preferencias | **Tres tarjetas** Claro / Noche / Negro intenso con `aria-pressed` y `data-theme-id` | `src/next3/views/Tools.tsx:1254`. |
| Interruptor «Tema Codex» | **Retirado** | `src/next3/views/Conexiones.tsx` no contiene ninguna referencia a tema, `amoled` o `data-theme`; `grep -rn "Tema Codex" src/` solo devuelve comentarios de CSS. |
| Paleta | Comandos derivados del catálogo: «Tema Claro/Noche/Negro intenso» | `src/next3/views/Palette.tsx:26` (`THEMES.filter(...)`); sin literal `amoled` ni «Tema Codex (AMOLED)». |
| Núcleo (datos) | `ThemeId = light \| dark \| amoled` **se conserva**; `VALID_THEMES` sigue incluyendo `amoled` | `src/ui/store.ts:15,44`; rescate `codex`/`negro` → `amoled` antes del esquema v1 en `src/app/store.ts:271-277`. |
| Next | `ThemeId = 'claro' \| 'noche' \| 'negro'` y `toThemeId()` | `src/next3/types.ts:3,14`; `THEMES` con tres entradas. |
| Barra lateral | Ciclo Claro → Noche → Negro intenso | `src/next3/views/Sidebar.tsx:271` (`nextTheme`). |
| Compatibilidad visual | `[data-fil=negro], [data-fil=codex]` en styles y el bloque heredado en `patches/after.css:165-166` | Regla conservada por diseño; la comprueba `tests/ca12ParidadFinal.test.ts`. |

### 4.2. Qué fusionó la rama

La rama `BilalGates/v41-ux34-tema-negro` (`5cfa169`, `36aae4f`, `1f0ef29`) entró en #222 y después recibió correcciones también fusionadas (`1295cb1` tokens de Negro intenso en Control con `data-theme amoled`; `6d3139b` tema propio de Negro intenso en el editor y avisos al montaje vivo):

- `ThemeId = 'claro' | 'noche' | 'negro'` y `toThemeId()` que traduce `claro/light`, `noche/dark`, `negro/amoled/codex`.
- Retirado el interruptor «Tema Codex» de `Conexiones.tsx` y el comando de paleta.
- Tres tarjetas con `aria-pressed` y `data-theme-id`.
- `amoled` pinta `data-fil="negro"`; la regla `[data-fil=codex]` se conserva como compatibilidad visual.
- Monaco oscuro para Noche y Negro intenso.
- Prueba de montaje real `tests/temaNegroIntenso.test.ts` (Chromium, cuatro recargas).

### 4.3. Migración y datos preservados

| Clave | Contenido | Tratamiento |
|---|---|---|
| `filigranas.ui.v1` | `theme`, `calma`, `focusMode`, `destination`, `activeProject`, `consoleOpen`, `consoleTab`, `consoleHeightPx`, `drafts` | Se conserva. `theme: amoled` sigue siendo Negro; `theme: codex`/`negro` se rescata como Negro antes de que el esquema v1 lo convierta en `dark`. |
| `contraluz.themePref`, `contraluz.theme`, `filigranas.theme`, `theme` | Tema v0 | Se leen y migran; no se borran durante la transición. |
| `filigranas.contraluz.prefs` | `theme`, `calma` v0 | Se conserva; `theme: amoled` se normaliza a Negro. |
| `contraluz.calma`, `filigranas.calma` | Calma v0 | Se conserva. |
| `filigranas.borradores`, `filigranas.drafts`, `contraluz.drafts` | Borradores | Se conservan; un tema desconocido no los borra. |
| `fn3.theme` | Tema de Next sin núcleo | `amoled`/`codex`/`negro` → Negro; `dark`/`light` → Noche/Claro; desconocido → Claro sin reescribir hasta que el usuario elija. |
| `e3.tempo`, `e3.sound`, `e3.auto`, `e3.focusKey` | Preferencias del núcleo | No se tocan. |

- **SQLite:** ninguna tabla. El tema es una preferencia de cliente.
- **Fallback:** un valor desconocido cae a Noche (núcleo) o Claro (Next) sin borrar el resto de preferencias.

**Límite:** la retirada está fusionada y verificada en `d0badb1`, pero la comprobación nativa en WKWebView/macOS sigue pendiente: la evidencia de la base es Chromium headless (`tests/temaNegroIntenso.test.ts`, 3 montajes en verde) más la capa determinista (`tests/ca12ParidadFinal.test.ts`). UX-34 queda acreditada en código y pruebas web, no en ventana nativa; aquí no se cierra ningún issue.

## 5. Modo Ampliar → paneles ajustables (UX-39)

### 5.1. Estado en la base

**Fusionada y verificada en la base.** PR #223 (`cd4acd8 Merge pull request #223 … v41-ux39-rf08-splits`) y PR #246 (`de0dbd3 … v41-splits-compositores-rf08`) son ancestros verificados de `d0badb1`.

| Elemento | Estado en `d0badb1` | Evidencia |
|---|---|---|
| `layout='wide'` | **Retirado** | `src/next3/views/Desk.tsx` no contiene `'wide'`; el layout es `focus`/`at-home`/`solo`/`bottom`/`settings`/`pair` (`Desk.tsx:74`). |
| Botón «Ampliar» / «Volver a la conversación» | **Retirado** | Sin apariciones en `Desk.tsx`; `tests/splitsWorkspaceMontaje.test.ts` comprueba en el montaje que ningún botón los lleva como título. |
| Conversación oculta al ampliar | **Retirado** | `.ws-slot` solo desaparece en `home` o `settings` (`Desk.tsx:151`), nunca por modo ampliado. |
| Divisor chat/herramienta | **Presente** | `.tool-gutter` con `role="separator"`, `tabindex="0"`, `aria-orientation="vertical"` y flechas/arrastre (`Desk.tsx:153`). |
| `expanded` heredado | **Normalizado** | `createEffect(() => { if (a.expanded()) a.setExpanded(false); })` (`Desk.tsx:76`); señal **en memoria** en `src/next3/store.ts:44`, sin clave `localStorage` (lo comprueba `tests/ca12ParidadFinal.test.ts`). |
| Acotación de ancho | **Presente** | `clampWorkspaceWidth` desde `src/chatPanels.ts`: mínimo 300 px para el chat y 360 px libres para la herramienta (`tests/chatPanels.test.ts`). |
| Claves guardadas | **Aditivas** | `filigranas.next3.chatSplits.v1` y `filigranas.next3.toolSplit.v1` (`src/next3/data/chatSplits.ts:22-23`); son las únicas `filigranas.next3.*` de `src/`. |

### 5.2. Qué fusionó la rama

La rama `BilalGates/v41-ux39-rf08-splits` (`70f88a4`, `defd747`, `d875b19`, `121c006`) entró en #223; #246 añadió compositores independientes por panel (`3e509ff`, `e1e0374`, `fd93dfb`):

- Eliminado `layout='wide'` y el botón «Ampliar»; una herramienta abre siempre en `pair`, salvo Terminal (`bottom`) y Ajustes (`settings`).
- Un `expanded: true` antiguo se normaliza a `false` sin perder herramienta, pestaña, sesión ni conversación.
- Divisor `.tool-gutter` (`role="separator"`), arrastre, flechas ←/→ y doble clic para restablecer.
- `clampWorkspaceWidth`: mínimo 300 px para el chat; en ventanas de 860 px o menos se mantiene el diseño estrecho.
- El ancho se persiste en `filigranas.next3.toolSplit.v1` y los splits por proyecto en `filigranas.next3.chatSplits.v1` (`src/next3/data/chatSplits.ts`).
- Pruebas `tests/chatPanels.test.ts`, `tests/splitsWorkspaceMontaje.test.ts`, `tests/hilosFlow.test.ts` y `tests/ca12ParidadFinal.test.ts`.

### 5.3. Datos preservados

| Clave / tabla | Tratamiento |
|---|---|
| `expanded` | No tiene clave persistida en la base; no hay dato que migrar. Un valor en memoria se normaliza a `false`. |
| `fn3.sideW`, `fn3.sideOpen` | Se conservan; son del lateral, no del modo ampliado. |
| `filigranas.ui.v1` (`destination`, `consoleOpen`, `consoleHeightPx`, `activeProject`) | Se conserva; el layout de herramientas no los reescribe. |
| `filigranas.next3.toolSplit.v1` | Nueva clave aditiva; número validado y limitado; no existía antes. |
| `filigranas.next3.chatSplits.v1` | Nueva clave aditiva; mapa por proyecto validado contra sesiones reales; no existía antes. |
| `sessions`, `chat_history` | No se tocan; los paneles son vistas sobre sesiones canónicas. |

- **SQLite:** ninguna tabla nueva para el modo ampliado ni para el divisor. Los splits no crean sesiones ni runs.
- **Compatibilidad:** no se conserva `wide` como layout guardado porque nunca se persistió; se conserva la herramienta y la pestaña abiertas.

**Límite:** la retirada está fusionada y verificada en `d0badb1` (montaje Chromium de `splitsWorkspaceMontaje` + capa determinista); la validación nativa del arrastre en WebKit y la maximización puntual (DEC-10) siguen pendientes. UX-39 queda acreditada en código y pruebas web, no en ventana nativa; aquí no se cierra ningún issue.

## 6. Dokploy → Coolify y Cloudflare (RF-20)

### 6.1. Estado en la base

| Superficie | Estado | Evidencia |
|---|---|---|
| UI de conexiones | Usa **Coolify**; no hay formulario Dokploy | `src/next3/views/Conexiones.tsx`; `src/next3/data/real.ts`, `Tools.tsx` sin `dokploy` (lo comprueba `tests/next3Real.test.ts:65`). |
| README | Decía «conexiones con Dokploy y Cloudflare» | Corregido en la entrega original de esta auditoría: Coolify vigente y Dokploy solo como legado histórico; se re-verifica con `tests/ca12Retiradas.test.ts` en `d0badb1`. |
| IPC | Conserva `dokploy_delegated` como valor histórico de `dnsWriter` | `src/ipc.ts:739-740`. |
| Adaptador activo | No hay `dokploy.rs` ni comando IPC Dokploy | Búsqueda en `src-tauri/src` y `src/ipc.ts`; solo quedan fixtures, migraciones y compatibilidad. |
| Demo | `demo.ts` y `DemoBackend` contienen textos «Dokploy» | Son fixtures aislados; no se ejecutan en producción (sección 2). |

### 6.2. Historia SQLite y credenciales que se conservan

| Superficie | Qué se conserva | Por qué |
|---|---|---|
| Tablas históricas | `dokploy_links`, `dokploy_deployments`, `dokploy_approvals`; en el perfil v8, también `dokploy_instances`, `dokploy_env_refs` y `dokploy_deployment_events` | Pertenecen a perfiles reales de la época Dokploy. `db.rs:1374` exige que ninguna tabla ni fila histórica se pierda. |
| `cloudflare_zones.dns_writer` | Valor `dokploy_delegated` y CHECK ampliado a `cloudflare_direct`, `coolify_delegated`, `dokploy_delegated` | `src-tauri/src/cloudflare.rs:12-15`; nunca se reinterpreta como `coolify_delegated`. |
| `settings` | `dokploy.api_token`, `dokploy_api_token`, `dokploy.token`, `dokploy.token.*`; `coolify.*`; `cloudflare.api_token`; `db.h4_schema_rev`; `credentials.legacy_status`; `credentials.live_clean` | `integrations/legacy_credentials.rs:17-20`; las claves Dokploy se guardan en el llavero bajo `dokploy/...`, no bajo `coolify/...`. |
| Llavero del sistema | `dokploy/inst-default`, `dokploy/inst-eu`, `dokploy/…` | `legacy_credentials.rs:269-290`; se protegen en su propio espacio y no se mezclan con Coolify. |
| Fixtures históricas | `v0.2.78-dev.0-v3-dokploy.sql`, `f75ece5-v8-dokploy.sql`, `v0.2.79-dev.0-v8-coolify.sql` | `src-tauri/src/db.rs:1327-1329`; se cargan en perfiles temporales y se migran. |
| Pruebas de conservación | `v8_profile_from_dokploy_era_gets_coolify_tables_on_open`, `historical_profiles_upgrade_preserving_rows_cloudflare_writer_and_backup`, `historical_profile_failure_after_cloudflare_check_change_rolls_back_everything`, `v7_to_v8_studio_blob_extraction_coolify_tokens_and_restore_to_v7` | `src-tauri/src/db.rs:1293,1356,1409`; `src-tauri/src/migracion_v8_tests.rs:624`. |
| Tablas Coolify vigentes | `coolify_links`, `coolify_deployments`, `coolify_approvals`, `coolify_instances`, `coolify_env_refs`, `coolify_deployment_events` | `src-tauri/src/coolify.rs`; se crean también en perfiles v8 de la época Dokploy (`db.rs:1293`). |
| Tablas Cloudflare vigentes | `cloudflare_zones`, `cloudflare_dns_plans`, `cloudflare_domain_bindings` | `src-tauri/src/cloudflare.rs`; las zonas y planes históricos se conservan con sus escritores. |

### 6.3. Evidencia de migración conservadora

`docs/validacion-v41/persistencia.md` midió los tres perfiles históricos:

| Perfil | Versión | Tablas antes → después | Filas antes → después | Copia previa |
|---|---|---|---|---|
| `v0.2.78-dev.0-v3-dokploy` | 3 → 8 | 95 → 116 | 33 → 33 | 1, `0o600` |
| `f75ece5-v8-dokploy` | 8 → 8 (H4) | 112 → 119 | 33 → 33 | 1, `0o600` |
| `v0.2.79-dev.0-v8-coolify` | 8 → 8 (H4) | 113 → 113 | 34 → 34 | 1, `0o600` |

La misma evidencia confirma que las zonas Cloudflare, el escritor DNS y los planes se conservan, que las tablas Dokploy no se reinterpretan y que la reapertura es idempotente. **No se ha vuelto a ejecutar Rust en este encargo**; se cita la evidencia existente y se mantiene como N/V para esta rama.

**Decisión:** Dokploy no es un proveedor activo. Se conservan sus datos, credenciales y significado histórico; cualquier limpieza futura exige una decisión explícita y una migración que no reinterprete IDs ni secretos.

## 7. Límites N/V de esta auditoría

- **N/V nativo macOS/Windows:** no se compila Rust, no se abre la `.app`, no se prueba WKWebView/WebView2 ni el arrastre con trackpad. Toda la evidencia de #222, #223/#246 y #248 es Chromium headless más la capa determinista.
- **N/V Linux:** no hay instalador Linux en la matriz actual; no se declara soporte ni paridad.
- **N/V proveedores externos:** no se conecta Coolify, Cloudflare, GitHub ni ninguna CLI real; no se certifica un despliegue, una zona DNS ni una credencial.
- **N/V ramas pendientes:** eliminado como límite: en `d0badb1` no queda ninguna retirada «en curso»; las fusiones se listan en §3.1, §4.1 y §5.1 con `git merge-base --is-ancestor`.
- **N/V paridad en ventana nativa:** la paridad de Equipo/Jev/Sesiones/Detener/Pausa está verificada en Chromium y en capa determinista (§3.3), no en la aplicación instalada.
- **N/V exportación/importación completa de perfiles:** `persistencia.md` ya la registra como no disponible; la copia SQLite no incluye secretos del llavero ni blobs de Studio.
- **N/V CI/PR:** esta rama no consulta ni espera CI; el merge y el cierre de issues quedan fuera.
- **N/V Rust:** no se ejecuta `cargo` en este encargo; las pruebas de conservación de Dokploy se citan de `db.rs`/`migracion_v8_tests.rs`.

## 8. Decisiones abiertas (DEC-01..DEC-10)

Ninguna se resuelve en esta auditoría. Se listan porque condicionan retiradas futuras y no deben darse por decididas por el hecho de que una rama exista.

| ID | Decisión pendiente | Relación con CA-12 |
|---|---|---|
| DEC-01 | Motor de terminal y estrategia de render/GPU; Kitty/Sixel, integración y consumo en macOS/Windows/Linux. | No afecta a las retiradas de este encargo; no se declara terminal certificada. |
| DEC-02 | Ciclo de vida y base de ramas automáticas por tarea; tareas solo lectura; worktrees opcionales. | No se borran worktrees ni ramas; los datos de sesión se conservan. |
| DEC-03 | Matriz de autonomía, errores autocorregibles, permisos de ejecución y límites de delegación. | Condiciona el reemplazo de las acciones de Jev/permisos de Observar. |
| DEC-04 | Flujo de Publishing, separación Larry/Publishing y política por entorno. | No se toca; no se retira ninguna superficie de publicación. |
| DEC-05 | Identidades de coautoría, modelos no identificables, commits manuales y enforcement externo. | No se cambia la autoría de commits ni se añaden trailers. |
| DEC-06 | Configuración/auth de Conexiones y presentación final de Ajustes global/proyecto/sesión. | La retirada del Tema Codex ya está en #222; queda la presentación final de Ajustes y la ubicación de Jev. |
| DEC-07 | Compactación y contexto, presupuesto T2 y evidencias de calidad. | No se altera el contexto ni se borran manifiestos. |
| DEC-08 | Docker del sistema o integrado, sandboxes, Tailscale/SSH/Remote y simuladores. | No se retiran capacidades de Equipo/Contenedores sin reemplazo. |
| DEC-09 | Linux: alcance, instalador y paridad; no declarar soporte sin prueba. | El README mantiene la limitación de Linux. |
| DEC-10 | Pulidos visuales, paleta semántica, maximización puntual de paneles y composición de Larry. | La maximización puntual queda fuera de la retirada de Ampliar. |

## 9. Comprobaciones de esta entrega

Ejecutadas el 2026-12-15 en macOS sobre `d0badb1` más los cuatro archivos de este cambio (esta auditoría, `ca12-paridad-final.md`, `tests/ca12ParidadFinal.test.ts` y `scripts/validacion-v41/ca12-paridad-final.mjs`).

| Comprobación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto; el lockfile no cambia. |
| `pnpm build` | Correcto (`tsc --noEmit && vite build`). `dist/assets/` contiene 105 archivos y **ninguno** coincide con `mock-*.js` o `mocks-*.js`. |
| `git merge-base --is-ancestor` de `1271800` (#222), `cd4acd8` (#223), `de0dbd3` (#246) y `de079f0` (#248) sobre `HEAD` | Los cuatro son ancestros: las tres retiradas están fusionadas en esta base. |
| `node scripts/validacion-v41/ca12-paridad-final.mjs` | Exit 0: ancestralidad verificada y batería determinista **32/32** (`ca12ParidadFinal` 6, `ca12Retiradas` 7, `chatPanels` 19). |
| `tests/ca12ParidadFinal.test.ts` (nuevo) | **6/6**: paridad de Sesiones (cadena UI → acción → IPC), Atención (deduplicación y desenlace por `requestId`), Equipo (siete fuentes), Tema (superficie sin consumidores + datos conservados), Paneles (sin `wide`/`Ampliar`, sin clave persistida, claves de splits) y regresión cubierta. Determinista: no depende de Chromium. |
| `tests/ca12Retiradas.test.ts` | **7/7** en verde: README, ningún import estático en `main.ts`, inventario de importadores (`src/mock.ts` ← `src/main.ts`; `demo.ts` ← `backend.ts`), `backend.ts` sin importadores de runtime, `dist/` sin chunks mock, anclas de esta auditoría y RF-10/CA-12 (Observar retirado sin consumidores). Normaliza `\` a `/` antes de buscar chunks para no fallar en Windows. |
| `tests/mockProduccion.test.ts` | En verde dentro de la suite completa, incluido «el build de producción no empaqueta el núcleo simulado ni sus fixtures». |
| Montajes dirigidos en Chromium (`--test-concurrency=1`) | **3/3**: `observarRetiroFocusArchivarMontaje` (retiro + paridad + archivo + Focus), `temaNegroIntenso` (tres temas, migración, contraste) y `splitsWorkspaceMontaje` (splits + divisor, sin `wide`). |
| `pnpm test` completo (una sola ejecución) | **479 pruebas: 478 pasan, 0 fallan, 1 omitida** en 28,6 s. La omitida es ajena y opt-in: `browserQaRuntime.test.ts` «real Chromium: detect, correct and reverify…» (`FILIGRANAS_REAL_BROWSER_QA=1`). |
| Inestabilidad observada | Ninguna en esta ejecución; la suite completa terminó sin fallos y sin reintentos. Las suites de montaje declaran `skip: !hasChromium()` y por eso existe la capa determinista. |
| Rust | **No ejecutado** en este encargo; se citan las pruebas existentes de `db.rs`/`migracion_v8_tests.rs`. |
| App nativa | **No creada ni reemplazada**; no se abre un perfil real. |

## 10. Conclusión

- **Retirado y verificado (desde #208):** el núcleo simulado ya no entra en el build de producción; en esta base `dist/assets/` tiene 105 archivos y ninguno es `mock-*.js`/`mocks-*.js`.
- **Aislado pero conservado:** `demo.ts`/`DemoBackend` no tienen importador de runtime; se mantienen como fixtures y no se presentan como datos reales.
- **Fusionada y verificada — Observar (RF-10):** retirada en #248 (`de079f0`); la paridad de Equipo, Jev, Sesiones, Detener todo y Pausa global está en `Pulso` y `Ajustes > Jev` con prueba de comportamiento (§3.3). No se retiró nada más en este encargo.
- **Fusionada y verificada — Tema Codex → Negro intenso (UX-34):** en #222; sin consumidores del interruptor, tres tarjetas, `amoled`/`codex` conservados en datos y `[data-fil=codex]` de compatibilidad.
- **Fusionada y verificada — Ampliar → paneles libres (UX-39):** en #223/#246; sin `wide` ni «Ampliar», divisor accesible, `expanded` sin clave persistida y claves de splits aditivas.
- **Dokploy:** no es proveedor activo. Coolify y Cloudflare son las superficies vigentes; las tablas, credenciales y valores históricos de Dokploy se conservan sin reinterpretarse.
- **CA-12:** las condiciones de estas cinco retiradas quedan **cerradas en esta base** con regresión cubierta; sigue **abierta** la validación en ventana nativa, Linux, proveedores externos, CI y las decisiones DEC-01..DEC-10. Detalle y límites en `docs/validacion-v41/ca12-paridad-final.md`.
