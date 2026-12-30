import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasChromium, page, REPORT, runHarness } from './quickRun.harness.ts';
import { confirmar, esPropio, paraIniciar, propiedad, propiosEnMarcha, puerto, resumen, soltar } from '../src/next3/ui/quickRunCiclo.ts';

const svc = (id: string, state: 'stopped' | 'running' | 'exited' | 'failed', extra: Record<string, unknown> = {}) =>
  ({ id, name: id, command: 'cmd ' + id, port: null, state, pid: state === 'running' ? 1 : null, exitCode: null, logs: null, run: state === 'stopped' ? null : 'r-' + id, ...extra }) as any;
const out = (outcome: string, run: string | null = null) => ({ outcome, run, pid: null }) as any;

test('ciclo: solo se arranca lo parado y solo se controla la ejecución propia', () => {
  const lista = [svc('web', 'stopped'), svc('api', 'running'), svc('job', 'failed')];
  assert.deepEqual(paraIniciar(lista), ['web', 'job']);
  assert.deepEqual(propiosEnMarcha(lista, { web: 'r-web' }), []);
  assert.deepEqual(propiosEnMarcha([svc('web', 'running'), svc('api', 'running')], { web: 'r-web' }), ['web']);
  // Mismo serviceId, otra ejecución: ya no es propio.
  assert.deepEqual(propiosEnMarcha([svc('web', 'running', { run: 'otra' })], { web: 'r-web' }), []);
  assert.equal(esPropio(svc('web', 'running'), { web: 'r-web' }), true);
  assert.equal(esPropio(svc('web', 'running', { run: null }), { web: 'r-web' }), false);
  assert.deepEqual(propiedad({ web: 'r1' }, 'api', out('started', 'r2')), { web: 'r1', api: 'r2' });
  assert.deepEqual(propiedad({ web: 'r1' }, 'web', out('restarted', 'r3')), { web: 'r3' });
  assert.deepEqual(propiedad({}, 'web', out('already_running', 'ajeno')), {}, 'already_running no da propiedad');
  assert.deepEqual(propiedad({ web: 'r1', api: 'r2' }, 'web', out('stopped', 'r1')), { api: 'r2' });
  assert.deepEqual(propiedad({ web: 'r1' }, 'web', out('not_running')), {});
  assert.deepEqual(propiedad({ web: 'r1' }, 'web', out('removed')), {});
  assert.deepEqual(soltar({ web: 'r1', api: 'r2' }, 'web'), { api: 'r2' });
});

test('ciclo: estados diferenciados y confirmación por estado real', () => {
  const base = { propios: {} as Record<string, string>, fallos: 0, ocupado: false };
  assert.equal(resumen({ ...base, carga: 'cargando', servicios: [] }).estado, 'cargando');
  assert.equal(resumen({ ...base, carga: 'error', servicios: [svc('web', 'running')] }).estado, 'desconocido');
  assert.equal(resumen({ ...base, carga: 'ok', servicios: [] }).estado, 'vacio');
  const ajeno = resumen({ ...base, carga: 'ok', servicios: [svc('api', 'running')] });
  assert.equal(ajeno.estado, 'parado', 'un servicio ya activo no convierte Quick Run en «en marcha»');
  assert.equal(ajeno.ajenos, 1);
  assert.equal(resumen({ ...base, carga: 'ok', propios: { web: 'r-web' }, servicios: [svc('web', 'running')] }).estado, 'enMarcha');
  assert.equal(resumen({ ...base, carga: 'ok', propios: { web: 'viejo' }, servicios: [svc('web', 'running')] }).estado, 'parado', 'otra ejecución del mismo servicio es ajena');
  assert.equal(resumen({ ...base, carga: 'ok', propios: { web: 'r-web' }, fallos: 1, servicios: [svc('web', 'running'), svc('api', 'stopped')] }).estado, 'parcial');
  assert.equal(resumen({ ...base, carga: 'ok', propios: { web: 'r-web' }, servicios: [svc('web', 'failed')] }).estado, 'fallo');
  assert.equal(resumen({ ...base, ocupado: true, carga: 'ok', servicios: [] }).estado, 'ocupado');
  assert.equal(confirmar('start', svc('web', 'running')), 'ok');
  assert.equal(confirmar('start', svc('web', 'failed')), 'fallo');
  assert.equal(confirmar('start', undefined), 'desconocido');
  assert.equal(confirmar('stop', svc('web', 'running')), 'desconocido');
  assert.equal(confirmar('stop', svc('web', 'stopped')), 'ok');
  assert.equal(puerto(''), null);
  assert.equal(puerto('5173'), 5173);
  assert.equal(puerto('0'), undefined);
  assert.equal(puerto('70000'), undefined);
  assert.equal(puerto('3.5'), undefined);
});

