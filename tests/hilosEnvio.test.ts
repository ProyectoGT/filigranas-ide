import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { swapKeptParts } from '../src/next3/data/pure.ts';

// createApp y RealBackend usan efectos de Solid: sólo funcionan con la build de cliente, así que el arnés corre aparte.
test('Hilos: un fallo no envía nada, el éxito sólo al id nuevo y el hilo usa el pipeline de bloques (FE-05/FE-06)', () => {
  const r = spawnSync(process.execPath, ['--conditions=browser', '--experimental-strip-types', 'tests/hilosEnvio.harness.mjs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('swapKeptParts: el borrador con adjuntos sobrevive a A/B/A y el de solo texto no se guarda (FE-06)', () => {
  const kept = new Map<string, { kind: string; v?: string }[]>();
  const conAdjunto = [{ kind: 'text', v: 'a' }, { kind: 'file', v: 'f' }, { kind: 'text', v: 'b' }];
  assert.equal(swapKeptParts(kept, 'A', 'B', conAdjunto), null);
  assert.equal(swapKeptParts(kept, 'B', 'A', [{ kind: 'text', v: 'solo texto' }]), conAdjunto, 'vuelve con el mismo orden');
  assert.equal(kept.has('B'), false, 'el texto solo lo conserva el núcleo');
  assert.equal(swapKeptParts(kept, 'A', 'B', [{ kind: 'text', v: '' }]), null, 'sin adjuntos ya no se retiene');
  assert.equal(kept.has('A'), false);
});
