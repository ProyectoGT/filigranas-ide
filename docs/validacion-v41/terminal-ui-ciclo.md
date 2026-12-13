# Terminal UI v4.1 · Ciclo de vida, reactividad de tema y montaje real

**Ref.** RF-16 · FE-02 · UX-34 · CA-10 · Refs #172 #175 #170 · **Decisión DEC-01: sigue abierta; este cambio no elige motor ni añade renderers GPU.**
**Fecha:** 13 de diciembre de 2026 · **Base:** `c7d4b42` (`origin/main`).
**Modelo efectivo:** Gemini 4 Neon (Medium).

## Alcance

Auditoría y corrección 100 % frontend/TS de `src/next3/ui/terminals.ts`, manteniendo compatibilidad con `src/next3/patches/patches.ts` y `tests/terminalContext.test.ts`, acompañada de pruebas unitarias ampliadas y prueba real de montaje en Chromium headless (`tests/terminalUiMontaje.test.ts`) con `@xterm/xterm` 6.0.0 y `@xterm/addon-fit` 0.11.0.

No se modificó `src-tauri/`, no se compiló Rust, no se creó `.app` ni se tomó decisión sobre `DEC-01`.

## Defectos auditados (rojo → verde)

| # | Requisito | Defecto encontrado en `src/next3/ui/terminals.ts` | Evidencia roja (antes del arreglo) | Corrección aplicada | Evidencia verde (después del arreglo) |
| --- | --- | --- | --- | --- | --- |
| 1 | `CA-10` | **Fuga al desechar durante `pty.open()` en vuelo**: `cleanup` se asignaba tras `await pty.open(...)`; si `dispose()` ocurría mientras `pty.open` seguía pendiente, nunca se desconectaban `ResizeObserver` ni `term.dispose()`, y al resolver se registraba `term.onData` tras `disposed`. | `tests/terminalContext.test.ts`: `ResizeObserver debe desconectarse al desechar durante pty.open (1 !== 2)`. | Registro incremental de limpiezas (`addCleanup` en orden LIFO para `term`, `ResizeObserver`, `MutationObserver`, `requestAnimationFrame` y `onData`), salida inmediata tras `await pty.open` si `disposed` es `true` cerrando el PTY tardío sin registrar `onData`, e idempotencia en `dispose()`. | `tests/terminalContext.test.ts` (9/9) y `tests/terminalUiMontaje.test.ts` (`inflight_ok`): `Terminal` se desmonta al instante y el PTY tardío se cierra al resolver. |
| 2 | `RF-16` | **Evento `ev.kind === 'exit'` ignorado**: `ch.onmessage` solo procesaba `ev.kind === 'data'`, dejando `ptyId` activo sobre un proceso terminado, permitiendo escrituras/resizes posteriores y un segundo `pty.close` en `dispose()`. | `tests/terminalContext.test.ts`: `debe informar del fin de proceso con código (false == true)`. | Al recibir `ev.kind === 'exit'`, poner `ptyId = null`, escribir aviso explícito `[Proceso terminado]` (con código si viene numérico y finito en el evento), bloquear `pty.write`/`pty.resize` sobre `ptyId === null` y evitar doble `pty.close`. | `tests/terminalContext.test.ts` y `tests/terminalUiMontaje.test.ts` (`exit_ok`): buffer real de xterm muestra `Proceso terminado (código 42)`, 0 escrituras tras `exit` y 0 llamadas duplicadas a `pty_close`. |
| 3 | `UX-34` / `RF-16` | **Tema estático tras montaje**: `theme` solo se leía en `new Terminal(...)`; cambiar `data-theme` o `data-fil` en `document.documentElement` dejaba el terminal con los colores anteriores. | `tests/terminalContext.test.ts`: `debe registrar MutationObserver cuando está disponible (null == true)`. | Helper `readTheme()` con tokens CSS `--ink`, `--acc`, `--tint` (manteniendo `background: '#00000000'`) + `MutationObserver` sobre `document.documentElement` (`attributeFilter: ['data-theme', 'data-fil']`) protegido por `typeof MutationObserver !== 'undefined'` y desconectado en `dispose()`. | `tests/terminalContext.test.ts` (con y sin `MutationObserver`) y `tests/terminalUiMontaje.test.ts` (`theme_ok`): transición en vivo Claro (`rgb(28, 27, 25)`) → Noche (`rgb(230, 232, 227)`) → Negro intenso `codex` (`rgb(237, 237, 237)`) → `data-theme="amoled"` (`rgb(245, 245, 245)`) → Claro. |
| 4 | `RF-16` / `CA-10` | **Guardias de robustez ausentes**: `Number(ctx.session)` podía pasar `NaN` si la sesión con worktree no era numérica; cambios de tamaño durante `pty.open` no se resincronizaban al recibir `ptyId`; rechazos en `pty.write`/`pty.resize`/`pty.close` quedaban sin capturar. | `tests/terminalContext.test.ts`: `sesión no finita debe pasar null en lugar de NaN (NaN !== null)`. | Validación `parseSessionId(ctx)` con `Number.isFinite` y cadena no vacía; llamada inmediata a `doFit()` tras asignar `ptyId = opened`; envoltorio `swallow(...)` (`.catch(() => {})`) en `pty.write`, `pty.resize` y `pty.close`. | `tests/terminalContext.test.ts` y `tests/terminalUiMontaje.test.ts` (`resize_ok`): `pty_resize` refleja `cols`/`rows` reales de `FitAddon` al ampliar el contenedor (`640×320` → `960×480`). |

