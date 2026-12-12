# Validación v4.1 — Quick Run en la cabecera (incremento de RF-15)

Fecha: 12 de diciembre de 2026. Base: `origin/main` en `e4bb212`, con #199, #200 y #202. Refs #170 y #173. Cubre UX-35, UX-43, CA-02, CA-04 y CA-08 dentro de este incremento.

## Alcance

Botón Quick Run en la cabecera de Desk, junto a notificaciones, sobre la API existente `localServices` (`list`, `save` y `action`). No usa IA ni otro runtime. El backend y el IPC no cambian: el ciclo de procesos ya quedó probado en [servicios.md](servicios.md).

RF-15 no está completo. Siguen pendientes la detección automática de comandos y puertos, la comprobación de que un puerto responde, la vista previa enlazada al servicio elegido, la recarga en caliente y el envío de errores al chat.

## Comportamiento

- **Propiedad.** El lote inicia los servicios configurados que no están en marcha. Los que ya estaban activos no se tocan y no pasan a ser propios. Detener y Reiniciar en lote actúan solo sobre lo que inició Quick Run en ese proyecto. La propiedad se registra por ruta de proyecto, aunque el usuario haya cambiado de proyecto antes de la respuesta.
- **Confirmación.** Tras cada orden se vuelve a leer `services_list`, y el resultado sale de ese estado real. Si la lectura falla, el estado es desconocido. Después de iniciar o reiniciar se hace una única relectura a los 900 ms para detectar un arranque que muere al momento. No hay sondeo continuo.
- **Estados.** Cargando, operación en curso, desconocido, sin servicios, parado, en marcha, fallo parcial y fallo. Cada uno tiene etiqueta accesible y una marca en el botón (`…`, `?`, `!` o el número de servicios propios en marcha). No dependen solo del color.
- **Identidad.** Cada visita a un proyecto tiene su generación. Una respuesta tardía de otra visita no cambia los controles ni muestra avisos ajenos: solo registra la propiedad y fuerza una relectura si el proyecto vuelve a estar activo. La operación en vuelo bloquea el proyecto, y no el resto. El botón queda deshabilitado mientras dura y los clics repetidos no duplican órdenes.
- **Errores.** Cada fallo conserva el servicio y la acción y ofrece Reintentar con esa misma identidad.
- **Detalle bajo demanda.** Se abre con el chevrón o con la acción principal cuando el estado no es parado ni en marcha. Muestra nombre, comando, estado, origen (iniciado aquí o ya activo), puerto configurado con la URL `http://127.0.0.1:PUERTO/` marcada como «no comprobado», el registro del servicio (`logsFor`) y los controles pertinentes. Los servicios ajenos no tienen botón de detener. Cerrar el detalle no detiene nada. Al cambiar de proyecto se cierra.
- **Sin servicios.** Explica el caso y permite un alta mínima con nombre, comando y puerto mediante `localServices.save`. No se propone ningún comando. Guardar no ejecuta nada. Se valida que el puerto esté vacío o entre 1 y 65535.

## Browser

El Browser real (`Tools.tsx`) mantiene su URL en un estado local y elige el primer servicio en marcha de `appState.localServices`. Ese estado solo se recarga al seleccionar un proyecto. El contrato actual no permite abrir una URL concreta ni avisar de que un servicio ha arrancado sin tocar `Tools.tsx` o `store.ts`, que quedan fuera de esta reserva. Por eso el detalle muestra la URL configurada con un botón para copiarla. **Pendiente:** una entrada para abrir en el Browser del proyecto la URL elegida, comprobando que el proyecto coincide.

## Evidencia

`tests/quickRun.test.ts`:

| Caso | Resultado |
|---|---|
| Ciclo puro: qué se inicia, qué es propio, estados y confirmación por estado leído, puertos válidos | Pasa |
| `QuickRun.tsx` real montado en Chromium con `appActions` reales e IPC de Tauri controlado; proyectos A y B con web y API | Pasa |
| A con la API ya activa: el lote inicia solo la web y la API no recibe ninguna orden en todo el recorrido | Pasa |
| Doble clic y clic en vuelo: una sola orden y botón deshabilitado | Pasa |
| Detalle: comando, puerto «no comprobado», registro del servicio y proyecto correctos, sin control sobre el servicio ajeno | Pasa |
| Cerrar el detalle no detiene el proceso | Pasa |
| A→B→A con un reinicio en vuelo: B no hereda el bloqueo, la nueva visita a A sigue ocupada, la respuesta tardía no muestra avisos y se relee el estado real (falló) | Pasa |
| B con fallo parcial: web en marcha y API con error. El aviso identifica el servicio y la acción, y Reintentar confirma la misma identidad | Pasa |
| Detener en lote en B solo para lo propio, sin órdenes a A | Pasa |
| Proyecto sin servicios: puerto inválido rechazado, alta guardada en el proyecto correcto y ninguna ejecución | Pasa |
| Lectura fallida: estado desconocido, distinto de parado | Pasa |

Mutaciones ejecutadas y revertidas:

- Iniciar también lo que ya está en marcha: falla.
- Aplicar la respuesta tardía a otra visita: falla.
- Quitar la comprobación de operación en vuelo de `ejecutar`: la prueba sigue pasando, porque el botón deshabilitado ya bloquea el segundo clic. Esa comprobación queda como defensa adicional.

Las pruebas de procesos reales (PID, nietos, `shutdown`, propiedad entre proyectos) son las de #202 y no se repitieron.

## Comandos

- `pnpm install --frozen-lockfile`
- `pnpm build` (`tsc --noEmit` y `vite build`): correcto
- `node --experimental-strip-types --test tests/quickRun.test.ts`: 3 de 3
- `pnpm test`: 235 pasan, 1 omitida. En la primera ejecución completa falló una vez `brainUiMontaje.test.ts`, que no cambia en este incremento. Pasó aislada dos veces y también en la segunda ejecución completa: es intermitente bajo carga.

## Límites

- Sin aplicación nativa ni `.app`. La cabecera completa de Desk no se capturó visualmente. El grupo añade unos 44 px a la derecha y `--tools` se amplía lo mismo en el CSS propio. La norma del semáforo (48 pt, `trafficLightPosition`) no cambia.
- En modo demostración (sin proyecto real) el botón no se muestra.
- El estado de `appState.localServices`, que usan Observar y Browser, no se actualiza tras las acciones de Quick Run hasta la siguiente selección de proyecto.
