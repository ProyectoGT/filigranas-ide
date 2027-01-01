// Tres zonas, como Contraluz: columna izquierda (Inicio, proyectos, sesiones e hilos),
// centro (conversación, Inicio o herramienta) y panel derecho de herramientas con pestañas. Sin dock.
import { For, Show, createEffect, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { controlActions } from '../../app/control/controlStore';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';
import type { ToolId } from '../types';
import { CIcon, Icon } from '../ui/Icon';
import { Mas, MenuFlotante, type Accion } from '../ui/Menu';
import { dicho, escucharNombres } from '../ui/nombres';
import { accionesSesion, alternarContexto, contextoAbierto } from '../data/accionesSesion';
import { Brain } from './Brain';
import { Bienvenida, debeMostrarBienvenida } from './Bienvenida';
import { Flow } from './Flow';
import { Home } from './Home';
import { Palette } from './Palette';
import { Sidebar } from './Sidebar';
import { connectPulso } from './Pulso';
import { Archivos } from './Archivos';
import { Browser } from './Browser';
import { Contenedores } from './Contenedores';
import { Terminal } from './Simple';
import { Ajustes, Larry, Studio } from './Tools';
import { Workspace } from './Workspace';
import { alternarProyecto } from '../data/projects';
import { foreignDialogOwnsKeys } from '../../shortcutScope';
import { registroDe } from '../data/registro';
import { AnotarRapido } from './Registro';
import { CloseGuard, WindowControls, combo } from '../ui/WindowChrome';
import { QuickRun } from '../ui/QuickRun';
import { agruparAvisos, etiquetaContador } from '../../notificaciones';
import { clampWorkspaceWidth } from '../../chatPanels';
import { TOOL_SPLIT_KEY, readToolWidth } from '../data/chatSplits';
import '../ui/SplitWorkspace.css';

type ActiveToolId = Exclude<ToolId, 'observar'>;

export const TOOLS: { id: ActiveToolId; label: string }[] = [
  { id: 'flow', label: 'Flow' }, { id: 'brain', label: 'Brain' }, { id: 'studio', label: 'Studio' }, { id: 'browser', label: 'Browser' },
  { id: 'entrega', label: 'Larry' }, { id: 'contenedores', label: 'Contenedores' }, { id: 'terminal', label: 'Terminal' },
  { id: 'archivos', label: 'Archivos' },
];
const ALL: { id: ActiveToolId; label: string }[] = [...TOOLS, { id: 'ajustes', label: 'Ajustes' }];
const VIEWS: Record<ActiveToolId, (p: { app: App }) => JSX.Element> = { flow: Flow, brain: Brain, studio: Studio, browser: Browser, entrega: Larry, contenedores: Contenedores, terminal: Terminal, archivos: Archivos, ajustes: Ajustes };

function Bell(p: { app: App }) {
  const a = p.app;
  const [open, setOpen] = createSignal(false);
  let container!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  const close = () => { setOpen(false); trigger.focus(); };
  onMount(() => {
    const outside = (e: PointerEvent) => { if (open() && !container.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (open() && !e.defaultPrevented && e.key === 'Escape' && !foreignDialogOwnsKeys(e.target, container)) {
        e.preventDefault(); e.stopPropagation(); close();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    onCleanup(() => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); });
  });
  // Lo que ya tienes delante no se anuncia: el permiso de la conversación abierta se ve en ella.
  const lista = () => a.attention().filter(x => a.home() || x.sessionId !== a.sessionId());
  const n = () => lista().length;
  // Agrupación por proyecto y tipo con la lógica de avisos del núcleo (notificaciones.ts).
  const ICON: Record<string, string> = { permission: 'lock', error: 'warn', decision: 'review', proposal: 'review' };
  const groups = () => agruparAvisos(lista().map(x => ({ proj: a.w.projects.find(p => p.id === x.projectId)?.name ?? '', project: x.projectId, icon: ICON[x.kind], t: x.title, s: x.detail, id: x.sessionId, act: x.sessionId ? 'session' : '', x } as any)));
  return (
    <div ref={container} class="bell">
      <button ref={trigger} class="attn-pill" classList={{ quiet: !n() }} onClick={() => setOpen(!open())} aria-expanded={open()} title={etiquetaContador(n())}><Icon name="bell" size={14} />{n() ? n() + (n() === 1 ? ' te espera' : ' te esperan') : 'Nada te espera'}</button>
      <Show when={open()}>
        <ul class="attn-list glass">
          <For each={groups()} fallback={<li class="quiet">Todo en orden.</li>}>{g => <>
            <Show when={groups().length > 1}><li class="attn-group">{g.proyecto}</li></Show>
            <For each={g.items}>{y => { const x = (y as any).x as ReturnType<App['attention']>[number]; return (
            <li role="button" tabindex="0" onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }} onClick={() => { setOpen(false); if ((x as any).open) (x as any).open(); else if (x.kind === 'proposal') { a.setProject(x.projectId); a.openTool('brain'); } else a.openSession(x.sessionId, x.projectId); }}>
              <span class={'dot ' + x.kind} /><div><b>{x.title}</b><span>{x.detail}</span></div>
            </li>); }}</For></>}</For>
        </ul>
      </Show>
    </div>
  );
}

