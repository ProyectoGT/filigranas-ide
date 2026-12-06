# H0 — Evidencias y Resultados de Seguridad y Contención

- **Rama de trabajo:** `sesion/transformacion-h0` (worktree independiente `../filigranas-ide-worktrees/transformacion-h0`)
- **Commit base auditado:** `39f37c20fe9a38cf8feb0951dc69e918e3534052` (`main`, PR #136)
- **Fecha:** 6 de diciembre de 2026
- **Regla de no publicación:** Cambios confirmados solo en rama local del worktree; sin push, sin merge y sin publicación de releases hasta revisión y aprobación del usuario.

---

## 1. Cadena de Trazabilidad H0 (`Hallazgo → Requisito → Decisión → Implementación → Prueba → Evidencia`)

| Hallazgo | Requisito(s) | Decisión | Implementación Exacta | Prueba de Regresión | Evidencia |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`HALL-055` (`SEC-01`) / `HALL-138` (`OPS-10`)** | CF-01..05 · Seguridad red | **Corregir** (conservando Cloudflare) | `src-tauri/src/cloudflare.rs`: `validate_cloudflare_base_url` (solo `https://api.cloudflare.com` en prod), `validate_cf_segment`, `encode_cf_query` (`percent_encoding`), `curl --disable --proto =https --proto-redir =https --noproxy * --url`. | `cloudflare::tests::h0_rejects_ssrf_file_scheme_flag_injection_and_bad_zone_ids` + `real_http_apply_requires_provider_success_true_and_supports_reconcile` | PASS (`cargo test`, 0 warnings Clippy) |
| **`HALL-056` (`SEC-02`) / `HALL-138` (`OPS-10`)** | DP-01..04 · Seguridad red | **Corregir** (conservando Dokploy) | `src-tauri/src/dokploy.rs`: `validate_dokploy_url` (exige `https://` remoto, bloquea `169.254.169.254`/link-local/`metadata.google.internal`/`file://`/flags), `validate_dokploy_app_id`, `curl --disable --proto --proto-redir =https --url`. | `dokploy::tests::h0_rejects_ssrf_plaintext_remote_http_flag_injection_and_bad_app_id` + `real_http_deploy_stays_running_until_status_and_sha_verified` | PASS (`cargo test`, 0 warnings Clippy) |
| **`HALL-057` (`SEC-03`)** | PM / Seguridad host | **Corregir** | `src-tauri/src/autoapprove.rs`: `#[default]` cambiado de `Mode::Full` a `Mode::Ask` («Con autorización»); `Mode::Full` permanece seleccionable explícitamente. | `autoapprove::tests::four_modes_enforce_distinct_policies` + `project_and_session_scopes_and_inheritance` | PASS (`Mode::default() == Mode::Ask`) |
| **`HALL-058` (`SEC-04`)** | F02 · Alcance proyecto | **Corregir** | `src-tauri/src/autoapprove.rs`: `inside(cwd)` exigido también en `Mode::ReadOnly` (bloquea lectura de `/etc/passwd`, `~/.ssh`, `filigranas.db`); `gh auth token`/`login`/`logout` reclasificados como sensibles (solo `gh auth status` permitido). | `autoapprove::tests::h0_readonly_blocks_outside_cwd_and_gh_auth_token_requires_approval` | PASS |
| **`HALL-061` (`SEC-07`)** | SB-01..03 (Docker Sandboxes) | **Corregir** (conservando `sbx`) | `src-tauri/src/sandbox.rs`: `validate_sandbox_mount` bloquea flags `-*`, traversal `..`, `/etc`, `/private/etc`, `/var/run`, `/private/var/run`, `filigranas.db` y resuelve symlinks vía `canonicalize`; `validate_runtime_id` + verificación SQLite en `sandbox_stop` y `sandbox_remove`. | `sandbox::tests::h0_sandbox_mount_and_runtime_id_block_flags_traversal_and_symlinks` | PASS (incluye test symlink real en macOS) |
| **`HALL-062` (`SEC-08`) & `HALL-063` (`SEC-09`)** | RM-01..05 (Remote Pairing) | **Corregir + Contener** (conservando Remote) | `src-tauri/src/remote_pairing.rs`: `host_fingerprint_secret` persistido en `settings` (no derivable del `host_id` público); `terminal:write` deshabilitado por defecto en H0 salvo opt-in explícito `remote_terminal_write_enabled='true'` y filtrado contra comandos catastróficos/publicación remota. | `remote_pairing::tests::remote_terminal_write_delivers_bytes_to_real_pty_and_blocks_foreign_terminal` | PASS (verifica rechazo por defecto, rechazo `rm -rf /`, huella no derivable y entrega con opt-in) |
| **`HALL-032` (`BE-04`) & `HALL-033` (`BE-05`)** | AR-03 · AE-31 · Integridad SQLite | **Corregir** | `src-tauri/src/db.rs`: `SCHEMA_VERSION = 4`, `PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;`, migraciones `engineering*` movidas dentro de la transacción atómica versionada con backup WAL `0o600`; eliminada re-ejecución duplicada de 14 migraciones v1.3 fuera de transacción. | `db::schema_tests::*` + `engineering::tests::ae_t40_t41_reopen_file_db_preserves_contract_revisions_and_counters` | PASS (conserva datos existentes) |
| **`HALL-130` (`OPS-02`) & `HALL-135` (`OPS-07`)** | Seguridad actualizador | **Corregir** | `src-tauri/src/updates.rs`, `scripts/release/manifest.mjs`, `scripts/release/verify-public-release.mjs`: retirado `BilalGates` de `TRUSTED_ORIGINS` y manifiestos (solo `ProyectoGT`); `update_install` verifica `busy == 0` en `PRAGMA wal_checkpoint(TRUNCATE)`, crea backup SQLite `pre-update` `0o600` y libera los 4 cerrojos antes de `app.restart()`. | `updates::tests::rejects_untrusted_release_origins` + `tests/release.test.ts` | PASS |
| **`HALL-178` (`STR-05`)** | Concurrencia aprobaciones | **Corregir** | `src-tauri/src/approval.rs`: reemplazado singleton `Mutex<Option<Pending>>` por `Mutex<HashMap<String, Pending>>` acotado (máx. 64, TTL 300 s). | `approval::tests::concurrent_reviews_across_repos_do_not_overwrite_each_other` | PASS |
| **`HALL-060` (`SEC-06`)** | Higiene XSS DOM | **Corregir** | `public/contraluz/especimen.js`: escape explícito `esc()` en `b.link.act`, `b.link.id`, `a.kind`, `key`, `r.done`, `r.verified`, `r.pending` y `id` de plan. | `pnpm build` + `pnpm test` | PASS (166/166) |

---

## 2. Resultados de Verificación Ejecutados en `sesion/transformacion-h0`

| Suite / Comprobación | Resultado | Detalle |
| :--- | :---: | :--- |
| `pnpm build` (`tsc --noEmit && vite build`) | **PASS (0)** | 140 módulos compilados en 411 ms |
| `pnpm test` (`tests/*.test.ts`) | **PASS (0)** | **166 passed, 0 failed** (incluye `release.test.ts`) |
| `cargo test --locked --offline` | **PASS (0)** | **417 passed, 0 failed, 21 ignored** (+1 ignored en `updater_download.rs`) |
| `cargo clippy --locked --offline --all-targets -- -D warnings` | **PASS (0)** | 0 warnings |

---

## 3. Pendiente de Aceptación Externa / H1–H5

- **Firma criptográfica de instaladores (`HALL-129`):** requiere secretos de Apple Developer ID (notarización) y certificado Authenticode Windows en GitHub Secrets (fuera de alcance local sin credenciales).
- **Eliminación de paso de tokens Cloudflare/Dokploy por IPC hacia llavero OS (`HALL-064`):** diseñada para completarse junto al contrato modular de H4 sin romper los consumidores actuales en H0.
- **No se inicia H1** hasta revisión y aprobación explícita del Plan Maestro, la Matriz de Trazabilidad, las ADRs y esta entrega H0.
