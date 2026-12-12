# Validación v4.1 — Guardado seguro del editor (RF-17, CA-02/03/04; #171, #172)

Fecha: 12 de diciembre de 2026 · Rama `sesion/v41-editor` · Base `origin/main` `8026266a245525735a9291bdc6c6935be668f342`.
Modelo efectivo: GLM-5.3 (proveedor `opencode-go/glm-5.3`); sin esfuerzo ajustable documentado. Ejecutado por un trabajador Orca en su worktree.
Herramientas: pnpm 11.13.1 · Node 26 · rustc/cargo del equipo (pruebas `files` del backend).

## Qué se revalida

El guardado seguro del editor recuperado en main (FE-03, PR #181, registro en [docs/recuperacion/REGISTRO.md](../recuperacion/REGISTRO.md)): el flujo real de los handlers de Simple.tsx («Guardar», «Descartar»), WindowChrome.tsx («Guardar y cerrar», «Descartar», «Conservar borrador»), `openFileInEditor` con su efecto de reapertura y la precondición de `write_text` en `src-tauri/src/files.rs`. Los escenarios pedidos: buffer sucio + cambio externo, «Guardar» y «Guardar y cerrar», reapertura de borrador, A/B/A y guardado asíncrono.

Nota de estructura: la vista de archivos/editor de main es `RealArchivos` en `src/next3/views/Simple.tsx`; `src/next3/views/Tools.tsx` no contiene hoy ninguna función `Files`. Ninguna de las dos hizo falta tocar: la corrección y las pruebas viven en la reserva (`src/next3/ui/editor.ts`, `src/drafts.ts`, `tests/`).

## Cómo se reproduce el flujo real

`tests/editor-guardado.test.ts` importa el editor y los borradores reales y replica verbatim los handlers vigentes, contra un disco en memoria fiel a `write_text` (rechaza si el disco no es la base ni lo que se guarda; acepta reescribir lo mismo). El primer test ancla las réplicas al texto exacto de `Simple.tsx`, `WindowChrome.tsx`, `store.ts` y `files.rs`: si un handler real cambia, el arnés falla y obliga a revisarlo. La latencia del roundtrip IPC se emula con una puerta (`hold`/`release`) que sostiene el guardado en vuelo mientras la prueba sigue editando.

## Resultado por escenario

| Escenario | Prueba | Estado |
|---|---|---|
| Buffer sucio + cambio externo → «Guardar» | `RF-17: buffer sucio + cambio externo: Guardar no sobrescribe y conserva el estado` | Correcto antes y después: el backend rechaza, nada se pisa, el borrador sigue pendiente |
| Buffer sucio + cambio externo → «Guardar y cerrar» | `RF-17: ... Guardar y cerrar falla, no cierra y conserva el borrador` | Correcto: falla solo el conflictivo, no cierra, «Conservar borrador» persiste y al reabrir avisa el conflicto |
| «Guardar y cerrar» con lote mixto | `RF-17: Guardar y cerrar guarda los archivos sanos y solo conserva el borrador del conflictivo` | Correcto: el sano se guarda y limpia su borrador; el conflictivo se conserva |
| «Guardar» sin conflicto | `RF-17: Guardar sin conflicto limpia, retira el borrador y la reapertura no avisa` | Correcto |
| Reapertura de borrador tras reinicio | `RF-17: reapertura de borrador tras reinicio conserva la base y Descartar vuelve al disco` | Correcto: base del borrador, conflicto avisado, «Guardar» rechaza, «Descartar» vuelve al disco |
| A/B/A con cambio externo | `RF-17: A/B/A con cambio externo avisa del conflicto y no mezcla bases ni buffers` | Correcto: buffers y bases separados por archivo; sin decisión no se sobrescribe |
| A/B/A sin cambio externo | `RF-17: A/B/A sin cambio externo recupera el buffer sucio sin conflicto falso` | Correcto: reapertura sin aviso falso y cierre final guarda ambos |
| Respuesta tardía tras cambiar de archivo | `RF-17: la respuesta tardía de un guardado no pierde ni duplica el trabajo` | Correcto: sin pérdida ni contaminación del buffer visible |
| «Descartar» del cierre | `RF-17: Descartar del cierre no deja borradores que reaparezcan al reabrir` | Correcto: sin pendientes ni borrador persistido; tras reinicio nada reaparece |
| **Escribir durante el guardado asíncrono** | `RF-17: escribir durante el guardado asíncrono no pierde lo tecleado` | **Defecto reproducido (rojo) y corregido** |
| **Doble guardado asíncrono** | `RF-17: doble guardado asíncrono: el segundo rechaza con la base antigua y no se pierde nada` | **Defecto reproducido (rojo) y corregido** |

## Defecto reproducido y corrección mínima

`saved(path, text)` en `src/next3/ui/editor.ts` sustituía el buffer vivo por la copia enviada a disco y retiraba el borrador siempre. Con el guardado en vuelo (el `await` de `saveOpenFile`), lo tecleado durante la espera quedaba fuera del estado del editor: `dirty` pasaba a falso, el borrador se eliminaba y al navegar A→B→A el modelo de Monaco se reseteaba a la copia vieja (`model()` reajusta el modelo a `content()`), perdiendo lo visible al cerrar. El caso doble (dos ⌘S con edición en medio) dejaba además bloqueado el reintento.

La corrección (único cambio de código del encargo) hace lo que ya hacía `saveAll` al cerrar: la base pasa a lo guardado, y el borrador solo se retira si el buffer no cambió durante el vuelo; si cambió, queda sucio sobre la base nueva y se reprograma la persistencia. Rojo→verde en las dos pruebas de arriba; las diez restantes y las suites previas (`tests/editor-conflicto.test.ts`, `tests/drafts.test.ts`) no cambian de resultado.

## Comprobaciones (worktree `sesion/v41-editor`, árbol con el cambio)

| Comprobación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto |
| `pnpm build` (tsc --noEmit + vite) | Correcto |
| `pnpm test` | 238 pruebas: 237 correctas, 0 fallos, 1 omitida preexistente (Browser QA con puerta de entorno) |
| `node --experimental-strip-types --test tests/editor-guardado.test.ts` | Antes de la corrección: 10/12, los 2 de guardado asíncrono en rojo. Después: 12/12 |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml files::` | 7 correctas, 0 fallos (precondición, temporales privados, limpieza en fallo, SHA versionado) |

## Backend (`files.rs`, solo lectura en este encargo)

No requiere cambios para estos escenarios: la precondición (`current != previous && current != content`), la escritura atómica por temporal privado y el rechazo sin pisar están cubiertos por sus pruebas y son la base de la seguridad del flujo. Observación residual no bloqueante: entre la comprobación y el `rename` de `write_file_checked` queda una ventana ínfima en la que un escritor externo puede quedar pisado; cerrarla exige mecanismos del sistema de archivos fuera del alcance y de la reserva.

## Fuera de la reserva (informado al coordinador, sin cambio)

- `appActions.saveOpenFile` (`src/app/store.ts`) captura `openFile` al llamar y al resolver lo reescribe con esa entrada: si el usuario cambia de archivo durante el guardado, el estado abierto vuelve al archivo anterior y la vista salta a él. Sin pérdida de datos (la respuesta tardía solo llega a su propio archivo y el cierre posterior es idempotente), pero es un residuo de «respuesta tardía» (CA-02) que pide decisión sobre un archivo compartido.
- `REGISTRO.md` no se ha tocado (fuera de reserva): este documento le sirve de evidencia para FE-03/RF-17 si se decide anotarlo.

## Pendiente

- Recorrido nativo de producto (#172): esta validación es controlada (arnés con handlers reales y backend fiel); no sustituye al editor nativo con Monaco cargado ni al cierre real de la ventana.
- Sigue sin existir la acción «Sobrescribir»: el contrato exige decisión del usuario y hoy la decisión disponible es conservar el borrador o descartarlo (coherente con RF-17; confirmar si se quiere otra opción).