## Prueba real de montaje en Chromium headless

Archivo: `tests/terminalUiMontaje.test.ts` (reutilizando `runBrainMountHarness` de `tests/brainUiMontaje.harness.ts`, caché Vite aislada, `hmr: false`, sin `import` estáticos en `HARNESS_TSX`, `window.__TAURI_INTERNALS__` con `metadata` y `transformCallback`/`unregisterCallback` reales para `Channel<PtyEvent>` antes de los `import()` dinámicos).

Escenarios verificados sobre `@xterm/xterm` 6.0.0 + `@xterm/addon-fit` 0.11.0 reales:

1. **A→B→A con y sin worktree (`FE-02`)**: dos proyectos (`/p/alfa` sesión `7` con worktree `/wt/alfa-7`, `/p/beta` sesión `9` sin worktree) conservan su `host` y su `ptyId` sin cerrar ni mezclar I/O, y la entrada por `.xterm-helper-textarea` llega exclusivamente al PTY activo.
2. **Reactividad de tema en vivo (`UX-34` / `RF-16`)**: mutaciones en `data-fil` (`claro` → `noche` → `codex` → `claro`) y `data-theme` (`amoled`) actualizan el color renderizado en `.xterm-rows` de un terminal ya montado.
3. **Sincronización de tamaño (`RF-16`)**: tras abrir el PTY y agrandar `#term-stage` de `640×320` a `960×480`, `FitAddon` recalcula geometría y dispara `pty_resize` con `cols`/`rows` mayores.
4. **Cierre durante `pty.open` en vuelo (`CA-10`)**: `retain()` mientras `pty_open` sigue pendiente desmonta `.xterm` al instante, cierra el PTY tardío al resolver y no filtra eventos ni vuelve a montar el DOM.
5. **Fin de proceso (`ev.kind === 'exit'`)**: muestra `[Proceso terminado (código 42)]` en `.xterm-rows`, impide `pty_write` posteriores y evita un segundo `pty_close` al llamar `retain()`.

## Límites explícitos (N/V)

- **DEC-01 (elección de motor/renderer)**: **N/V / abierta**. No se decide motor ni se añade WebGL, Kitty Graphics ni Sixel (ver mediciones previas en `docs/validacion-v41/terminal-protocolos.md`).
- **PTY y shell nativos de Tauri (`portable-pty`)**: **N/V** en esta entrega; `tests/terminalUiMontaje.test.ts` usa un IPC controlado en Chromium headless para aislar y verificar el ciclo de vida frontend/TS.
- **WKWebView (macOS) y ConPTY / WebView2 (Windows)**: **N/V**; las pruebas de montaje corren en Chromium headless local.
- **Sesiones SSH reales**: **N/V**; fuera del alcance de esta validación.
