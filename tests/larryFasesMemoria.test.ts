import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { leerSuelo, medirLarry, prepararRaizLarry, resumirFase, resumirFrames } from '../scripts/validacion-v41/nativo-windows-larry-fases.mjs';

const proceso = (pid, categoria, tipo, wsPrivadoMB, creado = pid) =>
  ({ pid, creado, categoria, tipo, wsPrivadoMB, privadosMB: wsPrivadoMB * 2 });
const muestra = (inicio, gpu, extras = [], duracion = 80) => ({
  inicio, fin: inicio + duracion,
  m: {
    categorias: { filigranas: { wsPrivadoMB: 17 }, webview2: { wsPrivadoMB: 70 + gpu } },
    detalle: [proceso(1, 'filigranas', null, 17), proceso(2, 'webview2', 'browser', 20),
      proceso(3, 'webview2', 'gpu-process', gpu), proceso(4, 'webview2', 'renderer', 50), ...extras],
  },
});

test('la fase guarda máximos por proceso, lecturas fechadas y consumo propio con el mismo suelo', () => {
  const medidas = [muestra(0, 900), muestra(480, 200), muestra(1510, 100),
    muestra(5500, 60), muestra(6100, 999)];
  const fase = resumirFase(medidas, 500, [1, 5], 130);
  assert.equal(fase.muestras, 2);
  assert.equal(fase.cruzanLimite, 1);
  assert.equal(fase.hits[1].inicioMs, 1010);
  assert.equal(fase.hits[1].finMs, 1090);
  assert.equal(fase.hits[1].consumoPropioMB, 57);
  assert.equal(fase.hits[5].consumoPropioMB, 17);
  assert.equal(fase.maximoPropioMB, 57);
  assert.deepEqual(fase.consultaMaximoPropio, { inicioMs: 1010, finMs: 1090 });
  assert.deepEqual(fase.maximosObservados.map(p => [p.tipo, p.wsPrivado.MB, p.privados.MB]),
    [['nucleo', 17, 34], ['browser', 20, 40], ['gpu-process', 100, 200], ['renderer', 50, 100]]);
});

test('el pico posterior al pintado no se atribuye a entrar en Cambios', () => {
  const medidas = [muestra(0, 100, [], 20), muestra(50, 180), muestra(1000, 220), muestra(5000, 150)];
  const entrada = resumirFase(medidas, 0, [1, 5], 130, 100);
  assert.equal(entrada.maximoPropioMB, 57);
  assert.equal(entrada.cruzanLimite, 1);
  assert.equal(entrada.hits[1].consumoPropioMB, 177);
  const primerPintado = resumirFase(medidas, 100, [1, 5], 130);
  assert.equal(primerPintado.maximoPropioMB, 177);
  assert.equal(primerPintado.hits[5], null);
});

test('el máximo previo al pintado sigue cubriendo una apertura de más de cinco segundos', () => {
  const medidas = [muestra(1000, 100), muestra(5000, 120), muestra(5500, 250), muestra(6000, 300)];
  const fase = resumirFase(medidas, 0, [1, 5], 130, 6000);
  assert.equal(fase.hits[5].consumoPropioMB, 77);
  assert.equal(fase.maximoPropioMB, 207);
  assert.deepEqual(fase.consultaMaximoPropio, { inicioMs: 5500, finMs: 5580 });
});

test('separa PID reutilizados y excluye procesos ajenos del máximo por proceso', () => {
  const medidas = [muestra(1000, 100, [proceso(5, 'webview2', 'renderer', 60, 10)]),
    muestra(5000, 60, [proceso(5, 'webview2', 'renderer', 80, 11), proceso(6, 'otros', 'renderer', 900), proceso(7, 'webview2', 'utility', 120), proceso(8, 'webview2', null, 130)])];
  const fase = resumirFase(medidas, 0, [1, 5], null);
  assert.deepEqual(fase.maximosObservados.filter(p => p.pid === 5).map(p => [p.creado, p.wsPrivado.MB]), [[10, 60], [11, 80]]);
  assert.equal(fase.maximosObservados.some(p => p.pid === 6), false);
  assert.deepEqual(fase.maximosObservados.filter(p => p.pid >= 7).map(p => [p.tipo, p.wsPrivado.MB]),
    [['utility', 120], ['webview2', 130]]);
  assert.equal(fase.maximoPropioMB, null);
});

test('una consulta que cruza el hito o termina tarde no puede rellenarlo', () => {
  const fase = resumirFase([muestra(950, 10), muestra(3000, 20, [], 700),
    muestra(5000, 30), muestra(60010, 40)], 0, [1, 5, 60], 100);
  assert.equal(fase.hits[1], null);
  assert.equal(fase.hits[5].inicioMs, 5000);
  assert.equal(fase.hits[60].inicioMs, 60010);
});

