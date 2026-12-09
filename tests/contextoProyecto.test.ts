import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

// Las lecturas externas del backend real pertenecen a un proyecto: el arnés usa Solid de cliente, así que corre aparte.
test('Contexto: nada de A se muestra como de B; un fallo es «error», no vacío; las respuestas tardías se descartan (FE-04, FE-13)', () => {
  const r = spawnSync(process.execPath, ['--conditions=browser', '--experimental-strip-types', 'tests/contextoProyecto.harness.mjs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
