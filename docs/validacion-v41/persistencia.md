# Validación v4.1: persistencia (RF-28 · CA-03)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `832adfd81b007d5d506e4c94aa8751f04eab7b31`
- **Rama:** `BilalGates/v41-persistencia-rf28`
- **Issues:** Refs #175 #170 (no se cierran)
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`). El esfuerzo Medium viene del encargo y no se puede comprobar desde la sesión.
- **Alcance:** perfiles SQLite temporales en disco creados a partir de las fixtures históricas reales. No se abre ningún perfil del usuario ni se crea ninguna `.app`.

## 1. Contraste del código con RF-28 y CA-03

| Pieza (`src-tauri/src/db.rs`) | Qué hace | Relación con RF-28 / CA-03 |
|---|---|---|
| `backup_database_snapshot` (l. 143) | `VACUUM main INTO` en un archivo nuevo, creado con `create_new` y `0o600`. Sincroniza el archivo y su directorio, comprueba la integridad de la copia y la borra si falla | Copia coherente que incluye el WAL. Nunca reemplaza una copia anterior |
| `backup_before_migration` (l. 162) | Etiqueta `pre-v8` | Copia previa antes de cualquier escritura de migración |
| `open` (l. 177) | Rechaza versiones futuras. Antes de migrar comprueba la integridad, hace la copia previa y ejecuta todas las migraciones (v3→v8 y la compleción H4) en una sola transacción, con `integrity_check` y `foreign_key_check` antes de fijar `user_version` | Migración conservadora y atómica. Un fallo tardío revierte todo |
| `brain_canvas::migrate` | Aditiva e idempotente. Se ejecuta en cada apertura, fuera de la transacción versionada | El perfil v3 recibe la tabla vacía y nunca pierde filas |
| Restauración | **No existe un comando nativo.** Restaurar consiste en cerrar la aplicación, quitar `profile.db`, `-wal` y `-shm`, y copiar la copia de seguridad en su lugar | Las pruebas solo verifican este procedimiento manual |

No se ha encontrado ningún defecto de conservación, migración ni reversión: `db.rs` solo recibe el enganche del módulo de pruebas (4 líneas). Para comprobar que las pruebas detectan regresiones se insertó a mano, antes de fijar `user_version`, la mutación `UPDATE sessions SET paused=NULL WHERE closed=0` en `open`. Las 3 pruebas fallaron y se revirtió la mutación.

## 2. Pruebas añadidas

`src-tauri/tests/persistencia_rf28/mod.rs` se enlaza desde `db.rs` con `#[cfg(test)] #[path]`, porque `mod db` es privado en `lib.rs` y ese archivo queda fuera de la reserva. Una carpeta sin `main.rs` no la compila Cargo como prueba de integración aparte. Ninguna prueba lleva `#[ignore]`.

| Prueba | Verifica |
|---|---|
| `perfiles_historicos_migran_conservando_datos_sin_vista_y_restauran_desde_la_copia` | En los 3 perfiles: copia previa única con `0o600`, íntegra y con `user_version` original; huella SHA-256 idéntica al original por tabla; migración que conserva todas las tablas y el valor de cada columna original; datos sin vista activa leídos por clave estable; búsqueda FTS de Brain; reapertura idempotente sin copia nueva ni cambios de esquema; escrituras posteriores (lienzo, pausa, ajustes) que sobreviven al reinicio; restauración desde la copia igual al original y, tras volver a migrar, idéntica a la primera migración sin reemplazar la copia anterior |
| `fallo_tardio_de_migracion_revierte_todo_y_conserva_la_copia` | En los 3 perfiles se fuerza un fallo en la última escritura (la marca H4) con un `TRIGGER … RAISE(ABORT)`. Se comprueba que el error se propaga, que `user_version`, el esquema completo, las huellas y la marca H4 quedan idénticos, que la integridad sigue bien y que la copia previa existe con `0o600` e igual al estado anterior. Quitado el disparador, el mismo perfil migra conservando todo y cada intento deja su propia copia |
| `copia_de_perfil_migrado_incluye_wal_es_privada_y_no_reemplaza_otra` | `backup_database_snapshot(…, "pre-update")` con datos solo en WAL (`wal_autocheckpoint=0`): dos llamadas producen dos archivos, cada uno con `0o600`, íntegro, autocontenido (`journal_mode=delete`), con el dato del WAL e igual al perfil vivo. El original se reabre intacto y la copia se restaura sin cambios |

