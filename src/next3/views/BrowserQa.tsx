// Browser QA real (H4): sesión con lease (qaPolicy), ejecución en el runtime aislado de
// Chromium (browserQa), consola y árbol de accesibilidad del runtime, y el guante propio
// (qaCursor) sobre la vista en las coordenadas que observa el runtime.
// Contratos H4 sin cambios: las mutaciones piden su concesión (qa_mutation_grant) antes de ejecutarse.
import { sinMovimiento } from '../data/movimiento';
import { For, Show, createEffect, createSignal, onCleanup, untrack } from 'solid-js';
import { browserQa, qaPolicy, type QaRuntimeCommand, type QaSession } from '../../ipc';
import { appState } from '../../app/store';
import { controlActions, liveQaGrants, matchingQaGrant } from '../../app/control/controlStore';
import { canGrantPublicQa, QA_ACTOR, qaMutationBinding, qaMutationCommand } from '../../app/control/controlLogic';
import { QA_MUTATING, qaTarget } from '../data/pure';
import { cursorPositionForTarget, resolveQaCursorSpec, type QaCursorState } from '../../qaCursor';
import type { App } from '../store';

/** Viewport del runtime de Chromium (qa_runtime): las coordenadas observadas vienen en este espacio. */
export const QA_VIEWPORT = { w: 1100, h: 760 };
const ACTOR = QA_ACTOR;
const KINDS: [QaRuntimeCommand['kind'], string, 'sel' | 'val' | 'url' | 'none' | 'key' | 'xy' | 'to'][] = [
  ['navigate', 'Ir a', 'url'], ['click', 'Clic', 'sel'], ['fill', 'Escribir', 'val'], ['select', 'Elegir', 'val'], ['key', 'Tecla', 'key'],
  ['assertText', 'Comprobar texto', 'val'], ['waitText', 'Esperar texto', 'val'], ['inspect', 'Inspeccionar', 'sel'], ['drag', 'Arrastrar', 'to'],
  ['scroll', 'Desplazar', 'xy'], ['capture', 'Captura', 'none'], ['back', 'Atrás', 'none'], ['forward', 'Adelante', 'none'],
];
const MUTATING = QA_MUTATING;

export type QaCapture = { runId: string; sha: string; bytes: number; seq: number };
export type QaStep = { seq: number; kind: string; label: string; status: 'ok' | 'running' | 'failed'; detail: string };

