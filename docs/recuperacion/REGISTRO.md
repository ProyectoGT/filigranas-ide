# Registro de recuperación (auditoría del 9-12-2026)

Registro único de la recuperación: hallazgo → causa/estado → issue → PR/commit → prueba → resultado → pendiente.
No sustituye al plan maestro ni a `docs/aceptacion-v1.md`; enlaza a ellos. Seguimiento en GitHub: #171 (correcciones),
#172 (validación nativa), #173 (integraciones), #174 (Jev y gates), #175 (H5 y distribución), #176 (identidad), #170 (aceptación global).

**Estados:** por contrastar · reproducido · corregido en rama · integrado · verificado · bloqueado · aceptado.
«Verificado» indica la clase de prueba (Rust, controlada, nativa, externa). Nada figura como aceptado sin el recorrido nativo
sobre un binario identificado.

## Baseline

| Campo | Valor |
|---|---|
| SHA auditado | `65b216eab024120d3fe0f7c21f93afc7ad7820a4` |
| `main` al empezar (9-12-2026, 23:00) | `0f36471` (#178: `c036ffc`, B-01 para perfiles v8 Dokploy) |
| Releases publicadas | 0.2.70 (SQLite v2, Dokploy) · 0.2.71–0.2.78 (v3, Dokploy) · 0.2.79 (`490e10d`, v8, Coolify, anterior a #168) |
| Equipo de verificación | macOS 27.2.1 arm64 |
| Toolchain | rustc/cargo 1.100.0 · Node 26.14.0 · pnpm 11.13.1 · SQLite CLI 3.54.0 · Python 3.15.2 |
| CLIs de proveedor (sin actualizar durante las comparaciones) | Claude Code 2.1.339 · codex-cli 0.174.0 |
| Paquete de la auditoría | `Filigranas_Evidencias_y_Ejecucion_2026-12-09.zip` (29 entradas FE/B/V/IN/O, probes y logs) |

**Perfiles.** Desarrollo (`pnpm app`) y aplicación instalada comparten el identificador `com.filigranas.ide` y, por tanto,
el perfil de `~/Library/Application Support/com.filigranas.ide`. Ninguna prueba de esta recuperación abre ese perfil: las
migraciones se prueban con fixtures en directorios temporales; los recorridos nativos se ejecutarán con `HOME` aislado y
credenciales sintéticas. Separar el perfil de desarrollo del de uso diario sigue pendiente en #171.
**Actualización 28-12-2026:** resuelto en #191 (`6bcb885`): `pnpm app` usa `com.filigranas.ide.dev` (`src-tauri/tauri.dev.conf.json`). El llavero y las sesiones de las CLI siguen compartidos.

**Procedimiento para ensayos nativos (preparado, no ejecutado).**
- `HOME` apunta a un directorio temporal, lo que da un perfil propio en `$HOME/Library/Application Support/com.filigranas.ide`.
- La base del perfil se genera con los fixtures históricos o se crea vacía.
- Se preconfigura `settings.cli_auto_update = '0'`. Por defecto `tools::start_auto` actualiza las CLIs instaladas en el equipo, y eso rompería la estabilidad de versiones de la comparación y tocaría herramientas del usuario. Desde #191 y #306, desarrollo y los perfiles con otro identificador ya no actualizan las CLI salvo activación expresa.
- Solo se usan credenciales sintéticas: el llavero del sistema es compartido.

## Perfiles históricos reales

`src-tauri/tests/fixtures/perfiles-historicos/` contiene perfiles generados por el `db::open` **de cada revisión antigua**
(`scripts/recuperacion/generar-perfil-historico.sh`), no por el esquema actual con columnas eliminadas (B-04). Datos sintéticos
en `scripts/recuperacion/datos-sinteticos-perfil*.sql`.

| Fixture | Revisión | SQLite | SHA-256 |
|---|---|---|---|
| `v0.2.78-dev.0-v3-dokploy.sql` | release 0.2.78 (`39f37c2`) | v3 | `8a0ae267460060c1fae3df6caf67cbcbc5fad78277ccae660d9cc67efe1317bd` |
| `f75ece5-v8-dokploy.sql` | `f75ece5` (v8 de desarrollo con Dokploy) | v8 | `da7ad9879721cbc6f20fb419b1aea14b1e486746a60efb0982c979f2e9dd5daa` |
| `v0.2.79-dev.0-v8-coolify.sql` | release 0.2.79 (`490e10d`) | v8 | `3ef3d574e15499a0cf59a5dfa85e86f6d5dc6ca2ce68195c29664d208295ef17` |

Pendiente: perfiles de 0.2.70 (v2) y anteriores a la ruta `src-tauri/src/db.rs` actual.
Para v2 existen un fixture y su prueba de migración en `sesion/v41-h5-candidata` (`7b53938`), rama publicada, sin PR y **sin integrar en `main`**. v2 sigue pendiente aquí.

## Hallazgos

| ID | Prio | Estado | Issue | PR / commit | Prueba y resultado | Pendiente |
|---|---|---|---|---|---|---|
| B-01 | P0 | integrado · verificado (Rust) | #171 | #178 `c036ffc` | `historical_profiles_upgrade_preserving_rows_cloudflare_writer_and_backup`: v3 y v8 Dokploy reales abren, conservan todas las filas, crean una copia y la restauran | Arranque nativo con copia de perfil (#172/#175) |
| B-02 | P1 | integrado; aceptación pendiente | #171 | #179 | Antes: `CHECK constraint failed` al escribir `coolify_delegated` en v3 real. Después: CHECK ampliado sin mover filas; `dokploy_delegated` se conserva y sigue bloqueando la escritura directa; planes DNS intactos; fallo intermedio revierte todo | Ensayo nativo con copia de perfil |
| B-02b | P2 | integrado; aceptación pendiente | #171 | #179 | `dokploy_era_tokens_are_found_and_kept_under_dokploy_namespace`: claves Dokploy al llavero `dokploy/…`, nunca como Coolify | Ensayo nativo con copia de perfil |
| B-03 | P1 | integrado; staging pendiente | #173 | #192 `f4b99e4` (main `bc0d70e`) | Contrato Coolify v4.7.10 con fixtures independientes; rojo genuino: aceptación oficial pierde UUID en main; verde tras corregir. Preflight SHA, UUID/commit/salud, rollback verificable e incertidumbre conservadora. Revisión independiente atendida. | Instancia staging; /deploy sin SHA atómico (`supports_immutable_sha=false`); Compose no verificable bloqueado |
| B-04 | P1 val. | evidencia independiente preparada y verificada (controlada) | #171/#173 | #179 y #192 | Perfiles históricos reales y fixtures HTTP basados en OpenAPI/enum upstream v4.7.10 con hashes verificados. | Cobertura y aceptación de integración real |
| B-05 | P2 | integrado; aceptación pendiente | #173 | #192 `f4b99e4` (main `bc0d70e`); #220 `c7d4b42` | HTTP de verify/reconcile/logs/cancel/rollback fuera del mutex SQLite; test verifica mutex disponible durante 8 llamadas y pausa durante fetch impide éxito tardío. | Pausa global y latencia bajo carga de staging |
| B-06 | P1 | integrado; aceptación pendiente | #171 | #180 | `paused_items_keep_no_capacity_and_survive_restart_and_provider_close`: antes, un pausado cuenta como activo; después, cupo 0, pausa conservada tras cierre de proveedor y reinicio, reanudar reclama la misma fila | Ensayo nativo pausa → cerrar → reabrir → reanudar |
| B-07 | P2 cond. | integrado; certificación T2 pendiente | #174 | #199 `b3be122` | El encargo es la sesión: `asesor.rs` suma los tokens T2 de todos sus turnos (`tokens_t2_sesion`), aunque `orquestacion.rs:260` siga pasando 0. `rf06_presupuesto_acumulado_por_sesion` | Certificar con TypeSafe real (sin credenciales) |
| FE-01 | P1 | integrado; aceptación pendiente | #171 | #182; seguimiento #190 `85be8b3` (main `1cac7b3`) | Arnés con `RealBackend`/`createApp` reales en condiciones cliente: antes escribe un lienzo vacío tras una lectura fallida; después cero escrituras y A→B→A sin duplicar tarjetas libres (defecto adicional corregido)  Revisión: con notas pendientes se pierden tarjetas; regresión roja→verde en #190 (Solid cliente). | Autosave reescribe una vez el documento recién hidratado (idéntico); nativo |
| FE-02 | P1 | integrado; aceptación pendiente | #171 | #183 | `tests/terminalContext.test.ts`: 0/5 antes, 5/5 después (A→B→A mismo host sin cerrar PTY, retain por contexto, worktree de sesión, cwd visible, input al PTY correcto) | PTY nativo; colección por sesión (decisión de producto) |
| FE-03 | P1 | integrado; aceptación pendiente | #171 | #181 | `tests/editor-conflicto.test.ts`: 6/8 fallan antes, 8/8 después (Guardar, Guardar y cerrar, buffer limpio, navegación, recuperación) | Nativo; sin acción «Sobrescribir» |
| FE-04 | P1 | integrado; aceptación pendiente | #171 | #185 (apilada sobre #182) ; seguimiento #190 `31db911` (main `1cac7b3`) | Arnés `contextoProyecto`: B lenta, endpoint fallido, A→B→A, refresco parcial; probe deja de mostrar PR/contenedor de A como B  Revisión: unlinked son globales, no contenedores del proyecto; exclusión y rechazo antes de IPC, rojo→verde en #190. | `selectProject` sin test unitario (importa Tauri); estados de lecturas no Docker/PR sin pintar |
| FE-05 | P1 | integrado; aceptación pendiente | #171/#172 | #184 `8833fc6` (main `9a185db`) | `tests/hilosEnvio.test.ts` (arnés `hilosEnvio`): fallo desde padre/hijo → 0 envíos; cambio de sesión durante la espera → envío solo al id nuevo. Usa `createApp` con un adaptador controlado, sin montar el Composer | Nativo con proveedores |
| FE-12 | P2 | integrado; falta prueba desde `Brain.tsx` montado | #171 | #182; #200 `da842f7`; #329 `68a5b09` | La prueba original cubre `confirmarNota` (`tests/brainCanvasCarga.test.ts`), que ninguna vista usa desde #200. Brain usa `persistirNotaProvisional` (`src/brainCanvasModel.ts:115`): `tests/brainDecisiones.test.ts` cubre el doble envío, A→B y, desde #329, el fallo (`false` o excepción) con reintento; `tests/brainUiMontaje.test.ts` el guardado correcto | Prueba de fallo y reintento desde `Brain.tsx` montado; nativo |
| FE-06 | P2 | integrado; aceptación pendiente | #171/#172 | #184 `8833fc6` (main `9a185db`) | Mismo payload de bloques en chat e hilo; partes con adjuntos por sesión (`tests/hilosEnvio.test.ts`: arnés y `swapKeptParts`) | Persistencia del borrador multimodal tras reinicio |
| FE-13 | P2 | integrado; aceptación pendiente | #171 | #185 ; seguimiento #190 `31db911` (main `1cac7b3`) | DTO `DockerView` real; estados leyendo/error/no disponible/vacío; aviso tras IPC  Revisión: unlinked son globales, no contenedores del proyecto; exclusión y rechazo antes de IPC, rojo→verde en #190. El arnés `contextoProyecto` prueba el backend; los textos de estado de la vista, solo por lectura. | Montaje de los estados en la vista; Docker real |
| FE-07 | P2 | integrado; aceptación pendiente | #171 | #188 `d7d82ef` (main `5d81d5d`) | Aceptar → `task_save` done; Reintentar → `flow_enqueue` del último prompt; éxito tras IPC y refresco (`tests/next3Veracidad.test.ts`: acciones con dependencias controladas; la conexión con Flow, solo por lectura del código fuente) | Montaje de Flow con esos botones; nativo; Aceptar aparece en verificación |
| FE-08 | P2 | integrado; aceptación pendiente | #171/#173 | #189 (apilada sobre #185) | Revisión → confirmación por SHA → publicación una vez; cerrada ≠ fusionada; fallo de lectura ≠ sin PR (`tests/entrega.test.ts`: lógica con dependencias controladas, sin montar la vista) | Montaje del formulario de publicación; GitHub real; merge sin conectar (decisión de alcance) |
| FE-09 | P2 | integrado; aceptación pendiente | #171 | #188 `d7d82ef` (main `5d81d5d`); #276 `28de454`; #332 `339c2f0` (main) | Integrado: en modo real no se monta la demo, se retiró la versión `r1` de relleno y la fecha sintética no se muestra (`src/next3/views/Tools.tsx:196`). Con #332 «Pantalla» proyecta solo la revisión actual (`src/next3/data/real.ts:145`), la lista muestra `Pantalla · rN` o `sin revisión` (`formatStudioArtifactMeta`, `src/next3/data/studioIdentidad.ts:180`) y el inspector se titula `Revisión` (`src/next3/views/Tools.tsx:280`, `src/next3/views/Flow.tsx:615`). Pruebas: `tests/next3Veracidad.test.ts` sobre `RealBackend.world()`, `tests/studioIdentidad.test.ts` y `tests/studioIdentidadBrowser.mjs` en Chromium. «Versiones» sigue abriendo el comparador de artifacts H4 (`tests/toolsIntegracionFinal.test.ts`) | Nativo |
| FE-10 | P2 | integrado; aceptación pendiente | #171 | #187 `270e550`, dentro de #184 (main `9a185db`) | `tests/composerInserciones.test.ts` (4 tests) registra un callback de prueba, sin montar el Composer: entrega única, aislamiento por sesión, borrador y adjuntos. `tests/studioIdentidadBrowser.mjs` (#209) pulsa el control real de Studio en Chromium: el brief llega al Composer montado y no cruza de proyecto | Recorrido desde la vista Brain hasta el Composer montado; nativo |
| FE-11 | P2 | integrado; aceptación pendiente | #171 | #186 | Aviso de otro proyecto en la lista de atención con su dueño; abrirlo cambia primero de proyecto (`tests/next3AtencionQa.test.ts`: `createApp` con backend controlado, sin montar la campana) | Índice H4 global |
| FE-14 | P2 | integrado; aceptación pendiente | #171/#173 | #186 | URL completa conservada; allowlist por origen intacta; evidencia del runtime | Runtime Chromium real verificado (abajo); panel nativo e imagen de captura pendientes |
| FE-15 | P2 | integrado; aceptación pendiente | #171 (errores silenciados y recuperación) | #331 `718a895` (main) | Vista Archivos, «Cambios»: `showDiff` (`src/next3/views/Simple.tsx:83`) convierte la ruta del árbol con `projectRelativeGitPath` (`src/next3/views/Simple.tsx:19`) antes de `git_diff_texts` (`src/next3/views/Simple.tsx:93`), y `diff_texts_at` (`src-tauri/src/git.rs:245`) resuelve el blob con `{against}:./{before}` sin relajar `relative` (`src-tauri/src/git.rs:39`). Cubre POSIX, Windows, archivos fuera del proyecto y el camino con `gitPath`: `tests/editorUiMontaje.test.ts` y `git::tests::diff_texts_at_works_when_project_is_a_repo_subfolder` (`src-tauri/src/git.rs:937`). La corrección con su caso `1cc06a8` en la rama publicada `sesion/v41-h5-candidata` queda como referencia histórica: su cambio equivalente ya está en `main` vía #331 | Aceptación nativa |
| FE-16 | P1 | integrado; aceptación pendiente | #171 (integridad de Brain) | #330 `5c30709` (main); #345 `b0a3077` (main) | El guardado diferido del lienzo vive en `crearLienzo` (`src/next3/data/lienzo.ts:21`, espera de 700 ms en `programar`, l. 29, y `guardar`, l. 32): lo pendiente se escribe al cambiar de proyecto (`src/next3/store.ts:93`) y antes de cerrar (`CloseGuard`, `src/next3/ui/WindowChrome.tsx:60`). `saveCanvas` (`src/next3/data/real.ts:312`) aplica relaciones y devuelve si quedó todo guardado; un fallo sigue pendiente y se reintenta. #345 distingue propuesta aceptada (conserva sitio y conexiones), rechazada y archivada. Pruebas: `tests/brainCanvasCarga.harness.mjs`, `tests/closeGuardMontaje.test.ts` en Chromium y `tests/brainUiMontaje.test.ts` | Recorrido en ventana nativa: cambiar de proyecto o cerrar antes de 700 ms y aceptar una propuesta cambiando de proyecto antes de la respuesta |
| V-01 | P1 val. | contrastado parcialmente (Solid cliente) | #171 | — | Arneses Brain/contexto/hilos ejecutan efectos cliente y conservan regresiones rojas/verdes. | Recorridos con controles nativos, no cubiertos por arneses |
| V-02 | P1 val. | confirmado por lectura; sin corregir | #172 | — | `tests/next3_nativo_webview.ts` fija la raíz con `api.setRoot` (l. 32), elige proyecto con `appActions.selectProject` (l. 37), crea la sesión con `appActions.createSession` (l. 47) y envía con `send` (l. 56), sin usar los controles visibles | Harness nativo que haga esos cuatro pasos con los controles visibles |
| IN-01 | P1 acept. | confirmado por lectura; sin corregir | #173 | — | `Conexiones.tsx` guarda, prueba y descubre Coolify, importa el token de Cloudflare e invita o revoca equipos. Ninguna vista llama a `saveLink`, `planDeploy`, `saveZone`, `createDnsPlan`, `serverStart` ni `grantProject` (`src/ipc.ts`); de sbx solo se usa `diagnostics` | Decidir el alcance de la interfaz: vínculo de proyecto y plan, zona y propuesta DNS, cliente Remote y recorrido sbx. Después, staging |
| O-01 | P2 | integrado; aceptación pendiente | #171 | #188 `afc680b` (main `5d81d5d`) | Seguridad: comprobando / error / pendientes / validado (`tests/next3Veracidad.test.ts`, función de estado). Vista montada con error, reintento y validado: `tests/conexionesSeguridadSpecNavigatorMontaje.test.ts` | Nativo |
| O-02 | P2 | riesgo no medido | #171 | — | `docs/validacion-v41/rendimiento.md` mide cargas, interacciones y 12 s de reposo, no la retención tras ciclos repetidos | Medir en la app heap, nodos DOM y listeners tras una recolección forzada, en ciclos repetidos de abrir y cerrar vistas y cambiar de proyecto, y en una sesión larga (8 h, #292). El resultado solo vale para los recorridos y el intervalo medidos: una meseta no descarta fugas en otros, y un crecimiento sostenido exige analizar qué se retiene (capturas del heap) antes de llamarlo fuga. Relacionada: #318 |
| O-03 | P1 acept. | abierto | #175/#170 | — | — | 0.2.81-dev.0 (`0c53cbc`, 16-12-2026) ya es posterior a #168, pero es una versión de desarrollo sin aceptación nativa y anterior al `main` actual |
| O-04 | P2 | abierto | #174 | — | — | Equivalencia y plantillas ligadas a SHA |

## Reanudación del 10-12-2026: CI y revisión de integración

- La captura recibida muestra las PR #184 y #188 con un solo check correcto de tres; es una captura de CI, no una referencia de diseño.
- `main` remoto al reanudar: `3c05fea`. #179–#183, #185, #186 y #189 están integradas en main. #187 está fusionada en `sesion/fe05-hilos`, por lo que FE-10 espera a #184.
- Causa de los fallos de build: imports y proyecciones duplicados en `real.ts` al combinar ramas. Reproducidos con instalación congelada y `pnpm build` antes de editar.
- #184: corrección `1626278`; build correcto; 187 pruebas correctas, 0 fallos, 1 omitida. #188: `5a7e40f` + combinación con main `e54c3f0`; build correcto; 191 correctas, 0 fallos, 1 omitida. Se actualizaron los stubs de los arneses sin eliminar aserciones. CI remoto de ambas PR correcto en macOS, Windows y seguridad (runs `48649678201` y `48649762936`). Esto no sustituye la aceptación nativa de producto.
- #190: revisión adicional de FE-01/FE-04/FE-13, con commits separados por unidad funcional. Casos rojos antes de corregir: contenedor global atribuido al proyecto y tarjeta guardada eliminada durante carga de notas. Después: build y 181 pruebas correctas, 0 fallos, 1 omitida. Sin Docker real ni recorrido nativo.
- Se preservan el checkout principal y los worktrees de la sesión anterior. Las correcciones se preparan en worktrees nuevos. No se ha instalado otra app ni usado el perfil diario en las pruebas.

- #191 (`4b77862`, `6980ea1`): perfil de desarrollo `com.filigranas.ide.dev`, base y bloqueo separados. Autoactualización de CLI desactivada por defecto en debug, con ajustes explícitos respetados. Dos regresiones fallan antes y pasan después; build, 181 pruebas frontend y Clippy correctos. Tauri MockRuntime resuelve rutas: no se arrancó una ventana ni se abrió el perfil diario. Llavero y autenticaciones CLI siguen compartidos. Pendiente integración y ensayo nativo.
- Browser QA real: `FILIGRANAS_REAL_BROWSER_QA=1` sobre `cfe80c7`, árbol limpio, 3/3 casos correctos. Chromium con perfil temporal ejecuta el ciclo de detección/corrección/verificación en página sintética, PNG claro/oscuro, ruta+query completas, cookies aisladas, redirect a puerto no autorizado bloqueado (0 accesos). Evidencia: [local-cycle.json](evidencias/browserqa-2026-12-10/local-cycle.json). Hash runtime `e7d873ee828634c548203f6c970db887fe749c7aa2f8f9d569060e621a95163b`. No acredita el panel nativo de QA ni staging.

## Conjunto de ensayo, 10-12-2026

La rama `sesion/recupera-conjunto` reunió #184 (con #187), #188, #190, #191 y #192. Se resolvieron conflictos conservando los contratos de todas las ramas y sin duplicar imports ni stubs. **El conjunto no se ha fusionado en main, no se ha generado un instalador ni se ha declarado una candidata aceptada.** Las cinco PR de recuperación sí se integraron en main por otras acciones mientras se cerraba el relevo (ver abajo).

### Cierre del relevo, 10-12-2026

`main` pasó de `9a185db` a `bc0d70e` durante esta sesión por acciones externas: `5d81d5d` (#188), `1cac7b3` (#190), `6bcb885` (#191) y `bc0d70e` (#192). Ninguna de esas fusiones la hizo esta sesión. El conjunto incorporó cada avance de main sin revertir contenido; la última combinación (`2f97e66`) deja los subárboles `src`, `src-tauri` y `tests` idénticos al estado ya validado. PR del conjunto: #193 (solo documentación y evidencia). Cabezas definitivas de las ramas de recuperación:

| PR | Rama remota | SHA | Estado de la rama |
|---|---|---|---|
| #188 | `sesion/fe07-veracidad` | `2cebbb3` | Publicada; arreglo del import duplicado y exports del stub de hilos |
| #190 | `sesion/recupera-contexto` | `02cc214` | Publicada; combinación con main sin cambios locales |
| #191 | `sesion/recupera-perfil-dev` | `0adabd6` | Publicada el 10-12 (antes el remoto estaba en `6980ea1`); resuelve stubs tras integrar hilos |
| #192 | `sesion/recupera-coolify` | `3621d7e` | Combinación con main completada y publicada; dos padres `06a749c` + `9a185db`, sin force push |
| — | `sesion/recupera-conjunto` | `2f97e66` | Publicada; fusiona las cuatro cabezas definitivas y `main@bc0d70e` |

La combinación de #192 quedó interrumpida sin `MERGE_HEAD` pero con el índice resuelto. Se revisó el contenido staged (14 archivos, ninguno de `src-tauri` ni de la lógica Coolify), se comprobó que los dos arneses resueltos conservan ambas partes y que el árbol del índice era el resultado esperado; después se reconstruyó el estado de merge y se creó un commit de dos padres con los hooks activos. Las suites locales de esa rama siguen en 187 correctas, 0 fallos, 1 omitida, con build correcto.

`sesion/recupera-conjunto@2f97e66` incorpora `2cebbb3`, `02cc214`, `0adabd6`, `3621d7e` y `main@bc0d70e` sin conflictos. **Los subárboles `src`, `src-tauri` y `tests` son idénticos a los de `b74b72b`**, porque el código de esas cabezas ya estaba integrado; los merges no los cambiaron. Por eso siguen vigentes las suites completas ejecutadas sobre ese estado: build correcto, 197 frontend correctas (0 fallos, 1 omitida), 643 Rust correctas (0 fallos, 34 ignoradas contando la integración updater) y Clippy `--all-targets -- -D warnings` correcto. Logs: `/tmp/filigranas-conjunto-final-{build,frontend,rust,clippy}.log`.

Los checks de #188/#190/#191/#192 se reejecutaron sobre estos SHA; no se reutilizan estados verdes de commits anteriores. Resultado final, 3/3 correctos en cada PR (macOS `macos-15`, Windows `windows-2025` y seguridad de dependencias):

| PR | SHA | Run de CI |
|---|---|---|
| #188 | `2cebbb3` | `48655290504` |
| #190 | `02cc214` | `48654595433` |
| #191 | `0adabd6` | `48656597739` |
| #192 | `3621d7e` | `48656601955` |

El conjunto se publicó como PR #193 a petición expresa del usuario; `ci.yml` se dispara con `pull_request`, así que esa rama ya tiene CI remoto además de la verificación local. El PR no se fusiona sin autorización.

Código comprobado en `db9dd495ad0c93c451a997755de2c35570974e17` (el commit posterior de este registro solo documenta resultados):

| Comprobación local | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` / `pnpm build` | Correctos |
| `pnpm test` | 197 correctas, 0 fallos, 1 omitida |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | 643 correctas, 0 fallos, 33 ignoradas; otra integración updater ignorada |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Correcto |
| Chromium real (mismo runtime, evidencia anterior) | 3 correctas, 0 fallos; Chrome 158.0.8127.108, Node 26.14.0 |

La suite Rust completa detectó antes un fallo ambiental por falta de disco y una carrera del servidor HTTP de pruebas (socket aceptado no bloqueante/lectura TCP incompleta). Se liberó únicamente el target de desarrollo creado en esta sesión; el arnés HTTP usa ahora socket bloqueante y lee hasta completar headers y cuerpo. La pasada completa final es la indicada arriba, sin esos fallos. La revisión independiente de Coolify confirmó corregidos los cuatro hallazgos antes de la pasada final.

**Pendiente:** CI del conjunto remoto; aceptación nativa de producto con proveedores, control visible y reinicio; Coolify/Cloudflare/GitHub/Remote/sbx de staging; medición O-02; identidad de encargo para B-07/T2; gates y periodos reales de uso de #174/#170. Las pruebas controladas, los probes de CI y Chromium sintético no sustituyen esos recorridos. No se cierran las issues de certificación.

## Contraste con main, 28-12-2026

Lectura de `main@4ff631e` y de las PR integradas, sin ejecutar pruebas ni la app. La tabla de hallazgos refleja este contraste; las secciones fechadas anteriores se conservan como estaban. «Resuelto» significa corregido e integrado con prueba, no aceptado en nativo; cada fila indica qué recorre su prueba.

| Clasificación | Hallazgos |
|---|---|
| Resueltos | B-01, B-02, B-02b, B-03, B-05, B-06, B-07, FE-01 a FE-08, FE-10, FE-11, FE-13, FE-14, O-01 |
| Resueltos en parte | FE-09 (lista `r1…rN` de «Pantalla» sin corregir) · FE-12 (corregido; falta la prueba del fallo en la función en uso) |
| Confirmados, sin corregir | V-02, IN-01, FE-15, FE-16 |
| Descartados | Ninguno |
| Sin clasificar | O-02 (falta medir) · B-04 y V-01 (cobertura parcial) · O-03 y O-04 (aceptación y certificación, #170/#174/#175) |

El criterio de clasificación de #171 sigue abierto mientras quede algún hallazgo sin clasificar o resuelto solo en parte.

## Actualización 29-12-2026

Lectura de `main@d85361e8684ca300247f3f6e39868e4f1e7ef051` y de las PR integradas, sin ejecutar pruebas ni la app. La sección anterior conserva la lectura fechada de `4ff631e`. Respecto a ella, resueltos en código (corregidos e integrados con prueba, no aceptados en nativo):

- FE-09 (#332), FE-12 (#329), FE-15 (#331) y FE-16 (#330 y #345).
- Siguen confirmados sin corregir V-02 e IN-01.

## Decisiones pendientes de los responsables

- Diseño aprobado: falta recibir la referencia para revisar contra ella las vistas tocadas (Flow, Studio, Seguridad, Entrega, Browser QA).

- Linux: #170 pide instaladores; #175 lo deja en evaluación.
- Significado de «1.0»: la cadena de release valida `0.2.*`.
- Nombre (Ravel, Jazari, mOma): #176. No bloquea las correcciones.
