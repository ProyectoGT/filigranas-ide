// Vista Actividad · Flow completo (Lista/Tablero, Cronología y Grafo de Dependencias),
// Especificación viva y Pulso Jev en modo solo lectura (`observe_only`).
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { JevPulsoPanel } from '../../ui/components/JevPulsoPanel';
import { projectDecisionsToPulso } from '../../ui/jevContracts';
import { appState } from '../store';

type FlowFilter = 'all' | 'pending' | 'in_progress' | 'done';
type FlowMode = 'lista' | 'cronologia' | 'dependencias';

export const ActividadView: Component = () => {
  const [filter, setFilter] = createSignal<FlowFilter>('all');
  const [mode, setMode] = createSignal<FlowMode>('lista');

  const filteredTasks = createMemo(() => {
    const f = filter();
    if (f === 'all') return appState.tasks;
    return appState.tasks.filter((t) => {
      const s = (t.status ?? '').toLowerCase();
      if (f === 'done') return s === 'done' || s === 'completed';
      if (f === 'in_progress') return s === 'running' || s === 'in_progress' || s === 'active';
      return s === 'pending' || s === 'todo' || s === 'queued';
    });
  });

  // Posiciones para el grafo SVG de dependencias
  const depNodes = createMemo(() =>
    filteredTasks().slice(0, 12).map((t, idx) => ({
      task: t,
      x: 70 + (idx % 3) * 190,
      y: 44 + Math.floor(idx / 3) * 76,
    })),
  );

  return (
    <section class="view actividad-view" aria-label="Actividad y Flow">
      <header class="view-head">
        <div>
          <h1 style={{ 'font-family': 'var(--serif)', 'font-weight': 400, 'font-size': '32px' }}>
            Actividad &amp; Flow
          </h1>
          <p class="muted">
            Tareas, cronología, dependencias, especificación viva y Pulso Jev en solo lectura.
          </p>
        </div>
        <div class="row-actions">
          <div class="seg" role="tablist" aria-label="Vista de Flow">
            {([
              ['lista', 'Lista'],
              ['cronologia', 'Cronología'],
              ['dependencias', 'Dependencias'],
            ] as [FlowMode, string][]).map(([m, label]) => (
              <button
                type="button"
                role="tab"
                aria-selected={mode() === m}
                class={mode() === m ? 'on' : ''}
                onClick={() => setMode(m)}
              >
                {label}
              </button>
            ))}
          </div>

          <div class="seg" role="tablist" aria-label="Filtro de estado de tareas">
            {(['all', 'pending', 'in_progress', 'done'] as FlowFilter[]).map((f) => (
              <button
                type="button"
                role="tab"
                aria-selected={filter() === f}
                class={filter() === f ? 'on' : ''}
                onClick={() => setFilter(f)}
              >
                {f === 'all' ? 'Todas' : f === 'pending' ? 'Pendientes' : f === 'in_progress' ? 'En curso' : 'Hechas'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div class="two-col">
        <article class="card">
          <div class="card-head">
            <span class="card-kicker mono">
              {mode() === 'lista'
                ? `TAREAS (${filteredTasks().length})`
                : mode() === 'cronologia'
                  ? `CRONOLOGÍA (${filteredTasks().length})`
                  : `GRAFO DE DEPENDENCIAS (${depNodes().length})`}
            </span>
          </div>

          <Show
            when={filteredTasks().length > 0}
            fallback={<p class="muted">Sin tareas en esta categoría para el proyecto activo.</p>}
          >
            <Show when={mode() === 'lista'}>
              <div class="stack-sm">
                <For each={filteredTasks()}>
                  {(task) => (
                    <div class="task-row">
                      <span
                        class={`led ${
                          task.status === 'done' ? 'ok' : task.status === 'running' ? 'run' : 'dec'
                        }`}
                      />
                      <div class="task-main">
                        <strong>T-{task.id} · {task.title}</strong>
                        <Show when={task.goal}>
                          <p class="muted">{task.goal}</p>
                        </Show>
                      </div>
                      <span class="mono badge">{task.status}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <Show when={mode() === 'cronologia'}>
              <div class="stack-sm">
                <For each={filteredTasks()}>
                  {(task, idx) => {
                    const pct = () =>
                      task.status === 'done' ? 100 : task.status === 'running' ? 62 : 22 + ((idx() * 17) % 30);
                    return (
                      <div class="task-row">
                        <span class="mono muted" style={{ width: '44px' }}>T-{task.id}</span>
                        <span style={{ width: '160px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                          {task.title}
                        </span>
                        <div class="timeline-bar-track">
                          <div
                            class={`timeline-bar-fill ${task.status === 'done' ? 'done' : ''}`}
                            style={{ width: `${pct()}%` }}
                          />
                        </div>
                        <span class="mono muted">{pct()}%</span>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>

            <Show when={mode() === 'dependencias'}>
              <svg class="atlas-svg" viewBox="0 0 600 320" role="img" aria-label="Grafo de dependencias de tareas">
                <For each={depNodes()}>
                  {(node) => (
                    <For each={node.task.dependencies ?? []}>
                      {(depId) => {
                        const target = depNodes().find((n) => n.task.id === depId);
                        return (
                          <Show when={target}>
                            {(t) => (
                              <line
                                class="atlas-link"
                                x1={t().x}
                                y1={t().y}
                                x2={node.x}
                                y2={node.y}
                              />
                            )}
                          </Show>
                        );
                      }}
                    </For>
                  )}
                </For>
                <For each={depNodes()}>
                  {(node) => (
                    <g class="atlas-node" transform={`translate(${node.x},${node.y})`}>
                      <rect x="-78" y="-18" width="156" height="36" rx="8" fill="var(--paper)" stroke="var(--hair)" />
                      <circle cx="-64" cy="0" r="4" />
                      <text x="-54" y="4" font-size="11">
                        {`T-${node.task.id} ${node.task.title.slice(0, 14)}`}
                      </text>
                    </g>
                  )}
                </For>
              </svg>
            </Show>
          </Show>
        </article>

        <div class="stack-md">
          <article class="card">
            <div class="card-head">
              <span class="card-kicker mono">ESPECIFICACIÓN VIVA</span>
              <span class="mono muted">
                {appState.engineeringSnapshot?.workspace.mode ?? 'direct'}
              </span>
            </div>
            <Show
              when={appState.engineeringSnapshot}
              fallback={<p class="muted">Sin contrato de ingeniería activo en este proyecto.</p>}
            >
              {(snap) => (
                <div class="stack-sm">
                  <div class="spec-stats mono">
                    <span>Requisitos: {snap().counters.totalRequirements}</span>
                    <span>Criterios: {snap().counters.requiredCriteria}/{snap().counters.totalCriteria}</span>
                    <span>Decisiones: {snap().counters.acceptedDecisions}</span>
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

          <article class="card">
            <JevPulsoPanel
              encargos={[]}
              pulso={projectDecisionsToPulso(appState.jevDecisions, 10)}
            />
          </article>
        </div>
      </div>
    </section>
  );
};
