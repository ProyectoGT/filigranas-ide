import { For, Show } from 'solid-js';
import type { PulsoRowContract } from '../jevContracts.ts';
import { safeText } from '../sanitize.ts';

/**
 * H2.3 / ADR-T02 · Componente SolidJS para Inicio (bandeja "Te esperan" + franja Pulso H3 solo-lectura).
 * Muestra únicamente estado real del runtime sin datos ficticios ni resultados simulados.
 */

export interface AttentionSessionItem {
  sessionId: string;
  projectName: string;
  title: string;
  reason: string;
  pendingPermissions: number;
}

export interface InicioPulsoViewProps {
  dateLabel: string;
  attention: readonly AttentionSessionItem[];
  pulso: readonly PulsoRowContract[];
  onOpenSession: (sessionId: string) => void;
}

export function InicioPulsoView(props: InicioPulsoViewProps) {
  return (
    <section class="h2-inicio-view" aria-label="Inicio de Filigranas" data-h2-view="inicio">
      <header class="h2-inicio-head">
        <span class="h2-inicio-date">{safeText(props.dateLabel, 80)}</span>
      </header>

      <div class="h2-inicio-attention" aria-label="Sesiones que te esperan">
        <h3>Te esperan</h3>
        <Show
          when={props.attention.length > 0}
          fallback={<p class="h2-empty">Ninguna sesión requiere tu atención ahora mismo.</p>}
        >
          <ul class="h2-attention-list">
            <For each={props.attention}>
              {(item) => (
                <li class="h2-attention-row">
                  <button type="button" onClick={() => props.onOpenSession(item.sessionId)}>
                    <span class="h2-attention-proj">{safeText(item.projectName, 60)}</span>
                    <strong class="h2-attention-title">{safeText(item.title, 120)}</strong>
                    <span class="h2-attention-reason">{safeText(item.reason, 120)}</span>
                    <Show when={item.pendingPermissions > 0}>
                      <span class="h2-attention-badge" aria-label={`${item.pendingPermissions} permisos pendientes`}>
                        {item.pendingPermissions}
                      </span>
                    </Show>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>

      <aside class="h2-inicio-pulso" aria-label="Pulso de orquestación (solo lectura H2)" data-jev-mode="observe_only">
        <h4>Pulso (observación)</h4>
        <Show
          when={props.pulso.length > 0}
          fallback={<p class="h2-empty">Sin decisiones de Jev registradas todavía.</p>}
        >
          <ul class="h2-pulso-strip">
            <For each={props.pulso.slice(0, 5)}>
              {(row) => (
                <li data-decision-id={row.decisionId}>
                  <span>{safeText(row.kind, 16)}</span>
                  <span>{safeText(row.mode, 16)}</span>
                  <span>{safeText(row.reason, 120)}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </aside>
    </section>
  );
}
