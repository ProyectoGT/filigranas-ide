import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BranchEntry, BranchInventory, Change, PrDraft, PrInfo, Proof, Review } from '../src/ipc.ts';
import {
  construirResumen,
  contarCambios,
  describirDivergencia,
  estadoArbol,
  prDeRama,
} from '../src/next3/data/larryResumen.ts';
import { crearPublicacion, estadoPr, type Edicion } from '../src/next3/data/entrega.ts';
import {
  cambiosVisibles,
  contarFuentes,
  estadoArchivo,
  existeEnDisco,
  resumenLineas,
  unirCambiosPorRuta,
} from '../src/next3/data/larryCambios.ts';
import { seleccionIndice } from '../src/next3/data/larryRevision.ts';

const cambio = (patch: Partial<Change>): Change => ({
  path: 'src/a.ts',
  orig: null,
  status: 'M',
  staged: null,
  unstaged: null,
  adds: 1,
  dels: 0,
  ...patch,
});

const rama = (patch: Partial<BranchEntry>): BranchEntry => ({
  name: 'main',
  refName: 'refs/heads/main',
  local: true,
  remote: false,
  remoteName: null,
  remoteRef: null,
  upstream: null,
  published: false,
  active: false,
  isDefault: false,
  ahead: 0,
  behind: 0,
  diverged: false,
  headOid: 'abc1234',
  shortOid: 'abc1234',
  subject: 'commit base',
  author: 'Bilal',
  committedAt: '2026-12-13T00:00:00Z',
  mergedIntoDefault: false,
  worktreePath: null,
  agents: [],
  ...patch,
});

const inventario = (patch: Partial<BranchInventory> = {}): BranchInventory => ({
  activeBranch: 'ide/tarea',
  headSha: 'abc1234def5678',
  defaultBranch: 'main',
  defaultRef: 'refs/remotes/origin/main',
  hasRemote: true,
  repository: 'ProyectoGT/filigranas-ide',
  branches: [
    rama({ name: 'main', isDefault: true, mergedIntoDefault: true, remote: true, remoteRef: 'origin/main', published: true, upstream: 'origin/main' }),
    rama({ name: 'ide/tarea', active: true, ahead: 0, behind: 0, published: false, upstream: null, remote: false }),
  ],
  ...patch,
});

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const baseDraft = (patch: Partial<PrDraft> = {}): PrDraft => ({
  branch: 'feat/rf18',
  head: 'a'.repeat(40),
  repository: 'ProyectoGT/filigranas-ide',
  bases: ['main'],
  base: 'main',
  title: 'Título inicial',
  body: 'Cuerpo inicial',
  commits: ['feat: dominio'],
  dirty: false,
  existing: null,
  previous: null,
  blocked: null,
  remoteError: null,
  taskId: null,
  larryChecked: true,
  workSession: null,
  ...patch,
});

const basePrInfo = (patch: Partial<PrInfo> = {}): PrInfo => ({
  number: 77,
  url: 'https://github.com/ProyectoGT/filigranas-ide/pull/77',
  state: 'OPEN',
  isDraft: true,
  branch: 'feat/rf18',
  base: 'main',
  head: 'a'.repeat(40),
  checks: [1, 0, 0],
  checksState: 'success',
  checksKnown: true,
  review: null,
  mergeState: 'CLEAN',
  observedAt: 1700000000,
  ...patch,
});

// --- larryResumen.ts ---

test('RF-18 larryResumen: prDeRama prioriza PR abierta o borrador sobre PR cerrada o fusionada previa de la misma rama', () => {
  const closedThenOpen = [
    { n: 10, branch: 'feat/x', state: 'closed', checks: [] as string[][] },
    { n: 12, branch: 'feat/x', state: 'open', checks: [['1 ok', 'ok']] },
  ];
  assert.equal(prDeRama(closedThenOpen, 'feat/x')?.n, 12);

  const mergedThenDraft = [
    { n: 20, branch: 'feat/y', state: 'merged', checks: [] as string[][] },
    { n: 25, branch: 'feat/y', state: 'draft', checks: [] as string[][] },
  ];
  assert.equal(prDeRama(mergedThenDraft, 'feat/y')?.n, 25);

  const uppercaseOpen = [
    { n: 30, branch: 'feat/z', state: 'CLOSED', checks: [] as string[][] },
    { n: 31, branch: 'feat/z', state: 'OPEN', checks: [] as string[][] },
  ];
  assert.equal(prDeRama(uppercaseOpen, 'feat/z')?.n, 31);

  const forkThenExact = [
    { n: 40, branch: 'otro:feat/w', state: 'open', checks: [] as string[][] },
    { n: 41, branch: 'feat/w', state: 'open', checks: [] as string[][] },
  ];
  assert.equal(prDeRama(forkThenExact, 'feat/w')?.n, 41);
});

