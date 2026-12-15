# Validación v4.1: `github_pr`, `delivery/api`, `browser`, `pty`, `rpc`, `tracker` y `diag` (LAR-09, RF-14, RF-16, H1)

Fecha: 14 de diciembre de 2026. Base: `origin/main` en `902847ef7987eed80899e077a740a09922d5d01b`, que contiene la base obligatoria `7e15f06df1c3f0c27c8d8b267bf27e56b302be47`. Refs #172, #175, #170.

## Alcance

Auditoría de ocho módulos Rust con cinco preguntas:

1. **H1/B-05:** ¿se retiene `state.db.lock()` durante `gh`, `git`, E/S de disco, IPC o subprocesos?
2. **CA-08:** ¿se redactan los secretos en los logs remotos y en el diagnóstico?
3. **LAR-09:** ¿hay límites de reejecución y se correlacionan `run_id` y proyecto?
4. **RF-14 y RF-16:** ¿están aislados los proyectos `A` y `B`, se limitan los payloads y se distinguen los errores?
5. **Procesos:** ¿se limpian los descriptores y procesos?

Cada defecto se demostró primero con una prueba roja y después en verde. Las pruebas son deterministas: no usan red ni GitHub, ejecutan `gh` falso y reciben el reloj como parámetro. Viven en [`src-tauri/tests/github_pr_browser_pty_h1/`](../../src-tauri/tests/github_pr_browser_pty_h1/) y se enlazan con `#[cfg(test)] #[path = "..."]` desde cada módulo, sin tocar `lib.rs`.

## Defectos corregidos (rojo → verde)

| # | Módulo | Defecto | Corrección | Prueba |
|---|---|---|---|---|
| 1 | `delivery/github_pr.rs` (`redact_log`) y `diag.rs` | Solo se redactaba `Bearer` dentro de `Authorization:`. Se filtraban `Bearer <token>` suelto, `token=…`, `password=…`, `passwd`/`secret`/`api_key` y `https://usuario:clave@host`. | Detector único `diag::line_has_secret`, que también usa `redact_log`. Como `delivery/api.rs::sanitize_error_text` llama a `redact_log`, los errores de la API heredan la corrección. | `github_pr_policies::redact_log_cubre_bearer_suelto_token_y_password`, `diag_redaction::detecta_bearer_sin_cabecera_y_pares_clave_valor` |
| 2 | `diag.rs` | `diag::warn` y `diag::info` escribían en `stderr` el mensaje y los campos sin redactar. | `diag::record` redacta el mensaje, las cadenas anidadas y los valores bajo claves sensibles (`token`, `password`, `secret`, `authorization`…). | `diag_redaction::el_registro_redacta_mensaje_y_campos_anidados` |
| 3 | `delivery/github_pr.rs` (`pr_rerun_checks`) | Aceptaba `run_id` 0 o mayor que `i64::MAX`. No comprobaba que la ejecución fuera del repositorio ni que hubiera terminado, y no tenía límite de reejecuciones. | `rerun_checks_with_policy`: valida el id y consulta `gh run view --repo <slug>`. Exige que `databaseId` coincida y que la URL sea `/<slug>/actions/runs/<id>`. Exige `status=completed` y que `--failed` tenga fallos. Libro `RerunLedger` por proyecto: 30 s entre reejecuciones del mismo run, 3 por run cada 15 min y 10 por proyecto cada 15 min. Si `gh` falla, el intento cuenta igualmente. Errores con prefijos distinguibles: `rerun_invalid_run`, `rerun_run_mismatch`, `rerun_run_active`, `rerun_nothing_failed` y `rerun_limit`. | `reejecutar_*` (4 pruebas), `un_rerun_fallido_no_libera_cupo_pero_si_queda_registrado` |
| 4 | `delivery/github_pr.rs` (entradas) | Comandos sin validar `number` (0 o > `u32::MAX`). `pr_check_log` aceptaba `jobId` y `runId` a la vez, o con valor 0. Los comentarios no tenían tope. Los revisores podían ser `--admin`, `ana,bob`… | `valid_pr_number`, `log_target`, `valid_comment_body` (65 536 caracteres) y `valid_reviewers` (logins u `org/equipo`, como mucho 15). Las órdenes `gh` mutantes pasan por `api::gh_checked`, con cooldown de rate-limit y errores redactados, en lugar de `pr::run`. | `valida_entradas_de_comandos_de_pr` |
| 5 | `pty.rs` (`write_in_project`) | **Se saltaba la política remota:** cuando la línea acumulada superaba 8 192 bytes sin salto, se vaciaba. Con un relleno de espacios y `rm -rf`, el siguiente fragmento ` /\n` llegaba al shell sin filtro. Una escritura remota tampoco tenía tope. | La escritura falla cerrada con `remote_terminal_line_too_long` y no envía nada. Escrituras remotas de más de 64 KiB: `remote_terminal_payload_too_large`. | `pty_limits::una_linea_remota_desmesurada_no_salta_la_politica`, `…_payload…_otro_proyecto_no_ve_el_terminal` |
| 6 | `pty.rs` (`size`) | `cols` y `rows` no tenían máximo: hasta 65 535 × 65 535. | Se limitan a 1000 × 500. | `pty_limits::el_tamano_del_pty_esta_acotado_por_ambos_lados` |
| 7 | `rpc.rs` | Una línea no UTF-8 del proveedor cerraba el transporte (`lines()` → `break`). Las líneas no tenían tope de tamaño. | `read_bounded_line`: lee bytes, descarta las líneas no UTF-8 o de más de 32 MiB sin acumularlas y solo cierra al terminar la salida. | `rpc_framing::*` |
| 8 | `tracker.rs` | `chunk` acumulaba sin límite el texto del turno en curso. | El turno queda en 4 MiB: se conserva el final y el corte respeta las fronteras UTF-8. | `tracker_limits::*` |
| 9 | `browser.rs` (`Bounds`) | El área nativa no tenía máximo: se aceptaba `1e9` o `f64::MAX`. | Rechazo de valores por encima de 16 384 px lógicos con el error `browser_bounds_too_large`. | `browser_bounds::rechaza_dimensiones_y_posiciones_desmesuradas` |
| 10 | `browser/qa_runtime.rs` (`browser_qa_command`) | **H1/B-05:** escribía `NNNN.json` (pendiente y final) con `state.db` bloqueado. | `persist_evidence`: escribe primero en disco sin el cerrojo y después registra con él. Si el disco falla, no se registra evidencia. | `qa_evidence_h1::*` |

