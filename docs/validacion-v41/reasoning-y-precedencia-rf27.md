# Validación v4.1: cableado real de `reasoning`, `Session.paused` y precedencia RF-27 (`UX-37` · `RF-03` · `RF-01` · `RF-27` · `CA-04`)

- **Fecha:** 2026-12-14
- **Base:** `origin/main` @ `d0e5d9f84767b3e0c026daafdff7fac34ee450c2`
- **Rama:** `BilalGates/v41-reasoning-precedencia-rf27`
- **Issues:** Refs #172 #175 #170 (no se cierran)
- **Modelo / esfuerzo efectivo:** Gemini 4 Neon (Medium)
- **Alcance:** cableado frontend/TS de `reasoning` y `Session.paused` hasta `src/next3/data/real.ts`, más auditoría y blindaje de precedencia `sesión > proyecto > global` en `src/next3/data/sessionConfig.ts` y `src/app/store.ts`. No se tocan `src-tauri/`, `package.json`, `pnpm-lock.yaml`, `src/ipc.ts`, `src/mock.ts`, `src/next3/store.ts`, `src/next3/views/*`, `src/next3/ui/*` ni `scripts/validacion-v41/`. No se compila `.app`.

## 1. Matriz de tubería auditada

| Etapa | Archivo | Responsabilidad auditada | Estado |
|---|---|---|---|
| Protocolo | `src/app/domain/sessionProtocol.ts` | Normaliza `thinking_delta`, bloques `thinking`, `agent_thought_chunk` y `historyTurns` (`HistoryTurn.reasoning`) sin contaminar texto visible | Auditado (base v4.1) |
| Bus de eventos | `src/app/events.ts` | Despacha `reasoning_delta` hacia `appendReasoningDelta`, propaga `event.reasoning` en `assistant_final` y `tools`, y exporta `handleSessionEvent` para pruebas deterministas | Cableado |
| Store núcleo | `src/app/store.ts` | Acumula `reasoningBySession[sid]` separado del texto visible, persiste `StreamTurnItem.reasoning` en `finalizeAssistantMessage`/`appendTools`/`appendUserChunk`/`finishStream`, limpia en `finishStream`/`setTurns` y separa turnos `agent` tras `user_chunk` en `appendStreamDelta` | Cableado y blindado |
| Tipo de turno | `src/ui/components/StreamTurnList.tsx` | Añade `reasoning?: string` opcional en `StreamTurnItem` | Cableado |
| Contrato Next 3 | `src/next3/types.ts` | Añade `reasoning?: string` en `Message` y `paused?: boolean` en `Session` | Cableado |
| Proyección real | `src/next3/data/real.ts` | Proyecta `Message.reasoning` en turnos persistidos y en vivo (sin inventar si falta), reacciona a `reasoningBySession` y `t.reasoning`, y proyecta `Session.paused` + reactividad en `buildWorld` sin tocar temas | Cableado |
| Precedencia RF-27 | `src/next3/data/sessionConfig.ts` y `src/app/store.ts` | Aislamiento por proyecto de `projectPerm` y `next.perm`, secuencia monotónica de permisos por sesión, proyecto dueño de sesión en IPC y protección de `pinned[sid]` frente a `loadModels` tardío | Blindado |

## 2. Defectos hallados y corregidos (rojo → verde)

Primero se ejecutó `tests/reasoningYPrecedenciaRf27.test.ts` contra la base: 6 de 7 pruebas fallaron (más el caso de `replay` ACP añadido durante la verificación). Tras las correcciones pasan las 9 pruebas.

