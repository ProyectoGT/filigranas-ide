# FILIGRANAS 2.0 · PLAN MAESTRO DE TRANSFORMACIÓN

**Versión:** 1.0 (Aprobada para inicio de H0)  
**Fecha:** 2026-12-06  
**Línea base auditada (HEAD):** `39f37c20fe9a38cf8feb0951dc69e918e3534052` (rama de integración `fix/lote-correcciones` / `main`)  
**Rol autor:** Arquitecto Jefe de Transformación de Filigranas 2.0  
**Matriz complementaria obligatoria:** [`MATRIZ_TRAZABILIDAD_189.md`](./MATRIZ_TRAZABILIDAD_189.md) (trazabilidad individual de `HALL-001` a `HALL-189`)

---

## 1. Control de Versión, Mandato y Principios No Negociables

### 1.1 Control de fuentes reconciliadas

Este Plan Maestro reconcilia y gobierna de forma vinculante cuatro fuentes autoritativas sobre el estado real verificado en HEAD `39f37c20fe9a38cf8feb0951dc69e918e3534052`:

| Fuente | Alcance cuantitativo | Ubicación |
| :--- | :--- | :--- |
| **Gran Auditoría Integral 2026-12** | **189 hallazgos canónicos** (`HALL-001`–`HALL-189`), 8 dominios | `docs/auditoria-2026-12/` |
| **Especificación Maestra Workspace v1.3** | **71 requisitos** (`VT-01`, `WS-01..05`, `IN`, `CH`, `Q`, `MD`, `TK`, `AU`, `ST`, `GH`, `BR`, `ED`, `OR`, `CI`, `UI`, `RM`, `DP`, `SB`, `QA`, `CF`, `AR`, `SEC`, `NF`) y **124 escenarios** (`T00`–`T123`) | `docs/consolidacion/FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md` |
| **Especificación Ingeniería Agéntica v1.0 / v1.1** | **36 requisitos** (`AE-01`–`AE-36`) y **48 escenarios** (`AE-T01`–`AE-T48`), gates `GAE-0`–`GAE-5` | `docs/ingenieria-agentica/ESPECIFICACION.md` |
| **Contraluz VI · Resonancia + Semáforo macOS** | Identidad visual aprobada, prueba píxel a píxel (`tests/fidelidad/comparar.mjs`) y geometría macOS obligatoria | `docs/contraluz/README.md`, `src-tauri/resources/skills/design-loop/references/semaforo-macos.md` |

### 1.2 Mandato de Producto (Reglas No Negociables)

Ante cualquier contradicción entre recomendaciones de poda de la auditoría y el Mandato de Producto, **prevalece el Mandato de Producto**:

1. **Workspace como centro absoluto del producto:** toda sesión, objetivo, agente, artefacto, revisión, terminal, navegador, sandbox y despliegue pivota sobre el Workspace activo sin crear fuentes de verdad paralelas.
2. **Identidad visual de Contraluz intacta:** se conservan obligatoriamente los **3 temas** (*Papel mineral*, *Grafito*, *Negro profundo*), *AmbientField*, *Liquid Glass*, modo *Focus*, la consola inferior, el telar, «Te esperan» y la **norma obligatoria del semáforo macOS** (`trafficLightPosition: { x: 16, y: 16 }`, botones de ~14 pt, 23 pt entre centros, reserva de 48 pt en cabecera lateral, reaplicación al redimensionar/recuperar foco/salir de pantalla completa).
3. **Rust y Tauri 2 como base tecnológica:** el núcleo local nativo en Rust + Tauri 2 se consolida, modulariza y endurece; no se migra a Electron ni a runtimes dependientes de la nube.
4. **Capacidades troncales obligatorias:** se conservan y llevan a nivel de producción **Brain**, **Jev**, **Larry**, **Studio**, **Flow** y **Project Manager (PM)**.
5. **Ingeniería agéntica como elemento diferencial:** Engineering Mode (`AE-01..36`) deja de ser una capa desconectada para integrarse como disciplina viva y proporcional al riesgo en el núcleo del Workspace.
6. **Capacidades estratégicas de ejecución, movilidad, QA y entrega:** se conservan obligatoriamente **Remote (`remote_pairing`)**, **Docker Sandboxes (`sandbox`)**, **Browser QA (`browser` / `qa_policy`)**, **Coolify (`coolify`)** y **Cloudflare (`cloudflare`)**.
7. **Prohibición de podas cosméticas:** **NO** se eliminan funcionalidades del producto simplemente para reducir líneas de código (LOC), número de tablas SQLite o número de comandos IPC. Solo se elimina código muerto verificado, fixtures de prueba incrustados en `src-tauri/src/`, documentación obsoleta y recursos ajenos embebidos sin permiso (como los 2,1 MB de guías de Apple Xcode en el bundle base).
8. **Prohibición de rebajar garantías de aislamiento:** **NO** se sustituyen **Docker Sandboxes (`sbx`)** por worktrees Git ni se rebajan las garantías de aislamiento. Un worktree Git separa ramas/checkouts entre agentes escritores; un Docker Sandbox (`sbx`) proporciona aislamiento de microVM para ejecución de contenedores y servicios de desarrollo/QA. Ambas capas son complementarias y nunca intercambiables.

### 1.3 Propuestas de la Auditoría Descartadas Justificadamente

La auditoría de diciembre de 2026 aportó un diagnóstico forense de enorme precisión, pero sus capítulos 1, 9, 11 y 12 propusieron recortes de alcance que contradicen el Mandato de Producto. Quedan **descartadas justificadamente**:

| Propuesta de la auditoría | Hallazgos origen | Motivo de descarte por Mandato | Resolución adoptada en Filigranas 2.0 |
| :--- | :--- | :--- | :--- |
| **Eliminar `cloudflare.rs` del producto / del core** | `HALL-055`, `HALL-138`, `HALL-161` | Cloudflare (DNS/TLS con escritor único y tokens scoped) es capacidad estratégica no negociable (`CF-01..04`). | **Conservar y blindar:** en **H0** se cierran SSRF/`file://`/flag injection y tokens en claro; en **H4** se modulariza bajo contrato seguro y se verifica contra zona de ensayo real. |
| **Eliminar `coolify.rs` del producto / del core** | `HALL-056`, `HALL-138`, `HALL-160` | Coolify (despliegue verificado, logs, rollback, autofix) es capacidad estratégica no negociable (`DP-01..05`). | **Conservar y blindar:** en **H0** se exige HTTPS verificable, anti-SSRF y tokens en llavero OS; en **H4** se modulariza bajo contrato seguro y se certifica contra instancia de ensayo real. |
| **Eliminar o relegar `remote_pairing.rs` fuera del producto** | `HALL-162`, `HALL-175` | Remote (`RM-01..06`, continuidad Mac–Windows) es capacidad estratégica no negociable. | **Conservar y reconstruir:** hardening criptográfico y de `terminal:write` en **H0**; extracción a runtime/daemon desacoplado con mTLS (`RM-04`) y certificación Mac–ThinkPad (`RM-06`) en **H4–H5**. |
| **Sustituir Docker Sandboxes (`sbx`) por worktrees + OS sandbox** | `HALL-180` (interpretación reductora), Cap. 1 §1.5 | Un worktree no es un sandbox de contenedores (`SB-01..06`). Rebajar el aislamiento de microVM viola el Mandato y v1.3 §1.2. | **Doble capa complementaria:** worktrees por objetivo para evitar colisiones Git entre agentes (**H3**) + **Docker Sandboxes (`sbx`)** obligatorios para entornos/contenedores nuevos (**H0** hardening de montajes + **H4** flujo E2E nativo). |
| **Podar Jev, Studio o Browser QA para reducir LOC/tablas/IPC** | `HALL-158`, `HALL-163`, `HALL-164`, `HALL-175` | Jev, Studio y Browser QA son capacidades estratégicas y troncales obligatorias. | **Consolidar / Reconstruir:** Jev se simplifica sin `curl` (**H1**); Studio unifica sus 4 submódulos y saca PNGs de SQLite (**H4**); Browser QA reemplaza el hack `on_document_title_changed` por runtime real aislado (**H4**). |
| **Tesis general de poda centrífuga (−30% LOC, −45% IPC eliminando integraciones)** | `HALL-175`, Cap. 11–12 | Reducir métricas de volumen a costa de amputar el producto viola la regla de no eliminar funcionalidades por LOC/tablas/IPC. | **Modularidad sin amputación (ADR-T04 y ADR-T05):** la complejidad se controla mediante crates/módulos con fronteras estrictas, feature flags de degradación limpia (`AR-05`) y contratos IPC tipados, conservando el 100% de capacidades estratégicas. |

---

## 2. Reconciliación Integral de Especificaciones y Contradicciones

El contraste cruzado de Workspace v1.3 (71 req / 124 esc), Ingeniería Agéntica v1.0/v1.1 (36 req / 48 esc), Contraluz VI y los 189 hallazgos sobre HEAD `39f37c20` revela cinco familias estructurales de desalineación que este Plan Maestro resuelve:

### 2.1 Contradicciones activas