test('el cálculo rAF distingue el presupuesto fijo de fotogramas perdidos estimados', () => {
  assert.deepEqual(resumirFrames([16.9, 16.9, 16.9, 34, 50.7], 16.9), {
    frames: 5, periodoBaseMs: 16.9, p95Ms: 50.7, maxMs: 50.7, framesSobre16_7: 5, perdidosEstimados: 3,
  });
  assert.equal(resumirFrames([8.3, 8.3, 16.6]).perdidosEstimados, 1);
  assert.equal(resumirFrames([]).p95Ms, null);
  assert.equal(resumirFrames([], 16.9).perdidosEstimados, null);
});

test('el suelo limpio exige la misma identidad y una lectura de about:blank', () => {
  const resultado = { binario: { sha256: 'abc' }, identificador: 'validacion', webview2: '159' };
  const sonda = { binarioSha256: 'abc', identificador: 'validacion', webview2: '159',
    fases: [{ fase: 'app en reposo', categorias: { webview2: 150 } },
      { fase: 'about:blank en reposo', categorias: { webview2: 130 } }] };
  assert.equal(leerSuelo(sonda, resultado), 130);
  assert.throws(() => leerSuelo({ ...sonda, binarioSha256: 'otro' }, resultado), /mismo binario/);
  assert.throws(() => leerSuelo({ ...sonda, webview2: '160' }, resultado), /runtime/);
  assert.throws(() => leerSuelo({ ...sonda, webview2: undefined }, resultado), /runtime/);
  assert.throws(() => leerSuelo(sonda, { ...resultado, webview2: null }), /runtime/);
  assert.throws(() => leerSuelo({ ...sonda, fases: sonda.fases.slice(0, 1) }, resultado), /sonda limpia/);
});

