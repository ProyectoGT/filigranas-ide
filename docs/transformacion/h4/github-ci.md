# Evidencias H4.4 · GitHub y CI (`delivery`)

- **Sesión:** H4.4 (`sesion/h4-github-ci`)
- **Base integrada:** `origin/sesion/transformacion-h4 @ 6cd3831`
- **Hallazgos cubiertos:** `HALL-139`, `HALL-144`, `HALL-170`, `HALL-183`
- **Requisitos cubiertos:** `GH-01`, `CI-01`, `CI-02`, `CI-03`, `ADR-T05`, `AU-04`, `AU-05`

## 1. Implementado

### Consolidación del subsistema `delivery` (`HALL-139`, `HALL-170`)
- Se agruparon mediante `git mv` los 8 módulos existentes en `src-tauri/src/delivery/` sin reescribir su lógica ni alterar ningún nombre de comando IPC:
  - `src-tauri/src/delivery/github.rs`
  - `src-tauri/src/delivery/github_login.rs`
  - `src-tauri/src/delivery/github_pr.rs`
  - `src-tauri/src/delivery/pr.rs`
  - `src-tauri/src/delivery/larry.rs`
  - `src-tauri/src/delivery/delivery_auto.rs`
  - `src-tauri/src/delivery/post_merge.rs`
  - `src-tauri/src/delivery/health.rs`
- `src-tauri/src/lib.rs` expone `mod delivery;` y reexporta los 8 módulos (`pub(crate) use delivery::{...}`) para mantener compatibilidad total con el resto del crate y el registro de comandos Tauri.

### Cliente API de GitHub, rate-limit y reconciliación (`HALL-139`, `HALL-183`, `GH-01`)
- `src-tauri/src/delivery/api.rs`:
  - Cliente REST seguro sobre `crate::integrations::http` (`reqwest` + `rustls`, anti-SSRF con host fijado a `api.github.com`, TLS estricto, sin redirecciones y respuesta acotada) y resolución de credencial vía `integrations::secrets::read("github", "default")` con respaldo a `gh auth token` fuera de `cargo test`.
  - Clasificación explícita de errores (`ApiErrorKind`: `RateLimited` primario y secundario con `retry_after_secs`/`reset_at`, `AuthRequired`, `PermissionDenied`, `NotFound`, `ValidationOrConflict`, `ServerError`, `NetworkOrTimeout`, `CliUnavailable`) sin filtrar tokens en mensajes.
  - Ventana de backoff/cooldown (`check_cooldown`, `record_rate_limit`, `record_rate_limit_headers`) para impedir bucles de consulta ante `HTTP 429` o `x-ratelimit-remaining: 0`.
- `src-tauri/src/delivery/github_pr.rs` y `src-tauri/src/delivery/pr.rs`:
  - `create_pr_with_reconcile`: consulta si ya existe una PR abierta para `(branch, base)` antes de crear y, ante un error incierto en `gh pr create`, consulta GitHub para reconciliar en lugar de duplicar la PR.
  - `merge_pr_with_reconcile`: valida `state == OPEN`, `!isDraft`, `headRefOid` y `baseRefName`, reconcilia de forma idempotente si ya está `MERGED` sobre el SHA aprobado y consulta el estado remoto tras cualquier error incierto en `PUT /merge`.
  - Las aprobaciones SHA-bound (`state.approvals.prepare/consume`) siguen siendo obligatorias para publicar y fusionar.

### Diagnóstico de GitHub Actions / CI y auto-fix acotado (`CI-01`, `CI-02`, `CI-03`)
- `src-tauri/src/delivery/ci.rs`:
  - Clasificador determinista `CiFailureClass`: distingue `CodeOrTest`, `InfrastructureTransient`, `Timeout`, `Cancelled`, `ConfigOrCredentials`, `SecurityOrPolicy`, `InProgress` y `Passing`.
  - `diagnose_pr_snapshot` y `fetch_pr_ci_diagnosis`: exigen PR `OPEN` y `headRefOid` vigente; nunca habilitan `autofix_eligible` ante checks en curso, cancelados, fallos de seguridad/credenciales o fallos transitorios de infraestructura (para los que recomienda rerun autorizado).
  - `mark_stale_attempts`: invalida intentos activos de SHAs antiguos al avanzar `HEAD`.
- `src-tauri/src/delivery/delivery_auto.rs`:
  - `delivery_request_autofix` valida el estado real `OPEN` de la PR, usa `api::gh_checked`, nunca confunde un error de API con un fallo de CI (cancela la reserva `automation` si GitHub no responde), marca intentos obsoletos de SHAs previos y aplica `ci::diagnose_pr_snapshot` antes de delegar al PM.
  - Mantiene las reservas atómicas de `automation` (`AU-04`, `AU-05`, kill-switch global y tope duro de 3 reparaciones por incidente sin rearmar al cambiar `headSha`).

