# S8 — Verificación del sandbox nativo de Codex sin modelo (VT-01/WS-02 parcial)

**Fecha:** 2026-12-04  
**Sesión:** sesión única directa sobre `workspace-v13` (`sesion/workspace-v13`, base `f6abf6d`), sin coordinador ni agentes externos.  
**Entorno:** macOS arm64, `codex-cli 0.173.0` (`~/Library/pnpm/bin/codex`).  
**Alcance:** únicamente prueba ignorada en `src-tauri/src/codex.rs` (`#[cfg(test)]`) e informe; sin cambios de producción, sin cambios de esquema SQLite y sin llamadas a modelos.

## 1. Descubrimiento de capacidades y esquema instalado

Antes de escribir código se inspeccionó la CLI instalada mediante:

- `codex --version` → `codex-cli 0.173.0`
- `codex app-server --help` y `codex app-server generate-json-schema --out <tmp>`

El esquema real generado (`ClientRequest.json` y `v2/CommandExecParams.json`) confirma la existencia del método `command/exec`:

- Descripción oficial del esquema: *"Run a standalone command (argv vector) in the server sandbox without creating a thread or turn."*
- Parámetros verificados: `command: string[]`, `cwd: string | null`, `sandboxPolicy: SandboxPolicy | null`, `timeoutMs: int64 | null`.
- Variantes verificadas de `SandboxPolicy`:
  - `{"type": "readOnly", "networkAccess": false}`
  - `{"type": "workspaceWrite", "writableRoots": [<abs>], "excludeSlashTmp": true, "excludeTmpdirEnvVar": true, "networkAccess": false}`
- Respuesta verificada (`v2/CommandExecResponse.json`): `exitCode`, `stdout`, `stderr`.

No se inventaron métodos ni payloads ni se simuló mediante una shell ordinaria.

## 2. Prueba ignorada implementada y ejecutada

Prueba añadida en `src-tauri/src/codex.rs` (`#[cfg(test)] mod tests`):

- `codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write` (`#[ignore]`)
- Lanza `codex app-server --listen stdio:// -c mcp_servers={}` en un directorio scratch desechable (`writable/` + `outside/`), con `RAII` (`Drop`) para matar el proceso hijo y eliminar el scratch.
- Ejecuta únicamente `initialize` → `initialized` → tres llamadas `command/exec` con `/usr/bin/touch`:
  1. `readOnly` sobre `writable/denied-readonly.txt` → **denegado** (`exitCode != 0`, archivo inexistente).
  2. `workspaceWrite` (`writableRoots: [writable]`, `excludeSlashTmp: true`, `excludeTmpdirEnvVar: true`) sobre `writable/allowed-workspace-write.txt` → **permitido** (`exitCode == 0`, archivo creado).
  3. `workspaceWrite` con la misma política sobre `outside/denied-outside.txt` → **denegado** (`exitCode != 0`, archivo inexistente).

### Aislamiento de la prueba

- Sin `thread/start`, `turn/start`, prompt ni llamada a modelos.
- Sin modificar ni copiar credenciales, `CODEX_HOME`, perfiles, instrucciones del repositorio, aplicaciones ni lanzar MCP externos (`-c mcp_servers={}`).

## 3. Resultado ejecutado en esta sesión

- Comando: `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write -- --ignored --exact --nocapture`
- Resultado: **1 passed; 0 failed** (`0.69s`).

## 4. Límites y alcance (qué NO certifica)

- Verifica únicamente que el ejecutor nativo `command/exec` de `codex app-server` (`0.173.0` en macOS) aplica `readOnly` y `workspaceWrite` con raíces explícitas sobre una orden literal.
- **No** certifica:
  - el comportamiento completo del Project Manager (herramientas dinámicas, `thread/start`, `turn/start`, aprobación o instrucciones);
  - cambios de rol o reutilización de hilos/procesos entre modos (`read-only` ↔ `workspace-write`);
  - quiescencia real ni limpieza de procesos descendientes tras cancelación/pausa;
  - leases de escritor en producción ni protección de otros escritores (editor, PTY, servicios, Git, otros proveedores);
  - comportamiento en Windows/Linux ni en versiones distintas de `codex-cli`.
