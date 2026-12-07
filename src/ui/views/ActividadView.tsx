import { For, Show } from 'solid-js';
import type { PulsoRowContract } from '../jevContracts.ts';
import { safeText } from '../sanitize.ts';

/**
 * H2.4 / ADR-T02 · Componente SolidJS para Actividad (Flow + Contratos de Ingeniería + Pulso H3 solo-lectura).
 */

export interface FlowTaskSummary {
  id: number;
  title: string;
  status: string;
  role?: string | null;
  branch?: string | null;
}

export interface LivingSpecSummary {
  revisionId: number;
  title: string;
  requirementsTotal: number;
  requirementsAccepted: number;
  gateStatus: 'pass' | 'blocked' | 'pending';
}

export interface ActividadViewProps {
  tasks: readonly FlowTaskSummary[];
  spec: LivingSpecSummary | null;
  pulso: readonly PulsoRowContract[];
  onSelectTask: (taskId: number) => void;
}

export function ActividadView(props: ActividadViewProps) {
  return (
    <section class="h2-actividad-view" aria-label="Actividad y Flow" data-h2-view="actividad">
      <Show when={props.spec}>
        {(spec) => (
          <header class="h2-spec-banner" aria-label="Especificación viva">
            <strong>{safeText(spec().title, 120)}</strong>
            <span>
              Requisitos: {spec().requirementsAccepted}/{spec().requirementsTotal} · Gate: {spec().gateStatus}
            </span>
          </header>
        )}
      </Show>

      <div class="h2-flow-list" role="region" aria-label="Tareas de Flow">
        <Show
          when={props.tasks.length > 0}
          fallback={<p class="h2-empty">No hay tareas activas en Flow para este proyecto.</p>}
        >
          <ul>
            <For each={props.tasks}>
              {(task) => (
                <li data-task-id={task.id}>
                  <button type="button" onClick={() => props.onSelectTask(task.id)}>
                    <strong>{safeText(task.title, 140)}</strong>
                    <span>{safeText(task.status, 32)}</span>
                    <Show when={task.role}>{(r) => <span>{safeText(r(), 32)}</span>}</Show>
                    <Show when={task.branch}>{(b) => <span class="mono">{safeText(b(), 80)}</span>}</Show>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>

      <aside class="h2-actividad-pulso" aria-label="Trazas Pulso de Jev" data-jev-mode="observe_only">
        <h4>Pulso (observación H2)</h4>
        <Show when={props.pulso.length > 0} fallback={<p class="h2-empty">Sin trazas registradas.</p>}>
          <ul>
            <For each={props.pulso}>
              {(row) => (
                <li data-decision-id={row.decisionId}>
                  <span>{safeText(row.kind, 16)}</span>
                  <span>{safeText(row.tier, 8)}</span>
                  <span>{safeText(row.reason, 160)}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </aside>
    </section>
  );
}
