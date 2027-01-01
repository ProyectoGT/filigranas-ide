// RF-03/26, UX-43, CA-04/12: Context en Workspace.tsx solo proyecta datos canónicos verificables en modo real.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildContextoVista, type ContextoInput } from '../src/next3/data/contextoReal.ts';
import type { World } from '../src/next3/data/backend.ts';
import type { Session, Task } from '../src/next3/types.ts';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const syncOf = (project: string, core: 'cargando' | 'ok' | 'error' = 'ok'): NonNullable<World['sync']> => ({
  project,
  core,
  docker: 'ok',
  pulls: 'ok',
  dockerStatus: null,
  dockerMessage: null,
});

const sessionOf = (id: string, projectId: string): Session => ({
  id,
  projectId,
  title: `Sesión ${id}`,
  agent: 'claude',
  model: 'claude-sonnet',
  state: 'idle',
  updatedAt: 1,
});

const taskOf = (over: Partial<Task> = {}): Task => ({
  id: 'T-1',
  title: 'Tarea de prueba',
  lane: 'claude',
  start: -10,
  state: 'running',
  phase: 'running',
  deps: [],
  model: 'claude',
  evidence: [],
  instructions: '',
  tools: [],
  ...over,
});

const baseInput = (over: Partial<ContextoInput> = {}): ContextoInput => ({
  real: true,
  dev: true,
  projectId: '/proj-a',
  session: sessionOf('sA', '/proj-a'),
  tasks: [],
  review: undefined,
  sync: syncOf('/proj-a', 'ok'),
  agents: [],
  ...over,
});

test('modo real con datos vacíos: muestra sin datos explícito y nunca APTO ni checklist demo', () => {
  const v = buildContextoVista(baseInput());
  assert.equal(v.demo, false);
  assert.equal(v.pm.mode, 'status');
  if (v.pm.mode === 'status') {
    assert.equal(v.pm.estado, 'sin_datos');
    assert.equal(v.pm.titulo, 'Sin tareas vinculadas');
  }
  assert.equal(v.jev.ok, false);
  assert.equal(v.jev.estado, 'sin_datos');
  assert.equal(v.jev.titulo, 'Sin decisión registrada');
  assert.doesNotMatch(v.jev.titulo + v.jev.detalle, /APTO|permission_grants/i);
});

test('ausencia de vínculo de tarea: tareas de otras sesiones o sin sessionId no aparecen en PM', () => {
  const v = buildContextoVista(baseInput({
    tasks: [
      taskOf({ id: 'T-1', title: 'De otra sesión', sessionId: 'sOtra', state: 'done', phase: 'done' }),
      taskOf({ id: 'T-2', title: 'Sin vínculo', sessionId: undefined, state: 'done', phase: 'done' }),
    ],
  }));
  assert.equal(v.pm.mode, 'status');
  if (v.pm.mode === 'status') {
    assert.equal(v.pm.estado, 'sin_datos');
    assert.equal(v.pm.titulo, 'Sin tareas vinculadas');
  }
});

test('tareas y criterios vinculados a la sesión activa se muestran con su estado real', () => {
  const v = buildContextoVista(baseInput({
    tasks: [
      taskOf({ id: 'T-10', title: 'Aislar proyectos', sessionId: 'sA', state: 'done', phase: 'done', criteria: 'Sin fuga A/B' }),
      taskOf({ id: 'T-11', title: 'Verificar permisos', sessionId: 'sA', state: 'blocked', phase: 'waiting_permission', criteria: '' }),
      taskOf({ id: 'T-12', title: 'Otra sesión', sessionId: 'sB', state: 'done', phase: 'done' }),
    ],
  }));
  assert.equal(v.pm.mode, 'tasks');
  if (v.pm.mode === 'tasks') {
    assert.equal(v.pm.demo, false);
    assert.deepEqual(v.pm.items, [
      { id: 'T-10', title: 'Aislar proyectos', done: true, statusLabel: 'Terminada', criteria: 'Sin fuga A/B' },
      { id: 'T-11', title: 'Verificar permisos', done: false, statusLabel: 'Espera un permiso', criteria: null },
    ]);
  }
});

