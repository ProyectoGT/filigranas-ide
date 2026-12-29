# CA-05 · App de producción frente al mockup v4

Generado: 2026-12-14T22:00:29.942Z. Base medida: `7e15f06df1c3f0c27c8d8b267bf27e56b302be47` (sesion/v41-diseno-vs-mockup-ca05). Refs #175 #170.

**Motor: Chromium headless por CDP, dist/ servido por HTTP local. No-WKWebView / no-.app nativa / no-WebView2.** El bundle de producción se sirve sin transformar; hashes de cada asset y del arnés en el JSON. No se compila Rust, no se crea ni sustituye una instalación.

El arranque sin inyección se mide en una página separada: muestra «Esta compilación de Filigranas necesita la aplicación nativa; el navegador solo se usa en desarrollo.». Desk presente: false. Para medir las vistas de ese mismo bundle, otra página recibe antes del arranque un transporte IPC sintético externo (isTauri=true): un proyecto /validation/ca05, tres sesiones y un recuerdo. Esto activa la rama de presentación de producción y **no acredita IPC nativo ni servicios reales**. No se importa src/mock.ts ni se recompila como desarrollo.

Relevo: borrador heredado DeepSeek Free / GLM 5.3 / DeepSeek Free → revisión, ejecución y cierre con **Codex gpt-6.1-sol, medium**, confirmados en Orca worker-show, startOptions.launch.effective del dispatch ctx_640d45247d47. Se sustituyó el servidor Vite dev del borrador por HTTP estático de dist/ y se retiró su dependencia de __filigranasDebug.

## Reproducción y conteos

Desde la raíz, con Node con WebSocket global y Chrome/Chromium instalado (CHROME_PATH permite otra ruta):

```sh
pnpm install --frozen-lockfile
pnpm build
node scripts/validacion-v41/comparar-mockup-v4.mjs --mockup=/ruta/Filigranas-v4-mockup.html
```

MOCKUP_V4 o --mockup=/ruta/Filigranas-v4-mockup.html permite localizar la referencia. El arnés regenera JSON, informe y cuatro PNG. Perfil temporal aislado, dos tamaños (1440×900 y 1100×760), escala 1 y tres temas cambiados por Ajustes. Se desactiva la limitación de temporizadores de pestañas de fondo para estabilizar las sondas.

Verificación: instalación congelada y build frontend con exit 0 (tsc --noEmit: 0 errores TS); 0 chunks mock. Ejecución completa del arnés con exit 0: 6 escenarios, 96 comprobaciones explícitas: 60 observadas, 33 desviaciones y 3 N/V. Estos conteos pertenecen a las sondas listadas en JSON; no son una certificación completa de CA-05 ni de UX-31..44. El exit 0 confirma que terminó la medición, incluso si encuentra desviaciones.

Chromium: Chrome/159.0.8154.59 · @feb46ee808abee961e9321277b70b55697d3f8ad; Node v26.14.0; plataforma darwin. Mockup SHA-256: `f79edb5304f7e654b6026196ea6e4efbd224b39febc3a602adcf266812c5382f`, 69746 bytes. Capturas: 4, 670805 bytes (<2 MB). Excepciones Runtime.exceptionThrown de la página de app: 0.

## Geometría observada

| Viewport / tema | Cabecera app / mock (px) | Lateral app / mock (px) | Chat / Brain app (px) | Brain % app / mock | Solape chat/Brain (px²) | Hilos (px) | Chat teclado / arrastre Δpx |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1440x900 / Claro | 38 / 42 | 264 / 254 | 456 / 720 | 61.2 / 43 | 0 | 300 | -368 / -368 |
| 1440x900 / Noche | 38 / 42 | 264 / 254 | 456 / 720 | 61.2 / 43 | 0 | 300 | -368 / -368 |
| 1440x900 / Negro intenso | 38 / 42 | 264 / 254 | 456 / 720 | 61.2 / 43 | 0 | 300 | -368 / -368 |
| 1100x760 / Claro | 38 / 42 | 264 / 254 | 286 / 836 | 74.5 / 43 | 206492 | 300 | -286 / N/V |
| 1100x760 / Noche | 38 / 42 | 264 / 254 | 286 / 836 | 74.5 / 43 | 206492 | 300 | -286 / N/V |
| 1100x760 / Negro intenso | 38 / 42 | 264 / 254 | 286 / 836 | 74.5 / 43 | 206492 | 300 | -286 / N/V |

