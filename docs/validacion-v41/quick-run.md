# Validación v4.1 — Quick Run en la cabecera (incremento de RF-15)

Fecha: 12 de diciembre de 2026. Base: `origin/main` en `e4bb212`, con #199, #200 y #202. Refs #170 y #173. Cubre UX-35, UX-43, CA-02, CA-04 y CA-08 dentro de este incremento.

## Alcance

Botón Quick Run en la cabecera de Desk, junto a notificaciones, sobre la API existente `localServices` (`list`, `save` y `action`). No usa IA ni otro runtime. El ciclo de procesos ya quedó probado en [servicios.md](servicios.md). La revisión de #207 amplió el contrato de forma compatible para que la propiedad sea por ejecución. Los cambios están en [Revisión: propiedad por ejecución](#revisión-propiedad-por-ejecución).

RF-15 no está completo. Siguen pendientes la detección automática de comandos y puertos, la comprobación de que un puerto responde, la vista previa enlazada al servicio elegido, la recarga en caliente y el envío de errores al chat.

## Comportamiento

- **Propiedad.** El lote inicia los servicios configurados que no están en marcha. Los que ya estaban activos no se tocan y no pasan a ser propios. La propiedad se guarda por ruta de proyecto como `serviceId → run` y solo la crean los resultados `started` y `restarted`. Un servicio es propio mientras el `run` leído coincide con el guardado. Detener y Reiniciar, en lote, por servicio o desde Reintentar, revalidan esa propiedad y envían `expectedRun`. La propiedad se registra aunque el usuario haya cambiado de proyecto antes de la respuesta.
- **Confirmación.** Tras cada orden se vuelve a leer `services_list`, y el resultado sale de ese estado real. Si la lectura falla, el estado es desconocido. Después de iniciar o reiniciar se hace una única relectura a los 900 ms para detectar un arranque que muere al momento. No hay sondeo continuo.
- **Estados.** Cargando, operación en curso, desconocido, sin servicios, parado, en marcha, fallo parcial y fallo. Cada uno tiene etiqueta accesible y una marca en el botón (`…`, `?`, `!` o el número de servicios propios en marcha). No dependen solo del color.
- **Identidad.** Cada visita a un proyecto tiene su generación. Una respuesta tardía de otra visita no cambia los controles ni muestra avisos ajenos: solo registra la propiedad y fuerza una relectura si el proyecto vuelve a estar activo. La operación en vuelo bloquea el proyecto, y no el resto. El botón queda deshabilitado mientras dura y los clics repetidos no duplican órdenes.
- **Errores.** Cada fallo conserva el servicio y la acción y ofrece Reintentar con esa misma identidad.
- **Detalle bajo demanda.** Se abre con el chevrón o con la acción principal cuando el estado no es parado ni en marcha. Muestra nombre, comando, estado, origen (iniciado aquí o ya activo), puerto configurado con la URL `http://127.0.0.1:PUERTO/` marcada como «no comprobado», el registro del servicio (`logsFor`) y los controles pertinentes. Los servicios ajenos no tienen botón de detener. Cerrar el detalle no detiene nada. Al cambiar de proyecto se cierra.
- **Sin servicios.** Explica el caso y permite un alta mínima con nombre, comando y puerto mediante `localServices.save`. No se propone ningún comando. Guardar no ejecuta nada. Se valida que el puerto esté vacío o entre 1 y 65535.

## Revisión: propiedad por ejecución

La revisión de #207 detectó tres fallos de la propiedad por `serviceId`, y los tres se reprodujeron antes de corregirlos (checkpoint `c801995`):

1. Otra vista reinicia el servicio con otro PID y «Detener iniciados» mata esa ejecución nueva.
2. Otro actor arranca el servicio entre la lectura y la orden. Start responde lo mismo, y Quick Run lo toma como propio y lo detiene.
3. Reintentar tras un fallo reinicia una ejecución que ya no es propia.

Contrato, compatible con los llamadores existentes:

- **`services.rs`.** Cada ejecución recibe un `run` (UUID) en `start()`, independiente del PID para que su reutilización no confunda. `ServiceView` lo expone.
- **`service_action`.** Acepta `expected_run` opcional y devuelve `ServiceOutcome { outcome, run, pid }`. Los resultados son `started`, `already_running`, `stopped`, `restarted`, `not_running` y `removed`.
- **Rechazo atómico.** Con `expected_run`, Stop y Restart comparan la ejecución viva bajo el bloqueo del registro, antes de enviar ninguna señal. Si no coincide, o si no hay ejecución viva, devuelven `La ejecución cambió.` sin cambiar procesos ni configuración. Start sobre una ejecución viva devuelve `already_running` con su `run`. Restart sin ejecución viva devuelve `started`.
- **`ipc.ts` y `mock.ts`.** Tipos `LocalService.run` y `ServiceOutcome`, y `localServices.action(project, id, action, expectedRun = null)`. El simulador tiene la misma semántica, incluido el rechazo de Remove en marcha.
- **Quick Run.** Ante un rechazo por ejecución cambiada, suelta la propiedad y lo explica sin ofrecer reintento.

