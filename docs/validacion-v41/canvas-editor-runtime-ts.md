# Canvas, editor y runtime TS (RF-12 · RF-13 · RF-17 · CA-04)

Fecha: 2026-12-14. Base: `origin/main` `6228d1b`. Rama: `sesion/v41-canvas-editor-runtime-ts`.
Refs #172 #175 #170.

Esta auditoría cubre la capa TypeScript de los modelos de canvas, la vista previa de Studio, el editor Monaco y su tema, el ciclo de vida de los terminales aparcados, el cursor de QA, el sondeo por visibilidad y las utilidades puras del compositor.

Las pruebas están en `tests/canvasEditorRuntimeTs.test.ts`. Cada defecto se demostró primero en rojo contra el código de la base y después en verde con la corrección. Para `editor.ts` la prueba sustituye `monacoLoader` por un Monaco falso mediante `registerHooks` y usa un DOM mínimo. No necesita jsdom ni cambios en `package.json`.

## Defectos encontrados (rojo → verde)

| ID | Módulo | Defecto | Rojo en la base | Corrección |
|----|--------|---------|-----------------|------------|
| D1 | `studio/preview.ts` | La CSP se validaba por subcadena. Así se aceptaban `default-src 'none' *` (el navegador ignora `'none'` si va acompañado), una directiva débil repetida antes que la buena (gana la primera) y el texto `default-src 'none'` metido dentro del valor de otra directiva. | `Missing expected exception` | Analiza las directivas como el navegador: gana la primera aparición y `default-src` y `connect-src` deben ser exactamente `'none'`. |
| D1b | `studio/preview.ts` | `allow-scripts` se aceptaba en modos estáticos (`html_static`, `svg`…), lo que permitía ejecución implícita (CA-08). | `Missing expected exception` | Solo `html_interactive` puede pedir `allow-scripts`. |
| D2 | `next3/data/pure.ts` `qaTarget` | Browser QA aceptaba como destino `javascript:`, `file:`, `data:`, `about:`, `blob:` y `ftp:`. | `javascript:alert(1)` devolvía un destino | Solo acepta `http:` y `https:` con host, y recorta espacios. |
| D3 | `pure.ts` `noteOf` | `c9007199254740993` se convertía en otro id por pérdida de precisión, y `c01` colisionaba con `c1`. | `c01` devolvía `1` en vez de `null` | Exige un entero decimal canónico y seguro. |
| D4 | `pure.ts` `linkPlan` | Con relaciones duplicadas en Brain solo se veía la última de cada par, así que las demás no se retiraban nunca. Además, una relación sin id tapaba a otra persistida del mismo par. | `remove` devolvía `[8]` en vez de `[6, 7, 8]` | Agrupa todas las relaciones por par, conserva una por cada par deseado y devuelve los ids ordenados. |
| D5 | `next3/data/inserts.ts` `insertText` | Un cursor negativo insertaba el texto contando desde el final, y `NaN` lo insertaba al principio. | `'hola mu X ndo'` | Limita el cursor a `[0, len]` y trata `NaN` como el final. |
| D6 | `pure.ts` + `composer.ts` | Con `Number(sid)`, `''` o `' '` se trataban como la sesión 0, y también se aceptaban `0x10` y `1e3`. Esto podía interrumpir o enviar a otra sesión. | `sessionNumber` no existía | Nuevo `sessionNumber()`, que solo acepta enteros decimales seguros. `stop` y `sendToBackend` lo usan. |
| D8 | `qaCursor.ts` | Las coordenadas no finitas daban `left/top` con valor `NaN` en el CSS. | `{"left":null,"top":6}` | Una coordenada no finita se trata como 0. |
| D9 | `ui/visibility.ts` | Un intervalo de 0, negativo, `NaN` o `Infinity` creaba un sondeo sin pausa. | `Missing expected exception (RangeError)` | Lanza `RangeError` al crear el sondeo. |
| D9b | `ui/visibility.ts` | Si la tarea lanzaba al volver a ser visible, el intervalo no se rearmaba y la excepción rompía el evento. | `Got unwanted exception: fallo de red` | Arma el intervalo antes de ejecutar la tarea, y la tarea se ejecuta dentro de `try/catch` (`console.error`). |
| D10 | `terminalHost.ts` `closeParked` | Si el `dispose` de un terminal lanzaba, se cortaba el bucle: el terminal que falló y los siguientes quedaban aparcados. | `Got unwanted exception: dispose t1` | Lo retira antes de cerrarlo y lo cierra con `disposeQuietly`. |
| D10b | `terminalHost.ts` `park` | Si fallaba el cierre del terminal anterior, el nuevo no llegaba a aparcarse y se perdía. | `Error: dispose t1` | Primero aparca el nuevo y después cierra el anterior con `disposeQuietly`. |
| D11 | `monacoThemeState.ts`, `monaco.ts`, `next3/ui/editor.ts` | Negro intenso reutilizaba el tema grafito de Noche (`contraluz-dark`, widgets `#292a2d`), así que solo había dos temas para tres reales. | `monacoThemeFor is not a function` | Nuevo `monacoThemeFor()` y tema `contraluz-negro` con los tokens de `[data-fil=negro]` (`#ededed`, `#141414`, `#262626`). |
| D12 | `next3/ui/editor.ts` | Los modelos sobreviven a los montajes, pero su listener seguía llamando al `onChange` del primer montaje. Tras desmontar y volver a montar, el montaje desechado recibía los avisos y el vivo no. | `el montaje desechado no recibe avisos` | Un conjunto de `watchers` que cada montaje da de alta y retira en `dispose`. |
| D12b | `next3/ui/editor.ts` | Llamar a `show`/`diff` tras `dispose` actuaba sobre el editor desechado. | `Got unwanted exception: editor desechado` | `show`, `diff` y `render` no hacen nada si el montaje ya se desechó, y `dispose` es idempotente. |
| D13 | `studio/canvasModel.ts` `starterFrames` | Las variantes compartían los objetos de fila con la referencia: editar una variante cambiaba la referencia. | Etiquetas de la referencia `'mutado'` | Las filas se copian en cada variante. |

