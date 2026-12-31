// Inicio (#405): lista global de sesiones reales (Te esperan, En marcha, En reposo, Hecho),
// filtro, Ideas y Actividad plegadas, y barra única «Proyecto» (o abierta directamente si no hay proyectos).
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';
import { Glyph } from '../ui/Glyph';
import { CIcon, Icon } from '../ui/Icon';
import { Estado } from '../ui/Estado';
import { combo } from '../ui/WindowChrome';
import { AnotarInicio } from './Registro';
import { Proyecto } from './Proyecto';
import { engineLabel } from '../data/sessionConfig';
import {
  attentionText,
  buildKanban,
  filterKanban,
  type KanbanCard,
  type KanbanColumn,
} from '../data/homeKanban';
import { barraProyecto, setBarraProyecto } from '../data/projects';
import { jev, type JevUsage } from '../../ipc';

const GRUPOS: ReadonlyArray<{ id: KanbanColumn; label: string; plegable?: boolean }> = [
  { id: 'attention', label: 'Te esperan' },
  { id: 'running', label: 'En marcha' },
  { id: 'pending', label: 'En reposo' },
  { id: 'done', label: 'Hecho', plegable: true },
];

const ago = (t: number) => {
  if (!Number.isFinite(t) || t <= 0) return '';
  const m = Math.max(1, Math.round((Date.now() - t) / 6e4));
  return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d';
};
const tokens = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n));

