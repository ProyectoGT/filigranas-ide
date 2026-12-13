# Studio backend: auditoría RF-13 / CA-04 / CA-08

Refs #172 #175 #170. Base: `origin/main` @ `c7d4b42`. Fecha: 2026-12-13.

Alcance: backend Rust de `src-tauri/src/studio/` (`mod.rs`, `store.rs`, `design.rs`, `artifacts.rs`, `preview.rs`, `components.rs`). Las pruebas están en `src-tauri/tests/studio_rf13/mod.rs`, enlazadas desde `studio/mod.rs` con `#[cfg(test)] #[path]`, así que `lib.rs` no cambia. Cada caso crea su SQLite (`filigranas.db`) y su almacén en un directorio temporal propio y lo borra al terminar. Ningún caso usa perfiles reales ni red.

El encargo usa `CA-04` para el aislamiento A/B por proyecto. En el contrato v4.1, `CA-04` es «Operaciones reales: confirmar solo después del efecto, sin estados parciales». Esta auditoría cubre las dos lecturas: el aislamiento A/B (también exigido por `CA-08`) y la atomicidad.

## Matriz auditada

| Superficie | Comprobación | Resultado | Prueba |
|---|---|---|---|
| `studio_artifacts`: listar, previsualizar, revisar, enviar feedback y publicar con padre | IDs de B usados con el proyecto A | Rechazado; el estado de A y B no cambia | `artifacts_of_b_cannot_be_read_reviewed_commented_or_parented_from_a` |
| `studio_artifact_comments` | Añadir o listar comentarios de un artefacto de B desde A | **Defecto D3** (corregido de forma compatible; queda trabajo, ver abajo) | ídem |
| Versionado | La misma `logical_key` en A y B | Versiones independientes (v1 y v1) y sin padre cruzado | ídem |
| Almacén CAS `artifacts/<sha256>` | Mismo contenido en A y B; blob manipulado; republicación | Un solo blob; se rechaza en ambos por SHA-256 y se repara al republicar | `identical_content_in_a_and_b_…` |
| `blob_path` registrado | Ruta absoluta fuera del almacén o `artifacts/../x` con hash correcto | Rechazado («fuera del almacén») | `recorded_blob_paths_outside_the_store_…` |
| `sha256` registrado | Vacío, corto, `../..`, no hexadecimal o en mayúsculas | Error sin pánico; `send_feedback` no llega a recortar `[..12]` | `corrupted_hash_column_fails_closed_…` |
| Publicación | Clave vacía, con caracteres de control o de más de 128; MIME prohibido; contenido vacío; PNG/PDF/SVG falsos; MIME que no coincide; UTF-8 o base64 inválidos; más de 10 MiB | Rechazado sin escribir blobs ni filas | `publish_validates_key_mime_…` |
| Clave lógica con `../` y `\` | Puede influir en la ruta | No influye: la ruta depende solo del SHA-256 | ídem |
| `region_json` de comentarios y feedback | JSON inválido, no objeto o mayor de 4 KiB | **Defecto D2** (corregido) | `comment_region_must_be_a_bounded_json_object` |
| Captura del feedback | No PNG, más de 10 MiB, PNG válido | Rechazado, rechazado, aceptado con hash estable | `feedback_capture_must_be_png_and_bounded` |
| Revisión de artefacto | Nota rechazada (más de 4000) o estado inválido | **Defecto D1** (corregido) | `rejected_review_note_does_not_leave_…` |
| `design_screens`, `design_shots`, `design_references`, `design_component_maps` | Pantalla, captura, referencia o componentes de B usados desde A o desde una pantalla de A; revisar o descartar | Rechazado; las tablas no cambian | `design_resources_of_b_are_unreachable_…` |
| Blobs de diseño | Ruta fuera del almacén, blob ausente, fila sin hash ni bytes, mapa de componentes con JSON roto | Error explícito; no cae en una lista vacía ni en un BLOB vacío | `design_blobs_missing_corrupt_…` |
| Entradas de diseño | Nombre vacío, con control o de más de 255; base64 o imagen inválidos; más de 2 MiB; séptima referencia; inline de más de 64 KiB sin almacén; nota de más de 1000 | Rechazado; un nombre con `../` es solo metadato | `design_inputs_respect_formats_and_limits` |
| `preview.rs` | CSP, sandbox, retirada de script, `foreignObject` y `on*`, esquemas | Revisión de código: sin pánicos por cortes UTF-8 (los índices caen en ASCII) | Pruebas propias de `preview.rs` y `artifacts.rs` |

## Defectos corregidos (rojo a verde)

Primera ejecución, con las pruebas nuevas sobre el código de `main`:

```
test studio::studio_rf13::comment_region_must_be_a_bounded_json_object ... FAILED
test studio::studio_rf13::rejected_review_note_does_not_leave_the_review_state_changed ... FAILED
  left:  …Text("approved")|Integer(1797135898)
  right: …Text("draft")|Null
