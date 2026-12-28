import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  aplicarDecisionArista,
  createBrainContextTracker,
  decidirPropuestaCanvas,
  isProposalCard,
  persistirNotaProvisional,
} from '../src/brainCanvasModel.ts';
import type { CanvasEdge } from '../src/next3/types.ts';

test('decidirPropuestaCanvas: fallo o rechazo en modo real conserva propuesta, no anuncia éxito y permite reintentar', async () => {
  const ctx = createBrainContextTracker('A');
  const inFlight = new Set<string>();
  let mutated = 0;
  let calls = 0;

  // 1. API devuelve false (fallo explícito del núcleo)
  const r1 = await decidirPropuestaCanvas({
    card: { id: 'cinf-7', noteId: 'inf-7', proposed: true },
    approve: true,
    real: true,
    inFlight,
    context: ctx,
    decideApi: async () => { calls++; return false; },
    onConfirmed: () => { mutated++; },
  });
  assert.equal(r1, 'failed');
  assert.equal(mutated, 0);
  assert.equal(inFlight.size, 0);

  // 2. API lanza excepción
  const r2 = await decidirPropuestaCanvas({
    card: { id: 'cinf-7', noteId: 'inf-7', proposed: true },
    approve: false,
    real: true,
    inFlight,
    context: ctx,
    decideApi: async () => { calls++; throw new Error('ipc down'); },
    onConfirmed: () => { mutated++; },
  });
  assert.equal(r2, 'failed');
  assert.equal(mutated, 0);
  assert.equal(inFlight.size, 0);

  // 3. API sin confirmación explícita (undefined) o ausente no declara éxito
  const r3 = await decidirPropuestaCanvas({
    card: { id: 'cinf-7', noteId: 'inf-7', proposed: true },
    approve: true,
    real: true,
    inFlight,
    context: ctx,
    decideApi: async () => undefined,
    onConfirmed: () => { mutated++; },
  });
  assert.equal(r3, 'failed');
  assert.equal(mutated, 0);

  const r4 = await decidirPropuestaCanvas({
    card: { id: 'cinf-7', noteId: 'inf-7', proposed: true },
    approve: true,
    real: true,
    inFlight,
    context: ctx,
    decideApi: undefined,
    onConfirmed: () => { mutated++; },
  });
  assert.equal(r4, 'failed');
  assert.equal(mutated, 0);

  // 4. Reintento posterior con confirmación real sí aplica mutación
  let confirmedProject = '';
  const r5 = await decidirPropuestaCanvas({
    card: { id: 'cinf-7', noteId: 'inf-7', proposed: true },
    approve: true,
    share: true,
    real: true,
    inFlight,
    context: ctx,
    decideApi: async (id, approve, share) => {
      calls++;
      assert.equal(id, 'inf-7');
      assert.equal(approve, true);
      assert.equal(share, true);
      return true;
    },
    onConfirmed: (snap) => { mutated++; confirmedProject = snap.projectId; },
  });
  assert.equal(r5, 'confirmed');
  assert.equal(mutated, 1);
  assert.equal(confirmedProject, 'A');
  assert.equal(calls, 3);
});

