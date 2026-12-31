// #318: lo que no se ve no se carga. Browser oculto no abre páginas y Archivos no trae Monaco
// hasta el primer archivo o diff. Componentes, store y Monaco reales; solo se sustituye el IPC.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build } from 'vite';
import { launch } from './mountChromium.ts';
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
      import('/src/next3/views/Browser.tsx'), import('/src/next3/ui/previewIntent.ts'),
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
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/ui/editor.ts'), import('/src/monacoLoader.ts'), import('/src/next3/views/Archivos.tsx'),
    ]);
    localStorage.clear();
    Object.assign(disco, { '/p/a.txt': 'uno\\r\\ndos', '/p/b.txt': 'contenido b', '/q/c.txt': 'contenido c' });
    await appActions.selectProject('/p');
    ok(appState.activeProject === '/p', 'proyecto activo');
    const root = document.getElementById('root')!;
    root.style.cssText = 'width:1000px;height:600px';
    const avisos: any[] = [];
    const app: any = { projectId: () => null, sessionId: () => null, w: { sessions: [] }, api: {}, real: true, theme: () => 'noche', toast: (t: any) => { avisos.push(t); }, project: () => ({ path: '/p', name: 'p' }) };
    const quitar = render(() => <Archivos app={app} />, root);
    const ta = () => root.querySelector('.editor-slot > textarea.code') as HTMLTextAreaElement | null;
    const editores = () => (monacoIfLoaded()?.monaco.editor.getEditors() ?? []) as any[];
    const pedido = () => performance.getEntriesByType('resource').some(r => /\\/src\\/monaco\\.ts/.test(r.name));
    const teclear = (t: string) => { const x = ta()!; x.focus(); x.value = t; x.setSelectionRange(t.length, t.length); x.dispatchEvent(new Event('input', { bubbles: true })); };
    const abrir = async (p: string) => ok(await appActions.openFileInEditor(p), 'abierto ' + p);
    const montado = () => until(() => !!root.querySelector('.monaco-host .monaco-editor'), 'Monaco montado');
    const boton = (t: string) => [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === t)!;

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
      boton('Ver cambios').click();
      await until(() => { if (avisos.length) throw new Error('aviso: ' + JSON.stringify(avisos)); return !!boton('Volver a editar'); }, 'modo diff');
      ok(!!ta(), 'el diff se pidió antes de que Monaco cargara');
      await until(() => !!root.querySelector('.monaco-host .monaco-diff-editor'), 'diff montado');
      const d = monacoIfLoaded()!.monaco.editor.getDiffEditors()[0] as any;
      ok(d.getModel().original.getValue() === 'versión HEAD' && d.getModel().modified.getValue() === 'contenido b', 'el diff muestra HEAD y el archivo');
      boton('Volver a editar').click();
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

