// RF-17: revalidación del guardado seguro del editor en main (buffer sucio + cambio externo,
// Guardar, Guardar/cerrar, reapertura de borrador, A/B/A y guardado asíncrono).
//
// No se prueban solo los helpers: este arnés reproduce el flujo real de los handlers con el
// editor y los borradores reales y un backend fiel a `write_text` de src-tauri/src/files.rs
// (precondición: el disco no coincide con la base ni con lo que se guarda → rechazo). Las
// copias de Simple.tsx, WindowChrome.tsx y store.ts van ancladas al texto real de la fuente
// mediante el primer test: si un handler cambia, este arnés obliga a revisarlo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const mem = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) },
  addEventListener: () => {},
});
// editor.ts importa sin extensión (lo resuelve Vite); aquí se completa a .ts.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
      const p = fileURLToPath(new URL(spec, ctx.parentURL));
      if (!existsSync(p) && existsSync(p + '.ts')) return { url: pathToFileURL(p + '.ts').href, shortCircuit: true };
    }
    return next(spec, ctx);
  },
});
const ed = await import('../src/next3/ui/editor.ts');
const drafts = await import('../src/drafts.ts');

const repo = fileURLToPath(new URL('../', import.meta.url));
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const tiene = (rel: string, frag: string) => assert.ok(
  flat(readFileSync(repo + rel, 'utf8')).includes(flat(frag)),
  `${rel} ya no contiene «${flat(frag)}»: el handler real cambió, revisa este arnés antes de fiarte de las réplicas`,
);

test('RF-17: el arnés replica los handlers reales vigentes', () => {
  // Simple.tsx: Guardar pasa la base de edición y solo acepta el guardado si el estado abierto sigue siendo ese texto.
  tiene('src/next3/views/Simple.tsx', `const o = ed.open(f, appState.openFile.content);`);
  tiene('src/next3/views/Simple.tsx', `await appActions.saveOpenFile(text, ed.baseOf(f));`);
  tiene('src/next3/views/Simple.tsx', `if (appState.openFile?.path === f && appState.openFile.content === text && !appState.openFile.dirty) { ed.saved(f, text); setRecovered(null); }`);
  // store.ts: la precondición del guardado es la base de edición; el estado abierto se actualiza solo con el éxito.
  tiene('src/app/store.ts', `const res = await safeIpc(() => api.readText(filePath, sessionId));`);
  tiene('src/app/store.ts', `const res = await safeIpc(() => api.writeText(current.path, content, current.sessionId ?? null, base ?? current.content));`);
  tiene('src/app/store.ts', `setAppState('openFile', { ...current, content, dirty: false });`);
  // WindowChrome.tsx: Guardar y cerrar escribe cada pendiente con su base y conserva los fallidos.
  tiene('src/next3/ui/WindowChrome.tsx', `const failed = await saveAll(files, (p, c, s, d) => api.writeText(p, c, s, d));`);
  tiene('src/next3/ui/WindowChrome.tsx', `dropDrafts(localDraftStore(), files.map(f => f.path).filter(p => !failed.some(x => x.path === p)));`);
  // files.rs: el backend no pisa un disco que ni es la base ni lo que se guarda.
  tiene('src-tauri/src/files.rs', `if current != previous && current != content {`);
});

// —— Disco y backend fieles a files.rs `write_text`. `hold` sostiene en vuelo el guardado que
// esté en curso hasta `release` (emula la latencia del roundtrip IPC). ——
const disk: Record<string, string> = {};
let gatePromise: Promise<void> | null = null;
let gateRelease: (() => void) | null = null;
const backend = {
  hold() { gatePromise = new Promise<void>(r => { gateRelease = () => { gatePromise = null; gateRelease = null; r(); }; }); },
  release() { gateRelease?.(); },
  async readText(path: string) { if (!(path in disk)) throw new Error('archivo inexistente'); return disk[path]; },
  async writeText(path: string, content: string, _session: number | null, previous: string | null) {
    const gate = gatePromise; // solo espera lo que empezó con la puerta cerrada
    if (gate) await gate;
    if (previous != null) {
      const current = disk[path];
      if (current !== previous && current !== content) throw new Error('El archivo cambió en disco. Conserva tu borrador antes de abrir la versión actual.');
    }
    disk[path] = content;
  },
};

