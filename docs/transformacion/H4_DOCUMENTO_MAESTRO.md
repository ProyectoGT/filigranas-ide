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
| `HALL-083` | Media | `SB-01..06`, `SEC-01` | Aislamiento OS multiplataforma complementando `sbx` | H4.1 Sandboxes | Pendiente de PR |
| `HALL-093` | Media | `QA-01..06`, `AU-04..05` | Grants `qa_policy` + `automation` + kill-switch en UI | H4.3 Browser QA + H4.9 UI | Pendiente de PR |
| `HALL-139` | Alta | `GH-01`, `CI-01..03` | Unificar `pr.rs` y `github_pr.rs` en `delivery`, rate-limit y reconciliación | H4.4 GitHub y CI | PR #150 en cola de auditoría |
| `HALL-141` | Media | `SB-01..06`, `NF-01` | Subprocesos Docker asíncronos con timeout + Compose en Windows/WSL2 | H4.1 Sandboxes | Pendiente de PR |
| `HALL-143` | Media | `ST-01..03`, `NF-01` | Unificar Studio y sacar PNGs > 64 KiB de SQLite a disco (ADR-T06) | H4.8 Studio | Pendiente de PR |
| `HALL-144` | Baja | `CI-01`, `AR-03` | Conectar `health.rs` (SARIF) con gates de entrega y retención SQLite | H4.4 GitHub y CI | PR #150 en cola de auditoría |
| `HALL-146` | Alta | `SB-01..06`, `QA-01..06`, `SEC-01` | Cerrar asimetrías macOS/Windows en aislamiento OS y Browser QA | H4.1 + H4.3 | Pendiente de PR |
| `HALL-158` | Media | `ST-01..03` | Fusionar los 4 subsistemas fragmentados de Studio | H4.8 Studio | Pendiente de PR |
| `HALL-162` | Crítica | `RM-01..06` | Desacoplar runtime Remote (`RM-04`), mTLS y recorrido Mac–Windows (`RM-06`) | H4.2 Remote | PR #151 (autora investigando fallo Windows) |
| `HALL-163` | Alta | `QA-01..06` | Sustituir `on_document_title_changed` por runtime real Browser QA | H4.3 Browser QA | Pendiente de PR |
| `HALL-170` | Media | `GH-01`, `CI-01..03` | Consolidar 8 módulos GitHub/PR/Entrega en `delivery` | H4.4 GitHub y CI | PR #150 en cola de auditoría |
| `HALL-183` | Media | `SEC-01`, `GH-01` | Eliminar `system_curl` y acoplamiento frágil a `gh` CLI (ADR-T05) | H4.0 + H4.4 + H4.5 + H4.6 | Parcial (base en #152; pendiente integrar #149, #150, Cloudflare) |
| `HALL-187` | Media | `RM-04`, `WS-04`, `WS-05` | Daemon/supervisor local independiente de la ventana | H4.2 Remote | PR #151 (autora investigando fallo Windows) |

Requisitos transversales también cubiertos en H4: `DP-01..05` (Dokploy, `HALL-056`/`HALL-138`/`HALL-160`), `CF-01..04` (Cloudflare, `HALL-138`/`HALL-161`), `AU-04`/`AU-05` (kill-switch y reservas), `ADR-T05` y `ADR-T06`.

---

## 2. Orden de integración, dependencias y estado de PRs

| Orden | Integración / Bloque | Sesión | PR / Rama | SHA auditado | Dependencias | CI de la PR | Estado de auditoría / integración |
|---:|---|---|---|---|---|---|---|
| 0 | Base común, Jev y esquema v8 | H4.0 | #152 (`sesion/transformacion-h4`, borrador) | `90ace13` | `origin/main @ a83bb8a` | `Dependency security` verde; `macos-15` y `windows-2025` en curso | **Auditada (0 hallazgos graves)** |
| 1 | Dokploy (`DP-01..05`) | H4.5 | #149 (`sesion/h4-dokploy`) | `ff5bcb5` | #152 | 3/3 verde (`macos-15`, `windows-2025`, `Dependency security`) | **Integrada** (con 2 ajustes menores de auditoría) |
| 2 | GitHub y CI (`GH-01`, `CI-01..03`) | H4.4 | #150 (`sesion/h4-github-ci`) | `e473470` | #152 | `windows-2025` y `Dependency security` verde; `macos-15` en curso | En cola tras #149 |
| 3 | Remote (`RM-01..05`) | H4.2 | #151 (`sesion/h4-remote`) | `577b2a4` | #152 | 3/3 en curso (autora investigando fallo previo en `windows-2025`) | **En espera** (autora pidió no integrar aún) |
| 4 | Cloudflare (`CF-01..04`) | H4.6 | `sesion/h4-cloudflare` (sin PR aún) | — | #152 + #149 Dokploy | — | Esperando PR |
| 5 | Docker Sandboxes (`SB-01..06`) | H4.1 | `sesion/h4-sandboxes` (sin PR aún) | — | #152 | — | Esperando PR |
| 6 | Browser QA (`QA-01..06`) | H4.3 | `sesion/h4-browser-qa` (sin PR aún) | — | #152 | — | Esperando PR |
| 7 | Studio (`ST-01..03`) | H4.8 | `sesion/h4-studio` (sin PR aún) | — | #152 | — | Esperando PR |
| 8 | Interfaz de control | H4.9 | `sesion/h4-control-ui` (sin PR aún) | — | Integraciones + coordinación con PR #148 | — | Esperando PR |
| 9 | Certificación y migración v8 | H4.10 | `sesion/h4-certificacion` (sin PR aún) | — | Todas las anteriores | — | Esperando PR |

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
- **Hallazgos menores corregidos al integrar (comunicados a H4.5):**
  1. `dokploy_deploy_execute`: respuestas HTTP `408` y `5xx` (`Verdict::Uncertain`) marcaban el despliegue como `failed` en vez de `uncertain`; corregido a `uncertain` para impedir reintentos sin reconciliar tras un 502/504.
  2. `DokployCapability::execute`: si `plan_deploy` devolvía un despliegue ya `verified` o `uncertain`, devolvía `Outcome::Running`; corregido a `Outcome::Succeeded` / `Outcome::Uncertain`.
- **Verificación tras integrar en `sesion/transformacion-h4`:**
  - `pnpm build` (`tsc --noEmit && vite build`): **OK**.
  - `pnpm test`: **175/176 OK** (1 fallo ambiental del host Windows: `tests/publishing.test.ts:133` requiere `python3`, ausente en este host; cubierto en CI).
  - `cargo test --locked`: **512 passed, 0 failed, 18 ignored** (`filigranas_lib`) + 1 ignored (`updater_download`).
  - `cargo clippy --locked --all-targets -- -D warnings`: **OK (0 warnings)**.

---

## 4. Incidencia de cierre por nombre (`filigranas_lib-7b18a52e070dd859.exe`, ~00:50)

Consulta realizada a todas las sesiones H4.1–H4.6 sobre si el cierre por nombre de H4.0 interrumpió pruebas:

| Sesión | Respuesta | Pruebas a repetir por H4.7 |
|---|---|---|
| H4.1 Sandboxes | Pendiente de respuesta | Se ejecutará suite completa al integrar |
| H4.2 Remote | No le cortó ninguna prueba (suite 501/501 y luego 515/515 terminaron con código 0). | Ninguna por esta incidencia (suite completa al integrar) |
| H4.3 Browser QA | Pendiente de respuesta | Se ejecutará suite completa al integrar |
| H4.4 GitHub y CI | No le cortó ninguna prueba (`delivery::` 47/47 y `--lib` 500/500 terminaron con código 0). | Ninguna por esta incidencia (suite completa al integrar) |
| H4.5 Dokploy | No le cortó ninguna prueba (estaba ejecutando `cargo clippy`; después `dokploy::tests` 13/13 e `integrations::` 17/17 en verde). | Ninguna por esta incidencia (suite completa al integrar) |
| H4.6 Cloudflare | A las 00:50 estaba editando `cloudflare.rs` y se cortó por cuota; repetirá toda su suite desde cero antes de abrir PR. | Suite completa al integrar |

---

## 5. Estado de verificación (Separación estricta)

### Implementado en `sesion/transformacion-h4`
- Base común `integrations/` (`ExternalCapability`, `http`, `secrets`, `migrations`, `operations`), receta `entrega_integrada`, kill-switch global sobre integraciones, bloqueo `sandbox_requerido` en host, comandos IPC `integrations_*`.
- **Dokploy (`DP-01..05`):** cliente HTTP común sin `system_curl`, llavero OS + migración de tokens heredados, gestión de instancias/descubrimiento/variables secretas, despliegue idempotente con reconciliación `uncertain`, rollback oficial, contrato de ingress para Cloudflare y `DokployCapability` registrada en `integrations::registry`.

### Probado con mocks, loopback o SQLite local
- Base común #152: pruebas unitarias de `http` (loopback), `secrets` (en memoria), `operations` (SQLite real + destinos simulados), migración v7 → v8.
- Dokploy #149: 13 pruebas unitarias con SQLite real y servidor HTTP loopback (suite completa `cargo test --locked`: 512 passed, 0 failed).

### Comprobado en infraestructura real
- Llavero de Windows (H4.0): prueba `real_os_vault_roundtrip` con elemento desechable de 1280 caracteres.
- **Pendiente para `G-H4` (bloqueantes reales):**
  - Dokploy staging real (`T67`–`T74`, asignado a Bilal en `COORDINACION_H4.md`).
  - Cloudflare staging real (`T93`–`T99`).
  - Docker Sandboxes `sbx` real (`T75`–`T83`; `sbx` no instalado y Docker Desktop parado en el host Windows).
  - Browser QA real (`T84`–`T92`).
  - Remote daemon + mTLS real (`T56`–`T63`, y Mac–Windows `RM-06` en H5).
  - Studio unificado + preview sandboxed real (`ST-01..03`).
  - Recorrido conjunto de extremo a extremo.