test('RF-18 larryResumen: estadoArbol no declara limpio si hay preparados o sinPreparar aunque total sea 0', () => {
  assert.equal(estadoArbol({ total: 0, preparados: 1, sinPreparar: 0, conflictos: 0 }), 'preparado');
  assert.equal(estadoArbol({ total: 0, preparados: 0, sinPreparar: 2, conflictos: 0 }), 'sin-preparar');
  assert.equal(estadoArbol({ total: 0, preparados: 1, sinPreparar: 1, conflictos: 0 }), 'mixto');
  assert.equal(estadoArbol({ total: 1, preparados: 0, sinPreparar: 0, conflictos: 0 }), 'desconocido');
});

test('RF-18 larryResumen: describirDivergencia no inventa ceros ni texto roto ante NaN o negativos', () => {
  assert.equal(describirDivergencia(Number.NaN, 0, true), 'Divergencia desconocida');
  assert.equal(describirDivergencia(0, Number.POSITIVE_INFINITY, true), 'Divergencia desconocida');
  assert.equal(describirDivergencia(-1, 0, true), 'Divergencia desconocida');
  assert.equal(describirDivergencia(0, -2, true), 'Divergencia desconocida');
  assert.equal(describirDivergencia(0, 0, false), 'Sin referencia remota');
});

test('RF-18 larryResumen: construirResumen no atribuye upstream de otra rama del gitStatus a la rama activa sin referencia', () => {
  const r = construirResumen({
    inventory: inventario(),
    branch: 'main',
    upstream: 'origin/main',
    ahead: 3,
    behind: 1,
    cambios: contarCambios([]),
    sessionBranch: null,
    checkout: '/tmp/repo',
    prs: [
      { n: 101, branch: 'ide/tarea', state: 'closed', checks: [] },
      { n: 102, branch: 'ide/tarea', state: 'open', checks: [['2 correctas', 'ok']] },
    ],
    github: 'ok',
  });
  assert.equal(r.ramaActual, 'ide/tarea');
  assert.equal(r.divergencia, 'Sin referencia remota');
  assert.deepEqual(r.pr, { n: 102, estado: 'open', ok: 1, mal: 0, pendientes: 0 });
});

test('RF-18 larryResumen: contarCambios ignora espacios en blanco en staged/unstaged', () => {
  const c = contarCambios([
    cambio({ path: 'a.ts', status: 'M', staged: ' ', unstaged: 'M' }),
    cambio({ path: 'b.ts', status: 'M', staged: 'M', unstaged: '  ' }),
  ]);
  assert.deepEqual(c, { total: 2, preparados: 1, sinPreparar: 1, conflictos: 0 });
});

// --- entrega.ts ---

test('RF-18 entrega: transiciona estado antes de await cancel y evita carreras concurrentes en cancelar/cargar/revisar/confirmar', async () => {
  const cancelGate = deferred<void>();
  const cancels: string[] = [];
  let draftCalls = 0;
  let publishCalls = 0;

  const p = crearPublicacion({
    draft: async () => {
      draftCalls++;
      return baseDraft();
    },
    review: async () => ({ id: 'rev-1', message: 'Publicar PR', code: 'abc1234' }),
    publish: async () => {
      publishCalls++;
      return basePrInfo();
    },
    cancel: async (id: string) => {
      cancels.push(id);
      await cancelGate.promise;
    },
  });

  await p.cargar();
  await p.revisar({ title: 'PR 1', body: 'cuerpo', asDraft: true });
  assert.equal(p.estado().fase, 'confirmando');

  // Inicia cargar() mientras deps.cancel('rev-1') queda pendiente.
  const cargarPromise = p.cargar('main');
  // Inmediatamente debe haber salido de confirmando y limpiado review para impedir confirmar() o doble cancel().
  assert.equal(p.estado().fase, 'cargando');
  assert.equal(p.estado().review, null);

  await p.confirmar('abc1234');
  assert.equal(publishCalls, 0);

  // Una segunda operación concurrente no debe cancelar 'rev-1' por duplicado ni dejar que cargarPromise obsoleto avance.
  const cargar2Promise = p.cargar('release');
  assert.deepEqual(cancels, ['rev-1']);

  cancelGate.resolve();
  await Promise.all([cargarPromise, cargar2Promise]);
  // Solo la segunda carga (turno vigente) debe haber pedido draft tras el cancel.
  assert.equal(draftCalls, 2); // 1 inicial + 1 de cargar2Promise
  assert.equal(p.estado().fase, 'edicion');
});

