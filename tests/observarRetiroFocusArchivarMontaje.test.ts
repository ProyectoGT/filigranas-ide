import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// Montaje real en Chromium headless de Desk + Sidebar + Pulso + Palette + Ajustes (RF-10, CA-12, RF-02, CA-02, CA-04, UX-40).
const HARNESS_TSX = `
const state = {
  halted: false,
  projects: [
    { projectId: 'p-alfa', name: 'Alfa', path: '/repo/alfa', folder: 'alfa', groupId: null, archived: false },
    { projectId: 'p-beta', name: 'Beta', path: '/repo/beta', folder: 'beta', groupId: null, archived: false },
  ],
  sessionsByProject: {
    '/repo/alfa': [
      { id: 101, project: '/repo/alfa', engine: 'claude', name: 'Alfa API', title: 'Alfa API', providerSession: 'p101', effort: null, worktree: null, branch: 'main', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: 'trabajando' },
    ],
    '/repo/beta': [
      { id: 201, project: '/repo/beta', engine: 'codex', name: 'Beta UI', title: 'Beta UI', providerSession: 'p201', effort: null, worktree: null, branch: 'feat/beta', base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, status: null },
    ],
  } as Record<string, any[]>,
  jevMode: 'off' as 'off' | 'sombra' | 'on',
  t1Frozen: false,
  pins: [
    { pin_id: 'pin-1', project: '/repo/alfa', scope_kind: 'project', target_kind: 'provider', value: 'claude', reason: 'Fijación de prueba', created_at: 1 },
  ],
  ipcLog: [] as { cmd: string; args: any }[],
};

let cbId = 1;
const callbacks = new Map<number, Function>();
(window as any).isTauri = true;
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener: () => {},
};
(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  convertFileSrc: (p: string) => p,
  transformCallback: (fn: Function) => {
    const id = ++cbId;
    callbacks.set(id, fn);
    return id;
  },
  invoke: async (cmd: string, args: any = {}) => {
    state.ipcLog.push({ cmd, args });
    switch (cmd) {
      case 'plugin:event|listen':
        return ++cbId;
      case 'plugin:event|unlisten':
        return null;
      case 'get_workspace':
        return { root: '/repo', groups: [], projects: state.projects.map(p => ({ ...p })) };
      case 'set_archived': {
        const target = state.projects.find(p => p.path === args.path);
        if (target) target.archived = Boolean(args.archived);
        return { root: '/repo', groups: [], projects: state.projects.map(p => ({ ...p })) };
      }
      case 'session_list':
        return (state.sessionsByProject[args.project] ?? []).map(s => ({ ...s }));
      case 'session_history':
        return [];
      case 'session_permission_mode_get':
        return 'ask';
      case 'home_summary':
        return [];
      case 'recent_sessions':
        return [
          { project: '/repo/alfa', sessionId: 101, isPm: false, name: 'Alfa API', engine: 'claude', closed: false, paused: false, running: true, lastOutcome: null, lastActiveMs: Date.now() },
          { project: '/repo/beta', sessionId: 201, isPm: false, name: 'Beta UI', engine: 'codex', closed: false, paused: false, running: false, lastOutcome: null, lastActiveMs: Date.now() - 1000 },
        ];
      case 'home_activity':
        return [];
      case 'system_metrics':
        return { cpuPercent: 12, memUsedMb: 512, memTotalMb: 16384 };
      case 'provider_health':
        return [
          { id: 'claude', connected: true, message: 'OK', quotaModel: 'claude-sonnet' },
          { id: 'codex', connected: true, message: 'OK', quotaModel: 'gpt-5' },
        ];
      case 'jev_status':
        return { supported: true, hasKey: false, settings: { mode: 'local', policy: 'balanced', lightModel: null, timeoutSecs: 4, consent: false, model: null }, codexModels: [], usage: null };
      case 'jev_orquestacion_estado':
        return { modo: state.jevMode, t1_congelado: state.t1Frozen, exploracion_autorizada: false };
      case 'jev_orquestacion_fijar':
        state.jevMode = args.modo;
        return null;
      case 'jev_aprendizaje_congelar':
        state.t1Frozen = Boolean(args.congelar);
        return null;
      case 'jev_fijaciones_listar':
        return state.pins.map(p => ({ ...p }));
      case 'jev_fijacion_levantar':
        state.pins = state.pins.filter(p => p.pin_id !== args.pinId);
        return true;
      case 'jev_decisions_list':
        return [{ id: 1, project: args.project, decisionKind: 'route', reason: 'Política local aplicada', tier: 'T0', mode: state.jevMode, choiceJson: '{}', costTokens: 0, costMs: 3, createdAt: Date.now() }];
      case 'context_manifests_list':
        return [];
      case 'h3_supervision_snapshot':
        return { sandbox: { available: true, version: 'sbx 0.1' }, jevAutonomyMode: state.jevMode };
      case 'automation_status':
        return { globalPaused: state.halted, halted: state.halted, rules: [], activeRuns: [], roots: [] };
      case 'work_halt':
        state.halted = Boolean(args.halted);
        return { halted: state.halted, automationsPaused: state.halted, runs: [], results: [] };
      case 'automation_pause_global':
        return { globalPaused: Boolean(args.paused), rules: [], activeRuns: [], roots: [] };
      case 'integrations_status':
      case 'integrations_actions':
      case 'h3_encargos_list':
      case 'control_approvals_list':
      case 'control_actions_list':
      case 'control_connections_list':
      case 'git_log':
      case 'list_dir':
      case 'services_list':
      case 'design_list':
      case 'inbox_list':
      case 'brain_search':
      case 'brain_inferences':
      case 'brain_links':
      case 'brain_memory_links':
      case 'coolify_links_list':
        return [];
      case 'git_status':
        return { branch: 'main', ahead: 0, behind: 0, changes: [] };
      case 'task_flow':
        return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'sandbox_diagnostics':
        return { available: true, version: 'sbx 0.1' };
      case 'remote_status':
        return { enabled: false, pairedDevices: [] };
      case 'brain_canvas_get':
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
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(25);
  }
  throw new Error('Timeout: ' + msg);
}

const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = async (outcome: string) => {
  if (typeof (window as any).__brainReport === 'function') {
    await (window as any).__brainReport(outcome);
    return;
  }
  await fetch('/__brain_ui_report__', { method: 'POST', body: outcome }).catch(() => {});
};

(async () => {
  try {
    reportPhase('entry_started');
    await import('/src/next3/styles.css');
    const [
      { render },
      { appState, appActions },
      { RealBackend },
      { createApp },
      { Desk },
    ] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Desk.tsx'),
    ]);
    reportPhase('imports_done');

    await appActions.loadWorkspace();
    const backend = new RealBackend();
    const app = createApp(backend);
    await app.boot();
    app.setSideOpen(true);
    await app.openSession('101', '/repo/alfa');
    reportPhase('boot_done');

    const root = document.getElementById('root')!;
    render(() => <Desk app={app} />, root);

    await waitUntil(() => !!root.querySelector('aside.side') && !!root.querySelector('section.pulso'), 'Desk + Sidebar + Pulso montados');
    reportPhase('mounted');

    // === 1. RF-10 + CA-12: Observar ausente en paleta y pestañas; estado heredado resuelve a Ajustes; paridad Jev + Pulso ===
    app.setPalette(true);
    await waitUntil(() => !!root.querySelector('.palette-list'), 'Paleta abierta');
    const paletteTexts = [...root.querySelectorAll('.palette-list li')].map(li => li.textContent?.trim() ?? '');
    assert(!paletteTexts.some(t => /^Observar$/i.test(t)), 'Observar no debe aparecer en la paleta');
    app.setPalette(false);

    // Abrir Flow para verificar las pestañas de herramientas en Desk.
    app.openTool('flow');
    await waitUntil(() => !!root.querySelector('.desk.pair .tool-tabs'), 'Panel de herramientas abierto');
    const tabLabels = [...root.querySelectorAll('.tool-tabs button')].map(b => b.getAttribute('aria-label') ?? '');
    assert(!tabLabels.includes('Observar'), 'Observar no debe existir en las pestañas de herramientas');
    assert(tabLabels.includes('Flow') && tabLabels.includes('Larry') && tabLabels.includes('Archivos'), 'Herramientas activas presentes');

    // Estado heredado 'observar' resuelve de forma segura hacia 'ajustes'.
    app.openTool('observar');
    await waitUntil(() => app.tool() === 'ajustes' && !!root.querySelector('.sheet-ajustes.shown'), 'Estado heredado observar resuelve a Ajustes');

    // Paridad Jev inline en Ajustes > Jev (sin "Abrir en Observar").
    const jevTab = [...root.querySelectorAll('.set-nav button')].find(b => b.textContent?.trim() === 'Jev') as HTMLButtonElement | undefined;
    assert(jevTab, 'Pestaña Jev en Ajustes');
    jevTab.click();
    await waitUntil(() => !!root.querySelector('[data-jev-orquestacion="true"]'), 'Sección Jev inline montada');
    assert(!root.textContent?.includes('Abrir en Observar'), 'No debe existir el botón Abrir en Observar');
    assert(!!root.querySelector('[data-console-zone="equipo"]'), 'Zona EQUIPO presente en Ajustes > Jev');

    // Cambiar modo Jev a 'sombra' y verificar llamada real a jevMando.
    const sombraBtn = [...root.querySelectorAll('[aria-label="Modo de Jev"] button')].find(b => b.textContent?.trim() === 'sombra') as HTMLButtonElement | undefined;
    assert(sombraBtn, 'Botón modo sombra presente');
    sombraBtn.click();
    await waitUntil(() => state.ipcLog.some(x => x.cmd === 'jev_orquestacion_fijar' && x.args.modo === 'sombra'), 'jev_orquestacion_fijar invocado');

    // Pulso: Detener todo operativo.
    const haltBtn = root.querySelector<HTMLButtonElement>('[data-pulso-halt]');
    assert(haltBtn, 'Botón Detener todo presente en Pulso');
    assert(haltBtn.dataset.pulsoHalt === 'off', 'Detener todo inicialmente inactivo');
    haltBtn.click();
    await waitUntil(() => haltBtn.getAttribute('aria-label')?.startsWith('Confirmar') === true, 'el primer clic pide confirmación');
    assert(appState.halt === false, 'el primer clic no detiene nada');
    haltBtn.click();
    await waitUntil(() => root.querySelector<HTMLButtonElement>('[data-pulso-halt]')?.dataset.pulsoHalt === 'on', 'Detener todo activado');
    await waitUntil(() => appState.haltBusy === false, 'el núcleo confirma la parada');
    assert(state.halted === true, 'Detener todo llega al núcleo, no es sólo una marca de la interfaz');
    assert(appState.halt === true, 'appState.halt activado');
    root.querySelector<HTMLButtonElement>('[data-pulso-halt]')!.click();
    await waitUntil(() => root.querySelector<HTMLButtonElement>('[data-pulso-halt]')?.dataset.pulsoHalt === 'off', 'Detener todo reanudado');
    assert(appState.halt === false, 'appState.halt desactivado');
    reportPhase('observar_parity_ok');

    // Cerrar Ajustes y volver a Flow para probar archivo y Focus.
    app.openTool(null);
    await waitUntil(() => !!root.querySelector('.desk.solo'), 'Vuelta a conversación');

    // === 2. RF-02 + CA-02 + CA-04: Archivar Beta, ocultación no destructiva, restaurar y A -> B -> A ===
    await waitUntil(() => !!root.querySelector('[data-project-id="/repo/alfa"]') && !!root.querySelector('[data-project-id="/repo/beta"]'), 'Alfa y Beta visibles en Sidebar');
    root.querySelector<HTMLButtonElement>('[data-mas="proyecto-/repo/beta"]')!.click();
    await waitUntil(() => !!document.querySelector('.menu-f [data-archive-project="/repo/beta"]'), 'menú de Beta abierto');
    const archiveBeta = document.querySelector<HTMLButtonElement>('.menu-f [data-archive-project="/repo/beta"]');
    assert(archiveBeta, 'Acción para archivar Beta');
    archiveBeta.click();

    await waitUntil(() => !root.querySelector('[data-project-id="/repo/beta"]') && !!root.querySelector('[data-archived-projects="true"]'), 'Beta ocultado y sección Proyectos archivados visible');
    assert(state.ipcLog.some(x => x.cmd === 'set_archived' && x.args.path === '/repo/beta' && x.args.archived === true), 'set_archived(true) invocado para Beta');
    assert(!state.ipcLog.some(x => /(?:delete|remove|unlink|rmdir)/i.test(x.cmd)), 'Archivar es no destructivo (sin borrado de archivos)');
    assert(app.projectId() === '/repo/alfa' && app.sessionId() === '101', 'Proyecto activo Alfa y sesión 101 intactos al archivar Beta');

    // Desplegar Proyectos archivados y restaurar Beta.
    root.querySelector<HTMLButtonElement>('[data-archived-projects-toggle="true"]')!.click();
    await waitUntil(() => !!root.querySelector('[data-restore-project="/repo/beta"]'), 'Botón restaurar Beta visible');
    root.querySelector<HTMLButtonElement>('[data-restore-project="/repo/beta"]')!.click();

    await waitUntil(() => !!root.querySelector('[data-project-id="/repo/beta"]') && !root.querySelector('[data-archived-projects="true"]'), 'Beta restaurado a lista activa');
    assert(state.ipcLog.some(x => x.cmd === 'set_archived' && x.args.path === '/repo/beta' && x.args.archived === false), 'set_archived(false) invocado para Beta');
    assert(app.projectId() === '/repo/alfa' && app.sessionId() === '101', 'Alfa y sesión 101 intactos tras restaurar Beta');

    // Recorrido A -> B -> A sin fugas cruzadas.
    root.querySelector<HTMLButtonElement>('[data-project-id="/repo/beta"] .prow-main')!.click();
    await waitUntil(() => app.projectId() === '/repo/beta' && app.sessionId() === '201', 'Cambio A -> B correcto');
    assert(app.w.sessions.every(s => s.projectId === '/repo/beta'), 'Sin fugas de sesiones de Alfa en Beta');

    root.querySelector<HTMLButtonElement>('[data-project-id="/repo/alfa"] .prow-main')!.click();
    await waitUntil(() => app.projectId() === '/repo/alfa' && app.sessionId() === '101', 'Vuelta B -> A conserva sesión 101');
    assert(app.w.sessions.every(s => s.projectId === '/repo/alfa'), 'Sin fugas de sesiones de Beta en Alfa');
    reportPhase('archive_aba_ok');

    // === 3. UX-40: Modo Focus oculta sidebar y panel secundario, y restaura exactamente al salir ===
    app.openTool('flow');
    await waitUntil(() => !!root.querySelector('.desk.pair') && !!root.querySelector('aside.side'), 'Estado previo a Focus: pair + sidebar');

    const focusBtn = root.querySelector<HTMLButtonElement>('header.top button[aria-label="Focus"]');
    assert(focusBtn, 'Botón Focus en cabecera');
    focusBtn.click();
    await waitUntil(() => !!root.querySelector('.desk.focus') && !root.querySelector('aside.side'), 'Focus oculta sidebar');
    const sheetSlot = root.querySelector<HTMLElement>('.sheet-slot')!;
    assert(getComputedStyle(sheetSlot).display === 'none', 'Focus oculta panel de herramienta secundario');

    // Salir de Focus con Escape y verificar restauración exacta.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitUntil(() => !!root.querySelector('.desk.pair') && !!root.querySelector('aside.side'), 'Salir de Focus restaura sidebar y panel flow');
    assert(app.tool() === 'flow', 'Herramienta previa flow restaurada tras salir de Focus');
    assert(app.sideOpen() === true, 'Estado sideOpen restaurado tras salir de Focus');
    reportPhase('focus_ok');

    await sendReport('PASS');
  } catch (err) {
    await sendReport('FAIL: ' + (err instanceof Error ? (err.stack || err.message) : String(err)));
  }
})();
`;

test(
  'Chromium headless (RF-10, CA-12, RF-02, CA-02, CA-04, UX-40): retiro Observar con paridad, archivar/restaurar A→B→A y modo Focus',
  { skip: !hasChromium(), timeout: 60_000 },
  async () => {
    const res = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Observar Retiro + Archivar + Focus Mount',
      reportTimeoutMs: 30_000,
      rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
    });
    assert.equal(res.outcome, 'PASS', formatMountDiagnostics(res));
  },
);
