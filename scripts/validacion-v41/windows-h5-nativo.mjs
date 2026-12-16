// Recorrido H5 sin proveedores en una ventana WebView2 de ensayo.
// El binario debe usar el identificador com.filigranas.ide.h5ensayo y devUrl
// http://127.0.0.1:14584/__h5 y un perfil relativo h5-qa-profile nuevo. Consulte docs/validacion-v41/persistencia.md.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const binary = process.argv[2] && resolve(process.argv[2]);
assert.ok(process.platform === 'win32' && binary, 'Indica el binario nativo de ensayo para Windows');
const historicalProfile = process.argv[3] && resolve(process.argv[3]);
const folder = await mkdtemp(join(tmpdir(), 'filigranas-h5-nativo-'));
const root = join(folder, 'repos');
const appData = join(dirname(binary), 'h5-qa-profile');
await mkdir(appData);
if (historicalProfile) await copyFile(historicalProfile, join(appData, 'filigranas.db'));
for (const name of ['alfa', 'beta']) {
  const project = join(root, name);
  await mkdir(project, { recursive: true });
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', project], { windowsHide: true });
  await writeFile(join(project, 'README.md'), 'contenido ' + name + '\n');
  execFileSync('git', ['-C', project, 'config', 'core.autocrlf', 'false'], { windowsHide: true });
  execFileSync('git', ['-C', project, 'add', '--', 'README.md'], { windowsHide: true });
  execFileSync('git', ['-C', project, '-c', 'user.name=Ensayo H5', '-c', 'user.email=h5@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Perfil de ensayo'], { windowsHide: true });
}

let stage = 'primera';
let report;
const entry = '\0filigranas-h5';
const source = String.raw`
import { getIdentifier } from '/node_modules/@tauri-apps/api/app.js';
import { appDataDir, normalize } from '/node_modules/@tauri-apps/api/path.js';
import { getCurrentWindow } from '/node_modules/@tauri-apps/api/window.js';
import { Channel } from '/node_modules/@tauri-apps/api/core.js';
import { api, brain, git, pty, sessions, tasks } from '/src/ipc.ts';
const checks = [];
function check(name, ok) { checks.push({ name, ok }); if (!ok) throw Error(name); }
try {
  check('identificador de ensayo', await getIdentifier() === 'com.filigranas.ide.h5ensayo');
  const { root, stage, appData } = await fetch('/__h5_setup').then(r => r.json());
  check('ruta de perfil aislada', (await normalize(await appDataDir())).toLowerCase() === (await normalize(appData)).toLowerCase());
  const workspace = stage === 'primera' ? await api.setRoot(root) : await api.workspace();
  const projects = workspace.projects;
  const a = projects.find(p => p.name === 'alfa');
  const b = projects.find(p => p.name === 'beta');
  check('proyectos descubiertos', projects.length === 2 && !!a && !!b);
  const file = p => p.path + '/README.md';
  check('archivos separados', (await api.readText(file(a))).includes('alfa') && await api.readText(file(b)) === 'contenido beta\n');
  if (stage === 'primera') {
    await tasks.save(a.path, { id: null, parentId: null, title: 'Tarea H5', goal: 'Persistir', criteria: 'Recuperar tras reiniciar', priority: 'normal', risk: 'low', status: 'ready', verification: '', tests: null, dependencies: [] });
    await sessions.create(a.path, 'claude');
    await brain.saveCanvas(a.path, JSON.stringify({ cards: [{ id: 'h5', title: 'H5' }], groups: [], edges: [] }));
    await api.writeText(file(a), 'alfa conservado\n', null, 'contenido alfa\n');
  }
  check('tarea del proyecto correcto', (await tasks.list(a.path)).some(t => t.title === 'Tarea H5') && (await tasks.list(b.path)).length === 0);
  check('sesión del proyecto correcto', (await sessions.list(a.path)).some(s => s.engine === 'claude') && (await sessions.list(b.path)).length === 0);
  check('lienzo del proyecto correcto', JSON.parse(await brain.canvas(a.path)).cards.some(c => c.id === 'h5') && await brain.canvas(b.path) === null);
  check('archivo conservado', await api.readText(file(a)) === 'alfa conservado\n');
  const [changed, untouched] = await Promise.all([git.status(a.path), git.status(b.path)]);
  const diff = await git.diffTexts(a.path, 'README.md', null);
  check('diff de Git aislado', changed.changes.some(c => c.path === 'README.md') && untouched.changes.length === 0 && diff.old.includes('contenido alfa') && diff.new.includes('alfa conservado'));
  const ids = [];
  const streams = ['', ''];
  try {
    for (const [index, project] of [a, b].entries()) {
      const channel = new Channel(event => { if (event.kind === 'data') streams[index] += event.data; });
      ids.push(await pty.open(project.path, null, 100, 30, channel));
    }
    const readyBy = Date.now() + 5000;
    while (Date.now() < readyBy && streams.some(s => !s.includes('\x1b[6n'))) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await Promise.all(ids.map(async (id, index) => {
      // xterm contesta a la consulta de posición de cursor antes de que arranque ConPTY.
      if (streams[index].includes('\x1b[6n')) await pty.write(id, '\x1b[1;1R');
      await pty.write(id, 'type README.md\r');
    }));
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && !(streams[0].includes('alfa conservado') && streams[1].includes('contenido beta'))) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    check('dos PTY aisladas con salida real', streams[0].includes('alfa conservado') && !streams[0].includes('contenido beta') && streams[1].includes('contenido beta') && !streams[1].includes('alfa conservado'));
  } finally { await Promise.allSettled(ids.map(id => pty.close(id))); }
} catch (error) { checks.push({ name: 'ejecución', ok: false, error: String(error) }); }
await fetch('/__h5_result', { method: 'POST', body: JSON.stringify(checks) });
await getCurrentWindow().close();
`;

const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 14584, strictPort: true, watch: null },
  plugins: [{
    name: 'filigranas-h5',
    configureServer(vite) {
      vite.middlewares.use('/__h5_setup', (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ root, stage, appData }));
      });
      vite.middlewares.use('/__h5_result', async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        report = JSON.parse(body);
        res.writeHead(204).end();
      });
      vite.middlewares.use('/__h5', (_req, res) => {
        res.setHeader('content-type', 'text/html');
        res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/__h5_client.js"></script>');
      });
    },
    resolveId(id) { return id === '/__h5_client.js' ? entry : null; },
    load(id) { return id === entry ? source : null; },
  }],
});

await server.listen();
try {
  for (const phase of ['primera', 'reinicio']) {
    stage = phase;
    report = undefined;
    const app = spawn(binary, [], {
      env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(folder, 'webview') },
      stdio: 'inherit',
      windowsHide: true,
    });
    let outcome;
    app.once('exit', (code, signal) => { outcome = { code, signal }; });
    app.once('error', error => { outcome = { error: error.message }; });
    try {
      const deadline = Date.now() + 60_000;
      while (!outcome && Date.now() < deadline) await delay(100);
      assert.deepEqual(outcome, { code: 0, signal: null }, 'La aplicación de ensayo debe cerrar su ventana y salir');
      assert.ok(Array.isArray(report) && report.length === 10 && report.every(check => check.ok), JSON.stringify(report));
      console.log(JSON.stringify({ phase, checks: report }));
    } finally {
      if (!outcome) app.kill();
    }
  }
  console.log(JSON.stringify({ evidence: folder, profile: appData, historicalProfile: Boolean(historicalProfile) }));
} finally {
  await server.close();
}