1. **Contradicción epistémica en cumplimiento v1.3 (`HALL-151`, `HALL-179`):** `docs/consolidacion/IMPLEMENTACION_Y_EVIDENCIAS.md §8.5` declara `53/71` requisitos cumplidos, mientras la matriz independiente `qa-v13-48134ab/matriz.json` certifica **`0/71 correcto`, `68 parcial`, `2 defectuoso` (`WS-01`, `WS-03`) y `1 N/A` (`CF-05`)**. En Ingeniería Agéntica, `IMPLEMENTACION_Y_EVIDENCIAS.md` declara `GAE-0..3` verificados mientras lista `21/36` requisitos como `pendiente`. **Resolución:** se anulan las declaraciones optimistas; la única fuente autoritativa pasa a ser la cadena auditable de la Sección 6.
2. **Contradicción de seguridad por defecto (`HALL-057`, `HALL-058`, `HALL-075`):** Workspace v1.3 §1.2 exige «Autonomía con límites; un worktree no es un sandbox», pero `autoapprove.rs` arranca en `Mode::Full` ("Control total") en el host sin microVM y `Mode::ReadOnly` permite leer fuera de `cwd` (`~/.ssh`, `filigranas.db`, `gh auth token`). **Resolución:** `Mode::Ask` *fail-closed* por defecto en host en **H0**.
3. **Contradicción de arquitectura de UI (`HALL-001`, `HALL-109`, `HALL-152`, `UI-03`):** Workspace v1.3 `UI-03` aún menciona «Trama y Contraluz», aunque `Trama` fue eliminado el 30/11/2026 (`docs/contraluz/README.md`). A la vez, `contraluz/README.md` prohibía tocar `contraluz.css`, lo que obligó a apilar 6 capas CSS superpuestas (`5.072 LOC`, `102 !important`), rompiendo `.th-dark` en Ajustes (`HALL-112`) y reduciendo la cabecera a 46 px / 34 px en Focus en contra de la norma de 48 pt del semáforo macOS (`HALL-109`). **Resolución:** Contraluz es la única interfaz oficial; en **H2** se separa definitivamente el Artifact de referencia del producto manteniendo 100% fidelidad visual verificada y cumpliendo 48 pt macOS.
4. **Contradicción de runtime independiente (`RM-04`, `WS-04`, `HALL-162`, `HALL-187`):** `RM-04` exige que el runtime del host no muera al cerrar la ventana, pero `ADR-001_RUNTIME.md:19` admite que cerrar Tauri mata todos los procesos (y `RunEvent::Exit` deja procesos huérfanos en `HALL-031`). **Resolución:** cierre determinista sin huérfanos en **H0**, snapshot+deltas con cursor real en **H1** y daemon/supervisor desacoplado en **H4**.

### 2.2 Duplicidades detectadas

| Dominio | Sistemas duplicados en HEAD `39f37c20` | Consolidación objetivo | Entrega |
| :--- | :--- | :--- | :---: |
| **Trabajo / Tareas / Aislamiento** | `tasks.rs` + `work.rs` + `runs.rs` + `isolate.rs` + `writer_lease.rs` + `engineering_flow.rs` (`11.591 LOC`) | Un único modelo de Objetivo/Workspace (`work` + `isolate` unificados), un solo motor de cola (`runs`), Flow (`tasks`) como grafo de tareas y `engineering` como contrato de gobernanza sobre los mismos objetos (sin segundo gestor). | **H1 / H3** |
| **Handoff entre proveedores** | `handoff.rs` (239 LOC, sin techo ni máquina de estados) vs `handoff_tx.rs` (348 LOC, transaccional) | Retirar el camino legado y dejar únicamente el motor transaccional verificable `handoff_tx`. | **H3** |
| **Studio / Design Loop** | `design.rs` (759), `design_components.rs` (159), `studio_artifacts.rs` (417), `designCanvasModel.ts` | Unificar bajo un único subsistema `studio` con almacén de capturas en disco (fuera de BLOBs SQLite). | **H4** |
| **GitHub / PR / Entrega** | `pr.rs` (942), `github_pr.rs` (1.076), `github.rs` (132), `larry.rs` (528), `delivery_auto.rs` (728), `post_merge.rs` (703) | Unificar en subsistema `delivery` cohesivo con Larry en Rust puro y aprobaciones SHA-bound únicas. | **H3 / H4** |
| **Puentes frontend y CSS** | `ajustes.ts` + `ajustes6.ts`, `consolidacion.ts` + `consolidacion6.ts`; 13 hojas CSS (`5.072 LOC`) | Un único módulo por dominio (**H1**) y 1 sistema de tokens Contraluz sin `!important` (**H2**). | **H1 / H2** |
| **Promoción de ideas** | `inbox_promote` (`inbox.rs`) vs `engineering_promote_inbox` (`engineering_flow.rs`) | Una sola operación transaccional con contexto opcional de contrato de ingeniería. | **H3** |

### 2.3 Implementaciones incompletas

- **Validación nativa Windows (0 % en P0–P6, `RM-06`, `v1.3`, `HALL-145`, `HALL-166`):** toda la certificación de Windows (WebView2, `CredReadW`, PTY, Git, Remote cliente, firma Authenticode) está pendiente; se incorpora humo en CI en **H1** y aceptación nativa integral en **H5**.
- **Presupuestos no funcionales `NF-01` (`HALL-167`):** sin baseline nativo, sin soak de 8 h (`T50`) ni benchmark (`T53`).
- **Integraciones externas probadas solo contra mocks loopback (`DP-01..05`, `CF-01..04`, `SB-01..06`, `RM-02..06`):** requieren verificación contra entornos de ensayo reales en **H4**.
- **Browser QA (`QA-01..06`, `HALL-163`):** implementa un hack sobre `on_document_title_changed` en lugar de un runtime aislado con trazas reales de red/consola.
- **Brain (`HALL-099`, `HALL-100`):** solo recuperación léxica FTS5 en turno 1 (máx. 6 notas) y sin importador/exportador real de Obsidian/Markdown.

### 2.4 Regresiones activas en HEAD `39f37c20`

1. **Migraciones SQLite fuera de `SCHEMA_VERSION` (`HALL-032`, `HALL-150`, violación directa de `AR-03` y `AE-31`):** `db.rs:87-103` ejecuta 14 migraciones v1.3 repetidas en cada arranque y 3 migraciones `engineering*` sin versión, sin transacción y sin backup WAL. **Prioridad H0.**
2. **Cuatro bugs funcionales por `S: any` (`HALL-004`):** `v13.ts:365` (`backendId` → `null` en steer), `v13.ts:790` (`perm` → `'ask'` en handoff), `v13.ts:572-584` (resumen vacío), `actividad.ts:409` (`ses.proj`). **Prioridad H0.**
3. **Colisión `.th-dark` en Ajustes (`HALL-112`):** destruye la tarjeta de tema «Grafito». **Prioridad H0.**
4. **Bug `decide_inference` en Brain (`HALL-101`):** deja `share = false` al aprobar y las notas sustituidas consumen slots del límite de 6. **Prioridad H0.**
5. **Enrutamiento Codex con modelos ficticios (`HALL-094`):** `routing.rs:54-60` busca `gpt-6-luna`, `gpt-6.2-sol`, `fable`. **Prioridad H0.**
6. **Deadlock irrecuperable ACP (`HALL-080`):** al cambiar el catálogo de modelos o `thought_level`. **Prioridad H0.**

### 2.5 Capacidades desconectadas del runtime o la UI

- **`engineering*.rs` (5.400 LOC, `HALL-089`, `HALL-090`, `HALL-171`):** 10 comandos sin UI, 1 sola llamada desde Rust (`delegate.rs:347`) cuyo retorno se descarta con `let _ =`, y `pr.rs` ignora sus gates. **Se cablea integralmente en H3.**
- **`larry.rs` + `delivery_auto.rs` + `post_merge.rs` (1.959 LOC, `HALL-103`):** 0 invocadores en la UI de producción. **Se reintegra en H3.**
- **`quota_policy.rs` (557 LOC, `HALL-092`) y `context_economy.rs` (324 LOC, `HALL-097`):** nunca invocados por los adaptadores de proveedores. **Se conectan en H3.**
- **`cross_review.rs` (269 LOC, `HALL-091`):** registro manual desconectado del flujo de commits/PRs. **Se integra en H3.**
- **`shortcutScope.ts` (`HALL-117`), `update_blockers` (`HALL-134`), `work_create_isolated` (`WS-01`):** código existente pero sin cablear en la interfaz. **Se conectan en H1–H2.**

---

## 3. Resumen de Disposición de los 189 Hallazgos

La asignación completa, hallazgo por hallazgo (`HALL-001` a `HALL-189`), con requisito vinculado, entrega, justificación y estado inicial de H0 reside en [`MATRIZ_TRAZABILIDAD_189.md`](./MATRIZ_TRAZABILIDAD_189.md).

### 3.1 Distribución exacta por Disposición

