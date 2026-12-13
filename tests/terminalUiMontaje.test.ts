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
          }];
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
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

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

    const [{ installTerminals }, { appActions }] = await Promise.all([
      import('/src/next3/ui/terminals.ts'),
      import('/src/app/store.ts'),
    ]);
    await appActions.loadWorkspace();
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
    const ptyA = state.opens[0];
    assert(ptyA.project === '/p/alfa' && ptyA.session === 7, 'A debe abrir con session=7 (worktree)');
    assert(T.cwd('/p/alfa', '7') === '/wt/alfa-7', 'cwd de A debe ser su worktree');

    emitPty(ptyA.id, { kind: 'data', data: 'ALFA_WT_OK\\r\\n' });
    await waitUntil(() => readRowsText(hostA).includes('ALFA_WT_OK'), 'buffer de A debe renderizar ALFA_WT_OK');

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
  'RF-16 / FE-02 / UX-34 / CA-10: montaje real de xterm 6.0.0 en Chromium headless (A->B->A, tema reactivo, resize, inflight, exit)',
  { skip: !hasChromium(), timeout: 30_000 },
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
