# Validación v4.1 · Splits multichat y paneles libres (RF-08, UX-39, CA-02)

**Base:** `origin/main @ c7d4b42` · **Fecha:** 2026-12-13 · **Refs:** #172 #175 #170  
**Requisitos:** RF-08 (split de chats simultáneos en horizontal y vertical, más de dos paneles, redimensionar, persistencia y sin duplicar sesiones) y UX-39 (paneles libres redimensionables y retirada del modo de herramienta ampliada).

## Qué cambia

| Problema | Corrección |
|---|---|
| `Desk.tsx` tenía el modo `'wide'` y el botón «Ampliar», que ocultaban `.ws-slot` y la conversación al ampliar una herramienta. | Se retiran el modo y el botón. Abrir o cerrar una herramienta usa siempre `'pair'` (o `'bottom'` para Terminal y `'settings'` para Ajustes, como antes). Por compatibilidad, un estado antiguo con `expanded: true` se normaliza a `false`: el panel queda en `'pair'` con la misma herramienta y pestaña, y la conversación sigue abierta. |
| El ancho del chat junto a la herramienta era fijo (380/320 px). | Hay un divisor `.tool-gutter` (`role="separator"`) entre la conversación y la herramienta: se puede arrastrar, mover con ←/→ y restablecer con doble clic. El ancho se limita con `clampWorkspaceWidth`: al menos 300 px para el chat y 360 px para la herramienta. Se guarda en `localStorage` (`filigranas.next3.toolSplit.v1`). En ventanas de 860 px o menos se conserva el comportamiento estrecho anterior. La cabecera de 48 pt y la reserva del semáforo no cambian. |
| `Workspace.tsx` mostraba un solo chat. La lógica de `chatPanels.ts` no permitía abrir el mismo chat en dos paneles. | `chatPanels.ts` añade `splitSharedPane`, `assignPaneSession`, `focusChatPane`, `resizeChatSplit`, `canonicalSessions`, `nextPaneKey`, el tope `MAX_CHAT_PANES = 6` y `restoreChatLayout(..., { shared: true })`. El almacén `src/next3/data/chatSplits.ts` guarda un layout por proyecto, lo valida en cada lectura frente a las sesiones reales del proyecto y lo persiste en `filigranas.next3.chatSplits.v1`. `store.ts` y `app/store.ts` no cambian. |
| No había controles para dividir paneles. | Con un solo chat, la conversación muestra al pasar el puntero dos controles discretos: «Dividir lado a lado» y «Dividir arriba y abajo». Con varios chats, cada panel tiene una barra con un selector de conversación, los dos controles de división y «Cerrar panel». Las divisiones se redimensionan arrastrando o con las flechas. Los estilos están en `src/next3/ui/SplitWorkspace.css`; `styles.css` no cambia. |

### Modelo: vistas sobre sesiones canónicas

- Un panel solo guarda qué sesión muestra (`{ key, session }`). No crea sesiones ni transportes.
- El **panel activo** es la conversación completa de siempre: cabecera con migas, Contexto, Hilos, navegador y compositor. Hay **un único compositor**, que envía a la sesión activa. Por eso un mismo chat abierto en dos paneles no se envía dos veces.
- Los demás paneles son vistas de lectura (`PassiveReader`) sobre `app.msgs[sid]` y `app.streams[sid]`. Leen exactamente el mismo historial y el mismo stream que la sesión canónica.
- Cerrar un panel solo quita la vista. No llama a detener, no reenvía y no borra mensajes ni el run.
- Al abrir una sesión desde fuera (barra lateral o avisos), se enfoca el panel que ya la muestra. Si ninguno la muestra, se coloca en el panel activo.
- La restauración desconfía del contenido guardado. Descarta las claves inválidas, las sesiones ajenas o inexistentes, las divisiones dañadas, las proporciones fuera de 20–80 y los árboles de más de 6 paneles.

## Escenarios verificados

