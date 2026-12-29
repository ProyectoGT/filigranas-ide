// #357: archivos con saltos mezclados, CR suelto o BOM no deben marcarse «sin guardar»
// por la unificación interna de Monaco al abrir, cambiar de archivo o volver.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer as createViteServer } from 'vite';
import solid from 'vite-plugin-solid';

import { launch, probe } from './mountChromium.ts';

function hasChromium(): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

const VIRTUAL_HTML = '/__editor_eol_test__.html';
const VIRTUAL_ENTRY = '/__editor_eol_test__.tsx';

const HARNESS_HTML = `<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>Editor EOL Mount Harness</title></head>
  <body>
    <div id="root" style="width:1000px;height:700px;position:relative"></div>
    <div id="guard-root"></div>
    <pre id="test-result">RUNNING</pre>
    <script type="module" src="${VIRTUAL_ENTRY}"></script>
  </body>
</html>`;

const HARNESS_TSX = `
const state = {
  disk: {} as Record<string, string>,
  writes: [] as { path: string; content: string; previous: string | null }[],
  unsaved: [] as number[],
};

(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => 1,
  invoke: async (cmd: string, args: any = {}) => {
    await Promise.resolve();
    switch (cmd) {
      case 'read_text': {
        const c = state.disk[args.path];
        if (c === undefined) throw new Error('archivo inexistente: ' + args.path);
        return c;
      }
      case 'write_text': {
        const current = state.disk[args.path];
        if (args.previous != null && current !== args.previous && current !== args.content) {
          throw new Error('El archivo cambió en disco.');
        }
        state.disk[args.path] = args.content;
        state.writes.push({ path: args.path, content: args.content, previous: args.previous ?? null });
        return null;
      }
      case 'git_diff_texts':
        return { old: 'linea 1\\nlinea 2\\n', new: 'linea 1\\nlinea 2\\n' };
      case 'editor_unsaved':
        state.unsaved.push(args.count);
        return null;
      case 'close_confirmed':
      case 'plugin:event|listen':
      case 'plugin:event|unlisten':
        return null;
      default:
        return [];
    }
  },
};

function ok(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(20);
  }
  throw new Error('Timeout: ' + msg);
}

(async () => {
  const resultEl = document.getElementById('test-result')!;
  try {
    const { render } = await import('solid-js/web');
    const { appActions, appState } = await import('/src/app/store.ts');
    const { Archivos } = await import('/src/next3/views/Simple.tsx');
    const { CloseGuard } = await import('/src/next3/ui/WindowChrome.tsx');
    const ed = await import('/src/next3/ui/editor.ts');
    const drafts = await import('/src/drafts.ts');
    const { loadMonaco } = await import('/src/monacoLoader.ts');

    localStorage.clear();
    drafts.resetPending();

    const P = '/repo';
    const OTHER = P + '/otro.txt';
    state.disk[OTHER] = 'otro archivo\\n';

    const casos: { id: string; path: string; text: string }[] = [
      { id: 'lf-final', path: P + '/lf-final.txt', text: 'a\\nb\\nc\\n' },
      { id: 'lf-sin-final', path: P + '/lf-sin-final.txt', text: 'a\\nb\\nc' },
      { id: 'crlf-final', path: P + '/crlf-final.txt', text: 'a\\r\\nb\\r\\nc\\r\\n' },
      { id: 'crlf-sin-final', path: P + '/crlf-sin-final.txt', text: 'a\\r\\nb\\r\\nc' },
      { id: 'mixto-lf-mayoria', path: P + '/mixto-lf.txt', text: 'a\\nb\\r\\nc\\n' },
      { id: 'mixto-crlf-mayoria', path: P + '/mixto-crlf.txt', text: 'a\\r\\nb\\r\\nc\\n' },
      { id: 'mixto-empate', path: P + '/mixto-empate.txt', text: 'a\\nb\\r\\n' },
      { id: 'mixto-sin-final', path: P + '/mixto-sin-final.txt', text: 'a\\nb\\r\\nc' },
      { id: 'cr-suelto', path: P + '/cr-suelto.txt', text: 'a\\rb\\rc' },
      { id: 'cr-suelto-final', path: P + '/cr-suelto-final.txt', text: 'a\\rb\\r' },
      { id: 'bom-lf', path: P + '/bom-lf.txt', text: '\\uFEFFa\\nb\\n' },
      { id: 'bom-crlf', path: P + '/bom-crlf.txt', text: '\\uFEFFa\\r\\nb\\r\\n' },
      { id: 'bom-mixto', path: P + '/bom-mixto.txt', text: '\\uFEFFa\\nb\\r\\nc\\n' },
      { id: 'bom-solo', path: P + '/bom-solo.txt', text: '\\uFEFF' },
      { id: 'vacio', path: P + '/vacio.txt', text: '' },
    ];
    for (const c of casos) state.disk[c.path] = c.text;

    void appActions.selectProject(P);
    const root = document.getElementById('root')!;
    const guardRoot = document.getElementById('guard-root')!;
    const fakeApp = { real: true, theme: () => 'claro' as const, toast: () => {}, project: () => ({ name: 'repo', path: P }) } as any;
    render(() => <Archivos app={fakeApp} />, root);
    render(() => <CloseGuard />, guardRoot);

    const findBtn = (label: string) =>
      [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
    const hasTag = () => root.querySelector('.code-head .tag')?.textContent?.trim() === 'sin guardar';
    const editorOf = (monaco: any) => monaco.editor.getEditors()[0];

    // Abrir el primer archivo para cargar Monaco real.
    await appActions.openFileInEditor(OTHER);
    const monacoMod = await loadMonaco();
    const monaco = monacoMod.monaco;
    await waitUntil(() => monaco.editor.getEditors().length > 0 && !!editorOf(monaco)?.getModel(), 'Monaco montado');

    // === 1 y 2: Abrir, cambiar a otro archivo, volver y alternar diff no marca modificado ni crea borrador ni toca disco ===
    for (const c of casos) {
      const writesBefore = state.writes.length;
      await appActions.openFileInEditor(c.path);
      await waitUntil(() => appState.openFile?.path === c.path, 'abierto ' + c.id);
      await wait(20);
      ok(!ed.dirty(c.path) && !hasTag(), c.id + ': limpio al abrir');
      ok(drafts.pendingFiles().length === 0, c.id + ': sin pendientes al abrir');

      await appActions.openFileInEditor(OTHER);
      await waitUntil(() => appState.openFile?.path === OTHER, 'cambiado a otro desde ' + c.id);
      await appActions.openFileInEditor(c.path);
      await waitUntil(() => appState.openFile?.path === c.path, 'vuelto a ' + c.id);
      await wait(20);
      ok(!ed.dirty(c.path) && !hasTag(), c.id + ': limpio tras cambiar de archivo y volver');
      ok(drafts.pendingFiles().length === 0, c.id + ': sin pendientes tras volver');

      // Alternar diff y volver a editar tampoco debe marcar sucio.
      findBtn('Cambios')!.click();
      await waitUntil(() => !!root.querySelector('.monaco-diff-editor'), c.id + ': entra en diff');
      findBtn('Editar')!.click();
      await waitUntil(() => !root.querySelector('.monaco-diff-editor') && monaco.editor.getEditors().length > 0, c.id + ': sale de diff');
      ok(!ed.dirty(c.path) && !hasTag(), c.id + ': limpio tras diff');

      ed.persistDrafts();
      ok(drafts.storedDraft(localStorage, c.path) === null, c.id + ': sin borrador guardado');
      ok(state.writes.length === writesBefore && state.disk[c.path] === c.text, c.id + ': disco intacto');
    }
    ok(state.unsaved.every(n => n === 0), 'editorUnsaved nunca pasó a > 0 sin editar: ' + JSON.stringify(state.unsaved));

    // === 4: Editar y deshacer hasta el contenido inicial (LF puro, mixto, CR suelto y BOM mixto) ===
    for (const id of ['lf-final', 'mixto-lf-mayoria', 'cr-suelto', 'bom-mixto']) {
      const c = casos.find(x => x.id === id)!;
      await appActions.openFileInEditor(c.path);
      await waitUntil(() => appState.openFile?.path === c.path, 'abrir para undo ' + id);
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(c.path) && hasTag(), id + ': marcado sucio tras editar');
      ok(drafts.pendingFiles().length === 1, id + ': pendiente tras editar');
      ed.persistDrafts();
      ok(drafts.storedDraft(localStorage, c.path) !== null, id + ': borrador creado tras editar');

      // Deshacer con Undo de Monaco vuelve a limpio y borra el borrador.
      e.trigger('test', 'undo', null);
      await waitUntil(() => !ed.dirty(c.path) && !hasTag(), id + ': limpio tras deshacer');
      ok(drafts.pendingFiles().length === 0, id + ': sin pendientes tras deshacer');
      ok(drafts.storedDraft(localStorage, c.path) === null, id + ': borrador retirado tras deshacer');
      ok(ed.content(c.path) === c.text, id + ': contenido lógico conserva base exacta tras deshacer');

      // Editar y borrar manualmente (Backspace equivalente) también vuelve a limpio.
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Y' }]);
      await waitUntil(() => ed.dirty(c.path), id + ': sucio antes de borrar');
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 2), text: '' }]);
      await waitUntil(() => !ed.dirty(c.path) && !hasTag(), id + ': limpio tras revertir manualmente');

      // Editar y pulsar Descartar tampoco deja el archivo sucio.
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Z' }]);
      await waitUntil(() => ed.dirty(c.path) && !!findBtn('Descartar'), id + ': sucio antes de descartar');
      findBtn('Descartar')!.click();
      await waitUntil(() => !ed.dirty(c.path) && !hasTag(), id + ': limpio tras pulsar Descartar');
      ok(drafts.pendingFiles().length === 0, id + ': sin pendientes tras Descartar');
    }

    // === 3: Ediciones reales sí marcan y se guardan (texto, solo un salto, cambio de EOL, BOM, vacío) ===
    // 3a. Solo añadir un salto de línea en archivo mixto.
    {
      const c = casos.find(x => x.id === 'mixto-lf-mayoria')!;
      await appActions.openFileInEditor(c.path);
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 2, 1, 2), text: '\\n' }]);
      await waitUntil(() => ed.dirty(c.path) && hasTag(), '3a: añadir salto marca sucio');
      findBtn('Guardar')!.click();
      await waitUntil(() => !ed.dirty(c.path) && !hasTag(), '3a: guardado');
      ok(state.disk[c.path] === 'a\\n\\nb\\nc\\n', '3a: disco guardado con el nuevo salto: ' + JSON.stringify(state.disk[c.path]));

      // Tras guardar, deshacer debe volver a marcar sucio (el disco ya tiene el contenido guardado).
      e.trigger('test', 'undo', null);
      await waitUntil(() => ed.dirty(c.path) && hasTag(), '3a: deshacer tras guardar vuelve a marcar sucio');
      findBtn('Descartar')!.click();
      await waitUntil(() => !ed.dirty(c.path), '3a: descartar tras undo post-guardado');
    }

    // 3b. Cambio intencional de fin de línea (pushEOL) en archivo mixto y en LF puro.
    {
      const c = casos.find(x => x.id === 'mixto-empate')!;
      await appActions.openFileInEditor(c.path);
      const model = editorOf(monaco).getModel();
      model.pushEOL(monaco.editor.EndOfLineSequence.CRLF);
      await waitUntil(() => ed.dirty(c.path) && hasTag(), '3b: pushEOL marca sucio en archivo mixto');
      findBtn('Guardar')!.click();
      await waitUntil(() => !ed.dirty(c.path), '3b: pushEOL guardado');
      ok(state.disk[c.path] === 'a\\r\\nb\\r\\n', '3b: guardado con CRLF: ' + JSON.stringify(state.disk[c.path]));
    }

    // 3c. Editar archivo con BOM + saltos mezclados conserva el BOM al guardar.
    {
      const c = casos.find(x => x.id === 'bom-mixto')!;
      await appActions.openFileInEditor(c.path);
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: '!' }]);
      await waitUntil(() => ed.dirty(c.path), '3c: bom-mixto sucio');
      findBtn('Guardar')!.click();
      await waitUntil(() => !ed.dirty(c.path), '3c: bom-mixto guardado');
      ok(state.disk[c.path] === '\\uFEFF!a\\nb\\nc\\n', '3c: BOM conservado al guardar: ' + JSON.stringify(state.disk[c.path]));
    }

    // 3d. Editar archivo vacío (solo un salto) marca y guarda.
    {
      const c = casos.find(x => x.id === 'vacio')!;
      await appActions.openFileInEditor(c.path);
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: '\\n' }]);
      await waitUntil(() => ed.dirty(c.path), '3d: vacio sucio');
      findBtn('Guardar')!.click();
      await waitUntil(() => !ed.dirty(c.path), '3d: vacio guardado');
      ok(state.disk[c.path] === e.getModel().getEOL(), '3d: vacio guardado con salto: ' + JSON.stringify(state.disk[c.path]));
    }

    // === 5: Borrador guardado previamente se recupera (cambio real Y cambio solo de saltos) ===
    {
      const pReal = P + '/borrador-real.txt';
      const pEol = P + '/borrador-solo-eol.txt';
      state.disk[pReal] = 'uno\\ndos\\r\\ntres\\n';
      state.disk[pEol] = 'uno\\ndos\\r\\ntres\\n';
      drafts.keepDrafts(localStorage, [
        { path: pReal, session: null, content: () => 'EDITADO\\ndos\\ntres\\n', disk: () => 'uno\\ndos\\r\\ntres\\n' },
        { path: pEol, session: null, content: () => 'uno\\ndos\\ntres\\n', disk: () => 'uno\\ndos\\r\\ntres\\n' },
      ]);

      await appActions.openFileInEditor(pReal);
      await waitUntil(() => ed.dirty(pReal) && hasTag(), '5a: borrador real recuperado y sucio');
      ok(root.textContent!.includes('Borrador recuperado'), '5a: aviso de borrador recuperado');
      await appActions.openFileInEditor(OTHER);
      await appActions.openFileInEditor(pReal);
      await waitUntil(() => appState.openFile?.path === pReal, '5a: vuelto tras cambiar');
      ok(ed.dirty(pReal) && ed.content(pReal) === 'EDITADO\\ndos\\ntres\\n', '5a: borrador real intacto tras volver');
      findBtn('Guardar')!.click();
      await waitUntil(() => !ed.dirty(pReal), '5a: borrador real guardado');
      ok(state.disk[pReal] === 'EDITADO\\ndos\\ntres\\n', '5a: disco actualizado con borrador real');

      // Borrador que solo difiere en saltos: nunca se descarta silenciosamente.
      await appActions.openFileInEditor(pEol);
      await waitUntil(() => ed.dirty(pEol) && hasTag(), '5b: borrador solo-saltos recuperado y conservado');
      ok(root.textContent!.includes('Borrador recuperado'), '5b: aviso visible para borrador solo-saltos');
      await appActions.openFileInEditor(OTHER);
      await appActions.openFileInEditor(pEol);
      await waitUntil(() => appState.openFile?.path === pEol, '5b: vuelto al borrador solo-saltos');
      ok(ed.dirty(pEol) && ed.content(pEol) === 'uno\\ndos\\ntres\\n', '5b: borrador solo-saltos no se pierde');
      findBtn('Descartar')!.click();
      await waitUntil(() => !ed.dirty(pEol), '5b: descartado explícitamente');
    }

    // === 6: Cambio externo en disco (archivo limpio y archivo sucio con conflicto) ===
    {
      const pExt = P + '/externo-mixto.txt';
      state.disk[pExt] = 'v1\\nlinea\\r\\nfin\\n';
      await appActions.openFileInEditor(pExt);
      await waitUntil(() => appState.openFile?.path === pExt, '6a: abierto limpio');
      ok(!ed.dirty(pExt), '6a: empieza limpio');

      // Cambio externo en disco mientras está limpio (también con saltos mezclados).
      await appActions.openFileInEditor(OTHER);
      state.disk[pExt] = 'v2\\nexterno\\r\\nfin\\n';
      await appActions.openFileInEditor(pExt);
      await waitUntil(() => appState.openFile?.path === pExt, '6a: reabierto tras cambio externo');
      ok(!ed.dirty(pExt) && !hasTag(), '6a: cambio externo en buffer limpio no marca sucio');
      ok(editorOf(monaco).getModel().getValue() === 'v2\\nexterno\\nfin\\n', '6a: modelo refrescado con contenido externo');

      // Ahora con buffer sucio: cambio externo se detecta como conflicto.
      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'LOCAL ' }]);
      await waitUntil(() => ed.dirty(pExt), '6b: marcado sucio');
      await appActions.openFileInEditor(OTHER);
      state.disk[pExt] = 'v3\\nremoto\\r\\nfin\\n';
      await appActions.openFileInEditor(pExt);
      await waitUntil(() => appState.openFile?.path === pExt, '6b: reabierto con conflicto');
      ok(ed.dirty(pExt) && root.textContent!.includes('El archivo cambió en disco'), '6b: conflicto detectado');
      ok(ed.baseOf(pExt) === 'v2\\nexterno\\r\\nfin\\n', '6b: conserva base original exacta');
      findBtn('Descartar')!.click();
      await waitUntil(() => !ed.dirty(pExt), '6b: descartar adopta v3 y queda limpio');
      ok(ed.baseOf(pExt) === 'v3\\nremoto\\r\\nfin\\n', '6b: base actualizada a v3');
    }

    resultEl.textContent = 'PASS';
    await fetch('/__editor_eol_report__', { method: 'POST', body: 'PASS' });
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    resultEl.textContent = msg;
    await fetch('/__editor_eol_report__', { method: 'POST', body: msg }).catch(() => {});
  }
})();
`;

