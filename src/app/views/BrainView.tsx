// Vista Brain · Contraluz VI exacto (especimen.js L3087–3203 + evolucion3.js §11):
// - Conmutador superior .bl-bar.in (Notas / Atlas vs Línea de ingeniería)
// - En Notas: .brain-search con cambio [Atlas | Lista] y + Nota bajo demanda
// - Atlas original: carta grabada circular de 6 constelaciones (Decisiones, Conversaciones,
//   Archivos, Agentes, Artefactos, Notas), 4 órbitas elípticas, 6 meridianos, 72 marcas de brújula,
//   hilos curvos cuadráticos, halo rayado (#athatch), rosa central y ficha editorial derecha (.kdoc.paper / .atlas-card)
// - En Línea de ingeniería: lienzo LCD oscuro .bl-wrap de 4 carriles + ficha Marshall .bl-detail.amp
import { For, Match, Show, Switch, createMemo, createSignal, type Component } from 'solid-js';
import { brain, type BrainEntry, type BrainKind } from '../../ipc';
import { chatPanes } from '../../chatPanels';
import { safeIpc } from '../ipcTyped';
import { appActions, appState } from '../store';
import { Icon, ProviderLogo } from '../components/Icons';

type NotesMode = 'atlas' | 'lista';
type AtlasConstellation = 'dec' | 'ses' | 'fil' | 'age' | 'art' | 'not';

interface AtlasNode {
  id: string;
  k: AtlasConstellation;
  label: string;
  ang: number;
  r: number;
  deg: number;
  ctx?: boolean;
  provider?: string;
  brain?: BrainEntry;
  sessionId?: string;
  filePath?: string;
  screenUrl?: string;
}

const ATLAS_SECT: { k: AtlasConstellation; n: string; a: number }[] = [
  { k: 'dec', n: 'Decisiones', a: -90 },
  { k: 'ses', n: 'Conversaciones', a: -30 },
  { k: 'fil', n: 'Archivos', a: 30 },
  { k: 'age', n: 'Agentes', a: 90 },
  { k: 'art', n: 'Artefactos', a: 150 },
  { k: 'not', n: 'Notas', a: 210 },
];

const SECT_SINGULAR: Record<AtlasConstellation, string> = {
  dec: 'Decisión',
  ses: 'Conversación',
  fil: 'Archivo',
  age: 'Agente',
  art: 'Artefacto',
  not: 'Nota',
};

const AGENT_LETTER: Record<string, string> = {
  claude: 'C',
  codex: 'X',
  antigravity: 'A',
  gemini: 'G',
  opencode: 'O',
  larry: 'L',
};

const KIND_LABELS: Record<BrainKind, string> = {
  decision: 'Decisión',
  constraint: 'Restricción',
  preference: 'Preferencia',
  fact: 'Hecho',
  evidence: 'Evidencia',
  outcome: 'Resultado',
};

const KIND_TO_FILTER: Record<BrainKind, 'Decisión' | 'Nota' | 'Referencia' | 'Artefacto'> = {
  decision: 'Decisión',
  evidence: 'Artefacto',
  outcome: 'Artefacto',
  constraint: 'Referencia',
  fact: 'Referencia',
  preference: 'Nota',
};

const LANES = [
  { key: 'req', label: 'REQUISITOS', y: 46, color: 'var(--sig-tool)' },
  { key: 'dec', label: 'DECISIONES', y: 108, color: 'var(--sig-dec)' },
  { key: 'art', label: 'ARTEFACTOS', y: 170, color: 'var(--sig-new)' },
  { key: 'ev', label: 'EVIDENCIAS', y: 232, color: 'var(--sig-ok)' },
] as const;

