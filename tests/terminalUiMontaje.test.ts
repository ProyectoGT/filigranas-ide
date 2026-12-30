import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// RF-16 / FE-02 / UX-34 / CA-10: monta @xterm/xterm 6.0.0 + @xterm/addon-fit reales
// a través de src/next3/ui/terminals.ts sobre un IPC Tauri controlado con Channel<PtyEvent>.
const HARNESS_TSX = `
const callbacks = new Map<number, (msg: any) => void>();
let cbSeq = 0;
let nextPtyId = 1;

interface PtyRecord {
  id: number;
  project: string;
  session: number | null;
  cols: number;
  rows: number;
  chId: number;
  seq: number;
}

const state = {
  opens: [] as PtyRecord[],
  writes: [] as { id: number; data: string }[],
  resizes: [] as { id: number; cols: number; rows: number }[],
  closes: [] as number[],
  rejectSession: null as number | null,
  alfaExtra: [] as any[],
  holdNextOpen: false,
  heldOpen: null as { resolve: (id: number) => void; rec: PtyRecord } | null,
};

function emitPty(ptyId: number, ev: any) {
  const rec = state.opens.find(o => o.id === ptyId);
  if (!rec) throw new Error('PTY no encontrado: ' + ptyId);
  const cb = callbacks.get(rec.chId);
  if (cb) cb({ index: rec.seq++, message: ev });
}

(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  transformCallback: (cb: (msg: any) => void) => {
    const id = ++cbSeq;
    callbacks.set(id, cb);
    return id;
  },
  unregisterCallback: (id: number) => {
    callbacks.delete(id);
  },
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'get_workspace':
        return {
          hostId: 'h',
          root: '/p',
          groups: [],
          projects: [
            { projectId: 'alfa', name: 'Alfa', path: '/p/alfa', groupId: null, archived: false },
            { projectId: 'beta', name: 'Beta', path: '/p/beta', groupId: null, archived: false },
          ],
        };
      case 'session_list':
        if (args.project === '/p/alfa') {
          return [{
            id: 7, project: '/p/alfa', engine: 'codex', name: 'Alfa WT', title: 'Alfa WT',
            providerSession: 'p-7', effort: null, worktree: '/wt/alfa-7', branch: 'feat/wt',
            base: 'main', baseCommit: null, integrated: null, task: null, handoffFrom: null,
            paused: null, parentSession: null, status: null,
          }, ...state.alfaExtra];
        }
        if (args.project === '/p/beta') {
          return [{
            id: 9, project: '/p/beta', engine: 'codex', name: 'Beta Base', title: 'Beta Base',
            providerSession: 'p-9', effort: null, worktree: null, branch: null,
            base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null,
            paused: null, parentSession: null, status: null,
          }];
        }
        return [];
      case 'pty_open': {
        const id = nextPtyId++;
        const rec: PtyRecord = {
          id,
          project: args.project,
          session: args.session ?? null,
          cols: args.cols,
          rows: args.rows,
          chId: args.onEvent?.id ?? -1,
          seq: 0,
        };
        state.opens.push(rec);
        if (rec.session !== null && rec.session === state.rejectSession) throw 'la sesión no tiene worktree propio';
        if (state.holdNextOpen) {
          state.holdNextOpen = false;
          return await new Promise<number>(resolve => {
            state.heldOpen = { resolve, rec };
          });
        }
        return id;
      }
      case 'pty_write':
        state.writes.push({ id: args.id, data: args.data });
        return null;
      case 'pty_resize':
        state.resizes.push({ id: args.id, cols: args.cols, rows: args.rows });
        return null;
      case 'pty_close':
        state.closes.push(args.id);
        return null;
      // Un null con éxito no es una respuesta real e hizo fallar la carga de sesiones (#385).
      default:
        throw new Error('comando sin simular: ' + cmd);
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000, diag?: () => string) {
  const t0 = Date.now();
  let polls = 0;
  let maxTickMs = 0;
  while (Date.now() - t0 < timeoutMs) {
    polls++;
    if (fn()) return;
    const tickStart = Date.now();
    await wait(20);
    const tickMs = Date.now() - tickStart;
    if (tickMs > maxTickMs) maxTickMs = tickMs;
  }
  if (fn()) return;
  const extra = diag ? ' ' + diag() : '';
  throw new Error('Timeout: ' + msg + ' (elapsed=' + (Date.now() - t0) + 'ms polls=' + polls + ' maxTick=' + maxTickMs + 'ms' + extra + ')');
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

/* El montaje base mide el camino SIN GPU: WebGL neutralizado para forzar la
   caída fiel al renderer DOM (WebglAddon activa y falla; xterm sigue en DOM).
   El camino CON GPU (activación real, onContextLoss, Kitty/Sixel por PTY) lo
   mide el segundo test de este archivo. */
const realGetContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (type: string, ...rest: any[]) {
  if (type === 'webgl2' || type === 'webgl') return null;
  return realGetContext.call(this, type as any, ...rest);
} as any;

function readRowsText(host: HTMLElement): string {
  return host.querySelector('.xterm-rows')?.textContent ?? '';
}

function sendTerminalInput(host: HTMLElement, text: string) {
  const ta = host.querySelector('.xterm-helper-textarea') as HTMLTextAreaElement | null;
  assert(ta, 'no existe .xterm-helper-textarea en el terminal montado');
  ta.focus();
  ta.value = text;
  ta.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
}

function readTerminalFg(host: HTMLElement): string {
  const rows = host.querySelector('.xterm-rows') as HTMLElement | null;
  assert(rows, 'no existe .xterm-rows');
  return getComputedStyle(rows).color;
}

(async () => {
  try {
    reportPhase('entry_started');

    const [{ installTerminals }, { appActions, appState }] = await Promise.all([
      import('/src/next3/ui/terminals.ts'),
      import('/src/app/store.ts'),
    ]);
    await appActions.loadWorkspace();
    assert(appState.sessions['7']?.worktree === '/wt/alfa-7', 'loadWorkspace debe cargar la sesión 7 con su worktree; sesiones=' + JSON.stringify(Object.keys(appState.sessions)));
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.setAttribute('data-fil', 'claro');
    installTerminals();
    const T = (window as any).__filTerm;
    assert(T, '__filTerm debe quedar instalado');

    const stage = document.getElementById('term-stage') as HTMLDivElement;
    assert(stage, 'falta #term-stage');

    // 1. A -> B -> A entre dos proyectos y sesiones con/sin worktree conserva host y PTY sin mezclar I/O.
    const hostA = T.host('/p/alfa', '7', '1a') as HTMLDivElement;
    stage.replaceChildren(hostA);
    await waitUntil(() => state.opens.length === 1 && !!hostA.querySelector('.xterm-rows'), 'terminal A montado y PTY abierto');
    const stA = T.state('/p/alfa', '7', '1a');
    assert(stA && stA.renderer === 'dom', 'sin WebGL2 disponible el renderer real debe declararse dom');
    assert(stA.unicode === '11', 'Unicode 11 debe quedar activo');
    assert(stA.sixel === true, 'ImageAddon con Sixel/IIP debe quedar cargado');
    assert(!!T.search('/p/alfa', '7', '1a'), 'los controles de búsqueda deben quedar expuestos');
    const ptyA = state.opens[0];
    assert(ptyA.project === '/p/alfa' && ptyA.session === 7, 'A debe abrir con session=7 (worktree); project=' + ptyA.project + ' session=' + ptyA.session);
    assert(T.cwd('/p/alfa', '7') === '/wt/alfa-7', 'cwd de A debe ser su worktree');

    emitPty(ptyA.id, { kind: 'data', data: 'ALFA_WT_OK\\r\\n' });
    await waitUntil(() => readRowsText(hostA).includes('ALFA_WT_OK'), 'buffer de A debe renderizar ALFA_WT_OK');

    await appActions.selectProject('/p/beta');
    assert(appState.sessions['9']?.worktree === null, 'la sesión 9 debe estar cargada y sin worktree');
    assert(appState.sessions['7']?.worktree === '/wt/alfa-7', 'cambiar de proyecto debe conservar la sesión 7');
    const hostB = T.host('/p/beta', '9', '1a') as HTMLDivElement;
    stage.replaceChildren(hostB);
    await waitUntil(() => state.opens.length === 2 && !!hostB.querySelector('.xterm-rows'), 'terminal B montado y PTY abierto');
    const ptyB = state.opens[1];
    assert(hostA !== hostB, 'A y B deben tener hosts distintos');
    assert(ptyB.project === '/p/beta' && ptyB.session === null, 'B sin worktree debe abrir con session=null');
    assert(T.cwd('/p/beta', '9') === '/p/beta', 'cwd de B debe ser el proyecto');

    emitPty(ptyB.id, { kind: 'data', data: 'BETA_OK\\r\\n' });
    await waitUntil(() => readRowsText(hostB).includes('BETA_OK'), 'buffer de B debe renderizar BETA_OK');
    assert(!readRowsText(hostB).includes('ALFA_WT_OK'), 'B no debe mezclar salida de A');

    const hostA2 = T.host('/p/alfa', '7', '1a') as HTMLDivElement;
    assert(hostA2 === hostA, 'A -> B -> A debe recuperar el mismo host');
    stage.replaceChildren(hostA2);
    assert(state.opens.length === 2, 'A -> B -> A no debe abrir un PTY nuevo');
    assert(state.closes.length === 0, 'A -> B -> A no debe cerrar ningún PTY');
    assert(readRowsText(hostA2).includes('ALFA_WT_OK') && !readRowsText(hostA2).includes('BETA_OK'), 'A conserva su buffer intacto');

    const writesBeforeA = state.writes.length;
    sendTerminalInput(hostA2, 'pwd');
    await waitUntil(() => state.writes.length > writesBeforeA, 'input en A debe llegar a pty_write');
    const lastWriteA = state.writes[state.writes.length - 1];
    assert(lastWriteA.id === ptyA.id && lastWriteA.data.includes('pwd'), 'input en A debe ir exclusivamente a PTY de A');
    reportPhase('aba_ok');

    // 2. Cambio en vivo de data-theme / data-fil (Claro -> Noche -> Negro intenso -> Claro)
    await waitUntil(() => readTerminalFg(hostA2) === 'rgb(28, 27, 25)', 'color inicial Claro (#1c1b19), actual: ' + readTerminalFg(hostA2));

    document.documentElement.setAttribute('data-fil', 'noche');
    await waitUntil(() => readTerminalFg(hostA2) === 'rgb(230, 232, 227)', 'color Noche (#e6e8e3), actual: ' + readTerminalFg(hostA2));

    document.documentElement.setAttribute('data-fil', 'codex');
    await waitUntil(() => readTerminalFg(hostA2) === 'rgb(237, 237, 237)', 'color Negro intenso data-fil=codex (#ededed), actual: ' + readTerminalFg(hostA2));

    document.documentElement.setAttribute('data-theme', 'amoled');
    await waitUntil(() => readTerminalFg(hostA2) === 'rgb(245, 245, 245)', 'color reactivo por data-theme=amoled (#f5f5f5), actual: ' + readTerminalFg(hostA2));

    document.documentElement.removeAttribute('data-theme');
    document.documentElement.setAttribute('data-fil', 'claro');
    await waitUntil(() => readTerminalFg(hostA2) === 'rgb(28, 27, 25)', 'vuelta a Claro (#1c1b19), actual: ' + readTerminalFg(hostA2));
    reportPhase('theme_ok');

    // 3. Resize tras abrir PTY sincroniza pty.resize con cols/rows reales de FitAddon.
    await waitUntil(() => state.resizes.some(r => r.id === ptyA.id), 'resize inicial tras abrir PTY A');
    const prevResize = state.resizes.filter(r => r.id === ptyA.id).at(-1)!;
    const resizesBefore = state.resizes.length;
    stage.style.width = '960px';
    stage.style.height = '480px';
    await waitUntil(() => state.resizes.length > resizesBefore && state.resizes.at(-1)!.id === ptyA.id, 'pty_resize tras agrandar el contenedor');
    const nextResize = state.resizes.filter(r => r.id === ptyA.id).at(-1)!;
    assert(nextResize.cols > prevResize.cols && nextResize.rows > prevResize.rows,
      'FitAddon debe ampliar cols/rows: antes ' + prevResize.cols + 'x' + prevResize.rows + ', después ' + nextResize.cols + 'x' + nextResize.rows);
    reportPhase('resize_ok');

    // 4. retain() mientras pty.open() sigue pendiente cierra PTY tardío y desmonta limpiamente Terminal/observers.
    state.holdNextOpen = true;
    const hostPending = T.host('/p/inflight', '', 'p1') as HTMLDivElement;
    stage.replaceChildren(hostPending);
    await waitUntil(() => !!state.heldOpen && !!hostPending.querySelector('.xterm'), 'terminal inflight montado con pty_open pendiente');
    const held = state.heldOpen!;
    T.retain('/p/inflight', '', []);
    await waitUntil(() => !hostPending.querySelector('.xterm'), 'Terminal debe desmontarse inmediatamente al llamar retain durante pty_open');

    const closesBeforeLate = state.closes.length;
    held.resolve(held.rec.id);
    await waitUntil(() => state.closes.length === closesBeforeLate + 1 && state.closes.at(-1) === held.rec.id, 'PTY tardío debe cerrarse al resolver');

    // Emitir datos tardíos no debe lanzar ni volver a montar nada
    emitPty(held.rec.id, { kind: 'data', data: 'LATE_AFTER_DISPOSE' });
    await wait(40);
    assert(!hostPending.querySelector('.xterm'), 'no debe quedar DOM de xterm tras dispose');
    reportPhase('inflight_ok');

    // 5. Recepción de ev.kind === 'exit' muestra aviso en buffer real de xterm, bloquea pty.write y evita doble pty.close.
    stage.replaceChildren(hostB);
    emitPty(ptyB.id, { kind: 'exit', code: 42 });
    await waitUntil(() => {
      const txt = readRowsText(hostB);
      return txt.includes('Proceso terminado') && txt.includes('42');
    }, 'buffer real de xterm debe mostrar aviso de fin de proceso con código 42');

    const writesBeforeDead = state.writes.length;
    sendTerminalInput(hostB, 'echo muerto');
    await wait(60);
    assert(state.writes.length === writesBeforeDead, 'no debe enviar pty_write tras ev.kind === exit');

    const closesBeforeExitRetain = state.closes.length;
    T.retain('/p/beta', '9', []);
    await wait(60);
    assert(state.closes.length === closesBeforeExitRetain, 'retain tras exit no debe llamar pty_close de nuevo sobre PTY muerto');
    reportPhase('exit_ok');

    // 6. Una sesión aún no cargada nunca abre en silencio la carpeta del proyecto (#385).
    const openFor = async (session: string) => {
      const before = state.opens.length;
      const host = T.host('/p/alfa', session, 'u1') as HTMLDivElement;
      stage.replaceChildren(host);
      await waitUntil(() => state.opens.length > before || readRowsText(host).includes('No se pudo abrir'), 'terminal de la sesión «' + session + '» resuelto');
      return { host, open: state.opens[before] };
    };
    assert(!('70' in appState.sessions), 'la sesión 70 no debe estar cargada');
    const unknown = await openFor('70');
    assert(unknown.open?.project === '/p/alfa' && unknown.open.session === 70, 'sesión no cargada: el núcleo debe recibir su id; session=' + unknown.open?.session);
    assert(T.cwd('/p/alfa', '70') === '', 'sesión no cargada: el cwd no debe anunciar la carpeta del proyecto');

    state.rejectSession = 71;
    const gone = await openFor('71');
    await waitUntil(() => readRowsText(gone.host).includes('la sesión no tiene worktree propio'), 'el rechazo del núcleo debe verse en el terminal');
    assert(state.opens.filter(o => o.session === null && o.project === '/p/alfa').length === 0, 'el rechazo no debe reabrir en la carpeta del proyecto');

    // «constructor» y «toString» se heredan de Object.prototype: no son sesiones cargadas.
    for (const id of ['no-numerica', 'constructor', 'toString']) {
      const invalid = await openFor(id);
      assert(!invalid.open && readRowsText(invalid.host).includes('No se pudo abrir'), 'id no cargado «' + id + '»: no debe abrir ningún PTY; session=' + invalid.open?.session);
      assert(T.cwd('/p/alfa', id) === '', 'id no cargado «' + id + '»: el cwd no debe anunciar la carpeta del proyecto');
    }

    // Si la sesión rechazada se carga después sin worktree, el panel no abre un shell por su cuenta: se reabre a mano.
    state.alfaExtra = [{ id: 71, project: '/p/alfa', engine: 'codex', name: 'Alfa base', title: 'Alfa base', worktree: null, branch: null }];
    await appActions.selectProject('/p/alfa');
    assert(appState.sessions['71']?.worktree === null, 'la sesión 71 debe quedar cargada y sin worktree');
    const opensBeforeReopen = state.opens.length;
    assert(T.host('/p/alfa', '71', 'u1') === gone.host, 'el panel rechazado conserva su host');
    await wait(60);
    assert(state.opens.length === opensBeforeReopen && readRowsText(gone.host).includes('No se pudo abrir'), 'cargar la sesión no debe abrir un PTY en el panel rechazado');
    T.host('/p/alfa', '71', 'u2');
    await waitUntil(() => state.opens.length === opensBeforeReopen + 1, 'un panel nuevo debe abrir la sesión ya cargada');
    assert(state.opens.at(-1)!.session === null && T.cwd('/p/alfa', '71') === '/p/alfa', 'sesión cargada sin worktree: abre el terminal del proyecto');

    const base = await openFor('');
    assert(base.open?.session === null && T.cwd('/p/alfa', '') === '/p/alfa', 'sin sesión debe abrir el terminal del proyecto');
    for (const s of ['70', '71', 'no-numerica', 'constructor', 'toString', '']) T.retain('/p/alfa', s, []);
    reportPhase('sesion_no_cargada_ok');

    // Limpieza final de A
    T.retain('/p/alfa', '7', []);
    await waitUntil(() => state.closes.includes(ptyA.id), 'retain final cierra PTY de A');

    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    await (window as any).__brainReport(msg);
  }
})();
`;

