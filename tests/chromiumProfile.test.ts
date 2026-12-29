import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { launch, probe } from '../src-tauri/src/browser/runtime.mjs';
import { copyTemplate, mountBrowser, prepareTemplate } from './chromiumProfile.mjs';

const candidate = (() => {
  if (process.platform !== 'win32') return undefined;
  try { return probe(mountBrowser ? [mountBrowser] : undefined).browser; }
  catch { return undefined; }
})();

test('la plantilla cerrada entrega copias independientes a montajes simultáneos', { skip: !candidate }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-plantilla-'));
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  await prepareTemplate(root, candidate);
  assert.deepEqual((await readdir(root)).sort(), ['manifest.json', 'template']);
  await writeFile(join(root, 'template', 'SingletonLock'), '');
  const [first, second] = await Promise.all([copyTemplate(root, candidate), copyTemplate(root, candidate)]);
  assert.ok(first && second);
  assert.notEqual(first, second);
  assert.ok(!(await readdir(first)).includes('SingletonLock'));
  assert.ok(!(await readdir(second)).includes('SingletonLock'));
  const prefs = join('Default', 'Preferences');
  const original = await readFile(join(second, prefs), 'utf8');
  await writeFile(join(first, prefs), JSON.stringify({ ...JSON.parse(original), testMarker: true }));
  assert.equal(await readFile(join(second, prefs), 'utf8'), original);
  assert.equal(await readFile(join(root, 'template', prefs), 'utf8'), original);

  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(req.url === '/write' ? `<script>
      document.cookie = 'prueba=1; max-age=3600';
      localStorage.setItem('prueba', '1');
    </script><h1>escrito</h1>` : `<h1></h1><script>
      document.querySelector('h1').textContent =
        document.cookie.includes('prueba=1') || localStorage.getItem('prueba') ? 'contaminado' : 'limpio';
    </script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const open = (profile: string) => launch({ origins: [origin], headless: true }, {
    candidates: [candidate], waitForCookieStore: true, testProfile: { create: () => profile },
  });
  const browser = await open(first);
  try {
    await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + '/write' } });
    await browser.command({ sequence: 2, action: { kind: 'assertText', selector: 'h1', expected: 'escrito' } });
    await browser.command({ sequence: 3, action: { kind: 'navigate', url: origin + '/check' } });
    await browser.command({ sequence: 4, action: { kind: 'assertText', selector: 'h1', expected: 'contaminado' } });
  } finally {
    await browser.close();
  }
  const other = await open(second);
  try {
    await other.command({ sequence: 1, action: { kind: 'navigate', url: origin + '/check' } });
    await other.command({ sequence: 2, action: { kind: 'assertText', selector: 'h1', expected: 'limpio' } });
  } finally {
    await other.close();
  }
  assert.deepEqual((await readdir(root)).sort(), ['manifest.json', 'template']);
});

test('una copia parcial y una plantilla dañada vuelven a un perfil vacío', { skip: !candidate }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-plantilla-'));
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  await prepareTemplate(root, candidate);
  const copyFailure = await copyTemplate(root, candidate, async (_source, dest) => {
    await writeFile(join(dest, 'partial'), '');
    throw Error('fallo simulado');
  });
  assert.ok(copyFailure);
  assert.deepEqual(await readdir(copyFailure), []);

  await writeFile(join(root, 'template', 'Default', 'Network', 'Cookies'), 'corrupto');
  const corruptTemplate = await copyTemplate(root, candidate);
  assert.ok(corruptTemplate);
  assert.deepEqual(await readdir(corruptTemplate), []);
  assert.deepEqual((await readdir(root)).sort(), [
    'manifest.json', ...[copyFailure, corruptTemplate].map(path => path.split(/[\\/]/).at(-1)).sort(), 'template',
  ]);
});

test('dos procesos de prueba reciben una sola plantilla publicada y el lanzador limpia la suite', {
  skip: !candidate,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-coordinador-'));
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  const helper = new URL('./chromiumProfile.mjs', import.meta.url).href;
  const workers = await Promise.all(['a', 'b'].map(async name => {
    const file = join(root, name + '.test.mjs');
    await writeFile(file, `
      import assert from 'node:assert/strict';
      import { readdir, readFile, writeFile } from 'node:fs/promises';
      import { join } from 'node:path';
      import { copyTemplate, mountBrowser } from ${JSON.stringify(helper)};
      const directory = process.env.FILIGRANAS_CHROMIUM_SUITE_ROOT;
      const entries = await readdir(directory);
      assert.equal(entries.filter(name => /^(seed-|template|manifest)/.test(name)).sort().join(','), 'manifest.json,template');
      const manifest = await readFile(join(directory, 'manifest.json'), 'utf8');
      const profile = await copyTemplate(directory, mountBrowser);
      assert.ok((await readdir(profile)).includes('Local State'));
      await writeFile(${JSON.stringify(join(root, name + '.json'))}, JSON.stringify({ directory, manifest, profile }));
    `);
    return file;
  }));
  const runner = spawn(process.execPath, ['scripts/test-ts.mjs', '--test-concurrency=2', ...workers], {
    env: { ...process.env, FILIGRANAS_MOUNT_CHROMIUM: candidate },
    stdio: 'ignore',
  });
  const [code] = await once(runner, 'close');
  assert.equal(code, 0);
  const [a, b] = await Promise.all(['a', 'b'].map(async name => JSON.parse(await readFile(join(root, name + '.json'), 'utf8'))));
  assert.equal(a.directory, b.directory);
  assert.equal(a.manifest, b.manifest);
  assert.notEqual(a.profile, b.profile);
  await assert.rejects(readdir(a.directory), { code: 'ENOENT' });
});
