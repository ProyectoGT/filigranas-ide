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
import { MessageView, PeticionPermiso } from '../ui/MessageView';
import { Navigator } from '../ui/Navigator';
import { Icon } from '../ui/Icon';
import { Glyph } from '../ui/Glyph';
import { Mas } from '../ui/Menu';
import { Contexto } from './Contexto';
import { PERMISSION_KEYS } from '../../permissionKeys';
import { foreignDialogOwnsKeys } from '../../shortcutScope';
import { appActions, appState } from '../../app/store';
import { accionesSesion, alternancias, hiloPedido, renombrando, setContextoAbierto, setHiloPedido, setRenombrando } from '../data/accionesSesion';
import { buildHilosFlowDomain, resolveNodeNavigation } from '../data/hilosFlow';

/** La petición que responden los botones y ⌘Y/⌘N, junto a la escritura de su conversación. */
function PermisoPendiente(p: { app: App; mensajes: Message[] }) {
  const pendientes = createMemo(() => p.mensajes.filter(m => m.permission?.status === 'pending'));
  return (
    <Show when={pendientes().at(-1)}>{m => (
      <PeticionPermiso permiso={m().permission!} quedan={pendientes().length} sesion={p.app.real} responder={(ok, alcance) => void p.app.respond(m().id, ok, alcance)} />
    )}</Show>
  );
}

/** En marcha sin texto todavía, o parada en un permiso: la filigrana del proyecto se teje. */
function Trabajando(p: { app: App; sid: string | null | undefined; mensajes: Message[] }) {
  const a = p.app;
  const espera = () => p.mensajes.some(m => m.permission?.status === 'pending');
  const viva = () => {
    const sid = p.sid;
    if (!sid || a.streams[sid]) return false;
    return a.real ? !!appState.streamingBySession[sid] : a.w.sessions.find(s => s.id === sid)?.state === 'running';
  };
  return (
    <Show when={viva() && !espera()}>
      <p class="trab" role="status"><Glyph seed={a.project()?.seed ?? 7} hue={a.project()?.hue ?? 255} rings={6} class="mini-g" teje /><span class="mv-sr">En marcha</span></p>
    </Show>
  );
}

