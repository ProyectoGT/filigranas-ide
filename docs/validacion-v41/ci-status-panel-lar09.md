# CiStatusPanel autónomo · LAR-09 / CA-04 / CA-08

Fecha: 2026-12-14. Base del encargo: `origin/main` en `7e15f06`.
Rama: `BilalGates/v41-ci-status-panel-lar09`. Refs #172 #173 #175 #170.

## Relevo y alcance

El borrador inicial de los cuatro archivos de código y pruebas lo dejó **OpenCode Go / GLM 5.4**, sin commit al alcanzar su límite de ejecución. La auditoría completa, corrección, regresiones y entrega corresponden a **Codex `gpt-6.1-sol`, esfuerzo `medium`**. Orca identifica este worker como `codex/gpt-6.1-sol`; no se delegó trabajo adicional.

Solo se entregan `src/next3/data/ciEstado.ts`, `src/next3/ui/CiStatusPanel.tsx`, `src/next3/ui/CiStatusPanel.css`, `tests/ciStatusPanelMontaje.test.ts` y este informe. Se consultaron las reglas de trabajo, el inventario V1, la norma del semáforo macOS y la skill github-flow con la referencia de Larry. El encargo autoriza expresamente la publicación de la rama y la PR contra `main`.

## Contrato implementado y auditado

- Componente autónomo con `project`, `initialPrNumber`, API inyectable y notificaciones opcionales. Por defecto consume `githubPr.listRepo`, `detail`, `checkLog`, `rerunChecks` y `openExternal` del IPC existente.
- Estados `loading`, `error` con detalle y Reintentar, `unconfigured` con motivo de sesión/remoto, `empty` válido y `ready`. Los errores de detalle y log tienen sus propios reintentos.
- Selección de PR, SHA corto con SHA completo accesible, estado abierto/cerrado/fusionado, conteos calculados desde los checks reales y filtros Todos/Fallidos/Pendientes/Correctos. Avisos por `localAhead`, `localBehind`, divergencia desconocida y cambio de SHA entre listado y detalle. Los enlaces admiten solo URLs absolutas `http:`/`https:`.
- Logs en `<pre>` como texto de Solid, sin `innerHTML`. `untrusted` y `truncated` conservan avisos visibles junto al visor. Redacción de `ghp_`, `gho_`, `ghu_`, `ghr_`, `ghs_`, `github_pat_`, `sk-`, Bearer/Basic, `token=`, `password=`, claves AWS y PEM. Incluye valores cortos, entre comillas, comillas incompletas, ANSI/controles y fragmentos iniciales de logs truncados.
- Reejecución en dos pasos con confirmación, IDs enteros positivos, deduplicación por workflow y aviso de checks sin runId. No se anuncia éxito antes de responder el backend. `busy` se libera también al fallar, se informa del éxito parcial y se conservan checks/log anteriores en errores. Tras confirmar todas las respuestas se vuelve a consultar el detalle; su fallo conserva los datos y muestra su error propio.
- `alive` y cuatro secuencias monótonas independientes protegen listado, detalle, log y reejecución. Cambiar proyecto/PR limpia selección, log y confirmación; un SHA nuevo invalida log y reejecución anteriores. Una respuesta antigua de reejecución no puede lanzar el siguiente runId tras invalidarse.
- CSS con tokens de Claro/Noche/Negro, glifo y etiqueta además del color, foco visible y ajuste del selector a espacios estrechos. No se modifica la cabecera ni el semáforo.

## Fallos encontrados en el borrador

1. El test PEM esperaba conservar la primera línea de un log marcado truncado, contradiciendo la protección del fragmento inicial. Se corrigió la expectativa conservando la redacción y la omisión segura.
2. El montaje armaba un error con `pr_detail:proyecto:número`, aunque la simulación buscaba `proyecto:número`; nunca provocaba el fallo esperado. También esperaba un log tras cambiar de PR sin volver a cargarlo. Se corrigieron ambas preparaciones.
3. La redacción carecía de `token=` y `password=` y dejaba pasar prefijos cortos. Se añadieron patrones y regresiones puras y en DOM.
4. El `return` del catch de reejecución dejaba `busy=true`. Se liberó mediante `finally`, probado con error total y parcial.
5. El bucle enviaba workflows posteriores aunque el proyecto/PR hubiera cambiado. Ahora verifica vigencia antes y después de cada llamada. El test vuelve a A antes de resolver las cuatro respuestas antiguas, por lo que comprueba las secuencias además del nombre del proyecto.
6. El éxito solo pedía actualizar manualmente. Ahora refresca automáticamente con datos confirmados y conserva lo anterior si ese refresco falla. Un SHA nuevo elimina el log y el plan anteriores.
7. El cálculo de contraste del arnés ignoraba el alfa del fondo de la fila seleccionada y no interpretaba `color(srgb …)`. Se compone el fondo real mediante Canvas; los colores originales pasan los umbrales, sin necesitar cambiarlos.

La simulación Tauri contiene **antes de los `import()` dinámicos**:

```ts
metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }
```

El montaje mantiene **`timeout: 90_000`** y ejecuta Chromium real con IPC controlado. No se cambió `tests/brainUiMontaje.harness.ts`.

## Evidencia rojo → verde

