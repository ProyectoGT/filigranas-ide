import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';
import {
  ETIQUETA_ISSUE, buscarIssues, clasificarLectura, crearLectorIssues, estadoIssue, esFiltroEstado,
  etiquetaErrorKind, haceIso, limiteIssues, referenciaIssue, resumenDesdeDetalle, textoSeguro, urlExterna,
  type DepsIssues, type IssueFiltrable,
} from '../src/next3/data/issues.ts';
import type { IssueDetail, IssueSummary, RepoIssue, RepoIssues } from '../src/ipc';

// LAR-07 / RF-18 / CA-04 / CA-07 / CA-08 (Refs #173 #175 #170): panel UI de lectura, filtros y
// detalle de issues de GitHub. Parte 1: lógica pura de data/issues.ts con node:test.
// Parte 2: montaje real del IssuesPanel.tsx en Chromium headless sobre un IPC Tauri controlado.

const isu = (n: number, title: string, state: 'OPEN' | 'CLOSED' = 'OPEN', extra: Partial<IssueFiltrable> = {}): IssueFiltrable => ({
  id: 'I_kwDOtest' + n, number: n, title, state, stateReason: state === 'CLOSED' ? 'completed' : null,
  url: 'https://github.com/demo/x/issues/' + n, author: 'Bilal', labels: [], createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z', closedAt: null, commentsCount: 0, ...extra,
});

test('LAR-07 / CA-07: cargando, error, vacío y listo son excluyentes; el error nunca es «sin issues»', () => {
  assert.equal(clasificarLectura({ error: null, errorKind: null, issues: [] }), 'vacio');
  assert.equal(clasificarLectura({ error: null, errorKind: null, issues: [isu(1, 'a')] }), 'listo');
  assert.equal(clasificarLectura({ error: 'gh: fallo', errorKind: 'auth_required', issues: [] }), 'error');
  // un error manda aunque el payload traiga issues, y un payload sin forma es error, no vacío
  assert.equal(clasificarLectura({ error: 'gh: fallo', errorKind: null, issues: [isu(1, 'a')] }), 'error');
  assert.equal(clasificarLectura({ error: null, errorKind: null, issues: 'roto' as unknown as IssueSummary[] }), 'error');
  assert.equal(etiquetaErrorKind('auth_required').includes('GitHub no está conectado'), true);
  assert.equal(etiquetaErrorKind('inventado').includes('Fallo al leer'), true);
  assert.equal(etiquetaErrorKind(null).includes('desconocido'), true);
});

test('LAR-07 / CA-08: sólo se enlaza una URL externa http(s) bienformada', () => {
  assert.equal(urlExterna('https://github.com/x/y/issues/8'), 'https://github.com/x/y/issues/8');
  assert.equal(urlExterna('http://example.com/a?b=1'), 'http://example.com/a?b=1');
  assert.equal(urlExterna('HTTPS://Example.COM/Ruta'), 'https://example.com/Ruta');
  assert.equal(urlExterna('javascript:alert(1)'), null);
  assert.equal(urlExterna('JaVaScRiPt:alert(1)'), null);
  assert.equal(urlExterna('data:text/html;base64,AAAA'), null);
  // tabulación/retorno que el navegador ignoraría al parsear: se rechaza de antemano
  assert.equal(urlExterna('javascript\t:alert(1)'), null);
  assert.equal(urlExterna('https://github.com/x\r\n.evil/'), null);
  assert.equal(urlExterna('  '), null);
  assert.equal(urlExterna(''), null);
  assert.equal(urlExterna('https://'), null);
  assert.equal(urlExterna('https:/esquema-roto'), null);
  assert.equal(urlExterna('ftp://example.com'), null);
  assert.equal(urlExterna('//example.com'), null);
  assert.equal(urlExterna(null), null);
  assert.equal(urlExterna(42), null);
});

test('LAR-07: búsqueda local por número, título, etiqueta y asignado', () => {
  const a = isu(8, 'Cola de reintentos', 'OPEN', { labels: ['delivery'] });
  const b = isu(5, 'Ajustes de cuota', 'CLOSED', { labels: ['cuota'], assignees: ['Bilal'] });
  const todas = [a, b];
  assert.deepEqual(buscarIssues(todas, '').map(i => i.number), [8, 5]);
  assert.deepEqual(buscarIssues(todas, '  #5 ').map(i => i.number), [5]);
  assert.deepEqual(buscarIssues(todas, '#9'), []);
  assert.deepEqual(buscarIssues(todas, 'reintentos').map(i => i.number), [8]);
  assert.deepEqual(buscarIssues(todas, 'CUOTA').map(i => i.number), [5]);
  // el contrato #211 no envía asignados; cuando lleguen, la búsqueda ya los cubre
  assert.deepEqual(buscarIssues(todas, 'bilal').map(i => i.number), [5]);
  assert.deepEqual(buscarIssues(todas, 'zzz'), []);
});

