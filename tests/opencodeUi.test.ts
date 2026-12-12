import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createServer as createViteServer } from 'vite';
import solid from 'vite-plugin-solid';
import { EXECUTION_PROVIDERS } from '../src/providers.ts';

const { launch, probe } = await import('../src-tauri/src/browser/runtime.mjs');

function hasChromium(): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

test('OpenCode está registrado como ejecutor y no como director/PM', () => {
  const oc = EXECUTION_PROVIDERS.find((p) => p.value === 'opencode');
  assert.ok(oc, 'OpenCode debe existir en EXECUTION_PROVIDERS');
  assert.equal(oc.label, 'OpenCode');
  assert.equal(oc.projectManager, false);
});

const VIRTUAL_HTML = '/__opencode_ui_test__.html';
const VIRTUAL_ENTRY = '/__opencode_ui_test__.tsx';

const HARNESS_HTML = `<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>OpenCode SessionBar UI Test</title></head>
  <body>
    <div id="root"></div>
    <pre id="test-result">RUNNING</pre>
    <script type="module" src="${VIRTUAL_ENTRY}"></script>
  </body>
</html>`;

const HARNESS_TSX = `
import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const configFor = (model: string, effort: string) => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    currentValue: model,
    options: [
      { value: 'opencode/glm-5.3', name: 'GLM 5.3' },
      { value: 'opencode/hy4-flash-free', name: 'HY4 Flash Free' },
    ],
  },
  {
    id: 'effort',
    name: 'Reasoning',
    category: 'thought_level',
    currentValue: effort,
    options: model === 'opencode/hy4-flash-free'
      ? [{ value: 'none', name: 'none' }, { value: 'high', name: 'high' }, { value: 'default', name: 'default' }]
      : [{ value: 'low', name: 'low' }, { value: 'high', name: 'high' }, { value: 'max', name: 'max' }, { value: 'default', name: 'default' }],
  },
];

const ipcLog = {
  probes: [] as string[],
  creates: [] as { project: string; engine: string }[],
  setOptions: [] as { id: number; key: string; value: string }[],
  sends: 0,
  nextId: 100,
  sessionsByProject: {
    '/proj-a': [] as any[],
    '/proj-b': [] as any[],
  } as Record<string, any[]>,
  sessionState: {} as Record<number, { model: string; effort: string }>,
  probeUnknown: false,
  deferSetOption: null as Deferred<any> | null,
  deferNextSetOption: false,
  deferCreate: null as Deferred<void> | null,
  deferNextCreate: false,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'provider_probe': {
        ipcLog.probes.push(args.provider);
        if (args.provider === 'opencode') {
          return {
            id: 'opencode',
            connected: true,
            observedAt: Math.floor(Date.now() / 1000),
            message: 'Cuenta conectada mediante ACP',
            config: ipcLog.probeUnknown
              ? [{ id: 'model', name: 'Model', category: 'model', currentValue: '', options: [{ value: 'opencode/glm-5.3', name: 'GLM 5.3' }] }]
              : configFor('opencode/glm-5.3', 'default'),
            capabilities: { loadSession: true },
            quotaModel: null,
            quotaObservedAt: null,
          };
        }
        return { id: args.provider, connected: true, observedAt: 1, message: 'ok', config: null, capabilities: null, quotaModel: null, quotaObservedAt: null };
      }
      case 'provider_health':
        return [{
          id: 'opencode',
          connected: true,
          observedAt: Math.floor(Date.now() / 1000),
          message: 'Cuenta conectada mediante ACP',
          config: ipcLog.probeUnknown ? [] : configFor('opencode/glm-5.3', 'default'),
          capabilities: { loadSession: true },
          quotaModel: null,
          quotaObservedAt: null,
        }];
      case 'session_create': {
        ipcLog.creates.push({ project: args.project, engine: args.engine });
        if (ipcLog.deferNextCreate) {
          ipcLog.deferNextCreate = false;
          ipcLog.deferCreate = defer<void>();
          await ipcLog.deferCreate.promise;
        }
        const id = ++ipcLog.nextId;
        const created = { id, project: args.project, engine: args.engine, name: 'oc-' + id, title: 'OpenCode #' + id, providerSession: 'ses_' + id };
        ipcLog.sessionsByProject[args.project] = [...(ipcLog.sessionsByProject[args.project] ?? []), created];
        ipcLog.sessionState[id] = { model: 'opencode/glm-5.3', effort: 'default' };
        return { ...created, notice: null };
      }
      case 'session_list':
        return [...(ipcLog.sessionsByProject[args.project] ?? [])];
      case 'session_set_option': {
        ipcLog.setOptions.push({ id: args.id, key: args.key, value: args.value });
        if (ipcLog.deferNextSetOption) {
          ipcLog.deferNextSetOption = false;
          ipcLog.deferSetOption = defer<any>();
          return await ipcLog.deferSetOption.promise;
        }
        const cur = ipcLog.sessionState[args.id] ?? { model: 'opencode/glm-5.3', effort: 'default' };
        if (args.key === 'model') {
          if (!['opencode/glm-5.3', 'opencode/hy4-flash-free'].includes(args.value)) {
            throw new Error('esa opción no está disponible en este agente');
          }
          cur.model = args.value;
          cur.effort = 'default';
        } else if (args.key === 'effort') {
          const allowed = cur.model === 'opencode/hy4-flash-free' ? ['none', 'high', 'default'] : ['low', 'high', 'max', 'default'];
          if (!allowed.includes(args.value)) throw new Error('variante no disponible');
          cur.effort = args.value;
        }
        ipcLog.sessionState[args.id] = cur;
        return configFor(cur.model, cur.effort);
      }
      case 'session_get_permission_mode':
        return 'ask';
      case 'session_permission_mode':
        return args.mode;
      case 'git_status':
        return { branch: 'main', dirty: false, ahead: 0, behind: 0, files: [] };
      case 'task_flow':
      case 'tasks_flow':
        return { tasks: [], plans: [], runs: {} };
      case 'brain_search':
      case 'brain_inferences':
      case 'brain_memory_links':
      case 'list_dir':
      case 'local_services_list':
      case 'jev_decisions_list':
      case 'context_manifests_list':
      case 'design_list':
      case 'inbox_list':
        return [];
      case 'containers_list':
      case 'docker_list':
      case 'docker_containers_list':
        return { compose: [], linked: [], unlinked: [] };
      case 'engineering_snapshot':
        return { requirements: [], decisions: [] };
      case 'h3_supervision_snapshot':
        return null;
      case 'session_history':
        return [];
      case 'session_send':
        ipcLog.sends += 1;
        return null;
      default:
        return null;
    }
  },
};

function ok(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const resultEl = document.getElementById('test-result')!;
  try {
    localStorage.clear();
    const { appActions, appState } = await import('/src/app/store.ts');
    const cfg = await import('/src/next3/data/sessionConfig.ts');
    const { SessionBar } = await import('/src/next3/ui/SessionBar.tsx');

    await appActions.selectProject('/proj-a');

    const [activeSid, setActiveSid] = createSignal<string | null>(null);
    const fakeApp: any = {
      sessionId: () => activeSid(),
      session: () => (activeSid() ? { id: activeSid(), agent: appState.sessions[activeSid()!]?.engine ?? 'opencode' } : null),
      project: () => ({ id: appState.activeProject, path: appState.activeProject, branch: 'main' }),
    };

    const root = document.getElementById('root')!;
    render(() => <SessionBar app={fakeApp} />, root);
    await tick();

    // 1. Elegir OpenCode en SessionBar descubre catálogo y variantes reales sin consumir prompts.
    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    const ocBtn = [...root.querySelectorAll('.sb-engines button')].find((b) => b.textContent?.trim() === 'OpenCode') as HTMLButtonElement;
    ok(ocBtn, 'Botón OpenCode debe aparecer en el selector');
    ocBtn.click();
    await tick(60);

    ok(ipcLog.probes.includes('opencode'), 'Debe sondear OpenCode por ACP sin prompt');
    ok(ipcLog.sends === 0, 'El descubrimiento no debe enviar ningún prompt');
    const modelTexts = [...root.querySelectorAll('.sb-list button')].map((b) => b.textContent?.trim() ?? '');
    ok(modelTexts.some((t) => t.includes('GLM 5.3')), 'Debe listar GLM 5.3 del proveedor');
    ok(modelTexts.some((t) => t.includes('HY4 Flash Free')), 'Debe listar HY4 Flash Free del proveedor');
    ok(root.textContent?.includes('no admite adjuntos de imagen'), 'Debe indicar limitación de imágenes en OpenCode');

    // Variantes reales de GLM 5.3 (low/high/max/default), nunca EFFORTS completo (sin Medio ni Muy alto).
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    const glmEfforts = [...root.querySelectorAll('.sb-list button')].map((b) => b.textContent?.trim() ?? '');
    ok(glmEfforts.includes('Bajo') && glmEfforts.includes('Alto') && glmEfforts.includes('Máximo') && glmEfforts.includes('default'), 'Debe mostrar variantes reales de GLM 5.3: ' + JSON.stringify(glmEfforts));
    ok(!glmEfforts.includes('Medio') && !glmEfforts.includes('Muy alto'), 'No debe usar EFFORTS completo como catálogo de OpenCode: ' + JSON.stringify(glmEfforts));

    // 2. Cambiar a otro modelo antes de crear sesión no asume las variantes de GLM 5.3.
    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    const hy4Btn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.includes('HY4 Flash Free')) as HTMLButtonElement;
    hy4Btn.click();
    await tick();
    ok((root.querySelector('.sb-effort span') as HTMLElement).textContent === 'Desconocido', 'Esfuerzo de modelo sin variantes descubiertas debe mostrarse como Desconocido');
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    ok(root.querySelectorAll('.sb-list button').length === 0, 'No debe inventar variantes para un modelo no consultado');
    ok(root.textContent?.includes('Variantes desconocidas'), 'Debe explicar que las variantes son desconocidas');

    // 3. Crear sesión con GLM 5.3 + Máximo y comprobar prevención de doble creación concurrente.
    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    const glmBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.includes('GLM 5.3')) as HTMLButtonElement;
    glmBtn.click();
    await tick();
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    const maxBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.trim() === 'Máximo') as HTMLButtonElement;
    maxBtn.click();
    await tick();

    ipcLog.deferNextCreate = true;
    const p1 = cfg.createConfigured();
    const p2 = cfg.createConfigured();
    ok(await p2 === null, 'Segunda creación concurrente debe bloquearse sin doble envío');
    ipcLog.deferCreate!.resolve();
    const made = await p1;
    ok(made && made.ready === true, 'Creación configurada de OpenCode debe quedar lista');
    ok(ipcLog.creates.length === 1 && ipcLog.creates[0].engine === 'opencode', 'Solo una creación en engine=opencode');
    ok(ipcLog.setOptions.some((o) => o.id === Number(made!.sid) && o.key === 'model' && o.value === 'opencode/glm-5.3'), 'Debe fijar model en OpenCode');
    ok(ipcLog.setOptions.some((o) => o.id === Number(made!.sid) && o.key === 'effort' && o.value === 'max'), 'Debe fijar effort=max en OpenCode');

    // 4. Variante ausente al crear sesión bloquea ready (no envía silenciosamente).
    setActiveSid(null);
    await tick();
    cfg.setNextChoice({ engine: 'opencode', model: 'opencode/hy4-flash-free', effort: 'Máximo' });
    const badVariant = await cfg.createConfigured();
    ok(badVariant && badVariant.ready === false, 'Variante ausente (max en hy4) debe devolver ready=false');

    // 5. Modelo retirado en sesión existente: aviso explícito y corrección sin perder conversación.
    const retiredId = 777;
    const retiredSid = String(retiredId);
    ipcLog.sessionState[retiredId] = { model: 'opencode/glm-5.3', effort: 'default' };
    ipcLog.sessionsByProject['/proj-a'] = [
      ...ipcLog.sessionsByProject['/proj-a'],
      { id: retiredId, project: '/proj-a', engine: 'opencode', name: 'retirada', title: 'Conversación previa', providerSession: 'ses_777' },
    ];
    await appActions.selectProject('/proj-a');
    appActions.noteSessionModel(retiredSid, 'opencode/retirado-free');
    setActiveSid(retiredSid);
    await tick(40);

    ok((root.querySelector('.sb-model span') as HTMLElement).textContent?.includes('no disponible'), 'La barra debe marcar el modelo retirado como no disponible');
    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    ok(root.textContent?.includes('ya no está disponible'), 'El menú debe mostrar aviso explícito de modelo retirado');
    const fixBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.includes('HY4 Flash Free')) as HTMLButtonElement;
    fixBtn.click();
    await tick(50);

    ok(activeSid() === retiredSid, 'Corregir modelo retirado conserva la misma sesión');
    ok(appState.modelBySession[retiredSid] === 'opencode/hy4-flash-free', 'Modelo efectivo actualizado a HY4 Flash Free');
    ok(!cfg.isModelUnavailable(retiredSid, 'opencode'), 'El aviso de no disponible desaparece tras corregir');
    ok((root.querySelector('.sb-effort span') as HTMLElement).textContent === 'default', 'Esfuerzo efectivo sincronizado a default tras cambiar de modelo');

    // 6. Respuesta tardía A -> B -> A no sobrescribe la identidad ni el estado nuevo.
    ipcLog.deferNextSetOption = true;
    const slowPick = cfg.pickModel(retiredSid, 'opencode', 'opencode/glm-5.3');
    await tick(20);
    await appActions.selectProject('/proj-b');
    await tick(20);
    await appActions.selectProject('/proj-a');
    setActiveSid(retiredSid);
    await tick(20);
    // Nueva selección más reciente en A:
    await cfg.pickEffort(retiredSid, 'Alto');
    // Ahora llega la respuesta tardía del primer cambio de modelo:
    ipcLog.deferSetOption!.resolve(configFor('opencode/glm-5.3', 'low'));
    await slowPick;
    await tick(20);
    ok(appState.modelBySession[retiredSid] === 'opencode/hy4-flash-free', 'Respuesta tardía A/B/A no debe pisar el modelo vigente');
    ok(appState.effortBySession[retiredSid] === 'Alto', 'Respuesta tardía A/B/A no debe pisar el esfuerzo vigente');

    // 7. Si OpenCode no revela modelo o esfuerzo actual, la barra etiqueta Desconocido.
    setActiveSid(null);
    await tick(20);
    ipcLog.probeUnknown = true;
    cfg.setNextChoice({ engine: 'opencode', model: null, effort: '' });
    await cfg.loadModels(null, 'opencode', true);
    await tick(30);
    ok((root.querySelector('.sb-model span') as HTMLElement).textContent === 'Desconocido', 'Modelo no revelado debe mostrarse como Desconocido');
    ok((root.querySelector('.sb-effort span') as HTMLElement).textContent === 'Desconocido', 'Esfuerzo no revelado debe mostrarse como Desconocido');

    resultEl.textContent = 'PASS';
    await fetch('/__opencode_ui_report__', { method: 'POST', body: 'PASS' }).catch(() => {});
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    resultEl.textContent = msg;
    await fetch('/__opencode_ui_report__', { method: 'POST', body: msg }).catch(() => {});
  }
})();
`;

