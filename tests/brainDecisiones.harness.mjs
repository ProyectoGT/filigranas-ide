// Arnés de integración real para RealBackend.decideProposal + appActions.decideBrainInference + projectLoadGuard.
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

const fixture = (globalThis.fixture = {
  decideMode: 'ok',
  decideDeferred: null,
  decideCalls: [],
  searchCalls: [],
  inferencesByProject: {
    A: [{ id: 7, draft: { kind: 'decision', title: 'Propuesta A', body: 'Detalle A' } }],
    B: [{ id: 9, draft: { kind: 'decision', title: 'Propuesta B', body: 'Detalle B' } }],
  },
  entriesByProject: { A: [], B: [] },
});

const stubs = new Map([
  ['src/permissionJournal.ts', 'export const permissionJournal = { record: () => {}, entries: () => [], hydrate: async () => {}, clear: () => {} };'],
  ['src/app/codexSessions.ts', 'export const codexRespond = async () => {}; export const isCodexRequest = () => false; export const openCodexSession = async () => {};'],
  ['src/app/control/controlStore.ts', 'export const controlActions = {}; export const pendingAttention = () => []; export const attentionProject = () => null;'],
  ['src/next3/data/composer.ts', 'export const insertInto = () => {}; export const send = async () => {};'],
  ['src/next3/data/quota.ts', 'export const startQuota = () => {};'],
  ['src/next3/data/sessionConfig.ts', 'export const createConfigured = () => {}; export const effortOf = () => "Medio"; export const engineLabel = x => x;'],
  ['src/next3/ui/editor.ts', 'export const persistDrafts = () => {};'],
  ['src/unifiedDiff.ts', 'export const unifiedDiff = () => ({ rows: [] });'],
  ['src/ipc.ts', `
const f = globalThis.fixture;
const emptyList = async () => [];
export const api = { listDir: emptyList, openWorktree: async () => {} };
export const brain = {
  links: emptyList,
  memoryLinks: emptyList,
  canvas: async () => null,
  saveCanvas: async () => {},
  link: async () => {},
  unlink: async () => {},
  save: async () => ({ id: 1 }),
  forget: async () => {},
  inferences: async (p) => [...(f.inferencesByProject[p] ?? [])],
  search: async (p, q) => { f.searchCalls.push({ project: p, query: q }); return [...(f.entriesByProject[p] ?? [])]; },
  decide: async (p, id, approve, share) => {
    f.decideCalls.push({ project: p, id, approve, share });
    if (f.decideMode === 'fail') throw new Error('brain_decide_failed');
    if (f.decideMode === 'defer') {
      return new Promise((resolve, reject) => { f.decideDeferred = { resolve, reject }; });
    }
    if (approve) {
      f.entriesByProject[p] = [...(f.entriesByProject[p] ?? []), { id: 100 + id, title: 'Confirmada ' + id, body: 'OK', kind: 'decision', updated: 1 }];
      return 100 + id;
    }
    return null;
  },
};
export const sessions = { list: emptyList };
export const git = { status: async () => null, log: emptyList, branchInventory: async () => null };
export const gitOps = {};
export const githubPr = { listRepo: async () => ({ authenticated: true, error: null, pulls: [] }) };
export const pr = {};
export const cancelReview = async () => {};
export const tasks = { flow: async () => ({ tasks: [], plans: [] }) };
export const flowRuntime = {};
export const localServices = { list: emptyList };
export const dockerContainers = { list: async () => ({ status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} }) };
export const jevDecisionsList = emptyList;
export const contextManifestsList = emptyList;
export const design = { list: emptyList };
export const engineering = { snapshot: async () => null };
export const inbox = { list: emptyList };
export const h3Admission = { supervisionSnapshot: async () => null };
export const coolify = { listLinks: emptyList };
export const jev = {};
export const larry = {};
export const providers = {};
export const remotePairing = {};
export const sandboxes = { list: emptyList };
export const workSessions = { current: async () => null };
export const updateCheck = async () => null;
export const automation = { status: async () => ({ globalPaused: false, halted: false }), halt: async halted => ({ halted, automationsPaused: halted, runs: [], results: [] }) };
`],
]);

registerHooks({
  resolve(spec, ctx, next) {
    let url;
    if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
      url = new URL(spec, ctx.parentURL);
      if (!existsSync(fileURLToPath(url)) && existsSync(fileURLToPath(url) + '.ts')) url = new URL(url.href + '.ts');
    } else if (spec.startsWith('file:')) url = new URL(spec);
    if (url) {
      const p = fileURLToPath(url);
      const rel = relative(repo, p);
      const key = rel.startsWith('..') ? null : rel.split(sep).join('/');
      if (key && stubs.has(key)) {
        return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(key)), shortCircuit: true };
      }
      if (p.endsWith('.ts')) return { url: url.href, shortCircuit: true };
    }
    return next(spec, ctx);
  },
});

const { appState, appActions } = await import(pathToFileURL(repo + '/src/app/store.ts'));
const { RealBackend } = await import(pathToFileURL(repo + '/src/next3/data/real.ts'));
const backend = new RealBackend();

await appActions.selectProject('A');
assert.equal(appState.brainInferences.length, 1);
assert.equal(appState.brainInferences[0].id, 7);