| Disposición | Hallazgos | % | Significado operativo |
| :--- | :---: | :---: | :--- |
| **Corregir** | **97** | 51,3 % | Defectos de seguridad, concurrencia, persistencia, UX/A11y, plataforma o bugs funcionales a reparar. |
| **Consolidar** | **50** | 26,5 % | Duplicidades y fragmentaciones que se unifican bajo contratos modulares **conservando todas las capacidades del Mandato**. |
| **Reconstruir** | **24** | 12,7 % | Capas con techo estructural demostrado (`especimen.js`/monkey-patching, streaming O(N²), proyección `WS-04`, Brain híbrido, Browser QA real, Remote daemon). |
| **Descartar justificadamente** | **8** | 4,2 % | 3 propuestas de poda rechazadas por Mandato (`HALL-160`, `HALL-161`, `HALL-175`) + 5 hallazgos positivos/activos a conservar (`HALL-028`, `HALL-088`, `HALL-104`, `HALL-176`, `HALL-184`). |
| **Eliminar** | **6** | 3,2 % | Exclusivamente código muerto confirmado (`HALL-007`, `HALL-040`), fixtures de test en `src-tauri/src/` (`HALL-165`), docs obsoletas (`HALL-173`) y 2,1 MB de guías Xcode del bundle base (`HALL-140`, `HALL-159`). |
| **Investigar** | **4** | 2,1 % | Spikes técnicos medidos previos a decisión irreversible (`HALL-071`, `HALL-147`, `HALL-149`, `HALL-188`). |
| **TOTAL** | **189** | **100,0 %** | **Cobertura íntegra 189 / 189.** |

### 3.2 Distribución exacta por Entrega (`H0`–`H5` y `N/A`)

| Entrega | Crítica | Alta | Media | Baja | Total |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`H0` — Seguridad y contención** | 11 | 15 | 12 | 1 | **39** |
| **`H1` — Consolidación del núcleo** | 2 | 21 | 23 | 7 | **53** |
| **`H2` — Workspace y arquitectura frontend** | 7 | 19 | 17 | 4 | **47** |
| **`H3` — Ingeniería agéntica real** | 3 | 15 | 4 | 0 | **22** |
| **`H4` — Integraciones modulares** | 1 | 3 | 8 | 1 | **13** |
| **`H5` — Aceptación definitiva** | 2 | 2 | 1 | 2 | **7** |
| **`N/A` — Descartados / Conservados** | 1 | 3 | 2 | 2 | **8** |
| **TOTAL** | **27** | **78** | **67** | **17** | **189** |

> *Nota de trazabilidad:* La severidad de cada fila refleja exactamente la ficha individual de su capítulo en la auditoría (`SPEC` declara 3 Críticas en Cap. 9 frente a 1 en la tabla agregada del Cap. 1).

---

## 4. Hoja de Ruta en 6 Entregas (`H0` a `H5`)

```mermaid
flowchart LR
    H0["H0: Seguridad y contención (39 hallazgos)"] --> H1["H1: Consolidación del núcleo (53 hallazgos)"]
    H1 --> H2["H2: Workspace y frontend Contraluz v2 (47 hallazgos)"]
    H1 --> H3["H3: Ingeniería agéntica real (22 hallazgos)"]
    H2 --> H3
    H2 --> H4["H4: Integraciones modulares (13 hallazgos)"]
    H3 --> H4
    H4 --> H5["H5: Aceptación definitiva macOS + Win (7 hallazgos)"]
```

---

### H0 — Seguridad y contención

- **Propósito:** Eliminar toda vulnerabilidad crítica/alta explotable, detener la corrupción de datos y congelaciones del backend, cerrar bugs funcionales activos en producción y asegurar la cadena de actualización **sin eliminar ninguna capacidad estratégica**.
- **Alcance (39 hallazgos):** `HALL-004`, `HALL-005`, `HALL-022`, `HALL-029`, `HALL-031`, `HALL-032`, `HALL-033`, `HALL-041`, `HALL-050`, `HALL-055`–`HALL-070`, `HALL-072`–`HALL-076`, `HALL-080`, `HALL-094`, `HALL-101`, `HALL-112`, `HALL-130`, `HALL-135`, `HALL-138`, `HALL-142`, `HALL-150`.
- **Dependencias:** Ninguna (arranca sobre HEAD `39f37c20` en worktree aislado).
- **Requisitos vinculados:** `SEC-01`, `AR-02`, `AR-03`, `AE-31`, `WS-02`, `WS-05`, `Q-01`, `MD-01`, `MD-02`, `TK-01`, `CF-01..04`, `DP-01..05`, `SB-01..06`, `RM-02..03`, `RM-05`, `GH-01`, `BR-01`, `CH-03`, `ED-01`, `AU-04`, `AR-05`, `Contraluz VI`.
- **Pruebas exigidas:**
  - Batería adversa de seguridad en Rust: intentos de SSRF, `file://`, flag injection (`-K`, `--output`) en `cloudflare.rs` y `coolify.rs`; escape de `cwd` hacia `~/.ssh`, `~/.aws`, `filigranas.db` y `gh auth token` en `Mode::ReadOnly`; escape de symlink en `sandbox.rs` y `paths.rs`; `terminal:write` sin lease en `remote_pairing.rs`; URLs maliciosas y `BilalGates` en `updates.rs`.
  - Test de migración SQLite atómica v3 → v4 con simulación de fallo intermedio y rollback + verificación de backup WAL `0o600`.
  - Test de integración de `RunEvent::Exit` (0 procesos huérfanos `ptys`/`codex`/`claude`/`RemoteRuntime`).
  - Tests de regresión para los 4 bugs de `S: any`, fuga de `setInterval` en `terminales.ts`, deadlock ACP, `routing.rs`, `decide_inference` en Brain y captura visual de Ajustes tema Grafito (`.th-dark`).
  - `cargo test --lib`, `cargo clippy -- -D warnings`, `pnpm test`, `pnpm build`.
- **Presupuestos:**
  - **Seguridad:** 0 vulnerabilidades abiertas con CVSS ≥ 7,0; 0 tokens de Cloudflare/Coolify expuestos al WebView; `filigranas.db` con permisos `0o600`; default `Mode::Ask` en host.
  - **Latencia:** `isolate::session_integrate` mantiene `Mutex<Connection>` ≤ 5 ms (0 ms durante subprocesos Git); `busy_timeout = 5000 ms`.
  - **Memoria/Estabilidad:** 0 líneas RPC > límite configurado (`MAX_LINE_BYTES`); 0 fugas de `setInterval` al abrir/cerrar 20 terminales.
- **Riesgos y mitigaciones:**
  - *Fricción UX al cambiar default de `Mode::Full` a `Mode::Ask`:* mostrar banner claro en primera sesión permitiendo elegir explícitamente modo por sesión o ejecutar en Docker Sandbox (`sbx`).
  - *Migración de tokens existentes de Cloudflare/Coolify:* migración silenciosa al llavero del SO en el primer arranque con limpieza segura del campo antiguo en SQLite.
- **Plan de migraciones:**
  - Incrementar `SCHEMA_VERSION` a `4` en `db.rs`. Antes de migrar: crear copia de seguridad en modo WAL (`VACUUM INTO` o `backup` API de SQLite) con permisos `0o600`. Encapsular en una única transacción `IMMEDIATE` las tablas v1.3 y las 3 familias `engineering*` (`engineering`, `engineering_flow`, `engineering_evidence`), eliminando su ejecución repetida fuera de versión. Todos los datos existentes del usuario se preservan intactos.
- **Estrategia de Rollback:**
  - Si falla la migración v3 → v4, SQLite revierte la transacción y la app restaura automáticamente el backup pre-migración `filigranas.db.bak-v3`.
  - Cada parche de endurecimiento (`cloudflare`, `coolify`, `autoapprove`, `updates`, `isolate`) se entrega en commits atómicos por unidad funcional para revertir de forma aislada sin afectar al resto de H0.
- **Gate de Aceptación independiente (`G-H0`):**
  - Verificación independiente ejecutando los tests adversos de seguridad, la suite completa Rust/TS, comprobación de `0o600` en disco, prueba real de cierre sin procesos zombi y captura visual limpia de Ajustes (Grafito). Ninguna entrega posterior se libera a producción sin `G-H0` en verde.

---

### H1 — Consolidación del núcleo

- **Propósito:** Eliminar la contención estructural del backend Rust, consolidar motores solapados de persistencia/ejecución, retirar exclusivamente código muerto y recursos ajenos embebidos, establecer observabilidad estructurada, fijar los contratos base de la nueva dirección de orquestación (jerarquía de reglas, consolidación de roles y presupuestos de contexto sobre el motor actual, **sin crear un segundo motor**) y activar CI hermético en macOS + Windows.
- **Orquestación agéntica (`OA-H1`, propiedad del Agente 2 — cimientos y métricas fiables, en modo observar/sombra):**
  - **OA-H1.0 Línea base** (sobre `origin/main` @ `8797ab1`, previo a optimizaciones): S-OA1, banco de 24 encargos, ejecución A y suite dorada.
  - **OA-H1.1 Roles:** 8 claves en inglés con alias y etiquetas traducidas; `sessions.role_v2` y `sessions.especializacion`.
  - **OA-H1.2 Registro de skills:** esquema único, huella del proyecto, selección en sombra, `xcode` condicional y `tipo` por palabra completa con negación.
  - **OA-H1.3 Reglas y contexto:** jerarquía de **5 niveles** (Núcleo > Proyecto > Especificación > Encargo > Skills; usuario como fuente; Brain como evidencia con `brain_entries.regla = 1` en nivel 2), contradicciones eliminadas, políticas del núcleo en chats directos, compositor S1–S8, `context_manifests` y matriz S-OA5.
  - **OA-H1.4 Observabilidad de Jev:** `jev::planner` equivalente, `jev_decisions` al 100 %, retirada de modelos ficticios (`HALL-094`) y TypeSafe sin `curl`.
  - **G-OA1 ⊂ G-H1:** línea base antes de optimizar; `OA-T07`, `T08`, `T09`, `T14`, `T15`, `T18` y `T40`; diario al 100 % y manifiesto reproducible; suite dorada idéntica; v5 probada sobre bases pobladas; 0 regresiones; verificado por agente distinto del implementador.
