# StudioComparador · RF-13 / CA-04 / CA-05 / CA-08

Validación local del 14 de diciembre de 2026, macOS arm64, Chromium headless. Base obligatoria: `origin/main` = `7e15f06df1c3f0c27c8d8b267bf27e56b302be47`; rama `sesion/v41-studio-comparador-rf13`. Modelo efectivo observado en el `turn_context` de la sesión: `gpt-6.1-sol`, esfuerzo `medium` (campo textual `effort`). Sin agentes auxiliares.

## Inventario y comportamiento

Únicamente se modifican o crean estos seis archivos:

| Archivo | Cambio |
| --- | --- |
| `src/ipc.ts` | Solo `studioArtifacts.addComment` y `listComments`: argumento opcional `project = null`, incluido en ambos `invoke`; conserva llamadas antiguas. |
| `src/next3/data/studioComparador.ts` | Dominio puro: grupos ordenados por clave; versiones por número, fecha e ID; par penúltima/última; estados explícitos, evidencia, comparación lineal, validación de región e imagen y guardia de aprobación. |
| `src/next3/ui/StudioComparador.tsx` | Panel Solid autónomo con selección independiente A/B, modos lado a lado/diff/vista, revisión, comentarios y feedback confirmados por IPC. |
| `src/next3/ui/StudioComparador.css` | Estilos acotados al panel con variables reales de `styles.css`, semánticos `--bad`/`--warn` y reducción de movimiento. |
| `tests/studioComparadorMontaje.test.ts` | Tres pruebas puras y una prueba de montaje Chromium real con `runBrainMountHarness`; timeout de prueba de 90 segundos. |
| `docs/validacion-v41/studio-comparador-rf13.md` | Este informe. |

El componente exporta por defecto `StudioComparador`, con `project`, `projectName`, `activeSessionId`, `api`, `onFeedbackDispatched` y `onStatusToast` tipados; exporta también `StudioComparadorApi`. La API predeterminada es `studioArtifacts`. No se modifica `Tools.tsx`: su integración podrá importar el componente y pasar el proyecto y la sesión tras cerrar #260.

Carga inicial, vacío real y error se distinguen. Los errores de listado y preview conservan el detalle y ofrecen reintento. Un solo artefacto muestra vista individual y explica la ausencia de segunda versión. No se deduce aprobación de su posición: se usa exclusivamente `reviewState`, mostrando valores desconocidos literalmente.

La comparación usa pares de líneas por posición con `=`, `-` y `+`, y conteos de altas/bajas. Es determinista y lineal; no pretende calcular el diff mínimo ni detectar movimientos. Los modos textuales se muestran con nodos de texto, incluido el marcado original de HTML/SVG cuando se compara.

## Seguridad, persistencia y aislamiento

- HTML/SVG con documento preparado se confinan en `iframe srcdoc` con el sandbox exacto del backend. El atributo siempre existe: un valor vacío o ausente se convierte en `sandbox=""`, aislamiento máximo. No se usa `innerHTML`. La CSP viaja dentro del documento preparado del backend; el panel no la sustituye.
- Avisos visibles muestran `implicitExecutionBlocked`, amenazas bloqueadas e integridad. Solo una preview de la versión objetivo con `verifiedSha256 === true` habilita aprobación; el handler repite la guardia. No hay acción separada de incorporación a `DesignScreen` ni ejecución en el DOM anfitrión.
- Solo se admiten PNG/JPEG/WebP/GIF con MIME exacto, base64 válido, cabecera del formato y tamaño decodificado coherente, hasta 10 MiB. SVG y HTML no pasan por `<img>`. La comprobación de cabecera no es un decodificador completo de imágenes: la decodificación final corresponde al navegador.
- Región vacía equivale a `null`; el resto debe ser objeto JSON plano y ocupar como máximo 4096 bytes UTF-8. Comentarios y feedback exigen cuerpo no vacío y hasta 4000 bytes. Los errores locales no llaman a IPC.
- Revisión y comentarios solo cambian la vista tras respuesta exitosa; el rechazo conserva el estado y los borradores. `sendFeedback` solo notifica `onFeedbackDispatched` tras éxito. Un único estado `busy` evita envíos concurrentes. Si el usuario edita durante el envío, no se borra el nuevo texto al confirmar el anterior.
- Se captura proyecto/ciclo e ID al iniciar operaciones. `alive`, ciclo monótono y `listSeq`/`previewSeq`/`commentsSeq`/`actionSeq` descartan respuestas obsoletas, incluso A → B → A y desmontaje. Las previews verifican propietario e IDs; los comentarios se filtran por artefacto. Los borradores de nota/comentario/región/feedback se indexan por `(project, artifactId)` en un mapa de cada instancia, sin estado global ni persistencia en localStorage.
- El backend sigue siendo responsable de validar la pertenencia de `activeSessionId` al proyecto al despachar; la UI transmite `project` y la sesión recibida. Aquí no se consulta un inventario adicional de sesiones.

## Comandos y resultados

Se ejecutaron desde la raíz, después de la edición final del código; la misma batería se repitió después de redactar este informe. `pass`/`fail`/`skip` son los contadores literales de Node; instalación y build no publican esos contadores y se indican como N/A.

