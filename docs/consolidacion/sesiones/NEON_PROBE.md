# Sesión Coordinada N1 — Ensayo Local de Capacidades del Host VT-01 (Antigravity Carbon Low)

**Estado actual de coordinación:** parche final aplicado, 12 pruebas y smoke real correctos; integrado en candidato local. Las instrucciones de aplicación más abajo describen el estado previo del autor y no deben repetirse.

## Identificación y alcance

- **Agente activo:** Antigravity — Gemini 4 Carbon (Low), continuación autorizada expresamente por el usuario desde sesión inicial Neon.
- **Worktree asignado:** `~/repositorios/filigranas-ide-worktrees/v13-neon-probe`
- **Rama y base:** `sesion/v13-neon-probe` sobre `origin/main` (`f6abf6d`; la rama histórica `origin/fix/lote-correcciones` no existe y el coordinador seleccionó `origin/main` sin tocar el checkout principal).
- **Encargo:** Fase 0 `VT-01` — corte diagnóstico reproducible local de capacidades CLI del host, sin efectos externos, sin instalaciones, sin consultas de credenciales/cuentas/tokens/repositorios/daemon Docker y sin certificar integraciones ni puertas `G0..GE5`.
- **Estado de la especificación maestra:** leída íntegra (`docs/consolidacion/FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md`, líneas 1–345). Se respeta que el detalle de `T00..T123` y secciones 22–23 no figura en el corte actual: no se inventan casos de prueba ni se certifican gates.

## Rutas autorizadas escritas

Archivos del corte N1 en este worktree:

1. `scripts/workspace_v13_probe.py` — sonda local reproducible en Python stdlib (`schema_version: "1.1.0"`, `probe_id: "vt01-host-capabilities"`).
2. `tests/test_workspace_v13_probe.py` — batería `unittest` determinista con `shutil.which` y `subprocess.Popen` simulados (10 tests en la revisión auditada previa; 12 tests tras aplicar `docs/consolidacion/sesiones/N1_FIXES.patch`, sin invocar binarios reales del host ni daemon).
3. `docs/consolidacion/sesiones/N1_FIXES.patch` — diff unificado mínimo para `scripts/workspace_v13_probe.py` y `tests/test_workspace_v13_probe.py` que cierra los dos hallazgos P1 de la segunda auditoría.
4. `docs/consolidacion/sesiones/NEON_PROBE.md` — este documento de coordinación, decisiones, correcciones de auditoría, comandos y límites.

No se editaron más rutas, no se crearon commits/push/PR ni artefactos `.app`.

## Decisiones de diseño

1. **Solo Python stdlib, sin shell ni hilos lectores:**
   - En POSIX (`macOS`/`Linux`) usa `subprocess.Popen(..., bufsize=0, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, shell=False, start_new_session=True)` multiplexado con `os.set_blocking(fd, False)` y `selectors.DefaultSelector()`.
   - En plataformas no POSIX (`os.name != "posix"`), la captura acotada de subprocesos se declara explícitamente `unavailable` / `non_posix_capture_unsupported` sin lanzar procesos ni crear archivos temporales (eliminado el fallback previo basado en `TemporaryFile`, ya que permitía escritura en disco no acotada antes del truncado de lectura y Windows no se certifica en este corte).
   - No existe ningún `threading.Thread` en el script, por lo que es imposible acumular lectores colgados.
2. **Memoria, lecturas por iteración y limpieza de procesos estrictamente acotadas:**
   - Cada stream retiene como máximo `MAX_OUTPUT_BYTES = 16384` bytes (`output_truncated: true` si el binario emite más).
   - Cada invocación a `_drain_fd_nonblocking` procesa como máximo `MAX_DRAIN_READS_PER_SLICE = 32` lecturas (`READ_CHUNK_BYTES = 4096`) antes de ceder el control de vuelta al bucle de `selectors` y reevaluar `time.monotonic() >= deadline`, impidiendo que un descriptor continuamente listo (`ready` sin `BlockingIOError` ni EOF) esquive el timeout exterior.
   - Tras la salida del proceso hijo (`proc.poll() is not None`), se concede únicamente una ventana no bloqueante de drenaje de `50 ms` (`POST_EXIT_DRAIN_SECONDS`). Si algún descriptor sigue abierto porque un descendiente heredó el pipe, se marca `incomplete_read: true` (`status: "incomplete_read"`, `product_confirmed: false`) y se limpia exclusivamente el grupo de procesos creado por el probe (`os.killpg(proc.pid, signal.SIGKILL)` tras verificar `started_new_session`, `pid > 1`, `pid != os.getpid()` y `os.getpgid(0) != pid`), cerrando siempre `selector`, `stdout` y `stderr`.
