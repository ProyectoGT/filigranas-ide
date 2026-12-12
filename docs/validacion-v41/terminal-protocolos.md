# Terminal v4.1 · Compatibilidad medida del terminal actual

**Ref.** RF-16 · CA-10 · Refs #172 · **Decisión DEC-01: sigue pendiente; este documento solo mide, no elige motor.**
**Fecha:** 13 de diciembre de 2026 · **Plataforma:** macOS 27.2.1 (arm64, Apple M4) · **Base:** `f90e25c` (origin/main).
**Autor de la medición:** GLM-5.3 (opencode-go), confirmado desde el recibo del despacho; sin esfuerzo ajustable documentado.

## Qué se midió y con qué

El requisito pide **probar el renderer real antes de elegir motor** (RF-16) y **medir compatibilidad
Kitty/Sixel… antes de decidir** (DEC-01). El «terminal actual» es el de la aplicación:
`@xterm/xterm` 6.0.0 + `@xterm/addon-fit` 0.11.0 en el frontend, PTY de `portable-pty` en
`src-tauri/src/pty.rs` (solo lectura), con `TERM=xterm-256color` y `COLORTERM=truecolor`.

Arnés (opt-in, reproducible, en `scripts/validacion-v41/`):

| Pieza | Papel |
| --- | --- |
| `terminal-arnez.html` | Carga el mismo build de xterm.js del `package.json` y la misma fuente embebida (`src/styles/fonts.css`) que usa `src/next3/ui/terminals.ts`, con las mismas opciones de `Terminal`. |
| `terminal-relay.mjs` + `terminal-pty.py` | **Transporte controlado y etiquetado**: sustituye el canal IPC de Tauri por HTTP en 127.0.0.1 y `portable-pty` por el PTY del kernel macOS con la misma llamada `TIOCSWINSZ`. El relé de `pty.rs` es transparente en bytes (reenvío crudo con separación UTF-8 en `decode`, con pruebas propias en el módulo). |
| `terminal-sonda.py` | Corre **dentro** del PTY real: envía las consultas y lee en su stdin las respuestas que genera el emulador. La negociación se mide por el camino completo (proceso → PTY → emulador → respuesta → PTY → proceso), no por un mock. |
| `terminal-tui.py` | TUI real con ncurses (curses de la stdlib): marco en pantalla alternativa y redibujo por `SIGWINCH` con `os.get_terminal_size` + `curses.resizeterm`. |
| `terminal-medir.mjs` | Óptico: arranca relé + Chrome headless (perfil temporal propio, no el del usuario), recoge `window.__resultado` por CDP, guarda transcript del PTY y una captura. |

Reproducción: `node scripts/validacion-v41/terminal-medir.mjs` (opcional `--headed`). No toca el
checkout principal, no crea `.app`, no cambia shell, fuentes ni credenciales del sistema.
Evidencia de esa ejecución: `terminal-captura.png` (visual) y `terminal-resultado.json` (crudo).

## Resultados por protocolo

Salvo indicación, todo lo siguiente está **medido dos veces**: en la fase «directo» (bytes
inyectados al emulador; respuestas capturadas por `onData`, celdas leídas del buffer) y en la fase
«vivo» (las mismas consultas lanzadas por un proceso real dentro de un PTY del kernel, con las
respuestas leídas por ese proceso). Respuestas en crudo, no interpretadas.

