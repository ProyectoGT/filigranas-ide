import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const HARNESS_TSX = `
// Monta Palette.tsx + Brain.tsx + createApp + RealBackend + appActions en Chromium real (#378).
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const entriesA = Array.from({ length: 65 }, (_, i) => {
  const id = i + 1;
  return {
    id,
    version: 1,
    title: id === 1 ? 'Decisión fundacional antigua' : id === 2 ? 'Segundo recuerdo antiguo' : 'Recuerdo ' + id,
    body: 'Cuerpo del recuerdo ' + id,
    kind: 'decision',
    updated: id,
  };
});

const state = {
  entryCalls: [] as { project: string; id: number }[],
  entryFailIds: new Set<number>(),
  entryDeferred: null as Deferred<void> | null,
  entriesByIdsCalls: [] as { project: string; ids: number[] }[],
  entriesByIdsFails: false,
  entriesByIdsDeferred: null as Deferred<void> | null,
  entriesByProject: {
    A: entriesA,
    B: [{ id: 200, version: 1, title: 'Recuerdo B', body: 'Cuerpo B', kind: 'decision', updated: 200 }],
  } as Record<string, any[]>,
  canvasByProject: {
    A: JSON.stringify({
      cards: Array.from({ length: 60 }, (_, i) => ({ id: 'c' + (i + 6), noteId: String(i + 6), x: 40 + (i % 3) * 280, y: 40 + Math.floor(i / 3) * 180, w: 240 })),
      edges: [],
      groups: [],
      omitted: ['1', '2', '999'],
    }),
    B: JSON.stringify({
      cards: [{ id: 'c200', noteId: '200', x: 40, y: 40, w: 240 }],
      edges: [],
      groups: [],
    }),
  } as Record<string, string>,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'brain_inferences':
        return [];
      case 'brain_search':
        // Mismo tope que src-tauri/src/brain.rs (SEARCH_LIMIT = 60).
        return [...(state.entriesByProject[args.project] ?? [])]
          .sort((a, b) => b.updated - a.updated || b.id - a.id)
          .slice(0, 60);
      case 'brain_entry': {
        state.entryCalls.push({ project: args.project, id: args.id });
        if (state.entryDeferred) await state.entryDeferred.promise;
        if (state.entryFailIds.has(args.id)) throw new Error('fallo de lectura simulado');
        const found = (state.entriesByProject[args.project] ?? []).find(e => e.id === args.id);
        if (!found) throw new Error('el recuerdo ya no está disponible en este proyecto');
        return { ...found };
      }
      case 'brain_entries_by_ids': {
        const ids: number[] = Array.isArray(args.ids) ? args.ids : [];
        state.entriesByIdsCalls.push({ project: args.project, ids: [...ids] });
        if (state.entriesByIdsDeferred) await state.entriesByIdsDeferred.promise;
        if (state.entriesByIdsFails) throw new Error('fallo de lectura en lote');
        const wanted = new Set(ids);
        return (state.entriesByProject[args.project] ?? [])
          .filter(e => wanted.has(e.id))
          .map(e => ({ ...e }));
      }
      case 'brain_canvas_get':
        return state.canvasByProject[args.project] ?? null;
      case 'brain_canvas_save':
        state.canvasByProject[args.project] = args.layout;
        return null;
      case 'brain_links':
      case 'brain_memory_links':
        return [];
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
      { Show },
      { render },
      { appActions },
      { RealBackend },
      { createApp },
      { Brain },
      { Palette },
    ] = await Promise.all([
      import('solid-js'),
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Brain.tsx'),
      import('/src/next3/views/Palette.tsx'),
    ]);
    reportPhase('imports_done');

    const backend = new RealBackend();
    const app = createApp(backend);
    await app.boot();
    await appActions.selectProject('A');
    await waitUntil(() => app.lienzoListo(), 'lienzo A listo');
    reportPhase('boot_done');

    // Al abrir la app con 65 recuerdos solo se cargan 60 y no se invoca brain_entry ni brain_entries_by_ids.
    assert(app.w.notes.length === 60, 'solo 60 recuerdos cargados al abrir');
    assert(state.entryCalls.length === 0, '0 llamadas brain_entry al abrir la app');
    assert(state.entriesByIdsCalls.length === 0, '0 llamadas brain_entries_by_ids al abrir sin tarjetas faltantes');

    const root = document.getElementById('root')!;
    render(() => (
      <>
        <Brain app={app} />
        <Show when={app.palette()}><Palette app={app} /></Show>
      </>
    ), root);
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c65"]'), 'Brain montado');
    reportPhase('mounted');

    // Bloqueante 1 (2ª review): abrir paleta, cerrar mientras el lote está pendiente, reabrir antes de que responda
    // y completar el lote -> el recuerdo 1 aparece en la segunda apertura (no devuelve [] cancelado).
    state.entriesByIdsDeferred = defer<void>();
    app.setPalette(true);
    await waitUntil(() => !!root.querySelector('#palette-q'), 'paleta abierta para reapertura en vuelo');
    await waitUntil(() => state.entriesByIdsCalls.length === 1, 'lote inicial en vuelo');
    app.setPalette(false);
    await waitUntil(() => !root.querySelector('#palette-q'), 'paleta cerrada con lote pendiente');
    app.setPalette(true);
    await waitUntil(() => !!root.querySelector('#palette-q'), 'paleta reabierta antes de responder el lote');
    state.entriesByIdsDeferred.resolve();
    state.entriesByIdsDeferred = null;
    const inputReopen = root.querySelector('#palette-q') as HTMLInputElement;
    inputReopen.value = 'fundacional';
    inputReopen.dispatchEvent(new Event('input', { bubbles: true }));
    await waitUntil(
      () => [...root.querySelectorAll('.palette-list li')].some(li => li.textContent?.includes('Decisión fundacional antigua')),
      'tras cerrar y reabrir en vuelo el recuerdo 1 aparece en la paleta',
    );
    app.setPalette(false);
    await waitUntil(() => !root.querySelector('#palette-q'), 'paleta cerrada tras verificar reapertura');

    // Bloqueante 3: fallo de lectura al abrir la paleta avisa y ofrece reintentar; al reintentar carga el recuerdo.
    state.entriesByIdsFails = true;
    const callsAntesB3 = state.entriesByIdsCalls.length;
    const toastsAntesB3 = app.toasts.length;
    app.setPalette(true);
    await waitUntil(() => !!root.querySelector('#palette-q'), 'paleta abierta con fallo inicial');
    await waitUntil(() => app.toasts.length > toastsAntesB3, 'aviso visible cuando falla la lectura inicial de omitted');
    const falloToast = app.toasts[app.toasts.length - 1];
    assert(falloToast.tone === 'bad', 'toast de error en fallo de apertura');
    assert(falloToast.action?.label === 'Reintentar', 'toast ofrece acción Reintentar');

    // Reintentar con la paleta abierta tras desaparecer el fallo: 1 llamada por lote, sin error por 999 borrado.
    state.entriesByIdsFails = false;
    const toastsAntesRetry = app.toasts.length;
    falloToast.action!.run();
    await waitUntil(() => state.entriesByIdsCalls.length === callsAntesB3 + 2, 'reintento consulta por lote');
    const input = root.querySelector('#palette-q') as HTMLInputElement;

    // 2. Teclear varias pulsaciones: 0 llamadas nuevas al núcleo.
    const callsTrasAbrir = state.entriesByIdsCalls.length;
    for (const texto of ['f', 'fu', 'fun', 'fund', 'fundacional']) {
      input.value = texto;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(10);
    }
    assert(state.entriesByIdsCalls.length === callsTrasAbrir, 'teclear en la paleta no dispara consultas al núcleo');
    await waitUntil(
      () => [...root.querySelectorAll('.palette-list li')].some(li => li.textContent?.includes('Decisión fundacional antigua')),
      'recuerdo antiguo en omitted aparece en la paleta',
    );
    assert(
      ![...root.querySelectorAll('.palette-list li')].some(li => li.textContent?.includes('999')),
      'recuerdo borrado no se ofrece en la paleta',
    );
    assert(app.toasts.length === toastsAntesRetry, 'id borrado en omitted no provoca aviso de error');

    // 3. Elegirlo en la paleta: lo coloca en Brain con su título y cuerpo y lo saca de omitted.
    const item = [...root.querySelectorAll('.palette-list li')].find(li => li.textContent?.includes('Decisión fundacional antigua')) as HTMLLIElement;
    item.click();
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c1"]'), 'tarjeta c1 colocada en el DOM de Brain');
    assert(root.querySelector('.cv-card[data-id="c1"] h4')?.textContent?.trim() === 'Decisión fundacional antigua', 'título real en c1');
    assert(root.querySelector('.cv-card[data-id="c1"] p')?.textContent?.trim() === 'Cuerpo del recuerdo 1', 'cuerpo real en c1');
    assert(!(app.w.canvas.A.omitted ?? []).includes('1'), '1 salió de omitted tras colocarse');
    assert((app.w.canvas.A.omitted ?? []).includes('2'), '2 sigue en omitted');

    // Bloqueante 5 + Bloqueante 3 (2ª review): guardar, salir a B y volver a A con fallo en brain_entries_by_ids ->
    // avisa con Reintentar sin borrar c1; al reintentar con éxito restaura título y cuerpo reales en DOM.
    await app.lienzoGuardia.guardar();
    await appActions.selectProject('B');
    await waitUntil(() => app.projectId() === 'B' && app.lienzoListo(), 'cambio a proyecto B');
    state.entriesByIdsFails = true;
    const toastsAntesVolver = app.toasts.length;
    await appActions.selectProject('A');
    await waitUntil(() => app.projectId() === 'A' && app.lienzoListo(), 'regreso a proyecto A');
    await waitUntil(() => app.toasts.length > toastsAntesVolver, 'aviso al fallar la restauración de c1 tras A -> B -> A');
    const avisoColocada = app.toasts[app.toasts.length - 1];
    assert(avisoColocada.tone === 'bad' && avisoColocada.action?.label === 'Reintentar', 'aviso de tarjeta colocada ofrece Reintentar');
    assert(!!root.querySelector('.cv-card[data-id="c1"]'), 'c1 sigue presente en el lienzo aunque falle su lectura');
    state.entriesByIdsFails = false;
    avisoColocada.action!.run();
    await waitUntil(
      () => root.querySelector('.cv-card[data-id="c1"] h4')?.textContent?.trim() === 'Decisión fundacional antigua',
      'c1 restaura título real en DOM tras Reintentar',
    );
    assert(root.querySelector('.cv-card[data-id="c1"] p')?.textContent?.trim() === 'Cuerpo del recuerdo 1', 'c1 restaura cuerpo real tras Reintentar');

    // 4. Si falla al cargar al pulsar en la paleta: avisa y sigue en omitted sin crear tarjeta.
    app.setPalette(true);
    await waitUntil(() => !!root.querySelector('#palette-q'), 'paleta reabierta');
    const input2 = root.querySelector('#palette-q') as HTMLInputElement;
    input2.value = 'Segundo recuerdo';
    input2.dispatchEvent(new Event('input', { bubbles: true }));
    await waitUntil(
      () => [...root.querySelectorAll('.palette-list li')].some(li => li.textContent?.includes('Segundo recuerdo antiguo')),
      'segundo recuerdo antiguo visible en la paleta',
    );
    state.entryFailIds.add(2);
    const toastsAntesFallo = app.toasts.length;
    const item2 = [...root.querySelectorAll('.palette-list li')].find(li => li.textContent?.includes('Segundo recuerdo antiguo')) as HTMLLIElement;
    item2.click();
    await waitUntil(() => app.toasts.length > toastsAntesFallo, 'aviso tras fallo al cargar recuerdo 2');
    assert(!root.querySelector('.cv-card[data-id="c2"]'), 'no coloca c2 si falla la carga');
    assert((app.w.canvas.A.omitted ?? []).includes('2'), '2 sigue en omitted tras fallar');
    state.entryFailIds.delete(2);

    // 5. Cambiar de proyecto mientras la paleta carga omitted: no mezcla resultados de A en B.
    state.entriesByIdsDeferred = defer<void>();
    app.setPalette(true);
    await waitUntil(() => !!root.querySelector('#palette-q'), 'paleta abierta para cambio de proyecto');
    await appActions.selectProject('B');
    await waitUntil(() => app.projectId() === 'B', 'proyecto activo B');
    state.entriesByIdsDeferred.resolve();
    state.entriesByIdsDeferred = null;
    await wait(60);
    const inputB = root.querySelector('#palette-q') as HTMLInputElement;
    inputB.value = 'Segundo recuerdo';
    inputB.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(30);
    assert(
      ![...root.querySelectorAll('.palette-list li')].some(li => li.textContent?.includes('Segundo recuerdo antiguo')),
      'resultados de A no se mezclan en la paleta de B',
    );

    reportPhase('all_ok');
    await sendReport('OK');
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    reportPhase('failed', msg);
    await sendReport('FAIL: ' + msg);
  }
})();
`;

test('Brain #378 (Chromium real): paleta encuentra y recoloca recuerdos en omitted fuera de los 60 cargados', { skip: !hasChromium() }, async () => {
  const result = await runBrainMountHarness({
    title: 'Brain Paleta Montaje #378',
    entrySource: HARNESS_TSX,
  });
  assert.equal(result.outcome, 'OK', formatMountDiagnostics(result));
});
