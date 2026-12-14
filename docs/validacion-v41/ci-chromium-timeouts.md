# CA-01: timeouts y arranque de montajes Chromium

Validación local del 2026-12-14 sobre `902847ef7987eed80899e077a740a09922d5d01b`
(base solicitada de `origin/main`), rama `BilalGates/v41-ci-chromium-timeouts`.
Entorno: macOS Darwin arm64, Node `v26.14.0`, pnpm `11.13.1`, Chromium real
headless del runtime del repositorio. Agente efectivo según el registro del dispatch
Orca: Codex `gpt-6.1-sol`, esfuerzo `medium`.

## Inventario antes → después

Los tiempos son los `timeout` de Node, en milisegundos. «Dinámicos» significa
imports dentro de la IIFE, después de instalar `__TAURI_INTERNALS__`.
La metadata añadida contiene `currentWindow.label = 'main'` y
`currentWebview.label = 'main'`, con `windowLabel = 'main'` como en los patrones existentes.

| Archivo en `tests/` | Timeout antes → después | Metadata antes → después | Imports antes → después |
| --- | --- | --- | --- |
| `brainUiMontaje.test.ts` | 30_000 → 90_000 | ausente → completa | dinámicos `Promise.all` → igual |
| `browserQaMontaje.test.ts` | 30_000 → 90_000 | ausente → completa | 4 imports estáticos antes del stub → dinámicos `Promise.all` después del stub |
| `closeGuardMontaje.test.ts` | 40_000 → 90_000 | completa → igual | dinámicos `Promise.all` → igual |
| `controlSurfaceMontaje.test.ts` | 45_000 → 90_000 | completa → igual | dinámicos `Promise.all` → igual |
| `cuentasMontaje.test.ts` | 30_000 y 30_000 → 90_000 y 90_000 | ausente en GitHub/Jev → completa en ambos | dinámicos `Promise.all` en ambos → igual |
| `editorUiMontaje.test.ts` | 60_000 → 90_000 | ausente → completa | dinámicos secuenciales → dinámicos `Promise.all`, siempre después del stub |
| `hilosFlow.test.ts` | 30_000 y 60_000 → 90_000 y 90_000 | completa en ambos → igual | dinámicos `Promise.all` en ambos → igual |
| `homeKanbanMontaje.test.ts` | 40_000 → 90_000 | ausente → completa | dinámicos `Promise.all` → igual |
| `messageViewUx37Montaje.test.ts` | 40_000 → 90_000 | ausente → completa | dinámicos `Promise.all` → igual |
| `temaNegroIntenso.test.ts` | 60_000 → 90_000 | ausente → completa | dinámicos `Promise.all` → igual |

Son 12 tests Chromium en diez archivos; `hilosFlow` incluye además seis tests de
dominio. Ningún archivo tenía ya timeout de 90_000 o superior. Se conservan todas
las aserciones, escenarios y condiciones de skip originales; no se añade skip ni todo.
No se modifican los plazos internos del runtime, `reportTimeoutMs`, ni esperas de
escenarios: el cambio solicitado amplía el presupuesto exterior de Node.

## Evidencia rojo → verde y límites de reproducción

El montaje Browser QA original, sin cambios, pasó aislado en este Mac:
`pass 1`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0` (2950.215292 ms).
Por tanto, aquí no se reproduce espontáneamente el fallo `entry_script_load` de
Windows ni un timeout de 30–60 segundos por carga; no se presenta esa hipótesis
como una reproducción local.

Se hizo una sonda temporal de la dependencia de orden con la API Tauri real:
en `HARNESS_TSX` de Browser QA, antes de instalar el stub, se insertaron
`const { getCurrentWindow } = await import('@tauri-apps/api/window'); getCurrentWindow();`.
`node --experimental-strip-types --test tests/browserQaMontaje.test.ts` salió con
código 1: `FAIL [window_error]: TypeError: Cannot read properties of undefined
(reading 'metadata')`, desde `getCurrentWindow` en `@tauri-apps/api/window.js`.
Resultado literal: `pass 0`, `fail 1`, `cancelled 0`, `skipped 0`, `todo 0`.

Con el stub corregido, la misma llamada dentro de la IIFE después de instalarlo
pasó junto con todos los escenarios originales: `pass 1`, `fail 0`, `cancelled 0`,
`skipped 0`, `todo 0` (1598.557042 ms). Esta sonda comprueba el prerrequisito de
orden/metadata, no reproduce exactamente el grafo estático fallido de Windows.
Ambas sondas se retiraron antes de las comprobaciones finales y no forman parte del diff.

## Verificación final

Después de la última edición de tests:

1. `pnpm install --frozen-lockfile`: salida 0, lockfile intacto, `Already up to date`.
   También se ejecutó al iniciar el trabajo.
2. `pnpm build`: salida 0; `tsc --noEmit` sin errores, Vite completó en 2.18 s.
   Se comprobó el inventario de `dist`: cero chunks `mock-*.js` o `mocks-*.js`.
   Vite mantiene el aviso de import dinámico ineficaz de `@tauri-apps/api/event.js`.
3. Los diez archivos juntos, con el comando siguiente: salida 0;
   `tests 18`, `suites 0`, `pass 18`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`,
   `duration_ms 11563.021958`.

```sh
node --experimental-strip-types --test tests/brainUiMontaje.test.ts tests/browserQaMontaje.test.ts tests/closeGuardMontaje.test.ts tests/controlSurfaceMontaje.test.ts tests/cuentasMontaje.test.ts tests/editorUiMontaje.test.ts tests/hilosFlow.test.ts tests/homeKanbanMontaje.test.ts tests/messageViewUx37Montaje.test.ts tests/temaNegroIntenso.test.ts
```

4. `pnpm test`: salida 0; `tests 400`, `suites 0`, `pass 399`, `fail 0`,
   `cancelled 0`, `skipped 1`, `todo 0`, `duration_ms 34212.419625`.
   El único skip es el opt-in preexistente de `browserQaRuntime.test.ts`
   (`FILIGRANAS_REAL_BROWSER_QA=1`); ninguno de los doce montajes se omitió.

N/V: corrida real en Windows CI, reproducción natural de saturación de 30–60 s,
WebView2/WKWebView y backend Rust real. No se ejecutó cargo, no se creó ninguna
`.app`, no se modificó la instalación macOS ni la carpeta principal del usuario.
La PR se entrega sin fusionar y sin consultar ni esperar CI remota.
