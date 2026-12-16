// Comprueba que cada exclusión de Rust tenga un entorno de verificación documentado.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const repo = resolve(import.meta.dirname, '../..');
const tauri = join(repo, 'src-tauri');
const inventory = readFileSync(join(repo, 'docs/validacion-v41/pruebas-omitidas.md'), 'utf8');
const documented = new Set();
const actual = new Set();

function add(set, key) {
  if (set.has(key)) throw new Error('Entrada duplicada: ' + key);
  set.add(key);
}

for (const line of inventory.split(/\r?\n/).filter(line => /^\| \x60(?:src|tests)\//.test(line))) {
  const match = /^\| \x60([^\x60]+)\x60 \| \x60(\w+)\x60 \| ([^|]+) \|$/.exec(line);
  if (!match?.[3]?.trim()) throw new Error('Fila de inventario inválida: ' + line);
  add(documented, match[1] + ':' + match[2]);
}

for (const folder of ['src', 'tests']) {
  for (const entry of readdirSync(join(tauri, folder), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.rs')) continue;
    const path = join(entry.parentPath, entry.name);
    const file = relative(tauri, path).split(sep).join('/');
    const source = readFileSync(path, 'utf8');
    for (const marker of source.matchAll(/^[ \t]*#\[\s*ignore\b/gm)) {
      const following = source.slice(marker.index + marker[0].length);
      const test = /^(?:\s*=\s*"(?:[^"\\]|\\[\s\S])*")?\s*\](?:\s*(?:#\[[^\r\n]*\]|\/\/[^\r\n]*))*\s*(?:async\s+)?fn\s+(\w+)/.exec(following);
      if (!test) throw new Error('No se pudo identificar la prueba omitida en ' + file);
      add(actual, file + ':' + test[1]);
    }
  }
}

const errors = [
  ...[...actual].filter(test => !documented.has(test)).map(test => 'Falta en el inventario: ' + test),
  ...[...documented].filter(test => !actual.has(test)).map(test => 'Ya no está omitida: ' + test),
];
if (errors.length) throw new Error(errors.sort().join('\n'));
console.log(actual.size + ' exclusiones de Rust documentadas.');
