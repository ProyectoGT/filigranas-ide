import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const archivos = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? archivos(p) : /\.(ts|tsx|css|html)$/.test(n) ? [p] : [];
});

// #402: la aplicación habla de papeles. Larry y Jev son los únicos nombres propios.
// `dokploy_delegated` es un valor guardado en perfiles anteriores: se lee, no se muestra.
test('la interfaz no usa nombres de persona, Dokploy ni Project manager', () => {
  const prohibido = /\b(pep|steve|rahul|dani|luisito)\b|dokploy|project manager/i;
  const fallos = archivos('src').flatMap(f => readFileSync(f, 'utf8').split('\n')
    .flatMap((l, i) => prohibido.test(l.replaceAll('dokploy_delegated', '')) ? [`${f}:${i + 1}: ${l.trim().slice(0, 100)}`] : []));
  assert.deepEqual(fallos, []);
});
