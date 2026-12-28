import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const HARNESS_TSX = `
// Brain.tsx + createApp + RealBackend reales; el IPC de Tauri decide cuándo y cómo responde cada lectura del lienzo.
const doc = (p: string) => JSON.stringify({ cards: [{ id: 'libre-' + p, title: 'Libre ' + p, text: '', tone: 'text', x: 60, y: 60, w: 220 }], edges: [], groups: [] });
const disk: Record<string, string> = { A: doc('A'), B: doc('B') };
const saves: { project: string; layout: any }[] = [];
const reads: { project: string; ok: () => void; fail: () => void }[] = [];
let manual = true, prColgado: Promise<never> | null = null;
let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'brain_canvas_get':
        if (!manual) return disk[args.project];
        return new Promise((res, rej) => reads.push({ project: args.project, ok: () => res(disk[args.project]), fail: () => rej('disco ocupado') }));
      case 'brain_canvas_save': saves.push({ project: args.project, layout: JSON.parse(args.layout) }); disk[args.project] = args.layout; return null;
      case 'brain_search': return [{ id: args.project === 'A' ? 10 : 20, title: 'Recuerdo ' + args.project, body: '', kind: 'decision', updated: 1, version: 1 }];
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': if (prColgado) await prColgado; return { authenticated: true, error: null, pulls: [] };
      case 'brain_inferences': case 'brain_links': case 'brain_memory_links': case 'session_list': case 'git_log': case 'list_dir': case 'services_list':
      case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'inbox_list': case 'coolify_links_list': return [];
      default: return null;
    }
  },
};
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function hasta(fn: () => unknown, msg: string, ms = 3000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return; await wait(20); } throw new Error('Tiempo agotado: ' + msg); }
const fallos: string[] = [];
const ok = (cond: unknown, msg: string) => { if (!cond) fallos.push(msg); };

(async () => {
  try {
    const [{ render }, { appActions }, { RealBackend }, { createApp }, { Brain }, { DemoBackend }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/data/real.ts'), import('/src/next3/store.ts'), import('/src/next3/views/Brain.tsx'), import('/src/next3/data/backend.ts'),
    ]);
    const app = createApp(new RealBackend());
    await app.boot();
    const root = document.getElementById('root')!;
    render(() => <Brain app={app} />, root);
    const cv = () => root.querySelector('.cv') as HTMLElement;
    const aviso = () => root.querySelector('.cv-lectura')?.textContent ?? '';
    const boton = (t: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === t) as HTMLButtonElement | undefined;
    const vista = () => (root.querySelector('.cv-world') as HTMLElement).style.transform;
    const leyendo = (p: string, n = 1) => hasta(() => reads.filter(r => r.project === p).length >= n, 'lectura ' + n + ' de ' + p);
    const caso = async (nombre: string, fn: () => Promise<void>) => { (window as any).__brainPhase?.(nombre); try { await fn(); } catch (e: any) { fallos.push(nombre + ': ' + e.message); } };
    let visto = false;
    new MutationObserver(() => { visto ||= !!aviso(); }).observe(root, { childList: true, subtree: true, characterData: true });

    await caso('lectura lenta', async () => {
      void appActions.selectProject('A'); await leyendo('A'); await hasta(() => app.projectId() === 'A', 'A activo');
      const antes = vista();
      cv().dispatchEvent(new WheelEvent('wheel', { deltaX: 30, deltaY: 40, bubbles: true, cancelable: true }));
      boton('+')!.click();
      ok(vista() !== antes, 'desplazar y hacer zoom siguen disponibles');
      ok(!aviso(), 'desplazar y hacer zoom no son ediciones');
      const grupos = () => app.w.canvas.A?.groups.length ?? 0, tarjetas = () => (app.w.canvas.A?.cards ?? []).filter(c => !c.noteId).length;
      boton('Grupo')!.click(); boton('Nota')!.click();
      cv().dispatchEvent(new MouseEvent('dblclick', { clientX: 500, clientY: 400, bubbles: true }));
      await wait(30);
      ok(/leyendo/i.test(aviso()), 'editar sin haber leído se explica en el acto');
      ok(root.querySelector('.cv [role=status]')?.contains(root.querySelector('.cv-lectura')), 'el aviso está en una región accesible');
      ok(boton('Grupo')!.getAttribute('aria-disabled') === 'true', 'los botones se anuncian como no disponibles');
      ok(grupos() === 0 && tarjetas() === 0, 'no se crea nada que la carga vaya a descartar');
      const c10 = root.querySelector('.cv-card[data-id="c10"]') as HTMLElement | null, x = c10?.style.left;
      if (c10) {
        const p = (type: string, clientX: number) => new PointerEvent(type, { clientX, clientY: 100, bubbles: true, pointerId: 1 });
        cv().setPointerCapture = () => {};
        c10.dispatchEvent(p('pointerdown', 100)); cv().dispatchEvent(p('pointermove', 180)); cv().dispatchEvent(p('pointerup', 180));
        ok(c10.style.left === x, 'arrastrar una tarjeta no la mueve');
      }
      await wait(800); ok(!saves.some(s => s.project === 'A'), 'no se escribe un lienzo sin leer');
      reads.at(-1)!.ok();
      await hasta(() => root.querySelector('.cv-card[data-id="libre-A"]'), 'lienzo leído en pantalla');
      ok(!aviso() && !boton('Grupo')!.hasAttribute('aria-disabled'), 'al terminar se retira el aviso');
      boton('Grupo')!.click(); await wait(850);
      ok(JSON.parse(disk.A).groups.length === 1 && JSON.parse(disk.A).cards.some((c: any) => c.id === 'libre-A'), 'después se edita y se guarda sobre lo leído');
    });

    await caso('lectura rápida', async () => {
      manual = false; visto = false;
      await appActions.selectProject('B'); await hasta(() => root.querySelector('.cv-card[data-id="libre-B"]'), 'B leído');
      await wait(500); ok(!visto, 'una lectura rápida no muestra el aviso'); manual = true;
    });

    await caso('lectura fallida y reintento', async () => {
      const previo = disk.A; saves.length = 0; reads.length = 0;
      void appActions.selectProject('A'); await leyendo('A'); reads[0].fail();
      await hasta(() => /no se pudo leer/i.test(aviso()), 'el fallo se explica');
      ok(aviso().includes('disco ocupado'), 'se dice el motivo');
      boton('Pregunta')!.click(); await wait(800);
      const deA = saves.filter(s => s.project === 'A');
      ok(deA.length === 0 && disk.A === previo, 'no se pisa la disposición guardada: ' + JSON.stringify(deA));
      boton('Reintentar')!.click(); await leyendo('A', 2);
      ok(/leyendo/i.test(aviso()), 'el reintento se ve'); reads[1].fail();
      await hasta(() => boton('Reintentar'), 'se puede volver a reintentar');
      boton('Reintentar')!.click(); await leyendo('A', 3); reads[2].ok();
      await hasta(() => root.querySelector('.cv-card[data-id="libre-A"]') && !aviso(), 'el reintento recupera el lienzo');
      ok(app.w.canvas.A.groups.length === 1, 'con lo que había guardado');
    });

    await caso('cambio de proyecto durante la lectura', async () => {
      await wait(800); reads.length = 0; saves.length = 0;
      void appActions.selectProject('B'); await leyendo('B');
      void appActions.selectProject('A'); await leyendo('A'); reads.find(r => r.project === 'A')!.ok();
      await hasta(() => root.querySelector('.cv-card[data-id="libre-A"]'), 'A leído');
      reads.find(r => r.project === 'B')!.fail(); await wait(500);
      ok(!aviso(), 'el fallo tardío de B no afecta a A');
      boton('Grupo')!.click(); await wait(20); ok(app.w.canvas.A.groups.length === 2, 'A se puede editar');
      void appActions.selectProject('B'); await leyendo('B', 2);
      boton('Grupo')!.click(); await wait(30);
      ok(/leyendo/i.test(aviso()), 'B sigue sin leer y lo dice');
      reads.filter(r => r.project === 'B')[1].ok();
      await hasta(() => root.querySelector('.cv-card[data-id="libre-B"]') && !aviso(), 'B leído'); await wait(800);
      ok(JSON.parse(disk.A).groups.length === 2 && JSON.parse(disk.B).groups.length === 0, 'cada proyecto conserva lo suyo');
    });

    await caso('GitHub sin responder', async () => {
      prColgado = new Promise<never>(() => {}); manual = false;
      await appActions.selectProject('A');
      await hasta(() => root.querySelector('.cv-card[data-id="libre-A"]') && !aviso(), 'el lienzo no espera a otras lecturas');
      await appActions.selectProject('B');
      await hasta(() => root.querySelector('.cv-card[data-id="libre-B"]') && !aviso(), 'tampoco al cambiar de proyecto');
      const g = app.w.canvas.B.groups.length; boton('Grupo')!.click(); await wait(850);
      ok(JSON.parse(disk.B).groups.length === g + 1, 'y se puede editar');
    });
    // «Pedir a un agente» es una demostración: con datos reales no existe, tampoco para el teclado (#351).
    const barra = (r: Element) => ({ pedir: [...r.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Pedir a un agente'), separadores: r.querySelectorAll('.cv-tools .sep').length });
    ok(!barra(root).pedir, 'con datos reales no hay «Pedir a un agente»');
    ok(barra(root).separadores === 1, 'ni un separador sobrante');
    await caso('demostración', async () => {
      const demo = createApp(new DemoBackend()); await demo.boot();
      const otra = document.createElement('div'); document.body.append(otra);
      render(() => <Brain app={demo} />, otra);
      const propuestas = () => demo.w.canvas[demo.projectId()].cards.filter(c => c.proposed).length, n = propuestas();
      ok(barra(otra).separadores === 2, 'la demostración conserva su barra');
      barra(otra).pedir!.click();
      await hasta(() => propuestas() === n + 1, 'la demostración sigue proponiendo');
    });
    await (window as any).__brainReport(fallos.length ? 'FAIL: ' + fallos.join(' | ') : 'PASS');
  } catch (err: any) { await (window as any).__brainReport('FAIL: ' + (err?.stack || String(err))); }
})();
`;

test('Brain en Chromium real: no se edita un lienzo sin leer; lectura lenta, fallida, reintento y cambio de proyecto (#337, #351)',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({ entrySource: HARNESS_TSX, reportTimeoutMs: 45_000 });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