| Ejecución | pass | fail | skip | Resultado observado |
| --- | ---: | ---: | ---: | --- |
| Borrador recibido, sin correcciones | 7 | 2 | 0 | Expectativa PEM y montaje detenido al esperar el error de detalle #4 |
| Preparaciones corregidas y nueva regresión de credenciales, implementación original | 8 | 2 | 0 | Secretos cortos/asignaciones sin ocultar y busy bloqueado tras HTTP 502 |
| Mutación temporal: quitar guardias de vigencia dentro del bucle de rerun | 9 | 1 | 0 | «una reejecución invalidada no lanza el siguiente runId» |
| Mutación temporal: omitir actualización automática tras rerun | 9 | 1 | 0 | Timeout esperando actualización automática confirmada del detalle |
| Panel corregido, suite propia | 10 | 0 | 0 | Nueve pruebas puras y un montaje Chromium |
| Panel + `larry-resumen.test.ts` | 20 | 0 | 0 | Regresión dirigida completa |
| Suite frontend final | 397 | 0 | 1 | 398 tests; único skip opt-in preexistente, 0 todo |

Las mutaciones se restauraron antes de validar y no forman parte de los commits. El montaje comprueba XSS inerte, ausencia de secretos en DOM, avisos pintados, guardias y confirmación de rerun, fallo parcial, fallo de refresco conservando datos, cambio efectivo de SHA, aislamiento A→B→A de las cuatro operaciones, limpieza al desmontar y PR inicial fuera del listado. Mide contraste de texto ≥4,5 y glifo de fallo ≥3 en los tres temas.

## Verificación final tras la última edición

1. `pnpm install --frozen-lockfile`: correcto, lockfile intacto.
2. `pnpm build`: correcto, **0 errores TypeScript**. Inspección de `dist/`: **0 chunks `mock-*.js` / `mocks-*.js`**. Permanece el aviso de Vite sobre import estático/dinámico de `@tauri-apps/api/event`, ajeno al panel.
3. `node --experimental-strip-types --test tests/ciStatusPanelMontaje.test.ts tests/larry-resumen.test.ts`: **20 pass / 0 fail / 0 skip / 0 todo**.
4. `pnpm test`: **397 pass / 0 fail / 1 skip / 0 todo**. El skip es `browserQaRuntime.test.ts`, que ya exige `FILIGRANAS_REAL_BROWSER_QA=1`; no hay skips ni todo nuevos. Se ejecuta después del build para que la comprobación de chunks de producción no se omita por faltar `dist/`.
5. Revisión del diff, `git diff --check`, commits con hooks activos y autor exacto `BilalGates <bidatechsolutions@gmail.com>`; contenido real de cada commit comprobado con `git cat-file -p`, sin `Co-authored-by`.

## Límites N/V

- **Pendiente integrar en `Tools.tsx` tras #260**. El panel aún no aparece en la aplicación diaria; no se modificaron esa vista ni `src/ipc.ts`.
- **N/V GitHub CLI/API real en los flujos del panel**: listado, detalle, lectura de logs y reejecución se prueban con IPC simulado; no se relanzó CI de ningún repositorio real. La publicación de esta PR mediante `gh` es una operación de entrega distinta.
- **N/V ventana nativa**: no se ejecutó Tauri, Rust, WKWebView ni WebView2, ni se creó, sustituyó o instaló ninguna `.app`. Chromium no acredita el recorrido nativo.
- Redacción preventiva por patrones, sin garantía de detectar secretos arbitrarios sin formato reconocible. Las advertencias de contenido remoto/truncamiento permanecen visibles aunque se haya redactado.
- La PR se entrega sin fusionar y **sin esperar ni consultar CI remota**; los resultados anteriores corresponden a comprobaciones locales.


## Corrección mínima desde PR278 · 2026-12-15

Base PR267: `01812dc6f0f6aaf530c8d63764943309980c9b20`. Se comparó con
PR278 `86e9cd69232d60d903d2622c5062043c4e12123a` (autor BilalGates) y se
trasladó únicamente su corrección de vigencia de lectura del panel. Se conserva
el componente autónomo y su comentario original; no se traen Tools ni la
integración de Larry. `data/ciEstado.ts` no necesita cambios.

Un error de refresco conservaba el verde de la lectura anterior como estado
actual. Ahora los checks retenidos siguen visibles con su SHA, pero el resumen
es desconocido y muestra «Última lectura conservada…» mientras hay un error,
una consulta pendiente o SHA discordantes entre listado y detalle. La misma
guardia impide preparar o confirmar rerun hasta recuperar una lectura coherente.

Evidencia local:

- `pnpm install --frozen-lockfile`: correcto, sin cambios de lockfile.
- Regresión añadida al montaje existente con panel original `01812dc`:
  **9 pass / 1 fail / 0 skip**; fallo exacto «un refresco fallido no conserva el
  verde como estado actual» (`/tmp/ci267-red.log`).
- Con la corrección, `node --experimental-strip-types --test
  tests/ciStatusPanelMontaje.test.ts tests/larry-resumen.test.ts`:
  **20 pass / 0 fail / 0 skip** (`/tmp/ci267-green.log`). Verifica evidencia
  retenida, bloqueo de preparar y confirmar un plan anterior al fallo,
  recuperación del verde, refresco pendiente y discordancia de SHA.
- La nueva guardia impide iniciar rerun durante un refresco. Por ello la carrera
  de rerun A→B→A se monta aparte de las tres lecturas concurrentes; conserva la
  aserción de que una respuesta invalidada no lance el siguiente runId.
- `pnpm build`: correcto, TypeScript y Vite completados (`/tmp/ci267-build.log`).
- `git diff --check`: correcto; solo panel, su prueba y este informe.
- Se mantienen los timeouts y las aserciones de comportamiento; no se editan runtime, arnés,
  diagnóstico Windows, hilos, backend ni aplicación instalada.

La comprobación remota de CI queda pendiente; no se espera CI ni se fusiona la PR.
