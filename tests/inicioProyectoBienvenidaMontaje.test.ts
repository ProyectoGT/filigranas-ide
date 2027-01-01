import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// Issue #405: pruebas montadas en Chromium real de la barra única «Proyecto»,
// la bienvenida, los accesos (+ lateral, ⌘K, ⌘⇧P, Ajustes -> Modelos) y ambos temas (claro y oscuro).
const BARRA_HARNESS_TSX = `
import { waitUntil } from '/tests/waitUntil.ts';

const ROOT = '/Users/demo/repositorios';
const state = {
  root: ROOT as string | null,
  projects: [
    { projectId: 'p1', name: 'calaix', path: ROOT + '/calaix', groupId: null, archived: false },
  ],
  ghInstalled: false,
  ghAccount: null as { login: string; name: string | null; avatarUrl: string; profileUrl: string } | null,
  ghLoginState: null as any,
  agentSteps: [] as any[],
  repos: [
    { owner: 'ProyectoGT', name: 'calaix', private: false, pushedAt: new Date(Date.now() - 3600_000).toISOString() },
    { owner: 'ProyectoGT', name: 'filigranas-ide', private: true, pushedAt: new Date(Date.now() - 7200_000).toISOString() },
    { owner: 'BilalGates', name: 'bitacola', private: false, pushedAt: new Date(Date.now() - 86400_000).toISOString() },
  ],
  remotes: [
    { path: ROOT + '/calaix', owner: 'ProyectoGT', name: 'calaix' },
  ],
  cloneCancelCalls: 0,
  cloneDeferred: null as null | { resolve: (v: any) => void; reject: (e: any) => void },
  cloneShouldFail: false,
  listeners: new Map<string, Set<(payload: any) => void>>(),
  calls: [] as { cmd: string; args: any }[],
};

const emitEvent = (name: string, payload: any) => {
  state.listeners.get(name)?.forEach((fn) => fn(payload));
};

let cbId = 1;
const callbacks = new Map<number, Function>();
(window as any).isTauri = true;
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener: () => {},
};
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: (fn: Function) => {
    const id = ++cbId;
    callbacks.set(id, fn);
    return id;
  },
  invoke: async (cmd: string, args: any = {}) => {
    state.calls.push({ cmd, args });
    switch (cmd) {
      case 'plugin:event|listen': {
        const cb = callbacks.get(args.handler);
        if (cb) {
          if (!state.listeners.has(args.event)) state.listeners.set(args.event, new Set());
          state.listeners.get(args.event)!.add((payload: any) => cb({ event: args.event, id: args.handler, payload }));
        }
        return args.handler;
      }
      case 'plugin:event|unlisten':
        return null;
      case 'get_workspace':
        return { hostId: 'h', root: state.root, groups: [], projects: JSON.parse(JSON.stringify(state.projects)) };
      case 'default_root':
        return ROOT;
      case 'tools_status':
        return [
          { id: 'claude', name: 'Claude Code', role: 'agente', installed: true, loggedIn: false, detail: '2.1', login: 'claude auth login' },
          { id: 'codex', name: 'Codex', role: 'agente', installed: true, loggedIn: true, detail: '0.1', login: 'codex login' },
          { id: 'opencode', name: 'OpenCode', role: 'agente', installed: false, loggedIn: false, detail: 'no instalada', login: 'opencode auth login' },
          { id: 'agy', name: 'Antigravity', role: 'agente', installed: false, loggedIn: null, detail: 'no instalada', login: 'agy acp --login' },
          { id: 'gh', name: 'GitHub', role: 'gh', installed: state.ghInstalled, loggedIn: !!state.ghAccount, account: state.ghAccount?.login ?? null, detail: 'gh', login: null },
        ];
      case 'agent_connect': {
        if (args.id === 'gh') {
          state.ghInstalled = true;
          state.agentSteps = [{ id: 'gh', phase: 'installing', message: null }];
          setTimeout(() => { state.agentSteps = [{ id: 'gh', phase: 'done', message: null }]; }, 80);
          return state.agentSteps[0];
        }
        const step = { id: args.id, phase: 'browser', message: null };
        state.agentSteps = [step];
        return step;
      }
      case 'agent_connect_status':
        return JSON.parse(JSON.stringify(state.agentSteps));
      case 'agent_connect_cancel':
        state.agentSteps = [{ id: args.id, phase: 'cancelled', message: null }];
        return null;
      case 'github_account':
        return state.ghAccount;
      case 'github_login_start':
        state.ghLoginState = { state: 'waiting', code: 'WDJB-MJHT' };
        return state.ghLoginState;
      case 'github_login_status':
        return state.ghLoginState;
      case 'github_login_open':
        state.ghAccount = { login: 'BilalGates', name: 'Bilal', avatarUrl: '', profileUrl: 'https://github.com/BilalGates' };
        state.ghLoginState = { state: 'complete' };
        return null;
      case 'github_login_cancel':
        state.ghLoginState = { state: 'cancelled' };
        return null;
      case 'github_repos':
        return JSON.parse(JSON.stringify(state.repos));
      case 'project_remotes':
        return JSON.parse(JSON.stringify(state.remotes));
      case 'browse_folders': {
        if (args.path === '~/') {
          return [
            { name: 'dev', path: '/Users/demo/dev', repo: false },
            { name: 'notas', path: '/Users/demo/notas', repo: false },
          ];
        }
        if (args.path === '~/dev/') {
          return [
            { name: 'tienda-api', path: '/Users/demo/dev/tienda-api', repo: true },
            { name: 'suelta', path: '/Users/demo/dev/suelta', repo: false },
          ];
        }
        throw 'esa carpeta no existe';
      }
      case 'create_project': {
        const path = ROOT + '/' + args.name;
        state.projects.push({ projectId: 'p-' + args.name, name: args.name, path, groupId: null, archived: false });
        return { hostId: 'h', root: ROOT, groups: [], projects: JSON.parse(JSON.stringify(state.projects)), path };
      }
      case 'project_open_folder': {
        if (String(args.path).includes('suelta')) throw 'esa carpeta no es un repositorio de Git';
        const name = String(args.path).split('/').pop()!;
        if (!state.projects.some(p => p.path === args.path)) {
          state.projects.push({ projectId: 'ext-' + name, name, path: args.path, groupId: null, archived: false });
        }
        return { hostId: 'h', root: ROOT, groups: [], projects: JSON.parse(JSON.stringify(state.projects)), path: args.path };
      }
      case 'project_clone': {
        return await new Promise((resolve, reject) => {
          state.cloneDeferred = { resolve, reject };
          setTimeout(() => emitEvent('project-clone', { phase: 'receiving', percent: 56 }), 30);
        });
      }
      case 'project_clone_cancel':
        state.cloneCancelCalls++;
        state.cloneDeferred?.reject('cancelado');
        state.cloneDeferred = null;
        return null;
      case 'provider_health':
        return [
          { id: 'codex', connected: true, message: 'OK', quotaModel: 'gpt-5' },
          { id: 'claude', connected: false, message: 'Sin sesión', quotaModel: null },
        ];
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'git_status': return { branch: 'main', ahead: 0, behind: 0, changes: [] };
      case 'session_list': case 'recent_sessions': case 'home_summary': case 'home_activity':
      case 'git_log': case 'list_dir': case 'services_list': case 'jev_decisions_list':
      case 'context_manifests_list': case 'design_list': case 'inbox_list': case 'brain_search':
      case 'brain_inferences': case 'brain_memory_links': case 'brain_links': case 'coolify_links_list':
      case 'session_history':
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
    const [{ render }, { appState, appActions }, { RealBackend }, { createApp }, { Desk }, { resetConexiones }] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Desk.tsx'),
      import('/src/next3/data/conexiones.ts'),
      import('/src/next3/styles.css'),
      import('/src/next3/pulido.css'),
      import('/src/next3/hilos.css'),
      import('/src/next3/inicio.css'),
    ]);
    resetConexiones();
    appActions.setNativeRuntime(true);
    await appActions.loadWorkspace();
    const app = createApp(new RealBackend());
    await app.boot();
    const root = document.getElementById('root')!;
    const dispose = render(() => <Desk app={app} />, root);

    // 1. Abrir la barra con ⌘⇧P y comprobar altura (~48 px) y letra (16 px) + opacidad en claro y oscuro.
    await waitUntil(() => !!root.querySelector('.in'), 'Inicio montado');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await waitUntil(() => !!root.querySelector('[data-proyecto-barra="true"] .gb input'), 'barra Proyecto abierta con ⌘⇧P');

    const checkThemeOpacity = (theme: 'claro' | 'noche') => {
      app.setTheme(theme);
      document.documentElement.dataset.fil = theme;
      const gb = root.querySelector('.gb') as HTMLElement;
      const inp = root.querySelector('.gb input') as HTMLInputElement;
      const h = gb.getBoundingClientRect().height;
      const fs = parseFloat(getComputedStyle(inp).fontSize);
      const bg = getComputedStyle(gb).backgroundColor;
      assert(h >= 44 && h <= 52, theme + ': altura de barra debe ser ~48px (es ' + h + ')');
      assert(fs === 16, theme + ': letra de la barra debe ser 16px (es ' + fs + ')');
      assert(!bg.includes('rgba(') || bg.endsWith(', 1)'), theme + ': barra sin transparencia (' + bg + ')');
    };
    checkThemeOpacity('claro');
    checkThemeOpacity('noche');
    reportPhase('geometry_themes_ok');

    // 2. Conectar GitHub cuando falta gh: instala gh antes, pide código y al completar carga repos y filtro por org.
    await waitUntil(() => [...root.querySelectorAll('.gh1')].some(b => b.textContent?.includes('Conectar GitHub')), 'botón Conectar GitHub');
    (root.querySelector('.gh1') as HTMLButtonElement).click();
    await waitUntil(() => state.calls.some(c => c.cmd === 'agent_connect' && c.args.id === 'gh'), 'instala gh primero');
    await waitUntil(() => root.querySelector('[data-code="WDJB-MJHT"]'), 'muestra código WDJB-MJHT tras instalar gh', 4000);
    const openGhBtn = [...root.querySelectorAll('.cg button')].find(b => b.textContent?.includes('Copiar y abrir GitHub')) as HTMLButtonElement;
    openGhBtn.click();
    await waitUntil(() => root.querySelectorAll('.go button').length >= 3, 'aparece filtro por organización tras conectar GitHub', 4000);
    const orgButtons = [...root.querySelectorAll('.go button')].map(b => b.textContent?.trim());
    assert(orgButtons.join('|') === 'Todos|ProyectoGT|BilalGates', 'organizaciones: ' + orgButtons.join('|'));
    // Filtrar por BilalGates muestra bitacola
    ([...root.querySelectorAll('.go button')].find(b => b.textContent?.trim() === 'BilalGates') as HTMLButtonElement).click();
    await waitUntil(() => [...root.querySelectorAll('.gf')].length === 1 && root.querySelector('.gf')!.textContent!.includes('bitacola'), 'filtro por org BilalGates');
    ([...root.querySelectorAll('.go button')].find(b => b.textContent?.trim() === 'Todos') as HTMLButtonElement).click();
    reportPhase('github_flow_ok');

    // 3. Clonar con progreso y cancelar: error exacto 'cancelado' vuelve limpio a la barra conservando texto.
    const input = () => root.querySelector('.gb input') as HTMLInputElement;
    input().value = 'https://github.com/ProyectoGT/calaix.git';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    await waitUntil(() => !!root.querySelector('.gf.t-abrir'), 'un enlace al repositorio local lo ofrece para abrir');
    input().value = 'ProyectoGT/nuevo-repo';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    await waitUntil(() => !!root.querySelector('.gf.t-clonar'), 'fila Clonar para dueño/repo');
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => root.querySelector('[data-clone-phase]')?.textContent?.includes('Recibiendo 56 %'), 'progreso 56 % visible');
    (root.querySelector('.gp button[aria-label="Cancelar"]') as HTMLButtonElement).click();
    await waitUntil(() => !root.querySelector('[data-clone-progress]') && !!root.querySelector('.gb input'), 'vuelve a la barra tras cancelar');
    assert(state.cloneCancelCalls === 1, 'invocó project_clone_cancel');
    assert(input().value === 'ProyectoGT/nuevo-repo', 'conserva lo escrito tras cancelar');
    assert(!root.querySelector('.ge'), 'cancelar no muestra error');

    // 3b. Fallo real al clonar: muestra error, «Otra cuenta» y sugerencia parecida.
    input().value = 'ProyectoGT/calaxi';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => !!state.cloneDeferred, 'segundo clonado en curso');
    state.cloneDeferred!.reject('No existe, o esta cuenta no tiene acceso');
    state.cloneDeferred = null;
    await waitUntil(() => !!root.querySelector('.ge') && root.querySelector('.ge')!.textContent!.includes('Otra cuenta'), 'error y Otra cuenta visibles');
    assert(root.textContent!.includes('parecido'), 'sugiere repositorio parecido');
    reportPhase('clone_ok');

    // 4. Modo carpeta (~/): entra en ~/dev/ y abre tienda-api; el proyecto se selecciona y avisa «tienda-api, listo» con «Volver a Inicio».
    input().value = '~/';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    await waitUntil(() => [...root.querySelectorAll('.gf')].some(f => f.textContent?.includes('dev')), 'lista ~/');
    ([...root.querySelectorAll('.gf')].find(f => f.textContent?.includes('dev')) as HTMLButtonElement).click();
    await waitUntil(() => input().value === '~/dev/' && [...root.querySelectorAll('.gf')].some(f => f.textContent?.includes('tienda-api')), 'entra en ~/dev/');
    ([...root.querySelectorAll('.gf')].find(f => f.textContent?.includes('tienda-api')) as HTMLButtonElement).click();
    await waitUntil(() => !app.home() && app.projectId() === '/Users/demo/dev/tienda-api', 'abre proyecto externo y sale de Inicio');
    await waitUntil(() => root.querySelector('.avisos')?.textContent?.includes('tienda-api, listo') && root.querySelector('.avisos')?.textContent?.includes('Volver a Inicio'), 'aviso «tienda-api, listo» con «Volver a Inicio»');
    ([...root.querySelectorAll('.avisos button')].find(b => b.textContent?.trim() === 'Volver a Inicio') as HTMLButtonElement).click();
    await waitUntil(() => app.home(), 'Volver a Inicio regresa a Inicio');
    reportPhase('folder_open_ok');

    // 5. Crear proyecto desde el + de la barra lateral y comprobar acceso en ⌘K.
    (root.querySelector('aside.side button[aria-label="Añadir proyecto"]') as HTMLButtonElement).click();
    await waitUntil(() => !!root.querySelector('.gb input'), '+ lateral abre la barra');
    input().value = 'mi-web';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    await waitUntil(() => [...root.querySelectorAll('.gf.t-crear')].some(f => f.textContent?.includes('mi-web')), 'ofrece crear mi-web');
    (root.querySelector('.gf.t-crear') as HTMLButtonElement).click();
    await waitUntil(() => !app.home() && app.projectId() === ROOT + '/mi-web', 'crea y selecciona mi-web');
    assert(root.querySelector('.avisos')?.textContent?.includes('mi-web, listo'), 'aviso «mi-web, listo»');

    // 6. ⌘K incluye «Proyecto» y Ajustes -> Modelos ofrece Conectar / Instalar.
    app.setPalette(true);
    await waitUntil(() => [...root.querySelectorAll('.palette-list li')].some(li => li.textContent?.includes('Proyecto')), '⌘K incluye Proyecto');
    app.setPalette(false);
    app.setModes('settings', 'modelos');
    app.openTool('ajustes');
    await waitUntil(() => !!root.querySelector('[data-provider-row="claude"]') && !!root.querySelector('[data-provider-row="opencode"]'), 'Ajustes -> Modelos montado');
    const claudeBtn = root.querySelector('[data-provider-row="claude"] .prov-actions button.solid') as HTMLButtonElement;
    const ocBtn = root.querySelector('[data-provider-row="opencode"] .prov-actions button.solid') as HTMLButtonElement;
    assert(claudeBtn?.textContent?.trim() === 'Conectar', 'Claude ofrece Conectar');
    assert(ocBtn?.textContent?.trim() === 'Instalar', 'OpenCode ofrece Instalar');
    claudeBtn.click();
    await waitUntil(() => root.querySelector('[data-provider-row="claude"]')?.textContent?.includes('Termina en el navegador'), 'Ajustes muestra fase en curso');
    reportPhase('accesses_ok');

    dispose();
    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    reportPhase('failed', err?.message || String(err));
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

const BIENVENIDA_HARNESS_TSX = `
import { waitUntil } from '/tests/waitUntil.ts';

