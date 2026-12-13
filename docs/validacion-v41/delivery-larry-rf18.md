# Validación v4.1 — Larry / entrega (`RF-18`, `LAR-04..LAR-11`, `CA-08`, Refs #173 #175 #170)

- **Referencias:** RF-18, LAR-04..LAR-11, LAR-CA-08 (CA-08), DEC-02, DEC-04, DEC-05 (solo como límites) · Refs #173 #175 #170
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama de trabajo:** `sesion/v41-delivery-rf18`
- **Alcance auditado:** backend Rust de `src-tauri/src/delivery/` (`larry.rs`, `pr.rs`, `github_pr.rs`, `ci.rs`, `post_merge.rs`, `health.rs`, `delivery_auto.rs`, `capability.rs`, `api.rs`, `github.rs`, `github_login.rs`; `github_issues.rs` revisado sin cambios). Sin tocar `src/`, `lib.rs`, `git_ops.rs`, `jev/`, `work.rs`, `db.rs`, `runs.rs`, `approval.rs`, `admission.rs`, `isolate.rs`, `paths.rs`, `writer_lease.rs`, `github_issues.rs` ni `scripts/`.
- **Metodología:** auditoría dirigida por criterio (separación publicación↔merge, estados distinguibles, cero mutaciones en cancelación, fallos de red/auth no disfrazados, ramas/divergencia sin inventar ceros, estados de checks/CI, limpieza post-merge segura, sin `state.db.lock()` bajo subprocesos) y corrección únicamente de defectos reales demostrados primero en rojo y después en verde. Sin refactorizaciones cosméticas; sin decisiones sobre `DEC-02`/`DEC-04`/`DEC-05`.

## 1. Defectos reales corregidos (rojo→verde)

Cada defecto se demostró primero con una prueba que fallaba contra el código de la base (`c7d4b42`) y quedó en verde tras la corrección. Salida real del **rojo** (`cargo test --locked --manifest-path src-tauri/Cargo.toml --lib delivery::`, base + pruebas nuevas): **71 pasadas, 5 fallidas** — las 5 fallidas son exactamente los defectos 1–4 (el 1 en sus dos rutas). Salida del **verde** con las correcciones: **76 pasadas, 0 fallidas, 4 ignoradas**.

### D1 · `pr.rs::publish` — una PR cerrada sin fusionar se devolvía como publicación exitosa (LAR-08 / CA-04)

**Defecto.** `existing()` devolvía también las PR en estado `CLOSED` (tercer brazo: misma base y SHA). En el retorno idempotente de `publish`, una PR cerrada por el usuario (cancelación previa) con el mismo SHA se observaba, se guardaba en el tablero y se **devolvía como `Ok(Pull { state: "CLOSED" })`**, cerrando además la sesión de trabajo (`work::complete`) contra una PR no publicada. El mismo disfraz ocurría al reconciliar tras un fallo de `gh pr create`: si la consulta posterior encontraba la PR cerrada, se retornaba como éxito. Violaba LAR-08 («PR abierta, cerrada sin merge y fusionada se distinguen; **cancelación previa no publica**») y CA-04 (éxito solo tras efecto/resultado real).

**Rojo (dos pruebas, una por ruta):**

```text
delivery::pr::pr_publicacion::una_pr_cerrada_sin_fusionar_no_se_declara_publicada
  panicked: called `Result::unwrap_err()` on an `Ok` value:
  Pull { number: 7, ... state: "CLOSED" ..., head: "0dd9f597ad3aa9c25069801f33fe2ab71b24d595" ... }
delivery::pr::pr_publicacion::una_pr_cerrada_hallada_tras_un_fallo_de_creacion_tampoco_se_disfraza_de_exito
  panicked: called `Result::unwrap_err()` on an `Ok` value: Pull { ... state: "CLOSED" ... }
```

**Corrección.** `closed_without_merge(pull)` produce un rechazo definitivo en las dos rutas: en el retorno idempotente (antes de cualquier `observe`/`save`/push) y en la reconciliación tras un error de creación (limpiando además el `pending` del diario de publicación). `MERGED` con el mismo SHA conserva la idempotencia correcta (rama ya integrada) y `OPEN` el comportamiento previo.

**Verde.** `una_pr_cerrada_sin_fusionar_no_se_declara_publicada` (además: **0 push y 0 create**, cero mutaciones remotas) y `una_pr_cerrada_hallada_tras_un_fallo_de_creacion_tampoco_se_disfraza_de_exito` (push aprobado de la rama: 1; PR nueva: 0; `pending` del diario reconciliado a falso).

