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
- En las 53 ejecuciones distintas en verde, ese primer montaje tarda 8,5 s de mediana (p90 9,8; máximo 11,9), el siguiente (`browserQaMontaje`) 2,8 s y el resto 3,2 s. No prueba un arranque lento de Chrome: el tiempo incluye también la primera carga de Vite y el propio test.
- Ninguna ejecución en verde usó el reintento de arranque, y las 2 que lo usaron fallaron. Encaja tanto con un arranque muy lento como con un bloqueo.
- Edge no lo explica, y el cambio de los montajes locales no lo cubre: la CI ya usaba Chrome con un reintento.

#### Medida en la CI

El paso «Chromium cold start (Windows)» ejecuta `scripts/ci/arranque-chromium.mjs` antes de la suite. Lanza Chrome dos veces con el `launch()` de los montajes, comprueba que responde por CDP y escribe cuánto tarda. También lo calienta. Solo en ese proceso, cada llamada CDP espera 60 s en lugar de 10 s. Si falla, deja un aviso y la suite se ejecuta igual.

| Lectura | Interpretación |
|---|---|
| `primero` de 10 s o más y `segundo` corto | Arranque en frío: el primer test habría podido agotar su plazo. El calentamiento está justificado |
| `primero` sin respuesta tras 60 s y `segundo` corto | Bloqueo del primer arranque, no lentitud |
| Los dos lentos o sin respuesta | El problema no es el arranque en frío |
| `primero` corto y `brainUiMontaje` falla igual | Se descarta el arranque en frío de Chrome |
| Los dos cortos y la suite en verde | No concluye nada por sí sola |

El fallo aparece en 4 de 68 registros (6 %). Harían falta unas 50 ejecuciones seguidas sin él para atribuir la mejora al calentamiento con un 95 % de confianza.

Los `Page.navigate` con `documentPaused=0` siguen abiertos: este paso no los explica ni los corrige.

## Actualización del 2026-12-29 (#298)

### Casos nuevos

| Run / job | PR | Casos | Montajes |
|---|---|---|---|
| 52405397995 / 162103972439 | #341 (documentos y un script) | 2 | `conexionesSeguridadSpecNavigatorMontaje` (Navigator) y `contextoReal` |

- Son ya 7 casos de `Page.navigate` con `documentPaused=0` en 4 ejecuciones. Los dos nuevos dan `late=0ms gateReceived=0 documentResponses=0`.
- Arranque medido antes de la suite: 5,0 s y 0,2 s. En los dos casos, Chrome ya había respondido a `Browser.getVersion` 0,26 s y 1,4 s después de empezar el montaje. El arranque en frío no los explica.
- El fallo de `terminalUiMontaje` en #342 (job 162096473543) es otro síntoma: la página cargó y lo que no llegó a tiempo fue el montaje de la terminal. No se cuenta aquí.

### Qué tienen en común los 7 casos

| Aspecto | Observado |
|---|---|
| Imagen | `20261213.340.1` en las 4 ejecuciones |
| Chrome | 159.0.8154.59 en los 5 casos que lo registran; los otros 2 no lo registran |
| Posición | Sin patrón: `editorUi`, `quickRun`, Navigator, `contextoReal`, tema y terminal (2) |
| Montaje anterior | Correcto en 5 de los 7. Los otros 2 forman parte de tres fallos seguidos en 52156137777 |
| Ventana | 6 sin ventana y 1 con ella |
| Puertos | Vite usa un puerto distinto en cada caso |
| Procesos sin cerrar | El registro no lista procesos huérfanos al terminar. No descarta los que quedaran entre un montaje y otro |

### Hipótesis sobre el arnés

