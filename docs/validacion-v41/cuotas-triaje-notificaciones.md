# Validación v4.1 — Cuotas, triaje, notificaciones y refresco en cola

- **Fecha:** 2026-12-13
- **Rama:** `BilalGates/v41-cuotas-triaje-rf26`
- **Base verificada:** `origin/main` @ `2313b0e` (descendiente verificado de `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`)
- **Requisitos cubiertos:** `RF-26`, `RF-23`, `RF-01`, `RF-10`, `CA-04`, `CA-08` (`Refs #172 #175 #170`)
- **Modelo y esfuerzo efectivos:** Gemini 4 Neon (Medium)
- **Alcance:** auditoría y blindaje de módulos puros TypeScript (`src/quotaSync.ts`, `src/next3/data/quota.ts`, `src/notificaciones.ts`, `src/sessionTriage.ts`, `src/next3/data/triage.ts`, `src/queuedRefresh.ts`) y pruebas deterministas en Node/TS sin red real, sin notificaciones del SO y sin Chromium.

---

## 1. Matriz auditada

| Módulo | Requisitos | Resultado de auditoría | Cambios aplicados |
|---|---|---|---|
| `src/quotaSync.ts` | RF-26, RF-23, CA-04, CA-08 | Defectos reales detectados en rojo y corregidos en verde | Validación estricta `0..100` (rechaza `NaN`, `Infinity`, `< 0`, `> 100`), marcado `stale: true` si falta `observedAt` en caché, normalización de proveedor y frontera segura para proveedores sin seguimiento (`opencode`), limpieza completa al cambiar `accountHash` en Codex, normalización de `quotaObservedAt` en ms, saneado de secretos/tokens en `lastError`/`blockedReason`/`reason` y guardas ante payloads nulos. |
| `src/next3/data/quota.ts` | RF-26, RF-23, CA-04, CA-08 | Defectos reales detectados en rojo y corregidos en verde | Lectura inicial de `localStorage.getItem(CLAUDE_QUOTA_STORAGE_KEY)` protegida con `try/catch` (degrada ante `SecurityError`) y guarda ante `detail` nulo o entorno sin `addEventListener` en `startQuota()`. |
| `src/notificaciones.ts` | RF-01, RF-10, CA-04 | Defectos reales detectados en rojo y corregidos en verde | Aislamiento estricto por `project` ID en `agruparAvisos` (cero mezcla A/B aunque coincida `proj` o esté vacío), saneado de límites fuera de viewport y valores no finitos en `acotarVentana`/`calcularPosicionPanel`, claves sin colisión en `claveAviso`, normalización de `at` no finito en `firmaAvisos`, rechazo de IDs en blanco en `destinoNavegacion` y guarda `Number.isFinite` en `etiquetaContador`. |
| `src/sessionTriage.ts` | RF-01, RF-10, CA-04 | Defectos reales detectados en rojo y corregidos en verde | `grupoFamilia` ignora grupos inválidos (`indexOf === -1`), `motivoArchivo` recorta `integrated`/`branch` en blanco y compara SHA sin distinguir mayúsculas, y `aplicarMotivo` rechaza IDs vacíos y sanea `ahora` no finito. |
| `src/next3/data/triage.ts` | RF-01, RF-10, CA-04 | Defectos reales detectados en rojo y corregidos en verde | Validación de registros planos en `load()` frente a JSON con tipos corruptos en `localStorage`, transición de `primera` a `false` tras la pasada inicial para que las sesiones terminadas después en segundo plano sí pidan atención, coalescencia de `save()` por microtask y extensiones `.ts` explícitas para compatibilidad directa con Node. |
| `src/queuedRefresh.ts` | CA-04 | Sin defectos encontrados | Sin cambios de código; verificada la coalescencia concurrente, orden último-gana, recuperación ante errores síncronos y asíncronos sin perder refrescos encolados, reentrancia y `stop()`. |

---

## 2. Defectos reales demostrados (rojo → verde)

En la ejecución inicial en rojo de `tests/cuotasTriajeNotificacionesRf26.test.ts` fallaron **10/12 pruebas** (las 2 de `queuedRefresh.ts` pasaron en la primera pasada):

