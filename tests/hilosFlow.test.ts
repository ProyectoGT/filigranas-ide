// RF-09 / FE-05 / FE-06 / FE-07: paridad de dominio árbol/grafo en Hilos + Flow,
// ausencia de marcadores demo T-11/T-14 en modo real, navegación al ID exacto,
// fallo seguro de creación de subhilo y aislamiento A -> B -> A.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildFlowDecisions,
  buildHilosFlowDomain,
  resolveNodeNavigation,
  resolveSplitNavigation,
  submitSubthreadSafe,
} from '../src/next3/data/hilosFlow.ts';
import {
  clearSplitSessionIntent,
  consumeSplitSession,
  openSessionInSplitLayout,
  pendingSplitSession,
  requestSplitSession,
} from '../src/next3/data/chatSplits.ts';
import { MAX_CHAT_PANES, chatPanes, type ChatLayout } from '../src/chatPanels.ts';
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
  assert.equal(d.artifactById.get('art-1')?.ownerSessionId, null, 'en modo real una pantalla sin dato de sesión no se enlaza con la sesión activa');
  assert.equal(
    d.graphEdges.some(e => e.kind === 'artifact' && e.to === 'artifact:art-1'),
    false,
    'en modo real no se dibuja arista artificial de sesión a pantalla',
  );
});

