// Vista Brain · Memoria de proyecto/global, Atlas accesible por teclado y aprobación explícita de inferencias.
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { brain, type BrainKind } from '../../ipc';
import { appActions, appState } from '../store';
import { safeIpc } from '../ipcTyped';

const KINDS: BrainKind[] = ['fact', 'decision', 'preference', 'constraint', 'evidence', 'outcome'];

export const BrainView: Component = () => {
  const [query, setQuery] = createSignal(appState.brainQuery);
  const [newTitle, setNewTitle] = createSignal('');
  const [newBody, setNewBody] = createSignal('');
  const [newKind, setNewKind] = createSignal<BrainKind>('decision');
  const [shareChoice, setShareChoice] = createSignal<Record<number, boolean>>({});
  const [selectedId, setSelectedId] = createSignal<number | null>(null);

  const selectedEntry = createMemo(
    () => appState.brainEntries.find((e) => e.id === selectedId()) ?? appState.brainEntries[0] ?? null,
  );

  const onSearch = (e: Event) => {
    e.preventDefault();
    void appActions.searchBrain(query());
  };

  const onCreate = async (e: Event) => {
    e.preventDefault();
    if (!newTitle().trim()) return;
    const res = await safeIpc(() =>
      brain.save(
        appState.activeProject,
        {
          id: null,
          version: null,
          global: false,
          task: null,
          kind: newKind(),
          title: newTitle().trim(),
          body: newBody().trim(),
          source: 'usuario',
          sourceTask: null,
          sourceRun: null,
          share: false,
          validUntil: null,
        },
        true,
      ),
    );
    if (res.ok) {
      setNewTitle('');
      setNewBody('');
      await appActions.searchBrain(query());
      appActions.pushToast('Recuerdo guardado en Brain', 'ok');
    } else {
      appActions.pushToast(res.error.message, 'error');
    }
  };

  return (
    <section class="view brain-view" aria-label="Brain">
      <header class="view-head">
        <div>
          <h1>Brain</h1>
          <p class="muted">
            Memoria duradera, decisiones y restricciones. Toda inferencia requiere decisión explícita.
          </p>
        </div>
        <form class="brain-search-form" onSubmit={onSearch}>
          <label class="sr" for="brain-search-input">Buscar en Brain</label>
          <input
            id="brain-search-input"
            type="search"
            class="field-input"
            placeholder="Buscar recuerdos…"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <button type="submit" class="btn">Buscar</button>
        </form>
      </header>

      <Show when={appState.brainInferences.length > 0}>
        <article class="card" aria-label="Inferencias pendientes">
          <div class="card-head">
            <span class="card-kicker mono">INFERENCIAS PENDIENTES ({appState.brainInferences.length})</span>
          </div>
          <div class="stack-sm">
            <For each={appState.brainInferences}>
              {(inf) => {
                const share = () => shareChoice()[inf.id] ?? inf.draft.share;
                return (
                  <div class="inference-row">
                    <div class="attn-text">
                      <strong>{inf.draft.title}</strong>
                      <p class="muted">{inf.draft.body}</p>
                    </div>
                    <label class="check-label">
                      <input
                        type="checkbox"
                        checked={share()}
                        onChange={(e) =>
                          setShareChoice((prev) => ({ ...prev, [inf.id]: e.currentTarget.checked }))
                        }
                      />
                      <span>Compartir</span>
                    </label>
                    <div class="row-actions">
                      <button
                        type="button"
                        class="btn primary"
                        onClick={() => void appActions.decideBrainInference(inf.id, true, share())}
                      >
                        Aprobar
                      </button>
                      <button
                        type="button"
                        class="btn"
                        onClick={() => void appActions.decideBrainInference(inf.id, false, false)}
                      >
                        Descartar
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
        </article>
      </Show>

      <div class="two-col">
        <article class="card" aria-label="Atlas de recuerdos">
          <div class="card-head">
            <span class="card-kicker mono">RECUERDOS ({appState.brainEntries.length})</span>
          </div>
          <Show
            when={appState.brainEntries.length > 0}
            fallback={<p class="muted">Sin recuerdos que coincidan con la búsqueda actual.</p>}
          >
            <div class="stack-sm" role="listbox" aria-label="Lista de recuerdos">
              <For each={appState.brainEntries}>
                {(entry) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedEntry()?.id === entry.id}
                    class={`brain-item ${selectedEntry()?.id === entry.id ? 'on' : ''}`}
                    onClick={() => setSelectedId(entry.id)}
                  >
                    <span class="mono badge">{entry.kind}</span>
                    <strong>{entry.title}</strong>
                    <Show when={entry.share}>
                      <span class="mono muted">compartido</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </article>

        <div class="stack-md">
          <Show when={selectedEntry()}>
            {(e) => (
              <article class="card">
                <div class="card-head">
                  <span class="card-kicker mono">{e().kind.toUpperCase()}</span>
                  <span class="mono muted">{e().source}</span>
                </div>
                <h3>{e().title}</h3>
                <p class="brain-body">{e().body || 'Sin detalle adicional.'}</p>
              </article>
            )}
          </Show>

          <article class="card">
            <div class="card-head">
              <span class="card-kicker mono">ANOTAR RECUERDO</span>
            </div>
            <form class="stack-sm" onSubmit={(e) => void onCreate(e)}>
              <div class="form-row">
                <label for="brain-kind" class="sr">Tipo</label>
                <select
                  id="brain-kind"
                  class="field-input"
                  value={newKind()}
                  onChange={(e) => setNewKind(e.currentTarget.value as BrainKind)}
                >
                  <For each={KINDS}>
                    {(k) => <option value={k}>{k}</option>}
                  </For>
                </select>
                <label for="brain-title" class="sr">Título</label>
                <input
                  id="brain-title"
                  type="text"
                  class="field-input grow"
                  placeholder="Título conciso del recuerdo"
                  value={newTitle()}
                  onInput={(e) => setNewTitle(e.currentTarget.value)}
                />
              </div>
              <label for="brain-body" class="sr">Detalle</label>
              <textarea
                id="brain-body"
                class="field-input"
                rows={3}
                placeholder="Contexto, motivo o restricción…"
                value={newBody()}
                onInput={(e) => setNewBody(e.currentTarget.value)}
              />
              <div>
                <button type="submit" class="btn primary">Guardar en Brain</button>
              </div>
            </form>
          </article>
        </div>
      </div>
    </section>
  );
};
