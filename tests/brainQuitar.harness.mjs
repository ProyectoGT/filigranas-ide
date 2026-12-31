// Arnés de tests/brainQuitar.test.ts (#359): almacén, backend y lienzo reales sobre un núcleo simulado con estado.
// Comprueba los 6 comportamientos exigidos y las precisiones de #359: quitar antes del guardado, tras guardar y al
// recargar (incluido reinicio limpio), fallo de guardado, duplicados antiguos, propuesta viva, recuerdo nuevo y reañadir,
// relaciones sin borrar y aislamiento entre proyectos.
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
const reloj = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...r) => reloj(fn, ms === 700 ? 60 : ms, ...r);
const wait = ms => new Promise(r => reloj(r, ms));

const f = (globalThis.fixture = {
  saveFails: false,
  inferencesFail: false,
  inferencesNull: false,
  searchEmpty: false,
  decideFails: false,
  entryFails: false,
  entryDeferred: null,
  entryCalls: [],
  entriesByIdsFails: false,
  entriesByIdsDeferred: null,
  entriesByIdsCalls: [],
  entriesByIdsActive: 0,
  entriesByIdsMaxActive: 0,
  linkError: null,
  linkDeferred: null,
  linkCalls: [],
  sessionsByProject: {},
  decideCalls: [],
  unlinkCalls: [],
  forgetCalls: [],
  avisos: [],
  n: { inf: 0, entrada: 100, link: 0 },
});
const db = { inferences: [], entries: [], links: [], canvas: {} };
const nuevo = (id, project, title) => ({ id, project, version: 1, title, body: 'Cuerpo ' + id, kind: 'decision', updated: id });

f.brain = {
  inferences: async p => {
    if (f.inferencesFail) throw new Error('inferences_unavailable');
    if (f.inferencesNull) return null;
    // Mismo tope que `src-tauri/src/brain.rs` (`ORDER BY created DESC, id DESC LIMIT 61`).
    return structuredClone(db.inferences.filter(i => i.project === p).slice(-61).reverse());
  },
  search: async p => {
    if (f.searchEmpty) return [];
    // Mismo tope que `src-tauri/src/brain.rs` (`SEARCH_LIMIT = 60`, `ORDER BY updated DESC, id DESC`).
    return structuredClone(
      db.entries
        .filter(e => e.project === p)
        .sort((a, b) => b.updated - a.updated || b.id - a.id)
        .slice(0, 60),
    );
  },
  entry: async (p, id) => {
    f.entryCalls.push({ project: p, id });
    if (f.entryDeferred) await f.entryDeferred.promise;
    if (f.entryFails) throw new Error('entry_io_failed');
    const found = db.entries.find(e => e.project === p && e.id === id);
    if (!found) throw new Error('el recuerdo ya no está disponible en este proyecto');
    return structuredClone(found);
  },
  entriesByIds: async (p, ids) => {
    f.entriesByIdsCalls.push({ project: p, ids: [...ids] });
    f.entriesByIdsActive++;
    if (f.entriesByIdsActive > f.entriesByIdsMaxActive) f.entriesByIdsMaxActive = f.entriesByIdsActive;
    try {
      if (f.entriesByIdsDeferred) await f.entriesByIdsDeferred.promise;
      if (f.entriesByIdsFails) throw new Error('entries_by_ids_failed');
      const wanted = new Set(ids);
      return structuredClone(
        db.entries
          .filter(e => e.project === p && wanted.has(e.id))
          .sort((a, b) => b.updated - a.updated || b.id - a.id),
      );
    } finally {
      f.entriesByIdsActive--;
    }
  },
  decide: async (p, id, approve) => {
    f.decideCalls.push({ project: p, id, approve });
    if (f.decideFails) throw new Error('decide_failed');
    const i = db.inferences.findIndex(x => x.id === id && x.project === p);
    if (i < 0) throw new Error('la inferencia ya no está disponible en este proyecto');
    const [inf] = db.inferences.splice(i, 1);
    if (!approve) return null;
    db.entries.push(nuevo(++f.n.entrada, p, inf.draft.title));
    return f.n.entrada;
  },
  forget: async (p, id) => {
    f.forgetCalls.push({ project: p, id });
    db.entries = db.entries.filter(e => e.id !== id);
    db.links = db.links.filter(l => l.from !== id && l.to !== id);
  },
  links: async p => structuredClone(db.links.filter(l => l.project === p)),
  memoryLinks: async () => [],
  link: async (p, l) => {
    f.linkCalls.push({ project: p, par: `${l.from}>${l.to}` });
    if (f.linkDeferred) await f.linkDeferred.promise;
    if (f.linkError) throw new Error(f.linkError);
    // Misma validación que `src-tauri/src/brain_links.rs` (`save`): rechaza IDs inexistentes.
    if (![l.from, l.to].every(id => db.entries.some(e => e.project === p && e.id === id))) {
      throw new Error('los dos recuerdos deben estar disponibles en este proyecto');
    }
    db.links.push({ ...l, project: p, id: ++f.n.link });
    return f.n.link;
  },
  unlink: async (p, id) => {
    f.unlinkCalls.push({ project: p, id });
    db.links = db.links.filter(l => l.id !== id);
  },
  canvas: async p => db.canvas[p] ?? null,
  saveCanvas: async (p, v) => {
    if (f.saveFails) throw new Error('disco lleno');
    db.canvas[p] = v;
  },
};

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
export const brain = f.brain;
export const sessions = { list: async p => structuredClone(f.sessionsByProject[p] ?? []) };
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
const { createApp } = await import(pathToFileURL(repo + '/src/next3/store.ts'));
const { isProposalCard } = await import(pathToFileURL(repo + '/src/brainCanvasModel.ts'));
const pure = await import(pathToFileURL(repo + '/src/next3/data/pure.ts'));
const quitarTarjeta = pure.quitarTarjeta ?? ((cv, id) => ({
  ...cv,
  cards: cv.cards.filter(c => c.id !== id),
  edges: cv.edges.filter(e => e.from !== id && e.to !== id),
}));

const avisar = appActions.pushToast;
appActions.pushToast = function (m, tipo) { if (tipo === 'error') f.avisos.push(m); return avisar.call(this, m, tipo); };

const backend = new RealBackend();
const app = createApp(backend);
await app.boot();
const guardia = app.lienzoGuardia;

/** Simula la acción «Quitar» de Brain.tsx sobre una tarjeta del proyecto activo. */
async function quitarEnUI(pid, cardId) {
  const cv = app.w.canvas[pid];
  const cd = cv.cards.find(c => c.id === cardId);
  assert.ok(cd, 'tarjeta existe antes de quitar: ' + cardId);
  const noteStatus = app.w.notes.find(n => n.id === cd.noteId)?.status;
  const infOk = app.w.sync?.project === pid && app.w.sync?.inferences === 'ok';
  if (isProposalCard(cd, noteStatus, infOk)) {
    const ok = await backend.decideProposal(cd.noteId, false, false);
    if (!ok) return false;
    app.setW('canvas', pid, 'cards', l => l.filter(x => x.id !== cd.id));
    app.setW('canvas', pid, 'edges', l => l.filter(e => e.from !== cd.id && e.to !== cd.id));
    return true;
  }
  const next = quitarTarjeta(cv, cd.id);
  app.setW('canvas', pid, 'cards', next.cards);
  app.setW('canvas', pid, 'edges', next.edges);
  app.setW('canvas', pid, 'omitted', next.omitted?.length ? next.omitted : undefined);
  return true;
}

/** Simula la acción «Aceptar» de Brain.tsx sobre una tarjeta del proyecto activo. */
async function aceptarEnUI(pid, cardId) {
  const cv = app.w.canvas[pid];
  const cd = cv.cards.find(c => c.id === cardId);
  assert.ok(cd, 'tarjeta existe antes de aceptar: ' + cardId);
  const noteStatus = app.w.notes.find(n => n.id === cd.noteId)?.status;
  // Aceptar siempre exige confirmación del núcleo (sin `inferencesLoaded`).
  if (isProposalCard(cd, noteStatus)) {
    const ok = await backend.decideProposal(cd.noteId, true, false);
    if (!ok) return false;
  }
  app.setW('canvas', pid, 'cards', x => x.id === cd.id, 'proposed', false);
  return true;
}

