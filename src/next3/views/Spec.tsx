// Especificación viva del PM (modo real): contrato de ingeniería del proyecto con sus
// contadores, baseline, requisitos con criterios y decisiones (ADR). Lee el snapshot del núcleo.
import { For, Show } from 'solid-js';
import { appState } from '../../app/store';
import { DECISION_STATUS_LABELS, summarizeEngineeringSnapshot } from '../../engineeringView';

const REQ: Record<string, string> = { draft: 'Borrador', approved: 'Aprobado', deprecated: 'Retirado' };

export function SpecView() {
  const activeSnap = () => {
    const snap = appState.engineeringSnapshot;
    if (!snap) return null;
    if (!appState.activeProject || snap.workspace.project !== appState.activeProject) return null;
    return snap;
  };
  return (
    <Show when={activeSnap()} fallback={<div class="empty-state center"><p>Sin especificación viva</p><span>Cuando el proyecto tenga contrato de ingeniería, sus requisitos y decisiones aparecerán aquí.</span></div>}>{snap => {
      const sum = () => summarizeEngineeringSnapshot(snap());
      return (
        <div class="flow-list spec">
          <div class="fh-counts spec-sum">
            <span><b>{sum().modeLabel}</b></span>
            <Show when={sum().showRiskBadge}><span class="warn">◆ <b>{sum().riskLabel}</b></span></Show>
            <span>{sum().baselineLabel}</span>
            <span>{sum().countsLine}</span>
          </div>
          <For each={snap().requirements} fallback={<p class="quiet">Sin requisitos.</p>}>{r => (
            <div class="fl-row"><code>{r.reqKey}</code><span class="fl-t">{r.title}</span><span>{r.priority}</span><span class={'st st-' + (r.definitionStatus === 'approved' ? 'done' : 'idle')}>{REQ[r.definitionStatus] ?? r.definitionStatus}</span><span class="mono">{r.criteria.length} {r.criteria.length === 1 ? 'criterio' : 'criterios'}</span></div>
          )}</For>
          <Show when={snap().decisions.length}>
            <For each={snap().decisions}>{d => (
              <div class="fl-row"><code>{d.decisionKey}</code><span class="fl-t">{d.title}</span><span>ADR</span><span class={'st st-' + (d.status === 'accepted' ? 'done' : d.status === 'proposed' ? 'waiting' : 'idle')}>{DECISION_STATUS_LABELS[d.status] ?? d.status}</span><span class="mono">{d.decidedBy ?? '—'}</span></div>
            )}</For>
          </Show>
        </div>
      );
    }}</Show>
  );
}