- **Alcance (53 hallazgos):** `HALL-007`, `HALL-012`, `HALL-019`, `HALL-021`, `HALL-030`, `HALL-034`–`HALL-040`, `HALL-042`–`HALL-049`, `HALL-051`–`HALL-054`, `HALL-071`, `HALL-077`, `HALL-078`, `HALL-081`, `HALL-082`, `HALL-085`, `HALL-095`, `HALL-102`, `HALL-111`, `HALL-117`, `HALL-131`–`HALL-134`, `HALL-136`, `HALL-140`, `HALL-147`, `HALL-148`, `HALL-151`, `HALL-154`–`HALL-156`, `HALL-159`, `HALL-164`, `HALL-165`, `HALL-168`, `HALL-169`, `HALL-173`, `HALL-179`.
- **Dependencias:** `G-H0` aprobado.
- **Requisitos vinculados:** `AR-01`, `AR-02`, `AR-03`, `AR-04`, `AR-05`, `WS-01`, `WS-02`, `WS-04`, `WS-05`, `ED-01`, `MD-01`, `TK-01`, `VT-01`, `NF-01`, `SEC-01`, `AE-11`, `AE-28`, `Semáforo macOS`.
- **Pruebas exigidas:**
  - Suite de concurrencia sobre el nuevo pool SQLite R/W (lectores paralelos bajo escritura intensiva + verificación de orden de locks sin deadlocks).
  - Pruebas de `WS-04` (snapshot + deltas con cursor y rehidratación idempotente tras reconexión).
  - Pruebas de `shortcutScope.ts` sobre Monaco, xterm/PTY e IME (0 atajos secuestrados).
  - Prueba de semáforo macOS tras redimensionar, perder/ganar foco y salir de pantalla completa.
  - Job CI en `windows-latest` compilando y pasando tests Rust + smoke WebView2 + mock `CredReadW`.
  - `cargo audit` / `cargo deny` y `pnpm audit` integrados en `ci.yml`.
- **Presupuestos:**
  - **Concurrencia:** 0 comandos IPC bloqueando el hilo principal; latencia p95 de lectura SQLite bajo carga ≤ 15 ms.
  - **Arranque y tamaño:** `PRAGMA quick_check` en arranque (< 50 ms); reducción de `src-tauri/resources/` en ≥ 90% al mover las 2,1 MB de docs Xcode a extensión instalable bajo demanda.
  - **Estabilidad:** 0 `.unwrap()`/`.expect()` en rutas productivas bajo `panic = "abort"`; 100% errores backend vía `AppError` estructurado.
- **Riesgos y mitigaciones:**
  - *Regresión al unificar `isolate.rs` + `work.rs` y modularizar en Cargo workspace (ADR-T04):* mantener tests de contrato existentes intactos y migrar crate por crate con compilación verde en cada paso.
  - *Ruptura de Jev al retirar `curl`:* pruebas de contrato contra servidor loopback + fixture de credenciales en macOS Keychain y Windows Credential Manager.
- **Plan de migraciones:**
  - Migración `SCHEMA_VERSION` 4 → 5 con backup WAL previo: añadir índices críticos (`tasks`, `work`, `brain_graph`, `cross_review`), normalizar claves foráneas hacia `projects(path)` y políticas `ON DELETE`, y migrar `acp_transcripts` a tabla append-only sin pérdida de historiales existentes.
- **Estrategia de Rollback:**
  - Backup automático pre-v5; extracción de Xcode docs preservada en repositorio de extensiones para reinstalación inmediata; modularización Cargo mediante commits reversibles por crate.
- **Gate de Aceptación independiente (`G-H1`):**
  - CI verde en macOS + Windows, `0` comandos IPC síncronos bloqueantes en `src-tauri`, `0` módulos TS muertos ni fixtures en `src-tauri/src/`, `tracing` activo con rotación, proyección `WS-04` probada, **sub-gate `G-OA1` en verde** (`OA-T07`, `OA-T08`, `OA-T09`, `OA-T14`, `OA-T15`, `OA-T18`, diario `jev_decisions` y `context_manifests` reproducibles) y matriz de evidencias reconciliada sin contradicciones.

#### 4.2.1 Integración de Orquestación Agéntica v1.0 y Coordinación entre Agentes (`G-OA1 ⊂ G-H1`, `G-OA3 ⊂ G-H3`)

La especificación completa [FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md](./FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md) (`OA-01..OA-26`, `OA-NF-01..10`, `OA-T01..36`) queda integrada normativamente en H1 (`G-OA1`) y H3 (`G-OA3`) **sin crear ningún motor de ejecución paralelo** (reutiliza `runs.rs`, `tasks.rs`, `engineering_envelopes`, `handoff_tx.rs`, `capabilities.rs`, `jev/*` y `automation.rs`).

| Eje de Coordinación | Agente 1 (Integración Técnica y Coherencia Arquitectónica) | Agente 2 (Especificación de Orquestación Agéntica) | Contrato / Dependencia Compartida |
| :--- | :--- | :--- | :--- |
| **Gobierno de H1 (`G-H1` / `G-OA1`)** | Concurrencia Rust (`isolate.rs`, `RunEvent::Exit`, pool SQLite WAL `DbReadPool`), aislamiento `GIT_*` en `cli::command`, cliente HTTP Rust nativo `reqwest`+`rustls` en `jev/typesafe.rs` (`HALL-095`), aislamiento `S-OA5` en chat directo Claude, eventos de compactación `OA-T15` en adaptadores, bugs activos (`HALL-004`, `HALL-112`, `HALL-101`, `HALL-117`), `SCHEMA_VERSION = 6` (`jev_decisions`, `context_manifests`, `jev_pins`, columnas aditivas e índices con rollback `OA-NF-11`) y CI macOS + Windows. | Especificación normativa `OA-01..27`, catálogo de 8 roles (`OA-H1.4`), registro unificado de skills + huella (`OA-H1.2`), jerarquía de 5 niveles + compositor S1–S8 (`OA-H1.3`), banco de 24 encargos y línea base A (`OA-H1.0`). | Tablas `jev_decisions`, `context_manifests` y `jev_pins` en `db.rs` v6; esquemas `Intención`, `Encargo` (`engineering_envelopes`), `ContextManifest` y `DecisionJev`. |
| **Frontera H2 (Workspace / UI)** | Migrar Contraluz a framework reactivo (ADR-T01/T02) reservando huecos de UI para Equipo, Pulso y zona EQUIPO de consola sin implementar lógica de orquestación. | Validar contratos de vista (`OA-26`, `OA-T35`) para que H3 no reabra H2. | Bindings IPC tipados (`ADR-T03`) para `jev_decisions` y `context_manifests`. |
| **Gobierno de H3 (`G-H3` / `G-OA3`)** | Integración de `handoff_tx`, `writer_lease`, `engineering*`, `larry.rs` en Rust puro y Brain 2.0 híbrido + MCP en el binario principal. | Activación de `OA-H3.1..P7` (Jev T0/T1/T2, recetas sobre Flow, retirada de `REFRESH_TURNS` tras validación real de compactación, supervisor de progreso, ledger `jev_outcomes` y banco B frente a A). | Migración `SCHEMA_VERSION = 7` (`engineering_envelopes` v7, `jev_outcomes`, índice vectorial Brain). |

> [!WARNING]
> **Desviación de gobierno registrada (H1):** Las PR **#138** (`66ea54a`, Incremento 1) y **#140** (`23aa779`, Incrementos 2–3 de núcleo) se fusionaron en `main` antes de completar la aceptación conjunta `G-H1` + `G-OA1`. No se revierten automáticamente para preservar el historial verificado en CI; la **Draft PR #141** consolida la candidata final única de H1 + OA-H1 y, a partir de este punto, **ninguna entrega se fusiona sin superar formalmente su puerta de aceptación**.

---

### H2 — Workspace y arquitectura frontend

