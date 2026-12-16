// Run from the isolated installation of A prepared by windows-h5-updater-build.mjs.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { verifyPackage } from '../release/verify-artifacts.mjs';

assert.equal(process.platform, 'win32');
assert.equal(process.argv.length, 4, 'Uso: node windows-h5-updater.mjs packages.json filigranas.exe');
const manifestPath = resolve(process.argv[2]);
const binary = resolve(process.argv[3]);
const { identifier, productName, profile, packages } = JSON.parse(await readFile(manifestPath, 'utf8'));
assert.equal(identifier, 'com.filigranas.ide.h5updater');
assert.equal(productName, 'Filigranas H5 actualizador');
assert.equal(profile, 'h5-updater-profile');
assert.deepEqual(packages.map(item => [item.version, item.generation, item.bridge]), [
  ['0.2.901', 1, false], ['0.2.902', 2, true], ['0.2.903', 2, false],
]);
const [initial, bridge, rotated] = packages;
assert.equal(initial.publicKey, bridge.publicKey);
assert.notEqual(initial.publicKey, rotated.publicKey);
for (const item of packages) {
  assert.ok(resolve(item.installer).startsWith(join(dirname(manifestPath), item.version, 'target') + sep));
  item.content = await readFile(item.installer);
  assert.equal(createHash('sha256').update(item.content).digest('hex'), item.sha256);
  verifyPackage(item.content, item.signature, item.publicKey, item.version);
}

const origin = 'http://127.0.0.1:14584';
const prefix = '/h5-updater/releases/download/';
const appData = join(dirname(binary), profile);
const installed = await readFile(binary);
for (const marker of [identifier, profile, origin + '/__h5_updater', origin + '/h5-updater', initial.publicKey]) {
  assert.ok(installed.includes(marker), 'Binario rechazado antes de iniciar: falta ' + marker);
}
assert.ok(!installed.includes(rotated.publicKey), 'La versión A todavía no debe confiar en la clave nueva');
await mkdir(appData);
const projects = join(dirname(manifestPath), 'projects');
const project = join(projects, 'persistente');
await mkdir(project, { recursive: true });
execFileSync('git', ['init', '--quiet', project], { windowsHide: true });
await writeFile(join(project, 'README.md'), 'Perfil sintético de rotación H5\n');

const events = [];
const requests = [];
const backups = [];
let permitBridge = false;
let permitRotated = false;
let complete = false;
let failure;
let verified = false;
let app;
const data = { appData, identifier, projects, initial: initial.version, bridge: bridge.version, rotated: rotated.version };

function json(res, body) {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { host: '127.0.0.1', port: 14584, strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: 'filigranas-h5-updater',
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (req.url === '/__h5_updater') {
          res.setHeader('content-type', 'text/html');
          res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/scripts/validacion-v41/windows-h5-updater-client.mjs"></script>');
        } else if (req.url === '/__h5_updater_config') {
          json(res, data);
        } else if (req.url === '/__h5_updater_report' && req.method === 'POST') {
          let body = '';
          for await (const chunk of req) body += chunk;
          const event = JSON.parse(body);
          events.push(event);
          console.log(JSON.stringify(event));
          if (event.name === 'rechaza-clave-desconocida') permitBridge = true;
          if (event.name === 'rechaza-paquete-alterado') permitRotated = true;
          if (event.name === 'completo') complete = true;
          if (event.name === 'error') failure = event.detail;
          res.end();
        } else if (req.url === prefix + 'channel-stable/latest.json' || req.url === prefix + 'channel-stable-v2/latest.json') {
          const candidate = req.url.includes('stable-v2') || !permitBridge ? rotated : bridge;
          requests.push({ path: req.url, offer: candidate.version });
          json(res, {
            version: candidate.version,
            platforms: {
              'windows-x86_64': {
                url: origin + prefix + 'v' + candidate.version + '/installer.exe',
                signature: candidate.signature,
              },
            },
          });
        } else if (req.url === prefix + 'v' + bridge.version + '/installer.exe') {
          requests.push({ path: req.url, bytes: 'válidos' });
          res.end(bridge.content);
        } else if (req.url === prefix + 'v' + rotated.version + '/installer.exe') {
          requests.push({ path: req.url, bytes: permitRotated ? 'válidos' : 'alterados' });
          res.end(permitRotated ? rotated.content : Buffer.concat([rotated.content, Buffer.from([0])]));
        } else {
          next();
        }
      });
    },
  }],
});
try {
  await server.listen();
  app = spawn(binary, [], { cwd: dirname(binary), windowsHide: true, stdio: 'ignore' });
  app.on('error', error => { failure = String(error); });
  app.on('exit', (code, signal) => {
    if (code !== 0 || signal) failure = 'A terminó: ' + JSON.stringify({ code, signal });
  });
  const deadline = Date.now() + 180_000;
  while (!complete && !failure && Date.now() < deadline) await delay(250);
  assert.ok(complete && !failure, failure || 'No terminó el recorrido de actualización');
  assert.deepEqual(events.map(event => [event.version, event.name]), [
    [initial.version, 'rechaza-clave-desconocida'], [initial.version, 'instala'],
    [bridge.version, 'rechaza-paquete-alterado'], [bridge.version, 'instala'],
    [rotated.version, 'completo'],
  ]);
  assert.deepEqual(requests.filter(request => request.bytes).map(request => request.bytes), ['válidos', 'alterados', 'válidos']);
  const output = await readFile(binary);
  assert.ok(output.includes(rotated.publicKey) && !output.includes(initial.publicKey), 'B conserva solo la clave nueva');
  assert.ok(output.includes(identifier) && output.includes(profile), 'B sigue aislada');
  const snapshots = (await readdir(appData)).filter(name => /^filigranas\.db\.pre-update-.*\.sqlite3$/.test(name));
  assert.equal(snapshots.length, 2, 'Cada instalación crea un respaldo previo');
  for (const name of [...snapshots, 'filigranas.db']) {
    const db = new DatabaseSync(join(appData, name), { readOnly: true });
    try {
      const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
      const root = db.prepare("SELECT value FROM settings WHERE key = 'root'").get()?.value;
      assert.equal(integrity, 'ok', name);
      assert.equal(resolve(root), projects, name);
      backups.push({ name, integrity, retainedProjectRoot: true });
    } finally {
      db.close();
    }
  }
  verified = true;
} catch (error) {
  failure ??= error.message;
  throw error;
} finally {
  if (app && app.exitCode === null && failure) app.kill();
  await writeFile(join(dirname(manifestPath), 'rotation-evidence.json'), JSON.stringify({
    source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
    versions: packages.map(({ version, generation, sha256 }) => ({ version, generation, sha256 })),
    events, requests, backups, verified, failure,
  }, null, 2) + '\n');
  await server.close();
}
console.log('Evidencia H5: ' + join(dirname(manifestPath), 'rotation-evidence.json'));
