# Evidencias H4.5 · Dokploy (`sesion/h4-dokploy`)

- **Rama:** `sesion/h4-dokploy` (base `sesion/transformacion-h4 @ 6cd3831`)
- **Requisitos cubiertos:** `DP-01`..`DP-05` (Especificación Workspace V1.3), `ADR-T05`, `AU-04`..`AU-05`, `SEC-01`, `AR-05`
- **Hallazgos trazados:** `HALL-056`, `HALL-138`, `HALL-160`, `HALL-183`

## 1. Implementado

### Transporte HTTP común, llavero OS y cero `system_curl` (`HALL-056`, `HALL-138`, `HALL-183`)
- Eliminado el transporte `system_curl` de `src-tauri/src/dokploy.rs` (0 llamadas en código).
- Todo tráfico HTTP/HTTPS pasa por `crate::integrations::http` (`reqwest` + `rustls`, `Policy::self_hosted()`, DNS fijado contra rebinding, sin proxy, sin redirecciones y respuesta acotada).
- Tokens de instancia y valores de variables secretas almacenados exclusivamente en `crate::integrations::secrets` (llavero del sistema operativo `Filigranas IDE/dokploy/<nombre>`).
- Migración de tokens heredados (`migrate_legacy_tokens`): traslada claves en claro de la tabla SQLite `settings` (`dokploy.api_token`, `dokploy_api_token`, `dokploy.token`, `dokploy.token.*`) al llavero sin pérdida y borra el valor en claro de SQLite.

### Gestión de instancias, descubrimiento y configuración de despliegues (`DP-01`, `DP-02`)
- Tablas H4 aditivas e idempotentes en `dokploy::migrate_h4` (registrada en `src-tauri/src/integrations/migrations.rs` para esquema v8): `dokploy_instances`, `dokploy_env_refs`, `dokploy_deployment_events` y columnas H4 en `dokploy_links` y `dokploy_deployments`.
- Endpoints contrastados con la documentación oficial de Dokploy (`docs.dokploy.com`):
  - `GET /api/settings.getDokployVersion` y `GET /api/project.all` para prueba de conexión, detección de versión/capacidades y descubrimiento de proyectos, entornos, aplicaciones (`application`) y stacks (`compose`).
  - `POST /api/application.deploy` y `POST /api/compose.deploy` con marcador de correlación `filigranas:<deployment_id>:<sha>`.
  - `GET /api/application.one?applicationId=...` / `GET /api/compose.one?composeId=...` y `GET /api/deployment.all?applicationId=...` / `GET /api/deployment.allByCompose?composeId=...`.
  - `POST /api/application.cancelDeployment` (nunca afirma `cancelled` sin confirmación 2xx del proveedor).
  - `POST /api/rollback.rollback` con `rollbackId` real (más fallback compatible para contrato previo).
  - `POST /api/application.saveEnvironment` (`env`, `buildArgs`, `buildSecrets`, `createEnvFile`).

### Variables de entorno y referencias a secretos (`SEC-01`, `DP-01`)
- `dokploy_env_refs` aplica restricción SQLite `CHECK(is_secret = 0 OR plain_value IS NULL)` y `CHECK(is_secret = 1 OR secret_ref IS NULL)`: los valores secretos nunca entran en SQLite.
- Al sincronizar hacia Dokploy (`sync_env_to_dokploy`), los valores se resuelven en memoria desde el llavero justo antes de la petición HTTPS y se redactan en errores, logs y contexto de agentes (`sanitize_dokploy_text`).

### Idempotencia, reconciliación, estado terminal y rollback (`DP-02`..`DP-04`)
- Despliegue idempotente por `(link_id, action, revision_sha, image_digest)` ligado al SHA exacto y a la inmutabilidad del destino (`assert_deployment_target_immutable`).
- Bloqueo estricto ante estado `uncertain` (`dokploy_uncertain_reconciliation_required`): impide cualquier reintento hasta que `reconcile_uncertain_deployment` consulte `deployment.all` / `application.one`.
- Sondeo de estado terminal (`poll_deployment_until_terminal`) con backoff acotado, registro de `detection_latency_ms` (presupuesto `p95 <= 30 s`) y separación entre estado del servicio y estado del despliegue; un fallo transitorio de red no marca el despliegue como `failed`.
- Rollback con listado real de candidatos (`list_rollback_candidates`), aprobación backend separada de un solo uso y prohibición explícita de restaurar bases de datos o volúmenes (`dokploy_db_restore_forbidden`).

