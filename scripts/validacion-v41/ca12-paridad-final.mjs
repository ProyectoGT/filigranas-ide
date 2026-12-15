#!/usr/bin/env node
// CA-12 · #172 #175 #170 — batería reproducible de la paridad final de retiradas.
//
// Contrasta la auditoría con main real (ancestros de las fusiones) y ejecuta las pruebas
// deterministas de CA-12 sobre el árbol actual. No compila Rust, no crea ni reemplaza una
// .app, no abre perfiles reales y no usa APIs de pago.
//
// Uso:
//   node scripts/validacion-v41/ca12-paridad-final.mjs             # capa determinista
//   node scripts/validacion-v41/ca12-paridad-final.mjs --build     # antes: pnpm build
//   node scripts/validacion-v41/ca12-paridad-final.mjs --chromium  # añade los montajes en Chromium
//
// Sale con código distinto de cero si algún ancestro falta o alguna prueba falla.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));

/** Fusiones que la auditoría anterior describía como «en curso, no fusionadas». */
const FUSIONES = [
  ['1271800', 'PR #222 · Tema Codex → Negro intenso (UX-34)'],
  ['cd4acd8', 'PR #223 · Ampliar → splits y divisor (UX-39)'],
  ['de0dbd3', 'PR #246 · compositores independientes por panel (RF-08)'],
  ['de079f0', 'PR #248 · retirada de Observar con paridad (RF-10)'],
];

// Sin Chromium y sin montajes: rápida y determinista.
const DETERMINISTAS = [
  'tests/ca12ParidadFinal.test.ts',
  'tests/ca12Retiradas.test.ts',
  'tests/chatPanels.test.ts',
];

// --chromium: añade el montaje de Pulso (si dist/ existe) y las suites de montaje de cada retirada.
const MONTAJES = [
  'tests/pulso.test.ts',
  'tests/observarRetiroFocusArchivarMontaje.test.ts',
  'tests/temaNegroIntenso.test.ts',
  'tests/splitsWorkspaceMontaje.test.ts',
];

const run = (cmd, cmdArgs) => spawnSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', shell: false });

function git(args) {
  const res = run('git', args);
  if (res.status !== 0) return null;
  return res.stdout.trim();
}

let fallos = 0;

console.log('CA-12 · paridad final de retiradas');
const head = git(['rev-parse', 'HEAD']);
console.log(`HEAD: ${head ?? 'desconocido (sin git)'}`);

console.log('\n1) Ancestros de las fusiones en el HEAD actual');
for (const [sha, que] of FUSIONES) {
  const existe = git(['cat-file', '-t', sha]) === 'commit';
  const ancestro = existe && git(['merge-base', '--is-ancestor', sha, 'HEAD']) === '';
  const ok = existe && ancestro;
  if (!ok) fallos++;
  console.log(`   ${ok ? 'OK  ' : 'FALLO'} ${sha} · ${que}${existe ? (ancestro ? '' : ' · no es ancestro') : ' · commit ausente'}`);
}

if (args.has('--build')) {
  console.log('\n2) pnpm build');
  const build = run('pnpm', ['build']);
  process.stdout.write(build.stdout ?? '');
  process.stderr.write(build.stderr ?? '');
  if (build.status !== 0) {
    fallos++;
    console.log('   FALLO el build');
  } else {
    console.log('   OK  build (tsc --noEmit + vite build)');
  }
}

const bateria = [...DETERMINISTAS, ...(args.has('--chromium') ? MONTAJES : [])];
console.log(`\n${args.has('--build') ? '3' : '2'}) Batería dirigida (${bateria.length} archivos${args.has('--chromium') ? ', con montajes Chromium' : '; añade --chromium para los montajes'})`);
const test = run(process.execPath, ['--experimental-strip-types', '--test', ...bateria]);
process.stdout.write(test.stdout ?? '');
process.stderr.write(test.stderr ?? '');
if (test.status !== 0) fallos++;
console.log(`   ${test.status === 0 ? 'OK' : 'FALLO'} · ${bateria.join(' · ')}`);

if (!args.has('--chromium')) {
  console.log('\n   Nota: ejecuta con --chromium para añadir el montaje de Pulso y las suites de cada retirada (se omiten si no hay Chromium).');
}
if (!existsSync(join(ROOT, 'dist'))) {
  console.log('   Nota: dist/ no existe; la comprobación de chunks mock se omite hasta ejecutar pnpm build.');
}

console.log(`\nResultado: ${fallos === 0 ? 'todas las condiciones verificadas' : `${fallos} fallo(s)`}`);
process.exit(fallos === 0 ? 0 : 1);
