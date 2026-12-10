// FE-07 / FE-09 / O-01: en modo real la UI no presenta éxito ni contenido ficticio sin respaldo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { credencialesVista, faseTarea } from '../src/next3/data/veracidad.ts';
import { aceptarTarea, reintentarTarea, motivoAceptar, motivoReintentar, type AccionesDeps } from '../src/next3/data/taskActions.ts';

const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('O-01: cargando, error y pendientes nunca se muestran como «Todas en el llavero»', () => {
  assert.equal(credencialesVista({ fase: 'cargando' }).clase, 'idle');
  assert.match(credencialesVista({ fase: 'cargando' }).detalle, /Comprobando/);
  const err = credencialesVista({ fase: 'error', mensaje: 'sin acceso' });
  assert.equal(err.clase, 'bad');
  assert.match(err.detalle, /sin acceso/);
  assert.doesNotMatch(err.detalle, /llavero/);
  assert.equal(credencialesVista({ fase: 'listo', pending: 2 }).clase, 'warn');
  const ok = credencialesVista({ fase: 'listo', pending: 0 });
  assert.equal(ok.clase, 'ok');
  assert.match(ok.detalle, /Todas en el llavero/);
});

test('O-01: RealSeguridad usa el estado explícito y ofrece reintento', () => {
  const s = src('src/next3/views/Conexiones.tsx');
  assert.match(s, /credencialesVista\(/);
  assert.doesNotMatch(s, /legacy\(\)\?\.pending\.length \?\? 0/);
});

test('FE-07: fases del núcleo con texto propio', () => {
  assert.equal(faseTarea('waiting_dependencies'), 'Espera a sus dependencias');
  assert.equal(faseTarea('paused_quota'), 'Pausada por cuota');
});

const tarea = (o: any = {}): any => ({
  id: 7, parentId: null, title: 'T', goal: 'g', criteria: 'c', priority: 'normal', risk: 'normal', status: 'verifying',
  verification: 'revisada', tests: 'passed', dependencies: [3], planId: null, prompt: null, agent: null, role: null,
  phase: 'verifying', createdAt: 1, updatedAt: 2, waitingFor: [], sessions: [{ id: 42 }], ...o,
});
function deps(over: Partial<AccionesDeps> = {}) {
  const log: string[] = [], calls: any[] = [], msgs: [string, string][] = [];
  const d: AccionesDeps = {
    save: async (p, i) => { calls.push(['save', p, i]); log.push('save'); return { ok: true, data: 7 }; },
    enqueue: async (p, s, t) => { calls.push(['enqueue', p, s, t]); log.push('enqueue'); return { ok: true, data: 99 }; },
    runs: async (p, t) => { calls.push(['runs', p, t]); return { ok: true, data: [{ id: 5, sessionId: 41, prompt: 'haz X' } as any, { id: 4, sessionId: 40, prompt: 'viejo' } as any] }; },
    refresh: async () => { log.push('refresh'); },
    notify: (m, k) => { log.push('notify:' + k); msgs.push([m, k]); },
    ...over,
  };
  return { d, log, calls, msgs };
}

test('FE-07 Aceptar: task_save una vez con status done y la tarea completa; toast tras confirmar y refrescar', async () => {
  const { d, log, calls, msgs } = deps();
  assert.equal(await aceptarTarea(d, '/p', tarea()), true);
  const saves = calls.filter(c => c[0] === 'save');
  assert.equal(saves.length, 1);
  assert.equal(saves[0][1], '/p');
  assert.deepEqual(saves[0][2], { id: 7, parentId: null, title: 'T', goal: 'g', criteria: 'c', priority: 'normal', risk: 'normal', status: 'done',
    verification: 'revisada', tests: 'passed', dependencies: [3], planId: null, prompt: null, agent: null, role: null });
  assert.deepEqual(log, ['save', 'refresh', 'notify:ok']);
  assert.equal(msgs[0]![1], 'ok');
});

test('FE-07 Aceptar: el rechazo del núcleo se muestra como error y no hay toast de éxito', async () => {
  const { d, log, msgs } = deps({ save: async () => ({ ok: false, error: { message: 'quedan subtareas por completar' } }) });
  assert.equal(await aceptarTarea(d, '/p', tarea()), false);
  assert.deepEqual(log, ['notify:error']);
  assert.match(msgs[0]![0], /quedan subtareas/);
});

test('FE-07 Aceptar: sin verificación, pruebas o en otra fase no llama al IPC', async () => {
  for (const o of [{ verification: ' ' }, { tests: null }, { tests: 'failed' }, { phase: 'running' }, { waitingFor: [3] }]) {
    assert.ok(motivoAceptar(tarea(o)), JSON.stringify(o));
    const { d, calls } = deps();
    assert.equal(await aceptarTarea(d, '/p', tarea(o)), false);
    assert.equal(calls.length, 0);
  }
  assert.equal(motivoAceptar(tarea({ tests: 'not_applicable' })), null);
});

test('FE-07 Reintentar: flow_enqueue una vez con la sesión y el prompt del último intento; toast tras confirmar', async () => {
  for (const phase of ['failed', 'interrupted', 'paused_quota']) {
    const { d, log, calls } = deps();
    assert.equal(await reintentarTarea(d, '/p', tarea({ phase })), true);
    assert.deepEqual(calls.filter(c => c[0] === 'enqueue'), [['enqueue', '/p', 41, 'haz X']]);
    assert.deepEqual(calls.filter(c => c[0] === 'runs'), [['runs', '/p', 7]]);
    assert.deepEqual(log, ['enqueue', 'refresh', 'notify:ok']);
  }
});

test('FE-07 Reintentar: error del núcleo como error; sin sesión, sin prompt o en otra fase no encola', async () => {
  const fail = deps({ enqueue: async () => ({ ok: false, error: { message: 'la tarea está bloqueada' } }) });
  assert.equal(await reintentarTarea(fail.d, '/p', tarea({ phase: 'failed' })), false);
  assert.deepEqual(fail.log, ['notify:error']);
  assert.match(fail.msgs[0]![0], /bloqueada/);
  const sinPrompt = deps({ runs: async () => ({ ok: true, data: [{ id: 1, sessionId: 41, prompt: null } as any] }) });
  assert.equal(await reintentarTarea(sinPrompt.d, '/p', tarea({ phase: 'failed' })), false);
  assert.equal(sinPrompt.calls.some(c => c[0] === 'enqueue'), false);
  const sinSesion = deps();
  assert.ok(motivoReintentar(tarea({ phase: 'failed', sessions: [] })));
  assert.equal(await reintentarTarea(sinSesion.d, '/p', tarea({ phase: 'failed', sessions: [] })), false);
  assert.equal(sinSesion.calls.length, 0);
  assert.ok(motivoReintentar(tarea({ phase: 'running' })));
  assert.equal(motivoReintentar(tarea({ phase: 'failed' })), null);
});

test('FE-07: Flow no emite toasts de éxito en modo real y la proyección no inventa resultado', () => {
  const f = src('src/next3/views/Flow.tsx');
  // el toast sólo sobrevive como demo del modo simulado: siempre dentro del fallback de `Show when={a.real}`
  for (const t of ['Reintentando', 'Revisión aceptada']) {
    assert.match(f, new RegExp(`<Show when=\\{(a\\.real\\} fallback=\\{|!a\\.real\\}>)<button[^>]*onClick=\\{\\(\\) => a\\.toast\\([^)]*title: '${t}`));
  }
  assert.match(f, /a\.api\.retryTask\?\.\(/);
  assert.match(f, /a\.api\.acceptTask\?\.\(/);
  const r = src('src/next3/data/real.ts');
  assert.doesNotMatch(r, /result: t\.criteria/);
});

test('FE-09: Studio real no monta el fixture Mock ni versiones inventadas', () => {
  const t = src('src/next3/views/Tools.tsx');
  assert.match(t, /a\.real \? <ScreenSinUrl/);
  assert.doesNotMatch(src('src/next3/data/real.ts'), /: \['r1'\]/);
});
