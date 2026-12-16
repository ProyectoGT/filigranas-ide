# NF-01 · Línea base y presupuestos de trabajo

2026-12-03 · base `f6abf6d` · macOS arm64 · Chrome · núcleo simulado.

Estos son presupuestos técnicos provisionales propuestos para orientar desarrollo y detectar regresiones; no sustituyen los criterios T00–T123 ausentes. Una muestra no acredita percentiles entre ejecuciones ni cumplimiento nativo. Reconciliar con el original completo antes de certificar NF-01 o gates.

| Dimensión | Línea base observada | Presupuesto provisional / siguiente medición |
|---|---|---|
| Streaming UI | 6 sesiones, 20 mensajes por sesión, 300 eventos/s, 6 s; p95 retraso 9 ms, máximo 21 ms, 0 tareas largas | Conservar 6/6 clics y 0 errores; umbral existente del ensayo `--max-bloqueo 0.35` es un detector grueso, no objetivo de fluidez final. Repetir 3 veces en reposo y cargar historial mayor antes de fijar p95 nativo. |
| Navegación con trabajo activo | 6/6 cambios de destino mientras emiten fixtures | Cero cancelaciones/pérdidas por navegación; medir latencia clic→vista y conservar selección bajo respuestas tardías. Pruebas sobre bridge real no acreditan proveedor real. |
| Integridad | 291 tests Rust del corte C0 / 20 externas ignoradas; rollback tardío y restore de backup WAL correctos | Cero pérdida de registros ni avance de versión al fallar; 0 escrituras al abrir esquema futuro. Mantener pruebas de apertura nueva y previa por cada nueva migración. |
| Búfer de stream | Antes, hasta 4000 eventos por sesión solo mientras desmontada; corte S1 propone fragmento continuo con gap explícito | Falta presupuesto por bytes y límite agregado por perfil. No declarar estable a 1/8 h hasta medir RSS/heap, sesiones archivadas y liberación de listeners. |
| Memoria / procesos / PTY | Desconocido en aplicación nativa para este HEAD | Medir reposo y 1/6 sesiones, terminales, navegación y cierre; no inventar MB ni tolerancia. Registrar versión OS, CPU/RAM, perfil sintético y procesos reales. |
| Apertura / restauración | Sin medición nativa actual | Medir perfil pequeño/grande, con/sin migración; separar backup/integrity_check del arranque habitual. No repetir copia en esquema actual. |
| Runtime aislado / Remote / QA | No ensayados realmente | Medir RAM/disco, framing, reconexión y latencia antes de habilitar capacidades. `docker` presente no acredita Docker Sandboxes. |
| Tokens / coste | Sin fixture A/B actual | TK-02 propone ≥20% menos entrada redundante, conservando aceptación y originales. Conservar desconocido distinto de 0; no inventar coste de modelos. |

