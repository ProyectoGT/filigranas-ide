// Prueba de componente real (Sidebar + Pulso) en Chromium con IPC Tauri controlado y dos proyectos.
// Sirve dist/ en loopback y valida montaje real, posicionamiento sobre Ajustes, estados del proyecto inactivo,
// navegación segura sin mutar permisos/recursos, actualización reactiva sin recargar, accesibilidad y ancho 200px.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const chromeBin = process.env.FILIGRANAS_CHROME_BIN;
assert.ok(chromeBin && existsSync(chromeBin), 'Chrome/Chromium binary required');

const distDir = resolve('dist');
assert.ok(existsSync(join(distDir, 'index.html')), 'dist/index.html must exist (run pnpm build)');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

const server = createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  const file = join(distDir, path === '/' ? 'index.html' : path);
  if (!file.startsWith(distDir) || !existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/`;

const userDataDir = mkdtempSync(join(tmpdir(), 'filigranas-pulso-chrome-'));
const chrome = spawn(chromeBin, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--remote-debugging-port=0',
  `--user-data-dir=${userDataDir}`,
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

let stderrBuf = '';
const wsUrl = await new Promise((resolveWs, rejectWs) => {
  const timer = setTimeout(() => rejectWs(new Error('Timeout esperando DevTools WS:\n' + stderrBuf)), 15000);
  chrome.stderr.on('data', chunk => {
    stderrBuf += chunk.toString();
    const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) { clearTimeout(timer); resolveWs(m[1]); }
  });
  chrome.on('exit', code => { clearTimeout(timer); rejectWs(new Error(`Chrome salió (${code}): ${stderrBuf}`)); });
});

// Obtener target de página vía HTTP JSON endpoint del puerto de DevTools.
const dbgPort = new URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
const pageTarget = targets.find(t => t.type === 'page') || targets[0];
assert.ok(pageTarget?.webSocketDebuggerUrl, 'No page target found');

const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(String(ev.data));
  if (msg.id && pending.has(msg.id)) {
    const { resolve: r, reject: j } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) j(new Error(msg.error.message || JSON.stringify(msg.error)));
    else r(msg.result);
  }
};
const cdp = (method, params = {}) => new Promise((resolveReq, rejectReq) => {
  const id = ++msgId;
  pending.set(id, { resolve: resolveReq, reject: rejectReq });
  ws.send(JSON.stringify({ id, method, params }));
});
const evalJs = async (expression) => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    throw new Error('Page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  }
  return r.result?.value;
};

try {
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  // Bridge Tauri controlado para dos proyectos (/repo/alfa y /repo/beta).
  const initScript = `(() => {
    const callbacks = new Map();
    let cbId = 1;
    const listeners = new Map();
    const ipcLog = [];

    const PROJECTS = [
      { path: '/repo/alfa', name: 'Alfa', group: null, pinned: false, archived: false, kind: 'git', color: null, order: 0 },
      { path: '/repo/beta', name: 'Beta', group: null, pinned: false, archived: false, kind: 'git', color: null, order: 1 },
    ];
    const SESSIONS = {
      '/repo/alfa': [
        { id: 101, project: '/repo/alfa', engine: 'claude', name: 'Alfa API', title: 'Alfa API', providerSession: 'p101', effort: null, worktree: null, branch: 'main', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: 'trabajando' },
      ],
      '/repo/beta': [
        { id: 201, project: '/repo/beta', engine: 'claude', name: 'Beta Despliegue', title: 'Beta Despliegue', providerSession: 'p201', effort: null, worktree: null, branch: 'feat/beta', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: 'esperando' },
        { id: 202, project: '/repo/beta', engine: 'claude', name: 'Beta Tests', title: 'Beta Tests', providerSession: 'p202', effort: null, worktree: null, branch: 'feat/beta', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: 'trabajando' },
      ],
    };
    const RECENTS = [
      { project: '/repo/alfa', sessionId: 101, isPm: false, name: 'Alfa API', engine: 'claude', branch: 'main', task: null, closed: false, paused: false, running: true, lastOutcome: null, lastActiveMs: Date.now() },
      { project: '/repo/beta', sessionId: 201, isPm: false, name: 'Beta Despliegue', engine: 'claude', branch: 'feat/beta', task: null, closed: false, paused: false, running: false, lastOutcome: null, lastActiveMs: Date.now() - 1000 },
      { project: '/repo/beta', sessionId: 202, isPm: false, name: 'Beta Tests', engine: 'claude', branch: 'feat/beta', task: null, closed: false, paused: false, running: true, lastOutcome: null, lastActiveMs: Date.now() - 2000 },
      { project: '/repo/beta', sessionId: 203, isPm: false, name: 'Beta Pausada', engine: 'codex', branch: 'feat/beta', task: null, closed: false, paused: true, running: false, lastOutcome: null, lastActiveMs: Date.now() - 3000 },
      { project: '/repo/beta', sessionId: 204, isPm: false, name: 'Beta Fallo', engine: 'claude', branch: 'feat/beta', task: null, closed: false, paused: false, running: false, lastOutcome: 'failed', lastActiveMs: Date.now() - 4000 },
    ];

    window.__pulsoIpcLog = ipcLog;
    window.__pulsoEmit = (event, payload) => {
      for (const h of listeners.get(event) || []) {
        const fn = callbacks.get(h);
        if (fn) fn({ event, id: h, payload });
      }
    };

    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (event, id) => {
        const set = listeners.get(event);
        if (set) set.delete(id);
      },
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      convertFileSrc: (p) => p,
      transformCallback: (fn, once) => {
        const id = cbId++;
        callbacks.set(id, (...a) => { if (once) callbacks.delete(id); return fn(...a); });
        return id;
      },
      invoke: async (cmd, args = {}) => {
        ipcLog.push([cmd, args]);
        if (cmd === 'plugin:event|listen') {
          const ev = args.event;
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev).add(args.handler);
          return args.handler;
        }
        if (cmd === 'plugin:event|unlisten') return null;
        if (cmd === 'get_workspace') return { root: '/repo', projects: PROJECTS, groups: [] };
        if (cmd === 'default_root') return '/repo';
        if (cmd === 'recent_sessions') return RECENTS;
        if (cmd === 'home_summary') return [];
        if (cmd === 'home_activity') return [];
        if (cmd === 'session_list') return SESSIONS[args.project] || [];
        if (cmd === 'session_history' || cmd === 'session_pending_permissions') return [];
        if (cmd === 'git_status') return { branch: 'main', head: 'abc1234', headSha: 'abc1234567890', upstream: 'origin/main', ahead: 0, behind: 0, changes: [] };
        if (cmd === 'git_log') return [];
        if (cmd === 'git_branch_inventory') return { current: 'main', branches: [], worktrees: [] };
        if (cmd === 'pr_list_repo') return { authenticated: true, error: null, pulls: [] };
        if (cmd === 'task_flow') return { plans: [], tasks: [], runs: {} };
        if (cmd === 'tasks_list' || cmd === 'task_plans_list') return [];
        if (cmd === 'brain_search' || cmd === 'brain_inferences' || cmd === 'brain_memory_links' || cmd === 'brain_links') return [];
        if (cmd === 'brain_canvas_get' || cmd === 'brain_canvas_save') return null;
        if (cmd === 'list_dir') return [];
        if (cmd === 'services_list') return [];
        if (cmd === 'containers_list') return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
        if (cmd === 'jev_decisions_list' || cmd === 'context_manifests_list' || cmd === 'design_list' || cmd === 'inbox_list') return [];
        if (cmd === 'coolify_links_list' || cmd === 'coolify_deployments_list') return [];
        if (cmd === 'engineering_snapshot') return { findings: [], checks: [] };
        if (cmd === 'h3_runtime_supervision_snapshot') return { jevAutonomyMode: 'observe_only', sandbox: { available: false, version: null } };
        if (cmd === 'automation_status') return { globalPaused: false, roots: [] };
        if (cmd === 'integrations_actions' || cmd === 'integrations_status' || cmd === 'integrations_encargos') return [];
        if (cmd === 'provider_health') return [];
        if (cmd === 'jev_status') return { enabled: false, consented: false, model: null };
        if (cmd === 'jev_usage') return { tokens: 0, costUsd: 0 };
        if (cmd === 'remote_server_status') return { running: false, url: null, clients: 0 };
        if (cmd === 'sandbox_diagnostics') return { available: false, version: null };
        if (cmd === 'system_metrics') return { cpu: 0, memMb: 0 };
        if (cmd === 'codex_rate_limits' || cmd === 'claude_quota') return null;
        if (cmd === 'session_get_permission_mode') return 'default';
        if (cmd === 'editor_unsaved') return [];
        if (cmd === 'permission_respond' || cmd === 'session_respond' || cmd === 'session_send') {
          throw new Error('Mutación prohibida al navegar desde Pulso: ' + cmd);
        }
        return null;
      },
    };
  })();`;

  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
  await cdp('Page.navigate', { url });

  const pageErrors = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') pageErrors.push(m.params.args?.map(a => a.value ?? a.description).join(' '));
  });

  // Esperar a que Sidebar + Pulso estén montados con los 2 proyectos cargados.
  const waitFor = async (predicate, timeoutMs = 10000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await evalJs(`Boolean(${predicate})`);
      if (ok) return;
      await new Promise(r => setTimeout(r, 80));
    }
    const diag = await evalJs(`JSON.stringify({
      hasSide: !!document.querySelector('aside.side'),
      hasPulso: !!document.querySelector('section.pulso'),
      items: document.querySelectorAll('.pulso-item').length,
      pulsoText: document.querySelector('section.pulso')?.textContent?.trim() ?? null,
      ipcLog: window.__pulsoIpcLog?.map(([c]) => c) ?? [],
    })`);
    throw new Error('Timeout esperando condición: ' + predicate + '\ndiag: ' + diag + '\nerrors: ' + JSON.stringify(pageErrors));
  };

  // Plegado, Pulso es una línea que ya dice lo pendiente; al pulsarla se despliega la lista completa.
  await waitFor(`/^2 pendientes · 2 en ejecución$/.test(document.querySelector('aside.side .pulso-foot-text')?.textContent?.trim() ?? '')`);
  assert.equal(await evalJs(`document.querySelectorAll('.pulso-item').length`), 0, 'plegado no ocupa el lateral con filas');
  await evalJs(`document.querySelector('.pulso-line').click()`);
  await waitFor(`document.querySelector('aside.side section.pulso') && document.querySelectorAll('.pulso-item').length >= 3`);

  // 1. Verificar posición: Pulso está en el lateral izquierdo, inmediatamente encima de .side-foot (Ajustes).
  const layout = await evalJs(`(() => {
    const side = document.querySelector('aside.side');
    const pulso = side.querySelector('section.pulso');
    const foot = side.querySelector('.side-foot');
    const pr = pulso.getBoundingClientRect();
    const fr = foot.getBoundingClientRect();
    return {
      isBeforeFoot: pulso.nextElementSibling === foot,
      aboveFoot: pr.bottom <= fr.top + 1,
      hasAriaLabel: pulso.getAttribute('aria-label'),
      hasAjustesInFoot: foot.textContent.includes('Ajustes'),
      items: [...pulso.querySelectorAll('.pulso-item')].map(el => ({
        kind: el.dataset.pulsoKind,
        project: el.dataset.pulsoProject,
        session: el.dataset.pulsoSession,
        text: el.textContent.trim(),
        aria: el.getAttribute('aria-label'),
      })),
      footText: pulso.querySelector('.pulso-foot-text').textContent.trim(),
    };
  })()`);

  assert.equal(layout.isBeforeFoot, true, 'Pulso debe ir inmediatamente encima de .side-foot (Ajustes)');
  assert.equal(layout.aboveFoot, true, 'Pulso debe renderizar visualmente por encima de Ajustes');
  assert.equal(layout.hasAjustesInFoot, true);
  assert.equal(layout.hasAriaLabel, 'Pulso global');

  // 2. Verificar estados iniciales del proyecto inactivo Beta (error, pausa, ejecución) distinguidos.
  assert.ok(layout.items.some(i => i.kind === 'error' && i.project === '/repo/beta' && i.session === '204'), 'error de Beta visible');
  assert.ok(layout.items.some(i => i.kind === 'paused' && i.project === '/repo/beta' && i.session === '203'), 'pausa de Beta visible');
  assert.ok(layout.items.some(i => i.kind === 'running' && i.project === '/repo/beta' && i.session === '202'), 'ejecución de Beta visible');
  assert.equal(layout.footText, '2 pendientes · 2 en ejecución');

  // 3. Permiso activo en Alfa (presente en msgs/attention Y en permissionsBySession): una sola entrada,
  //    y un segundo permiso distinto de la misma sesión 101 aparece como segunda solicitud sin fusionarse.
  await evalJs(`window.__pulsoEmit('session', {
    id: 101,
    msg: { type: 'control_request', request_id: 'req-alfa-1', request: { tool_name: 'Bash', input: { command: 'pnpm test' } } }
  })`);
  await waitFor(`document.querySelectorAll('.pulso-item[data-pulso-kind="permission"][data-pulso-session="101"]').length === 1`);

  const activePerm1 = await evalJs(`({
    count101: document.querySelectorAll('.pulso-item[data-pulso-kind="permission"][data-pulso-session="101"]').length,
    badge: document.querySelector('.pulso-foot-text')?.textContent?.trim().split(' · ')[0],
  })`);
  assert.equal(activePerm1.count101, 1, 'el mismo permiso activo no se duplica entre attention y permissionsBySession');
  assert.equal(activePerm1.badge, '3 pendientes');

  await evalJs(`window.__pulsoEmit('session', {
    id: 101,
    msg: { type: 'control_request', request_id: 'req-alfa-2', request: { tool_name: 'Write', input: { path: 'README.md' } } }
  })`);
  await waitFor(`document.querySelectorAll('.pulso-item[data-pulso-kind="permission"][data-pulso-session="101"]').length === 2`);

  const activePerm2 = await evalJs(`({
    count101: document.querySelectorAll('.pulso-item[data-pulso-kind="permission"][data-pulso-session="101"]').length,
    badge: document.querySelector('.pulso-foot-text')?.textContent?.trim().split(' · ')[0],
  })`);
  assert.equal(activePerm2.count101, 2, 'dos permisos distintos de la misma sesión activa se mantienen separados');
  assert.equal(activePerm2.badge, '4 pendientes');

  // 4. Emitir un permiso real por evento Tauri para la sesión 201 de Beta (proyecto inactivo) SIN recargar.
  await evalJs(`window.__pulsoEmit('session', {
    id: 201,
    msg: { type: 'control_request', request_id: 'req-beta-live', request: { tool_name: 'Bash', input: { command: 'pnpm deploy' } } }
  })`);

  await waitFor(`document.querySelector('.pulso-item[data-pulso-kind="permission"][data-pulso-session="201"]')`);

  const afterPerm = await evalJs(`(() => {
    const el = document.querySelector('.pulso-item[data-pulso-kind="permission"][data-pulso-session="201"]');
    return {
      project: el.dataset.pulsoProject,
      text: el.textContent.trim(),
      aria: el.getAttribute('aria-label'),
      badge: document.querySelector('.pulso-foot-text')?.textContent?.trim().split(' · ')[0],
    };
  })()`);
  assert.equal(afterPerm.project, '/repo/beta');
  assert.match(afterPerm.text, /Beta/);
  assert.match(afterPerm.text, /Permiso/);
  assert.equal(afterPerm.badge, '5 pendientes');

  // 5. Verificar estructura accesible ul > li > button (sin role="listitem" sobre el button) y navegación por teclado (Enter).
  const a11y = await evalJs(`(() => {
    const list = document.querySelector('section.pulso ul.pulso-list');
    const items = [...document.querySelectorAll('section.pulso button.pulso-item')];
    return {
      isUl: list?.tagName === 'UL',
      allInsideLi: items.every(b => b.parentElement?.tagName === 'LI'),
      noneOverridesRole: items.every(b => b.getAttribute('role') === null),
      allNativeButtons: items.every(b => b.tagName === 'BUTTON' && b.type === 'button'),
    };
  })()`);
  assert.equal(a11y.isUl, true, 'la lista de Pulso es un <ul> semántico');
  assert.equal(a11y.allInsideLi, true, 'cada botón vive dentro de un <li>');
  assert.equal(a11y.noneOverridesRole, true, 'ningún botón sustituye su rol accesible nativo');
  assert.equal(a11y.allNativeButtons, true, 'todos los elementos interactivos son botones nativos');

  // Enfocar el permiso de Beta y activarlo con Enter (teclado real via CDP Input.dispatchKeyEvent).
  await evalJs(`document.querySelector('.pulso-item[data-pulso-kind="permission"][data-pulso-session="201"]').focus()`);
  await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await cdp('Input.dispatchKeyEvent', { type: 'char', text: '\r', unmodifiedText: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await waitFor(`window.__pulsoIpcLog.some(([c, a]) => c === 'session_history' && Number(a.id) === 201)`);
  await waitFor(`document.querySelector('.srow.on .stitle')?.textContent?.trim() === 'Beta Despliegue'`);

  const navCheck = await evalJs(`(() => {
    const cmds = window.__pulsoIpcLog.map(([c]) => c);
    return {
      hasPermRespond: cmds.some(c => c.includes('respond') || c === 'session_send'),
      loadedBetaSessions: window.__pulsoIpcLog.some(([c, a]) => c === 'session_list' && a.project === '/repo/beta'),
      loadedBetaHistory: window.__pulsoIpcLog.some(([c, a]) => c === 'session_history' && Number(a.id) === 201),
      activeRowText: document.querySelector('.srow.on .stitle')?.textContent?.trim() ?? null,
      permStillVisible: Boolean(document.querySelector('.pulso-item[data-pulso-kind="permission"][data-pulso-session="201"]')),
    };
  })()`);
  assert.equal(navCheck.hasPermRespond, false, 'navegar nunca resuelve permisos ni envía mensajes');
  assert.equal(navCheck.loadedBetaSessions, true, 'cambió al proyecto dueño Beta');
  assert.equal(navCheck.loadedBetaHistory, true, 'abrió la sesión propietaria 201');
  assert.equal(navCheck.activeRowText, 'Beta Despliegue', 'la sesión 201 quedó seleccionada en el lateral');
  assert.equal(navCheck.permStillVisible, true, 'el permiso sigue pendiente tras navegar');

  // 5. Ancho reducido (200px, mínimo del lateral): sin desbordamiento horizontal en Pulso.
  const narrow = await evalJs(`(() => {
    const side = document.querySelector('aside.side');
    side.style.width = '200px';
    const pulso = side.querySelector('section.pulso');
    const items = [...pulso.querySelectorAll('.pulso-item')];
    return {
      sideWidth: Math.round(side.getBoundingClientRect().width),
      pulsoOverflow: pulso.scrollWidth > pulso.clientWidth + 1,
      anyItemOverflow: items.some(el => el.scrollWidth > el.clientWidth + 1),
      allButtons: items.every(el => el.tagName === 'BUTTON' && el.type === 'button'),
    };
  })()`);
  assert.equal(narrow.sideWidth, 200);
  assert.equal(narrow.pulsoOverflow, false, 'Pulso no desborda horizontalmente a 200px');
  assert.equal(narrow.anyItemOverflow, false, 'las filas de Pulso truncan limpiamente a 200px');
  assert.equal(narrow.allButtons, true, 'todos los elementos interactivos son botones nativos');

  console.log('pulsoBrowser ok');
} finally {
  try { ws.close(); } catch {}
  try { chrome.kill('SIGTERM'); } catch {}
  server.close();
  try { rmSync(userDataDir, { recursive: true, force: true }); } catch {}
}
