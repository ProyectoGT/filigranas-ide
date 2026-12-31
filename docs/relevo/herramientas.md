# Relevo: Archivos, Browser y Contenedores

- Issue: #403. Rama: `feat/herramientas`, sin PR ni merge (el usuario lo autoriza expresamente).
- Parte de `feat/401-hilos-y-chat` (bf95cf4), que trae los estilos y las piezas comunes (`.ib`, `Estado`, `Menu`, línea de avisos con `data-n`).
- Dibujo aprobado: https://claude.ai/artifact/6RRwYD1BJF7Fq2QuApLrx9 (12 situaciones aprobadas; el usuario pidió cambios en Archivos y en el móvil, y aún no ha visto el dibujo con ellos).

## Estado: WIP

Programado, pero **sin comprobar en pantalla**. Solo se ha pasado `tsc --noEmit` (sin errores) y las pruebas de Rust de `containers` y `qa_reference` (27 bien, 1 omitida). Las pruebas de interfaz están adaptadas, pero **no se han ejecutado**.

### Hecho
- Núcleo, `src-tauri/src/containers.rs`: `container_exec` (solo contenedores del proyecto, 120 s, salida recortada, código de salida), motivo del fallo, hora de arranque y lectura ligera (`containers_list` con `light`).
- Núcleo, `src-tauri/src/browser/qa_reference.rs`: `qa_reference_compare` y `qa_reference_set`. Porcentaje de píxeles distintos; referencias en `qa-references/` de los datos de la app. Es orientativo: no aprueba una prueba de QA.
- `src/next3/views/Archivos.tsx`: árbol con líneas, guardar, descartar con Deshacer, comparar, borrador recuperado y línea para pedir algo sobre el código elegido.
- `src/next3/views/Browser.tsx` y `BrowserQa.tsx`: pestañas, móvil a la derecha, pasos, comparación con la referencia y autorización sobre la línea de órdenes.
- `src/next3/views/Contenedores.tsx` y `data/contenedores.ts`: CPU, memoria, registros, comandos, asociar, quitar y crear sandbox.
- `src/next3/herramientas.css`: estilos de las tres. En `Desk.tsx`, las pestañas de herramientas son solo iconos.

### Interpretaciones que el usuario no ha confirmado
- Su comentario de Archivos («poder tocar código de ficheros, que algún agente es capaz de verlo») admite dos lecturas y valen las dos: editar a mano (al guardar, abajo sale «Decírselo a…», que lo escribe en el chat sin enviarlo) y elegir líneas para pedírselas al agente (`data/pedirCodigo.ts`, incluye lo no guardado). Para quitar una, basta con borrar su bloque en `Archivos.tsx`.
- «Usar como referencia» en QA no está en el dibujo; hacía falta para tener con qué comparar.
- El nombre del agente sale de su papel y, si no tiene, del motor (`data/nombreAgente.ts`).

### Falta
1. Ejecutar y arreglar las pruebas de interfaz modificadas (lista abajo).
2. Añadir pruebas de `data/contenedores.ts`, `data/pedirCodigo.ts`, ejecutar comandos, comparar capturas y pedir sobre líneas.
3. Capturas de las tres pantallas en los dos temas, comparadas con el dibujo.
4. Borrar de `styles.css`, `pulido.css` y `patches/*.css` las reglas antiguas de estas pantallas (`.files`, `.cont-*`, `.devtools`, `.browser-body`, `.urlbar`, `.qa-real`…). Siguen cargadas y pueden pisar las nuevas, porque algunas clases se conservan: `.files`, `.browser`, `.urlbar`, `.qa-cmd`, `.code-head`. Mirar antes si Studio u otra pantalla las usa.
5. `pnpm build`, suite completa, `cargo test` y `cargo clippy`.
6. Sin verificar: app nativa en macOS, Docker real, `sbx` real y QA con Chromium real.

## Cómo probarlo
```sh
pnpm install --frozen-lockfile
npx tsc --noEmit -p .
# En Linux sin pantalla, con xvfb-run -a delante:
node scripts/run-ts-tests.mjs tests/browserQaMontaje.test.ts tests/quickRunPreview.test.ts \
  tests/cargasDiferidasMontaje.test.ts tests/editorUiMontaje.test.ts tests/editorSaltosMezcladosMontaje.test.ts \
  tests/deskPaletteSimpleMontaje.test.ts tests/extensionesContenedoresMontaje.test.ts tests/ipcContract.test.ts \
  tests/next3Veracidad.test.ts tests/browserQaRuntime.test.ts
cd src-tauri && cargo test --locked -- containers qa_reference
```
`next3Veracidad` sustituye `ipc.ts` por un módulo propio: puede pedir que se añadan `sandboxes` y `workSessions`. En `main` ya fallaban en la nube `cargasDiferidasMontaje` (Monaco) y `cookieStoreReadiness`.

## Reglas
Leer `AGENTS.md`. Commits sin `Co-authored-by`, sin desactivar pruebas y sin tocar Flow, que va en `feat/registro-del-proyecto`.
