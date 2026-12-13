import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasChromium, page, REPORT, runHarness } from './quickRun.harness.ts';

/** IPC de Tauri controlado y del arnés de preview: dos proyectos con servicios. */
const MOCK_IPC = `
const mk = (id: string, port: number | null, state = 'stopped') => ({ id, name: id, command: 'pnpm dev:' + id, port, state, pid: state === 'running' ? 4242 : null, exitCode: null, logs: null, run: state === 'running' ? 'previo-' + id : null });
const db: Record<string, any[]> = {
  A: [mk('a-web', 5173), mk('a-api', 8080, 'running')],
  B: [mk('b-web', 3000), mk('b-api', 4000, 'running')],
};
const calls: { cmd: string; args: any }[] = [];
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'services_list': return (db[args.project] ?? []).map(s => ({ ...s }));
      case 'service_action': case 'service_save': calls.push({ cmd, args }); throw 'no esperado en este arnés';
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'session_list': case 'git_log': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list':
      case 'inbox_list': case 'coolify_links_list': case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links': return [];
      default: return null;
    }
  },
};
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => boolean, m: string, t = 4000) { const t0 = Date.now(); while (Date.now() - t0 < t) { if (fn()) return; await wait(15); } throw new Error('Timeout: ' + m); }
const phase = (p: string, detail?: string) => (window as any).__quickRunPhase?.(p, detail);
const report = (body: string) => fetch('${REPORT}', { method: 'POST', body }).catch(() => {});
`;

