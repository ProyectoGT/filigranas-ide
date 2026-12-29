// Compara perfiles desechables fuera de la suite (#298).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserEnv, callWithDeadline, ensureCookieStore, networkGate, Pipe, probe } from '../../src-tauri/src/browser/runtime.mjs';

const binario = process.env.FILIGRANAS_MOUNT_CHROMIUM;
if (!binario) throw Error('Falta FILIGRANAS_MOUNT_CHROMIUM');
probe([binario]);

async function medir(nombre, perfil) {
  const gate = await networkGate([]);
  const inicio = performance.now();
  const child = spawn(binario, [
    '--remote-debugging-pipe', `--user-data-dir=${perfil}`, '--headless=new',
    `--proxy-server=http://127.0.0.1:${gate.port}`, '--proxy-bypass-list=<-loopback>',
    '--disable-quic', '--disable-background-networking', '--disable-extensions',
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-component-update',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true, env: browserEnv() });
  const cdp = new Pipe(child);
  const call = (method, params, sessionId, timeoutMs) =>
    callWithDeadline(cdp, timeoutMs, method, params, sessionId);
  let fase = 'arranque';
  try {
    await once(child, 'spawn');
    const { product } = await cdp.call('Browser.getVersion');
    const arranqueMs = Math.round(performance.now() - inicio);
    console.log(`[almacen-chromium] ${nombre} ${product} arranque=${arranqueMs}ms`);
    fase = 'primera_lectura';
    const primeraMs = await ensureCookieStore(call);
    console.log(`[almacen-chromium] ${nombre} primera_lectura=${primeraMs}ms`);
    fase = 'segunda_lectura';
    const segundaMs = await ensureCookieStore(call);
    console.log(`[almacen-chromium] ${nombre} segunda_lectura=${segundaMs}ms`);
  } catch (error) {
    const ms = error.cookieStoreMs ?? Math.round(performance.now() - inicio);
    console.log(`::warning::[almacen-chromium] ${nombre} ${fase} falló tras ${ms}ms`);
    process.exitCode = 1;
    return false;
  } finally {
    gate.close();
    if (child.pid) await cdp.close();
  }
  if (child.exitCode === 0) return true;
  console.log(`::warning::[almacen-chromium] ${nombre} no cerró limpiamente`);
  process.exitCode = 1;
  return false;
}

async function comparar() {
  const temporal = await mkdtemp(join(tmpdir(), 'filigranas-almacen-ci-'));
  try {
    const perfil = join(temporal, 'perfil');
    if (await medir('nuevo-1', perfil)) {
      const copia = join(temporal, 'copia');
      const inicioCopia = performance.now();
      // Solo se copia el perfil sintético creado aquí, después de que Chrome haya salido.
      await cp(perfil, copia, { recursive: true });
      console.log(`[almacen-chromium] copia preparada en ${Math.round(performance.now() - inicioCopia)}ms`);
      await medir('copia', copia);
      await medir('reabierto', perfil);
    } else {
      console.log('[almacen-chromium] copia y reapertura omitidas: perfil sin inicialización o cierre confirmado');
    }
    await medir('nuevo-2', join(temporal, 'otro'));
  } finally {
    await rm(temporal, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

await comparar().catch(() => {
  console.log('::warning::[almacen-chromium] no se pudo completar la comparación de perfiles temporales');
  process.exitCode = 1;
});
