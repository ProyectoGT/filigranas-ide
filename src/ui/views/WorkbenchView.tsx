import { createSignal, For, Show } from 'solid-js';
import { ImperativeHost, StreamTurnList, type StreamTurnItem } from '../components/StreamTurnList.tsx';
import { ConsoleEquipoZone } from '../components/ConsoleEquipoZone.tsx';
import type { ConsoleEquipoZoneContract } from '../jevContracts.ts';
import type { ConsoleTabId } from '../store.ts';
import { safeText } from '../sanitize.ts';

/**
 * H2.5 / ADR-T02 · Componente SolidJS para Workbench + Consola inferior + Focus.
 * - Lista de turnos O(1) (`StreamTurnList` sobre store SolidJS).
 * - Cola de mensajes con edición, reordenación y cancelación.
 * - Contenedores imperativos con identidad DOM estable para `xterm.js` y Monaco (0 recreaciones).
 * - Consola inferior con pestañas Terminal / Servicios / Problemas / EQUIPO (contrato solo-lectura H3).
 */

export interface QueuedMessageItem {
  id: string;
  text: string;
  attachmentsCount: number;
}

export interface WorkbenchViewProps {
  sessionTitle: () => string;
  focusMode: () => boolean;
  turns: readonly StreamTurnItem[];
  draft: () => string;
  queue: readonly QueuedMessageItem[];
  consoleOpen: () => boolean;
  consoleTab: () => ConsoleTabId;
  equipoZone: () => ConsoleEquipoZoneContract;
  onDraftChange: (value: string) => void;
  onSend: (text: string) => void;
  onCancelQueued: (id: string) => void;
  onMoveQueued: (id: string, delta: -1 | 1) => void;
  onToggleFocus: () => void;
  onSelectConsoleTab: (tab: ConsoleTabId) => void;
  onAttachTerminal: (el: HTMLDivElement) => (() => void) | void;
  onAttachEditor: (el: HTMLDivElement) => (() => void) | void;
}

export function WorkbenchView(props: WorkbenchViewProps) {
  const [composing, setComposing] = createSignal(false);

  const submit = () => {
    const text = props.draft().trim();
    if (!text) return;
    props.onSend(text);
  };

  return (
    <section
      class={`h2-workbench ${props.focusMode() ? 'h2-workbench--focus' : ''}`}
      aria-label="Workspace principal"
      data-h2-view="workbench"
      data-focus={props.focusMode() ? 'true' : 'false'}
    >
      <header class="h2-wb-header">
        <h2>{safeText(props.sessionTitle(), 120)}</h2>
        <button type="button" aria-pressed={props.focusMode()} onClick={props.onToggleFocus}>
          {props.focusMode() ? 'Salir de Focus' : 'Modo Focus'}
        </button>
      </header>

      <div class="h2-wb-body">
        <div class="h2-wb-thread">
          <StreamTurnList turns={props.turns} />

          <Show when={props.queue.length > 0}>
            <div class="h2-wb-queue" role="region" aria-label="Cola de mensajes pendientes">
              <ul>
                <For each={props.queue}>
                  {(q, idx) => (
                    <li data-queue-id={q.id}>
                      <span>{safeText(q.text, 160)}</span>
                      <Show when={q.attachmentsCount > 0}>
                        <span>{q.attachmentsCount} adj.</span>
                      </Show>
                      <button type="button" aria-label="Subir en la cola" disabled={idx() === 0} onClick={() => props.onMoveQueued(q.id, -1)}>
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label="Bajar en la cola"
                        disabled={idx() === props.queue.length - 1}
                        onClick={() => props.onMoveQueued(q.id, 1)}
                      >
                        ↓
                      </button>
                      <button type="button" aria-label="Cancelar mensaje en cola" onClick={() => props.onCancelQueued(q.id)}>
                        ×
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>

          <div class="h2-wb-composer">
            <label class="sr-only" for="h2-composer-input">Mensaje para el agente</label>
            <textarea
              id="h2-composer-input"
              value={props.draft()}
              placeholder="Escribe tu encargo… (Intro envía, Mayús+Intro salto de línea)"
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onInput={(e) => props.onDraftChange(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !composing()) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <button type="button" onClick={submit}>Enviar</button>
          </div>
        </div>

        <aside class="h2-wb-editor" aria-label="Editor contextual Monaco">
          <ImperativeHost id="h2-monaco-host" class="h2-monaco-slot" onAttach={props.onAttachEditor} />
        </aside>
      </div>

      <Show when={props.consoleOpen()}>
        <footer class="h2-console" role="region" aria-label="Consola inferior">
          <div class="h2-console-tabs" role="tablist">
            <For each={['terminal', 'servicios', 'problemas', 'equipo'] as ConsoleTabId[]}>
              {(tab) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={props.consoleTab() === tab}
                  onClick={() => props.onSelectConsoleTab(tab)}
                >
                  {tab === 'equipo' ? 'EQUIPO' : tab}
                </button>
              )}
            </For>
          </div>
          <div class="h2-console-panel" role="tabpanel">
            <Show when={props.consoleTab() === 'terminal'}>
              <ImperativeHost id="h2-xterm-host" class="h2-xterm-slot" onAttach={props.onAttachTerminal} />
            </Show>
            <Show when={props.consoleTab() === 'equipo'}>
              <ConsoleEquipoZone zone={props.equipoZone()} />
            </Show>
          </div>
        </footer>
      </Show>
    </section>
  );
}
