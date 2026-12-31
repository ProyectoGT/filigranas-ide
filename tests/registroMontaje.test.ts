import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// El escritorio entero sobre el núcleo simulado: lista, ficha, anotar, crear issue, margen para deshacer, fallo y proyecto sin repositorio.
const HARNESS_TSX = `
const espera = (ms: number) => new Promise(r => setTimeout(r, ms));
function assert(c: unknown, m: string): asserts c { if (!c) throw new Error(m); }
async function hasta(f: () => unknown, m: string, ms = 5000) { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return; await espera(20); } throw new Error('Timeout: ' + m); }
const informe = (x: string) => (window as any).__brainReport(x);
const tecla = (e: Element | Window, key: string, o = {}) => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o }));

(async () => {
  try {
    const [{ render }, { mockWindows }, { api }] = await Promise.all([import('solid-js/web'), import('@tauri-apps/api/mocks'), import('/src/ipc.ts'), import('/src/mock.ts')]);
    mockWindows('main');
    await api.setRoot('/Users/demo/repositorios');
    // Se apunta lo que saldría a GitHub y se puede hacer fallar una vez.
    const nucleo = (window as any).__TAURI_INTERNALS__, invocar = nucleo.invoke;
    const log: { cmd: string; args: any }[] = [];
    let falla = false;
    nucleo.invoke = async (cmd: string, args: any, o: any) => {
      if (cmd.startsWith('registro_')) log.push({ cmd, args });
      if (cmd === 'registro_issue_crear' && falla) { falla = false; throw 'GitHub no responde'; }
      return invocar(cmd, args, o);
    };
    const veces = (cmd: string) => log.filter(x => x.cmd === cmd).length;
    const [{ RealBackend }, { createApp }, { Desk }, { registroDe }] = await Promise.all([import('/src/next3/data/real.ts'), import('/src/next3/store.ts'), import('/src/next3/views/Desk.tsx'), import('/src/next3/data/registro.ts')]);
    document.documentElement.classList.add('calm');
    const app = createApp(new RealBackend());
    const [{ appActions }, { startEventHub }] = await Promise.all([import('/src/app/store.ts'), import('/src/app/events.ts')]);
    await startEventHub();
    await appActions.loadWorkspaceDetails((await appActions.loadWorkspaceBase())!);
    await app.boot();
    const root = document.getElementById('root')!;
    render(() => <Desk app={app} />, root);
    const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s);
    const menu = (n: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>('.menu-f button')].find(x => x.textContent!.trim() === n); assert(b, 'menú sin ' + n); b.click(); };
    const fila = (t: string) => [...root.querySelectorAll<HTMLElement>('.reg .rf')].find(x => x.querySelector('.n')?.textContent === t);
    const derecho = (t: string) => fila(t)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }));
    const anotar = async (tipo: string, t: string) => {
      q('.reg .anot [data-tipo=' + tipo + ']')!.click();
      const i = q<HTMLInputElement>('.reg .anot input')!; i.value = t; i.dispatchEvent(new Event('input', { bubbles: true }));
      q<HTMLFormElement>('.reg .anot')!.requestSubmit();
      await hasta(() => fila(t), 'anotado ' + t);
    };

    app.openTool('flow');
    await hasta(() => root.querySelectorAll('.reg .rf').length, 'Flow abre por la Lista');

    // Una idea no puede salir a GitHub hasta que se convierte en tarea.
    await anotar('idea', 'Plantillas');
    assert(!fila('Plantillas')!.querySelector('.nu2'), 'una idea no ofrece crear issue');
    fila('Plantillas')!.querySelector<HTMLElement>('.rt')!.click();
    await hasta(() => q('.fcx .tf'), 'ficha abierta');
    q('.fcx [data-tipo=tarea]')!.click();
    await hasta(() => fila('Plantillas')?.dataset.tipo === 'tarea', 'convertida en tarea');

    // Filtro por tipo.
    await anotar('bug', 'No suena');
    q('.fr [data-filtro=bug]')!.click();
    await hasta(() => !fila('Plantillas') && fila('No suena'), 'filtro de bugs');
    q('.fr .fr-t')!.click();

    // Nada sale sin ver antes el texto; cancelar no crea nada.
    fila('No suena')!.querySelector<HTMLElement>('.nu2')!.click();
    await hasta(() => q('[data-revision]'), 'texto de la issue a la vista');
    assert(q('[data-revision]')!.textContent!.includes('repositorio público') && q('.pb-t')!.textContent!.includes('No suena'), 'enseña repositorio y texto');
    assert(!veces('registro_issue_crear'), 'aún no se ha pedido crear');
    q('[data-revision] [aria-label=Cancelar]')!.click();
    await hasta(() => !q('[data-revision]'), 'revisión cerrada');
    assert(!veces('registro_issue_crear'), 'cancelar no crea');

    // Si falla se dice una vez, la entrada sigue ahí y el segundo intento crea una sola issue.
    falla = true;
    fila('No suena')!.querySelector<HTMLElement>('.nu2')!.click();
    await hasta(() => q('[data-revision]'), 'segunda revisión');
    q('[data-revision] [aria-label="Crear issue"]')!.click();
    await hasta(() => root.textContent!.includes('GitHub no responde'), 'se explica el fallo');
    assert(fila('No suena'), 'la entrada no se pierde');
    await hasta(() => fila('No suena')!.querySelector<HTMLButtonElement>('.nu2:not(:disabled)'), 'se puede reintentar');
    fila('No suena')!.querySelector<HTMLElement>('.nu2')!.click();
    await hasta(() => q('[data-revision]'), 'tercera revisión');
    q('[data-revision] [aria-label="Crear issue"]')!.click();
    await hasta(() => /^#\\d+$/.test(fila('No suena')?.querySelector('.nu')?.textContent ?? ''), 'número de issue en la fila');
    assert(veces('registro_issue_crear') === 2, 'un intento fallido y uno bueno');

    // Con el ajuste encendido hay margen para deshacer.
    await registroDe(app).ajustar({ issuesAuto: true });
    await anotar('tarea', 'Sale sola');
    await hasta(() => /Issue en \\d+ s/.test(document.body.textContent!), 'cuenta atrás');
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.trim() === 'Deshacer')!.click();
    await hasta(() => veces('registro_issue_cancelar') === 1 && !/Issue en \\d+ s/.test(document.body.textContent!), 'deshecho');
    await registroDe(app).ajustar({ issuesAuto: false });

    // Borrar se puede deshacer.
    derecho('Plantillas'); await hasta(() => document.querySelector('.menu-f'), 'menú'); menu('Borrar');
    await hasta(() => !fila('Plantillas'), 'borrada');
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.trim() === 'Deshacer')!.click();
    await hasta(() => fila('Plantillas'), 'recuperada');

    // Anotar desde cualquier sitio.
    tecla(window, 'N', { ctrlKey: true, shiftKey: true });
    await hasta(() => q('.anr input'), 'línea rápida');
    tecla(q('.anr input')!, 'Escape');
    await hasta(() => !q('.anr'), 'Escape la cierra');

    // Deshacer desde otro proyecto restaura la entrada y su issue en el proyecto de origen.
    const origen = app.projectId();
    const numero = fila('No suena')!.querySelector('.nu')!.textContent;
    const guardados = veces('registro_guardar');
    derecho('No suena'); await hasta(() => document.querySelector('.menu-f'), 'menú de entrada enlazada'); menu('Borrar');
    const deshacer = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.trim() === 'Deshacer');
    await hasta(() => !fila('No suena') && deshacer(), 'borrada con opción de deshacer');
    const kaza = app.w.projects.find(p => p.name === 'kaza')!;
    app.setProject(kaza.id);
    await hasta(() => app.projectId() === kaza.id, 'cambio de proyecto');
    if (app.tool() !== 'flow') app.openTool('flow');
    await hasta(() => q('.reg .anot') && !fila('No suena'), 'lista del otro proyecto');
    deshacer()!.click();
    await hasta(() => veces('registro_guardar') === guardados + 1 && veces('registro_issue_enlazar') === 1, 'restauración y enlace');
    assert(log.filter(x => x.cmd === 'registro_guardar').at(-1)?.args.project === origen, 'se guarda en el proyecto de origen');
    assert(log.find(x => x.cmd === 'registro_issue_enlazar')?.args.project === origen, 'se enlaza en el proyecto de origen');
    assert(app.projectId() === kaza.id && !fila('No suena'), 'el proyecto actual se conserva sin la entrada restaurada');
    await anotar('tarea', 'Solo aquí');
    await espera(100);
    assert(!q('.reg .nu2') && !q('.reg .nu'), 'sin repositorio no aparecen las issues');
    app.setProject(origen);
    if (app.tool() !== 'flow') app.openTool('flow');
    await hasta(() => fila('No suena')?.querySelector('.nu')?.textContent === numero, 'entrada y número de issue recuperados en el origen');
    await informe('PASS');
  } catch (e) { await informe('FAIL: ' + (e instanceof Error ? e.stack || e.message : String(e))); }
})();
`;

test('Registro del proyecto montado: lista, ficha, issue revisada, fallo, deshacer y proyecto sin repositorio', { skip: !hasChromium(), timeout: 60_000 }, async () => {
  const r = await runBrainMountHarness({ entrySource: HARNESS_TSX, title: 'Registro', reportTimeoutMs: 40_000, rootHtml: '<div id="root" style="width:1400px;height:800px;position:relative"></div>' });
  assert.equal(r.outcome, 'PASS', formatMountDiagnostics(r));
});
