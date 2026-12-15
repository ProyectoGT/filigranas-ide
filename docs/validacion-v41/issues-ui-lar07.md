# Validación v4.1 — Panel UI de lectura, filtros y detalle de issues (LAR-07 / RF-18)

- **Fecha:** 2026-12-14
- **Base:** `origin/main` @ `8e10366d8ceff81a602b447cc622d674d2c168b5`
- **Rama:** `sesion/v41-issues-ui-lar07`
- **Refs:** #173 #175 #170 (no se cierran)
- **Requisitos:** RF-18, LAR-07 · CA-04 (aislamiento entre proyectos), CA-07 (estados estrictos), CA-08 (seguridad anti-XSS y URLs).
- **Modelo efectivo:** GLM 5.3 (`opencode-go/glm-5.3`).
- **Estado de LAR-07:** **Parcial (incremento UI de LECTURA implementado y verificado)**. Este encargo añade la UI de solo lectura sobre los contratos `githubIssues.listRepo`/`detail` ya integrados (#211): estados estrictos, filtros sin carreras, búsqueda local y detalle seguro. Quedan pendientes crear/actualizar issues (mutaciones), vincular issues a tareas/sesión/rama desde el compositor y la conexión real en `Tools.tsx` (tras #248). **No se declara LAR-07 completo.**

## Archivos de este encargo (reserva exclusiva)

| Archivo | Contenido |
| --- | --- |
| `src/next3/data/issues.ts` | Lógica pura sin Solid ni IPC directo (contratos inyectados): estados `CA-07` (`clasificarLectura`), filtros de estado/texto/etiqueta/asignado (`buscarIssues`), saneado estricto de URLs externas solo `https://`/`http://` (`urlExterna`, `CA-08`), texto acotado (`textoSeguro`), referencia canónica `#123 · Título` (`referenciaIssue`) y el lector `crearLectorIssues` con secuencias monotónicas `seq` para lista y detalle. |
| `src/next3/ui/IssuesPanel.tsx` | Componente SolidJS autónomo: sólo pide `project`; contratos inyectables (`deps`), callbacks `onAttachRef`/`onLinkTask`, cuerpo del detalle como texto (sin `innerHTML`), enlace externo sólo con URL validada (`noopener noreferrer`, `_blank`). Listo para conectarse a `Tools.tsx` cuando se integre #248. |
| `src/next3/ui/IssuesPanel.css` | Estilos acotados a `.iss` con los tokens CSS existentes de Claro / Noche / Negro intenso (`[data-fil]`); trae su propio reset de botones para funcionar autónomo. |
| `tests/issuesUiMontaje.test.ts` | 13 pruebas unitarias (node:test) + 1 montaje real en Chromium headless con `window.__TAURI_INTERNALS__` instalado antes de los `import()` dinámicos. |
| `docs/validacion-v41/issues-ui-lar07.md` | Esta evidencia. |

No se tocaron `src-tauri/`, `package.json`, `pnpm-lock.yaml`, `src/ipc.ts`, `src/mock.ts`, `src/app/**`, `src/next3/store.ts`, `src/next3/types.ts`, `src/next3/views/Tools.tsx` ni ninguna vista existente. No se creó ni reemplazó ninguna `.app`.

## Matriz LAR-07

| ID | Estado | Evidencia | Prueba |
| --- | --- | --- | --- |
| Lectura veraz (`CA-07`) | implementado | `clasificarLectura` separa `cargando`/`error`/`vacio`/`listo`; un `RepoIssues.error` (p. ej. `gh` sin instalar, sin autenticar o repositorio no GitHub) es `error` con su `errorKind` y botón **Reintentar**, nunca «Sin issues». Una respuesta con forma inesperada es `error` `unknown`. | unitarias 1, 4–7; montaje fases 1, 6 y 7 |
| Filtros sin carreras | implementado | Selector `open`/`closed`/`all` con secuencia monotónica por lectura: cambiar rápido de filtro descarta respuestas tardías fuera de orden. | unitaria 2; montaje fase 3 |
| Búsqueda local | implementado | En memoria por número (`#123` exacto), título, etiqueta o asignado; sin coincidencias no se inventan filas (mensaje distinto del vacío real). | unitaria 3; montaje fase 2 |
| Detalle seguro (`CA-08`) | implementado | `title`, `number`, `state`, `author`, `labels`, `assignees` (honesto: el contrato #211 no envía asignados), `updatedAt`, `body` como **texto plano** (Solid sin `innerHTML`; `<img onerror>` y `<script>` se pintan literales). Enlace externo sólo si pasa `urlExterna` (`https:`/`http:`), con `rel="noopener noreferrer"`; `javascript:`, `data:`, vacías, tabuladas o malformadas se bloquean con aviso. | unitaria 1 (URLs) y 10–11; montaje fases 4 y 5 |
| Callbacks de integración | implementado | `onAttachRef` recibe `#5 · Ajustes de cuota` y `onLinkTask` recibe la `IssueSummary` (o `resumenDesdeDetalle` si no hay fila). Conexión real en `Tools.tsx`/compositor: pendiente (#248). | unitaria 12; montaje fase 4 |
| Aislamiento A→B→A (`CA-04`) | implementado | Al cambiar `project` se limpian en el acto listado, selección y detalle; las secuencias + `onCleanup`/`dispose` descartan respuestas tardías de `listRepo` y `detail` del proyecto previo, incluido el desmonte con lecturas en vuelo. | unitarias 8–10; montaje fases 8 y 10 |
| Temas | implementado | El CSS sólo usa tokens (`--ink`, `--paper`, `--acc`, `--ok`, `--bad`, …); Claro → Noche → Negro intenso reaccionan sin reglas por tema. | montaje fase 9 (colores computados reales) |

## Casos cubiertos por el montaje real (Chromium headless, IPC Tauri controlado)

1. Primera lectura: `issues_list_repo` con `project=/p/alfa, state=open, limit=40`; listo con sólo las abiertas; slug en cabecera.
2. Búsqueda: `#8` exacto, título «saneado», etiqueta sin resultados en el filtro actual → aviso local, no filas inventadas.
3. Carrera de filtros: `Todas`→`Cerradas` rápidos; responde primero `closed` y el `all` tardío no toca el estado.
4. Detalle: cuerpo con `<img src=x onerror="alert(1)">` y `<script>` pintados como texto (0 `img`/`script`/`onerror` en el DOM); enlace `https` con `noopener noreferrer`; `onAttachRef`/`onLinkTask` con los valores exactos; cierre del detalle.
5. URL `javascript:alert(1)` en el detalle → 0 anclas `javascript:`/`data:`, aviso de bloqueo; carrera entre dos detalles (#8 vs #7): gana el último pedido.
6. Error real (`error: "gh: autenticación requerida"`, `errorKind: auth_required`): muestra error y kind reales, con **Reintentar**, sin «Sin issues» y sin filas viejas; Reintentar relee y pasa a listo.
7. Vacío real (`issues: []`, `error: null`): estado `vacio` distinto del error, sin Reintentar.
8. A→B→A: el listado tardío de A no aparece en B; el detalle de B en vuelo se limpia al volver a A y su respuesta tardía no reabre nada; `limitReached` avisado.
9. Tema reactivo: tinta computada `rgb(28,27,25)` Claro → `rgb(230,232,227)` Noche → `rgb(237,237,237)` Negro intenso → vuelta a Claro.
10. Desmonte (`onCleanup`) con una lectura en vuelo: la respuesta tardía no deja rastro.

## Ejecuciones de verificación (conteos reales)

1. `pnpm install --frozen-lockfile` → correcto (ya instalado, `Done in 20ms`).
2. `pnpm build` (`tsc --noEmit && vite build`) → correcto (`✓ built in 4.00s`).
3. `node --experimental-strip-types --test tests/issuesUiMontaje.test.ts` → **14 pasadas, 0 fallidas, 0 ignoradas** (13 unitarias + 1 montaje real, ~2 s).
4. `pnpm test` completo → **388 pruebas, 387 pasadas, 0 fallidas, 1 ignorada**: el único skip es el opt-in preexistente `real Chromium: detect, correct and reverify a local application…` (`tests/browserQaRuntime.test.ts`, exige `FILIGRANAS_REAL_BROWSER_QA=1`), anterior a este encargo y sin relación con él. Sin skips nuevos.

## Límites honestos (N/V)

- **Conexión en `Tools.tsx` pendiente:** el panel es autónomo y está listo para montarse, pero no está integrado en ninguna vista (requiere #248); nadie lo renderiza hoy fuera de las pruebas.
- **Sin llamadas reales a `gh` en este encargo:** toda la validación usa el IPC controlado del arnés; la lectura real en disco/red (`gh issue list/view`) ya quedó probada con sesión real en `docs/validacion-v41/issues-lectura.md` y no se repite aquí.
- **Sin escritura:** no hay crear/actualizar issues, comentarios ni vinculación persistente a tareas/sesión/rama; los callbacks `onAttachRef`/`onLinkTask` son el punto de enganche para integrarlos después.
- **`assignees` no llegan del contrato #211:** la búsqueda y el detalle los aceptan como campo opcional y hoy muestran «sin dato (contrato #211)» en vez de fingir un vacío; cuando el DTO los envíe, la UI ya los cubre.
- **Paginación:** `gh` pagina internamente hasta el `limit` (1..=100, por defecto 40); `limitReached` se avisa pero no hay parámetro de página (el CLI no lo ofrece).
- **Detalle durante la carga:** mientras `issues_detail` responde, el detalle muestra el título de la fila pulsada (dato ya observado), nunca un contenido inventado.