### D2 · `larry.rs::commit_recording` — no se comprobaba el objeto Git creado (LAR-05 / LAR-CA-08)

**Defecto.** Tras `git commit`, Larry comprobaba el hash y que un hook no hubiera dejado el árbol sucio, pero **no verificaba que el árbol del commit coincidiera con el índice preparado**. Un hook `pre-commit` que reformatea y re-prepara (lint-staged, formateadores) produce un commit con contenido distinto al revisado y el árbol de trabajo limpio: el defecto era invisible y el plan se declaraba exitoso al completo, contradiciendo LAR-CA-08 («comprobar el resultado después de crear el objeto Git y antes de declarar éxito»).

**Rojo:**

```text
delivery::larry::larry_commits::un_hook_que_reescribe_lo_preparado_no_se_declara_exito_total
  assertion `left == right` failed: no se declara éxito total: None
    left: 2   (commits creados, plan «completo»)
   right: 1   (debe detenerse tras el primero)
```

**Corrección.** Antes de cada `git commit` se fija el árbol exacto del índice preparado (`git write-tree`, que solo escribe objetos árbol) y después se compara con `rev-parse HEAD^{tree}`; si difieren, el plan se detiene con `un hook reescribió el contenido preparado (…) en «…»: el commit <hash> quedó creado; revísalo antes de seguir`, nombrando los archivos (`git diff-tree`). El commit existente no se toca (sin amend/reset); el estado queda visible y revisable, igual que el comportamiento existente ante hooks que ensucian el árbol.

**Verde.** `un_hook_que_reescribe_lo_preparado_no_se_declara_exito_total` (1 commit creado, parada con motivo, `b.md` pendiente y visible en `git status`, contenido reescrito presente en el commit) y control de falsos positivos `sin_hooks_el_objeto_creado_coincide_exactamente_con_lo_preparado` (el flujo normal de dos commits no se bloquea).

### D3 · `github_pr.rs::redact_log` — tokens `ghu_`/`ghr_` sin redactar en logs de CI (CA-08 / RF-29)

**Defecto.** La redacción de líneas cubría `ghp_`, `gho_`, `ghs_`, `github_pat_`, `AKIA`, cabeceras PEM y `Authorization: Bearer`, pero **no los prefijos `ghu_` (user-to-server) ni `ghr_` (refresh)** de GitHub; un token de esos tipos en un log de Actions llegaría completo a la interfaz.

**Rojo:**

```text
delivery::github_pr::github_pr_ci::redacta_todos_los_prefijos_de_token_de_github
  panicked: el token ghu_ debe redactarse
```

**Corrección.** Se añaden `ghu_` y `ghr_` a los patrones de `has_token`. **Verde:** la misma prueba (ambos prefijos redactados con `[línea redactada por seguridad]`, contenido normal intacto).

### D4 · `github_pr.rs::pr_detail` — divergencia local inventada como 0/0 (LAR-11 / CA-04, «divergencia sin inventar ceros»)

**Defecto.** Cuando la rama local existe pero el `headRefOid` de la PR **no está disponible en el clon** (sin `fetch`), el bloque de divergencia devolvía `(local_exists: true, ahead: 0, behind: 0)`: afirmaba sincronía exacta sobre datos desconocidos. La interfaz mostraría la rama «en línea» con la PR cuando en realidad no se puede saber, con riesgo de decisiones de merge/limpieza sobre un estado inventado.

**Rojo** (contra la semánt vigente extraída tal cual a `local_divergence` para poder probarla):

```text
delivery::github_pr::github_pr_ci::la_divergencia_es_desconocida_si_el_sha_de_la_pr_no_existe_localmente
  panicked: sin el SHA de la PR en el clon, la divergencia es desconocida, no 0/0
```

**Corrección.** `local_divergence(dir, branch, head_oid)` devuelve `LocalDivergence { exists, ahead, behind, known }`: `known=false` (divergencia desconocida) si el SHA no está en el clon, si falta la rama o si `rev-list` no puede calcular; `known=true` solo con cómputo real sobre el SHA exacto. `PullDetail` expone el campo aditivo `local_divergence_known` para que el consumidor distinga desconocido de cero (la presentación en `Tools.tsx` queda N/V, ver límites).

**Verde.** `la_divergencia_es_desconocida_si_el_sha_de_la_pr_no_existe_localmente` (SHA real de otro repositorio no conocido por el clon) y `la_divergencia_conocida_se_calcula_sobre_el_sha_exacto` (adelantada 1/0, sincronía 0/0 conocida, rama inexistente y PR sin rama: nada que comparar).

