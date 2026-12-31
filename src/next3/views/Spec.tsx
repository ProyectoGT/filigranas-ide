// Especificación viva del proyecto: requisitos con sus criterios y decisiones. Lee el snapshot del núcleo.
import { For, Show } from 'solid-js';
import { appState } from '../../app/store';
import { DECISION_STATUS_LABELS, summarizeEngineeringSnapshot } from '../../engineeringView';
import { Estado } from '../ui/Estado';
import { Icon } from '../ui/Icon';

const REQ: Record<string, string> = { draft: 'borrador', approved: 'aprobado', deprecated: 'retirado' };

export function SpecView(p: { empezar?: () => void }) {
  const activeSnap = () => {
    const snap = appState.engineeringSnapshot;
    if (!snap || !appState.activeProject || snap.workspace.project !== appState.activeProject) return null;
    return snap;
  };
  return (
    <Show when={activeSnap()} fallback={<div class="vacia" data-sin-spec><button class="bt-l" data-n="Te pregunta y escribe los requisitos" onClick={() => p.empezar?.()}><Icon name="edit" size={15} />Empezar especificación</button></div>}>{snap => {
      const sum = () => summarizeEngineeringSnapshot(snap());
      return (
        <div class="spec">
          <div class="fr">
            <span class="su" data-n="Requisitos aprobados"><Estado state="done" />{snap().counters.approvedRequirements} de {snap().counters.totalRequirements}</span>
            <Show when={sum().showRiskBadge}><span class="su" data-riesgo data-n="Riesgo del cambio"><Icon name="bandera" size={14} />Riesgo {sum().riskLabel.toLowerCase()}</span></Show>
            <span class="esp" /><span class="su t3" data-n={[sum().modeLabel, sum().baselineLabel].join(' · ')}>{snap().activeRevision?.status === 'approved' ? 'Con contrato' : 'Sin contrato aprobado'}</span>
          </div>
          <div class="arb">
            <h3>Requisitos</h3>
            <For each={snap().requirements} fallback={<p class="nada-h">Sin requisitos</p>}>{r => (
              <div class="ar" tabindex="0" data-req={r.reqKey} data-n={[r.reqKey, REQ[r.definitionStatus] ?? r.definitionStatus, 'prioridad ' + r.priority, `${r.criteria.length} ${r.criteria.length === 1 ? 'criterio' : 'criterios'}`].join(' · ')}>
                <Show when={r.definitionStatus === 'approved'} fallback={<Icon name={r.definitionStatus === 'deprecated' ? 'archive' : 'edit'} size={14} />}><Estado state="done" /></Show><span class="n">{r.title}</span><span class="qa2 num2">{r.criteria.length}</span></div>
            )}</For>
            <Show when={snap().decisions.length}><h3>Decisiones</h3>
              <For each={snap().decisions}>{d => (
                <div class="ar" tabindex="0" data-adr={d.decisionKey} data-n={[d.decisionKey, (DECISION_STATUS_LABELS[d.status] ?? d.status).toLowerCase(), d.decidedBy].filter(Boolean).join(' · ')}>
                  <Show when={d.status === 'accepted' || d.status === 'proposed'} fallback={<Icon name="archive" size={14} />}><Estado state={d.status === 'accepted' ? 'done' : 'waiting'} /></Show><span class="n">{d.title}</span></div>
              )}</For>
            </Show>
          </div>
        </div>
      );
    }}</Show>
  );
}
