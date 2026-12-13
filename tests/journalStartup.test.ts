import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { transformWithOxc } from 'vite';
import { streamJournal } from '../src/streamJournal.ts';

const source = readFileSync(new URL('../src/permissionJournal.ts', import.meta.url), 'utf8')
  .replace(/^import .*;$/gm, '')
  .replace(/^export /gm, '')
  .replaceAll("await import('@tauri-apps/api/event')", 'await loadEvents()');
const { code } = await transformWithOxc(source, 'permissionJournal.ts', { target: 'esnext' });
const create = new Function(
  'streamJournal',
  'loadEvents',
  `${code}; return { startPermissionJournal, startCoordinatorJournal, permissionJournal, coordinatorJournal };`,
);

function host() {
  const attempts = new Map<string, number>();
  const listeners = new Map<string, (event: unknown) => void>();
  let fail = new Set<string>();
  let release: Promise<void> = Promise.resolve();
  const listen = async (name: string, handler: (event: unknown) => void) => {
    attempts.set(name, (attempts.get(name) ?? 0) + 1);
    await release;
    if (fail.has(name)) throw new Error(`listen ${name} rechazado`);
    assert.equal(listeners.has(name), false, 'no hay listeners duplicados');
    listeners.set(name, handler);
    return () => { listeners.delete(name); };
  };
  const journals = create(streamJournal, async () => ({ listen }));
  return {
    ...journals,
    attempts,
    listeners,
    fail: (names: string[]) => { fail = new Set(names); },
    hold: () => {
      let done!: () => void;
      release = new Promise<void>((resolve) => { done = resolve; });
      return done;
    },
  };
}

for (const [name, method] of [['session', 'startPermissionJournal'], ['coordinator', 'startCoordinatorJournal']]) {
  test(`${name}: rechazar alta permite reintentar y recibir eventos`, async () => {
    const h = host();
    h.fail([name]);
    await assert.rejects(h[method](), /rechazado/);
    assert.equal(h.listeners.size, 0);
    h.fail([]);
    await h[method]();
    assert.equal(h.attempts.get(name), 2);
    assert.equal(h.listeners.has(name), true);
    if (name === 'session') {
      h.listeners.get(name)!({ payload: { id: 8, msg: { type: 'control_request', request_id: 'p' } } });
      assert.equal(h.permissionJournal.pending(8).length, 1);
    } else {
      h.listeners.get(name)!({ payload: { method: 'item/commandExecution/requestApproval', params: { threadId: 't' }, requestId: 7 } });
      assert.equal(h.coordinatorJournal.pending('t').length, 1);
    }
  });

  test(`${name}: llamadas concurrentes esperan la misma alta y la sana no se repite`, async () => {
    const h = host();
    const release = h.hold();
    let completed = 0;
    const first = h[method]();
    assert.equal(h[method](), first, 'se comparte la promesa del alta pendiente');
    const pending = [first.then(() => { completed++; }), h[method]().then(() => { completed++; })];
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(completed, 0, 'la segunda llamada tampoco confirma antes del alta');
    release();
    await Promise.all(pending);
    await h[method]();
    assert.equal(h.attempts.get(name), 1);
  });

  test(`${name}: fallo concurrente rechaza a todos y el reintento vuelve a compartirse`, async () => {
    const h = host();
    h.fail([name]);
    const release = h.hold();
    const first = h[method]();
    assert.equal(h[method](), first);
    const results = Promise.allSettled([first, h[method]()]);
    release();
    assert.deepEqual((await results).map((r) => r.status), ['rejected', 'rejected']);
    h.fail([]);
    const retry = h[method]();
    assert.equal(h[method](), retry);
    await retry;
    assert.equal(h.attempts.get(name), 2);
  });
}

test('session: el oyente único alimenta ambos diarios y el fin de turno no deja permisos fantasma', async () => {
  const h = host();
  await h.startPermissionJournal();
  const emit = (msg: unknown) => h.listeners.get('session')!({ payload: { id: 9, msg } });
  streamJournal.clear();
  emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'a' } } });
  emit({ type: 'control_request', request_id: 'q' });
  emit({ type: 'control_request', request_id: 'q' });
  assert.equal(h.permissionJournal.pending(9).length, 1, 'el mismo ID no se duplica');
  assert.equal(streamJournal.size(9), 1, 'el permiso no entra en el fragmento');
  emit({ type: 'result', subtype: 'success' });
  assert.deepEqual(h.permissionJournal.pending(9), []);
  assert.equal(streamJournal.size(9), 0);
  h.listeners.get('session')!({ payload: { id: 'x', msg: { type: 'control_request', request_id: 'z' } } });
  h.listeners.get('session')!({ payload: null });
  assert.equal(h.permissionJournal.pending(9).length, 0, 'cargas corruptas se descartan');
});

test('una alta fallida no repite ni invalida la otra que ya está sana', async () => {
  const h = host();
  h.fail(['session']);
  const results = await Promise.allSettled([h.startPermissionJournal(), h.startCoordinatorJournal()]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled']);
  h.fail([]);
  await Promise.all([h.startPermissionJournal(), h.startCoordinatorJournal()]);
  assert.equal(h.attempts.get('session'), 2);
  assert.equal(h.attempts.get('coordinator'), 1);
});

// Verifica el arranque real de diarios en el hub único `src/app/events.ts`.
const eventsSrc = readFileSync(new URL('../src/app/events.ts', import.meta.url), 'utf8');
const journalBlock = eventsSrc.slice(
  eventsSrc.indexOf('let journalStartup:'),
  eventsSrc.indexOf('function handleSessionEvent'),
).replace(/^export /gm, '');
const { code: journalCode } = await transformWithOxc(journalBlock, 'events.ts', { target: 'esnext' });

function eventsHost(h = host()) {
  const notices: string[] = [];
  const errors: unknown[][] = [];
  const timers: (() => void)[] = [];
  const args = {
    startPermissionJournal: h.startPermissionJournal,
    startCoordinatorJournal: h.startCoordinatorJournal,
    appActions: { pushToast: (s: string) => { notices.push(s); } },
    console: { error: (...a: unknown[]) => { errors.push(a); } },
    setTimeout: (cb: () => void, delay: number) => {
      assert.equal(delay, 500);
      timers.push(cb);
    },
  };
  const api = new Function(...Object.keys(args), `${journalCode}; return { iniciarDiarios };`)(...Object.values(args));
  return { ...h, ...api, notices, errors, timers };
}

async function settled() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

test('events: el único reintento automático recupera ambos canales y comparte promesa', async () => {
  const app = eventsHost();
  app.fail(['session', 'coordinator']);
  const first = app.iniciarDiarios();
  assert.equal(app.iniciarDiarios(), first);
  await settled();
  assert.match(app.notices[0], /sesiones, coordinador/);
  app.fail([]);
  app.timers.shift()!();
  await first;
  assert.equal(app.attempts.get('session'), 2);
  assert.equal(app.attempts.get('coordinator'), 2);
  assert.deepEqual(app.notices.slice(1), ['Seguimiento de sesiones recuperado']);
  assert.equal(app.timers.length, 0);
});
