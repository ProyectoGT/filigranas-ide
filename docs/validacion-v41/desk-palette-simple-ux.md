# UX-40 / UX-41 / RF-02 / CA-04: escritorio y acciones

14 de diciembre de 2026. Base obligatoria `7e15f06df1c3f0c27c8d8b267bf27e56b302be47`, rama `sesion/v41-desk-palette-simple-ux`. macOS 27.2.1, Node 26.14.0, pnpm 11.13.1. Agente efectivo según el registro de lanzamiento de Orca: Codex `gpt-6.1-sol`, esfuerzo `medium`, sin ayudantes.

## Correcciones

- Palette cierra con Escape sin depender de Desk, restaura el foco y limita la selección a índices válidos incluso al reaparecer resultados después de una búsqueda vacía. Las conversaciones se limitan al proyecto actual y excluyen archivadas; cada apertura pasa el proyecto dueño. Brain mantiene el filtro por proyecto y la navegación de proyectos excluye los archivados.
- Bell cierra con Escape y pulsación exterior, conserva el foco del disparador al cerrar por teclado y admite Enter/Espacio en los avisos. El contador y la navegación se comprueban con un aviso real del modelo de Beta desde Alfa.
- El divisor existente usa Pointer Events. Retira `pointermove`, `pointerup`, `pointercancel` y `blur` al terminar, cancelar, perder foco o desmontar; un nuevo gesto limpia el anterior. Se comprueba cada pareja tipo/listener y que no haya escrituras tardías. Desk respeta eventos consumidos, diálogos ajenos y Monaco/xterm también con Escape, conservando Focus y la herramienta abierta.
- Archivos invalida las cargas de carpetas por generación al cambiar de proyecto o desmontar: una respuesta de A anterior no contamina A→B→A. Muestra carga, errores de raíz/carpeta y reintento de carpeta. El editor registra su limpieza en el propietario Solid y evita montarse tras el desmontaje; el diff tardío comprueba proyecto/archivo. Terminal real deja de mostrar pruebas y Git ficticios y de aceptar comandos de demostración mientras espera al panel PTY existente; identifica el proyecto actual.
- Elegir raíz y clonar tienen guardias concurrentes y comprueban la respuesta del núcleo. Se aceptan rutas canónicas. Aceptar/reintentar comparten exclusión por proyecto/tarea, liberada en `finally`, y capturan excepciones. Un fallo de refresco tras una mutación confirmada informa del problema de vista y conserva `true`, evitando presentar la mutación como fallida. Las firmas y los motivos de elegibilidad se conservan.
- La trampa de foco excluye controles con tabindex negativo, deshabilitados (también por fieldset), ocultos por CSS/atributos y bajo `inert`. Solo la trampa superior procesa Tab/Escape, los contenedores vacíos retienen Tab y la limpieza es idempotente y restaura el foco previo conectado. Los modales ocultos no capturan los atajos.

## Evidencia rojo → verde

`tests/deskPaletteSimpleMontaje.test.ts` añade siete pruebas unitarias y seis montajes reales en Chromium headless mediante `runBrainMountHarness`. El IPC está simulado; `__TAURI_INTERNALS__` con metadata de ventana/webview `main` se instala antes de los imports dinámicos. Cada montaje declara `timeout: 90_000` y el informe dispone de 60 segundos. No se añaden skips ni todos.

Se conservaron los siete archivos de producto modificados en memoria, se escribieron temporalmente sus versiones de la base exacta mediante `git show`, se ejecutó la misma suite y se restauraron los archivos en `finally`, sin cambiar de rama ni tocar la carpeta principal.

| Ejecución | pass | fail | skip | todo |
| --- | ---: | ---: | ---: | ---: |
| Nuevas regresiones sobre la base | 1 | 12 | 0 | 0 |
| Nuevas regresiones con correcciones | 13 | 0 | 0 | 0 |
| Suite dirigida de los cuatro archivos exigidos | 25 | 0 | 0 | 0 |

Los rojos incluyen doble envío y rechazo sin capturar en ambas acciones de tarea, fallo de refresco, sesión ajena/archivada en Palette, controles no tabulables, Escape de Bell, navegación del aviso por teclado, doble diálogo de raíz y salida Terminal ficticia. Las pruebas verdes recorren además lista vacía, restauración de foco, diálogos anidados/vacíos, limpieza del divisor, respuestas nulas y rechazadas, A→B→A, carpeta tardía y reintento tras error.

## Verificación y límites

Instalación congelada y `pnpm build` correctos: cero errores TypeScript y cero chunks `mock-*.js`/`mocks-*.js`. La suite dirigida incluye `shortcutScope.test.ts`, `uiFoundation.test.ts` y `observarRetiroFocusArchivarMontaje.test.ts`, conservando los contratos de Focus, archivado y semáforo macOS. No se modifican cabecera, CSS del semáforo, layouts de splits, IPC, store, tipos ni harness compartido.

