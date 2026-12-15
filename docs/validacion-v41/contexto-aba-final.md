# Validación v4.1 — Proyección de Context ante snapshots de otro proyecto (FE-04 · CA-02)

**Base:** `origin/main @ d0badb1` · **Fecha:** 2026-12-15 · **PR:** #274 · **Refs:** #172, #175, #170
**Ámbito:** [contextoReal.ts](../../src/next3/data/contextoReal.ts) y [tests/contextoAbaFinal.test.ts](../../tests/contextoAbaFinal.test.ts). Sin cambios en código de producción.
**Objeto:** la proyección pura que recibe un snapshot ya entregado por el store (`projectId`, sesión activa, `sync`, `tasks`, `review`, `agents`) y decide qué mostrar. No incluye el transporte ni el productor de esos datos.

## Qué demuestra esta evidencia

- **Rechazo por propiedad del snapshot.** Un snapshot cuyo `sync.project` no coincide con el proyecto activo produce `no_verificable` en `PM` y `Jev`, `agents` vacío y ningún dato del otro proyecto, en ambos sentidos: snapshot de A bajo el proyecto B y snapshot de B bajo el proyecto A. La sesión del proyecto activo se conserva como identidad; solo se suprimen los datos ajenos.
- **Proyecciones independientes.** A, B y A como tres llamadas con entradas propias: la segunda proyección de A es idéntica a la primera y no arrastra B. Con el mismo objeto de entrada, dos llamadas devuelven el mismo contenido en arrays de salida nuevos; mutar la salida de una no altera la siguiente.
- **Fallo de lectura declarado.** `sync.core: 'error'` produce `PM`/`Jev` en `error` («No disponible»), `agents` vacío y sin datos de la vista correcta; con `sync` correcto la proyección es idéntica a la del snapshot correcto.
- **Equipo y Sesión acotados.** No se proyecta una sesión de otro proyecto (y `PM` señala que la sesión activa no corresponde) ni agentes de otro proyecto; sin sesión, `Sin sesión activa` y `Sin agentes registrados en este proyecto.`

## Qué no demuestra (fuera de ámbito)

- **Entrega asíncrona y orden temporal.** Estas pruebas llaman a la función pura de forma síncrona con snapshots ya construidos. Quién descarta una respuesta tardía, cómo se ordenan dos respuestas o qué pasa con una promesa que resuelve después es responsabilidad del store/productor; aquí no se simula latencia, promesas ni carreras.
- **Caché real.** `contextoReal.ts` no tiene caché: no hay entradas que invalidar ni reutilización que probar. Lo comprobado es independencia de las proyecciones, no el comportamiento de una caché.
- **Montaje del componente.** El montaje A→B→A, el error y la falta de propiedad están cubiertos por la prueba Chromium preexistente de [contextoReal.test.ts](../../tests/contextoReal.test.ts); se ejecutó dirigida y sigue verde. No se añade otro arnés porque repetiría esa cobertura.
- **Lecturas externas de FE-04.** PR y contenedores pertenecen a `real.ts` y están cubiertos por [contextoProyecto.test.ts](../../tests/contextoProyecto.test.ts).

## Casos comprobados

| Caso | Entrada | Resultado comprobado |
|---|---|---|
| A, B y A con entradas propias | Tres proyecciones independientes | La segunda A iguala a la primera; sin `T-B`, `D-SUP`, `ag-b` ni `/proj-b`; B no arrastra A; arrays de `items` distintos por llamada |
| Snapshot de A bajo el proyecto B | Proyecto y sesión de B con tareas, decisión, agentes y `sync` de A | `no_verificable` («pertenece a otro proyecto»), `agents` vacío, sin datos de A; sesión de B visible; un snapshot propio de B se proyecta con sus datos |
| Snapshot de B bajo el proyecto A | Proyecto y sesión de A con datos y `sync` de B | `no_verificable`, sin datos de B, sesión de A conservada; otra proyección de A muestra solo A |
| `sync.core: 'error'` | Datos de A con lectura fallida | `PM`/`Jev` en `error` («No disponible»), `agents` vacío, sin `T-A` ni `D-ROUTE`; con `sync ok`, proyección idéntica a la del snapshot correcto |
| Independencia de salidas | Mismo objeto de entrada en dos llamadas; se mutan `items` y `agents` de la primera | La segunda no cambia; los arrays de salida no se comparten y la tarea del input conserva sus campos |
| Equipo y Sesión | Proyecto A con sesión de B y agentes de A y B; y proyecto A sin sesión con agente de B | Solo agentes de A; sin sesión, `Sin sesión activa` y `Sin agentes registrados en este proyecto.` |

No se reprodujo ningún defecto de producción en `d0badb1`: la proyección ya rechaza el snapshot ajeno y no comparte estado entre llamadas. Por eso la entrega es solo evidencia reproducible, sin cambio cosmético en `contextoReal.ts`.

## Corrección tras la revisión de #274

Una versión anterior de este informe y de los nombres de prueba hablaba de «respuestas tardías», «se descarta» y «sin caché de recursos». Se corrige: las pruebas son síncronas sobre la función pura y solo acreditan (1) rechazo de un snapshot cuyo `sync.project` es ajeno y (2) proyecciones independientes. El descarte de respuestas tardías en el productor y el comportamiento de una caché real quedan explícitamente fuera de este ámbito.

## Comandos

```sh
pnpm install --frozen-lockfile
pnpm build                                                              # OK (sin cambios de producción; se mantiene del SHA)
node --experimental-strip-types --test tests/contextoAbaFinal.test.ts   # 6 passed, 0 failed
node --experimental-strip-types --test tests/contextoReal.test.ts       # 7 passed, 0 failed (incluye Chromium+Vite)
pnpm test                                                               # 479 pruebas: 478 correctas, 0 fallos, 1 omitida (browserQaRuntime opt-in)
```

## Límites

- `World.review` no porta `project` ni `sessionId`, y `World.tasks` es global. El aislamiento se apoya en `w.sync.project === projectId` y en `sessionId`; una decisión de A que llegara en un `world` parcial con `sync` de B se presentaría como de B. Es la limitación ya declarada en [contexto-real.md](contexto-real.md) y no se amplía el backend aquí.
- La proyección crea items nuevos de PM a partir de las tareas, pero filtra los `Agent` del input por referencia: no clona objetos `Agent` ni `Task` del input y no se exige clonación profunda.
- En modo demo `buildContextoDemoVista` devuelve la constante `DEMO_CHECKS` por referencia. No contiene datos de proyecto y ningún consumidor la muta; se documenta como límite y no se toca producción sin un fallo reproducible.
- No se cubren aquí varios splits simultáneos ni la ventana nativa (CA-02 global); este documento solo responde por la proyección `Context`.
- No se ha creado ni reemplazado ninguna aplicación `.app`, ni se ha tocado la carpeta principal del repositorio.
