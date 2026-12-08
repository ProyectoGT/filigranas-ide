# H4.8 · Studio — Evidencias y estado

- **Rama:** `sesion/h4-studio` → `sesion/transformacion-h4`
- **Hallazgos cubiertos:** `HALL-143` (`OPS-15`), `HALL-158` (`SPEC-09`)
- **Decisiones y requisitos:** `ADR-T06`, `ST-01`, `ST-02`, `ST-03`, `T24`, `T25`, `T26`
- **Acuerdos de coordinación:** acordado con H4.7 y H4.10 mantener `studio::migrate_h4(&Connection)` como DDL puro aditivo/idempotente dentro de la transacción de esquema v8 y ejecutar `studio::extract_legacy_blobs(&conn, &data_dir)` fuera de la transacción, justo tras `db::open` en `lib.rs`.

## 1. Implementado

### Unificación del subsistema Studio (`HALL-158`)
- **Rust (`src-tauri/src/studio/`):**
  - `src-tauri/src/studio/mod.rs`: punto de entrada del subsistema unificado y `migrate_h4(&Connection)` (registrado con una única línea en `src-tauri/src/integrations/migrations.rs`).
  - `src-tauri/src/studio/design.rs`: movido y reutilizado desde `design.rs` (sin reescritura), adaptado al almacén SHA-256 en disco y con lectura compatible con estado mixto (filas aún con BLOB en SQLite y filas ya extraídas en disco).
  - `src-tauri/src/studio/components.rs`: movido desde `design_components.rs`.
  - `src-tauri/src/studio/artifacts.rs`: movido y ampliado desde `studio_artifacts.rs`.
  - `src-tauri/src/studio/store.rs`: almacén direccionado por contenido SHA-256 y extractor reanudable de BLOBs legados.
  - `src-tauri/src/studio/preview.rs`: política de preview aislada (T26) y sanitizador/guardia HTML y SVG.
  - Reexportación `pub(crate) use studio::{artifacts as studio_artifacts, design};` en `src-tauri/src/lib.rs` para conservar intactos `db.rs` y todos los nombres de comandos IPC existentes (`design_*`, `studio_artifact_*`).
- **TypeScript (`src/studio/`):**
  - `src/studio/canvasModel.ts`: movido y reutilizado desde `src/designCanvasModel.ts`.
  - `src/studio/preview.ts`: validador cliente `buildIsolatedIframeProps` que exige `verifiedSha256`, rechaza `allow-same-origin` y exige `default-src 'none'` + `connect-src 'none'`.
  - `src/studio/index.ts`: exportaciones unificadas de Studio.
  - `src/designCanvasModel.ts`: reexportación de compatibilidad hacia `./studio/canvasModel.ts`.
  - `src/ipc.ts` y `src/mock.ts`: añadidos agrupados para `studio_artifact_preview`, `studio_artifact_review` y `studio_artifact_send_feedback`.

### Almacenamiento SHA-256 en disco y migración sin pérdida (`HALL-143`, `ADR-T06`)
- Todo artefacto o captura nueva (`design_import`, `design_capture`, `design_reference_add`, `studio_artifact_publish`, capturas de revisión en `studio_artifact_send_feedback`) se persiste en `<data_dir>/artifacts/<sha256>` con:
  - permisos `0o600` en Unix (`0o700` en el directorio),
  - escritura en fichero temporal `.{sha256}.{uuid}.tmp` + `sync_all()` + `rename` atómico + sincronización del directorio padre en Unix,
  - relectura obligatoria desde disco y verificación de longitud y SHA-256 antes de confirmar,
  - BLOB vacío (`X''`, 0 bytes) en `design_shots.png` y `design_references.bytes`, garantizando **0 BLOBs > 64 KiB** en `filigranas.db`.
- `studio::extract_legacy_blobs(&conn, &data_dir)`:
  - Se ejecuta tras `db::open(&db_path)` en `src-tauri/src/lib.rs` (fuera de la transacción de esquema v8).
  - La copia previa `pre-v8-*.sqlite3` generada por `db::open` conserva todos los BLOBs íntegros para restauración directa a v7 (`main`).
  - Extrae fila por fila: si falla al escribir/sincronizar una fila, limpia el temporal y deja intacto el BLOB en SQLite; al reanudar continúa desde las filas pendientes; si ya está migrada es idempotente.

### Preview aislada y seguridad (`ST-02`, `T25`, `T26`)
- **T25 (integridad y aislamiento de workspace):**
  - `studio_artifact_preview`, `studio_artifact_review` y `studio_artifact_send_feedback` comprueban que el artefacto pertenece al workspace solicitado; rechazan artefactos de otro workspace.
  - `store::read_verified` comprueba que la ruta está dentro de `<data_dir>/artifacts` (o `studio-artifacts` legado), que el fichero existe en disco y que su SHA-256 coincide exactamente con el registrado. Rechaza fichero desaparecido y hash distinto.
  - Se rechazan artefactos inválidos (MIME no admitido, imagen corrupta o MIME distinto al contenido, PDF sin cabecera `%PDF-`, SVG sin `<svg>`). Formatos desconocidos devuelven `renderMode: "unsupported"` sin fingir preview.
