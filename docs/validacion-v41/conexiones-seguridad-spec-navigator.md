# Validación v4.1 · Conexiones, Seguridad, Spec y Navigator (`RF-05`, `RF-20`, `RF-21`, `RF-22`, `UX-37`, `UX-43`, `CA-07`, `CA-08`)

**Base:** `origin/main @ de0dbd3eaf95973aad2d56ca1264ccaa7def08c4` · **Fecha:** 2026-12-14 · **Refs:** #172 #175 #170
**Modelo efectivo:** Gemini 4 Neon (Medium)

Esta validación cubre las vistas y componentes de interfaz TypeScript/SolidJS en `src/next3/views/Conexiones.tsx`, `src/next3/views/Spec.tsx`, `src/next3/ui/Navigator.tsx` y los helpers puros de `src/next3/data/veracidad.ts` mediante montaje real en Chromium headless con IPC Tauri controlado (`tests/conexionesSeguridadSpecNavigatorMontaje.test.ts`).

## Matriz de hallazgos (rojo → verde)

| Componente | Defecto demostrado en rojo | Corrección aplicada en verde |
|---|---|---|
| `RealConexiones` (`Coolify`, `Remote`) | Un fallo IPC en `coolify.listInstances()`, `remotePairing.serverStatus()` o `remotePairing.listDevices()` se mostraba como `Sin instancias de Coolify.`, `Detenido` o `Sin equipos emparejados.`, sin distinguir carga / error / vacío ni ofrecer `Reintentar`. | Estados explícitos `EstadoCarga<T>` (`cargando`, `error`, `listo`) con `data-coolify-state`, `data-remote-server-state`, `data-remote-devices-state`, `role="alert"`, texto de error redactado y botón explícito `Reintentar` / `Actualizar`. |
| `RealConexiones` (`refresh`, acciones, desmontaje) | Sin guardias `alive` / `onCleanup` ni secuencias monotónicas (`refreshSeq`, `inviteSeq`, `discoverSeqByInst`); respuestas tardías fuera de orden o tras desmontaje sobrescribían el estado. | Guardias `alive` en `onCleanup` y secuencias monotónicas que descartan respuestas obsoletas o posteriores al desmontaje. |
| `RealConexiones` (`saveDk`, `importCf`, `testInstance`, `discoverServices`, `createInvite`, `revokeDevice`) | Doble clic disparaba mutaciones IPC duplicadas sin bloqueo de reentrada (`busy`). | Bloqueo síncrono y botones `disabled` por acción/instancia/dispositivo mientras la llamada IPC está en curso. |
| `RealConexiones` (`revokeDevice`) | Ignoraba `res.ok` al revocar un equipo emparejado, ocultando fallos del backend. | Comprueba `r.ok`; en fallo emite toast de error redactado sin perder el listado de equipos. |
| `RealConexiones` / `RealSeguridad` (higiene y redacción de secretos · `CA-08`) | `dkToken` y `cfToken` solo se limpiaban después de esperar el IPC y no en `onCleanup`; mensajes de error y toasts no redactaban el token enviado, `Bearer ...`, `ghp_`/`gho_`/`ghu_`/`ghr_` ni `?token=...`. | Limpieza inmediata de `dkToken` y `cfToken` al enviar y en `onCleanup`; helper puro `redactarSecretos()` aplicado en todos los errores de DOM y toasts. |
| `RealConexiones` (enlace de invitación Remote) | El enlace de invitación no expiraba automáticamente a los 5 minutos ni limpiaba temporizadores al desmontar; `navigator.clipboard.writeText()` no capturaba rechazos. | Temporizador de expiración (`REMOTE_INVITE_TTL_MS = 5 * 60 * 1000`, configurable vía prop para pruebas) limpiado en `Ocultar` y `onCleanup`; captura de rechazo de portapapeles con toast claro de error redactado. |
| `RealSeguridad` (`sbx`, `legacyCredentials`) | Fallo en `sandboxes.diagnostics()` dejaba el texto en `Sin diagnosticar`; faltaban bloqueo de doble clic, guardias `alive`/secuencia y redacción de errores. | Estado explícito `EstadoDiagnostico<SandboxDiagnostics>` (`sin_diagnosticar`, `cargando`, `error`, `listo`) con `data-sbx-state`, bloqueo de reentrada, botón `Reintentar`, guardias `alive`/`legacySeq`/`diagSeq` y redacción de errores. |
| `Navigator` (`UX-37`, `UX-43`) | El tooltip no cerraba con `onBlur` ni `Escape`; con `messages` vacío pintaba `.thread-band`; `visible` no se acotaba ni ordenaba (`min <= max`); `m.at <= 0` mostraba hora epoch ficticia (`01:00`); mensajes sin `text` dejaban `aria-label` y tooltip vacíos. | Cierre con `onBlur` y `Escape`; omisión de `.thread-band` con lista vacía y acotado `[0, len - 1]` con `min <= max`; `—` cuando `m.at <= 0` o no finito; respaldo `m.permission?.action` / `m.error?.title` en `aria-label` y tooltip. |
| `SpecView` (`RF-05`, `CA-07`) | Al cambiar de proyecto (`A → B` antes de llegar el nuevo snapshot o `B → null`), mostraba el `engineeringSnapshot` obsoleto del proyecto anterior porque no comprobaba `snap.workspace.project === appState.activeProject`; además mostraba `1 criterios`. | Guardia reactivo `appState.activeProject && snap.workspace.project === appState.activeProject` devolviendo estado vacío coherente ante proyectos sin snapshot propio o `null`; singular `1 criterio` en la fila de requisito. |