let casos = 0;
async function preparar(init) {
  const A = 'Q' + ++casos;
  const B = 'QB' + casos;
  Object.assign(f, { saveFails: false, inferencesFail: false, inferencesNull: false, searchEmpty: false, decideFails: false, entryFails: false, entryDeferred: null, entryCalls: [], entriesByIdsFails: false, entriesByIdsDeferred: null, entriesByIdsCalls: [], entriesByIdsActive: 0, entriesByIdsMaxActive: 0, linkError: null, linkDeferred: null, linkCalls: [], sessionsByProject: {}, decideCalls: [], unlinkCalls: [], forgetCalls: [], avisos: [] });
  db.entries = [];
  db.inferences = [];
  db.links = [];
  db.canvas = { [B]: JSON.stringify({ cards: [{ id: 'free-B', x: 10, y: 10, w: 260 }], edges: [], groups: [] }) };
  await appActions.selectProject(B);
  await wait(90);
  init(A, B);
  await appActions.selectProject(A);
  await wait(90);
  assert.equal(app.lienzoListo(), true);
  assert.equal(guardia.pendiente(), false);
  f.avisos = [];
  return { A, B };
}

const fallos = [];
const caso = async (nombre, fn) => {
  try { await fn(); console.log('ok    ' + nombre); }
  catch (e) { fallos.push(nombre); console.log('FALLO ' + nombre + ': ' + (e.stack || e.message)); }
};

// 1 y 2. Quitar tarjeta de recuerdo y tarjeta libre, recibir otro cambio antes de 700 ms, guardar y recargar (incluso reinicio).
await caso('1+2 quitar recuerdo y tarjeta libre: no reaparecen antes del guardado, tras guardar ni al recargar (ni reinicio)', async () => {
  const { A, B } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez'), nuevo(20, A, 'Veinte')];
    db.links = [{ id: 1, project: A, from: 10, to: 20, kind: 'relacionado', note: '' }];
    db.canvas[A] = JSON.stringify({
      cards: [
        { id: 'c10', noteId: '10', x: 10, y: 10, w: 260 },
        { id: 'c20', noteId: '20', x: 300, y: 10, w: 260 },
        { id: 'free-A', title: 'Libre', text: 'Nota propia', x: 600, y: 10, w: 260 },
      ],
      edges: [{ from: 'free-A', to: 'c10' }],
      groups: [],
    });
  });
  await quitarEnUI(A, 'c10');
  await quitarEnUI(A, 'free-A');
  // Llega otro cambio de datos antes del guardado diferido.
  await backend.larryRefresh();
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c20'], 'antes de guardar: siguen quitadas');
  assert.deepEqual(app.w.canvas[A].omitted, ['10'], 'solo el recuerdo entra en omitted');

  // Tras guardar: persiste en disco, no archiva el recuerdo ni borra la relación del núcleo.
  await wait(100);
  assert.equal(guardia.pendiente(), false);
  const disco = JSON.parse(db.canvas[A]);
  assert.deepEqual(disco.cards.map(c => c.id), ['c20']);
  assert.deepEqual(disco.omitted, ['10']);
  assert.equal(f.forgetCalls.length, 0, 'nunca archiva ni borra el recuerdo');
  assert.equal(f.unlinkCalls.length, 0, 'no borra ninguna relación del núcleo');
  assert.equal(db.links.length, 1, 'la relación sigue en Brain');
  assert.ok(db.entries.some(e => e.id === 10), 'el recuerdo sigue en Brain');

  // Ausencia temporal de notas (búsqueda vacía) nunca limpia omitted ni borra tarjetas.
  f.searchEmpty = true;
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c20'], 'búsqueda vacía no borra tarjetas');
  assert.deepEqual(app.w.canvas[A].omitted, ['10'], 'búsqueda vacía no limpia omitted');
  f.searchEmpty = false;

  // Recargar con cambio de proyecto A -> B -> A.
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c20'], 'al recargar sigue quitada');
  assert.deepEqual(app.w.canvas[A].omitted, ['10']);

  // Reinicio limpio (proyecto nuevo sin nada en memoria, hidratado desde el JSON guardado en disco).
  const savedJson = db.canvas[A];
  const { A: Aclean } = await preparar(Aclean => {
    db.entries = [nuevo(10, Aclean, 'Diez'), nuevo(20, Aclean, 'Veinte')];
    db.links = [{ id: 10, project: Aclean, from: 10, to: 20, kind: 'relacionado', note: '' }];
    db.canvas[Aclean] = savedJson;
  });
  assert.deepEqual(app.w.canvas[Aclean].cards.map(c => c.id), ['c20'], 'tras reinicio limpio sigue quitada');
  assert.deepEqual(app.w.canvas[Aclean].omitted, ['10']);
});

// 2b. Lectura tolerante de `omitted` corrupto o con duplicados.
await caso('2b lectura tolerante de omitted inválido o con duplicados sin perder el lienzo', async () => {
  const { A } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez'), nuevo(20, A, 'Veinte')];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c20', noteId: '20', x: 300, y: 10, w: 260 }],
      edges: [],
      groups: [],
      omitted: [null, 123, '', '10', '10', { bad: true }],
    });
  });
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c20']);
  assert.deepEqual(app.w.canvas[A].omitted, ['10']);

  const { A: A2 } = await preparar(A2 => {
    db.entries = [nuevo(20, A2, 'Veinte')];
    db.canvas[A2] = JSON.stringify({
      cards: [{ id: 'c20', noteId: '20', x: 300, y: 10, w: 260 }],
      edges: [],
      groups: [],
      omitted: 'no-es-array',
    });
  });
  assert.deepEqual(app.w.canvas[A2].cards.map(c => c.id), ['c20']);
  assert.equal('omitted' in app.w.canvas[A2], false, 'omitted vacío se omite');
});

// 3. Fallo de guardado: avisa, conserva la acción y el siguiente guardado la incluye.
await caso('3 fallo de guardado: avisa, sigue quitada en pantalla y el siguiente guardado la persiste', async () => {
  const { A, B } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez'), nuevo(20, A, 'Veinte')];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c10', noteId: '10', x: 10, y: 10, w: 260 }, { id: 'c20', noteId: '20', x: 300, y: 10, w: 260 }],
      edges: [],
      groups: [],
    });
  });
  f.saveFails = true;
  await quitarEnUI(A, 'c10');
  await wait(100);
  assert.ok(f.avisos.some(m => m.includes('No se pudo guardar el lienzo')), 'se avisa del fallo');
  assert.equal(guardia.pendiente(), true, 'queda pendiente');
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c20'], 'sigue quitada en pantalla');

  // Cambio de proyecto con fallo y vuelta: no se pierde ni contamina B.
  await appActions.selectProject(B); await wait(90);
  assert.equal('omitted' in JSON.parse(db.canvas[B]), false, 'B no recibe omitted de A');
  f.saveFails = false;
  await appActions.selectProject(A); await wait(100);
  assert.equal(guardia.pendiente(), false, 'reintento al volver guarda');
  const disco = JSON.parse(db.canvas[A]);
  assert.deepEqual(disco.cards.map(c => c.id), ['c20']);
  assert.deepEqual(disco.omitted, ['10']);
});

