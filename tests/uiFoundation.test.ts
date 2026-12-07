import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, sanitizeUrl, safeText } from '../src/ui/sanitize.ts';
import { createAsyncLoadGuard } from '../src/ui/asyncGuard.ts';
import { createVisibilityPoller } from '../src/ui/visibility.ts';
import { buildConsoleEquipoZone, projectDecisionsToPulso } from '../src/ui/jevContracts.ts';
import {
  MACOS_TRAFFIC_LIGHT,
  UI_STORAGE_KEY,
  UI_STORE_VERSION,
  migrateUiStorageV0ToV1,
  type StorageLike,
} from '../src/ui/store.ts';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
  };
}

test('H2 sanitize: escapa HTML y bloquea URLs peligrosas (javascript:, data:)', () => {
  assert.equal(escapeHtml(`<img src=x onerror="alert('xss')">`), '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;');
  assert.equal(sanitizeUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeUrl('//evil.example/x'), null);
  assert.equal(sanitizeUrl('https://github.com/ProyectoGT/filigranas-ide'), 'https://github.com/ProyectoGT/filigranas-ide');
  assert.equal(sanitizeUrl('#workbench'), '#workbench');
  assert.equal(safeText('hola\0mundo', 6), 'holamu…');
});

test('H2 store: migración idempotente localStorage v0 -> v1 conserva claves reales Contraluz VI', () => {
  const storage = memoryStorage({
    'contraluz.themePref': JSON.stringify('amoled'),
    'filigranas.contraluz.prefs': JSON.stringify({ calma: true }),
    'filigranas.borradores': JSON.stringify({ 'sess-1': 'borrador intacto' }),
  });

  const first = migrateUiStorageV0ToV1(storage);
  assert.equal(first.version, UI_STORE_VERSION);
  assert.equal(first.theme, 'amoled');
  assert.equal(first.calma, true);
  assert.equal(first.drafts['sess-1'], 'borrador intacto');
  assert.ok(storage.data[UI_STORAGE_KEY], 'debe persistir esquema v1');

  // Segunda ejecución idempotente: no sobrescribe estado v1 con claves antiguas.
  storage.data['contraluz.themePref'] = JSON.stringify('light');
  const second = migrateUiStorageV0ToV1(storage);
  assert.equal(second.theme, 'amoled');
  assert.equal(second.drafts['sess-1'], 'borrador intacto');
});

test('H2 semáforo macOS: constantes cumplen norma obligatoria 48pt / x:16 y:16 / 23pt', () => {
  assert.equal(MACOS_TRAFFIC_LIGHT.headerHeightPt, 48);
  assert.equal(MACOS_TRAFFIC_LIGHT.originXPt, 16);
  assert.equal(MACOS_TRAFFIC_LIGHT.originYPt, 16);
  assert.equal(MACOS_TRAFFIC_LIGHT.spacingPt, 23);
});

test('H2 contratos H3 Jev: proyección de solo lectura (observe_only) sin activar autonomía H3', () => {
  const decisions = [
    {
      decisionId: 'dec_1',
      runId: 42,
      project: '/p',
      decisionKind: 'D-SKILL',
      tier: 'T0',
      mode: 'sombra',
      choiceJson: '["implement"]',
      alternatives: '[]',
      reason: 'huella rust_ts',
      evidenceJson: '{}',
      costTokens: 0,
      costMs: 1,
      createdAt: 1700000000,
    },
  ];
  const manifests = [
    {
      manifestId: 'ctx_42',
      runId: 42,
      project: '/p',
      adapter: 'claude',
      delivery: 'system+first_user',
      segmentsJson: '[]',
      nativeJson: '[]',
      excludedJson: '[]',
      hashTotal: 'abc123',
      tokensTotal: 1026,
      createdAt: 1700000000,
    },
  ];
  const pulso = projectDecisionsToPulso(decisions);
  assert.equal(pulso.length, 1);
  assert.equal(pulso[0].decisionId, 'dec_1');
  const zone = buildConsoleEquipoZone(decisions, manifests);
  assert.equal(zone.zoneId, 'equipo');
  assert.equal(zone.mode, 'observe_only');
  assert.equal(zone.lastManifestTokens, 1026);
  assert.equal(zone.recentPulso.length, 1);
});

test('H2 visibility poller (HALL-021): pausa setInterval cuando el documento está oculto y limpia al detener', () => {
  let hidden = false;
  let listener: (() => void) | null = null;
  let calls = 0;
  const fakeDoc = {
    get hidden() { return hidden; },
    addEventListener(_t: 'visibilitychange', fn: () => void) { listener = fn; },
    removeEventListener(_t: 'visibilitychange', fn: () => void) { if (listener === fn) listener = null; },
  };
  const poller = createVisibilityPoller(() => { calls++; }, 10_000, fakeDoc);
  poller.start();
  assert.equal(poller.isRunning(), true);

  hidden = true;
  listener?.();
  assert.equal(poller.isRunning(), false, 'debe pausar el intervalo cuando la ventana pierde visibilidad');

  hidden = false;
  listener?.();
  assert.equal(poller.isRunning(), true, 'debe reanudar al recuperar visibilidad');
  assert.equal(calls, 1, 'debe refrescar una vez al volver a visible');

  poller.stop();
  assert.equal(poller.isRunning(), false);
  assert.equal(listener, null, 'debe retirar el listener visibilitychange al detener');
});

test('H2 asyncLoadGuard (HALL-018): aborta cargas obsoletas al navegar rápido entre vistas/proyectos', () => {
  const guard = createAsyncLoadGuard();
  const t1 = guard.begin();
  assert.equal(t1.isCurrent(), true);
  assert.equal(t1.signal.aborted, false);

  const t2 = guard.begin();
  assert.equal(t1.isCurrent(), false, 'la carga anterior queda invalidada');
  assert.equal(t1.signal.aborted, true, 'la carga anterior recibe abort');
  assert.equal(t2.isCurrent(), true);

  guard.cancel();
  assert.equal(t2.isCurrent(), false);
  assert.equal(t2.signal.aborted, true);
});
