import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diaDelAno, fechaLarga, fmtTokens, hace, hhmm, SETTINGS_SEARCH_INDEX } from '../src/app/domain/formatters.ts';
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
  const decisions = [
    {
      decisionId: 'd1',
      project: '/repo',
      sessionId: 1,
      decisionKind: 'route',
      tier: 'T1',
      mode: 'observe_only',
      reason: 'Clasificación de solo lectura',
      costTokens: 120,
      costMs: 14,
      createdAt: Date.now(),
    },
  ];
  const manifests = [
    {
      manifestId: 'm1',
      project: '/repo',
      sessionId: 1,
      hash: 'abc123',
      tokensTotal: 1420,
      sectionsJson: '[]',
      createdAt: Date.now(),
    },
  ];

  const pulso = projectDecisionsToPulso(decisions as never);
  assert.equal(pulso.length, 1);
  assert.equal(pulso[0].decisionId, 'd1');

  const zone = buildConsoleEquipoZone(decisions as never, manifests as never);
  assert.equal(zone.mode, 'observe_only');
  assert.equal(zone.zoneId, 'equipo');
  assert.equal(zone.lastManifestTokens, 1420);
  assert.equal(zone.recentPulso.length, 1);
});