La proporción de herramienta se calcula sobre chat+herramienta, excluyendo el lateral; si hay solape, es solo una razón aritmética de anchos, no un reparto del espacio disponible. El JSON conserva rectángulos y límites de scroll en cada vista. El elemento .dock del Workspace contiene el compositor: no se confunde su nombre CSS con un dock permanente de herramientas. A 1440 px se observan las tres zonas separadas; a 1100 px se registra el solape de Brain en la secuencia medida. Ajustes sustituye el área central y Terminal usa la franja inferior. No hay acción Ampliar en las hojas medidas.

| Reserva web macOS | App | Mockup |
| --- | --- | --- |
| data-platform | mac | prototipo HTML |
| .lights ancho (px) | 78px | 44 |
| Padding superior lateral | 46px | ver rectángulo brand en JSON |
| Botones de semáforo DOM | 0 | 3 |
| Diámetros mockup (px) | N/V nativo | 10, 10, 10 |
| Centros X mockup (px) | N/V nativo | 18, 35, 52 |

El límite solicitado de cabecera es ≤48,5 px; véanse resultados por escenario. La norma vigente reserva 48 puntos laterales y exige margen 16/16, diámetro aproximado 14 y paso 23 en macOS. El mockup conserva sus círculos de prototipo y no sustituye esa norma. Aquí se observa únicamente la reserva CSS: no se miden posiciones de botones nativos ni su reaplicación tras foco, resize o pantalla completa.

## Paleta, contraste y tipografía

| Tema / superficie | bg / paper / raise | ink / secundario | line / acc / bad | ink/bg | secundario/bg | line/bg |
| --- | --- | --- | --- | --- | --- | --- |
| Claro / app | #f3f1ec / #f8f7f3 / #fdfcfa | #1c1b19 / #5d5a54 | #e4e0d7 / #3d43b8 / #b0372b | 15.25 | 6.09 | 1.17 |
| Claro / mockup | #f4f2ee / #eeece7 / #fcfaf7 | #252321 / #68645f | #dedad3 / #B9A2FF / #b64450 | 14.01 | 5.25 | 1.25 |
| Noche / app | #0f1110 / #131514 / #1a1c1b | #e6e8e3 / #a0a59d | #242826 / #a9c6ae / #ef8a7c | 15.36 | 7.55 | 1.27 |
| Noche / mockup | #18181a / #1d1d20 / #242427 | #eeedf0 / #a19fa7 | #303035 / #B9A2FF / #ff788b | 15.2 | 6.78 | 1.35 |
| Negro intenso / app | #000 / #0a0a0a / #141414 | #ededed / #b0b0b0 | #262626 / #a9c6ae / #ff8b7e | 17.94 | 9.68 | 1.39 |
| Negro intenso / mockup | #090909 / #101011 / #19191b | #eeeef0 / #a2a1a7 | #242427 / #B9A2FF / #ff788b | 17.18 | 7.77 | 1.29 |

Contrastes WCAG 2.x calculados sobre tokens sólidos (4,5 como referencia de texto normal; 3 para límites de controles que lo requieran). Un borde decorativo inferior a 3 no constituye por sí solo un incumplimiento WCAG. Tampoco se certifica el contraste de cada texto, transparencia, gradiente o estado interactivo. Hex del mockup son ejemplos, no una paleta cerrada: las diferencias de tokens se registran, no se fuerzan a igualdad.

Cada tema incluye una perturbación CSS temporal de --h y --acc a 0/120/240°, restaurada antes de continuar. --bad permanece independiente y distinto del acento en las sondas; esto no acredita el selector de color del proyecto ni su persistencia. El color dinámico de los glifos existe en Glyph.tsx; no se presume que todos los acentos de la UI cambien con él.