// —— Réplicas de los handlers reales (ver el test de anclaje arriba) ——
const appState = { activeProject: '/p', openFile: null as null | { path: string; content: string; sessionId: number | null; dirty: boolean } };
const toasts: string[] = [];
const appActions = {
  pushToast: (m: string) => void toasts.push(m),
  async openFileInEditor(filePath: string) {
    const content = await backend.readText(filePath);
    appState.openFile = { path: filePath, content, sessionId: null, dirty: false };
    // createEffect de Simple.tsx: al abrir, recupera el borrador conservado si existe.
    return ed.open(filePath, content);
  },
  async saveOpenFile(content: string, base?: string) {
    const current = appState.openFile;
    if (!current) return;
    try {
      await backend.writeText(current.path, content, current.sessionId ?? null, base ?? current.content);
    } catch (e) { this.pushToast(`Error al guardar: ${String(e instanceof Error ? e.message : e)}`); return; }
    appState.openFile = { ...current, content, dirty: false };
    this.pushToast('Archivo guardado');
  },
};
/** Simple.tsx `save` (⌘S / botón Guardar). */
const handlerSave = async () => {
  const f = appState.openFile?.path ?? '';
  if (!f || !ed.dirty(f)) return;
  const text = ed.content(f);
  await appActions.saveOpenFile(text, ed.baseOf(f));
  if (appState.openFile?.path === f && appState.openFile.content === text && !appState.openFile.dirty) ed.saved(f, text);
};
/** WindowChrome.tsx `save` (Guardar y cerrar): true solo si todo se guardó (con fallos la ventana no cierra). */
const handlerCloseSave = async () => {
  const files = drafts.pendingFiles();
  const failed = await drafts.saveAll(files, (p, c, s, d) => backend.writeText(p, c, s, d));
  drafts.dropDrafts(localStorage, files.map(f => f.path).filter(p => !failed.some(x => x.path === p)));
  if (failed.length) toasts.push(`No se pudo guardar ${failed.map(f => f.path).join(', ')}: ${failed[0].error}`);
  return !failed.length;
};
/** WindowChrome.tsx `discard` (Descartar del cierre). */
const handlerCloseDiscard = async () => {
  const paths = drafts.pendingFiles().map(f => f.path);
  paths.forEach(drafts.markClean); drafts.dropDrafts(localStorage, paths);
  return true;
};

const limpiar = () => { drafts.resetPending(); mem.clear(); toasts.length = 0; };

test('RF-17: buffer sucio + cambio externo: Guardar no sobrescribe y conserva el estado', async () => {
  limpiar();
  disk['/p/a.txt'] = 'original';
  await appActions.openFileInEditor('/p/a.txt');
  ed.edited('/p/a.txt', 'mi cambio');
  disk['/p/a.txt'] = 'externo'; // cambió fuera con el buffer sucio
  await handlerSave();
  assert.equal(disk['/p/a.txt'], 'externo', 'el disco conserva el cambio externo');
  assert.match(toasts.at(-1)!, /El archivo cambió en disco/);
  assert.equal(ed.content('/p/a.txt'), 'mi cambio', 'el buffer no se toca');
  assert.equal(ed.baseOf('/p/a.txt'), 'original', 'la base de edición sigue siendo la original');
  assert.equal(ed.dirty('/p/a.txt'), true);
  assert.ok(drafts.pendingFiles().some(f => f.path === '/p/a.txt'), 'el borrador sigue pendiente');
});

test('RF-17: buffer sucio + cambio externo: Guardar y cerrar falla, no cierra y conserva el borrador', async () => {
  limpiar();
  disk['/p/b.txt'] = 'original';
  await appActions.openFileInEditor('/p/b.txt');
  ed.edited('/p/b.txt', 'mi cambio');
  disk['/p/b.txt'] = 'externo';
  const cerrado = await handlerCloseSave();
  assert.equal(cerrado, false, 'la ventana no se cierra con un guardado fallido');
  assert.equal(disk['/p/b.txt'], 'externo', 'nada se sobrescribe sin decisión');
  assert.match(toasts.at(-1)!, /No se pudo guardar \/p\/b.txt/);
  assert.deepEqual(drafts.pendingFiles().map(f => f.path), ['/p/b.txt'], 'el fallido queda pendiente');
  // El usuario elige «Conservar borrador» (WindowChrome: keepDrafts(pendingFiles())) antes de reabrir.
  drafts.keepDrafts(localStorage, drafts.pendingFiles());
  assert.ok(drafts.storedDraft(localStorage, '/p/b.txt'), 'el borrador se conserva para reabrir');
  // Reabrir con el conflicto vivo: avisa, conserva el buffer y Guardar sigue rechazando.
  const r = await appActions.openFileInEditor('/p/b.txt');
  assert.deepEqual(r, { content: 'mi cambio', recovered: { conflict: true } });
  await handlerSave();
  assert.equal(disk['/p/b.txt'], 'externo');
  assert.equal(ed.dirty('/p/b.txt'), true, 'sigue sucio: sin decisión no se avanza');
});