test('preparar la raíz exige ambos proyectos antes de iniciar el A/B', async () => {
  const cdp = { async eval(expr) {
    assert.match(expr, /invoke\('set_root'/);
    assert.ok(expr.includes(JSON.stringify('C:/validacion con espacios/raiz')));
    return ['diff-grande', 'quick-run'];
  } };
  await prepararRaizLarry(cdp, 'C:/validacion con espacios/raiz');
  await assert.rejects(prepararRaizLarry({ eval: async () => ['diff-grande'] }, 'C:/validacion/raiz'), /dos proyectos/);
});

function escenario({ movimiento = 'reduce', css = '0s', sinScroll = false, sinMuestras = false, recarga = false, animacionMs = 0 } = {}) {
  let reloj = 20000, grabando = false, montado = false, cambios = false, scroll = 0, proyecto = '', animacionHasta = 0, accionAnimada = '';
  const proyectosConLarryAbierto = new Set();
  const visible = () => proyectosConLarryAbierto.has(proyecto);
  const eventos = [], muestras = [];
  let siguiente = reloj;
  const animar = (accion: string) => {
    if (!animacionMs) return;
    accionAnimada = accion;
    animacionHasta = reloj + animacionMs;
  };
  const cdp = {
    async send(cmd, params) {
      if (cmd === 'Emulation.setEmulatedMedia') assert.equal(params.features[0].value, movimiento);
      else if (cmd === 'Runtime.getHeapUsage') return { usedSize: 3456 };
      else if (cmd === 'HeapProfiler.collectGarbage') eventos.push('gc');
      else assert.fail(cmd);
    },
    async eval(expr) {
      if (expr.includes('tauri.localhost')) return recarga && !expr.includes('window.__toma = true') ? 'recargada' : 'app';
      if (expr.includes('matchMedia')) return { reduce: movimiento === 'reduce', calm: false, viewTransition: true };
      if (expr.includes('classList.contains(\'cur\')')) return Boolean(proyecto) && expr.includes(JSON.stringify(proyecto));
      if (expr.includes('window.__larryFrames =')) { grabando = true; return true; }
      if (expr.includes('cancelAnimationFrame')) { grabando = false; return Array(100).fill(16.8); }
      if (expr.includes('getComputedStyle')) return css;
      if (expr.includes('resolve(Date.now())')) return (reloj += 32);
      if (expr.includes('childElementCount')) return 19;
      if (expr.includes('scrollTop += 32')) { assert.equal(grabando, true); scroll += 32; return; }
      if (expr.includes('scrollTop = 0')) { scroll = 0; return; }
      if (expr.endsWith('.scrollTop')) return sinScroll ? 0 : scroll;
      assert.fail(expr);
    },
    async esperar(expr) {
      if (expr.includes('document.getAnimations()')) {
        if (reloj < animacionHasta) eventos.push('esperar ' + accionAnimada);
        reloj = Math.max(reloj, animacionHasta);
      }
      else if (expr.includes('=== window.__larryHoja')) assert.ok(montado && !visible());
      else if (expr === '!document.querySelector(".sheet-entrega")') assert.equal(montado, false);
      else if (expr.includes('.diffview')) assert.ok(cambios);
      return true;
    },
    async tecla(tecla) {
      if (tecla === '5') { assert.equal(visible(), false); montado = true; proyectosConLarryAbierto.add(proyecto); animar(cambios ? 'reapertura' : 'apertura'); eventos.push('Larry'); }
      else { assert.equal(tecla, 'Escape'); assert.ok(visible()); proyectosConLarryAbierto.delete(proyecto); animar('cierre'); eventos.push(cambios ? 'ocultar' : 'cerrar resumen'); }
    },
    async clic(expr) { assert.ok(expr.includes('.fold')); },
    async clicVerificado(expr) {
      if (expr.includes('"Cambios"')) { assert.ok(grabando); cambios = true; eventos.push('Cambios'); }
      else if (expr.includes('"Resumen"')) { assert.ok(visible()); cambios = false; eventos.push('Resumen'); }
      else if (expr.includes('"quick-run"')) { assert.equal(visible(), false); proyecto = 'quick-run'; animar('selección'); eventos.push('otro proyecto'); }
      else if (expr.includes('"diff-grande"')) { proyecto = 'diff-grande'; animar('selección'); }
      else assert.fail(expr);
      reloj += 50;
    },
  };
  return { app: { cdp, hijo: { pid: 1 } }, variante: { movimiento, recorridos: [] }, eventos, proyecto: () => proyecto,
    runtime: { ahora: () => {
      assert.ok(reloj >= animacionHasta, 'la fase empezó con animación pendiente: ' + accionAnimada);
      return reloj;
    }, dormir: async ms => { reloj += ms; },
      tomar: () => ({ muestras, async hasta(t) {
        while (!sinMuestras && siguiente <= t + 500) { muestras.push(muestra(siguiente, 150)); siguiente += 500; }
        reloj = Math.max(reloj, t + 500);
      }, async cerrar() { eventos.push('cerrar lector'); } }) } };
}

test('simula los recorridos frío y caliente con cada variante, lectura final y GC', async () => {
  for (const [movimiento, css] of [['no-preference', '0.32s, 0.32s'], ['reduce', '0s']]) {
    const { app, variante, eventos, proyecto, runtime } = escenario({ movimiento, css });
    await medirLarry(app, variante, { suelo: 130, reposoFinal: movimiento === 'reduce' }, runtime);
    assert.deepEqual(variante.recorridos.map(r => r.vista), ['fria', 'caliente']);
    for (const r of variante.recorridos) {
      assert.deepEqual(Object.keys(r.fases), ['reposo', 'abrirLarry', 'entrarCambios', 'primerPintado',
        'prepararDesplazamiento', 'desplazamiento', 'ocultarLarry', 'salirCambios', 'cambiarProyecto']);
      assert.deepEqual(Object.keys(r.fluidez), ['reposo', 'abrirLarry', 'abrirDiff', 'desplazamiento']);
      assert.deepEqual(Object.keys(r.fases.primerPintado.hits), ['1', '5']);
      assert.equal(r.diff.desplazamientoPx, 640);
    }
    assert.equal(Boolean(variante.reposoFinal?.hits[60]), movimiento === 'reduce');
    assert.equal(eventos.filter(e => e === 'cerrar resumen').length, 2);
    assert.equal(proyecto(), 'diff-grande');
    for (const r of variante.recorridos) {
      assert.equal(r.fases.entrarCambios.heapJsAlPintar.bytes, 3456);
      assert.ok(r.fases.entrarCambios.heapJsAlPintar.lecturaTrasPintadoMs < 100);
      assert.equal('heapJsBytesAlCerrar' in r.fases.entrarCambios, false);
    }
    assert.equal(eventos.filter(e => e === 'gc').length, movimiento === 'reduce' ? 1 : 0);
    assert.equal(eventos.at(-1), 'cerrar lector');
  }
});

test('ninguna fase empieza mientras sigue animada la preparación de la vista', async () => {
  const { app, variante, eventos, runtime } = escenario({ movimiento: 'no-preference', css: '0.32s', animacionMs: 550 });
  await medirLarry(app, variante, { suelo: 130, reposoFinal: true }, runtime);
  assert.ok(eventos.includes('esperar selección'));
  assert.ok(eventos.includes('esperar reapertura'));
  assert.ok(eventos.includes('esperar cierre'));
});

test('rechaza CSS no aplicado, scroll ficticio, lecturas ausentes y recargas', async () => {
  for (const [ajustes, error] of [[{ css: '0.32s' }, /transición/],
    [{ sinScroll: true }, /no se desplazó/], [{ sinMuestras: true }, /faltan lecturas/], [{ recarga: true }, /cambió el documento/]]) {
    const { app, variante, eventos, runtime } = escenario(ajustes);
    await assert.rejects(medirLarry(app, variante, { suelo: null, reposoFinal: false }, runtime), error);
    assert.equal(eventos.at(-1), 'cerrar lector');
  }
});
