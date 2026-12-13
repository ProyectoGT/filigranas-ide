# Validación v4.1: seguridad de cambios (RF-25 · RF-29 · CA-08)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `sesion/v41-seguridad-cambios`
- **Issues:** Refs #172 #175 #170 (no se cierran)
- **Modelo efectivo:** GLM-5.3 (`opencode-go/glm-5.3`), trabajador despachado por Orca. La atribución por modelo en commits (LAR-CA-01…CA-08) sigue pendiente de `DEC-05`: este encargo exige commits solo con `BilalGates` y sin `Co-authored-by`, y no se inventa ninguna identidad de modelo para rellenar el campo.
- **Alcance:** 100 % Rust backend. No se toca `src-tauri/src/lib.rs`, el frontend ni `scripts/`; no se crea `.app`, no se abre ningún perfil real y no se usa red externa (los remotos de las pruebas son carpetas locales). Cada prueba crea y borra su propio directorio temporal con Git real y SQLite temporal.

## 1. Contraste del código con RF-25, RF-29 y CA-08

| Módulo | Qué hace | Relación con RF-25 / RF-29 / CA-08 | Defecto |
|---|---|---|---|
| `paths.rs` | `canonical` (sin prefijo `\\?\`), `inside` (ambas canónicas + prefijo por componentes), `inside_strict` (recorre componente a componente rechazando enlaces, junctions, `..`, rutas absolutas y vacías) | Frontera compartida por toda la interfaz: intentos fuera de ámbito rechazados consistentemente | Ninguno |
| `writer_lease.rs` | Reserva atómica `IMMEDIATE` de escritor único por `(host_id, checkout canónico)` con fencing por `generation`; liberación atómica en la misma transacción que cierra el run (`release_for_run`), retención conservadora `uncertain` tras cierre abrupto y reconciliación explícita que exige salida confirmada | RF-25: dos agentes no escriben el mismo checkout; las reservas expiran por fin de run o reconciliación y se liberan sin destruir nada del vecino | Ninguno |
| `admission.rs` | Autoridad de admisión: kill-switch persistido manda sobre quien llama, anti-escalada de techo de permisos, riesgo crítico exige aprobación, `sbx` fail-closed, tope de presupuesto obligatorio, coste desconocido no cuenta como cero | RF-25/RF-29: rechaza conflictos reales antes de despachar | **D1: la puerta de writer lease era un no-op fail-open (corregido)** |
| `git_ops.rs` | Preparar/sacar de preparación con `--literal-pathspecs`, `--` y validación de componente única; commit solo de lo preparado con `diff --cached --check` y hooks activos; `reset --soft` para deshacer; push exacto aprobado con SHA | RF-25: cambios no relacionados no entran en commit; reversión sin destruir trabajo ajeno. RF-29: rutas y secretos | **D2: `git_commit_detail` leía cualquier ruta del disco sin frontera (corregido)** |
| `isolate.rs` | Worktree y rama por sesión fuera de la carpeta de proyectos; integración que no toca el índice del proyecto, `merge_path_safe` que no sigue enlaces, y limpieza solo con huella integrada | RF-25: sesiones aisladas; RF-29: fusiones que no escriben fuera del proyecto | **D3: el nombre del worktree escapaba de la carpeta de datos (corregido)** |
| `registro.rs` | Registro único de skills: parsea `SKILL.md`, hashea con SHA-256, selecciona por rol/tipo/huella | CA-08: los flujos no manejan credenciales; los errores no llevan material | Ninguno (sin cambios, según la reserva) |
| `integrations/secrets.rs` | `Secret` con `Debug` redactado (`Secret(***)`), sin `Display` ni `Serialize`, validación ASCII-gráfica (sin CRLF ni espacios que colen en cabeceras), identificadores de servicio validados, llavero del SO | RF-29/CA-08: logs y errores sin tokens | Ninguno (sin cambios, según la reserva) |

## 2. Defectos hallados y corregidos (rojo → verde)

### D1 · `admission.rs`: la reserva de escritor nunca bloqueaba (fail-open)

El paso 7 de `evaluate_admission` consultaba columnas que no existen en la tabla real (`SELECT owner_id … WHERE canonical_checkout = ?1 AND status = 'active'`): el esquema de `checkout_writer_leases` es `host_id, checkout, run_id, session_id, generation, uncertain, …`. La consulta fallaba siempre y `.unwrap_or(None)` tragaba el error, así que `blocked_lease` era código muerto: se admitía un segundo escritor sobre un checkout ya reservado. Ninguna prueba cubría ese paso.

Corrección: consultar el esquema real por `checkout`, comparando la forma literal y la canónica del checkout pedido (la tabla guarda canónicas); un fallo de SQL devuelve una decisión `blocked_lease` (fail-closed) en lugar de admitir en silencio; y las reservas `uncertain` también bloquean a escritores nuevos hasta su reconciliación, coherente con la retención conservadora de `writer_lease`.

Rojo real antes de la corrección (7 pruebas nuevas en rojo; extracto):

```
un segundo escritor no puede admitirse: AdmissionDecision { admitted: true, status: "admitted", … }
una reserva sin reconciliar bloquea:      AdmissionDecision { admitted: true, status: "admitted", … }
el alias no puede admitirse:              AdmissionDecision { admitted: true, status: "admitted", … }
```

Verde: las 5 pruebas de `admission` pasan y la reserva ajena no se destruye al rechazar.

### D2 · `git_ops.rs`: `git_commit_detail` leía fuera de la carpeta de proyectos

Todos los comandos de git resuelven el proyecto con `workspace::project_path` (canónico, dentro de la raíz, sin worktrees ni carpetas ocultas); `git_commit_detail` usaba la cadena tal cual llegaba y ejecutaba `git -C <ruta>` sobre cualquier repositorio del disco.

Corrección: nuevo `commit_detail_of(conn, project, hash)` que pasa por la frontera, usado por el comando. Rojo verificado por mutación: sustituir temporalmente el cuerpo por la lectura directa hace fallar `commit_detail_only_reads_registered_projects`; restaurada la frontera, pasa.

### D3 · `isolate.rs`: el nombre de la sesión podía escapar del perfil

`create()` monta la carpeta del worktree como `{nombre}-{token}` dentro de `datos/worktrees/<proyecto>/` usando el nombre tal cual (el slug saneado solo se usaba para la rama). Un nombre con `../`, separadores o ruta absoluta hacía que `git worktree add` creara el checkout fuera de la carpeta de datos del perfil. Hoy los llamadores pasan motores de una lista cerrada o ids, pero el contrato del módulo admite nombres libres («sesión 1») y `isolate.rs` es una frontera nombrada por RF-29.

Corrección: `nombre` y `token` se validan como una única componente segura (no vacía, no `.`/`..`, sin separadores ni NUL, sin guión inicial que git confundiría con una opción). Rojo real antes de la corrección: `create(…, "../../escape", 1)` devolvía `Ok` con worktree creado fuera; tras la corrección las dos pruebas pasan y ningún resto queda fuera del perfil.

## 3. Pruebas añadidas

`src-tauri/tests/seguridad_cambios_rf25_rf29/` (carpeta sin `main.rs`: Cargo no la compila como prueba de integración aparte), enlazada desde cada módulo con `#[cfg(test)] #[path = …]` sin tocar `lib.rs`. Todas deterministas, sin `#[ignore]`, con repositorios Git temporales reales y SQLite temporal.

| Prueba | Verifica |
|---|---|
| `admission::active_writer_lease_blocks_admission_of_a_second_writer` | Una reserva activa produce `blocked_lease` con el run identificado, y la reserva ajeno no se destruye al rechazar |
| `admission::symlink_alias_of_a_leased_checkout_still_blocks` | Un alias del mismo checkout es el mismo conflicto (comparación canónica) |
| `admission::uncertain_lease_blocks_new_writers_until_reconciliation` | Una reserva dudosa bloquea hasta reconciliar con salida confirmada; reconciliada, el checkout queda libre |
| `admission::lease_check_failure_fails_closed` | Si no se puede comprobar la tabla de reservas, se bloquea la admisión en lugar de admitir en silencio |
| `admission::readers_and_other_checkouts_are_not_blocked` | Solo lectura no toma la reserva; otro checkout no está en conflicto |
| `git_ops::commit_detail_only_reads_registered_projects` | El detalle de commits pasa por `project_path`: el proyecto registrado se lee, el repositorio ajeno se rechaza |
| `git_ops::undo_last_commit_is_soft_and_preserves_unrelated_work` | `reset --soft`: HEAD vuelve, el commit deshecho vuelve al índice, y el trabajo ajeno (modificación sin preparar y archivo nuevo) queda intacto |
| `git_ops::undo_last_commit_refuses_published_history_without_side_effects` | Con historia publicada (remoto local) se niega sin mover HEAD ni tocar el índice |
| `git_ops::stage_and_unstage_reject_escapes_without_touching_the_index` | `../`, rutas absolutas y vacías se rechazan; la validación es todo-o-nada (una ruta mala no prepara ninguna) |
| `git_ops::commit_staged_refuses_conflict_markers_and_keeps_the_index_intact` | El commit con marcas de conflicto se niega; el índice queda intacto y corregir + reintentar publica solo lo preparado |
| `isolate::create_rejects_worktree_names_that_escape_the_profile` | Nombres con `../`, separadores, absolutos, `.`/`..`, vacíos o con guión inicial no crean nada; un nombre legítimo (espacios, Unicode) queda dentro del perfil |
| `isolate::create_rejects_worktree_tokens_that_escape_the_profile` | El token sigue la misma componente segura |
| `writer_lease::finish_releases_only_the_run_that_ended` | Cerrar un run libera solo su reserva y solo si terminó; el otro checkout y su trabajo quedan intactos y ocupados |
| `writer_lease::uncertain_lease_survives_finish_until_confirmed_reconciliation` | Una reserva `uncertain` sobrevive al fin del run, sigue bloqueando y solo la reconciliación confirmada la libera |
| `writer_lease::acquire_requires_an_existing_checkout_directory` | No se puede reservar una carpeta que no existe en disco |
| `paths::inside_rejects_foreign_paths_and_prefix_siblings` | `inside` rechaza rutas absolutas ajenas, carpetas hermanas con el mismo prefijo y rutas inexistentes; la propia raíz está dentro |
| `paths::inside_strict_rejects_symlinked_ancestors` | `inside_strict` rechaza también enlaces en componentes intermedios, no solo en el final |

Cobertura previa que se conserva y complementa: exclusividad concurrente con barrera (dos hilos, un solo admitido), distinción PK/FK, alias de checkout en el lease, fencing por generation, liberación en `runs::finish` y marcado `uncertain` en recuperación (`writer_lease`), nombres literales con `[`, índice antes del primer commit, selección que excluye lo no preparado (`git_ops`), y la suite de `isolate` (conflictos que no aplican nada, delete/modify, binarios, enlaces y bit ejecutable).

## 4. Matriz de cobertura

| Criterio observable | Mecanismo | Evidencia | Estado |
|---|---|---|---|
| RF-25: dos agentes no escriben checkouts incompatibles | `writer_lease` PK `(host_id, checkout canónico)` con transacciones `IMMEDIATE` + `admission` paso 7 | Prueba concurrente previa; nuevas `active_writer_lease…`, `symlink_alias…` y `lease_check_failure_fails_closed` | ✔ corregido (D1) y probado |
| RF-25: las reservas rechazan conflictos reales | PK/FK distinguibles; checkout inexistente rechazado | Pruebas previas de exclusividad y `acquire_requires_an_existing_checkout_directory` | ✔ probado |
| RF-25: expiran y se liberan limpiamente sin destruir trabajo ajeno | `release_for_run` en la misma transacción que cierra el run; `uncertain` retenido; `reconcile` exige salida confirmada | `finish_releases_only_the_run_that_ended`, `uncertain_lease_survives_finish…`, `uncertain_lease_blocks_new_writers…` | ✔ probado |
| RF-25: cambios no relacionados no entran en commit | Preparación por rutas literales validadas; commit solo del índice | Pruebas previas de selección literal + `stage_and_unstage_reject_escapes…` (todo-o-nada) | ✔ probado |
| RF-25: la reversión no destruye trabajo ajeno ni corrompe el índice | `reset --soft` con negativa a historia publicada; `unstage` por rutas que no toca disco | `undo_last_commit_is_soft…`, `undo_last_commit_refuses_published…`, `commit_staged_refuses_conflict_markers…` | ✔ probado |
| RF-29/CA-08: intentos de escape de rutas rechazados consistentemente | `inside`/`inside_strict` (paths), `project_path` (git_ops), componente segura (isolate), `git::relative` (stage) | `inside_rejects_foreign_paths…`, `inside_strict_rejects_symlinked_ancestors`, `commit_detail_only_reads_registered_projects`, `stage_and_unstage_reject_escapes…`, `create_rejects_worktree_*` | ✔ corregidos (D2, D3) y probados |
| RF-29/CA-08: registros y errores sin tokens | `Secret` redactado y sin `Display`/`Serialize`; `push_url` rechaza credenciales embebidas en HTTP; la revisión muestra `owner/repo`, nunca la URL cruda; el plan vive solo en el mapa en memoria con TTL; `GIT_TERMINAL_PROMPT=0` | Auditoría de `registro.rs`, `integrations/secrets.rs`, `git_ops.rs` y `approval.rs`; prueba previa de redacción en `secrets.rs` | ✔ auditado, sin fuga; sin cambios de código al no haber defecto |

## 5. Verificación ejecutada

| Comando | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | 730 pasadas, 0 fallidas, 34 ignoradas (preexistentes del repo; ninguna de las nuevas es `#[ignore]`) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Limpio |
| `pnpm install --frozen-lockfile` | ✔ |
| `pnpm build` | ✔ (vite, 1,8 s) |
| `cargo clean --manifest-path src-tauri/Cargo.toml` | Ejecutado al terminar para liberar disco |

## 6. Límites N/V

1. **Atribución por modelo (LAR-CA-01…CA-08), pendiente de `DEC-05`.** Los commits de este encargo van solo con `BilalGates <bidatechsolutions@gmail.com>` y sin `Co-authored-by`, como exige el encargo; no se registra ni inventa identidad de modelo en el mensaje de Git (LAR-CA-08/09). El modelo efectivo de la sesión queda documentado aquí: GLM-5.3 (`opencode-go/glm-5.3`).
2. **Prueba nativa con dos agentes reales en ventana Tauri, N/V.** La concurrencia se valida a nivel de contrato: dos hilos reales sobre SQLite con barrera y leases reales, y admisión evaluada con reservas reales; no se ejecutan dos motores (Claude/Codex) vivos compitiendo dentro de la app.
3. **Reconciliación con efectos externos reales, N/V.** `reconcile` se prueba con el valor booleano de salida confirmada; confirmar la salida de un proceso real (señal, código de salida del proveedor en vivo) queda fuera de esta validación.
4. **Multi-host, N/V.** La valla de admisión bloquea cualquier reserva sobre el mismo checkout con independencia del `host_id` (conservador), pero no hay prueba con dos máquinas reales compartiendo sistema de ficheros.
5. **Windows, N/V.** Las pruebas de enlaces y componentes son unix-only (`#[cfg(unix)`); el rechazo de `\` y NUL en `isolate`/`inside_strict` es defensivo y no tiene prueba nativa en Windows.
6. **`git_commit_detail` depende del ajuste `root` del perfil.** En perfiles sin carpeta de proyectos configurada, el detalle ahora rechaza (fail-closed), igual que el resto de comandos de git; antes leía cualquier ruta.
7. **El paso 6 de admisión (duplicados) sigue comparando la ruta literal del envelope.** Es un control de flujo de trabajo; la valla real contra dos escritores es el lease (paso 7, corregido) y la adquisición atómica al arrancar el run.
8. **`registro.rs` y `integrations/secrets.rs` quedan sin cambios.** Auditados sin defecto demostrable (redacción correcta, sin material en errores); la reserva solo permitía tocarlos con defecto real.
