// Arnés de integración para Pulso (RF-10, CA-02, CA-04):
// Ejecuta createApp + RealBackend + projectPulso reales con dos proyectos e IPC controlado.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const repo = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.setInterval = () => 0;

const { createStore } = await import('solid-js/store');

const [appState, setAppState] = createStore({
  activeProject: '/repo/alfa',
  projects: [
    { path: '/repo/alfa', name: 'Alfa', archived: false },
    { path: '/repo/beta', name: 'Beta', archived: false },
  ],
  sessions: {
    '10': { id: 10, project: '/repo/alfa', engine: 'claude', name: 'Alfa UI', title: 'Alfa UI', paused: null, status: 'trabajando' },
    '20': { id: 20, project: '/repo/beta', engine: 'codex', name: 'Beta Auth', title: 'Beta Auth', paused: null, status: 'esperando' },
    '21': { id: 21, project: '/repo/beta', engine: 'claude', name: 'Beta Worker', title: 'Beta Worker', paused: null, status: 'trabajando' },
  },
  chatLayout: { root: { kind: 'chat', key: 'main', session: '10' }, active: 'main' },
  recentSessions: [
    { project: '/repo/beta', sessionId: 22, isPm: false, name: 'Beta Pausada', engine: 'codex', closed: false, paused: true, running: false, lastActiveMs: 100 },
  ],
  permissionsBySession: {
    '20': [{ requestId: 'req-beta-1', sessionId: '20', toolName: 'Bash', summary: 'pnpm db:migrate', scope: 'once', receivedAt: '12:00' }],
  },
  sendErrBySession: {},
  streamingBySession: { '10': true, '21': true },
  modelBySession: {},
  queuedBySession: {},
  turnsBySession: {},
  drafts: {},
  chipsBySession: {},
  effortBySession: {},
  brainEntries: [],
  brainInferences: [],
  tasks: [],
  jevDecisions: [],
  studioScreens: [],
  dockerContainers: [],
  workspaceFiles: [],
  localServices: [],
  gitStatus: null,
  theme: 'dark',
  halt: false,
  contextLoad: { project: '/repo/alfa', loading: false, failed: [] },
});

const ipcCalls = [];
const appActions = {
  pushToast: () => {},
  loadSessionHistory: async (sid) => { ipcCalls.push(['loadHistory', sid]); },
  selectProject: async (pid) => {
    ipcCalls.push(['selectProject', pid]);
    setAppState('activeProject', pid);
  },
  openSessionInWorkbench: (sid) => {
    ipcCalls.push(['openSession', sid]);
    setAppState('chatLayout', 'root', 'session', sid);
  },
  respondPermission: async (...args) => {
    ipcCalls.push(['respondPermission', ...args]);
    throw new Error('Navegar desde Pulso no debe responder permisos');
  },
};

globalThis.fixture = { appState, appActions };

const stubs = new Map([
  ['src/app/store.ts', 'export const appState=globalThis.fixture.appState; export const appActions=globalThis.fixture.appActions;'],
  ['src/app/control/controlStore.ts', 'export const controlActions={open:(t,p)=>globalThis.fixture.controlOpen?.(t,p)}; export const pendingAttention=()=>[]; export const attentionProject=()=>null; export const globallyPaused=()=>false;'],
  ['src/next3/data/quota.ts', 'export const startQuota=()=>{};'],
  ['src/next3/data/sessionConfig.ts', 'export const createConfigured=()=>{};export const effortOf=()=>"Medio";export const engineLabel=x=>x;'],
  ['src/next3/ui/editor.ts', 'export const persistDrafts=()=>{};'],
  ['src/unifiedDiff.ts', 'export const unifiedDiff=()=>({rows:[]});'],
  ['src/ipc.ts', `
    const none=async()=>[];
    export const brain={links:none,canvas:async()=>null,saveCanvas:async()=>{},link:async()=>{},unlink:async()=>{}};
    export const dockerContainers={list:async()=>({status:'ok',message:null,engine:'docker',composeFiles:[],compose:[],linked:[],unlinked:[],images:[],stats:{}})};
    export const sandboxes={list:none}; export const workSessions={current:async()=>null};
    export const gitOps={}; export const git={log:none,branchInventory:none}; export const githubPr={listRepo:async()=>({pulls:[]})};
    export const sessions={send:async()=>{throw new Error('no send')},interrupt:async()=>{}};
    export const coolify={listLinks:none}; export const flowRuntime={}; export const tasks={}; export const pr={}; export const cancelReview=async()=>{};
    export const api={openWorktree:async()=>{}};`],
]);

