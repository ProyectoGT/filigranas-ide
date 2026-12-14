# v4.1 — H1/B-05, CA-04 y CA-08: locks de Brain y Workspace, `remote_rf22` en CI y políticas

Base: `origin/main` @ `de0dbd3`. Referencias: H1/B-05, RF-12, RF-22, RF-24, RF-26, CA-04 y CA-08 del contrato
v4.1, y la limitación L1 de `docs/validacion-v41/brain-backend-rf12.md`.

## 1. Causa raíz del fallo de `remote_rf22` en Windows CI

**Síntoma.** En Windows, `rf22_project_revoke_cuts_that_project_at_once_and_keeps_the_link_and_other_grants`
fallaba en `e2e.rs:79` con `left: Reconnecting, right: Connected`. Los registros de los jobs `150998909829` y
`150998226077` de Actions muestran el fallo unos 0,5 s después de arrancar la prueba. Todas las aserciones de
revocación anteriores pasan.

**Causa.** El fallo no lo provocan el `403` de `upload`, el latido ni el host:

- `Link::open` crea el enlace en `LinkState::Reconnecting` y lanza otro hilo (`follow`). Ese hilo abre su propia
  conexión para el canal de eventos y solo entonces pasa a `Connected`.
- `call`, `download` y `upload` usan otras conexiones (`with_wire`/`idle`), así que funcionan aunque el canal de
  eventos aún no haya conectado.
- Un rechazo del host (`remote_project_forbidden`) no es un error de E/S. Por eso `with_wire` devuelve la
  conexión al grupo y no la cierra. El estado solo cambia en `follow`.
- La prueba no esperaba en ningún momento a que el canal de eventos conectara antes de comprobar `Connected`.
  Funcionaba solo si `follow` conectaba antes que el hilo de la prueba, cosa que un runner Windows cargado no
  asegura.

**Reproducción determinista.** `Link::open_gated` (solo `#[cfg(test)]`, en `remote_client.rs`) retiene el primer
intento de `follow` hasta que la prueba lo libera. Con el cuerpo original de la prueba, el fallo es el mismo que
en CI:

```
test remote_tests::remote_rf22::rf22_project_revoke_cuts_that_project_at_once_and_keeps_the_link_and_other_grants ... FAILED
panicked at src/../tests/remote_rf22/e2e.rs:80:5:
  left: Reconnecting
 right: Connected
```

En macOS no se reproduce solo con carga: 96 ejecuciones en paralelo con 12 procesos de CPU al 100 % pasaron
96/96. Por eso hace falta la retención.

**Corrección (sin rebajar el requisito).** La prueba no veía en qué orden ocurrían las cosas y se ha reforzado:

1. Retiene el canal de eventos y comprueba que, aun así, las peticiones autorizadas y los rechazos funcionan.
2. Libera el canal y espera a que esté `Connected` **antes** de revocar.
3. Revoca el proyecto y comprueba que se rechaza al instante por la misma conexión, que el otro proyecto sigue
   funcionando y que el estado es `Connected`.
4. Nuevo: el historial de estados del `Sink` debe ser exactamente `["connected"]`. El enlace multiplexado no pasa
   por `reconnecting` en ningún momento de la revocación. La versión anterior solo miraba el estado final.

El código de producción del cliente y del host no ha cambiado. `open_gated` y el campo `gate` solo existen en
pruebas. Tras la corrección, la prueba pasó 64/64 en paralelo con carga de CPU.

**Riesgo residual, documentado y sin cambios.** El canal de eventos pide `waitMs=1500` con un plazo de lectura
`SILENCE=2,5 s`. Un host que tardara más de 1 s extra en contestar haría pasar el enlace por `Reconnecting`. No
hay prueba que lo demuestre y no aparece en los registros de CI, así que no se ha cambiado (N/V).

## 2. L1 (H1/B-05): `brain_graph`, `brain_memory_links` y `workspace` ya no retienen `state.db` durante la E/S

**Antes.** `brain_graph` y `brain_memory_links` tomaban `state.db.lock()` y, con el lock tomado, ejecutaban
`project_path` (canonicaliza y consulta metadatos), `workspace::project_names`, que llamaba a `load`, y por último
la consulta del grafo. `load` escanea la raíz hasta 3 niveles. Los comandos de `workspace` (`get_workspace`,
`set_root`, `create_group`, `rename_group`, `delete_group`, `move_project`, `set_archived` y `project_clone`)
también escaneaban con el lock tomado. `create_project` retenía el lock durante `mkdir` y el subproceso
`git init`.

**Ahora** (`workspace.rs`):

- `load_db(&Mutex<Connection>)`:
  1. Lee la raíz con un lock corto.
  2. Escanea el disco sin lock (`scan_root`).
  3. Toma otro lock corto y **reconfirma la raíz**.
  4. Si la raíz es la misma, registra identidades y grupos y compone la vista (`assemble`, solo SQL).
  5. Si la raíz cambió, repite el proceso hasta 3 veces y, si no lo consigue, falla con un error. Nunca registra
     proyectos de una raíz anterior.