### Datos sin vista activa añadidos a cada perfil histórico

Se escriben con el esquema histórico, antes de migrar: sesión cerrada con rama y worktree; sesión pausada (`sessions.paused`); `chat_history` de sesión y del PM con Unicode; `acp_transcripts`; plan, tareas `ready` y `blocked`, `task_sessions`; `task_runs` con `outcome='paused'`; `quota_waits` en `paused`; `skill_assignments` de proyecto y global; ajustes de disposición y skills; `work_sessions` (rama); adjunto de Studio con su comentario; Brain con recuerdo de proyecto, recuerdo global y relación `refina`; `brain_canvas` si la tabla existe; `inbox_items`. Las zonas Cloudflare, los planes DNS, Dokploy y Coolify vienen de las propias fixtures.

## 3. Matriz antes y después

Huellas por tabla con las columnas originales. `settings` se compara sin `db.h4_schema_rev`, la marca que la migración escribe o actualiza.

| Perfil | Versión | Tablas antes → después | Filas antes → después | Huellas originales | Copias | Reapertura | Restaurar → migrar |
|---|---|---|---|---|---|---|---|
| `v0.2.78-dev.0-v3-dokploy` | 3 → 8 | 95 → 116 | 33 → 33 | iguales | 1, `0o600` | idempotente | idéntico |
| `f75ece5-v8-dokploy` | 8 → 8 (H4) | 112 → 119 | 33 → 33 | iguales | 1, `0o600` | idempotente | idéntico |
| `v0.2.79-dev.0-v8-coolify` | 8 → 8 (H4) | 113 → 113 | 34 → 34 | iguales | 1, `0o600` | idempotente | idéntico |

| Superficie | Antes = después (los 3 perfiles) |
|---|---|
| Sesiones (abierta, cerrada y pausada, con ramas) | 3 = 3 |
| Historial y mensajes (`chat_history`, `acp_transcripts`) | 2 + 1 = 2 + 1 |
| Tareas, ejecución pausada y espera de cuota pausada | 2 / 2 / 1 = 2 / 2 / 1 |
| Adjuntos de Studio y comentarios | 1 / 1 = 1 / 1 |
| Brain (recuerdos, relaciones, búsqueda FTS) | 3 / 1 / encontrado = 3 / 1 / encontrado |
| Lienzo Brain | v8 Coolify 1 = 1; el resto recibe la tabla vacía y conserva lo que se guarde después del reinicio |
| Skills y ajustes | 2 / todos = 2 / todos (sin contar la marca H4) |
| Cloudflare: zonas, escritor DNS y planes | 2 / sin cambios / 2 = 2 / sin cambios / 2 |
| Dokploy (`dokploy_links`, perfiles Dokploy) y Coolify (`coolify_instances`, perfil Coolify) | 1 = 1 |

Fallo tardío forzado, en los 3 perfiles: `user_version` se queda en 3, 8 y 8; `sqlite_master` no cambia; las huellas y la marca H4 no cambian; hay 1 copia antes del reintento y 2 después.

