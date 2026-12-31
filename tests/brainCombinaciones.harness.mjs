// Arnés de tests/brainCombinaciones.test.ts (#349): almacén, backend y lienzo reales sobre un núcleo simulado con estado.
// Cruza la aceptación de una propuesta con lo que puede ocurrir a la vez y con un refresco de Brain rápido, lento o fallido.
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
// El guardado diferido (700 ms) se acorta: aquí importa el orden, no la espera.
const reloj = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...r) => reloj(fn, ms === 700 ? 60 : ms, ...r);
const wait = ms => new Promise(r => reloj(r, ms));
const puerta = () => { let abrir; const p = new Promise(r => (abrir = r)); return Object.assign(p, { abrir }); };

// --- Núcleo simulado: lo que se lee es lo que había al empezar la lectura.
const f = (globalThis.fixture = { git: null, decision: null, busquedas: [], falla: false, avisos: [], n: { inf: 0, entrada: 100, link: 0 } });
const db = { inferences: [], entries: [], links: [], canvas: {} };
const nuevo = (id, project, title) => ({ id, project, version: 1, title, body: 'Cuerpo ' + id, kind: 'decision', updated: 1 });
f.brain = {
  inferences: async p => structuredClone(db.inferences.filter(i => i.project === p)),
  search: async p => {
    const leido = structuredClone(db.entries.filter(e => e.project === p));
    const paso = f.busquedas.shift();
    if (paso === 'falla') throw new Error('búsqueda no disponible');
    await paso;
    return leido;
  },
  decide: async (p, id, approve) => {
    await f.decision;
    const i = db.inferences.findIndex(x => x.id === id && x.project === p);
    if (i < 0) throw new Error('la inferencia ya no está disponible en este proyecto');
    const [inf] = db.inferences.splice(i, 1);
    if (!approve) return null;
    db.entries.push(nuevo(++f.n.entrada, p, inf.draft.title));
    return f.n.entrada;
  },
  forget: async (p, id) => { db.entries = db.entries.filter(e => e.id !== id); db.links = db.links.filter(l => l.from !== id && l.to !== id); },
  links: async p => structuredClone(db.links.filter(l => l.project === p)),
  memoryLinks: async () => [],
  link: async (p, l) => {
    if (!f.permisivo && ![l.from, l.to].every(id => db.entries.some(e => e.id === id))) throw new Error('los dos recuerdos deben estar disponibles en este proyecto');
    if (f.linkFalla) throw new Error('relación no guardada');
    db.links.push({ ...l, project: p, id: ++f.n.link });
    return f.n.link;
  },
  unlink: async (p, id) => { f.quitadas.push(id); db.links = db.links.filter(l => l.id !== id); },
  canvas: async p => db.canvas[p] ?? null,
  saveCanvas: async (p, v) => { if (f.falla) throw new Error('disco lleno'); db.canvas[p] = v; },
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
export const sessions = { list: emptyList };
export const git = { status: async () => { await f.git; return null; }, log: emptyList, branchInventory: async () => null };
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
const avisar = appActions.pushToast;
appActions.pushToast = function (m, tipo) { if (tipo === 'error') f.avisos.push(m); return avisar.call(this, m, tipo); };
const backend = new RealBackend();
const app = createApp(backend);
await app.boot();
const guardia = app.lienzoGuardia;

let A = '', casos = 0;
/** Proyecto nuevo en cada caso: dos propuestas conectadas al recuerdo 1, que ya tiene una relación con el 2. */
async function preparar() {
  A = 'A' + ++casos;
  Object.assign(f, { git: null, decision: null, busquedas: [], falla: false, linkFalla: false, permisivo: false, quitadas: [] });
  await appActions.selectProject('B'); await wait(90);
  const [u, v] = [++f.n.entrada, ++f.n.entrada];
  const [p, q] = [++f.n.inf, ++f.n.inf];
  db.entries = [nuevo(u, A, 'Uno'), nuevo(v, A, 'Dos')];
  db.inferences = [p, q].map(id => ({ id, project: A, draft: { kind: 'decision', title: 'Propuesta ' + id, body: '' } }));
  db.links = [{ id: ++f.n.link, project: A, from: u, to: v, kind: 'depende', note: 'previa' }];
  db.canvas = { [A]: JSON.stringify({ groups: [{ id: 'g', label: 'G', x: 500, y: 500, w: 400, h: 400 }],
    cards: [{ id: 'c' + u, noteId: '' + u, x: 0, y: 0, w: 260 }, { id: 'c' + v, noteId: '' + v, x: 0, y: 300, w: 260 },
      { id: 'cinf-' + p, noteId: 'inf-' + p, x: 510, y: 520, w: 333, proposed: true }, { id: 'cinf-' + q, noteId: 'inf-' + q, x: 510, y: 720, w: 222, proposed: true }],
    edges: [{ from: 'c' + u, to: 'cinf-' + p }, { from: 'cinf-' + p, to: 'cinf-' + q }] }) };
  await appActions.selectProject(A); await wait(90);
  assert.equal(app.lienzoListo(), true); assert.equal(guardia.pendiente(), false);
  f.avisos = [];
  return { p, q, u, previa: u + '>' + v };
}
const errores = () => f.avisos;
const tarjetas = (cv, inf, e) => cv.cards.filter(c => c.noteId === 'inf-' + inf || c.noteId === String(e)).map(c => [c.id, c.x, c.y, c.w, !!c.proposed].join());
const disco = () => JSON.parse(db.canvas[A]);
const pares = () => db.links.map(l => l.from + '>' + l.to).sort();
const una = (inf, e, sitio, donde = '') => {
  assert.deepEqual(tarjetas(app.w.canvas[A], inf, e), [['c' + e, ...sitio, false].join()], 'vista: una tarjeta ' + donde);
  assert.deepEqual(tarjetas(disco(), inf, e), [['c' + e, ...sitio, false].join()], 'disco: una tarjeta ' + donde);
};
const P = [510, 520, 333], Q = [510, 720, 222];
const contenido = e => app.w.notes.some(n => n.id === String(e) && n.title.startsWith('Propuesta'));
const fallos = [], tabla = [];
const caso = async (accion, refresco, fn) => {
  const nombre = accion + (refresco ? ' · refresco ' + refresco : '');
  const limite = new Promise((_, no) => reloj(() => no(new Error('sin respuesta en 3 s')), 3000));
  try { await Promise.race([fn(await preparar()), limite]); tabla.push(nombre); console.log('ok    ' + nombre); }
  catch (e) { fallos.push(nombre); console.log('FALLO ' + nombre + ': ' + e.message.split('\n').slice(0, 12).join(' '));
    // Lo que haya quedado atascado no debe alterar los casos siguientes.
    Object.assign(f, { falla: false, linkFalla: false, permisivo: true }); f.decision?.abrir(); await wait(90); await guardia.guardar();
  }
};
/** Prepara cómo acabará el refresco que sigue a la aceptación; `fin` deja llegar el lento. */
const refresca = modo => {
  if (modo === 'fallido') { f.busquedas.push('falla'); return { fin: async () => {} }; }
  if (modo === 'rápido') return { fin: async () => {} };
  const g = puerta(); f.busquedas.push(g);
  return { fin: async () => { g.abrir(); await wait(10); } };
};
const aceptar = id => backend.decideProposal('inf-' + id, true);
/** Lo que debe cumplirse siempre al acabar: nada pendiente, una tarjeta, relación previa intacta y lo mismo al recargar. */
const cerrarCaso = async (x, e, relaciones, { conTarjeta = true } = {}) => {
  await wait(90); assert.equal(await guardia.guardar(), true, 'todo guardado'); assert.equal(guardia.pendiente(), false);
  const ver = donde => { if (conTarjeta) una(x.p, e, P, donde); else assert.deepEqual([tarjetas(app.w.canvas[A], x.p, e), tarjetas(disco(), x.p, e)], [[], []], 'sin tarjeta ' + donde); };
  ver('al acabar'); assert.deepEqual(pares(), [...relaciones].sort()); assert.deepEqual(f.quitadas, [], 'no se borra ninguna relación');
  await appActions.selectProject('B'); await wait(90); await appActions.selectProject(A); await wait(90);
  ver('al recargar'); assert.deepEqual(pares(), [...relaciones].sort());
  if (conTarjeta) assert.ok(contenido(e), 'con contenido al recargar');
};

for (const modo of ['rápido', 'lento', 'fallido']) {
  // La respuesta del núcleo basta para convertir la tarjeta: el refresco solo trae su contenido.
  await caso('aceptar y cambiar de proyecto', modo, async x => {
    const r = refresca(modo); const d = aceptar(x.p); await wait(5); const e = f.n.entrada;
    await appActions.selectProject('B'); await r.fin(); assert.equal(await d, true);
    assert.equal(app.projectId(), 'B'); await wait(90);
    await appActions.selectProject(A); await wait(20); assert.ok(contenido(e));
    await cerrarCaso(x, e, [x.previa, x.u + '>' + e]);
  });
  await caso('aceptar y volver antes de la respuesta', modo, async x => {
    f.decision = puerta(); const d = aceptar(x.p); await wait(5);
    await appActions.selectProject('B');
    // La carga de A lee Brain antes de la aceptación y se queda esperando a Git.
    f.git = puerta(); const carga = appActions.selectProject(A); await wait(10);
    const r = refresca(modo); f.decision.abrir(); assert.equal(await d, true); await wait(10); const e = f.n.entrada;
    f.git.abrir(); await carga; await r.fin(); await wait(10);
    assert.equal(contenido(e), modo !== 'fallido', 'la lectura anterior no pisa el recuerdo');
    assert.ok(app.w.notes.some(n => n.id === String(x.u)), 'el resto de recuerdos sigue');
    assert.deepEqual(app.w.notes.filter(n => n.status === 'proposal').map(n => n.id), ['inf-' + x.q], 'queda solo la otra propuesta');
    await cerrarCaso(x, e, [x.previa, x.u + '>' + e]);
  });
  await caso('aceptar otra', modo, async x => {
    // Con el lento, el primer refresco llega después del segundo.
    const r = refresca(modo); const d = aceptar(x.p); await wait(5); const e = f.n.entrada;
    const d2 = aceptar(x.q); await wait(10); await r.fin(); assert.deepEqual([await d, await d2], [true, true]);
    assert.ok(contenido(e) && contenido(e + 1), 'los dos recuerdos conservan su contenido');
    await wait(90); una(x.q, e + 1, Q);
    await cerrarCaso(x, e, [x.previa, x.u + '>' + e, e + '>' + (e + 1)]);
  });
  await caso('aceptar y archivar un extremo antes de guardar', modo, async x => {
    const r = refresca(modo); const d = aceptar(x.p); await wait(5); const e = f.n.entrada;
    // El refresco del archivado acaba igual que el de la aceptación; el autoguardado no espera a ninguno.
    const r2 = refresca(modo); const ar = backend.archiveNote(String(x.u));
    await wait(90); assert.deepEqual(errores(), [], 'no se intenta la relación imposible'); assert.equal(guardia.pendiente(), false, 'nada imposible queda pendiente');
    await backend.larryRefresh(); assert.ok(!app.w.canvas[A].cards.some(c => c.id === 'c' + x.u), 'otro cambio no repone la archivada');
    await r.fin(); await r2.fin(); await d; await ar;
    await cerrarCaso(x, e, []);
  });
  await caso('aceptar y archivar el propio recuerdo', modo, async x => {
    const r = refresca(modo); const d = aceptar(x.p); await wait(5); await r.fin(); await d; const e = f.n.entrada;
    // Si el refresco falló, el recuerdo aún no está en la lista y no se puede archivar hasta la siguiente lectura.
    if (modo === 'fallido') { assert.equal(contenido(e), false); await appActions.searchBrain(''); }
    const r2 = refresca(modo); const ar = backend.archiveNote(String(e));
    await wait(90); assert.deepEqual(errores(), []); assert.equal(guardia.pendiente(), false); await r2.fin(); await ar;
    await cerrarCaso(x, e, [x.previa], { conTarjeta: false });
  });
  await caso('aceptar y cerrar la ventana', modo, async x => {
    const r = refresca(modo); const d = aceptar(x.p); await wait(5); const e = f.n.entrada;
    assert.equal(guardia.pendiente(), true, 'el cierre lo cuenta en cuanto confirma el núcleo');
    assert.equal(await guardia.guardar(), true); assert.equal(guardia.pendiente(), false);
    una(x.p, e, P, 'al cerrar'); assert.deepEqual(pares(), [x.previa, x.u + '>' + e].sort());
    await r.fin(); assert.equal(await d, true);
    await cerrarCaso(x, e, [x.previa, x.u + '>' + e]);
  });
  await caso('aceptar con fallo al guardar', modo, async x => {
    f.falla = true; const r = refresca(modo); const d = aceptar(x.p); await wait(90); const e = f.n.entrada;
    assert.equal(guardia.pendiente(), true); assert.ok(errores().length, 'el fallo se avisa'); await r.fin(); await d;
    assert.equal(await guardia.guardar(), false); f.falla = false;
    await cerrarCaso(x, e, [x.previa, x.u + '>' + e]);
  });
}
await caso('archivar un extremo no oculta otro fallo al relacionar ni toca relaciones ajenas', '', async x => {
  // La relación previa se conserva hasta que Brain la borre; la otra conexión nueva sigue pendiente y avisa.
  f.linkFalla = true; await aceptar(x.p); const e = f.n.entrada; await aceptar(x.q); await wait(5);
  await backend.archiveNote(String(x.u)); assert.equal(await guardia.guardar(), false); assert.equal(guardia.pendiente(), true);
  assert.ok(errores().some(m => m.includes('relación no guardada')), 'el fallo real se avisa');
  f.linkFalla = false; await cerrarCaso(x, e, [e + '>' + (e + 1)]);
});
assert.deepEqual(fallos, []);
assert.equal(tabla.length, 22);
console.log('ok'); process.exit(0);