test('RF-17: Guardar y cerrar guarda los archivos sanos y solo conserva el borrador del conflictivo', async () => {
  limpiar();
  disk['/p/sano.txt'] = 's0'; disk['/p/conflictivo.txt'] = 'c0';
  await appActions.openFileInEditor('/p/sano.txt');
  ed.edited('/p/sano.txt', 's1');
  await appActions.openFileInEditor('/p/conflictivo.txt');
  ed.edited('/p/conflictivo.txt', 'c1');
  disk['/p/conflictivo.txt'] = 'externo'; // cambia fuera tras editar
  const cerrado = await handlerCloseSave();
  assert.equal(cerrado, false);
  assert.equal(disk['/p/sano.txt'], 's1', 'el sano se guardó con su base');
  assert.equal(disk['/p/conflictivo.txt'], 'externo');
  assert.equal(drafts.storedDraft(localStorage, '/p/sano.txt'), null, 'el guardado retira su borrador');
  assert.deepEqual(drafts.pendingFiles().map(f => f.path), ['/p/conflictivo.txt']);
});

test('RF-17: Guardar sin conflicto limpia, retira el borrador y la reapertura no avisa', async () => {
  limpiar();
  disk['/p/ok.txt'] = 'original';
  await appActions.openFileInEditor('/p/ok.txt');
  ed.edited('/p/ok.txt', 'mi cambio');
  await handlerSave();
  assert.equal(disk['/p/ok.txt'], 'mi cambio');
  assert.equal(ed.dirty('/p/ok.txt'), false);
  assert.equal(drafts.pendingFiles().length, 0);
  assert.equal(drafts.storedDraft(localStorage, '/p/ok.txt'), null);
  const r = await appActions.openFileInEditor('/p/ok.txt');
  assert.deepEqual(r, { content: 'mi cambio', recovered: null });
});

test('RF-17: reapertura de borrador tras reinicio conserva la base y Descartar vuelve al disco', async () => {
  limpiar();
  disk['/p/reini.txt'] = 'externo';
  // Antes de «arrancar» se había conservado un borrador editado sobre 'original'.
  drafts.keepDrafts(localStorage, [{ path: '/p/reini.txt', session: null, content: () => 'borrador', disk: () => 'original' }]);
  const r = await appActions.openFileInEditor('/p/reini.txt');
  assert.deepEqual(r, { content: 'borrador', recovered: { conflict: true } });
  assert.equal(ed.baseOf('/p/reini.txt'), 'original', 'la base es la del borrador, no el disco nuevo');
  await handlerSave(); // Guardar con el disco cambiado: rechazado, sin pisar.
  assert.equal(disk['/p/reini.txt'], 'externo');
  ed.discard('/p/reini.txt'); // botón Descartar de Simple.tsx
  assert.equal(ed.content('/p/reini.txt'), 'externo');
  assert.equal(ed.dirty('/p/reini.txt'), false);
  assert.equal(drafts.storedDraft(localStorage, '/p/reini.txt'), null);
});

test('RF-17: A/B/A con cambio externo avisa del conflicto y no mezcla bases ni buffers', async () => {
  limpiar();
  disk['/p/a1.txt'] = 'a0'; disk['/p/b1.txt'] = 'b0';
  await appActions.openFileInEditor('/p/a1.txt');
  ed.edited('/p/a1.txt', 'a1');
  await appActions.openFileInEditor('/p/b1.txt');
  disk['/p/a1.txt'] = 'a-externo'; // cambia A mientras se edita B
  const r = await appActions.openFileInEditor('/p/a1.txt');
  assert.deepEqual(r, { content: 'a1', recovered: { conflict: true } }, 'el buffer sucio de A se conserva y avisa');
  assert.equal(ed.content('/p/b1.txt'), 'b0', 'el buffer de B no se toca');
  assert.equal(ed.baseOf('/p/a1.txt'), 'a0');
  await handlerSave();
  assert.equal(disk['/p/a1.txt'], 'a-externo', 'sin decisión no se sobrescribe');
  assert.equal(ed.dirty('/p/a1.txt'), true);
});

test('RF-17: A/B/A sin cambio externo recupera el buffer sucio sin conflicto falso', async () => {
  limpiar();
  disk['/p/a2.txt'] = 'a0'; disk['/p/b2.txt'] = 'b0';
  await appActions.openFileInEditor('/p/a2.txt');
  ed.edited('/p/a2.txt', 'a1');
  await appActions.openFileInEditor('/p/b2.txt');
  ed.edited('/p/b2.txt', 'b1');
  const r = await appActions.openFileInEditor('/p/a2.txt');
  assert.deepEqual(r, { content: 'a1', recovered: null }, 'sin cambio externo no hay aviso');
  assert.equal(ed.baseOf('/p/a2.txt'), 'a0', 'la base no se movió al reabrir');
  assert.deepEqual(drafts.pendingFiles().map(f => f.path).sort(), ['/p/a2.txt', '/p/b2.txt']);
  const cerrado = await handlerCloseSave(); // ambos con su base correcta: se guardan y cierra
  assert.equal(cerrado, true);
  assert.equal(disk['/p/a2.txt'], 'a1');
  assert.equal(disk['/p/b2.txt'], 'b1');
});

