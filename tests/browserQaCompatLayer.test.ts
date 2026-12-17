// RF-14 · RF-30: con `__COMPAT_LAYER` en el entorno, Edge se relanza a sí mismo, el proceso
// lanzado sale con 0 y el navegador real queda huérfano sin tubería CDP. El runtime QA debe
// lanzar el navegador sin esa variable.
import test from 'node:test';
import assert from 'node:assert/strict';

const { browserEnv, launch, probe } = await import('../src-tauri/src/browser/runtime.mjs');

test('el entorno del navegador QA quita __COMPAT_LAYER sin importar mayúsculas y conserva el resto', () => {
  const env = browserEnv({ PATH: 'C:/bin', __COMPAT_LAYER: 'DetectorsAppHealth', __compat_layer: 'RunAsInvoker', HOME: 'C:/u' });
  assert.deepEqual(env, { PATH: 'C:/bin', HOME: 'C:/u' });
  const original = { __COMPAT_LAYER: 'x' };
  browserEnv(original);
  assert.equal(original.__COMPAT_LAYER, 'x', 'no muta el entorno del proceso');
});

const hasBrowser = (() => { try { probe(); return true; } catch { return false; } })();

test('con __COMPAT_LAYER heredado el navegador QA arranca, responde por CDP y se cierra', { skip: process.platform !== 'win32' || !hasBrowser, timeout: 30_000 }, async () => {
  const previous = process.env.__COMPAT_LAYER;
  process.env.__COMPAT_LAYER = 'DetectorsAppHealth';
  try {
    const browser = await launch({ origins: [], headless: true });
    try {
      const version = await browser.health();
      assert.match(version.product, /Chrome|Edg/);
    } finally {
      await browser.close();
    }
  } finally {
    if (previous === undefined) delete process.env.__COMPAT_LAYER; else process.env.__COMPAT_LAYER = previous;
  }
});
