import { For, Show } from 'solid-js';
import { safeText, sanitizeUrl } from '../sanitize.ts';

/**
 * H2.4 / ADR-T02 · Componente SolidJS para Studio (pantallas, referencias y candidatas sin `innerHTML`).
 */

export interface StudioScreenItem {
  id: number;
  name: string;
  url: string;
  revision: number;
  approvedShotId: number | null;
}

export interface StudioViewProps {
  screens: readonly StudioScreenItem[];
  activeScreenId: () => number | null;
  onSelectScreen: (id: number) => void;
}

export function StudioView(props: StudioViewProps) {
  return (
    <section class="h2-studio-view" aria-label="Studio visual" data-h2-view="studio">
      <Show
        when={props.screens.length > 0}
        fallback={<p class="h2-empty">No hay pantallas registradas en Studio para este proyecto.</p>}
      >
        <ul class="h2-studio-list" role="listbox" aria-label="Pantallas de Studio">
          <For each={props.screens}>
            {(screen) => {
              const safeHref = sanitizeUrl(screen.url);
              return (
                <li role="option" aria-selected={props.activeScreenId() === screen.id}>
                  <button type="button" onClick={() => props.onSelectScreen(screen.id)}>
                    <strong>{safeText(screen.name, 120)}</strong>
                    <span>Rev. {screen.revision}</span>
                    <Show when={safeHref}>{(href) => <span class="mono">{safeText(href(), 160)}</span>}</Show>
                  </button>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </section>
  );
}
