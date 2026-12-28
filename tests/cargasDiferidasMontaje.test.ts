// #318: lo que no se ve no se carga. Browser oculto no abre páginas y Archivos no trae Monaco
// hasta el primer archivo o diff. Componentes, store y Monaco reales; solo se sustituye el IPC.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { hasChromium, page, runHarness } from './quickRun.harness.ts';

const COMUN = `
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => unknown, m: string, t = 15000) { const t0 = Date.now(); while (Date.now() - t0 < t) { if (await fn()) return; await wait(15); } throw new Error('Timeout: ' + m); }
const report = (body: string) => (window as any).__quickRunReport(body);
const phase = (p: string) => (window as any).__quickRunPhase?.(p);
const servicios: Record<string, any[]> = { A: [], B: [] };
const disco: Record<string, string> = {};
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    await Promise.resolve();
    switch (cmd) {
      case 'services_list': return (servicios[args.project] ?? []).map(s => ({ ...s }));
      case 'read_text': return disco[args.path];
      case 'git_diff_texts': return { old: 'versión HEAD', new: disco['/p/' + args.path] };
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'session_list': case 'git_log': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list':
      case 'inbox_list': case 'coolify_links_list': case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links': return [];
      default: return null;
    }
  },
};
`;

const browserEntry = (puertos: number[]) => `${COMUN}
const [P1, P2] = ${JSON.stringify(puertos)};
const url = (p: number) => 'http://127.0.0.1:' + p + '/';
const mk = (id: string, port: number) => ({ id, name: id, command: 'dev', port, state: 'running', pid: 1, exitCode: null, logs: null, run: 'r-' + id });
const visitas = async () => (await fetch('/__visitas__')).json() as Promise<string[]>;
(async () => {
  try {
    const [{ render }, { appActions, appState }, { RealBackend }, { createApp }, { Browser }, intent] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/data/real.ts'), import('/src/next3/store.ts'),
      import('/src/next3/views/Tools.tsx'), import('/src/next3/ui/previewIntent.ts'),
    ]);
    const app = createApp(new RealBackend());
    await app.boot();
    await appActions.selectProject('A');
    const mostrar = async (v: boolean) => { app.openTool(v ? 'browser' : null); await until(() => (app.tool() === 'browser') === v, 'Browser visible: ' + v); };
    const arrancar = async (lista: any[]) => {
      servicios.A = lista;
      ok(await appActions.refreshLocalServices('A'), 'servicios leídos');
      await until(() => (app.w as any).services?.length === lista.length, 'servicios en la vista');
      await wait(200);
    };
    await mostrar(true);
    const root = document.getElementById('root')!;
    render(() => <Browser app={app} />, root);
    const frame = () => root.querySelector('iframe.browser-frame') as HTMLIFrameElement | null;
    ok(!frame(), 'sin servicios no hay página');

    phase('oculto');
    await mostrar(false);
    await arrancar([mk('uno', P1)]);
    ok(!frame(), 'Browser oculto no monta el iframe al aparecer un servicio');
    ok(!(await visitas()).length, 'Browser oculto no pide nada al servicio');

    phase('mostrar');
    await mostrar(true);
    await until(() => frame()?.getAttribute('src') === url(P1), 'al mostrarlo carga el servicio');
    await until(async () => (await visitas()).length === 1, 'una sola petición');

    phase('conservar');
    const abierto = frame()!;
    await wait(300);
    let cargas = 0;
    abierto.addEventListener('load', () => { cargas++; });
    await mostrar(false);
    await arrancar([mk('dos', P2), mk('uno', P1)]);
    ok(frame() === abierto, 'la página abierta sigue montada al ocultar');
    await arrancar([]);
    ok(frame() === abierto, 'ni la parada del servicio la desmonta mientras está oculta');
    await arrancar([mk('dos', P2), mk('uno', P1)]);
    await mostrar(true);
    await wait(300);
    ok(frame() === abierto && abierto.getAttribute('src') === url(P1), 'al volver es la misma página');
    ok(cargas === 0 && (await visitas()).length === 1, 'sin recargas ni peticiones nuevas: ' + JSON.stringify(await visitas()));

    phase('preview');
    await mostrar(false);
    const r = intent.pedirPreview({ project: 'A', session: null, serviceId: 'dos', serviceName: 'dos', url: url(P2) });
    ok(typeof r !== 'string', 'preview aceptada');
    await mostrar(true);
    await until(() => frame()?.getAttribute('src') === url(P2), 'Abrir preview carga la URL pedida');

    phase('proyecto');
    await mostrar(false);
    await appActions.selectProject('B');
    await until(() => appState.activeProject === 'B' && !frame(), 'la página de otro proyecto no se queda viva');
    await report('PASS');
  } catch (e: any) { await report('FAIL: ' + (e?.stack || String(e))); }
})();
`;