export function Home(p: { app: App }) {
  const a = p.app;
  const [projectFilter, setProjectFilter] = createSignal('all');
  const [agentFilter, setAgentFilter] = createSignal('all');
  const [query, setQuery] = createSignal('');
  const [filterOpen, setFilterOpen] = createSignal(false);
  const [openMenu, setOpenMenu] = createSignal<null | 'project' | 'agent'>(null);
  const [showDone, setShowDone] = createSignal(false);
  const [showIdeas, setShowIdeas] = createSignal(false);
  const [showAct, setShowAct] = createSignal(false);
  const [usage, setUsage] = createSignal<JevUsage | null>(null);

  let fltRef: HTMLDivElement | undefined;

  onMount(() => {
    if (a.real) {
      const paths = appState.projects.filter((x) => !x.archived).map((x) => x.path);
      if (paths.length) void appActions.loadHome(paths, appState.activeProject);
      void jev.usage().then(setUsage).catch(() => setUsage(null));
    }
    const outside = (e: PointerEvent) => {
      if (openMenu() && fltRef && !fltRef.contains(e.target as Node)) setOpenMenu(null);
    };
    document.addEventListener('pointerdown', outside);
    onCleanup(() => document.removeEventListener('pointerdown', outside));
  });

  const hasProjects = () => a.w.projects.length > 0;
  const showProyectoBar = () => !hasProjects() || barraProyecto();

  // Si un filtro de proyecto ya no existe tras recargar, vuelve a «todos».
  createEffect(() => {
    const pf = projectFilter();
    if (pf !== 'all' && !a.w.projects.some((pr) => pr.id === pf)) setProjectFilter('all');
  });

  const all = createMemo(() => buildKanban({
    sessions: a.w.sessions,
    recents: appState.recentSessions,
    attention: a.attention().map((x) => ({
      id: x.id,
      sessionId: x.sessionId,
      projectId: x.projectId,
      kind: x.kind,
      title: x.title,
      detail: x.detail,
    })),
  }));

  const cards = createMemo(() =>
    filterKanban(all(), { project: projectFilter(), agent: agentFilter(), column: 'all', query: query() }),
  );
  const agents = createMemo(() => [...new Set(all().map((x) => x.agent).filter(Boolean))].sort());
  const project = (id: string) => a.w.projects.find((x) => x.id === id);
  const projectName = (id: string) => project(id)?.name ?? (id.split(/[\\/]/).filter(Boolean).pop() || id);
  const glyph = (id: string) => {
    const pr = project(id);
    return { seed: pr?.seed ?? 7, hue: pr?.hue ?? 210 };
  };
  const mark = (c: KanbanCard) =>
    c.column === 'attention'
      ? (c.attentionKind === 'error' ? 'error' : c.attentionKind === 'pausa' ? 'blocked' : 'waiting')
      : c.column === 'done'
        ? 'done'
        : c.column === 'running'
          ? 'running'
          : 'idle';

  const motivo = (c: KanbanCard) => {
    if (c.column === 'attention') return attentionText(c) ?? 'Revisar';
    if (c.unread) return `${c.unread} sin leer`;
    return '';
  };

  const tooltip = (c: KanbanCard) => {
    const ag = c.agent ? engineLabel(c.agent) : 'Agente';
    return c.detail ? `${ag} · ${c.detail}` : ag;
  };

  const resumen = () => {
    const np = a.w.projects.length;
    const ns = all().length;
    const parts = [
      `${np} ${np === 1 ? 'proyecto' : 'proyectos'}`,
      `${ns} ${ns === 1 ? 'sesión' : 'sesiones'}`,
    ];
    if (usage()?.tokens) parts.push(`${tokens(usage()!.tokens)} tokens de Jev`);
    return parts.join(' · ');
  };

  const hasFilters = () => projectFilter() !== 'all' || agentFilter() !== 'all' || query().trim() !== '';

  const clearFilters = () => {
    setProjectFilter('all');
    setAgentFilter('all');
    setQuery('');
    setOpenMenu(null);
    setFilterOpen(false);
  };

  const toggleFilter = () => {
    if (filterOpen()) {
      clearFilters();
    } else {
      setFilterOpen(true);
    }
  };

  const open = (c: KanbanCard) => {
    const raw = c.attentionId ? a.attention().find((x) => x.id === c.attentionId) : undefined;
    const external = raw as { open?: () => void } | undefined;
    if (external?.open) { external.open(); return; }
    if (raw?.kind === 'proposal') { a.setProject(raw.projectId); a.openTool('brain'); return; }
    if (c.sessionId) void a.openSession(c.sessionId, c.projectId);
    else a.setProject(c.projectId);
  };

  const openActivity = (x: typeof appState.homeActivity[number]) => {
    if (x.sessionId != null) void a.openSession(String(x.sessionId), x.project);
    else a.setProject(x.project);
  };

  const actIcon = (kind: string) =>
    kind.includes('fail') ? 'alert' : kind === 'delivery' ? 'branch' : kind === 'review' ? 'review' : 'check';

  const groupCards = (col: KanbanColumn) => cards().filter((c) => c.column === col);

  return (
    <div class="in" data-home="true">
      <header class="in-head" data-tauri-drag-region>
        <b class="in-title" data-n={resumen()} tabindex="0">Inicio</b>
        <span class="grow" data-tauri-drag-region />
        <Show when={hasProjects()}>
          <button
            type="button"
            class="in-proy"
            classList={{ abierto: barraProyecto() }}
            data-n="Crear, clonar o abrir"
            data-k={combo('⇧P')}
            aria-expanded={barraProyecto()}
            onClick={() => setBarraProyecto((v) => !v)}
          >
            <Icon name="plus" size={15} />Proyecto
          </button>
          <Show when={!barraProyecto()}>
            <span class="in-sep" />
            <button
              type="button"
              class="ib"
              classList={{ on: filterOpen() || hasFilters() }}
              data-n="Filtrar"
              aria-label="Filtrar"
              aria-expanded={filterOpen()}
              onClick={toggleFilter}
            >
              <Icon name="filter" size={16} />
            </button>
          </Show>
        </Show>
      </header>

      <div class="in-body">
        <Show when={!showProyectoBar()} fallback={
          <Proyecto app={a} siempreAbierta={!hasProjects()} onClose={() => setBarraProyecto(false)} />
        }>
          <Show when={filterOpen()}>
            <div class="flt" ref={fltRef} data-home-filters="true">
              <span class="ds">
                <button
                  type="button"
                  class="flt-btn"
                  aria-label="Filtrar proyecto"
                  aria-expanded={openMenu() === 'project'}
                  onClick={() => setOpenMenu((m) => (m === 'project' ? null : 'project'))}
                >
                  <Show when={projectFilter() !== 'all'} fallback={<Icon name="folder" size={14} />}>
                    <Glyph seed={glyph(projectFilter()).seed} hue={glyph(projectFilter()).hue} rings={6} class="in-glyph" />
                  </Show>
                  <span>{projectFilter() === 'all' ? 'Proyecto' : projectName(projectFilter())}</span>
                  <Icon name="chevron" size={11} />
                </button>
                <Show when={openMenu() === 'project'}>
                  <div class="in-pop" role="menu" aria-label="Proyectos">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={projectFilter() === 'all'}
                      classList={{ on: projectFilter() === 'all' }}
                      onClick={() => { setProjectFilter('all'); setOpenMenu(null); }}
                    >
                      Todos los proyectos
                    </button>
                    <For each={a.w.projects}>{(pr) => (
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={projectFilter() === pr.id}
                        classList={{ on: projectFilter() === pr.id }}
                        onClick={() => { setProjectFilter(pr.id); setOpenMenu(null); }}
                      >
                        <Glyph seed={pr.seed} hue={pr.hue} rings={6} class="in-glyph" />
                        <span>{pr.name}</span>
                      </button>
                    )}</For>
                  </div>
                </Show>
              </span>

              <span class="ds">
                <button
                  type="button"
                  class="flt-btn"
                  aria-label="Filtrar agente"
                  aria-expanded={openMenu() === 'agent'}
                  onClick={() => setOpenMenu((m) => (m === 'agent' ? null : 'agent'))}
                >
                  <Icon name="sparkle" size={14} />
                  <span>{agentFilter() === 'all' ? 'Agente' : engineLabel(agentFilter())}</span>
                  <Icon name="chevron" size={11} />
                </button>
                <Show when={openMenu() === 'agent'}>
                  <div class="in-pop" role="menu" aria-label="Agentes">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={agentFilter() === 'all'}
                      classList={{ on: agentFilter() === 'all' }}
                      onClick={() => { setAgentFilter('all'); setOpenMenu(null); }}
                    >
                      Todos los agentes
                    </button>
                    <For each={agents()}>{(id) => (
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={agentFilter() === id}
                        classList={{ on: agentFilter() === id }}
                        onClick={() => { setAgentFilter(id); setOpenMenu(null); }}
                      >
                        {engineLabel(id)}
                      </button>
                    )}</For>
                  </div>
                </Show>
              </span>

              <label class="cam">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  id="home-q"
                  aria-label="Filtrar sesiones por texto"
                  placeholder="Filtrar"
                  value={query()}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                />
              </label>

              <button
                type="button"
                class="ib"
                data-n="Quitar filtros"
                aria-label="Quitar filtros"
                onClick={clearFilters}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          </Show>

          <div class="inc">
            <Show when={cards().length} fallback={<p class="in-nada">{all().length ? 'Nada coincide' : 'Sin sesiones'}</p>}>
              <For each={GRUPOS}>{(g) => {
                const list = () => groupCards(g.id);
                return (
                  <Show when={list().length}>
                    <section class="in-grupo" data-group={g.id} aria-label={g.label}>
                      <Show
                        when={g.plegable}
                        fallback={<h4 class="hg">{g.label}<span>{list().length}</span></h4>}
                      >
                        <button
                          type="button"
                          class="hg"
                          aria-expanded={showDone()}
                          onClick={() => setShowDone((v) => !v)}
                        >
                          {g.label}<span>{list().length}</span><Icon name="chevron" size={12} />
                        </button>
                      </Show>
                      <Show when={!g.plegable || showDone()}>
                        <For each={list()}>{(c) => (
                          <button
                            type="button"
                            class="se"
                            onClick={() => open(c)}
                            data-session={c.sessionId ?? undefined}
                            data-project={c.projectId}
                            data-attention={c.attentionKind ?? undefined}
                            data-n={tooltip(c)}
                          >
                            <Estado state={mark(c)} size={14} />
                            <span class="n">
                              <Show when={c.parent}><span class="hj"><CIcon name="thread" size={13} /></span></Show>
                              {c.title}
                            </span>
                            <span
                              class="mo"
                              classList={{
                                bad: c.attentionKind === 'error',
                                warn: c.attentionKind === 'permiso' || c.attentionKind === 'pausa' || c.attentionKind === 'revision',
                              }}
                            >
                              {motivo(c)}
                            </span>
                            <span class="pj">
                              <Glyph seed={glyph(c.projectId).seed} hue={glyph(c.projectId).hue} rings={c.column === 'running' ? 8 : 6} class="in-glyph" teje={c.column === 'running'} />
                              <span>{projectName(c.projectId)}</span>
                            </span>
                            <span class="ti">{c.column === 'running' ? 'ahora' : ago(c.updatedAt)}</span>
                          </button>
                        )}</For>
                      </Show>
                    </section>
                  </Show>
                );
              }}</For>
            </Show>

            <Show when={a.real && appState.activeProject}>
              <button
                type="button"
                class="hg"
                data-section="ideas"
                aria-expanded={showIdeas()}
                onClick={() => setShowIdeas((v) => !v)}
              >
                Ideas<Icon name="chevron" size={12} />
              </button>
              <Show when={showIdeas()}>
                <div class="in-ideas"><AnotarInicio app={a} /></div>
              </Show>
            </Show>

            <Show when={appState.homeActivity.length}>
              <button
                type="button"
                class="hg"
                data-section="activity"
                aria-expanded={showAct()}
                onClick={() => setShowAct((v) => !v)}
              >
                Actividad reciente<span>{appState.homeActivity.length}</span><Icon name="chevron" size={12} />
              </button>
              <Show when={showAct()}>
                <For each={appState.homeActivity.slice(0, 8)}>{(x) => (
                  <button
                    type="button"
                    class="se in-act"
                    data-n={`Abrir en ${projectName(x.project)}`}
                    onClick={() => openActivity(x)}
                  >
                    <Icon name={actIcon(x.kind)} size={14} />
                    <span class="n">{x.title}</span>
                    <span class="mo">{x.detail ?? ''}</span>
                    <span class="pj">
                      <Glyph seed={glyph(x.project).seed} hue={glyph(x.project).hue} rings={6} class="in-glyph" />
                      <span>{projectName(x.project)}</span>
                    </span>
                    <span class="ti">{ago(x.timestampMs)}</span>
                  </button>
                )}</For>
              </Show>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}