test('Issue #334: en modo real las pantallas de Studio no cambian de pertenencia al cambiar de sesión activa y sobreviven sin sesiones', () => {
  const sessions: Session[] = [
    mkSession({ id: 'r1', projectId: 'A', title: 'Raíz 1', state: 'running' }),
    mkSession({ id: 'r2', projectId: 'A', title: 'Raíz 2', state: 'idle' }),
  ];
  const artifacts = [
    { id: 'scr-1', name: 'Inicio', kind: 'Pantalla aprobada', versions: ['r2'], updated: 1000, by: '', url: 'http://127.0.0.1:4173' },
    { id: 'scr-2', name: 'Ajustes', kind: 'Pantalla', versions: ['r1'], updated: 1000, by: '' },
  ];
  const sync = { project: 'A', core: 'ok' as const, docker: 'ok' as const, pulls: 'ok' as const, dockerStatus: null, dockerMessage: null };

  const withR1 = buildHilosFlowDomain({
    projectId: 'A',
    activeSessionId: 'r1',
    sessions,
    tasks: [],
    artifacts,
    agents: AGENTS,
    real: true,
    dev: false,
    sync,
  });
  const withR2 = buildHilosFlowDomain({
    projectId: 'A',
    activeSessionId: 'r2',
    sessions,
    tasks: [],
    artifacts,
    agents: AGENTS,
    real: true,
    dev: false,
    sync,
  });

  // 1. Cambiar de sesión activa no altera la pertenencia ni crea aristas artificiales.
  assert.deepEqual(withR1.artifacts.map(a => [a.id, a.ownerSessionId]), [['scr-1', null], ['scr-2', null]]);
  assert.deepEqual(withR2.artifacts.map(a => [a.id, a.ownerSessionId]), [['scr-1', null], ['scr-2', null]]);
  assert.deepEqual(
    withR1.graphNodes.filter(n => n.kind === 'artifact').map(n => [n.entityId, n.ownerSessionId]),
    [['scr-1', null], ['scr-2', null]],
  );
  assert.equal(withR1.graphEdges.filter(e => e.kind === 'artifact').length, 0);
  assert.equal(withR2.graphEdges.filter(e => e.kind === 'artifact').length, 0);

  // 2. Proyecto sin sesiones: las pantallas siguen visibles en el dominio (árbol y grafo) y navegables a Studio.
  const noSessions = buildHilosFlowDomain({
    projectId: 'A',
    activeSessionId: null,
    sessions: [],
    tasks: [],
    artifacts,
    agents: AGENTS,
    real: true,
    dev: false,
    sync,
  });
  assert.deepEqual(noSessions.artifacts.map(a => a.id), ['scr-1', 'scr-2']);
  assert.deepEqual(noSessions.graphNodes.filter(n => n.kind === 'artifact').map(n => n.entityId), ['scr-1', 'scr-2']);
  assert.equal(noSessions.graphEdges.length, 0);
  assert.deepEqual(resolveNodeNavigation({ kind: 'artifact', id: 'scr-1' }, noSessions), {
    kind: 'artifact',
    artifactId: 'scr-1',
    tool: 'studio',
    projectId: 'A',
  });

  // 3. El modo demo no cambia: sigue enlazando a activeRootId.
  const demoDom = buildHilosFlowDomain({
    projectId: 'fil',
    activeSessionId: 'r1',
    sessions: [mkSession({ id: 'r1', projectId: 'fil', title: 'Demo raíz' })],
    tasks: [],
    artifacts,
    agents: AGENTS,
    real: false,
    dev: true,
  });
  assert.deepEqual(demoDom.artifacts.map(a => a.ownerSessionId), ['r1', 'r1']);
  assert.equal(demoDom.graphEdges.filter(e => e.kind === 'artifact').length, 2);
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

test('resolveSplitNavigation: valida pertenencia estricta al proyecto y descarta tareas sin sesión, artifacts y stale', () => {
  const sessions: Session[] = [
    mkSession({ id: '10', projectId: 'A', title: 'Raíz A' }),
    mkSession({ id: '11', projectId: 'A', parentId: '10', title: 'Hijo A' }),
    mkSession({ id: '20', projectId: 'B', title: 'Raíz B' }),
  ];
  const tasks: Task[] = [
    mkTask({ id: 'T-1', title: 'Con sesión', sessionId: '11', state: 'running' }),
    mkTask({ id: 'T-2', title: 'Sin sesión', state: 'done' }),
  ];
  const artifacts = [{ id: 'art-1', name: 'Pantalla', kind: 'Pantalla', versions: [], updated: 1, by: '' }];

  const domA = buildHilosFlowDomain({
    projectId: 'A',
    sessions,
    tasks,
    artifacts,
    agents: AGENTS,
    real: true,
    dev: true,
    sync: { project: 'A', core: 'ok', docker: 'ok', pulls: 'ok', dockerStatus: null, dockerMessage: null },
  });
  assert.deepEqual(resolveSplitNavigation({ kind: 'session', id: '11' }, domA), {
    projectId: 'A',
    sessionId: '11',
    sourceKind: 'session',
    entityId: '11',
  });
  assert.deepEqual(resolveSplitNavigation({ kind: 'task', id: 'T-1' }, domA), {
    projectId: 'A',
    sessionId: '11',
    sourceKind: 'task',
    entityId: 'T-1',
  });
  assert.equal(resolveSplitNavigation({ kind: 'task', id: 'T-2' }, domA), null);
  assert.equal(resolveSplitNavigation({ kind: 'artifact', id: 'art-1' }, domA), null);
  assert.equal(resolveSplitNavigation({ kind: 'session', id: '20' }, domA), null);

  const staleA = buildHilosFlowDomain({
    projectId: 'A',
    sessions,
    tasks,
    artifacts,
    agents: AGENTS,
    real: true,
    dev: true,
    sync: { project: 'B', core: 'cargando', docker: 'cargando', pulls: 'cargando', dockerStatus: null, dockerMessage: null },
  });
  assert.equal(resolveSplitNavigation({ kind: 'session', id: '11' }, staleA), null);
});

test('chatSplits: intención acotada por proyecto y openSessionInSplitLayout respetan semántica canónica y tope de 6 paneles', () => {
  clearSplitSessionIntent();
  assert.equal(pendingSplitSession(), null);

  const req = requestSplitSession('A', '103');
  assert.ok(req && req.projectId === 'A' && req.sessionId === '103');
  assert.equal(consumeSplitSession('B'), null, 'no se consume desde otro proyecto');
  assert.ok(pendingSplitSession(), 'la intención sigue pendiente hasta consumirla o limpiarla');
  const consumed = consumeSplitSession('A');
  assert.equal(consumed?.sessionId, '103');
  assert.equal(pendingSplitSession(), null, 'consumir limpia la intención');

  requestSplitSession('A', '102');
  clearSplitSessionIntent();
  assert.equal(consumeSplitSession('A'), null, 'clearSplitSessionIntent descarta intenciones obsoletas');

  const valid = new Set(['s1', 's2', 's3', 's4', 's5', 's6', 's7']);
  let layout: ChatLayout = { root: { kind: 'chat', key: 'main', session: 's1' }, active: 'main' };

  const invalid = openSessionInSplitLayout(layout, 'foreign', valid);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.reason, 'invalid_session');
  assert.equal(invalid.layout, layout);

  const r1 = openSessionInSplitLayout(layout, 's2', valid);
  assert.equal(r1.ok, true);
  if (r1.ok) assert.equal(r1.mode, 'split');
  layout = r1.layout;
  assert.deepEqual(chatPanes(layout.root).map(p => p.session), ['s1', 's2']);

  const rFocus = openSessionInSplitLayout(layout, 's1', valid);
  assert.equal(rFocus.ok, true);
  if (rFocus.ok) assert.equal(rFocus.mode, 'focused');
  layout = rFocus.layout;
  assert.equal(layout.active, 'main');
  assert.equal(chatPanes(layout.root).length, 2);

  for (const sid of ['s3', 's4', 's5', 's6']) {
    const r = openSessionInSplitLayout(layout, sid, valid);
    assert.equal(r.ok, true);
    layout = r.layout;
  }
  assert.equal(chatPanes(layout.root).length, MAX_CHAT_PANES);

  const atLimit = openSessionInSplitLayout(layout, 's7', valid);
  assert.equal(atLimit.ok, false);
  if (!atLimit.ok) assert.equal(atLimit.reason, 'max_panes');
  assert.equal(atLimit.layout, layout, 'no muta el layout al alcanzar el tope de 6 paneles');
  assert.equal(chatPanes(layout.root).length, MAX_CHAT_PANES);

  const focusAtLimit = openSessionInSplitLayout(layout, 's4', valid);
  assert.equal(focusAtLimit.ok, true);
  if (focusAtLimit.ok) assert.equal(focusAtLimit.mode, 'focused');
});

// Única tolerancia de transporte de los montajes: el error de carga de módulo de Chromium
// (Failed to fetch dynamically imported module, net::ERR_EMPTY_RESPONSE observado en Windows CI).
// Acotado a 4 intentos (300/600/900 ms), cada reintento queda en las fases y cualquier otro error,
// incluidas las aserciones, se propaga sin reintentar. Un fallo permanente agota los intentos.
const RETRY_IMPORT = `
const transientImport = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;
async function retryImport(load: () => Promise<any>): Promise<any> {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try { return await load(); }
    catch (e) {
      last = e;
      if (!transientImport.test(String(e))) throw e;
      (window as any).__brainPhase?.('import_retry', String(attempt + 1) + ': ' + String(e));
      if (attempt < 3) await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
    }
  }
  throw last;
}
`;

const HARNESS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';
${RETRY_IMPORT}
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
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    if (cmd === 'plugin:window|is_maximized') return false;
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
const waitUntil = createWaitUntil({ timeoutMs: 4500 });

function findButton(scope: ParentNode, text: string): HTMLButtonElement {
  const btn = [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === text || b.getAttribute('aria-label') === text);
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
    await retryImport(() => import('/src/next3/patches/before.css'));
    await retryImport(() => import('/src/next3/styles.css'));
    await retryImport(() => import('/src/next3/patches/after.css'));
    await retryImport(() => import('/src/next3/pulido.css'));
    await retryImport(() => import('/src/next3/hilos.css'));
    const [
      { render },
      { appActions },
      { RealBackend },
      { createApp },
      { Flow },
      { Workspace },
    ] = await Promise.all([
      retryImport(() => import('solid-js/web')),
      retryImport(() => import('/src/app/store.ts')),
      retryImport(() => import('/src/next3/data/real.ts')),
      retryImport(() => import('/src/next3/store.ts')),
      retryImport(() => import('/src/next3/views/Flow.tsx')),
      retryImport(() => import('/src/next3/views/Workspace.tsx')),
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
    // Flow abre por la Lista del registro; este recorrido empieza en Flujo.
    findButton(flowBox, 'Flujo').click();

    await waitUntil(
      () => !!flowBox.querySelector('[data-hilo-graph-node="task"][data-task-id="T-30"]'),
      'tareas montadas en Flujo',
    );
    reportPhase('mounted');

    // 1. Ausencia de T-11 y T-14 falsos en decisiones de modo real (solo T-30 bloqueada)
    const decisionIds = [...flowBox.querySelectorAll<HTMLElement>('[data-decision-id]')].map(el => el.dataset.decisionId);
    assert(JSON.stringify(decisionIds) === JSON.stringify(['T-30']), 'decisiones reales esperadas [T-30], obtenido: ' + JSON.stringify(decisionIds));

    // 2. Paridad de dominio entre Flujo, el mapa y Árbol (raíz + hijo + nieto + delegaciones + artifact)
    const graphTaskIds = [...flowBox.querySelectorAll<HTMLElement | SVGElement>('[data-hilo-graph-node="task"]')].map(el => el.dataset.taskId);
    findButton(flowBox, 'Árbol').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="arbol"]'), 'vista Árbol activa');
    findButton(flowBox, 'Ver como mapa').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="mapa"]'), 'mapa de hilos activo');
    const graphSessionIds = [...flowBox.querySelectorAll<HTMLElement | SVGElement>('[data-hilo-graph-node="session"]')].map(el => el.dataset.sessionId);
    const graphArtIds = [...flowBox.querySelectorAll<HTMLElement | SVGElement>('[data-hilo-graph-node="artifact"]')].map(el => el.dataset.artifactId);
    assert(JSON.stringify(graphSessionIds) === JSON.stringify(['101', '102', '103']), 'sesiones en grafo: ' + JSON.stringify(graphSessionIds));
    assert(JSON.stringify(graphTaskIds) === JSON.stringify(['T-11', 'T-14', 'T-30']), 'tareas en grafo: ' + JSON.stringify(graphTaskIds));
    assert(JSON.stringify(graphArtIds) === JSON.stringify(['scr-a']), 'artifacts en grafo: ' + JSON.stringify(graphArtIds));
    const graphArtEdges = flowBox.querySelectorAll('[data-hilo-edge="artifact"]').length;
    assert(graphArtEdges === 0, 'en modo real no debe haber aristas artificiales de sesión a artifact, obtenido: ' + graphArtEdges);

    findButton(flowBox, 'Ver como lista').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="arbol"]'), 'vista Árbol activa');
    const treeSessionIds = [...flowBox.querySelectorAll<HTMLElement>('[data-hilo-tree-node="session"]')].map(el => el.dataset.sessionId);
    const treeTaskIds = [...flowBox.querySelectorAll<HTMLElement>('[data-hilo-tree-node="task"]')].map(el => el.dataset.taskId);
    const treeArtIds = [...flowBox.querySelectorAll<HTMLElement>('[data-hilo-tree-node="artifact"]')].map(el => el.dataset.artifactId);
    assert(JSON.stringify(treeSessionIds) === JSON.stringify(graphSessionIds), 'paridad sesiones árbol vs grafo');
    assert(JSON.stringify([...treeTaskIds].sort()) === JSON.stringify([...graphTaskIds].sort()), 'paridad tareas árbol vs grafo');
    assert(JSON.stringify(treeArtIds) === JSON.stringify(graphArtIds), 'paridad artifacts árbol vs grafo');

    // 3. Navegación al ID exacto desde la ficha, en Árbol (nieto 103) y en el mapa (hijo 102) + migas en Workspace
    const abrirFicha = async (sid: string) => { await waitUntil(() => !!flowBox.querySelector('[data-detail-kind="session"][data-detail-id="' + sid + '"]'), 'ficha de ' + sid); findButton(flowBox.querySelector('[data-detail-kind="session"]')!, 'Abrir conversación').click(); };
    const nietoBtn = flowBox.querySelector<HTMLButtonElement>('[data-hilo-tree-node="session"][data-session-id="103"]')!;
    nietoBtn.click();
    await abrirFicha('103');
    await waitUntil(() => app.sessionId() === '103', 'navegación a nieto 103 desde Árbol');
    await waitUntil(
      () => !!wsBox.querySelector('[data-hilo-crumb="101"]') && !!wsBox.querySelector('[data-hilo-crumb="102"]'),
      'migas de Workspace muestran raíz 101 e hijo 102 para nieto 103',
    );

    findButton(flowBox, 'Ver como mapa').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="mapa"]'), 'regreso al mapa');
    const hijoNode = flowBox.querySelector<SVGGElement>('[data-hilo-graph-node="session"][data-session-id="102"]')!;
    hijoNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await abrirFicha('102');
    await waitUntil(() => app.sessionId() === '102', 'navegación a hijo 102 desde el mapa');

    const artNode = flowBox.querySelector<SVGGElement>('[data-hilo-graph-node="artifact"][data-artifact-id="scr-a"]')!;
    artNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitUntil(() => !!flowBox.querySelector('[data-detail-kind="artifact"][data-detail-id="scr-a"]'), 'inspector muestra artifact scr-a');
    const artDetail = flowBox.querySelector('[data-detail-kind="artifact"][data-detail-id="scr-a"]')!;
    assert(artDetail.querySelector('h3')?.textContent?.trim() === 'Revisión', 'en modo real Flow titula el bloque como Revisión');
    const artChips = [...artDetail.querySelectorAll('.ver code')].map(el => el.textContent?.trim());
    assert(JSON.stringify(artChips) === JSON.stringify(['r2']), 'en modo real Flow muestra solo la revisión actual [r2]: ' + JSON.stringify(artChips));

    // 4. Fallo de creación de subhilo en Workspace no envía al hijo anterior (102)
    state.failSubsession = true;
    // Con poco ancho la columna de contexto empieza cerrada: se pide desde el menú de la sesión.
    const { accionesSesion } = await import('/src/next3/data/accionesSesion.ts');
    accionesSesion(app, app.session()!, 'cabecera').find((x: any) => x.nombre === 'Nuevo hilo')!.hacer();
    await waitUntil(() => !!wsBox.querySelector('form.thread-form'), 'formulario Nuevo hilo abierto');
    const form = wsBox.querySelector<HTMLFormElement>('form.thread-form')!;
    const formStyle = getComputedStyle(form);
    const formRect = form.getBoundingClientRect();
    assert(
      formStyle.display !== 'none' && formStyle.visibility !== 'hidden',
      'formulario Nuevo hilo debe ser visible por CSS (display=' + formStyle.display + ', visibility=' + formStyle.visibility + ')',
    );
    assert(
      formRect.width > 0 && formRect.height > 0,
      'formulario Nuevo hilo debe tener caja visible (' + formRect.width + 'x' + formRect.height + ')',
    );
    const input = form.querySelector<HTMLInputElement>('input[name="tt"]')!;
    const inputRect = input.getBoundingClientRect();
    assert(
      inputRect.width > 0 && inputRect.height > 0,
      'campo de título del formulario Nuevo hilo debe ser visible (' + inputRect.width + 'x' + inputRect.height + ')',
    );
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
    await abrirFicha('202');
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
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Hilos + Flow UI Mount Harness',
      reportTimeoutMs: 14_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });

const SPLIT_HARNESS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';
${RETRY_IMPORT}
// Monta Flow.tsx + Workspace.tsx reales en Chromium headless para verificar Abrir en split (RF-09/RF-08/CA-04).
// Instala __TAURI_INTERNALS__ (con metadata de ventana para Windows CI) ANTES de los imports dinámicos.
localStorage.clear();
const state = {
  stopCalls: [] as { cmd: string; args: any }[],
  sendCalls: [] as { sessionId: number; text: string }[],
  sessionsByProject: {
    A: [
      { id: 101, project: 'A', engine: 'claude', title: 'Raíz A', status: 'activa', parentSession: null },
      { id: 102, project: 'A', engine: 'claude', title: 'Hijo A', status: 'esperando', parentSession: 101 },
      { id: 103, project: 'A', engine: 'codex', title: 'Nieto A', status: 'trabajando', parentSession: 102 },
      { id: 104, project: 'A', engine: 'claude', title: 'Hilo 4', status: 'activa', parentSession: 101 },
      { id: 105, project: 'A', engine: 'codex', title: 'Hilo 5', status: 'activa', parentSession: 101 },
      { id: 106, project: 'A', engine: 'claude', title: 'Hilo 6', status: 'activa', parentSession: 101 },
      { id: 107, project: 'A', engine: 'codex', title: 'Hilo 7', status: 'activa', parentSession: 101 },
    ],
    B: [
      { id: 201, project: 'B', engine: 'claude', title: 'Raíz B', status: 'activa', parentSession: null },
      { id: 202, project: 'B', engine: 'codex', title: 'Hijo B', status: 'trabajando', parentSession: 201 },
    ],
  } as Record<string, any[]>,
  tasksByProject: {
    A: [
      { id: 14, parentId: null, title: 'Revisión en marcha', goal: 'g14', criteria: 'c14', phase: 'running', status: 'running', createdAt: Date.now() - 25 * 6e4, updatedAt: Date.now() - 5 * 6e4, waitingFor: [], sessions: [{ id: 103, engine: 'codex' }] },
      { id: 30, parentId: null, title: 'Permiso real A', goal: 'g30', criteria: '', phase: 'waiting_permission', status: 'blocked', createdAt: Date.now() - 10 * 6e4, updatedAt: Date.now() - 2 * 6e4, waitingFor: [], sessions: [{ id: 102, engine: 'claude' }] },
    ],
    B: [
      { id: 40, parentId: null, title: 'Tarea B', goal: 'g40', criteria: '', phase: 'running', status: 'running', createdAt: Date.now() - 15 * 6e4, updatedAt: Date.now() - 1 * 6e4, waitingFor: [], sessions: [{ id: 202, engine: 'codex' }] },
    ],
  } as Record<string, any[]>,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    if (cmd === 'plugin:window|is_maximized') return false;
    if (cmd === 'session_stop' || cmd === 'session_cancel' || cmd === 'session_abort') {
      state.stopCalls.push({ cmd, args });
      return null;
    }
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
      case 'session_send':
        state.sendCalls.push({ sessionId: args.sessionId, text: args.text ?? '' });
        return null;
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'design_list':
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
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const waitUntil = createWaitUntil({ timeoutMs: 5000, ignoreErrors: true });
function findButton(scope: ParentNode, text: string): HTMLButtonElement {
  const btn = [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === text || b.getAttribute('aria-label') === text);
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
    reportPhase('split_entry_started');
    const [
      { render },
      { appActions },
      { RealBackend },
      { createApp },
      { Flow },
      { Workspace },
      { requestSplitSession },
      { MenuFlotante },
    ] = await Promise.all([
      retryImport(() => import('solid-js/web')),
      retryImport(() => import('/src/app/store.ts')),
      retryImport(() => import('/src/next3/data/real.ts')),
      retryImport(() => import('/src/next3/store.ts')),
      retryImport(() => import('/src/next3/views/Flow.tsx')),
      retryImport(() => import('/src/next3/views/Workspace.tsx')),
      retryImport(() => import('/src/next3/data/chatSplits.ts')),
      retryImport(() => import('/src/next3/ui/Menu.tsx')),
    ]);
    reportPhase('split_imports_done');

    const backend = new RealBackend();
    const app = createApp(backend);
    await app.boot();
    await appActions.selectProject('A');
    await app.openSession('101', 'A');
    reportPhase('split_boot_done');

    const root = document.getElementById('root')!;
    render(() => (
      <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', height: '100%' }}>
        <div id="ws-box"><Workspace app={app} compact={false} /></div>
        <div id="flow-box"><Flow app={app} /></div><MenuFlotante />
      </div>
    ), root);

    const flowBox = root.querySelector('#flow-box')!;
    const wsBox = root.querySelector('#ws-box')!;
    // Flow abre por la Lista del registro; este recorrido empieza en Flujo.
    findButton(flowBox, 'Flujo').click();
    // «Abrir al lado» está en el clic derecho de cada nodo.
    const alLado = async (sel: string, datos: string) => {
      const nodo = flowBox.querySelector<HTMLElement>(sel); assert(nodo, 'nodo ' + sel);
      nodo.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
      await waitUntil(() => !!document.querySelector('.menu-f ' + datos), 'Abrir al lado en ' + sel);
      document.querySelector<HTMLButtonElement>('.menu-f ' + datos)!.click();
    };
    const panes = () => [...wsBox.querySelectorAll<HTMLElement>('.cs-pane')];
    const paneSessions = () => panes().map(p => p.dataset.session);
    const closeAllSplits = async () => {
      while (panes().length > 1) {
        const last = panes()[panes().length - 1];
        (last.querySelector('[data-close-pane]') as HTMLButtonElement).click();
        await wait(25);
      }
      await waitUntil(() => panes().length === 0, 'vuelta a panel único');
    };

    await waitUntil(
      () => !!flowBox.querySelector('[data-hilo-graph-node="task"][data-task-id="T-30"]') && !!wsBox.querySelector('.composer'),
      'Flow y Workspace montados en proyecto A',
    );
    assert(panes().length === 0, 'arranca en panel único');

    // 1. Abrir en split desde Árbol (sesión 103) -> 2 paneles con compositores independientes sobre sesiones canónicas.
    findButton(flowBox, 'Árbol').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="arbol"]'), 'vista Árbol activa');
    await alLado('[data-hilo-tree-node="session"][data-session-id="103"]', '[data-open-split="session"][data-open-split-view="arbol"][data-session-id="103"]');
    await waitUntil(() => panes().length === 2 && paneSessions().join(',') === '101,103' && app.sessionId() === '103', 'split desde Árbol abre 101 y 103: ' + paneSessions().join(','));
    assert(wsBox.querySelectorAll('.cs-pane .composer').length === 2, '2 compositores independientes montados desde Árbol');
    assert(app.w.sessions.filter(s => s.id === '103').length === 1, 'no se duplica la sesión canónica 103');
    const ta101 = panes().find(p => p.dataset.session === '101')!.querySelector<HTMLTextAreaElement>('.composer textarea')!;
    const ta103 = panes().find(p => p.dataset.session === '103')!.querySelector<HTMLTextAreaElement>('.composer textarea')!;
    ta101.value = 'Borrador 101'; ta101.dispatchEvent(new Event('input', { bubbles: true }));
    ta103.value = 'Borrador 103'; ta103.dispatchEvent(new Event('input', { bubbles: true }));
    assert(ta101.value === 'Borrador 101' && ta103.value === 'Borrador 103', 'compositores mantienen borradores aislados');
    reportPhase('split_tree_ok');

    // 2. Abrir en split desde Grafo (Flujo): tarea T-30 (sesión dueña 102) y sesión 104.
    await closeAllSplits();
    await app.openSession('101', 'A');
    await waitUntil(() => app.sessionId() === '101', 'sesión activa 101 antes de Grafo');
    findButton(flowBox, 'Flujo').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="flujo"]'), 'vista Flujo activa');
    await alLado('[data-hilo-graph-node="task"][data-task-id="T-30"]', '[data-open-split="task"][data-open-split-view="flujo"][data-task-id="T-30"]');
    await waitUntil(() => panes().length === 2 && paneSessions().join(',') === '101,102' && app.sessionId() === '102', 'split desde tarea en Grafo abre 101 y 102: ' + paneSessions().join(','));
    assert(wsBox.querySelectorAll('.cs-pane .composer').length === 2, '2 compositores independientes desde Grafo');
    reportPhase('split_graph_ok');

    // 3. Abrir en split desde Inspector (tarea T-14 -> sesión 103) y cerrar panel sin detener run activo.
    await closeAllSplits();
    await app.openSession('101', 'A');
    await waitUntil(() => app.sessionId() === '101', 'sesión activa 101 antes de Inspector');
    const taskNode14 = flowBox.querySelector<SVGGElement>('[data-hilo-graph-node="task"][data-task-id="T-14"]')!;
    taskNode14.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitUntil(() => !!flowBox.querySelector('[data-detail-kind="task"][data-detail-id="T-14"]'), 'inspector muestra T-14');
    // De la ficha de la tarea a la de su hilo, y de ahí al lado.
    flowBox.querySelector<HTMLButtonElement>('[data-detail-kind="task"] [data-hilo="103"]')!.click();
    await waitUntil(() => !!flowBox.querySelector('[data-detail-kind="session"][data-detail-id="103"]'), 'ficha del hilo 103');
    flowBox.querySelector<HTMLButtonElement>('[data-open-split="session"][data-open-split-view="inspector"][data-session-id="103"]')!.click();
    await waitUntil(() => panes().length === 2 && paneSessions().join(',') === '101,103' && app.sessionId() === '103', 'split desde Inspector abre 101 y 103: ' + paneSessions().join(','));

    // Marca run activo en 103 y cierra su panel: no debe detener ni alterar el run.
    app.setW('sessions', s => s.id === '103', 'state', 'running');
    const pane103 = panes().find(p => p.dataset.session === '103')!;
    (pane103.querySelector('[data-close-pane]') as HTMLButtonElement).click();
    await waitUntil(() => panes().length === 0, 'panel 103 cerrado');
    assert(state.stopCalls.length === 0, 'cerrar panel no invoca stop/cancel en backend');
    assert(app.w.sessions.find(s => s.id === '103')?.state === 'running', 'el run activo de 103 sigue en marcha tras cerrar su panel');
    assert(!app.toasts.some(t => /deten/i.test(t.title)), 'cerrar panel no emite aviso de detención');
    reportPhase('split_inspector_and_close_ok');

    // 4. Límite de 6 paneles con aviso explícito mediante toast y sin perder paneles previos.
    findButton(flowBox, 'Árbol').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="arbol"]'), 'Árbol para el mapa');
    findButton(flowBox, 'Ver como mapa').click();
    await waitUntil(() => !!flowBox.querySelector('[data-hilos-view="mapa"]'), 'mapa activo');
    for (const sid of ['102', '103', '104', '105', '106']) {
      await alLado('[data-hilo-graph-node="session"][data-session-id="' + sid + '"]', '[data-open-split="session"][data-open-split-view="mapa"][data-session-id="' + sid + '"]');
      await waitUntil(() => paneSessions().includes(sid), 'panel abierto para ' + sid);
    }
    assert(panes().length === 6, '6 paneles abiertos antes del tope: ' + panes().length);
    const beforeLimit = paneSessions().join(',');
    await alLado('[data-hilo-graph-node="session"][data-session-id="107"]', '[data-open-split="session"][data-session-id="107"]');
    await waitUntil(() => app.toasts.some(t => /6 paneles/i.test(t.title)), 'toast explícito al alcanzar el límite de 6 paneles');
    assert(panes().length === 6 && paneSessions().join(',') === beforeLimit, 'no pierde ni altera los 6 paneles previos');
    reportPhase('split_max_panes_ok');

    // 5. Descarte de intención obsoleta al cambiar de proyecto A -> B -> A.
    await closeAllSplits();
    await appActions.selectProject('B');
    await waitUntil(() => !!flowBox.querySelector('[data-project-id="B"]'), 'cambio a proyecto B');
    requestSplitSession('A', '103');
    await wait(60);
    await appActions.selectProject('A');
    await waitUntil(() => !!flowBox.querySelector('[data-project-id="A"]'), 'regreso a proyecto A');
    await wait(80);
    assert(panes().length === 0, 'la intención obsoleta de A se descartó durante A -> B -> A y no abre split al volver');
    reportPhase('split_stale_discard_ok');

    await sendReport('PASS');
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('split_cases_failed', err?.message || String(err));
    await sendReport(msg);
  }
})();
`;

test('RF-09/RF-08/CA-04: Abrir en split desde Árbol, Grafo e Inspector, tope de 6 paneles, A->B->A y cierre sin detener run',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: SPLIT_HARNESS_TSX,
      title: 'Hilos + Flow Abrir en Split Mount Harness',
      reportTimeoutMs: 35_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
