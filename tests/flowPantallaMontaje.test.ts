import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// Flow con los datos de demostración: títulos dentro de su recuadro, dependencias al señalar, permiso desde la ficha,
// Git plegable, panel estrecho y proyecto sin plan.
const HARNESS_TSX = `
const espera = (ms: number) => new Promise(r => setTimeout(r, ms));
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error(m); }
async function hasta(f: () => unknown, m: string, ms = 4000) { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await espera(20); } throw new Error('Timeout: ' + m); }
(async () => {
  const informe = (x: string) => (window as any).__brainReport(x);
  try {
    assert(matchMedia('(prefers-reduced-motion: no-preference)').matches, 'el navegador emula movimiento normal');
    await Promise.all([import('/src/next3/styles.css'), import('/src/next3/hilos.css')]); await import('/src/next3/registro.css'); await import('/src/next3/flow.css');
    const [{ render }, { DemoBackend }, { createApp }, { Flow }] = await Promise.all([import('solid-js/web'), import('/src/next3/data/backend.ts'), import('/src/next3/store.ts'), import('/src/next3/views/Flow.tsx')]);
    const app = createApp(new DemoBackend());
    await app.boot(); app.setModes('flowView', 'flujo');
    const root = document.getElementById('root')!, caja = document.createElement('div');
    caja.style.cssText = 'width:1000px;height:700px;display:flex'; root.append(caja);
    render(() => <Flow app={app} />, caja);
    const q = <T extends HTMLElement = HTMLElement>(s: string) => caja.querySelector<T>(s);
    const barra = (id: string) => q('[data-hilo-graph-node="task"][data-task-id="' + id + '"]')!;
    await hasta(() => barra('T-15'), 'barras');

    // Ningún título sale de su recuadro; el que no cabe corre al señalarlo y vuelve al dejarlo.
    for (const b of caja.querySelectorAll<HTMLElement>('.ba')) { const v = b.querySelector('.cw')!, r = b.getBoundingClientRect(), c = v.getBoundingClientRect(); assert(getComputedStyle(v).overflowX === 'hidden' && c.right <= r.right + 1, 'título dentro de ' + b.dataset.taskId); }
    const b = barra('T-15'), ct = b.querySelector<HTMLElement>('.ct')!;
    const ancho = b.getBoundingClientRect().width;
    b.dispatchEvent(new MouseEvent('mouseenter'));
    assert(b.classList.contains('corre') && getComputedStyle(ct).animationName === 'flCorre', 'el título corre al señalar');
    assert(b.getBoundingClientRect().width === ancho && b.scrollLeft === 0, 'el recuadro no cambia');
    b.dispatchEvent(new MouseEvent('mouseleave'));
    assert(!b.classList.contains('corre'), 'para al dejarlo');

    // Dos tareas del mismo papel nunca se pisan.
    const cajas = [...caja.querySelectorAll<HTMLElement>('.ba')].map(x => x.getBoundingClientRect());
    assert(!cajas.some((x, i) => cajas.some((y, j) => j > i && x.top === y.top && x.left < y.right - 1 && y.left < x.right - 1)), 'barras sin solaparse');

    // Las dependencias salen al pulsar, y el permiso se da desde la ficha.
    assert(!q('[data-dep]'), 'sin líneas al entrar');
    b.click();
    await hasta(() => q('[data-detail-kind="task"][data-detail-id="T-15"]'), 'ficha');
    assert(q('[data-dep="T-14>T-15"]') && q('[data-dep="T-15>T-16"]'), 'dependencias de la elegida');
    q('.fcx [aria-label="Permitir"]')!.click();
    await hasta(() => app.w.tasks.find(t => t.id === 'T-15')!.state === 'running' && !q('.fcx [aria-label="Permitir"]'), 'permiso concedido');

    // Git se pliega.
    assert(!q('.gt'), 'Git plegado'); q('.hg2')!.click(); await hasta(() => q('.gt'), 'Git abierto');

    // En estrecho la ficha tapa el panel y la cruz lo devuelve.
    caja.style.width = '520px';
    await hasta(() => q('.flow[data-tapa]') && getComputedStyle(q('.fl-pes')!).display === 'none', 'ficha a panel completo');
    q('.fcx [aria-label="Cerrar ficha"]')!.click();
    await hasta(() => !q('.flow[data-tapa]') && !q('.fcx') && barra('T-15'), 'vuelve el flujo');

    // Un proyecto sin plan ofrece planificar.
    const otro = app.w.projects.find(p => p.id !== 'fil' && !app.w.tasks.some(t => (t as any).projectId === p.id));
    assert(otro, 'hay un proyecto sin tareas en la demostración');
    app.setProject(otro!.id); app.setModes('flowView', 'flujo');
    await hasta(() => q('.vacia')?.textContent === 'Planificar', 'Planificar');
    await informe('PASS');
  } catch (e) { await informe('FAIL: ' + (e instanceof Error ? e.stack || e.message : String(e))); }
})();
`;

test('Flow montado: títulos en su recuadro, dependencias, permiso desde la ficha, Git, panel estrecho y sin plan', { skip: !hasChromium(), timeout: 60_000 }, async () => {
  const r = await runBrainMountHarness({
    entrySource: HARNESS_TSX,
    title: 'Flow',
    reducedMotion: 'no-preference',
    reportTimeoutMs: 40_000,
    rootHtml: '<div id="root" style="width:1200px;height:800px;position:relative"></div>',
  });
  assert.equal(r.outcome, 'PASS', formatMountDiagnostics(r));
});
