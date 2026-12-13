// RF-09 / FE-05 / FE-06 / FE-07: paridad de dominio árbol/grafo en Hilos + Flow,
// ausencia de marcadores demo T-11/T-14 en modo real, navegación al ID exacto,
// fallo seguro de creación de subhilo y aislamiento A -> B -> A.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildFlowDecisions,
  buildHilosFlowDomain,
  resolveNodeNavigation,
  submitSubthreadSafe,
} from '../src/next3/data/hilosFlow.ts';
import type { Agent, Session, Task } from '../src/next3/types.ts';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const AGENTS: Agent[] = [
  { id: 'claude', name: 'Claude', role: 'Agente', state: 'idle', model: 'claude' },
  { id: 'codex', name: 'Codex', role: 'Agente', state: 'idle', model: 'codex' },
];

const mkSession = (over: Partial<Session> & { id: string; projectId: string; title: string }): Session => ({
  agent: 'claude',
  state: 'idle',
  updatedAt: 1000,
  ...over,
});

const mkTask = (over: Partial<Task> & { id: string; title: string }): Task => ({
  lane: 'claude',
  start: -30,
  state: 'idle',
  deps: [],
  model: 'claude',
  evidence: [],
  instructions: '',
  tools: [],
  ...over,
});

test('buildHilosFlowDomain: raíz + hijo + nieto + delegación + artifact coinciden exactamente entre árbol y grafo', () => {
  const sessions: Session[] = [
    mkSession({ id: 's1', projectId: 'A', title: 'Raíz A', state: 'running' }),
    mkSession({ id: 's2', projectId: 'A', parentId: 's1', title: 'Hijo A', state: 'waiting' }),
    mkSession({ id: 's3', projectId: 'A', parentId: 's2', title: 'Nieto A', state: 'idle' }),
  ];
  const tasks: Task[] = [
    mkTask({ id: 'T-11', title: 'Delegación cerrada', state: 'done', sessionId: 's2' }),
    mkTask({ id: 'T-14', title: 'Delegación en marcha', state: 'running', sessionId: 's3', deps: ['T-11'] }),
    mkTask({ id: 'T-20', title: 'Espera permiso', state: 'blocked', sessionId: 's2' }),
  ];
  const artifacts = [
    { id: 'art-1', name: 'Mockup Hilos', kind: 'Pantalla aprobada', versions: ['r1', 'r2'], updated: 1000, by: 'studio', url: 'http://127.0.0.1:4173' },
  ];

  const d = buildHilosFlowDomain({
    projectId: 'A',
    activeSessionId: 's3',
    sessions,
    tasks,
    artifacts,
    agents: AGENTS,
    real: true,
    dev: true,
    sync: { project: 'A', core: 'ok', docker: 'ok', pulls: 'ok', dockerStatus: null, dockerMessage: null },
  });

  assert.equal(d.stale, false);
  assert.deepEqual(
    d.flatTree.map(n => [n.id, n.depth, n.roleLabel]),
    [['s1', 0, 'Raíz'], ['s2', 1, 'Hilo'], ['s3', 2, 'Subhilo']],
  );
  assert.deepEqual(
    d.graphNodes.filter(n => n.kind === 'session').map(n => n.entityId),
    d.flatTree.map(n => n.id),
    'árbol y grafo comparten exactamente los mismos IDs de sesión sin duplicar',
  );
  assert.deepEqual(
    d.graphNodes.filter(n => n.kind === 'task').map(n => n.entityId),
    ['T-11', 'T-14', 'T-20'],
  );
  assert.deepEqual(
    d.graphNodes.filter(n => n.kind === 'artifact').map(n => n.entityId),
    ['art-1'],
  );
  assert.deepEqual(
    d.ancestorsOf('s3').map(s => s.id),
    ['s1', 's2'],
    'las migas de un nieto incluyen raíz e hijo en orden',
  );
  assert.ok(d.graphEdges.some(e => e.kind === 'hierarchy' && e.from === 'session:s1' && e.to === 'session:s2'));
  assert.ok(d.graphEdges.some(e => e.kind === 'hierarchy' && e.from === 'session:s2' && e.to === 'session:s3'));
  assert.ok(d.graphEdges.some(e => e.kind === 'delegation' && e.from === 'session:s3' && e.to === 'task:T-14'));
  assert.ok(d.graphEdges.some(e => e.kind === 'artifact' && e.from === 'session:s1' && e.to === 'artifact:art-1'));
});

