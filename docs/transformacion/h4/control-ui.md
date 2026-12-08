# Evidencias H4.9 · Interfaz de control (kill-switch, supervisión de Jev y aprobaciones)

Rama: `sesion/h4-control-ui` → `sesion/transformacion-h4` (base `90ace13`).

## 1. Implementado

Superficie compacta en `src/app/control/` sin nueva identidad visual, usando exclusivamente los tokens de Contraluz VI (`src/styles/tokens.css`) y montaje mínimo en archivos no tocados por la PR #148 (`origin/sesion/contraluz6-recovery`):

- `src/app/control/controlLogic.ts`: lógica pura (clasificación de entorno con distinción estricta de producción, huella determinista y caducidad de 5 min ligada al contenido de aprobaciones, construcción de reporte de kill-switch sin presentar jamás errores como «detenido», derivación de encargos, paso actual y motivo real de bloqueo).
- `src/app/control/controlStore.ts`: estado reactivo SolidJS aislado en `src/app/control/` (sin tocar `src/app/store.ts`), conectado a los comandos IPC reales publicados en `src/ipc.ts` (`automation_*`, `integrations_*`, `h3_runtime_supervision_snapshot`, `jev_orquestacion_estado`, `qa_session_control`, `qa_mutation_grant`, `cancel_review`) y preparado para consumir sin cambios adicionales los comandos opcionales solicitados a H4.7 (`automation_kill_switch`, `integrations_actions`, `h3_encargos_list`) y Browser QA (`qa_public_origin_grant`).
- `src/app/control/ControlTrigger.tsx`: acceso permanente en la barra de título (`src/app/components/Titlebar.tsx`) con botón de parada de una acción (`Parar`) cuando las automatizaciones están activas, distintivo `Pausado` cuando el kill-switch está activo y contador de aprobaciones pendientes / efectos inciertos. Conserva intacta la cabecera de 48 pt y el espaciador del semáforo macOS.
- `src/app/control/ControlSurface.tsx`: superficie desplegable (`role="dialog"`, atajo `⌘⇧X` / `Ctrl+Shift+X` en `src/app/App.tsx`, cierre con `Escape` y restauración de foco) con cuatro pestañas compactas:
  - **Kill-switch**: parada inmediata con una acción, reanudación con confirmación explícita (checkbox + botón de confirmación), desglose por integración (detenida / falló parada / incierta / sin confirmar), efectos inciertos con acción `Reconciliar` (`integrations_resume`) y revocaciones activas.
  - **Supervisión**: modo efectivo de Jev (`off` / `sombra` / `on`), encargos activos/bloqueados, presupuesto consumido, diagnóstico de `sbx`, motivo real de bloqueo, tabla de integraciones y gates (**los gates con `jevGate === null` se muestran cerrados con icono de candado y sin ningún control que los abra**) y recorrido del encargo (`integrations_journey`) con contadores de reintentos (`reparaciones/3`, `staging/2`).
  - **Aprobaciones**: integración, operación, destino, entorno (producción resaltada con banda y borde semántico `--sig-bad`), SHA exacto, plan y efecto. La aprobación abre `integrations_review`, liga un código de 12 hex al contenido exacto y caduca a los 5 min o ante cualquier cambio; un error nunca se muestra como «aprobado».
  - **Browser QA (HALL-093)**: control de sesión (`take_control`, `pause`, `stop` invalidando `leaseGeneration`), emisión de grant mutante de un solo uso (`qa_mutation_grant`) y autorización de origen público HTTPS de 5 min en solo lectura (`qa_public_origin_grant`, con aviso honesto mientras la rama de Browser QA no esté integrada).
- `src/app/control/control.css`: estilos con tokens existentes, sin sobrescrituras forzadas, soporte de Claro (Papel mineral), Oscuro (Grafito), Negro profundo, `:root.calma` y `prefers-reduced-motion: reduce`.

### Archivos modificados fuera de `src/app/control/`

- `src/app/App.tsx`: importación, atajo `⌘⇧X` y montaje de `<ControlSurface />`.
- `src/app/components/Titlebar.tsx`: importación y montaje de `<ControlTrigger />` en `.tb-right`.

