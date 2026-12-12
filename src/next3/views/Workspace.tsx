// Workspace: el espacio persistente. Nunca se desmonta; cuando se abre una herramienta
// se estrecha a columna y los agentes siguen trabajando.
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import type { App } from '../store';
import { Composer } from '../ui/Composer';
import { MessageView } from '../ui/MessageView';
import { Navigator } from '../ui/Navigator';
import { CIcon } from '../ui/Icon';
import { Mark } from './Sidebar';
import { PERMISSION_KEYS } from '../../permissionKeys';
import { foreignDialogOwnsKeys } from '../../shortcutScope';
import { appActions, appState } from '../../app/store';
import * as cfg from '../data/sessionConfig';
import { buildContextoDemoVista, buildContextoRealVista, type ContextoPmVista } from '../data/contextoReal';

export { Mark };

export function Context(p: { app: App }) {
  const a = p.app;
  const view = createMemo(() => {
    const base = {
      projectId: a.projectId(),
      session: a.session(),
      tasks: a.w.tasks,
      review: a.w.review,
      sync: a.w.sync,
      agents: a.w.agents,
    };
    return import.meta.env.DEV && !a.real ? buildContextoDemoVista(base) : buildContextoRealVista(base);
  });
  const pmStatus = () => view().pm as Extract<ContextoPmVista, { mode: 'status' }>;
  const pmTasks = () => view().pm as Extract<ContextoPmVista, { mode: 'tasks' }>;
  return (
    <aside class="ctx">
      <Show when={view().session}>{s => <>
        <h3>Sesión</h3>
        <dl class="kv"><dt>Agente</dt><dd>{s().agent}</dd><dt>Modelo</dt><dd class="mono">{s().model}</dd><dt>Estado</dt><dd><Mark state={s().state} /> {s().state}</dd>
          <Show when={s().context?.length}><dt>Contexto</dt><dd>{s().context!.join(', ')}</dd></Show></dl>
        <Show when={a.children(s().id).length}>
          <h3>Hilos</h3>
          <ul class="team"><For each={a.children(s().id)}>{t => <li onClick={() => a.openSession(t.id)} style={{ cursor: 'pointer' }}><Mark state={t.state} /><b>{t.title}</b><span>{t.agent}</span></li>}</For></ul>
        </Show>
      </>}</Show>
      <h3>PM</h3>
      <Show when={view().pm.mode === 'tasks'} fallback={<p class="verdict">{pmStatus().titulo} <span>{pmStatus().detalle}</span></p>}>
        <ul class="checks">
          <For each={pmTasks().items}>{item => (
            <li classList={{ done: item.done }}>
              {item.title}{!view().demo ? ` · ${item.statusLabel}` : ''}
              <Show when={item.criteria}><br /><span>Criterios: {item.criteria}</span></Show>
            </li>
          )}</For>
        </ul>
      </Show>
      <h3>Jev</h3>
      <p class="verdict" classList={{ ok: view().jev.ok }}>{view().jev.titulo} <span>{view().jev.detalle}</span></p>
      <h3>Equipo</h3>
      <Show when={view().agents.length} fallback={<p class="verdict"><span>{view().agentsEmpty}</span></p>}>
        <ul class="team">
          <For each={view().agents}>{g => <li><Mark state={g.state} /><b>{g.name}</b><span>{g.task ?? g.role}</span></li>}</For>
        </ul>
      </Show>
    </aside>
  );
}