| Hipótesis | Resultado | Evidencia |
|---|---|---|
| `Page.navigate` se envía antes de `Fetch.enable` o de `Target.setAutoAttach` | Descartada | `launch()` espera a que la página termine su preparación. En una traza local, la respuesta de `Fetch.enable` llega unos 570 ms antes de `Page.navigate` |
| Sesión CDP equivocada | Descartada | `Fetch.enable` y `Page.navigate` usan la sesión del mismo destino, el que devuelve `Target.createTarget` |
| Evento perdido antes de registrar el oyente | Descartada | El oyente se registra antes de la primera llamada CDP |
| El proxy no acepta conexiones | Sin indicios | Escucha antes de lanzar Chrome. `Fetch` pausa la petición antes de enviarla al proxy, y aquí no llega a pausarse |
| Cerrar la pestaña inicial bloquea la navegación | Sin demostrar | `launch()` cierra la pestaña inicial justo antes de `Page.navigate`. 10 arranques locales (5 sin ventana y 5 con ella) navegaron bien; son muy pocos para un fallo tan raro |
| El navegador entero deja de responder | Poco probable | En los 6 casos con `totalMs`, el cierre terminó en 1,9-6,2 s. Si `Browser.close` no respondiera, tardaría al menos 10 s |

**Causa: sigue sin conocerse.** No se cambia el arnés ni se amplía ningún plazo.

### Diagnóstico añadido

Solo en los montajes (`tests/mountChromium.ts`) y solo cuando `Page.navigate` ya ha agotado sus 10 s, el error añade:

```
browser=<estado>/<ms> page=<estado>/<ms> network=<estado>/<ms> lastEvent=<método>/<origen>/<ms> lastPageEvent=<método>/page/<ms>
```

- `browser`, `page` y `network` son `Browser.getVersion`, `Runtime.evaluate` y `Storage.getCookies`, lanzadas a la vez con un límite de 1 s. Estados: `ok`, `error` (respondió con un error) o `no` (sin respuesta).
- `network` pregunta por las cookies porque las gestiona el servicio de red de Chrome. La respuesta se descarta.
- `lastEvent` es el último evento CDP recibido, con su origen (`browser`, `page` u `other`) y su antigüedad. `lastPageEvent` es el último de la página navegada. Si no hubo ninguno, el valor es `none`.
- Solo se escriben nombres de métodos y tiempos, nunca URL, parámetros ni respuestas.
- El test falla igual, como mucho 1 s más tarde. La aplicación no activa la opción y conserva el texto anterior.

**`page` no indica por sí solo si la página está bloqueada ni si hay una navegación pendiente.** Con una navegación pendiente a propósito, `Runtime.evaluate` se comportó así:

| Entorno | Situación | Resultado |
|---|---|---|
| Windows local, Chrome 158 | Servidor retenido | Sin respuesta en 2,5 s; tras `Page.stopLoading` respondió en menos de 10 ms |
| Windows local, Chrome 158 | Petición pausada en `Fetch` | Igual |
| Windows en la CI (job 162117397182) | Servidor retenido | Sin respuesta en 1 s |
| macOS en la CI (job 162117397192) | Servidor retenido | Respondió a los 155 ms |

No se sabe si la diferencia se debe a la plataforma, a la versión o al momento.

- `page=ok`: la página responde. No demuestra que la navegación no haya empezado.
- `page=no`: la página no respondió en 1 s. Puede estar bloqueada o tener una navegación pendiente.

| Lectura con `documentPaused=0` | Interpretación |
|---|---|
| `browser=no` | El proceso principal de Chrome no respondió en 1 s |
| `browser=ok network=no` | El servicio de red no respondió en 1 s. Orienta hacia un bloqueo ahí, antes de pausar la petición |
| `browser=ok network=ok page=ok` | Responden los tres. Se descarta que la página esté bloqueada en ese momento |
| `browser=ok network=ok page=no` | No concluye: página bloqueada o navegación pendiente |

`lastPageEvent` completa la lectura:

