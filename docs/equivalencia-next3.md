# Equivalencia funcional: interfaz anterior → Filigranas Next 3

Rama `sesion/next-contraluz` (2026-12-08). Next 3 (`src/next3`) es la única interfaz montada por `src/main.ts`. El modo demo (`createApp` sin proyecto real) se conserva intacto. Cada capacidad del modo real llama al núcleo existente (`src/app/store.ts`, `src/ipc.ts` y la lógica pura de `src/*.ts`). No duplica reglas.

Estados:
- **Equivalente**: hace lo mismo con la misma lógica del núcleo.
- **Adaptado**: misma capacidad, presentada con el vocabulario visual de Next.
- **Mejorado**: añade algo que antes faltaba.
- **Sin uso**: el módulo antiguo no tiene ninguna pantalla que lo use.

## Conversación y compositor

| Capacidad anterior | Dónde estaba | Dónde está en Next 3 | Estado | Prueba |
| --- | --- | --- | --- | --- |
| Envío con comandos `/`, bloques ordenados, validación de visión, antiduplicados y restauración si falla | `WorkbenchView`, `NextComposer` → `dispatchComposerSend` | `next3/data/composer.ts` → `dispatchComposerSend` | Equivalente | `next3Real.test.ts` (tokens y fichas); recorrido nativo, fase 1 |
| Adjuntos con límites del núcleo, tokens `[Imagen n]` en su sitio | `composerAttachments`, `chatAttachments` | `readFiles` + `partsToDraft` (`next3/data/pure.ts`) | Equivalente | `composerAttachments.test.ts`, `next3Real.test.ts` |
| Menciones `@` a archivos, Brain (`@BRAIN-id`) y Spec (`@REQ-id`) | `composerRefs`, `NextComposer` | `ui/Composer.tsx` | Adaptado | navegador con mocks |
| Cola editable y reordenable mientras responde | `WorkbenchView` | `ol.queue` en `Composer.tsx` | Equivalente | navegador con mocks |
| Borrador por sesión, persistente | `appState.drafts` | adopta y sincroniza `appState.drafts` | Equivalente | recorrido nativo, fases 1 y 2 |
| Detener respuesta | `sessions.interrupt` | `composer.stop` | Equivalente | — |
| Modelo y esfuerzo por sesión | selector del núcleo | `.mp` → `pickModel`/`pickEffort` | Equivalente | navegador con mocks |
| Permiso una vez, para la sesión o denegar; ⌘Y/⌘N | `permissionKeys`, tarjeta | `MessageView` («Para la sesión») + `Workspace` | Equivalente | `permissionKeys.test.ts`, `permissionResponse.test.ts`; nativo, fase 1 |
| Una respuesta tardía o terminal retira la tarjeta | `isTerminalResponseError` | `store.respondPermission` | Equivalente | `permissionResponse.test.ts` |
| Posición de lectura por conversación | `setScrollPosition` | `Workspace.tsx` (‑1 = pegada al final) | Equivalente (en memoria, como antes) | — |
| Turno local retirado si el envío falla | `localMessages` | `removeTurn` | Equivalente | `localMessages` en `core.test.ts` |

## Sesiones y continuidad

| Capacidad anterior | Dónde está en Next 3 | Estado | Prueba |
| --- | --- | --- | --- |
| Triaje: te esperan, trabajando, reposo y archivadas al entregar (PR abierta o fusionada, integrada), restaurar, permiso siempre visible, primera ejecución marcada como vista | `next3/data/triage.ts` sobre `sessionTriage` + `Sidebar.tsx` (orden por urgencia, «Archivadas · n» plegado, restaurar) | Adaptado: sin cabeceras de grupo, para no cambiar el lateral aprobado | `sessionTriage.test.ts` |
| Cambio de proyecto protegido: borradores guardados y aviso de archivos sin guardar | `registerSwitchGuard` en `real.ts` | Equivalente | `runtimeContinuity.test.ts` |
| Pausar y traspasar sesión | Revisión › Sesiones | Equivalente | — |
| Focus retiene avisos no urgentes y los resume al salir | `holdNotices` (núcleo) ← Focus de Next | Equivalente, sin doble animación | — |
| Historial tras reiniciar | `sessions.history` | Equivalente | nativo, fase 2 |

## Archivos y editor

