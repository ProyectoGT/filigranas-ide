# Brain: auditoría del backend Rust (RF-12, CA-04, CA-08)

Refs #172 #175 #170. Base: `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`, 2026-12-13.
Alcance: `src-tauri/src/brain.rs`, `brain_canvas.rs`, `brain_graph.rs` y `brain_links.rs`. Fuera de alcance:
la interfaz (`src/`), `lib.rs`, `db.rs`, `workspace.rs` y el resto de módulos.

## Pruebas añadidas

`src-tauri/tests/brain_rf12/` tiene 12 pruebas deterministas, ninguna con `#[ignore]`. Cada una usa su propia
base SQLite (`db::open`) en un directorio temporal que se borra al terminar. No abren perfiles reales ni usan
la red. Los módulos se enlazan con `#[cfg(test)] #[path]`, sin tocar `lib.rs`:

- `mod.rs` es un submódulo de `brain` (enlazado desde `brain.rs`) y usa `brain_links` y `brain_canvas` a través de su API `pub(crate)`.
- `grafo.rs` es un submódulo de `brain_graph` (enlazado desde `brain_graph.rs`) porque `read` y `Filter` son privados.

`snapshot()` lee todas las filas de `brain_entries`, `brain_inferences`, `brain_links`, `brain_canvas` y
`brain_recall`. Las pruebas la usan para comprobar que un intento rechazado no escribe nada.

## Matriz auditada

| Área | Comprobación | Resultado | Prueba |
|---|---|---|---|
| CA-04 recuerdos | Desde B no se puede leer, buscar, recuperar, actualizar, mover a global, eliminar, ni vincular tareas o fuentes de A | Pasa | `ca04_matriz_de_aislamiento_de_recuerdos_entre_proyectos` |
| CA-04 relaciones | Desde B no se puede crear una relación con un recuerdo de A (en ningún sentido) ni borrar una relación de A; `list` y `superseded_by` quedan aislados | Pasa | ídem |
| CA-04 cambio de ámbito | Un recuerdo global que pasa a ser de A deja de estar en las relaciones de B | **Defecto D1, corregido** | `ca04_cambiar_un_global_a_proyecto_retira_las_relaciones_de_otros_proyectos` |
| CA-04 inferencias | Desde B no se puede leer, corregir, aprobar ni rechazar una inferencia pendiente de A, ni proponer una con una tarea de A; una pendiente no entra en el contexto | Pasa | `ca04_inferencias_pendientes_solo_se_corrigen_y_deciden_en_su_proyecto` |
| CA-04 lienzo | La disposición se guarda por proyecto; guardar en B no pisa la de A | Pasa | `ca04_lienzo_por_proyecto_sin_mezclar_ni_pisar` |
| CA-04 grafo | Con filtro B (todas las relaciones, solo recuerdos, búsqueda, `focus_id` de A, tipo): ningún nodo ni arista de A; un recuerdo de B con una tarea de A no genera arista entre proyectos; la vigencia «sustituido» depende de la relación del proyecto consultado | Pasa | `ca04_el_grafo_de_b_no_muestra_nodos_aristas_ni_vigencias_de_a` |
| Transiciones | Aprobar o rechazar una inferencia solo funciona una vez; una aprobación que falla (la tarea cambió de proyecto) no escribe nada; al reabrir la base se recupera la versión aprobada | Pasa | `rf12_transiciones_de_inferencia_son_unicas_y_atomicas` |
| Idempotencia | Versión optimista (obsoleta o ausente); olvidar o borrar una relación dos veces devuelve error; volver a guardar una relación no la duplica | Pasa | `rf12_versiones_optimistas_y_olvido_idempotente` |
| Cambio de ámbito rechazado | Una versión obsoleta o una tarea ajena: no se escribe nada y no se retira ninguna relación | Pasa | `ca04_un_cambio_de_ambito_rechazado_no_escribe_nada` |
| CA-08 FTS5 y SQL | Comillas, `*`, `NEAR`, `col:`, `-`, `^`, `{…}:`, NUL, inyección SQL y `kind` hostil: ni errores ni resultados de otro proyecto; búsquedas de más de 300 caracteres rechazadas, contando caracteres y no bytes; como mucho 24 términos | Pasa | `ca08_consultas_hostiles_no_rompen_fts_ni_escapan_del_proyecto`, `ca08_filtros_hostiles_del_grafo_no_rompen_la_consulta` |
| CA-08 límites | Título 160, cuerpo 1200, fuente 400 y nota 400 caracteres, comprobados en el borde con texto multibyte; título vacío o multilínea, tipo desconocido, vigencia fuera de rango, credencial y relación con un id inexistente: rechazados | Pasa | `ca08_limites_de_tamano_se_aplican_en_caracteres_en_el_borde` |
| CA-08 JSON | Lienzo vacío, `null`, truncado, `cards` que no es una lista, BOM, 5000 niveles de anidación o 1 byte por encima de 512 KiB: error, sin pánico y con el lienzo anterior intacto; exactamente 512 KiB se acepta. Una inferencia corrupta en disco: error al aprobarla o corregirla, sin escrituras | Pasa | `ca08_json_malformado_o_desmesurado_no_escribe_ni_entra_en_panico` |
| H1/B-05 locks | Uso de `state.db.lock()` en los comandos | Ver L1 | Revisión de código |