- `Page.frameStartedNavigating` o `Network.requestWillBeSent` con menos de unos 10 s de antigüedad: la navegación empezó y se paró antes de que `Fetch` la pausara.
- Cualquier otro evento no concluye nada. En macOS, el último fue `Page.lifecycleEvent` aunque la navegación había empezado.

**Siguiente paso:** leer esta línea en el próximo fallo de Windows. Un solo caso orienta, pero no demuestra la causa.

## Actualización del 2026-12-29 (#298): diagnósticos reales, espera del almacén de cookies y primera medida en CI

### Primeros cinco casos con el diagnóstico nuevo

Ya hay cinco fallos de Windows con `Page.navigate` y la línea completa de diagnóstico (sin la espera de #368). Los cinco comparten `browser=ok`, `documentPaused=0`, `gateReceived=0` y `documentResponses=0`; cuatro dan `page=no` y `network=no`, y el quinto responde tarde a ambos.

| Run / job | PR | Caso | Lectura del diagnóstico |
|---|---|---|---|
| 52482546593 / 162360485764 | #363 | `splitsWorkspaceMontaje.test.ts:234` | `browser=ok/1ms page=no/1001ms network=no/1001ms lastEvent=Network.loadingFinished/other/8252ms lastPageEvent=Page.lifecycleEvent/page/9501ms`; `browser_launched@1234ms(Chrome/159.0.8154.59)`; `totalMs=12237` |
| 52487695822 / 162377728978 | #366 | `brainLecturaMontaje.test.ts:150` | `browser=ok/198ms page=no/1000ms network=no/1000ms lastEvent=Target.attachedToTarget/browser/443ms lastPageEvent=Page.lifecycleEvent/page/9501ms`; `browser_launched@988ms(Chrome/159.0.8154.59)`; `totalMs=11990` |
| 52487695822 / 162377728978 | #366 | `brainUiMontaje.test.ts:398` | `browser=ok/1ms page=no/1000ms network=no/1000ms lastEvent=Network.loadingFinished/other/7007ms lastPageEvent=Page.lifecycleEvent/page/9500ms`; `browser_launched@1740ms(Chrome/159.0.8154.59)`; `totalMs=12742` |
| 52490346269 / 162386636871 | #365 | Reintento de Monaco (`cargasDiferidasMontaje`) | `browser=ok/1ms page=no/1002ms network=no/1002ms lastEvent=Network.loadingFinished/other/7711ms`; `documentPaused=0 gateReceived=0` (suite 515 s) |
| 52494822153 / 162401936219 | #366 | `.dropdown` de la barra lateral | `browser=ok/1ms page=ok/965ms network=ok/576ms`; `documentPaused=0 gateReceived=0` |

- El proceso principal del navegador responde en todos (`Browser.getVersion` en 1-198 ms), así que el navegador no está bloqueado entero.
- En el quinto caso (`52494822153`), `network` respondió a los 576 ms y `page` a los 965 ms, no al instante. Encaja con un almacén de cookies que termina de cargar unos 10,6 s después de enviar `Page.navigate` (justo pasado el límite de 10 s), aunque es una interpretación y el registro no muestra esa carga.
- Además, en el job `162393381660` (#366, commit `ba935cf`), un montaje de Composer dio `qa_navigation_timeout` con `browser_launched@530ms -> page:html_parsed@9323ms` (`totalMs=13411`): `Page.navigate` respondió cerca de su límite de 10 s y la carga no terminó en la espera posterior. Puede ser el mismo retraso inicial algo más corto o un equipo saturado.
- En el caso de `brainLecturaMontaje`, el último evento fue `Target.attachedToTarget/browser/443ms`: un adjunto de destino 443 ms antes de medir. En los otros casos con `network=no`, el último evento es de `other` (`Network.loadingFinished`) y el último de la página es `Page.lifecycleEvent`, de hace 9,5 s. Ninguno registra el inicio de la navegación.
- En Windows local, con una navegación pendiente a propósito, `Storage.getCookies` respondió `ok/1ms`; no se reprodujo el `network=no`. Sigue siendo una diferencia local (Chrome 158) frente a la CI (Chrome 159), no una prueba.

### Hipótesis: el primer uso del almacén de cookies en un perfil nuevo

Los montajes usan un perfil temporal nuevo por arranque (`mkdtemp` + `--user-data-dir`). La primera navegación HTTP llega después de que el navegador responda, pero antes de que ese perfil haya usado su almacén de cookies.

| Fuente | Plataforma | Qué observó | Qué aporta aquí |
|---|---|---|---|
| `denn-gubsky/loomcycle#3524` | macOS, Chrome 158 | `Fetch.requestPaused` no llegaba. Una traza mostró ~20 s en `CookieMonster::GetCookieListWithOptionsAsync`. Se evitó con `--use-mock-keychain` / `--password-store=basic`. | Señala al almacén de cookies como causa de que la petición no llegue a `Fetch`. No es Windows y esos interruptores no tienen equivalente directo allí. |
| `zendriver#319` | Windows | `PersistentCookieStore` / OSCrypt: mediana de ~2 s y casos de más de 20 s en el primer uso. La solución fue esperar a que `Storage.getCookies` respondiera. | Es el caso de Windows y coincide con `network=no` y las esperas medidas en nuestra CI. |

### Primera medida en la CI de Windows (#368, run 52490491973, commit `74b3f38`)

En la primera ejecución de la CI con esta espera previa, **Windows** completó 577 pruebas (574 correctas, 0 fallos) y registró 15 montajes en los que `Storage.getCookies` tardó más de 2 s:

| Espera de `Storage.getCookies` | Montajes |
|---|---|
| 16.902 ms | 1 |
| 5.022 ms | 1 |
| 3-4,1 s | 3 |
| 2,1-2,9 s | 10 |

En **macOS**, ninguna espera superó 2 s.

- El retraso en `Storage.getCookies` existe en nuestra CI de Windows y puede superar por sí solo los 10 s de `Page.navigate`. El montaje de 16,9 s, sin esta espera previa, probablemente habría fallado con la firma de esta issue.
- Coincide con la distribución descrita en `zendriver#319` (mediana de ~2 s y picos mucho mayores).
- **La causa sigue sin estar demostrada como única:** es una sola ejecución en verde, no hay traza interna del almacén de cookies y no prueba que el límite de 25 s baste siempre.

### Qué se ha cambiado

- `launch()` tiene una opción explícita `waitForCookieStore`, desactivada por defecto. Solo `tests/mountChromium.ts` la activa; la aplicación (`launch(msg.config)` del broker), las pruebas que llaman al runtime directamente y el calentamiento de CI (`scripts/ci/arranque-chromium.mjs`) la dejan desactivada.
- Con la opción activa, después de `Target.setDiscoverTargets` y antes de devolver el navegador, se espera una vez a `Storage.getCookies` y se descarta la respuesta. No se envía `Page.navigate` antes de esa espera y no se añade ningún reintento de navegación.
- La espera tiene su propio plazo, `COOKIE_STORE_TIMEOUT_MS = 25_000`, gestionado por el temporizador único de `callWithDeadline` (independiente del límite de 10 s de `Pipe.call`). No se modifican las líneas de `Pipe` que toca la PR #362/#364.
- Si vence: error `qa_cookie_store_timeout: <ms>ms`. Si Chrome responde con error: `qa_cookie_store_failed: <ms>ms (<mensaje>)`. El error lleva el tiempo medido (`cookieStoreMs`).
- Al fallar el lanzamiento, el `catch` cierra el proxy, mata y espera al navegador y reintenta el borrado del perfil temporal con un bucle acotado (5 intentos cada 100 ms, sin `maxRetries` de `fs.rm`, que multiplica reintentos por nivel de carpeta en Windows y podía retener el error original más allá del límite de 15 s de producción).
- En los montajes que llaman a `launch()` directamente (`tests/opencodeUi.test.ts` y `tests/editorUiMontaje.test.ts`), `launch()` queda dentro del `try` para cerrar siempre el servidor Vite en `finally` si falla el arranque.
- El arnés de Brain (`tests/brainUiMontaje.harness.ts`) y el de Quick Run (`tests/quickRun.harness.ts`) registran `cookie_store_ready` (con los ms de la fase) o `cookie_store_failed` en `phases=`. Si la espera supera 2 s, el runtime escribe una sola línea `[chromium] cookie_store_ready <ms>ms`; un montaje normal no añade salida.
- `tests/cookieStoreReadiness.test.ts` cubre: respuesta tardía dentro del plazo, vencimiento real de `callWithDeadline` (comprobando limpieza de `pending`), error de CDP, opción desactivada sin llamar a `Storage.getCookies`, garantía de que `launch()` la deja desactivada por defecto y borrado del perfil temporal al expirar.

**Por qué 25 s y ajuste de los 7 montajes de 30 s a 45 s:** `zendriver#319` documenta más de 20 s en Windows y nuestra CI ya midió un pico de 16.902 ms; mantener `COOKIE_STORE_TIMEOUT_MS = 25_000` deja margen sobre ambos. En la CI de Windows, lo previo a la espera duró 0,3-1,3 s en 14 de los 15 montajes lentos y 3,3 s en el de 16,9 s: con un vencimiento de 25 s (o un reintento previo de 10 s de `Target.setAutoAttach`) más el cierre, los 7 montajes con límite de 30 s (`conexionesSeguridadSpecNavigatorMontaje` ×4, `opencodeUi`, `quickRun` ciclo principal y `terminalUi` sin GPU) quedaban expuestos a que el plazo del test tapara `qa_cookie_store_timeout`. Se suben solo esos 7 montajes a 45 s (el mismo escalón que ya usan `coautoriaUi`, `contextoReal`, `quickRun` #207 y `windowsChromiumTimeoutDiag`), sin cambiar el plazo de otros tests ni el límite de 10 s de `Page.navigate`.

### Cómo leer los próximos resultados de Windows

| Resultado | Lectura |
|---|---|
| `phases=` contiene `cookie_store_ready` con varios segundos en Windows, y dejan de aparecer `Page.navigate` con `documentPaused=0` | Apoya la hipótesis. No la demuestra con un solo verde: harán falta varias ejecuciones de Windows y comparar con la frecuencia anterior. |
| Aparece `qa_cookie_store_timeout: <ms>ms` cerca de 25 s | Demuestra que `Storage.getCookies` no respondió en 25 s, pero no demuestra por sí solo que el bloqueo esté en el almacén de cookies: un servicio de red bloqueado o caído por otra causa daría el mismo resultado. |
| El montaje completa `cookie_store_ready` rápido y vuelve el fallo de `Page.navigate` con `documentPaused=0` | La hipótesis no basta: el bloqueo está después de la espera de cookies o hay otra causa. El diagnóstico actual se conserva. |
| El fallo cambia a `browser=no` o a un error de CDP | Es otra lectura; no se corrige ampliando plazos. |

**La causa sigue sin estar demostrada como causa única.** Este cambio hace medible la espera de `Storage.getCookies` y separa esa fase de otros bloqueos; la confirmación o el descarte tienen que venir de nuevas ejecuciones repetidas en la CI de Windows.

### Fallo en lanzamiento directo sin espera (#374, job 162440376338)

En la CI de Windows de #374 (que solo modifica el editor), con #368/#370 ya integrados en `main`, falló `tests/windowsChromiumTimeoutDiag.test.ts:80` con `Page.navigate late=0ms documentPaused=0 gateReceived=0 documentResponses=0`. Esa prueba llamaba a `launch(config)` directamente, sin `waitForCookieStore`. La prueba siguiente del mismo archivo, que usa `mount.launch` (con la espera activa), registró `cookie_store_ready 2162ms` y pasó.

- Es un dato a favor de la hipótesis —el fallo reapareció precisamente en una prueba que navegaba con perfil nuevo sin la espera, mientras la contigua con espera absorbió 2,16 s—, pero **no demuestra la causa**.
- Las dos pruebas de `tests/windowsChromiumTimeoutDiag.test.ts` que llaman a `launch()` directamente y navegan con perfil nuevo pasan ahora solo `{ waitForCookieStore: true }` (sin activar `diagnoseNavigation` en la de la línea 80, para seguir verificando el formato de error de producción) y suben su límite de 30 s a 45 s (hasta 25 s de espera de cookies + 10 s de `Page.navigate` expirado + arranque y cierre).
- Las pruebas cuyo objeto es el arranque exacto de producción (`tests/cookieStoreReadiness.test.ts`, `tests/browserQaCompatLayer.test.ts`, `tests/browserQaRuntime.test.ts` opt-in y `scripts/ci/arranque-chromium.mjs`) y el propio broker de producción siguen sin activar `waitForCookieStore`.

### El almacén también agota su propio plazo (#372)

En el [job de Windows 162441871069](https://github.com/ProyectoGT/filigranas-ide/actions/runs/52506651431/job/162441871069), Chrome 159 registró 11 esperas por encima de 2 s. La suite terminó con 659 pruebas correctas, 2 fallidas y 3 omitidas:

| Montaje | Hora UTC de fin | Resultado |
|---|---|---|
| StudioComparador | 11:11:57 | `Storage.getCookies` agotó sus 25 s (`qa_cookie_store_timeout: 25012ms`), antes de navegar. |
| Tema Negro intenso | 11:12:31 | Cookies listas a los 24.573 ms de espera; HTML leído a los 27.780 ms y `qa_navigation_timeout` después. |

El comando usó `--test-concurrency=1`. Los dos montajes están en archivos distintos y sus intervalos, calculados con las horas de fin y las duraciones del log, son aproximadamente 11:11:30–11:11:57 y 11:11:58–11:12:31. No se solaparon. El calentamiento del binario había medido 6,1 s en el primer arranque y 0,4 s en el segundo, antes de la suite. Eso descarta que un arranque frío del binario baste para explicar estos casos; el registro no mide carga del runner ni de sus procesos auxiliares.

La espera medida es la primera lectura del almacén de un perfil nuevo. En Chromium, el backend SQLite espera la inicialización de su delegado criptográfico antes de despachar la lectura. OSCrypt usa DPAPI en Windows, mientras que App-Bound Encryption requiere el directorio de datos predeterminado y los montajes usan directorios temporales. Eso sitúa la espera en una ruta que incluye OSCrypt y la base de datos, pero el tiempo de CDP no permite atribuirla a DPAPI, SQLite o al servicio de red por separado. [Carga del backend SQLite](https://chromium.googlesource.com/chromium/src/net/+/HEAD/extras/sqlite/sqlite_persistent_cookie_store.cc) · [OSCrypt en Windows](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/components/os_crypt/async/browser/os_crypt_win.cc) · [Requisitos de App-Bound Encryption](https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/os_crypt/app_bound_encryption_win.cc).

### Comparación intercalada en CI y corrección

En Windows, después de la suite del commit `631217c`, la sonda completó 27 rondas intercaladas. Las cifras se refieren a la primera lectura de cookies. [Registro del job de Windows](https://github.com/ProyectoGT/filigranas-ide/actions/runs/52609348383/job/162795300228).

| Variante | Mediana | Máximo | Esperas > 2 s |
|---|---:|---:|---:|
| A · perfil nuevo | 1.518 ms | 2.864 ms | 4 |
| B · copia de un perfil inicializado | 8 ms | 28 ms | 0 |
| C · apertura anticipada de SQLite | 1.697,5 ms | 2.740 ms | — |

Con copia y arranque incluidos, B tardó aproximadamente 505 ms frente a 1.750 ms de A. C no mejoró la mediana. En ninguna variante reapareció la espera de 24–25 s, así que **B no está demostrada contra ese extremo**. La comparación tampoco identifica qué operación interna de Chrome produce el retraso.

Se aplica B a los montajes de Windows ejecutados con `pnpm test`. El lanzador inicia Chrome una vez con un perfil temporal vacío y el proxy sin orígenes permitidos, espera al almacén de cookies y cierra el navegador. Publica el manifiesto por renombrado antes de iniciar los procesos de test. El manifiesto registra la versión reportada por Chrome y la identidad de su ejecutable. Cada montaje prepara y valida su propia copia, omite los archivos de bloqueo y comprueba la integridad del SQLite y que el almacén esté vacío. Un fallo de preparación o copia se registra y vuelve al perfil nuevo. El arranque del montaje y sus comprobaciones conservan sus propios errores.

El [job de Windows de `a4bd7b5`](https://github.com/ProyectoGT/filigranas-ide/actions/runs/52618156015/job/162825491861) avisó de que falló la preparación y todos los montajes usaron perfiles nuevos. Sus 484 s no son una medida de B. El aviso de esa versión no permite identificar la causa. En local se reprodujo el fallo del cierre anterior al retrasar la salida de Chrome más de 1.500 ms. Solo la preparación de la plantilla dispone ahora de hasta 8 s para esperar la salida limpia tras el cierre de CDP. La publicación también tolera bloqueos transitorios de SQLite o del sistema de archivos. El lanzador registra la duración de una preparación correcta y el recuento final de copias correctas y fallidas.

El lanzador borra el directorio de su propia suite al terminar o si se ejecuta su manejador de interrupción. En Windows, enviar `SIGTERM` desde otro proceso termina el lanzador sin ejecutar el manejador y puede dejar el directorio temporal. Los montajes conservan `cookie_store_ready` y los plazos previos. Los comandos directos con `node --test` no inicializan la plantilla. Browser QA usa los valores predeterminados y la sonda se retiró de la CI.

### Comparación local antes y después

Windows, Chrome 158.0.8127.110 y Node 26.0.0. Se ejecutaron los mismos 35 archivos que usan el arnés de montaje o llaman a su lanzador, en siete bloques de cinco con `--test-concurrency=1`. Se midió tiempo de pared de los siete bloques, incluida la preparación de una plantilla por bloque en la segunda pasada. Una instrumentación local registró también las lecturas inferiores al umbral habitual, sin contar la inicialización de la plantilla.

| Pasada | Duración | Pruebas | Lecturas | Mediana | Máximo |
|---|---:|---:|---:|---:|---:|
| Antes · perfiles nuevos | 385,4 s | 118/118 | 57 | 1 ms | 117 ms |
| Después · copias | 325,6 s | 118/118 | 57 | 1 ms | 10 ms |

No hubo fallbacks de la plantilla en la segunda pasada. La mediana ya era baja en local y ninguna lectura superó los 2 s. La diferencia de duración describe estas dos pasadas y no aísla el efecto de la plantilla. Dos pruebas de diagnóstico que llamaban directamente al runtime usaban su navegador predeterminado (Edge en Windows) en la primera pasada y usaron Chrome, el ejecutable de la plantilla, en la segunda. Se comprobaron dos trabajadores concurrentes, aislamiento de cookies, almacenamiento y preferencias, la recuperación ante una copia parcial o una base dañada y la limpieza con Chromium activo al invocar el manejador mediante `process.emit('SIGTERM')`. Esa simulación no reproduce una señal externa en Windows.

Quedan pendientes las tres ejecuciones consecutivas de la suite TS completa y observar nuevas ejecuciones de CI de Windows, en particular si vuelve una espera de 24–25 s.
