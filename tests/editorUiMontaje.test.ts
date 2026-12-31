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

const VIRTUAL_HTML = '/__editor_ui_test__.html';
const VIRTUAL_ENTRY = '/__editor_ui_test__.tsx';

const HARNESS_HTML = `<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>Editor UI Mount Harness</title></head>
  <body>
    <div id="root" style="width:1000px;height:700px;position:relative"></div>
    <div id="guard-root"></div>
    <pre id="test-result">RUNNING</pre>
    <script type="module" src="${VIRTUAL_ENTRY}"></script>
  </body>
</html>`;

// Monta el editor y el aviso de cierre REALES (Simple.tsx/WindowChrome.tsx) con el store,
// el contrato IPC, el editor (Monaco de verdad si carga) y los borradores reales. Solo el
// invoke de Tauri se sustituye: implementa `write_text` de src-tauri/src/files.rs (rechaza si
// el disco no es la base ni lo que se guarda; acepta reescribir lo mismo) y permite sostener
// el guardado en vuelo para el caso asíncrono. Nada se replica ni se ancla a texto fuente.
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
  writeMode: 'ok' as 'ok' | 'defer',
  writeDeferreds: [] as Deferred<void>[],
  calls: [] as string[],
  closed: 0,
  unsaved: [] as number[],
  diffCalls: [] as { project: string; path: string; orig: string | null }[],
  diffRefCalls: [] as { project: string; mode: string; path: string; session: number | null }[],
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
    await Promise.resolve(); // el IPC real responde siempre fuera del turno que lo llama: evita juzgar estados a medio drenar
    state.calls.push(cmd);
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
          throw new Error('El archivo cambió en disco. Conserva tu borrador antes de abrir la versión actual.');
        }
        state.disk[args.path] = args.content;
        return null;
      }
      case 'git_diff_texts': {
        state.diffCalls.push({ project: args.project, path: args.path, orig: args.orig ?? null });
        const p = String(args.path ?? '');
        const invalid = !p || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.includes(String.fromCharCode(92))
          || p.split('/').some(seg => seg === '' || seg === '.' || seg === '..');
        if (invalid) throw new Error('ruta no válida: ' + p);
        return { old: 'versión HEAD', new: 'versión del árbol' };
      }
      case 'git_diff_ref': {
        state.diffRefCalls.push({ project: args.project, mode: args.mode, path: args.path, session: args.session ?? null });
        return { old: 'versión ref', new: 'versión worktree' };
      }
      case 'editor_unsaved': state.unsaved.push(args.count); return null;
      case 'close_confirmed': state.closed++; return null;
      case 'plugin:event|listen': return null;
      case 'plugin:event|unlisten': return null;
      default: throw new Error('comando IPC inesperado: ' + cmd);
    }
  },
};

function assert2(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(20);
  }
  throw new Error('Timeout: ' + msg);
}

const resultEl = document.getElementById('test-result')!;

