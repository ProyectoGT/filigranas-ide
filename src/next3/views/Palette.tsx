import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { installFocusTrap } from '../../ui/components/A11yFocusTrap';
import { appState } from '../../app/store';
import { controlActions, globallyPaused } from '../../app/control/controlStore';
import type { App } from '../store';
import { THEMES, type ToolId } from '../types';
import { Icon } from '../ui/Icon';
import { combo } from '../ui/WindowChrome';

type Cmd = { group: string; label: string; hint?: string; icon: string; run: () => void };
const TOOLS: [Exclude<ToolId, 'observar'>, string, string][] = [['brain', 'Brain', 'brain'], ['flow', 'Flow', 'flow'], ['studio', 'Studio', 'studio'], ['entrega', 'Larry', 'entrega'], ['browser', 'Browser', 'browse'], ['contenedores', 'Contenedores', 'contenedores'], ['terminal', 'Terminal', 'terminal'], ['archivos', 'Archivos', 'archivos'], ['ajustes', 'Ajustes', 'ajustes']];

/** ⌘K: ir, buscar o ejecutar en todo el escritorio, incluido Brain. */
export function Palette(p: { app: App }) {
  const a = p.app;
  const [q, setQ] = createSignal('');
  const [sel, setSel] = createSignal(0);
  let input!: HTMLInputElement;
  let dialog!: HTMLDivElement;
  onMount(() => { const release = installFocusTrap(dialog, () => a.setPalette(false)); input.focus(); onCleanup(release); });
  const all = createMemo<Cmd[]>(() => [
    ...a.w.sessions.filter(s => s.projectId === a.projectId() && !s.archived && s.group !== 'archivo').map(s => ({ group: 'Conversaciones', label: s.title, hint: a.w.projects.find(x => x.id === s.projectId)?.name, icon: 'chat', run: () => a.openSession(s.id, s.projectId) })),
    ...TOOLS.map(([id, l, i]) => ({ group: 'Herramientas', label: l, icon: i, run: () => a.openTool(id) })),
    ...a.w.notes.filter(n => n.projectId === a.projectId()).map(n => ({ group: 'Brain', label: n.title, icon: 'graph', run: () => { { const c = a.w.canvas[a.projectId()]?.cards.find(x => x.noteId === n.id); a.setModes('card', c?.id ?? ''); } a.openTool('brain'); } })),
    { group: 'Ir', label: 'Inicio', icon: 'inicio', run: () => a.goHome() },
    ...a.w.projects.filter(pr => !a.real || !appState.projects.find(x => x.path === pr.id)?.archived).map(pr => ({ group: 'Proyectos', label: pr.name, hint: pr.branch, icon: 'workspace', run: () => a.setProject(pr.id) })),
    { group: 'Vista', label: a.focus() ? 'Salir de Focus' : 'Entrar en Focus', hint: combo('.'), icon: 'focus', run: () => a.setFocus(!a.focus()) },
    ...THEMES.filter(([id]) => id !== a.theme()).map(([id, l]) => ({ group: 'Vista', label: 'Tema ' + l, icon: 'theme', run: () => a.setTheme(id) })),
    ...(a.real ? [
      { group: 'Control', label: 'Abrir Control H4', icon: 'shield', run: () => controlActions.open(undefined, appState.activeProject) },
      { group: 'Control', label: 'Aprobaciones pendientes', icon: 'shield', run: () => controlActions.open('aprobaciones', appState.activeProject) },
      { group: 'Control', label: globallyPaused() ? 'Reanudar automatizaciones' : 'Pausar automatizaciones', icon: 'shield', run: () => controlActions.togglePause(appState.activeProject) },
    ] as Cmd[] : []),
  ]);
  const list = createMemo(() => { const s = q().toLowerCase().trim(); return s ? all().filter(c => (c.label + ' ' + (c.hint ?? '')).toLowerCase().includes(s)) : all().filter(c => c.group !== 'Brain'); });
  createEffect(() => setSel(Math.min(sel(), Math.max(list().length - 1, 0))));
  const go = (c?: Cmd) => { if (!c) return; a.setPalette(false); c.run(); };
  return (
    <div class="scrim" onMouseDown={e => e.target === e.currentTarget && a.setPalette(false)}>
      <div ref={dialog} class="palette glass" role="dialog" aria-modal="true" aria-label="Ir, buscar o ejecutar">
        <div class="palette-in"><Icon name="search" size={16} />
          <input ref={input} id="palette-q" placeholder="Ir, buscar o ejecutar" value={q()} onInput={e => { setQ(e.currentTarget.value); setSel(0); }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel() + 1, Math.max(list().length - 1, 0))); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(sel() - 1, 0)); }
              if (e.key === 'Enter') go(list()[sel()]);
            }} /></div>
        <ul class="palette-list">
          <For each={list()}>{(c, i) => (<>
            <Show when={i() === 0 || list()[i() - 1].group !== c.group}><li class="pgroup">{c.group}</li></Show>
            <li classList={{ on: i() === sel() }} onMouseEnter={() => setSel(i())} onClick={() => go(c)}><Icon name={c.icon} size={15} /><span>{c.label}</span><em>{c.hint}</em></li>
          </>)}</For>
          <Show when={!list().length}><li class="empty">Nada coincide</li></Show>
        </ul>
      </div>
    </div>
  );
}