type Aviso = { id: string; at: number; tone: string; title: string; detail?: string; action?: { label: string; run: () => void }; close: () => void };

/** Todo lo informativo se dice aquí: una sola línea, centrada al pie. Los errores mandan sobre lo demás; sin avisos, dice quién te espera. */
function Avisos(p: { app: App }) {
  const a = p.app;
  const reg = registroDe(a);
  // Una issue automática por salir: cuenta atrás y Deshacer mientras dura el margen.
  const porSalir = (): Aviso[] => { const c = reg.cuenta(); return c && c.quedan > 0 ? [{ id: 'issue-' + c.id, at: Infinity, tone: 'info', title: 'Issue en', action: { label: 'Deshacer', run: () => void reg.deshacer(c.id) }, close: () => {} }] : []; };
  const todos = (): Aviso[] => [
    ...appState.toasts.map(x => ({ id: x.id, at: x.at, tone: x.kind === 'error' ? 'bad' : x.kind, title: x.message, close: () => appActions.dismissToast(x.id) })),
    ...a.toasts.map(x => ({ id: String(x.id), at: x.at, tone: x.tone, title: x.title, detail: x.detail, action: x.action, close: () => a.setToasts(l => l.filter(y => y.id !== x.id)) })),
  ].sort((a, b) => a.at - b.at);
  // Lo que se puede deshacer dura segundos: pasa por delante de un error anterior, que vuelve al acabar.
  const actual = () => { const l = todos(), u = l.at(-1); return porSalir().at(0) ?? (u?.action ? u : null) ?? l.filter(x => x.tone === 'bad').at(-1) ?? l.at(-1); };
  onMount(() => onCleanup(escucharNombres()));
  // El nombre del icono señalado sustituye al aviso, salvo que el aviso sea un error.
  const nombre = () => (actual()?.tone === 'bad' ? null : dicho());
  const espera = () => a.attention().some(x => a.home() || x.sessionId !== a.sessionId());
  return (
    <div class="avisos">
      <div class="aviso-vivo" aria-live="polite">
        <Show when={!nombre() && actual()?.id} keyed>{_id => { const x = actual()!; return (
          <p class={'aviso ' + x.tone} role={x.tone === 'bad' ? 'alert' : undefined} title={[x.title, x.detail].filter(Boolean).join(' · ')}>
            <b>{x.title}<Show when={x.id.startsWith('issue-')}> {reg.cuenta()?.quedan} s</Show></b><Show when={x.detail}><span>{x.detail}</span></Show>
            <Show when={x.action}><button onClick={() => { x.action!.run(); x.close(); }}>{x.action!.label}</button></Show>
            <Show when={x.tone === 'bad'}><button aria-label="Cerrar aviso" onClick={x.close}>Cerrar</button></Show>
          </p>
        ); }}</Show>
      </div>
      <Show when={nombre()}>{x => <p class="aviso nombre" aria-hidden="true"><b>{x().n}</b><Show when={x().k}><kbd>{x().k}</kbd></Show></p>}</Show>
      {/* Montada aunque se esté diciendo un nombre: si no, su lista se cerraría al pasar por encima de un icono. */}
      <Show when={!actual() && espera()}><div class="avisos-espera" classList={{ callada: !!nombre() }}><Bell app={a} /></div></Show>
    </div>
  );
}

