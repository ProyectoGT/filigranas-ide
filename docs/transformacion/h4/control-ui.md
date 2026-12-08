# Evidencias H4.9 · Interfaz de control (kill-switch, supervisión de Jev y aprobaciones)

Rama: `sesion/h4-control-ui` → `sesion/transformacion-h4` (sincronizada con `8bd34f8`, que ya registra `sandbox`, `browser_qa`, `github`, `dokploy` y `cloudflare`).

## 1. Implementado

Superficie compacta en `src/app/control/` sin nueva identidad visual, usando exclusivamente los tokens de Contraluz VI (`src/styles/tokens.css`) y montaje mínimo en archivos no tocados por la PR #148 (`origin/sesion/contraluz6-recovery`):

- `src/app/control/controlLogic.ts`:
  - **Kill-switch honesto**: distingue parada confirmada en ≥1 integraciones registradas (tono `ok`), cero integraciones registradas (tono `neutral`: «Pausa activa. No hay integraciones que detener.»), efectos inciertos (tono `warn`) y fallos de parada o transporte (tono `error`, jamás mostrado como «detenido»).
  - **Bloqueo de aprobaciones a ciegas**: `evaluateApprovalCompleteness` bloquea aprobar si falta destino exacto (rechaza nombres genéricos de paso como `dns`), si el entorno es `unknown` («Sin clasificar»), o si faltan campos obligatorios del plan (en DNS: zona, registro, valor actual y valor nuevo; en Dokploy: servicio, entorno y SHA). «Rechazar» sigue disponible.
  - **Huella y caducidad**: `computeApprovalFingerprint` + `evaluateApprovalValidity` ligan la revisión al contenido exacto y la invalidan a los 5 min o ante cualquier cambio.
  - **Formato conciso**: `formatSandboxSummary` resume `sbx` como «Disponible · 0.55.0» o «No disponible (fail-closed)»; `formatStepObserved` convierte salidas JSON de pasos a texto legible sin llaves crudas.
- `src/app/control/controlStore.ts`: estado SolidJS aislado conectado a los comandos reales de `src/ipc.ts` (`automation_*`, `integrations_*`, `h3_runtime_supervision_snapshot`, `jev_orquestacion_estado`, `qa_session_control`, `qa_mutation_grant`, `browserQa.grantPublicOrigin`, `cancel_review`), con doble guarda en `startApprovalReview`/`confirmApproval` contra `approvalBlocked`.
- `src/app/control/ControlTrigger.tsx` y `src/app/control/ControlSurface.tsx`: acceso permanente en `Titlebar.tsx` (conservando 48 pt y semáforo macOS) y montaje mínimo en `App.tsx` (`⌘⇧X` / `Escape`). Gates cerrados (`jevGate === null`) se muestran bloqueados con candado y sin ningún control que los abra.
- `src/app/control/control.css`: soporte completo de Claro, Oscuro, Negro profundo, `:root.calma` y `prefers-reduced-motion: reduce`, sin `!important`.

### Archivos modificados fuera de `src/app/control/`

- `src/app/App.tsx`: importación, atajo `⌘⇧X` y montaje de `<ControlSurface />`.
- `src/app/components/Titlebar.tsx`: importación y montaje de `<ControlTrigger />` en `.tb-right`.

Ninguno de los 9 archivos de la PR #148 fue editado.

## 2. Probado automáticamente

- `pnpm typecheck` (`tsc --noEmit`): verde.
- `pnpm build` (`tsc --noEmit && vite build`): verde.
- `node --experimental-strip-types --test tests/controlUi.test.ts tests/ipcParity.test.ts tests/solidApp.test.ts`: **13/13 en verde**, incluyendo:
  - Kill-switch con cero integraciones → tono neutro («Pausa activa. No hay integraciones que detener.»), nunca verde; tono verde solo con ≥1 integraciones confirmadas; errores de parada/transporte nunca marcados como detenidos.
  - Aprobación a ciegas bloqueada si faltan destino exacto, entorno o plan (DNS sin zona/registro/valor actual/valor nuevo; Dokploy sin servicio o SHA), permitiendo aprobar solo con el plan completo.
  - Formato conciso de `sbx` («Disponible · 0.55.0») y resumen legible de salidas JSON en pasos.
  - Invariantes de interfaz (gates cerrados sin control de apertura, cero `!important`, `prefers-reduced-motion`, `:root.calma`, sin rayas tipográficas) y paridad 100 % `lib.rs` / `src/ipc.ts` / `src/mock.ts`.