// 1. Nota inválida no llama a IPC y devuelve false.
assert.equal(await backend.decideProposal('42', true), false);
assert.equal(await backend.decideProposal('inf-nan', true), false);
assert.equal(fixture.decideCalls.length, 0);

// 2. Fallo de IPC: decideProposal devuelve false, conserva la inferencia y emite toast de error (nunca ok).
fixture.decideMode = 'fail';
const toastsBeforeFail = appState.toasts.length;
const okFail = await backend.decideProposal('inf-7', true, false);
assert.equal(okFail, false);
assert.equal(appState.brainInferences.length, 1, 'la propuesta se conserva tras fallo');
assert.equal(appState.brainInferences[0].id, 7);
const failToasts = appState.toasts.slice(toastsBeforeFail);
assert.equal(failToasts.length, 1);
assert.equal(failToasts[0].kind, 'error');

// 3. Reintento con éxito en el mismo contexto: devuelve true, retira inferencia, refresca búsqueda y emite toast ok.
fixture.decideMode = 'ok';
const toastsBeforeOk = appState.toasts.length;
const eventos = [];
const dejar = backend.subscribe(e => { if (e.type === 'desenlace') eventos.push(e); });
const okRetry = await backend.decideProposal('inf-7', true, true);
assert.equal(okRetry, true);
await new Promise(r => setTimeout(r, 10)); // el refresco sigue tras confirmar
dejar();
assert.deepEqual(eventos, [{ type: 'desenlace', projectId: 'A', noteId: 'inf-7', desenlace: 'aceptada', entrada: 107 }], 'el aviso lleva el ID que devolvió el núcleo');
assert.equal(appState.brainInferences.length, 0, 'la propuesta confirmada se retira');
assert.ok(appState.brainEntries.some(e => e.id === 107), 'recuerdo confirmado cargado');
assert.equal(fixture.decideCalls.at(-1).share, true);
const okToasts = appState.toasts.slice(toastsBeforeOk);
assert.equal(okToasts.length, 1);
assert.equal(okToasts[0].kind, 'ok');

// 4. Cambio de proyecto A -> B mientras brain.decide está en vuelo: no contamina B ni muestra toast de A en B.
fixture.inferencesByProject.A = [{ id: 8, draft: { kind: 'decision', title: 'Propuesta A2', body: 'Detalle A2' } }];
await appActions.selectProject('A');
assert.equal(appState.brainInferences[0].id, 8);
fixture.decideMode = 'defer';
const searchCountBeforeAB = fixture.searchCalls.length;
const pendingAB = backend.decideProposal('inf-8', false, false);
await appActions.selectProject('B');
assert.equal(appState.activeProject, 'B');
assert.equal(appState.brainInferences[0].id, 9);
const toastsBeforeResolveAB = appState.toasts.length;
fixture.decideDeferred.resolve(null);
assert.equal(await pendingAB, true);
assert.equal(appState.brainInferences.length, 1, 'las inferencias de B permanecen intactas');
assert.equal(appState.brainInferences[0].id, 9);
assert.equal(appState.toasts.length, toastsBeforeResolveAB, 'no se muestra toast tardío de A en B');
assert.equal(fixture.searchCalls.length, searchCountBeforeAB + 1, 'solo corrió el search de selectProject(B), no el tardío de A');

// 5. Cambio A -> B -> A durante brain.decide en vuelo: respuesta tardía de generación anterior no muta la nueva visita a A.
await appActions.selectProject('A');
assert.equal(appState.brainInferences[0].id, 8);
fixture.decideMode = 'defer';
const pendingABA = backend.decideProposal('inf-8', false, false);
await appActions.selectProject('B');
await appActions.selectProject('A');
assert.equal(appState.activeProject, 'A');
assert.equal(appState.brainInferences[0].id, 8);
const toastsBeforeResolveABA = appState.toasts.length;
const searchBeforeResolveABA = fixture.searchCalls.length;
fixture.decideDeferred.resolve(null);
assert.equal(await pendingABA, true);
assert.equal(appState.brainInferences.length, 1, 'respuesta tardía tras A->B->A no muta la generación nueva de A');
assert.equal(appState.toasts.length, toastsBeforeResolveABA, 'no se muestra toast obsoleto tras A->B->A');
assert.equal(fixture.searchCalls.length, searchBeforeResolveABA, 'no se relanza searchBrain obsoleto tras A->B->A');

// 6. A -> B -> A con una aceptación: la visita nueva retira la propuesta y muestra el recuerdo creado, sin toast obsoleto.
fixture.decideMode = 'defer';
const aceptada = backend.decideProposal('inf-8', true, false);
await appActions.selectProject('B');
await appActions.selectProject('A');
fixture.entriesByProject.A.push({ id: 108, title: 'Confirmada 8', body: 'OK', kind: 'decision', updated: 1 });
const toastsAntes = appState.toasts.length;
fixture.decideDeferred.resolve(108);
assert.equal(await aceptada, true);
await new Promise(r => setTimeout(r, 10));
assert.equal(appState.brainInferences.length, 0);
assert.ok(appState.brainEntries.some(e => e.id === 108));
assert.equal(appState.toasts.length, toastsAntes);

console.log('ok');
process.exit(0);
