import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// Monta <ControlSurface /> real con controlActions, control.css y control-tokens.css
// sobre un IPC Tauri controlado (RF-24, CA-08, RF-29, UX-43 · token H4).
const HARNESS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';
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
      case 'jev_orquestacion_estado':
        return null;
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
      case 'work_halt':
        ipc.haltCalls.push(args.halted);
        ipc.halted = args.halted;
        ipc.paused = args.halted ? true : ipc.keepPausedOnResume;
        return {
          halted: args.halted, automationsPaused: ipc.paused,
          runs: args.halted ? [{ run: 9, sessionId: 4, project: '/repo/alfa', error: 'el proveedor aún no ha confirmado la parada' }] : [],
          results: args.halted ? [{ id: 'coolify', report: null, error: 'timeout' }] : [],
        };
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
function setCheckbox(input: HTMLInputElement, checked: boolean) {
  input.checked = checked;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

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
    document.documentElement.dataset.theme = 'dark';
    const root = document.getElementById('root')!;
    render(() => <ControlSurface />, root);

    // === 1. Apertura directa en Aprobaciones con datos reales controlados ===
    controlActions.open('aprobaciones', PROJECT_A);
    await waitUntil(() => !!testid('approval-card-11'), 'tarjeta de aprobación de A');
    assertOk(testid('ctrl-tab-aprobaciones')?.getAttribute('aria-selected') === 'true', 'abre en la pestaña Aprobaciones');
    assertOk(testid('control-killband')?.textContent?.includes('Automatizaciones habilitadas'), 'kill-switch muestra estado real');
    assertOk(testid('control-killband-dot')?.classList.contains('ok'), 'punto verde solo con estado leído');
    assertOk(!testid('approval-card-20'), 'no muestra aprobaciones de B');
    reportPhase('case1_open_ok');

    // === 2. Aprobación atada a intención ===
    const action = () => controlState.actions.find((a) => a.id === 11)!;
    (testid('approval-review-btn-11') as HTMLButtonElement).click();
    await waitUntil(() => controlState.approvalReview?.code === 'K7Q2', 'revisión con código');
    await waitUntil(() => !!testid('approval-confirm-btn-11'), 'botón de confirmación');
    assertOk(testid('approval-card-11')!.textContent!.includes('K7Q2'), 'muestra el código ligado');
    assertOk(testid('approval-card-11')!.textContent!.includes('Caduca en'), 'muestra TTL');
    assertOk((testid('approval-confirm-btn-11') as HTMLButtonElement).disabled, 'confirmar deshabilitado sin código');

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
    await waitUntil(() => testid('approval-card-11')!.textContent!.includes('El contenido cambió'), 'aviso de huella cambiada');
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
    await waitUntil(() => !(testid('approval-confirm-btn-11') as HTMLButtonElement).disabled, 'confirmar habilitado con código exacto');
    (testid('approval-confirm-btn-11') as HTMLButtonElement).click();
    await waitUntil(() => !!controlState.approvalError, 'error de aprobación');
    assertOk(ipc.approveCalls.length === 1, 'una llamada al núcleo');
    assertOk(JSON.stringify(ipc.approveCalls[0].proof) === JSON.stringify({ id: 'rev-2', typed: 'K7Q2' }), 'prueba ligada a la revisión');
    assertOk(action().status === 'reserved', 'fallo IPC no marca aprobado');
    assertOk(controlState.approvalReview?.reviewId === 'rev-2', 'fallo IPC conserva la revisión');
    await waitUntil(() => document.body.textContent!.includes('Aprobación no completada'), 'banner de error de aprobación');

    // Éxito IPC: estado desde la respuesta real (running), no supuesto.
    ipc.approveError = null;
    await controlActions.confirmApproval(action());
    assertOk(ipc.approveCalls.length === 2, 'segunda llamada al núcleo');
    assertOk(action().status === 'running', 'estado real de la respuesta: running');
    assertOk(action().observed === 'deploy-real-123', 'observado real de la respuesta');
    assertOk(controlState.approvalReview === null, 'revisión cerrada tras éxito');
    await waitUntil(() => !testid('approval-card-11'), 'tarjeta retirada tras aprobación real');
    reportPhase('case2_approval_ok');

    // === 3. Kill-switch: no confirmado, reanudar con confirmación, confirmado, transporte ===
    ipc.killMode = 'unconfirmed';
    controlActions.setTab('killswitch');
    await waitUntil(() => !!testid('control-stop-btn'), 'botón Parar todo');
    (testid('control-stop-btn') as HTMLButtonElement).click();
    await waitUntil(() => !!testid('control-killswitch-banner') && !controlState.killSwitchBusy, 'reporte de parada');
    let banner = testid('control-killswitch-banner')!;
    assertOk(ipc.haltCalls.length === 1 && ipc.haltCalls[0] === true && ipc.killCalls === 0, '«Parar todo» es la misma orden que Detener');
    assertOk(controlState.automationStatus?.halted === true, 'Detener confirmado por el núcleo');
    assertOk(banner.dataset.tone === 'error', 'una parada sin confirmar nunca es verde: ' + banner.dataset.tone);
    assertOk(!banner.classList.contains('ok'), 'banner sin clase ok');
    assertOk(controlState.killSwitchReport?.confirmed === false, 'parada no confirmada');
    assertOk(banner.textContent!.includes('Sesiones sin confirmar la parada: 4'), 'sesión sin confirmar visible');
    assertOk(document.body.textContent!.includes('Falló parada'), 'coolify marcado como fallo');
    assertOk(testid('control-killband-dot')?.classList.contains('bad'), 'punto en rojo con pausa');

    // Reanudar exige resumeConfirmAck, explica claramente envíos + cola + automatizaciones
    // y respeta cuando el núcleo conserva la pausa global (pausa previa o efectos inciertos).
    ipc.keepPausedOnResume = true;
    (testid('control-resume-open-btn') as HTMLButtonElement).click();
    await waitUntil(() => !!testid('control-resume-confirm-btn'), 'caja de confirmación');
    const confirmTextHalt = $('.ctrl-confirm-box')?.textContent ?? '';
    assertOk(
      confirmTextHalt.includes('envíos') && confirmTextHalt.includes('cola') && confirmTextHalt.includes('automatizaciones'),
      'la confirmación con Detener activo indica envíos, cola y automatizaciones: ' + confirmTextHalt,
    );
    assertOk((testid('control-resume-confirm-btn') as HTMLButtonElement).disabled, 'confirmar deshabilitado sin ack');
    await controlActions.confirmResume();
    assertOk(ipc.haltCalls.length === 1 && ipc.pauseCalls.length === 0, 'sin ack no se reanuda');
    setCheckbox($('.ctrl-confirm-box input[type="checkbox"]') as HTMLInputElement, true);
    await waitUntil(() => controlActions.resumeAcknowledged(), 'ack marcado');
    (testid('control-resume-confirm-btn') as HTMLButtonElement).click();
    await waitUntil(() => ipc.haltCalls.length === 2 && !controlState.killSwitchBusy && controlState.automationStatus?.halted === false, 'reanudado Detener tras ack');
    assertOk(ipc.haltCalls[1] === false, 'reanudar en Control llama a work_halt(false)');
    assertOk(ipc.pauseCalls.length === 0, 'no pisa la pausa global que work_halt(false) decidió conservar');
    assertOk(controlState.automationStatus?.globalPaused === true, 'respeta automationsPaused=true devuelto por el núcleo');
    assertOk(controlState.resumeConfirmAck === null, 'ack se consume');

    // Con solo la pausa global activa, la segunda confirmación levanta las automatizaciones.
    ipc.keepPausedOnResume = false;
    (testid('control-resume-open-btn') as HTMLButtonElement).click();
    await waitUntil(() => !!testid('control-resume-confirm-btn'), 'caja de confirmación solo automatizaciones');
    const confirmTextPaused = $('.ctrl-confirm-box')?.textContent ?? '';
    assertOk(confirmTextPaused.includes('automatizaciones') && !confirmTextPaused.includes('cola'), 'con solo pausa global menciona solo automatizaciones: ' + confirmTextPaused);
    setCheckbox($('.ctrl-confirm-box input[type="checkbox"]') as HTMLInputElement, true);
    ipc.halted = true;
    await controlActions.refresh();
    assertOk((testid('control-resume-confirm-btn') as HTMLButtonElement).disabled, 'un cambio en lo que se reanuda invalida el ack previo');
    await controlActions.confirmResume();
    assertOk(ipc.haltCalls.length === 2, 'el ack para automatizaciones no levanta Detener');
    ipc.halted = false;
    await controlActions.refresh();
    setCheckbox($('.ctrl-confirm-box input[type="checkbox"]') as HTMLInputElement, true);
    (testid('control-resume-confirm-btn') as HTMLButtonElement).click();
    await waitUntil(() => ipc.pauseCalls.length === 1 && controlState.automationStatus?.globalPaused === false, 'automatizaciones reanudadas');
    assertOk(ipc.pauseCalls[0] === false, 'reanuda con paused=false');
    assertOk(controlState.resumeConfirmAck === null, 'ack se consume');

    ipc.killMode = 'confirmed';
    await controlActions.triggerEmergencyStop();
    banner = testid('control-killswitch-banner')!;
    assertOk(banner.dataset.tone === 'ok' && controlState.killSwitchReport?.confirmed === true, 'parada confirmada en verde');
    assertOk(banner.textContent!.includes('Parada confirmada'), 'titular confirmado');

    // Relectura fallida tras la parada: el estado pausado anterior no sirve de prueba.
    ipc.statusError = 'IPC disconnected: núcleo sin respuesta';
    await controlActions.triggerEmergencyStop();
    banner = testid('control-killswitch-banner')!;
    assertOk(banner.dataset.tone === 'error', 'relectura fallida nunca verde: ' + banner.dataset.tone);
    assertOk(controlState.killSwitchReport?.confirmed === false, 'relectura fallida no confirma');
    ipc.statusError = null;
    await controlActions.refresh();
    controlActions.openResumeConfirm();
    controlActions.setResumeConfirmAck(true);
    await controlActions.confirmResume();
    assertOk(ipc.paused === false, 'reanudado');

    ipc.killMode = 'transport';
    await controlActions.triggerEmergencyStop();
    banner = testid('control-killswitch-banner')!;
    assertOk(banner.dataset.tone === 'error', 'error de transporte nunca verde');
    assertOk(controlState.killSwitchReport?.paused === false, 'pausa no confirmada');
    assertOk(banner.textContent!.includes('IPC disconnected'), 'error de transporte visible');
    reportPhase('case3_killswitch_ok');

    // === 4. Carreras A -> B -> A ===
    ipc.actions[PROJECT_A] = [actionA({ id: 12 })];
    controlActions.open('aprobaciones', PROJECT_A);
    await waitUntil(() => !!testid('approval-card-12'), 'tarjeta 12 de A');
    await controlActions.startApprovalReview(controlState.actions.find((a) => a.id === 12)!);
    const reviewA = controlState.approvalReview!.reviewId;

    // 4a. refresh de A retenido; el usuario pasa a B y vuelve a A; la respuesta tardía se descarta.
    armHold('integrations_actions:' + PROJECT_A);
    const staleRefresh = controlActions.refresh(PROJECT_A);
    await waitUntil(() => ipc.held.has('integrations_actions:' + PROJECT_A), 'refresh de A retenido');
    controlActions.open('aprobaciones', PROJECT_B);
    assertOk(controlState.approvalReview === null, 'cambiar a B limpia la revisión de A');
    assertOk(ipc.cancelCalls.includes(reviewA), 'la revisión de A se cancela en el núcleo');
    await waitUntil(() => !!testid('approval-card-20'), 'tarjeta de B');
    assertOk(!testid('approval-card-12'), 'B no muestra aprobaciones de A');
    controlActions.open('aprobaciones', PROJECT_A);
    await waitUntil(() => !!testid('approval-card-12') && !controlState.loading, 'A recargado');
    ipc.held.get('integrations_actions:' + PROJECT_A)!.resolve([actionA({ id: 99, targetKey: 'STALE-A' })]);
    await staleRefresh;
    await wait(30);
    assertOk(!controlState.actions.some((a) => a.targetKey === 'STALE-A'), 'refresh tardío de la primera A descartado');
    assertOk(!testid('approval-card-99'), 'UI sin aprobación obsoleta');

    // 4b. respuesta tardía de A mientras se está en B.
    armHold('integrations_actions:' + PROJECT_A);
    const staleRefresh2 = controlActions.refresh(PROJECT_A);
    await waitUntil(() => ipc.held.has('integrations_actions:' + PROJECT_A) && ipc.holds.size === 0, 'segundo refresh retenido');
    controlActions.open('aprobaciones', PROJECT_B);
    await waitUntil(() => !!testid('approval-card-20') && !controlState.loading, 'B cargado');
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
    await waitUntil(() => !!testid('approval-card-12') && !controlState.loading, 'A otra vez');
    armHold('integrations_review:' + PROJECT_A);
    const staleReview = controlActions.startApprovalReview(controlState.actions.find((a) => a.id === 12)!);
    await waitUntil(() => ipc.held.has('integrations_review:' + PROJECT_A), 'revisión de A retenida');
    controlActions.open('aprobaciones', PROJECT_B);
    await waitUntil(() => !!testid('approval-card-20') && !controlState.loading, 'B con su tarjeta');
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
    for (const tema of ['dark', 'light']) {
      document.documentElement.dataset.theme = tema;
      const bg = getComputedStyle(drawer).backgroundColor;
      fondos.add(bg);
      const [t1, t3, ok, bad, dec] = ['--t1', '--t3', '--sig-ok', '--sig-bad', '--sig-dec'].map(v => colorOf(v, drawer));
      assertOk(contrast(t1, bg) >= 7, tema + ': contraste t1 AAA: ' + contrast(t1, bg).toFixed(2));
      assertOk(contrast(t3, bg) >= 4.5, tema + ': contraste t3 AA: ' + contrast(t3, bg).toFixed(2));
      assertOk(new Set([ok, bad, dec]).size === 3, tema + ': semántica ok/bad/dec independiente');
      assertOk(contrast(ok, bg) >= 3 && contrast(bad, bg) >= 3, tema + ': señales legibles');
      medido.push(tema + ' ' + bg + ' t1=' + contrast(t1, bg).toFixed(2));
    }
    assertOk(fondos.size === 2, 'cada tema tiene su fondo: ' + [...fondos].join(' / '));
    document.documentElement.dataset.theme = 'dark';
    reportPhase('case5_tokens_ok', medido.join(' · '));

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
