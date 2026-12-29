# CA-05 / UX-39 · paneles sin solape

15 de diciembre de 2026. Base `origin/main` `d0badb1d0cb39f2616eb634e626cba44a9357830`.
Refs #172 #175 #170; reproducción del hallazgo medido por #272.

## Causa y cambio

La presentación heredada de `patches/before.css` coloca `.sheet-slot` fija a la ventana, reserva `50vw` como padding central y fuerza `flex:auto!important` en el chat. A 1100 px, `patches/after.css` amplía esa hoja al ancho central completo. El divisor calcula anchos, pero esas reglas impiden repartirlos entre las superficies.

`SplitWorkspace.css` restablece el reparto flex en la zona central desde 861 px, elimina la posición fija y la reserva antigua y aplica el ancho existente `--ws-w` con los mínimos ya definidos en `chatPanels.ts`: chat 300 px, herramienta 360 px. El límite CSS se vuelve a calcular al redimensionar la ventana; no cambia el valor persistido. Se conserva el controlador existente de arrastre, flechas, doble clic y almacenamiento. No cambia la paleta ni los archivos de configuración del semáforo (16/16, paso 23, reserva 48).

## Reproducción

```sh
pnpm install --frozen-lockfile
pnpm build
node tests/panelesSolapeFinal.mjs --phase=green --mockup=/ruta/Filigranas-v4-mockup.html
```

Para el rojo se ejecutó el mismo recorrido dirigido sobre el bundle construido antes del cambio, con `--phase=red`. El test reutiliza el driver CDP, el transporte IPC sintético y los helpers de navegación de `comparar-mockup-v4.mjs`; no modifica ese archivo ni ejecuta su suite completa. Si cambia su punto de extensión, el test falla expresamente. Bundle de producción servido por HTTP local, perfil Chromium temporal, escala 1, temas aplicados desde Ajustes. Se miden rectángulos reales con `getBoundingClientRect`, intersección y respuesta a eventos CDP de teclado y puntero.

Los JSON y PNG propios están en [paneles-solape-final-capturas](paneles-solape-final-capturas/). Incluyen apertura de Brain, flecha derecha, arrastre de 48 px a la izquierda, cierre/reapertura, recarga del mismo origen, extremos del divisor y (verde) cambio entre ambos tamaños con un ancho extremo guardado. Las capturas muestran Brain abierto con ancho restablecido por doble clic; las medidas intermedias permanecen en JSON.

## Resultados

Chromium `159.0.8154.59`, seis escenarios correctos (dos tamaños × tres temas). En cada tamaño los tres temas producen las mismas medidas:

| Viewport | Rojo chat / Brain | Solape rojo | Verde chat / Brain | Solape verde | Teclado / arrastre |
| --- | --- | --- | --- | --- | --- |
| 1440×900 | 456 / 720 px | 0 px² | 380 / 788 px | 0 px² | +24 / −44 px |
| 1100×760 | 286 / 836 px | 206.492 px² | 380 / 448 px | 0 px² | +24 / −44 px |

En rojo la flecha derecha reducía el chat 368 px a 1440 y 286 px a 1100; el arrastre no movía el reparto. En verde se alcanza el mínimo de chat de 300 px y el mínimo de Brain de 360 px: máximos de chat 808 px y 468 px respectivamente. Tras guardar 808 px en el tamaño amplio, reducir a 1100 limita visualmente el chat a 468 px, sin solape. Cerrar/reabrir y recargar conserva el ancho arrastrado de 360 px. El desplazamiento del puntero es de 48 px; el ancho cambia 44 px por los 4 px entre el borde del chat y el centro del separador.

Instalación congelada y `pnpm build` correctos. La ejecución verde inicial detectó una laguna del arnés: CDP no tenía activada la pestaña de aplicación para la primera tecla ni para los extremos tras recarga. Se añadió `Page.bringToFront`, se fijó la captura antes de los cambios y se repitió el recorrido dirigido: 6/6 correctos, incluidos los extremos 300/360. No se repitió una suite general ni se ejecutaron pruebas de proveedor.

## Límites

Esto acredita geometría y persistencia de presentación en Chromium con datos sintéticos, no el recorrido nativo macOS, agentes autenticados, guardado real de Brain ni aceptación personal. El fixture rechaza explícitamente `brain_canvas_save`, que puede producir un aviso visible al guardar el canvas; no se interpreta como éxito nativo. No se crea ni sustituye ninguna `.app`, no se ejecuta Cargo. Tamaños inferiores a 861 px y el flujo de Contexto/Hilos quedan fuera de esta comprobación dirigida.

Modelo/esfuerzo efectivos confirmados por Orca: `codex / gpt-6.1-sol / medium`, servicio normal sin Fast/priority. Consultas de cuota de solo lectura con `account/rateLimits/read`; sin compra, recarga, saldo personal, API de pago ni fallback.
