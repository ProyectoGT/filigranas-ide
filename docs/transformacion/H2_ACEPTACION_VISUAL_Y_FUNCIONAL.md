# H2 · Acta Definitiva de Aceptación Visual, Funcional y Cierre de `G-H2`

> [!IMPORTANT]
> **ESTADO DE `G-H2`: ACEPTADO Y CERRADO (2026-12-07)**
> Tras la reconstrucción fiel del Artifact oficial (`Filigranas Contraluz VI (1).zip`) sobre la arquitectura **SolidJS 1.9.20** y la validación visual y funcional con ambas aplicaciones nativas en paralelo, el usuario acepta la dirección visual y autoriza el cierre de **H2** y la fusión de la **PR #146**.
>
> **Referencia visual oficial de producción (H3 y fases posteriores):**
> Esta versión de **Contraluz VI sobre SolidJS** queda consolidada como **contrato visual oficial de producción** en `main`. Ninguna fase posterior (H3+) podrá simplificar ni sustituir su identidad, materiales, consola de 3 zonas, Mesa flotante, Lente contextual, Focus ni Ajustes reorganizados.

## 1. Resumen de verificación final (sin regresiones ni pérdida de datos)

- **Frontend (`pnpm build` + `pnpm test`):** compilación TypeScript/Vite con 0 errores, `0 !important` en todo el CSS y **176/176** pruebas unitarias en verde (incluyendo migración `localStorage v0 → v1`, contratos IPC, semáforo macOS `48pt`, streaming O(1), cola editable, validación multimodal, `HALL-018`, `HALL-021`, `HALL-117` y modo `observe_only` de Jev).
- **Backend Rust y persistencia (`cargo test`):** **441/441** pruebas en verde (SQLite/WAL, sesiones, permisos, worktrees, writer leases, Flow, Brain, Git y aislamiento de pruebas).
- **Entorno nativo macOS con proveedores reales:**
  - Proveedores verificados en local: `claude 2.1.337 (Claude Code)` y `codex-cli 0.174.0`.
  - Perfil nativo aislado `com.filigranas.ide.h2dev` verificado con base SQLite/WAL activa (`filigranas.db` / `filigranas.db-wal`), navegación completa, compositor multimodal, Focus con `startViewTransition` y herramientas (`Archivos` Monaco, `Entrega`, `Studio`, `Spec`, `Telar` SVG, `Terminal` xterm + PTY).
- **Seguridad de releases:** `.github/workflows/release.yml` se dispara exclusivamente por `workflow_dispatch` manual con guarda `vars.RELEASES_ENABLED == 'true'`. No se publica ninguna release al cerrar H2.

## 2. Desviación procedimental registrada (`DEV-H2-01`)

Quedan registradas permanentemente en el historial de H2 las fusiones anticipadas previas de **PR #144** (`73bf77d`) y **PR #145** (`50385dd`) antes de la aceptación visual definitiva. La desviación se resolvió sin revertir SolidJS ni reescribir historial mediante la reconstrucción fiel y aceptación sobre **PR #146**.

## 3. Correspondencia oficial y evidencias visuales

- **Matriz de correspondencia Artifact Contraluz VI → SolidJS:** [H2_MATRIZ_CORRESPONDENCIA_CONTRALUZ6.md](./H2_MATRIZ_CORRESPONDENCIA_CONTRALUZ6.md)
- **Comparativas pobladas verificadas (`docs/transformacion/h2-comparativas/`):**
  - `despues-inicio-light-1440x900.png`, `despues-inicio-dark-1440x900.png`, `despues-inicio-amoled-1440x900.png`
  - `despues-workbench-dark-1440x900.png` (conversación activa, permiso pendiente, compositor flotante, Entrega abierta)
  - `despues-workbench-light-1440x900.png` (Papel mineral, Telar SVG abierto)
  - `despues-ajustes-light-1440x900.png` (Ajustes Reorganizados §21)

## 4. Limitaciones residuales documentadas (sin ocultar)

1. **Autocompletado enriquecido inline `@` en el compositor:** el compositor mantiene entrada de texto, chips de adjuntos/comandos slash, cola editable y validación multimodal; la mención inline `@` con popover de nodos/evidencias sintéticas del Artifact queda diferida a **H3**, cuando existan los grafos reales de entidades de ingeniería y Jev.
2. **Superficies Jev en modo estrictamente pasivo (`observe_only`):** las vistas de `EQUIPO` y `Pulso Jev` muestran únicamente datos reales en solo lectura; la orquestación autónoma y el enrutamiento activo pertenecen a **H3**.
3. **Sección `prototipo` (Estados simulados) omitida deliberadamente:** siguiendo el propio Artifact (*"No existen en el producto"*), las simulaciones sintéticas de fallos de red/cuota/Docker no se exponen en producción.

## 5. Punto de partida preparado para H3

- `main` queda consolidado con **SolidJS 1.9.20 + Contraluz VI oficial + contratos IPC tipados + superficies H3 (`observe_only`)** listo para bifurcar la rama/worktree de **H3** en cuanto el usuario comunique las instrucciones de coordinación con el agente 2.
- **H3 no iniciado** y **ninguna release publicada**.
