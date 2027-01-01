// Arnés de FE-05/FE-06: ejecuta createApp y RealBackend reales con el núcleo y el IPC sustituidos.
// Corre en un subproceso con --conditions=browser porque createApp usa efectos de Solid.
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
const fx = globalThis.fixture = {
  sends: [],
  appState: { activeProject: 'A', projects: [{ path: 'A', name: 'A' }], sessions: { '9': { id: 9, project: 'A', engine: 'claude' } }, chatLayout: { root: { kind: 'chat', key: 'main', session: null }, active: 'main' },
    recentSessions: [], permissionsBySession: {}, sendErrBySession: {}, streamingBySession: {}, modelBySession: {}, queuedBySession: {}, turnsBySession: {}, drafts: {}, chipsBySession: {}, effortBySession: {},
    brainEntries: [], brainInferences: [], tasks: [], jevDecisions: [], studioScreens: [], dockerContainers: [], workspaceFiles: [], localServices: [], gitStatus: null, theme: 'dark', contextLoad: { project: 'A', loading: false, failed: [] } },
  appActions: { pushToast: () => {}, appendTurn: () => {}, startStream: () => {}, finishStream: () => {}, removeTurn: () => {}, setSendError: () => {},
    setDraft: (s, t) => { fx.appState.drafts[s] = t; }, setChips: (s, c) => { fx.appState.chipsBySession[s] = c; } },
};
const stubs = new Map([
  ['src/app/store.ts', 'export const appState=globalThis.fixture.appState; export const appActions=globalThis.fixture.appActions;'],
  ['src/app/control/controlStore.ts', 'export const controlActions={}; export const pendingAttention=()=>[]; export const attentionProject=()=>null;'],
  ['src/next3/data/quota.ts', 'export const startQuota=()=>{};'],
  ['src/next3/data/sessionConfig.ts', 'export const createConfigured=()=>{};export const effortOf=()=>"Medio";export const engineLabel=x=>x;'],
  ['src/next3/ui/editor.ts', 'export const persistDrafts=()=>{};'],
  ['src/unifiedDiff.ts', 'export const unifiedDiff=()=>({rows:[]});'],
  ['src/ipc.ts', `const f=globalThis.fixture;
    const none=async()=>[];
    export const brain={links:none,canvas:async()=>null,saveCanvas:async()=>{},link:async()=>{},unlink:async()=>{}};
    export const dockerContainers={list:async()=>({status:'ok',message:null,engine:'docker',composeFiles:[],compose:[],linked:[],unlinked:[],images:[],stats:{}})};
    export const sandboxes={list:none}; export const workSessions={current:async()=>null};
    export const gitOps={}; export const git={log:none,branchInventory:none}; export const githubPr={listRepo:async()=>({pulls:[]})};
    export const sessions={send:async(...a)=>{f.sends.push(a)},interrupt:async()=>{}};
    export const coolify={listLinks:none}; export const flowRuntime={}; export const tasks={}; export const pr={}; export const cancelReview=async()=>{};
    export const api={openWorktree:async()=>{}};`],
]);
registerHooks({ resolve(spec, ctx, next) {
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
} });

const { RealBackend } = await import(pathToFileURL(repo + '/src/next3/data/real.ts'));
const { createApp } = await import(pathToFileURL(repo + '/src/next3/store.ts'));
const { send: composerSend } = await import(pathToFileURL(repo + '/src/next3/data/composer.ts'));
const backend = new RealBackend();
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms));

async function montar(activa, creacion) {
  const world = await backend.world();
  world.sessions = [
    { id: '1', projectId: 'A', agent: 'claude', state: 'idle', title: 'Padre' },
    { id: '2', projectId: 'A', parentId: '1', agent: 'claude', state: 'idle', title: 'Hijo previo' },
  ];
  const estado = { activa }, calls = [];
  const api = { activeProject: () => 'A', activeSession: () => estado.activa, world: async () => world, subscribe: () => () => {},
    openSession: async id => { estado.activa = id; }, createThread: creacion, send: async (id, parts) => { calls.push({ id, parts }); } };
  const app = createApp(api); await app.boot();
  return { app, estado, calls };
}
const tarea = [{ kind: 'text', text: 'Tarea para el hilo nuevo' }];

// FE-05: un fallo al crear (desde el padre o desde un hijo) no envía nada, ni siquiera al hijo anterior.
for (const desde of ['1', '2']) {
  const { app, calls } = await montar(desde, async () => ({ ok: false, error: 'sin cupo' }));
  app.openSession(desde);
  assert.equal(await app.delegateThread('t', 'claude', tarea), false);
  await tick();
  assert.equal(calls.length, 0, `fallo desde ${desde}: cero envíos`);
}

// FE-05: tras el éxito se envía solo al id nuevo aunque la sesión activa cambie durante la espera.
{
  let libera;
  const { app, estado, calls } = await montar('2', () => new Promise(r => { libera = () => r({ ok: true, id: '9' }); }));
  app.openSession('2');
  const hecho = app.delegateThread('t', 'claude', tarea);
  estado.activa = '1';
  libera();
  assert.equal(await hecho, true);
  assert.deepEqual(calls.map(c => c.id), ['9']);
  assert.deepEqual(calls[0].parts, tarea);
}

// FE-06: el hilo y el chat normal emiten el mismo payload, con bloques ordenados y bytes.
{
  const adj = { label: 'foto.png', icon: 'file', kind: 'image', bytes: 3, attachment: { kind: 'file', name: 'foto.png', mime: 'image/png', data: 'AAAA' } };
  const partes = [{ kind: 'text', text: 'mira' }, { kind: 'file', name: 'foto.png', type: 'image', size: '1 KB', ready: adj }, { kind: 'text', text: 'y dime qué es' }];
  const noop = () => {};
  const hooks = { openModel: noop, openPerms: noop, toggleFocus: noop, toggleConsole: noop };
  assert.equal(await composerSend('9', partes.map(x => x.kind === 'text' ? x : { kind: 'file', name: x.name, ready: x.ready }), hooks), true);
  const normal = fx.sends.pop();
  await backend.send('9', partes);
  const hilo = fx.sends.pop();
  assert.deepEqual(hilo, normal);
  assert.ok(hilo[4].length === 1, 'bytes del adjunto enviados');
  assert.equal(hilo[6].length, 3, 'tres bloques en orden texto-imagen-texto');
}
console.log('ok');
process.exit(0);
