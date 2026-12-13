# Validación v4.1 · Auditoría de retiradas y datos preservados (CA-12)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `sesion/v41-ca12-retiradas`
- **Refs:** #175 #170 (no se cierran)
- **Requisito:** CA-12 («Limpieza: cada retirada tiene justificación, reemplazo o prueba de ausencia de consumidores, datos preservados y regresión cubierta. Mocks no alcanzan producción») y RF-20/RF-10/UX-34/UX-39 en lo que condicionan las retiradas.
- **Modelo efectivo:** relevo. El borrador inicial lo hizo OpenCode API / DeepSeek V4.1 Flash Free (`opencode/deepseek-v4.1-flash-free#max`), que agotó su cuota antes de cerrar. La revisión, el ajuste de rutas de Windows en la prueba, la verificación y la entrega las hizo Claude Opus 5.5 (`claude-opus-5-5`, esfuerzo medio), por relevo autorizado por el coordinador.
- **Alcance:** solo se modifican `README.md`, este documento y `tests/ca12Retiradas.test.ts`. No se toca `src/`, `src-tauri/`, `docs/validacion-v41/estado-requisitos.*` ni otro test. No se compila Rust, no se crea ni reemplaza una `.app` y no se abre ningún perfil real.
- **Resultado:** CA-12 sigue **parcial**. La barrera de #208 ya excluye el núcleo simulado del build de producción. Quedan retiradas de presentación **en curso** (Observar, Tema Codex y modo Ampliar) que no están fusionadas en esta base. Dokploy ya no es el proveedor activo de la interfaz, pero su historia SQLite, sus credenciales y el valor `dokploy_delegated` se conservan sin reinterpretarse.

## 0. Cómo leer esta auditoría

| Estado | Significado |
|---|---|
| **Retirado en la base** | No hay registro, ruta ni consumidor de runtime en `c7d4b42`. |
| **En curso, no fusionado** | Existe una rama o commit con la retirada, pero no es ancestro de esta base. No se presenta como hecho. |
| **Conservado a propósito** | Dato, migración o valor histórico que no debe borrarse aunque la superficie de producto desaparezca. |
| **N/V** | No verificado en esta ejecución. No equivale a aprobado. |

La auditoría es de **solo lectura** sobre el código. Las únicas escrituras son la corrección del README, este documento y la prueba determinista. No se ha borrado ningún archivo ni ninguna tabla.

## 1. Núcleo simulado: `src/mock.ts` y la barrera DEV (#208)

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

**Límite:** el build de producción puede contener otros componentes de demostración de `src/next3/views/Simple.tsx` (por ejemplo el `Observar` de `!app.real`). No son `demo.ts` ni `DemoBackend`; se inventarían en la sección de Observar y no se presentan como datos reales. Su validación de paridad queda pendiente.

## 3. Observar (RF-10): retirada pendiente de paridad

### 3.1. Estado en la base

