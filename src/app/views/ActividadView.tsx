// Vista Actividad & Flow · Contraluz VI fiel (especimen.js L3063–3076 + contraluz.css L482, L1430–1512):
// Cabecera .act-head con .act-meter, lectura Trabajo (Flujo SVG con zoom, Lista, Cronología) vs Cambios (Entrega + Larry + Diff),
// panel derecho con ficha de tarea seleccionada, Especificación viva y Pulso Jev real.
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import type { Task } from '../../ipc';
import { unifiedDiff } from '../../unifiedDiff';
import { JevPulsoPanel } from '../../ui/components/JevPulsoPanel';
import { projectDecisionsToPulso } from '../../ui/jevContracts';
import { appActions, appState } from '../store';
import { Icon } from '../components/Icons';

type ActReading = 'trabajo' | 'cambios';
type WorkRep = 'flujo' | 'lista' | 'crono';
type FlowFilter = 'all' | 'pending' | 'in_progress' | 'done';
type FlowZoom = 'fit' | 1 | 1.5;

function taskBucket(status: string | undefined): 'you' | 'run' | 'wait' | 'done' {
  const s = (status ?? '').toLowerCase();
  if (s === 'done' || s === 'completed' || s === 'accepted' || s === 'delivered') return 'done';
  if (s === 'running' || s === 'in_progress' || s === 'active') return 'run';
  if (s === 'review' || s === 'awaiting_approval' || s === 'permission') return 'you';
  return 'wait';
}

