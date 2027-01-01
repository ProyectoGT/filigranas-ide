import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  attentionActions,
  APPROVAL_TTL_MS,
  buildKillSwitchReport,
  canGrantPublicQa,
  qaMutationBinding,
  qaMutationCommand,
  classifyEnvironment,
  computeApprovalFingerprint,
  currentJourneyStep,
  deriveEncargosFallback,
  enrichActionItem,
  evaluateApprovalValidity,
  formatSandboxSummary,
  formatStepObserved,
  parseStopUnconfirmedError,
  resolveBlockReason,
} from '../src/app/control/controlLogic.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('H4.9 kill-switch: parsea fallos de automation_stop_unconfirmed y nunca marca un error como detenido', () => {
  const err =
    'automation_stop_unconfirmed: la pausa está activa, pero no confirmaron la parada coolify: timeout; cloudflare: sin confirmación en el plazo';
  const parsed = parseStopUnconfirmedError(err);
  assert.equal(parsed.get('coolify'), 'timeout');
  assert.equal(parsed.get('cloudflare'), 'sin confirmación en el plazo');

  const report = buildKillSwitchReport({
    paused: true,
    integrations: [
      { id: 'github', health: { state: 'ready', detail: 'ok' }, operations: [], jevGate: null, jevEnabled: false },
      { id: 'coolify', health: { state: 'ready', detail: 'ok' }, operations: [], jevGate: null, jevEnabled: false },
    ],
    error: err,
    timestampMs: 1000,
  });

  assert.equal(report.paused, true);
  assert.equal(report.confirmed, false);
  const dok = report.items.find((i) => i.id === 'coolify');
  const gh = report.items.find((i) => i.id === 'github');
  assert.equal(dok?.state, 'failed');
  assert.equal(dok?.error, 'timeout');
  assert.equal(gh?.state, 'stopped');
});

test('H4.9 kill-switch: reporte estructurado distingue detenidas, fallidas e inciertas', () => {
  const report = buildKillSwitchReport({
    paused: true,
    structuredResults: [
      { id: 'github', report: { stopped: 2, uncertain: 0 }, error: null },
      { id: 'coolify', report: { stopped: 1, uncertain: 1 }, error: null },
      { id: 'cloudflare', report: null, error: 'sin confirmación en el plazo' },
    ],
  });

  assert.equal(report.confirmed, false);
  assert.equal(report.items[0].state, 'stopped');
  assert.equal(report.items[0].stoppedCount, 2);
  assert.equal(report.items[1].state, 'uncertain');
  assert.equal(report.items[1].uncertainCount, 1);
  assert.equal(report.items[2].state, 'failed');
  assert.equal(report.items[2].error, 'sin confirmación en el plazo');
});

test('H4.9 kill-switch: un error de transporte jamás se muestra como detenido', () => {
  const report = buildKillSwitchReport({
    paused: false,
    integrations: [
      { id: 'github', health: { state: 'ready', detail: 'ok' }, operations: [], jevGate: null, jevEnabled: false },
    ],
    error: 'NETWORK: IPC desconectado',
  });

  assert.equal(report.paused, false);
  assert.equal(report.confirmed, false);
  assert.equal(report.tone, 'error');
  assert.equal(report.items[0].state, 'unconfirmed');
});

test('H4.9 kill-switch (punto 2): con cero integraciones usa tono neutro y nunca verde engañoso', () => {
  const emptyReport = buildKillSwitchReport({
    paused: true,
    integrations: [],
  });
  assert.equal(emptyReport.paused, true);
  assert.equal(emptyReport.confirmed, false);
  assert.equal(emptyReport.tone, 'neutral');
  assert.equal(emptyReport.headline, 'Pausa activa. No hay integraciones que detener.');

  const confirmedReport = buildKillSwitchReport({
    paused: true,
    integrations: [
      { id: 'cloudflare', health: { state: 'ready', detail: 'ok' }, operations: [], jevGate: null, jevEnabled: false },
    ],
  });
  assert.equal(confirmedReport.confirmed, true);
  assert.equal(confirmedReport.tone, 'ok');
  assert.match(confirmedReport.headline, /Parada confirmada/);
});