// 4a. Dos tarjetas antiguas (cinf-1 muerta + c501): Quitar en cualquiera retira solo esa; la otra y el recuerdo se conservan.
await caso('4a par antiguo (cinf-1 + c501): quitar cinf-1 no llama a decideProposal ni toca c501; quitar c501 conserva cinf-1', async () => {
  // Subcaso 1: quitar cinf-1
  const { A, B } = await preparar(A => {
    db.entries = [nuevo(501, A, 'Recuerdo 501')];
    db.inferences = [];
    db.canvas[A] = JSON.stringify({
      cards: [
        { id: 'cinf-1', noteId: 'inf-1', x: 10, y: 10, w: 260, proposed: false },
        { id: 'c501', noteId: '501', x: 300, y: 10, w: 260, proposed: false },
      ],
      edges: [],
      groups: [],
    });
  });
  assert.equal(app.w.sync.inferences, 'ok');
  await quitarEnUI(A, 'cinf-1');
  await backend.larryRefresh();
  assert.equal(f.decideCalls.length, 0, 'no llama a decideProposal para cinf-1 muerta');
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c501']);
  await wait(100);
  const disco1 = JSON.parse(db.canvas[A]);
  assert.deepEqual(disco1.cards.map(c => c.id), ['c501']);
  assert.equal('omitted' in disco1, false, 'omitted ausente cuando está vacío');
  assert.ok(db.entries.some(e => e.id === 501), 'recuerdo 501 conservado');
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c501'], 'cinf-1 sigue quitada al recargar');

  // Subcaso 2: quitar c501, conservar cinf-1 y el recuerdo 501
  const { A: A2, B: B2 } = await preparar(A2 => {
    db.entries = [nuevo(501, A2, 'Recuerdo 501')];
    db.inferences = [];
    db.canvas[A2] = JSON.stringify({
      cards: [
        { id: 'cinf-1', noteId: 'inf-1', x: 10, y: 10, w: 260, proposed: false },
        { id: 'c501', noteId: '501', x: 300, y: 10, w: 260, proposed: false },
      ],
      edges: [],
      groups: [],
    });
  });
  await quitarEnUI(A2, 'c501');
  await backend.larryRefresh();
  assert.deepEqual(app.w.canvas[A2].cards.map(c => c.id), ['cinf-1']);
  await wait(100);
  await appActions.selectProject(B2); await wait(90);
  await appActions.selectProject(A2); await wait(90);
  assert.deepEqual(app.w.canvas[A2].cards.map(c => c.id), ['cinf-1'], 'c501 sigue quitada al recargar y cinf-1 se conserva');
  assert.deepEqual(JSON.parse(db.canvas[A2]).omitted, ['501']);
  assert.ok(db.entries.some(e => e.id === 501), 'recuerdo 501 conservado');
});

// 4b. Dos tarjetas con el mismo noteId: solo entra en omitted al quitar la última.
await caso('4b par antiguo con el mismo noteId: no entra en omitted mientras quede otra; al quitar la última, sí entra', async () => {
  const { A, B } = await preparar(A => {
    db.entries = [nuevo(501, A, 'Recuerdo 501')];
    db.canvas[A] = JSON.stringify({
      cards: [
        { id: 'c501-old', noteId: '501', x: 10, y: 10, w: 260 },
        { id: 'c501', noteId: '501', x: 300, y: 10, w: 260 },
      ],
      edges: [],
      groups: [],
    });
  });
  await quitarEnUI(A, 'c501-old');
  await backend.larryRefresh();
  await wait(100);
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['c501']);
  assert.equal('omitted' in JSON.parse(db.canvas[A]), false, 'no entra en omitted mientras quede otra tarjeta');

  await quitarEnUI(A, 'c501');
  await wait(100);
  assert.deepEqual(app.w.canvas[A].cards, []);
  assert.deepEqual(JSON.parse(db.canvas[A]).omitted, ['501'], 'al quitar la última sí entra en omitted');
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.deepEqual(app.w.canvas[A].cards, []);
  assert.ok(db.entries.some(e => e.id === 501), 'el recuerdo sigue existiendo');
});

// 4c. Si la carga de inferencias falló, una tarjeta inf-* no se quita en silencio sin pasar por el núcleo.
await caso('4c si falla la carga de inferencias, ante la duda inf-* pasa por decideProposal y no se oculta en silencio', async () => {
  const { A } = await preparar(A => {
    f.inferencesFail = true;
    db.inferences = [{ id: 7, project: A, draft: { kind: 'decision', title: 'Viva', body: '' } }];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'cinf-7', noteId: 'inf-7', x: 10, y: 10, w: 260, proposed: true }],
      edges: [],
      groups: [],
    });
  });
  assert.equal(app.w.sync.inferences, 'error');
  f.decideFails = true;
  const ok = await quitarEnUI(A, 'cinf-7');
  assert.equal(ok, false);
  assert.equal(f.decideCalls.length, 1, 'intenta decidir en el núcleo ante la duda');
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id), ['cinf-7'], 'no la oculta en silencio si el núcleo falla');
});

// 5. Propuesta viva pendiente: Quitar la descarta en el núcleo y no usa omitted.
await caso('5 propuesta viva pendiente: Quitar la descarta en el núcleo y no usa omitted', async () => {
  const { A } = await preparar(A => {
    db.inferences = [{ id: 9, project: A, draft: { kind: 'decision', title: 'Propuesta viva', body: '' } }];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'cinf-9', noteId: 'inf-9', x: 10, y: 10, w: 260, proposed: true }],
      edges: [],
      groups: [],
    });
  });
  assert.equal(await quitarEnUI(A, 'cinf-9'), true);
  assert.deepEqual(f.decideCalls, [{ project: A, id: 9, approve: false }]);
  assert.equal(db.inferences.length, 0, 'descartada en el núcleo');
  await wait(100);
  const disco = JSON.parse(db.canvas[A]);
  assert.deepEqual(disco.cards, []);
  assert.equal('omitted' in disco, false, 'no usa omitted');
});

// 6. Recuerdo nuevo llega mientras tanto y aparece con normalidad; tarjeta quitada puede volver a añadirse a propósito.
await caso('6 recuerdo nuevo aparece con normalidad y tarjeta quitada se reañade con abrirNotaEnBrain y recupera su relación', async () => {
  const { A, B } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez'), nuevo(20, A, 'Veinte')];
    db.links = [{ id: 2, project: A, from: 10, to: 20, kind: 'relacionado', note: '' }];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c10', noteId: '10', x: 10, y: 10, w: 260 }, { id: 'c20', noteId: '20', x: 300, y: 10, w: 260 }],
      edges: [],
      groups: [],
    });
  });
  await quitarEnUI(A, 'c10');
  // Antes de guardar llega un recuerdo nuevo (30): aparece, mientras 10 sigue quitado.
  db.entries.push(nuevo(30, A, 'Nuevo 30'));
  await appActions.searchBrain('');
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id).sort(), ['c20', 'c30'], 'recuerdo nuevo aparece y quitado sigue quitado');
  await wait(100);
  assert.deepEqual(JSON.parse(db.canvas[A]).omitted, ['10']);
  assert.equal(f.unlinkCalls.length, 0, 'relación intacta en el núcleo');

  // Reañadir a propósito (⌘K / Workspace.brain -> abrirNotaEnBrain): vuelve, sale de omitted y queda seleccionada.
  app.abrirNotaEnBrain('10');
  assert.ok(app.w.canvas[A].cards.some(c => c.id === 'c10' && c.noteId === '10'), 'vuelve al lienzo');
  assert.equal(app.modes.card, 'c10', 'queda seleccionada');
  assert.ok(app.w.canvas[A].edges.some(e => e.from === 'c10' && e.to === 'c20'), 'vuelve su relación');
  await wait(100);
  const disco = JSON.parse(db.canvas[A]);
  assert.equal('omitted' in disco, false, 'omitted vacío desaparece del JSON guardado');

  // Recargar: sigue presente con su relación.
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.deepEqual(app.w.canvas[A].cards.map(c => c.id).sort(), ['c10', 'c20', 'c30']);
  assert.ok(app.w.canvas[A].edges.some(e => e.from === 'c10' && e.to === 'c20'));
});

// Cambio de proyecto entre quitar y guardar: no mezcla omitted entre proyectos.
await caso('cambio de proyecto entre quitar y guardar no mezcla omitted entre A y B', async () => {
  const { A, B } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez A')];
    db.canvas[A] = JSON.stringify({ cards: [{ id: 'c10', noteId: '10', x: 10, y: 10, w: 260 }], edges: [], groups: [] });
  });
  await quitarEnUI(A, 'c10');
  await appActions.selectProject(B);
  await wait(100);
  assert.deepEqual(JSON.parse(db.canvas[A]).omitted, ['10'], 'A guarda su omitted');
  assert.equal('omitted' in JSON.parse(db.canvas[B]), false, 'B no hereda omitted de A');
  assert.equal('omitted' in app.w.canvas[B], false, 'en memoria B tampoco tiene omitted de A');
});