En la fase roja, con los módulos de prueba enlazados y el comportamiento previo, el resultado fue: 17 pruebas fallidas y 4 en verde. Las 4 en verde ya cumplían antes y quedan como guardas de regresión: `no_redacta_texto_inocuo`, `los_errores_de_la_api_tambien_quedan_redactados`, `el_limite_de_produccion_es_finito_y_holgado` y `si_falla_el_disco_no_se_registra_evidencia_fantasma`. Además, `…payload…` quedó bloqueada: sin tope, una escritura de 65 KiB se quedaba esperando a que se vaciara el eco del PTY. La prueba vacía ahora la salida en un hilo para no colgarse aunque haya regresión.

## Auditoría H1 sin defecto

- **`github_pr.rs`:** todas las llamadas usan `project_path(&*state.db.lock()?, …)` en una sola sentencia, de modo que el cerrojo se suelta antes de `repo_slug`, `gh` o `git`. `pr_list_repo`, `pr_create_for_branch` (`set_pending`, `reconcile_pull`), `pr_review_merge_number` y `pr_merge_number` (`gate_summary`) toman la conexión en un bloque propio, sin subprocesos dentro. `pr_check_log` y `pr_merge_number` cumplen.
- **`delivery/api.rs`:** no usa `state.db`. Los cerrojos de `cooldowns()` solo cubren operaciones en memoria.
- **`browser.rs`:** `browser_status` llama a `native_state` antes de tomar cerrojos. Con `state.db` solo hace SQL.
- **`pty.rs`:** `open` suelta la conexión antes de `claude::open_session` y de `spawn`. `close_in_project` espera al hijo fuera del mapa de terminales. `shutdown` mata todos los shells.
- **`rpc.rs`, `tracker.rs` y `diag.rs`:** no usan `state.db`.
- **`qa_runtime.rs`:** `prune_expired` ya borraba directorios sin el cerrojo. El único defecto era la escritura de evidencia (fila 10).

## Límites (N/V)

- **Sin cobertura unitaria:** el envoltorio Tauri de los comandos (`AppHandle`, `spawn_blocking`). La lógica se probó en funciones puras o con un ejecutor `gh` falso.
- **Solo Unix:** las pruebas de escritura remota en PTY dependen de `open_test_shell`. En Windows solo corren las de tamaño.
- **Libro de reejecuciones:** se guarda en memoria del proceso y se reinicia al relanzar la aplicación.
- **No verificado:** GitHub real y la aplicación `.app` (prohibidos por el encargo).

## Verificación

Comandos que se ejecutaron tras la última edición:

- `pnpm install --frozen-lockfile`
- `pnpm build`
- `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib`
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo clean --manifest-path src-tauri/Cargo.toml`
