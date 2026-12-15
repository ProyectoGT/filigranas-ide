# Auditoría del núcleo TypeScript RF-03 / RF-04 / CA-04 / CA-08

Fecha: 2026-12-14. Base exacta: `7e15f06df1c3f0c27c8d8b267bf27e56b302be47` (`origin/main` al despacho). Rama: `sesion/v41-nucleo-dominio-ts`. Autor: `BilalGates <bidatechsolutions@gmail.com>`.

Modelo y esfuerzo efectivos: Codex `gpt-6.1-sol`, `medium`, comprobados en `orca orchestration worker-show --dispatch ctx_af5bbe08c92d --json --full`, campo `worker.startOptions.launch.effective`. Entorno local macOS, Node `v26.14.0`, pnpm `11.13.1`. Se consultaron las reglas, el inventario V1, la norma del semáforo y la skill `debug`; no hay cambios visuales.

## Defectos reproducidos y correcciones

Las pruebas están en `tests/nucleoDominioTs.test.ts`. Cada identificador D corresponde a un defecto reproducido; los sufijos aíslan variantes que podrían quedar ocultas por la primera aserción fallida.

| ID | Rojo observado sobre la base | Corrección y cobertura verde |
| --- | --- | --- |
| D1 | `/\\evil.test/x` se aceptaba como ruta local aunque el navegador la interpreta como autoridad externa. También se aceptaban controles y barras inversas codificados en rutas. | Rechazo previo de barras inversas, C0/DEL y sus codificaciones; lista permitida de protocolos conservada. Casos `javascript:`, `vbscript:`, `data:text/html`, `%09`, NUL, fragmentos, rutas, HTTP(S) y mailto; idempotencia de `sanitizeUrl`. |
| D2 / D2b | `fmtTokens(Infinity)` producía `InfinityM`; fechas corruptas o cadenas extremas se devolvían literalmente; fechas inválidas exponían `NaN`/componentes indefinidos. El timestamp 0 se confundía con ausencia. | Marcadores estables `0`, `fecha desconocida`, `--:--` y ordinal 0; validación del rango de Date; timestamp 0 válido. |
| D3 | El 1 de julio de 2026 a medianoche en Madrid tenía ordinal 181 en lugar de 182 por dividir milisegundos atravesando el cambio de hora. | Suma de días del calendario gregoriano, con año bisiesto y sin dependencia de DST. |
| D4 | Un listener síncrono de abort que iniciaba otra carga dejaba vigente el token exterior y perdía el controlador anidado. | Se publica la generación/controlador antes de abortar el anterior y cada token captura su controlador. Cancelación y promesas A1 → B → A2 cubiertas; la navegación normal ya pasaba sobre la base. |
| D5 | `/mod`, `/re`, `/` y comandos con argumentos consumían el primer resultado aproximado, perdiendo texto y comillas. | Solo se ejecuta una coincidencia local exacta. Consultas de menú siguen siendo aproximadas; texto con argumentos, múltiples espacios o líneas adicionales viaja íntegro al proveedor. |
| D6 | `moveBlock(..., NaN, 1)` movía el primer bloque y los índices fraccionarios se truncaban; inserciones con índices obsoletos se aplicaban a otro bloque. | Índices enteros y dentro de rango; inserciones inválidas no alteran el documento. Orden texto/archivo/ref, saltos, inserción, movimiento, fusión al retirar y ausencia de mutación cubiertos. |
| D7 / D7b | Dos mensajes de adjuntos sin texto podían solaparse por igualdad de cadena vacía; IDs repetidos en current o anteriores al solape se duplicaban. | El solape por texto exige texto visible; se deduplican IDs también en la salida solapada. Se mantiene la confirmación de mensajes locales con texto igual. |
| D8 / D8b | Se aceptaba `deliverable=true` sin SHA o con evidencia contradictoria; una revisión draft se anunciaba como aprobada. | Aceptación completa exige SHA, árbol limpio, estado ready, ausencia de bloqueos y contadores enteros coherentes. Las consultas y la etiqueta del baseline exigen revisión approved. Se conserva aceptación parcial explícita sobre candidata válida. |
| D9 / D9b / D9c | Pulso conservaba duplicados/costes inválidos y orden de entrada; el manifiesto se elegía por posición y se mezclaban proyectos. | Validación de campos y costes enteros no negativos, orden descendente por fecha y desempate por ID, deduplicación y límite finito. Pulso y consola rechazan mezclas o propietario ausente; manifiesto más reciente válido. `observe_only` y encargos vacíos conservados. |
| D10 / D10b | La caché por sid devolvía datos de otro proyecto; un threadId compartido reemplazaba al dueño previo. | Propietario por sesión, comparación normalizada de barra final y rechazo explícito de reutilización entre proyectos/sesiones, también durante aperturas concurrentes. |
| D11 / D11b / D11c | Items repetidos se pintaban dos veces, herramientas sin estado se marcaban `ok` y contenido nulo rompía la proyección. | Un ID conserva posición y recibe su último valor; IDs vacíos/items nulos se descartan. Contenido nulo tolerado. Solo completed prueba finalización; failed/declined, success=false o código no cero representan fallo. Estado desconocido se presenta pendiente con el vocabulario existente `running`. |
| D12 | Reemplazar una ficha por otra manteniendo la cantidad durante visión enviaba la anterior; editar durante ensureSession borraba el nuevo borrador. | Comparación de contenido de fichas y borrador tras las esperas, además de modelo/motor tras visión. Cancelación sin transporte ni limpieza si se editó. |
| D13 | Un transporte fallido sobrescribía el siguiente borrador ya escrito. | Restauración solo si se había limpiado el compositor y sigue vacío. El borrador más reciente conserva prioridad. |
| D14 / D14b / D14c / D14d | Tras server/closed se devolvía la caché sin abrir; aperturas/permisos tardíos repintaban estado; cambiar el threadId dejaba el anterior accesible. | Época de servidor, caché desconectada, reapertura, invalidación de respuestas y permisos tardíos, retirada del hilo sustituido y filtrado de eventos desconectados. |