// Monta el QuickRun.tsx real con appActions reales y el IPC de Tauri controlado: dos proyectos con web y API.
const HARNESS_TSX = `
type D<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
const defer = <T,>(): D<T> => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const mk = (id: string, port: number | null, state = 'stopped') => ({ id, name: id, command: 'pnpm dev:' + id, port, state, pid: state === 'running' ? 4242 : null, exitCode: null, logs: null as string | null, run: state === 'running' ? 'previo-' + id : null as string | null });
let runs = 0;
/** Ejecuciones a las que el runtime simulado envió una señal de parada. */
const killed: string[] = [];
const db: Record<string, any[]> = {
  A: [mk('a-web', 5173), mk('a-api', 8080, 'running')],
  B: [mk('b-web', 3000), mk('b-api', 4000)],
  C: [],
  D: [mk('d-web', 5174)],
};
const calls: { cmd: string; project: string; id?: string; action?: string; expectedRun?: string | null; form?: any }[] = [];
const ctl = { hold: null as D<void> | null, holdNext: false, holdSave: null as D<void> | null, failStart: new Set<string>(), failRestart: new Set<string>(), dieOnStart: new Set<string>(), failList: false, holdList: null as null | { project: string; gate: D<void>; all?: boolean }, before: null as null | ((a: any) => void), listCount: 0 };
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'services_list': {
        ctl.listCount++;
        if (ctl.failList) throw new Error('lectura caída');
        // La foto se toma al recibir la orden; holdList retrasa solo la respuesta.
        const foto = (db[args.project] ?? []).map(s => ({ ...s, logs: args.logsFor === s.id ? 'log de ' + args.project + '/' + s.id : null }));
        const h = ctl.holdList;
        if (h && h.project === args.project) { if (!h.all) ctl.holdList = null; await h.gate.promise; }
        return foto;
      }
      case 'service_action': {
        calls.push({ cmd, project: args.project, id: args.id, action: args.action, expectedRun: args.expectedRun ?? null });
        ctl.before?.(args);
        if (ctl.holdNext) { ctl.holdNext = false; ctl.hold = defer<void>(); }
        if (ctl.hold) await ctl.hold.promise;
        if (args.action === 'start' && ctl.failStart.has(args.id)) throw 'No se pudo iniciar ' + args.id;
        const s = (db[args.project] ?? []).find(x => x.id === args.id);
        if (!s) throw 'Servicio desconocido';
        if (args.action === 'restart' && ctl.failRestart.has(args.id)) throw 'No se pudo reiniciar ' + args.id;
        // Contrato de services.rs: comprobación de la ejecución esperada antes de cualquier señal.
        const alive = s.state === 'running';
        if (args.expectedRun && (args.action === 'stop' || args.action === 'restart') && (!alive || s.run !== args.expectedRun)) throw 'La ejecución cambió.';
        if (args.action === 'start' && alive) return { outcome: 'already_running', run: s.run, pid: s.pid };
        if (alive && (args.action === 'stop' || args.action === 'restart')) killed.push(s.run);
        if (args.action === 'stop') { const run = alive ? s.run : null; s.state = 'stopped'; s.pid = null; return { outcome: alive ? 'stopped' : 'not_running', run, pid: null }; }
        s.run = 'run-' + ++runs;
        s.state = ctl.dieOnStart.has(args.id) ? 'failed' : 'running'; s.exitCode = ctl.dieOnStart.has(args.id) ? 1 : null; s.pid = 5000 + calls.length;
        const pid = s.pid; if (s.state !== 'running') s.pid = null;
        return { outcome: alive ? 'restarted' : 'started', run: s.run, pid };
      }
      case 'services_detect':
        // RF-15: solo C (vacío) tiene propuestas; proponer no guarda ni ejecuta.
        return args.project === 'C' ? [{ name: 'dev', command: 'pnpm dev', port: 5173, source: 'package.json' }] : [];
      case 'service_save': {
        calls.push({ cmd, project: args.project, form: args.form });
        if (ctl.holdSave) await ctl.holdSave.promise;
        db[args.project].push({ ...mk('nuevo', args.form.port), name: args.form.name, command: args.form.command });
        return 'nuevo';
      }
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'session_list': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'inbox_list':
      case 'brain_search': case 'brain_inferences': case 'brain_memory_links': return [];
      default: return null;
    }
  },
};
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => boolean, m: string, t = 4000) { const t0 = Date.now(); while (Date.now() - t0 < t) { if (fn()) return; await wait(15); } throw new Error('Timeout: ' + m); }
const actions = (p?: string) => calls.filter(c => c.cmd === 'service_action' && (!p || c.project === p));
(async () => {
  const out = document.getElementById('test-result')!;
  try {
    const { render } = await import('solid-js/web');
    const { appActions, appState } = await import('/src/app/store.ts');
    const { QuickRun } = await import('/src/next3/ui/QuickRun.tsx');
    const root = document.getElementById('root')!;
    await appActions.selectProject('A');
    render(() => <QuickRun />, root);
    const qr = () => root.querySelector('.qr') as HTMLElement;
    const estado = () => qr()?.dataset.estado;
    const run = () => root.querySelector('.qr-run') as HTMLButtonElement;
    // Botón único: el detalle se abre con clic derecho (o desde la paleta) y el foco vuelve a él.
    const more = () => root.querySelector('.qr-run') as HTMLButtonElement;
    const detalle = () => more().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const pop = () => root.querySelector('.qr-pop');
    const btn = (scope: ParentNode, text: string) => [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
    const row = (id: string) => root.querySelector('li[data-servicio="' + id + '"]') as HTMLElement | null;

    // 1. A: la API ya estaba activa. Quick Run arranca solo lo parado; doble clic no duplica.
    await until(() => estado() === 'parado', 'A cargado y parado (la API activa es ajena)');
    ctl.holdNext = true;
    run().click(); run().click();
    await until(() => actions('A').length === 1, 'una orden de inicio en vuelo');
    ok(run().disabled && estado() === 'ocupado', 'en vuelo: botón deshabilitado y estado ocupado');
    run().click();
    await wait(40);
    ok(actions('A').length === 1, 'doble clic y clic en vuelo no duplican órdenes');
    ok(actions('A')[0].id === 'a-web' && actions('A')[0].action === 'start', 'solo arranca a-web, no la API preexistente');
    ctl.hold!.resolve(); ctl.hold = null;
    await until(() => estado() === 'enMarcha', 'efecto confirmado por estado real: en marcha');
    ok(run().getAttribute('aria-label')! === 'Detener el proyecto', 'la acción principal pasa a detener lo propio');

    // 2. Detalle: nombre, comando, puerto configurado sin afirmarlo, registro y origen.
    detalle();
    await until(() => !!pop(), 'detalle abierto');
    ok(row('a-web')!.textContent!.includes('iniciado aquí') && row('a-api')!.textContent!.includes('ya activo'), 'origen de cada servicio visible');
    ok(row('a-web')!.textContent!.includes('pnpm dev:a-web') && row('a-web')!.textContent!.includes('Puerto 5173 configurado · no comprobado'), 'comando y puerto configurado sin declararlo listo');
    ok(!btn(row('a-api')!, 'Detener'), 'sin control para detener un servicio ajeno');
    btn(row('a-web')!, 'Registro')!.click();
    await until(() => row('a-web')!.querySelector('.qr-log')?.textContent === 'log de A/a-web', 'registro del servicio y proyecto correctos');

    // 3. Cerrar el detalle no detiene procesos.
    (root.querySelector('.qr-pop [aria-label="Cerrar detalle"]') as HTMLButtonElement).click();
    await wait(40);
    ok(!pop() && actions('A').length === 1 && db.A[0].state === 'running', 'cerrar el detalle no detiene nada');

    // 4. A -> B -> A con una orden en vuelo: la respuesta tardía no toca la nueva visita ni otro proyecto.
    ctl.holdNext = true;
    detalle(); await until(() => !!pop(), 'detalle A');
    btn(pop()!, 'Reiniciar iniciados')!.click();
    await until(() => actions('A').length === 2 && !!ctl.hold, 'reinicio de A en vuelo');
    ok(actions('A')[1].id === 'a-web' && actions('A')[1].action === 'restart', 'reiniciar en lote solo toca lo propio');
    const tardia = ctl.hold!;
    ctl.dieOnStart.add('a-web');
    await appActions.selectProject('B');
    await until(() => appState.activeProject === 'B' && estado() === 'parado' && !pop(), 'visita a B limpia y parada');
    ok(!run().disabled, 'B no hereda la operación en vuelo de A');
    await appActions.selectProject('A');
    await until(() => appState.activeProject === 'A' && estado() === 'ocupado', 'A de nuevo: la operación real sigue en vuelo');
    ok(!pop(), 'la nueva visita empieza con el detalle cerrado');
    tardia.resolve(); ctl.hold = null;
    await until(() => estado() === 'fallo', 'la nueva visita relee el estado real (falló) en lugar de aplicar la respuesta tardía');
    ok(!root.querySelector('[data-fallo]'), 'el aviso de la respuesta tardía no aparece en otra visita');
    ok(actions('B').length === 0, 'B no recibió órdenes');

    // 5. B: fallo parcial con identidad y reintento.
    await appActions.selectProject('B');
    await until(() => estado() === 'parado', 'B parado');
    ctl.failStart.add('b-api');
    run().click();
    await until(() => estado() === 'parcial', 'fallo parcial: web en marcha, API no');
    ok(actions('B').length === 2 && actions('B').every(c => c.action === 'start'), 'el lote de B arranca web y API');
    const aviso = root.querySelector('[data-fallo="b-api"]')!;
    ok(aviso && aviso.textContent!.includes('No se pudo iniciar b-api'), 'el fallo conserva servicio y acción');
    ctl.failStart.delete('b-api');
    btn(aviso as HTMLElement, 'Reintentar')!.click();
    await until(() => estado() === 'enMarcha', 'reintento confirma y queda en marcha');
    ok(actions('B').at(-1)!.id === 'b-api' && actions('B').at(-1)!.action === 'start', 'el reintento usa la misma identidad');

    // 6. Detener en lote en B solo para lo iniciado aquí; A no se toca.
    const antesA = actions('A').length;
    run().click();
    await until(() => estado() === 'parado', 'B detenido');
    ok(actions('B').slice(-2).every(c => c.action === 'stop') && actions('A').length === antesA, 'parada solo en B');

    // 7. A: la API preexistente nunca recibió órdenes.
    ok(!actions().some(c => c.id === 'a-api'), 'servicio ajeno de A intacto en todo el recorrido');

    // 8. Proyecto sin servicios: explicación y alta mínima sin ejecutar nada.
    await appActions.selectProject('C');
    await until(() => estado() === 'vacio', 'C vacío');
    const n = actions().length;
    run().click();
    await until(() => !!root.querySelector('.qr-form'), 'formulario de alta mínima');
    const inputs = root.querySelectorAll('.qr-form input') as NodeListOf<HTMLInputElement>;
    // RF-15: la propuesta detectada rellena el formulario sin guardar ni ejecutar.
    await until(() => !!root.querySelector('.qr-form [data-sugerencias] button'), 'propuesta detectada en C');
    (root.querySelector('.qr-form [data-sugerencias] button') as HTMLButtonElement).click();
    await until(() => inputs[1].value === 'pnpm dev' && inputs[2].value === '5173', 'propuesta copiada al formulario');
    ok(!calls.some(c => c.cmd === 'service_save') && actions().length === n, 'usar la propuesta no guarda ni ejecuta');
    const type = (el: HTMLInputElement, v: string) => { el.value = v; el.dispatchEvent(new InputEvent('input', { bubbles: true })); };
    // Vaciar el formulario no vuelve a escribir la propuesta por su cuenta.
    for (const el of inputs) type(el, '');
    await wait(40);
    ok(inputs[1].value === '' && inputs[0].value === '', 'vaciar los campos se respeta');
    type(inputs[0], 'web'); type(inputs[1], 'pnpm dev'); type(inputs[2], '99999');
    btn(root, 'Guardar y arrancar')!.click();
    await until(() => !!root.querySelector('.qr-form [role=alert]'), 'puerto inválido rechazado');
    ok(!calls.some(c => c.cmd === 'service_save') && actions().length === n, 'con puerto inválido no se guarda ni ejecuta');
    type(inputs[2], '5173');
    const listGate = defer<void>();
    ctl.holdList = { project: 'C', gate: listGate, all: true };
    const guardar = btn(root, 'Guardar y arrancar')!;
    try {
      guardar.click();
      guardar.click();
      await until(() => actions('C').some(c => c.id === 'nuevo' && c.action === 'start'), 'arranca el ID guardado antes de releer la lista');
      ok(estado() === 'ocupado' && run().disabled, 'la operación conserva el bloqueo hasta reconciliar el arranque');
      ok(calls.filter(c => c.cmd === 'service_save').length === 1, 'el doble clic no crea otro servicio');
    } finally {
      ctl.holdList = null;
      listGate.resolve();
    }
    await until(() => estado() === 'enMarcha', 'servicio guardado y arrancado');
    const save = calls.find(c => c.cmd === 'service_save')!;
    ok(save.project === 'C' && save.form.command === 'pnpm dev' && save.form.port === 5173 && save.form.id === null, 'alta con los datos escritos en C');
    ok(actions().length === n + 1 && actions('C').at(-1)!.id === 'nuevo' && actions('C').at(-1)!.action === 'start', '«Guardar y arrancar» arranca una vez, y solo lo guardado');
    ok(!pop(), 'tras arrancar no queda el detalle abierto');

    // 9b. Las paradas en lote envían la ejecución propia esperada.
    ok(actions('B').filter(c => c.action === 'stop').every(c => !!c.expectedRun), 'stop en lote con expectedRun');
    ok(actions('A').filter(c => c.action === 'restart').every(c => !!c.expectedRun), 'restart en lote con expectedRun');

    // 9. Lectura fallida: estado desconocido, distinto de parado.
    detalle(); await until(() => !!pop(), 'detalle de C');
    ctl.failList = true;
    (root.querySelector('.qr-pop [aria-label="Actualizar estado"]') as HTMLButtonElement).click();
    await until(() => estado() === 'desconocido', 'estado desconocido si no se puede leer');
    ctl.failList = false;

    // 10. Proyección canónica appState.localServices tras las acciones y frente a lecturas viejas.
    const canon = (id: string) => appState.localServices.find(s => s.id === id);
    await appActions.selectProject('B');
    await until(() => estado() === 'parado', 'B parado otra vez');
    run().click();
    await until(() => canon('b-web')?.state === 'running' && canon('b-api')?.state === 'running', 'Browser y Observar ven lo que inició Quick Run');
    run().click();
    await until(() => canon('b-web')?.state === 'stopped', 'y lo que detuvo');
    // A→B→A: una relectura de la primera visita a A no escribe en la segunda.
    await appActions.selectProject('A');
    await until(() => estado() !== 'cargando' && !!canon('a-web'), 'A cargado');
    const gate = defer<void>();
    ctl.holdList = { project: 'A', gate };
    const vieja = appActions.refreshLocalServices('A');
    await wait(20);
    await appActions.selectProject('B');
    await appActions.selectProject('A');
    db.A[1].name = 'api-renombrada';
    await appActions.refreshLocalServices('A');
    ok(canon('a-api')?.name === 'api-renombrada', 'lectura vigente aplicada');
    db.A[1].name = 'a-api';
    gate.resolve();
    ok((await vieja) === false && canon('a-api')?.name === 'api-renombrada', 'la lectura de otra carga no sobrescribe la proyección');
    // Una carga de proyecto más antigua que una relectura posterior tampoco la pisa.
    const gate2 = defer<void>();
    ctl.holdList = { project: 'A', gate: gate2 };
    const carga = appActions.selectProject('A');
    await wait(20);
    db.A[1].name = 'api-fresca';
    ok(await appActions.refreshLocalServices('A'), 'relectura posterior aplicada');
    gate2.resolve(); await carga;
    ok(canon('a-api')?.name === 'api-fresca', 'la carga más antigua no pisa la relectura más reciente');
    db.A[1].name = 'a-api';
    // Un refresco de un proyecto inactivo no invalida la carga vigente de otro.
    const gate3 = defer<void>();
    ctl.holdList = { project: 'B', gate: gate3, all: true };
    const cargaB = appActions.selectProject('B');
    await wait(20);
    ok((await appActions.refreshLocalServices('A')) === false, 'el refresco de A, ya inactivo, se descarta');
    ctl.holdList = null; gate3.resolve(); await cargaB;
    ok(appState.activeProject === 'B' && !!canon('b-web') && !canon('a-web'), 'la carga de B sigue aplicándose tras el refresco de A');

    // 11. Auditoría RF-15 / CA-04: guardar en vuelo con cambio C→B→C reconcilia la visita vigente y appState.
    db.C = [];
    await appActions.selectProject('C');
    await until(() => estado() === 'vacio', 'C vacío para guardar en vuelo');
    run().click();
    await until(() => !!root.querySelector('.qr-form'), 'formulario C');
    const inputs2 = root.querySelectorAll('.qr-form input') as NodeListOf<HTMLInputElement>;
    type(inputs2[0], 'api-c'); type(inputs2[1], 'pnpm dev:c'); type(inputs2[2], '5180');
    ctl.holdSave = defer<void>();
    btn(root, 'Guardar y arrancar')!.click();
    await until(() => estado() === 'ocupado', 'guardado de C en vuelo');
    await appActions.selectProject('B');
    await until(() => appState.activeProject === 'B' && estado() === 'parado', 'visita intermedia a B');
    await appActions.selectProject('C');
    await until(() => appState.activeProject === 'C' && estado() === 'ocupado', 'de vuelta en C con guardado en vuelo');
    const saveGate = ctl.holdSave!; ctl.holdSave = null;
    saveGate.resolve();
    await until(() => estado() === 'parado' && !!canon('nuevo'), 'C reconciliado tras guardar en vuelo (QuickRun y proyección canónica)');

    out.textContent = 'PASS';
    await (window as any).__quickRunReport('PASS');
  } catch (e: any) {
    const m = 'FAIL: ' + (e?.stack || e?.message || String(e));
    out.textContent = m;
    await (window as any).__quickRunReport(m);
  }
})();
`;