| Superficie | Selector | Familia CSS | Tamaño / línea |
| --- | --- | --- | --- |
| app | body | Geist, -apple-system, system-ui, sans-serif | 14.5px / 23.2px |
| app | .hv-title | "Instrument Serif", Georgia, serif | 48px / 48px |
| app | .home h1 | "Instrument Serif", Georgia, serif | 48px / 48px |
| app | .nav-item | Geist, -apple-system, system-ui, sans-serif | 13px / 20.8px |
| app | .pulso | Geist, -apple-system, system-ui, sans-serif | 13px / 20.8px |
| mockup | body | Geist, -apple-system, "system-ui", "Segoe UI", sans-serif | 14px / 21.7px |
| mockup | .home h1 | "Instrument Serif", Georgia, serif | 48px / 48.96px |
| mockup | .nav | Geist, -apple-system, "system-ui", "Segoe UI", sans-serif | 13px / 20.15px |
| mockup | .mono | "Geist Mono", ui-monospace, SFMono-Regular, Consolas, monospace | 10px / 15.5px |
| mockup | .pulse | Geist, -apple-system, "system-ui", "Segoe UI", sans-serif | 14px / 21.7px |

| Superficie | Selector | Fuentes efectivas (CDP) |
| --- | --- | --- |
| app | .hv-title | Instrument Serif (webfont, 6 glifos) |
| app | .hv-lede | Geist (webfont, 52 glifos) |
| app | .hv-v | Instrument Serif (webfont, 1 glifos) |
| app | .mono | N/V: sin glifos propios en este nodo |
| mockup | .home h1 | Georgia (sistema, 6 glifos) |
| mockup | .home .intro | .SF NS (sistema, 52 glifos) |
| mockup | .mono | Menlo (sistema, 5 glifos) |

| Familia app | Estado FontFaceSet | Peso |
| --- | --- | --- |
| Geist | loaded | 400 700 |
| Geist Mono | loaded | 400 600 |
| Instrument Serif | loaded | 400 |
| Instrument Serif | loaded | 400 |

| Viewport / tema | Columna chat / Focus (px) | Texto chat / Focus | Focus mock (px / texto) |
| --- | --- | --- | --- |
| 1440x900 / Claro | 680 / 620 | 15px / 16.5px | 620 / 16.5px |
| 1440x900 / Noche | 680 / 620 | 15px / 16.5px | 620 / 16.5px |
| 1440x900 / Negro intenso | 680 / 620 | 15px / 16.5px | 620 / 16.5px |
| 1100x760 / Claro | 680 / 620 | 15px / 16.5px | 620 / 16.5px |
| 1100x760 / Noche | 680 / 620 | 15px / 16.5px | 620 / 16.5px |
| 1100x760 / Negro intenso | 680 / 620 | 15px / 16.5px | 620 / 16.5px |

Se conservan CSSOM y estados de FontFaceSet en JSON: familia declarada no equivale automáticamente a fuente cargada; CDP informa qué fuente dibujó los glifos de los selectores existentes. La tipografía .msg-body de app se sondea con un nodo oculto de esa clase: el fixture tiene conversación vacía, no acredita Markdown/streaming real. La marca/títulos, UI y metadatos visibles se miden directamente. No se cargan fuentes añadidas al mockup.

## Superficies e integración actual

| Requisito | Evidencia actual | Alcance |
| --- | --- | --- |
| RF-01 / UX-36 | Inicio: Pendiente (0), En ejecución (1), Atención (1), Completado (1); 3 filtros select + búsqueda | Tres sesiones sintéticas frente a 8 tarjetas del mockup; no comparar volúmenes como regresión. |
| RF-08 / UX-37 | Workspace + row/column SplitView/PaneChat; dos paneles por eje en JSON | Se registran los IDs asignados al crear cada split; no envío simultáneo ni agentes autenticados. |
| RF-10 / UX-35 | Sidebar → Pulso; Pulso encima de Ajustes | Actividad/espera del fixture; comandos globales no ejecutados. |
| RF-09 | Workspace usa buildHilosFlowDomain; Hilos contextual medido; Desk monta Flow | Recorrido de presentación; delegación/creación real N/V. |
| RF-12 | Desk monta Brain; una tarjeta sintética, canvas punteado | Guardar, inferir y compartir memoria nativa N/V. |
| UX-41 / Tools | Registro: Flow, Brain, Studio, Browser, Larry, Contenedores, Terminal, Archivos, Ajustes | Recorridas las ocho herramientas y Ajustes; servicios externos N/V. |
| Ajustes | Modelos, GitHub, Jev, Permisos, Integraciones, Seguridad, Preferencias | Preferencias/tema, Modelos y Jev medidos; otras conexiones verificadas estáticamente. |
| Coautoría | CoautoriaPanel.tsx y data/coautoria.ts autónomos | Sin montaje en Tools.tsx ni Workspace.tsx; no se declara integrado. |
| Observar | Retirado del registro de herramientas; id heredado redirige a Ajustes en Desk | Ausencia de pestaña comprobada; redirección revisada estáticamente. |

