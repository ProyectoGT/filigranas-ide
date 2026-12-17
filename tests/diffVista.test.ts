// Diffs grandes: plegado con contexto, apertura de pliegues y paginado. Sin Chromium.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTEXTO, PAGINA, paginar, plegar, type FilaDiff } from '../src/next3/data/diffVista.ts';
import { unifiedDiff } from '../src/unifiedDiff.ts';

const iguales = (n: number, base = 0): FilaDiff[] => Array.from({ length: n }, (_, i) => ({ texto: `l${base + i}`, tipo: '' }));

test('un cambio en un archivo de 20 000 líneas pinta solo el cambio y su contexto', () => {
  const filas = [...iguales(10_000), { texto: 'nuevo', tipo: 'add' }, ...iguales(10_000, 10_000)];
  const v = plegar(filas);
  assert.equal(v.filter(f => f.tipo === 'fold').length, 2);
  assert.equal(v.length, 2 + 2 * CONTEXTO + 1);
  assert.match(v[0].texto, /^⋯ 9.?997 líneas sin cambios$/);
  assert.equal(v[1 + CONTEXTO].texto, 'nuevo');
});

test('ningún cambio se pierde y abrir un pliegue restaura sus filas exactas', () => {
  const filas = [...iguales(50), { texto: 'a', tipo: 'del' }, ...iguales(40, 50), { texto: 'b', tipo: 'add' }, ...iguales(50, 90)];
  const v = plegar(filas);
  assert.deepEqual(v.filter(f => f.tipo === 'add' || f.tipo === 'del').map(f => f.texto), ['a', 'b']);
  const medio = v.filter(f => f.tipo === 'fold')[1] as { desde: number; hasta: number };
  const abierto = plegar(filas, new Set([medio.desde]));
  assert.equal(abierto.filter(f => f.tipo === 'fold').length, 2);
  const todos = plegar(filas, new Set(v.filter(f => f.tipo === 'fold').map(f => (f as any).desde)));
  assert.deepEqual(todos, filas, 'con todos los pliegues abiertos, el diff es el original');
});

test('tramos cortos, diffs sin cambios y avisos no se pliegan', () => {
  const corto = [...iguales(3), { texto: 'x', tipo: 'add' }, ...iguales(7, 3), { texto: 'y', tipo: 'del' }];
  assert.deepEqual(plegar(corto), corto);
  const sin = iguales(5000);
  assert.equal(plegar(sin), sin, 'sin cambios se devuelve tal cual (lo pagina la vista)');
  const aviso = [{ texto: 'x', tipo: 'add' }, ...iguales(2), { texto: 'Sin salto de línea final', tipo: 'quiet' }];
  assert.deepEqual(plegar(aviso), aviso);
});

test('paginado: primera página acotada y recuento de lo que falta', () => {
  const filas = iguales(PAGINA * 2 + 5);
  assert.deepEqual([paginar(filas, 1).visibles.length, paginar(filas, 1).restantes], [PAGINA, PAGINA + 5]);
  assert.equal(paginar(filas, 3).restantes, 0);
  assert.equal(paginar(iguales(10), 1).visibles.length, 10);
});

test('rendimiento: calcular y plegar un diff de 20 000 líneas cabe en un presupuesto razonable', () => {
  const base = Array.from({ length: 20_000 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
  const mod = base.replace('const v10000 = 10000;', 'const v10000 = 0;');
  const t = performance.now();
  const d = unifiedDiff(base, mod);
  const filas = d.rows.map(r => ({ texto: r.text, tipo: r.type === 'added' ? 'add' : r.type === 'removed' ? 'del' : '' }));
  const v = plegar(filas);
  const ms = performance.now() - t;
  assert.equal(v.length, 2 + 2 * CONTEXTO + 2, 'dos pliegues, contexto y las dos filas del cambio');
  assert.ok(ms < 1500, `calcular + plegar tardó ${ms.toFixed(0)} ms`);
});
