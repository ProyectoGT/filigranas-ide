# H4 · Documento Maestro de Auditoría e Integración (Filigranas 2.0)

Responsable: **H4.7** (auditoría independiente e integración en `sesion/transformacion-h4`).
Base común: `origin/main @ a83bb8a`. PR de integración (en borrador): **#152** (`sesion/transformacion-h4`).

> **Regla de honestidad operativa:** Este documento separa estrictamente:
> 1. **Implementado** (código presente en `sesion/transformacion-h4`),
> 2. **Probado con mocks / loopback / SQLite local** (suite automática y CI), y
> 3. **Comprobado en infraestructura real** (sin simulación).
>
> Ningún gate (`G-H4`, `G-OA3`) se declara superado aquí sin verificación real completa y decisión expresa del usuario.

---

## 1. Requisitos y hallazgos de H4 (`MATRIZ_TRAZABILIDAD_189.md` y Plan Maestro)

| Hallazgo | Severidad | Requisitos | Ámbito | Sesión responsable | Estado en `sesion/transformacion-h4` |
|---|---|---|---|---|---|
| `HALL-083` | Media | `SB-01..06`, `SEC-01` | Aislamiento OS multiplataforma complementando `sbx` | H4.1 Sandboxes | Integrado (#154, #160). Falta macOS |
| `HALL-093` | Media | `QA-01..06`, `AU-04..05` | Grants `qa_policy` + `automation` + kill-switch en UI | H4.3 Browser QA + H4.9 UI | Integrado (#156, #159) |
| `HALL-139` | Alta | `GH-01`, `CI-01..03` | Unificar `pr.rs` y `github_pr.rs` en `delivery`, rate-limit y reconciliación | H4.4 GitHub y CI | Integrado (#150) |
| `HALL-141` | Media | `SB-01..06`, `NF-01` | Subprocesos Docker asíncronos con timeout + Compose en Windows/WSL2 | H4.1 Sandboxes | Integrado (#154) |
| `HALL-143` | Media | `ST-01..03`, `NF-01` | Unificar Studio y sacar PNGs > 64 KiB de SQLite a disco (ADR-T06) | H4.8 Studio | Integrado (#157) |
| `HALL-144` | Baja | `CI-01`, `AR-03` | Conectar `health.rs` (SARIF) con gates de entrega y retención SQLite | H4.4 GitHub y CI | Integrado (#150) |
| `HALL-146` | Alta | `SB-01..06`, `QA-01..06`, `SEC-01` | Cerrar asimetrías macOS/Windows en aislamiento OS y Browser QA | H4.1 + H4.3 | Integrado en Windows (#154, #156). Falta macOS |
| `HALL-158` | Media | `ST-01..03` | Fusionar los 4 subsistemas fragmentados de Studio | H4.8 Studio | Integrado (#157). Faltan pantallas |
| `HALL-162` | Crítica | `RM-01..06` | Desacoplar runtime Remote (`RM-04`), mTLS y recorrido Mac–Windows (`RM-06`) | H4.2 Remote | Integrado (#151). Faltan LAN y Mac–Windows |
| `HALL-163` | Alta | `QA-01..06` | Sustituir `on_document_title_changed` por runtime real Browser QA | H4.3 Browser QA | Integrado (#156) |
| `HALL-170` | Media | `GH-01`, `CI-01..03` | Consolidar 8 módulos GitHub/PR/Entrega en `delivery` | H4.4 GitHub y CI | Integrado (#150) |
| `HALL-183` | Media | `SEC-01`, `GH-01` | Eliminar `system_curl` y acoplamiento frágil a `gh` CLI (ADR-T05) | H4.0 + H4.4 + H4.5 + H4.6 | Integrado (#149, #150, #155) |
| `HALL-187` | Media | `RM-04`, `WS-04`, `WS-05` | Daemon/supervisor local independiente de la ventana | H4.2 Remote | Integrado (#151) |

Requisitos transversales también cubiertos en H4: `DP-01..05` (Dokploy, `HALL-056`/`HALL-138`/`HALL-160`), `CF-01..04` (Cloudflare, `HALL-138`/`HALL-161`), `AU-04`/`AU-05` (kill-switch y reservas), `ADR-T05` y `ADR-T06`.

---

## 2. Orden de integración, dependencias y estado de PRs

| Orden | Integración / Bloque | Sesión | PR / Rama | SHA auditado | Dependencias | CI de la PR | Estado de auditoría / integración |
|---:|---|---|---|---|---|---|---|
| 0 | Base común, Jev y esquema v8 | H4.0 | #152 (`sesion/transformacion-h4`, borrador) | `b8bf902` | `origin/main @ a83bb8a` | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Auditada (0 hallazgos graves)** |
| 1 | Dokploy (`DP-01..05`) | H4.5 | #149 (`sesion/h4-dokploy`) | `ff5bcb5` | #152 | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Integrada** (1 hallazgo grave + 1 menor corregidos con regresión; certificación real pendiente: Bilal, issue #153) |
| 2 | GitHub y CI (`GH-01`, `CI-01..03`) | H4.4 | #150 (`sesion/h4-github-ci`) | `e473470` | #152 | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Integrada** (0 hallazgos graves) |
| 3 | Docker Sandboxes (`SB-01..06`, PR 1) | H4.1 | #154 (`sesion/h4-sandboxes`) | `ed638df` | #152 | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Integrada** (0 hallazgos graves; agente dentro de `sbx` pendiente en PR 2) |
| 4 | Cloudflare (`CF-01..04`) | H4.6 | #155 (`sesion/h4-cloudflare`) | `615ec10` | #152 + #149 Dokploy | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Integrada** (0 hallazgos graves; prueba real pendiente de zona/token restringido) |
| 5 | Browser QA (`QA-01..06`) | H4.3 | #156 (`sesion/h4-browser-qa`) | `0434de9` | #152 | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Integrada** (0 hallazgos graves) |
| 6 | Certificación y migración v8 | H4.10 | #158 (`sesion/h4-certificacion`) | `acf7c0c` | #152 (revalidará tras Studio #157) | 3/3 verde | **Integrada** (+ `drop(file)` en `db.rs` y `migrate_legacy_tokens` fuera de v8 con tests) |
| 7 | Remote (`RM-01..05`) | H4.2 | #151 (`sesion/h4-remote`) | `58004bd` | #152 | 3/3 verde | **Integrada** (2 moderados corregidos; Mac–Windows y LAN real pendientes) |
| 8 | Docker Sandboxes (`SB-01..06`, PR 2 Claude en `sbx`) | H4.1 | #160 (`sesion/h4-sandboxes-agent`) | `577a6b9` | #154 | 3/3 verde | **Integrada** (3 hallazgos graves corregidos; turno real con modelo no ejecutado por decisión del usuario (sin gasto)) |
| 9 | Studio (`ST-01..03`) | H4.8 | #157 (`sesion/h4-studio`) | `9b6184a` | #152 | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Integrada** (0 hallazgos graves; comprobación nativa WebView2/WKWebView pendiente) |
| 10 | Interfaz de control | H4.9 | #159 (`sesion/h4-control-ui`) | `b7064c0` | Integraciones + coordinación con PR #148 | 3/3 verde | **Integrada** (0 hallazgos abiertos) |
| 11 | Revalidación v7 → v8 con Studio | H4.10 | #161 (`sesion/h4-certificacion`) | `c5ca4c9` | #157, #158 | 3/3 verde | **Integrada** (0 hallazgos) |

---

## 3. Auditoría independiente y registro de integraciones

### 3.0 Base común — PR #152 (`90ace13`)
- **Archivos revisados:** `src-tauri/src/integrations/{http,secrets,mod,migrations,operations}.rs`, `db.rs`, `automation.rs`, `admission.rs`, `lib.rs`, `src/ipc.ts`, `src/mock.ts`.
- **Comprobaciones de seguridad y contrato:**
  - **SSRF / DNS rebinding (`http.rs`):** `forbidden()` bloquea IPv4 privadas/CGNAT (salvo `self_hosted`), loopback (salvo `loopback: true`), metadatos (`169.254.0.0/16`, `100.100.100.200`, `metadata.google.internal`), IPv4 ofuscadas, IPv6 mapeadas/NAT64/link-local/ULA/Teredo/6to4, credenciales en URL, redirecciones (`Policy::none()`), proxy (`no_proxy()`) y reintentos (`retry::never()`). `resolve_to_addrs` fija las IPs validadas sin segunda resolución; `by_name` impide que dominios remotos resuelvan a loopback.
  - **Secretos (`secrets.rs`):** `Debug` redactado (`Secret(***)`), validación ASCII visible ≤ 1280 bytes, llavero simulado en memoria bajo `#[cfg(test)]`.
  - **Reserva única, idempotencia y reconciliación (`operations.rs`, `automation.rs`):** `Flight` evita concurrencia in-process por acción; `dispatch` marca `running` antes de `execute`; `resume` nunca repite acciones en `running`/`uncertain` y solo llama a `reconcile`; `Invocation::check_reservation` verifica pausa global, estado `running`, raíz activa, coincidencia exacta de encargo/operación/proveedor/destino/SHA/clave/input y ausencia de revocaciones.
  - **Kill-switch (`automation.rs`, `operations.rs`):** persiste pausa antes de llamar a `stop_all` en paralelo con timeout de 10 s y `catch_unwind`; devuelve `automation_stop_unconfirmed` si alguna integración no confirma.
  - **Migración v7 → v8 (`db.rs`, `migrations.rs`):** transacción `IMMEDIATE`, backup previo, `check_integrity`, idempotente y con test de rollback atómico.
  - **Comandos IPC (`lib.rs`, `ipc.ts`, `mock.ts`):** los 7 comandos `integrations_*` registrados, tipados y cubiertos en mock.
- **Hallazgos:** 0 graves, 0 moderados.

### 3.1 Dokploy — PR #149 (`ff5bcb5`)
- **Archivos revisados:** `src-tauri/src/dokploy.rs`, `src-tauri/src/integrations/{mod,migrations}.rs`, `src-tauri/src/lib.rs`, `src/ipc.ts`, `src/mock.ts`, `docs/transformacion/h4/dokploy.md`.
- **Comprobaciones de seguridad y contrato:**
  - Cero llamadas a `system_curl`, `Command::new` o `reqwest` fuera de `integrations::http`.
  - Secretos de instancia y variables secretas únicamente en el llavero (`integrations::secrets`); `dokploy_env_refs` aplica `CHECK(is_secret = 0 OR plain_value IS NULL)`.
  - `DokployCapability::execute` valida la reserva previa del dispatcher con `call.check_reservation(conn)` sin doble reserva.
  - Los 26 comandos `dokploy_*` registrados en `lib.rs`, tipados en `src/ipc.ts` y cubiertos en `src/mock.ts`.
  - 13/13 pruebas unitarias de `dokploy::tests` cubren puertas de producción, prohibición de restaurar DB, despliegue HTTP loopback + SHA, inmutabilidad de destino, SSRF, migración de tokens heredados, secretos, bloqueo `uncertain` + reconciliación, contrato Cloudflare, coordinación CI/QA/kill-switch, rollback, descubrimiento y cancelación confirmada.
- **Hallazgos corregidos al integrar (comunicados a H4.5) con pruebas de regresión:**
  1. **[GRAVE]** `dokploy_deploy_execute`: respuestas HTTP `408` y `5xx` (`Verdict::Uncertain`) marcaban el despliegue y la acción de `automation` como `failed` en vez de `uncertain`, lo que permitía repetir un despliegue de resultado incierto sin reconciliar tras un 502/504. Corregido en `2b275a9` y cubierto con prueba de regresión (`execute_marks_http_408_and_5xx_as_uncertain_and_capability_reflects_already_resolved_state`).
  2. **[Menor]** `DokployCapability::execute`: si `plan_deploy` devolvía un despliegue ya `verified` o `uncertain`, devolvía `Outcome::Running`; corregido a `Outcome::Succeeded` / `Outcome::Uncertain` y cubierto en la misma prueba de regresión.
- **Verificación tras integrar en `sesion/transformacion-h4` (`b8bf902`):**
  - `pnpm build` (`tsc --noEmit && vite build`): **OK**.
  - `pnpm test`: **175/176 OK** (1 fallo ambiental del host Windows: `tests/publishing.test.ts:133` requiere `python3`, ausente en este host; cubierto en CI).
  - `cargo test --locked`: **512 passed, 0 failed, 18 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.
  - CI remota de `b8bf902` en PR #152: **3/3 verde** (`Desktop (macos-15)`, `Desktop (windows-2025)`, `Dependency security`).
- **Bloqueante real abierto:** certificación real de Dokploy en staging pendiente (Bilal, **issue #153**).

### 3.2 GitHub y CI — PR #150 (`e473470`)
- **Archivos revisados:** `src-tauri/src/delivery/{mod,api,capability,ci,delivery_auto,github_pr,health,pr}.rs`, `src-tauri/src/integrations/mod.rs`, `src-tauri/src/lib.rs`, `docs/transformacion/h4/github-ci.md`.
- **Comprobaciones de seguridad y contrato:**
  - Cliente API REST sobre `integrations::http` (`Policy::public(&["api.github.com"])`) y secretos vía `integrations::secrets` (o `gh auth token` fuera de test sin imprimir en claro).
  - Patrón `408`/`5xx`/`3xx`/`429` verificado: `delivery/api.rs` clasifica todos ellos con `is_definitive_rejection() == false` (`is_uncertain() == true`), y `pr.rs` / `github_pr.rs` solo limpian `pending` o devuelven fallo definitivo ante rechazos 4xx confirmados.
  - `GithubCapability::execute` valida `call.check_reservation(conn)` antes de cualquier efecto, sin doble reserva; `revoke_and_stop` es idempotente y revoca `provider = 'github'`, cancela autofix pendientes y contabiliza publicaciones `pending_create` como inciertas.
  - Puerta SARIF (`health::gate_summary`) ligada al `head_sha` y conectada a `pr_draft`, `pr_review_merge`, `pr_review_merge_number`, `pr_merge_number`; política de retención en SQLite verificada.
  - Compatibilidad IPC 100 % preservada vía `pub(crate) use delivery::{...};` en `lib.rs` (0 comandos renombrados o sin registrar).
- **Hallazgos:** 0 graves, 0 moderados.
- **Verificación tras integrar en `sesion/transformacion-h4`:**
  - CI de la PR #150 (`e473470`): **3/3 verde** (`Desktop (macos-15)`, `Desktop (windows-2025)`, `Dependency security`).
  - `pnpm build`: **OK**.
  - `pnpm test`: **175/176 OK** (mismo fallo ambiental de `python3` en `tests/publishing.test.ts:133`).
  - `cargo test --locked`: **523 passed, 0 failed, 19 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.

### 3.3 Docker Sandboxes (PR 1) — PR #154 (`ed638df`)
- **Archivos revisados:** `src-tauri/src/sandbox.rs`, `src-tauri/src/containers.rs`, `src-tauri/src/integrations/{mod,migrations}.rs`, `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, `src/ipc.ts`, `src/mock.ts`, `docs/transformacion/h4/sandboxes.md`.
- **Comprobaciones de seguridad y contrato:**
  - Eliminación solo de microVM propias (`owned` + `discard_unexported` + `verify_external_identity` por UUID externo antes de `sbx rm` + `reconcile_absence` sobre catálogo real `sbx ls --quiet`).
  - Cero montajes de host (`validate_inspection` exige `mcp_servers`, `runtime_mounts`, `host_mounts` vacíos, 2 CPU / 2 GiB, `SHELL_KIT` fijado por digest, `v0.55.0`).
  - Exportación/importación segura desde commit Git (`stage_revision`): rechaza symlinks, submódulos, secretos, componentes ocultos no permitidos, `\`/`:` y traversal; verificación `sha256sum -c .filigranas-manifest` en la VM; `chmod --` sin inyección de argumentos.
  - Política de red efectiva `deny-all` TCP y UDP (`validate_network_policy`), 0 puertos y 0 secretos.
  - Bloqueo de host preservado (`admission.rs` intacto: `sandbox_requerido` sigue cerrado).
  - `containers.rs`: subprocesos Tokio asíncronos (30 s, 2 MiB sin deadlock, Job Object Windows / grupo Unix, rutas Compose WSL2/Windows estrictas).
- **Hallazgos:** 0 graves, 0 moderados.
- **Verificación tras integrar en `sesion/transformacion-h4`:**
  - CI de la PR #154 (`ed638df`): **3/3 verde** (`Desktop (macos-15)`, `Desktop (windows-2025)`, `Dependency security`).
  - `pnpm build`: **OK**.
  - `pnpm test`: **175/176 OK** (fallo ambiental de `python3` en `tests/publishing.test.ts:133`).
  - `cargo test --locked`: **535 passed, 0 failed, 20 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.
- **Bloqueante abierto:** ejecución real de un agente dentro de `sbx` (transporte, eventos, cancelación, reanudación, diff de vuelta al worktree y red acotada al proveedor) llegará en PR 2 separada.

### 3.4 Cloudflare — PR #155 (`615ec10`)
- **Archivos revisados:** `src-tauri/src/cloudflare.rs`, `src-tauri/src/integrations/{mod,migrations}.rs`, `src-tauri/src/lib.rs`, `src/ipc.ts`, `src/mock.ts`, `docs/transformacion/h4/cloudflare.md`.
- **Comprobaciones de seguridad y contrato:**
  - Cero `system_curl` y cero `Command::new`; tráfico HTTP sobre `integrations::http` (`Policy::public(&["api.cloudflare.com"])`, `cloudflare-dns.com` y `Policy::public(&[])` para HTTPS; `self_hosted()` solo bajo `#[cfg(test)]`).
  - Secretos por `connection_id` en `integrations::secrets` sin sobrescribir secretos existentes al migrar tokens heredados.
  - Patrón `408`/`5xx`/incierto verificado: `apply_dns_plan_core` revalida `check_reservation`, origen verificado en Dokploy (`read_verified_deployment_for_domain`) y kill-switch antes de escribir; tras escribir realiza lectura `GET` de confirmación; cualquier fallo o escritura sin confirmar mantiene el plan y la acción en `uncertain` hasta reconciliación `GET`.
  - Protección de registros críticos (apex, wildcards, MX/TXT/NS/DMARC/DKIM bloqueados), escritor único (`cloudflare_direct`), rollback como nuevo plan sin aprobar y `revoke_and_stop` idempotente que conserva planes `uncertain`.
  - Integración limpia sin modificar `dokploy.rs` (preservando `2b275a9` y `121a7fb`).
- **Hallazgos:** 0 graves, 0 moderados.
- **Verificación tras integrar en `sesion/transformacion-h4`:**
  - CI de la PR #155 (`615ec10`): **3/3 verde** (`Desktop (macos-15)`, `Desktop (windows-2025)`, `Dependency security`).
  - `pnpm build`: **OK**.
  - `pnpm test`: **175/176 OK** (fallo ambiental `python3` en `tests/publishing.test.ts:133`).
  - `cargo test --locked`: **544 passed, 0 failed, 20 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.
- **Bloqueante real abierto:** prueba en zona Cloudflare de ensayo real con token restringido.

### 3.5 Browser QA — PR #156 (`0434de9`)
- **Archivos revisados:** `src-tauri/src/browser/qa_runtime.rs`, `src-tauri/src/browser/runtime.mjs`, `src-tauri/src/qa_policy.rs`, `src-tauri/src/integrations/{mod,migrations}.rs`, `src-tauri/src/lib.rs`, `src/ipc.ts`, `src/mock.ts`, `src/qaCursor.ts`, `docs/transformacion/h4/browser-qa.md`.
- **Comprobaciones de seguridad y contrato:**
  - Anti-SSRF y DNS pinning: Rust resuelve y valida con `integrations::http::pinned_addresses(url, &Policy::public(&[]))`; Chromium arranca con `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--disable-features=DnsOverHttps,UseDnsHttpsSvcb`, `--proxy-server` local sin bypass, `RTCPeerConnection` deshabilitado, `upgrade` (WebSocket) rechazado 403 y túnel `CONNECT` exclusivamente a `httpsTarget.ip:443` con verificación TLS extremo a extremo.
  - Perfil efímero aislado sobre descriptores heredados; retirado `on_document_title_changed`; 0 BLOBs PNG en SQLite (evidencias en disco bajo `qa-evidence/<runId>` ligadas al SHA limpio).
  - `ExternalCapability`: `browser_qa.run` valida `call.check_reservation(conn)` sin doble reserva; `revoke_and_stop` idempotente (revoca proveedor, incrementa `lease_generation`, expira aprobaciones, apaga procesos y marca acciones `running` como `uncertain`); `jev_gate()` en `None`.
  - `src/app/**` y `src/styles/**` intactos (reservados a Contraluz VI PR #148).
- **Hallazgos:** 0 graves, 0 moderados.
- **Verificación tras integrar en `sesion/transformacion-h4`:**
  - CI de la PR #156 (`0434de9`): **3/3 verde** (`Desktop (macos-15)`, `Desktop (windows-2025)`, `Dependency security`).
  - `pnpm build`: **OK**.
  - `pnpm test`: **177/179 OK** (1 omitida real browser sin `FILIGRANAS_REAL_BROWSER_QA=1`, 1 fallo ambiental `python3` en `tests/publishing.test.ts:133`).
  - `cargo test --locked`: **550 passed, 0 failed, 21 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.

### 3.6 Docker Sandboxes (PR 2: Claude en `sbx`) — PR #160 (`577a6b9`)
- **Devueltos a H4.1 y corregidos en `577a6b9`:** (1) **[GRAVE]** cerrar la sesión no mataba `claude` dentro de la microVM; (2) **[GRAVE]** el parche exportado no se validaba en el host (rutas, symlinks, submódulos `160000`, hooks).
- **Conexión con la admisión (`6c19a07`):** `admission::verified_sandbox` exige un runtime `sbx` de Claude, propio, vinculado y comprobado hace 30 s o menos. `check_provider_launch` rechaza con `sandbox_requerido` a Codex, ACP, otra sesión, un runtime caducado o el kit `shell`.
- **[GRAVE] hallado al auditar esa conexión y corregido en `7e19c56`:** `claude::proc` reutilizaba el proceso vivo de la sesión sin mirar dónde corría. Al abrir la admisión, un Claude ya arrancado en el host habría recibido el turno de un encargo `sandbox`. Ahora el proceso solo se reutiliza si está en el mismo entorno (host o la misma microVM con el mismo UUID); si no, se sustituye, o se rechaza con `sandbox_process_mismatch` si hay un turno en marcha. Regresión: `h4_live_host_process_is_never_reused_for_a_sandbox_turn`.
- **Limitaciones conocidas (fallan cerradas, nunca en el host):** crear un chat nuevo directamente desde una tarea `sandbox` sigue bloqueado, hay que vincular una sesión existente; un turno encolado más de 30 s tras la comprobación exige repetirla; una sesión con turnos previos en el host intenta `--resume` dentro de la microVM, donde esa conversación no existe.
- **Verificación:** CI de la PR 3/3 verde. `pnpm build` OK; `cargo test --locked` **576 correctas, 0 fallos, 23 ignoradas**; clippy `-D warnings` sin avisos; `pnpm test` 179/181 (1 omitida, 1 fallo ambiental por falta de `python3`).
- **Real:** `real_sbx_claude_policy_and_diff_lifecycle` (H4.1, sin modelo). Turno real con modelo dentro de `sbx`: no ejecutado por decisión del usuario (sin gasto).

### 3.7 Certificación y migración v8 — PR #158 (`acf7c0c`)
- **Archivos revisados:** `src-tauri/src/migracion_v8_tests.rs`, `src-tauri/src/lib.rs`, `docs/transformacion/h4/migracion-v8.md`, `docs/transformacion/h4/CERTIFICACION_REAL.md`.
- **Comprobaciones de seguridad y contrato:**
  - Todas las pruebas operan en directorios temporales aislados (`temp_dir`), sin tocar nunca la base real del usuario ni crear copias sin autorización.
  - Aplicados los dos hallazgos reportados por H4.10 con pruebas unitarias propias:
    1. `src-tauri/src/db.rs` (`backup_database_snapshot`): añadido `drop(file)` antes de `remove_file(&backup)` para evitar archivos `.sqlite3` huérfanos en Windows si falla `VACUUM INTO`; cubierto por `backup_database_snapshot_removes_partial_file_on_failure`.
    2. `src-tauri/src/dokploy.rs` + `src-tauri/src/lib.rs`: sacado `dokploy::migrate_legacy_tokens` de `dokploy::migrate_h4` al arranque tras `db::open`; cubierto por `legacy_token_migration_is_outside_schema_tx_and_preserves_token_on_vault_failure` (si el llavero falla, el token permanece intacto en SQLite).
- **Verificación tras integrar en `sesion/transformacion-h4`:**
  - CI de la PR #158 (`acf7c0c`): **3/3 verde**.
  - `pnpm build`: **OK**.
  - `pnpm test`: **177/179 OK** (1 omitida real browser, 1 fallo ambiental `python3` en `tests/publishing.test.ts:133`).
  - `cargo test --locked`: **557 passed, 0 failed, 22 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.
- **Pendiente tras Studio (#157):** avisar a H4.10 para repetir validación v7 → v8 + extracción de BLOBs y restauración.

### 3.8 Endurecimiento backend (presupuesto y aprobaciones) + comandos IPC para H4.9
- **Hallazgos graves corregidos en backend (`admission.rs`, `integrations/operations.rs`) con pruebas de regresión:**
  1. **[GRAVE — Presupuesto fail-closed (`admission.rs`)]**: `evaluate_admission` y `admit_operation` permitían ejecución automática sin límite cuando `max_budget_cents` era `NULL`, y trataban el consumo con coste no medido (`tokens > 0` con `cost_cents = 0`) como cero. Corregido: sin tope (`encargo_budget_cap_required`), tope `<= 0` (`encargo_budget_exhausted`) y coste desconocido (`encargo_budget_cost_unknown`) bloquean toda ejecución automática sin inventar topes por defecto; cancelar, parar, revocar y reconciliar siguen siempre operativos. Cubierto por `h4_budget_requires_explicit_cap_rejects_zero_and_unknown_cost` y `missing_zero_or_unknown_budget_blocks_automatic_ops_but_allows_cancel_and_reconcile`.
  2. **[GRAVE — Aprobaciones y planes incompletos (`integrations/operations.rs`)]**: `review`, `approve` y `dispatch` no rechazaban `intent_json` vacío, destino genérico (`default`/`*`/etc.) ni entorno sin clasificar. Corregido con `validate_action_plan` en las tres puertas y `approval_intent` ligado exactamente a `(id, key, target_key, head_sha, intent_json)` (errores `integration_plan_incomplete` e `integration_environment_unclassified`). Cubierto por `review_approve_and_dispatch_reject_incomplete_unclassified_or_mutated_plans`.
- **Comandos IPC publicados para H4.9** (reutilizando la autoridad existente, registrados en `lib.rs`, tipados en `src/ipc.ts` y simulados en `src/mock.ts`):
  - `automation_kill_switch(paused: bool) -> { paused, results: StopResult[] }`
  - `integrations_actions(project: string, limit?: number) -> IntegrationActionView[]`
  - `h3_encargos_list(project: string, limit?: number) -> EncargoListItem[]`

### 3.9 Studio — PR #157 (`9b6184a`)
- **Archivos revisados:** `src-tauri/src/studio/{mod,store,preview,artifacts,design,components}.rs`, `src-tauri/src/integrations/migrations.rs`, `src-tauri/src/lib.rs`, `src/studio/{canvasModel,preview,index}.ts`, `src/ipc.ts`, `src/mock.ts`, `tests/studio.test.ts`, `docs/transformacion/h4/studio.md`.
- **Comprobaciones de seguridad y contrato:**
  - Extracción de BLOBs (`studio/store.rs`): escritura atómica en fichero temporal con `0o600` (Unix) + `sync_all()` + `rename` + verificación obligatoria SHA-256 en disco ANTES de vaciar el BLOB en SQLite (`X''`); reanudable tras corte o disco lleno e idempotente (`extract_legacy_blobs_is_resumable_idempotent_and_preserves_data_on_failure`).
  - Vista previa aislada HTML/SVG (`studio/preview.rs`, `src/studio/preview.ts`): iframe de origen opaco (`sandbox=""` o `sandbox="allow-scripts"`, nunca `allow-same-origin`/`allow-popups`/`allow-forms`/`allow-top-navigation`), CSP estricta (`default-src 'none'; connect-src 'none'`), retirada de `<meta CSP>`, `<base>`, `<iframe>`, `<object>`, `<embed>`, `<script src=...>`, y guardia runtime contra `__TAURI__`, `fetch`, `XHR` y `WebSocket`.
  - `src/app/**` y `src/styles/**` intactos; compatibilidad IPC preservada.
- **Hallazgos:** 0 graves, 0 moderados.
- **Verificación tras integrar en `sesion/transformacion-h4`:**
  - CI de la PR #157 (`9b6184a`): **3/3 verde**.
  - `pnpm build`: **OK**.
  - `pnpm test`: **179/181 OK** (incluye las 2 nuevas pruebas de Studio; 1 omitida real browser, 1 fallo ambiental `python3`).
  - `cargo test --locked`: **567 passed, 0 failed, 22 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.
- **Bloqueante real abierto:** la captura aportada por H4.8 es de navegador con `mock.ts` (no cuenta como prueba nativa); queda abierta la comprobación de preview en WebView2/WKWebView nativo. Avisada H4.10 para repetir v7 → v8 + extracción de BLOBs y restauración.

### 3.10 Completado atómico de perfiles v8 intermedios (`db.rs`, `integrations/migrations.rs`)
- **Hallazgo grave detectado en captura nativa de H4.9 (`killswitch-dark.png`):** al parar el kill-switch global sobre un perfil creado previamente en una revisión temprana de H4 (`90ace13`, con `user_version = 8`), `sandbox` y `dokploy` fallaron con `no such table: sandbox_ownership` y `no such column: terminal_detected_at`.
- **Causa confirmada:** `db::open` solo ejecutaba `integrations::migrations::run` cuando `version < SCHEMA_VERSION` (8). Cualquier perfil ya en `user_version = 8` quedaba a medias en silencio al integrar módulos H4 posteriores.
- **Corrección:** añadida marca `db.h4_schema_rev` (`H4_SCHEMA_REV`) en `integrations/migrations.rs` y detección `needs_h4_completion` en `db::open`. Si un perfil tiene `user_version == 8` sin la marca actual, `db::open` realiza copia previa `.pre-v8-*.sqlite3`, ejecuta `integrations::migrations::run(&tx)` + `mark_h4_complete(&tx)` + `check_integrity(&tx)` en una única transacción atómica y no crea copias adicionales al reabrir.
- **Prueba de regresión:** `db::schema_tests::h4_intermediate_v8_database_is_completed_atomically_with_backup_and_passes_kill_switch` verifica la copia previa, la creación de `sandbox_ownership` y `dokploy_deployments.terminal_detected_at`, `revoke_and_stop` exitoso en todas las integraciones registradas e idempotencia al reabrir (10/10 `schema_tests`, 5/5 `migracion_v8_tests`, `clippy -D warnings` 0 avisos).

### 3.11 Revalidación v7 → v8 con Studio — PR #161 (`c5ca4c9`)
- **Auditada entera:** solo cambia `migracion_v8_tests.rs` y su documentación. Todas las pruebas usan perfiles temporales. Es compatible con `db.h4_schema_rev`: la marca se excluye de la huella de ajustes porque solo existe en v8. 0 hallazgos.
- **Verificación:** CI de la PR 3/3 verde. `pnpm build` OK; `cargo test --locked` **577 correctas, 0 fallos, 23 ignoradas**; clippy sin avisos; `pnpm test` 180 correctas, 0 fallos y 1 omitida. Desde aquí, `python3` está disponible y desaparece el fallo ambiental anterior.

### 3.12 Copias `.pre-v8-*.sqlite3`: permisos y retención
- **Contenido:** copia completa del perfil anterior, **sin tokens** de Dokploy ni Cloudflare. Al arrancar pasan al llavero y la copia se limpia; si algo falla, queda intacta y se reintenta.
- **Permisos:** solo el usuario en macOS y Linux; usuario, `SYSTEM` y Administradores en Windows, sin herencia.
- **Retención:** Filigranas nunca las borra. El usuario puede eliminarlas cuando haya comprobado en v8 sus proyectos, tareas, Brain y capturas de Studio y no necesite volver a la versión anterior. Sin la copia no se puede volver a v7.
- **Rotación y restauración:** pasos en `h4/ENSAYOS.md`.

### 3.13 Remote — PR #151 (`58004bd`)
- **Auditada en `6cd1182` (0 hallazgos graves).** Revisado lo posterior: solo resuelve `Cargo.toml` con la base y actualiza la documentación.
- **Corregido al integrar:**
  1. **[Moderado]** `H4_SCHEMA_REV` no incluía Remote: los perfiles v8 ya abiertos se habrían quedado sin `remote_hosts` ni `client_key`. La prueba de perfiles intermedios parte ahora de la marca anterior y lo cubre (`34a2fb6`).
  2. **[Moderado]** Si la parada global llegaba mientras el llavero respondía durante el arranque, `resume` podía abrir el servidor después. Ahora vuelve a comprobar la dirección guardada (`1d15701`; sin prueba automática, depende de `AppHandle`).
- **Parada global: cubierto.** Cierra el servidor y las conexiones, suelta los leases, anula las órdenes en cola y borra la dirección guardada. No desempareja equipos, no cierra los terminales del host ni las conexiones salientes a otros equipos: son acciones de la persona y Jev no tiene ninguna operación remota.
- **Verificación:** CI de la PR 3/3 verde. `pnpm build` OK; `cargo test --locked` **590 correctas, 0 fallos, 24 ignoradas**; clippy sin avisos; `pnpm test` 180 correctas, 0 fallos y 1 omitida.
### 3.14 Interfaz de control — PR #159 (`b7064c0`)
- **Auditada en `df87cb4` (0 hallazgos graves).** Lo posterior es solo la fusión de la base, sin cambios propios. Los defectos iniciales (aprobar sin destino ni plan, y parada en verde sin integraciones) están corregidos en la interfaz y en el backend (3.8).
- **Verificación:** CI de la PR 3/3 verde. `pnpm build` OK; `cargo test --locked` **590 correctas, 0 fallos, 24 ignoradas**; clippy sin avisos; `pnpm test` 188 correctas, 0 fallos y 1 omitida.
### 3.15 Recorrido conjunto y app nativa integrada (8 de diciembre de 2026, Windows 11)
App nativa de desarrollo con perfil nuevo `com.filigranas.ide.h4final`, puerto 1461 y la autoactualización de CLI apagada antes del primer arranque. Sin `mock.ts` ni datos reales. Perfil, credencial y microVM de ensayo borrados al terminar.

| Comprobación | Tipo | Resultado |
|---|---|---|
| Receta completa: aislar → implementar → QA → CI → staging → DNS con aprobación → verificar | **Simulado** (SQLite real, destinos falsos) | Correcta; un commit nuevo invalida lo anterior |
| Llavero de Windows, GitHub en solo lectura, Browser QA contra `example.com` | **Real** | Correctas |
| microVM `sbx` aislada y microVM Claude (red, `claude --version`, diff de vuelta) | **Real, sin modelo** | Correctas |
| Estado de las seis integraciones por IPC | **Real** | `sandbox` y `github` listas; `remote`, `browser_qa`, `dokploy` y `cloudflare` sin configurar; todos los gates cerrados |
| «Parar todo» desde la interfaz con una microVM Claude en marcha (con `sleep` como trabajo, no un agente) y Remote escuchando en loopback | **Real, sin modelo** | 6 de 6 confirmadas; microVM detenida, proceso interior terminado (143) y puerto cerrado. Repetida por IPC: 619 ms |
| Recuperar el trabajo tras la parada | **Real, sin modelo** | Fallaba; corregido y repetido (abajo) |
| Diseño PNG de 211 KB en Studio | **Real** | Guardado y leído por IPC. La interfaz lista la pantalla, pero **no muestra la imagen ni la vista previa** |
| Vista previa HTML hostil en WebView2 | **Real** (iframe montado por guion con la política de Studio) | Red, almacenamiento, ventana principal e IPC bloqueados |
| Copia `.pre-v8-*` creada en ese arranque | **Real** | ACL solo para el usuario, `SYSTEM` y Administradores |

- **[Moderado, corregido] Trabajo atrapado tras una parada global:** la revocación es permanente y la exportación rechazaba siempre, así que los cambios del agente quedaban en la microVM. Ahora la persona puede exportarlos cuando levanta la pausa y confirma la parada con `sandbox_stop`. La exportación automática y la ejecución siguen bloqueadas. Regresión: `work_left_in_a_stopped_sandbox_is_exportable_only_by_a_person_after_the_pause`.
- **[Riesgo residual] El puente de Tauri existe dentro de la vista previa:** Tauri lo inyecta en todos los marcos y la guardia de Studio no puede retirarlo. Un documento hostil llega a leer la clave de invocación, pero en WebView2 no consigue ejecutar nada: se rechaza el origen opaco y el canal nativo no acepta mensajes del iframe. El mismo mensaje enviado desde la ventana principal sí se ejecuta (control positivo). **Hay que repetir esta sonda en WKWebView antes de montar la vista previa en la interfaz**: allí el canal nativo funciona de otra forma.
- **Detalles de interfaz:** ver 3.16.
- **Verificación final:** `pnpm build` OK; `cargo test --locked` **591 correctas, 0 fallos, 24 ignoradas**; clippy sin avisos; `pnpm test` 188 correctas, 0 fallos y 1 omitida.
- **Capturas (fuera de Git):** `h4-final-parada-nativa.png` y `h4-final-studio-nativo.png` en `%LOCALAPPDATA%/Filigranas-H4-evidence`.

### 3.16 Incorporación de `main` con Contraluz VI (8 de diciembre de 2026, Windows 11)
Merge normal de `fe9a2a8` (#148) en `85eee80`, sin conflictos ni rebase.

- **[Grave, corregido] «Pausar automatizaciones» no pausaba nada:** el botón de la consola y los dos de Ajustes solo cambiaban una variable de la interfaz. Ahora usan la parada global real; reanudar pide confirmación en el panel.
- **[Moderado, corregido] «Nada te espera» con una aprobación pendiente:** Inicio, la barra inferior y Pulso cuentan ahora las aprobaciones y los efectos inciertos del proyecto activo, con un botón «Revisar». Regresión en `tests/controlUi.test.ts`.
- **Suite en `4512e2b`** (después solo hay documentación): `pnpm build` OK; `cargo test --locked` **591 correctas, 0 fallos, 24 ignoradas**; clippy sin avisos; `pnpm test` 189 correctas, 0 fallos y 1 omitida.

| App nativa, perfil nuevo y aislado | Resultado |
|---|---|
| Inicio sin nada pendiente | «Nada te espera» |
| Aprobación DNS pendiente (**fila de ensayo insertada en la base aislada**) | «1 intervención» e Inicio la muestra; «Revisar» abre Aprobaciones y bloquea el plan incompleto |
| «Pausar automatizaciones» en Ajustes | `globalPaused` pasa a verdadero en el backend |
| «Parar todo» con una microVM Claude creada (sin modelo) y Remote en loopback | 6 de 6 confirmadas; microVM detenida y servidor cerrado |
| Studio, Actividad y Ajustes | Abren correctamente |

Perfil, credencial y microVM borrados. Capturas fuera de Git, en `%LOCALAPPDATA%/Filigranas-H4-evidence`: `h4-main-parada-nativa.png` y `h4-main-studio-nativo.png`.

**Interfaz pendiente de H4, asignada al agente de interfaz** (contratos en `h4/CONTRATOS_UI.md`). El backend existe, pero ninguna pantalla lo usa:
- **Studio:** solo lista nombres y URL. Faltan importar y ver imágenes, revisiones y artefactos. La sonda de macOS ya pasó (3.17): la vista previa HTML puede montarse.
- **Remote:** Ajustes solo muestra si el servidor está activo. Faltan arrancar y parar, invitar, emparejar, ver dispositivos, dar permisos por proyecto y revocar.
- **Dokploy y Cloudflare:** no hay dónde introducir la conexión ni el token. Mientras tanto, los ensayos usan la utilidad de 3.17.
- **Sandboxes:** solo «Comprobar entorno». Faltan crear, detener, exportar los cambios y eliminar; tras una parada, recuperar el trabajo solo es posible por IPC.
- **Barra inferior:** los avisos cubren solo el proyecto activo.
- **Informe de parada:** Remote muestra 0 trabajos aunque cierre el servidor.

### 3.17 Cierre autónomo: credenciales, macOS y ensayos preparados (8 de diciembre de 2026)
- **Credenciales en copias (`integrations/legacy_credentials.rs`):** comprobado con datos sintéticos, sin restos de tokens en ningún archivo del perfil. La copia limpia se abrió de nuevo con el código de `main` v7 y los datos intactos. Ninguna versión publicada guardó esos tokens en SQLite. El perfil real no se ha tocado.
- **Utilidad de ensayo (`scripts/h4/ensayo.mjs`):** tokens ocultos directos al llavero, perfil aislado y borrado. Probada en Windows con tokens sintéticos.
- **Remote:** guion para dos equipos, probado en Windows por loopback (p95 de 2 ms, recuperación de 109 a 115 ms). **No certifica LAN.**
- **Preparados sin ejecutar:** recorrido completo y turno real en `sbx`.
- **[Hallazgo] La receta `entrega_integrada` no puede ejecutarse hoy con destinos reales:** exige las puertas de Jev abiertas y un turno de agente completado. El guion usa los comandos que lanzaría una persona; la receta sigue probada solo con destinos simulados.
- **Suite de este lote (Windows 11):** `pnpm build` OK; `cargo test --locked` **590 correctas, 0 fallos, 27 ignoradas**; clippy sin avisos, también con `cert-tool`; `pnpm test` 189 correctas, 0 fallos y 1 omitida.
- **CI de `a3a5176`:** macOS y dependencias en verde; Windows falló porque PowerShell tardó más de 10 s en una prueba de `containers.rs`. Ese plazo pasa a 60 s.
- **macOS (runner `macos-15` de GitHub, no un Mac de usuario ni una LAN):** superados en `22f5236` la sonda de Studio en WKWebView (aislada, con control positivo y sin ejecutar IPC), el llavero en uno temporal, Remote por loopback, los permisos de archivo y la migración. La entrada oculta de tokens se comprueba en el mismo paso de la CI.

---

## 4. Incidencia de cierre por nombre (`filigranas_lib-7b18a52e070dd859.exe`, ~00:50)

Consulta realizada a todas las sesiones H4.1–H4.6 sobre si el cierre por nombre de H4.0 interrumpió pruebas:

| Sesión | Respuesta | Pruebas a repetir por H4.7 |
|---|---|---|
| H4.1 Sandboxes | Cortó una ejecución de `cargo test --locked` a las 00:50, pero repitió la suite completa dos veces desde cero (PR #154 514/514 y PR #160 520/520 + `real_sbx_claude_policy_and_diff_lifecycle`). | Ya repetida entera al integrar #154 (535/535) y se repetirá al integrar #160 |
| H4.2 Remote | No le cortó ninguna prueba (suite 501/501 y luego 515/515 terminaron con código 0). | Ninguna por esta incidencia (suite completa al integrar) |
| H4.3 Browser QA | No queda ninguna prueba cortada (repitió toda la suite desde cero: 509/509 + `real_public_https_browser` + 3/3 `browserQaRuntime.test.ts`). | Ninguna por esta incidencia (suite completa al integrar) |
| H4.4 GitHub y CI | No le cortó ninguna prueba (`delivery::` 47/47 y `--lib` 500/500 terminaron con código 0). | Ninguna por esta incidencia (suite completa al integrar) |
| H4.5 Dokploy | No le cortó ninguna prueba (estaba ejecutando `cargo clippy`; después `dokploy::tests` 13/13 e `integrations::` 17/17 en verde). | Ninguna por esta incidencia (suite completa al integrar) |
| H4.6 Cloudflare | A las 00:50 estaba editando `cloudflare.rs` y se cortó por cuota; repetirá toda su suite desde cero antes de abrir PR. | Suite completa al integrar |

---

## 5. Estado de verificación (Separación estricta)

### Implementado en `sesion/transformacion-h4`
- Base común `integrations/` (`ExternalCapability`, `http`, `secrets`, `migrations`, `operations`), receta `entrega_integrada`, kill-switch global sobre integraciones, bloqueo `sandbox_requerido` en host, comandos IPC `integrations_*`.
- **Dokploy (`DP-01..05`):** cliente HTTP común sin `system_curl`, llavero OS + migración de tokens heredados, gestión de instancias/descubrimiento/variables secretas, despliegue idempotente con reconciliación `uncertain`, rollback oficial, contrato de ingress para Cloudflare y `DokployCapability` registrada en `integrations::registry`.
- **GitHub y CI (`GH-01`, `CI-01..03`, `HALL-139`, `HALL-144`, `HALL-170`, `HALL-183`):** subsistema consolidado `delivery/`, cliente API con rate-limit/cooldown, reconciliación en creación/merge de PR, clasificación determinista de CI, retención y puerta SARIF ligada al SHA, `GithubCapability` registrada en `integrations::registry`.
- **Docker Sandboxes (`SB-01..06`, `HALL-083`, `HALL-141`, `HALL-146`):** `containers.rs` asíncrono con timeout 30 s, 2 MiB y Job Object/grupo de procesos; `sandbox.rs` sobre `sbx` v0.55.0 sin montajes ni fallback, diario `sandbox_ownership`, exportación/importación Git con SHA-256, política `deny-all` TCP/UDP y `SandboxCapability` registrada.
- **Cloudflare (`CF-01..04`, `HALL-138`, `HALL-161`, `HALL-183`):** cliente HTTP común sin `system_curl`, llavero OS por `connection_id`, planes DNS A/AAAA/CNAME con escritor único, protección de registros críticos, lectura posterior de confirmación, coordinación Dokploy → Cloudflare y `CloudflareCapability` registrada.
- **Browser QA (`QA-01..06`, `HALL-093`, `HALL-146`, `HALL-163`):** motor aislado en proceso/perfil efímero sobre pipe heredado (sin `on_document_title_changed`), proxy anti-SSRF con `pinned_addresses` y TLS extremo a extremo, evidencias en disco ligadas al SHA, cursor guante 56 px con contraste dual y `BrowserQaCapability` registrada.
- **Studio (`ST-01..03`, `HALL-143`, `HALL-158`, `ADR-T06`):** subsistema unificado `studio/`, almacén en disco direccionado por SHA-256 (`0o600`, `sync_all`, verificación antes de vaciar BLOBs), vista previa HTML/SVG aislada (origen opaco, CSP `default-src 'none'; connect-src 'none'`, sin red/archivos/IPC).

### Probado con mocks, loopback o SQLite local
- Base común #152: pruebas unitarias de `http` (loopback), `secrets` (en memoria), `operations` (SQLite real + destinos simulados), migración v7 → v8.
- Dokploy #149: 14 pruebas unitarias (incluye regresión 408/5xx → `uncertain` y estado ya resuelto en `execute`) con SQLite real y servidor HTTP loopback.
- GitHub y CI #150: 47 pruebas unitarias en `delivery::`.
- Docker Sandboxes #154: 13 pruebas herméticas de `sandbox::tests` + 8 de `containers::tests`.
- Cloudflare #155: 14 pruebas unitarias (incluye recorrido conjunto Dokploy → Cloudflare → verificación DoH/HTTPS → rollback y reconciliación `uncertain`).
- Browser QA #156: pruebas unitarias de `qa_policy` y `qa_runtime` + `qaCursor`.
- Certificación v8 #158: suite `migracion_v8_tests` + pruebas de `backup_database_snapshot` y `migrate_legacy_tokens`.
- Studio #157: pruebas de almacén SHA-256, extracción reanudable y preview aislada Rust/TS (suite completa `cargo test --locked`: 567 passed, 0 failed, 22 ignored; `pnpm test`: 179/181).

### Comprobado en infraestructura real
- Llavero de Windows (H4.0): prueba `real_os_vault_roundtrip` con elemento desechable de 1280 caracteres.
- GitHub API solo lectura (H4.4): `api.github.com/rate_limit` vía `integrations::http` y diagnóstico real de PR #147 (`MERGED`) y PR #148 (`OPEN`) en `bilalgates/filigranas-ide`.
- Browser QA real (H4.3): `real_public_https_browser` contra `https://example.com` con IP fijada (`104.20.23.154`, TLS 1.3 `secure`, mutación bloqueada `qa_public_https_read_only`) y `browserQaRuntime.test.ts` (3/3 real).
- Docker Sandboxes, parada global con trabajo activo y vista previa en WebView2: ver 3.15.
- Remote (H4.2): dos Filigranas reales por loopback en Windows, p95 de 16 ms y revocación en 128 ms.
- **Turno real con modelo dentro de `sbx`, y su parada en marcha: no ejecutado por decisión del usuario (sin gasto).** Ni superado ni pendiente de autorización. El gate que dependa de él sigue sin declararse. Costes y alternativas gratuitas: `h4/CERTIFICACION_REAL.md`, sección 1.
- **Pendiente para `G-H4`: accesos y autorizaciones (lista única).** Nada de pago y nada en producción.

| Qué falta | Quién | Para qué |
|---|---|---|
| Servidor Dokploy de staging que ya exista y token restringido | Bilal (#153) | `T67`–`T74` y Browser QA sobre staging (`T84`–`T92`) |
| Dominio existente sin uso y token de Cloudflare limitado a esa zona | Usuario | `T93`–`T99`, después de #153 |
| Un Mac en la misma red que el Windows y permiso para abrir el puerto 47615 | Usuario | Remote en LAN (`T56`–`T66`) |
| Un Mac con `sbx` ya instalado, o permiso para instalarlo | Usuario | Sandboxes en macOS |
| Repositorio de ensayo con CI y una PR abierta | Usuario o Bilal | Recorrido completo, después de Dokploy y Cloudflare |
| Pantallas de Dokploy, Cloudflare, Remote, sandboxes y Studio | Agente de interfaz | Uso normal sin terminal y pruebas manuales de Remote |
| Decidir cómo se certifica la receta `entrega_integrada` | Usuario | Exige abrir las puertas de Jev y un turno de agente |

El turno real en `sbx` no está en la lista: el usuario decidió no gastar.
