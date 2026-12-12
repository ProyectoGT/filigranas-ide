# Validación v4.1 · OpenCode por ACP

12 de diciembre de 2026 · macOS arm64 · OpenCode 2.4.6 instalado (`~/.opencode/bin/opencode`), sin actualizar · base `origin/main` @ `8026266`. Refs #172 (RF-04, CA-06, CA-08).

Alcance: compatibilidad del adaptador existente `src-tauri/src/acp.rs`. No hay adaptador alternativo ni catálogo estático. RF-04 **no** queda completo, porque falta el recorrido en la interfaz (ver Pendiente).

## Protocolo observado sin prompts

Se usó un cliente ACP mínimo en una carpeta temporal con `initialize`, `session/new` y `session/set_config_option`. Las dos sesiones de sondeo se borraron después con `session/delete`.

| Contrato | Observado en OpenCode 2.4.6 | Adaptador |
|---|---|---|
| `initialize` | `protocolVersion: 1`, `loadSession: true`, `promptCapabilities.image: true`, `sessionCapabilities` close/delete/fork/list/resume, `authMethods: opencode-login` | Exige la versión 1 y usa `session/load`: compatible |
| Catálogo de modelos | `configOptions[id=model, category=model]` con 102 valores reales; actual `opencode/deepseek-v4.1-flash-free` (configuración del usuario). Sin campo `models` | Lee `configOptions`; no inventa modelos |
| Variantes | `configOptions[id=effort, category=thought_level]`. Dependen del modelo: deepseek-v4.1-flash-free ofrece `low/high/max/default`, hy4-flash-free ofrece `none/high/default` | Editables `model` y `thought_level`; `mode` queda fuera |
| Cambio de modelo | **Devuelve `effort` a `default`** y sustituye sus valores | Corregido (ver abajo) |
| Valores no válidos | Error `-32602` (`model not found` / `effort not found`) | `allowed()` lo filtra antes de enviarlo |
| Permisos | Opciones literales `once/allow_once`, `always/allow_always` (solo si la regla puede guardarse) y `reject/reject_once`. Si la respuesta no es `selected`, OpenCode aplica `reject` | `decline` envía `reject` y `cancel`/interrupción envía `cancelled`, que OpenCode trata como rechazo |
| Cancelación | Notificación `session/cancel` | `interrupt` responde `cancelled` a los permisos pendientes de la sesión y envía un único `session/cancel` |

Fuente de las filas de permisos: cadenas del binario instalado. No se pidió ningún permiso a un proveedor real.

## Incompatibilidad demostrada y corrección

`ensure` reaplicaba las opciones guardadas en orden alfabético (`serde_json::Map` sin `preserve_order`): primero `effort` y después `model`. Con OpenCode 2.4.6, el cambio de modelo devolvía el razonamiento a `default`. Si el modelo inicial no ofrecía la variante, `effort` ni siquiera se enviaba. Por tanto, al reabrir el proceso se perdía la variante elegida (por ejemplo, `max`).

Corrección mínima: `reapply()` aplica primero la opción de categoría `model` y después el resto. Mantiene el comportamiento estricto de Antigravity.

`opencode_saved_variant_survives_reopening_because_model_is_applied_first` falla sin el cambio (`left: "default"`, `right: "max"`) y pasa con él.

## Pruebas

| Prueba | Tipo | Resultado |
|---|---|---|
| `opencode_saved_variant_survives_reopening_because_model_is_applied_first` | Servidor ACP controlado con la semántica observada, `reapply` real | Pasa |
| `opencode_unavailable_saved_variant_is_skipped_without_inventing_one` | Ídem; variante ausente en el modelo, `mode` no enviado, modo estricto | Pasa |
| `opencode_permission_options_map_decisions_and_cancel_rejects` | Opciones literales de OpenCode 2.4.6 | Pasa |
| `opencode_interrupt_answers_pending_permission_and_cancels_the_turn` | `Acp::interrupt` real contra servidor controlado: `cancelled` al permiso, un solo `session/cancel` y la otra sesión intacta | Pasa |
| `real_opencode_turn` (ignorada) | Proveedor real, un turno trivial de solo lectura | Pasa (abajo) |
| `cargo test --locked --lib` | Suite completa | 653 pasan, 33 ignoradas |
| `cargo clippy --locked --all-targets` | — | Sin avisos |
| `pnpm install --frozen-lockfile`, `pnpm build` | — | Correctos |

### Proveedor real

`cargo test --locked --lib real_opencode_turn -- --ignored --nocapture`, ejecutado una vez:

- Antes del prompt, el test fija `model=opencode/deepseek-v4.1-flash-free` y `effort=max` con `session/set_config_option`, solo en esa sesión. No cambia la configuración global. La respuesta del agente confirma ambos valores; si no, el test borra la sesión y aborta sin enviar el prompt.
- Resultado de `session/prompt`: `stopReason: end_turn`, `usage {inputTokens: 10807, outputTokens: 4, cachedReadTokens: 1152, totalTokens: 11963}`.
- Streaming: `available_commands_update`, `config_option_update`, `agent_message_chunk` («hola») y `usage_update`.
- `session/load` en otro proceso reprodujo el mensaje del usuario. Después, `session/delete` borró la sesión.
- Modelo efectivo: `opencode/deepseek-v4.1-flash-free` con variante `max`, según el `currentValue` confirmado por el agente. El resultado del turno no repite el modelo. Si `configOptions` no trae modelo, el adaptador usa `models.currentModelId`; si tampoco existe, el modelo queda desconocido (`None`) y no se rellena.
- Envío único: un `session/prompt` por turno, sin reintentos.
- Procesos: solo los del test, terminados al acabar. Los procesos OpenCode preexistentes (Orca, servicio en segundo plano) no se tocaron.

## Capacidad nativa frente a interfaz

| Capacidad | OpenCode (nativo) | Filigranas hoy |
|---|---|---|
| Selección de proveedor | — | `src/providers.ts` no incluye OpenCode: **no se puede elegir en la interfaz** |
| Imágenes | `promptCapabilities.image: true` | El compositor la desactiva para `opencode` (`composer.ts`) y el adaptador solo envía texto |
| Variante en delegación | `effort` por sesión | `send` solo aplica el `effort` delegado a `agy`; con OpenCode se ignora |
| `config_option_update` | Lo emite durante el turno | Se reenvía como `update`, pero no actualiza `Proc.config` |
| `mode` (`build`/`plan`) | Editable | Excluido a propósito (puede saltarse permisos) |

## Pendiente

- Recorrido en la interfaz: habilitar OpenCode exige ampliar `providers.ts`/`providers.rs`, revisar el IPC y obtener la autorización del coordinador. Sin ese recorrido, RF-04 no está completo para OpenCode.
- `set_option` guarda `effort` aunque un cambio de modelo posterior lo devuelva a `default`. Al reabrir, se reaplicará el valor guardado si el nuevo modelo lo admite, aunque la interfaz mostrara `default`. Corregirlo toca el flujo compartido de opciones; queda para coordinar.
- Permiso real y cancelación de un turno real: verificados solo contra el contrato (servidor controlado y cadenas del binario). Requieren un turno con herramienta, que queda fuera del límite de un turno trivial.
- Variante delegada para OpenCode e imágenes: diferencias de interfaz descritas arriba, sin cambios.
