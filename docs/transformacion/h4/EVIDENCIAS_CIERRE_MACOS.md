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

## 2. Infraestructura local preparada y bloqueos reales documentados

1. **Almacenamiento recuperado:** eliminados 4 worktrees obsoletos ya fusionados en `origin/main` (`contraluz6-recovery`, `filigranas-next-final`, `h4-dokploy-staging`, `orquestacion-h3`), pasando de 2,8 GiB a **20 GiB libres** en `/`.
2. **Dokploy staging local (`dokploy-staging` vía Lima):** instalado **Dokploy v0.31.8** + **Traefik v3.8.0** + **Docker 28.5.0** en VM Linux aislada (`ADVERTISE_ADDR=127.0.0.1`, accesible solo en `http://127.0.0.1:3000`). Verificado rechazo `401 Unauthorized` sin token (`T67`) y registro inicial de administrador local. Pendiente: generar API key en `http://127.0.0.1:3000/dashboard/settings/profile` e introducirla vía `node scripts/h4/ensayo.mjs dokploy cert-staging http://127.0.0.1:3000` para completar `T67`–`T74` locales (nota: `CERT-E2E-01` sigue requiriendo HTTPS público).
3. **Cloudflare (`proyectogt.com`):** verificado en solo lectura que delega en Cloudflare (`sandy.ns.cloudflare.com`, `tate.ns.cloudflare.com`) y que **`filigranas-staging.proyectogt.com` está libre** (sin registros A/AAAA/CNAME). Pendiente: introducir token *Zone-scoped* vía `node scripts/h4/ensayo.mjs cloudflare cert-zona`.
4. **Remote Mac + Windows (`T56`–`T66`):** requiere ThinkPad Windows 11 en la misma LAN privada.
5. **H3 Operativo (`G-OA3`):** `filigranas.db` actual en el host sigue en v6 (intacta). Listo para acumular ≥ 50 encargos genuinos en 2 proyectos siguiendo `docs/transformacion/H3_GUIA_OPERATIVA_SOMBRA.md` (Jev sigue en `off` por defecto).
