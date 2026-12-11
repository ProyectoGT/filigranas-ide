import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BranchEntry, BranchInventory, Change } from '../src/ipc.ts';
import {
  construirResumen, contarCambios, contarChecks, describirDivergencia, estadoArbol, estadoRemoto, etiquetaIntegracion, prDeRama,
} from '../src/next3/data/larryResumen.ts';

const cambio = (patch: Partial<Change>): Change => ({ path: 'src/a.ts', orig: null, status: 'M', adds: 1, dels: 0, ...patch });

const rama = (patch: Partial<BranchEntry>): BranchEntry => ({
  name: 'main', refName: 'refs/heads/main', local: true, remote: false, remoteName: null, remoteRef: null,
  upstream: null, published: false, active: false, isDefault: false, ahead: 0, behind: 0, diverged: false,
  headOid: 'abc1234', shortOid: 'abc1234', subject: 'estado inicial', author: 'Bilal',
  committedAt: '2026-12-11T10:00:00Z', mergedIntoDefault: false, worktreePath: null, agents: [], ...patch,
});

const inventario = (patch: Partial<BranchInventory> = {}): BranchInventory => ({
  activeBranch: 'ide/tarea', headSha: 'abc1234def', defaultBranch: 'main', defaultRef: 'refs/remotes/origin/main',
  hasRemote: true, repository: 'demo/proyecto',
  branches: [
    rama({ name: 'main', isDefault: true, mergedIntoDefault: true, remote: true, remoteRef: 'origin/main', published: true, upstream: 'origin/main' }),
    rama({ name: 'ide/tarea', active: true, ahead: 2, behind: 1, published: true, upstream: 'origin/ide/tarea', worktreePath: '/tmp/wt/tarea' }),
  ],
  ...patch,
});

test('Larry: separa preparados, sin preparar, sin seguimiento y conflictos', () => {
  const c = contarCambios([
    cambio({ staged: 'M', unstaged: null }),
    cambio({ path: 'src/b.ts', staged: null, unstaged: 'M' }),
    cambio({ path: 'src/c.ts', status: 'U', staged: null, unstaged: 'U' }),
    cambio({ path: 'src/d.ts', status: '!', staged: '!', unstaged: '!' }),
  ]);
  assert.deepEqual(c, { total: 4, preparados: 1, sinPreparar: 2, conflictos: 1 });
  assert.equal(estadoArbol(c), 'conflictos');
});

test('Larry: un archivo con cambios en índice y árbol cuenta en ambos sin duplicar el total', () => {
  const c = contarCambios([cambio({ staged: 'M', unstaged: 'M' })]);
  assert.deepEqual(c, { total: 1, preparados: 1, sinPreparar: 1, conflictos: 0 });
  assert.equal(estadoArbol(c), 'mixto');
});

test('Larry: distingue árbol limpio, preparado, sin preparar y desconocido', () => {
  assert.equal(estadoArbol(contarCambios([])), 'limpio');
  assert.equal(estadoArbol(contarCambios([cambio({ staged: 'A', unstaged: null })])), 'preparado');
  assert.equal(estadoArbol(contarCambios([cambio({ staged: null, unstaged: 'D' })])), 'sin-preparar');
  assert.equal(estadoArbol(null), 'desconocido');
});

test('Larry: el resumen usa la rama activa, su worktree, la base y la divergencia reales', () => {
  const r = construirResumen({
    inventory: inventario(),
    branch: 'main', ahead: 0, behind: 0,
    cambios: contarCambios([cambio({ staged: 'M', unstaged: 'M' })]),
    sessionBranch: 'ide/tarea',
    checkout: '~/proyecto',
    prs: [{ n: 42, branch: 'ide/tarea', state: 'open', checks: [['2 correctas', 'ok'], ['1 con fallo', 'bad'], ['1 pendiente', 'idle']] }],
    github: 'ok',
  });
  assert.equal(r.repo, 'demo/proyecto');
  assert.equal(r.remoto, 'con-remoto');
  assert.equal(r.ramaActual, 'ide/tarea');
  assert.equal(r.head, 'abc1234');
  assert.equal(r.base, 'main');
  assert.equal(r.checkout, '/tmp/wt/tarea');
  assert.equal(r.divergencia, '+2 por publicar · −1 por integrar');
  assert.equal(r.tarea?.rama, 'ide/tarea');
  assert.equal(r.tarea?.worktree, '/tmp/wt/tarea');
  assert.equal(r.tarea?.publicada, true);
  assert.deepEqual(r.pr, { n: 42, estado: 'open', ok: 1, mal: 1, pendientes: 1 });
});