/** `target` es la URL completa que se prueba; el origen de ese destino es lo único que entra en la allowlist. */
export function createQa(a: App, target: () => string) {
  const [session, setSession] = createSignal<QaSession | null>(null);
  const [run, setRun] = createSignal<{ runId: string; headSha: string; sequence: number; project: string; url: string } | null>(null);
  const [capture, setCapture] = createSignal<QaCapture | null>(null);
  const [steps, setSteps] = createSignal<QaStep[]>([]);
  const [logs, setLogs] = createSignal<{ kind: string; level?: string; cancelled?: boolean; type?: string }[]>([]);
  const [dom, setDom] = createSignal<{ role?: string; name?: string }[]>([]);
  const [cursor, setCursor] = createSignal<{ x: number; y: number; state: QaCursorState }>({ x: 0, y: 0, state: 'hidden' });
  const [working, setBusy] = createSignal(false);
  const [finishing, setFinishing] = createSignal(false);
  const busy = () => working() || finishing();
  const fail = (e: unknown) => a.toast({ tone: 'bad', title: 'Browser QA', detail: String(e) });

  let epoch = 0;
  let openToken = 0;
  let disposed = false;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;
  let seenProject = appState.activeProject;
  let publishedId: number | undefined;
  let openUrl = '';

  const clearClickTimer = () => {
    if (clickTimer !== undefined) {
      clearTimeout(clickTimer);
      clickTimer = undefined;
    }
  };
  const isActiveEpoch = (opEpoch: number, project: string) =>
    !disposed && epoch === opEpoch && appState.activeProject === project;
  const isActiveRun = (opEpoch: number, runId: string, project: string) =>
    isActiveEpoch(opEpoch, project) && run()?.runId === runId;

  createEffect(() => {
    const next = appState.activeProject;
    if (next !== seenProject) {
      seenProject = next;
      epoch += 1;
      openToken += 1;
      clearClickTimer();
      setBusy(false);
    }
  });

  createEffect(() => {
    const s = session(), r = run();
    const next = s && s.status !== 'stopped' ? s : null;
    if (next || publishedId !== undefined) {
      untrack(() => controlActions.noteQa(next ? {
        session: next, url: r?.url ?? openUrl, step: r?.sequence ?? 0, control, stopConfirmed,
      } : null, publishedId));
    }
    publishedId = next?.id;
  });

  async function open() {
    if (busy()) return;
    const project = appState.activeProject;
    const t = qaTarget(target());
    if (!project || !t) {
      a.toast({ tone: 'warn', title: 'Elige una URL local', detail: 'QA solo actúa sobre un origen autorizado.' });
      return;
    }
    const prevRun = run();
    const previous = session();
    openUrl = t.url;
    const opEpoch = ++epoch;
    const myOpen = ++openToken;
    clearClickTimer();
    setBusy(true);
    if (prevRun) {
      setRun(null);
      setCapture(null);
      void browserQa.stop(prevRun.runId).catch(() => {});
    }
    let openedSession: QaSession | null = null;
    let startedRunId: string | null = null;
    try {
      if (previous && (previous.project !== project || previous.pageKey !== t.pageKey || previous.allowlist[0] !== t.origin)) {
        await qaPolicy.control(previous.id, 'stop');
        if (!isActiveEpoch(opEpoch, project)) return;
        setSession(null);
      }
      let s = await qaPolicy.openSession(project, 'filigranas', t.pageKey, [t.origin]);
      openedSession = s;
      if (!isActiveEpoch(opEpoch, project)) {
        void qaPolicy.control(s.id, 'stop').catch(() => {});
        return;
      }
      if (s.status !== 'running') {
        s = await qaPolicy.control(s.id, 'resume');
        openedSession = s;
        if (!isActiveEpoch(opEpoch, project)) {
          void qaPolicy.control(s.id, 'stop').catch(() => {});
          return;
        }
      }
      if (canGrantPublicQa(s) && !liveQaGrants(Date.now(), s).some(grant => !grant.mutation)) {
        setSession(s);
        controlActions.open('qa', project);
        return;
      }
      const started = await browserQa.start(s.id, ACTOR, `ui-${crypto.randomUUID()}`);
      startedRunId = started.runId;
      if (!isActiveEpoch(opEpoch, project)) {
        void browserQa.stop(started.runId).catch(() => {});
        void qaPolicy.control(s.id, 'stop').catch(() => {});
        return;
      }
      setSession(s);
      setRun({ ...started, project, url: t.url });
      setSteps([]);
      setLogs([]);
      setDom([]);
      setCapture(null);
      setCursor({ x: 0, y: 0, state: 'idle' });
      await exec({ kind: 'navigate', url: t.url }, false, started.runId);
      if (!isActiveEpoch(opEpoch, project)) {
        if (run()?.runId === started.runId) {
          setRun(null);
          setCapture(null);
          setSteps([]);
          setLogs([]);
          setDom([]);
          setCursor({ x: 0, y: 0, state: 'hidden' });
        }
        if (session()?.id === s.id) setSession(null);
        void browserQa.stop(started.runId).catch(() => {});
        void qaPolicy.control(s.id, 'stop').catch(() => {});
      }
    } catch (e) {
      if (!isActiveEpoch(opEpoch, project)) {
        if (startedRunId) void browserQa.stop(startedRunId).catch(() => {});
        if (openedSession) void qaPolicy.control(openedSession.id, 'stop').catch(() => {});
      } else {
        if (openedSession && !session()) setSession(openedSession);
        fail(e);
      }
    } finally {
      if (openToken === myOpen) setBusy(false);
    }
  }
  function stopConfirmed() {
    const current = session();
    if (!current) return;
    epoch += 1;
    openToken += 1;
    clearClickTimer();
    setRun(null);
    setCapture(null);
    setCursor({ x: 0, y: 0, state: 'hidden' });
    setBusy(false);
    setSession({ ...current, status: 'stopped', leaseHolder: 'none' });
  }

  async function control(action: 'take_control' | 'pause' | 'resume' | 'stop') {
    const s = session();
    if (!s || s.project !== appState.activeProject || busy()) return;
    const r = run();
    const opEpoch = ++epoch;
    clearClickTimer();
    setBusy(true);
    try {
      const next = await qaPolicy.control(s.id, action);
      if (!isActiveEpoch(opEpoch, s.project) || session()?.id !== s.id) return;
      setSession(next);
      setRun(null);
      setCapture(null);
      setCursor(c => ({ ...c, state: action === 'take_control' ? 'user_control' : 'hidden' }));
      if (r) await browserQa.stop(r.runId).catch(() => {});
    } finally {
      if (isActiveEpoch(opEpoch, s.project)) setBusy(false);
    }
    if (action === 'resume' && isActiveEpoch(opEpoch, s.project)) await open();
  }

  const controlFromPanel = (action: Parameters<typeof control>[0]) => control(action).catch(fail);

  async function finish() {
    const r = run(), s = session();
    if (!r || !s || s.project !== appState.activeProject || busy()) return;
    const opEpoch = ++epoch;
    const ownsLease = () => {
      const current = session();
      return !disposed && current?.id === s.id && current.leaseGeneration === s.leaseGeneration
        && current.status !== 'stopped';
    };
    clearClickTimer();
    setFinishing(true);
    setRun(null);
    setCapture(null);
    setCursor({ x: 0, y: 0, state: 'hidden' });
    try {
      const out = await browserQa.finish(r.runId, ACTOR);
      if (!ownsLease()) return;
      const stopped = await qaPolicy.control(s.id, 'stop');
      if (ownsLease()) setSession(stopped);
      if (isActiveEpoch(opEpoch, s.project)) {
        a.toast({ tone: 'ok', title: 'QA finalizado', detail: String((out as any).status ?? 'evidencia registrada') });
      }
    } catch (e) {
      if (isActiveEpoch(opEpoch, s.project)) fail(e);
    } finally {
      setFinishing(false);
    }
  }
  /** Ejecuta un paso. Las mutaciones piden antes la concesión H4 (tu aprobación expresa). */
  async function exec(cmd: QaRuntimeCommand, approved = false, expectedRunId?: string): Promise<boolean> {
    const r = run(), s = session();
    if (!r || !s) return false;
    if (expectedRunId && r.runId !== expectedRunId) return false;
    if (r.project !== appState.activeProject) {
      fail('Este run QA pertenece a otro proyecto: deténlo antes de usarlo aquí.');
      return false;
    }
    const opEpoch = epoch;
    const runId = r.runId;
    const project = r.project;
    let token: string | undefined;
    if (MUTATING.has(cmd.kind)) {
      const grant = matchingQaGrant(s, cmd, r.url);
      if (grant?.mutation) {
        token = grant.mutation.token;
        controlActions.forgetQaGrant(grant);
      } else {
        if (!approved) return false;
        const binding = qaMutationBinding(cmd, r.url);
        const issued = await qaPolicy.grantMutation({
          ...binding,
          project,
          sessionId: s.id,
          actionSummary: `${cmd.kind} ${binding.targetSelector}`,
        }).catch(e => {
          if (isActiveRun(opEpoch, runId, project)) fail(e);
          return null;
        });
        if (!issued || !isActiveRun(opEpoch, runId, project)) return false;
        token = issued.token;
      }
    }
    const currentRun = run();
    if (!currentRun || !isActiveRun(opEpoch, runId, project)) return false;
    const seq = currentRun.sequence + 1;
    const label = KINDS.find(k => k[0] === cmd.kind)?.[1] ?? cmd.kind;
    setSteps(l => [...l, { seq, kind: cmd.kind, label, status: 'running', detail: (cmd as any).selector ?? (cmd as any).url ?? '' }]);
    if ('selector' in cmd) setCursor(c => ({ ...c, state: 'moving' }));
    try {
      const out = await browserQa.command(runId, ACTOR, seq, cmd, token);
      if (!isActiveRun(opEpoch, runId, project)) return false;
      setRun(cur => (cur && cur.runId === runId ? { ...cur, sequence: out.sequence, headSha: out.headSha, url: cmd.kind === 'navigate' ? cmd.url : cur.url } : cur));
      const obs = ((out.result as any)?.observation ?? {}) as any;
      if (typeof obs.x === 'number' && typeof obs.y === 'number') {
        clearClickTimer();
        setCursor({ x: obs.x, y: obs.y, state: MUTATING.has(cmd.kind) ? 'clicking' : 'idle' });
        clickTimer = setTimeout(() => {
          clickTimer = undefined;
          if (!isActiveRun(opEpoch, runId, project)) return;
          setCursor(c => (c.state === 'clicking' ? { ...c, state: 'idle' } : c));
        }, 320);
      }
      if (Array.isArray(obs.logs)) setLogs(l => [...l, ...obs.logs].slice(-200));
      if (Array.isArray(obs.nodes)) setDom(obs.nodes);
      if (obs.artifact) setCapture({ runId, sha: String(obs.sha256), bytes: Number(obs.bytes), seq });
      const detail = obs.artifact ? `captura ${String(obs.sha256).slice(0, 12)} · ${Math.round(obs.bytes / 1024)} KB` : obs.matched ? 'coincide' : obs.url ?? (out.result as any)?.status ?? 'observado';
      setSteps(l => l.map(x => (x.seq === seq ? { ...x, status: 'ok', detail } : x)));
      return true;
    } catch (e) {
      if (!isActiveRun(opEpoch, runId, project)) return false;
      setSteps(l => l.map(x => (x.seq === seq ? { ...x, status: 'failed', detail: String(e) } : x)));
      setRun(r2 => (r2 && r2.runId === runId ? { ...r2, sequence: seq } : r2));
      return false;
    }
  }
  onCleanup(() => {
    disposed = true;
    epoch += 1;
    openToken += 1;
    clearClickTimer();
    const r = run(), s = session();
    if (publishedId !== undefined) controlActions.noteQa(null, publishedId);
    if (s && s.status !== 'stopped') void qaPolicy.control(s.id, 'stop').catch(() => {});
    if (r) void browserQa.stop(r.runId).catch(() => {});
  });
  return { session, run, capture, steps, logs, dom, cursor, busy, open, control: controlFromPanel, finish, exec };
}
export type Qa = ReturnType<typeof createQa>;

