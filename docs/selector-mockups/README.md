# Cuatro alternativas para el selector de proyectos

Prototipos de diseño autónomos, sin conexión con Filigranas ni acceso al disco. Abrir cualquier HTML directamente; incluye CSS, JavaScript, fuente y SVG. No se ha modificado la aplicación.

**Decisión posterior:** el usuario eligió 03 y pidió implementarla anclada al botón de proyectos. Véase [implementación y verificación](../selector-proyectos-implementacion.md). Los cuatro HTML de esta carpeta conservan las propuestas originales.

| Alternativa | Estructura e interacción | Compromiso |
| --- | --- | --- |
| [01 · Menú compacto](01-menu-compacto.html) | Popover anclado, lista agrupada y acciones al pie. Todos los grupos presentes. | Conserva el gesto actual; una colección grande requiere desplazamiento vertical. |
| [02 · Explorador por grupos](02-explorador.html) | Panel de dos columnas: grupos a la izquierda, proyectos a la derecha. En estrecho, grupos en banda superior. | Más superficie, pero permite acotar sin perder el contexto. |
| [03 · Paleta de proyectos](03-paleta.html) | Panel centrado, búsqueda protagonista, filas de una línea y ruta del candidato en una banda inferior al recorrer con flechas. | El camino rápido con teclado; los grupos se buscan por su nombre y hay menos detalle en las filas. |
| [04 · Catálogo del Taller](04-catalogo.html) | Rejilla de tarjetas con filtros por grupo; dos columnas en estrecho. | Favorece reconocimiento espacial; muestra menos proyectos por unidad de superficie. |

Recomiendo **02**: los grupos ya son parte importante de esta colección. Su navegación separada reduce el ruido y escala mejor sin convertir el cambio de proyecto en una pantalla completa. **01** es la alternativa de menor cambio de hábito; **03** prioriza teclado; **04** prioriza exploración visual.

## Interacciones y alcance

- Búsqueda por nombre, grupo o ruta; vacío explícito; selección local con marca activa; apertura desde cabecera; Escape devuelve el foco; Tab recorre controles, flechas recorren proyectos e Intro elige. Ctrl/⌘1 simula Inicio.
- Organizar grupos abre una muestra de los controles existentes. Guardar solo muestra una confirmación de simulación. Abrir carpeta explica el selector nativo y la confirmación de cambio de raíz existentes; no finge un selector conectado.
- El botón de acciones de cada proyecto expone Abrir en Workbench, Ver actividad, Copiar ruta, Mostrar en Explorador/Finder y Archivar. Todas son simulaciones sin efectos. No se inventan cuotas, ramas, actividad ni sesiones.
- Los siete proyectos y los tres grupos proceden de la captura. El nombre tiene prioridad; se muestra la carpeta padre abreviada. La ruta completa representativa está en el tooltip y en el panel contextual. No contiene un nombre de usuario ni credenciales.
- Estética Contraluz/amplificador: grafito, papel, cantos iluminados y trama periférica. Marcas SVG y fondos por proveedor del Taller en el contexto de fondo, sin atribuir proveedores a proyectos. Se ocultan con el contexto en estrecho.
- Semáforo web: margen 16/16, diámetro 14, centros separados 23 y cabecera de 48. Esto es una simulación web, no una validación de botones nativos macOS.

## Evidencia

Capturas fuera del repositorio en `%USERPROFILE%/Desktop/Repositorios/Proyecto GT/capturas-validacion/selector-proyectos/`: una original proporcionada y 16 tomas nuevas, una por alternativa × 1000/390 px × oscuro/claro, altura 1100 px y escala CSS 1. Para que las fotos se puedan leer fuera del visor, el navegador recibe un fondo de evidencia del tema; los HTML conservan el fondo exterior transparente requerido por el render del hilo.

Comprobado en navegador sobre Windows: siete proyectos en cada opción, ninguna anchura horizontal desbordada en documento/panel/filas en las 16 combinaciones, búsqueda y vacío, selección con flecha + Intro, cierre y foco por Escape, filtros de grupo en 02/04, los dos diálogos y cinco acciones contextuales. Se inspeccionaron visualmente las capturas y los renders. `pnpm install --frozen-lockfile` y `pnpm build` correctos; Vite conserva el aviso de importación estática/dinámica de `@tauri-apps/api/event`.

La captura de origen es un recorte de 410 × 735; se conserva sin alterar y no se presenta como comparación píxel a píxel. No hay un «después» de la app: son cuatro alternativas pendientes de elección. Pendientes macOS nativo, lector de pantalla y conexión real de acciones. Ninguna `.app` creada ni instalación sustituida.

## Fuentes y regeneración

Ejecutar `python docs/selector-mockups/generar.py` desde la raíz. Fuentes visuales: `reference/contraluz-iv2-resonancia.html`, el HTML local «Filigranas Taller», `src/puente/proveedores-logos.css` y los SVG de `public/contraluz/especimen.js`. Funciones contrastadas con `src/puente/proyectos.ts` y `ACT.projmenu` del espécimen. Geist y marcas conservan las licencias adjuntas.
