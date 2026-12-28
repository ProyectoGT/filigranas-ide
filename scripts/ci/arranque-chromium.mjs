// Mide el primer arranque de Chrome en el runner y, de paso, lo calienta (#298).
// Usa launch() de los montajes: mismo binario, mismos argumentos y respuesta real por CDP.
import { launch } from '../../src-tauri/src/browser/runtime.mjs';

const binario = process.env.FILIGRANAS_MOUNT_CHROMIUM;
if (!binario) throw Error('Falta FILIGRANAS_MOUNT_CHROMIUM');

// Solo en este proceso: las llamadas CDP esperan 60 s en vez de 10 s, para distinguir
// un arranque lento de uno que no responde. Los tests conservan su plazo.
const PLAZO_MS = 60_000;
const setTimeoutReal = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => setTimeoutReal(fn, ms === 10_000 ? PLAZO_MS : ms, ...args);

async function medir(nombre) {
  const inicio = performance.now();
  const segundos = () => ((performance.now() - inicio) / 1000).toFixed(1);
  let navegador;
  try {
    navegador = await launch({ origins: [], headless: true }, { candidates: [binario] });
    const { product } = await navegador.health();
    console.log(`[arranque-chromium] ${nombre}: ${segundos()} s (${product})`);
    return true;
  } catch (error) {
    console.log(`::warning::[arranque-chromium] ${nombre}: sin respuesta tras ${segundos()} s: ${error.message}`);
    return false;
  } finally {
    await navegador?.close();
  }
}

// El segundo arranque es la referencia en caliente del mismo runner.
const primero = await medir('primero');
const segundo = await medir('segundo');
if (!primero || !segundo) process.exitCode = 1;