Tools.tsx monta Larry Resumen/Ramas/Cambios y PR/release/deploy dentro de Larry; no se inventa una pestaña independiente Publishing. También monta RealConexiones, RealPreferencias, RealSeguridad, GithubCuenta, JevAjustes y JevOrquestacionProyecto. Composer monta SessionBar (modelo/esfuerzo/permisos) bajo el compositor: es una diferencia real respecto al selector superior del mockup. Hashes de las fuentes revisadas en integration.sourceHashes.

## Desviaciones y límites

| Viewport / tema | Cabecera herramienta / reserva lateral px | Chat antes → teclado px / hueco px | Sesiones row / column al crear split |
| --- | --- | --- | --- |
| 1440x900 / Claro | 52 / 46 | 456 → 88 / 368 | 901,901 / 901,901 |
| 1440x900 / Noche | 52 / 46 | 456 → 88 / 368 | 901,901 / 901,901 |
| 1440x900 / Negro intenso | 52 / 46 | 456 → 88 / 368 | 901,901 / 901,901 |
| 1100x760 / Claro | 52 / 46 | 286 → 0 / 0 | 901,901 / 901,901 |
| 1100x760 / Noche | 52 / 46 | 286 → 0 / 0 | 901,901 / 901,901 |
| 1100x760 / Negro intenso | 52 / 46 | 286 → 0 / 0 | 901,901 / 901,901 |

La cabecera de herramienta se contrasta también con ≤48,5 px y la reserva superior lateral con ≥48 px de la norma vigente. El divisor solo se considera observado si conserva el contacto entre paneles y reparte sus anchos: cambiar únicamente el ancho de chat deja una desviación. La sonda de sesiones distintas evalúa el estado inmediatamente después de dividir, sin elegir otra conversación manualmente.

| Viewport / tema | Sonda | Resultado |
| --- | --- | --- |
| 1440x900 / claro | UX-42 cabecera herramienta <=48.5 | desviación |
| 1440x900 / claro | Semáforo reserva lateral >=48 | desviación |
| 1440x900 / claro | RF-08 sesiones distintas al dividir | desviación |
| 1440x900 / claro | UX-39 divisor teclado | desviación |
| 1440x900 / claro | UX-39 divisor arrastre | desviación |
| 1440x900 / noche | UX-42 cabecera herramienta <=48.5 | desviación |
| 1440x900 / noche | Semáforo reserva lateral >=48 | desviación |
| 1440x900 / noche | RF-08 sesiones distintas al dividir | desviación |
| 1440x900 / noche | UX-39 divisor teclado | desviación |
| 1440x900 / noche | UX-39 divisor arrastre | desviación |
| 1440x900 / negro | UX-42 cabecera herramienta <=48.5 | desviación |
| 1440x900 / negro | Semáforo reserva lateral >=48 | desviación |
| 1440x900 / negro | RF-08 sesiones distintas al dividir | desviación |
| 1440x900 / negro | UX-39 divisor teclado | desviación |
| 1440x900 / negro | UX-39 divisor arrastre | desviación |
| 1100x760 / claro | UX-42 cabecera herramienta <=48.5 | desviación |
| 1100x760 / claro | Semáforo reserva lateral >=48 | desviación |
| 1100x760 / claro | UX-35 tres zonas | desviación |
| 1100x760 / claro | UX-39 conversación con Brain | desviación |
| 1100x760 / claro | RF-08 sesiones distintas al dividir | desviación |
| 1100x760 / claro | UX-39 divisor teclado | desviación |
| 1100x760 / claro | UX-39 divisor arrastre | N/V |
| 1100x760 / noche | UX-42 cabecera herramienta <=48.5 | desviación |
| 1100x760 / noche | Semáforo reserva lateral >=48 | desviación |
| 1100x760 / noche | UX-35 tres zonas | desviación |
| 1100x760 / noche | UX-39 conversación con Brain | desviación |
| 1100x760 / noche | RF-08 sesiones distintas al dividir | desviación |
| 1100x760 / noche | UX-39 divisor teclado | desviación |
| 1100x760 / noche | UX-39 divisor arrastre | N/V |
| 1100x760 / negro | UX-42 cabecera herramienta <=48.5 | desviación |
| 1100x760 / negro | Semáforo reserva lateral >=48 | desviación |
| 1100x760 / negro | UX-35 tres zonas | desviación |
| 1100x760 / negro | UX-39 conversación con Brain | desviación |
| 1100x760 / negro | RF-08 sesiones distintas al dividir | desviación |
| 1100x760 / negro | UX-39 divisor teclado | desviación |
| 1100x760 / negro | UX-39 divisor arrastre | N/V |

