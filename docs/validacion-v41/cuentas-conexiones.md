# Validación v4.1 · Cuentas y conexiones: GitHub y Jev/TypeSafe (RF-23, RF-06 UI)

**Base:** `origin/main @ 832adfd81b007d5d506e4c94aa8751f04eab7b31` · **Fecha:** 2026-12-13 · **Refs:** #173 #174 #170

**Requisitos:** `RF-23` (estados pendiente/error/desconectado/validado sin confundir; login, cancelación, desconexión y reconexión sin exponer secretos), `RF-06` UI (credencial, consentimiento explícito, prueba de conexión y degradación local limpia), `CA-04` (confirmación solo tras efecto real y distinción de estados) y `CA-08` (protección de secretos y limpieza de estado).

Esta validación cubre únicamente la interfaz TypeScript/SolidJS en `src/next3/views/Cuentas.tsx` mediante montaje real en Chromium headless con IPC Tauri controlado (`tests/cuentasMontaje.test.ts`). **No ejecuta login real contra GitHub CLI, no lee ni escribe el llavero real del sistema operativo ni llama a la API real de TypeSafe**, y **no decide DEC-06** ni rediseña la pantalla de Ajustes.

## Fallos auditados y corregidos

| Componente | Defecto detectado | Corrección aplicada |
|---|---|---|
| `GithubCuenta` | `account` usaba `GithubAccount \| null \| undefined`; un error de `githubLogin.account()` ponía `account` a `null`, mostrando el estado desconectado y el botón «Conectar GitHub» en lugar de un error con reintento. | Máquina de estados explícita de 4 estados (`checking`, `error`, `disconnected`, `connected`) con `data-github-state`, texto diferenciado y botón explícito «Reintentar» en estado `error` (sin ofrecer «Conectar GitHub»). |
| `GithubCuenta` | Sin guardia de época en `load()`, `follow()`, polling de `status()`, `start()`, `cancel()` ni `logout()`; un `status()` tardío en vuelo tras `cancel()` o un `load()` obsoleto podía sobrescribir el estado o emitir toasts falsos. | Guardias `alive`, `loadEpoch` y `loginEpoch` en todas las rutas asíncronas y callbacks de polling; `cancelLogin()` y `logout()` invalidan `loginEpoch` y cancelan `pollTimer` antes de invocar IPC. |
| `GithubCuenta` | El temporizador de confirmación de cierre (`setTimeout(() => setArmed(false), 4000)`) no se guardaba ni se limpiaba en `onCleanup`. | `armedTimer` almacenado y limpiado en `onCleanup`, al confirmar cierre y al salir de estado conectado. |
| `GithubCuenta` | El botón «Conectar GitHub» mostraba «Pidiendo código…» con `busy()` global incluso durante `cancel()` u otras acciones. | Señal `starting` dedicada exclusivamente a `githubLogin.start()`. |
| `JevAjustes` | Sin `alive` ni guardias de época en `jev.status()`, `jev.usage()` ni en las acciones (`setCredential`, `testConnection`, `deleteCredential`, `configure`); un error inicial de `jev.status()` dejaba el bloque sin opción de reintento. | Estado de carga explícito (`loading`, `error` con botón «Reintentar», `ready`), `alive` en `onCleanup` y guardias `statusEpoch`, `usageEpoch` y `actionEpoch`. |
| `JevAjustes` | Si un error del backend devolvía el texto de la clave introducida, podía quedar visible en el DOM; el estado de conexión y consentimiento solo aparecía como nota transitoria. | Limpieza inmediata de señal e `<input>` al enviar, redacción defensiva (`sanitizeSecret`) en mensajes de estado/error para impedir que la clave aparezca en el DOM, estado explícito de credencial/conexión (`JevConnState`) y de consentimiento (`data-jev-consent`), y diferenciación `role="alert"` vs `role="status"`. |

## Escenarios verificados en Chromium headless