// QuickRun.tsx y Browser (RealBrowser de Tools.tsx) reales con createApp + RealBackend + appActions.
const ENTRY = `${MOCK_IPC}
(async () => {
  try {
    phase('imports_start');
    const [
      { render },
      { createSignal, Show },
      { appActions, appState },
      { RealBackend },
      { createApp },
      { QuickRun },
      { Browser },
      intent,
    ] = await Promise.all([
      import('solid-js/web'),
      import('solid-js'),
      import('/src/app/store.ts'),
      import('/src/next3/data/real.ts'),
      import('/src/next3/store.ts'),
      import('/src/next3/ui/QuickRun.tsx'),
      import('/src/next3/views/Tools.tsx'),
      import('/src/next3/ui/previewIntent.ts'),
    ]);
    phase('imports_done');
    const app = createApp(new RealBackend());
    await app.boot();
    await appActions.selectProject('A');
    phase('boot_done');
    // Como en Desk, el Browser se monta la primera vez que se abre la herramienta.
    const [browserMontado, montarBrowser] = createSignal(false);
    const root = document.getElementById('root')!;
    render(() => <><div class="top"><QuickRun app={app} /></div><Show when={browserMontado()}><div style="width:900px;height:500px"><Browser app={app} /></div></Show></>, root);
    const estado = () => (root.querySelector('.qr') as HTMLElement)?.dataset.estado;
    const abrir = async () => { if (!root.querySelector('.qr-pop')) (root.querySelector('.qr-more') as HTMLButtonElement).click(); await until(() => !!root.querySelector('.qr-pop li'), 'detalle con servicios'); };
    const preview = (id: string) => root.querySelector('button[data-preview="' + id + '"]') as HTMLButtonElement;
    const frame = () => (root.querySelector('iframe.browser-frame') as HTMLIFrameElement | null)?.getAttribute('src') ?? null;
    // openTool alterna; con transiciones de vista asíncronas hay que esperar a que se asiente.
    const abierto = async (m: string) => { await wait(300); ok(app.tool() === 'browser' && !app.home(), 'pedir preview con el Browser abierto no lo cierra: ' + m); };
    const nota = () => root.querySelector('.browser [data-preview]')?.textContent ?? '';

    // 1. Petición en vuelo con el Browser aún sin montar y cambio de proyecto: no se aplica en B ni al volver a A.
    phase('case1_start');
    await until(() => estado() === 'parado', 'A cargado');
    await abrir();
    preview('a-web').click();
    await until(() => app.tool() === 'browser', 'la petición abre la herramienta Browser existente');
    ok(intent.previewPendiente()?.url === 'http://127.0.0.1:5173/' && intent.previewPendiente()?.project === 'A', 'intención con URL completa y proyecto dueño');
    ok(intent.previewPendiente()?.session === (app.session()?.id ?? null), 'conserva la sesión activa si existe, sin crear otra');
    await appActions.selectProject('B');
    montarBrowser(true);
    await until(() => !!root.querySelector('.browser'), 'Browser montado en B');
    await wait(40);
    ok(frame() !== 'http://127.0.0.1:5173/' && !nota(), 'la preview de A no se abre en B');
    await appActions.selectProject('A');
    await until(() => frame() === 'http://127.0.0.1:8080/', 'A→B→A: el Browser vuelve a su URL por defecto (servicio en marcha), no a la intención de la visita anterior');
    ok(!intent.previewPendiente() && !nota(), 'la intención de otra visita queda descartada');

    // 2. Abrir preview en A con el Browser montado: URL exacta y aviso de puerto no comprobado.
    phase('case2_start');
    await until(() => estado() === 'parado', 'A cargado otra vez');
    await abrir();
    preview('a-web').click();
    await until(() => frame() === 'http://127.0.0.1:5173/', 'abre exactamente la URL elegida');
    await abierto('primera preview con el Browser ya abierto');
    ok(nota().includes('a-web') && nota().includes('no comprobado') && !/listo|responde/i.test(nota()), 'no afirma que el puerto responda');
    preview('a-api').click();
    await until(() => frame() === 'http://127.0.0.1:8080/', 'otro servicio, otro puerto');
    await abierto('segunda preview');

    // 3. Cambio de proyecto: la elección de A no se hereda en B ni al volver.
    phase('case3_start');
    await appActions.selectProject('B');
    await until(() => frame() === 'http://127.0.0.1:4000/', 'B muestra su propio servicio en marcha');
    await abrir();
    preview('b-web').click();
    await until(() => frame() === 'http://127.0.0.1:3000/', 'preview de B en B');
    await appActions.selectProject('A');
    await until(() => frame() === 'http://127.0.0.1:8080/', 'A no hereda la URL de B');
    ok(!nota(), 'sin aviso de preview heredado');

    // 4. URL completa con ruta, query y fragmento: se abre tal cual.
    phase('case4_start');
    const completa = 'http://127.0.0.1:5173/app/ruta?x=1&y=dos#seccion';
    const r = intent.pedirPreview({ project: 'A', session: null, serviceId: 'a-web', serviceName: 'a-web', url: completa });
    ok(typeof r !== 'string', 'URL completa aceptada');
    await until(() => frame() === completa, 'el Browser abre la URL completa exacta');

    // 5. Peticiones denegadas: no simulan éxito ni cambian la vista.
    ok(typeof intent.pedirPreview({ project: 'B', session: null, serviceId: 'b-web', serviceName: 'b-web', url: 'http://127.0.0.1:3000/' }) === 'string', 'proyecto no activo: denegada');
    ok(typeof intent.pedirPreview({ project: 'A', session: null, serviceId: 'x', serviceName: 'x', url: 'javascript:alert(1)' }) === 'string', 'esquema no http: denegada');
    ok(typeof intent.pedirPreview({ project: 'A', session: null, serviceId: 'x', serviceName: 'x', url: 'no es url' }) === 'string', 'URL inválida: denegada');
    await wait(40);
    ok(frame() === completa && !intent.previewPendiente(), 'una petición denegada no cambia nada');

    // 6. La navegación manual se conserva y deja de atribuirse a Quick Run.
    phase('case6_start');
    const input = root.querySelector('#browser-url') as HTMLInputElement;
    input.value = '127.0.0.1:9999/manual';
    input.form!.requestSubmit();
    await until(() => frame() === 'http://127.0.0.1:9999/manual', 'navegación manual');
    ok(!nota(), 'la URL manual no se presenta como preview de Quick Run');

    // 7. Abrir preview no actúa sobre servicios.
    ok(!calls.length, 'ninguna orden de servicio ni guardado');
    phase('cases_done');
    await report('PASS');
  } catch (e: any) {
    await report('FAIL: ' + (e?.stack || e?.message || String(e)));
  }
})();
`;

test('Browser + QuickRun reales: preview del proyecto dueño, A→B→A, petición en vuelo, URL completa y denegaciones',
  { skip: !hasChromium(), timeout: 60_000 }, async () => {
    const { report } = await runHarness({ pages: { '/p.html': page('/p.tsx') }, modules: { '/p.tsx': ENTRY }, start: '/p.html' });
    assert.equal(report, 'PASS', report);
  });