test('LAR-07: referencia canónica, estado legible, fecha honesta y texto acotado', () => {
  assert.equal(referenciaIssue({ number: 123, title: ' Título con espacios ' }), '#123 · Título con espacios');
  assert.equal(referenciaIssue({ number: 1, title: '   ' }), '#1');
  assert.equal(estadoIssue({ state: 'OPEN', stateReason: null }), 'abierta');
  assert.equal(estadoIssue({ state: 'closed', stateReason: 'completed' }), 'completada');
  assert.equal(estadoIssue({ state: 'CLOSED', stateReason: 'not planned' }), 'no-planificada');
  assert.equal(estadoIssue({ state: 'CLOSED', stateReason: null }), 'cerrada');
  assert.equal(estadoIssue({ state: 'DRAFT', stateReason: null }), 'desconocida');
  assert.equal(ETIQUETA_ISSUE.desconocida, 'Estado desconocido');
  assert.equal(haceIso('no es fecha'), 'fecha desconocida');
  assert.equal(haceIso(''), 'fecha desconocida');
  assert.equal(haceIso(new Date(Date.now() - 36e5).toISOString()), 'hace 1 h');
  assert.equal(textoSeguro(null), '');
  assert.equal(textoSeguro('a\u0000b'), 'ab');
  assert.equal(textoSeguro('x'.repeat(11), 10).endsWith('…'), true);
  assert.equal(limiteIssues(undefined), 40);
  assert.equal(limiteIssues(101), 40);
  assert.equal(limiteIssues(0), 40);
  assert.equal(limiteIssues(100), 100);
  assert.equal(esFiltroEstado('open') && esFiltroEstado('closed') && esFiltroEstado('all'), true);
  assert.equal(esFiltroEstado('OPEN'), false);
});

/* ── Lector: carreras, proyectos y detalle (sin Solid) ── */

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fx() {
  const llamadas = {
    listar: [] as { project: string; state?: string; limit?: number; d: Deferred<RepoIssues> }[],
    detalle: [] as { project: string; number: number; d: Deferred<RepoIssue> }[],
  };
  const deps: DepsIssues = {
    listar: (project, state, limit) => { const d = defer<RepoIssues>(); llamadas.listar.push({ project, state, limit, d }); return d.promise; },
    detalle: (project, number) => { const d = defer<RepoIssue>(); llamadas.detalle.push({ project, number, d }); return d.promise; },
  };
  const lector = crearLectorIssues(deps);
  return { llamadas, lector };
}

const repoOk = (project: string, stateFilter: string, issues: IssueSummary[], extra: Partial<RepoIssues> = {}): RepoIssues => ({
  project, repository: 'demo/x', owner: 'demo', repo: 'x', canonical: null, authenticated: true,
  stateFilter, limit: 40, limitReached: false, error: null, errorKind: null, fetchedAt: 1_700_000_000,
  issues, ...extra,
});

const detalleOk = (project: string, number: number, extra: Partial<IssueDetail> = {}): RepoIssue => ({
  project, repository: 'demo/x', owner: 'demo', repo: 'x', canonical: null,
  issue: {
    id: 'I_kwDOtest' + number, number, title: 'Issue ' + number, state: 'OPEN', stateReason: null,
    url: 'https://github.com/demo/x/issues/' + number, author: 'Bilal', body: 'Cuerpo ' + number,
    labels: ['delivery'], milestone: null, commentsCount: 1,
    createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', closedAt: null, ...extra,
  } satisfies IssueDetail,
  fetchedAt: 1_700_000_000,
});

test('LAR-07: cambiar rápido de filtro ignora respuestas tardías fuera de orden (seq monotónica)', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/a');
  const t1 = lector.cargar('open');
  const t2 = lector.cargar('closed');
  const t3 = lector.cargar('all');
  assert.deepEqual(llamadas.listar.map(c => c.state), ['open', 'closed', 'all']);
  // llega primero la última pedida
  llamadas.listar[2].d.resolve(repoOk('/p/a', 'all', [isu(1), isu(2)]));
  await t3;
  assert.equal(lector.estado().lectura.estado, 'listo');
  assert.deepEqual(lector.estado().lectura.issues.map(i => i.number), [1, 2]);
  assert.equal(lector.estado().lectura.filtro, 'all');
  // las anteriores llegan tarde y no tocan el estado
  llamadas.listar[0].d.resolve(repoOk('/p/a', 'open', [isu(9)]));
  llamadas.listar[1].d.resolve(repoOk('/p/a', 'closed', [isu(8)]));
  await Promise.all([t1, t2]);
  assert.deepEqual(lector.estado().lectura.issues.map(i => i.number), [1, 2]);
  assert.equal(lector.estado().lectura.filtro, 'all');
});

