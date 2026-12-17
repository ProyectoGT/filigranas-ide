// Recorrido H5 sin proveedores en una ventana WebView2 de ensayo.
// El binario debe usar el identificador com.filigranas.ide.h5ensayo y devUrl
// http://127.0.0.1:14584/__h5 (14585 para Browser QA) y un perfil relativo h5-qa-profile nuevo.
// Consulte docs/validacion-v41/persistencia.md.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { createServer } from 'vite';
import { measureVsCode } from './windows-t53-vscode.mjs';
import { makeQaFixture } from './windows-h5-qa-fixture.mjs';

const binary = process.argv[2] && resolve(process.argv[2]);
assert.ok(process.platform === 'win32' && binary, 'Indica el binario nativo de ensayo para Windows');
// Tauri incrusta esta configuración al compilar. Cargo puede sobrescribir
// target/debug/filigranas.exe con el binario normal al ejecutar otras pruebas.
const executable = await readFile(binary);
const browserQaEnabled = process.env.FILIGRANAS_H5_BROWSER_QA === '1';
const port = browserQaEnabled ? 14585 : 14584;
for (const marker of ['com.filigranas.ide.h5ensayo', 'h5-qa-profile', `http://127.0.0.1:${port}/__h5`]) {
  assert.ok(executable.includes(marker), 'Binario rechazado antes de iniciar: falta la configuración de ensayo ' + marker);
}
const historicalProfile = process.argv[3] && resolve(process.argv[3]);
const soakSeconds = Number(process.env.FILIGRANAS_H5_SOAK_SECONDS ?? 0);
assert.ok(Number.isSafeInteger(soakSeconds) && soakSeconds >= 0, 'FILIGRANAS_H5_SOAK_SECONDS debe ser un entero no negativo');
const vscode = process.env.FILIGRANAS_H5_T53_CODE_EXE;
assert.ok(!vscode || (!soakSeconds && !historicalProfile), 'T53 usa un perfil nuevo y una carga breve');
const t53Runs = [];
const v1Checks = [];
const acceptV1 = process.env.FILIGRANAS_H5_V1 === '1';
const terminalPython = process.env.FILIGRANAS_H5_TERMINAL_PYTHON;
assert.ok(!terminalPython || (!soakSeconds && !vscode && !acceptV1), 'RF-16 se ejecuta en una tanda funcional independiente');
const terminalChecks = [];
assert.ok(!browserQaEnabled || (!soakSeconds && !historicalProfile && !vscode && !acceptV1 && !terminalPython),
  'Browser QA usa un perfil nuevo y una tanda independiente');