### Retención SARIF y puerta de entrega ligada al SHA (`HALL-144`)
- `src-tauri/src/delivery/health.rs`:
  - Política de retención `enforce_retention` aplicada en `save()`: conserva hasta 100 ejecuciones recientes por ámbito y 90 días de histórico, preservando siempre la última ejecución de cada herramienta (invariante `F11`) y purgando resoluciones huérfanas de `health_resolution`.
  - `gate_summary(conn, project, session, head_sha)`: evalúa únicamente las ejecuciones cuyo `revision == head_sha` (contabilizando revisiones previas como `stale_runs`) y bloquea la puerta cuando existen hallazgos SARIF abiertos de severidad `error`.
- Conectada a `pr::pr_draft`, `pr::pr_review_merge`, `github_pr::pr_review_merge_number` y `github_pr::pr_merge_number`.

### Contrato `ExternalCapability` (`ADR-T05`)
- `src-tauri/src/delivery/capability.rs` implementa `ExternalCapability` (`id = "github"`, `CAPABILITY`) y se registra en `src-tauri/src/integrations/mod.rs`.
- Operaciones declaradas: `github.ci`, `github.health.gate`, `github.pr.list`, `github.pr.detail`, `github.pr.create`, `github.pr.merge`, `github.ci.rerun`, `github.ci.autofix`.
- `revoke_and_stop` es idempotente: revoca el proveedor `github` en `automation`, cancela `pr_autofix_attempts` activos, cuenta `github_publications` pendientes como `uncertain` y detiene cualquier `GithubLogin` en curso sin borrar credenciales ni mutar GitHub.
- `execute` respeta la regla de reserva única: nunca crea una segunda reserva en `automation` cuando es invocado por el dispatcher.

## 2. Probado automáticamente

Ejecutado con `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_PROFILE_TEST_DEBUG=0`, `CARGO_INCREMENTAL=0`, `CARGO_BUILD_JOBS=2`:

- `cargo test --manifest-path src-tauri/Cargo.toml --lib delivery::`: **47 passed, 0 failed, 3 ignored** (0 avisos).
  - `delivery::api::tests` (3/3): rate-limit primario/secundario + cooldown, clasificación definitiva vs incierta sin fuga de tokens, cabeceras HTTP directas `x-ratelimit-remaining`/`retry-after`.
  - `delivery::ci::tests` (2/2): clasificación de código/infra/seguridad/config/cancelado/en curso/PR cerrada e invalidación `stale` al cambiar SHA.
  - `delivery::github_pr::tests` (6/6): reconciliación tras error incierto en `create_pr_with_reconcile` y `merge_pr_with_reconcile` (idempotencia sin duplicación).
  - `delivery::health::tests` (7/7): puerta SARIF bloqueando errores abiertos del SHA vigente, desbloqueo tras `resolved`, aislamiento de SHAs antiguos y retención SQLite + limpieza de resoluciones huérfanas.
  - `delivery::capability::tests` (2/2): registro en `integrations::registry`, `revoke_and_stop` idempotente y `execute("github.health.gate")` sin doble reserva.
  - Suites existentes conservadas en verde: `delivery_auto` (4/4), `github_login` (4/4), `larry` (4/4), `post_merge` (7/7), `pr` (8/8).
- Suite completa `cargo test --manifest-path src-tauri/Cargo.toml --lib`: **500 passed, 0 failed, 19 ignored**.

## 3. Comprobado en infraestructura real

Ejecutado en modo solo lectura contra `api.github.com` y el repositorio real `bilalgates/filigranas-ide` usando la sesión activa de `gh` (`morent1`), sin ninguna escritura de prueba en GitHub:

- `cargo test --manifest-path src-tauri/Cargo.toml --lib delivery::capability::tests::real_github_read_only_verification -- --ignored --nocapture`: **1 passed, 0 failed**
  - `REPO_SLUG: bilalgates/filigranas-ide`
  - `RATE_LIMIT_HTTP` vía `integrations::http` (`GET https://api.github.com/rate_limit`): `remaining=4906/5000`, `used=94`, `reset=1796687425`.
  - `PR #147`: `state=MERGED`, `head=b7c8c0b`, `overall=closed_or_merged`, `autofix_eligible=false`, `checks=3`.
  - `PR #148`: `state=OPEN`, `head=3e7a32d`, `overall=in_progress`, `autofix_eligible=false`, `checks=3`.

## 4. Bloqueantes y pendientes

- **Validador común de `action_id` (H4.0):** pendiente de publicación por H4.0; cuando esté en `origin/sesion/transformacion-h4`, `delivery::capability::execute` validará el `action_id` recibido del dispatcher.
- **Pruebas reales de escritura/merge en GitHub:** no ejecutadas por política de seguridad (no escribir en GitHub más allá de la propia rama/PR; las mutaciones y reconciliaciones inciertas están cubiertas por pruebas automatizadas deterministas).
- **Superficie UI (`src/app/**`, `src/styles/**`):** sin tocar por coordinación con Contraluz VI (PR #148).