// B1a. Nota propia `c<timestamp>` conectada a un recuerdo: al quitarla no deja arista invisible ni rompe guardados.
await caso('B1a quitar nota propia c<timestamp> conectada a un recuerdo deja el lienzo guardable y conserva otras relaciones', async () => {
  const { A, B } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez'), nuevo(20, A, 'Veinte')];
    db.links = [{ id: 1, project: A, from: 10, to: 20, kind: 'relacionado', note: '' }];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c10', noteId: '10', x: 10, y: 10, w: 260 }, { id: 'c20', noteId: '20', x: 300, y: 10, w: 260 }],
      edges: [],
      groups: [],
    });
  });
  const propiaId = 'c1735500000000';
  app.setW('canvas', A, 'cards', l => [...l, { id: propiaId, title: 'Nota propia', text: 'Texto', x: 600, y: 10, w: 220 }]);
  app.setW('canvas', A, 'edges', l => [...l, { from: propiaId, to: 'c10' }]);
  assert.equal(await guardia.guardar(), true, 'conectar nota propia c<timestamp> con recuerdo no falla al guardar');
  assert.equal(f.avisos.length, 0, 'sin avisos al guardar nota propia conectada');

  await quitarEnUI(A, propiaId);
  assert.equal(await guardia.guardar(), true, 'tras quitar nota propia el guardado termina bien');
  assert.equal(guardia.pendiente(), false, 'nada pendiente tras quitar nota propia');
  assert.equal(app.w.canvas[A].edges.some(e => e.from === propiaId || e.to === propiaId), false, 'no queda arista invisible');
  assert.equal(f.avisos.length, 0, 'sin errores tras quitar');
  assert.equal(db.links.length, 1, 'relación 10>20 conservada en Brain');
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.equal(guardia.pendiente(), false, 'A->B->A limpio');
  assert.equal(f.avisos.length, 0, 'sin avisos al volver');
});

// B1b. Recuperación automática sin reiniciar de un lienzo que ya tenía la arista huérfana invisible.
await caso('B1b lienzo con arista sobrante invisible de nota propia se recupera solo sin reiniciar y conserva otras relaciones', async () => {
  const { A } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez'), nuevo(20, A, 'Veinte')];
    db.links = [{ id: 1, project: A, from: 10, to: 20, kind: 'relacionado', note: '' }];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c10', noteId: '10', x: 10, y: 10, w: 260 }, { id: 'c20', noteId: '20', x: 300, y: 10, w: 260 }],
      edges: [],
      groups: [],
    });
  });
  // Inyecta en memoria la arista sobrante invisible que dejaba b4fb619 (c1735500000001 ya no existe en cards).
  app.setW('canvas', A, 'edges', l => [...l, { from: 'c1735500000001', to: 'c10' }]);
  assert.equal(await guardia.guardar(), true, 'se recupera solo en el siguiente guardado sin reiniciar');
  assert.equal(guardia.pendiente(), false, 'no queda pendiente');
  assert.equal(f.avisos.length, 0, 'no avisa de error tras sanear la arista huérfana');
  assert.equal(app.w.canvas[A].edges.some(e => e.from === 'c1735500000001'), false, 'arista sobrante retirada de memoria');
  assert.equal(JSON.parse(db.canvas[A]).edges.some(e => e.from === 'c1735500000001'), false, 'arista sobrante retirada de disco');
  assert.ok(app.w.canvas[A].edges.some(e => e.from === 'c10' && e.to === 'c20'), 'otras relaciones conservadas en memoria');
  assert.equal(db.links.length, 1, 'relación 10>20 intacta en Brain');
});

// B2a. Con 62 propuestas pendientes (LIMIT 61), la más antigua sigue pasando por el núcleo en Quitar/Descartar.
await caso('B2a con 62 propuestas pendientes (LIMIT 61), Quitar en la más antigua pasa por el núcleo y la descarta', async () => {
  const { A } = await preparar(A => {
    for (let id = 1; id <= 62; id++) {
      db.inferences.push({ id, project: A, draft: { kind: 'decision', title: 'Prop ' + id, body: '' } });
    }
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'cinf-1', noteId: 'inf-1', x: 10, y: 10, w: 260, proposed: true }],
      edges: [],
      groups: [],
    });
  });
  assert.equal(app.w.sync.inferences, 'parcial', 'con 61 resultados recibidos la lista se marca parcial');
  assert.equal(await quitarEnUI(A, 'cinf-1'), true);
  assert.deepEqual(f.decideCalls, [{ project: A, id: 1, approve: false }], 'pasa por el núcleo');
  assert.equal(db.inferences.some(i => i.id === 1), false, 'la propuesta viva se descarta en el núcleo');
  assert.equal(app.w.canvas[A].cards.some(c => c.id === 'cinf-1'), false);
});

// B2b. Con 61+ propuestas, Quitar una inf-* realmente inexistente la retira tras la respuesta inequívoca del núcleo;
// con cualquier otro error se conserva y se avisa.
await caso('B2b con lista parcial (61+), inf-* inexistente se retira al confirmar el núcleo; otro error la conserva y avisa', async () => {
  const { A } = await preparar(A => {
    for (let id = 1; id <= 61; id++) {
      db.inferences.push({ id, project: A, draft: { kind: 'decision', title: 'Prop ' + id, body: '' } });
    }
    db.entries = [nuevo(501, A, 'Recuerdo 501')];
    db.canvas[A] = JSON.stringify({
      cards: [
        { id: 'cinf-999', noteId: 'inf-999', x: 10, y: 10, w: 260, proposed: false },
        { id: 'c501', noteId: '501', x: 300, y: 10, w: 260, proposed: false },
      ],
      edges: [],
      groups: [],
    });
  });
  assert.equal(app.w.sync.inferences, 'parcial');

  // Error genérico: conserva la tarjeta y avisa.
  f.decideFails = true;
  assert.equal(await quitarEnUI(A, 'cinf-999'), false);
  assert.equal(f.decideCalls.length, 1);
  assert.ok(f.avisos.length > 0, 'avisa con error genérico');
  assert.ok(app.w.canvas[A].cards.some(c => c.id === 'cinf-999'), 'conserva tarjeta ante error genérico');

  // Respuesta inequívoca del núcleo («la inferencia ya no está disponible en este proyecto»): retira solo cinf-999.
  f.decideFails = false;
  f.avisos = [];
  assert.equal(await quitarEnUI(A, 'cinf-999'), true);
  assert.equal(f.decideCalls.length, 2);
  assert.equal(f.avisos.length, 0, 'sin aviso de error al retirar tarjeta antigua ya resuelta');
  assert.equal(app.w.canvas[A].cards.some(c => c.id === 'cinf-999'), false, 'retira cinf-999');
  assert.equal(app.w.canvas[A].cards.some(c => c.id === 'c501'), true, 'conserva c501');
  assert.ok(db.entries.some(e => e.id === 501), 'conserva el recuerdo 501');
});

// Menor 1. Aceptar una propuesta ya resuelta en otro sitio avisa y nunca muestra la tarjeta como aceptada.
await caso('Menor1 Aceptar una propuesta ya resuelta en otro sitio avisa y no la muestra como aceptada', async () => {
  const { A } = await preparar(A => {
    db.inferences = [];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'cinf-777', noteId: 'inf-777', x: 10, y: 10, w: 260, proposed: true }],
      edges: [],
      groups: [],
    });
  });
  assert.equal(app.w.sync.inferences, 'ok');
  assert.equal(await aceptarEnUI(A, 'cinf-777'), false, 'no confirma sin el núcleo');
  assert.deepEqual(f.decideCalls, [{ project: A, id: 777, approve: true }], 'Aceptar siempre pasa por el núcleo');
  assert.ok(f.avisos.some(m => m.includes('la inferencia ya no está disponible')), 'avisa al usuario');
  assert.equal(app.w.canvas[A].cards.find(c => c.id === 'cinf-777')?.proposed, true, 'no se muestra como aceptada');
});