Prueba: `tests/cuentasMontaje.test.ts` (reutilizando `runBrainMountHarness` de `tests/brainUiMontaje.harness.ts`, caché Vite temporal aislada y `hmr: false`).

| Componente | Escenario comprobado | Resultado |
|---|---|---|
| `GithubCuenta` | Estado inicial `checking` («Comprobando la cuenta…», botón deshabilitado) | Verde |
| `GithubCuenta` | Fallo de `github_account` → estado `error` explícito con `[role="alert"]` y «Reintentar», sin mostrar «Desconectado» ni «Conectar GitHub» | Verde |
| `GithubCuenta` | Reintento exitoso con cuenta `null` → estado `disconnected` limpio y «Conectar GitHub» habilitado | Verde |
| `GithubCuenta` | Inicio de login por dispositivo con código `ABCD-1234`, espera a polling real (1500 ms) con `github_login_status` en vuelo, cancelación limpia y descarte de la respuesta tardía `STALE-9999` sin reabrir panel ni emitir toast | Verde |
| `GithubCuenta` | Reconexión completa (`EFGH-5678` → `complete` → `connected`), visualización de `@octocat` y notificación de conexión | Verde |
| `GithubCuenta` | Cierre de sesión en dos pasos («Cerrar sesión» → «Confirmar cierre» sin ejecutar logout en el primer clic; segundo clic ejecuta `github_logout` y vuelve a `disconnected`) | Verde |
| `GithubCuenta` | Limpieza al desmontar: cancela `pollTimer` (sin llamadas tardías a `github_login_status`), cancela `armedTimer` y descarta `github_account` resuelto tras desmontaje | Verde |
| `JevAjustes` | Error inicial de `jev_status` → estado `error` con «Reintentar» (no confundido con «Desactivado») → reintento correcto en modo local | Verde |
| `JevAjustes` | Guardar clave con error que incluye el secreto: limpia `<input>` inmediatamente, redacta el secreto (`[clave oculta]`) y nunca aparece en `textContent` ni `innerHTML`; guardar clave OK actualiza credencial sin exponerla | Verde |
| `JevAjustes` | «Probar conexión» fallida (`HTTP 401 unauthorized`) con `[role="alert"]` y resumen de error, seguida de prueba OK (`jev-latest · 88 ms`) con `[role="status"]` y resumen validado | Verde |
| `JevAjustes` | Cambio de modo a «Activo» exige consentimiento explícito («Guardar cambios» deshabilitado hasta marcar casilla) y envía `consent: true` a `jev_configure` | Verde |
| `JevAjustes` | «Eliminar» borra credencial, actualiza a modo local («Desactivado (política local)»), deshabilita acciones de credencial y muestra degradación local limpia | Verde |
| `JevAjustes` | Desmontaje con `jev_status` pendiente descarta la resolución tardía sin errores | Verde |

## Comandos ejecutados

```sh
pnpm install --frozen-lockfile                                          # OK
pnpm build                                                              # OK (tsc --noEmit && vite build)
node --experimental-strip-types --test tests/cuentasMontaje.test.ts     # 2 passed, 0 failed
pnpm test                                                               # 258 total: 257 passed, 0 failed, 1 skipped
```

## Límites y pendientes

- **Login real con GitHub CLI (`gh auth login` / `gh auth logout`):** no ejecutado en esta sesión; requiere navegador interactivo y sesión real de GitHub.
- **Llavero del sistema operativo y API real de TypeSafe (`api.typesafe.ai`):** no consultados; las pruebas usan IPC controlado para validar la máquina de estados y la ausencia de fugas en el frontend.
- **DEC-06:** sigue abierta la decisión de producto sobre la configuración/autenticación definitiva de Conexiones y la presentación final de Ajustes (global/proyecto/sesión).
- **Backend Rust (`src-tauri/`) e `src/ipc.ts`:** fuera de alcance y sin modificar; no se compiló Rust ni se generó ningún paquete `.app`.
