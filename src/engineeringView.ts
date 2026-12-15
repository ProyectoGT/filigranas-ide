// Lógica pura y determinista de proyección y consultas de Engineering Mode (AE4: AE-33..36).
// Cero llamadas a LLM para estados, contadores, visibilidad o respuestas sobre registros.
import type { EngineeringMode, EngineeringSnapshot, RiskProfile } from './ipc';

export type GateSummaryInput = {
  gateStatus: string;
  deliverable: boolean;
  candidateSha: string;
  worktreeState: string;
  blockingReasons: string[];
  counters: {
    totalCriteria: number;
    requiredCriteria: number;
    passed: number;
    failed: number;
    partial: number;
    blocked: number;
    stale: number;
    notRun: number;
    notApplicableJustified: number;
  };
};

export type AutonomyPolicyView = {
  allowOrdinaryChanges: boolean;
  allowTests: boolean;
  requireApprovalForCritical: boolean;
  requireApprovalForScope: boolean;
  requireApprovalForDelivery: boolean;
  maxBudgetCents: number | null;
  paused: boolean;
  revokedAt: number | null;
};

export const MODE_LABELS: Record<EngineeringMode, string> = {
  exploration: 'Exploración',
  direct: 'Desarrollo directo',
  engineering: 'Ingeniería agéntica',
};

export const RISK_LABELS: Record<RiskProfile, string> = {
  light: 'Ligero',
  standard: 'Estándar',
  critical: 'Crítico',
};

export const DECISION_STATUS_LABELS: Record<string, string> = {
  proposed: 'Propuesta',
  accepted: 'Aceptada',
  rejected: 'Rechazada',
  superseded: 'Supersedida',
};

export const GATE_STATUS_LABELS: Record<string, string> = {
  ready: 'Lista para aceptación técnica',
  blocked: 'Bloqueada',
  preliminary_dirty: 'Preliminar (árbol sucio)',
};

/** En modo directo la superficie de Ingeniería permanece oculta salvo escalado a Crítico (AE-33 v1.1). */
export function shouldShowEngineeringByDefault(mode: EngineeringMode, riskProfile: RiskProfile): boolean {
  return mode === 'engineering' || riskProfile === 'critical';
}

/** El perfil de riesgo permanece silencioso en modo directo salvo Crítico (AE-03 v1.1). */
export function shouldShowRiskBadge(mode: EngineeringMode, riskProfile: RiskProfile): boolean {
  return riskProfile === 'critical' || mode === 'engineering';
}

export function summarizeEngineeringSnapshot(snap: EngineeringSnapshot): {
  modeLabel: string;
  riskLabel: string;
  showRiskBadge: boolean;
  baselineLabel: string;
  countsLine: string;
} {
  const modeLabel = MODE_LABELS[snap.workspace.mode] ?? snap.workspace.mode;
  const riskLabel = RISK_LABELS[snap.workspace.riskProfile] ?? snap.workspace.riskProfile;
  const showRiskBadge = shouldShowRiskBadge(snap.workspace.mode, snap.workspace.riskProfile);
  const baselineLabel = snap.activeRevision?.status === 'approved'
    ? `R${snap.activeRevision.revisionNo} aprobada`
    : snap.revisions.length > 0
      ? `R${snap.revisions[0].revisionNo} (${snap.revisions[0].status}, sin baseline)`
      : 'Sin contrato activo';
  const c = snap.counters;
  const countsLine = `${c.approvedRequirements}/${c.totalRequirements} requisitos aprobados · ${c.requiredCriteria} criterios obligatorios · ${c.acceptedDecisions} ADRs aceptadas`;
  return { modeLabel, riskLabel, showRiskBadge, baselineLabel, countsLine };
}

export function summarizeAutonomyPolicy(policy: AutonomyPolicyView): string {
  if (policy.revokedAt !== null) {
    return 'Revocada: toda delegación automática bloqueada hasta nueva autorización.';
  }
  if (policy.paused) {
    return 'Pausada manualmente: nuevas acciones automáticas detenidas.';
  }
  const delegated: string[] = [];
  if (policy.allowOrdinaryChanges) delegated.push('cambios ordinarios');
  if (policy.allowTests) delegated.push('pruebas');
  const gated: string[] = [];
  if (policy.requireApprovalForCritical) gated.push('críticos');
  if (policy.requireApprovalForScope) gated.push('alcance');
  if (policy.requireApprovalForDelivery) gated.push('entrega');
  const budget = policy.maxBudgetCents !== null ? ` · tope ${policy.maxBudgetCents}c` : '';
  return `Activa · delegado: ${delegated.join(', ') || 'nada'} · exige decisión: ${gated.join(', ') || 'ninguno'}${budget}.`;
}

export function formatGateReport(gate: GateSummaryInput): string {
  const label = GATE_STATUS_LABELS[gate.gateStatus] ?? gate.gateStatus;
  const c = gate.counters;
  const head = `${label} · SHA ${gate.candidateSha.slice(0, 7)} (${gate.worktreeState}) · ${c.passed}/${c.totalCriteria} ok (fallos: ${c.failed}, parciales: ${c.partial}, bloqueados: ${c.blocked}, obsoletos: ${c.stale}, sin ejecutar: ${c.notRun}, N/A: ${c.notApplicableJustified})`;
  if (gate.blockingReasons.length === 0) return head;
  return `${head}\nBloqueos: ${gate.blockingReasons.join('; ')}`;
}

