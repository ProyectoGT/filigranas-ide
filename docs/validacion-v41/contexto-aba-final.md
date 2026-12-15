# Validación v4.1 — Aislamiento temporal del panel Context (FE-04 · CA-02)

**Base:** `origin/main @ d0badb1` · **Fecha:** 2026-12-15 · **Refs:** #172, #175, #170
**Ámbito:** [contextoReal.ts](../../src/next3/data/contextoReal.ts) y [tests/contextoAbaFinal.test.ts](../../tests/contextoAbaFinal.test.ts). Sin cambios en código de producción.
**Criterio:** FE-04 (lectura lenta/fallida y cambios rápidos no mezclan recursos entre proyectos) y CA-02 (identidad de proyecto/sesión/recurso y propiedad inmutables, pruebas A/B/A y respuestas tardías), en la parte que corresponde a la proyección pura del panel `Context`.

## Cobertura previa y lagunas cerradas

[tests/contextoReal.test.ts](../../tests/contextoReal.test.ts) ya demuestra la proyección por estado: vacío sin mocks, vínculo de tareas por `sessionId`, tono neutral de `w.review`, snapshot ajeno/ausente/`cargando`/`error`, demo solo en desarrollo, y el montaje del componente en Chromium con A→B→A, error y ausencia de propiedad. No se repite nada de eso.

Las lagunas acreditadas que se cierran aquí son de **secuencia y propiedad**, no de estado aislado:

| Caso | Entrada | Resultado comprobado |
|---|---|---|
| A→B→A sobre la proyección pura | Tres llamadas con entradas independientes (A, B, A) | La segunda proyección de A es idéntica a la primera; no aparecen `T-B`, `D-SUP`, `ag-b` ni `/proj-b`; B no arrastra A; ninguna llamada comparte el array de `items` |
| Respuesta tardía de A estando en B | Proyecto y sesión de B con tareas, decisión, agentes y `sync` de A | `PM` y `Jev` en `no_verificable` («pertenece a otro proyecto»), `agents` vacío, sin datos de A, y la sesión de B sigue visible como identidad; la respuesta propia de B, posterior, repone B sin heredar nada |
| Respuesta tardía de B al volver a A | Proyecto y sesión de A con datos y `sync` de B | `no_verificable`, sin datos de B, sesión de A conservada; la siguiente proyección de A vuelve a mostrar solo A |
| Fallo de lectura | `sync.core: 'error'` con datos de A en memoria | `PM`/`Jev` en `error` («No disponible»), `agents` vacío, sin `T-A` ni `D-ROUTE`; al recuperar, la proyección es idéntica a la previa al fallo (no hay caché del fallo ni de la vista anterior) |
| Caché de recursos | Mutar `items` y `agents` de una proyección ya devuelta | La llamada siguiente con la misma entrada no cambia; los arrays no se comparten entre llamadas |
| Equipo y Sesión | Proyecto A con sesión de B y agentes de A y B; y proyecto A sin sesión con agente de B | `session` no se proyecta si es de otro proyecto y `PM` indica que la sesión activa no corresponde; solo aparecen agentes de A; sin sesión, `Sin sesión activa` y `Sin agentes registrados en este proyecto.` |

No se reprodujo ningún defecto de producción: la proyección ya cumple el contrato anterior en `d0badb1`. Por eso la entrega es solo evidencia reproducible y no incluye cambio cosmético en `contextoReal.ts`.

## Comandos

```sh
pnpm install --frozen-lockfile
pnpm build
node --experimental-strip-types --test tests/contextoAbaFinal.test.ts   # 6 passed, 0 failed
node --experimental-strip-types --test tests/contextoReal.test.ts       # 7 passed, 0 failed (incluye Chromium+Vite)
pnpm test                                                               # 479 pruebas: 478 correctas, 0 fallos, 1 omitida (browserQaRuntime opt-in)
```

La prueba de componente en Chromium existente se ejecutó dirigida para confirmar que el montaje A→B→A, el fallo y la falta de propiedad siguen verdes en este SHA; no se añadió un segundo arnés porque repetiría esa cobertura.

## Límites

- `World.review` no porta `project` ni `sessionId`, y `World.tasks` es global. El aislamiento se apoya en `w.sync.project === projectId` y en `sessionId`; una decisión de A que llegara en un `world` parcial con `sync` de B se presentaría como de B. Es la limitación ya declarada en [contexto-real.md](contexto-real.md) y no se amplía el backend aquí.
- El subconjunto de FE-04 sobre lecturas externas (PR, contenedores) pertenece a `real.ts` y está cubierto por [contextoProyecto.test.ts](../../tests/contextoProyecto.test.ts); queda fuera de este ámbito.
- En modo demo `buildContextoDemoVista` devuelve la constante `DEMO_CHECKS` por referencia. No contiene datos de proyecto y ningún consumidor la muta; se documenta como límite y no se toca producción sin un fallo reproducible.
- No se cubren aquí varios splits simultáneos ni la ventana nativa (CA-02 global); este documento solo responde por la proyección `Context`.
- No se ha creado ni reemplazado ninguna aplicación `.app`, ni se ha tocado la carpeta principal del repositorio.
