# Validación v4.1 — Estabilidad CI de arneses `QuickRun` y auditoría `RF-15`

- **Base:** `origin/main` @ `de0dbd3eaf95973aad2d56ca1264ccaa7def08c4`
- **Requisitos:** `RF-15`, `UX-31`, `CA-04`, `CA-10` y norma obligatoria del semáforo macOS (`48 pt` / `78 px` en macOS, `0 px` en Windows/Linux/other).
- **Modelo efectivo:** Gemini 4 Neon (Medium).

## 1. Diagnóstico de causa raíz de los fallos en CI

### 1.1 `tests/quickRunPreview.test.ts` (fallo CI macOS `#247`)
- **Síntoma en CI:** `Error: Timeout esperando el informe del arnés tras 45000ms (último: NO_REPORT, fase: page:case2_start)` con `browserErrors=[{"kind":"console","level":"error"},{"kind":"network-failed","cancelled":false}x3]`.
- **Causas raíz identificadas:**
  1. **Tráfico cross-origin bloqueado en `iframe.browser-frame`:** `RealBrowser` navegaba el `<iframe>` a puertos fijos (`4000`, `8080`, `5173`, `3000`, `9999`) no incluidos en `origins` del proxy/CDP de `runtime.mjs` (`Fetch.requestPaused` → `Fetch.failRequest('BlockedByClient')`). Cada cambio de `src` generaba un `network-failed` y forzaba en Chromium la creación/destrucción de OOPIF hacia `chrome-error://chromewebdata/` bajo `Target.setAutoAttach({ waitForDebuggerOnStart: true })`, generando contención y riesgo de bloqueo bajo ejecución paralela de Chromium, además de posible colisión con puertos ocupados en el runner.
  2. **Entrega frágil de `report` y diagnóstico ciego:** `fetch(REPORT, ...).catch(() => {})` tragaba silenciosamente cualquier fallo transitorio de envío del informe y `runtime.mjs` omite los argumentos de `console.error` por privacidad, ocultando tanto el error real en consola como el motivo de no recibir informe.
  3. **Esperas frágiles:** `wait(300)` / `wait(40)` y lectura directa de `preview(id).click()` sin esperar explícitamente la presencia del botón en el popover tras transiciones asíncronas.
- **Solución aplicada:**
  - En `tests/quickRun.harness.ts`: se añade `extraOrigins?: string[]` en `Harness` (pasado a `launch({ origins: [origin, ...extraOrigins] })`), helper `window.__quickRunReport` con actualización inmediata de `#test-result`, hasta 3 reintentos con backoff, respaldo `navigator.sendBeacon` y registro de fase si falla la entrega; además se captura el texto real de `console.error` en `phases` (`page:console_error`) sin ocultar nunca errores.
  - En `tests/quickRunPreview.test.ts`: se levantan 5 servidores HTTP stub efímeros locales (`127.0.0.1:0`, respuesta `200 OK` HTML mínima, cierre garantizado en `finally`) para `a-web`, `a-api`, `b-web`, `b-api` y navegación manual, conservando intactos los 7 escenarios funcionales y el contrato exacto de `iframe.getAttribute('src')` y UI del Browser, sustituyendo `wait` rígidos por sincronización por frames (`requestAnimationFrame`) y `until(..., 10000)` con `timeoutMs: 60_000`.

### 1.2 `tests/quickRunCabecera.test.ts` (fallo CI Windows `#249`)
- **Síntoma en CI:** `AssertionError: FAIL: Error: Timeout: w1440: Quick Run montado` a los `20676 ms`.
- **Causa raíz:** `until(..., t = 15000)` fijaba un tope de `15 s` para el montaje del primer iframe (`w1440`), mientras `runHarness` disponía de `timeoutMs: 100_000`. En CI Windows bajo contención paralela de Chromium, la compilación fría on-demand de Vite de `/index.html` desde caché aislada (`mkdtemp`) superó los `15 s`. Además, `cabecera.html` no reportaba fases por caso ni capturaba errores internos del iframe en caso de timeout.
- **Solución aplicada:**
  - Se ajusta el presupuesto de montaje de forma coherente con `timeoutMs: 100_000`: `45_000 ms` para el primer iframe (compilación fría de Vite) y `20_000 ms` para los siguientes (caché caliente), manteniendo `15_000 ms` para interacciones sobre el iframe ya montado.
  - Se añaden fases por caso (`case_<id>_start`, `mounted`, `measured`), reintento + `sendBeacon` en `report`, y captura de `error` / `unhandledrejection` tanto del padre como del `contentWindow` de cada iframe, adjuntando `readyState`, presencia de `header.top`/`.qr` y `iframeErrors` ante cualquier timeout.
  - **Sin rebajar ninguna aserción geométrica ni del semáforo:** se mantienen íntegros los 6 viewports (`w1440`, `w1280`, `w1100`, `w960`, `pair1440`, `pair1100`), reserva estricta de `78 px` en macOS / `0 px` en `win`/`linux`/`other`, altura `<= 48.5`, cero solapes, cero controles ocultos o fuera de ventana.