Hay pruebas unitarias en [chatPanels.test.ts](../../tests/chatPanels.test.ts) y un montaje real de `Desk.tsx`, `Workspace.tsx`, `Composer` y `createApp` en Chromium headless. Ese montaje usa `runBrainMountHarness`, una caché de Vite aislada, `hmr: false` y un backend de demostración con el stream controlado: [splitsWorkspaceMontaje.test.ts](../../tests/splitsWorkspaceMontaje.test.ts).

| Escenario | Resultado | Verificación |
|---|---|---|
| Abrir tres chats simultáneos (horizontal y vertical) | Verde | En el montaje: dividir lado a lado y después arriba y abajo da 3 paneles `s1,s1,s2` con `.cs-split[data-dir=row]` y `[data-dir=column]`. La cabecera sigue la sesión activa. También se prueba en unitarias. |
| El mismo chat en dos paneles comparte historial y un solo run | Verde | Ambas vistas muestran el mismo número de `.msg` que `app.msgs.s1`. Hay un solo `.dock`. Un envío produce `api.sends.length === 1`, y el stream «Trabajando en el split» aparece en las dos vistas. `canonicalSessions` devuelve `['s1']`. |
| Cerrar un panel no detiene el run | Verde | Al cerrar un panel de `s1` con el run abierto, `app.streams.s1` sigue vivo, no hay reenvío ni aviso de detención, y al terminar el run el mensaje final aparece en la vista restante. |
| Redimensionar las divisiones | Verde | Pulsar ↓ en el divisor deja la proporción en 55 y la altura real del primer panel crece. En unitarias, la proporción se limita a 20–80 y no afecta a las demás divisiones. |
| Restaurar el layout tras recargar | Verde | Se desmonta todo y se crea un `createApp` nuevo solo con `localStorage`. Vuelven los paneles `s1,s2` con la proporción 55, y el panel activo coincide con la sesión abierta. Las unitarias cubren el contenido dañado, las sesiones ajenas, los duplicados en modo compartido y el exceso de paneles. |
| Las herramientas nunca ocultan el workspace | Verde | Con `openTool('flow')` se ve `.desk.pair`, `.ws-slot` es visible (más de 200 px) y no hay botón «Ampliar» ni `.desk.wide`. `setExpanded(true)` se normaliza sin cerrar Flow. |
| El divisor redimensiona y conserva el estado | Verde | Arrastrar deja el chat en 420 px y lo persiste como `'420'`. Un arrastre excesivo respeta el mínimo de la herramienta (al menos 358 px medidos). Flow sigue abierto, `s1,s2` siguen en sus paneles y cerrar la herramienta conserva los paneles. |
| Norma macOS de 48 pt y Quick Run | Verde | `tests/quickRunCabecera.test.ts` sigue en verde, también en los casos con el panel abierto. |

## Comandos ejecutados

```sh
pnpm install --frozen-lockfile                                             # OK
pnpm build                                                                 # OK (tsc --noEmit && vite build)
node --experimental-strip-types --test tests/chatPanels.test.ts            # 19 passed
node --experimental-strip-types --test tests/splitsWorkspaceMontaje.test.ts # 1 passed (Chromium headless)
pnpm test                                                                  # 288 passed, 0 failed, 1 skipped (browserQaRuntime opt-in)
```

## Límites y pendientes

- **Validación nativa pendiente:** las pruebas son solo de frontend y TypeScript, en Chromium headless. No se ha compilado Rust ni se ha probado en la app Tauri ni en WebKit de macOS. Falta comprobar a mano el arrastre con trackpad y el cursor de redimensionado en WebKit.
- **Maximización puntual de paneles (DEC-10):** no se implementa. UX-39 la deja pendiente y queda fuera de este cambio.
- **Desacoplar un panel en otra ventana:** no se implementa.
- **Mover entre paneles:** se hace eligiendo la sesión en el selector de cada panel. No hay arrastrar y soltar de pestañas.
- **Un solo compositor:** solo el panel activo escribe. Los demás paneles son de lectura y se activan con un clic.
- **Permisos en vistas pasivas:** se responden por id de mensaje, igual que en la vista principal. La sesión no cambia hasta enfocar ese panel.
- En ventanas de 860 px o menos se mantiene el diseño estrecho anterior, sin divisor.
