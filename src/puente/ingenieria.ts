// Superficie contextual completa de Engineering Mode (AE4: AE-33..36).
// Vive dentro del Workspace vía menú de sesión / paleta ⌘K sin barra inferior nueva.
// Conserva foco y borrador al abrir y cerrar (AE-T43, AE-T44).
import { engineering, type EngineeringMode, type EngineeringSnapshot } from '../ipc';
import {
  answerEngineeringQuery,
  canAcceptCandidate,
  DECISION_STATUS_LABELS,
  formatGateReport,
  MODE_LABELS,
  summarizeAutonomyPolicy,
  summarizeEngineeringSnapshot,
  type AutonomyPolicyView,
  type GateSummaryInput,
} from '../engineeringView';
import { rutaDe } from './modelo';

const DIALOG_ID = 'filigranas-engineering-modal';
type TabId = 'alcance' | 'decisiones' | 'autonomia' | 'gate';

let keyHandler: ((ev: KeyboardEvent) => void) | null = null;
let previousFocus: HTMLElement | null = null;

function closePanel() {
  if (keyHandler) {
    window.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  document.getElementById(DIALOG_ID)?.remove();
  if (previousFocus && document.contains(previousFocus)) {
    previousFocus.focus();
  }
  previousFocus = null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type PanelState = {
  project: string;
  wsKey: string | null;
  tab: TabId;
  snap: EngineeringSnapshot;
  policy: AutonomyPolicyView;
  lastGate: GateSummaryInput | null;
  output: string;
};

function renderTabs(active: TabId): string {
  const tabs: Array<[TabId, string]> = [
    ['alcance', 'Alcance y requisitos'],
    ['decisiones', 'Decisiones (ADRs)'],
    ['autonomia', 'Autonomía y consultas'],
    ['gate', 'Evidencias y gate'],
  ];
  return `<div role="tablist" aria-label="Secciones de ingeniería" class="v13-row" style="gap:6px;margin-bottom:12px;flex-wrap:wrap;">
    ${tabs
      .map(
        ([id, label]) =>
          `<button type="button" role="tab" aria-selected="${active === id}" class="v13-btn ${active === id ? 'primary' : ''}" data-eng-tab="${id}">${escapeHtml(label)}</button>`,
      )
      .join('')}
  </div>`;
}

function renderAlcanceTab(st: PanelState): string {
  const { snap } = st;
  const editableRev = snap.revisions.find((r) => r.status === 'draft' || r.status === 'proposed');
  const reqsHtml = snap.requirements.length
    ? snap.requirements
        .map(
          (r) =>
            `<li><strong>${escapeHtml(r.reqKey)}</strong> · ${escapeHtml(r.title)} <span class="v13-muted">(${escapeHtml(r.priority)} · ${escapeHtml(r.definitionStatus)} · ${r.criteria.length} crit.)</span>${
              r.criteria.length
                ? `<ul style="margin:4px 0 4px 16px;">${r.criteria
                    .map((c) => `<li><code>${escapeHtml(c.critKey)}</code>: ${escapeHtml(c.description)}</li>`)
                    .join('')}</ul>`
                : ''
            }</li>`,
        )
        .join('')
    : '<li class="v13-muted">Sin requisitos registrados todavía.</li>';

  const reqForm = editableRev
    ? `<div class="v13-section" style="margin-top:10px;">
        <strong>Añadir requisito a borrador R${editableRev.revisionNo}</strong>
        <div class="v13-row" style="gap:6px;margin-top:6px;flex-wrap:wrap;">
          <input data-eng-req-key placeholder="REQ-001" style="width:110px;" />
          <input data-eng-req-title placeholder="Título verificable" style="flex:1;min-width:160px;" />
          <input data-eng-crit-desc placeholder="Criterio inicial (opcional)" style="flex:1;min-width:160px;" />
          <button type="button" class="v13-btn" data-eng-add-req="${editableRev.id}">Guardar requisito</button>
        </div>
      </div>`
    : `<div class="v13-section" style="margin-top:10px;">
        <div class="v13-row" style="gap:6px;flex-wrap:wrap;">
          <input data-eng-new-intent placeholder="Nueva revisión de alcance (intención breve)" style="flex:1;min-width:200px;" />
          <button type="button" class="v13-btn" data-eng-new-rev="1">Crear borrador</button>
        </div>
      </div>`;

  return `
    <div class="v13-section">
      <div class="v13-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong>Requisitos (${snap.requirements.length})</strong>
        <div class="v13-row" style="gap:6px;">
          ${editableRev ? `<button type="button" class="v13-btn primary" data-eng-approve="${editableRev.id}">Aprobar baseline R${editableRev.revisionNo}</button>` : ''}
          ${snap.activeRevision || editableRev ? `<button type="button" class="v13-btn" data-eng-export="${(snap.activeRevision ?? editableRev)!.id}">Exportar MD</button>` : ''}
          <button type="button" class="v13-btn" data-eng-brownfield="1">Inventario brownfield</button>
        </div>
      </div>
      <ul style="margin:8px 0 0 18px;padding:0;">${reqsHtml}</ul>
    </div>
    ${reqForm}
    <div class="v13-section" style="margin-top:10px;">
      <strong>Importar propuesta Markdown (REQ-* / CRIT-* / ADR-*)</strong>
      <textarea data-eng-md rows="3" style="width:100%;margin-top:6px;" placeholder="# Objetivo&#10;### REQ-001: Título&#10;- CRIT-001.1: Criterio verificable"></textarea>
      <div class="v13-row" style="margin-top:6px;gap:8px;">
        <button type="button" class="v13-btn" data-eng-import="1">Importar como propuesta</button>
      </div>
    </div>
  `;
}

function renderDecisionesTab(st: PanelState): string {
  const { snap } = st;
  const rows = snap.decisions.length
    ? snap.decisions
        .map((d) => {
          const badge = DECISION_STATUS_LABELS[d.status] ?? d.status;
          const actions =
            d.status === 'proposed'
              ? `<button type="button" class="v13-btn primary" data-eng-dec-resolve="${d.id}:accepted">Aceptar</button>
                 <button type="button" class="v13-btn" data-eng-dec-resolve="${d.id}:rejected">Rechazar</button>`
              : '';
          return `<li style="margin-bottom:6px;">
            <div class="v13-row" style="justify-content:space-between;align-items:center;gap:8px;">
              <span><strong>${escapeHtml(d.decisionKey)}</strong> · ${escapeHtml(d.title)} <span class="v13-muted">(${escapeHtml(badge)})</span></span>
              <span class="v13-row" style="gap:4px;">${actions}</span>
            </div>
          </li>`;
        })
        .join('')
    : '<li class="v13-muted">Sin decisiones arquitectónicas registradas.</li>';

  return `
    <div class="v13-section">
      <strong>Decisiones / ADRs (${snap.decisions.length})</strong>
      <ul style="margin:8px 0 0 18px;padding:0;">${rows}</ul>
    </div>
    <div class="v13-section" style="margin-top:10px;">
      <strong>Proponer nueva ADR</strong>
      <div class="v13-row" style="gap:6px;margin-top:6px;flex-wrap:wrap;">
        <input data-eng-adr-key placeholder="ADR-003" style="width:110px;" />
        <input data-eng-adr-title placeholder="Título de la decisión" style="flex:1;min-width:160px;" />
        <input data-eng-adr-dec placeholder="Decisión propuesta" style="flex:1;min-width:160px;" />
        <button type="button" class="v13-btn" data-eng-save-adr="1">Guardar propuesta</button>
      </div>
    </div>
  `;
}

function renderAutonomiaTab(st: PanelState): string {
  const { policy, snap } = st;
  return `
    <div class="v13-section">
      <strong>Política de autonomía del workspace</strong>
      <p class="v13-muted" style="margin-top:4px;">${escapeHtml(summarizeAutonomyPolicy(policy))}</p>
      <div class="v13-row" style="gap:10px;margin-top:8px;flex-wrap:wrap;">
        <label><input type="checkbox" data-pol-ordinary ${policy.allowOrdinaryChanges ? 'checked' : ''} /> Cambios ordinarios</label>
        <label><input type="checkbox" data-pol-tests ${policy.allowTests ? 'checked' : ''} /> Ejecutar pruebas</label>
        <label><input type="checkbox" data-pol-critical ${policy.requireApprovalForCritical ? 'checked' : ''} /> Aprobar críticos</label>
        <label><input type="checkbox" data-pol-scope ${policy.requireApprovalForScope ? 'checked' : ''} /> Aprobar alcance</label>
        <label><input type="checkbox" data-pol-delivery ${policy.requireApprovalForDelivery ? 'checked' : ''} /> Aprobar entrega</label>
      </div>
      <div class="v13-row" style="gap:8px;margin-top:8px;flex-wrap:wrap;">
        <button type="button" class="v13-btn primary" data-eng-save-pol="active">Guardar política</button>
        <button type="button" class="v13-btn" data-eng-save-pol="pause">${policy.paused ? 'Reanudar' : 'Pausar automatización'}</button>
        <button type="button" class="v13-btn" data-eng-save-pol="revoke">Revocar delegación</button>
      </div>
    </div>
    <div class="v13-section" style="margin-top:10px;">
      <strong>Consultas deterministas (0 llamadas LLM)</strong>
      <div class="v13-row" style="gap:6px;margin-top:6px;flex-wrap:wrap;">
        <button type="button" class="v13-btn" data-eng-query="pending">¿Qué nos falta?</button>
        <button type="button" class="v13-btn" data-eng-query="decisions">¿Por qué elegimos esto?</button>
        <button type="button" class="v13-btn" data-eng-query="deliverable">¿Podemos entregar?</button>
        ${snap.activeRevision ? `<button type="button" class="v13-btn" data-eng-drift="${snap.activeRevision.id}">Detectar desviaciones</button>` : ''}
      </div>
    </div>
  `;
}

function renderGateTab(st: PanelState): string {
  const { snap, lastGate } = st;
  const allCriteria = snap.requirements.flatMap((r) => r.criteria.map((c) => ({ reqKey: r.reqKey, ...c })));
  const critOptions = allCriteria
    .map((c) => `<option value="${c.id}">${escapeHtml(`${c.reqKey} · ${c.critKey}`)}</option>`)
    .join('');

  const gateBox = lastGate
    ? `<pre class="v13-muted" style="margin-top:8px;white-space:pre-wrap;font-size:12px;">${escapeHtml(formatGateReport(lastGate))}</pre>`
    : '<p class="v13-muted" style="margin-top:6px;">Aún no se ha evaluado el gate sobre un SHA candidato.</p>';

  return `
    <div class="v13-section">
      <strong>Evaluar gate y preparación de entrega</strong>
      <div class="v13-row" style="gap:6px;margin-top:6px;flex-wrap:wrap;">
        <input data-eng-sha value="${escapeHtml(lastGate?.candidateSha ?? '0000000')}" placeholder="SHA candidato (min 7 hex)" style="width:150px;" />
        <select data-eng-wt>
          <option value="clean">Árbol limpio (clean)</option>
          <option value="dirty">Árbol sucio (dirty)</option>
        </select>
        ${snap.activeRevision ? `<button type="button" class="v13-btn primary" data-eng-eval-gate="${snap.activeRevision.id}">Evaluar gate</button>` : ''}
        <button type="button" class="v13-btn" data-eng-readiness="1">Comprobar entrega + cross-review</button>
      </div>
      ${gateBox}
    </div>

    ${
      snap.activeRevision && allCriteria.length > 0
        ? `<div class="v13-section" style="margin-top:10px;">
            <strong>Registrar evidencia inmutable</strong>
            <div class="v13-row" style="gap:6px;margin-top:6px;flex-wrap:wrap;">
              <select data-eng-ev-crit>${critOptions}</select>
              <select data-eng-ev-outcome>
                <option value="passed">correcto (passed)</option>
                <option value="failed">defectuoso (failed)</option>
                <option value="blocked">bloqueado (blocked)</option>
                <option value="partial">parcial (partial)</option>
              </select>
              <input data-eng-ev-summary placeholder="Resumen observable / comando" style="flex:1;min-width:150px;" />
              <button type="button" class="v13-btn" data-eng-rec-ev="${snap.activeRevision.id}">Registrar</button>
            </div>
          </div>`
        : ''
    }

    ${
      snap.activeRevision
        ? `<div class="v13-section" style="margin-top:10px;">
            <strong>Aceptación técnica de candidata</strong>
            <p class="v13-muted" style="margin-top:4px;">Aceptar no concede merge, publicación ni despliegue.</p>
            <div class="v13-row" style="gap:6px;margin-top:6px;flex-wrap:wrap;align-items:center;">
              <label><input type="checkbox" data-eng-partial /> Alcance parcial</label>
              <input data-eng-scope-note placeholder="Nota de alcance / limitaciones (obligatoria si parcial)" style="flex:1;min-width:180px;" />
              <button type="button" class="v13-btn primary" data-eng-accept="${snap.activeRevision.id}">Aceptar candidata</button>
            </div>
          </div>`
        : ''
    }
  `;
}

function renderBody(st: PanelState): string {
  const summary = summarizeEngineeringSnapshot(st.snap);
  const modeButtons = (['exploration', 'direct', 'engineering'] as EngineeringMode[])
    .map((m) => {
      const active = st.snap.workspace.mode === m;
      return `<button type="button" class="v13-btn ${active ? 'primary' : ''}" data-eng-mode="${m}" aria-pressed="${active}">${escapeHtml(MODE_LABELS[m])}</button>`;
    })
    .join('');

  const content =
    st.tab === 'alcance'
      ? renderAlcanceTab(st)
      : st.tab === 'decisiones'
        ? renderDecisionesTab(st)
        : st.tab === 'autonomia'
          ? renderAutonomiaTab(st)
          : renderGateTab(st);

  return `
    <div class="v13-section" style="margin-bottom:10px;">
      <div class="v13-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>
          <strong>${escapeHtml(summary.baselineLabel)}</strong>
          ${summary.showRiskBadge ? `<span class="v13-pill" style="margin-left:8px;">Riesgo: ${escapeHtml(summary.riskLabel)}</span>` : ''}
        </div>
        <div class="v13-row" style="gap:6px;">${modeButtons}</div>
      </div>
      <p class="v13-muted" style="margin-top:6px;">${escapeHtml(summary.countsLine)}</p>
    </div>
    ${renderTabs(st.tab)}
    ${content}
    ${st.output ? `<pre class="v13-muted" data-eng-out style="margin-top:10px;white-space:pre-wrap;font-size:12px;">${escapeHtml(st.output)}</pre>` : ''}
  `;
}

async function openEngineeringPanel() {
  const project = rutaDe(S.project);
  if (!project) {
    toast('Selecciona un proyecto para abrir Ingeniería.');
    return;
  }
  const wsKey = S.session ? `session:${S.session}` : null;
  const [snap, policy] = await Promise.all([
    engineering.snapshot(project, wsKey),
    engineering.getAutonomyPolicy(project, wsKey),
  ]);

  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  closePanel();

  const st: PanelState = { project, wsKey, tab: 'alcance', snap, policy, lastGate: null, output: '' };
  const backdrop = document.createElement('div');
  backdrop.id = DIALOG_ID;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Ingeniería agéntica');
  backdrop.className = 'v13-scrim';
  backdrop.innerHTML = `
    <div class="v13-dialog">
      <div class="v13-head">
        <h3>Ingeniería agéntica</h3>
        <button type="button" class="v13-close" aria-label="Cerrar">×</button>
      </div>
      <div class="v13-body"></div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const refresh = async (output?: string) => {
    const [nextSnap, nextPol] = await Promise.all([
      engineering.snapshot(st.project, st.wsKey),
      engineering.getAutonomyPolicy(st.project, st.wsKey),
    ]);
    st.snap = nextSnap;
    st.policy = nextPol;
    if (output !== undefined) st.output = output;
    paint();
  };

  const paint = () => {
    const body = backdrop.querySelector('.v13-body') as HTMLElement | null;
    if (!body) return;
    body.innerHTML = renderBody(st);

    body.querySelectorAll<HTMLButtonElement>('[data-eng-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.tab = btn.dataset.engTab as TabId;
        paint();
      });
    });

    body.querySelectorAll<HTMLButtonElement>('[data-eng-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.dataset.engMode as EngineeringMode;
        await engineering.setMode(st.project, mode, st.wsKey, 'user');
        await refresh(`Modalidad cambiada a ${MODE_LABELS[mode]}.`);
      });
    });

    body.querySelector<HTMLButtonElement>('[data-eng-new-rev]')?.addEventListener('click', async () => {
      const intent = body.querySelector<HTMLInputElement>('[data-eng-new-intent]')?.value.trim() ?? '';
      if (!intent) return;
      await engineering.createRevision({
        project: st.project,
        expectedActiveRevisionId: st.snap.activeRevision?.id ?? null,
        status: 'draft',
        intent,
        actorKind: 'user',
      });
      await refresh('Borrador de revisión creado.');
    });

    body.querySelector<HTMLButtonElement>('[data-eng-add-req]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engAddReq);
      const reqKey = body.querySelector<HTMLInputElement>('[data-eng-req-key]')?.value.trim() ?? '';
      const title = body.querySelector<HTMLInputElement>('[data-eng-req-title]')?.value.trim() ?? '';
      const critDesc = body.querySelector<HTMLInputElement>('[data-eng-crit-desc]')?.value.trim() ?? '';
      if (!reqKey || !title) return;
      const req = await engineering.upsertRequirement({ project: st.project, revisionId: revId, reqKey, title, actorKind: 'user' });
      if (critDesc) {
        await engineering.upsertCriterion({
          project: st.project,
          requirementId: req.id,
          critKey: `${reqKey}.1`,
          description: critDesc,
          actorKind: 'user',
        });
      }
      await refresh(`Requisito ${reqKey} guardado.`);
    });

    body.querySelector<HTMLButtonElement>('[data-eng-approve]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engApprove);
      await engineering.approveRevision(st.project, revId, st.snap.activeRevision?.id ?? null, {
        actorKind: 'user',
        reason: 'Aprobación desde Workspace',
      });
      await refresh(`Baseline R${revId} aprobado.`);
    });

    body.querySelector<HTMLButtonElement>('[data-eng-import]')?.addEventListener('click', async () => {
      const md = body.querySelector<HTMLTextAreaElement>('[data-eng-md]')?.value ?? '';
      if (!md.trim()) return;
      const res = await engineering.importMarkdown(st.project, 'workspace-input.md', md, {
        expectedActiveRevisionId: st.snap.activeRevision?.id ?? null,
        actorKind: 'user',
      });
      await refresh(`Importada propuesta R${res.revision.revisionNo} (${res.importedRequirements} reqs, ${res.importedDecisions} ADRs).`);
    });

    body.querySelector<HTMLButtonElement>('[data-eng-export]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engExport);
      st.output = await engineering.exportMarkdown(st.project, revId);
      paint();
    });

    body.querySelector<HTMLButtonElement>('[data-eng-brownfield]')?.addEventListener('click', async () => {
      const inv = await engineering.scanBrownfield(st.project);
      st.output = `Hechos: ${inv.observedFacts.join(' · ') || 'ninguno'}\nDocs: ${inv.detectedDocs.join(', ') || 'ninguno'}\nTests: ${inv.detectedTestDirs.join(', ') || 'ninguno'}\nIncógnitas: ${inv.unknownHistoricalDecisions.join(' · ')}`;
      paint();
    });

    body.querySelector<HTMLButtonElement>('[data-eng-save-adr]')?.addEventListener('click', async () => {
      const decisionKey = body.querySelector<HTMLInputElement>('[data-eng-adr-key]')?.value.trim() ?? '';
      const title = body.querySelector<HTMLInputElement>('[data-eng-adr-title]')?.value.trim() ?? '';
      const decision = body.querySelector<HTMLInputElement>('[data-eng-adr-dec]')?.value.trim() ?? '';
      if (!decisionKey || !title) return;
      await engineering.saveDecision({
        project: st.project,
        revisionId: st.snap.activeRevision?.id ?? null,
        decisionKey,
        title,
        decision,
        actorKind: 'user',
      });
      await refresh(`Propuesta ${decisionKey} guardada.`);
    });

    body.querySelectorAll<HTMLButtonElement>('[data-eng-dec-resolve]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [rawId, status] = (btn.dataset.engDecResolve ?? '').split(':');
        await engineering.resolveDecision(st.project, Number(rawId), status as 'accepted' | 'rejected', { actorKind: 'user' });
        await refresh(`ADR #${rawId} marcada como ${status}.`);
      });
    });

    body.querySelectorAll<HTMLButtonElement>('[data-eng-save-pol]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.engSavePol;
        const allowOrdinaryChanges = Boolean(body.querySelector<HTMLInputElement>('[data-pol-ordinary]')?.checked);
        const allowTests = Boolean(body.querySelector<HTMLInputElement>('[data-pol-tests]')?.checked);
        const requireApprovalForCritical = Boolean(body.querySelector<HTMLInputElement>('[data-pol-critical]')?.checked);
        const requireApprovalForScope = Boolean(body.querySelector<HTMLInputElement>('[data-pol-scope]')?.checked);
        const requireApprovalForDelivery = Boolean(body.querySelector<HTMLInputElement>('[data-pol-delivery]')?.checked);
        const paused = action === 'pause' ? !st.policy.paused : action === 'revoke' ? true : st.policy.paused;
        await engineering.saveAutonomyPolicy({
          project: st.project,
          workspaceKey: st.wsKey,
          allowOrdinaryChanges,
          allowTests,
          requireApprovalForCritical,
          requireApprovalForScope,
          requireApprovalForDelivery,
          maxBudgetCents: st.policy.maxBudgetCents,
          paused,
          revoke: action === 'revoke',
          actorKind: 'user',
        });
        await refresh('Política de autonomía actualizada.');
      });
    });

    body.querySelectorAll<HTMLButtonElement>('[data-eng-query]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.engQuery as 'pending' | 'deliverable' | 'decisions';
        st.output = answerEngineeringQuery(kind, st.snap, st.lastGate);
        paint();
      });
    });

    body.querySelector<HTMLButtonElement>('[data-eng-drift]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engDrift);
      const drift = await engineering.detectDrift(st.project, revId);
      st.output = `Desviaciones R${revId}: tareas huérfanas=${drift.orphanTaskIds.length}, requisitos sin asignar=${drift.unassignedRequirementKeys.join(', ') || 'ninguno'}, criterios sin cobertura=${drift.uncoveredCriterionKeys.join(', ') || 'ninguno'}`;
      paint();
    });

    body.querySelector<HTMLButtonElement>('[data-eng-eval-gate]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engEvalGate);
      const sha = body.querySelector<HTMLInputElement>('[data-eng-sha]')?.value.trim() || '0000000';
      const wt = (body.querySelector<HTMLSelectElement>('[data-eng-wt]')?.value as 'clean' | 'dirty') || 'clean';
      st.lastGate = await engineering.evaluateGate(st.project, revId, sha, wt);
      st.output = formatGateReport(st.lastGate);
      paint();
    });

    body.querySelector<HTMLButtonElement>('[data-eng-readiness]')?.addEventListener('click', async () => {
      const sha = body.querySelector<HTMLInputElement>('[data-eng-sha]')?.value.trim() || '0000000';
      const wt = (body.querySelector<HTMLSelectElement>('[data-eng-wt]')?.value as 'clean' | 'dirty') || 'clean';
      const readiness = await engineering.deliveryReadiness(st.project, sha, wt);
      st.output = `Entrega (${readiness.candidateSha}): lista=${readiness.readyForTechnicalAcceptance ? 'sí' : 'no'} · cross-review=${readiness.crossReviewStatus ?? 'ninguna'} · merge/publish/deploy autorizados=no${readiness.blockingReasons.length ? `\nBloqueos: ${readiness.blockingReasons.join('; ')}` : ''}`;
      paint();
    });

    body.querySelector<HTMLButtonElement>('[data-eng-rec-ev]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engRecEv);
      const critId = Number(body.querySelector<HTMLSelectElement>('[data-eng-ev-crit]')?.value ?? 0);
      const outcome = (body.querySelector<HTMLSelectElement>('[data-eng-ev-outcome]')?.value ?? 'passed') as 'passed' | 'failed' | 'blocked' | 'partial';
      const summary = body.querySelector<HTMLInputElement>('[data-eng-ev-summary]')?.value.trim() ?? '';
      const sha = body.querySelector<HTMLInputElement>('[data-eng-sha]')?.value.trim() || '0000000';
      const wt = (body.querySelector<HTMLSelectElement>('[data-eng-wt]')?.value as 'clean' | 'dirty') || 'clean';
      await engineering.recordEvidence({
        project: st.project,
        revisionId: revId,
        criterionId: critId,
        outcome,
        baseSha: sha,
        worktreeState: wt,
        dirtyTreeHash: wt === 'dirty' ? 'local-dirty' : null,
        summary,
        actorKind: 'user',
      });
      st.lastGate = await engineering.evaluateGate(st.project, revId, sha, wt);
      st.output = `Evidencia registrada (${outcome}).\n${formatGateReport(st.lastGate)}`;
      paint();
    });

    body.querySelector<HTMLButtonElement>('[data-eng-accept]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engAccept);
      const partial = Boolean(body.querySelector<HTMLInputElement>('[data-eng-partial]')?.checked);
      const note = body.querySelector<HTMLInputElement>('[data-eng-scope-note]')?.value.trim() ?? '';
      const check = canAcceptCandidate(st.lastGate, partial, note);
      if (!check.allowed) {
        st.output = check.reason;
        paint();
        return;
      }
      const acc = await engineering.acceptCandidate(
        st.project,
        revId,
        st.lastGate!.candidateSha,
        partial,
        note,
        '',
        { actorKind: 'user' },
      );
      st.output = `Candidata #${acc.id} aceptada en ${acc.candidateSha} (parcial=${acc.partialScope ? 'sí' : 'no'}). Merge, publicación y despliegue siguen requiriendo autorización separada.`;
      paint();
    });
  };

  paint();
  backdrop.querySelector('.v13-close')?.addEventListener('click', closePanel);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closePanel();
  });
  keyHandler = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') closePanel();
  };
  window.addEventListener('keydown', keyHandler);
}

export function montarIngenieria() {
  ACT.abrirIngenieria = () => {
    void openEngineeringPanel().catch((err) => {
      console.error('Error abriendo Ingeniería:', err);
      toast(`No se pudo abrir Ingeniería: ${String(err)}`);
    });
  };
}
