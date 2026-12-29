import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const HARNESS_TSX = `
// FE-12: monta Brain.tsx + createApp + RealBackend + appActions con IPC controlado para cubrir
// el fallo al guardar una nota provisional (brain_save) y el reintento posterior con éxito.
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const state = {
  saveMode: 'fail' as 'fail' | 'defer' | 'ok',
  saveDeferred: null as Deferred<void> | null,
  saveCalls: [] as { project: string; title: string; body: string }[],
  nextEntryId: 700,
  entriesByProject: {
    A: [{ id: 10, title: 'Base A', body: 'Nota base', kind: 'decision', updated: 1 }],
    B: [{ id: 20, title: 'Base B', body: 'Nota B', kind: 'decision', updated: 1 }],
  } as Record<string, any[]>,
  canvasByProject: {
    A: JSON.stringify({
      cards: [
        { id: 'c10', noteId: '10', x: 40, y: 40, w: 240 },
        { id: 'c-tmp', title: 'Provisional FE-12', text: 'Detalle provisional', tone: 'text', x: 340, y: 40, w: 240 },
      ],
      edges: [],
      groups: [],
    }),
    B: JSON.stringify({
      cards: [{ id: 'c20', noteId: '20', x: 40, y: 40, w: 240 }],
      edges: [],
      groups: [],
    }),
  } as Record<string, string>,
  freezeDiskA: false,
  canvasReadsA: [] as string[],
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
        return [...(state.entriesByProject[args.project] ?? [])];
      case 'brain_canvas_get': {
        const raw = state.canvasByProject[args.project] ?? null;
        if (args.project === 'A' && raw) state.canvasReadsA.push(raw);
        return raw;
      }
      case 'brain_canvas_save':
        if (!(state.freezeDiskA && args.project === 'A')) state.canvasByProject[args.project] = args.layout;
        return null;
      case 'brain_links':
      case 'brain_memory_links':
        return [];
      case 'brain_save': {
        state.saveCalls.push({ project: args.project, title: args.draft?.title ?? '', body: args.draft?.body ?? '' });
        if (state.saveMode === 'fail') throw new Error('ipc_brain_save_failed');
        const commitSave = () => {
          const newId = ++state.nextEntryId;
          state.entriesByProject[args.project] = [
            ...(state.entriesByProject[args.project] ?? []),
            { id: newId, title: args.draft?.title ?? '', body: args.draft?.body ?? '', kind: args.draft?.kind ?? 'decision', updated: 2 },
          ];
          return newId;
        };
        if (state.saveMode === 'defer') {
          state.saveDeferred = defer<void>();
          await state.saveDeferred.promise;
          return commitSave();
        }
        return commitSave();
      }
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

const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = async (outcome: string) => {
  await (window as any).__brainReport(outcome);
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

    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c-tmp"]'), 'c-tmp montada en DOM');
    reportPhase('mounted');

    // 1. Fallo de brain_save: emite toast de error, conserva la provisional en DOM y store, sin duplicar notas.
    const errToastsBefore = appState.toasts.filter(t => t.kind === 'error').length;
    const tmpCard = root.querySelector('.cv-card[data-id="c-tmp"]') as HTMLElement;
    tmpCard.click();
    await waitUntil(() => {
      const box = root.querySelector('.cv-inspect');
      return !!box && [...box.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Guardar');
    }, 'botón Guardar visible para c-tmp');

    findButton(root.querySelector('.cv-inspect')!, 'Guardar').click();
    await waitUntil(() => state.saveCalls.length === 1, 'primera llamada fallida a brain_save');
    await waitUntil(() => appState.toasts.filter(t => t.kind === 'error').length > errToastsBefore, 'toast de error tras fallo de brain_save');
    await wait(60);

    assert(!!root.querySelector('.cv-card[data-id="c-tmp"]'), 'tras fallo la provisional c-tmp debe seguir en DOM');
    assert(app.w.canvas.A.cards.some(c => c.id === 'c-tmp'), 'tras fallo c-tmp debe seguir en el store');
    assert(!app.w.notes.some(n => n.title === 'Provisional FE-12'), 'tras fallo no debe aparecer nota guardada');

    // 2. Reintento con éxito (con doble pulsación en vuelo ignorada) y comprobación de no reaparición en A->B->A.
    state.freezeDiskA = true;
    state.saveMode = 'defer';
    const saveBtn = findButton(root.querySelector('.cv-inspect')!, 'Guardar');
    saveBtn.click();
    saveBtn.click();
    await waitUntil(() => state.saveCalls.length === 2 && !!state.saveDeferred, 'reintento en vuelo');
    await wait(40);
    assert(state.saveCalls.length === 2, 'doble pulsación en el reintento no debe duplicar brain_save');
    assert(!!root.querySelector('.cv-card[data-id="c-tmp"]'), 'mientras el reintento está en vuelo c-tmp no se retira');

    state.saveDeferred!.resolve();
    await waitUntil(() => !root.querySelector('.cv-card[data-id="c-tmp"]'), 'tras confirmar el reintento c-tmp se retira del DOM');
    await waitUntil(() => app.w.notes.some(n => n.title === 'Provisional FE-12'), 'la nota confirmada aparece en Brain');
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c701"]'), 'la tarjeta confirmada c701 aparece en DOM');
    assert(!app.w.canvas.A.cards.some(c => c.id === 'c-tmp'), 'c-tmp ya no está en el store');

    // Regreso A -> B -> A con snapshot stale REAL en disco: mantenemos freezeDiskA activo
    // durante la salida a B y el retorno a A para que brain_canvas_get('A') devuelva c-tmp,
    // y verificamos que provisionalesObsoletas la retira tras rehidratar el lienzo.
    const readsBeforeReturn = state.canvasReadsA.length;
    await appActions.selectProject('B');
    await waitUntil(() => app.projectId() === 'B', 'en proyecto B');
    await appActions.selectProject('A');
    await waitUntil(
      () => app.projectId() === 'A' && state.canvasReadsA.length > readsBeforeReturn && app.w.sync?.lienzo === 'ok',
      'rehidratación del lienzo de A completada desde disco',
      10_000,
    );
    const snapshotLeido = JSON.parse(state.canvasReadsA[state.canvasReadsA.length - 1]);
    assert(
      snapshotLeido.cards.some((c: any) => c.id === 'c-tmp'),
      'el snapshot leído al volver a A debe contener la provisional antigua c-tmp',
    );
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c701"]'), 'de vuelta en A con c701');
    await wait(80);
    state.freezeDiskA = false;
    assert(!root.querySelector('.cv-card[data-id="c-tmp"]'), 'c-tmp no reaparece al volver a A');
    assert(!app.w.canvas.A.cards.some(c => c.id === 'c-tmp'), 'c-tmp no queda en el store tras rehidratar el snapshot antiguo');
    const matches = app.w.canvas.A.cards.filter(c => {
      const n = app.w.notes.find(x => x.id === c.noteId);
      return (n?.title ?? c.title) === 'Provisional FE-12';
    });
    assert(matches.length === 1 && matches[0].noteId === '701', 'queda exactamente una tarjeta confirmada (c701)');

    reportPhase('cases_done');
    await sendReport('PASS');
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('cases_failed', err?.message || String(err));
    await sendReport(msg);
  }
})();
`;

test('Brain.tsx montado (FE-12): fallo al guardar nota provisional la conserva y el reintento confirma una sola vez',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Brain FE-12 Provisional Mount Harness',
      reportTimeoutMs: 45_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