3. **Cero stdout libre en el JSON emitido:**
   - El JSON de salida nunca incluye fragmentos libres de `stdout`/`stderr` ni mensajes `OSError` con rutas; solo expone `version` validada contra la firma esperada del producto, `reason_code` estático y notas controladas.
   - Además, `sanitize_text()` elimina secuencias `OSC`, `DCS/APC`, `CSI/ESC`, `NUL` (`\x00`), `BEL` (`\x07`), controles `C0/C1` y rutas personales con espacios en macOS (`/Users/Other Person/...`), Linux (`/home/Other Person/...`) y Windows (`C:\Users\Other Person\...`, `D:/Users/Other Person/...`).
4. **Separación entre binario presente, CLI confirmada e integración verificada:**
   - `binary_present` indica únicamente hallazgo en `PATH`; `product_confirmed` exige coincidencia con el patrón de identidad/versión propio de cada herramienta (`node`, `pnpm`, `cargo`, `rustc`, `git`, `gh`, `claude`, `codex`, `agy`, `sbx`).
   - En `docker sandbox --help`, se rechaza como `false_positive_generic_help` cuando Docker devuelve ayuda genérica raíz con `exit 0`, y se prohíbe cualquier fallback a Docker Engine (`docker_engine_fallback_allowed: false`, `SB-01`).
   - Todas las capacidades en `capabilities` tienen `integration_verified: false` y estado `"pendiente_de_prueba"` o `"bloqueada"` (jamás `"verificada"`).
5. **Política declarada frente a observación real:**
   - `probe_policy` declara `mode: "declared_invocation_policy_not_syscall_verified"`, separando que el probe no lanza consultas intencionales de red/credenciales/daemon (`intentional_*: false`) de la imposibilidad de certificar ausencia de efectos internos de un binario opaco sin trazado de syscalls (`child_side_effects_observable: false`, `child_network_or_daemon_certified_absent: false`).

## Correcciones aplicadas tras auditorías (Ronda 1 y Ronda 2)

| ID | Severidad | Defecto auditado | Corrección materializada |
|---|---|---|---|
| **Hallazgo 1 (R1)** | P1 | `--timeout nan` pasaba `_parse_args` y `run_probe` admitía `NaN`/`±inf`. | `validate_timeout()` exige número finito (`not isinstance(..., bool)` + `math.isfinite`) en `(0, 30.0]` y se aplica en `_parse_args`, `run_probe` y `execute_bounded_command`. Cubierto por `test_timeout_validation_rejects_nan_inf_zero_negative_and_overflow`. |
| **Hallazgo 2 (R1)** | P1 | `execute_bounded_command` dejaba un hilo lector daemon vivo con `output_truncated=False` si un descendiente heredaba el pipe tras `wait() -> 0`. | Eliminados por completo los hilos lectores; captura no bloqueante con `os.set_blocking` + `selectors` en POSIX, detección de pipe abierto post-exit (`incomplete_read: true`), terminación exclusiva del grupo propio (`start_new_session=True` + `os.killpg(pid, SIGKILL)`) y cierre determinista de fds/streams. Cubierto por `test_descendant_holding_posix_pipe_marks_incomplete_read_with_zero_threads` y `test_synthetic_blocking_non_fd_stream_does_not_spawn_or_leak_threads`. |
| **Hallazgo 3 (R1)** | P2 | `sanitize_text` conservaba `NUL`/`OSC`/`BEL` y truncaba rutas con espacios (`/Users/Other Person/private.txt`); riesgo de filtración en stdout libre. | Eliminado `output_excerpt` libre del JSON de `run_probe` (solo versión validada + `reason_code` estático). Endurecido `sanitize_text` para purgar `OSC`/`CSI`/`NUL`/`BEL`/controles y redactar rutas con espacios en macOS, Linux y Windows. Cubierto por `test_sanitize_text_strips_nul_osc_bel_and_spaces_in_mac_linux_windows_paths` y `test_non_utf8_and_oversized_stream_are_bounded_without_raw_stdout_leak`. |
| **Hallazgo 4 (R1)** | P2 | `exit 0` con `'unrelated executable'` marcaba `sbx` como `present`, y `policy` afirmaba `network_queried=False` como hecho certificado. | Añadido `confirm_tool_identity()` y `product_confirmed`: `'unrelated executable'` (con o sin semver) queda en `status: "unconfirmed"`, `product_confirmed: false`, `version: null` y mantiene `docker_sandboxes` en `"bloqueada"`. Reestructurado `probe_policy` para distinguir política declarada frente a efectos no observables del binario hijo. Cubierto por `test_unrelated_executable_exit_zero_leaves_sbx_unconfirmed_and_blocked` y `test_confirmed_clis_stay_pending_trial_and_policy_is_honest`. |
| **Hallazgo A (R2)** | P1 | `_execute_windows_tempfile` escribía sin límite en disco (`TemporaryFile`) y truncaba solo al leer (`65536` bytes escritos para cap `16384`). | En `N1_FIXES.patch`, eliminado `_execute_windows_tempfile` e `import tempfile` del script; en `os.name != "posix"` se devuelve `capture_unavailable: True` (`status: "unavailable"`, `reason_code: "non_posix_capture_unsupported"`) sin invocar `Popen` ni crear archivos temporales, dejando las capacidades dependientes en `"bloqueada"`. Cubierto por `test_non_posix_capture_declared_unavailable_without_popen_or_tempfiles`. |
| **Hallazgo B (R2)** | P1 | `_drain_fd_nonblocking` ejecutaba `while True` sin deadline sobre un descriptor continuamente `ready` (`1001` lecturas seguidas sin consultar `time.monotonic()`). | En `N1_FIXES.patch`, acotado `_drain_fd_nonblocking` a `MAX_DRAIN_READS_PER_SLICE = 32` lecturas por paso antes de devolver `False` y regresar al bucle exterior con control de `deadline`, preservando retención máxima (`MAX_OUTPUT_BYTES`), cierre de fds y `os.killpg` del grupo propio. Cubierto por `test_continuous_ready_fd_yields_bounded_slices_and_enforces_deadline`. |

