import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// RF-01 / UX-36 / UX-43 / #405: monta el Home.tsx real (lista por grupos: Te esperan, En marcha,
// En reposo, Hecho plegado) con createApp + RealBackend + appActions sobre un IPC Tauri controlado.
const HARNESS_TSX = `
import { waitUntil } from '/tests/waitUntil.ts';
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

    const row = (sid: string) => root.querySelector('.se[data-session="' + sid + '"]') as HTMLButtonElement | null;
    const groupOf = (sid: string) => row(sid)?.closest('.in-grupo')?.getAttribute('aria-label') ?? null;
    const reason = (sid: string) => row(sid)?.querySelector('.mo')?.textContent?.trim() ?? '';
    const statusLabel = (sid: string) => row(sid)?.querySelector('.est')?.getAttribute('aria-label') ?? '';
    const visible = () => [...root.querySelectorAll('.se[data-session]')].map(c => c.getAttribute('data-session')).sort();
    const groups = () => [...root.querySelectorAll('.in-grupo')].map(g => g.getAttribute('aria-label'));
    const doneToggle = () => root.querySelector('.in-grupo[data-group="done"] button.hg') as HTMLButtonElement | null;

    // 1. Dos proyectos y varias sesiones, cada una en su grupo; Hecho empieza plegado.
    await waitUntil(() => !!row('13') && !!row('1') && !!doneToggle(), 'filas de A y B montadas');
    const shell = root.querySelector('.in')!;
    assert(groups().join(',') === 'Te esperan,En marcha,En reposo,Hecho', 'orden de grupos: ' + groups().join(','));
    assert(doneToggle()!.getAttribute('aria-expanded') === 'false', 'Hecho empieza plegado');
    assert(!row('3'), 'A·3 no es visible mientras Hecho está plegado');
    doneToggle()!.click();
    await waitUntil(() => !!row('3'), 'Hecho se despliega al pulsar');
    assert(groupOf('1') === 'En marcha', 'A·1 en marcha (' + groupOf('1') + ')');
    assert(groupOf('2') === 'En reposo', 'A·2 en reposo (' + groupOf('2') + ')');
    assert(groupOf('3') === 'Hecho', 'A·3 en Hecho (' + groupOf('3') + ')');
    assert(groupOf('11') === 'En marcha', 'B·11 en marcha');
    assert(groupOf('12') === 'Te esperan' && groupOf('13') === 'Te esperan', 'B·12 y B·13 en Te esperan');
    assert(row('1')!.dataset.project === A && row('12')!.dataset.project === B, 'cada fila conserva su proyecto dueño');
    assert(row('12')!.textContent!.includes('Beta') && row('1')!.textContent!.includes('Alfa'), 'la fila nombra su proyecto');
    assert(root.querySelectorAll('.se[data-session]').length === 6, 'sin duplicar sesiones canónicas y recientes');
    reportPhase('initial_ok');

    // 2. Cambios reales en vivo, sin recargar ni volver a montar Inicio.
    appActions.setSendError('2', true);
    await waitUntil(() => groupOf('2') === 'Te esperan', 'A·2 pasa a Te esperan por error de envío');
    appActions.addPendingPermission({ requestId: 'r1', sessionId: '1', toolName: 'Bash', summary: 'rm -rf build', scope: 'once', receivedAt: new Date().toISOString() });
    await waitUntil(() => groupOf('1') === 'Te esperan', 'A·1 pasa a Te esperan por permiso');
    state.sessions[A][2].status = 'trabajando';
    await appActions.refreshSessions();
    await waitUntil(() => groupOf('3') === 'En marcha', 'A·3 vuelve a En marcha tras sessions-changed');
    state.recents = state.recents.map(r => r.sessionId === 11 ? { ...r, running: false, closed: true } : r);
    await appActions.loadHome([A, B], appState.activeProject);
    await waitUntil(() => groupOf('11') === 'Hecho', 'B·11 pasa a Hecho tras refrescar recientes');
    assert(root.querySelector('.in') === shell && shell.isConnected, 'Inicio no se vuelve a montar');
    reportPhase('live_ok');

    // 3. Error, permiso y pausa comparten grupo pero se distinguen por texto e indicador.
    for (const sid of ['1', '2', '12', '13']) assert(groupOf(sid) === 'Te esperan', sid + ' en Te esperan');
    assert(row('2')!.dataset.attention === 'error' && /error/i.test(reason('2')) && statusLabel('2') === 'error', 'A·2 error: ' + reason('2') + ' / ' + statusLabel('2'));
    assert(row('13')!.dataset.attention === 'error' && /^Error · /.test(reason('13')) && statusLabel('13') === 'error', 'B·13 error: ' + reason('13'));
    assert(row('1')!.dataset.attention === 'permiso' && /permiso/i.test(reason('1')) && statusLabel('1') === 'te espera', 'A·1 permiso: ' + reason('1') + ' / ' + statusLabel('1'));
    assert(row('12')!.dataset.attention === 'pausa' && /pausa/i.test(reason('12')) && statusLabel('12') === 'te espera', 'B·12 pausa: ' + reason('12'));
    assert(new Set([reason('2'), reason('1'), reason('12')]).size === 3, 'motivos distintos sin depender del color');
    reportPhase('attention_ok');

    // 4. Filtros: se abren al pulsar su icono y filtran por proyecto y texto.
    assert(!root.querySelector('[data-home-filters="true"]'), 'los filtros empiezan cerrados');
    (root.querySelector('button[aria-label="Filtrar"]') as HTMLButtonElement).click();
    await waitUntil(() => !!root.querySelector('[data-home-filters="true"]'), 'filtros abiertos');
    const pickProject = async (name: string) => {
      (root.querySelector('button[aria-label="Filtrar proyecto"]') as HTMLButtonElement).click();
      await waitUntil(() => !!root.querySelector('.in-pop[aria-label="Proyectos"]'), 'menú de proyectos');
      const btn = [...root.querySelectorAll('.in-pop[aria-label="Proyectos"] button')].find(b => b.textContent?.trim() === name) as HTMLButtonElement;
      assert(!!btn, 'opción de proyecto ' + name);
      btn.click();
    };
    const search = (value: string) => {
      const el = root.querySelector('input[aria-label="Filtrar sesiones por texto"]') as HTMLInputElement;
      el.value = value; el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await pickProject('Beta');
    await waitUntil(() => visible().join() === '11,12,13', 'filtro proyecto B: ' + visible().join());
    search('beta');
    await waitUntil(() => visible().join() === '11,12,13', 'B + búsqueda por su nombre: ' + visible().join());
    search('');
    await pickProject('Todos los proyectos');
    search('login');
    await waitUntil(() => visible().join() === '2', 'búsqueda «login»: ' + visible().join());
    search('beta');
    await waitUntil(() => visible().join() === '11,12,13', 'búsqueda por proyecto: ' + visible().join());
    (root.querySelector('button[aria-label="Quitar filtros"]') as HTMLButtonElement).click();
    await waitUntil(() => visible().length === 6 && !root.querySelector('[data-home-filters="true"]'), 'quitar filtros devuelve las seis filas y cierra la barra');
    reportPhase('filters_ok');

    // 5. Clic en una fila de B abre su sesión en B sin mezclar recursos de A.
    row('12')!.click();
    await waitUntil(() => appState.activeProject === B && app.projectId() === B && app.sessionId() === '12' && !app.home(), 'abre B·12 en B ('
      + appState.activeProject + ' / ' + app.projectId() + ' / ' + app.sessionId() + ')', 5000);
    assert(app.w.sessions.every(s => s.projectId === B), 'el mundo activo sólo contiene sesiones de B');
    assert(state.calls.some(c => c.cmd === 'session_list' && c.project === B), 'se cargan las sesiones de B');
    await waitUntil(() => !!row('2'), 'A·2 sigue visible tras cambiar a B');
    row('2')!.click();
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

test('Home.tsx montado en Chromium real: lista por grupos con dos proyectos, cambios en vivo, filtros, atención y apertura de la sesión dueña',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Home Lista Mount Harness',
      reportTimeoutMs: 20_000,
      rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