test('buildFlowDecisions: nunca promueve T-11/T-14 falsos en modo real ni en producción', () => {
  const tasks: Task[] = [
    mkTask({ id: 'T-11', title: 'Tarea 11 cerrada', state: 'done' }),
    mkTask({ id: 'T-14', title: 'Tarea 14 en marcha', state: 'running' }),
    mkTask({ id: 'T-30', title: 'Bloqueada real', state: 'blocked' }),
    mkTask({ id: 'T-31', title: 'Esperando real', state: 'waiting' }),
  ];

  assert.deepEqual(
    buildFlowDecisions(tasks, true, true).map(t => t.id),
    ['T-30', 'T-31'],
    'modo real en DEV excluye T-11/T-14 si no están blocked/waiting',
  );
  assert.deepEqual(
    buildFlowDecisions(tasks, true, false).map(t => t.id),
    ['T-30', 'T-31'],
    'modo real en producción excluye T-11/T-14',
  );
  assert.deepEqual(
    buildFlowDecisions(tasks, false, false).map(t => t.id),
    ['T-30', 'T-31'],
    'build de producción jamás activa marcadores demo',
  );
  assert.deepEqual(
    buildFlowDecisions(tasks, false, true).map(t => t.id),
    ['T-11', 'T-14', 'T-30', 'T-31'],
    'solo modo demo DEV conserva T-11/T-14',
  );
});

test('resolveNodeNavigation y aislamiento A -> B -> A: navega al ID exacto sin fallback s1 ni fugas entre proyectos', () => {
  const sessions: Session[] = [
    mkSession({ id: '10', projectId: 'A', title: 'Raíz A' }),
    mkSession({ id: '11', projectId: 'A', parentId: '10', title: 'Hijo A' }),
    mkSession({ id: '20', projectId: 'B', title: 'Raíz B' }),
    mkSession({ id: '21', projectId: 'B', parentId: '20', title: 'Hijo B' }),
  ];
  const tasks: Task[] = [
    mkTask({ id: 'T-1', title: 'En A', sessionId: '11', state: 'running' }),
    mkTask({ id: 'T-2', title: 'Sin sesión en A', state: 'done' }),
    mkTask({ id: 'T-3', title: 'En B', sessionId: '21', state: 'running' }),
  ];
  const artifacts = [{ id: 'art-x', name: 'Pantalla', kind: 'Pantalla', versions: [], updated: 1, by: '' }];

  const staleB = buildHilosFlowDomain({
    projectId: 'B',
    sessions,
    tasks,
    artifacts,
    agents: AGENTS,
    real: true,
    dev: true,
    sync: { project: 'A', core: 'cargando', docker: 'cargando', pulls: 'cargando', dockerStatus: null, dockerMessage: null },
  });
  assert.equal(staleB.stale, true);
  assert.equal(staleB.sessions.length, 0);
  assert.equal(staleB.tasks.length, 0);
  assert.equal(staleB.artifacts.length, 0);
  assert.equal(resolveNodeNavigation({ kind: 'session', id: '11' }, staleB), null);

  const domB = buildHilosFlowDomain({
    projectId: 'B',
    sessions,
    tasks: [tasks[0], tasks[2]],
    artifacts,
    agents: AGENTS,
    real: true,
    dev: true,
    sync: { project: 'B', core: 'ok', docker: 'ok', pulls: 'ok', dockerStatus: null, dockerMessage: null },
  });
  assert.deepEqual(domB.sessions.map(s => s.id), ['20', '21']);
  assert.deepEqual(domB.tasks.map(t => t.id), ['T-3'], 'excluye T-1 vinculada a sesión 11 de A');
  assert.equal(resolveNodeNavigation({ kind: 'session', id: '11' }, domB), null, 'no navega a sesión de A desde B');
  assert.deepEqual(resolveNodeNavigation({ kind: 'session', id: '21' }, domB), { kind: 'session', sessionId: '21', projectId: 'B' });

  const domA = buildHilosFlowDomain({
    projectId: 'A',
    sessions,
    tasks: [tasks[0], tasks[1]],
    artifacts,
    agents: AGENTS,
    real: true,
    dev: true,
    sync: { project: 'A', core: 'ok', docker: 'ok', pulls: 'ok', dockerStatus: null, dockerMessage: null },
  });
  assert.deepEqual(resolveNodeNavigation({ kind: 'task', id: 'T-2' }, domA), {
    kind: 'task',
    taskId: 'T-2',
    sessionId: null,
    projectId: 'A',
  });
});

