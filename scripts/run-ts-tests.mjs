import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mountBrowser, prepareTemplate, preparationFailureReason } from '../tests/chromiumProfile.mjs';

const testArgs = process.argv.slice(2);
const suitePattern = 'tests/*.test.ts';
// package.json supplies the default before pnpm appends any user arguments.
if (testArgs[0] === suitePattern) testArgs.shift();
const valueOptions = new Set([
  '--test-concurrency', '--test-coverage-branches', '--test-coverage-exclude',
  '--test-coverage-functions', '--test-coverage-include', '--test-coverage-lines',
  '--test-global-setup', '--test-isolation', '--experimental-test-isolation',
  '--test-name-pattern', '--test-reporter', '--test-reporter-destination',
  '--test-rerun-failures', '--test-shard', '--test-skip-pattern', '--test-timeout',
  '--import', '--require', '-r',
]);
function includesTestPath(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') return i + 1 < args.length;
    if (!args[i].startsWith('-')) return true;
    if (valueOptions.has(args[i])) i++;
  }
  return false;
}
const args = [...process.execArgv, '--experimental-strip-types', '--test',
  ...testArgs, ...(includesTestPath(testArgs) ? [] : [suitePattern])];
const env = { ...process.env };
delete env.FILIGRANAS_CHROMIUM_SUITE_ROOT;
delete env.NODE_TEST_CONTEXT;

let child;
let interruption;
let stopping;
function interrupt(signal) {
  interruption ||= signal;
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null || stopping) return;
  if (process.platform !== 'win32') {
    child.kill(signal);
    return;
  }
  // Stop only this runner's process tree before removing its private profiles.
  const taskkill = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
    stdio: 'ignore', windowsHide: true,
  });
  stopping = once(taskkill, 'close').then(([code]) => {
    if (code !== 0 && child.exitCode === null && child.signalCode === null) child.kill();
  }, () => { child.kill(); });
}
const sigint = () => interrupt('SIGINT');
const sigterm = () => interrupt('SIGTERM');
process.on('SIGINT', sigint);
process.on('SIGTERM', sigterm);

let root;
try {
  if (process.platform === 'win32' && mountBrowser) {
    try {
      root = await mkdtemp(join(tmpdir(), 'filigranas-chromium-suite-'));
      env.FILIGRANAS_CHROMIUM_SUITE_ROOT = root;
      // The parent publishes a closed template before any test worker is spawned.
      const start = performance.now();
      await prepareTemplate(root, mountBrowser);
      console.log(`[chromium] Plantilla preparada en ${Math.round(performance.now() - start)} ms`);
    } catch (error) {
      console.warn(`[chromium] Falló la preparación del perfil inicializado (${preparationFailureReason(error)}); se usarán perfiles nuevos`);
    }
  }
  if (!interruption) {
    child = spawn(process.execPath, args, { stdio: 'inherit', env });
    const [code] = await once(child, 'close');
    process.exitCode = code ?? 1;
  }
} finally {
  await stopping;
  if (root) {
    try {
      const entries = await readdir(root).catch(() => null);
      if (entries) {
        const count = prefix => entries.filter(name => name.startsWith(prefix)).length;
        console.log(`[chromium] Copias correctas=${count('copy-ok-')} fallidas=${count('copy-failed-')}`);
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {
        console.warn('[chromium] No se pudo borrar el directorio temporal de la suite');
        process.exitCode ||= 1;
      });
    }
  }
  process.off('SIGINT', sigint);
  process.off('SIGTERM', sigterm);
  if (interruption) process.exitCode = interruption === 'SIGINT' ? 130 : 143;
}
