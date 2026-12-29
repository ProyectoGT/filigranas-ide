import { setTimeout as pausa } from 'node:timers/promises';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { MARCAR_VISTA, VISTA_MARCADA } from './nativo-windows-guardas.mjs';
import { memoria } from './nativo-windows-procesos.mjs';

const r1 = n => Math.round(n * 10) / 10;
const MAX_RETRASO_MS = 2500;
const HOJA = '.sheet-entrega';
const VISIBLE = HOJA + '.shown';
const DIFF = VISIBLE + ' .diffview';

if (!isMainThread && workerData?.pid) {
  // CIM es síncrono. El hilo que envía clics a CDP queda libre y solo hay una
  // consulta en vuelo. No recuperamos turnos perdidos con una ráfaga de consultas.
  while (true) {
    const inicio = Date.now();
    const m = memoria(workerData.pid, true);
    parentPort.postMessage({ inicio, fin: Date.now(), m });
    await pausa(Math.max(100, 500 - (Date.now() - inicio)));
  }
}

export function leerSuelo(sonda, resultado) {
  const suelo = sonda.fases?.find(f => f.fase === 'about:blank en reposo')?.categorias?.webview2;
  if (sonda.binarioSha256 !== resultado.binario.sha256 || sonda.identificador !== resultado.identificador ||
      (typeof sonda.webview2 !== 'string' || !sonda.webview2.trim() || sonda.webview2 !== resultado.webview2) || !Number.isFinite(suelo) || suelo <= 0) {
    throw new Error('El suelo debe venir de la sonda limpia para el mismo binario, identificador y runtime');
  }
  return suelo;
}

function memoriaDeMuestra({ inicio, fin, m }, t0, suelo) {
  const procesos = m.detalle.flatMap(p => {
    const tipo = p.categoria === 'filigranas' ? 'nucleo' :
      p.categoria === 'webview2' ? p.tipo ?? 'webview2' : null;
    return tipo ? [{ pid: p.pid, creado: p.creado, tipo, wsPrivadoMB: p.wsPrivadoMB, privadosMB: p.privadosMB }] : [];
  });
  const app = m.categorias.filigranas.wsPrivadoMB;
  const webview2 = m.categorias.webview2.wsPrivadoMB;
  return { inicioMs: inicio - t0, finMs: fin - t0, procesos, nucleoMB: app, webview2MB: webview2,
    consumoPropioMB: suelo === null ? null : r1(app + webview2 - suelo) };
}

export function resumirFase(muestras, inicio, segundos, suelo, hasta = Infinity) {
  // Los hitos siguen el reloj de esta acción. Para atribuir máximos a la
  // fase solo se usan consultas contenidas por completo en su ventana.
  const lecturas = muestras.filter(m => m.fin >= inicio);
  const hits = Object.fromEntries(segundos.map(s => {
    const objetivo = inicio + s * 1000;
    const m = lecturas.find(m => m.inicio >= objetivo && m.fin <= objetivo + MAX_RETRASO_MS);
    return [s, m ? memoriaDeMuestra(m, inicio, suelo) : null];
  }));
  const ultima = hits[segundos.at(-1)];
  const fin = Number.isFinite(hasta) ? hasta : inicio + (ultima?.finMs ?? segundos.at(-1) * 1000);
  const serie = lecturas.filter(m => m.inicio >= inicio && m.fin <= fin)
    .map(m => memoriaDeMuestra(m, inicio, suelo));
  const cruzanLimite = lecturas.filter(m => (m.inicio < inicio && m.fin > inicio) ||
    (m.inicio < fin && m.fin > fin)).length;
  const maximos = new Map();
  for (const { procesos, inicioMs, finMs } of serie) for (const p of procesos) {
    const k = `${p.pid}/${p.creado}`;
    const anterior = maximos.get(k) ?? { pid: p.pid, creado: p.creado, tipo: p.tipo };
    if (!anterior.wsPrivado || p.wsPrivadoMB > anterior.wsPrivado.MB) anterior.wsPrivado = { MB: p.wsPrivadoMB, inicioMs, finMs };
    if (!anterior.privados || p.privadosMB > anterior.privados.MB) anterior.privados = { MB: p.privadosMB, inicioMs, finMs };
    maximos.set(k, anterior);
  }
  const pico = suelo === null ? null : serie.reduce((max, m) => !max || m.consumoPropioMB > max.consumoPropioMB ? m : max, null);
  return { muestras: serie.length, cruzanLimite, finVentanaMaximoMs: fin - inicio, hits,
    maximosObservados: [...maximos.values()], maximoPropioMB: pico?.consumoPropioMB ?? null,
    consultaMaximoPropio: pico ? { inicioMs: pico.inicioMs, finMs: pico.finMs } : null };
}

