# Validación v4.1 — Estabilidad CI de arneses Chromium+Vite (`contextoReal` y `quickRun`)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-ci-estabilidad-ca01`
- **Referencias:** `CA-01`, `CA-04`, `RF-07`, `RF-15`, `Refs #175 #170`
- **Modelo efectivo:** Gemini 4 Neon (Medium)

## 1. Causas raíz reales observadas (antes vs. después)

### 1.1 `tests/contextoReal.test.ts` (`SyntaxError: Unexpected end of JSON input`)

- **Antes:**
  - Levantaba `createServer(...)` de Vite sin `configFile: false`, heredando `vite.config.ts` (`optimizeDeps.include` con `monaco-editor/...`, caché compartida en `node_modules/.vite` y HMR activo). Bajo carga paralela de `pnpm test`, la contención sobre `node_modules/.vite` y la re-optimización de dependencias retrasaban o interrumpían la carga de módulos.
  - Ejecutaba Chromium directamente con `--virtual-time-budget=8000 --dump-dom`. Si el grafo ESM tardaba más que el presupuesto de tiempo virtual (o fallaba un módulo), Chromium volcaba `<pre id="report"></pre>` vacío y `JSON.parse(decoded)` fallaba con `SyntaxError: Unexpected end of JSON input` sin rastro de errores de consola, `pageerror` ni HTTP.
  - Usaba `import` estáticos en la entrada virtual sin instalar previamente `__TAURI_INTERNALS__`.
- **Después:**
  - Reutiliza `runBrainMountHarness`, `hasChromium` y `formatMountDiagnostics` desde `tests/brainUiMontaje.harness.ts` (caché Vite temporal aislada por ejecución, `configFile: false`, `hmr: false`, `optimizeDeps: { noDiscovery: true, include: [] }`, espera explícita por `POST /__brain_ui_report__`, diagnóstico estructurado de fases, consola, `pageerror`, errores HTTP y logs de Vite).
  - Instala `(window as any).__TAURI_INTERNALS__` completo (`metadata.currentWindow` y `metadata.currentWebview`, `transformCallback`, `invoke`) antes de cargar en paralelo con `Promise.all` los módulos `solid-js/web`, `/src/next3/store.ts` y `/src/next3/views/Workspace.tsx` dentro de la IIFE.
  - Conserva íntegros los 6 tests unitarios y los 8 escenarios reales en Chromium+Vite (`vacio`, `proyectoA_registrada`, `cambio_A_a_B_stale`, `proyectoB_atencion_sin_vinculo`, `regreso_A`, `error_carga`, `sin_propiedad`, `demo_dev`) con todas sus aserciones intactas.

### 1.2 `tests/quickRun.harness.ts` y `tests/quickRunPreview.test.ts` (timeouts en macOS/CI sin diagnóstico)

- **Antes:**
  - `tests/quickRunPreview.test.ts` instalaba `__TAURI_INTERNALS__` sin `metadata.currentWindow`/`metadata.currentWebview` y resolvía 8 `await import(...)` pesados (incluido `/src/next3/views/Tools.tsx`) de forma estrictamente secuencial.
  - `tests/quickRun.harness.ts` fijaba un plazo por defecto de `20_000 ms`, usaba `logLevel: 'silent'` sin capturar errores de Vite ni respuestas HTTP >= 400, no trazaba fases ni `onerror` en el `<script type="module">`, y al agotar el tiempo lanzaba solo `Timeout esperando el informe del arnés` sin volcar consola ni `pageerror` de Chromium.
- **Después:**
  - `tests/quickRun.harness.ts` incorpora trazado de fases (`/__quick_run_phase__` y `window.__quickRunPhase`), captura de `customLogger` de Vite (`warn`/`warnOnce`/`error`), captura de errores HTTP >= 400, detección temprana de `window.error`, `unhandledrejection` y `script.onerror` en `page()`, recolección de logs de Chromium (`action: { kind: 'logs' }` con salvaguarda de `1.500 ms`) en fallo/timeout con formato estructurado `Diag: ...`, y margen por defecto `h.timeoutMs ?? 45_000` sin reintentos ciegos. Mantiene compatibilidad completa con `tests/quickRun.test.ts` y `tests/quickRunCabecera.test.ts` (sin tocar `tests/quickRunCabecera.test.ts`).
  - `tests/quickRunPreview.test.ts` instala `__TAURI_INTERNALS__` completo con `metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } }`, paraleliza los 8 `import(...)` dinámicos con `Promise.all(...)`, reporta hitos de fase por escenario y eleva el timeout de `node:test` a `60_000 ms` para quedar por encima del plazo de `45_000 ms` del arnés, conservando los 7 escenarios y todas sus aserciones intactas.