### Proyección canónica

`appActions.refreshLocalServices(project)` en `store.ts` relee los servicios y escribe `appState.localServices` solo si se cumplen tres condiciones: el proyecto sigue activo, la generación de `projectLoadGuard` es la misma y la lectura es la más reciente según el contador `servicesRead`. `selectProject` comparte ese contador, de modo que una carga más antigua no pisa una relectura posterior. Un refresco pedido para un proyecto que ya no está activo se descarta antes de tocar el contador. Si lo tocara, invalidaría la carga en vuelo del proyecto vigente y la dejaría sin sustituto (A termina una acción mientras `selectProject(B)` lee). Quick Run la llama tras cada acción y tras guardar. Browser y Observar ya derivan de `appState.localServices` a través de `real.ts`, así que `Tools.tsx` y `real.ts` no cambian.

## Browser

El Browser real (`Tools.tsx`) mantiene su URL en un estado local y elige el primer servicio en marcha de `appState.localServices`. Ahora esa proyección se actualiza tras las acciones de Quick Run. Abrir una URL concreta exigiría tocar `Tools.tsx`, que está fuera de esta reserva, así que el detalle muestra la URL configurada con un botón para copiarla. **Pendiente:** una entrada para abrir en el Browser del proyecto la URL elegida, comprobando que el proyecto coincide.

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

| Revisión 1: otra vista reinicia; Detener iniciados no la mata y el servicio deja de contar como propio | Pasa |
| Revisión 2: Start con `already_running` no da propiedad; Detener iniciados no lo toca | Pasa |
| Revisión 3: Reintentar con la ejecución cambiada envía `expectedRun`, el runtime lo rechaza y no hay señal | Pasa |
| Stop y Restart en lote envían `expectedRun` | Pasa |
| `appState.localServices` refleja el inicio y la parada de Quick Run | Pasa |
| A→B→A: una relectura de la primera visita no sobrescribe la proyección; una carga de proyecto más antigua no pisa una relectura posterior | Pasa |
| Refresco de A, ya inactivo, durante la carga diferida de B: se descarta y la carga de B se aplica (falló antes de la corrección) | Pasa |
| Rust `control_requires_the_expected_run_and_reports_who_started_it`: `started` y `already_running` con el mismo run y PID; run ajeno rechazado sin señal (PID y nieto vivos); restart sin identidad produce otro run; el run viejo no controla el nuevo; stop con su run; `not_running`; Restart sin ejecución devuelve `started`; `removed` | Pasa |

Mutaciones ejecutadas y revertidas:

- Iniciar también lo que ya está en marcha: falla.
- Aplicar la respuesta tardía a otra visita: falla.
- Quitar la comprobación de operación en vuelo de `ejecutar`: la prueba sigue pasando, porque el botón deshabilitado ya bloquea el segundo clic. Esa comprobación queda como defensa adicional.
- Propiedad por `serviceId`: falla la regresión 1.
- `already_running` adquiere la propiedad: falla la regresión 2.
- Quick Run sin `expectedRun`: falla la regresión 3.
- `selectProject` sin contador de lectura: falla la prueba de carga antigua.
- `refreshLocalServices` sin la generación: las pruebas siguen pasando. Toda carga de proyecto incrementa también el contador, así que esa comprobación es redundante y queda como defensa exigida.

Las pruebas de procesos reales (PID, nietos, `shutdown`, propiedad entre proyectos) son las de #202 y no se repitieron.

## Comandos

- `pnpm install --frozen-lockfile`
- `pnpm build` (`tsc --noEmit` y `vite build`): correcto
- `node --experimental-strip-types --test tests/quickRun.test.ts`: 7 de 7 (incluye las tres subpruebas de la revisión)
- `cargo test --locked --lib services::`: 4 de 4
- `cargo clippy --locked --all-targets`: sin avisos
- `pnpm test`: 239 pasan, 1 omitida. Antes de la revisión, `brainUiMontaje.test.ts` falló una vez de forma intermitente bajo carga; no cambia en este incremento.

## Límites

- Sin aplicación nativa ni `.app`. La cabecera completa de Desk no se capturó visualmente. El grupo añade unos 44 px a la derecha y `--tools` se amplía lo mismo en el CSS propio. La norma del semáforo (48 pt, `trafficLightPosition`) no cambia.
- En modo demostración (sin proyecto real) el botón no se muestra.
- Las acciones de otras vistas no notifican a Quick Run. Su estado se corrige al abrir el detalle, al pulsar Actualizar o tras la siguiente acción, y el runtime rechaza en cualquier caso el control de una ejecución ajena.
- La revisión no repitió procesos reales con la interfaz. El rechazo atómico se prueba con procesos reales en Rust, y el componente con IPC controlado que reproduce el mismo contrato.
