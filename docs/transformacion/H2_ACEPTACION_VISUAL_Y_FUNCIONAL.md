# H2 · Acta de Aceptación Visual, Funcional y Registro de Desviaciones

> [!CAUTION]
> **ACTA ANTERIOR INVALIDADA — GATE `G-H2` REABIERTO (2026-12-07 16:25)**
> La aceptación visual y funcional de H2 ha sido **rechazada** por el usuario tras comparar las dos aplicaciones nativas en macOS: aunque la arquitectura SolidJS está aprobada, la primera reconstrucción simplificó la identidad visual y redujo superficies interactivas de **Contraluz VI** a componentes genéricos.
>
> **Estado actual de `G-H2`:** **REABIERTO — En reconstrucción fiel de Contraluz VI sobre SolidJS (Draft PR #146).**
> - **Referencia visual y funcional preservada:** commit `73bf77d` (última versión aprobada de Contraluz VI antes de la retirada de `especimen.js`), montada en worktree de referencia `../filigranas-ide-worktrees/ref-contraluz6`.
> - **Seguridad de releases comprobada:** `.github/workflows/release.yml` se dispara exclusivamente por `workflow_dispatch` manual (con guarda `vars.RELEASES_ENABLED == 'true'`). No existe publicación automática desde `main` que pueda distribuir la versión visual rechazada.
> - **Desviación procedimental registrada (`DEV-H2-01`):** constan las fusiones anticipadas de **PR #144** (`73bf77d`, `2026-12-07T13:53:24Z`) y **PR #145** (`50385dd`, `2026-12-07T15:06:20Z`) previas a la aceptación visual/funcional completa. No se revertirá la migración a SolidJS ni se reescribirá el historial de Git; toda la reconstrucción fiel se entrega sobre **Draft PR #146** sin fusionar hasta nueva aceptación personal en ambas apps nativas.


## Reconstrucción fiel de Contraluz VI sobre SolidJS (pendiente de aceptación personal)

- **Identidad visual recuperada (0 `!important`, tokens y componentes Contraluz VI en `src/styles/tokens.css` y `src/styles/contraluz-components.css`):**
  - **Inicio VI (`src/app/views/InicioView.tsx`):** reconstruido según la captura aprobada de Contraluz VI — lienzo completo sin barra lateral (`.win.no-sidebar`), barra superior limpia (`filigranas` en `Instrument Serif` cursiva + `Ir, buscar o ejecutar ⌘K`), rail lateral con tecla táctil elevada y `Ajustes` anclado abajo, y los **3 módulos Marshall `.amp`**:
    - `01 DÓNDE LO DEJASTE`: tarjeta LCD oscura `.h6-resume` con ruta mono, título serif, `Continuar ↩`, `DESDE TU ÚLTIMA VISITA` y proyectos recientes.
    - `02 QUÉ NECESITA TU ATENCIÓN`: estado tranquilo o intervenciones reales con acceso `Pulso ⌘.`.
    - `03 QUÉ PODEMOS HACER AHORA`: compositor de intención con placeholder `Instrument Serif` cursiva, sugerencia viva (`suggestMode`), selector de proyecto, `Empezar` y `+ Crear un proyecto desde una intención`.
  - **Consola inferior Marshall 3 zonas (`src/app/components/BottomConsole.tsx`):** `EQUIPO` + LED + LCD `00 EN MARCHA` + `□ DETENER` | `Terminal` (xterm + PTY `Channel<PtyEvent>` sin reinicializaciones) / `Servicios` / `Problemas` + estado de proyecto | indicador LCD `● Nada te espera`.
  - **Superficies completas preservadas sobre SolidJS:** Workbench (compositor flotante `.composer.inst` con tornillos, `.cdeck`, muescas `.detent`, `.grille`, `.send-orb`, `/modelo`, `/permisos`, splits, Monaco reactivo), **Entrega** (cadena visual de 6 etapas + `unifiedDiff` + Larry), **Studio** (lienzo interactivo con anotación por arrastre + viewports + brief), **Flow** (Lista / Cronología / Dependencias SVG + Spec viva + Pulso Jev `observe_only`), **Brain** (Atlas interactivo 4 cuadrantes `mapPositions` + Lista + Detalle + inferencias explícitas `share`), **Ajustes** (panel metálico `.panel4` con LCD + interruptores `.rocker` + 3 temas + Entorno/Sandboxes/Remoto/Inbox/Actualizaciones) y **Focus**.
- **Capturas actualizadas (`docs/transformacion/h2-comparativas/`):** `despues-inicio-light-1440x900.png`, `despues-inicio-dark-1440x900.png`, `despues-inicio-amoled-1440x900.png`, `despues-workbench-dark-1440x900.png` y `despues-workbench-dark-960x700.png` (capturadas en Chrome Headless sobre el build de producción; la aceptación definitiva queda sujeta a la comprobación personal del usuario con ambas aplicaciones nativas macOS abiertas en paralelo).
