// Vista Brain · Contraluz VI fiel al Artifact oficial (contraluz.css L591–611, evolucion3.css §11):
// Notas (Lista .krow / Atlas SVG 4 cuadrantes + hoja editorial .kdoc.paper con .fold-big y procedencia .prov)
// y Línea de ingeniería (.blinea con lienzo LCD oscuro .bl-wrap + detalle metálico Marshall .amp).
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { brain, type BrainEntry, type BrainKind } from '../../ipc';
import { mapPositions } from '../../brainAtlasLayout';
import { chatPanes } from '../../chatPanels';
import { appActions, appState } from '../store';
import { safeIpc } from '../ipcTyped';
import { Icon, type IconName } from '../components/Icons';

const KINDS: BrainKind[] = ['decision', 'fact', 'preference', 'constraint', 'evidence', 'outcome'];

const KIND_LABELS: Record<string, string> = {
  decision: 'Decisión',
  fact: 'Hecho',
  preference: 'Preferencia',
  constraint: 'Restricción',
  evidence: 'Evidencia',
  outcome: 'Resultado',
};

const KIND_ICONS: Record<string, IconName> = {
  decision: 'check',
  fact: 'info',
  preference: 'spark',
  constraint: 'shield',
  evidence: 'spec',
  outcome: 'pulse',
};

