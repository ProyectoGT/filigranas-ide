import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launch, Pipe, probe } from '../src-tauri/src/browser/runtime.mjs';
import { copyTemplate, mountBrowser, preparationFailureReason, prepareTemplate, profileFailureReason } from './chromiumProfile.mjs';

const candidate = (() => {
  if (process.platform !== 'win32') return undefined;
  try { return probe(mountBrowser ? [mountBrowser] : undefined).browser; }
  catch { return undefined; }
})();
const runnerPath = fileURLToPath(new URL('../scripts/run-ts-tests.mjs', import.meta.url));

test('profileFailureReason clasifica desconexión, salida, SQLite y plazo de cierre sin filtrar rutas', () => {
  assert.equal(profileFailureReason(Error('qa_pipe_disconnected en /ruta/privada/usuario')), 'qa_pipe_disconnected');
  assert.equal(profileFailureReason(Error('qa_browser_exited: C:\\Privado\\chrome.exe')), 'qa_browser_exited');
  assert.equal(profileFailureReason(Object.assign(Error('base ocupada /privado'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })), 'ERR_SQLITE_ERROR:5');
  assert.equal(profileFailureReason(Object.assign(Error('base dañada /privado'), { code: 'ERR_SQLITE_ERROR', errcode: 26 })), 'ERR_SQLITE_ERROR:26');
  assert.equal(
    profileFailureReason(Object.assign(Error('qa_test_profile_close_failed'), { exitCode: null, signalCode: null, timedOut: true })),
    'qa_test_profile_close_failed, plazo de cierre agotado',
  );
  assert.equal(
    profileFailureReason(Object.assign(Error('qa_test_profile_close_failed'), { exitCode: 1, signalCode: null, timedOut: false })),
    'qa_test_profile_close_failed, salida=1, señal=sin señal',
  );
  assert.equal(
    preparationFailureReason(Object.assign(Error('ocupada'), { code: 'ERR_SQLITE_ERROR', errcode: 5, stage: 'validar plantilla' })),
    'validar plantilla: ERR_SQLITE_ERROR:5',
  );
  assert.equal(
    preparationFailureReason(Object.assign(Error('ocupada'), { code: 'EBUSY', stage: '/ruta/privada' })),
    'EBUSY',
  );
});

test('el lanzador resuelve el patrón por defecto, opciones y archivo suelto sin duplicar la suite', async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-argumentos-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(root, 'tests'));
  await writeFile(join(root, 'tests', 'a.test.ts'), `
    import { appendFileSync } from 'node:fs';
    appendFileSync('ejecutado', 'a\\n');
  `);
  await writeFile(join(root, 'tests', 'b.test.ts'), `
    import { appendFileSync } from 'node:fs';
    appendFileSync('ejecutado', 'b\\n');
  `);
  await writeFile(join(root, 'test-fuera-de-suite.mjs'), 'throw Error("descubrimiento automático");');
  const runCase = async (args: string[]) => {
    await rm(join(root, 'ejecutado'), { force: true });
    const runner = spawn(process.execPath, [runnerPath, ...args], {
      cwd: root,
      env: { ...process.env, FILIGRANAS_MOUNT_CHROMIUM: join(root, 'chrome-inexistente.exe') },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    runner.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const [code] = await once(runner, 'close');
    assert.equal(code, 0);
    const lines = (await readFile(join(root, 'ejecutado'), 'utf8')).trim().split('\n').sort();
    return { lines, stderr };
  };
  const withOptions = await runCase(['tests/*.test.ts', '--test-concurrency=1', '--test-reporter', 'spec']);
  assert.deepEqual(withOptions.lines, ['a', 'b']);
  if (process.platform === 'win32') {
    assert.match(withOptions.stderr, /Falló la preparación del perfil inicializado \(qa_browser_unavailable\)/);
    assert.ok(!withOptions.stderr.includes(root));
  }
  assert.deepEqual((await runCase(['tests/*.test.ts'])).lines, ['a', 'b']);
  assert.deepEqual((await runCase(['tests/*.test.ts', 'tests/a.test.ts'])).lines, ['a']);
  assert.deepEqual((await runCase(['tests/*.test.ts', '--test-concurrency=1', 'tests/*.test.ts'])).lines, ['a', 'b']);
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
  const entries = await readdir(root);
  assert.equal(entries.filter(name => name.startsWith('copy-ok-')).length, 2);
  assert.deepEqual(entries.filter(name => !name.startsWith('copy-')).sort(), ['manifest.json', 'template']);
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
    '[chromium] Falló la copia del perfil inicializado (ERR_SQLITE_ERROR:26); se usará un perfil nuevo',
  ]);
  const entries = await readdir(root);
  assert.equal(entries.filter(name => name.startsWith('copy-failed-')).length, 2);
  assert.deepEqual(entries.filter(name => !name.startsWith('copy-')).sort(), [
    'manifest.json', ...[copyFailure, corruptTemplate].map(path => path.split(/[\\/]/).at(-1)).sort(), 'template',
  ]);
});

test('prepara una plantilla válida aunque Chrome tarde en salir tras confirmar el cierre', { skip: !candidate }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-plantilla-'));
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  const call = Pipe.prototype.call;
  let closedSlowly = false;
  t.mock.method(Pipe.prototype, 'call', function (method, ...args) {
    if (method !== 'Browser.close') return call.call(this, method, ...args);
    this.child.once('exit', () => { closedSlowly = !this.child.killed; });
    // Keep real Chrome alive beyond the normal 1,500 ms grace after the reply.
    setTimeout(() => { call.call(this, method, ...args).catch(() => {}); }, 1_800);
    return Promise.resolve({});
  });
  await prepareTemplate(root, candidate);
  assert.ok(closedSlowly);
  assert.ok((await readdir(await copyTemplate(root, candidate))).includes('Local State'));
});

test('publica la plantilla tras SQLITE_BUSY al validar y EPERM al renombrar', { skip: !candidate }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-test-plantilla-'));
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  const rename = fs.rename;
  const prepare = DatabaseSync.prototype.prepare;
  let sqliteAttempts = 0;
  t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) {
    if (sql === 'PRAGMA quick_check' && ++sqliteAttempts === 1) {
      throw Object.assign(Error('SQLite ocupado simulado'), { code: 'ERR_SQLITE_ERROR', errcode: 5 });
    }
    return prepare.call(this, sql);
  });
  let attempts = 0;
  const mock = t.mock.method(fs, 'rename', async (source, dest) => {
    if (dest === join(root, 'template') && ++attempts === 1) {
      throw Object.assign(Error('bloqueo de perfil simulado'), { code: 'EPERM' });
    }
    return rename(source, dest);
  });
  syncBuiltinESMExports();
  try {
    await prepareTemplate(root, candidate);
    assert.equal(attempts, 2);
    assert.equal(sqliteAttempts, 2);
    assert.ok((await readdir(await copyTemplate(root, candidate))).includes('Local State'));
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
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
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let output = '';
  runner.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const [code] = await once(runner, 'close');
  assert.equal(code, 0);
  assert.match(output, /Plantilla preparada en \d+ ms/);
  assert.match(output, /Copias correctas=2 fallidas=0/);
  const [a, b] = await Promise.all(['a', 'b'].map(async name => JSON.parse(await readFile(join(root, name + '.json'), 'utf8'))));
  assert.equal(a.directory, b.directory);
  assert.equal(a.manifest, b.manifest);
  await assert.rejects(readdir(a.directory), { code: 'ENOENT' });
});