| # | Archivo | Defecto demostrado en rojo | Corrección aplicada (verde) |
|---|---|---|---|
| D1 | `src/app/events.ts`, `src/app/store.ts`, `src/ui/components/StreamTurnList.tsx`, `src/next3/types.ts`, `src/next3/data/real.ts` | `reasoning_delta`, `event.reasoning` (`assistant_final`/`tools`) y `HistoryTurn.reasoning` no llegaban al store ni a `Message.reasoning` | Buffer `reasoningBySession` separado por `sid`, persistencia en `StreamTurnItem.reasoning`, limpieza en `finishStream`/`setTurns`, y proyección reactiva en `RealBackend.buildMessages` (en vivo y persistido) omitiendo `reasoning` cuando está ausente/vacío |
| D2 | `src/app/store.ts` | En `replay` ACP, `appendStreamDelta` solo comprobaba `id !== liveTurn.get(sid)` sin verificar `role === 'agent'`, concatenando texto del agente sobre el turno `user` previo | Se exige `existing[existing.length - 1].role === 'agent'` para continuar el turno en vivo; si el último es `user`, se abre un turno `agent` nuevo |
| D3 | `src/next3/types.ts`, `src/next3/data/real.ts` | `Session.paused` no existía en el contrato Next 3 ni se proyectaba ni observaba en `RealBackend` | `paused?: boolean` en `Session`, mapeo `paused: Boolean(s.paused)` en `buildWorld` y seguimiento de `s.paused` en el efecto reactivo de `RealBackend` |
| D4 (RF-27) | `src/next3/data/sessionConfig.ts` | `ui.projectPerm` y `next.perm` eran globales sin propietario de proyecto: un permiso amplio elegido en proyecto A se fugaba a proyecto B (incluso si fallaba la lectura IPC de B) | Almacén `projectPermByProject` por ruta de proyecto, propietario `permOwnerProject` para `next.perm` y restauración a `'ask'` en cambios de proyecto o error de lectura |
| D5 (RF-27) | `src/app/store.ts` | `loadPermissionMode(sid)` obsoleto podía sobrescribir un `setSessionPermissionMode(sid, mode)` más reciente; además ambas llamadas usaban `appState.activeProject` en lugar del proyecto dueño de `sid` | Secuencia monotónica `permSeqBySession` compartida entre lectura y escritura, y uso de `appState.sessions[sid]?.project ?? appState.activeProject` |
| D6 (RF-27) | `src/next3/data/sessionConfig.ts` | `loadModels` (`claude`/`codex`) podía pisar `pinned[sid]` tras una selección explícita `pickModel` en vuelo y, con `sid === null`, podía tomar una sesión de otro proyecto | `optionSeq[sid]` incrementado en `applyModel` para todos los motores; `loadModels` solo fija `pin` si no hubo cambio explícito posterior y prioriza sesiones del proyecto activo |

Invariante verificado sin defecto previo:
- **No persistencia de `perm: 'full'` (`fn3.nueva`):** al arrancar con `perm: 'full'` en `localStorage`, `sessionConfig.ts` fuerza `perm: null` al leer y omite `perm` al escribir.

## 3. Verificación ejecutada

| Comando | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto (`Already up to date`) |
| `pnpm build` (`tsc --noEmit && vite build`) | Correcto (0 errores TS, bundle generado) |
| `node --experimental-strip-types --test tests/reasoningYPrecedenciaRf27.test.ts tests/sessionProtocolRf03.test.ts tests/opencodeUi.test.ts tests/homeKanban.test.ts` | 45/45 pruebas en verde, 0 fallos |
| `pnpm test` | 382/383 pruebas en verde, 0 fallos, 1 skip opt-in preexistente (`tests/browserQaRuntime.test.ts`: `real Chromium: detect, correct and reverify a local application; capture glove and network errors`) |

## 4. Límites explícitos (N/V)

- **Renderizado visual en `Workspace.tsx` (N/V):** pasar `reasoning={m.reasoning}` a `<MessageView />` en `src/next3/views/Workspace.tsx` queda explícitamente diferido para después de integrar `#246` (fuera de esta reserva).
- **Turnos reales con proveedor en ventana nativa (N/V):** las pruebas son deterministas sobre fixtures del protocolo real de `claude.rs` y `acp.rs` y mocks de IPC; no se ejecutaron llamadas en vivo a Claude Code/ACP ni se construyó `.app`.
- **Razonamiento de Codex por `coordinator` (N/V):** `codexSessions.ts` usa el canal `coordinator` y queda fuera de esta tubería.