export function Desk(p: { app: App }) {
  const a = p.app;
  connectPulso(a);
  const [visited, setVisited] = createSignal<Set<ActiveToolId>>(new Set());
  const [bienvenidaCerrada, setBienvenidaCerrada] = createSignal(false);
  const mostrarBienvenida = () => !bienvenidaCerrada() && debeMostrarBienvenida(a.real);
  // RF-10 / CA-12: la pantalla de supervisión independiente fue retirada; cualquier estado heredado resuelve a Ajustes.
  const t = (): ActiveToolId | null => {
    if (a.home()) return null;
    const raw = a.tool();
    return raw === 'observar' ? 'ajustes' : raw;
  };
  createEffect(() => { if (a.tool() === 'observar') a.openTool('ajustes'); });
  let lastTool: ActiveToolId | null = null;
  createEffect(() => { const x = t(); if (x) lastTool = x; });
  const mounted = (id: ActiveToolId) => { if (t() === id && !visited().has(id)) queueMicrotask(() => setVisited(new Set([...visited(), id]))); return visited().has(id) || t() === id; };
  // Ajustes ocupa el área central y Terminal va abajo: ninguna de las dos parte la conversación.
  // UX-39: ya no hay modo de herramienta ampliada; abrir una herramienta nunca oculta la conversación.
  const layout = () => (a.focus() ? 'focus' : a.home() ? 'at-home' : !t() ? 'solo' : t() === 'terminal' ? 'bottom' : t() === 'ajustes' ? 'settings' : 'pair');
  // Compatibilidad: un estado antiguo con `expanded` se reabre en 'pair' sin tocar herramienta, pestaña ni conversación.
  createEffect(() => { if (a.expanded()) a.setExpanded(false); });
  const readWidth = () => { try { return readToolWidth(localStorage.getItem(TOOL_SPLIT_KEY)); } catch { return null; } };
  const [wsW, setWsW] = createSignal<number | null>(readWidth());
  const [resizing, setResizing] = createSignal(false);
  let center!: HTMLElement;
  // Espacio que reparten chat y herramienta (sin márgenes ni separación de la zona central).
  const centerWidth = () => { const w = (sel: string) => center?.querySelector<HTMLElement>(sel)?.getBoundingClientRect().width ?? 0; return w('.ws-slot') + w('.sheet-slot') || innerWidth; };
  const saveWidth = (w: number) => { try { localStorage.setItem(TOOL_SPLIT_KEY, String(w)); } catch { /* sin almacenamiento: el ancho vive en memoria */ } };
  const setWidth = (w: number, save: boolean) => { const v = clampWorkspaceWidth(w, centerWidth()); setWsW(v); if (save) saveWidth(v); };
  let endDrag: (() => void) | undefined;
  onCleanup(() => { endDrag?.(); document.documentElement.classList.remove('term-bottom', 'ws-free'); });
  const dragGutter = (e: PointerEvent) => {
    if (e.button !== 0) return;
    endDrag?.();
    e.preventDefault();
    const slot = center.querySelector<HTMLElement>('.ws-slot');
    const left = slot?.getBoundingClientRect().left ?? center.getBoundingClientRect().left;
    const move = (ev: PointerEvent) => setWidth(ev.clientX - left, false);
    const clean = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('blur', up); endDrag = undefined; setResizing(false); };
    const up = () => { clean(); if (wsW()) saveWidth(wsW()!); };
    endDrag = clean;
    setResizing(true);
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('blur', up);
  };
  const gutterKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0;
    if (!d) return;
    e.preventDefault();
    setWidth((wsW() ?? center.querySelector<HTMLElement>('.ws-slot')?.getBoundingClientRect().width ?? 380) + d, true);
  };
  createEffect(() => { const on = layout() === 'bottom'; document.documentElement.classList.toggle('term-bottom', on); document.documentElement.classList.toggle('ws-free', on); });
  let lastPanel: ActiveToolId = 'flow';
  createEffect(() => { const x = t(); if (x && x !== 'terminal' && x !== 'ajustes') lastPanel = x; });
  const panelOpen = () => layout() === 'pair';
  const pending = () => a.w.tasks.some(x => x.state === 'blocked' || x.state === 'waiting');
  const accionesCabecera = (): Accion[] => {
    const s = a.session();
    return [
      ...(s && !a.home() ? accionesSesion(a, s, 'cabecera') : []),
      ...(a.real ? [{ icono: 'play', nombre: 'Servicios del proyecto', datos: { servicios: 'true' }, hacer: () => { setTimeout(() => document.dispatchEvent(new Event('filigranas:servicios'))); } }] : []),
    ];
  };

  const narrow = () => innerWidth < 860;
  onMount(() => {
    if (narrow()) a.setSideOpen(false);
    const key = (e: KeyboardEvent) => {
      if (mostrarBienvenida()) return;
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if ((e.target as Element | null)?.closest?.('.monaco-editor, .xterm')) return;
      if (foreignDialogOwnsKeys(e.target, document.querySelector('.desk'))) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'k') { e.preventDefault(); a.setPalette(!a.palette()); }
      else if (mod && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); a.setPalette(false); alternarProyecto(a); }
      else if (mod && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); if (a.project()) { a.setPalette(false); registroDe(a).setAnotando(true); } }
      else if (mod && !e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); void a.newSession(); }
      else if (mod && e.key === '.') { e.preventDefault(); a.setFocus(!a.focus()); }
      else if (mod && e.key === '\\') { e.preventDefault(); a.setSideOpen(!a.sideOpen()); }
      else if (mod && e.key === ',') { e.preventDefault(); a.openTool('ajustes'); }
      else if (mod && e.shiftKey && e.key.toLowerCase() === 'c') { e.preventDefault(); controlActions.toggle(appState.activeProject); }
      else if (mod && !e.shiftKey && e.key.toLowerCase() === 'j') { e.preventDefault(); if (t()) a.openTool(null); else a.openTool(lastTool ?? 'flow'); }
      else if (e.ctrlKey && (e.key === '`' || e.code === 'Backquote')) { e.preventDefault(); a.openTool('terminal'); }
      else if (e.key === '/' && !mod && document.activeElement === document.body) { e.preventDefault(); (document.querySelector('section.ws .flowtext .ce') as HTMLElement | null)?.focus(); }
      else if (mod && e.key === '0') { e.preventDefault(); a.openTool(null); a.conversation(); }
      else if (mod && /^[1-9]$/.test(e.key)) { const target = TOOLS[+e.key - 1]; if (target) { e.preventDefault(); a.openTool(target.id); } }
      else if (e.key === 'Escape') { if (a.palette()) a.setPalette(false); else if (a.focus()) a.setFocus(false); else if (t()) a.openTool(null); }
    };
    addEventListener('keydown', key); onCleanup(() => removeEventListener('keydown', key));
  });

  return (
    <Show when={!mostrarBienvenida()} fallback={
      <div class="desk-welcome">
        <Bienvenida app={a} onDone={() => setBienvenidaCerrada(true)} />
        <Show when={appState.platform === 'win'}><WindowControls /></Show>
      </div>
    }>
    <div class={'desk ' + layout()} classList={{ 'side-closed': !a.sideOpen(), 'ws-sized': wsW() !== null, 'tool-resizing': resizing() }} style={{ '--side': a.sideW() + 'px', ...(wsW() !== null ? { '--ws-w': wsW() + 'px' } : {}) }}>
      <div class="ambient" aria-hidden="true"><i class="light" /></div>
      <div class="drag-strip" data-tauri-drag-region />
      <header class="top">
        <span class="lights" aria-hidden="true" />
        <button class="ghost sm" data-n={a.sideOpen() ? 'Ocultar proyectos' : 'Mostrar proyectos'} data-k={combo('\\')} aria-label={a.sideOpen() ? 'Ocultar proyectos' : 'Mostrar proyectos'} onClick={() => a.setSideOpen(!a.sideOpen())}><CIcon name="side" size={15} /></button>
        <span class="grow" data-tauri-drag-region />
        <Show when={a.real}><QuickRun app={a} /></Show>
        <button class="ghost sm mini-search" aria-label="Buscar" data-n="Buscar" data-k={combo('K')} onClick={() => a.setPalette(true)}><CIcon name="search" size={16} /></button>
        <Show when={a.session() && (layout() === 'solo' || layout() === 'bottom')}><button class="ghost sm hilos-btn" classList={{ active: contextoAbierto() }} aria-pressed={contextoAbierto()} data-n="Contexto e hilos" aria-label="Contexto e hilos" onClick={alternarContexto}><CIcon name="thread" size={16} /></button></Show>
        <button class="ghost sm" classList={{ active: panelOpen() }} data-n="Herramientas" data-k={combo('J')} aria-label="Herramientas" onClick={() => a.openTool(panelOpen() ? null : lastPanel)}><CIcon name="lens" size={16} /><Show when={pending()}><i class="rail-dot" /></Show></button>
        <button class="ghost sm" classList={{ active: a.focus() }} data-n={a.focus() ? 'Salir de Focus' : 'Focus'} data-k={combo('.')} aria-label="Focus" onClick={() => a.setFocus(!a.focus())}><Icon name="focus" size={16} /></button>
        <Show when={accionesCabecera().length}><Mas clave="cabecera" class="top-mas" acciones={accionesCabecera} /></Show>
      </header>

      <div class="zones">
        <Show when={a.sideOpen() && !a.focus()}><div class="side-wrap" onClick={e => { if (narrow() && (e.target as HTMLElement).closest('.srow-main, .nav-item, .prow-main')) a.setSideOpen(false); }}><Sidebar app={a} /></div></Show>
        <main class="center" ref={center}>
          <Show when={a.home()}><div class="home-slot"><Home app={a} /></div></Show>
          <div class="ws-slot" classList={{ gone: a.home() || layout() === 'settings' }}><Workspace app={a} compact={layout() === 'pair'} /></div>
          <Show when={layout() === 'pair'}>
            <div class="tool-gutter" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Redimensionar conversación y herramienta"
              aria-valuenow={wsW() ?? undefined} onPointerDown={dragGutter} onKeyDown={gutterKey} onDblClick={() => { setWsW(null); try { localStorage.removeItem(TOOL_SPLIT_KEY); } catch { /* nada que borrar */ } }} />
          </Show>
          <div class="sheet-slot" classList={{ gone: !t() }}>
            <For each={ALL}>{tool => (
              <Show when={mounted(tool.id)}>
                <section class={'sheet sheet-' + tool.id} classList={{ shown: t() === tool.id }} aria-hidden={t() !== tool.id}>
                  <header class="sheet-head" data-tauri-drag-region>
                    <Show when={tool.id !== 'ajustes' && tool.id !== 'terminal'} fallback={<h1>{tool.label}</h1>}>
                      <div class="tool-tabs" role="tablist"><For each={TOOLS}>{(x, i) => (
                        <Show when={x.id !== 'terminal'}><button role="tab" aria-selected={t() === x.id} classList={{ on: t() === x.id }} data-n={x.label} data-k={combo(String(i() + 1))} aria-label={x.label} onClick={() => { if (t() !== x.id) a.openTool(x.id); }}><CIcon name={x.id} size={16} /><Show when={x.id === 'flow' && pending()}><i class="rail-dot" /></Show></button></Show>)}</For></div>
                    </Show>
                    <span class="grow" data-tauri-drag-region />
                    <button class="ghost sm" title="Cerrar  Esc" onClick={() => a.openTool(null)}><Icon name="close" size={14} /></button>
                  </header>
                  <div class="sheet-body">{VIEWS[tool.id]({ app: a })}</div>
                </section>
              </Show>
            )}</For>
          </div>
          <Avisos app={a} />
        </main>
      </div>

      <Show when={appState.platform === 'win'}><WindowControls /></Show>
      <MenuFlotante />
      <CloseGuard lienzo={a.lienzoGuardia} />
      <Show when={registroDe(a).anotando()}><AnotarRapido app={a} /></Show>
      <Show when={a.palette()}><Palette app={a} /></Show>
    </div>
    </Show>
  );
}
