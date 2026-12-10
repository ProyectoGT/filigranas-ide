// Browser QA real (H4): sesión con lease (qaPolicy), ejecución en el runtime aislado de
// Chromium (browserQa), consola y árbol de accesibilidad del runtime, y el guante propio
// (qaCursor) sobre la vista en las coordenadas que observa el runtime.
// Contratos H4 sin cambios: las mutaciones piden su concesión (qa_mutation_grant) antes de ejecutarse.
import { For, Show, createSignal, onCleanup } from 'solid-js';
import { browserQa, qaPolicy, type QaRuntimeCommand, type QaSession } from '../../ipc';
import { appState } from '../../app/store';
import { QA_MUTATING, qaTarget } from '../data/pure';
import { cursorPositionForTarget, resolveQaCursorSpec, type QaCursorState } from '../../qaCursor';
import type { App } from '../store';

/** Viewport del runtime de Chromium (qa_runtime): las coordenadas observadas vienen en este espacio. */
export const QA_VIEWPORT = { w: 1100, h: 760 };
const ACTOR = 'user:filigranas';
const KINDS: [QaRuntimeCommand['kind'], string, 'sel' | 'val' | 'url' | 'none' | 'key' | 'xy' | 'to'][] = [
  ['navigate', 'Ir a', 'url'], ['click', 'Clic', 'sel'], ['fill', 'Escribir', 'val'], ['select', 'Elegir', 'val'], ['key', 'Tecla', 'key'],
  ['assertText', 'Comprobar texto', 'val'], ['waitText', 'Esperar texto', 'val'], ['inspect', 'Inspeccionar', 'sel'], ['drag', 'Arrastrar', 'to'],
  ['scroll', 'Desplazar', 'xy'], ['capture', 'Captura', 'none'], ['back', 'Atrás', 'none'], ['forward', 'Adelante', 'none'],
];
const MUTATING = QA_MUTATING;

export type QaStep = { seq: number; kind: string; label: string; status: 'ok' | 'running' | 'failed'; detail: string };

