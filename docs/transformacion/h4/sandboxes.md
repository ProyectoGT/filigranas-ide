# H4.1 · Docker Sandboxes

## Alcance y estado

HALL-083, HALL-141 y aislamiento de HALL-146; SB-01..06. Backend Rust e IPC, sin cambios en `src/app/**`, `src/styles/**` ni la instalación de Filigranas. No se declara superado G-H4 ni G-OA3, no se activa Jev y no se inicia H5.

## Implementado

- `containers.rs`: procesos Tokio con plazo de 30 s, captura limitada a 2 MiB por canal, drenaje concurrente y cancelación del árbol. Job Object con `KILL_ON_JOB_CLOSE` en Windows; grupo de procesos en Unix. Lecturas SQLite breves antes de esperar al proceso. El Job Object contiene los hijos de la CLI; no se presenta como AppContainer ni como sustituto de la microVM.
- Compose legacy: asociación por ruta canónica, variantes de unidad de Windows y traducciones concretas `/mnt/c`, `/host_mnt/c` y `/run/desktop/mnt/host/c`; rechazo de traversal, otro disco y prefijos parecidos. No se adivina la equivalencia de un `/home` de WSL con una ruta Windows.
- Detección standalone mediante `sbx version`, ayuda de creación, estado JSON del daemon y catálogo real. Solo se acepta la versión contrastada v0.55.0; otra versión o infraestructura ausente bloquea. Inventariar Docker Desktop no habilita fallback.
- Creación sin montajes, con 2 CPU, 2 GiB, `--skills off`, `--static-mcp none`, sin puertos y regla local `--deny-network '**'`. Kit oficial fijado a `docker.io/sbx/shell@sha256:bb486f6e1e1b382d1b9c9a2175fed4df5c391c0d81695528a43e9a4ed7309f94`. No se consulta un shortcut mutable de `shell`.
- Exportación de blobs de un commit exacto del workspace, sin sustituciones Git, historial, índice ni archivos ignorados/sucios. Rechaza enlaces, submódulos, rutas de secretos, componentes ocultos no admitidos y rutas no portables. Límite: 5.000 archivos, 32 MiB totales, 2 MiB por blob y rutas de 240 bytes. Importación con hashes SHA-256 verificados dentro de la VM; propietario y modos Git restaurados expresamente, también al copiar desde Windows. El checkout del usuario no se monta ni se sobrescribe.
- Diario SQLite aditivo `sandbox_ownership`: host, proyecto, workspace, revisión, checkout privado, UUID externo, vínculo tarea/sesión, operación y resultado incierto. Máximo dos entornos no retirados por host. Una reserva incierta no se repite automáticamente ni libera capacidad mediante borrado.
- Vínculo exacto a `tasks.id`, `sessions.id` y `work_sessions`; no vincula una sesión con un run activo. `verified_runtime` consulta solo SQLite y exige comprobación reciente (30 s); `probe_runtime` comprueba el destino fuera del mutex. Se verifican el UUID real, digest/versión, recursos, montajes, MCP estático vacío, catálogo de secretos vacío, ausencia de puertos y deny-all TCP/UDP del sandbox concreto.
- Parada conservadora y borrado con confirmación explícita de pérdida de datos. Una fila legacy o un nombre parecido nunca autorizan borrar. Se coteja el UUID externo antes de stop/rm; `rm` no se considera finalizado hasta confirmar ausencia en un catálogo correcto. No hay `prune`, `reset`, `--all` ni borrado de redes/volúmenes ajenos.
- `ExternalCapability` registrada y migración H4 conectada. `sandbox.create` toma `target=ws:N`; exec/stop/remove/reconcile toman el runtime registrado. El adaptador comprueba el Encargo, el proyecto y `call.check_reservation(conn)` en el último préstamo de SQLite antes de cada efecto externo; las reservas/admisión siguen siendo de H4.0/H4.7. Kill-switch revoca evidencia local antes de detener únicamente identidades propias; conserva datos e incertidumbre. `jev_gate()` sigue en `None`.
- IPC `sandbox_bind` y `sandbox_reconcile`, tipos de seguridad y confirmación de descarte en `sandbox_remove`, con paridad en simulación. La simulación no devuelve un sandbox ficticio operativo.