const ROOT_HTML = `
<style>
  :root, [data-fil="claro"] { --ink: #1c1b19; --acc: #3d43b8; --tint: #ebe7df; }
  [data-fil="noche"] { --ink: #e6e8e3; --acc: #a9c6ae; --tint: #1f2321; }
  [data-fil="codex"] { --ink: #ededed; --acc: #a9c6ae; --tint: #1a1a1a; }
  [data-theme="amoled"] { --ink: #f5f5f5; --acc: #8ab4f8; --tint: #141414; }
  #term-stage { width: 640px; height: 320px; position: relative; }
  .tt-xterm { width: 100%; height: 100%; }
</style>
<div id="term-stage"></div>
`;

test(
  'RF-16 / FE-02 / UX-34 / CA-10: montaje real de xterm 6.0.0 en Chromium headless, sin GPU cae fiel al renderer DOM (A->B->A, tema reactivo, resize, inflight, exit)',
  { skip: !hasChromium(), timeout: 45_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Terminal UI Montaje RF-16',
      rootHtml: ROOT_HTML,
      reportTimeoutMs: 15_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
    assert.deepEqual(result.httpErrors, [], formatMountDiagnostics(result));
  },
);

/* Segundo montaje: el camino CON GPU y los protocolos gráficos, a través del
   cableado real de src/next3/ui/terminals.ts (KittyGraphics + addons) sobre el
   IPC Tauri controlado. Cubre: WebGL real con pérdida de contexto y caída limpia
   al renderer DOM sin perder bytes del PTY, Kitty (q=0/q=1/q=2, RGBA/RGB/PNG,
   fragmentos m=1, APC partido y ajeno, borrado), Sixel con DA1 «;4;» y píxeles
   reales, XTSMGRAPHICS, 18t, Unicode 11 medido por CPR y SearchAddon. */
