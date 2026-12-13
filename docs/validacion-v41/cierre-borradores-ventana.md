# Validación v4.1: cierre seguro, borradores y controles de ventana (RF-17 · RF-28 · CA-03 · RF-30 · UX-43)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-close-guard-rf17`
- **Issues:** Refs #175 #170 (no se cierran)
- **Modelo efectivo:** Gemini 4 Neon (Medium)
- **Alcance:** 100 % frontend/TS (`src/next3/ui/WindowChrome.tsx` y montaje real en Chromium headless con IPC Tauri controlado). Sin compilar Rust, sin tocar `src-tauri/`, sin crear `.app` y sin abrir perfiles reales del usuario.

## 1. Auditoría y defectos reales corregidos

| Pieza | Defecto encontrado | Corrección aplicada |
|---|---|---|
| `CloseGuard` · lista reactiva (`src/next3/ui/WindowChrome.tsx`) | `pending` en `src/drafts.ts` es un `Map` plano y `<For each={pendingFiles()}>` solo leía la lista al montar el diálogo; si «Guardar y cerrar» guardaba el archivo 1 y fallaba el archivo 2, el archivo 1 seguía visible en la lista | Se añade señal reactiva `files` sincronizada con `refresh()` al montar, en `onPendingChange`, al recibir `close-guard` y tras `save()`/`discard()` |
| `CloseGuard.save()` · re-ensuciado en vuelo | `dropDrafts` borraba todo archivo que no estuviera en `failed` y devolvía `!failed.length`, cerrando la ventana y borrando el borrador aunque el archivo hubiera vuelto a quedar sucio durante la escritura asíncrona (`saveAll` ya evitaba `markClean` cuando `f.content() !== content`) | Se cruza contra `remaining = refresh()` (`stillPending`): solo se pasan a `dropDrafts` los archivos guardados que ya no siguen pendientes; si quedan archivos pendientes por ediciones en vuelo, se informa el error y no se llama a `closeConfirmed()` |
| `CloseGuard` · `close-guard` repetido y diálogo vacío | El listener `close-guard` siempre hacía `setError(''); setOpen(true)` sin comprobar `busy()`, si el diálogo ya estaba abierto con error o si había archivos pendientes; además `onCleanup` hacía `un.then(f => f())` sin proteger rechazos de `f()` | Se ignoran disparos de `close-guard` mientras `busy()` está activo o tras desmontaje (`alive`), no se abre el diálogo si `pendingFiles()` está vacío, no se borra un error visible si el diálogo ya está abierto, se evita reentrada en `run()` y se protege `un.then(f => f()).catch(() => {})` |
| `CloseGuard.discard()` | `paths.forEach(markClean)` se ejecutaba antes de `dropDrafts`; un fallo de almacenamiento dejaba los archivos limpios en memoria sin borrar el borrador | Se ejecuta `dropDrafts` antes de `markClean` y se refresca la señal reactiva |
| `WindowControls` (`src/next3/ui/WindowChrome.tsx`) | `win.isMaximized().then(v => setMax(!!v), () => {})` no comprobaba si el componente seguía montado tras resolver de forma asíncrona | Se añade guardia `alive` limpiada en `onCleanup` y manejo defensivo de errores síncronos/asíncronos en `run()` hacia `appActions.pushToast(..., 'error')` |
| `src/drafts.ts` | Auditado completo: `saveAll` ya protege `if (f.content() === content) markClean(f.path)` y `keepDrafts` propaga `QuotaExceededError` al llamador | Sin defectos reales; no requiere modificación |

## 2. Evidencia rojo → verde

### Rojo (antes de corregir `src/next3/ui/WindowChrome.tsx`)

```text
$ node --test tests/closeGuardMontaje.test.ts
✖ WindowChrome.tsx montado en Chromium real: CloseGuard (unsaved, cancelar/Escape, fallo parcial, re-ensuciado en vuelo, borradores, descartar) y WindowControls (1179.86ms)
  AssertionError [ERR_ASSERTION]: outcome=FAIL: Error: close-guard sin archivos pendientes no debe abrir diálogo vacío
```

Durante la primera ejecución tras el parche se detectó además que `_unlisten` de `@tauri-apps/api/event` al desmontar `CloseGuard` podía rechazar si falta `__TAURI_EVENT_PLUGIN_INTERNALS__`, lo que motivó endurecer `void un.then(f => f()).catch(() => {})` en `onCleanup` y completar el puente de eventos en el arnés.

### Verde (tras corregir `src/next3/ui/WindowChrome.tsx`)