test('LAR-07 / CA-07: el fallo de lectura es error con su errorKind; Reintentar relee y puede pasar a listo', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/fallo');
  const t1 = lector.cargar('open');
  llamadas.listar[0].d.resolve(repoOk('/p/fallo', 'open', [], {
    error: 'gh: autenticación requerida', errorKind: 'auth_required', authenticated: false,
  }));
  await t1;
  const l = lector.estado().lectura;
  assert.equal(l.estado, 'error');
  assert.equal(l.error, 'gh: autenticación requerida');
  assert.equal(l.errorKind, 'auth_required');
  assert.equal(l.authenticated, false);
  assert.deepEqual(l.issues, []);
  const t2 = lector.reintentar(40);
  assert.equal(llamadas.listar[1].state, 'open');
  llamadas.listar[1].d.resolve(repoOk('/p/fallo', 'open', [isu(3, 'Tras conectar')]));
  await t2;
  assert.equal(lector.estado().lectura.estado, 'listo');
  assert.deepEqual(lector.estado().lectura.issues.map(i => i.number), [3]);
});

test('LAR-07: un rechazo IPC es error, no un vacío disfrazado', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/sin-gh');
  const t = lector.cargar('open');
  llamadas.listar[0].d.reject('executable file not found in $PATH');
  await t;
  const l = lector.estado().lectura;
  assert.equal(l.estado, 'error');
  assert.equal(l.error, 'executable file not found in $PATH');
  assert.equal(l.errorKind, null);
});

test('LAR-07: una respuesta con forma inesperada es error unknown, nunca un listado vacío', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/raro');
  const t = lector.cargar('open');
  llamadas.listar[0].d.resolve({ project: '/p/raro' } as unknown as RepoIssues);
  await t;
  const l = lector.estado().lectura;
  assert.equal(l.estado, 'error');
  assert.equal(l.errorKind, 'unknown');
  assert.match(l.error ?? '', /forma esperada/);
});

test('LAR-07: un listado vacío real es vacío (éxito), distinto del error', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/vacio');
  const t = lector.cargar('open');
  llamadas.listar[0].d.resolve(repoOk('/p/vacio', 'open', []));
  await t;
  const l = lector.estado().lectura;
  assert.equal(l.estado, 'vacio');
  assert.equal(l.error, null);
  assert.equal(l.limitReached, false);
});

test('LAR-07 / CA-04: A → B → A limpia el detalle en el acto y descarta lista y detalle del proyecto previo', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/a');
  const ca = lector.cargar('open');
  const cd = lector.verDetalle(isu(8, 'Issue A'));
  assert.equal(lector.estado().detalle.fase, 'cargando');
  lector.cambiarProyecto('/p/b');
  assert.equal(lector.estado().detalle.fase, 'inactiva');
  assert.deepEqual(lector.estado().lectura.issues, []);
  const cb = lector.cargar('open');
  // respuestas tardías de A: ni lista ni detalle tocan el estado de B
  llamadas.listar[0].d.resolve(repoOk('/p/a', 'open', [isu(8, 'Issue A')]));
  llamadas.detalle[0].d.resolve(detalleOk('/p/a', 8));
  await Promise.all([ca, cd]);
  assert.equal(lector.estado().lectura.estado, 'cargando');
  assert.equal(lector.estado().detalle.fase, 'inactiva');
  // llega B
  llamadas.listar[1].d.resolve(repoOk('/p/b', 'open', [isu(21, 'Beta')]));
  await cb;
  assert.deepEqual(lector.estado().lectura.issues.map(i => i.number), [21]);
  // vuelta a A con el detalle de B en vuelo: se limpia al instante y el tardío no reabre nada
  const cbd = lector.verDetalle(isu(21, 'Beta'));
  lector.cambiarProyecto('/p/a');
  assert.equal(lector.estado().detalle.fase, 'inactiva');
  llamadas.detalle[1].d.resolve(detalleOk('/p/b', 21));
  await cbd;
  assert.equal(lector.estado().detalle.fase, 'inactiva');
  const ca2 = lector.cargar('open');
  llamadas.listar[2].d.resolve(repoOk('/p/a', 'open', [isu(8, 'Issue A')]));
  await ca2;
  assert.deepEqual(lector.estado().lectura.issues.map(i => i.number), [8]);
});

