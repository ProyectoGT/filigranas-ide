// Recorrido H5 sin proveedores en una ventana WebView2 de ensayo.
// El binario debe usar el identificador com.filigranas.ide.h5ensayo y devUrl
// http://127.0.0.1:14584/__h5 y un perfil relativo h5-qa-profile nuevo. Consulte docs/validacion-v41/persistencia.md.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const binary = process.argv[2] && resolve(process.argv[2]);
assert.ok(process.platform === 'win32' && binary, 'Indica el binario nativo de ensayo para Windows');
// Tauri incrusta esta configuración al compilar. Cargo puede sobrescribir
// target/debug/filigranas.exe con el binario normal al ejecutar otras pruebas.
const executable = await readFile(binary);
for (const marker of ['com.filigranas.ide.h5ensayo', 'h5-qa-profile', 'http://127.0.0.1:14584/__h5']) {
  assert.ok(executable.includes(marker), 'Binario rechazado antes de iniciar: falta la configuración de ensayo ' + marker);
}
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
const progress = label => fetch('/__h5_progress', { method: 'POST', body: label });
await progress('cliente de prueba cargado');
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
  await progress('comprobaciones IPC completas');
  await import('/src/main.ts');
  await progress('módulo de la interfaz cargado');
  async function waitFor(find, label) {
    const deadline = Date.now() + 18000;
    let value;
    while (!(value = find()) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!value) throw Error('Esperando interfaz: ' + label);
    return value;
  }
  const projectRow = project => [...document.querySelectorAll('.side .proj')].find(row => row.dataset.projectId === project.path);
  const scopeReady = project => projectRow(project)?.querySelector('.prow.cur') &&
    window.__filigranasDebug.state.activeProject === project.path;
  const title = await sessions.list(a.path).then(list => list[0].title || list[0].name);
  async function select(project) {
    const button = await waitFor(() => projectRow(project)?.querySelector('.prow-main'), project.name);
    button.click();
    await waitFor(() => scopeReady(project), 'proyecto activo ' + project.name);
  }
  async function openAlfa() {
    await select(a);
    const button = await waitFor(() => [...projectRow(a).querySelectorAll('.srow-main')]
      .find(row => row.querySelector('.stitle')?.textContent === title), 'sesión de alfa');
    button.click();
    await waitFor(() => document.querySelector('.ws .crumb-cur')?.textContent === title, 'conversación de alfa');
  }
  await openAlfa();
  await progress('proyecto y sesión alfa visibles');
  await select(b);
  await waitFor(() => projectRow(b)?.querySelector('.side-empty')?.textContent === 'Sin sesiones', 'beta sin sesiones');
  check('cambio alfa → beta en la interfaz', !projectRow(b).querySelector('.srow-main') && document.querySelector('.ws .crumb-cur')?.textContent !== title);
  await openAlfa();
  check('vuelta a alfa en la interfaz', document.querySelector('.ws .crumb-cur')?.textContent === title);
  const focus = await waitFor(() => document.querySelector('.top button[title^="Focus"]'), 'botón Focus');
  focus.click();
  await waitFor(() => focus.classList.contains('active') && !document.querySelector('.side'), 'Focus activo');
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await waitFor(() => document.querySelector('.side') && !focus.classList.contains('active'), 'salida de Focus');
  check('Focus y Escape conservan la conversación', document.querySelector('.ws .crumb-cur')?.textContent === title);
  if (!document.querySelector('.sheet-archivos.shown')) {
    if (!document.querySelector('.sheet.shown')) document.querySelector('button[aria-label="Herramientas"]').click();
    const filesTab = await waitFor(() => document.querySelector('.sheet.shown button[aria-label="Archivos"]'), 'pestaña Archivos');
    filesTab.click();
  }
  const readme = await waitFor(() => [...document.querySelectorAll('.sheet-archivos.shown .files li')]
    .find(row => row.textContent.trim() === 'README.md'), 'README en el árbol');
  readme.click();
  const normalized = element => element?.textContent?.replace(/\s+/g, ' ') ?? '';
  const monaco = await waitFor(() => {
    const lines = document.querySelector('.sheet-archivos.shown .editor-slot .monaco-editor .view-lines');
    return normalized(lines).includes('alfa conservado') && lines;
  }, 'Monaco con el contenido de alfa');
  check('archivo abierto en Monaco nativo', !!monaco);
  const changes = await waitFor(() => [...document.querySelectorAll('.sheet-archivos.shown .code-head button')]
    .find(button => button.textContent.trim() === 'Cambios'), 'botón Cambios');
  changes.click();
  const comparison = await waitFor(() => {
    const diff = document.querySelector('.sheet-archivos.shown .monaco-diff-editor');
    const text = normalized(diff);
    return text.includes('contenido alfa') && text.includes('alfa conservado') && diff;
  }, 'diff real en Monaco');
  check('original y modificación en el diff de Monaco', !!comparison);
} catch (error) { checks.push({ name: 'ejecución', ok: false, error: String(error) }); }
await fetch('/__h5_result', { method: 'POST', body: JSON.stringify(checks) });
await getCurrentWindow().close();
`;

const server = await createServer({
  server: { host: '127.0.0.1', port: 14584, strictPort: true, watch: null },
  plugins: [{
    name: 'filigranas-h5',
    configureServer(vite) {
      vite.middlewares.use('/__h5_setup', (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ root, stage, appData }));
      });
      vite.middlewares.use('/__h5_progress', async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        console.log(stage + ': ' + body);
        res.writeHead(204).end();
      });
      vite.middlewares.use('/__h5_result', async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        report = JSON.parse(body);
        res.writeHead(204).end();
      });
      vite.middlewares.use('/__h5', async (_req, res) => {
        const html = '<!doctype html><html lang="es"><meta charset="utf-8"><div id="app"></div><script type="module" src="/__h5_client.js"></script></html>';
        res.setHeader('content-type', 'text/html');
        res.end(await vite.transformIndexHtml('/__h5', html));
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
      const deadline = Date.now() + 120_000;
      while (!outcome && Date.now() < deadline) await delay(100);
      assert.deepEqual(outcome, { code: 0, signal: null }, 'Salida del binario y resultado recibido: ' + JSON.stringify(report));
      assert.ok(Array.isArray(report) && report.length === 15 && report.every(check => check.ok), JSON.stringify(report));
      console.log(JSON.stringify({ phase, checks: report }));
    } finally {
      if (!outcome) app.kill();
    }
  }
  console.log(JSON.stringify({ evidence: folder, profile: appData, historicalProfile: Boolean(historicalProfile) }));
} finally {
  await server.close();
}