test('decidirPropuestaCanvas: doble pulsación en vuelo se ignora y cambio A->B o A->B->A descarta resultado tardío', async () => {
  const ctx = createBrainContextTracker('A');
  const inFlight = new Set<string>();
  let release!: (ok: boolean) => void;
  let calls = 0;
  let mutations = 0;

  // Caso A -> B mientras decideProposal está en vuelo
  const pendingAB = decidirPropuestaCanvas({
    card: { id: 'cinf-1', noteId: 'inf-1', proposed: true },
    approve: true,
    real: true,
    inFlight,
    context: ctx,
    decideApi: () => { calls++; return new Promise<boolean>(r => { release = r; }); },
    onConfirmed: () => { mutations++; },
  });

  // Doble pulsación mientras está en vuelo
  const dup = await decidirPropuestaCanvas({
    card: { id: 'cinf-1', noteId: 'inf-1', proposed: true },
    approve: true,
    real: true,
    inFlight,
    context: ctx,
    decideApi: async () => { calls++; return true; },
    onConfirmed: () => { mutations++; },
  });
  assert.equal(dup, 'busy');
  assert.equal(calls, 1);

  ctx.sync('B');
  release(true);
  assert.equal(await pendingAB, 'stale');
  assert.equal(mutations, 0, 'no muta ni anuncia éxito en el proyecto B');
  assert.equal(inFlight.size, 0);

  // Caso A -> B -> A: volver a A cambia la generación; la respuesta tardía de la visita anterior queda obsoleta
  ctx.sync('A');
  const pendingABA = decidirPropuestaCanvas({
    card: { id: 'cinf-2', noteId: 'inf-2', proposed: true },
    approve: false,
    real: true,
    inFlight,
    context: ctx,
    decideApi: () => new Promise<boolean>(r => { release = r; }),
    onConfirmed: () => { mutations++; },
  });

  ctx.sync('B');
  ctx.sync('A');
  release(true);
  assert.equal(await pendingABA, 'stale');
  assert.equal(mutations, 0, 'respuesta tardía tras A->B->A no muta la nueva visita a A');
});

test('aplicarDecisionArista: actúa por identidad aunque cambie el índice y evita duplicar aristas confirmadas', () => {
  const target: CanvasEdge = { from: 'c1', to: 'c2', label: 'depende', proposed: true };
  const shifted: CanvasEdge[] = [
    { from: 'c0', to: 'c1', label: 'previa' },
    { from: 'c9', to: 'c8', label: 'otra', proposed: true },
    target,
  ];
  const accepted = aplicarDecisionArista(shifted, target, true);
  assert.equal(accepted.length, 3);
  assert.equal(accepted[1].proposed, true, 'no altera otra arista propuesta');
  assert.equal(accepted[2].proposed, false, 'acepta exactamente la arista objetivo');

  const rejected = aplicarDecisionArista(shifted, target, false);
  assert.equal(rejected.length, 2);
  assert.ok(!rejected.some(e => e.from === 'c1' && e.to === 'c2'));

  // Deduplicación cuando ya existe una arista confirmada idéntica
  const withDup: CanvasEdge[] = [
    { from: 'c1', to: 'c2', label: 'depende', proposed: false },
    target,
  ];
  const deduped = aplicarDecisionArista(withDup, target, true);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].proposed, false);

  // Arista inexistente no altera la lista
  const untouched = aplicarDecisionArista(shifted, { from: 'cx', to: 'cy', proposed: true }, false);
  assert.deepEqual(untouched, shifted);
});

test('persistirNotaProvisional: retira la provisional sólo del proyecto de origen tras confirmar (A->B)', async () => {
  const saving = new Set<string>();
  const removed: { project: string; id: string }[] = [];
  let release!: (ok: boolean) => void;
  let activeProject = 'A';

  const pending = persistirNotaProvisional(
    'c-tmp',
    activeProject,
    saving,
    () => new Promise<boolean>(r => { release = r; }),
    (project, id) => { removed.push({ project, id }); },
  );

  // Doble envío ignorado
  assert.equal(
    await persistirNotaProvisional('c-tmp', 'A', saving, async () => true, (p, id) => removed.push({ project: p, id })),
    false,
  );

  // Cambio a proyecto B durante el guardado
  activeProject = 'B';
  release(true);
  assert.equal(await pending, true);
  assert.deepEqual(removed, [{ project: 'A', id: 'c-tmp' }], 'retira en A y nunca en el proyecto activo B');
});

const fallosDeGuardado = [
  { caso: 'devuelve false', guardar: async () => false },
  { caso: 'lanza una excepción', guardar: async () => { throw new Error('IPC no disponible'); } },
];

