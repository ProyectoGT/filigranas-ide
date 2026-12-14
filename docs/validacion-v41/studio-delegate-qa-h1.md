# Studio, `delegate.rs` y `qa_policy.rs`: H1/B-05, CA-04 y CA-08

Refs #172 #175 #170. Base verificada: `origin/main` @ `d0e5d9f`. Rama: `BilalGates/v41-studio-delegate-qa-h1`. Fecha: 2026-12-14. Modelo efectivo observado: Claude Opus 5.5 (`claude-opus-5-5`). Los commits son de `BilalGates <bidatechsolutions@gmail.com>`, sin `Co-authored-by`, con los hooks activos.

Antecedente: [`studio-backend-rf13.md`](studio-backend-rf13.md) (PR #239) dejó abiertos H1/B-05 (el lock de SQLite seguía tomado durante la E/S de blobs), la resolución de proyecto en `read_screen` y la recolección de blobs huérfanos. Este encargo los cierra y audita `delegate.rs` y `qa_policy.rs`.

Las pruebas nuevas están en `src-tauri/tests/studio_delegate_qa_h1/` (`studio.rs`, `delegate.rs` y `qa_policy.rs`). Se enlazan con `#[cfg(test)] #[path]` desde `studio/mod.rs`, `delegate.rs` y `qa_policy.rs`, así que `lib.rs` no cambia. Ninguna lleva `#[ignore]`. Cada caso usa SQLite en memoria o en un directorio temporal propio, y hace `drop` de la conexión antes de `remove_dir_all`. No se usan Chrome, red, perfiles reales ni `.app`.

## Cómo se demuestra H1 sin `AppHandle`

Los comandos Tauri pasan a ser envoltorios finos de funciones que reciben `&Mutex<Connection>`, la raíz de datos y un resolvedor de proyecto (`studio::Resolve`; los comandos pasan `workspace::project_path`). Las funciones son `artifacts::{publish_shared, preview_shared, send_feedback_shared}` y `design::{reference_add_shared, reference_remove_shared, import_shared, store_capture, collect_brief, screen_for}`.

`store::io_probe` es una sonda que solo existe en las pruebas (`cfg(test)`). Se dispara al empezar cada `write_verified` o `read_verified`. Ahí la prueba intenta tomar `db` con `try_lock`, como haría un lector concurrente, y cuenta cuántas E/S ocurrieron con el lock tomado. El resultado es determinista: no depende de tiempos.

Las pruebas se escribieron primero contra esas funciones, extraídas sin cambiar su comportamiento (fase 1: el lock se tomaba como en los comandos de `main`). Después se corrigió el código (fase 2).

## Defectos corregidos (rojo a verde)

### Studio

Primera ejecución, fase 1 (`cargo test --lib studio::studio_delegate_qa_h1`): `0 passed; 7 failed`.

```
h1_artifact_publish_preview_and_feedback_…        left: 1 right: 0  «publish retiene state.db durante la escritura del blob»
h1_design_reference_import_capture_and_brief_…    left: 1 right: 0  «design_reference_add retiene state.db durante la escritura del blob»
h1_failed_commits_after_writing_do_not_leave_…    «publish deja un blob huérfano tras rechazar el padre»
removing_a_reference_collects_its_blob_…          «retirar la última referencia deja el blob huérfano»
reference_limit_is_rechecked_when_committing_…    «el escritor concurrente no pudo entrar: el lock sigue tomado durante la E/S»
screens_resolve_the_project_path_and_reject_…     «el alias de A no resuelve como en design_list»
commit_rewrites_a_blob_collected_between_…        Err("no se pudo verificar el artefacto en disco: No such file or directory")
```

Después: `studio::` da `31 passed; 0 failed; 1 ignored`. La prueba ignorada ya existía: es la de Chrome real de `design.rs`.

- **S1. H1/B-05: el lock de SQLite seguía tomado durante la E/S de blobs.** Afectaba a `studio_artifact_publish`, `studio_artifact_preview`, `studio_artifact_send_feedback`, `design_reference_add`, `design_import`, `design_capture` y `design_send`. `design_send` también leía y verificaba capturas y referencias con el lock tomado. Ahora todos siguen el mismo patrón:
  1. validar y decodificar sin lock;
  2. resolver el proyecto y comprobar la pantalla o el artefacto con un lock corto;
  3. escribir o leer el blob sin lock;
  4. confirmar las filas con otro lock corto (`store::write_then_commit`).
- **S2. Check-act-recheck.** Al confirmar, bajo el lock, se vuelve a comprobar lo que pudo cambiar mientras el lock estaba suelto: el padre del artefacto y su proyecto, la pantalla, el límite de seis referencias, la URL de la captura y la pertenencia del artefacto al proyecto en el feedback. La prueba de carrera inserta la sexta referencia durante la escritura del blob. La séptima se rechaza y su blob no queda en disco.
- **S3. Blobs huérfanos.** Si la confirmación falla después de escribir (padre ajeno, URL cambiada, límite alcanzado o un `RAISE(ABORT)` real de SQLite), se llama a `store::remove_if_unreferenced`. El blob se borra solo si ninguna fila de `studio_artifacts`, `studio_artifact_comments.capture_sha256`, `design_shots` o `design_references` lo referencia: el almacén se comparte entre proyectos, y un contenido que usa B no se borra cuando falla en A. `send_feedback` escribía la captura antes de validar el comentario y ahora valida todo antes de escribir. `design_reference_remove` recoge el blob al quitar su última referencia.
- **S4. Carrera con el recolector.** Al confirmar, bajo el lock, se comprueba con `symlink_metadata` que el blob sigue presente y con su tamaño. Si un recolector lo retiró entre la escritura y la confirmación, se reescribe fuera del lock (hasta tres intentos). La prueba lo reproduce con un hilo que retira el blob mientras retiene el lock. También aparecía otro fallo: el recolector podía retirar el blob durante la propia verificación de `write_verified`. Por eso un fallo de escritura también se reintenta. Bajo el lock solo quedan el `unlink` del recolector y ese `stat`: son operaciones de metadatos, sin E/S de contenido.
- **S5. `read_screen` y la frontera de proyecto (CA-04/CA-08).** `design_shots`, `design_components`, `design_references`, `design_reference_add`, `design_reference_remove`, `design_image`, `design_import`, `design_preview`, `design_capture`, `design_review` y `design_send` resuelven ahora el proyecto con `workspace::project_path`, como `design_list` y `design_save`. La ruta se canoniza, tiene que estar dentro de la carpeta de proyectos y se siguen los enlaces. Antes un alias de A dentro de la raíz se rechazaba como «pantalla fuera del proyecto». Ahora resuelve a A. Un enlace que sale de la raíz, o un `..`, se rechaza como ruta («fuera de la carpeta de proyectos»). La pantalla de B sigue sin alcanzarse desde A ni desde su alias. La firma IPC no cambia: `project` ya era `String`.

Cambios auxiliares: `review_dispatch` usa `get(..12)` en lugar de `[..12]`. Las funciones previas sobre una conexión ya tomada (`publish`, `preview_artifact`, `send_feedback`, `add_reference`, `save_image`, `image`, `brief_references`) se conservan para las pruebas de `studio_rf13` y también limpian huérfanos. Llevan `cfg_attr(not(test), allow(dead_code))` porque los comandos ya no las usan.

### `delegate.rs`

Fase 1 (`cargo test --lib h1_audit`): `oversized_or_malformed_delegations_…` falló con «tarea de 2 MiB: se acepta antes de crear tarea y sesión», y `follow_ups_are_bounded_like_delegations` con `follow_up_text(… MAX_TASK_BYTES + 1 …).is_err()`.

- **D1. Entradas sin límite antes del primer efecto (CA-08).** `delegar` aceptaba una `tarea` o un `objetivo` de cualquier tamaño (se persisten en `tasks` y `task_plans`), cualquier número de rutas en `archivos` (cada una hace `stat` bajo el lock de SQLite en `work::validate_paths`), rutas con NUL, un `esfuerzo` fuera del esquema y cualquier número de `capacidades`. Ahora `check_bounds` se ejecuta en `validate_side_effects` antes de crear tarea, plan o sesión. Límites: tarea 256 KiB, objetivo 16 KiB, `sesion` 256 B, 256 rutas de hasta 1 KiB, sin NUL, 32 capacidades y `esfuerzo` ∈ {low, medium, high, xhigh, max}. `continuar_sesion` usa el mismo límite con `follow_up_text`. La prueba comprueba también que ninguna validación deja tareas, planes ni sesiones.

### `qa_policy.rs`

Fase 1: `take_control_is_atomic_…` falló con «take_control informa éxito aunque no invalidó la sesión competidora», `approvals_and_sessions_reject_unbounded_inputs` con «actor: se emite una aprobación con un campo sin límite» y `cloud_metadata_hosts_…` con «http://100.100.100.200 no se bloquea». Después: `qa_policy::` da `10 passed`.

- **Q1. `take_control` no era atómico (CA-04).** Primero pasaba la sesión a `user_control` y después invalidaba la generación de las sesiones competidoras del proyecto con `let _ =`. Si ese segundo `UPDATE` fallaba, el comando devolvía éxito y otra sesión conservaba un lease vigente. Ahora las dos escrituras van en una transacción y el error se propaga. La prueba lo fuerza con un trigger `RAISE(ABORT)`: ninguna de las dos sesiones cambia.
- **Q2. Entradas sin límite (CA-08).** `actorId`, `actionKind`, `targetSelector`, `paramsJson` y el resumen de una aprobación, `workspaceId`, `pageKey`, el número de orígenes, la longitud de la URL y el actor de la concesión HTTPS se guardaban o comparaban sin tamaño máximo. Los identificadores admitían caracteres de control. Ahora hay límites: actor 128 B, acción 64 B, destino 2 KiB, resumen 1000 B, parámetros 64 KiB, claves 256 B, 16 orígenes y URL de 8 KiB (el límite habitual de los servidores, porque también se aplica a las URL de navegación que comprueba `authorize_agent_action`). Además se rechazan los caracteres de control.
- **Q3. Metadatos cloud en otras grafías.** `100.100.100.200` (metadatos de Alibaba), IPv4 compatible (`::a9fe:a9fe`) y NAT64 (`64:ff9b::a9fe:a9fe`) no se bloqueaban. Ahora sí. `[::1]`, `localhost`, las IP privadas explícitas y `https://example.com` siguen admitidos.
- **Q4. Frontera de proyecto en los comandos por ID (CA-04, compatible).** `qa_session_control`, `qa_mutation_grant`, `qa_authorize_action` y `qa_public_origin_grant` reciben solo el ID de sesión. Ahora aceptan `project: Option<String>`. Si llega, se resuelve con `workspace::project_path` y se exige con `session_in_project`. Sin él, se conserva el contrato actual. La prueba verde comprueba el rechazo de B desde A. Como en D3 de la PR #239, no hubo prueba roja de comportamiento: el fallo estaba en la firma, que no recibía el proyecto.

## Auditoría sin defecto corregible en la reserva

- `delegate.rs`: el aislamiento A/B entre proyectos se cumple. `flow_*` pasa siempre el `project` del hilo, y `tasks::link`, `task_in`, `flow_cancel_run` y `flow_continue` lo exigen. Ningún subproceso ni ninguna espera de red ocurre con el lock tomado: `wait_session` lo toma solo durante cada consulta de 100 ms, y `send_message`, `create_pm_subsession` y `provider_choice` se llaman sin guardia viva. Queda pendiente un problema de sesión, no de proyecto: en el coordinador Codex (`handle`), `continuar_sesion` y `asignar_archivos` pueden dirigirse a cualquier sesión abierta del proyecto, incluidas las manuales y las hijas de otro coordinador Claude. En Claude (`handle_claude`) se limitan a sus hijas. Restringirlo cambia el producto (las delegaciones Codex no tienen `parent_session`), así que queda para decisión.
- `qa_policy.rs`: el H4 de mutaciones es correcto. El token es de un solo uso, se guarda como hash, está ligado a sesión, generación, origen, actor, acción, destino y parámetros, tiene un TTL de 10 a 300 s y el flag `mutatingAuthorized` del frontend se ignora. `validate_url` solo analiza la URL y no resuelve DNS, así que no hay red bajo el lock.

## Pendiente fuera de reserva

- `src/ipc.ts` todavía no envía `project` en `qa_session_control`, `qa_mutation_grant`, `qa_authorize_action`, `qa_public_origin_grant`, `studio_artifact_comment_add` ni `studio_artifact_comment_list`. Mientras no lo envíe, se conserva el comportamiento anterior.
- No existe un recolector periódico de blobs sin filas, por ejemplo de un corte de proceso entre la escritura y la confirmación, ni de temporales `.<hash>.tmp`. `remove_if_unreferenced` y la comprobación al confirmar permiten añadirlo de forma segura, pero habría que llamarlo desde el arranque en `lib.rs`.
- Ya no queda E/S de contenido con el lock tomado en Studio. Sí quedan operaciones de metadatos: un `stat` al confirmar y un `unlink` en la recogida.

## Pruebas y comandos ejecutados

| Comando | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto («Already up to date») |
| `pnpm build` | Correcto (`✓ built`) |
| `node --experimental-strip-types --test tests/ipcParity.test.ts tests/ipcContract.test.ts` | 4 superadas y 0 fallidas, entre ellas «ADR-T03: 100% de paridad…» y «contratos IPC extremo a extremo…» |
| `cargo clippy --locked --all-targets --manifest-path src-tauri/Cargo.toml -- -D warnings` | 0 avisos |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml studio::` | 31 superadas, 0 fallidas y 1 ignorada (Chrome real, ya existía) |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml delegate::` | 11 superadas, 0 fallidas |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml qa_policy::` | 10 superadas, 0 fallidas |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | 853 superadas, 0 fallidas y 34 ignoradas (todas ya lo estaban) |
| `cargo clean --manifest-path src-tauri/Cargo.toml` | Ejecutado al terminar |

Pruebas nuevas: 7 en Studio, 2 en `delegate` y 4 en `qa_policy`. Todas fallaron en la fase 1, salvo `sessions_of_project_b_are_unreachable_when_a_is_given`, que se añadió junto con su corrección (Q4).

## Límites (N/V)

- No verificado: los comandos Tauri con `AppHandle`/`State`, incluido `app_data_dir`. Se probaron las funciones `*_shared` a las que ahora delegan sin lógica propia, con la misma conexión y la misma raíz.
- No verificado: la captura real con Chrome y CDP (`design_capture` antes de `store_capture`) y el envío real a Claude (`design_send` después de `collect_brief`).
- No verificado en Windows: la prueba de enlaces simbólicos de `screen_for` es solo Unix (`cfg(unix)`). En Windows CI no se ejecuta.
- No verificado: la concurrencia entre procesos (dos instancias de la aplicación sobre el mismo perfil). El patrón cubre los hilos de un mismo proceso, que comparten `state.db`.
- No verificado: el runtime de Browser QA (`browser/qa_runtime.rs`, fuera de reserva) con los nuevos límites. Solo usa `read_session`, `runtime_origins`, `authorize_runtime_actor` y `authorize_agent_action`, cuyos contratos no cambian salvo los límites.
