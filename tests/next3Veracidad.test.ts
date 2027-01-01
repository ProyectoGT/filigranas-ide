// FE-07 / FE-09 / O-01: en modo real la UI no presenta éxito ni contenido ficticio sin respaldo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { credencialesVista, faseTarea } from '../src/next3/data/veracidad.ts';
import { aceptarTarea, reintentarTarea, motivoAceptar, motivoReintentar, type AccionesDeps } from '../src/next3/data/taskActions.ts';

const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('O-01: cargando, error y pendientes nunca se muestran como «Todas en el llavero»', () => {
  assert.equal(credencialesVista({ fase: 'cargando' }).clase, 'idle');
  assert.match(credencialesVista({ fase: 'cargando' }).detalle, /Comprobando/);
  const err = credencialesVista({ fase: 'error', mensaje: 'sin acceso' });
  assert.equal(err.clase, 'bad');
  assert.match(err.detalle, /sin acceso/);
  assert.doesNotMatch(err.detalle, /llavero/);
  assert.equal(credencialesVista({ fase: 'listo', pending: 2 }).clase, 'warn');
  const ok = credencialesVista({ fase: 'listo', pending: 0 });
  assert.equal(ok.clase, 'ok');
  assert.match(ok.detalle, /Todas en el llavero/);
});