// CI #385: una respuesta vacía (`null`) de `brain.inferences` en `selectProject` no puede impedir cargar las sesiones.
await caso('selectProject con brain.inferences devolviendo null carga igualmente las sesiones del proyecto', async () => {
  const { A } = await preparar(A => {
    f.inferencesNull = true;
    f.sessionsByProject[A] = [{ id: 7, project: A, title: 'Sesión 7', name: 'Sesión 7', engine: 'claude', status: 'reposo', worktree: null }];
    db.canvas[A] = JSON.stringify({ cards: [], edges: [], groups: [] });
  });
  assert.equal(appState.sessions['7']?.project, A, 'las sesiones se cargan aunque brain.inferences devuelva null');
  assert.equal(appState.contextLoad.inferencesTruncated, false, 'inferencesTruncated queda en false');
});

// #396. Una relación entre dos recuerdos dibujada y aún sin guardar no se pierde al pulsar «Quitar».
const dosRecuerdos = (A, links = []) => {
  db.entries = [nuevo(10, A, 'Diez'), nuevo(20, A, 'Veinte')];
  db.links = links.map(l => ({ kind: 'relacionado', note: '', project: A, ...l }));
  db.canvas[A] = JSON.stringify({
    cards: [{ id: 'c10', noteId: '10', x: 10, y: 10, w: 260 }, { id: 'c20', noteId: '20', x: 300, y: 10, w: 260 }],
    edges: [],
    groups: [],
  });
};
const conectar = (pid, from, to) => app.setW('canvas', pid, 'edges', l => [...l, { from, to }]);
const relaciones = pid => db.links.filter(l => l.project === pid).map(l => `${l.from}>${l.to}`);
const dibujada = pid => app.w.canvas[pid].edges.filter(e => e.from === 'c10' && e.to === 'c20').length;
const tarjetas = pid => app.w.canvas[pid].cards.map(c => c.id);
const enDisco = pid => JSON.parse(db.canvas[pid]);
const diferido = () => { let abrir; const promise = new Promise(res => { abrir = res; }); return { promise, abrir }; };

for (const quitado of ['c10', 'c20']) {
  await caso(`#396 pendiente sin enviar: quitar ${quitado} guarda la relación y reaparece al reañadirlo`, async () => {
    const { A, B } = await preparar(A => dosRecuerdos(A));
    conectar(A, 'c10', 'c20');
    await quitarEnUI(A, quitado);
    assert.equal(tarjetas(A).includes(quitado), false, 'la tarjeta se quita al momento');
    assert.equal(f.linkCalls.length, 0, 'sin esperar al núcleo');
    await wait(100);
    assert.deepEqual(relaciones(A), ['10>20'], 'la relación queda en Brain');
    assert.deepEqual(enDisco(A).omitted, [quitado.slice(1)]);
    assert.equal(guardia.pendiente(), false);
    assert.deepEqual(f.avisos, []);

    await appActions.selectProject(B); await wait(90);
    await appActions.selectProject(A); await wait(90);
    assert.equal(tarjetas(A).includes(quitado), false, 'al recargar sigue quitada');
    await app.abrirNotaEnBrain(quitado.slice(1));
    await wait(100);
    assert.equal(dibujada(A), 1, 'reaparece una sola vez');
    assert.deepEqual(relaciones(A), ['10>20'], 'sin duplicados en Brain');
    assert.equal(f.unlinkCalls.length, 0);
  });
}

await caso('#396 quitar los dos extremos antes de guardar conserva la relación', async () => {
  const { A } = await preparar(A => dosRecuerdos(A));
  conectar(A, 'c10', 'c20');
  await quitarEnUI(A, 'c10');
  await quitarEnUI(A, 'c20');
  assert.deepEqual(tarjetas(A), []);
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(relaciones(A), ['10>20']);
  await app.abrirNotaEnBrain('10');
  await app.abrirNotaEnBrain('20');
  assert.equal(await guardia.guardar(), true);
  assert.equal(dibujada(A), 1);
  assert.equal(f.linkCalls.length, 1, 'se crea una sola vez');
});

await caso('#396 quitar con el guardado de la relación en curso no la borra ni la duplica', async () => {
  const { A } = await preparar(A => dosRecuerdos(A));
  conectar(A, 'c10', 'c20');
  f.linkDeferred = diferido();
  const primero = guardia.guardar();
  await wait(20);
  assert.equal(f.linkCalls.length, 1, 'relación enviándose');
  await quitarEnUI(A, 'c10');
  assert.deepEqual(tarjetas(A), ['c20'], 'quitar no espera al guardado en curso');
  f.linkDeferred.abrir();
  await primero;
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(relaciones(A), ['10>20']);
  assert.equal(f.linkCalls.length, 1, 'no se envía dos veces');
  assert.equal(f.unlinkCalls.length, 0, 'no se borra lo recién guardado');
  assert.deepEqual(enDisco(A).omitted, ['10']);
});

await caso('#396 cambiar de proyecto durante el guardado crea la relación solo en el suyo y una vez', async () => {
  const { A, B } = await preparar(A => dosRecuerdos(A));
  conectar(A, 'c10', 'c20');
  f.linkDeferred = diferido();
  await quitarEnUI(A, 'c10');
  await appActions.selectProject(B); await wait(90);
  assert.deepEqual(f.linkCalls, [{ project: A, par: '10>20' }]);
  f.linkDeferred.abrir();
  await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.deepEqual(relaciones(A), ['10>20']);
  assert.deepEqual(relaciones(B), []);
  assert.equal(f.linkCalls.length, 1);
  assert.deepEqual(tarjetas(A), ['c20']);
  assert.equal(enDisco(B).edges.length, 0, 'B no recibe la relación');
});

await caso('#396 si falla el guardado de la relación: tarjeta quitada, aviso, pendiente y se guarda al reintentar', async () => {
  const { A, B } = await preparar(A => dosRecuerdos(A));
  conectar(A, 'c10', 'c20');
  f.linkError = 'database is locked';
  await quitarEnUI(A, 'c10');
  await wait(100);
  assert.deepEqual(tarjetas(A), ['c20'], 'se quita aunque falle');
  assert.deepEqual(enDisco(A).omitted, ['10'], 'también en disco');
  assert.deepEqual(relaciones(A), []);
  assert.equal(guardia.pendiente(), true, 'no se da por guardada');
  assert.ok(f.avisos.some(m => m.includes('No se pudo guardar la relación entre dos recuerdos')), 'aviso comprensible: ' + f.avisos.join(' | '));
  // Otro cambio de datos y volver al proyecto no reponen la tarjeta; al volver se reintenta.
  await backend.larryRefresh();
  assert.deepEqual(tarjetas(A), ['c20']);
  await appActions.selectProject(B); await wait(90);
  f.linkError = null;
  await appActions.selectProject(A); await wait(90);
  assert.deepEqual(tarjetas(A), ['c20'], 'no reaparece por sorpresa');
  assert.deepEqual(relaciones(A), ['10>20'], 'guardada al reintentar');
  assert.equal(guardia.pendiente(), false);
});

await caso('#396 si falla el disco: tarjeta quitada, aviso y al reintentar se guardan la tarjeta y la relación', async () => {
  const { A } = await preparar(A => dosRecuerdos(A));
  conectar(A, 'c10', 'c20');
  f.saveFails = true;
  await quitarEnUI(A, 'c10');
  assert.equal(await guardia.guardar(), false);
  assert.deepEqual(tarjetas(A), ['c20']);
  assert.ok(f.avisos.some(m => m.includes('No se pudo guardar el lienzo')));
  assert.deepEqual(relaciones(A), []);
  f.saveFails = false;
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(relaciones(A), ['10>20']);
  assert.deepEqual(enDisco(A).omitted, ['10']);
});