## Defecto D1 (rojo → verde)

**Qué pasaba.** `brain::save` permite editar un recuerdo global desde el proyecto A con `global: false`, y entonces
el recuerdo pasa a ser de A. Las relaciones que B había creado con ese recuerdo cuando era global se conservaban.
Como resultado:

- `brain_links::list(B)` seguía mostrando el id del recuerdo privado de A.
- `brain::superseded_by(B, …)` devolvía su título. Ese título llega al contexto de los agentes de B, tanto en
  `augment` (`sustituido_por`) como en `recall_for_composer`, y es una fuga de datos entre proyectos (CA-04).

La interfaz actual no ofrece ese cambio, pero el contrato IPC `brain_save` lo acepta.

**Rojo** (prueba nueva, antes de corregir):

```
panicked at src/../tests/brain_rf12/mod.rs:101:5:
assertion `left == right` failed: B no recibe el título privado de A
  left: Some((2, "Secreto operativo de A"))
 right: None
test result: FAILED. 10 passed; 2 failed
```

(El otro fallo de esa primera ejecución era un error de cálculo de la propia prueba: el relleno de 512 KiB medía
2 bytes menos. Se corrigió la prueba y el código no cambió.)

**Corrección** en `brain.rs` (`save`). Si la edición deja el recuerdo en un proyecto, en el mismo punto de guardado
(`SAVEPOINT`) se borran las relaciones de otros proyectos que apuntan a él. Si algo falla, se deshace todo. El paso
contrario, de proyecto a global, no retira nada. No cambia el esquema ni el contrato IPC.

**Verde:** `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib brain` → `37 passed; 0 failed; 1 ignored`.

## Limitación L1: lock durante la E/S de disco (H1/B-05), sin corregir

`brain_graph` y `brain_memory_links` mantienen `state.db.lock()` mientras llaman a `workspace::project_names`,
que a su vez ejecuta `workspace::load`. Esa función escanea la carpeta raíz de proyectos (`scan`) y registra
identidades. Además, `brain_graph` ejecuta después la consulta del grafo con el mismo lock. Los comandos de
escritura (`brain_save`, `brain_forget`, `brain_propose`, `brain_correct_inference`, `brain_decide_inference`,
`brain_link_save`, `brain_link_remove` y `brain_canvas_save`) mantienen el lock en `project_path`, que solo
canonicaliza la ruta y consulta metadatos de unos pocos directorios. Es E/S ligera, sin subprocesos ni red.

No hay subprocesos ni red con el lock tomado en los cuatro módulos. Para separar el escaneo del lock hay que
cambiar `workspace::load`/`project_names`, y `workspace.rs` está fuera de esta reserva. Queda pendiente para quien
sea responsable de `workspace.rs`. Este informe no lo verifica con medidas.

## Observaciones sin cambios

- Una inferencia cuyo JSON en disco está corrupto no se puede ni aprobar ni rechazar: rechazarla también lee el
  borrador. Así no se descarta en silencio, pero la pendiente queda bloqueada. Solo aparece si la base está dañada.
- `brain_inferences` devuelve error para toda la lista si una de las filas está corrupta. Ocurre en el mismo caso.
- Los recuerdos globales se pueden editar y olvidar desde cualquier proyecto. Es el diseño vigente: el ámbito
  global es común.

## Comandos y resultados (2026-12-13, macOS arm64)

| Comando | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib brain` | `37 passed; 0 failed; 1 ignored` (el ignorado es el ensayo anterior de `brain_canvas` sobre una copia real, no forma parte de esta suite) |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | `725 passed; 0 failed; 34 ignored` |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | sin avisos |
| `pnpm install --frozen-lockfile && pnpm build` | build correcta |

## Sin verificar (N/V)

- La interfaz nativa (WKWebView y el lienzo de Brain): no se abrió la aplicación.
- Los comandos Tauri con `AppHandle`/`State` (`brain_*`, envoltorios de `project_path` y `background_db_read`):
  se probaron las funciones que llaman, no el IPC.
- Perfiles reales de usuario y la migración sobre copias reales: el ensayo `brain_canvas::migra_una_copia_real…`
  sigue marcado `#[ignore]` y no se ejecutó.
- L1 (lock durante el escaneo de `workspace::load`): pendiente fuera de esta reserva.
