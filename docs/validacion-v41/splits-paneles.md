# Validación v4.1 · Splits multichat y paneles libres (RF-08, UX-39, UX-38, CA-02, CA-04)

**Base:** `origin/main @ d0e5d9f` · **Fecha:** 2026-12-14 · **Refs:** #172 #175 #170  
**Requisitos:** RF-08 (split de chats simultáneos en horizontal y vertical, más de dos paneles, compositores independientes por panel sobre sesiones canónicas, redimensionar, persistencia y sin duplicar sesiones), UX-39 (paneles libres redimensionables y retirada del modo de herramienta ampliada) y UX-38 (compositor multimodal aislado por sesión).

## Qué cambia

| Problema | Corrección |
|---|---|
| `Desk.tsx` tenía el modo `'wide'` y el botón «Ampliar», que ocultaban `.ws-slot` y la conversación al ampliar una herramienta. | Se retiran el modo y el botón. Abrir o cerrar una herramienta usa siempre `'pair'` (o `'bottom'` para Terminal y `'settings'` para Ajustes, como antes). Por compatibilidad, un estado antiguo con `expanded: true` se normaliza a `false`: el panel queda en `'pair'` con la misma herramienta y pestaña, y la conversación sigue abierta. |
| El ancho del chat junto a la herramienta era fijo (380/320 px). | Hay un divisor `.tool-gutter` (`role="separator"`) entre la conversación y la herramienta: se puede arrastrar, mover con ←/→ y restablecer con doble clic. El ancho se limita con `clampWorkspaceWidth`: al menos 300 px para el chat y 360 px para la herramienta. Se guarda en `localStorage` (`filigranas.next3.toolSplit.v1`). En ventanas de 860 px o menos se conserva el comportamiento estrecho anterior. La cabecera de 48 pt y la reserva del semáforo no cambian. |
| `Workspace.tsx` mostraba un solo chat. La lógica de `chatPanels.ts` no permitía abrir el mismo chat en dos paneles. | `chatPanels.ts` añade `splitSharedPane`, `assignPaneSession`, `focusChatPane`, `resizeChatSplit`, `canonicalSessions`, `nextPaneKey`, el tope `MAX_CHAT_PANES = 6` y `restoreChatLayout(..., { shared: true })`. El almacén `src/next3/data/chatSplits.ts` guarda un layout por proyecto, lo valida en cada lectura frente a las sesiones reales del proyecto y lo persiste en `filigranas.next3.chatSplits.v1`. |
| En split solo el panel activo tenía compositor y los demás eran `PassiveReader` de solo lectura. | `Composer.tsx` y `SessionBar.tsx` aceptan `sessionId?: string | null` (`targetSid`) con hooks de barra (`/modelo`, `/permisos`) acotados al `ref` local del compositor. `store.ts` añade `targetSessionId?: string` a `send`, `delegateThread` y `createThread` (retrocompatible) y borradores canónicos por sesión. Cada `PaneBox` con sesión monta `PaneChat` con historial, stream vivo, permisos, saltos a Hilos y su propio `<Composer app={a} sessionId={s} compact />` en `.cs-dock`; el `.dock` global solo se monta en modo panel único. |
| No había controles para dividir paneles. | Con un solo chat, la conversación muestra al pasar el puntero dos controles discretos: «Dividir lado a lado» y «Dividir arriba y abajo». Con varios chats, cada panel tiene una barra con un selector de conversación, los dos controles de división y «Cerrar panel». Las divisiones se redimensionan arrastrando o con las flechas. Los estilos están en `src/next3/ui/SplitWorkspace.css`; `styles.css` no cambia. |

### Modelo: compositores independientes sobre sesiones canónicas

- Un panel solo guarda qué sesión muestra (`{ key, session }`). No crea sesiones ni transportes.
- En **modo panel único**, `Workspace` conserva la vista principal (`reading()`), cabecera, Contexto, Hilos, navegador y el `.dock` global sin cambios de comportamiento.
- En **modo split** (`splits.multi()`), cada `PaneBox` con sesión asignada monta `PaneChat` con su propio `<Composer app={a} sessionId={s} compact />` y su propia `SessionBar` atados a `s`, sin exigir enfocar antes el panel en el estado global y sin duplicar el `.dock` global.
- Los paneles con sesiones distintas mantienen aislados borradores (`drafts[sid]`), adjuntos (`kept` por `sid`), cola mientras responde (`queuedBySession[sid]` / `streamingBySession[sid]`), parada (`stop(sid)`), menús `/modelo` y `/permisos` (buscados dentro del `ref` local) y destino de envío (`send(..., sid)` / `delegateThread(..., sid)`).
- Dos paneles apuntando a la **misma sesión canónica** comparten un único historial (`msgs[sid]`), un único stream (`streams[sid]`), un único run y el mismo borrador canónico sincronizado sin robar el foco.
- Cerrar un panel solo quita su vista. No llama a detener, no reenvía y no borra mensajes ni el run.
- Al abrir una sesión desde fuera (barra lateral o avisos), se enfoca el panel que ya la muestra. Si ninguno la muestra, se coloca en el panel activo.
- La restauración desconfía del contenido guardado. Descarta las claves inválidas, las sesiones ajenas o inexistentes, las divisiones dañadas, las proporciones fuera de 20–80 y los árboles de más de 6 paneles.