await caso('#396 si el otro recuerdo ya no existe: se quita, avisa y no deja el lienzo atascado', async () => {
  const { A } = await preparar(A => dosRecuerdos(A));
  conectar(A, 'c10', 'c20');
  db.entries = db.entries.filter(e => e.id !== 20); // Borrado desde otro sitio.
  await quitarEnUI(A, 'c10');
  assert.equal(await guardia.guardar(), true, 'reintentar no serviría: no queda pendiente');
  assert.equal(guardia.pendiente(), false);
  assert.deepEqual(tarjetas(A), ['c20']);
  assert.equal(dibujada(A), 0);
  assert.equal(f.avisos.filter(m => m.includes('ya no está disponible')).length, 1, 'avisa una vez: ' + f.avisos.join(' | '));
});

await caso('#396 una relación borrada a propósito no vuelve al quitar ni al reañadir', async () => {
  // Pendiente y retirada antes de guardar.
  let { A } = await preparar(A => dosRecuerdos(A));
  conectar(A, 'c10', 'c20');
  app.setW('canvas', A, 'edges', []);
  await quitarEnUI(A, 'c10');
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(f.linkCalls, []);

  // Retirada mientras se estaba guardando.
  ({ A } = await preparar(A => dosRecuerdos(A)));
  conectar(A, 'c10', 'c20');
  f.linkDeferred = diferido();
  const primero = guardia.guardar();
  await wait(20);
  app.setW('canvas', A, 'edges', []);
  await quitarEnUI(A, 'c10');
  f.linkDeferred.abrir();
  await primero;
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(relaciones(A), []);

  // Ya guardada y borrada en Brain desde otro sitio: el lienzo no la vuelve a crear.
  ({ A } = await preparar(A => dosRecuerdos(A, [{ id: 900, from: 10, to: 20 }])));
  assert.equal(dibujada(A), 1);
  db.links = [];
  await quitarEnUI(A, 'c10');
  assert.equal(await guardia.guardar(), true);
  await app.abrirNotaEnBrain('10');
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(relaciones(A), []);
  assert.deepEqual(f.linkCalls, []);
});

await caso('#396 archivar el otro recuerdo tras quitar descarta la relación pendiente sin error', async () => {
  // ID propio: la app no vuelve a mostrar un ID archivado en la sesión y otros casos usan el 20.
  const { A } = await preparar(A => {
    dosRecuerdos(A);
    db.entries.push(nuevo(920, A, 'Se archiva'));
  });
  conectar(A, 'c10', 'c920');
  await quitarEnUI(A, 'c10');
  await backend.archiveNote('920');
  assert.equal(app.w.canvas[A].edges.length, 0);
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(f.linkCalls, []);
  assert.deepEqual(f.avisos, []);
});

await caso('#396 con una propuesta o una nota propia sin guardar no hay relación que guardar', async () => {
  const { A } = await preparar(A => {
    dosRecuerdos(A);
    db.inferences = [{ id: 9, project: A, draft: { kind: 'decision', title: 'Propuesta', body: '' } }];
  });
  app.setW('canvas', A, 'cards', l => [...l, { id: 'c1735500000003', title: 'Propia', x: 600, y: 10, w: 220 }]);
  conectar(A, 'c10', 'c1735500000003');
  conectar(A, 'c10', 'cinf-9');
  await quitarEnUI(A, 'c10');
  assert.equal(app.w.canvas[A].edges.length, 0, 'no quedan aristas sueltas');
  assert.equal(await guardia.guardar(), true);
  assert.deepEqual(f.linkCalls, []);
  assert.deepEqual(f.avisos, []);
});

// Mutación 2 (review #380): una arista sin extremo ante un error distinto del esperado NO se limpia en silencio.
await caso('mutación saneamiento: error genérico al crear arista sin tarjeta conserva la arista, queda pendiente y avisa', async () => {
  const { A } = await preparar(A => {
    db.entries = [nuevo(10, A, 'Diez')];
    db.links = [];
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c10', noteId: '10', x: 10, y: 10, w: 260 }],
      edges: [],
      groups: [],
    });
  });
  app.setW('canvas', A, 'edges', l => [...l, { from: 'c1735500000002', to: 'c10' }]);
  f.linkError = 'database is locked';
  assert.equal(await guardia.guardar(), false, 'con error genérico el guardado falla');
  assert.equal(guardia.pendiente(), true, 'sigue pendiente para reintentar');
  assert.ok(f.avisos.some(m => m.includes('database is locked')), 'avisa del error genérico');
  assert.ok(app.w.canvas[A].edges.some(e => e.from === 'c1735500000002' && e.to === 'c10'), 'no limpia la arista en silencio');
  f.linkError = null;
});

// #378-1. Con más de 60 recuerdos, uno antiguo en omitted se encuentra y recoloca aunque no esté entre los 60 cargados.
await caso('#378-1 más de 60 recuerdos: uno antiguo en omitted se encuentra y recoloca sin cargar todo Brain al abrir', async () => {
  const { A } = await preparar(A => {
    for (let id = 1; id <= 65; id++) {
      db.entries.push(nuevo(id, A, id === 1 ? 'Decisión fundacional antigua' : 'Recuerdo ' + id));
    }
    db.canvas[A] = JSON.stringify({
      cards: Array.from({ length: 60 }, (_, i) => ({ id: 'c' + (i + 6), noteId: String(i + 6), x: 10, y: 10, w: 260 })),
      edges: [],
      groups: [],
      omitted: ['1'],
    });
  });
  assert.equal(app.w.notes.length, 60, 'al abrir solo carga los 60 recuerdos del límite');
  assert.equal(app.w.notes.some(n => n.id === '1'), false, 'el recuerdo 1 queda fuera de los 60 cargados');
  assert.equal(f.entryCalls.length, 0, 'al abrir no consulta brain_entry');
  assert.equal(f.entriesByIdsCalls.length, 0, 'al abrir sin tarjetas faltantes no consulta brain_entries_by_ids');

  // Al abrir la paleta, solo consulta el id faltante de omitted en un único lote.
  const faltantes = pure.omittedFaltantes(app.w.canvas[A].omitted, new Set(app.w.notes.map(n => n.id)));
  assert.deepEqual(faltantes, ['1']);
  const recuperables = await backend.loadOmittedNotes(A, faltantes);
  assert.equal(recuperables.length, 1);
  assert.equal(recuperables[0].id, '1');
  assert.equal(recuperables[0].title, 'Decisión fundacional antigua');
  assert.equal(f.entriesByIdsCalls.length, 1, '1 sola consulta por lote para omitted');

  // Al elegirlo, se carga, se coloca en el lienzo y sale de omitted.
  await app.abrirNotaEnBrain('1');
  assert.ok(app.w.canvas[A].cards.some(c => c.id === 'c1' && c.noteId === '1'), 'la tarjeta c1 aparece en el lienzo');
  assert.equal(app.w.canvas[A].omitted, undefined, 'sale de omitted al colocarse');
  assert.equal(app.modes.card, 'c1', 'queda seleccionada');
  assert.ok(app.w.notes.some(n => n.id === '1' && n.title === 'Decisión fundacional antigua'), 'la tarjeta tiene título y cuerpo');
  await wait(100);
  const disco = JSON.parse(db.canvas[A]);
  assert.ok(disco.cards.some(c => c.id === 'c1'), 'persiste en disco');
  assert.equal('omitted' in disco, false, 'omitted vacío no se guarda');
});

// #378-B1. A -> B -> A: una lectura pendiente de la primera visita no modifica ni guarda el lienzo de A al volver.
await caso('#378-B1 A -> B -> A: lectura pendiente de A no modifica ni guarda el lienzo al volver', async () => {
  const { A, B } = await preparar(A => {
    for (let id = 1; id <= 65; id++) db.entries.push(nuevo(id, A, 'Recuerdo ' + id));
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c65', noteId: '65', x: 10, y: 10, w: 260 }],
      edges: [],
      groups: [],
      omitted: ['1', '2'],
    });
  });
  let resolveEntry;
  f.entryDeferred = { promise: new Promise(res => { resolveEntry = res; }) };
  const p = app.abrirNotaEnBrain('1');
  await wait(10);
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  assert.equal(app.lienzoListo(), true);
  resolveEntry();
  await p;
  f.entryDeferred = null;
  await wait(100);
  assert.equal(app.w.canvas[A].cards.some(c => c.noteId === '1'), false, 'no coloca c1 en la nueva visita a A');
  assert.deepEqual(app.w.canvas[A].omitted, ['1', '2'], 'omitted intacto en memoria tras A -> B -> A');
  assert.deepEqual(JSON.parse(db.canvas[A]).omitted, ['1', '2'], 'omitted intacto en disco tras A -> B -> A');
});

