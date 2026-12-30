import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// UX-38 / UX-43 / CA-05: monta el Composer.tsx real con createApp + RealBackend + appActions
// sobre un IPC Tauri controlado en Chromium headless. Verifica:
// 1. Orden visual == payload (texto + imagen + archivo intercalados en cursor por pegar/soltar/clip).
// 2. Sugerencias @ (archivos, Brain, Spec) y / (comandos slash reales y herramientas), flechas, Escape,
//    Enter/Tab y protección de sel() cuando items() se encoge reactivamente.
// 3. Enter envía; Shift+Enter inserta salto de línea y el textarea crece hasta 200 px.
// 4. Resiliencia sin pérdida: fallo de envío conserva texto + adjuntos; remove() sincroniza borrador y
//    revoca URLs blob:; A->B->A conserva borradores/adjuntos; carreras con readFiles() y send() en vuelo.
// 5. Cola en streaming: texto encola (editar/reordenar/cancelar); adjuntos en streaming avisan y no se pierden.
const HARNESS_TSX = `
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const PROJ = '/p/alfa';
const session = (id: number, title: string, engine = 'claude') => ({
  id, project: PROJ, engine, name: title, title, providerSession: 'prov-' + id, effort: null,
  worktree: null, branch: null, base: null, baseCommit: null, integrated: null, task: null,
  handoffFrom: null, paused: null, parentSession: null, status: null,
});

const ipc = {
  sends: [] as { id: number; text: string; effort: string | null; attachments: any[]; blocks: any[] | null; engine: string }[],
  interrupts: [] as number[],
  failNextSend: false,
  deferNextSend: false,
  deferredSend: null as Deferred<{ fail?: boolean }> | null,
  workspaceFiles: [
    { name: 'Composer.tsx', path: PROJ + '/src/Composer.tsx', dir: false },
    { name: 'README.md', path: PROJ + '/README.md', dir: false },
    { name: 'docs', path: PROJ + '/docs', dir: true },
  ],
  brainEntries: [
    { id: 7, project: PROJ, title: 'Arquitectura Composer', body: 'Bloques ordenados', kind: 'decision', tags: [], createdAt: 1, updatedAt: 1 },
  ],
  requirements: [
    { id: 'UX-38', title: 'Composer plano multimodal', status: 'active' },
  ],
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'get_workspace':
        return {
          hostId: 'h',
          root: '/p',
          groups: [],
          projects: [{ projectId: 'alfa', name: 'Alfa', path: PROJ, groupId: null, archived: false }],
        };
      case 'session_list':
        return [session(1, 'Sesión A'), session(2, 'Sesión B')];
      case 'list_dir':
        return JSON.parse(JSON.stringify(ipc.workspaceFiles));
      case 'brain_search':
        return JSON.parse(JSON.stringify(ipc.brainEntries));
      case 'engineering_snapshot':
        return { requirements: JSON.parse(JSON.stringify(ipc.requirements)), decisions: [] };
      case 'git_status':
        return { branch: 'main', dirty: false, ahead: 0, behind: 0, files: [] };
      case 'task_flow':
      case 'tasks_flow':
        return { tasks: [], plans: [], runs: {} };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'session_get_permission_mode':
        return 'ask';
      case 'session_send': {
        if (ipc.deferNextSend) {
          ipc.deferNextSend = false;
          ipc.deferredSend = defer<{ fail?: boolean }>();
          const decision = await ipc.deferredSend.promise;
          ipc.deferredSend = null;
          if (decision.fail) throw new Error('Fallo de red simulado (en vuelo)');
        } else if (ipc.failNextSend) {
          ipc.failNextSend = false;
          throw new Error('Fallo de envío simulado');
        }
        ipc.sends.push({
          id: args.id,
          text: args.text,
          effort: args.effort ?? null,
          attachments: args.attachments ?? [],
          blocks: args.blocks ?? null,
          engine: args.expectedEngine,
        });
        return null;
      }
      case 'session_interrupt':
        ipc.interrupts.push(args.id);
        return null;
      case 'recent_sessions':
      case 'home_summary':
      case 'home_activity':
      case 'git_log':
      case 'services_list':
      case 'local_services_list':
      case 'jev_decisions_list':
      case 'context_manifests_list':
      case 'design_list':
      case 'inbox_list':
      case 'brain_inferences':
      case 'brain_memory_links':
      case 'brain_links':
      case 'coolify_links_list':
      case 'session_history':
      case 'provider_health':
        return [];
      default:
        return null;
    }
  },
};

function ok(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}
const wait = (ms = 25) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(20);
  }
  throw new Error('Timeout: ' + msg);
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

// PNG 1x1 válido en bytes
const PNG_BYTES = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),
  (c) => c.charCodeAt(0),
);
const makePng = (name: string) => new File([PNG_BYTES], name, { type: 'image/png' });
const makeTxt = (name: string, body: string) => new File([body], name, { type: 'text/plain' });

function dispatchKey(el: HTMLElement, key: string, opts: KeyboardEventInit = {}) {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts });
  el.dispatchEvent(ev);
  return ev;
}

function setTextarea(ta: HTMLTextAreaElement, value: string, caret?: number) {
  ta.focus();
  ta.value = value;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  const pos = caret ?? value.length;
  ta.setSelectionRange(pos, pos);
}

function pasteFiles(ta: HTMLTextAreaElement, files: File[]) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  const ev = new Event('paste', { bubbles: true, cancelable: true }) as any;
  Object.defineProperty(ev, 'clipboardData', { value: dt });
  ta.dispatchEvent(ev);
}

function dropFiles(composer: HTMLElement, files: File[]) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  const ev = new Event('drop', { bubbles: true, cancelable: true }) as any;
  Object.defineProperty(ev, 'dataTransfer', { value: dt });
  composer.dispatchEvent(ev);
}

function pickFiles(input: HTMLInputElement, files: File[]) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

(async () => {
  try {
    reportPhase('entry_started');
    localStorage.clear();
    document.documentElement.classList.add('calm');
    const [
      { render },
      { appState, appActions },
      { RealBackend },
      { createApp },
      { Composer },
      { kept },
    ] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/ui/Composer.tsx'),
      import('/src/next3/data/inserts.ts'),
    ]);

    await appActions.loadWorkspace();
    const app = createApp(new RealBackend());
    await app.boot();
    app.openSession('1');
    await waitUntil(() => app.sessionId() === '1' && appState.workspaceFiles.length === 3, 'boot y contexto cargados');
    reportPhase('boot_done');

    const root = document.getElementById('root')!;
    const unmount = render(() => <Composer app={app} />, root);
    await wait(30);

    const composerEl = () => root.querySelector('.composer') as HTMLElement;
    const area = (i: number) => root.querySelector('#composer-' + i) as HTMLTextAreaElement | null;
    const filesRendered = () => [...root.querySelectorAll('.file .file-name')].map((n) => n.textContent?.trim());
    const fileInput = () => root.querySelector('#composer-files') as HTMLInputElement;
    const suggestLabels = () => [...root.querySelectorAll('.suggest li span')].map((n) => n.textContent?.trim());

    // =========================================================================
    // 1. Orden visual == payload: texto + imagen (pegar en cursor) + archivo (soltar en cursor)
    //    + envío con MessageBlock[] en orden exacto text -> file -> text -> file -> text.
    // =========================================================================
    const ta0 = area(0)!;
    ok(ta0, 'textarea #composer-0 montado');
    setTextarea(ta0, 'mira esto y compara', 9); // "mira esto| y compara"
    pasteFiles(ta0, [makePng('captura.png')]);
    await waitUntil(() => filesRendered().length === 1, 'imagen pegada renderizada');
    ok(filesRendered()[0] === 'captura.png', 'miniatura de imagen pegada presente');
    ok(root.querySelector('.file.img img')?.getAttribute('src')?.startsWith('data:image/png'), 'preview real data:image/png');
    ok(area(0)?.value === 'mira esto', 'texto antes del cursor intacto (' + area(0)?.value + ')');
    ok(area(2)?.value === ' y compara', 'texto después del cursor intacto (' + area(2)?.value + ')');

    // Ahora colocamos el cursor en el segundo bloque de texto (" y compara") y soltamos un archivo en medio
    const ta2 = area(2)!;
    ta2.focus();
    ta2.setSelectionRange(10, 10);
    setTextarea(ta2, ' y compara con fin', 14); // " y compara con| fin"
    dropFiles(composerEl(), [makeTxt('notas.md', '# Notas')]);
    await waitUntil(() => filesRendered().length === 2, 'archivo soltado renderizado');
    ok(filesRendered().join(',') === 'captura.png,notas.md', 'orden visual exacto: captura.png, notas.md');

    // Enviar con Enter
    const sendCountBefore = ipc.sends.length;
    dispatchKey(area(4)!, 'Enter');
    await waitUntil(() => ipc.sends.length === sendCountBefore + 1, 'session_send ejecutado');
    const lastSend = ipc.sends[ipc.sends.length - 1];
    ok(lastSend.id === 1, 'enviado a sesión 1');
    ok(Array.isArray(lastSend.blocks), 'blocks enviados como MessageBlock[]');
    ok(
      lastSend.blocks!.map((b: any) => b.kind).join('>') === 'text>file>text>file>text',
      'orden de bloques exacto text>file>text>file>text (fue ' + lastSend.blocks!.map((b: any) => b.kind).join('>') + ')',
    );
    ok(lastSend.blocks![1].name === 'captura.png' && lastSend.blocks![3].name === 'notas.md', 'nombres de adjuntos en orden exacto');
    ok(lastSend.blocks![0].text.includes('mira esto') && lastSend.blocks![2].text.includes('y compara con') && lastSend.blocks![4].text.includes('fin'), 'textos intercalados preservados');
    // Terminar stream para seguir probando en estado reposo
    appActions.finishStream('1', false);
    await wait(25);
    reportPhase('case1_order_ok');

    // =========================================================================
    // 2. Sugerencias @ (archivos, Brain, Spec) y / (comandos slash reales y herramientas):
    //    flechas, Escape, Enter/Tab y recorte reactivo de items() sin desbordamiento.
    // =========================================================================
    setTextarea(area(0)!, 'revisa @');
    await waitUntil(() => suggestLabels().length >= 5, 'sugerencias @ abiertas');
    const atList = suggestLabels();
    ok(atList.includes('Composer.tsx'), '@ lista archivos del workspace');
    ok(atList.includes('Arquitectura Composer'), '@ lista entradas de Brain');
    ok(atList.includes('Composer plano multimodal'), '@ lista requisitos Spec');

    // Navegar con flechas hasta el índice 4 (Spec) y verificar aria-selected
    dispatchKey(area(0)!, 'ArrowDown');
    dispatchKey(area(0)!, 'ArrowDown');
    dispatchKey(area(0)!, 'ArrowDown');
    dispatchKey(area(0)!, 'ArrowDown');
    await wait(15);
    const selectedBeforeShrink = [...root.querySelectorAll('.suggest li')].findIndex((li) => li.getAttribute('aria-selected') === 'true');
    ok(selectedBeforeShrink === 4, 'ArrowDown movió selección a índice 4 (fue ' + selectedBeforeShrink + ')');

    // Encoger items() reactivamente (recarga real del contexto del proyecto) mientras sel() == 4
    // y pulsar Enter: NO debe lanzar TypeError por acceso fuera de rango.
    const savedFiles = [...ipc.workspaceFiles];
    const savedBrain = [...ipc.brainEntries];
    ipc.workspaceFiles = [{ name: 'unico.ts', path: PROJ + '/unico.ts', dir: false }];
    ipc.brainEntries = [];
    await appActions.selectProject(PROJ);
    await waitUntil(() => suggestLabels().length === 2, 'lista @ encogida reactivamente a 2 elementos');
    dispatchKey(area(0)!, 'Enter');
    await wait(20);
    ok(area(0)!.value.includes('@REQ-UX-38') || area(0)!.value.includes('@unico.ts'), 'Enter con sel() acotado insertó referencia válida sin crash (' + area(0)!.value + ')');

    // Restaurar archivos/brain y probar Escape + /
    ipc.workspaceFiles = savedFiles;
    ipc.brainEntries = savedBrain;
    await appActions.selectProject(PROJ);
    await waitUntil(() => appState.workspaceFiles.length === 3, 'contexto restaurado');
    setTextarea(area(0)!, '@Com');
    await waitUntil(() => suggestLabels().length >= 1, 'sugerencias @Com abiertas');
    dispatchKey(area(0)!, 'Escape');
    await wait(15);
    ok(suggestLabels().length === 0, 'Escape cierra sugerencias @');

    // Comandos / reales: /focus (alterna Focus real sin re-inyectar /focus en el textarea)
    ok(app.focus() === false, 'focus inicial apagado');
    setTextarea(area(0)!, '/foc');
    await waitUntil(() => suggestLabels().includes('focus'), '/foc sugiere comando real focus');
    dispatchKey(area(0)!, 'Tab');
    await wait(30);
    ok(app.focus() === true, '/focus ejecutado con Tab activó modo Focus real');
    ok(area(0)!.value.trim() === '', 'tras ejecutar /focus el compositor queda limpio (fue "' + area(0)!.value + '")');
    app.setFocus(false);

    // /revisar inserta prompt real
    setTextarea(area(0)!, '/rev');
    await waitUntil(() => suggestLabels().includes('revisar'), '/rev sugiere comando real revisar');
    dispatchKey(area(0)!, 'Enter');
    await wait(30);
    ok(area(0)!.value.includes('Revisa los cambios pendientes'), '/revisar insertó el prompt real');

    // /brain abre herramienta real
    setTextarea(area(0)!, '/bra');
    await waitUntil(() => suggestLabels().includes('brain'), '/bra sugiere herramienta real brain');
    dispatchKey(area(0)!, 'Enter');
    await waitUntil(() => app.tool() === 'brain', '/brain abrió herramienta brain real');
    ok(area(0)!.value.trim() === '', 'tras abrir herramienta /brain el compositor queda limpio');
    reportPhase('case2_suggest_ok');

    // =========================================================================
    // 3. Shift+Enter no envía, permite salto de línea y hace crecer el textarea hasta 200 px.
    // =========================================================================
    setTextarea(area(0)!, 'primera línea');
    const sendsBeforeShift = ipc.sends.length;
    const shiftEv = dispatchKey(area(0)!, 'Enter', { shiftKey: true });
    ok(!shiftEv.defaultPrevented, 'Shift+Enter no cancela el salto de línea');
    ok(ipc.sends.length === sendsBeforeShift, 'Shift+Enter no envía el mensaje');
    const h1 = parseInt(area(0)!.style.height || '0', 10);
    setTextarea(area(0)!, 'primera línea\\nsegunda línea\\ntercera línea');
    const h3 = parseInt(area(0)!.style.height || '0', 10);
    ok(h3 > h1, 'textarea crece con saltos de línea (' + h1 + ' -> ' + h3 + ')');
    setTextarea(area(0)!, Array.from({ length: 30 }, (_, n) => 'línea ' + n).join('\\n'));
    const hMax = parseInt(area(0)!.style.height || '0', 10);
    ok(hMax === 200, 'crecimiento del textarea acotado a 200 px (fue ' + hMax + ')');
    setTextarea(area(0)!, '');

    // Con Detener activo no se envía nada y el borrador se conserva.
    appActions.noteHalted(true);
    setTextarea(area(0)!, 'no debe salir');
    dispatchKey(area(0)!, 'Enter');
    await wait(80);
    ok(ipc.sends.length === sendsBeforeShift, 'con Detener activo no se envía nada');
    ok(area(0)!.value === 'no debe salir', 'el borrador bloqueado se conserva');
    appActions.noteHalted(false);
    setTextarea(area(0)!, '');
    reportPhase('case3_multiline_ok');

    // =========================================================================
    // 4a. Resiliencia: fallo de envío conserva texto + adjuntos; remove() sincroniza borrador
    //     y revoca URLs blob:.
    // =========================================================================
    setTextarea(area(0)!, 'antes');
    pickFiles(fileInput(), [makePng('error-test.png')]);
    await waitUntil(() => filesRendered().includes('error-test.png'), 'adjunto por clip cargado');
    setTextarea(area(2)!, 'después');
    ipc.failNextSend = true;
    dispatchKey(area(2)!, 'Enter');
    await wait(50);
    ok(filesRendered().join(',') === 'error-test.png', 'tras fallo de envío el adjunto sigue presente');
    ok(area(0)?.value === 'antes' && area(2)?.value === 'después', 'tras fallo de envío los textos intercalados siguen intactos');

    // Al eliminar el último adjunto con remove(), appState.drafts['1'] debe sincronizarse (sin tokens [Imagen 1] obsoletos)
    const removeBtn = root.querySelector('.file-x') as HTMLButtonElement;
    ok(removeBtn, 'botón quitar adjunto presente');
    removeBtn.click();
    await wait(25);
    ok(filesRendered().length === 0, 'adjunto eliminado');
    ok(
      appState.drafts['1'] === 'antes después',
      'remove() del último adjunto sincroniza appState.drafts (fue "' + appState.drafts['1'] + '")',
    );

    // Verificar revocación de blob: URLs en remove() y al desmontar (modo demo usa createObjectURL)
    const revoked: string[] = [];
    const origCreateObj = URL.createObjectURL.bind(URL);
    const origRevokeObj = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (obj: any) => 'blob:test-' + Math.random().toString(36).slice(2);
    URL.revokeObjectURL = (url: string) => { revoked.push(url); };
    try {
      const demoRoot = document.createElement('div');
      document.body.appendChild(demoRoot);
      const fakeDemoApp: any = {
        real: false,
        w: { agents: [] },
        streams: {},
        tool: () => null,
        openTool: () => {},
        project: () => undefined,
        msgs: {},
        sessionId: () => 'demo-1',
        session: () => ({ id: 'demo-1', agent: 'Claude', state: 'idle' }),
        send: () => {},
        toast: () => {},
      };
      const unmountDemo = render(() => <Composer app={fakeDemoApp} />, demoRoot);
      await wait(20);
      const demoInput = demoRoot.querySelector('#composer-files') as HTMLInputElement;
      pickFiles(demoInput, [makePng('b1.png'), makePng('b2.png')]);
      await waitUntil(() => demoRoot.querySelectorAll('.file').length === 2, '2 blobs creados en demo');
      const src1 = demoRoot.querySelectorAll('.file img')[0].getAttribute('src')!;
      const src2 = demoRoot.querySelectorAll('.file img')[1].getAttribute('src')!;
      ok(src1.startsWith('blob:') && src2.startsWith('blob:'), 'previews blob: creados');
      (demoRoot.querySelectorAll('.file-x')[0] as HTMLButtonElement).click();
      await wait(15);
      ok(revoked.includes(src1), 'remove() revoca la blob: URL del adjunto retirado');
      unmountDemo();
      await wait(15);
      ok(revoked.includes(src2), 'desmontar Composer revoca las blob: URLs restantes');
      demoRoot.remove();
    } finally {
      URL.createObjectURL = origCreateObj;
      URL.revokeObjectURL = origRevokeObj;
    }
    reportPhase('case4a_resilience_remove_ok');

    // =========================================================================
    // 4b. Cambio de sesión A -> B -> A conserva borradores y adjuntos por sesión.
    // =========================================================================
    setTextarea(area(0)!, 'borrador A');
    pickFiles(fileInput(), [makePng('adjunto-a.png')]);
    await waitUntil(() => filesRendered().includes('adjunto-a.png'), 'adjunto A cargado');
    app.openSession('2');
    await waitUntil(() => app.sessionId() === '2' && filesRendered().length === 0, 'cambio a sesión B');
    setTextarea(area(0)!, 'borrador B');
    await wait(20);
    app.openSession('1');
    await waitUntil(() => app.sessionId() === '1' && filesRendered().includes('adjunto-a.png'), 'vuelta a sesión A con adjunto');
    ok(area(0)?.value === 'borrador A', 'texto de A conservado tras A->B->A');
    app.openSession('2');
    await waitUntil(() => app.sessionId() === '2', 'vuelta a sesión B');
    ok(area(0)?.value === 'borrador B', 'texto de B conservado tras A->B->A->B');
    // Limpiar sesión A para pruebas de carrera
    app.openSession('1');
    await waitUntil(() => app.sessionId() === '1', 'de vuelta en A');
    (root.querySelector('.file-x') as HTMLButtonElement).click();
    await wait(15);
    setTextarea(area(0)!, '');
    reportPhase('case4b_switch_aba_ok');

    // =========================================================================
    // 4c. Carrera asíncrona en insertFiles(): cambiar A -> B mientras readFiles() está en vuelo
    //     NO corrompe B y NO pierde el adjunto de A.
    // =========================================================================
    setTextarea(area(0)!, 'inicio fin', 6); // "inicio| fin"
    const gateRead = defer<void>();
    const OrigFR = window.FileReader;
    class GatedFileReader extends OrigFR {
      readAsDataURL(blob: Blob) {
        const prevOnload = this.onload;
        this.onload = (ev) => {
          void gateRead.promise.then(() => prevOnload?.call(this, ev));
        };
        super.readAsDataURL(blob);
      }
    }
    (window as any).FileReader = GatedFileReader;
    try {
      pickFiles(fileInput(), [makePng('en-vuelo.png')]);
      await wait(20);
      // Cambiar a sesión B ANTES de que termine readFiles()
      app.openSession('2');
      await waitUntil(() => app.sessionId() === '2', 'cambiado a B con readFiles en vuelo');
      ok(area(0)?.value === 'borrador B', 'B muestra su borrador');
      // Resolver readFiles() estando en B
      gateRead.resolve();
      await wait(50);
      ok(filesRendered().length === 0, 'B NO recibe el adjunto en vuelo de A');
      ok(area(0)?.value === 'borrador B', 'borrador de B intacto tras resolver readFiles de A');
      // Volver a A: el adjunto de A debe haberse conservado en su posición
      app.openSession('1');
      await waitUntil(() => app.sessionId() === '1', 'vuelta a A tras readFiles en vuelo');
      ok(filesRendered().join(',') === 'en-vuelo.png', 'adjunto en vuelo de A conservado (fue "' + filesRendered().join(',') + '")');
      ok(area(0)?.value === 'inicio' && area(2)?.value === ' fin', 'posición del cursor en A conservada');
    } finally {
      (window as any).FileReader = OrigFR;
    }
    reportPhase('case4c_race_readfiles_ok');

    // =========================================================================
    // 4d. Carrera asíncrona en submit() con ok === true:
    //     enviar en A, cambiar a B antes de resolver -> kept.delete(A), B NO pierde su borrador/adjunto.
    // =========================================================================
    // Poner también un adjunto en B para comprobar que adoptDraft() NO lo pisa
    app.openSession('2');
    await waitUntil(() => app.sessionId() === '2', 'abrir B');
    pickFiles(fileInput(), [makePng('precioso-b.png')]);
    await waitUntil(() => filesRendered().includes('precioso-b.png'), 'adjunto en B listo');

    app.openSession('1');
    await waitUntil(() => app.sessionId() === '1' && filesRendered().includes('en-vuelo.png'), 'abrir A con adjunto');
    ipc.deferNextSend = true;
    dispatchKey(area(2)!, 'Enter');
    await waitUntil(() => !!ipc.deferredSend, 'session_send de A en vuelo');
    // Cambiar a B mientras send() de A está en vuelo
    app.openSession('2');
    await waitUntil(() => app.sessionId() === '2' && filesRendered().includes('precioso-b.png'), 'en B mientras A envía');
    // Resolver send() de A con éxito
    ipc.deferredSend!.resolve({ fail: false });
    await wait(50);
    ok(filesRendered().includes('precioso-b.png'), 'submit ok en A NO borra el adjunto de B');
    ok(area(0)?.value === 'borrador B', 'submit ok en A NO pisa el texto de B');
    ok(!kept.has('1'), 'kept.delete(1) ejecutado tras éxito en A');
    appActions.finishStream('1', false);

    // =========================================================================
    // 4e. Carrera asíncrona en submit() con ok === false:
    //     enviar en A (texto + adjunto), cambiar a B, falla el envío -> B intacto, A conserva todo en kept.
    // =========================================================================
    app.openSession('1');
    await waitUntil(() => app.sessionId() === '1', 'abrir A limpio');
    ok(filesRendered().length === 0 && area(0)?.value === '', 'A quedó limpio tras envío exitoso');
    setTextarea(area(0)!, 'reintento A');
    pickFiles(fileInput(), [makePng('fallo-vuelo.png')]);
    await waitUntil(() => filesRendered().includes('fallo-vuelo.png'), 'adjunto de reintento en A');
    ipc.deferNextSend = true;
    dispatchKey(area(2)!, 'Enter');
    await waitUntil(() => !!ipc.deferredSend, 'segundo session_send de A en vuelo');
    // Cambiar a B mientras el envío falla
    app.openSession('2');
    await waitUntil(() => app.sessionId() === '2' && filesRendered().includes('precioso-b.png'), 'en B durante envío fallido de A');
    ipc.deferredSend!.resolve({ fail: true });
    await wait(50);
    ok(filesRendered().includes('precioso-b.png'), 'fallo de envío en A NO altera B');
    ok(kept.has('1'), 'fallo de envío en A conserva saved en kept.get("1")');
    // Volver a A: texto y adjunto siguen ahí sin pérdida
    app.openSession('1');
    await waitUntil(() => app.sessionId() === '1', 'vuelta a A tras fallo en vuelo');
    ok(filesRendered().join(',') === 'fallo-vuelo.png', 'adjunto de A conservado tras fallo en vuelo');
    ok(area(0)?.value === 'reintento A', 'texto de A conservado tras fallo en vuelo');
    reportPhase('case4de_race_submit_ok');

    // =========================================================================
    // 5. Cola en streaming:
    //    - adjuntos durante streaming avisan y preservan el adjunto sin perderlo
    //    - texto durante streaming entra a la cola editable (editar, reordenar, cancelar)
    // =========================================================================
    appActions.startStream('1');
    await wait(20);
    const toastsBefore = appState.toasts.length;
    dispatchKey(area(2)!, 'Enter');
    await wait(30);
    ok(filesRendered().join(',') === 'fallo-vuelo.png', 'adjunto en streaming preservado sin pérdida');
    ok(
      appState.toasts.slice(toastsBefore).some((t) => t.message.includes('adjuntos')),
      'intentar enviar adjuntos en streaming muestra aviso explícito',
    );

    // Quitar el adjunto y encolar dos mensajes de texto
    (root.querySelector('.file-x') as HTMLButtonElement).click();
    await wait(15);
    setTextarea(area(0)!, 'primero en cola');
    dispatchKey(area(0)!, 'Enter');
    await wait(25);
    setTextarea(area(0)!, 'segundo en cola');
    dispatchKey(area(0)!, 'Enter');
    await waitUntil(() => root.querySelectorAll('.queue li').length === 2, '2 mensajes en cola');
    const queueTexts = () => [...root.querySelectorAll('.queue .q-t')].map((n) => n.textContent?.trim());
    ok(queueTexts().join('|') === 'primero en cola|segundo en cola', 'orden inicial de la cola correcto');

    // Reordenar: subir el segundo
    const upBtn = root.querySelectorAll('.queue li')[1].querySelector('button[title="Subir"]') as HTMLButtonElement;
    upBtn.click();
    await wait(20);
    ok(queueTexts().join('|') === 'segundo en cola|primero en cola', 'reordenar cola funciona');

    // Editar el primero
    const editBtn = root.querySelectorAll('.queue li')[0].querySelector('button[title="Editar"]') as HTMLButtonElement;
    editBtn.click();
    await wait(20);
    const editInput = root.querySelector('.queue input.q-t') as HTMLInputElement;
    ok(editInput, 'input de edición en cola montado');
    editInput.value = 'segundo editado';
    dispatchKey(editInput, 'Enter');
    await wait(20);
    ok(queueTexts().join('|') === 'segundo editado|primero en cola', 'editar mensaje en cola funciona');

    // Cancelar el segundo
    const cancelBtn = root.querySelectorAll('.queue li')[1].querySelector('button[title="Quitar de la cola"]') as HTMLButtonElement;
    cancelBtn.click();
    await wait(20);
    ok(queueTexts().join('|') === 'segundo editado', 'cancelar mensaje en cola funciona');

    appActions.finishStream('1', false);
    unmount();
    reportPhase('all_cases_passed');
    await (window as any).__brainReport('PASS');
  } catch (err) {
    await (window as any).__brainReport('FAIL: ' + (err instanceof Error ? (err.stack || err.message) : String(err)));
  }
})();
`;

test('UX-38: montaje real de Composer.tsx en Chromium con createApp + RealBackend + appActions', { skip: !hasChromium() }, async () => {
  const result = await runBrainMountHarness({
    title: 'Composer UX-38 Mount Test',
    rootHtml: '<style>textarea{font:14px/20px sans-serif;line-height:20px;box-sizing:border-box;width:400px;padding:0;border:0;}</style><div id="root" style="width:900px;height:600px;position:relative"></div>',
    entrySource: HARNESS_TSX,
    reportTimeoutMs: 15_000,
  });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});