const soakModel = process.env.FILIGRANAS_H5_SOAK_LOCAL_MODEL;
assert.ok(!soakModel || (soakSeconds > 0 && soakModel === 'h5local/qwen-t50'), 'T50 requiere el modelo local y una duración positiva');
assert.ok(!acceptV1 || (!soakSeconds && !vscode), 'V1 se ejecuta en una tanda funcional independiente');
const projectsToCreate = soakSeconds > 0 ? ['alfa', 'beta', 'gamma', 'delta', 'epsilon'] : ['alfa', 'beta'];
if (acceptV1) projectsToCreate.push('entrega');
const folder = await mkdtemp(join(tmpdir(), 'filigranas-h5-nativo-'));
const root = join(folder, 'repos');
let terminalCommand;
if (terminalPython) {
  const interpreter = resolve(terminalPython);
  const probe = join(folder, 'terminal-rf16.py');
  assert.ok([interpreter, probe].every(path => !/["%!\r\n]/.test(path)), 'Ruta no utilizable desde cmd');
  await copyFile(new URL('./windows-h5-terminal.py', import.meta.url), probe);
  terminalCommand = '"' + interpreter + '" "' + probe + '"';
}
const appData = join(dirname(binary), 'h5-qa-profile');
await mkdir(appData);
if (historicalProfile) await copyFile(historicalProfile, join(appData, 'filigranas.db'));
for (const name of projectsToCreate) {
  const project = join(root, name);
  await mkdir(project, { recursive: true });
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', project], { windowsHide: true });
  await writeFile(join(project, 'README.md'), 'contenido ' + name + '\n');
  execFileSync('git', ['-C', project, 'config', 'core.autocrlf', 'false'], { windowsHide: true });
  execFileSync('git', ['-C', project, 'add', '--', 'README.md'], { windowsHide: true });
  execFileSync('git', ['-C', project, '-c', 'user.name=Ensayo H5', '-c', 'user.email=h5@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Perfil de ensayo'], { windowsHide: true });
}
const entrega = join(root, 'entrega');
function gitEntrega(...args) {
  return execFileSync('git', ['-C', entrega, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}
if (acceptV1) {
  gitEntrega('switch', '-c', 'ensayo-h5');
  gitEntrega('config', 'user.name', 'Ensayo H5');
  gitEntrega('config', 'user.email', 'h5@example.invalid');
  gitEntrega('config', 'commit.gpgsign', 'false');
  gitEntrega('config', 'core.hooksPath', '.git/hooks');
  await writeFile(join(entrega, 'nota-h5.md'), 'Documento sintético del ensayo\n');
  await writeFile(join(entrega, '.git', 'hooks', 'commit-msg'), [
    '#!/bin/sh',
    'if grep -q "rechazo del hook" "$1"; then',
    '  echo h5-hook-rechazo >&2',
    '  echo rechazado >> .git/h5-hook.log',
    '  exit 1',
    'fi',
    'echo aceptado >> .git/h5-hook.log',
    '',
  ].join('\n'), { mode: 0o755 });
}

let stage = 'primera';
let report;
let soakStart;
let nativePid;
let nativeSample;
const entry = '\0filigranas-h5';
const source = String.raw`
import { getIdentifier, getVersion } from '/node_modules/@tauri-apps/api/app.js';
import { appDataDir, normalize } from '/node_modules/@tauri-apps/api/path.js';
import { getCurrentWindow } from '/node_modules/@tauri-apps/api/window.js';
import { Channel } from '/node_modules/@tauri-apps/api/core.js';
import { api, brain, git, pty, sessions, tasks } from '/src/ipc.ts';
const checks = [];
const ids = [];
const streams = ['', ''];
let benchmark;
let t53;
let terminal;
let browserQa;
const progress = label => fetch('/__h5_progress', { method: 'POST', body: label });
await progress('cliente de prueba cargado');
function check(name, ok) { checks.push({ name, ok }); if (!ok) throw Error(name); }
try {
  check('identificador de ensayo', await getIdentifier() === 'com.filigranas.ide.h5ensayo');
  const { root, stage, appData, projectCount, soakSeconds, soakModel, t53Enabled, acceptV1, terminalCommand, browserQaOrigin } = await fetch('/__h5_setup').then(r => r.json());
  check('ruta de perfil aislada', (await normalize(await appDataDir())).toLowerCase() === (await normalize(appData)).toLowerCase());
  const workspace = stage === 'primera' ? await api.setRoot(root) : await api.workspace();
  const projects = workspace.projects;
  const a = projects.find(p => p.name === 'alfa');
  const b = projects.find(p => p.name === 'beta');
  check('proyectos descubiertos', projects.length === projectCount && !!a && !!b);
  const file = p => p.path + '/README.md';
  check('archivos separados', (await api.readText(file(a))).includes('alfa') && await api.readText(file(b)) === 'contenido beta\n');
  const engine = soakModel ? 'opencode' : 'claude';
  if (stage === 'primera') {
    await tasks.save(a.path, { id: null, parentId: null, title: 'Tarea H5', goal: 'Persistir', criteria: 'Recuperar tras reiniciar', priority: 'normal', risk: 'low', status: 'ready', verification: '', tests: null, dependencies: [] });
    await sessions.create(a.path, engine);
    const card = acceptV1 ? { id: 'h5', title: 'H5', text: 'Ficha de ensayo', x: 40, y: 40, w: 220, tone: 'text', at: Date.now() }
      : { id: 'h5', title: 'H5' };
    await brain.saveCanvas(a.path, JSON.stringify({ cards: [card], groups: [], edges: [] }));
    await api.writeText(file(a), 'alfa conservado\n', null, 'contenido alfa\n');
  }
  check('tarea del proyecto correcto', (await tasks.list(a.path)).some(t => t.title === 'Tarea H5') && (await tasks.list(b.path)).length === 0);
  check('sesión del proyecto correcto', (await sessions.list(a.path)).some(s => s.engine === engine) && (await sessions.list(b.path)).length === 0);
  check('lienzo del proyecto correcto', JSON.parse(await brain.canvas(a.path)).cards.some(c => c.id === 'h5') && await brain.canvas(b.path) === null);
  check('archivo conservado', await api.readText(file(a)) === 'alfa conservado\n');
  const [changed, untouched] = await Promise.all([git.status(a.path), git.status(b.path)]);
  const diff = await git.diffTexts(a.path, 'README.md', null);
  check('diff de Git aislado', changed.changes.some(c => c.path === 'README.md') && untouched.changes.length === 0 && diff.old.includes('contenido alfa') && diff.new.includes('alfa conservado'));
  {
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
  }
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
  const editorStart = performance.now();
  readme.click();
  const normalized = element => element?.textContent?.replace(/\s+/g, ' ') ?? '';
  const monaco = await waitFor(() => {
    const lines = document.querySelector('.sheet-archivos.shown .editor-slot .monaco-editor .view-lines');
    return normalized(lines).includes('alfa conservado') && lines;
  }, 'Monaco con el contenido de alfa');
  check('archivo abierto en Monaco nativo', !!monaco);
  const editorMs = Math.round(performance.now() - editorStart);
  const changes = await waitFor(() => [...document.querySelectorAll('.sheet-archivos.shown .code-head button')]
    .find(button => button.textContent.trim() === 'Cambios'), 'botón Cambios');
  const diffStart = performance.now();
  changes.click();
  const comparison = await waitFor(() => {
    const diff = document.querySelector('.sheet-archivos.shown .monaco-diff-editor');
    const text = normalized(diff);
    return text.includes('contenido alfa') && text.includes('alfa conservado') && diff;
  }, 'diff real en Monaco');
  check('original y modificación en el diff de Monaco', !!comparison);
  if (terminalCommand) {
    await progress('RF-16: render, transporte y reapertura de ConPTY');
    const { terminalGraphics } = await import('/scripts/validacion-v41/windows-h5-terminal.mjs');
    const liveSession = (await sessions.list(a.path)).find(s => (s.title || s.name) === title);
    terminal = await terminalGraphics({
      project: a.path, session: String(liveSession.id), command: terminalCommand, waitFor, check,
      async readRaw(command) {
        const seek = streams[0].length;
        await pty.write(ids[0], command + '\r');
        return waitFor(() => {
          const output = streams[0].slice(seek);
          return output.includes('RF16-END') && output;
        }, 'sonda RF-16 por el canal de ConPTY');
      },
      async switchAwayAndBack() { await select(b); await openAlfa(); },
    });
    const moduleReply = await fetch('/__h5_conpty');
    if (!moduleReply.ok) throw Error('No se pudo identificar la biblioteca de ConPTY');
    terminal.conpty = await moduleReply.json();
  }
  if (acceptV1) {
    await progress('V1: Larry, Code Health, Studio y Brain');
    const { acceptanceV1 } = await import('/scripts/validacion-v41/windows-h5-v1.mjs');
    await acceptanceV1(projects, stage, check);
    const brainTab = await waitFor(() => document.querySelector('.sheet.shown button[aria-label="Brain"]'), 'pestaña Brain');
    brainTab.click();
    const card = await waitFor(() => {
      const item = document.querySelector('.sheet-brain.shown .cv-card[data-id="h5"]');
      return normalized(item).includes('Ficha de ensayo') && item.getBoundingClientRect().width > 0 && item;
    }, 'tarjeta visible del lienzo Brain');
    const query = document.querySelector('.sheet-brain.shown #brain-q');
    query.value = 'Ficha de ensayo';
    query.dispatchEvent(new Event('input', { bubbles: true }));
    const hit = await waitFor(() => [...document.querySelectorAll('.sheet-brain.shown .cv-results li')]
      .find(row => normalized(row).includes('H5')), 'resultado de la búsqueda en el lienzo');
    check('el lienzo de Brain muestra la tarjeta persistida y la recupera por búsqueda', !!card && !!hit);
  }
  if (t53Enabled) {
    const diffMs = Math.round(performance.now() - diffStart);
    await Promise.all(ids.splice(0).map(id => pty.close(id)));
    await progress('T53: editor y diff verificados');
    const chosen = (await sessions.list(a.path)).find(s => (s.title || s.name) === title);
    const button = await waitFor(() => document.querySelector('.ws button[aria-label="Terminal"]'), 'acceso Terminal');
    button.click();
    const host = await waitFor(() => document.querySelector('.sheet-terminal.shown .tt-x[data-pid]'), 'panel de terminal');
    const terminal = () => window.__filTerm.search(a.path, String(chosen.id), host.dataset.pid);
    const input = await waitFor(() => host.querySelector('.xterm-helper-textarea'), 'entrada xterm');
    await waitFor(() => terminal()?.findNext('alfa>'), 'prompt de cmd de alfa');
    const paste = new DataTransfer();
    paste.setData('text/plain', 'type README.md\n');
    input.focus();
    const terminalStart = performance.now();
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: paste, bubbles: true, cancelable: true }));
    await waitFor(() => terminal()?.findNext('alfa conservado'), 'salida real de cmd de alfa');
    const terminalMs = Math.round(performance.now() - terminalStart);
    t53 = { version: await getVersion(), renderer: navigator.userAgent, editorMs, diffMs, terminalMs,
      viewport: { width: innerWidth, height: innerHeight, visibility: document.visibilityState } };
    await progress('T53: salida del terminal verificada');
    t53.memory = await fetch('/__h5_memory').then(response => response.json());
  }
  if (stage === 'reinicio' && browserQaOrigin) {
    const { verifyBrowserQa } = await import('/scripts/validacion-v41/windows-h5-browser-qa.mjs');
    browserQa = await verifyBrowserQa(b.path, browserQaOrigin, progress, check);
  }
  if (stage === 'reinicio' && soakSeconds > 0) {
    await progress('preparando 100 sesiones históricas y 10 chats abiertos');
    for (const project of projects) {
      for (let i = 0; i < 20; i++) {
        const historic = await sessions.create(project.path, 'claude');
        await sessions.close(historic.id);
      }
      for (let count = (await sessions.list(project.path)).length; count < 2; count++) {
        await sessions.create(project.path, engine);
      }
    }
    const openChats = (await Promise.all(projects.map(p => sessions.list(p.path)))).reduce((count, items) => count + items.length, 0);
    check(soakModel ? 'diez chats de OpenCode abiertos' : 'diez chats abiertos sin enviar turnos', openChats === 10);
    let streamsModel;
    if (soakModel) {
      await progress('fijando el modelo local en las diez sesiones');
      const { prepareModelSoak } = await import('/scripts/validacion-v41/windows-h5-t50-stream.mjs');
      streamsModel = await prepareModelSoak(projects, soakModel);
    }
    await progress('carga nativa iniciada');
    const start = performance.now();
    const deadline = start + soakSeconds * 1000;
    streamsModel?.start(deadline);
    const latenciesMs = [];
    let switches = 0;
    let nextHeartbeat = start + 60_000;
    try {
      while (performance.now() < deadline) {
        streamsModel?.verify();
        if (streamsModel && performance.now() >= nextHeartbeat) {
          const heartbeat = { seconds: Math.round((performance.now() - start) / 1000), switches, ...streamsModel.progress() };
          await progress('T50 ' + JSON.stringify(heartbeat));
          nextHeartbeat += 60_000;
        }
        const project = projects[(switches + 1) % projects.length];
        const clickAt = performance.now();
        await select(project);
        await waitFor(() => {
          const context = window.__filigranasDebug.state.contextLoad;
          return context.project === project.path && !context.loading &&
            projectRow(project).querySelectorAll('.srow-main').length === 2;
        }, 'dos conversaciones y contexto de ' + project.name);
        latenciesMs.push(Math.round(performance.now() - clickAt));
        if (++switches % projects.length === 0) {
          const seek = streams.map(s => s.length);
          await Promise.all(ids.map(id => pty.write(id, 'type README.md\r')));
          await waitFor(() => streams[0].slice(seek[0]).includes('alfa conservado') &&
            streams[1].slice(seek[1]).includes('contenido beta'), 'terminales independientes durante la carga');
        }
        await new Promise(resolve => setTimeout(resolve, 400));
      }
    } finally {
      const elapsed = (performance.now() - start) / 1000;
      const streaming = await streamsModel?.finish();
      benchmark = { seconds: elapsed, drainSeconds: (performance.now() - start) / 1000 - elapsed,
        projects: projects.length, openChats, closedChats: 100, switches, latenciesMs,
        modelTurns: streaming?.turns ?? 0, streaming };
    }
  }
} catch (error) { checks.push({ name: 'ejecución', ok: false, error: String(error) }); }
finally { await Promise.allSettled(ids.map(id => pty.close(id))); }
await fetch('/__h5_result', { method: 'POST', body: JSON.stringify({ checks, benchmark, t53, terminal, browserQa }) });
await getCurrentWindow().close();
`;

let qaFixture;
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, ws: false, watch: null },
  plugins: [{
    name: 'filigranas-h5',
    configureServer(vite) {
      vite.middlewares.use('/__h5_setup', (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ root, stage, appData, projectCount: projectsToCreate.length, soakSeconds, soakModel, t53Enabled: Boolean(vscode), acceptV1, terminalCommand, browserQaOrigin: qaFixture?.origin }));
      });
      if (terminalCommand) {
        vite.middlewares.use('/__h5_conpty', async (_req, res) => {
          res.setHeader('content-type', 'application/json');
          try {
            res.end(JSON.stringify(await inspectConPty(nativePid)));
          } catch (error) {
            res.writeHead(500).end(JSON.stringify({ error: error.message }));
          }
        });
      }
      if (vscode) {
        vite.middlewares.use('/__h5_memory', async (_req, res) => {
          res.setHeader('content-type', 'application/json');
          try {
            nativeSample = await sampleWindowsTree(nativePid);
            res.end(JSON.stringify(summarizeMemory(nativePid, nativeSample)));
          } catch (error) {
            res.writeHead(500).end(JSON.stringify({ error: error.message }));
          }
        });
      }
      vite.middlewares.use('/__h5_progress', async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        if (body === 'carga nativa iniciada') soakStart = Date.now();
        if (soakModel && body.startsWith('T50 ')) {
          await appendFile(join(folder, 'estabilidad-webview2-avance.jsonl'), body.slice(4) + '\n');
        }
        console.log(stage + ': ' + body);
        res.writeHead(204).end();
      });
      vite.middlewares.use('/__h5_result', async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        report = JSON.parse(body);
        if (soakModel && stage === 'reinicio') {
          await writeFile(join(folder, 'estabilidad-webview2-comprobaciones.json'), JSON.stringify(report, null, 2) + '\n');
        }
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

// Read only the test process and its descendants. Include creation time so a
// reused Windows PID cannot be mistaken for a helper that outlived the run.
const runFile = promisify(execFile);
async function readWindowsProcesses(command, variables) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
  const { stdout } = await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...env, ...variables }, encoding: 'utf8', windowsHide: true, timeout: 30_000,
  });
  return JSON.parse(stdout);
}

