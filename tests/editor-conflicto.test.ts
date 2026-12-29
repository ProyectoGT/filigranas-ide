// FE-03: reabrir un archivo con cambios sin guardar no debe mover la base de conflicto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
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

type Call = { path: string; content: string; expected: string };
const closeSave = async () => {
  const calls: Call[] = [];
  await drafts.saveAll(drafts.pendingFiles(), async (path, content, _s, expected) => { calls.push({ path, content, expected }); });
  return calls;
};

test('FE-03: reabrir con cambios sin guardar conserva la base y avisa de conflicto', () => {
  drafts.resetPending();
  ed.open('/p/a.txt', 'original');
  ed.edited('/p/a.txt', 'mi cambio');
  const r = ed.open('/p/a.txt', 'externo');
  assert.equal(r.content, 'mi cambio');
  assert.deepEqual(r.recovered, { conflict: true });
  assert.equal(ed.baseOf('/p/a.txt'), 'original');
});

test('FE-03: «Guardar y cerrar» envía la base original, no el disco externo', async () => {
  drafts.resetPending();
  ed.open('/p/b.txt', 'original');
  ed.edited('/p/b.txt', 'mi cambio');
  ed.open('/p/b.txt', 'externo');
  assert.deepEqual(await closeSave(), [{ path: '/p/b.txt', content: 'mi cambio', expected: 'original' }]);
});

test('FE-03: «Guardar» (Simple.tsx pasa baseOf) usa la base original tras reabrir', () => {
  drafts.resetPending();
  ed.open('/p/c.txt', 'original');
  ed.edited('/p/c.txt', 'mi cambio');
  ed.open('/p/c.txt', 'externo');
  assert.equal(ed.baseOf('/p/c.txt'), 'original');
  assert.equal(ed.dirty('/p/c.txt'), true);
});

test('FE-03: un buffer limpio se refresca con el contenido externo', () => {
  drafts.resetPending();
  ed.open('/p/d.txt', 'original');
  const r = ed.open('/p/d.txt', 'externo');
  assert.deepEqual(r, { content: 'externo', recovered: null });
  assert.equal(ed.baseOf('/p/d.txt'), 'externo');
  assert.equal(ed.dirty('/p/d.txt'), false);
});

test('FE-03: cancelar (descartar) vuelve al disco externo; sin descartar se conservan ambas versiones', () => {
  drafts.resetPending();
  ed.open('/p/e.txt', 'original');
  ed.edited('/p/e.txt', 'mi cambio');
  ed.open('/p/e.txt', 'externo');
  assert.equal(ed.content('/p/e.txt'), 'mi cambio');
  ed.discard('/p/e.txt');
  assert.equal(ed.content('/p/e.txt'), 'externo');
  assert.equal(ed.baseOf('/p/e.txt'), 'externo');
  assert.equal(ed.dirty('/p/e.txt'), false);
});

test('FE-03: si el disco ya coincide con el buffer no hay conflicto', () => {
  drafts.resetPending();
  ed.open('/p/f.txt', 'original');
  ed.edited('/p/f.txt', 'igual');
  const r = ed.open('/p/f.txt', 'igual');
  assert.equal(r.recovered, null);
  assert.equal(ed.dirty('/p/f.txt'), false);
});

test('FE-03: navegar entre archivos no mezcla bases', async () => {
  drafts.resetPending();
  ed.open('/p/g.txt', 'g0');
  ed.edited('/p/g.txt', 'g1');
  ed.open('/q/h.txt', 'h0'); // otro archivo / proyecto
  ed.open('/p/g.txt', 'g-externo');
  assert.deepEqual(await closeSave(), [{ path: '/p/g.txt', content: 'g1', expected: 'g0' }]);
});

test('FE-03: tras reinicio el borrador recuperado conserva su base original', () => {
  drafts.resetPending();
  mem.clear();
  drafts.keepDrafts(localStorage, [{ path: '/p/i.txt', session: null, content: () => 'borrador', disk: () => 'original' }]);
  const r = ed.open('/p/i.txt', 'externo');
  assert.deepEqual(r, { content: 'borrador', recovered: { conflict: true } });
  assert.equal(ed.baseOf('/p/i.txt'), 'original');
});

test('#357: beginSave sobre una ruta no gestionada por editor.ts no borra pendiente ni borrador al fallar ni inventa estado al guardar', async () => {
  drafts.resetPending();
  mem.clear();
  const pFail = '/externo/no-gestionado-fallo.ts';
  const pOk = '/externo/no-gestionado-ok.ts';
  const entryFail = { path: pFail, session: null, content: () => 'cambio-fallo', disk: () => 'base-fallo' };
  const entryOk = { path: pOk, session: null, content: () => 'cambio-ok', disk: () => 'base-ok' };
  drafts.markDirty(entryFail);
  drafts.markDirty(entryOk);
  drafts.keepDrafts(localStorage, [entryFail, entryOk]);

  // Guardado fallido vía saveAll + beginSave: debe conservar pendiente y borrador.
  const failed = await drafts.saveAll(drafts.pendingFiles(), async (path, content) => {
    const finish = ed.beginSave(path);
    let ok = false;
    try {
      if (path === pFail) throw new Error('conflicto externo');
      ok = true;
    } finally {
      finish(ok ? content : null);
    }
  });

  assert.deepEqual(failed.map(f => f.path), [pFail]);
  assert.deepEqual(drafts.pendingFiles().map(f => f.path), [pFail], 'el archivo fallido sigue pendiente');
  assert.deepEqual(drafts.storedDraft(localStorage, pFail)?.content, 'cambio-fallo', 'el borrador del fallido se conserva');
  assert.equal(ed.dirty(pFail), false, 'saving no queda retenido en editor.ts para ruta no gestionada');
  assert.equal(ed.dirty(pOk), false, 'la ruta guardada no queda sucia en editor.ts');
  assert.equal(ed.baseOf(pOk), '', 'no se inventa base en editor.ts para ruta no gestionada');
  assert.equal(ed.content(pOk), '', 'no se inventa contenido en editor.ts para ruta no gestionada');
  drafts.resetPending();
});

test('#357: una respuesta tardía desordenada no retrocede la base ni vuelve a ensuciar (M1)', () => {
  drafts.resetPending();
  mem.clear();
  const p = '/p/m1-desordenado.txt';
  ed.open(p, 'a');
  ed.edited(p, 'Xa');
  const fin1 = ed.beginSave(p);
  const fin2 = ed.beginSave(p);
  // Llega la primera respuesta de Xa.
  ed.saved(p, 'Xa');
  fin1('Xa');
  // El usuario sigue tecleando Y y guarda YXa antes de que llegue la segunda respuesta de Xa.
  ed.edited(p, 'YXa');
  const fin3 = ed.beginSave(p);
  ed.saved(p, 'YXa');
  fin3('YXa');
  // Llega por último la respuesta antigua de Xa: no debe retroceder la base.
  fin2('Xa');
  assert.equal(ed.baseOf(p), 'YXa', 'la base sigue en YXa');
  assert.equal(ed.dirty(p), false, 'el buffer sigue limpio');
  assert.deepEqual(drafts.pendingFiles(), [], 'sin pendientes');
});
