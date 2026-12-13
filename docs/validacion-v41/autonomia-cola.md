# Validación v4.1: autonomía, cola y IO fuera del mutex (RF-24, B-05, B-06, CA-08; Refs #171 #174 #170)

- **Referencias:** RF-24, B-05, B-06, CA-08 · Refs #171 #174 #170
- **Base:** `origin/main` @ `832adfd`
- **Estado:** cobertura automatizada determinista completada en el núcleo Rust, más un defecto real de B-06 corregido. Sigue pendiente la validación en la ventana nativa. La matriz de autonomía (DEC-03) sigue abierta y la decide el usuario.

## Qué se comprobó

Todas las pruebas usan SQLite en memoria o en un archivo temporal, secretos en memoria y servidores HTTP en `127.0.0.1` controlados por la propia prueba. No usan red externa, perfiles reales ni `#[ignore]`.

### B-05: ninguna espera HTTP retiene el mutex `db`

**Auditoría de código.** No se encontró ninguna ruta que retenga `state.db.lock()` durante IO de red:

- **`coolify.rs`:**
  - `coolify_instance_test`, `coolify_services_discover`, `coolify_env_sync` y `coolify_deploy_execute` toman el lock en un bloque, lo sueltan y después llaman a la red.
  - `verify_flow`, `reconcile_flow`, `cancel_flow`, `logs_flow` y `rollback_candidates_flow` separan tres fases: preparar con el mutex, consultar la red sin él y asentar el resultado volviendo a tomarlo.
  - Las variantes que llaman a la red con un `&Connection` (`execute_deployment_via_api`, `test_instance_connection`, `discover_projects_and_services`) solo existen con `#[cfg(test)]`.
- **`cloudflare.rs`:**
  - `apply_dns_plan_core` reclama el plan con CAS (`approved → uncertain`) y suelta el lock. Después consulta Cloudflare, vuelve a comprobar la pausa y las revocaciones con el lock, lo suelta otra vez para escribir y lo recupera para persistir.
  - `reconcile_dns_plan_core`, `preview_saved_plan`, `cloudflare_zone_records` y `cloudflare_domain_verify` copian el estado que necesitan antes de llamar a la red.
  - `health_check` usa `ctx.db` solo para leer el `connection_id`.

**Pruebas nuevas.** El servidor de `tests/autonomia_cola/servidor.rs` retiene cada respuesta hasta que la prueba la libera. Así la petición queda en vuelo durante un intervalo determinista, sin `sleep`. Mientras está retenida, la prueba hace `try_lock()`, que falla al instante si alguien tiene el mutex.

| Prueba | Qué demuestra |
| --- | --- |
| `coolify::…::b05_verificar_libera_sqlite_durante_el_http_y_revalida_el_kill_switch_al_volver` | Durante `GET /deployments/{uuid}` el mutex está libre y otra operación lee el estado y activa la pausa global. Al volver, la verificación se niega (`coolify_kill_switch_active`) y el despliegue sigue en `running`. Sin la pausa, el mismo flujo llega a `verified` (control positivo). |
| `coolify::…::b05_cancelar_en_coolify_deja_sqlite_libre_y_la_revocacion_global_no_pierde_el_estado_en_vuelo` | Durante `POST /deployments/{uuid}/cancel`, `revoke_and_stop` adquiere SQLite y detiene solo lo que no se ha enviado (1 `planned`). La cancelación en vuelo se confirma como `cancelled`. |
| `coolify::…::b05_cancelar_un_planned_no_hace_red` | Un `planned` se cancela localmente con un transporte que provoca un pánico ante cualquier llamada HTTP. |
| `cloudflare::…::b05_reconciliar_dns_deja_sqlite_libre_y_la_parada_no_toca_lo_incierto` | Durante el GET de reconciliación, `revoke_and_stop` adquiere SQLite (0 detenidos, 1 incierto). La reconciliación termina en `reconciled`. |
| `cloudflare::…::ca08_una_pausa_activada_durante_la_consulta_impide_escribir_dns` | Durante el lookup previo, el plan ya está reclamado (`uncertain`) y el mutex libre. Una pausa activada en ese momento produce `cloudflare_revoked_before_write`, el plan vuelve a `approved` y no se envía ningún PATCH. Sin pausa, el mismo plan se aplica con un único PATCH. |

