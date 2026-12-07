# H2 · Acta de Aceptación Visual, Funcional y Registro de Desviaciones

> [!CAUTION]
> **ACTA ANTERIOR INVALIDADA — GATE `G-H2` REABIERTO (2026-12-07 16:25)**
> La aceptación visual y funcional de H2 ha sido **rechazada** por el usuario tras comparar las dos aplicaciones nativas en macOS: aunque la arquitectura SolidJS está aprobada, la primera reconstrucción simplificó la identidad visual y redujo superficies interactivas de **Contraluz VI** a componentes genéricos.
>
> **Estado actual de `G-H2`:** **REABIERTO — En reconstrucción fiel de Contraluz VI sobre SolidJS (Draft PR #146).**
> - **Referencia visual y funcional preservada:** commit `73bf77d` (última versión aprobada de Contraluz VI antes de la retirada de `especimen.js`), montada en worktree de referencia `../filigranas-ide-worktrees/ref-contraluz6`.
> - **Seguridad de releases comprobada:** `.github/workflows/release.yml` se dispara exclusivamente por `workflow_dispatch` manual (con guarda `vars.RELEASES_ENABLED == 'true'`). No existe publicación automática desde `main` que pueda distribuir la versión visual rechazada.
> - **Desviación procedimental registrada (`DEV-H2-01`):** constan las fusiones anticipadas de **PR #144** (`73bf77d`, `2026-12-07T13:53:24Z`) y **PR #145** (`50385dd`, `2026-12-07T15:06:20Z`) previas a la aceptación visual/funcional completa. No se revertirá la migración a SolidJS ni se reescribirá el historial de Git; toda la reconstrucción fiel se entrega sobre **Draft PR #146** sin fusionar hasta nueva aceptación personal en ambas apps nativas.