export function Workspace(p: { app: App; compact: boolean }) {
  const a = p.app;
  let scroller: HTMLDivElement | undefined;
  const [visible, setVisible] = createSignal<[number, number]>([0, 0]);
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
    if (consumed.otraVista) {
      // «Dividir» desde un menú: parte el panel activo aunque la sesión ya se vea en otro.
      const antes = splits.panes().length;
      splits.split(splits.active().key, consumed.direction ?? 'row');
      if (splits.panes().length > antes) { splits.assign(splits.active().key, consumed.sessionId); syncApp(); return; }
    }
    const res = consumed.otraVista ? { ok: false as const, reason: 'max_panes' as const } : splits.openInSplit(consumed.sessionId, consumed.direction);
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
  // Columna de contexto: se abre sola si la sesión tiene hilos; lo que elijas a mano manda, por sesión principal.
  const [ctxElegido, setCtxElegido] = createSignal<Record<string, boolean | undefined>>({});
  const [formulario, setFormulario] = createSignal(false);
  const raiz = createMemo(() => (a.parent() ?? a.session())?.id);
  const nHijos = createMemo(() => (raiz() ? a.children(raiz()!).length : 0));
  const elegirCtx = (v: boolean | undefined) => { const r = raiz(); if (r) setCtxElegido(o => ({ ...o, [r]: v })); };
  const ctx = createMemo(() => !!raiz() && !p.compact && (formulario() || (ctxElegido()[raiz()!] ?? (nHijos() > 0 && innerWidth > 1100))));
  createEffect(() => setContextoAbierto(ctx()));
  createEffect(on(raiz, () => setFormulario(false), { defer: true }));
  // Un hilo nuevo vuelve a enseñar la columna que se había cerrado.
  createEffect(on(() => [raiz(), nHijos()] as const, ([r, n], antes) => { if (r && antes?.[0] === r && n > antes[1] && ctxElegido()[r] === false) elegirCtx(undefined); }));
  createEffect(on(alternancias, () => { const abre = !ctx(); setFormulario(false); elegirCtx(abre); }, { defer: true }));
  createEffect(() => { if (hiloPedido() && hiloPedido() === a.sessionId() && !p.compact) { setHiloPedido(null); setFormulario(true); } });
  const filigrana = () => { const x = a.project(); return x ? { seed: x.seed, hue: x.hue } : undefined; };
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
  const brain = (id: string) => a.abrirNotaEnBrain(id);

  const reading = () => (
        <div class="reading" classList={{ 'cs-host': !splits.multi() }}>
          <div class="scroll" ref={bindScroller} onScroll={() => { measure(); if (a.real && a.sessionId() && scroller) appActions.setScrollPosition(a.sessionId()!, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40 ? -1 : scroller.scrollTop); }}>
            <div class="column">
              <Show when={!a.session()}><div class="empty-state"><p>{a.project() ? 'Ninguna conversación abierta' : 'Elige un proyecto'}</p></div></Show>
              <For each={a.messages()}>{m => <MessageView m={m} onPermission={(x, sc) => a.respond(m.id, x, sc)} sessionScope={a.real} permisoFuera filigrana={filigrana()} onBrain={brain} thread={m.thread ? a.w.sessions.find(t => t.id === m.thread!.id) : undefined} onThread={id => a.openSession(id)} />}</For>
              <Show when={a.streams[a.sessionId()!]}>{s => <MessageView m={s()} streaming filigrana={filigrana()} onPermission={() => {}} />}</Show>
              <Trabajando app={a} sid={a.sessionId()} mensajes={a.messages()} />
              {/* El compositor continúa la conversación: va tras el último mensaje y solo se queda abajo cuando el texto no cabe. */}
              <Show when={!splits.multi()}><div class="dock"><PermisoPendiente app={a} mensajes={a.messages()} /><Composer app={a} compact={p.compact} bar={false} /></div></Show>
            </div>
          </div>
          <Show when={a.messages().length > 3}><Navigator messages={a.messages()} visible={visible()} onJump={jump} /></Show>
        </div>
  );

  return (
    <section class="ws" classList={{ compact: p.compact }} style={{ 'view-transition-name': 'workspace' }}>
      <header class="ws-head" data-tauri-drag-region>
        <div class="crumbs" data-tauri-drag-region>
          <Show when={!p.compact && !hilos().ancestorsOf(a.sessionId()).length}><span class="crumb-proj" data-tauri-drag-region>{a.project()?.name}</span></Show>
          <For each={hilos().ancestorsOf(a.sessionId())}>{anc => <button class="crumb-back" data-hilo-crumb={anc.id} data-n="Volver a la sesión principal" onClick={() => openHiloSession(anc.id)}>{anc.title}</button>}</For>
          <Show when={renombrando()?.en === 'cabecera' && renombrando()?.sid === a.sessionId()} fallback={
            <span class="crumb-cur" data-tauri-drag-region onDblClick={() => a.sessionId() && setRenombrando({ sid: a.sessionId()!, en: 'cabecera' })}>{a.session()?.title}</span>}>
            <form onSubmit={e => { e.preventDefault(); void a.renameSession(a.sessionId()!, (e.currentTarget.elements.namedItem('rn') as HTMLInputElement).value); setRenombrando(null); }}>
              <input class="crumb-in" name="rn" aria-label="Nombre de la sesión" value={a.session()?.title ?? ''} ref={el => queueMicrotask(() => { el.focus(); el.select(); })} onBlur={() => setRenombrando(null)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setRenombrando(null); } }} />
            </form>
          </Show>
        </div>
        <Show when={a.real && !splits.multi()}><SessionBar app={a} compact={p.compact} top /></Show>
      </header>
      <div class="ws-main">
        <Show when={splits.multi()} fallback={reading()}>
          <SplitView app={a} splits={splits} ops={paneOps} onBrain={brain} onOpenHilo={openHiloSession} />
        </Show>
        <Show when={ctx()}><Contexto app={a} formulario={formulario()} setFormulario={setFormulario} cerrar={() => { setFormulario(false); elegirCtx(false); }} /></Show>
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
      return (
      <div class="cs-node cs-pane" classList={{ active: active() }} data-pane={q.k} data-session={sid() ?? ''}
        onPointerDown={() => { if (!active()) p.ops.focus(q.k); }}>
        <div class="cs-bar">
          <select class="cs-pick" aria-label="Conversación del panel" data-n="Cambiar de conversación" value={sid() ?? ''}
            onChange={e => { const v = e.currentTarget.value; if (v) p.ops.assign(q.k, v); }}>
            <Show when={!sid()}><option value="">Elige una conversación</option></Show>
            <For each={sessions()}>{s => <option value={s.id} selected={s.id === sid()}>{s.parentId ? '↳ ' : ''}{s.title}</option>}</For>
          </select>
          <Show when={p.app.real && sid()}><SessionBar app={p.app} sessionId={sid()} compact top /></Show>
          <span class="grow" />
          <Mas clave="panel" acciones={() => { const s = sessions().find(x => x.id === sid()); const partir = (dir: 'row' | 'column') => p.ops.split(q.k, dir);
            return s ? accionesSesion(p.app, s, 'cabecera', partir) : []; }} />
          <button class="ib" data-close-pane data-n="Cerrar panel" aria-label="Cerrar panel" onClick={e => { e.stopPropagation(); p.ops.close(q.k); }}><Icon name="close" size={16} /></button>
        </div>
        <Show keyed when={sid()} fallback={<div class="reading cs-empty"></div>}>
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
  const filigrana = () => { const x = a.project(); return x ? { seed: x.seed, hue: x.hue } : undefined; };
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
            <For each={list()}>{m => <MessageView m={m} onPermission={(x, sc) => a.respond(m.id, x, sc)} sessionScope={a.real} permisoFuera onBrain={p.onBrain} thread={m.thread ? a.w.sessions.find(t => t.id === m.thread!.id) : undefined} onThread={id => p.onOpenHilo(id)} />}</For>
            <Show when={a.streams[p.sid]}>{s => <MessageView m={s()} streaming filigrana={filigrana()} onPermission={() => {}} />}</Show>
            <Trabajando app={a} sid={p.sid} mensajes={list()} />
          </div>
        </div>
      </div>
      <div class="cs-dock">
        <PermisoPendiente app={a} mensajes={list()} />
        <Composer app={a} sessionId={p.sid} compact bar={false} />
      </div>
    </div>
  );
}
