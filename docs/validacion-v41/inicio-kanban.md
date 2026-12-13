# Validación v4.1: Inicio Kanban (RF-01 · UX-36 · UX-43 · CA-02)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `832adfd`, que contiene la base exigida `f70e954`
- **Rama:** `BilalGates/v41-inicio-kanban`
- **Issues de referencia:** Refs #172 #175 #170
- **Modelo y esfuerzo efectivos:** Claude Opus 5.5 (`claude-opus-5-5`), esfuerzo Medium

## 1. Contraste con el contrato

| Criterio | Estado antes | Resultado |
|---|---|---|
| RF-01. Cuatro columnas proyectadas del runtime, sin gestor paralelo | `buildKanban` proyecta `w.sessions` (proyecto activo), `recent_sessions` (resto) y los avisos. No guarda tareas propias. | Correcto, sin cambios. |
| RF-01. Cambio real de estado sin recargar | Las memos de `Home.tsx` dependen del store. El proyecto activo se refresca con los eventos de sesión. Los demás proyectos dependen de `loadHome` (sondeo de 30 s en `events.ts` y al montar Inicio). | Correcto. Ver límite 2. |
| RF-01 / UX-36. Filtrar por proyecto, estado y búsqueda | Había filtros de proyecto, agente y estado. **Faltaba la búsqueda.** | **Corregido.** |
| UX-36 / UX-43. Error, pausa y permiso distinguibles en Atención | El texto variaba según el caso. Permiso y pausa usaban el mismo indicador (`mark-waiting`) y el mismo color. Algunos motivos no decían de qué tipo eran: «En espera», «La última ejecución falló» o «Propuesta para Brain». | **Corregido.** |
| RF-01 / CA-02. La tarjeta abre la sesión propietaria en su proyecto | `open()` pasa `c.projectId` como dueño a `openSession`, que selecciona el proyecto antes de abrir la sesión. | Correcto, sin cambios. Comprobado en el montaje A→B→A. |
| UX-36. No perder el layout al filtrar | Las cuatro columnas se mantienen siempre, con «Sin sesiones» cuando una queda vacía. | Correcto, sin cambios. Comprobado en el montaje. |

## 2. Corrección mínima aplicada

- `src/next3/data/homeKanban.ts`
  - `KanbanFilters.query`: búsqueda sin distinguir acentos ni mayúsculas. Busca en el título, el detalle, el motivo, el agente y la carpeta del proyecto dueño. Se combina con los demás filtros.
  - `attentionText(card)`: el motivo visible lleva su tipo escrito («Error · …», «Pausa · …», «Revisión · …»). Si el motivo ya lo dice, no se repite: «Espera tu permiso», «Pausada» o «Error en el último envío».
- `src/next3/views/Home.tsx`
  - Añade el campo «Buscar sesiones» en la barra de filtros.
  - La columna Atención muestra `attentionText` en lugar del motivo sin tipo.
  - Indicador de pausa con estado `blocked`, separado del permiso (`waiting`) y del error (`error`). Su `aria-label` también es distinto.
  - Atributos `data-session`, `data-project` y `data-attention` en cada tarjeta.

No se tocaron el store, el IPC, los mocks, `src-tauri/` ni otras vistas.

## 3. Pruebas

### Unitarias (`tests/homeKanban.test.ts`, 7 casos)

Cubren el mapeo de estados a columnas, la deduplicación entre sesiones canónicas y recientes, los avisos sin sesión y los filtros. Los dos casos nuevos son:

- búsqueda por título, motivo y proyecto, sin distinguir acentos;
- texto de atención por tipo, sin repeticiones.

### Montaje real en Chromium (`tests/homeKanbanMontaje.test.ts`)