### Coordinación con GitHub CI, Browser QA, Cloudflare y Jev (`DP-02`, `DP-05`, `ADR-T05`)
- `DokployCapability` (`CAPABILITY`) registrada en `integrations::registry()` implementando `ExternalCapability` (`health_check`, `capabilities`, `revoke_and_stop`, `execute`, `reconcile`).
- `plan_coordinated_deploy` exige CI verde para el mismo `revision_sha`, exige Browser QA smoke en staging (o justificación `not_applicable`) para promoción a producción, respeta el kill-switch global y revocaciones de `automation`, reserva presupuesto atómico en `automation_actions` y registra eventos en `admission::record_stage_event`.
- Diagnóstico `diagnose_deployment_failure` (`DP-05`) clasifica fallos (`code`, `config`, `migration`, `credentials`, `resources`, `network`, `platform`, `dns_tls`) y bloquea auto-reparación fuera de `code`, entregando contexto sanitizado y libre de secretos.
- Contrato de solo lectura para H4.6 (Cloudflare): `pub(crate) fn read_verified_deployment_for_domain` + `VerifiedDeploymentOrigin` verificando `status == "verified"`, proyecto, inmutabilidad del destino, `health_checked_at` de esa revisión y `target_host` de ingress real (excluyendo el host del panel/API de Dokploy).
- Comandos IPC expuestos en `src-tauri/src/lib.rs`, `src/ipc.ts` y `src/mock.ts` sin tocar `src/app/**` ni `src/styles/**`.

## 2. Probado automáticamente

Todas las pruebas automáticas se ejecutaron en la rama local `sesion/h4-dokploy` (con servidor HTTP loopback `TcpListener` local simulado para los contratos de red y almacén de secretos en memoria de `integrations::secrets` en `#[cfg(test)]`):

- `cargo test --manifest-path src-tauri/Cargo.toml --lib dokploy::tests`: **13 passed, 0 failed, 0 warnings**
  - `h0_rejects_ssrf_plaintext_remote_http_flag_injection_and_bad_app_id`
  - `enforces_production_gate_and_forbids_automatic_db_restore_on_rollback`
  - `mutating_dokploy_target_invalidates_approval_plan_execution_and_verification`
  - `real_http_deploy_stays_running_until_status_and_sha_verified`
  - `migrates_legacy_tokens_to_keyring_and_deletes_plaintext_from_sqlite`
  - `env_secret_refs_never_reach_sqlite_or_logs_and_sync_to_dokploy`
  - `uncertain_deploy_blocks_retry_until_reconciled_and_polling_meets_sla`
  - `cloudflare_contract_blocks_when_ingress_is_missing_or_only_api_host`
  - `coordinates_with_ci_qa_automation_budget_and_kill_switch`
  - `official_rollback_endpoint_and_failure_diagnosis_work`
  - `instance_connection_and_service_discovery_handle_projects_and_auth_errors`
  - `external_capability_registers_executes_reconciles_and_revokes`
  - `logs_sanitize_secrets_and_cancel_requires_provider_confirmation`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib integrations::`: **6 passed, 0 failed, 1 ignored** (`real_os_vault_roundtrip`)
- Suite completa Rust (`cargo test --manifest-path src-tauri/Cargo.toml --lib`): **498 passed, 0 failed, 18 ignored**
- Frontend (`pnpm build` / `tsc --noEmit` + `vite build`): **OK** (0 errores)

## 3. Comprobado en infraestructura real

- **Ninguna prueba ejecutada todavía contra una instancia Dokploy real.**
- No se declara completada la certificación real de staging (`T67`–`T74`) ni el gate `G-H4`.

## 4. Bloqueantes

1. **Instancia Dokploy de staging y API key:** se solicitaron mediante tarjeta privada (`request_secret`), pero el usuario indicó que no dispone de la configuración/procedimiento en este momento y no está autorizado instalar software ni aprovisionar infraestructura externa sin autorización expresa. Pendiente de disponer de una instancia Dokploy de ensayo confirmada para validar despliegue real, health check real, logs, rollback `rollback.rollback` y sincronización de variables de entorno.
2. **Validador común de `action_id` (H4.0):** `DokployCapability::execute` ya evita doble reserva en `automation` en el camino de Jev/dispatcher; queda pendiente enlazar la llamada al validador común de `action_id` en cuanto H4.0 publique su firma en `sesion/transformacion-h4`.
