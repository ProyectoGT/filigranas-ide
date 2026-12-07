# H2 · Acta de Aceptación Visual, Funcional y Registro de Desviaciones

- **Fecha:** 2026-12-07
- **Rama de trabajo:** `sesion/transformacion-h2` (`../filigranas-ide-worktrees/transformacion-h2`)
- **Base de integración en `origin/main`:** `50385dd`

---

## 1. Registro Explícito de Desviaciones del Procedimiento de Aceptación

> [!WARNING]
> **Desviación procedimental registrada (`DEV-H2-01`):**
> - **PR #144** (`feat(ui): H2 Fase 1 — ADR-T01, paridad IPC 359/359, store v1 y componentes SolidJS`, SHA `c628338`) fue fusionada en `origin/main` (`73bf77d`) el `2026-12-07T13:53:24Z` por `BilalGates` **antes** de completar la retirada definitiva del frontend legacy y la aceptación visual/funcional completa de `G-H2`.
> - **PR #145** (`feat(ui): H2 completo — migración íntegra a SolidJS Contraluz VI, retirada de especimen.js/puente y cierre G-H2`, SHA `14af30f`, con los 3 checks de CI en verde) fue fusionada en `origin/main` (`50385dd`) el `2026-12-07T15:06:20Z` por `BilalGates` **antes** de ejecutar la prueba manual en la app nativa macOS y la comparativa visual Antes/Después.
> - **Acción correctiva:** Los ajustes de paridad funcional, las comparativas visuales Antes/Después y este acta se entregan sobre una rama/PR en borrador separada sin fusionar, manteniendo bloqueados cualquier merge adicional, publicación de release o inicio de H3 hasta autorización expresa.

---

## 2. Estado de Checks de CI y Resolución de Observaciones Independientes

- **Checks de CI verificados en verde sobre `14af30f` (PR #145):**
  - `CI/Dependency security`: **SUCCESS** (32s)
  - `CI/Desktop (macos-15)`: **SUCCESS** (3m57s)
  - `CI/Desktop (windows-2025)`: **SUCCESS** (5m02s — 176/176 tests TS + compilación y tests Rust)
- **Observaciones de la revisión independiente `G-H2` (todas resueltas):**
  1. `tests/ipcContract.test.ts`: soporta genéricos anidados, valida claves reales de `invoke(...)` frente a firmas Rust y usa `fileURLToPath` para compatibilidad Windows.
  2. `src/app/domain/sessionProtocol.ts`: normaliza streaming, permisos e historial reales de Claude Code (`stream_event`, `assistant.message.content`, `control_request.request`) y ACP (`update` `agent_message_chunk`, `permission`), con limpieza de permisos en `exit`, `paused` y `error`.
  3. `BottomConsole.tsx`: enlace reactivo `createEffect` a PTY real (`pty.open/write/resize/close`) incluso en arranque en frío sin proyecto persistido, y limpieza de listeners de arrastre en `onCleanup`.
  4. `WorkbenchView.tsx`: Monaco sincronizado reactivamente con `appState.openFile` y propagación de ediciones (`onDidChangeModelContent`/`input` → `updateOpenFileContent`).
  5. `store.ts`: despacho automático de cola (`queuedBySession`) al finalizar turno en `finishStream`, hidratación y resolución en `permissionJournal`, y limpieza de estado al cambiar de proyecto.
  6. `App.tsx`: protección `HALL-117` de atajos globales frente a IME, `.monaco-editor` y `.xterm`.
  7. `tests/solidApp.test.ts`: fixtures alineados 100 % con `JevDecisionRecord` y `ContextManifestRecord` sin casts `as never`.

---

## 3. Matriz de Paridad Funcional (Anterior `especimen.js` + `puente/*` vs Nuevo SolidJS)

| Capacidad | Estado en H2 SolidJS | Notas / Diferencias residuales |
| :--- | :--- | :--- |
| **5 vistas principales (`Inicio`, `Workbench`, `Actividad`, `Brain`, `Ajustes`)** | Operativas | Datos reales vía `src/ipc.ts` (359/359 comandos) |
| **Workspace multi-panel (`chatPanels.ts`) y Focus** | Operativo | Divisiones horizontales/verticales (`chat-split-row`/`column`), `⌘⇧F` |
| **Streaming real + Markdown + Permisos (Claude Code y ACP)** | Operativo | Renderizado declarativo de Markdown (`partesDeMarkdown`, 0 `innerHTML`), `StreamTurnList` O(1), tarjetas de permiso con alcance `once`/`session` |
| **Compositor multimodal + Cola de mensajes** | Operativo | Imágenes/archivos (`validarAdjuntos`, guardia de visión, IME, bloques ordenados), cola editable/reordenable/cancelable con envío automático al cierre de turno |
| **Sesiones y agentes** | Operativo | Selector de motor (`claude`, `codex`, `gemini`, `opencode`) en Sidebar, selector de esfuerzo (`Bajo`/`Medio`/`Alto`/`Máximo`), selectores `/modelo` y `/permisos`, subsesiones y pausa |
| **Editor Monaco + Diff Unificado + Larry** | Operativo | Árbol de archivos + Monaco sincronizado (lectura/guardado), `unifiedDiff` línea a línea (`+`/`-`) y propuestas/commits locales de Larry |
| **Terminales (`xterm.js` + PTY)** | Operativo | Conectado a `pty.open/write/resize/close` en app nativa con `ResizeObserver` y `ImperativeHost` (0 reinicializaciones); eco local solo en vista previa sin Rust |
| **Flow, Living Spec, Studio y Brain** | Operativos | Tareas/planes/filtros, especificación viva, pantallas de Studio, búsqueda Brain, creación de recuerdos y aprobación explícita de inferencias con `share` |
| **Entorno (Sandboxes `sbx`, Remote, Bandeja de ideas, Proveedores, Actualizaciones)** | Operativos | Panel integrado en Ajustes con diagnóstico `sbx`, estado Remote, comprobación de proveedores (`providers.probe`), bandeja de ideas (`inbox.save`/`promoteToTask`) y `updateCheck` |
| **Superficies H3 Jev (`Pulso`, `EQUIPO`)** | Solo lectura (`observe_only`) | Proyectan `jev_decisions_list` y `context_manifests_list` sin activar autonomía H3 |
| **Diferencias visuales / limitaciones residuales** | Conocidas y acotadas | 1) Algunas pantallas secundarias avanzadas del puente heredado (editor visual de canvas Studio con regiones arrastrables, panel gráfico de grafo SVG de Brain y diálogo completo de emparejamiento Remote/Dokploy/Cloudflare) exponen ahora vista de estado/lista consolidada en lugar de sus modales heredados completos; 2) el historial largo (>500 turnos) usa render O(1) sin ventana virtualizada; 3) las capturas de `Antes` en modo navegador muestran los datos embebidos del Artifact (`especimen.js`) mientras que `Después` ejecuta el núcleo simulado `src/mock.ts`. |