for (const { caso, guardar } of fallosDeGuardado) {
  test(`persistirNotaProvisional: conserva la nota y permite reintentar si el guardado ${caso}`, async t => {
    const saving = new Set<string>();
    const confirmadas = new Map<string, Set<string>>();
    const retirar = t.mock.fn<(project: string, id: string) => void>();
    const reintentar = t.mock.fn(async () => true);

    assert.equal(await persistirNotaProvisional('c-tmp', 'A', saving, guardar, retirar, confirmadas), false);
    assert.equal(retirar.mock.callCount(), 0, 'la provisional sigue en el lienzo');
    assert.equal(confirmadas.size, 0, 'la rehidratación no debe descartar la provisional');
    assert.equal(saving.size, 0);

    assert.equal(await persistirNotaProvisional('c-tmp', 'A', saving, reintentar, retirar, confirmadas), true);
    assert.equal(reintentar.mock.callCount(), 1);
    assert.deepEqual(retirar.mock.calls.map(call => call.arguments), [['A', 'c-tmp']]);
    assert.deepEqual(confirmadas, new Map([['A', new Set(['c-tmp'])]]));
    assert.equal(saving.size, 0);
  });
}

test('persistirNotaProvisional: bloquea el doble clic en A, permite guardar en B y reintentar tras el fallo en A', async t => {
  const saving = new Set<string>();
  const confirmadas = new Map<string, Set<string>>();
  const retirar = t.mock.fn<(project: string, id: string) => void>();
  const guardarDeNuevo = t.mock.fn(async () => true);
  let release!: (ok: boolean) => void;
  const pending = persistirNotaProvisional(
    'c-tmp',
    'A',
    saving,
    () => new Promise<boolean>(resolve => { release = resolve; }),
    retirar,
    confirmadas,
  );

  assert.equal(await persistirNotaProvisional('c-tmp', 'A', saving, guardarDeNuevo, retirar, confirmadas), false);
  assert.equal(guardarDeNuevo.mock.callCount(), 0, 'el segundo clic no invoca otro guardado');
  assert.equal(saving.size, 1, 'el primer guardado sigue en curso');

  const guardarEnB = t.mock.fn(async () => true);
  assert.equal(await persistirNotaProvisional('c-tmp', 'B', saving, guardarEnB, retirar, confirmadas), true);
  assert.equal(guardarEnB.mock.callCount(), 1);
  assert.deepEqual(retirar.mock.calls.map(call => call.arguments), [['B', 'c-tmp']]);
  assert.deepEqual(confirmadas, new Map([['B', new Set(['c-tmp'])]]));
  assert.equal(saving.size, 1, 'el guardado de A sigue en curso tras guardar en B');

  release(false);
  assert.equal(await pending, false);
  assert.deepEqual(retirar.mock.calls.map(call => call.arguments), [['B', 'c-tmp']]);
  assert.deepEqual(confirmadas, new Map([['B', new Set(['c-tmp'])]]));
  assert.equal(saving.size, 0);

  assert.equal(await persistirNotaProvisional('c-tmp', 'A', saving, guardarDeNuevo, retirar, confirmadas), true);
  assert.equal(guardarDeNuevo.mock.callCount(), 1);
  assert.deepEqual(retirar.mock.calls.map(call => call.arguments), [['B', 'c-tmp'], ['A', 'c-tmp']]);
  assert.deepEqual(confirmadas, new Map([['B', new Set(['c-tmp'])], ['A', new Set(['c-tmp'])]]));
  assert.equal(saving.size, 0);
});

test('isProposalCard identifica propuestas reales e ignora tarjetas libres o aprobadas', () => {
  assert.equal(isProposalCard({ noteId: 'inf-4', proposed: true }, 'proposal'), true);
  assert.equal(isProposalCard({ noteId: 'inf-4', proposed: false }, undefined), true);
  assert.equal(isProposalCard({ noteId: '42', proposed: false }, 'approved'), false);
  assert.equal(isProposalCard({ noteId: undefined, proposed: true }, undefined), false);
});

test('puente RealBackend.decideProposal + appActions.decideBrainInference: rechazo, éxito, A->B y A->B->A', () => {
  const r = spawnSync(
    process.execPath,
    ['--conditions=browser', '--experimental-strip-types', 'tests/brainDecisiones.harness.mjs'],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