test('H4.9 aprobaciones (punto 1): bloquea aprobación a ciegas si faltan destino exacto, entorno o plan', () => {
  // Caso incompleto DNS (destino genérico `dns`, entorno sin clasificar, plan vacío)
  const blindDns = enrichActionItem(
    {
      id: 50,
      rootId: 'r1',
      kind: 'external_mutation',
      provider: 'cloudflare',
      targetKey: 'dns',
      headSha: 'a83bb8a91c2d4e5f6a7b8c9d0e1f2a3b4c5d6e7f',
      intentJson: '{}',
      status: 'reserved',
      observed: null,
      createdAt: 100,
      updatedAt: 100,
      encargoId: 14,
      operation: 'cloudflare.apply_dns',
      needsApproval: true,
    },
    [],
  );
  assert.equal(blindDns.approvalBlocked, true);
  assert.ok(blindDns.approvalBlockReasons.some((r) => r.includes('destino exacto')));
  assert.ok(blindDns.approvalBlockReasons.some((r) => r.includes('entorno')));
  assert.ok(blindDns.approvalBlockReasons.some((r) => r.includes('zona DNS')));
  assert.ok(blindDns.approvalBlockReasons.some((r) => r.includes('valor nuevo')));

  // Caso completo DNS (zona, registro, valor actual, valor nuevo, entorno y destino exacto)
  const completeDns = enrichActionItem(
    {
      id: 51,
      rootId: 'r1',
      kind: 'external_mutation',
      provider: 'cloudflare',
      targetKey: 'CNAME staging.filigranas.app (filigranas.app)',
      headSha: 'a83bb8a91c2d4e5f6a7b8c9d0e1f2a3b4c5d6e7f',
      intentJson: JSON.stringify({
        environment: 'staging',
        zone: 'filigranas.app',
        recordType: 'CNAME',
        recordName: 'staging.filigranas.app',
        beforeValue: 'old-stg.coolify.internal',
        afterValue: 'new-stg.coolify.internal',
      }),
      status: 'reserved',
      observed: null,
      createdAt: 100,
      updatedAt: 100,
      encargoId: 14,
      operation: 'cloudflare.apply_dns',
      needsApproval: true,
    },
    [],
  );
  assert.equal(completeDns.approvalBlocked, false);
  assert.deepEqual(completeDns.approvalBlockReasons, []);
  assert.equal(completeDns.dnsDetails?.zone, 'filigranas.app');
  assert.equal(completeDns.dnsDetails?.record, 'CNAME staging.filigranas.app');
  assert.equal(completeDns.dnsDetails?.beforeValue, 'old-stg.coolify.internal');
  assert.equal(completeDns.dnsDetails?.afterValue, 'new-stg.coolify.internal');

  // Caso Coolify sin servicio ni SHA -> bloqueado
  const blindCoolify = enrichActionItem(
    {
      id: 52,
      rootId: 'r1',
      kind: 'staging_deploy',
      provider: 'coolify',
      targetKey: 'coolify-staging-api',
      headSha: null,
      intentJson: '{"environment":"staging"}',
      status: 'reserved',
      observed: null,
      createdAt: 100,
      updatedAt: 100,
      encargoId: 14,
      operation: 'coolify.deploy_staging',
      needsApproval: true,
    },
    [],
  );
  assert.equal(blindCoolify.approvalBlocked, true);
  assert.ok(blindCoolify.approvalBlockReasons.some((r) => r.includes('servicio')));
  assert.ok(blindCoolify.approvalBlockReasons.some((r) => r.includes('SHA')));

  // Formato conciso de sbx y resumen de JSON en pasos (punto 3)
  assert.equal(
    formatSandboxSummary({
      available: true,
      backend: 'sbx',
      version: 'sbx version v0.55.0 4e3a1998da25c1634f14e4c6ddc6ccefc9904449 (build 46438929366.1)',
      dockerEngineDetected: true,
      fallbackForbidden: true,
      reason: 'ok',
    }),
    'Disponible · 0.55.0',
  );
  assert.equal(formatStepObserved('{"runtimeId":"sbx-14"}'), 'runtimeId: sbx-14');
});