## 4. Comandos reproducibles

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib persistencia_rf28 -- --nocapture   # 3 ok + matriz
cargo test --locked --manifest-path src-tauri/Cargo.toml        # lib: 683 ok, 0 fallos, 34 ignorados previos
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings   # sin avisos
pnpm install --frozen-lockfile && pnpm build                    # correctos
cargo clean --manifest-path src-tauri/Cargo.toml
```

## 5. Límites

- **N/V: exportación e importación completas de perfiles entre equipos.** No hay un comando nativo que lo haga. La copia de seguridad SQLite es portable como archivo, pero no incluye los secretos del llavero (`dokploy/…`, `coolify/…`) ni los blobs de Studio que están fuera de SQLite (`blob_path`).
- **N/V: restauración desde la UI.** No existe. Solo se ha verificado el procedimiento manual de la sección 1. Restaurar sin borrar el `-wal` y el `-shm` del perfil anterior no es un procedimiento admitido.
- **Fuera de SQLite.** Los borradores del editor viven en `localStorage` (`filigranas.borradores`, `src/drafts.ts`) y el texto sin enviar del chat solo está en memoria. Esta prueba no los cubre.
- **Pendiente:** el ensayo nativo con una copia de un perfil real (#172/#175) y los perfiles 0.2.70 (v2) y anteriores, para los que no hay fixtures (`docs/recuperacion/REGISTRO.md`).
- **Copias de reintentos.** Cada intento fallido deja su propia copia `0o600` y nada las rota. Es lo previsto para no perder datos, pero ocupan disco.


## 6. Repetición en Windows sobre la candidata del 16 de diciembre

Base `origin/main` en `0c53cbc`, con CI de rama principal correcta. Se usaron exclusivamente perfiles históricos poblados con datos sintéticos.

- `persistencia_rf28` dio 3/3. Las filas originales se conservaron en los tres perfiles (33, 33 y 34) y coincidieron sus huellas por tabla. La reapertura, la restauración, la reversión ante un fallo y la copia de datos pendientes en WAL pasaron.
- La matriz adicional dio 6/6 en `migracion_v8_tests`, 2/2 en `historical_profile` y 2/2 en `development_profile`. El caso opcional con una base externa quedó omitido. Windows no verifica los permisos POSIX de los respaldos.
- `pnpm install --frozen-lockfile` y `pnpm build` pasaron. Las suites `publishingRf19`, `publishing` y `release` dieron 43/43. El comparador de inventarios devolvía cero cambios al sustituir una fila repetida por otra ya existente, con el total intacto. El caso falló con el código anterior y ahora identifica una fila cambiada. El formato de inventarios permanece compatible.

Queda pendiente repetir el recorrido nativo con una copia anonimizada de un perfil de uso real. En esta ejecución no había una disponible.

## 7. Ensayo nativo de Windows y ampliación a SQLite v2

Base de producto del binario y de la matriz Rust: `b13467ac299324235fcb418d17165ccec3137059` (merge de #280). El recorrido usa WebView2 y los comandos IPC del producto en modo desarrollo. Se ejecutó sobre un perfil vacío y sobre una copia sintética v2. Hubo diez comprobaciones correctas en el primer arranque y diez al reiniciar en cada perfil.

- Los dos repositorios de ensayo conservaron su separación en archivos, tareas, sesión de Claude local, lienzo de Brain, diffs de Git y salida de dos terminales ConPTY. La creación de la sesión no envió ningún turno ni usó cuota.
- La base histórica se generó ejecutando el `db::open` de `v0.2.70-dev.0` (`5e21067`). En el ensayo WebView2, el respaldo conserva el esquema v2 y las diez filas originales en 81 tablas ordinarias. La base migrada a v8 contiene los mismos datos, con integridad y claves foráneas correctas, y el reinicio no genera otro respaldo.
- La matriz `persistencia_rf28` pasó 3/3 con cuatro perfiles históricos. En el caso v2, que añade ejemplos de historial, sesiones y tareas sin vista activa, se conservaron 33/33 filas y se verificó la restauración, el fallo inducido y el reintento.

### Reproducción del recorrido WebView2

Desde la raíz, con Node 26 y las dependencias instaladas, compilar el binario de desarrollo y copiarlo a una ruta exclusiva de ensayo. Cargo puede sobrescribir el ejecutable de `target/debug` al ejecutar otras pruebas. Antes de arrancar, el arnés comprueba el identificador, la ruta de datos y la URL de ensayo incrustados. `h5-qa-profile` se resuelve junto a la copia y debe estar libre en cada ejecución.

```powershell
$env:TAURI_CONFIG = '{"identifier":"com.filigranas.ide.h5ensayo","build":{"devUrl":"http://127.0.0.1:14584/__h5","beforeDevCommand":null},"app":{"appDirectoriesOverride":"h5-qa-profile","windows":[{"label":"main","title":"Filigranas H5","visible":false,"width":1440,"height":900}]}}'
cargo +1.100.0 build --locked --manifest-path src-tauri/Cargo.toml --bin filigranas
if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación del binario aislado' }
Remove-Item Env:TAURI_CONFIG
New-Item -ItemType Directory -Force src-tauri/target/h5-webview | Out-Null
Copy-Item -ErrorAction Stop src-tauri/target/debug/filigranas.exe src-tauri/target/h5-webview/filigranas-h5.exe
node scripts/validacion-v41/windows-h5-nativo.mjs src-tauri/target/h5-webview/filigranas-h5.exe
```

Para repetir con datos históricos, materializar el SQL sintético de la fixture v2 en un archivo SQLite nuevo, conservar el perfil del ensayo anterior en otra carpeta y pasar la ruta de la base sintética como segundo argumento. El arnés copia esa base al directorio de ensayo antes de arrancar y conserva el original. La prueba cubre arranque, migración y reinicio del binario de desarrollo. Siguen pendientes los instaladores firmados, el recorrido de ventanas y gráficos, los turnos reales y el ensayo con una copia anonimizada de un perfil de uso real.

La batería ordinaria de Rust de la rama de ensayo dio 974 pruebas correctas y 0 fallos. Se omitieron 30 pruebas optativas, incluidas las que necesitan red o preparación externa. Las 24 comprobaciones dirigidas de editor, cierre y respaldo de la rama consolidada también pasaron.

### Browser QA en Windows

El 17 de diciembre de 2026 pasaron 15 comprobaciones en el primer arranque y 24 tras reiniciar WebView2, nueve de ellas propias de Browser QA. El recorrido usa el IPC de Filigranas, Node 26 y un Chromium instalado con un perfil temporal por ejecución. Dos servidores sintéticos escuchan solo en loopback.

La prueba confirmó que el puerto debe estar registrado como servicio del proyecto. Verificó concesiones de un solo uso, una captura PNG con SHA-256, errores de consola y HTTP, cookies aisladas y el bloqueo de una redirección. Tomar el control revocó la concesión pendiente y bloqueó la reanudación hasta revisar el intento. Tras comprobar que el clic revocado se había rechazado, el arnés registró la revisión con el IPC del producto y reabrió la misma sesión en otro Chromium. Se eliminaron los cuatro perfiles temporales.

Para reproducir, usa el binario de ensayo anterior con `http://127.0.0.1:14585/__h5` como `devUrl`, cópialo a una carpeta con `h5-qa-profile` libre y ejecuta desde la raíz:

```powershell
$env:FILIGRANAS_H5_BROWSER_QA = '1'
node scripts/validacion-v41/windows-h5-nativo.mjs src-tauri/target/h5-browser-qa/filigranas-h5.exe
Remove-Item Env:FILIGRANAS_H5_BROWSER_QA
```

El arnés imprime la ruta de `browser-qa-webview2.json` y registra allí la ubicación de la captura. La certificación de los entornos de staging queda en el [protocolo H4](../transformacion/h4/CERTIFICACION_REAL.md).

### Interfaz nativa y diff desde Archivos

En los dos perfiles se repitieron 15 comprobaciones en el primer arranque y otras 15 tras reiniciar. En WebView2 se validaron el cambio alfa→beta→alfa, la conservación de la conversación al entrar y salir de Focus, la apertura del archivo en Monaco y la presencia de las versiones original y modificada en el diff.

El ensayo reprodujo el fallo de «Cambios» al abrir un archivo desde el árbol. El editor enviaba una ruta absoluta a un comando Git que espera una ruta relativa. Tras el arreglo, el árbol muestra el diff real y se conservan las rutas del worktree en los archivos abiertos desde Entrega. El control previo rechazó el ejecutable de desarrollo habitual antes de ejecutarlo. En las dos tandas corregidas se cotejaron los metadatos de la base diaria sin abrirla y permanecieron iguales.

### Estabilidad breve con cinco proyectos en Windows

El 16 de diciembre, WebView2 completó 15 comprobaciones en el primer arranque y 16 tras reiniciar. En el segundo arranque se usaron cinco repositorios Git sintéticos, dos ConPTY, diez chats abiertos y cien sesiones cerradas. SQLite confirmó las cantidades, la integridad y las claves foráneas del perfil aislado. Hubo cero turnos de modelo.

| Medición | Resultado |
| --- | --- |
| Duración y cambios de proyecto | 180,6 s y 99 cambios |
| Tiempo desde el clic hasta que el contexto y los chats están visibles | Mediana 1.008 ms, p95 3.384 ms, máximo 8.828 ms |
| Memoria residente de Filigranas | 47,9–50,6 MiB |
| Suma de memoria residente del árbol de procesos | 942,9–1.046,4 MiB |
| Muestreo y cierre | 11 muestras CIM válidas, 0 errores, 0 procesos observados todavía activos al cerrar |

