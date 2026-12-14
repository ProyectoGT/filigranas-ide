# Validación v4.1 · Panel UI editable de coautoría (`LAR-CA-01..10`)

- **Fecha:** 2026-12-14
- **Base:** `origin/main` @ `8e10366d8ceff81a602b447cc622d674d2c168b5` (incluye `#247`)
- **Rama:** `BilalGates/v41-coautoria-ui-lar-ca`
- **Refs:** #173 #175 #170 (sin cerrar issues)
- **Requisitos:** RF-18, LAR-CA-01..LAR-CA-10, DEC-05, CA-04, CA-07 y CA-08.
- **Modelo efectivo observado:** Gemini 4 Neon (esfuerzo medio / `gemini-4-neon`, `--effort medium`).
- **Archivos exclusivos creados:**
  - `src/next3/data/coautoria.ts`
  - `src/next3/ui/CoautoriaPanel.tsx`
  - `src/next3/ui/CoautoriaPanel.css`
  - `tests/coautoriaUiMontaje.test.ts`
  - `docs/validacion-v41/coautoria-ui-lar-ca.md`

> **Política operativa del repositorio:** los commits de este repositorio siguen usando exclusivamente `BilalGates <bidatechsolutions@gmail.com>` sin `Co-authored-by`. Este trabajo implementa la interfaz del requisito de producto de Larry para proyectos de usuarios.

## 1. Matriz `LAR-CA-01..10` (capa UI sobre contratos `#247`)

| ID | Estado en UI | Evidencia en código | Prueba |
|---|---|---|---|
| LAR-CA-01 | implementado (UI) | `CoautoriaPanel.tsx` y `coautoria.ts::summarizePreview` distinguen explícitamente `modelKnown === false` con insignia `Modelo desconocido` (`data-model-known="false"`) sin inventar versiones. | `coautoria data: clasificación…` y montaje Chromium (`preview_ok`) |
| LAR-CA-02 | implementado (UI) | `validateIdentityDraft` bloquea selectores (`jev`, `typesafe`, `type-safe`) antes de llamar a `saveIdentity`; la vista previa muestra cada coautor como `Nombre <correo>`. | `coautoria data: validación…` |
| LAR-CA-03 | implementado (UI); **DEC-05 abierto** | Tabla editable sobre `coauthorship.identities`, `saveIdentity` y `resetIdentities`. Señala explícitamente los marcadores `.invalid` (banner DEC-05 + insignia por fila), bloquea activarlos sin correo autorizado y nunca inventa direcciones reales. | Montaje Chromium (`identities_ok`) |
| LAR-CA-04 | implementado (UI autónoma; conexión a `Tools.tsx` pendiente tras `#248`) | Vista previa editable de asunto/cuerpo con lista de coautores atribuidos, mensaje resultante y aviso visible de `needsHumanConfirmation` con sus `reasons`. | Montaje Chromium (`preview_ok`) |
| LAR-CA-05 | implementado (UI) | La vista previa consulta exclusivamente `coauthorship.preview` (conjunto `staged`), muestra `staged` y `unattributed`, exige confirmación humana cuando el backend lo indica y ofrece control explícito `manualNoAi`. | Montaje Chromium (`preview_ok`) |
| LAR-CA-06 | implementado (UI local); CI/rama **N/V** | Instalación del hook `commit-msg` mediante `coauthorship.installHook(..., consent: true)` exige paso visible de confirmación previa (`hook-confirm-box`), nunca instala en silencio y refleja fielmente `installed`, `path` y `detail`. | Montaje Chromium (`verify_and_hook_ok`) |
| LAR-CA-07 | cubierto por contrato `#247` (UI muestra mensaje reconciliado del backend) | La vista previa muestra íntegro `preview.message` devuelto por el núcleo sin sobrescribir trailers previos. | Montaje Chromium (`preview_ok`) |
| LAR-CA-08 | implementado (UI) | Sección de verificación post-commit (`coauthorship.verifyCommit`) para `HEAD` o una revisión dada, mostrando `oid`, estado real (`conforme` / `manual` / `pendiente` / `incumple`), `mode`, `coauthors` e `issues`. | Montaje Chromium (`verify_and_hook_ok`) |
| LAR-CA-09 | implementado (UI) | Checkbox explícito `manualNoAi` que recarga `coauthorship.preview` con `manualNoAi: true`, muestra estado `Modo manual sin IA activo` y las razones cuando existe procedencia IA en stage. | Montaje Chromium (`preview_ok`) |
| LAR-CA-10 | cubierto por validación/backend | `CoautoriaPanel` no almacena ni inventa secretos ni rutas personales; `validateIdentityDraft` rechaza caracteres de control y formatos maliciosos en identidades; los errores IPC se muestran tal cual con botón `Reintentar`. | `coautoria data: validación…` y montaje Chromium |

## 2. Aislamiento `A → B → A` (`CA-04`) y temas (`Claro` / `Noche` / `Negro intenso`)

- Al cambiar la prop `project` (o `session`), `CoautoriaPanel` incrementa de inmediato las secuencias monotónicas `previewSeq`, `verifySeq` y `hookSeq`, limpia el estado del proyecto previo y descarta cualquier respuesta tardía de `preview`, `verifyCommit` o `installHook` perteneciente al proyecto anterior.
- Todos los estilos en `src/next3/ui/CoautoriaPanel.css` se acotan bajo `.coautoria-panel` y consumen exclusivamente los tokens existentes de `src/next3/styles.css` (`--bg`, `--paper`, `--raise`, `--ink`, `--ink2`, `--line`, `--tint`, `--acc`, `--warn`, `--warn-bg`, `--bad`, `--bad-bg`, `--ok`, `--ok-bg`), verificados con contraste WCAG AA (`>= 4.5`) en `[data-fil=claro]`, `[data-fil=noche]` y `[data-fil=negro]`.

## 3. Comandos ejecutados y conteos exactos

| Comando | Resultado exacto |
|---|---|
| `pnpm install --frozen-lockfile` | `Already up to date` (código 0) |
| `pnpm build` | `tsc --noEmit && vite build` correcto (`1368 modules transformed`, `built in 2.50s`, código 0) |
| `node --experimental-strip-types --test tests/coautoriaUiMontaje.test.ts` | **3 pasan, 0 fallan, 0 omitidas** (2 unitarias + 1 montaje real en Chromium headless) |
| `pnpm test` | **377 pruebas totales: 376 pasan, 0 fallan, 1 omitida** (skip opt-in preexistente: `real Chromium: detect, correct and reverify a local application; capture glove and network errors`; 0 skips nuevos) |

## 4. Límites honestos (N/V)

- **Integración en `src/next3/views/Tools.tsx` (N/V):** `CoautoriaPanel` queda listo como componente SolidJS autónomo; su montaje dentro de `Tools.tsx` queda pendiente para el encargo posterior tras la integración de `#248` (archivo fuera de la reserva exclusiva de esta rama).
- **Ejecución real de `git commit` e instalación de hook en disco (N/V en este encargo):** el montaje en Chromium verifica el componente contra IPC Tauri controlado; la ejecución real sobre repositorios Git y SQLite fue validada en `#247` (`src-tauri/tests/coautoria_lar_ca/casos.rs`).
- **DEC-05 abierta:** los correos reales de modelos y la convención opcional de trailer para commits manuales siguen pendientes de decisión del usuario; la UI respeta los marcadores `.invalid` sin rellenar correos inventados.
- **CI y protección de rama para trailers (`LAR-CA-06`):** fuera de alcance de este panel local.