// Cada caso recarga la página: «Monaco sin cargar» solo existe una vez por documento.
const ARCHIVOS = `${COMUN}
const caso = Number(new URLSearchParams(location.search).get('caso') ?? 0);
(async () => {
  try {
    phase('caso' + caso);
    const [{ render }, { appState, appActions }, ed, { monacoIfLoaded }, { Archivos }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/ui/editor.ts'), import('/src/monacoLoader.ts'), import('/src/next3/views/Simple.tsx'),
    ]);
    localStorage.clear();
    Object.assign(disco, { '/p/a.txt': 'uno\\r\\ndos', '/p/b.txt': 'contenido b', '/q/c.txt': 'contenido c' });
    await appActions.selectProject('/p');
    ok(appState.activeProject === '/p', 'proyecto activo');
    const root = document.getElementById('root')!;
    root.style.cssText = 'width:1000px;height:600px';
    const avisos: any[] = [];
    const app: any = { real: true, theme: () => 'noche', toast: (t: any) => { avisos.push(t); }, project: () => ({ path: '/p', name: 'p' }) };
    const quitar = render(() => <Archivos app={app} />, root);
    const ta = () => root.querySelector('.editor-slot > textarea.code') as HTMLTextAreaElement | null;
    const editores = () => (monacoIfLoaded()?.monaco.editor.getEditors() ?? []) as any[];
    const pedido = () => performance.getEntriesByType('resource').some(r => /\\/src\\/monaco\\.ts/.test(r.name));
    const teclear = (t: string) => { const x = ta()!; x.focus(); x.value = t; x.setSelectionRange(t.length, t.length); x.dispatchEvent(new Event('input', { bubbles: true })); };
    const abrir = async (p: string) => ok(await appActions.openFileInEditor(p), 'abierto ' + p);
    const montado = () => until(() => !!root.querySelector('.monaco-host .monaco-editor'), 'Monaco montado');
    const boton = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent === t)!;

    await until(() => !!ta(), 'hueco del editor');
    await wait(caso === 0 ? 1000 : 0);
    ok(!pedido() && !monacoIfLoaded(), 'Archivos sin archivo abierto no carga Monaco');

    if (caso === 0) {
      // Primer archivo: lo escrito durante la carga, los CRLF, el cursor y el foco pasan a Monaco.
      await abrir('/p/a.txt');
      ok(ta()?.value === 'uno\\ndos', 'el textarea provisional muestra el archivo');
      teclear('uno\\ndos y más');
      await montado();
      const e = editores()[0];
      ok(e.getModel().getValue() === 'uno\\r\\ndos y más' && ed.content('/p/a.txt') === 'uno\\r\\ndos y más', 'texto y saltos conservados: ' + JSON.stringify(e.getModel().getValue()));
      ok(e.getPosition().lineNumber === 2 && e.getPosition().column === 10, 'cursor en su sitio: ' + JSON.stringify(e.getPosition()));
      await until(() => e.hasTextFocus(), 'el foco pasa a Monaco');
      ok(ed.dirty('/p/a.txt'), 'sigue sin guardar');
    }
    if (caso === 1) {
      // Dos archivos seguidos durante la carga: gana el último y no se mezcla nada.
      await abrir('/p/a.txt');
      teclear('editado a');
      await abrir('/p/b.txt');
      ok(ta()?.value === 'contenido b', 'los dos se abrieron antes de que Monaco cargara');
      await montado();
      ok(editores().length === 1 && editores()[0].getModel().getValue() === 'contenido b', 'Monaco muestra el último archivo');
      await abrir('/p/a.txt');
      await until(() => editores()[0].getModel().getValue().replace(/\\r/g, '') === 'editado a', 'lo escrito en el primero no se pierde');
    }
    if (caso === 2) {
      // Primer diff, pedido mientras Monaco carga.
      await abrir('/p/b.txt');
      boton('Cambios').click();
      await until(() => { if (avisos.length) throw new Error('aviso: ' + JSON.stringify(avisos)); return !!boton('Editar'); }, 'modo diff');
      ok(!!ta(), 'el diff se pidió antes de que Monaco cargara');
      await until(() => !!root.querySelector('.monaco-host .monaco-diff-editor'), 'diff montado');
      const d = monacoIfLoaded()!.monaco.editor.getDiffEditors()[0] as any;
      ok(d.getModel().original.getValue() === 'versión HEAD' && d.getModel().modified.getValue() === 'contenido b', 'el diff muestra HEAD y el archivo');
      boton('Editar').click();
      await until(() => !root.querySelector('.monaco-diff-editor') && editores()[0]?.getModel()?.getValue() === 'contenido b', 'vuelve al editor');
    }
    if (caso === 3) {
      // Cambio de proyecto durante la carga.
      await abrir('/p/a.txt');
      teclear('pendiente');
      await appActions.selectProject('/q');
      await abrir('/q/c.txt');
      await montado();
      await until(() => editores()[0].getModel().getValue() === 'contenido c', 'Monaco muestra el archivo del proyecto nuevo');
      ok(ed.content('/p/a.txt') === 'pendiente' && ed.content('/q/c.txt') === 'contenido c', 'sin mezclar proyectos');
    }
    if (caso === 4) {
      // Desmontar durante la carga: no se crea ningún editor y lo escrito queda como borrador.
      await abrir('/p/b.txt');
      teclear('sin guardar');
      ok(!monacoIfLoaded(), 'Monaco aún cargando');
      quitar();
      await until(() => !!monacoIfLoaded(), 'Monaco termina de cargar');
      await wait(100);
      ok(!editores().length && !document.querySelector('.monaco-host'), 'nada se monta tras desmontar');
      ok(ed.content('/p/b.txt') === 'sin guardar' && Object.values(localStorage).some(v => String(v).includes('sin guardar')), 'borrador conservado');
      await report('PASS');
      return;
    }
    // Los borradores del caso no deben pasar al siguiente (localStorage.clear al arrancar).
    location.search = '?caso=' + (caso + 1);
  } catch (e: any) { await report('FAIL caso ' + caso + ': ' + (e?.stack || String(e))); }
})();
`;

