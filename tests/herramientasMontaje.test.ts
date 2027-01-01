import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createViteServer } from 'vite';
import solid from 'vite-plugin-solid';
import { launch } from './mountChromium.ts';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const HARNESS_CONT_QA_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';

const PNG_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const state: any = {
  qaCompareMode: 'missing' as 'missing' | 'diff' | 'tiny' | 'error',
  qaCompareCalls: [] as any[],
  qaSetRefCalls: [] as any[],
  capNum: 0,
  execCalls: [] as { id: string; cmd: string }[],
  execMode: 'ok' as 'ok' | 'exit127' | 'signal' | 'error',
  linkCalls: [] as { id: string; name: string; link: boolean }[],
  sandboxCreates: 0,
  toasts: [] as any[],
};

(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => 1,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'project_list':
        return [{ path: '/repo/alfa', name: 'Alfa', archived: false }];
      case 'qa_session_open':
        return { id: 'qs-1', project: args.project, actorId: 'user:filigranas', pageKey: args.pageKey, allowlist: args.allowlist, status: 'running', leaseGeneration: 1 };
      case 'qa_session_control':
        return { id: args.sessionId, project: '/repo/alfa', actorId: 'user:filigranas', pageKey: '/', allowlist: ['http://127.0.0.1:4173'], status: args.action === 'stop' ? 'stopped' : 'running', leaseGeneration: 1 };
      case 'browser_qa_start':
        return { runId: 'run-ref-1', headSha: 'a41c9e2000000000000000000000000000000000', sequence: 0 };
      case 'browser_qa_command': {
        if (args.action.kind === 'logs') {
          return {
            runId: args.runId,
            headSha: 'a41c9e2000000000000000000000000000000000',
            sequence: args.sequence,
            result: { status: 'ok', observation: { logs: [{ kind: 'console', level: 'error' }] } },
          };
        }
        if (args.action.kind === 'dom') {
          return {
            runId: args.runId,
            headSha: 'a41c9e2000000000000000000000000000000000',
            sequence: args.sequence,
            result: { status: 'ok', observation: { nodes: [{ role: 'button', name: 'Guardar' }] } },
          };
        }
        if (args.action.kind === 'capture') {
          state.capNum += 1;
          const sha = String(state.capNum).repeat(64).slice(0, 64);
          return {
            runId: args.runId,
            headSha: 'a41c9e2000000000000000000000000000000000',
            sequence: args.sequence,
            result: { status: 'ok', observation: { artifact: sha + '.png', sha256: sha, bytes: 12288, path: state.capNum === 5 ? undefined : '/detalle?tab=2' } },
          };
        }
        return {
          runId: args.runId,
          headSha: 'a41c9e2000000000000000000000000000000000',
          sequence: args.sequence,
          result: { status: 'ok', observation: { url: args.action.url ?? 'http://127.0.0.1:4173/ajustes/permisos' } },
        };
      }
      case 'qa_reference_compare': {
        state.qaCompareCalls.push(args);
        if (state.qaCompareMode === 'error') throw new Error('disco lleno al leer referencia');
        if (state.qaCompareMode === 'missing') return { current: PNG_A, reference: null, percent: null };
        if (state.qaCompareMode === 'tiny') return { current: PNG_B, reference: PNG_A, percent: 0.04 };
        return { current: PNG_B, reference: PNG_A, percent: 0.8 };
      }
      case 'qa_reference_set':
        state.qaSetRefCalls.push(args);
        return { current: PNG_A, reference: PNG_A, percent: 0 };
      case 'browser_qa_stop':
      case 'browser_qa_finish':
        return { status: 'ok' };
      case 'task_flow':
        return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'Docker 27', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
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
const waitUntil = createWaitUntil({ timeoutMs: 6000, intervalMs: 15 });
function ok(cond: unknown, msg: string) { if (!cond) throw new Error('ASSERT: ' + msg); }
function btn(scope: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label) as HTMLButtonElement | undefined;
}
function setVal(el: HTMLInputElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

(async () => {
  try {
    reportPhase('entry_started');
    const [
      { createSignal },
      { createStore },
      { render },
      { appActions },
      { Contenedores },
      { Browser },
      { QaPanel, createQa },
      { MenuFlotante },
      { nombreAgente },
    ] = await Promise.all([
      import('solid-js'),
      import('solid-js/store'),
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/views/Contenedores.tsx'),
      import('/src/next3/views/Browser.tsx'),
      import('/src/next3/views/BrowserQa.tsx'),
      import('/src/next3/ui/Menu.tsx'),
      import('/src/next3/data/nombreAgente.ts'),
    ]);

    ok(nombreAgente({ engine: 'claude', skillRole: 'pm' }) === 'Orquestador', 'pm -> Orquestador');
    ok(nombreAgente({ engine: 'claude', skillRole: 'architect' }) === 'Planificador', 'architect -> Planificador');
    ok(nombreAgente({ engine: 'codex', skillRole: 'senior' }) === 'Programador', 'senior -> Programador');
    ok(nombreAgente({ engine: 'codex', skillRole: 'auditor' }) === 'Auditor', 'auditor -> Auditor');
    ok(nombreAgente({ engine: 'claude', skillRole: 'verifier' }) === 'Tester', 'verifier -> Tester');
    ok(nombreAgente({ engine: 'claude', skillRole: 'documenter' }) === 'Documentador', 'documenter -> Documentador');
    ok(nombreAgente({ engine: 'claude', skillRole: null }) === 'Claude Code', 'sin papel cae al motor');
    ok(nombreAgente(undefined) === 'el agente', 'sin sesión usa el agente');

    const root = document.getElementById('root')!;

    // === 1. Contenedores: container_exec (ok, código != 0, interrumpido, error, validación, parado, asociar/quitar) ===
    {
      const [projectId] = createSignal('/repo/alfa');
      const [modes, setModes] = createStore<any>({ container: 'c-run' });
      let linkedMailpit = false;
      const [w, setW] = createStore<any>({
        projects: [{ id: '/repo/alfa', name: 'Alfa' }],
        sessions: [],
        containers: [
          { id: 'c-run', projectId: '/repo/alfa', name: 'api-alfa', image: 'node:24', state: 'running', cpu: [12, 18], mem: 256, memMax: 1024, ports: ['1420→1420/tcp'], uptime: 'en marcha, 10 min' },
          { id: 'c-stop', projectId: '/repo/alfa', name: 'redis-alfa', image: 'redis:7', state: 'stopped', cpu: [], mem: 0, memMax: 0, ports: ['6379'], uptime: 'parado' },
        ],
        sync: { project: '/repo/alfa', docker: 'ok', dockerStatus: 'ok', dockerMessage: null },
      });
      const app: any = {
        real: true,
        w, setW, modes, setModes,
        theme: () => 'noche',
        projectId,
        project: () => w.projects[0],
        tool: () => 'contenedores',
        home: () => false,
        focus: () => false,
        toast: (t: any) => state.toasts.push(t),
        api: {
          containersLive: async () => ({
            project: '/repo/alfa',
            error: null,
            filas: [
              ...w.containers,
              ...(linkedMailpit ? [{ id: 'c-mail', projectId: '/repo/alfa', name: 'mailpit', image: 'mailpit', state: 'running', cpu: [1], mem: 40, memMax: 512, ports: [], uptime: 'en marcha', linked: true }] : []),
            ],
            sueltos: linkedMailpit ? [] : [{ id: 'c-mail', name: 'mailpit' }],
          }),
          containerLogs: async () => '2026-12-31T14:00:00Z servidor listo\\n',
          containerExec: async (id: string, cmd: string) => {
            state.execCalls.push({ id, cmd });
            if (state.execMode === 'exit127') return { code: 127, output: 'sh: psq: not found\\n' };
            if (state.execMode === 'signal') return { code: null, output: '' };
            if (cmd === 'true') return { code: 0, output: '' };
            if (state.execMode === 'error') throw new Error('Sin respuesta en 120 s. El comando puede seguir en marcha dentro del contenedor.');
            return { code: 0, output: 'node v24.0.0\\n' };
          },
          containerLink: async (id: string, name: string, link: boolean) => {
            state.linkCalls.push({ id, name, link });
            linkedMailpit = link;
          },
          createSandbox: async () => { state.sandboxCreates += 1; },
        },
      };

      const dispose = render(() => <><Contenedores app={app} /><MenuFlotante /></>, root);
      await waitUntil(() => (root.querySelector('.ht-lo')?.textContent ?? '').includes('servidor listo'), 'registros iniciales cargados');

      // Comando vacío: botón deshabilitado y no llama a containerExec
      const cmdInput = root.querySelector<HTMLInputElement>('input[aria-label="Comando en el contenedor"]')!;
      const runBtn = btn(root, 'Ejecutar')!;
      ok(cmdInput && runBtn, 'formulario de comandos presente en contenedor en marcha');
      ok(runBtn.disabled, 'botón Ejecutar deshabilitado con comando vacío');
      setVal(cmdInput, '   ');
      ok(runBtn.disabled, 'botón Ejecutar deshabilitado con solo espacios');

      // Comando correcto (código 0)
      setVal(cmdInput, 'node -v');
      ok(!runBtn.disabled, 'botón Ejecutar habilitado con comando válido');
      runBtn.click();
      await waitUntil(() => (root.querySelector('.ht-lo')?.textContent ?? '').includes('node v24.0.0'), 'salida de comando visible');
      ok(state.execCalls.length === 1 && state.execCalls[0].cmd === 'node -v', 'containerExec recibió comando exacto');
      ok(cmdInput.value === '', 'input limpiado tras enviar');
      setVal(cmdInput, 'true');
      runBtn.click();
      await waitUntil(() => (root.querySelector('.ht-lo')?.textContent?.match(/Terminó con el código 0/g) ?? []).length === 2, 'muestra el código 0 cuando el comando no escribe salida');

      // Código de salida distinto de 0
      state.execMode = 'exit127';
      setVal(cmdInput, 'psq');
      runBtn.click();
      await waitUntil(() => (root.querySelector('.ht-lo')?.textContent ?? '').includes('Terminó con el código 127'), 'aviso de código de salida 127');
      ok((root.querySelector('.ht-lo')?.textContent ?? '').includes('sh: psq: not found'), 'muestra stderr del comando');

      // Proceso interrumpido (code === null)
      state.execMode = 'signal';
      setVal(cmdInput, 'kill -9 $$');
      runBtn.click();
      await waitUntil(() => (root.querySelector('.ht-lo')?.textContent ?? '').includes('Se interrumpió'), 'aviso de interrupción');

      // Error de límite/tiempo de Docker
      state.execMode = 'error';
      setVal(cmdInput, 'sleep 999');
      runBtn.click();
      await waitUntil(() => (root.querySelector('.ht-lo')?.textContent ?? '').includes('Sin respuesta en 120 s'), 'error de timeout visible en logs');

      // Contenedor parado NO muestra formulario de comandos
      root.querySelector<HTMLButtonElement>('[data-cont="c-stop"]')!.click();
      await waitUntil(() => !root.querySelector('input[aria-label="Comando en el contenedor"]'), 'sin formulario de comandos en contenedor parado');

      // Asociar contenedor suelto desde menú +
      btn(root, 'Añadir contenedor')!.click();
      await waitUntil(() => !!document.querySelector('[data-asociar="c-mail"]'), 'menú muestra contenedor suelto mailpit');
      document.querySelector<HTMLButtonElement>('[data-asociar="c-mail"]')!.click();
      await waitUntil(() => !!root.querySelector('[data-cont="c-mail"]'), 'mailpit asociado aparece en la lista');
      ok(state.linkCalls.some((x: any) => x.id === 'c-mail' && x.link === true), 'containerLink(true) llamado');

      // Quitar del proyecto desde menú Más acciones ofrece Deshacer
      root.querySelector<HTMLButtonElement>('[data-cont="c-mail"]')!.click();
      await waitUntil(() => root.querySelector('.cont-head .n')?.textContent === 'mailpit', 'mailpit seleccionado');
      btn(root, 'Más acciones')!.click();
      await waitUntil(() => !!document.querySelector('[data-quitar="c-mail"]'), 'opción Quitar del proyecto visible en suelto asociado');
      document.querySelector<HTMLButtonElement>('[data-quitar="c-mail"]')!.click();
      await waitUntil(() => !root.querySelector('[data-cont="c-mail"]'), 'mailpit quitado de la lista');
      ok(state.toasts.some((t: any) => t.action?.label === 'Deshacer'), 'toast de quitar incluye acción Deshacer');

      dispose();
      root.innerHTML = '';
      reportPhase('contenedores_exec_ok');
    }

    // === 2. BrowserQa: qa_reference_compare (ausente, guardar referencia, diferente, <0,1 % y fallo) ===
    {
      await appActions.selectProject('/repo/alfa');
      const toastsQa: any[] = [];
      const fakeApp = { toast: (t: any) => toastsQa.push(t), project: () => ({ seed: 7, hue: 255 }) } as any;
      const [url] = createSignal('http://127.0.0.1:4173/ajustes/permisos');
      let qaRef!: ReturnType<typeof createQa>;
      const dispose = render(() => {
        qaRef = createQa(fakeApp, url);
        return <QaPanel qa={qaRef} />;
      }, root);

      btn(root, 'Probar')!.click();
      await waitUntil(() => qaRef.run()?.runId === 'run-ref-1' && qaRef.steps().length === 1, 'run QA iniciado');

      // 2a. Captura sin referencia guardada
      state.qaCompareMode = 'missing';
      btn(root, 'Captura')!.click();
      await waitUntil(() => qaRef.steps().some(s => s.kind === 'capture' && s.detail === 'sin referencia'), 'paso indica sin referencia');
      ok(root.querySelectorAll('.ht-cmp figure').length === 1, 'sin referencia solo muestra figura Ahora');
      ok(!!btn(root, 'Usar como referencia'), 'botón Usar como referencia visible cuando no hay referencia');

      // 2b. Guardar como referencia
      btn(root, 'Usar como referencia')!.click();
      await waitUntil(() => qaRef.steps().some(s => s.kind === 'capture' && s.detail === 'igual que la referencia'), 'tras guardar referencia indica igual que la referencia');
      ok(state.qaSetRefCalls.length === 1 && state.qaSetRefCalls[0].page === '/detalle?tab=2', 'qa_reference_set llamado con ruta correcta');
      ok(root.querySelectorAll('.ht-cmp figure').length === 2, 'muestra Referencia y Ahora tras guardar');
      ok(!btn(root, 'Usar como referencia'), 'botón Usar como referencia oculto cuando percent === 0');
      ok(toastsQa.some(t => t.title === 'Referencia guardada'), 'toast de referencia guardada');

      // 2c. Nueva captura distinta (0,8 %)
      state.qaCompareMode = 'diff';
      btn(root, 'Captura')!.click();
      await waitUntil(() => qaRef.steps().some(s => s.seq === 3 && s.detail.includes('0,8 % distinta') && s.distinta === true), 'captura con 0,8 % marca paso como distinta');
      ok(root.querySelectorAll('.ht-cmp figure').length === 2, 'comparación muestra Referencia y Ahora');
      ok(!!btn(root, 'Usar como referencia'), 'botón Usar como referencia reaparece al haber diferencia');

      // 2d. Nueva captura con diferencia mínima (< 0,1 %)
      state.qaCompareMode = 'tiny';
      btn(root, 'Captura')!.click();
      await waitUntil(() => qaRef.steps().some(s => s.seq === 4 && s.detail === 'menos del 0,1 % distinta'), 'nunca muestra 0 % si percent > 0');

      // 2e. Fallo al comparar no invalida la captura ni el paso
      state.qaCompareMode = 'error';
      btn(root, 'Captura')!.click();
      await waitUntil(() => toastsQa.some(t => t.title === 'No se pudo comparar la captura'), 'aviso si falla qa_reference_compare');
      ok(qaRef.steps().find(s => s.seq === 5)?.status === 'ok', 'el paso de captura sigue ok aunque falle la comparación');
      const attemptsBeforeUnconfirmed = state.qaCompareCalls.length;
      btn(root, 'Captura')!.click();
      await waitUntil(() => qaRef.steps().some(s => s.seq === 6 && s.detail === 'Captura sin página confirmada'), 'aviso para captura sin ruta observada');
      ok(state.qaCompareCalls.length === attemptsBeforeUnconfirmed && !btn(root, 'Usar como referencia'), 'no se asigna la captura a la ruta anterior');

      dispose();
      root.innerHTML = '';
      reportPhase('qa_reference_ok');
    }

    // === 3. Browser: leer Consola y Elementos no devuelve a la pestaña QA ===
    {
      await appActions.selectProject('/repo/alfa');
      const [w] = createStore<any>({
        projects: [{ id: '/repo/alfa', name: 'Alfa', seed: 7, hue: 255 }],
        services: [{ id: 's1', name: 'vite', state: 'running', port: 4173 }],
      });
      const fakeApp: any = {
        real: true,
        w,
        tool: () => 'browser',
        home: () => false,
        focus: () => false,
        project: () => w.projects[0],
        toast: () => {},
      };
      const dispose = render(() => <Browser app={fakeApp} />, root);
      const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('.ht-pes button')];
      tabs()[1].click(); // QA
      await waitUntil(() => !!btn(root, 'Probar'), 'pestaña QA visible');
      btn(root, 'Probar')!.click();
      await waitUntil(() => !!root.querySelector('.qa-cmd'), 'prueba QA iniciada en Browser');

      // Cambiar a Consola y leer consola -> debe permanecer en Consola y mostrar el punto de aviso
      tabs()[2].click();
      await waitUntil(() => !!btn(root, 'Leer la consola'), 'pestaña Consola visible');
      btn(root, 'Leer la consola')!.click();
      await waitUntil(() => (root.querySelector('.ht-hoja')?.textContent ?? '').includes('console.error'), 'logs cargados en Consola');
      ok(tabs()[2].getAttribute('aria-selected') === 'true', 'leer la consola mantiene activa la pestaña Consola');
      ok(!!tabs()[2].querySelector('.ht-pu.w'), 'error en consola enciende el punto de aviso en la pestaña');

      // Cambiar a Elementos y leer elementos -> debe permanecer en Elementos
      tabs()[3].click();
      await waitUntil(() => !!btn(root, 'Leer los elementos'), 'pestaña Elementos visible');
      btn(root, 'Leer los elementos')!.click();
      await waitUntil(() => (root.querySelector('.ht-hoja')?.textContent ?? '').includes('Guardar'), 'nodos cargados en Elementos');
      ok(tabs()[3].getAttribute('aria-selected') === 'true', 'leer los elementos mantiene activa la pestaña Elementos');

      dispose();
      root.innerHTML = '';
      reportPhase('browser_tabs_ok');
    }

    await sendReport('PASS');
  } catch (err: any) {
    reportPhase('failed', err?.message || String(err));
    await sendReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

const VIRTUAL_HTML = '/__archivos_pedir_test__.html';
const VIRTUAL_ENTRY = '/__archivos_pedir_test__.tsx';
const HARNESS_ARCHIVOS_HTML = `<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>Archivos Pedir Harness</title></head>
  <body>
    <div id="root" style="width:1000px;height:700px;position:relative"></div>
    <pre id="test-result">RUNNING</pre>
    <script type="module" src="${VIRTUAL_ENTRY}"></script>
  </body>
</html>`;

const HARNESS_ARCHIVOS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';

const state: any = {
  disk: {
    '/repo/alfa/src/permisos.rs': 'pub fn grant() {\\n    db.insert();\\n    Ok(())\\n}\\n',
  },
  sent: [] as { id: number; text: string }[],
  releaseSend: null as (() => void) | null,
};

(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => 1,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'project_list':
        return [{ path: '/repo/alfa', name: 'Alfa', archived: false }];
      case 'read_text':
        return state.disk[args.path] ?? '';
      case 'write_text':
        state.disk[args.path] = args.content;
        return null;
      case 'list_dir':
        return [{ name: 'permisos.rs', path: '/repo/alfa/src/permisos.rs', dir: false }];
      case 'session_send':
        state.sent.push({ id: args.id, text: args.text });
        await new Promise<void>(resolve => { state.releaseSend = resolve; });
        return null;
      case 'session_list':
        return [{
          id: 42, project: '/repo/alfa', name: 'Permisos', engine: 'claude',
          skillRole: 'senior', model: 'sonnet', status: 'idle', createdAt: 1,
        }];
      case 'task_flow':
        return { tasks: [], plans: [] };
      case 'containers_list':
        return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo':
        return { authenticated: true, error: null, pulls: [] };
      case 'git_log':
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

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const waitUntil = createWaitUntil({ timeoutMs: 8000, intervalMs: 20 });
function ok(cond: unknown, msg: string) { if (!cond) throw new Error('ASSERT: ' + msg); }
function btn(scope: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label) as HTMLButtonElement | undefined;
}
function setVal(el: HTMLInputElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

(async () => {
  const resultEl = document.getElementById('test-result')!;
  try {
    const [
      { createStore },
      { render },
      { appActions, appState },
      { Archivos },
      monacoLoader,
    ] = await Promise.all([
      import('solid-js/store'),
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/views/Archivos.tsx'),
      import('/src/monacoLoader.ts'),
    ]);

    await appActions.selectProject('/repo/alfa');
    appActions.setDraft('42', 'borrador previo del usuario');
    await appActions.openFileInEditor('/repo/alfa/src/permisos.rs');

    const toastsArch: any[] = [];
    const [w] = createStore<any>({
      projects: [{ id: '/repo/alfa', name: 'Alfa' }],
      sessions: [{ id: '42', projectId: '/repo/alfa', title: 'Permisos', agent: 'claude', state: 'idle' }],
      sync: { project: '/repo/alfa' },
    });
    const fakeApp: any = {
      real: true,
      w,
      theme: () => 'noche',
      projectId: () => '/repo/alfa',
      project: () => w.projects[0],
      sessionId: () => '42',
      toast: (t: any) => toastsArch.push(t),
      api: { activeSession: () => '42' },
    };

    const root = document.getElementById('root')!;
    const dispose = render(() => <Archivos app={fakeApp} />, root);
    await waitUntil(() => {
      const m = monacoLoader.monacoIfLoaded();
      return !!m && m.monaco.editor.getEditors().length > 0 && !!m.monaco.editor.getEditors()[0].getModel();
    }, 'Monaco de Archivos montado con modelo');

    const m = monacoLoader.monacoIfLoaded()!;
    const editor = m.monaco.editor.getEditors()[0];

    // Editar SIN guardar: insertar comentario en línea 2
    editor.executeEdits('test', [{ range: new m.monaco.Range(2, 1, 2, 1), text: '    // editado sin guardar\\n' }]);
    await waitUntil(() => !!btn(root, 'Guardar'), 'archivo marcado como sucio');

    // Seleccionar líneas 2-3 en Monaco
    editor.setSelection(new m.monaco.Selection(2, 1, 3, 17));
    await waitUntil(() => !!root.querySelector('.ht-pre'), 'barra para pedir al agente visible tras seleccionar');
    ok((root.querySelector('.ht-chp')?.textContent ?? '').startsWith('2-3'), 'chip muestra rango 2-3');
    const askInput = root.querySelector<HTMLInputElement>('.ht-pre input')!;
    ok(askInput.placeholder === 'Pedir a Programador', 'placeholder usa el papel Programador');

    // Enviar petición con cambios no guardados
    setVal(askInput, 'Añade manejo de errores');
    btn(root, 'Enviar con el código')!.click();
    await waitUntil(() => !!state.releaseSend, 'envío en curso');
    ok(appState.drafts['42'] === 'borrador previo del usuario', 'el borrador sigue visible durante el envío');
    appActions.setDraft('42', 'borrador previo del usuario y una edición nueva');
    state.releaseSend!();
    await waitUntil(() => state.sent.length === 1 && !root.querySelector('.ht-pre'), 'session_send llamado y barra cerrada');
    const msg = state.sent[0].text;
    ok(msg.includes('En \`src/permisos.rs\`, líneas 2-3:'), 'incluye archivo y líneas');
    ok(msg.includes('// editado sin guardar'), 'incluye texto seleccionado');
    ok(msg.includes('aún no está guardado'), 'avisa de cambios no guardados');
    ok(msg.includes('Añade manejo de errores'), 'incluye la petición del usuario');
    ok(appState.drafts['42'] === 'borrador previo del usuario y una edición nueva', 'pedir() conserva el borrador previo del compositor');

    // Guardar archivo -> toast con «Decírselo a Programador» que escribe en el chat SIN enviarlo
    const sentBeforeSave = state.sent.length;
    btn(root, 'Guardar')!.click();
    await waitUntil(() => toastsArch.some(t => t.action?.label === 'Decírselo a Programador'), 'toast ofrece Decírselo a Programador');
    const decirselo = toastsArch.find(t => t.action?.label === 'Decírselo a Programador')!;
    decirselo.action.run();
    await wait(20);
    ok(state.sent.length === sentBeforeSave, 'Decírselo no envía automáticamente');
    ok((appState.drafts['42'] ?? '').includes('He editado a mano \`src/permisos.rs\`'), 'Decírselo inserta aviso en el borrador del chat');
    ok((appState.drafts['42'] ?? '').includes('borrador previo del usuario'), 'Decírselo respeta el borrador que ya había');

    dispose();
    resultEl.textContent = 'PASS';
    await fetch('/__archivos_pedir_report__', { method: 'POST', body: 'PASS' });
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    resultEl.textContent = msg;
    await fetch('/__archivos_pedir_report__', { method: 'POST', body: msg }).catch(() => {});
  }
})();
`;

test(
  'Herramientas (#403): Contenedores (container_exec, asociar/quitar) y BrowserQa (qa_reference_compare/set)',
  { skip: !hasChromium(), timeout: 60_000 },
  async () => {
    const res = await runBrainMountHarness({
      title: 'Herramientas Contenedores + QA Harness',
      entrySource: HARNESS_CONT_QA_TSX,
      reportTimeoutMs: 20_000,
    });
    assert.equal(res.outcome, 'PASS', formatMountDiagnostics(res));
  },
);

test(
  'Herramientas (#403): Archivos pedir al agente sobre líneas seleccionadas (con cambios no guardados) y Decírselo tras guardar',
  { skip: !hasChromium(), timeout: 60_000 },
  async () => {
    let report = 'NO_REPORT';
    let reportResolve!: (v: string) => void;
    const reportDone = new Promise<string>(r => { reportResolve = r; });

    const server = await createViteServer({
      configFile: false,
      root: process.cwd(),
      logLevel: 'silent',
      plugins: [
        solid(),
        {
          name: 'archivos-pedir-harness',
          configureServer(srv) {
            srv.middlewares.use((req, res, next) => {
              if (req.url === VIRTUAL_HTML) {
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(HARNESS_ARCHIVOS_HTML);
                return;
              }
              if (req.url === '/__archivos_pedir_report__' && req.method === 'POST') {
                let body = '';
                req.on('data', chunk => { body += chunk; });
                req.on('end', () => {
                  report = body;
                  reportResolve(body);
                  res.writeHead(200).end('ok');
                });
                return;
              }
              next();
            });
          },
          resolveId(id) { return id === VIRTUAL_ENTRY ? id : null; },
          load(id) { return id === VIRTUAL_ENTRY ? HARNESS_ARCHIVOS_TSX : null; },
        },
      ],
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null },
    });

    await server.listen();
    const addr = server.httpServer!.address() as { port: number };
    const origin = `http://127.0.0.1:${addr.port}`;
    let browser: Awaited<ReturnType<typeof launch>> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      browser = await launch({ origins: [origin] });
      await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + VIRTUAL_HTML } });
      const outcome = await Promise.race([
        reportDone,
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Timeout esperando Archivos harness (último: ' + report + ')')), 30_000);
          timer.unref?.();
        }),
      ]);
      assert.equal(outcome, 'PASS', outcome);
    } finally {
      clearTimeout(timer);
      await browser?.close().catch(() => {});
      await server.close().catch(() => {});
    }
  },
);