// #378-B2. Sin caché obsoleta: no resucita un recuerdo borrado ni revierte ediciones al salir de los 60.
await caso('#378-B2 no resucita un recuerdo borrado ni revierte ediciones al salir de los 60', async () => {
  const { A } = await preparar(A => {
    for (let id = 1; id <= 65; id++) db.entries.push(nuevo(id, A, id === 1 ? 'Título v1' : 'Recuerdo ' + id));
    db.canvas[A] = JSON.stringify({
      cards: Array.from({ length: 60 }, (_, i) => ({ id: 'c' + (i + 6), noteId: String(i + 6), x: 10, y: 10, w: 260 })),
      edges: [],
      groups: [],
      omitted: ['1'],
    });
  });
  // 2a: recuperar 1, quitarlo, borrarlo en el núcleo, refrescar y volver a intentar abrirlo -> falla y sigue en omitted.
  await app.abrirNotaEnBrain('1');
  assert.ok(app.w.canvas[A].cards.some(c => c.noteId === '1'));
  await quitarEnUI(A, 'c1');
  await wait(100);
  db.entries = db.entries.filter(e => e.id !== 1);
  await appActions.searchBrain('');
  await wait(30);
  const entryCallsAntes = f.entryCalls.length;
  const toastsAntes = app.toasts.length;
  await app.abrirNotaEnBrain('1');
  assert.equal(f.entryCalls.length, entryCallsAntes + 1, 'consulta al núcleo al intentar recolocar recuerdo borrado');
  assert.equal(app.w.canvas[A].cards.some(c => c.noteId === '1'), false, 'no resucita recuerdo borrado');
  assert.deepEqual(app.w.canvas[A].omitted, ['1'], 'sigue en omitted tras fallar');
  assert.ok(app.toasts.length > toastsAntes, 'avisa del fallo');

  // 2b: recuperar 2 (v1), actualizarlo a v2 dentro de los 60 y desplazarlo de nuevo fuera de los 60 -> conserva v2.
  db.entries.push(nuevo(1, A, 'Título v1'));
  await app.abrirNotaEnBrain('1');
  await wait(100);
  assert.equal(app.w.notes.find(n => n.id === '1')?.title, 'Título v1');
  const e1 = db.entries.find(e => e.id === 1);
  e1.title = 'Título v2';
  e1.version = 2;
  e1.updated = 200;
  await appActions.searchBrain('');
  await wait(30);
  assert.equal(app.w.notes.find(n => n.id === '1')?.title, 'Título v2', 'muestra v2 dentro de los 60');
  // 60 recuerdos más recientes vuelven a desplazar el ID 1 fuera de los 60.
  for (let id = 201; id <= 260; id++) db.entries.push(nuevo(id, A, 'Nuevo ' + id));
  await appActions.searchBrain('');
  await wait(40);
  assert.equal(app.w.notes.find(n => n.id === '1')?.title, 'Título v2', 'conserva v2 al salir de los 60 y no revierte a v1');
});

// #378-B4. 120 IDs van en 1 lote; >500 IDs van en serie, se detienen si cambia el proyecto y compartir promesa no devuelve vacío.
await caso('#378-B4 120 IDs en 1 lote, lotes >500 en serie, corte al cambiar de proyecto y promesa compartida íntegra', async () => {
  const { A, B } = await preparar(A => {
    for (let id = 1; id <= 130; id++) db.entries.push(nuevo(id, A, 'Recuerdo ' + id));
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c130', noteId: '130', x: 10, y: 10, w: 260 }],
      edges: [],
      groups: [],
      omitted: Array.from({ length: 120 }, (_, i) => String(i + 1)),
    });
  });
  // 120 IDs en 1 sola consulta por lote.
  const ids120 = Array.from({ length: 120 }, (_, i) => String(i + 1));
  const res120 = await backend.loadOmittedNotes(A, ids120);
  assert.equal(res120.length, 120);
  assert.equal(f.entriesByIdsCalls.length, 1, '120 omitted se resuelven en 1 sola llamada');

  // Dos aperturas solapadas comparten 1 sola llamada y ambas reciben la lista completa (sin cancelación compartida).
  f.entriesByIdsCalls = [];
  let releaseShared;
  f.entriesByIdsDeferred = { promise: new Promise(res => { releaseShared = res; }) };
  const p1 = backend.loadOmittedNotes(A, ids120);
  const p2 = backend.loadOmittedNotes(A, ids120);
  await wait(10);
  assert.equal(f.entriesByIdsCalls.length, 1, 'aperturas solapadas con mismos IDs comparten 1 llamada');
  releaseShared();
  const [r1, r2] = await Promise.all([p1, p2]);
  f.entriesByIdsDeferred = null;
  assert.equal(r1.length, 120);
  assert.equal(r2.length, 120);

  // Con 1200 IDs (3 lotes de 500) en serie: cambiar de proyecto durante el 1er lote impide iniciar los lotes 2 y 3.
  f.entriesByIdsCalls = [];
  f.entriesByIdsMaxActive = 0;
  let releaseChunk;
  f.entriesByIdsDeferred = { promise: new Promise(res => { releaseChunk = res; }) };
  const ids1200 = Array.from({ length: 1200 }, (_, i) => String(i + 1));
  const pSeries = backend.loadOmittedNotes(A, ids1200);
  await wait(10);
  assert.equal(f.entriesByIdsCalls.length, 1, 'solo 1er lote iniciado (en serie)');
  assert.equal(f.entriesByIdsMaxActive, 1, 'lotes de una carga corren en serie');
  await appActions.selectProject(B);
  await wait(90);
  releaseChunk();
  const resAfterSwitch = await pSeries;
  f.entriesByIdsDeferred = null;
  assert.deepEqual(resAfterSwitch, []);
  assert.equal(f.entriesByIdsCalls.length, 1, 'al cambiar de proyecto no se inician los lotes 2 y 3');
});

// #378-B3-placed. Fallo al restaurar una tarjeta guardada fuera de los 60 avisa 1 vez, ofrece Reintentar y no borra ni guarda degradado.
await caso('#378-B3-placed fallo al restaurar tarjeta guardada fuera de los 60 avisa una vez, conserva tarjeta y permite reintentar', async () => {
  const { A } = await preparar(A => {
    for (let id = 1; id <= 65; id++) {
      db.entries.push(nuevo(id, A, id === 1 ? 'Tarjeta guardada fuera de 60' : 'Recuerdo ' + id));
    }
    f.entriesByIdsFails = true;
    db.canvas[A] = JSON.stringify({
      cards: [
        { id: 'c1', noteId: '1', x: 10, y: 10, w: 260 },
        ...Array.from({ length: 60 }, (_, i) => ({ id: 'c' + (i + 6), noteId: String(i + 6), x: 10, y: 10, w: 260 })),
      ],
      edges: [],
      groups: [],
    });
  });
  const diskBefore = db.canvas[A];
  // Debe haber avisado al usuario con acción Reintentar, sin borrar c1 ni guardar el lienzo degradado.
  const aviso = app.toasts.find(t => t.tone === 'bad' && t.action?.label === 'Reintentar');
  assert.ok(aviso, 'emite aviso con acción Reintentar al fallar la restauración de c1');
  assert.ok(app.w.canvas[A].cards.some(c => c.id === 'c1'), 'conserva la tarjeta c1 en el lienzo');
  assert.equal(guardia.pendiente(), false, 'no marca edición pendiente ni guarda lienzo degradado');
  assert.equal(db.canvas[A], diskBefore, 'no reescribe el lienzo en disco');

  // Un refresco posterior mientras sigue fallando NO repite el aviso.
  const toastsAntesRefresco = app.toasts.length;
  await appActions.searchBrain('');
  await wait(40);
  assert.equal(app.toasts.length, toastsAntesRefresco, 'no repite el aviso en cada refresco');

  // Al desaparecer el fallo y pulsar Reintentar, recupera título y cuerpo de c1.
  f.entriesByIdsFails = false;
  aviso.action.run();
  await wait(40);
  const recuperada = app.w.notes.find(n => n.id === '1');
  assert.equal(recuperada?.title, 'Tarjeta guardada fuera de 60', 'Reintentar restaura título');
  assert.equal(recuperada?.body, 'Cuerpo 1', 'Reintentar restaura cuerpo');
});