`src/next3/views/Observar.tsx` sigue existiendo y se abre como herramienta `observar`. El Pulso compacto de `src/next3/views/Pulso.tsx` ya está montado en la barra lateral (PR #204, ancestro de esta base), pero **no sustituye todavía todas las capacidades** de Observar. Por eso la retirada no se ejecuta.

### 3.2. Consumidores y puntos de entrada

| Consumidor | Uso | Consecuencia si se retira sin reemplazo |
|---|---|---|
| `src/next3/views/Desk.tsx:15,29` | Importa `ObservarReal` y lo elige en `VIEWS.observar` cuando `app.real` | La ruta `observar` quedaría rota en modo real. |
| `src/next3/views/Palette.tsx:10` | Comando de herramienta «Observar» | La paleta ofrecería una ruta inexistente. |
| `src/next3/views/Tools.tsx:1051` | Botón «Abrir en Observar» que hace `setModes('observar', 'jev')` y `openTool('observar')` | El enlace profundo a Jev quedaría roto. |
| `src/next3/views/Simple.tsx:91` | `Observar` de demostración para `!app.real` (no es `ObservarReal`) | Es una superficie distinta; no debe confundirse con la retirada real. |
| `src/next3/types.ts:4` | `ToolId` incluye `'observar'` | Hay que retirar el identificador y sus usos de forma coordinada. |
| `src/next3/ui/Icon.tsx` | Icono `observar` | Puede quedar sin uso; no es un dato. |
| `src/next3/ui/Composer.tsx:186` | Usa el nombre de icono `observar` para «equipo» | No es la pantalla; no se debe romper el icono. |
| `tests/controlUi.test.ts:334` | Lee `Observar.tsx` como texto fuente | La prueba debe actualizarse si cambia el archivo. |

### 3.3. Checklist de paridad antes de retirar

No se retira Observar hasta que cada fila tenga una ubicación alternativa verificable. El Pulso actual cubre atención y actividad; las filas marcadas **pendientes** siguen viviendo en Observar.

| Capacidad | Dónde vive hoy | Reemplazo exigido antes de retirar | Evidencia mínima |
|---|---|---|---|
| **Equipo**: entorno nativo, sandboxes `sbx`, salud de proveedores, sesiones en marcha, encargos activos y decisiones recientes de Jev | `Observar.tsx:76-93`; `buildConsoleEquipoZone`; `appState.h3Supervision`; `providersHealth` | Pulso, sesión o panel de Control con la misma lectura y sin store paralelo | Montaje real con un proyecto activo y otro inactivo; datos de entorno, sandbox y proveedores visibles. |
| **Jev**: modo `off`/`sombra`/`on`, congelar/descongelar T1, olvidar aprendizaje, fijaciones activas y política del objetivo | `Observar.tsx:95-120`; `jevMando.estado`, `listarFijaciones`, `congelarAprendizaje`, `olvidarAprendizaje`, `levantarFijacion`; `appActions.setObjectivePolicy` | Control H4 o Ajustes con las mismas acciones y confirmaciones | Probar cambio de modo, congelar/descongelar, olvidar con doble confirmación, fijaciones y política sin abrir Observar. |
| **Sesiones**: pausar y traspasar a otro motor | `Observar.tsx:122-131`; `appActions.pauseSession`, `appActions.handoffSession` | Acción por sesión en el lateral, la conversación o el panel de Control | Pausar y traspasar una sesión real; verificar que el historial y el run no se duplican. |
| **Detener todo**: bloquear nuevos efectos y pausar lo que corre | `Observar.tsx:67-69`; `appActions.toggleHalt()`; `appState.halt` | Control H4 o Pulso con el mismo estado visible y la misma semántica | Activar y reanudar; comprobar que las sesiones en marcha terminan su paso y que no se crean efectos nuevos. |
| **Pausa global**: pausar/reanudar automatizaciones, con confirmación al reanudar | `Observar.tsx:70-71`; `globallyPaused()`; `controlActions.togglePause()` | Control H4 con el mismo botón, estado y confirmación | Pausar, comprobar `automationStatus.globalPaused`, reanudar con confirmación y verificar que no se salta el gate. |
| **Aprobaciones y permisos**: revisar aprobación/incierto, permitir/rechazar permiso | `Observar.tsx:54-65`; `pendingAttention`, `permissionsBySession`, `respondPermission` | Pulso + Control H4 + conversación, con deduplicación por `requestId` | Dos permisos distintos de la misma sesión se muestran separados; uno repetido no se duplica; aprobar no envía nada por accidente. |
| **Enlaces profundos y estado**: `modes.observar` (`pulso`, `equipo`, `jev`, `sesiones`), comando de paleta y botón de Tools | `src/next3/store.ts` (estado en memoria), `Tools.tsx:1051`, `Palette.tsx:10` | Eliminar la ruta y el estado, o redirigir cada enlace a la ubicación nueva | Prueba que abre cada enlace y verifica que no queda una ruta muerta. |
| **Accesibilidad y tamaño**: pestañas, regiones, lectura en lateral estrecho | `Observar.tsx`; estilos de `obs-*` | La ubicación nueva conserva teclado, foco y etiquetas | Montaje en Chromium con teclado y ancho mínimo. |

### 3.4. Datos preservados

- `modes.observar` es estado **en memoria** de `createApp`; no está en `localStorage` ni en SQLite. Al retirar la vista se puede eliminar o reiniciar sin perder datos de usuario.
- Observar **no posee tablas**. Lee datos canónicos que deben seguir intactos: `sessions`, `chat_history`, `session_permission_modes`, `jev_decisions`, `jev_pins`, `jev_outcomes`, `jev_signals`, `automation_roots`, `automation_actions`, `qa_sessions`, `qa_mutation_approvals`, `remote_devices`, `remote_invites`, `remote_device_projects`, `design_screens`, `design_shots`, `design_references` y `studio_artifacts`.
- Las preferencias generales (`filigranas.ui.v1`, `fn3.*`, `filigranas.borradores`) no pertenecen a Observar y no se tocan.

**Decisión:** no retirar todavía. La paridad de Equipo, Jev, Sesiones, Detener todo y Pausa global es el criterio de salida. RF-10 está asignado a otra sesión/encargo; esta auditoría no duplica esa implementación.

## 4. Tema Codex → Negro intenso (UX-34)

### 4.1. Estado en la base

| Superficie | Estado | Evidencia |
|---|---|---|
| Ajustes → Preferencias | Interruptor **«Tema Codex»** activo | `src/next3/views/Conexiones.tsx:133`: alterna `amoled`/`dark`. |
| Paleta | Comando **«Tema Codex (AMOLED)»** | `src/next3/views/Palette.tsx:28`. |
| Núcleo | `ThemeId = light | dark | amoled`; `data-fil="codex"` | `src/ui/store.ts:15`; `src/app/store.ts:423-425`. |
| Next | `ThemeId = claro | noche`; solo dos tarjetas | `src/next3/types.ts:3`; `Tools.tsx` pinta Claro y Noche. |
| Barra lateral | Alterna Claro/Noche | `src/next3/views/Sidebar.tsx:170`. |

La retirada **no está fusionada** en `c7d4b42`.

### 4.2. Retirada en curso (no fusionada)

La rama `BilalGates/v41-ux34-tema-negro` @ `1f0ef29` (commits `5cfa169`, `36aae4f`, `1f0ef29`) propone:

- `ThemeId = 'claro' | 'noche' | 'negro'` y `toThemeId()` que traduce `claro/light`, `noche/dark`, `negro/amoled/codex`.
- Retirar el interruptor «Tema Codex» de `Conexiones.tsx` y el comando de paleta.
- Tres tarjetas (Claro, Noche, Negro intenso) con `aria-pressed` y `data-theme-id`.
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

**Límite:** la rama no está fusionada; la comprobación nativa en WKWebView/macOS sigue pendiente y la evidencia de la rama es Chromium headless. No se declara UX-34 cerrado.

## 5. Modo Ampliar → paneles ajustables (UX-39)

### 5.1. Estado en la base

| Elemento | Estado | Evidencia |
|---|---|---|
| `layout='wide'` cuando `expanded()` | Activo | `src/next3/views/Desk.tsx:63`. |
| Botón «Ampliar» / «Volver a la conversación» | Activo | `Desk.tsx:126`. |
| `.ws-slot` oculto si `wide` | Activo | `Desk.tsx:115`: al ampliar, desaparece la conversación. |
| `expanded` | Señal **en memoria** | `src/next3/store.ts:37`; no hay clave `localStorage` para `expanded`. |

La retirada **no está fusionada** en `c7d4b42`.

### 5.2. Retirada en curso (no fusionada)

La rama `BilalGates/v41-ux39-rf08-splits` @ `121c006` (incluye `70f88a4`, `defd747`, `d875b19`) propone:

- Eliminar `layout='wide'` y el botón «Ampliar»; una herramienta abre siempre en `pair`, salvo Terminal (`bottom`) y Ajustes (`settings`).
- Normalizar un `expanded: true` antiguo a `false` sin perder herramienta, pestaña, sesión ni conversación.
- Añadir un divisor `.tool-gutter` (`role="separator"`), arrastre, flechas ←/→ y doble clic para restablecer.
- `clampWorkspaceWidth`: mínimo 300 px para el chat y 360 px para la herramienta; en ventanas de 860 px o menos se mantiene el diseño estrecho.
- Persistir el ancho en `filigranas.next3.toolSplit.v1` y los splits por proyecto en `filigranas.next3.chatSplits.v1` (`src/next3/data/chatSplits.ts`).
- Pruebas `tests/chatPanels.test.ts` y `tests/splitsWorkspaceMontaje.test.ts`.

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

**Límite:** la rama no está fusionada; la validación nativa del arrastre en WebKit y la maximización puntual (DEC-10) siguen pendientes. No se declara UX-39 cerrado.

## 6. Dokploy → Coolify y Cloudflare (RF-20)

### 6.1. Estado en la base

| Superficie | Estado | Evidencia |
|---|---|---|
| UI de conexiones | Usa **Coolify**; no hay formulario Dokploy | `src/next3/views/Conexiones.tsx`; `src/next3/data/real.ts`, `Tools.tsx` sin `dokploy` (lo comprueba `tests/next3Real.test.ts:65`). |
| README | Decía «conexiones con Dokploy y Cloudflare» | Corregido en este cambio: Coolify vigente y Dokploy solo como legado histórico. |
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

- **N/V nativo macOS/Windows:** no se compila Rust, no se abre la `.app`, no se prueba WKWebView/WebView2 ni el arrastre con trackpad.
- **N/V Linux:** no hay instalador Linux en la matriz actual; no se declara soporte ni paridad.
- **N/V proveedores externos:** no se conecta Coolify, Cloudflare, GitHub ni ninguna CLI real; no se certifica un despliegue, una zona DNS ni una credencial.
- **N/V ramas pendientes:** Tema Negro (`1f0ef29`) y Ampliar/Splits (`121c006`) no son ancestros de `c7d4b42`; se describen como propuestas, no como estado de la base.
- **N/V Observar:** no se ha ejecutado la paridad completa de Equipo/Jev/Sesiones/Detener/Pausa; por eso no se retira.
- **N/V exportación/importación completa de perfiles:** `persistencia.md` ya la registra como no disponible; la copia SQLite no incluye secretos del llavero ni blobs de Studio.
- **N/V CI/PR:** esta rama no consulta ni espera CI; el merge y el cierre de issues quedan fuera.

## 8. Decisiones abiertas (DEC-01..DEC-10)

Ninguna se resuelve en esta auditoría. Se listan porque condicionan retiradas futuras y no deben darse por decididas por el hecho de que una rama exista.

| ID | Decisión pendiente | Relación con CA-12 |
|---|---|---|
| DEC-01 | Motor de terminal y estrategia de render/GPU; Kitty/Sixel, integración y consumo en macOS/Windows/Linux. | No afecta a las retiradas de este encargo; no se declara terminal certificada. |
| DEC-02 | Ciclo de vida y base de ramas automáticas por tarea; tareas solo lectura; worktrees opcionales. | No se borran worktrees ni ramas; los datos de sesión se conservan. |
| DEC-03 | Matriz de autonomía, errores autocorregibles, permisos de ejecución y límites de delegación. | Condiciona el reemplazo de las acciones de Jev/permisos de Observar. |
| DEC-04 | Flujo de Publishing, separación Larry/Publishing y política por entorno. | No se toca; no se retira ninguna superficie de publicación. |
| DEC-05 | Identidades de coautoría, modelos no identificables, commits manuales y enforcement externo. | No se cambia la autoría de commits ni se añaden trailers. |
| DEC-06 | Configuración/auth de Conexiones y presentación final de Ajustes global/proyecto/sesión. | Condiciona la retirada del Tema Codex y la ubicación de Jev. |
| DEC-07 | Compactación y contexto, presupuesto T2 y evidencias de calidad. | No se altera el contexto ni se borran manifiestos. |
| DEC-08 | Docker del sistema o integrado, sandboxes, Tailscale/SSH/Remote y simuladores. | No se retiran capacidades de Equipo/Contenedores sin reemplazo. |
| DEC-09 | Linux: alcance, instalador y paridad; no declarar soporte sin prueba. | El README mantiene la limitación de Linux. |
| DEC-10 | Pulidos visuales, paleta semántica, maximización puntual de paneles y composición de Larry. | La maximización puntual queda fuera de la retirada de Ampliar. |

## 9. Comprobaciones de esta entrega

Ejecutadas el 2026-12-13 en macOS sobre `c7d4b42` más los tres archivos de este cambio.

| Comprobación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto; el lockfile no cambia. |
| `pnpm build` | Correcto (`tsc --noEmit && vite build`). `dist/assets/` contiene 101 archivos y **ninguno** coincide con `mock-*.js` o `mocks-*.js`. |
| `tests/ca12Retiradas.test.ts` | 6/6 en verde: README, ningún import estático en `main.ts`, inventario de importadores (`src/mock.ts` ← `src/main.ts`; `demo.ts` ← `backend.ts`), `backend.ts` sin importadores de runtime, `dist/` sin chunks mock y anclas de esta auditoría. Antes de buscar los chunks, la prueba normaliza `\` a `/` para que en Windows no pase por falso negativo. |
| `tests/mockProduccion.test.ts` | En verde, incluido «el build de producción no empaqueta el núcleo simulado ni sus fixtures». |
| `pnpm test` completo | Última ejecución: **285 pruebas, 284 pasan, 0 fallan, 1 omitida** (la omitida es ajena: `real Chromium: detect, correct and reverify…`, marcada `SKIP` en su propio archivo). |
| Inestabilidad observada | Con la máquina cargada (media de carga entre 26 y 47), cuatro ejecuciones anteriores de `pnpm test` dieron 1 o 2 fallos en arneses de Chromium ajenos a este cambio: `editorUiMontaje` (tiempo agotado), `contextoReal` (informe vacío con `--virtual-time-budget`, tres veces) y `quickRunCabecera` (tiempo agotado). Los tres pasaron 8/8 al ejecutarse aislados, y la quinta ejecución completa terminó sin fallos. No se ha cambiado ninguna prueba ajena ni la concurrencia. |
| Rust | **No ejecutado** en este encargo; se citan las pruebas existentes de `db.rs`/`migracion_v8_tests.rs`. |
| App nativa | **No creada ni reemplazada**; no se abre un perfil real. |

## 10. Conclusión

- **Retirado y verificado:** el núcleo simulado ya no entra en el build de producción por la barrera DEV de #208; no hay chunks `mock-*.js`/`mocks-*.js`.
- **Aislado pero conservado:** `demo.ts`/`DemoBackend` no tienen importador de runtime; se mantienen como fixtures y no se presentan como datos reales.
- **Pendiente de paridad:** Observar sigue en la base; Pulso es un incremento, no la retirada. La checklist de Equipo, Jev, Sesiones, Detener todo y Pausa global es el criterio de salida.
- **Pendiente de fusión:** Tema Codex → Negro intenso y Ampliar → paneles ajustables están en ramas no fusionadas; esta auditoría no los declara hechos.
- **Dokploy:** no es proveedor activo. Coolify y Cloudflare son las superficies vigentes; las tablas, credenciales y valores históricos de Dokploy se conservan sin reinterpretarse.
- **CA-12:** sigue parcial hasta que las retiradas pendientes tengan paridad demostrada y sus pruebas de regresión estén en la rama de integración.