function inspectConPty(pid) {
  return readWindowsProcesses(
    "$ErrorActionPreference = 'Stop'\n" +
    "$modules = @((Get-Process -Id ([int]$env:FILIGRANAS_RF16_PID)).Modules | Where-Object ModuleName -eq 'conpty.dll')\n" +
    "$rows = @(foreach ($module in $modules) { @{ path = $module.FileName; version = $module.FileVersionInfo.FileVersion; sha256 = (Get-FileHash -LiteralPath $module.FileName).Hash } })\n" +
    "ConvertTo-Json -InputObject $rows -Compress",
    { FILIGRANAS_RF16_PID: String(pid) },
  );
}

function sampleWindowsTree(pid) {
  return readWindowsProcesses(String.raw`
    $ErrorActionPreference = 'Stop'
    $root = [int]$env:FILIGRANAS_SOAK_ROOT_PID
    $processes = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,WorkingSetSize,Name)
    $byPid = @{}
    foreach ($p in $processes) { $byPid[[int]$p.ProcessId] = $p }
    $byParent = $processes | Group-Object -Property ParentProcessId -AsHashTable -AsString
    $pending = [System.Collections.Generic.Queue[int]]::new()
    $pending.Enqueue($root)
    $visited = [System.Collections.Generic.HashSet[int]]::new()
    while ($pending.Count -gt 0) {
      $current = $pending.Dequeue()
      if (-not $visited.Add($current)) { continue }
      $parent = $byPid[$current]
      foreach ($child in $byParent[[string]$current]) {
        # A child older than the process now using its parent PID belongs to an earlier run.
        if ($parent.CreationDate -and $child.CreationDate -and $child.CreationDate -lt $parent.CreationDate) { continue }
        $pending.Enqueue([int]$child.ProcessId)
      }
    }
    $sample = @(foreach ($p in $processes) {
      if ($visited.Contains([int]$p.ProcessId)) {
        $started = if ($p.CreationDate) { $p.CreationDate.ToUniversalTime().Ticks.ToString() } else { $null }
        @{ pid = $p.ProcessId; started = $started; rss = $p.WorkingSetSize; image = $p.Name }
      }
    })
    ConvertTo-Json -InputObject $sample -Compress
  `, { FILIGRANAS_SOAK_ROOT_PID: String(pid) });
}