## 2. Matriz auditada

| Requisito | Evidencia en la base `c7d4b42` | Resultado de esta entrega |
| --- | --- | --- |
| **RF-18** (recorrido Larry) | `larry.rs`, `pr.rs`, `github_pr.rs`, `post_merge.rs`, `health.rs`, `delivery_auto.rs`, `github_issues.rs` + suites internas (62/0/4) | Auditados; 4 defectos corregidos (D1–D4); 76/0/4 tras la corrección. Recorrido completo de UI y coautoría: no cubierto aquí (ver límites y `estado-requisitos.md`). |
| **LAR-04** (ramas por tarea) | `work.rs`/`isolate.rs`/`writer_lease.rs` (fuera de la reserva) | **N/V en este encargo**: verificado por las suites existentes (`work` 14/14, `lease` 6/6 según `estado-requisitos.md`); nada de `delivery` interviene en la creación de ramas por tarea. |
| **LAR-05** (commits: preparar, ejecutar sobre el índice autorizado) | `larry.rs::commit_recording`: índice vacío al empezar, `git add` con rutas explícitas, verificación `staged == plan`, `diff --cached --check`, parada ante hook fallido o árbol sucio | **Corregido D2**: además se comprueba el objeto creado (`write-tree` vs `HEAD^{tree}`). Sin coautoría/trailers (DEC-05 abierta; la decisión operativa vigente sigue siendo commits solo con la cuenta del usuario, sin inferir cambio de contrato). |
| **LAR-06** (Git local) | `pr.rs::run/value/push_url/configure_tracking/Target`; `push_exact` nunca fuerza y publica una sola referencia; credenciales HTTP en la URL rechazadas sin eco; `Target::read/confirm_unchanged` detecta rama/commit/remoto cambiados | Sin defectos: cancelación/SHA cambiado → error antes de mutar (pruebas existentes `a_declined_approval_or_changed_head_cannot_push_or_create`, `push_rejects_http_credentials_without_echoing_them`). |
| **LAR-07** (issues) | `github_issues.rs` (solo lectura, probado en `issues-lectura.md`) | **N/V aquí** (módulo intocado; sin defecto real detectado en la revisión de lectura). |
| **LAR-08** (PR: estados distinguibles, cancelación previa no publica) | `pr.rs::publish/merge/existing/from_rest` | **Corregido D1**: `OPEN`/`MERGED`/`CLOSED` se distinguen; `CLOSED` sin fusión nunca es éxito de publicación (idempotencia conservada para `OPEN` y `MERGED` al mismo SHA). Reconciliación tras respuesta perdida: `retries_reconcile_after_lost_response_and_restart_without_creating_twice`. |
| **LAR-09** (CI por SHA) | `ci.rs::classify_check/diagnose_pr_snapshot` (fallo/pendiente/cancelado/infra/seguridad/config), `check_counts` del rollup ligado al `headRefOid` | Sin defectos: `el_merge_exige_checks_en_verde_y_estado_limpio_sobre_el_sha_aprobado` (fallo/pendiente/cancelado → 0 PUT; verde de un SHA distinto no sirve) y `los_checks_distinguen_fallo_pendiente_y_cancelado_por_sha`; suite interna de `ci.rs` en verde. |
| **LAR-10** (entrega: merge con revisión y autorización) | `pr.rs::pr_review_merge/pr_merge` y `github_pr.rs::pr_review_merge_number/pr_merge_number` con intenciones distintas (`pr_merge`/`pr_merge_number`) ligadas a proyecto/rama/SHA/base/método; `merge_ready` cierra la puerta (OPEN, no borrador, CLEAN, APPROVED, checks conocidos en verde) + puerta SARIF `health::gate_summary` | Sin defectos: la aprobación de publicación no sirve para fusionar (tuplas distintas; `approval.rs` lo prueba) y el PUT solo ocurre tras re-observación. **N/V**: merge real en GitHub y tags/releases (`scripts/release` fuera de reserva). |
| **LAR-11** (trazabilidad) | `github.rs` (`larry_commits` oid+subject por rama, `github_pulls` snapshots con `observed_at`, `github_publications` diario de intentos), `delivery_auto.rs::record_archive` | Sin defectos en el tramo auditado; la cadena se corta en release/despleiegue (fuera de alcance, N/V). D4 corrige el único punto donde se «infería como cierto» un dato desconocido. |
| **LAR-12** (consumo: agrupación determinista sin IA) | `larry.rs` script `agrupar-commits.mjs` + fallback sin modelo | Sin cambios; suites internas en verde. |
| **LAR-CA-08** (comprobar el objeto Git tras crearlo) | `larry.rs` comprobaba hash y árbol sucio, no el árbol del commit | **Corregido D2** (verificación árbol preparado vs árbol del commit, con parada visible y revisable). La política de coautoría del commit publicado sigue pendiente de DEC-05. |
| **CA-04** (operaciones reales; incertidumbre distinguible) | `api.rs::classify_cli_error` (rechazo definitivo vs incierto), diario `github_publications`, reconciliaciones | **Corregidos D1 y D4**; el resto verificado: fallos de red/auth/`gh` nunca se disfrazan de «sin PR» ni de éxito (`pr_draft` marca `remote_error` y usa snapshots; `publish`/`merge` devuelven «no confirmó…» y reintentan reconciliando; `delivery_request_autofix` cancela la reserva ante error de API). |
| **CA-08** (seguridad: secretos, scope, kill-switch) | `redact_log`, `sanitize_untrusted_evidence`, `api.rs` cooldown, `capability.rs::revoke_and_stop`, `push_url` sin eco de credenciales | **Corregido D3**; resto verificado en suites internas (`capability`, `delivery_auto`, `health`). |
| **H1/B-05** (sin `state.db.lock()` bajo subprocesos/E/S) | Revisión de cada `db.lock()` de `delivery/*`: los cierres son temporales o por bloques, y ninguna llamada `git`/`gh`/HTTP ocurre con el guardia viva | Verificado con la prueba determinista `el_mutex_de_la_base_de_datos_queda_libre_durante_git_y_gh`: cada invocación externa de `publish` intenta `try_lock` del mutex y exige que esté libre. |
| **Limpieza post-merge segura** | `post_merge.rs` (MERGED real, no `CLOSED`; ramas protegidas; lease en el borrado remoto; `--ff-only`; sin `reset --hard`/`clean -fd`; worktree solo si está limpio) | Sin defectos: suite F01 existente en verde + nuevas `un_worktree_con_trabajo_sin_commit_bloquea_la_limpieza_y_no_se_pierde` y `la_limpieza_no_toca_worktrees_o_ramas_ajenas` (trabajo sin commit conservado; worktree/rama ajena intactos local y remotamente). |
| **DEC-02 / DEC-04 / DEC-05** | Decisiones abiertas del contrato | **Sin tocar**: no se cambia el ciclo de vida de ramas automáticas, el flujo de Publishing ni la política de identidades de coautoría. |

