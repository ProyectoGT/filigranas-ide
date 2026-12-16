// Recorrido nativo del VS Code instalado, con perfil y fixture temporales.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { access, mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

async function until(probe, reason, timeout = 30_000) {
  const end = performance.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await delay(50);
  } while (performance.now() < end);
  throw Error('Esperando VS Code: ' + reason);
}

async function connect(address, port) {
  const endpoint = new URL(address);
  assert.equal(endpoint.protocol, 'ws:');
  assert.equal(endpoint.hostname, '127.0.0.1');
  assert.equal(endpoint.port, String(port));
  const ws = new WebSocket(endpoint);
  await new Promise((ok, no) => {
    const timer = setTimeout(() => no(Error('VS Code no abrió CDP')), 5_000);
    ws.addEventListener('open', () => { clearTimeout(timer); ok(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); no(Error('Falló la conexión CDP de VS Code')); }, { once: true });
  });
  const pending = new Map();
  let sequence = 0;
  ws.addEventListener('message', event => {
    const reply = JSON.parse(event.data);
    const handler = pending.get(reply.id);
    if (!handler) return;
    pending.delete(reply.id);
    clearTimeout(handler.timer);
    if (reply.error) handler.no(Error(reply.error.message)); else handler.ok(reply.result);
  });
  const request = (method, params = {}) => new Promise((ok, no) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); no(Error('Sin respuesta CDP: ' + method)); }, 5_000);
    pending.set(id, { ok, no, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  async function evaluate(expression) {
    const result = await request('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  return { request, evaluate, close: () => ws.close() };
}

export async function measureVsCode(path, folder, project, sample) {
  const bin = resolve(path);
  assert.equal(bin.split(/[\\/]/).at(-1).toLowerCase(), 'code.exe');
  await assert.rejects(access(join(dirname(bin), 'data')), { code: 'ENOENT' },
    'Una instalación portátil podría ignorar el perfil temporal');
  const profile = join(folder, 'vscode');
  await mkdir(profile);
  await mkdir(join(profile, 'User'));
  await writeFile(join(profile, 'User/settings.json'), JSON.stringify({
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
    'extensions.autoCheckUpdates': false,
    'workbench.startupEditor': 'none',
    'editor.accessibilitySupport': 'on',
    'terminal.integrated.gpuAcceleration': 'off',
    'terminal.integrated.shellIntegration.enabled': false,
    'terminal.integrated.defaultProfile.windows': 'Command Prompt',
    'diffEditor.useInlineViewWhenSpaceIsLimited': false,
  }));
  const args = [
    '--new-window', '--user-data-dir', profile, '--extensions-dir', join(profile, 'extensions'),
    '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    '--disable-background-networking', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', project,
  ];
  const version = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '(Get-Item -LiteralPath $env:FILIGRANAS_T53_CODE_PATH).VersionInfo.ProductVersion'], {
    env: { ...process.env, FILIGRANAS_T53_CODE_PATH: bin }, encoding: 'utf8', windowsHide: true,
  }).trim();
  assert.ok(/^\d+\.\d+\.\d+/.test(version), 'No se pudo identificar la versión del ejecutable VS Code');
  const started = performance.now();
  const app = spawn(bin, args, { windowsHide: true, stdio: 'ignore' });
  let result;
  app.once('error', error => { result = error; });
  const closed = new Promise(done => app.once('close', (code, signal) => { result ??= { code, signal }; done(result); }));
  let cdp;
  let browser;
  let metrics;
  let forcedClose = false;
  try {
    const debugPortFile = join(profile, 'DevToolsActivePort');
    const portText = await until(async () => {
      if (result) throw Error('VS Code terminó al iniciar: ' + JSON.stringify(result));
      return readFile(debugPortFile, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }, 'puerto del perfil temporal');
    const [port] = portText.split(/\r?\n/);
    assert.ok(/^\d+$/.test(port));
    const base = 'http://127.0.0.1:' + port;
    const info = await fetch(base + '/json/version').then(response => response.json());
    browser = await connect(info.webSocketDebuggerUrl, port);
    const page = await until(async () => {
      const tabs = await fetch(base + '/json/list').then(response => response.json());
      return tabs.find(tab => tab.type === 'page' && tab.url.includes('workbench'));
    }, 'ventana de trabajo');
    cdp = await connect(page.webSocketDebuggerUrl, port);
    async function visible(expression, reason) {
      return until(() => cdp.evaluate(expression), reason);
    }
    const explorerReadme = "[...document.querySelectorAll('.explorer-folders-view .monaco-list-row')].find(row => row.querySelector('.label-name')?.textContent === 'README.md')";
    const gitReadme = "[...document.querySelectorAll('.scm-view .monaco-list-row')].find(row => row.querySelector('.label-name')?.textContent === 'README.md')";
    await visible('Boolean(' + explorerReadme + ')', 'README en Explorador');
    const workspaceReadyMs = Math.round(performance.now() - started);
    const click = async expression => {
      await visible('Boolean(' + expression + ')', expression);
      return cdp.evaluate('(() => { const at = performance.now(); (' + expression + ').click(); return at; })()');
    };
    const seen = (selector, values) => '(() => { const text = [...document.querySelectorAll(' + JSON.stringify(selector)
      + ')].map(e => e.textContent).join(" ").replace(/\\s+/g," "); return '
      + JSON.stringify(values) + '.every(value => text.includes(value)) && performance.now(); })()';
    const editorStart = await click(explorerReadme);
    const editorMs = Math.round(await visible(seen('.editor-instance .monaco-editor .view-lines', ['alfa conservado']), 'lector Monaco') - editorStart);
    const shortcut = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
      for (const type of ['keyDown', 'keyUp']) {
        await cdp.request('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers });
      }
    };
    const scmStart = await cdp.evaluate('performance.now()');
    await shortcut('G', 'KeyG', 71, 10);
    const changesReadyMs = Math.round(await visible('Boolean(' + gitReadme + ') && performance.now()', 'cambio en Git') - scmStart);
    const diffStart = await click(gitReadme);
    const diffMs = Math.round(await visible(seen('.monaco-diff-editor .view-lines', ['contenido alfa', 'alfa conservado']), 'diff Git con ambas versiones') - diffStart);

    await shortcut('P', 'KeyP', 80, 10);
    await visible("Boolean(document.querySelector('.quick-input-widget input:focus'))", 'paleta de comandos');
    await cdp.request('Input.insertText', { text: 'Terminal: Create New Terminal' });
    await visible("document.querySelector('.quick-input-list .monaco-list-row.focused')?.textContent.includes('Create New Terminal')", 'crear PTY');
    await shortcut('Enter', 'Enter', 13);
    const terminalText = '.terminal-wrapper .xterm-accessibility-tree, .terminal-wrapper .xterm-rows';
    await visible(seen(terminalText, ['alfa>']), 'prompt de cmd en alfa');
    const terminalInput = "document.querySelector('.terminal-wrapper .xterm-helper-textarea')";
    await visible('Boolean(' + terminalInput + ')', 'entrada del terminal');
    const terminalStart = await cdp.evaluate('(() => { const input = ' + terminalInput + ';'
      + 'const paste = new DataTransfer(); paste.setData("text/plain", "type README.md\\n");'
      + 'input.focus(); const at = performance.now();'
      + 'input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: paste, bubbles: true, cancelable: true })); return at; })()');
    const terminalMs = Math.round(await visible(seen(terminalText, ['alfa conservado']), 'salida real de cmd') - terminalStart);
    const memory = await sample(app.pid);
    const viewport = await cdp.evaluate('({ width: innerWidth, height: innerHeight, visibility: document.visibilityState })');
    metrics = { version, chromium: info.Browser, workspaceReadyMs, editorMs, changesReadyMs, diffMs, terminalMs, viewport, memory };
  } finally {
    if (browser) await browser.request('Browser.close').catch(() => {});
    cdp?.close();
    browser?.close();
    await Promise.race([closed, delay(3000)]);
    if (!result) { forcedClose = app.kill(); await closed; }
  }
  return { ...metrics, forcedClose, exit: result };
}
