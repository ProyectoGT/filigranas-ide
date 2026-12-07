// Vista Brain · Atlas interactivo SVG de 4 cuadrantes (brainAtlasLayout.ts) + Lista + Detalle + Inferencias.
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { brain, type BrainKind } from '../../ipc';
import { mapPositions } from '../../brainAtlasLayout';
import { appActions, appState } from '../store';
import { safeIpc } from '../ipcTyped';

const KINDS: BrainKind[] = ['fact', 'decision', 'preference', 'constraint', 'evidence', 'outcome'];

export const BrainView: Component = () => {
  const [query, setQuery] = createSignal(appState.brainQuery);
  const [viewMode, setViewMode] = createSignal<'atlas' | 'lista' | 'linea'>('atlas');
  const [newTitle, setNewTitle] = createSignal('');
  const [newBody, setNewBody] = createSignal('');
  const [newKind, setNewKind] = createSignal<BrainKind>('decision');
  const [shareChoice, setShareChoice] = createSignal<Record<number, boolean>>({});
  const [selectedId, setSelectedId] = createSignal<number | null>(null);

  const selectedEntry = createMemo(
    () => appState.brainEntries.find((e) => e.id === selectedId()) ?? appState.brainEntries[0] ?? null,
  );

  // Coordenadas reales del Atlas interactivo de 4 cuadrantes (`mapPositions`, espiral áurea sin solapamientos)
  const atlasNodes = createMemo(() => {
    const list = appState.brainEntries;
    const { positions } = mapPositions(list.length);
    return list.map((entry, idx) => {
      const pos = positions[idx];
      const rad = (pos.ang * Math.PI) / 180;
      return {
        x: Math.round(280 + Math.cos(rad) * pos.r * 230),
        y: Math.round(170 + Math.sin(rad) * pos.r * 135),
        entry,
      };
    });
  });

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
          <h1 style={{ 'font-family': 'var(--serif)', 'font-weight': 400, 'font-size': '32px' }}>Brain</h1>
          <p class="muted">
            Atlas interactivo de memoria, decisiones y restricciones. Toda inferencia exige decisión explícita.
          </p>
        </div>
        <div class="row-actions">
          <div class="seg" role="tablist" aria-label="Modo de visualización Brain">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode() === 'atlas'}
              class={viewMode() === 'atlas' ? 'on' : ''}
              onClick={() => setViewMode('atlas')}
            >
              Atlas
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode() === 'lista'}
              class={viewMode() === 'lista' ? 'on' : ''}
              onClick={() => setViewMode('lista')}
            >
              Lista
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode() === 'linea'}
              class={viewMode() === 'linea' ? 'on' : ''}
              onClick={() => setViewMode('linea')}
            >
              Línea de ingeniería
            </button>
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
        </div>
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
        <article class="card" aria-label="Atlas interactivo de recuerdos">
          <div class="card-head">
            <span class="card-kicker mono">
              {viewMode() === 'atlas'
                ? 'ATLAS DE MEMORIA'
                : viewMode() === 'linea'
                  ? 'LÍNEA DE INGENIERÍA'
                  : 'LISTA DE RECUERDOS'}{' '}
              ({appState.brainEntries.length})
            </span>
          </div>

          <Show when={viewMode() === 'linea'}>
            <svg class="bl-svg" viewBox="0 0 600 220" role="img" aria-label="Línea de ingeniería del proyecto">
              <line x1="28" y1="110" x2="572" y2="110" stroke="var(--hair-strong)" stroke-width="2" />
              <For each={appState.brainEntries.slice(0, 8)}>
                {(entry, idx) => {
                  const x = () => 54 + idx() * 70;
                  const y = () => (idx() % 2 === 0 ? 74 : 146);
                  const isSel = () => selectedEntry()?.id === entry.id;
                  return (
                    <g
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedId(entry.id)}
                    >
                      <line x1={x()} y1="110" x2={x()} y2={y()} stroke="var(--hair-strong)" stroke-dasharray="3 2" />
                      <circle
                        cx={x()}
                        cy={y()}
                        r={isSel() ? 7 : 5}
                        fill={
                          entry.kind === 'evidence'
                            ? 'var(--sig-ok)'
                            : entry.kind === 'constraint'
                              ? 'var(--sig-dec)'
                              : 'var(--sig-tool)'
                        }
                      />
                      <text
                        x={x()}
                        y={idx() % 2 === 0 ? y() - 12 : y() + 18}
                        text-anchor="middle"
                        font-size="9.5"
                        fill="var(--t2)"
                      >
                        {entry.title.slice(0, 14)}
                      </text>
                    </g>
                  );
                }}
              </For>
            </svg>
          </Show>

          <Show
            when={appState.brainEntries.length > 0}
            fallback={<p class="muted">Sin recuerdos que coincidan con la búsqueda actual.</p>}
          >
            <Show when={viewMode() === 'atlas'}>
              <svg class="atlas-svg" viewBox="0 0 560 340" role="img" aria-label="Carta estelar interactiva de recuerdos Brain">
                <line class="atlas-axis" x1="280" y1="12" x2="280" y2="328" />
                <line class="atlas-axis" x1="12" y1="170" x2="548" y2="170" />
                <text class="atlas-quad" x="20" y="26">DECISIONES</text>
                <text class="atlas-quad" x="456" y="26">HECHOS</text>
                <text class="atlas-quad" x="20" y="326">PREFERENCIAS</text>
                <text class="atlas-quad" x="424" y="326">RESTRICCIONES</text>

                <For each={atlasNodes()}>
                  {(node) => {
                    const isSel = () => selectedEntry()?.id === node.entry.id;
                    return (
                      <g
                        class={`atlas-node ${isSel() ? 'sel' : ''}`}
                        tabIndex={0}
                        role="button"
                        aria-label={`${node.entry.kind}: ${node.entry.title}`}
                        transform={`translate(${node.x},${node.y})`}
                        onClick={() => setSelectedId(node.entry.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(node.entry.id);
                          }
                        }}
                      >
                        <circle r={isSel() ? 8 : 5.5} />
                        <text x="11" y="4">
                          {node.entry.title.slice(0, 22)}
                        </text>
                      </g>
                    );
                  }}
                </For>
              </svg>
            </Show>

            <Show when={viewMode() === 'lista'}>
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
                <h3 style={{ margin: 0, 'font-family': 'var(--serif)', 'font-weight': 400, 'font-size': '24px' }}>
                  {e().title}
                </h3>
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
