# Validación v4.1: Chat y MessageView (UX-37 · UX-43 · CA-05)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-messageview-ux37`
- **Issues de referencia:** Refs #175 #176 #170
- **Modelo y esfuerzo efectivos:** Gemini 4 Neon (Medium)

## 1. Contraste con el contrato (`UX-37`, `UX-43`, `CA-05`)

| Criterio | Estado antes | Resultado |
|---|---|---|
| UX-37. Acciones discretas de conversación (copiar mensaje, copiar bloque de código, reintentar discreto) | `MessageView.tsx` no ofrecía copiar mensaje, ni copiar por bloque de código, ni prop opcional `onRetry?`. | **Corregido** en `MessageView.tsx` + `MessageView.css` con estado accesible (`data-copy-state`, `aria-label`, `role="status" aria-live="polite"`) y fallback seguro a `document.execCommand('copy')` si falla `navigator.clipboard`. `onRetry?` solo se renderiza si se pasa. |
| UX-37. Razonamiento plegable disponible sin inventar razonamiento | No existía bloque plegable de razonamiento. | **Corregido** mediante prop opcional `reasoning?: string` en `MessageView` sin tocar `types.ts`. Si falta o solo contiene espacios, no se renderiza ningún bloque. |
| UX-37 / UX-43. Actividad de herramientas plegable accesible, enlaces externos seguros y permisos | `Tools` tenía `aria-expanded`, pero sin `type="button"`, `aria-controls`, `aria-hidden` ni cierre con `Escape`, y las herramientas fallidas sin `detail` dependían solo del color. | **Corregido** manteniendo clases y props existentes, añadiendo `aria-controls`, `aria-hidden`, cierre con `Escape` y texto semántico (`falló` / `en curso`). Enlaces `a[data-externo]` y flujo de permisos preservados. |
| UX-37. Streaming y código legibles, escapado HTML/XSS y resize sin cortar ni desbordar | `Markdown` usaba `htmlDePartes(partesDeMarkdown(p.text))` en un único `innerHTML`; los bloques de código carecían de cabecera/copia y faltaban reglas de contención propias para anchos estrechos. | **Corregido**: renderizado por partes con `<Index>` y componente `CodeBlock` (texto inerte en `<code>`), scroll horizontal propio en `.mv-code-pre` y contención verificada a 320 px, 680 px y 1200 px. |
| Auditoría de `src/nucleo/markdown.ts` | Escapa `&`, `<`, `>`, `"` en `esc()`, bloquea protocolos no `http:`/`https:` en `enlaceExterno()` y mantiene HTML inerte en todos los prefijos de streaming (`tests/markdown.test.ts`). | **Sin defectos reales** de escapado o bloques de código; archivo no modificado. |

## 2. Cambios aplicados

- `src/next3/ui/MessageView.tsx`
  - Conserva al 100 % las props existentes de `MessageView`, `FileTile` y `Rich`.
  - Añade props opcionales `reasoning?: string` y `onRetry?: (m: Message) => void` en `MessageViewProps`.
  - Añade `copyToClipboard` con fallback seguro a `textarea` temporal + `document.execCommand('copy')` y restauración de foco; si ambos fallan, expone estado accesible `error` («No se pudo copiar») sin rechazos no capturados.
  - Renderiza partes de `partesDeMarkdown` con `<Index>` y un `CodeBlock` con etiqueta de lenguaje/nombre, botón discreto de copia y texto decodificado pintado como nodo de texto inerte (sin `innerHTML` en código).
  - Añade `Reasoning` plegable opcional (`aria-expanded`, `aria-controls`, `aria-hidden`, cierre por `Escape`), oculto por completo cuando no llega texto real.
  - Mejora accesibilidad y semántica de `Tools` (`type="button"`, `aria-controls`, `aria-hidden`, `Escape`, `data-status` y texto de estado `falló`/`en curso`).
  - Oculta `.mv-actions` mientras `streaming` está activo y en mensajes de usuario (`role === 'user'`).
- `src/next3/ui/MessageView.css`
  - Hoja de estilos propia importada por `MessageView.tsx` sin tocar `src/next3/styles.css`.
  - Contención horizontal (`max-width: 100%; min-width: 0; overflow-wrap: anywhere`), scroll horizontal propio en `.mv-code-pre` y `.md-table`, estilos discretos de `.mv-actions`/`.mv-act`, estilos de `.mv-reasoning` y soporte `@media (prefers-reduced-motion: reduce)`.