**Comprobación de que la prueba detecta el fallo.** Para comprobarlo, se cambió temporalmente `verify_flow` para que retuviera `ctx.db` durante `verify_fetch`. La prueba falló con `B-05: la espera HTTP no puede retener el mutex SQLite: "WouldBlock"`. Después se restauró el código original.

**Límite.** Los comandos Tauri `coolify_deploy_execute`, `coolify_instance_test`, `coolify_services_discover` y `coolify_env_sync` necesitan un `AppHandle` con el `AppState` completo, que no se puede construir sin tocar `lib.rs`. Para ellos la evidencia es la auditoría del código: el lock vive en bloques acotados antes del HTTP. Sus flujos equivalentes con transporte inyectable sí están cubiertos.

### B-06: cola pausada, reinicio y una sola ejecución

**Defecto real corregido (`runs.rs`).** `flow_cancel_run` leía el estado del intento con un lock y lo cerraba como `cancelled` con otro lock distinto, a través de `record`. Entre los dos, el despachador (`wake_queue`) podía reclamar el intento y arrancarlo. En ese caso, `finish` marcaba como `cancelled` un intento que el proveedor estaba ejecutando y liberaba su `scope`, así que `claim_queued` podía despachar otro pendiente de la misma sesión: una doble ejecución.

La corrección añade `cancel_open_run`, que decide y cancela con un único lock:

- `queued`/`paused` → `cancelled`
- `preparing` → error
- en ejecución → `CancelTarget::Live`, que se interrumpe en el proveedor

El comando pasa a usar esta función. El resto del comportamiento no cambia: tras cancelar se llama a `tasks::changed` y `wake_queue`, y la interrupción de Codex, Claude y ACP se hace igual. Ahora, además, los errores se devuelven a quien llama en lugar de solo registrarse.

| Prueba | Qué demuestra |
| --- | --- |
| `runs::…::b06_pausado_sobrevive_al_reinicio_sin_cupo_y_se_reanuda_una_sola_vez` | Con límites de 1 por proyecto y por proveedor, un pausado sobrevive a dos reinicios reales (se cierra y se reabre el archivo SQLite y se ejecuta `recovery`) con su prompt y su esfuerzo. No ocupa cupo, no bloquea a otro pendiente y no se reanuda solo. Reanudarlo dos veces falla. Si no hay cupo, espera. Se reclama una sola vez y no se despacha dos veces. Al final queda una única fila en la sesión. |
| `runs::…::b06_cancelar_en_cola_o_pausado_nunca_dispara_ejecucion_ni_tras_reiniciar` | Cancelar desde otro proyecto falla. Un pendiente `queued` o `paused` cancelado queda `cancelled` tras reiniciar y no vuelve a la cola: no se puede reclamar, reanudar ni despachar. La tarea sigue `ready`. |
| `runs::…::b06_cancelar_decide_con_el_estado_vigente_y_no_cierra_un_intento_ya_reclamado` | Si el despachador ya reclamó el intento, cancelar devuelve el error «arrancando» y el intento sigue `preparing`. Una vez en ejecución, cancelar devuelve `Live` y la fila no se cierra en SQLite. |

Estas pruebas complementan las que ya existían en `runs.rs`: `paused_items_keep_no_capacity_and_survive_restart_and_provider_close` y `t16_…_single_dispatch`. La carrera entre dos hilos de `flow_cancel_run` necesita un `AppHandle` y no se ejecuta directamente: se evita porque las dos operaciones ocurren con el mismo lock, y `cancel_open_run` está cubierta en todos sus estados.

### RF-24 / CA-08: aprobación atada a la intención, revocación y kill switch

