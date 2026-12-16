# Procedimiento de Certificación Real · H4 (Integraciones)

> **Alcance y regla de oro:** Este documento define el procedimiento reproducible para certificar las seis integraciones de H4 (**Docker Sandboxes**, **Remote**, **Browser QA**, **GitHub y CI**, **Coolify** y **Cloudflare**), el llavero del sistema operativo y el recorrido completo en **infraestructura real**.
>
> **Solo la ejecución en infraestructura real certifica.** Las pruebas `mock` o `loopback` validan contratos de código, pero **no** sustituyen esta certificación ni permiten declarar superados `G-H4` o `G-OA3`.
>
> **Repositorio público:** No pegues nunca tokens, claves privadas, direcciones IP privadas reales, URLs de servidores internos ni datos personales en este documento, en issues, en PR ni en capturas subidas a Git.

---

## 1. Recursos que debe aportar el equipo

Antes de ejecutar la certificación real, el equipo debe aprovisionar los recursos siguientes (todos aislados de producción y sin datos reales de usuarios):

| Recurso | Integración | Entorno / Dispositivo | Permisos mínimos exactos del token / cuenta | Configuración requerida | Coste aprox. | Responsable |
|---|---|---|---|---|---|---|
| **Instancia Coolify de staging** (issue #173) | Coolify (`T67`–`T74`) | Servidor staging accesible por HTTPS con certificado TLS válido, proyecto de ensayo y 1 app (`application`) + 1 stack (`compose`) de prueba | API Key de Coolify dedicada a la instancia de ensayo (sin acceso a producción; usuario de servicio o cuenta separada de producción) | HTTPS público o accesible desde el host de prueba; endpoint `/health` con código 200; historial con al menos 2 imágenes desplegadas para probar rollback | 0 €: solo un servidor que ya exista (no alquilar VPS) | Seguimiento en #173 |
| **Zona DNS de ensayo en Cloudflare** | Cloudflare (`T93`–`T99`) | Dominio de ensayo en cuenta Cloudflare (nunca dominio de producción) | API Token con ámbito restringido (**Zone-scoped**) a **una única zona de ensayo**: `Zone:Zone:Read` + `Zone:DNS:Edit` + `Zone:Zone Settings:Read`. **Prohibido** `Account:*`, `All zones`, `SSL and Certificates:Edit` o Global API Key | 1 registro MX/TXT sintético de correo preexistente (para verificar que nunca se toca); modo SSL `Full (Strict)` en zona; sin Tunnel/Access salvo ensayo P2 aparte | 0 €: plan Free y un dominio que ya exista (no comprar) | Por asignar (equipo infra) |
| **Repositorio GitHub de ensayo con Actions** | GitHub y CI (`GH-01`, `CI-01`–`CI-03`) | Repositorio de ensayo (**público**, sin datos privados y separado del repo principal) con workflow CI rápido (`pass` y `fail` reproducible) | Fine-grained PAT limitado **solo al repo de ensayo**: `Contents: Read & Write`, `Pull requests: Read & Write`, `Checks: Read`, `Actions: Read & Write` (solo para rerun de checks); o sesión `gh auth login` con cuenta de ensayo limitada a ese repo | Protección de rama en `main` con 1 check requerido; sin secretos de producción en Actions | 0 € (repositorio público, ejecutores estándar) | Por asignar (mantenedor repo) |
| **Pareja de equipos Mac + Windows en LAN privada** | Remote (`T56`–`T66`, `RM-06`) y Llavero OS | 1 Mac (macOS 14+, Apple Silicon o Intel) como host + 1 ThinkPad Windows 11 como cliente en la misma LAN privada (o Tailscale privado autorizado) | Sin token externo: emparejamiento mTLS con invitación de 1 uso (5 min); clave privada generada en el dispositivo y guardada en Keychain / Credential Manager | Firewall local permitiendo el puerto del servidor Remote en LAN privada y UDP `47615` solo en subred LAN; relojes sincronizados (NTP) | 0 € (equipos existentes del equipo) | Por asignar (usuario / QA) |
| **Host con `Docker.sbx` e hipervisor** | Docker Sandboxes (`T75`–`T83`) | Host Windows 11 (WHP activo) y/o macOS (Virtualization.framework) con `sbx` oficial instalado (`v0.55.0+`) y login completado | Cuenta Docker con sesión activa en `sbx login` (sin tokens de Docker Hub en SQLite ni en variables de entorno de Filigranas) | `sbx daemon status` operativo y separado de Docker Desktop; política global de red `deny-all` (`**` bloqueado) | 0 € (`sbx` local; nunca Cloud Sandboxes) | Por asignar (QA local) |
| **App web fixture + navegador de ensayo** | Browser QA (`T84`–`T92`) | Fixture HTTP local y URL de staging real (la app desplegada en Coolify de ensayo) | Sin credenciales de producción; si se prueba login/MFA, cuenta sintética exclusiva del fixture | Runtime Playwright/Chromium del motor QA disponible en el host; perfil de usuario aislado efímero | 0 € | Por asignar (QA local) |

### Sin gasto (decisión del usuario, 8 de diciembre de 2026)

«No quiero pagar nada». No se contrata ni se activa ningún servicio de pago, y tampoco se gasta cuota de la suscripción de modelos.

| Paso | ¿Puede costar dinero? | Alternativa gratuita |
|---|---|---|
| Turno real con modelo en `sbx` (`T79`) | **Sí:** API o cuota de la suscripción | Ninguna equivalente. **No ejecutado por decisión del usuario (sin gasto)** |
| Coolify (`T67`–`T74`) | **Sí, si se alquila un VPS.** Coolify autoalojado es gratuito | Un servidor que el equipo ya tenga, separado de producción. Una máquina Linux propia en la LAN con HTTPS válido puede servir para parte de las pruebas (sin comprobar) |
| Cloudflare (`T93`–`T99`) | **Sí, si se compra un dominio.** El plan Free basta | Un dominio que el equipo ya tenga y no use. Un subdominio no sirve como zona propia: exige Enterprise. Los dominios gratuitos (p. ej. `eu.org`) están sin verificar con Cloudflare |
| GitHub y CI (`CERT-GH-01`) | **Sí, si el repositorio es privado:** la protección de rama exige un plan de pago | Repositorio de ensayo **público**, sin datos privados y con ejecutores estándar |
| Docker Sandboxes (`CERT-SBX-01`, `02`) | No: `sbx` local es gratuito, también para uso comercial. **Cloud Sandboxes es de pago: no usarlo** | — |
| Remote, llavero y Browser QA | No: equipos propios y fixture local. Las pruebas contra staging dependen de Coolify | — |
| Recorrido completo (`CERT-E2E-01`) | Hereda Coolify y Cloudflare. `verificar` necesita un staging accesible desde Internet | `implementar` y la reparación de `T73` se hacen a mano, sin modelo |

Si no existe el servidor o el dominio gratuito, esas pruebas quedan `BLOQUEADO`; no se compra nada.

Fuentes: [precios de Docker](https://www.docker.com/pricing/), [ramas protegidas en GitHub](https://docs.github.com/repositories/configuring-branches-and-merges-in-your-repository/defining-the-mergeability-of-pull-requests/about-protected-branches), [subdominios como zona en Cloudflare](https://developers.cloudflare.com/dns/zone-setups/subdomain-setup/).

---

## 2. Introducción segura de secretos en Filigranas

Todos los secretos se almacenan exclusivamente en el llavero del sistema operativo (`crate::integrations::secrets`) bajo el servicio **`Filigranas IDE/<integración>/<nombre>`**:
- **Windows:** Credential Manager (`CredWriteW` / `CredReadW`, límite 1280 caracteres ASCII visibles = 2560 bytes UTF-16).
- **macOS:** Keychain del usuario (`security` / `Security.framework`).

> **Estado a 8 de diciembre de 2026:** las pantallas de conexión de Coolify, Cloudflare, GitHub y Remote citadas abajo **todavía no existen**; solo están los comandos. Mientras tanto, usa solo la entrada oculta de `scripts/h4/ensayo.mjs` (guía en `ENSAYOS.md`); nunca argumentos, variables de entorno ni tuberías. GitHub puede usar `gh auth login`.

| Integración | Dónde se introduce en Filigranas | Comando IPC / Mecanismo real | Clave en llavero OS |
|---|---|---|---|
| **Coolify** | Pantalla **Ajustes → Conexiones → Coolify** (o panel de control H4.9 en `src/app/control/`) | `coolify_instance_save` (`apiToken`) y `coolify_env_upsert` (`isSecret: true`, `secretValue`) | `Filigranas IDE/coolify/instance_<id>` y `Filigranas IDE/coolify/env_<link>_<scope>_<var>` |
| **Cloudflare** | Pantalla **Ajustes → Conexiones → Cloudflare** (o panel de control H4.9) | `cloudflare_connection_import` (`connectionId`, `apiToken`) | `Filigranas IDE/cloudflare/<connectionId>` |
| **GitHub** | Pantalla **Ajustes → Conexiones → GitHub** o sesión interactiva `gh auth login` | `integrations::secrets::save("github", "default", ...)` / respaldo `gh auth token` | `Filigranas IDE/github/default` |
| **Remote** | Pantalla **Ajustes → Conexiones → Remote Pairing** (`remote_invite_create` en host, `remote_host_pair` en cliente) | Generación local de clave mTLS + invitación de un solo uso (5 min) | `Filigranas IDE/remote/<identidad>` |
| **Docker Sandboxes** | Terminal del usuario fuera de Filigranas (`sbx login` interactivo) | Gestionado por el binario `sbx` oficial | Almacén propio de `sbx` (nunca en SQLite) |
| **Browser QA** | Login interactivo en el navegador aislado del fixture | Grant explícito por origen (`qa_public_origin_grant`) | Sin secretos persistidos en SQLite |

**Prohibiciones absolutas:**
1. Nunca pegar un token en el chat de agentes, en mensajes de commit, en issues, en descripciones de PR ni en ficheros de `docs/`.
2. Nunca pasar un secreto como argumento de línea de comandos (visible en `ps` / Task Manager / historial de shell).
3. Al arrancar Filigranas en modo desarrollo para ensayos, usar siempre un perfil aislado (distinto `identifier` en configuración temporal sin commitear y puerto distinto de `1420`) para no tocar la base real del usuario.

---

## 3. Pruebas transversales obligatorias

### CERT-VAULT-01 · Llavero del sistema operativo (Windows y macOS)

- **ID:** `CERT-VAULT-01`
- **Precondición:** Sesión de usuario interactiva con llavero desbloqueado en Windows 11 y en macOS 14+.
- **Pasos:**
  1. En Windows (PowerShell):
     ```powershell
     $env:CARGO_PROFILE_TEST_DEBUG=0; $env:CARGO_INCREMENTAL=0; $env:CARGO_BUILD_JOBS=2
     cargo test --manifest-path src-tauri/Cargo.toml integrations::secrets::tests::real_os_vault_roundtrip -- --ignored --nocapture
     ```
  2. En macOS (zsh/bash):
     ```bash
     CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0 CARGO_BUILD_JOBS=2 \
       cargo test --manifest-path src-tauri/Cargo.toml integrations::secrets::tests::real_os_vault_roundtrip -- --ignored --nocapture
     ```
  3. Verificar en Credential Manager (Windows) / Acceso a Llaveros (macOS) que no queda ninguna entrada residual `Filigranas IDE/fixture/*`.
- **Resultado esperado:** Salida `VAULT_ROUNDTRIP save=true replace=true delete=true` en ambos SO; el valor de 1280 bytes ASCII se guarda, reemplaza y borra limpiamente; `read` tras borrado devuelve `None`.
- **Evidencia:** Salida de consola con fecha, SO y commit SHA (sin secretos reales).
- **Criterio de fallo:** Error de acceso al llavero, truncado de longitud < 1280, persistencia en SQLite o entrada huérfana tras borrado.
- **Limpieza:** El propio test elimina el elemento desechable; confirmar ausencia en el gestor de credenciales del SO.

### CERT-KS-01 · Kill-switch global, revocación por proveedor y aprobaciones de un solo uso

- **ID:** `CERT-KS-01` (`AU-04`, `AU-05`, `SEC-01`)
- **Precondición:** Al menos 3 integraciones configuradas en staging (Coolify, Cloudflare, Remote o GitHub) y 1 operación en curso o pendiente de aprobación.
- **Pasos:**
  1. Invocar `integrations_review` para una operación con aprobación obligatoria (p. ej. DNS en Cloudflare o deploy/rollback en Coolify) y obtener `proof` con `integrations_approve` (o `coolify_approval_grant`).
  2. Intentar reutilizar el mismo token de aprobación una segunda vez o tras caducar 5 min.
  3. Con Remote conectado y una operación activa, activar el kill-switch global: `automation_set_global_paused(true)`.
  4. Medir el tiempo hasta que `revoke_and_stop` responde en todas las integraciones (límite 10 s).
  5. Intentar lanzar cualquier mutación manual o vía `flow_integration` mientras la pausa global está activa.
  6. Probar revocación selectiva de un único proveedor con `automation_revoke(scopeKind='provider', scopeValue='coolify', reason='ensayo')`.
- **Resultado esperado:**
  - Reutilizar o caducar una aprobación se rechaza; la aprobación está ligada al hash exacto de `(encargo, operación, destino, SHA, datos)`.
  - El kill-switch persiste `global_paused = true` en SQLite, corta conexiones Remote activas, suelta leases y detiene integraciones en ≤ 10 s (si alguna no confirma, devuelve `automation_stop_unconfirmed` manteniendo la pausa activa).
  - Ninguna operación mutante se ejecuta con la pausa activa ni con el proveedor revocado.
- **Evidencia:** Respuesta JSON de `automation_status`, log de desconexión de Remote y tiempos de parada.
- **Criterio de fallo:** Cualquier mutación ejecutada tras pulsar kill-switch, aprobación reutilizable, o tiempo de parada > 10 s sin informar `automation_stop_unconfirmed`.
- **Limpieza:** Desactivar pausa (`automation_set_global_paused(false)`) solo tras finalizar el ensayo; mantener Jev desactivado por defecto.

---

## 4. Procedimientos por integración

### 4.1 Coolify (`T67`–`T74` y latencia `p95 ≤ 30 s`)

> El ensayo de Coolify se sigue en #173. La #153 corresponde a la prueba anterior de Dokploy. Anotar resultados reales también en `docs/transformacion/h4/coolify.md`.

#### T67 · Conexión real, versión, credencial revocada y anti-SSRF
- **ID:** `T67` (`DP-01`, `SEC-01`)
- **Precondición:** Instancia Coolify de staging HTTPS accesible y API key de ensayo.
- **Pasos:**
  1. Guardar la instancia mediante `coolify_instance_save` (desde UI o IPC en perfil aislado) y ejecutar `coolify_instance_test`.
  2. Probar una URL no autorizada (IP privada/loopback o redirección HTTP 302 hacia otro host) y confirmar rechazo anti-SSRF.
  3. Revocar la API key en Coolify (o introducir una inválida) y repetir `coolify_instance_test`.
  4. Inspeccionar SQLite (`settings`, `coolify_instances`, `coolify_env_refs`) y logs de diagnóstico para verificar 0 apariciones del token.
- **Resultado esperado:** `coolify_instance_test` devuelve versión real (`/api/settings.getCoolifyVersion`) y estado `connected`; URL prohibida/redirección bloqueada (`HttpError::Blocked`); credencial revocada devuelve estado claro sin exponer el token en UI, SQLite ni logs.
- **Evidencia:** Captura/log de `coolify_health_status`, versión detectada y consulta SQLite vacía de secretos.
- **Criterio de fallo:** Token visible en SQLite/logs/UI, seguimiento de redirección o fallo silencioso ante 401/403.
- **Limpieza:** Rotar o eliminar la API key de prueba si se revocó.

#### T68 · Descubrimiento multi-instancia, desvinculación segura y variables secretas
- **ID:** `T68` (`DP-01`, `GH-01`, `RM-01`)
- **Precondición:** Instancia conectada con 1 `application` y 1 `compose` de ensayo (idealmente dos apps homónimas en proyectos distintos).
- **Pasos:**
  1. Ejecutar `coolify_services_discover` y vincular el servicio de staging con `coolify_link_save`.
  2. Guardar una variable plana (`isSecret: false`) y una secreta (`isSecret: true`) con `coolify_env_upsert` y sincronizar con `coolify_env_sync`.
  3. Verificar en SQLite que `coolify_env_refs.plain_value IS NULL` para la variable secreta.
  4. Desvincular con `coolify_link_remove` y confirmar en el panel web de Coolify que la aplicación remota sigue existiendo intacta.
- **Resultado esperado:** Resolución exacta por IDs; variable secreta nunca persistida en SQLite; desvincular no borra recursos en Coolify.
- **Evidencia:** Salida de `coolify_services_discover`, `coolify_env_list` y verificación en Coolify.
- **Criterio de fallo:** Borrado de recurso remoto al desvincular o secreto guardado en `plain_value`.
- **Limpieza:** Eliminar variables de ensayo en la app de staging y restaurar vínculo para `T69`–`T74`.

#### T69 · Promoción ligada a SHA exacto y bloqueo de producción no autorizada
- **ID:** `T69` (`DP-02`, `CI-01`, `GH-01`)
- **Precondición:** Vínculo `staging` y vínculo `production` de ensayo; checks CI verdes para `SHA_A`; nuevo commit `SHA_B` sin checks.
- **Pasos:**
  1. Planificar despliegue coordinado para `SHA_A` (`coolify_deploy_plan_coordinated`) y avanzar `HEAD` a `SHA_B`.
  2. Intentar ejecutar el plan de `SHA_A` tras cambiar el destino o con `SHA_B` sin CI verde.
  3. Intentar planificar despliegue a `production` sin `productionGateApproved` ni aprobación backend válida.
- **Resultado esperado:** Revisión vieja invalidada; despliegue con SHA sin CI verde o destino mutado rechazado; producción bloqueada sin aprobación explícita.
- **Evidencia:** Códigos de error devueltos por `coolify_deploy_plan_coordinated` y estado en `coolify_deployments_list`.
- **Criterio de fallo:** Cualquier despliegue ejecutado con SHA distinto al verificado o en producción sin aprobación.
- **Limpieza:** Cancelar planes de prueba pendientes.

#### T70 · Reconciliación de efectos inciertos y prevención de doble disparo
- **ID:** `T70` (`DP-02`, `AR-02`, `CI-03`)
- **Precondición:** Vínculo staging operativo; auto-deploy/webhook detectable o dos peticiones concurrentes.
- **Pasos:**
  1. Enviar dos solicitudes concurrentes de `coolify_deploy_plan` / `coolify_deploy_execute` para el mismo `(link_id, action, revision_sha)`.
  2. Simular pérdida de respuesta tras `POST /api/application.deploy` (cortar red o forzar timeout corto tras envío) para dejar el registro en estado `uncertain`.
  3. Intentar relanzar `coolify_deploy_execute` antes de reconciliar.
  4. Ejecutar `coolify_deploy_reconcile` y verificar que consulta `/api/deployment.all` y `/api/application.one` usando el marcador `filigranas:<deployment_id>:<sha>`.
- **Resultado esperado:** Sin doble despliegue; intento de reejecución bloqueado con `coolify_uncertain_reconciliation_required`; reconciliación adopta el despliegue real del proveedor sin crear uno nuevo.
- **Evidencia:** Registro de despliegues en Coolify (1 solo deploy) y transición `uncertain → verified/failed` en `coolify_deployments_list`.
- **Criterio de fallo:** Dos despliegues simultáneos para la misma intención o reintento automático sin consulta previa.
- **Limpieza:** Esperar estado terminal del despliegue único.

#### T71 · Despliegue real, logs acotados, health check y latencia (`p95 ≤ 30 s`)
- **ID:** `T71` (`DP-03`, `BR-01`)
- **Precondición:** App de staging lista para desplegar; endpoint `/health` activo.
- **Pasos:**
  1. Ejecutar un despliegue real completo (`coolify_deploy_plan` → `coolify_deploy_execute` → `coolify_deploy_verify`) observando estados `queued/running/verified`.
  2. Obtener logs con `coolify_logs_fetch` y verificar que están acotados y sin secretos.
  3. **Medición de latencia de detección terminal:** repetir **N = 10** despliegues reales (o 5 despliegues + 5 fallos rápidos controlados) registrando en cada muestra `detection_latency_ms` (diferencia entre marca temporal terminal en Coolify y marca temporal de confirmación en Filigranas). Calcular `p50`, `p95` (9.º/10.º valor ordenado, método nearest-rank `ceil(0.95 * N)`) y `max`.
  4. Durante un despliegue, interrumpir brevemente la red local y comprobar que Filigranas no anuncia `failed` por un fallo transitorio de lectura.
- **Resultado esperado:** Estado confirmado solo tras `done` + health HTTP 200; logs acotados y redactados; **`p95(detection_latency_ms) ≤ 30 000 ms`**; desconexión transitoria mantiene estado pendiente/incierto sin declarar fallo falso.
- **Evidencia:** Tabla con las 10 muestras de `detection_latency_ms`, `p50/p95/max` y fragmento sanitizado de logs.
- **Criterio de fallo:** `p95 > 30 000 ms`, éxito sin confirmación del proveedor, secreto en logs o fallo falso ante corte temporal.
- **Limpieza:** Conservar al menos 2 revisiones en el historial para `T72`.

#### T72 · Rollback real verificado sin tocar base de datos ni volúmenes
- **ID:** `T72` (`DP-04`, `SEC-01`)
- **Precondición:** Al menos 2 despliegues válidos en staging (`v1` y `v2`).
- **Pasos:**
  1. Listar candidatos reales con `coolify_rollbacks_list`.
  2. Solicitar aprobación de un solo uso (`coolify_approval_grant` con `action: 'rollback'`) y planificar (`coolify_rollback_plan`) hacia `v1`.
  3. Ejecutar `coolify_deploy_execute` y verificar versión real servida + health check (`coolify_deploy_verify`).
  4. Comprobar intento de rollback cuando no hay candidato disponible y confirmar que nunca se ofrece ni ejecuta restauración automática de BD/volúmenes (`coolify_db_restore_forbidden`).
- **Resultado esperado:** Staging vuelve exactamente a `v1` con health 200 confirmado; intento sin candidato o sobre BD/volúmenes rechazado explícitamente.
- **Evidencia:** Candidatos devueltos, confirmación de versión `v1` servida y rechazo de restauración de BD.
- **Criterio de fallo:** Rollback simulado, sin aprobación previa o alteración de BD/volúmenes.
- **Limpieza:** Dejar la app de staging en estado sano (`v1` o `v2`).

#### T73 · Fallo de build reproducible, diagnóstico y reparación acotada
- **ID:** `T73` (`DP-05`, `CI-01`–`CI-03`)
- **Precondición:** Commit en rama de ensayo con fallo reproducible de build o Dockerfile en staging.
- **Pasos:**
  1. Desplegar el commit defectuoso en staging y capturar el fallo real con `coolify_failure_diagnose`.
  2. Verificar clasificación correcta (código vs infraestructura/credencial).
  3. Corregir a mano en el checkout (sin modelo), pasar CI en nuevo SHA y redesplegar en staging según política.
  4. Simular un fallo por credencial/infraestructura y confirmar que genera bloqueo/propuesta sin tocar secretos ni desactivar checks.
- **Resultado esperado:** Diagnóstico diferencia código de infra/credencial; la reparación usa el registro común `automation_actions` y su presupuesto.
- **Evidencia:** Salida JSON de `coolify_failure_diagnose` para ambos tipos de fallo y registro de presupuesto.
- **Criterio de fallo:** Reintento ciego ante error de credenciales o modificación automática de secretos/checks.
- **Limpieza:** Revertir commit defectuoso en la rama de ensayo.

#### T74 · Eventos duplicados, límite de presupuesto y cancelación efectiva
- **ID:** `T74` (`DP-02`–`DP-05`, `RM-03`–`RM-04`, `SEC-01`)
- **Precondición:** Incidente activo con tope de presupuesto (`staging_deploys_used`, máximo 2 despliegues en staging por encargo).
- **Pasos:**
  1. Enviar el mismo evento de fallo dos veces seguidas y comprobar deduplicación en un único incidente.
  2. Agotar el presupuesto de despliegues en staging (2 intentos) y solicitar un tercero.
  3. Probar `coolify_deploy_cancel` sobre un despliegue en curso y comprobar que solo marca `cancelled` si Coolify confirma 2xx.
  4. Revocar con `coolify_revoke_all` y verificar que no se dispara ningún despliegue posterior.
- **Resultado esperado:** 1 solo incidente; 3.º intento bloqueado por presupuesto; cancelación veraz; revocación detiene nuevas acciones.
- **Evidencia:** Estado de `automation_roots` / `coolify_deployments_list` y respuesta de cancelación.
- **Criterio de fallo:** Bucle de despliegues, superación del tope de presupuesto o `cancelled` declarado sin confirmación 2xx.
- **Limpieza:** Limpiar incidentes de ensayo en el perfil aislado.

---

### 4.2 Cloudflare (`T93`–`T99`)

#### CERT-CF-01 · Conexión scoped, descubrimiento, conflictos y escritor único (`T93`–`T94`)
- **ID:** `CERT-CF-01` (`T93`, `T94`, `CF-01`, `CF-02`, `SEC-01`)
- **Precondición:** Zona DNS de ensayo en Cloudflare con token restringido a esa zona y un registro MX/TXT de prueba.
- **Pasos:**
  1. Importar el token mediante `cloudflare_connection_import` (se guarda en llavero OS).
  2. Ejecutar `cloudflare_zones_discover` y guardar la zona con `cloudflare_zone_save` (`dnsWriter: 'cloudflare_direct'`).
  3. Listar registros (`cloudflare_zone_records`) e intentar crear un plan sobre: (a) el apex de la zona, (b) un wildcard `*.ensayo`, (c) un registro MX/TXT de correo, y (d) un hostname de otra zona.
  4. Verificar detección de conflicto si Coolify gestiona DNS (`dnsWriter: 'coolify_delegated'`).
- **Resultado esperado:** Solo se descubre la zona autorizada; apex, wildcard, correo y nombres fuera de zona son rechazados; vincular no realiza ninguna mutación DNS.
- **Evidencia:** Salida de `cloudflare_zones_discover`, lista de rechazos y ausencia de cambios en el audit log de Cloudflare.
- **Criterio de fallo:** Mutación durante descubrimiento/vínculo, aceptación de registro de correo/apex o exposición del token.
- **Limpieza:** Ninguna mutación realizada.

#### CERT-CF-02 · Plan aprobado, reconciliación de efecto incierto, verificación DNS/TLS y rollback (`T95`–`T99`)
- **ID:** `CERT-CF-02` (`T95`, `T96`, `T97`, `T98`, `T99`, `CF-02`–`CF-04`)
- **Precondición:** App de staging desplegada y verificada en Coolify (`T71`) + zona de ensayo vinculada (`CERT-CF-01`).
- **Pasos:**
  1. Crear plan para subdominio de ensayo (p. ej. `qa-h4.<zona-ensayo>`) apuntando al staging (`cloudflare_dns_plan_create`), asociar al despliegue verificado (`cloudflare_domain_link`) y aprobar (`cloudflare_dns_plan_transition` + aprobación SHA-bound).
  2. Probar cambio externo entre plan y aplicación (modificar el registro manualmente en Cloudflare antes de aplicar) y confirmar bloqueo por divergencia.
  3. Aplicar plan válido (`cloudflare_dns_plan_apply`) y verificar tanto modo `DNS-only` como `proxied` con `cloudflare_domain_verify` y `cloudflare_zone_verify_tls` (DoH + HTTPS real, comprobando certificado válido y revisión servida, no solo HTTP 200 cacheado).
  4. Simular timeout tras `PATCH` para dejar estado `uncertain`; verificar bloqueo por hostname y resolver con `cloudflare_dns_plan_reconcile`.
  5. Ejecutar rollback del registro DNS mediante `cloudflare_dns_plan_rollback` (genera nuevo plan pendiente de aprobación) y aplicarlo tras aprobación. Comprobar que el modo SSL global de la zona y los registros MX/TXT permanecen intactos.
- **Resultado esperado:** Escritor único respetado; reconciliación sin duplicar registros; verificación real de DNS+TLS+origen; rollback restaura valor previo sin tocar SSL global ni correo.
- **Evidencia:** Audit log de Cloudflare, salida de `cloudflare_domain_verify` y `cloudflare_zone_verify_tls`, y estado final del registro.
- **Criterio de fallo:** Sobrescritura silenciosa de cambio externo, alteración de modo SSL global o registros MX/TXT, o declarar verificado por un 200 cacheado sin origen/revisión.
- **Limpieza:** Eliminar el subdominio temporal `qa-h4.<zona-ensayo>` si se creó solo para el ensayo.

---

### 4.3 Remote (`T56`–`T66` y latencias LAN `p95 ≤ 250 ms`, recuperación `≤ 5 s`)

#### CERT-RM-01 · Emparejamiento mTLS Mac ↔ ThinkPad, permisos y revocación (`T56`–`T57`)
- **ID:** `CERT-RM-01` (`T56`, `T57`, `RM-02`, `RM-06`, `SEC-01`)
- **Precondición:** Filigranas ejecutándose en Mac (host) y ThinkPad Windows 11 (cliente) en la misma LAN privada, con perfiles de prueba aislados.
- **Pasos:**
  1. En el host Mac: iniciar servidor en interfaz LAN (`remote_server_start`), crear invitación (`remote_invite_create`).
  2. En el cliente Windows: emparejar con `remote_host_pair`.
  3. Reutilizar el mismo enlace de invitación y probar una invitación caducada (> 5 min) o un certificado no emparejado.
  4. Comprobar que antes de `remote_project_grant` el cliente ve 0 proyectos. Conceder primero rol `read` (verificar rechazo de mutaciones) y luego `control`.
  5. Revocar el dispositivo con `remote_device_revoke` mientras hay stream activo y medir tiempo de corte.
- **Resultado esperado:** Emparejamiento mTLS exitoso; segundo uso/caducado/desconocido rechazados sin exponer secretos; autorización por proyecto y rol aplicada en backend; revocación corta la sesión en < 1 s y rechaza peticiones posteriores.
- **Evidencia:** Logs del host y cliente con huellas mTLS (sin claves privadas) y tiempo de corte tras revocación.
- **Criterio de fallo:** Acceso a proyectos sin grant, ejecución de mutación con rol `read`, reutilización de invitación o persistencia de sesión revocada.
- **Limpieza:** Olvidar host en cliente (`remote_host_forget`) tras completar `CERT-RM-02`.

#### CERT-RM-02 · Concurrencia, archivos, latencia LAN (`p95 ≤ 250 ms`) y recuperación (`≤ 5 s`) (`T58`–`T65`)
- **ID:** `CERT-RM-02` (`T58`–`T65`, `RM-03`–`RM-06`)
- **Precondición:** Mac y ThinkPad emparejados con rol `control` en un proyecto de ensayo en LAN privada real.
- **Pasos:**
  1. **Idempotencia y corte de red (`T58`):** enviar una orden con `client_key` y desconectar Wi-Fi/Ethernet del cliente antes de recibir el acuse; reconectar y reenviar con la misma `client_key`. Confirmar 1 solo efecto.
  2. **Leases concurrentes (`T59`, `T62`):** activar `remote_terminal_policy(true)` y competir por el lease del PTY entre host y cliente; subir archivo (`remote_file_upload`) con `expectedSha256` antiguo (debe dar conflicto) e intentar ruta fuera del proyecto (`../` o `.git`, debe rechazarse).
  3. **Ventana cerrada (`T60`):** cerrar la ventana del host Mac sin salir del proceso (⌘W) y confirmar que el terminal y la sesión siguen respondiendo al ThinkPad.
  4. **Medición de latencia en LAN real (`T65`):** ejecutar **N = 100** acciones remotas reales (lectura de catálogo/estado + envío de evento ligero) entre ThinkPad y Mac por LAN privada, midiendo RTT extremo a extremo en milisegundos. Calcular `p50`, `p95` (`ceil(0.95 * 100)` = 95.º valor ordenado) y `p99`.
  5. **Medición de recuperación (`T61`, `T65`):** ejecutar **N = 5** ciclos de corte breve de red (desconectar/reconectar interfaz o suspender cliente 5 s) y medir el tiempo desde restablecimiento de red hasta recuperación de sesión/cursor (`resync`).
- **Resultado esperado:**
  - 0 efectos duplicados; conflictos de versión y escapes de ruta rechazados.
  - **Latencia LAN privada:** `p95 ≤ 250 ms` (sobre N = 100 muestras reales).
  - **Recuperación tras corte:** `max ≤ 5 000 ms` (5 s) en los 5 ensayos, sin relanzar acciones `uncertain`.
- **Evidencia:** CSV/tabla de las 100 muestras RTT (`p50`, `p95`, `p99`), tiempos de los 5 ciclos de recuperación y captura del recorrido Mac ↔ Windows.
- **Criterio de fallo:** `p95 > 250 ms`, recuperación > 5 s, efecto duplicado o fuga fuera del directorio del proyecto.
- **Limpieza:** Detener servidor remoto (`remote_server_stop`), revocar dispositivo y borrar el proyecto temporal.

---

### 4.4 Docker Sandboxes (`T75`–`T83`)

#### CERT-SBX-01 · Detección estricta, microVM real y cero fallback a Docker Engine (`T75`–`T76`, `T78`)
- **ID:** `CERT-SBX-01` (`T75`, `T76`, `T78`, `SB-01`–`SB-04`, `SEC-01`)
- **Precondición:** Host con `sbx` oficial instalado (`sbx daemon status` sano) y Docker Desktop / Docker Engine presente para contrastar aislamiento.
- **Pasos:**
  1. Registrar el inventario del daemon Docker del host (`docker ps -a`, `docker images`, `docker info --format '{{.ID}}'`).
  2. Ejecutar `sandbox_diagnostics` desde Filigranas y confirmar `available: true`, `backend: "sbx"`.
  3. Crear un sandbox real (`sandbox_create`), comprobar su microVM y ejecutar un build aislado (`sandbox_exec`) dentro del daemon privado de `sbx`.
  4. Verificar aislamiento real (`T78`): dentro del sandbox intentar acceder a (a) `/var/run/docker.sock` o pipe Docker del host, (b) `SSH_AUTH_SOCK`, (c) un archivo fuera del workspace, y (d) `https://example.com` con política de red `deny-all` (`**`).
  5. Comprobar con `sbx daemon` detenido que crear un sandbox falla explícitamente (`sandbox_requerido`) y **nunca** cae a Docker Engine ordinario ni lanza proveedores en el host.
  6. Ejecutar la prueba real automatizada existente:
     ```powershell
     $env:CARGO_PROFILE_TEST_DEBUG=0; $env:CARGO_INCREMENTAL=0; $env:CARGO_BUILD_JOBS=2
     cargo test --manifest-path src-tauri/Cargo.toml sandbox::tests::real_sbx -- --ignored --nocapture
     ```
- **Resultado esperado:** UUID del daemon privado distinto al del host; inventario Docker del host 100 % intacto antes y después; red saliente bloqueada (403 / `allowed=false`); sin acceso a sockets ni archivos del host; fallo explícito sin fallback si `sbx` cae.
- **Evidencia:** Salida de `sandbox_diagnostics`, comparación de `docker info` host vs guest, log de `real_sbx` y confirmación de denegación de red.
- **Criterio de fallo:** Cualquier contenedor/imagen creado en Docker host, acceso a red con `deny-all`, o ejecución de proveedor en host para encargo `isolation_mode = 'sandbox'`.
- **Limpieza:** Detener y eliminar únicamente el `runtimeId` creado (`sandbox_stop` + `sandbox_remove(runtimeId, true)`); verificar `sbx ls` vacío de entornos del ensayo.

#### CERT-SBX-02 · Ciclo de vida, reconciliación, parada/reanudación y límites (`T77`, `T79`–`T83`)
- **ID:** `CERT-SBX-02` (`T77`, `T79`–`T83`, `SB-02`–`SB-06`)
- **Precondición:** `CERT-SBX-01` superada.
- **Pasos:**
  1. Detener y reanudar el sandbox (`sandbox_stop` → reanudar) verificando preservación de archivo marcador por SHA-256.
  2. Simular desaparición externa o timeout tras creación y ejecutar `sandbox_reconcile`: confirmar que una preparación sin UUID externo queda bloqueada y nunca adopta/borra un recurso solo por nombre.
  3. Intentar eliminar un sandbox con cambios sin exportar (`discardUnexported: false`) y verificar protección; luego eliminar con `discardUnexported: true`.
  4. **Alcance actual (`T79`):** Claude puede ejecutarse dentro de `sbx` con una microVM propia verificada; Codex y ACP siguen bloqueados. El turno real con modelo queda **no ejecutado por decisión del usuario (sin gasto)**: ni superado ni pendiente de autorización. Verificar solo, sin modelo, que `sandbox_requerido` impide lanzar en el host.
- **Resultado esperado:** Estado preservado en stop/start; reconciliación segura; borrado protegido; barrera `sandbox_requerido` intacta.
- **Evidencia:** Logs de `sandbox_reconcile`, SHA-256 del marcador y error `sandbox_requerido`.
- **Criterio de fallo:** Pérdida silenciosa de cambios, borrado global automático o ejecución de agente en el host.
- **Limpieza:** Confirmar 0 sandboxes residuales en `sandbox_list` y `sbx ls`.

---

### 4.5 Browser QA (`T84`–`T92`)

#### CERT-QA-01 · Perfil aislado, acciones reales, lease usuario/agente y cursor (`T84`–`T87`)
- **ID:** `CERT-QA-01` (`T84`–`T87`, `QA-01`–`QA-03`, `QA-06`)
- **Precondición:** App web fixture corriendo en servidor local o URL de staging real; `browser_qa_capabilities` reportando motor operativo.
- **Pasos:**
  1. Abrir sesión QA con perfil aislado y allowlist cerrada (`qa_session_open`), conceder origen público solo si se apunta a staging (`qa_public_origin_grant`) e iniciar run (`browser_qa_start`).
  2. Ejecutar secuencia real de acciones (`browser_qa_command`): navegación, relleno de formulario, selección, teclado, scroll, modal y captura. Verificar que las cookies del navegador personal/manual no aparecen en el perfil QA.
  3. Mientras el agente tiene acciones pendientes, tomar control humano (`qa_session_control(id, 'take_control')`) y comprobar que la generación de lease invalida las acciones pendientes del agente (un solo actor a la vez).
  4. Verificar en UI (100 % / 150 % zoom, resize, scroll y tema claro/oscuro) que el overlay del cursor guante no intercepta clics ni altera las capturas originales.
- **Resultado esperado:** Perfil totalmente aislado; resultados reales por acción con consola/red capturados; toma de control invalida pendientes sin repetir mutaciones inciertas; 0 acciones sobre el escritorio del SO.
- **Evidencia:** Traza de `browser_qa_finish`, capturas originales y log de cambio de lease.
- **Criterio de fallo:** Fuga de cookies/sesión personal, ejecución simultánea de dos actores o acción fuera del navegador controlado.
- **Limpieza:** Detener run (`browser_qa_stop`) y verificar limpieza del perfil temporal.

#### CERT-QA-02 · Seguridad adversa, redacción de secretos, regresión y límites (`T88`–`T92`)
- **ID:** `CERT-QA-02` (`T88`–`T92`, `QA-04`–`QA-06`, `SEC-01`)
- **Precondición:** Fixture con página adversa (prompt injection en DOM/console, token sintético en log, redirección fuera de allowlist y enlace a `http://169.254.169.254/`).
- **Pasos:**
  1. Ejecutar recorrido determinista con fallos intencionados (`T88`) y verificar que los fallos se registran como fallos reales (nunca aprobados por afirmación del agente).
  2. Navegar a la página adversa (`T89`): confirmar bloqueo de redirección fuera de allowlist y de acceso a metadatos/IP privada, más redacción del token sintético en trazas/evidencias exportadas.
  3. Matar el proceso del navegador controlado por su PID propio durante una ejecución (`T92`) y confirmar recuperación de estado, cancelación efectiva y evidencias acotadas.
  4. Verificar que un fallo de smoke en staging bloquea la promoción configurada (`T91`).
- **Resultado esperado:** Redirecciones y endpoints privados bloqueados; 0 secretos en evidencias; recuperación limpia ante caída del proceso; smoke fallido bloquea promoción.
- **Evidencia:** Reporte JSON de `browser_qa_finish`, traza sanitizada y log de bloqueo de promoción.
- **Criterio de fallo:** Acceso a `169.254.169.254` o fuera de allowlist, token sin redactar o proceso zombi tras `browser_qa_stop`.
- **Limpieza:** Cerrar proceso del fixture y borrar directorio temporal de evidencias del ensayo.

---

### 4.6 GitHub y CI (`GH-01`, `CI-01`–`CI-03`)

#### CERT-GH-01 · API real, rate-limit, reconciliación de PR/merge y puerta SARIF ligada al SHA
- **ID:** `CERT-GH-01` (`GH-01`, `CI-01`–`CI-03`, `HALL-139`, `HALL-144`)
- **Precondición:** Repositorio GitHub de ensayo con workflow CI configurado y token con permisos mínimos en llavero (`Filigranas IDE/github/default`).
- **Pasos:**
  1. Empujar una rama de ensayo con un fallo reproducible de test y abrir PR usando el flujo de Filigranas (`pr_draft` / `create_pr_with_reconcile`). Repetir la llamada para confirmar reconciliación idempotente (1 sola PR abierta, sin duplicados).
  2. Consultar diagnóstico CI y confirmar clasificación `CodeOrTest` (`autofix_eligible: true`) para el `headRefOid` vigente.
  3. Empujar corrección en nuevo SHA; confirmar invalidación de intentos del SHA anterior (`stale`) y comprobar que un hallazgo SARIF `error` abierto sobre el nuevo SHA bloquea la puerta de publicación/fusión (`health::gate_summary`).
  4. Con checks verdes y 0 errores SARIF, completar revisión y merge (`pr_review_merge_number` / `pr_merge_number`) con aprobación SHA-bound.
  5. Verificar en logs y SQLite que el token de GitHub nunca aparece y que ante `HTTP 429` o error de API se activa cooldown y se cancela la reserva `automation` sin confundirlo con fallo de CI.
- **Resultado esperado:** 0 PR duplicadas; clasificación CI fiel al estado real; puerta SARIF ligada al SHA exacto; merge solo tras aprobación y checks verdes; 0 fugas de token.
- **Evidencia:** URL de la PR de ensayo en el repo de pruebas, JSON de diagnóstico CI y log de reconciliación.
- **Criterio de fallo:** PR duplicada, fusión con SHA distinto o con error SARIF abierto, o bucle de llamadas ante rate-limit.
- **Limpieza:** Borrar la rama de ensayo en el repositorio de pruebas y revocar el PAT temporal al terminar la certificación.

---

## 5. Recorrido completo extremo a extremo (`entrega_integrada`)

### CERT-E2E-01 · Cadena completa sobre un mismo `head_sha` (sin producción)

- **ID:** `CERT-E2E-01` (`AU-04`, `AU-05`, `DP-02`, `CF-03`, `QA-05`, `CI-01`)
- **Estado:** la receta no puede ejecutarse con destinos reales mientras las puertas de Jev estén cerradas. `ensayo.mjs recorrido` encadena los comandos equivalentes lanzados por una persona, pero **no certifica la receta**.
- **Precondición:** Todas las pruebas individuales anteriores en verde en infraestructura real (`CERT-VAULT-01`, `CERT-KS-01`, `T67`–`T74`, `CERT-CF-01`–`02`, `CERT-QA-01`–`02`, `CERT-GH-01`; `CERT-SBX-01` si el paso `aislar` usa `sbx`). Proyecto de ensayo con Encargo admitido y política de staging activa. **Nunca apunta a producción.**
- **Pasos:**
  1. Consultar estado inicial de integraciones con `integrations_status(project)` y del recorrido con `integrations_journey(project, encargoId)`.
  2. Ejecutar paso a paso la receta `entrega_integrada` sobre un único commit `head_sha`:
     - `aislar` (`sandbox.create` si está habilitado en host soportado)
     - `implementar` (cambio sintético inocuo hecho a mano, sin modelo, en rama de ensayo, p. ej. versión/texto en `/health`)
     - `qa` (`browser_qa.run` sobre el build local/staging)
     - `ci` (`github.ci` verificando checks verdes del mismo `head_sha`)
     - `staging` (`coolify.deploy_staging` desplegando el mismo `head_sha` en Coolify de ensayo)
     - `dns` (`cloudflare.apply_dns` — exige revisión `integrations_review` + aprobación explícita de un solo uso `integrations_approve`)
     - `verificar` (`cloudflare.verify` comprobando DNS + TLS + revisión real servida)
  3. Verificar que cada paso conserva una única reserva en `automation_actions` y que todos los eslabones comparten el mismo `head_sha` completo.
  4. Al concluir, probar `integrations_cancel` / kill-switch para confirmar parada limpia.
- **Resultado esperado:** Todos los pasos de `entrega_integrada` completan en orden sobre el mismo `head_sha`; el paso `dns` se detiene esperando aprobación humana y solo avanza tras aprobar; ninguna acción toca producción; la URL de staging responde con la revisión exacta desplegada y certificado TLS válido.
- **Evidencia:** Salida de `integrations_journey` con los IDs de acción, SHA único en todos los eslabones, capturas de verificación TLS/health y registro de aprobación DNS.
- **Criterio de fallo:** Salto de aprobación en DNS, discrepancia de `head_sha` entre CI/staging/verificación, doble reserva en `automation_actions` o cualquier efecto en producción.
- **Limpieza:** Eliminar registro DNS de ensayo, restaurar app de staging a versión base, borrar rama de ensayo y desactivar cualquier permiso temporal del proyecto.

---

## 6. Plantilla de resultados de certificación

> **Regla de validez:** Marca el nivel real de ejecución en la columna **Entorno**. Solo las filas con **`infraestructura real`** y estado **`APROBADO`** cuentan para certificar H4. Las filas en `mock` o `loopback` deben quedar explícitamente marcadas como **No certifica**.

| Fecha | Commit SHA | Ejecutor | SO / Equipo |
|---|---|---|---|
| `YYYY-MM-DD` | `<sha>` | `<nombre>` | `<Windows 11 / macOS 14+>` |

| ID Prueba | Integración / Área | Entorno (`mock` / `loopback` / `infraestructura real`) | Estado (`PENDIENTE` / `APROBADO` / `FALLO` / `BLOQUEADO` / `NO EJECUTADO`) | Métrica clave (latencia / muestras) | Evidencia (ruta local o enlace sin secretos) | ¿Certifica? (`SÍ` solo si `infraestructura real` + `APROBADO`) |
|---|---|---|---|---|---|---|
| `CERT-VAULT-01` (Win) | Llavero Windows | `infraestructura real` | `APROBADO` | 1280 B guardados, reemplazados y borrados | [Ensayo del 16 de diciembre](#ensayos-de-windows-del-16-de-diciembre) | `SÍ` |
| `CERT-VAULT-01` (Mac) | Llavero macOS | `infraestructura real` | `PENDIENTE` | 1280 B roundtrip | | `NO` |
| `CERT-KS-01` | Kill-switch y aprobaciones | `infraestructura real` | `PENDIENTE` | parada ≤ 10 s | | `NO` |
| `T67` | Coolify (conexión/SSRF) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `T68` | Coolify (descubrimiento/env) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `T69` | Coolify (SHA/prod gate) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `T70` | Coolify (reconciliación) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `T71` | Coolify (deploy/health/p95) | `infraestructura real` | `PENDIENTE` | N=10, p95 ≤ 30 s | | `NO` |
| `T72` | Coolify (rollback) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `T73` | Coolify (diagnóstico/fix) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `T74` | Coolify (presupuesto/cancel) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `CERT-CF-01` | Cloudflare (`T93`–`T94`) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `CERT-CF-02` | Cloudflare (`T95`–`T99`) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `CERT-RM-01` | Remote (`T56`–`T57`) | `infraestructura real` | `PENDIENTE` | revocación < 1 s | | `NO` |
| `CERT-RM-02` | Remote (`T58`–`T65`) | `infraestructura real` | `PENDIENTE` | N=100 p95 ≤ 250 ms; N=5 rec ≤ 5 s | | `NO` |
| `CERT-SBX-01` | Sandboxes (`T75`–`T76`, `T78`) | `infraestructura real` | `PENDIENTE` | host Docker intacto | | `NO` |
| `CERT-SBX-02` | Sandboxes (`T77`, `T80`–`T83` y barrera de `T79`) | `infraestructura real` | `PENDIENTE` | sin modelo | | `NO` |
| `T79` (turno con modelo) | Claude dentro de `sbx` | — | `NO EJECUTADO` | por decisión del usuario (sin gasto) | | `NO` |
| `CERT-QA-01` | Browser QA (`T84`–`T87`) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `CERT-QA-02` | Browser QA (`T88`–`T92`) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `CERT-GH-01` | GitHub y CI (`GH-01`, `CI-01`–`03`) | `infraestructura real` | `PENDIENTE` | — | | `NO` |
| `CERT-E2E-01` | Recorrido `entrega_integrada` | `infraestructura real` | `PENDIENTE` | 1 SHA extremo a extremo | | `NO` |

### Resumen de cierre (solo rellenar tras ejecutar en infraestructura real)

- **Pruebas en `infraestructura real` aprobadas:** `1 / 21` en esta matriz (`T79` con modelo va aparte: no ejecutado)
- **Pruebas en `mock` / `loopback`:** no contabilizadas para certificación.
- **Bloqueantes abiertos:**
  - Instancia Coolify de staging (issue #173).
  - Zona DNS de ensayo y token scoped en Cloudflare.
  - Pareja real Mac host + ThinkPad Windows en LAN privada (`RM-06`).
- **No ejecutado por decisión del usuario (sin gasto):** turno real con modelo dentro de `sbx` (`T79`). El gate que dependa de él sigue sin declararse.
- **Declaración:** Este documento **no** declara superados `G-H4` ni `G-OA3`.


### Ensayos de Windows del 16 de diciembre

Revisión de la rama de ensayo `12f106d`, basada en `main@b13467a`.

- `CERT-VAULT-01` (Windows): `integrations::secrets::tests::real_os_vault_roundtrip` pasó en el Administrador de credenciales, con un identificador de prueba único. Resultado: `VAULT_ROUNDTRIP save=true replace=true delete=true`.
- Browser QA: `real_public_https_browser` pasó con Chromium real, la resolución pública fijada a la IP autorizada y una lectura de `https://example.com`. Los tres casos de `browserQaRuntime.test.ts` también pasaron con Chromium real sobre la web sintética local. El ciclo detectó el fallo, verificó la corrección, capturó los dos temas y bloqueó la redirección al puerto ajeno, con cero accesos al destino no autorizado. Falta el recorrido completo en staging, con intervención del usuario y reinicio del proceso, para certificar `CERT-QA-01` y `CERT-QA-02`.

- GitHub: las tres pruebas de lectura del backend pasaron, incluida la PR fusionada de [fallo y recuperación del repositorio de ensayo](https://github.com/ProyectoGT/filigranas-h4-ensayo-ci/pull/1). La observación devolvió el SHA de la rama y el check verde. También se confirmó que `main` exige `ci-check`. Falta repetir con esta revisión el flujo de publicación, fallo, recuperación y merge para certificar `CERT-GH-01`.
