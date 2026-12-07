import { Show } from 'solid-js';
import type { ConsoleEquipoZoneContract } from '../jevContracts.ts';
import { JevPulsoPanel } from './JevPulsoPanel.tsx';

/**
 * H2 -> H3 · Zona reservada `EQUIPO` en la consola inferior (OA §17.3).
 * Expone los contratos de solo lectura para H3 sin activar autonomía de Jev.
 */
export function ConsoleEquipoZone(props: { zone: ConsoleEquipoZoneContract }) {
  return (
    <div
      class="h2-console-equipo"
      role="region"
      aria-label="Zona EQUIPO de la consola inferior"
      data-console-zone="equipo"
      data-jev-mode={props.zone.mode}
    >
      <div class="h2-console-equipo-head">
        <span>EQUIPO · Observación H2 (contrato H3)</span>
        <Show when={props.zone.lastManifestTokens !== null}>
          <span class="h2-console-equipo-tokens">Último manifiesto: {props.zone.lastManifestTokens} tokens</span>
        </Show>
      </div>
      <JevPulsoPanel encargos={props.zone.activeEncargos} pulso={props.zone.recentPulso} />
    </div>
  );
}