El primer `pnpm test` completo devolvió literalmente `pass 394`, `fail 6`, `skipped 1`, `todo 0` (401 pruebas). Fallaron montajes de Composer, editor/cierre, Observar/Focus, SessionBar, Browser/QuickRun y splits. Cinco fallos corresponden a imports locales con HTTP 502; Composer falló en la aserción de `/brain` y pasó aislado (`pass 1`, `fail 0`, `skipped 0`). Un contraste completo con `pnpm test --test-concurrency=2` devolvió `pass 397`, `fail 3`, `skipped 1`, `todo 0`: los tres fallos fueron imports HTTP 502 de Desk, incluidos un montaje nuevo y dos anteriores. El proxy local compartido de `src-tauri/src/browser/runtime.mjs` tiene un timeout de upstream de 10 segundos; no se modifica por estar fuera del ámbito. Estos resultados no acreditan una suite completa verde con concurrencia por defecto. Los conteos de la comprobación posterior a esta documentación se incluyen en la entrega/PR.

La repetición de instalación/build/dirigida tras documentar mantuvo build correcto y `pass 25 / fail 0 / skipped 0 / todo 0`; `pnpm test` volvió a terminar con `pass 397 / fail 3 / skipped 1 / todo 0` (montajes de Desk, Observar/Focus y cabecera). Tras la limpieza del EOF del test se repitieron instalación/build/dirigida con el mismo resultado verde. El último contraste completo, `pnpm test --test-concurrency=1`, devolvió `pass 398 / fail 2 / skipped 1 / todo 0`: pasaron las trece pruebas nuevas y fallaron Observar/Focus por un import de `real.ts` con HTTP 502 y la cabecera por timeout de 45 segundos antes de que apareciera el header. No se altera ni se oculta ninguna de esas pruebas; queda pendiente la estabilidad de la suite completa en este entorno.

Comandos de reproducción final:

```sh
pnpm install --frozen-lockfile
pnpm build
node --experimental-strip-types --test tests/deskPaletteSimpleMontaje.test.ts tests/shortcutScope.test.ts tests/uiFoundation.test.ts tests/observarRetiroFocusArchivarMontaje.test.ts
pnpm test
# Contraste de la suite completa sin concurrencia de archivos:
pnpm test --test-concurrency=1
```

N/V: WKWebView y semáforo nativos, Windows/Linux, IPC/núcleo real, archivos y permisos reales, PTY autenticado y CI remota. Chromium monta componentes reales con eventos DOM sintéticos y respuestas IPC controladas. El único skip completo es el opt-in previo de `browserQaRuntime.test.ts` (`FILIGRANAS_REAL_BROWSER_QA=1`); esta suite nueva siempre exige Chromium. No se compila Rust, se crea una `.app`, se sustituye la instalación ni se invocan proveedores externos. La PR se entrega contra main sin fusionar y sin consultar CI remota.

## Corrección del fallo de CI de Windows

15 de diciembre de 2026. La ejecución de CI `49398692512`, trabajo `Desktop (windows-2025)` (`152318960759`), falló en `Chromium V41 projects: guardia concurrente, cancelación y errores de IPC`: `TypeError: Failed to fetch dynamically imported module: http://127.0.0.1:58638/src/next3/data/real.ts`, con `network-failed` sin cancelar en el navegador, sin errores HTTP registrados y sin errores de Vite. El fallo ocurría en los imports dinámicos iniciales del montaje, antes de ejecutar el escenario, y el resto de las pruebas del archivo pasó en la misma ejecución.

Solo se modifica `tests/deskPaletteSimpleMontaje.test.ts` (más este informe). Los imports dinámicos del montaje (los cuatro iniciales y los de cada escenario) pasan por `retryImport`: hasta cuatro intentos con esperas de 300, 600 y 900 ms, únicamente cuando el error es una carga fallida de módulo dinámico (`Failed to fetch dynamically imported module`, `error loading dynamically imported module` o `Importing a module script failed`). Cualquier otro error se propaga sin reintento y un fallo permanente de carga agota los intentos y se reporta como fallo.

Reproducción local del transporte fallido durante el diagnóstico (parche temporal y no confirmado en `src-tauri/src/browser/runtime.mjs`, restaurado después):

- Sin el reintento y con las dos primeras respuestas locales de `real.ts` interrumpidas, el test falla en la primera petición con el mismo `Failed to fetch dynamically imported module` y `network-failed cancelled:false`.
- Con el reintento y las mismas dos interrupciones, el test pasa.
- Con todas las respuestas de `real.ts` interrumpidas, el test falla tras los cuatro intentos con el mismo error original.

Comprobaciones posteriores a la corrección en macOS 27.2.1, Node 26.14.0: `pnpm install --frozen-lockfile` sin cambios; `pnpm build` correcto; `tests/deskPaletteSimpleMontaje.test.ts` con `pass 13 / fail 0 / skipped 0 / todo 0`; suite dirigida de ese archivo, `shortcutScope.test.ts`, `uiFoundation.test.ts` y `observarRetiroFocusArchivarMontaje.test.ts` con `pass 25 / fail 0 / skipped 0 / todo 0`. N/V: no se ejecuta Windows localmente; el tiempo real de un fallo transitorio en el CI de Windows queda por comprobar en la próxima ejecución remota. La inestabilidad de Windows también afecta a otros montajes de otras PR abiertas y a `main` por carga del entorno; no se modifican harness compartido, runtime, Rust, workflows ni el panel de CI.
