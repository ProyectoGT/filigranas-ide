import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserEnv, callWithDeadline, COOKIE_STORE_TIMEOUT_MS, ensureCookieStore, networkGate, Pipe, probe } from '../../src-tauri/src/browser/runtime.mjs';

// Sonda temporal de #379. Mantener el margen para Browser.close y la limpieza.
const antes = process.argv[2] === 'antes';
const limite = performance.now() + (antes ? 35_000 : 165_000);
const margenCierre = 13_000;
const maxRondas = antes ? 2 : Infinity;
const binario = process.env.FILIGRANAS_MOUNT_CHROMIUM;
if (!binario) throw Error('Falta FILIGRANAS_MOUNT_CHROMIUM');
probe([binario]);

const aperturaTemprana = '--enable-features=SQLitePersistentCookieStoreEarlyInit:check_disk/false';
const variantes = [
  { nombre: 'A', opciones: [] },
  { nombre: 'B', opciones: [] },
  { nombre: 'C', opciones: [aperturaTemprana] },
];
const ms = desde => Math.round(performance.now() - desde);
const disponible = () => Math.floor(limite - performance.now() - margenCierre);
const registrar = datos => console.log('[almacen-chromium]', JSON.stringify(datos));
const codigo = error => /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'desconocido';

async function medir(perfil, variante, ronda, copiaMs = 0, verificar = false) {
  const gate = await networkGate([]);
  const inicio = performance.now();
  const child = spawn(binario, [
    '--remote-debugging-pipe', `--user-data-dir=${perfil}`, '--headless=new',
    `--proxy-server=http://127.0.0.1:${gate.port}`, '--proxy-bypass-list=<-loopback>',
    '--disable-quic', '--disable-background-networking', '--disable-extensions',
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-component-update',
    ...variante.opciones, ...(verificar ? ['--enable-automation'] : []), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true, env: browserEnv() });
  const cdp = new Pipe(child);
  const cota = maximo => Math.max(0, Math.min(maximo, disponible()));
  const call = (method, params, sessionId, timeoutMs) =>
    callWithDeadline(cdp, timeoutMs, method, params, sessionId);
  const resultado = { variante: variante.nombre, ronda, copiaMs };
  let fase = 'arranque';
  try {
    await once(child, 'spawn');
    const { product } = await call('Browser.getVersion', {}, undefined, cota(10_000));
    resultado.chrome = product;
    resultado.arranqueMs = ms(inicio);
    fase = 'cookies';
    resultado.plazoMs = cota(COOKIE_STORE_TIMEOUT_MS);
    resultado.primeraMs = await ensureCookieStore(call, { timeoutMs: resultado.plazoMs });
    resultado.totalMs = copiaMs + ms(inicio);
    if (verificar) {
      fase = 'verificacion';
      const { arguments: opciones } = await call('Browser.getBrowserCommandLine', {}, undefined, cota(2_000));
      resultado.opcionRecibida = opciones.includes(aperturaTemprana);
    }
  } catch (error) {
    resultado.fallo = fase;
    resultado.expirado = error.code === 'QA_COOKIE_STORE_TIMEOUT';
    resultado.esperaMs = error.cookieStoreMs ?? ms(inicio);
  } finally {
    try {
      if (child.pid) {
        await cdp.close();
        if (child.exitCode === null && child.signalCode === null) {
          await once(child, 'exit', { signal: AbortSignal.timeout(1_000) }).catch(error => {
            resultado.fallo = 'cierre';
            resultado.codigo = codigo(error);
          });
        }
      }
    } finally {
      gate.close();
    }
  }
  resultado.cierreLimpio = child.exitCode === 0;
  registrar(resultado);
  return resultado;
}

function resumir(variante, muestras) {
  const tiempos = muestras.flatMap(muestra => muestra.primeraMs === undefined ? [] : [muestra.primeraMs])
    .sort((a, b) => a - b);
  const centro = Math.floor(tiempos.length / 2);
  const medianaMs = tiempos.length === 0 ? null
    : (tiempos[centro] + tiempos[Math.floor((tiempos.length - 1) / 2)]) / 2;
  const supera = umbral => muestras.filter(muestra => (muestra.primeraMs ??
    (muestra.expirado ? Math.min(muestra.plazoMs, muestra.esperaMs) : 0)) > umbral).length;
  registrar({ resumen: variante.nombre, n: muestras.length, completas: tiempos.length,
    medianaMs, maximoMs: tiempos.at(-1) ?? null, masDe2s: supera(2_000), masDe10s: supera(10_000) });
}

async function comparar() {
  const muestras = new Map(variantes.map(variante => [variante, []]));
  const temporal = await mkdtemp(join(tmpdir(), 'filigranas-almacen-ci-'));
  const borrar = perfil => rm(perfil, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  try {
    const plantilla = join(temporal, 'plantilla');
    const base = await medir(plantilla, { nombre: 'plantilla', opciones: [] }, 0);
    const plantillaLista = base.primeraMs !== undefined && base.cierreLimpio;
    if (!plantillaLista) process.exitCode = 1;
    const verificacion = await medir(join(temporal, 'verificacion'), {
      nombre: 'verificacion-C', opciones: variantes[2].opciones,
    }, 0, 0, true);
    if (!verificacion.opcionRecibida) process.exitCode = 1;
    for (let ronda = 1; ronda <= maxRondas && disponible() > 0; ronda++) {
      for (const variante of variantes) {
        if (disponible() <= 0) break;
        if (variante.nombre === 'B' && !plantillaLista) continue;
        const perfil = join(temporal, `${ronda}-${variante.nombre}`);
        try {
          const inicioCopia = performance.now();
          if (variante.nombre === 'B') await cp(plantilla, perfil, { recursive: true });
          const copiaMs = variante.nombre === 'B' ? ms(inicioCopia) : 0;
          if (disponible() <= 0) break;
          const muestra = await medir(perfil, variante, ronda, copiaMs);
          muestras.get(variante).push(muestra);
          if (muestra.fallo) process.exitCode = 1;
        } catch (error) {
          const muestra = { variante: variante.nombre, ronda, fallo: 'preparacion', codigo: codigo(error) };
          registrar(muestra);
          muestras.get(variante).push(muestra);
          process.exitCode = 1;
        } finally {
          await borrar(perfil).catch(error => {
            registrar({ variante: variante.nombre, ronda, limpiezaDiferida: codigo(error) });
          });
        }
      }
    }
  } finally {
    try {
      await borrar(temporal);
    } finally {
      for (const [variante, valores] of muestras) resumir(variante, valores);
    }
  }
}

await comparar().catch(error => {
  console.log(`::warning::[almacen-chromium] no se pudo completar la comparación de perfiles temporales (${codigo(error)})`);
  process.exitCode = 1;
});
