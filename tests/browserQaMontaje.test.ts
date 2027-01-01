import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const HARNESS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';
// Monta createQa + QaPanel + QaGlove + QaConsole + QaDom reales con IPC Tauri controlado.
// Instala el stub de Tauri antes de cargar el grafo de módulos.

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const ipcState = {
  nextSessionId: 100,
  nextRunNum: 0,
  sessions: new Map<number, any>(),
  openCalls: [] as any[],
  controlCalls: [] as { id: number; action: string }[],
  startCalls: [] as any[],
  stopCalls: [] as string[],
  finishCalls: [] as string[],
  finishDeferred: null as Deferred<any> | null,
  grantCalls: [] as any[],
  publicCalls: [] as any[],
  revokeCalls: [] as any[],
  commandCalls: [] as any[],
  deferStart: false,
  startDeferred: null as Deferred<any> | null,
  deferGrant: false,
  grantDeferred: null as Deferred<any> | null,
  deferCommand: false,
  commandDeferred: null as Deferred<any> | null,
  nextCapturePayload: {
    sha256: 'abc123def4567890abcdef1234567890abcdef1234567890abcdef1234567890',
    bytes: 24576,
  },
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'qa_session_open': {
        ipcState.openCalls.push(args);
        const previous = [...ipcState.sessions.values()].find(s =>
          s.project === args.project && s.workspaceId === args.workspaceId && s.pageKey === args.pageKey &&
          s.allowlist[0] === args.allowlist[0]);
        if (previous) return { ...previous };
        const id = ++ipcState.nextSessionId;
        const s = {
          id,
          project: args.project,
          workspaceId: args.workspaceId,
          pageKey: args.pageKey,
          leaseHolder: 'agent',
          leaseGeneration: 1,
          status: 'running',
          allowlist: args.allowlist,
          updatedAt: Date.now(),
        };
        ipcState.sessions.set(id, s);
        return { ...s };
      }
      case 'qa_session_control': {
        ipcState.controlCalls.push({ id: args.id, action: args.action });
        const prev = ipcState.sessions.get(args.id) ?? {
          id: args.id,
          project: '/tmp/unknown',
          workspaceId: 'filigranas',
          pageKey: '/',
          leaseHolder: 'none',
          leaseGeneration: 1,
          status: 'stopped',
          allowlist: ['http://127.0.0.1:4173'],
          updatedAt: Date.now(),
        };
        const status =
          args.action === 'stop' ? 'stopped'
            : args.action === 'pause' ? 'paused'
              : args.action === 'take_control' ? 'user_control'
                : 'running';
        const next = { ...prev, status, leaseGeneration: prev.leaseGeneration + 1, leaseHolder: args.action === 'take_control' ? 'user' : args.action === 'stop' ? 'none' : 'agent' };
        ipcState.sessions.set(args.id, next);
        return { ...next };
      }
      case 'browser_qa_start': {
        ipcState.startCalls.push(args);
        const runId = 'run-' + (++ipcState.nextRunNum);
        const payload = { runId, headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31', sequence: 0 };
        if (ipcState.deferStart) {
          ipcState.deferStart = false;
          ipcState.startDeferred = defer<any>();
          return await ipcState.startDeferred.promise;
        }
        return payload;
      }
      case 'browser_qa_stop': {
        ipcState.stopCalls.push(args.runId);
        return null;
      }
      case 'browser_qa_finish': {
        ipcState.finishCalls.push(args.runId);
        if (ipcState.finishDeferred) return await ipcState.finishDeferred.promise;
        return { status: 'evidencia registrada', runId: args.runId };
      }
      case 'qa_public_origin_grant':
        ipcState.publicCalls.push(args);
        return Math.floor(Date.now() / 1000) + 300;
      case 'qa_grant_revoke':
        ipcState.revokeCalls.push(args);
        return true;
      case 'automation_status':
        return { globalPaused: false, halted: false, roots: [], revocations: [] };
      case 'qa_mutation_grant': {
        ipcState.grantCalls.push(args);
        const grant = {
          token: 'qamut-tok-' + ipcState.grantCalls.length,
          sessionId: args.sessionId,
          leaseGeneration: ipcState.sessions.get(args.sessionId)?.leaseGeneration,
          origin: args.targetUrl,
          actorId: args.actorId,
          actionKind: args.actionKind,
          targetSelector: args.targetSelector,
          paramsHash: 'hash-' + ipcState.grantCalls.length,
          actionSummary: args.actionSummary,
          expiresAt: Math.floor(Date.now() / 1000) + 120,
        };
        if (ipcState.deferGrant) {
          ipcState.deferGrant = false;
          ipcState.grantDeferred = defer<any>();
          return await ipcState.grantDeferred.promise;
        }
        return grant;
      }
      case 'browser_qa_command': {
        ipcState.commandCalls.push(args);
        if (ipcState.deferCommand) {
          ipcState.deferCommand = false;
          ipcState.commandDeferred = defer<any>();
          return await ipcState.commandDeferred.promise;
        }
        const kind = args.action?.kind;
        if (kind === 'navigate') {
          return {
            runId: args.runId,
            headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
            sequence: args.sequence,
            result: { status: 'ok', observation: { url: args.action.url } },
          };
        }
        if (kind === 'inspect') {
          return {
            runId: args.runId,
            headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
            sequence: args.sequence,
            result: { status: 'ok', observation: { x: 220, y: 140, selector: args.action.selector } },
          };
        }
        if (kind === 'logs') {
          return {
            runId: args.runId,
            headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
            sequence: args.sequence,
            result: { status: 'ok', observation: { logs: [{ kind: 'console', level: 'warning' }] } },
          };
        }
        if (kind === 'dom') {
          return {
            runId: args.runId,
            headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
            sequence: args.sequence,
            result: { status: 'ok', observation: { nodes: [{ role: 'button', name: 'Reservar' }] } },
          };
        }
        if (kind === 'capture') {
          return {
            runId: args.runId,
            headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
            sequence: args.sequence,
            result: {
              status: 'ok',
              observation: {
                artifact: 'evidencia.png',
                sha256: ipcState.nextCapturePayload.sha256,
                bytes: ipcState.nextCapturePayload.bytes,
              },
            },
          };
        }
        if (kind === 'click' || kind === 'fill') {
          return {
            runId: args.runId,
            headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
            sequence: args.sequence,
            result: { status: 'mutated', observation: { x: 310, y: 205 } },
          };
        }
        return {
          runId: args.runId,
          headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
          sequence: args.sequence,
          result: { status: 'ok', observation: {} },
        };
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
      case 'brain_search':
      case 'brain_inferences':
      case 'brain_links':
      case 'brain_memory_links':
        return [];
      default:
        return null;
    }
  },
};

