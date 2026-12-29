import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launch, probe } from '../src-tauri/src/browser/runtime.mjs';
import { copyTemplate, mountBrowser, prepareTemplate } from './chromiumProfile.mjs';

const candidate = (() => {
  if (process.platform !== 'win32') return undefined;
  try { return probe(mountBrowser ? [mountBrowser] : undefined).browser; }
  catch { return undefined; }
})();
const runnerPath = fileURLToPath(new URL('../scripts/run-ts-tests.mjs', import.meta.url));

test('el lanzador con solo opciones conserva el patrón de archivos de la suite', async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-argumentos-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(root, 'tests'));
  await writeFile(join(root, 'tests', 'unico.test.ts'), `
    import { writeFileSync } from 'node:fs';
    writeFileSync('ejecutado', '', { flag: 'wx' });
  `);
  await writeFile(join(root, 'test-fuera-de-suite.mjs'), 'throw Error("descubrimiento automático");');
  const runner = spawn(process.execPath, [runnerPath, '--test-concurrency=1', '--test-reporter', 'spec'], {
    cwd: root,
    env: { ...process.env, FILIGRANAS_MOUNT_CHROMIUM: join(root, 'chrome-inexistente.exe') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  runner.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const [code] = await once(runner, 'close');
  assert.equal(code, 0);
  assert.equal(await readFile(join(root, 'ejecutado'), 'utf8'), '');
  if (process.platform === 'win32') {
    assert.match(stderr, /Falló la preparación del perfil inicializado \(qa_browser_unavailable\)/);
    assert.ok(!stderr.includes(root));
  }
});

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
  const warn = t.mock.method(console, 'warn', () => {});
  const copyFailure = await copyTemplate(root, candidate, async (_source, dest) => {
    await writeFile(join(dest, 'partial'), '');
    throw Object.assign(Error(`disco lleno en ${dest}`), { code: 'ENOSPC' });
  });
  assert.ok(copyFailure);
  assert.deepEqual(await readdir(copyFailure), []);

  await writeFile(join(root, 'template', 'Default', 'Network', 'Cookies'), 'corrupto');
  const corruptTemplate = await copyTemplate(root, candidate);
  assert.ok(corruptTemplate);
  assert.deepEqual(await readdir(corruptTemplate), []);
  const warnings = warn.mock.calls.map(call => String(call.arguments[0]));
  assert.deepEqual(warnings, [
    '[chromium] Falló la copia del perfil inicializado (ENOSPC); se usará un perfil nuevo',
    '[chromium] Falló la copia del perfil inicializado (ERR_SQLITE_ERROR); se usará un perfil nuevo',
  ]);
  assert.deepEqual((await readdir(root)).sort(), [
    'manifest.json', ...[copyFailure, corruptTemplate].map(path => path.split(/[\\/]/).at(-1)).sort(), 'template',
  ]);
});

test('dos procesos de prueba reciben una sola plantilla publicada y el lanzador limpia la suite', {
  skip: !candidate,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-coordinador-'));
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  const mount = new URL('./mountChromium.ts', import.meta.url).href;
  const workers = await Promise.all(['a', 'b'].map(async name => {
    const file = join(root, name + '.test.mjs');
    await writeFile(file, `
      import assert from 'node:assert/strict';
      import { readdir, readFile, writeFile } from 'node:fs/promises';
      import { join } from 'node:path';
      import { launch } from ${JSON.stringify(mount)};
      const directory = process.env.FILIGRANAS_CHROMIUM_SUITE_ROOT;
      const entries = await readdir(directory);
      assert.equal(entries.filter(name => /^(seed-|template|manifest)/.test(name)).sort().join(','), 'manifest.json,template');
      const manifest = await readFile(join(directory, 'manifest.json'), 'utf8');
      const browser = await launch({ origins: [], headless: true });
      try {
        assert.ok((await readdir(directory)).some(name => name.startsWith('mount-')));
      } finally {
        await browser.close();
      }
      assert.ok((await readdir(join(directory, 'template'))).includes('Local State'));
      await writeFile(${JSON.stringify(join(root, name + '.json'))}, JSON.stringify({ directory, manifest }));
    `);
    return file;
  }));
  const runner = spawn(process.execPath, [runnerPath, '--test-concurrency=2', ...workers], {
    env: { ...process.env, FILIGRANAS_MOUNT_CHROMIUM: candidate },
    stdio: 'ignore',
  });
  const [code] = await once(runner, 'close');
  assert.equal(code, 0);
  const [a, b] = await Promise.all(['a', 'b'].map(async name => JSON.parse(await readFile(join(root, name + '.json'), 'utf8'))));
  assert.equal(a.directory, b.directory);
  assert.equal(a.manifest, b.manifest);
  await assert.rejects(readdir(a.directory), { code: 'ENOENT' });
});
