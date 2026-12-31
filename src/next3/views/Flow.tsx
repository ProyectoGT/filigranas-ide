// Flow + Hilos · proyección unificada árbol + grafo/carriles sobre las sesiones, delegaciones
// y artifacts del proyecto activo (RF-09, FE-05/06/07). En modo real no inventa decisiones ni IDs demo.
import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import type { App } from '../store';
import type { Task } from '../types';
import { CIcon } from '../ui/Icon';
import { Mark } from './Sidebar';
import { Registro } from './Registro';
import { SpecView } from './Spec';
import { faseTarea } from '../data/veracidad';
import {
  buildHilosFlowDomain,
  resolveNodeNavigation,
  resolveSplitNavigation,
  type HiloNavTarget,
  type HiloTreeNode,
} from '../data/hilosFlow';
import { requestSplitSession } from '../data/chatSplits';
import { EvidenciaTarea, TextoResultado, crearResultado } from './ResultadoTarea';

const LANES: [string, string][] = [['orquestador', 'Orquestador'], ['planificador', 'Planificador'], ['documentador', 'Documentador'], ['programador', 'Programador'], ['tester', 'Tester'], ['auditor', 'Auditor'], ['jev', 'Jev'], ['larry', 'Larry']];
const T_MIN = -160, T_MAX = 40, LANE_H = 44, ROW_H = 34, LABEL_W = 150, TOP = 34;
const ST: Record<Task['state'], string> = { done: 'cerrada', running: 'en marcha', waiting: 'te espera', blocked: 'bloqueada', error: 'error', idle: 'pendiente' };
const SESSION_ST: Record<string, string> = { done: 'cerrada', running: 'en marcha', waiting: 'te espera', error: 'error', idle: 'en pausa' };
const hhmm = (min: number) => new Date(Date.now() + min * 6e4).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });

type InspectorFocus =
  | { kind: 'task'; id: string }
  | { kind: 'session'; id: string }
  | { kind: 'artifact'; id: string };