## 3. Hallazgos documentados sin corrección (con motivo)

1. **`github_pr.rs::fetch_merge_settings` inventa ajustes si `gh api repos/{slug}` falla** (red/auth): devuelve `allow_merge/squash/rebase: true, can_push: true` como si fueran datos reales del repositorio. El merge en sí sigue protegido (aprobación explícita + rechazo definitivo de GitHub), así que el efecto es engaño de presentación, no de efecto. No corregido aquí porque la presentación honesta exige consumir el marcador desde `Tools.tsx` (fuera de la reserva; véase límites). Propuesta: exponer `known: false` en `MergeSettings` y no ofrecer métodos sin observarlos.
2. **`post_merge.rs::fetch_pr_snapshot` y otros lectores usan `pr::run` en lugar de `api::gh_checked`**: no respetan el cooldown de rate-limit. Observación de consistencia, sin defecto funcional demostrable; corregirlo es cosmético para este encargo.
3. **`delivery_request_autofix`: ventana TOCTOU entre `evaluate_attempt` y el INSERT del intento** (hay E/S de `gh` en medio). Dos solicitudes concurrentes del mismo fallo podrían pasar ambas la evaluación. Mitigado por el libro mayor de automatizaciones (`reserve_pr_autofix`, tope por incidente) y por el modo de uso (una delegación por PR); corregirlo exige reordenar la reserva, cambio que va más allá de un defecto demostrado.
4. **Mutaciones menores de PR sin compuerta de aprobaciones** (`pr_update`, `pr_set_draft`, `pr_comment`, `pr_reply_thread`, `pr_request_reviewers`, `pr_set_state`, `pr_rerun_checks`): dependen de la confirmación de la UI, no de `approvals`; publicación, creación y merge sí la exigen. Decisión de producto pendiente (matriz de autonomía, DEC-03), no un defecto de este encargo.

