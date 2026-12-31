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
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const state = {
  disk: {} as Record<string, string>,
  writes: [] as { path: string; content: string; previous: string | null }[],
  unsaved: [] as number[],
  writeMode: 'ok' as 'ok' | 'defer' | 'defer-ack',
  writeDeferreds: [] as Deferred<void>[],
  closed: 0,
  eventos: [] as ((e: unknown) => void)[],
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: (fn: unknown) => {
    const id = ++cbId;
    if (typeof fn === 'function') state.eventos.push(fn as (e: unknown) => void);
    return id;
  },
  invoke: async (cmd: string, args: any = {}) => {
    await Promise.resolve();
    switch (cmd) {
      case 'read_text': {
        const c = state.disk[args.path];
        if (c === undefined) throw new Error('archivo inexistente: ' + args.path);
        return c;
      }
      case 'write_text': {
        if (state.writeMode === 'defer') {
          const d = defer<void>();
          state.writeDeferreds.push(d);
          await d.promise;
        }
        const current = state.disk[args.path];
        if (args.previous != null && current !== args.previous && current !== args.content) {
          throw new Error('El archivo cambió en disco.');
        }
        state.disk[args.path] = args.content;
        state.writes.push({ path: args.path, content: args.content, previous: args.previous ?? null });
        if (state.writeMode === 'defer-ack') {
          const d = defer<void>();
          state.writeDeferreds.push(d);
          await d.promise;
        }
        return null;
      }
      case 'git_diff_texts':
        return { old: 'linea 1\\nlinea 2\\n', new: 'linea 1\\nlinea 2\\n' };
      case 'editor_unsaved':
        state.unsaved.push(args.count);
        return null;
      case 'close_confirmed':
        state.closed++;
        return null;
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
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 8000, diag?: () => string) {
  const t0 = Date.now();
  let polls = 0;
  let maxTickMs = 0;
  while (Date.now() - t0 < timeoutMs) {
    polls++;
    if (fn()) return;
    const tickStart = Date.now();
    await wait(20);
    maxTickMs = Math.max(maxTickMs, Date.now() - tickStart);
  }
  // Un solo tick retrasado puede agotar el plazo con la condición ya cumplida (#393).
  if (fn()) return;
  const extra = diag ? ' ' + diag() : '';
  throw new Error('Timeout: ' + msg + ' (elapsed=' + (Date.now() - t0) + 'ms polls=' + polls + ' maxTick=' + maxTickMs + 'ms' + extra + ')');
}

(async () => {
  const resultEl = document.getElementById('test-result')!;
  try {
    const { render } = await import('solid-js/web');
    const { appActions, appState } = await import('/src/app/store.ts');
    const { Archivos } = await import('/src/next3/views/Archivos.tsx');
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
    const fakeApp = { projectId: () => null, sessionId: () => null, w: { sessions: [] }, api: {}, real: true, theme: () => 'claro' as const, toast: () => {}, project: () => ({ name: 'repo', path: P }) } as any;
    render(() => <Archivos app={fakeApp} />, root);
    render(() => <CloseGuard />, guardRoot);

    const findBtn = (label: string) =>
      [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label) as HTMLButtonElement | undefined;
    const hasTag = () => !!findBtn('Guardar');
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
      findBtn('Ver cambios')!.click();
      await waitUntil(() => !!root.querySelector('.monaco-diff-editor'), c.id + ': entra en diff');
      findBtn('Volver a editar')!.click();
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
      await waitUntil(() => ed.dirty(c.path) && !!findBtn('Descartar cambios'), id + ': sucio antes de descartar');
      findBtn('Descartar cambios')!.click();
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
      findBtn('Descartar cambios')!.click();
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
      ok(root.textContent!.includes('Tenías cambios sin guardar'), '5a: aviso de borrador recuperado');
      // M1: teclear y deshacer sobre un borrador recuperado NO puede darlo por limpio ni borrar el borrador.
      {
        const e = editorOf(monaco);
        e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Q' }]);
        e.trigger('test', 'undo', null);
        await wait(20);
        ok(ed.dirty(pReal) && hasTag(), '5a-M1: sigue sucio tras teclear y deshacer en borrador recuperado');
        ok(drafts.pendingFiles().some(f => f.path === pReal), '5a-M1: sigue pendiente tras deshacer');
        ed.persistDrafts();
        ok(drafts.storedDraft(localStorage, pReal)?.content === 'EDITADO\\ndos\\ntres\\n', '5a-M1: borrador conservado tras deshacer');
      }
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
      ok(root.textContent!.includes('Tenías cambios sin guardar'), '5b: aviso visible para borrador solo-saltos');
      {
        const e = editorOf(monaco);
        e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Q' }]);
        e.trigger('test', 'undo', null);
        await wait(20);
        ok(ed.dirty(pEol) && hasTag(), '5b-M1: sigue sucio tras teclear y deshacer en borrador solo-saltos');
        ok(drafts.pendingFiles().some(f => f.path === pEol), '5b-M1: sigue pendiente tras deshacer');
        ed.persistDrafts();
        ok(drafts.storedDraft(localStorage, pEol)?.content === 'uno\\ndos\\ntres\\n', '5b-M1: borrador solo-saltos conservado tras deshacer');
      }
      await appActions.openFileInEditor(OTHER);
      await appActions.openFileInEditor(pEol);
      await waitUntil(() => appState.openFile?.path === pEol, '5b: vuelto al borrador solo-saltos');
      ok(ed.dirty(pEol) && ed.content(pEol) === 'uno\\ndos\\ntres\\n', '5b: borrador solo-saltos no se pierde');
      findBtn('Descartar cambios')!.click();
      await waitUntil(() => !ed.dirty(pEol), '5b: descartado explícitamente');

      // M1 (modelo ya existente): repetir borrador solo-saltos sobre un archivo ya abierto antes.
      const pEolYaAbierto = P + '/borrador-solo-eol-reabierto.txt';
      state.disk[pEolYaAbierto] = 'uno\\ndos\\r\\ntres\\n';
      await appActions.openFileInEditor(pEolYaAbierto);
      await waitUntil(() => appState.openFile?.path === pEolYaAbierto && !ed.dirty(pEolYaAbierto), '5c: abierto limpio');
      await appActions.openFileInEditor(OTHER);
      drafts.keepDrafts(localStorage, [
        { path: pEolYaAbierto, session: null, content: () => 'uno\\ndos\\ntres\\n', disk: () => 'uno\\ndos\\r\\ntres\\n' },
      ]);
      await appActions.openFileInEditor(pEolYaAbierto);
      await waitUntil(() => ed.dirty(pEolYaAbierto) && hasTag(), '5c: borrador recuperado sobre modelo existente');
      {
        const e = editorOf(monaco);
        e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Q' }]);
        e.trigger('test', 'undo', null);
        await wait(20);
        ok(ed.dirty(pEolYaAbierto) && hasTag(), '5c-M1: sigue sucio tras deshacer en modelo reutilizado');
        ok(drafts.pendingFiles().some(f => f.path === pEolYaAbierto), '5c-M1: sigue pendiente tras deshacer');
        ed.persistDrafts();
        ok(drafts.storedDraft(localStorage, pEolYaAbierto)?.content === 'uno\\ndos\\ntres\\n', '5c-M1: borrador conservado');
      }
      findBtn('Descartar cambios')!.click();
      await waitUntil(() => !ed.dirty(pEolYaAbierto), '5c: descartado');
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
      findBtn('Descartar cambios')!.click();
      await waitUntil(() => !ed.dirty(pExt), '6b: descartar adopta v3 y queda limpio');
      ok(ed.baseOf(pExt) === 'v3\\nremoto\\r\\nfin\\n', '6b: base actualizada a v3');
    }

    // === 7 (B1): write_text retenido: deshacer durante guardado, cambiar de archivo y volver, fallo de guardado ===
    const variantesB1: { id: string; text: string; expectedSaved: string }[] = [
      { id: 'lf', text: 'a\\nb\\nc\\n', expectedSaved: 'Xa\\nb\\nc\\n' },
      { id: 'mixto', text: 'a\\nb\\r\\nc\\n', expectedSaved: 'Xa\\nb\\nc\\n' },
      { id: 'bom', text: '\\uFEFFa\\nb\\r\\nc\\n', expectedSaved: '\\uFEFFXa\\nb\\nc\\n' },
      { id: 'cr', text: 'a\\rb\\rc', expectedSaved: 'Xa\\r\\nb\\r\\nc' },
    ];

    // 7a. Guardar y deshacer en vuelo (permaneciendo en el archivo): al terminar, queda sucio, pendiente y con borrador.
    for (const v of variantesB1) {
      const p = P + '/b1-undo-' + v.id + '.txt';
      state.disk[p] = v.text;
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p && !ed.dirty(p), '7a abrir ' + v.id);
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(p), '7a sucio ' + v.id);

      state.writeMode = 'defer';
      findBtn('Guardar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 1, '7a escritura en vuelo ' + v.id);

      // Deshacer mientras write_text sigue pendiente.
      e.trigger('test', 'undo', null);
      await wait(20);
      ok(drafts.pendingFiles().some(f => f.path === p), '7a ' + v.id + ': sigue pendiente mientras la escritura está en vuelo');

      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk[p] === v.expectedSaved, '7a escritura completada ' + v.id);
      await wait(30);

      ok(ed.dirty(p) && hasTag(), '7a ' + v.id + ': sigue sucio tras terminar guardado');
      ok(ed.content(p) === v.text, '7a ' + v.id + ': editor conserva lo deshecho');
      ok(drafts.pendingFiles().some(f => f.path === p), '7a ' + v.id + ': pendiente registrado tras terminar guardado');
      ok(state.unsaved.at(-1) === 1, '7a ' + v.id + ': editor_unsaved es 1');
      ed.persistDrafts();
      const stored = drafts.storedDraft(localStorage, p);
      ok(stored !== null && stored.content === v.text && stored.disk === v.expectedSaved, '7a ' + v.id + ': borrador persistido con la base nueva');

      // Guardar de nuevo escribe lo deshecho y limpia.
      findBtn('Guardar')!.click();
      await waitUntil(() => !ed.dirty(p) && state.disk[p] === v.text, '7a ' + v.id + ': segundo guardado escribe lo deshecho');
      ok(drafts.pendingFiles().length === 0, '7a ' + v.id + ': limpio tras segundo guardado');
    }

    // 7b. Guardar, deshacer en vuelo, cambiar a otro archivo ANTES de que termine el guardado, dejar que termine y volver.
    for (const v of variantesB1) {
      const p = P + '/b1-switch-' + v.id + '.txt';
      state.disk[p] = v.text;
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p && !ed.dirty(p), '7b abrir ' + v.id);
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(p), '7b sucio ' + v.id);

      state.writeMode = 'defer';
      findBtn('Guardar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 1, '7b escritura en vuelo ' + v.id);

      e.trigger('test', 'undo', null);
      await appActions.openFileInEditor(OTHER);
      await waitUntil(() => appState.openFile?.path === OTHER, '7b cambiado a OTHER ' + v.id);

      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk[p] === v.expectedSaved, '7b escritura completada en otro archivo ' + v.id);
      await wait(30);

      ok(drafts.pendingFiles().some(f => f.path === p), '7b ' + v.id + ': sigue pendiente tras terminar en segundo plano');
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p, '7b vuelto a ' + v.id);
      await wait(20);
      ok(ed.dirty(p) && hasTag(), '7b ' + v.id + ': al volver sigue sucio (no muestra Xa como limpio)');
      ok(ed.content(p) === v.text, '7b ' + v.id + ': al volver conserva lo deshecho');
      ok(drafts.pendingFiles().some(f => f.path === p), '7b ' + v.id + ': pendiente presente al volver');
      ed.persistDrafts();
      ok(drafts.storedDraft(localStorage, p)?.content === v.text, '7b ' + v.id + ': borrador conservado al volver');

      findBtn('Descartar cambios')!.click();
      await waitUntil(() => !ed.dirty(p), '7b ' + v.id + ': descartado');

      // 7b-B2: teclear X, guardar, seguir tecleando Y y cambiar de archivo antes de la respuesta;
      // al volver no debe salir conflicto falso y un nuevo guardado (tras teclear Z) debe funcionar.
      const pB2 = P + '/b2-switch-' + v.id + '.txt';
      state.disk[pB2] = v.text;
      await appActions.openFileInEditor(pB2);
      await waitUntil(() => appState.openFile?.path === pB2 && !ed.dirty(pB2), '7b-B2 abrir ' + v.id);
      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(pB2), '7b-B2 sucio ' + v.id);

      state.writeMode = 'defer';
      findBtn('Guardar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 1, '7b-B2 escritura en vuelo ' + v.id);
      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Y' }]);
      await appActions.openFileInEditor(OTHER);
      await waitUntil(() => appState.openFile?.path === OTHER, '7b-B2 en OTHER ' + v.id);

      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk[pB2] === v.expectedSaved, '7b-B2 escritura completada ' + v.id);
      await wait(30);

      await appActions.openFileInEditor(pB2);
      await waitUntil(() => appState.openFile?.path === pB2, '7b-B2 vuelto a ' + v.id);
      await wait(20);
      ok(!root.textContent!.includes('El archivo cambió en disco'), '7b-B2 ' + v.id + ': sin falso conflicto al volver');
      ok(ed.baseOf(pB2) === v.expectedSaved, '7b-B2 ' + v.id + ': base actualizada al guardado completado');
      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Z' }]);
      findBtn('Guardar')!.click();
      await waitUntil(() => !ed.dirty(pB2) && state.disk[pB2] === v.expectedSaved.replace('X', 'ZYX'), '7b-B2 ' + v.id + ': guardado posterior funciona');
    }

    // 7c. Guardar, deshacer en vuelo y la escritura FALLA: al terminar, el buffer coincide con el disco y queda limpio.
    for (const v of variantesB1) {
      const p = P + '/b1-fail-' + v.id + '.txt';
      state.disk[p] = v.text;
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p && !ed.dirty(p), '7c abrir ' + v.id);
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(p), '7c sucio ' + v.id);

      state.writeMode = 'defer';
      findBtn('Guardar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 1, '7c escritura en vuelo ' + v.id);

      e.trigger('test', 'undo', null);
      await wait(20);
      ok(drafts.pendingFiles().some(f => f.path === p), '7c ' + v.id + ': pendiente mientras falla o completa');

      for (const d of state.writeDeferreds) d.reject(new Error('error de disco simulado'));
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => !ed.dirty(p) && !hasTag(), '7c ' + v.id + ': limpio tras fallar la escritura con buffer igual al disco', 8000, () => JSON.stringify({
        dirty: ed.dirty(p), tag: hasTag(), content: ed.content(p), base: ed.baseOf(p), disk: state.disk[p],
        model: e.getModel()?.getValue(), pending: drafts.pendingFiles().length, draft: drafts.storedDraft(localStorage, p),
      }));
      ok(state.disk[p] === v.text, '7c ' + v.id + ': disco intacto');
      ok(drafts.pendingFiles().length === 0, '7c ' + v.id + ': sin pendientes tras fallo');
      ok(drafts.storedDraft(localStorage, p) === null, '7c ' + v.id + ': sin borrador tras fallo');
    }

    // 7d. Dos guardados seguidos del mismo archivo + saveAll con undo en vuelo.
    {
      const p = P + '/b1-doble-saveall.txt';
      const orig = 'a\\nb\\r\\nc\\n';
      state.disk[p] = orig;
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p && !ed.dirty(p), '7d abrir');
      const e = editorOf(monaco);
      e.executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(p), '7d sucio');

      // Dos guardados seguidos mientras el primero está en vuelo.
      state.writeMode = 'defer';
      findBtn('Guardar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 1, '7d primer guardado en vuelo');
      e.trigger('test', 'undo', null);
      findBtn('Guardar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 2, '7d segundo guardado en vuelo');

      state.writeDeferreds[0].resolve();
      await waitUntil(() => state.disk[p] === 'Xa\\nb\\nc\\n', '7d primer guardado llega');
      state.writeDeferreds[1].resolve(); // rechazará por previous !== disco actual
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await wait(40);
      ok(ed.dirty(p) && drafts.pendingFiles().some(f => f.path === p), '7d: sigue sucio y pendiente tras dos guardados');
      ok(ed.content(p) === orig, '7d: conserva lo deshecho');

      // M3: CloseGuard real («Guardar y cerrar») con undo en vuelo: al terminar write_text no cierra,
      // muestra aviso y conserva pendiente y borrador (falla si se quita beginSave de WindowChrome.tsx).
      const pAll = P + '/b1-saveall.txt';
      state.disk[pAll] = orig;
      findBtn('Descartar cambios')!.click();
      await waitUntil(() => !ed.dirty(p), '7d descartar p');
      await appActions.openFileInEditor(pAll);
      await waitUntil(() => appState.openFile?.path === pAll && !ed.dirty(pAll), '7d abrir pAll');
      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(pAll), '7d pAll sucio');

      state.closed = 0;
      for (const fn of state.eventos) fn({ event: 'close-guard', payload: null });
      const guardBtn = (label: string) =>
        [...guardRoot.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label) as HTMLButtonElement | undefined;
      await waitUntil(() => !!guardBtn('Guardar y cerrar'), '7d CloseGuard abierto');

      state.writeMode = 'defer';
      guardBtn('Guardar y cerrar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 1, '7d CloseGuard escritura en vuelo');
      editorOf(monaco).trigger('test', 'undo', null);
      await wait(20);
      ok(drafts.pendingFiles().some(f => f.path === pAll), '7d CloseGuard: pendiente durante escritura');

      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk[pAll] === 'Xa\\nb\\nc\\n', '7d CloseGuard escritura completada');
      await wait(40);
      ok(state.closed === 0, '7d CloseGuard: no cierra si se deshizo en vuelo');
      ok(guardRoot.textContent!.includes('Hay cambios nuevos sin guardar'), '7d CloseGuard: avisa de cambios nuevos');
      ok(ed.dirty(pAll) && drafts.pendingFiles().some(f => f.path === pAll), '7d CloseGuard: sigue pendiente al terminar');
      ok(ed.content(pAll) === orig, '7d CloseGuard: editor conserva lo deshecho sobre disco nuevo');
      ed.persistDrafts();
      ok(drafts.storedDraft(localStorage, pAll)?.content === orig, '7d CloseGuard: borrador persistido');
      guardBtn('Cancelar')?.click();
    }

    // === 8 (Review 3): observed vs confirmación tardía en ambos órdenes ===
    // 8a. Escritura llega a disco (acuse retenido), cambio externo, reapertura con conflicto, llega acuse tardío y Descartar debe mostrar el disco externo.
    {
      const p = P + '/r3-late-ack.txt';
      state.disk[p] = 'a\\nb\\n';
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p && !ed.dirty(p), '8a abrir');
      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(p), '8a sucio Xa');

      state.writeMode = 'defer-ack';
      findBtn('Guardar')!.click();
      await waitUntil(() => state.disk[p] === 'Xa\\nb\\n' && state.writeDeferreds.length === 1, '8a disco en Xa y acuse retenido');

      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Y' }]);
      await appActions.openFileInEditor(OTHER);
      await waitUntil(() => appState.openFile?.path === OTHER, '8a cambiado a OTHER');

      state.disk[p] = 'externo\\nb\\n';
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p, '8a reabierto con cambio externo');
      ok(root.textContent!.includes('El archivo cambió en disco'), '8a conflicto visible');
      ok(ed.content(p) === 'YXa\\nb\\n', '8a conserva edición local');

      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await wait(40);

      findBtn('Descartar cambios')!.click();
      await waitUntil(() => !ed.dirty(p) && !hasTag(), '8a limpio tras Descartar');
      ok(ed.content(p) === 'externo\\nb\\n', '8a Descartar muestra el disco externo, no Xa: ' + JSON.stringify(ed.content(p)));
      ok(editorOf(monaco).getModel().getValue() === 'externo\\nb\\n', '8a modelo coincide con disco externo');
    }

    // 8b. Orden contrario: se vuelve a leer ANTES de que la escritura llegue al disco; al completar y pulsar Descartar debe mostrar Xa (el disco actual), no el texto antiguo.
    {
      const p = P + '/r3-read-before-write.txt';
      state.disk[p] = 'a\\nb\\n';
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p && !ed.dirty(p), '8b abrir');
      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'X' }]);
      await waitUntil(() => ed.dirty(p), '8b sucio Xa');

      state.writeMode = 'defer';
      findBtn('Guardar')!.click();
      await waitUntil(() => state.writeDeferreds.length === 1, '8b escritura retenida antes de tocar disco');

      editorOf(monaco).executeEdits('test', [{ range: new monaco.Range(1, 1, 1, 1), text: 'Y' }]);
      await appActions.openFileInEditor(OTHER);
      await waitUntil(() => appState.openFile?.path === OTHER, '8b en OTHER');
      await appActions.openFileInEditor(p);
      await waitUntil(() => appState.openFile?.path === p, '8b reabierto leyendo disco antiguo a');

      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk[p] === 'Xa\\nb\\n', '8b escritura llega al disco');
      await wait(40);

      findBtn('Descartar cambios')!.click();
      await waitUntil(() => !ed.dirty(p) && !hasTag(), '8b limpio tras Descartar');
      ok(ed.content(p) === 'Xa\\nb\\n', '8b Descartar muestra Xa (disco actual), no el texto antiguo: ' + JSON.stringify(ed.content(p)));
      ok(editorOf(monaco).getModel().getValue() === 'Xa\\nb\\n', '8b modelo coincide con disco Xa');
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
    let browser: Awaited<ReturnType<typeof launch>> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      browser = await launch({ origins: [origin] });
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
      await browser?.close();
      await server.close();
    }
  });