## Pruebas automáticas

- `pnpm install --frozen-lockfile`: correcto.
- `pnpm build` y paridad IPC: correctos en la revisión de desarrollo.
- 8 pruebas de contenedores: timeout real, límite de salida sin bloqueo, clasificación, pertenencia y Windows/WSL2.
- 13 pruebas herméticas de sandbox: ausencia de backend sin fallback, H0, contrato CLI, ownership, reservas/capacidad/reapertura, vínculos y frescura, drift efectivo de montajes/MCP/kit/recursos y regla de red exacta, exportación desde commit sin secretos ni cambios locales, y validación de `check_reservation` antes de efectos externos.
- Certificación reproducible: `cargo test --locked --manifest-path src-tauri/Cargo.toml real_sbx_isolation_lifecycle --lib -- --ignored --nocapture`. Usa SQLite y fuente sintéticas en `%TEMP%`, pero CLI, microVM, importación, hashes y Docker privados reales. Conserva el diario de propiedad y `inspect.json` fuera de Git para investigar un fallo; no hace cleanup global.
- Todas las invocaciones Cargo usan `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_PROFILE_TEST_DEBUG=0`, `CARGO_INCREMENTAL=0`, `CARGO_BUILD_JOBS=2`.
- Suite completa tras incorporar `origin/sesion/transformacion-h4` (`e2eccef` y `303c5bf`): `cargo test --locked --manifest-path src-tauri/Cargo.toml` 514 pasadas, 0 fallos, 19 ignoradas; `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` sin avisos; `pnpm build` correcto.

Verificación ampliada local: Clippy con `--all-targets -- -D warnings` correcto; 176/176 pruebas TypeScript correctas. El primer intento de TypeScript encontró el alias de Microsoft Store `python3`, sin intérprete. Se repitió con un hardlink temporal al Python 3.13 ya instalado y `PYTHONHOME` limitado a ese proceso, sin cambiar tests ni instalar software.

## Infraestructura real comprobada

Windows local, 8 de diciembre de 2026. El usuario autorizó instalar `Docker.sbx` y completó su login. Winget verificó el SHA-256 del MSI oficial antes de instalar v0.55.0 (`4e3a1998`, build `46438929366.1`). Virtualización Windows Hypervisor Platform disponible; no se cambiaron sus ajustes. El daemon standalone es distinto del Docker Desktop abierto (Engine 29.9.3).

Primer ensayo real: `inspect` informó montajes host/runtime vacíos, MCP estático sin servidores, 2 CPU y 2g. Kernel `7.0.14-sailor.8-x86_64-4k`. Docker privado y host tenían UUID distintos; HTTPS a `example.com` recibió 403 por regla local. Se detuvo y eliminó exclusivamente la identidad registrada de este ensayo; catálogo posterior vacío.

El contraste real corrigió dos supuestos que la ayuda resumida no resolvía: el wildcard total es `**` (un `*` es rechazado antes de crear), y `policy check network` devuelve exit 1 con `allowed=false` al denegar. La política global nueva se inicializó en deny-all, sin sandboxes previos; cada entorno conserva además su regla local explícita.

La certificación Rust real terminó correctamente: 1 prueba pasada, 0 fallos, 21,59 s (tras compilar). Verificó creación, atestación, importación de `Dockerfile` y `marker.txt` con SHA-256, build `FROM scratch` privado, denegación de red, parada, reanudación con marcador conservado y borrado con ausencia confirmada. Fuente sintética; infraestructura real. Diario/inspección: `C:\Users\marcm\AppData\Local\Temp\filigranas-h41-real-1b80a2cf-5217-4b0c-a835-469b8f8bdf35`. Log real fuera de Git: `C:\Users\marcm\AppData\Local\Filigranas-H4-evidence\real-sbx-test.log`.

