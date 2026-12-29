import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { parseLayout } from '../src/next3/data/pure.ts';

// El autosave vive en createEffect: Solid sólo lo ejecuta con la build de cliente, así que el arnés corre aparte.
test('Brain: la carga del lienzo distingue vacío válido de error y un error no escribe nada (FE-01)', () => {
  const r = spawnSync(process.execPath, ['--conditions=browser', '--experimental-strip-types', 'tests/brainCanvasCarga.harness.mjs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('parseLayout: ausente es vacío válido; fallo, JSON inválido o no objeto no son documento', () => {
  assert.equal(parseLayout({ status: 'fulfilled', value: null }), null);
  assert.equal(parseLayout({ status: 'fulfilled', value: '' }), null);
  assert.deepEqual(parseLayout({ status: 'fulfilled', value: '{"cards":[]}' }), { cards: [] });
  assert.equal(parseLayout({ status: 'rejected', reason: new Error('x') }), undefined);
  for (const v of ['{roto', '[1]', '42', 'null']) assert.equal(parseLayout({ status: 'fulfilled', value: v }), undefined, v);
});