test('Archivos (#357): saltos mezclados, CR suelto y BOM no marcan «sin guardar» sin editar; ediciones, undo, borradores y cambios externos funcionan',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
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
          name: 'editor-eol-mount-harness',
          configureServer(srv) {
            srv.middlewares.use((req, res, next) => {
              if (req.url === VIRTUAL_HTML) {
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(HARNESS_HTML);
                return;
              }
              if (req.url === '/__editor_eol_report__' && req.method === 'POST') {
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
          resolveId(id) {
            if (id === VIRTUAL_ENTRY) return VIRTUAL_ENTRY;
            return null;
          },
          load(id) {
            if (id === VIRTUAL_ENTRY) return HARNESS_TSX;
            return null;
          },
        },
      ],
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null },
    });

    await server.listen();
    const addr = server.httpServer?.address();
    assert.ok(addr && typeof addr === 'object');
    const origin = `http://127.0.0.1:${addr.port}`;
    const browser = await launch({ origins: [origin] });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + VIRTUAL_HTML } });
      const outcome = await Promise.race([
        reportDone,
        new Promise<string>((_, rej) => {
          timer = setTimeout(() => rej(new Error('Timeout esperando resultado del editor (último: ' + report + ')')), 45_000);
          timer.unref?.();
        }),
      ]);
      assert.equal(outcome, 'PASS', outcome);
    } finally {
      clearTimeout(timer);
      await browser.close();
      await server.close();
    }
  });
