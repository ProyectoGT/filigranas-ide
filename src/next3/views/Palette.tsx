import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { installFocusTrap } from '../../ui/components/A11yFocusTrap';
import { appState } from '../../app/store';
import { controlActions, globallyPaused } from '../../app/control/controlStore';
import { omittedFaltantes } from '../data/pure';
import type { App } from '../store';
import { THEMES, type Note, type Session, type ToolId } from '../types';
import { engineLabel } from '../data/sessionConfig';
import { Estado, nombreEstado } from '../ui/Estado';
import { CIcon, Icon } from '../ui/Icon';
import { combo } from '../ui/WindowChrome';
import { abrirProyecto } from '../data/projects';

type Cmd = { group: string; label: string; hint?: string; icon: string; run: () => void; sesion?: Session; texto?: string; pie?: string };
const TOOLS: [Exclude<ToolId, 'observar'>, string, string][] = [['brain', 'Brain', 'brain'], ['flow', 'Flow', 'flow'], ['studio', 'Studio', 'studio'], ['entrega', 'Larry', 'entrega'], ['browser', 'Browser', 'browser'], ['contenedores', 'Contenedores', 'contenedores'], ['terminal', 'Terminal', 'terminal'], ['archivos', 'Archivos', 'archivos'], ['ajustes', 'Ajustes', 'ajustes']];

const PARA: Record<string, string> = {
  brain: 'Lienzo de conocimiento', flow: 'Plan y ejecución', studio: 'Diseño y artifacts', entrega: 'Git, PR y releases', browser: 'Navegador y QA',
  contenedores: 'Entornos', terminal: 'Terminal de la sesión', archivos: 'Árbol y editor', ajustes: 'Preferencias, modelos y conexiones',
};
const hace = (t: number) => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'ahora' : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };

/** ⌘K: ir, buscar o ejecutar en todo el escritorio, incluido Brain. */
export function Palette(p: { app: App }) {
  const a = p.app;
  const [q, setQ] = createSignal('');
  const [sel, setSel] = createSignal(0);
  const [omittedNotes, setOmittedNotes] = createSignal<Note[]>([]);
  const [omittedRetry, setOmittedRetry] = createSignal(0);
  let input!: HTMLInputElement;
  let dialog!: HTMLDivElement;
  onMount(() => { const release = installFocusTrap(dialog, () => a.setPalette(false)); input.focus(); onCleanup(release); });

  // Solo consulta al núcleo los IDs de `omitted` que quedaron fuera de los 60 cargados, al abrir la paleta
  // (nunca al abrir la app ni al teclear). La clave primitiva evita reconsultas en cada tick e incluye la visita.
  const missingOmittedKey = createMemo(() => {
    const pid = a.projectId();
    const visita = a.projectVisit();
    const retry = omittedRetry();
    const cv = a.w.canvas?.[pid];
    if (!cv?.omitted?.length) return `${visita}\0${retry}\0${pid}\0`;
    const loaded = new Set((a.w.notes ?? []).filter(n => n.projectId === pid).map(n => n.id));
    const missing = omittedFaltantes(cv.omitted, loaded);
    return `${visita}\0${retry}\0${pid}\0${missing.join(',')}`;
  });
  let omittedSeq = 0;
  createEffect(() => {
    const key = missingOmittedKey();
    const [visitaRaw, , pid, raw] = key.split('\0');
    const visita = Number(visitaRaw);
    const missing = raw ? raw.split(',') : [];
    const seq = ++omittedSeq;
    setOmittedNotes([]);
    if (!missing.length || !a.api.loadOmittedNotes) return;
    let alive = true;
    onCleanup(() => { alive = false; });
    void a.api.loadOmittedNotes(pid, missing).then(
      notes => {
        if (!alive || seq !== omittedSeq || a.projectVisit() !== visita || a.projectId() !== pid) return;
        setOmittedNotes(notes.filter(n => n.projectId === pid));
      },
      err => {
        if (!alive || seq !== omittedSeq || a.projectVisit() !== visita || a.projectId() !== pid) return;
        a.toast({
          tone: 'bad',
          title: 'No se pudieron cargar los recuerdos quitados',
          detail: String(err instanceof Error ? err.message : err),
          action: {
            label: 'Reintentar',
            run: () => {
              if (alive) setOmittedRetry(n => n + 1);
              else a.setPalette(true);
            },
          },
        });
      },
    );
  });

  const brainNotes = createMemo(() => {
    const pid = a.projectId();
    const loaded = (a.w.notes ?? []).filter(n => n.projectId === pid);
    const seen = new Set(loaded.map(n => n.id));
    const extra = omittedNotes().filter(n => n.projectId === pid && !seen.has(n.id));
    return [...loaded, ...extra];
  });
  /** Lo último que se dijo, si la conversación ya está cargada. */
  const ultimo = (s: Session) => { const m = a.msgs[s.id]?.at(-1); return m?.permission?.status === 'pending' ? `${m.permission.action} · ${m.permission.target}` : m?.text || m?.error?.title || s.pending || ''; };
  const all = createMemo<Cmd[]>(() => [
    ...(a.real && a.projectId() ? [{ group: 'Ir', label: 'Servicios del proyecto', icon: 'run', run: () => { setTimeout(() => document.dispatchEvent(new Event('filigranas:servicios')), 0); } }] : []),
    { group: 'Crear', label: 'Nueva sesión', hint: combo('T'), icon: 'plus', run: () => void a.newSession() },
    { group: 'Crear', label: 'Proyecto', hint: combo('⇧P'), icon: 'plus', texto: 'Crear, clonar o abrir un proyecto', run: () => abrirProyecto(a) },
    ...a.w.sessions.filter(s => s.projectId === a.projectId() && !s.archived && s.group !== 'archivo').map(s => ({ group: 'Conversaciones', label: s.title, icon: 'chat', sesion: s, texto: ultimo(s), run: () => a.openSession(s.id, s.projectId) })),
    ...TOOLS.map(([id, l, i]) => ({ group: 'Herramientas', label: l, icon: i, texto: PARA[id], run: () => a.openTool(id) })),
    ...brainNotes().map(n => ({ group: 'Brain', label: n.title, icon: 'graph', texto: n.body, run: () => { void a.abrirNotaEnBrain(n.id); } })),
    { group: 'Ir', label: 'Inicio', icon: 'inicio', run: () => a.goHome() },
    ...a.w.projects.filter(pr => !a.real || !appState.projects.find(x => x.path === pr.id)?.archived).map(pr => ({ group: 'Proyectos', label: pr.name, icon: 'workspace', texto: pr.path, pie: pr.branch, run: () => a.setProject(pr.id) })),
    { group: 'Vista', label: a.focus() ? 'Salir de Focus' : 'Entrar en Focus', hint: combo('.'), icon: 'focus', run: () => a.setFocus(!a.focus()) },
    ...THEMES.filter(([id]) => id !== a.theme()).map(([id, l]) => ({ group: 'Vista', label: 'Tema ' + l.toLowerCase(), icon: 'theme', run: () => a.setTheme(id) })),
    ...(a.real ? [
      { group: 'Control', label: 'Abrir Control', icon: 'shield', run: () => controlActions.open(undefined, appState.activeProject) },
      { group: 'Control', label: 'Aprobaciones pendientes', icon: 'shield', run: () => controlActions.open('aprobaciones', appState.activeProject) },
      { group: 'Control', label: globallyPaused() ? 'Reanudar automatizaciones' : 'Pausar automatizaciones', icon: 'shield', run: () => controlActions.togglePause(appState.activeProject) },
    ] as Cmd[] : []),
  ]);
  const list = createMemo(() => { const s = q().toLowerCase().trim(); return s ? all().filter(c => (c.label + ' ' + (c.hint ?? '')).toLowerCase().includes(s)) : all().filter(c => c.group !== 'Brain'); });
  const aLaVista = () => document.querySelector('.palette-list li.on')?.scrollIntoView({ block: 'nearest' });
  createEffect(() => setSel(Math.min(sel(), Math.max(list().length - 1, 0))));
  const go = (c?: Cmd) => { if (!c) return; a.setPalette(false); c.run(); };
  return (
    <div class="scrim" onMouseDown={e => e.target === e.currentTarget && a.setPalette(false)}>
      <div ref={dialog} class="palette glass" role="dialog" aria-modal="true" aria-label="Ir, buscar o ejecutar">
        <div class="palette-in"><Icon name="search" size={16} />
          <input ref={input} id="palette-q" placeholder="Ir, buscar o ejecutar" value={q()} onInput={e => { setQ(e.currentTarget.value); setSel(0); }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel() + 1, Math.max(list().length - 1, 0))); aLaVista(); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(sel() - 1, 0)); aLaVista(); }
              if (e.key === 'Enter') go(list()[sel()]);
            }} /></div>
        <ul class="palette-list">
          <For each={list()}>{(c, i) => (<>
            <Show when={i() === 0 || list()[i() - 1].group !== c.group}><li class="pgroup">{c.group}</li></Show>
            <li classList={{ on: i() === sel() }} onMouseMove={() => setSel(i())} onClick={() => go(c)}>{c.sesion ? <Estado state={c.sesion.state} /> : c.group === 'Herramientas' ? <CIcon name={c.icon} size={15} /> : <Icon name={c.icon} size={15} />}<span>{c.label}</span><Show when={c.hint}><kbd>{c.hint}</kbd></Show></li>
          </>)}</For>
          <Show when={!list().length}><li class="empty">Nada coincide</li></Show>
        </ul>
        <div class="palette-pv" aria-hidden="true"><Show when={list()[sel()]}>{c => (
          <Show when={c().sesion || c().texto}>
            <p class="pv-h"><Show when={c().sesion} fallback={c().group === 'Herramientas' ? <CIcon name={c().icon} size={15} /> : <Icon name={c().icon} size={15} />}>{s => <Estado state={s().state} />}</Show><b>{c().label}</b>
              <span>{c().sesion ? `${engineLabel(c().sesion!.agent)} · ${hace(c().sesion!.updatedAt)}` : c().pie}</span></p>
            <p class="pv-t">{c().texto || (c().sesion ? nombreEstado(c().sesion!.state).replace(/^./, x => x.toUpperCase()) : '')}</p>
          </Show>)}</Show></div>
      </div>
    </div>
  );
}