```text
$ node --test tests/closeGuardMontaje.test.ts tests/drafts.test.ts tests/editor-conflicto.test.ts
ℹ tests 13 | pass 13 | fail 0 | duration_ms 2444.31ms

$ pnpm build
✓ tsc --noEmit && vite build (1.83s)

$ pnpm test
ℹ tests 280 | pass 279 | fail 0 | skipped 1 (prueba previa real Chromium QA) | duration_ms 16159.55ms
```

## 3. Cobertura verificada en montaje real (`tests/closeGuardMontaje.test.ts`)

El arnés reutiliza `runBrainMountHarness` (`tests/brainUiMontaje.harness.ts`, caché Vite aislada, `hmr: false`), instala `window.__TAURI_INTERNALS__` con `metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } }` y `window.__TAURI_EVENT_PLUGIN_INTERNALS__` antes de importar módulos con `await Promise.all([import(...), ...])` (sin `import` estáticos en `HARNESS_TSX`).

| Caso | Verificación |
|---|---|
| `editor_unsaved` | Notifica `0` al montar `CloseGuard`, `1` y `2` al marcar dos archivos sucios, `1` al limpiar y `2` al volver a marcar |
| Diálogo vacío | Un evento `close-guard` sin archivos pendientes no abre `.scrim.guard` |
| Cancelar / `Escape` | Con 2 archivos sucios (`/p/uno.ts`, `/p/dos.ts`), `close-guard` abre el diálogo; «Cancelar» y `Escape` cierran sin invocar `close_confirmed` |
| Fallo parcial / conflicto externo y `busy()` | Con escritura diferida en archivo 1, `Escape` y `close-guard` repetido se ignoran durante `busy()`. Al resolver archivo 1 y fallar archivo 2 por conflicto externo: archivo 1 se guarda, desaparece de la lista visible del diálogo y borra su borrador; archivo 2 permanece visible con su borrador intacto y error explícito (`[role="alert"]`); `close_confirmed` no se invoca y un `close-guard` repetido no borra el error |
| Re-ensuciado en vuelo | Si archivo 2 recibe una nueva edición mientras `write_text` está en curso, al resolver la escritura no se elimina su borrador de `localStorage`, permanece pendiente en la lista y no se invoca `close_confirmed` |
| Reintento tras resolver | Al reintentar «Guardar y cerrar» sin nuevos cambios, escribe la última edición, elimina el borrador de `localStorage` y llama a `close_confirmed` |
| «Conservar borrador» + `QuotaExceededError` | Si `localStorage.setItem` lanza `QuotaExceededError`, muestra error explícito y no cierra; al restaurar `localStorage`, guarda ambos borradores en `DRAFTS_KEY` y llama a `close_confirmed` |
| «Descartar» | Limpia `pendingFiles()` y `DRAFTS_KEY` de `localStorage` y confirma cierre (`close_confirmed`) |
| `WindowControls` | Monta 3 botones (`Minimizar`, `Maximizar`, `Cerrar`), sincroniza `Maximizar` ↔ `Restaurar` vía `plugin:window|is_maximized` en `resize`, invoca `toggle_maximize` y `close`, notifica fallo de `plugin:window|minimize` mediante toast de error sin excepción no capturada y soporta resolución tardía de `is_maximized` tras desmontar (`alive` guard) |

## 4. Comandos reproducibles

```sh
pnpm install --frozen-lockfile
pnpm build
node --test tests/closeGuardMontaje.test.ts tests/drafts.test.ts tests/editor-conflicto.test.ts
pnpm test
```

## 5. Límites explícitos (N/V)

- **N/V: cierre nativo de ventana Tauri / WKWebView (macOS) / WebView2 (Windows).** El arnés valida el componente real en Chromium headless con `window.__TAURI_INTERNALS__` simulado; el interceptor nativo de cierre en `src-tauri/` (`on_window_event`, emisión nativa de `close-guard` y cierre efectivo tras `close_confirmed`) queda fuera de este encargo 100 % frontend.
- **N/V: controles nativos de sistema y semáforo macOS en tiempo de ejecución.** `WindowControls` se prueba montado directamente; la integración con ventana sin marco en Windows (`appState.platform === 'win'`) y la convivencia con el semáforo nativo de macOS en AppKit no se ejecutan en esta prueba headless.
- **N/V: perfil real del usuario y persistencia entre reinicios del proceso nativo.** Las pruebas usan `localStorage` efímero del navegador headless y no abren ni modifican ningún perfil real de Filigranas.