async function harness(tsx: string, name: string) {
  const { report } = await runHarness({
    pages: { '/q.html': page('/q.tsx', '<div class="top"><div id="root" style="position:relative;width:600px;margin-left:400px"></div></div>') },
    modules: { '/q.tsx': tsx }, start: '/q.html',
  });
  return report;
}

// Regresiones de la revisión de #207: la propiedad es por ejecución confirmada (run), no por serviceId.
const HARNESS_REPRO = HARNESS_TSX.slice(0, HARNESS_TSX.indexOf('(async () => {')) + `
(async () => {
  const res: Record<string, string> = {};
  try {
    const { render } = await import('solid-js/web');
    const { appActions } = await import('/src/app/store.ts');
    const { QuickRun } = await import('/src/next3/ui/QuickRun.tsx');
    const root = document.getElementById('root')!;
    await appActions.selectProject('A');
    render(() => <QuickRun />, root);
    const estado = () => (root.querySelector('.qr') as HTMLElement)?.dataset.estado;
    const run = () => root.querySelector('.qr-run') as HTMLButtonElement;
    const pop = () => root.querySelector('.qr-pop');
    const abrir = async () => { if (!pop()) run().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await until(() => !!pop(), 'detalle'); };
    const actualizar = async () => { await abrir(); (root.querySelector('.qr-pop [aria-label="Actualizar estado"]') as HTMLButtonElement).click(); await wait(80); };
    const btn = (scope: ParentNode, text: string) => [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
    const row = (id: string) => root.querySelector('li[data-servicio="' + id + '"]') as HTMLElement | null;
    const escenario = async (k: string, fn: () => Promise<void>) => { try { await fn(); res[k] = 'PASS'; } catch (e: any) { res[k] = 'FAIL: ' + (e?.message ?? String(e)); } };

    await escenario('reinicioAjeno', async () => {
      await until(() => estado() === 'parado', 'A parado');
      run().click();
      await until(() => estado() === 'enMarcha', 'a-web iniciado por Quick Run');
      // Otra vista para y vuelve a arrancar a-web: misma id, otra ejecución.
      killed.push(db.A[0].run); db.A[0].pid = 9001; db.A[0].run = 'externo-a';
      await actualizar();
      const n = actions('A').length;
      const det = btn(pop()!, 'Detener iniciados');
      if (det && !det.disabled) det.click();
      await wait(80);
      ok(!actions('A').slice(n).some(c => c.id === 'a-web' && c.action === 'stop'), 'Detener iniciados mató la ejecución nueva de a-web que inició otro actor');
      ok(estado() !== 'enMarcha', 'Quick Run sigue considerando suya la ejecución nueva');
    });

    await escenario('inicioIdempotente', async () => {
      await appActions.selectProject('B');
      await until(() => estado() === 'parado', 'B parado');
      // Otro actor arranca b-web entre la lectura y la orden: Start responde igual (void).
      ctl.before = a => { if (a.action === 'start' && a.id === 'b-web') { const s = db.B[0]; s.state = 'running'; s.pid = 7777; s.run = 'externo-b'; } };
      run().click();
      await until(() => actions('B').length === 2 && estado() !== 'ocupado', 'lote de B');
      ctl.before = null;
      await abrir();
      ok(!row('b-web')!.textContent!.includes('iniciado aquí'), 'b-web arrancado por otro actor se marca como iniciado aquí');
      const n = actions('B').length;
      btn(pop()!, 'Detener iniciados')?.click();
      await wait(80);
      ok(!actions('B').slice(n).some(c => c.id === 'b-web'), 'Detener iniciados detiene b-web, que no inició Quick Run');
    });

    await escenario('reintentoSinPropiedad', async () => {
      await appActions.selectProject('D');
      await until(() => estado() === 'parado', 'D parado');
      run().click();
      await until(() => estado() === 'enMarcha', 'd-web iniciado');
      ctl.failRestart.add('d-web');
      await abrir();
      btn(pop()!, 'Reiniciar iniciados')!.click();
      await until(() => !!root.querySelector('[data-fallo="d-web"]'), 'fallo de reinicio con reintento');
      ctl.failRestart.delete('d-web');
      // Otro actor reinicia d-web antes del reintento.
      killed.push(db.D[0].run); db.D[0].pid = 9100; db.D[0].run = 'externo-d';
      btn(root.querySelector('[data-fallo="d-web"]')!, 'Reintentar')!.click();
      await until(() => estado() !== 'ocupado', 'reintento resuelto');
      await wait(40);
      ok(!killed.includes('externo-d') && db.D[0].run === 'externo-d' && db.D[0].pid === 9100, 'Reintentar reinicia una ejecución que ya no es de Quick Run');
      ok(actions('D').at(-1)!.expectedRun === 'run-' + runs, 'el reintento envía la ejecución que creía propia');
      ok(!root.querySelector('[data-fallo="d-web"]') && root.querySelector('.qr-note')?.textContent?.includes('Quick Run ya no la controla'), 'el reintento rechazado explica que la ejecución cambió');
      ok(estado() === 'parado', 'd-web ya no cuenta como propio');
    });
    await escenario('desmontajeEnVuelo', async () => {
      db.A[0].state = 'stopped'; db.A[0].pid = null; db.A[0].run = null;
      await appActions.selectProject('A');
      const mount = document.createElement('div');
      document.body.append(mount);
      const dispose = render(() => <QuickRun />, mount);
      await until(() => (mount.querySelector('.qr') as HTMLElement)?.dataset.estado === 'parado', 'instancia desmontable lista');
      ctl.holdNext = true;
      (mount.querySelector('.qr-run') as HTMLButtonElement).click();
      await until(() => !!ctl.hold, 'arranque en vuelo antes de desmontar');
      dispose();
      mount.remove();
      const antes = ctl.listCount;
      ctl.hold!.resolve(); ctl.hold = null;
      await wait(120);
      // Solo las 2 lecturas de reconciliación global (ejecutar + refreshLocalServices); nunca una 3ª de cargar() del componente ya desmontado.
      ok(ctl.listCount - antes === 2, 'componente desmontado disparó cargar() zombi (lecturas=' + (ctl.listCount - antes) + ')');
    });
  } catch (e: any) { res.harness = 'FAIL: ' + (e?.message ?? String(e)); }
  await (window as any).__quickRunReport(JSON.stringify(res));
})();
`;