Ninguno de los 9 archivos modificados por la PR #148 (`Sidebar.tsx`, `CommandPalette.tsx`, `store.ts`, `ActividadView.tsx`, `AjustesView.tsx`, `BrainView.tsx`, `InicioView.tsx`, `WorkbenchView.tsx`, `contraluz-components.css`) fue editado.

## 2. Probado automáticamente

- `pnpm typecheck` (`tsc --noEmit`): verde.
- `pnpm build` (`tsc --noEmit && vite build`): verde.
- `node --experimental-strip-types --test tests/controlUi.test.ts tests/ipcParity.test.ts tests/solidApp.test.ts`: **11/11 en verde**, cubriendo:
  - Parseo de `automation_stop_unconfirmed` y reporte estructurado del kill-switch (error de parada o de transporte jamás mostrado como «detenido»).
  - Clasificación de entorno de producción, huella determinista y caducidad por TTL (5 min) o mutación de contenido en aprobaciones.
  - Derivación de encargos, paso actual del recorrido y motivo real de bloqueo.
  - Invariantes de interfaz (gates cerrados sin control de apertura, cero `!important`, `prefers-reduced-motion`, `:root.calma` y ausencia de rayas tipográficas en textos UI).
  - Paridad 100 % `lib.rs` / `src/ipc.ts` / `src/mock.ts` (`ADR-T03`).
- **Prueba de fusión local temporal con PR #148** (`origin/sesion/contraluz6-recovery`, no publicada):
  - `git merge --no-commit --no-ff origin/sesion/contraluz6-recovery`: fusión automática limpia (`MERGE_EXIT=0`, 0 conflictos).
  - `pnpm typecheck`: verde (`TYPECHECK_EXIT=0`).
  - `tests/controlUi.test.ts`, `tests/solidApp.test.ts`, `tests/ipcParity.test.ts`: 11/11 en verde (`TESTS_EXIT=0`).

## 3. Comprobado en la app nativa (perfil aislado)

Ejecución de la app nativa Tauri en Windows con configuración temporal fuera de Git (`identifier: com.filigranas.ide.h4controlui.test`, puerto `1439`, datos aislados sin tocar `com.filigranas.ide`), compilada con `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_INCREMENTAL=0`, `CARGO_BUILD_JOBS=2`, y cierre exclusivo de procesos propios por PID.

> Nota de transparencia: para ejercer en la instancia nativa las vistas de supervisión y aprobación pendiente sin usar `mock.ts`, se sembraron datos de ensayo en la base SQLite aislada de `com.filigranas.ide.h4controlui.test` (proyecto `filigranas-ensayo`, encargo `#14`, presupuesto `1.45 €`, pasos del recorrido `entrega_integrada` y acción `cloudflare.apply_dns` en estado `reserved`). Todas las lecturas y el kill-switch (`automation_set_global_paused(true)`) pasaron por IPC real contra Rust y SQLite aislado. Ninguna captura usa `mock.ts`.

Capturas PNG reales verificadas visualmente (fuera de Git, en el directorio de artefactos de la sesión):

- Kill-switch activado (oscuro y claro): `killswitch-dark.png`, `killswitch-light.png`.
- Supervisión de Jev (oscuro y claro): `supervision-dark.png`, `supervision-light.png`.
- Aprobación pendiente (oscuro y claro): `aprobacion-dark.png`, `aprobacion-light.png`.

## 4. Pendiente / dependencias de otras sesiones

- Solicitados a **H4.7** (en curso):
  1. `automation_kill_switch(paused)` devolviendo `{ paused, results: StopResult[] }` para exponer conteos por integración (`stopped`, `uncertain`, `error`).
  2. `integrations_actions(project)` para listar aprobaciones pendientes y efectos `uncertain` con `targetKey` e `intentJson` completos (mientras tanto la interfaz proyecta las acciones activas desde `integrations_journey`).
  3. `h3_encargos_list(project)` para listar todos los `engineering_envelopes` con su `admissionStatus` (mientras tanto la interfaz deriva encargos desde `recentEvents` y `automation_roots`).
- Integración de `qa_public_origin_grant` desde la rama **H4.3** (`sesion/h4-browser-qa`): la interfaz ya invoca la firma exacta acordada con H4.3 y muestra aviso explícito mientras el comando no esté fusionado en `sesion/transformacion-h4`.
- No se declara superado ningún gate (`G-H4`, `G-OA3`), no se activa Jev, no se opera en producción ni se fusiona la PR.