- **T26 (preview aislada):**
  - SVG: `sandbox=""`, `default-src 'none'; connect-src 'none'`, eliminación de `<script>`, `<foreignObject>`, `<iframe>`, manejadores inline `on*` y esquemas `javascript:`, `vbscript:`, `file://`, `tauri://`, `ipc://`, `http://`, `https://`.
  - HTML interactivo: `sandbox="allow-scripts"` (nunca `allow-same-origin`, `allow-top-navigation`, `allow-popups` ni `allow-forms`), CSP `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none';`, retirada de `<meta http-equiv="Content-Security-Policy">`, `<base>`, `<iframe>`, `<object>`, `<embed>` y `<script src=...>`, más guardia en tiempo de ejecución que bloquea `__TAURI*__`, `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon` y `window.open` conservando interactividad DOM legítima.
  - Ninguna preview ejecuta instalaciones (`npm install` / `pnpm install`) ni arranca servidores implícitos.

### Ciclo de revisión con versiones y origen (`ST-01`, `ST-03`, `T24`)
- `studio_artifacts` incorpora `origin_kind`, `origin_ref`, `parent_artifact_id` (enlazado automáticamente a la versión anterior si no se indica), `status`, `review_state` (`draft | approved | changes_requested | discarded`) y `approved_at`.
- `studio_artifact_publish` admite tanto `contentUtf8` como `contentBase64` para publicar HTML interactivo, PNG/JPEG/WebP, PDF y Markdown/texto mediante el contrato real.
- `studio_artifact_send_feedback` registra comentario con región y captura PNG opcional en disco (`capture_sha256`) y devuelve la referencia estable `studio:<logical_key>@v<version>#<sha12>` junto con el origen (`workId`, `sessionId`, `runId`, `originKind`, `originRef`).

## 2. Probado automáticamente

Ejecutado localmente con `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_PROFILE_TEST_DEBUG=0`, `CARGO_INCREMENTAL=0`, `CARGO_BUILD_JOBS=2`:

| Suite / comando | Resultado | Detalle |
|---|---|---|
| `cargo test --manifest-path src-tauri/Cargo.toml --lib studio::` | **13 passed, 0 failed** (1 ignored) | `store` (roundtrip, hash distinto, desaparecido, extracción reanudable/idempotente, 0 BLOBs > 64 KiB), `preview` (T25/T26 SVG y HTML interactivo), `artifacts` (T24/T25/T26/ST-03), `design` (almacén en disco + compatibilidad) |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib db::` | **17 passed, 0 failed** | Incluidas `h4_v7_to_v8_is_backed_up_restorable_idempotent_and_atomic` y migraciones H0/H1/H3 |
| `node --experimental-strip-types --test tests/studio.test.ts` | **2 passed, 0 failed** | Compatibilidad `designCanvasModel` + guardias T26 cliente (`buildIsolatedIframeProps`) |
| `pnpm typecheck` (`tsc --noEmit`) | **OK (0 errores)** | Contrato IPC y `src/studio/*` |
| `pnpm build` (`tsc --noEmit && vite build`) | **OK (9,01 s)** | Bundle completo sin errores |

Nota sobre `pnpm test` completo en Windows: `tests/publishing.test.ts` falla en este host por ausencia de `python3` en PATH (no relacionado con Studio); las demás 175 pruebas TS + las 2 nuevas de `tests/studio.test.ts` pasan.

## 3. Comprobado en real

- **Interfaz Studio en vivo sobre `sesion/h4-studio`:** arrancado Vite en puerto aislado `1438` (fuera de `1420` y sin tocar datos reales del usuario) y abierto el panel **Workbench → Studio** (`LIENZO STUDIO`, selectores `1440×900`, `960×700`, `390×844`, lienzo interactivo de anotación y acción `Enviar brief al agente`). **Datos simulados:** en modo navegador sin backend Tauri se usa el núcleo simulado `src/mock.ts` (proyectos de demostración `bitacola`, `calaix`, etc.). Captura PNG guardada fuera de Git y adjuntada en la entrega final.
- **Prueba real ignorada de captura Chrome (`studio::design::tests::captures_real_local_page_at_the_requested_size`):** ejecutada en Windows; falló en el mini-servidor HTTP loopback de la propia prueba (`os error 10054`, reset de conexión en loopback de Windows). No se modificó esa prueba heredada.
- **Pendiente fuera de alcance de H4.8 (certificación H4.10 / H5):** validación end-to-end dentro de WebView2/WKWebView nativos y prueba de migración v7→v8 con base poblada de producción en `H4.10`. No se declara superado `G-H4` ni `G-OA3`.
