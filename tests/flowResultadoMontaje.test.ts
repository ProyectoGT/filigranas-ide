import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasChromium, page, runHarness } from './quickRun.harness.ts';
import { evidenciaCoordinacion, evidenciaIntentos, evidenciaRegistrada, resultadoDe } from '../src/next3/data/resultadoTarea.ts';

const run = (id: number, extra: object = {}) => ({ id, outcome: 'completed', provider: 'claude', model: 'opus', result: null, error: null, attempt: null, durationMs: null, coordinator: false, ...extra }) as any;

test('Flow: la evidencia sólo da por buenas las pruebas registradas como tales', () => {
  assert.deepEqual(evidenciaRegistrada({ tests: null, verification: ' ' }).map(e => [e.mark, e.state]), [['Sin registrar', 'idle'], ['Sin registrar', 'idle']]);
  assert.deepEqual(evidenciaRegistrada({ tests: 'failed', verification: 'cargo test' }).map(e => [e.mark, e.state]), [['Fallan', 'bad'], ['Registrada', 'idle']]);
  assert.equal(evidenciaRegistrada({ tests: 'passed', verification: '' })[0]!.state, 'ok');
  assert.equal(evidenciaRegistrada({ tests: 'not_applicable', verification: '' })[0]!.state, 'idle');
});

test('Flow: manda el último intento ejecutor, su error va antes que su texto y la coordinación va aparte', () => {
  assert.equal(resultadoDe([]), null);
  assert.deepEqual(resultadoDe([run(1, { result: 'viejo' }), run(2, { outcome: 'failed', result: 'a medias', error: 'se cortó' })]), { titulo: 'Falló', texto: 'se cortó', error: true });
  assert.match(resultadoDe([run(1)])!.texto, /no dejó un texto/);
  assert.deepEqual(evidenciaIntentos([run(1), run(2, { outcome: 'failed', durationMs: 125_000 })]).map(e => [e.label, e.mark, e.detail]), [['Intento 2', 'Falló', 'opus · 2 min'], ['Intento 1', 'Terminado', 'opus']]);

  // Un turno del coordinador más reciente nunca sustituye al resultado técnico del ejecutor.
  const mix = [
    run(1, { attempt: 1, result: 'parche aplicado y pruebas en verde', coordinator: false }),
    run(2, { attempt: 1, provider: 'codex', model: 'gpt-5', result: 'resumen del coordinador', coordinator: true }),
  ];
  assert.deepEqual(resultadoDe(mix), { titulo: 'Terminado', texto: 'parche aplicado y pruebas en verde', error: false });
  assert.deepEqual(evidenciaIntentos(mix).map(e => e.label), ['Intento 1']);
  assert.deepEqual(evidenciaCoordinacion(mix), [{ label: 'Coordinación 1', state: 'ok', mark: 'Terminado', detail: 'gpt-5', texto: 'resumen del coordinador' }]);

  // Si solo intervino el coordinador, no hay resultado ejecutor.
  assert.equal(resultadoDe([run(5, { result: 'solo coordinación', coordinator: true })]), null);
});