test('H4.9 aprobaciones: clasifica producción claramente y vincula la aprobación al contenido exacto y TTL', () => {
  assert.equal(classifyEnvironment('coolify-prod-api', 'coolify.deploy', '{}'), 'production');
  assert.equal(classifyEnvironment('zone-main', 'cloudflare.apply_dns', '{"environment":"production"}'), 'production');
  assert.equal(classifyEnvironment('coolify-staging-web', 'coolify.deploy_staging', '{}'), 'staging');
  assert.equal(classifyEnvironment('localhost:3000', 'browser_qa.run', '{}'), 'local');

  const action = enrichActionItem(
    {
      id: 42,
      rootId: 'r1',
      kind: 'external_mutation',
      provider: 'coolify',
      targetKey: 'app-production-eu',
      headSha: 'abcdef1234567890abcdef1234567890abcdef12',
      intentJson: '{"plan":"deploy-v2"}',
      status: 'reserved',
      observed: null,
      createdAt: 100,
      updatedAt: 100,
      encargoId: 7,
      operation: 'coolify.deploy',
      needsApproval: true,
    },
    [],
  );

  assert.equal(action.environment, 'production');

  const startedAt = 1_000_000;
  const session = {
    actionId: action.id,
    reviewId: 'rev-1',
    message: 'review msg',
    code: 'abcdef123456',
    startedAtMs: startedAt,
    expiresAtMs: startedAt + APPROVAL_TTL_MS,
    contentFingerprint: computeApprovalFingerprint(action),
  };

  // Válida dentro de TTL con el mismo contenido.
  assert.equal(evaluateApprovalValidity(session, action, startedAt + 60_000).valid, true);

  // Caduca al superar el TTL de 5 minutos.
  const expired = evaluateApprovalValidity(session, action, startedAt + APPROVAL_TTL_MS + 1);
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'ttl');

  // Caduca al cambiar el SHA o el plan exacto.
  const mutated = { ...action, headSha: '9999999999999999999999999999999999999999' };
  const changed = evaluateApprovalValidity(session, mutated, startedAt + 10_000);
  assert.equal(changed.valid, false);
  assert.equal(changed.reason, 'changed');
});

test('H4.9 supervisión: deriva encargos, paso actual y motivo real de bloqueo', () => {
  const encargos = deriveEncargosFallback(
    {
      project: '/repo',
      jevAutonomyMode: 'off',
      sandbox: { available: false, backend: null, version: null, dockerEngineDetected: false, fallbackForbidden: true, reason: 'sbx_missing' },
      budget: {
        project: '/repo',
        encargoId: null,
        spentCents: 180,
        estimatedCents: 200,
        maxBudgetCents: 200,
        tokensIn: 1000,
        tokensCached: 0,
        tokensOut: 500,
        interventionThresholdPct: 25,
        interventionRequired: false,
        budgetExceeded: false,
      },
      recentEvents: [
        {
          id: 1,
          encargoId: 12,
          project: '/repo',
          stage: 'admision',
          status: 'blocked_sbx',
          detail: 'sbx no instalado en el host',
          actor: 'admission',
          createdAt: 100,
        },
      ],
      activeEnvelopes: 0,
      blockedEnvelopes: 1,
    },
    {
      globalPaused: false,
      revocations: [],
      roots: [
        {
          rootId: 'r12',
          project: '/repo',
          incidentKey: 'encargo:12',
          objective: 'Entrega staging',
          policy: 'auto_bounded',
          authRev: 1,
          status: 'active',
          repairsUsed: 2,
          stagingDeploysUsed: 1,
          createdAt: 90,
          updatedAt: 100,
        },
      ],
    },
  );

  assert.equal(encargos.length, 1);
  assert.equal(encargos[0].repairsUsed, 2);
  assert.equal(encargos[0].stagingDeploysUsed, 1);
  assert.equal(encargos[0].blockReason, 'sbx no instalado en el host');

  const reason = resolveBlockReason(encargos[0], null, { globalPaused: true, revocations: [], roots: [] });
  assert.match(reason ?? '', /Kill-switch global activo/);

  const step = currentJourneyStep([
    { step: 'sandbox', operation: 'sandbox.create', actionId: 1, status: 'succeeded', headSha: null, observed: null, needsApproval: false, enabled: true },
    { step: 'staging', operation: 'coolify.deploy_staging', actionId: 2, status: 'reserved', headSha: 'abc', observed: null, needsApproval: true, enabled: true },
  ]);
  assert.equal(step?.step, 'staging');
});

