import { createSignal, For, Show } from 'solid-js';
import { safeText } from '../sanitize.ts';

/**
 * H2.4 / ADR-T02 · Componente SolidJS accesible para Brain (Atlas + recuerdos + inferencias con `share` explícito).
 */

export interface BrainMemoryItem {
  id: number;
  kind: string;
  title: string;
  body: string;
  share: boolean;
  regla?: boolean;
}

export interface BrainInferenceItem {
  id: number;
  title: string;
  body: string;
  share: boolean;
}

export interface BrainViewProps {
  entries: readonly BrainMemoryItem[];
  inferences: readonly BrainInferenceItem[];
  onSearch: (query: string) => void;
  onDecideInference: (id: number, approve: boolean, share: boolean) => void;
}

export function BrainView(props: BrainViewProps) {
  const [query, setQuery] = createSignal('');

  return (
    <section class="h2-brain-view" aria-label="Brain y Atlas de conocimiento" data-h2-view="brain">
      <div class="h2-brain-search">
        <label class="sr-only" for="h2-brain-query">Buscar recuerdos en Brain</label>
        <input
          id="h2-brain-query"
          type="search"
          value={query()}
          placeholder="Buscar decisiones, reglas, arquitectura…"
          onInput={(e) => {
            const v = e.currentTarget.value;
            setQuery(v);
            props.onSearch(v);
          }}
        />
      </div>

      <Show when={props.inferences.length > 0}>
        <div class="h2-brain-inferences" role="region" aria-label="Inferencias pendientes de revisión">
          <h3>Propuestas pendientes</h3>
          <ul>
            <For each={props.inferences}>
              {(inf) => (
                <li data-inference-id={inf.id}>
                  <strong>{safeText(inf.title, 140)}</strong>
                  <p>{safeText(inf.body, 400)}</p>
                  <div class="h2-brain-actions">
                    <button type="button" onClick={() => props.onDecideInference(inf.id, true, true)}>
                      Aprobar y compartir
                    </button>
                    <button type="button" onClick={() => props.onDecideInference(inf.id, true, false)}>
                      Aprobar privada
                    </button>
                    <button type="button" onClick={() => props.onDecideInference(inf.id, false, false)}>
                      Descartar
                    </button>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <div class="h2-brain-atlas" role="list" aria-label="Recuerdos del Atlas">
        <Show
          when={props.entries.length > 0}
          fallback={<p class="h2-empty">Sin recuerdos que coincidan con la búsqueda.</p>}
        >
          <For each={props.entries}>
            {(entry) => (
              <article class="h2-brain-card" role="listitem" tabindex="0" data-entry-id={entry.id}>
                <header>
                  <span class="h2-brain-kind">{safeText(entry.kind, 24)}</span>
                  <Show when={entry.regla}>
                    <span class="h2-brain-rule" aria-label="Regla de proyecto">Regla</span>
                  </Show>
                  <span class="h2-brain-share">{entry.share ? 'Compartida' : 'Privada'}</span>
                </header>
                <h4>{safeText(entry.title, 140)}</h4>
                <p>{safeText(entry.body, 600)}</p>
              </article>
            )}
          </For>
        </Show>
      </div>
    </section>
  );
}
