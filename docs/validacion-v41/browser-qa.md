# Validación v4.1 — Browser QA (RF-14, FE-14, CA-02, CA-04)

Fecha: 13 de diciembre de 2026. Base: `origin/main` en `832adfd81b007d5d506e4c94aa8751f04eab7b31`. Refs #171, #173, #170.

## Alcance

Esta validación audita y endurece la capa frontend de Browser QA en [`src/next3/views/BrowserQa.tsx`](../../src/next3/views/BrowserQa.tsx) (`createQa`, `QaPanel`, `QaGlove`, `QaConsole`, `QaDom`), conservando intactos los contratos H4 de `qaPolicy`, `browserQa` y `qa_mutation_grant` en backend (`src-tauri/src/qa_policy.rs` y `src-tauri/src/browser/qa_runtime.rs`, consultados solo en lectura).

Contraste del contrato H4 en backend:
- `qa_policy::grant_mutation_approval` valida `target_url` con `validate_target_url(target_url, &session.allowlist)` normalizando al origen permitido y vincula el token a `(session_id, lease_generation, origin, actor_id, action_kind, target_selector, params_hash)`.
- `browser::qa_runtime` autoriza `browser_qa_command` sobre el origen de `session.allowlist[0]` y conserva la URL completa en `navigate`. Por ello `grantMutation` mantiene `targetUrl: s.allowlist[0]` sin alterar el contrato H4.

## Hallazgos corregidos en `BrowserQa.tsx`

1. **Carrera en `open()`:** antes no se guardaba época/generación ni se comprobaba la vigencia tras `openSession`, `resume`, `browserQa.start` o el `navigate` inicial. Ahora se registra la identidad del proyecto y la época (`epoch`, `openToken`) y se invalida al cambiar `appState.activeProject` (incluyendo A→B y A→B→A), detener (`control('stop')`) o desmontar (`onCleanup`). Si un arranque queda obsoleto en vuelo, se detiene el run huérfano (`browserQa.stop`) y su sesión (`qaPolicy.control(..., 'stop')`) sin escribir `session`/`run` ajenos ni dejar `busy` bloqueado.
2. **Carrera en `exec()`:** antes, una respuesta tardía de `grantMutation` o `browserQa.command` tras `stop()`, `finish()` o cambio de proyecto sobrescribía `run` (`setRun({ ...r, ... })`) resucitando un run detenido o mezclando `capture`, `logs`, `dom`, `steps` y `cursor` (incluido el temporizador de clic de 320 ms y la rama `catch`). Ahora todas las escrituras exigen `isActiveRun(opEpoch, runId, project)` y actualizan `run` comprobando coincidencia de `runId`.
3. **Aislamiento de evidencias y mutaciones pendientes:**
   - `capture` incorpora `runId` (`{ runId, sha, bytes, seq }`), se limpia al detener/finalizar/iniciar un nuevo run y `QaPanel` solo renderiza la captura cuando `capture.runId === run.runId`.
   - `pending` en `QaPanel` queda ligado a `{ runId, project, cmd }`, se limpia automáticamente al cambiar de `runId` o de `appState.activeProject` y pasa `expectedRunId` a `exec(...)` al autorizar.
   - Se conserva la URL completa con ruta y query (`qaTarget` → `navigate` + `QaPanel`) y la distinción explícita entre la vista previa independiente y el runtime de Chromium aislado.

## Evidencia (montaje real en Chromium headless)

Prueba ejecutada en [`tests/browserQaMontaje.test.ts`](../../tests/browserQaMontaje.test.ts) reutilizando `runBrainMountHarness` ([`tests/brainUiMontaje.harness.ts`](../../tests/brainUiMontaje.harness.ts)) con caché Vite aislada, `hmr: false` y los componentes reales `createQa`, `QaPanel`, `QaGlove`, `QaConsole` y `QaDom` sobre IPC Tauri controlado:

| Escenario | Cobertura verificada | Resultado |
|---|---|---|
| URL completa con ruta y query | `http://127.0.0.1:4173/rutas/detalle?tab=qa&id=7`: `qa_session_open` recibe allowlist de origen único y `pageKey` con query; `navigate` y `QaPanel` conservan URL completa, `runId` y aviso de vista previa independiente | Pasa |
| Inspección, consola, DOM y captura | `inspect` posiciona `QaGlove`; `Leer consola` actualiza `QaConsole`; `Leer elementos` actualiza `QaDom`; `Captura` vincula `{ runId, sha, bytes, seq }` exactos al run activo y al texto de evidencia | Pasa |
| Mutación H4 bloqueada y cancelación | `exec` sin aprobación y envío en `QaPanel` no invocan `qa_mutation_grant` ni `browser_qa_command`; `Cancelar` descarta sin efecto; `Autorizar y ejecutar` emite `qa_mutation_grant` (con origen de allowlist y selector) y ejecuta con `approvalToken` | Pasa |
| Confirmación pendiente invalidada | Al pulsar `Detener` (y abrir nuevo run) o al cambiar de proyecto A→B (y volver a A), `.callout.perm` desaparece y no puede ejecutarse sobre otro run | Pasa |
| Carrera tardía de `exec()` tras `stop()`, `finish()` y A→B | Respuestas diferidas de `qa_mutation_grant` y `browser_qa_command` tras `Detener`, `Finalizar` o cambio de proyecto A→B (con run activo en B) no resucitan el run ni mezclan `capture`, `logs`, `dom`, `steps` o `cursor` | Pasa |
| Carrera de `open()` con cambio A→B y A→B→A en vuelo | Un `browser_qa_start` diferido que resuelve tras cambiar A→B o A→B→A invoca `browserQa.stop` sobre el run huérfano, libera `busy`, no envía `navigate` y no contamina `session` ni `run` | Pasa |

## Comandos de verificación

- `pnpm install --frozen-lockfile`
- `pnpm build`
- `pnpm test` (incluye `tests/browserQaMontaje.test.ts` en verde)

## Límites conocidos

- **App nativa (`WKWebView`):** esta validación monta los componentes reales en Chromium headless con IPC controlado; no ejecuta el paquete nativo `.app` ni la vista `WKWebView` de macOS.
- **HTTPS público real:** no se ejercitan destinos HTTPS públicos en red ni el modo solo lectura del backend contra servidores externos reales.
- **Simuladores iOS/Android:** pendientes de definición de arquitectura y entorno (`DEC-08` / soporte de plataforma); fuera del alcance de esta entrega.