| Prueba | Qué demuestra |
| --- | --- |
| `approval::…::rf24_sin_revision_previa_no_hay_aprobacion` | Una prueba inventada no aprueba nada, y preparar una aprobación exige un SHA hexadecimal de 12 caracteres. |
| `approval::…::rf24_una_aprobacion_no_se_desvia_a_otro_proyecto_y_el_intento_la_invalida` | Si se presenta en otro proyecto, se rechaza y queda invalidada: tampoco vale después para su intención original. |
| `approval::…::rf24_otra_accion_u_otro_commit_no_heredan_la_aprobacion` | No sirve para `merge` si se aprobó `publish`, ni para otro commit. |
| `approval::…::rf24_codigo_erroneo_no_aprueba_y_la_aprobacion_es_de_un_uso` | Un código erróneo no aprueba ni gasta la aprobación, y la aprobación solo se puede usar una vez. |
| `approval::…::rf24_una_revision_revocada_no_se_reutiliza_ni_afecta_a_otra` | Revocar una revisión (el mismo efecto que `cancel_review`) la anula sin tocar otra revisión de la misma intención. |
| `coolify::…::rf24_produccion_exige_aprobacion_de_un_uso_atada_a_destino_accion_y_sha` | Producción exige un token emitido por el backend. El token se rechaza en otro proyecto o destino, con otro SHA o para un rollback, y esos intentos desviados no lo gastan. Sirve una sola vez: si el plan se cancela, no vuelve a autorizar. Si ha caducado, no autoriza. |
| `coolify::…::rf24_destino_mutado_tras_aprobar_invalida_la_aprobacion` | Si el `app_id` cambia después de aprobar, la respuesta es `coolify_target_mutated`. |
| `coolify::…::ca08_kill_switch_y_revocacion_respetan_su_alcance_exacto_sin_gastar_aprobaciones` | La pausa global bloquea todos los destinos y no gasta la aprobación. Revocar un destino bloquea solo ese destino. Revocar el proveedor bloquea también los planes que ya existían. |
| `autoapprove::…::rf24_publicar_nunca_se_autoaprueba_y_lo_catastrofico_se_bloquea_en_todos_los_modos` | `git push`, `gh pr merge` y `gh pr create` nunca se aprueban automáticamente, en ningún modo ni en una subsesión. `rm -rf /` es `DenyPolicy` en todos los modos. |
| `autoapprove::…::ca08_bajar_el_permiso_de_una_sesion_respeta_su_alcance_y_no_se_eleva_al_restaurar` | Limitar una sesión no afecta a otra sesión ni al proyecto. Restaurar una preferencia guardada no la eleva, una sesión hija hereda el techo y `cap` nunca eleva. |

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src-tauri/src/runs.rs` | `CancelTarget` y `cancel_open_run` (corrección B-06). `flow_cancel_run` cancela con un solo lock. Enlace al módulo de pruebas. |
| `src-tauri/src/{coolify,cloudflare,approval,autoapprove}.rs` | Solo el enlace `#[cfg(test)] #[path = "../tests/autonomia_cola/<módulo>.rs"]`. |
| `src-tauri/tests/autonomia_cola/*.rs` | Pruebas dedicadas y el servidor de loopback con respuestas retenidas. Cargo no las compila como pruebas de integración porque son submódulos de la biblioteca. |
| `docs/validacion-v41/autonomia-cola.md` | Esta evidencia. |

No se tocaron `src/`, `lib.rs`, `db.rs` ni el resto de las rutas prohibidas.

## Verificación

- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: en verde, con 18 pruebas nuevas. Las 34 ignoradas ya lo estaban antes.
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: sin avisos.
- `pnpm install --frozen-lockfile` y `pnpm build`: en verde.
- `cargo clean --manifest-path src-tauri/Cargo.toml` ejecutado al terminar.

## Pendiente

- **DEC-03 (abierta, decide el usuario):** la matriz precisa de autonomía, los errores que se pueden corregir solos y los límites de delegación. Estas pruebas fijan los gates actuales sin decidir esa matriz.
- **Ventana nativa:** falta comprobar en la app real que Pulso e Hilos muestran la pausa, la reanudación y la cancelación de la cola, y que el kill switch se puede usar con una llamada de red en curso.
- **Comandos Tauri con `AppHandle`:** solo están cubiertos por auditoría (ver B-05). Cubrirlos con pruebas exige construir un `AppState` simulado, lo que queda fuera de esta reserva porque necesita tocar `lib.rs`.