test('RF-17: escribir durante el guardado asíncrono no pierde lo tecleado', async () => {
  limpiar();
  disk['/p/async.txt'] = 'original';
  await appActions.openFileInEditor('/p/async.txt');
  ed.edited('/p/async.txt', 'editado');
  backend.hold();
  const guardando = handlerSave();           // el roundtrip IPC queda en vuelo
  ed.edited('/p/async.txt', 'editado y más'); // el usuario sigue escribiendo durante la espera
  backend.release();
  await guardando;
  assert.equal(disk['/p/async.txt'], 'editado', 'se guardó lo que se envió');
  assert.equal(ed.content('/p/async.txt'), 'editado y más', 'lo tecleado durante la espera sigue en el buffer');
  assert.equal(ed.dirty('/p/async.txt'), true, 'el archivo sigue sucio: queda pendiente lo nuevo');
  assert.equal(ed.baseOf('/p/async.txt'), 'editado', 'la base pasa a lo guardado');
  assert.ok(drafts.pendingFiles().some(f => f.path === '/p/async.txt'), 'el borrador de lo nuevo se conserva');
  const cerrado = await handlerCloseSave();  // y Guardar y cerrar sí puede completarlo después
  assert.equal(cerrado, true);
  assert.equal(disk['/p/async.txt'], 'editado y más');
});

test('RF-17: la respuesta tardía de un guardado no pierde ni duplica el trabajo', async () => {
  limpiar();
  disk['/p/late-a.txt'] = 'a0'; disk['/p/late-b.txt'] = 'b0';
  await appActions.openFileInEditor('/p/late-a.txt');
  ed.edited('/p/late-a.txt', 'a1');
  backend.hold();
  const guardando = handlerSave();
  await appActions.openFileInEditor('/p/late-b.txt'); // el usuario cambia de archivo durante la espera
  backend.release();
  await guardando;
  assert.equal(disk['/p/late-a.txt'], 'a1', 'el guardado de A llegó a buen término');
  assert.equal(ed.content('/p/late-b.txt'), 'b0', 'el buffer del archivo nuevo no hereda nada de A');
  assert.equal(ed.dirty('/p/late-a.txt'), false, 'lo guardado de A quedó limpio: sin pérdida ni duplicación');
  // Cerrar ahora no encuentra pendientes y no reescribe nada.
  const cerrado = await handlerCloseSave();
  assert.equal(cerrado, true);
  assert.equal(disk['/p/late-a.txt'], 'a1');
  assert.equal(drafts.pendingFiles().length, 0);
});

test('RF-17: doble guardado asíncrono: el segundo rechaza con la base antigua y no se pierde nada', async () => {
  limpiar();
  disk['/p/doble.txt'] = 'original';
  await appActions.openFileInEditor('/p/doble.txt');
  ed.edited('/p/doble.txt', 'v1');
  backend.hold();
  const guardando1 = handlerSave();
  ed.edited('/p/doble.txt', 'v2'); // se escribe durante el primer guardado
  const guardando2 = handlerSave(); // segundo guardado con la base antigua
  backend.release();
  await Promise.all([guardando1, guardando2]);
  assert.equal(disk['/p/doble.txt'], 'v1');
  assert.match(toasts.filter(t => /cambió en disco/.test(t)).at(-1)!, /cambió en disco/, 'el segundo se rechaza con la precondición');
  assert.equal(ed.content('/p/doble.txt'), 'v2', 'el buffer no se pierde');
  assert.equal(ed.dirty('/p/doble.txt'), true);
  await handlerSave(); // el reintento, ya con la base v1, completa el guardado
  assert.equal(disk['/p/doble.txt'], 'v2');
  assert.equal(ed.dirty('/p/doble.txt'), false);
  assert.equal(drafts.pendingFiles().length, 0);
});

test('RF-17: Descartar del cierre no deja borradores que reaparezcan al reabrir', async () => {
  limpiar();
  disk['/p/desc.txt'] = 'original';
  await appActions.openFileInEditor('/p/desc.txt');
  ed.edited('/p/desc.txt', 'mi cambio');
  drafts.keepDrafts(localStorage, drafts.pendingFiles());
  const ok = await handlerCloseDiscard();
  assert.equal(ok, true);
  assert.equal(drafts.pendingFiles().length, 0);
  assert.equal(drafts.storedDraft(localStorage, '/p/desc.txt'), null);
  // Tras un reinicio real (sin memoria del editor), nada reaparece: sin borrador no hay recuperación.
  assert.equal(drafts.recovery(drafts.storedDraft(localStorage, '/p/desc.txt'), 'original'), null);
});
