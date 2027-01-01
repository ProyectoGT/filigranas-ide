// UX-37 / RF-03 / RF-01 / RF-27 / CA-04:
// Tubería real de `reasoning` (sessionProtocol -> events -> app/store -> next3/data/real),
// proyección de `Session.paused` y precedencia de ajustes `sesión > proyecto > global`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

/**
 * Ejecuta un escenario contra los módulos reales (SolidJS en modo cliente) con IPC controlado
 * y sin tocar el disco ni perfiles reales.
 */
function runRealScenario(scriptBody: string, initialStorage: Record<string, string> = {}) {
  const bootstrap = `
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = process.cwd().replace(/[\\\\/]$/, '');
const mem = new Map(${JSON.stringify(Object.entries(initialStorage))});
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.setInterval = () => 0;
globalThis.clearInterval = () => {};

const ipc = globalThis.__IPC_MOCK__ = {
  calls: [],
  permByProject: { '/proj-a': 'auto', '/proj-b': 'readonly' },
  permBySession: {},
  failProjectPerm: new Set(),
  deferGetPerm: null,
  deferClaudeOptions: null,
  claudeOptionsResult: { models: [{ id: 'claude-sonnet-4', label: 'Sonnet 4' }, { id: 'claude-opus-4', label: 'Opus 4' }], pinnedModel: null },
  historyBySession: {},
  sessionsByProject: { '/proj-a': [], '/proj-b': [] },
  nextSessionId: 500,
};

const stubs = new Map([
  ['src/app/control/controlStore.ts', 'export const controlActions = { refreshAttention: async () => {}, open: () => {} }; export const pendingAttention = () => []; export const attentionProject = () => null;'],
  ['src/next3/data/quota.ts', 'export const startQuota = () => {};'],
  ['src/next3/ui/editor.ts', 'export const persistDrafts = () => {};'],
  ['src/next3/data/composer.ts', 'export const insertInto = () => {}; export const send = async () => {};'],
  ['src/unifiedDiff.ts', 'export const unifiedDiff = () => ({ rows: [] });'],
  ['src/app/codexSessions.ts', 'export const handleCodexEvent = () => {}; export const codexRespond = async () => {}; export const isCodexRequest = () => false; export const openCodexSession = async () => ({ models: [], pinnedModel: null }); export const codexInfo = () => null;'],
  ['src/ipc.ts', \`
    const m = globalThis.__IPC_MOCK__;
    export const sessions = {
      list: async (project) => m.sessionsByProject[project] ?? [],
      history: async (id) => m.historyBySession[String(id)] ?? [],
      create: async (project, engine) => {
        const id = ++m.nextSessionId;
        const s = { id, project, engine, name: 'S-' + id, providerSession: '', effort: null, worktree: null, branch: null, base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: null };
        m.sessionsByProject[project] = [...(m.sessionsByProject[project] ?? []), s];
        return s;
      },
      send: async (...args) => { m.calls.push(['send', ...args]); },
      pause: async (id) => { m.calls.push(['pause', id]); },
      rename: async (id, title) => { m.calls.push(['rename', id, title]); },
      respond: async (...args) => { m.calls.push(['respond', ...args]); },
      setOption: async (id, key, value) => { m.calls.push(['setOption', id, key, value]); return []; },
      claudeOptions: async (id) => {
        m.calls.push(['claudeOptions', id]);
        if (m.deferClaudeOptions) { const d = m.deferClaudeOptions; m.deferClaudeOptions = null; return await d; }
        return m.claudeOptionsResult;
      },
      getPermissionMode: async (id, project) => {
        m.calls.push(['getPermissionMode', id, project]);
        if (m.deferGetPerm) { const d = m.deferGetPerm; m.deferGetPerm = null; return await d; }
        if (id != null && m.permBySession[String(id)]) return m.permBySession[String(id)];
        if (project && m.failProjectPerm.has(project)) throw new Error('perm read failed ' + project);
        return (project && m.permByProject[project]) || 'ask';
      },
      permissionMode: async (id, mode, project) => {
        m.calls.push(['permissionMode', id, mode, project]);
        if (id != null) m.permBySession[String(id)] = mode;
        return mode;
      },
      gitStatus: async () => ({ branch: 'main', changes: [] }),
      createSubsession: async () => ({ id: 999 }),
      handoff: async () => ({ id: 998 }),
    };
    export const api = {
      workspace: async () => ({ root: '/ws', groups: [], projects: [{ path: '/proj-a', name: 'A', archived: false }, { path: '/proj-b', name: 'B', archived: false }] }),
      homeSummary: async () => [],
      recentSessions: async () => [],
      homeActivity: async () => [],
      systemMetrics: async () => null,
      listDir: async () => [],
      readText: async () => '',
      writeText: async () => {},
      createProject: async () => {},
      revealProject: async () => {},
      openWorktree: async () => {},
    };
    export const git = { status: async () => ({ branch: 'main', changes: [] }), log: async () => [], branchInventory: async () => null, diffTexts: async () => ({ old: '', new: '' }), diffRef: async () => ({ old: '', new: '' }) };
    export const gitOps = { stage: async () => {}, unstage: async () => {} };
    export const tasks = { flow: async () => ({ tasks: [], plans: [] }), save: async () => {}, runs: async () => [] };
    export const flowRuntime = { enqueue: async () => {} };
    export const brain = { search: async () => [], inferences: async () => [], memoryLinks: async () => [], links: async () => [], canvas: async () => null, save: async () => {}, saveCanvas: async () => {}, link: async () => {}, unlink: async () => {}, decide: async () => {}, forget: async () => {} };
    export const localServices = { list: async () => [] };
    export const dockerContainers = { list: async () => ({ status: 'ok', message: null, compose: [], linked: [], unlinked: [] }), action: async () => {} };
    export const jev = { status: async () => ({ codexModels: [] }) };
    export const jevDecisionsList = async () => [];
    export const contextManifestsList = async () => [];
    export const design = { list: async () => [] };
    export const engineering = { snapshot: async () => null };
    export const inbox = { list: async () => [], save: async () => ({}), promoteToTask: async () => ({ taskId: 1 }) };
    export const h3Admission = { supervisionSnapshot: async () => null };
    export const providers = { health: async () => [], probe: async (id) => ({ id, connected: true, observedAt: 1, message: '', config: [], capabilities: null, quotaModel: null, quotaObservedAt: null }) };
    export const sandboxes = { diagnostics: async () => null, list: async () => [] };
    export const workSessions = { current: async () => null };
    export const remotePairing = { serverStatus: async () => null };
    export const larry = { propose: async () => ({ commits: [] }), commit: async () => ({ created: [] }) };
    export const updateCheck = async () => null;
    export const automation = { status: async () => ({ globalPaused: false, halted: false }), halt: async halted => ({ halted, automationsPaused: halted, runs: [], results: [] }) };
    export const githubPr = { listRepo: async () => ({ authenticated: true, error: null, pulls: [] }) };
    export const pr = {};
    export const cancelReview = async () => {};
    export const coolify = { listLinks: async () => [], listDeployments: async () => [] };
    export const coordinator = { pinModel: async () => {} };
  \`],
]);

registerHooks({
  resolve(spec, ctx, next) {
    let url;
    if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
      url = new URL(spec, ctx.parentURL);
      const p = fileURLToPath(url);
      if (!existsSync(p)) {
        if (existsSync(p + '.ts')) url = new URL(url.href + '.ts');
        else if (existsSync(p + '.tsx')) url = new URL(url.href + '.tsx');
      }
    } else if (spec.startsWith('file:')) {
      url = new URL(spec);
    }
    if (url) {
      const p = fileURLToPath(url);
      const rel = relative(repo, p);
      const key = rel.startsWith('..') ? null : rel.split(sep).join('/');
      if (key && stubs.has(key)) {
        return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(key)), shortCircuit: true };
      }
      if (p.endsWith('.ts') || p.endsWith('.tsx')) {
        return { url: url.href, shortCircuit: true };
      }
    }
    return next(spec, ctx);
  },
});

const flush = () => new Promise((r) => setTimeout(r, 15));

${scriptBody}
`;

  const res = spawnSync(
    process.execPath,
    ['--conditions=browser', '--experimental-strip-types', '--input-type=module', '-e', bootstrap],
    { encoding: 'utf8', cwd: process.cwd() },
  );
  assert.equal(res.status, 0, `Escenario falló:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
}

// ---------- 1. UX-37 / RF-03: Tubería real de reasoning ----------

test('UX-37 / RF-03: Claude Code thinking_delta + assistant_final proyecta Message.reasoning sin contaminar Message.text ni inventarlo', () => {
  runRealScenario(`
    const { handleSessionEvent } = await import('./src/app/events.ts');
    const { appActions, appState } = await import('./src/app/store.ts');
    const { RealBackend } = await import('./src/next3/data/real.ts');

    const backend = new RealBackend();
    const events = [];
    backend.subscribe((e) => { if (e.type === 'messages') events.push(e); });

    // Sesión 101: con thinking_delta en streaming y bloque thinking final.
    appActions.startStream('101');
    handleSessionEvent({ id: 101, msg: { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Analizo el diff. ' } } } });
    handleSessionEvent({ id: 101, msg: { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Compruebo tests.' } } } });
    await flush();

    // Durante el razonamiento previo al texto, el mensaje en vivo tiene reasoning y text vacío (sin mezclar).
    const duringThinking = events.filter((e) => e.sessionId === '101').at(-1);
    assert.ok(duringThinking, 'debe emitir actualización durante reasoning_delta');
    assert.equal(duringThinking.streaming, true);
    assert.equal(duringThinking.messages.at(-1)?.reasoning, 'Analizo el diff. Compruebo tests.');
    assert.equal(duringThinking.messages.at(-1)?.text, '');

    // Llegan deltas de texto visible.
    handleSessionEvent({ id: 101, msg: { type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Respuesta limpia.' } } } });
    await flush();
    const duringText = events.filter((e) => e.sessionId === '101').at(-1);
    assert.equal(duringText.messages.at(-1)?.text, 'Respuesta limpia.');
    assert.equal(duringText.messages.at(-1)?.reasoning, 'Analizo el diff. Compruebo tests.');

    // Mensaje final assistant y cierre result.
    handleSessionEvent({
      id: 101,
      msg: {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'Analizo el diff. Compruebo tests.' },
            { type: 'text', text: 'Respuesta limpia.' },
          ],
        },
      },
    });
    handleSessionEvent({ id: 101, msg: { type: 'result', subtype: 'success' } });
    await flush();

    const afterDone = events.filter((e) => e.sessionId === '101').at(-1);
    assert.equal(afterDone.streaming, false);
    assert.equal(afterDone.messages.length, 1);
    assert.equal(afterDone.messages[0].text, 'Respuesta limpia.');
    assert.equal(afterDone.messages[0].reasoning, 'Analizo el diff. Compruebo tests.');
    assert.ok(!afterDone.messages[0].text.includes('Analizo el diff'));
    assert.equal(appState.reasoningBySession['101'] ?? '', '', 'el buffer transitorio debe quedar limpio tras finishStream');

    // Sesión 102: turno SIN razonamiento -> Message.reasoning es undefined (nunca fabricado).
    appActions.startStream('102');
    handleSessionEvent({ id: 102, msg: { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Solo texto.' } } } });
    handleSessionEvent({ id: 102, msg: { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Solo texto.' }] } } });
    handleSessionEvent({ id: 102, msg: { type: 'result', subtype: 'success' } });
    await flush();

    const noReason = events.filter((e) => e.sessionId === '102').at(-1);
    assert.equal(noReason.messages[0].text, 'Solo texto.');
    assert.equal(noReason.messages[0].reasoning, undefined);
    assert.equal('reasoning' in noReason.messages[0], false);
  `);
});

test('UX-37 / RF-03: ACP agent_thought_chunk y herramientas con reasoning proyectan Message.reasoning en vivo y al cerrar', () => {
  runRealScenario(`
    const { handleSessionEvent } = await import('./src/app/events.ts');
    const { appActions, appState } = await import('./src/app/store.ts');
    const { RealBackend } = await import('./src/next3/data/real.ts');

    const backend = new RealBackend();
    const events = [];
    backend.subscribe((e) => { if (e.type === 'messages') events.push(e); });

    // Flujo ACP sin assistant_final: agent_thought_chunk -> agent_message_chunk -> turn_end
    appActions.startStream('201');
    handleSessionEvent({ id: 201, msg: { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Paso ACP 1. ' } } } });
    handleSessionEvent({ id: 201, msg: { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Paso ACP 2.' } } } });
    handleSessionEvent({ id: 201, msg: { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Listo desde ACP.' } } } });
    await flush();

    const live = events.filter((e) => e.sessionId === '201').at(-1);
    assert.equal(live.streaming, true);
    assert.equal(live.messages.at(-1)?.text, 'Listo desde ACP.');
    assert.equal(live.messages.at(-1)?.reasoning, 'Paso ACP 1. Paso ACP 2.');

    handleSessionEvent({ id: 201, msg: { type: 'turn_end' } });
    await flush();

    const done = events.filter((e) => e.sessionId === '201').at(-1);
    assert.equal(done.streaming, false);
    assert.equal(done.messages.length, 1);
    assert.equal(done.messages[0].text, 'Listo desde ACP.');
    assert.equal(done.messages[0].reasoning, 'Paso ACP 1. Paso ACP 2.');
    assert.equal(appState.reasoningBySession['201'] ?? '', '');

    // Claude Code: thinking + tool_use (event.kind === 'tools' con reasoning)
    appActions.startStream('202');
    handleSessionEvent({
      id: 202,
      msg: {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'Leo el archivo antes de editar.' },
            { type: 'tool_use', id: 'tu-1', name: 'Read', input: { file_path: 'src/a.ts' } },
          ],
        },
      },
    });
    handleSessionEvent({ id: 202, msg: { type: 'result', subtype: 'success' } });
    await flush();

    const toolDone = events.filter((e) => e.sessionId === '202').at(-1);
    assert.equal(toolDone.messages[0].reasoning, 'Leo el archivo antes de editar.');
    assert.equal(toolDone.messages[0].tools?.[0]?.id, 'tu-1');
    assert.equal(toolDone.messages[0].text, '');
  `);
});

test('UX-37 / RF-03: loadSessionHistory conserva HistoryTurn.reasoning hacia Message.reasoning', () => {
  runRealScenario(`
    const { appActions } = await import('./src/app/store.ts');
    const { RealBackend } = await import('./src/next3/data/real.ts');

    globalThis.__IPC_MOCK__.historyBySession['301'] = [
      { type: 'user', message: { role: 'user', content: 'Explica el cambio' } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Reviso la arquitectura.' }] } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Aquí tienes la explicación.' }] } },
      { type: 'user', message: { role: 'user', content: 'Ok' } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Sin pensamiento.' }] } },
    ];

    const backend = new RealBackend();
    const msgs = await backend.messages('301');
    assert.equal(msgs.length, 4);
    assert.equal(msgs[1].text, 'Aquí tienes la explicación.');
    assert.equal(msgs[1].reasoning, 'Reviso la arquitectura.');
    assert.equal(msgs[3].text, 'Sin pensamiento.');
    assert.equal(msgs[3].reasoning, undefined);
    assert.equal('reasoning' in msgs[3], false);
  `);
});

// ---------- 2. RF-01: Session.paused en RealBackend ----------

test('RF-01: RealBackend proyecta Session.paused desde CoreSession y re-emite world al cambiar pausa', () => {
  runRealScenario(`
    const { appActions } = await import('./src/app/store.ts');
    const { RealBackend } = await import('./src/next3/data/real.ts');

    globalThis.__IPC_MOCK__.sessionsByProject['/proj-a'] = [
      { id: 1, project: '/proj-a', engine: 'claude', name: 'Activa', providerSession: '', effort: null, worktree: null, branch: null, base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: null },
      { id: 2, project: '/proj-a', engine: 'codex', name: 'Pausada', providerSession: '', effort: null, worktree: null, branch: null, base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: 'esperando usuario', status: null },
    ];

    const backend = new RealBackend();
    const worlds = [];
    backend.subscribe((e) => { if (e.type === 'world') worlds.push(e.world); });

    await appActions.selectProject('/proj-a');
    await flush();

    const w1 = await backend.world();
    const byId1 = Object.fromEntries(w1.sessions.map((s) => [s.id, s]));
    assert.equal(byId1['1'].paused, false);
    assert.equal(byId1['2'].paused, true);

    // Pausar sesión 1 sin esperar al sondeo de 30 s: refreshSessions debe re-emitir world con paused: true.
    const countBefore = worlds.length;
    globalThis.__IPC_MOCK__.sessionsByProject['/proj-a'] = [
      { ...globalThis.__IPC_MOCK__.sessionsByProject['/proj-a'][0], paused: 'pausada manualmente' },
      globalThis.__IPC_MOCK__.sessionsByProject['/proj-a'][1],
    ];
    await appActions.refreshSessions();
    await flush();

    assert.ok(worlds.length > countBefore, 'cambiar s.paused debe disparar emisión reactiva de world');
    const latest = worlds.at(-1);
    assert.equal(latest.sessions.find((s) => s.id === '1')?.paused, true);
  `);
});

// ---------- 3. RF-27: Precedencia sesión > proyecto > global y aislamiento A->B->A ----------

test('RF-27: aislamiento A->B->A de permisos de proyecto y pre-sesión (sin fuga de A a B)', () => {
  runRealScenario(`
    const { appActions } = await import('./src/app/store.ts');
    const cfg = await import('./src/next3/data/sessionConfig.ts');

    // Proyecto A tiene permiso de proyecto 'auto', Proyecto B tiene 'readonly'.
    await appActions.selectProject('/proj-a');
    await cfg.syncBar(null);
    assert.equal(cfg.permOf(null), 'auto', 'proyecto A usa su permiso de proyecto');

    // Usuario elige permiso amplio en A antes de crear sesión, luego cambia a B sin crearla.
    await cfg.pickPerm(null, 'full');
    assert.equal(cfg.permOf(null), 'full');

    // Cambiar a proyecto B cuya lectura de permiso falla -> NO puede heredar ni 'full' ni 'auto' de A.
    globalThis.__IPC_MOCK__.failProjectPerm.add('/proj-b');
    await appActions.selectProject('/proj-b');
    assert.equal(cfg.permOf(null), 'ask', 'al cambiar de proyecto antes de syncBar no debe fugarse el permiso de A');
    await cfg.syncBar(null);
    assert.equal(cfg.permOf(null), 'ask', 'si falla la lectura de B, cae al prudente ask y nunca conserva A');

    // Si B responde correctamente, muestra 'readonly'; al volver a A recupera 'auto'.
    globalThis.__IPC_MOCK__.failProjectPerm.delete('/proj-b');
    await cfg.syncBar(null);
    assert.equal(cfg.permOf(null), 'readonly');

    await appActions.selectProject('/proj-a');
    await cfg.syncBar(null);
    assert.equal(cfg.permOf(null), 'auto');
  `);
});

test('RF-27: ajuste de sesión gana sobre sincronización obsoleta (loadPermissionMode y loadModels)', () => {
  runRealScenario(`
    const { appActions, appState } = await import('./src/app/store.ts');
    const cfg = await import('./src/next3/data/sessionConfig.ts');

    globalThis.__IPC_MOCK__.sessionsByProject['/proj-a'] = [
      { id: 10, project: '/proj-a', engine: 'claude', name: 'S10', providerSession: '', effort: 'low', worktree: null, branch: null, base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: null },
    ];
    await appActions.selectProject('/proj-a');

    // 1) Carrera entre loadPermissionMode (obsoleto devuelve 'ask') y setSessionPermissionMode('auto')
    let resolveStalePerm;
    globalThis.__IPC_MOCK__.deferGetPerm = new Promise((r) => { resolveStalePerm = r; });
    const staleLoad = appActions.loadPermissionMode('10');

    // Mientras la lectura está en vuelo, el usuario fija 'auto' para la sesión 10.
    const ok = await appActions.setSessionPermissionMode('10', 'auto');
    assert.equal(ok, true);
    assert.equal(cfg.permOf('10'), 'auto');

    // Ahora llega la respuesta obsoleta 'ask': NO debe pisar el override de sesión 'auto'.
    resolveStalePerm('ask');
    await staleLoad;
    assert.equal(appState.permModeBySession['10'], 'auto', 'loadPermissionMode obsoleto no debe sobrescribir la elección de sesión');
    assert.equal(cfg.permOf('10'), 'auto');

    // 2) Carrera entre loadModels (obsoleto devuelve pinnedModel: null) y pickModel('claude-opus-4')
    let resolveStaleModels;
    globalThis.__IPC_MOCK__.deferClaudeOptions = new Promise((r) => { resolveStaleModels = r; });
    const staleModels = cfg.loadModels('10', 'claude');

    await cfg.pickModel('10', 'claude', 'claude-opus-4');
    assert.equal(cfg.modelOf('10'), 'claude-opus-4');

    resolveStaleModels({
      models: [{ id: 'claude-sonnet-4', label: 'Sonnet 4' }, { id: 'claude-opus-4', label: 'Opus 4' }],
      pinnedModel: null,
    });
    await staleModels;
    assert.equal(cfg.modelOf('10'), 'claude-opus-4', 'loadModels obsoleto no debe pisar el modelo fijado de la sesión');

    // 3) Precedencia de esfuerzo: sesión > sesión core > global; cambiar global no pisa sesión existente.
    assert.equal(cfg.effortOf('10', 'claude'), 'Bajo', 'toma el effort guardado de la sesión');
    await cfg.pickEffort('10', 'Alto');
    cfg.setNextChoice({ effort: 'Bajo' });
    assert.equal(cfg.effortOf('10', 'claude'), 'Alto', 'cambiar el esfuerzo global no altera el de la sesión');
    assert.equal(cfg.effortOf(null, 'claude'), 'Bajo', 'el ámbito global refleja la nueva elección para sesiones nuevas');
  `);
});

test('RF-27: el permiso full jamás se restaura desde localStorage tras recarga', () => {
  runRealScenario(`
    const cfg = await import('./src/next3/data/sessionConfig.ts');
    assert.equal(cfg.next.perm, null, 'next.perm debe arrancar siempre en null aunque localStorage contenga full');
    assert.equal(cfg.permOf(null), 'ask', 'sin sesión ni proyecto cargado debe permanecer en ask');

    // Incluso tras elegir full y escribir opciones, localStorage nunca debe persistir perm: full.
    await cfg.pickPerm(null, 'full');
    assert.equal(cfg.permOf(null), 'full');
    const saved = JSON.parse(globalThis.localStorage.getItem('fn3.nueva') ?? '{}');
    assert.equal('perm' in saved, false, 'fn3.nueva no debe persistir el campo perm');
  `, {
    'fn3.nueva': JSON.stringify({ engine: 'claude', model: 'claude-opus-4', effort: 'Alto', perm: 'full' }),
  });
});

test('UX-37 / RF-03: ACP replay conserva reasoning por turno y limpia el buffer en reset', () => {
  runRealScenario(`
    const { handleSessionEvent } = await import('./src/app/events.ts');
    const { appState } = await import('./src/app/store.ts');
    const { RealBackend } = await import('./src/next3/data/real.ts');

    const backend = new RealBackend();
    const events = [];
    backend.subscribe((e) => { if (e.type === 'messages') events.push(e); });

    handleSessionEvent({ id: 401, msg: { type: 'replay' } });
    handleSessionEvent({ id: 401, msg: { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Turno 1' } } } });
    handleSessionEvent({ id: 401, msg: { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Pensamiento 1' } } } });
    handleSessionEvent({ id: 401, msg: { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Respuesta 1' } } } });
    handleSessionEvent({ id: 401, msg: { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Turno 2' } } } });
    handleSessionEvent({ id: 401, msg: { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Respuesta 2' } } } });
    handleSessionEvent({ id: 401, msg: { type: 'ready', running: false } });
    await flush();

    const last = events.filter((e) => e.sessionId === '401').at(-1);
    assert.equal(last.streaming, false);
    assert.equal(last.messages.length, 4);
    assert.equal(last.messages[1].text, 'Respuesta 1');
    assert.equal(last.messages[1].reasoning, 'Pensamiento 1');
    assert.equal(last.messages[3].text, 'Respuesta 2');
    assert.equal(last.messages[3].reasoning, undefined);
    assert.equal('reasoning' in last.messages[3], false);
    assert.equal(appState.reasoningBySession['401'] ?? '', '');
  `);
});

test('RF-27: loadPermissionMode y setSessionPermissionMode usan siempre el proyecto dueño de la sesión', () => {
  runRealScenario(`
    const { appActions } = await import('./src/app/store.ts');
    globalThis.__IPC_MOCK__.sessionsByProject['/proj-a'] = [
      { id: 77, project: '/proj-a', engine: 'claude', name: 'S77', providerSession: '', effort: null, worktree: null, branch: null, base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: null },
    ];
    await appActions.selectProject('/proj-a');
    await appActions.selectProject('/proj-b');

    globalThis.__IPC_MOCK__.calls.length = 0;
    await appActions.loadPermissionMode('77');
    await appActions.setSessionPermissionMode('77', 'auto');

    assert.deepEqual(globalThis.__IPC_MOCK__.calls, [
      ['getPermissionMode', 77, '/proj-a'],
      ['permissionMode', 77, 'auto', '/proj-a'],
    ]);
  `);
});