## Escenarios verificados

Hay pruebas unitarias en [chatPanels.test.ts](../../tests/chatPanels.test.ts) y un montaje real de `Desk.tsx`, `Workspace.tsx`, `Composer` y `createApp` en Chromium headless. Ese montaje usa `runBrainMountHarness`, una caché de Vite aislada, `hmr: false` y un backend de demostración con el stream controlado: [splitsWorkspaceMontaje.test.ts](../../tests/splitsWorkspaceMontaje.test.ts).

| Escenario | Resultado | Verificación |
|---|---|---|
| Abrir tres chats simultáneos con 3 compositores independientes | Verde | En el montaje: dividir lado a lado y después arriba y abajo da 3 paneles `s1,s1,s2` con `.cs-split[data-dir=row]` y `[data-dir=column]`, exactamente 3 `.composer` simultáneos y 0 `.dock` global duplicado. La cabecera sigue la sesión activa. |
| Borradores aislados y envío directo desde panel no enfocado | Verde | Con `s1` enfocado y borrador propio, escribir en el panel no enfocado `s2` y pulsar su botón de envío despacha `api.sends` hacia `s2` conservando intacto el borrador de `s1` y sin mezclar mensajes en `msgs.s1`. |
| El mismo chat en dos paneles comparte historial, borrador y un solo run | Verde | Ambas vistas de `s1` muestran el mismo número de `.msg` que `app.msgs.s1`, comparten borrador canónico y al enviar producen `api.sends.length === 1` con el stream visible en ambos paneles. `canonicalSessions` devuelve `['s1']`. |
| Cerrar un panel no detiene el run | Verde | Al cerrar un panel de `s1` con el run abierto, `app.streams.s1` sigue vivo, no hay reenvío ni aviso de detención, y al terminar el run el mensaje final aparece en la vista restante. |
| Redimensionar las divisiones | Verde | Pulsar ↓ en el divisor deja la proporción en 55 y la altura real del primer panel crece. En unitarias, la proporción se limita a 20–80 y no afecta a las demás divisiones. |
| Restaurar el layout tras recargar | Verde | Se desmonta todo y se crea un `createApp` nuevo solo con `localStorage`. Vuelven los paneles `s1,s2` con la proporción 55, y el panel activo coincide con la sesión abierta. Las unitarias cubren el contenido dañado, las sesiones ajenas, los duplicados en modo compartido y el exceso de paneles. |
| Las herramientas nunca ocultan el workspace | Verde | Con `openTool('flow')` se ve `.desk.pair`, `.ws-slot` es visible (más de 200 px) y no hay botón «Ampliar» ni `.desk.wide`. `setExpanded(true)` se normaliza sin cerrar Flow. |
| El divisor redimensiona y conserva el estado | Verde | Arrastrar deja el chat en 420 px y lo persiste como `'420'`. Un arrastre excesivo respeta el mínimo de la herramienta (al menos 358 px medidos). Flow sigue abierto, `s1,s2` siguen en sus paneles y cerrar la herramienta conserva los paneles. |
| Norma macOS de 48 pt, Quick Run y WindowControls Windows | Verde | `tests/quickRunCabecera.test.ts` y la comprobación de `WindowControls` en `splitsWorkspaceMontaje.test.ts` pasan en verde. |

## Comandos ejecutados

```sh
pnpm install --frozen-lockfile                                             # OK
pnpm build                                                                 # OK (tsc --noEmit && vite build)
node --experimental-strip-types --test \
  tests/splitsWorkspaceMontaje.test.ts \
  tests/composerUx38Montaje.test.ts \
  tests/chatPanels.test.ts \
  tests/opencodeUi.test.ts \
  tests/quickRunCabecera.test.ts                                           # 26 passed, 0 failed
pnpm test                                                                  # 373 passed, 0 failed, 1 skipped (browserQaRuntime opt-in)
```

## Límites y pendientes (N/V)

- **Validación nativa en WebKit (macOS) pendiente (N/V):** las pruebas de montaje corren en Chromium headless sin compilar Rust ni probar la app Tauri en WebKit nativo. Falta comprobar a mano el arrastre con trackpad, el foco nativo de los compositores en WebKit y el cursor de redimensionado.
- **Maximización puntual de paneles (`DEC-10`) (N/V):** no se implementa; queda pendiente según `UX-39` y fuera de este cambio.
- **Desacoplar un panel en ventana independiente (N/V):** no se implementa.
- **Mover entre paneles:** se hace eligiendo la sesión en el selector de cada panel; no hay arrastrar y soltar de pestañas.
- En ventanas de 860 px o menos se mantiene el diseño estrecho anterior, sin divisor chat/herramienta.