const ROOT = '/Users/demo/repositorios';
const state = {
  root: null as string | null,
  projects: [] as any[],
  adopted: null as null | { root: string; selected: string[] },
  claudeConnected: false,
  opencodePhase: null as string | null,
  steps: [] as any[],
};

let cbId = 1;
(window as any).isTauri = true;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'get_workspace':
        return { hostId: 'h', root: state.root, groups: [], projects: JSON.parse(JSON.stringify(state.projects)) };
      case 'default_root':
        return ROOT;
      case 'projects_in':
        return [
          { name: 'calaix', path: ROOT + '/calaix', branch: 'main', usedAt: 2000 },
          { name: 'bitacola', path: ROOT + '/bitacola', branch: 'main', usedAt: 1000 },
        ];
      case 'workspace_adopt': {
        state.adopted = { root: args.root, selected: args.selected };
        state.root = args.root;
        state.projects = args.selected.map((p: string, i: number) => ({ projectId: 'p' + i, name: p.split('/').pop(), path: p, groupId: null, archived: false }));
        return { hostId: 'h', root: state.root, groups: [], projects: JSON.parse(JSON.stringify(state.projects)) };
      }
      case 'tools_status':
        return [
          { id: 'claude', name: 'Claude Code', role: 'agente', installed: true, loggedIn: state.claudeConnected, detail: '2.1', login: 'claude auth login' },
          { id: 'codex', name: 'Codex', role: 'agente', installed: true, loggedIn: false, detail: '0.1', login: 'codex login' },
          { id: 'opencode', name: 'OpenCode', role: 'agente', installed: false, loggedIn: false, detail: 'no instalada', login: 'opencode auth login' },
          { id: 'agy', name: 'Antigravity', role: 'agente', installed: false, loggedIn: null, detail: 'no instalada', login: 'agy acp --login' },
          { id: 'gh', name: 'GitHub', role: 'gh', installed: true, loggedIn: false, account: null, detail: 'gh', login: null },
        ];
      case 'agent_connect': {
        if (args.id === 'claude') {
          state.steps = [{ id: 'claude', phase: 'browser', message: null }];
          setTimeout(() => { state.claudeConnected = true; state.steps = [{ id: 'claude', phase: 'done', message: null }]; }, 80);
          return state.steps[0];
        }
        if (args.id === 'opencode') {
          state.opencodePhase = 'terminal';
          state.steps = [{ id: 'opencode', phase: 'terminal', message: null }];
          return state.steps[0];
        }
        return { id: args.id, phase: 'checking', message: null };
      }
      case 'agent_connect_status':
        return JSON.parse(JSON.stringify(state.steps));
      case 'agent_connect_cancel':
        state.steps = [{ id: args.id, phase: 'cancelled', message: null }];
        return null;
      case 'github_account':
      case 'github_login_status':
        return null;
      case 'provider_health':
      case 'session_list': case 'recent_sessions': case 'home_summary': case 'home_activity':
      case 'git_log': case 'list_dir': case 'services_list': case 'jev_decisions_list':
      case 'context_manifests_list': case 'design_list': case 'inbox_list': case 'brain_search':
      case 'brain_inferences': case 'brain_memory_links': case 'brain_links': case 'coolify_links_list':
      case 'session_history':
        return [];
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'git_status': return { branch: 'main', ahead: 0, behind: 0, changes: [] };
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
    localStorage.clear();
    const [{ render }, { appState, appActions }, { RealBackend }, { createApp }, { Desk }, { debeMostrarBienvenida, resetBienvenidaEstado, BIENVENIDA_KEY }, { resetConexiones }] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/views/Desk.tsx'),
      import('/src/next3/views/Bienvenida.tsx'),
      import('/src/next3/data/conexiones.ts'),
      import('/src/next3/styles.css'),
      import('/src/next3/pulido.css'),
      import('/src/next3/hilos.css'),
      import('/src/next3/inicio.css'),
    ]);
    resetConexiones();
    resetBienvenidaEstado();

    // 1. Puerta de aparición: fuera de la app nativa no sale.
    appActions.setNativeRuntime(false);
    await appActions.loadWorkspace();
    assert(!debeMostrarBienvenida(true), 'no muestra bienvenida fuera de la app nativa');
    assert(!debeMostrarBienvenida(false), 'no muestra bienvenida en modo demo');
    appActions.setNativeRuntime(true);
    assert(debeMostrarBienvenida(true), 'muestra bienvenida en app real sin raíz ni proyectos');

    const app = createApp(new RealBackend());
    await app.boot();
    const root = document.getElementById('root')!;
    const dispose = render(() => <Desk app={app} />, root);

    await waitUntil(() => !!root.querySelector('[data-bienvenida="true"]'), 'Bienvenida montada');
    assert(!root.querySelector('[data-welcome-projects]'), 'no muestra proyectos encontrados antes de conectar un agente');

    // 2. OpenCode muestra Instalar y fase terminal, y se puede cancelar.
    await waitUntil(() => root.querySelector('[data-welcome-agent="opencode"] button')?.textContent?.trim() === 'Instalar', 'OpenCode ofrece Instalar');
    (root.querySelector('[data-welcome-agent="opencode"] button') as HTMLButtonElement).click();
    await waitUntil(() => root.querySelector('[data-welcome-agent="opencode"]')?.textContent?.includes('Termina en la terminal'), 'OpenCode avisa de terminal');
    (root.querySelector('[data-welcome-agent="opencode"] button[aria-label="Cancelar OpenCode"]') as HTMLButtonElement).click();
    await waitUntil(() => root.querySelector('[data-welcome-agent="opencode"] button')?.textContent?.trim() === 'Instalar', 'cancelar devuelve el botón');

    // 3. Conectar Claude muestra proyectos encontrados; desmarcar uno adopta solo el elegido.
    (root.querySelector('[data-welcome-agent="claude"] button') as HTMLButtonElement).click();
    await waitUntil(() => !!root.querySelector('[data-welcome-projects="true"]'), 'aparecen proyectos encontrados tras conectar el primer agente', 4000);
    assert(root.querySelectorAll('.wq').length === 2, 'lista calaix y bitacola');
    (root.querySelector('[data-candidate="' + ROOT + '/bitacola"]') as HTMLButtonElement).click();
    // Cambiar aspecto a Oscuro
    (root.querySelector('button[aria-label="Oscuro"]') as HTMLButtonElement).click();
    assert(app.theme() === 'noche', 'cambia aspecto a oscuro');
    const startBtn = [...root.querySelectorAll('.wz button.solid')][0] as HTMLButtonElement;
    assert(startBtn.textContent?.trim() === 'Empezar con 1 proyecto', 'botón dice Empezar con 1 proyecto (es ' + startBtn.textContent + ')');
    startBtn.click();

    await waitUntil(() => !root.querySelector('[data-bienvenida="true"]') && !!root.querySelector('.in'), 'entra al escritorio tras adoptar');
    assert(state.adopted?.root === ROOT && state.adopted.selected.join(',') === ROOT + '/calaix', 'workspace_adopt recibe solo calaix');
    assert(localStorage.getItem(BIENVENIDA_KEY) === '1', 'persiste bienvenida completada');
    assert(!debeMostrarBienvenida(true), 'no vuelve a aparecer tras completarse');

    dispose();
    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    reportPhase('failed', err?.message || String(err));
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test('Barra Proyecto (#405): altura 48px/16px, GitHub (instala gh + código + org), clonar/cancelar/fallo, carpetas, crear y accesos', {
  skip: !hasChromium(),
  timeout: 90_000,
}, async () => {
  const result = await runBrainMountHarness({
    entrySource: BARRA_HARNESS_TSX,
    title: 'Barra Proyecto Mount Harness',
    reportTimeoutMs: 30_000,
    rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
  });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});

test('Bienvenida (#405): puerta de aparición, agentes (instalar/terminal/cancelar), proyectos encontrados, aspecto y workspace_adopt', {
  skip: !hasChromium(),
  timeout: 90_000,
}, async () => {
  const result = await runBrainMountHarness({
    entrySource: BIENVENIDA_HARNESS_TSX,
    title: 'Bienvenida Mount Harness',
    reportTimeoutMs: 30_000,
    rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
  });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});
