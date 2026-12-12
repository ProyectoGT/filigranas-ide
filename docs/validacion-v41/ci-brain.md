# Validación v4.1 — Estabilización del arnés CI de Brain (`tests/brainUiMontaje.test.ts`)

- **Fecha:** 2026-12-12
- **Base:** `origin/main` @ `f90e25c`
- **Rama:** `sesion/v41-ci-brain`
- **Referencias:** CA-01, CA-05, Refs #172, PR origen del arnés #200 (independiente de #201 / #207)
- **Modelo efectivo:** Gemini 4 Neon (Medium)

## 1. Evidencia de los fallos observados en CI

1. **Run `49036781960` · Job `150833416517` (Windows, `#201` @ `77037e8`):**
   - Fallo único en `tests/brainUiMontaje.test.ts` tras `17.277 ms`: `Timeout esperando resultado de Brain.tsx (último: NO_REPORT)`.
   - Desglose temporal del fallo: `~5,28 s` en arranque de Vite + Chromium + navegación y `12,00 s` completos esperando `POST /__brain_ui_report__` sin señal previa ni logs de Vite/Chromium.
2. **Run `49037104586` · Job `150834553428` (Windows, `#201` @ `33b1f3b`):**
   - Fallo único en `tests/brainUiMontaje.test.ts` tras `5.210 ms`: `FAIL: TypeError: Failed to fetch dynamically imported module: http://127.0.0.1:49895/src/next3/data/real.ts`.
   - En ambos runs, `pnpm test` ejecutaba `tests/*.test.ts` en paralelo con otro arnés Vite + Chromium (`editor-conflicto.test.ts`) en el mismo proceso de suite.

## 2. Diagnóstico por fases y causas raíz comprobadas

Mediciones locales en macOS aislando fases (Vite `createServer`/`listen`, `browser.launch`, `navigate`, carga de módulos, `app.boot`, `render` y cierre):

| Configuración medida (macOS) | `browser.launch` | Carga + montaje | `browser.close` | Total |
|---|---:|---:|---:|---:|
| Estado previo: sin `headless: true`, caché compartida `node_modules/.vite`, `optimizeDeps` activo (frío) | `3.830 ms` | `1.071 ms` | `1.531 ms` | `6.585 ms` (`7.590 ms` en test completo) |
| `headless: true` + `cacheDir` temporal aislado + `optimizeDeps` activo (frío) | `710 ms` | `3.634 ms` (`solid-js_web.js` `2.077 ms`) | `1.524 ms` | `6.007 ms` |
| `headless: true` + `cacheDir` temporal aislado + `optimizeDeps: { noDiscovery: true }` | `605 ms` | `781 ms` | `114 ms` | `1.597 ms` (`2.713 ms` con los 5 escenarios) |

Bajo 4 procesos concurrentes Vite + Chromium en macOS:
- Con `optimizeDeps` activo (incluso con `cacheDir` aislado): cada worker tardó `12,9–13,7 s` en llegar a `PASS` (ya por encima del umbral de `12 s`) y `26,3–26,5 s` hasta `server.close()`.
- Con `optimizeDeps: { noDiscovery: true }` y `cacheDir` aislado: cada worker completó `PASS` en `7,6–8,1 s` y `server.close()` en `9,2–9,7 s`.

**Causas raíz identificadas en el arnés:**
1. **Falta de `headless: true` en `launch({ origins: [origin] })`:** `src-tauri/src/browser/runtime.mjs` solo añade `--headless=new` cuando `config.headless` es verdadero. Sin ello se lanzaba una ventana gráfica completa (Chrome/Edge), multiplicando por ~5x el arranque y provocando cierres por timeout de 1,5 s.
2. **Caché Vite compartida (`node_modules/.vite`) y re-optimización de dependencias en vuelo:** `createViteServer({ configFile: false })` usaba `node_modules/.vite` por defecto y descubría dependencias de forma perezosa al cargar `/src/next3/data/real.ts` (que importa `src/unifiedDiff.ts` → `monaco-editor/editor/common/diff/linesDiffComputers.js`). En ejecuciones concurrentes de `pnpm test` o durante el descubrimiento en vuelo sin `/@vite/client`, Vite re-empaqueta dependencias y emite `504 Outdated Optimize Dep` (o contención de ficheros en Windows), produciendo `Failed to fetch dynamically imported module: .../real.ts` o dejando el script sin reporte.
3. **Ausencia de detección temprana y diagnóstico:** `logLevel: 'silent'`, sin listeners `error`/`unhandledrejection`/`script.onerror`, sin traza por fases ni captura de errores HTTP >= 400 o logs del navegador (`browser.command({ action: { kind: 'logs' } })`), lo que convertía fallos tempranos de carga en esperas ciegas de 12 s (`NO_REPORT`).