| Comando exacto | Resultado / pass / fail / skip |
| --- | --- |
| `pnpm install --frozen-lockfile` | Exit 0; `Already up to date`; N/A / N/A / N/A. |
| `pnpm build` | Exit 0; `tsc --noEmit` y `vite build` correctos (2 etapas); `1367 modules transformed`; N/A / N/A / N/A. |
| `node --experimental-strip-types --test tests/studioComparadorMontaje.test.ts tests/ipcParity.test.ts tests/ipcContract.test.ts tests/studioIdentidad.test.ts tests/studio.test.ts` | 15 pruebas; **pass 15 / fail 0 / skipped 0**; cancelled 0; todo 0. |
| `pnpm test` | 392 pruebas; **pass 391 / fail 0 / skipped 1**; cancelled 0; todo 0. |
| `rg --files dist \| rg '/(mock-\|mocks-).*\.js$'` | Sin coincidencias (exit 1 de `rg`); **0 chunks mock/mocks**. |
| `git diff --check` | Exit 0; sin errores de espacios. |

La única omitida es `tests/browserQaRuntime.test.ts`, opt-in sin `FILIGRANAS_REAL_BROWSER_QA=1`; no se añaden `skip` ni `todo`. El build conserva un aviso de configuración global de pnpm y el aviso Vite de import dinámico/estático de Tauri `event.js`; ambos sin fallo.

Los logs locales se registraron en `/tmp/studio-install.log`, `/tmp/studio-build.log`, `/tmp/studio-directed.log`, `/tmp/studio-all.log` y en la repetición final `/tmp/studio-final-*.log`. No se incorporan artefactos generados al repositorio.

## Rojo → verde observado

1. Primera ejecución de `node --experimental-strip-types --test tests/studioComparadorMontaje.test.ts`: **pass 4 / fail 0 / skipped 0**.
2. Mutación temporal únicamente en el `invoke` de `listComments`: retirar `project` del objeto de argumentos, manteniendo su firma. La misma prueba dio **pass 3 / fail 1 / skipped 0**, exit 1, con `FAIL: Error: IPC real project` en el montaje real. Evidencia local: `/tmp/studio-mutation-red.log`.
3. Restaurado `{ project, artifactId }`, y finalizadas las mejoras de cabeceras de imagen y pruebas de pedir cambios/descartar: batería dirigida **pass 15 / fail 0 / skipped 0** y completa **pass 391 / fail 0 / skipped 1**. La mutación no forma parte del diff final.

La prueba instala `window.__TAURI_INTERNALS__` con `metadata.currentWindow/currentWebview.label = 'main'` antes de los imports dinámicos. Comprueba el componente real y también los wrappers reales de `src/ipc.ts`, incluyendo `project` explícito y default `null`. El IPC Rust se sustituye por respuestas y promesas diferidas controladas, sin red a modelos ni servidores externos.

## Matriz de cobertura y límites

| Criterio | Evidencia automatizada | Límite |
| --- | --- | --- |
| RF-13 | Grupos/versiones, selección A/B, lado a lado/diff/vista, versión única, tres acciones de revisión, comentarios y despacho. | Panel autónomo: integración en `Tools.tsx` pendiente de #260. |
| CA-02 | List lento A → B → A, preview de A resuelta dentro de B, comentarios antiguos de A resueltos tras volver a A; cuatro borradores aislados/restaurados y desmontaje. | No prueba varias ventanas nativas concurrentes. |
| CA-04 | Error frente a vacío, preview fallida, SHA falso bloquea review, fallo y éxito de revisión, sin aprobación optimista, anti doble envío, cambios y descarte. | Revisión persistida en SQLite/Rust real N/V. |
| CA-05 | `project` en list/addComment y wrappers reales, región inválida sin IPC, fallo de comentarios y feedback conserva borrador; éxito notifica una vez. | Persistencia entre reinicios y envío efectivo a proveedor/sesión real N/V. |
| CA-08 | Texto inerte; payloads SVG/HTML sin XSS anfitrión; sandbox vacío y `allow-scripts` exactos; amenazas visibles; filtro de MIME/cabecera/tamaño y guardia SHA. | WKWebView y WebView2 nativos N/V; decodificación exhaustiva de imágenes N/V. |

**N/V explícitos:** integración en `Tools.tsx` tras #260; SQLite y Rust reales (no se ejecutó `cargo`); ventana nativa WKWebView/WebView2; relación por revisión con `DesignScreen.approved` e incorporación de una revisión a una pantalla; proveedores/sesiones reales y persistencia tras reiniciar; revisión visual manual y capturas comparables en los tres temas. Los estilos consumen los tokens de Claro/Noche/Negro intenso existentes, pero eso no sustituye una auditoría visual de contraste.

No se creó ni reemplazó ninguna `.app`, no se modificó la carpeta principal ni archivos reservados a otros encargos. Referencias de memoria consultadas: Brain #876 (hueco histórico de `project` en comentarios) y #874 (entrega en ProyectoGT); ambos se contrastaron con el contrato local y los remotos actuales.
