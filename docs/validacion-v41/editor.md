# Validación v4.1 — Guardado seguro del editor (RF-17, CA-02/03/04; #171, #172)

Fecha: 12 de diciembre de 2026 · Rama `sesion/v41-editor` · Base `origin/main` `8026266a245525735a9291bdc6c6935be668f342`.
Modelo efectivo: GLM-5.3 (proveedor `opencode-go/glm-5.3`); sin esfuerzo ajustable documentado. Ejecutado por un trabajador Orca en su worktree.
Herramientas: pnpm 11.13.1 · Node 26 · Chromium real del equipo (runtime de QA del repo) · rustc/cargo (pruebas `files` del backend).

## Qué se revalida

El guardado seguro del editor recuperado en main (FE-03, PR #181, registro en [docs/recuperacion/REGISTRO.md](../recuperacion/REGISTRO.md)): el flujo real de los handlers con el editor y los borradores reales, cubriendo buffer sucio + cambio externo, «Guardar» y «Guardar y cerrar», reapertura de borrador, A/B/A y guardado asíncrono.

Nota de estructura: la vista de archivos/editor de main es `RealArchivos` en `src/next3/views/Simple.tsx`; `src-tauri/src/views/Tools.tsx` no contiene hoy ninguna función `Files`. Ninguna vista hizo falta tocar: las correcciones viven en `src/next3/ui/editor.ts` y `src/app/store.ts` (`saveOpenFile`, con autorización expresa del coordinador).

## Cómo se ejecuta el flujo real

`tests/editorUiMontaje.test.ts` monta los componentes reales (`Archivos`/`RealArchivos` de Simple.tsx y `CloseGuard` de WindowChrome.tsx) con Vite + Solid en **Chromium real** (el runtime de QA del propio repo, `src-tauri/src/browser/runtime.mjs`), según el patrón del arnés de Brain de PR #200 pero autocontenido en esta rama. No hay réplicas ni anclajes a texto fuente: el store real (`appActions.openFileInEditor`/`saveOpenFile` con `safeIpc`), el contrato IPC real (`invoke('write_text', { path, content, session, previous })`), el editor real con **Monaco cargado de verdad** (y su sustituto de textarea mientras carga) y los borradores reales ejecutan su propio código. Lo único controlado es el `invoke` de Tauri vía `__TAURI_INTERNALS__`, que implementa la semántica de `write_text` de `src-tauri/src/files.rs` (rechaza si el disco no es la base ni lo que se guarda; acepta reescribir lo mismo) y permite sostener el guardado en vuelo para el caso asíncrono; el invoke responde siempre fuera del turno que lo llama, como el IPC real. Los escenarios se conducen como el usuario: escritura en la superficie de edición real (textarea o modelo de Monaco, que dispara su `onDidChangeContent` real), ⌘S y botones reales («Guardar», «Guardar y cerrar», «Conservar borrador», «Descartar», «Cancelar»), y avisos y errores comprobados en el DOM renderizado.

## Resultado por escenario (arnés real en Chromium, 14 casos)

| Escenario | Estado |
|---|---|
| Buffer sucio + cambio externo → «Guardar» | Correcto: el backend rechaza, nada se pisa, buffer/base/borrador conservados, toast real |
| Buffer sucio + cambio externo → «Guardar y cerrar» real | Correcto: falla solo el conflictivo, la ventana no cierra (`close_confirmed` 0), error visible en el diálogo, «Conservar borrador» persiste |
| «Guardar y cerrar» con lote mixto | Correcto: el sano se guarda y retira su borrador; el conflictivo se conserva |
| «Guardar» sin conflicto | Correcto: limpia, retira el borrador, toast «Archivo guardado», reapertura sin aviso |
| Reapertura de borrador tras reinicio (ruta nueva) | Correcto: aviso de conflicto en el DOM, base del borrador, «Guardar» rechaza, «Descartar» real vuelve al disco |
| A/B/A con cambio externo | Correcto: aviso de conflicto, buffers y bases separados, sin decisión no se sobrescribe |
| A/B/A sin cambio externo | Correcto: sin conflicto falso, y «Guardar y cerrar» guarda ambos con su base y cierra |
| **Escribir durante el guardado asíncrono** | **Defecto reproducido (rojo) y corregido**; el borrador persistido (temporizador real de 600 ms) refleja la base nueva y `pendingFiles` sigue registrado |
| Respuesta tardía tras A→B | **Defecto de identidad reproducido (rojo) y corregido** (ver abajo): la entrada de B no se toca y el cierre posterior completa A sin pérdida; la base del editor coincide con el disco tras la respuesta tardía |
| Respuesta tardía tras A→B→A con cambio externo | Correcto: ni pisa el disco externo ni toca la entrada reabierta; el guardado tardío se rechaza y el buffer conservado avisa conflicto |
| Respuesta tardía tras A→B→A sin cambio externo | Correcto: la base se asienta en lo guardado y queda limpio |
| **Respuesta tardía tras proyecto A→B→A con la misma ruta y contenido coincidente** | **Cubierto por el guard de proyecto**: la escritura del origen no autoriza a marcar limpia la nueva visita (rojo sin la generación del proyecto); el reintento desde la visita vigente sí completa |
| **Doble guardado asíncrono** | **Defecto reproducido (rojo) y corregido**; el segundo rechaza con la precondición y el reintento completa |
| «Descartar» del cierre real | Correcto: `close_confirmed`, sin pendientes ni borrador persistido; tras reinicio nada reaparece |

Hallazgo de flujo real, sin defecto: reabrir el archivo ya abierto (misma ruta) no vuelve a leer el disco — el efecto de reapertura reacciona al cambio de ruta, no al clic repetido. El conflicto externo se descubre al guardar (precondición), al volver de otro archivo (A/B/A) o al arrancar con borrador; no existe lectura automática en vivo.

## Defectos reproducidos y correcciones mínimas

**1. Guardado asíncrono (`src/next3/ui/editor.ts`, `saved`).** Sustituía el buffer vivo por la copia enviada a disco y retiraba el borrador siempre. Con el guardado en vuelo (el `await` de `saveOpenFile`), lo tecleado durante la espera quedaba fuera del estado del editor: `dirty` pasaba a falso, el borrador se eliminaba y al navegar A→B→A el modelo de Monaco se reseteaba a la copia vieja, con pérdida al cerrar; el doble ⌘S bloqueaba además el reintento. La corrección hace lo que ya hacía `saveAll` al cerrar: la base pasa a lo guardado y el borrador solo se retira si el buffer no cambió durante el vuelo; si cambió, queda sucio sobre la base nueva y se reprograma la persistencia (el arnés comprueba que el borrador persistido acaba llevando la base nueva).

**2. Respuesta tardía del guardado (`src/app/store.ts`, `saveOpenFile`; cambio autorizado por el coordinador y limitado a esa función).** La función reescribía la entrada abierta al resolver con `...current`, donde `current` es el proxy vivo del store: si el usuario cambiaba de archivo durante la espera, la ruta de B quedaba con el contenido guardado de A (reproducido: entrada `path=B, content=a1`), y con A→B→A la entrada recién reabierta podía quedar sustituida. La corrección captura antes del `await` una **copia estable de la entrada** (ruta, sesión, gitPath, idioma, contenido y suciedad) **más el propietario del proyecto y la generación de carga existente** (`projectLoadGuard.currentGeneration()`, el mismo guard que usa `selectProject`), y al resolver solo actualiza la entrada vigente si el proyecto y su generación no cambiaron y todos los valores capturados siguen siendo los mismos. Matiz de garantía, exigido en revisión: la comparación de la entrada es un **snapshot optimista de valores** — no existe un token de generación por archivo — y por sí sola no distingue una reapertura con ruta, sesión nula y contenido coincidentes; eso lo cierra la generación del proyecto, que es la garantía real que cubre A→B→A con valores idénticos (reproducido en el arnés: sin el guard de generación, la nueva visita quedaba marcada limpia por la escritura del origen). Confirmar la escritura del origen no autoriza a cambiar el archivo activo tras A→B ni A→B→A ni a borrar la edición nueva. Ambas correcciones verificadas rojo→verde con los handlers reales: sobre la base, el arnés falla con «lo tecleado durante la espera sigue en el editor» (editor) y «la entrada de B conserva su contenido» (store); sin el guard de generación, «la entrada de la nueva visita no se toca».

## Comprobaciones (worktree `sesion/v41-editor`, árbol con los cambios)

| Comprobación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto |
| `pnpm build` (tsc --noEmit + vite) | Correcto |
| `pnpm test` | 227 pruebas: 226 correctas, 0 fallos, 1 omitida preexistente (Browser QA con puerta de entorno) |
| `node --experimental-strip-types --test tests/editorUiMontaje.test.ts` | 14/14 escenarios reales en Chromium; en rojo sobre la base en los dos defectos corregidos, y en rojo sin el guard de generación del proyecto en el caso A→B→A con valores coincidentes |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml files::` | 7 correctas, 0 fallos (precondición, temporales privados, limpieza en fallo, SHA versionado) |

El arnés de la primera iteración (DOM propio con parser de HTML) se retiró a petición del coordinador: introducía complejidad y debilitaba la prueba del comportamiento real. La suite FE-03 (`tests/editor-conflicto.test.ts`) de PR #181 no se toca.

## Backend (`files.rs`, solo lectura en este encargo)

No requiere cambios para estos escenarios: la precondición (`current != previous && current != content`), la escritura atómica por temporal privado y el rechazo sin pisar están cubiertos por sus pruebas y son la base de la seguridad del flujo. **Riesgo documentado, pendiente de decisión:** entre la comprobación de precondición y el `rename` de `write_file_checked` (y de `write_file_versioned`) existe una ventana en la que un escritor externo puede quedar pisado por el guardado en curso; no se ha cerrado en este encargo (backend fuera de alcance) y permanece abierta hasta que se decida un mecanismo (p. ej. bloqueo de archivo o comparación tras el renombrado).

## Fuera de la reserva (informado, sin cambio)

- Neon mantiene reservados `searchBrain`/`decideBrainInference` en el mismo `src/app/store.ts` y `decideProposal` en los datos: no se han tocado.
- `REGISTRO.md` no se ha tocado (fuera de reserva): este documento le sirve de evidencia para FE-03/RF-17 si se decide anotarlo.
- Sigue sin existir la acción «Sobrescribir»: el contrato exige decisión del usuario y hoy la decisión disponible es conservar el borrador o descartarlo (coherente con RF-17; el coordinador ha indicado que es opcional y no está encargada).

## Pendiente

- Recorrido nativo de producto (#172): esta validación es controlada (componentes reales en Chromium con invoke controlado); no sustituye al cierre real de la ventana nativa ni al perfil real.
- La ventana check→rename de `files.rs` descrita arriba, pendiente de decisión del responsable.