export function resumirFrames(intervalos, periodo = null) {
  const ordenados = intervalos.toSorted((a, b) => a - b);
  const mitad = ordenados.length >> 1;
  const mediana = ordenados.length % 2 ? ordenados[mitad] : (ordenados[mitad - 1] + ordenados[mitad]) / 2;
  const base = periodo ?? mediana;
  return { frames: ordenados.length, periodoBaseMs: Number.isFinite(base) ? base : null,
    p95Ms: ordenados.length ? r1(ordenados[Math.ceil(ordenados.length * 0.95) - 1]) : null,
    maxMs: ordenados.length ? r1(ordenados.at(-1)) : null,
    framesSobre16_7: ordenados.filter(ms => ms > 16.7).length,
    perdidosEstimados: base > 0 && ordenados.length ? ordenados.reduce((n, ms) => n + Math.max(0, Math.round(ms / base) - 1), 0) : null };
}

function tomador(pid) {
  const worker = new Worker(new URL(import.meta.url), { workerData: { pid } });
  const muestras = [];
  let fallo;
  worker.on('message', m => muestras.push(m));
  worker.on('error', e => { fallo = e; });
  worker.on('exit', codigo => { if (codigo) fallo ??= new Error(`El lector CIM terminó con código ${codigo}`); });
  return { muestras, cerrar: () => worker.terminate(), async hasta(objetivo) {
    const limite = objetivo + MAX_RETRASO_MS;
    while (!muestras.some(m => m.inicio >= objetivo) && Date.now() <= limite) {
      if (fallo) throw fallo;
      await pausa(25);
    }
    if (fallo) throw fallo;
  } };
}

async function conFrames(c, accion, periodo) {
  // Arranca con un rAF anterior a la acción y cierra con otro posterior, para
  // incluir el intervalo que se alarga por el trabajo de abrir o desplazar.
  await c.eval(`new Promise(resolve => requestAnimationFrame(t => {
    const s = window.__larryFrames = { previo: t, intervalos: [], id: 0 };
    const f = instante => {
      s.intervalos.push(instante - s.previo);
      s.previo = instante;
      s.id = requestAnimationFrame(f);
    };
    s.id = requestAnimationFrame(f);
    resolve(true);
  }))`);
  let intervalos;
  try { await accion(); }
  finally {
    intervalos = await c.eval(`new Promise(resolve => requestAnimationFrame(() => {
      const s = window.__larryFrames;
      cancelAnimationFrame(s.id);
      delete window.__larryFrames;
      resolve(s.intervalos);
    }))`);
  }
  if (!intervalos?.length) throw new Error('No se registraron intervalos rAF en el recorrido de Larry');
  return resumirFrames(intervalos, periodo);
}

const dosFrames = c => c.eval('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(Date.now()))))');
async function esperarVistaEstable(c) {
  // Dos cuadros materializan transiciones recién programadas, incluidos los
  // pseudo-elementos de View Transition. Las animaciones infinitas no bloquean.
  await dosFrames(c);
  await c.esperar(`!document.getAnimations().some(a => {
    const fin = a.effect?.getComputedTiming().endTime;
    return Number.isFinite(fin) && (a.pending || a.playState === 'running');
  })`, 5000);
  await dosFrames(c);
}

