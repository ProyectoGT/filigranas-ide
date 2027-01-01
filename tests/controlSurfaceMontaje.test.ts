import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// Monta <ControlSurface /> real con controlActions, control.css y control-tokens.css
// sobre un IPC Tauri controlado (RF-24, CA-08, RF-29, UX-43 · token H4).
const HARNESS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';
import '/src/next3/pulido.css';
// Sin import estáticos: el grafo de módulos se carga dinámicamente dentro de la IIFE,
// tras instalar el IPC controlado, para que Page.loadEventFired dispare enseguida.
let render: any;
let ControlSurface: any;
let controlActions: any;
let controlState: any;
let APPROVAL_TTL_MS: number;

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const PROJECT_A = '/tmp/control-a';
const PROJECT_B = '/tmp/control-b';
const SHA = '832adfd81b007d5d506e4c94aa8751f04eab7b31';

const caps = [
  { id: 'coolify', health: { state: 'ready', detail: 'ok' }, operations: [{ id: 'coolify.deploy_staging', effect: 'mutation', needsApproval: true }], jevGate: null, jevEnabled: false },
  { id: 'cloudflare', health: { state: 'ready', detail: 'ok' }, operations: [{ id: 'cloudflare.dns_upsert', effect: 'mutation', needsApproval: true }], jevGate: null, jevEnabled: false },
];

function actionA(over: Record<string, unknown> = {}) {
  return {
    id: 11, rootId: 'encargo:7', encargoId: 7, operation: 'coolify.deploy_staging', kind: 'staging_deploy',
    provider: 'coolify', targetKey: 'filigranas-staging', headSha: SHA,
    intentJson: JSON.stringify({ service: 'filigranas-web', environment: 'staging' }),
    status: 'reserved', observed: null, needsApproval: true, createdAt: 1, updatedAt: 1, ...over,
  };
}
function actionB(over: Record<string, unknown> = {}) {
  return {
    id: 20, rootId: 'encargo:9', encargoId: 9, operation: 'coolify.deploy_staging', kind: 'staging_deploy',
    provider: 'coolify', targetKey: 'proyecto-b-staging', headSha: SHA,
    intentJson: JSON.stringify({ service: 'proyecto-b-web', environment: 'staging' }),
    status: 'reserved', observed: null, needsApproval: true, createdAt: 1, updatedAt: 1, ...over,
  };
}
const encargo = (id: number, text: string) => ({
  id, taskId: null, role: 'implementer', recipe: 'entrega_integrada', status: 'dispatched', admissionStatus: 'admitted',
  admissionReason: '', riskProfile: 'standard', isolationMode: 'worktree', userInstruction: text, baseSha: null, createdAt: 1,
});
const journey = (label: string, actionId: number) => [
  { step: label, operation: 'coolify.deploy_staging', actionId, status: 'reserved', headSha: SHA, observed: null, needsApproval: true, enabled: true },
];

const ipc = {
  paused: false,
  actions: { [PROJECT_A]: [actionA()], [PROJECT_B]: [actionB()] } as Record<string, any[]>,
  encargos: { [PROJECT_A]: [encargo(7, 'Encargo A')], [PROJECT_B]: [encargo(9, 'Encargo B')] } as Record<string, any[]>,
  journeys: { [PROJECT_A]: journey('deploy-A', 11), [PROJECT_B]: journey('deploy-B', 20) } as Record<string, any[]>,
  reviewSeq: 0,
  reviewCalls: [] as any[],
  approveCalls: [] as any[],
  cancelCalls: [] as string[],
  pauseCalls: [] as boolean[],
  killCalls: 0,
  halted: false,
  keepPausedOnResume: false,
  sessionResumes: [] as number[],
  resumeRejectId: null as number | null,
  budgetCalls: [] as any[],
  policy: {
    project: PROJECT_A, workspaceKey: 'default', maxBudgetCents: 320,
    allowOrdinaryChanges: false, allowTests: true, requireApprovalForCritical: true,
    requireApprovalForScope: false, requireApprovalForDelivery: true, paused: true, revokedAt: null,
  },
  haltCalls: [] as boolean[],
  approveError: null as string | null,
  statusError: null as string | null,
  killMode: 'unconfirmed' as 'unconfirmed' | 'confirmed' | 'transport',
  holds: new Map<string, Deferred<any>>(),
  held: new Map<string, Deferred<any>>(),
};

