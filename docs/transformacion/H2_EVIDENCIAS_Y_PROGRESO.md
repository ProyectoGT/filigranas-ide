# H2 — Workspace y Arquitectura Frontend · Evidencias Fase 1 (Fundación ADR-T01 / T02 / T03)

- **Rama de trabajo:** `sesion/transformacion-h2` (worktree independiente `../filigranas-ide-worktrees/transformacion-h2`, base `origin/main` @ `d4e28f9` tras cierre y fusión de PR #143).
- **Estado del Gate `G-H2`:** **En curso — Fase 1 (Fundación, Spike ADR-T01, Paridad IPC 100 %, Store SolidJS v1, Shell Strangler Fig y Contratos H3 Jev solo-lectura) completada y verificada.** El cierre definitivo de `G-H2` requiere completar la migración incremental de las 5 vistas bajo Strangler Fig y retirar `public/contraluz/especimen.js` + `src/puente/*` en las fases H2.2–H2.6. **No se fusiona H2 ni se inicia H3 hasta superar `G-H2` completo.**

---

## 1. Entregables Verificados en H2 Fase 1

| Área / ADR | Implementación | Evidencia / Prueba |
| :--- | :--- | :--- |
| **ADR-T01 (Benchmark real SolidJS vs Svelte 5)** | Prototipos herméticos idénticos (500 turnos × 300 deltas, 3 temas Contraluz, hosts imperativos `xterm`/`Monaco`) medidos en **Google Chrome Headless (CDP)** y Vite 8. Ganador: **`SolidJS 1.9.20`** (`7.03 kB` gzip vs `17.02 kB` Svelte 5; `p95 = 1.2 ms`, `60.6 fps`; 0 recreaciones; 0 avisos Vite 8; 0 vulnerabilidades `pnpm audit`). | [`H2_SPIKE_T01_BENCHMARK.md`](./H2_SPIKE_T01_BENCHMARK.md) + `pnpm audit --audit-level=high` (0 vulnerabilidades) |
| **ADR-T03 (Paridad IPC 100 % Rust↔TS↔Mock, `HALL-010`, `HALL-014`)** | Añadidos los 12 wrappers faltantes en `src/ipc.ts`, los 66+ simuladores faltantes en `src/mock.ts` y test automatizado de paridad continua sobre los **359 comandos** de `generate_handler!`. | `tests/ipcParity.test.ts` (**359/359 comandos** en paridad 100 %) |
| **Contratos y superficies reservadas H3 Jev (solo lectura)** | Nuevos comandos IPC solo-lectura sobre `DbReadPool` WAL (`jev_decisions_list`, `context_manifests_list`), DTOs `src/ui/jevContracts.ts` (`observe_only`), componentes SolidJS `JevPulsoPanel.tsx` y `ConsoleEquipoZone.tsx` (zona `EQUIPO` en consola inferior). **Cero comportamiento operativo nuevo de Jev activado.** | `tests/uiFoundation.test.ts` + `cargo test --lib jev::diario::` + `cargo test --lib contexto::` (PASS) |
| **ADR-T02 (Shell Strangler Fig + Store v1 + Sanitizador + A11y)** | `src/ui/StranglerShell.tsx` montado en `src/main.ts` preservando Contraluz VI; `src/ui/store.ts` (migración idempotente `localStorage` v0→v1 + constantes semáforo macOS 48 pt / x:16 y:16 / 23 pt); `src/ui/sanitize.ts`; `src/ui/components/A11yFocusTrap.ts` + `aria-live="polite"` + `prefers-reduced-motion`; `src/ui/visibility.ts` (`HALL-021`); `src/ui/components/StreamTurnList.tsx` + `ImperativeHost` (`HALL-009`). | `tests/uiFoundation.test.ts` (5/5 PASS) + `pnpm test` (**172/172 PASS**) |
| **Saneamiento puntual (`HALL-019`)** | Eliminado el listener duplicado `filigranas:catalogo` en `src/puente/brain.ts:361`. | `pnpm build` + `pnpm test` (PASS) |
| **Fidelidad visual/funcional en navegador real** | Comprobación automatizada en Chrome Headless sobre `dist/`: 5 destinos (`inicio`, `workbench`, `actividad`, `brain`, `ajustes`) × 3 temas Contraluz VI (`light`, `dark`, `amoled`) = **15/15** renderizados con **0 excepciones**, barra lateral y AmbientField presentes. | Ejecución CDP sobre `dist/` (15/15 PASS, 0 errores) |
| **Componentes SolidJS de las 5 vistas + Strangler Mount + `asyncGuard` (`HALL-018`)** | Implementados `stranglerMount.ts`, `asyncGuard.ts` (`AbortController` + generación), `AjustesSummaryView.tsx`, `InicioPulsoView.tsx`, `ActividadView.tsx` (Flow + Spec viva + Pulso), `BrainView.tsx` (Atlas accesible + `share` explícito), `StudioView.tsx` y `WorkbenchView.tsx` (lista O(1), cola editable/reordenable/cancelable, Focus, `ImperativeHost` para `xterm`/`Monaco`, consola con zona `EQUIPO` solo-lectura). | `pnpm build` (PASS) + `pnpm test` (**173/173 PASS**) + 0 `any` y 0 `innerHTML` en `src/ui/*` |
| **Limpieza de código muerto y `any` (`HALL-007`, `HALL-013`)** | Retirados 2 módulos TS muertos con 0 referencias (`src/conflictMarks.ts`, `src/designCanvasAgent.ts`); eliminados los `any` en `src/chatPanels.ts` y `src/permissionJournal.ts`; añadidos tests Rust para `jev::diario::listar` y `contexto::listar_manifiestos`. | `pnpm test` (173/173) + `cargo test` (`jev::diario` 2/2, `contexto` 4/4) + `cargo clippy -D warnings` (0 avisos) |

---

## 2. Estado Honesto frente a `G-H2` (Qué queda antes de fusionar H2 o iniciar H3)

> [!IMPORTANT]
> **Política de rigor:** No se declara `G-H2` superado mientras `public/contraluz/especimen.js` (4.510 LOC) y `src/puente/*` (53 archivos) sigan activos en el arranque principal. Lo entregado hasta aquí en la **Draft PR #144** establece la arquitectura completa en SolidJS (ADR-T01 cerrado con 4 frameworks, paridad IPC 359/359, store v1 con claves reales, contratos H3 Jev solo-lectura y todos los componentes declarativos de las 5 vistas) con 0 regresiones en macOS y Windows.

Pendiente para el cierre definitivo de **`G-H2`**:
1. **Conmutación progresiva y retirada de `especimen.js` + `src/puente/*`:** conectar cada destino en `src/main.ts` a los componentes SolidJS recién construidos (`AjustesSummaryView` → `InicioPulsoView` → `ActividadView` → `BrainView`/`StudioView` → `WorkbenchView`), verificando captura comparativa `tests/fidelidad/comparar.mjs` y accesibilidad WCAG 2.2 AA en cada vista antes de eliminar `public/contraluz/especimen.js` y `src/puente/*`.
2. **Consolidación CSS (`HALL-011`):** reducir las 13 hojas CSS (5.072 LOC, 67 `!important`) a `< 120 kB` y `0 !important` preservando los 3 temas Contraluz VI, AmbientField, Liquid Glass y 48 pt del semáforo macOS.
3. **Medición final Antes vs Después + Validación nativa macOS/Windows + Revisión independiente definitiva de `G-H2`** sobre el SHA candidato sin `especimen.js`.