## 3. Cambios realizados (acotados al arnés)

- **`tests/brainUiMontaje.harness.ts` (nuevo):**
  - Crea un `cacheDir` temporal único por ejecución (`mkdtemp` en `os.tmpdir()`) y lo elimina en `finally`.
  - Configura Vite con `optimizeDeps: { noDiscovery: true, include: [] }` y `server.hmr: false` (todas las dependencias del grafo de `Brain.tsx` son ESM nativo; evita pre-empaquetado en vuelo y cualquier escritura en `node_modules/.vite`).
  - Lanza Chromium mediante `src-tauri/src/browser/runtime.mjs` (sin modificarlo) con `headless: true`.
  - Añade detección temprana en la página (`window.error`, `unhandledrejection`, `onerror` en `<script type="module">`) y reporte estructurado por fases (`/__brain_ui_phase__`, `/__brain_ui_report__`), manteniendo el plazo acotado de `12.000 ms` (test global `30.000 ms`), sin retries automáticos ni casos desactivados.
  - Captura warnings/errores de Vite (`customLogger`), respuestas HTTP >= 400 y logs de error/excepción/red de Chromium ante fallo o timeout, y garantiza cleanup de timer, navegador, servidor Vite y `cacheDir` en `finally`.
- **`tests/brainUiMontaje.test.ts`:**
  - Reutiliza `runBrainMountHarness`, `hasChromium` y `formatMountDiagnostics`.
  - Carga en paralelo con `Promise.all` los 5 módulos de entrada tras instalar `__TAURI_INTERNALS__` y conserva intactos los 5 escenarios y aserciones sobre `Brain.tsx` real.

## 4. Comprobaciones ejecutadas (macOS)

| Comprobación | Resultado | Detalle |
|---|---|---|
| `pnpm install --frozen-lockfile` | Correcto | Lockfile verificado (`Done in 1.3s`) |
| `node --experimental-strip-types --test tests/brainUiMontaje.test.ts` | Correcto (`1/1`) | `2.713 ms` aislado (antes `7.590 ms` frío / `4.111 ms` caliente) |
| Concurrencia 6x en paralelo (`tests/brainUiMontaje.test.ts` x6 con `node_modules/.vite` borrado) | Correcto (`6/6`) | `9.902–10.210 ms` por worker (`11.168 ms` totales), `node_modules/.vite exists: false` |
| Fallo inducido: error de compilación en módulo de entrada (HTTP 500) | Detectado temprano | `FAIL [entry_script_load]` en `1.281 ms` con `httpErrors` (500) y `viteErrors=1` |
| Fallo inducido: import dinámico inexistente en runtime (HTTP 404) | Detectado temprano | `Failed to fetch dynamically imported module` en `604 ms` con `httpErrors` (404) |
| Fallo inducido: aserción de producto sobre `Brain.tsx` real montado | Detectado temprano | `FAIL: INDUCED_PRODUCT_ASSERTION` en `1.091 ms`, traza completa por fases y `0` directorios temporales fugados |
| `pnpm build` (`tsc --noEmit && vite build`) | Correcto | `✓ built in 4.37s` |
| `pnpm test` (`tests/*.test.ts`) | Correcto (`239 pass`, `0 fail`, `1 skip`) | `Brain.tsx montado en Chromium real` pasó en `9.177 ms` bajo concurrencia completa (incluido `Pulso` en Chromium) |

## 5. Límites y pendientes

- **Plataforma medida localmente:** únicamente **macOS**.
- **Pendiente hasta CI:** verificación real en **Windows (`windows-2025` / Edge)** al ejecutarse el workflow de esta PR.
- **No modificado:** código de producto (`src/`), `src-tauri/src/browser/runtime.mjs`, workflows de CI y pruebas de otras ramas (`#201` / `#207`).
- **Alcance nativo (#172):** sigue siendo prueba con IPC Tauri simulado en Chromium headless; no sustituye validación nativa en ventana Tauri ni persistencia SQLite real.