/** Guante de QA sobre la vista, con el hotspot exacto en la punta del índice. */
export function QaGlove(p: { qa: Qa; scale: () => number }) {
  const calm = () => sinMovimiento();
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const spec = () => resolveQaCursorSpec(p.qa.cursor().state, { calmMode: calm(), reducedMotion: reduced() });
  const pos = () => cursorPositionForTarget(p.qa.cursor().x * p.scale(), p.qa.cursor().y * p.scale());
  return <Show when={spec().visible}>
    <div class="qa-glove" classList={{ anim: spec().animated, clicking: p.qa.cursor().state === 'clicking' }} aria-hidden="true"
      style={{ left: pos().left + 'px', top: pos().top + 'px', width: spec().sizePx + 'px', height: spec().sizePx + 'px', 'pointer-events': spec().pointerEvents, 'transform-origin': `${spec().hotspotX}px ${spec().hotspotY}px` }}
      innerHTML={spec().svg} />
  </Show>;
}

export function QaPanel(p: { qa: Qa }) {
  const q = p.qa;
  const [kind, setKind] = createSignal<QaRuntimeCommand['kind']>('click');
  const [sel, setSel] = createSignal('');
  const [val, setVal] = createSignal('');
  const [pending, setPending] = createSignal<{ runId: string; project: string; cmd: QaRuntimeCommand } | null>(null);
  const shape = () => KINDS.find(k => k[0] === kind())?.[2] ?? 'none';
  const runCapture = () => {
    const c = q.capture(), r = q.run();
    return c && r && c.runId === r.runId ? c : null;
  };
  const activePending = () => {
    const pnd = pending(), r = q.run();
    return pnd && r && pnd.runId === r.runId && pnd.project === appState.activeProject ? pnd : null;
  };
  createEffect(() => {
    const r = q.run();
    const activeProject = appState.activeProject;
    const pnd = pending();
    if (pnd && (!r || r.runId !== pnd.runId || activeProject !== pnd.project)) {
      setPending(null);
    }
  });
  const build = (): QaRuntimeCommand | null => {
    const k = kind(), s = sel().trim(), v = val();
    switch (shape()) {
      case 'url': return s ? { kind: 'navigate', url: s } : null;
      case 'sel': return k === 'click' ? qaMutationCommand(k, s, v) : s ? { kind: 'inspect', selector: s } : null;
      case 'val': return k === 'fill' || k === 'select'
        ? qaMutationCommand(k, s, v)
        : s ? { kind: k as 'assertText' | 'waitText', selector: s, expected: v } : null;
      case 'to': return qaMutationCommand('drag', s, v);
      case 'key': return v ? { kind: 'key', key: v } : null;
      case 'xy': return { kind: 'scroll', x: Number(s) || 0, y: Number(v) || 0 };
      default: return k === 'capture' ? { kind: 'capture', includeCursor: true } : ({ kind: k } as QaRuntimeCommand);
    }
  };
  const submit = async () => {
    const c = build(), r = q.run();
    if (!c || !r) return;
    if (MUTATING.has(c.kind)) {
      const s = q.session();
      if (s && matchingQaGrant(s, c, r.url)) {
        await q.exec(c, false, r.runId);
        return;
      }
      if (r.project !== appState.activeProject) {
        await q.exec(c, false, r.runId);
        return;
      }
      setPending({ runId: r.runId, project: r.project, cmd: c });
      return;
    }
    await q.exec(c, false, r.runId);
  };
  return (
    <div class="qa-real" data-run-id={q.run()?.runId ?? ''}>
      <Show when={q.run()} fallback={
        <div class="qa-start"><p class="quiet">QA ejecuta en un Chromium aislado sobre el origen local autorizado, con el árbol de trabajo confirmado (sin cambios sin commit).</p>
          <button class="btn solid" disabled={q.busy()} onClick={() => void q.open()}>{q.busy() ? 'Preparando…' : 'Iniciar QA'}</button>
          <Show when={q.session()?.status === 'paused' || q.session()?.status === 'user_control'}>
            <button class="btn quiet" onClick={() => q.control('resume')}>Reanudar</button>
          </Show>
          <Show when={q.session() && q.session()?.status !== 'stopped'}><button class="btn quiet" onClick={() => q.control('stop')}>Cerrar sesión QA</button></Show></div>}>
        <div class="qa-bar">
          <span class="qa-badge"><span class={'mark mark-' + (q.session()?.status === 'running' ? 'running' : q.session()?.status === 'user_control' ? 'waiting' : 'idle')} />{q.session()?.status === 'user_control' ? 'Tienes el control' : q.session()?.status === 'paused' ? 'En pausa' : 'QA en marcha'} · {q.run()!.headSha.slice(0, 7)}</span>
          <span class="grow" />
          <Show when={q.session()?.status === 'running'} fallback={<button class="btn quiet sm" onClick={() => void q.control('resume')}>Reanudar</button>}>
            <button class="btn quiet sm" onClick={() => void q.control('take_control')}>Tomar el control</button><button class="btn quiet sm" onClick={() => void q.control('pause')}>Pausar</button>
          </Show>
          <button class="btn quiet sm" onClick={() => void q.finish()}>Finalizar</button><button class="btn danger sm" onClick={() => void q.control('stop')}>Detener</button>
        </div>
        <p class="quiet qa-evidence" data-run-id={q.run()!.runId}>Prueba en Chromium aislado (proyecto {q.run()!.project.split(/[\\/]/).pop()}, run <code>{q.run()!.runId}</code>): <code>{q.run()!.url}</code>. {runCapture() ? `Última captura del runtime: ${runCapture()!.sha.slice(0, 12)} · ${Math.round(runCapture()!.bytes / 1024)} KB (paso ${runCapture()!.seq}).` : 'Aún sin captura del runtime.'} La vista de la izquierda es una vista previa independiente, no la página probada.</p>
        <form class="qa-cmd" onSubmit={e => { e.preventDefault(); void submit(); }}>
          <select value={kind()} onChange={e => setKind(e.currentTarget.value as any)} aria-label="Acción">{KINDS.map(([k, l]) => <option value={k}>{l}</option>)}</select>
          <Show when={shape() !== 'none' && shape() !== 'key'}><input value={sel()} onInput={e => setSel(e.currentTarget.value)} placeholder={shape() === 'url' ? 'http://127.0.0.1:1420/…' : shape() === 'xy' ? 'x' : 'selector CSS'} aria-label="Destino" /></Show>
          <Show when={shape() === 'val' || shape() === 'key' || shape() === 'to' || shape() === 'xy'}><input value={val()} onInput={e => setVal(e.currentTarget.value)} placeholder={shape() === 'key' ? 'Enter' : shape() === 'to' ? 'selector destino' : shape() === 'xy' ? 'y' : kind().startsWith('assert') || kind() === 'waitText' ? 'texto esperado' : 'valor'} aria-label="Valor" /></Show>
          <button class="btn solid sm" type="submit">Ejecutar</button>
        </form>
        <Show when={activePending()}>{pnd => (
          <div class="callout perm" data-pending-run-id={pnd().runId}><span /><div><strong>Autorizar {KINDS.find(k => k[0] === pnd().cmd.kind)?.[1].toLowerCase()} en {(pnd().cmd as any).selector ?? 'la página'}</strong><span>Las acciones que cambian la página necesitan tu aprobación expresa (H4).</span></div>
            <div class="perm-actions"><button class="btn quiet" onClick={() => setPending(null)}>Cancelar</button><button class="btn solid" onClick={() => { const x = pnd(); setPending(null); const cur = q.run(); if (!cur || cur.runId !== x.runId || cur.project !== appState.activeProject) return; void q.exec(x.cmd, true, x.runId); }}>Autorizar y ejecutar</button></div></div>)}</Show>
        <div class="row"><button class="btn quiet sm" onClick={() => void q.exec({ kind: 'logs' })}>Leer consola</button><button class="btn quiet sm" onClick={() => void q.exec({ kind: 'dom' })}>Leer elementos</button><button class="btn quiet sm" onClick={() => void q.exec({ kind: 'capture', includeCursor: true })}>Captura</button></div>
      </Show>
      <ol class="qa"><For each={q.steps()} fallback={<li class="quiet">Sin pasos todavía.</li>}>{s => <li class={s.status === 'ok' ? 'ok' : s.status === 'failed' ? 'bad' : 'run'}><span class="qa-dot" /><div><b>{s.seq}. {s.label}</b><span>{s.detail}</span></div></li>}</For></ol>
    </div>
  );
}

export function QaConsole(p: { qa: Qa }) {
  return <pre class="console"><For each={p.qa.logs()} fallback={<span class="quiet">Sin mensajes. Pulsa «Leer consola» en QA para traer los del runtime.</span>}>{l => <span class={l.kind === 'exception' || l.level === 'error' || l.kind === 'network-failed' ? 'bad' : l.level === 'warning' ? 'warn' : ''}>{l.kind === 'console' ? `console.${l.level}` : l.kind === 'network-failed' ? `red: fallo${l.cancelled ? ' (cancelada)' : ''}` : l.kind === 'dialog' ? `diálogo ${l.type} rechazado` : l.kind}{'\n'}</span>}</For></pre>;
}

export function QaDom(p: { qa: Qa }) {
  return <pre class="console"><For each={p.qa.dom()} fallback={<span class="quiet">Pulsa «Leer elementos» en QA para traer el árbol de accesibilidad.</span>}>{n => <span>{n.role ?? '—'}{n.name ? ` «${n.name}»` : ''}{'\n'}</span>}</For></pre>;
}