test('RF-18 entrega: cancelar() en vuelo no pisa una carga posterior iniciada mientras cancel() esperaba', async () => {
  const cancelGate = deferred<void>();
  const draftGate = deferred<PrDraft>();
  let draftCount = 0;

  const p = crearPublicacion({
    draft: async () => {
      draftCount++;
      if (draftCount === 1) return baseDraft();
      return draftGate.promise;
    },
    review: async () => ({ id: 'rev-1', message: 'Publicar PR', code: 'abc1234' }),
    publish: async () => basePrInfo(),
    cancel: async () => {
      await cancelGate.promise;
    },
  });

  await p.cargar();
  await p.revisar({ title: 'PR 1', body: 'cuerpo', asDraft: false });
  const cancelPromise = p.cancelar();
  assert.equal(p.estado().fase, 'edicion');

  const reloadPromise = p.cargar();
  assert.equal(p.estado().fase, 'cargando');

  cancelGate.resolve();
  await cancelPromise;
  // cancelar() no debe haber pisado fase 'cargando' de reloadPromise.
  assert.equal(p.estado().fase, 'cargando');

  draftGate.resolve(baseDraft({ base: 'develop' }));
  await reloadPromise;
  assert.equal(p.estado().fase, 'edicion');
  assert.equal(p.estado().draft?.base, 'develop');
});

test('RF-18 entrega: confirmar publica siempre el draft y la edicion congelados al iniciar revisar(), aunque muten en vuelo', async () => {
  const reviewGate = deferred<Review>();
  const published: Array<{ draft: PrDraft; edicion: Edicion; proof: Proof }> = [];
  const draftObj = baseDraft({ head: '1'.repeat(40) });
  const edicionMutable: Edicion = { title: 'Original', body: 'Cuerpo original', asDraft: true };

  const p = crearPublicacion({
    draft: async () => draftObj,
    review: async () => reviewGate.promise,
    publish: async (d, e, proof) => {
      published.push({ draft: d, edicion: e, proof });
      return basePrInfo({ head: d.head });
    },
    cancel: async () => {},
  });

  await p.cargar();
  const revPromise = p.revisar(edicionMutable);
  // Mutaciones externas mientras deps.review() está en vuelo:
  edicionMutable.title = 'Mutado en vuelo';
  edicionMutable.asDraft = false;
  draftObj.head = '9'.repeat(40);

  reviewGate.resolve({ id: 'rev-frozen', message: 'Confirmar', code: '1111111' });
  await revPromise;

  await p.confirmar('  1111111  ');
  assert.equal(published.length, 1);
  assert.equal(published[0].edicion.title, 'Original');
  assert.equal(published[0].edicion.asDraft, true);
  assert.equal(published[0].draft.head, '1'.repeat(40));
  assert.deepEqual(published[0].proof, { id: 'rev-frozen', typed: '1111111' });
});

test('RF-18 entrega: rechaza review con code o id vacíos y limpia draft obsoleto tras fallo en cargar()', async () => {
  let failDraft = false;
  let published = 0;
  const cancels: string[] = [];

  const p = crearPublicacion({
    draft: async () => {
      if (failDraft) throw new Error('sin acceso al repo');
      return baseDraft();
    },
    review: async () => ({ id: 'rev-empty', message: 'Publicar', code: '   ' }),
    publish: async () => {
      published++;
      return basePrInfo();
    },
    cancel: async (id: string) => {
      cancels.push(id);
    },
  });

  await p.cargar();
  await p.revisar({ title: 'T', body: 'B', asDraft: true });
  assert.equal(p.estado().fase, 'edicion');
  assert.equal(p.estado().review, null);
  assert.match(p.estado().error ?? '', /código|revisión/i);
  assert.deepEqual(cancels, ['rev-empty']);
  await p.confirmar('');
  assert.equal(published, 0);

  failDraft = true;
  await p.cargar('otra-base');
  assert.equal(p.estado().fase, 'edicion');
  assert.equal(p.estado().draft, null);
  assert.match(p.estado().error ?? '', /sin acceso al repo/);
  assert.equal(estadoPr({ state: ' open ', isDraft: true }), 'draft');
});

test('RF-18 entrega: cancelar() durante revisar() descarta la revisión tardía y nunca publica', async () => {
  const reviewGate = deferred<Review>();
  const cancels: string[] = [];
  let published = 0;

  const p = crearPublicacion({
    draft: async () => baseDraft(),
    review: async () => reviewGate.promise,
    publish: async () => {
      published++;
      return basePrInfo();
    },
    cancel: async (id: string) => {
      cancels.push(id);
    },
  });

  await p.cargar();
  const revPromise = p.revisar({ title: 'PR tardía', body: 'cuerpo', asDraft: true });
  assert.equal(p.estado().fase, 'revisando');

  await p.cancelar();
  assert.equal(p.estado().fase, 'edicion');

  reviewGate.resolve({ id: 'rev-late', message: 'Publicar', code: 'xyz9876' });
  await revPromise;

  assert.equal(p.estado().fase, 'edicion');
  assert.equal(p.estado().review, null);
  assert.deepEqual(cancels, ['rev-late']);
  await p.confirmar('xyz9876');
  assert.equal(published, 0);
});