export function Flow(p: { app: App }) {
  const a = p.app;
  const [scale, setScale] = createSignal<number | 'fit'>('fit');
  const [W, setW] = createSignal(900);
  const [treeMode, setTreeMode] = createSignal(false);
  const [focus, setFocus] = createSignal<InspectorFocus | null>(null);
  let box!: HTMLDivElement;

  const domain = createMemo(() =>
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

  const tasks = createMemo(() => domain().tasks);
  const lanes = createMemo((): [string, string][] =>
    a.real
      ? [...new Set(tasks().map(t => t.lane))].map(l => [l, a.w.agents.find(g => g.id === l)?.name ?? 'Sin asignar'])
      : LANES.filter(([id]) => tasks().some(t => t.lane === id)),
  );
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

  const sel = createMemo(() => tasks().find(t => t.id === a.modes.task) ?? tasks()[0]);
  const resultado = crearResultado(a, sel);
  const selectedSession = createMemo(() => {
    const f = focus();
    if (f?.kind === 'session') return domain().sessionById.get(f.id);
    if (!tasks().length) return domain().sessionById.get(a.sessionId() ?? '') ?? domain().sessions[0];
    return undefined;
  });
  const selectedArtifact = createMemo(() => {
    const f = focus();
    return f?.kind === 'artifact' ? domain().artifactById.get(f.id) : undefined;
  });

  const agent = (lane: string) => a.w.agents.find(g => g.id === lane);
  const count = (s: Task['state'][]) => tasks().filter(t => s.includes(t.state)).length;
  const decisions = () => domain().decisions;

  const activeView = createMemo((): 'flujo' | 'arbol' | 'lista' | 'spec' => {
    if (a.real && a.modes.flowView === 'spec') return 'spec';
    if (a.modes.flowView === 'lista') return 'lista';
    return treeMode() ? 'arbol' : 'flujo';
  });

  const openExactSession = (sid: string) => {
    const nav = resolveNodeNavigation({ kind: 'session', id: sid }, domain());
    if (!nav || nav.kind !== 'session') return;
    setFocus({ kind: 'session', id: nav.sessionId });
    void a.openSession(nav.sessionId, nav.projectId);
  };

  const selectExactTask = (tid: string) => {
    const nav = resolveNodeNavigation({ kind: 'task', id: tid }, domain());
    if (!nav || nav.kind !== 'task') return;
    a.setModes('task', nav.taskId);
    setFocus({ kind: 'task', id: nav.taskId });
  };

  const openTaskSession = (t: Task) => {
    const nav = resolveNodeNavigation({ kind: 'task', id: t.id }, domain());
    if (nav?.kind === 'task' && nav.sessionId) {
      void a.openSession(nav.sessionId, nav.projectId);
      return;
    }
    if (!a.real && import.meta.env.DEV && t.sessionId) {
      void a.openSession(t.sessionId);
    }
  };

  const selectExactArtifact = (artId: string) => {
    const nav = resolveNodeNavigation({ kind: 'artifact', id: artId }, domain());
    if (!nav || nav.kind !== 'artifact') return;
    setFocus({ kind: 'artifact', id: nav.artifactId });
  };

  const openArtifactInStudio = (artId: string) => {
    const nav = resolveNodeNavigation({ kind: 'artifact', id: artId }, domain());
    if (!nav || nav.kind !== 'artifact') return;
    a.setModes('studio', nav.artifactId);
    a.openTool(nav.tool);
  };

  const openInSplitTarget = (target: HiloNavTarget) => {
    const resolved = resolveSplitNavigation(target, domain());
    if (!resolved) return;
    if (resolved.sourceKind === 'session') {
      setFocus({ kind: 'session', id: resolved.entityId });
    } else {
      a.setModes('task', resolved.entityId);
      setFocus({ kind: 'task', id: resolved.entityId });
    }
    requestSplitSession(resolved.projectId, resolved.sessionId);
    if (a.home()) a.conversation();
  };

  onMount(() => {
    if (!box) return;
    const ro = new ResizeObserver(() => setW(box.clientWidth));
    ro.observe(box);
    onCleanup(() => ro.disconnect());
    // Ajustado cabe entero: desplazarlo solo escondería los nombres de los carriles.
    setTimeout(() => { if (scale() !== 'fit') box?.scrollTo({ left: x(nowMin()) - box.clientWidth * .7 }); }, 60);
  });
  const nowScroll = () => box?.scrollTo({ left: x(nowMin()) - box.clientWidth / 2, behavior: 'smooth' });

  const depPath = (d: Task, t: Task) => {
    const x1 = x(end(d)), y1 = taskY(d), x2 = x(t.start), y2 = taskY(t), m = Math.max(x1 + 14, (x1 + x2) / 2);
    return `M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2} ${y2}`;
  };

  // Disposición determinista del grafo de hilos + delegaciones + artifacts (mismo dominio que Árbol).
  const hierarchyLayout = createMemo(() => {
    const d = domain();
    const nodes: { node: HiloTreeNode; x: number; y: number }[] = [];
    const posBySession = new Map<string, { x: number; y: number }>();
    const NODE_W = 240, NODE_H = 44, STEP_X = 270, STEP_Y = 60;
    d.flatTree.forEach((node, idx) => {
      const nx = 16 + node.depth * STEP_X;
      const ny = 16 + idx * STEP_Y;
      nodes.push({ node, x: nx, y: ny });
      posBySession.set(node.id, { x: nx, y: ny });
    });
    const maxDepth = d.flatTree.reduce((m, n) => Math.max(m, n.depth), 0);
    const artX = 16 + (d.flatTree.length ? (maxDepth + 1) * STEP_X : 0);
    const artNodes = d.artifacts.map((art, idx) => ({
      art,
      x: artX,
      y: 16 + idx * STEP_Y,
    }));
    const width = Math.max(520, artX + (artNodes.length ? NODE_W + 24 : 24));
    const rowsCount = Math.max(nodes.length, artNodes.length, 1);
    const height = Math.max(84, 16 + rowsCount * STEP_Y + 12);
    return { nodes, posBySession, artNodes, width, height, NODE_W, NODE_H };
  });

  const TreeBranch = (props: { node: HiloTreeNode }) => {
    const n = () => props.node;
    const isCurrent = () => a.sessionId() === n().id;
    const isSelected = () => focus()?.kind === 'session' && focus()?.id === n().id;
    return (
      <div class="hilo-tree-branch" data-depth={n().depth}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
          <button
            class="fl-row"
            classList={{ on: isCurrent() || isSelected() }}
            data-hilo-tree-node="session"
            data-session-id={n().id}
            data-depth={n().depth}
            data-root-id={n().rootId}
            style={{ flex: 1, 'padding-left': `${8 + n().depth * 20}px` }}
            onClick={() => openExactSession(n().id)}
          >
            <code>{n().roleLabel}</code>
            <span class="fl-t">
              <Mark state={n().session.state} /> {n().session.title}
            </span>
            <span>{n().session.agent}</span>
            <span class={'st st-' + n().session.state}>{SESSION_ST[n().session.state] ?? n().session.state}</span>
            <span class="mono">{n().delegations.length ? `${n().delegations.length} del.` : n().id}</span>
          </button>
          <button
            type="button"
            class="btn quiet sm"
            data-open-split="session"
            data-open-split-view="arbol"
            data-session-id={n().id}
            title="Abrir conversación en split"
            onClick={() => openInSplitTarget({ kind: 'session', id: n().id })}
          >
            Abrir en split
          </button>
        </div>
        <For each={n().delegations}>{t => (
          <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
            <button
              class="fl-row"
              classList={{ on: focus()?.kind === 'task' && sel()?.id === t.id }}
              data-hilo-tree-node="task"
              data-task-id={t.id}
              data-session-id={t.sessionId ?? ''}
              style={{ flex: 1, 'padding-left': `${28 + n().depth * 20}px` }}
              onClick={() => selectExactTask(t.id)}
            >
              <code>{t.id}</code>
              <span class="fl-t">{t.title}</span>
              <span>{agent(t.lane)?.name ?? t.lane}</span>
              <span class={'st st-' + t.state}>{ST[t.state]}</span>
              <span class="mono">{t.deps.join(', ') || 'delegación'}</span>
            </button>
            <Show when={resolveSplitNavigation({ kind: 'task', id: t.id }, domain())}>{resolved => (
              <button
                type="button"
                class="btn quiet sm"
                data-open-split="task"
                data-open-split-view="arbol"
                data-task-id={t.id}
                data-session-id={resolved().sessionId}
                title="Abrir conversación dueña en split"
                onClick={() => openInSplitTarget({ kind: 'task', id: t.id })}
              >
                Abrir en split
              </button>
            )}</Show>
          </div>
        )}</For>
        <For each={n().children}>{child => <TreeBranch node={child} />}</For>
      </div>
    );
  };

  // Lo que Flow sabe de una tarea y la ficha enseña debajo de lo suyo.
  const CuerpoTarea = (id: string) => (
    <Show when={tasks().find(t => t.id === id)}>{t => (
      <>
        <Show when={t().deps.length}><h3>Depende de</h3><div class="chips"><For each={t().deps}>{d => <button class="chip-soft" data-n={tasks().find(z => z.id === d)?.title} onClick={() => { selectExactTask(d); a.setModes('flowView', 'flujo'); }}>{d}</button>}</For></div></Show>
        <h3>{t().id} · {a.real && t().phase ? faseTarea(t().phase!) : ST[t().state]}</h3>
        <For each={t().evidence}>{e => <div class="ev"><b class={e.state}>{e.state === 'ok' ? 'Verificada' : e.state === 'bad' ? 'Fallida' : 'Pendiente'}</b><span>{e.label}</span><em>{e.detail}</em></div>}</For>
        <Show when={t().state === 'done'}><button class="cx-f" onClick={() => a.openTool('entrega')}><CIcon name="entrega" size={15} /><span class="n">Revisar evidencia</span></button></Show>
        <Show when={t().tools.length}><div class="chips"><For each={t().tools}>{x => <code>{x}</code>}</For></div></Show>
      </>
    )}</Show>
  );

  const hasContent = createMemo(() =>
    domain().flatTree.length > 0 || tasks().length > 0 || domain().artifacts.length > 0,
  );

  return (
    <div class="tool flow" data-project-id={domain().projectId}>
      <nav class="fl-pes" aria-label="Vistas de Flow">
        <button classList={{ on: activeView() === 'lista' }} aria-pressed={activeView() === 'lista'} onClick={() => { setTreeMode(false); a.setModes('flowView', 'lista'); }}>Lista</button>
        <button classList={{ on: activeView() === 'flujo' }} aria-pressed={activeView() === 'flujo'} onClick={() => { setTreeMode(false); a.setModes('flowView', 'flujo'); }}>Flujo</button>
        <button classList={{ on: activeView() === 'arbol' }} aria-pressed={activeView() === 'arbol'} onClick={() => { setTreeMode(true); a.setModes('flowView', 'flujo'); }}>Árbol</button>
        <Show when={a.real}><button classList={{ on: activeView() === 'spec' }} aria-pressed={activeView() === 'spec'} onClick={() => { setTreeMode(false); a.setModes('flowView', 'spec'); }}>Especificación</button></Show>
        <Show when={activeView() === 'flujo' || activeView() === 'arbol'}>
          <div class="fh-counts">
            <Show when={count(['blocked', 'waiting'])}><span class="warn"><b>{count(['blocked', 'waiting'])}</b> te {count(['blocked', 'waiting']) === 1 ? 'espera' : 'esperan'}</span></Show>
            <span><b>{count(['running'])}</b> en marcha</span>
            <Show when={count(['error'])}><span class="bad"><b>{count(['error'])}</b> con error</span></Show>
            <span><b>{count(['done'])}</b> {count(['done']) === 1 ? 'cerrada' : 'cerradas'}</span>
          </div>
        </Show>
      </nav>

      <Show when={activeView() === 'spec'}><SpecView /></Show>
      <Show when={activeView() === 'lista'}><Registro app={a} cuerpo={CuerpoTarea} /></Show>
      <Show when={activeView() !== 'spec' && activeView() !== 'lista'}>
        <Show
          when={!domain().stale}
          fallback={
            <div class="empty-state center" data-flow-stale="true">
              <p>Sincronizando {a.project()?.name ?? 'proyecto'}…</p>
              <span>El snapshot cargado pertenece a otro proyecto; se esperan los datos propios.</span>
            </div>
          }
        >
          <Show
            when={hasContent()}
            fallback={
              <div class="empty-state center">
                <p>Sin plan en {a.project()?.name}</p>
                <span>Pide al Orquestador un plan desde la conversación; aparecerá aquí con cada agente en su carril.</span>
              </div>
            }
          >
            <div class="flow-body">
              <div class="flow-main">
                <Show when={activeView() === 'arbol'}>
                  <div class="flow-list" data-hilos-view="arbol">
                    <For each={domain().roots}>{root => <TreeBranch node={root} />}</For>
                    <Show when={domain().unlinkedTasks.length}>
                      <div class="hsec">Delegaciones sin sesión vinculada</div>
                      <For each={domain().unlinkedTasks}>{t => (
                        <button
                          class="fl-row"
                          classList={{ on: sel()?.id === t.id }}
                          data-hilo-tree-node="task"
                          data-task-id={t.id}
                          onClick={() => selectExactTask(t.id)}
                        >
                          <code>{t.id}</code>
                          <span class="fl-t">{t.title}</span>
                          <span>{agent(t.lane)?.name ?? t.lane}</span>
                          <span class={'st st-' + t.state}>{ST[t.state]}</span>
                          <span class="mono">{t.deps.join(', ') || '—'}</span>
                        </button>
                      )}</For>
                    </Show>
                    <Show when={domain().artifacts.length}>
                      <div class="hsec">Artifacts</div>
                      <For each={domain().artifacts}>{art => (
                        <button
                          class="fl-row"
                          classList={{ on: selectedArtifact()?.id === art.id }}
                          data-hilo-tree-node="artifact"
                          data-artifact-id={art.id}
                          onClick={() => selectExactArtifact(art.id)}
                        >
                          <code>ART</code>
                          <span class="fl-t">{art.name}</span>
                          <span>{art.kind}</span>
                          <span class="mono">{art.versions.length ? art.versions.join(', ') : 'sin rev.'}</span>
                          <span class="mono">{art.id}</span>
                        </button>
                      )}</For>
                    </Show>
                  </div>
                </Show>

                <Show when={activeView() === 'flujo'}>
                  <div class="tl" ref={box} data-hilos-view="flujo">
                    <Show when={domain().flatTree.length || domain().artifacts.length}>
                      <svg
                        class="tl-svg"
                        data-hilos-graph="true"
                        width={hierarchyLayout().width}
                        height={hierarchyLayout().height}
                        style={{ 'border-bottom': tasks().length ? '1px solid var(--line)' : 'none' }}
                      >
                        <For each={hierarchyLayout().nodes}>{item => {
                          const parentPos = () => (item.node.parentId ? hierarchyLayout().posBySession.get(item.node.parentId) : undefined);
                          return (
                            <Show when={parentPos()}>{pp => {
                              const x1 = pp().x + hierarchyLayout().NODE_W;
                              const y1 = pp().y + hierarchyLayout().NODE_H / 2;
                              const x2 = item.x;
                              const y2 = item.y + hierarchyLayout().NODE_H / 2;
                              const m = (x1 + x2) / 2;
                              return (
                                <path
                                  class="dep"
                                  data-hilo-edge="hierarchy"
                                  data-from={item.node.parentId!}
                                  data-to={item.node.id}
                                  d={`M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2} ${y2}`}
                                />
                              );
                            }}</Show>
                          );
                        }}</For>
                        <For each={hierarchyLayout().artNodes}>{item => {
                          const ownerPos = () => (item.art.ownerSessionId ? hierarchyLayout().posBySession.get(item.art.ownerSessionId) : undefined);
                          return (
                            <Show when={ownerPos()}>{op => {
                              const x1 = op().x + hierarchyLayout().NODE_W;
                              const y1 = op().y + hierarchyLayout().NODE_H / 2;
                              const x2 = item.x;
                              const y2 = item.y + hierarchyLayout().NODE_H / 2;
                              const m = (x1 + x2) / 2;
                              return (
                                <path
                                  class="dep"
                                  data-hilo-edge="artifact"
                                  data-from={item.art.ownerSessionId!}
                                  data-to={item.art.id}
                                  d={`M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2} ${y2}`}
                                />
                              );
                            }}</Show>
                          );
                        }}</For>
                        <For each={hierarchyLayout().nodes}>{item => (
                          <g
                            class={'task hilo s-' + item.node.session.state}
                            classList={{ sel: a.sessionId() === item.node.id || (focus()?.kind === 'session' && focus()?.id === item.node.id) }}
                            data-hilo-graph-node="session"
                            data-session-id={item.node.id}
                            data-depth={item.node.depth}
                            data-root-id={item.node.rootId}
                            style={{ cursor: 'pointer' }}
                            onClick={() => openExactSession(item.node.id)}
                          >
                            <rect x={item.x} y={item.y} width={hierarchyLayout().NODE_W} height={hierarchyLayout().NODE_H} rx="6" />
                            <text class="task-l" x={item.x + 10} y={item.y + 16}>
                              <tspan class="tid">{item.node.roleLabel}</tspan> {item.node.session.title}
                            </text>
                            <text class="lane-s" x={item.x + 10} y={item.y + 33}>
                              {item.node.session.agent} · {SESSION_ST[item.node.session.state] ?? item.node.session.state}
                            </text>
                            <g
                              class="hilo-split-act"
                              role="button"
                              tabindex="0"
                              aria-label={`Abrir ${item.node.session.title} en split`}
                              data-open-split="session"
                              data-open-split-view="flujo"
                              data-session-id={item.node.id}
                              style={{ cursor: 'pointer' }}
                              onClick={e => { e.stopPropagation(); openInSplitTarget({ kind: 'session', id: item.node.id }); }}
                              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openInSplitTarget({ kind: 'session', id: item.node.id }); } }}
                            >
                              <rect x={item.x + hierarchyLayout().NODE_W - 82} y={item.y + 21} width="74" height="18" rx="4" />
                              <text class="lane-s" x={item.x + hierarchyLayout().NODE_W - 45} y={item.y + 33} text-anchor="middle">Abrir en split</text>
                            </g>
                          </g>
                        )}</For>
                        <For each={hierarchyLayout().artNodes}>{item => (
                          <g
                            class="task s-idle"
                            classList={{ sel: selectedArtifact()?.id === item.art.id }}
                            data-hilo-graph-node="artifact"
                            data-artifact-id={item.art.id}
                            style={{ cursor: 'pointer' }}
                            onClick={() => selectExactArtifact(item.art.id)}
                          >
                            <rect x={item.x} y={item.y} width={hierarchyLayout().NODE_W} height={hierarchyLayout().NODE_H} rx="6" />
                            <text class="task-l" x={item.x + 10} y={item.y + 16}>
                              <tspan class="tid">ART</tspan> {item.art.name}
                            </text>
                            <text class="lane-s" x={item.x + 10} y={item.y + 30}>
                              {item.art.kind}
                            </text>
                          </g>
                        )}</For>
                      </svg>
                    </Show>

                    <Show when={tasks().length}>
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
                          return <g class="dec" classList={{ pending: pending() }} data-decision-id={t.id} onClick={() => selectExactTask(t.id)}>
                            <path d={`M${x(at())} ${TOP + LANE_H / 2 - 5} l5 5 -5 5 -5 -5z`} />
                            <text x={x(at()) + 9} y={TOP + LANE_H / 2 + (di() % 2 ? 17 : -7)}>{pending() ? (t.state === 'blocked' ? 'Permiso ' : 'Decide ') + t.id : 'Aceptaste ' + t.id}</text>
                          </g>;
                        }}</For>
                        <For each={lanes()}>{([id, name]) => <>
                          <text class="lane-l" x="14" y={laneY(id) + 0}>{name}{a.real ? '' : ' · ' + agent(id)?.model.replace('claude-', '').replace(/-(\d)-(\d)/, ' $1.$2')}</text>
                          <text class="lane-s" x="14" y={laneY(id) + 12}>{agent(id)?.role}</text>
                          <line class="lane-line" x1={LABEL_W} x2={x(T_MAX)} y1={laneY(id)} y2={laneY(id)} />
                        </>}</For>
                        <For each={tasks()}>{t => <For each={t.deps}>{d => { const dt = tasks().find(z => z.id === d); return <Show when={dt}><path class="dep" classList={{ hot: sel()?.id === t.id || sel()?.id === d }} d={depPath(dt!, t)} /></Show>; }}</For>}</For>
                        <For each={tasks()}>{t => (
                          <g
                            class={'task s-' + t.state}
                            classList={{ sel: sel()?.id === t.id }}
                            data-hilo-graph-node="task"
                            data-task-id={t.id}
                            data-session-id={t.sessionId ?? ''}
                            onClick={() => selectExactTask(t.id)}
                          >
                            <rect x={x(t.start)} y={taskY(t) - 5} width={Math.max(6, x(end(t)) - x(t.start))} height="10" rx="2" />
                            <text class="task-l" x={x(t.start)} y={taskY(t) - 10}><tspan class="tid">{t.id}</tspan> {t.title}</text>
                            <Show when={resolveSplitNavigation({ kind: 'task', id: t.id }, domain())}>{resolved => {
                              const actX = () => Math.max(x(end(t)), x(t.start) + 6) + 6;
                              return (
                                <g
                                  class="hilo-split-act"
                                  role="button"
                                  tabindex="0"
                                  aria-label={`Abrir ${t.id} en split`}
                                  data-open-split="task"
                                  data-open-split-view="flujo"
                                  data-task-id={t.id}
                                  data-session-id={resolved().sessionId}
                                  style={{ cursor: 'pointer' }}
                                  onClick={e => { e.stopPropagation(); openInSplitTarget({ kind: 'task', id: t.id }); }}
                                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openInSplitTarget({ kind: 'task', id: t.id }); } }}
                                >
                                  <rect x={actX()} y={taskY(t) - 9} width="74" height="18" rx="4" />
                                  <text class="lane-s" x={actX() + 37} y={taskY(t) + 3} text-anchor="middle">Abrir en split</text>
                                </g>
                              );
                            }}</Show>
                          </g>
                        )}</For>
                        {/* Larry · Git */}
                        <text class="sec-l" x="14" y={gitY() - 20}>Larry</text>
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
                            const gitLanes = () => [[g()?.upstream || 'remoto', g()?.behind ? `${g()!.behind} por detrás` : 'al día', 0], [g()?.branch || 'rama', `${g()?.ahead ?? 0} por delante${pr() ? ` · PR #${pr()!.n}` : ''}`, 1], ['CI', pr() ? 'comprobaciones de la PR' : 'sin PR abierta', 2]] as const;
                            return <>
                              <For each={gitLanes()}>{([n, sub, i]) => <>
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
                    </Show>
                  </div>
                  <Show when={tasks().length}>
                    <footer class="tl-foot">
                      <div class="seg-mini"><button classList={{ on: scale() === 'fit' }} onClick={() => setScale('fit')}>Ajustar</button><button classList={{ on: scale() === 1 }} onClick={() => setScale(1)}>100 %</button><button classList={{ on: scale() === 1.5 }} onClick={() => setScale(1.5)}>150 %</button></div>
                      <button class="ghost-txt" onClick={nowScroll}>Ir a ahora</button>
                      <span class="grow" />
                      <span class="lg"><i class="lg-run" />En marcha</span><span class="lg"><i class="lg-wait" />Te espera</span><span class="lg"><i class="lg-err" />Error</span><span class="lg"><i class="lg-done" />Cerrada</span>
                    </footer>
                  </Show>
                </Show>
              </div>

              <Show when={selectedArtifact()}>{art => (
                <aside class="task-detail" data-detail-kind="artifact" data-detail-id={art().id}>
                  <h2><code>ART</code> {art().name}</h2>
                  <p class="td-meta">{art().kind} · <span class="mono">{art().id}</span></p>
                  <Show when={art().versions.length}>
                    <h4>{a.real ? 'Revisión' : 'Versiones'}</h4>
                    <div class="chips"><For each={art().versions}>{v => <code>{v}</code>}</For></div>
                  </Show>
                  <div class="td-box">
                    <b>Artifact del proyecto</b>
                    <span>{art().url ? art().url : 'Sin URL registrada.'}</span>
                    <div class="row">
                      <button class="btn solid" onClick={() => openArtifactInStudio(art().id)}>Abrir en Studio</button>
                    </div>
                  </div>
                </aside>
              )}</Show>

              <Show when={!selectedArtifact() && selectedSession()}>{s => (
                <aside class="task-detail" data-detail-kind="session" data-detail-id={s().id}>
                  <h2><code>{s().parentId ? 'HILO' : 'RAÍZ'}</code> {s().title}</h2>
                  <p class="td-state"><span class={'st st-' + s().state}>◆ {SESSION_ST[s().state] ?? s().state}</span></p>
                  <p class="td-meta">{s().agent} · <span class="mono">{s().model ?? s().agent}</span> · <span class="mono">{s().id}</span></p>
                  <div class="td-box">
                    <b>Sesión en el dominio de {a.project()?.name}</b>
                    <span>{s().parentId ? `Subhilo de ${domain().sessionById.get(s().parentId!)?.title ?? s().parentId}` : 'Sesión raíz'}</span>
                    <div class="row">
                      <button class="btn solid" onClick={() => openExactSession(s().id)}>Abrir conversación</button>
                      <button
                        type="button"
                        class="btn quiet"
                        data-open-split="session"
                        data-open-split-view="inspector"
                        data-session-id={s().id}
                        onClick={() => openInSplitTarget({ kind: 'session', id: s().id })}
                      >
                        Abrir en split
                      </button>
                    </div>
                  </div>
                </aside>
              )}</Show>

              <Show when={!selectedArtifact() && !selectedSession() && sel()}>{t => {
                const s = () => (t().sessionId ? domain().sessionById.get(t().sessionId!) : undefined);
                return (
                  <aside class="task-detail" data-detail-kind="task" data-detail-id={t().id}>
                    <h2><code>{t().id}</code> {t().title}</h2>
                    <p class="td-state"><span class={'st st-' + t().state}>◆ {ST[t().state]}</span></p>
                    <p class="td-meta">{agent(t().lane)?.name} · {agent(t().lane)?.role} · <span class="mono">{t().model}</span></p>
                    <Show when={s()}>{owner => (
                      <div class="row">
                        <button class="prov" onClick={() => openExactSession(owner().id)}><CIcon name="thread" size={12} />{owner().parentId ? 'Hilo' : 'Sesión'} «{owner().title}»</button>
                        <button
                          type="button"
                          class="btn quiet sm"
                          data-open-split="task"
                          data-open-split-view="inspector"
                          data-task-id={t().id}
                          data-session-id={owner().id}
                          onClick={() => openInSplitTarget({ kind: 'task', id: t().id })}
                        >
                          Abrir en split
                        </button>
                      </div>
                    )}</Show>
                    <div class={'td-box s-' + t().state}>
                      <Show when={t().state === 'blocked'}>
                        <b>Necesita tu permiso para seguir.</b><Show when={!a.real} fallback={<span>Revísalo en su conversación.</span>}><span>Ejecutar migración 0042 en ~/.filigranas/permisos.db · sólo este proyecto.</span></Show>
                        <div class="row"><Show when={a.real} fallback={<><button class="btn solid" onClick={() => a.respond('m16', true)}>Permitir</button><button class="btn quiet" onClick={() => a.respond('m16', false)}>Denegar</button></>}><Show when={s()}><button class="btn solid" onClick={() => openTaskSession(t())}>Abrir conversación</button></Show></Show></div>
                      </Show>
                      <Show when={t().state === 'waiting'}>
                        <b>{a.real ? faseTarea(t().phase ?? 'blocked') + '.' : 'Espera una decisión tuya.'}</b><span>{a.real ? t().instructions : '¿Proxy completo de Cloudflare o sólo DNS?'}</span>
                        <div class="row"><Show when={a.real && t().phase === 'paused_quota'}><button class="btn solid" disabled={!!t().retryBlock} title={t().retryBlock} onClick={() => void a.api.retryTask?.(t().id)}>Reintentar</button></Show><Show when={s()}><button class="btn solid" onClick={() => openTaskSession(t())}>Responder en el hilo</button></Show></div>
                      </Show>
                      <Show when={t().state === 'error'}>
                        <b>La ejecución terminó con error.</b><Show when={a.real} fallback={<span>{t().evidence[0]?.detail}</span>}><TextoResultado r={resultado} /></Show><Show when={a.real && t().retryBlock}><span>{t().retryBlock}</span></Show>
                        <div class="row"><Show when={a.real} fallback={<button class="btn solid" onClick={() => a.toast({ tone: 'info', title: 'Reintentando ' + t().id, detail: agent(t().lane)?.name })}>Reintentar</button>}><button class="btn solid" disabled={!!t().retryBlock} title={t().retryBlock} onClick={() => void a.api.retryTask?.(t().id)}>Reintentar</button></Show><Show when={s()}><button class="btn quiet" onClick={() => openTaskSession(t())}>Abrir conversación</button></Show></div>
                      </Show>
                      <Show when={t().state === 'running'}>
                        <b>{a.real && t().phase === 'verifying' ? 'En verificación.' : `${agent(t().lane)?.name ?? 'Alguien'} está trabajando.`}</b><Show when={a.real} fallback={<span>{t().evidence[0]?.detail}</span>}><Show when={t().phase === 'verifying'}><TextoResultado r={resultado} /></Show></Show><Show when={a.real && t().phase === 'verifying' && t().acceptBlock}><span>{t().acceptBlock}</span></Show>
                        <div class="row"><Show when={a.real && t().phase === 'verifying'}><button class="btn solid" disabled={!!t().acceptBlock} title={t().acceptBlock} onClick={() => void a.api.acceptTask?.(t().id)}>Aceptar</button></Show><Show when={s()}><button class="btn quiet" onClick={() => openTaskSession(t())}>Seguir en directo</button></Show></div>
                      </Show>
                      <Show when={t().state === 'done'}>
                        <b>Ejecución terminada.</b><Show when={a.real} fallback={<span>Resultado: {t().result}</span>}><TextoResultado r={resultado} /><Show when={t().criteria}><span>Criterios: {t().criteria}</span></Show></Show>
                        <div class="row"><Show when={!a.real}><button class="btn solid" onClick={() => a.toast({ tone: 'ok', title: 'Revisión aceptada', detail: t().id })}>Aceptar</button></Show><button class="btn quiet" onClick={() => a.openTool('entrega')}>Revisar evidencia</button><Show when={s()}><button class="btn quiet" onClick={() => openTaskSession(t())}>Pedir corrección</button></Show></div>
                      </Show>
                      <Show when={t().state === 'idle'}><b>Pendiente.</b><span>Empieza cuando terminen {t().deps.join(' y ')}.</span></Show>
                    </div>
                    <h4>Evidencias</h4>
                    <Show when={!a.real} fallback={<EvidenciaTarea r={resultado} tarea={t()} />}><For each={t().evidence} fallback={<p class="quiet">Aún no hay evidencias.</p>}>{e => <div class="ev"><b class={e.state}>{e.state === 'ok' ? 'Verificada' : e.state === 'bad' ? 'Fallida' : 'Pendiente'}</b><span>{e.label}</span><em>{e.detail}</em></div>}</For></Show>
                    <h4>Instrucciones</h4><p class="td-p">{t().instructions}</p>
                    <h4>Herramientas</h4><div class="chips"><For each={t().tools}>{x => <code>{x}</code>}</For></div>
                    <Show when={t().deps.length}><h4>Depende de</h4><div class="chips"><For each={t().deps}>{d => <button class="chip-soft" onClick={() => selectExactTask(d)}>{d}</button>}</For></div></Show>
                  </aside>
                );
              }}</Show>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
