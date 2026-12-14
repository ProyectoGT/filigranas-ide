# Validación v4.1 · Retiro de Observar (RF-10, CA-12), Archivo de proyectos (RF-02, CA-02, CA-04) y Modo Focus (UX-40)

- **Fecha:** 2026-12-14
- **Base obligatoria:** `origin/main` @ `d0e5d9f84767b3e0c026daafdff7fac34ee450c2`
- **Rama:** `BilalGates/v41-observar-rf10-rf02-ux40`
- **Refs:** `#172` `#175` `#176` `#170` (no cierra issues)
- **Modelo y esfuerzo efectivos:** Gemini 4 Neon (Medium) (`antigravity`, `--model gemini-4-neon`, `--effort medium`)
- **Alcance:** retirada definitiva de la pantalla `Observar` con 100 % de paridad real trasladada a `Pulso` y `Ajustes > Jev`, acción visible y no destructiva de archivar/restaurar proyectos en `Sidebar.tsx`, verificación real del modo `Focus` en Chromium headless y preservación de la norma del semáforo macOS (`48 pt` / `78 px`).

## 1. Matriz de paridad de `Observar` (`RF-10`, `CA-12`)

`src/next3/views/Observar.tsx` y el export de demostración `Observar` en `src/next3/views/Simple.tsx` se han retirado por completo. `Desk.tsx` y `Palette.tsx` ya no registran `'observar'` en `TOOLS`; si un estado heredado solicita `'observar'`, `Desk.tsx` resuelve de forma segura hacia `'ajustes'` sin tocar `src/next3/types.ts` ni `src/next3/store.ts`.

| Capacidad previa en `ObservarReal` | Nueva ubicación canónica | Contratos reutilizados (sin cambios H3/H4) | Verificación |
|---|---|---|---|
| **Pulso (atención, permisos, aprobaciones H4, actividad en marcha)** | `src/next3/views/Pulso.tsx` (sobre Ajustes en `Sidebar.tsx`) y `Ajustes > Jev` en `src/next3/views/Tools.tsx` | `a.attention()`, `pendingAttention()`, `appState.permissionsBySession`, `appActions.respondPermission`, `controlActions.open` | `tests/pulso.test.ts` (7/7) + `tests/observarRetiroFocusArchivarMontaje.test.ts` |
| **Detener todo (`halt`)** | `Pulso.tsx` (`[data-pulso-halt]`) y `Ajustes > Jev` en `Tools.tsx` | `appState.halt`, `appActions.toggleHalt()` | Chromium headless (`observarRetiroFocusArchivarMontaje.test.ts`) |
| **Pausa global de automatizaciones** | `Pulso.tsx` (`[data-pulso-pause]`) y `Ajustes > Jev` en `Tools.tsx` | `globallyPaused()`, `controlActions.togglePause(appState.activeProject)` | `tests/controlUi.test.ts` (invariante sin pausa solo-UI) + `tests/ca12Retiradas.test.ts` |
| **Equipo (entorno, sandboxes `sbx`, autonomía Jev, proveedores, en marcha y Zona EQUIPO)** | `Ajustes > Jev` (`JevOrquestacionProyecto` en `src/next3/views/Tools.tsx`) | `appState.nativeRuntime`, `appState.h3Supervision`, `appState.providersHealth`, `EXECUTION_PROVIDERS`, `buildConsoleEquipoZone` | Chromium headless (`[data-console-zone="equipo"]`) + `tests/ca12Retiradas.test.ts` |
| **Jev (modo `off`/`sombra`/`on`, congelar/descongelar T1, olvidar con doble confirmación, fijaciones activas, política del objetivo, decisiones recientes, Control H4)** | `Ajustes > Jev` (`JevOrquestacionProyecto` en `src/next3/views/Tools.tsx`, sustituyendo `"Abrir en Observar"`) | `jevMando.estado`, `fijarModo`, `congelarAprendizaje`, `olvidarAprendizaje`, `listarFijaciones`, `levantarFijacion`, `appActions.setObjectivePolicy`, `controlActions.open` | Chromium headless (`jev_orquestacion_fijar` invocado con `sombra`) |
| **Sesiones del proyecto (abrir, pausar y traspasar motor)** | `Ajustes > Jev` (`JevOrquestacionProyecto` en `src/next3/views/Tools.tsx`) | `a.openSession`, `appActions.pauseSession`, `appActions.handoffSession` | Montaje real + build TypeScript |
| **Estado heredado `'observar'`** | `Desk.tsx` (`t()` y `createEffect` migran `'observar'` → `'ajustes'`) | Sin cambios en `src/next3/types.ts` ni `src/next3/store.ts` | Chromium headless (`app.openTool('observar')` → `.sheet-ajustes.shown`) |