const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const waitUntil = createWaitUntil({ timeoutMs: 4000, intervalMs: 15 });
function assertOk(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}
function findButton(scope: ParentNode, text: string): HTMLButtonElement {
  const btn = [...scope.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === text);
  if (!btn) throw new Error('No se encontró botón: ' + text);
  return btn as HTMLButtonElement;
}
function setInputValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

(async () => {
  try {
    reportPhase('entry_loaded');
    const [{ createSignal }, { render }, { appActions }, { QA_VIEWPORT, QaConsole, QaDom, QaGlove, QaPanel, createQa }] = await Promise.all([
      import('solid-js'),
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/views/BrowserQa.tsx'),
    ]);
    const toasts: any[] = [];
    const fakeApp = { toast: (t: any) => toasts.push(t) } as any;
    const PROJECT_A = '/repos/proyecto-alpha';
    const PROJECT_B = '/repos/proyecto-beta';
    const FULL_URL = 'http://127.0.0.1:4173/rutas/detalle?tab=qa&id=7';
    const URL_B = 'http://127.0.0.1:4174/panel?vista=b';

    await appActions.selectProject(PROJECT_A);
    const [targetUrl, setTargetUrl] = createSignal(FULL_URL);
    let qaRef!: ReturnType<typeof createQa>;

    const root = document.getElementById('root')!;
    render(() => {
      const qa = createQa(fakeApp, targetUrl);
      qaRef = qa;
      return (
        <div class="qa-test-shell">
          <div class="qa-stage" style={{ position: 'relative', width: QA_VIEWPORT.w + 'px', height: '240px' }}>
            <QaGlove qa={qa} scale={() => 0.5} />
          </div>
          <QaPanel qa={qa} />
          <div id="qa-console-wrap"><QaConsole qa={qa} /></div>
          <div id="qa-dom-wrap"><QaDom qa={qa} /></div>
        </div>
      );
    }, root);

    reportPhase('mounted');

    // === 1. URL completa con ruta y query preservada ===
    findButton(root, 'Probar').click();
    await waitUntil(() => qaRef.run()?.runId === 'run-1' && qaRef.steps().some(s => s.kind === 'navigate' && s.status === 'ok'), 'inicio run-1 y navigate completo');

    assertOk(ipcState.openCalls.length === 1, 'qa_session_open llamado una vez');
    assertOk(ipcState.openCalls[0].allowlist.length === 1 && ipcState.openCalls[0].allowlist[0] === 'http://127.0.0.1:4173', 'allowlist recibe solo el origen');
    assertOk(ipcState.openCalls[0].pageKey === '/rutas/detalle?tab=qa&id=7', 'pageKey conserva ruta y query');
    assertOk(ipcState.commandCalls[0].action.kind === 'navigate' && ipcState.commandCalls[0].action.url === FULL_URL, 'navigate conserva URL completa con ruta y query');
    assertOk(qaRef.run()!.url === FULL_URL, 'run.url conserva URL completa');

    const evidenceEl = root.querySelector('.qa-evidence')!;
    const evidenceText = evidenceEl.getAttribute('data-n') ?? '';
    assertOk(evidenceText.includes(FULL_URL), 'panel QA muestra URL completa');
    assertOk(evidenceEl.getAttribute('data-run-id') === 'run-1', 'panel QA muestra el runId');
    assertOk(evidenceText.includes('navegador aparte'), 'panel QA conserva distinción vista previa vs runtime');
    reportPhase('case1_full_url_ok');

    // === 2. Inspección, consola, DOM, captura y evidencia vinculadas al mismo runId ===
    const selectEl = root.querySelector('.qa-cmd select') as HTMLSelectElement;
    setInputValue(selectEl, 'inspect');
    await wait(10);
    const destInput = root.querySelector('.qa-cmd input[aria-label="Destino"]') as HTMLInputElement;
    setInputValue(destInput, '#cta-reservar');
    ipcState.deferCommand = true;
    findButton(root, 'Ejecutar').click();
    await waitUntil(() => !!ipcState.commandDeferred, 'inspect en curso sin coordenadas');
    assertOk(!root.querySelector('.qa-glove'), 'el guante sigue oculto antes de observar coordenadas');
    const inspect = ipcState.commandCalls.at(-1);
    ipcState.commandDeferred!.resolve({
      runId: inspect.runId, headSha: qaRef.run()!.headSha, sequence: inspect.sequence,
      result: { status: 'ok', observation: { x: 220, y: 140, selector: inspect.action.selector } },
    });
    await waitUntil(() => qaRef.steps().some(s => s.kind === 'inspect' && s.status === 'ok'), 'inspect completado');
    assertOk(!!root.querySelector('.qa-glove'), 'QaGlove visible tras inspect con coordenadas');

    findButton(root, 'Leer la consola').click();
    await waitUntil(() => (document.getElementById('qa-console-wrap')?.textContent ?? '').includes('console.warning'), 'QaConsole muestra logs del runtime');

    findButton(root, 'Leer los elementos').click();
    await waitUntil(() => (document.getElementById('qa-dom-wrap')?.textContent ?? '').includes('buttonReservar'), 'QaDom muestra nodos del runtime');

    findButton(root, 'Captura').click();
    await waitUntil(() => qaRef.capture()?.runId === 'run-1', 'captura registrada en run-1');
    const cap = qaRef.capture()!;
    assertOk(cap.runId === 'run-1', 'capture.runId coincide con run-1');
    assertOk(cap.sha === ipcState.nextCapturePayload.sha256, 'capture.sha exacto');
    assertOk(cap.bytes === 24576, 'capture.bytes exacto');
    assertOk(cap.seq === 5, 'capture.seq exacto (5)');
    const evidenceAfterCap = root.querySelector('.qa-evidence')!.getAttribute('data-n') ?? '';
    assertOk(evidenceAfterCap.includes('abc123def456') && evidenceAfterCap.includes('24 KB') && evidenceAfterCap.includes('paso 5'), 'evidencia en DOM refleja SHA, KB y seq exactos');
    reportPhase('case2_evidence_ok');

    // === 3. Mutación bloqueada hasta aprobación expresa (H4) y cancelación sin efecto ===
    const blockedDirect = await qaRef.exec({ kind: 'click', selector: '#btn-pagar' }, false);
    assertOk(blockedDirect === false, 'exec mutante sin approved devuelve false');
    assertOk(ipcState.grantCalls.length === 0, 'sin aprobación no llama qa_mutation_grant');

    setInputValue(selectEl, 'click');
    await wait(10);
    const clickInput = root.querySelector('.qa-cmd input[aria-label="Destino"]') as HTMLInputElement;
    setInputValue(clickInput, '#btn-pagar');
    findButton(root, 'Ejecutar').click();
    await waitUntil(() => !!root.querySelector('.ht-per'), 'confirmación H4 visible');
    assertOk(root.querySelector('.ht-per')?.getAttribute('data-pending-run-id') === 'run-1', 'pending vinculado a run-1');
    assertOk(ipcState.grantCalls.length === 0, 'antes de aprobar no se emite qa_mutation_grant');

    // Cancelar sin efecto
    findButton(root.querySelector('.ht-per')!, 'Cancelar').click();
    await waitUntil(() => !root.querySelector('.ht-per'), 'confirmación cancelada');
    assertOk(ipcState.grantCalls.length === 0, 'cancelar no llama qa_mutation_grant');
    assertOk(!ipcState.commandCalls.some(c => c.action?.kind === 'click'), 'cancelar no ejecuta click');

    // Aprobar expresamente
    findButton(root, 'Ejecutar').click();
    await waitUntil(() => !!root.querySelector('.ht-per'), 'confirmación H4 visible de nuevo');
    findButton(root.querySelector('.ht-per')!, 'Autorizar').click();
    await waitUntil(() => ipcState.commandCalls.some(c => c.action?.kind === 'click' && c.approvalToken === 'qamut-tok-1'), 'click ejecutado con approvalToken');
    assertOk(ipcState.grantCalls.length === 1, 'qa_mutation_grant emitido una vez');
    assertOk(ipcState.grantCalls[0].targetUrl === 'http://127.0.0.1:4173', 'grantMutation preserva targetUrl de allowlist (H4)');
    assertOk(ipcState.grantCalls[0].targetSelector === '#btn-pagar', 'grantMutation liga targetSelector');
    reportPhase('case3_mutation_h4_ok');

    // === 4. Confirmación pendiente invalidada al detener run o cambiar proyecto ===
    setInputValue(clickInput, '#btn-pendiente-stop');
    findButton(root, 'Ejecutar').click();
    await waitUntil(() => !!root.querySelector('.ht-per'), 'pending visible antes de stop');
    findButton(root, 'Detener').click();
    await waitUntil(() => qaRef.run() === null && !root.querySelector('.ht-per'), 'stop limpia run y pending');
    assertOk(ipcState.stopCalls.includes('run-1'), 'stop detiene run-1');

    // Nuevo run-2 no hereda confirmación pendiente de run-1
    findButton(root, 'Probar').click();
    await waitUntil(() => qaRef.run()?.runId === 'run-2' && qaRef.steps().some(s => s.kind === 'navigate' && s.status === 'ok'), 'run-2 iniciado');
    assertOk(!root.querySelector('.ht-per'), 'run-2 no hereda confirmación pendiente de run-1');
    assertOk(qaRef.capture() === null, 'run-2 inicia sin captura heredada de run-1');

    // Confirmación pendiente en run-2 invalidada al cambiar proyecto A -> B
    const selectEl2 = root.querySelector('.qa-cmd select') as HTMLSelectElement;
    setInputValue(selectEl2, 'click');
    await wait(10);
    const clickInput2 = root.querySelector('.qa-cmd input[aria-label="Destino"]') as HTMLInputElement;
    setInputValue(clickInput2, '#btn-pendiente-proj');
    findButton(root, 'Ejecutar').click();
    await waitUntil(() => !!root.querySelector('.ht-per'), 'pending visible en run-2');
    await appActions.selectProject(PROJECT_B);
    await waitUntil(() => !root.querySelector('.ht-per'), 'cambio de proyecto invalida pending');
    await appActions.selectProject(PROJECT_A);
    await wait(30);
    assertOk(!root.querySelector('.ht-per'), 'pending invalidado no reaparece al volver a A');
    reportPhase('case4_pending_invalidated_ok');

    // === 5a. Carrera tardía de exec() tras stop(): no resucita run ni mezcla capturas/logs/pasos ===
    ipcState.commandDeferred = null;
    ipcState.deferCommand = true;
    const lateExecPromise = qaRef.exec({ kind: 'capture', includeCursor: true });
    await waitUntil(() => !!ipcState.commandDeferred, 'capture diferido en run-2');
    const lateStopDef = ipcState.commandDeferred!;
    findButton(root, 'Detener').click();
    await waitUntil(() => qaRef.run() === null, 'run-2 detenido');
    const stepsAfterStop = qaRef.steps().map(s => ({ ...s }));
    const logsCountAfterStop = qaRef.logs().length;
    const domCountAfterStop = qaRef.dom().length;

    lateStopDef.resolve({
      runId: 'run-2',
      headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
      sequence: 2,
      result: {
        status: 'ok',
        observation: {
          x: 400,
          y: 300,
          artifact: 'stale.png',
          sha256: 'deadbeef00000000000000000000000000000000000000000000000000000000',
          bytes: 99999,
          logs: [{ kind: 'console', level: 'error' }],
          nodes: [{ role: 'alert', name: 'STALE' }],
        },
      },
    });
    const lateStopRes = await lateExecPromise;
    await wait(30);
    assertOk(lateStopRes === false, 'exec tardío tras stop devuelve false');
    assertOk(qaRef.run() === null, 'exec tardío tras stop NO resucita run');
    assertOk(qaRef.capture() === null, 'exec tardío tras stop NO escribe capture');
    assertOk(qaRef.logs().length === logsCountAfterStop, 'exec tardío tras stop NO mezcla logs');
    assertOk(qaRef.dom().length === domCountAfterStop, 'exec tardío tras stop NO mezcla dom');
    assertOk(qaRef.cursor().state === 'hidden', 'exec tardío tras stop NO reactiva cursor');
    assertOk(qaRef.steps().length === stepsAfterStop.length && qaRef.steps().every((s, i) => s.status === stepsAfterStop[i].status), 'exec tardío tras stop NO altera steps');
    reportPhase('case5a_late_exec_after_stop_ok');

    // === 5b. Carrera tardía de grantMutation y browser_qa_command tras cambio de proyecto A -> B ===
    findButton(root, 'Probar').click();
    await waitUntil(() => qaRef.run()?.runId === 'run-3' && qaRef.steps().some(s => s.kind === 'navigate' && s.status === 'ok'), 'run-3 iniciado en A');

    // 5b-i: grantMutation diferido + cambio A -> B
    ipcState.grantDeferred = null;
    ipcState.deferGrant = true;
    const commandsBeforeLateGrant = ipcState.commandCalls.length;
    const lateGrantPromise = qaRef.exec({ kind: 'click', selector: '#late-grant' }, true);
    await waitUntil(() => !!ipcState.grantDeferred, 'grantMutation diferido en run-3');
    const grantDef = ipcState.grantDeferred!;
    await appActions.selectProject(PROJECT_B);
    await wait(20);
    grantDef.resolve({
      token: 'qamut-stale-grant',
      sessionId: qaRef.session()!.id,
      leaseGeneration: 1,
      origin: 'http://127.0.0.1:4173',
      actorId: 'user:filigranas',
      actionKind: 'click',
      targetSelector: '#late-grant',
      paramsHash: 'h',
      actionSummary: 'click #late-grant',
      expiresAt: Date.now() + 60_000,
    });
    const lateGrantRes = await lateGrantPromise;
    assertOk(lateGrantRes === false, 'grantMutation tardío tras A->B devuelve false');
    assertOk(ipcState.commandCalls.length === commandsBeforeLateGrant, 'grantMutation tardío tras A->B NO ejecuta browser_qa_command');

    // 5b-ii: browser_qa_command diferido en A, luego cambio A -> B y nuevo run-4 en B
    await appActions.selectProject(PROJECT_A);
    await wait(15);
    ipcState.commandDeferred = null;
    ipcState.deferCommand = true;
    const lateCmdA = qaRef.exec({ kind: 'capture', includeCursor: true });
    await waitUntil(() => !!ipcState.commandDeferred, 'capture diferido en run-3 (A)');
    const cmdADef = ipcState.commandDeferred!;

    await appActions.selectProject(PROJECT_B);
    setTargetUrl(URL_B);
    await wait(15);
    await qaRef.open();
    await waitUntil(() => qaRef.run()?.runId === 'run-4' && qaRef.run()?.project === PROJECT_B, 'run-4 activo en B');

    cmdADef.resolve({
      runId: 'run-3',
      headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
      sequence: 2,
      result: {
        status: 'ok',
        observation: {
          artifact: 'stale-a.png',
          sha256: '1111111111111111111111111111111111111111111111111111111111111111',
          bytes: 88888,
          logs: [{ kind: 'exception' }],
          nodes: [{ role: 'dialog', name: 'A-LEAK' }],
        },
      },
    });
    assertOk((await lateCmdA) === false, 'respuesta tardía de run-3 tras A->B devuelve false');
    await wait(25);
    assertOk(qaRef.run()?.runId === 'run-4' && qaRef.run()?.project === PROJECT_B && qaRef.run()?.url === URL_B, 'run-4 de B intacto');
    assertOk(qaRef.capture() === null, 'captura tardía de A no contamina B');
    assertOk(qaRef.logs().length === 0, 'logs tardíos de A no contaminan B');
    assertOk(qaRef.dom().length === 0, 'dom tardío de A no contamina B');
    reportPhase('case5b_late_exec_project_switch_ok');

    // === 5c. Carrera tardía de exec() tras finish(): no resucita run ni escribe captura ===
    ipcState.commandDeferred = null;
    ipcState.deferCommand = true;
    const lateFinishExec = qaRef.exec({ kind: 'capture', includeCursor: true });
    await waitUntil(() => !!ipcState.commandDeferred, 'capture diferido antes de finish() en run-4');
    const finishCmdDef = ipcState.commandDeferred!;
    findButton(root, 'Finalizar y guardar evidencia').click();
    await waitUntil(() => qaRef.run() === null && ipcState.finishCalls.includes('run-4'), 'run-4 finalizado');
    finishCmdDef.resolve({
      runId: 'run-4',
      headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31',
      sequence: 2,
      result: {
        status: 'ok',
        observation: {
          artifact: 'stale-finish.png',
          sha256: '2222222222222222222222222222222222222222222222222222222222222222',
          bytes: 77777,
          logs: [{ kind: 'console', level: 'error' }],
          nodes: [{ role: 'alert', name: 'STALE-FINISH' }],
        },
      },
    });
    assertOk((await lateFinishExec) === false, 'exec tardío tras finish devuelve false');
    await wait(20);
    assertOk(qaRef.run() === null, 'exec tardío tras finish NO resucita run');
    assertOk(qaRef.capture() === null, 'exec tardío tras finish NO escribe captura');
    reportPhase('case5c_late_exec_after_finish_ok');

    // === 6. Carrera de open() con cambio de proyecto A -> B (y A -> B -> A) en vuelo ===
    await qaRef.control('stop');
    await waitUntil(() => qaRef.run() === null, 'sin run activo');
    await appActions.selectProject(PROJECT_A);
    setTargetUrl(FULL_URL);
    await wait(15);

    ipcState.startDeferred = null;
    ipcState.deferStart = true;
    const cmdsBeforeOrphan = ipcState.commandCalls.length;
    const openOrphanA = qaRef.open();
    await waitUntil(() => !!ipcState.startDeferred && qaRef.busy() === true, 'open() en vuelo en A');
    const orphanStartDef = ipcState.startDeferred!;

    // Usuario cambia a proyecto B mientras open() de A espera browser_qa_start
    await appActions.selectProject(PROJECT_B);
    await waitUntil(() => qaRef.busy() === false, 'busy liberado al cambiar a B');

    orphanStartDef.resolve({ runId: 'run-orphan-A', headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31', sequence: 0 });
    await openOrphanA;
    await wait(25);
    assertOk(ipcState.stopCalls.includes('run-orphan-A'), 'open() huérfano A->B detiene run-orphan-A con browserQa.stop');
    assertOk(qaRef.run() === null, 'open() huérfano A->B no escribe run en B');
    assertOk(qaRef.session()?.project !== PROJECT_A, 'open() huérfano A->B no escribe session de A en B');
    assertOk(ipcState.commandCalls.length === cmdsBeforeOrphan, 'open() huérfano A->B no envía navigate');

    // A -> B -> A durante open() en vuelo (CA-02)
    await appActions.selectProject(PROJECT_A);
    await wait(15);
    ipcState.startDeferred = null;
    ipcState.deferStart = true;
    const openOrphanABA = qaRef.open();
    await waitUntil(() => !!ipcState.startDeferred, 'open() en vuelo para A->B->A');
    const abaDef = ipcState.startDeferred!;
    await appActions.selectProject(PROJECT_B);
    await wait(10);
    await appActions.selectProject(PROJECT_A);
    await wait(10);
    abaDef.resolve({ runId: 'run-orphan-aba', headSha: '832adfd81b007d5d506e4c94aa8751f04eab7b31', sequence: 0 });
    await openOrphanABA;
    await wait(25);
    assertOk(ipcState.stopCalls.includes('run-orphan-aba'), 'open() huérfano A->B->A detiene run-orphan-aba');
    assertOk(qaRef.run() === null, 'open() huérfano A->B->A no instala run obsoleto');
    reportPhase('case6_open_race_ok');

    // === 7. El permiso de Control llega al Browser QA y se usa una sola vez ===
    const { controlActions, liveQaGrants } = await import('/src/app/control/controlStore.ts');
    const { qaMutationCommand } = await import('/src/app/control/controlLogic.ts');
    await qaRef.open();
    const local = qaRef.session();
    assertOk(local?.project === PROJECT_A && qaRef.run(), 'sesión local disponible');
    controlActions.open('qa', PROJECT_A);
    const order = qaMutationCommand('fill', '#control-field', 'texto exacto')!;
    assertOk(await controlActions.grantQaMutation(order, 'comprobar formulario'), 'Control emite el permiso');
    const controlGrant = ipcState.grantCalls.at(-1);
    const grantCount = ipcState.grantCalls.length;
    const token = liveQaGrants(Date.now())[0]?.mutation?.token;
    assertOk(controlGrant.sessionId === local.id, 'usa la sesión publicada, sin número manual');
    assertOk(controlGrant.actorId === 'user:filigranas' && controlGrant.paramsJson === JSON.stringify(order), 'actor y orden exactos');
    assertOk(await qaRef.exec({ ...order, value: 'otro valor' } as any) === false, 'el permiso no vale para otro valor');
    assertOk(await qaRef.exec(order), 'la orden exacta usa el permiso');
    assertOk(ipcState.commandCalls.at(-1).approvalToken === token && ipcState.grantCalls.length === grantCount, 'usa el token de Control sin emitir otro');
    assertOk(await qaRef.exec(order) === false, 'el permiso consumido no se reutiliza');

    await controlActions.grantQaMutation(order, 'retirar antes de ejecutar');
    await controlActions.grantQaMutation({ kind: 'click', selector: '#another' }, 'conservar el otro permiso');
    const remove = liveQaGrants(Date.now()).find(grant => grant.mutation?.actionKind === 'fill')!;
    await controlActions.revokeQaGrant(remove);
    assertOk(liveQaGrants(Date.now()).length === 1, 'se conserva el otro permiso vivo');
    assertOk(ipcState.revokeCalls.at(-1).token === remove.mutation?.token, 'retirada individual ligada al token');
    assertOk(await qaRef.exec(order) === false, 'el permiso retirado no llega al runtime');

    // === 8. El contexto HTTPS se publica antes de arrancar Chromium y solo abre ese origen ===
    await qaRef.control('stop');
    setTargetUrl('https://example.com:443/demo');
    const starts = ipcState.startCalls.length;
    await qaRef.open();
    const publicSession = qaRef.session();
    assertOk(ipcState.startCalls.length === starts && publicSession?.allowlist[0] === 'https://example.com', 'espera autorización del origen HTTPS');
    assertOk(await controlActions.grantQaPublicOrigin(), 'Control autoriza el origen de la sesión');
    assertOk(ipcState.publicCalls.at(-1).sessionId === publicSession.id, 'autorización ligada al lease publicado');
    await qaRef.open();
    assertOk(ipcState.startCalls.length === starts + 1 && qaRef.run()?.url === 'https://example.com/demo', 'arranca con autorización vigente');
    reportPhase('case8_control_qa_ok');

    // Cambiar de proyecto no deja vivo el lease de la finalización en curso.
    const finishingId = qaRef.session()!.id;
    const finishStops = () => ipcState.controlCalls.filter(call => call.id === finishingId && call.action === 'stop').length;
    const stopsBeforeFinish = finishStops();
    ipcState.finishDeferred = defer<any>();
    const finishing = qaRef.finish();
    assertOk(qaRef.busy(), 'bloquea un nuevo inicio mientras finaliza');
    await appActions.selectProject(PROJECT_B);
    setTargetUrl(URL_B);
    const startCount = ipcState.startCalls.length;
    await qaRef.open();
    assertOk(qaRef.busy() && ipcState.startCalls.length === startCount, 'el cambio de proyecto no adelanta el inicio de otra sesión');
    ipcState.finishDeferred.resolve({ status: 'evidencia registrada' });
    await finishing;
    assertOk(!qaRef.busy() && finishStops() === stopsBeforeFinish + 1, 'se libera el lease de la sesión original');
    assertOk(ipcState.sessions.get(finishingId).status === 'stopped', 'la sesión original queda detenida en el núcleo');
    await qaRef.open();
    assertOk(qaRef.session()?.id !== finishingId && qaRef.run()?.project === PROJECT_B, 'la sesión nueva puede arrancar al terminar');

    await sendReport('PASS');
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('cases_failed', err?.message || String(err));
    await sendReport(msg);
  }
})();
`;

test('BrowserQa.tsx montado en Chromium real: URL completa, evidencias, H4 y carreras open/exec/pending',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      title: 'Browser QA Mount Harness',
      entrySource: HARNESS_TSX,
      reportTimeoutMs: 15_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
