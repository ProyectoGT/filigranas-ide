# LAR-09 · panel CI integrado en Larry

2026-12-15 · macOS arm64 · rama `BilalGates/v41-ci-panel-integracion-final`.
Base: `origin/BilalGates/v41-tools-integracion-final`, `de968257722e61fb47975604649148b6891c31fa` (PR #276).
PR apilada: depende de #276 y reutiliza los componentes de #267; ninguna de ellas se fusiona desde esta tarea.

## Procedencia y alcance

- Cherry-pick `71182225b75cd6321cfde639ca73f2625b25c8f5` → `977bc40be1e680dae33882146814d26ab4741aac`: `ciEstado.ts`, `CiStatusPanel.tsx/.css`, conservando autor BilalGates, fecha y mensaje. No se rehace el panel.
- La nueva prueba `tests/ciPanelIntegracionFinalMontaje.test.ts` conserva los nueve casos puros y el montaje de `5c203bd3a899ddf086a794a3d16aab9f2b54a71c` de #267; añade un recorrido de integración. Ajusta dos expectativas/órdenes del montaje a la guardia de frescura: no preparar rerun durante refresco; iniciar log/rerun antes de reseleccionar PR y retener detalle/listado. Se siguen comprobando las cuatro respuestas tardías A→B→A.
- Se consultaron AGENTS.md, reglas, aceptación V1, semáforo macOS, GitHub Flow/Larry, requisitos v4.1 (RF-18, LAR-09, CA-04/07) y Desktop/Filigranas-v4-mockup.html. Se conserva la composición existente de Larry.
- Brain consultado: recuerdo 891 (procedencia y límites de #267) y 898 (diagnóstico Chromium de #273). No se repite esa investigación ni se editan runtime, arneses, IPC, Rust o backend.

## Comportamiento

En modo real, la etapa «Auditoría y pruebas» monta `CiStatusPanel` con el proyecto activo y la PR principal de la rama de tarea/checkout. El usuario puede elegir otra PR en su selector. Los avisos del panel llegan a los toasts existentes. La etapa deja de atribuir verde a un resumen de World sin identidad de SHA; muestra «CI por PR y SHA» con tono neutro.

El detalle mantiene el SHA completo en el título del código, checks, enlaces, filtros, logs redactados y confirmación de rerun originales. El aviso distingue commits locales sin publicar del SHA remoto. «Cerrada sin merge» y «Fusionada» siguen siendo estados diferentes; la etapa PR sólo usa verde para `merged`.

Corrección específica reproducida: #267 conservaba el verde tras fallar la actualización de detalle. La lectura retenida ahora lleva «estado actual sin confirmar», tono desconocido y no permite preparar/confirmar rerun mientras hay lectura en curso, error o discrepancia listado/detalle. Los datos anteriores se conservan como evidencia del SHA indicado.

Se conservan preparación/publicación en la etapa PR, revisión de cambios y hooks previos al commit, así como el callout de auditoría del modo demo. No había un panel de auditoría local real en esta etapa de la base; este cambio no inventa resultados de pruebas locales ni los sustituye por CI. La auditoría local real completa no queda acreditada por este montaje.

## Evidencia

- `pnpm install --frozen-lockfile`: correcto, lockfile intacto.
- `pnpm build`: correcto; aviso existente `INEFFECTIVE_DYNAMIC_IMPORT` de eventos Tauri.
- Dirigida: `node --experimental-strip-types --test tests/ciPanelIntegracionFinalMontaje.test.ts tests/toolsIntegracionFinal.test.ts tests/larry-resumen.test.ts tests/larryDominioRf18.test.ts`: **36 pass, 0 fail, 0 skip, 0 todo**.
- `pnpm test`: **484 pass, 0 fail, 1 skip, 0 todo** (485 casos; skip opt-in preexistente).
- Regresión: con el panel original de `71182225` y Tools integrado, el nuevo montaje falla en «no verde anterior como actual tras error» (**0 pass / 1 fail**). Se restauró el panel corregido antes de build/suite. Es un fallo específico del panel; no un timeout Chromium.
- El recorrido nuevo monta `Larry` desde Tools con `createApp(new RealBackend())`, núcleo `appActions` y Chromium real sobre IPC controlado. Comprueba proyecto/PR, SHA remoto frente a dos commits locales, cerrada sin merge, no duplicación de la proyección resumida, cancelación sin efecto, rerun único por runId tras aprobación, error de refresco, datos retenidos, reconciliación de SHA y desmontaje con petición tardía. El montaje heredado cubre logs seguros, contraste en tres temas, errores y carreras.

## Límites

No se ejecutaron Cargo/Clippy (sin cambios Rust), proveedores reales, reruns reales en GitHub ni ventana Tauri nativa. No se creó ni reemplazó ninguna `.app`. La verificación se limita al contrato existente: CheckRunItem no expone un SHA por job, y la identidad de sus checks depende del detalle PR/SHA devuelto por backend. La CI remota de la PR entregada queda pendiente; no se espera ni se consulta repetidamente. #273 conserva la propiedad del diagnóstico Chromium compartido.

Configuración solicitada y disponible: `gpt-6.1-sol`, esfuerzo `medium`, servicio normal; no se pidió Fast/priority ni se cambió de modelo o saldo. Cuota leída mediante función aislada `readCodexRateLimits` (initialize/initialized/account/rateLimits/read y cierre auxiliar): al comienzo 61% ventana / 33% semanal, segunda lectura 50% / 31%, `ordinaryUsageAllowed: true`, sin límite informado. No se hicieron compras, recargas, resets pagados ni llamadas a API de pago.

## Addendum: fallo Windows de `hilosFlow` (run 49620805781)

**Firma.** `tests/hilosFlow.test.ts:580`, `FAIL TypeError: Failed to fetch dynamically imported module …/src/next3/data/real.ts`, 26 ms después de `entry_started`, sin errores HTTP ni de Vite y con 15 `network-failed` sin detalle. Es distinta del timeout de `Page.navigate`.

**Qué significan las 15 entradas.** `formatMountDiagnostics` corta en 15. En #259 (run 49622216288) las cuentas completas son 17 y 18 scripts `ERR_BLOCKED_BY_CLIENT.Inspector` con `blockedOrigin` `null`, y nada más. La intercepción `Fetch` solo bloquea URL fuera del origen permitido. Todo el grafo de `real.ts` sale del origen de Vite (`http://127.0.0.1:<puerto>`). Por tanto esos scripts de origen opaco no forman parte del fallo de `real.ts`: son peticiones de otros targets de Edge que llenaban el recorte y tapaban la entrada de la página.

**Reproducción.** Una inyección temporal en el proxy de `runtime.mjs` cortó la conexión de `real.ts` y dio el mismo mensaje exacto (`net::ERR_EMPTY_RESPONSE`, `Script`). Resultados, todos retirados antes del commit:

| Caso | Resultado |
|---|---|
| Sin reintento, 1 corte | FAIL con la firma de CI |
| Con reintento, 1 o 3 cortes (paridad y split) | PASS |
| Con reintento, corte permanente | FAIL tras 4 `import_retry` registrados en fases |
| Con reintento, aserción alterada | FAIL inmediato con la aserción, sin reintento |

**Cambios.**

- `hilosFlow.test.ts`: los imports de los dos montajes pasan por `retryImport`, el mismo mecanismo acotado de `deskPaletteSimpleMontaje` (#266). Son 4 intentos con esperas de 300, 600 y 900 ms, solo para el error de carga de módulo. Cada reintento queda en las fases. No se reintentan suites ni aserciones y no se amplían plazos.
- `runtime.mjs` (cadena 3ddc903/ec41787 traída aquí):
  - `documentPaused` y `documentResponses` cuentan solo el documento permitido de la página navegada. El `documentResponses=3` de #267 con un servidor que nunca responde venía de otros targets.
  - `network-failed` añade `target` (`page`/`other`) y, para orígenes opacos, `blockedScheme` (solo el esquema).
- Arnés: las cuentas incluyen target y esquema, y el recorte de 15 muestra primero las entradas de la página.
- Prueba propia en `windowsChromiumTimeoutDiag.test.ts`: un script bloqueado se atribuye a `page` con su origen y sin ruta ni query. Falla con el runtime anterior (2 pass / 1 fail) y pasa con el nuevo.

**Evidencia local (macOS, Chrome 159).**

- `pnpm install --frozen-lockfile` y `pnpm build` correctos; se mantiene el aviso conocido `INEFFECTIVE_DYNAMIC_IMPORT`.
- Dirigidas `hilosFlow`, `windowsChromiumTimeoutDiag`, `brainUiMontaje`, `browserQaRuntime`, `browserQaMontaje` y `cuentasMontaje`: **17 pass, 0 fail, 1 skip**.

**Límites.**

- No se ha visto en Edge/Windows qué esquema tienen los scripts de origen `null` ni la causa del corte de transporte. El siguiente fallo de Windows lo dirá con `target`/`blockedScheme`.
- El reintento mitiga un fallo de transporte comprobado por inyección; no corrige su origen en Windows.