## 2. Verificación rojo → verde ante mutación inducida

- **Mutación inducida (revertida antes del commit):** en el escenario 2 (`proyectoA_registrada`) de `tests/contextoReal.test.ts`, se sustituyó temporalmente `review: { verdict: 'D-ROUTE', detail: 'Jev · ruta en A', ok: true }` por `review: { verdict: 'APTO', detail: 'Jev · aprobada en A', ok: true }`.
- **Resultado en rojo:**
  - Comando: `node --experimental-strip-types --test tests/contextoReal.test.ts`
  - Resultado: `7 tests`, `6 pass`, `1 fail` en `1.160 ms` (`AssertionError [ERR_ASSERTION]` en `r.proyectoA_registrada.verdicts.some(...)`).
- **Resultado en verde tras revertir:** `7 pass`, `0 fail`.

## 3. Comandos ejecutados y resultados exactos (macOS)

| Comprobación | Resultado | Detalle |
|---|---|---|
| `pnpm install --frozen-lockfile` | Correcto | `Already up to date` (`Done in 23ms`) |
| `pnpm build` (`tsc --noEmit && vite build`) | Correcto | `✓ built in 1.75s` (0 errores de tipos) |
| Pasada 1/3: `node --experimental-strip-types --test tests/contextoReal.test.ts tests/quickRun.test.ts tests/quickRunCabecera.test.ts tests/quickRunPreview.test.ts` | Correcto (`16 pass`, `0 fail`, `0 skip`) | `6.538 ms` (`contextoReal` `2.064 ms`, `quickRun` `1.907 ms` + `1.166 ms`, `quickRunCabecera` `6.312 ms`, `quickRunPreview` `2.998 ms`) |
| Pasada 2/3 (mismo comando) | Correcto (`16 pass`, `0 fail`, `0 skip`) | `6.141 ms` (`contextoReal` `1.907 ms`, `quickRun` `1.776 ms` + `1.128 ms`, `quickRunCabecera` `5.924 ms`, `quickRunPreview` `2.825 ms`) |
| Pasada 3/3 (mismo comando) | Correcto (`16 pass`, `0 fail`, `0 skip`) | `6.935 ms` (`contextoReal` `2.243 ms`, `quickRun` `2.101 ms` + `1.253 ms`, `quickRunCabecera` `6.665 ms`, `quickRunPreview` `3.623 ms`) |
| Estrés 4x en paralelo: `tests/quickRunPreview.test.ts` x4 | Correcto (`4/4` procesos en verde) | `3.716–3.951 ms` por worker |
| `pnpm test` (`node --experimental-strip-types --test tests/*.test.ts`) | Correcto (`279 tests`, `278 pass`, `0 fail`, `1 skip`) | `16.968 ms` totales; `contextoReal` `3.996 ms`, `quickRun` `2.612 ms` + `1.216 ms`, `quickRunCabecera` `9.194 ms`, `quickRunPreview` `4.996 ms`. Único `skip` preexistente opt-in: `real Chromium: detect, correct and reverify a local application; capture glove and network errors`. |

## 4. Límites explícitos (N/V)

- **Entorno verificado localmente:** únicamente **macOS** (Chromium local en headless).
- **No verificado localmente (N/V hasta CI):** ejecución real en runners de **Windows** y **Linux** de GitHub Actions al abrir la PR.
- **IPC simulado:** las pruebas de componentes en Chromium utilizan `__TAURI_INTERNALS__` simulado; no sustituyen validación nativa en ventana Tauri ni persistencia SQLite real.
- **Alcance estricto:** no se modificó ningún archivo en `src/`, `src-tauri/`, `scripts/`, `tests/quickRunCabecera.test.ts` ni `tests/brainUiMontaje.harness.ts`, ni se generó ningún paquete `.app`.