/** `target` es la URL completa que se prueba; el origen de ese destino es lo único que entra en la allowlist. */
export function createQa(a: App, target: () => string) {
  const [session, setSession] = createSignal<QaSession | null>(null);
  const [run, setRun] = createSignal<{ runId: string; headSha: string; sequence: number; project: string; url: string } | null>(null);
  const [capture, setCapture] = createSignal<{ sha: string; bytes: number; seq: number } | null>(null);
  const [steps, setSteps] = createSignal<QaStep[]>([]);
  const [logs, setLogs] = createSignal<{ kind: string; level?: string; cancelled?: boolean; type?: string }[]>([]);
  const [dom, setDom] = createSignal<{ role?: string; name?: string }[]>([]);
  const [cursor, setCursor] = createSignal<{ x: number; y: number; state: QaCursorState }>({ x: 0, y: 0, state: 'hidden' });
  const [busy, setBusy] = createSignal(false);
  const fail = (e: unknown) => a.toast({ tone: 'bad', title: 'Browser QA', detail: String(e) });

  async function open() {
    const project = appState.activeProject; const t = qaTarget(target());
    if (!project || !t) { a.toast({ tone: 'warn', title: 'Elige una URL local', detail: 'QA solo actúa sobre un origen autorizado.' }); return; }
    setBusy(true);
    try {
      let s = await qaPolicy.openSession(project, 'filigranas', t.pageKey, [t.origin]);
      if (s.status !== 'running') s = await qaPolicy.control(s.id, 'resume');
      setSession(s);
      const started = await browserQa.start(s.id, ACTOR, `ui-${Date.now()}`);
      setRun({ ...started, project, url: t.url });
      setSteps([]); setLogs([]); setDom([]); setCapture(null);
      await exec({ kind: 'navigate', url: t.url });
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function control(action: 'take_control' | 'pause' | 'resume' | 'stop') {
    const s = session(); if (!s) return;
    try {
      if (action === 'stop' && run()) { await browserQa.stop(run()!.runId).catch(() => {}); setRun(null); }
      setSession(await qaPolicy.control(s.id, action));
      setCursor(c => ({ ...c, state: action === 'take_control' ? 'user_control' : action === 'stop' ? 'hidden' : 'idle' }));
    } catch (e) { fail(e); }
  }
  async function finish() {
    const r = run(); if (!r) return;
    try { const out = await browserQa.finish(r.runId, ACTOR); setRun(null); a.toast({ tone: 'ok', title: 'QA finalizado', detail: String((out as any).status ?? 'evidencia registrada') }); }
    catch (e) { fail(e); }
  }
  /** Ejecuta un paso. Las mutaciones piden antes la concesión H4 (tu aprobación expresa). */
  async function exec(cmd: QaRuntimeCommand, approved = false): Promise<boolean> {
    const r = run(), s = session(); if (!r || !s) return false;
    if (r.project !== appState.activeProject) { fail('Este run QA pertenece a otro proyecto: deténlo antes de usarlo aquí.'); return false; }
    let token: string | undefined;
    if (MUTATING.has(cmd.kind)) {
      if (!approved) return false;
      const sel = (cmd as any).selector ?? 'document';
      const grant = await qaPolicy.grantMutation({ sessionId: s.id, actorId: ACTOR, actionKind: cmd.kind, targetUrl: s.allowlist[0], targetSelector: sel, paramsJson: JSON.stringify(cmd), actionSummary: `${cmd.kind} ${sel}` }).catch(e => { fail(e); return null; });
      if (!grant) return false;
      token = grant.token;
    }
    const seq = r.sequence + 1;
    const label = KINDS.find(k => k[0] === cmd.kind)?.[1] ?? cmd.kind;
    setSteps(l => [...l, { seq, kind: cmd.kind, label, status: 'running', detail: (cmd as any).selector ?? (cmd as any).url ?? '' }]);
    if ('selector' in cmd) setCursor(c => ({ ...c, state: 'moving' }));
    try {
      const out = await browserQa.command(r.runId, ACTOR, seq, cmd, token);
      setRun({ ...r, sequence: out.sequence, headSha: out.headSha, url: cmd.kind === 'navigate' ? cmd.url : r.url });
      const obs = ((out.result as any)?.observation ?? {}) as any;
      if (typeof obs.x === 'number' && typeof obs.y === 'number') { setCursor({ x: obs.x, y: obs.y, state: MUTATING.has(cmd.kind) ? 'clicking' : 'idle' }); setTimeout(() => setCursor(c => (c.state === 'clicking' ? { ...c, state: 'idle' } : c)), 320); }
      if (Array.isArray(obs.logs)) setLogs(l => [...l, ...obs.logs].slice(-200));
      if (Array.isArray(obs.nodes)) setDom(obs.nodes);
      if (obs.artifact) setCapture({ sha: String(obs.sha256), bytes: Number(obs.bytes), seq });
      const detail = obs.artifact ? `captura ${String(obs.sha256).slice(0, 12)} · ${Math.round(obs.bytes / 1024)} KB` : obs.matched ? 'coincide' : obs.url ?? (out.result as any)?.status ?? 'observado';
      setSteps(l => l.map(x => (x.seq === seq ? { ...x, status: 'ok', detail } : x)));
      return true;
    } catch (e) {
      setSteps(l => l.map(x => (x.seq === seq ? { ...x, status: 'failed', detail: String(e) } : x)));
      setRun(r2 => (r2 ? { ...r2, sequence: seq } : r2));
      return false;
    }
  }
  onCleanup(() => { const r = run(); if (r) void browserQa.stop(r.runId).catch(() => {}); });
  return { session, run, capture, steps, logs, dom, cursor, busy, open, control, finish, exec };
}
export type Qa = ReturnType<typeof createQa>;

/** Guante de QA sobre la vista, con el hotspot exacto en la punta del índice. */
export function QaGlove(p: { qa: Qa; scale: () => number }) {
  const calm = () => document.documentElement.classList.contains('calm');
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
  const [pending, setPending] = createSignal<QaRuntimeCommand | null>(null);
  const shape = () => KINDS.find(k => k[0] === kind())?.[2] ?? 'none';
  const build = (): QaRuntimeCommand | null => {
    const k = kind(), s = sel().trim(), v = val();
    switch (shape()) {
      case 'url': return s ? { kind: 'navigate', url: s } : null;
      case 'sel': return s ? { kind: k as 'click' | 'inspect', selector: s } : null;
      case 'val': return s ? (k === 'assertText' || k === 'waitText' ? { kind: k, selector: s, expected: v } : { kind: k as 'fill' | 'select', selector: s, value: v }) : null;
      case 'to': return s && v ? { kind: 'drag', selector: s, to: v } : null;
      case 'key': return v ? { kind: 'key', key: v } : null;
      case 'xy': return { kind: 'scroll', x: Number(s) || 0, y: Number(v) || 0 };
      default: return k === 'capture' ? { kind: 'capture', includeCursor: true } : ({ kind: k } as QaRuntimeCommand);
    }
  };
  const submit = async () => { const c = build(); if (!c) return; if (MUTATING.has(c.kind)) { setPending(c); return; } await q.exec(c); };
  return (
    <div class="qa-real">
      <Show when={q.run()} fallback={
        <div class="qa-start"><p class="quiet">QA ejecuta en un Chromium aislado sobre el origen local autorizado, con el árbol de trabajo confirmado (sin cambios sin commit).</p>
          <button class="btn solid" disabled={q.busy()} onClick={() => void q.open()}>{q.busy() ? 'Preparando…' : 'Iniciar QA'}</button>
          <Show when={q.session()}><button class="btn quiet" onClick={() => void q.control('stop')}>Cerrar sesión QA</button></Show></div>}>
        <div class="qa-bar">
          <span class="qa-badge"><span class={'mark mark-' + (q.session()?.status === 'running' ? 'running' : q.session()?.status === 'user_control' ? 'waiting' : 'idle')} />{q.session()?.status === 'user_control' ? 'Tienes el control' : q.session()?.status === 'paused' ? 'En pausa' : 'QA en marcha'} · {q.run()!.headSha.slice(0, 7)}</span>
          <span class="grow" />
          <Show when={q.session()?.status === 'running'} fallback={<button class="btn quiet sm" onClick={() => void q.control('resume')}>Reanudar</button>}>
            <button class="btn quiet sm" onClick={() => void q.control('take_control')}>Tomar el control</button><button class="btn quiet sm" onClick={() => void q.control('pause')}>Pausar</button>
          </Show>
          <button class="btn quiet sm" onClick={() => void q.finish()}>Finalizar</button><button class="btn danger sm" onClick={() => void q.control('stop')}>Detener</button>
        </div>
        <p class="quiet qa-evidence">Prueba en Chromium aislado (proyecto {q.run()!.project.split(/[\\/]/).pop()}): <code>{q.run()!.url}</code>. {q.capture() ? `Última captura del runtime: ${q.capture()!.sha.slice(0, 12)} · ${Math.round(q.capture()!.bytes / 1024)} KB (paso ${q.capture()!.seq}).` : 'Aún sin captura del runtime.'} La vista de la izquierda es una vista previa independiente, no la página probada.</p>
        <form class="qa-cmd" onSubmit={e => { e.preventDefault(); void submit(); }}>
          <select value={kind()} onChange={e => setKind(e.currentTarget.value as any)} aria-label="Acción">{KINDS.map(([k, l]) => <option value={k}>{l}</option>)}</select>
          <Show when={shape() !== 'none' && shape() !== 'key'}><input value={sel()} onInput={e => setSel(e.currentTarget.value)} placeholder={shape() === 'url' ? 'http://127.0.0.1:1420/…' : shape() === 'xy' ? 'x' : 'selector CSS'} aria-label="Destino" /></Show>
          <Show when={shape() === 'val' || shape() === 'key' || shape() === 'to' || shape() === 'xy'}><input value={val()} onInput={e => setVal(e.currentTarget.value)} placeholder={shape() === 'key' ? 'Enter' : shape() === 'to' ? 'selector destino' : shape() === 'xy' ? 'y' : kind().startsWith('assert') || kind() === 'waitText' ? 'texto esperado' : 'valor'} aria-label="Valor" /></Show>
          <button class="btn solid sm" type="submit">Ejecutar</button>
        </form>
        <Show when={pending()}>{c => (
          <div class="callout perm"><span /><div><strong>Autorizar {KINDS.find(k => k[0] === c().kind)?.[1].toLowerCase()} en {(c() as any).selector ?? 'la página'}</strong><span>Las acciones que cambian la página necesitan tu aprobación expresa (H4).</span></div>
            <div class="perm-actions"><button class="btn quiet" onClick={() => setPending(null)}>Cancelar</button><button class="btn solid" onClick={() => { const x = c(); setPending(null); void q.exec(x, true); }}>Autorizar y ejecutar</button></div></div>)}</Show>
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
