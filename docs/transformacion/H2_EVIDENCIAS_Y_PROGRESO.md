# H2 — Workspace y Arquitectura Frontend · Evidencias Completas y Cierre de Candidata `G-H2`

- **Rama candidata:** `sesion/transformacion-h2` (worktree independiente `../filigranas-ide-worktrees/transformacion-h2`, **Draft PR #144**).
- **Base de integración confirmada (H1 + OA-H1):** `origin/main @ d4e28f9` (PR #143 fusionada, verificada y aceptada documentalmente incluyendo los 7 commits del agente 2, aislamiento `GIT_*`, `reqwest`+`rustls` y mitigación RustSec `serde_json 1.0.157`).
- **Estado del Gate `G-H2`:** **REABIERTO (2026-12-07 16:25)** — Aceptación visual/funcional anterior invalidada; reconstrucción fiel de Contraluz VI sobre SolidJS en curso en **Draft PR #146** tomando `73bf77d` como referencia visual y funcional directa. **No se fusiona, no se publica release ni se inicia H3 hasta autorización expresa.**

---

## 1. Sustitución Completa del Frontend Legacy (Inventario Exacto de Código Retirado)

Se ha completado la sustitución íntegra del Artifact legacy y de las capas de parches DOM por una única aplicación declarativa SolidJS 1.9.20 bajo Contraluz VI:

| Bloque retirado | Archivos eliminados | LOC eliminadas | Sustitución real en H2 |
| :--- | :---: | :---: | :--- |
| `public/contraluz/especimen.js` | 1 | `4.510` | `src/app/App.tsx` + `src/app/views/*` + `src/app/components/*` |
| `src/puente/*` (capas de parches DOM y CSS heredado) | 53 | `13.101` | `src/app/store.ts` (único propietario), `src/app/events.ts`, `src/app/domain/*`, `src/composerAttachments.ts` |
| `src/contraluz/*.css` (5 hojas CSS legacy) | 5 | `3.804` | `src/styles/fonts.css` (OFL WOFF2 preservadas), `src/styles/tokens.css`, `src/styles/app.css` (**0 `!important`**) |
| Andamiaje temporal Strangler Fig (`src/ui/views/*`, `StranglerShell.tsx`, `stranglerMount.ts`) | 8 | `~740` | Reemplazado por la app SolidJS definitiva en `src/app/` |
| Módulos TS muertos (`src/conflictMarks.ts`, `src/designCanvasAgent.ts`) | 2 | `~180` | Retirados (0 referencias) |
| **Total retirado** | **69 archivos** | **~22.335 LOC** | **0 convivencia legacy; `index.html` sin `especimen.js`** |

---

## 2. Capacidades y Garantías Verificadas en H2

| Área / Requisito | Implementación definitiva | Evidencia |
| :--- | :--- | :--- |
| **ADR-T01 (Elección SolidJS)** | Benchmark real de 4 frameworks (SolidJS, Svelte 5, Preact, Lit) en Chrome Headless CDP + Vite 8. | [`H2_SPIKE_T01_BENCHMARK.md`](./H2_SPIKE_T01_BENCHMARK.md) |
| **Propietario único de estado, montaje y eventos** | `src/app/store.ts` (`createStore` + migración `localStorage` v0→v1 con claves reales Contraluz VI), `src/app/events.ts` (hub Tauri único + protocolo real Claude Code/ACP `sessionProtocol.ts` + `createVisibilityPoller` + `createAsyncLoadGuard`), `src/main.ts` (`__filigranasDebug` acotado a `import.meta.env.DEV`), atajos protegidos frente a IME/Monaco/`xterm.js` (`HALL-117`). | `pnpm test` (**176/176 PASS**) |
| **Contraluz VI intacto** | 3 temas (`Claro / Papel mineral`, `Oscuro / Grafito`, `Negro profundo`), `AmbientField`, `Liquid Glass`, consola inferior Marshall `.e3-con`, Focus, Corredera, iconos monocromos, colores semánticos, Calma, Ritmo y **semáforo macOS 48 pt**. | 8 capturas PNG reales en `docs/transformacion/h2-evidencias/` |
| **Workbench avanzado** | Multi-panel (`chatPanels.ts` con `chat-split-row`/`chat-split-column`), streaming O(1) (`StreamTurnList`), compositor multimodal (`composerAttachments.ts`, `composerRefs.ts`, guardia de visión, rollback atómico, IME), cola editable/reordenable/cancelable con despacho automático al cerrar turno, selectores `/modelo` y `/permisos`, permisos por sesión hidratados con `permissionJournal`, Monaco sincronizado en lectura/escritura y `xterm.js` conectado a PTY (`pty.open/write/resize/close`) en `ImperativeHost` con **0 reinicializaciones**. | `tests/chatPanels.test.ts`, `tests/composerAttachments.test.ts`, `tests/v13VisionGuard.test.ts`, `tests/solidApp.test.ts`, CDP (`xtermInitCount: 1`, `monacoInitCount: 1`) |
| **Contratos IPC extremo a extremo** | Paridad **359/359** Rust↔TS↔Mock + verificación de parámetros Rust `#[tauri::command]` vs `src/ipc.ts` + `AppError` tipado (`src/app/ipcTyped.ts`). | `tests/ipcParity.test.ts`, `tests/ipcContract.test.ts` |
| **Superficies H3 Jev en modo solo-lectura (`observe_only`)** | `jev_decisions_list` y `context_manifests_list` sobre `DbReadPool` WAL, `JevPulsoPanel` en Inicio/Actividad y zona `EQUIPO` en consola inferior, sin activar autonomía H3. | `tests/solidApp.test.ts`, `cargo test` (`jev::diario` 2/2, `contexto` 4/4), CDP (`data-jev-mode="observe_only"`) |
| **Calidad, seguridad y compilación** | `pnpm build` (1.25s, 0 errores TS), `pnpm audit --audit-level=high` (0 vulnerabilidades), `cargo clippy --locked --offline --all-targets -- -D warnings` (0 avisos). | Verificado local y en CI GitHub Actions |
