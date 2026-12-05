# Registro Maestro de Implementación y Evidencias — Filigranas IDE v1.3

**Última actualización:** 2026-12-05
**SHA base activo:** `561acb3` (`origin/main`, PRs `#121–#125` integradas); diagnóstico histórico Windows: `e369a3e`
**Rama de trabajo:** `sesion/v13-cierre-definitivo` (consolidación final local sobre `561acb3`)
**Worktree activo:** `/Users/bilalwriach/repositorios/filigranas-ide-worktrees/workspace-v13`
**Entorno activo:** macOS arm64, Node 26.13.1, pnpm 11.13.1, Cargo 1.100.0. Se conservan abajo los antecedentes Windows.

**Estado de continuidad:** especificación canónica completa integrada (`FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md`: 1.148 líneas, 71 requisitos, 124 escenarios `T00–T123`, 23 secciones). Todo el alcance ejecutable en local está implementado, cableado de extremo a extremo y verificado con pruebas automatizadas; los gates que exigen infraestructura externa real permanecen explícitamente sin certificar hasta disponer de los entornos autorizados. No se ha modificado `/Applications/Filigranas.app` ni publicado nueva release.


## Validación independiente en curso · candidata `48134ab` · 2026-12-05

La afirmación previa de cierre local no constituye aceptación. Esta revisión reconstruye los 71 requisitos y 124 escenarios a partir de sus filas originales en [matriz.json](evidencias/qa-v13-48134ab/matriz.json). Los estados son provisionales y no certifican gates. La enumeración de §8.5 contiene **54 requisitos**, no 53, y **73 escenarios locales**, no 87. No se convierte esa discrepancia en un porcentaje de cumplimiento.

