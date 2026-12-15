# Aceptación con proveedores reales — Fase 1 (0 cuota)

Requisitos: `CA-01`, `CA-06`, `CA-09`, `RF-04`, `RF-06`, `RF-13`, `RF-14` (y `RF-18`/`LAR-07` en lectura). Refs #175 #170.

Generado por `node scripts/validacion-v41/proveedores-reales-verificar.mjs` el 2026-12-14T11:20:00.904Z sobre `d0e5d9f84767b3e0c026daafdff7fac34ee450c2` (darwin-arm64). Resultados en bruto: [`aceptacion-proveedores-reales.json`](aceptacion-proveedores-reales.json).

## Política de esta ejecución

- Fase 1: ninguna llamada envía un prompt a un modelo (`session/prompt`, turnos o hilos). Cuota de pago gastada: **0**.
- GitHub solo en lectura: ninguna issue, PR ni release creada, editada o cerrada.
- Sin perfiles reales de Filigranas, sin credenciales personales del llavero y sin crear ni sustituir ninguna `.app`.
- Salidas saneadas antes de escribirse: tokens `gh*_`/`github_pat_`, `sk-`, `Bearer`, JWT, correos y la ruta personal (`~`).
- Estados: `PASS`, `FAIL`, `NOT_INSTALLED` (la herramienta no está en el sistema) y `NOT_EXECUTED_BY_POLICY` (Fase 2, exige aprobación).

## Resultado

PASS: 14 · FAIL: 2 · NOT_EXECUTED_BY_POLICY: 5

| Check | Requisitos | Qué comprueba | Estado | Tiempo |
| --- | --- | --- | --- | --- |
| `cli-claude-version` | RF-04, CA-01 | claude --version | **PASS** | 0.0 s |
| `cli-codex-version` | RF-04, CA-01 | codex --version | **PASS** | 0.1 s |
| `cli-opencode-version` | RF-04, CA-01 | opencode --version | **PASS** | 0.0 s |
| `cli-agy-version` | RF-04, CA-01 | agy --version | **PASS** | 0.1 s |
| `cli-gh-version` | RF-04, CA-01 | gh --version | **PASS** | 0.0 s |
| `gh-auth-status` | RF-18, CA-01 | gh auth status (token saneado) | **PASS** | 0.4 s |
| `cargo-real-tools` | RF-04, CA-01 | tools::tests::real_tools (versión y sesión de cada CLI, 0 cuota) | **PASS** | 1.3 s |
| `github-issues-read-only` | RF-18, LAR-07 | GitHub real solo lectura (0 mutaciones) | **PASS** | 2.5 s |
| `codex-app-server-sandbox` | RF-04, CA-08 | Codex app-server + sandbox real (sin modelo, hilo ni prompt) | **PASS** | 0.5 s |
| `agy-sandbox-native` | RF-04, CA-08 | Antigravity: política macOS sobre operaciones nativas y descendientes | **PASS** | 0.2 s |
| `agy-acp-no-mcp-autostart` | RF-04, CA-08 | Antigravity real: agy acp initialize + session/new, sin MCP no autorizado (sends no model prompt) | **FAIL** | 4.4 s |
| `agy-studio-policy` | RF-04, RF-13, CA-08 | Antigravity Studio: política contiene descendientes sin modelo | **PASS** | 0.2 s |
| `opencode-acp-initialize` | RF-04 | OpenCode ACP: solo initialize en directorio temporal (sin session/prompt) | **PASS** | 1.7 s |
| `studio-chrome-loopback` | RF-13, RF-14 | Studio: captura real con Chrome sobre loopback 127.0.0.1 | **PASS** | 1.1 s |
| `browser-qa-public-https` | RF-14 | Browser QA: GET de solo lectura a https://example.com (red pública, inocuo) | **PASS** | 0.9 s |
| `sbx-claude-policy-lifecycle` | RF-06, CA-09 | sbx: microVM claude, política de red y diff (zero API quota) | **FAIL** | 1.1 s |
| `paid-claude-permission` | RF-04, CA-06 | Claude: turno real con permiso | **NOT_EXECUTED_BY_POLICY** | 0.0 s |
| `paid-codex-turn` | RF-04, CA-06 | Codex: turno real app-server | **NOT_EXECUTED_BY_POLICY** | 0.0 s |
| `paid-opencode-turn` | RF-04, CA-06 | OpenCode: turno real ACP | **NOT_EXECUTED_BY_POLICY** | 0.0 s |
| `paid-agy-tiny-prompt` | RF-04, RF-13, CA-06 | Antigravity: one tiny model prompt (Studio) | **NOT_EXECUTED_BY_POLICY** | 0.0 s |
| `paid-next3-nativo` | CA-06 | tests/next3_nativo.mjs con perfil aislado (identifier com.filigranas.ide.next3prueba) | **NOT_EXECUTED_BY_POLICY** | 0.0 s |

