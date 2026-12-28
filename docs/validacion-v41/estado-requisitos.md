# Estado de requisitos v4.1 — evidencia local

**Fecha:** 2026-12-13 · **Base:** `main @ c7d4b422221cf2a0e1cef65eb36e26d0917b0dea` (merge de #220)
**Worktree:** `sesion/v41-evidencia-c7d4b42` · **Modelo efectivo:** OpenCode API / DeepSeek V4.1 Flash Free (variante Max)
**Contrato:** `FILIGRANAS_REQUISITOS_FASE_FINAL_v4.1.md`, `Filigranas-v4-mockup.html`, `docs/aceptacion-v1.md` y `docs/validacion-v41/*.md`
**Alcance:** solo documentación de evidencia. No se modificó código de producto, no se compiló Rust y no se creó ni sustituyó ninguna `.app`. Se re-ejecutaron `pnpm install --frozen-lockfile`, `pnpm build` y `pnpm test`; los resultados Rust se citan de `docs/validacion-v41/` y de las 22 PRs integradas.
**Revisión 3 (2026-12-13):** base actualizada a `c7d4b42` (PRs #199..#220 integradas con CI 3/3 verde). 30/30 RF tienen alguna evidencia; 0/78 filas alcanzan aceptación completa. Quedan cuatro encargos en curso: RF-23 Cuentas, UX-34 negro intenso, UX-39/RF-08 splits y RF-21 contenedores.

**Revisión 6 (2026-12-28):** base `main @ 4ff631e` (#308). Recoge las integraciones posteriores a la R5 y la **primera validación en la ventana nativa de Windows** (#292, PR #310). **Prevalece** sobre la R5 y las anteriores donde las contradiga. No cambia ninguna fila a `verificado`: faltan macOS, la prueba de 8 h y los proveedores reales en todas ellas. Seguimiento en #299.

### R6. Integración desde la revisión 5

| PR | Issue | Filas | Estado |
|---|---|---|---|
| #285 | #289 | RF-28, CA-03 | Integrada (`89cc395`). Recorrido nativo en Windows en esta revisión; macOS pendiente. |
| #296 | #294 | CA-01 | Integrada (`8222136`). `release.test.ts` ya no hereda la firma global de git. |
| #297 | #291 | — | Integrada (`9330d17`): matriz R5. |
| #295 | #290 | — | Integrada (`75e1c06`): metodología y flujo obligatorio. |
| #303 | #301 | CA-10 | Integrada (`b1d4471`). Cerrar a los pocos segundos del arranque pasa de 26–35 s a 0,44–0,63 s con la actualización de CLI en curso (medido en #301): Codex y Claude ya no la esperan con el cerrojo tomado. Sin actualización, la pasada nativa da 0,35–0,48 s. |
| #306 | #305 | CA-10 | Integrada (`cc12f64`). Un perfil de ensayo (identificador distinto de producción o modo desarrollo) no actualiza las CLI reales. |
| #307 | #304 | — | Integrada (`1438c15`). Una sola actualización de cada CLI entre instancias, con una marca por PID. Seguimiento en #312 (abierta) y #313. |
| #308 | #302 | RF-01, CA-10 | Integrada (`4ff631e`). El escritorio se pinta sin esperar a la carga lenta. |

**Abiertas al cerrar la R6:**
- #309 (#289): aviso de restauración pendiente ilegible.
- #310 (#292): validación nativa en Windows.
- #312 (#304): test y documentación de seguimiento.
- #314 (#299): esta revisión de la matriz.
- #316 (#315): `parse5` en `Dependency security`.

**Issues nuevas:** #311 (panel de Quick Run sin desenfoque), #313 (carrera al romper una marca abandonada), #315 (`pnpm audit` falla en `main` por `parse5`, dependencia de desarrollo), #317 (rutas personales en la documentación) y #318 (memoria retenida tras el uso).

### R6. Validación nativa en Windows (#292)

Release de `main@4ff631e` (la base de esta revisión; SHA-256 `84ee3c13…`), WebView2 159.0.4402.78, perfil aislado `com.filigranas.ide.validacion` ya existente y sin actualizar CLI reales. Pasada de referencia: 2026-12-28 08:07 UTC. Evidencia en `nativa-windows.md`, `nativo-windows-resultado.json`, `nativo-windows-memoria-por-fase.json`, `nativo-windows-suelo-webview2*.json` y `nativo-windows-capturas/` (PR #310).

| Fila | Implementado | Probado (automático) | Validado nativo (Windows) | Pendiente |
|---|---|---|---|---|
| RF-01 Inicio | Escritorio sin esperar a la segunda fase (#302) | `arranqueEscritorio` 3/3 | `.desk` en página a los 177–259 ms; Inicio tras reinicio en `inicio.png` | Aceptación visual frente al mockup; arranque en frío; macOS |
| RF-15 Quick Run | Sí (#282) | `quickRunRf15` 4/4; `rf15_tests` 5/5 | Propone `npm run dev`, guarda, inicia, el puerto responde HTTP a los 1,7 s, y detener o cerrar la app lo libera | Panel sin desenfoque (#311); recarga en caliente propia; macOS |
| RF-16 Terminal | Motor actual (DEC-01) | `terminal-protocolos.md` | PTY real en Windows: `cmd.exe` y `conhost.exe` cuelgan de la app y se cierran con ella | SSH; WKWebView; Kitty/Sixel pospuestos |
| RF-21 Contenedores | Docker del sistema (DEC-08) | `contenedores-sandbox.md` | Vista con Docker Desktop 29.6.2: carga sin errores y muestra el estado vacío del proyecto (solo lectura) | Crear, ejecutar y exportar con limpieza real; sandboxes, Remote; macOS |
| RF-28 Copias | Sí (#285) | `data_backup`: 6 tests en `main` (cifra de la CI, no re-ejecutada en `4ff631e`); `datosRf28` 3/3 | Crear; restaurar tras reinicio (el cambio posterior desaparece y queda `pre-restore`); exportar fuera del perfil; importar tras reinicio; cancelar desde la vista | Aviso pendiente ilegible (#309); diálogos de archivo, no ejercitados (el arnés llama al mismo IPC); borradores en `localStorage`; macOS |
| CA-03 Conservación | Copia `pre-restore` | `db::` 25/25 | Restaurar e importar devuelven el estado de la copia y guardan la base vigente | Perfil histórico real; macOS |
| CA-10 Rendimiento | #283, #287, #301, #302 | `diffVista` 5/5 | Arranque 524 ms el primero y 600–604 ms en caliente, con el equipo sin carga (cargado, varias pasadas superaron 1 s). CPU en reposo: 0,35 % de la máquina, **cumple**. p95 de fotograma 16,9–17,0 ms con 57,3–60 fps: **no cumple** el ≤ 16,7 ms estricto (y tareas largas de 63 y 115 ms en otras pasadas). Diff de 20 000 líneas en 181 ms con 19 nodos. 0 huérfanos en 9 cierres (solo se busca el árbol registrado antes de cada cierre). RAM propia: **cumple** en reposo y estabilizada tras el uso; detalle debajo | 8 h; arranque en frío; macOS |
| RF-06 Asesor T2 | Sí (#284) | `jev` 102/0 | — | **Bloqueado** por credenciales de TypeSafe (#173, #174) |

**Objetivos decididos por el usuario (2026-12-27):** la RAM < 150 MB se mide sobre el consumo propio (proceso nativo más el coste de la UI sobre WebView2) y la CPU < 1 %, sobre el total de la máquina. Las métricas globales se siguen registrando.

**RAM propia** (estimación: proceso nativo + WebView2 de la app − WebView2 en `about:blank`, 123–134 MB):

| Momento | MB | < 150 MB |
|---|---:|---|
| Reposo | ~30–77 | ✅ |
| Tras el uso y 60 s de reposo (tres pasadas) | 109–133 | ✅ |
| Pico justo después del diff de 20 000 líneas | 234–302 | ❌ transitorio |

**RAM global** (working set privado, árbol completo; solo registro):

| Categoría | Reposo | Nada más usar la app | 60 s después |
|---|---:|---:|---:|
| Filigranas (proceso nativo) | 17,0 | 17,3 | 17,6 |
| WebView2 | 133,9 | 293,8 | 225,7 |
| · del que el proceso GPU ocupa | 73,7 | 172,8 | 106,6 |
| Proveedores (`codex app-server`, activo a propósito) | 17,5 | 17,1 | 17,3 |
| Otros (lanzador de npm de `codex`, Quick Run y terminal) | 14,8 | 52,4 | 52,2 |
| **Total** | **183,2** | **380,7** | **312,8** |

- El crecimiento tras el uso viene sobre todo del proceso GPU, que baja solo. El renderer conserva 65–70 MB, frente a 25–29 en reposo (#318). Detalle en `nativa-windows.md` §3.1.

### R6. Pruebas y bloqueos vigentes

- **#298 (arneses de Chromium): causa identificada, sin PR.**
  - En local, los montajes usaban Edge con el proxy de 10 s. La CI usa Chrome y 30 s.
  - El resto lo causa `net::ERR_NETWORK_CHANGED` del entorno.
  - Con la configuración de la CI, en `main@75e1c06`: 532 tests, 527 pasan y 1 falla.
  - Con el arreglo preparado en `fix/298-arneses-chromium` (Chrome y 30 s como la CI, más un único reintento de arranque): 528 pasan y 0 fallan (1 de 3 ejecuciones previstas). El 2026-12-28 ni la rama ni su worktree están en el equipo o en GitHub: habrá que rehacerlo.
  - Hallazgo de producto relacionado, registrado en #300: el Browser QA de la app prefiere Edge, que se bloquea al arrancar bajo carga.
- **Rust en local:**
  - El antivirus ya no bloquea los ejecutables de cargo en este equipo. `cargo test` (selección) y `cargo clippy --all-targets -D warnings` se ejecutaron en local en las ramas de #304.
  - La suite Rust completa se sigue acreditando por la CI.
- **Pendientes de la validación nativa:**
  - Prueba de 8 h: preparada; se lanza cuando el usuario confirme disponibilidad.
  - macOS.
  - Arranque en frío con perfil vacío y barra de sesión (#288): no cubiertos.
  - Integraciones con credenciales (#173, #174): bloqueadas.
- **Auditoría de dependencias (#315):** `pnpm audit --audit-level=high` falla en `main` por `parse5` 7.3.0 (GHSA-wp8c-jm64-5g84), dependencia de desarrollo vía `vite-plugin-solid`. Rompe el job `Dependency security` de todas las PR. Corrección en #316, abierta.

**Totales por filas:** sin cambios respecto a la R5. Hay 0 `verificado`, 26 `implementado`, 50 `parcial` y 2 `no-verificado`. La aceptación completa sigue en 0/78. En el JSON, las notas «R6» de cada fila prevalecen sobre las «R5».

**Revisión 5 (2026-12-17):** base `main @ c0bb2da` (#288). Registra las decisiones de producto DEC-01, DEC-04, DEC-08 y DEC-09 y el estado de integración. **Prevalece** sobre las revisiones anteriores donde las contradiga. No cambia ninguna fila a `verificado`: una decisión acota el alcance, no aporta evidencia. Seguimiento en #291.

### R5. Decisiones de producto

| Decisión | Contenido | Filas | Efecto en la matriz |
|---|---|---|---|
| DEC-01 | Se mantiene el motor de terminal actual. Kitty, Sixel y las mejoras de GPU no imprescindibles quedan **pospuestas**. | RF-16 | Sigue `parcial`. Kitty, Sixel y GPU salen del alcance actual como **pospuestos**, no como hechos. Lo que queda en alcance: SSH, Windows y WKWebView con el motor actual. |
| DEC-04 | Publishing se consolida sin rediseño ni ampliación de alcance. | RF-19, LAR-10 | Siguen `parcial`. Solo cabe cerrar el flujo existente (tag o release ligado al SHA y confirmación real). Por la propia decisión, el «flujo Publishing separado» y la separación Larry/Publishing de §13 (tarea 10) **no se abordan**: serían ampliar el alcance. La política por entorno no cambia. Staging real **bloqueado** por credenciales. |
| DEC-08 | Se usa el Docker del sistema; no se desarrolla un motor propio. | RF-21 | Sigue `parcial`. **Decisión parcial:** solo resuelve la parte de Docker (Docker del sistema; motor propio descartado). Sandboxes, Tailscale/SSH/Remote y simuladores (resto de DEC-08) **siguen abiertos**. Falta la validación con el Docker del sistema real (#173). |
| DEC-09 | El soporte oficial de Linux queda **pospuesto** hasta estabilizar Windows y macOS; se conserva la compatibilidad arquitectónica. | RF-30, CA-11, RF-22 | Siguen `parcial`. Linux deja de contar como carencia del alcance actual y se registra como **pospuesto**. Instaladores, firma y actualización A→B en Windows y macOS siguen pendientes. |

**Validaciones externas bloqueadas:** las pruebas que necesitan credenciales de staging de Coolify, Cloudflare o TypeSafe (RF-20 Infraestructura, RF-23 Conexiones, RF-05 y RF-06 —T2 con TypeSafe—, RF-19, CA-06 y CA-09; issues #173 y #174) quedan **bloqueadas** hasta disponer de ellas. No se declaran aceptadas ni descartadas.

**DEC-02, DEC-03, DEC-05, DEC-06, DEC-07 y DEC-10** siguen abiertas, igual que la parte de DEC-08 que no es Docker. En el JSON, las notas «R5» de cada fila prevalecen sobre el texto anterior de esa misma nota.

### R5. Integración desde la revisión 4

| PR | Filas relacionadas | Estado |
|---|---|---|
| #282 | RF-15 Quick Run | Integrada (`dd4fbfd`). Falta recorrido nativo (#292). |
| #283 | CA-10 diffs grandes | Integrada (`d8b1074`). Falta recorrido nativo (#292). |
| #284 | RF-06 asesor T2 | Integrada (`1319313`). Prueba con TypeSafe real **bloqueada** por credenciales. |
| #286, #287, #288 | CA-01 (Browser QA en Windows), CA-10 (CPU en reposo), UX-39 (barra de sesión) | Integradas. |
| #285 | RF-28 copias, exportación, importación y restauración | Abierta al cerrar la R5; **integrada después** (`89cc395`, ver R6). Issue #289. El `mockJevStatus` duplicado que rompía la CI está corregido en f1fc25c: CI de Windows en verde; la de macOS se relanzó porque no se asignó runner. Hallazgos de la review: 1, 5 y 6 corregidos; el resto, en #293. Falta recorrido nativo. |

**Totales vigentes por filas** (los de §1 y §3 no se actualizaron cuando RF-15 y UX-35 subieron en la R4): 0 `verificado`, **26 `implementado`, 50 `parcial`** y 2 `no-verificado` (RF 8/22, UX 7/6/1). La aceptación completa sigue en 0/78.

Los objetivos de rendimiento nativos y la aceptación en ventana nativa siguen sin medir; la validación de Windows y macOS se sigue en #292.

### R5. Pruebas locales en Windows 11 (2026-12-17)

- **Suite TS completa** en la rama de #285 (con `main` fusionado), `--test-concurrency=1` como la CI de Windows: 532 tests, 515 pasan, 14 fallan y 3 se omiten. Ninguno de los fallos es de RF-28:
  - **12 montajes de Chromium** (`qa_timeout_uncertain: Target.setAutoAttach`, 16–62 ms tarde). Ejecutados aparte, los 8 archivos afectados pasan **30/30 tanto en `main` (`c0bb2da`) como en #285**. La suite completa sobre `main` (`c0bb2da`) da 529 tests, 520 pasan, 5 fallan y 4 se omiten: 3 montajes de Chromium (con un conjunto distinto) y los 2 de `release.test.ts`. Los de Chromium son **intermitencias preexistentes** de los arneses bajo carga, no regresiones (#298); los 2 de `release.test.ts` son deterministas y se deben a la firma global (#294). En la CI de #296 apareció una de Chromium (1/529, job 154222518005).
  - **2 de `release.test.ts`:** el fixture heredaba la firma global de git del desarrollador. Corrección en #296, **integrada después** (`8222136`, ver R6; #294 cerrada): 12/12 en local.
- **Suite Rust:** no ejecutable en este equipo. El antivirus (Panda) bloquea los ejecutables que cargo genera de nuevo (build scripts, binarios de test y release) en `…\filigranas-ide-worktrees\*\src-tauri\target\`. El mismo `build_script_build.exe` (mismo hash y tamaño) se ejecuta en el `target` antiguo de la carpeta principal. Los resultados Rust se acreditan por la CI. (Superado en la R6: el antivirus ya no bloquea cargo.)
- **Hallazgos de la review de #285:** 1, 5 y 6 corregidos en la PR; el resto, en #293.

**Revisión 4 (2026-12-16):** base `main @ b13467a` (#280) más las PR #281 (UX-35) y RF-15 de esta sesión. Las §4–§9 siguientes conservan el texto de la revisión 3; **esta sección prevalece** donde lo contradiga. Sigue sin haber filas `verificado`: ninguna prueba cubre a la vez ventana nativa, proveedor real, UI y N-V.

### 0. Cambios desde la revisión 3

| Filas | Cambio | Evidencia vigente |
|---|---|---|
| RF-15 | **implementado** (antes parcial): propuestas de comando deterministas (`package.json` con gestor por lockfile, `Cargo.toml`, `manage.py`), puerto anunciado en la salida (con ANSI), sondeo TCP de 150 ms sin bloqueos tomados, preview con puerto efectivo y «Enviar error al chat» al borrador de la sesión activa del mismo proyecto, sin coste de IA. Falta recarga en caliente propia (depende del servidor del proyecto) y recorrido nativo. | `src-tauri/src/services.rs` (`services_detect`, `announced_port`, `probe_ports`, `rf15_tests` 5/5); `src/next3/ui/quickRunCiclo.ts`; `tests/quickRunRf15.test.ts` 4/4; quick-run.md, quickrun-ci-estabilidad.md, git-services-tls-tools-h1.md |
| UX-35 | **implementado** (antes parcial): modelo/esfuerzo/permisos arriba a la izquierda de cada split; el composer ya no duplica el control. | PR #281; `src/next3/views/Workspace.tsx`, `src/next3/ui/SessionBar.tsx`; diseno-vs-mockup.md |
| RF-06 | **PR #284** (integrada, ver R5). Hallazgo: `jev.t2` no se escribía desde la app, así que T2 no podía activarse. Interruptor del asesor y límite diario configurable (1–100) en Ajustes › Jev; techo estricto reservando el mayor consumo observado. La carrera entre turnos no existe en la práctica (`en_turno` recibe la conexión bloqueada por el llamador). Sigue sin prueba con TypeSafe real. | `src-tauri/src/jev/{asesor,mod}.rs`; `cargo test --lib jev` 102/0 (1 ignored); `tests/cuentasMontaje.test.ts` 2/2 |
| RF-28 | **PR #285** (integrada, ver R6). Ajustes › Datos: crear, listar, exportar, importar y restaurar copias del perfil. La restauración se aplica al arrancar, antes de abrir la base y tras guardar una copia `pre-restore`. Falta recorrido nativo (diálogos y reinicio). | `src-tauri/src/data_backup.rs` 4/4; `db::` 25/25; `tests/datosRf28.test.ts` 3/3 |
| CA-10 (diffs) | **PR #283** (integrada, ver R5). Larry pliega los tramos sin cambios (contexto 3) y pagina en bloques de 2 000 filas. Un cambio en 20 000 líneas pasa de 20 001 nodos a 9. | `src/next3/data/diffVista.ts`; `tests/diffVista.test.ts` 5/5; suites Larry 49/49 |
| RF-10, CA-12 | Observar **retirado** con paridad en Pulso y Ajustes › Jev (#248). | retiro-observar-archivar-focus.md, auditoria-retiradas-ca12.md, ca12-paridad-final.md |
| RF-02 | Archivar proyecto con acción visible. | retiro-observar-archivar-focus.md, desk-palette-simple-ux.md |
| RF-08, UX-39 | Splits multichat sobre sesiones canónicas y paneles sin solape; «Ampliar» ya no oculta el chat. | splits-paneles.md, paneles-solape-final.md, hilos-flow.md |
| UX-34 | Tema negro intenso integrado. | tema-negro-intenso.md, auditoria-retiradas-ca12.md |
| RF-11, RF-21 | Panel Extensiones en Ajustes y blindaje de Contenedores. | extensiones-contenedores-rf11-rf21.md, contenedores-sandbox.md |
| RF-23 | Cuentas/Conexiones con estados distinguidos; login y health de delivery. | cuentas-conexiones.md, delivery-ci-integrations.md, conexiones-seguridad-spec-navigator.md |
| RF-13 | Comparador de versiones en Studio integrado en Tools. | studio-comparador-rf13.md, tools-integracion-final.md, canvas-editor-runtime-ts.md |
| RF-16 | Medición GPU/Sixel/Kitty/Unicode 11/búsqueda; DEC-01 se decidió después (ver R5). | terminal-protocolos.md, terminal-ui-ciclo.md |
| RF-27, UX-37 | `reasoning` real, `Session.paused` y precedencia global/proyecto/sesión. | reasoning-y-precedencia-rf27.md, chat-messageview-ux37.md |
| RF-18, LAR-07 | Issues: lectura, filtros, detalle, creación y actualización desde la app. | issues-ui-lar07.md, issues-mutaciones-final.md, tools-integracion-final.md |
| LAR-09, LAR-10 | Panel CI por SHA en Larry; post-merge en delivery. | ci-panel-integracion-final.md, delivery-ci-integrations.md |
| LAR-CA-01..10, LAR-05 | Coautoría por procedencia verificable y panel editable de trailers. | coautoria-lar-ca.md, coautoria-ui-lar-ca.md |
| RF-04, CA-06 | Fase 1 con proveedores reales (0 cuota); proveedores/runtime frente a H1/B-05. | aceptacion-proveedores-reales.md, runtime-providers-h1.md, opencode-ui.md |
| RF-03, CA-02, CA-04 | Núcleo TS, proyección de contexto A/B/A y respuestas confirmadas. | nucleo-dominio-ts.md, contexto-aba-final.md |
| RF-24, RF-22, CA-08 | Autonomía, Remote en CI y locks H1/B-05. | adjuntos-instrucciones-automatizacion-ci.md, remote-ci-delivery-auto-runs.md, h1-brain-policies-remote-ci.md, studio-delegate-qa-h1.md |
| RF-14 | Browser/PTY/PR frente a H1. | github-pr-browser-pty-h1.md, browser-qa.md |
| UX-31, CA-05 | Comparación de la app de producción con el mockup v4 (Chromium, no ventana nativa). | diseno-vs-mockup.md, diseno-vs-mockup-resultado.json |
| CA-01 | Estabilidad de montajes Chromium en CI (macOS/Windows). En el Windows local de esta sesión Chromium termina al arrancar (`qa_browser_exited`), también en `main`; esas suites se acreditan en CI. | ci-chromium-timeouts.md, windows-chromium-timeout.md, ci-estabilidad-arneses.md |

### 0.1 Pendiente real tras la revisión 4

- **Aceptación nativa** (ventana Tauri, perfil real) de todas las filas: sigue sin ejecutarse; es la carencia común a las 78.
- **Decisiones abiertas:** las que la R5 deja abiertas (DEC-02, 03, 05, 06, 07, 10 y la parte de DEC-08 que no es Docker). DEC-01, 04, 08 (Docker) y 09 se decidieron en la R5.
- **RF-14** simuladores iOS/Android y **RF-22** cliente remoto completo/Linux: N/V.
- **RF-06/RF-28/CA-10 (diffs):** implementados en PR #284, #285 y #283, ya integrados (ver R5 y R6). El recorrido nativo en Windows de RF-28 y CA-10 está en la R6; RF-06 sigue bloqueado por credenciales.
- **Objetivos de rendimiento nativos** (RAM < 150 MB, CPU < 1 %, arranque < 1 s, p95 ≤ 16,7 ms, 8 h, 0 huérfanos): sin medir en la app nativa; solo hay medición en Chromium headless (rendimiento.md).

Este documento contrasta la base indicada con las 78 filas del contrato: RF-01..RF-30, UX-31..UX-44, LAR-01..LAR-12, LAR-CA-01..LAR-CA-10 y CA-01..CA-12. El JSON adjunto contiene la misma información en formato máquina, con evidencia, prueba, resultado y límite por fila.

---

## 1. Resumen ejecutivo

| Grupo | Filas | Verificado | Implementado | Parcial | No verificado | Lectura |
|---|---:|---:|---:|---:|---:|---|
| RF | 30 | 0 | 7 | 23 | 0 | **0/30 aceptados**; 7 implementadas + 23 parciales; 30/30 con alguna evidencia |
| UX | 14 | 0 | 6 | 7 | 1 | 6 implementadas, 7 parciales, UX-31 sin captura nativa |
| LAR | 12 | 0 | 7 | 5 | 0 | 7 implementadas, 5 parciales; falta coautoría y release real |
| LAR-CA | 10 | 0 | 0 | 10 | 0 | 10 parciales; gap de coautoría/procedencia |
| CA | 12 | 0 | 4 | 7 | 1 | 4 implementadas, 7 parciales, CA-05 sin comparación nativa |
| **Total** | **78** | **0** | **24** | **52** | **2** | Aceptación de filas: **0/78**; 76/78 con alguna evidencia |

> **Regla aplicada:** `verificado` exige una prueba repetible ejecutada que cubra el observable de aceptación en todos los planos exigidos; `implementado` y `parcial` solo indican presencia de implementación o evidencia local, **no** cobertura ni aceptación, y no se ponderan. Un desconocido nunca se convierte en aprobado.

### Avance de requisitos originales

- **Aceptación completa acreditada: 0/30 RF (0,0%) y 0/78 filas (0,0%).** Ninguna fila reúne a la vez app nativa, proveedor real, UI y pruebas N-V. `verificado` sigue en 0 para no convertir pruebas de componente o de backend en aceptación nativa.
- **Cobertura de evidencia: 30/30 RF (100%) y 76/78 filas (97,4%)** con alguna implementación o evidencia automatizada. Es presencia/cobertura, no aceptación ni porcentaje de desarrollo.
- **Grado de implementación sin ponderar:** 7/30 RF implementadas (23,3%), 23/30 parciales (76,7%), 0/30 no verificadas. En las 78 filas: 24 implementadas (30,8%), 52 parciales (66,7%) y 2 no verificadas (2,6%).
- **No se calcula un porcentaje único de «desarrollo completado»:** mezclar implementado y parcial exigiría una ponderación que este contrato no respalda. La única cifra de aceptación es 0%; el avance se describe por estados y por cobertura de evidencia.
- **Las 2 filas no verificadas** son UX-31 (fidelidad visual del mockup) y CA-05 (comparación nativa con el mockup).

### Progreso RF

- **RF aceptadas: 0/30 (0%).** Ninguna RF tiene la matriz completa de aceptación (app nativa, proveedor real, UI y N-V).
- **RF con alguna evidencia: 30/30 (100%)** — 7 `implementado` + 23 `parcial`. Es una suma de filas, **no** cobertura de implementación ni porcentaje de desarrollo completado.
- **RF sin PR pendiente de integrar: 0/30.** Las antiguas PRs #199 (RF-06), #200 (RF-12) y #201 (RF-17) están integradas; sus evidencias se incorporan con sus límites. Los cuatro encargos abiertos se listan en §12.
- **Aceptación de filas: 0/78 (0%).** Hay 76/78 filas (97,4%) con alguna evidencia local, pero eso es presencia, no aceptación.

---

## 2. Método y comandos ejecutados

Se partió del worktree limpio en `sesion/v41-evidencia-c7d4b42`, creado desde `origin/main` en `c7d4b42`. No se usó la carpeta principal ni se escribió en ella.

| Comando | Resultado observado | Estado |
|---|---|---|
| `pnpm install --frozen-lockfile` | `Already up to date`; lockfile sin cambios; 69 ms | OK |
| `pnpm build` | `tsc --noEmit` + Vite en 3,36 s; aviso `INEFFECTIVE_DYNAMIC_IMPORT` de `@tauri-apps/api/event.js`; `dist` 15.510.658 bytes / 104 archivos; sin `mock-*.js` ni `mocks-*.js` | OK |
| `pnpm test` (2.ª ejecución) | **279 tests: 278 pass, 0 fail, 1 skipped**, 27,9 s | OK |
| `pnpm test` (1.ª ejecución) | 277 pass, **1 fail** por timeout de `quickRunCabecera` bajo carga, 1 skipped; aislado 1/1 y no reproducido en la 2.ª suite | Flake registrado |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | **Citado, no re-ejecutado**: 683 pass / 34 ignored (#219), 673/33 (#215), 657/33 (#205); 18 pruebas nuevas en #220 | Citado |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | **Citado, no re-ejecutado**: sin avisos en #199, #205, #211, #215, #219 y #220 | Citado |

**Entorno:** macOS 27.2.1 (26B131), arm64, Node v26.14.0, pnpm 11.13.1, rustc/cargo 1.100.0.

**Skip frontend:** `tests/browserQaRuntime.test.ts:38`, condicionado a `FILIGRANAS_REAL_BROWSER_QA=1`.

**Ignorados Rust (34 en la última suite citada):** incluyen `acp::tests::real_opencode_turn`, pruebas de sandbox real de macOS, `agy` autenticado, `brain_canvas` con base real, `browser::qa_runtime::tests::real_public_https_browser`, bancos OA y pruebas de actualización que requieren release publicado/red. No se presentan como aprobadas.

**CI:** las 22 PRs #199..#220 constan integradas con CI 3/3 verde (dato de coordinación). Esta hoja no vuelve a consultar la CI del merge; el verde de una PR no se presenta como aceptación del SHA de merge.

**Logs:** `/private/var/folders/q2/k8wk_5c1239_hdng4l62hv080000gn/T/opencode/v41ev-c7d4b42/` (`pnpm-install.log`, `pnpm-build.log`, `pnpm-test.log`, `pnpm-test-2.log`).

---

## 3. Criterios de estado

- **`verificado`** — prueba repetible ejecutada que cubre el observable de aceptación de la fila en todos los planos exigidos. En esta hoja sigue en 0: ninguna prueba cubre a la vez app nativa, proveedor real, UI y N-V.
- **`implementado`** — código existente y pruebas automatizadas en verde; falta la aceptación nativa o de proveedor.
- **`parcial`** — subconjunto comprobado con una carencia concreta: presentación divergente, recorrido sin cubrir o pieza ausente.
- **`no-verificado`** — no se reunió evidencia local suficiente. No significa que la función no exista.
- **Aceptación completa** — además del estado, exige la matriz nativa/proveedor/UI/N-V. No se deduce de `implementado` ni de `parcial`.

---

## 4. RF-01..RF-30

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| RF-01 | implementado | src/next3/views/Home.tsx:48,64,136,169; src/next3/data/homeKanban.ts; PR #194 (b36c3bd) y PR #214 (dcb6827): búsqueda, atención por tipo y montaje real; tests/homeKanban.test.ts (7) y tests/homeKanbanMontaje.test.ts (Chromium) | pnpm test → homeKanban 7/7; montaje en Chromium con dos proyectos, seis sesiones, cambios en vivo, filtros y apertura de la sesión dueña | Falta la aceptación visual en ventana nativa contra el mockup; las sesiones de proyectos inactivos se refrescan por sondeo de 30 s y la pausa del proyecto activo no se proyecta. No se convierte la prueba de componente en aceptación nativa. |
| RF-02 | parcial | src/next3/views/Sidebar.tsx:46,99-105,126; src-tauri/src/workspace.rs:378; src-tauri/src/project_identity.rs:325 y pruebas de identidad | cargo test → project_identity 11/11; tests/selector_proyectos_browser.js no se ejecuta en pnpm test | Sin cambios en #199..#220. Archivar sin acción visible y A/B/A nativo siguen pendientes; no se declara aceptado. |
| RF-03 | implementado | src/next3/views/Workspace.tsx:46,154; src/next3/ui/Composer.tsx:23; src/next3/views/Desk.tsx:79; src/next3/styles.css:150,224; PR #206 (7106a3b): contexto real sin checklist ni APTO fijos; src/next3/data/contextoReal.ts | composer/drafts 22/22; tests/contextoReal.test.ts 7/7 (incluye montaje en Chromium) | Falta recorrido nativo con streaming real y cambio de sesión con borrador intacto. La prueba de contexto es un montaje en Chromium con IPC controlado; no acredita la ventana Tauri. |
| RF-04 | parcial | src/providers.ts:2-6: opencode es ejecutor con projectManager:false; src-tauri/src/providers.rs; src-tauri/src/acp.rs; src-tauri/src/tools.rs; PR #205 (eda9988) y PR #212 (36ce5be); docs/validacion-v41/opencode-acp.md y opencode-ui.md | cargo test --lib acp:: 22/0 (1 ignored); providers:: 2/0; routing:: 3/0; claude:: 8/0 (1 ignored); real_opencode_turn ejecutado una vez: modelo opencode/deepseek-v4.1-flash-free, effort max, stopReason end_turn, usage 10807/4/1152/11963; pnpm test → opencodeUi 4/4 (descubrimiento, variantes reales, envío y cola) | Falta turno interactivo en ventana nativa, permiso/cancelación con una herramienta real e imágenes (deshabilitadas a propósito). OpenCode no es PM ni gate Jev. No se declara aceptación completa. |
| RF-05 | implementado | src-tauri/src/jev/asesor.rs, planner.rs, supervisor.rs y ledger.rs; src/next3/views/Tools.tsx:943; PR #199 añade presupuesto T2 y degradación | cargo test --lib jev:: 77/77 (2 ignored: credencial y API reales de TypeSafe) | Falta certificación operativa con un encargo real que demuestre T0/T1/T2, intervención y relevo. No se declara aceptado. |
| RF-06 | parcial | src-tauri/src/jev/asesor.rs; src-tauri/src/capabilities.rs:1670; PR #199 (b3be122) y docs/validacion-v41/typesafe.md; src-tauri/src/typesafe.rs | cargo test --lib jev:: 77/77 (2 ignored); asesor::tests::rf06_*: límite diario, presupuesto acumulado por sesión, contabilidad ilegible, consentimiento revocado, red caída, respuesta inválida y confianza fuera de rango (verde); typesafe::tests::configures_and_applies_choice_over_the_wire (transporte HTTP local) | Parcial por límites concretos: no hay techo estricto de gasto (una consulta puede rebasar el tope con sus propios tokens y dos turnos concurrentes pueden leer el mismo saldo), el límite diario de 20 no es configurable y la prueba real de TypeSafe sigue ignorada. No es certificación con proveedor real. |
| RF-07 | parcial | src-tauri/src/context_economy.rs:13,86,181; src-tauri/src/contexto.rs; src-tauri/src/capabilities.rs:1670; PR #215 (d728bd6) y docs/validacion-v41/contexto-ahorro.md; src-tauri/tests/contexto_ahorro/rf07.rs | cargo test --lib rf07 6/6; suite citada 673 pass / 33 ignored; Banco de 24 encargos con reducción estimada 51% (57.212 → 28.015) y aislamiento A/B | Sin turnos reales de proveedor: no se afirma ahorro observado. DEC-07 sigue abierta; la reducción es estimación local bytes/4 y el historial del banco es sintético. |
| RF-08 | parcial | src/chatPanels.ts:14,20,37; src/app/store.ts:604; src/next3/data/real.ts:76; Encargo en curso `UX-39/RF-08 splits` en worktree separado | pnpm test → chatPanels 10/10 | La exposición de splits multichat está en curso en `UX-39/RF-08 splits`; no se duplica el trabajo. Cerrar un panel no debe detener al agente y el layout debe restaurarse. |
| RF-09 | parcial | src/next3/views/Flow.tsx; src/next3/data/hilosFlow.ts; src/next3/views/Workspace.tsx; PR #216 (ddfb108) y docs/validacion-v41/hilos-flow.md | hilosFlow 5/5 (incluye Chromium); hilosEnvio 2/2; pnpm test 260 pass / 1 skip en la PR | Parcial: drag-and-drop/reparentado y apertura en split quedan fuera; el split depende de RF-08. Prueba de componente en Chromium con IPC controlado, no ventana nativa. |
| RF-10 | parcial | src/next3/views/Pulso.tsx; src/next3/data/pulso.ts; src/next3/views/Sidebar.tsx:166; PR #204 (f90e25c) y docs/validacion-v41/pulso.md; src/next3/views/Observar.tsx sigue disponible | pulso: unitarias de projectPulso + integración con dos proyectos + componente real en Chromium | Parcial: no se retiró Observar porque conserva Equipo, Jev, Sesiones, Detener todo y Pausa global sin paridad alternativa. La clasificación H4 depende del prefijo textual «Reconcilia»; validación nativa pendiente. |
| RF-11 | parcial | src-tauri/src/skills.rs:289,303,319; src-tauri/src/capabilities.rs; Catálogo de extensiones completo y import/export sin verificar | cargo test → skills; capabilities 34/34 | Sin cambios en #199..#220. La gestión completa de extensiones y la compatibilidad real siguen pendientes. |
| RF-12 | implementado | src/next3/views/Brain.tsx; src/brainCanvasModel.ts; tests/brainCanvasCarga.test.ts; PR #200 (da842f7) y PR #210 (f70e954): arnés CI estabilizado; src-tauri/src/brain.rs, brain_canvas.rs, brain_graph.rs y brain_links.rs | brainDecisiones 6/6; brainUiMontaje 1/1 en Chromium; pnpm test 239 pass / 1 skip en #210; FE-01/FE-12: lectura fallida/JSON inválido no escriben; decisión de propuesta espera confirmación real | Validación con IPC Tauri simulado y Chromium; no acredita ventana nativa, SQLite real ni reinicio (#172). Por eso queda implementado, no aceptado. |
| RF-13 | parcial | src-tauri/src/studio/design.rs:656; src-tauri/src/studio/components.rs:21; src/next3/views/Tools.tsx:46,42; PR #209 (da79949) y docs/validacion-v41/studio-identidad.md; src/next3/data/studioIdentidad.ts | studioIdentidad: unitarias + componente real en Chromium; studio 2/2 | Parcial: comparación interactiva de versiones y flujo completo de aprobación/incorporación pendientes; `DesignScreen.approved` no relaciona por revisión; validación nativa pendiente. |
| RF-14 | parcial | src-tauri/src/browser.rs:375; src-tauri/src/browser/qa_runtime.rs:182,223; src/next3/views/BrowserQa.tsx; PR #217 (a653141) y docs/validacion-v41/browser-qa.md | browserQaMontaje: URL completa, inspección, consola, DOM, captura por runId, mutación H4 bloqueada, carreras open/exec tras stop/finish/A→B; cargo test → browser 9/9; real_public_https_browser sigue ignored | Parcial: no se ejecutó WKWebView/.app, HTTPS público real ni simuladores iOS/Android. No se declara aceptación nativa. |
| RF-15 | parcial | src-tauri/src/services.rs; src-tauri/src/pty.rs; src/next3/ui/QuickRun.tsx; src/next3/ui/previewIntent.ts; PR #202 (e4bb212), PR #207 (e72a326) y docs/validacion-v41/quick-run.md | services 4/4; quickRun 7/7; quickRunPreview 1/1; quickRunCabecera 6/6 aislado; Rust control_requires_the_expected_run_and_reports_who_started_it (procesos reales, run/PID) | Parcial: faltan detección automática de comandos y puertos, comprobación de que el puerto responde, recarga en caliente y envío de errores al chat. El servicio solo guarda el puerto, así que la preview es la URL raíz. Prueba en Chromium, no ventana nativa. |
| RF-16 | parcial | src-tauri/src/pty.rs; src/next3/ui/terminals.ts; PR #213 (832adfd), docs/validacion-v41/terminal-protocolos.md, terminal-resultado.json y terminal-captura.png | Arnés opt-in: true color exacto por celda y píxel; TUI ncurses 46×14 con SIGWINCH; reflow; pantalla alternativa; Kitty Graphics y Sixel: sin negociación ni render, consumo silencioso; renderer DOM sin GPU | Parcial: Kitty/Sixel sin soporte, GPU no adoptada, SSH/Windows/Linux/WKWebView N/V, Unicode/emoji y Nerd Fonts imperfectos. DEC-01 sigue abierta (decidida después, ver R5); este corte solo mide, no elige motor. |
| RF-17 | implementado | src/next3/views/Simple.tsx; src-tauri/src/files.rs; src/next3/ui/editor.ts; src/app/store.ts saveOpenFile; PR #201 (390cf6d) y docs/validacion-v41/editor.md | editorUiMontaje 14/14 en Chromium con Monaco real e invoke controlado; files 7/7; pnpm test 227 pass / 1 skip en la PR | Implementado, no aceptado: no sustituye el cierre nativo ni el perfil real; queda la ventana check→rename de `files.rs` pendiente de decisión. |
| RF-18 | parcial | src-tauri/src/delivery/larry.rs:328,389; src-tauri/src/delivery/pr.rs; src/next3/views/Tools.tsx:629; PRs #195-#198; PR #211 (ddec5e1): listar/leer issues | Larry frontend 30/30; delivery 16/16; github_issues 13/13 + lectura real de solo lectura (9 issues, #176) | Sigue sin coautoría/trailers (LAR-CA) y sin recorrido GitHub dentro de la app. La lectura de issues es backend/CLI, sin UI. |
| RF-19 | parcial | src/next3/views/Tools.tsx:154,727; scripts/release/*.mjs; La UI sigue diciendo «release sin confirmar» | publishing 13/13; release 12/12 | Sin cambios en #199..#220. Staging real y confirmación de release siguen pendientes (DEC-04). |
| RF-20 | parcial | src-tauri/src/coolify.rs:879,1063,1732; src-tauri/src/cloudflare.rs; src/next3/views/Conexiones.tsx; Migraciones históricas Dokploy→Coolify conservadas | coolify 23/23; cloudflare 13/13 | Sin cambios en #199..#220. La verificación con proveedor vigente y staging real sigue pendiente. |
| RF-21 | parcial | src-tauri/src/containers.rs:509,539,562; src-tauri/src/sandbox.rs; src/next3/views/Tools.tsx:837; Encargo en curso `RF-21 contenedores` en worktree separado | containers 9/9; sandbox 25/25 | La integración de contenedores está en curso en su worktree; no se duplica. La elección Docker propio/sistema sigue pendiente (DEC-08). |
| RF-22 | parcial | src-tauri/src/remote_pairing.rs:346,370,462,477; src-tauri/src/remote_host.rs; src-tauri/src/remote_client.rs; Protocolo, pairing y revocación con pruebas locales | remote_pairing 4/4; remote_host 4/4; remote_tests 8 (varios ignored) | Sin cambios en #199..#220. Linux y el cliente remoto completo siguen N/V. |
| RF-23 | parcial | src/next3/views/Conexiones.tsx; src/next3/views/Cuentas.tsx; src-tauri/src/integrations/secrets.rs; Encargo en curso `RF-23 Cuentas` en worktree separado | integrations::secrets 2/2; integrations::http 6/6; ipcParity | La revisión de Cuentas/Conexiones está en curso en su worktree; no se duplica. No se declara aceptada. |
| RF-24 | implementado | src-tauri/src/approval.rs:56,68; src-tauri/src/autoapprove.rs:647; src-tauri/src/writer_lease.rs; src-tauri/src/runs.rs cancel_open_run; PR #220 (c7d4b42) y docs/validacion-v41/autonomia-cola.md; src-tauri/tests/autonomia_cola/*.rs | 18 pruebas nuevas: B-05 loopback con try_lock, B-06 pausa/reinicio/cancelación con un solo lock, aprobación de un uso, revocación y kill switch; cargo test y clippy citados en verde en #220 | Parcial de presentación: falta comprobar en ventana nativa que Pulso/Hilos muestran pausa/reanudación/cancelación y el kill switch con red en curso. DEC-03 (matriz de autonomía) sigue abierta. No se declara aceptación completa. |
| RF-25 | parcial | src-tauri/src/writer_lease.rs; src-tauri/src/work.rs:420-470; src-tauri/src/git_ops.rs; src-tauri/src/isolate.rs; La atribución por modelo se sigue en LAR-CA | work 14/14; git_ops 6/6; writer_lease 6/6; editor-conflicto 8/8 | Sin cambios en #199..#220. Falta atribución por modelo y prueba nativa de dos agentes. |
| RF-26 | parcial | src/next3/views/Home.tsx:126-132; src-tauri/src/jev/ledger.rs; src-tauri/src/sysmon.rs:74; PR #206: contexto real veraz; PR #218: medición de rendimiento (no de tokens) | jev::ledger 6/6; sysmon; contextoReal 7/7 | Parcial: no hay banco de tokens observados por proveedor/proyecto ni coste medido frente a estimado. No se declara aceptado. |
| RF-27 | parcial | src/next3/views/Tools.tsx:912-996; src/app/store.ts:481,387; src/next3/data/sessionConfig.ts; src-tauri/src/db.rs:498; Ajustes global/proyecto/sesión con persistencia | uiFoundation 6/6; controlUi | Sin cambios en #199..#220. La estructura exacta y la precedencia siguen pendientes. |
| RF-28 | parcial | src-tauri/src/db.rs:143,162,177; src-tauri/tests/persistencia_rf28/; PR #219 (2be9f24) y docs/validacion-v41/persistencia.md | 3 pruebas: tres perfiles históricos v3/v8 migran conservando filas y huellas; rollback total ante fallo tardío; copia WAL 0o600; reapertura idempotente y restauración manual idéntica; cargo test citado 683 pass / 34 ignored | Parcial: exportación/importación completa entre equipos y restauración desde UI no existen; los borradores del editor (localStorage) y el texto sin enviar no se cubren; falta ensayo con copia de perfil real y perfiles v2. No se declara aceptación nativa. |
| RF-29 | implementado | src-tauri/src/paths.rs; src-tauri/src/approval.rs; src-tauri/src/autoapprove.rs:182; src-tauri/src/writer_lease.rs; src-tauri/src/integrations/secrets.rs; src-tauri/src/sandbox.rs; PR #220 refuerza aprobación, revocación y kill switch | paths 3/3; approval 3/3 + rf24_*; autoapprove 17/17; writer_lease 6/6; sandbox 25/25; secrets 2/2; controlUi 9/9 | Pendiente la prueba de logs sin tokens y la reconciliación nativa de efectos inciertos. No se declara aceptación completa. |
| RF-30 | parcial | src-tauri/tauri.conf.json; .github/workflows/installers.yml; .github/workflows/release.yml; src-tauri/src/updates.rs:73,228; src-tauri/src/sysmon.rs:74; PR #218 (44e4d18) y docs/validacion-v41/rendimiento.md | updates 3/3; arnés de rendimiento: build 4,3–6,0 s, dist 15,46 MB/104 archivos, binario release 13.553.248 bytes, arranque, RSS/CPU y limpieza | Parcial: Linux, GPU, firma/paquete real, actualización A→B, WKWebView/.app y actividad multi-hora siguen N/V. Cifras de un equipo, no promedios. |

---

## 5. UX-31..UX-44

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| UX-31 | no-verificado | Filigranas-v4-mockup.html como referencia; montajes en Chromium de #204, #209, #214, #216 y #217; No se hicieron capturas de la ventana nativa ni comparación lado a lado con el mockup | — | Sin cambios en #199..#220: sigue no-verificado. Una prueba de componente no sustituye la comparación con el mockup en ventana nativa. |
| UX-32 | implementado | src/next3/styles.css:1-7,50-57; src/next3/views/Desk.tsx:96 | uiFoundation 6/6; invariantes de controlUi | Sin cambios en #199..#220. La comparación visual con el mockup permanece pendiente. |
| UX-33 | implementado | src/next3/styles.css:6,35,41,153,167,261-262 | Inspección de CSS; sin prueba de píxeles | Sin cambios en #199..#220. No se auditó legibilidad ni todos los metadatos 11–12,5 px. |
| UX-34 | parcial | src/next3/types.ts:7; src/next3/data/real.ts:73; src/next3/views/Sidebar.tsx:126; src/next3/views/Tools.tsx:1093: solo Claro y Noche; Encargo en curso `UX-34 negro intenso` en worktree separado | Inspección de CSS/UI; sin prueba de contraste | El tema negro intenso está en curso en su worktree; no se duplica. Falta comprobar contraste y que el error no adopte el color del proyecto. |
| UX-35 | parcial | src/next3/views/Sidebar.tsx:166: Pulso sobre Ajustes; src/next3/views/Desk.tsx:103: Quick Run en cabecera; src/next3/ui/SessionBar.tsx: modelo/esfuerzo dentro del composer | Pulso y Quick Run con montaje en Chromium; inspección de UI sin recorrido nativo | Parcial: falta mover modelo/esfuerzo arriba a la izquierda y validar la composición en ventana nativa. Hilos, notificaciones y Focus están. |
| UX-36 | implementado | src/next3/views/Home.tsx:136,169; src/next3/data/homeKanban.ts; PR #214 (dcb6827): búsqueda y atención por tipo | homeKanban 7/7; homeKanbanMontaje en Chromium | Implementado, no aceptado: falta la auditoría visual de densidad y la comparación con el mockup en ventana nativa. |
| UX-37 | parcial | src/next3/styles.css:150,167,182; src/next3/views/Workspace.tsx:147 | streamPaint; next3Veracidad 10/10 | Sin cambios en #199..#220. La representación del razonamiento sigue pendiente. |
| UX-38 | implementado | src/next3/ui/Composer.tsx:23,25,35,71,81,190,224 | composerAttachments 6/6; composerInserciones 4/4; composerRefs 8/8; drafts 4/4 | Sin cambios en #199..#220. La aceptación nativa de adjuntos y miniaturas sigue pendiente. |
| UX-39 | parcial | src/next3/views/Desk.tsx:115: `gone` cuando layout wide; :126 botón Ampliar; Encargo en curso `UX-39/RF-08 splits` en worktree separado | Inspección de UI; sin prueba de arrastre | Desviación vigente: «Ampliar» oculta el chat y el contrato pide herramientas bajo demanda sin modo separado. No se duplica el encargo de splits. |
| UX-40 | implementado | src/next3/styles.css:256-262; src/next3/views/Desk.tsx:106; src/app/store.ts:281 | uiFoundation 6/6 | Sin cambios en #199..#220. La aceptación nativa de Focus sigue pendiente. |
| UX-41 | parcial | src/next3/views/Tools.tsx:629,756,837,912; src/next3/views/Flow.tsx; PR #216 unifica Hilos/Flow; Observar sigue como superficie separada | hilosFlow 5/5; inspección de UI sin comparación visual completa | Parcial: falta la auditoría visual de todas las herramientas y decidir la retirada de Observar tras paridad. No se declara aceptado. |
| UX-42 | parcial | src/next3/styles.css:79 (barra 52 px), :760 (38 px), :63 (30 px), :139 (28 px); src-tauri/resources/skills/design-loop/references/semaforo-macos.md:5-7; src-tauri/src/window.rs:20; PR #207: cabecera de 48 pt medida en 6 anchos | quickRunCabecera 6/6 aislado; inspección de CSS; sin auditoría nativa por plataforma | Parcial: la norma macOS de 48 pt prevalece sobre la referencia ajustable de 38 px; falta la auditoría por plataforma, resize y densidades en ventana nativa. |
| UX-43 | implementado | src/next3/views/Sidebar.tsx Mark; src/next3/styles.css:72,97-100; src/next3/data/veracidad.ts; PR #204: estados de Pulso; PR #214: atención por tipo | next3Veracidad 10/10; next3AtencionQa 3/3; pulso; homeKanban 7/7 | Implementado, no aceptado: falta la comprobación visual de carga/vacío/incierto en ventana nativa y la clasificación H4 por texto. |
| UX-44 | parcial | src/next3/styles.css:31,54,72; src/next3/views/Tools.tsx:993; src/next3/store.ts:13 | controlUi reduced-motion; inspección de CSS | Sin cambios en #199..#220. La reducción de movimiento nativa y el consumo siguen pendientes. |

---

## 6. LAR-01..LAR-12

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| LAR-01 | implementado | src/next3/data/larryResumen.ts:12,32,57,93; src/next3/views/Tools.tsx:152 | larry-resumen 10/10 | Sin cambios en #199..#220. Estados desconectado/sin remoto y repo real siguen N/V. |
| LAR-02 | implementado | src/next3/data/larryCambios.ts:23,28; src/next3/views/Tools.tsx:389; PR #197 (a70921d) | larry-cambios 9/9 | Sin cambios en #199..#220. La navegación al editor desde un cambio sigue pendiente de recorrido nativo. |
| LAR-03 | implementado | src/next3/data/larryRevision.ts; src/next3/views/Tools.tsx:389; src-tauri/src/git_ops.rs; PR #198 (8026266) | larry-revision 4/4; git_ops 6/6 | Sin cambios en #199..#220. La atribución por agente y la revisión de cambios externos en nativo siguen pendientes. |
| LAR-04 | implementado | src-tauri/src/work.rs:420-470; src-tauri/src/writer_lease.rs; src-tauri/src/isolate.rs | work 14/14; writer_lease 6/6 | Sin cambios en #199..#220. La prueba con dos tareas/checkouts incompatibles sigue pendiente. |
| LAR-05 | parcial | src-tauri/src/delivery/larry.rs:320,325,328,333; src-tauri/src/delivery/github.rs:60 | delivery::larry 6/6 | Sin cambios en #199..#220. Carencia de coautoría/trailers; la decisión operativa vigente no cambia el requisito de producto. |
| LAR-06 | implementado | src-tauri/src/git_ops.rs; src-tauri/src/delivery/pr.rs; src/next3/views/Tools.tsx:698,727 | git_ops 6/6; pr 10/10; entrega 7/7 | Sin cambios en #199..#220. La aceptación nativa de Git local sigue pendiente. |
| LAR-07 | parcial | src-tauri/src/delivery/github_issues.rs; src/ipc.ts githubIssues; src/mock.ts handlers; PR #211 (ddec5e1) y docs/validacion-v41/issues-lectura.md; Sin UI de issues en Tools.tsx | github_issues 13/13 (1 ignored real); delivery 62/0 (4 ignored); ipcParity/ipcContract 4/4; Lectura real autorizada: alias ProyectoGT/filigranas-ide, 9 issues, #176 OPEN, detalle con Node ID | Parcial: LAR-07 no está completo. Faltan mutaciones, vínculo a tarea/sesión/rama, UI y cuerpos de comentarios; la lectura es en vivo, sin caché. |
| LAR-08 | implementado | src-tauri/src/delivery/pr.rs; src/next3/views/Tools.tsx:152-202; src/next3/data/larryResumen.ts:52,57 | pr 10/10; larry-resumen 10/10 | Sin cambios en #199..#220. El recorrido GitHub dentro de la app sigue sin validar. |
| LAR-09 | parcial | src/next3/data/larryResumen.ts:57; src/next3/views/Tools.tsx:714; src-tauri/src/delivery/github.rs | larry-resumen 10/10 | Sin cambios en #199..#220. La CI por SHA con logs y reejecución sigue pendiente. |
| LAR-10 | parcial | src-tauri/src/delivery/pr.rs; src/next3/views/Tools.tsx:727; scripts/release/manifest.mjs | pr 10/10; release 12/12 | Sin cambios en #199..#220. Merge/tag/release reales y la separación Larry/Publishing siguen pendientes (DEC-04). |
| LAR-11 | parcial | src-tauri/src/delivery/github.rs:60; src-tauri/src/delivery/larry.rs:333; src/next3/data/larryResumen.ts:52 | delivery 16/16; larry 23/23 | Sin cambios en #199..#220. La trazabilidad bidireccional completa sigue pendiente. |
| LAR-12 | implementado | src-tauri/src/delivery/larry.rs:328,384; agrupación determinista sin modelo | delivery::larry 6/6; larry-cambios 9/9 | Sin cambios en #199..#220. La coautoría real sigue pendiente en LAR-CA. |

---

## 7. LAR-CA-01..LAR-CA-10

**Resultado de conjunto:** no se localiza implementación de trailers `Co-authored-by`, mapa de identidades, vista previa de coautoría ni verificación post-commit de la política. El camino administrado de Larry crea el commit con `git commit -m` (`larry.rs:328`) y registra solo `oid`/`subject` (`larry.rs:333-335`, `github.rs:60`). Las 10 filas quedan en `parcial` porque existe el flujo de commit, pero falta la coautoría/procedencia exigida. Esto es un **gap de producto**, no una prueba de que la función no pueda existir.

> **Decisión operativa vigente:** los commits del equipo usan solo la cuenta del usuario, sin `Co-authored-by`. Se anota como práctica actual del repositorio; no se infiere por ello que el contrato de producto Larry haya cambiado. Las filas LAR-CA siguen reflejando el requisito escrito y su carencia local.

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| LAR-CA-01 | parcial | src-tauri/src/delivery/larry.rs:333-335 registra oid/subject; src-tauri/src/delivery/github.rs:60 record_commit(project, branch, oid, subject); No se localiza tabla/campo de modelo efectivo por commit | cargo test → delivery::larry (6) | Carencia de procedencia. No se inventa la versión ni se atribuye a Jev/TypeSafe por seleccionar modelo. |
| LAR-CA-02 | parcial | src-tauri/src/delivery/larry.rs:328 git commit -m sin trailer; Búsqueda en src, src-tauri/src, resources, tests, scripts y docs: no hay implementación de Co-authored-by; solo referencias negativas | cargo test → delivery::larry (6) | Gap de producto: el autor humano/técnico se conserva, pero falta el trailer por modelo. Decisión operativa vigente: los commits del equipo usan solo la cuenta del usuario, sin Co-authored-by; no se infiere por ello que el requisito de producto LAR-CA haya cambiado. No se prueba la inexistencia futura de la función. |
| LAR-CA-03 | parcial | No se localiza mapa de identidades en src-tauri/src/delivery, src/next3 ni ajustes; src/next3/views/Tools.tsx:923 modelos sin correo de coautoría | — | No se inventan correos oficiales. La decisión de correo para modelos sin cuenta sigue pendiente. |
| LAR-CA-04 | parcial | src/next3/views/Tools.tsx:177 confirmación de publicación; src-tauri/src/delivery/larry.rs:315-328 agrupación y commit; No se localiza editor de trailers ni deduplicación | cargo test → delivery::larry (6) | La confirmación existe para publicar; falta la revisión de trailers antes del commit. |
| LAR-CA-05 | parcial | src-tauri/src/delivery/larry.rs:320-323 compara staged con el plan; No se localiza cálculo de modelos contribuyentes por conjunto staged | cargo test → delivery::larry (6) | Gap. Si no puede determinarse la procedencia, no hay exigencia de confirmación humana específica más allá del flujo actual. |
| LAR-CA-06 | parcial | src-tauri/src/delivery/larry.rs:328 commit administrado; src-tauri/src/autoapprove.rs:289 permite gh y comandos; No se localiza validación común previa al commit ni hook gestionado de trailers | cargo test → autoapprove (17) | Gap de política. No se modifican repos ajenos ni protección de GitHub. |
| LAR-CA-07 | parcial | src-tauri/src/delivery/larry.rs:328 commit simple; No se localiza manejo de amend/rebase/cherry-pick/squash ni preservación de trailers | cargo test → delivery::larry (6) | Gap. No se reescriben commits publicados de forma masiva. |
| LAR-CA-08 | parcial | src-tauri/src/delivery/larry.rs:331-336 rev-parse y registro; src-tauri/src/delivery/larry.rs:337-344 comprobación de hook que modifica archivos; No se verifica trailer en el objeto creado | cargo test → delivery::larry (6) | Gap de verificación de política. Un commit externo sin atribución no se marca como incumplimiento. |
| LAR-CA-09 | parcial | src-tauri/src/delivery/larry.rs:328 commit sin marca manual/IA; src-tauri/src/delivery/github.rs:60 solo oid/subject | cargo test → delivery::larry (6) | La ausencia de evidencia no se usa para declarar manual por defecto; simplemente no se marca. |
| LAR-CA-10 | parcial | src-tauri/src/delivery/github.rs:60 persistencia mínima oid/subject; src/next3/views/Tools.tsx:700 commit muestra autor; No se localiza persistencia de procedencia de modelos | cargo test → delivery::larry (6) | No hay riesgo detectado de filtrar prompts en el mensaje de commit, pero la procedencia necesaria no se guarda. |

> No se atribuye a Jev/TypeSafe por seleccionar modelo, ni a un revisor que no contribuyó. No se inventan correos oficiales ni identidades de personas.

---

## 8. CA-01..CA-12

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| CA-01 | implementado | pnpm install --frozen-lockfile, pnpm build y pnpm test re-ejecutados en `c7d4b42`; Rust citado de docs/validacion-v41: #219 683 pass/34 ignored; #215 673/33; #205 657/33; #199 jev 77/2; #211 delivery 62/4; #220 18 pruebas nuevas; 22 PRs #199..#220 integradas con CI 3/3 verde (dato de coordinación); .github/workflows/ci.yml | install OK (69 ms); build OK (3,36 s); pnpm test 278 pass / 0 fail / 1 skip en la segunda ejecución; Primera ejecución: 277 pass / 1 fail / 1 skip por timeout de quickRunCabecera bajo carga; aislado 1/1; no reproducido en la segunda suite | Implementado, no verificado: no hay una re-ejecución completa de cargo test/Clippy sobre c7d4b42 ni se consultó la CI del merge; el verde de cada PR no se presenta como aceptación del SHA de merge. El flake queda registrado. |
| CA-02 | implementado | src-tauri/src/project_identity.rs:165,227; tests/uiFoundation.test.ts:132; src/next3/data/real.ts:188; Guards A/B/A de #200, #201, #204, #209, #214 y #217 | project_identity 11/11; uiFoundation 6/6; montajes Chromium con A→B→A | Implementado, no aceptado: A/B/A con tres splits simultáneos en ventana nativa sigue pendiente. |
| CA-03 | parcial | src-tauri/src/db.rs:1173,1186; src-tauri/tests/persistencia_rf28/; src-tauri/src/context_economy.rs:13; PR #219 (2be9f24): perfiles históricos y datos sin vista activa | db/migración 25/25; persistencia_rf28 3/3 con tres perfiles históricos | Parcial: falta ensayo con copia de perfil real, restauración desde UI y export/import completo; los borradores del editor en localStorage no se cubren. |
| CA-04 | implementado | src-tauri/src/approval.rs:56,68; tests/controlUi.test.ts:104,204; tests/next3Veracidad.test.ts:81; tests/entrega.test.ts:38; PR #200, #204, #209, #217 y #220 añaden confirmación/fallo distinguibles | controlUi 9/9; next3Veracidad 10/10; entrega 7/7; brainDecisiones 6/6; pulso; studioIdentidad; browserQaMontaje | Implementado, no aceptado: la reconciliación con un efecto externo real sigue N/V. |
| CA-05 | no-verificado | No se abrió la app nativa ni se capturaron pantallas; hay montajes en Chromium de #204, #209, #214, #216 y #217; No se comparó el render con Filigranas-v4-mockup.html | — | Sin cambios en #199..#220: sigue no-verificado. Requiere app nativa y mockup lado a lado. |
| CA-06 | parcial | src-tauri/src/jev/asesor.rs; src-tauri/src/jev/ledger.rs; src-tauri/src/context_economy.rs; src-tauri/src/capabilities.rs:1670; PR #199 (presupuesto T2), #205 (turno real OpenCode) y #215 (banco de contexto) | jev 77/77 (2 ignored); rf07 6/6; real_opencode_turn 1 turno real; banco de 24 encargos con 51% estimado | Parcial: no se afirma ahorro facturado. T0/T1/T2 con encargos reales y comparación de tokens observados siguen pendientes; DEC-07 abierta. |
| CA-07 | parcial | src-tauri/src/work.rs; src-tauri/src/git_ops.rs; src-tauri/src/delivery/pr.rs; src-tauri/src/delivery/larry.rs:328; PR #211 añade lectura de issues, no coautoría | work 14/14; git_ops 6/6; delivery 16/16 | Parcial: no se marca verificado por la carencia de coautoría y por no ejecutar GitHub real desde la app. |
| CA-08 | implementado | src-tauri/src/paths.rs; src-tauri/src/approval.rs; src-tauri/src/autoapprove.rs; src-tauri/src/writer_lease.rs; src-tauri/src/integrations/secrets.rs; src-tauri/src/sandbox.rs; PR #220: aprobación de un uso, revocación y kill switch con alcance exacto | paths 3/3; approval 3/3 + rf24_*; autoapprove 17/17; writer_lease 6/6; sandbox 25/25; secrets 2/2; controlUi 9/9 | Implementado, no aceptado: la prueba de logs sin tokens y el kill switch prolongado con red en curso siguen N/V. |
| CA-09 | parcial | src-tauri/src/coolify.rs; src-tauri/src/cloudflare.rs; src-tauri/src/browser/qa_runtime.rs; src-tauri/src/studio/design.rs; tests/publishing.test.ts; PR #217 (Browser QA) y #209 (Studio) | coolify 23/23; cloudflare 13/13; browser 9/9; studio; publishing 13/13; browserQaMontaje | Parcial: staging, Remote entre dispositivos, sandbox y Coolify/Cloudflare reales siguen N/V. No se activan gates sin evidencia. |
| CA-10 | parcial | PR #218 (44e4d18); docs/validacion-v41/rendimiento.md y rendimiento-resultado.json; scripts/validacion-v41/rendimiento-medir.mjs | Arnés de 6 fases: build, binario release, arranque frío/caliente, latencia, memoria, inactividad y limpieza; Medido en Apple M4/16 GB: binario 13.553.248 bytes; dist 15.464.269 bytes/104; build 4,3–6,0 s; FCP frío 80 ms y caliente 20 ms; heap 3,7 MB; CPU reposo 1,58%; 0 procesos al cerrar | Parcial: Chromium headless, no WKWebView/.app; sin GPU, Windows/Linux, actividad multi-hora ni interacción con widgets del Desk; n=1 equipo. No se imponen umbrales nuevos. |
| CA-11 | parcial | .github/workflows/installers.yml; .github/workflows/release.yml; src-tauri/tauri.conf.json; src-tauri/src/updates.rs | updates 3/3; workflows revisados; no se ejecutó instalación | Sin cambios en #199..#220. Linux sigue pendiente de decisión (DEC-09); firma/integridad reales N/V. |
| CA-12 | parcial | PR #208 (1570df2): el build de producción ya no emite mock-*.js ni mocks-*.js; mock-produccion.md; PR #206: retirado el checklist/APTO ficticio de Workspace en modo real; dist/ revisado en c7d4b42: 104 archivos, sin chunk mock | mockProduccion 4/4; contextoReal 7/7; pnpm build y grep de dist sin mock | Parcial: `DemoBackend`/`demo.ts` y las fixtures aisladas siguen en el árbol pendientes de decisión; la auditoría completa de retiradas con consumidores y datos preservados no está cerrada. |

---

## 9. Contraste con PR #199..#220

Las 22 PRs están **MERGED** en `main` y forman la base `c7d4b42`. La tabla resume su ámbito y su documento de evidencia. No se fusionó nada en esta sesión; la entrega abre la PR de documentación con `gh` por CLI.

| PR | Ámbito | Merge commit | Evidencia |
|---|---|---|---|
| #199 | RF-06 TypeSafe | `b3be12246e` | docs/validacion-v41/typesafe.md |
| #200 | RF-12 Brain | `da842f73a4` | docs/validacion-v41/brain.md |
| #201 | RF-17 Editor | `390cf6df9a` | docs/validacion-v41/editor.md |
| #202 | RF-15 servicios | `e4bb21214d` | docs/validacion-v41/servicios.md |
| #203 | Evidencia previa (base 8026266) | `8b738c6f23` | docs/validacion-v41/estado-requisitos.md anterior |
| #204 | RF-10/UX-35 Pulso | `f90e25ce5a` | docs/validacion-v41/pulso.md |
| #205 | RF-04 OpenCode ACP | `eda9988340` | docs/validacion-v41/opencode-acp.md |
| #206 | RF-03/26 contexto real | `7106a3b600` | docs/validacion-v41/contexto-real.md |
| #207 | RF-15 Quick Run | `e72a326452` | docs/validacion-v41/quick-run.md |
| #208 | CA-12 mock fuera de producción | `1570df25f2` | docs/validacion-v41/mock-produccion.md |
| #209 | RF-13 Studio identidad | `da799491aa` | docs/validacion-v41/studio-identidad.md |
| #210 | CA-01 arnés CI Brain | `f70e954744` | docs/validacion-v41/ci-brain.md |
| #211 | LAR-07 lectura de issues | `ddec5e15e4` | docs/validacion-v41/issues-lectura.md |
| #212 | RF-04 OpenCode UI | `36ce5befb6` | docs/validacion-v41/opencode-ui.md |
| #213 | RF-16 terminal protocolos | `832adfd81b` | docs/validacion-v41/terminal-protocolos.md |
| #214 | RF-01 Inicio Kanban | `dcb68279fb` | docs/validacion-v41/inicio-kanban.md |
| #215 | RF-07 contexto/ahorro | `d728bd6174` | docs/validacion-v41/contexto-ahorro.md |
| #216 | RF-09 Hilos+Flow | `ddfb1083ae` | docs/validacion-v41/hilos-flow.md |
| #217 | RF-14 Browser QA | `a653141e3e` | docs/validacion-v41/browser-qa.md |
| #218 | CA-10 rendimiento | `44e4d18b4c` | docs/validacion-v41/rendimiento.md |
| #219 | RF-28 persistencia | `2be9f2492a` | docs/validacion-v41/persistencia.md |
| #220 | RF-24/B-05/B-06 autonomía y cola | `c7d4b42222` | docs/validacion-v41/autonomia-cola.md |

**Lectura:** #203 es la hoja de evidencia previa (base `8026266`); #199..#202 resolvieron los pendientes de RF-06, RF-12, RF-17 y el runtime de servicios; #204..#220 añadieron Pulso, ACP/UI de OpenCode, contexto real, Quick Run, mock fuera de producción, Studio, CI de Brain, issues de solo lectura, terminal, Kanban, contexto/ahorro, Hilos+Flow, Browser QA, rendimiento, persistencia y autonomía/cola. No quedan PRs abiertas de esta tanda.

---

## 10. Desviaciones concretas y hallazgos

### 10.1. Cerrados en este corte

1. **Checklist y «APTO» ficticios en Workspace (RF-03/RF-26/CA-12).** #206 extrae `contextoReal.ts` y en modo real exige snapshot del proyecto; sin datos muestra `Sin tareas vinculadas`, `Sin decisión registrada`, `No verificable` o `No disponible`, sin `.ok` ni `permission_grants`.
2. **Chunk mock en el build de producción (CA-12).** #208 sustituye el arranque simulado por una barrera `import.meta.env.DEV`; el build ya no emite `mock-*.js` ni `mocks-*.js` y fuera de Tauri en producción muestra un mensaje mínimo sin fixtures. Verificado también en `dist/` de `c7d4b42`.
3. **OpenCode no era proveedor de ejecución (RF-04).** #212 lo registra como ejecutor (`projectManager:false`), con catálogo/variantes ACP reales y selector en `SessionBar`.
4. **Pulso no existía sobre Ajustes (RF-10/UX-35).** #204 monta el Pulso compacto encima de `.side-foot`, con permisos, errores, pausas y actividad de proyectos inactivos, deduplicación por `requestId` y navegación al dueño.
5. **Quick Run no existía (RF-15).** #207 añade el botón de cabecera, propiedad por `run`, estados, alta mínima, preview en Browser y cabecera de 48 pt en 6 anchos.
6. **Studio marcaba versiones aprobadas por posición (RF-13).** #209 introduce `studioIdentidad.ts`, aislamiento por `(proyecto, artifact)`, validación de destino y versiones sin aprobación falsa.
7. **No había lectura de issues (LAR-07).** #211 añade `github_issues.rs` con listar/leer, Node ID textual, identidad canónica y errores distinguibles; sigue sin UI ni mutaciones.
8. **No había pruebas de persistencia histórica (RF-28/CA-03).** #219 migra tres perfiles históricos conservando datos sin vista activa, con copia previa, rollback y restauración manual.
9. **Doble ejecución al cancelar en cola (B-06).** #220 corrige `flow_cancel_run` con `cancel_open_run` bajo un solo lock; añade 18 pruebas de autonomía, cola y kill switch.

### 10.2. Vigentes

1. **Herramienta ampliada prohibida (UX-39).** `Desk.tsx:115` oculta el workspace cuando `layout() === 'wide'` y `Desk.tsx:126` ofrece «Ampliar». v4 pide herramientas bajo demanda sin modo separado de herramienta ampliada.
2. **Solo dos temas (UX-34).** `Tools.tsx:1093` ofrece Claro y Noche; falta el negro intenso. Está en curso en su worktree.
3. **Sin coautoría ni trailers (RF-18, LAR-05, LAR-CA-01..10).** `larry.rs:328` ejecuta `git commit -m`; no hay `Co-authored-by`, mapa de identidades, preview ni verificación.
4. **Observar sigue como pantalla (RF-10/UX-35/UX-41).** Pulso ya existe, pero Observar conserva Equipo, Jev, Sesiones, Detener todo y Pausa global sin paridad alternativa; no se retira sin demostrarla.
5. **Release sin confirmar (RF-19/LAR-10).** La UI muestra tags y «release sin confirmar»; no se vincula tag/release al SHA de forma visible.
6. **Issues sin UI ni mutaciones (LAR-07).** Solo existe listar/leer; crear/actualizar/vincular y la UI siguen pendientes.
7. **Kitty Graphics y Sixel sin soporte (RF-16).** El terminal actual negocia true color, TUI y resize, pero no pinta imágenes; el renderer es DOM sin GPU. DEC-01 se decidió después (ver R5).
8. **Export/import completo ausente (RF-28).** Hay backup SQLite y restauración manual; no hay exportación/importación entre equipos ni restauración desde UI.
9. **Pausa del proyecto activo en Kanban (RF-01).** `buildWorld` no traduce `Session.paused` a un estado; una sesión pausada del proyecto activo puede aparecer pendiente si su `status` no es `en_espera`.
10. **Refresco de proyectos inactivos (RF-01).** Las sesiones de proyectos inactivos se refrescan con `loadHome` (sondeo de 30 s), no con cada evento `sessions-changed`.
11. **Quick Run incompleto (RF-15).** Faltan detección automática de comandos y puertos, comprobación de que el puerto responde, recarga en caliente y envío de errores al chat.
12. **Ventana check→rename del editor (RF-17).** Entre la precondición y el `rename` de `write_file_checked`/`write_file_versioned` un escritor externo puede quedar pisado; pendiente de decisión.
13. **Flake de `quickRunCabecera` (CA-01).** La primera suite completa agotó el tiempo de «Quick Run montado»; aislado y en la segunda suite pasó. No se oculta el fallo ni se declara estable sin más evidencia.
14. **Clasificación H4 por texto (RF-10).** La distinción entre `Incierto` y `Aprobación` depende del prefijo textual `Reconcilia` que emite `RealBackend.externalAttention()`.
15. **README desactualizado (contexto).** Menciona Dokploy y flujos anteriores; no es código de producto, pero contradice la sección de infraestructura.

---

## 11. Límites de esta verificación

- **No se abrió la app nativa** ni se compararon capturas con el mockup. Por eso UX-31 y CA-05 quedan `no-verificado`, y las filas visuales no se marcan `verificado`.
- **No se compiló Rust** (reserva expresa de este encargo). Los resultados de `cargo test` y Clippy se citan de `docs/validacion-v41/` y de las PRs integradas; no se presentan como una re-ejecución sobre `c7d4b42`.
- **La CI del merge no se consultó.** Se cita el CI 3/3 verde de cada PR integrada, no una aceptación del SHA de merge.
- **`pnpm test` tuvo un flake** de `quickRunCabecera` en la primera pasada bajo carga; aislado pasó y la segunda suite completa pasó. Queda registrado, no oculto.
- **No se ejecutaron turnos autenticados nuevos** de Claude, Codex, OpenCode ni Antigravity. El turno real de OpenCode se cita de #205 (modelo `opencode/deepseek-v4.1-flash-free`, esfuerzo `max`, `usage` 10807/4/1152/11963). TypeSafe real sigue ignorado.
- **No se usaron proveedores H4 reales**: sin Coolify/Cloudflare conectados, sin Docker, sin segundo dispositivo Remote, sin Tailscale/SSH ni simuladores iOS/Android.
- **34 pruebas Rust ignoradas** (última suite citada) requieren sandbox real, `agy` con cuota, Chromium/HTTPS público, base real o release publicado. **1 prueba frontend omitida** requiere `FILIGRANAS_REAL_BROWSER_QA=1`.
- **Solo macOS arm64.** Windows, Linux y GPU no se probaron.
- **Rendimiento medido en Chromium headless**, no en WKWebView ni en la `.app`; n=1 equipo, sin actividad multi-hora ni interacción con widgets del Desk.
- **Los totales de pruebas ejecutadas no coinciden con el conteo bruto de atributos `#[test]`** por `cfg` y pruebas parametrizadas; se reporta el resultado del ejecutor: 278 pass / 1 skip en la segunda suite y las cifras Rust citadas.
- **DEC-01..DEC-10 seguían abiertas en este corte** (la R5 decidió después DEC-01, 04, 08 —Docker— y 09). Este corte no decide motor de terminal, ramas, autonomía, Publishing, coautoría, Conexiones, compactación, Docker/Remote, Linux ni pulidos visuales.

---

## 12. Encargos paralelos y trabajo en curso

| Fila | Estado | Motivo |
|---|---|---|
| RF-23 Cuentas | `parcial` | Encargo en curso en su worktree; no se duplica. Login/caducidad/reconexión reales N/V. |
| UX-34 negro intenso | `parcial` | Encargo en curso; faltan el tercer tema y la prueba de contraste. |
| UX-39/RF-08 splits | `parcial` | Encargo en curso; el modo «Ampliar» sigue ocultando el chat y la UI v4 no renderiza varios paneles. |
| RF-21 contenedores | `parcial` | Encargo en curso; crear/ejecutar/exportar con cleanup real y la elección Docker propio/sistema siguen pendientes. |

No quedan PRs abiertas de la tanda #199..#220. Las PRs #199..#202 y #204..#220 están integradas; #203 fue la hoja de evidencia anterior.

---

## 13. Próximas tareas concretas

1. **Aceptación nativa RF-01/03/04/09/12/17/24/28** con la app nativa, proveedores reales, UI y mockup: dos proyectos, streaming, commit/PR, Brain con SQLite real, editor con cierre real, cola/kill switch visible y perfiles históricos reales. Capturar evidencia y actualizar estados.
2. **RF-15 Quick Run**: completar detección de comandos y puertos, comprobación de que el puerto responde, recarga en caliente y envío de errores al chat sobre el runtime de #202/#207.
3. **RF-10/UX-35/UX-41**: retirar Observar solo tras trasladar Equipo, Jev, Sesiones, Detener todo y Pausa global a Pulso/Hilos con paridad; resolver la clasificación H4 por prefijo textual.
4. **RF-23 Cuentas, UX-34 negro intenso, UX-39/RF-08 splits y RF-21 contenedores**: terminar los encargos en curso sin duplicarlos y actualizar sus filas con la evidencia nueva.
5. **RF-07/CA-06**: ejecutar encargos reales y comparar tokens observados frente a la base, con calidad evaluada; mantener DEC-07 abierta y no afirmar ahorro no observado.
6. **LAR-CA-02..08**: mapa configurable de identidades, preview editable, trailers por conjunto staged, verificación post-commit y política común; resolver DEC-05 y la tensión con la decisión operativa de autoría.
7. **LAR-07**: crear/actualizar/vincular issues a tarea, sesión y rama, y añadir la UI; la lectura de solo lectura ya está.
8. **RF-04**: turno interactivo en ventana nativa, permiso/cancelación con una herramienta real, transporte de imágenes y recuperación de modelo retirado sin pérdida.
9. **RF-14/CA-09**: WKWebView y HTTPS público reales, simuladores iOS/Android (DEC-08), staging Remote/Coolify/Cloudflare y evidencias H4.
10. **RF-19/LAR-10**: vincular tag/release al SHA, confirmación real en la UI y flujo Publishing separado (DEC-04).
11. **RF-27/RF-28/RF-30/CA-11**: precedencia global > proyecto > sesión, export/import completo, restauración desde UI, instaladores macOS/Windows, actualización A→B y Linux (DEC-09).
12. **CA-10/CA-05**: medir WKWebView/.app, GPU y actividad multi-hora; comparar la app nativa con el mockup.
13. **CA-12**: cerrar la auditoría de retiradas con consumidores, datos preservados y decisión sobre `DemoBackend`/fixtures.
14. **CA-01**: re-ejecutar `cargo test` y Clippy sobre el SHA candidato y consultar su CI; vigilar el flake de `quickRunCabecera`.
15. **RF-16/DEC-01**: decidir motor y render/GPU tras la medición de #213; cubrir SSH, WKWebView y Windows/Linux.

---

## 14. Reproducción

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

En esta entrega solo se re-ejecutaron los tres comandos de `pnpm`; los dos de Rust se citan de `docs/validacion-v41/` y de las PRs integradas. La hoja máquina-legible con las 78 filas, evidencia y resultados está en [`estado-requisitos.json`](./estado-requisitos.json).

---

## 15. Coordinación y decisiones operativas

- **Base:** `main @ c7d4b42` (merge de #220). Las 22 PRs #199..#220 están integradas; no quedan PRs abiertas de esta tanda. CI 3/3 verde por PR según coordinación; esta hoja no consulta la CI del merge.
- **Modelo efectivo:** OpenCode API / DeepSeek V4.1 Flash Free (variante Max), confirmado desde el recibo del despacho (`opencode/deepseek-v4.1-flash-free#max`).
- **Semáforo macOS:** la norma de 48 pt de cabecera, `trafficLightPosition` 16/16 y 23 pt entre centros prevalece sobre la referencia visual ajustable de 38 px. La cabecera de Quick Run se midió a 48 pt en 6 anchos de Chromium; no se declara cumplimiento nativo sin ventana Tauri.
- **Autoría de commits:** decisión operativa vigente: los commits del equipo usan solo la cuenta del usuario, sin `Co-authored-by`. Se anota como práctica actual; no se reescribe por inferencia el contrato de producto Larry.
- **GitHub:** el recorrido de GitHub dentro de la app no se validó. Esta entrega crea la PR de documentación con `gh` por CLI; no fusiona, no publica release y no cierra issues.
- **Regla de conteo:** 0/30 RF aceptadas; 7/30 implementadas, 23/30 parciales y 0/30 no verificadas. El 30/30 es presencia de evidencia en filas, no cobertura ni porcentaje de desarrollo. En las 78 filas: 0 verificadas, 24 implementadas, 52 parciales y 2 no verificadas; la aceptación completa sigue en 0/78.
- **Decisiones abiertas en este corte:** DEC-01..DEC-10; ver la R5 para las decididas después. Este corte no elige motor de terminal, ramas, autonomía, Publishing, coautoría, Conexiones, compactación, Docker/Remote, Linux ni pulidos visuales.