---

## 4. Comparativas Visuales Antes vs Después (`docs/transformacion/h2-comparativas/`)

Capturadas en **Google Chrome Headless CDP** (`deviceScaleFactor: 2`) sobre `dist/` en idénticas dimensiones y temas:
- **Grafito (`1440×900`):** `antes-inicio-dark-1440x900.png` vs `despues-inicio-dark-1440x900.png`
- **Claro · Papel mineral (`1440×900`):** `antes-inicio-light-1440x900.png` vs `despues-inicio-light-1440x900.png`
- **Negro profundo (`1440×900`):** `antes-inicio-amoled-1440x900.png` vs `despues-inicio-amoled-1440x900.png`
- **Workbench (`1440×900`):** `antes-workbench-dark-1440x900.png` vs `despues-workbench-dark-1440x900.png`
- **Workbench compacto (`960×700`):** `antes-workbench-dark-960x700.png` vs `despues-workbench-dark-960x700.png`

---

## 5. Diferenciación de Entornos de Verificación

| Entorno | Qué se ha verificado |
| :--- | :--- |
| **Pruebas unitarias/contrato (Node `pnpm test`)** | 176/176 PASS: paridad IPC 359/359, claves `invoke(...)` vs Rust, protocolo Claude/ACP, compositor multimodal, guardia de visión, store v1, sanitización y visibilidad. |
| **Navegador real (Chrome Headless CDP sobre `dist/`)** | Arranque (`13.5–16.1 ms`), 316 nodos DOM, 5 vistas × 3 temas Contraluz VI, comparativas Antes/Después, 0 reinicializaciones `xterm.js`/Monaco, paleta `⌘K` + `Escape`, semáforo macOS `48 px` y 0 errores JS. |
| **CI GitHub Actions (`macos-15` y `windows-2025`)** | Compilación completa frontend + Rust Tauri, tests TS + Rust y auditoría de dependencias en verde en ambas plataformas. |
| **Aplicación nativa macOS (`pnpm tauri dev` desde worktree H2)** | Lanzada en vivo desde `../filigranas-ide-worktrees/transformacion-h2` (sin tocar `/Applications/Filigranas.app`) para aceptación visual y funcional directa del usuario. |
