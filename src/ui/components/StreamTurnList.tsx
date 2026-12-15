import { For, Show, createMemo, onCleanup, onMount } from 'solid-js';
import { partesDeMarkdown, type Parte } from '../../nucleo/markdown.ts';
import { safeText } from '../sanitize.ts';

/**
 * H2 / HALL-009 (ADR-T01): lista reactiva O(1) de turnos en streaming sobre SolidJS
 * con renderizado declarativo de Markdown (títulos, párrafos y bloques de código, 0 innerHTML)
 * y contenedor imperativo con identidad DOM estable para `xterm.js` y Monaco.
 */

/** Acción de un agente (leer, editar, ejecutar…) asociada a su turno. */
export type TurnTool = { id: string; kind: 'read' | 'edit' | 'run' | 'search' | 'browse'; label: string; detail?: string; status: 'ok' | 'running' | 'failed' };

export type StreamTurnItem = {
  id: string;
  role: 'user' | 'agent' | 'system';
  author: string;
  text: string;
  code?: string;
  timestamp?: number;
  tools?: TurnTool[];
  reasoning?: string;
};

function stripInlineTags(htmlLike: string): string {
  return htmlLike
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

function TurnBody(props: { text: string }) {
  const parts = createMemo<Parte[]>(() => partesDeMarkdown(safeText(props.text, 32768)));
  return (
    <div class="h2-turn-parts">
      <For each={parts()}>
        {(part) => (
          <>
            <Show when={'h' in part}>
              <h4 class="h2-turn-heading">{stripInlineTags((part as { h: string }).h)}</h4>
            </Show>
            <Show when={'p' in part}>
              <p class="h2-turn-body">{stripInlineTags((part as { p: string }).p)}</p>
            </Show>
            <Show when={'code' in part ? part.code : null}>
              {(c) => (
                <div class="h2-code-block">
                  <Show when={c().lang || c().name}>
                    <div class="h2-code-head mono">{c().name || c().lang}</div>
                  </Show>
                  <pre class="h2-turn-code mono">
                    <code>{c().src}</code>
                  </pre>
                </div>
              )}
            </Show>
          </>
        )}
      </For>
    </div>
  );
}

export function StreamTurnList(props: { turns: readonly StreamTurnItem[] }) {
  return (
    <div class="h2-stream-list stream-turns" role="log" aria-live="polite" aria-relevant="additions text">
      <For each={props.turns}>
        {(turn) => (
          <article class={`stream-turn h2-turn h2-turn--${turn.role}`} data-role={turn.role} data-turn-id={turn.id}>
            <header class="stream-turn-head h2-turn-head">
              <span class="h2-turn-author">{safeText(turn.author, 80)}</span>
            </header>
            <TurnBody text={turn.text} />
            <Show when={turn.code}>
              {(code) => (
                <pre class="h2-turn-code mono">
                  <code>{safeText(code(), 32768)}</code>
                </pre>
              )}
            </Show>
          </article>
        )}
      </For>
    </div>
  );
}

/**
 * Envuelve una instancia imperativa (`xterm.js`, Monaco, WebView) garantizando 0 recreaciones
 * del nodo DOM ante cambios de tema, Focus o estado hermano en SolidJS.
 */
export function ImperativeHost(props: {
  id: string;
  class?: string;
  onAttach: (el: HTMLDivElement) => (() => void) | void;
}) {
  let hostEl!: HTMLDivElement;

  onMount(() => {
    const dispose = props.onAttach(hostEl);
    if (typeof dispose === 'function') {
      onCleanup(dispose);
    }
  });

  return <div ref={hostEl} id={props.id} class={props.class} data-imperative-host="true" />;
}
