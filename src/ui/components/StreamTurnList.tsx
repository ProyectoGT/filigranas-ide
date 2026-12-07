import { For, Show, onCleanup, onMount } from 'solid-js';
import { safeText } from '../sanitize.ts';

/**
 * H2 / HALL-009 (ADR-T01): lista reactiva O(1) de turnos en streaming sobre SolidJS
 * y contenedor imperativo con identidad DOM estable para `xterm.js` y Monaco.
 */

export type StreamTurnItem = {
  id: string;
  role: 'user' | 'agent' | 'system';
  author: string;
  text: string;
  code?: string;
  timestamp?: number;
};

export function StreamTurnList(props: { turns: readonly StreamTurnItem[] }) {
  return (
    <div class="h2-stream-list" role="log" aria-live="polite" aria-relevant="additions text">
      <For each={props.turns}>
        {(turn) => (
          <article class={`h2-turn h2-turn--${turn.role}`} data-turn-id={turn.id}>
            <header class="h2-turn-head">
              <span class="h2-turn-author">{safeText(turn.author, 80)}</span>
            </header>
            <p class="h2-turn-body">{safeText(turn.text, 32768)}</p>
            <Show when={turn.code}>
              {(code) => (
                <pre class="h2-turn-code">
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