| Capacidad anterior | Dónde está en Next 3 | Estado | Prueba |
| --- | --- | --- | --- |
| Monaco con resaltado, tema claro u oscuro | `next3/ui/editor.ts` (carga diferida, textarea de respaldo) | Equivalente | navegador |
| Diff contra HEAD | `git.diffTexts().old` → `createDiffEditor` | Equivalente | navegador |
| Borradores recuperables y conflicto si el disco cambió | `drafts.ts` (`markDirty`, `keepDrafts`, `recovery`) | Equivalente | `drafts.test.ts`; nativo, fases 1 y 2 |
| Guardar con control de conflicto (⌘S) | `saveOpenFile` con contenido previo | Equivalente | — |

## Revisión (Pulso, Equipo, Jev)

Cada control llama a la acción real del núcleo, con el proyecto y los identificadores reales (comprobado en `Observar.tsx`).

| Capacidad anterior (BottomConsole, NextDrawer) | En Next 3 (`views/Observar.tsx`) | Estado |
| --- | --- | --- |
| Pulso: LCD, aprobaciones H4 (`pendingAttention`), permisos con rechazar, para la sesión o permitir, Detener todo (`toggleHalt`), pausa de automatizaciones (`togglePause`) | Pestaña Pulso | Equivalente |
| Equipo: runtime nativo, sbx, autonomía de Jev, proveedores, sesiones activas en todos los proyectos, zona de pulso (`buildConsoleEquipoZone`: coste, tokens, ms), encargos y manifiestos | Pestaña Equipo | Equivalente |
| Jev: modo off, sombra u on (`fijarModo`), congelar T1, fijaciones y levantar, política de objetivo, decisiones recientes, Control H4 | Pestaña Jev | Equivalente |
| Olvidar aprendizaje del proyecto | Pestaña Jev | Mejorado: confirmación en dos pasos (es irreversible) |
| Avisos en espera durante Focus | Focus de Next + `holdNotices` | Equivalente |
| Abrir una sesión desde Pulso o Equipo | `openSession` | Equivalente |

Fuentes de datos: Observar lee todas las de la consola anterior, salvo las de maquetación de la propia consola (altura, pestaña, cajón).

## Brain, Studio, PM y Entrega

| Capacidad anterior | Dónde está en Next 3 | Estado | Prueba |
| --- | --- | --- | --- |
| Disposición del lienzo persistente por proyecto | tabla aditiva `brain_canvas` y `brain_canvas_get`/`brain_canvas_save` | Mejorado: antes sólo en `localStorage` | `brain_canvas` (4 pruebas Rust + 1 ensayo sobre una copia real); nativo, fases 1 y 2 |
| Relaciones dibujadas → `brain.link`/`unlink` | `linkPlan` | Mejorado | `next3Real.test.ts` |
| Inferencias: aprobar, compartir o descartar | inspector del lienzo | Equivalente | — |
| @Referenciar, Archivar (`brain.forget` con versión), tipo de nota nueva | inspector del lienzo | Equivalente | — |
| Studio: viewport, región anotada y brief al compositor | `Tools.tsx` › Studio (modo real) | Equivalente; el brief va a la conversación activa, no a la primera | — |
| Especificación viva: modo, riesgo, baseline, contadores, requisitos y ADR | `views/Spec.tsx` (Flow › Especificación) | Mejorado: antes sólo títulos y estado | `engineering.test.ts` (`summarizeEngineeringSnapshot`) |
| Larry: proponer y aplicar commits | Entrega | Equivalente | — |
| Release (etiquetas) y Despliegue (Dokploy) | Entrega | Mejorado | — |
| Inbox de ideas y convertirlas en tarea | Inicio | Equivalente | — |

## Navegador y QA (H4)

| Capacidad | Dónde está en Next 3 | Estado |
| --- | --- | --- |
| Sesión QA con política H4 (`qaPolicy.openSession`), concesión previa a cada mutación (`qa_mutation_grant`), sólo 127.0.0.1 | `views/BrowserQa.tsx` | Equivalente (contratos H4 sin cambios) |
| Cursor de guante (`qaCursor`: hotspot 12,4, 56 px, calma o movimiento reducido) | `QaGlove` | Equivalente |
| Consola (sólo tipo y nivel), elementos y captura | `QaConsole`, `QaDom` | Equivalente |

## Ajustes, conexiones y seguridad