const ENTRY = `
const runsPend: Record<number, { ok: (v: any) => void; mal: (e: any) => void }[]> = {};
const tarea = (id: number, extra: any = {}) => ({ id, title: 'Tarea ' + id, goal: 'g', criteria: 'Criterio ' + id, priority: 'normal', risk: 'normal', status: 'done', phase: 'done', verification: 'cargo test', tests: 'passed', dependencies: [], waitingFor: [], sessions: [], parentId: null, planId: null, prompt: null, agent: null, role: null, createdAt: 1, updatedAt: 1, ...extra });
const run = (id: number, extra: any = {}) => ({ id, outcome: 'completed', provider: 'claude', model: 'opus', result: 'resultado ' + id, error: null, attempt: 1, durationMs: 5000, sessionId: null, prompt: null, retry: false, coordinator: false, memory: [], routing: null, ...extra });
let cb = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cb,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'task_runs': return new Promise((ok, mal) => (runsPend[args.task] ??= []).push({ ok, mal }));
      case 'task_flow': return { plans: [], runs: {}, tasks: [tarea(1), tarea(2, { phase: 'failed', status: 'blocked', tests: 'failed' }), tarea(3, { verification: '', tests: null })] };
      case 'containers_list': return { status: 'ok', message: null, engine: 'docker', composeFiles: [], compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'pr_list_repo': return { authenticated: true, error: null, pulls: [] };
      case 'session_list': case 'git_log': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'services_list':
      case 'inbox_list': case 'coolify_links_list': case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links':
      case 'session_history': case 'recent_sessions': case 'home_summary': case 'home_activity': case 'provider_health': return [];
      default: return null;
    }
  },
};
const ok = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until(fn: () => boolean, m: string, t = 8000) { const t0 = Date.now(); while (Date.now() - t0 < t) { if (fn()) return; await wait(15); } throw new Error('Timeout: ' + m); }
const report = (b: string) => (window as any).__quickRunReport(b);

(async () => {
  try {
    const [{ render }, { appActions, appState }, { RealBackend }, { createApp }, { Flow }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/data/real.ts'), import('/src/next3/store.ts'), import('/src/next3/views/Flow.tsx'),
    ]);
    document.documentElement.classList.add('calm');
    const app = createApp(new RealBackend());
    await app.boot();
    await appActions.selectProject('A');
    await until(() => app.projectId() === 'A' && app.w.tasks?.length === 3, 'tareas: ' + appState.tasks.length);
    app.setModes('flowView', 'flujo');
    const root = document.getElementById('root')!;
    render(() => <Flow app={app} />, root);
    app.setModes('task', 'T-1');
    const det = () => root.querySelector('[data-detail-kind="task"]')?.textContent ?? '';
    const responder = (t: number, v: any) => { for (const p of runsPend[t] ?? []) v instanceof Error ? p.mal(v) : p.ok(v); runsPend[t] = []; };
    await until(() => (runsPend[1]?.length ?? 0) > 0 && det().includes('Leyendo el resultado'), 'lectura de T-1');
    ok(!det().includes('no consultad'), 'ya no dice «no consultado»');

    // Cambiar de tarea descarta la respuesta tardía de la anterior.
    const tardia = runsPend[1]!; runsPend[1] = [];
    app.setModes('task', 'T-2');
    await until(() => (runsPend[2]?.length ?? 0) > 0, 'lectura de T-2');
    responder(2, [run(20, { outcome: 'failed', error: 'se cortó la red', result: null })]);
    await until(() => det().includes('se cortó la red') && det().includes('Fallan'), 'error y pruebas de T-2');
    for (const p of tardia) p.ok([run(10)]);
    await wait(60);
    ok(!det().includes('resultado 10'), 'el resultado de T-1 no aparece en T-2');

    app.setModes('task', 'T-1');
    await until(() => (runsPend[1]?.length ?? 0) > 0, 'relectura de T-1');
    responder(1, new Error('base ocupada'));
    await until(() => det().includes('No se pudo leer el resultado') && det().includes('base ocupada'), 'el fallo de lectura se dice');
    [...root.querySelectorAll('button')].find(b => b.textContent === 'Reintentar')!.click();
    await until(() => (runsPend[1]?.length ?? 0) > 0, 'reintento');
    responder(1, [
      run(10, { result: 'resultado técnico 10', coordinator: false }),
      run(11, { provider: 'codex', model: 'gpt-5', result: 'nota del coordinador 11', coordinator: true }),
    ]);
    await until(() => (root.querySelector('[data-task-result]')?.textContent ?? '').includes('resultado técnico 10'), 'resultado técnico de T-1');
    const resTxt = root.querySelector('[data-task-result]')?.textContent ?? '';
    ok(!resTxt.includes('nota del coordinador 11'), 'la coordinación no sustituye el resultado técnico');
    const coordTxt = root.querySelector('[data-task-coordination]')?.textContent ?? '';
    ok(coordTxt.includes('Coordinación 1') && coordTxt.includes('nota del coordinador 11'), 'turnos de coordinación visibles por separado');
    ok(det().includes('Intento 1') && det().includes('Pasan') && det().includes('cargo test') && det().includes('Criterio 1'), 'evidencia y criterio de T-1');

    app.setModes('task', 'T-3');
    await until(() => (runsPend[3]?.length ?? 0) > 0, 'lectura de T-3');
    responder(3, [run(30, { result: 'solo coordinación 30', coordinator: true })]);
    await until(() => det().includes('Ningún agente ha ejecutado') && (root.querySelector('[data-task-coordination]')?.textContent ?? '').includes('solo coordinación 30'), 'solo coordinación no inventa resultado ejecutor');
    await report('PASS');
  } catch (e: any) {
    await report('FAIL: ' + (e?.stack || e?.message || String(e)));
  }
})();
`;

test('Flow: el detalle carga resultado y evidencia de la tarea elegida, con errores y carreras',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const { report } = await runHarness({ pages: { '/t.html': page('/t.tsx') }, modules: { '/t.tsx': ENTRY }, start: '/t.html', timeoutMs: 60_000 });
    assert.equal(report, 'PASS', report);
  });
