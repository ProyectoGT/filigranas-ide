# Validación v4.1 · Compositor plano multimodal (`UX-38`, `UX-43`, `CA-05`)

13 de diciembre de 2026 · macOS arm64 · base `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`. Refs #175 #176 #170.

## Alcance auditado y corregido

Archivo modificado en producción: `src/next3/ui/Composer.tsx` (sin cambios necesarios en `src/next3/data/composer.ts`, `src/next3/data/pure.ts` ni `src/next3/data/inserts.ts`, verificados como coherentes con el contrato).

1. **Carrera asíncrona en `insertFiles()` (`src/next3/ui/Composer.tsx`)**:
   - Captura `sid`, posición del cursor (`pos0`) y `baseParts` antes de `await real.readFiles(...)`.
   - Tras resolver la lectura, comprueba que el componente sigue montado (`mounted`) y que `a.sessionId() === sid`.
   - Si el usuario cambió de sesión durante la lectura, no inserta los adjuntos en la sesión nueva ni toca su foco; preserva los adjuntos leídos en `kept.set(sid, ...)` en su posición de cursor original para la sesión de origen. Si el componente se desmontó sin sesión real, revoca cualquier `blob:` URL creada.
2. **Carrera asíncrona en `submit()` y protección de `areas[0]` (`src/next3/ui/Composer.tsx`)**:
   - Si `ok === true` y `a.sessionId() !== sid`, ejecuta `kept.delete(sid)` pero no llama a `adoptDraft()` ni toca `areas[0]` de la sesión nueva.
   - Si `ok === false` y `a.sessionId() !== sid` (o desmontado), conserva `saved` (texto y adjuntos) en `kept.set(sid, saved)` y sincroniza el borrador de texto de la sesión original para evitar pérdidas.
   - Todos los accesos a `areas[0]?.style` y `focus()` en microtareas quedan protegidos frente a desmontaje o cambio de sesión.
3. **`remove(i)` con sincronización de borrador y limpieza de `blob:` URLs (`src/next3/ui/Composer.tsx`)**:
   - Al eliminar un adjunto, revoca su `preview` si es `blob:` (y revoca las `blob:` URLs no retenidas al desmontar el componente).
   - Invoca `syncDraft()` tras retirar el adjunto para que, al eliminar el último adjunto, `appState.drafts[sid]` refleje inmediatamente el texto restante en lugar de quedar obsoleto.
4. **Sugerencias `@`/`/` acotadas frente a cambios reactivos (`src/next3/ui/Composer.tsx`)**:
   - Acota el índice seleccionado (`selIdx` / `idx = Math.max(0, Math.min(sel(), l.length - 1))`) tanto en `key()` (`ArrowDown`, `ArrowUp`, `Enter`, `Tab`) como en `aria-selected`/clase `on`, evitando accesos fuera de rango cuando `items()` se encoge reactivamente.
   - `strip()` e `insertRef()` sincronizan el borrador (`syncDraft()`), y los comandos slash solo llaman a `adoptDraft()` cuando modifican `appState.drafts[sid]` (`/revisar`, `/resumir`), evitando que `/focus` o `/consola` reinyecten el texto del comando o pisen adjuntos.

## Evidencia rojo / verde

- **Rojo (antes de corregir `src/next3/ui/Composer.tsx`)**:
  - `node --experimental-strip-types --test tests/composerUx38Montaje.test.ts` falló en Chromium headless con:
    `FAIL [window_error]: TypeError: Cannot read properties of undefined (reading 'run') at key (src/next3/ui/Composer.tsx)` al encogerse `items()` reactivamente mientras `sel() === 4` y pulsar `Enter`.
- **Verde (tras aplicar las correcciones en `src/next3/ui/Composer.tsx`)**:
  - `node --experimental-strip-types --test tests/composerUx38Montaje.test.ts` pasó completo (`PASS`, 2.49 s) verificando los 5 bloques en Chromium headless sobre `Composer.tsx` + `createApp` + `RealBackend` + `appActions` e IPC Tauri controlado:
    1. Orden visual == payload: pegar imagen en cursor + soltar archivo en cursor → `session_send` recibe `MessageBlock[]` en orden exacto `text -> file -> text -> file -> text`.
    2. Sugerencias `@` (archivos, Brain, Spec) y `/` (comandos slash reales y navegación a herramientas): navegación con flechas, recorte reactivo sin desbordamiento, cierre con `Escape` y ejecución real con `Enter`/`Tab` (`/focus`, `/revisar`, `/brain`).
    3. `Enter` envía; `Shift+Enter` no envía, permite salto de línea y el textarea crece hasta el tope exacto de `200 px`.
    4. Resiliencia sin pérdida: fallo de envío conserva texto y adjuntos intercalados; `remove()` del último adjunto sincroniza `appState.drafts[sid]` y revoca `blob:` URLs en retirada/desmontaje; cambio `A -> B -> A` conserva borradores y adjuntos; carreras en vuelo de `readFiles()` y `submit()` (éxito y fallo) al cambiar `A -> B` no pierden adjuntos de `A` ni corrompen `B`.
    5. Cola en streaming: adjuntar/enviar archivos en streaming avisa y preserva el adjunto sin pérdida; texto en streaming entra a la cola editable (editar, reordenar, cancelar).

## Comprobaciones ejecutadas

| Comprobación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto |
| `pnpm build` (`tsc --noEmit && vite build`) | Correcto (sin errores) |
| `node --experimental-strip-types --test tests/composerUx38Montaje.test.ts` | 1/1 pasa en Chromium headless (caché Vite aislada, `hmr: false`) |
| `node --experimental-strip-types --test tests/composerAttachments.test.ts tests/composerInserciones.test.ts tests/composerRefs.test.ts` | 18/18 pasan |
| `pnpm test` (incluyendo `tests/composerUx38Montaje.test.ts`, `tests/composerAttachments.test.ts`, `tests/composerInserciones.test.ts`, `tests/composerRefs.test.ts` y `tests/opencodeUi.test.ts`) | 279 pasan, 0 fallan, 1 omitida preexistente |

## Límites explícitos (N/V)

- **Pegar / arrastrar nativo en WKWebView (macOS)**: no verificado en la ventana nativa Tauri/WKWebView; las pruebas montan `Composer.tsx` en Chromium headless mediante eventos DOM (`paste`, `drop`, `input[type="file"]`) con `DataTransfer` y `File` sintéticos.
- **Selector de archivos real del sistema operativo y ficheros reales en disco**: no ejercitados contra el diálogo nativo de macOS ni contra IPC Rust/FS real (el backend Tauri se controla mediante `__TAURI_INTERNALS__.invoke`).
- **Compilación Rust / `.app`**: fuera de alcance por restricción del encargo (100 % frontend/TS; `src-tauri/` sin tocar).
