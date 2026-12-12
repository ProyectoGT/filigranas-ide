# Validación v4.1 · Selector e integración UI de OpenCode

13 de diciembre de 2026 · macOS arm64 · base `origin/main` @ `1570df25f23e97e91bf57c63dfde848c03f361b5` (con PR #205 ACP ya integrada). Refs #172 (RF-04, CA-06, CA-08).

## Alcance implementado

- **Identidad como ejecutor (no director/PM ni gates Jev):**
  - `src/providers.ts`: `opencode` registrado en `EXECUTION_PROVIDERS` con `projectManager: false`. `ManagerProvider` permanece restringido a `'claude' | 'codex'`.
  - `src-tauri/src/providers.rs`: `opencode` registrado en `PROVIDERS` con `transport: "acp"` y `project_manager: false`.
- **Descubrimiento ACP sin consumir turnos:**
  - `src-tauri/src/providers.rs`: `diagnose_opencode` y enrutado en `provider_probe("opencode")` ejecutan `opencode acp` (`initialize` + `session/new` en carpeta temporal + `session/delete`/`session/close`), sin enviar prompts ni leer archivos de credenciales, publicando `configOptions` y `agentCapabilities` reales.
  - `src-tauri/src/tools.rs`: `tools_status` incluye las ramas de `opencode` usando `diagnose_opencode` cuando la CLI está instalada o registrando desconexión explícita si falta.
- **Recuperación de modelo retirado en ACP sin perder conversación ni trabajo:**
  - `src-tauri/src/acp.rs`: ruta explícita de `set_option("model")` para OpenCode que arranca/carga la sesión nativa (`session/load` si ya existe `provider_session`) sin reaplicar el modelo retirado antiguo, valida `allowed()` y solo persiste opciones efectivas, historial y `providers::observe` tras confirmar `currentValue == value`. Si el reemplazo es inválido, falla el RPC o no se aplica, se descarta el proceso provisional sin escribir opciones provisionales, conservando la sesión y manteniendo `ensure`/`send`/`attach` bloqueados hasta su resolución. Antigravity permanece intacto.
- **Selector real y configuración de sesión (`SessionBar.tsx` + `sessionConfig.ts`):**
  - OpenCode seleccionable en `SessionBar` antes y durante una sesión, consultando catálogo/variantes vía `provider_probe("opencode")` sin abrir conversación ni enviar prompts.
  - Variantes de razonamiento estrictamente ligadas a lo devuelto por OpenCode para el modelo activo; nunca se asumen esfuerzos de otro modelo ni se usa `EFFORTS` completo como catálogo de OpenCode.
  - Modelo o variante no revelados se etiquetan explícitamente como `Desconocido`.
  - Elección no disponible (modelo retirado o variante ausente) se muestra explícitamente; permite corregir el modelo retirado sin perder la conversación y bloquea `ready` en `createConfigured` para evitar envíos silenciosos o dobles creaciones concurrentes.
  - Guardia de identidad por proyecto/sesión y época (`contextEpoch` + secuencia por sesión) contra respuestas tardías A→B→A.
- **Resolución de esfuerzo real en envío normal y cola (`slashCommands.ts`, `store.ts`, `composer.ts`):**
  - Función compartida `resolveEffortForSend` / `resolveSessionEffort` en `src/app/domain/slashCommands.ts` consumida por `dispatchComposerSend` y `appActions.finishStream` (`src/app/store.ts`).
  - Para OpenCode resuelve el `value` ACP real (incluyendo `default`, `none` y variantes cuyo `name` visible difiere de su `value`) sin sustituir silenciosamente a `medium`, devuelve `null` si el esfuerzo es `Desconocido`/no revelado, y reevalúa el esfuerzo tras `ensureSession` para no enviar un `Medio` provisional capturado antes de resolver la sesión.
- **Validación backend de variantes en `claude.rs`:**
  - `src-tauri/src/claude.rs`: `validate_effort` mantiene la validación estricta de `EFFORTS`/`"auto"` para `claude`/`codex`/`agy` y permite para sesiones `opencode` variantes ACP reales válidas (`default`, `none`, `deep_think`, etc., no vacías, sin caracteres de control/espacios y longitud ≤ 64), delegando la comprobación frente al catálogo efectivo a `acp.rs::apply_effort` tanto en `send_content` como en `send_prepared_content`.
  - Verificado que `routing::prepare` (`src-tauri/src/routing.rs`) devuelve `Ok(effort)` sin alterar variantes de sesiones directas de OpenCode en cola.

## Comprobaciones ejecutadas

| Comprobación | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto |
| `pnpm build` (`tsc --noEmit && vite build`) | Correcto (sin errores) |
| `node --experimental-strip-types --test tests/opencodeUi.test.ts` | 4/4 pasan (identidad, resolución compartida `resolveEffortForSend`, reevaluación tras `ensureSession`, y montaje real de `Composer.tsx` + `SessionBar.tsx` + cola `finishStream` en Chromium: descubrimiento sin prompts, variantes reales sin `EFFORTS`, creación y bloqueo de doble envío, variante ausente, envío real y cola con `default`, `none`/`Sin razonamiento` y `deep_think`/`Profundo`, esfuerzo `Desconocido`→`null`, modelo retirado conservando borrador y corrección, respuesta tardía A→B→A, preservación de `claude`) |
| `pnpm test` | 259 pasan, 0 fallan, 1 omitida preexistente |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Sin avisos |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` (`claude::`, `acp::`, `providers::`, `routing::`) | `claude::` 8/0 (1 ign.), `acp::` 22/0 (1 ign.), `providers::` 2/0, `routing::` 3/0 |

## Límites y pendiente

- **Turno real desde la app nativa:** no se consumió un turno real adicional en esta PR porque el protocolo ACP real con OpenCode 2.4.6 ya quedó verificado en PR #205 (`docs/validacion-v41/opencode-acp.md`). Queda pendiente la verificación interactiva en ventana nativa macOS/Windows con un modelo autorizado (p. ej. GLM 5.3).
- **Imágenes en OpenCode:** siguen deshabilitadas a propósito hasta implementar y probar el transporte de imágenes en `acp.rs`; la UI muestra el aviso explícito.
