import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// RF-01 / UX-36 / UX-43 / CA-02: monta el Home.tsx real con createApp + RealBackend + appActions
// sobre un IPC Tauri controlado. Dos proyectos, cambios de estado por las mismas acciones que usan
// los eventos del núcleo, filtros y apertura de la sesión dueña en su proyecto.
const HARNESS_TSX = `
const A = '/p/alfa', B = '/p/beta';
const session = (id: number, project: string, title: string, status: string | null, engine = 'claude') => ({
  id, project, engine, name: title, title, providerSession: 'prov-' + id, effort: null, worktree: null, branch: null,
  base: null, baseCommit: null, integrated: null, task: null, handoffFrom: null, paused: null, parentSession: null, status,
});
const recent = (id: number, project: string, name: string, over: Record<string, unknown> = {}) => ({
  project, sessionId: id, isPm: false, name, engine: 'codex', branch: null, task: null, closed: false,
  paused: false, running: false, lastOutcome: null, lastActiveMs: Date.now() - id * 1000, ...over,
});
const state = {
  sessions: {
    [A]: [session(1, A, 'Refactor del índice', 'trabajando'), session(2, A, 'Revisar login', null), session(3, A, 'Migración de esquema', 'terminada')],
    [B]: [session(11, B, 'Caché de builds', null, 'codex'), session(12, B, 'Documentar API', null, 'codex'), session(13, B, 'Despliegue', null, 'codex')],
  } as Record<string, any[]>,
  recents: [] as any[],
  calls: [] as { cmd: string; project?: string }[],
};
state.recents = [
  ...state.sessions[A].map(s => recent(s.id, A, s.title)),
  recent(11, B, 'Caché de builds', { running: true }),
  recent(12, B, 'Documentar API', { paused: true }),
  recent(13, B, 'Despliegue', { lastOutcome: 'failed' }),
];

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    state.calls.push({ cmd, project: args.project ?? args.projectPath });
    switch (cmd) {
      case 'get_workspace':
        return { hostId: 'h', root: '/p', groups: [], projects: [
          { projectId: 'alfa', name: 'Alfa', path: A, groupId: null, archived: false },
          { projectId: 'beta', name: 'Beta', path: B, groupId: null, archived: false },
        ] };
      case 'session_list': return JSON.parse(JSON.stringify(state.sessions[args.project] ?? []));
      case 'recent_sessions': return JSON.parse(JSON.stringify(state.recents));
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'home_summary': case 'home_activity': case 'git_log': case 'list_dir': case 'services_list':
      case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'inbox_list':
      case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links':
      case 'coolify_links_list': case 'session_history': case 'provider_health':
        return [];
      default:
        return null;
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (fn()) return; await wait(20); }
  throw new Error('Timeout: ' + msg);
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

(async () => {
  try {
    reportPhase('entry_started');
    const [{ render }, { appState, appActions }, { RealBackend }, { createApp }, { Home }] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Home.tsx'),
    ]);
    await appActions.loadWorkspace();
    assert(appState.activeProject === A, 'proyecto activo inicial A (es ' + appState.activeProject + ')');
    const app = createApp(new RealBackend());
    await app.boot();
    reportPhase('boot_done');

    // #302: dos cargas simultáneas de Inicio (arranque + onMount) comparten home_summary.
    const resumenes = () => state.calls.filter(c => c.cmd === 'home_summary').length;
    const antes = resumenes();
    await Promise.all([appActions.loadHome([A, B], A), appActions.loadHome([A, B], A)]);
    assert(resumenes() === antes + 1, 'una sola home_summary para dos cargas simultáneas (' + (resumenes() - antes) + ')');
    await appActions.loadHome([A, B], A);
    assert(resumenes() === antes + 2, 'terminada la anterior, una carga nueva vuelve a pedirla');

    const root = document.getElementById('root')!;
    render(() => <Home app={app} />, root);
    const board = () => root.querySelector('.hv-board') as HTMLElement;
    const col = (label: string) => root.querySelector('.hv-col[aria-label="' + label + '"]') as HTMLElement;
    const card = (sid: string) => root.querySelector('.hv-card[data-session="' + sid + '"]') as HTMLButtonElement | null;
    const colOf = (sid: string) => card(sid)?.closest('.hv-col')?.getAttribute('aria-label') ?? null;
    const reason = (sid: string) => card(sid)?.querySelector('.hv-reason')?.textContent?.trim() ?? '';
    const mark = (sid: string) => card(sid)?.querySelector('.mark')?.getAttribute('aria-label') ?? '';
    const visible = () => [...root.querySelectorAll('.hv-card')].map(c => c.getAttribute('data-session')).sort();
    const columns = () => [...root.querySelectorAll('.hv-col')].map(c => c.getAttribute('aria-label'));
    // CA-10 · UX-43: el punto de una columna solo respira si hay algo en ella.
    const puntos = () => [...root.querySelectorAll('.hv-col')].map(c => ({
      col: c.getAttribute('aria-label'), n: c.querySelector('.hv-num')?.textContent?.trim(),
      quieto: c.querySelector('.hv-col-head .hv-dot')?.classList.contains('quieto') }));
    const puntosVeraces = (paso: string) => {
      for (const p of puntos()) assert(p.quieto === (p.n === '0'), paso + ': ' + p.col + ' con ' + p.n + ' y quieto=' + p.quieto);
    };

    // 1. Dos proyectos y varias sesiones, cada una en su columna real.
    await waitUntil(() => !!card('13') && !!card('1'), 'tarjetas de A y B montadas');
    const shell = root.querySelector('.hv')!;
    assert(colOf('1') === 'En ejecución', 'A·1 en ejecución (' + colOf('1') + ')');
    assert(colOf('2') === 'Pendiente', 'A·2 pendiente (' + colOf('2') + ')');
    assert(colOf('3') === 'Completado', 'A·3 completado (' + colOf('3') + ')');
    assert(colOf('11') === 'En ejecución', 'B·11 en ejecución');
    assert(colOf('12') === 'Atención' && colOf('13') === 'Atención', 'B·12 y B·13 en atención');
    assert(card('1')!.dataset.project === A && card('12')!.dataset.project === B, 'cada tarjeta conserva su proyecto dueño');
    assert(card('12')!.textContent!.includes('Beta') && card('1')!.textContent!.includes('Alfa'), 'la tarjeta nombra su proyecto');
    assert(root.querySelectorAll('.hv-card').length === 6, 'sin duplicar sesiones canónicas y recientes');
    puntosVeraces('inicial');
    reportPhase('initial_ok');

    // 2. Cambios reales en vivo, sin recargar ni volver a montar Inicio.
    appActions.setSendError('2', true);
    await waitUntil(() => colOf('2') === 'Atención', 'A·2 pasa a atención por error de envío');
    appActions.addPendingPermission({ requestId: 'r1', sessionId: '1', toolName: 'Bash', summary: 'rm -rf build', scope: 'once', receivedAt: new Date().toISOString() });
    await waitUntil(() => colOf('1') === 'Atención', 'A·1 pasa a atención por permiso');
    state.sessions[A][2].status = 'trabajando';
    await appActions.refreshSessions();
    await waitUntil(() => colOf('3') === 'En ejecución', 'A·3 vuelve a ejecución tras sessions-changed');
    state.recents = state.recents.map(r => r.sessionId === 11 ? { ...r, running: false, closed: true } : r);
    await appActions.loadHome([A, B], appState.activeProject);
    await waitUntil(() => colOf('11') === 'Completado', 'B·11 completa tras refrescar recientes');
    assert(root.querySelector('.hv') === shell && shell.isConnected, 'Inicio no se vuelve a montar');
    reportPhase('live_ok');

    // 3. Error, permiso y pausa comparten columna pero se distinguen por texto e indicador.
    for (const sid of ['1', '2', '12', '13']) assert(colOf(sid) === 'Atención', sid + ' en atención');
    assert(card('2')!.dataset.attention === 'error' && /error/i.test(reason('2')) && mark('2') === 'error', 'A·2 error: ' + reason('2') + ' / ' + mark('2'));
    assert(card('13')!.dataset.attention === 'error' && /^Error · /.test(reason('13')) && mark('13') === 'error', 'B·13 error: ' + reason('13'));
    assert(card('1')!.dataset.attention === 'permiso' && /permiso/i.test(reason('1')) && mark('1') === 'waiting', 'A·1 permiso: ' + reason('1') + ' / ' + mark('1'));
    assert(card('12')!.dataset.attention === 'pausa' && /pausa/i.test(reason('12')) && mark('12') === 'blocked', 'B·12 pausa: ' + reason('12') + ' / ' + mark('12'));
    assert(new Set([reason('2'), reason('1'), reason('12')]).size === 3, 'motivos distintos sin depender del color');
    reportPhase('attention_ok');

    // 4. Filtros por proyecto, estado y búsqueda; las cuatro columnas se mantienen.
    const pick = (label: string, value: string) => {
      const el = root.querySelector('select[aria-label="' + label + '"]') as HTMLSelectElement;
      el.value = value; el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const search = (value: string) => {
      const el = root.querySelector('input[aria-label="Buscar sesiones"]') as HTMLInputElement;
      el.value = value; el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const width = board().getBoundingClientRect().width;
    pick('Filtrar proyecto', B);
    await waitUntil(() => visible().join() === '11,12,13', 'filtro proyecto B: ' + visible().join());
    pick('Filtrar estado', 'attention');
    await waitUntil(() => visible().join() === '12,13', 'B + atención: ' + visible().join());
    assert(puntos().some(p => p.n === '0'), 'con el filtro hay columnas vacías: ' + JSON.stringify(puntos()));
    puntosVeraces('B + atención');
    assert(columns().join() === 'Pendiente,En ejecución,Atención,Completado', 'las cuatro columnas siguen montadas');
    assert(Math.abs(board().getBoundingClientRect().width - width) < 1, 'el tablero no cambia de ancho al filtrar');
    pick('Filtrar proyecto', 'all');
    search('login');
    await waitUntil(() => visible().join() === '2', 'búsqueda «login» + atención: ' + visible().join());
    search('beta');
    await waitUntil(() => visible().join() === '12,13', 'búsqueda por proyecto: ' + visible().join());
    search('');
    pick('Filtrar estado', 'all');
    await waitUntil(() => visible().length === 6, 'sin filtros vuelven las seis tarjetas');
    reportPhase('filters_ok');

    // 5. Clic en una tarjeta de B abre su sesión en B sin mezclar recursos de A.
    card('12')!.click();
    await waitUntil(() => appState.activeProject === B && app.projectId() === B && app.sessionId() === '12' && !app.home(), 'abre B·12 en B ('
      + appState.activeProject + ' / ' + app.projectId() + ' / ' + app.sessionId() + ')', 5000);
    assert(app.w.sessions.every(s => s.projectId === B), 'el mundo activo sólo contiene sesiones de B');
    assert(state.calls.some(c => c.cmd === 'session_list' && c.project === B), 'se cargan las sesiones de B');
    // Y de vuelta: una tarjeta de A abre su sesión en A.
    await waitUntil(() => !!card('2'), 'A·2 sigue visible tras cambiar a B');
    card('2')!.click();
    await waitUntil(() => appState.activeProject === A && app.projectId() === A && app.sessionId() === '2', 'abre A·2 en A', 5000);
    assert(app.w.sessions.every(s => s.projectId === A), 'el mundo activo sólo contiene sesiones de A');
    reportPhase('open_ok');

    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    reportPhase('cases_failed', err?.message || String(err));
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test('Home.tsx montado en Chromium real: Kanban global con dos proyectos, cambios en vivo, filtros, atención y apertura de la sesión dueña',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Home Kanban Mount Harness',
      reportTimeoutMs: 20_000,
      rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