test('revisión #207 y ciclo de vida: propiedad por ejecución y limpieza al desmontar', { skip: !hasChromium(), timeout: 45_000 }, async t => {
  const res = JSON.parse(await harness(HARNESS_REPRO, 'repro')) as Record<string, string>;
  assert.equal(res.harness, undefined, res.harness);
  for (const k of ['reinicioAjeno', 'inicioIdempotente', 'reintentoSinPropiedad', 'desmontajeEnVuelo'])
    await t.test(k, () => assert.equal(res[k], 'PASS', res[k]));
});

test('QuickRun.tsx montado en Chromium: lote, ajenos intactos, doble clic, fallo parcial, A→B→A y cierre del detalle',
  { skip: !hasChromium(), timeout: 45_000 }, async () => {
    const outcome = await harness(HARNESS_TSX, 'base');
    assert.equal(outcome, 'PASS', outcome);
  });

const HARNESS_ESCAPE = HARNESS_TSX.slice(0, HARNESS_TSX.indexOf('(async () => {')) + `
(async () => {
  const res: Record<string, string> = {};
  try {
    const { render } = await import('solid-js/web');
    const { appActions } = await import('/src/app/store.ts');
    const { QuickRun } = await import('/src/next3/ui/QuickRun.tsx');
    const root = document.getElementById('root')!;
    const outside = document.createElement('button');
    outside.id = 'outside-area';
    outside.textContent = 'Fuera';
    document.body.append(outside);

    await appActions.selectProject('A');
    render(() => <QuickRun />, root);
    const estado = () => (root.querySelector('.qr') as HTMLElement)?.dataset.estado;
    const run = () => root.querySelector('.qr-run') as HTMLButtonElement;
    // Botón único: el detalle se abre con clic derecho (o desde la paleta) y el foco vuelve a él.
    const more = () => root.querySelector('.qr-run') as HTMLButtonElement;
    const detalle = () => more().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const pop = () => root.querySelector('.qr-pop') as HTMLElement | null;
    const esc = (target: EventTarget, extra: KeyboardEventInit = {}) => {
      const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...extra });
      target.dispatchEvent(ev);
      return ev;
    };
    const escenario = async (k: string, fn: () => Promise<void>) => { try { await fn(); res[k] = 'PASS'; } catch (e: any) { res[k] = 'FAIL: ' + (e?.message ?? String(e)); } };

    let windowEsc = 0;
    const onWin = (e: KeyboardEvent) => { if (e.key === 'Escape') windowEsc++; };
    window.addEventListener('keydown', onWin);

    await escenario('escapeCierraYDevuelveFoco', async () => {
      await until(() => estado() === 'parado', 'A cargado y parado');
      run().click();
      await until(() => estado() === 'enMarcha', 'a-web iniciado por Quick Run');
      const accionesAntes = actions('A').length;

      // Abrir detalle y pulsar Escape con el foco dentro del panel.
      detalle();
      await until(() => !!pop(), 'detalle abierto');
      const refreshBtn = pop()!.querySelector('[aria-label="Actualizar estado"]') as HTMLButtonElement;
      refreshBtn.focus();
      ok(document.activeElement === refreshBtn, 'foco dentro del panel');
      windowEsc = 0;
      const ev1 = esc(refreshBtn);
      await wait(30);
      ok(!pop(), 'Escape cierra el detalle de Quick Run');
      ok(more().getAttribute('aria-expanded') === 'false', 'aria-expanded pasa a false');
      ok(document.activeElement === more(), 'Escape devuelve el foco al botón que abre el detalle');
      ok(ev1.defaultPrevented && windowEsc === 0, 'Escape no se propaga a otros atajos de ventana');
      ok(actions('A').length === accionesAntes && db.A[0].state === 'running', 'Escape no detiene servicios en marcha');

      // Abrir detalle y pulsar Escape con el foco en el propio botón que lo abre.
      more().focus();
      detalle();
      await until(() => !!pop(), 'detalle reabierto');
      windowEsc = 0;
      esc(more());
      await wait(30);
      ok(!pop() && document.activeElement === more() && windowEsc === 0, 'Escape desde el botón disparador cierra solo Quick Run');

      // Campos editables: cerrar con Escape conserva lo escrito y no intercepta IME.
      await appActions.selectProject('C');
      await until(() => estado() === 'vacio', 'C vacío');
      detalle();
      await until(() => !!root.querySelector('.qr-form'), 'formulario visible en C');
      const inputs = root.querySelectorAll('.qr-form input') as NodeListOf<HTMLInputElement>;
      const type = (el: HTMLInputElement, v: string) => { el.value = v; el.dispatchEvent(new InputEvent('input', { bubbles: true })); };
      type(inputs[0], 'web-dev');
      type(inputs[1], 'pnpm dev');
      type(inputs[2], '5173');
      inputs[1].focus();
      esc(inputs[1], { isComposing: true });
      await wait(20);
      ok(!!pop(), 'Escape durante composición IME no cierra el panel');
      esc(inputs[1]);
      await wait(30);
      ok(!pop() && document.activeElement === more(), 'Escape desde un campo editable cierra y devuelve el foco');
      detalle();
      await until(() => !!root.querySelector('.qr-form'), 'formulario reabierto');
      const inputs2 = root.querySelectorAll('.qr-form input') as NodeListOf<HTMLInputElement>;
      ok(inputs2[0].value === 'web-dev' && inputs2[1].value === 'pnpm dev' && inputs2[2].value === '5173', 'lo escrito en el formulario se conserva al reabrir');
      esc(more());
      await until(() => !pop(), 'detalle cerrado tras comprobar formulario');
    });

    await escenario('clicFueraNoCierra', async () => {
      await appActions.selectProject('A');
      await until(() => estado() === 'enMarcha' || estado() === 'parado', 'A listo');
      if (!pop()) detalle();
      await until(() => !!pop(), 'detalle abierto para clic fuera');
      outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      outside.click();
      await wait(40);
      ok(!!pop() && more().getAttribute('aria-expanded') === 'true', 'el clic fuera no cierra el detalle de Quick Run');
      (root.querySelector('.qr-pop [aria-label="Cerrar detalle"]') as HTMLButtonElement).click();
      await until(() => !pop(), 'cerrado por su botón');
    });

    await escenario('escapeNoInterceptaOtrosContextos', async () => {
      // 1. Panel cerrado: Escape llega a la ventana sin interceptarse.
      if (pop()) {
        (root.querySelector('.qr-pop [aria-label="Cerrar detalle"]') as HTMLButtonElement).click();
        await until(() => !pop(), 'panel cerrado antes de empezar');
      }
      ok(!pop(), 'panel cerrado inicialmente');
      windowEsc = 0;
      const evClosed = esc(document.body);
      ok(!evClosed.defaultPrevented && windowEsc === 1, 'con panel cerrado Escape no se intercepta');

      // Abrir detalle para los casos con foco en otros contextos.
      detalle();
      await until(() => !!pop(), 'detalle abierto');

      // 2. Terminal (.xterm)
      const term = document.createElement('div');
      term.className = 'xterm';
      const termIn = document.createElement('textarea');
      term.append(termIn);
      document.body.append(term);
      termIn.focus();
      let termGot = 0;
      termIn.addEventListener('keydown', e => { if (e.key === 'Escape') termGot++; });
      const evTerm = esc(termIn);
      await wait(20);
      ok(!!pop() && termGot === 1 && !evTerm.defaultPrevented, 'en terminal (.xterm) Escape no cierra Quick Run');
      term.remove();

      // 3. Editor (.monaco-editor)
      const ed = document.createElement('div');
      ed.className = 'monaco-editor';
      const edIn = document.createElement('textarea');
      ed.append(edIn);
      document.body.append(ed);
      edIn.focus();
      let edGot = 0;
      edIn.addEventListener('keydown', e => { if (e.key === 'Escape') edGot++; });
      const evEd = esc(edIn);
      await wait(20);
      ok(!!pop() && edGot === 1 && !evEd.defaultPrevented, 'en editor (.monaco-editor) Escape no cierra Quick Run');
      ed.remove();

      // 4. Diálogo modal por encima (p. ej. Paleta o CloseGuard)
      const modal = document.createElement('div');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      const modalBtn = document.createElement('button');
      modalBtn.textContent = 'Modal';
      modal.append(modalBtn);
      document.body.append(modal);
      modalBtn.focus();
      let modalGot = 0;
      modal.addEventListener('keydown', e => { if (e.key === 'Escape') modalGot++; });
      const evModal = esc(modalBtn);
      await wait(20);
      ok(!!pop() && modalGot === 1 && !evModal.defaultPrevented, 'con diálogo modal por encima Escape no cierra Quick Run');
      modal.remove();

      // 5. Otro diálogo no modal (p. ej. SessionBar o diálogo de herramienta)
      const otherDlg = document.createElement('div');
      otherDlg.setAttribute('role', 'dialog');
      const otherBtn = document.createElement('button');
      otherBtn.textContent = 'Otro';
      otherDlg.append(otherBtn);
      document.body.append(otherDlg);
      otherBtn.focus();
      const evOther = esc(otherBtn);
      await wait(20);
      ok(!!pop() && !evOther.defaultPrevented, 'con foco en otro role="dialog" Escape no cierra Quick Run');
      otherDlg.remove();

      // 6. Campo editable externo (p. ej. buscador o edición de la cola del compositor)
      const extIn = document.createElement('input');
      document.body.append(extIn);
      extIn.focus();
      const evExt = esc(extIn);
      await wait(20);
      ok(!!pop() && !evExt.defaultPrevented, 'con foco en un campo editable externo Escape no cierra Quick Run');
      extIn.remove();

      const fakeComp = document.createElement('div');
      fakeComp.className = 'composer';
      const qList = document.createElement('ol');
      qList.className = 'queue';
      const qEdit = document.createElement('input');
      qEdit.className = 'q-t';
      qList.append(qEdit);
      fakeComp.append(qList);
      document.body.append(fakeComp);
      qEdit.focus();
      const evQueue = esc(qEdit);
      await wait(20);
      ok(!!pop() && !evQueue.defaultPrevented, 'editando un mensaje en cola (.composer .queue input.q-t) Escape no cierra Quick Run');
      fakeComp.remove();

      // Cierre final limpio
      (root.querySelector('.qr-pop [aria-label="Cerrar detalle"]') as HTMLButtonElement).click();
      await until(() => !pop(), 'panel cerrado al terminar');
    });

    window.removeEventListener('keydown', onWin);
    outside.remove();
  } catch (e: any) { res.harness = 'FAIL: ' + (e?.message ?? String(e)); }
  await (window as any).__quickRunReport(JSON.stringify(res));
})();
`;