test('O-01: RealSeguridad usa el estado explícito y ofrece reintento', () => {
  const s = src('src/next3/views/Conexiones.tsx');
  assert.match(s, /credencialesVista\(/);
  assert.doesNotMatch(s, /legacy\(\)\?\.pending\.length \?\? 0/);
});

test('FE-07: fases del núcleo con texto propio', () => {
  assert.equal(faseTarea('waiting_dependencies'), 'Espera a sus dependencias');
  assert.equal(faseTarea('paused_quota'), 'Pausada por cuota');
});

const tarea = (o: any = {}): any => ({
  id: 7, parentId: null, title: 'T', goal: 'g', criteria: 'c', priority: 'normal', risk: 'normal', status: 'verifying',
  verification: 'revisada', tests: 'passed', dependencies: [3], planId: null, prompt: null, agent: null, role: null,
  phase: 'verifying', createdAt: 1, updatedAt: 2, waitingFor: [], sessions: [{ id: 42 }], ...o,
});
function deps(over: Partial<AccionesDeps> = {}) {
  const log: string[] = [], calls: any[] = [], msgs: [string, string][] = [];
  const d: AccionesDeps = {
    save: async (p, i) => { calls.push(['save', p, i]); log.push('save'); return { ok: true, data: 7 }; },
    enqueue: async (p, s, t) => { calls.push(['enqueue', p, s, t]); log.push('enqueue'); return { ok: true, data: 99 }; },
    runs: async (p, t) => { calls.push(['runs', p, t]); return { ok: true, data: [{ id: 5, sessionId: 41, prompt: 'haz X' } as any, { id: 4, sessionId: 40, prompt: 'viejo' } as any] }; },
    refresh: async () => { log.push('refresh'); },
    notify: (m, k) => { log.push('notify:' + k); msgs.push([m, k]); },
    ...over,
  };
  return { d, log, calls, msgs };
}

test('FE-07 Aceptar: task_save una vez con status done y la tarea completa; toast tras confirmar y refrescar', async () => {
  const { d, log, calls, msgs } = deps();
  assert.equal(await aceptarTarea(d, '/p', tarea()), true);
  const saves = calls.filter(c => c[0] === 'save');
  assert.equal(saves.length, 1);
  assert.equal(saves[0][1], '/p');
  assert.deepEqual(saves[0][2], { id: 7, parentId: null, title: 'T', goal: 'g', criteria: 'c', priority: 'normal', risk: 'normal', status: 'done',
    verification: 'revisada', tests: 'passed', dependencies: [3], planId: null, prompt: null, agent: null, role: null });
  assert.deepEqual(log, ['save', 'refresh', 'notify:ok']);
  assert.equal(msgs[0]![1], 'ok');
});

test('FE-07 Aceptar: el rechazo del núcleo se muestra como error y no hay toast de éxito', async () => {
  const { d, log, msgs } = deps({ save: async () => ({ ok: false, error: { message: 'quedan subtareas por completar' } }) });
  assert.equal(await aceptarTarea(d, '/p', tarea()), false);
  assert.deepEqual(log, ['notify:error']);
  assert.match(msgs[0]![0], /quedan subtareas/);
});

test('FE-07 Aceptar: sin verificación, pruebas o en otra fase no llama al IPC', async () => {
  for (const o of [{ verification: ' ' }, { tests: null }, { tests: 'failed' }, { phase: 'running' }, { waitingFor: [3] }]) {
    assert.ok(motivoAceptar(tarea(o)), JSON.stringify(o));
    const { d, calls } = deps();
    assert.equal(await aceptarTarea(d, '/p', tarea(o)), false);
    assert.equal(calls.length, 0);
  }
  assert.equal(motivoAceptar(tarea({ tests: 'not_applicable' })), null);
});

test('FE-07 Reintentar: flow_enqueue una vez con la sesión y el prompt del último intento; toast tras confirmar', async () => {
  for (const phase of ['failed', 'interrupted', 'paused_quota']) {
    const { d, log, calls } = deps();
    assert.equal(await reintentarTarea(d, '/p', tarea({ phase })), true);
    assert.deepEqual(calls.filter(c => c[0] === 'enqueue'), [['enqueue', '/p', 41, 'haz X']]);
    assert.deepEqual(calls.filter(c => c[0] === 'runs'), [['runs', '/p', 7]]);
    assert.deepEqual(log, ['enqueue', 'refresh', 'notify:ok']);
  }
});

test('FE-07 Reintentar: error del núcleo como error; sin sesión, sin prompt o en otra fase no encola', async () => {
  const fail = deps({ enqueue: async () => ({ ok: false, error: { message: 'la tarea está bloqueada' } }) });
  assert.equal(await reintentarTarea(fail.d, '/p', tarea({ phase: 'failed' })), false);
  assert.deepEqual(fail.log, ['notify:error']);
  assert.match(fail.msgs[0]![0], /bloqueada/);
  const sinPrompt = deps({ runs: async () => ({ ok: true, data: [{ id: 1, sessionId: 41, prompt: null } as any] }) });
  assert.equal(await reintentarTarea(sinPrompt.d, '/p', tarea({ phase: 'failed' })), false);
  assert.equal(sinPrompt.calls.some(c => c[0] === 'enqueue'), false);
  const sinSesion = deps();
  assert.ok(motivoReintentar(tarea({ phase: 'failed', sessions: [] })));
  assert.equal(await reintentarTarea(sinSesion.d, '/p', tarea({ phase: 'failed', sessions: [] })), false);
  assert.equal(sinSesion.calls.length, 0);
  assert.ok(motivoReintentar(tarea({ phase: 'running' })));
  assert.equal(motivoReintentar(tarea({ phase: 'failed' })), null);
});

test('FE-07: Flow no emite toasts de éxito en modo real y la proyección no inventa resultado', () => {
  const f = src('src/next3/views/FlowFicha.tsx');
  // el toast sólo existe en el modo simulado: siempre es la rama contraria a la llamada al núcleo
  for (const [api, t] of [['retryTask', 'Reintentando'], ['acceptTask', 'Revisión aceptada']]) {
    assert.match(f, new RegExp(`if \\(a\\.real\\) void a\\.api\\.${api}\\?\\.\\(t\\.id\\); else a\\.toast\\(\\{[^}]*title: '${t}`));
    assert.equal(f.split(`title: '${t}`).length, 2);
  }
  assert.doesNotMatch(src('src/next3/views/Flow.tsx'), /title: '(Reintentando|Revisión aceptada)/);
  const r = src('src/next3/data/real.ts');
  assert.doesNotMatch(r, /result: t\.criteria/);
});

test('FE-09: Studio real no monta el fixture Mock ni versiones inventadas', () => {
  const t = src('src/next3/views/Tools.tsx');
  assert.match(t, /a\.real \? <ScreenSinUrl/);
  assert.doesNotMatch(src('src/next3/data/real.ts'), /: \['r1'\]/);
});

test('FE-09: RealBackend.world() proyecta solo la revisión actual (rN) de cada pantalla, nunca r1..rN inventadas', () => {
  const repo = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
  const script = `
    import { registerHooks } from 'node:module';
    import { existsSync } from 'node:fs';
    import { relative, sep } from 'node:path';
    import { fileURLToPath, pathToFileURL } from 'node:url';
    import assert from 'node:assert/strict';

    const repo = ${JSON.stringify(repo)};
    const mem = new Map();
    globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
    globalThis.window = globalThis;
    globalThis.addEventListener = () => {};
    globalThis.setInterval = () => 0;

    globalThis.__fe09Fixture = {
      appState: {
        activeProject: '/repo/demo',
        projects: [{ path: '/repo/demo', name: 'Demo', archived: false }],
        sessions: {},
        chatLayout: { root: { kind: 'chat', key: 'main', session: null }, active: 'main' },
        recentSessions: [],
        permissionsBySession: {},
        sendErrBySession: {},
        streamingBySession: {},
        modelBySession: {},
        queuedBySession: {},
        turnsBySession: {},
        brainEntries: [],
        brainInferences: [],
        tasks: [],
        jevDecisions: [],
        studioScreens: [
          { id: 1, name: 'Login', url: 'http://127.0.0.1:4173', constraints: '', revision: 3, approved: null },
          { id: 2, name: 'Panel', url: 'http://127.0.0.1:4173', constraints: '', revision: 2, approved: 77 },
          { id: 3, name: 'Sin rev', url: '', constraints: '', revision: null, approved: null },
          { id: 4, name: 'Cero', url: '', constraints: '', revision: 0, approved: null },
        ],
        dockerContainers: [],
        workspaceFiles: [],
        localServices: [],
        gitStatus: null,
        theme: 'dark',
        contextLoad: { project: '/repo/demo', loading: false, failed: [] },
      },
      appActions: { pushToast: () => {} },
    };

    const stubs = new Map([
      ['src/app/store.ts', 'export const appState = globalThis.__fe09Fixture.appState; export const appActions = globalThis.__fe09Fixture.appActions;'],
      ['src/app/control/controlStore.ts', 'export const controlActions = {}; export const pendingAttention = () => []; export const attentionProject = () => null;'],
      ['src/next3/data/composer.ts', 'export const insertInto = () => {}; export const send = async () => {};'],
      ['src/next3/data/quota.ts', 'export const startQuota = () => {};'],
      ['src/next3/data/sessionConfig.ts', 'export const createConfigured = () => {}; export const effortOf = () => "Medio"; export const engineLabel = x => x;'],
      ['src/app/domain/slashCommands.ts', 'export const EFFORT_MAP = { Medio: "medium" };'],
      ['src/next3/ui/editor.ts', 'export const persistDrafts = () => {};'],
      ['src/unifiedDiff.ts', 'export const unifiedDiff = () => ({ rows: [] });'],
      ['src/ipc.ts', \`
        export const brain = { links: async () => [], canvas: async () => null, saveCanvas: async () => {}, link: async () => {}, unlink: async () => {} };
        export const dockerContainers = { list: async () => ({ status: 'ok', message: null, compose: [], linked: [] }), action: async () => {} };
        export const sandboxes = { list: async () => [], create: async () => ({}), stop: async () => {}, remove: async () => {}, exec: async () => ({ stdout: '', stderr: '', exitCode: 0 }), diagnostics: async () => ({ available: false, reason: 'stub' }) };
        export const workSessions = { current: async () => null };
        export const git = { log: async () => [], branchInventory: async () => null, status: async () => ({ branch: 'main', changes: [] }), diffRef: async () => ({ old: '', new: '' }) };
        export const githubPr = { listRepo: async () => ({ authenticated: true, error: null, pulls: [] }) };
        export const pr = {}; export const cancelReview = async () => {};
        export const gitOps = { stage: async () => {}, unstage: async () => {} };
        export const sessions = { gitStatus: async () => ({ branch: 'main', changes: [] }) };
        export const flowRuntime = {}; export const tasks = {};
        export const coolify = { listLinks: async () => [] };
        export const api = { openWorktree: async () => {} };
      \`],
    ]);

    registerHooks({
      resolve(spec, ctx, next) {
        let url;
        if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
          url = new URL(spec, ctx.parentURL);
          if (!existsSync(fileURLToPath(url)) && existsSync(fileURLToPath(url) + '.ts')) url = new URL(url.href + '.ts');
        } else if (spec.startsWith('file:')) {
          url = new URL(spec);
        }
        if (url) {
          const p = fileURLToPath(url);
          const rel = relative(repo, p);
          const key = rel.startsWith('..') ? null : rel.split(sep).join('/');
          if (key && stubs.has(key)) return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(key)), shortCircuit: true };
          if (p.endsWith('.ts')) return { url: url.href, shortCircuit: true };
        }
        return next(spec, ctx);
      },
    });

    const { RealBackend } = await import(pathToFileURL(repo + '/src/next3/data/real.ts').href);
    const backend = new RealBackend();
    const world = await backend.world();
    assert.deepEqual(
      world.artifacts.map(a => ({ id: a.id, name: a.name, kind: a.kind, versions: a.versions })),
      [
        { id: '1', name: 'Login', kind: 'Pantalla', versions: ['r3'] },
        { id: '2', name: 'Panel', kind: 'Pantalla aprobada', versions: ['r2'] },
        { id: '3', name: 'Sin rev', kind: 'Pantalla', versions: [] },
        { id: '4', name: 'Cero', kind: 'Pantalla', versions: [] },
      ],
    );
    process.exit(0);
  `;
  const r = spawnSync(
    process.execPath,
    ['--conditions=browser', '--experimental-strip-types', '--input-type=module', '-e', script],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