test result: FAILED. 22 passed; 2 failed; 1 ignored
```

Después de corregirlo: `test result: ok. 24 passed; 0 failed; 1 ignored`.

- **D1. La revisión no era atómica (`artifacts::review_artifact`).** Primero escribía `review_state = 'approved'` y después insertaba la nota. Si la nota se rechazaba (más de 4000 bytes), el comando devolvía error, pero el artefacto ya quedaba aprobado: un estado parcial silencioso. Corrección: el cambio de estado, la nota y la relectura van en una sola transacción.
- **D2. `region_json` no se validaba (`add_comment_full` y `send_feedback`).** Se guardaba cualquier texto, de cualquier tamaño, como región: JSON inválido o cadenas enormes. Corrección: `validate_region` exige un objeto JSON de 4 KiB como máximo. En `send_feedback` se valida antes de escribir la captura en disco.
- **D3. Los comentarios no comprobaban el proyecto (`studio_artifact_comment_add` y `studio_artifact_comment_list`).** Los dos comandos aceptan cualquier `artifact_id` sin proyecto, así que se pueden leer o escribir comentarios de artefactos de otro proyecto. Corrección compatible: `add_comment` y `list_comments` reciben `Option<&str>` con el proyecto resuelto, y los comandos aceptan `project` opcional. Si llega, se resuelve con `workspace::project_path` y se exige. **Sin cerrar:** `src/ipc.ts` todavía no envía `project`, y en este encargo no se podía tocar `src/`. Mientras no lo envíe, la llamada sin proyecto conserva el comportamiento anterior. Ningún componente de la interfaz usa hoy estas llamadas: solo se exportan en `ipc.ts` y `mock.ts`. Esto no tuvo una prueba roja de comportamiento: el fallo estaba en la firma del comando, que no recibía proyecto. La prueba verde comprueba el rechazo con el proyecto A.

Cambios auxiliares: siete helpers puros de `design.rs` pasan a `pub(super)` para poder probarlos desde el submódulo, sin cambiar su comportamiento.

## Hallazgos pendientes (sin corregir)

Ninguno se corrigió porque no hay una prueba roja determinista posible sin `AppHandle`:

- **H1/B-05. Se mantiene `state.db.lock()` durante E/S de disco.** Pasa en `studio_artifact_publish` (escritura de hasta 10 MiB con `sync_all`), `studio_artifact_preview` y `studio_artifact_send_feedback` (lectura y hash del blob, y escritura de la captura), `design_reference_add`, `design_import` y `design_capture` (`save_image` → `write_verified` dentro de la transacción). Los subprocesos (Chrome, Claude) y `design_references` / `design_image` ya liberan el bloqueo antes de su trabajo pesado. Propuesta: resolver el proyecto con el bloqueo, soltarlo, escribir el blob y volver a tomarlo para insertar. Como el almacén se direcciona por contenido, un blob huérfano no hace daño.
- `design_shots`, `design_components`, `design_reference_*`, `design_review` y `design_send` llaman a `read_screen` con el `project` tal cual llega, sin `project_path`. Fallan de forma segura con un alias, pero no siguen el mismo criterio que `design_list` y `design_save`.
- No hay recolección de blobs huérfanos en `artifacts/` al borrar referencias o al fallar la inserción tras escribir el blob. Como el contenido se comparte entre proyectos, borrar un blob por fila sería peligroso; hace falta un recolector por recuento de referencias.
- `read_verified` comprueba que el directorio padre está en el almacén, pero sigue enlaces simbólicos del propio fichero. Para explotarlo hace falta escribir en la carpeta de datos del perfil.

## Comandos ejecutados

| Comando | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib studio::` | 24 superadas, 0 fallidas y 1 ignorada (la prueba de Chrome real que ya existía en `design.rs`) |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | 724 superadas, 0 fallidas y 34 ignoradas (ya lo estaban) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Sin avisos |
| `pnpm install --frozen-lockfile && pnpm build` | Correcto |
| `cargo clean --manifest-path src-tauri/Cargo.toml` | Ejecutado antes de la entrega |

## Límites (N/V)

- No verificado: el renderizado nativo de previews en WKWebView y WebView2 (CSP, `sandbox` y guardia en ejecución), que solo se comprobó como cadenas.
- No verificado: capturas reales con Chrome o del sistema y la extracción de componentes por CDP. Su prueba está `#[ignore]` porque necesita Chrome y loopback.
- No verificado: los comandos Tauri con `AppHandle`/`State`, incluidos la resolución de `app_data_dir`, `project_path` y la retención del bloqueo. Se probaron las funciones puras a las que delegan.
- No verificado: la interfaz `Tools.tsx` y el uso de `project` en `ipc.ts` (D3).
