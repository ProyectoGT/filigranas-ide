import test from 'node:test';
import assert from 'node:assert/strict';

import {
  answerEngineeringQuery,
  canAcceptCandidate,
  formatGateReport,
  shouldShowEngineeringByDefault,
  shouldShowRiskBadge,
  summarizeAutonomyPolicy,
  summarizeEngineeringSnapshot,
} from '../src/engineeringView.ts';
import type { EngineeringSnapshot } from '../src/ipc.ts';

function makeSnapshot(overrides?: Partial<EngineeringSnapshot>): EngineeringSnapshot {
  return {
    workspace: {
      project: '/tmp/demo',
      workspaceKey: 'default',
      mode: 'direct',
      riskProfile: 'light',
      riskReason: '',
      updatedBy: 'system',
      updatedAt: 0,
      persisted: false,
    },
    contract: null,
    activeRevision: null,
    revisions: [],
    requirements: [],
    decisions: [],
    counters: {
      totalRevisions: 0,
      hasApprovedBaseline: false,
      totalRequirements: 0,
      approvedRequirements: 0,
      totalCriteria: 0,
      requiredCriteria: 0,
      acceptedDecisions: 0,
      proposedDecisions: 0,
    },
    ...overrides,
  };
}

test('AE-33/AE-03: modo directo oculta Ingeniería y el perfil de riesgo salvo escalado a Crítico', () => {
  assert.equal(shouldShowEngineeringByDefault('direct', 'light'), false);
  assert.equal(shouldShowEngineeringByDefault('direct', 'standard'), false);
  assert.equal(shouldShowEngineeringByDefault('direct', 'critical'), true);
  assert.equal(shouldShowEngineeringByDefault('engineering', 'light'), true);

  assert.equal(shouldShowRiskBadge('direct', 'light'), false);
  assert.equal(shouldShowRiskBadge('direct', 'standard'), false);
  assert.equal(shouldShowRiskBadge('direct', 'critical'), true);
  assert.equal(shouldShowRiskBadge('engineering', 'standard'), true);
});

test('AE-T45: consultas deterministas responden con revisiones reales y sin inventar porcentajes', () => {
  const snap = makeSnapshot({
    workspace: {
      project: '/tmp/demo',
      workspaceKey: 'default',
      mode: 'engineering',
      riskProfile: 'standard',
      riskReason: '',
      updatedBy: 'user',
      updatedAt: 100,
      persisted: true,
    },
    activeRevision: {
      id: 1,
      contractId: 1,
      parentRevisionId: null,
      revisionNo: 2,
      status: 'approved',
      intent: 'Autenticación',
      scopeIncluded: '',
      scopeExcluded: '',
      constraintsText: '',
      riskProfile: 'standard',
      sourceRef: null,
      sourceHash: null,
      createdBy: 'user',
      approvedBy: 'bilal',
      approvedAt: 100,
      approvalReason: null,
      createdAt: 90,
    },
    decisions: [
      {
        id: 1,
        contractId: 1,
        revisionId: 1,
        decisionKey: 'ADR-002',
        title: 'SQLite autoritativo',
        context: '',
        alternatives: '',
        decision: '',
        consequences: '',
        status: 'accepted',
        supersededBy: null,
        decidedBy: 'bilal',
        decidedAt: 100,
        createdAt: 95,
      },
    ],
    counters: {
      totalRevisions: 2,
      hasApprovedBaseline: true,
      totalRequirements: 3,
      approvedRequirements: 3,
      totalCriteria: 5,
      requiredCriteria: 4,
      acceptedDecisions: 1,
      proposedDecisions: 0,
    },
  });

  const summary = summarizeEngineeringSnapshot(snap);
  assert.equal(summary.baselineLabel, 'R2 aprobada');
  assert.equal(summary.showRiskBadge, true);

  const decAnswer = answerEngineeringQuery('decisions', snap);
  assert.match(decAnswer, /ADR-002/);

  const unknownGate = answerEngineeringQuery('deliverable', snap, null);
  assert.match(unknownGate, /desconocido/i);

  const dirtyGate = answerEngineeringQuery('deliverable', snap, {
    gateStatus: 'preliminary_dirty',
    deliverable: false,
    candidateSha: 'abcdef123456',
    worktreeState: 'dirty',
    blockingReasons: ['árbol sucio'],
    counters: {
      totalCriteria: 4,
      requiredCriteria: 4,
      passed: 4,
      failed: 0,
      partial: 0,
      blocked: 0,
      stale: 0,
      notRun: 0,
      notApplicableJustified: 0,
    },
  });
  assert.match(dirtyGate, /árbol sucio/i);
  assert.match(dirtyGate, /commit limpio/i);
});

test('AE-34/AE-26: autonomía, formato de gate y guarda de aceptación parcial', () => {
  assert.match(
    summarizeAutonomyPolicy({
      allowOrdinaryChanges: true,
      allowTests: true,
      requireApprovalForCritical: true,
      requireApprovalForScope: true,
      requireApprovalForDelivery: true,
      maxBudgetCents: 500,
      paused: false,
      revokedAt: null,
    }),
    /Activa.*tope 500c/,
  );
  assert.match(
    summarizeAutonomyPolicy({
      allowOrdinaryChanges: true,
      allowTests: true,
      requireApprovalForCritical: true,
      requireApprovalForScope: true,
      requireApprovalForDelivery: true,
      maxBudgetCents: null,
      paused: true,
      revokedAt: 123,
    }),
    /Revocada/,
  );

  const dirtyGate = {
    gateStatus: 'preliminary_dirty',
    deliverable: false,
    candidateSha: 'abcdef123',
    worktreeState: 'dirty',
    blockingReasons: ['árbol sucio'],
    counters: { totalCriteria: 2, requiredCriteria: 2, passed: 2, failed: 0, partial: 0, blocked: 0, stale: 0, notRun: 0, notApplicableJustified: 0 },
  };
  assert.equal(canAcceptCandidate(dirtyGate, true, 'nota').allowed, false);
  assert.match(formatGateReport(dirtyGate), /Preliminar \(árbol sucio\)/);

  const blockedGate = { ...dirtyGate, gateStatus: 'blocked', worktreeState: 'clean', blockingReasons: ['proveedor externo bloqueado'] };
  assert.equal(canAcceptCandidate(blockedGate, false, '').allowed, false);
  assert.equal(canAcceptCandidate(blockedGate, true, '   ').allowed, false);
  assert.equal(canAcceptCandidate(blockedGate, true, 'Proveedor externo deshabilitado').allowed, true);

  const readyGate = { ...blockedGate, gateStatus: 'ready', deliverable: true, blockingReasons: [] };
  assert.equal(canAcceptCandidate(readyGate, false, '').allowed, true);
});