export function Workspace(p: { app: App; compact: boolean }) {
  const a = p.app;
  let scroller!: HTMLDivElement;
  const [visible, setVisible] = createSignal<[number, number]>([0, 0]);
  const [ctx, setCtx] = createSignal(false);
  const [newThread, setNewThread] = createSignal(false);
  const measure = () => {
    const els = [...scroller.querySelectorAll<HTMLElement>('.msg[data-id]')];
    const top = scroller.scrollTop, bot = top + scroller.clientHeight;
    let f = -1, l = 0;
    els.forEach((el, i) => { if (el.offsetTop + el.offsetHeight > top && el.offsetTop < bot) { if (f < 0) f = i; l = i; } });
    setVisible([Math.max(f, 0), l]);
  };
  const jump = (id: string) => {
    const el = scroller.querySelector<HTMLElement>('#msg-' + CSS.escape(id)); if (!el) return;
    scroller.scrollTo({ top: el.offsetTop - 60, behavior: 'smooth' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  };
  let shown = '';
  createEffect(on(() => [a.sessionId(), a.messages().length, a.streams[a.sessionId()!]?.text], () => queueMicrotask(() => {
    const near = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 280;
    // Al volver a una conversación se recupera donde la dejaste; -1 o nada = pegada al final.
    const saved = a.real && a.sessionId() !== shown ? appState.scrollBySession[a.sessionId()!] : undefined;
    if (saved !== undefined && saved >= 0) scroller.scrollTop = saved;
    else if (a.sessionId() !== shown || near) scroller.scrollTop = scroller.scrollHeight;
    shown = a.sessionId()!; measure();
  })));
  onMount(() => {
    const key = (e: KeyboardEvent) => {
      // ⌘Y permite y ⌘N deniega el permiso pendiente de esta conversación (F34),
      // salvo que el teclado pertenezca a un diálogo ajeno (F42).
      if ((e.metaKey || e.ctrlKey) && (e.code === PERMISSION_KEYS.allow.code || e.code === PERMISSION_KEYS.decline.code)) {
        const pend = [...a.messages()].reverse().find(m => m.permission?.status === 'pending');
        if (!pend || foreignDialogOwnsKeys(e.target, scroller)) return;
        e.preventDefault(); void a.respond(pend.id, e.code === PERMISSION_KEYS.allow.code); return;
      }
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const marks = a.messages().map((m, i) => ({ m, i })).filter(x => x.m.role === 'user' || x.m.milestone || x.m.error);
      const c = visible()[0];
      const t = e.key === 'ArrowDown' ? marks.find(x => x.i > c) : [...marks].reverse().find(x => x.i < c);
      if (t) jump(t.m.id);
    };
    addEventListener('keydown', key);
    const ro = new ResizeObserver(measure); ro.observe(scroller);
    onCleanup(() => { removeEventListener('keydown', key); ro.disconnect(); });
  });

  if (import.meta.env.DEV) (window as any).__fil = a;
  // Nombres reales de proveedor, modelo y razonamiento para el panel de contexto (patches.ts).
  (window as any).__mp = {
    prov: (s: { agent: string }) => cfg.engineLabel(s.agent),
    model: (s: { id: string; agent: string }) => cfg.modelLabel(s.id, s.agent),
    effort: (s: { id: string }) => cfg.effortOf(s.id),
  };
  const brain = (id: string) => { const c = a.w.canvas[a.projectId()]?.cards.find(x => x.noteId === id); a.setModes('card', c?.id ?? ''); a.openTool('brain'); };

  return (
    <section class="ws" classList={{ compact: p.compact }} style={{ 'view-transition-name': 'workspace' }}>
      <header class="ws-head" data-tauri-drag-region>
        <div class="crumbs" data-tauri-drag-region>
          <Show when={a.parent()}>{par => <>
            <button class="crumb-back" onClick={() => a.openSession(par().id)} title="Volver a la sesión principal"><CIcon name="thread" size={13} />{par().title}</button>
            <span class="crumb-sep">›</span>
          </>}</Show>
          <span class="crumb-cur" data-tauri-drag-region>{a.session()?.title}</span>
          <Show when={a.session()}>{s => <span class="crumb-agent"><Mark state={s().state} />{s().agent}<Show when={!p.compact}><em>{s().model}</em></Show></span>}</Show>
        </div>
        <span class="grow" data-tauri-drag-region />
        <Show when={!p.compact && a.session()}>
          <button class="ghost-txt" onClick={() => setNewThread(!newThread())}><CIcon name="thread" size={13} />Nuevo hilo</button>
          <button class="ghost sm" classList={{ active: ctx() }} title="Contexto de la sesión" onClick={() => setCtx(!ctx())}><CIcon name="lens" size={14} /></button>
        </Show>
      </header>
      <Show when={newThread()}>
        <form class="thread-form" onSubmit={e => {
          e.preventDefault(); const f = e.currentTarget.elements as any; const t = f.tt.value.trim(); if (!t) return;
          const id = a.createThread(t, f.ta.value); setNewThread(false); if (f.go.checked) a.openSession(id);
        }}>
          <CIcon name="thread" size={14} />
          <input name="tt" id="thread-title" placeholder="Qué debe hacer el hilo" autofocus />
          <select name="ta" id="thread-agent"><For each={a.w.agents}>{g => <option selected={g.name === 'Rahul'}>{g.name}</option>}</For></select>
          <label class="chk-inline"><input type="checkbox" name="go" id="thread-go" />Entrar</label>
          <button class="btn solid sm" type="submit">Delegar</button>
          <button class="btn quiet sm" type="button" onClick={() => setNewThread(false)}>Cancelar</button>
        </form>
      </Show>
      <div class="ws-main">
        <div class="reading">
          <div class="scroll" ref={scroller} onScroll={() => { measure(); if (a.real && a.sessionId()) appActions.setScrollPosition(a.sessionId()!, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40 ? -1 : scroller.scrollTop); }}>
            <div class="column">
              <Show when={a.session()} fallback={<div class="empty-state"><p class="serif">Ninguna conversación abierta</p><span>{a.project() ? `Escribe abajo para empezar una en ${a.project()!.name}, o elige una de la izquierda.` : 'Elige o crea un proyecto en la columna izquierda.'}</span></div>}>
                <div class="session-head">
                  <h1>{a.session()!.title}</h1>
                  <p>{a.project()?.name} · {a.messages().length} mensajes<Show when={a.children(a.sessionId()!).length}> · {a.children(a.sessionId()!).length} hilos</Show></p>
                </div>
              </Show>
              <Show when={a.session() && !a.messages().length && !a.streams[a.sessionId()!]}>
                <div class="empty-state"><p class="serif">Conversación en blanco</p><span>Escribe, suelta archivos o llama a un agente con @.</span></div>
              </Show>
              <For each={a.messages()}>{m => <MessageView m={m} onPermission={(x, sc) => a.respond(m.id, x, sc)} sessionScope={a.real} onBrain={brain} thread={m.thread ? a.w.sessions.find(t => t.id === m.thread!.id) : undefined} onThread={id => a.openSession(id)} />}</For>
              <Show when={a.streams[a.sessionId()!]}>{s => <MessageView m={s()} streaming onPermission={() => {}} />}</Show>
            </div>
          </div>
          <Show when={a.messages().length > 3}><Navigator messages={a.messages()} visible={visible()} onJump={jump} /></Show>
        </div>
        <Show when={ctx() && !p.compact}><Context app={a} /></Show>
      </div>
      <div class="dock"><Composer app={a} compact={p.compact} /></div>
    </section>
  );
}