Comprobación de ausencia de consumidores:
- `rg -n "Observar" src/` no devuelve ningún consumidor de la pantalla retirada (únicamente la etiqueta del modo sombra `'Observar'` en `src/next3/views/Cuentas.tsx:503,506` y el comentario histórico de CSS en `src/next3/patches/after.css:25`).
- `tests/controlUi.test.ts:334` actualizado (bajo ampliación autorizada de reserva) para auditar `src/next3/views/Pulso.tsx` y `src/next3/views/Tools.tsx` en lugar del archivo eliminado `Observar.tsx`, conservando intacta la aserción `/autoPaused|toggleAutoPaused/i`.

## 2. Archivar y restaurar proyectos visible (`RF-02`, `CA-02`, `CA-04`)

- En `src/next3/views/Sidebar.tsx`, cada fila de proyecto expone un botón accesible visible (`data-archive-project`, `aria-label="Archivar proyecto <nombre>"`, `title="Archivar proyecto (no borra archivos del disco)"`).
- Al archivar en modo real se invoca el IPC existente `api.setArchived(path, true)` (`set_archived`) sin tocar `src/ipc.ts`, se espera confirmación antes de anunciar éxito y se recarga el workspace (`appActions.loadWorkspace()`). Si se archiva el proyecto activo, cambia al siguiente proyecto no archivado; si se archiva un proyecto inactivo (B mientras A está activo), A y su sesión abierta permanecen intactos.
- Los proyectos archivados se muestran en la sección plegable `Proyectos archivados · N` (`[data-archived-projects="true"]`) con botón de restauración (`[data-restore-project]`), que invoca `api.setArchived(path, false)` y devuelve el proyecto a la lista activa sin borrar archivos del disco ni mezclar sesiones en recorridos `A → B → A`.

## 3. Modo Focus y cabecera macOS (`UX-40`)

- Verificado en Chromium headless (`tests/observarRetiroFocusArchivarMontaje.test.ts`): activar `Focus` desde el botón de cabecera oculta la barra lateral (`!document.querySelector('aside.side')`) y oculta el panel secundario de herramienta (`getComputedStyle(.sheet-slot).display === 'none'`).
- Salir de `Focus` con `Escape` restaura exactamente `.desk.pair`, `aside.side`, `app.sideOpen() === true` y la herramienta previa (`flow`).
- La norma obligatoria del semáforo macOS (`48 pt` / `78 px` de reserva, sin solapes ni controles ocultos) queda verificada en verde con `tests/quickRunCabecera.test.ts`.

## 4. Evidencia rojo → verde ante fallo inducido

Para confirmar que la prueba de montaje en Chromium detecta regresiones reales y no produce falsos positivos:

1. **Fallo inducido (rojo):** se retiró temporalmente `&& !a.focus()` de la condición de montaje de `<Sidebar>` en `src/next3/views/Desk.tsx`.
   - Comando: `node --experimental-strip-types --test tests/observarRetiroFocusArchivarMontaje.test.ts`
   - Resultado: **exit code 1** — `FAIL: Error: Timeout: Focus oculta sidebar` (`1 fail, 0 pass`).
2. **Reversión (verde):** se restauró `&& !a.focus()` en `src/next3/views/Desk.tsx` y se reejecutó la batería dirigida.
   - Resultado: **exit code 0** — `PASS` en `tests/observarRetiroFocusArchivarMontaje.test.ts` (`16 pass, 0 fail, 0 skipped`).

## 5. Comandos ejecutados y conteos

| Comando | Resultado | Detalle |
|---|---|---|
| `pnpm install --frozen-lockfile` | OK (exit 0) | Lockfile intacto (`Already up to date`) |
| `pnpm build` | OK (exit 0) | `tsc --noEmit && vite build` sin errores (`✓ built in 1.79s`), cero chunks `mock-*.js` en `dist/` |
| `node --experimental-strip-types --test tests/observarRetiroFocusArchivarMontaje.test.ts tests/ca12Retiradas.test.ts tests/pulso.test.ts tests/quickRunCabecera.test.ts` | OK (exit 0) | `16 tests · 16 pass · 0 fail · 0 skipped` |
| `pnpm test` | OK (exit 0) | `376 tests · 375 pass · 0 fail · 1 skipped` (skip opt-in preexistente en `tests/browserQa.test.ts`: `real Chromium: detect, correct and reverify a local application; capture glove and network errors`; cero skips nuevos) |

## 6. Límites (N/V)

- **Ventana nativa macOS (WKWebView / Tauri runtime):** **N/V** en esta entrega; la verificación se ejecutó en Chromium headless con bridge `__TAURI_INTERNALS__` controlado y build de producción, sin compilar ni reemplazar la instalación `.app` de macOS.
- **Persistencia real en SQLite / disco de `set_archived` y `jev_orquestacion_*`:** **N/V** frente al binario Rust en esta tarea (se verificaron los contratos IPC exactos sin modificar `src-tauri/` ni `src/ipc.ts`).