function summarizeMemory(pid, processes) {
  const parent = processes.find(p => p.pid === pid);
  assert.ok(parent, 'No se encontró el proceso de la aplicación al muestrear');
  return {
    rootRss: parent.rss,
    totalRss: processes.reduce((total, item) => total + item.rss, 0),
    processes: processes.length,
  };
}

function survivingProcesses(observed) {
  if (!observed.size) return [];
  return readWindowsProcesses(String.raw`
    $ErrorActionPreference = 'Stop'
    $observed = ConvertFrom-Json $env:FILIGRANAS_SOAK_OBSERVED
    $live = @{}
    foreach ($p in Get-CimInstance Win32_Process -Property ProcessId,CreationDate) {
      if ($p.CreationDate) { $live[[int]$p.ProcessId] = $p.CreationDate.ToUniversalTime().Ticks.ToString() }
    }
    $remaining = @(foreach ($entry in $observed) {
      if ($live[[int]$entry.pid] -eq $entry.started) { $entry.pid }
    })
    ConvertTo-Json -InputObject $remaining -Compress
  `, { FILIGRANAS_SOAK_OBSERVED: JSON.stringify([...observed.values()]) });
}

try {
  if (browserQaEnabled) qaFixture = await makeQaFixture();
  await server.listen();
  for (const phase of ['primera', 'reinicio']) {
    stage = phase;
    report = undefined;
    soakStart = undefined;
    const app = spawn(binary, [], {
      env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(folder, 'webview') },
      stdio: 'inherit',
      windowsHide: true,
    });
    nativePid = app.pid;
    let outcome;
    app.once('exit', (code, signal) => { outcome = { code, signal }; });
    app.once('error', error => { outcome = { error: error.message }; });
    try {
      const deadline = Date.now() + 120_000 + (phase === 'reinicio' ? soakSeconds * 1000 : 0);
      const samples = [];
      const sampleErrors = [];
      const observed = new Map();
      let pendingSample;
      let nextSample = 0;
      while (!outcome && Date.now() < (
        soakModel && phase === 'reinicio'
          ? (soakStart ? soakStart + soakSeconds * 1000 + 180_000 : deadline + 180_000)
          : deadline
      )) {
        if (soakStart && !pendingSample && Date.now() >= nextSample) {
          const seconds = Math.round((Date.now() - soakStart) / 1000);
          pendingSample = sampleWindowsTree(app.pid).then(async processes => {
            const root = processes.find(p => p.pid === app.pid);
            if (!root) return;
            for (const process of processes) {
              if (process.started) observed.set(process.pid, { pid: process.pid, started: process.started });
            }
            const sample = {
              seconds, rootRss: root.rss,
              totalRss: processes.reduce((total, p) => total + p.rss, 0),
              processes: processes.length,
              unidentifiedProcesses: processes.filter(p => !p.started).length,
            };
            if (soakModel) {
              sample.rssByImage = {};
              for (const p of processes) {
                sample.rssByImage[p.image] = (sample.rssByImage[p.image] ?? 0) + p.rss;
              }
              await appendFile(join(folder, 'estabilidad-webview2-muestras.jsonl'), JSON.stringify(sample) + '\n');
            }
            samples.push(sample);
          }).catch(error => {
            sampleErrors.push({ seconds, code: error.code ?? null, signal: error.signal ?? null });
          }).finally(() => {
            nextSample = Date.now() + 10_000;
            pendingSample = undefined;
          });
        }
        await delay(100);
      }
      await pendingSample;
      assert.deepEqual(outcome, { code: 0, signal: null }, 'Salida del binario y resultado recibido: ' + JSON.stringify(report));
      const expectedChecks = (phase === 'reinicio' && soakSeconds > 0 ? 16 : 15)
        + (acceptV1 ? (phase === 'primera' ? 11 : 7) : 0) + (terminalPython ? 6 : 0) + (qaFixture && phase === 'reinicio' ? 9 : 0);
      assert.ok(report?.checks.length === expectedChecks && report.checks.every(check => check.ok), JSON.stringify(report));
      console.log(JSON.stringify({ phase, checks: report.checks }));
      if (acceptV1) v1Checks.push({ phase, checks: report.checks });
      if (terminalPython) {
        if (process.env.FILIGRANAS_H5_TERMINAL_SIDECAR === '1') {
          assert.deepEqual(report.terminal.conpty.map(module => resolve(module.path).toLowerCase()),
            [join(dirname(binary), 'conpty.dll').toLowerCase()], 'No se cargó la biblioteca junto al binario');
          assert.ok(report.terminal.frames.kitty && report.terminal.frames.sixel,
            'El ConPTY adyacente debe entregar las secuencias Kitty y Sixel');
          assert.deepEqual([report.terminal.rendered.kittyPixels, report.terminal.rendered.sixelPixels],
            [64, 64], 'WebView2 debe pintar los 64 píxeles de cada protocolo');
        }
        terminalChecks.push({ phase, checks: report.checks, ...report.terminal });
        console.log(JSON.stringify({ terminalRF16: terminalChecks.at(-1) }));
      }
      if (vscode) {
        assert.ok(report.t53?.memory?.rootRss > 0, JSON.stringify(report.t53));
        const observed = new Map(nativeSample.filter(item => item.started).map(item => [item.pid, item]));
        await delay(3000);
        assert.deepEqual(await survivingProcesses(observed), [], 'Quedaron procesos WebView2 del ensayo');
        t53Runs.push({ phase, ...report.t53 });
        console.log(JSON.stringify({ filigranasT53: t53Runs.at(-1) }));
      }
      if (qaFixture && phase === 'reinicio') {
        assert.deepEqual(qaFixture.observations.cookieChecks, [true, false], 'Cada ejecución tiene cookies aisladas');
        assert.equal(qaFixture.observations.blockedOriginHits, 0, 'Se intentó alcanzar el origen restringido');
        const { success, restricted, lease, resumed } = report.browserQa;
        for (const id of [success.outcome.runId, restricted.runId, lease.runId, resumed.runId]) {
          assert.match(id, /^[a-f0-9-]+$/);
          await assert.rejects(stat(join(appData, 'qa-evidence', id, 'profile')), { code: 'ENOENT' },
            'El perfil temporal de Chromium debe desaparecer al cerrar el ensayo');
        }
        assert.match(success.capture.sha256, /^[a-f0-9]{64}$/);
        assert.equal(success.capture.artifact, success.capture.sha256 + '.png');
        const artifact = join(appData, 'qa-evidence', success.outcome.runId, success.capture.artifact);
        const png = await readFile(artifact);
        assert.equal(png.subarray(1, 4).toString(), 'PNG');
        assert.equal(createHash('sha256').update(png).digest('hex'), success.capture.sha256);
        const evidence = join(folder, 'browser-qa-webview2.json');
        await writeFile(evidence, JSON.stringify({
          source: {
            commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
            dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).trim()),
            binarySha256: createHash('sha256').update(executable).digest('hex'),
            scripts: Object.fromEntries(await Promise.all(
              ['windows-h5-nativo.mjs', 'windows-h5-browser-qa.mjs', 'windows-h5-qa-fixture.mjs'].map(async name => [
                name, createHash('sha256').update(await readFile(new URL(name, import.meta.url))).digest('hex'),
              ]),
            )),
          },
          runs: report.browserQa, requests: qaFixture.observations, artifact,
        }, null, 2) + '\n');
        console.log(JSON.stringify({ browserQaEvidence: evidence }));
      }
      if (report.benchmark) {
        assert.ok(samples.length > 0, 'No se pudo muestrear el proceso nativo');
        await delay(3000);
        const remaining = await survivingProcesses(observed);
        const evidence = join(folder, 'estabilidad-webview2.json');
        const gitState = args => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim();
        const source = {
          commit: gitState(['rev-parse', 'HEAD']),
          dirty: !!gitState(['status', '--porcelain']),
          binarySha256: createHash('sha256').update(executable).digest('hex'),
        };
        await writeFile(evidence, JSON.stringify({ source, ...report.benchmark, samples, sampleErrors, remaining }, null, 2) + '\n');
        assert.deepEqual(remaining, [], 'Procesos de ensayo aún vivos: ' + evidence);
        console.log(JSON.stringify({ stabilityEvidence: evidence, samples: samples.length, switches: report.benchmark.switches }));
      }
    } finally {
      if (!outcome) app.kill();
    }
  }
  if (terminalPython) {
    const evidence = join(folder, 'terminal-webview2.json');
    await writeFile(evidence, JSON.stringify({
      source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
      binarySha256: createHash('sha256').update(executable).digest('hex'),
      runs: terminalChecks,
    }, null, 2) + '\n');
    console.log(JSON.stringify({ terminalEvidence: evidence }));
  }
  if (acceptV1) {
    assert.equal(gitEntrega('rev-list', '--count', 'HEAD'), '2');
    assert.equal(gitEntrega('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'), 'nota-h5.md');
    assert.equal(gitEntrega('remote'), '');
    assert.equal(gitEntrega('status', '--porcelain'), '');
    const hooks = (await readFile(join(entrega, '.git', 'h5-hook.log'), 'utf8')).trim().split(/\r?\n/);
    assert.deepEqual(hooks, ['rechazado', 'aceptado']);
    const evidence = join(folder, 'v1-nativo.json');
    await writeFile(evidence, JSON.stringify({
      source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
      binarySha256: createHash('sha256').update(executable).digest('hex'),
      acceptanceSha256: createHash('sha256').update(await readFile(new URL('./windows-h5-v1.mjs', import.meta.url))).digest('hex'),
      head: gitEntrega('rev-parse', 'HEAD'),
      paths: ['nota-h5.md'],
      hooks,
      checks: v1Checks,
    }, null, 2) + '\n');
    console.log(JSON.stringify({ v1Evidence: evidence }));
  }
  if (vscode) {
    await server.close();
    const project = join(root, 'alfa');
    const fixtureBytes = await readFile(join(project, 'README.md'));
    assert.equal(fixtureBytes.toString('utf8'), 'alfa conservado\n');
    const comparison = { source: {
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
      binarySha256: createHash('sha256').update(executable).digest('hex'),
      nativeHarnessSha256: createHash('sha256').update(await readFile(new URL(import.meta.url))).digest('hex'),
      vscodeHarnessSha256: createHash('sha256').update(await readFile(new URL('./windows-t53-vscode.mjs', import.meta.url))).digest('hex'),
      fixtureSha256: createHash('sha256').update(fixtureBytes).digest('hex'),
    }, filigranas: t53Runs, vscode: [] };
    const evidence = join(folder, 't53-editor-terminal-git.json');
    const save = () => writeFile(evidence, JSON.stringify(comparison, null, 2) + '\n');
    await save();
    for (const trial of ['primera', 'segunda']) {
      const fixture = join(folder, trial);
      await mkdir(fixture);
      let observed;
      const measured = await measureVsCode(vscode, fixture, project, async pid => {
        const processes = await sampleWindowsTree(pid);
        observed = new Map(processes.filter(item => item.started).map(item => [item.pid, item]));
        return summarizeMemory(pid, processes);
      });
      await delay(3000);
      assert.deepEqual(await survivingProcesses(observed), [], 'Quedaron procesos de VS Code del ensayo');
      assert.deepEqual(await readFile(join(project, 'README.md')), fixtureBytes, 'Cambió la fixture durante la medición');
      comparison.vscode.push({ trial, ...measured });
      await save();
    }
    console.log(JSON.stringify({ t53Evidence: evidence, ...comparison }));
  }
  console.log(JSON.stringify({ evidence: folder, profile: appData, historicalProfile: Boolean(historicalProfile) }));
} finally {
  qaFixture?.close();
  await server.close();
}