1. **Porcentajes `> 100` aceptados como `100 %` (`src/quotaSync.ts`):** `parseClaudeCache`, `applyCodexRateLimits` y `applyClaudeRateLimit` recortaban valores `> 100` a `100` en lugar de descartarlos como lecturas corruptas.
2. **Caché sin `observedAt` presentada como fresca (`src/quotaSync.ts`):** `parseClaudeCache` rellenaba `observedAt` con `nowSec`, produciendo `stale: false` para lecturas de edad desconocida.
3. **Fuga de flags al cambiar `accountHash` en Codex (`src/quotaSync.ts`):** el cambio de cuenta en `applyCodexRateLimits` conservaba `hadExpired` y estado residual de la cuenta A en la cuenta B.
4. **Exposición de tokens/secretos en mensajes de error (`src/quotaSync.ts`):** `lastError`, `blockedReason` y `health.message` propagaban tokens (`Bearer`, `sk-ant-...`, `ghp_...`, `AIza...`, `api_key=...`) sin redacción.
5. **Frontera de proveedor sin seguimiento (`src/quotaSync.ts`):** consultar `'opencode'` en `summarize`/`getHealth`/`clearProvider` lanzaba `TypeError` al acceder a `this.states[provider]`; `quotaObservedAt` en milisegundos no expiraba tras `HEALTH_TTL_SEC`.
6. **Excepción no capturada en `localStorage.getItem` (`src/next3/data/quota.ts`):** un `SecurityError` al cargar el módulo rompía la inicialización en lugar de degradar a estado `unknown`.
7. **Fusión cruzada de proyectos en `agruparAvisos` (`src/notificaciones.ts`):** avisos con distinto `project` ID (`proj-A` vs `proj-B`) pero mismo nombre visible o nombre vacío se agrupaban juntos.
8. **Bordes numéricos, colisiones y entradas inválidas (`src/notificaciones.ts`):** `acotarVentana` devolvía límites invertidos si `winRect` caía fuera del viewport, `etiquetaContador(NaN)` devolvía `'NaN pendientes'`, `claveAviso` colisionaba con `'|'`, `firmaAvisos` emitía `'NaN'` y `destinoNavegacion` aceptaba IDs con solo espacios.
9. **Corrupción de prioridad y entradas en blanco (`src/sessionTriage.ts`):** `grupoFamilia` aceptaba índices `-1` como máxima prioridad; `motivoArchivo` archivaba por `integrated: '   '`; `aplicarMotivo` admitía `id: ''` y `NaN`.
10. **JSON con tipos corruptos y supresión permanente de atención en perfil nuevo (`src/next3/data/triage.ts`):** `load()` aceptaba cadenas/números en `archivo`/`restauradas`/`vistas` provocando `TypeError`, y `const primera = true` suprimía indefinidamente `'Terminada · sin revisar'` durante toda la primera ejecución.

Tras aplicar las correcciones mínimas conservando el 100 % de los exports y tipos públicos, las 12 pruebas nuevas y las 20 existentes pasaron **32/32 en verde**.

---

## 3. Verificación ejecutada

| Comando | Resultado | Conteo exacto |
|---|---|---|
| `pnpm install --frozen-lockfile` | OK (`Already up to date`, 19 ms) | — |
| `pnpm build` (`tsc --noEmit && vite build`) | OK (1,93 s, 0 errores TS) | — |
| `node --experimental-strip-types --test tests/cuotasTriajeNotificacionesRf26.test.ts tests/quotaSync.test.ts tests/notificaciones.test.ts tests/sessionTriage.test.ts tests/queuedRefresh.test.ts` | OK (118,5 ms) | **32 pasadas, 0 fallidas, 0 omitidas** |
| `pnpm test` | OK (28,8 s) | **306 pasadas, 0 fallidas, 1 omitida** |

- **Omitida preexistente (`SKIP`):** `tests/browserQaRuntime.test.ts` (`real Chromium: detect, correct and reverify a local application; capture glove and network errors`), prueba opt-in preexistente condicionada a `FILIGRANAS_REAL_BROWSER_QA=1`. No se añadieron skips nuevos ni se relajaron aserciones.
- **Nota de estabilidad:** en una ejecución paralela previa bajo carga, `tests/contextoReal.test.ts` registró un fallo transitorio de JSON incompleto en Chromium+Vite; ejecutado aislado pasó `7/7` y la re-ejecución completa de `pnpm test` cerró en `306 pass / 0 fail / 1 skip`.

---

## 4. Límites explícitos (N/V)

Quedan explícitamente **no verificados (N/V)** en este encargo:

1. **Notificaciones nativas reales del sistema operativo** (Centro de notificaciones de macOS / Windows / Linux y permisos nativos del SO).
2. **Endpoints y cuotas en vivo de proveedores reales** (Claude Code, Codex CLI, Antigravity ACP y OpenCode con credenciales y tráfico de red reales).
3. **Montaje e interacción visual en UI real** (`Pulso.tsx`, `Tools.tsx`, `Desk.tsx`, `Sidebar.tsx` y ventana nativa WKWebView/`.app`).