// #378-2. Si no se puede cargar, avisa y sigue en omitted; nunca se quita de omitted antes de tener la tarjeta.
await caso('#378-2 fallo al cargar avisa y conserva omitted; nunca quita de omitted antes de tener la tarjeta', async () => {
  const { A } = await preparar(A => {
    for (let id = 1; id <= 65; id++) db.entries.push(nuevo(id, A, 'Recuerdo ' + id));
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c65', noteId: '65', x: 10, y: 10, w: 260 }],
      edges: [],
      groups: [],
      omitted: ['1'],
    });
  });
  let rejectEntry;
  f.entryDeferred = { promise: new Promise((_, rej) => { rejectEntry = rej; }) };
  const toastsAntes = app.toasts.length;
  const p = app.abrirNotaEnBrain('1');
  await wait(10);
  // Mientras la carga está en vuelo, sigue en omitted y no hay tarjeta.
  assert.deepEqual(app.w.canvas[A].omitted, ['1'], 'sigue en omitted durante la carga');
  assert.equal(app.w.canvas[A].cards.some(c => c.noteId === '1'), false, 'sin tarjeta antes de cargar');

  rejectEntry(new Error('fallo de lectura'));
  await p;
  f.entryDeferred = null;
  assert.deepEqual(app.w.canvas[A].omitted, ['1'], 'tras fallar sigue en omitted');
  assert.equal(app.w.canvas[A].cards.some(c => c.noteId === '1'), false, 'tras fallar no crea tarjeta');
  assert.ok(app.toasts.length > toastsAntes, 'emite aviso al usuario');
  assert.ok(app.toasts.slice(toastsAntes).some(t => t.tone === 'bad'), 'aviso de error');
});

// #378-3. Un recuerdo archivado o borrado en omitted no se ofrece como recuperable y no provoca errores.
await caso('#378-3 recuerdo archivado o borrado en omitted no se ofrece ni provoca errores', async () => {
  const { A } = await preparar(A => {
    for (let id = 1; id <= 65; id++) db.entries.push(nuevo(id, A, 'Recuerdo ' + id));
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c65', noteId: '65', x: 10, y: 10, w: 260 }],
      edges: [],
      groups: [],
      omitted: ['999', '1', 'no-numerico'],
    });
  });
  const toastsAntes = app.toasts.length;
  const faltantes = pure.omittedFaltantes(app.w.canvas[A].omitted, new Set(app.w.notes.map(n => n.id)));
  assert.deepEqual(faltantes, ['999', '1'], 'filtra ids no numéricos sin fallar');
  const recuperables = await backend.loadOmittedNotes(A, faltantes);
  assert.deepEqual(recuperables.map(n => n.id), ['1'], 'el borrado (999) no se ofrece y el vivo (1) sí');
  assert.equal(app.toasts.length, toastsAntes, 'sin toasts de error al inspeccionar omitted con borrados');
  assert.equal(f.avisos.length, 0, 'sin avisos de error del backend');
});

// #378-5. Cambiar de proyecto durante la carga no mezcla recuerdos ni modifica omitted del proyecto anterior o nuevo.
await caso('#378-5 cambiar de proyecto durante la carga no mezcla proyectos', async () => {
  const { A, B } = await preparar(A => {
    for (let id = 1; id <= 65; id++) db.entries.push(nuevo(id, A, 'Antiguo A ' + id));
    db.canvas[A] = JSON.stringify({
      cards: [{ id: 'c65', noteId: '65', x: 10, y: 10, w: 260 }],
      edges: [],
      groups: [],
      omitted: ['1'],
    });
  });
  let resolveEntry;
  let resolveBatch;
  f.entryDeferred = { promise: new Promise(res => { resolveEntry = res; }) };
  f.entriesByIdsDeferred = { promise: new Promise(res => { resolveBatch = res; }) };
  const toastsAntes = app.toasts.length;
  const pOmitted = backend.loadOmittedNotes(A, ['1']);
  const pOpen = app.abrirNotaEnBrain('1');
  await wait(10);
  // Cambia de proyecto A -> B mientras las lecturas de A están en vuelo.
  await appActions.selectProject(B);
  await wait(90);
  resolveEntry();
  resolveBatch();
  const resOmitted = await pOmitted;
  await pOpen;
  f.entryDeferred = null;
  f.entriesByIdsDeferred = null;

  assert.deepEqual(resOmitted, [], 'loadOmittedNotes descarta resultados tras cambiar de proyecto');
  assert.equal(app.projectId(), B);
  assert.equal(app.w.canvas[B].cards.some(c => c.noteId === '1'), false, 'B no recibe tarjeta de A');
  assert.equal(app.w.notes.some(n => n.id === '1'), false, 'B no recibe recuerdo de A');
  assert.equal('omitted' in app.w.canvas[B], false, 'B no hereda omitted de A');
  assert.deepEqual(JSON.parse(db.canvas[A]).omitted, ['1'], 'A conserva su omitted intacto');
  assert.equal(app.toasts.length, toastsAntes, 'sin toasts tardíos al cambiar de proyecto');
});

// #378-B5. Tarjeta recuperada y guardada conserva título y cuerpo tras A -> B -> A y tras reinicio limpio.
await caso('#378-B5 tarjeta recuperada conserva título y cuerpo tras guardar, A -> B -> A y reinicio limpio', async () => {
  const { A, B } = await preparar(A => {
    for (let id = 1; id <= 65; id++) {
      db.entries.push(nuevo(id, A, id === 1 ? 'Decisión fundacional persistente' : 'Recuerdo ' + id));
    }
    db.canvas[A] = JSON.stringify({
      cards: Array.from({ length: 60 }, (_, i) => ({ id: 'c' + (i + 6), noteId: String(i + 6), x: 10, y: 10, w: 260 })),
      edges: [],
      groups: [],
      omitted: ['1'],
    });
  });
  await app.abrirNotaEnBrain('1');
  await wait(100);
  assert.equal(guardia.pendiente(), false, 'guardado completado');
  assert.ok(JSON.parse(db.canvas[A]).cards.some(c => c.id === 'c1'));

  // A -> B -> A: el recuerdo 1 sigue fuera de los 60, pero se resuelve al cargar el lienzo.
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  const trasVolver = app.w.notes.find(n => n.id === '1');
  assert.equal(trasVolver?.title, 'Decisión fundacional persistente', 'título conservado tras A -> B -> A');
  assert.equal(trasVolver?.body, 'Cuerpo 1', 'cuerpo conservado tras A -> B -> A');

  // Reinicio limpio (nuevo RealBackend + createApp leyendo el lienzo persistido en db.canvas[A]).
  const backend2 = new RealBackend();
  const app2 = createApp(backend2);
  await app2.boot();
  await appActions.selectProject(B); await wait(90);
  await appActions.selectProject(A); await wait(90);
  const trasReinicio = app2.w.notes.find(n => n.id === '1');
  assert.equal(trasReinicio?.title, 'Decisión fundacional persistente', 'título conservado tras reinicio limpio');
  assert.equal(trasReinicio?.body, 'Cuerpo 1', 'cuerpo conservado tras reinicio limpio');
});

assert.deepEqual(fallos, [], 'casos fallidos de #359');
console.log('ok');
process.exit(0);