- **Fusión local temporal con PR #148** (`origin/sesion/contraluz6-recovery`, no publicada): 0 conflictos, `tsc --noEmit` y tests en verde.

## 3. Comprobado en la app nativa (perfil aislado)

Ejecución de la app nativa Tauri en Windows con configuración temporal fuera de Git (`identifier: com.filigranas.ide.h4controlui.test`, puerto `1439`, datos aislados sin tocar `com.filigranas.ide`), compilada con `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_INCREMENTAL=0`, `CARGO_BUILD_JOBS=2` y cierre de procesos exclusivamente por PID propio.

> Nota de transparencia: los datos de proyecto y encargos mostrados en las capturas son **datos de ensayo sembrados** en la base SQLite aislada de `com.filigranas.ide.h4controlui.test` (`filigranas-ensayo`, tarea `#14` con turno `completed` para que `implementar` sea coherente antes de QA/CI/staging/DNS, `Encargo #14` con aprobación DNS completa y `Encargo #15` con aprobación incompleta bloqueada). Todas las lecturas (`integrations_status` con las 5 integraciones registradas, `integrations_journey`, `h3_runtime_supervision_snapshot`, `jev_orquestacion_estado`) y el kill-switch (`automation_set_global_paused(true)`) pasaron por IPC real contra Rust y SQLite aislado. Ninguna captura usa `mock.ts`.

Capturas PNG reales verificadas visualmente (fuera de Git):

- Supervisión de Jev con 5 integraciones registradas (`Gate cerrado` en todas): `supervision-dark.png`, `supervision-light.png`.
- Aprobación DNS completa (zona, registro, valor actual, valor nuevo, entorno y SHA): `aprobacion-dark.png`, `aprobacion-light.png`.
- Aprobación incompleta bloqueada (motivo visible, «Revisar para aprobar» deshabilitado, «Rechazar» disponible): `aprobacion-bloqueada-dark.png`, `aprobacion-bloqueada-light.png`.
- Kill-switch activado mostrando integraciones detenidas y fallos reales de parada sin disfrazarlos como detenidos: `killswitch-dark.png`, `killswitch-light.png`.

## 4. Bloqueantes y dependencias externas (comunicados a H4.7 y orquestador)

1. **Bloqueante de backend — «Sin tope fijado» permite gasto automático sin límite** (`src-tauri/src/admission.rs:244-251, 394, 527-530`): cuando `max_budget_cents` es `None`, `budget_exceeded` es siempre `false` y ni `evaluate_admission` ni `admit_operation` exigen un tope antes de ejecutar automáticamente. Comunicado a H4.7 y al orquestador para cerrar fail-closed en backend.
2. **Bloqueante de backend — `integrations_review` / `integrations_approve` no rechazan planes incompletos** (`src-tauri/src/integrations/operations.rs:382-404`): `approve()` sí rechaza planes cambiados o caducados (via `s.key` y TTL 300 s), pero ni `review()` ni `approve()` validan destino exacto, entorno ni campos obligatorios de DNS/Dokploy. Bloqueado en interfaz y comunicado a H4.7 para reforzarlo en backend.
3. **Dependencia visual con Contraluz VI (PR #148)**: la barra inferior (`src/app/components/BottomConsole.tsx`) sigue mostrando «Nada te espera» cuando hay una aprobación externa pendiente en `controlStore`, porque solo lee `appState.permissionsBySession`. No se editó para respetar la propiedad de #148; conectar el contador de aprobaciones H4 tras fusionar #148.
4. **Comandos opcionales solicitados a H4.7**: `automation_kill_switch(paused)`, `integrations_actions(project)` y `h3_encargos_list(project)` (la UI ya funciona con los comandos existentes y los consumirá automáticamente en cuanto se publiquen).