const HARNESS_GPU_TSX = `
const callbacks = new Map<number, (msg: any) => void>();
let cbSeq = 0;
let nextPtyId = 1;

const state = {
  opens: [] as { id: number; chId: number; seq: number }[],
  writes: [] as { id: number; data: string }[],
  resizes: [] as { id: number; cols: number; rows: number }[],
  closes: [] as number[],
};
const openListeners = new Set<() => void>();
const writeListeners = new Set<() => void>();
const notify = (set: Set<() => void>) => { for (const fn of [...set]) fn(); };

function emitPty(ptyId: number, ev: any) {
  const rec = state.opens.find(o => o.id === ptyId);
  if (!rec) throw new Error('PTY no encontrado: ' + ptyId);
  const cb = callbacks.get(rec.chId);
  if (cb) cb({ index: rec.seq++, message: ev });
}

(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  transformCallback: (cb: (msg: any) => void) => {
    const id = ++cbSeq;
    callbacks.set(id, cb);
    return id;
  },
  unregisterCallback: (id: number) => { callbacks.delete(id); },
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'get_workspace':
        return {
          hostId: 'h',
          root: '/p',
          groups: [],
          projects: [
            { projectId: 'gpu', name: 'GPU', path: '/p/gpu', groupId: null, archived: false },
          ],
        };
      case 'session_list':
        return [];
      case 'pty_open': {
        const id = nextPtyId++;
        state.opens.push({ id, chId: args.onEvent?.id ?? -1, seq: 0 });
        notify(openListeners);
        return id;
      }
      case 'pty_write':
        state.writes.push({ id: args.id, data: args.data });
        notify(writeListeners);
        return null;
      case 'pty_resize':
        state.resizes.push({ id: args.id, cols: args.cols, rows: args.rows });
        return null;
      case 'pty_close':
        state.closes.push(args.id);
        return null;
      default:
        return null;
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 5000, diag?: () => string) {
  const t0 = Date.now();
  let polls = 0;
  let maxTickMs = 0;
  while (Date.now() - t0 < timeoutMs) {
    polls++;
    if (fn()) return;
    const tickStart = Date.now();
    await wait(40);
    const tickMs = Date.now() - tickStart;
    if (tickMs > maxTickMs) maxTickMs = tickMs;
  }
  if (fn()) return;
  const extra = diag ? ' ' + diag() : '';
  throw new Error('Timeout: ' + msg + ' (elapsed=' + (Date.now() - t0) + 'ms polls=' + polls + ' maxTick=' + maxTickMs + 'ms' + extra + ')');
}
function waitForEvent(
  listeners: Set<() => void>,
  fn: () => boolean,
  msg: string,
  timeoutMs: number,
  diag?: () => string,
): Promise<void> {
  if (fn()) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const t0 = Date.now();
    const check = () => {
      if (!fn()) return;
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      if (fn()) { resolve(); return; }
      const elapsed = Date.now() - t0;
      const extra = diag ? ' ' + diag() : '';
      reject(new Error('Timeout: ' + msg + ' (elapsed=' + elapsed + 'ms late=' + Math.max(0, elapsed - timeoutMs) + 'ms' + extra + ')'));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      listeners.delete(check);
    };
    listeners.add(check);
  });
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const resultados: { nombre: string; ok: boolean; detalle: string }[] = [];
const R = (nombre: string, ok: boolean, detalle = '') => {
  resultados.push({ nombre, ok, detalle });
  if (!ok) reportPhase('fallo:' + nombre, detalle);
};
const rowsText = (h: HTMLElement) => (h.querySelector('.xterm-rows')?.textContent ?? '');

function cuentaColor(h: HTMLElement, sel: string, test: (d: Uint8ClampedArray) => boolean): number {
  const cv = h.querySelector(sel) as HTMLCanvasElement | null;
  if (!cv || !cv.width || !cv.height) return 0;
  const ctx = cv.getContext('2d');
  if (!ctx) return -1;
  const img = ctx.getImageData(0, 0, cv.width, cv.height);
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) if (test(img.data.subarray(i, i + 4))) n++;
  return n;
}
const esMagenta = (d: Uint8ClampedArray) => d[0] > 200 && d[1] < 80 && d[2] > 200 && d[3] > 200;

function binB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
const rgbaMagenta = (s: number, v: number) => {
  const b = new Uint8Array(s * v * 4);
  for (let i = 0; i < s * v; i++) { b[i * 4] = 255; b[i * 4 + 2] = 255; b[i * 4 + 3] = 255; }
  return binB64(b);
};
const rgbMagenta = (s: number, v: number) => {
  const b = new Uint8Array(s * v * 3);
  for (let i = 0; i < s * v; i++) { b[i * 3] = 255; b[i * 3 + 2] = 255; }
  return binB64(b);
};

(async () => {
  try {
    reportPhase('entry_started');
    const { installTerminals } = await import('/src/next3/ui/terminals.ts');
    reportPhase('imports_ok');
    installTerminals();
    const T = (window as any).__filTerm;
    assert(T, '__filTerm debe quedar instalado');
    const stage = document.getElementById('term-stage') as HTMLDivElement;
    const host = T.host('/p/gpu', '', 'g1') as HTMLDivElement;
    stage.replaceChildren(host);
    const termDiag = () => {
      const st = T.state('/p/gpu', '', 'g1');
      return 'opens=' + state.opens.length
        + ' writes=' + state.writes.length
        + ' screen=' + !!host.querySelector('.xterm-screen')
        + ' rows=' + !!host.querySelector('.xterm-rows')
        + ' state=' + JSON.stringify(st ? { r: st.renderer, lost: st.webglContextLost, u: st.unicode, sx: st.sixel } : null);
    };
    await waitForEvent(openListeners, () => state.opens.length === 1 && !!host.querySelector('.xterm-screen'), 'terminal montado y PTY abierto', 5000, termDiag);
    const ptyId = state.opens[0].id;
    reportPhase('mounted_open');

    /* 1) Renderer real: con WebGL2 en el entorno debe activarse; si no, dom fiel. */
    const glProbe = document.createElement('canvas');
    const glCtx = !!glProbe.getContext('webgl2');
    let glInfo = null as any;
    if (glCtx) {
      const gl = glProbe.getContext('webgl2')!;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      glInfo = { version: gl.getParameter(gl.VERSION), renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null };
    }
    const st0 = T.state('/p/gpu', '', 'g1');
    assert(st0, 'estado del terminal disponible');
    R('renderer_real', st0.renderer === (glCtx ? 'webgl' : 'dom'), 'esperado=' + (glCtx ? 'webgl' : 'dom') + ' real=' + st0.renderer + ' entorno=' + JSON.stringify(glInfo));
    R('unicode11', st0.unicode === '11', 'unicode=' + st0.unicode);
    R('sixel_addon', st0.sixel === true, 'sixel=' + st0.sixel);

    /* 2) Pérdida de contexto WebGL → caída limpia al renderer DOM. */
    if (st0.renderer === 'webgl') {
      const canvases = Array.from(host.querySelectorAll('.xterm-screen canvas')) as HTMLCanvasElement[];
      let perdida = false;
      for (const cv of canvases) {
        const gl = (cv.getContext('webgl2') || cv.getContext('webgl')) as WebGLRenderingContext | null;
        if (!gl) continue;
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) { ext.loseContext(); perdida = true; }
      }
      assert(perdida, 'debe poder forzar la pérdida del contexto WebGL');
      await waitUntil(() => T.state('/p/gpu', '', 'g1').webglContextLost === true, 'onContextLoss debe dispararse y caer a DOM', 8000, termDiag);
      const st1 = T.state('/p/gpu', '', 'g1');
      R('webgl_fallback', st1.renderer === 'dom' && st1.webglContextLost === true, 'renderer=' + st1.renderer);
    } else {
      R('webgl_fallback', true, 'sin WebGL2 en el entorno: renderer dom fiel');
    }
    reportPhase('webgl_fallback');

    /* 3) La sesión sigue viva tras la caída: los bytes del PTY siguen pintándose. */
    emitPty(ptyId, { kind: 'data', data: 'VIVO-GPU\\r\\n' });
    await waitUntil(() => rowsText(host).includes('VIVO-GPU'), 'el texto del PTY debe renderizarse tras la caída', 5000, () => termDiag() + ' rowsText=' + JSON.stringify(rowsText(host).slice(0, 80)));
    R('sesion_viva', true);
    reportPhase('sesion_viva');

    /* 4) Unicode 11 medido por CPR: el emoji debe ocupar 2 celdas. */
    emitPty(ptyId, { kind: 'data', data: '\\x1b[2J\\x1b[1;1H' });
    const wB = state.writes.length;
    emitPty(ptyId, { kind: 'data', data: '👍\\x1b[6n' });
    let cpr = '';
    await waitForEvent(
      writeListeners,
      () => {
        cpr = state.writes.slice(wB).map(w => w.data).join('');
        return /\\[\\d+;\\d+R/.test(cpr);
      },
      'CPR tras emoji',
      4000,
      () => termDiag() + ' writesFrom=' + wB + ' cpr=' + JSON.stringify(cpr),
    );
    R('unicode11_cpr', /\\[1;3R/.test(cpr), 'CPR=' + JSON.stringify(cpr));
    reportPhase('cpr_ok');

    /* 5) Kitty Graphics por el cableado real (emitPty → kitty.feed → respuestas al PTY). */
    async function kittyProbe(bytes: string, esperaMs = 250): Promise<string> {
      const before = state.writes.length;
      emitPty(ptyId, { kind: 'data', data: bytes });
      await wait(esperaMs);
      return state.writes.slice(before).map(w => w.data).join('');
    }
    let resp = await kittyProbe('\\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\\x1b\\\\');
    R('kitty_q0_ok', resp === '\\x1b_Gi=31;OK\\x1b\\\\', 'resp=' + JSON.stringify(resp));
    resp = await kittyProbe('\\x1b_Gi=34,s=1,v=1,a=q,t=d,f=24,q=1;AAAA\\x1b\\\\');
    R('kitty_q1_suprimido', resp === '', 'resp=' + JSON.stringify(resp));
    resp = await kittyProbe('\\x1b_Gi=35,s=1,v=1,a=q,t=d,f=99,q=2;AAAA\\x1b\\\\');
    R('kitty_q2_suprimido', resp === '', 'resp=' + JSON.stringify(resp));
    resp = await kittyProbe('\\x1b_Gi=36,s=1,v=1,a=q,t=d,f=99;AAAA\\x1b\\\\');
    R('kitty_error', resp === '\\x1b_Gi=36;EINVAL:f\\x1b\\\\', 'resp=' + JSON.stringify(resp));

    const antesPartido = state.writes.length;
    emitPty(ptyId, { kind: 'data', data: '\\x1b_Gi=37,s=1,v=1,a=q,t=d,f=2' });
    emitPty(ptyId, { kind: 'data', data: '4;AAAA\\x1b\\\\' });
    await wait(250);
    R('kitty_apc_partido', state.writes.slice(antesPartido).map(w => w.data).join('') === '\\x1b_Gi=37;OK\\x1b\\\\', 'APC entre lecturas');

    const antesAjeno = state.writes.length;
    emitPty(ptyId, { kind: 'data', data: '\\x1b_@otro\\x1b\\\\AJENO-VIVO\\r\\n' });
    await wait(300);
    R('kitty_apc_ajeno', state.writes.slice(antesAjeno).map(w => w.data).join('') === '' && rowsText(host).includes('AJENO-VIVO'), 'APC ajeno sin respuesta y texto visible');

    emitPty(ptyId, { kind: 'data', data: '\\x1b[2J\\x1b[1;1H' });
    resp = await kittyProbe('\\x1b_Gf=32,s=8,v=8,i=33,a=T;' + rgbaMagenta(8, 8) + '\\x1b\\\\');
    R('kitty_rgba_ok', resp === '\\x1b_Gi=33;OK\\x1b\\\\', 'resp=' + JSON.stringify(resp));
    await wait(150);
    const pxRgba = cuentaColor(host, '.fil-kitty-layer', esMagenta);
    R('kitty_rgba_pinta', pxRgba > 0, 'pixeles=' + pxRgba);
    const stK = T.state('/p/gpu', '', 'g1');
    R('kitty_rgba_estado', stK.kitty.stored === 1 && stK.kitty.painted === 1, JSON.stringify(stK.kitty));

    resp = await kittyProbe('\\x1b_Gf=24,s=8,v=8,i=34,a=T;' + rgbMagenta(8, 8) + '\\x1b\\\\');
    R('kitty_rgb_ok', resp === '\\x1b_Gi=34;OK\\x1b\\\\', 'resp=' + JSON.stringify(resp));

    const CH = rgbMagenta(4, 4);
    const antesChunk = state.writes.length;
    emitPty(ptyId, { kind: 'data', data: '\\x1b_Gi=40,f=24,s=4,v=4,a=T,m=1;' + CH.slice(0, 32) + '\\x1b\\\\' });
    await wait(150);
    R('kitty_chunk_pendiente', state.writes.slice(antesChunk).map(w => w.data).join('') === '', 'con m=1 no responde');
    R('kitty_chunk_envuelo', T.state('/p/gpu', '', 'g1').kitty.pending === true, 'transmisión en vuelo');
    emitPty(ptyId, { kind: 'data', data: '\\x1b_Gi=40,m=0;' + CH.slice(32) + '\\x1b\\\\' });
    await wait(250);
    R('kitty_chunk_ok', state.writes.slice(antesChunk).map(w => w.data).join('') === '\\x1b_Gi=40;OK\\x1b\\\\', 'm=0 finaliza y responde');

    const pngCv = document.createElement('canvas');
    pngCv.width = 4; pngCv.height = 4;
    const pngCtx = pngCv.getContext('2d')!;
    pngCtx.fillStyle = '#ff00ff';
    pngCtx.fillRect(0, 0, 4, 4);
    const pngB64 = pngCv.toDataURL('image/png').split(',')[1];
    resp = await kittyProbe('\\x1b_Ga=T,f=100,i=41;' + pngB64 + '\\x1b\\\\');
    R('kitty_png_ok', resp === '\\x1b_Gi=41;OK\\x1b\\\\', 'resp=' + JSON.stringify(resp));
    await wait(600);
    const stPng = T.state('/p/gpu', '', 'g1');
    R('kitty_png_pinta', stPng.kitty.painted === 4 && cuentaColor(host, '.fil-kitty-layer', esMagenta) > 0, 'painted=' + stPng.kitty.painted + ' dropped=' + stPng.kitty.dropped);

    resp = await kittyProbe('\\x1b_Ga=d,d=a\\x1b\\\\');
    R('kitty_delete', resp === '' && !host.querySelector('.fil-kitty-layer'), 'borrado sin respuesta y capa vaciada');
    const stD = T.state('/p/gpu', '', 'g1');
    R('kitty_delete_estado', stD.kitty.stored === 0 && stD.kitty.painted === 0, JSON.stringify(stD.kitty));

    /* 6) Sixel real: DA1 anuncia «;4;», XTSMGRAPHICS responde y pinta píxeles. */
    reportPhase('kitty_ok');
    async function esperaRespuesta(bytes: string, re: RegExp, ms = 3000): Promise<string> {
      const before = state.writes.length;
      emitPty(ptyId, { kind: 'data', data: bytes });
      let joined = '';
      try {
        await waitForEvent(
          writeListeners,
          () => {
            joined = state.writes.slice(before).map(w => w.data).join('');
            return re.test(joined);
          },
          'respuesta ' + re.source,
          ms,
        );
      } catch {
        joined = state.writes.slice(before).map(w => w.data).join('');
      }
      return joined;
    }
    emitPty(ptyId, { kind: 'data', data: '\\x1b[2J\\x1b[1;1H' });
    const da1 = await esperaRespuesta('\\x1b[c', /c$/);
    R('da1_sixel', da1.includes('\\x1b[?62;4;9;22c'), 'DA1=' + JSON.stringify(da1));
    const xtsm = await esperaRespuesta('\\x1b[?2;1;0S', /S$/);
    R('xtsmgraphics', /^\\x1b\\[\\?2;0;\\d+;\\d+S$/.test(xtsm), 'XTSM=' + JSON.stringify(xtsm));
    const t18 = await esperaRespuesta('\\x1b[18t', /t$/);
    R('csi_18t', /^\\x1b\\[8;\\d+;\\d+t$/.test(t18), '18t=' + JSON.stringify(t18));
    emitPty(ptyId, { kind: 'data', data: '\\x1bPq"1;1;8;8#0;2;100;0;100#0!8~-!8~\\x1b\\\\' });
    let sixelPx = 0;
    const tSixel = Date.now();
    while (Date.now() - tSixel < 6000) {
      sixelPx = cuentaColor(host, '.xterm-image-layer', esMagenta);
      if (sixelPx > 0) break;
      await wait(300);
    }
    R('sixel_pinta', sixelPx > 0, 'pixeles sixel=' + sixelPx);

    /* 7) True color 24 bits por celda (con cualquiera de los renderers). */
    emitPty(ptyId, { kind: 'data', data: '\\x1b[2J\\x1b[1;1H' });
    emitPty(ptyId, { kind: 'data', data: '\\x1b[48;2;255;0;255m    \\x1b[0m 24bits\\r\\n' });
    await wait(250);
    R('truecolor_rows', rowsText(host).includes('24bits'), 'filas visibles');

    /* 8) SearchAddon expuesto por __filTerm.search. */
    emitPty(ptyId, { kind: 'data', data: 'la aguja esta aqui\\r\\n' });
    await waitUntil(() => rowsText(host).includes('aguja'), 'texto base para búsqueda', 4000);
    const ctl = T.search('/p/gpu', '', 'g1');
    assert(ctl, 'controles de búsqueda disponibles');
    R('search_next', ctl.findNext('aguja') === true, '');
    R('search_missing', ctl.findNext('inexistente-xyz') === false, '');
    ctl.clearDecorations();
    R('search_clear', true, '');

    /* 9) Dispose: sin fugas de DOM ni de estado. */
    T.retain('/p/gpu', '', []);
    await wait(250);
    R('dispose_dom', !host.querySelector('.xterm-screen') && !host.querySelector('.fil-kitty-layer'), 'DOM del terminal retirado');
    R('dispose_estado', T.state('/p/gpu', '', 'g1') === null && T.search('/p/gpu', '', 'g1') === null, 'estado y controles retirados');
    R('dispose_pty', state.closes.includes(ptyId), 'PTY cerrado');

    const fallos = resultados.filter(r => !r.ok);
    if (fallos.length) {
      await (window as any).__brainReport('FAIL: ' + fallos.map(r => r.nombre + ' (' + r.detalle + ')').join(' | '));
    } else {
      reportPhase('resumen', resultados.length + ' criterios en verde');
      await (window as any).__brainReport('PASS');
    }
  } catch (err: any) {
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)) + ' || resultados=' + JSON.stringify(resultados));
  }
})();
`;

test(
  'RF-16 / DEC-01 / CA-04 / CA-05: WebGL real con caída limpia, Sixel (DA1 «;4;» + píxeles), Kitty (q=0/1/2, RGBA/RGB/PNG, chunked, APC partido/ajeno, delete), Unicode 11 (CPR) y Search en Chromium headless',
  { skip: !hasChromium(), timeout: 90_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_GPU_TSX,
      title: 'Terminal GPU/Kitty/Sixel RF-16',
      rootHtml: ROOT_HTML,
      reportTimeoutMs: 45_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
    assert.deepEqual(result.httpErrors, [], formatMountDiagnostics(result));
  },
);
