// Flow · recuperado de Contraluz VI: cronología por carriles (tú, cada agente y su modelo,
// y debajo Entrega · Git). Tareas como trazos, dependencias punteadas, marca de «ahora»
// y detalle contextual de la tarea con sus evidencias y la intervención que pide.
import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import type { App } from '../store';
import type { Task } from '../types';
import { CIcon } from '../ui/Icon';
import { Mark } from './Sidebar';
import { SpecView } from './Spec';
import { faseTarea } from '../data/veracidad';

const LANES: [string, string][] = [['pep', 'Pep'], ['steve', 'Steve'], ['luisito', 'Luisito'], ['rahul', 'Rahul'], ['dani', 'Dani'], ['jev', 'Jev'], ['larry', 'Larry']];
const T_MIN = -160, T_MAX = 40, LANE_H = 44, ROW_H = 34, LABEL_W = 150, TOP = 34;
const ST: Record<Task['state'], string> = { done: 'cerrada', running: 'en marcha', waiting: 'te espera', blocked: 'bloqueada', error: 'error', idle: 'pendiente' };
const hhmm = (min: number) => new Date(Date.now() + min * 6e4).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });

export function Flow(p: { app: App }) {
  const a = p.app;
  const [scale, setScale] = createSignal<number | 'fit'>('fit');
  const [W, setW] = createSignal(900);
  let box!: HTMLDivElement;
  const tasks = createMemo(() => a.w.tasks.filter(t => a.real || (a.w.sessions.find(s => s.id === t.sessionId)?.projectId ?? 'fil') === a.projectId()));
  const lanes = createMemo((): [string, string][] => a.real ? [...new Set(tasks().map(t => t.lane))].map(l => [l, a.w.agents.find(g => g.id === l)?.name ?? 'Sin asignar']) : LANES.filter(([id]) => tasks().some(t => t.lane === id)));
  const ppm = () => (scale() === 'fit' ? Math.max(1.2, (W() - LABEL_W - 30) / (T_MAX - T_MIN)) : (scale() as number) * 5);
  const x = (min: number) => LABEL_W + (min - T_MIN) * ppm();
  const nowMin = () => a.now() * (2.5 / 60);
  const end = (t: Task) => t.end ?? (t.state === 'running' || t.state === 'blocked' || t.state === 'waiting' ? nowMin() : t.start + 12);
  // Las tareas de un carril que coinciden en el tiempo se reparten en filas para que no se pisen.
  const rows = createMemo(() => {
    const row = new Map<string, number>(), count = new Map<string, number>();
    for (const [lane] of lanes()) {
      const until: number[] = [];
      for (const t of tasks().filter(z => z.lane === lane).sort((m, n) => m.start - n.start)) {
        let r = until.findIndex(u => u <= x(t.start)); if (r < 0) r = until.length;
        until[r] = Math.max(x(end(t)), x(t.start) + (t.id.length + t.title.length) * 6.4) + 12;
        row.set(t.id, r);
      }
      count.set(lane, Math.max(1, until.length));
    }
    return { row, count };
  });
  const lanesH = (n: number) => lanes().slice(0, n).reduce((h, [l]) => h + LANE_H + (rows().count.get(l)! - 1) * ROW_H, 0);
  const laneY = (lane: string) => TOP + LANE_H + lanesH(lanes().findIndex(l => l[0] === lane)) + LANE_H / 2;
  const taskY = (t: Task) => laneY(t.lane) + (rows().row.get(t.id) ?? 0) * ROW_H;
  const gitY = () => TOP + LANE_H + lanesH(lanes().length) + 34;
  const sel = () => a.w.tasks.find(t => t.id === a.modes.task) ?? tasks()[0];
  const agent = (lane: string) => a.w.agents.find(g => g.id === lane);
  const count = (s: Task['state'][]) => tasks().filter(t => s.includes(t.state)).length;

  onMount(() => { if (!box) return; const ro = new ResizeObserver(() => setW(box.clientWidth)); ro.observe(box); onCleanup(() => ro.disconnect()); setTimeout(() => box.scrollTo({ left: x(nowMin()) - box.clientWidth * .7 }), 60); });
  const nowScroll = () => box.scrollTo({ left: x(nowMin()) - box.clientWidth / 2, behavior: 'smooth' });

  const depPath = (d: Task, t: Task) => { const x1 = x(end(d)), y1 = taskY(d), x2 = x(t.start), y2 = taskY(t), m = Math.max(x1 + 14, (x1 + x2) / 2); return `M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2} ${y2}`; };
  const decisions = () => tasks().filter(t => t.state === 'blocked' || t.state === 'waiting' || t.id === 'T-11' || t.id === 'T-14');

  return (
    <div class="tool flow">
      <header class="flow-head">
        <div class="fh-title"><b>Plan · {a.project()?.name}</b><span>{tasks().length} tareas · {(n => n + (n === 1 ? ' agente' : ' agentes'))(lanes().filter(([id]) => agent(id)).length)}</span></div>
        <div class="fh-counts">
          <span class="warn">◆ <b>{count(['blocked', 'waiting'])}</b> te esperan</span>
          <span><Mark state="running" /> <b>{count(['running'])}</b> en marcha</span>
          <span class="bad"><b>{count(['error'])}</b> con error</span>
          <span><b>{count(['done'])}</b> cerradas</span>
        </div>
        <div class="seg-mini"><button classList={{ on: a.modes.flowView === 'flujo' }} onClick={() => a.setModes('flowView', 'flujo')}>Flujo</button><button classList={{ on: a.modes.flowView === 'lista' }} onClick={() => a.setModes('flowView', 'lista')}>Lista</button><Show when={a.real}><button classList={{ on: a.modes.flowView === 'spec' }} onClick={() => a.setModes('flowView', 'spec')}>Especificación</button></Show></div>
      </header>

      <Show when={a.real && a.modes.flowView === 'spec'}><SpecView /></Show>
      <Show when={!(a.real && a.modes.flowView === 'spec')}>
      <Show when={tasks().length} fallback={<div class="empty-state center"><p>Sin plan en {a.project()?.name}</p><span>Pide a Pep un plan desde la conversación; aparecerá aquí con cada agente en su carril.</span></div>}>
        <div class="flow-body">
          <div class="flow-main">
            <Show when={a.modes.flowView === 'flujo'} fallback={
              <div class="flow-list">
                <For each={[...tasks()].sort((m, n) => m.start - n.start)}>{t => (
                  <button class="fl-row" classList={{ on: sel()?.id === t.id }} onClick={() => a.setModes('task', t.id)}>
                    <code>{t.id}</code><span class="fl-t">{t.title}</span><span>{agent(t.lane)?.name}</span><span class={'st st-' + t.state}>{ST[t.state]}</span><span class="mono">{t.deps.join(', ') || '—'}</span>
                  </button>
                )}</For>
              </div>}>
              <div class="tl" ref={box}>
                <svg class="tl-svg" width={x(T_MAX) + 30} height={gitY() + 120}>
                  <For each={Array.from({ length: Math.floor((T_MAX - T_MIN) / 30) + 1 }, (_, i) => T_MIN + 10 + i * 30)}>{m => <>
                    <line class="tick" x1={x(m)} x2={x(m)} y1={TOP - 8} y2={gitY() + 100} />
                    <text class="tick-l" x={x(m)} y={TOP - 14}>{hhmm(m)}</text>
                  </>}</For>
                  {/* carril «Tú»: decisiones */}
                  <text class="lane-l" x="14" y={TOP + LANE_H / 2 + 4}>Tú</text><text class="lane-s" x="14" y={TOP + LANE_H / 2 + 16}>Decisiones</text>
                  <line class="lane-line" x1={LABEL_W} x2={x(T_MAX)} y1={TOP + LANE_H / 2} y2={TOP + LANE_H / 2} />
                  <For each={decisions()}>{(t, di) => {
                    const at = () => (t.state === 'blocked' || t.state === 'waiting' ? end(t) : (t.end ?? t.start));
                    const pending = () => t.state === 'blocked' || t.state === 'waiting';
                    return <g class="dec" classList={{ pending: pending() }} onClick={() => a.setModes('task', t.id)}>
                      <path d={`M${x(at())} ${TOP + LANE_H / 2 - 5} l5 5 -5 5 -5 -5z`} />
                      <text x={x(at()) + 9} y={TOP + LANE_H / 2 + (di() % 2 ? 17 : -7)}>{pending() ? (t.state === 'blocked' ? 'Permiso ' : 'Decide ') + t.id : 'Aceptaste ' + t.id}</text>
                    </g>;
                  }}</For>
                  <For each={lanes()}>{([id, name]) => <>
                    <text class="lane-l" x="14" y={laneY(id) + 0}>{name}{a.real ? '' : ' · ' + agent(id)?.model.replace('claude-', '').replace(/-(\d)-(\d)/, ' $1.$2')}</text>
                    <text class="lane-s" x="14" y={laneY(id) + 12}>{agent(id)?.role}</text>
                    <line class="lane-line" x1={LABEL_W} x2={x(T_MAX)} y1={laneY(id)} y2={laneY(id)} />
                  </>}</For>
                  <For each={tasks()}>{t => <For each={t.deps}>{d => { const dt = a.w.tasks.find(z => z.id === d); return <Show when={dt}><path class="dep" classList={{ hot: sel()?.id === t.id || sel()?.id === d }} d={depPath(dt!, t)} /></Show>; }}</For>}</For>
                  <For each={tasks()}>{t => (
                    <g class={'task s-' + t.state} classList={{ sel: sel()?.id === t.id }} onClick={() => a.setModes('task', t.id)}>
                      <rect x={x(t.start)} y={taskY(t) - 5} width={Math.max(6, x(end(t)) - x(t.start))} height="10" rx="2" />
                      <text class="task-l" x={x(t.start)} y={taskY(t) - 10}><tspan class="tid">{t.id}</tspan> {t.title}</text>
                    </g>
                  )}</For>
                  {/* Entrega · Git */}
                  <text class="sec-l" x="14" y={gitY() - 20}>ENTREGA · GIT</text>
                  <Show when={a.real} fallback={<>
                  <For each={[['main', 'b8c2e01 → a41c9e2', 0], ['sesion/permisos', 'PR #147 · borrador', 1], ['CI', '4 comprobaciones', 2]] as const}>{([n, s, i]) => <>
                    <text class="lane-l" x="14" y={gitY() + i * 34 + 4}>{n}</text><text class="lane-s" x="14" y={gitY() + i * 34 + 15}>{s}</text>
                    <line class="git-line" classList={{ main: i === 0 }} x1={LABEL_W} x2={x(T_MAX)} y1={gitY() + i * 34} y2={gitY() + i * 34} />
                  </>}</For>
                  <For each={[-150, -60, -40]}>{m => <circle class="commit" cx={x(m)} cy={gitY()} r="4" />}</For>
                  <path class="git-line br" d={`M${x(-104)} ${gitY()} C${x(-96)} ${gitY()} ${x(-96)} ${gitY() + 34} ${x(-88)} ${gitY() + 34}`} />
                  <For each={[-80, -52, -41]}>{m => <circle class="commit" cx={x(m)} cy={gitY() + 34} r="4" />}</For>
                  <g class="pr-pill"><rect x={x(-38)} y={gitY() + 26} width="78" height="16" rx="8" /><text x={x(-38) + 39} y={gitY() + 38}>PR #147</text></g>
                  <For each={[['linux', 'ok', -36], ['macos', 'ok', -34], ['lint', 'ok', -32], ['audit', 'bad', -30]] as const}>{([n, s, m], i) => <>
                    <circle class={'ci ' + s} cx={x(m) + i() * 26} cy={gitY() + 68} r="4" /><text class="ci-l" x={x(m) + i() * 26} y={gitY() + 84}>{n}</text>
                  </>}</For>
                  </>}>
                    {(() => {
                      const g = () => a.w.git;
                      const toMin = (d: string) => { const t = Date.parse(d); return Number.isFinite(t) ? Math.round((t - Date.now()) / 6e4) : NaN; };
                      const commits = () => a.w.commits.map(c => ({ ...c, m: toMin((c as any).date) })).filter(c => c.m >= T_MIN && c.m <= T_MAX);
                      const pr = () => a.w.prs.find(p => p.branch === g()?.branch && p.state !== 'merged' && p.state !== 'closed');
                      const lanes = () => [[g()?.upstream || 'remoto', g()?.behind ? `${g()!.behind} por detrás` : 'al día', 0], [g()?.branch || 'rama', `${g()?.ahead ?? 0} por delante${pr() ? ` · PR #${pr()!.n}` : ''}`, 1], ['CI', pr() ? 'comprobaciones de la PR' : 'sin PR abierta', 2]] as const;
                      return <>
                        <For each={lanes()}>{([n, sub, i]) => <>
                          <text class="lane-l" x="14" y={gitY() + i * 34 + 4}>{n}</text><text class="lane-s" x="14" y={gitY() + i * 34 + 15}>{sub}</text>
                          <line class="git-line" classList={{ main: i === 0 }} x1={LABEL_W} x2={x(T_MAX)} y1={gitY() + i * 34} y2={gitY() + i * 34} />
                        </>}</For>
                        <For each={commits()}>{c => <circle class="commit" cx={x(c.m)} cy={gitY() + (c.state === 'local' ? 34 : 0)} r="4"><title>{c.sha} {c.msg}</title></circle>}</For>
                        <Show when={pr()}>{p => <g class="pr-pill"><rect x={x(-20)} y={gitY() + 26} width="78" height="16" rx="8" /><text x={x(-20) + 39} y={gitY() + 38}>PR #{p().n}</text></g>}</Show>
                        <Show when={pr()}>{p => <For each={p().checks}>{([n, st], i) => <>
                          <circle class={'ci ' + st} cx={x(-100) + i() * 76} cy={gitY() + 68} r="4" /><text class="ci-l" x={x(-100) + i() * 76} y={gitY() + 84}>{n}</text>
                        </>}</For>}</Show>
                      </>;
                    })()}
                  </Show>
                  <line class="now" x1={x(nowMin())} x2={x(nowMin())} y1={TOP - 4} y2={gitY() + 100} />
                  <g class="now-pill"><rect x={x(nowMin()) - 22} y={TOP - 26} width="44" height="16" rx="8" /><text x={x(nowMin())} y={TOP - 14}>{hhmm(nowMin())}</text></g>
                </svg>
              </div>
              <footer class="tl-foot">
                <div class="seg-mini"><button classList={{ on: scale() === 'fit' }} onClick={() => setScale('fit')}>Ajustar</button><button classList={{ on: scale() === 1 }} onClick={() => setScale(1)}>100 %</button><button classList={{ on: scale() === 1.5 }} onClick={() => setScale(1.5)}>150 %</button></div>
                <button class="ghost-txt" onClick={nowScroll}>Ir a ahora</button>
                <span class="grow" />
                <span class="lg"><i class="lg-run" />En marcha</span><span class="lg"><i class="lg-wait" />Te espera</span><span class="lg"><i class="lg-err" />Error</span><span class="lg"><i class="lg-done" />Cerrada</span>
              </footer>
            </Show>
          </div>

          <Show when={sel()}>{t => {
            const s = () => a.w.sessions.find(z => z.id === t().sessionId);
            return (
              <aside class="task-detail">
                <h2><code>{t().id}</code> {t().title}</h2>
                <p class="td-state"><span class={'st st-' + t().state}>◆ {ST[t().state]}</span></p>
                <p class="td-meta">{agent(t().lane)?.name} · {agent(t().lane)?.role} · <span class="mono">{t().model}</span></p>
                <Show when={s()}><button class="prov" onClick={() => a.openSession(s()!.id)}><CIcon name="thread" size={12} />{s()!.parentId ? 'Hilo' : 'Sesión'} «{s()!.title}»</button></Show>
                <div class={'td-box s-' + t().state}>
                  <Show when={t().state === 'blocked'}>
                    <b>Necesita tu permiso para seguir.</b><Show when={!a.real} fallback={<span>Revísalo en su conversación.</span>}><span>Ejecutar migración 0042 en ~/.filigranas/permisos.db · sólo este proyecto.</span></Show>
                    <div class="row"><Show when={a.real} fallback={<><button class="btn solid" onClick={() => a.respond('m16', true)}>Permitir</button><button class="btn quiet" onClick={() => a.respond('m16', false)}>Denegar</button></>}><button class="btn solid" onClick={() => t().sessionId && a.openSession(t().sessionId!)}>Abrir conversación</button></Show></div>
                  </Show>
                  <Show when={t().state === 'waiting'}>
                    <b>{a.real ? faseTarea(t().phase ?? 'blocked') + '.' : 'Espera una decisión tuya.'}</b><span>{a.real ? t().instructions : '¿Proxy completo de Cloudflare o sólo DNS?'}</span>
                    <div class="row"><Show when={a.real && t().phase === 'paused_quota'}><button class="btn solid" disabled={!!t().retryBlock} title={t().retryBlock} onClick={() => void a.api.retryTask?.(t().id)}>Reintentar</button></Show><button class="btn solid" onClick={() => a.openSession(t().sessionId!)}>Responder en el hilo</button></div>
                  </Show>
                  <Show when={t().state === 'error'}>
                    <b>La ejecución terminó con error.</b><span>{t().evidence[0]?.detail}</span><Show when={a.real && t().retryBlock}><span>{t().retryBlock}</span></Show>
                    <div class="row"><Show when={a.real} fallback={<button class="btn solid" onClick={() => a.toast({ tone: 'info', title: 'Reintentando ' + t().id, detail: agent(t().lane)?.name })}>Reintentar</button>}><button class="btn solid" disabled={!!t().retryBlock} title={t().retryBlock} onClick={() => void a.api.retryTask?.(t().id)}>Reintentar</button></Show><button class="btn quiet" onClick={() => a.openSession(t().sessionId!)}>Abrir conversación</button></div>
                  </Show>
                  <Show when={t().state === 'running'}>
                    <b>{agent(t().lane)?.name} está trabajando.</b><span>{t().evidence[0]?.detail}</span><Show when={a.real && t().phase === 'verifying' && t().acceptBlock}><span>{t().acceptBlock}</span></Show>
                    <div class="row"><Show when={a.real && t().phase === 'verifying'}><button class="btn solid" disabled={!!t().acceptBlock} title={t().acceptBlock} onClick={() => void a.api.acceptTask?.(t().id)}>Aceptar</button></Show><button class="btn quiet" onClick={() => a.openSession(t().sessionId!)}>Seguir en directo</button></div>
                  </Show>
                  <Show when={t().state === 'done'}>
                    <b>Ejecución terminada.</b><span>{a.real ? 'Resultado de ejecución no consultado.' + (t().criteria ? ' Criterios: ' + t().criteria : '') : 'Resultado: ' + t().result}</span>
                    <div class="row"><Show when={!a.real}><button class="btn solid" onClick={() => a.toast({ tone: 'ok', title: 'Revisión aceptada', detail: t().id })}>Aceptar</button></Show><button class="btn quiet" onClick={() => a.openTool('entrega')}>Revisar evidencia</button><button class="btn quiet" onClick={() => a.openSession(t().sessionId ?? 's1')}>Pedir corrección</button></div>
                  </Show>
                  <Show when={t().state === 'idle'}><b>Pendiente.</b><span>Empieza cuando terminen {t().deps.join(' y ')}.</span></Show>
                </div>
                <h4>Evidencias</h4>
                <For each={t().evidence} fallback={<p class="quiet">{a.real ? 'Evidencia no consultada: esta vista aún no la carga del núcleo.' : 'Aún no hay evidencias.'}</p>}>{e => <div class="ev"><b class={e.state}>{e.state === 'ok' ? 'Verificada' : e.state === 'bad' ? 'Fallida' : 'Pendiente'}</b><span>{e.label}</span><em>{e.detail}</em></div>}</For>
                <h4>Instrucciones</h4><p class="td-p">{t().instructions}</p>
                <h4>Herramientas</h4><div class="chips"><For each={t().tools}>{x => <code>{x}</code>}</For></div>
                <Show when={t().deps.length}><h4>Depende de</h4><div class="chips"><For each={t().deps}>{d => <button class="chip-soft" onClick={() => a.setModes('task', d)}>{d}</button>}</For></div></Show>
              </aside>
            );
          }}</Show>
        </div>
      </Show>
      </Show>
    </div>
  );
}