## 4. Pruebas nuevas (`src-tauri/tests/delivery_rf18/`, enlazadas con `#[cfg(test)] #[path]`)

Deterministas, **sin `#[ignore]`**, con repos Git temporales locales, SQLite `:memory:` y stubs en memoria (sin red externa ni `gh` del host). Las 4 `#[ignore]` de red real preexistentes de `delivery` no se han tocado.

| Archivo (enlazado desde) | Pruebas | Cubre |
| --- | --- | --- |
| `pr_publicacion.rs` (`pr.rs`) | `una_pr_cerrada_sin_fusionar_no_se_declara_publicada` · `una_pr_cerrada_hallada_tras_un_fallo_de_creacion_tampoco_se_disfraza_de_exito` · `el_mutex_de_la_base_de_datos_queda_libre_durante_git_y_gh` · `el_merge_exige_checks_en_verde_y_estado_limpio_sobre_el_sha_aprobado` · `el_estado_de_una_pr_exige_vinculo_previo_con_la_rama` | D1 (rojo→verde), H1/B-05, LAR-09/LAR-10, vínculo rama↔PR (LAR-11) |
| `larry_commits.rs` (`larry.rs`) | `sin_hooks_el_objeto_creado_coincide_exactamente_con_lo_preparado` · `un_hook_que_reescribe_lo_preparado_no_se_declara_exito_total` | D2 (rojo→verde) + control de falsos positivos |
| `github_pr_ci.rs` (`github_pr.rs`) | `redacta_todos_los_prefijos_de_token_de_github` · `la_divergencia_es_desconocida_si_el_sha_de_la_pr_no_existe_localmente` · `la_divergencia_conocida_se_calcula_sobre_el_sha_exacto` · `los_checks_distinguen_fallo_pendiente_y_cancelado_por_sha` | D3 y D4 (rojo→verde) + matrices de redacción, divergencia y checks |
| `post_merge_limpieza.rs` (`post_merge.rs`) | `un_worktree_con_trabajo_sin_commit_bloquea_la_limpieza_y_no_se_pierde` · `la_limpieza_no_toca_worktrees_o_ramas_ajenas` | LAR-10: limpieza segura sin perder trabajo ni tocar lo ajeno |
| `delivery_auto_politica.rs` (`delivery_auto.rs`) | `los_intentos_cancelados_u_obsoletos_no_consumen_el_tope_de_reintentos` | Política de automatización: el tope solo lo consumen intentos reales |

## 5. Comandos y resultados reales

Ejecutados desde la raíz del worktree sobre la base `c7d4b42` + los cambios de esta entrega:

```text
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib delivery::
  → Rojo (base + pruebas nuevas, antes de corregir): 71 pasadas, 5 fallidas (D1×2, D2, D3, D4)
  → Verde (tras corregir): 76 pasadas, 0 fallidas, 4 ignoradas (red real preexistente)

cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
  → 727 pasadas, 0 fallidas, 34 ignoradas

cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
  → sin avisos

pnpm install --frozen-lockfile → "Already up to date" (pnpm 11.13.1)
pnpm build (tsc --noEmit + vite build) → ✓ built in 1.82s
```

## 6. Límites explícitos (N/V)

- **API/CLI real de GitHub y creación/merge real de PR** desde la aplicación: no ejecutados en este encargo (las 4 pruebas `#[ignore]` de `delivery` siguen ahí, sin tocar; ninguna mutación real se realizó durante la validación).
- **UI (`Tools.tsx` y `src/ipc.ts`)**: fuera de la reserva. En particular, `local_divergence_known` y la propuesta de `MergeSettings.known` necesitan presentación en la interfaz para ser visibles para el usuario; el contrato backend ya no afirma datos desconocidos, pero la UI sigue mostrando los ceros del campo numérico hasta que se consume el marcador.
- **Coautoría/procedencia de modelos** (LAR-CA-01..LAR-CA-10): sigue pendiente y ligado a **DEC-05**; la decisión operativa vigente (commits del equipo solo con la cuenta del usuario, sin `Co-authored-by`) se respeta y no se interpreta como cambio de contrato. **DEC-02** (ciclo de vida de ramas automáticas) y **DEC-04** (flujo de Publishing) no se han decidido ni tocado.
- **Merge real, tags y releases** (`scripts/release`): N/V; `delivery` solo cubre el tramo local→PR→checks→merge aprobado.
- **`github_issues.rs`**: revisado sin cambios; su validación vive en `docs/validacion-v41/issues-lectura.md`.
