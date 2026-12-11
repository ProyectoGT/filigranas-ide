import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Change } from '../src/ipc.ts';
import { seleccionIndice } from '../src/next3/data/larryRevision.ts';

const change = (path: string, patch: Partial<Change> = {}): Change => ({ path, orig: null, status: 'M', staged: null, unstaged: 'M', adds: null, dels: null, ...patch });

test('Larry Revisión: prepara sólo archivos seleccionados con cambios de árbol', () => {
  const changes = [change('a'), change('b'), change('c', { staged: 'M', unstaged: null }), change('new', { status: 'U', unstaged: 'U' })];
  assert.deepEqual(seleccionIndice(changes, ['a', 'c', 'new', 'a'], 'preparar'), { archivos: ['a', 'new'], rutas: ['a', 'new'] });
  assert.deepEqual(seleccionIndice(changes, ['a', 'c', 'new'], 'retirar'), { archivos: ['c'], rutas: ['c'] });
});

test('Larry Revisión: un archivo mixto permite preparar el árbol o retirar sólo su índice', () => {
  const changes = [change('a', { staged: 'M', unstaged: 'M' })];
  assert.deepEqual(seleccionIndice(changes, ['a'], 'preparar').rutas, ['a']);
  assert.deepEqual(seleccionIndice(changes, ['a'], 'retirar').rutas, ['a']);
});

test('Larry Revisión: retirar un rename incluye origen y destino, preparar otra edición no toca el origen', () => {
  const changes = [change('new', { orig: 'old', status: 'R', staged: 'R', unstaged: 'M' })];
  assert.deepEqual(seleccionIndice(changes, ['new'], 'retirar').rutas, ['old', 'new']);
  assert.deepEqual(seleccionIndice(changes, ['new'], 'preparar').rutas, ['new']);
  assert.deepEqual(seleccionIndice([change('new', { orig: 'old', status: 'R', unstaged: 'R' })], ['new'], 'preparar').rutas, ['old', 'new']);
});

test('Larry Revisión: no prepara conflictos y rechaza selecciones obsoletas', () => {
  assert.deepEqual(seleccionIndice([change('a', { status: '!', staged: 'U', unstaged: 'U' })], ['a'], 'preparar').rutas, []);
  assert.throws(() => seleccionIndice([change('a')], ['missing'], 'preparar'), /Actualiza/);
  assert.deepEqual(seleccionIndice([], [], 'retirar'), { archivos: [], rutas: [] });
});
