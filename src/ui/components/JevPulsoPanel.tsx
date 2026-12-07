import { For, Show } from 'solid-js';
import type { EncargoCardContract, PulsoRowContract } from '../jevContracts.ts';
import { safeText } from '../sanitize.ts';

/**
 * H2 -> H3 · Superficie reservada de Pulso y Ficha de Encargo (OA §17.3).
 * Modo estrictamente `observe_only`: muestra trazas registradas por H1 en `jev_decisions`
 * sin ejecutar ni modificar ninguna decisión de Jev.
 */
export function JevPulsoPanel(props: {
  encargos: readonly EncargoCardContract[];
  pulso: readonly PulsoRowContract[];
}) {
  return (
    <section
      class="h2-jev-pulso"
      aria-label="Pulso de orquestación (solo lectura H2)"
      data-jev-surface="pulso"
      data-jev-mode="observe_only"
    >
      <Show when={props.encargos.length > 0}>
        <div class="h2-jev-encargos" role="list" aria-label="Fichas de encargo">
          <For each={props.encargos}>
            {(encargo) => (
              <article class="h2-jev-encargo-card" role="listitem" data-encargo-id={encargo.encargoId}>
                <strong>{safeText(encargo.title, 120)}</strong>
                <span class="h2-jev-meta">
                  {safeText(encargo.roleKey, 32)} · {safeText(encargo.provider, 32)}
                </span>
              </article>
            )}
          </For>
        </div>
      </Show>

      <Show
        when={props.pulso.length > 0}
        fallback={<p class="h2-jev-empty">Jev en modo observación: sin decisiones registradas todavía.</p>}
      >
        <ul class="h2-jev-pulso-list">
          <For each={props.pulso}>
            {(row) => (
              <li class="h2-jev-pulso-row" data-decision-id={row.decisionId}>
                <span class="h2-jev-badge">{safeText(row.kind, 16)}</span>
                <span class="h2-jev-tier">{safeText(row.tier, 8)}</span>
                <span class="h2-jev-mode">{safeText(row.mode, 16)}</span>
                <span class="h2-jev-reason">{safeText(row.reason, 200)}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}
