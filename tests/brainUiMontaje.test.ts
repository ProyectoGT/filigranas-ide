import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer as createViteServer } from 'vite';
import solid from 'vite-plugin-solid';

const { launch, probe } = await import('../src-tauri/src/browser/runtime.mjs');

function hasChromium(): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

const VIRTUAL_HTML = '/__brain_ui_test__.html';
const VIRTUAL_ENTRY = '/__brain_ui_test__.tsx';

const HARNESS_HTML = `<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>Brain UI Mount Harness</title></head>
  <body>
    <div id="root" style="width:1000px;height:700px;position:relative"></div>
    <pre id="test-result">RUNNING</pre>
    <script type="module" src="${VIRTUAL_ENTRY}"></script>
  </body>
</html>`;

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
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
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
        return [];
      case 'brain_link_save':
        return 1;
      case 'brain_link_remove':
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

(async () => {
  try {
    const { render } = await import('solid-js/web');
    const { appState, appActions } = await import('/src/app/store.ts');
    const { RealBackend } = await import('/src/next3/data/real.ts');
    const { createApp } = await import('/src/next3/store.ts');
    const { Brain } = await import('/src/next3/views/Brain.tsx');

    const backend = new RealBackend();
    const app = createApp(backend);
    await app.boot();
    await appActions.selectProject('A');

    const root = document.getElementById('root')!;
    render(() => <Brain app={app} />, root);

    await waitUntil(() => !!root.querySelector('.cv-card[data-id="cinf-1"]'), 'cinf-1 montada en DOM');
    await waitUntil(() => !!root.querySelector('.cv-card[data-id="c-tmp"]'), 'c-tmp montada en DOM');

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
    state.decideDeferred!.resolve(901);
    await waitUntil(() => !root.querySelector('.cv-card[data-id="cinf-1"]')?.classList.contains('proposed'), 'reintento Aceptar confirma tarjeta');
    assert(app.w.canvas.A.edges.some(e => e.to === 'cinf-1' && !e.proposed), 'reintento Aceptar confirma relación');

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
    await waitUntil(() => !root.querySelector('.cv-card[data-id="cinf-3"]')?.classList.contains('proposed'), 'reintento Aprobar y compartir confirma tarjeta');
    assert(state.decideCalls.at(-1)?.share === true, 'Aprobar y compartir envía share=true');
    assert(app.w.canvas.A.edges.some(e => e.to === 'cinf-3' && !e.proposed), 'reintento Aprobar y compartir confirma relación');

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

    resultEl.textContent = 'PASS';
    await fetch('/__brain_ui_report__', { method: 'POST', body: 'PASS' }).catch(() => {});
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    resultEl.textContent = msg;
    await fetch('/__brain_ui_report__', { method: 'POST', body: msg }).catch(() => {});
  }
})();
`;

test('Brain.tsx montado en Chromium real: Aceptar, Descartar, Aprobar y compartir, A->B->A y provisional en cambio de proyecto',
  { skip: !hasChromium(), timeout: 30_000 }, async () => {
    let report = 'NO_REPORT';
    let reportResolve!: (v: string) => void;
    const reportDone = new Promise<string>(r => { reportResolve = r; });

    const server = await createViteServer({
      configFile: false,
      root: process.cwd(),
      logLevel: 'silent',
      plugins: [
        solid(),
        {
          name: 'brain-ui-mount-harness',
          configureServer(srv) {
            srv.middlewares.use((req, res, next) => {
              if (req.url === VIRTUAL_HTML) {
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(HARNESS_HTML);
                return;
              }
              if (req.url === '/__brain_ui_report__' && req.method === 'POST') {
                let body = '';
                req.on('data', chunk => { body += chunk; });
                req.on('end', () => {
                  report = body;
                  reportResolve(body);
                  res.writeHead(200).end('ok');
                });
                return;
              }
              next();
            });
          },
          resolveId(id) {
            if (id === VIRTUAL_ENTRY) return VIRTUAL_ENTRY;
            return null;
          },
          load(id) {
            if (id === VIRTUAL_ENTRY) return HARNESS_TSX;
            return null;
          },
        },
      ],
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null },
    });

    await server.listen();
    const addr = server.httpServer?.address();
    assert.ok(addr && typeof addr === 'object');
    const origin = `http://127.0.0.1:${addr.port}`;
    const browser = await launch({ origins: [origin] });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + VIRTUAL_HTML } });
      const outcome = await Promise.race([
        reportDone,
        new Promise<string>((_, rej) => {
          timer = setTimeout(() => rej(new Error('Timeout esperando resultado de Brain.tsx (último: ' + report + ')')), 12_000);
          timer.unref?.();
        }),
      ]);
      assert.equal(outcome, 'PASS', outcome);
    } finally {
      clearTimeout(timer);
      await browser.close();
      await server.close();
    }
  });
