# Terminal v4.1 · Compatibilidad medida: GPU, Sixel, Kitty, Unicode 11 y búsqueda

**Ref.** RF-16 · CA-04 · CA-05 · Refs #172 #175 #170 · **Decisión DEC-01: habilitada la vía GPU con caída limpia; este documento mide lo que de verdad funciona.**
**Fecha:** 14 de diciembre de 2026 · **Plataforma:** macOS 27.2.1 (arm64, Apple M4) · **Base:** `d0e5d9f` (origin/main).
**Autor de la medición:** GLM-5.3 (opencode-go/glm-5.3), confirmado desde el recibo del despacho.

## Qué cambió respecto a la medición anterior (#213)

La medición anterior (PR #213) midió el terminal *tal cual estaba* y encontró: Kitty y Sixel sin
negociar ni pintar, DA1 sin `;4;`, renderer DOM sin GPU, emoji de ancho 1 y sin búsqueda. Este cambio
habilita en `src/next3/ui/terminals.ts` (y mide) exactamente lo que faltaba:

| Pieza | Cómo está cableada |
| --- | --- |
| **WebGL (GPU)** | `@xterm/addon-webgl` 0.19.0. `WebglAddon` con `onContextLoss` → `dispose()` del addon: xterm restituye su renderer DOM solo, sin perder buffer ni bytes del PTY. El estado real (`webgl`/`dom` + `webglContextLost`) queda en `__filTerm.state(...)`: no se declara GPU que el entorno no dio. |
| **Sixel + iTerm** | `@xterm/addon-image` 0.9.0 con `sixelSupport: true`, `iipSupport: true` y límites seguros: `pixelLimit` 4 Mpx, `storageLimit` 64 MB (FIFO), `sixelSizeLimit`/`iipSizeLimit` 10 MB. Con sixel activo, DA1 anuncia `;4;` y responde XTSMGRAPHICS; además activa los reportes de tamaño (CSI 14t/16t/18t). |
| **Kitty Graphics** | Nuevo `src/next3/ui/kittyGraphics.ts`: xterm 6 no expone handler APC (sus typings lo dicen), así que envuelve el flujo **antes** de `term.write(...)`. Extrae `ESC _ G … ESC \` (o BEL), soporta paquetes partidos entre lecturas del PTY, deja intacto cualquier byte ajeno (otros APC incluidos, reexpedidos byte a byte) y responde por la entrada del PTY. |
| **Unicode 11** | `@xterm/addon-unicode11` 0.9.0 con `term.unicode.activeVersion = '11'` (requiere `allowProposedApi`, ahora activo): `👍` mide ancho 2. |
| **Búsqueda** | `@xterm/addon-search` 0.16.0 expuesto como `__filTerm.search(project, session, pane)` → `findNext`, `findPrevious`, `clearDecorations`, seguros aunque el addon aún no haya cargado. |

**Kitty Graphics, detalle del cableado medido** (límites por defecto en `kittyGraphics.ts`:
`maxDimension` 4096, `maxPixelsPerImage` 1 Mpx, `maxImages` 48 con expulsión FIFO,
`maxTotalPixels` 4 Mpx, `controlLimit` 4096 y `payloadLimit` 2 M chars — payload mayor se descarta y
responde `EINVAL:payload`, sin OOM):

- Envolvente `ESC _ G <claves>[;<base64>] ESC \` (BEL también cierra). Acciones: `a=q` valida sin
  pintar y responde `\x1b_Gi=31;OK\x1b\\`; `a=t` transmite y almacena; `a=T` (por defecto) además
  pinta en la celda del cursor sobre la capa superpuesta `fil-kitty-layer`; `a=p,i=` repinta por id;
  `a=d` borra (`d=a`/`A` todas, `d=i`/`I` por id, `d=c`/`C` en la celda del cursor) sin respuesta,
  como en la referencia. Formatos `f=32` RGBA (por defecto), `f=24` RGB y `f=100` PNG (decodifica
  en segundo plano y pinta al terminar, con la celda medida al transmitir). `t=d` directo; fragmentos
  `m=1 … m=0` con una sola transmisión en vuelo. Silencio: `q=1` suprime OK, `q=2` suprime OK y
  errores; `q=0` (por defecto) responde `OK` y `EINVAL:<motivo>`.
- RIS (`ESC c`) limpia caché, pintados y capa; `dispose()` del terminal también.

## Qué se mide y con qué

Arnés (opt-in, reproducible, en `scripts/validacion-v41/`), mismo esqueleto que #213 con el óptico
y las sondas corregidas:

| Pieza | Papel |
| --- | --- |
| `terminal-arnez.html` | Carga el mismo build de xterm.js del `package.json` con **exactamente los addons y opciones del producto** (fit, image, webgl, unicode11, search) y la clase real `KittyGraphics`, transpilada de `src/next3/ui/kittyGraphics.ts`. Toda escritura pasa por el envoltorio kitty; las respuestas vuelven por el canal de entrada (captura `onData` en la fase «directo», relé HTTP→PTY en la fase «vivo»). |
| `terminal-relay.mjs` + `terminal-pty.py` | **Transporte controlado y etiquetado**: sustituye el IPC de Tauri por HTTP en 127.0.0.1 y `portable-pty` por el PTY del kernel macOS con la misma llamada `TIOCSWINSZ`. Sin cambios. |
| `terminal-sonda.py` | Corre **dentro** del PTY real. Corregidas las dos sondas kitty del encargo: la consulta pasa a la forma estándar del spec (`\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\`, antes enviaba `q=1,a=T,m=1`) y la imagen 8×8 pasa a declarar `f=32` con RGBA de 4 bytes por píxel y `q=1` (antes declaraba `f=24`). Añadida `kitty_query_q1` para medir la supresión. Las demás consultas intactas. |
| `terminal-tui.py` | TUI real ncurses con SIGWINCH. Sin cambios. |
| `terminal-medir.mjs` | Óptico: transpila `kittyGraphics.ts` (vite/oxc, sin dependencias nuevas), lo inyecta en el marcador KITTY del arnés (IIFE, sin fugas de globales), reescribe los assets a `file://`, arranca relé + Chrome headless (perfil temporal propio), recoge `window.__resultado` + captura + transcript, **evalúa 24 criterios en verde y sale con código 1 si alguno falla**. |

Reproducción: `node scripts/validacion-v41/terminal-medir.mjs` (opcional `--headed`). No toca el
checkout principal, no crea `.app`, no cambia shell, fuentes ni credenciales del sistema.
Evidencia de la ejecución medida: `captura-terminal.png`, `transcript-pty.bin` y
`resultado-terminal.json` (crudo copiado en `docs/validacion-v41/terminal-resultado.json`).

## Resultado real de esta ejecución (14-dic-2026)

**`node scripts/validacion-v41/terminal-medir.mjs` → «verde: 24/24 criterios», código de salida 0.**
Renderer del terminal en headless Chrome 159: **WebGL activo** (`ANGLE (Apple, ANGLE Metal
Renderer: Apple M4)`); pérdida de contexto forzada con `WEBGL_lose_context` → `onContextLoss` →
renderer DOM restituido (22 filas DOM) y la sesión siguió viva (`SESION-VIVA-TRAS-CAIDA` visible).

Todo lo siguiente está **medido dos veces** (fase «directo» inyectando bytes al emulador, y fase
«vivo» con las mismas consultas lanzadas por un proceso real dentro de un PTY del kernel):

| Protocolo | Antes (#213) | Ahora (medido) |
| --- | --- | --- |
| **Kitty Graphics** | Sin respuesta; bytes consumidos en silencio; 0 lienzos. | Consulta estándar `a=q` → `\x1b_Gi=31;OK\x1b\\` (directo **y por el PTY real**: la sonda la lee de su stdin). `q=1` y `q=2` suprimen (respuesta null, también por PTY). `f=99` → `\x1b_Gi=36;EINVAL:f\x1b\\`. RGBA `f=32` 8×8 → `OK` + **64 píxeles magenta** pintados en `fil-kitty-layer`; RGB `f=24` → `OK` + 64 px; PNG `f=100` → `OK` + píxeles tras decodificar; fragmentos `m=1…m=0` → `OK` + píxeles; APC partido entre lecturas → `OK`; APC ajeno (`ESC _ @…`) pasa intacto y el texto posterior sigue visible; `a=d,d=a` sin respuesta, capa vaciada y caché a 0. |
| **Sixel** | DA1 `\x1b[?1;2c` (sin `;4;`); XTSMGRAPHICS sin respuesta; imagen sin pintar. | DA1 `\x1b[?62;4;9;22c` (**anuncia `;4;**`, directo y por PTY); XTSMGRAPHICS `\x1b[?2;0;602;330S` (y `\x1b[?2;0;600;374S` por PTY); imagen Sixel 8×8 real → **64 píxeles magenta** en la capa `xterm-image-layer` del addon. |
| **Renderer / GPU** | DOM sin GPU; WebGL disponible en el navegador pero sin usar. | **WebGL activo** con `WebglAddon` (Metal). Pérdida de contexto → caída limpia al renderer DOM medida (`aplicado: true`, 22 filas DOM, sesión viva, sin perder bytes). Registro fiel: `rendererTerminal: webgl`, y `dom` si el entorno no da WebGL2. |
| **Unicode** | Emoji `👍` ancho 1; familia ZWJ en 4 celdas sueltas. | Con Unicode 11: **`👍` ancho 2** (celda de continuación ancho 0 correcta); familia ZWJ `👨‍👩‍👧‍👦` = 8 celdas (2 por miembro); CJK y combinados igual de bien. PUA de Nerd Fonts sin cambio (fuente embebida subconjunto latino). |
| **Búsqueda** | No existía. | `SearchAddon` real: `findNext('aguja')` → true, `findNext('inexistente')` → false, `clearDecorations()` ok. En el producto: `__filTerm.search(...)` por panel. |
| **Tamaño de ventana** | `18t`/`14t` sin respuesta (`windowOptions` desactivado). | ImageAddon los activa: `\x1b[8;22;80t` y `\x1b[4;330;602t` (por PTY: `\x1b[8;22;80t`, `\x1b[4;374;600t`). |
| **True color 24 bits** | Exacto por celda y píxel. | Sin cambio, sigue verde: `0xFF00FF`, `0x0A141E`, color 256 como paleta. |
| **TUI / resize** | Pantalla alternativa, SIGWINCH 80×22→46×14 verificado por el hijo. | Sin cambio, sigue verde: TUI-LISTO/TUI-REDIM/TUI-FIN; reflow exacto 80→40. |

Cifras de negociación de referencia (crudo, fase directo / fase PTY): CPR `\x1b[6n` → `\x1b[4;1R`;
DA2 `\x1b[>0;276;0c`; DA3 sin respuesta; OSC 11 → `\x1b]11;rgb:0000/0000/0000`; DECRQM
`?1049/?2004/?2026` → `…;2$y`. Contadores kitty al final del arnés: `responses: 7, dropped: 0`.

## Pruebas

- `node --experimental-strip-types --test tests/terminalContext.test.ts` (20 pruebas, nodo):
  cableado sin DOM — WebGL con caída por `onContextLoss` sin tocar el PTY, opciones de ImageAddon,
  Unicode 11, `__filTerm.search`, kitty q=0/q=1/q=2, EINVAL, RGBA/RGB/PNG, fragmentos `m=1`,
  APC partido entre lecturas, ESC suelto reconstituido, APC ajeno intacto, borrado `d=a`/`d=i`,
  RIS, límites estrictos y limpieza sin fugas.
- `node --experimental-strip-types --test tests/terminalUiMontaje.test.ts` (2 pruebas, Chromium
  headless real sobre IPC Tauri controlado): (1) montaje A→B→A sin GPU → caída fiel al DOM con
  tema reactivo, resize, inflight y exit; (2) **con GPU**: WebGL real, pérdida de contexto forzada
  (`WEBGL_lose_context`) → DOM con sesión viva, Kitty por el cableado real (q=0/1/2, RGBA/RGB/PNG,
  chunked, APC partido/ajeno, delete), Sixel con DA1 `;4;` + píxeles, XTSMGRAPHICS, 18t, Unicode 11
  medido por CPR (`\x1b[1;3R` tras `👍`), búsqueda y `dispose()` sin fugas de DOM/estado/PTY.
- `pnpm test` completo: **386 pruebas, 0 fallos, 1 skip opt-in preexistente** (`browserQaRuntime`
  exige `FILIGRANAS_REAL_BROWSER_QA=1`; ninguna prueba nueva usa skip).

## Límites de esta medición (N/V)

- **WKWebView (Tauri) con GPU nativa**: N/V. El arnés mide Chromium headless (`--headless=new`,
  ANGLE Metal real en este Mac, no SwiftShader). El render WebGL **dentro del WKWebView** de la app
  empaquetada no se ha medido; el cableado es el mismo (`WebglAddon` tras `term.open`), y si
  WKWebView no da WebGL2 la caída al renderer DOM está medida en las pruebas. Falta la medición
  visual en la app real.
- **Windows**: ver el [ensayo nativo posterior](#webview2-nativo-en-windows).
- **Linux**: N/V.
- **SSH en host real**: N/V. El byte-stream por SSH no se ha medido; la negociación kitty/sixel se
  midió por PTY local completa (proceso → PTY → emulador → respuesta → PTY → proceso).
- **Fuentes Nerd Fonts externas**: N/V. La Geist Mono embebida sigue siendo un subconjunto latino
  sin PUA; los glifos Nerd dependen de la reserva del sistema (sin cambio respecto a #213).
- **Rendimiento (CA-10)**: esta es una medición de compatibilidad de protocolos; sin benchmarks de
  CPU/RAM/latencia del renderer WebGL frente a DOM (pendiente de medición propia).
- **Kitty, lo no cubierto**: colocación virtual (`x=`/`y=`, `c=`), composición (`C=O`), compresión
  (`o=z`), animaciones (`a=f`) y `d=n`/`d=p`/`d=f` no están implementados; los bytes que los usen
  reciben `EINVAL` o se ignoran sin ensuciar la pantalla. El borrado responde en silencio (como en
  la referencia) y `d=c` opera sobre la celda del cursor de la capa propia.

## Conclusión de RF-16 / DEC-01

Habilitado y medido con arnés real: GPU WebGL con caída limpia al DOM, Sixel anunciado por DA1
(`;4;`) y pintado por píxel, Kitty Graphics negociado y pintado por el camino completo del PTY,
Unicode 11 (emoji ancho 2) y búsqueda expuesta de forma segura. El contrato base (PTY, true color,
TUI, resize con SIGWINCH, pantalla alternativa, reflow) sigue verde. Quedan como N/V: WKWebView
nativa, Linux, SSH real, Nerd Fonts externas y el benchmark de rendimiento del renderer.

## WebView2 nativo en Windows

Se ejecutó RF-16 en Windows 11 Pro (compilación 26300) con WebView2, un perfil sintético aislado y
dos proyectos. Cada variante completó 21 comprobaciones en el primer arranque y 21 tras reiniciar.
En las tres, xterm usó WebGL con ANGLE sobre Intel Iris Xe y Direct3D 11. La pérdida de contexto forzada
activó el render DOM y conservó el RGB exacto `rgb(1, 183, 211)`. El emoji llegó por ConPTY y se encontró
con la búsqueda de xterm. Al volver al proyecto se conservaron el terminal y su búfer. Tras salir
del shell, la interfaz abrió otra PTY en el mismo proyecto.

| Variante | Kitty APC recibido | Sixel DCS recibido | Píxeles magenta por imagen y arranque |
| --- | --- | --- | --- |
| ConPTY del sistema (`conhost.exe` 10.0.26100.9949) | No | No | 0 |
| ConPTY de la compilación 1.25.2603.03002, en una copia de ensayo | Sí | Sí | 64 de 64 |
| ConPTY estable 1.25.261109001 de NuGet, en una copia de ensayo | Sí | Sí | 64 de 64 |

Las tres variantes usaron el mismo ejecutable de ensayo (SHA-256
`94c92d7610a1aba17d884af71dc9463780c2068439e1a4b1ab4887d6eb101355`). El contraste inicial usó los
dos componentes firmados de Microsoft presentes en la instalación local de VS Code. El ensayo
posterior usó el paquete x64 de [Microsoft.Windows.Console.ConPTY 1.25.261109001](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY/1.25.261109001),
publicado por Microsoft con licencia MIT. Se verificó Authenticode en los dos archivos y la ruta,
versión y huella de la DLL cargada por Filigranas en ambos arranques.

| Archivo oficial | SHA-256 |
| --- | --- |
| Paquete NuGet | `3D77F535DF848E44225C2A8912AC844FECB23F3057732B639F3034B587496F09` |
| `runtimes/win-x64/native/conpty.dll` | `E971856F89748DC3B458125E9AFDD79B5E9574A7C937676116D3CBBD3B71F492` |
| `build/native/runtimes/x64/OpenConsole.exe` | `B17E48B07EF153B420F0A6E178BACD31FB4C3390E21AE746586213FC0719A775` |

Para reproducir el ensayo, prepara [el binario de WebView2 con perfil aislado](persistencia.md#7-ensayo-nativo-de-windows-y-ampliación-a-sqlite-v2)
y ejecuta desde la raíz con Python 3 y Node disponibles. Para el contraste, usa otra carpeta de ensayo
con una copia de ese binario, deja junto a él ambos archivos x64 del paquete oficial tras comprobar
sus hashes y firmas, y activa `FILIGRANAS_H5_TERMINAL_SIDECAR=1`. Usa un perfil nuevo en cada variante.

```powershell
$env:FILIGRANAS_H5_TERMINAL_PYTHON = (Get-Command python).Source
node scripts/validacion-v41/windows-h5-nativo.mjs src-tauri/target/h5-webview/filigranas-h5.exe
```

El arnés indica la ubicación de `terminal-webview2.json`. El informe registra qué secuencias de
protocolo llegaron por ConPTY, los píxeles, el renderer, la transición tras perder WebGL y la DLL
cargada. Con `FILIGRANAS_H5_TERMINAL_SIDECAR=1` exige ambas secuencias y 64 píxeles de cada imagen en
los dos arranques.

También se generó un NSIS x64 de ensayo sin firma con `pnpm tauri bundle --debug --bundles nsis`,
una configuración local que asignó los dos recursos oficiales a sus nombres de archivo y el
ejecutable con identificador de ensayo. El instalador resultante mide 9.414.085 bytes y su SHA-256
es `4ad3cf4be4996216f2b3663c74b551778c37429b4aa75c60a67d05e2cf62b541`. El script NSIS generado incluye
los dos archivos junto al ejecutable en `$INSTDIR` y los elimina al desinstalar.

### Extracción, instalación y desinstalación del NSIS de ensayo

Se extrajeron `filigranas.exe`, `conpty.dll` y `OpenConsole.exe` directamente del NSIS con
[7-Zip 26.06](https://github.com/ip7z/7zip/releases/tag/26.06). Los dos componentes oficiales
conservaban las huellas de la tabla anterior y su firma Authenticode válida de Microsoft.
El ejecutable extraído tiene SHA-256
`93fa8521970275efe6e7fdbe895060ab1199d7b2918ddd264b36924a38985e71`. Difiere del binario
de entrada en los tres bytes del marcador de formato que Tauri parcheó de `UNK` a `NSS`.

Se repitió el arnés del commit `dbb38cc` primero desde la extracción y después desde una instalación
para el usuario actual con `/S /D=<carpeta-temporal-nueva>`, identidad `Filigranas H5 ensayo`
y perfil sintético. Se verificaron el destino registrado y las tres huellas de los binarios instalados.

| Ejecución | Primer arranque | Reinicio | Kitty y Sixel por arranque |
| --- | --- | --- | --- |
| Binario extraído | 21/21 | 21/21 | 64 de 64 píxeles por protocolo |
| Binario instalado | 21/21 | 21/21 | 64 de 64 píxeles por protocolo |

En ambos casos se comprobó la DLL cargada desde la carpeta del ejecutable y la caída de WebGL
a DOM. Tras `uninstall.exe /S` desaparecieron los tres binarios, el desinstalador y la entrada de
aplicaciones instaladas. El desinstalador conservó la preferencia del último directorio de
instalación. Se verificó que esa clave contenía únicamente la ruta temporal del ensayo y se
retiró. El perfil sintético se conservó como evidencia.

El [flujo de instaladores](../../.github/workflows/installers.yml) prepara este paquete oficial
en Windows x64 antes de la compilación, verifica la huella del paquete y las huellas y firmas
de los dos binarios, e incluye la licencia MIT en `licenses/`. El NSIS local generado con
esa configuración contiene los tres archivos y conserva los recursos existentes de Tauri.
Su SHA-256 es `8d42ae4473915756c94a6690ca38c87d8e7f7c73937f679fbfc4306c41979bab`.
Se verificaron los archivos extraídos y se comprobó que un paquete alterado se rechaza antes
de extraerlo.

Quedan pendientes ejecutar el flujo de publicación autenticado, verificar el instalador firmado
en un Windows limpio, comprobar la actualización real y repetir las pruebas con WKWebView, Linux
y SSH en un host real.
