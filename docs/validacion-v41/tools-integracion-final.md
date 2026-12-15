# Validación v4.1: IssuesPanel y StudioComparador en el recorrido real de Tools (LAR-07 / RF-13)

- **Fecha:** 2026-12-15
- **Base:** `origin/main` @ `d0badb1d0cb39f2616eb634e626cba44a9357830`
- **Rama:** `BilalGates/v41-tools-integracion-final`
- **Refs:** #172 #175 #170 (no se cierran)
- **Modelo efectivo:** `claude-opus-5-5` (Claude Opus 5.5) con esfuerzo bajo, sin subagentes.
- **Estado:** el panel de issues (#258) y el comparador de Studio (#262) ya no son autónomos sin punto de entrada: se montan desde `Tools.tsx` en modo real. LAR-07 sigue **parcial** porque faltan las mutaciones de issues y la vinculación persistente a tarea, sesión o rama.

## Qué se conecta

| Punto de entrada | Cambio | Contrato reutilizado |
| --- | --- | --- |
| Larry → nueva etapa **Issues** (solo en modo real, entre Commits y Pull requests) | Monta `IssuesPanel` con `project = a.projectId()` (la ruta real). **Adjuntar referencia** inserta `#n · Título` en el borrador de la conversación dueña del proyecto mediante `insertInto` (compositor real). | `githubIssues.listRepo`/`detail` (por defecto del panel); `insertInto`. |
| Studio → modo **Versiones** (solo en modo real, junto a «Pantalla») | Monta `StudioComparador` con el proyecto activo, su nombre y la sesión dueña convertida a número (`sessionNumber`); los avisos van a `a.toast`. Se alcanza también cuando el proyecto no tiene pantallas registradas: el estado vacío real lleva el mismo selector. | `studioArtifacts.*` (por defecto del comparador). |

La conversación dueña se resuelve con la misma regla del brief visual (`resolveStudioTarget`), extraída a `destinoProyecto(a)` y compartida por los tres usos. Rechaza la operación si el contexto está cambiando, si no hay conversación o si la conversación activa es de otro proyecto. El brief visual conserva su comportamiento.

**Acciones sin contrato, explicitadas y no inventadas:** no se pasa `onLinkTask`, así que no aparece «Vincular a tarea»; crear, actualizar o vincular issues a tareas, sesión o rama no tiene contrato en el núcleo. Para el usuario, una nota visible en la etapa Issues lo dice orientado a acciones: «Puedes consultar issues y adjuntarlas a la conversación activa. Crear, editar y vincular issues a tareas estará disponible más adelante.» En Versiones, sin conversación del proyecto, una nota indica que el feedback a sesión queda deshabilitado, y el botón del propio comparador sigue deshabilitado.

Se conservan Larry y Studio de demo sin cambios visibles, Pantalla/brief visual y región, y la separación entre Larry (Git/GitHub) y Studio (artefactos visuales). No se tocaron backend, contratos (`src/ipc.ts`), `styles.css`, `Workspace.tsx`, `contextoReal.ts`, CSS de los componentes ni pruebas de otros encargos.

## Prueba nueva: `tests/toolsIntegracionFinal.test.ts`

Una prueba de montaje real en Chromium headless: `createApp(new RealBackend())`, `appActions.selectProject` y `Larry`/`Studio` importados de `Tools.tsx`, sobre el IPC de Tauri controlado (`quickRun.harness.ts`). Hay dos proyectos: A, con la conversación 11, y B, sin conversación.

1. Larry real muestra la etapa Issues, monta el panel, lee con `project=A`, incluye la nota de acciones disponibles y no muestra el botón de vincular.
2. A→B: la lista tardía de A, resuelta estando en B, no se pinta. B muestra su error real (`gh: autenticación requerida`), no «Sin issues», y Reintentar lo recupera.
3. En B, sin conversación, Adjuntar referencia avisa con «Referencia no adjuntada» y no escribe en el borrador de A.
4. B→A: A se vuelve a leer, no aparece nada de B y la referencia `#5 · Cola de reintentos` llega al borrador de la sesión 11.
5. Al desmontar con lectura en vuelo, salir de la etapa y resolver después no deja rastro.
6. Studio sin pantallas muestra Versiones y monta el comparador con `project=A`. Con A→B y la lista de A resuelta tarde dentro de B, no aparece A. En B el feedback está deshabilitado y se explica el motivo.
7. B→A: se ven el error real (`studio caído`) y Reintentar. El feedback sale con `project=A`, `artifactId=2` (versión objetivo) y `originSessionId=11`.
8. Volver a Pantalla conserva el estado vacío real. El desmontaje no produce errores.

La prueba añade la clase `calm`, que `vt()` ya respeta, para desactivar la transición de vista. En Chromium headless su callback puede aplicarse mucho después y reordenar la selección de proyecto. Cerrar la sesión de A al cambiar de proyecto es comportamiento del núcleo; la prueba la vuelve a abrir.

**Rojo → verde (mutaciones temporales, no incluidas):**

- `activeSessionId={null}` en Versiones hace fallar la prueba con «Timeout: feedback habilitado con la sesión de A».
- Si `adjuntarIssue` ignora la resolución de dueño y usa siempre la sesión 11, falla con «Timeout: aviso sin conversación dueña».

Con el código restaurado, la prueba vuelve a verde.

## Ejecuciones

| Comando | Resultado |
| --- | --- |
| `pnpm install --frozen-lockfile` | Ya actualizado. |
| `pnpm build` | Correcto (`tsc --noEmit` + `vite build`, 1381 módulos). |
| `node --experimental-strip-types --test tests/toolsIntegracionFinal.test.ts tests/issuesUiMontaje.test.ts tests/studioComparadorMontaje.test.ts tests/next3Veracidad.test.ts tests/entrega.test.ts tests/studioIdentidad.test.ts tests/studio.test.ts tests/ca12Retiradas.test.ts tests/next3Real.test.ts tests/controlUi.test.ts` | 68 pasan, 0 fallan, 0 omitidas. |
| `pnpm test`, una vez | 474 pruebas: 473 pasan, 0 fallan, 1 omitida. La omitida es la opcional preexistente `browserQaRuntime` (`FILIGRANAS_REAL_BROWSER_QA=1`). |
| `git diff --check` | Sin errores. |

No se ejecutó `cargo` porque el cambio es solo de frontend. No se creó ni reemplazó ninguna `.app`.

## Límites (sin verificar o pendiente)

- **LAR-07 sigue parcial:** crear o actualizar issues y la vinculación persistente a tarea, sesión o rama necesitan contrato en el núcleo. No se inventan.
- La lectura real de `gh` y la persistencia de reseñas y feedback de Studio en SQLite/Rust no se verificaron en este encargo; ya se cubrieron en `issues-lectura.md` y `studio-backend-rf13.md`.
- No hubo revisión visual manual ni capturas en los tres temas. La etapa Issues amplía el pipeline de Larry a 9 etapas, que la clase `wide` ya contempla. El estado vacío de Studio en modo real gana el selector de modo y conserva sus textos.
- Ventana nativa WKWebView/WebView2: sin verificar.
- El panel de CI de #267 sigue sin fusionarse; no se integró ni se copió.