// --- larryCambios.ts & larryRevision.ts ---

test('RF-18 larryCambios: unirCambiosPorRuta preserva conflicto y orig aunque lleguen en el segundo registro', () => {
  const mergedConflict = unirCambiosPorRuta([
    cambio({ path: 'src/x.ts', status: 'M', staged: 'M', unstaged: null }),
    cambio({ path: 'src/x.ts', status: '!', staged: '!', unstaged: '!' }),
  ]);
  assert.equal(mergedConflict.length, 1);
  assert.equal(mergedConflict[0].status, '!');
  assert.equal(estadoArchivo(mergedConflict[0]).etiqueta, 'Conflicto');
  assert.deepEqual(estadoArchivo(mergedConflict[0]).lados, []);
  assert.equal(cambiosVisibles(mergedConflict, 'conflictos').length, 1);
  assert.equal(cambiosVisibles(mergedConflict, 'indice').length, 0);
  assert.equal(cambiosVisibles(mergedConflict, 'arbol').length, 0);

  const mergedRename = unirCambiosPorRuta([
    cambio({ path: 'src/nuevo.ts', orig: null, status: 'M', staged: null, unstaged: 'M' }),
    cambio({ path: 'src/nuevo.ts', orig: 'src/viejo.ts', status: 'R', staged: 'R', unstaged: null }),
  ]);
  assert.equal(mergedRename[0].orig, 'src/viejo.ts');
  assert.equal(estadoArchivo(mergedRename[0]).etiqueta, 'Renombrado');
});

test('RF-18 larryCambios: resumenLineas trata NaN, Infinity y negativos como desconocidos, manteniendo 0 como conocido', () => {
  assert.deepEqual(resumenLineas(cambio({ adds: Number.NaN, dels: 0 })), { texto: 'sin recuento', conocido: false });
  assert.deepEqual(resumenLineas(cambio({ adds: 0, dels: Number.POSITIVE_INFINITY })), { texto: 'sin recuento', conocido: false });
  assert.deepEqual(resumenLineas(cambio({ adds: -1, dels: 2 })), { texto: 'sin recuento', conocido: false });
  assert.deepEqual(resumenLineas(cambio({ adds: 0, dels: 0 })), { texto: '+0 −0', conocido: true });
});

test('RF-18 larryCambios: existeEnDisco y contarFuentes manejan borrado+recreado, staged A + unstaged D y espacios', () => {
  assert.equal(existeEnDisco(cambio({ status: 'A', staged: 'A', unstaged: 'D' })), false);
  assert.equal(existeEnDisco(cambio({ status: 'D', staged: 'D', unstaged: 'M' })), true);
  assert.equal(existeEnDisco(cambio({ status: 'D', staged: 'D', unstaged: 'U' })), true);
  assert.equal(existeEnDisco(cambio({ status: '!', staged: '!', unstaged: '!' })), true);

  const fuentes = contarFuentes([
    cambio({ path: 'a.ts', status: 'M', staged: ' ', unstaged: 'M' }),
    cambio({ path: 'b.ts', status: 'M', staged: 'A', unstaged: ' ' }),
  ]);
  assert.deepEqual(fuentes, { total: 2, indice: 1, arbol: 1, conflictos: 0 });
});

test('RF-18 larryRevision: seleccionIndice maneja registros divididos D+U, renames con orig vacío y selecciones obsoletas', () => {
  const splitDU = [
    cambio({ path: 'src/recreado.ts', status: 'D', staged: 'D', unstaged: null }),
    cambio({ path: 'src/recreado.ts', status: 'U', staged: null, unstaged: 'U' }),
  ];
  assert.deepEqual(seleccionIndice(splitDU, ['src/recreado.ts'], 'preparar'), {
    archivos: ['src/recreado.ts'],
    rutas: ['src/recreado.ts'],
  });
  assert.deepEqual(seleccionIndice(splitDU, ['src/recreado.ts'], 'retirar'), {
    archivos: ['src/recreado.ts'],
    rutas: ['src/recreado.ts'],
  });

  const renameBlankOrig = [
    cambio({ path: 'src/nuevo.ts', orig: '   ', status: 'R', staged: 'R', unstaged: null }),
  ];
  assert.deepEqual(seleccionIndice(renameBlankOrig, ['src/nuevo.ts'], 'retirar'), {
    archivos: ['src/nuevo.ts'],
    rutas: ['src/nuevo.ts'],
  });

  assert.throws(() => seleccionIndice(splitDU, ['src/no-existe.ts'], 'preparar'), /Actualiza/);
  assert.throws(() => seleccionIndice(splitDU, ['*.ts'], 'preparar'), /Actualiza/);
});