- **Propósito:** Separar definitivamente el Artifact de referencia (`reference/contraluz-iv2-resonancia.html`) del producto, erradicar `public/contraluz/especimen.js`, los 36 `montar*()`, las 28 regex `.replace()`, `S: any` y todo `innerHTML` destructivo; consolidar Contraluz en un único sistema de tokens (3 temas, AmbientField, Liquid Glass, Focus, consola inferior) con IPC tipado autogenerado y accesibilidad WCAG 2.2 AA.
- **Alcance (47 hallazgos):** `HALL-001`–`HALL-003`, `HALL-006`, `HALL-008`–`HALL-011`, `HALL-013`–`HALL-018`, `HALL-020`, `HALL-023`–`HALL-027`, `HALL-105`–`HALL-110`, `HALL-113`–`HALL-116`, `HALL-118`–`HALL-128`, `HALL-152`, `HALL-153`, `HALL-172`, `HALL-174`, `HALL-178`, `HALL-185`.
- **Dependencias:** `G-H1` aprobado + cierre de spikes de **ADR-T01** (framework reactivo), **ADR-T02** (Strangler Fig por vista) y **ADR-T03** (codegen IPC).
- **Requisitos vinculados:** `UI-01`, `UI-02`, `UI-03`, `WS-01`, `WS-03`, `WS-04`, `CH-01`, `CH-02`, `CH-03`, `Q-01`, `Q-02`, `ED-01`, `IN-01`, `IN-02`, `AR-01`, `AR-03`, `NF-01`, `SEC-01`, `AE-33..36`, `Contraluz VI`, `Semáforo macOS`, `WCAG 2.2 AA`.
- **Pruebas exigidas:**
  - Prueba de fidelidad visual (`tests/fidelidad/comparar.mjs`) actualizada para los 3 temas (*Papel mineral*, *Grafito*, *Negro profundo*), 5 vistas y resoluciones 960×700 y 1440×900.
  - Benchmark de streaming nativo: 500 turnos con 6 sesiones simultáneas a 300 ev/s manteniendo 60 fps y `input-to-paint p95 ≤ 50 ms`.
  - Auditoría automatizada WCAG 2.2 AA (axe-core + verificación teclado): contraste ≥ 4,5:1 en *Papel mineral*, targets interactivos ≥ 24 px, *focus trap* en Paleta/Sheets/diálogos, `prefers-reduced-motion`, ARIA en Atlas de Brain y toasts.
  - Cobertura unitaria ≥ 80 % en componentes y stores de UI; 0 `innerHTML` no sanitizados y 0 `any` en `src/`.
  - Paridad 100 % en compilación entre Rust, bindings IPC generados y `src/mock.ts`.
- **Presupuestos:**
  - **Latencia:** cambio caliente de workspace/hilo `p95 ≤ 150 ms`; `input-to-paint` compositor `p95 ≤ 50 ms`; render de delta de streaming `O(1)` (< 4 ms/frame).
  - **Tamaño:** CSS consolidado `< 120 kB` (0 `!important`, ≤ 8 niveles `z-index`); bundle JS inicial `< 250 kB` gzip con code-splitting por vista y editor/diff en carga diferida + Web Worker.
  - **Seguridad:** 0 sinks `.innerHTML` sin AST/sanitizador; CSP estricta sin `unsafe-inline`.
- **Riesgos y mitigaciones:**
  - *Deriva estética respecto a Contraluz:* cada vista migrada bajo Strangler Fig (ADR-T02) debe pasar captura comparativa antes de retirar su vista equivalente en `especimen.js`.
  - *Pérdida de preferencias de usuario en `localStorage`:* adaptador de migración automática de claves antiguas de `localStorage` al store versionado.
- **Plan de migraciones:**
  - Migración automática en cliente del estado UI (`localStorage` v0 → esquema versionado v1) conservando tema elegido, layout de paneles, borradores de compositor y filtros. Cero pérdida de datos de SQLite.
- **Estrategia de Rollback:**
  - Gracias al patrón Strangler Fig por vista (ADR-T02), cada vista migrada (Ajustes → Inicio → Actividad → Brain → Workbench) puede revertirse por flag de compilación/ruta hasta que las 5 vistas pasen aceptación y se retire definitivamente `especimen.js`.
- **Gate de Aceptación independiente (`G-H2`):**
  - `public/contraluz/especimen.js` y `src/puente/*` legados retirados; 0 errores de tipo TS estricto; fidelidad visual Contraluz (3 temas + AmbientField + Liquid Glass + Focus + consola inferior + 48 pt semáforo macOS) aprobada; WCAG 2.2 AA ≥ 98 % sin fallos críticos; streaming 500 turnos O(1) verificado en app nativa.

---

### H3 — Ingeniería agéntica real

- **Propósito:** Convertir la visión diferencial de Filigranas en un flujo operativo real y cohesionado sobre el motor ejecutor existente (**sin crear otro motor de ejecución**): **Jev como director de operaciones**, consolidación efectiva de roles, selección inteligente de skills, jerarquía de reglas aplicada en runtime, recetas de ingeniería y optimización activa del contexto; articulando objetivos → requisitos → decisiones (ADRs) → delegación aislada → revisión cruzada → Larry en Rust puro → evidencias → gates vinculantes → aceptación, junto a Brain 2.0 híbrido + MCP y relevo transaccional.
- **Orquestación agéntica (`OA-H3.1–H3.7`, sobre `runs.rs` + `jev/` + `capabilities.rs` + `engineering*`, sin motor paralelo):**
  - Intención → Encargo → Admisión con `sbx` obligatorio; skills progresivas con transmisión real; recetas como datos sobre Flow; supervisor y continuidad ante cuota (`handoff_or_wait`, checkpoint verificado); independencia y gates; ledger y autonomía progresiva de Jev; UX sobre `G-H2` con Contraluz VI.
  - **G-OA3 ⊂ G-H3:** 46 escenarios OA-T (`OA-01..33`, `OA-NF-01..12`), sombra y ejecución real, v6 probada sobre bases pobladas, revisión de seguridad independiente y aprobación del usuario para activar `on`. Gate de turno 1 ≤ 1.200 tokens (objetivo OA ≤ 1.000).
- **Alcance (22 hallazgos):** `HALL-079`, `HALL-084`, `HALL-086`, `HALL-087`, `HALL-089`–`HALL-092`, `HALL-096`–`HALL-100`, `HALL-103`, `HALL-157`, `HALL-171`, `HALL-177`, `HALL-180`–`HALL-182`, `HALL-186`, `HALL-188`.
- **Dependencias:** `G-H1` y `G-H2` aprobados.
- **Requisitos vinculados:** `AE-01`–`AE-36`, `OR-01`, `OR-02`, `MD-01`, `MD-02`, `TK-01`, `TK-02`, `AU-01`, `AU-02`, `AU-03`, `GH-01`, `CI-01..03`, `WS-02`, `VT-01`.
- **Pruebas exigidas:**
  - Pilotos reales end-to-end (`AE-T01`–`AE-T48`, incluidos piloto brownfield `AE-T47` y flujo completo con agentes reales `AE-T48`): crear contrato/requisitos → delegar a 2 agentes en paralelo en worktrees aislados (verificando 0 colisiones de archivo) → revisión cruzada sobre SHA fijo con segundo modelo → agrupar commits con Larry (sin Node.js) → bloquear PR si un gate obligatorio falla y permitirlo cuando pasa.
  - Benchmark A/B real de economía de tokens (`TK-02` / `T32`): verificar reducción ≥ 20 % en tokens de entrada redundante frente a línea base (eliminando el quemado inicial de 3.500–16.000 tokens de `capabilities.rs` + `skills.rs`).
  - Pruebas de relevo transaccional (`handoff_tx`) con parada confirmada de origen y preservación de techo de permisos.
  - Evaluación de recall de Brain 2.0 (FTS5 + vectorial local) sobre ≥ 500 notas reales, importación/exportación Obsidian/Markdown y consumo verificado vía servidor MCP local desde Claude Code y Codex.
- **Presupuestos:**
  - **Tokens/Contexto:** carga inicial de instrucciones/skills ≤ 1.200 tokens en turno 1; ahorro ≥ 20 % en benchmark A/B `context_economy`.
  - **Latencia:** consulta híbrida Brain 2.0 `p95 ≤ 80 ms` sobre 1.000 notas; preflight de delegación `≤ 25 ms`.
  - **Aislamiento:** 100 % de sesiones escritoras paralelas en worktrees independientes (sin reparto ficticio en rama compartida) y **sin rebajar ni sustituir `sbx`**.
- **Riesgos y mitigaciones:**
  - *Burocracia ceremonial en tareas simples (`HALL-186`):* Engineering Mode es estrictamente proporcional al riesgo (`exploration` / `direct` / `engineering`); preguntas o parches menores nunca exigen PRD ni ADR.
  - *Coste de embeddings locales en equipos modestos:* índice vectorial ligero (`sqlite-vec` + modelo ONNX/local cuantizado opcional con degradación limpia a FTS5 mejorado).
- **Plan de migraciones:**
  - Migración `SCHEMA_VERSION` 5 → 6 con backup WAL: crear tablas de índice vectorial de Brain, unificar estado de `handoff` hacia `handoff_tx` (migrando historial existente), y enlazar referencias foráneas de `engineering_*` con `tasks` y `work_sessions` sin borrar contratos previos.
- **Estrategia de Rollback:**
  - Backup pre-v6; servidor MCP de Brain y modo vectorial controlados por feature flag reversible; Larry en Rust puro validado en paralelo con comparador de planes de commit antes de retirar `larry.mjs`.
- **Gate de Aceptación independiente (`G-H3`):**
  - `GAE-0` a `GAE-5` verificados con evidencia real; 0 llamadas descartadas (`let _ =`) en `engineering*`; Larry operativo en UI sin Node.js; Brain 2.0 híbrido + Obsidian + MCP verificado; `handoff_tx` único motor activo; `quota_policy` y `cross_review` conectados y probados.

