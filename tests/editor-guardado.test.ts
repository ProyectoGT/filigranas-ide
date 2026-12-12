import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

// El guardado del editor con los handlers reales: monta Simple.tsx/WindowChrome con Solid,
// así que corre aparte en un arnés que compila el .tsx y sustituye el invoke de Tauri.
test('RF-17: guardado seguro con los handlers reales (buffer sucio + cambio externo, Guardar y Guardar/cerrar, reapertura, A/B/A, guardado asíncrono)', () => {
  const r = spawnSync(process.execPath, ['--conditions=browser', '--experimental-strip-types', 'tests/editor-guardado.harness.mjs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