## Fallos medidos

- `agy-acp-no-mcp-autostart`: Si responde "Authentication required", agy no tiene sesión válida en el perfil gestionado del sandbox: iniciar sesión con `agy acp --login` (acción del usuario) y repetir. No se toca la credencial personal.
- `sbx-claude-policy-lifecycle`: sbx_daemon_stopped_or_unavailable: sbx v0.55.x está instalado pero su daemon (`sbx daemon`) no estaba en marcha; no se arranca desde la batería para no cambiar el estado de la máquina. Arrancarlo y repetir con `--only sbx-claude-policy-lifecycle`.

## Alcance y límites

- `browser-qa-public-https` sale a la red pública: solo un GET a `https://example.com` con Chromium headless, sin credenciales ni escritura remota.
- `sbx-claude-policy-lifecycle` crea y borra una microVM propia con `sbx` y ejecuta `claude --version` dentro (zero API quota); no usa secretos de Anthropic.
- `agy-acp-no-mcp-autostart` usa la sesión autenticada de `agy` para `initialize` y `session/new` dentro de `sandbox-exec`; no envía prompt.
- `opencode-acp-initialize` lanza `opencode acp` en un directorio temporal, envía solo `initialize`, termina el grupo de procesos y comprueba que no queda ninguno.
- No se ejecutan `real_sbx_claude_single_paid_turn`, `jev::tests` con credencial personal ni los tests de llavero (`integrations::secrets`, `jev::credential`, `cert_tool`).

## Fase 2 (preparada, no ejecutada)

Un turno mínimo real por proveedor. Solo tras aprobación expresa del usuario y nunca en CI:

```sh
FILIGRANAS_PAID_TURN="AUTORIZO EL GASTO" node scripts/validacion-v41/proveedores-reales-verificar.mjs --with-paid-turn
```

Comandos individuales:

- `paid-claude-permission` (Claude: turno real con permiso):

  ```sh
  cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact claude::tests::real_claude_permission --nocapture
  ```
- `paid-codex-turn` (Codex: turno real app-server):

  ```sh
  cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact codex::tests::real_codex_turn --nocapture
  ```
- `paid-opencode-turn` (OpenCode: turno real ACP):

  ```sh
  cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact acp::tests::real_opencode_turn --nocapture
  ```
- `paid-agy-tiny-prompt` (Antigravity: one tiny model prompt (Studio)):

  ```sh
  cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact antigravity::tests::real_studio_structured_turn --nocapture
  ```
- `paid-next3-nativo` (tests/next3_nativo.mjs con perfil aislado (identifier com.filigranas.ide.next3prueba)):

  ```sh
  FILIGRANAS_NEXT3_RESULTADO=$TMP/next3.json FILIGRANAS_NEXT3_RAIZ=$TMP/raiz node tests/next3_nativo.mjs  # + tauri dev --no-watch --config '{"identifier":"com.filigranas.ide.next3prueba",...}' por fase
  ```

## Evidencias (saneadas)

### `cli-claude-version` — PASS

```sh
claude --version
```

```text
2.1.346 (Claude Code)
```

### `cli-codex-version` — PASS

```sh
codex --version
```

```text
codex-cli 0.177.1
```

### `cli-opencode-version` — PASS

```sh
opencode --version
```

```text
opencode v2.5.1
```

### `cli-agy-version` — PASS

```sh
agy --version
```

```text
1.5.30
```

### `cli-gh-version` — PASS

```sh
gh --version
```

```text
gh version 2.101.0 (2026-09-15)
https://github.com/cli/cli/releases/tag/v2.101.0
```

