# CA-01: timeouts de Chromium en el CI de Windows

Fecha: 2026-12-15. Rama `BilalGates/v41-windows-chromium-timeout` (PR #273).

## Fallos comparados

| PR | Run / job | SO | Firma |
|---|---|---|---|
| #267 | 49401268107 / 152745044266 | Windows | 5 × `qa_timeout_uncertain` con `lastPhase=browser_launched` (ciStatusPanel, coautoria, composerUx38, conexionesSeguridad, controlSurface) |
| #268 | 49402149496 / 152054586956 | Windows | 1 × `qa_timeout_uncertain`, `browser_launched` (hilosFlow) |
| #259 | 49390304126 / 152318377349 | Windows | 3 × `qa_timeout_uncertain`, `browser_launched` (quickRun, quickRunCabecera, quickRunPreview) y 1 × `TIMEOUT (NO_REPORT)` en hilosFlow con imports de 14 s y 15 `network-failed` |
| main | 49489064108 | Windows | 2 × `qa_timeout_uncertain`, `browser_launched` (cuentas, homeKanban) |
| #265 | 49398503405 / 152318853330 | macOS | `qa_pipe_disconnected` 62 ms después de `vite_listening`, antes de `browser_launched`. **Causa distinta**: la lleva el responsable de #265 |

## Qué es común

- Todos los fallos de Windows expiran en la primera llamada CDP tras `browser_launched`: `Page.navigate` (el arnés no hace nada más entre medias). El servidor Vite responde el HTML al instante desde un middleware, y no hay fase `page:html_parsed`.
- Los fallos se agrupan en archivos de test consecutivos que corren a la vez (`c*` en #267, `quickRun*` en #259): durante esa ventana se cuelgan varios Chromium a la vez, no una prueba concreta.
- En Windows el motor es Edge (`executable()` lo prefiere a Chrome); en macOS es Chrome y no falla así.
- Frecuencia: unas 7 de las últimas 30 ejecuciones de Windows. Un verde aislado no demuestra nada.

## Descartado

- Límites del proxy (32 MiB): ver Brain 898.
- Carrera keep-alive entre el agente global de Node 26 (keepAlive, idle 5000 ms) y el `keepAliveTimeout` de 5000 ms de Vite: 24/24 peticiones correctas en macOS con esperas de 4990 a 5010 ms. No se ha comprobado en Windows.

## Diagnóstico añadido (este incremento)

Para saber en cuál de tres sitios se para la navegación, `qa_timeout_uncertain` de `Page.navigate` ahora tiene este formato:

```
qa_timeout_uncertain: Page.navigate late=<ms> documentPaused=<n> gateReceived=<n> documentResponses=<n>
```

| Lectura | Dónde está el bloqueo | Corrección que indica |
|---|---|---|
| `late` mucho mayor que 0 | El bucle de eventos de Node (Vite y CDP comparten proceso) | Sacar Vite o el broker a otro proceso |
| `documentPaused=0` | Edge no llega a pedir el documento (arranque del renderer, SmartScreen u otro throttle de Edge) | Usar Chrome en Windows o desactivar esa función de Edge |
| `documentPaused≥1 gateReceived=0` | La petición se pausa en `Fetch` pero no llega al proxy | Fallo en la intercepción `Fetch.continueRequest` |
| `gateReceived≥1 documentResponses=0` | El proxy o Vite no responden | Revisar el proxy (`networkGate`) |

Además, `qa_pipe_disconnected` añade `exit=<código|señal>` cuando Chromium ya ha terminado (lo pidió el responsable de #265 para separar un fallo de Chrome de uno del arnés).

Prueba propia: `tests/windowsChromiumTimeoutDiag.test.ts` levanta un servidor que nunca responde, provoca el timeout real de `Page.navigate` y comprueba el formato (`late=3ms documentPaused=1 gateReceived=1 documentResponses=0` en macOS).

## Qué falta

Este cambio todavía no corrige nada: hace falta el primer fallo de Windows con esta línea. Hay que aplicarlo solo en las ramas afectadas (#259, #267, #268 y las que vuelvan a fallar en Windows). La corrección se elige con la tabla de arriba, sin ampliar tiempos ni reintentar.

## Actualización del 2026-12-28 (#298)

### Montajes locales en Windows

`tests/mountChromium.ts` usa Chrome con la configuración de la CI (proxy de 30 s y un único reintento del arranque) si Chrome está instalado y no se define `FILIGRANAS_MOUNT_CHROMIUM`. Antes, los montajes locales usaban Edge y el proxy de 10 s. El orden Edge/Chrome del producto no cambia: se decide en #300.

### `documentPaused=0` también aparece con Chrome

La tabla de diagnóstico propone cambiar a Chrome cuando `documentPaused=0`. No es suficiente: en la CI de Windows, ya con Chrome, hay 5 casos en 3 ejecuciones.

| Run | Casos | Montajes |
|---|---|---|
| 52154683101 | 1 | `quickRun` |
| 52156137777 (intento 1) | 3 | dos de terminal (RF-16) y `temaNegroIntenso` |
| 52160698557 | 1 | `editorUiMontaje` |

- Todos tienen `gateReceived=0`, `documentResponses=0` y `late` entre -1 y 2 ms. El documento no llega a pausarse en `Fetch`, y el bucle de Node no está retrasado. `late` es solo la desviación del temporizador de 10 s: no indica una espera de pocos milisegundos.
- Ocurre con ventana (`editorUiMontaje`) y sin ella (los demás), así que `headless` no lo explica.
- Hay 68 registros distintos de Windows con los montajes en Chrome (sin contar los que se repiten al reejecutar un run). Los 3 fallos usan la imagen `20261213.340.1` (33 registros); en los 35 de la imagen `20261207.335.1` no aparece ninguno. La muestra no basta para atribuirlo a la imagen o a la versión de Chrome.
- **Causa: desconocida.** No se añade ningún reintento de `Page.navigate` ni se amplían plazos: ocultaría una navegación que no termina. Para avanzar hay que saber si, al expirar, siguen respondiendo el navegador (`Browser.getVersion`) y la página (`Runtime.evaluate`).

### El arranque también se bloquea con Chrome en la CI

`Target.setAutoAttach` ha expirado con Chrome en 4 de esos 68 registros:

| Run | Reintento | Montajes que fallan |
|---|---|---|
| 49664828768 | aún no existía | `brainUiMontaje` y `browserQaMontaje` |
| 49664829545 | aún no existía | `brainUiMontaje` |
| 49903228143 | también expira | `brainUiMontaje` |
| 52263143626 (#312) | también expira (`late=2ms` y `late=7ms`) | `brainUiMontaje` |

- El fallo siempre afecta a `brainUiMontaje`, el primer test de la suite que abre Chrome. En los tres últimos casos, el siguiente montaje arranca bien.
- Ese primer montaje tarda 8,5 s de mediana y el siguiente, 2,8 s. Apunta a un arranque en frío en el runner, pero el tiempo también incluye la primera carga de Vite: es una hipótesis, no una causa demostrada.
- Edge no lo explica, y el cambio de los montajes locales no lo cubre: la CI ya usaba Chrome con un reintento.
- Siguiente comprobación: medir en la CI un arranque de Chrome aislado antes de la suite. Si ese primer arranque es el lento, un paso previo de calentamiento lo resolvería sin ampliar los plazos de los tests ni añadir reintentos.
