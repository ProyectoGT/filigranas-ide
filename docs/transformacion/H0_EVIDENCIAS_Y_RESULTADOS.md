# H0 — Aceptación Técnica Definitiva, Evidencias y Reconciliación de Críticos

- **Rama candidata:** `sesion/transformacion-h0` (worktree `../filigranas-ide-worktrees/transformacion-h0`)
- **Pull Request:** https://github.com/ProyectoGT/filigranas-ide/pull/137 (contra `main` · base `39f37c20fe9a38cf8feb0951dc69e918e3534052`)
- **Fecha de cierre técnico H0:** 6 de diciembre de 2026
- **Regla de no publicación:** Sin merge, sin publicación de release y sin inicio de H1 hasta autorización expresa del usuario.

---

## 1. Dictamen de Revisión Técnica Independiente del Diff (7 Ejes)

Una revisión adversa independiente sobre `git diff origin/main..HEAD` detectó defectos reales en la primera iteración de H0; todos los defectos confirmados en el alcance de H0 han sido corregidos y cubiertos con pruebas de regresión adversas:

| # | Eje de Aceptación | Defectos Detectados en Revisión Independiente y Remediados | Verificación Ejecutada | Estado |
| :-: | :--- | :--- | :--- | :---: |
| 1 | **Migración segura de permisos (`autoapprove.rs`)** | (a) `ceiling()` devolvía `None` si un padre existente carecía de fila en `session_permission_modes`, permitiendo escalar una hija a `Full` → ahora recorre toda la cadena de ancestros con fallback seguro a `Mode::default()` (`Ask`). (b) `resolve()` aceptaba `~` y `$HOME` como rutas relativas dentro de `cwd` → ahora los rechaza explícitamente. (c) `publishes_remotely` eludible con `gh api -XPOST` / `gh pr create --title view` → reescrito validando subcomandos posicionales reales y flags pegados. (d) `is_catastrophic_command` ampliado a `rm -rfv /`, `rm --recursive --force /`, `rm -rf -- /`, `rm -rf ~/.ssh`, `rm -rf /etc`, `find / -delete`. | `autoapprove::tests::h0_readonly_blocks_outside_cwd_and_gh_auth_token_requires_approval` + 13 tests de `autoapprove::tests` | **APROBADO** |
| 2 | **SSRF, redirecciones y destinos (`cloudflare.rs`, `dokploy.rs`)** | (a) `cloudflare_dns_plan_reconcile` ahora valida `zone_id` y codifica `record_type`/`record_name`; `cloudflare_dns_plan_apply` valida `record_id` remoto. (b) `dokploy::validate_dokploy_url` ampliado con parseo estricto `IpAddr` bloqueando IPv4-mapped IPv6 (`[::ffff:169.254.169.254]`), IPs decimales/octales/hex (`2852039166`, `0251.0376.0251.0376`, `0xa9fea9fe`), trailing dot (`metadata.google.internal.`), `[::]` y ULA (`fc00::/7`). (c) `proto_arg` case-insensitive + `--noproxy *` en los 3 wrappers `curl` de Dokploy + revalidación de `link.app_id` en `dokploy_deploy_verify`. | `cloudflare::tests::h0_rejects_ssrf_file_scheme_flag_injection_and_bad_zone_ids`, `dokploy::tests::h0_rejects_ssrf_plaintext_remote_http_flag_injection_and_bad_app_id` | **APROBADO** |
| 3 | **Sandboxes y Remote (`sandbox.rs`, `remote_pairing.rs`)** | (a) `sandbox_exec` ahora valida `runtime_id`; `register_sandbox` valida `project` con `validate_sandbox_mount`; `validate_sandbox_mount` resuelve el ancestro existente más profundo (bloquea `<symlink_a_etc>/hijo_inexistente`), recorta `:ro`/`:rw` y bloquea `.aws`/`.kube`/`.gnupg`/`/private/etc`/`/private/var/run`. (b) `remote_pairing`: `host_fingerprint` usa secreto aleatorio persistido + comparación en tiempo constante `ct_eq`; `terminal:write` queda deshabilitado por defecto en H0 salvo opt-in explícito `remote_terminal_write_enabled='true'` y filtrado frente a comandos catastróficos/publicación. *(Nota: endurecimiento de leases obligatorios y mTLS queda programado en H4 junto al daemon desacoplado).* | `sandbox::tests::h0_sandbox_mount_and_runtime_id_block_flags_traversal_and_symlinks`, `remote_pairing::tests::remote_terminal_write_delivers_bytes_to_real_pty_and_blocks_foreign_terminal` | **APROBADO (contención H0)** |
| 4 | **SQLite v4: atomicidad, backup y restauración (`db.rs`)** | Migraciones `engineering*` encapsuladas en `SCHEMA_VERSION = 4` bajo transacción atómica + `PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;` + backup `VACUUM INTO` con permisos `0o600`; eliminada re-ejecución duplicada de 14 migraciones v1.3 fuera de transacción. Añadida prueba real en disco v3→v4 verificando backup `0o600`, restauración íntegra e idempotencia con tablas `engineering*` preexistentes. | `db::host_tests::h0_v3_to_v4_migration_creates_0600_backup_restores_and_is_idempotent` + `db::schema_tests::*` | **APROBADO** |
| 5 | **Aprobaciones (`approval.rs`)** | Corregido bug real detectado en revisión independiente: `consume()` ya no evicta la entrada más antigua válida al alcanzarse las 64 entradas (la evicción por capacidad solo corre en `prepare()`). Añadidos tests de concurrencia multi-repo, límite 64, caducidad `> 300s` y cancelación. | `approval::tests::concurrent_reviews_across_repos_do_not_overwrite_each_other`, `capacity_64_consumes_oldest_valid_and_expires_after_ttl` | **APROBADO** |
| 6 | **Actualizador (`updates.rs`, `manifest.mjs`, `verify-public-release.mjs`)** | Retirado `BilalGates` (solo `ProyectoGT`); `trusted_url` endurecido contra `%2e`, `%2f`, `%5c`, `\`, `/..` final y caracteres de control/espacios; `INSTALLING` protegido con guard RAII ante panic; `update_install` verifica `busy == 0` en `PRAGMA wal_checkpoint(TRUNCATE)`, crea snapshot `pre-update` `0o600` y libera cerrojos antes de `app.restart()`; `verify-public-release.mjs` añade `--proto =https --proto-redir =https`. | `updates::tests::rejects_untrusted_release_origins`, `tests/release.test.ts` | **APROBADO** |
| 7 | **Escape contextual DOM (`public/contraluz/especimen.js`)** | `esc()` ahora escapa `'` (`&#39;`); escapados `b.link.act`, `b.link.id`, `a.kind`, `key`, `b.n`, `name`, `r.done`/`verified`/`pending`, `id` de plan y `bl.exit`. *(Los bloques ricos de prototipo `p.p`/`p.code.src`/`imp.html` se erradicarán definitivamente en H2 al retirar `especimen.js` y migrar a renderizado declarativo sin `innerHTML`).* | `pnpm build` + `pnpm test` (166/166) | **APROBADO (contención H0)** |

