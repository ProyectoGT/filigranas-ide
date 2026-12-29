# Retomar el front Contraluz IV.2

Rama `feat/front-contraluz`. Sin merge y sin PR: abrirlos necesita la autorización del usuario.
Commits a nombre de BilalGates <169471003+BilalGates@users.noreply.github.com>, sin trailers Co-Authored-By. Todo en español.

## Objetivo y regla número uno

La app tiene que ser IDÉNTICA al Artifact «Contraluz IV.2 Resonancia» (https://claude.ai/artifact/TjAEvnzL1bs5r5xANFDUVN).
Plan por fases: https://claude.ai/artifact/X2bZ9kLJoGHKMdiiGXQwjZ. Trama se eliminó por completo. Sin React, en TypeScript.
Las pantallas o funciones que no salen en el Artifact se crean con el mismo estilo (marcado y clases del Artifact, sin CSS nuevo salvo `src/puente/nativo.css`).

## Arquitectura (léelo antes de tocar nada)

- `public/contraluz/especimen.js` es el guion del Artifact, **sin editar**, y se carga como script clásico. Es la vista.
  - Sus `const` de nivel superior (S, ACT, PROJECTS, PROVIDERS, FILES, ARTIFACTS, TIMELINE, BRAIN_OTHER, ATLAS_EDGES, ATLAS_SECT, ISO_SMALL, `task`, `reduceMotion`…) **no** son propiedades de `window`. Se declaran en `src/puente/globales.d.ts` y se mutan en el sitio (`splice`, nunca reasignar).
  - Sus `function` sí son propiedades de `window`: el puente las sustituye (`Object.assign(window, {...})`) y el guion las llama por nombre.
  - Ojo con las reasignaciones internas (por ejemplo, `renderBrain = function…` guarda la original en una `const`): hay que sustituir la función entera.
- `src/contraluz/contraluz.css` es el CSS del Artifact y **no se edita**.
- `src/puente/*.ts` conecta cada zona con el núcleo (Tauri). `src/main.ts › arrancar()` monta los módulos en orden.
- `src/puente/ciclo.ts`:
  - `alPintar` se ejecuta antes de cada `render()`.
  - `trasPintar` se ejecuta después.
  - `pintarPronto` agrupa los pintados.
- IDs:
  - Proyectos: `p1…`.
  - Sesiones reales: `c{n}`.
  - Project Manager: `pm-{pid}`.
  - Borradores: `n…`.
  - Permisos: `q{requestId}`.
  - Tareas: `T-{n}`.
  - Recuerdos: `m{id}`; inferencias: `i{id}`.
- Modos de ejecución:
  - En Tauri corre el puente.
  - En un navegador sin Tauri se ve el Artifact puro.
  - `?nucleo=simulado` en dev (puerto 1420) usa el núcleo simulado de `src/mock.ts`.

## Cómo verificar

1. `pnpm exec tsc --noEmit -p .` comprueba los tipos.
2. `pnpm test` ejecuta las pruebas unitarias (39 en verde). `cd src-tauri && cargo test --lib` (276 en verde).
3. Fidelidad: `pnpm build`, luego `pnpm exec vite preview --port 4173`, luego `node tests/fidelidad/comparar.mjs` (20 estados, todos idénticos).
   - Antes, mata las previsualizaciones viejas: `ps aux | grep "vite.js preview"`. `pkill -f "vite preview"` no las encuentra.
4. `cd src-tauri && cargo check`.
5. Comprobación visual: scripts de Playwright contra `http://localhost:1420/?nucleo=simulado`, con capturas que se revisan a mano.

## Hecho (por commits)

- **Fases 0–3:**
  - Marco nativo.
  - Inicio.
  - Workbench: conversación Claude y Codex, proveedores y cuotas, modos de permiso, Hilos, menú de proyecto, Archivos, Observar, Revisión, terminales PTY, Entorno, Navegador nativo, Studio y bobina de contexto con tokens reales.
- **Fase 4 · Actividad:**
  - `src/puente/actividad.ts` vuelca `task_flow` en `S.tasks`.
  - Flujo con el eje de hora real: filas por agente, lo pendiente a lápiz por huecos, commits y PR de las sesiones.
  - Lista, Cronología y ficha de tarea: aceptar con evidencia, iniciar, detener y pedir corrección.
  - `src/puente/cambios.ts`:
    - Línea de entrega real: estado de Git, log, `pr_list_repo`, `pr_detail` y comprobaciones de CI.
    - Historial con carriles.
    - Diff por commit (`git_diff_ref`).
    - Integración con la revisión con código del núcleo (`pr_review_merge_number` y luego `pr_merge`).
- **Fase 5 · Brain:**
  - `src/puente/brain.ts` lee recuerdos (`brain_search` más la validez de `brain_graph`), relaciones (`brain_links`) e inferencias.
  - Biblioteca y Atlas con contexto: tareas, conversaciones y agentes.
  - Notas nuevas y edición con versión.
  - «Archivar» pone `validUntil` a ahora.
  - Aprobar o descartar propuestas.
  - Brain de otro proyecto en solo lectura (D05).

- **Fase 6 · Ajustes** (`src/puente/ajustes.ts`):
  - Proveedores con su estado real; «Probar conexión» usa el comando nuevo `provider_probe` (ACP en Antigravity, `--version` en Claude y Codex).
  - Jev: origen (local, en sombra, API con consentimiento), criterio, credencial en el almacén del sistema y uso.
  - Roles: permiso real del Project Manager, skills por rol e instrucciones que reciben los agentes.
  - Extensiones del catálogo real: instalar, autorizar, activar, actualizar, revertir y desinstalar.
  - Datos: copiar diagnóstico local. Acerca de: versión, canal y actualizaciones (`update_*`).
  - Preferencias de apariencia guardadas en este equipo. Fuera la «Simulación del espécimen».
- **Remates de Brain:** referencia `brain://<proyecto real>/…`, menú contextual propio y ámbito con `alPintar` (sin `setInterval`).
- **Fase 7** (`src/puente/extras.ts`, `src/puente/salud.ts`):
  - Preparar y publicar PR (`pr_draft` → revisión con código → `pr_publish`) desde la etapa PR.
  - Conectar GitHub con el flujo de dispositivo (etapa PR y Ajustes · Proveedores).
  - Clonar con el comando nuevo `project_clone` (dueño/repo, https o git@) en la carpeta de proyectos.
  - Guarda de cierre: `editor_unsaved` + evento `close-guard`; Guardar, Conservar borrador (se recupera al reabrir) o Descartar; luego `close_confirmed`.
  - Windows: controles de ventana a la derecha (`.wctl` en `nativo.css`) y atajos con Ctrl. La barra conserva su rejilla sin semáforo.
  - Salud del código en la etapa Tests: comprobaciones, hallazgos y resolución con motivo.
  - Inicio con el espacio vacío: bienvenida con elegir carpeta y clonar; ningún destino se rompe sin proyectos.
- **Flecos (2026-12-01):**
  - Integrar una sesión aislada en el proyecto desde Cambios (`session_integrate`); si choca, integrar fusionando y hoja de conflictos con «Pedir al Project Manager»; luego borrar rama y worktree (`session_cleanup`).
  - «Capacidades…» en el menú de sesión: tipo de tarea, extensiones elegidas, quitar y añadir (`capabilities_*`).
  - Política de cada extensión por rol en su ficha de Ajustes (`extensions_policies`, `extensions_set_policy`).
  - «Eliminar historial…» real con el comando nuevo `session_history_delete` (Claude).
  - Terminales «en ejecución» con el comando nuevo `pty_busy` (orden en primer plano).
- **Últimos límites (2026-12-01):**
  - Artefactos (`src/puente/artefactos.ts`): planes de trabajo (`task_flow`) y capturas de Studio (`design_*`) en Objeto, Hilos e Inicio, con versión, estado y aprobación reales.
  - Terminales «en ejecución» también en Windows (procesos hijos del shell).
  - «Eliminar historial…» para Claude (transcript), Codex (archivo `rollout-…jsonl` del hilo) y ACP (transcript de Filigranas).
- **Fase 8 (parte hecha en la nube):** 276 pruebas de Rust y 39 de TypeScript en verde, `cargo check` limpio y fidelidad idéntica en los 20 estados.

## Pendiente, en este orden

1. **Validación nativa en el Mac del usuario** (no se puede hacer en la nube):
   - `pnpm tauri dev` desde un worktree aparte. No tocar `~/repositorios/filigranas-ide` ni sustituir el `.app` instalado sin autorización.
   - Revisar: semáforo y arrastre, ⌘Q con un archivo sin guardar, Probar conexión de cada proveedor, Conectar GitHub, Preparar PR en una rama de prueba, Clonar, Actualizaciones.
   - Windows: probar los controles de ventana y el cierre con archivos sin guardar.
2. **Por validar en Windows:** `pty_busy` usa una instantánea de procesos (hijos del shell); se comprobó que compila contra `windows-sys` para `x86_64-pc-windows-msvc`, no en una máquina real.
3. **PR y merge:** solo con la autorización del usuario.

## Restaurar la rama si el contenedor se perdió

En `/mnt/project-files/contraluz/` hay un bundle (`feat-front-contraluz.bundle`):

```
git fetch /ruta/feat-front-contraluz.bundle feat/front-contraluz:feat/front-contraluz
```
