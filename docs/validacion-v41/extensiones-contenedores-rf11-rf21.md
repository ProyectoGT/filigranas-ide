# Validación v4.1: panel `Extensiones` en `Ajustes` y blindaje de `Contenedores` y `PermRow` (`RF-11` · `RF-21` · `CA-04` · `CA-07` · `CA-08`)

- **Fecha:** 2026-12-14
- **Base:** `origin/main` @ `de079f05aa82b61bb752df31933309adf050e8f1`
- **Rama:** `BilalGates/v41-extensiones-contenedores-ui`
- **Issues:** `Refs #172 #175 #170` (sin cierre automático)
- **Modelo efectivo:** Gemini 4 Neon (Medium).
- **Alcance:** exclusivamente frontend (`src/next3/data/extensiones.ts`, `src/next3/ui/ExtensionesPanel.tsx`, `src/next3/ui/ExtensionesPanel.css`, `src/next3/views/Tools.tsx`), pruebas unitarias + montaje real en Chromium headless (`tests/extensionesContenedoresMontaje.test.ts`) y esta documentación. Sin cambios en `src-tauri/`, `src/ipc.ts`, `src/mock.ts`, `package.json`, `pnpm-lock.yaml` ni creación de `.app`.

## 1. Matriz funcional (`RF-11` / `RF-21` / `CA-04` / `CA-07` / `CA-08`)

| Requisito | Superficie / módulo | Contrato implementado | Verificación |
|---|---|---|---|
| **RF-11** | `src/next3/data/extensiones.ts` + `src/next3/ui/ExtensionesPanel.tsx` + `Ajustes` (`Tools.tsx`) | Pestaña `Extensiones` en `Ajustes` (modo real) conectada a `extensions.list`, `policies(project)`, `settings`, `log`, `approve`, `enable`, `install`, `update`, `import`, `setPolicy`, `rollback`, `uninstall` y resumen de `skills`. | Unitaria + montaje real en Chromium headless (`tests/extensionesContenedoresMontaje.test.ts`) |
| **CA-07** | `ExtensionesPanel.tsx` | Separación explícita `loading` / `error` (con botón `Reintentar`, nunca confundido con catálogo vacío) / `empty` / `ready`. | Montaje Chromium headless: fallo inicial en `extensions_list` → estado `error` sin marca vacía → `Reintentar` recupera el catálogo |
| **CA-08** | `extensiones.ts` + `ExtensionesPanel.tsx` | Aprobación explícita de permisos ligada al `digest` exacto visible (`extensions.approve(id, pendingApproval, digest)`), confirmación explícita para `approve`, `rollback` y `uninstall`, validación previa en importación (rechaza origen vacío, espacios en referencia, subrutas absolutas o con `..`). | Unitaria (`buildApprovalPayload`, `validateImportInput`) + montaje Chromium headless |
| **CA-04** | `ExtensionesPanel.tsx` + `Contenedores` (`Tools.tsx`) | Secuencias monotónicas + guardas `alive`/`onCleanup` al cambiar de proyecto `A → B → A` (respuestas tardías de `A` descartadas en `B`) y reset de `confirm` en `Contenedores` al cambiar de proyecto o contenedor. | Montaje Chromium headless (carrera `A → B → A` con `extensions_policies` retrasada + cambio de proyecto en `Contenedores`) |
| **RF-21** | `Contenedores` (`Tools.tsx`) | `spark()` seguro con 1 muestra (sin `NaN`), reset automático de `confirm`, bloqueo `busy` anti doble clic + guarda `alive`/`onCleanup` en `containerAction`, y botón explícito `Reiniciar` junto a `Detener` en estado `running`. | Demostración rojo → verde + montaje Chromium headless |
| **PermRow** | `PermRow` (`Tools.tsx`) | Limpieza del `setTimeout(4000)` de armado de `Control total` al pulsar otro modo y en `onCleanup`. | Montaje Chromium headless con instrumentación de `setTimeout`/`clearTimeout` |

## 2. Evidencia rojo → verde (`Contenedores` y `PermRow`)

Antes de modificar `src/next3/views/Tools.tsx`, se ejecutó el arnés de montaje en Chromium headless contra el código base (`de079f05aa82b61bb752df31933309adf050e8f1`), obteniendo el fallo en rojo:

```text
FAIL: D1 spark NaN: NaN,2 | D3 missing Reiniciar button: ["Detener"] | D2 confirm leaked across container switch | D3 double-click fired 2 containerAction calls
```

| # | Defecto real en `Tools.tsx` | Fallo demostrado en rojo | Corrección en verde |
|---|---|---|---|
| D1 | `spark()` dividía `i / (v.length - 1)` con `v.length === 1`, emitiendo `NaN,2` en `<polyline points>` | `D1 spark NaN: NaN,2` | Con `v.length === 1` devuelve una línea horizontal finita `0,${y} 100,${y}` sin `NaN` |
| D2 | `confirm` de `Detener` no se reiniciaba al cambiar de contenedor ni de proyecto (`A → B`) | `D2 confirm leaked across container switch` | `createEffect(on(() => [a.projectId(), cur()?.id], () => setConfirm(false)))` |
| D3 | `set()` (`containerAction`) carecía de bloqueo `busy`, de guarda `alive`/`onCleanup` tras `await`, y faltaba el botón explícito `Reiniciar` junto a `Detener` cuando `state === 'running'` | `D3 missing Reiniciar button: ["Detener"]` y `D3 double-click fired 2 containerAction calls` | Señal `busy`, guarda `alive` con `onCleanup`, deshabilitación de controles en vuelo y botón `Reiniciar` (`restart`) junto a `Detener` |
| D4 | `PermRow` disparaba `setTimeout(() => setArmed(false), 4000)` sin guardar ni cancelar el temporizador al cambiar de modo o desmontar | Temporizador huérfano al cambiar de modo o al desmontar `Ajustes` | `armTimer` limpiado con `clearTimeout` en `clearArm()` al pulsar cualquier modo y en `onCleanup(clearArm)` |

## 3. Verificación ejecutada (conteos exactos)

| Comando | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Código `0` (`Already up to date`, lockfile intacto) |
| `pnpm build` | Código `0` (`tsc --noEmit && vite build`, 1370 módulos transformados, `✓ built in 2.69s`) |
| `node --experimental-strip-types --test tests/extensionesContenedoresMontaje.test.ts tests/observarRetiroFocusArchivarMontaje.test.ts tests/controlUi.test.ts` | Código `0`: **12 tests, 12 pass, 0 fail, 0 skipped** |
| `pnpm test` | Código `0`: **378 tests, 377 pass, 0 fail, 1 skipped** (el único skip es preexistente y opt-in en `tests/browserQa.test.ts`: `real Chromium: detect, correct and reverify a local application; capture glove and network errors`; **0 skips nuevos**) |

## 4. Límites honestos (N/V)

- **Backend Rust e IPC nativo Tauri:** las pruebas de montaje en Chromium headless simulan `window.__TAURI_INTERNALS__` conforme al contrato tipado de `src/ipc.ts`; no arrancan el proceso Rust de Tauri ni ejecutan Docker real ni descargas de GitHub (`extensions_import`, `extensions_install`, `extensions_update`). La lógica backend de `RF-11` ya fue validada aparte en `docs/validacion-v41/skills-mcp.md`.
- **Exportación de extensiones:** `src/ipc.ts` y `capabilities.rs` no exponen ningún comando de exportación; la interfaz no inventa una acción falsa de exportación.
- **Métricas reales de CPU/memoria en `Contenedores`:** en modo real, `src/next3/data/real.ts` (fuera de nuestra reserva de archivos) proyecta `cpu: []` y oculta los gráficos de ejemplo; la corrección de `spark()` protege el componente ante cualquier serie de 1 punto sin alterar `real.ts`.
- **Verificación visual nativa en macOS `.app`:** no se generó ni reemplazó ninguna `.app` (prohibido sin autorización expresa). Los tokens CSS de `ExtensionesPanel.css` usan exclusivamente variables existentes de Claro / Noche / Negro intenso (`--bg`, `--paper`, `--raise`, `--ink`, `--ink2`, `--ink3`, `--line`, `--tint`, `--ok`/`--ok-bg`, `--warn`/`--warn-bg`, `--bad`/`--bad-bg`).