test('LAR-07: el detalle exige el número pedido; cerrar descarta lo pendiente', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/a');
  const c1 = lector.verDetalle(isu(5, 'Ajustes'));
  llamadas.detalle[0].d.resolve(detalleOk('/p/a', 4)); // número distinto del pedido
  await c1;
  assert.equal(lector.estado().detalle.fase, 'error');
  assert.match(lector.estado().detalle.error ?? '', /no coincide/);
  const c2 = lector.verDetalle(isu(7, 'Saneado'));
  lector.cerrarDetalle();
  assert.equal(lector.estado().detalle.fase, 'inactiva');
  llamadas.detalle[1].d.resolve(detalleOk('/p/a', 7));
  await c2;
  assert.equal(lector.estado().detalle.fase, 'inactiva');
});

test('LAR-07: dispose (onCleanup del panel) invalida todo lo en vuelo; sin proyecto no se lee nada', async () => {
  const { llamadas, lector } = fx();
  lector.cambiarProyecto('/p/a');
  const c = lector.cargar('open');
  lector.dispose();
  llamadas.listar[0].d.resolve(repoOk('/p/a', 'open', [isu(1)]));
  await c;
  assert.equal(lector.estado().lectura.estado, 'cargando');
  // sin proyecto no hay nada que leer
  lector.cambiarProyecto(null);
  await lector.cargar('open');
  await lector.verDetalle(isu(2, 'x'));
  assert.equal(llamadas.listar.length, 1);
  assert.equal(llamadas.detalle.length, 0);
});

test('LAR-07: el detalle sirve como resumen para onLinkTask aunque falte la fila de origen', () => {
  const r = resumenDesdeDetalle(detalleOk('/p/a', 8).issue);
  assert.equal(r.number, 8);
  assert.deepEqual(r.labels, ['delivery']);
  assert.equal(referenciaIssue(r), '#8 · Issue 8');
});

/* ── Montaje real en Chromium headless ── */