Las tablas anteriores registran diferencias reales de anchos, proporciones, paleta y fuentes respecto al mockup; la app usa sus componentes editoriales actuales y contenidos controlados distintos. El prototipo no contiene la misma herramienta Flow: la comparación de su grafo no es aplicable. La ubicación del selector de modelo y la composición de las tarjetas/canvas también difieren.

Cobertura UX-31..44: UX-31 comparación web reproducible (capturas nativas N/V); UX-32 estilo observado en cuatro PNG, sin puntuación estética; UX-33 fuentes/jerarquía medidas; UX-34 tres temas/tokens/contraste y semánticos; UX-35 zonas/Pulso/herramientas; UX-36 Inicio y filtros inventariados; UX-37 geometría de lectura y splits (conversación vacía); UX-38 compositor visible, adjuntos/payload/envío N/V; UX-39 apertura y solapes, divisores y cierre de splits; UX-40 Focus; UX-41 inventario y vistas; UX-42 cabeceras/reservas web (semáforo nativo N/V); UX-43 indicadores/textos del fixture (fallos nativos N/V); UX-44 prefers-reduced-motion medido, fluidez/consumo/GPU N/V.

N/V explícitos: .app macOS, WKWebView, semáforo real, vibrancy, WebView2/Windows y Linux, IPC nativo, sesiones de usuario/proveedores, streaming con contenido, persistencia de splits/temas en backend, autoría/coedición integrada, despliegues/publicación/autenticación real, terminal PTY/GPU/Kitty/Sixel, rendimiento prolongado y accesibilidad completa. No se ejecutan acciones destructivas del transporte.

Comandos IPC no implementados por el transporte (rechazo explícito, no prueba de fallo del producto): `automation_status`, `brain_canvas_save`, `codex_rate_limits`, `containers_list`, `coolify_links_list`, `editor_unsaved`, `engineering_snapshot`, `git_branch_inventory`, `h3_runtime_supervision_snapshot`, `jev_fijaciones_listar`, `jev_orquestacion_estado`, `jev_status`, `jev_usage`, `pr_list_repo`, `pty_open`, `remote_server_status`, `sandbox_diagnostics`, `services_list`, `session_get_permission_mode`, `system_metrics`. El JSON conserva las excepciones JS observadas; no se confunden con errores TypeScript.

## Evidencia

- [JSON completo](diseno-vs-mockup-resultado.json): mediciones crudas, checks, límites, hashes y comandos IPC.
- [app-inicio-claro.png](diseno-vs-mockup-capturas/app-inicio-claro.png): 145232 bytes.
- [app-brain-claro.png](diseno-vs-mockup-capturas/app-brain-claro.png): 148161 bytes.
- [mockup-inicio-claro.png](diseno-vs-mockup-capturas/mockup-inicio-claro.png): 185249 bytes.
- [mockup-brain-claro.png](diseno-vs-mockup-capturas/mockup-brain-claro.png): 192163 bytes.
- Memoria pertinente consultada: Brain 864 (barrera DEV/CA-12) y 869 (medición previa de producción); se verificó contra src/main.ts y el build actual.