- `project_path_db`: lee la raíz con un lock corto, valida en disco sin lock (`project_path_in`, con las mismas
  reglas que `project_path`) y reconfirma la raíz.
- `project_names_db` delega en `load_db`. `create_project_db` crea la carpeta y ejecuta `git init` sin lock.
- Todos los comandos de `workspace` anteriores usan `load_db`/`project_path_db`. Las escrituras siguen
  haciéndose bajo un lock corto.
- `brain_graph` (`graph_db`) y `brain_memory_links` (`memory_links_db`) usan `project_path_db` y
  `project_names_db`. Solo la consulta SQL final se hace con el lock. `brain_link_save` y `brain_link_remove`
  validan la ruta sin lock.
- `engineering_scan_brownfield` (`scan_brownfield_db`) es otro caso del mismo defecto, encontrado en la
  auditoría: leía el repositorio con el lock tomado.

**Prueba concurrente determinista.** La función `workspace::io_probe()` está vacía fuera de las pruebas. En
pruebas avisa a otro hilo justo antes de cada E/S de disco y espera respuesta. Ese otro hilo ejecuta
`try_lock()`, que no espera, sobre `state.db` y anota si el lock estaba libre (`lock_free_during_io`). Si el
código retuviera el lock, `try_lock` fallaría al instante, así que la prueba no depende de tiempos.

## 3. Auditoría de CA-04, CA-08 y H1

| Módulo | Comprobado | Resultado |
|---|---|---|
| `approval.rs` | La intención incluye el proyecto en todos los llamadores (`git_ops`, `pr`, `github_pr`, `operations`). La revisión se consume una sola vez. Un intento con otra intención la invalida. El SHA se valida como hexadecimal. | Sin defecto. Pruebas de frontera A/B añadidas. |
| `autoapprove.rs` | Modos, techos, herencia, `inside(cwd)` canónico y comandos catastróficos. | **Defecto D3**: ACP tomaba `title`, texto libre, como la orden ejecutada. |
| `autoapprove.rs` | `Modes::load` con filas corruptas: modo desconocido o error SQL → `Ask` por defecto. | Falla cerrado. Sin cambios. |
| `quota_policy.rs` | Frontera de proyecto en política, esperas y duplicados. La columna `policy` tiene `CHECK`. | **Defecto D4**: ámbito y proveedor sin límite ni filtro de caracteres de control. |
| `engineering.rs` | E/S con el lock tomado. | **Defecto D2**: inventario brownfield bajo `state.db`. |
| `engineering_flow.rs` | Envelopes: revisión y tarea del mismo proyecto, solo lectura del revisor, idempotencia por proyecto. | **Defecto D5**: `allowedPaths` sin validar y JSON corrupto leído como `[]`. |
| `engineering_evidence.rs` | Sin E/S de disco, red ni subprocesos en producción. Sin `from_str(...).unwrap_or`. | Sin defecto. |
| Los tres `engineering*` | Los comandos IPC ejecutan `project_path` con el lock tomado. Es E/S ligera de metadatos, igual que en el resto del repositorio. | Sin cambios fuera de D2 (ver N/V). |

**D3 (CA-04).** Si un proveedor ACP no enviaba `rawInput.command`, se evaluaba `title` como la orden. Un agente
podía titular `git status` y ejecutar otra cosa: en modo Automático se aprobaba sin preguntar. Ahora solo cuenta
`rawInput.command` como texto. Sin él, la orden queda sin texto: Automático pregunta y Solo lectura deniega, igual
que Codex cuando no envía una orden normal.

**D4.** `schedule_wait` y `set_policy` aceptaban un ámbito o proveedor de cualquier tamaño, también con saltos de
línea o NUL. Ahora deben tener hasta 256 caracteres y ningún carácter de control, y el proveedor no puede estar
vacío.

**D5 (CA-08 y H1).**