registerHooks({
  resolve(spec, ctx, next) {
    let url;
    if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
      url = new URL(spec, ctx.parentURL);
      if (!existsSync(fileURLToPath(url)) && existsSync(fileURLToPath(url) + '.ts')) url = new URL(url.href + '.ts');
    } else if (spec.startsWith('file:')) url = new URL(spec);
    if (url) {
      const p = fileURLToPath(url), rel = relative(repo, p), key = rel.startsWith('..') ? null : rel.split(sep).join('/');
      if (key && stubs.has(key)) return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(key)), shortCircuit: true };
      if (p.endsWith('.ts')) return { url: url.href, shortCircuit: true };
    }
    return next(spec, ctx);
  },
});

const { RealBackend } = await import(pathToFileURL(repo + '/src/next3/data/real.ts'));
const { createApp } = await import(pathToFileURL(repo + '/src/next3/store.ts'));
const { projectPulso } = await import(pathToFileURL(repo + '/src/next3/data/pulso.ts'));

const backend = new RealBackend();
const app = createApp(backend);
await app.boot();

const readPulso = () => projectPulso({
  projects: app.w.projects.map(p => ({ id: p.id, name: p.name })),
  activeProject: app.projectId(),
  sessions: app.w.sessions,
  attention: app.attention(),
  coreSessions: Object.values(appState.sessions),
  recentSessions: appState.recentSessions,
  permissionsBySession: appState.permissionsBySession,
  sendErrBySession: appState.sendErrBySession,
  streamingBySession: appState.streamingBySession,
  halted: appState.halt,
});

// 1. Con Alfa activo, Pulso proyecta permiso, pausa y ejecución del proyecto inactivo Beta.
const p1 = readPulso();
assert.equal(p1.pendingCount, 2, 'permiso + pausa de Beta');
const betaPerm = p1.requests.find(r => r.kind === 'permission' && r.sessionId === '20');
assert.ok(betaPerm, 'permiso de Beta presente');
assert.equal(betaPerm.projectId, '/repo/beta');
assert.equal(betaPerm.inactiveProject, true);
assert.equal(p1.requests.find(r => r.kind === 'paused' && r.sessionId === '22')?.projectId, '/repo/beta');
assert.deepEqual(p1.activity.map(a => a.sessionId).sort(), ['10', '21']);
assert.equal(p1.activeProjectCount, 2);
assert.deepEqual(p1.threads.map(t => t.sessionId).sort(), ['10', '20', '21', '22']);
assert.equal(p1.threads.find(t => t.sessionId === '22')?.paused, true);
assert.equal(p1.threads.find(t => t.sessionId === '20')?.running, false);

// 2. Navegar al permiso de Beta cambia de proyecto y abre la sesión 20 SIN resolver el permiso.
await app.openSession(betaPerm.sessionId, betaPerm.projectId);
assert.deepEqual(ipcCalls, [['selectProject', '/repo/beta'], ['openSession', '20']]);
assert.equal(app.projectId(), '/repo/beta');
assert.equal(app.sessionId(), '20');
assert.equal(appState.permissionsBySession['20'].length, 1, 'el permiso sigue pendiente tras navegar');

// 3. Actualización sin recargar: entra un error en Alfa (ahora inactivo) y se resuelve el permiso de Beta.
setAppState('permissionsBySession', '20', []);
setAppState('sendErrBySession', '10', true);
setAppState('streamingBySession', '10', false);
const p2 = readPulso();
assert.equal(p2.requests.some(r => r.sessionId === '20' && r.kind === 'permission'), false);
const alfaErr = p2.requests.find(r => r.sessionId === '10' && r.kind === 'error');
assert.ok(alfaErr, 'error en Alfa (inactivo) reflejado sin recargar');
assert.equal(alfaErr.inactiveProject, true);
assert.deepEqual(p2.activity.map(a => a.sessionId), ['21'], 'sesión con error sale de ejecución');

assert.equal(p2.threads.find(t => t.sessionId === '10')?.running, false);
assert.equal(p2.threads.length, p1.threads.length);
console.log('ok');
process.exit(0);
