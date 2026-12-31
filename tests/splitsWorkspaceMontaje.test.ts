import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// RF-08 / UX-39 / CA-02: monta el Desk.tsx real (Workspace, Composer, herramientas) con createApp y un
// backend de demostración controlado. Comprueba splits multichat sobre sesiones canónicas, un solo run por
// sesión, cierre de panel sin detener al agente, restauración del layout y el divisor chat/herramienta.
const HARNESS_TSX = `
const tauriCalls: string[] = [];
// Metadatos de ventana como en tests/pulsoBrowser.mjs: en Windows Desk monta WindowControls (getCurrentWindow).
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => 0,
  invoke: async (cmd: string) => { tauriCalls.push(cmd); return cmd === 'plugin:window|is_maximized' ? false : null; },
};
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
localStorage.clear();
document.documentElement.classList.add('calm');

function assert(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { try { if (fn()) return; } catch {} await wait(20); }
  throw new Error('Timeout: ' + msg);
}
const phase = (p: string, d = '') => (window as any).__brainPhase?.(p, d);

(async () => {
  try {
    phase('entry_started');
    const [{ render }, { createApp }, { DemoBackend }, { Desk }, { SPLITS_KEY, TOOL_SPLIT_KEY }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/store.ts'),
      import('/src/next3/data/backend.ts'),
      import('/src/next3/views/Desk.tsx'),
      import('/src/next3/data/chatSplits.ts'),
      import('/src/next3/styles.css'),
    ]);

    // Backend de demo con el stream bajo control por sesión: cada run sigue abierto hasta finish(sid).
    class Controlled extends DemoBackend {
      sends: { sid: string; text: string }[] = [];
      openBySession: Record<string, { sessionId: string; id: string; author: string }> = {};
      private fire!: (e: any) => void;
      subscribe(fn: (e: any) => void) { this.fire = fn; return super.subscribe(fn); }
      async send(sessionId: string, parts: any[]) {
        this.sends.push({ sid: sessionId, text: parts.map(p => p.text ?? '').join(' ') });
        const run = { sessionId, id: 'run-' + this.sends.length, author: 'Rahul' };
        this.openBySession[sessionId] = run;
        this.fire({ type: 'stream', done: false, message: { ...run, role: 'agent', at: Date.now(), text: 'Trabajando en el split (' + sessionId + ')' } });
      }
      finish(sessionId = 's1') {
        const o = this.openBySession[sessionId];
        if (!o) return;
        delete this.openBySession[sessionId];
        this.fire({ type: 'stream', done: true, message: { ...o, role: 'agent', at: Date.now(), text: 'Run terminado sin cortes (' + sessionId + ')' } });
      }
    }

    const root = document.getElementById('root')!;
    const mount = async () => {
      const api = new Controlled();
      const app = createApp(api as any);
      await app.boot();
      await app.openSession('s1');
      const dispose = render(() => <Desk app={app} />, root);
      await waitUntil(() => !!root.querySelector('section.ws .composer'), 'workspace montado');
      return { api, app, dispose };
    };
    const panes = () => [...root.querySelectorAll<HTMLElement>('.cs-pane')];
    const paneSessions = () => panes().map(p => p.dataset.session);
    const msgCount = (el: Element | null) => el ? el.querySelectorAll('.msg').length : -1;
    const text = (el: Element | null) => el?.textContent ?? '';
    const paneTa = (el: Element | null) => el?.querySelector('.composer textarea') as HTMLTextAreaElement | null;
    const paneSend = (el: Element | null) => el?.querySelector('.composer button.send') as HTMLButtonElement | null;
    const typeIn = (ta: HTMLTextAreaElement, value: string) => {
      ta.value = value;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    };

    let { api, app, dispose } = await mount();
    phase('mounted');

    // 1. Mismo chat en dos paneles: una sola sesión canónica, mismo historial, 2 compositores atados a s1.
    const accion = async (abre: Element | null, sel: string) => {
      (abre as HTMLButtonElement).click();
      await waitUntil(() => !!document.querySelector('.menu-f ' + sel), 'menú con ' + sel);
      (document.querySelector('.menu-f ' + sel) as HTMLButtonElement).click();
    };
    assert(panes().length === 0 && root.querySelector('[data-mas=cabecera]'), 'panel único con las divisiones en el menú de la cabecera');
    assert(root.querySelectorAll('section.ws .column > .dock .composer').length === 1, 'modo panel único conserva el dock global');
    await accion(root.querySelector('[data-mas=cabecera]'), '[data-split=row]');
    await waitUntil(() => panes().length === 2, 'dos paneles');
    assert(paneSessions().join() === 's1,s1', 'mismo chat en ambos paneles: ' + paneSessions());
    assert(root.querySelectorAll('section.ws .column > .dock').length === 0, 'en split no queda dock global duplicado');
    assert(root.querySelectorAll('.cs-pane .composer').length === 2, 'cada panel monta su propio .composer');
    const activePane = () => root.querySelector('.cs-pane.active');
    const otherS1 = () => panes().find(p => !p.classList.contains('active') && p.dataset.session === 's1') ?? null;
    await waitUntil(() => msgCount(otherS1()) > 0, 'segundo panel con historial');
    const hist = app.msgs['s1'].length;
    assert(msgCount(otherS1()) === hist && msgCount(activePane()) === hist, 'historial idéntico ' + msgCount(otherS1()) + '/' + msgCount(activePane()) + '/' + hist);
    assert(app.w.sessions.filter(s => s.id === 's1').length === 1, 'no se duplica la sesión');
    phase('shared_ok');

    // 2. Misma sesión en dos paneles: borrador compartido, un envío = un run visible en ambos paneles.
    typeIn(paneTa(activePane())!, 'Hola desde el split');
    await waitUntil(() => paneTa(otherS1())?.value === 'Hola desde el split', 'dos paneles con s1 comparten borrador');
    paneSend(activePane())!.click();
    await waitUntil(() => text(otherS1()).includes('Trabajando en el split (s1)') && text(activePane()).includes('Trabajando en el split (s1)'), 'stream en ambos paneles');
    assert(api.sends.length === 1 && api.sends[0].sid === 's1', 'un solo envío: ' + JSON.stringify(api.sends));
    assert(text(otherS1()).includes('Hola desde el split'), 'el mensaje del usuario aparece en la otra vista');
    await waitUntil(() => paneTa(activePane())?.value === '' && paneTa(otherS1())?.value === '', 'borrador limpiado en ambos paneles tras enviar');
    phase('single_run_ok');

    // 3. Tres chats simultáneos: división vertical del panel activo y otra sesión (s2) en el panel nuevo.
    await accion(activePane()!.querySelector('[data-mas=panel]'), '[data-split=column]');
    await waitUntil(() => panes().length === 3, 'tres paneles');
    const pick = root.querySelector('.cs-pane.active select.cs-pick') as HTMLSelectElement;
    pick.value = 's2'; pick.dispatchEvent(new Event('change', { bubbles: true }));
    await waitUntil(() => app.sessionId() === 's2' && paneSessions().join() === 's1,s1,s2', 'tercer chat con s2: ' + paneSessions());
    assert(root.querySelectorAll('.composer').length === 3, '3 .composer independientes renderizados a la vez');
    assert(root.querySelector('.cs-split[data-dir=row]') && root.querySelector('.cs-split[data-dir=column]'), 'divisiones horizontal y vertical');
    assert(root.querySelector('section.ws .crumb-cur')?.textContent === 'Rediseño Next', 'la cabecera sigue la sesión activa');
    const s1Panes = () => panes().filter(p => p.dataset.session === 's1');
    const s2Pane = () => panes().find(p => p.dataset.session === 's2')!;
    await waitUntil(() => s1Panes().every(p => text(p).includes('Trabajando en el split (s1)')), 's1 sigue en curso en sus vistas');
    phase('three_ok');

    // 3b. Borradores aislados entre s1 y s2, y envío directo desde un panel no enfocado (s2) sin pisar s1.
    s1Panes()[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await waitUntil(() => app.sessionId() === 's1' && s1Panes()[0].classList.contains('active') && !s2Pane().classList.contains('active'), 'panel s1 enfocado');
    typeIn(paneTa(s1Panes()[0])!, 'Borrador aislado de s1');
    await waitUntil(() => paneTa(s1Panes()[1])?.value === 'Borrador aislado de s1', 'paneles de s1 comparten borrador canónico');
    assert(paneTa(s2Pane())?.value === '', 'el borrador de s1 no contamina al panel de s2');
    typeIn(paneTa(s2Pane())!, 'Envío directo desde s2 sin enfocar');
    assert(paneTa(s1Panes()[0])?.value === 'Borrador aislado de s1', 'escribir en s2 conserva intacto el borrador de s1');
    assert(app.sessionId() === 's1' && !s2Pane().classList.contains('active'), 's2 sigue sin ser el panel activo global');
    paneSend(s2Pane())!.click();
    await waitUntil(() => api.sends.length === 2 && text(s2Pane()).includes('Trabajando en el split (s2)'), 'envío directo desde s2 llega al backend');
    assert(api.sends[1].sid === 's2' && api.sends[1].text === 'Envío directo desde s2 sin enfocar', 'envío dirigido a s2: ' + JSON.stringify(api.sends[1]));
    assert(paneTa(s1Panes()[0])?.value === 'Borrador aislado de s1', 'enviar en s2 conserva intacto el borrador de s1');
    assert(!app.msgs['s1'].some(m => m.text.includes('Envío directo desde s2')), 's1 no recibe el mensaje de s2');
    api.finish('s2');
    await waitUntil(() => !app.streams['s2'] && text(s2Pane()).includes('Run terminado sin cortes (s2)'), 'run de s2 termina en su panel');
    phase('independent_composers_ok');

    // 4. Redimensionar una división con teclado y conservar los paneles.
    const colGutter = root.querySelector('.cs-split[data-dir=column] > .cs-gutter') as HTMLElement;
    const colSplit = colGutter.parentElement!;
    const firstH = () => (colSplit.firstElementChild as HTMLElement).getBoundingClientRect().height;
    const before = firstH();
    colGutter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await waitUntil(() => colGutter.getAttribute('aria-valuenow') === '55' && firstH() > before, 'proporción 55');
    assert(panes().length === 3, 'redimensionar no cierra paneles');
    phase('resize_ok');

    // 5. Cerrar un panel con s1 no detiene el run ni pierde estado.
    const firstS1 = panes().find(p => p.dataset.session === 's1')!;
    (firstS1.querySelector('[data-close-pane]') as HTMLButtonElement).click();
    await waitUntil(() => panes().length === 2, 'panel cerrado');
    assert(root.querySelectorAll('.composer').length === 2, 'quedan 2 compositores tras cerrar el tercer panel');
    assert(app.streams['s1']?.text === 'Trabajando en el split (s1)', 'el run de s1 sigue abierto');
    assert(api.sends.length === 2, 'cerrar no reenvía');
    assert(!app.toasts.some(t => /Detenci/.test(t.title)), 'cerrar no pide detener');
    assert(paneSessions().join() === 's1,s2', 'quedan s1 y s2: ' + paneSessions());
    api.finish('s1');
    await waitUntil(() => !app.streams['s1'] && app.msgs['s1'].some(m => m.text === 'Run terminado sin cortes (s1)'), 'el run termina tras cerrar el panel');
    await waitUntil(() => text(panes().find(p => p.dataset.session === 's1') ?? null).includes('Run terminado sin cortes (s1)'), 'la vista restante muestra el final');
    phase('close_ok');

    // 6. Restaurar el layout persistido al recargar (estado nuevo, solo localStorage).
    const saved = JSON.parse(localStorage.getItem(SPLITS_KEY) || '{}');
    assert(saved.v === 1 && saved.projects?.fil, 'layout guardado por proyecto');
    dispose(); root.textContent = '';
    ({ api, app, dispose } = await mount());
    await waitUntil(() => panes().length === 2, 'layout restaurado tras recargar');
    // La app arranca en s1: el layout restaurado enfoca su panel sin duplicar ni perder el de s2.
    assert(paneSessions().join() === 's1,s2', 'paneles restaurados: ' + paneSessions());
    assert(root.querySelector('.cs-pane.active')?.getAttribute('data-session') === 's1', 'panel activo coherente con la sesión abierta');
    assert((root.querySelector('.cs-split > .cs-gutter') as HTMLElement).getAttribute('aria-valuenow') === '55', 'proporción restaurada');
    phase('restore_ok');

    // 7. UX-39: abrir herramienta nunca oculta el chat; sin «Ampliar» ni modo 'wide'.
    app.openTool('flow');
    await waitUntil(() => !!root.querySelector('.desk.pair'), 'herramienta abierta junto al chat');
    const slot = root.querySelector('.ws-slot') as HTMLElement;
    assert(!slot.classList.contains('gone') && slot.getBoundingClientRect().width > 200, 'el chat sigue visible');
    assert(![...root.querySelectorAll('button')].some(b => b.title === 'Ampliar' || b.title === 'Volver a la conversación'), 'sin botón Ampliar');
    assert(!root.querySelector('.desk.wide'), 'sin modo wide');
    app.setExpanded(true);
    await waitUntil(() => !app.expanded(), 'el estado antiguo expanded se normaliza');
    assert(root.querySelector('.desk.pair') && app.tool() === 'flow' && !slot.classList.contains('gone'), 'expanded antiguo abre en pair sin perder herramienta');
    assert(paneSessions().join() === 's1,s2', 'los paneles siguen intactos con la herramienta');
    phase('no_wide_ok');

    // 8. Divisor chat/herramienta: arrastrar redimensiona, persiste y conserva estado.
    const gutter = root.querySelector('.tool-gutter') as HTMLElement;
    assert(gutter && gutter.getAttribute('role') === 'separator', 'divisor presente');
    const left = slot.getBoundingClientRect().left;
    gutter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: slot.getBoundingClientRect().right, clientY: 300 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: left + 420, clientY: 300 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: left + 420, clientY: 300 }));
    await waitUntil(() => Math.abs(slot.getBoundingClientRect().width - 420) <= 2, 'chat a 420 px (es ' + slot.getBoundingClientRect().width + ', center ' + (root.querySelector('main.center') as HTMLElement).getBoundingClientRect().width + ', vw ' + innerWidth + ', left ' + left + ')');
    assert(localStorage.getItem(TOOL_SPLIT_KEY) === '420', 'ancho persistido: ' + localStorage.getItem(TOOL_SPLIT_KEY));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: left + 5000, clientY: 300 }));
    assert(Math.abs(slot.getBoundingClientRect().width - 420) <= 2, 'sin arrastre activo no cambia');
    gutter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: left + 420, clientY: 300 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: left + 5000, clientY: 300 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    const sheet = root.querySelector('.sheet-slot') as HTMLElement;
    await waitUntil(() => sheet.getBoundingClientRect().width >= 358, 'la herramienta conserva su mínimo (' + sheet.getBoundingClientRect().width + ')');
    assert(app.tool() === 'flow' && root.querySelector('.sheet-flow.shown'), 'la herramienta sigue abierta');
    assert(paneSessions().join() === 's1,s2' && app.sessionId() === 's1', 'conversación y paneles conservados');
    app.openTool(null);
    await waitUntil(() => !!root.querySelector('.desk.solo'), 'herramienta cerrada');
    assert(paneSessions().join() === 's1,s2', 'cerrar la herramienta conserva los paneles');
    phase('gutter_ok');

    dispose();

    // 9. Sin regresión en Windows: los controles de ventana se montan con la metadata de Tauri.
    const { WindowControls } = await import('/src/next3/ui/WindowChrome.tsx');
    const wbox = document.createElement('div'); document.body.append(wbox);
    const disposeW = render(() => <WindowControls />, wbox);
    assert(wbox.querySelectorAll('.wctl button').length === 3, 'WindowControls montado');
    await waitUntil(() => tauriCalls.includes('plugin:window|is_maximized'), 'consulta is_maximized');
    assert(wbox.querySelector('.wctl button[aria-label=Maximizar]'), 'is_maximized=false muestra Maximizar');
    disposeW(); wbox.remove();
    phase('window_controls_ok');

    await (window as any).__brainReport('PASS');
  } catch (e: any) {
    (window as any).__brainFail?.('assert', e?.stack || String(e));
  }
})();
`;

test('RF-08 + UX-39: splits multichat sobre sesiones canónicas y divisor chat/herramienta en Desk real',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Splits Workspace',
      reportTimeoutMs: 60_000,
      rootHtml: '<div id="root" style="position:fixed;inset:0"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