// #346: un fallo al cargar Monaco no se queda para toda la sesión. El servidor responde 503 a
// src/monaco.ts hasta que la página lo arregla; ni el IPC ni el editor se sustituyen.
const REINTENTO = `${COMUN}
(async () => {
  try {
    const [{ render }, { appState, appActions }, ed, { loadMonaco, monacoIfLoaded }, { Archivos }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/ui/editor.ts'), import('/src/monacoLoader.ts'), import('/src/next3/views/Archivos.tsx'),
    ]);
    localStorage.clear();
    Object.assign(disco, { '/p/a.txt': 'uno\\r\\ndos', '/p/b.txt': 'contenido b', '/p/mixto.txt': 'a\\nb\\r\\nc\\nd', '/p/cr.txt': 'a\\r\\nb\\rc\\nd', '/q/c.txt': 'contenido c' });
    const invocar = (window as any).__TAURI_INTERNALS__.invoke;
    (window as any).__TAURI_INTERNALS__.invoke = async (cmd: string, args: any) => {
      if (cmd === 'write_text') { disco[args.path] = args.content; return null; }
      return invocar(cmd, args);
    };
    await appActions.selectProject('/p');
    const root = document.getElementById('root')!;
    root.style.cssText = 'width:1000px;height:600px';
    const avisos: any[] = [];
    const app: any = { projectId: () => null, sessionId: () => null, w: { sessions: [] }, api: {}, real: true, theme: () => 'noche', toast: (t: any) => { avisos.push(t); }, project: () => ({ path: '/p', name: 'p' }) };
    render(() => <Archivos app={app} />, root);
    const ta = () => root.querySelector('.editor-slot > textarea.code') as HTMLTextAreaElement | null;
    const fallos = () => [...root.querySelectorAll('.code-wrap > [role=status] .editor-callout')];
    const pedidos = async () => (await fetch('/__pedidos__')).json() as Promise<number>;
    const teclear = (t: string, desde = t.length, hasta = desde) => { const x = ta()!; x.focus(); x.value = t; x.setSelectionRange(desde, hasta); x.dispatchEvent(new Event('input', { bubbles: true })); };
    const abrir = async (p: string) => ok(await appActions.openFileInEditor(p), 'abierto ' + p);
    await until(() => !!ta(), 'hueco del editor');

    const region = root.querySelector('.code-wrap > [role=status]');
    ok(region && !region.textContent, 'la región del aviso existe vacía antes del fallo');

    phase('fallo');
    await abrir('/p/a.txt');
    teclear('uno\\ndos y más');
    await until(async () => await pedidos() === 1, 'primer intento');
    await until(() => fallos().length === 1, 'aviso de fallo visible');
    ok(region.isConnected && region.contains(fallos()[0]), 'el aviso llega a la región que ya existía');
    await wait(700);
    ok(await pedidos() === 1, 'sin reintentos automáticos');
    ok(ta()!.value === 'uno\\ndos y más' && document.activeElement === ta(), 'el texto y el foco siguen');
    ok(Object.values(localStorage).some(v => String(v).includes('dos y más')), 'borrador conservado');

    phase('guardar');
    ta()!.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await until(() => disco['/p/a.txt'] === 'uno\\r\\ndos y más' && !ed.dirty('/p/a.txt'), 'se guarda desde el editor provisional');
    teclear('uno\\ndos y más, sin guardar');

    phase('segundo-fallo');
    await abrir('/p/mixto.txt');
    await until(async () => await pedidos() === 2, 'abrir otro archivo vuelve a intentarlo');
    await until(() => loadMonaco().then(() => false, () => true), 'el fallo se resuelve');
    ok(fallos().length === 1 && avisos.length === 1, 'un único aviso, sin repetirse');
    teclear('a\\nb\\nc\\nd!');
    ok(ed.content('/p/mixto.txt') === 'a\\nb\\nc\\nd!', 'saltos mezclados: gana el mayoritario, como en Monaco: ' + JSON.stringify(ed.content('/p/mixto.txt')));

    await abrir('/p/cr.txt');
    teclear('a\\nb\\nc\\nd!');
    ok(ed.content('/p/cr.txt') === 'a\\r\\nb\\r\\nc\\r\\nd!', 'un CR suelto cuenta como retorno, como en Monaco: ' + JSON.stringify(ed.content('/p/cr.txt')));
    await until(() => loadMonaco().then(() => false, () => true), 'el fallo se resuelve');

    phase('otro-proyecto');
    await appActions.selectProject('/q');
    ok(!fallos().length, 'sin archivo en el proyecto nuevo no hay aviso');
    const previos = await pedidos();
    await abrir('/q/c.txt');
    ok(!fallos().length, 'el aviso del proyecto anterior no se adelanta al nuevo intento');
    await until(() => fallos().length === 1, 'si el nuevo intento falla, se avisa');
    ok(await pedidos() === previos + 1 && region.contains(fallos()[0]), 'un intento y la misma región');
    await appActions.selectProject('/p');

    phase('reintento');
    await fetch('/__arreglar__');
    await abrir('/p/a.txt');
    ok(appState.openFile?.path === '/p/a.txt' && ta()?.value === 'uno\\ndos y más, sin guardar', 'el borrador vuelve al editor provisional');
    teclear('uno\\ndos y más, sin guardar', 4, 7);
    await until(() => !!root.querySelector('.monaco-host .monaco-editor'), 'el reintento monta Monaco');
    const e = monacoIfLoaded()!.monaco.editor.getEditors()[0] as any;
    ok(e.getModel().getValue() === 'uno\\r\\ndos y más, sin guardar' && ed.dirty('/p/a.txt'), 'el borrador pasa a Monaco');
    const s = e.getSelection();
    ok(s.startLineNumber === 2 && s.startColumn === 1 && s.endLineNumber === 2 && s.endColumn === 4, 'selección conservada: ' + JSON.stringify(s));
    ok(!ta() && !fallos().length, 'el aviso se retira');
    await abrir('/p/mixto.txt');
    await until(() => e.getModel().getValue() === 'a\\nb\\nc\\nd!', 'el otro borrador también se conserva');
    await report('PASS');
  } catch (e: any) { await report('FAIL: ' + (e?.stack || String(e))); }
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

test('Si Monaco no carga, abrir un archivo lo reintenta sin perder texto, borradores ni guardado',
  { skip: !hasChromium(), timeout: 120_000 }, async () => {
    let roto = true;
    let pedidos = 0;
    const { report } = await runHarness({
      pages: { '/r.html': page('/r.tsx') },
      modules: { '/r.tsx': REINTENTO },
      json: { '/__pedidos__': () => pedidos, '/__arreglar__': () => { roto = false; return true; } },
      fail: path => { if (path !== '/src/monaco.ts') return false; pedidos++; return roto; },
      include: ['monaco-editor'],
      start: '/r.html',
      timeoutMs: 90_000,
    });
    assert.equal(report, 'PASS', report);
  });

// En el build, Vite precarga el JS y el CSS del chunk: son fallos distintos de los del servidor de
// desarrollo. Se compila el cargador real con un Monaco mínimo que trae su hoja de estilos.
test('En el build, si falla el JS o el CSS de Monaco, el siguiente intento lo carga con sus estilos',
  { skip: !hasChromium(), timeout: 120_000 }, async () => {
    const virtuales: Record<string, string> = {
      'entrada': `import { loadMonaco, monacoIfLoaded } from '/src/monacoLoader.ts';
        const intento = () => loadMonaco().then(() => 'ok ' + getComputedStyle(document.body).zIndex, () => 'fallo ' + monacoIfLoaded());
        (async () => {
          const r = [await intento()];
          await fetch('/arreglar');
          r.push(await intento(), String(await loadMonaco().then(m => m === monacoIfLoaded(), () => false)));
          await fetch('/informe', { method: 'POST', body: JSON.stringify(r) });
        })();`,
      'monaco-minimo': "import 'monaco-minimo.css'; export const monaco = {};",
      'monaco-minimo.css': 'body { position: relative; z-index: 7 }',
    };
    const salida = await build({
      configFile: false, root: process.cwd(), logLevel: 'silent', publicDir: false,
      plugins: [{
        name: 'monaco-minimo', enforce: 'pre',
        resolveId: (id, desde) => id === './monaco' && desde?.includes('monacoLoader') ? 'monaco-minimo' : id in virtuales ? id : null,
        load: id => virtuales[id] ?? null,
      }],
      build: { write: false, rollupOptions: { input: 'entrada' } },
    });
    const archivos = new Map((Array.isArray(salida) ? salida : [salida]).flatMap(o => 'output' in o ? o.output : [])
      .map(f => ['/' + f.fileName, { cuerpo: f.type === 'chunk' ? f.code : f.source, entrada: f.type === 'chunk' && f.isEntry }] as const));
    const entrada = [...archivos].find(([, f]) => f.entrada)![0];

    const probar = async (roto: RegExp) => {
      let falla = true;
      let fallos = 0;
      let informar!: (v: string) => void;
      const informe = new Promise<string>(r => { informar = r; });
      const servidor = createServer((req, res) => {
        const ruta = req.url ?? '';
        if (ruta === '/') { res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><link rel="icon" href="data:,"><body><script type="module" src="${entrada}"></script>`); return; }
        if (ruta === '/arreglar') { falla = false; res.end(); return; }
        if (ruta === '/informe') { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { res.end(); informar(b); }); return; }
        if (falla && ruta !== entrada && roto.test(ruta)) { fallos++; res.writeHead(503).end(); return; }
        const f = archivos.get(ruta);
        res.writeHead(f ? 200 : 404, { 'content-type': ruta.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(f?.cuerpo);
      });
      const evidenceDir = await mkdtemp(join(tmpdir(), 'filigranas-monaco-build-'));
      let navegador: Awaited<ReturnType<typeof launch>> | undefined;
      let reloj: ReturnType<typeof setTimeout> | undefined;
      try {
        await new Promise<void>(r => servidor.listen(0, '127.0.0.1', r));
        const origen = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
        navegador = await launch({ origins: [origen], headless: true, evidenceDir });
        await navegador.command({ sequence: 1, action: { kind: 'navigate', url: origen + '/' } });
        const r = await Promise.race([informe, new Promise<string>(ok => { reloj = setTimeout(() => ok('"sin informe"'), 20_000); })]);
        assert.ok(fallos > 0, `${roto}: el fallo se simuló`);
        assert.deepEqual(JSON.parse(r), ['fallo null', 'ok 7', 'true'], String(roto));
      } finally {
        clearTimeout(reloj);
        await navegador?.close().catch(() => {});
        servidor.closeAllConnections(); servidor.close();
        await rm(evidenceDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
      }
    };
    await probar(/\.js$/);
    await probar(/\.css$/);
  });