// El IPC Tauri se instala ANTES de cargar los módulos (patrón seguro en CI de Windows) y controla
// `issues_list_repo` / `issues_detail` con promesas diferidas para reproducir carreras reales.
const HARNESS_TSX = `
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

interface LlamadaLista { project: string; state: string | null; limit: number | null; d: Deferred<any> }
interface LlamadaDetalle { project: string; number: number; d: Deferred<any> }

const ipc = {
  lista: [] as LlamadaLista[],
  detalle: [] as LlamadaDetalle[],
  refs: [] as string[],
  tareas: [] as number[],
};

let cbSeq = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  transformCallback: () => ++cbSeq,
  invoke: async (cmd: string, args: any = {}) => {
    if (cmd === 'issues_list_repo') {
      const d = defer<any>();
      ipc.lista.push({ project: args.project, state: args.state ?? null, limit: args.limit ?? null, d });
      return d.promise;
    }
    if (cmd === 'issues_detail') {
      const d = defer<any>();
      ipc.detalle.push({ project: args.project, number: args.number, d });
      return d.promise;
    }
    throw new Error('comando inesperado en el arnes: ' + cmd);
  },
};

function ok(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error('ASSERTION FAILED: ' + msg); }
const wait = (ms = 25) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (fn()) return; await wait(20); }
  throw new Error('Timeout: ' + msg);
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

const ahora = Date.now();
const iso = (dias: number) => new Date(ahora - dias * 864e5).toISOString();
const isu = (n: number, title: string, st: 'OPEN' | 'CLOSED', labels: string[], url?: string) => ({
  id: 'I_kwDOalfaIssue' + n, number: n, title, state: st, stateReason: st === 'CLOSED' ? 'completed' : null,
  url: url ?? ('https://github.com/demo/alfa/issues/' + n), author: 'Bilal', labels,
  createdAt: iso(9), updatedAt: iso(1), closedAt: st === 'CLOSED' ? iso(2) : null, commentsCount: n % 3,
});
const ALFA = [
  isu(8, 'Cola de reintentos', 'OPEN', ['delivery']),
  isu(7, 'Saneado de URLs', 'OPEN', ['seguridad']),
  isu(5, 'Ajustes de cuota', 'CLOSED', ['cuota']),
];
const alfaFiltradas = (st: string) => (st === 'all' ? ALFA : ALFA.filter(i => i.state === (st === 'closed' ? 'CLOSED' : 'OPEN')));
const repo = (project: string, slug: string, state: string, issues: any[], extra: Record<string, any> = {}) => ({
  project, repository: slug, owner: 'demo', repo: slug.split('/')[1] ?? slug, canonical: null, authenticated: true,
  stateFilter: state, limit: 40, limitReached: false, error: null, errorKind: null,
  fetchedAt: Date.now() / 1000, issues, ...extra,
});
const CUERPO_5 = 'Cuerpo con <img src=x onerror="alert(1)"> y <script>alert(2)</scr' + 'ipt> pintado como texto.';
const det = (project: string, n: number, over: Record<string, any> = {}) => ({
  project, repository: 'demo/alfa', owner: 'demo', repo: 'alfa', canonical: null,
  issue: {
    id: 'I_kwDOalfaIssue' + n, number: n,
    title: (ALFA.find(i => i.number === n) ?? { title: 'Issue ' + n }).title,
    state: n === 5 ? 'CLOSED' : 'OPEN', stateReason: n === 5 ? 'completed' : null,
    url: 'https://github.com/demo/alfa/issues/' + n, author: 'Bilal',
    body: n === 5 ? CUERPO_5 : 'Cuerpo sencillo de la issue ' + n + '.',
    labels: ['delivery'], milestone: 'v4.1', commentsCount: 2,
    createdAt: iso(9), updatedAt: iso(1), closedAt: n === 5 ? iso(2) : null, ...over,
  },
  fetchedAt: Date.now() / 1000,
});

(async () => {
  try {
    reportPhase('entry_started');
    const [{ render }, { createSignal }, { IssuesPanel }] = await Promise.all([
      import('solid-js/web'),
      import('solid-js'),
      import('/src/next3/ui/IssuesPanel.tsx'),
    ]);
    const root = document.getElementById('root') as HTMLElement;
    ok(root, 'falta #root');
    const [proj, setProj] = createSignal('/p/alfa');
    const unmount = render(() => (
      <IssuesPanel
        project={proj()}
        onAttachRef={(ref: string) => ipc.refs.push(ref)}
        onLinkTask={(i: any) => ipc.tareas.push(i.number)}
      />
    ), root);

    const panel = () => root.querySelector('.iss') as HTMLElement | null;
    const carga = () => panel()?.getAttribute('data-carga') ?? '';
    const fase = () => panel()?.getAttribute('data-fase') ?? '';
    const nums = () => [...root.querySelectorAll('.iss-row .iss-num')].map(n => (n.textContent ?? '').trim());
    const segBoton = (t: string) =>
      [...root.querySelectorAll('.iss-seg button')].find(b => b.textContent === t) as HTMLButtonElement | undefined;
    const buscaEl = () => root.querySelector('.iss-busca') as HTMLInputElement;
    const escribir = (t: string) => { const el = buscaEl(); el.value = t; el.dispatchEvent(new Event('input', { bubbles: true })); };
    const fila = (n: number) =>
      [...root.querySelectorAll('.iss-row')].find(b => b.querySelector('.iss-num')?.textContent?.trim() === '#' + n) as HTMLButtonElement | undefined;

    // 1. Lectura veraz del proyecto A: filtro open por defecto y límite 40 del contrato.
    await waitUntil(() => ipc.lista.length === 1, 'primera llamada a issues_list_repo');
    ok(ipc.lista[0].project === '/p/alfa' && ipc.lista[0].state === 'open' && ipc.lista[0].limit === 40,
      'la primera lectura pide /p/alfa, open y 40');
    ipc.lista[0].d.resolve(repo('/p/alfa', 'demo/alfa', 'open', alfaFiltradas('open')));
    await waitUntil(() => carga() === 'listo', 'listado de alfa listo');
    ok(JSON.stringify(nums()) === JSON.stringify(['#8', '#7']), 'solo las abiertas de alfa: #8 y #7, llego ' + JSON.stringify(nums()));
    ok((root.querySelector('.iss-repo')?.textContent ?? '').trim() === 'demo/alfa', 'la cabecera muestra el slug');
    ok(fase() === 'inactiva', 'sin detalle al montar');
    reportPhase('lectura_ok');

    // 2. Busqueda local: numero exacto, titulo, etiqueta.
    escribir('#8');
    ok(JSON.stringify(nums()) === JSON.stringify(['#8']), 'buscar #8 deja solo la #8');
    escribir('saneado');
    ok(JSON.stringify(nums()) === JSON.stringify(['#7']), 'buscar por titulo encuentra la #7');
    escribir('cuota');
    ok(nums().length === 0 && !!root.querySelector('.iss-vacio-busca'), 'sin resultados no se inventan filas');
    escribir('');
    ok(JSON.stringify(nums()) === JSON.stringify(['#8', '#7']), 'sin consulta vuelve el listado');
    reportPhase('busqueda_ok');

    // 3. Filtros con secuencia monotónica: cambiar rapido descarta lo que llega tarde.
    segBoton('Todas')!.click();
    segBoton('Cerradas')!.click();
    await waitUntil(() => ipc.lista.length === 3, 'dos lecturas nuevas por el filtro');
    ok(ipc.lista[1].state === 'all' && ipc.lista[2].state === 'closed', 'las lecturas piden all y closed');
    ipc.lista[2].d.resolve(repo('/p/alfa', 'demo/alfa', 'closed', alfaFiltradas('closed')));
    await waitUntil(() => JSON.stringify(nums()) === JSON.stringify(['#5']), 'cerradas muestra la #5');
    ipc.lista[1].d.resolve(repo('/p/alfa', 'demo/alfa', 'all', alfaFiltradas('all')));
    await wait(80);
    ok(JSON.stringify(nums()) === JSON.stringify(['#5']), 'la respuesta tardia de all no toca el estado');
    ok(segBoton('Cerradas')!.classList.contains('on'), 'el filtro cerradas queda marcado');
    reportPhase('filtros_ok');

    // 4. Detalle seguro: cuerpo como texto (anti-XSS), enlace solo con URL valida, callbacks.
    fila(5)!.click();
    await waitUntil(() => ipc.detalle.length === 1 && fase() === 'cargando', 'detalle de la #5 en carga');
    ok((root.querySelector('.iss-det-titulo')?.textContent ?? '').includes('Ajustes de cuota'),
      'mientras carga ya se ve el titulo de la fila');
    ipc.detalle[0].d.resolve(det('/p/alfa', 5));
    await waitUntil(() => fase() === 'listo', 'detalle de la #5 listo');
    const cuerpo = root.querySelector('.iss-texto') as HTMLElement;
    ok(!!cuerpo && cuerpo.textContent!.includes('<img src=x onerror="alert(1)">'), 'el cuerpo conserva el texto tal cual');
    ok(root.querySelectorAll('.iss-texto img, .iss-texto script').length === 0, 'nada del cuerpo se ejecuta como HTML');
    ok(root.querySelectorAll('[onerror]').length === 0, 'ningun atributo onerror en el DOM');
    const enlace = root.querySelector('.iss-link') as HTMLAnchorElement;
    ok(!!enlace && enlace.getAttribute('href') === 'https://github.com/demo/alfa/issues/5', 'enlace externo http(s) presente');
    ok(enlace.getAttribute('rel') === 'noopener noreferrer' && enlace.getAttribute('target') === '_blank',
      'el enlace es noopener y _blank');
    (root.querySelector('.iss-accion-ref') as HTMLButtonElement).click();
    ok(JSON.stringify(ipc.refs) === JSON.stringify(['#5 · Ajustes de cuota']), 'onAttachRef recibe la referencia canonica');
    (root.querySelector('.iss-accion-tarea') as HTMLButtonElement).click();
    ok(JSON.stringify(ipc.tareas) === JSON.stringify([5]), 'onLinkTask recibe la issue #5');
    (root.querySelector('.iss-det-close') as HTMLButtonElement).click();
    await waitUntil(() => fase() === 'inactiva', 'cierre del detalle');
    reportPhase('detalle_ok');

    // 5. URL javascript: bloqueada y carrera entre dos detalles del mismo proyecto.
    segBoton('Abiertas')!.click();
    await waitUntil(() => ipc.lista.length === 4, 'lectura del filtro abiertas');
    ipc.lista[3].d.resolve(repo('/p/alfa', 'demo/alfa', 'open', alfaFiltradas('open')));
    await waitUntil(() => JSON.stringify(nums()) === JSON.stringify(['#8', '#7']), 'vuelven las abiertas');
    fila(7)!.click();
    await waitUntil(() => ipc.detalle.length === 2, 'lectura del detalle de la #7');
    ipc.detalle[1].d.resolve(det('/p/alfa', 7, { url: 'javascript:alert(1)' }));
    await waitUntil(() => fase() === 'listo', 'detalle de la #7 listo');
    ok(root.querySelectorAll('a[href^="javascript:"], a[href^="data:"]').length === 0, 'no se crea un enlace javascript:');
    ok(!root.querySelector('.iss-link') && !!root.querySelector('.iss-bloqueada'),
      'se avisa de que el enlace no es valido y no se abre');
    fila(8)!.click();
    fila(7)!.click();
    await waitUntil(() => ipc.detalle.length === 4, 'dos detalles en vuelo');
    ipc.detalle[3].d.resolve(det('/p/alfa', 7));
    await waitUntil(() => fase() === 'listo' && (root.querySelector('.iss-det-num')?.textContent ?? '') === '#7',
      'queda el detalle de la #7');
    ipc.detalle[2].d.resolve(det('/p/alfa', 8));
    await wait(80);
    ok((root.querySelector('.iss-det-num')?.textContent ?? '') === '#7', 'el detalle tardio de la #8 no desplaza al #7');
    (root.querySelector('.iss-det-close') as HTMLButtonElement).click();
    await waitUntil(() => fase() === 'inactiva', 'cierre tras la carrera de detalles');
    reportPhase('urls_y_carrera_ok');

    // 6. Error real con su errorKind y boton Reintentar; nunca «Sin issues».
    setProj('/p/fallo');
    await waitUntil(() => ipc.lista.length === 5, 'lectura del proyecto fallo');
    ipc.lista[4].d.resolve(repo('/p/fallo', 'demo/fallo', 'open', [], {
      error: 'gh: autenticación requerida', errorKind: 'auth_required', authenticated: false,
    }));
    await waitUntil(() => carga() === 'error', 'el fallo de lectura es error');
    const errTxt = root.querySelector('.iss-error')?.textContent ?? '';
    ok(errTxt.includes('gh: autenticación requerida'), 'muestra el error real');
    ok(errTxt.includes('GitHub no está conectado') && errTxt.includes('auth_required'), 'muestra el errorKind real y su etiqueta');
    ok(!!root.querySelector('.iss-reintentar'), 'hay boton Reintentar');
    ok(!/Sin issues/.test(panel()?.textContent ?? ''), 'un fallo no se presenta como «Sin issues»');
    ok(root.querySelectorAll('.iss-row').length === 0, 'el listado no conserva datos viejos tras el fallo');
    (root.querySelector('.iss-reintentar') as HTMLButtonElement).click();
    await waitUntil(() => ipc.lista.length === 6, 'reintentar relee');
    ipc.lista[5].d.resolve(repo('/p/fallo', 'demo/fallo', 'open', [isu(3, 'Tras conectar', 'OPEN', ['delivery'])]));
    await waitUntil(() => carga() === 'listo' && JSON.stringify(nums()) === JSON.stringify(['#3']),
      'reintentar recupera el listado');
    reportPhase('error_reintentar_ok');

    // 7. Vacio real: distinto del error y sin Reintentar.
    setProj('/p/vacio');
    await waitUntil(() => ipc.lista.length === 7, 'lectura del proyecto vacio');
    ipc.lista[6].d.resolve(repo('/p/vacio', 'demo/vacio', 'open', []));
    await waitUntil(() => carga() === 'vacio', 'un listado vacio real es vacio');
    ok(!!root.querySelector('.iss-vacio') && !root.querySelector('.iss-reintentar') && !root.querySelector('.iss-error'),
      'vacio real sin Reintentar y sin caja de error');
    reportPhase('vacio_ok');

    // 8. A → B → A con carreras de listado y detalle (CA-04).
    setProj('/p/alfa');
    await waitUntil(() => ipc.lista.length === 8, 'lectura A1');
    setProj('/p/beta');
    await waitUntil(() => ipc.lista.length === 9, 'lectura B1');
    ipc.lista[7].d.resolve(repo('/p/alfa', 'demo/alfa', 'open', alfaFiltradas('open')));
    await wait(80);
    ok(carga() === 'cargando' && nums().length === 0, 'la respuesta tardia de alfa no aparece en beta');
    ipc.lista[8].d.resolve(repo('/p/beta', 'demo/beta', 'open', [isu(21, 'Crash en beta', 'OPEN', ['qa'])]));
    await waitUntil(() => carga() === 'listo' && JSON.stringify(nums()) === JSON.stringify(['#21']), 'beta muestra su issue');
    fila(21)!.click();
    await waitUntil(() => ipc.detalle.length === 5 && fase() === 'cargando', 'detalle de beta en vuelo');
    setProj('/p/alfa');
    await waitUntil(() => ipc.lista.length === 10, 'lectura A2');
    ok(fase() === 'inactiva' && carga() === 'cargando' && nums().length === 0,
      'al cambiar de proyecto el detalle se limpia en el acto y beta desaparece');
    ipc.detalle[4].d.resolve(det('/p/beta', 21));
    await wait(80);
    ok(fase() === 'inactiva', 'el detalle tardio de beta no reabre nada');
    ipc.lista[9].d.resolve(repo('/p/alfa', 'demo/alfa', 'open', alfaFiltradas('open'), { limitReached: true }));
    await waitUntil(() => carga() === 'listo' && JSON.stringify(nums()) === JSON.stringify(['#8', '#7']), 'alfa vuelve');
    ok(segBoton('Abiertas')!.classList.contains('on'), 'el filtro vuelve al inicial tras cambiar de proyecto');
    ok(!!root.querySelector('.iss-limites'), 'se avisa de que puede haber mas issues');
    reportPhase('aba_ok');

    // 9. Tema reactivo por tokens: Claro → Noche → Negro intenso.
    const titulo = () => root.querySelector('.iss-row .iss-titulo') as HTMLElement;
    const colorTitulo = () => getComputedStyle(titulo()).color;
    ok(colorTitulo() === 'rgb(28, 27, 25)', 'tinta Claro (#1c1b19), actual: ' + colorTitulo());
    document.documentElement.setAttribute('data-fil', 'noche');
    await waitUntil(() => colorTitulo() === 'rgb(230, 232, 227)', 'tinta Noche (#e6e8e3), actual: ' + colorTitulo());
    document.documentElement.setAttribute('data-fil', 'codex');
    await waitUntil(() => colorTitulo() === 'rgb(237, 237, 237)', 'tinta Negro intenso (#ededed), actual: ' + colorTitulo());
    document.documentElement.removeAttribute('data-fil');
    await waitUntil(() => colorTitulo() === 'rgb(28, 27, 25)', 'vuelta a Claro, actual: ' + colorTitulo());
    reportPhase('tema_ok');

    // 10. Desmonte con una lectura en vuelo: onCleanup invalida lo pendiente.
    segBoton('Cerradas')!.click();
    await waitUntil(() => ipc.lista.length === 11, 'lectura en vuelo antes de desmontar');
    unmount();
    ipc.lista[10].d.resolve(repo('/p/alfa', 'demo/alfa', 'closed', alfaFiltradas('closed')));
    await wait(80);
    ok(!root.querySelector('.iss'), 'el panel se desmonto y la respuesta tardia no dejo rastro');

    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    await (window as any).__brainReport(msg);
  }
})();
`;