export const ActividadView: Component = () => {
  const reading = () => appState.actividadReading;
  const setReading = (r: ActReading) => appActions.setActividadReading(r);
  const [rep, setRep] = createSignal<WorkRep>('flujo');
  const filter = () => appState.actividadFilter;
  const setFilter = (f: FlowFilter) => appActions.setActividadFilter(f);
  const [zoom, setZoom] = createSignal<FlowZoom>('fit');
  const [selectedTaskId, setSelectedTaskId] = createSignal<number | null>(null);

  const activeProjectName = createMemo(
    () => appState.projects.find((p) => p.path === appState.activeProject)?.name ?? 'Proyecto local',
  );

  const counters = createMemo(() => {
    let you = 0;
    let run = 0;
    let wait = 0;
    let done = 0;
    for (const t of appState.tasks) {
      const b = taskBucket(t.status);
      if (b === 'you') you += 1;
      else if (b === 'run') run += 1;
      else if (b === 'done') done += 1;
      else wait += 1;
    }
    you += Object.values(appState.permissionsBySession).reduce((n, l) => n + l.length, 0);
    return { you, run, wait, done };
  });

  const filteredTasks = createMemo(() => {
    const f = filter();
    if (f === 'all') return appState.tasks;
    return appState.tasks.filter((t) => {
      const b = taskBucket(t.status);
      if (f === 'done') return b === 'done';
      if (f === 'in_progress') return b === 'run';
      return b === 'wait' || b === 'you';
    });
  });

  const selectedTask = createMemo<Task | null>(() => {
    const list = filteredTasks();
    if (!list.length) return null;
    const id = selectedTaskId();
    return list.find((t) => t.id === id) ?? list[0];
  });

  // Posiciones deterministas por columnas de estado para el lienzo Flow SVG
  const flowNodes = createMemo(() => {
    const list = filteredTasks().slice(0, 18);
    const colOrder: Record<'wait' | 'run' | 'you' | 'done', number> = {
      wait: 0,
      run: 1,
      you: 2,
      done: 3,
    };
    const colCounts = [0, 0, 0, 0];
    return list.map((task) => {
      const b = taskBucket(task.status);
      const col = colOrder[b];
      const row = colCounts[col]++;
      return {
        task,
        bucket: b,
        x: 130 + col * 230,
        y: 66 + row * 78,
      };
    });
  });

  const svgHeight = createMemo(() => {
    const maxY = flowNodes().reduce((m, n) => Math.max(m, n.y), 220);
    return Math.max(340, maxY + 70);
  });

  const activePlan = createMemo(() => appState.plans[0] ?? null);

  return (
    <section class="act" aria-label="Actividad y Flow">
      {/* ═══ Cabecera Contraluz VI (.act-head + .act-meter) ═══ */}
      <header class="act-head">
        <div class="ttl">
          <b>{activePlan()?.title ?? `Actividad · ${activeProjectName()}`}</b>
          <span>
            {activePlan()
              ? `Plan activo · ${activePlan()!.progress.done}/${activePlan()!.progress.total} completadas`
              : `${activeProjectName()} · ${appState.engineeringSnapshot?.workspace.mode ?? 'direct'}`}
          </span>
        </div>

        <div class="act-meter" aria-label="Estado del plan">
          <span>
            <span class="led dec" aria-hidden="true" />
            <b class="num">{counters().you}</b> te esperan
          </span>
          <span>
            <span class="led run" aria-hidden="true" />
            <b class="num">{counters().run}</b> en marcha
          </span>
          <span>
            <span class="led" aria-hidden="true" />
            <b class="num">{counters().wait}</b> en espera
          </span>
          <span>
            <span class="led ok" aria-hidden="true" />
            <b class="num">{counters().done}</b> cerradas
          </span>
        </div>

        <div class="seg" role="tablist" aria-label="Lectura de actividad">
          <button
            type="button"
            role="tab"
            aria-selected={reading() === 'trabajo'}
            class={reading() === 'trabajo' ? 'on' : ''}
            onClick={() => setReading('trabajo')}
          >
            Trabajo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reading() === 'cambios'}
            class={reading() === 'cambios' ? 'on' : ''}
            onClick={() => setReading('cambios')}
          >
            Cambios
            <Show when={(appState.gitStatus?.changes?.length ?? 0) > 0}>
              <span class="mono">({appState.gitStatus?.changes.length})</span>
            </Show>
          </button>
        </div>

        <Show when={reading() === 'trabajo'}>
          <div class="seg" role="radiogroup" aria-label="Representación del trabajo">
            {(
              [
                ['flujo', 'Flujo'],
                ['lista', 'Lista'],
                ['crono', 'Cronología'],
              ] as [WorkRep, string][]
            ).map(([k, label]) => (
              <button
                type="button"
                role="radio"
                aria-checked={rep() === k}
                class={rep() === k ? 'on' : ''}
                onClick={() => setRep(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </Show>
      </header>

      {/* ═══ LECTURA: TRABAJO (Flow SVG / Lista / Cronología + Ficha derecha) ═══ */}
      <Show when={reading() === 'trabajo'}>
        <div class="act-split">
          <div class="act-main-pane">
            {/* Filtro de estado */}
            <div class="act-subbar">
              <div class="seg" role="tablist" aria-label="Filtro de estado">
                {(['all', 'pending', 'in_progress', 'done'] as FlowFilter[]).map((f) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter() === f}
                    class={filter() === f ? 'on' : ''}
                    onClick={() => setFilter(f)}
                  >
                    {f === 'all'
                      ? `Todas (${appState.tasks.length})`
                      : f === 'pending'
                        ? 'En espera'
                        : f === 'in_progress'
                          ? 'En marcha'
                          : 'Cerradas'}
                  </button>
                ))}
              </div>
              <span class="mono muted" style={{ 'font-size': '11px' }}>
                {appState.gitStatus?.branch ? `rama ${appState.gitStatus.branch}` : 'local'}
              </span>
            </div>

            {/* Vista 1: Lienzo Flow SVG sobre papel milimetrado (.flow-wrap) */}
            <Show when={rep() === 'flujo'}>
              <div class={`flow-wrap ${zoom() === 'fit' ? 'fit' : 'fixed'}`}>
                <Show
                  when={flowNodes().length > 0}
                  fallback={
                    <div class="flow-empty">
                      <p class="muted">
                        Sin tareas registradas en esta vista. Cuando un plan o encargo cree tareas aparecerán aquí con sus dependencias.
                      </p>
                      <button
                        type="button"
                        class="btn"
                        onClick={() => appActions.setDestination('workbench')}
                      >
                        Ir a Workbench
                      </button>
                    </div>
                  }
                >
                  <svg
                    class="flow"
                    viewBox={`0 0 960 ${svgHeight()}`}
                    style={zoom() === 'fit' ? undefined : { width: `${960 * (zoom() as number)}px` }}
                    role="group"
                    aria-label="Flujo del trabajo: tareas, estados y dependencias"
                  >
                    {/* Columnas de estado */}
                    {(
                      [
                        [130, 'EN ESPERA'],
                        [360, 'EN MARCHA'],
                        [590, 'TE ESPERA'],
                        [820, 'CERRADAS'],
                      ] as [number, string][]
                    ).map(([cx, title]) => (
                      <>
                        <line class="f-grid" x1={cx - 100} y1="16" x2={cx - 100} y2={svgHeight() - 12} />
                        <text class="f-col-lbl" x={cx} y="24" text-anchor="middle">
                          {title}
                        </text>
                      </>
                    ))}

                    {/* Aristas de dependencias reales */}
                    <For each={flowNodes()}>
                      {(node) => (
                        <For each={node.task.dependencies ?? []}>
                          {(depId) => {
                            const src = flowNodes().find((n) => n.task.id === depId);
                            return (
                              <Show when={src}>
                                {(s) => (
                                  <path
                                    class="f-edge"
                                    d={`M ${s().x + 92} ${s().y} C ${(s().x + node.x) / 2} ${s().y}, ${(s().x + node.x) / 2} ${node.y}, ${node.x - 92} ${node.y}`}
                                  />
                                )}
                              </Show>
                            );
                          }}
                        </For>
                      )}
                    </For>

                    {/* Nodos de tarea interactivos */}
                    <For each={flowNodes()}>
                      {(node) => {
                        const isSel = () => selectedTask()?.id === node.task.id;
                        return (
                          <g
                            class={`f-node st-${node.bucket} ${isSel() ? 'sel' : ''}`}
                            transform={`translate(${node.x},${node.y})`}
                            tabIndex={0}
                            role="button"
                            aria-label={`Tarea T-${node.task.id}: ${node.task.title}`}
                            onClick={() => setSelectedTaskId(node.task.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedTaskId(node.task.id);
                              }
                            }}
                          >
                            <rect x="-92" y="-22" width="184" height="44" rx="8" />
                            <circle class="f-dot" cx="-76" cy="0" r="4" />
                            <text class="f-id" x="-64" y="-5">
                              T-{node.task.id} · {node.task.status}
                            </text>
                            <text class="f-tt" x="-64" y="11">
                              {node.task.title.length > 20
                                ? `${node.task.title.slice(0, 19)}…`
                                : node.task.title}
                            </text>
                          </g>
                        );
                      }}
                    </For>
                  </svg>
                </Show>
              </div>

              <div class="flow-legend">
                <div class="seg sm flow-zoom" role="radiogroup" aria-label="Escala del flujo">
                  {(
                    [
                      ['fit', 'Ajustar'],
                      [1, '100 %'],
                      [1.5, '150 %'],
                    ] as [FlowZoom, string][]
                  ).map(([v, lbl]) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={zoom() === v}
                      class={zoom() === v ? 'on' : ''}
                      onClick={() => setZoom(v)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <span><span class="led run" /> En marcha</span>
                <span><span class="led dec" /> Te espera</span>
                <span><span class="led" /> En espera</span>
                <span><span class="led ok" /> Cerrada</span>
                <span class="fl-pencil">Hilos = dependencias declaradas</span>
              </div>
            </Show>

            {/* Vista 2: Lista editorial (.krow) */}
            <Show when={rep() === 'lista'}>
              <div class="act-list-pane">
                <Show
                  when={filteredTasks().length > 0}
                  fallback={<p class="muted" style={{ padding: '20px' }}>Sin tareas en esta categoría.</p>}
                >
                  <For each={filteredTasks()}>
                    {(task) => {
                      const b = taskBucket(task.status);
                      return (
                        <button
                          type="button"
                          class={`krow ${selectedTask()?.id === task.id ? 'sel' : ''}`}
                          onClick={() => setSelectedTaskId(task.id)}
                        >
                          <span class={`led ${b === 'done' ? 'ok' : b === 'run' ? 'run' : b === 'you' ? 'dec' : ''}`} />
                          <span class="krow-main">
                            <span class="tt">T-{task.id} · {task.title}</span>
                            <span class="sb">{task.goal || task.status}</span>
                          </span>
                          <span class="meta mono">{task.status}</span>
                        </button>
                      );
                    }}
                  </For>
                </Show>
              </div>
            </Show>

            {/* Vista 3: Cronología real de tareas y eventos */}
            <Show when={rep() === 'crono'}>
              <div class="act-list-pane">
                <Show
                  when={filteredTasks().length > 0 || appState.homeActivity.length > 0}
                  fallback={<p class="muted" style={{ padding: '20px' }}>Sin eventos cronológicos registrados.</p>}
                >
                  <ul class="act-timeline">
                    <For each={filteredTasks()}>
                      {(task) => {
                        const b = taskBucket(task.status);
                        return (
                          <li>
                            <span class="tm mono">T-{task.id}</span>
                            <span class={`tl-dot ${b}`} />
                            <button
                              type="button"
                              class={selectedTask()?.id === task.id ? 'sel' : ''}
                              onClick={() => setSelectedTaskId(task.id)}
                            >
                              <strong>{task.title}</strong>
                              <span class="muted"> · {task.status}</span>
                            </button>
                          </li>
                        );
                      }}
                    </For>
                    <For each={appState.homeActivity.slice(0, 10)}>
                      {(ev) => (
                        <li>
                          <span class="tm mono">
                            {new Date(ev.timestampMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span class="tl-dot done" />
                          <span>
                            <strong>{ev.title}</strong>
                            <Show when={ev.detail}>
                              <span class="muted"> · {ev.detail}</span>
                            </Show>
                          </span>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            </Show>
          </div>

          {/* ═══ Panel derecho: Ficha de tarea + Especificación viva + Pulso Jev (.amp) ═══ */}
          <aside class="act-detail-pane">
            <Show when={selectedTask()}>
              {(t) => (
                <article class="amp act-card">
                  <div class="amp-plate">
                    <span>TAREA · T-{t().id}</span>
                    <span class="mono">{t().status.toUpperCase()}</span>
                  </div>
                  <h3>{t().title}</h3>
                  <Show when={t().goal}>
                    <p class="muted" style={{ margin: '6px 0 10px', 'font-size': '13px', 'line-height': 1.5 }}>
                      {t().goal}
                    </p>
                  </Show>
                  <Show when={(t().dependencies?.length ?? 0) > 0}>
                    <p class="mono muted" style={{ margin: '0 0 10px', 'font-size': '11px' }}>
                      Depende de: {(t().dependencies ?? []).map((d) => `T-${d}`).join(', ')}
                    </p>
                  </Show>
                  <div class="row-actions">
                    <button
                      type="button"
                      class="btn sm"
                      onClick={() => appActions.setDestination('workbench')}
                    >
                      Abrir en Workbench
                    </button>
                  </div>
                </article>
              )}
            </Show>

            <article class="amp act-card">
              <div class="amp-plate">
                <span>ESPECIFICACIÓN VIVA</span>
                <span class="mono">{appState.engineeringSnapshot?.workspace.mode ?? 'direct'}</span>
              </div>
              <Show
                when={appState.engineeringSnapshot}
                fallback={<p class="muted" style={{ margin: '8px 0 0', 'font-size': '12.5px' }}>Sin contrato de ingeniería activo en este proyecto.</p>}
              >
                {(snap) => (
                  <div class="stack-sm" style={{ 'margin-top': '10px' }}>
                    <div class="spec-stats mono">
                      <span>Req: {snap().counters.totalRequirements}</span>
                      <span>Criterios: {snap().counters.requiredCriteria}/{snap().counters.totalCriteria}</span>
                      <span>Dec: {snap().counters.acceptedDecisions}</span>
                    </div>
                    <For each={snap().decisions.slice(0, 4)}>
                      {(dec) => (
                        <div class="attn-row">
                          <span class="led tool" />
                          <div class="attn-text">
                            <strong>{dec.title}</strong>
                            <span class="muted">{dec.status}</span>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                )}
              </Show>
            </article>

            <article class="amp act-card">
              <JevPulsoPanel
                encargos={[]}
                pulso={projectDecisionsToPulso(appState.jevDecisions, 10)}
              />
            </article>
          </aside>
        </div>
      </Show>

      {/* ═══ LECTURA: CAMBIOS / ENTREGA (Git status + Larry + Diff unificado) ═══ */}
      <Show when={reading() === 'cambios'}>
        <div class="act-split">
          <div class="act-main-pane" style={{ padding: '16px 20px', overflow: 'auto' }}>
            <div class={`e3-dlv ${(appState.gitStatus?.changes?.length ?? 0) === 0 ? 'ok' : ''}`} role="status">
              <Icon name={(appState.gitStatus?.changes?.length ?? 0) === 0 ? 'check' : 'shield'} size={15} />
              <div style={{ flex: 1 }}>
                <strong>
                  {(appState.gitStatus?.changes?.length ?? 0) === 0
                    ? 'Árbol limpio · listo para integrar'
                    : `${appState.gitStatus?.changes.length} archivo(s) con cambios en ${appState.gitStatus?.branch ?? 'rama actual'}`}
                </strong>
                <p class="muted" style={{ margin: '2px 0 0', 'font-size': '11.5px' }}>
                  Publicar o fusionar sigue siendo siempre tu decisión explícita.
                </p>
              </div>
              <div class="row-actions">
                <button
                  type="button"
                  class="btn sm"
                  onClick={() => void appActions.proposeLarryCommits()}
                >
                  Proponer commits (Larry)
                </button>
                <Show when={appState.larryPlan}>
                  <button
                    type="button"
                    class="btn sm primary"
                    onClick={() => void appActions.applyLarryCommits()}
                  >
                    Crear commits ({appState.larryPlan?.commits.length ?? 0})
                  </button>
                </Show>
              </div>
            </div>

            <Show when={appState.larryPlan}>
              {(plan) => (
                <article class="amp act-card" style={{ 'margin-top': '12px' }}>
                  <div class="amp-plate">
                    <span>PLAN LARRY</span>
                    <span class="mono">{plan().branch}</span>
                  </div>
                  <div class="stack-sm" style={{ 'margin-top': '8px' }}>
                    <For each={plan().commits}>
                      {(c) => (
                        <div class="mono" style={{ 'font-size': '12px' }}>
                          <strong>{c.message}</strong> ({c.files.length} archivos)
                        </div>
                      )}
                    </For>
                  </div>
                </article>
              )}
            </Show>

            <Show when={appState.activeDiffTexts}>
              {(diff) => {
                const rows = () => unifiedDiff(diff().old, diff().new).rows.slice(0, 260);
                return (
                  <div class="diff-table mono" style={{ 'margin-top': '14px' }} aria-label={`Diff de ${appState.activeDiffFile}`}>
                    <For each={rows()}>
                      {(r) => (
                        <div class={`diff-line ${r.type === 'added' ? 'add' : r.type === 'removed' ? 'del' : ''}`}>
                          <span class="diff-ln">{r.original ?? ''}</span>
                          <span class="diff-ln">{r.modified ?? ''}</span>
                          <span>{r.type === 'added' ? '+' : r.type === 'removed' ? '-' : ' '}{r.text}</span>
                        </div>
                      )}
                    </For>
                  </div>
                );
              }}
            </Show>
          </div>

          <aside class="act-detail-pane">
            <article class="amp act-card">
              <div class="amp-plate">
                <span>ARCHIVOS MODIFICADOS</span>
                <span class="mono">{appState.gitStatus?.changes.length ?? 0}</span>
              </div>
              <Show
                when={(appState.gitStatus?.changes?.length ?? 0) > 0}
                fallback={<p class="muted" style={{ margin: '10px 0 0', 'font-size': '12.5px' }}>Sin cambios sin confirmar.</p>}
              >
                <div class="stack-sm" style={{ 'margin-top': '10px' }}>
                  <For each={appState.gitStatus?.changes ?? []}>
                    {(ch) => (
                      <button
                        type="button"
                        class={`krow ${appState.activeDiffFile === ch.path ? 'sel' : ''}`}
                        onClick={() => void appActions.openFileDiff(ch.path)}
                      >
                        <span class="mono badge">{ch.status}</span>
                        <span class="krow-main">
                          <span class="tt mono">{ch.path}</span>
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </article>
          </aside>
        </div>
      </Show>
    </section>
  );
};