function armHold(key: string) {
  ipc.holds.set(key, defer<any>());
}

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    const key = cmd + ':' + (args.project ?? '');
    const hold = ipc.holds.get(key);
    if (hold) {
      ipc.holds.delete(key);
      ipc.held.set(key, hold);
      return await hold.promise; // la respuesta tardía la decide el test
    }
    switch (cmd) {
      case 'automation_status':
        if (ipc.statusError) throw ipc.statusError;
        return { globalPaused: ipc.paused, halted: ipc.halted, revocations: [], roots: [] };
      case 'integrations_status':
        return caps;
      case 'h3_runtime_supervision_snapshot':
        return { budget: { spentCents: 320, maxBudgetCents: ipc.policy.maxBudgetCents }, sandbox: { available: false } };
      case 'jev_orquestacion_estado':
        return { modo: 'on', t1: false, t1_congelado: false, exploracion_autorizada: false };
      case 'engineering_get_autonomy_policy':
        ipc.budgetCalls.push([cmd, args]);
        return ipc.policy;
      case 'engineering_save_autonomy_policy':
        ipc.budgetCalls.push([cmd, args.input]);
        ipc.policy = { ...ipc.policy, ...args.input };
        return ipc.policy;
      case 'h3_admit_encargo':
        ipc.budgetCalls.push([cmd, args.retry]);
        if (ipc.policy.paused) return { admitted: false, status: 'blocked_killswitch', reason: 'Política en pausa' };
        ipc.encargos[args.retry.project][0].admissionStatus = 'admitted';
        return { admitted: true, status: 'admitted' };
      case 'session_resume':
        ipc.sessionResumes.push(args.id);
        if (ipc.resumeRejectId === args.id) throw "La tarea ya no admite envíos";
        return null;
      case 'session_list':
        return [];
      case 'integrations_actions':
        return ipc.actions[args.project] ?? [];
      case 'h3_encargos_list':
        return ipc.encargos[args.project] ?? [];
      case 'integrations_journey':
        return ipc.journeys[args.project] ?? [];
      case 'integrations_review': {
        ipc.reviewCalls.push(args);
        const id = 'rev-' + ++ipc.reviewSeq;
        return { id, message: 'Revisión ligada', code: 'K7Q2' };
      }
      case 'integrations_approve': {
        ipc.approveCalls.push(args);
        if (ipc.approveError) throw ipc.approveError;
        const list = ipc.actions[args.project];
        const idx = list.findIndex((a) => a.id === args.actionId);
        list[idx] = { ...list[idx], status: 'running', observed: 'deploy-real-123', updatedAt: 2 };
        const { encargoId, operation, needsApproval, ...action } = list[idx];
        return action;
      }
      case 'cancel_review':
        ipc.cancelCalls.push(args.id);
        return null;
      case 'work_halt': {
        ipc.haltCalls.push(args.halted);
        if (ipc.killMode === 'transport') throw 'IPC disconnected: connection refused';
        const confirmed = ipc.killMode === 'confirmed';
        ipc.halted = args.halted;
        ipc.paused = args.halted ? true : ipc.keepPausedOnResume;
        return {
          halted: args.halted, automationsPaused: ipc.paused,
          runs: args.halted ? [
            { run: 9, sessionId: 4, project: PROJECT_A, error: confirmed ? null : 'el proveedor aún no ha confirmado la parada' },
            ...(confirmed ? [{ run: 10, sessionId: 5, project: PROJECT_B, error: null }] : []),
          ] : [],
          results: args.halted ? [{ id: 'coolify', report: confirmed ? { stopped: 1, uncertain: 0 } : null, error: confirmed ? null : 'timeout' }] : [],
        };
      }
      case 'automation_kill_switch': {
        ipc.killCalls += 1;
        if (ipc.killMode === 'transport') throw 'IPC disconnected: connection refused';
        ipc.paused = true;
        if (ipc.killMode === 'unconfirmed') {
          throw 'automation_stop_unconfirmed: la pausa está activa, pero no confirmaron la parada coolify: timeout';
        }
        return {
          paused: true,
          results: [
            { id: 'coolify', report: { stopped: 2, uncertain: 0 }, error: null },
            { id: 'cloudflare', report: { stopped: 1, uncertain: 0 }, error: null },
          ],
        };
      }
      case 'automation_set_global_paused':
        ipc.pauseCalls.push(args.paused);
        ipc.paused = args.paused;
        return args.paused;
      default:
        return null;
    }
  },
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome);
const waitUntil = createWaitUntil({ timeoutMs: 4000, intervalMs: 15 });
function assertOk(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const testid = (id: string) => $('[data-testid="' + id + '"]');
function channel(v: number) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function luminance(rgb: string) {
  const [r, g, b] = (rgb.match(/[0-9.]+/g) ?? []).map(Number);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a: string, b: string) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
function colorOf(varName: string, el: HTMLElement) {
  const probe = document.createElement('span');
  probe.className = 'ctrl-probe';
  probe.style.color = 'var(' + varName + ')';
  el.appendChild(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}
const card = (id: number) => $('[data-action-id="' + id + '"]');
const submitApproval = () => $('.ctrl-code button[type="submit"]') as HTMLButtonElement;
const stop = () => $('.ctrl-controls .ctrl-wide') as HTMLButtonElement;
const heading = () => $('.ctrl-title')?.textContent?.trim();

(async () => {
  try {
    reportPhase('entry_loaded');
    const [solidWeb, surfaceMod, storeMod, logicMod] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/control/ControlSurface.tsx'),
      import('/src/app/control/controlStore.ts'),
      import('/src/app/control/controlLogic.ts'),
    ]);
    render = solidWeb.render;
    ControlSurface = surfaceMod.ControlSurface;
    controlActions = storeMod.controlActions;
    controlState = storeMod.controlState;
    APPROVAL_TTL_MS = logicMod.APPROVAL_TTL_MS;
    reportPhase('modules_loaded');
    document.documentElement.dataset.fil = 'noche';
    const root = document.getElementById('root')!;
    render(() => <ControlSurface />, root);

    // === 1. Apertura directa en Aprobaciones con datos reales controlados ===
    controlActions.open('aprobaciones', PROJECT_A);
    await waitUntil(() => !!card(11), 'tarjeta de aprobación de A');
    assertOk($('.ctrl-tabs [aria-current]')?.textContent === 'Aprobar1', 'abre en la pestaña Aprobar');
    assertOk(controlState.automationStatus?.globalPaused === false, 'lee el estado real de automatizaciones');
    assertOk(!card(20), 'no muestra aprobaciones de B');
    reportPhase('case1_open_ok');

    // === 2. Aprobación atada a intención ===
    const action = () => controlState.actions.find((a) => a.id === 11)!;
    card(11)!.click();
    await waitUntil(() => controlState.approvalReview?.code === 'K7Q2', 'revisión con código');
    await waitUntil(() => !!submitApproval(), 'botón de confirmación');
    assertOk($('.ctrl-code-cells')!.textContent!.includes('K7Q2'), 'muestra el código ligado');
    assertOk($('.ctrl-countdown')!.textContent!.includes(':'), 'muestra TTL');
    assertOk((submitApproval() as HTMLButtonElement).disabled, 'confirmar deshabilitado sin código');

    controlActions.setApprovalCodeInput('XXXX');
    await controlActions.confirmApproval(action());
    assertOk(ipc.approveCalls.length === 0, 'código incorrecto no llama al núcleo');
    assertOk(controlState.approvalError?.message.includes('no coincide'), 'error de código explícito');

    // TTL vencido: ni IPC ni aprobado.
    controlActions.setApprovalCodeInput('K7Q2');
    const realNow = Date.now;
    Date.now = () => realNow() + APPROVAL_TTL_MS + 1000;
    try {
      await controlActions.confirmApproval(action());
    } finally {
      Date.now = realNow;
    }
    assertOk(ipc.approveCalls.length === 0, 'TTL vencido no llama al núcleo');
    assertOk(controlState.approvalError?.message.includes('caducado'), 'TTL vencido muestra caducidad');

    // Huella: el contenido cambia tras abrir la revisión.
    ipc.actions[PROJECT_A] = [actionA({ targetKey: 'filigranas-staging-otro' })];
    await controlActions.refresh();
    await waitUntil(() => document.body.textContent!.includes('El contenido cambió'), 'aviso de huella cambiada');
    await controlActions.confirmApproval(action());
    assertOk(ipc.approveCalls.length === 0, 'huella distinta no llama al núcleo');
    ipc.actions[PROJECT_A] = [actionA()];
    await controlActions.refresh();
    await controlActions.startApprovalReview(action());
    assertOk(ipc.cancelCalls.includes('rev-1'), 'revisar de nuevo cancela la revisión anterior');
    assertOk(controlState.approvalReview?.reviewId === 'rev-2', 'nueva revisión vigente');

    // Fallo IPC: nunca aprobado.
    ipc.approveError = 'approval_rejected: la prueba de aprobación no coincide';
    controlActions.setApprovalCodeInput('K7Q2');
    await waitUntil(() => !(submitApproval() as HTMLButtonElement).disabled, 'confirmar habilitado con código exacto');
    (submitApproval() as HTMLButtonElement).click();
    await waitUntil(() => !!controlState.approvalError, 'error de aprobación');
    assertOk(ipc.approveCalls.length === 1, 'una llamada al núcleo');
    assertOk(JSON.stringify(ipc.approveCalls[0].proof) === JSON.stringify({ id: 'rev-2', typed: 'K7Q2' }), 'prueba ligada a la revisión');
    assertOk(action().status === 'reserved', 'fallo IPC no marca aprobado');
    assertOk(controlState.approvalReview?.reviewId === 'rev-2', 'fallo IPC conserva la revisión');
    await waitUntil(() => document.body.textContent!.includes('la prueba de aprobación no coincide'), 'banner de error de aprobación');

    // Éxito IPC: estado desde la respuesta real (running), no supuesto.
    ipc.approveError = null;
    await controlActions.confirmApproval(action());
    assertOk(ipc.approveCalls.length === 2, 'segunda llamada al núcleo');
    assertOk(action().status === 'running', 'estado real de la respuesta: running');
    assertOk(action().observed === 'deploy-real-123', 'observado real de la respuesta');
    assertOk(controlState.approvalReview === null, 'revisión cerrada tras éxito');
    await waitUntil(() => !card(11), 'tarjeta retirada tras aprobación real');
    reportPhase('case2_approval_ok');

    // === 3. Parada veraz y reanudación con dos clics ===
    ipc.killMode = 'unconfirmed';
    controlActions.setTab('killswitch');
    await waitUntil(() => !!stop(), 'botón Parar todo');
    stop().click();
    await waitUntil(() => heading() === 'La parada no está confirmada' && !controlState.killSwitchBusy, 'reporte de parada');
    assertOk(ipc.haltCalls.length === 1 && ipc.haltCalls[0] === true && ipc.killCalls === 0, 'un clic envía la orden global');
    assertOk(controlState.automationStatus?.halted === true, 'bloqueo de envíos confirmado por el núcleo');
    assertOk(controlState.killSwitchReport?.confirmed === false, 'parada de procesos sin confirmar');
    assertOk($('.ctrl-title')?.classList.contains('ctrl-bad'), 'aviso de parada sin confirmar');
    assertOk(document.body.textContent!.includes('Sesiones sin confirmar la parada: 4'), 'sesión sin confirmar visible');
    assertOk(document.body.textContent!.includes('timeout'), 'Coolify muestra el fallo');
    assertOk(stop().textContent?.trim() === 'Volver a parar', 'puede volver a parar');

    ipc.killMode = 'confirmed';
    stop().click();
    await waitUntil(() => heading() === 'Todo parado' && !controlState.killSwitchBusy, 'parada confirmada');
    assertOk(document.body.textContent!.includes('2 sesiones en pausa'), 'muestra el resultado del núcleo');
    assertOk(controlState.killSwitchReport?.confirmed === true, 'parada confirmada');
    stop().click();
    await waitUntil(() => stop().textContent?.includes('Pulsa otra vez para reanudar'), 'segundo clic visible');
    await controlActions.confirmResume();
    assertOk(ipc.haltCalls.length === 2 && !controlState.resumeConfirmAck, 'el primer clic no confirma ni llama al núcleo');
    ipc.resumeRejectId = 4;
    ipc.keepPausedOnResume = true;
    stop().click();
    await waitUntil(() => !controlState.killSwitchBusy && heading() === 'En calma', 'reanudado tras el segundo clic');
    assertOk(ipc.haltCalls.join(',') === 'true,true,false', 'un único IPC de reanudación');
    assertOk(ipc.sessionResumes.join(',') === '4,5', 'se intenta continuar las dos sesiones');
    assertOk(controlState.haltDetails.stopped.map(run => run.sessionId).join(',') === '4', 'se conserva solo la continuación fallida');
    assertOk(document.body.textContent!.includes('Sesiones sin reanudar: 4'), 'Control muestra la continuación fallida');
    const retry = () => [...document.querySelectorAll<HTMLButtonElement>('.ctrl-rows button')]
      .find(button => button.textContent?.toLowerCase().includes('reintentar'))!;
    retry().click();
    assertOk(ipc.sessionResumes.join(',') === '4,5', 'el primer clic de reintento pide confirmación');
    ipc.resumeRejectId = null;
    retry().click();
    await waitUntil(() => !controlState.killSwitchBusy && !controlState.haltDetails.stopped.length, 'reintento confirmado');
    assertOk(ipc.sessionResumes.join(',') === '4,5,4' && ipc.haltCalls.length === 3 && ipc.pauseCalls.length === 0, 'el reintento solo toca la sesión pendiente');
    assertOk(controlState.resumeConfirmAck === null, 'ack se consume');
    assertOk(controlState.automationStatus?.globalPaused === true, 'respeta la pausa previa que devuelve el núcleo');

    // La pausa de automatizaciones tiene su propio interruptor.
    await controlActions.triggerEmergencyStop();
    assertOk(controlState.killSwitchReport?.tone === 'ok', 'automatizaciones paradas tras confirmación');
    ipc.statusError = 'IPC disconnected: núcleo sin respuesta';
    await controlActions.triggerEmergencyStop();
    assertOk(controlState.killSwitchReport?.tone === 'error', 'relectura fallida nunca confirma una parada');
    assertOk(heading() === 'La parada no está confirmada', 'titular veraz sin respuesta del núcleo');
    assertOk(!stop().disabled, 'permite reintentar la parada tras una desconexión');
    ipc.statusError = null;
    await controlActions.refresh();
    await controlActions.setAutomationsEnabled(true);
    assertOk(ipc.paused === false && ipc.pauseCalls.at(-1) === false, 'automatizaciones reanudadas');

    ipc.killMode = 'transport';
    await controlActions.stopEverything();
    assertOk(controlState.killSwitchReport?.tone === 'error', 'error de transporte nunca verde');
    assertOk(controlState.killSwitchReport?.paused === false, 'pausa no confirmada');
    assertOk(document.body.textContent!.includes('IPC disconnected'), 'error de transporte visible');
    reportPhase('case3_killswitch_ok');

    // === 4. Carreras A -> B -> A ===
    ipc.actions[PROJECT_A] = [actionA({ id: 12 })];
    controlActions.open('aprobaciones', PROJECT_A);
    await waitUntil(() => !!card(12), 'tarjeta 12 de A');
    await controlActions.startApprovalReview(controlState.actions.find((a) => a.id === 12)!);
    const reviewA = controlState.approvalReview!.reviewId;

    // 4a. refresh de A retenido; el usuario pasa a B y vuelve a A; la respuesta tardía se descarta.
    armHold('integrations_actions:' + PROJECT_A);
    const staleRefresh = controlActions.refresh(PROJECT_A);
    await waitUntil(() => ipc.held.has('integrations_actions:' + PROJECT_A), 'refresh de A retenido');
    controlActions.open('aprobaciones', PROJECT_B);
    assertOk(controlState.approvalReview === null, 'cambiar a B limpia la revisión de A');
    assertOk(ipc.cancelCalls.includes(reviewA), 'la revisión de A se cancela en el núcleo');
    await waitUntil(() => !!card(20), 'tarjeta de B');
    assertOk(!card(12), 'B no muestra aprobaciones de A');
    controlActions.open('aprobaciones', PROJECT_A);
    await waitUntil(() => !!card(12) && !controlState.loading, 'A recargado');
    ipc.held.get('integrations_actions:' + PROJECT_A)!.resolve([actionA({ id: 99, targetKey: 'STALE-A' })]);
    await staleRefresh;
    await wait(30);
    assertOk(!controlState.actions.some((a) => a.targetKey === 'STALE-A'), 'refresh tardío de la primera A descartado');
    assertOk(!card(99), 'UI sin aprobación obsoleta');

    // 4b. respuesta tardía de A mientras se está en B.
    armHold('integrations_actions:' + PROJECT_A);
    const staleRefresh2 = controlActions.refresh(PROJECT_A);
    await waitUntil(() => ipc.held.has('integrations_actions:' + PROJECT_A) && ipc.holds.size === 0, 'segundo refresh retenido');
    controlActions.open('aprobaciones', PROJECT_B);
    await waitUntil(() => !!card(20) && !controlState.loading, 'B cargado');
    ipc.held.get('integrations_actions:' + PROJECT_A)!.resolve([actionA({ id: 98, targetKey: 'STALE-A2' })]);
    await staleRefresh2;
    await wait(30);
    assertOk(controlState.project === PROJECT_B, 'sigue en B');
    assertOk(controlState.actions.every((a) => a.id === 20), 'acciones de B intactas');

    // 4c. journey tardío de A en B.
    controlActions.open('jev', PROJECT_A);
    await waitUntil(() => controlState.journeySteps[0]?.step === 'deploy-A' && !controlState.loading, 'journey de A');
    armHold('integrations_journey:' + PROJECT_A);
    const staleJourney = controlActions.selectEncargo(7);
    await waitUntil(() => ipc.held.has('integrations_journey:' + PROJECT_A), 'journey de A retenido');
    controlActions.open('jev', PROJECT_B);
    await waitUntil(() => controlState.journeySteps[0]?.step === 'deploy-B' && !controlState.journeyLoading, 'journey de B');
    ipc.held.get('integrations_journey:' + PROJECT_A)!.resolve(journey('STALE-A-JOURNEY', 11));
    await staleJourney;
    await wait(30);
    assertOk(controlState.journeySteps[0]?.step === 'deploy-B', 'journey tardío de A descartado en B');
    assertOk(!document.body.textContent!.includes('STALE-A-JOURNEY'), 'UI sin journey obsoleto');

    // 4d. revisión de aprobación tardía de A tras pasar a B.
    controlActions.open('aprobaciones', PROJECT_A);
    await waitUntil(() => !!card(12) && !controlState.loading, 'A otra vez');
    armHold('integrations_review:' + PROJECT_A);
    const staleReview = controlActions.startApprovalReview(controlState.actions.find((a) => a.id === 12)!);
    await waitUntil(() => ipc.held.has('integrations_review:' + PROJECT_A), 'revisión de A retenida');
    controlActions.open('aprobaciones', PROJECT_B);
    await waitUntil(() => !!card(20) && !controlState.loading, 'B con su tarjeta');
    ipc.held.get('integrations_review:' + PROJECT_A)!.resolve({ id: 'rev-late-A', message: 'tarde', code: 'LATE' });
    await staleReview;
    await wait(30);
    assertOk(controlState.approvalReview === null, 'revisión tardía de A no se abre en B');
    assertOk(controlState.approvalBusy === false, 'B no queda bloqueado');
    assertOk(ipc.cancelCalls.includes('rev-late-A'), 'revisión tardía de A cancelada en el núcleo');
    reportPhase('case4_races_ok');

    // === 5. Tokens del drawer legibles en los dos temas, Oscuro y Claro ===
    const drawer = testid('control-surface')!;
    const medido: string[] = [];
    const fondos = new Set<string>();
    for (const tema of ['noche', 'claro']) {
      document.documentElement.dataset.fil = tema;
      const bg = getComputedStyle(drawer).backgroundColor;
      fondos.add(bg);
      const [t1, t3, ok, bad, dec] = ['--ink', '--ink3', '--ok', '--bad', '--warn'].map(v => colorOf(v, drawer));
      assertOk(contrast(t1, bg) >= 7, tema + ': contraste t1 AAA: ' + contrast(t1, bg).toFixed(2));
      assertOk(contrast(t3, bg) >= 4.5, tema + ': contraste t3 AA: ' + contrast(t3, bg).toFixed(2));
      assertOk(new Set([ok, bad, dec]).size === 3, tema + ': semántica ok/bad/dec independiente');
      assertOk(contrast(ok, bg) >= 3 && contrast(bad, bg) >= 3, tema + ': señales legibles');
      medido.push(tema + ' ' + bg + ' t1=' + contrast(t1, bg).toFixed(2));
    }
    assertOk(fondos.size === 2, 'cada tema tiene su fondo: ' + [...fondos].join(' / '));
    document.documentElement.dataset.fil = 'noche';
    reportPhase('case5_tokens_ok', medido.join(' · '));

    // === 6. Presupuesto: lectura, escritura completa y readmisión real ===
    ipc.encargos[PROJECT_A] = [{ ...encargo(7, 'Encargo sin presupuesto'), admissionStatus: 'blocked_budget' }];
    controlActions.open('jev', PROJECT_A);
    await waitUntil(() => document.body.textContent!.includes('Ampliar 5 €'), 'encargo bloqueado');
    await controlActions.extendBudget(7);
    assertOk(ipc.budgetCalls.map(c => c[0]).join(',') === 'engineering_get_autonomy_policy,engineering_save_autonomy_policy,h3_admit_encargo', 'orden real de IPC');
    const saved = ipc.budgetCalls[1][1];
    assertOk(saved.maxBudgetCents === 820 && saved.paused && saved.allowTests && !saved.allowOrdinaryChanges &&
      saved.requireApprovalForCritical && !saved.requireApprovalForScope && saved.requireApprovalForDelivery &&
      saved.workspaceKey === 'default', 'se conserva el resto de la política');
    assertOk(ipc.budgetCalls[2][1].encargoId === 7 && ipc.budgetCalls[2][1].project === PROJECT_A, 'readmisión ligada al encargo');
    assertOk(!document.body.textContent!.includes('Reanudado'), 'política pausada no admite');
    assertOk(document.body.textContent!.includes('Política en pausa'), 'el fallo de readmisión es visible');
    ipc.policy.paused = false;
    await controlActions.extendBudget(7);
    await waitUntil(() => document.body.textContent!.includes('Reanudado'), 'solo se muestra tras respuesta admitted');
    assertOk(!$('.ctrl-row[role="switch"][aria-label="Coolify"]'), 'Coolify con gate nulo carece de interruptor');
    reportPhase('case6_budget_ok');

    await sendReport('PASS');
  } catch (err: any) {
    reportPhase('cases_failed', err?.message || String(err));
    await sendReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test('ControlSurface montado en Chromium real: aprobación atada a intención, kill-switch veraz, carreras A→B→A y Negro intenso',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      title: 'Control Surface Mount Harness',
      entrySource: HARNESS_TSX,
      reportTimeoutMs: 25_000,
      rootHtml: '<div id="root"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