test('Browser oculto no carga servicios nuevos y conserva la página abierta al ocultar y mostrar',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const visitas: string[] = [];
    const stubs = [0, 1].map(() => createServer((req, res) => {
      if (req.url === '/') visitas.push(req.headers.host ?? '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><link rel="icon" href="data:,"><p>servicio</p>');
    }));
    try {
      for (const s of stubs) await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
      const puertos = stubs.map(s => (s.address() as AddressInfo).port);
      const { report } = await runHarness({
        pages: { '/b.html': page('/b.tsx') },
        modules: { '/b.tsx': browserEntry(puertos) },
        json: { '/__visitas__': () => visitas },
        start: '/b.html',
        extraOrigins: puertos.map(p => `http://127.0.0.1:${p}`),
        timeoutMs: 60_000,
      });
      assert.equal(report, 'PASS', report);
    } finally {
      for (const s of stubs) { s.closeAllConnections(); s.close(); }
    }
  });

test('Archivos no carga Monaco sin archivo; el primer archivo o diff lo carga sin perder texto ni mezclar aperturas',
  { skip: !hasChromium(), timeout: 120_000 }, async () => {
    const { report } = await runHarness({
      pages: { '/e.html': page('/e.tsx') },
      modules: { '/e.tsx': ARCHIVOS },
      include: ['monaco-editor'],
      start: '/e.html',
      timeoutMs: 90_000,
    });
    assert.equal(report, 'PASS', report);
  });
