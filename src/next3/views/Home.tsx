// Inicio: Kanban global de sesiones reales. Inicio no posee tareas propias: cada tarjeta
// proyecta una sesión del núcleo y conserva su proyecto dueño para abrirla sin mezclar contextos.
import { For, Show, createMemo, createSignal, onMount } from 'solid-js';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';
import { Glyph } from '../ui/Glyph';
import { CIcon, Icon } from '../ui/Icon';
import { Mark } from './Sidebar';
import { engineLabel } from '../data/sessionConfig';
import {
  KANBAN_COLUMNS, attentionText, buildKanban, filterKanban, kanbanCounts,
  type KanbanCard,
} from '../data/homeKanban';
import { clonarProyecto, elegirRaizProyectos } from '../data/projects';
import { jev, type JevUsage } from '../../ipc';

const ago = (t: number) => {
  const m = Math.max(1, Math.round((Date.now() - t) / 6e4));
  return m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d';
};
const clock = (t: number) => Date.now() - t < 36e5 ? ago(t) : new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short' });
const tokens = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);

export function Home(p: { app: App }) {
  const a = p.app;
  const [projectFilter, setProjectFilter] = createSignal('all');
  const [agentFilter, setAgentFilter] = createSignal('all');
  const [query, setQuery] = createSignal('');
  const [menu, setMenu] = createSignal(false);
  const [creating, setCreating] = createSignal<null | 'new' | 'clone'>(null);
  const [name, setName] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [usage, setUsage] = createSignal<JevUsage | null>(null);
  const [idea, setIdea] = createSignal('');

  onMount(() => {
    if (!a.real) return;
    const paths = appState.projects.filter(x => !x.archived).map(x => x.path);
    if (paths.length) void appActions.loadHome(paths, appState.activeProject);
    void jev.usage().then(setUsage).catch(() => setUsage(null));
  });

  const all = createMemo(() => buildKanban({
    sessions: a.w.sessions,
    recents: appState.recentSessions,
    attention: a.attention().map(x => ({ id: x.id, sessionId: x.sessionId, projectId: x.projectId, kind: x.kind, title: x.title, detail: x.detail })),
  }));
  const cards = createMemo(() => filterKanban(all(), { project: projectFilter(), agent: agentFilter(), column: 'all', query: query() }));
  const counts = createMemo(() => kanbanCounts(cards()));
  const agents = createMemo(() => [...new Set(all().map(x => x.agent).filter(Boolean))].sort());
  const project = (id: string) => a.w.projects.find(x => x.id === id);
  const projectName = (id: string) => project(id)?.name ?? (id.split(/[\\/]/).filter(Boolean).pop() || id);
  const activeName = () => appState.activeProject ? projectName(appState.activeProject) : '';
  const glyph = (id: string) => { const pr = project(id); return { seed: pr?.seed ?? 7, hue: pr?.hue ?? 210 }; };
  const mark = (c: KanbanCard) => c.column === 'attention' ? (c.attentionKind === 'error' ? 'error' : c.attentionKind === 'pausa' ? 'blocked' : 'waiting') : c.column === 'done' ? 'done' : c.column === 'running' ? 'running' : 'idle';
  const right = (c: KanbanCard) => c.column === 'attention' ? (attentionText(c) ?? 'Revisar') : c.column === 'running' ? 'Ahora' : ago(c.updatedAt);

  const open = (c: KanbanCard) => {
    const raw = c.attentionId ? a.attention().find(x => x.id === c.attentionId) : undefined;
    const external = raw as { open?: () => void } | undefined;
    if (external?.open) { external.open(); return; }
    if (raw?.kind === 'proposal') { a.setProject(raw.projectId); a.openTool('brain'); return; }
    if (c.sessionId) void a.openSession(c.sessionId, c.projectId);
    else a.setProject(c.projectId);
  };
  const start = (mode: 'new' | 'clone') => {
    setMenu(false);
    setName('');
    setCreating(mode);
  };
  const pickRoot = () => {
    setMenu(false);
    void elegirRaizProyectos();
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    const value = name().trim();
    if (!value || busy()) return;
    setBusy(true);
    try {
      if (creating() === 'new') {
        if (await appActions.createProject(value)) { setCreating(null); setName(''); }
      } else if (await clonarProyecto(value)) { setCreating(null); setName(''); }
    } finally { setBusy(false); }
  };
  const openActivity = (x: typeof appState.homeActivity[number]) => {
    if (x.sessionId != null) void a.openSession(String(x.sessionId), x.project);
    else a.setProject(x.project);
  };
  const icon = (kind: string) => kind.includes('fail') ? 'alert' : kind === 'delivery' ? 'branch' : kind === 'review' ? 'lens' : 'check';
  const date = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div class="home hv">
      <header class="hv-head">
        <div>
          <h1 class="hv-title">Inicio</h1>
          <p class="hv-lede" aria-label="Resumen del espacio de trabajo"><span>{date}</span><span>{a.w.projects.length} {a.w.projects.length === 1 ? 'proyecto' : 'proyectos'}</span><span>{all().length} {all().length === 1 ? 'sesión' : 'sesiones'}</span><Show when={usage()?.tokens}><span title="Consumo acumulado registrado por Jev">{tokens(usage()!.tokens)} tokens de Jev</span></Show></p>
        </div>
        <div class="hv-actions">
          <button class="btn solid" aria-haspopup={appState.nativeRuntime ? 'menu' : undefined} aria-expanded={appState.nativeRuntime ? menu() : undefined} onClick={() => (appState.nativeRuntime ? setMenu(!menu()) : start('new'))}><Icon name="plus" size={14} />Nuevo proyecto</button>
          <Show when={menu()}>
            <div class="hv-menu" role="menu" onMouseLeave={() => setMenu(false)}>
              <button role="menuitem" onClick={() => start('new')}>Nuevo proyecto</button>
              <Show when={appState.nativeRuntime}>
                <button role="menuitem" onClick={() => start('clone')}>Clonar repositorio…</button>
                <button role="menuitem" onClick={pickRoot}>Usar carpeta de proyectos…</button>
              </Show>
            </div>
          </Show>
        </div>
      </header>

      <Show when={creating()}>
        <form class="hv-create" onSubmit={submit}>
          <label>{creating() === 'new' ? 'Nombre del proyecto' : 'Repositorio (dueño/repo o URL)'}</label>
          <input value={name()} onInput={e => setName(e.currentTarget.value)} ref={el => queueMicrotask(() => el.focus())}
            placeholder={creating() === 'new' ? 'Mi proyecto' : 'dueno/repositorio'} aria-label={creating() === 'new' ? 'Nombre del proyecto' : 'Repositorio'} />
          <button class="btn solid" type="submit" disabled={busy() || !name().trim()}>{creating() === 'new' ? 'Crear' : 'Clonar'}</button>
          <button class="btn quiet" type="button" onClick={() => { setCreating(null); setName(''); }}>Cancelar</button>
        </form>
      </Show>

      <div class="hv-filterbar">
        <select aria-label="Filtrar proyecto" value={projectFilter()} onChange={e => setProjectFilter(e.currentTarget.value)}>
          <option value="all">Todos los proyectos</option>
          <For each={a.w.projects}>{pr => <option value={pr.id}>{pr.name}</option>}</For>
        </select>
        <select aria-label="Filtrar agente" value={agentFilter()} onChange={e => setAgentFilter(e.currentTarget.value)}>
          <option value="all">Todos los agentes</option>
          <For each={agents()}>{id => <option value={id}>{engineLabel(id)}</option>}</For>
        </select>
        <input type="search" id="home-q" aria-label="Filtrar sesiones por texto" placeholder="Filtrar por texto" value={query()} onInput={e => setQuery(e.currentTarget.value)} />
        <span class="grow" />
        <Show when={cards().length !== all().length}><button class="btn quiet" onClick={() => { setProjectFilter('all'); setAgentFilter('all'); setQuery(''); }}>Quitar filtros</button></Show>
      </div>

      <Show when={a.w.projects.length} fallback={
        <div class="hv-blank">
          <p class="hv-blank-title">Sin proyectos registrados</p>
          <p class="hv-blank-text">Elige la carpeta que contiene tus repositorios o crea un proyecto nuevo. Las sesiones y herramientas usan el proyecto activo.</p>
          <div class="row">
            <button class="btn solid" onClick={() => start('new')}><Icon name="plus" size={14} />Crear proyecto</button>
            <Show when={appState.nativeRuntime}><button class="btn quiet" onClick={pickRoot}>Usar carpeta de proyectos…</button></Show>
          </div>
        </div>
      }>
        <div class="hv-board-scroll">
          <div class="hv-board">
            <For each={KANBAN_COLUMNS}>{col => (
              <section class="hv-col" aria-label={col.label}>
                <header class="hv-col-head"><span class={'hv-dot ' + col.id} classList={{ quieto: !counts()[col.id] }} />{col.label}<span class="hv-num">{counts()[col.id]}</span></header>
                <For each={cards().filter(c => c.column === col.id)} fallback={<p class="hv-empty">Sin sesiones</p>}>{c => (
                  <button class="hv-card" onClick={() => open(c)} title={c.title} data-session={c.sessionId ?? undefined} data-project={c.projectId} data-attention={c.attentionKind ?? undefined}>
                    <div class="hv-project">
                      <Glyph seed={glyph(c.projectId).seed} hue={glyph(c.projectId).hue} class="hv-glyph" rings={7} />
                      <span class="hv-pname">{projectName(c.projectId)}</span>
                      <Show when={c.unread}><span class="unread">{c.unread}</span></Show>
                    </div>
                    <h3><Show when={c.parent}><CIcon name="thread" size={11} /></Show>{c.title}</h3>
                    <Show when={c.detail}><p>{c.detail}</p></Show>
                    <footer class="hv-card-foot">
                      <Mark state={mark(c)} />
                      <span>{c.agent ? engineLabel(c.agent) : 'Agente'}</span>
                      <span class="grow" />
                      <span classList={{ 'hv-reason': true, bad: c.attentionKind === 'error', warn: c.attentionKind === 'permiso' || c.attentionKind === 'pausa' }}>{right(c)}</span>
                    </footer>
                  </button>
                )}</For>
              </section>
            )}</For>
          </div>
        </div>
      </Show>

      <div class="hv-foot">
        <Show when={appState.homeActivity.length}>
          <section class="hv-recent">
            <h2>Actividad reciente</h2>
            <For each={appState.homeActivity.slice(0, 6)}>{x => (
              <button class="hv-event" onClick={() => openActivity(x)}>
                <Icon name={icon(x.kind)} size={14} />
                <span class="hv-event-time mono">{clock(x.timestampMs)}</span>
                <span class="hv-event-title">{x.title}</span>
                <Show when={x.detail}><span class="hv-event-detail">{x.detail}</span></Show>
                <span class="grow" />
                <span class="hv-event-proj">{projectName(x.project)}</span>
              </button>
            )}</For>
          </section>
        </Show>
        <Show when={a.real && appState.activeProject}>
          <section class="hv-ideas">
            <h2>Ideas <span class="hv-ideas-proj">{activeName()}</span></h2>
            <form class="hv-idea-new" onSubmit={e => { e.preventDefault(); const t = idea().trim(); if (t) { void appActions.createInboxIdea(t); setIdea(''); } }}>
              <input aria-label="Nueva idea" placeholder={`Anota una idea para ${activeName()}…`} value={idea()} onInput={e => setIdea(e.currentTarget.value)} />
            </form>
            <For each={appState.inboxItems.filter(i => i.status === 'open' && !i.taskId).slice(0, 5)}>{i => (
              <div class="hv-idea"><span class="dot" /><b>{i.title}</b><button class="btn quiet" onClick={() => void appActions.promoteInboxIdea(i.id)}>Convertir en tarea</button></div>
            )}</For>
          </section>
        </Show>
      </div>
    </div>
  );
}