test('H4 avisos: cuentan aprobaciones y efectos inciertos, y la pausa visible es la del backend', () => {
  const action = (status: 'reserved' | 'uncertain' | 'running' | 'succeeded', needsApproval: boolean) => ({ status, needsApproval });
  const waiting = [action('reserved', true), action('uncertain', false)];
  assert.deepEqual(attentionActions([...waiting, action('reserved', false), action('running', true), action('succeeded', true)]), waiting);

  // Ninguna vista vuelve a mostrar una pausa que solo exista en la interfaz.
  for (const file of ['src/app/store.ts', 'src/next3/views/Pulso.tsx', 'src/next3/views/Tools.tsx', 'src/next3/views/Conexiones.tsx', 'src/next3/views/Home.tsx']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /autoPaused|toggleAutoPaused/i, file);
  }
});

test('H4.9 invariantes de interfaz: gates cerrados sin control de apertura, cero !important y reduced-motion', () => {
  const surfaceSrc = fs.readFileSync(path.join(ROOT, 'src/app/control/ControlSurface.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/app/control/control.css'), 'utf8');

  assert.match(surfaceSrc, /when=\{cap.jevGate !== null\} fallback=/);
  assert.match(surfaceSrc, /role="switch" aria-label=\{label\(\)\}/);

  // Sin `!important` y respetando `prefers-reduced-motion` y `:root.calma`.
  assert.equal(cssSrc.includes('!important'), false);
  assert.match(cssSrc, /prefers-reduced-motion:\s*reduce/);
  assert.match(cssSrc, /:root\.calma/);

  // Sin em dash en los textos de interfaz.
  assert.equal(surfaceSrc.includes('—'), false);
});

test('Control QA: actor y serialización coinciden para clic, escritura, elección y arrastre', () => {
  const cases = [
    ['click', '', { kind: 'click', selector: '.source' }],
    ['fill', 'hola', { kind: 'fill', selector: '.source', value: 'hola' }],
    ['fill', '', { kind: 'fill', selector: '.source', value: '' }],
    ['select', 'una opción', { kind: 'select', selector: '.source', value: 'una opción' }],
    ['drag', '.target', { kind: 'drag', selector: '.source', to: '.target' }],
  ] as const;
  for (const [kind, value, expected] of cases) {
    const command = qaMutationCommand(kind, ' .source ', value)!;
    assert.deepEqual(command, expected);
    assert.deepEqual(qaMutationBinding(command, 'http://127.0.0.1:1420/form'), {
      actorId: 'user:filigranas',
      actionKind: kind,
      targetSelector: '.source',
      targetUrl: 'http://127.0.0.1:1420',
      paramsJson: JSON.stringify(expected),
    });
  }
  assert.equal(qaMutationCommand('drag', '.source', ' '), null);
  assert.equal(qaMutationCommand('click', '', ''), null);
});

test('Control QA: las webs públicas requieren un solo origen HTTPS en 443 y un lease en marcha', () => {
  const running = {
    id: 1, project: '/repo', workspaceId: 'ws', pageKey: '/', leaseHolder: 'agent' as const,
    status: 'running' as const, updatedAt: 0, allowlist: ['https://example.com'],
  };
  assert.equal(canGrantPublicQa(running), true);
  assert.equal(canGrantPublicQa({ ...running, allowlist: ['https://example.com:443'] }), true);
  for (const allowlist of [[], ['http://example.com:443'], ['https://example.com:8443'], ['https://a.example', 'https://b.example'], ['inválido']]) {
    assert.equal(canGrantPublicQa({ ...running, allowlist }), false);
  }
  assert.equal(canGrantPublicQa({ ...running, status: 'paused' }), false);
  assert.equal(canGrantPublicQa({ ...running, leaseHolder: 'user' }), false);
  assert.equal(canGrantPublicQa(null), false);
});