Estado en la base: 17 pruebas en rojo y 1 de no regresión en verde. Con las correcciones, la prueba D7 se retiró (ver más abajo) y quedan 17 en verde.

## Hallazgo descartado

- **D7 · `swapKeptParts` con copias.** Se planteó guardar copias de las partes para aislar A → B → A. Pero `tests/hilosEnvio.test.ts`, que queda fuera del ámbito de este encargo, exige que se devuelva el mismo array (`assert.equal`). El Composer, además, sustituye el array con `setParts` y no lo muta, así que no hay un defecto demostrable en el uso real. Se retiraron la corrección y su prueba.

## Revisado sin defecto

- `brainCanvasModel.ts`: el tracker de generación con A → B → A, `decidirPropuestaCanvas`, `aplicarDecisionArista` (no muta las entradas, comprobado con objetos congelados) y `persistirNotaProvisional`. El módulo no tiene geometría, zoom ni pan propios: viven en `next3/views/*`, que está fuera de ámbito.
- `studio/canvasModel.ts`: `readCanvasReply` ya acota tamaños, ids únicos y sangrías.
- `pure.ts`: `parseLayout` y `confirmarNota`.

## Verificación tras la última edición

Entorno: Node v26.14.0 y pnpm 11.13.1, con el equipo muy cargado (load average entre 30 y 42).

1. `pnpm install --frozen-lockfile`: `Already up to date`.
2. `pnpm build`: termina con código 0, 0 errores TS y 0 chunks `mock-*.js` / `mocks-*.js`.
3. Suite dirigida (`canvasEditorRuntimeTs`, `brainCanvasCarga`, `composerInserciones`, `studio`, `editor-conflicto`): `tests 35 · pass 35 · fail 0 · skipped 0 · todo 0`. También se ejecutó aparte `tests/hilosEnvio.test.ts`, en verde; `tests/editorUiMontaje.test.ts` pasa dentro de la suite completa.
4. `pnpm test`: `tests 421 · pass 420 · fail 0 · cancelled 0 · skipped 1 · todo 0`. El `skip` es el previo de Chromium real en `browserQaRuntime`; este encargo no añade ninguno. En la base con `dist/` compilado: `tests 404 · pass 403 · fail 0 · skipped 1`.

Dos ejecuciones completas anteriores fallaron solo por tiempo en arneses de Chromium/Vite, por la carga de la máquina:

- `quickRunCabecera`: `Timeout (45000ms): Quick Run montado`.
- `observarRetiroFocusArchivarMontaje`: un 502 de Vite.

Ambos arneses pasan ejecutados aparte y en la tercera ejecución completa.

## Límites (N/V)

- **N/V:** el tema `contraluz-negro` no se ha comprobado visualmente en la aplicación. Las pruebas cubren la asignación del tema, no su aspecto, y por norma no se crea ninguna `.app`.
- **N/V:** el editor con Monaco real. D12 se demuestra con un Monaco falso que respeta la API que usa `editor.ts`.
- Cargo no se ha ejecutado, por prohibición expresa: no se ha tocado Rust.
