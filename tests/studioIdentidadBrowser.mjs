// Prueba de componente real (Studio / StudioView / ScreenSinUrl) en Chromium con IPC Tauri controlado
// y dos proyectos (/repo/alfa y /repo/beta) con múltiples artifacts.
// Verifica: cambio de artifact en mismo proyecto, A→B→A con borrador/región/viewport conservados por dueño,
// destino ausente y destino ajeno (cero inserciones), URL vacía/espacios sin demo y lista de versiones sin falsa aprobación.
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
  if (path === '/screen-a1.html' || path === '/screen-a2.html' || path === '/screen-b1.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body style="margin:0;padding:16px;font-family:sans-serif"><h1>${path}</h1></body></html>`);
    return;
  }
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
const baseUrl = `http://127.0.0.1:${port}`;
const url = `${baseUrl}/`;

const userDataDir = mkdtempSync(join(tmpdir(), 'filigranas-studio-chrome-'));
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
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 860, deviceScaleFactor: 1, mobile: false });

  const initScript = `(() => {
    const callbacks = new Map();
    let cbId = 1;
    const listeners = new Map();
    const ipcLog = [];
    const BASE = ${JSON.stringify(baseUrl)};

    const PROJECTS = [
      { path: '/repo/alfa', name: 'Alfa', group: null, pinned: false, archived: false, kind: 'git', color: null, order: 0 },
      { path: '/repo/beta', name: 'Beta', group: null, pinned: false, archived: false, kind: 'git', color: null, order: 1 },
    ];
    const SESSIONS = {
      '/repo/alfa': [
        { id: 101, project: '/repo/alfa', engine: 'claude', name: 'Alfa UI', title: 'Alfa UI', providerSession: 'p101', effort: null, worktree: null, branch: 'main', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: 'reposo' },
      ],
      '/repo/beta': [
        { id: 201, project: '/repo/beta', engine: 'claude', name: 'Beta Checkout', title: 'Beta Checkout', providerSession: 'p201', effort: null, worktree: null, branch: 'feat/beta', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: 'reposo' },
      ],
    };
    const SCREENS = {
      '/repo/alfa': [
        { id: 1, name: 'Login Alfa', url: BASE + '/screen-a1.html', constraints: '', revision: 3, approved: null },
        { id: 2, name: 'Panel Alfa', url: BASE + '/screen-a2.html', constraints: '', revision: 2, approved: 77 },
        { id: 3, name: 'Sin Vista Alfa', url: '', constraints: '', revision: 1, approved: null },
      ],
      '/repo/beta': [
        // Colisión deliberada de id: 1 con Alfa para probar identidad compuesta (proyecto + artifact).
        { id: 1, name: 'Checkout Beta', url: BASE + '/screen-b1.html', constraints: '', revision: 2, approved: null },
        { id: 2, name: 'Resumen Beta', url: '   ', constraints: '', revision: 0, approved: null },
      ],
    };

    // Modos controlables para probar destino ausente y destino ajeno (fallo de session_list al cambiar de proyecto).
    window.__studioCtrl = {
      betaSessionMode: 'normal', // 'normal' | 'empty' | 'fail'
      ipcLog,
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
        if (cmd === 'recent_sessions') return [];
        if (cmd === 'home_summary') return [];
        if (cmd === 'home_activity') return [];
        if (cmd === 'session_list') {
          if (args.project === '/repo/beta') {
            if (window.__studioCtrl.betaSessionMode === 'empty') return [];
            if (window.__studioCtrl.betaSessionMode === 'fail') throw new Error('session_list falló para Beta');
          }
          return SESSIONS[args.project] || [];
        }
        if (cmd === 'design_list') return SCREENS[args.project] || [];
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
        if (cmd === 'jev_decisions_list' || cmd === 'context_manifests_list' || cmd === 'inbox_list') return [];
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

  const waitFor = async (predicate, timeoutMs = 10000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await evalJs(`Boolean(${predicate})`);
      if (ok) return;
      await new Promise(r => setTimeout(r, 80));
    }
    const diag = await evalJs(`JSON.stringify({
      url: location.href,
      hasSide: !!document.querySelector('aside.side'),
      hasStudio: !!document.querySelector('.tool.studio'),
      studioHead: document.querySelector('.tool.studio .flow-name')?.textContent?.trim() ?? null,
      artCount: document.querySelectorAll('.tool.studio .art-list button').length,
      composerVal: document.querySelector('.composer textarea')?.value ?? null,
      briefVal: document.querySelector('.tool.studio .studio-brief textarea')?.value ?? null,
      btnDisabled: document.querySelector('.tool.studio .studio-brief button[type="submit"]')?.disabled ?? null,
      targetState: document.querySelector('.tool.studio [data-studio-target-state]')?.dataset.studioTargetState ?? 'ok',
      targetReason: document.querySelector('.tool.studio [data-studio-target-state]')?.textContent?.trim() ?? null,
      toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()),
    })`);
    throw new Error('Timeout esperando condición: ' + predicate + '\ndiag: ' + diag + '\nerrors: ' + JSON.stringify(pageErrors));
  };

  // Esperar a que cargue la app y abrir Alfa (sesión Alfa UI) + herramienta Studio.
  await waitFor(`document.querySelector('aside.side') && [...document.querySelectorAll('aside.side button')].some(b => b.textContent.includes('Alfa'))`);

  // Asegurar que estamos en el workspace de Alfa (no en Home) abriendo el proyecto Alfa o su sesión.
  await evalJs(`(() => {
    const btns = [...document.querySelectorAll('aside.side button')];
    const alfa = btns.find(b => b.textContent.trim().includes('Alfa UI')) || btns.find(b => b.textContent.trim().startsWith('Alfa'));
    if (alfa) alfa.click();
  })()`);
  await waitFor(`document.querySelector('button[aria-label="Herramientas"]')`);

  // Abrir panel de herramientas y seleccionar pestaña Studio.
  await evalJs(`document.querySelector('button[aria-label="Herramientas"]').click()`);
  await waitFor(`document.querySelector('button[role="tab"][aria-label="Studio"]')`);
  await evalJs(`document.querySelector('button[role="tab"][aria-label="Studio"]').click()`);
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Login Alfa')`);

  // 1. Verificar revisión actual sin historial inventado (Login Alfa: revision 3, approved null).
  const studioMetaA1 = await evalJs(`(() => {
    const listItems = [...document.querySelectorAll('.tool.studio .art-list button')].map(b => ({
      name: b.querySelector('b')?.textContent?.trim() ?? '',
      meta: b.querySelector('span:last-of-type')?.textContent?.trim() ?? '',
    }));
    const headings = [...document.querySelectorAll('.tool.studio .insp h4')].map(h => h.textContent?.trim() ?? '');
    const lis = [...document.querySelectorAll('.tool.studio .insp ul.rel li')].map(li => ({
      text: li.textContent.trim(),
      approval: li.dataset.versionApproval,
      dotClass: li.querySelector('.dot')?.className ?? '',
    }));
    return { listItems, headings, lis };
  })()`);
  assert.deepEqual(studioMetaA1.listItems, [
    { name: 'Login Alfa', meta: 'Pantalla · r3' },
    { name: 'Panel Alfa', meta: 'Pantalla aprobada · r2' },
    { name: 'Sin Vista Alfa', meta: 'Pantalla · r1' },
  ]);
  assert.ok(studioMetaA1.headings.includes('Revisión'), 'En modo real el bloque debe titularse Revisión');
  assert.ok(!studioMetaA1.headings.includes('Versiones'), 'En modo real no debe prometer historial de Versiones');
  const versionsA1 = studioMetaA1.lis;
  assert.equal(versionsA1.length, 1);
  assert.equal(versionsA1[0].text, 'r3 · actual · sin aprobación');
  assert.equal(versionsA1[0].approval, 'unapproved');
  assert.ok(!versionsA1[0].dotClass.includes('approved'), 'La última revisión no debe marcarse aprobada');
  assert.ok(!versionsA1[0].dotClass.includes('verified'), 'No debe marcarse verified sin respaldo');

  // 2. En Login Alfa: seleccionar viewport 390×844, acotar región por puntero y escribir borrador.
  await evalJs(`(() => {
    const vpBtn = [...document.querySelectorAll('.tool.studio .insp .seg-mini button')].find(b => b.textContent.trim() === '390×844');
    vpBtn.click();
    const box = document.querySelector('.tool.studio .compare');
    const r = box.getBoundingClientRect();
    box.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, buttons: 1, clientX: r.left + 20, clientY: r.top + 30 }));
    box.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, buttons: 1, clientX: r.left + 140, clientY: r.top + 110 }));
    box.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, buttons: 0, clientX: r.left + 140, clientY: r.top + 110 }));
    const ta = document.querySelector('.tool.studio .studio-brief textarea');
    ta.value = 'Ajustar botón en Login Alfa';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  const stateA1 = await evalJs(`({
    vpOn: document.querySelector('.tool.studio .insp .seg-mini button.on')?.textContent?.trim(),
    hasRegion: !!document.querySelector('.tool.studio .studio-region'),
    regionLabel: document.querySelector('.tool.studio .insp p.quiet')?.textContent?.trim(),
    brief: document.querySelector('.tool.studio .studio-brief textarea')?.value,
  })`);
  assert.equal(stateA1.vpOn, '390×844');
  assert.equal(stateA1.hasRegion, true);
  assert.match(stateA1.regionLabel, /Región 20,30 · 120×80/);
  assert.equal(stateA1.brief, 'Ajustar botón en Login Alfa');

  // 3. Cambio de artifact dentro del mismo proyecto: Login Alfa → Panel Alfa → Login Alfa.
  await evalJs(`[...document.querySelectorAll('.tool.studio .art-list button')].find(b => b.textContent.includes('Panel Alfa')).click()`);
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Panel Alfa')`);

  const stateA2 = await evalJs(`({
    vpOn: document.querySelector('.tool.studio .insp .seg-mini button.on')?.textContent?.trim(),
    hasRegion: !!document.querySelector('.tool.studio .studio-region'),
    brief: document.querySelector('.tool.studio .studio-brief textarea')?.value,
    versions: [...document.querySelectorAll('.tool.studio .insp ul.rel li')].map(li => ({
      text: li.textContent.trim(),
      approval: li.dataset.versionApproval,
      dotClass: li.querySelector('.dot')?.className ?? '',
    })),
  })`);
  assert.equal(stateA2.vpOn, '1440×900', 'Panel Alfa no debe heredar viewport de Login Alfa');
  assert.equal(stateA2.hasRegion, false, 'Panel Alfa no debe heredar región de Login Alfa');
  assert.equal(stateA2.brief, '', 'Panel Alfa no debe heredar borrador de Login Alfa');
  // Panel Alfa tiene approved: 77 (shot id, no revisión) → aprobación desconocida, nunca dot.approved ni r1 inventada.
  assert.equal(stateA2.versions.length, 1);
  assert.equal(stateA2.versions[0].text, 'r2 · actual · hay una captura aprobada; no consta su revisión');
  assert.equal(stateA2.versions[0].approval, 'unknown');
  assert.ok(!stateA2.versions[0].dotClass.includes('approved'));

  // Escribir borrador propio en Panel Alfa.
  await evalJs(`(() => {
    const ta = document.querySelector('.tool.studio .studio-brief textarea');
    ta.value = 'Revisar tabla en Panel Alfa';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  // 4. URL vacía en modo real (Sin Vista Alfa): ScreenSinUrl, cero iframe, cero demo Mock.
  await evalJs(`[...document.querySelectorAll('.tool.studio .art-list button')].find(b => b.textContent.includes('Sin Vista Alfa')).click()`);
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Sin Vista Alfa')`);

  const emptyUrlAlfa = await evalJs(`({
    text: document.querySelector('.tool.studio .art-stage')?.textContent?.trim(),
    hasIframe: !!document.querySelector('.tool.studio iframe.studio-frame'),
    hasMock: !!document.querySelector('.tool.studio .mock, .tool.studio .cmp-layer'),
  })`);
  assert.match(emptyUrlAlfa.text, /no tiene una URL registrada/i);
  assert.equal(emptyUrlAlfa.hasIframe, false, 'URL vacía no debe renderizar iframe');
  assert.equal(emptyUrlAlfa.hasMock, false, 'URL vacía en modo real no debe mostrar demo');

  // Volver a Login Alfa: su borrador, región y viewport siguen intactos.
  await evalJs(`[...document.querySelectorAll('.tool.studio .art-list button')].find(b => b.textContent.includes('Login Alfa')).click()`);
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Login Alfa')`);
  const restoredA1 = await evalJs(`({
    vpOn: document.querySelector('.tool.studio .insp .seg-mini button.on')?.textContent?.trim(),
    hasRegion: !!document.querySelector('.tool.studio .studio-region'),
    brief: document.querySelector('.tool.studio .studio-brief textarea')?.value,
  })`);
  assert.equal(restoredA1.vpOn, '390×844');
  assert.equal(restoredA1.hasRegion, true);
  assert.equal(restoredA1.brief, 'Ajustar botón en Login Alfa');

  // 5. Cambio de proyecto A → B (con id de artifact 1 colisionando con Alfa): sin mezcla de borrador ni región.
  const selectProject = async (name) => {
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('aside.side .proj-btn, aside.side button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(name)}));
      if (!btn) throw new Error('Proyecto no encontrado: ' + ${JSON.stringify(name)});
      btn.click();
    })()`);
  };

  await selectProject('Beta');
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Checkout Beta') || document.querySelector('button[aria-label="Herramientas"]')`);
  // Abrir Studio en Beta si no está abierto aún para ese proyecto.
  const betaHasStudio = await evalJs(`!!document.querySelector('.tool.studio')`);
  if (!betaHasStudio) {
    await evalJs(`document.querySelector('button[aria-label="Herramientas"]').click()`);
    await waitFor(`document.querySelector('button[role="tab"][aria-label="Studio"]')`);
    await evalJs(`document.querySelector('button[role="tab"][aria-label="Studio"]').click()`);
  }
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Checkout Beta')`);

  const stateB1 = await evalJs(`({
    vpOn: document.querySelector('.tool.studio .insp .seg-mini button.on')?.textContent?.trim(),
    hasRegion: !!document.querySelector('.tool.studio .studio-region'),
    brief: document.querySelector('.tool.studio .studio-brief textarea')?.value,
    composer: document.querySelector('.composer textarea')?.value ?? '',
  })`);
  assert.equal(stateB1.vpOn, '1440×900', 'Checkout Beta (id 1) no debe heredar viewport de Login Alfa (id 1)');
  assert.equal(stateB1.hasRegion, false, 'Checkout Beta no debe heredar región de Login Alfa');
  assert.equal(stateB1.brief, '', 'Checkout Beta no debe heredar borrador de Login Alfa');

  // URL sólo espacios en Beta (Resumen Beta): ScreenSinUrl sin iframe ni demo, y sin revisión registrada.
  await evalJs(`[...document.querySelectorAll('.tool.studio .art-list button')].find(b => b.textContent.includes('Resumen Beta')).click()`);
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Resumen Beta')`);
  const blankUrlBeta = await evalJs(`({
    text: document.querySelector('.tool.studio .art-stage')?.textContent?.trim(),
    hasIframe: !!document.querySelector('.tool.studio iframe.studio-frame'),
    hasMock: !!document.querySelector('.tool.studio .mock, .tool.studio .cmp-layer'),
    revisionFallback: document.querySelector('.tool.studio .insp ul.rel li')?.textContent?.trim() ?? '',
  })`);
  assert.match(blankUrlBeta.text, /no tiene una URL registrada/i);
  assert.equal(blankUrlBeta.hasIframe, false);
  assert.equal(blankUrlBeta.hasMock, false);
  assert.equal(blankUrlBeta.revisionFallback, 'Sin revisión registrada.');

  // Enviar brief desde Checkout Beta → llega sólo al compositor de Beta con referencia a Beta.
  await evalJs(`[...document.querySelectorAll('.tool.studio .art-list button')].find(b => b.textContent.includes('Checkout Beta')).click()`);
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Checkout Beta')`);
  await evalJs(`(() => {
    const ta = document.querySelector('.tool.studio .studio-brief textarea');
    ta.value = 'Ajustar total en Beta';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.tool.studio .studio-brief button[type="submit"]').click();
  })()`);
  await waitFor(`(document.querySelector('.composer textarea')?.value ?? '').includes('Ajustar total en Beta')`);
  const betaComposer = await evalJs(`document.querySelector('.composer textarea')?.value ?? ''`);
  assert.match(betaComposer, /\[Studio Beta · 1440×900 · Checkout Beta\]: Ajustar total en Beta/);

  // 6. Volver B → A: borrador, región y viewport de Login Alfa siguen intactos; compositor de Alfa vacío (sin nada de Beta).
  await selectProject('Alfa');
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Login Alfa')`);
  const afterABA = await evalJs(`({
    vpOn: document.querySelector('.tool.studio .insp .seg-mini button.on')?.textContent?.trim(),
    hasRegion: !!document.querySelector('.tool.studio .studio-region'),
    brief: document.querySelector('.tool.studio .studio-brief textarea')?.value,
    composer: document.querySelector('.composer textarea')?.value ?? '',
  })`);
  assert.equal(afterABA.vpOn, '390×844');
  assert.equal(afterABA.hasRegion, true);
  assert.equal(afterABA.brief, 'Ajustar botón en Login Alfa');
  assert.equal(afterABA.composer, '', 'El brief de Beta no debe cruzar al compositor de Alfa');

  // 7. Destino ausente: Beta sin sesiones (session_list → []). Cero inserciones y borrador conservado.
  await evalJs(`window.__studioCtrl.betaSessionMode = 'empty'`);
  await selectProject('Beta');
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Checkout Beta')`);
  await waitFor(`document.querySelector('.tool.studio [data-studio-target-state="missing"]')`);

  await evalJs(`(() => {
    const ta = document.querySelector('.tool.studio .studio-brief textarea');
    ta.value = 'Brief sin destino en Beta';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.tool.studio .studio-brief button[type="submit"]').click();
  })()`);
  await new Promise(r => setTimeout(r, 120));

  const missingCheck = await evalJs(`({
    targetState: document.querySelector('.tool.studio [data-studio-target-state]')?.dataset.studioTargetState,
    targetReason: document.querySelector('.tool.studio [data-studio-target-state]')?.textContent?.trim(),
    briefPreserved: document.querySelector('.tool.studio .studio-brief textarea')?.value,
  })`);
  assert.equal(missingCheck.targetState, 'missing');
  assert.match(missingCheck.targetReason, /conversación/i);
  assert.equal(missingCheck.briefPreserved, 'Brief sin destino en Beta', 'Sin sesión destino el borrador debe conservarse');

  // 8. Destino ajeno: abrir sesión Alfa UI en Alfa (chatLayout → sesión 101 de Alfa), luego cambiar a Beta con fallo de session_list
  //    (chatLayout conserva sesión 101 de Alfa mientras Studio carga Beta). Cero inserción en Alfa y borrador conservado.
  await selectProject('Alfa');
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Login Alfa')`);
  await evalJs(`(() => {
    const s = [...document.querySelectorAll('aside.side button')].find(b => b.textContent.trim().includes('Alfa UI'));
    if (!s) throw new Error('Sesión Alfa UI no encontrada');
    s.click();
  })()`);
  await new Promise(r => setTimeout(r, 120));
  await evalJs(`window.__studioCtrl.betaSessionMode = 'fail'`);
  await selectProject('Beta');
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Checkout Beta')`);
  await waitFor(`document.querySelector('.tool.studio [data-studio-target-state="foreign"]')`);

  await evalJs(`(() => {
    const ta = document.querySelector('.tool.studio .studio-brief textarea');
    ta.value = 'Brief bloqueado por sesión ajena';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.tool.studio .studio-brief button[type="submit"]').click();
  })()`);
  await new Promise(r => setTimeout(r, 120));

  const foreignCheck = await evalJs(`({
    targetState: document.querySelector('.tool.studio [data-studio-target-state]')?.dataset.studioTargetState,
    targetReason: document.querySelector('.tool.studio [data-studio-target-state]')?.textContent?.trim(),
    briefPreserved: document.querySelector('.tool.studio .studio-brief textarea')?.value,
  })`);
  assert.equal(foreignCheck.targetState, 'foreign');
  assert.match(foreignCheck.targetReason, /otro proyecto/i);
  assert.equal(foreignCheck.briefPreserved, 'Brief bloqueado por sesión ajena', 'Con sesión ajena el borrador debe conservarse');

  // 9. Volver a Alfa: comprobar que el compositor de Alfa NO recibió nada de Beta, y enviar el brief conservado de Login Alfa.
  await evalJs(`window.__studioCtrl.betaSessionMode = 'normal'`);
  await selectProject('Alfa');
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Login Alfa')`);
  const alfaBeforeSend = await evalJs(`document.querySelector('.composer textarea')?.value ?? ''`);
  assert.equal(alfaBeforeSend, '', 'El intento con sesión ajena en Beta no debe insertar nada en Alfa');

  await evalJs(`document.querySelector('.tool.studio .studio-brief button[type="submit"]').click()`);
  await waitFor(`(document.querySelector('.composer textarea')?.value ?? '').includes('Ajustar botón en Login Alfa')`);
  const alfaAfterSend = await evalJs(`({
    composer: document.querySelector('.composer textarea')?.value ?? '',
    briefCleared: document.querySelector('.tool.studio .studio-brief textarea')?.value ?? '',
    hasRegion: !!document.querySelector('.tool.studio .studio-region'),
  })`);
  assert.match(alfaAfterSend.composer, /\[Studio Alfa · 390×844 · Login Alfa · región 20,30 120×80\]: Ajustar botón en Login Alfa/);
  assert.equal(alfaAfterSend.briefCleared, '');
  assert.equal(alfaAfterSend.hasRegion, false);

  // Panel Alfa sigue conservando su propio borrador sin verse afectado por el envío de Login Alfa.
  await evalJs(`[...document.querySelectorAll('.tool.studio .art-list button')].find(b => b.textContent.includes('Panel Alfa')).click()`);
  await waitFor(`document.querySelector('.tool.studio .flow-name')?.textContent?.includes('Panel Alfa')`);
  const panelBrief = await evalJs(`document.querySelector('.tool.studio .studio-brief textarea')?.value ?? ''`);
  assert.equal(panelBrief, 'Revisar tabla en Panel Alfa');

  assert.deepEqual(pageErrors, [], 'No debe haber errores de runtime en consola');
  console.log('OK studioIdentidadBrowser: todos los escenarios verificados en Chromium real');
} finally {
  try { ws.close(); } catch {}
  try { chrome.kill('SIGTERM'); } catch {}
  server.close();
  try { rmSync(userDataDir, { recursive: true, force: true }); } catch {}
}