### `gh-auth-status` — PASS

```sh
gh auth status --hostname github.com
```

```text
github.com
  ✓ Logged in to github.com account BilalGates (keyring)
  - Active account: true
  - Git operations protocol: https
  - Token: [REDACTED]
  - Token scopes: 'gist', 'read:org', 'repo', 'workflow'
```

### `cargo-real-tools` — PASS

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact tools::tests::real_tools --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.14s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
codex      instalada=true sesión=Some(true) · codex-cli 0.177.1
claude     instalada=true sesión=Some(true) · 2.1.346 (Claude Code)
opencode   instalada=true sesión=Some(false) · Claude Agent    Claude Agent                stored
agy        instalada=true sesión=None · 1.5.30
devin      instalada=false sesión=None · no está instalada o no está en el PATH
gh         instalada=true sesión=Some(true) · gh version 2.101.0 (2026-09-15)
test tools::tests::real_tools ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 873 filtered out; finished in 1.07s
```

### `github-issues-read-only` — PASS

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact delivery::github_issues::tests::real_github_issues_read_only --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.14s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
REPO_ALIAS: pedido=bilalgates/filigranas-ide canonico=ProyectoGT/filigranas-ide
ISSUES_REAL: repo=bilalgates/filigranas-ide count=9
  #176 [OPEN] Nueva identidad de Filigranas (https://github.com/ProyectoGT/filigranas-ide/issues/176)
  #175 [OPEN] Issue 5 — Consolidación y continuación del roadmap original (https://github.com/ProyectoGT/filigranas-ide/issues/175)
  #174 [OPEN] Issue 4 — Certificación de Jev y cierre de gates (https://github.com/ProyectoGT/filigranas-ide/issues/174)
  #173 [OPEN] Issue 3 — Certificación de las integraciones H3 y H4 (https://github.com/ProyectoGT/filigranas-ide/issues/173)
  #172 [OPEN] Issue 2 — Validación nativa de agentes y experiencia de trabajo (https://github.com/ProyectoGT/filigranas-ide/issues/172)
DETAIL_REAL: #176 id=I_kwDOVvsjHc8AAAABmvF6Bw titulo=Nueva identidad de Filigranas
test delivery::github_issues::tests::real_github_issues_read_only ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 873 filtered out; finished in 2.32s
```

### `codex-app-server-sandbox` — PASS

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.12s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
test codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 873 filtered out; finished in 0.29s
```

### `agy-sandbox-native` — PASS

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact antigravity::tests::macos_policy_is_effective_for_native_operations_and_descendants --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.13s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
test antigravity::tests::macos_policy_is_effective_for_native_operations_and_descendants ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 873 filtered out; finished in 0.04s
```

### `agy-acp-no-mcp-autostart` — FAIL

Diagnóstico: Si responde "Authentication required", agy no tiene sesión válida en el perfil gestionado del sandbox: iniciar sesión con `agy acp --login` (acción del usuario) y repetir. No se toca la credencial personal.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact antigravity::tests::real_antigravity_does_not_autostart_workspace_mcp --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.13s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test

thread 'antigravity::tests::real_antigravity_does_not_autostart_workspace_mcp' (22763326) panicked at src/antigravity.rs:304:113:
called `Result::unwrap()` on an `Err` value: "[-32000] Authentication required"
note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace
test antigravity::tests::real_antigravity_does_not_autostart_workspace_mcp ... FAILED

failures:

failures:
    antigravity::tests::real_antigravity_does_not_autostart_workspace_mcp

test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 873 filtered out; finished in 4.21s

error: test failed, to rerun pass `--lib`
```

### `agy-studio-policy` — PASS

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact antigravity::tests::studio_policy_contains_descendants_without_a_model --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.12s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
test antigravity::tests::studio_policy_contains_descendants_without_a_model ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 873 filtered out; finished in 0.03s
```

### `opencode-acp-initialize` — PASS

```sh
opencode acp  # stdin: {"method":"initialize"} y cierre
```