export const BrainView: Component = () => {
  const [notesMode, setNotesMode] = createSignal<NotesMode>('atlas');
  const [query, setQuery] = createSignal(appState.brainQuery);
  const [selectedAtlasId, setSelectedAtlasId] = createSignal<string | null>(null);
  const [creating, setCreating] = createSignal(false);
  const [editingId, setEditingId] = createSignal<number | null>(null);
  const [editBody, setEditBody] = createSignal('');
  const [newTitle, setNewTitle] = createSignal('');
  const [newKind, setNewKind] = createSignal<BrainKind>('decision');
  const [newBody, setNewBody] = createSignal('');
  const [shareFlags, setShareFlags] = createSignal<Record<number, boolean>>({});
  const [selectedLineItem, setSelectedLineItem] = createSignal<{
    lane: string;
    title: string;
    detail: string;
    status: string;
  } | null>(null);

  const activeProjectName = createMemo(
    () => appState.projects.find((p) => p.path === appState.activeProject)?.name ?? 'filigranas',
  );

  // Filtrado fiel al explorador Brain (tipo, estado y búsqueda)
  const filteredEntries = createMemo(() => {
    const q = query().trim().toLowerCase();
    const tFilter = appState.brainFilterType;
    const sFilter = appState.brainFilterState;
    return appState.brainEntries.filter((b) => {
      if (tFilter !== 'Todos' && KIND_TO_FILTER[b.kind] !== tFilter) return false;
      const expired = Boolean(b.validUntil && b.validUntil < Date.now());
      if (sFilter === 'Archivadas' && !expired) return false;
      if (sFilter === 'Sustituidas' && !expired) return false;
      if (sFilter === 'Propuestas') return false;
      if (sFilter === 'Vigentes' && expired) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.body.toLowerCase().includes(q) ||
        b.kind.toLowerCase().includes(q) ||
        (b.source ?? '').toLowerCase().includes(q)
      );
    });
  });

  // Construcción del Atlas de 6 constelaciones con datos reales del proyecto
  const atlasData = createMemo(() => {
    const entries = filteredEntries();
    const N: AtlasNode[] = [];
    const edges: [string, string][] = [];
    const seenEdge = new Set<string>();
    const addEdge = (a: string, b: string) => {
      if (a === b) return;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seenEdge.has(key)) return;
      seenEdge.add(key);
      edges.push([a, b]);
    };

    // 1. Entradas reales de Brain -> dec / art / not
    for (const b of entries.slice(0, 18)) {
      const k: AtlasConstellation =
        b.kind === 'decision'
          ? 'dec'
          : b.kind === 'evidence' || b.kind === 'outcome'
            ? 'art'
            : 'not';
      N.push({
        id: `b:${b.id}`,
        k,
        label: b.title,
        ang: 0,
        r: 0.6,
        deg: 0,
        brain: b,
      });
    }

    const typeUnfiltered =
      !query().trim() &&
      appState.brainFilterType === 'Todos' &&
      (appState.brainFilterState === 'Vigentes' || appState.brainFilterState === 'Todas');

    // 2. Conversaciones reales del proyecto -> ses
    const sessionList = Object.values(appState.sessions).slice(0, 7);
    for (const s of sessionList) {
      const id = `s:${s.id}`;
      if (typeUnfiltered) {
        N.push({
          id,
          k: 'ses',
          label: s.name || s.title || `Sesión #${s.id}`,
          ang: 0,
          r: 0.6,
          deg: 0,
          sessionId: String(s.id),
          provider: s.engine,
        });
      }
      if (s.engine) addEdge(id, `g:${s.engine.toLowerCase()}`);
    }

    // 3. Archivos reales del workspace -> fil
    const files = appState.workspaceFiles.filter((f) => !f.dir).slice(0, 6);
    for (const f of files) {
      if (typeUnfiltered) {
        N.push({
          id: `f:${f.name}`,
          k: 'fil',
          label: f.name,
          ang: 0,
          r: 0.6,
          deg: 0,
          filePath: f.path,
        });
      }
    }

    // 4. Agentes / proveedores activos -> age
    const agentIds = new Set<string>();
    for (const s of sessionList) {
      if (s.engine) agentIds.add(s.engine.toLowerCase());
    }
    for (const p of appState.providersHealth) {
      if (p.connected) agentIds.add(p.id.toLowerCase());
    }
    if (agentIds.size === 0) {
      agentIds.add('claude');
      agentIds.add('codex');
    }
    if (typeUnfiltered) {
      for (const a of Array.from(agentIds).slice(0, 5)) {
        N.push({
          id: `g:${a}`,
          k: 'age',
          label: a.charAt(0).toUpperCase() + a.slice(1),
          ang: 0,
          r: 0.6,
          deg: 0,
          provider: a,
        });
      }
    }

    // 5. Artefactos reales (pantallas Studio / planes) -> art
    if (typeUnfiltered) {
      for (const scr of appState.studioScreens.slice(0, 3)) {
        N.push({
          id: `art:${scr.id}`,
          k: 'art',
          label: scr.name,
          ang: 0,
          r: 0.6,
          deg: 0,
          screenUrl: scr.url,
        });
      }
      for (const pl of appState.plans.slice(0, 2)) {
        N.push({
          id: `plan:${pl.id}`,
          k: 'art',
          label: pl.title,
          ang: 0,
          r: 0.6,
          deg: 0,
        });
      }
    }

    // 6. Hilos guardados reales (appState.brainLinks) + relaciones reales de procedencia
    const nodeIds = new Set(N.map((n) => n.id));
    for (const lnk of appState.brainLinks) {
      const a = `b:${lnk.from}`;
      const b = `b:${lnk.to}`;
      if (nodeIds.has(a) && nodeIds.has(b)) addEdge(a, b);
    }
    for (const b of entries.slice(0, 18)) {
      const bid = `b:${b.id}`;
      // Enlazar entrada con archivos mencionados o sesiones con el mismo motor/origen
      for (const f of files) {
        if (b.body.includes(f.name) || b.title.includes(f.name)) {
          addEdge(bid, `f:${f.name}`);
        }
      }
      const src = (b.source ?? '').toLowerCase();
      for (const a of agentIds) {
        if (src.includes(a)) addEdge(bid, `g:${a}`);
      }
    }
    // Conectar sesiones activas con el primer plan o decisión vigente si comparten proyecto
    if (sessionList.length > 0 && entries.length > 0) {
      const firstSess = `s:${sessionList[0].id}`;
      const firstDec = entries.find((e) => e.kind === 'decision') ?? entries[0];
      if (firstDec) addEdge(firstSess, `b:${firstDec.id}`);
    }

    const validEdges = edges.filter(([a, b]) => nodeIds.has(a) && nodeIds.has(b));

    // Grado y posición polar en las 6 constelaciones (especimen.js L3115–3118)
    for (const n of N) {
      n.deg = validEdges.filter(([x, y]) => x === n.id || y === n.id).length;
    }
    for (const sct of ATLAS_SECT) {
      const ns = N.filter((n) => n.k === sct.k).sort((a, b) => b.deg - a.deg);
      ns.forEach((n, i) => {
        n.ang = sct.a + (ns.length > 1 ? (i / (ns.length - 1) - 0.5) * 34 : 0);
        n.r = Math.max(0.38, 0.9 - Math.min(n.deg, 7) * 0.075) + (i % 2 ? 0.05 : -0.02);
      });
    }

    return { nodes: N, edges: validEdges };
  });

  const resolvedSelectedId = createMemo<string | null>(() => {
    const want = selectedAtlasId();
    const { nodes } = atlasData();
    if (want && nodes.some((n) => n.id === want)) return want;
    const firstBrain = nodes.find((n) => n.brain);
    return firstBrain?.id ?? nodes[0]?.id ?? null;
  });

  const selectedNode = createMemo<AtlasNode | null>(() => {
    const id = resolvedSelectedId();
    if (!id) return null;
    return atlasData().nodes.find((n) => n.id === id) ?? null;
  });

  const selectedEntry = createMemo<BrainEntry | null>(() => {
    const node = selectedNode();
    if (node?.brain) return node.brain;
    if (notesMode() === 'lista') return filteredEntries()[0] ?? null;
    return null;
  });

  const handleSearch = (val: string) => {
    setQuery(val);
    if (notesMode() === 'atlas' && val.trim()) {
      setNotesMode('lista');
    }
    void appActions.searchBrain(val);
  };

  const onCreateNote = async (e: Event) => {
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
      setSelectedAtlasId(`b:${res.data}`);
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
      setSelectedAtlasId(null);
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
    if (!sid) {
      appActions.pushToast('Abre o crea una sesión en Workbench para referenciar', 'warn');
      return;
    }
    const cur = appState.drafts[sid] ?? '';
    const refToken = `@BRAIN-${entry.id} `;
    appActions.setDraft(sid, cur ? `${cur.trimEnd()} ${refToken}` : refToken);
    appActions.setDestination('workbench');
    appActions.pushToast(`Referencia @BRAIN-${entry.id} añadida al compositor`, 'ok');
  };

  // Nodos de la Línea de ingeniería (evolucion3.js §11)
  const engineeringNodes = createMemo(() => {
    const snap = appState.engineeringSnapshot;
    const nodes: { id: string; lane: number; x: number; title: string; status: string; detail: string }[] = [];
    if (!snap) return nodes;
    snap.requirements.slice(0, 6).forEach((r, idx) => {
      nodes.push({
        id: `req-${r.id}`,
        lane: 0,
        x: 150 + idx * 96,
        title: r.title,
        status: r.definitionStatus,
        detail: `Requisito #${r.id} · ${r.definitionStatus}`,
      });
    });
    snap.decisions.slice(0, 6).forEach((d, idx) => {
      nodes.push({
        id: `dec-${d.id}`,
        lane: 1,
        x: 170 + idx * 96,
        title: d.title,
        status: d.status,
        detail: `Decisión #${d.id} · ${d.status}`,
      });
    });
    appState.brainEntries.slice(0, 6).forEach((b, idx) => {
      nodes.push({
        id: `art-${b.id}`,
        lane: 2,
        x: 160 + idx * 96,
        title: b.title,
        status: b.kind,
        detail: b.body || `Memoria #${b.id}`,
      });
    });
    appState.tasks
      .filter((t) => t.status === 'done' || t.status === 'completed')
      .slice(0, 6)
      .forEach((t, idx) => {
        nodes.push({
          id: `ev-${t.id}`,
          lane: 3,
          x: 185 + idx * 96,
          title: t.title,
          status: t.status,
          detail: t.goal || `Tarea T-${t.id} verificada`,
        });
      });
    return nodes;
  });

  // Geometría del Atlas (especimen.js L3137)
  const W = 760;
  const H = 560;
  const CX = W / 2;
  const CY = H / 2 + 6;
  const R = 280;

  const atlasPos = (n: AtlasNode): [number, number] => {
    const a = (n.ang * Math.PI) / 180;
    return [CX + Math.cos(a) * R * n.r, CY + Math.sin(a) * R * n.r * 0.86];
  };

  const renderGlyph = (n: AtlasNode, x: number, y: number) => {
    if (n.k === 'dec') {
      return <path class="ag" d={`M${x} ${y - 6}L${x + 6} ${y}L${x} ${y + 6}L${x - 6} ${y}Z`} />;
    }
    if (n.k === 'ses') {
      return <path class="ag" d={`M${x - 6} ${y - 4}h12v7h-7l-3 3v-3h-2z`} />;
    }
    if (n.k === 'fil') {
      return <path class="ag" d={`M${x - 4} ${y - 6}h6l3 3v9h-9z`} />;
    }
    if (n.k === 'age') {
      const letter = AGENT_LETTER[(n.provider ?? n.label).toLowerCase()] ?? n.label.slice(0, 1).toUpperCase();
      return (
        <>
          <circle class="ag" cx={x} cy={y} r="6" />
          <text class="ag-t" x={x} y={y + 2.8} text-anchor="middle">
            {letter}
          </text>
        </>
      );
    }
    if (n.k === 'art') {
      return (
        <>
          <rect class="ag" x={x - 5} y={y - 6} width="10" height="12" rx="1" />
          <path class="ag" d={`M${x + 1} ${y - 6}l4 4`} />
        </>
      );
    }
    return <circle class="ag" cx={x} cy={y} r="3.4" />;
  };

  return (
    <section class="brain-v6" aria-label="Brain · Memoria del proyecto">
      {/* ═══ Conmutador superior Contraluz VI (evolucion3.js §11) ═══ */}
      <div class="bl-bar in">
        <div class="bl-sw" role="tablist" aria-label="Modo de Brain">
          <button
            type="button"
            role="tab"
            aria-selected={appState.brainView === 'notas'}
            class={appState.brainView === 'notas' ? 'on' : ''}
            onClick={() => appActions.setBrainView('notas')}
          >
            <Icon name="brain" size={13} />
            <span>Notas y Atlas</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={appState.brainView === 'linea'}
            class={appState.brainView === 'linea' ? 'on' : ''}
            onClick={() => appActions.setBrainView('linea')}
          >
            <Icon name="branch" size={13} />
            <span>Línea de ingeniería</span>
          </button>
        </div>

        <span class="bl-cap">
          {appState.brainView === 'notas'
            ? `${filteredEntries().length} recuerdos · ${atlasData().edges.length} hilos guardados`
            : `Cadena de ingeniería · ${appState.engineeringSnapshot?.counters.totalRequirements ?? 0} requisitos · ${appState.engineeringSnapshot?.counters.acceptedDecisions ?? 0} decisiones`}
        </span>
      </div>

      {/* ═══ MODO 1: NOTAS Y ATLAS CONTRALUZ VI ═══ */}
      <Show when={appState.brainView === 'notas'}>
        <div class="brain-search">
          <Icon name="search" size={14} />
          <input
            type="search"
            value={query()}
            placeholder="Buscar en decisiones, notas, referencias y artefactos"
            aria-label="Buscar en Brain"
            onInput={(e) => handleSearch(e.currentTarget.value)}
          />
          <div class="seg" role="tablist" aria-label="Representación de Brain">
            <button
              type="button"
              role="tab"
              aria-selected={notesMode() === 'atlas'}
              class={notesMode() === 'atlas' ? 'on' : ''}
              onClick={() => setNotesMode('atlas')}
            >
              Atlas
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={notesMode() === 'lista'}
              class={notesMode() === 'lista' ? 'on' : ''}
              onClick={() => setNotesMode('lista')}
            >
              Lista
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
        </div>

        {/* Inferencias pendientes de aprobación */}
        <Show when={appState.brainInferences.length > 0}>
          <div class="brain-inf-banner" role="region" aria-label="Inferencias pendientes">
            <span class="mono" style={{ 'font-size': '10.5px', 'letter-spacing': '0.1em', color: 'var(--sig-new)' }}>
              INFERENCIAS PENDIENTES ({appState.brainInferences.length})
            </span>
            <div class="brain-inf-list">
              <For each={appState.brainInferences}>
                {(inf) => {
                  const share = () => Boolean(shareFlags()[inf.id]);
                  return (
                    <div class="brain-inf-row">
                      <div class="brain-inf-copy">
                        <strong>{inf.draft.title}</strong>
                        <span class="muted">{inf.draft.body || inf.draft.source || 'Inferencia propuesta'}</span>
                      </div>
                      <label class="toggle-row" style={{ 'font-size': '11.5px' }}>
                        <input
                          type="checkbox"
                          checked={share()}
                          onChange={(e) =>
                            setShareFlags((prev) => ({ ...prev, [inf.id]: e.currentTarget.checked }))
                          }
                        />
                        <span>Compartir</span>
                      </label>
                      <button
                        type="button"
                        class="btn sm primary"
                        onClick={() => void appActions.decideBrainInference(inf.id, true, share())}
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
          </div>
        </Show>

        {/* Formulario + Nota bajo demanda */}
        <Show when={creating()}>
          <form class="brain-create-drawer" onSubmit={(e) => void onCreateNote(e)}>
            <div class="row-actions" style={{ 'justify-content': 'space-between' }}>
              <span class="mono" style={{ 'font-size': '10.5px', 'letter-spacing': '0.1em', color: 'var(--t3)' }}>
                NUEVO RECUERDO EN BRAIN
              </span>
              <button type="button" class="icon-btn" onClick={() => setCreating(false)} aria-label="Cerrar">
                ×
              </button>
            </div>
            <div class="brain-create-grid">
              <select
                class="field-input"
                aria-label="Tipo de recuerdo"
                value={newKind()}
                onChange={(e) => setNewKind(e.currentTarget.value as BrainKind)}
              >
                <option value="decision">Decisión</option>
                <option value="constraint">Restricción</option>
                <option value="preference">Preferencia</option>
                <option value="fact">Hecho</option>
                <option value="evidence">Evidencia</option>
                <option value="outcome">Resultado</option>
              </select>
              <input
                type="text"
                class="field-input"
                placeholder="Título claro de la decisión o nota…"
                value={newTitle()}
                onInput={(e) => setNewTitle(e.currentTarget.value)}
                required
              />
            </div>
            <textarea
              class="field-input"
              rows={3}
              placeholder="Contexto, criterio o evidencia verificada…"
              value={newBody()}
              onInput={(e) => setNewBody(e.currentTarget.value)}
            />
            <div class="row-actions" style={{ 'justify-content': 'flex-end' }}>
              <button type="button" class="btn sm" onClick={() => setCreating(false)}>
                Cancelar
              </button>
              <button type="submit" class="btn sm primary">
                Guardar en Brain
              </button>
            </div>
          </form>
        </Show>

        {/* Split Contraluz VI: Atlas circular 6 constelaciones / Lista .krow + Ficha derecha */}
        <div class={`brain-split ${notesMode() === 'atlas' ? 'is-atlas' : ''}`}>
          {/* Panel izquierdo */}
          <div class={`brain-list-pane ${notesMode() === 'atlas' ? 'atlaspane' : ''}`}>
            <Show
              when={notesMode() === 'atlas'}
              fallback={
                <Show
                  when={filteredEntries().length > 0}
                  fallback={
                    <div class="brain-empty">
                      <p class="muted">Sin recuerdos que coincidan con este filtro.</p>
                      <button type="button" class="btn sm" onClick={() => setCreating(true)}>
                        <Icon name="plus" size={13} />
                        <span>Crear primera nota</span>
                      </button>
                    </div>
                  }
                >
                  <For each={filteredEntries()}>
                    {(entry) => {
                      const isSel = () => selectedEntry()?.id === entry.id;
                      return (
                        <button
                          type="button"
                          class={`krow ${isSel() ? 'sel' : ''}`}
                          onClick={() => {
                            setSelectedAtlasId(`b:${entry.id}`);
                            setEditingId(null);
                          }}
                        >
                          <span class="krow-ic">
                            <Icon name={entry.kind === 'decision' ? 'shield' : 'brain'} size={14} />
                          </span>
                          <span class="krow-main">
                            <span class="tt">{entry.title}</span>
                            <span class="sb">
                              {KIND_LABELS[entry.kind]} · {entry.source || 'proyecto'}
                            </span>
                          </span>
                          <span class="meta mono">#{entry.id}</span>
                        </button>
                      );
                    }}
                  </For>
                </Show>
              }
            >
              {/* ═══ ATLAS CIRCULAR DE 6 CONSTELACIONES (especimen.js L3136–3166) ═══ */}
              <div class="atlas-wrap">
                <Show
                  when={atlasData().nodes.length > 0}
                  fallback={
                    <div class="brain-empty">
                      <p class="muted">Ningún cuerpo con este filtro.</p>
                      <button
                        type="button"
                        class="btn sm"
                        onClick={() => {
                          appActions.setBrainFilterType('Todos');
                          appActions.setBrainFilterState('Vigentes');
                          handleSearch('');
                        }}
                      >
                        Ver todo lo vigente
                      </button>
                    </div>
                  }
                >
                  {(() => {
                    const selId = () => resolvedSelectedId();
                    const nearSet = createMemo(() => {
                      const s = new Set<string>();
                      const cur = selId();
                      if (cur) s.add(cur);
                      for (const [a, b] of atlasData().edges) {
                        if (a === cur) s.add(b);
                        if (b === cur) s.add(a);
                      }
                      return s;
                    });
                    const posMap = createMemo(() => {
                      const m = new Map<string, [number, number]>();
                      for (const n of atlasData().nodes) m.set(n.id, atlasPos(n));
                      return m;
                    });

                    return (
                      <>
                        <svg
                          class="atlas"
                          viewBox={`0 0 ${W} ${H}`}
                          preserveAspectRatio="xMidYMid meet"
                          role="group"
                          aria-label={`Atlas de conocimiento de ${activeProjectName()}`}
                        >
                          <defs>
                            <pattern
                              id="athatch"
                              width="3"
                              height="3"
                              patternUnits="userSpaceOnUse"
                              patternTransform="rotate(-35)"
                            >
                              <line x1="0" y1="0" x2="0" y2="3" class="at-h" />
                            </pattern>
                          </defs>

                          {/* 4 órbitas elípticas punteadas */}
                          {[0.42, 0.6, 0.78, 0.92].map((k, i) => (
                            <ellipse
                              class={`at-orb ${i === 3 ? 'outer' : ''}`}
                              cx={CX}
                              cy={CY}
                              rx={R * k}
                              ry={R * k * 0.86}
                            />
                          ))}

                          {/* 6 meridianos y títulos de constelación */}
                          {ATLAS_SECT.map((s) => {
                            const a1 = ((s.a - 30) * Math.PI) / 180;
                            const a = (s.a * Math.PI) / 180;
                            const lx = CX + Math.cos(a) * R * 1.03;
                            const ly = CY + Math.sin(a) * R * 1.03 * 0.86;
                            const anchor = Math.cos(a) > 0.3 ? 'start' : Math.cos(a) < -0.3 ? 'end' : 'middle';
                            return (
                              <>
                                <line
                                  class="at-mer"
                                  x1={CX + Math.cos(a1) * R * 0.3}
                                  y1={CY + Math.sin(a1) * R * 0.3 * 0.86}
                                  x2={CX + Math.cos(a1) * R * 0.98}
                                  y2={CY + Math.sin(a1) * R * 0.98 * 0.86}
                                />
                                <text class="at-sect" x={lx} y={ly} text-anchor={anchor}>
                                  {s.n.toUpperCase()}
                                </text>
                              </>
                            );
                          })}

                          {/* 72 marcas radiales de brújula */}
                          {Array.from({ length: 72 }, (_, i) => {
                            const a = (i * 5 * Math.PI) / 180;
                            const r1 = R * 0.92;
                            const r2 = R * (i % 6 ? 0.935 : 0.95);
                            return (
                              <line
                                class="at-tick"
                                x1={CX + Math.cos(a) * r1}
                                y1={CY + Math.sin(a) * r1 * 0.86}
                                x2={CX + Math.cos(a) * r2}
                                y2={CY + Math.sin(a) * r2 * 0.86}
                              />
                            );
                          })}

                          {/* Hilos curvos cuadráticos */}
                          <For each={atlasData().edges}>
                            {([a, b]) => {
                              const p1 = () => posMap().get(a);
                              const p2 = () => posMap().get(b);
                              return (
                                <Show when={p1() && p2()}>
                                  {(() => {
                                    const [x1, y1] = p1()!;
                                    const [x2, y2] = p2()!;
                                    const mx = (x1 + x2) / 2 + (CX - (x1 + x2) / 2) * 0.45;
                                    const my = (y1 + y2) / 2 + (CY - (y1 + y2) / 2) * 0.45;
                                    const on = () => a === selId() || b === selId();
                                    return (
                                      <path
                                        class={`at-edge ${on() ? 'hl' : ''}`}
                                        d={`M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}`}
                                      />
                                    );
                                  })()}
                                </Show>
                              );
                            }}
                          </For>

                          {/* Nodos de constelación */}
                          <For each={atlasData().nodes}>
                            {(n) => {
                              const coords = () => posMap().get(n.id) ?? [CX, CY];
                              const on = () => n.id === selId();
                              const nb = () => nearSet().has(n.id);
                              const right = () => coords()[0] >= CX;
                              const lbl = () => (n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label);
                              return (
                                <g
                                  class={`at-node k-${n.k} ${n.ctx ? 'ctx' : ''} ${on() ? 'sel' : ''} ${nb() ? 'near' : ''}`}
                                  role="button"
                                  tabIndex={0}
                                  aria-label={`${n.label} · ${SECT_SINGULAR[n.k]}`}
                                  onClick={() => {
                                    setSelectedAtlasId(n.id);
                                    setEditingId(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setSelectedAtlasId(n.id);
                                      setEditingId(null);
                                    }
                                  }}
                                >
                                  <Show when={on()}>
                                    <circle class="at-halo" cx={coords()[0]} cy={coords()[1]} r="17" />
                                    <circle class="at-halo2" cx={coords()[0]} cy={coords()[1]} r="17" fill="url(#athatch)" />
                                  </Show>
                                  <circle class="at-hit" cx={coords()[0]} cy={coords()[1]} r="13" />
                                  {renderGlyph(n, coords()[0], coords()[1])}
                                  <Show when={n.brain && !(n.brain.validUntil && n.brain.validUntil < Date.now())}>
                                    <circle class="at-seal" cx={coords()[0] + 7} cy={coords()[1] - 7} r="2.2" />
                                  </Show>
                                  <text
                                    class="at-l"
                                    x={right() ? coords()[0] + 13 : coords()[0] - 13}
                                    y={coords()[1] + 4}
                                    text-anchor={right() ? 'start' : 'end'}
                                  >
                                    {lbl()}
                                  </text>
                                </g>
                              );
                            }}
                          </For>

                          {/* Centro: rosa del proyecto */}
                          <g class="at-rose">
                            <circle cx={CX} cy={CY} r="30" />
                            <circle cx={CX} cy={CY} r="30" fill="url(#athatch)" class="at-rose-h" />
                            <path d={`M${CX} ${CY - 40}V${CY + 40}M${CX - 40} ${CY}H${CX + 40}`} />
                            <text x={CX} y={CY + 4} text-anchor="middle">
                              {activeProjectName().slice(0, 12)}
                            </text>
                          </g>
                        </svg>

                        <div class="atlas-cap">
                          <span class="serif-i">Carta de {activeProjectName()}</span>
                          <span>
                            · {atlasData().nodes.length} cuerpos · {atlasData().edges.length} hilos guardados · más hilos, más cerca del centro
                          </span>
                        </div>
                      </>
                    );
                  })()}
                </Show>
              </div>
            </Show>
          </div>

          {/* Panel derecho: Hoja editorial .kdoc.paper o .atlas-card */}
          <div class="brain-detail-pane">
            <Switch
              fallback={
                <div class="brain-empty">
                  <p class="muted">Selecciona un cuerpo en el Atlas o una nota en la lista para leer su ficha.</p>
                </div>
              }
            >
              {/* Ficha editorial de memoria Brain */}
              <Match when={selectedEntry()}>
                {(entry) => (
                  <article class="kdoc paper">
                    <span class="fold-big" aria-hidden="true" />
                    <div class="ktype mono">
                      {KIND_LABELS[entry().kind]} · #{entry().id}
                      {entry().global ? ' · Global' : ' · Proyecto'}
                    </div>
                    <h1>{entry().title}</h1>

                    <Show
                      when={editingId() === entry().id}
                      fallback={
                        <div class="kdoc-body">
                          {entry().body || 'Sin descripción adicional registrada.'}
                        </div>
                      }
                    >
                      <div class="stack-sm" style={{ 'margin-top': '14px' }}>
                        <textarea
                          class="field-input"
                          rows={6}
                          value={editBody()}
                          onInput={(e) => setEditBody(e.currentTarget.value)}
                        />
                        <div class="row-actions">
                          <button
                            type="button"
                            class="btn sm primary"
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
                      <dt>Tipo</dt>
                      <dd>{KIND_LABELS[entry().kind]}</dd>
                      <dt>Origen</dt>
                      <dd>{entry().source || 'Proyecto local'}</dd>
                      <dt>Estado</dt>
                      <dd>{entry().validUntil && entry().validUntil! < Date.now() ? 'caducado' : 'vigente'}</dd>
                      <dt>Referencia</dt>
                      <dd class="mono">@BRAIN-{entry().id}</dd>
                    </dl>

                    <div class="kdoc-actions">
                      <button
                        type="button"
                        class="btn sm primary"
                        onClick={() => referenceInComposer(entry())}
                      >
                        @ Referenciar en el compositor
                      </button>
                      <button
                        type="button"
                        class="btn sm"
                        onClick={() => {
                          void navigator.clipboard?.writeText(`@BRAIN-${entry().id}`);
                          appActions.pushToast(`Copiado @BRAIN-${entry().id}`, 'ok');
                        }}
                      >
                        Copiar referencia
                      </button>
                      <button
                        type="button"
                        class="btn sm"
                        onClick={() => {
                          setEditingId(entry().id);
                          setEditBody(entry().body);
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
              </Match>

              {/* Ficha .atlas-card para Conversaciones, Archivos, Agentes y Artefactos */}
              <Match when={selectedNode()}>
                {(node) => {
                  const related = createMemo(() => {
                    const id = node().id;
                    return atlasData()
                      .edges.filter((e) => e[0] === id || e[1] === id)
                      .map((e) => (e[0] === id ? e[1] : e[0]))
                      .map((rid) => atlasData().nodes.find((x) => x.id === rid))
                      .filter((x): x is AtlasNode => Boolean(x));
                  });
                  return (
                    <article class="kdoc paper atlas-card">
                      <div class="ktype mono">{SECT_SINGULAR[node().k]} · en el atlas</div>
                      <div class="ac-h">
                        <Show when={node().k === 'age' && node().provider}>
                          <ProviderLogo provider={node().provider!} size={26} />
                        </Show>
                        <h1>{node().label}</h1>
                      </div>
                      <p class="ac-s">
                        {related().length} {related().length === 1 ? 'relación guardada' : 'relaciones guardadas'} en este proyecto.
                      </p>

                      <Show when={related().length > 0}>
                        <div class="d-sect">
                          <h4>Relacionado con</h4>
                          <div class="rel-list">
                            <For each={related()}>
                              {(rel) => (
                                <button
                                  type="button"
                                  class="krow"
                                  onClick={() => setSelectedAtlasId(rel.id)}
                                >
                                  <span class="ac-k">{SECT_SINGULAR[rel.k]}</span>
                                  <span class="krow-main">
                                    <span class="tt">{rel.label}</span>
                                  </span>
                                </button>
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>

                      <div class="kdoc-actions">
                        <Show when={node().k === 'ses' && node().sessionId}>
                          <button
                            type="button"
                            class="btn sm primary"
                            onClick={() => appActions.openSessionInWorkbench(node().sessionId!)}
                          >
                            Abrir conversación
                          </button>
                        </Show>
                        <Show when={node().k === 'fil' && node().filePath}>
                          <button
                            type="button"
                            class="btn sm primary"
                            onClick={() => {
                              appActions.setDestination('workbench');
                              appActions.setCorredera('files');
                              void appActions.openFileInEditor(node().filePath!);
                            }}
                          >
                            Abrir en el editor
                          </button>
                        </Show>
                        <Show when={node().k === 'age'}>
                          <button
                            type="button"
                            class="btn sm"
                            onClick={() => appActions.setDestination('actividad')}
                          >
                            Ver su trabajo en Actividad
                          </button>
                        </Show>
                        <Show when={node().k === 'art'}>
                          <button
                            type="button"
                            class="btn sm"
                            onClick={() => {
                              appActions.setDestination('workbench');
                              appActions.setCorredera('studio');
                            }}
                          >
                            Abrir en Studio
                          </button>
                        </Show>
                      </div>
                    </article>
                  );
                }}
              </Match>
            </Switch>
          </div>
        </div>
      </Show>

      {/* ═══ MODO 2: LÍNEA DE INGENIERÍA (evolucion3.js §11 · LCD oscuro + Marshall .amp) ═══ */}
      <Show when={appState.brainView === 'linea'}>
        <div class="blinea">
          <div class="bl-wrap">
            <svg class="bl-svg" viewBox="0 0 760 280" role="img" aria-label="Línea de ingeniería de 4 carriles">
              <For each={LANES}>
                {(ln) => (
                  <g>
                    <text class="bl-lane" x="14" y={ln.y + 4}>
                      {ln.label}
                    </text>
                    <line x1="110" y1={ln.y} x2="730" y2={ln.y} stroke="rgba(255,255,255,0.1)" stroke-width="1" />
                  </g>
                )}
              </For>

              <For each={engineeringNodes()}>
                {(n, idx) => {
                  const lane = LANES[n.lane];
                  const next = engineeringNodes()[idx() + 1];
                  return (
                    <g>
                      <Show when={next}>
                        {(nx) => (
                          <path
                            class="bl-edge"
                            d={`M ${n.x} ${lane.y} C ${(n.x + nx().x) / 2} ${lane.y}, ${(n.x + nx().x) / 2} ${LANES[nx().lane].y}, ${nx().x} ${LANES[nx().lane].y}`}
                          />
                        )}
                      </Show>
                      <g
                        class="bl-node"
                        transform={`translate(${n.x},${lane.y})`}
                        onClick={() =>
                          setSelectedLineItem({
                            lane: lane.label,
                            title: n.title,
                            detail: n.detail,
                            status: n.status,
                          })
                        }
                      >
                        <circle r="7" fill={lane.color} />
                        <text y="-12" text-anchor="middle">
                          {n.title.slice(0, 14)}
                        </text>
                      </g>
                    </g>
                  );
                }}
              </For>
            </svg>
          </div>

          <aside class="bl-detail amp">
            <div class="amp-plate">
              <span>{selectedLineItem()?.lane ?? 'CADENA DE INGENIERÍA'}</span>
              <span class="mono">{selectedLineItem()?.status ?? 'REAL'}</span>
            </div>
            <h3>{selectedLineItem()?.title ?? 'Selecciona un hito del grafo'}</h3>
            <p class="muted" style={{ margin: 0, 'font-size': '13px', 'line-height': 1.55 }}>
              {selectedLineItem()?.detail ??
                'Pulsa cualquier requisito, decisión, artefacto o evidencia en los 4 carriles para inspeccionar su trazabilidad real.'}
            </p>
          </aside>
        </div>
      </Show>
    </section>
  );
};