test('w.review con D-ROUTE y D-SUP (ok true/false) se presenta neutral sin inferir APTO, aprobada ni rechazada', () => {
  const routeTrue = buildContextoVista(baseInput({
    review: { verdict: 'D-ROUTE', detail: 'Jev · enrutado a T1 local', ok: true },
  }));
  assert.equal(routeTrue.jev.ok, false);
  assert.equal(routeTrue.jev.estado, 'registrada');
  assert.equal(routeTrue.jev.titulo, 'D-ROUTE');
  assert.equal(routeTrue.jev.detalle, 'Última decisión registrada del proyecto · Jev · enrutado a T1 local');
  assert.doesNotMatch(routeTrue.jev.titulo + routeTrue.jev.detalle, /APTO|aprobad|rechazad/i);

  const routeFalse = buildContextoVista(baseInput({
    review: { verdict: 'D-ROUTE', detail: 'Jev · opción con block en choiceJson', ok: false },
  }));
  assert.equal(routeFalse.jev.ok, false);
  assert.equal(routeFalse.jev.estado, 'atencion');
  assert.equal(routeFalse.jev.titulo, 'D-ROUTE · Revisar detalle');
  assert.equal(routeFalse.jev.detalle, 'Última decisión registrada del proyecto · Jev · opción con block en choiceJson');
  assert.doesNotMatch(routeFalse.jev.titulo + routeFalse.jev.detalle, /APTO|aprobad|rechazad/i);

  const supTrue = buildContextoVista(baseInput({
    review: { verdict: 'D-SUP', detail: 'Jev · supervisión sin incidencias', ok: true },
  }));
  assert.equal(supTrue.jev.ok, false);
  assert.equal(supTrue.jev.estado, 'registrada');
  assert.equal(supTrue.jev.titulo, 'D-SUP');
  assert.doesNotMatch(supTrue.jev.titulo + supTrue.jev.detalle, /APTO|aprobad|rechazad/i);

  const supFalse = buildContextoVista(baseInput({
    review: { verdict: 'D-SUP', detail: 'Jev · requiere revisión manual', ok: false },
  }));
  assert.equal(supFalse.jev.ok, false);
  assert.equal(supFalse.jev.estado, 'atencion');
  assert.equal(supFalse.jev.titulo, 'D-SUP · Revisar detalle');
  assert.doesNotMatch(supFalse.jev.titulo + supFalse.jev.detalle, /APTO|aprobad|rechazad/i);
});

test('propiedad del snapshot: ajeno, ausente, cargando o error nunca reutilizan datos ni aprueban', () => {
  const reviewA = { verdict: 'APTO', detail: 'Jev · proyecto A', ok: true };
  const taskA = taskOf({ id: 'T-A', title: 'Tarea A', sessionId: 'sB', state: 'done', phase: 'done' });

  const ajeno = buildContextoVista(baseInput({
    projectId: '/proj-b',
    session: sessionOf('sB', '/proj-b'),
    tasks: [taskA],
    review: reviewA,
    sync: syncOf('/proj-a', 'ok'),
  }));
  assert.equal(ajeno.pm.mode, 'status');
  if (ajeno.pm.mode === 'status') assert.equal(ajeno.pm.estado, 'no_verificable');
  assert.equal(ajeno.jev.ok, false);
  assert.equal(ajeno.jev.estado, 'no_verificable');
  assert.match(ajeno.jev.detalle, /otro proyecto/);

  const sinSync = buildContextoVista(baseInput({ tasks: [taskA], review: reviewA, sync: undefined }));
  assert.equal(sinSync.pm.mode, 'status');
  assert.equal(sinSync.jev.ok, false);
  assert.equal(sinSync.jev.estado, 'no_verificable');

  const cargando = buildContextoVista(baseInput({ tasks: [taskA], review: reviewA, sync: syncOf('/proj-a', 'cargando') }));
  assert.equal(cargando.pm.mode, 'status');
  if (cargando.pm.mode === 'status') assert.equal(cargando.pm.estado, 'cargando');
  assert.equal(cargando.jev.ok, false);
  assert.equal(cargando.jev.estado, 'cargando');

  const error = buildContextoVista(baseInput({ tasks: [taskA], review: reviewA, sync: syncOf('/proj-a', 'error') }));
  assert.equal(error.pm.mode, 'status');
  if (error.pm.mode === 'status') assert.equal(error.pm.estado, 'error');
  assert.equal(error.jev.ok, false);
  assert.equal(error.jev.estado, 'error');
});