La suma de los conjuntos de trabajo puede contar páginas compartidas varias veces. Las métricas se obtuvieron en Windows 11 Pro x64, compilación 26300, con un Intel Core i7-1355U y 31,7 GiB de RAM. El binario aislado tenía SHA-256 `acf92408559452f7d03a16515a1b732ab32aba6f6aa615289d5cd9b1934a3e67`. El control externo detectó cambios en los metadatos de la base diaria mientras la aplicación instalada se ejecutaba en paralelo. Se comprobó la ruta de datos del arnés por IPC y se cotejaron las sesiones en su SQLite dedicado. El control de metadatos diarios quedó inconcluso en esta tanda.

Para repetir, preparar el binario y una carpeta de perfil libre como en la reproducción anterior. Pasar `FILIGRANAS_H5_SOAK_SECONDS=180` en el entorno de la orden de Node y omitir el argumento de perfil histórico. El arnés imprime la ruta de `estabilidad-webview2.json` con las muestras, las latencias y la comprobación de cierre. Quedan pendientes las ocho horas nativas con streaming de T50, la verificación del presupuesto del plan bajo esa carga y el contraste completo con Orca y VS Code.

### T50 con inferencia local y streaming ACP

El modelo de ensayo es [Qwen2.5-Coder-0.5B-Instruct-GGUF](https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF),
cuantización Q4_K_M, revisión `ebb2015119c907b064c512bf053e945850b5875f` (491.400.064 bytes).
El lanzador exige el SHA-256 `1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32`.
Llama.cpp `418fe97b5` sirvió el modelo en loopback. La prueba directa recibió 9 fragmentos SSE y
OpenCode 1.19.6 recibió 46 fragmentos de texto por ACP con `end_turn`.

El arnés conserva cinco repositorios, cien sesiones históricas, diez chats abiertos y dos PTY.
Fija el modelo local y permisos de solo lectura en las diez sesiones antes de enviar turnos.
Los dos turnos concurrentes usan proyectos distintos para respetar la exclusión de escrituras
por checkout. Registra fragmentos ACP y cambios de vista durante la carga. OpenCode usa un
directorio de inicio, configuración y datos temporales, con la búsqueda de instrucciones
externas desactivada. Una cola compartida asigna los turnos a dos inferencias y reserva cada
checkout mientras dura su turno. El plazo de inactividad se mide desde el último fragmento
del modelo.

```powershell
node scripts/validacion-v41/windows-h5-t50-local.mjs <filigranas-h5.exe> <llama-server.exe> <opencode.exe> <modelo.gguf> <segundos>
```

La primera pasada con modelo detectó la búsqueda de skills en directorios personales de Claude
y un rechazo `checkout_writer_busy`. Se interrumpió, se desactivó la búsqueda y se corrigió el
reparto por proyectos. La siguiente pasada confirmó que OpenCode dejó de recorrer esos
directorios y que llama.cpp empezó inferencia, pero agotó el límite de cierre de uno de los
turnos. En el pico muestreado, la raíz de Filigranas usaba 51,8 MiB y la suma del árbol,
incluidas páginas compartidas, 6.655,7 MiB. OpenCode aportaba 5.634,4 MiB y WebView2 668,3 MiB.
La suma no incluye el servidor de inferencia, que se ejecuta en otro proceso.

En el siguiente ensayo, la ventana de carga prevista fue de cuatro minutos. La base aislada
registró cuatro turnos completos en cuatro sesiones distintas y 131 fragmentos de texto
persistidos. La sesión inicial quedó interrumpida al superar su plazo de cierre, con el mensaje
del usuario persistido y sin fragmentos del agente. Una comprobación directa de OpenCode, con un
proceso nuevo que reabrió una sesión del mismo modelo local, llegó a `end_turn` con 85 fragmentos.
El fallo sigue por localizar en la carga nativa. SQLite devolvió `ok` en la comprobación de
integridad. Las 26 muestras del árbol llegaron a 8.807,7 MiB de RSS agregado, de los que
7.740,6 MiB correspondían a OpenCode y 690,6 MiB a WebView2. El proceso principal usaba
53,3 MiB en esa muestra. Al terminar el arnés ya no estaban activos sus procesos de inferencia,
OpenCode ni Filigranas de ensayo. El presupuesto de memoria y las ocho horas nativas de T50
siguen pendientes.