Evidencia visual alternativa: `C:\Users\marcm\AppData\Local\Filigranas-H4-evidence\real-sbx-test-log.png` muestra un visor del log real anterior. No es una maqueta ni una ejecución simulada, pero **no es una captura nativa de Filigranas**. Los dos conectores de captura nativa disponibles devolvieron `Computer Use native pipe is unavailable ... (os error 2)`; se deja esta limitación explícita. El PNG se obtuvo renderizando únicamente el texto real de la prueba, sin inventar estados o resultados.

- Certificación real PR 2 (sin gasto de cuota API): `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib real_sbx_claude_policy_and_diff_lifecycle -- --ignored --nocapture` pasó en 22,24 s contra `sbx` v0.55.0 real (`docker.io/sbx/claude@sha256:04dfe240128ef4c44b2daf3f77934c4f6b11f466adaae5c31649a85a921a3e73`). Verificó: política efectiva (solo `api.anthropic.com:443` TCP permitido; `example.com:443`, `deb.debian.org:80`, `downloads.claude.ai:443` y UDP denegados), `claude --version` (`2.1.337 (Claude Code)`) mediante `claude_exec_command`, exportación validada de diff de vuelta a un worktree Git sintético (`["app.txt", "added.txt"]`, 263 bytes), parada y eliminación confirmada. Log real: `C:\Users\marcm\AppData\Local\Filigranas-H4-evidence\real-sbx-claude-test.log`. Imagen PNG del log real: `C:\Users\marcm\AppData\Local\Filigranas-H4-evidence\real-sbx-claude-test-log.png`.

## Límites y bloqueantes

- **PR 2 (agente Claude en `sbx`)**: implementado el soporte del kit fijado `docker.io/sbx/claude`, estrechamiento de red a `api.anthropic.com:443` TCP (denegando los 7 hosts extra del kit), validación de secretos proxy únicamente para `anthropic`, `verified_runtime_for_encargo`, transporte `sbx exec -i` en `claude.rs` (eventos, permisos, cancelación, reanudación sin fallback al host) y exportación validada de diff revisable al worktree (`sandbox_export_diff`).
- **Turno real con modelo: no ejecutado por decisión del usuario (sin gasto)** (8 de diciembre de 2026). No está superado ni pendiente de autorización. Requisitos previstos originalmente: (1) H4.7 conecta `admission::verified_sandbox` y la frontera de lanzamiento permitiendo únicamente `claude` con `verified_runtime` vigente (manteniendo Codex y ACP bloqueados con `sandbox_requerido`); (2) turno real con cuota, **denegado por el usuario**: no se configura ningún secreto `anthropic` ni se usa su suscripción. Comprobado sin modelo: `claude --version`, política de red y exportación del diff.
- Codex y ACP dentro de `sbx` siguen bloqueados (`sandbox_requerido`).
- macOS no se ha ejecutado en esta sesión Windows. Hay contención Unix del subproceso, pero no se afirma haber verificado Seatbelt/App Sandbox/AppContainer ni paridad nativa macOS.
- CPU/RAM/concurrencia y exportaciones están acotadas; no se afirma disponer de una cuota dura de disco por VM que esta CLI no expone en su contrato de creación. No hay borrado automático para liberar espacio.
- Conclusión de alcance: integración de backend, transporte Claude en `sbx` y certificación real sin gasto de cuota; el turno real contra la API de Anthropic queda no ejecutado por decisión del usuario (sin gasto). H4.7 ya conectó la admisión.

## Referencias oficiales contrastadas con la CLI instalada

- [create](https://docs.docker.com/reference/cli/sbx/create/), [exec](https://docs.docker.com/reference/cli/sbx/exec/), [cp](https://docs.docker.com/reference/cli/sbx/cp/).
- [inspect](https://docs.docker.com/reference/cli/sbx/inspect/), [daemon status](https://docs.docker.com/reference/cli/sbx/daemon/status/), [ls](https://docs.docker.com/reference/cli/sbx/ls/), [rm](https://docs.docker.com/reference/cli/sbx/rm/).
- [Arquitectura y persistencia](https://docs.docker.com/ai/sandboxes/architecture/). El esquema JSON usado se contrastó además en la microVM real; no se dedujo de opciones inexistentes.