const consulta = selector => `document.querySelector(${JSON.stringify(selector)})`;
const porTexto = (selector, texto) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(texto)})`;
const proyecto = nombre => porTexto('section.proj .prow-main .pname', nombre);
const proyectoActivo = nombre => `${proyecto(nombre)}?.closest('.prow')?.classList.contains('cur')`;

async function seleccionarProyecto(c, nombre) {
  await c.esperar(proyecto(nombre), 15000);
  if (!(await c.eval(proyectoActivo(nombre)))) await c.clicVerificado(proyecto(nombre), proyectoActivo(nombre), [], []);
}

async function configurarMovimiento(c, movimiento) {
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: movimiento }] });
  const media = await c.eval(`({
    reduce: matchMedia('(prefers-reduced-motion: reduce)').matches,
    calm: document.documentElement.classList.contains('calm'),
    viewTransition: typeof document.startViewTransition === 'function'
  })`);
  if (media.reduce !== (movimiento === 'reduce') || media.calm) throw new Error('No se pudo aislar el ajuste de movimiento para Larry');
  return media;
}

export async function prepararRaizLarry(c, raiz) {
  const proyectos = await c.eval(`window.__TAURI_INTERNALS__.invoke('set_root', { path: ${JSON.stringify(raiz)} })
    .then(workspace => workspace.projects.filter(p => !p.archived).map(p => p.name))`);
  if (!Array.isArray(proyectos) || !['diff-grande', 'quick-run'].every(nombre => proyectos.includes(nombre))) {
    throw new Error('Larry: la raíz aislada no contiene los dos proyectos de prueba');
  }
}

export async function medirLarry(app, variante, { suelo, reposoFinal },
  { ahora = Date.now, dormir = pausa, tomar = tomador } = {}) {
  const c = app.cdp;
  variante.media = await configurarMovimiento(c, variante.movimiento);
  if (await c.eval(MARCAR_VISTA) !== 'app') throw new Error('Larry: falta el documento de la app');
  const tomas = tomar(app.hijo.pid);
  const comienzo = async (preparacion = false) => {
    // Deja el mismo margen de 400 ms a las acciones previas en ambas variantes.
    if (preparacion) await dormir(400);
    await esperarVistaEstable(c);
    return ahora();
  };
  try {
    for (const vista of ['fria', 'caliente']) {
      const salida = { vista, fases: {}, fluidez: {} };
      variante.recorridos.push(salida);
      const fase = async (nombre, inicio, hasta = Infinity, heapAlPintar = null) => {
        const segundos = [1, 5];
        await tomas.hasta(Math.max(inicio + segundos.at(-1) * 1000, Number.isFinite(hasta) ? hasta : inicio));
        const medida = resumirFase(tomas.muestras, inicio, segundos, suelo, hasta);
        salida.fases[nombre] = medida;
        if (heapAlPintar) medida.heapJsAlPintar = heapAlPintar;
        else medida.heapJsBytesAlCerrar = (await c.send('Runtime.getHeapUsage')).usedSize;
        if (Object.values(medida.hits).some(m => !m)) throw new Error(`Larry ${vista}/${nombre}: faltan lecturas CIM en plazo`);
        if (await c.eval(VISTA_MARCADA) !== 'app') throw new Error(`Larry ${vista}/${nombre}: cambió el documento durante la medida`);
      };
      await seleccionarProyecto(c, 'diff-grande');
      const esperada = vista === 'fria' ? `!${consulta(HOJA)}` : `${consulta(HOJA)} === window.__larryHoja && !${consulta(VISIBLE)}`;
      await c.esperar(esperada, 5000);
      let inicio = await comienzo(true);
      salida.fluidez.reposo = await conFrames(c, () => dormir(2500));
      const periodo = salida.fluidez.reposo.periodoBaseMs;
      if (salida.fluidez.reposo.frames < 30) throw new Error('Larry: reposo sin suficientes intervalos rAF para estimar la cadencia');
      await fase('reposo', inicio);

      inicio = await comienzo();
      salida.fluidez.abrirLarry = await conFrames(c, async () => {
        await c.tecla('5', 'Digit5', 53, 2);
        await c.esperar(porTexto(VISIBLE + ' .pipeline li b', 'Cambios'), 5000);
        // Ventana igual para A/B: incluye los 320 ms de la transición con movimiento.
        await dormir(400);
        await dosFrames(c);
      }, periodo);
      const css = await c.eval(`(() => {
        const hoja = ${consulta(VISIBLE)};
        window.__larryHoja = hoja;
        return getComputedStyle(hoja).transitionDuration;
      })()`);
      salida.transicionHoja = css;
      if (css.split(',').some(t => Number.parseFloat(t) > 0) !== (variante.movimiento !== 'reduce')) {
        throw new Error('La duración efectiva de la transición de Larry no coincide con la variante');
      }
      await fase('abrirLarry', inicio);

      // Cambios selecciona el primer archivo por sí solo. No hacemos clic en
      // grande.txt una segunda vez ni atribuimos un diff ya pintado a ese clic.
      await esperarVistaEstable(c);
      let pintado;
      salida.fluidez.abrirDiff = await conFrames(c, async () => {
        inicio = ahora();
        const cambios = porTexto(VISIBLE + ' .pipeline li b', 'Cambios');
        await c.clicVerificado(cambios, consulta(VISIBLE + ' .change-list'), [], []);
        await c.esperar(`${consulta(VISIBLE + ' .diff-head b')}?.textContent === 'grande.txt' && ${consulta(DIFF)}?.childElementCount > 0`, 15000, 10);
        pintado = await dosFrames(c);
      }, periodo);
      const heapBytes = (await c.send('Runtime.getHeapUsage')).usedSize;
      const heapAlPintar = { bytes: heapBytes, lecturaTrasPintadoMs: ahora() - pintado };
      salida.diff = { hastaPrimerPintadoMs: pintado - inicio, nodos: await c.eval(`${consulta(DIFF)}.childElementCount`) };
      await fase('entrarCambios', inicio, pintado, heapAlPintar);
      await fase('primerPintado', pintado);

      // Las 19 filas iniciales pueden caber enteras. Mide la expansión por
      // separado para que su pintado no quede atribuido al desplazamiento.
      inicio = await comienzo();
      await c.clic(consulta(DIFF + ' .fold'));
      await c.esperar(`(() => { const d = ${consulta(DIFF)}; return d.scrollHeight - d.clientHeight >= 800; })()`, 5000);
      await c.eval(`void (${consulta(DIFF)}.scrollTop = 0)`);
      await dosFrames(c);
      await fase('prepararDesplazamiento', inicio);
      inicio = await comienzo();
      salida.fluidez.desplazamiento = await conFrames(c, async () => {
        for (let k = 0; k < 20; k++) {
          await c.eval(`void (${consulta(DIFF)}.scrollTop += 32)`);
          await dormir(50);
        }
        await dosFrames(c);
      }, periodo);
      salida.diff.desplazamientoPx = await c.eval(`${consulta(DIFF)}.scrollTop`);
      if (salida.diff.desplazamientoPx < 600) throw new Error('El diff no se desplazó la distancia prevista');
      await fase('desplazamiento', inicio);

      inicio = await comienzo();
      await c.tecla('Escape', 'Escape', 27);
      await c.esperar(`!${consulta(VISIBLE)} && ${consulta(HOJA + ' .diffview')}`, 5000);
      await fase('ocultarLarry', inicio);

      // Reabre para poder salir de Cambios. La reapertura queda fuera de
      // estas dos ventanas de memoria.
      await c.tecla('5', 'Digit5', 53, 2);
      await c.esperar(consulta(DIFF), 5000);
      inicio = await comienzo(true);
      await c.clicVerificado(porTexto(VISIBLE + ' .pipeline li b', 'Resumen'), `!${consulta(VISIBLE + ' .change-list')}`, [], []);
      await fase('salirCambios', inicio);

      // La herramienta activa se recuerda por proyecto. Cierra Resumen antes
      // de cambiar para que la vuelta en caliente empiece con Larry oculto.
      await c.tecla('Escape', 'Escape', 27);
      await c.esperar(`!${consulta(VISIBLE)}`, 5000);
      inicio = await comienzo(true);
      await seleccionarProyecto(c, 'quick-run');
      await fase('cambiarProyecto', inicio);
    }

    // Vuelve al mismo proyecto del reposo inicial, con el panel ya cerrado.
    await seleccionarProyecto(c, 'diff-grande');
    if (reposoFinal) {
      const inicio = await comienzo(true);
      await tomas.hasta(inicio + 60000);
      variante.reposoFinal = resumirFase(tomas.muestras, inicio, [1, 5, 60], suelo);
      variante.reposoFinal.heapJsBytesAlCerrar = (await c.send('Runtime.getHeapUsage')).usedSize;
      if (Object.values(variante.reposoFinal.hits).some(m => !m) || await c.eval(VISTA_MARCADA) !== 'app') {
        throw new Error('Larry: reposo final incompleto o documento recargado');
      }
      await c.send('HeapProfiler.collectGarbage');
      variante.reposoFinal.heapJsBytesTrasGc = (await c.send('Runtime.getHeapUsage')).usedSize;
      if (await c.eval(VISTA_MARCADA) !== 'app') throw new Error('Larry: cambió el documento durante el GC');
    }
  } finally { await tomas.cerrar(); }
}