## Resultados de comprobaciones: Agente vs Coordinador

- **Comprobaciones propias del agente (limitación real del entorno):**
  - La herramienta `run_command` tiene sandbox anidado en macOS (`sandbox-exec: sandbox_apply: Operation not permitted`, código `71`).
  - No se invoca `run_command` ni `BypassSandbox` en este segmento, ni se afirman pruebas ejecutadas por el propio agente.
- **Comprobaciones independientes previas reportadas por el coordinador:**
  - `pnpm install --frozen-lockfile`: ejecutado previamente por el coordinador en el worktree.
  - Revisión previa (`SHA c3e49d86...`): el coordinador ejecutó los **10 tests unitarios** existentes y pasaron (corrigiendo la mención errónea anterior de 9 tests).
- **Pendiente de aplicación y ejecución por el coordinador (`N1_FIXES.patch`):**
  Ejecutar desde `~/repositorios/filigranas-ide-worktrees/v13-neon-probe`:

```sh
git apply --check docs/consolidacion/sesiones/N1_FIXES.patch
git apply docs/consolidacion/sesiones/N1_FIXES.patch
python3 -m unittest discover -s tests -p "test_workspace_v13_probe.py" -v
python3 scripts/workspace_v13_probe.py
```

- **Resultado esperado:**
  - `git apply --check` y `git apply` terminan con código `0` sin conflictos ni rechazos.
  - `unittest` ejecuta **12 tests** en `OK` (`Ran 12 tests ... OK`), incluyendo `test_non_posix_capture_declared_unavailable_without_popen_or_tempfiles` y `test_continuous_ready_fd_yields_bounded_slices_and_enforces_deadline`.
  - `scripts/workspace_v13_probe.py` emite JSON válido (`schema_version: "1.1.0"`, sin `output_excerpt` ni rutas personales, y con todas las capacidades en `"pendiente_de_prueba"` o `"bloqueada"` e `integration_verified: false`).

## Límites explícitos del corte

- Este entregable cubre únicamente la sonda local de CLIs de `VT-01` (Fase 0) en plataformas POSIX; la captura acotada no-POSIX/Windows queda declarada `unavailable` hasta disponer de entorno de certificación propio.
- No verifica propiedad del runtime (`SQLite`/streams/PTY/scheduler), sesiones reales de `claude`/`codex`/`agy`, microVMs de Docker Sandboxes, aislamiento de Browser QA, emparejamiento Remote ni contratos de staging de GitHub, Dokploy o Cloudflare.
- No completa `E1` ni certifica puertas de aceptación.


## Verificación independiente final del coordinador

2026-12-03. Se revisó el diff pequeño R2. El patch original carecía de separadores `diff --git` y sus contadores de hunk no eran fiables: el coordinador añadió únicamente separadores de formato a una copia temporal y aplicó `git apply --check --recount` / `git apply --recount`. El contenido funcional es del autor. No se repite el patch sobre los archivos ya corregidos.

- `python3 -B -m unittest discover -s tests -p test_workspace_v13_probe.py -v`: **12/12 correctas**, incluidas las dos regresiones P1 finales.
- Productor Python real de stdout continuo, proceso/grupo propio: deadline de 0,15s, salida a los151ms, exactamente16384bytes retenidos, `timed_out=true`, `output_truncated=true`. No se usaron proveedores/red/daemon en ese ensayo.
- `python3 -B scripts/workspace_v13_probe.py --timeout 3 --compact`: JSON válido en este Mac, sin rutas personales en salida, todas las capacidades con `integration_verified=false`. `sbx` ausente y Docker devuelve ayuda genérica, correctamente rechazada. Versiones CLI detectadas no certifican integraciones.
- `agy --version` queda `unconfirmed` en el probe: eso no invalida los turnos ACP reales de Carbon ya observados por coordinación. Son ensayos distintos y el JSON no debe usarse como único control de activación del proveedor.
- Captura no-POSIX/Windows queda `unavailable` sin proceso/temporales, pendiente de implementación y ensayo propio.

Integrados solo script, tests e informe final; ni pycache, copias de auditoría ni patch intermedio forman parte del producto. No se certifican gates ni entrega completa.