test('submitSubthreadSafe: un fallo al crear subhilo nunca navega ni desvía al hijo anterior', async () => {
  const opened: string[] = [];
  const sessions: Session[] = [
    mkSession({ id: '10', projectId: 'A', title: 'Raíz' }),
    mkSession({ id: '11', projectId: 'A', parentId: '10', title: 'Hijo previo' }),
  ];

  const failed = await submitSubthreadSafe({
    real: true,
    title: 'Subhilo fallido',
    agent: 'Claude',
    openAfter: true,
    existingSessionIds: new Set(['10', '11']),
    delegateThread: async () => false,
    createThread: () => { throw new Error('no debe usar ruta demo en modo real'); },
    openSession: sid => { opened.push(sid); },
    getSessions: () => sessions,
    projectId: 'A',
  });
  assert.deepEqual(failed, { ok: false, reason: 'create_failed' });
  assert.deepEqual(opened, [], 'un fallo no abre ningún hijo previo');

  const ok = await submitSubthreadSafe({
    real: true,
    title: 'Subhilo nuevo',
    agent: 'Claude',
    openAfter: true,
    existingSessionIds: new Set(['10', '11']),
    delegateThread: async () => {
      sessions.push(mkSession({ id: '12', projectId: 'A', parentId: '10', title: 'Subhilo nuevo' }));
      return true;
    },
    createThread: () => '',
    openSession: sid => { opened.push(sid); },
    getSessions: () => sessions,
    projectId: 'A',
  });
  assert.deepEqual(ok, { ok: true, createdId: '12' });
  assert.deepEqual(opened, ['12'], 'solo abre el ID genuinamente recién creado');
});

