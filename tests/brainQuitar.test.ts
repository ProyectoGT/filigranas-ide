import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { isProposalCard } from '../src/brainCanvasModel.ts';
import { conOmitted, esTarjetaRecuerdo, omittedFaltantes, parDeLienzo, paresConfirmadosDe, parseOmitted, quitarTarjeta, recolocarNota, recuerdoId, tarjetasFaltantes } from '../src/next3/data/pure.ts';

test('parseOmitted y conOmitted: lectura tolerante, sin duplicados y ausencia cuando está vacío', () => {
  assert.deepEqual(parseOmitted(undefined), []);
  assert.deepEqual(parseOmitted(null), []);
  assert.deepEqual(parseOmitted(42), []);
  assert.deepEqual(parseOmitted({ a: '1' }), []);
  assert.deepEqual(parseOmitted([null, 123, '', '10', '10', '20', undefined]), ['10', '20']);

  const sin = conOmitted({ cards: [], edges: [], groups: [], omitted: ['10'] }, []);
  assert.equal('omitted' in sin, false);
  assert.equal(JSON.stringify(sin), '{"cards":[],"edges":[],"groups":[]}');

  const con = conOmitted({ cards: [], edges: [], groups: [] }, ['10', '10', '20']);
  assert.deepEqual(con.omitted, ['10', '20']);

  assert.equal(recuerdoId('0'), 0);
  assert.equal(recuerdoId('42'), 42);
  assert.equal(recuerdoId(''), null);
  assert.equal(recuerdoId('01'), null);
  assert.equal(recuerdoId('-1'), null);
  assert.equal(recuerdoId('inf-1'), null);
  assert.equal(recuerdoId('9007199254740992'), null);
  assert.deepEqual(
    omittedFaltantes(['1', '1', '2', 'inf-3', 'basura', '4'], new Set(['2'])),
    ['1', '4'],
  );
  assert.deepEqual(
    tarjetasFaltantes(
      [{ noteId: '1' }, { noteId: '1' }, { noteId: '2' }, { noteId: 'inf-3' }, {}, { noteId: '4' }],
      new Set(['2']),
    ),
    ['1', '4'],
  );
});

test('quitarTarjeta, parDeLienzo y recolocarNota: duplicados, notas propias c<timestamp>, relaciones entre recuerdos y reañadido', () => {
  const base = {
    cards: [
      { id: 'c10-a', noteId: '10', x: 0, y: 0, w: 260 },
      { id: 'c10', noteId: '10', x: 100, y: 0, w: 260 },
      { id: 'c20', noteId: '20', x: 200, y: 0, w: 260 },
      { id: 'cinf-1', noteId: 'inf-1', x: 300, y: 0, w: 260, proposed: false },
      { id: 'c1735500000000', x: 400, y: 0, w: 260 },
    ],
    edges: [
      { from: 'c10', to: 'c20', label: 'relacionado' },
      { from: 'c1735500000000', to: 'c10' },
      { from: 'cinf-1', to: 'c20' },
    ],
    groups: [],
  };
  assert.equal(esTarjetaRecuerdo({ noteId: '10' }), true);
  assert.equal(esTarjetaRecuerdo({ noteId: 'inf-1' }), false);
  assert.equal(esTarjetaRecuerdo({}), false);
  assert.deepEqual([...paresConfirmadosDe(base)], ['10>20'], 'c<timestamp> sin noteId no cuenta como relación de Brain');
  assert.equal(parDeLienzo({ from: 'c1735500000000', to: 'c10' }, new Map(base.cards.map(c => [c.id, c]))), null);

  // Quitar la nota propia c<timestamp> retira también su arista hacia c10.
  const t0 = quitarTarjeta(base, 'c1735500000000');
  assert.equal(t0.edges.some(e => e.from === 'c1735500000000'), false);
  assert.equal('omitted' in t0, false);

  // Quitar la primera tarjeta del duplicado de 10 no añade 10 a omitted.
  const t1 = quitarTarjeta(t0, 'c10-a');
  assert.deepEqual(t1.cards.map(c => c.id), ['c10', 'c20', 'cinf-1']);
  assert.equal('omitted' in t1, false);

  // Quitar la tarjeta antigua inf-1 no añade inf-1 a omitted y retira su arista.
  const t2 = quitarTarjeta(t1, 'cinf-1');
  assert.deepEqual(t2.cards.map(c => c.id), ['c10', 'c20']);
  assert.equal('omitted' in t2, false);
  assert.equal(t2.edges.some(e => e.from === 'cinf-1'), false);

  // Quitar la última tarjeta de 10 añade 10 a omitted y conserva su relación con otro recuerdo (c10->c20).
  const t3 = quitarTarjeta(t2, 'c10');
  assert.deepEqual(t3.cards.map(c => c.id), ['c20']);
  assert.deepEqual(t3.omitted, ['10']);
  assert.deepEqual(t3.edges, [{ from: 'c10', to: 'c20', label: 'relacionado' }]);

  // Quitar el recuerdo retira sus aristas hacia notas propias, propuestas y relaciones aún propuestas (#396).
  const otras = [{ from: 'c1735500000000', to: 'c10' }, { from: 'c10', to: 'cinf-1' }, { from: 'c10', to: 'c20', proposed: true }];
  assert.deepEqual(quitarTarjeta({ ...base, edges: otras }, 'c10').edges, []);

  // Reañadir 10 lo saca de omitted y omite la clave vacía.
  const t4 = recolocarNota(t3, { id: '10', status: 'approved' });
  assert.ok(t4.cards.some(c => c.id === 'c10' && c.noteId === '10'));
  assert.equal('omitted' in t4, false);
});

test('isProposalCard distingue propuesta viva de tarjeta antigua inf-* cuando las inferencias están cargadas', () => {
  assert.equal(isProposalCard({ noteId: 'inf-1', proposed: false }, undefined, true), false);
  assert.equal(isProposalCard({ noteId: 'inf-1', proposed: true }, undefined, true), false);
  assert.equal(isProposalCard({ noteId: 'inf-1', proposed: false }, undefined, false), true);
  assert.equal(isProposalCard({ noteId: 'inf-1', proposed: true }, 'proposal', true), true);
});

test('Brain #359: integración de quitar tarjeta, omitted, duplicados antiguos, fallo de guardado y reañadir', () => {
  const r = spawnSync(
    process.execPath,
    ['--conditions=browser', '--experimental-strip-types', 'tests/brainQuitar.harness.mjs'],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