test('QuickRun.tsx (#367): Escape cierra y devuelve el foco, clic fuera no cierra y no intercepta otros contextos', { skip: !hasChromium(), timeout: 45_000 }, async t => {
  const res = JSON.parse(await harness(HARNESS_ESCAPE, 'escape')) as Record<string, string>;
  assert.equal(res.harness, undefined, res.harness);
  for (const k of ['escapeCierraYDevuelveFoco', 'clicFueraNoCierra', 'escapeNoInterceptaOtrosContextos'])
    await t.test(k, () => assert.equal(res[k], 'PASS', res[k]));
});

const DESK_COMPOSER_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8" /><link rel="icon" href="data:," /></head>
<body><iframe id="app" width="1280" height="800" style="border:0"></iframe><script type="module">
const report = async body => {
  const text = String(body ?? '');
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch('${REPORT}', { method: 'POST', body: text, keepalive: true });
      if (res.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, attempt * 60));
  }
  try { return !!navigator.sendBeacon?.('${REPORT}', text); } catch { return false; }
};
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, m, t = 35000) {
  const t0 = Date.now();
  while (Date.now() - t0 < t) {
    try { if (await fn()) return; } catch {}
    await wait(30);
  }
  throw new Error('Timeout (' + t + 'ms): ' + m);
}
const ok = (c, m) => { if (!c) throw new Error(m); };
const run = async () => {
  try {
    const f = document.getElementById('app');
    f.src = '/index.html?caso=qr-escape-compositor';
    await until(() => !!f.contentDocument?.querySelector('header.top .qr') && !!f.contentDocument?.querySelector('section.ws .composer .flowtext'), 'Desk con Quick Run y compositor montados');
    const win = f.contentWindow;
    const doc = f.contentDocument;

    // Abrir una herramienta detrás (Flow) para comprobar que Escape desde el compositor cierra Quick Run y NO la herramienta.
    doc.querySelector('header.top [aria-label="Herramientas"]').click();
    await until(() => !!doc.querySelector('.desk.pair') && !!doc.querySelector('.sheet.shown'), 'herramienta abierta en Desk', 15000);

    const more = () => doc.querySelector('.qr-run');
    const detalle = () => more().dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const pop = () => doc.querySelector('.qr-pop');
    const editor = () => doc.querySelector('section.ws .composer .flowtext .ce') || doc.querySelector('section.ws .composer .flowtext textarea');
    const leerTexto = () => {
      const ta = doc.querySelector('section.ws .composer .flowtext textarea');
      const ce = doc.querySelector('section.ws .composer .flowtext .ce');
      return (ta && ta.value) || (ce && ce.textContent) || '';
    };
    const escribir = (texto) => {
      const ce = doc.querySelector('section.ws .composer .flowtext .ce');
      const ta = doc.querySelector('section.ws .composer .flowtext textarea');
      if (ce) {
        ce.focus();
        ce.textContent = texto;
        ce.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (ta) {
        ta.focus();
        ta.value = texto;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
    };
    const esc = (target, extra = {}) => {
      const ev = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...extra });
      target.dispatchEvent(ev);
      return ev;
    };

    // 1. Abrir Quick Run, escribir en el compositor y pulsar Escape: cierra solo Quick Run, devuelve foco a .qr-run, conserva texto y la herramienta sigue abierta.
    detalle();
    await until(() => !!pop(), 'detalle abierto', 5000);
    escribir('borrador en compositor');
    await wait(60);
    ok(!!pop(), 'escribir en el compositor no cierra el detalle');
    const target1 = editor();
    target1.focus();
    esc(target1);
    await wait(60);
    ok(!pop(), 'Escape desde el compositor cierra el detalle de Quick Run');
    ok(doc.activeElement === more(), 'Escape desde el compositor devuelve el foco a .qr-run');
    ok(!!doc.querySelector('.desk.pair') && !!doc.querySelector('.sheet.shown'), 'la herramienta abierta detrás sigue abierta');
    ok(leerTexto().includes('borrador en compositor'), 'el texto del compositor no se pierde');

    // 2. Composición IME en el compositor: Escape no cierra Quick Run.
    detalle();
    await until(() => !!pop(), 'detalle reabierto para IME', 5000);
    const target2 = editor();
    target2.focus();
    esc(target2, { isComposing: true });
    await wait(40);
    ok(!!pop() && !!doc.querySelector('.desk.pair'), 'Escape con isComposing en el compositor no cierra Quick Run ni la herramienta');

    // 3. Sugerencias abiertas en el compositor (/): Escape cierra las sugerencias y deja Quick Run y la herramienta abiertos.
    escribir('/');
    await until(() => !!doc.querySelector('section.ws .composer .suggest'), 'sugerencias abiertas en el compositor', 5000);
    const target3 = editor();
    target3.focus();
    esc(target3);
    await until(() => !doc.querySelector('section.ws .composer .suggest'), 'Escape cierra las sugerencias del compositor', 5000);
    await wait(40);
    ok(!!pop(), 'con sugerencias abiertas, Escape deja abierto Quick Run');
    ok(!!doc.querySelector('.desk.pair') && !!doc.querySelector('.sheet.shown'), 'la herramienta sigue abierta tras cerrar sugerencias');

    await report('PASS');
  } catch (e) {
    await report('FAIL: ' + (e?.stack || e?.message || String(e)));
  }
};
if (document.readyState === 'complete') setTimeout(run, 0);
else window.addEventListener('load', () => setTimeout(run, 0), { once: true });
</script></body></html>`;

test('Desk real (#367): Escape desde el compositor cierra Quick Run sin cerrar la herramienta y respeta IME y sugerencias',
  { skip: !hasChromium(), timeout: 60_000 }, async () => {
    const { report } = await runHarness({
      pages: { '/desk-composer.html': DESK_COMPOSER_HTML },
      modules: {},
      start: '/desk-composer.html',
      timeoutMs: 50_000,
    });
    assert.equal(report, 'PASS', report);
  });
