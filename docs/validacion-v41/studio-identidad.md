# Validación v4.1 — Identidad y veracidad en Studio (RF-13, CA-02, CA-04, CA-12, UX-43)

- **Referencias:** RF-13, CA-02, CA-04, CA-12, UX-43 · Refs #171 #172
- **Base:** `origin/main` @ `f90e25ce5a1c1ca7459f9559dfe4f6846d7e19a8`
- **Estado del requisito RF-13:** **Parcial (incremento de identidad y veracidad implementado y verificado)**. Se cierran los fallos reproducidos de aislamiento de borradores/regiones/viewport, validación de sesión destino, ausencia de URL sin demo y veracidad de la lista de versiones en el Studio existente; la comparación de versiones y el flujo completo de aprobación de producto quedan fuera de este encargo.

## Alcance implementado

| Archivo | Propósito |
| --- | --- |
| `src/next3/data/studioIdentidad.ts` | Helper puro y mapa de borradores por dueño compuesto `(projectId, artifactId)`: `readStudioDraft`, `writeStudioDraft`, `clearStudioDraftContent`, `rememberStudioArtifact`, `normalizeScreenUrl`, `resolveStudioTarget`, `formatStudioBrief` y `describeStudioVersions`. Sin nuevo store de proyecto ni ejecución. |
| `src/next3/views/Tools.tsx` | Cambios acotados exclusivamente a `ScreenSinUrl`, `Studio` y `StudioView`: aislamiento de borrador/región/viewport por `(projectId, artifactId)`, recordatorio del artifact seleccionado por proyecto, validación de destino coherente antes de insertar, explicación explícita cuando falta destino o es ajeno, normalización de URL vacía/espacios sin demo, distinción de carga/error/vacío en `Studio`, y lista de versiones sin falsa aprobación. |
| `tests/studioIdentidad.test.ts` | Pruebas unitarias de `studioIdentidad.ts` + ejecución de la prueba de componente real en Chromium. |
| `tests/studioIdentidadBrowser.mjs` | Prueba del componente real compilado (`Studio` / `StudioView` / `ScreenSinUrl` en `dist/`) en Chromium headless vía CDP con IPC Tauri controlado y dos proyectos (`/repo/alfa` y `/repo/beta`) con múltiples artifacts. |

## Fallos reproducidos cerrados y criterios comprobados

1. **Aislamiento por dueño `(proyecto, artifact)` en cambio de artifact y `A → B → A` (CA-02, RF-13):**
   - Antes: `vp`, `region` y `brief` eran señales locales de `StudioView`, por lo que cambiar de artifact mezclaba región/texto y cambiar de proyecto (`studioScreens = []`) desmontaba `StudioView` destruyendo el borrador silenciosamente.
   - Ahora: el borrador (`text`, `region`, `vp`) se conserva indexado por `(projectId, artifactId)` — incluso con colisión deliberada de `id: 1` entre `/repo/alfa` y `/repo/beta` — y sobrevive al ciclo `A → B → A` sin mezclar ni destruir borradores. La referencia enviada incluye explícitamente proyecto, viewport, artifact y región (`[Studio <proyecto> · <vp> · <artifact> · región ...]: <texto>`).
2. **Validación de sesión destino y contexto coherente (CA-02, CA-04):**
   - Antes: `sendBrief` solo comprobaba `if (!sid)` sobre `a.api.activeSession?.()`, sin verificar si la sesión pertenecía al proyecto del artifact ni si el contexto estaba coherente, y fallaba en cambios de proyecto cuando `restoreChatLayout` dejaba `chatLayout.root.session = null` aunque el proyecto tuviera sesión abierta.
   - Ahora: `resolveStudioTarget` exige contexto coherente y sesión existente perteneciente al mismo `projectId`. Ante destino ausente (`missing`), ajeno (`foreign`, p. ej. fallo de `session_list` al cambiar a Beta manteniendo la sesión de Alfa en `chatLayout`) o carga incoherente (`incoherent`), realiza **cero inserciones**, conserva intactos borrador y región, y muestra explicación semántica (`role="status"` + toast).
3. **Ausencia de URL en modo real sin demo (RF-13, CA-12):**
   - URL vacía (`""`) o de solo espacios (`"   "`) se normaliza con `normalizeScreenUrl` y mantiene `<ScreenSinUrl>` sin renderizar `<iframe>` ni componentes demo (`Mock` / `.cmp-layer`), impidiendo además trazar regiones sobre una pantalla sin vista previa.
4. **Veracidad en lista de versiones (CA-04, UX-43):**
   - Antes: `Tools.tsx` marcaba siempre la última revisión con `.dot.approved` y las anteriores con `.dot.verified` solo por su índice.
   - Ahora: en modo real, `describeStudioVersions` nunca declara aprobada ni verificada una revisión por posición; muestra indicador neutro y texto independiente del color (`sin aprobación` cuando `approved === null`, `aprobación desconocida` cuando `DesignScreen.approved` solo referencia un `shot` sin respaldo por revisión, y `aprobada` únicamente ante respaldo explícito por revisión).
5. **Norma macOS 48pt y contratos de solo lectura:**
   - No se modificaron `src/next3/data/real.ts`, `src/next3/data/backend.ts`, `src/next3/types.ts`, `src/app/store.ts`, `src/next3/data/inserts.ts`, `src/next3/store.ts`, el resto de `Tools.tsx` (Larry/Browser/Contenedores/Ajustes) ni la cabecera/semáforo macOS.

## Límites y trabajo pendiente

- **Contrato `DesignScreen.approved`:** el esquema actual (`design_screens.approved`) almacena el ID de un `design_shots` aprobado a nivel de pantalla, no la relación por revisión `r1..rN`. Sin ampliar backend ni contratos en este encargo, Studio representa esas revisiones como `aprobación desconocida` (o `sin aprobación` si `approved === null`).
- **Fuera de alcance:** comparación interactiva de versiones, flujo de aprobación de producto y nuevos endpoints de backend no forman parte de este encargo.
- **Verificación nativa `.app`:** se valida compilación (`pnpm build`), pruebas Node y prueba de componente real en Chromium con IPC controlado; no se crea ni reemplaza la aplicación `.app` instalada.
