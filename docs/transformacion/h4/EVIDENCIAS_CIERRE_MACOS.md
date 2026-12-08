# Evidencias de cierre local H3/H4 en macOS (`arm64`)

- **Fecha:** 2026-12-08
- **Rama / base:** `sesion/cierre-h3-h4` sobre `origin/main @ b199d39`
- **Coste incurrido:** 0 € (sin modelos de pago, sin VPS, sin dominio de pago)
- **Estado de gates:** `G-OA3` y `G-H4` **NO declarados** (pendientes de recursos externos listados al final)

## 1. Evidencias reales superadas

| Prueba / Área | Resultado | Evidencia |
|---|---|---|
| `cargo test --locked --lib` | **PASS** | 609 passed, 0 failed, 32 ignored (88,25 s) |
| `CERT-VAULT-01` (`real_os_vault_roundtrip`) | **PASS** | `VAULT_ROUNDTRIP save=true replace=true delete=true` (macOS Keychain, 0,04 s) |
| `jev::credential::tests::real_keychain_roundtrip` | **PASS** | `KEYCHAIN_ROUNDTRIP fresh_absent=true save=true replace=true delete=true personal_key_untouched=true` |
| `ensayo.mjs probar-tokens` | **PASS** | `HIDDEN_INPUT ok os=macos` en perfil aislado `com.filigranas.ide.cert` + limpieza completa |
| `ensayo.mjs sonda` (Studio WKWebView) | **PASS** | `ok: true`, `controlPositivo: true`, `ipcEjecutado: false`, almacenamiento/red/padre/imagen bloqueados |
| `FILIGRANAS_REAL_BROWSER_QA=1` (`tests/browserQaRuntime.test.ts`) | **PASS** | 3/3 PASS en Chromium real (4,5 s, `forbiddenHits: 0`, aislamiento de cookies, PNG claro/oscuro + SHA-256) |
| `studio::design::tests::captures_real_local_page_at_the_requested_size` | **PASS** | Captura real verificada |
| `CERT-SBX-01` (`real_sbx_isolation_lifecycle`) | **PASS** | `sbx v0.55.2`, microVM real `7.0.14-sailor.8-arm64-16k`, `ISOLATION_POLICY=verified`, `EGRESS=denied`, `STOP/RESUME/REMOVE` |
| `CERT-SBX-02` (`real_sbx_claude_policy_and_diff_lifecycle`) | **PASS** | `sbx v0.55.2` (**0 cuota API**), `CLAUDE_ISOLATION_POLICY=verified`, bloqueo egresos, diff exportado `263 bytes`, borrado verificado |
| `sandbox::tests::certified_sbx_version_*` | **PASS** | Acepta parches `v0.55.x` y falla cerrado ante versiones/sufijos no certificados (`ad4c246`) |
| `CERT-GH-01` (`ProyectoGT/filigranas-h4-ensayo-ci`) | **PASS** | Repo público desechable creado, protección de rama `main` (`ci-check`), PR #1 fallo reproducible con `FAIL_CI` (`FAIL` 10 s) y recuperación retirándolo (`PASS` 4 s, run `48129519164`) |
| `migracion_v8_tests` + `legacy_credentials` | **PASS** | 7/7 PASS + inspección solo lectura de `filigranas.db` y copias `pre-v2/v3/v6` (`chmod 600`, 0 filas en tablas `dokploy_*`/`cloudflare_*`) |

## 2. Bloqueos reales documentados (no simulados)

1. **Dokploy en VM Lima local (`dokploy-staging`):** bloqueado por espacio en disco del host (**2,8 GiB libres** en `/`; la conversión de la imagen Ubuntu LTS de Lima falló con `no space left on device` al superar el espacio disponible; VM y caché de Lima eliminadas para recuperar el espacio). Además, `CERT-E2E-01` requiere HTTPS público válido.
2. **Cloudflare (`T93`–`T99`) y `CERT-E2E-01`:** requieren dominio existente en plan Free y token *Zone-scoped*.
3. **Remote Mac + Windows (`T56`–`T66`):** requiere ThinkPad Windows 11 en la misma LAN privada.
4. **H3 Operativo (`G-OA3`):** listo para acumular ≥ 50 encargos genuinos en 2 proyectos siguiendo `docs/transformacion/H3_GUIA_OPERATIVA_SOMBRA.md` (Jev sigue en `off` por defecto).