export const BrainView: Component = () => {
  const [query, setQuery] = createSignal(appState.brainQuery);
  const [topTab, setTopTab] = createSignal<'notas' | 'linea'>('notas');
  const [notesMode, setNotesMode] = createSignal<'lista' | 'atlas'>('lista');
  const [creating, setCreating] = createSignal(false);
  const [editingId, setEditingId] = createSignal<number | null>(null);
  const [editBody, setEditBody] = createSignal('');
  const [newTitle, setNewTitle] = createSignal('');
  const [newBody, setNewBody] = createSignal('');
  const [newKind, setNewKind] = createSignal<BrainKind>('decision');
  const [shareChoice, setShareChoice] = createSignal<Record<number, boolean>>({});
  const [selectedId, setSelectedId] = createSignal<number | null>(null);

  const selectedEntry = createMemo<BrainEntry | null>(
    () => appState.brainEntries.find((e) => e.id === selectedId()) ?? appState.brainEntries[0] ?? null,
  );

  const activeProjectName = createMemo(
    () => appState.projects.find((p) => p.path === appState.activeProject)?.name ?? 'este proyecto',
  );

  const atlasNodes = createMemo(() => {
    const list = appState.brainEntries;
    const { positions } = mapPositions(list.length);
    return list.map((entry, idx) => {
      const pos = positions[idx];
      const rad = (pos.ang * Math.PI) / 180;
      return {
        x: Math.round(280 + Math.cos(rad) * pos.r * 210),
        y: Math.round(170 + Math.sin(rad) * pos.r * 130),
        entry,
      };
    });
  });

  const lineaNodes = createMemo(() => {
    const laneY: Record<string, number> = {
      decision: 46,
      evidence: 102,
      constraint: 158,
      fact: 214,
      preference: 214,
      outcome: 102,
    };
    return appState.brainEntries.slice(0, 12).map((entry, idx) => ({
      entry,
      x: 118 + idx * 42,
      y: laneY[entry.kind] ?? 158,
    }));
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
      setCreating(false);
      await appActions.searchBrain(query());
      setSelectedId(res.data);
      appActions.pushToast('Nota guardada en Brain', 'ok');
    } else {
      appActions.pushToast(res.error.message, 'error');
    }
  };

  const onSaveEdit = async (entry: BrainEntry) => {
    const res = await safeIpc(() =>
      brain.save(
        appState.activeProject,
        {
          id: entry.id,
          version: entry.version ?? null,
          global: entry.global ?? false,
          task: entry.task ?? null,
          kind: entry.kind,
          title: entry.title,
          body: editBody().trim(),
          source: entry.source || 'usuario',
          sourceTask: entry.sourceTask ?? null,
          sourceRun: entry.sourceRun ?? null,
          share: entry.share ?? false,
          validUntil: entry.validUntil ?? null,
        },
        true,
      ),
    );
    if (res.ok) {
      setEditingId(null);
      await appActions.searchBrain(query());
      appActions.pushToast('Nota actualizada en Brain', 'ok');
    } else {
      appActions.pushToast(res.error.message, 'error');
    }
  };

  const onRemove = async (entry: BrainEntry) => {
    if (entry.id === null) return;
    const targetId = entry.id;
    const res = await safeIpc(() => brain.forget(appState.activeProject, targetId, entry.version ?? 1));
    if (res.ok) {
      setSelectedId(null);
      await appActions.searchBrain(query());
      appActions.pushToast('Nota archivada de Brain', 'info');
    } else {
      appActions.pushToast(res.error.message, 'error');
    }
  };

  const referenceInComposer = (entry: BrainEntry) => {
    const panes = chatPanes(appState.chatLayout.root);
    const activePane = panes.find((p) => p.key === appState.chatLayout.active) ?? panes[0];
    const sid = activePane?.session ?? Object.keys(appState.sessions)[0];
    if (sid) {
      const cur = appState.drafts[sid] ?? '';
      const sep = cur.trim().length > 0 ? ' ' : '';
      appActions.setDraft(sid, `${cur}${sep}@BRAIN-${entry.id} `);
      appActions.openSessionInWorkbench(sid);
      appActions.pushToast(`Referencia @BRAIN-${entry.id} insertada en el compositor`, 'ok');
    } else {
      appActions.setDestination('workbench');
      appActions.pushToast(`Referencia @BRAIN-${entry.id} copiable en Workbench`, 'info');
    }
  };

  const copyReference = (entry: BrainEntry) => {
    const ref = `brain://${activeProjectName()}/${entry.id}`;
    void navigator.clipboard?.writeText(ref);
    appActions.pushToast(`Copiada ${ref}`, 'ok');
  };

  return (
    <section class="brain-v6" aria-label="Brain">
      {/* Barra superior Contraluz VI §11: Notas vs Línea de ingeniería */}
      <div class="bl-bar in">
        <div class="seg" role="tablist" aria-label="Vista de Brain">
          <button
            type="button"
            role="tab"
            aria-selected={topTab() === 'notas'}
            class={topTab() === 'notas' ? 'on' : ''}
            onClick={() => setTopTab('notas')}
          >
            <Icon name="list" size={13} />
            <span>Notas</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={topTab() === 'linea'}
            class={topTab() === 'linea' ? 'on' : ''}
            onClick={() => setTopTab('linea')}
          >
            <Icon name="graph" size={13} />
            <span>Línea de ingeniería</span>
          </button>
        </div>
        <span class="mono muted" style={{ 'font-size': '10.5px', 'letter-spacing': '0.08em' }}>
          {activeProjectName().toUpperCase()} · {appState.brainEntries.length} NOTA{appState.brainEntries.length === 1 ? '' : 'S'}
        </span>
      </div>

      {/* Inferencias pendientes con decisión explícita `share` */}
      <Show when={appState.brainInferences.length > 0}>
        <div style={{ padding: '0 16px 8px', display: 'grid', gap: '6px', flex: 'none' }}>
          <For each={appState.brainInferences}>
            {(inf) => {
              const shared = () => shareChoice()[inf.id] ?? false;
              return (
                <div class="iv" style={{ margin: 0 }}>
                  <div style={{ flex: 1 }}>
                    <span class="iv-k">INFERENCIA BRAIN · {KIND_LABELS[inf.draft.kind] ?? inf.draft.kind}</span>
                    <b>{inf.draft.title}</b>
                    <small>{inf.draft.body}</small>
                  </div>
                  <label style={{ display: 'inline-flex', 'align-items': 'center', gap: '5px', 'font-size': '11.5px' }}>
                    <input
                      type="checkbox"
                      checked={shared()}
                      onChange={(e) => setShareChoice((prev) => ({ ...prev, [inf.id]: e.currentTarget.checked }))}
                    />
                    <span>Compartir</span>
                  </label>
                  <button
                    type="button"
                    class="btn primary sm"
                    onClick={() => void appActions.decideBrainInference(inf.id, true, shared())}
                  >
                    Aprobar
                  </button>
                  <button
                    type="button"
                    class="btn sm"
                    onClick={() => void appActions.decideBrainInference(inf.id, false, false)}
                  >
                    Descartar
                  </button>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      {/* ═══ MODO 1: NOTAS (Buscador + Lista/Atlas + Hoja Editorial .kdoc.paper) ═══ */}
      <Show when={topTab() === 'notas'}>
        <form class="brain-search" onSubmit={onSearch}>
          <Icon name="search" size={14} />
          <label class="sr" for="brain-search-input">Buscar en Brain</label>
          <input
            id="brain-search-input"
            type="search"
            placeholder={`Buscar en decisiones, hechos, preferencias y evidencias de ${activeProjectName()}…`}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <div class="seg" role="tablist" aria-label="Formato de notas">
            <button
              type="button"
              role="tab"
              aria-selected={notesMode() === 'lista'}
              class={notesMode() === 'lista' ? 'on' : ''}
              onClick={() => setNotesMode('lista')}
            >
              <Icon name="list" size={13} />
              <span>Lista</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={notesMode() === 'atlas'}
              class={notesMode() === 'atlas' ? 'on' : ''}
              onClick={() => setNotesMode('atlas')}
            >
              <Icon name="graph" size={13} />
              <span>Atlas</span>
            </button>
          </div>
          <button
            type="button"
            class={`btn sm ${creating() ? 'primary' : ''}`}
            onClick={() => setCreating((v) => !v)}
          >
            <Icon name="plus" size={13} />
            <span>Nota</span>
          </button>
        </form>

        {/* Creación inline solo cuando se pulsa "+ Nota" */}
        <Show when={creating()}>
          <form
            onSubmit={(e) => void onCreate(e)}
            style={{
              padding: '12px 16px',
              background: 'var(--recess)',
              'border-bottom': '1px solid var(--hair-soft)',
              display: 'grid',
              gap: '8px',
              flex: 'none',
            }}
          >
            <div style={{ display: 'flex', gap: '8px' }}>
              <select
                class="field-input"
                aria-label="Tipo de nota"
                value={newKind()}
                onChange={(e) => setNewKind(e.currentTarget.value as BrainKind)}
              >
                <For each={KINDS}>{(k) => <option value={k}>{KIND_LABELS[k] ?? k}</option>}</For>
              </select>
              <input
                type="text"
                class="field-input grow"
                placeholder="Título de la decisión, preferencia o restricción…"
                value={newTitle()}
                onInput={(e) => setNewTitle(e.currentTarget.value)}
              />
              <button type="submit" class="btn primary sm">Guardar</button>
              <button type="button" class="btn sm" onClick={() => setCreating(false)}>Cancelar</button>
            </div>
            <textarea
              class="field-input"
              rows={2}
              placeholder="Cuerpo editorial, contexto o criterio…"
              value={newBody()}
              onInput={(e) => setNewBody(e.currentTarget.value)}
            />
          </form>
        </Show>

        <div class="brain-split">
          {/* Panel izquierdo: Lista .krow o Atlas interactivo 4 cuadrantes */}
          <div class={`brain-list-pane ${notesMode() === 'atlas' ? 'atlas-mode' : ''}`}>
            <Show
              when={appState.brainEntries.length > 0}
              fallback={
                <div style={{ padding: '32px 14px', 'text-align': 'center' }}>
                  <p class="muted" style={{ margin: '0 0 8px' }}>Sin notas en {activeProjectName()}.</p>
                  <button type="button" class="btn sm" onClick={() => setCreating(true)}>
                    Crear primera nota
                  </button>
                </div>
              }
            >
              <Show
                when={notesMode() === 'lista'}
                fallback={
                  <svg class="atlas-svg" viewBox="0 0 560 340" style={{ flex: 1, height: '100%' }} role="img" aria-label="Atlas de memoria Brain">
                    <line class="atlas-axis" x1="280" y1="12" x2="280" y2="328" />
                    <line class="atlas-axis" x1="12" y1="170" x2="548" y2="170" />
                    <text class="atlas-quad" x="18" y="24">DECISIONES</text>
                    <text class="atlas-quad" x="468" y="24">HECHOS</text>
                    <text class="atlas-quad" x="18" y="328">PREFERENCIAS</text>
                    <text class="atlas-quad" x="430" y="328">RESTRICCIONES</text>
                    <For each={atlasNodes()}>
                      {(node) => {
                        const isSel = () => selectedEntry()?.id === node.entry.id;
                        const lbl = () =>
                          node.entry.title.length > 20 ? `${node.entry.title.slice(0, 19)}…` : node.entry.title;
                        const w = () => Math.min(168, 24 + lbl().length * 6.4);
                        return (
                          <g
                            class={`gnode ${isSel() ? 'sel' : ''}`}
                            transform={`translate(${node.x - w() / 2},${node.y - 14})`}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedId(node.entry.id)}
                          >
                            <rect width={w()} height="28" rx="14" />
                            <text x="12" y="18">{lbl()}</text>
                          </g>
                        );
                      }}
                    </For>
                  </svg>
                }
              >
                <For each={appState.brainEntries}>
                  {(entry) => (
                    <button
                      type="button"
                      class={`krow ${selectedEntry()?.id === entry.id ? 'sel' : ''}`}
                      onClick={() => {
                        setSelectedId(entry.id);
                        setEditingId(null);
                      }}
                    >
                      <Icon name={KIND_ICONS[entry.kind] ?? 'file'} size={14} />
                      <span style={{ 'min-width': 0 }}>
                        <span class="tt">{entry.title}</span>
                        <span class="sb">
                          {KIND_LABELS[entry.kind] ?? entry.kind} · {entry.source || 'manual'}
                          {entry.share ? ' · compartida' : ''}
                        </span>
                      </span>
                      <span class="mono muted" style={{ 'font-size': '10.5px' }}>#{entry.id}</span>
                    </button>
                  )}
                </For>
              </Show>
            </Show>
          </div>

          {/* Panel derecho: Hoja editorial .kdoc.paper con .fold-big y .prov */}
          <div class="brain-detail-pane">
            <Show
              when={selectedEntry()}
              fallback={
                <p class="muted" style={{ padding: '24px 8px' }}>
                  Selecciona una nota en la lista o el Atlas para leerla y referenciarla en Workspace.
                </p>
              }
            >
              {(entry) => (
                <article class="kdoc paper">
                  <span class="fold-big" aria-hidden="true" />
                  <div class="ktype">
                    <span>{KIND_LABELS[entry().kind] ?? entry().kind}</span>
                    <span>·</span>
                    <span class="mono">#{entry().id}</span>
                    <Show when={entry().version}>
                      <span>·</span>
                      <span class="mono">v{entry().version}</span>
                    </Show>
                  </div>
                  <h1>{entry().title}</h1>

                  <Show
                    when={editingId() === entry().id}
                    fallback={
                      <div class="body">{entry().body || 'Sin contenido adicional.'}</div>
                    }
                  >
                    <div style={{ display: 'grid', gap: '8px' }}>
                      <textarea
                        class="field-input"
                        rows={6}
                        value={editBody()}
                        onInput={(e) => setEditBody(e.currentTarget.value)}
                      />
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          class="btn primary sm"
                          onClick={() => void onSaveEdit(entry())}
                        >
                          Guardar cambios
                        </button>
                        <button type="button" class="btn sm" onClick={() => setEditingId(null)}>
                          Cancelar
                        </button>
                      </div>
                    </div>
                  </Show>

                  <dl class="prov">
                    <dt>Procedencia</dt>
                    <dd>{entry().source || 'manual'}</dd>
                    <dt>Ámbito</dt>
                    <dd>{entry().global ? 'Global' : activeProjectName()}</dd>
                    <dt>Visibilidad</dt>
                    <dd>{entry().share ? 'Compartida con agentes' : 'Solo proyecto'}</dd>
                  </dl>

                  <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap', 'margin-top': '20px' }}>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={() => referenceInComposer(entry())}
                    >
                      @ Referenciar en el compositor
                    </button>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={() => copyReference(entry())}
                    >
                      Copiar referencia
                    </button>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={() => {
                        setEditingId(entry().id);
                        setEditBody(entry().body ?? '');
                      }}
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={() => void onRemove(entry())}
                    >
                      Archivar
                    </button>
                  </div>
                </article>
              )}
            </Show>
          </div>
        </div>
      </Show>

      {/* ═══ MODO 2: LÍNEA DE INGENIERÍA (.blinea: LCD oscuro + detalle Marshall .amp) ═══ */}
      <Show when={topTab() === 'linea'}>
        <div class="blinea">
          <div class="bl-wrap">
            <svg class="bl-svg" viewBox="0 0 640 256" role="img" aria-label="Línea de ingeniería del proyecto">
              <text class="bl-lane" x="12" y="50">DECISIONES</text>
              <line class="bl-ll" x1="100" y1="46" x2="626" y2="46" />
              <text class="bl-lane" x="12" y="106">EVIDENCIAS</text>
              <line class="bl-ll" x1="100" y1="102" x2="626" y2="102" />
              <text class="bl-lane" x="12" y="162">RESTRICCIONES</text>
              <line class="bl-ll" x1="100" y1="158" x2="626" y2="158" />
              <text class="bl-lane" x="12" y="218">HECHOS</text>
              <line class="bl-ll" x1="100" y1="214" x2="626" y2="214" />

              <For each={lineaNodes()}>
                {(n, idx) => {
                  const prev = () => (idx() > 0 ? lineaNodes()[idx() - 1] : null);
                  const isSel = () => selectedEntry()?.id === n.entry.id;
                  return (
                    <>
                      <Show when={prev()}>
                        {(p) => (
                          <path
                            class="bl-e"
                            d={`M ${p().x} ${p().y} C ${(p().x + n.x) / 2} ${p().y} ${(p().x + n.x) / 2} ${n.y} ${n.x} ${n.y}`}
                          />
                        )}
                      </Show>
                      <g
                        class={`bl-n k-${n.entry.kind} ${isSel() ? 'on' : ''}`}
                        transform={`translate(${n.x},${n.y})`}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedId(n.entry.id)}
                      >
                        <circle r={isSel() ? 7 : 5} />
                        <text y="-11">{n.entry.title.slice(0, 10)}</text>
                      </g>
                    </>
                  );
                }}
              </For>
            </svg>
          </div>

          <aside class="bl-detail amp" aria-label="Detalle del nodo seleccionado">
            <Show
              when={selectedEntry()}
              fallback={<p class="muted">Sin nodos en la línea de ingeniería.</p>}
            >
              {(entry) => (
                <>
                  <header>
                    <span class="mono">{(KIND_LABELS[entry().kind] ?? entry().kind).toUpperCase()} · #{entry().id}</span>
                    <h3>{entry().title}</h3>
                    <span class="dim">{entry().source || 'manual'} · {activeProjectName()}</span>
                  </header>
                  <p style={{ 'white-space': 'pre-wrap' }}>{entry().body || 'Sin contenido adicional.'}</p>
                  <div class="bl-acts">
                    <button type="button" class="btn sm" onClick={() => referenceInComposer(entry())}>
                      @ En el compositor
                    </button>
                    <button type="button" class="btn sm" onClick={() => setTopTab('notas')}>
                      Abrir hoja editorial
                    </button>
                  </div>
                </>
              )}
            </Show>
          </aside>
        </div>
      </Show>
    </section>
  );
};
