import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

// Solid solo ejecuta los efectos (autoguardado, avisos) con la build de cliente: el arnés corre aparte.
test('Brain: aceptar una propuesta cruzado con otras acciones y con el refresco rápido, lento o fallido (#349)', () => {
  const r = spawnSync(process.execPath, ['--conditions=browser', '--experimental-strip-types', 'tests/brainCombinaciones.harness.mjs'], { encoding: 'utf8', timeout: 90_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