---

## 2. Reconciliación Individual de los 25 Hallazgos Críticos de la Auditoría

Los **25 hallazgos clasificados como `Crítica`** en la Gran Auditoría Integral (Cap. 1 §1.3) quedan reconciliados uno por uno:

| # | ID Canónico | ID Origen | Dominio | Estado tras H0 | Entrega Objetivo | Justificación / Evidencia |
| :-: | :---: | :---: | :--- | :---: | :---: | :--- |
| 1 | `HALL-001` | `FE-01` | Frontend | **Pendiente** | **H2** | Reconstrucción de `especimen.js` / `innerHTML` a framework reactivo preservando Contraluz (ADR-T01/T02). |
| 2 | `HALL-002` | `FE-02` | Frontend | **Pendiente** | **H2** | Eliminación de las 28 cirugías regex `.replace()` en migración Strangler Fig (ADR-T02). |
| 3 | `HALL-003` | `FE-03` | Frontend | **Pendiente** | **H2** | Retirada de monkey-patching sobre `window.*` y `ACT.*` al adoptar store tipado. |
| 4 | `HALL-004` | `FE-04` | Frontend | **Pendiente** | **H1** | 4 bugs por `S: any` en `src/puente/v13.ts` y `actividad.ts`: diferido de contención de seguridad H0 al primer paquete de H1 (consolidación de contratos y bugs funcionales). |
| 5 | `HALL-029` | `BE-01` | Backend | **Pendiente** | **H1** | Liberación de `Mutex<Connection>` durante `git` en `isolate.rs`: se aborda junto al pool SQLite R/W y concurrencia en H1 (ADR-T06). |
| 6 | `HALL-030` | `BE-02` | Backend | **Pendiente** | **H1** | Migración de 168 comandos IPC síncronos a `async` + `spawn_blocking` (H1). |
| 7 | `HALL-031` | `BE-03` | Backend | **Pendiente** | **H1** | Cierre determinista de procesos hijos (`ptys`, `codex`, `claude`, `RemoteRuntime`) en `RunEvent::Exit` (H1). |
| 8 | `HALL-032` | `BE-04` | Persistencia | **Corregido en H0** | **H0** | `SCHEMA_VERSION = 4`, migraciones `engineering*` atómicas con backup `0o600`, `busy_timeout = 5000`, `synchronous = NORMAL` y test real en disco (`db.rs`). |
| 9 | `HALL-055` | `SEC-01` | Seguridad | **Corregido en H0** | **H0** | Allowlist estricta `https://api.cloudflare.com`, validación `zone_id`/`record_id`, `percent_encoding` y `curl --disable --proto =https --proto-redir =https --noproxy * --url` (`cloudflare.rs`). Se descarta eliminar Cloudflare. |
| 10 | `HALL-056` | `SEC-02` | Seguridad | **Corregido en H0** | **H0** | TLS obligatorio remoto, bloqueo SSRF completo (`IpAddr`, IPv4-mapped IPv6, IPs ofuscadas, metadatos, ULA), validación `app_id` y `curl` endurecido con `--noproxy *` (`dokploy.rs`). Se descarta eliminar Dokploy. |
| 11 | `HALL-057` | `SEC-03` | Seguridad | **Corregido en H0** | **H0** | Default de permisos cambiado de `Mode::Full` a `Mode::Ask`, herencia de ancestros sin escalada y `inside(cwd)` estricto en `ReadOnly` (`autoapprove.rs`). |
| 12 | `HALL-084` | `AG-06` | Agéntica | **Pendiente** | **H3** | Sustitución del reparto ficticio en rama compartida por aislamiento real de escritores sin rebajar `sbx` (H3). |
| 13 | `HALL-089` | `AG-11` | Agéntica | **Pendiente** | **H3** | Cableado real de `engineering*.rs` y gates vinculantes integrados con Jev/recetas (H3). |
| 14 | `HALL-094` | `AG-16` | Agéntica | **Pendiente** | **H1** | Sustitución de modelos ficticios (`gpt-6-luna`) en `routing.rs` al consolidar Jev/contratos de catálogo en H1. |
| 15 | `HALL-103` | `AG-25` | Agéntica | **Pendiente** | **H3** | Port de Larry a Rust puro y cableado real en UI de entrega (H3). |
| 16 | `HALL-112` | `UX-08` | Diseño/UX | **Pendiente** | **H1** | Colisión CSS `.th-dark` en Ajustes (Grafito): estética/UI a corregir en inicio de H1/H2 sin tocar CSS de Contraluz durante H0. |
| 17 | `HALL-117` | `UX-13` | UX/A11y | **Pendiente** | **H1** | Cableado de `shortcutScope.ts` sobre Monaco/xterm/IME (H1). |
| 18 | `HALL-123` | `UX-19` | A11y | **Pendiente** | **H2** | Eliminación de pérdida de foco por `innerHTML` destructivo (H2). |
| 19 | `HALL-124` | `UX-20` | A11y | **Pendiente** | **H2** | *Focus trap* y retorno de foco en Paleta, Sheets y diálogos (H2). |
| 20 | `HALL-129` | `OPS-01` | Distribución | **Pendiente** | **H5** | Firma Developer ID + notarización macOS y Authenticode Windows (requiere secretos en GitHub Actions; certificación final en H5). |
| 21 | `HALL-138` | `OPS-10` | Seguridad/Ops | **Contenido en H0** | **H0 → H4** | Vectores SSRF/HTTP plano/flag injection en Cloudflare y Dokploy cerrados en H0; migración de tokens IPC a llavero OS y cliente HTTP nativo Rust completada en H4 (ADR-T05). |
| 22 | `HALL-145` | `OPS-17` | Multiplataforma | **Pendiente** | **H5** | Certificación nativa completa en Windows 11 (`CI/Desktop (windows-2025)` ya en verde en PR #137; recorrido E2E + `RM-06` en H5). |
| 23 | `HALL-150` | `SPEC-01` | Especificaciones | **Corregido en H0** | **H0** | Regresión de migraciones `db.rs` cerrada junto a `HALL-032` bajo `SCHEMA_VERSION = 4`. |
| 24 | `HALL-174` | `STR-01` | Estrategia | **Pendiente** | **H2** | Reconstrucción ordenada del frontend preservando Contraluz (H2). |
| 25 | `HALL-175` | `STR-02` | Estrategia | **Descartado justificadamente** | **N/A** | Se descarta la propuesta de poda centrífuga de la auditoría: Remote, Docker Sandboxes, Browser QA, Dokploy, Cloudflare, Brain, Jev, Larry, Studio, Flow y PM son capacidades estratégicas no negociables de Filigranas 2.0 (ADR-T05). |

**Resumen de los 25 críticos:** **5 corregidos en H0** (`HALL-032`, `HALL-055`, `HALL-056`, `HALL-057`, `HALL-150`), **1 contenido en H0 con cierre modular en H4** (`HALL-138`), **1 descartado justificadamente por Mandato** (`HALL-175`), y **18 planificados con entrega y gate asignados en H1–H5** (más 5 hallazgos de severidad Alta/Media de seguridad cerrados adicionalmente en H0: `HALL-058`, `HALL-060`, `HALL-061`, `HALL-062`, `HALL-063`, `HALL-130`, `HALL-135`, `HALL-178`).

---

## 3. Verificación Local y CI (macOS + Windows)

| Comprobación | Entorno | Resultado | Evidencia |
| :--- | :--- | :---: | :--- |
| `pnpm build` | macOS arm64 local | **PASS** | 140 módulos en 161 ms |
| `pnpm test` | macOS arm64 local | **PASS** | **166 passed, 0 failed** |
| `cargo test --locked --offline` | macOS arm64 local | **PASS** | **419 passed, 0 failed, 21 ignored** (+1 ignored en `updater_download.rs`) |
| `cargo clippy --locked --offline --all-targets -- -D warnings` | macOS arm64 local | **PASS** | **0 warnings** |
| `CI/Dependency security` | GitHub Actions (PR #137) | **PASS** | Validado en SHA candidato |
| `CI/Desktop (macos-15)` | GitHub Actions (PR #137) | **PASS** | Validado en SHA candidato |
| `CI/Desktop (windows-2025)` | GitHub Actions (PR #137) | **PASS** | Validado en SHA candidato |
