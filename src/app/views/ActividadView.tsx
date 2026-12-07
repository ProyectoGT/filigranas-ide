// Vista Actividad · Flow, Living Spec / Decisiones / Evidencias y Pulso Jev solo lectura.
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { JevPulsoPanel } from '../../ui/components/JevPulsoPanel';
import { projectDecisionsToPulso } from '../../ui/jevContracts';
import { appState } from '../store';

type FlowFilter = 'all' | 'pending' | 'in_progress' | 'done';

export const ActividadView: Component = () => {
  const [filter, setFilter] = createSignal<FlowFilter>('all');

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

  return (
    <section class="view actividad-view" aria-label="Actividad y Flow">
      <header class="view-head">
        <div>
          <h1>Actividad & Flow</h1>
          <p class="muted">
            Tareas, planes, especificación viva y telemetría Jev en modo solo lectura.
          </p>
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
      </header>

      <div class="two-col">
        <article class="card">
          <div class="card-head">
            <span class="card-kicker mono">TAREAS ({filteredTasks().length})</span>
          </div>
          <Show
            when={filteredTasks().length > 0}
            fallback={<p class="muted">Sin tareas en esta categoría para el proyecto activo.</p>}
          >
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
                      <strong>{task.title}</strong>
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
