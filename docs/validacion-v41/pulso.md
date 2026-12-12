# Validación v4.1 — Pulso global compacto (RF-10, UX-35, UX-43, CA-02, CA-04)

- **Referencias:** RF-10, UX-35, UX-43, CA-02, CA-04 · Refs #170 #172
- **Base:** `origin/main` @ `8026266`
- **Estado del requisito RF-10:** **Parcial (incremento implementado y verificado)**. Se añade la proyección global compacta en el lateral izquierdo sobre Ajustes; la retirada de la herramienta `Observar` queda pendiente de demostrar paridad completa de sus capacidades restantes (`Equipo`, `Jev`, `Sesiones`, `Detener todo` y `Pausa global`).

## Alcance implementado

| Archivo | Propósito |
| --- | --- |
| `src/next3/store.ts` | Expone el `requestId` canónico (`m.permission.id`) en los avisos de permiso de `attention` para deduplicar permisos activos entre `attention` y `permissionsBySession` sin fusionar dos permisos distintos de la misma sesión. |
| `src/next3/data/pulso.ts` | Helper puro `projectPulso` que proyecta actividad y solicitudes reales desde las fuentes canónicas existentes sin crear store de tareas ni polling nuevo, dando prioridad a `core`/`world` frente a snapshots antiguos de `recentSessions`. |
| `src/next3/views/Pulso.tsx` | Componente compacto de Pulso global en el lateral izquierdo, reutilizando `app.attention()`, `app.w.sessions`, `app.w.projects`, `appState` (solo lectura) y `globallyPaused()` (solo lectura). |
| `src/next3/views/Pulso.css` | Estilos acotados importados desde `Pulso.tsx` sobre tokens existentes (`--line`, `--ink`, `--ink2`, `--ink3`, `--tint`, `--acc`, `--warn`, `--bad`, `--acc2`), sin tocar `styles.css`. |
| `src/next3/views/Sidebar.tsx` | Monta `<Pulso app={a} />` directamente encima de `.side-foot` (Ajustes), preservando la cabecera y el semáforo macOS. |
| `tests/pulso.test.ts` | Pruebas unitarias de `projectPulso` + ejecución del arnés de integración y de la prueba de componente real en Chromium. |
| `tests/pulso.harness.mjs` | Integración real de `RealBackend` + `createApp` + `projectPulso` con IPC controlado y dos proyectos (`/repo/alfa` y `/repo/beta`). |
| `tests/pulsoBrowser.mjs` | Prueba del componente real compilado (`Sidebar` + `Pulso` en `dist/`) en Chromium headless vía CDP con bridge Tauri IPC controlado y dos proyectos. |

## Criterios comprobados

1. **Ubicación y diseño (RF-10, UX-35):** `section.pulso` se renderiza dentro de `aside.side` inmediatamente encima de `.side-foot` (Ajustes), respetando la estética del mockup v4 y la norma obligatoria del semáforo macOS (sin tocar `window.rs` ni medidas de cabecera).
2. **Globalidad sobre proyecto inactivo (RF-10, CA-02):** con `/repo/alfa` activo, Pulso muestra solicitudes (permiso, error, pausa) y actividad en ejecución de `/repo/beta` procedentes de `appState.permissionsBySession`, `appState.sessions`, `appState.sendErrBySession`, `appState.streamingBySession`, `appState.recentSessions` y `app.attention()`.
3. **Distinción semántica sin depender solo del color (UX-43, CA-04):** permiso (`Permiso`), aprobación H4 (`Aprobación`), incierto (`Incierto`), error (`Error`), pausa (`Pausada`), decisión (`Decisión`), propuesta (`Propuesta`) y ejecución (`Ejecutando`) llevan indicador visual y etiqueta textual propios. Una sesión bloqueada por permiso, en error o en pausa nunca se contabiliza como en ejecución. `Detenido` (`appState.halt`) y `Automatizaciones en pausa` (`globallyPaused()`) se distinguen explícitamente de la ejecución y del vacío válido (`Sin actividad`).
4. **Navegación segura al dueño (CA-02, CA-04):** al pulsar un permiso de `/repo/beta`, Pulso llama a `openSession(sid, projectId)` -> selecciona `/repo/beta` y abre la sesión `201` (`session_list` + `session_history`), seleccionándola en el lateral **sin** invocar `session_respond`, `permission_respond` ni `session_send`, y manteniendo el permiso pendiente hasta decisión explícita del usuario.
5. **Actualización sin recargar:** emitir un evento Tauri real `'session'` (`control_request`) para `/repo/beta` actualiza `section.pulso` y el contador (`3 pendientes`) en vivo sin recargar ni añadir polling.
6. **Accesibilidad y ancho reducido:** lista semántica `<ul>` con elementos `<li>` conteniendo botones nativos (`<button type="button">` sin sobrescribir `role`), activación real por teclado (`Enter`), `aria-label` descriptivo por elemento, `aria-live="polite"`, soporte de `prefers-reduced-motion: reduce` / `.calm`, y verificación en Chromium al ancho mínimo del lateral (`200px`) sin desbordamiento horizontal (`scrollWidth <= clientWidth`).
7. **Deduplicación de permisos activos y precedencia de fuente vigente:** un permiso activo presente en `attention` y `permissionsBySession` se proyecta una sola vez por su `requestId` canónico, conservando separados dos permisos distintos de la misma sesión; `recentSessions` no resucita ejecución ni pausa sobre sesiones ya presentes como `idle`/`done` en `core`/`world`.

## Límites y trabajo pendiente para cerrar RF-10

- **No se retira `Observar` (`src/next3/views/Observar.tsx`):** sigue disponible en el menú de herramientas porque concentra capacidades que aún no tienen ubicación alternativa con paridad demostrada:
  - **Equipo:** estado de entorno/sandboxes (`sbx`), salud de proveedores, lista global de encargos y pulso de decisiones de Jev.
  - **Jev:** modo por proyecto (`off`/`sombra`/`on`), congelar/olvidar aprendizaje T1, fijaciones activas y política de objetivo.
  - **Sesiones:** acciones directas de pausa y traspaso entre motores (`handoffSession`).
  - **Controles globales de parada:** botones `Detener todo` (`toggleHalt`) y `Pausar/Reanudar automatizaciones` (`controlActions.togglePause`) y acciones de aprobación directa desde el panel.
- **Clasificación H4 por texto traducido:** la distinción entre `Incierto` y `Aprobación` en avisos externos H4 (`h4-*`) depende actualmente del prefijo textual (`Reconcilia`) que emite `RealBackend.externalAttention()`; queda registrado como límite sin ampliar contratos H4 en este encargo.
- **Contratos compartidos acotados:** `src/app/store.ts`, `src/next3/data/real.ts`, `src/next3/types.ts` y `src/next3/styles.css` permanecieron intactos; en `src/next3/store.ts` solo se añadió `requestId` en la proyección local de `attention`.
- **Validación nativa macOS/Windows (.app):** esta entrega verifica compilación (`pnpm build`), pruebas Node y recorrido en Chromium con IPC controlado; no crea ni reemplaza la aplicación `.app` instalada.
