import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { confirmarNota, parseLayout } from '../src/next3/data/pure.ts';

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

test('confirmarNota: la provisional se conserva si el guardado falla y un reintento no duplica (FE-12)', async () => {
  const quitadas: string[] = [], enCurso = new Set<string>();
  let intento = 0, libera!: () => void;
  const guardar = async () => { intento++; if (intento === 1) return false; await new Promise<void>(r => (libera = r)); return true; };
  assert.equal(await confirmarNota('c1', enCurso, guardar, id => quitadas.push(id)), false);
  assert.deepEqual(quitadas, []);
  const segundo = confirmarNota('c1', enCurso, guardar, id => quitadas.push(id));
  assert.equal(await confirmarNota('c1', enCurso, guardar, id => quitadas.push(id)), false, 'doble pulsación ignorada');
  assert.equal(intento, 2);
  assert.deepEqual(quitadas, [], 'no se retira antes de confirmar');
  libera();
  assert.equal(await segundo, true);
  assert.deepEqual(quitadas, ['c1']);
  assert.equal(await confirmarNota('c2', enCurso, async () => { throw new Error('x'); }, id => quitadas.push(id)), false);
  assert.deepEqual(quitadas, ['c1']);
});