Reutiliza `tests/brainUiMontaje.harness.ts`: Vite con caché temporal aislada, sin `optimizeDeps` y con Chromium headless del runtime. La prueba monta `Home.tsx` real con `createApp` y `RealBackend`. `appActions.loadWorkspace` carga dos proyectos (`/p/alfa` y `/p/beta`) con seis sesiones sobre un IPC Tauri simulado. Comprueba lo siguiente:

1. **Columnas iniciales:**
   - A·1 está en ejecución, A·2 pendiente y A·3 completada.
   - B·11 está en ejecución. B·12 está en Atención por pausa y B·13 por error.
   - Hay seis tarjetas, sin duplicados entre sesiones canónicas y recientes. Cada una conserva su proyecto y lo nombra.
2. **Cambios en vivo sin volver a montar** (la raíz `.hv` sigue siendo el mismo nodo). Cada cambio usa la misma acción que usan los eventos del núcleo:
   - `setSendError('2')` pasa A·2 a Atención como error.
   - `addPendingPermission` sobre A·1 la pasa a Atención como permiso.
   - `refreshSessions` (`sessions-changed`) devuelve A·3 a En ejecución.
   - `loadHome` (sondeo) mueve B·11 a Completado.
3. **Distinción en Atención:**
   - Error, permiso y pausa tienen cada uno su `data-attention`, su motivo de texto y la `aria-label` de su indicador (`error`, `waiting` o `blocked`).
   - Los tres motivos son distintos entre sí.
4. **Filtros:**
   - Proyecto B: solo 11, 12 y 13. Al añadir el estado Atención: 12 y 13.
   - Siguen montadas las cuatro columnas y el ancho del tablero no cambia.
   - Búsqueda: «login» → 2 y «beta» → 12, 13. Al limpiar los filtros vuelven las seis tarjetas.
5. **Apertura de la sesión dueña:**
   - Clic en B·12 con A activo: `activeProject`, `projectId` y `sessionId` pasan a B y 12, y el mundo solo contiene sesiones de B.
   - Clic en A·2: se vuelve a A y a la sesión 2, y el mundo solo contiene sesiones de A.

**Mutaciones comprobadas:** la prueba falla si `open()` no pasa el proyecto dueño. Falla con «Timeout: abre B·12 en B (/p/alfa / /p/alfa / 1)». También falla si la pausa vuelve a usar el indicador del permiso: «B·12 pausa: Pausada / waiting».

### Comandos reproducibles

```sh
pnpm install --frozen-lockfile
pnpm build
node --experimental-strip-types --test tests/homeKanban.test.ts tests/homeKanbanMontaje.test.ts
pnpm test
```

Resultado en macOS el 2026-12-13: `install` y `build` terminaron correctamente. `pnpm test` dio 259 pruebas: 258 superadas, 0 fallidas y 1 omitida. La omitida es preexistente y ajena a este cambio: «real Chromium: detect, correct and reverify…».

## 4. Límites y pendientes

1. **Ventana nativa:** queda pendiente comparar en la ventana nativa con el mockup `Filigranas-v4-mockup.html`, con la norma macOS de 48 pt. El montaje usa Chromium headless, no WKWebView. El campo de búsqueda usa estilos en línea copiados de los `select` de la barra porque `styles.css` quedaba fuera de la reserva. Conviene llevarlos a `.hv-filterbar input` en una pasada de estilos.
2. **Otros proyectos en vivo:** las sesiones de proyectos inactivos se refrescan con `loadHome`, que lanza el sondeo de 30 s de `events.ts` y el montaje de Inicio. No se refrescan con cada evento `sessions-changed`. Hacerlo inmediato exige tocar `src/app/events.ts` o `src/app/store.ts`, que estaban fuera de la reserva.
3. **Pausa del proyecto activo:** `buildWorld` (`real.ts`) no traduce `Session.paused` a un estado. Una sesión pausada del proyecto activo aparece como pendiente si su `status` no es `en_espera`. Las de otros proyectos sí salen como pausa por `recent_sessions.paused`. Para corregirlo hay que tocar `real.ts`, también fuera de la reserva.
