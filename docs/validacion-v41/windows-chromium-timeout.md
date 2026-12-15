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
