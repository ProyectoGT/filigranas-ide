import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ETIQUETA_PR, crearPublicacion, estadoPr, lecturaPulls } from '../src/next3/data/entrega.ts';

test('Entrega: una PR cerrada sin merge no se muestra como fusionada (FE-08)', () => {
  assert.equal(estadoPr({ state: 'CLOSED', isDraft: false }), 'closed');
  assert.equal(estadoPr({ state: 'MERGED', isDraft: false }), 'merged');
  assert.equal(estadoPr({ state: 'OPEN', isDraft: true }), 'draft');
  assert.equal(estadoPr({ state: 'OPEN', isDraft: false }), 'open');
  assert.equal(estadoPr({ state: 'ALGO_NUEVO', isDraft: false }), 'closed');
  assert.equal(ETIQUETA_PR.closed, 'Cerrada sin merge');
  const tools = readFileSync('src/next3/views/Tools.tsx', 'utf8');
  assert.doesNotMatch(tools, /'Abierta' : 'Fusionada'/);
});

test('Entrega: un fallo de lectura de PR no es «sin PR»', () => {
  assert.equal(lecturaPulls({ error: null, authenticated: true }).ok, true);
  assert.equal(lecturaPulls({ error: 'gh: timeout', authenticated: true }).ok, false);
  assert.equal(lecturaPulls({ error: null, authenticated: false }).ok, false);
});

const draft: any = { branch: 'feat', head: 'a'.repeat(40), base: 'main', bases: ['main'], title: 't', body: 'b', commits: [], blocked: null, existing: null };
function fx(over: Record<string, any> = {}) {
  const calls = { review: [] as any[], publish: [] as any[], cancel: [] as string[] };
  let n = 0;
  const deps = {
    draft: async () => draft,
    review: async (d: any, e: any) => { calls.review.push({ d, e }); return { id: 'r' + ++n, message: 'Publicar', code: 'aaaaaaa' }; },
    publish: async (d: any, e: any, proof: any) => { calls.publish.push({ d, e, proof }); return { number: 7, state: 'OPEN', isDraft: true } as any; },
    cancel: async (id: string) => { calls.cancel.push(id); },
    ...over,
  };
  return { calls, p: crearPublicacion(deps) };
}
const ed = { title: 'Mi PR', body: 'cuerpo', asDraft: true };

test('Entrega: cancelar la revisión no publica nada', async () => {
  const { calls, p } = fx();
  await p.cargar(); await p.revisar(ed);
  assert.equal(p.estado().fase, 'confirmando');
  await p.cancelar();
  assert.equal(calls.publish.length, 0);
  assert.deepEqual(calls.cancel, ['r1']);
  assert.equal(p.estado().fase, 'edicion');
  await p.confirmar('aaaaaaa');
  assert.equal(calls.publish.length, 0);
});

test('Entrega: confirmar publica una vez, con lo revisado y su prueba; un código erróneo no publica', async () => {
  const { calls, p } = fx();
  await p.cargar(); await p.revisar(ed);
  await p.confirmar('zzz');
  assert.equal(calls.publish.length, 0);
  await Promise.all([p.confirmar('aaaaaaa'), p.confirmar('aaaaaaa')]);
  assert.equal(calls.publish.length, 1);
  assert.deepEqual(calls.publish[0].proof, { id: 'r1', typed: 'aaaaaaa' });
  assert.equal(calls.publish[0].d.head, draft.head);
  assert.deepEqual(calls.publish[0].e, ed);
  assert.equal(p.estado().fase, 'publicada');
  await p.confirmar('aaaaaaa');
  assert.equal(calls.publish.length, 1);
});

test('Entrega: la aprobación queda ligada a lo revisado; una nueva revisión descarta la anterior', async () => {
  const { calls, p } = fx();
  await p.cargar(); await p.revisar(ed);
  await p.revisar({ ...ed, title: 'Otro' });
  assert.deepEqual(calls.cancel, ['r1']);
  await p.confirmar('aaaaaaa');
  assert.equal(calls.publish[0].e.title, 'Otro');
  assert.equal(calls.publish[0].proof.id, 'r2');
});

test('Entrega: tras un fallo hay que revisar de nuevo (no se reutiliza la prueba) y el reintento publica una vez más', async () => {
  let fallar = true;
  const { calls, p } = fx({ publish: async (d: any, e: any, proof: any) => { calls.publish.push({ d, e, proof }); if (fallar) { fallar = false; throw new Error('red caída'); } return { number: 7, state: 'OPEN', isDraft: true }; } });
  await p.cargar(); await p.revisar(ed); await p.confirmar('aaaaaaa');
  assert.match(p.estado().error ?? '', /red caída/);
  await p.confirmar('aaaaaaa');
  assert.equal(calls.publish.length, 1);
  await p.revisar(ed); await p.confirmar('aaaaaaa');
  assert.equal(calls.publish.length, 2);
  assert.equal(calls.publish[1].proof.id, 'r2');
  assert.equal(p.estado().fase, 'publicada');
});

test('Entrega: una rama bloqueada no se puede revisar', async () => {
  const { calls, p } = fx({ draft: async () => ({ ...draft, blocked: 'sin remoto' }) });
  await p.cargar(); await p.revisar(ed);
  assert.equal(calls.review.length, 0);
});