test('SessionBar.tsx real con OpenCode en Chromium: catálogo, variantes reales, creación, variante ausente, modelo retirado y A->B->A',
  { skip: !hasChromium(), timeout: 30_000 }, async () => {
    let report = 'NO_REPORT';
    let reportResolve!: (v: string) => void;
    const reportDone = new Promise<string>((r) => { reportResolve = r; });

    const server = await createViteServer({
      configFile: false,
      root: process.cwd(),
      cacheDir: path.join(os.tmpdir(), 'filigranas-vite-opencode-ui-' + process.pid),
      logLevel: 'silent',
      plugins: [
        solid(),
        {
          name: 'opencode-ui-mount-harness',
          configureServer(srv) {
            srv.middlewares.use((req, res, next) => {
              if (req.url === VIRTUAL_HTML) {
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(HARNESS_HTML);
                return;
              }
              if (req.url === '/__opencode_ui_report__' && req.method === 'POST') {
                let body = '';
                req.on('data', (chunk) => { body += chunk; });
                req.on('end', () => {
                  report = body;
                  reportResolve(body);
                  res.writeHead(200).end('ok');
                });
                return;
              }
              next();
            });
          },
          resolveId(id) {
            if (id === VIRTUAL_ENTRY) return VIRTUAL_ENTRY;
            return null;
          },
          load(id) {
            if (id === VIRTUAL_ENTRY) return HARNESS_TSX;
            return null;
          },
        },
      ],
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null },
    });

    await server.listen();
    const addr = server.httpServer?.address();
    assert.ok(addr && typeof addr === 'object');
    const origin = `http://127.0.0.1:${addr.port}`;
    const browser = await launch({ origins: [origin] });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + VIRTUAL_HTML } });
      const outcome = await Promise.race([
        reportDone,
        new Promise<string>((_, rej) => {
          timer = setTimeout(() => rej(new Error('Timeout esperando resultado de SessionBar.tsx (último: ' + report + ')')), 15_000);
          timer.unref?.();
        }),
      ]);
      assert.equal(outcome, 'PASS', outcome);
    } finally {
      clearTimeout(timer);
      await browser.close();
      await server.close();
    }
  });