(async () => {
  try {
    const [{ render }, { appState, appActions }, ed, drafts, { monacoIfLoaded }, { Archivos }, { CloseGuard }] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/next3/ui/editor.ts'),
      import('/src/drafts.ts'),
      import('/src/monacoLoader.ts'),
      import('/src/next3/views/Archivos.tsx'),
      import('/src/next3/ui/WindowChrome.tsx'),
    ]);

    appState.activeProject = '/p';
    appState.workspaceFiles = [];
    const appToasts: { tone?: string; title?: string; detail?: string }[] = [];
    const fakeApp: any = {
      projectId: () => null, sessionId: () => null, w: { sessions: [] }, api: {}, 
      real: true,
      theme: () => 'noche',
      toast: (t: any) => { appToasts.push(t); },
      project: () => ({ path: appState.activeProject ?? '/p', name: 'p' }),
    };
    const vistaRoot = document.getElementById('root')!;
    const guardRoot = document.getElementById('guard-root')!;
    render(() => <Archivos app={fakeApp} />, vistaRoot);
    render(() => <CloseGuard />, guardRoot);

    const boton = (scope: ParentNode, txt: string): HTMLButtonElement => {
      const b = [...scope.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') ?? x.textContent ?? '').trim() === txt);
      if (!b) throw new Error('botón no encontrado: ' + txt);
      return b as HTMLButtonElement;
    };
    const aviso = () => vistaRoot.querySelector('.ht-av');
    // El sustituto real de editor.ts es hijo directo del hueco con class «code»; el textarea
    // que Monaco mete dentro de su host es interno y no sirve para conducir la edición.
    const textarea = () => vistaRoot.querySelector('.editor-slot > textarea.code') as HTMLTextAreaElement | null;
    const abrir = (p: string) => appActions.openFileInEditor(p);
    const toast = () => appState.toasts.at(-1)?.message ?? '';

    // Escribir como el usuario: en el textarea real mientras Monaco carga, y en el modelo
    // real de Monaco (que dispara su onDidChangeContent) cuando ya montó.
    const editar = (texto: string) => {
      const ta = textarea();
      if (ta) { ta.value = texto; ta.dispatchEvent(new Event('input', { bubbles: true })); return; }
      const m: any = monacoIfLoaded();
      const editor = m?.monaco?.editor?.getEditors?.()?.[0];
      const model = editor?.getModel?.();
      if (!model) throw new Error('sin superficie de edición');
      model.setValue(texto);
    };
    // Guardar como el usuario: ⌘S en el textarea real; el botón Guardar real con Monaco.
    const guardar = () => {
      const ta = textarea();
      if (ta) { ta.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true })); return; }
      boton(vistaRoot, 'Guardar').click();
    };
    const abrirGuardia = async () => {
      for (const fn of state.eventos) fn({ event: 'close-guard', id: 0, payload: null });
      await waitUntil(() => !!guardRoot.querySelector('.scrim.guard'), 'diálogo de cierre visible');
    };
    const escribirDisco = (p: string, c: string) => { state.disk[p] = c; };
    const pendientes = () => drafts.pendingFiles().map((f: any) => f.path);

    const limpiar = () => {
      drafts.resetPending();
      localStorage.clear();
      state.calls.length = 0;
      state.closed = 0;
      state.unsaved.length = 0;
      state.diffCalls.length = 0;
      state.diffRefCalls.length = 0;
      appToasts.length = 0;
      appState.toasts = [];
    };

    // 1. Buffer sucio + cambio externo: «Guardar» no sobrescribe y conserva el estado.
    {
      limpiar();
      escribirDisco('/p/a.txt', 'original');
      await abrir('/p/a.txt');
      await waitUntil(() => !!textarea() || !!monacoIfLoaded(), 'editor listo');
      editar('mi cambio');
      await waitUntil(() => ed.dirty('/p/a.txt'), 'buffer sucio');
      escribirDisco('/p/a.txt', 'externo');
      guardar();
      await waitUntil(() => /El archivo cambió en disco/.test(toast()), 'rechazo del guardado');
      assert2(state.disk['/p/a.txt'] === 'externo', 'el disco conserva el cambio externo');
      assert2(ed.content('/p/a.txt') === 'mi cambio', 'el buffer no se toca');
      assert2(ed.baseOf('/p/a.txt') === 'original', 'la base de edición sigue siendo la original');
      assert2(ed.dirty('/p/a.txt') === true, 'sigue sucio');
      assert2(pendientes().includes('/p/a.txt'), 'el borrador sigue pendiente');
    }

    // 2. Lo mismo con «Guardar y cerrar» real: falla, no cierra y conserva el borrador.
    {
      limpiar();
      escribirDisco('/p/b.txt', 'original');
      await abrir('/p/b.txt');
      await waitUntil(() => ed.dirty('/p/b.txt') === false, 'archivo abierto');
      editar('mi cambio');
      escribirDisco('/p/b.txt', 'externo');
      await abrirGuardia();
      boton(guardRoot, 'Guardar y cerrar').click();
      await waitUntil(() => !!guardRoot.querySelector('.card-err'), 'error visible en el diálogo');
      assert2(state.closed === 0, 'la ventana no se cierra con un guardado fallido');
      assert2(state.disk['/p/b.txt'] === 'externo', 'nada se sobrescribe sin decisión');
      assert2(/No se pudo guardar .*b\\.txt/.test(guardRoot.querySelector('.card-err')!.textContent ?? ''), 'fallo nombrado');
      assert2(pendientes().includes('/p/b.txt'), 'el fallido queda pendiente');
      boton(guardRoot, 'Conservar borrador').click();
      await waitUntil(() => state.closed === 1, 'conservar cierra la ventana');
      assert2(!!drafts.storedDraft(localStorage, '/p/b.txt'), 'el borrador queda conservado');
    }

    // 3. «Guardar y cerrar» con lote mixto: el sano se guarda; el conflictivo se conserva.
    {
      limpiar();
      escribirDisco('/p/sano.txt', 's0');
      escribirDisco('/p/conflictivo.txt', 'c0');
      await abrir('/p/sano.txt');
      await waitUntil(() => ed.dirty('/p/sano.txt') === false, 'sano abierto');
      editar('s1');
      await abrir('/p/conflictivo.txt');
      await waitUntil(() => ed.dirty('/p/conflictivo.txt') === false, 'conflictivo abierto');
      editar('c1');
      escribirDisco('/p/conflictivo.txt', 'externo');
      await abrirGuardia();
      boton(guardRoot, 'Guardar y cerrar').click();
      await waitUntil(() => !!guardRoot.querySelector('.card-err'), 'fallo visible en el diálogo');
      assert2(state.closed === 0, 'con un fallido no cierra');
      assert2(state.disk['/p/conflictivo.txt'] === 'externo', 'el conflictivo no se pisa');
      assert2(drafts.storedDraft(localStorage, '/p/sano.txt') === null, 'el guardado retira su borrador');
      assert2(pendientes().includes('/p/conflictivo.txt') && !pendientes().includes('/p/sano.txt'), 'solo queda pendiente el conflictivo (hay: ' + pendientes().join(',') + ')');
      boton(guardRoot, 'Cancelar').click();
      await waitUntil(() => !guardRoot.querySelector('.scrim.guard'), 'diálogo cerrado');
    }

    // 4. «Guardar» sin conflicto: limpia, retira el borrador y reaparece sin aviso.
    {
      limpiar();
      escribirDisco('/p/ok.txt', 'original');
      await abrir('/p/ok.txt');
      await waitUntil(() => ed.dirty('/p/ok.txt') === false, 'abierto');
      editar('mi cambio');
      guardar();
      await waitUntil(() => /Archivo guardado/.test(toast()), 'confirmación de guardado');
      assert2(state.disk['/p/ok.txt'] === 'mi cambio');
      assert2(ed.dirty('/p/ok.txt') === false, 'queda limpio');
      assert2(pendientes().length === 0, 'sin pendientes');
      await abrir('/p/ok.txt');
      await waitUntil(() => !aviso(), 'reapertura sin aviso');
    }

    // 5. Reapertura de borrador tras «reiniciar» (ruta nueva, borrador conservado en disco).
    {
      limpiar();
      escribirDisco('/p/reini.txt', 'externo');
      drafts.keepDrafts(localStorage, [{ path: '/p/reini.txt', session: null, content: () => 'borrador', disk: () => 'original' }]);
      await abrir('/p/reini.txt');
      await waitUntil(() => !!aviso(), 'aviso de borrador recuperado');
      const av = aviso() as HTMLElement;
      assert2(/El archivo cambió en disco\. Este es tu borrador/.test(av.textContent ?? ''), 'avisado como conflicto');
      assert2(ed.content('/p/reini.txt') === 'borrador', 'se recupera el contenido del borrador');
      assert2(ed.baseOf('/p/reini.txt') === 'original', 'la base es la del borrador');
      guardar();
      await waitUntil(() => /El archivo cambió en disco/.test(toast()), 'guardado rechazado');
      assert2(state.disk['/p/reini.txt'] === 'externo', 'sin pisar');
      assert2(ed.dirty('/p/reini.txt') === true, 'sigue sucio');
      boton(vistaRoot, 'Descartar cambios').click();
      await waitUntil(() => ed.dirty('/p/reini.txt') === false, 'descartado');
      assert2(state.disk['/p/reini.txt'] === 'externo');
      assert2(drafts.storedDraft(localStorage, '/p/reini.txt') === null, 'borrador retirado');
      await waitUntil(() => !aviso(), 'aviso retirado');
    }

    // 6. A/B/A con cambio externo: avisa el conflicto, no mezcla bases ni buffers.
    {
      limpiar();
      escribirDisco('/p/a1.txt', 'a0');
      escribirDisco('/p/b1.txt', 'b0');
      await abrir('/p/a1.txt');
      await waitUntil(() => ed.dirty('/p/a1.txt') === false, 'A abierta');
      editar('a1');
      await abrir('/p/b1.txt');
      await waitUntil(() => ed.content('/p/b1.txt') === 'b0', 'B abierta');
      escribirDisco('/p/a1.txt', 'a-externo');
      await abrir('/p/a1.txt');
      await waitUntil(() => !!aviso(), 'vuelve a A con aviso');
      assert2(/cambi\u00f3 en disco/.test(aviso()!.textContent ?? ''), 'conflicto avisado');
      assert2(ed.content('/p/a1.txt') === 'a1', 'el buffer sucio de A se conserva');
      assert2(ed.baseOf('/p/a1.txt') === 'a0', 'la base de A no se movió');
      assert2(ed.content('/p/b1.txt') === 'b0', 'el buffer de B no se toca');
      guardar();
      await waitUntil(() => /El archivo cambió en disco/.test(toast()), 'guardado de A rechazado');
      assert2(state.disk['/p/a1.txt'] === 'a-externo', 'sin decisión no se sobrescribe');
      assert2(ed.dirty('/p/a1.txt') === true, 'A sigue sucia');
    }

    // 7. A/B/A sin cambio externo: recupera el buffer sin conflicto falso y cierra guardando ambos.
    {
      limpiar();
      escribirDisco('/p/a2.txt', 'a0');
      escribirDisco('/p/b2.txt', 'b0');
      await abrir('/p/a2.txt');
      await waitUntil(() => ed.dirty('/p/a2.txt') === false, 'A abierta');
      editar('a1');
      await abrir('/p/b2.txt');
      await waitUntil(() => ed.content('/p/b2.txt') === 'b0', 'B abierta');
      editar('b1');
      await waitUntil(() => ed.dirty('/p/b2.txt'), 'B sucia');
      await abrir('/p/a2.txt');
      await waitUntil(() => !aviso(), 'sin aviso falso');
      assert2(ed.content('/p/a2.txt') === 'a1', 'buffer de A conservado');
      assert2(ed.baseOf('/p/a2.txt') === 'a0', 'base de A intacta');
      assert2(pendientes().sort().join(',') === '/p/a2.txt,/p/b2.txt', 'ambos pendientes');
      await abrirGuardia();
      boton(guardRoot, 'Guardar y cerrar').click();
      await waitUntil(() => state.closed === 1, 'cierra tras guardar ambos');
      assert2(state.disk['/p/a2.txt'] === 'a1', 'A guardada con su base');
      assert2(state.disk['/p/b2.txt'] === 'b1', 'B guardada con su base');
      assert2(pendientes().length === 0, 'sin pendientes');
    }

    // 8. Escribir durante el guardado asíncrono no pierde lo tecleado.
    {
      limpiar();
      escribirDisco('/p/async.txt', 'original');
      await abrir('/p/async.txt');
      await waitUntil(() => ed.dirty('/p/async.txt') === false, 'abierto');
      editar('editado');
      state.writeMode = 'defer';
      guardar();
      await waitUntil(() => state.writeDeferreds.length === 1, 'guardado en vuelo');
      editar('editado y más');
      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk['/p/async.txt'] === 'editado', 'se guardó lo enviado');
      assert2(ed.content('/p/async.txt') === 'editado y más', 'lo tecleado durante la espera sigue en el editor');
      assert2(ed.dirty('/p/async.txt') === true, 'sigue sucio: queda pendiente lo nuevo');
      assert2(ed.baseOf('/p/async.txt') === 'editado', 'la base pasa a lo guardado');
      assert2(pendientes().includes('/p/async.txt'), 'pendingFiles sigue registrado con la edición nueva');
      // El borrador persistido (temporizador real de 600 ms) refleja la base nueva.
      await waitUntil(() => {
        const d = drafts.storedDraft(localStorage, '/p/async.txt');
        return !!d && d.content === 'editado y más' && d.disk === 'editado';
      }, 'borrador persistido con la base nueva');
      await abrirGuardia();
      boton(guardRoot, 'Guardar y cerrar').click();
      await waitUntil(() => state.closed === 1 && state.disk['/p/async.txt'] === 'editado y más', 'cierre completa lo nuevo');
    }

    // 9. Respuesta tardía tras A→B: la entrada de B no se toca y el cierre completa A sin pérdida.
    {
      limpiar();
      escribirDisco('/p/late-a.txt', 'a0');
      escribirDisco('/p/late-b.txt', 'b0');
      await abrir('/p/late-a.txt');
      await waitUntil(() => ed.dirty('/p/late-a.txt') === false, 'A abierta');
      editar('a1');
      await waitUntil(() => ed.dirty('/p/late-a.txt') === true, 'A editada (dirty)');
      state.writeMode = 'defer';
      guardar();
      await waitUntil(() => state.writeDeferreds.length === 1, 'guardado de A en vuelo');
      await abrir('/p/late-b.txt');
      await waitUntil(() => appState.openFile?.path === '/p/late-b.txt', 'visible B');
      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk['/p/late-a.txt'] === 'a1', 'el guardado de A llegó a buen término');
      // La escritura confirmada de A no autoriza a tocar la entrada vigente de B.
      assert2(appState.openFile?.path === '/p/late-b.txt', 'la entrada activa sigue siendo B');
      assert2(appState.openFile?.content === 'b0', 'la entrada de B conserva su contenido');
      assert2(ed.content('/p/late-b.txt') === 'b0', 'el buffer de B no hereda nada de A');
      assert2(ed.dirty('/p/late-a.txt') === true, 'A queda pendiente sobre su base');
      assert2(pendientes().includes('/p/late-a.txt'), 'A sigue registrada');
      await abrirGuardia();
      boton(guardRoot, 'Guardar y cerrar').click();
      await waitUntil(() => state.closed === 1, 'cierre tras completar A');
      assert2(state.disk['/p/late-a.txt'] === 'a1', 'ni pérdida ni duplicación');
      assert2(ed.baseOf('/p/late-a.txt') === 'a1', 'la base del editor coincide con el disco tras la respuesta tardía');
      assert2(pendientes().length === 0, 'sin pendientes');
    }

    // 10. Respuesta tardía tras A→B→A con cambio externo: ni pisa el disco ni toca la entrada nueva.
    {
      limpiar();
      escribirDisco('/p/late2-a.txt', 'a0');
      escribirDisco('/p/late2-b.txt', 'b0');
      await abrir('/p/late2-a.txt');
      await waitUntil(() => ed.dirty('/p/late2-a.txt') === false, 'A abierta');
      editar('v1');
      state.writeMode = 'defer';
      guardar();
      await waitUntil(() => state.writeDeferreds.length === 1, 'guardado en vuelo');
      escribirDisco('/p/late2-a.txt', 'a0-ext');
      await abrir('/p/late2-b.txt');
      await waitUntil(() => appState.openFile?.path === '/p/late2-b.txt', 'en B');
      await abrir('/p/late2-a.txt');
      await waitUntil(() => appState.openFile?.path === '/p/late2-a.txt', 'reabierta A');
      assert2(appState.openFile?.content === 'a0-ext', 'la reapertura lee el disco externo');
      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => /El archivo cambió en disco/.test(toast()), 'el guardado tardío se rechaza');
      assert2(state.disk['/p/late2-a.txt'] === 'a0-ext', 'el cambio externo no se pisa');
      assert2(appState.openFile?.content === 'a0-ext', 'la entrada nueva no se toca');
      assert2(!!aviso(), 'conflicto visible para el buffer conservado');
      assert2(ed.content('/p/late2-a.txt') === 'v1', 'el buffer conserva la edición');
      assert2(pendientes().includes('/p/late2-a.txt'), 'la edición sigue registrada');
      await waitUntil(() => /El archivo cambió en disco/.test(toast()), 'guardar de nuevo rechaza sin decisión');
    }

    // 11. Respuesta tardía tras A→B→A sin cambio externo: la base se asienta y queda limpio.
    {
      limpiar();
      escribirDisco('/p/late3-a.txt', 'a0');
      escribirDisco('/p/late3-b.txt', 'b0');
      await abrir('/p/late3-a.txt');
      await waitUntil(() => ed.dirty('/p/late3-a.txt') === false, 'A abierta');
      editar('v1');
      state.writeMode = 'defer';
      guardar();
      await waitUntil(() => state.writeDeferreds.length === 1, 'guardado en vuelo');
      await abrir('/p/late3-b.txt');
      await waitUntil(() => appState.openFile?.path === '/p/late3-b.txt', 'en B');
      await abrir('/p/late3-a.txt');
      await waitUntil(() => appState.openFile?.path === '/p/late3-a.txt', 'de vuelta en A');
      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk['/p/late3-a.txt'] === 'v1', 'el guardado llegó');
      assert2(!aviso(), 'sin conflicto falso');
      assert2(ed.content('/p/late3-a.txt') === 'v1', 'el buffer coincide con el disco');
      assert2(ed.baseOf('/p/late3-a.txt') === 'v1', 'la base se asienta en lo guardado');
      await waitUntil(() => ed.dirty('/p/late3-a.txt') === false, 'queda limpio');
      assert2(pendientes().length === 0, 'sin pendientes');
    }

    // 12. Doble guardado asíncrono: el segundo rechaza con la base antigua y no se pierde nada.
    {
      limpiar();
      escribirDisco('/p/doble.txt', 'original');
      await abrir('/p/doble.txt');
      await waitUntil(() => ed.dirty('/p/doble.txt') === false, 'abierto');
      editar('v1');
      state.writeMode = 'defer';
      guardar();
      await waitUntil(() => state.writeDeferreds.length === 1, 'primer guardado en vuelo');
      editar('v2');
      guardar();
      await waitUntil(() => state.writeDeferreds.length === 2, 'segundo guardado en vuelo');
      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk['/p/doble.txt'] === 'v1', 'el primero llega');
      assert2(ed.content('/p/doble.txt') === 'v2', 'el buffer no se pierde');
      assert2(ed.dirty('/p/doble.txt') === true, 'sigue sucio');
      assert2(pendientes().includes('/p/doble.txt'), 'la edición sigue registrada');
      guardar();
      await waitUntil(() => state.disk['/p/doble.txt'] === 'v2', 'el reintento completa');
      assert2(ed.dirty('/p/doble.txt') === false, 'queda limpio');
      assert2(pendientes().length === 0, 'sin pendientes');
    }

    // 13. «Descartar» del cierre real no deja borradores que reaparezcan.
    {
      limpiar();
      escribirDisco('/p/desc.txt', 'original');
      await abrir('/p/desc.txt');
      await waitUntil(() => ed.dirty('/p/desc.txt') === false, 'abierto');
      editar('mi cambio');
      await waitUntil(() => state.unsaved.at(-1) === 1, 'el cierre conoce el archivo sin guardar');
      await abrirGuardia();
      boton(guardRoot, 'Descartar').click();
      await waitUntil(() => state.closed === 1, 'descartar cierra la ventana');
      assert2(pendientes().length === 0, 'sin pendientes');
      assert2(drafts.storedDraft(localStorage, '/p/desc.txt') === null, 'sin borrador persistido');
      assert2(drafts.recovery(drafts.storedDraft(localStorage, '/p/desc.txt'), 'original') === null, 'tras reiniciar nada reaparece');
    }

    // 14. Cambio real de proyecto A→B→A con la misma ruta y contenido coincidente: la
    // escritura del origen no autoriza a marcar limpia la nueva visita.
    {
      limpiar();
      escribirDisco('/p/mismo.txt', 'c0');
      await abrir('/p/mismo.txt');
      await waitUntil(() => ed.dirty('/p/mismo.txt') === false, 'abierto en el proyecto A');
      editar('v1');
      state.writeMode = 'defer';
      guardar();
      await waitUntil(() => state.writeDeferreds.length === 1, 'guardado en vuelo');
      await appActions.selectProject('/q'); // cambio real de proyecto: generación y entrada abierta cambian
      await appActions.selectProject('/p'); // vuelta a A: otra generación de carga
      await abrir('/p/mismo.txt'); // nueva visita: misma ruta, misma sesión nula y mismo contenido
      await waitUntil(() => appState.openFile?.path === '/p/mismo.txt', 'reabierta en la nueva visita');
      assert2(appState.openFile?.content === 'c0', 'la nueva visita lee el disco actual');
      for (const d of state.writeDeferreds) d.resolve();
      state.writeDeferreds = [];
      state.writeMode = 'ok';
      await waitUntil(() => state.disk['/p/mismo.txt'] === 'v1', 'la escritura del origen llegó');
      // Los valores de la entrada coinciden con los capturados, pero la visita es de otra
      // generación del proyecto: la confirmación del origen no la toca ni la marca limpia.
      assert2(appState.openFile?.content === 'c0', 'la entrada de la nueva visita no se toca');
      assert2(ed.dirty('/p/mismo.txt') === true, 'la nueva visita no se marca limpia');
      assert2(ed.content('/p/mismo.txt') === 'v1', 'el buffer conserva lo tecleado en vuelo');
      assert2(pendientes().includes('/p/mismo.txt'), 'la edición sigue registrada');
      guardar(); // el reintento desde la visita vigente completa sin pérdida
      await waitUntil(() => state.disk['/p/mismo.txt'] === 'v1' && ed.dirty('/p/mismo.txt') === false, 'el reintento limpia la visita actual');
      assert2(appState.openFile?.content === 'v1', 'y sí confirma la entrada de la visita donde se pidió');
    }

    // 15. «Cambios» desde Archivos envía una ruta Git relativa en POSIX y Windows (\, / y distinta mayúscula en unidad).
    {
      const sep = String.fromCharCode(92);
      const casos = [
        { label: 'POSIX', project: '/p', file: '/p/docs/README.md' },
        { label: 'Windows con barra invertida', project: 'C:' + sep + 'ensayo', file: ['C:', 'ensayo', 'docs', 'README.md'].join(sep) },
        { label: 'Windows con barra', project: 'C:/ensayo/', file: 'C:/ensayo/docs/README.md' },
        { label: 'Windows unidad distinta mayúscula', project: 'C:' + sep + 'ensayo', file: 'c:/ensayo/docs/README.md' },
      ];
      for (const caso of casos) {
        limpiar();
        await appActions.selectProject(caso.project);
        escribirDisco(caso.file, 'versión del árbol');
        assert2(await abrir(caso.file), 'archivo abierto (' + caso.label + ')');
        boton(vistaRoot, 'Ver cambios').click();
        await waitUntil(() => [...vistaRoot.querySelectorAll('button')].some(b => b.getAttribute('aria-label') === 'Volver a editar'), 'diff abierto (' + caso.label + ')');
        assert2(state.diffCalls.length === 1 && state.diffCalls[0].path === 'docs/README.md',
          'ruta relativa enviada (' + caso.label + '): ' + JSON.stringify(state.diffCalls));
        assert2(state.diffRefCalls.length === 0, 'sin llamada a diffRef (' + caso.label + ')');
        boton(vistaRoot, 'Volver a editar').click();
      }
    }

    // 16. Archivo fuera del proyecto (o hermano con mismo prefijo): muestra «No se pudieron ver los cambios» y no llama a git_diff_texts.
    {
      const sep = String.fromCharCode(92);
      const fuera = [
        { label: 'hermano Windows', project: 'C:' + sep + 'ensayo', file: ['C:', 'ensayo2', 'docs', 'README.md'].join(sep) },
        { label: 'otra unidad Windows', project: 'C:' + sep + 'ensayo', file: ['D:', 'ensayo', 'docs', 'README.md'].join(sep) },
        { label: 'fuera POSIX', project: '/p', file: '/otro/README.md' },
      ];
      for (const caso of fuera) {
        limpiar();
        await appActions.selectProject(caso.project);
        escribirDisco(caso.file, 'externo');
        assert2(await abrir(caso.file), 'archivo externo abierto (' + caso.label + ')');
        boton(vistaRoot, 'Ver cambios').click();
        await waitUntil(() => appToasts.some(t => t.title === 'No se pudieron ver los cambios'), 'toast No se pudieron ver los cambios (' + caso.label + ')');
        const sinDiffToast = appToasts.find(t => t.title === 'No se pudieron ver los cambios');
        assert2(sinDiffToast?.detail === 'El archivo no pertenece al proyecto activo.',
          'el detalle no debe incluir prefijo técnico Error: (' + caso.label + '): ' + JSON.stringify(sinDiffToast));
        assert2(state.diffCalls.length === 0, 'no invoca git_diff_texts fuera del proyecto (' + caso.label + ')');
        assert2([...vistaRoot.querySelectorAll('button')].some(b => b.getAttribute('aria-label') === 'Ver cambios'), 'sigue en modo edición (' + caso.label + ')');
      }
    }

    // 17. El camino con gitPath sigue usando git_diff_ref con la sesión y sin reescribir la ruta.
    {
      limpiar();
      await appActions.selectProject('/p');
      escribirDisco('/worktree/docs/README.md', 'versión worktree');
      assert2(await appActions.openFileInEditor('/worktree/docs/README.md', 7, 'docs/README.md'), 'archivo con gitPath abierto');
      boton(vistaRoot, 'Ver cambios').click();
      await waitUntil(() => [...vistaRoot.querySelectorAll('button')].some(b => b.getAttribute('aria-label') === 'Volver a editar'), 'diff con gitPath abierto');
      assert2(state.diffRefCalls.length === 1, 'una llamada a diffRef');
      assert2(state.diffRefCalls[0].project === '/p' && state.diffRefCalls[0].mode === 'worktree'
        && state.diffRefCalls[0].path === 'docs/README.md' && state.diffRefCalls[0].session === 7,
        'argumentos de diffRef intactos: ' + JSON.stringify(state.diffRefCalls[0]));
      assert2(state.diffCalls.length === 0, 'no llama a diffTexts cuando existe gitPath');
      boton(vistaRoot, 'Volver a editar').click();
    }

    resultEl.textContent = 'PASS';
    await fetch('/__editor_ui_report__', { method: 'POST', body: 'PASS' }).catch(() => {});
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    resultEl.textContent = msg;
    await fetch('/__editor_ui_report__', { method: 'POST', body: msg }).catch(() => {});
  }
})();
`;

test('Editor y cierre reales montados en Chromium: buffer sucio + cambio externo, Guardar y Guardar/cerrar, reapertura, A/B/A y guardado asíncrono',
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
          name: 'editor-ui-mount-harness',
          configureServer(srv) {
            srv.middlewares.use((req, res, next) => {
              if (req.url === VIRTUAL_HTML) {
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(HARNESS_HTML);
                return;
              }
              if (req.url === '/__editor_ui_report__' && req.method === 'POST') {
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
