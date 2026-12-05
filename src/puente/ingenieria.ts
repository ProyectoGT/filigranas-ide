// Superficie contextual de Engineering Mode (AE4: AE-33..36).
// Vive dentro del Workspace vía menú de sesión / paleta ⌘K sin barra inferior nueva.
import { engineering, type EngineeringMode, type EngineeringSnapshot } from '../ipc';
import {
  answerEngineeringQuery,
  MODE_LABELS,
  summarizeEngineeringSnapshot,
} from '../engineeringView';
import { rutaDe } from './modelo';

const DIALOG_ID = 'filigranas-engineering-modal';
let keyHandler: ((ev: KeyboardEvent) => void) | null = null;

function closePanel() {
  if (keyHandler) {
    window.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  document.getElementById(DIALOG_ID)?.remove();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBody(snap: EngineeringSnapshot, project: string): string {
  const summary = summarizeEngineeringSnapshot(snap);
  const modeButtons = (['exploration', 'direct', 'engineering'] as EngineeringMode[])
    .map((m) => {
      const active = snap.workspace.mode === m;
      return `<button type="button" class="v13-btn ${active ? 'primary' : ''}" data-eng-mode="${m}" aria-pressed="${active}">${escapeHtml(MODE_LABELS[m])}</button>`;
    })
    .join('');

  const reqsHtml = snap.requirements.length
    ? snap.requirements
        .map(
          (r) =>
            `<li><strong>${escapeHtml(r.reqKey)}</strong> · ${escapeHtml(r.title)} <span class="v13-muted">(${escapeHtml(r.priority)} · ${escapeHtml(r.definitionStatus)} · ${r.criteria.length} crit.)</span></li>`,
        )
        .join('')
    : '<li class="v13-muted">Sin requisitos registrados todavía.</li>';

  const adrsHtml = snap.decisions.length
    ? snap.decisions
        .map(
          (d) =>
            `<li><strong>${escapeHtml(d.decisionKey)}</strong> · ${escapeHtml(d.title)} <span class="v13-muted">(${escapeHtml(d.status)})</span></li>`,
        )
        .join('')
    : '<li class="v13-muted">Sin decisiones arquitectónicas registradas.</li>';

  const latestDraft = snap.revisions.find((r) => r.status === 'draft' || r.status === 'proposed');
  const approveBlock = latestDraft
    ? `<button type="button" class="v13-btn primary" data-eng-approve="${latestDraft.id}">Aprobar baseline R${latestDraft.revisionNo}</button>`
    : '';

  return `
    <div class="v13-section">
      <div class="v13-row" style="justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>
          <strong>${escapeHtml(summary.baselineLabel)}</strong>
          ${summary.showRiskBadge ? `<span class="v13-pill" style="margin-left:8px;">Riesgo: ${escapeHtml(summary.riskLabel)}</span>` : ''}
        </div>
        <div class="v13-row" style="gap:6px;">${modeButtons}</div>
      </div>
      <p class="v13-muted" style="margin-top:8px;">${escapeHtml(summary.countsLine)}</p>
      <p class="v13-muted" style="margin-top:4px;">${escapeHtml(answerEngineeringQuery('pending', snap, null))}</p>
    </div>

    <div class="v13-section" style="margin-top:12px;">
      <div class="v13-row" style="justify-content:space-between;align-items:center;">
        <strong>Requisitos (${snap.requirements.length})</strong>
        ${approveBlock}
      </div>
      <ul style="margin:8px 0 0 18px;padding:0;">${reqsHtml}</ul>
    </div>

    <div class="v13-section" style="margin-top:12px;">
      <strong>Decisiones / ADRs (${snap.decisions.length})</strong>
      <ul style="margin:8px 0 0 18px;padding:0;">${adrsHtml}</ul>
    </div>

    <div class="v13-section" style="margin-top:12px;">
      <strong>Importar propuesta Markdown (REQ-* / CRIT-* / ADR-*)</strong>
      <textarea data-eng-md rows="4" style="width:100%;margin-top:6px;" placeholder="# Objetivo&#10;### REQ-001: Título&#10;- CRIT-001.1: Criterio verificable"></textarea>
      <div class="v13-row" style="margin-top:6px;gap:8px;flex-wrap:wrap;">
        <button type="button" class="v13-btn" data-eng-import="1">Importar como propuesta</button>
        ${snap.activeRevision || latestDraft ? `<button type="button" class="v13-btn" data-eng-export="${(snap.activeRevision ?? latestDraft)!.id}">Exportar Markdown</button>` : ''}
        ${snap.activeRevision ? `<button type="button" class="v13-btn" data-eng-drift="${snap.activeRevision.id}">Comprobar desviaciones</button>` : ''}
        <button type="button" class="v13-btn" data-eng-readiness="1">Comprobar gate de entrega</button>
        <button type="button" class="v13-btn" data-eng-brownfield="1">Inventario brownfield</button>
        <span class="v13-muted" data-eng-msg>Proyecto: ${escapeHtml(project)}</span>
      </div>
      <pre class="v13-muted" data-eng-out style="margin-top:8px;white-space:pre-wrap;font-size:12px;display:none;"></pre>
    </div>
  `;
}

async function openEngineeringPanel() {
  const project = rutaDe(S.project);
  if (!project) {
    toast('Selecciona un proyecto para abrir Ingeniería.');
    return;
  }
  const snap = await engineering.snapshot(project, S.session ? `session:${S.session}` : null);
  closePanel();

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
      <div class="v13-body">${renderBody(snap, project)}</div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const wire = (currentSnap: EngineeringSnapshot) => {
    const body = backdrop.querySelector('.v13-body') as HTMLElement | null;
    if (!body) return;
    body.querySelectorAll<HTMLButtonElement>('[data-eng-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.dataset.engMode as EngineeringMode;
        await engineering.setMode(project, mode, S.session ? `session:${S.session}` : null, 'user');
        const next = await engineering.snapshot(project, S.session ? `session:${S.session}` : null);
        body.innerHTML = renderBody(next, project);
        wire(next);
      });
    });
    body.querySelector<HTMLButtonElement>('[data-eng-approve]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engApprove);
      await engineering.approveRevision(project, revId, currentSnap.activeRevision?.id ?? null, {
        actorKind: 'user',
        reason: 'Aprobación desde Workspace',
      });
      const next = await engineering.snapshot(project, S.session ? `session:${S.session}` : null);
      body.innerHTML = renderBody(next, project);
      wire(next);
    });
    body.querySelector<HTMLButtonElement>('[data-eng-import]')?.addEventListener('click', async () => {
      const md = body.querySelector<HTMLTextAreaElement>('[data-eng-md]')?.value ?? '';
      if (!md.trim()) return;
      await engineering.importMarkdown(project, 'workspace-input.md', md, {
        expectedActiveRevisionId: currentSnap.activeRevision?.id ?? null,
        actorKind: 'user',
      });
      const next = await engineering.snapshot(project, S.session ? `session:${S.session}` : null);
      body.innerHTML = renderBody(next, project);
      wire(next);
    });
    const showOut = (text: string) => {
      const pre = body.querySelector<HTMLElement>('[data-eng-out]');
      if (!pre) return;
      pre.textContent = text;
      pre.style.display = 'block';
    };
    body.querySelector<HTMLButtonElement>('[data-eng-export]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engExport);
      const md = await engineering.exportMarkdown(project, revId);
      showOut(md);
    });
    body.querySelector<HTMLButtonElement>('[data-eng-drift]')?.addEventListener('click', async (ev) => {
      const revId = Number((ev.currentTarget as HTMLButtonElement).dataset.engDrift);
      const drift = await engineering.detectDrift(project, revId);
      showOut(
        `Desviaciones R${revId}: tareas huérfanas=${drift.orphanTaskIds.length}, requisitos sin asignar=${drift.unassignedRequirementKeys.join(', ') || 'ninguno'}, criterios sin cobertura=${drift.uncoveredCriterionKeys.join(', ') || 'ninguno'}`,
      );
    });
    body.querySelector<HTMLButtonElement>('[data-eng-readiness]')?.addEventListener('click', async () => {
      const readiness = await engineering.deliveryReadiness(project, '0000000', 'clean');
      showOut(
        `Entrega (${readiness.candidateSha}): lista=${readiness.readyForTechnicalAcceptance ? 'sí' : 'no'} · cross-review=${readiness.crossReviewStatus ?? 'ninguna'} · merge/publish/deploy autorizados=no${readiness.blockingReasons.length ? `\nBloqueos: ${readiness.blockingReasons.join('; ')}` : ''}`,
      );
    });
    body.querySelector<HTMLButtonElement>('[data-eng-brownfield]')?.addEventListener('click', async () => {
      const inv = await engineering.scanBrownfield(project);
      showOut(
        `Hechos observados: ${inv.observedFacts.join(' · ') || 'ninguno'}\nDocs: ${inv.detectedDocs.join(', ') || 'ninguno'}\nTests: ${inv.detectedTestDirs.join(', ') || 'ninguno'}\nIncógnitas históricas: ${inv.unknownHistoricalDecisions.join(' · ')}`,
      );
    });
  };

  wire(snap);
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