test('modo demo solo en desarrollo cuando !real; en producción nunca muestra mocks', () => {
  const demoDev = buildContextoVista(baseInput({ real: false, dev: true }));
  assert.equal(demoDev.demo, true);
  assert.equal(demoDev.pm.mode, 'tasks');
  assert.match(demoDev.jev.detalle, /Modo demo/);

  const prodFallback = buildContextoVista(baseInput({ real: false, dev: false }));
  assert.equal(prodFallback.demo, false);
  assert.equal(prodFallback.pm.mode, 'status');
  assert.equal(prodFallback.jev.ok, false);
  assert.doesNotMatch(prodFallback.jev.titulo + prodFallback.jev.detalle, /APTO|permission_grants|Modo demo/i);
});

test('componente real Context en Chromium+Vite: vacío, A/B/A, D-ROUTE/D-SUP neutrales y sin vínculo',
  { skip: !hasChromium() && process.env.FILIGRANAS_REQUIRE_CHROMIUM !== '1', timeout: 45_000 }, async () => {
    assert.ok(hasChromium(), 'Chromium requerido para prueba de componente real');

    const harnessTsx = `
let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  transformCallback: () => ++cbId,
  invoke: async () => null,
};

const phase = (p: string, detail?: string) => (window as any).__brainPhase?.(p, detail);
const sendReport = (body: string) =>
  (window as any).__brainReport ? (window as any).__brainReport(body) : Promise.resolve();

function makeWorld(opts: any) {
  return {
    projects: [
      { id: '/proj-a', name: 'Proyecto A', path: '/proj-a', branch: 'main', seed: 1, hue: 10, status: '', next: '', progress: 0 },
      { id: '/proj-b', name: 'Proyecto B', path: '/proj-b', branch: 'main', seed: 2, hue: 20, status: '', next: '', progress: 0 },
    ],
    sessions: opts.sessions,
    agents: opts.agents || [],
    notes: [], canvas: {}, tasks: opts.tasks || [], flows: [], runs: [],
    commits: [], changes: [], prs: [], releases: [], artifacts: [], containers: [],
    logs: [], qa: [], diff: '', away: [],
    review: opts.review,
    sync: opts.sync,
  };
}

const sync = (project: string, core = 'ok') => ({ project, core, docker: 'ok', pulls: 'ok', dockerStatus: null, dockerMessage: null });

const wait = () => new Promise(r => setTimeout(r, 30));

function snapshot(root: HTMLElement) {
  const ctx = root.querySelector('aside.cx') as HTMLElement;
  // Lo terminado va plegado en «n de m»; se despliega para comprobarlo.
  const plegado = ctx.querySelector('button.cx-f[aria-expanded="false"]:not(:disabled)') as HTMLButtonElement | null;
  plegado?.click();
  const h3s = [...ctx.querySelectorAll('h3')].map(e => e.textContent!.trim());
  const checks = [...ctx.querySelectorAll('[data-tarea]')].map(e => ({ text: e.textContent!.trim(), detalle: e.getAttribute('data-n'), done: !!e.querySelector('.est-ok') }));
  const verdicts = [...ctx.querySelectorAll('[data-jev]')].map(e => ({ text: e.textContent!.trim() + ' · ' + e.getAttribute('data-n'), ok: !!e.querySelector('.est-ok') }));
  return { text: ctx.innerText.trim(), h3s, checks, verdicts };
}

(async () => {
  try {
    phase('imports_start');
    const [{ render }, { createApp }, { Contexto }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Contexto.tsx'),
    ]);
    phase('imports_done');

    document.documentElement.classList.add('calm');
    const root = document.getElementById('root')!;
    const report: Record<string, any> = {};
    let emit: ((ev: any) => void) | null = null;
    let currentProject = '/proj-a';
    let currentSession = 'sA';

    const fakeBackend: any = {
      activeProject: () => currentProject,
      activeSession: () => currentSession,
      async selectProject(id: string) { currentProject = id; },
      async openSession(id: string) { currentSession = id; },
      async world() {
        return makeWorld({
          sessions: [{ id: 'sA', projectId: '/proj-a', title: 'Sesión A', agent: 'claude', model: 'sonnet', state: 'idle', updatedAt: 1 }],
          tasks: [],
          review: undefined,
          sync: sync('/proj-a', 'ok'),
        });
      },
      async messages() { return []; },
      async send() {},
      async respondPermission() {},
      subscribe(fn: (ev: any) => void) { emit = fn; return () => { emit = null; }; },
    };

    const app = createApp(fakeBackend);
    await app.boot();
    phase('boot_done');
    const dispose = render(() => <Contexto app={app} formulario={false} setFormulario={() => {}} cerrar={() => {}} />, root);
    await wait();
    report.vacio = snapshot(root);

    // Proyecto A con tarea vinculada, criterio, tarea de otra sesión y decisión registrada
    emit!({
      type: 'world',
      active: '/proj-a',
      world: makeWorld({
        sessions: [{ id: 'sA', projectId: '/proj-a', title: 'Sesión A', agent: 'claude', model: 'sonnet', state: 'idle', updatedAt: 1 }],
        agents: [{ id: 'claude', name: 'Claude', role: 'Disponible', model: 'sonnet', state: 'idle', projectId: '/proj-a' }],
        tasks: [
          { id: 'T-10', title: 'Blindar contexto', lane: 'claude', start: -5, state: 'done', phase: 'done', deps: [], sessionId: 'sA', model: 'claude', evidence: [], instructions: '', tools: [], criteria: 'Sin datos inventados' },
          { id: 'T-99', title: 'Tarea de otra sesión', lane: 'claude', start: -5, state: 'done', phase: 'done', deps: [], sessionId: 'sOtra', model: 'claude', evidence: [], instructions: '', tools: [] },
        ],
        review: { verdict: 'D-ROUTE', detail: 'Jev · ruta en A', ok: true },
        sync: sync('/proj-a', 'ok'),
      }),
    });
    await wait();
    report.proyectoA_registrada = snapshot(root);

    // Cambio a Proyecto B antes de que llegue el snapshot de B (snapshot aún pertenece a A)
    app.setProject('/proj-b');
    await wait();
    report.cambio_A_a_B_stale = snapshot(root);

    // Snapshot de Proyecto B con D-ROUTE (ok=false heurístico) y tarea sin vínculo de sesión
    currentProject = '/proj-b';
    currentSession = 'sB';
    emit!({
      type: 'world',
      active: '/proj-b',
      world: makeWorld({
        sessions: [{ id: 'sB', projectId: '/proj-b', title: 'Sesión B', agent: 'codex', model: 'gpt', state: 'running', updatedAt: 2 }],
        agents: [{ id: 'codex', name: 'Codex', role: 'Disponible', model: 'gpt', state: 'running', projectId: '/proj-b', task: 'Sesión B' }],
        tasks: [
          { id: 'T-20', title: 'Tarea sin vínculo', lane: 'codex', start: -3, state: 'running', phase: 'running', deps: [], sessionId: undefined, model: 'codex', evidence: [], instructions: '', tools: [] },
        ],
        review: { verdict: 'D-ROUTE', detail: 'Jev · opción block en B', ok: false },
        sync: sync('/proj-b', 'ok'),
      }),
    });
    await wait();
    report.proyectoB_atencion_sin_vinculo = snapshot(root);

    // Regreso B -> A con D-SUP (ok=true) en A
    currentProject = '/proj-a';
    currentSession = 'sA';
    emit!({
      type: 'world',
      active: '/proj-a',
      world: makeWorld({
        sessions: [{ id: 'sA', projectId: '/proj-a', title: 'Sesión A', agent: 'claude', model: 'sonnet', state: 'idle', updatedAt: 1 }],
        agents: [{ id: 'claude', name: 'Claude', role: 'Disponible', model: 'sonnet', state: 'idle', projectId: '/proj-a' }],
        tasks: [
          { id: 'T-10', title: 'Blindar contexto', lane: 'claude', start: -5, state: 'done', phase: 'done', deps: [], sessionId: 'sA', model: 'claude', evidence: [], instructions: '', tools: [], criteria: 'Sin datos inventados' },
        ],
        review: { verdict: 'D-SUP', detail: 'Jev · supervisión en A', ok: true },
        sync: sync('/proj-a', 'ok'),
      }),
    });
    await wait();
    report.regreso_A = snapshot(root);

    // Error de carga en snapshot
    emit!({
      type: 'world',
      active: '/proj-a',
      world: makeWorld({
        sessions: [{ id: 'sA', projectId: '/proj-a', title: 'Sesión A', agent: 'claude', model: 'sonnet', state: 'idle', updatedAt: 1 }],
        tasks: [{ id: 'T-10', title: 'Blindar contexto', lane: 'claude', start: -5, state: 'done', phase: 'done', deps: [], sessionId: 'sA', model: 'claude', evidence: [], instructions: '', tools: [] }],
        review: { verdict: 'D-SUP', detail: 'Jev · supervisión en A', ok: true },
        sync: sync('/proj-a', 'error'),
      }),
    });
    await wait();
    report.error_carga = snapshot(root);

    // Falta dato de propiedad (sync ausente)
    emit!({
      type: 'world',
      active: '/proj-a',
      world: makeWorld({
        sessions: [{ id: 'sA', projectId: '/proj-a', title: 'Sesión A', agent: 'claude', model: 'sonnet', state: 'idle', updatedAt: 1 }],
        tasks: [{ id: 'T-10', title: 'Blindar contexto', lane: 'claude', start: -5, state: 'done', phase: 'done', deps: [], sessionId: 'sA', model: 'claude', evidence: [], instructions: '', tools: [] }],
        review: { verdict: 'D-SUP', detail: 'Jev · supervisión en A', ok: true },
        sync: undefined,
      }),
    });
    await wait();
    report.sin_propiedad = snapshot(root);

    // Modo demo explícito en DEV
    dispose();
    const demoBackend: any = {
      async world() {
        return makeWorld({
          sessions: [{ id: 's1', projectId: 'fil', title: 'Demo', agent: 'Orquestador', model: 'demo', state: 'idle', updatedAt: 1 }],
          agents: [{ id: 'orquestador', name: 'Orquestador', role: 'Reparte el trabajo', model: 'demo', state: 'idle', projectId: 'fil' }],
        });
      },
      async messages() { return []; },
      async send() {},
      async respondPermission() {},
      subscribe() { return () => {}; },
    };
    const demoApp = createApp(demoBackend);
    await demoApp.boot();
    const disposeDemo = render(() => <Contexto app={demoApp} formulario={false} setFormulario={() => {}} cerrar={() => {}} />, root);
    await wait();
    report.demo_dev = snapshot(root);
    disposeDemo();

    phase('scenarios_done');
    await sendReport(JSON.stringify(report));
  } catch (err: any) {
    await sendReport(JSON.stringify({ error: String(err && err.stack || err) }));
  }
})();
`;

    const result = await runBrainMountHarness({
      entrySource: harnessTsx,
      title: 'Contexto Real Harness',
      reportTimeoutMs: 30_000,
      rootHtml: '<div id="root"></div>',
    });

    assert.ok(
      !result.outcome.startsWith('FAIL '),
      `Error en arnés Chromium:\n${formatMountDiagnostics(result)}`,
    );

    let r: any;
    try {
      r = JSON.parse(result.outcome);
    } catch (err) {
      assert.fail(`Informe JSON inválido (${err instanceof Error ? err.message : String(err)}):\n${formatMountDiagnostics(result)}`);
    }
    assert.equal(r.error, undefined, `Error en arnés: ${r.error}\n${formatMountDiagnostics(result)}`);

    // 1. Vacío: ni plan ni revisión; no se rellena con datos de ejemplo
    assert.equal(r.vacio.checks.length, 0);
    assert.deepEqual(r.vacio.h3s, ['Hilos']);
    assert.doesNotMatch(r.vacio.text, /APTO|permission_grants|Definir esquema/);
    assert.equal(r.vacio.verdicts.some((v: any) => v.ok), false);

    // 2. Proyecto A: tarea vinculada con criterio, otra sesión excluida, D-ROUTE (ok=true) neutral sin .ok ni certificación
    assert.deepEqual(r.proyectoA_registrada.checks, [
      { text: 'Blindar contexto', detalle: 'Terminada · Criterios: Sin datos inventados', done: true },
    ]);
    assert.doesNotMatch(r.proyectoA_registrada.text, /Tarea de otra sesión/);
    assert.ok(r.proyectoA_registrada.verdicts.some((v: any) => !v.ok && /D-ROUTE/.test(v.text) && /Última decisión registrada del proyecto · Jev · ruta en A/.test(v.text)));
    assert.equal(r.proyectoA_registrada.verdicts.some((v: any) => v.ok), false);
    assert.doesNotMatch(r.proyectoA_registrada.text, /APTO|aprobad|rechazad/i);

    // 3. Cambio A -> B con snapshot todavía de A: no verificable, nada de A visible
    assert.equal(r.cambio_A_a_B_stale.checks.length, 0);
    assert.match(r.cambio_A_a_B_stale.text, /No verificable/);
    assert.ok(r.cambio_A_a_B_stale.verdicts.some((v: any) => /otro proyecto/.test(v.text)));
    assert.doesNotMatch(r.cambio_A_a_B_stale.text, /D-ROUTE|Blindar contexto/);
    assert.equal(r.cambio_A_a_B_stale.verdicts.some((v: any) => v.ok), false);

    // 4. Proyecto B: D-ROUTE con ok=false heurístico (revisar detalle, nunca "No aprobada") y ausencia de vínculo de tarea
    // Una tarea sin sesión solo sale bajo «Plan del proyecto», nunca como plan de la conversación.
    assert.ok(r.proyectoB_atencion_sin_vinculo.h3s.includes('Plan del proyecto'));
    assert.equal(r.proyectoB_atencion_sin_vinculo.h3s.includes('Plan'), false);
    assert.deepEqual(r.proyectoB_atencion_sin_vinculo.checks.map((c: any) => [c.text, c.done]), [['Tarea sin vínculo', false]]);
    assert.ok(r.proyectoB_atencion_sin_vinculo.verdicts.some((v: any) => !v.ok && /D-ROUTE · Revisar detalle/.test(v.text) && /Última decisión registrada del proyecto · Jev · opción block en B/.test(v.text)));
    assert.doesNotMatch(r.proyectoB_atencion_sin_vinculo.text, /APTO|aprobad|rechazad/i);
    assert.equal(r.proyectoB_atencion_sin_vinculo.verdicts.some((v: any) => v.ok), false);

    // 5. Regreso B -> A: recupera A con D-SUP neutral sin restos de B ni .ok
    assert.equal(r.regreso_A.checks.length, 1);
    assert.match(r.regreso_A.text, /Blindar contexto/);
    assert.match(r.regreso_A.text, /D-SUP/);
    assert.doesNotMatch(r.regreso_A.text, /opción block en B|APTO|aprobad|rechazad/i);
    assert.equal(r.regreso_A.verdicts.some((v: any) => v.ok), false);

    // 6. Error de carga: no disponible, no muestra datos previos ni .ok
    assert.equal(r.error_carga.checks.length, 0);
    assert.match(r.error_carga.text, /No disponible/);
    assert.doesNotMatch(r.error_carga.text, /D-SUP|Blindar contexto/);
    assert.equal(r.error_carga.verdicts.some((v: any) => v.ok), false);

    // 7. Sin dato de propiedad (sync ausente): no verificable, no muestra datos ni .ok
    assert.equal(r.sin_propiedad.checks.length, 0);
    assert.match(r.sin_propiedad.text, /No verificable/);
    assert.ok(r.sin_propiedad.verdicts.some((v: any) => /propiedad del snapshot/.test(v.text)));
    assert.doesNotMatch(r.sin_propiedad.text, /D-SUP|Blindar contexto/);
    assert.equal(r.sin_propiedad.verdicts.some((v: any) => v.ok), false);

    // 8. Modo demo explícito en DEV
    assert.deepEqual(r.demo_dev.h3s, ['Hilos', 'Revisión y equipo']);
  });