No se tocaron `src/next3/types.ts`, `src/next3/styles.css`, `src/next3/views/Workspace.tsx`, `src/next3/views/Desk.tsx`, `src/next3/ui/Composer.tsx`, `src/app/`, `src/next3/store.ts`, `src-tauri/`, `scripts/` ni `src/nucleo/markdown.ts`.

## 3. Pruebas y evidencia

### Montaje real en Chromium headless (`tests/messageViewUx37Montaje.test.ts`)

Reutiliza `runBrainMountHarness` (`tests/brainUiMontaje.harness.ts`) con caché Vite temporal aislada y `hmr: false`. Monta `MessageView.tsx` real con `styles.css`, `after.css` y `MessageView.css` y verifica:

1. **Sin razonamiento inventado:** mensajes sin `reasoning` o con `reasoning="   "` no renderizan `[data-reasoning]`; mensajes de usuario no renderizan `.mv-actions`; sin `onRetry` no existe `[data-action="retry"]`.
2. **Streaming y seguridad XSS:** prefijos incrementales con `<script>`, `<img onerror>`, `javascript:` y `<svg onload>` en bloque de código mantienen `window.__xss === undefined`, sin nodos HTML peligrosos; `.caret` visible y acciones ocultas durante `streaming`, revelándose al finalizar.
3. **Razonamiento plegable real:** inicia plegado (`aria-expanded="false"`, `aria-hidden="true"`), despliega texto inerte al hacer clic y se pliega con `Escape`.
4. **Herramientas, enlaces externos y permisos:** `Tools` abre/cierra con `aria-expanded`/`aria-controls`/`Escape` y expone texto semántico para herramientas fallidas; `a[data-externo]` invoca `open_external` por IPC Tauri controlado; `onPermission` recibe `(true, 'session')` y actualiza a `Permitido`.
5. **Copia y reintento:** copiar mensaje con `navigator.clipboard.writeText`, fallback automático a `document.execCommand('copy')` al copiar bloque de código cuando `navigator.clipboard` rechaza, estado accesible `error` cuando ambos fallan sin `unhandledrejection`, y disparo de `onRetry(m)`.
6. **Resize (320 px, 680 px, 1200 px):** el `<article class="msg">`, `.mv-code` y `.mv-code-pre` no desbordan el contenedor ni se cortan verticalmente, y el código largo conserva scroll horizontal propio (`pre.scrollWidth > pre.clientWidth`) en 320 px y 680 px.

### Comandos ejecutados

```sh
pnpm install --frozen-lockfile
pnpm build
node --experimental-strip-types --test tests/messageViewUx37Montaje.test.ts tests/markdown.test.ts tests/streamPaint.test.ts
pnpm test
```

Resultados observados en macOS el 2026-12-13:
- `pnpm install --frozen-lockfile`: correcto (`Already up to date`).
- `pnpm build`: correcto (`tsc --noEmit && vite build`, sin errores).
- Pruebas dirigidas (`messageViewUx37Montaje.test.ts`, `markdown.test.ts`, `streamPaint.test.ts`): **7/7 superadas**, 0 fallidas, 0 omitidas.
- Suite completa `pnpm test`: **280 pruebas — 279 superadas, 0 fallidas, 1 omitida** (la prueba omitida es preexistente y ajena a este cambio: `real Chromium: detect, correct and reverify a local application...`).

## 4. Límites explícitos (N/V)

1. **Cableado de razonamiento real (N/V — pendiente tras #222):** el transporte y modelado de `reasoning` desde `sessionProtocol` / `src/next3/types.ts` / `Workspace.tsx` queda fuera de esta reserva. `MessageView` ya acepta `reasoning?: string` y garantiza no mostrar ni inventar ningún bloque mientras no exista texto real.
2. **Cableado de `onRetry` desde `Workspace.tsx` (N/V):** `Workspace.tsx` y `store.ts` quedaron fuera de esta reserva; el botón discreto `Reintentar` permanece oculto hasta que la vista pase la prop `onRetry`.
3. **Captura y comparación visual en ventana nativa (N/V):** la validación visual/interactiva se ejecutó en Chromium headless mediante `runBrainMountHarness`, no en WKWebView (macOS) ni WebView2 (Windows). Queda pendiente la verificación en ventana nativa.
