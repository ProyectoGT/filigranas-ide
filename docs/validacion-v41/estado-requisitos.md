# Estado de requisitos v4.1 — evidencia local

**Fecha:** 2026-12-12 · **Base:** `main @ 8026266a245525735a9291bdc6c6935be668f342` (merge de #198)
**Worktree:** `sesion/v41-evidencia` · **Modelo efectivo:** OpenCode API / DeepSeek V4.1 Flash Free (variante Max)
**Contrato:** `FILIGRANAS_REQUISITOS_FASE_FINAL_v4.1.md` y `Filigranas-v4-mockup.html`
**Alcance:** solo lectura de código y ejecución de pruebas. No se modificó código de producto ni se creó una `.app`.
**Revisión 2 (2026-12-12):** CI de CA-01 pendiente, norma macOS de 48 pt prioritaria, autoría operativa sin trailers y PR #199..#202 fuera de la base.

Este documento contrasta la base indicada con las 78 filas del contrato: RF-01..RF-30, UX-31..UX-44, LAR-01..LAR-12, LAR-CA-01..LAR-CA-10 y CA-01..CA-12. El JSON adjunto contiene la misma información en formato máquina, con evidencia y resultado por fila.

---

## 1. Resumen ejecutivo

| Grupo | Filas | Verificado | Implementado | Parcial | No verificado | Lectura |
|---|---:|---:|---:|---:|---:|---|
| RF | 30 | 0 | 5 | 22 | 3 | **0/30 aceptados**; 27/30 filas con alguna implementación (5+22), sin ponderar; 3 pendientes de worker |
| UX | 14 | 0 | 6 | 7 | 1 | Identidad y composer sólidos; faltan Pulso, tercer tema y auditoría visual |
| LAR | 12 | 0 | 7 | 5 | 0 | Larry cubre estado/cambios/revisión/PR; faltan issues, trailers y release real |
| LAR-CA | 10 | 0 | 0 | 10 | 0 | **Sin implementación localizada de coautoría/procedencia**; gap concreto |
| CA | 12 | 0 | 3 | 7 | 2 | Comprobaciones locales de CA-01 correctas; CI pendiente; rendimiento y UX nativa sin medir |
| **Total** | **78** | **0** | **21** | **51** | **6** | Aceptación de filas: **0/78**; la aceptación RF queda en **0/30** |

> **Regla aplicada:** `verificado` exige una prueba repetible ejecutada que cubra el observable de aceptación. `implementado` y `parcial` solo indican presencia de implementación o evidencia local, **no** cobertura ni aceptación, y no se ponderan. Un desconocido nunca se convierte en aprobado.

### Progreso RF

- **RF aceptados: 0/30 (0 %).** Ninguna RF tiene en esta sesión la matriz completa de aceptación (app nativa, proveedor real, UI y N-V).
- **Presencia de implementación local: 27/30 filas** — 5 `implementado` + 22 `parcial`. Es una suma de filas, **no** cobertura de implementación ni porcentaje de desarrollo completado.
- **Pendientes de worker: 3/30 (10 %)** — RF-06 (#199), RF-12 (#200) y RF-17 (#201). Solo se cita su existencia; no se duplican sus pruebas.
- **Aceptación de filas: 0/78 (0 %).** Hay 72/78 filas (92,3 %) con alguna evidencia local, pero eso es presencia, no aceptación.
- La presencia de implementación **no es** progreso de aceptación. El denominador de aceptación sigue siendo 30 RF y 78 filas.

---

## 2. Método y comandos ejecutados

Se partió del worktree limpio en `sesion/v41-evidencia`, creado desde `origin/main` en `8026266`. No se usó `fix/lote-correcciones` ni se escribió en la carpeta principal.

| Comando | Resultado observado | Estado |
|---|---|---|
| `pnpm install --frozen-lockfile` | `Already up to date`; lockfile sin cambios; 56 ms | OK |
| `pnpm build` | `tsc --noEmit` + Vite en 1,92 s; aviso `INEFFECTIVE_DYNAMIC_IMPORT` de `@tauri-apps/api/event.js` | OK |
| `pnpm test` | **226 tests: 225 pass, 0 fail, 1 skipped**, 12,37 s | OK |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | **649 passed, 0 failed, 33 ignored**, 94,62 s | OK |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | `Finished dev profile` en 29,91 s, sin warnings | OK |

**Entorno:** macOS 27.2.1 (26B131), arm64, Node v26.14.0, pnpm 11.13.1, rustc/cargo 1.100.0.

**Skip frontend:** `tests/browserQaRuntime.test.ts:38`, condicionado a `FILIGRANAS_REAL_BROWSER_QA=1`.

**Ignorados Rust (33):** incluyen `acp::tests::real_opencode_turn`, pruebas de sandbox real de macOS, `agy` autenticado, `brain_canvas` con base real, `browser::qa_runtime::tests::real_public_https_browser`, bancos OA y pruebas de actualización que requieren release publicado/red. No se presentan como aprobadas.

**Logs:** `/private/var/folders/q2/k8wk_5c1239_hdng4l62hv080000gn/T/opencode/v41ev/` (`pnpm-test.log`, `pnpm-build.log`, `cargo-test.log`, `clippy.log`, `pnpm-install.log`).

---

## 3. Criterios de estado

- **`verificado`** — prueba repetible ejecutada que cubre el observable de aceptación de la fila.
- **`implementado`** — código existente y pruebas automatizadas en verde; falta la aceptación nativa o de proveedor.
- **`parcial`** — subconjunto comprobado con una carencia concreta: presentación divergente, recorrido sin cubrir o pieza ausente.
- **`no-verificado`** — no se reunió evidencia local suficiente. No significa que la función no exista.

---

## 4. RF-01..RF-30

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| RF-01 | implementado | `Home.tsx:48,64,136,169`; `homeKanban.ts`; PR #194 (`b36c3bd`) | `homeKanban` 5/5 | Falta aceptación visual con dos proyectos y estado en vivo |
| RF-02 | parcial | `Sidebar.tsx:46,99-105,126`; `workspace.rs:378`; `project_identity.rs:325` | `project_identity` 11/11 | Archivar proyecto sin acción visible; A/B/A no ejecutado |
| RF-03 | implementado | `Workspace.tsx:46,154`; `Composer.tsx:23`; `Desk.tsx:79`; `styles.css:150,224` | composer/drafts 22/22 | Falta recorrido nativo con streaming real |
| RF-04 | parcial | `providers.ts:2-6`; `providers.rs:17`; `acp.rs:524`; `tools.rs:45` | ACP 8/8; `real_opencode_turn` ignored | OpenCode no es proveedor de ejecución en la UI; compatibilidad real N/V; ACP asignado a Opus |
| RF-05 | implementado | `jev/asesor.rs`, `planner.rs`, `supervisor.rs`, `ledger.rs`; `Tools.tsx:943` | Jev 45/45 | Falta certificación operativa con encargo real |
| RF-06 | no-verificado | Ruta en `jev/asesor.rs`; `capabilities.rs:1670`; **PR #199** (`f6946a2`, CI pendiente) | No duplicadas | **Pendiente del worker/PR #199**; no integrada |
| RF-07 | parcial | `context_economy.rs:13,86,181`; `contexto.rs`; `capabilities.rs:1670` | contexto 4/4; capabilities 34/34 | `measure_context` ignored; no hay banco de ahorro |
| RF-08 | parcial | `chatPanels.ts:14,20,37`; `store.ts:604`; `real.ts:76` | `chatPanels` 10/10 | La UI v4 solo renderiza el panel activo; split no expuesto |
| RF-09 | parcial | `Flow.tsx:17,66`; `Workspace.tsx:26-29`; `Sidebar.tsx:140` | hilosEnvio 2/2; veracidad 10/10 | Árbol y grafo no fusionados; Flow es herramienta aparte |
| RF-10 | parcial | `Observar.tsx:23,69`; `Sidebar.tsx:166`; `Desk.tsx:102` | atención 3/3; triaje | No hay Pulso sobre Ajustes; Observar sigue como pantalla; Pulso asignado a Neon |
| RF-11 | parcial | `skills.rs:289,303,319`; `capabilities.rs` | skills/capabilities | Catálogo completo e import/export N/V |
| RF-12 | no-verificado | `Brain.tsx`; `brain*.rs`; **PR #200** (`cb1268b`, prueba Chromium con IPC controlado, CI pendiente) | No duplicadas | **Pendiente del worker/PR #200**; no integrada |
| RF-13 | parcial | `studio/design.rs:656`; `components.rs:21`; `Tools.tsx:46`; `Tools.tsx:42` | studio 2/2 | Aprobar/incorporar y artifact de Hilos sin ejecutar |
| RF-14 | parcial | `browser.rs:375`; `qa_runtime.rs:182,223`; `Tools.tsx:756` | browser 9/9; QA 1 skip | URL pública real y simuladores N/V |
| RF-15 | parcial | `services.rs:240,285`; `pty.rs`; **PR #202** (`1fa9837`, servicios Unix reales, no Quick Run) | services/pty; PR #202 | **Quick Run integral no localizado**; runtime de servicios en #202, no el recorrido completo |
| RF-16 | parcial | `pty.rs`; `Tools.tsx:837` | pty 4/4 | Kitty/Sixel/GPU/SSH real no verificados |
| RF-17 | no-verificado | `Simple.tsx`; `files.rs`; `editor-conflicto` 8; **PR #201** (`92ae4d5`, correcciones en curso) | No duplicadas | **Pendiente del worker/PR #201**; verde solo del SHA previo; no integrada |
| RF-18 | parcial | `delivery/larry.rs:328,389`; `pr.rs`; `Tools.tsx:629`; PR #195-#198 | Larry frontend 30/30; Rust 16/16 | **Sin coautoría/trailers**; commit `git commit -m`; autoría del equipo solo con la cuenta del usuario |
| RF-19 | parcial | `Tools.tsx:154,727`; `scripts/release/*.mjs` | publishing 13/13; release 12/12 | UI dice «release sin confirmar»; staging real N/V |
| RF-20 | parcial | `coolify.rs:879,1063,1732`; `cloudflare.rs`; `Conexiones.tsx` | coolify 23/23; cloudflare 13/13 | Vinculación/despliegue/reconciliación real N/V |
| RF-21 | parcial | `containers.rs:509,539,562`; `sandbox.rs`; `Tools.tsx:837` | containers 9/9; sandbox 25/25 | Crear/ejecutar/exportar con cleanup N/V |
| RF-22 | parcial | `remote_pairing.rs:346,370,462,477`; `remote_host.rs`; `remote_client.rs` | pairing/host 8/8; remote_tests 8 (varios ignored) | Mac–Windows real y Linux N/V |
| RF-23 | parcial | `Conexiones.tsx`; `Cuentas.tsx`; `integrations/secrets.rs` | secrets 2/2; http 6/6 | Login/caducidad/reconexión real N/V |
| RF-24 | implementado | `approval.rs:56,68`; `autoapprove.rs:647`; `writer_lease.rs`; `controlUi.test.ts` | approval 3/3; autoapprove 17/17; lease 6/6; controlUi 9/9 | Matriz de autonomía y Pulso/Hilos pendientes de presentación |
| RF-25 | parcial | `writer_lease.rs`; `work.rs:420-470`; `git_ops.rs`; `isolate.rs` | work 14/14; git_ops 6/6; lease 6/6 | Falta atribución por modelo y prueba nativa de dos agentes |
| RF-26 | parcial | `Home.tsx:126-132`; `jev/ledger.rs`; `sysmon.rs:74`; `Tools.tsx:928` | ledger 6/6; sysmon | Falta coste estimado vs medido y métricas por dueño/modelo |
| RF-27 | parcial | `Tools.tsx:912-996`; `store.ts:481,387`; `sessionConfig.ts`; `db.rs:498` | uiFoundation 6/6 | Sin prueba de precedencia global > proyecto > sesión |
| RF-28 | parcial | `db.rs:143,162,1173`; `store.ts:271`; `migracion_v8_tests.rs` | db/migración 25/25 | Export/import completo y perfil histórico real N/V |
| RF-29 | implementado | `paths.rs`; `approval.rs`; `autoapprove.rs:182`; `writer_lease.rs`; `secrets.rs`; `sandbox.rs` | paths 3/3; approval 3/3; autoapprove 17/17; lease 6/6; sandbox 25/25 | Logs sin tokens y reconciliación nativa pendientes |
| RF-30 | parcial | `tauri.conf.json`; `installers.yml`; `release.yml`; `updates.rs:73,228`; `sysmon.rs:74` | updates 3/3; workflows revisados | Linux/GPU, instalación y update A→B sin ejecutar |

---

## 5. UX-31..UX-44

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| UX-31 | no-verificado | Mockup en Desktop; sin capturas nativas | — | No se declara fidelidad visual |
| UX-32 | implementado | `styles.css:1-7,50-57`; `Desk.tsx:96` | uiFoundation 6/6; invariantes | Sin auditoría de píxeles |
| UX-33 | implementado | `styles.css:6,35,41,153,167,261-262` | Inspección CSS | Escala 14,5/15/16,5/34/44 y 680/620 presentes |
| UX-34 | parcial | `types.ts:7`; `real.ts:73`; `Sidebar.tsx:126`; `Tools.tsx:987` | Inspección CSS/UI | Solo Claro/Noche; **falta negro intenso** |
| UX-35 | parcial | `Sidebar.tsx:166`; `Desk.tsx:98-106`; `SessionBar.tsx:1` | Inspección UI | Sin Pulso; modelo en composer, no arriba a la izquierda; sin Quick Run |
| UX-36 | implementado | `Home.tsx:136,169`; `homeKanban.ts` | homeKanban 5/5 | Densidad visual no auditada |
| UX-37 | parcial | `styles.css:150,167,182`; `Workspace.tsx:147` | streamPaint; veracidad 10/10 | No se localiza razonamiento plegable del proveedor |
| UX-38 | implementado | `Composer.tsx:23,25,35,71,81,190,224` | composer/drafts 22/22 | Pegar/arrastrar y miniaturas no probados en nativo |
| UX-39 | parcial | `Desk.tsx:113,117,124`; `styles.css:108-116` | Inspección UI | **Modo «Ampliar» oculta el chat**, prohibido por UX-39 |
| UX-40 | implementado | `styles.css:256-262`; `Desk.tsx:106`; `store.ts:281` | uiFoundation 6/6 | Entrada/salida y permisos urgentes no probados en nativo |
| UX-41 | parcial | `Tools.tsx:629,756,837,912`; `Flow.tsx:17`; `Observar.tsx:23` | Inspección UI | Lenguaje común no auditado; Flow/Observar duplican superficies |
| UX-42 | parcial | `styles.css:79` (barra 52 px); `:760` (38 px); `:63` (30 px); `:139` (28 px); `semaforo-macos.md:5-7` (48 pt macOS); `window.rs:20` (16/23 pt) | Inspección CSS | Barra principal 52 px frente a referencia ajustable de 38 px; **norma macOS de 48 pt prioritaria**; falta auditoría por plataforma y resize |
| UX-43 | implementado | `Sidebar.tsx` Mark; `styles.css:72,97-100`; `veracidad.ts` | veracidad 10/10; atención 3/3 | Carga/vacío/incierto nativo pendiente |
| UX-44 | parcial | `styles.css:31,54,72`; `Tools.tsx:993`; `store.ts:13` | controlUi reduced-motion | Sin media query global; GPU/consumo no medidos |

---

## 6. LAR-01..LAR-12

| ID | Estado | Evidencia principal | Prueba observada | Límite o desviación |
|---|---|---|---|---|
| LAR-01 | implementado | `larryResumen.ts:12,32,57,93`; `Tools.tsx:152` | larry-resumen 10/10 | Repo real y estados desconectado/sin remoto N/V |
| LAR-02 | implementado | `larryCambios.ts:23,28`; `Tools.tsx:389`; PR #197 (`a70921d`) | larry-cambios 9/9 | Navegación al editor no probada en nativo |
| LAR-03 | implementado | `larryRevision.ts`; `Tools.tsx:389`; `git_ops.rs`; PR #198 (`8026266`) | larry-revision 4/4; git_ops 6/6 | Solo por archivo; fragmento no localizado |
| LAR-04 | implementado | `work.rs:420-470`; `git_idle`; `writer_lease.rs`; `isolate.rs` | work 14/14; lease 6/6 | Dos tareas reales en paralelo no ejecutadas |
| LAR-05 | parcial | `larry.rs:320,325,328,333`; `github.rs:60` | delivery::larry 6/6 | **Sin trailers ni modelos contribuyentes**; decisión operativa: commits del equipo solo con la cuenta del usuario |
| LAR-06 | implementado | `git_ops.rs`; `pr.rs`; `Tools.tsx:698,727` | git_ops 6/6; pr 10/10; entrega 7/7 | Stash/fetch/pull reales no ejecutados |
| LAR-07 | parcial | `autoapprove.rs:289,387`; sin API/UI de issues | autoapprove 17/17 | Solo `gh` permitido; sin integración de issues |
| LAR-08 | implementado | `pr.rs`; `Tools.tsx:152-202`; `larryResumen.ts:52,57` | pr 10/10; resumen 10/10 | No se abrió una PR real desde la app |
| LAR-09 | parcial | `larryResumen.ts:57`; `Tools.tsx:714`; `github.rs` | larry-resumen 10/10 | Sin logs ni reejecución autorizada |
| LAR-10 | parcial | `pr.rs` merge; `Tools.tsx:727`; `scripts/release/manifest.mjs` | pr 10/10; release 12/12 | UI «release sin confirmar»; merge/tag real N/V |
| LAR-11 | parcial | `github.rs:60`; `larry.rs:333`; `larryResumen.ts:52` | delivery 16/16; larry 23/23 | Cadena se corta antes de release/despliegue |
| LAR-12 | implementado | `larry.rs:328,384` | delivery::larry 6/6; larry-cambios 9/9 | Commit local sin llamada adicional; coautoría se contabiliza en LAR-CA |

---

## 7. LAR-CA-01..LAR-CA-10

**Resultado de conjunto:** no se localiza implementación de trailers `Co-authored-by`, mapa de identidades, vista previa de coautoría ni verificación post-commit de la política. El camino administrado de Larry crea el commit con `git commit -m` (`larry.rs:328`) y registra solo `oid`/`subject` (`larry.rs:333-335`, `github.rs:60`). Las 10 filas quedan en `parcial` porque existe el flujo de commit, pero falta la coautoría/procedencia exigida. Esto es un **gap de producto**, no una prueba de que la función no pueda existir.

> **Decisión operativa vigente (2026-12-12):** los commits del equipo usan solo la cuenta del usuario, sin `Co-authored-by`. Se anota como práctica actual del repositorio; no se infiere por ello que el contrato de producto Larry haya cambiado. Las filas LAR-CA siguen reflejando el requisito escrito y su carencia local.

| ID | Estado | Evidencia | Carencia concreta |
|---|---|---|---|
| LAR-CA-01 | parcial | `larry.rs:333-335`; `github.rs:60` | Sin proveedor/modelo efectivo, ejecución ni checkout asociados |
| LAR-CA-02 | parcial | `larry.rs:328`; búsqueda sin `Co-authored-by` | Sin trailer por modelo contribuyente |
| LAR-CA-03 | parcial | Sin mapa en delivery/UI/ajustes; `Tools.tsx:923` | Sin identidad configurable nombre/correo |
| LAR-CA-04 | parcial | `Tools.tsx:177`; `larry.rs:315-328` | Sin vista previa de coautoría ni deduplicación |
| LAR-CA-05 | parcial | `larry.rs:320-323` | Índice validado, pero sin calcular procedencia del conjunto staged |
| LAR-CA-06 | parcial | `larry.rs:328`; `autoapprove.rs:289` | Sin validación común ni hook gestionado de trailers |
| LAR-CA-07 | parcial | `larry.rs:328` | Sin manejo de amend/rebase/cherry-pick/squash ni preservación |
| LAR-CA-08 | parcial | `larry.rs:331-344` | Comprueba commit/archivos, no trailers ni política |
| LAR-CA-09 | parcial | `larry.rs:328`; `github.rs:60` | Sin marca manual/sin IA; no se inventa coautor |
| LAR-CA-10 | parcial | `github.rs:60`; `Tools.tsx:700` | Persistencia mínima; sin procedencia necesaria de modelos |

> No se atribuye a Jev/TypeSafe por seleccionar modelo, ni a un revisor que no contribuyó. No se inventan correos oficiales ni identidades de personas.

---

## 8. CA-01..CA-12

| ID | Estado | Evidencia | Prueba observada | Límite |
|---|---|---|---|---|
| CA-01 | parcial | Comandos del README; `ci.yml`; CI del SHA no consultada | install/build/test/cargo/clippy OK en local | **CI del SHA pendiente**; no se declara aceptación completa |
| CA-02 | implementado | `project_identity.rs:165,227`; `uiFoundation.test.ts:132`; `real.ts:188` | project_identity 11/11; uiFoundation 6/6 | A/B/A con tres splits nativos no ejecutado |
| CA-03 | parcial | `db.rs:1173,1186`; `migracion_v8_tests.rs`; `context_economy.rs:13` | db/migración 25/25 | Perfil histórico real y datos sin vista activa N/V |
| CA-04 | implementado | `approval.rs:56,68`; `controlUi.test.ts:104,204`; `next3Veracidad.test.ts:81`; `entrega.test.ts:38` | controlUi 9/9; veracidad 10/10; entrega 7/7 | Reconciliación con efecto externo real N/V |
| CA-05 | no-verificado | Sin app nativa ni capturas | — | Requiere mockup y ventana nativa lado a lado |
| CA-06 | parcial | `jev/asesor.rs`; `jev/ledger.rs`; `context_economy.rs`; `capabilities.rs:1670` | Jev 45/45; capabilities 34/34 | Encargos reales y banco de tokens no ejecutados |
| CA-07 | parcial | `work.rs`; `git_ops.rs`; `pr.rs`; `larry.rs:328` | work 14/14; git_ops 6/6; delivery 16/16 | Sin coautoría real; GitHub dentro de la app no validado |
| CA-08 | implementado | `paths.rs`; `approval.rs`; `autoapprove.rs`; `writer_lease.rs`; `secrets.rs`; `sandbox.rs` | 65/65 | Logs sin tokens/kill switch prolongado N/V |
| CA-09 | parcial | `coolify.rs`; `cloudflare.rs`; `qa_runtime.rs`; `studio/design.rs`; `publishing.test.ts` | coolify 23; cloudflare 13; browser 9; publishing 13 | Staging/remote/sandbox real N/V |
| CA-10 | no-verificado | `sysmon.rs:74` existe | — | Sin medición de binario/arranque/RAM/CPU |
| CA-11 | parcial | `installers.yml`; `release.yml`; `tauri.conf.json`; `updates.rs` | updates 3/3 | Instalación/update A→B, firma y hash N/V |
| CA-12 | parcial | Build emite `mock-CoQVo7mN.js` (2.044,64 kB); `mock.ts`; `Tools.tsx:42` | build OK | Chunk mock en `dist`; auditoría de retiradas incompleta |

---

## 9. Contraste con PR #194..#198

| PR | Título | Merge commit | Fusionado | Lectura |
|---|---|---|---|---|
| #194 | feat(inicio): Kanban global de sesiones reales | `b36c3bd2f8857c1c31d03591edcdde1783b7ef4a` | 2026-12-11 09:10Z | RF-01/UX-36 sobre datos reales |
| #195 | feat(larry): renombra la sección Entrega a Larry | `e6f14c5fc577cf566a8503877f3bb8a56ed2041a` | 2026-12-11 10:03Z | RF-18/UX-41: etiqueta Larry |
| #196 | feat(larry): resumen del repositorio y ramas de tarea | `7c979eda19b9034f384efd5fd1a21215c1f2b882` | 2026-12-11 10:55Z | LAR-01/LAR-04 |
| #197 | feat(larry): revisión separada del índice y árbol de trabajo | `a70921d73580e4c7ff0ac7857c4e9ba20a9066eb` | 2026-12-11 16:38Z | LAR-02: staged vs worktree |
| #198 | feat(larry): selección de archivos para preparar/retirar del índice | `8026266a245525735a9291bdc6c6935be668f342` | 2026-12-12 08:43Z | LAR-03 y base de esta hoja |

Los cinco PR están **MERGED** sobre `main`. La base es el merge de #198. En esta sesión no se fusionó nada. La entrega abrió la PR #203 con `gh` por CLI; el recorrido de GitHub dentro de la app no se validó.

### PR abiertas #199..#202 (no integradas en la base)

| PR | SHA cabeza | Ámbito | Estado | Lectura |
|---|---|---|---|---|
| #199 | `f6946a2` | RF-06 TypeSafe | OPEN; CI pendiente | Revisada; no integrada |
| #200 | `cb1268b` | RF-12 Brain | OPEN; CI pendiente | Prueba real del componente en Chromium con IPC controlado; no integrada |
| #201 | `92ae4d5` | RF-17 Editor | OPEN; CI pendiente | Correcciones adicionales en curso; verde solo del SHA previo; no integrada |
| #202 | `1fa9837` | RF-15 servicios | OPEN; CI pendiente | Valida servicios reales Unix, no Quick Run completo; no integrada |

Estas PR no forman parte de `main@8026266` y no cambian los estados de esta hoja. No se esperó su CI.

---

## 10. Desviaciones concretas encontradas

1. **Herramienta ampliada prohibida (UX-39).** `Desk.tsx:124` ofrece «Ampliar» y `Desk.tsx:113` oculta el workspace cuando `layout() === 'wide'`. v4 pide herramientas bajo demanda sin modo separado de herramienta ampliada.
2. **Pulso no está sobre Ajustes (RF-10/UX-35).** `Sidebar.tsx:166` deja Ajustes como último elemento; la atención vive en la campana (`Desk.tsx:102`) y en la pantalla Observar (`Observar.tsx:23`), que v4 quería retirar tras paridad.
3. **Demo ficticia en modo real (RF-10/RF-13/UX-43).** `Workspace.tsx:31-37` pinta un checklist PM fijo y «APTO · 1 nota baja · índice en permission_grants» siempre, aunque `real.ts:123` ya calcula un veredicto real. Es un fallback ficticio en modo real.
4. **Barra de 52 px y norma macOS de 48 pt (UX-42).** `styles.css:79` define `.top` a 52 px; `:760` tiene otro `.top` de 38 px. La referencia de 38 px es ajustable; en macOS prevalece la norma obligatoria del semáforo (`semaforo-macos.md:5-7`: 48 pt de cabecera, `trafficLightPosition` 16/16 y 23 pt entre centros; `window.rs:20`). No se declara incumplimiento sin separar plataformas; falta la auditoría por plataforma.
5. **Solo dos temas (UX-34).** `Tools.tsx:987` y `types.ts:3` ofrecen Claro y Noche; falta el tercer tema negro intenso.
6. **Quick Run inexistente (RF-15).** No se localiza `quick.run`, `quick_run`, `Quick Run` ni `quickrun`. Solo hay servicios (`services.rs:240,285`) y PTY.
7. **Sin coautoría ni trailers (RF-18, LAR-05, LAR-CA-01..10).** `larry.rs:328` ejecuta `git commit -m`; `github.rs:60` guarda proyecto/rama/oid/subject. No hay `Co-authored-by`, mapa de identidades, preview ni verificación. Decisión operativa vigente: los commits del equipo usan solo la cuenta del usuario, sin trailers; se anota sin inferir un cambio del contrato de producto.
8. **OpenCode no es proveedor de ejecución (RF-04).** `providers.ts:2-6` lista claude, codex y agy. OpenCode aparece como CLI/ACP/relevo (`tools.rs:45`, `handoff.rs:226`); el turno real está ignored.
9. **Release sin confirmar (RF-19/LAR-10).** `Tools.tsx:727` muestra tags y el estado «release sin confirmar»; no se vincula tag/release al SHA de forma visible.
10. **Chunk mock en el build (CA-12).** `pnpm build` emite `dist/assets/mock-CoQVo7mN.js` (2.044,64 kB); no se verificó que no se cargue en producción.
11. **Issues sin integración (LAR-07).** Solo se permite `gh` en la allowlist (`autoapprove.rs:289`); no hay UI/API de Larry para crear/actualizar/vincular issues.
12. **Hilos/Flow y Observar siguen separados (RF-09/RF-10).** El árbol vive en contexto/sidebar y Flow es una herramienta aparte; Observar sigue ruteado.
13. **Sin export/import completo (RF-28).** Hay backup de base (`db.rs:143`) y migraciones, pero no exportación/importación completa verificada.
14. **README desactualizado (contexto).** Menciona Dokploy y flujos anteriores; no es código de producto, pero contradice la sección de infraestructura.

---

## 11. Límites de esta verificación

- **No se abrió la app nativa** ni se compararon capturas con el mockup. Por eso UX-31 y CA-05 quedan `no-verificado`, y las filas visuales no se marcan `verificado`.
- **No se ejecutaron turnos autenticados** de Claude, Codex, OpenCode ni Antigravity. Los adaptadores se validaron por contrato y pruebas, no por operación real.
- **GitHub dentro de la app no validado**: no se creó, revisó ni fusionó una PR desde la UI, ni se consultaron checks de un SHA o se publicó una release desde el producto. Esta entrega sí creó la PR #203 usando `gh` por CLI.
- **PR #199..#202 abiertas y no integradas**: no forman parte de `main@8026266`; su CI estaba pendiente y no se esperó. Sus estados no se incorporan a esta base.
- **Norma macOS de 48 pt**: prevalece sobre la referencia visual ajustable de 38 px. La hoja no propone corregir a 38 como obligación ni declara incumplimiento sin separar plataformas.
- **No se usaron proveedores H4 reales**: sin Coolify/Cloudflare conectados, sin Docker, sin segundo dispositivo Remote, sin Tailscale/SSH.
- **33 pruebas Rust ignoradas** requieren sandbox real, `agy` con cuota, Chromium/HTTPS público, base real o release publicado. **1 prueba frontend omitida** requiere `FILIGRANAS_REAL_BROWSER_QA=1`.
- **Solo macOS arm64.** Windows, Linux y GPU no se probaron.
- **Sin mediciones de rendimiento** de binario, arranque, RAM, CPU o latencia.
- Los totales de pruebas ejecutadas no coinciden con el conteo bruto de atributos `#[test]` por `cfg` y pruebas parametrizadas; se reporta el resultado del ejecutor: **649 passed / 33 ignored** y **225 pass / 1 skip**.

---

## 12. Pendientes de los workers paralelos

| Fila | Estado en esta hoja | Motivo |
|---|---|---|
| RF-06 TypeSafe | `no-verificado` | PR #199 (`f6946a2`) revisada, CI pendiente, no integrada; no se duplican pruebas |
| RF-12 Brain | `no-verificado` | PR #200 (`cb1268b`) con prueba real del componente en Chromium e IPC controlado, CI pendiente, no integrada |
| RF-17 Editor | `no-verificado` | PR #201 (`92ae4d5`) con correcciones en curso; verde solo del SHA previo, CI pendiente, no integrada |

Solo se cita su existencia (`jev/asesor.rs`, `Brain.tsx`/`brain*.rs`, `Simple.tsx`/`files.rs`) y sus PR abiertas. No se declaran aceptados ni inexistentes. Tampoco se duplican encargos: Pulso RF-10 es de Neon, el runtime de servicios terminó en #202 y el ACP de OpenCode es de Opus.

---

## 13. Próximas tareas concretas

1. **Aceptación nativa RF-01/03/18/24** con dos proyectos, streaming real, commit/PR y aprobación; capturar evidencia y actualizar estados.
2. **RF-15 Quick Run**: completar el recorrido de un botón sobre el runtime de servicios ya validado en #202, con detección de puerto, preview, logs y envío de error.
3. **RF-10/UX-35**: seguir el encargo de Pulso asignado a Neon; trasladar el Pulso compacto sobre Ajustes, integrar solicitudes y retirar Observar tras paridad, sin duplicar el trabajo.
4. **RF-10/UX-43**: eliminar el checklist PM y el «APTO» fijos de `Workspace.tsx:31-37` en modo real; usar `real.ts:123`.
5. **LAR-CA-02..08**: mapa configurable de identidades, preview editable, trailers por conjunto staged, verificación post-commit y política común, sin reescribir el contrato por la decisión operativa actual.
6. **UX-34**: añadir el tema negro intenso y comprobar contraste/semántica.
7. **UX-42**: documentar la convivencia de la referencia de 38 px con la norma macOS de 48 pt; probar resize y densidades por plataforma, sin exigir 38 px como obligación.
8. **RF-08/RF-09**: exponer splits multichat en la UI v4 y fusionar la presentación Hilos/Flow sobre el mismo dominio.
9. **RF-27/RF-28**: pruebas de precedencia de ajustes y export/import completo con perfil histórico.
10. **CA-10/CA-05**: medir binario, arranque, RAM/CPU y latencia; comparar la app nativa con el mockup.
11. **CA-12**: auditar el chunk mock y las retiradas con consumidores/datos preservados.
12. **RF-19/LAR-10**: vincular release/tag al SHA y mostrar confirmación real en la UI.
13. **CA-01**: consultar la CI del SHA candidato y, si queda verde, elevar la fila solo con esa evidencia; mientras tanto permanece `parcial`.

---

## 14. Reproducción

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

La hoja máquina-legible con las 78 filas, evidencia y resultados está en [`estado-requisitos.json`](./estado-requisitos.json).

---

## 15. Coordinación y decisiones operativas

- **Base separada:** esta hoja contrasta solo `main@8026266`. Las PR #199 TypeSafe (`f6946a2`), #200 Brain (`cb1268b`), #201 Editor (`92ae4d5`) y #202 servicios (`1fa9837`) están abiertas, con CI pendiente y no integradas; no alteran los estados.
- **Semáforo macOS:** la norma obligatoria de 48 pt de cabecera, `trafficLightPosition` 16/16 y 23 pt entre centros prevalece sobre la referencia visual ajustable de 38 px. No se declara incumplimiento sin separar plataformas.
- **Autoría de commits:** decisión operativa vigente del usuario: los commits del equipo usan solo su cuenta, sin `Co-authored-by`. Se anota como práctica actual; no se reescribe por inferencia el contrato de producto Larry.
- **GitHub:** el recorrido de GitHub dentro de la app no se validó. Esta entrega creó la PR #203 con `gh` por CLI; no se fusionó ni se publicó una release.
- **Encargos ya asignados:** Pulso RF-10 a Neon; runtime de servicios terminado en #202; ACP de OpenCode a Opus. No se duplican.
- **Regla de conteo:** 0/30 RF aceptadas; 5/30 implementadas, 22/30 parciales y 3/30 pendientes. El 27/30 es presencia de implementación en filas, no cobertura ni porcentaje de desarrollo. Un desconocido no se convierte en aprobado.
