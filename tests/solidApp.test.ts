import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ContextManifestRecord, JevDecisionRecord } from '../src/ipc.ts';
import { diaDelAno, fechaLarga, fmtTokens, hace, hhmm, SETTINGS_SEARCH_INDEX } from '../src/app/domain/formatters.ts';
import { normalizeSessionMsg, parseHistoryEntry } from '../src/app/domain/sessionProtocol.ts';
import { buildConsoleEquipoZone, projectDecisionsToPulso } from '../src/ui/jevContracts.ts';
import { MACOS_TRAFFIC_LIGHT } from '../src/ui/store.ts';

test('formateadores de dominio y búsqueda de ajustes por sinónimos', () => {
  const sample = new Date(2026, 5, 15, 9, 7);
  assert.match(fechaLarga(sample), /15 de junio/);
  assert.equal(diaDelAno(sample), 166);
  assert.equal(hhmm(sample), '09:07');
  assert.equal(fmtTokens(1500), '1.5k');
  assert.equal(fmtTokens(2_400_000), '2.4M');
  assert.equal(hace(Date.now() - 5000), 'hace un momento');
  assert.ok(SETTINGS_SEARCH_INDEX.some((s) => s.keywords.includes('amoled')));
  assert.ok(SETTINGS_SEARCH_INDEX.some((s) => s.keywords.includes('observe_only')));
});

test('norma obligatoria del semáforo macOS preservada en constantes de arquitectura', () => {
  assert.equal(MACOS_TRAFFIC_LIGHT.headerHeightPt, 48);
  assert.equal(MACOS_TRAFFIC_LIGHT.originXPt, 16);
  assert.equal(MACOS_TRAFFIC_LIGHT.originYPt, 16);
  assert.equal(MACOS_TRAFFIC_LIGHT.spacingPt, 23);
});

test('superficies H3 Jev en H2 proyectan datos reales en modo estricto observe_only', () => {
  const decisions: JevDecisionRecord[] = [
    {
      decisionId: 'd1',
      runId: null,
      project: '/repo',
      decisionKind: 'route',
      tier: 'T1',
      mode: 'observe_only',
      choiceJson: '{}',
      alternatives: '[]',
      reason: 'Clasificación de solo lectura',
      evidenceJson: '{}',
      costTokens: 120,
      costMs: 14,
      createdAt: Date.now(),
    },
  ];
  const manifests: ContextManifestRecord[] = [
    {
      manifestId: 'm1',
      runId: null,
      project: '/repo',
      adapter: 'claude',
      delivery: 'prompt',
      segmentsJson: '[]',
      nativeJson: '{}',
      excludedJson: '[]',
      hashTotal: 'abc123',
      tokensTotal: 1420,
      createdAt: Date.now(),
    },
  ];

  const pulso = projectDecisionsToPulso(decisions);
  assert.equal(pulso.length, 1);
  assert.equal(pulso[0].decisionId, 'd1');

  const zone = buildConsoleEquipoZone(decisions, manifests);
  assert.equal(zone.mode, 'observe_only');
  assert.equal(zone.zoneId, 'equipo');
  assert.equal(zone.lastManifestTokens, 1420);
  assert.equal(zone.recentPulso.length, 1);
});

test('protocolo de sesión: normaliza streaming, permisos e historial reales de Claude Code y ACP', () => {
  // Claude Code stream_event delta
  const claudeDelta = normalizeSessionMsg({
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hola ' } },
  });
  assert.deepEqual(claudeDelta, { kind: 'delta', text: 'Hola ' });

  // Claude Code assistant final message (anidado en message.content[])
  const claudeFinal = normalizeSessionMsg({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text: 'Hola mundo' }] },
  });
  assert.deepEqual(claudeFinal, { kind: 'assistant_final', text: 'Hola mundo' });

  // Claude Code control_request (anidado en request.tool_name / request.input)
  const claudePerm = normalizeSessionMsg({
    type: 'control_request',
    request_id: 'req-42',
    request: { tool_name: 'Bash', input: { command: 'pnpm test' } },
  });
  assert.equal(claudePerm.kind, 'permission');
  if (claudePerm.kind === 'permission') {
    assert.equal(claudePerm.perm.requestId, 'req-42');
    assert.equal(claudePerm.perm.toolName, 'Bash');
    assert.match(claudePerm.perm.summary, /pnpm test/);
  }

  // ACP update agent_message_chunk
  const acpDelta = normalizeSessionMsg({
    type: 'update',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Delta ACP' } },
  });
  assert.deepEqual(acpDelta, { kind: 'delta', text: 'Delta ACP' });

  // ACP permission
  const acpPerm = normalizeSessionMsg({
    type: 'permission',
    requestId: 'acp-7',
    toolCall: { title: 'edit_file', rawInput: { path: 'src/app.tsx' } },
  });
  assert.equal(acpPerm.kind, 'permission');
  if (acpPerm.kind === 'permission') {
    assert.equal(acpPerm.perm.requestId, 'acp-7');
    assert.equal(acpPerm.perm.toolName, 'edit_file');
  }

  // Cierre por exit / paused / error
  assert.equal(normalizeSessionMsg({ type: 'exit' }).kind, 'turn_end');
  assert.equal(normalizeSessionMsg({ type: 'paused' }).kind, 'turn_end');
  assert.deepEqual(normalizeSessionMsg({ type: 'error', error: 'timeout' }), {
    kind: 'turn_end',
    reason: 'error',
    error: 'timeout',
  });

  // Historial Claude Code anidado
  const hist = parseHistoryEntry(
    { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Revisa este diff' }] } },
    's1',
    0,
  );
  assert.deepEqual(hist, { id: 'h-s1-0', role: 'user', author: 'Tú', text: 'Revisa este diff' });
});
