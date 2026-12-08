// Tres zonas, como Contraluz: columna izquierda (Inicio, proyectos, sesiones e hilos),
// centro (conversación, Inicio o herramienta) y carril derecho de herramientas. Sin dock.
import { For, Show, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import type { App } from '../store';
import type { ToolId } from '../types';
import { CIcon, Icon } from '../ui/Icon';
import { Brain } from './Brain';
import { Flow } from './Flow';
import { Home } from './Home';
import { Palette } from './Palette';
import { Sidebar } from './Sidebar';
import { Archivos, Observar, Terminal } from './Simple';
import { Ajustes, Browser, Contenedores, Entrega, Studio } from './Tools';
import { Workspace } from './Workspace';

export const TOOLS: { id: ToolId; label: string }[] = [
  { id: 'flow', label: 'Flow' }, { id: 'brain', label: 'Brain' }, { id: 'studio', label: 'Studio' }, { id: 'browser', label: 'Browser' },
  { id: 'entrega', label: 'Entrega' }, { id: 'contenedores', label: 'Contenedores' }, { id: 'terminal', label: 'Terminal' },
  { id: 'archivos', label: 'Archivos' }, { id: 'observar', label: 'Observar' },
];
const ALL = [...TOOLS, { id: 'ajustes' as ToolId, label: 'Ajustes' }];
const VIEWS: Record<ToolId, (p: { app: App }) => JSX.Element> = { flow: Flow, brain: Brain, studio: Studio, browser: Browser, entrega: Entrega, contenedores: Contenedores, terminal: Terminal, archivos: Archivos, observar: Observar, ajustes: Ajustes };

function Bell(p: { app: App }) {
  const a = p.app;
  const [open, setOpen] = createSignal(false);
  const n = () => a.attention().length;
  return (
    <div class="bell">
      <button class="attn-pill" classList={{ quiet: !n() }} onClick={() => setOpen(!open())} aria-expanded={open()}><span class="attn-dot" />{n() ? n() + ' te esperan' : 'Nada te espera'}</button>
      <Show when={open()}>
        <ul class="attn-list glass" onMouseLeave={() => setOpen(false)}>
          <For each={a.attention()} fallback={<li class="quiet">Todo en orden.</li>}>{x => (
            <li onClick={() => { setOpen(false); if (x.kind === 'proposal') { a.setProject(x.projectId); a.openTool('brain'); } else a.openSession(x.sessionId); }}>
              <span class={'dot ' + x.kind} /><div><b>{x.title}</b><span>{x.detail}</span></div>
            </li>)}</For>
        </ul>
      </Show>
    </div>
  );
}

export function Desk(p: { app: App }) {
  const a = p.app;
  const [visited, setVisited] = createSignal<Set<ToolId>>(new Set());
  const t = () => (a.home() ? null : a.tool());
  const mounted = (id: ToolId) => { if (t() === id && !visited().has(id)) queueMicrotask(() => setVisited(new Set([...visited(), id]))); return visited().has(id) || t() === id; };
  const layout = () => (a.focus() ? 'focus' : a.home() ? 'at-home' : !t() ? 'solo' : a.expanded() ? 'wide' : 'pair');

  const narrow = () => innerWidth < 860;
  onMount(() => {
    if (narrow()) a.setSideOpen(false);
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'k') { e.preventDefault(); a.setPalette(!a.palette()); }
      else if (mod && e.key === '.') { e.preventDefault(); a.setFocus(!a.focus()); }
      else if (mod && e.key === '\\') { e.preventDefault(); a.setSideOpen(!a.sideOpen()); }
      else if (mod && e.key === '0') { e.preventDefault(); a.openTool(null); a.conversation(); }
      else if (mod && /^[1-9]$/.test(e.key)) { e.preventDefault(); a.openTool(TOOLS[+e.key - 1].id); }
      else if (e.key === 'Escape') { if (a.palette()) a.setPalette(false); else if (a.focus()) a.setFocus(false); else if (t()) a.openTool(null); }
    };
    addEventListener('keydown', key); onCleanup(() => removeEventListener('keydown', key));
  });

  return (
    <div class={'desk ' + layout()} classList={{ 'side-closed': !a.sideOpen() }} style={{ '--side': a.sideW() + 'px' }}>
      <div class="ambient" aria-hidden="true"><i class="light" /></div>
      <header class="top" data-tauri-drag-region>
        <span class="lights" aria-hidden="true" />
        <button class="ghost sm" title="Columna  ⌘\" onClick={() => a.setSideOpen(!a.sideOpen())}><CIcon name="side" size={15} /></button>
        <span class="grow" data-tauri-drag-region />
        <Bell app={a} />
        <button class="ghost sm" title="Buscar  ⌘K" onClick={() => a.setPalette(true)}><CIcon name="search" size={15} /></button>
        <button class="ghost sm" classList={{ active: a.focus() }} title="Focus  ⌘." onClick={() => a.setFocus(!a.focus())}><Icon name="focus" size={15} /></button>
      </header>

      <div class="zones">
        <Show when={a.sideOpen() && !a.focus()}><div class="side-wrap" onClick={e => { if (narrow() && (e.target as HTMLElement).closest('.srow-main, .nav-item, .prow-main')) a.setSideOpen(false); }}><Sidebar app={a} /></div></Show>
        <main class="center">
          <Show when={a.home()}><div class="home-slot"><Home app={a} /></div></Show>
          <div class="ws-slot" classList={{ gone: a.home() || layout() === 'wide' }}><Workspace app={a} compact={layout() === 'pair'} /></div>
          <div class="sheet-slot" classList={{ gone: !t() }}>
            <For each={ALL}>{tool => (
              <Show when={mounted(tool.id)}>
                <section class={'sheet sheet-' + tool.id} classList={{ shown: t() === tool.id }} aria-hidden={t() !== tool.id}>
                  <header class="sheet-head">
                    <CIcon name={tool.id} size={14} /><h1>{tool.label}</h1><span class="sheet-proj">{a.project()?.name}</span>
                    <span class="grow" />
                    <button class="ghost sm" title={a.expanded() ? 'Volver a la conversación' : 'Ampliar'} onClick={() => a.setExpanded(!a.expanded())}><Icon name={a.expanded() ? 'chat' : 'expand'} size={14} /></button>
                    <button class="ghost sm" title="Cerrar  Esc" onClick={() => a.openTool(null)}><Icon name="close" size={14} /></button>
                  </header>
                  <div class="sheet-body">{VIEWS[tool.id]({ app: a })}</div>
                </section>
              </Show>
            )}</For>
          </div>
        </main>
        <Show when={!a.focus()}>
          <nav class="rail" aria-label="Herramientas">
            <For each={TOOLS}>{(tool, i) => (
              <button classList={{ on: t() === tool.id }} onClick={() => a.openTool(tool.id)} aria-label={tool.label}>
                <CIcon name={tool.id} size={16} /><span class="tip">{tool.label}<kbd>⌘{i() + 1}</kbd></span>
                <Show when={tool.id === 'flow' && a.w.tasks.some(x => x.state === 'blocked' || x.state === 'waiting')}><i class="rail-dot" /></Show>
              </button>)}</For>
          </nav>
        </Show>
      </div>

      <div class="toasts" aria-live="polite">
        <For each={a.toasts}>{x => (
          <div class={'toast glass ' + x.tone}><span class="tdot" /><div><b>{x.title}</b><Show when={x.detail}><span>{x.detail}</span></Show></div>
            <Show when={x.action}><button onClick={() => { x.action!.run(); a.setToasts(l => l.filter(y => y.id !== x.id)); }}>{x.action!.label}</button></Show></div>
        )}</For>
      </div>
      <Show when={a.palette()}><Palette app={a} /></Show>
    </div>
  );
}
