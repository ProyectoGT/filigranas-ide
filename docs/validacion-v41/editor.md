# Validación v4.1 — Guardado seguro del editor (RF-17, CA-02/03/04; #171, #172)

Fecha: 12 de diciembre de 2026 · Rama `sesion/v41-editor` · Base `origin/main` `8026266a245525735a9291bdc6c6935be668f342`.
Modelo efectivo: GLM-5.3 (proveedor `opencode-go/glm-5.3`); sin esfuerzo ajustable documentado. Ejecutado por un trabajador Orca en su worktree.
Herramientas: pnpm 11.13.1 · Node 26 · rustc/cargo del equipo (pruebas `files` del backend).

## Qué se revalida

El guardado seguro del editor recuperado en main (FE-03, PR #181, registro en [docs/recuperacion/REGISTRO.md](../recuperacion/REGISTRO.md)): el flujo real de los handlers con el editor y los borradores reales, cubriendo buffer sucio + cambio externo, «Guardar» y «Guardar y cerrar», reapertura de borrador, A/B/A y guardado asíncrono.

Nota de estructura: la vista de archivos/editor de main es `RealArchivos` en `src/next3/views/Simple.tsx`; `src/next3/views/Tools.tsx` no contiene hoy ninguna función `Files`. Ninguna de las dos hizo falta tocar: la corrección y las pruebas viven en la reserva (`src/next3/ui/editor.ts`, `src/drafts.ts`, `tests/`).

## Cómo se ejecuta el flujo real

`tests/editor-guardado.test.ts` lanza `tests/editor-guardado.harness.mjs`, que **monta los componentes reales** (`Archivos`/`RealArchivos` de Simple.tsx y `CloseGuard` de WindowChrome.tsx) con Solid sobre un DOM mínimo, compilados al vuelo con el mismo `babel-preset-solid` que usa la app. Nada se replica: el store real (`appActions.openFileInEditor`/`saveOpenFile` con `safeIpc`), el contrato IPC real (`api.readText`/`api.writeText` → `invoke('write_text', { path, content, session, previous })`), el editor real (`src/next3/ui/editor.ts`) y los borradores reales (`src/drafts.ts`) ejecutan su propio código. Lo controlado: el `invoke` de Tauri implementa la semántica de `write_text` de `src-tauri/src/files.rs` (rechaza si el disco no es la base ni lo que se guarda; acepta reescribir lo mismo) y permite sostener el roundtrip del guardado en vuelo para el caso asíncrono. Monaco no carga: el editor real usa su propio reemplazo de textarea, que edita con los mismos borradores. Los escenarios se conducen como el usuario: ⌘S en el textarea real, botones reales («Guardar y cerrar», «Descartar», «Conservar borrador», «Cancelar», «Descartar» de la vista) y avisos reales comprobados en el DOM renderizado.

## Resultado por escenario (arnés real, 11 casos)

| Escenario | Estado |
|---|---|
| Buffer sucio + cambio externo → «Guardar» (⌘S real) | Correcto: el backend rechaza, nada se pisa, buffer/base/borrador conservados, toast real |
| Buffer sucio + cambio externo → «Guardar y cerrar» real | Correcto: falla solo el conflictivo, la ventana no cierra (`close_confirmed` 0), error visible en el diálogo, «Conservar borrador» persiste |
| «Guardar y cerrar» con lote mixto | Correcto: el sano se guarda y retira su borrador; el conflictivo se conserva |
| «Guardar» sin conflicto | Correcto: limpia, retira el borrador, toast «Archivo guardado», reapertura sin aviso |
| Reapertura de borrador tras reinicio | Correcto: aviso de conflicto en el DOM, base del borrador, «Guardar» rechaza, «Descartar» real vuelve al disco |
| A/B/A con cambio externo | Correcto: aviso de conflicto, buffers y bases separados, sin decisión no se sobrescribe |
| A/B/A sin cambio externo | Correcto: sin conflicto falso, y «Guardar y cerrar» guarda ambos con su base y cierra |
| **Escribir durante el guardado asíncrono** | **Defecto reproducido (rojo) y corregido** |
| Respuesta tardía tras cambiar de archivo | Correcto en datos (ver «Fuera de la reserva»): el editor no pierde nada y el cierre posterior completa A de forma idempotente |
| **Doble guardado asíncrono** | **Defecto reproducido (rojo) y corregido**; el segundo rechaza con la precondición y el reintento completa |
| «Descartar» del cierre real | Correcto: `close_confirmed`, sin pendientes ni borrador persistido; tras reinicio nada reaparece |

Hallazgo de flujo real, sin defecto: reabrir el archivo ya abierto (misma ruta) no vuelve a leer el disco — el efecto de reapertura reacciona al cambio de ruta, no al clic repetido. El conflicto externo se descubre al guardar (precondición), al volver de otro archivo (A/B/A) o al arrancar con borrador; no existe lectura automática en vivo.

## Defecto reproducido y corrección mínima

`saved(path, text)` en `src/next3/ui/editor.ts` sustituía el buffer vivo por la copia enviada a disco y retiraba el borrador siempre. Con el guardado en vuelo (el `await` de `saveOpenFile`), lo tecleado durante la espera quedaba fuera del estado del editor: `dirty` pasaba a falso, el borrador se eliminaba y al navegar A→B→A el modelo de Monaco se reseteaba a la copia vieja (`model()` reajusta el modelo a `content()`), perdiendo lo visible al cerrar. El caso doble (dos ⌘S con edición en medio) dejaba además bloqueado el reintento.

La corrección (único cambio de código del encargo) hace lo que ya hacía `saveAll` al cerrar: la base pasa a lo guardado, y el borrador solo se retira si el buffer no cambió durante el vuelo; si cambió, queda sucio sobre la base nueva y se reprograma la persistencia. **Rojo→verde con los handlers reales**: sobre `editor.ts` de la base `8026266` el arnés falla (`'editado' !== 'editado y más'`, y el doble guardado no completa); con la corrección, 11/11.

## Comprobaciones (worktree `sesion/v41-editor`, árbol con el cambio)

| Comprobación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto |
| `pnpm build` (tsc --noEmit + vite) | Correcto |
| `pnpm test` | 227 pruebas: 226 correctas, 0 fallos, 1 omitida preexistente (Browser QA con puerta de entorno) |
| `node --conditions=browser --experimental-strip-types tests/editor-guardado.harness.mjs` | 11/11 escenarios reales; con `editor.ts` de la base, el guardado asíncrono en rojo |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml files::` | 7 correctas, 0 fallos (precondición, temporales privados, limpieza en fallo, SHA versionado) |

Las pruebas de la PR previa del editor (réplicas con anclaje por texto fuente) se retiraron a petición del coordinador: una réplica puede pasar aunque el código real falle. La suite FE-03 (`tests/editor-conflicto.test.ts`) de PR #181 no se toca.

## Backend (`files.rs`, solo lectura en este encargo)

No requiere cambios para estos escenarios: la precondición (`current != previous && current != content`), la escritura atómica por temporal privado y el rechazo sin pisar están cubiertos por sus pruebas y son la base de la seguridad del flujo. Observación residual no bloqueante: entre la comprobación y el `rename` de `write_file_checked` queda una ventana ínfima en la que un escritor externo puede quedar pisado; cerrarla exige mecanismos del sistema de archivos fuera del alcance y de la reserva.

## Fuera de la reserva (informado al coordinador, sin cambio)

- `appActions.saveOpenFile` (`src/app/store.ts`) reescribe la entrada abierta al resolver: si el usuario cambia de archivo durante el guardado, `{ ...current }` ya es la entrada de B y la ruta de B queda con el contenido guardado de A (reproducido en el arnés: `openFile.path === B` con `content === 'a1'`). El guard de Simple rechaza la respuesta tardía y el editor no pierde datos, pero es un defecto de identidad (CA-02) en un store compartido que pide decisión.
- `REGISTRO.md` no se ha tocado (fuera de reserva): este documento le sirve de evidencia para FE-03/RF-17 si se decide anotarlo.

## Pendiente

- Recorrido nativo de producto (#172): esta validación es controlada (componentes reales sobre DOM mínimo e invoke controlado); no sustituye al editor nativo con Monaco cargado ni al cierre real de la ventana.
- Sigue sin existir la acción «Sobrescribir»: el contrato exige decisión del usuario y hoy la decisión disponible es conservar el borrador o descartarlo (coherente con RF-17; confirmar si se quiere otra opción).