test('Larry: sin remoto no inventa repositorio ni una divergencia de cero', () => {
  const r = construirResumen({
    inventory: inventario({ hasRemote: false, repository: null, activeBranch: 'main', branches: [rama({ name: 'main', isDefault: true, active: true })] }),
    branch: 'main', ahead: 0, behind: 0, cambios: contarCambios([]), sessionBranch: null,
    checkout: '~/proyecto', prs: [], github: 'ok',
  });
  assert.equal(r.remoto, 'sin-remoto');
  assert.equal(r.repo, null);
  assert.equal(r.divergencia, 'Sin referencia remota');
  assert.equal(r.tarea, null);
  assert.equal(r.arbol, 'limpio');
  assert.equal(r.pr, null);
});

test('Larry: una rama de tarea ausente del inventario conserva su worktree y base de sesión', () => {
  const r = construirResumen({
    inventory: inventario(),
    branch: 'main', ahead: 0, behind: 0, cambios: contarCambios([]),
    sessionBranch: 'ide/nueva', sessionBase: 'main', sessionWorktree: '/tmp/wt/nueva',
    checkout: '~/proyecto', prs: [{ n: 8, branch: 'ide/nueva', state: 'open', checks: [['2 correctas', 'ok']] }], github: 'ok',
  });
  assert.equal(r.tarea?.rama, 'ide/nueva');
  assert.equal(r.tarea?.base, 'main');
  assert.equal(r.tarea?.worktree, '/tmp/wt/nueva');
  assert.equal(r.tarea?.publicada, null);
  assert.equal(r.tarea?.integrada, null);
  assert.deepEqual(r.prTarea, { n: 8, estado: 'open', ok: 1, mal: 0, pendientes: 0 });
});

test('Larry: sin upstream en el inventario usa la referencia del estado de Git', () => {
  const r = construirResumen({
    inventory: inventario({ activeBranch: 'main', branches: [rama({ name: 'main', active: true, ahead: 0, behind: 0 })] }),
    branch: 'main', upstream: 'origin/main', ahead: 1, behind: 0, cambios: contarCambios([]),
    sessionBranch: null, checkout: '~/proyecto', prs: [], github: 'ok',
  });
  assert.equal(r.divergencia, '+1 por publicar');
});

test('Larry: sin inventario y sin upstream no afirma que esté al día', () => {
  const r = construirResumen({
    inventory: null, branch: null, ahead: 0, behind: 0, cambios: null,
    sessionBranch: null, checkout: '~/proyecto', prs: [], github: 'cargando',
  });
  assert.equal(r.divergencia, 'Sin referencia remota');
  assert.equal(r.arbol, 'desconocido');
  assert.equal(r.disponible, false);
});

test('Larry: una PR de otra rama no se atribuye a la rama actual', () => {
  const prs = [{ n: 7, branch: 'ide/otra', state: 'open', checks: [] as [string, string][] }];
  assert.equal(prDeRama(prs, 'ide/tarea'), null);
  assert.equal(prDeRama(prs, 'ide/otra')?.n, 7);
  assert.equal(prDeRama([], 'ide/tarea'), null);
});

test('Larry: etiquetas de integración y checks no confunden remota, publicada e integrada', () => {
  assert.equal(etiquetaIntegracion(rama({ local: false })), 'Sólo remota');
  assert.equal(etiquetaIntegracion(rama({ local: true, published: false })), 'Sin publicar');
  assert.equal(etiquetaIntegracion(rama({ local: true, published: true })), 'Publicada');
  assert.equal(etiquetaIntegracion(rama({ local: true, published: true, mergedIntoDefault: true })), 'Integrada en la base');
  assert.deepEqual(contarChecks([['a', 'ok'], ['b', 'bad'], ['c', 'idle']]), { ok: 1, mal: 1, pendientes: 1 });
  assert.equal(describirDivergencia(0, 0), 'Al día');
  assert.equal(describirDivergencia(3, 0), '+3 por publicar');
  assert.equal(describirDivergencia(0, 2), '−2 por integrar');
  assert.equal(estadoRemoto(null), 'desconocido');
});