- `allowedPaths` admitía `../../etc/passwd`, rutas absolutas, `~`, unidades de Windows y miles de entradas.
- Al leer, un JSON corrupto se convertía en silencio en una lista vacía.
- Ahora las rutas deben ser relativas, sin `..`, raíz, `~`, `\` ni `:`, con hasta 1024 caracteres cada una y
  hasta 256 rutas. Se guardan normalizadas con `/`. Leer un valor corrupto devuelve un error y el envelope no se
  puede actualizar.

## 4. Tabla rojo → verde

| Prueba | Rojo (antes de corregir) | Verde |
|---|---|---|
| `workspace::h1_workspace_lock::h1_load_scans_the_disk_without_holding_the_db_lock` | `state.db retenido durante el escaneo: [false]` | ok |
| `workspace::h1_workspace_lock::h1_load_reconfirms_the_root_and_never_registers_projects_of_an_old_root` | `[false]` | ok |
| `workspace::h1_workspace_lock::h1_project_path_validates_on_disk_without_the_lock_and_keeps_its_rules` | `[false]` | ok |
| `workspace::h1_workspace_lock::h1_creating_a_project_does_not_hold_the_lock_during_mkdir_and_git_init` | `[false, false]` | ok |
| `brain_graph::h1_brain_lock::h1_brain_graph_reads_the_workspace_without_holding_the_db_lock` | `[false]` (ruta y escaneo con el lock tomado) | ok |
| `brain_graph::h1_brain_lock::h1_brain_memory_links_read_the_workspace_without_holding_the_db_lock` | `[false]` | ok |
| `engineering::h1_engineering_lock::h1_brownfield_scan_reads_the_repository_without_holding_the_db_lock` | `state.db retenido durante el escaneo: [false]` | ok |
| `autoapprove::h1_autoapprove_policy::h1_acp_title_is_never_evaluated_as_the_executed_command` | `left: (Exec, Some("git status")) right: (Exec, None)` | ok |
| `quota_policy::h1_quota_policy::h1_quota_waits_are_bounded_and_never_cross_projects` | se aceptó un ámbito de 4096 caracteres | ok |
| `engineering_flow::h1_engineering_envelopes::h1_envelope_allowed_paths_stay_inside_the_project_and_are_bounded` | se aceptó `["../../etc/passwd"]` | ok |
| `engineering_flow::h1_engineering_envelopes::h1_a_corrupt_envelope_scope_fails_closed` | `{no es json` se leyó sin error | ok |
| `remote_tests::remote_rf22::rf22_project_revoke_cuts_that_project_at_once_and_keeps_the_link_and_other_grants` | con el canal retenido: `left: Reconnecting right: Connected` (`e2e.rs:80`) | ok, también 64/64 en paralelo con carga |
| `approval::h1_approval_boundary::…`, `autoapprove::h1_autoapprove_policy::h1_project_scope_modes_…` | verificación (pasaron a la primera, sin defecto) | ok |

Las pruebas nuevas están en `src-tauri/tests/h1_brain_policies/`. Cada módulo las enlaza con
`#[cfg(test)] #[path]`, sin tocar `lib.rs`. Las que usan SQLite y carpetas temporales hacen `drop(db)` o
`drop(conn)` antes de `remove_dir_all` (Windows, `Os code 32`).

## 5. Comandos y resultados (2026-12-14, macOS arm64)

| Comando | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | `Already up to date`, salida 0 |
| `pnpm build` | `✓ built in 1.74s`, salida 0 |
| `node --experimental-strip-types --test tests/ipcParity.test.ts tests/ipcContract.test.ts` | `tests 4`, `pass 4`, `fail 0` |
| `cargo clippy --locked --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings` | 0 avisos, 0 errores, salida 0 |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | `875 passed; 0 failed; 34 ignored` (los 34 ignorados ya existían: ensayos manuales, procesos anfitrión y migraciones sobre copias reales) |
| `cargo clean --manifest-path src-tauri/Cargo.toml` | `Removed 9360 files, 4.3GiB total` (`du` antes: 3,95 GiB) |

Desglose de la ejecución completa de `--lib` (pasadas / ignoradas / fallidas):

| Filtro | ok | ignoradas | fallidas |
|---|---|---|---|
| `remote_tests::` | 8 | 3 (`host_process`, `lan_client`, `lan_host`, ignoradas antes de este cambio) | 0 |
| `brain` | 39 | 1 (ensayo `brain_canvas` sobre una copia real, ignorado antes de este cambio) | 0 |
| `workspace::` | 15 | 0 | 0 |
| `approval` | 23 | 0 | 0 |
| `autoapprove` | 21 | 0 | 0 |
| `quota_policy` | 3 | 0 | 0 |
| `engineering` | 21 | 0 | 0 |
| `h1_brain_policies` (13 pruebas nuevas) | 13 | 0 | 0 |

## 6. Sin verificar (N/V)

- **Windows CI.** No se ha consultado ni esperado el CI de la PR. La causa se ha establecido con los registros de
  los jobs `150998909829` y `150998226077` y una reproducción determinista en macOS.
- **Comandos IPC con `AppHandle`/`State`.** Se han probado las funciones a las que llaman: `load_db`,
  `project_path_db`, `create_project_db`, `graph_db`, `memory_links_db` y `scan_brownfield_db`. El IPC no se ha
  probado. `set_root`, `project_clone`, `create_group`, `rename_group`, `delete_group`, `move_project`,
  `set_archived` y `reveal_project` cambian solo de forma mecánica y no tienen prueba propia.
- **Lock en el resto de comandos.** `project_path` sigue ejecutándose con el lock tomado en otros comandos, por
  ejemplo en `autoapprove`, `quota_policy`, `engineering*` y en módulos fuera de esta reserva. Es E/S ligera de
  metadatos, sin escaneo ni subprocesos. Para cambiarlo basta con usar `project_path_db`.
- **Plazo del canal de eventos.** El margen de 1 s entre `waitMs` y `SILENCE` en el cliente Remote no se ha
  medido en Windows.
- **Interfaz.** No se ha abierto la aplicación nativa.
