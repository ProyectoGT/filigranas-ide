# Validación v4.1: superficie de control H4 (RF-24, CA-08, RF-29, UX-43 · token H4; Refs #175 #170)

- **Referencias:** RF-24, CA-08, RF-29, UX-43 (tokens H4) · Refs #175 #170
- **Base:** `origin/main` @ `c7d4b42`
- **Alcance:** solo frontend, en `src/app/control/` y `tests/controlSurfaceMontaje.test.ts`. No se tocó `src-tauri/` ni se compiló Rust.
- **Estado:** se corrigieron seis defectos reales. Cada uno tiene una prueba de montaje en Chromium headless que falla sobre `origin/main` y pasa con la corrección. Siguen pendientes la ventana nativa y las operaciones reales (ver «Límites N/V»).

## Cómo se comprobó

`tests/controlSurfaceMontaje.test.ts` monta el `<ControlSurface />` real con `controlActions`, `control.css` y `control-tokens.css` en Chromium headless. Para ello usa `runBrainMountHarness` (`tests/brainUiMontaje.harness.ts`), que levanta Vite con caché temporal aislada, `hmr: false` y `watch: null`.

El IPC de Tauri se sustituye por un `__TAURI_INTERNALS__.invoke` controlado con datos por proyecto. Puede retener la *siguiente* respuesta de un comando para un proyecto concreto (`armHold`) y liberarla después con el contenido que la prueba quiera. Así las carreras son deterministas, sin `sleep` para provocar el orden.

## Defectos corregidos

| # | Defecto (en `origin/main`) | Corrección | Rojo en `origin/main` | Verde |
| --- | --- | --- | --- | --- |
| 1 | `confirmApproval` llamaba a `integrations_approve` sin comprobar en el store el código, el TTL ni la huella del contenido; solo el botón deshabilitado lo impedía. | Antes del IPC se exige `evaluateApprovalValidity` (TTL de 5 min y huella idéntica) y que el código escrito sea exactamente el de la revisión. Tras el éxito, la acción se actualiza con la `AutomationAction` que devuelve el núcleo. | `ASSERT: código incorrecto no llama al núcleo` | ✔ |
| 2 | `open(tab, B)` (avisos de Observar, paleta, Tools) y `refresh(B)` cambiaban `project` sin limpiar el estado de A. Una `approvalReview` de A seguía abierta en B y no se cancelaba en el núcleo. | Nuevo `switchProject`, el único punto de cambio de proyecto. Sube `projectEpoch`, cancela la revisión abierta (`cancel_review`) y limpia aprobaciones, encargos, recorrido, supervisión, integraciones y grants QA. El kill switch es global y se conserva. | `ASSERT: cambiar a B limpia la revisión de A` | ✔ |
| 3 | `loadJourneyForEncargo` no tenía guarda: un recorrido tardío de A pisaba `journeySteps` (y las acciones proyectadas desde el recorrido) de B. | `journeySeq` y una guarda de proyecto y época; también se descarta si cambió el encargo seleccionado. | `ASSERT: journey tardío de A descartado en B` | ✔ |
| 4 | `startApprovalReview` instalaba en B una revisión que llegaba tarde de A. | Guarda de proyecto y época. La revisión tardía se cancela en el núcleo y no se muestra; B no queda en `approvalBusy`. | `ASSERT: revisión tardía de A no se abre en B` | ✔ |
| 5 | Tras pulsar «Parar todo», si la relectura de `automation_status` fallaba, el informe usaba el último `globalPaused` conocido. Con un `true` anterior, la parada salía **verde y confirmada** sin prueba. | Si la relectura falla, la pausa no se da por confirmada: `paused=false` y error explícito «No se pudo releer el estado tras la parada». | `ASSERT: relectura fallida nunca verde: ok` | ✔ |
| 6 | Con `data-theme="amoled" data-tone="negro"` (lo que aplica `applyThemeToDocument`), ControlSurface usaba los tokens de Grafito (`#232427`): el bloque de Negro intenso solo cubría `dark`+`negro`. | El bloque de tokens de Negro intenso cubre `amoled`+`negro` y `dark`+`negro`. | `ASSERT: fondo negro intenso real: rgb(35, 36, 39)` | ✔ `rgb(13, 13, 15)` |

También cambiaron otros puntos:

- **Guardas en el resto de acciones.** `rejectAction`, `reconcileUncertainAction`, `cancelEncargo`, `setIntegrationJevEnabled`, `grantQaMutation`, `grantQaPublicOrigin` y `controlQaSession` aplican la misma guarda de proyecto y época. Una respuesta tardía ya no escribe errores, grants ni `refresh(A)` cuando la vista está en B. Antes, `refresh(A)` tras una acción de A devolvía el panel a A.
- **Grants QA con kill switch.** `grantQaMutation` se niega con el kill switch activo. Antes solo lo impedía el botón.
- **Reanudación.** `confirmResume` exige la caja de confirmación abierta, `resumeConfirmAck` y que no haya otra operación en curso.
- **Punto de estado.** El punto del kill switch ya no se muestra verde mientras no se ha leído ningún estado del núcleo; se queda neutro.
- **Acciones citadas en el encargo que no existen.** `cancelApproval` es `cancelApprovalReview`: limpia el estado antes del `await` y no escribe nada después, así que no hay carrera. `revokeQaMutation` no existe en el store; la invalidación de grants la hace `controlQaSession`, que queda protegida con la misma guarda.

## Casos de la prueba de montaje

1. **Apertura:** `open('aprobaciones', A)` abre en la pestaña Aprobaciones (`aria-selected`). Muestra la tarjeta de A, ninguna de B, y el kill switch con el estado leído («Automatizaciones habilitadas», punto verde).
2. **Aprobación atada a intención:**
   - Se ven el código ligado y la cuenta atrás del TTL, y el botón está deshabilitado sin código.
   - Un código erróneo, un TTL vencido (`Date.now` adelantado `APPROVAL_TTL_MS`) o una huella cambiada (`targetKey` distinto tras `refresh`) no llaman al núcleo.
   - Revisar de nuevo cancela la revisión anterior.
   - Un fallo de `integrations_approve` mantiene la acción `reserved`, conserva la revisión y muestra «Aprobación no completada».
   - Cuando la aprobación sale bien, el estado mostrado es el devuelto por el núcleo (`running`, `observed: deploy-real-123`), no un «aprobado» supuesto.
3. **Kill switch:**
   - `automation_stop_unconfirmed` da tono `error` y nunca verde, con el error visible y coolify en «Falló parada».
   - Reanudar sin `resumeConfirmAck` no llama a `automation_set_global_paused`; con la confirmación marcada se reanuda una sola vez con `paused=false`.
   - Con `StopResult[]` completo sale «Parada confirmada» en verde.
   - Si falla la relectura, el resultado es `error`; un error de transporte nunca sale verde.
4. **Carreras A → B → A:**
   - Un `refresh` de A queda retenido; se pasa a B (se cancela la revisión de A) y se vuelve a A. La respuesta tardía de la primera A se descarta.
   - Un `refresh` tardío de A con la vista en B se descarta.
   - Un recorrido tardío de A con la vista en B se descarta.
   - Una revisión de aprobación tardía de A no se abre en B y se cancela en el núcleo.
5. **Tokens de Negro intenso (`amoled` + `negro`):**
   - El fondo del cajón es `rgb(13, 13, 15)`.
   - Contraste de `--t1` ≥ 7:1 y de `--t3` ≥ 4,5:1.
   - `--sig-ok`, `--sig-bad` y `--sig-dec` son distintos entre sí y tienen ≥ 3:1 sobre el fondo.
   - Sin `data-tone` el fondo cambia; `dark` + `negro` da el mismo negro.

## Verificación

- `pnpm install --frozen-lockfile`: al día.
- `pnpm build` (`tsc --noEmit && vite build`): correcto.
- `pnpm test`: 280 pruebas, 279 pasan y 0 fallan. Se omite 1: la prueba de Browser QA en Chromium real, ajena a este cambio, que se salta sola. Incluye `tests/controlSurfaceMontaje.test.ts` y `tests/controlUi.test.ts`.
- Rojo y verde: cada fila de la tabla se ejecutó aislando su caso sobre los archivos de `origin/main` (rojo, con el mensaje citado) y sobre la corrección (verde).

## Límites N/V (no verificados aquí)

- **Ventana nativa de Tauri.** La prueba monta la superficie real en Chromium headless con IPC controlado. No se ha comprobado en el WebView de macOS ni con el núcleo Rust real.
- **Operaciones reales de Coolify, Cloudflare y GitHub.** No se ha ejecutado ningún despliegue, cambio de DNS ni operación de GitHub. Las respuestas del núcleo, incluido `automation_stop_unconfirmed`, son simuladas con su contrato de `src/ipc.ts`.
- **DEC-03 (matriz de autonomía).** Sigue abierta; la decide el usuario. Este cambio no altera qué operaciones exigen aprobación.