## Escenarios verificados en Chromium headless

Prueba: `tests/conexionesSeguridadSpecNavigatorMontaje.test.ts` (usando `runBrainMountHarness` con instalación previa de `window.__TAURI_INTERNALS__` + `metadata` antes de `import(...)` dinámicos).

1. **`RealConexiones`**: error IPC inicial redactado vs vacío tras `Reintentar`; carrera fuera de orden en `refresh()`; bloqueo por doble clic en `saveDk`, `importCf`, `testInstance`, `discoverServices`, `createInvite`, `revokeDevice`; error visible en `revokeDevice` sin perder listado; limpieza inmediata de tokens y redacción en toasts; fallo de portapapeles capturado; expiración automática del enlace y limpieza completa en `onCleanup`.
2. **`RealSeguridad` y `RealPreferencias`**: error redactado y reintento en `legacy_credentials_status`; `sandbox_diagnostics` en carga/error/reintento/éxito + bloqueo doble clic + cleanup al desmontar; toggles reactivos de `RealPreferencias` (`calma`, `soundEnabled`, `autoComp`, `tempoPref`).
3. **`Navigator`**: lista vacía sin `.thread-band`, `visible` invertido/fuera de rango acotado a `[0, len-1]`, tooltip con teclado (`focus`/`blur`/`Escape`), `m.at <= 0` y `NaN` sin hora epoch ficticia, respaldo `permission.action` y `error.title`.
4. **`SpecView`**: transición `A` (`engineering` + `critical` + ADR + `2 criterios`) → `B` en vuelo (sin fuga de `A`) → `B` cargado (`direct` + `standard` sin badge de riesgo + `1 criterio`) → `null` (estado vacío coherente).
5. **Unitaria `redactarSecretos`**: oculta tokens enviados, `Bearer ...`, `ghp_`, `gho_`, `ghu_`, `ghr_` y `?token=...`.

## Comandos ejecutados y conteos

```sh
pnpm install --frozen-lockfile                                                                                         # OK (Already up to date)
pnpm build                                                                                                             # OK (tsc --noEmit && vite build)
node --experimental-strip-types --test tests/conexionesSeguridadSpecNavigatorMontaje.test.ts tests/next3Veracidad.test.ts tests/cuentasMontaje.test.ts
# 17 total: 17 passed, 0 failed, 0 skipped
# Nota: el archivo existente de veracidad en el repositorio es tests/next3Veracidad.test.ts (no existe tests/veracidad.test.ts).
pnpm test                                                                                                              # 379 total: 378 passed, 0 failed, 1 skipped (preexistente opt-in: real Chromium en browserQa)
```

## Límites N/V (no verificado en esta entrega)

- No se han probado servidores reales en red ni clientes externos (Coolify, Cloudflare, servidor/emparejamiento mTLS Remote ni demonio/binario `sbx` real): todas las pruebas usan IPC Tauri controlado en Chromium headless.
- No se ha abierto la ventana nativa Tauri ni compilado Rust (`src-tauri/`) ni generado paquete `.app`.
- `DEC-06` y cualquier cambio en `src/app/store.ts`, `src/ipc.ts` o vistas fuera de la reserva exclusiva quedan fuera del alcance de esta PR.
