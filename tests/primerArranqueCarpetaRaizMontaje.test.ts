import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// Issue #171 / #405: monta la interfaz real de Inicio y lateral (Home + Sidebar + avisos de appState)
// en Chromium con el núcleo Tauri simulado para verificar el primer arranque sin proyectos (barra
// «Proyecto» abierta directamente) y la elección de la carpeta raíz: estado inicial vacío,
// cancelación, error al elegir, error al guardar y éxito.
const HARNESS_TSX = `
import { waitUntil } from '/tests/waitUntil.ts';
const RAIZ = '/proyectos/estudio';
const PROYECTOS = [
  { projectId: 'alfa', name: 'Alfa', path: RAIZ + '/alfa', groupId: null, archived: false },
  { projectId: 'beta', name: 'Beta', path: RAIZ + '/beta', groupId: null, archived: false },
];

const state = {
  root: null as string | null,
  projects: [] as typeof PROYECTOS,
  dialogCalls: [] as Array<Record<string, unknown>>,
  setRootCalls: [] as string[],
  dialogHandler: async (_args: Record<string, unknown>): Promise<string | null> => null,
  setRootHandler: async (path: string) => {
    state.root = path;
    return { hostId: 'h', root: state.root, groups: [], projects: JSON.parse(JSON.stringify(state.projects)) };
  },
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'get_workspace':
        return { hostId: 'h', root: state.root, groups: [], projects: JSON.parse(JSON.stringify(state.projects)) };
      case 'default_root':
        return '/Users/demo/repositorios';
      case 'plugin:dialog|open':
        state.dialogCalls.push(args ?? {});
        return await state.dialogHandler(args ?? {});
      case 'set_root':
        state.setRootCalls.push(args?.path);
        return await state.setRootHandler(args?.path);
      case 'plugin:window|is_maximized':
        return false;
      case 'task_flow':
        return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'git_status':
        return { branch: 'main', dirty: false, ahead: 0, behind: 0, changes: [] };
      case 'git_branch_inventory':
        return { current: 'main', branches: [] };
      case 'tools_status':
        return [];
      case 'agent_connect_status':
        return [];
      case 'github_account':
      case 'github_login_status':
        return null;
      case 'session_list': case 'recent_sessions': case 'home_summary': case 'home_activity':
      case 'git_log': case 'list_dir': case 'services_list': case 'jev_decisions_list':
      case 'context_manifests_list': case 'design_list': case 'inbox_list': case 'brain_search':
      case 'brain_inferences': case 'brain_memory_links': case 'brain_links': case 'coolify_links_list':
      case 'session_history': case 'provider_health': case 'providers_status':
        return [];
      default:
        return null;
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

(async () => {
  try {
    reportPhase('entry_started');
    const [{ For }, { render }, { appState, appActions }, { RealBackend }, { createApp }, { Home }, { Sidebar }] = await Promise.all([
      import('solid-js'),
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Home.tsx'),
      import('/src/next3/views/Sidebar.tsx'),
    ]);

    appActions.setNativeRuntime(true);
    await appActions.loadWorkspace();
    const app = createApp(new RealBackend());
    await app.boot();
    reportPhase('boot_done');

    const root = document.getElementById('root')!;
    render(() => (
      <div class="desk at-home">
        <Sidebar app={app} />
        <Home app={app} />
        <div class="toasts" aria-live="polite">
          <For each={appState.toasts}>{x => (
            <div class={'toast glass ' + (x.kind === 'error' ? 'bad' : x.kind)} role={x.kind === 'error' ? 'alert' : undefined}>
              <b>{x.message}</b>
              <button aria-label="Cerrar aviso" onClick={() => appActions.dismissToast(x.id)}>×</button>
            </div>
          )}</For>
        </div>
      </div>
    ), root);

    const pickRootButton = () =>
      root.querySelector('button[data-pick-root="true"]') as HTMLButtonElement | null;
    const projectStat = () =>
      root.querySelector('.in-title')?.getAttribute('data-n')?.match(/(\\d+) proyectos?/)?.[1] ?? '';
    const sidebarProjectNames = () =>
      [...root.querySelectorAll('aside.side section.proj .pname')].map(el => el.textContent?.trim() ?? '');
    const alertToasts = () =>
      [...root.querySelectorAll('.toasts .toast[role="alert"]')].map(el => el.textContent?.trim() ?? '');
    const allToasts = () =>
      [...root.querySelectorAll('.toasts .toast')].map(el => ({
        text: el.textContent?.trim() ?? '',
        bad: el.classList.contains('bad'),
        ok: el.classList.contains('ok'),
      }));

    // 1. Primer arranque sin proyectos: Inicio abre la barra «Proyecto» directamente y no inventa proyectos.
    await waitUntil(() => !!root.querySelector('.in') && !!root.querySelector('[data-proyecto-barra="true"]'), 'Inicio sin proyectos con barra montada');
    const initialBtn = pickRootButton();
    assert(!!initialBtn && !initialBtn.disabled, 'aparece la acción para elegir la carpeta de proyectos');
    assert(projectStat() === '0', 'contador de proyectos en 0 (es ' + projectStat() + ')');
    assert(root.querySelectorAll('.se[data-session]').length === 0, 'no hay sesiones inventadas');
    assert(sidebarProjectNames().length === 0, 'el lateral no inventa proyectos: ' + sidebarProjectNames().join(','));
    assert(root.querySelector('aside.side .side-empty')?.textContent?.includes('Añade un proyecto'), 'el lateral dice cómo añadir el primer proyecto');
    assert(!!root.querySelector('aside.side button[aria-label="Añadir proyecto"]'), 'el lateral permite añadir un proyecto');
    assert(appState.root === null && appState.projects.length === 0, 'el estado empieza sin raíz ni proyectos');
    assert(allToasts().length === 0, 'sin avisos al arrancar vacío');
    reportPhase('first_run_ok');

    // 2. Cancelar el diálogo: nada cambia, sin aviso de error, y se puede volver a intentar.
    state.dialogHandler = async () => null;
    pickRootButton()!.click();
    await waitUntil(() => state.dialogCalls.length === 1, 'se abrió el selector de carpeta');
    await wait(80);
    assert((state.dialogCalls[0] as any)?.options?.directory === true, 'el selector pide una carpeta (directory: true)');
    assert(state.setRootCalls.length === 0, 'cancelar no invoca set_root');
    assert(!!root.querySelector('[data-proyecto-barra="true"]'), 'sigue la barra abierta sin proyectos tras cancelar');
    assert(projectStat() === '0' && sidebarProjectNames().length === 0 && appState.root === null, 'nada cambia tras cancelar');
    assert(allToasts().length === 0 && alertToasts().length === 0, 'cancelar no muestra avisos de error: ' + JSON.stringify(allToasts()));
    reportPhase('cancel_ok');

    // 3. Error al elegir la carpeta: se informa con su causa, no aparenta éxito y se puede reintentar.
    state.dialogHandler = async () => { throw 'El selector del sistema no respondió'; };
    pickRootButton()!.click();
    await waitUntil(() => state.dialogCalls.length === 2 && alertToasts().length === 1, 'reintento tras cancelar muestra alerta del selector');
    assert(alertToasts()[0].includes('No se pudo usar la carpeta'), 'aviso claro de fallo del selector: ' + alertToasts()[0]);
    assert(alertToasts()[0].includes('El selector del sistema no respondió'), 'incluye la causa del selector: ' + alertToasts()[0]);
    assert(allToasts().every(t => !t.ok), 'no muestra aviso de éxito al fallar el selector');
    assert(state.setRootCalls.length === 0, 'no intenta guardar raíz si el selector falla');
    assert(!!root.querySelector('[data-proyecto-barra="true"]') && projectStat() === '0' && sidebarProjectNames().length === 0 && appState.root === null, 'sigue sin proyectos tras error del selector');
    (root.querySelector('.toasts button[aria-label="Cerrar aviso"]') as HTMLButtonElement).click();
    await waitUntil(() => allToasts().length === 0, 'se cierra el aviso del error del selector');
    reportPhase('dialog_error_ok');

    // 4. Error al guardar la carpeta: se informa con su causa, no aparenta éxito y se puede reintentar.
    state.dialogHandler = async () => '/carpeta/sin-permiso';
    state.setRootHandler = async () => { throw 'Permiso denegado al leer la carpeta'; };
    pickRootButton()!.click();
    await waitUntil(() => state.dialogCalls.length === 3 && alertToasts().length === 1, 'reintento tras error del selector muestra alerta al guardar');
    assert(state.setRootCalls.length === 1 && state.setRootCalls[0] === '/carpeta/sin-permiso', 'intentó guardar la ruta elegida');
    assert(alertToasts()[0].includes('No se pudo usar la carpeta'), 'aviso claro al fallar el guardado: ' + alertToasts()[0]);
    assert(alertToasts()[0].includes('Permiso denegado al leer la carpeta'), 'incluye la causa del guardado: ' + alertToasts()[0]);
    assert(allToasts().every(t => !t.ok), 'no aparenta éxito al fallar set_root');
    assert(!!root.querySelector('[data-proyecto-barra="true"]') && projectStat() === '0' && sidebarProjectNames().length === 0 && appState.root === null, 'sigue sin proyectos tras error al guardar');
    (root.querySelector('.toasts button[aria-label="Cerrar aviso"]') as HTMLButtonElement).click();
    await waitUntil(() => allToasts().length === 0, 'se cierra el aviso del error al guardar');
    reportPhase('save_error_ok');

    // 5. Éxito al reintentar: se guarda la carpeta elegida y aparecen sus proyectos en Inicio y lateral.
    state.dialogHandler = async () => RAIZ;
    state.setRootHandler = async (path: string) => {
      state.root = path;
      state.projects = PROYECTOS;
      return { hostId: 'h', root: state.root, groups: [], projects: JSON.parse(JSON.stringify(state.projects)) };
    };
    pickRootButton()!.click();
    await waitUntil(
      () => !root.querySelector('[data-proyecto-barra="true"]') && !!root.querySelector('.inc') && sidebarProjectNames().length === 2 && !appState.loading,
      'aparecen los proyectos de la carpeta elegida y termina la carga del espacio de trabajo',
      6000,
    );
    assert(state.dialogCalls.length === 4, 'el reintento tras el error volvió a abrir el selector');
    assert(state.setRootCalls.length === 2 && state.setRootCalls[1] === RAIZ, 'se guardó la carpeta elegida en el núcleo');
    assert(appState.root === RAIZ, 'appState.root refleja la carpeta guardada');
    assert(projectStat() === '2', 'Inicio cuenta los 2 proyectos cargados (es ' + projectStat() + ')');
    // Abrimos el filtro para comprobar las opciones reales de proyecto.
    (root.querySelector('button[aria-label="Filtrar"]') as HTMLButtonElement).click();
    await waitUntil(() => !!root.querySelector('button[aria-label="Filtrar proyecto"]'), 'filtro de proyectos visible');
    (root.querySelector('button[aria-label="Filtrar proyecto"]') as HTMLButtonElement).click();
    await waitUntil(() => !!root.querySelector('.in-pop[aria-label="Proyectos"]'), 'menú de proyectos visible');
    const filterOptions = [...root.querySelectorAll('.in-pop[aria-label="Proyectos"] button')].map(b => b.textContent?.trim() ?? '');
    assert(filterOptions.join('|') === 'Todos los proyectos|Alfa|Beta', 'el filtro de Inicio lista los proyectos reales: ' + filterOptions.join('|'));
    assert(sidebarProjectNames().join('|') === 'Alfa|Beta', 'el lateral muestra los proyectos de la carpeta: ' + sidebarProjectNames().join('|'));
    assert(!root.querySelector('aside.side .side-empty')?.textContent?.includes('Añade un proyecto'), 'desaparece el aviso vacío del lateral');
    assert(alertToasts().length === 0 && allToasts().every(t => !t.bad), 'sin avisos de error tras elegir correctamente');
    reportPhase('success_ok');

    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    reportPhase('cases_failed', err?.message || String(err));
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test('Primer arranque sin proyectos y elección de carpeta raíz en Home/Sidebar: vacío, cancelar, errores y éxito', {
  skip: !hasChromium(),
  timeout: 90_000,
}, async () => {
  const result = await runBrainMountHarness({
    entrySource: HARNESS_TSX,
    title: 'Primer arranque y carpeta raíz',
    reportTimeoutMs: 25_000,
    rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
  });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});