Reproducción y datos crudos de esta muestra: [registro maestro §6](IMPLEMENTACION_Y_EVIDENCIAS.md#6-evidencias-activas-de-c0), [streaming.json](evidencias/2026-12-03-macos/streaming.json). No se ha ejecutado soak nativo ni benchmark comparativo Orca/VS Code. Las medidas del semáforo macOS permanecen en su norma vigente; este corte no cambia ventana, Tauri ni CSS.

## T53 · Editor, diff de Git y terminal en Windows

El recorrido automatizado abre el mismo `README.md` modificado en el repositorio sintético `alfa`, verifica ambas versiones del diff de Git y comprueba la salida de `type README.md` en la PTY de cada editor. La pulsación del archivo y del diff se mide desde el clic hasta que el contenido aparece en Monaco. El terminal se mide desde la entrega de la orden a xterm hasta que se detecta el texto de salida. El sondeo se realiza aproximadamente cada 50 ms. En VS Code se desactiva la aceleración del terminal para leer su salida en el DOM. En Filigranas se consulta el búfer mediante la búsqueda de xterm con su configuración nativa.

La prueba usa WebView2 y las interfaces del binario Tauri de desarrollo de Filigranas. VS Code usa el ejecutable de escritorio instalado y un perfil temporal por pasada, con extensiones de usuario deshabilitadas. El primer arranque y el reinicio de Filigranas comparten su perfil de ensayo y el servidor Vite. Los dos perfiles de VS Code parten vacíos. Los tiempos de proceso a interfaz preparada de VS Code se conservan en el JSON como diagnóstico, porque el arranque de Filigranas incluye una preparación distinta antes de mostrar la interfaz.

Para reproducir en Windows, usar Node 26 y el [binario WebView2 aislado](../validacion-v41/persistencia.md#reproducción-del-recorrido-webview2), con la ventana de Tauri visible para T53. Definir `FILIGRANAS_H5_T53_CODE_EXE` con la ruta absoluta de `Code.exe` y ejecutar el arnés de WebView2 desde la raíz con un perfil de ensayo libre. El arnés inicia ambos editores de forma sucesiva, verifica el cierre de los procesos observados y escribe `t53-editor-terminal-git.json` en la ruta que imprime. El JSON contiene muestras en bytes, versiones, tamaños de vista y huellas SHA-256 del binario, el archivo de ensayo y los arneses. [CLI oficial de VS Code](https://code.visualstudio.com/docs/configure/command-line#_isolating-vs-code-instances)

```powershell
$env:FILIGRANAS_H5_T53_CODE_EXE = Join-Path (Split-Path (Split-Path (Get-Command code).Source)) 'Code.exe'
node scripts/validacion-v41/windows-h5-nativo.mjs src-tauri/target/h5-webview/filigranas-h5.exe
```

### Muestra con ambas ventanas visibles

16 de diciembre de 2026. Windows 11 Pro x64, compilación 26300, Intel Core i7-1355U (10 núcleos, 12 hilos), 31,7 GiB de RAM. Vistas de 1.440 × 900. Filigranas `8a148e2` con WebView2 159, binario SHA-256 `94c92d7610a1aba17d884af71dc9463780c2068439e1a4b1ab4887d6eb101355`. VS Code 1.151.0 con Chromium 150.0.7871.250.

| Aplicación y pasada | Abrir archivo (ms) | Abrir diff (ms) | Comando → salida (ms) | RSS raíz (MiB) | Suma RSS del árbol (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Filigranas, primera | 2.420 | 127 | 59 | 58,9 | 878,7 |
| Filigranas, reinicio | 331 | 110 | 60 | 47,9 | 916,9 |
| VS Code, primer perfil | 392 | 556 | 85 | 223,9 | 2.702,1 |
| VS Code, segundo perfil | 376 | 743 | 94 | 223,0 | 2.685,3 |

En Filigranas se abrió `README.md` desde Archivos y su diff desde **Cambios**. En VS Code el diff se abrió desde la lista que muestra Control de código fuente después de `Ctrl+Shift+G`. El tiempo de poblar esa lista fue 2.663 y 2.269 ms y se registra aparte del clic que abre el diff. En ambos terminales se entregó la misma orden mediante un evento de pegado local. El arnés verificó las dos versiones del archivo, la salida de `cmd`, la huella intacta del archivo de ensayo y el cierre de los árboles de proceso observados. Filigranas también pasó sus 30 comprobaciones de aislamiento y persistencia en arranque y reinicio.

Los totales proceden de una captura de memoria con cada aplicación abierta y pueden sumar páginas compartidas varias veces. La primera toma coincidió con la preparación del checkout de Orca. La tabla usa la repetición posterior, con esa operación ya terminada. El servidor de desarrollo de Filigranas carga módulos bajo demanda y VS Code usa su binario de distribución. Las cifras son observaciones del recorrido y del entorno descritos. Quedan pendientes Orca, el tiempo de retomar el mismo objetivo entre worktrees, la comparación de errores de contexto y una referencia nativa para macOS antes de cerrar T53. La fuente de Orca quedó fijada a `v1.4.312` (`9e391d9`) en un checkout temporal. Se verificaron Node 24.24.0, Bun 1.4.5 y el gestor fijado pnpm 12.18.0. El primer build falló en `@vscode/windows-process-tree`: MSBuild devolvió C1083 al abrir `napi-inl.deprecated.h`, que estaba presente en una ruta de 268 caracteres. El revisor automático bloqueó el reintento con una ruta más corta porque vuelve a ejecutar scripts de dependencias de terceros. La ejecución de Orca y sus mediciones quedan pendientes de autorización. [Entorno de desarrollo de Orca](https://github.com/stablyai/orca/blob/v1.4.312/docs/development.md)