const ROOT_HTML = `
<style>
  :root, [data-fil="claro"] {
    --paper: #f8f7f3; --raise: #fdfcfa; --ink: #1c1b19; --ink2: #5d5a54; --ink3: #9b978f;
    --line: #e4e0d7; --tint: #ebe7df; --acc: #3d43b8; --acc2: #7a5cc4; --warn: #a56806; --warn-bg: #f6ead2;
    --bad: #b0372b; --bad-bg: #f5dfda; --ok: #3e7a4b; --ok-bg: #e2efe2;
    --shadow: 0 1px 0 rgba(0,0,0,.03), 0 14px 36px -14px rgba(50,40,20,.22);
  }
  [data-fil="noche"] {
    --paper: #131514; --raise: #1a1c1b; --ink: #e6e8e3; --ink2: #a0a59d; --ink3: #687068;
    --line: #242826; --tint: #1f2321; --acc: #a9c6ae; --acc2: #b4a9e0; --warn: #e2b15c; --warn-bg: #2a2317;
    --bad: #ef8a7c; --bad-bg: #2d1a18; --ok: #95cf9f; --ok-bg: #18261b;
    --shadow: 0 0 0 1px rgba(255,255,255,.04), 0 18px 44px -14px rgba(0,0,0,.7);
  }
  [data-fil="codex"] {
    --paper: #0a0a0a; --raise: #141414; --ink: #ededed; --ink2: #b0b0b0; --ink3: #8a8a8a;
    --line: #262626; --tint: #1a1a1a; --acc: #a9c6ae; --acc2: #b4a9e0; --warn: #e8b45f; --warn-bg: #2a2317;
    --bad: #ff8b7e; --bad-bg: #2d1a18; --ok: #95cf9f; --ok-bg: #18261b;
    --shadow: 0 0 0 1px rgba(255,255,255,.07), 0 18px 44px -14px #000;
  }
  #root { width: 1000px; height: 700px; position: relative; }
</style>
<div id="root"></div>
`;

test(
  'LAR-07 / RF-18 / CA-04 / CA-07 / CA-08: montaje real del IssuesPanel en Chromium headless (lectura, filtros, detalle seguro, carreras A→B→A, tema)',
  { skip: !hasChromium(), timeout: 120_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Issues UI Montaje LAR-07',
      rootHtml: ROOT_HTML,
      reportTimeoutMs: 45_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
    assert.deepEqual(result.httpErrors, [], formatMountDiagnostics(result));
  },
);
