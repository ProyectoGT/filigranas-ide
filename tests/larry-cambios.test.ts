import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change } from '../src/ipc.ts';
import {
  cambiosVisibles, contarFuentes, estadoArchivo, existeEnDisco, ladoInicial, mensajeErrorDiff, resumenLineas, unirCambiosPorRuta,
} from '../src/next3/data/larryCambios.ts';

const cambio = (patch: Partial<Change>): Change => ({ path: 'src/a.ts', orig: null, status: 'M', adds: 1, dels: 0, ...patch });

test('Larry Cambios: distingue añadido, modificado, eliminado, renombrado y sin seguimiento', () => {
  assert.equal(estadoArchivo(cambio({ staged: 'A', unstaged: null })).etiqueta, 'Añadido');
  assert.equal(estadoArchivo(cambio({ staged: null, unstaged: 'M' })).etiqueta, 'Modificado');
  assert.equal(estadoArchivo(cambio({ staged: null, unstaged: 'D' })).etiqueta, 'Eliminado');
  assert.equal(estadoArchivo(cambio({ status: 'R', orig: 'src/viejo.ts', staged: 'R', unstaged: null })).etiqueta, 'Renombrado');
  assert.equal(estadoArchivo(cambio({ status: 'U', staged: null, unstaged: 'U' })).etiqueta, 'Sin seguimiento');
});

test('Larry Cambios: un conflicto no se ofrece como diff de índice ni de árbol', () => {
  const e = estadoArchivo(cambio({ status: '!', staged: '!', unstaged: '!' }));
  assert.equal(e.etiqueta, 'Conflicto');
  assert.equal(e.tono, 'bad');
  assert.deepEqual(e.lados, []);
  assert.equal(ladoInicial(cambio({ status: '!', staged: '!', unstaged: '!' })), 'arbol');
});

test('Larry Cambios: un archivo con cambios en índice y árbol conserva los dos lados', () => {
  const e = estadoArchivo(cambio({ staged: 'M', unstaged: 'A' }));
  assert.deepEqual(e.lados, ['indice', 'arbol']);
  assert.equal(e.etiqueta, 'Índice y árbol');
  assert.equal(ladoInicial(cambio({ staged: 'M', unstaged: 'A' })), 'indice');
});

test('Larry Cambios: los filtros no mezclan lo preparado con lo que sólo está en el árbol', () => {
  const lista = [
    cambio({ path: 'a.ts', staged: 'M', unstaged: null }),
    cambio({ path: 'b.ts', staged: null, unstaged: 'M' }),
    cambio({ path: 'c.ts', staged: 'M', unstaged: 'M' }),
    cambio({ path: 'd.ts', status: '!', staged: '!', unstaged: '!' }),
  ];
  assert.deepEqual(cambiosVisibles(lista, 'indice').map(c => c.path), ['a.ts', 'c.ts']);
  assert.deepEqual(cambiosVisibles(lista, 'arbol').map(c => c.path), ['b.ts', 'c.ts']);
  assert.deepEqual(cambiosVisibles(lista, 'conflictos').map(c => c.path), ['d.ts']);
  assert.deepEqual(cambiosVisibles(lista, 'todos').map(c => c.path), ['a.ts', 'b.ts', 'c.ts', 'd.ts']);
});

test('Larry Cambios: los contadores por lado incluyen sin seguimiento y no duplican conflictos', () => {
  const lista = [
    cambio({ staged: 'M', unstaged: null }),
    cambio({ path: 'b.ts', staged: null, unstaged: 'M' }),
    cambio({ path: 'c.ts', staged: 'M', unstaged: 'M' }),
    cambio({ path: 'd.ts', status: 'U', staged: null, unstaged: 'U' }),
    cambio({ path: 'e.ts', status: '!', staged: '!', unstaged: '!' }),
  ];
  assert.deepEqual(contarFuentes(lista), { total: 5, indice: 2, arbol: 3, conflictos: 1 });
});

test('Larry Cambios: un recuento ausente se muestra como desconocido, nunca como cero', () => {
  assert.deepEqual(resumenLineas(cambio({ adds: null, dels: null })), { texto: 'sin recuento', conocido: false });
  assert.deepEqual(resumenLineas(cambio({ adds: 0, dels: 3 })), { texto: '+0 −3', conocido: true });
});

test('Larry Cambios: un borrado no se abre en el editor; un conflicto sí', () => {
  assert.equal(existeEnDisco(cambio({ staged: null, unstaged: 'D' })), false);
  assert.equal(existeEnDisco(cambio({ status: '!', staged: '!', unstaged: '!' })), true);
});

test('Larry Cambios: los errores de Git se explican sin inventar un diff vacío', () => {
  assert.match(mensajeErrorDiff('archivo binario'), /Archivo binario/);
  assert.match(mensajeErrorDiff('archivo demasiado grande (9000 KB)'), /demasiado grande/);
  assert.match(mensajeErrorDiff('el archivo no está codificado en UTF-8'), /UTF-8/);
  assert.equal(mensajeErrorDiff('otro fallo'), 'otro fallo');
});

test('Larry Cambios: eliminar del índice y recrear en disco conserva ambos lados y permite editar', () => {
  const files = unirCambiosPorRuta([
    cambio({ status: 'D', staged: 'D', unstaged: null }),
    cambio({ status: 'U', staged: null, unstaged: 'U' }),
  ]);
  assert.equal(files.length, 1);
  assert.deepEqual(estadoArchivo(files[0]).lados, ['indice', 'arbol']);
  assert.deepEqual(contarFuentes(files), { total: 1, indice: 1, arbol: 1, conflictos: 0 });
  assert.equal(existeEnDisco(files[0]), true);
  assert.equal(cambiosVisibles(files, 'arbol').length, 1);
});
