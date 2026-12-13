# Validación v4.1: protocolo de sesión y continuidad (RF-03 · UX-37 capa de protocolo · CA-02 · CA-04)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-session-protocol-rf03`
- **Issues:** Refs #172 #175 #170 (no se cierran)
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`). El esfuerzo Medium viene del encargo y no se puede comprobar desde la sesión.
- **Alcance:** solo frontend/TS puro. No se toca `src-tauri/`, `events.ts`, `store.ts`, `types.ts`, `Workspace.tsx` ni `MessageView.tsx`. No se compila Rust, no se crea ninguna `.app` y no se usan perfiles reales. Los formatos de las pruebas son los que emiten `src-tauri/src/claude.rs` (stream-json de Claude Code, filtrado por `forward`) y `src-tauri/src/acp.rs`.

## 1. Defectos hallados y corregidos (rojo → verde)

Primero se escribió `tests/sessionProtocolRf03.test.ts` contra el código de la base: 18 de 25 pruebas fallaron. Tras las correcciones pasan las 25.

| # | Archivo | Defecto | Consecuencia | Corrección |
|---|---|---|---|---|
| D1 | `sessionProtocol.ts` | `thinking_delta` (`delta.thinking`) y ACP `agent_thought_chunk` se descartaban | El razonamiento real del proveedor no llegaba a la capa de protocolo (UX-37) | Nuevo evento `reasoning_delta`, que solo se emite si el proveedor aporta texto. `signature_delta`, `input_json_delta` y `thinking` vacío se ignoran |
| D2 | `sessionProtocol.ts` | `extractContentText` aceptaba cualquier bloque con `text`, también los de razonamiento | Un bloque `thinking`/`redacted_thinking`/`reasoning` con `text` accesorio se mezclaba con la respuesta visible | Los bloques de razonamiento se excluyen siempre del texto visible |
| D3 | `sessionProtocol.ts` | Los bloques `{ type: 'thinking', thinking }` de `assistant` y del historial se perdían | No había razonamiento en el mensaje final ni en el historial | `assistant_final`/`tools` llevan `reasoning?` solo si existe. Un `assistant` con solo razonamiento produce `reasoning_delta`. `historyTurns` une las entradas `thinking` de Claude Code (que van en su propia línea) al siguiente turno del agente, y se descartan al llegar un turno del usuario |
| D4 | `sessionProtocol.ts` | Un `result` de Claude Code con `is_error: true` o `subtype: error_*` sin `result` de texto (`error_max_turns`, `error_during_execution`) salía sin `error` | `events.ts` lo cerraba como éxito (`finishStream(sid, true)`), en contra de CA-04 | El error se toma, por orden, de `result`, `errors[]` y `subtype` |
| D5 | `sessionProtocol.ts` | `error` con forma de objeto JSON-RPC (`{ code, message }`) perdía el motivo | El fallo se veía sin explicación | `errorText` acepta una cadena, `{ message }` o una lista |
| D6 | `permissionJournal.ts` | El diario solo se vaciaba con `paused` y `exit`. `claude.rs` retira las peticiones de la sesión al recibir `result`, pero el diario las conservaba | Al remontar la conversación, `store.loadSessionHistory` rehidrataba permisos fantasma cuya respuesta ya no tiene destino | Se vacía también con `result`, `turn_end`, `done` y `error`, salvo si el mensaje es de un subagente (`parent_tool_use_id`) |
| D7 | `permissionJournal.ts` | `control_cancel_request` de Claude Code no retiraba la petición | El permiso cancelado seguía pendiente al remontar | Se retira por el `request_id` exacto |
| D8 | `permissionJournal.ts` | Los campos de ID no coincidían con los del normalizador (`requestId` en `control_request`, `request_id` en `permission`) | Una petición visible en vivo podía faltar al remontar | Se aceptan los mismos campos y con las mismas reglas: en Claude Code el ID tiene que ser una cadena |
| D9 | `streamJournal.ts` | `done` no cerraba el fragmento, a diferencia del normalizador | El prefijo de un turno terminado se arrastraba al siguiente | `done` pasa a ser un fin de turno |
| D10 | `streamJournal.ts` | Los mensajes de subagente entraban en el fragmento y un `assistant` interno lo vaciaba | Se perdía el prefijo del turno principal o se llenaba hasta `MAX`, lo que provocaba un `gap` falso | Se ignora todo lo que trae `parent_tool_use_id` |
| D11 | `streamJournal.ts` | `replay` sumaba los eventos reproducidos al prefijo local | Los eventos se duplicaban al reproducir el historial | `replay` reinicia el fragmento. `ready` sin turno en marcha lo libera, porque el historial ya es autoritativo |
| D12 | `streamJournal.ts` | Un `type` que no fuera una cadena (por ejemplo `7`) se registraba | Datos corruptos dentro del fragmento | Se exige `type` de tipo cadena |

Sin defectos:

- **`streamPaint.ts`**: agrupa, respeta la ventana y no pierde lo que se marca durante un volcado. Si `aplicar` lanza una excepción, ese lote se pierde, pero el agrupador sigue funcionando. Es intencionado: reintentar el lote podría repetir el fallo en bucle.
- **`continuity.ts`**: es memoria del proceso por diseño. No persiste entre reinicios y su cobertura ya está en `tests/core.test.ts`.

## 2. Matriz de cobertura

| Requisito | Caso | Prueba |
|---|---|---|
| UX-37 / RF-03 | `thinking_delta` → `reasoning_delta`, `text_delta` → `delta` | `sessionProtocolRf03`: «thinking_delta es razonamiento…» |
| UX-37 | Deltas sin texto real no generan eventos | «deltas sin texto real…» |
| UX-37 | `assistant` con `thinking` + `text` | «assistant con bloque thinking separa…» |
| UX-37 | Un turno sin razonamiento no inventa `reasoning` | «un turno sin razonamiento no inventa `reasoning`» y el historial |
| UX-37 | `thinking` y `redacted_thinking`, y un `thinking` con `text`, no contaminan el texto visible | «bloque thinking solo, redacted_thinking…» |
| UX-37 | `thinking` + `tool_use` | «thinking + tool_use conserva…» |
| UX-37 | ACP `agent_thought_chunk` frente a `agent_message_chunk` | «ACP: agent_thought_chunk…» |
| UX-37 / RF-03 | Historial Claude Code con `thinking` en entrada propia | «Historial Claude Code…», «parseHistoryEntry…» |
| CA-04 | Se filtran los deltas, `assistant` y `result` de subagente y no se oculta su `control_request` | «Subagente…» |
| CA-04 | IDs exactos (UUID de Claude Code, `"<sesión>:<rpc>"` de ACP) y sin ID → `ignore` | «Permisos: los IDs…» |
| CA-04 | `turn_end` distingue `result`, `turn_end`, `done`, `exit`, `paused` y `error` | «turn_end distingue…» |
| CA-04 | Un `result` de error sin texto no se presenta como éxito | «result de error sin texto…» |
| CA-04 | Error ACP con cadena, con objeto o vacío | «error ACP con mensaje u objeto…» |
| CA-02 | Diario de permisos sin duplicados y con resolución por sesión | «permissionJournal: sin duplicados…» |
| CA-02 / CA-04 | Sin permisos fantasma tras `result`, `turn_end` o `error`; el `result` de un subagente no vacía el diario | «`result` de Claude Code descarta…», «fin de turno ACP o error…» |
| CA-02 | `control_cancel_request` | «control_cancel_request retira…» |
| CA-02 | Mismos campos de ID que el normalizador | «acepta los mismos campos de ID…» |
| CA-02 | `done`, subagente, `replay`/`ready` y datos corruptos en el diario de stream | «streamJournal: …» (5 pruebas) |
| CA-02 | El oyente único alimenta ambos diarios; `result` limpia los dos; las cargas corruptas se descartan | `journalStartup`: «session: el oyente único…» |
| CA-02 (rendimiento) | Un evento marcado durante el volcado no se pierde ni se duplica | `streamPaint`: «un cambio marcado mientras se aplica…» |
| CA-02 | `vaciar` sin pendientes y recuperación tras un fallo de `aplicar` | `streamPaint`: «vaciar sin pendientes…» |

## 3. Verificación

| Paso | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto |
| `pnpm build` (`tsc --noEmit && vite build`) | Correcto |
| `pnpm test` | Todo pasa (1 prueba omitida ya existente). Incluye `sessionProtocolRf03` (25), `journalStartup`, `streamPaint`, `uiFoundation`, `solidApp` y `next3Historial` |

## 4. Límites explícitos (N/V)

- **Cableado de la interfaz (N/V):** `events.ts` no trata aún `reasoning_delta` ni `reasoning?`, así que no se pinta nada. `store.ts`, `types.ts` y `StreamTurnItem` no tienen campo de razonamiento: `historyTurns` devuelve `HistoryTurn = StreamTurnItem & { reasoning? }`, compatible con los consumidores actuales. Ese cableado, y su presentación en `Workspace.tsx`/`MessageView.tsx`, queda para después del merge de #222, #223 y #229, porque esos archivos están fuera de esta reserva.
- **`streamJournal.attach` sin consumidor (N/V):** en esta base ningún módulo de `src/` llama a `attach`. Las correcciones D9-D12 dejan el fragmento correcto para cuando se conecte.
- **ACP `turn_end` con `stopReason` distinto de `end_turn` (N/V):** `cancelled`, `refusal` y `max_tokens` llegan como `turn_end` sin `error`, y `events.ts` los trata como cierre normal. Distinguirlos en la interfaz requiere cambiar `events.ts`.
- **Turnos reales de proveedor en ventana nativa (N/V):** no se han ejecutado turnos reales de Claude Code ni ACP en la aplicación nativa (no hay perfiles reales ni `.app`). La cobertura procede de fixtures con la forma exacta que emiten `claude.rs` y `acp.rs`.
- **Razonamiento de Codex por `coordinator`:** usa `item/reasoning/*` en otro canal (`codexSessions.ts`) y queda fuera de esta capa.
