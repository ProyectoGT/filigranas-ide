# Validación nativa v4.1 — Windows

**Issue:** #292 (Windows). macOS queda pendiente en la misma issue.
**Fecha de la pasada de referencia:** 2026-12-28.
**Resultado máquina-legible:** [`nativo-windows-resultado.json`](./nativo-windows-resultado.json).
**Capturas del WebView2 nativo:** [`nativo-windows-capturas/`](./nativo-windows-capturas/).
**Arnés:** [`scripts/validacion-v41/nativo-windows-medir.mjs`](../../scripts/validacion-v41/nativo-windows-medir.mjs).

Mide la aplicación real: el binario de release y WebView2 en una ventana nativa. No usa Chromium headless.

## 1. Entorno y método

| | |
|---|---|
| Equipo | Intel Core i7-1355U, 12 núcleos lógicos, 31,7 GB, Windows 11 Pro 10.0.26300 |
| WebView2 | Runtime 159.0.4402.78 |
| Binario | Release de `main@4ff631e` (incluye #301, #302, #304 y #305). SHA-256 `84ee3c1395bbe9b6631145867c1c97b975b86ad0eaa242805253f4651502d321`, 17,5 MB |
| Build | `pnpm tauri build --no-bundle --config '{"identifier":"com.filigranas.ide.validacion"}'` |
| Perfil | **Aislado**: `%APPDATA%` y `%LOCALAPPDATA%\com.filigranas.ide.validacion` |
| CLI reales | Con #305, un perfil de ensayo no actualiza las CLI. **No se lanzó ningún `codex update`** |
| Proveedores | `codex app-server` (Codex CLI 0.178.0) activo durante toda la medida, como en el uso real. En la pasada de referencia se resolvió por el lanzador de npm del `PATH` (`cmd` → `node` → `codex`) y en las anteriores, por el ejecutable directo. La versión es la misma |
| Docker | Docker Desktop 29.6.2 del sistema (DEC-08), en marcha y con contenedores del usuario. Solo lectura |

Protecciones del perfil real (el arnés aborta antes de medir si alguna falla):

- Rechaza el identificador de producción.
- Busca en el ejecutable el identificador exacto, entre la versión y la CSP de `tauri.conf.json`. El checkout debe tener la misma versión y CSP que el binario.
- Comprueba que el puerto CDP lo abrió un proceso de la app recién lanzada, antes de cualquier IPC.
- Comprueba que el `--user-data-dir` de cada proceso WebView2 está dentro del perfil aislado. Si no, mata el árbol con `taskkill /T /F` antes de cualquier IPC.
- Antes de cada arranque lee la base del perfil aislado y la copia preparada para restaurar (RF-28), si la hay, en solo lectura. Aborta si `cli_auto_update` está activada en cualquiera de las dos o si alguna no se puede leer, y también si la copia preparada está en modo WAL o tiene archivos auxiliares de SQLite: RF-28 solo aplica el archivo principal. La app lanza la actualización al arrancar, así que comprobarlo después llegaría tarde. En un perfil de ensayo está apagada salvo activación expresa (#305). Con la app abierta exige además que `tools_auto_update` devuelva `false`.
- Exige una carpeta `--trabajo` nueva y fuera de `%USERPROFILE%` (incluido `%TEMP%`), siguiendo enlaces: las capturas muestran la ruta del repositorio de prueba y no se anonimizan.

La sonda del suelo aplica las mismas guardas, en `nativo-windows-guardas.mjs`. **La batería de referencia es anterior a la comprobación previa al arranque:** usó la posterior, que dio `false` en todos los arranques. Las dos pasadas publicadas de la sonda son anteriores a ambas; se hicieron sobre el mismo perfil que la batería del 2026-12-27, donde el arnés sí lo comprobó.

Ejecución:

```sh
node scripts/validacion-v41/nativo-windows-medir.mjs \
  --exe <release>/filigranas.exe --identificador com.filigranas.ide.validacion \
  --trabajo <carpeta nueva fuera del perfil de usuario> --arranques 5 --reposo 60 --soak-min 0
```

- Cada pasada usa una carpeta de trabajo nueva, con un repositorio de 20 000 líneas y un proyecto `quick-run`.
- El perfil aislado de la pasada de referencia era casi nuevo: se había recreado minutos antes, en un intento abortado, y no tenía copias previas. Ya existía al empezar (`perfil.vacioAlEmpezar: false`). Si hay copias o grupos de pasadas anteriores, el arnés los distingue. **No se midió el arranque en frío con perfil vacío.**
- Los clics sintéticos esperan a que terminen las transiciones finitas (las hojas se abren en 320 ms). Además, se comprueban por su efecto y se reintentan hasta 3 veces.
- Las medianas son las convencionales: con un número par de muestras, media de las dos centrales.

## 2. Resultados frente a los objetivos

**Definición de los objetivos** (decisión del usuario, 2026-12-27):

- **RAM < 150 MB** se mide sobre el **consumo propio de Filigranas**: el proceso nativo más el coste de la UI sobre el runtime de WebView2.
- **CPU < 1 %** se mide sobre el **total de la máquina**.
- Las métricas globales (árbol completo, WebView2 y proveedores) se siguen registrando.

Pasada de referencia: 2026-12-28 08:07 UTC, equipo sin otra carga deliberada.

| Objetivo | Medida | Resultado |
|---|---|---|
| Arranque < 1 s | `spawn` → `.desk` en el DOM: 524 ms el primero; 600–604 ms los calientes (mediana 601 ms). `.desk` dentro de la página: 177–259 ms | ✅ con perfil existente y equipo sin carga. Arranque en frío no medido |
| CPU en reposo < 1 % de la máquina | Árbol completo, ventana de 62 s: 0,35 % de la máquina (global: 4,2 % de un núcleo) | ✅ |
| 60 FPS, p95 ≤ 16,7 ms | Ver tabla siguiente | ❌ estricto: p95 de 16,9–17,0 ms en todos los escenarios. Media de 57,3–60 fps |
| 0 procesos huérfanos | 0 en los 9 cierres (detalle debajo) | ✅ con la limitación indicada |
| RAM propia < 150 MB | En reposo: ~30–77 MB (proceso nativo 17 + UI 13–60). Tras el uso y 60 s de reposo: 109–133 MB en tres pasadas. Justo después del diff: 234–302 MB. Global: 183,2 MB del árbol completo en reposo y 312,8 MB tras el uso y 60 s de reposo | ✅ **estimado**, en reposo y a los 60 s del uso. ❌ justo después del diff. Detalle en §3 y §3.1 |
| 8 h estable | No ejecutado (§6) | Pendiente |

Fluidez (rAF durante la interacción):

| Escenario | fps | p95 | Máx. | Frames > 16,7 ms | Tareas largas |
|---|---:|---:|---:|---:|---|
| Reposo | 60,0 | 16,9 ms | 18,5 ms | 79 de 300 | 0 |
| Paleta de comandos | 57,3 | 16,9 ms | 66,7 ms | 29 de 90 | 0 |
| Alternar herramientas | 58,8 | 17,0 ms | 33,4 ms | 56 de 183 | 0 |
| Diff de 20 000 líneas | 59,4 | 17,0 ms | 18,4 ms | 28 de 85 | 0 |

- El p95 supera 16,7 ms por 0,2–0,3 ms en todos los escenarios, también en reposo. Es compatible con la granularidad de los intervalos de rAF en este equipo. Aun así, **el objetivo estricto no se cumple** y no se marca como cumplido.
- No hubo tareas largas. Aun así, en otras pasadas sí las hubo al alternar herramientas: una de 115 ms (batería del 2026-12-27, `bateria20261227`) y una de 63 ms, con un p95 de 33,2 ms (2026-12-28 08:00, `b16`), ambas en este [JSON](./nativo-windows-memoria-por-fase.json), y una de 75 ms en la pasada [con carga](./nativo-windows-resultado-con-carga.json). En la de referencia, abrir la paleta tuvo un fotograma de 66,7 ms.

Cierres (WM_CLOSE, sin `/F`):

| Cierre | Duración |
|---|---|
| 2 tempranos, a los 4 s del arranque (sondeos y `codex app-server` arrancando) | 349 y 484 ms |
| 4 tras arranques normales | 253–457 ms |
| 1 tras usar terminal, diff y Quick Run, con el servicio en marcha | 770 ms |
| 2 tras los reinicios de RF-28 | 365 y 351 ms |

- **Limitación de «0 huérfanos»:** se buscan procesos vivos del árbol registrado justo antes del cierre (filigranas, WebView2, proveedores, PTY y servicio de Quick Run). Un proceso que se lanzara y se desligara del árbol entre dos muestras no quedaría registrado.

Arranque con el equipo cargado: en una pasada anterior, con otro agente trabajando en el equipo, los arranques fueron de 687, 704, 1068, 1037 y 922 ms; dos superaron 1 s ([`nativo-windows-resultado-con-carga.json`](./nativo-windows-resultado-con-carga.json)). Esa pasada usó el binario y el arnés anteriores, y solo se cita por esta variación. El 2026-12-28 también hubo arranques lentos: 993 ms en la pasada de las 08:00, y, en el intento abortado anterior a la de referencia, 1100 y 985 ms en los dos arranques de cierre temprano y 1392 ms en el primero normal, mientras se borraban carpetas del equipo ([JSON](./nativo-windows-memoria-por-fase.json)). **El objetivo se cumple con el equipo tranquilo, sin margen garantizado bajo carga.**

## 3. RAM: consumo propio, WebView2 y proveedores

Working set privado en reposo por categoría (pasada de referencia, tras 60 s):

| Categoría | Procesos | MB | Qué es |
|---|---:|---:|---|
| Filigranas | 1 | 17,0 | Proceso nativo (Rust/Tauri) |
| WebView2 | 6 | 133,9 | `gpu-process` 73,7 · `renderer` 25,1 · `browser` 24,3 · 2 `utility` 6,3 y 2,7 · `crashpad-handler` 1,9 |
| Proveedores | 1 | 17,5 | `codex app-server` |
| Otros | 3 | 14,8 | Lanzador de npm de `codex`: `node` 11, `cmd` 3 y `conhost` 0,8. No es consumo de Filigranas |
| **Total** | 11 | **183,2** | Working set total, con memoria compartida: 543,8 MB |

**Suelo de WebView2** (2026-12-27). La sonda [`nativo-windows-suelo-webview2.mjs`](../../scripts/validacion-v41/nativo-windows-suelo-webview2.mjs) mide la misma ventana nativa en reposo (60 s): primero con la app y después navegada a `about:blank`. Se ejecutó dos veces:

| Pasada | WebView2 con la app | WebView2 en `about:blank` | Coste de la UI | Proceso GPU (app → blank) |
|---|---:|---:|---:|---:|
| Binario anterior (`5594276…`), antes de la batería del 2026-12-27 ([JSON](./nativo-windows-suelo-webview2-binario-anterior.json)) | 147,2 MB | 134,3 MB | 12,9 MB | 85,5 → 74,6 MB |
| Binario de `main` (`84ee3c1…`), justo después de esa batería, con la sesión que esta dejó ([JSON](./nativo-windows-suelo-webview2.json)) | 182,9 MB | 123,1 MB | 59,8 MB | 118,1 → 61,7 MB |

En la segunda pasada, la app restauró la sesión que dejó la batería y hubo 14,7 MB en «otros», de procesos hijos que la sonda no desglosa. Por eso su coste de la UI no corresponde a una app en reposo limpio.

Lectura:

- **El árbol completo no baja de 150 MB:** WebView2 con `about:blank` ya ocupa 123–134 MB. Con el proceso nativo, el suelo sin UI ni proveedores es de ~139–152 MB; con `codex app-server`, de 157–171 MB. Por eso el objetivo se mide sobre el consumo propio.
- **Consumo propio de Filigranas** (proceso nativo + coste de la UI sobre el runtime): ~17 MB más 13–60 MB según lo que haya pintado la UI, es decir, ~30–77 MB. El coste de la UI está casi todo en el proceso GPU, no en el renderer: el heap JS es de 3–4 MB y hay 283 nodos DOM.
- **Proveedores:** `codex app-server` se mantiene activo a propósito y ocupa 16–20 MB, con su `conhost`, en todas las mediciones. Con el lanzador de npm se suman 14,8 MB, que el arnés cuenta en «otros».
- **Tras usar la app** (diff de 20 000 líneas, terminal, Quick Run y Docker) el árbol completo llega a 380,7 MB nada más terminar y baja a 312,8 MB tras 60 s de reposo. El origen del crecimiento y el consumo propio están en §3.1.

### 3.1. Crecimiento tras el uso

La batería del 2026-12-27 dio 380,8 MB tras el uso, frente a 174,7 en reposo (`bateria20261227`, [JSON](./nativo-windows-memoria-por-fase.json)). Para localizar el origen, el arnés mide ahora la memoria tras cada paso, deja la app 60 s en reposo, fuerza la recolección de basura y navega la misma ventana a `about:blank`.

Fases de la pasada de referencia (MB de working set privado; [`memoriaPorFase`](./nativo-windows-resultado.json)):

| Fase | Total | Filigranas | WebView2 | GPU | Renderers | Otros | Heap JS | Nodos |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Reposo | 194,4 | 17,4 | 144,7 | 84,4 | 25,3 | 14,8 | 3,8 | 283 |
| Paleta, herramientas y diff de 20 000 líneas | 457,2 | 17,6 | 407,4 | 279,0 | 91,4 | 14,8 | 33,4 | 596 |
| Captura del diff | 372,0 | 17,6 | 322,1 | 195,3 | 89,2 | 14,8 | 33,4 | 596 |
| Quick Run | 347,7 | 17,7 | 256,1 | 144,0 | 60,6 + 13,0 | 56,6 | 17,3 | 595 |
| Contenedores | 425,9 | 17,7 | 339,7 | 227,0 | 60,8 + 12,4 | 51,2 | 16,8 | 641 |
| Ajustes › Datos | 424,9 | 17,5 | 339,0 | 226,5 | 63,4 + 12,4 | 51,2 | 16,9 | 682 |
| Terminal | 355,9 | 17,3 | 269,0 | 149,6 | 70,5 + 12,4 | 52,4 | 21,5 | 723 |
| 60 s en reposo | 312,8 | 17,6 | 225,7 | 106,6 | 70,4 + 11,7 | 52,2 | 21,9 | 723 |
| Recolección de basura forzada | 307,3 | 17,6 | 220,2 | 106,6 | 64,9 + 11,7 | 52,2 | 19,4 | 723 |
| `about:blank` | 265,0 | 17,5 | 177,9 | 94,7 | 46,8 | 52,2 | 0,9 | 3 |

La primera fila es unos segundos posterior a la tabla de §3 (183,2 MB): entre las dos, el proceso GPU pasó de 73,7 a 84,4 MB sin interacción.

Origen del crecimiento:

- **Proceso GPU: la mayor parte, y transitoria.** Sube con lo que se acaba de pintar (233–279 MB con el diff) y baja sin intervención a 106–117 MB tras 60 s en reposo. Es compatible con cachés de rasterizado y texturas de Chromium; no se ha perfilado por dentro. Los 380 MB eran una medida tomada justo después de la actividad.
- **Renderer: se queda en 65–70 MB**, frente a 25–29 en reposo. El heap JS pasa de ~3,5 a ~20 MB y la recolección forzada apenas lo reduce, y los nodos DOM pasan de 283 a 723–885. **La causa no está demostrada.** Son métricas de toda la página, sin captura del heap. Hipótesis: código de las vistas cargadas a demanda y paneles que siguen montados. Seguimiento en #318.
- **Segundo renderer, de 12–13 MB.** Aparece con Quick Run y desaparece en `about:blank`. El arnés no abre la preview. No se ha identificado; se cuenta como consumo propio.
- **Proceso nativo: estable**, 17–19 MB en todas las fases.
- **Otros: procesos del usuario**, no consumo propio: el servicio de Quick Run, la terminal y el lanzador de `codex`.

Consumo propio tras el uso y 60 s de reposo (proceso nativo + WebView2 − suelo), en tres pasadas con el mismo binario:

| Pasada | Filigranas + WebView2 | Con el suelo limpio de §3 (123,1–134,3 MB) | Con el suelo de la misma sesión |
|---|---:|---:|---:|
| 2026-12-27 19:43 UTC ([JSON](./nativo-windows-memoria-por-fase.json)) | 256,3 | 122–133 | No medido |
| 2026-12-28 08:00 UTC ([JSON](./nativo-windows-memoria-por-fase.json)) | 244,3 | 110–121 | 84,0 |
| 2026-12-28 08:07 UTC (referencia) | 243,3 | 109–120 | 59,9 |

- **Se usa la columna del suelo limpio, la más exigente.** El suelo de la misma sesión sale alto (155–178 MB) porque, al navegar a `about:blank`, el renderer y el proceso GPU conservan memoria que gastó la app. Restarlo favorece a Filigranas. Esa columna se calcula además tras la recolección forzada (`consumoPropioTrasUsoMB`).
- **Limitación:** el suelo limpio procede de otras sesiones, así que la resta es una estimación, no una medida directa.

**Conclusión:** una vez estabilizado, el consumo propio tras el uso se estima en 109–133 MB y cumple el objetivo de 150 MB. La distancia al umbral, bajo esa estimación, es de 17–41 MB. Justo después del diff se observaron 234–302 MB, por encima del objetivo, que después bajan solos. Si la memoria crece con las horas solo se sabrá con la prueba de 8 h (§6).

## 4. Recorridos funcionales en la ventana nativa

| Recorrido | Resultado |
|---|---|
| **Quick Run** (RF-15, #282) | Propone `npm run dev`, detectado en `package.json`. Guarda e inicia el servicio, y el puerto 4719 responde HTTP `ok` a los 1,7 s. Detener lo libera, y cerrar la app con el servicio en marcha también. ✅ |
| **Contenedores** (RF-21, DEC-08) | Con el Docker del sistema en marcha, la vista carga sin errores y muestra el estado vacío del proyecto («Sin entornos en quick-run»). Los contenedores del usuario no pertenecen al proyecto y no se muestran. No se crearon ni ejecutaron contenedores. ✅ en lectura |
| **Ajustes › Datos** (RF-28, #285/#289) | Detalle por pasos en la tabla siguiente. ✅ salvo los diálogos de archivo |
| **Larry › Cambios, diff grande** (CA-10, #283) | 20 000 líneas con 2 cambios: 19 nodos y 181 ms hasta ver el diff. ✅ |
| **Terminal** | Abre un PTY real. `cmd.exe` y `conhost.exe` cuelgan del árbol de la app y se cierran con ella. ✅ |
| **Cierre temprano** (#301) | WM_CLOSE a los 4 s del arranque: 349–484 ms y 0 huérfanos. Antes de #301 tardaba 26–35 s (medido en la issue #301). ✅ |

Pasos de Ajustes › Datos (RF-28):

| Paso | Resultado |
|---|---|
| Crear | Se crea una copia nueva (el perfil no tenía ninguna; en la del 2026-12-27, el arnés la distinguió de las 17 que ya había, `bateria20261227`) |
| Restaurar tras reinicio | Se crea un grupo (y se comprueba que existe) y después se programa desde la vista la restauración de la copia anterior. Al reiniciar, la base restaurada no tiene ese grupo, aparece una copia `pre-restore` nueva y no queda nada pendiente |
| Exportar | 1,1 MB, fuera del perfil |
| Importar tras reinicio | Se crea un grupo (y se comprueba que existe) y se programa la importación del archivo exportado. Al reiniciar, la base importada no tiene ese grupo, aparece otra copia `pre-restore` nueva y no queda nada pendiente |
| Cancelar | Se programa una restauración y se pulsa «Cancelar» en la vista: no queda nada pendiente |

- Los diálogos de archivo de exportar e importar son del sistema y CDP no puede pulsarlos. El arnés invoca el mismo IPC que llama la vista con la ruta elegida (`data_backup_export`, `data_restore_schedule`). **Los diálogos no se han ejercitado.**

## 5. Hallazgos durante la validación

- **Clics perdidos en el arnés, no en la app.** Un clic sintético en los primeros ~150 ms de la transición de apertura de una hoja cae sobre `<html>`. A los 300 ms funciona. Una persona no puede pulsar en ese intervalo, así que se corrigió el arnés (espera a las transiciones), no la app.
- **Aviso «Restauración pendiente» ilegible (RF-28).** En `ajustes-datos.png`, el texto del aviso se parte sílaba a sílaba en una columna estrecha. Causa: `.callout` es una rejilla icono · texto · acciones y el aviso no llevaba icono; además, `.callout.warn` no tenía estilo. Corregido en #309 (Refs #289). La captura es de `main`, anterior al arreglo.
- **Fondo de Quick Run sin desenfoque.** En `quick-run.png`, el texto de detrás del panel se lee nítido a través de él. El panel usa `.glass`, pero el desenfoque no se aplica. Es un defecto visual previo y fuera del alcance de #292: registrado en #311.
- **Arranque sensible a la carga del equipo.** WebView2 tarda más en crearse cuando hay otros procesos activos (§2).

## 6. Pendiente y bloqueado

- **8 h de estabilidad:** no ejecutado. Requiere el equipo encendido 8 h, con la ventana abierta y sin suspensión. Una pasada anterior se rompió porque el equipo se suspendió a mitad de la medida. El arnés lo admite con `--soak-min 480`:
  - Termina por tiempo de reloj, no por número de muestras.
  - Guarda una muestra cada 1–1,5 minutos, con fecha, en un `<salida>.<inicio>.soak.jsonl` por pasada: GPU, renderers, heap y CPU.
  - Impide la suspensión por inactividad (no la de cerrar la tapa) y aborta si el sistema no lo acepta.
  - Un hueco de más de 3 minutos sin muestras válidas, también al principio o al final, deja la prueba como no completa. Las muestras fallidas quedan en el registro, pero no cuentan como observación. Tampoco los intentos que terminan después de la ventana pedida.
- **Pasada nativa corta con el arnés actual:** pendiente. La pasada breve del 2026-12-28 08:26 UTC (4,6 minutos observados, sin errores) usó una versión anterior del arnés, que contaba también el tiempo posterior a la ventana. Las comprobaciones añadidas después solo se han probado en simulación.
- **Arranque en frío** con perfil vacío: no medido. Requiere un perfil inexistente y `--cierres-tempranos 0`.
- **Barra de sesión** (#288): no cubierta por esta batería.
- **macOS:** mismo recorrido y mediciones, pendiente (#292).
- **Diálogos nativos de archivo** (RF-28): solo se pueden validar a mano.
- **Asesor TypeSafe** (RF-06, #284): bloqueado por credenciales (#173, #174).
- **Integraciones con credenciales externas** (Coolify, Cloudflare, TypeSafe): bloqueadas (#173, #174).
- **Turno de agente con proveedor real:** fuera de esta batería, para no consumir cuota. `codex app-server` sí estuvo activo.

## 7. Pasada corta A/B de Larry (#318)

`--larry-fases` ejecuta solo el recorrido de Larry. Usa el mismo fixture de
20 000 líneas y las mismas guardas del arnés general. Cada variante arranca un
documento nuevo, mide la primera apertura de Larry y repite en caliente en ese
mismo documento, con la hoja ya montada. «Fría» se refiere a la vista. El perfil
aislado y las cachés del sistema pueden tener uso previo. Un arranque previo
configura la raíz de prueba y se cierra antes del A/B. Por defecto se empieza
con transiciones. `--larry-reducido-primero` invierte el orden para una segunda
pasada. El recorrido completo estima unos cinco minutos, según la cadencia de
CIM y la carga del equipo. La sonda limpia y la compilación se hacen aparte.

### Ejecutar en Windows

Desde la raíz del worktree, con Node 26 y el equipo quieto. El JSON superpuesto
cambia el identificador de esta compilación. `--no-bundle` genera el ejecutable
de prueba en el worktree.

```powershell
$base = 'C:\filigranas-validacion-318'
$idValidacion = 'com.filigranas.ide.validacion.318'
New-Item -ItemType Directory -Force -Path $base | Out-Null
$configValidacion = Join-Path $base 'tauri-validacion.json'
@{ identifier = $idValidacion } | ConvertTo-Json -Compress | Set-Content -Encoding ascii $configValidacion

pnpm install --frozen-lockfile
pnpm tauri build --no-bundle --config $configValidacion
$exeValidacion = (Resolve-Path 'src-tauri/target/release/filigranas.exe').Path

node scripts/validacion-v41/nativo-windows-suelo-webview2.mjs --exe $exeValidacion --identificador $idValidacion --reposo 60 --salida "$base\suelo.json"
node scripts/validacion-v41/nativo-windows-medir.mjs --larry-fases --exe $exeValidacion --identificador $idValidacion --trabajo "$base\pasada-a" --suelo-webview2 "$base\suelo.json" --salida "$base\larry-a.json"
```

Para repetir, usa otro nombre de `--trabajo` y de `--salida`. Se puede reutilizar
la sonda del mismo binario y runtime. Puedes omitir `--suelo-webview2` para
diagnosticar procesos y fluidez. En ese caso el consumo propio queda sin calcular.
El resultado mantiene la fórmula de referencia, núcleo + WebView2 − WebView2 en
`about:blank` limpio, sobre working set privado. Los valores salen de una misma
muestra, incluso al calcular el máximo. Se conservan el esquema y el recorrido
anteriores cuando se ejecuta sin `--larry-fases`.

### Leer el resultado

- **Memoria.** `larryFases` separa reposo, abrir Larry, entrar en Cambios, primer
  pintado, desplazamiento, ocultar Larry, salir de Cambios y cambiar de proyecto.
  El registro ya está activo antes de Cambios. El archivo se selecciona
  automáticamente. Se espera a que aparezca el diff y pasan dos rAF para dar
  oportunidad al pintado. Es un indicador de pintado de la vista, sin confirmación
  del compositor. Entrar en Cambios y primer pintado se anclan a instantes
  distintos y los hitos a 1 y 5 s pueden solaparse. El máximo de «entrar»
  solo usa consultas completadas antes de la marca de pintado. Se cuentan
  aparte las consultas que cruzan el límite. Si ninguna cabe en esa ventana,
  se conserva la falta de un máximo atribuible. Tras salir de Cambios se
  cierra Larry antes de cambiar de proyecto para conservar la misma
  condición de partida en el recorrido caliente. Al cerrar la primera
  variante se vuelve a seleccionar el fixture para el siguiente arranque.
- **Contadores.** Cada fase registra el máximo observado por PID y fecha de
  creación, working set privado y bytes privados, y la primera consulta que
  empieza a partir de 1 y 5 s. El desglose incluye todos los procesos de
  WebView2, también los auxiliares. Solo el reposo final registra 60 s. Se
  vuelve a `diff-grande` con Larry oculto para ambos reposos. El final conserva
  el historial de uso del recorrido.
  Cada lectura incluye el inicio y fin reales de la consulta. Una lectura que
  acaba más de 2,5 s después de su hito se rechaza. CIM se consulta en un hilo
  separado del controlador CDP, con una sola lectura en vuelo. El máximo
  observado incluye la ventana en la que se leyó y depende de la resolución de
  ese muestreo. El heap JS de entrada en Cambios se consulta justo después
  de la marca de pintado, antes de esperar los hitos CIM, y conserva el
  retraso observado. Para las demás fases se lee al cerrar la toma. El GC
  final añade una lectura de heap para contrastarla con el working set y la GPU.
- **A/B.** CDP emula `prefers-reduced-motion`. `openTool()` pasa por
  [la función de transiciones](../../src/next3/store.ts#L18), que omite
  `startViewTransition` con `reduce`. [La regla CSS](../../src/next3/styles.css#L774)
  cubre también la transición de la hoja de [320 ms](../../src/next3/styles.css#L131).
  El arnés comprueba el media query y la duración CSS efectiva de la hoja.
  Las dos variantes dan el mismo margen de 400 ms a la selección de proyecto
  y a la reapertura o cierre de preparación de Larry. Antes de medir se
  esperan dos cuadros, el fin de las animaciones finitas y otros dos cuadros.
- **Fluidez.** Reposo, apertura de Larry, apertura del diff y desplazamiento
  tienen ventanas rAF distintas. La apertura de Larry incluye la transición completa.
  Se registran el p95, el máximo y los intervalos
  sobre 16,7 ms. Los fotogramas perdidos se estiman redondeando cada intervalo
  a múltiplos de la mediana rAF del reposo de esa vista. Antes de medir el
  desplazamiento, se abre un pliegue para que el área haga scroll incluso en
  una ventana alta. Esa expansión se registra por separado. Se verifica el
  desplazamiento del propio `<pre>`.
- **Pruebas sin abrir la aplicación.**
  `node --experimental-strip-types --test tests/larryFasesMemoria.test.ts`.