Con `FILIGRANAS_H5_T50_TRACE_ACP=1` se puede registrar la ida y vuelta de cada llamada ACP,
sin guardar el texto ni las credenciales. En la pasada diagnóstica de dos minutos, la primera
sesión de alfa envió `session/prompt`, recibió 12 fragmentos y cerró con `end_turn` tras 38,0 s,
sin solicitar permisos. Ocho sesiones de diez completaron un turno en esa pasada, contando el cierre de los que
seguían en curso al concluir los dos minutos. El ensayo usó un intermediario para registrar el transporte y sirve para diagnosticar el
cierre de turnos.

La primera ejecución larga conservó diez sesiones con resultados y registró, en su último
informe de avance, 110 turnos completos, 5.823 fragmentos y 1.019 cambios de proyecto a los
17 minutos. Una edición de `src/ipc.ts` en el mismo worktree provocó una recarga de Vite que
interrumpió la prueba. Para repetirla se usa un checkout dedicado al SHA del ensayo y el
servidor de desarrollo con recarga en caliente desactivada.

En el reinicio fijado en `62ff199`, una lectura puntual de memoria residente privada en
Windows dio 20,1 MB en Filigranas, 513,9 MB en sus seis procesos WebView2 y 4.048,3 MB en
sus diez procesos OpenCode. Filigranas y WebView2 sumaban 534,0 MB en esa muestra.
El [working set de Windows](https://learn.microsoft.com/en-us/windows/win32/memory/working-set)
incluye páginas compartidas. Esta lectura complementa el RSS agregado del arnés y corresponde
al binario de desarrollo durante T50. Quedan por medir la tendencia de las ocho horas y el
consumo del artefacto de distribución.

## 8. Recorrido nativo de V1 en Windows

El 16 de diciembre de 2026 pasaron 26 comprobaciones en el primer arranque y 22 tras reiniciar WebView2, con tres repositorios sintéticos. Se comprobó la ruta de datos aislada mediante IPC y se abrió su SQLite final en modo de solo lectura. `integrity_check` y la comprobación de claves foráneas pasaron. Había dos recuerdos de Brain, un informe SARIF con su resolución, dos PNG aprobados y cero turnos.

- **P3 · Larry y publicación.** La agrupación local seleccionó solo `nota-h5.md`. El hook de Git rechazó el primer mensaje y conservó el SHA y el índice. Tras desindexar mediante IPC y corregir el mensaje, Larry creó un único commit local, `c8ed0e5295ad14025f0c9decd8c868ca1ae88488`, con el archivo previsto y con el hook activo. Tras reiniciar, el borrador de PR recuperó ese SHA como comprobado por Larry y mostró el bloqueo por falta de `origin`. El repositorio sintético quedó limpio.
- **P5 · Code Health y Studio.** Se importó dos veces el mismo SARIF. Tras reiniciar quedó un único informe asociado a `README.md:1` con su resolución. Studio exigió confirmar las restricciones para aprobar la segunda imagen. Después de reiniciar se recuperaron ambas imágenes de 128 × 96 píxeles y la segunda seguía seleccionada como aprobada. La prueba cubre la importación, la decisión y la lectura de las imágenes por IPC.
- **P6 · Brain.** FTS5 recuperó «Decisión de catálogo» con la consulta `catalogo` y mantuvo separados los recuerdos de los dos proyectos. La vista previa de la tarea conservó la fuente y el grafo consultado por IPC devolvió las aristas de ámbito y procedencia esperadas. La interfaz actual de Brain mostró la tarjeta persistida al abrir el lienzo y la devolvió en su búsqueda tras reiniciar.

Para reproducir, preparar el [binario WebView2 aislado](#reproducción-del-recorrido-webview2) y dejar libre su carpeta `h5-qa-profile`. Con Node 26, ejecutar el arnés desde la raíz con esta opción:

```powershell
$env:FILIGRANAS_H5_V1 = '1'
node scripts/validacion-v41/windows-h5-nativo.mjs src-tauri/target/h5-webview/filigranas-h5.exe
```

El ensayo imprime la ruta de `v1-nativo.json`, con las comprobaciones, las huellas SHA-256 y el commit de ensayo. El binario usado tenía SHA-256 `94c92d7610a1aba17d884af71dc9463780c2068439e1a4b1ab4887d6eb101355`. La navegación gráfica histórica por nodos de tarea y PR, la comparación visual con proveedor y la publicación real en GitHub requieren sus propios recorridos.