## 2. Auditoría de producto `RF-15` (pruebas rojo → verde)

Se auditaron `src/next3/ui/QuickRun.tsx`, `src/next3/ui/quickRunCiclo.ts` y `src/next3/ui/previewIntent.ts` respecto a `RF-15`, `CA-04` y ciclo de vida Solid. Se hallaron y corrigieron 3 defectos reales de producto, demostrados primero en rojo:

1. **Lectura zombi tras desmontaje (`QuickRun.tsx`, ciclo de vida Solid `onCleanup`):**
   - **Defecto:** Al desmontar `QuickRun` mientras `ejecutar()` estaba en vuelo, `onCleanup` incrementaba `generacion++`, pero al resolver `ejecutar()` se evaluaba `if (!vigente(v)) { if (project === proyecto()) void cargar(); return; }`. Como `appState.activeProject` seguía siendo `project`, el componente ya desmontado lanzaba una llamada IPC `services_list` zombi.
   - **Rojo (`tests/quickRun.test.ts` → `desmontajeEnVuelo`):** `FAIL: componente desmontado disparó cargar() zombi (lecturas=3)`.
   - **Corrección:** Bandera `vivo` desactivada en `onCleanup`, comprobada en `vigente()`, `cargar()` y en la rama de reconciliación post-operación; además se garantiza `setEnVuelo(project, null)` en `finally`.
   - **Verde:** `desmontajeEnVuelo` PASS (`lecturas=2`, solo reconciliación global).

2. **Falta de reconciliación al guardar servicio en vuelo con cambio `C → B → C` (`QuickRun.tsx`, `CA-04`):**
   - **Defecto:** Si `guardar()` estaba en vuelo en el proyecto `C` y el usuario cambiaba `C → B → C` antes de que `localServices.save` resolviera, `vigente(v)` era `false` y retornaba sin refrescar `appActions.refreshLocalServices(project)` ni recargar la visita actual a `C`, dejando tanto `QuickRun` en estado `vacio` como `appState.localServices` desactualizado.
   - **Rojo (`tests/quickRun.test.ts`, caso 11):** `FAIL: Error: Timeout: C reconciliado tras guardar en vuelo (QuickRun y proyección canónica)`.
   - **Corrección:** `guardar()` refresca siempre `appActions.refreshLocalServices(project)` tras guardar con éxito, libera `enVuelo` en `finally` y, si `!vigente(v)` pero `vivo && project === proyecto()`, recarga la visita vigente con `void cargar()`.
   - **Verde:** caso 11 PASS.

3. **Doble clic rápido en `Abrir preview` con Browser cerrado (`QuickRun.tsx`, concurrencia + `startViewTransition`):**
   - **Defecto:** Con el Browser cerrado y `document.startViewTransition` asíncrono, dos clics seguidos en `Abrir preview` veían `p.app.tool() !== 'browser'` antes de ejecutarse el callback de la primera transición y llamaban dos veces a `p.app.openTool('browser')`; la segunda llamada alternaba y cerraba el Browser recién abierto.
   - **Rojo (`tests/quickRunPreview.test.ts`, caso 1):** `FAIL: Error: pedir preview con el Browser abierto no lo cierra: doble clic rápido en Abrir preview con Browser cerrado`.
   - **Corrección:** Guarda `abriendoBrowser` (limpiada al confirmarse `tool() === 'browser' && !home()`, al cambiar de proyecto, al desmontar o tras timeout de respaldo de 500 ms) para evitar alternancias duplicadas mientras se completa la transición de vista. Adicionalmente se endurece `previewIntent.ts` comprobando `p.project !== appState.activeProject` en `tomarPreview` y rechazando `project` vacío en `pedirPreview`.
   - **Verde:** caso 1 PASS.

## 3. Verificación ejecutada

| Comprobación | Resultado | Detalle |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | PASS (exit 0) | Already up to date (57 ms) |
| `pnpm build` | PASS (exit 0) | `tsc --noEmit && vite build`, 1368 módulos, 9.06 s |
| QuickRun suite — Pasada 1 | **10/10 PASS, 0 FAIL, 0 SKIP** | 5892.76 ms (`quickRun`, `quickRunCabecera`, `quickRunPreview`) |
| QuickRun suite — Pasada 2 | **10/10 PASS, 0 FAIL, 0 SKIP** | 5649.09 ms |
| QuickRun suite — Pasada 3 | **10/10 PASS, 0 FAIL, 0 SKIP** | 5488.60 ms |
| `pnpm test` completo | **374/375 PASS, 0 FAIL, 1 SKIP** | 19315.66 ms; 1 skip opt-in preexistente (`real Chromium: detect, correct and reverify a local application; capture glove and network errors`) |

## 4. Límites N/V honestos

- **No verificado en esta pasada:** ejecución directa en runners remotos de GitHub Actions Windows/macOS (pendiente del CI de la PR) ni sobre procesos reales del backend Rust/Tauri (`src-tauri/` está fuera del alcance de esta reserva).
- **No modificado:** `src-tauri/`, `src/next3/views/Tools.tsx`, `src/next3/store.ts` ni otros módulos fuera de la reserva exclusiva.