| Protocolo | Negociación medida | Render/presentación medida | Estado |
| --- | --- | --- | --- |
| **Kitty Graphics** | `\x1b_Gi=31,q=1,…\x1b\\` (consulta de soporte): **sin respuesta**. Transmisión de imagen 8×8 RGBA con `q=1`: **sin respuesta**. La secuencia se consume en silencio: la pantalla queda limpia (sin basura). | Sin imagen: 0 lienzos, 0 `img`, ningún elemento nuevo en el DOM; captura sin cambio en la zona. | **No soportado** (ni negociación ni render). Herramientas que lo usen no rompen la pantalla, pero no pintan nada. |
| **Sixel** | DA1 responde `\x1b[?1;2c` (VT100+AVO, **sin `;4;`**: no anuncia gráficos). XTSMGRAPHICS `\x1b[?2;1;0S`: **sin respuesta**. | Imagen Sixel 8×8 real (`ESC P q … ESC \`): sin respuesta, **consumida en silencio**, sin pintar (0 lienzos). | **No soportado** (ni anunciado ni renderizado). |
| **True color 24 bits** | — (no se negocia; `COLORTERM=truecolor` lo declara `pty.rs` al hijo) | `SGR 48;2;255;0;255` → celda con modo RGB y valor exacto `0xFF00FF`; `48;2;10;20;30` → `0x0A141E`. El DOM pinta `rgb(255, 0, 255)`. La captura contiene 1315 px exactamente `(255,0,255)`, 808 px `(10,20,30)` y 687 px `(34,139,34)`. El color 256 (201) queda como paleta, como debe. | **Soportado**: valor exacto por celda y presentación visual verificada a nivel de píxel. |
| **Unicode / Nerd Fonts** | — | Ancho de celda medido: ASCII y `ñ` = 1; CJK `你` = 2 (con celda de continuación correcta); **emoji `👍` = 1** (tabla de anchos antigua: no ocupa 2); **familia ZWJ `👨‍👩‍👧‍👦` = 4 celdas separadas** (sin agrupación por grafema); `e`+U+0301 = 1. PUA de Nerd Fonts (`U+E0B0`, `U+F0319`) = 1 celda. La Geist Mono embebida es **subconjunto latino** (`fonts.css`); el raster comparado no permite concluir cobertura de PUA (la reserva por glifo del navegador difiere entre contextos). | **Unicode parcial**: CJK y combinados bien; emoji y ZWJ con anchura/fragmentación imperfectas. Nerd Fonts: sin cobertura en la fuente embebida; depende de la reserva del sistema. |
| **TUI / resize** | DECRQM: `?1049` → `1049;2$y`, `?2004` → `2004;2$y`, `?2026` → `2026;2$y` (modos reconocidos; en reposo reportan «reset»). OSC 11 (fondo) → `\x1b]11;rgb:0000/0000/0000\x1b\\` (negro; coherente con `background: #00000000` de la app). CPR `\x1b[6n` → `\x1b[1;1R`. `18t`/`14t` (tamaño en celdas/píxeles): **sin respuesta** (`windowOptions` no activado en la app). | ncurses real por PTY: entra en **pantalla alternativa**, dibuja el marco (`┌─ TUI-FILIGRA…`) y lo conserva. Redimensionado como hace la app (`term.resize` + `TIOCSWINSZ` al PTY): SIGWINCH → ncurses redibuja a **46×14** (verificado por el proceso hijo con `os.get_terminal_size`) y el marco persiste; vuelta limpia. Reflow en buffer principal: 80 columnas → 40 reenvuelve exacto. | **Soportado** para TUI y resize completo. El color de fondo que «ve» un TUI es negro (la transparencia de la app no se anuncia). |
| **Renderer / GPU** | — | El build de xterm.js 6.0.0 **no contiene renderer WebGL** y el producto solo instala `addon-fit`: render **DOM** (22 filas `div`, 0 lienzos, texto en spans). GPU efectiva del terminal: **ninguna** (composición del navegador, sin canvas propio). Condiciones del arnés: WebGL disponible en el navegador de medición (`ANGLE Metal, Apple M4`), pero xterm no lo usa. | **Renderer DOM efectivo**; la opción GPU exigiría añadir un addon (decisión DEC-01, no adoptada aquí). |

Respuestas crudas de referencia: DA1 `\x1b[?1;2c`, DA2 `\x1b[>0;276;0c`, DA3 sin respuesta.

## Lectura conjunta

- El terminal actual **cumple** la base TUI: PTY real, true color 24 bits exacto (celda y píxel),
  pantalla alternativa, reflow y redimensionado completo con procesos reales (ncurses) viendo la
  geometría nueva por SIGWINCH.
- El terminal actual **no cumple** la parte gráfica de RF-16: Kitty Graphics y Sixel no negocian ni
  renderizan; sus bytes se consumen sin ensuciar la pantalla. Cualquier motor con imágenes exige
  cambio de addon/alternativa (DEC-01, pendiente del usuario).
- Unicode es utilizable pero imperfecto (emoji de ancho 1, familias ZWJ partidas en 4 celdas); los
  glifos Nerd Fonts no están en la fuente embebida (subconjunto latino) y dependen de la reserva
  del sistema.
- Detalles de negociación que un motor futuro sí cubre hoy: modos `?1049`, `?2004` y `?2026`
  reconocidos; OSC 11 responde negro; `18t`/`14t` sin respuesta (opción `windowOptions` desactivada).

## Límites de esta medición

- **SSH real**: N/V. No existe un entorno de prueba propio sin tocar cuentas; el byte-stream por
  SSH no se ha medido.
- **Windows / Linux**: N/V. `pty.rs` tiene rama ConPTY pero no hay entorno en esta máquina.
- **WKWebView (Tauri)**: el arnés mide en Chromium headless con el mismo build de xterm.js. El
  renderer DOM no depende del motor gráfico, pero la disponibilidad de WebGL *dentro del WKWebView*
  de la app no se ha medido; solo sería relevante si DEC-01 elige renderer GPU.
- **Consumo (CA-10)**: esta es una medición de compatibilidad de protocolos, no de rendimiento; sin
  benchmarks comparativos ni cifras de CPU/RAM/latencia (pendiente de una medición propia).
- La cobertura de glifos PUA/Nerd Fonts no se pudo concluir del raster comparado (indeterminado);
  se documenta el hecho del subconjunto latino y la captura visual.
- DEC-01 (motor y estrategia de render/GPU) **no se decide aquí**: queda en manos del usuario.

## Conclusión parcial de RF-16

Cubierto con evidencia: PTY real y contrato (ya documentados en `docs/aceptacion-v1.md`, no
repetidos), true color 24 bits, TUI, resize con SIGWINCH verificado por el proceso hijo, pantalla
alternativa, reflow, respuestas de negociación del emulador actual y renderer efectivo (DOM, sin
GPU). Parcial por diseño: Unicode/emoji (anchos imperfectos) y Nerd Fonts (subconjunto latino).
Pendiente de decisión de motor: Kitty Graphics y Sixel (sin soporte hoy; sin contaminación de
pantalla), renderer GPU y `windowOptions`. Pendiente de entorno: SSH, Windows/Linux y WKWebView.