const HARNESS_TSX = `
// Monta Flow.tsx + Workspace.tsx reales con createApp + RealBackend + appActions e IPC Tauri controlado.
const state = {
  failSubsession: true,
  sendCalls: [] as { sessionId: number; text: string }[],
  sessionsByProject: {
    A: [
      { id: 101, project: 'A', engine: 'claude', title: 'Raíz A', status: 'trabajando', parentSession: null },
      { id: 102, project: 'A', engine: 'claude', title: 'Hijo A', status: 'esperando', parentSession: 101 },
      { id: 103, project: 'A', engine: 'codex', title: 'Nieto A', status: 'activa', parentSession: 102 },
    ],
    B: [
      { id: 201, project: 'B', engine: 'claude', title: 'Raíz B', status: 'activa', parentSession: null },
      { id: 202, project: 'B', engine: 'codex', title: 'Hijo B', status: 'trabajando', parentSession: 201 },
    ],
  } as Record<string, any[]>,
  tasksByProject: {
    A: [
      { id: 11, parentId: null, title: 'Migración cerrada', goal: 'g11', criteria: 'c11', phase: 'done', status: 'done', createdAt: Date.now() - 40 * 6e4, updatedAt: Date.now() - 20 * 6e4, waitingFor: [], sessions: [{ id: 102, engine: 'claude' }] },
      { id: 14, parentId: null, title: 'Revisión en marcha', goal: 'g14', criteria: 'c14', phase: 'running', status: 'running', createdAt: Date.now() - 25 * 6e4, updatedAt: Date.now() - 5 * 6e4, waitingFor: [11], sessions: [{ id: 103, engine: 'codex' }] },
      { id: 30, parentId: null, title: 'Permiso real A', goal: 'g30', criteria: '', phase: 'waiting_permission', status: 'blocked', createdAt: Date.now() - 10 * 6e4, updatedAt: Date.now() - 2 * 6e4, waitingFor: [], sessions: [{ id: 102, engine: 'claude' }] },
    ],
    B: [
      { id: 40, parentId: null, title: 'Tarea B', goal: 'g40', criteria: '', phase: 'running', status: 'running', createdAt: Date.now() - 15 * 6e4, updatedAt: Date.now() - 1 * 6e4, waitingFor: [], sessions: [{ id: 202, engine: 'codex' }] },
    ],
  } as Record<string, any[]>,
  screensByProject: {
    A: [{ id: 'scr-a', name: 'Artifact A', approved: true, revision: 2, url: 'http://127.0.0.1:4173/a' }],
    B: [{ id: 'scr-b', name: 'Artifact B', approved: false, revision: 1, url: 'http://127.0.0.1:4173/b' }],
  } as Record<string, any[]>,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'project_list':
        return [
          { path: 'A', name: 'Proyecto A', archived: false },
          { path: 'B', name: 'Proyecto B', archived: false },
        ];
      case 'session_list':
        return [...(state.sessionsByProject[args.project] ?? [])];
      case 'session_history':
        return [];
      case 'task_flow':
        return { tasks: [...(state.tasksByProject[args.project] ?? [])], plans: [] };
      case 'design_list':
        return [...(state.screensByProject[args.project] ?? [])];
      case 'session_create_subsession':
        if (state.failSubsession) throw new Error('subsession_create_failed');
        const created = { id: 104, project: 'A', engine: args.engine ?? 'claude', title: 'Subhilo 104', status: 'activa', parentSession: args.parentSessionId };
        state.sessionsByProject.A.push(created);
        return created;
      case 'session_send':
        state.sendCalls.push({ sessionId: args.sessionId, text: args.text ?? '' });
        return null;
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'brain_inferences':
      case 'brain_search':
      case 'brain_links':
      case 'brain_memory_links':
      case 'git_log':
      case 'list_dir':
      case 'services_list':
      case 'jev_decisions_list':
      case 'context_manifests_list':
      case 'inbox_list':
      case 'coolify_links_list':
        return [];
      default:
        return null;
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4500) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(20);
  }
  throw new Error('Timeout: ' + msg);
}

function findButton(scope: ParentNode, text: string): HTMLButtonElement {
  const btn = [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === text);
  assert(btn, 'Botón no encontrado: ' + text);
  return btn;
}

const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = async (outcome: string) => {
  if (typeof (window as any).__brainReport === 'function') {
    await (window as any).__brainReport(outcome);
  }
};

(async () => {
  try {
    reportPhase('entry_started');
    const [
      { render },
      { appActions },
      { RealBackend },
      { createApp },
      { Flow },
      { Workspace },
    ] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Flow.tsx'),
      import('/src/next3/views/Workspace.tsx'),
    ]);
    reportPhase('imports_done');

    const backend = new RealBackend();
    const app = createApp(backend);
    await app.boot();
    await appActions.selectProject('A');
    reportPhase('boot_done');

    const root = document.getElementById('root')!;
    render(() => (
      <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', height: '100%' }}>
        <div id="ws-box"><Workspace app={app} compact={false} /></div>
        <div id="flow-box"><Flow app={app} /></div>
      </div>
    ), root);

    const flowBox = root.querySelector('#flow-box')!;
    const wsBox = root.querySelector('#ws-box')!;

    await waitUntil(
      () => !!flowBox.querySelector('[data-hilo-graph-node="session"][data-session-id="103"]'),
      'nieto 103 montado en grafo Flujo',
    );
    reportPhase('mounted');

    // 1. Ausencia de T-11 y T-14 falsos en decisiones de modo real (solo T-30 bloqueada)
    const decisionIds = [...flowBox.querySelectorAll<SVGGElement>('.dec[data-decision-id]')].map(el => el.dataset.decisionId);
    assert(JSON.stringify(decisionIds) === JSON.stringify(['T-30']), 'decisiones reales esperadas [T-30], obtenido: ' + JSON.stringify(decisionIds));

    // 2. Paridad de dominio entre Flujo (grafo) y Árbol (raíz + hijo + nieto + delegaciones + artifact)
    const graphSessionIds = [...flowBox.querySelectorAll<HTMLElement | SVGElement>('[data-hilo-graph-node="session"]')].map(el => el.dataset.sessionId);
    const graphTaskIds = [...flowBox.querySelectorAll<HTMLElement | SVGElement>('[data-hilo-graph-node="task"]')].map(el => el.dataset.taskId);
    const graphArtIds = [...flowBox.querySelectorAll<HTMLElement | SVGElement>('[data-hilo-graph-node="artifact"]')].map(el => el.dataset.artifactId);
    assert(JSON.stringify(graphSessionIds) === JSON.stringify(['101', '102', '103']), 'sesiones en grafo: ' + JSON.stringify(graphSessionIds));
    assert(JSON.stringify(graphTaskIds) === JSON.stringify(['T-11', 'T-14', 'T-30']), 'tareas en grafo: ' + JSON.stringify(graphTaskIds));
    assert(JSON.stringify(graphArtIds) === JSON.stringify(['scr-a']), 'artifacts en grafo: ' + JSON.stringify(graphArtIds));

    findButton(flowBox, 'Árbol').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="arbol"]'), 'vista Árbol activa');
    const treeSessionIds = [...flowBox.querySelectorAll<HTMLElement>('[data-hilo-tree-node="session"]')].map(el => el.dataset.sessionId);
    const treeTaskIds = [...flowBox.querySelectorAll<HTMLElement>('[data-hilo-tree-node="task"]')].map(el => el.dataset.taskId);
    const treeArtIds = [...flowBox.querySelectorAll<HTMLElement>('[data-hilo-tree-node="artifact"]')].map(el => el.dataset.artifactId);
    assert(JSON.stringify(treeSessionIds) === JSON.stringify(graphSessionIds), 'paridad sesiones árbol vs grafo');
    assert(JSON.stringify([...treeTaskIds].sort()) === JSON.stringify([...graphTaskIds].sort()), 'paridad tareas árbol vs grafo');
    assert(JSON.stringify(treeArtIds) === JSON.stringify(graphArtIds), 'paridad artifacts árbol vs grafo');

    // 3. Navegación al ID exacto en Árbol (nieto 103) y en Flujo (hijo 102) + migas en Workspace
    const nietoBtn = flowBox.querySelector<HTMLButtonElement>('[data-hilo-tree-node="session"][data-session-id="103"]')!;
    nietoBtn.click();
    await waitUntil(() => app.sessionId() === '103', 'navegación a nieto 103 desde Árbol');
    await waitUntil(
      () => !!wsBox.querySelector('[data-hilo-crumb="101"]') && !!wsBox.querySelector('[data-hilo-crumb="102"]'),
      'migas de Workspace muestran raíz 101 e hijo 102 para nieto 103',
    );

    findButton(flowBox, 'Flujo').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="flujo"]'), 'regreso a Flujo');
    const hijoNode = flowBox.querySelector<SVGGElement>('[data-hilo-graph-node="session"][data-session-id="102"]')!;
    hijoNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitUntil(() => app.sessionId() === '102', 'navegación a hijo 102 desde grafo Flujo');

    const artNode = flowBox.querySelector<SVGGElement>('[data-hilo-graph-node="artifact"][data-artifact-id="scr-a"]')!;
    artNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitUntil(() => !!flowBox.querySelector('[data-detail-kind="artifact"][data-detail-id="scr-a"]'), 'inspector muestra artifact scr-a');

    // 4. Fallo de creación de subhilo en Workspace no envía al hijo anterior (102)
    state.failSubsession = true;
    findButton(wsBox, 'Nuevo hilo').click();
    await waitUntil(() => !!wsBox.querySelector('form.thread-form'), 'formulario Nuevo hilo abierto');
    const input = wsBox.querySelector<HTMLInputElement>('form.thread-form input[name="tt"]')!;
    input.value = 'Subhilo que debe fallar';
    findButton(wsBox, 'Delegar').click();
    await waitUntil(() => !!wsBox.querySelector('[data-thread-error="true"]'), 'error visible tras fallo de creación');
    await wait(50);
    assert(state.sendCalls.length === 0, 'un fallo de creación de subhilo no debe enviar nada al hijo previo (envíos: ' + state.sendCalls.length + ')');
    assert(app.sessionId() === '102', 'el fallo no cambia la sesión activa');

    // 5. Aislamiento entre proyectos A -> B -> A
    await appActions.selectProject('B');
    await waitUntil(
      () => !!flowBox.querySelector('[data-project-id="B"]') && !!flowBox.querySelector('[data-hilo-graph-node="session"][data-session-id="202"]'),
      'proyecto B montado en Flow',
    );
    assert(!flowBox.querySelector('[data-session-id="101"]'), 'sin fugas de sesión 101 de A en B');
    assert(!flowBox.querySelector('[data-task-id="T-30"]'), 'sin fugas de tarea T-30 de A en B');
    assert(!flowBox.querySelector('[data-artifact-id="scr-a"]'), 'sin fugas de artifact scr-a de A en B');

    const hijoB = flowBox.querySelector<SVGGElement>('[data-hilo-graph-node="session"][data-session-id="202"]')!;
    hijoB.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitUntil(() => app.sessionId() === '202', 'navegación exacta a hijo 202 de B');

    await appActions.selectProject('A');
    await waitUntil(
      () => !!flowBox.querySelector('[data-project-id="A"]') && !!flowBox.querySelector('[data-hilo-graph-node="session"][data-session-id="103"]'),
      'regreso a proyecto A',
    );
    assert(!flowBox.querySelector('[data-session-id="202"]'), 'sin fugas de B al volver a A');
    assert(!flowBox.querySelector('[data-artifact-id="scr-b"]'), 'sin fugas de artifact B al volver a A');

    reportPhase('cases_done');
    await sendReport('PASS');
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('cases_failed', err?.message || String(err));
    await sendReport(msg);
  }
})();
`;

test('Flow.tsx + Workspace.tsx montados en Chromium real: paridad árbol/grafo, sin T-11/T-14 falsos, fallo subhilo y A->B->A',
  { skip: !hasChromium(), timeout: 30_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Hilos + Flow UI Mount Harness',
      reportTimeoutMs: 14_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