---

### H4 — Integraciones modulares

- **Propósito:** Llevar a madurez de producción y verificación real todas las capacidades estratégicas de ejecución aislada, movilidad, QA, diseño y entrega (**Remote**, **Docker Sandboxes**, **Browser QA**, **Studio**, **GitHub/CI**, **Coolify** y **Cloudflare**) bajo contratos modulares seguros, verificables y con degradación limpia (`AR-05`).
- **Alcance (13 hallazgos):** `HALL-083`, `HALL-093`, `HALL-139`, `HALL-141`, `HALL-143`, `HALL-144`, `HALL-146`, `HALL-158`, `HALL-162`, `HALL-163`, `HALL-170`, `HALL-183`, `HALL-187`.
- **Dependencias:** `G-H2`, `G-H3` aprobados y **ADR-T05** resuelto.
- **Requisitos vinculados:** `RM-01`–`RM-05`, `SB-01`–`SB-06`, `QA-01`–`QA-06`, `DP-01`–`DP-05`, `CF-01`–`CF-04` (`CF-05` P2 condicional), `ST-01`–`ST-03`, `GH-01`, `CI-01`–`CI-03`, `AU-04`, `AU-05`, `AR-04`, `AR-05`, `SEC-01`.
- **Pruebas exigidas:**
  - **Docker Sandboxes (`SB-01..06`):** recorrido completo desde UI nativa vía IPC creando microVM `sbx`, ejecutando agente dentro de `sbx`, comprobando bloqueo sin fallback a Docker Engine ordinario y limpieza de recursos (`T75`–`T83`).
  - **Browser QA (`QA-01..06`):** automatización sobre perfil aislado real (sin hack `on_document_title_changed`), captura de consola/red, lease activo, cursor guante y grants desde UI (`T84`–`T92`).
  - **Remote (`RM-01..05`):** desacoplamiento de runtime/daemon local (`RM-04`: cerrar ventana sin matar trabajos), emparejamiento cifrado mTLS, reconexión tras corte de red y control de leases concurrentes (`T56`–`T63`).
  - **Coolify (`DP-01..05`) y Cloudflare (`CF-01..04`):** pruebas en destinos de ensayo reales (no solo `TcpListener` sintético) verificando deploy, healthcheck, logs, rollback, escritor único DNS, protección de registros críticos y TLS verificado (`T67`–`T74`, `T93`–`T99`).
  - **Studio (`ST-01..03`) y GitHub/CI (`GH-01`, `CI-01..03`):** modelo unificado de artefactos con capturas en disco (0 PNGs de 4 MiB en SQLite), preview sandboxed probada en WKWebView/WebView2 y ciclo CI→reparación acotada→PR.
- **Presupuestos:**
  - **Latencia:** acción Remote LAN privada `p95 ≤ 250 ms` y recuperación `≤ 5 s`; detección estado terminal Coolify `p95 ≤ 30 s`; 0 subprocesos Docker síncronos.
  - **Almacenamiento:** 0 BLOBs binarios > 64 KiB en `filigranas.db` (capturas/artefactos pesados en almacenamiento en disco direccionado por SHA-256).
  - **Seguridad:** 0 llamadas a `system_curl` para APIs estructuradas; 100 % tokens en llavero OS; mTLS en Remote; `automationRootId` y kill-switch global aplicados a toda cadena CI→QA→Deploy.
- **Riesgos y mitigaciones:**
  - *Indisponibilidad de infraestructura externa en CI estándar:* pruebas de contrato herméticas en cada PR + suite de certificación real contra entornos staging dedicados antes de cerrar `G-H4`.
  - *Asimetría macOS/Windows en `sbx` y Browser QA:* matriz de capacidades dinámica (`VT-01`) reportando claramente estado y requisitos por SO sin ocultar fallos.
- **Plan de migraciones:**
  - Migración `SCHEMA_VERSION` 6 → 7 con backup WAL: extraer BLOBs PNG existentes de `design*` a carpeta de artefactos en disco (guardando ruta + SHA-256 en SQLite), unificar tablas de Studio y migrar registros de emparejamiento Remote al esquema mTLS.
- **Estrategia de Rollback:**
  - Cada integración modular (Remote daemon, Browser QA engine, Coolify, Cloudflare, Studio) se aísla detrás de su frontera de módulo/adaptador (ADR-T05) con degradación limpia (`AR-05`): si una integración falla su verificación, se deshabilita con diagnóstico explícito sin afectar al Workspace local.
- **Gate de Aceptación independiente (`G-H4`):**
  - Evidencia real (no simulada) de las 5 capacidades estratégicas (Remote daemon, `sbx` vía UI, Browser QA real, Coolify staging, Cloudflare staging) + Studio unificado + `delivery` consolidado, con kill-switch global verificado de extremo a extremo.

---

### H5 — Aceptación definitiva

- **Propósito:** Certificar Filigranas 2.0 como producto distribuible de nivel profesional en **macOS y Windows**, con firma/notarización real, pruebas de estabilidad prolongada (soak 8 h), benchmarks nativos (`NF-01`), recorrido real Mac anfitrión + ThinkPad Windows cliente (`RM-06`) y auditoría independiente de cierre.
- **Alcance (7 hallazgos):** `HALL-129`, `HALL-137`, `HALL-145`, `HALL-149`, `HALL-166`, `HALL-167`, `HALL-189`.
- **Dependencias:** `G-H0` a `G-H4` todos en verde.
- **Requisitos vinculados:** `RM-06`, `NF-01`, `AR-05`, `SEC-01`, cierre íntegro de los 71 requisitos Workspace v1.3 (`T00`–`T123`), 36 requisitos Ingeniería Agéntica (`AE-T01`–`AE-T48`) y aceptaciones V1/V2 (`P0`–`P6`) en macOS y Windows.
- **Pruebas exigidas:**
  - **Validación nativa Windows 11 completa:** instalador firmado con Authenticode, primer arranque, WebView2, `CredReadW`, PTY, Git, Brain, Jev, Larry, Studio, Browser QA y cliente Remote conectado a host macOS (`RM-06`, `T64`–`T66`, `T101`).
  - **Firma y notarización macOS:** `codesign --verify --deep --strict`, `spctl --assess --type execute` aprobado y verificación de auto-actualizador A → B con rotación de claves Minisign (`HALL-137`).
  - **Soak test nativo de 8 horas (`T50`):** 5 repositorios, 10 sesiones activas / 100 históricas, streaming continuo, PTYs y cambio frecuente de vistas en macOS y Windows.
  - **Benchmark comparativo honesto (`T53`):** medición nativa frente a Orca / VS Code y congelación de baseline `PRESUPUESTOS.md`.
  - **Evaluación Linux (`HALL-149`):** decisión documentada sobre soporte oficial Linux o limpieza de `cfg` residual.
- **Presupuestos:**
  - **Estabilidad 8 h:** RAM RSS estable (< 450 MB en carga de referencia, 0 fuga lineal sostenida > 10 %), 0 crashes, 0 procesos huérfanos tras cierre, 0 errores SQLite `SQLITE_BUSY`.
  - **Distribución:** 0 advertencias Gatekeeper (macOS) y 0 bloqueos SmartScreen sin firma (Windows); tiempo de arranque en frío `< 2,5 s`.
  - **Cobertura:** 0 pruebas `#[ignore]` sin justificación o sin runner de certificación dedicado; 100 % de los 189 hallazgos cerrados o descartados justificadamente con evidencia.
- **Riesgos y mitigaciones:**
  - *Bloqueos de certificados Apple Developer ID / EV Authenticode:* iniciar tramitación y configuración de secretos en `release.yml` desde el cierre de H0 para evitar cuellos de botella en H5.
  - *Hallazgos tardíos en soak de 8 h:* ejecutar un mini-soak de 1 h al final de H2 y H4 para detectar fugas antes de llegar a H5.
- **Plan de migraciones:**
  - Ensayo obligatorio de actualización real desde una base de datos de producción v1 (copia anonimizada de `filigranas.db` en `SCHEMA_VERSION = 3`) hasta la versión final de Filigranas 2.0 en macOS y Windows, verificando preservación del 100 % de proyectos, sesiones, Brain, tareas y contratos.
- **Estrategia de Rollback:**
  - Publicación escalonada por canales (`canary` → `beta` → `stable`) con manifiesto firmado Minisign y retención del paquete anterior instalable + backup automático de `filigranas.db` previo a cada salto de versión.
- **Gate de Aceptación independiente (`G-H5` — Release Gate):**
  - Auditoría independiente de cierre certificando: `0` vulnerabilidades críticas/altas, `100 %` de los requisitos aplicables de Workspace v1.3 y AE verificados con evidencia reproducible en macOS y Windows, soak 8 h superado, firma/notarización aprobada y autorización expresa del usuario para publicar.

---

## 5. Decisiones Arquitectónicas Formales (ADRs)

Todas las decisiones estructurales se gobiernan por criterios medibles y ensayos técnicos reproducibles (**spikes**), nunca por preferencias estéticas ni modas de framework.

---