`escapeHtml` conserva el contrato de escape de texto crudo: escapa los cinco caracteres HTML, incluidas entidades literales. No se convierte en idempotente: `&lt;script&gt;` debe mostrarse literalmente, por lo que su ampersand debe escaparse. Hacer idempotente esa operación cambiaría el significado del texto. La idempotencia comprobada es la del saneado de URL; el escape se aplica una vez en la frontera HTML.

## Evidencia rojo → verde

1. Primera batería de 12 pruebas contra la base: `pass 1`, `fail 11`, `skipped 0`, `todo 0`.
2. Se añadieron variantes independientes mientras aparecían fallos de solape, campos nulos, espera de envío y reconexión. Cada nueva corrección tuvo una ejecución fallida previa.
3. Reejecución final controlada de las 27 pruebas contra los nueve módulos originales recuperados mediante `git show 7e15f06:...`: `pass 2`, `fail 25`, `skipped 0`, `todo 0`, salida 1. Los dos casos ya correctos son navegación ordinaria de la guardia y conservación del orden con índices válidos. Se restauraron los bytes corregidos en un bloque `finally`; no se usó reset ni se modificó la base de Git.
4. Sobre la corrección: las 27 regresiones pasan; la suite dirigida, con las tres suites existentes, da `pass 42`, `fail 0`, `skipped 0`, `todo 0`.

El arnés Codex carga el cuerpo real de `codexSessions.ts` con `stripTypeScriptTypes` y sustituye solo imports IPC/store/journal/formato por dobles locales. Se prueban las funciones exportadas reales, respuestas controladas y efectos de store; no se llama a proveedores, Tauri, red ni DOM. Las otras ocho unidades se importan directamente. Los logs de esta sesión se guardaron en `/tmp/nucleo-*.log`; los conteos y reproducciones duraderos están aquí y en la suite versionada.

## Verificación final

Ejecutada después de los últimos cambios de implementación y pruebas:

```text
pnpm install --frozen-lockfile
pnpm build
node --experimental-strip-types --test tests/nucleoDominioTs.test.ts tests/engineering.test.ts tests/core.test.ts tests/composerAttachments.test.ts
pnpm test
pnpm test --test-concurrency=1
```

- Instalación congelada correcta, sin cambios de manifiesto ni lockfile.
- Build correcto: cero errores TypeScript y cero chunks `mock-*.js` / `mocks-*.js` en dist.
- Suite dirigida: `tests 42`, `pass 42`, `fail 0`, `skipped 0`, `todo 0`.
- Suite completa, ejecución final de `pnpm test`: `tests 415`, `pass 409`, `fail 5`, `skipped 1`, `todo 0`. Fallan los montajes Chromium de Observar, SessionBar, cabecera QuickRun, preview y splits, con timeouts y errores de carga de módulos HTTP 502. El único skip es el Chromium real opt-in ya existente; no se añaden skip/todo.
- Suite completa con `--test-concurrency=1`: `tests 415`, `pass 413`, `fail 1`, `skipped 1`, `todo 0`. Solo falla `tests/quickRunCabecera.test.ts:167`, timeout de 45 s esperando la cabecera de Desk (`header=false`, `qr=false`). Todas las regresiones del encargo pasan. La suite completa NO queda verde y se entrega esta limitación sin alterar archivos fuera de alcance ni aumentar timeouts.
- Contraste del fallo restante: se recuperaron temporalmente los nueve módulos originales del SHA base y se ejecutó solo `tests/quickRunCabecera.test.ts`. Resultado `pass 0`, `fail 1`, `skipped 0`, `todo 0`, con el mismo timeout de 45 s y `header=false`, `qr=false`; las correcciones se restauraron en `finally`. El fallo también existe sin los cambios de este encargo en el entorno de validación actual.
- Incidencia intermitente conservada: otra ejecución completa del árbol final dio `pass 407`, `fail 7`, `skipped 1`, `todo 0` (86 s), añadiendo fallos de Composer y Flow. La ejecución completa previa a ampliar las regresiones daba `pass 399`, `fail 0`, `skipped 1`; reintentar Flow y splits aislados dio `pass 9`, `fail 0`, `skipped 0`. Las repeticiones no cambian código ni omiten pruebas. Esto acredita intermitencia de algunos montajes; no prueba su causa ni estabilidad bajo carga concurrente.
- `git diff --check` correcto. Solo se modifican los once archivos reservados.
- Avisos preexistentes: pnpm ignora opciones globales `globalPackagesConfig`/`globalShims`; Vite avisa del import estático y dinámico de Tauri event. No son errores TS.

## Límites y N/V

- Sin Rust/cargo, `.app`, instalación nativa, proveedores autenticados, llamadas IPC reales ni recorrido visual. La carpeta principal no se edita. La única publicación externa es la rama/PR solicitada; no se consulta CI remota ni se fusiona.
- `Opened` no incluye proyecto del proveedor. El frontend garantiza que sus solicitudes/cache no mezclan dueños, pero no puede acreditar que un backend comprometido devolvió el hilo del proyecto solicitado. Tampoco resuelve symlinks o equivalencias del sistema de archivos: la propiedad usa la ruta recibida sin barra final.
- `mergeLateHistory` no recibe proyecto/sesión; su llamador debe pasar listas del mismo ámbito. Este encargo corrige duplicación y solapes dentro de esas listas, sin afirmar aislamiento de callers externos al ámbito.
- Si falla un envío mientras el usuario ya escribe otro mensaje, se conserva el nuevo borrador y no se restaura encima el anterior. No se añade almacenamiento de múltiples borradores fallidos.
- La evidencia completa de ingeniería proviene del gate; la proyección comprueba coherencia, no ejecuta criterios ni verifica commits. Las aceptaciones parciales siguen necesitando su nota explícita.
- Los índices enteros que siguen dentro del rango pero apuntan a otro bloque tras un cambio concurrente no son distinguibles con la API basada en índices. Harían falta IDs/revisión de documento en los callers; no se promete resolverlo aquí.

Refs #172 #175 #170.
