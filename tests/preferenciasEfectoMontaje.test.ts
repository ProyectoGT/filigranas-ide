import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasChromium, page, runHarness } from './quickRun.harness.ts';

// #400: las preferencias hacen lo que dicen. Actualizaciones enseña el resultado, descarga e instala con confirmación;
// Sonido táctil suena sólo activado; Movimiento reducido se recuerda y Calma quita las animaciones, cada uno por su lado.
const ENTRY = `
const calls: string[] = [];
let nueva: string | null = null, descargada = false, falla = false, bloqueos: string[] = [];
const estado = () => ({ current: '0.9.3', channel: 'stable', version: nueva, notes: nueva ? 'Novedades de prueba' : null, downloaded: descargada });
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    calls.push(cmd + (cmd === 'update_install' ? ':' + args.confirmed : ''));
    if (cmd.startsWith('update_') && falla) throw new Error('sin conexión con GitHub');
    switch (cmd) {
      case 'update_status': case 'update_check': return estado();
      case 'update_download': descargada = true; return estado();
      case 'update_blockers': return bloqueos;
      default: return null;
    }
  },
};
let notas = 0;
class Falso { currentTime = 0; state = 'running'; destination = {};
  createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (x: any) => x }; }
  createOscillator() { return { frequency: { value: 0 }, connect: (x: any) => x, start() { notas++; }, stop() {} }; } }
(window as any).AudioContext = Falso;
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => boolean, m: string, t = 8000) { const t0 = Date.now(); while (Date.now() - t0 < t) { if (fn()) return; await wait(15); } throw new Error('Timeout: ' + m); }
const report = (b: string) => (window as any).__quickRunReport(b);

(async () => {
  try {
    ok(matchMedia('(prefers-reduced-motion: no-preference)').matches, 'el navegador emula movimiento normal');
    const [{ render }, { appActions, appState, applyMotionToDocument }, { RealBackend }, { createApp }, { Ajustes }, { instalarSonido }, { sinMovimiento }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/data/real.ts'), import('/src/next3/store.ts'),
      import('/src/next3/views/Tools.tsx'), import('/src/next3/data/sonido.ts'), import('/src/next3/data/movimiento.ts'), import('/src/next3/styles.css'),
    ]);
    const html = document.documentElement, root = document.getElementById('root')!;
    const segunda = sessionStorage.getItem('fase') === '2';
    applyMotionToDocument();
    if (segunda) {
      ok(appState.reducedMotion === true && html.classList.contains('calm'), 'Movimiento reducido sobrevive al reinicio');
      ok(!html.classList.contains('calma'), 'y no activa Calma');
      await report('PASS');
      return;
    }
    const app = createApp(new RealBackend());
    app.setModes('settings', 'preferencias');
    render(() => <Ajustes app={app} />, root);
    const btn = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === t) as HTMLButtonElement | undefined;
    const interruptor = (t: string) => [...root.querySelectorAll('.set-row')].find(r => r.querySelector('b')?.textContent === t)!.querySelector('input') as HTMLInputElement;
    const fila = () => root.querySelector('[data-update-row]')?.textContent ?? '';

    // 1. Actualizaciones.
    await until(() => fila().includes('Tienes la versión 0.9.3'), 'versión actual');
    btn('Comprobar')!.click();
    await until(() => fila().includes('Tienes la última versión, 0.9.3'), 'dice que no hay nueva');
    ok(!btn('Descargar'), 'sin versión nueva no se ofrece descargar');
    falla = true; btn('Comprobar')!.click();
    await until(() => fila().includes('sin conexión con GitHub'), 'el fallo se ve');
    falla = false; nueva = '1.0.0'; btn('Comprobar')!.click();
    await until(() => fila().includes('Versión 1.0.0 disponible') && fila().includes('Novedades de prueba') && !!btn('Descargar'), 'versión nueva');
    btn('Descargar')!.click();
    await until(() => !!btn('Instalar…') && !btn('Instalar…')!.disabled, 'descargada');
    bloqueos = ['2 sesiones en marcha']; btn('Instalar…')!.click();
    await until(() => (root.querySelector('[data-update-confirm]')?.textContent ?? '').includes('2 sesiones en marcha'), 'explica qué lo impide');
    ok(!btn('Instalar y reiniciar'), 'con bloqueos no se instala');
    bloqueos = []; btn('Volver a mirar')!.click();
    await until(() => !!btn('Instalar y reiniciar'), 'confirmación');
    ok(!calls.some(c => c.startsWith('update_install')), 'nada se instala sin confirmar');
    btn('Instalar y reiniciar')!.click();
    await until(() => calls.includes('update_install:true'), 'instala tras confirmar');

    // 2. Sonido táctil: apagado, silencio; encendido, clics en controles y avisos.
    const soltar = instalarSonido(() => appState.soundEnabled, () => { const t = appState.toasts.at(-1); return t ? { id: t.id, error: t.kind === 'error' } : null; });
    appActions.setSoundEnabled(false);
    btn('Comprobar')!.click(); appActions.pushToast('mudo', 'ok'); await wait(30);
    ok(notas === 0, 'apagado no suena');
    interruptor('Sonido táctil').click(); await wait(10);
    ok(appState.soundEnabled, 'activado');
    notas = 0; btn('Auto')!.click();
    ok(notas === 1, 'un clic en un control suena');
    root.querySelector<HTMLElement>('h2')!.click();
    ok(notas === 1, 'pulsar un texto no suena');
    appActions.pushToast('aviso', 'ok'); await wait(30);
    ok(notas === 3, 'un aviso suena: ' + notas);
    soltar(); btn('Auto')!.click(); ok(notas === 3, 'retirado no suena');

    // 3. Calma y Movimiento reducido: dos ajustes; cualquiera quita las animaciones.
    const animado = document.createElement('i'); animado.style.transition = 'opacity 1s'; document.body.append(animado);
    const dura = () => getComputedStyle(animado).transitionDuration;
    if (appState.calma) appActions.setCalma(false);
    ok(!matchMedia('(prefers-reduced-motion: reduce)').matches, 'el navegador emula prefers-reduced-motion: no-preference');
    ok(!sinMovimiento() && dura() === '1s', 'de partida hay movimiento');
    interruptor('Calma').click();
    ok(appState.calma && !appState.reducedMotion && sinMovimiento() && dura() === '0s', 'Calma quita el movimiento: ' + dura());
    interruptor('Calma').click();
    ok(!sinMovimiento() && dura() === '1s', 'sin Calma vuelve');
    ok(interruptor('Movimiento reducido').checked === false, 'desmarcado de partida');
    interruptor('Movimiento reducido').click();
    ok(appState.reducedMotion && !appState.calma && dura() === '0s', 'Movimiento reducido quita el movimiento');
    sessionStorage.setItem('fase', '2');
    location.reload();
  } catch (e: any) {
    await report('FAIL: ' + (e?.stack || e?.message || String(e)));
  }
})();
`;

test('Preferencias: actualizaciones, sonido, movimiento reducido y calma tienen efecto real',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const { report } = await runHarness({
      pages: { '/t.html': page('/t.tsx') },
      modules: { '/t.tsx': ENTRY },
      start: '/t.html',
      reducedMotion: 'no-preference',
      timeoutMs: 60_000,
    });
    assert.equal(report, 'PASS', report);
  });
