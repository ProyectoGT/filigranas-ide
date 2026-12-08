import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QA_MUTATING, linkPlan, noteOf, partsToDraft } from '../src/next3/data/pure.ts';

const img = { kind: 'image', label: 'foto.png', bytes: 10, attachment: { kind: 'image', name: 'foto.png', mediaType: 'image/png', data: 'x' }, preview: 'blob:1' } as any;
const doc = { kind: 'file', label: 'a.txt', bytes: 4, attachment: { kind: 'file', name: 'a.txt', data: 'x' } } as any;

test('compositor: los adjuntos quedan en su sitio como tokens numerados con sus fichas', () => {
  const { draft, chips } = partsToDraft([
    { kind: 'text', text: 'mira' }, { kind: 'file', name: 'foto.png', ready: img },
    { kind: 'text', text: 'y luego' }, { kind: 'file', name: 'a.txt', ready: doc },
  ]);
  assert.equal(draft, 'mira [Imagen 1] y luego [Archivo 2]');
  assert.deepEqual(chips.map(c => [c.ref, c.kind, c.label]), [[1, 'image', 'foto.png'], [2, 'file', 'a.txt']]);
});

test('compositor: un adjunto aún sin leer no se envía ni deja token', () => {
  const { draft, chips } = partsToDraft([{ kind: 'text', text: 'hola' }, { kind: 'file', name: 'x' }]);
  assert.equal(draft, 'hola');
  assert.equal(chips.length, 0);
});

test('lienzo: sólo las tarjetas c<id> son recuerdos', () => {
  assert.equal(noteOf('c42'), 42);
  assert.equal(noteOf('c1712345678901x'), null);
  assert.equal(noteOf('n3'), null);
});

test('lienzo: las aristas confirmadas entre recuerdos se crean y las retiradas se borran', () => {
  const plan = linkPlan(
    [{ from: 'c1', to: 'c2' }, { from: 'c2', to: 'c3', proposed: true }, { from: 'c1', to: 'propia' }, { from: 'c4', to: 'c4' }],
    [{ id: 9, from: 1, to: 2 }, { id: 10, from: 3, to: 1 }, { id: null, from: 5, to: 6 }],
  );
  assert.deepEqual(plan.create, []);
  assert.deepEqual(plan.remove, [10]);
  assert.deepEqual(linkPlan([{ from: 'c7', to: 'c8' }], []).create, [[7, 8]]);
});

test('QA: toda acción que cambia la página exige concesión; leer no', () => {
  for (const k of ['click', 'fill', 'select', 'key', 'drag']) assert.ok(QA_MUTATING.has(k), k);
  for (const k of ['navigate', 'snapshot', 'screenshot', 'console']) assert.ok(!QA_MUTATING.has(k), k);
});

test('ControlSurface: cada token que usa está definido en su hoja acotada', async () => {
  const { readFileSync } = await import('node:fs');
  const used = new Set([...readFileSync('src/app/control/control.css', 'utf8').matchAll(/var\((--[\w-]+)/g)].map(m => m[1]));
  const tokens = readFileSync('src/app/control/control-tokens.css', 'utf8') + readFileSync('src/app/control/control.css', 'utf8');
  const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
  assert.deepEqual([...used].filter(v => !defined.has(v)), []);
  assert.match(readFileSync('src/app/control/ControlSurface.tsx', 'utf8'), /import '\.\/control-tokens\.css'/);
});
