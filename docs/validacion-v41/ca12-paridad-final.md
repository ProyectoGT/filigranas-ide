# Validación v4.1 · Paridad final de retiradas (CA-12)

- **Fecha:** 2026-12-15
- **Base:** `origin/main` @ `d0badb1d0cb39f2616eb634e626cba44a9357830`
- **Rama:** `sesion/v41-ca12-paridad-final`
- **Refs:** #172 #175 #170 (no se cierran issues, no se espera CI, no se hace merge)
- **Requisito:** CA-12 («Cada retirada tiene justificación, reemplazo o prueba de ausencia de consumidores, datos preservados y regresión cubierta. Mocks no alcanzan producción»).
- **Modelo efectivo:** `opencode/mimo-v2.6-flash-free` (OpenCode; el esfuerzo no está soportado según la CLI). Sin proveedor de pago.
- **Alcance:** exclusivamente `docs/validacion-v41/auditoria-retiradas-ca12.md` (actualización de evidencia), este documento, `tests/ca12ParidadFinal.test.ts` y `scripts/validacion-v41/ca12-paridad-final.mjs`. No se modifica código producto, ni tests existentes, ni README, ni otros documentos. No se compila Rust, no se crea ni reemplaza una `.app`, no se abre ningún perfil real.
- **Reproducción:** `node scripts/validacion-v41/ca12-paridad-final.mjs` (capa determinista), `--build` añade `pnpm build`, `--chromium` añade los montajes de Pulso, Observar, Tema y Splits.

## 1. Contraste: qué decía la auditoría y qué dice main real

La auditoría `auditoria-retiradas-ca12.md` se escribió sobre `c7d4b42` (2026-12-13). Entre esa base y `d0badb1` se fusionaron las tres retiradas que ella dejaba «en curso». Comprobación de ancestralidad con `git merge-base --is-ancestor <sha> d0badb1`:

| Retirada | Decisión en la auditoría (`c7d4b42`) | Estado en `d0badb1` | Ancestro verificado |
|---|---|---|---|
| Tema Codex → Negro intenso (UX-34) | «Retirada en curso (no fusionada)», rama `…ux34-tema-negro` @ `1f0ef29` | **Fusionada** en PR #222 (`1271800`), con correcciones posteriores `1295cb1` y `6d3139b` | `1271800` → `true` |
| Modo Ampliar → paneles libres (UX-39) | «Retirada en curso (no fusionada)», rama `…ux39-rf08-splits` @ `121c006` | **Fusionada** en PR #223 (`cd4acd8`) y PR #246 (`de0dbd3`, compositores por panel) | `cd4acd8` → `true`, `de0dbd3` → `true` |
| Observar (RF-10) | «Retirada pendiente de paridad; no se retira» | **Retirada** en PR #248 (`de079f0`): `94ed909` elimina `src/next3/views/Observar.tsx` trasladando la paridad a `Pulso` y `Ajustes > Jev` | `de079f0` → `true` |
| Núcleo simulado `src/mock.ts` (#208) | Aislado, conservado para desarrollo | **Igual**: barrera DEV intacta, sin chunks `mock-*.js` en `dist/` | re-verificado en este encargo |
| `demo.ts` / `DemoBackend` | Aislado sin importador de runtime, conservado | **Igual**: inventario `demo.ts ← backend.ts` único | re-verificado en este encargo |
| Dokploy (RF-20) | Legado conservado, sin proveedor activo | **Igual**: Coolify/Cloudflare vigentes, tablas y credenciales intactas | re-verificado en este encargo |

En `d0badb1` **no queda ninguna retirada «en curso»**. La auditoría actualizada refleja ese estado en §3, §4 y §5.

## 2. Matriz de condiciones CA-12

| Retirada | Justificación | Reemplazo o ausencia de consumidores | Datos preservados | Regresión cubierta | Condición |
|---|---|---|---|---|---|
| **Observar** (RF-10) | `retiro-observar-archivar-focus.md` (fusionado en `658cb81`) + RF-10 | Paridad en `Pulso` y `Ajustes > Jev` (§4); cero importadores de `ObservarReal`/`views/Observar` en `src/` | `modes.observar` heredado en memoria se resuelve a `ajustes`; sin claves `localStorage` con `observar`; tablas canónicas intactas | `observarRetiroFocusArchivarMontaje` (Chromium), `ca12Retiradas`, `ca12ParidadFinal`, `pulso` | **Cerrada** con límite nativo |
| **Tema Codex → Negro intenso** (UX-34) | Tres tarjetas en Ajustes, catálogo `THEMES`, ciclo en el lateral | Sin consumidores del interruptor en `Conexiones.tsx` ni comando en la paleta; `grep "Tema Codex" src/` solo da comentarios de CSS | Núcleo conserva `amoled` (`VALID_THEMES`); rescate `codex`/`negro` → `amoled`; `fn3.theme` heredado → `negro`; regla `[data-fil=codex]` de compatibilidad; borradores/calma intactos | `temaNegroIntenso` (Chromium, 4 recargas), `ca12ParidadFinal` | **Cerrada** con límite nativo |
| **Ampliar → paneles libres** (UX-39) | `splits-paneles.md` + PR #223/#246 | Sin `'wide'`, sin botón «Ampliar», sin ocultar la conversación; divisor `.tool-gutter` con `role="separator"` | `expanded` sin clave persistida; `fn3.sideW`/`sideOpen` y `filigranas.ui.v1` intactos; claves nuevas aditivas `filigranas.next3.chatSplits.v1` y `filigranas.next3.toolSplit.v1` | `chatPanels` (19), `splitsWorkspaceMontaje` (Chromium), `hilosFlow`, `ca12ParidadFinal` | **Cerrada** con límite WebKit |
| **Núcleo simulado** (#208) | Mensaje mínimo fuera de Tauri, sin estado ficticio | `src/mock.ts` solo desde `import()` DEV de `main.ts` | Preferencias `fn3.*`, `filigranas.ui.v1`, `filigranas.borradores` sin tocar | `mockProduccion`, `ca12Retiradas`, `ca12ParidadFinal` | **Cerrada** |
| **Dokploy → Coolify/Cloudflare** (RF-20) | Sin formulario ni comando Dokploy en la UI | `tests/next3Real.test.ts:65` prohíbe `dokploy` en superficies reales de Next | Tablas `dokploy_*`, valor `dokploy_delegated`, llavero `dokploy/…` y fixtures SQLite conservados sin reinterpretar | `next3Real`, pruebas Rust citadas (`db.rs`, `migracion_v8_tests.rs`) | **Cerrada** en conservación; cualquier limpieza futura requiere decisión y migración explícitas (DEC) |

**Abiertas:** las condiciones N/V de §7 (ventana nativa, Linux, proveedores externos, CI, exportación de perfiles, Rust) y las decisiones DEC-01..DEC-10 de la auditoría §8. CA-12 no se declara globalmente cerrado: se declaran cerradas las condiciones de estas cinco retiradas en esta base.

## 3. Consumidores, imports y rutas guardadas

| Comprobación | Comando / ubicación | Resultado en `d0badb1` |
|---|---|---|
| Importadores de `ObservarReal` o `views/Observar` | recorrido de `src/` en `tests/ca12Retiradas.test.ts` | `[]` |
| Referencias a «Observar» en `src/` | `grep -rn "Observar" src/` | Solo `Cuentas.tsx:503,506` (etiqueta del modo sombra) y comentario de `patches/after.css:25` |
| Comando de herramienta «Observar» | `Palette.tsx:10` (`Exclude<ToolId,'observar'>`) | ausente |
| Ruta heredada `'observar'` | `Desk.tsx:66,68` | resuelve a `'ajustes'`; verificado en Chromium (`app.openTool('observar')` → `.sheet-ajustes.shown`) |
| «Tema Codex» / `amoled` en producto | `grep -rn "Tema Codex\|amoled" src/next3/views/Conexiones.tsx`, `Palette.tsx` | sin coincidencias (solo comentarios de CSS en `styles.css:31` y `patches/after.css:165`) |
| Comandos de tema de la paleta | `Palette.tsx:26` | derivados de `THEMES` (Claro/Noche/Negro intenso) |
| `'wide'` y «Ampliar» | `grep "wide\|Ampliar" src/next3/views/Desk.tsx` | sin coincidencias |
| Claves persistidas de lo retirado | llamadas `setItem`/`getItem`/`pref`/`keep` con literal `observar`/`expanded`/`wide` en `src/` | `[]` (`tests/ca12ParidadFinal.test.ts`) |
| Claves `filigranas.next3.*` en `src/` | literales en `src/` | exactamente `chatSplits.v1` y `toolSplit.v1` (aditivas) |
| Preferencias del núcleo | `src/ui/store.ts:13` (`filigranas.ui.v1`), `VALID_THEMES` | conservadas; `amoled` sigue siendo un tema válido |
| Llamadas a la ruta retirada desde harness | `tests/next3_nativo_webview.ts:85` (`openTool('observar')`) | segura: Desk la resuelve a `ajustes` |

## 4. Paridad de Observar/atención (Equipo, Jev, Sesiones, Detener, Pausa)

Todas las filas tienen ubicación alternativa en `d0badb1`. Detalle de contratos y evidencia en `auditoria-retiradas-ca12.md` §3.3. Resumen ejecutado:

| Capacidad | Ubicación nueva | Prueba que la acredita | Resultado |
|---|---|---|---|
| **Equipo** (entorno, sandbox `sbx`, autonomía, proveedores, en marcha, zona EQUIPO) | `Ajustes > Jev` + `Pulso` | Chromium `observarRetiroFocusArchivarMontaje` (`[data-console-zone="equipo"]`); determinista `ca12ParidadFinal` «Equipo» (7 fuentes) | verde |
| **Jev** (modo, congelar, olvidar con doble confirmación, fijaciones, política, decisiones) | `Ajustes > Jev` | Chromium: `jev_orquestacion_fijar` con `sombra`, olvido en dos pasos, fijaciones; `ca12Retiradas` | verde |
| **Sesiones** (pausar, traspasar motor) | `Ajustes > Jev`, fila «Sesiones del proyecto» | `ca12ParidadFinal` «Sesiones»: UI → `appActions.pauseSession`/`handoffSession` → `sessions.pause`/`handoff` → IPC `session_pause`/`session_handoff`, con `EXECUTION_PROVIDERS` sin el motor actual | verde (laguna cerrada: ninguna suite anterior cubría esta cadena) |
| **Detener todo** | `Pulso` `[data-pulso-halt]` + `Ajustes > Jev` | Chromium: activar/reanudar con `appState.halt` real; `ca12Retiradas` en ambos archivos | verde |
| **Pausa global** | `Pulso` `[data-pulso-pause]` + `Ajustes > Jev` | `ca12Retiradas` + invariante sin pausa solo-UI de `controlUi.test.ts` | verde |
| **Aprobaciones y permisos** | `Ajustes > Jev` (Rechazar / Para la sesión / Permitir) + `Pulso` (navegación de solo lectura) + Control H4 | `ca12ParidadFinal` «Atención»: deduplicación por `requestId` en `src/app/store.ts:871`, desenlace por `requestId` y retirada al resolver; `pulso.test.ts` (permiso repetido no se duplica) | verde (laguna cerrada: la deduplicación no estaba ligada a los botones sustitutos) |
| **Enlaces y estado heredado** | `Desk` resuelve `'observar'` → `'ajustes'`; paleta y lateral sin la ruta | Chromium (`openTool('observar')`) + determinista (sin clave persistida) | verde |
| **Accesibilidad** | `role="region"`/`aria-label`, `aria-pressed`, `role="radiogroup"`, `role="separator"` | montaje Chromium + `quickRunCabecera` (semáforo macOS) | verde |

**No se retiró código en este encargo.** La retirada de Observar la ejecutó PR #248; aquí solo se contrasta que sus condiciones siguen cumplidas. Si alguna fila perdiera su ubicación, CA-12 volvería a parcial y no procedería retirada alguna.

## 5. Pruebas nuevas y laguna que cierran

`tests/ca12ParidadFinal.test.ts` (6 pruebas, determinista, sin Chromium) existe por una laguna acreditada: **las suites de montaje de estas retiradas se omiten sin Chromium** (`skip: !hasChromium()` en `observarRetiroFocusArchivarMontaje`, `temaNegroIntenso` y `splitsWorkspaceMontaje`; `pulso.test.ts` salta su montaje sin `dist/`). En un entorno sin Chromium la paridad quedaba sin acreditación. El archivo cubre:

1. **Sesiones:** cadena UI → acción → IPC de pausa y traspaso (ninguna suite existente la cubría).
2. **Atención:** desenlace por `requestId` en los botones de Ajustes + deduplicación en el almacén (no ligada antes a estos botones).
3. **Equipo:** las siete fuentes de datos de la fila Equipo (antes solo se acreditaba `buildConsoleEquipoZone`).
4. **Tema:** superficie vieja sin consumidores + `toThemeId`/`THEMES` (comportamiento puro) + datos `amoled`/`codex` conservados + regla `[data-fil=codex]`.
5. **Paneles:** sin `'wide'`/«Ampliar», divisor accesible, `expanded` normalizado, sin clave persistida de lo retirado y claves de splits aditivas.
6. **Regresión cubierta:** cada retirada conserva su suite y el runner `tests/*.test.ts` las recoge.

No repite las aserciones de DOM de `observarRetiroFocusArchivarMontaje`, `temaNegroIntenso`, `splitsWorkspaceMontaje` ni las de `ca12Retiradas` (consumidores, README, chunks mock); tampoco frasea este informe: todas las aserciones son sobre código, contratos o ejecución.

## 6. Comprobaciones ejecutadas

| Comando | Resultado | Detalle |
|---|---|---|
| `pnpm install --frozen-lockfile` | OK (exit 0) | Lockfile intacto |
| `pnpm build` | OK (exit 0) | `tsc --noEmit && vite build`; `dist/assets/` con 105 archivos y **0** `mock-*.js`/`mocks-*.js` |
| `node --experimental-strip-types --test tests/ca12ParidadFinal.test.ts` | OK | 6/6 |
| `node scripts/validacion-v41/ca12-paridad-final.mjs` | OK (exit 0) | Ancestralidad de #222/#223/#246/#248 en `HEAD` + batería determinista: **32/32** (`ca12ParidadFinal` 6, `ca12Retiradas` 7, `chatPanels` 19) |
| `node --experimental-strip-types --test --test-concurrency=1 tests/observarRetiroFocusArchivarMontaje.test.ts tests/temaNegroIntenso.test.ts tests/splitsWorkspaceMontaje.test.ts` | OK | **3/3** en Chromium headless (5,3 s), montajes de retiro, tema y splits en verde |
| `pnpm test` (suite completa, una sola ejecución) | OK (exit 0) | **479 pruebas: 478 pasan, 0 fallan, 1 omitida** en 28,6 s; la omitida es ajena (`browserQaRuntime`: «real Chromium: detect, correct and reverify…», opt-in `FILIGRANAS_REAL_BROWSER_QA=1`) |
| Rust / `.app` | No ejecutado | fuera de alcance de este encargo |

## 7. Límites N/V de esta entrega

- **N/V ventana nativa (WKWebView/macOS, WebView2/Windows):** toda la evidencia de estas retiradas es Chromium headless + capa determinista; no se abre la `.app` instalada ni se sustituye.
- **N/V Linux:** sin instalador en la matriz; no se declara paridad.
- **N/V proveedores externos:** no se conecta Coolify, Cloudflare, GitHub ni ninguna CLI; no se certifica despliegue, zona DNS ni credencial.
- **N/V CI:** esta rama no consulta ni espera checks; no se hace merge y no se cierran issues.
- **N/V Rust:** no se ejecuta `cargo`; la conservación Dokploy se cita de `db.rs`/`migracion_v8_tests.rs`.
- **N/V exportación/importación completa de perfiles:** sigue registrada como no disponible en `persistencia.md`.
- **N/V arrastre con trackpad en WebKit:** el divisor está verificado en Chromium y en teclado; no en WebKit nativo.
- **Sin retiros nuevos:** este encargo no retira código ni amplía su ámbito; si una condición de la matriz dejara de cumplirse, procede revertir la afirmación, no forzar la retirada.

## 8. Qué queda abierto

- **DEC-01..DEC-10** (auditoría §8): ninguna se resuelve aquí; siguen condicionando retiradas futuras.
- **Limpieza de `demo.ts`/`DemoBackend`:** candidata por no tener importador de runtime, pero exige demostrar antes que ninguna prueba o rama lo necesita.
- **Paridad en ventana nativa** de las tres retiradas y validación del arrastre en WebKit.
- **CI de la rama:** fuera de este encargo; no se espera ni se reporta como verde.
