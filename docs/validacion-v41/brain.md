# Validación v4.1 — Brain (RF-12 · subconjunto Brain de CA-02 / CA-03 / CA-04 / CA-08)

- **Fecha:** 2026-12-12
- **Base:** `origin/main` @ `8026266a245525735a9291bdc6c6935be668f342`
- **Rama:** `BilalGates/v41-brain` (PR #200)
- **Issues de referencia:** Refs #171 (correcciones), #172 (validación nativa pendiente)
- **Modelo y esfuerzo efectivos:** Gemini 4 Neon (Antigravity), esfuerzo Medium

## 1. Revalidación de `docs/recuperacion/REGISTRO.md` y alcance

- **FE-01 (lectura fallida del lienzo y A→B→A):** contrastado en `tests/brainCanvasCarga.test.ts` + `tests/brainCanvasCarga.harness.mjs` sobre `RealBackend`/`createApp` con Solid cliente. Lectura fallida, JSON inválido y error al volver a A producen cero escrituras y preservan el documento y posiciones; carga tardía de notas no borra ni duplica tarjetas.
- **FE-12 (nota provisional):** `confirmarNota` conserva la nota si falla el guardado y evita duplicación en reintento, pero `Brain.tsx` invocaba `setCards` sobre `pid()` vivo al completar la promesa (riesgo de retirar en el proyecto equivocado tras cambio A→B) y un snapshot stale al regresar A→B→A podía rehidratar la provisional ya confirmada junto a la nota guardada.
- **`src/designCanvasModel.ts`:** verificado como reexportación de compatibilidad de `src/studio/canvasModel.ts` (pertenece a Studio, no a Brain); no modificado.
- **Canvas único:** ya existe en `src/next3/views/Brain.tsx`; no se reconstruye.

## 2. Defectos demostrados y corrección mínima aplicada

1. **Decisiones de propuesta sin confirmación real (`Brain.tsx`, `backend.ts`, `real.ts`, `app/store.ts`):**
   - Antes: `accept()`, `remove()` y el botón «Aprobar y compartir» ejecutaban `void a.api.decideProposal?.(...)` sin esperar confirmación, mutaban tarjeta/aristas/nota y mostraban toast de éxito antes de IPC. Además, `FiligranasBackend.decideProposal` y `appActions.decideBrainInference` devolvían `Promise<void>` y absorbían errores de `safeIpc`, impidiendo distinguir fallo de éxito.
   - Después: contrato ampliado mínimamente (autorizado) para que `decideBrainInference` y `decideProposal` devuelvan `Promise<boolean>` propagando confirmación/fallo reales; `src/brainCanvasModel.ts` (`decidirPropuestaCanvas`) espera `true` explícito antes de aplicar mutaciones locales o anunciar éxito, bloquea dobles pulsaciones en vuelo y conserva propuesta/aristas/nota para reintento si falla.
2. **Aislamiento de contexto A→B y A→B→A con resultados tardíos y reconciliación de provisionales (subconjunto Brain de CA-02 / CA-03 / CA-08):**
   - Antes: `Brain.tsx` leía `pid()` vivo al completar promesas (`accept`, `remove`, `persist`, `ask`), `decideBrainInference`/`searchBrain` en `src/app/store.ts` no comprobaban la generación del contexto (solo `activeProject === project` en `searchBrain`, insuficiente ante A→B→A) y al volver A→B→A tras guardar una provisional durante el cambio de proyecto, un snapshot stale del backend podía reintroducir la provisional ya confirmada.
   - Después: `src/app/store.ts` reutiliza `projectLoadGuard.currentGeneration()` junto con `activeProject === project` en `decideBrainInference` y `searchBrain`. En `Brain.tsx`, `createBrainContextTracker` incrementa generación en cada cambio de proyecto (A→B→A), reinicia `link`/`editing`/`drag` al cambiar de proyecto y descarta mutaciones/toasts tardíos. `persistirNotaProvisional` captura el proyecto origen antes del `await`, registra la provisional confirmada y `provisionalesObsoletas` la depura si reaparece en un snapshot rehidratado al volver a A.
3. **Aristas propuestas por identidad (`acceptEdge`):**
   - Antes: `acceptEdge(i, ok)` mutaba o eliminaba por índice de array sobre `pid()` vivo.
   - Después: `aplicarDecisionArista` localiza la arista propuesta por identidad (`from`, `to`, `label`, `proposed`), evita corromper otra arista ante cambios de orden y deduplica si ya existe la arista confirmada equivalente.

## 3. Archivos modificados y creados

- `src/brainCanvasModel.ts` (nuevo): modelo puro de contexto por generación, decisiones de propuesta, decisiones de aristas, persistencia provisional por proyecto origen y depuración de provisionales ya confirmadas (`provisionalesObsoletas`).
- `src/next3/views/Brain.tsx`: conexión del modelo puro en `accept`, «Aprobar y compartir», `remove`, `acceptEdge`, `persist`, `ask`, guarda anti-reentrada en `archive` y efecto de depuración de provisionales obsoletas al rehidratar.
- `src/next3/data/backend.ts`: firma `decideProposal(...): Promise<boolean>`.
- `src/next3/data/real.ts`: validación `inf-<id>` y retorno `Promise<boolean>` en `RealBackend.decideProposal`.
- `src/app/store.ts`: retorno `Promise<boolean>` y guardia `projectLoadGuard.currentGeneration()` en `decideBrainInference` y `searchBrain`.
- `tests/brainDecisiones.test.ts` y `tests/brainDecisiones.harness.mjs` (nuevos): regresión unitaria del modelo y puente real Solid/`RealBackend`/`appActions`.
- `tests/brainUiMontaje.test.ts` (nuevo): montaje del componente real `Brain.tsx` en Chromium headless (Vite + `vite-plugin-solid` + `src-tauri/src/browser/runtime.mjs`) con IPC Tauri simulado y controlado.
- `docs/validacion-v41/brain.md` (este documento).

## 4. Comprobaciones ejecutadas y resultados

| Comando | Tipo | Resultado |
|---|---|---|
| `pnpm install --frozen-lockfile` | Dependencias congeladas | Correcto (`Already up to date`) |
| `pnpm build` (`tsc --noEmit && vite build`) | Compilación y tipos | Correcto (`✓ built in 1.76s`) |
| `node --experimental-strip-types --test tests/brainDecisiones.test.ts` | Pruebas unitarias + arnés real Solid/IPC simulado | 6/6 correctas (`0` fallos) |
| `node --experimental-strip-types --test tests/brainUiMontaje.test.ts` | Componente real `Brain.tsx` montado en Chromium headless con IPC simulado | 1/1 correcta (`0` fallos, ~1.4 s) |
| `pnpm test` (`tests/*.test.ts`) | Suite frontend completa | 233 totales: 232 correctas, 0 fallos, 1 omitida (Chromium QA opt-in) |

### Separación de cobertura y límites

- **Comprobado (contrato, puente real y componente `Brain.tsx` montado con IPC simulado):**
  - Botones reales «Aceptar», «Descartar» y «Aprobar y compartir» en `Brain.tsx`: fallo IPC conserva tarjeta y relación sin emitir toast `ok`; doble pulsación en vuelo no duplica llamadas; reintento confirma una sola vez (incluyendo `share: true`).
  - Cambio de proyecto `A→B` y `A→B→A` durante promesa en vuelo: el tracker de generación en `Brain.tsx` y `projectLoadGuard` en `appActions` descartan la respuesta tardía sin mutar la nueva visita ni emitir toasts obsoletos.
  - Guardado de provisional («Guardar») durante cambio de proyecto `A→B` y regreso `A→B→A` con snapshot stale del backend: el guardado queda en el proyecto origen sin tocar `B`, y al reconciliar al volver a `A` no se duplica la provisional ni se pierde la nota confirmada.
  - Identidad de aristas propuestas y lectura fallida / JSON inválido / A→B→A del lienzo (`brainCanvasCarga.test.ts`).
- **No comprobado aquí (pendiente en #172):** este recorrido usa IPC Tauri simulado en navegador headless y **no acredita ejecución nativa en ventana Tauri ni persistencia SQLite real ni reinicio de la aplicación**. No se ha modificado el checkout principal, perfiles reales ni la aplicación `.app` instalada.

## 5. Estado por requisito (acotado al ámbito Brain)

| Requisito | Estado en esta entrega | Observaciones |
|---|---|---|
| RF-12 | Satisfecho en capa frontend/contrato y montaje UI con IPC simulado; validación nativa/SQLite pendiente (#172) | Decisiones y persistencia del canvas único protegidas ante fallo asíncrono, error de lectura y cambio de proyecto. |
| CA-02 | Cubierto en el subconjunto Brain probado | Generación de contexto cubre A→B y A→B→A tanto en `Brain.tsx` montado como en `appActions`. |
| CA-03 | Cubierto únicamente en el subconjunto Brain probado (no certificación transversal) | Propuestas, aristas y notas provisionales de Brain no se pierden ni se duplican ante error IPC, lectura fallida o cambio A→B→A; no acredita otros módulos ni SQLite real. |
| CA-04 | Cubierto en el subconjunto Brain probado | Confirmación explícita (`Promise<boolean>`) antes de mutar o anunciar éxito; fallo distinguible y reintentable. |
| CA-08 | Cubierto únicamente en el subconjunto Brain probado (no certificación transversal) | Aislamiento estricto por proyecto/generación en decisiones y provisionales de Brain; sin modificación de perfiles reales, credenciales ni contratos ajenos. No sustituye pruebas transversales de seguridad. |
