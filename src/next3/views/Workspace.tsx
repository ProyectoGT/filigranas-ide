// Workspace: el espacio persistente. Nunca se desmonta; cuando se abre una herramienta
// se estrecha a columna y los agentes siguen trabajando.
import { For, Match, Show, Switch, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import type { App } from '../store';
import type { Message } from '../types';
import type { ChatNode, ChatPane, ChatSplit } from '../../chatPanels';
import {
  clearSplitSessionIntent,
  consumeSplitSession,
  createChatSplits,
  pendingSplitSession,
  type ChatSplits,
} from '../data/chatSplits';
import '../ui/SplitWorkspace.css';
import { Composer } from '../ui/Composer';
import { SessionBar } from '../ui/SessionBar';
import { MessageView } from '../ui/MessageView';
import { Navigator } from '../ui/Navigator';
import { CIcon } from '../ui/Icon';
import { Mark } from './Sidebar';
import { PERMISSION_KEYS } from '../../permissionKeys';
import { foreignDialogOwnsKeys } from '../../shortcutScope';
import { appActions, appState } from '../../app/store';
import * as cfg from '../data/sessionConfig';
import { buildContextoDemoVista, buildContextoRealVista, type ContextoPmVista } from '../data/contextoReal';
import { buildHilosFlowDomain, resolveNodeNavigation, submitSubthreadSafe } from '../data/hilosFlow';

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
  let scroller: HTMLDivElement | undefined;
  const [visible, setVisible] = createSignal<[number, number]>([0, 0]);
  const [ctx, setCtx] = createSignal(false);
  const [newThread, setNewThread] = createSignal(false);
  const [threadBusy, setThreadBusy] = createSignal(false);
  const [threadErr, setThreadErr] = createSignal<string | null>(null);
  const hilos = createMemo(() =>
    buildHilosFlowDomain({
      projectId: a.projectId(),
      activeSessionId: a.sessionId(),
      sessions: a.w.sessions ?? [],
      tasks: a.w.tasks ?? [],
      artifacts: a.w.artifacts ?? [],
      agents: a.w.agents ?? [],
      real: a.real,
      dev: import.meta.env.DEV,
      sync: a.w.sync,
    }),
  );
  const openHiloSession = (sid: string) => {
    const nav = resolveNodeNavigation({ kind: 'session', id: sid }, hilos());
    if (!nav || nav.kind !== 'session') return;
    void a.openSession(nav.sessionId, nav.projectId);
  };
  // RF-08: paneles de chat sobre sesiones canónicas. En modo split cada panel monta su propia vista
  // interactiva con historial, stream, permisos, saltos a Hilos y compositor atado a su sesión canónica.
  const splits = createChatSplits({
    project: () => a.projectId(),
    sessions: () => (a.w.sessions ?? []).filter(s => s.projectId === a.projectId()).map(s => s.id),
    current: () => a.sessionId() ?? null,
  });
  const syncApp = () => { const sid = splits.active().session; if (sid && sid !== a.sessionId()) void a.openSession(sid, a.projectId()); };
  createEffect(on(() => [a.projectId(), a.sessionId()] as const, ([, sid]) => splits.follow(sid ?? null)));
  createEffect(on(() => a.projectId(), (pid, prev) => {
    if (prev && prev !== pid) clearSplitSessionIntent();
  }));
  createEffect(() => {
    const pid = a.projectId();
    const intent = pendingSplitSession();
    if (!intent) return;
    if (intent.projectId !== pid || hilos().stale) {
      clearSplitSessionIntent();
      return;
    }
    const consumed = consumeSplitSession(pid);
    if (!consumed) return;
    const res = splits.openInSplit(consumed.sessionId, consumed.direction);
    if (!res.ok) {
      if (res.reason === 'max_panes') {
        a.toast({
          tone: 'warn',
          title: 'Límite de 6 paneles alcanzado',
          detail: 'Cierra un panel antes de abrir otra conversación en split.',
        });
      }
      return;
    }
    syncApp();
  });
  const paneOps = {
    focus: (key: string) => { splits.focus(key); syncApp(); },
    assign: (key: string, sid: string) => { splits.assign(key, sid); syncApp(); },
    split: (key: string, dir: 'row' | 'column') => { splits.split(key, dir); syncApp(); },
    // Cerrar un panel solo quita la vista: la sesión, su historial y su run siguen intactos.
    close: (key: string) => { splits.close(key); syncApp(); },
  };
  const restoreScroll = () => queueMicrotask(() => {
    if (!scroller?.isConnected) return;
    const saved = a.real && a.sessionId() ? appState.scrollBySession[a.sessionId()!] : undefined;
    scroller.scrollTop = saved !== undefined && saved >= 0 ? saved : scroller.scrollHeight;
    measure();
  });
  // Una conversación cargada mientras estaba oculta (Inicio, Ajustes) no pudo desplazarse: se coloca al mostrarse.
  let oculto = true;
  const ro = new ResizeObserver(() => {
    const visibleAhora = !!scroller?.clientHeight;
    // Pegada al final sigue pegada al final aunque el ancho cambie (abrir una herramienta, mover el divisor).
    const alFinal = a.real && a.sessionId() ? (appState.scrollBySession[a.sessionId()!] ?? -1) < 0 : false;
    if (visibleAhora && (oculto || alFinal)) restoreScroll();
    oculto = !visibleAhora;
    measure();
  });
  const bindScroller = (el: HTMLDivElement) => { scroller = el; ro.observe(el); restoreScroll(); };
  const measure = () => {
    if (!scroller) return;
    const els = [...scroller.querySelectorAll<HTMLElement>('.msg[data-id]')];
    const top = scroller.scrollTop, bot = top + scroller.clientHeight;
    let f = -1, l = 0;
    els.forEach((el, i) => { if (el.offsetTop + el.offsetHeight > top && el.offsetTop < bot) { if (f < 0) f = i; l = i; } });
    setVisible([Math.max(f, 0), l]);
  };
  const jump = (id: string) => {
    const el = scroller?.querySelector<HTMLElement>('#msg-' + CSS.escape(id)); if (!el || !scroller) return;
    scroller.scrollTo({ top: el.offsetTop - 60, behavior: 'smooth' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  };
  let shown = '', previos = 0;
  createEffect(on(() => [a.sessionId(), a.messages().length, a.streams[a.sessionId()!]?.text], () => queueMicrotask(() => {
    if (!scroller) return;
    // Si el historial llega después de abrir la conversación, también se empieza por el final.
    const near = !previos || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 280;
    previos = a.messages().length;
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
        if (!pend || foreignDialogOwnsKeys(e.target, scroller ?? null)) return;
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
    onCleanup(() => { removeEventListener('keydown', key); ro.disconnect(); });
  });

  if (import.meta.env.DEV) (window as any).__fil = a;
  // Nombres reales de proveedor, modelo y razonamiento para el panel de contexto (patches.ts).
  (window as any).__mp = {
    prov: (s: { agent: string }) => cfg.engineLabel(s.agent),
    model: (s: { id: string; agent: string }) => cfg.modelLabel(s.id, s.agent),
    effort: (s: { id: string }) => cfg.effortOf(s.id),
  };
  const brain = (id: string) => a.abrirNotaEnBrain(id);

  const reading = () => (
        <div class="reading" classList={{ 'cs-host': !splits.multi() }}>
          <Show when={!splits.multi()}><SplitTools ops={paneOps} paneKey={splits.active().key} /></Show>
          <Show when={a.real && !splits.multi()}><div class="cs-head"><SessionBar app={a} compact={p.compact} top /></div></Show>
          <div class="scroll" ref={bindScroller} onScroll={() => { measure(); if (a.real && a.sessionId() && scroller) appActions.setScrollPosition(a.sessionId()!, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40 ? -1 : scroller.scrollTop); }}>
            <div class="column">
              <Show when={a.session()} fallback={<div class="empty-state"><p class="serif">Ninguna conversación abierta</p><span>{a.project() ? `Escribe abajo para empezar una en ${a.project()!.name}, o elige una de la izquierda.` : 'Elige o crea un proyecto en la columna izquierda.'}</span></div>}>
                <div class="session-head">
                  <Show when={hilos().activeTree.length > 1}>
                    <div class="chips" data-hilos-strip="true" style={{ 'margin-top': '8px' }}>
                      <For each={hilos().activeTree}>{node => (
                        <button
                          class="chip-soft"
                          classList={{ on: a.sessionId() === node.id }}
                          data-hilo-chip={node.id}
                          data-depth={node.depth}
                          onClick={() => openHiloSession(node.id)}
                        >
                          {node.session.title}
                        </button>
                      )}</For>
                      <button class="chip-soft" data-open-flow="true" onClick={() => a.openTool('flow')}>Flujo</button>
                    </div>
                  </Show>
                </div>
              </Show>
              <Show when={a.session() && !a.messages().length && !a.streams[a.sessionId()!]}>
                <div class="empty-state blank"><p class="serif">¿Qué hacemos?</p><span>Escribe, suelta archivos o llama a un agente con @. El título sale solo del primer mensaje.</span></div>
              </Show>
              <For each={a.messages()}>{m => <MessageView m={m} onPermission={(x, sc) => a.respond(m.id, x, sc)} sessionScope={a.real} onBrain={brain} thread={m.thread ? a.w.sessions.find(t => t.id === m.thread!.id) : undefined} onThread={id => a.openSession(id)} />}</For>
              <Show when={a.streams[a.sessionId()!]}>{s => <MessageView m={s()} streaming onPermission={() => {}} />}</Show>
              {/* El compositor continúa la conversación: va tras el último mensaje y solo se queda abajo cuando el texto no cabe. */}
              <Show when={!splits.multi()}><div class="dock"><Composer app={a} compact={p.compact} bar={false} /></div></Show>
            </div>
          </div>
          <Show when={a.messages().length > 3}><Navigator messages={a.messages()} visible={visible()} onJump={jump} /></Show>
        </div>
  );

  return (
    <section class="ws" classList={{ compact: p.compact }} style={{ 'view-transition-name': 'workspace' }}>
      <header class="ws-head" data-tauri-drag-region>
        <div class="crumbs" data-tauri-drag-region>
          <For each={hilos().ancestorsOf(a.sessionId())}>{anc => <>
            <button class="crumb-back" data-hilo-crumb={anc.id} onClick={() => openHiloSession(anc.id)} title="Volver a la sesión superior"><CIcon name="thread" size={13} />{anc.title}</button>
            <span class="crumb-sep">›</span>
          </>}</For>
          <Show when={!p.compact && !hilos().ancestorsOf(a.sessionId()).length}><span class="crumb-proj" data-tauri-drag-region>{a.project()?.name}</span></Show>
          <span class="crumb-cur" data-tauri-drag-region>{a.session()?.title}</span>
          <Show when={a.session()}>{s => <span class="crumb-agent"><Mark state={s().state} />{s().agent}<Show when={!p.compact}><em>{s().model}</em></Show></span>}</Show>
        </div>
        <span class="grow" data-tauri-drag-region />
        <Show when={!p.compact && a.session()}>
          <button class="ghost-txt" onClick={() => { setThreadErr(null); setNewThread(!newThread()); }}><CIcon name="thread" size={13} />Nuevo hilo</button>
          <button class="ghost sm" classList={{ active: ctx() }} title="Contexto de la sesión" onClick={() => setCtx(!ctx())}><CIcon name="lens" size={14} /></button>
        </Show>
      </header>
      <Show when={newThread()}>
        <form class="thread-form" onSubmit={async e => {
          e.preventDefault();
          if (threadBusy()) return;
          const f = e.currentTarget.elements as any;
          const t = String(f.tt.value ?? '').trim();
          if (!t) return;
          const existing = new Set(hilos().sessions.map(s => s.id));
          setThreadBusy(true);
          setThreadErr(null);
          try {
            const res = await submitSubthreadSafe({
              real: a.real,
              title: t,
              agent: f.ta.value,
              openAfter: !!f.go.checked,
              existingSessionIds: existing,
              delegateThread: (title, agent) => a.delegateThread(title, agent),
              createThread: (title, agent) => a.createThread(title, agent),
              openSession: sid => a.openSession(sid, a.projectId()),
              getSessions: () => a.w.sessions ?? [],
              projectId: a.projectId(),
            });
            if (!res.ok) {
              setThreadErr('No se pudo crear el subhilo; no se envió ningún mensaje.');
              return;
            }
            setNewThread(false);
          } finally {
            setThreadBusy(false);
          }
        }}>
          <CIcon name="thread" size={14} />
          <input name="tt" id="thread-title" placeholder="Qué debe hacer el hilo" autofocus />
          <select name="ta" id="thread-agent"><For each={a.w.agents}>{g => <option selected={g.name === 'Programador'}>{g.name}</option>}</For></select>
          <label class="chk-inline"><input type="checkbox" name="go" id="thread-go" />Entrar</label>
          <button class="btn solid sm" type="submit" disabled={threadBusy()}>Delegar</button>
          <button class="btn quiet sm" type="button" onClick={() => { setThreadErr(null); setNewThread(false); }}>Cancelar</button>
          <Show when={threadErr()}><span class="bad" data-thread-error="true" role="alert">{threadErr()}</span></Show>
        </form>
      </Show>
      <div class="ws-main">
        <Show when={splits.multi()} fallback={reading()}>
          <SplitView app={a} splits={splits} ops={paneOps} onBrain={brain} onOpenHilo={openHiloSession} />
        </Show>
        <Show when={ctx() && !p.compact}><Context app={a} /></Show>
      </div>
    </section>
  );
}

type PaneOps = {
  focus: (key: string) => void;
  assign: (key: string, sid: string) => void;
  split: (key: string, dir: 'row' | 'column') => void;
  close: (key: string) => void;
};

/** Controles discretos de un panel: dividir lado a lado, dividir arriba y abajo y, con varios, cerrar. */
function SplitTools(p: { ops: PaneOps; paneKey: string; closable?: boolean }) {
  return (
    <div class="cs-tools" data-pane-tools={p.paneKey}>
      <button class="cs-btn" data-split="row" title="Dividir lado a lado" aria-label="Dividir lado a lado" onClick={e => { e.stopPropagation(); p.ops.split(p.paneKey, 'row'); }}><i class="cs-ico cs-ico-row" /></button>
      <button class="cs-btn" data-split="column" title="Dividir arriba y abajo" aria-label="Dividir arriba y abajo" onClick={e => { e.stopPropagation(); p.ops.split(p.paneKey, 'column'); }}><i class="cs-ico cs-ico-column" /></button>
      <Show when={p.closable}><button class="cs-btn" data-close-pane title="Cerrar panel (el agente sigue)" aria-label="Cerrar panel" onClick={e => { e.stopPropagation(); p.ops.close(p.paneKey); }}><span aria-hidden="true">×</span></button></Show>
    </div>
  );
}

function SplitView(p: { app: App; splits: ChatSplits; ops: PaneOps; onBrain: (id: string) => void; onOpenHilo: (sid: string) => void }) {
  // Nodos por clave: redimensionar o enfocar no vuelve a montar las conversaciones.
  const nodes = createMemo(() => {
    const m = new Map<string, ChatNode>();
    const walk = (n: ChatNode) => { m.set(n.key, n); if (n.kind === 'split') { walk(n.first); walk(n.second); } };
    walk(p.splits.layout().root);
    return m;
  });
  const rootKey = createMemo(() => p.splits.layout().root.key);
  const sessions = () => (p.app.w.sessions ?? []).filter(s => s.projectId === p.app.projectId());

  function NodeView(q: { k: string }) {
    const kind = createMemo(() => nodes().get(q.k)?.kind);
    return (
      <Switch>
        <Match when={kind() === 'split'}><SplitBox k={q.k} /></Match>
        <Match when={kind() === 'chat'}><PaneBox k={q.k} /></Match>
      </Switch>
    );
  }

  function SplitBox(q: { k: string }) {
    const node = () => nodes().get(q.k) as ChatSplit | undefined;
    const first = createMemo(() => node()?.first.key);
    const second = createMemo(() => node()?.second.key);
    let box!: HTMLDivElement;
    const ratioAt = (x: number, y: number) => {
      const r = box.getBoundingClientRect();
      return node()?.direction === 'row' ? ((x - r.left) / r.width) * 100 : ((y - r.top) / r.height) * 100;
    };
    const drag = (e: PointerEvent) => {
      e.preventDefault();
      const move = (ev: PointerEvent) => p.splits.resize(q.k, ratioAt(ev.clientX, ev.clientY), false);
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); box.classList.remove('cs-dragging'); p.splits.persist(); };
      box.classList.add('cs-dragging');
      addEventListener('pointermove', move); addEventListener('pointerup', up);
    };
    const key = (e: KeyboardEvent) => {
      const row = node()?.direction === 'row';
      const d = (row ? { ArrowLeft: -5, ArrowRight: 5 } : { ArrowUp: -5, ArrowDown: 5 } as Record<string, number>)[e.key as 'ArrowLeft'];
      if (!d) return;
      e.preventDefault(); p.splits.resize(q.k, (node()?.ratio ?? 50) + d);
    };
    return (
      <div ref={box} class="cs-node cs-split" data-split-key={q.k} data-dir={node()?.direction} style={{ '--cs-r': `${node()?.ratio ?? 50}%` }}>
        <Show keyed when={first()}>{k => <NodeView k={k} />}</Show>
        <div class="cs-gutter" role="separator" tabindex="0" aria-orientation={node()?.direction === 'row' ? 'vertical' : 'horizontal'}
          aria-valuenow={node()?.ratio} aria-valuemin={20} aria-valuemax={80} aria-label="Redimensionar paneles" onPointerDown={drag} onKeyDown={key} />
        <Show keyed when={second()}>{k => <NodeView k={k} />}</Show>
      </div>
    );
  }

  function PaneBox(q: { k: string }) {
    const pane = () => nodes().get(q.k) as ChatPane | undefined;
    const active = createMemo(() => p.splits.layout().active === q.k);
    const sid = createMemo(() => pane()?.session ?? null);
    const title = () => sessions().find(s => s.id === sid())?.title ?? 'Sin conversación';
    return (
      <div class="cs-node cs-pane" classList={{ active: active() }} data-pane={q.k} data-session={sid() ?? ''}
        onPointerDown={() => { if (!active()) p.ops.focus(q.k); }}>
        <div class="cs-bar">
          <Show when={p.app.real && sid()}><SessionBar app={p.app} sessionId={sid()} compact top /></Show>
          <select class="cs-pick" aria-label="Conversación del panel" title={title()} value={sid() ?? ''}
            onChange={e => { const v = e.currentTarget.value; if (v) p.ops.assign(q.k, v); }}>
            <Show when={!sid()}><option value="">Elige una conversación</option></Show>
            <For each={sessions()}>{s => <option value={s.id} selected={s.id === sid()}>{s.parentId ? '↳ ' : ''}{s.title}</option>}</For>
          </select>
          <span class="grow" />
          <SplitTools ops={p.ops} paneKey={q.k} closable />
        </div>
        <Show keyed when={sid()} fallback={<div class="reading cs-empty"><p>Elige una conversación para este panel.</p></div>}>
          {s => <PaneChat app={p.app} sid={s} onBrain={p.onBrain} onOpenHilo={p.onOpenHilo} />}
        </Show>
      </div>
    );
  }

  return <div class="cs-root" data-panes={p.splits.panes().length}><Show keyed when={rootKey()}>{k => <NodeView k={k} />}</Show></div>;
}

/** Vista interactiva de una sesión canónica en split: historial, stream, permisos, Hilos y compositor propio. */
function PaneChat(p: { app: App; sid: string; onBrain: (id: string) => void; onOpenHilo: (sid: string) => void }) {
  const a = p.app;
  let box: HTMLDivElement | undefined;
  const [loaded, setLoaded] = createSignal<Message[] | null>(null);
  const list = () => a.msgs[p.sid] ?? loaded() ?? [];
  const session = () => a.w.sessions.find(s => s.id === p.sid);
  const children = () => a.children(p.sid);
  onMount(() => {
    if (!a.msgs[p.sid]) void a.api.messages(p.sid).then(setLoaded, () => setLoaded([]));
    queueMicrotask(() => {
      if (!box?.isConnected) return;
      const saved = a.real ? appState.scrollBySession[p.sid] : undefined;
      box.scrollTop = saved !== undefined && saved >= 0 ? saved : box.scrollHeight;
    });
  });
  createEffect(on(() => [list().length, a.streams[p.sid]?.text], () => queueMicrotask(() => {
    if (!box) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 280;
    if (near) box.scrollTop = box.scrollHeight;
  })));
  return (
    <div class="cs-chat" data-pane-session={p.sid}>
      <div class="reading cs-pane-reading">
        <div class="scroll" ref={box} onScroll={() => { if (a.real && box) appActions.setScrollPosition(p.sid, box.scrollHeight - box.scrollTop - box.clientHeight < 40 ? -1 : box.scrollTop); }}>
          <div class="column">
            <Show when={session()}>{s => (
              <div class="session-head cs-pane-head">
                <h1>{s().title}</h1>
                <p>{a.project()?.name} · {list().length} mensajes<Show when={children().length}> · {children().length} hilos</Show></p>
                <Show when={children().length}>
                  <div class="chips" data-hilos-strip="true" style={{ 'margin-top': '6px' }}>
                    <For each={children()}>{ch => (
                      <button class="chip-soft" data-hilo-chip={ch.id} onClick={() => p.onOpenHilo(ch.id)}>
                        Hilo: {ch.title}
                      </button>
                    )}</For>
                  </div>
                </Show>
              </div>
            )}</Show>
            <Show when={!list().length && !a.streams[p.sid]}>
              <div class="empty-state"><span>Conversación en blanco</span></div>
            </Show>
            <For each={list()}>{m => <MessageView m={m} onPermission={(x, sc) => a.respond(m.id, x, sc)} sessionScope={a.real} onBrain={p.onBrain} thread={m.thread ? a.w.sessions.find(t => t.id === m.thread!.id) : undefined} onThread={id => p.onOpenHilo(id)} />}</For>
            <Show when={a.streams[p.sid]}>{s => <MessageView m={s()} streaming onPermission={() => {}} />}</Show>
          </div>
        </div>
      </div>
      <div class="cs-dock">
        <Composer app={a} sessionId={p.sid} compact bar={false} />
      </div>
    </div>
  );
}