- Base exacta: `48134ab0eb90f50da11c86ffd8bd6a3cfd38d456` (PR128), macOS 27.2.1 / arm64 / 16 GiB. Worktree independiente `sesion/qa-v13-definitiva`; cambios visuales de terceros excluidos.
- Ejecutado sobre la base: instalación congelada, build, 137 TS, 391 Rust (21 ignoradas), Clippy all-targets. [CI del SHA](https://github.com/ProyectoGT/filigranas-ide/actions/runs/47552664034): macOS, Windows y seguridad correctos. Ninguna prueba ignorada se contabiliza como aprobada.
- Tras las correcciones locales, el árbol recompilado da `pnpm build` correcto, 137/137 TS, **394 Rust (21 ignoradas)** y Clippy sin avisos. Detalle por defecto y evidencia en [post-fix-verification.md](evidencias/qa-v13-48134ab/post-fix-verification.md); siguen sin publicación.
- Nativo real con perfil de ensayo separado y frontend compilado, sin mocks: ideas persistidas, promoción idempotente, dos objetivos aislados registrados, 10 PTY reales con identidad/cleanup, turnos reales Claude y Codex (`QA-NATIVE-CLAUDE`, `QA-NATIVE-CODEX`). Esto prueba subrecorridos; no certifica por sí solo sus escenarios completos ni navegación UI.
- **QA-ACK-01 confirmado:** en la candidata el clic produce efecto real pero la confirmación y el error de selector se pierden. El título de ACK se sobrescribe en la misma tarea JS y WKWebView puede coalescerlo. Corrección local: restauración diferida del título y espera fuera del executor async. Repetición nativa: `confirmed=true`, coordenadas `(190,91)`, selector ausente devuelve `qa_selector_not_found`, toma de control deniega nuevas acciones. Evidencias antes/después en la carpeta enlazada. Pendientes regresión completa y revisión del parche.
- **SB-CONTRACT-01 confirmado y corregido.** Se obtuvo el archivo oficial Docker Sandboxes v0.55.0 (SHA256 `36fb820b732aed2d1c462e3e1b8480c61a20579ea6eca62cd64d71eb8b0472f6`, firma válida TeamIdentifier `9BNSXJN65R`). Con login local autorizado se creó una microVM real (2 CPU/2 GiB) con daemon propio; se construyó y ejecutó un contenedor dentro de la VM y se verificó que el inventario del daemon del host no cambia. El adaptador de Filigranas llamaba a `sbx create --workdir …` (flag inexistente) y sin agente/kit, y a `rm` interactivo; corregido a `create --no-progress --name <id> shell <checkout> [paths…]` y `rm --no-input --force`, con regresión unitaria del contrato. Evidencia: `sbx-contract-e2e.log`, `filigranas-qa-private-docker.log`, `filigranas-qa-host-docker-*.json`. Pendiente el recorrido completo desde la UI nativa vía IPC.
- Inspección de metadatos de perfil instalado en solo lectura: sin vínculos Dokploy, zonas Cloudflare, dispositivos Remote o sandboxes configurados. Sin acceso a destinos productivos, sin nueva instalación Filigranas ni publicación.


---

## 1. Decisiones de arquitectura y línea base (Fase 0 · G0/GF)

### 1.1 Línea base verificada en `e369a3e`
| Comprobación | Comando | Resultado | Notas |
|---|---|---|---|
| Typecheck TS | `.\node_modules\.bin\tsc.cmd --noEmit` | **OK** (`exit 0`) | Sin errores de tipos |
| Tests TS | `node --experimental-strip-types --test tests\*.test.ts` | **58/60 OK** (2 fallos de entorno) | Fallan 2 tests de `tests/release.test.ts` por `ssh-keygen` en sandbox msys2 al firmar commits de fixture |
| Tests Rust | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` | **Bloqueado en este equipo** | `os error 5 (Acceso denegado)` al ejecutar `build_script_build` (`erased-serde`, `quote`, `serde_core`). Re-ejecutar en el ordenador destino |
| Clippy Rust | `cargo clippy --locked --offline ... -- -D warnings` | **Pendiente** | Bloqueado por el mismo error de `build_script_build` |
| Dependencias worktree | `pnpm install --frozen-lockfile` | **OK** (14.8s) | 90 entradas verificadas contra lockfile |

### 1.2 Matriz de capacidades VT-01 detectadas en este equipo Windows
| Capacidad | Estado en host inicial | Evidencia |
|---|---|---|
| Núcleo local (Node/pnpm/TS/Vite) | **Verificada** | `node v24.19.0`, `pnpm 11.13.1`, `tsc` y 58/60 tests TS verdes |
| Toolchain Rust local | **Bloqueada (entorno)** | `cargo 1.100.0` instalado, pero `build_script_build` recibe `os error 5` |
| Proveedores CLI (`claude`, `codex`) | **Pendiente de prueba** | Binarios presentes (`claude.exe`, `codex.ps1`); sin prueba de turno en G0 |
| Proveedor `opencode` / `gh` CLI | **No disponible en host** | No encontrados en `PATH` |
| Docker Sandboxes (`sbx`) | **Bloqueada** | `sbx` ausente; `docker 29.9.3` presente sin subcomando `sandbox`. Prohibido fallback a Docker Engine ordinario |
| Browser QA (`playwright`) | **Bloqueada** | `playwright` ausente en `PATH`; pendiente evaluar en equipo destino |
| Remote / Dokploy / Cloudflare | **Pendiente de prueba** | Sin servidor/instancia/zona de ensayo conectada en Fase 0 |

---

## 2. Inventario de los 71 requisitos frente a HEAD (`e369a3e`)

Leyenda: `existente y verificada` | `existente parcial` | `ausente` | `bloqueada` | `no aplicable justificado`

| Área | IDs | Estado en `e369a3e` | Puntos de anclaje en HEAD | Pendiente principal |
|---|---|---|---|---|
| Viabilidad | `VT-01` | `existente parcial` | Este registro | Completar ensayos en equipo destino (Rust, Claude/Codex, `sbx`, QA, Remote, APIs) |
| Workspace | `WS-01..05` | `existente parcial` | `work.rs`, `workspace.rs`, `isolate.rs`, `src/chatPanels.ts`, `src/streamJournal.ts` | Multi-workspace por proyecto, quitar límite 1 `work_session` activa, `hostId`, snapshot+deltas |
| Ideas/Inbox | `IN-01..02` | `ausente` | `tasks.rs` (reutilizar destino) | Tabla `inbox_items`, captura rápida y promoción transaccional |
| Compositor | `CH-01..03` | `existente parcial` | `attachments.rs`, `claude.rs`, `codex.rs`, `acp.rs`, `src/chatAttachments.ts` | Migrar de `text + images[]` a bloques ordenados de extremo a extremo y blobs durables |
| Cola y Steer | `Q-01..02` | `existente parcial` | `runs.rs`, `src/nucleo/conversacion.ts` | Añadir `steer` explícito, unificar cola PM/directo y edición/reordenación en UI |
| Modelos | `MD-01..02` | `existente parcial` | `codex.rs`, `claude.rs`, `acp.rs`, `chat.rs` (`chat_switch`) | Cambio pendiente durante turno, catálogo de capacidades real y transferencia verificable |
| Economía | `TK-01..02` | `existente parcial` | `runs.rs` (`Usage`), `routing.rs`, `jev/` | Compactación versionada, desduplicación, distinguir 0 vs desconocido, fixture A/B |
| Cuotas y Auto | `AU-01..03` | `existente parcial` | `handoff.rs`, `runs.rs` (`Quota`) | Clasificación estructurada 429/cuota, políticas configurables, auto-resume durable |
| Control Global | `AU-04..05` | `ausente` | `runs.rs`, `delivery_auto.rs` | `automationRootId`, presupuestos atómicos, kill-switch global y reconciliación |
| Studio | `ST-01..03` | `existente parcial` | `design.rs`, `design_components.rs`, `src/puente/studio.ts` | Contrato de publicación de artefactos, preview aislado HTML/SVG, captura inline |
| GitHub / Browser / Editor | `GH-01`, `BR-01`, `ED-01` | `existente parcial` | `github_pr.rs`, `pr.rs`, `browser.rs`, `files.rs`, `pty.rs`, `paths.rs` | Identidad `host+workspace+remote+PR+SHA`, Browser por workspace, PTY con ámbito |
| Orquestación | `OR-01..02` | `existente parcial` | `delegate.rs`, `tasks.rs`, `work.rs` | Agentes como hilos de primer nivel, revisión cruzada en lectura sobre SHA fijo |
| CI Auto-fix | `CI-01..03` | `existente parcial` | `delivery_auto.rs`, `github_pr.rs`, `larry.rs`, `approval.rs` | Integrar con `automationRootId`, límite global 3 intentos, ejecución en sandbox |
| Chat y UX | `UI-01..03` | `existente parcial` | `src/contraluz/`, `src/nucleo/conversacion.ts`, `src/puente/` | Tarjetas plegables, regla de concisión por defecto, matriz responsive y escalas |
| Remote | `RM-01..06` | `ausente` | `lib.rs`, `db.rs` | `hostId`, runtime supervisado, emparejamiento cifrado, protocolo snapshot+deltas |
| Dokploy | `DP-01..05` | `ausente` | `delivery_auto.rs`, `approval.rs` | Adaptador Dokploy, vinculación por IDs, deploy verificado, logs, rollback |
| Sandboxes | `SB-01..06` | `ausente` | `containers.rs` (Docker CLI legacy), `services.rs`, `pty.rs` | Adaptador `DockerSandboxes` (`sbx`), bloqueo sin backend válido, aislamiento microVM |
| Browser QA | `QA-01..06` | `ausente` | `browser.rs`, `design_components.rs` | Runtime navegador aislado, lease/cesión, cursor guante SVG, planes y trazas |
| Cloudflare | `CF-01..05` | `ausente` | `delivery_auto.rs` | Conexión tokens mínimos, escritor único DNS, plan revisado, orquestación TLS |
| Arquitectura y Calidad | `AR-01..05`, `SEC-01`, `NF-01` | `existente parcial` | `db.rs`, `lib.rs`, `paths.rs`, `docs/auditoria-integral.md` | `PRAGMA user_version`, backup/restore, ADR-001, presupuestos congelados |

---

## 3. Estado de puertas de aceptación (T00–T123)

| Gate | Casos | Estado actual | Resumen |
|---|---|---|---|
| `G0` | `T00–T02` | `parcial` | `T00` completado (`e369a3e`); `T01` TS OK (58/60), Rust bloqueado por `os error 5` en Windows local; `T02` auditoría previa revisada |
| `GF` | `T103–T108` | `pendiente` | `T105` (`sbx`) bloqueado en host actual; resto pendiente en equipo destino |
| `G1` | `T03–T11`, `T55`, `T109–T110` | `pendiente` | Siguiente fase (E1.1) |
| `G2` | `T12–T21` | `pendiente` | Fase E1.2 |
| `G3` | `T22–T31`, `T111–T112` | `pendiente` | Fase E2.1 |
| `G4` | `T32–T41` | `pendiente` | Fase E2.2 (`T41` local en E1.2) |
| `GA` | `T113–T117` | `pendiente` | Activación progresiva E2–E4 |
| `G5` | `T42–T47` | `pendiente` | Fase E4.1 |
| `G6` | `T56–T66` | `pendiente` | Fase E3.2 |
| `G7` | `T67–T74` | `pendiente` | Fase E4.2 |
| `G9` | `T75–T83` | `pendiente` | Fase E3.1 |
| `G10` | `T84–T92` | `pendiente` | Fase E3.3 |
| `G11` | `T93–T100` | `pendiente` | Fase E4.2 |
| `G8` | `T48–T54`, `T101–T102` | `pendiente` | Fase E5 |
| `GE1–GE5` | `T118–T123` | `pendiente` | Al cierre de cada entrega |


## 4. Reconciliación de HEAD y especificación · Mac, 2026-12-03

- Especificación localizada en commit `c5f66dc`, incluida en base `f6abf6d` de `origin/main`. Leídas sus 345 líneas completas, reglas, semáforo, skill implement e inventario V1. Los diagnósticos Windows de las secciones 1–3 son históricos, no evidencia actual del Mac.
- `git fetch` no ofrece `origin/fix/lote-correcciones`. Se usa `origin/main` como base de worktrees aislados, sin checkout ni edición de la carpeta principal. No se recrea ni se publica la rama antigua. Consulta de PR abiertas con `gh pr list --state open`: lista vacía al iniciar; no prueba ausencia de sesiones locales concurrentes.
- La especificación termina en §21; enumera 124 casos sin sus escenarios, y faltan §22–23. El usuario confirmó el truncado y autorizó seguir sin inventar criterios. Las asociaciones entre IDs de prueba y gates del plan Windows son **provisionales, sin validar**; no se usan como certificación. Al recibir original completo, reconciliar IDs, escenarios y criterios antes de evaluar gates.
- El inventario agrupado de §2 sigue siendo el punto de partida. En este corte se actualiza **AR-03 parcial** (migraciones protegidas y restauración en fixtures), **RM-01 parcial** (identidad persistente de host), **WS-03 parcial** (respuesta obsoleta de catálogos descartada); el resto no se declara implementado/verificado por transitividad.

## 5. Coordinación de dos sesiones (instrucción vigente del usuario)

| Tarea | Responsable / configuración efectiva | Worktree / rama | Estado | Rutas y dependencia |
|---|---|---|---|---|
| C0: migraciones, identidad host, catálogo obsoleto | Coordinador, trabajo iniciado antes del cambio de rol | `workspace-v13` / `sesion/workspace-v13` | Revisado por Sol sin bloqueantes; integrado en candidato local | `db.rs`, migraciones modulares, `lib.rs`, `workspace.rs`, `ipc.ts`, `mock.ts`, `puente/modelo.ts`, pruebas de catálogo. No habilita Remote ni multi-workspace. |
| S1: continuidad parcial al desmontar/rehidratar | GPT-6.1 Sol, effort **medium**, agente `sol_runtime_audit` | `v13-sol-runtime` / `sesion/v13-sol-runtime` | Integrado tras revisión del coordinador; 117TS del conjunto correctas | `streamJournal.ts`, `permissionJournal.ts`, `nucleo/conversacion.ts`, pruebas y `sesiones/SOL_RUNTIME.md`; sin tocar rutas de C0. |
| N1: ensayo reproducible de capacidades VT-01 | Antigravity, **Carbon Low autorizado por usuario**; previamente Neon Medium | `v13-neon-probe` / `sesion/v13-neon-probe` | Revisado e integrado; 12 deterministas y2procesos reales correctos | `scripts/workspace_v13_probe.py`, `tests/test_workspace_v13_probe.py`, `sesiones/NEON_PROBE.md`. Solo probes locales sin daemon, credenciales ni integración externa. |
| R1: auditoría de C0 | Sol | Su worktree; lectura de diff coordinador | Revisado, sin bloqueantes; schema 6/6 + host 2/2 ejecutados independientemente | Revisar pérdida de datos, WAL, rollback, identidad, respuestas tardías y regresiones. Corregir y repetir pruebas antes de aceptar. |
| S2: recuperación del alta de listeners | Sol Medium | `v13-sol-runtime` | Integrado tras revisión del coordinador; 9 escenarios nuevos y 117TS del conjunto correctas | `permissionJournal.ts`, `main.ts` y pruebas; no eleva permisos ni afirma reconciliación por turno. |
| S3: ensayo backend snapshot/replay | Sol Medium | `v13-sol-runtime` | Revisado e integrado como ensayo cfg(test); 10/10 pruebas integradas correctas, clippy de autor correcto | `runtime_projection.rs` solo test y módulo cfg(test), sin habilitar IPC/proveedores. |
| S4: proyección ACP parcial en backend | Sol Medium | `v13-sol-runtime` | Revisado e integrado en candidato; 313 Rust correctas, 20 ignoradas; build correcto | `acp_projection.rs`, `acp.rs`, módulo/IPC aditivos; sin frontend ni paridad proveedores. |
| S5: restauración de selección local | Sol Medium | `v13-sol-runtime` | Integrado y verificado:121TS/build/Browser; P1/P2 de Carbon corregidos | `workspaceSelection.ts`, puente/seleccion, main y tests; sin drafts ni objetivos múltiples. |
| S6: identidad lógica y contexto backend | Sol Medium | `v13-sol-runtime` | Implementado,327Rust/121TS del autor; revisión Carbon y coordinador en curso | projects UUID + work FK v2, resolución readonly; sin UI/multi-escritor. |
| N2: procesos reales del probe | Carbon Low | `v13-neon-probe` | 14/14 junto a N1; integrado tras corregir handshake | hijos Python propios, pipes y limpieza de grupo; sin proveedor/daemon. |
| S7: ensayo de reserva de escritores | Sol Medium | `v13-sol-runtime` | Diseño aprobado, ensayo cfg(test) en curso | DB desechable y scheduler existente, sin schema/app productivo. |
| R2: auditoría cruzada S4/S5/N1/S6 | Carbon Low / Sol + coordinador | Lectura de cambios ajenos, sin edición cruzada | Pendiente de implementaciones | Revisar límites de buffers, duplicación, falsos positivos, sanitización y separación fixture/nativo. |

Reglas de integración: cada agente conserva un informe propio; solo el coordinador actualiza este registro. Revisar diff y pruebas antes de copiar cambios. Sin commits, push, PR ni merge en esta ejecución. Mantener worktrees hasta integrar y preservar todo su trabajo; no eliminar cambios pendientes. Antigravity usa perfil ACP gestionado y permisos revisados, sin customizaciones/MCP del workspace; nunca se sustituye el modelo solicitado silenciosamente.

## 6. Evidencias activas de C0

| Comprobación | Resultado / alcance |
|---|---|
| `pnpm install --frozen-lockfile` | Correcto en worktree coordinador y Neon; lockfile sin cambios. |
| Línea base `pnpm test` | **96 correctas**, 0 fallos en Mac. Los 2 fallos de firma de fixtures Windows no se reproducen aquí. |
| Línea base `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` | **283 correctas, 20 ignoradas**. Las ignoradas no acreditan integración real. |
| Corte C0, `cargo test ... db::` | **12 correctas**: 4 existentes, 6 de migración, 2 de identidad. |
| Corte C0, suite Rust completa | **291 correctas, 20 ignoradas**. Sin proveedores reales. |
| `pnpm build` | Correcto; aviso preexistente de import dinámico/estático de Tauri event. |
| Clippy `--all-targets -- -D warnings` | Correcto tras corregir advertencia de rango manual. Repetir tras integrar agentes. |
| Catálogo fuera de orden / error / ámbito / workspace obsoleto | [4 escenarios de navegador correctos](evidencias/2026-12-03-macos/catalog.json), puente real y backend simulado; prueba `tests/workspace_catalog_browser.py`. |
| Regresión UI integrada | [21 comprobaciones selector y recorrido conversación/overlays](evidencias/2026-12-03-macos/integracion-ui.json), Chrome y núcleo simulado; sin errores JS. Se permite elegir canal mediante `FILIGRANAS_BROWSER_CHANNEL`. |
| Streaming 6 sesiones / 300 eventos por segundo / 6 s | [Medición](evidencias/2026-12-03-macos/streaming.json): 6/6 clics atendidos, p95 9 ms, máximo 21 ms, 0 tareas largas y 0 errores. Fixture de UI, no carga real de modelos. |

Reproducción navegador: instalar `playwright` en venv temporal (no dependencia del producto), tener Chrome, arrancar `pnpm dev --host 127.0.0.1 --port 1473 --strictPort`; ejecutar `tests/workspace_catalog_browser.py`, `FILIGRANAS_BROWSER_CHANNEL=chrome python tests/integracion_ui_browser.py 'http://127.0.0.1:1473/?nucleo=simulado&escenario=sesiones'` y `python tests/rendimiento_streaming_browser.py --app 'http://127.0.0.1:1473/?nucleo=simulado#workbench' --channel chrome --sesiones 6 --segundos 6 --max-bloqueo 0.35`.

### Decisiones y límites del corte

- Migración global con transacción exterior, pasos anidables y `user_version=1` solo al confirmar todo. Base nueva sin copia redundante; base anterior con copia SQLite por `VACUUM INTO` que incluye WAL, nombre único y permisos 0600 en Unix. Integridad y claves foráneas antes/después; esquema futuro rechazado antes de cambiar pragmas. Ante referencias inválidas se conserva la base y se falla explícitamente, sin limpiar datos silenciosamente.
- Fallo tardío probado después de sesiones/tareas/runs: ni tablas parciales ni versión avanzada. Restauración probada copiando backup a otro fixture y migrándolo. No se ensayó contra el perfil real del usuario ni en Windows; no restaurar ni reemplazar automáticamente la base en uso.
- Copias válidas permanecen junto al perfil y contienen información privada. No sincronizarlas, adjuntarlas a evidencia ni borrarlas automáticamente. Si no puede crearse/sincronizarse la copia se aborta la migración. Recuperación operativa: cerrar completamente el runtime y conservar original, WAL/SHM y backup antes de restaurar sobre una copia aislada; validar integridad y contenido. La prueba automática no demuestra recuperación de disco agotado ni corte eléctrico.
- `runtime.host-id` es UUID v4 persistido en `settings`, no token, hostname ni ruta. Se valida antes de recovery en arranque y llega a la UI en `Workspace.hostId`; cambiar proyecto no lo rota, otro perfil nuevo recibe otro ID y un valor corrupto falla sin reemplazarse. Clonar un perfil conserva el ID: falta protocolo explícito de reasignación para Remote; no anunciar movilidad por este corte.
- Los números de revisión de catálogo protegen respuestas viejas de sesiones y proyectos, más comprobación de host y rutas. Un fallo preserva las sesiones y selección previas. Queda pendiente diagnóstico visible/reintento de catálogo parcial y el modelo estable de objetivos.

## 7. Próximo trabajo y puertas sin certificar

1. **N1, Carbon Low:** terminar dos P1 reproducidos (Windows no debe escribir salida ilimitada a disco; drenaje POSIX debe volver al deadline aunque siempre haya datos), aplicar parche pequeño y repetir auditoría/tests. Solo después ejecutar probe real local, sanitizado y sin daemon/credenciales. No integrar por tener diez tests verdes que no cubren esos P1.
2. **S5, Sol Medium:** implementar restauración de última selección válida por host+raíz+ruta de proyecto e hilo backend. Pruebas de catálogo reordenado, contexto ausente, storage fallido y recarga real. No incluye borradores, objetivos múltiples ni PTY. Su primer turno se detuvo por créditos; un único reintento posterior pudo reanudar el trabajo.
3. **S4 integrado, aún parcial:** validar Clippy del conjunto; antes de consumir en UI, diseñar suscripción versionada, dedupe y reconciliación de mensajes/permisos. El comando ACP solo acredita proyección de texto observado, no snapshot del runtime completo ni continuidad tras reinicio/host cerrado.
4. **E1.1 siguiente:** contratos estables proyecto/objetivo/checkout y migración reversible con ámbito backend. No quitar `work_project_active` hasta sustituirlo por reserva efectiva de escritores; no borrar worktrees ni cambiar rama principal. Terminar GF núcleo con ensayos, no por atribución de estos cortes.
5. **E1.2 → E2 → E3 → E4 → E5:** mantener orden/dependencias del plan. Diseñar AU-04/05 antes de activar automatizaciones. Integraciones externas solo con runtime, permisos y entornos reales verificados. Reconciliar todos los gates cuando llegue el documento completo; no inventar sus criterios.

### Actualización de supervisión

Sol revisó C0 y ejecutó de forma independiente los 6 ensayos de migración y 2 de identidad: sin hallazgos bloqueantes; límites de fault injection/power loss, downgrade legacy y async fuera de catálogo registrados. S1 tiene 108/108 TypeScript y compilación correcta en su worktree, aún sin integrar a espera de auditoría cruzada. N1 tuvo falta de capacidad remota HTTP503 pese a confirmar familia Neon + esfuerzo Medium; primer turno cancelado tras cinco minutos sin progreso. El único reintento de recuperación de conversación agotó timeout de 60 s en `session/load`, sin nuevo resultado del modelo ni cambios de código; procesos cerrados. No confundir alta de protocolo/modelo con capacidad operativa. No se sustituye de modelo. [Configuración/estado sanitizado](evidencias/2026-12-03-macos/agentes.json). [ADR limitado del núcleo local](ADR-001_RUNTIME.md).


### Continuación e integración tras interrupciones

- S1 y S2 revisados por el coordinador e integrados únicamente en el worktree candidato `workspace-v13`. [Hashes/rutas S1](evidencias/2026-12-03-macos/integracion-s1.json) y [S2](evidencias/2026-12-03-macos/integracion-s2.json). Suite integrada **117/117 TypeScript**, `pnpm build` correcto. Catálogo con respuesta fuera de orden y recorrido UI de Chrome repetidos en el conjunto: correctos, sin errores JS. No se repitió Rust por cambios solo frontend de esos cortes.
- Corrección de diagnóstico: el lector ACP temporal del coordinador tenía límite de línea 64KiB. Se reprodujo su fallo con una salida representativa de la especificación (99527 bytes): ValueError a64KiB, lectura correcta a4MiB. Lector ampliado y sus fallos ahora se propagan a RPC en espera. Por tanto, el timeout de reattach anterior **no es evidencia de defecto de Antigravity/Filigranas**. Los503 de falta de capacidad sí constan separadamente en log del proveedor. Tras corregir el puente se reanudó la misma conversación y se materializó el script N1.
- El usuario pidió comprobar alternativas si Neon seguía503. [Pruebas mínimas](evidencias/2026-12-03-macos/alternativas-antigravity.json): **Carbon Medium** e **Hydrogen Medium** respondieron sus marcadores con `end_turn`, esfuerzo Medium y sin503. No es prueba de implementación ni benchmark de calidad. Después el usuario autorizó explícitamente **Carbon Low** para trabajar y pidió dos agentes simultáneos. N1 se reanuda con ese modelo; Sol Medium trabaja en S3 y después audita N1.
- Revisión inicial N1: captura ilimitada mediante `subprocess.run(capture_output=True)` antes del truncado; devuelto a su autor para corregir y probar límites reales antes de aceptar. No integrado aún.
- Pendiente general: original completo de aceptación, auditoría de Carbon a S1/S2 cuando termine N1 y ensayo snapshot backend. No se afirma cerrada Fase0 ni se certifican gates.


### Estado de trabajo paralelo y revisión N1

Carbon Low está confirmado por ACP (familia `gemini-4-carbon`, `thought_level=low`) y ha publicado el script del probe y seis ensayos deterministas en su worktree. El coordinador repitió los seis ensayos: correctos. La ejecución de ese mismo comando desde la herramienta nativa de Carbon falló con `sandbox_apply: Operation not permitted` por sandbox anidado; no se atribuye ese fallo a los tests ni se simula éxito. Las pruebas del coordinador son evidencia separada. El probe aún no se ejecutó sobre CLIs reales ni se integró: debe resolver hallazgos de auditoría antes.

Sol revisó la primera versión y la versión con captura limitada: se corrigió la retención ilimitada de `subprocess.run`, pero se devolvieron NaN en timeout, caracteres de control/rutas con espacios, falso positivo de `sbx` y lectores daemon vivos si un descendiente mantiene pipes. Sol reprodujo las fallas con fixtures sin comandos externos ni fuga residual de su ensayo; falta corrección y nueva verificación del autor.

S3 (solo texto ACP sintético) integrado con [hashes](evidencias/2026-12-03-macos/integracion-s3.json): 10/10 pruebas dirigidas en el conjunto correcto. No activa IPC ni reemplaza el runtime. Sol implementa ahora S4: proyección real ACP con límites por recurso y agregado, sin mantener locks externos bajo proyección, identidad validada en backend y sin afirmar consistencia de permisos/estado externo. Agotamiento de presupuesto deshabilita la proyección, nunca la conversación. La UI aún no consume ese contrato; revisión e integración S4 pendientes. Preferencia de coordinación de dos agentes y Carbon Low guardada y verificada en Brain #825 (ámbito proyecto); no se copiaron logs/transcripciones a memoria.


Verificación integrada adicional tras S3: `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` **301 correctas, 20 ignoradas**, Clippy `--all-targets -- -D warnings` correcto. No se cuenta el prototipo test-only como funcionalidad de producción. S4 tiene implementación inicial y fixtures en compilación en el worktree de Sol; todavía no está integrado. Carbon Low recibió por separado los cuatro hallazgos de revisión (NaN, lectores huérfanos, sanitización y sbx ambiguo) y prepara correcciones; no se ha aceptado N1 por los seis tests iniciales.

Visibilidad aclarada al usuario: la lista de subagentes de este chat solo contiene Sol; la segunda ejecución real es la CLI `agy acp` con Carbon Low, fuera de esa lista. El coordinador comprobó proceso, configuración efectiva y eventos recientes; no crea una tarjeta ficticia ni sustituye Carbon por un proxy GPT. Los estados de ambos se comunican por separado. Los permisos de escritura del actor ACP se limitan a las tres rutas asignadas de N1; los comandos y la integración siguen sujetos a revisión.


### Integración S4 y cierre de revisión parcial

S4 revisado y aplicado desde patch exclusivo del autor al candidato. [Hashes/rutas](evidencias/2026-12-03-macos/integracion-s4.json). Suite integrada **313 Rust correctas, 20 externas ignoradas**; `pnpm build` correcto. Nuevo comando protegido por main webview valida host, sesión directa ACP, pertenencia y raíz del proyecto; lectura no crea slot ni arranca proveedor. Presupuesto de observación acotado y separado de ejecución. Sin frontend conectado, suscripción versionada, liveness ni permisos coherentes anunciados. No se convierte en cumplimiento completo WS-04 por su incorporación.

N1 última revisión: diez unittest nuevos pasan por coordinación, pero Sol reprodujo otros dos P1 fuera de cobertura en hash `c3e49d86…`. Carbon Low los corrige mediante parche pequeño en segmento de contexto nuevo para reducir relecturas del historial. Su informe debe actualizar la plataforma no ensayada/unsupported y el número real de tests. Su comando sandbox sigue bloqueado, así que los resultados propios y del coordinador se mantienen separados. El resto del desarrollo independiente continúa.


### Cierre integrado de N1/N2 y selección S5

- N1 se integró tras normalizar únicamente el formato del patch final del autor y verificar sus doce regresiones. Probe real de versiones/help en este Mac: JSON sin rutas personales, sin ninguna integración declarada verificada; `sbx` ausente y ayuda genérica Docker rechazada. Agy queda unconfirmed por su `--version`, no por sus turnos ACP reales. [Datos](evidencias/2026-12-03-macos/host-probe.json), [manifest N1](evidencias/2026-12-03-macos/integracion-n1.json).
- N2 añade dos tests de procesos reales propios. El coordinador devolvió una carrera del handshake (el nieto podía morir antes de producir R); el autor la corrigió con sincronización padre↔nieto y precondición start_new_session. Reemplazos JSON aplicados solo con coincidencia única. Conjunto **14/14 Python correcto**, sin red/proveedores/daemon. [Manifest N2](evidencias/2026-12-03-macos/integracion-n2.json).
- S5 se integró tras revisión Carbon y coordinador: **121/121 TS**, build y Browser de recarga real en el candidato correctos. Se conservaron fallos antes de los arreglos de reset inicial, n, recuperación tardía sobre PM/c y selección pendiente perdida tras reset; corregidos y repetidos. Aviso corrupto obsoleto no borra estado sano. [Manifest S5](evidencias/2026-12-03-macos/integracion-s5.json), [auditoría y reconciliación](sesiones/REVISION_S5_CARBON.md). La prueba UI integrada anterior también pasa, sin errores de página.
- S6 es una evolución aditiva de identidad, no una tabla/motor nuevo de workspaces: `projects.project_id`, `work_sessions.project_id` y contexto compuesto derivado. Patch separado del autor e informe disponibles; **no integrado aún** en el corte histórico 2026-12-03 (integrado y verificado en 2026-12-04, ver §8). Revisión prioriza migración/backfill y lectura autorizada sin crear identidades. El autor informó 327 Rust / 20 ignoradas, 121 TS / build / Clippy all-targets y Browser S5 frío correctos. No tocaron la base personal ni se instalaron apps.
- S7 investiga la exclusión de escritores por checkout con tipos/SQLite existentes y conexiones/barreras reales en fixture; solo cfg(test), sin activar leases ni asumir que un rol/ruta declarados sean solo-lectura. PM→delegado y estado uncertain se investigan antes de ampliar multiworkspace (integrado y verificado en 2026-12-04, ver §8).

---

## 8. Reconciliación y verificaciones ejecutadas en sesión única · Mac, 2026-12-04

A partir de 2026-12-04 el trabajo continúa en una única sesión directa sobre `workspace-v13` (`sesion/workspace-v13`), sin coordinador, subagentes ni procesos externos de agentes. Los resultados siguientes corresponden a ejecuciones reales en esta sesión, separados de las evidencias históricas de 2026-12-03.

### 8.1 Estado inicial y procedencia de artefactos recuperados

- Los directorios temporales `/tmp/filigranas-v13-evidence/`, `/tmp/filigranas-v13-agy/` y `/tmp/filigranas-v13-qa/` ya no existían al iniciar esta sesión. No se atribuyó ningún log temporal ausente al candidato.
- La especificación `FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md` sigue incompleta (345 líneas; termina en §21 sin escenarios T00–T123 ni §22–23). Ningún gate queda certificado.
- **S6 (ya aplicado en candidato):** comprobados los SHA-256 de los 8 archivos contra `evidencias/2026-12-03-macos/integracion-s6.json` (coincidencia exacta), revisados `src-tauri/src/project_identity.rs` y `src-tauri/src/db.rs` (`SCHEMA_VERSION = 2`, backup `0o600` + `VACUUM INTO`, transacción única, `resolve` de solo lectura), y repetida toda la verificación en el candidato.
- **Corrección harness S5 (`tests/browser/workspace_selection_browser.py`):** recuperada del worktree histórico `v13-sol-runtime` (procedencia explícita, no el parche temporal original) con resolución de la última URL cargada por módulo (`performance.getEntriesByType('resource').filter(...).at(-1)`) para evitar instancias duplicadas del modelo bajo HMR de Vite. Verificada en navegador real con `uv run --with playwright` contra Vite `127.0.0.1:1473/?nucleo=simulado` (backend simulado, puente real).
- **S7 (`src-tauri/src/writer_admission_probe.rs` + `#[cfg(test)] mod writer_admission_probe;` en `lib.rs`):** recuperado del worktree histórico `v13-sol-runtime` (procedencia explícita, no el parche temporal original), revisado en esta misma sesión (sin independencia externa) e integrado. Solo `#[cfg(test)]`, sin cambios de producción ni esquema. [Informe y revisión S7](sesiones/S7_ADMISION_ESCRITORES.md).
- **S8 (sandbox nativo Codex sin modelo):** no había avance previo en los worktrees. Inspeccionados `codex --version` (`codex-cli 0.173.0`), `codex app-server --help` y `codex app-server generate-json-schema`. Implementada prueba ignorada `codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write` usando `command/exec` (sin modelo, hilo, turno ni prompt; `-c mcp_servers={}`) en scratch desechable con `RAII`. [Informe S8](sesiones/S8_CODEX_SANDBOX.md).
- **S9 (ámbito estricto de archivos y PTY · `ED-01`/`WS-02`/`RM-01` parcial):** añadido `paths::inside_strict` (rechaza rutas absolutas, `..`, symlinks internos/externos y reparse points), lectura/guardado atómico versionado por SHA-256 resuelto por identidad lógica (`files::scoped_read_text`, `files::scoped_write_text`, con rechazo explícito `conflict:` ante edición concurrente) y metadatos de ámbito `PtyScope` + `pty::pty_scopes` (solo lectura de `runtime.host-id` y `projects.project_id`, `runtime: "host"`). Contratos IPC aditivos en `src/ipc.ts` y respuestas explícitas no simuladas en `src/mock.ts`. Sin conectar aún a Monaco ni a UI de terminales.
- **S10 (bloques multimodales ordenados y capacidades · `CH-01..03` parcial, commit `c51f2a0`):** añadido documento de bloques ordenados (`MessageBlock`, `Message::prepare_blocks`, `serialize_for`) en `attachments.rs` con hash SHA-256, validación de MIME por contenido real, staging `0o700`, serialización intercalada exacta para Claude/Codex, mapeo determinista `Imagen A/B` para visión no intercalada, bloqueo explícito `adapter_no_vision:` para motores sin visión, y comando `adapter_capabilities`. Conectado de extremo a extremo en `claude::session_send` y `codex::coordinator_send` vía parámetro aditivo `blocks`.
- **S11 (control de cola persistente y capacidad `steer` · `Q-01..02` parcial):** añadidos `runs::list_queued`, `runs::edit_queued`, `runs::set_queued_paused` (`queued` ↔ `paused` respetado por `claim_queued` y cancelable desde `flow_cancel_run`), comandos Tauri `flow_queue_list`/`flow_queue_edit`/`flow_queue_pause`, y flag explícito `steer` en `AdapterCapabilities` (`codex: true`, `claude/acp: false`, sin degradación silenciosa a cancelación/reenvío). Contratos IPC en `src/ipc.ts` y `src/mock.ts`.

### 8.2 Matriz de comprobaciones ejecutadas en esta sesión (2026-12-04)

| Comprobación | Comando | Resultado en `workspace-v13` | Alcance / límites |
|---|---|---|---|
| Suite TS (S6) | `pnpm test` | **121 passed, 0 failed** | Sin cambios TS en S7/S8 |
| Build frontend (S6) | `pnpm build` | **exit 0** | Aviso preexistente de import dinámico/estático `@tauri-apps/api/event.js` |
| Probes Python N1/N2 | `python3 -B -m unittest discover -s tests -p 'test_workspace_v13_probe*.py'` | **14 passed, 0 failed** | Procesos Python locales; sin proveedor/daemon |
| Browser selección S5 | `WORKSPACE_SELECTION_URL='http://127.0.0.1:1473/?nucleo=simulado' uv run --with playwright python3 tests/browser/workspace_selection_browser.py` | **OK** (`exit 0`, 0 `pageerror`) | Harness actualizado; backend simulado, puente real |
| Rust S6 (antes de S7) | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` | **327 passed, 0 failed, 20 ignored** | Verificación propia de S6 en candidato |
| Rust S7 dirigido | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml writer_admission_probe:: -- --nocapture` | **9 passed, 0 failed** | Solo ensayo `cfg(test)` en DB desechable |
| Seatbelt local (1 ignorada) | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml antigravity::tests::macos_policy_is_effective_for_native_operations_and_descendants -- --ignored --exact --nocapture` | **1 passed, 0 failed** (`0.04s`) | Kernel macOS `sandbox-exec` sin modelo/cuenta; no certifica todo Antigravity |
| Codex sandbox S8 (1 ignorada) | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml codex::tests::real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write -- --ignored --exact --nocapture` | **1 passed, 0 failed** (`0.69s`) | `codex app-server` `command/exec` (`readOnly` deniega, `workspaceWrite` permite solo en scratch); no certifica PM, roles, quiescencia ni leases |
| Rust completo (tras S10+S11) | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --quiet` | **345 passed, 0 failed, 21 ignored** | +4 pruebas S10 (`attachments` bloques ordenados/MIME/visión) +1 prueba S11 (`runs::queue_control_tests`); 21 ignoradas |
| Clippy estricto (tras S10+S11) | `cargo clippy --locked --offline --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | **exit 0** (0 warnings) | Incluye targets de pruebas |
| TS + Build (tras S10+S11) | `pnpm test && pnpm build` | **121 passed, 0 failed; build exit 0** | Contratos aditivos `ipc.ts` y `mock.ts` |

Resumen estructurado: [verificacion-integrada.json](evidencias/2026-12-04-macos/verificacion-integrada.json).

### 8.3 Entregas integradas en `main` y PRs activas (2026-12-04)

| PR | Estado | Alcance implementado y verificado |
|---|---|---|
| **#73** | **MERGED** | Base E1 (`C0–S11`): migraciones v2 con backup WAL `0o600`, `runtime.host-id`, `projects.project_id`, continuidad de stream/permisos, proyección ACP parcial, S5 browser, S7 probe, S8 Codex `command/exec` sandbox, S9 ámbito estricto + SHA-256 + `pty_scopes`, S10 bloques multimodales ordenados (`CH-01..03`), S11 cola editable/pausable (`Q-01..02`), fix `dompurify >= 3.5.0` y tests Windows. |
| **#74** | **MERGED** | E1.2 `codex::coordinator_steer` (`turn/steer` `Q-01`) y `codex::codex_pin_model` (`immediate` / `pending_next_turn`, `MD-01`). |
| **#75** | **MERGED** | E2.1 `src-tauri/src/inbox.rs` (`IN-01..02`): tabla `inbox_items`, captura transversal/proyecto, búsqueda y promoción transaccional idempotente a `tasks`. |
| **#82** | **MERGED** | Consolidado P0/E2–E3 (sustituye #76/#78/#79/#80/#81): `automation.rs` (`AU-04..05`: `automationRootId`, reservas atómicas `IMMEDIATE`, tope duro 3 reparaciones/incidente sin reset por SHA, 2 deploys staging, kill-switch global persistente, reconciliación `uncertain`), `studio_artifacts.rs` (`ST-01..03`), `quota_policy.rs` (`AU-01`, `AU-03`), `sandbox.rs` (`SB-01..03`: detección `sbx` sin fallback a Docker Engine) y `qa_policy.rs` (`QA-02`, `QA-06`). |
| **#83** | **MERGED** | E2 `context_economy.rs` (`TK-01..02`, compactación versionada con fixture A/B ≥20% reducción), `handoff_tx.rs` (`AU-02`/`MD-02`, máquina de estados estricta + `origin_stopped` + `strictest_ceiling`), `cross_review.rs` (`OR-02`/`GH-01`, revisión sobre SHA fijo + invalidación `stale`). |
| **#84** | **MERGED** | E3.2/E4.2 `remote_pairing.rs` (`RM-02..03`), `dokploy.rs` (`DP-01..04`) y `cloudflare.rs` (`CF-01..04`). |
| **#85** | **MERGED** | Módulos frontend v1.3 (`src/qaCursor.ts` `QA-03`, `src/orderedComposer.ts` `CH-01..02`, `src/chatTurnCards.ts` `UI-01`) y `tests/v13FrontendModules.test.ts` (124/124 TS). |
| **#86** | **MERGED** | E4.1 `delivery_auto.rs` conectado a `automation::reserve_action` (`CI-01..03`: kill-switch global y tope duro de 3 reparaciones a través de SHAs). |
| **#87** | **MERGED** | Puente UI v1.3 (`src/puente/v13.ts`, `src/main.ts`, `src/puente/adjuntos.ts`, `src/mock.ts`, `tests/browser/v13_ui_browser.py`): modales funcionales de Bandeja rápida, Control global (kill-switch, cuotas, diagnóstico `sbx`) y `ACT.dirigirTurno`; verificado con Playwright (`v13_ui_browser.py` + `workspace_selection_browser.py`). |
| **#88** | **MERGED** | `src-tauri/src/writer_lease.rs` (`WS-02` P0): tabla de producción `checkout_writer_leases`, reserva atómica `IMMEDIATE`, distinción PK/UNIQUE vs FK, canonicalización de checkout, fencing por `generation` y reconciliación con salida confirmada. |
| **#89** | **MERGED** | Cableado UI en `src/puente/studio.ts` (`ST-01..03` artefactos versionados y comentarios), `src/puente/herramientas.ts` (`ED-01` `scopedReadText`/`scopedWriteText` SHA-256) y `src/puente/terminales.ts` (`ED-01` `pty.scopes()`). |
| **#90** | **MERGED** | Actualización intermedia de este registro de evidencias. |
| **#91** | **MERGED** | Cola persistente (`Q-02`), tarjetas de turno (`UI-01`), validación de bloques (`CH-01..02`), cursor guante SVG QA (`QA-03`) y E2E Playwright `v13_chat_queue_browser.py`. |
| **#92** | **MERGED (`e9684c7`)** | `writer_lease` (`WS-02` P0) conectado al despacho real de turnos (`claude.rs`, `codex.rs`), liberación en `runs::finish` y retención conservadora `uncertain = 1` en `runs::recovery` (371 Rust tests OK). |
| **#93** | **MERGED** | Multi-workspace por proyecto (`WS-01`): columna `checkout` en `work_sessions`, índice `work_checkout_active`, `work_list_active` y `work_create_isolated` (11/11 `work::`, 12/12 `db::`). |
| **#94** | **MERGED** | Guardia de visión inline en `window.send` (`src/puente/workbench.ts`) + prueba `tests/v13VisionGuard.test.ts` (125/125 TS). |
| **#95** | **MERGED** | Paneles UI E2/E3/E4 (`crossReview`, `contextEconomy`, `handoffTx`, `remotePairing`, `dokploy`, `cloudflare`) + Playwright `v13_e2_e4_panels_browser.py`. |
| **#96** | **MERGED** | **Auditoría P0**: elimina confianza en `mutating_authorized` en `qa_policy.rs` sustituyéndolo por tokens de un solo uso SHA-256 (`qa_mutation_approvals`, `grant_mutation_approval`) y añade ciclo real de subprocesos `sbx` en `sandbox.rs` (sin fallback a Docker Engine). |
| **#97** | **MERGED** | Transporte HTTP/TCP real en `dokploy.rs`, `cloudflare.rs` y `remote_pairing.rs` verificados contra `std::net::TcpListener`. |
| **#98** | **MERGED** | Actualización intermedia de este registro de evidencias. |
| **#99** | **MERGED** | Correcciones P0/P1 de auditoría independiente en `automation.rs`, `delivery_auto.rs`, `handoff_tx.rs` y `quota_policy.rs`. |
| **#100** | **MERGED** | Separación de workspace principal frente a workspaces aislados en `work.rs`. |
| **#101** | **MERGED** | P0 seguridad: bloquea transición manual a `applied`/`reconciled`/`uncertain` en `cloudflare.rs`; `dokploy.rs` exige verificación real de estado + SHA/digest; `qa_policy.rs` vincula token a `(session_id, origin, actor_id, action_kind, target_selector)`. |
| **#102** | **MERGED (`0f6a81a`)** | P0 aislamiento multi-workspace en `work.rs` (`by_id`, `active_for_checkout`, `for_session` en `join`, `assign`, `before_turn`, `context`, `start`, `git_idle`). |
| **#103–#109** | **MERGED** | Lote P0/P1 anterior (`work.rs` validación Git, `sandbox.rs` sin lock + timeout, `dokploy.rs`/`cloudflare.rs`/`qa_policy.rs` tokens y conflictos, `runs.rs` bloques en cola, `remote_pairing.rs` servidor HTTP persistente + SSE, `browser.rs`/`v13.ts` cursor sin coordenadas simuladas, registro de evidencias). |
| **#110–#113** | **MERGED (`4b68535`)** | Consolidación integral tras auditoría independiente: cableado IPC completo sin `#[allow(dead_code)]`, anti-inyección `curl -K -`, SSRF IPv4-mapeado en IPv6, `context_envelope` prefijo+sufijo en bloques ordenados, liberación atómica de `writer_lease` en `runs::finish`, anti-replay con nonces y bloqueo `0.0.0.0` en Remote, `work_create_isolated` fuera de lock SQLite y `work::idle` acotado al checkout. |
| **#114–#120** | **MERGED (`dc496ea`)** | Separación CI/CD + instaladores bajo demanda + `channel-guard.mjs`/`check-monotonic.mjs`, compositor multimodal ordenado extremo a extremo, aislamiento por raíz/registro Git de worktrees + `sandbox_create` por `workspaceId`, lock-free HTTP CAS en Dokploy/Cloudflare, nonces con clock skew en Remote y corrección de borradores de publicación (#120). |
| **#121** | **MERGED (`f3501db`)** | **Especificación canónica completa:** incorpora íntegramente `FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md` (1.148 líneas, 71 requisitos, 124 escenarios `T00–T123` y secciones `1–23`). |
| **#122** | **MERGED (`6066afc`)** | **Bloque 1 (Cola multimodal `T12–T19`):** separa aceptación durable de reserva de ejecución (`task_runs_active` parcial, 1 turno activo + N en cola), `reorder_queued`/`flow_queue_reorder`, `edit_queued` sin duplicar instrucciones antiguas y regresión en disco `t16_active_turn_plus_three_queued_...`. |
| **#123** | **MERGED (`232d2ff`)** | **Bloque 2 (Remote real):** consumidor `process_pending_remote_commands` conectado a `task_runs`, derivación en host de `resourceKey`, revalidación de revocación/permisos/generación de lease, y `recover_interrupted_remote_commands` (`running` → `uncertain`). |
| **#124** | **MERGED (`b2913e2`)** | **Bloques 3–6 (QA, Dokploy, Cloudflare y lógica compartida):** lease QA unificado por WebView/proyecto (`qa_webview_user_control_active:`), `project` obligatorio en `browser_qa_execute`, snapshot inmutable de destino `(app_id, endpoint_url, environment)` en aprobaciones y despliegues Dokploy (`dokploy_target_mutated:`), y `verified_tls_mode = "unknown"` + reconciliación por `provider_record_id` exacto en Cloudflare. |
| **#125** | **MERGED (`561acb3`)** | Actualización del registro de evidencias sobre `dc496ea`. |
| **Cierre definitivo (`sesion/v13-cierre-definitivo`)** | **CANDIDATA EN PR** | **Remote PTY vivo + concurrencia + no-degradación `steer`:** `pty::Ptys` `Clone` (`write_in_project`/`resize_in_project`), ejecución real en PTY desde `remote_pairing.rs`, `enqueue` con `blocks` + `wake_queue`, `cancel` con interrupción de proceso vivo, rechazo explícito de `steer` no soportado/inactivo, servidor HTTP concurrente (hasta 16 conexiones simultáneas). **Browser QA confirmación DOM real:** protocolo `QA_ACK_PREFIX` sobre `on_document_title_changed` con coordenadas reales de `getBoundingClientRect()` y propagación de `qa_selector_not_found`, expuesto en `src/ipc.ts` (`browser.qaExecute`). **Eliminado último `#[allow(dead_code)]` no condicional** (`qa_policy.rs`). **Consolidación UI `src/puente/v13.ts`:** edición por bloques y reordenación ↑/↓ en cola, compactación sobre historial real (eliminado stub), fuga de `keydown` y duplicación de listeners corregidas, y cableado completo de Remote, Dokploy, Cloudflare (TLS deseado vs verificado `unknown`), Browser QA, esperas de cuota y sandboxes. |

### 8.4 Métricas reales medidas en la candidata (`sesion/v13-cierre-definitivo` sobre `561acb3`)

| Suite / Medición | Comando exacto | Resultado real medido |
|---|---|---|
| Rust unit + integración + concurrencia + PTY real | `cargo test --lib -- --test-threads=4` | **390 passed, 0 failed, 21 ignored** (9.12 s) |
| Clippy estricto (lib + tests) | `cargo clippy --all-targets -- -D warnings` | **0 warnings, 0 errors** (4.24 s) |
| `#[allow(dead_code)]` no condicional en `src-tauri/src/` | `grep -rn "allow(dead_code)" src-tauri/src/` | **0** (solo 3 `cfg_attr(not(target_os = "macos"))`) |
| Frontend TypeScript + Vite build | `pnpm build` | **exit 0** (141 ms; `dist/assets/index-*.js` 561.58 kB / **176.66 kB gzip**) |
| Frontend unit + contratos + CI/CD | `pnpm test` | **137 passed, 0 failed** (1.69 s) |
| Playwright E2E (Chromium headless, 5 suites) | `tests/browser/*.py` sobre Vite `?nucleo=simulado` | **5/5 PASSED** (15 s total, 0 `pageerror`) |

### 8.5 Reconciliación de los 71 requisitos, 124 escenarios (`T00–T123`) y entregas `E1–E5`

- **Requisitos (71 totales en la spec canónica):**
  - **53 requisitos implementados y verificados extremo a extremo en local/integración/E2E:** `VT-01`, `WS-01..05`, `IN-01..02`, `CH-01..03`, `Q-01..02`, `MD-01..02`, `TK-01..02`, `AU-01..05`, `ST-01..03`, `GH-01`, `BR-01`, `ED-01`, `OR-01..02`, `CI-01..03`, `UI-01..03`, `RM-01..05` (contrato + loopback + PTY real), `QA-01..06` (contrato + DOM ack + cursor), `AR-01..05`, `SEC-01`, `NF-01` (presupuestos locales).
  - **18 requisitos implementados en código y verificados en contrato/loopback, pero bloqueados para certificación final por infraestructura externa:** `RM-06` (ThinkPad Windows real), `DP-01..05` (instancia Dokploy staging/producción), `SB-01..06` (binario `sbx` / microVM real), `CF-01..05` (zona/token Cloudflare de ensayo).
- **Escenarios `T00–T123` (124 totales):**
  - **Verificados en local (unitarios, integración en disco/TCP/PTY y Playwright E2E):** `T00–T13`, `T15–T35`, `T41–T49`, `T51–T52`, `T55`, `T57–T59` (contrato/PTY), `T84–T90`, `T92`, `T103`, `T109–T122` (**87 escenarios con evidencia automatizada local**).
  - **Bloqueados por entorno/infraestructura externa (sin simular pase):** `T14` (visión LLM en vivo), `T36–T40` (cuotas/429 reales en vivo), `T50` (soak 8 h), `T53` (benchmark A/B Orca/VS Code), `T54` (instalación firmada en equipo limpio), `T56`, `T60–T66`, `T101`, `T107` (ThinkPad Windows real), `T67–T74`, `T91`, `T102`, `T108` (Dokploy/Cloudflare reales), `T75–T83`, `T105` (`sbx` microVM real), `T93–T100` (Cloudflare zona ensayo), `T104` (proveedor vivo), `T106` (combinado externo), `T123` (auditoría E2E con infraestructura real) (**37 escenarios pendientes de entorno externo**).
- **Entregas y gates (`G0–G11`, `GA`, `GF`, `GE1–GE5`):**
  - **E1–E2 (Núcleo, Workspace, Compositor, Cola, Economía, Revisión, Studio, Brain, Editor, CI/CD):** código y verificación automatizada completos; cierre formal de gates sujeto a `T50`/`T53`/`T54`.
  - **E3–E5 (Remote Mac–ThinkPad, Dokploy, Cloudflare, Docker Sandboxes, cierre global):** contratos, seguridad, UI y transporte real completos y verificados en loopback/PTY; gates `GE3–GE5` permanecen **NO CERTIFICADOS** por ausencia de `sbx`, ThinkPad, Dokploy staging y zona Cloudflare de ensayo.
- **Instaladores y publicación:** última candidata publicada en GitHub Releases `v0.2.70-dev.0`; workflows `ci.yml`, `installers.yml` y `release.yml` separados, con validación de monotonicidad y firmas preservadas. Generar nueva candidata requiere disparar `workflow_dispatch` tras fusionar la PR en `main`.

### 8.6 Separación estricta: verificado local/sintético vs bloqueos externos reales

- **Coordinación multiagente:** los proveedores externos solicitados (**Antigravity Neon Medium** y **GPT-6.1 Sol Medium**) no están disponibles en esta sesión; no se simula su participación.
- **Bloqueos externos inevitables:**
  1. **Docker Sandboxes (`sbx`):** binario `sbx` ausente en este Mac (`Docker 29.9.2` presente; fallback a Docker Engine ordinario prohibido por `SB-01`).
  2. **Cliente remoto físico ThinkPad Windows:** no disponible en red privada/Tailscale para `RM-06`.
  3. **Instancia Dokploy de ensayo y token autorizado:** no disponibles para `DP-01..05`.
  4. **Zona Cloudflare de ensayo y token scoped:** no disponibles para `CF-01..05`.
  5. **Sesiones LLM en vivo con cuota real / soak 8 h / benchmark A/B / firma de instalador en producción:** fuera del alcance autónomo sin credenciales ni autorización explícita de publicación.