/** Valida de forma determinista si se puede enviar una aceptación de candidata (AE-26, AE-34). */
export function canAcceptCandidate(
  gate: GateSummaryInput | null,
  partialScope: boolean,
  scopeNote: string,
): { allowed: boolean; reason: string } {
  if (!gate) return { allowed: false, reason: 'Evalúa el gate sobre un SHA candidato primero.' };
  if (gate.worktreeState === 'dirty' || gate.gateStatus === 'preliminary_dirty') {
    return { allowed: false, reason: 'Un árbol sucio nunca puede aceptarse como candidata entregable.' };
  }
  if (gate.worktreeState !== 'clean' || !/^[a-f\d]{7,64}$/i.test(gate.candidateSha)) {
    return { allowed: false, reason: 'Falta un SHA candidato válido y un árbol limpio comprobado.' };
  }
  if (hasCompleteGateEvidence(gate)) {
    return { allowed: true, reason: 'Gate completo superado; merge/publicación/despliegue siguen separados.' };
  }
  if (partialScope && scopeNote.trim().length > 0) {
    return { allowed: true, reason: 'Aceptación parcial explícita con limitaciones documentadas.' };
  }
  return {
    allowed: false,
    reason: 'Gate bloqueado: resuelve los bloqueos o marca alcance parcial con nota explícita.',
  };
}

function hasCompleteGateEvidence(gate: GateSummaryInput): boolean {
  const c = gate.counters;
  const values = Object.values(c);
  return gate.deliverable && gate.gateStatus === 'ready' && gate.worktreeState === 'clean'
    && /^[a-f\d]{7,64}$/i.test(gate.candidateSha) && gate.blockingReasons.length === 0
    && values.every((n) => Number.isSafeInteger(n) && n >= 0)
    && c.requiredCriteria <= c.totalCriteria
    && c.passed + c.failed + c.partial + c.blocked + c.stale + c.notRun + c.notApplicableJustified === c.totalCriteria;
}

/**
 * Respuestas deterministas a consultas clave de ingeniería (AE-35, AE-T45).
 * Nunca inventa porcentajes ni oculta incógnitas.
 */
export function answerEngineeringQuery(
  kind: 'pending' | 'deliverable' | 'decisions',
  snap: EngineeringSnapshot,
  gate?: GateSummaryInput | null,
): string {
  if (kind === 'decisions') {
    const accepted = snap.decisions.filter((d) => d.status === 'accepted');
    const proposed = snap.decisions.filter((d) => d.status === 'proposed');
    if (accepted.length === 0 && proposed.length === 0) {
      return 'No hay decisiones arquitectónicas (ADRs) registradas para este proyecto.';
    }
    const lines: string[] = [];
    if (accepted.length > 0) {
      lines.push(`Vigentes (${accepted.length}): ${accepted.map((d) => `${d.decisionKey} (${d.title})`).join(', ')}.`);
    }
    if (proposed.length > 0) {
      lines.push(`Pendientes de decisión (${proposed.length}): ${proposed.map((d) => `${d.decisionKey} (${d.title})`).join(', ')}.`);
    }
    return lines.join(' ');
  }

  if (kind === 'deliverable') {
    if (snap.activeRevision?.status !== 'approved') {
      return 'No entregable: no existe un baseline de alcance aprobado.';
    }
    if (!gate) {
      return `Estado de entrega desconocido para R${snap.activeRevision.revisionNo}: falta evaluar el gate sobre un SHA candidato.`;
    }
    if (gate.worktreeState === 'dirty' || gate.gateStatus === 'preliminary_dirty') {
      return `No entregable (gate preliminar sobre árbol sucio en ${gate.candidateSha.slice(0, 7)}): se requiere commit limpio para aceptar candidata.`;
    }
    if (hasCompleteGateEvidence(gate)) {
      return `Candidata lista para aceptación técnica en ${gate.candidateSha.slice(0, 7)} (R${snap.activeRevision.revisionNo}, ${gate.counters.passed}/${gate.counters.totalCriteria} criterios superados). Merge, publicación y despliegue siguen requiriendo autorización separada.`;
    }
    return `Bloqueado en ${gate.candidateSha.slice(0, 7)}: ${gate.blockingReasons.join('; ') || 'criterios obligatorios pendientes'}.`;
  }

  // kind === 'pending'
  const gaps: string[] = [];
  if (snap.activeRevision?.status !== 'approved') {
    gaps.push('aprobar baseline de alcance');
  }
  if (snap.counters.proposedDecisions > 0) {
    gaps.push(`${snap.counters.proposedDecisions} ADR(s) pendiente(s)`);
  }
  if (gate && !hasCompleteGateEvidence(gate)) {
    const pendingCrit =
      gate.counters.failed + gate.counters.partial + gate.counters.blocked + gate.counters.stale + gate.counters.notRun;
    gaps.push(`${pendingCrit} criterio(s) sin evidencia vigente en ${gate.candidateSha.slice(0, 7)}`);
  } else if (!gate) {
    gaps.push('evaluación de gate pendiente (SHA candidato desconocido)');
  }
  return gaps.length === 0
    ? `Sin pendientes bloqueantes en R${snap.activeRevision?.revisionNo ?? '?'}.`
    : `Pendiente: ${gaps.join(' · ')}.`;
}
