import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const HARNESS_TSX = `
// Monta el componente real Brain.tsx + createApp + RealBackend + appActions con IPC Tauri controlado.
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const state = {
  decideMode: 'ok' as 'ok' | 'fail' | 'defer',
  decideDeferred: null as Deferred<number | null> | null,
  decideCalls: [] as { project: string; id: number; approve: boolean; share: boolean | null }[],
  saveMode: 'ok' as 'ok' | 'defer',
  saveDeferred: null as Deferred<number> | null,
  saveCalls: [] as { project: string; title: string }[],
  nextEntryId: 500,
  forgetDeferred: null as Deferred<void> | null,
  inferencesByProject: {
    A: [
      { id: 1, draft: { kind: 'decision', title: 'Propuesta Aceptar', body: 'Detalle 1' } },
      { id: 2, draft: { kind: 'decision', title: 'Propuesta Descartar', body: 'Detalle 2' } },
      { id: 3, draft: { kind: 'decision', title: 'Propuesta Compartir', body: 'Detalle 3' } },
      { id: 4, draft: { kind: 'decision', title: 'Propuesta Tardía', body: 'Detalle 4' } },
    ],
    B: [
      { id: 9, draft: { kind: 'decision', title: 'Propuesta B', body: 'Detalle B' } },
    ],
  } as Record<string, any[]>,
  entriesByProject: {
    A: [{ id: 10, title: 'Base A', body: 'Nota base', kind: 'decision', updated: 1 }],
    B: [{ id: 20, title: 'Base B', body: 'Nota B', kind: 'decision', updated: 1 }],
  } as Record<string, any[]>,
  canvasByProject: {
    A: JSON.stringify({
      cards: [
        { id: 'c10', noteId: '10', x: 40, y: 40, w: 240 },
        { id: 'cinf-1', noteId: 'inf-1', x: 320, y: 40, w: 240, proposed: true },
        { id: 'cinf-2', noteId: 'inf-2', x: 320, y: 200, w: 240, proposed: true },
        { id: 'cinf-3', noteId: 'inf-3', x: 320, y: 360, w: 240, proposed: true },
        { id: 'cinf-4', noteId: 'inf-4', x: 620, y: 40, w: 240, proposed: true },
        { id: 'c-tmp', title: 'Provisional A', text: 'Cuerpo A', tone: 'text', x: 620, y: 260, w: 240 },
      ],
      edges: [
        { from: 'c10', to: 'cinf-1', label: 'rel-1', proposed: true },
        { from: 'c10', to: 'cinf-2', label: 'rel-2', proposed: true },
        { from: 'c10', to: 'cinf-3', label: 'rel-3', proposed: true },
        { from: 'c10', to: 'cinf-4', label: 'rel-4', proposed: true },
      ],
      groups: [],
    }),
    B: JSON.stringify({
      cards: [
        { id: 'c20', noteId: '20', x: 40, y: 40, w: 240 },
        { id: 'c-keep-b', title: 'Provisional B', text: 'Intacta B', tone: 'text', x: 320, y: 40, w: 240 },
      ],
      edges: [],
      groups: [],
    }),
  } as Record<string, string>,
  freezeDiskA: false,
  linksByProject: { A: [], B: [] } as Record<string, any[]>,
  nextLinkId: 0,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'brain_inferences':
        return [...(state.inferencesByProject[args.project] ?? [])];
      case 'brain_search':
        return [...(state.entriesByProject[args.project] ?? [])];
      case 'brain_canvas_get':
        return state.canvasByProject[args.project] ?? null;
      case 'brain_canvas_save':
        if (!(state.freezeDiskA && args.project === 'A')) state.canvasByProject[args.project] = args.layout;
        return null;
      case 'brain_links':
      case 'brain_memory_links':
        return [...(state.linksByProject[args.project] ?? [])];
      case 'brain_link_save':
        state.linksByProject[args.project].push({ ...args.link, id: ++state.nextLinkId });
        return state.nextLinkId;
      case 'brain_link_remove':
        state.linksByProject[args.project] = state.linksByProject[args.project].filter(l => l.id !== args.id);
        return null;
      case 'brain_decide_inference': {
        state.decideCalls.push({ project: args.project, id: args.id, approve: args.approve, share: args.share ?? null });
        if (state.decideMode === 'fail') throw new Error('ipc_decide_failed');
        if (state.decideMode === 'defer') {
          state.decideDeferred = defer<number | null>();
          const res = await state.decideDeferred.promise;
          return res;
        }
        state.inferencesByProject[args.project] = (state.inferencesByProject[args.project] ?? []).filter(i => i.id !== args.id);
        if (args.approve) {
          const newId = ++state.nextEntryId;
          state.entriesByProject[args.project] = [
            ...(state.entriesByProject[args.project] ?? []),
            { id: newId, title: 'Confirmada ' + args.id, body: 'OK', kind: 'decision', updated: 2 },
          ];
          return newId;
        }
        return null;
      }
      case 'brain_save': {
        state.saveCalls.push({ project: args.project, title: args.draft?.title ?? '' });
        const commitSave = () => {
          const newId = ++state.nextEntryId;
          state.entriesByProject[args.project] = [
            ...(state.entriesByProject[args.project] ?? []),
            { id: newId, title: args.draft?.title ?? '', body: args.draft?.body ?? '', kind: args.draft?.kind ?? 'decision', updated: 3 },
          ];
          return newId;
        };
        if (state.saveMode === 'defer') {
          state.saveDeferred = defer<number>();
          await state.saveDeferred.promise;
          return commitSave();
        }
        return commitSave();
      }
      case 'brain_forget':
        if (state.forgetDeferred) await state.forgetDeferred.promise;
        state.entriesByProject[args.project] = state.entriesByProject[args.project].filter(e => e.id !== args.id);
        return null;
      case 'task_flow':
        return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'session_list':
      case 'git_log':
      case 'list_dir':
      case 'services_list':
      case 'jev_decisions_list':
      case 'context_manifests_list':
      case 'design_list':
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
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000) {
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

const resultEl = document.getElementById('test-result')!;

const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = async (outcome: string) => {
  if (typeof (window as any).__brainReport === 'function') {
    await (window as any).__brainReport(outcome);
    return;
  }
  resultEl.textContent = outcome;
  await fetch('/__brain_ui_report__', { method: 'POST', body: outcome }).catch(() => {});
};

(async () => {
  try {
    reportPhase('entry_started');
    const [
      { render },
      { appState, appActions },
      { RealBackend },
      { createApp },
      { Brain },
    ] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Brain.tsx'),
    ]);
    reportPhase('imports_done');

    const backend = new RealBackend();
    const app = createApp(backend);
    await app.boot();
    await appActions.selectProject('A');
    reportPhase('boot_done');

    const root = document.getElementById('root')!;
    render(() => <Brain app={app} />, root);

    await waitUntil(() => !!root.querySelector('.cv-card[data-id="cinf-1"]'), 'cinf-1 montada en DOM');
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c-tmp"]'), 'c-tmp montada en DOM');
    reportPhase('mounted');

    // --- 1. ACEPTAR: fallo conserva tarjeta y relación; doble clic en vuelo no duplica; reintento confirma una vez ---
    state.decideMode = 'fail';
    const okToastsBefore1 = appState.toasts.filter(t => t.kind === 'ok').length;
    const card1 = root.querySelector('.cv-card[data-id="cinf-1"]')!;
    findButton(card1, 'Aceptar').click();
    await waitUntil(() => state.decideCalls.length === 1, 'llamada fallida de Aceptar');
    await wait(40);
    assert(root.querySelector('.cv-card[data-id="cinf-1"]')?.classList.contains('proposed'), 'Aceptar fallido debe conservar .proposed en DOM');
    assert(app.w.canvas.A.edges.some(e => e.to === 'cinf-1' && e.proposed), 'Aceptar fallido debe conservar relación propuesta');
    assert(appState.toasts.filter(t => t.kind === 'ok').length === okToastsBefore1, 'Aceptar fallido no debe emitir toast ok');

    state.decideMode = 'defer';
    findButton(card1, 'Aceptar').click();
    findButton(card1, 'Aceptar').click();
    await wait(30);
    assert(state.decideCalls.length === 2, 'doble pulsación en Aceptar debe ignorarse (solo 1 llamada nueva)');
    state.inferencesByProject.A = state.inferencesByProject.A.filter(i => i.id !== 1);
    state.entriesByProject.A.push({ id: 901, title: 'Confirmada 1', body: 'OK', kind: 'decision', updated: 2 });
    app.setModes('card', 'cinf-1');
    findButton(root.querySelector('.cv-inspect')!, 'Conectar').click();
    state.decideDeferred!.resolve(901);
    // Una sola tarjeta, la del recuerdo, en el sitio de la propuesta y con su relación, selección y conexión a medias (#349).
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c901"]') && !root.querySelector('.cv-card[data-id="cinf-1"]'), 'reintento Aceptar deja solo la tarjeta del recuerdo');
    const c901 = app.w.canvas.A.cards.filter(c => c.noteId === '901');
    assert(c901.length === 1 && c901[0].x === 320 && c901[0].y === 40 && c901[0].w === 240 && !c901[0].proposed, 'el recuerdo ocupa el sitio de la propuesta');
    assert(app.w.canvas.A.edges.some(e => e.from === 'c10' && e.to === 'c901' && !e.proposed), 'reintento Aceptar confirma relación');
    assert(!app.w.canvas.A.edges.some(e => e.to === 'cinf-1'), 'ninguna relación queda en la propuesta');
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c901"].sel.linking'), 'la selección y la conexión a medias siguen a la tarjeta');
    findButton(root.querySelector('.cv-hint')!, 'Cancelar').click();

    // --- 2. DESCARTAR: fallo conserva tarjeta y relación; reintento retira tarjeta y relación ---
    state.decideMode = 'fail';
    const card2 = root.querySelector('.cv-card[data-id="cinf-2"]')!;
    findButton(card2, 'Descartar').click();
    await waitUntil(() => state.decideCalls.length === 3, 'llamada fallida de Descartar');
    await wait(40);
    assert(!!root.querySelector('.cv-card[data-id="cinf-2"]'), 'Descartar fallido debe conservar tarjeta en DOM');
    assert(app.w.canvas.A.edges.some(e => e.to === 'cinf-2'), 'Descartar fallido debe conservar relación');

    state.decideMode = 'ok';
    findButton(card2, 'Descartar').click();
    await waitUntil(() => !root.querySelector('.cv-card[data-id="cinf-2"]'), 'reintento Descartar retira tarjeta');
    assert(!app.w.canvas.A.edges.some(e => e.to === 'cinf-2'), 'reintento Descartar retira relación');

    // --- 3. APROBAR Y COMPARTIR: fallo conserva tarjeta y relación; reintento confirma con share=true ---
    const card3 = root.querySelector('.cv-card[data-id="cinf-3"]') as HTMLElement;
    card3.click();
    await waitUntil(() => !!root.querySelector('.cv-inspect'), 'inspector visible para cinf-3');
    const inspect = root.querySelector('.cv-inspect')!;
    state.decideMode = 'fail';
    const okToastsBefore3 = appState.toasts.filter(t => t.kind === 'ok').length;
    findButton(inspect, 'Aprobar y compartir').click();
    await waitUntil(() => state.decideCalls.length === 5, 'llamada fallida de Aprobar y compartir');
    await wait(40);
    assert(root.querySelector('.cv-card[data-id="cinf-3"]')?.classList.contains('proposed'), 'Aprobar y compartir fallido conserva .proposed');
    assert(app.w.canvas.A.edges.some(e => e.to === 'cinf-3' && e.proposed), 'Aprobar y compartir fallido conserva relación');
    assert(appState.toasts.filter(t => t.kind === 'ok').length === okToastsBefore3, 'Aprobar y compartir fallido no emite toast ok');

    state.decideMode = 'ok';
    findButton(inspect, 'Aprobar y compartir').click();
    await waitUntil(() => !root.querySelector('.cv-card[data-id="cinf-3"]'), 'reintento Aprobar y compartir confirma tarjeta');
    assert(state.decideCalls.at(-1)?.share === true, 'Aprobar y compartir envía share=true');
    const id3 = 'c' + state.nextEntryId;
    assert(!!root.querySelector('.cv-card[data-id="' + id3 + '"].sel'), 'queda la tarjeta del recuerdo, seleccionada');
    assert(app.w.canvas.A.edges.some(e => e.to === id3 && !e.proposed), 'reintento Aprobar y compartir confirma relación');

    // --- 4. A -> B -> A durante promesa en vuelo: respuesta tardía no muta la nueva visita a A ---
    state.decideMode = 'defer';
    const card4 = root.querySelector('.cv-card[data-id="cinf-4"]')!;
    findButton(card4, 'Descartar').click();
    await waitUntil(() => state.decideCalls.length === 7 && !!state.decideDeferred, 'promesa tardía en vuelo para cinf-4');
    const staleDeferred = state.decideDeferred!;

    await appActions.selectProject('B');
    await waitUntil(() => app.projectId() === 'B', 'cambio a B');
    await appActions.selectProject('A');
    await waitUntil(() => app.projectId() === 'A' && !!root.querySelector('.cv-card[data-id="cinf-4"]'), 'regreso a A con cinf-4');
    const toastsBeforeStale = appState.toasts.length;
    staleDeferred.resolve(null);
    await wait(80);
    assert(!!root.querySelector('.cv-card[data-id="cinf-4"]'), 'respuesta tardía tras A->B->A no debe eliminar cinf-4 de la nueva visita');
    assert(app.w.canvas.A.edges.some(e => e.to === 'cinf-4'), 'respuesta tardía tras A->B->A no debe eliminar la relación');
    assert(appState.toasts.length === toastsBeforeStale, 'respuesta tardía tras A->B->A no debe emitir toast obsoleto');

    // --- 5. GUARDAR PROVISIONAL mientras cambia el proyecto A -> B y regreso A -> B -> A con snapshot stale ---
    // Congelamos disk['A'] para simular que autosave guardó c-tmp antes del cambio y no pudo rescribir A al estar en B.
    state.freezeDiskA = true;
    state.saveMode = 'defer';
    const tmpCard = root.querySelector('.cv-card[data-id="c-tmp"]') as HTMLElement;
    tmpCard.click();
    await waitUntil(() => {
      const box = root.querySelector('.cv-inspect');
      return !!box && [...box.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Guardar');
    }, 'botón Guardar visible para c-tmp');
    findButton(root.querySelector('.cv-inspect')!, 'Guardar').click();
    await waitUntil(() => state.saveCalls.length === 1 && !!state.saveDeferred, 'brain_save en vuelo para c-tmp');
    const saveDef = state.saveDeferred!;

    await appActions.selectProject('B');
    await waitUntil(() => app.projectId() === 'B' && !!root.querySelector('.cv-card[data-id="c-keep-b"]'), 'en proyecto B');
    saveDef.resolve(1);
    await wait(80);
    assert(!!root.querySelector('.cv-card[data-id="c-keep-b"]'), 'el guardado de A no debe tocar las tarjetas de B');
    assert(!app.w.canvas.A?.cards.some(c => c.id === 'c-tmp'), 'c-tmp no permanece en A en memoria');

    // Al volver a A, brain_canvas_get('A') devuelve el snapshot stale con c-tmp y brain_search('A') devuelve la nota guardada.
    state.freezeDiskA = false;
    await appActions.selectProject('A');
    await waitUntil(() => app.projectId() === 'A' && app.w.notes.some(n => n.title === 'Provisional A'), 'nota guardada recibida al volver a A');
    await wait(100);
    const matchesInStore = app.w.canvas.A.cards.filter(c => {
      const n = app.w.notes.find(x => x.id === c.noteId);
      return (n?.title ?? c.title) === 'Provisional A';
    });
    assert(matchesInStore.length === 1, 'al volver a A no debe duplicarse ni perderse la nota guardada (encontradas: ' + matchesInStore.length + ')');
    assert(Boolean(matchesInStore[0].noteId), 'la tarjeta conservada debe ser la confirmada con noteId');
    assert(!root.querySelector('.cv-card[data-id="c-tmp"]'), 'la provisional obsoleta c-tmp no debe reaparecer en DOM');

    // --- CAMBIO DE PROYECTO ANTES DE 700 ms (FE-16): A→B→A inmediato con el estado reactivo real ---
    await wait(800);
    const enDisco = (p: string) => JSON.parse(state.canvasByProject[p]).cards;
    const movida = app.w.canvas.A.cards[0].id;
    app.setW('canvas', 'A', 'cards', c => c.id === movida, 'x', 4321);
    void appActions.selectProject('B');
    void appActions.selectProject('A');
    await waitUntil(() => app.projectId() === 'A' && app.w.canvas.A?.cards.find(c => c.id === movida)?.x === 4321, 'A→B→A conserva la posición');
    await wait(900);
    assert(enDisco('A').find((c: any) => c.id === movida)?.x === 4321, 'el último cambio de A queda guardado');
    app.setW('canvas', 'A', 'cards', c => c.id === movida, 'x', 4322);
    await appActions.selectProject('B');
    await wait(900);
    assert(enDisco('A').find((c: any) => c.id === movida)?.x === 4322, 'cambiar a B guarda lo pendiente de A');
    assert(enDisco('B').some((c: any) => c.id === 'c-keep-b') && !enDisco('B').some((c: any) => c.x === 4322), 'B conserva su lienzo, sin tarjetas de A');

    // --- ACEPTAR, DESCARTAR Y ARCHIVAR una tarjeta movida y conectada a mano, ya guardada; con y sin cambio de proyecto ---
    state.inferencesByProject.A = [11, 12, 13, 14].map(id => ({ id, draft: { kind: 'decision', title: 'Propuesta ' + id, body: '' } }));
    state.entriesByProject.A.push(...[31, 32].map(id => ({ id, title: 'Recuerdo ' + id, body: '', kind: 'decision', updated: 1, version: 1 })));
    await appActions.selectProject('A');
    const casos = [
      { nombre: 'aceptada con cambio', id: 'cinf-11', accion: 'Aceptar', cambio: true, final: 'c911' },
      { nombre: 'aceptada sin cambio', id: 'cinf-12', accion: 'Aceptar', cambio: false, final: '' },
      { nombre: 'rechazada con cambio', id: 'cinf-13', accion: 'Descartar', cambio: true },
      { nombre: 'rechazada sin cambio', id: 'cinf-14', accion: 'Descartar', cambio: false },
      { nombre: 'archivada con cambio', id: 'c31', accion: 'Archivar', cambio: true },
      { nombre: 'archivada sin cambio', id: 'c32', accion: 'Archivar', cambio: false },
    ];
    await waitUntil(() => casos.every(k => root.querySelector('.cv-card[data-id="' + k.id + '"]')), 'tarjetas de los seis casos');
    app.setW('canvas', 'A', 'cards', l => [...l, { id: 'libre', title: 'Libre', text: '', tone: 'text', x: 900, y: 900, w: 200 } as any]);
    casos.forEach((k, i) => {
      app.setW('canvas', 'A', 'cards', c => c.id === k.id, { x: 1000 + i, y: 2000 + i });
      app.setW('canvas', 'A', 'edges', l => [...l, { from: 'libre', to: k.id }]);
    });
    const leer = (cv: any, k: { id: string }) => {
      const cd = cv.cards.find((c: any) => c.id === k.id);
      return cd ? [cd.x, cd.y, !!cd.proposed, cv.edges.some((e: any) => e.from === 'libre' && e.to === k.id)].join() : 'retirada,' + cv.edges.some((e: any) => e.to === k.id);
    };
    const enDiscoA = () => JSON.parse(state.canvasByProject.A);
    await waitUntil(() => casos.every((k, i) => leer(enDiscoA(), k) === [1000 + i, 2000 + i, k.accion !== 'Archivar', true].join()), 'autoguardado previo');
    const errores: string[] = [];
    for (const [i, k] of casos.entries()) {
      state.decideMode = k.cambio ? 'defer' : 'ok';
      state.decideDeferred = null;
      state.forgetDeferred = k.cambio ? defer<void>() : null;
      const num = Number(k.id.replace(/\\D/g, ''));
      if (k.accion === 'Archivar') void app.api.archiveNote!(String(num));
      else findButton(root.querySelector('.cv-card[data-id="' + k.id + '"]')!, k.accion).click();
      if (k.cambio) {
        await waitUntil(() => k.accion === 'Archivar' || !!state.decideDeferred, 'decisión en vuelo');
        await appActions.selectProject('B');
        if (k.accion === 'Archivar') state.forgetDeferred!.resolve();
        else {
          state.inferencesByProject.A = state.inferencesByProject.A.filter(x => x.id !== num);
          if (k.accion === 'Aceptar') state.entriesByProject.A.push({ id: 911, title: 'Confirmada 11', body: '', kind: 'decision', updated: 2 });
          state.decideDeferred!.resolve(k.accion === 'Aceptar' ? 911 : null);
        }
      }
      await wait(900);
      const esperado = k.accion === 'Aceptar' ? [1000 + i, 2000 + i, false, true].join() : 'retirada,false';
      // Aceptada: una sola tarjeta, la del recuerdo, con el sitio y la conexión de la propuesta (#349).
      const buscada = k.accion === 'Aceptar' ? { id: k.final || 'c' + state.nextEntryId } : k;
      const sola = (cv: any) => leer(cv, buscada) + (buscada !== k && cv.cards.some((c: any) => c.id === k.id) ? ',duplicada' : '');
      const disco = sola(enDiscoA());
      if (!k.cambio) await appActions.selectProject('B');
      await appActions.selectProject('A');
      await wait(100);
      const vista = sola(app.w.canvas.A);
      if (disco !== esperado || vista !== esperado) errores.push(k.nombre + ': disco ' + disco + ' · vista ' + vista + ' · esperado ' + esperado);
    }
    assert(!errores.length, 'desenlaces: ' + errores.join(' | '));

    // --- #359: Quitar tarjeta de recuerdo (relación oculta y recuperada al reañadir) y tarjeta antigua cinf-* muerta ---
    state.inferencesByProject.A = [];
    state.entriesByProject.A = [
      { id: 10, title: 'Base A', body: 'Nota base', kind: 'decision', updated: 1 },
      { id: 501, title: 'Recuerdo 501', body: 'Cuerpo 501', kind: 'decision', updated: 1 },
    ];
    state.linksByProject.A = [{ id: 77, from: 10, to: 501, kind: 'relacionado', note: '' }];
    state.canvasByProject.A = JSON.stringify({
      cards: [
        { id: 'c10', noteId: '10', x: 40, y: 40, w: 240 },
        { id: 'cinf-99', noteId: 'inf-99', x: 320, y: 40, w: 240, proposed: false },
        { id: 'c501', noteId: '501', x: 600, y: 40, w: 240, proposed: false },
      ],
      edges: [],
      groups: [],
    });
    await appActions.selectProject('B');
    await appActions.selectProject('A');
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="cinf-99"]') && !!root.querySelector('.cv-card[data-id="c501"]'), 'tarjetas #359 montadas');
    await waitUntil(() => root.querySelectorAll('.cv-edges path').length === 1, 'relación c10->c501 dibujada');

    // Quitar la tarjeta antigua cinf-99 no llama a brain_decide_inference y conserva c501.
    const decideAntes = state.decideCalls.length;
    (root.querySelector('.cv-card[data-id="cinf-99"]') as HTMLElement).click();
    await waitUntil(() => !!root.querySelector('.cv-inspect'), 'inspector cinf-99');
    findButton(root.querySelector('.cv-inspect')!, 'Quitar').click();
    await waitUntil(() => !root.querySelector('.cv-card[data-id="cinf-99"]'), 'cinf-99 retirada del DOM');
    assert(state.decideCalls.length === decideAntes, 'Quitar en cinf-99 muerta no llama a brain_decide_inference');
    assert(!!root.querySelector('.cv-card[data-id="c501"]'), 'c501 se conserva al quitar cinf-99');

    // Quitar c501: no se dibuja la arista c10->c501, no se borra la relación del núcleo, y reañadirla la devuelve.
    (root.querySelector('.cv-card[data-id="c501"]') as HTMLElement).click();
    await waitUntil(() => !!root.querySelector('.cv-inspect'), 'inspector c501');
    findButton(root.querySelector('.cv-inspect')!, 'Quitar').click();
    await waitUntil(() => !root.querySelector('.cv-card[data-id="c501"]'), 'c501 retirada del DOM');
    assert(root.querySelectorAll('.cv-edges path').length === 0, 'la arista hacia tarjeta quitada no se dibuja');
    await wait(850);
    assert(state.linksByProject.A.some(l => l.id === 77), 'la relación del núcleo no se borra al quitar la tarjeta');
    assert(state.entriesByProject.A.some(e => e.id === 501), 'el recuerdo 501 no se borra ni archiva');

    // Reañadir 501 a propósito (como hace ⌘K / Workspace.brain): vuelve seleccionada y reaparece su arista.
    app.abrirNotaEnBrain('501');
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c501"].sel'), 'c501 reañadida y seleccionada');
    await waitUntil(() => root.querySelectorAll('.cv-edges path').length === 1, 'la relación c10->c501 vuelve a dibujarse');

    // Menor 1 (#359): Aceptar una tarjeta con proposed=true cuya inferencia ya no existe pasa por el núcleo, avisa y sigue proposed.
    await app.lienzoGuardia.guardar();
    await appActions.selectProject('B');
    state.inferencesByProject.A = [];
    state.canvasByProject.A = JSON.stringify({
      cards: [{ id: 'cinf-777', noteId: 'inf-777', x: 40, y: 40, w: 240, proposed: true }],
      edges: [],
      groups: [],
    });
    await appActions.selectProject('A');
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="cinf-777"].proposed'), 'cinf-777 montada como proposed');
    const decideAntesAceptar = state.decideCalls.length;
    const errToastsAntes = appState.toasts.filter(t => t.kind === 'error').length;
    state.decideMode = 'fail';
    findButton(root.querySelector('.cv-card[data-id="cinf-777"]')!, 'Aceptar').click();
    await waitUntil(() => state.decideCalls.length === decideAntesAceptar + 1, 'Aceptar llama al núcleo aunque inf-777 no esté en inferencias');
    await wait(50);
    assert(root.querySelector('.cv-card[data-id="cinf-777"]')?.classList.contains('proposed'), 'Aceptar rechazado no marca la tarjeta como aceptada');
    assert(appState.toasts.filter(t => t.kind === 'error').length > errToastsAntes, 'Aceptar rechazado avisa con toast de error');
    state.decideMode = 'ok';

    reportPhase('cases_done');
    await sendReport('PASS');
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('cases_failed', err?.message || String(err));
    await sendReport(msg);
  }
})();
`;

test('Brain.tsx montado en Chromium real: Aceptar, Descartar, Aprobar y compartir, A->B->A y provisional en cambio de proyecto',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      reportTimeoutMs: 45_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