```text
initialize result={"protocolVersion":1,"agentCapabilities":{"loadSession":true,"mcpCapabilities":{"http":true,"sse":false},"promptCapabilities":{"embeddedContext":true,"image":true},"sessionCapabilities":{"additionalDirectories":{},"close":{},"delete":{},"fork":{},"list":{},"resume":{}},"_meta":{"opencode/child-session-updates":true}},"agentInfo":{"name":"OpenCode","version":"2.5.1"},"authMethods":["opencode-login"]}
methods_sent=["initialize"]
process_group_alive_after_SIGTERM=false
stderr_tail=
```

### `studio-chrome-loopback` — PASS

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact studio::design::tests::captures_real_local_page_at_the_requested_size --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.13s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
test studio::design::tests::captures_real_local_page_at_the_requested_size ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 873 filtered out; finished in 0.93s
```

### `browser-qa-public-https` — PASS

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact browser::qa_runtime::tests::real_public_https_browser --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.14s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
{"status":"passed","evidenceDir":"/var/folders/q2/k8wk_5c1239_hdng4l62hv080000gn/T/filigranas-qa-public-789e67e5-cc71-4f3c-910a-2fde3f003ff2","headSha":"d0e5d9f84767b3e0c026daafdff7fac34ee450c2","pinnedIp":"104.20.23.154"}

test browser::qa_runtime::tests::real_public_https_browser ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 873 filtered out; finished in 0.77s
```

### `sbx-claude-policy-lifecycle` — FAIL

Diagnóstico: sbx_daemon_stopped_or_unavailable: sbx v0.55.x está instalado pero su daemon (`sbx daemon`) no estaba en marcha; no se arranca desde la batería para no cambiar el estado de la máquina. Arrancarlo y repetir con `--only sbx-claude-policy-lifecycle`.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact sandbox::tests::real_sbx_claude_policy_and_diff_lifecycle --nocapture
```

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.13s
     Running unittests src/lib.rs (src-tauri/target/debug/build/filigranas/f1179326b95bb1be/out/filigranas_lib-f1179326b95bb1be)

running 1 test
EVIDENCE_DIRECTORY=/var/folders/q2/k8wk_5c1239_hdng4l62hv080000gn/T/filigranas-h41-claude-4627a539-56b9-4f51-96e2-f1838f7264d9 (synthetic worktree; real sbx claude microVM; zero API quota)

thread 'sandbox::tests::real_sbx_claude_policy_and_diff_lifecycle' (22766339) panicked at src/sandbox.rs:2301:9:
sbx_daemon_stopped_or_unavailable
note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace
test sandbox::tests::real_sbx_claude_policy_and_diff_lifecycle ... FAILED

failures:

failures:
    sandbox::tests::real_sbx_claude_policy_and_diff_lifecycle

test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 873 filtered out; finished in 0.95s

error: test failed, to rerun pass `--lib`
```

### `paid-claude-permission` — NOT_EXECUTED_BY_POLICY

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact claude::tests::real_claude_permission --nocapture
```

```text
requiere --with-paid-turn + FILIGRANAS_PAID_TURN y aprobación expresa del usuario
```

### `paid-codex-turn` — NOT_EXECUTED_BY_POLICY

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact codex::tests::real_codex_turn --nocapture
```

```text
requiere --with-paid-turn + FILIGRANAS_PAID_TURN y aprobación expresa del usuario
```

### `paid-opencode-turn` — NOT_EXECUTED_BY_POLICY

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact acp::tests::real_opencode_turn --nocapture
```

```text
requiere --with-paid-turn + FILIGRANAS_PAID_TURN y aprobación expresa del usuario
```

### `paid-agy-tiny-prompt` — NOT_EXECUTED_BY_POLICY

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact antigravity::tests::real_studio_structured_turn --nocapture
```

```text
requiere --with-paid-turn + FILIGRANAS_PAID_TURN y aprobación expresa del usuario
```

### `paid-next3-nativo` — NOT_EXECUTED_BY_POLICY

```sh
FILIGRANAS_NEXT3_RESULTADO=$TMP/next3.json FILIGRANAS_NEXT3_RAIZ=$TMP/raiz node tests/next3_nativo.mjs  # + tauri dev --no-watch --config '{"identifier":"com.filigranas.ide.next3prueba",...}' por fase
```

```text
manual: requiere tauri dev con perfil aislado y aprobación expresa
```