| Capacidad (NextConnectionsPanel, AjustesView) | En Next 3 | Estado |
| --- | --- | --- |
| Dokploy: guardar (el token sólo va al llavero y se borra del formulario), probar y descubrir servicios | `views/Conexiones.tsx` | Equivalente |
| Cloudflare `importConnection` | idem | Equivalente |
| Remote: estado del servidor, invitar (copiar y ocultar), revocar | idem | Equivalente |
| Seguridad: Control H4, credenciales heredadas, diagnóstico sbx | `RealSeguridad` | Equivalente |
| Tema Codex, Calma, sonido, tempo, composición adaptativa, actualizaciones | `RealPreferencias` | Equivalente |
| Cuota por proveedor (salud, Codex, `rate_limit_event` de Claude) | `next3/data/quota.ts` sobre `QuotaSyncStore` | Equivalente | 
| Paleta: Control H4, aprobaciones, pausar, tema Codex | `Palette.tsx` | Equivalente |
| ControlSurface con su aspecto aprobado | `control-tokens.css` (tokens de `tokens.css` acotados a `.ctrl-*`) | Corregido: 29 de sus 32 variables y los iconos quedaban sin definir | `next3Real.test.ts` |

## Contratos y seguridad

- **IPC:** el único comando nuevo es `brain_canvas_get`/`brain_canvas_save`, que solo añade. Tiene envoltorio en `ipc.ts` y caso en `mock.ts` (`ipcParity.test.ts`). Los comandos H3/H4 no cambian.
- **Esquema:** `brain_canvas` se asegura en cada apertura con `CREATE TABLE IF NOT EXISTS`. Queda fuera de las migraciones versionadas y no modifica `user_version` ni el esquema H3/H4. Se ensayó la v6→v8 real sobre una copia de la base instalada: 849 recuerdos y 4 535 relaciones intactos, `integrity_check` correcto.
- **Fusión con `sesion/cierre-h3-h4`:** `git merge-tree` limpio. Esa rama sólo toca `sandbox.rs` y documentación.
- **Secretos:** los tokens de Coolify y Cloudflare nunca entran en el estado ni en `localStorage`.
- **Acciones irreversibles:** «Olvidar» pide confirmación. QA pide una concesión antes de cada mutación.
- **Integración H3/H4 (Coolify):** `sesion/h4-coolify` está integrada en esta rama sin recuperar componentes antiguos; `Conexiones.tsx`, `real.ts` y `Tools.tsx` usan Coolify y `git merge-tree` es limpio contra `origin/main` y `sesion/cierre-h3-h4`.
- **Reactividad y seguridad DEV:** `window.__fil` está acotado a `import.meta.env.DEV` y `patches.ts` se ejecuta por reactividad de SolidJS (`createRoot`/`createEffect`) y `ResizeObserver`, sin polling (`setInterval`).

## Módulos conservados por precaución en la limpieza

Se conservan (junto con sus pruebas cuando existen) para evitar pérdida de capacidades de aislamiento, accesibilidad, rendimiento o tipado:
- `src/studio/canvasModel.ts`, `src/studio/index.ts`, `src/studio/preview.ts`, `src/designCanvasModel.ts` y `tests/studio.test.ts` (modelo de Studio y aislamiento de iframes/CSP).
- `src/ui/components/A11yFocusTrap.ts` (trampa de foco accesible).
- `src/streamPaint.ts` y `tests/streamPaint.test.ts` (planificador de repintado por ráfagas de streaming).
- `src/unifiedDiff.worker.ts` y `src/monacoDiff.d.ts` (worker de diff y declaración de tipos de `linesDiffComputers`).

## Estado de la validación nativa (perfil aislado `com.filigranas.ide.next3prueba`)

Arnés versionado en `tests/next3_nativo.mjs` y `tests/next3_nativo_webview.ts` (sin credenciales ni datos personales).

- **Comprobado en nativo (fase 1):** proyecto activo, Next montado en modo real, creación y visibilidad de sesión, envío de turno, `streaming en curso`, solicitud de permiso visible (`Autorizar Write`), ejecución de herramienta en disco (`nativo.txt`), borrador del editor, persistencia de `brain_canvas`, estado real de Jev, montaje de Revisión y arranque tras reiniciar.
- **Pendiente de re-ejecutar (no dado por superado):** el cierre completo en una sola pasada de fase 1 (`respuesta del agente en Next` tras conceder permiso) y fase 2 (recuperación de historial de conversación, mensajes visibles en Next, borrador del compositor, borrador del editor, lienzo y archivo tras reiniciar) quedó bloqueado por `usage_limit_reached` en el CLI de Claude. Re-ejecutar `tests/next3_nativo.mjs` cuando se renueve la cuota.