### ADR-T01 · Framework Reactivo para Contraluz v2 (SolidJS vs Svelte 5 vs Preact/Lit)

- **Estado:** **Aceptada (`SolidJS`)** tras benchmark real en Chrome Headless ([H2_SPIKE_T01_BENCHMARK.md](./H2_SPIKE_T01_BENCHMARK.md): `7.03 kB` gzip vs `17.02 kB` Svelte 5; `p95 = 1.2 ms`, `60.6 fps` en 500 turnos × 300 deltas; 0 recreaciones de `xterm`/Monaco; compatibilidad nativa con Vite 8 y `tsc --noEmit`).
- **Contexto:** `public/contraluz/especimen.js` (4.508 LOC) + 36 `montar*()` + `app.innerHTML = renderWin()` producen destrucción de foco (`HALL-123`), jank O(N²) en streaming (`HALL-009`), 28 regex `.replace()` (`HALL-002`) y 2,4 % de cobertura UI (`HALL-008`). Contraluz exige mantener exactamente los 3 temas, AmbientField, Liquid Glass, Focus, consola inferior y fidelidad píxel a píxel.
- **Opciones evaluadas:**
  1. **SolidJS:** reactividad de grano fino por señales sin Virtual DOM, JSX tipado estrictamente en TypeScript, actualización quirúrgica de nodos DOM sin re-renderizar subárboles.
  2. **Svelte 5 (Runes):** reactividad de grano fino compilada (`$state`/`$derived`), bundle mínimo, CSS con alcance nativo y ergonomía excelente para componentes declarativos.
  3. **Preact / Lit:** Preact usa Virtual DOM ligero (menor precisión O(1) en listas muy activas que señales puras); Lit usa Shadow DOM, lo que complica la herencia directa de tokens globales de Contraluz, Liquid Glass y librerías como `xterm.js` / Monaco.
- **Criterios medibles y protocolo de prueba técnica (Spike T01, máx. 3 días):**
  Se construirá un prototipo hermético de la pantalla Workbench (lista virtualizada de **500 turnos** con Markdown + bloque de código + streaming a **300 eventos/s** + instancia real de `xterm.js` + editor/diff + cambio de los 3 temas Contraluz) comparando **SolidJS** vs **Svelte 5** (descartando Lit si Shadow DOM rompe tokens Contraluz y Preact si el coste de diffing supera el presupuesto):

| Criterio medible | Umbral objetivo | Peso |
| :--- | :--- | :---: |
| Tamaño de runtime + vista Workbench (gzip) | `≤ 45 kB` | 15 % |
| Streaming 500 turnos a 300 ev/s (`input-to-paint` p95 y FPS) | `p95 ≤ 16 ms` · `≥ 58 fps` · `O(1)` | 35 % |
| Interoperabilidad imperativa con `xterm.js`, Monaco y WebView ResizeObserver | 0 recreaciones de instancia al actualizar estado hermano | 25 % |
| Ergonomía TypeScript estricto + testing unitario (`vitest`) | 100 % inferencia con bindings IPC generados | 15 % |
| Fricción de migración desde plantillas HTML/TS de Contraluz | Menor esfuerzo por vista en Strangler Fig | 10 % |

- **Decisión provisional sujeta al Spike T01:** **SolidJS** o **Svelte 5** (ganador objetivo del benchmark medido). Se rechaza React (ya retirado del proyecto y penalizado en streaming por reconciliación de árbol) y se rechaza continuar con JS imperativo sin framework.

---

### ADR-T02 · Estrategia de Migración Frontend (Strangler Fig por Vista vs Reconstrucción Big-Bang)

- **Estado:** Aceptada.
- **Contexto:** Filigranas se usa a diario y tiene 5 destinos principales (Inicio, Workbench, Actividad, Brain, Ajustes) más Studio, consola inferior y diálogos. Una reescritura «big-bang» congelaría el producto durante meses y elevaría el riesgo de regresiones visuales y funcionales.
- **Opciones evaluadas:**
  1. **Strangler Fig incremental por vista (Elegida):** montar un shell ligero en el framework elegido (ADR-T01) capaz de hospedar vistas nuevas junto a vistas legadas, migrando en orden de menor a mayor acoplamiento: **Ajustes → Inicio → Actividad → Brain → Studio → Workbench + Consola**, verificando `tests/fidelidad/comparar.mjs` y accesibilidad en cada paso hasta borrar `especimen.js`.
  2. **Reconstrucción completa en paralelo (Rechazada):** obliga a duplicar mantenimiento durante 2–3 meses, retrasa la entrega de valor y dispara el riesgo de divergencia en la integración final.
- **Criterios de verificación:** cada vista migrada debe pasar paridad visual, 0 bugs de regresión y 0 fugas de listeners antes de iniciar la siguiente. Una vez migrada Workbench, `public/contraluz/especimen.js` y `src/puente/*` se eliminan en el mismo PR de cierre de H2.

---

### ADR-T03 · Contratos IPC Tipados (`tauri-specta` vs `ts-rs` vs Codegen JSON Propio)

- **Estado:** Aceptada (`tauri-specta` con validación de spike en H1).
- **Contexto:** `src/ipc.ts` (2.076 LOC) mantiene manualmente 344 wrappers desconectados de Rust (`HALL-014`), 70 comandos faltan en `src/mock.ts` (`HALL-010`), 4 bugs activos en producción derivaron de `S: any` (`HALL-004`) y todos los errores viajan como `Result<T, String>` (`HALL-039`).
- **Opciones evaluadas:**
  1. **`tauri-specta` (Elegida):** genera automáticamente desde Rust tanto los tipos TypeScript como los invokers tipados de comandos `#[tauri::command]` y eventos Tauri (`specta` + `tauri-specta`), compatible con Tauri 2 y `Result<T, AppError>`. Permite generar stubs de `mock.ts` sincronizados.
  2. **`ts-rs`:** exporta structs/enums a TS, pero **no** genera las firmas de los comandos IPC ni los eventos Tauri; requeriría mantener manualmente el puente `invoke()`.
  3. **Esquema JSON / codegen propio:** alto coste de mantenimiento y doble fuente de verdad respecto al compilador Rust.
- **Prueba técnica de validación (H1):** exportar 10 comandos representativos (incluyendo `AppError`, enums etiquetados, `Option`, `Vec` y eventos de streaming) con `tauri-specta`, verificar tiempo de compilación incremental (< +3 s) y generación determinista en CI (`git diff --exit-code` sobre bindings generados). Si `tauri-specta` presenta incompatibilidad con la versión exacta de Tauri 2 en uso, se aplicará `specta` + generador mínimo sobre `#[tauri::command]` como contingencia documentada.

---

### ADR-T04 · Modularización de Rust (Cargo Workspace de Crates Internos vs Módulos Planos)

- **Estado:** Aceptada (Cargo workspace incremental por capas de dominio).
- **Contexto:** `src-tauri/src/` contiene 83 archivos y 52.580 LOC en un único crate; 10 monolitos superan 1.200 LOC cada uno (`HALL-046`), todos comparten estado mutable y recompilan juntos ante cualquier cambio menor.
- **Opciones evaluadas:**
  1. **Cargo workspace de crates internos (Elegida):** separar el backend en crates internos con dependencias acíclicas claras bajo `crates/`:
     - `filigranas-core` (tipos de dominio, `AppError`, `paths`, `approval`, políticas de seguridad)
     - `filigranas-db` (pool SQLite R/W WAL, migraciones atómicas `user_version`, repositorios)
     - `filigranas-runtime` (colas `runs`, proveedores Claude/Codex/ACP, `handoff_tx`, `quota_policy`, `context_economy`, `work`/`isolate`)
     - `filigranas-brain` (memoria local, FTS5 + vectorial, importador Obsidian, servidor MCP)
     - `filigranas-engineering` (contratos, requisitos, ADRs, evidencias, gates, `cross_review`)
     - `filigranas-delivery` (Larry en Rust puro, GitHub/PR, CI autofix, `health` SARIF)
     - `filigranas-integrations` (módulos detrás de traits/contratos: `sandbox`, `browser_qa`, `remote`, `coolify`, `cloudflare`, `studio`, `jev`)
     - `src-tauri` (shell delgado Tauri 2: ventana/semáforo macOS, capacidades, comandos IPC, eventos y composición)
  2. **Módulos planos en `src-tauri/src/` (Rechazada):** no impone fronteras de compilación, no evita dependencias circulares ni acelera la compilación incremental.
- **Criterios medibles:** 0 dependencias circulares (garantizado por Cargo), pruebas unitarias de `core`/`db`/`brain`/`engineering` ejecutables sin enlazar WebKit/Tauri, y reducción ≥ 35 % en tiempo de recompilación incremental al editar un dominio.

---

### ADR-T05 · Frontera de Integraciones Estratégicas (Contratos Modulares In-Process/Sidecar vs Externalización MCP Selectiva)

