import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aceptarTarea, reintentarTarea, motivoAceptar, motivoReintentar, type AccionesDeps } from '../src/next3/data/taskActions.ts';
import { formatMountDiagnostics, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const task = (patch: any = {}): any => ({ id: 7, phase: 'verifying', verification: 'revisada', tests: 'passed', waitingFor: [], sessions: [{ id: 42 }], ...patch });
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
const dependencies = (patch: Partial<AccionesDeps> = {}): AccionesDeps => ({
  save: async () => ({ ok: true, data: 7 }), enqueue: async () => ({ ok: true, data: 8 }),
  runs: async () => ({ ok: true, data: [{ id: 1, sessionId: 42, prompt: 'encargo' } as any] }),
  refresh: async () => {}, notify: () => {}, ...patch,
});

for (const action of ['aceptar', 'reintentar'] as const) {
  test(`V41 ${action}: excluye dobles envíos por proyecto/tarea y libera la guardia`, async () => {
    const gate = deferred(); let calls = 0;
    const send = async () => { calls++; await gate.promise; return { ok: true as const, data: 7 }; };
    const d = dependencies({ save: send, enqueue: send });
    const run = action === 'aceptar' ? aceptarTarea : reintentarTarea;
    const t = task({ phase: action === 'aceptar' ? 'verifying' : 'failed' });
    const first = run(d, '/a', t), duplicate = run(d, '/a', t), other = run(d, '/b', t);
    await Promise.resolve();
    gate.resolve();
    assert.deepEqual(await Promise.all([first, duplicate, other]), [true, false, true]);
    assert.equal(calls, 2);
    assert.equal(await run(d, '/a', t), true);
    assert.equal(calls, 3);
  });
  test(`V41 ${action}: excepciones no escapan y no anuncian éxito`, async () => {
    const notices: string[] = [];
    const fail = async (): Promise<never> => { throw new Error('sin conexión'); };
    const d = dependencies({ save: fail, runs: fail, notify: (m, kind) => notices.push(kind + ':' + m) });
    const run = action === 'aceptar' ? aceptarTarea : reintentarTarea;
    const t = task({ phase: action === 'aceptar' ? 'verifying' : 'failed' });
    assert.equal(await run(d, '/a', t), false);
    assert.match(notices.join(), /error:.*sin conexión/);
    assert.equal(await run(dependencies(), '/a', t), true);
  });
  test(`V41 ${action}: confirmación persiste si falla el refresco`, async () => {
    const notices: string[] = [];
    const d = dependencies({ refresh: async () => { throw new Error('vista sin conexión'); }, notify: (m, kind) => notices.push(kind + ':' + m) });
    const run = action === 'aceptar' ? aceptarTarea : reintentarTarea;
    assert.equal(await run(d, '/a', task({ phase: action === 'aceptar' ? 'verifying' : 'failed' })), true);
    assert.match(notices.join(), /error:.*actualizar la vista.*vista sin conexión/);
  });
}
test('V41 motivos: evidencia, dependencias, fase y sesiones conservan las invariantes', () => {
  for (const patch of [{ phase: 'done' }, { verification: ' ' }, { tests: 'failed' }, { waitingFor: [9] }]) assert.ok(motivoAceptar(task(patch)));
  assert.equal(motivoAceptar(task({ tests: 'not_applicable' })), null);
  for (const phase of ['failed', 'interrupted', 'paused_quota']) assert.equal(motivoReintentar(task({ phase })), null);
  assert.ok(motivoReintentar(task({ phase: 'failed', sessions: [] })));
});

const SETUP = `
const state = {
  projects: [
    { projectId: 'p-alfa', name: 'Alfa', path: '/repo/alfa', folder: 'alfa', groupId: null, archived: false },
    { projectId: 'p-beta', name: 'Beta', path: '/repo/beta', folder: 'beta', groupId: null, archived: false },
  ],
  sessionsByProject: {
    '/repo/alfa': [
      { id: 101, project: '/repo/alfa', engine: 'claude', name: 'Alfa API', title: 'Alfa API', providerSession: 'p101', effort: null, worktree: null, branch: 'main', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: 'trabajando' },
    ],
    '/repo/beta': [
      { id: 201, project: '/repo/beta', engine: 'codex', name: 'Beta UI', title: 'Beta UI', providerSession: 'p201', effort: null, worktree: null, branch: 'feat/beta', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: null },
    ],
  } as Record<string, any[]>,
  jevMode: 'off' as 'off' | 'sombra' | 'on',
  t1Frozen: false,
  pins: [
    { pin_id: 'pin-1', project: '/repo/alfa', scope_kind: 'project', target_kind: 'provider', value: 'claude', reason: 'Fijación de prueba', created_at: 1 },
  ],
  ipcLog: [] as { cmd: string; args: any }[],
};

let cbId = 1;
const callbacks = new Map<number, Function>();
(window as any).isTauri = true;
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener: () => {},
};
(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  convertFileSrc: (p: string) => p,
  transformCallback: (fn: Function) => {
    const id = ++cbId;
    callbacks.set(id, fn);
    return id;
  },
  invoke: async (cmd: string, args: any = {}) => {
    state.ipcLog.push({ cmd, args });
    switch (cmd) {
      case 'plugin:event|listen':
        return ++cbId;
      case 'plugin:event|unlisten':
        return null;
      case 'get_workspace':
        return { root: '/repo', groups: [], projects: state.projects.map(p => ({ ...p })) };
      case 'set_archived': {
        const target = state.projects.find(p => p.path === args.path);
        if (target) target.archived = Boolean(args.archived);
        return { root: '/repo', groups: [], projects: state.projects.map(p => ({ ...p })) };
      }
      case 'session_list':
        return (state.sessionsByProject[args.project] ?? []).map(s => ({ ...s }));
      case 'session_history':
        return [];
      case 'session_permission_mode_get':
        return 'ask';
      case 'home_summary':
        return [];
      case 'recent_sessions':
        return [
          { project: '/repo/alfa', sessionId: 101, isPm: false, name: 'Alfa API', engine: 'claude', closed: false, paused: false, running: true, lastOutcome: null, lastActiveMs: Date.now() },
          { project: '/repo/beta', sessionId: 201, isPm: false, name: 'Beta UI', engine: 'codex', closed: false, paused: false, running: false, lastOutcome: null, lastActiveMs: Date.now() - 1000 },
        ];
      case 'home_activity':
        return [];
      case 'system_metrics':
        return { cpuPercent: 12, memUsedMb: 512, memTotalMb: 16384 };
      case 'provider_health':
        return [
          { id: 'claude', connected: true, message: 'OK', quotaModel: 'claude-sonnet' },
          { id: 'codex', connected: true, message: 'OK', quotaModel: 'gpt-5' },
        ];
      case 'jev_status':
        return { supported: true, hasKey: false, settings: { mode: 'local', policy: 'balanced', lightModel: null, timeoutSecs: 4, consent: false, model: null }, codexModels: [], usage: null };
      case 'jev_orquestacion_estado':
        return { modo: state.jevMode, t1_congelado: state.t1Frozen, exploracion_autorizada: false };
      case 'jev_orquestacion_fijar':
        state.jevMode = args.modo;
        return null;
      case 'jev_aprendizaje_congelar':
        state.t1Frozen = Boolean(args.congelar);
        return null;
      case 'jev_fijaciones_listar':
        return state.pins.map(p => ({ ...p }));
      case 'jev_fijacion_levantar':
        state.pins = state.pins.filter(p => p.pin_id !== args.pinId);
        return true;
      case 'jev_decisions_list':
        return [{ id: 1, project: args.project, decisionKind: 'route', reason: 'Política local aplicada', tier: 'T0', mode: state.jevMode, choiceJson: '{}', costTokens: 0, costMs: 3, createdAt: Date.now() }];
      case 'context_manifests_list':
        return [];
      case 'h3_supervision_snapshot':
        return { sandbox: { available: true, version: 'sbx 0.1' }, jevAutonomyMode: state.jevMode };
      case 'automation_status':
        return { globalPaused: false, rules: [], activeRuns: [], roots: [] };
      case 'automation_pause_global':
        return { globalPaused: Boolean(args.paused), rules: [], activeRuns: [], roots: [] };
      case 'integrations_status':
      case 'integrations_actions':
      case 'h3_encargos_list':
      case 'control_approvals_list':
      case 'control_actions_list':
      case 'control_connections_list':
      case 'git_log':
      case 'list_dir':
      case 'services_list':
      case 'design_list':
      case 'inbox_list':
      case 'brain_search':
      case 'brain_inferences':
      case 'brain_links':
      case 'brain_memory_links':
      case 'coolify_links_list':
        return [];
      case 'git_status':
        return { branch: 'main', ahead: 0, behind: 0, changes: [] };
      case 'task_flow':
        return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'sandbox_diagnostics':
        return { available: true, version: 'sbx 0.1' };
      case 'remote_status':
        return { enabled: false, pairedDevices: [] };
      case 'brain_canvas_get':
        return null;
      default:
        return null;
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const transientImport = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;
async function retryImport(load: () => Promise<any>): Promise<any> {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await load(); }
    catch (e) {
      last = e;
      if (!transientImport.test(String(e))) throw e;
      await wait(300 * (attempt + 1));
    }
  }
  throw last;
}
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(25);
  }
  throw new Error('Timeout: ' + msg);
}

const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = async (outcome: string) => {
  if (typeof (window as any).__brainReport === 'function') {
    await (window as any).__brainReport(outcome);
    return;
  }
  await fetch('/__brain_ui_report__', { method: 'POST', body: outcome }).catch(() => {});
};

`;

const cases: Record<string, string> = {
  'Palette: Escape autónomo, foco, lista vacía y aislamiento': `
    const { Palette } = await retryImport(() => import('/src/next3/views/Palette.tsx'));
    const { Show } = await retryImport(() => import('solid-js'));
    const trigger = document.createElement('button'); document.body.append(trigger); trigger.focus();
    app.setW('sessions', [{ id: 'foreign', projectId: '/repo/beta', title: 'Sesión Beta', state: 'idle' }, { id: 'archived', projectId: '/repo/alfa', title: 'Sesión archivada', archived: 'archivada', state: 'idle' }] as any);
    app.setW('notes', [{ id: 'n-beta', projectId: '/repo/beta', title: 'Nota secreta Beta' }] as any);
    app.setPalette(true);
    const stop = render(() => <Show when={app.palette()}><Palette app={app} /></Show>, root);
    const input = root.querySelector('input')!;
    assert(document.activeElement === input, 'La paleta toma foco');
    assert(!root.textContent.includes('Sesión Beta') && !root.textContent.includes('Sesión archivada'), 'Solo sesiones activas del proyecto actual');
    input.value = 'Nota secreta Beta'; input.dispatchEvent(new Event('input', { bubbles: true }));
    assert(root.textContent.includes('Nada coincide'), 'No filtra notas de Beta');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    app.setW('notes', [{ id: 'n-a', projectId: '/repo/alfa', title: 'Nota secreta Beta' }] as any);
    assert(!!root.querySelector('li.on'), 'Una lista que reaparece conserva selección válida tras ArrowDown en vacío');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!app.palette(), 'Escape cierra Palette sin Desk');
    assert(document.activeElement === trigger, 'Restaura foco previo');
    app.setW('sessions', [{ id: '101', projectId: '/repo/alfa', title: 'Sesión propia', state: 'idle' }] as any);
    let opened = '';
    app.openSession = async (id, owner) => { opened = id + ':' + owner; };
    app.setPalette(true);
    const again = root.querySelector('input'); again.value = 'Sesión propia'; again.dispatchEvent(new Event('input', { bubbles: true }));
    again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert(opened === '101:/repo/alfa' && !app.palette(), 'Enter abre la sesión con su dueño explícito'); stop();
  `,
  'foco y atajos: ocultos, inert, tabindex, diálogos anidados y Monaco/xterm': `
    const { getFocusableElements, installFocusTrap } = await retryImport(() => import('/src/ui/components/A11yFocusTrap.ts'));
    const { foreignDialogOwnsKeys } = await retryImport(() => import('/src/shortcutScope.ts'));
    root.innerHTML = '<button id="prior">previo</button><div id="outer" role="dialog"><button id="first">primero</button><a href="#" tabindex="-1">no tab</a><fieldset disabled><button>disabled ancestor</button></fieldset><div hidden><button>hidden</button></div><div inert><button>inert</button></div><div style="display:none"><button>css</button></div><div id="inner" role="dialog"><button id="last">último</button></div></div>';
    const outer = root.querySelector('#outer')!, inner = root.querySelector('#inner')!, prior = root.querySelector('#prior')!;
    assert(getFocusableElements(outer).map(e => e.id).join() === 'first,last', 'Excluye tab negativo y ancestros ocultos/deshabilitados');
    prior.focus(); let outerEsc = 0, innerEsc = 0;
    const closeOuter = installFocusTrap(outer, () => outerEsc++), closeInner = installFocusTrap(inner, () => innerEsc++);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    inner.querySelector('button').dispatchEvent(tab);
    assert(tab.defaultPrevented && document.activeElement.id === 'last', 'Tab queda dentro del diálogo superior');
    inner.querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert(innerEsc === 1 && outerEsc === 0, 'Escape pertenece solo al diálogo superior');
    closeInner(); assert(document.activeElement.id === 'first', 'Foco vuelve al diálogo padre'); closeOuter();
    assert(document.activeElement === prior, 'Foco vuelve al disparador');
    closeOuter(); assert(document.activeElement === prior, 'Limpieza idempotente');
    const empty = document.createElement('div'); root.append(empty); const closeEmpty = installFocusTrap(empty);
    const emptyTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); empty.dispatchEvent(emptyTab);
    assert(emptyTab.defaultPrevented && document.activeElement === empty, 'Un diálogo sin controles mantiene el foco'); closeEmpty();
    root.innerHTML = '<div class="ws-cell"><div id="owner"></div></div><div class="monaco-editor"><textarea id="code"></textarea></div><div class="xterm"><textarea id="term"></textarea></div><div hidden aria-modal="true"></div>';
    const owner = root.querySelector('#owner');
    assert(!foreignDialogOwnsKeys(document.body, owner), 'Un modal oculto no bloquea');
    for (const id of ['code', 'term']) assert(foreignDialogOwnsKeys(root.querySelector('#' + id), owner), 'El editor ajeno captura sus teclas: ' + id);
  `,
  'Desk: Bell por teclado/clic exterior, Focus y limpieza del divisor': `
    const { Desk } = await retryImport(() => import('/src/next3/views/Desk.tsx'));
    document.documentElement.classList.add('calm');
    app.setSideOpen(false); app.openTool('archivos');
    app.setW('sessions', sessions => [...sessions, { id: '201', projectId: '/repo/beta', title: 'Error de Beta', state: 'error', agent: 'codex' } as any]);
    const stop = render(() => <Desk app={app} />, root); await wait(100);
    const nativeAdd = window.addEventListener, nativeRemove = window.removeEventListener;
    const active = new Map();
    const dragCount = () => [...active.values()].reduce((n, listeners) => n + listeners.size, 0);
    const dragEvents = ['pointermove', 'pointerup', 'pointercancel', 'blur'];
    window.addEventListener = function(type, listener, options) { if (dragEvents.includes(type)) { if (!active.has(type)) active.set(type, new Set()); active.get(type).add(listener); } return nativeAdd.call(this, type, listener, options); };
    window.removeEventListener = function(type, listener, options) { active.get(type)?.delete(listener); return nativeRemove.call(this, type, listener, options); };
    const pill = root.querySelector('.attn-pill')!;
    pill.click(); assert(!!root.querySelector('.attn-list'), 'Abre Bell');
    pill.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!root.querySelector('.attn-list'), 'Escape cierra Bell');
    assert(app.tool() === 'archivos', 'Escape de Bell no cierra herramienta');
    pill.click(); document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    assert(!root.querySelector('.attn-list'), 'Clic exterior cierra Bell');
    app.setFocus(true);
    const modal = document.createElement('div'); modal.setAttribute('aria-modal', 'true'); modal.innerHTML = '<button>diálogo ajeno</button>'; document.body.append(modal);
    modal.querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(app.focus(), 'Escape de diálogo ajeno conserva Focus'); modal.remove();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    assert(!app.focus() && app.tool() === 'archivos', 'Escape restaura la herramienta después de Focus');
    const gutter = () => root.querySelector('.tool-gutter')!;
    gutter().dispatchEvent(new PointerEvent('pointerdown', { clientX: 400, bubbles: true }));
    window.dispatchEvent(new Event('blur'));
    assert(!root.querySelector('.tool-resizing'), 'Blur termina arrastre');
    assert(dragCount() === 0, 'Blur retira todos los listeners de arrastre');
    gutter().dispatchEvent(new PointerEvent('pointerdown', { clientX: 400, bubbles: true }));
    const width = localStorage.getItem('filigranas.next3.toolSplit.v1'); stop();
    assert(dragCount() === 0, 'Desmontaje retira todos los listeners de arrastre');
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 600 })); window.dispatchEvent(new PointerEvent('pointerup'));
    assert(localStorage.getItem('filigranas.next3.toolSplit.v1') === width, 'Desmontar no deja escritura de ancho tardía');
    window.addEventListener = nativeAdd; window.removeEventListener = nativeRemove;
  `,
  'Desk Bell: contador reactivo y navegación al proyecto dueño': `
    const { Desk } = await retryImport(() => import('/src/next3/views/Desk.tsx'));
    app.setSideOpen(false);
    const stop = render(() => <Desk app={app} />, root);
    assert(!root.querySelector('.attn-pill'), 'Sin nada pendiente no hay aviso');
    app.setW('sessions', sessions => [...sessions, { id: '201', projectId: '/repo/beta', title: 'Error de Beta', state: 'error', agent: 'codex' } as any]);
    assert(root.querySelector('.attn-pill').textContent.includes('1 te espera'), 'Cuenta el aviso real de Beta');
    root.querySelector('.attn-pill').click();
    root.querySelector('.attn-list li[role="button"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => app.projectId() === '/repo/beta' && app.sessionId() === '201', 'Aviso navega a Beta/201');
    assert(state.ipcLog.some(x => x.cmd === 'session_list' && x.args.project === '/repo/beta'), 'Carga sesiones del dueño Beta');
    stop();
  `,
  'projects: guardia concurrente, cancelación y errores de IPC': `
    const { elegirRaizProyectos, clonarProyecto } = await retryImport(() => import('/src/next3/data/projects.ts'));
    const original = window.__TAURI_INTERNALS__.invoke;
    let releases = [], calls = 0;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'plugin:dialog|open') { calls++; return await new Promise(r => releases.push(r)); }
      return original(cmd, args);
    };
    const first = elegirRaizProyectos(), duplicate = elegirRaizProyectos(); await wait(10); releases.forEach(r => r(null));
    assert((await Promise.all([first, duplicate])).every(v => v === false) && calls === 1, 'Un único diálogo concurrente y cancelar devuelve false');
    calls = 0; let clones = [];
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'project_clone') { calls++; return await new Promise(r => clones.push(r)); }
      return original(cmd, args);
    };
    const clone = clonarProyecto(' repo '), twice = clonarProyecto('repo'); await wait(10);
    clones.forEach(r => r({ root: '/repo', groups: [], projects: state.projects }));
    assert((await Promise.all([clone, twice])).join() === 'true,false' && calls === 1, 'Clona una sola vez');
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => { if (cmd === 'project_clone' || cmd === 'set_root') throw new Error('denegado'); if (cmd === 'plugin:dialog|open') return '/bad'; return original(cmd, args); };
    assert(!await clonarProyecto('repo') && !await elegirRaizProyectos(), 'No anuncia éxito ante rechazo');
    assert(!await clonarProyecto('  '), 'Dirección vacía no clona');
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => { if (cmd === 'project_clone' || cmd === 'set_root') return null; if (cmd === 'plugin:dialog|open') return '/bad'; return original(cmd, args); };
    assert(!await clonarProyecto('repo') && !await elegirRaizProyectos(), 'Respuesta nula no confirma la operación');
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => { if (cmd === 'set_root') return { root: '/repo', groups: [], projects: state.projects }; if (cmd === 'plugin:dialog|open') return '/alias/../repo'; return original(cmd, args); };
    assert(await elegirRaizProyectos(), 'Acepta la ruta canónica devuelta por el núcleo');
    window.__TAURI_INTERNALS__.invoke = original;
  `,
  'Simple: Terminal veraz y Archivos con carga, error y A→B→A': `
    const { Terminal } = await retryImport(() => import('/src/next3/views/Simple.tsx'));
    const { Archivos } = await retryImport(() => import('/src/next3/views/Archivos.tsx'));
    let stop = render(() => <Terminal app={app} />, root);
    assert(!root.textContent.includes('42 pruebas') && !root.textContent.includes('ahead 3') && !root.querySelector('form'), 'Terminal real no fabrica resultados ni acepta comandos demo');
    assert(root.textContent.includes('Alfa'), 'Terminal identifica Alfa');
    await app.openSession('201', '/repo/beta'); assert(root.textContent.includes('Beta') && !root.textContent.includes('Alfa'), 'Terminal cambia a Beta sin reciclar contenido');
    await app.openSession('101', '/repo/alfa'); assert(root.textContent.includes('Alfa'), 'Terminal vuelve a Alfa'); stop();
    const original = window.__TAURI_INTERNALS__.invoke;
    let release;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'list_dir' && args.path === '/repo/alfa/dir') return await new Promise(r => release = r);
      if (cmd === 'list_dir' && args.path === '/repo/alfa') return [{ path: '/repo/alfa/dir', name: 'dir', dir: true }];
      return original(cmd, args);
    };
    await appActions.selectProject('/repo/alfa');
    stop = render(() => <Archivos app={app} />, root);
    root.querySelector('li button').click(); await wait(20);
    assert(root.textContent.includes('Cargando'), 'Carga de carpeta visible');
    await appActions.selectProject('/repo/beta'); await appActions.selectProject('/repo/alfa');
    release([{ path: '/repo/alfa/dir/stale', name: 'stale', dir: false }]); await wait(20);
    assert(!root.textContent.includes('stale'), 'Respuesta de A anterior no contamina vuelta a A');
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => { if (cmd === 'list_dir' && args.path === '/repo/alfa/dir') throw new Error('sin acceso'); return original(cmd, args); };
    root.querySelector('li button').click(); await wait(30);
    assert(root.querySelector('li[role="alert"] [data-n]')?.dataset.n.includes('sin acceso'), 'Error de carpeta visible y no convertido en vacío');
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => { if (cmd === 'list_dir' && args.path === '/repo/alfa/dir') return [{ path: '/repo/alfa/dir/fresh', name: 'fresh', dir: false }]; return original(cmd, args); };
    root.querySelector('li[role="alert"] button').click(); await wait(30);
    assert(root.textContent.includes('fresh') && !root.querySelector('li[role="alert"]'), 'Reintento de carpeta recupera contenido real');
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => { if (cmd === 'list_dir' && args.path === '/repo/beta') throw new Error('raíz sin acceso'); return original(cmd, args); };
    await appActions.selectProject('/repo/beta');
    assert(root.textContent.includes('No se pudieron cargar los archivos') && !root.textContent.includes('fresh'), 'Error de raíz de Beta visible y sin archivos de Alfa');
    stop(); window.__TAURI_INTERNALS__.invoke = original;
  `,
};

for (const [name, scenario] of Object.entries(cases)) {
  test('Chromium V41 ' + name, { timeout: 90_000 }, async () => {
    const entrySource = SETUP + `
      (async () => { try {
        const [{ render }, { appActions }, { RealBackend }, { createApp }] = await Promise.all([
          retryImport(() => import('solid-js/web')), retryImport(() => import('/src/app/store.ts')), retryImport(() => import('/src/next3/data/real.ts')), retryImport(() => import('/src/next3/store.ts')),
        ]);
        await appActions.loadWorkspace();
        const app = createApp(new RealBackend()); await app.boot(); await app.openSession('101', '/repo/alfa');
        const root = document.getElementById('root')!;
        ${scenario}
        await sendReport('PASS');
      } catch (e) { await sendReport('FAIL: ' + (e.stack || e)); } })();`;
    const result = await runBrainMountHarness({ entrySource, reportTimeoutMs: 60_000 });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
}
