import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// RF-17 / RF-28 / CA-03 / RF-30 / UX-43: monta CloseGuard y WindowControls reales
// (src/next3/ui/WindowChrome.tsx) en Chromium headless sobre un IPC Tauri controlado.
// Sin imports estáticos en el harness: __TAURI_INTERNALS__ se instala antes de cargar módulos.
const HARNESS_TSX = `
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const state = {
  disk: {} as Record<string, string>,
  unsaved: [] as number[],
  closeConfirmed: 0,
  closeDeferred: null as Deferred<void> | null,
  maximized: false,
  deferIsMaximized: null as Deferred<boolean> | null,
  writeDeferFor: null as string | null,
  writeDeferred: null as Deferred<void> | null,
  failWindowCmd: null as string | null,
  windowCalls: [] as string[],
  callbacks: new Map<number, (event: unknown) => void>(),
  listeners: new Map<string, Set<number>>(),
};

let cbId = 0;
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener: (event: string, eventId: number) => {
    state.listeners.get(event)?.delete(eventId);
  },
};
(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  transformCallback: (fn: unknown) => {
    const id = ++cbId;
    if (typeof fn === 'function') state.callbacks.set(id, fn as (event: unknown) => void);
    return id;
  },
  invoke: async (cmd: string, args: any = {}) => {
    await Promise.resolve();
    switch (cmd) {
      case 'plugin:event|listen': {
        const set = state.listeners.get(args.event) ?? new Set<number>();
        set.add(args.handler);
        state.listeners.set(args.event, set);
        return args.handler;
      }
      case 'plugin:event|unlisten': {
        state.listeners.get(args.event)?.delete(args.eventId);
        return null;
      }
      case 'editor_unsaved':
        state.unsaved.push(args.count);
        return null;
      case 'close_confirmed':
        state.closeConfirmed++;
        if (state.closeDeferred) await state.closeDeferred.promise;
        return null;
      case 'write_text': {
        if (state.writeDeferFor === args.path) {
          state.writeDeferred = defer<void>();
          await state.writeDeferred.promise;
          state.writeDeferred = null;
          state.writeDeferFor = null;
        }
        const current = state.disk[args.path];
        if (args.previous != null && current !== args.previous && current !== args.content) {
          throw new Error('El archivo cambió en disco.');
        }
        state.disk[args.path] = args.content;
        return null;
      }
      case 'plugin:window|is_maximized': {
        state.windowCalls.push(cmd);
        if (state.deferIsMaximized) {
          const d = state.deferIsMaximized;
          state.deferIsMaximized = null;
          return await d.promise;
        }
        return state.maximized;
      }
      case 'plugin:window|minimize':
      case 'plugin:window|toggle_maximize':
      case 'plugin:window|close': {
        state.windowCalls.push(cmd);
        if (state.failWindowCmd === cmd) {
          throw new Error('fallo simulado de ventana');
        }
        return null;
      }
      default:
        throw new Error('comando IPC inesperado: ' + cmd);
    }
  },
};

function emitEvent(name: string, payload: unknown = null) {
  const ids = state.listeners.get(name);
  if (!ids) return;
  for (const id of [...ids]) {
    state.callbacks.get(id)?.({ event: name, id, payload });
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(15);
  }
  throw new Error('Timeout: ' + msg);
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

(async () => {
  try {
    reportPhase('entry_started');
    const [{ render }, { appState, appActions }, drafts, { CloseGuard, WindowControls }, { createApp }] = await Promise.all([
      import('solid-js/web'),
      import('/src/app/store.ts'),
      import('/src/drafts.ts'),
      import('/src/next3/ui/WindowChrome.tsx'),
      import('/src/next3/store.ts'),
    ]);
    reportPhase('modules_loaded');

    localStorage.removeItem(drafts.DRAFTS_KEY);
    drafts.resetPending();

    const guardRoot = document.getElementById('guard-root')!;
    const wctlRoot = document.getElementById('wctl-root')!;
    const disposeGuard = render(() => <CloseGuard />, guardRoot);

    const dialog = () => guardRoot.querySelector('.scrim.guard') as HTMLElement | null;
    const listedPaths = () => [...guardRoot.querySelectorAll('.guard-box li')].map(el => el.textContent?.trim() ?? '');
    const alertText = () => guardRoot.querySelector('.card-err[role="alert"]')?.textContent?.trim() ?? '';
    const btn = (label: string) => {
      const el = [...guardRoot.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
      assert(el, 'botón no encontrado: ' + label);
      return el as HTMLButtonElement;
    };

    // 1. Notificación de editor_unsaved al montar, marcar y limpiar archivos sucios.
    await waitUntil(() => state.unsaved.length >= 1 && state.unsaved[0] === 0, 'editor_unsaved inicial 0');
    await waitUntil(() => (state.listeners.get('close-guard')?.size ?? 0) > 0, 'listener close-guard registrado');

    // No abrir el diálogo vacío si no hay archivos pendientes.
    emitEvent('close-guard');
    await wait(40);
    assert(!dialog(), 'close-guard sin archivos pendientes no debe abrir diálogo vacío');

    let unoContent = 'uno-editado';
    let unoDisk = 'uno-base';
    let dosContent = 'dos-editado';
    let dosDisk = 'dos-base';
    state.disk['/p/uno.ts'] = 'uno-base';
    state.disk['/p/dos.ts'] = 'dos-externo'; // conflicto externo en archivo 2

    const unoEntry = {
      path: '/p/uno.ts',
      session: null,
      content: () => unoContent,
      disk: () => unoDisk,
      saved: (c: string) => { unoDisk = c; },
    };
    const dosEntry = {
      path: '/p/dos.ts',
      session: null,
      content: () => dosContent,
      disk: () => dosDisk,
      saved: (c: string) => { dosDisk = c; },
    };

    drafts.markDirty(unoEntry);
    drafts.markDirty(dosEntry);
    await waitUntil(() => state.unsaved.includes(1) && state.unsaved.includes(2), 'editor_unsaved notifica 1 y 2');
    drafts.markClean('/p/dos.ts');
    await waitUntil(() => state.unsaved.at(-1) === 1, 'editor_unsaved notifica bajada a 1');
    drafts.markDirty(dosEntry);
    await waitUntil(() => state.unsaved.at(-1) === 2, 'editor_unsaved vuelve a 2');
    reportPhase('unsaved_ok');

    // 2. Evento close-guard: abrir con 2 archivos sucios, Cancelar y Escape cierran sin confirmar cierre.
    emitEvent('close-guard');
    await waitUntil(() => !!dialog(), 'diálogo abierto con 2 archivos');
    assert(listedPaths().join(',') === '/p/uno.ts,/p/dos.ts', 'lista inicial incorrecta: ' + listedPaths().join(','));
    btn('Cancelar').click();
    await waitUntil(() => !dialog(), 'Cancelar cierra el diálogo');
    assert(state.closeConfirmed === 0, 'Cancelar no confirma cierre');

    emitEvent('close-guard');
    await waitUntil(() => !!dialog(), 'diálogo reabierto');
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitUntil(() => !dialog(), 'Escape cierra el diálogo');
    assert(state.closeConfirmed === 0, 'Escape no confirma cierre');
    reportPhase('cancel_escape_ok');

    // 3. Guardar y cerrar con fallo parcial (conflicto externo en archivo 2) + close-guard repetido en busy().
    drafts.keepDrafts(localStorage, [unoEntry, dosEntry], 100);
    emitEvent('close-guard');
    await waitUntil(() => !!dialog(), 'diálogo abierto para guardado parcial');
    state.writeDeferFor = '/p/uno.ts';
    btn('Guardar y cerrar').click();
    await waitUntil(() => !!state.writeDeferred && btn('Guardar y cerrar').disabled, 'guardado en curso (busy)');

    // Disparo repetido de close-guard y Escape mientras busy() está activo.
    emitEvent('close-guard');
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(30);
    assert(!!dialog() && btn('Guardar y cerrar').disabled, 'busy ignora Escape y close-guard repetido');

    // Liberar escritura de archivo 1 -> archivo 1 guarda, archivo 2 falla por conflicto externo.
    state.writeDeferred!.resolve();
    await waitUntil(() => !btn('Guardar y cerrar').disabled && alertText().length > 0, 'error de conflicto visible');
    assert(state.disk['/p/uno.ts'] === 'uno-editado', 'archivo 1 escrito en disco');
    assert(listedPaths().join(',') === '/p/dos.ts', 'la lista visible debe ocultar archivo 1 ya guardado; muestra: ' + listedPaths().join(','));
    assert(drafts.storedDraft(localStorage, '/p/uno.ts') === null, 'borrador de archivo 1 guardado se elimina');
    assert(drafts.storedDraft(localStorage, '/p/dos.ts')?.content === 'dos-editado', 'borrador de archivo 2 fallido sigue intacto');
    assert(alertText().includes('/p/dos.ts'), 'error explícito nombra archivo 2: ' + alertText());
    assert(state.closeConfirmed === 0, 'fallo parcial no confirma cierre');

    // Disparo repetido de close-guard con el diálogo ya abierto no borra el error visible.
    const errBefore = alertText();
    emitEvent('close-guard');
    await wait(30);
    assert(alertText() === errBefore, 'close-guard repetido no debe borrar el error visible');
    reportPhase('partial_conflict_ok');

    // 4. Archivo vuelve a quedar sucio durante la escritura asíncrona: no se borra su borrador ni se cierra.
    state.disk['/p/dos.ts'] = 'dos-base'; // resolvemos conflicto externo
    state.writeDeferFor = '/p/dos.ts';
    btn('Guardar y cerrar').click();
    await waitUntil(() => !!state.writeDeferred, 'escritura de archivo 2 en vuelo');
    dosContent = 'dos-editado-mas-tarde'; // nueva edición mientras se escribe 'dos-editado'
    state.writeDeferred!.resolve();
    await waitUntil(() => !btn('Guardar y cerrar').disabled, 'fin de escritura con nueva edición');
    assert(state.closeConfirmed === 0, 'no debe cerrar si el archivo volvió a quedar sucio en vuelo');
    assert(drafts.storedDraft(localStorage, '/p/dos.ts') !== null, 'no debe eliminar borrador de archivo que volvió a quedar sucio');
    assert(listedPaths().join(',') === '/p/dos.ts', 'archivo re-ensuciado sigue en la lista visible');
    reportPhase('redirty_in_flight_ok');

    // 5. Reintentar Guardar y cerrar sin nuevos cambios -> guarda archivo 2, limpia borrador y confirma cierre.
    btn('Guardar y cerrar').click();
    await waitUntil(() => state.closeConfirmed === 1, 'reintento exitoso confirma cierre');
    assert(state.disk['/p/dos.ts'] === 'dos-editado-mas-tarde', 'archivo 2 guardado con la última edición');
    assert(drafts.storedDraft(localStorage, '/p/dos.ts') === null, 'borrador de archivo 2 eliminado al quedar limpio');
    assert(drafts.pendingFiles().length === 0, 'sin archivos pendientes tras guardar todo');
    btn('Cancelar').click();
    await waitUntil(() => !dialog(), 'cierre manual de diálogo para siguiente caso');
    reportPhase('retry_save_ok');

    // 6. Conservar borrador: fallo de almacenamiento (QuotaExceededError) muestra error y NO cierra; al restaurar guarda en DRAFTS_KEY y cierra.
    const aEntry = { path: '/p/a.ts', session: null, content: () => 'a-borrador', disk: () => 'a-disco' };
    const bEntry = { path: '/p/b.ts', session: null, content: () => 'b-borrador', disk: () => 'b-disco' };
    drafts.markDirty(aEntry);
    drafts.markDirty(bEntry);
    emitEvent('close-guard');
    await waitUntil(() => !!dialog(), 'diálogo abierto para Conservar borrador');

    const origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function () {
      throw new DOMException('Cuota de almacenamiento excedida', 'QuotaExceededError');
    };
    try {
      btn('Conservar borrador').click();
      await waitUntil(() => !btn('Conservar borrador').disabled && alertText().length > 0, 'error QuotaExceededError visible');
      assert(state.closeConfirmed === 1, 'QuotaExceededError no debe confirmar cierre');
    } finally {
      Storage.prototype.setItem = origSetItem;
    }

    btn('Conservar borrador').click();
    await waitUntil(() => state.closeConfirmed === 2, 'Conservar borrador confirma cierre tras restaurar almacenamiento');
    const rawStored = localStorage.getItem(drafts.DRAFTS_KEY);
    assert(!!rawStored, 'DRAFTS_KEY guardado en localStorage');
    assert(drafts.storedDraft(localStorage, '/p/a.ts')?.content === 'a-borrador', 'borrador A guardado');
    assert(drafts.storedDraft(localStorage, '/p/b.ts')?.content === 'b-borrador', 'borrador B guardado');
    btn('Cancelar').click();
    await waitUntil(() => !dialog(), 'cierre de diálogo tras Conservar borrador');
    reportPhase('keep_drafts_ok');

    // 7. Descartar limpia borradores y confirma cierre.
    emitEvent('close-guard');
    await waitUntil(() => !!dialog(), 'diálogo abierto para Descartar');
    btn('Descartar').click();
    await waitUntil(() => state.closeConfirmed === 3, 'Descartar confirma cierre');
    assert(drafts.pendingFiles().length === 0, 'Descartar limpia pendientes');
    assert(localStorage.getItem(drafts.DRAFTS_KEY) === null, 'Descartar elimina DRAFTS_KEY de localStorage');
    disposeGuard();
    reportPhase('discard_ok');

    // 7b. Lienzo de Brain pendiente (FE-16): store real; el cierre antes de 700 ms lo guarda y no pregunta.
    const lienzo = { modo: 'ok' as 'ok' | 'falla' | 'cuelga' | 'puerta', puerta: null as Deferred<void> | null, guardados: [] as number[] };
    const app = createApp({
      activeProject: () => 'A',
      world: async () => ({ projects: [{ id: 'A' }], sessions: [], notes: [], canvas: { A: { cards: [{ id: 'c1', x: 0, y: 0, w: 260 }], groups: [], edges: [] } } }),
      messages: async () => [],
      subscribe: () => () => {},
      canvasLeido: () => new Map(),
      saveCanvas: async (_pid: string, cv: any) => {
        if (lienzo.modo === 'puerta') { lienzo.puerta = defer<void>(); await lienzo.puerta.promise; }
        if (lienzo.modo === 'cuelga') await new Promise(() => {});
        if (lienzo.modo === 'falla') return false;
        lienzo.guardados.push(cv.cards[0].x);
        return true;
      },
    } as any);
    const enviosPrevios = state.unsaved.length;
    await app.boot();
    const disposeLienzo = render(() => <CloseGuard lienzo={app.lienzoGuardia} />, guardRoot);
    await waitUntil(() => state.unsaved.at(-1) === 0 && (state.listeners.get('close-guard')?.size ?? 0) > 0, 'guardia montada sin pendientes');
    await wait(800);
    assert(state.unsaved.slice(enviosPrevios).every(n => n === 0), 'cargar sin editar no detiene el cierre: ' + state.unsaved.slice(enviosPrevios).join(','));
    const mover = (x: number) => app.setW('canvas', 'A', 'cards', 0, 'x', x);
    const delLienzo = () => appState.toasts.filter(t => t.message.includes('lienzo de Brain'));
    const avisos = () => delLienzo().length;
    const descartarAvisos = () => delLienzo().forEach(t => appActions.dismissToast(t.id));

    mover(11);
    await waitUntil(() => state.unsaved.at(-1) === 1, 'el lienzo pendiente detiene el cierre');
    const enviosAntes = state.unsaved.length;
    for (let x = 12; x < 40; x++) mover(x);
    await wait(20);
    assert(state.unsaved.length === enviosAntes, 'arrastrar no avisa al núcleo por movimiento');
    emitEvent('close-guard');
    await waitUntil(() => state.closeConfirmed === 4, 'cierra solo tras guardar el lienzo');
    assert(!dialog(), 'el lienzo no abre el diálogo de archivos');
    assert(lienzo.guardados.at(-1) === 39, 'guarda la última posición: ' + lienzo.guardados.join(','));
    assert(state.unsaved.at(-1) === 0, 'sin pendientes tras guardar');
    reportPhase('canvas_close_ok');
    await wait(3100); // la app simulada no llega a salir y el bloqueo de edición dura 3 s

    // Con archivos: primero se decide sobre ellos y el lienzo se vacía antes de salir.
    drafts.markDirty(aEntry);
    mover(50);
    await waitUntil(() => state.unsaved.at(-1) === 2, 'archivo y lienzo cuentan');
    emitEvent('close-guard');
    await waitUntil(() => !!dialog(), 'diálogo de archivos');
    btn('Descartar').click();
    await waitUntil(() => state.closeConfirmed === 5, 'cierra tras decidir y vaciar');
    assert(lienzo.guardados.at(-1) === 50, 'lienzo guardado junto a los archivos');
    await wait(3100);
    btn('Cancelar').click();

    // Edición durante la espera: x=11 en vuelo, x=22 antes de que termine. Se guardan las dos y después cierra.
    lienzo.modo = 'puerta';
    mover(11);
    await waitUntil(() => state.unsaved.at(-1) === 1, 'x=11 pendiente');
    emitEvent('close-guard');
    await waitUntil(() => !!lienzo.puerta, 'x=11 escribiéndose');
    mover(22);
    lienzo.modo = 'ok';
    lienzo.puerta!.resolve();
    await waitUntil(() => state.closeConfirmed === 6, 'cierra tras guardar la edición posterior');
    assert(lienzo.guardados.slice(-2).join(',') === '11,22', 'x=22 no se pierde: ' + lienzo.guardados.join(','));
    reportPhase('canvas_edit_during_close_ok');

    // Edición durante el IPC de cierre: ya no daría tiempo a guardarla, así que no se admite. Si el cierre falla, se vuelve a editar.
    await wait(3100);
    const tarjeta = document.createElement('div');
    guardRoot.append(tarjeta);
    let x = 30;
    tarjeta.addEventListener('pointermove', () => mover(++x));
    const arrastrar = () => tarjeta.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true }));
    arrastrar();
    await waitUntil(() => state.unsaved.at(-1) === 1, 'x=31 pendiente');
    const plazos = new Set<unknown>(), { setTimeout: poner, clearTimeout: quitar } = window;
    window.setTimeout = ((f: () => void, ms?: number) => { const id = poner(f, ms); if (ms === 3000) plazos.add(id); return id; }) as any;
    window.clearTimeout = (id => { plazos.delete(id); quitar(id); }) as typeof quitar;
    const cierre = state.closeDeferred = defer<void>();
    emitEvent('close-guard');
    await waitUntil(() => state.closeConfirmed === 7, 'cierre enviado al núcleo');
    arrastrar();
    assert(!app.lienzoGuardia.pendiente(), 'no se admite una edición mientras se confirma el cierre');
    assert(lienzo.guardados.at(-1) === 31, 'x=31 guardado antes de salir');
    state.closeDeferred = null;
    cierre.reject(new Error('cierre rechazado'));
    await wait(30);
    Object.assign(window, { setTimeout: poner, clearTimeout: quitar });
    const vivos = plazos.size;
    arrastrar();
    assert(app.lienzoGuardia.pendiente(), 'si el cierre falla se puede seguir editando');
    await app.lienzoGuardia.guardar();
    await wait(1000);
    // Si el núcleo no contesta, a los 3 s se puede seguir editando y volver a cerrar.
    state.closeDeferred = defer<void>();
    emitEvent('close-guard');
    await waitUntil(() => state.closeConfirmed === 8, 'cierre sin respuesta');
    await wait(2300); // ya venció el plazo del cierre rechazado, no el de este
    arrastrar();
    assert(!app.lienzoGuardia.pendiente(), 'el cierre anterior no libera la edición del segundo intento');
    assert(vivos === 0, 'un cierre rechazado no deja su plazo en marcha');
    await wait(900);
    arrastrar();
    assert(app.lienzoGuardia.pendiente(), 'sin respuesta, la edición se libera');
    state.closeDeferred = null;
    emitEvent('close-guard');
    await waitUntil(() => state.closeConfirmed === 9, 'sin respuesta, se puede volver a cerrar');
    assert(lienzo.guardados.at(-1) === x, 'la edición posterior se guarda antes de salir');
    await wait(3100);
    tarjeta.remove();
    reportPhase('canvas_edit_during_confirm_ok');

    // Fallo: avisa, no cierra y solo el siguiente cierre sale sin guardar.
    lienzo.modo = 'falla';
    mover(60);
    await waitUntil(() => state.unsaved.at(-1) === 1, 'pendiente antes del fallo');
    emitEvent('close-guard');
    await waitUntil(() => avisos() === 1, 'aviso del fallo al cerrar');
    assert(state.closeConfirmed === 9, 'un fallo no cierra en silencio');
    assert(state.unsaved.at(-1) === 1, 'lo que falló sigue pendiente');
    emitEvent('close-guard');
    await waitUntil(() => state.closeConfirmed === 10, 'el segundo cierre sale sin la revisión avisada');

    // Guardado colgado: aviso al agotar la espera. Una edición nueva anula el permiso de salir sin guardar.
    descartarAvisos();
    lienzo.modo = 'cuelga';
    mover(70);
    await waitUntil(() => state.unsaved.at(-1) === 1, 'pendiente antes de colgarse');
    emitEvent('close-guard');
    await waitUntil(() => avisos() === 1, 'aviso al agotar la espera', 5000);
    assert(state.closeConfirmed === 10, 'la espera agotada no cierra en silencio');
    descartarAvisos();
    mover(71);
    emitEvent('close-guard');
    await waitUntil(() => avisos() === 1, 'la edición nueva vuelve a avisar', 5000);
    assert(state.closeConfirmed === 10, 'el permiso no se hereda a otra revisión');
    emitEvent('close-guard');
    await waitUntil(() => state.closeConfirmed === 11, 'el segundo cierre no se retiene');
    disposeLienzo();
    await wait(3100);
    reportPhase('canvas_close_fail_ok');

    // 8. WindowControls: 3 botones, sincronización Maximizar <-> Restaurar en resize, error en toast sin crash y alive guard tras desmontaje.
    state.maximized = false;
    state.windowCalls = [];
    const disposeWctl = render(() => <WindowControls />, wctlRoot);
    const wButtons = () => [...wctlRoot.querySelectorAll('button')] as HTMLButtonElement[];
    await waitUntil(() => wButtons().length === 3, 'WindowControls monta 3 botones');
    assert(wButtons()[0].getAttribute('aria-label') === 'Minimizar', 'botón 1 Minimizar');
    assert(wButtons()[1].getAttribute('aria-label') === 'Maximizar', 'botón 2 Maximizar inicial');
    assert(wButtons()[2].getAttribute('aria-label') === 'Cerrar', 'botón 3 Cerrar');

    state.maximized = true;
    window.dispatchEvent(new Event('resize'));
    await waitUntil(() => wButtons()[1].getAttribute('aria-label') === 'Restaurar', 'resize sincroniza a Restaurar');

    state.maximized = false;
    window.dispatchEvent(new Event('resize'));
    await waitUntil(() => wButtons()[1].getAttribute('aria-label') === 'Maximizar', 'resize sincroniza de vuelta a Maximizar');

    // Fallo de acción de ventana -> toast de error sin excepción no capturada.
    const toastsBefore = appState.toasts.length;
    state.failWindowCmd = 'plugin:window|minimize';
    wButtons()[0].click();
    await waitUntil(() => appState.toasts.length > toastsBefore, 'toast de error emitido tras fallo de minimize');
    const lastToast = appState.toasts.at(-1)!;
    assert(lastToast.kind === 'error' && lastToast.message.includes('La ventana no respondió'), 'toast explícito de error: ' + JSON.stringify(lastToast));

    state.failWindowCmd = null;
    wButtons()[1].click();
    wButtons()[2].click();
    await waitUntil(
      () => state.windowCalls.includes('plugin:window|toggle_maximize') && state.windowCalls.includes('plugin:window|close'),
      'toggle_maximize y close invocados',
    );

    // Guard alive tras desmontaje: una promesa pendiente de is_maximized resuelta después de desmontar no falla.
    const pendingMax = defer<boolean>();
    state.deferIsMaximized = pendingMax;
    window.dispatchEvent(new Event('resize'));
    await wait(20);
    disposeWctl();
    pendingMax.resolve(true);
    await wait(40);
    reportPhase('window_controls_ok');

    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    reportPhase('cases_failed', err?.message || String(err));
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test('WindowChrome.tsx montado en Chromium real: CloseGuard (unsaved, cancelar/Escape, fallo parcial, re-ensuciado en vuelo, borradores, descartar) y WindowControls',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'CloseGuard & WindowControls Mount Harness',
      reportTimeoutMs: 60_000,
      rootHtml: '<div id="wctl-root"></div><div id="guard-root"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
