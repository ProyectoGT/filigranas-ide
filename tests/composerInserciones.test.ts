import assert from 'node:assert/strict';
import { test } from 'node:test';
import { insertIntoComposer, insertText, kept, registerComposer } from '../src/next3/data/inserts.ts';

const draftDe = (init: Record<string, string> = {}) => ({ m: { ...init }, get: (s: string) => init[s] ?? '', set(s: string, t: string) { init[s] = t; } });
const file = { kind: 'file', name: 'a.png' } as any;
const txt = (text: string) => ({ kind: 'text', text }) as any;

test('insertText: en el cursor conserva texto, adjuntos y orden (FE-10)', () => {
  const r = insertText([txt('hola mundo'), file, txt('fin')], 0, 4, 'BRIEF', '\n');
  assert.deepEqual(r.parts.map(x => x.kind === 'text' ? x.text : 'F'), ['hola\nBRIEF mundo', 'F', 'fin']);
  assert.equal(r.caret, 'hola\nBRIEF'.length);
  const fin = insertText([txt('a'), file, txt('')], 0, null, 'X', ' ');
  assert.deepEqual(fin.parts.map(x => x.kind === 'text' ? x.text : 'F'), ['a X', 'F', ''], 'sin cursor, al final del texto activo');
});

test('insertIntoComposer: con el compositor montado lo recibe una sola vez y sin tocar el borrador (FE-10)', () => {
  const d = draftDe(), got: string[] = [];
  const off = registerComposer('A', t => got.push(t));
  insertIntoComposer('A', 'brief', '\n', d);
  assert.deepEqual(got, ['brief']);
  assert.equal(d.get('A'), '');
  off();
});

test('insertIntoComposer: otra sesión no recibe nada; la no montada lo guarda en su borrador y se adopta al abrir (FE-10)', () => {
  const d = draftDe({ B: 'previo' }), got: string[] = [];
  const off = registerComposer('A', t => got.push(t));
  insertIntoComposer('B', '@BRAIN-1 ', ' ', d);
  assert.deepEqual(got, [], 'A no recibe lo de B');
  assert.equal(d.get('B'), 'previo @BRAIN-1 ');
  assert.equal(d.get('A'), '');
  off();
  insertIntoComposer('A', 'x', ' ', d);
  assert.equal(d.get('A'), 'x', 'tras desmontar vuelve al borrador');
});

test('insertIntoComposer: sesión no montada con adjuntos retenidos inserta en sus partes (FE-10)', () => {
  const d = draftDe();
  kept.set('C', [txt('mira'), file, txt('')]);
  insertIntoComposer('C', 'brief', '\n', d);
  assert.deepEqual(kept.get('C')!.map((x: any) => x.kind === 'text' ? x.text : 'F'), ['mira', 'F', 'brief']);
  assert.equal(d.get('C'), '');
  kept.delete('C');
});