- **Estado:** Aceptada (Arquitectura híbrida modular: contratos nativos + sidecar/daemon donde el aislamiento lo exige + exposición/consumo MCP).
- **Contexto:** El Mandato establece que **Remote**, **Docker Sandboxes**, **Browser QA**, **Coolify** y **Cloudflare** son capacidades estratégicas de Filigranas y **NO** se eliminan. Sin embargo, acoplarlas de forma monolítica en el proceso UI (con `curl` ad-hoc, parser HTTP manual y 1 `Mutex<Connection>`) introdujo vulnerabilidades críticas y alta fragilidad.
- **Opciones evaluadas:**
  1. **Contratos modulares internos + sidecar/daemon selectivo + interoperabilidad MCP (Elegida):**
     - **Remote (`remote_pairing`):** se extrae a un **proceso/daemon local (`filigranas-daemon`)** gestionado por la app, comunicándose con la UI local por IPC/socket autenticado y con clientes remotos por mTLS. Esto resuelve `RM-04` (continuidad sin ventana abierta) y aísla la superficie de red del WebView.
     - **Docker Sandboxes (`sandbox`):** adaptador modular en Rust con validación estricta de montajes y contrato `sbx` sin fallback a Docker Engine.
     - **Browser QA (`browser`/`qa_policy`):** motor aislado en proceso/perfil dedicado con protocolo estructurado (reemplazando `on_document_title_changed`) gobernado por `qa_policy` y `automation`.
     - **Coolify (`coolify`) y Cloudflare (`cloudflare`):** módulos independientes bajo trait común `ExternalCapability` con cliente HTTP Rust (`reqwest` + rustls, TLS estricto, anti-SSRF, tokens exclusivos en llavero OS), activables bajo degradación limpia (`AR-05`) y opcionalmente consumibles como herramientas MCP por agentes autorizados.
     - **Brain (`brain`):** embebido en el núcleo y **expuesto como servidor MCP local** para interoperar con Claude Code, Codex y agentes externos.
  2. **Sacar las 5 capacidades del producto a servidores MCP externos de terceros (Rechazada):** rompe la integración de UX en Contraluz (Entrega, Studio, Workspace, kill-switch global `AU-05`, aprobaciones SHA-bound) y contradice el Mandato.
  3. **Mantener todo monolítico in-process con `curl` (Rechazada):** perpetúa SSRF, acoplamiento y violación de `RM-04`.
- **Criterios de verificación:** cada capacidad implementa `health_check()`, `capabilities()`, `revoke_and_stop()` (conectado al kill-switch global `AU-05`) y pruebas de contrato herméticas + staging real en H4.

---

### ADR-T06 · Consolidación del Modelo de Persistencia y Estado (Pool SQLite R/W WAL + `user_version` + Separación de BLOBs)

- **Estado:** Aceptada (implementación crítica en H0, pool R/W en H1, separación de BLOBs en H4).
- **Contexto:** Un único `Mutex<rusqlite::Connection>` sirve hoy a 101 tablas, subprocesos Git (`HALL-029`), 150 comandos IPC síncronos (`HALL-030`) y un servidor HTTP concurrente de 16 hilos (`HALL-168`). Además, `db.rs` ejecuta 17 migraciones fuera de `SCHEMA_VERSION` (`HALL-032`, `HALL-150`), omite `busy_timeout`/`synchronous = NORMAL` (`HALL-033`), ejecuta `integrity_check` completo en cada arranque (`HALL-054`) y almacena PNGs de 4 MiB como BLOBs en SQLite (`HALL-143`).
- **Opciones evaluadas:**
  1. **Pool SQLite R/W en modo WAL + Escritor serializado + Migraciones atómicas `user_version` + Almacén de artefactos en disco (Elegida):**
     - **Conexiones:** 1 conexión escritora dedicada (canal/cola o `Mutex` acotado exclusivamente a transacciones SQL cortas, **nunca** retenido durante I/O de red/Git/subprocesos) + pool de `N` conexiones de solo lectura (`PRAGMA query_only = ON`, `r2d2`/`deadpool`) en modo `WAL`.
     - **Pragmas obligatorios en cada conexión:** `journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON`, `temp_store = MEMORY`. Permisos de archivo `0o600` (`filigranas.db`, `-wal`, `-shm`).
     - **Arranque y migraciones:** `PRAGMA quick_check` en arranque; antes de incrementar `PRAGMA user_version`, backup WAL `0o600` y migración en transacción `IMMEDIATE` con rollback automático si falla. Política periódica de `wal_checkpoint(PASSIVE/TRUNCATE)` y retención de logs/trazas.
     - **Separación de BLOBs:** todo artefacto binario > 64 KiB (capturas Studio/Design, adjuntos pesados, trazas QA) se guarda en disco direccionado por contenido (`<profile>/artifacts/<sha256>`) con permisos `0o600` y referencia + metadatos en SQLite.
  2. **Migrar a PostgreSQL / motor externo (Rechazada):** rompe la naturaleza local-first sin dependencias de Filigranas.
  3. **Conservar un único `Mutex<Connection>` global (Rechazada):** impide escalar a Remote concurrente y a 100 sesiones sin micro-congelaciones.
- **Criterios medibles:** 0 `SQLITE_BUSY` bajo prueba de estrés de 16 lectores + 1 escritor continuo; tiempo de migración con rollback probado en CI; tamaño de `filigranas.db` acotado sin crecimiento por capturas PNG.

---

## 6. Nueva Disciplina de Ingeniería Agéntica

La transformación de Filigranas 2.0 aplica sobre sí misma la misma disciplina que el producto ofrece a sus usuarios. Queda prohibido el ciclo ad-hoc de «parche → declarar terminado».

### 6.1 Cadena obligatoria de trazabilidad

Todo cambio de código o configuración en `H0`–`H5` debe recorrer y registrar los 7 eslabones siguientes sin saltarse ninguno:

```mermaid
flowchart LR
    A["1. Hallazgo\n(HALL-XXX)"] --> B["2. Requisito\n(V1.3 / AE / Contraluz)"]
    B --> C["3. Decisión\n(ADR / Diseño)"]
    C --> D["4. Implementación\n(Worktree + Commits atómicos)"]
    D --> E["5. Prueba\n(Unit + Integración + Adversa + Nativa)"]
    E --> F["6. Evidencia\n(Logs, SHA, Capturas, Métricas)"]
    F --> G["7. Aceptación independiente\n(Gate G-H0..G-H5)"]
```

1. **Hallazgo:** referencia explícita al ID canónico (`HALL-001`–`HALL-189`) o a un defecto nuevo registrado con evidencia `archivo:línea`.
2. **Requisito:** vínculo expreso a Workspace v1.3 (`WS-*`, `SEC-*`, etc.), Ingeniería Agéntica (`AE-*`) o norma visual (`Contraluz VI` / `Semáforo macOS`).
3. **Decisión:** referencia al ADR aplicable (`ADR-T01`–`ADR-T06`) o justificación técnica documentada si introduce cambio de contrato, esquema o frontera de seguridad.
4. **Implementación:** desarrollada en worktree aislado, agrupada en commits limpios y atómicos por unidad funcional, sin introducir código muerto ni duplicar motores.
5. **Prueba:** pruebas automatizadas que reproduzcan el defecto antes del fix y verifiquen el comportamiento correcto y los casos negativos/adversos después.
6. **Evidencia:** artefactos reproducibles vinculados al SHA exacto del commit (salida de `cargo test`, `pnpm test`, capturas de `comparar.mjs`, perfiles de memoria/latencia, resultados en staging real o nativo macOS/Windows).
7. **Aceptación independiente:** revisión y ejecución por un agente verificador o revisor independiente distinto del implementador, comprobando el gate de entrega (`G-H0` a `G-H5`).

### 6.2 Criterio estricto de «Terminado» (Definition of Done)

Un hallazgo o requisito **NO** puede marcarse como «Terminado» salvo que cumpla simultáneamente las 8 condiciones siguientes:

1. **Trazabilidad completa:** `MATRIZ_TRAZABILIDAD_189.md` actualizada con el SHA del commit y el enlace a la evidencia.
2. **Cero regresiones de Mandato:** intactos Workspace, Contraluz (3 temas, AmbientField, Liquid Glass, Focus, consola inferior, semáforo macOS 48 pt), Brain, Jev, Larry, Studio, Flow, PM, Ingeniería Agéntica, Remote, Docker Sandboxes (`sbx`), Browser QA, Coolify y Cloudflare.
3. **Contratos y tipos limpios:** `cargo clippy -- -D warnings`, `cargo test --lib`, `pnpm build` y `pnpm test` en verde; 0 nuevos `any` ni `innerHTML` sin sanitizar.
4. **Seguridad verificada:** todo cambio en rutas, red, permisos, credenciales o IPC cuenta con prueba negativa/adversa automatizada.
5. **Presupuesto respetado:** no empeora latencia, RAM ni tamaño de bundle más allá del presupuesto de la entrega.
6. **Honestidad epistémica:** un test unitario, un mock loopback o una afirmación de un agente **nunca** certifican una integración externa ni una plataforma no ejecutada (ej. Windows). Si falta validación nativa o staging real, el estado permanece explícitamente `Parcial (pendiente verificación real)`.
7. **Migración y rollback probados:** cualquier cambio en SQLite o estado persistente incluye migración versionada con backup previo y prueba de preservación de datos existentes.
8. **Aceptación independiente registrada:** el verificador independiente confirma los criterios del gate (`G-H0`–`G-H5`) sobre el SHA candidato antes de pasar a la siguiente entrega.
