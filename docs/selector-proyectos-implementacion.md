# Selector de proyectos: paleta integrada en la cabecera

3 de diciembre de 2026 · opción 03 elegida por el usuario, con su ajuste posterior: desplegar desde el botón de selección, sin panel centrado.

## Resultado

La cabecera abre una paleta anclada 8 px bajo su botón. Se alinea por la izquierda y se ajusta al borde de la ventana cuando falta anchura; su altura disponible se recalcula al redimensionar. Conserva los materiales y variables de Contraluz. No modifica el marco, el semáforo, el scroll de conversación ni los SVG/fondos de proveedores.

- Búsqueda por nombre, grupo o ruta, sin distinguir tildes/mayúsculas y admitiendo separadores de Windows. Reúne cada grupo una vez y conserva el catálogo completo, sin límite artificial.
- Nombres de una línea con elipsis; ruta del candidato en banda inferior, también con elipsis y tooltip. Selección actual marcada por texto accesible, check y canto ámbar; candidato/foco independientes.
- Foco inicial en búsqueda; flechas recorren, Intro elige, Home/End recorren desde las filas, Escape/clic exterior cierran y devuelven el foco. Tab/Mayús+Tab ciclan dentro del selector. El IME no selecciona al confirmar su composición. Ctrl/⌘1 abre Inicio; los demás atajos del chat quedan aislados.
- Reutiliza `openProject` (conserva Brain como destino), el organizador de grupos, la acción de carpeta y el menú contextual existente de cinco acciones. Abrir ese menú cierra la capa modal para que sea accesible. No introduce operaciones de disco nuevas.
- El diálogo vive fuera del árbol que se repinta con cada evento de sesión. Los cambios del catálogo se reflejan conservando búsqueda y foco cuando el proyecto sigue disponible.

Implementación acotada a `src/projectPicker.ts`, `src/puente/selector-proyectos.ts` y su CSS; montaje desde `src/puente/proyectos.ts`. El espécimen original permanece intacto.

## Verificación

- `pnpm install --frozen-lockfile` correcto.
- `pnpm build` correcto. Se conserva el aviso previo sobre importación estática/dinámica de `@tauri-apps/api/event`.
- `pnpm test`: 82 pruebas correctas, incluidas tres del filtro/agrupado de proyectos.
- `tests/selector_proyectos_browser.js`, evaluado con `preview_evaluate` en Vite con `?nucleo=simulado&escenario=sesiones`: 21 comprobaciones correctas. Incluye anclaje, selección real del núcleo simulado, vacío, IME, supervivencia al repintado, búsqueda por grupo, organizador, delegación a Abrir carpeta, menú contextual y actividad del proyecto señalado, Brain, Inicio, foco y aislamiento de atajos. Para repetir, abrir primero la app con el núcleo simulado y evaluar el archivo como expresión; él mismo abre Workbench.
- Capturas emparejadas antes/después, mismo proyecto/vista, región, escala CSS 1 y tema: 1440, 1000, 520 y 390 × 1000, claro/oscuro. Ocho combinaciones: panel dentro de la ventana, siete proyectos y ningún desbordamiento horizontal en panel/filas/ruta. Para el «antes» se invoca la función original `ACT.projmenu` del espécimen, sin editar fuentes de la app.
- Estrés adicional: 407 proyectos alcanzables por teclado hasta el último; actualización de catálogo con foco/búsqueda conservados; caracteres HTML tratados como texto. Ruta representativa de 467 caracteres y nombre largo a 390 px sin desbordamiento. Ventana de 390 × 320 comprobada durante el ajuste: cuerpo desplazable y acciones visibles.

Evidencia fuera del repositorio: `%USERPROFILE%/Desktop/Repositorios/Proyecto GT/capturas-validacion/selector-proyectos/implementacion/`. Contiene 16 capturas emparejadas, una de ruta larga, `resultados.json` y `comparacion.html` para mostrar las fotos en el hilo.

## Límites

Verificado en navegador sobre Windows con núcleo simulado. No se ejecutó Tauri nativo, el diálogo de carpeta del sistema ni un lector de pantalla; tampoco se validó macOS nativo. La acción de carpeta se comprueba en su punto de delegación, sin fingir selección de directorio. No se creó ni sustituyó ninguna `.app`, no se tocó otra instalación y no se publicó la rama.

## Refinamiento visual con Atención (3 de diciembre de 2026)

Sobre la base integrada `3609586`, el usuario pidió que botón y panel compartiesen el tratamiento aprobado de notificaciones. Se conservan la opción 03, el anclaje, la búsqueda, los grupos, la ruta, las acciones y todos sus controles de teclado. Los únicos archivos de UI modificados son el módulo y CSS del selector.

- Botón abierto con el relieve de tecla existente y chevrón orientado hacia arriba; su anchura permanece igual al estado cerrado. Al cerrar recupera su tratamiento original.
- Chasis metálico con `--metal1`, `--metal2`, estriado `--brushed`, borde `--key-lip`, luz `--edge` y sombra `--elev`, siguiendo las convenciones de Atención sin cambiar sus estilos.
- Muesca calculada desde el centro real del disparador y recalculada con el anclaje. Cabecera compacta, contador LCD con los tokens `--lcd`/`--lcd-ink`, lista y ruta dentro del receso. La selección actual conserva canto y check; foco y candidato usan el relieve de tecla y anillo visible. Se mantiene la modalidad de teclado con fondo exterior transparente para reforzar la unión con la cabecera.

Verificación del refinamiento: `pnpm install --frozen-lockfile`, `pnpm build` y 96 pruebas frontend correctas. Pasa `tests/integracion_ui_browser.py`, incluidas las 21 comprobaciones originales del selector, la regresión de conversación, cierre mutuo de capas y marcas sin duplicar; sin errores de página. Las 21 comprobaciones también se ejecutaron directamente en el navegador compartido. Se conserva el aviso previo de Vite sobre la importación de `@tauri-apps/api/event`.

Ocho combinaciones (1440/1000/520/390 × 1000, claro/oscuro): anclaje a 8 px, panel dentro de la ventana, foco inicial en búsqueda y ausencia de desbordamiento horizontal. La muesca queda a menos de 0,01 px del centro del botón; su anchura real va de 12 a 95,22 px en esos tamaños, sin variar al abrir. Al renombrar temporalmente el proyecto en el núcleo simulado, un botón de 292,80 px mantuvo el anclaje de la muesca y el foco. Redimensionar con el panel abierto conserva foco y posición. A 390 × 320, la lista conserva 72 px desplazables y las acciones siguen dentro del panel. Foco de fila con anillo de 2 px y restauración al botón comprobados.

Capturas de la versión previa y refinada, con el mismo proyecto/vista, tamaño y tema, en `%USERPROFILE%/Desktop/Repositorios/Proyecto GT/capturas-validacion/selector-proyectos/refinamiento-notificaciones/`: ocho pares, foto de foco, resultados de geometría, salida de la integración y comparador HTML. Las fotos y datos son del navegador sobre Windows con núcleo simulado; no acreditan Tauri/macOS nativo, lector de pantalla ni acciones autenticadas. El semáforo y sus archivos nativos permanecen intactos. Ninguna instalación creada o reemplazada; entrega mediante commit local, sin push/PR/merge.
