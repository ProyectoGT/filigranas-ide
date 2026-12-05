import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGateBeforeAccept,
  computeAmbientState,
  computePhaseIndex,
  formatKeySpec,
  matchKeySpec,
  resolveTempo,
  resolveThemeAndTone,
  searchSettings,
  shouldHoldToastInFocus,
  shouldShowToolTabs,
} from '../src/contraluz6Logic.ts';

test('Contraluz VI: resuelve temas Claro, Grafito, Negro profundo y migración de oscuro', () => {
  assert.deepEqual(resolveThemeAndTone('claro', 'negro', true), { theme: 'light', tone: null });
  assert.deepEqual(resolveThemeAndTone('grafito', 'negro', false), { theme: 'dark', tone: 'grafito' });
  assert.deepEqual(resolveThemeAndTone('negro', 'grafito', false), { theme: 'dark', tone: 'negro' });
  assert.deepEqual(resolveThemeAndTone('oscuro', 'negro', false), { theme: 'dark', tone: 'grafito' });
  assert.deepEqual(resolveThemeAndTone('sistema', 'negro', true), { theme: 'dark', tone: 'negro' });
  assert.deepEqual(resolveThemeAndTone('sistema', 'grafito', true), { theme: 'dark', tone: 'grafito' });
  assert.deepEqual(resolveThemeAndTone('sistema', 'negro', false), { theme: 'light', tone: null });
});

test('Contraluz VI: Calma siempre prevalece sobre Ritmo', () => {
  assert.equal(resolveTempo(true, 'ceremonial', 'pointer'), 'instrumental');
  assert.equal(resolveTempo(true, 'auto', 'pointer'), 'instrumental');
  assert.equal(resolveTempo(false, 'auto', 'pointer'), 'ceremonial');
  assert.equal(resolveTempo(false, 'auto', 'key'), 'instrumental');
  assert.equal(resolveTempo(false, 'ceremonial', 'key'), 'ceremonial');
});

test('Contraluz VI: atajo configurable de Focus formatea y coincide correctamente', () => {
  const spec = { meta: true, ctrl: false, alt: false, shift: true, key: 'j' };
  assert.equal(formatKeySpec(spec), '⌘⇧J');
  assert.equal(matchKeySpec({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, key: 'J' }, spec), true);
  assert.equal(matchKeySpec({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: 'j' }, spec), false);
});

test('Contraluz VI: Focus retiene avisos informativos pero nunca errores, permisos ni bloqueos', () => {
  assert.equal(shouldHoldToastInFocus(true, 'workbench', 'Archivo guardado'), true);
  assert.equal(shouldHoldToastInFocus(false, 'workbench', 'Archivo guardado'), false);
  assert.equal(shouldHoldToastInFocus(true, 'ajustes', 'Archivo guardado'), false);
  assert.equal(shouldHoldToastInFocus(true, 'workbench', 'No se pudo guardar'), false);
  assert.equal(shouldHoldToastInFocus(true, 'workbench', 'Permiso pendiente en Claude'), false);
  assert.equal(shouldHoldToastInFocus(true, 'workbench', 'Gate bloqueado'), false);
  assert.equal(shouldHoldToastInFocus(true, 'workbench', 'Cambio reversible', { undo: () => {} }), false);
});

test('Contraluz VI: el banco de herramientas oculta pestañas con menos de dos documentos', () => {
  assert.equal(shouldShowToolTabs([]), false);
  assert.equal(shouldShowToolTabs([{ id: '__tree' }]), false);
  assert.equal(shouldShowToolTabs([{ id: '__tree' }, { id: 'a.ts' }]), true);
});

test('Contraluz VI: el gate incompleto bloquea aceptar en todas las vías', () => {
  assert.equal(checkGateBeforeAccept(null).allowed, true);
  const noBaseline = checkGateBeforeAccept({
    hasContract: true,
    hasActiveRevision: false,
    totalCriteria: 3,
    gate: null,
  });
  assert.equal(noBaseline.allowed, false);

  const incompleteGate = checkGateBeforeAccept({
    hasContract: true,
    hasActiveRevision: true,
    totalCriteria: 6,
    gate: {
      gateStatus: 'blocked',
      deliverable: false,
      candidateSha: 'abcdef1',
      worktreeState: 'clean',
      blockingReasons: ['Faltan criterios'],
      counters: { totalCriteria: 6, requiredCriteria: 6, passed: 3, failed: 1, partial: 1, blocked: 1, stale: 0, notRun: 0, notApplicableJustified: 0 },
    },
  });
  assert.equal(incompleteGate.allowed, false);
  if (!incompleteGate.allowed) {
    assert.equal(incompleteGate.passed, 3);
    assert.equal(incompleteGate.total, 6);
  }
});

test('Contraluz VI: estado ambiental y fases derivan de actividad real', () => {
  assert.equal(computeAmbientState({ halted: true, running: 2, waiting: 1, alerts: 0 }), 'halt');
  assert.equal(computeAmbientState({ halted: false, running: 2, waiting: 1, alerts: 0 }), 'run');
  assert.equal(computeAmbientState({ halted: false, running: 0, waiting: 1, alerts: 0 }), 'wait');
  assert.equal(computeAmbientState({ halted: false, running: 0, waiting: 0, alerts: 0 }), 'idle');

  assert.equal(computePhaseIndex({ hasContract: false, hasActiveRevision: false, totalCriteria: 0, running: 0, gatePassed: 0, gateTotal: 0, gateDeliverable: false }), 0);
  assert.equal(computePhaseIndex({ hasContract: true, hasActiveRevision: true, totalCriteria: 4, running: 1, gatePassed: 0, gateTotal: 4, gateDeliverable: false }), 3);
  assert.equal(computePhaseIndex({ hasContract: true, hasActiveRevision: true, totalCriteria: 4, running: 0, gatePassed: 4, gateTotal: 4, gateDeliverable: true }), 5);
});

test('Contraluz VI: búsqueda de Ajustes encuentra por sinónimos', () => {
  const oscuro = searchSettings('oscuro');
  assert.equal(oscuro[0]?.[0], 'apariencia');
  assert.equal(oscuro[0]?.[1], 'Tema');

  const anim = searchSettings('menos animación');
  const animCats = new Set(anim.map((x) => x[0]));
  assert.ok(animCats.has('movimiento'));
  assert.ok(animCats.has('atajos'));

  const movil = searchSettings('móvil');
  assert.equal(movil[0]?.[0], 'integraciones');
  assert.equal(movil[0]?.[1], 'Remote');
});
