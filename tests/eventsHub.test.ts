// #171 (apartado B): manejo explícito de fallos al suscribir eventos en `src/app/events.ts`.
// Verifica en Node (sin Chromium) el hub real con `@tauri-apps/api/event` controlado.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

function runHubScenario(scriptBody: string) {
  const bootstrap = `
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = process.cwd().replace(/[\\\\/]$/, '');

const focusListeners = new Set();
globalThis.window = {
  addEventListener: (type, fn) => { if (type === 'focus') focusListeners.add(fn); },
  removeEventListener: (type, fn) => { if (type === 'focus') focusListeners.delete(fn); },
};
globalThis.document = {
  hidden: false,
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.setInterval = () => 1;
globalThis.clearInterval = () => {};

const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
const pendingTimeouts = new Map();
let timerSeq = 1;
globalThis.setTimeout = (fn, ms, ...args) => {
  if (ms === 500) {
    return originalSetTimeout(() => fn(...args), 0);
  }
  if (ms === 5000) {
    const id = ++timerSeq;
    pendingTimeouts.set(id, () => fn(...args));
    return id;
  }
  return originalSetTimeout(fn, ms, ...args);
};
globalThis.clearTimeout = (id) => {
  if (pendingTimeouts.delete(id)) return;
  originalClearTimeout(id);
};

const errors = [];
console.error = (...args) => { errors.push(args); };

const mock = globalThis.__HUB_MOCK__ = {
  nativeRuntime: true,
  failChannels: new Set(),
  failJournalChannels: new Set(),
  failHubChannels: new Set(),
  deferredChannels: new Map(),
  failImport: false,
  onToast: null,
  toasts: [],
  calls: [],
  active: [],
  listenCounts: new Map(),
  unlistenCalls: [],
  focusListeners,
  errors,
  deferChannel(channel) {
    let resolveFn;
    let rejectFn;
    let capturedHandler = null;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });
    const ctrl = {
      promise,
      emit(ev = {}) {
        if (capturedHandler) capturedHandler(ev);
      },
      confirm() {
        const entry = { channel, source: 'hub', handler: capturedHandler, active: true, unlistenCount: 0 };
        mock.active.push(entry);
        resolveFn(() => {
          entry.unlistenCount++;
          entry.active = false;
          mock.unlistenCalls.push(channel);
        });
      },
      reject(err = new Error('fallo tardío en ' + channel)) {
        rejectFn(err);
      },
      setHandler(handler) {
        capturedHandler = handler;
      },
    };
    mock.deferredChannels.set(channel, ctrl);
    return ctrl;
  },
  listen(channel, handler, source = 'other') {
    const key = source + ':' + channel;
    mock.listenCounts.set(key, (mock.listenCounts.get(key) ?? 0) + 1);

    if (source === 'hub' && mock.deferredChannels.has(channel)) {
      const ctrl = mock.deferredChannels.get(channel);
      mock.deferredChannels.delete(channel);
      ctrl.setHandler(handler);
      return ctrl.promise;
    }
    return (async () => {
      const shouldFail =
        mock.failChannels.has(channel) ||
        (source === 'journal' && mock.failJournalChannels.has(channel)) ||
        (source === 'hub' && mock.failHubChannels.has(channel));
      if (shouldFail) {
        throw new Error('fallo simulado (' + source + ') en ' + channel);
      }
      const entry = { channel, source, handler, active: true, unlistenCount: 0 };
      mock.active.push(entry);
      return () => {
        entry.unlistenCount++;
        entry.active = false;
        mock.unlistenCalls.push(channel);
      };
    })();
  },
  activeByChannel(channel, source) {
    return mock.active.filter((e) => e.channel === channel && e.active && (!source || e.source === source));
  },
  fireFocus() {
    for (const fn of [...focusListeners]) fn();
  },
  async waitFor(pred, maxMs = 1000) {
    const start = Date.now();
    while (!pred()) {
      if (Date.now() - start > maxMs) throw new Error('waitFor expiró');
      await new Promise((r) => originalSetTimeout(r, 5));
    }
  },
  async flushTimeouts() {
    await mock.waitFor(() => pendingTimeouts.size > 0);
    for (const [id, fn] of [...pendingTimeouts]) {
      pendingTimeouts.delete(id);
      fn();
    }
  },
  async settle() {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => originalSetTimeout(r, 5));
    }
  },
};

const stubs = new Map([
  ['src/app/store.ts', \`
    const m = globalThis.__HUB_MOCK__;
    export const appState = {
      get nativeRuntime() { return m.nativeRuntime; },
      projects: [],
      activeProject: null,
      streamingBySession: {},
      turnsBySession: {},
    };
    export const appActions = {
      pushToast(message, kind = 'info') {
        m.toasts.push({ message, kind });
        if (m.onToast) m.onToast({ message, kind });
      },
      loadWorkspace() { m.calls.push('loadWorkspace'); return Promise.resolve(); },
      refreshTasks() { m.calls.push('refreshTasks'); return Promise.resolve(); },
      refreshSessions() { m.calls.push('refreshSessions'); return Promise.resolve(); },
      loadHome() { m.calls.push('loadHome'); return Promise.resolve(); },
      addPendingPermission() {},
      appendStreamDelta() {},
      appendReasoningDelta() {},
      finalizeAssistantMessage() {},
      appendTools() {},
      setToolResults() {},
      appendUserChunk() {},
      setTurns() {},
      appendTurn() {},
      finishStream() {},
      clearSessionPermissions() {},
    };
  \`],
  ['src/app/codexSessions.ts', \`
    export const handleCodexEvent = () => {};
  \`],
  ['src/app/control/controlStore.ts', \`
    const m = globalThis.__HUB_MOCK__;
    export const controlActions = {
      refreshAttention() { m.calls.push('refreshAttention'); return Promise.resolve(); },
    };
  \`],
]);

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@tauri-apps/api/event') {
      const source = ctx.parentURL?.includes('permissionJournal.ts')
        ? 'journal'
        : ctx.parentURL?.includes('events.ts')
          ? 'hub'
          : 'other';
      return {
        url: 'data:text/javascript,' + encodeURIComponent(\`
          const m = globalThis.__HUB_MOCK__;
          if (m.failImport) throw new Error('modulo event no disponible');
          export const listen = (channel, handler) => m.listen(channel, handler, \${JSON.stringify(source)});
        \`),
        shortCircuit: true,
      };
    }
    let url;
    if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
      url = new URL(spec, ctx.parentURL);
      const p = fileURLToPath(url);
      if (!existsSync(p)) {
        if (existsSync(p + '.ts')) url = new URL(url.href + '.ts');
        else if (existsSync(p + '.tsx')) url = new URL(url.href + '.tsx');
      }
    } else if (spec.startsWith('file:')) {
      url = new URL(spec);
    }
    if (url) {
      const p = fileURLToPath(url);
      const rel = relative(repo, p);
      const key = rel.startsWith('..') ? null : rel.split(sep).join('/');
      if (key && stubs.has(key)) {
        return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(key)), shortCircuit: true };
      }
      if (p.endsWith('.ts') || p.endsWith('.tsx')) {
        return { url: url.href, shortCircuit: true };
      }
    }
    return next(spec, ctx);
  },
});

const { startEventHub } = await import('./src/app/events.ts');
${scriptBody}
`;

  const res = spawnSync(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', '--input-type=module', '-e', bootstrap],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
  assert.equal(res.status, 0, `Subproceso falló:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
}

test('#171: fallo a mitad en modo real conserva las suscripciones sanas, avisa en español y limpia en dispose()', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failChannels = new Set(['workspace-changed']);

    const dispose = await startEventHub();

    assert.equal(mock.activeByChannel('session', 'journal').length, 1);
    assert.equal(mock.activeByChannel('session', 'hub').length, 1);
    assert.equal(mock.activeByChannel('coordinator', 'journal').length, 1);
    assert.equal(mock.activeByChannel('coordinator', 'hub').length, 1);
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 0);
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed', 'hub').length, 1);

    assert.equal(mock.errors.length, 1);
    assert.equal(mock.toasts.length, 1);
    assert.equal(mock.toasts[0].kind, 'warn');
    assert.match(mock.toasts[0].message, /espacio de trabajo/i);
    assert.match(mock.toasts[0].message, /reinicia/i);

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed'],
    );
    assert.equal(mock.focusListeners.size, 0);
  `);
});

test('#171: el mismo fallo a mitad en modo simulado no avisa ni bloquea y limpia en dispose()', () => {
  runHubScenario(`
    mock.nativeRuntime = false;
    mock.failChannels = new Set(['workspace-changed']);

    const dispose = await startEventHub();

    assert.equal(mock.toasts.length, 0);
    assert.equal(mock.errors.length, 0);
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1);

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed'],
    );
    assert.equal(mock.focusListeners.size, 0);
  `);
});

test('#171: caso sano registra los 5 canales y dispose() los libera exactamente una vez', () => {
  runHubScenario(`
    mock.nativeRuntime = true;

    const dispose = await startEventHub();

    assert.equal(mock.toasts.length, 0);
    assert.equal(mock.errors.length, 0);
    assert.equal(mock.unlistenCalls.length, 0);
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed', 'hub').length, 1);

    mock.activeByChannel('workspace-changed', 'hub')[0].handler({});
    mock.activeByChannel('tasks-changed', 'hub')[0].handler({});
    mock.activeByChannel('sessions-changed', 'hub')[0].handler({});
    assert.deepEqual(mock.calls, ['loadWorkspace', 'refreshTasks', 'refreshAttention', 'refreshSessions']);

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed', 'workspace-changed'],
    );
    assert.equal(mock.focusListeners.size, 0);

    dispose();
    assert.equal(mock.unlistenCalls.length, 5);
  `);
});

test('#171: dos arranques del hub sin dispose() previo no duplican oyentes ni un dispose antiguo limpia el nuevo', () => {
  runHubScenario(`
    mock.nativeRuntime = true;

    const dispose1 = await startEventHub();
    assert.equal(mock.focusListeners.size, 1);
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 1);

    const dispose2 = await startEventHub();
    assert.equal(mock.focusListeners.size, 1, 'solo queda un listener de focus activo');
    assert.equal(mock.activeByChannel('session', 'hub').length, 1);
    assert.equal(mock.activeByChannel('coordinator', 'hub').length, 1);
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed', 'hub').length, 1);
    assert.equal(mock.unlistenCalls.length, 5, 'los 5 oyentes del primer arranque se limpiaron');

    // Llamar al dispose antiguo no toca el segundo arranque.
    dispose1();
    assert.equal(mock.focusListeners.size, 1);
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 1);

    dispose2();
    assert.equal(mock.focusListeners.size, 0);
    assert.equal(mock.unlistenCalls.length, 10);
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 0);
  `);
});

test('#171 (B1): diario recuperado con hub aún caído no anuncia recuperación hasta que vuelve también el hub', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failJournalChannels = new Set(['session']);
    mock.failHubChannels = new Set(['session']);

    const dispose = await startEventHub();

    const hubToast = mock.toasts.find((t) => /Actualización en tiempo real no disponible/i.test(t.message));
    assert.ok(hubToast, 'el hub avisa del fallo en sesiones');
    assert.match(hubToast.message, /sesiones/i);
    assert.equal(mock.activeByChannel('session', 'journal').length, 0);
    assert.equal(mock.activeByChannel('session', 'hub').length, 0);

    // Se recupera el diario, pero el oyente del hub sigue fallando.
    mock.failJournalChannels = new Set();
    mock.toasts.length = 0;
    mock.fireFocus();
    await mock.settle();
    assert.equal(mock.activeByChannel('session', 'journal').length, 1, 'el diario se recuperó');
    assert.equal(mock.activeByChannel('session', 'hub').length, 0, 'el hub sigue sin oyente');
    assert.equal(
      mock.toasts.some((t) => /recuperad/i.test(t.message)),
      false,
      'no anuncia recuperación mientras falte el oyente del hub',
    );

    // Ahora se recupera también el hub y al enfocar solo se reintenta 'session' sin duplicar los demás.
    mock.failHubChannels = new Set();
    mock.toasts.length = 0;
    mock.fireFocus();
    await mock.settle();
    assert.equal(mock.activeByChannel('session', 'journal').length, 1);
    assert.equal(mock.activeByChannel('session', 'hub').length, 1);
    assert.equal(mock.activeByChannel('coordinator', 'hub').length, 1);
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed', 'hub').length, 1);
    assert.equal(mock.toasts.length, 1);
    assert.equal(mock.toasts[0].kind, 'ok');
    assert.match(mock.toasts[0].message, /recuperad/i);

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed', 'workspace-changed'],
    );
  `);
});

test('#171 (M4): fallo total de los 5 canales no bloquea y nombra todos los canales incluido sesiones y coordinador', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failChannels = new Set(['session', 'coordinator', 'workspace-changed', 'tasks-changed', 'sessions-changed']);

    const dispose = await startEventHub();

    const hubToast = mock.toasts.find((t) => /Actualización en tiempo real no disponible/i.test(t.message));
    assert.ok(hubToast);
    for (const label of ['sesiones', 'coordinador', 'espacio de trabajo', 'tareas', 'lista de sesiones']) {
      assert.match(hubToast.message, new RegExp(label, 'i'), 'el aviso incluye ' + label);
    }
    assert.equal(mock.active.length, 0);

    dispose();
    assert.equal(mock.focusListeners.size, 0);
  `);
});

test('#171 (M4): fallo de import() de @tauri-apps/api/event avisa en modo real y calla en modo simulado sin bloquear', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failImport = true;

    const dispose = await startEventHub();
    const hubToast = mock.toasts.find((t) => /Actualización en tiempo real no disponible/i.test(t.message));
    assert.ok(hubToast, 'en modo real avisa si falla import()');
    assert.match(hubToast.message, /sesiones/i);
    assert.match(hubToast.message, /espacio de trabajo/i);
    dispose();
  `);

  runHubScenario(`
    mock.nativeRuntime = false;
    mock.failImport = true;

    const dispose = await startEventHub();
    assert.equal(
      mock.toasts.some((t) => /Actualización en tiempo real/i.test(t.message)),
      false,
      'en modo simulado el hub no emite aviso si falla import()',
    );
    dispose();
  `);
});

test('#171: confirmación tardía sin foco se adopta, entrega eventos y actualiza el aviso a recuperado', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    const tasks = mock.deferChannel('tasks-changed');

    const startup = startEventHub();
    await mock.flushTimeouts();
    const dispose = await startup;

    assert.equal(mock.toasts.length, 1);
    assert.equal(mock.toasts[0].kind, 'warn');
    assert.match(mock.toasts[0].message, /tareas/i);
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 0);

    // Llega el acuse tardío sin ningún evento de foco.
    tasks.confirm();
    await mock.settle();

    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1, 'el alta tardía se adopta');
    assert.equal(mock.unlistenCalls.length, 0, 'no se desuscribe el alta tardía válida');
    assert.equal(mock.toasts.length, 2);
    assert.equal(mock.toasts[1].kind, 'ok');
    assert.match(mock.toasts[1].message, /recuperad/i);

    tasks.emit({});
    assert.deepEqual(mock.calls, ['refreshTasks', 'refreshAttention']);

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed', 'workspace-changed'],
    );
  `);
});

test('#171: foco antes de la confirmación tardía no duplica listen y entrega cada evento una sola vez', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failHubChannels = new Set(['workspace-changed']);
    const tasks = mock.deferChannel('tasks-changed');

    const startup = startEventHub();
    await mock.flushTimeouts();
    const dispose = await startup;

    assert.equal(mock.listenCounts.get('hub:tasks-changed'), 1);
    assert.equal(mock.toasts.length, 1);
    assert.match(mock.toasts[0].message, /espacio de trabajo/i);
    assert.match(mock.toasts[0].message, /tareas/i);

    // Foco antes de que confirme tasks-changed: solo reintenta workspace-changed (rechazado), no tasks-changed.
    mock.failHubChannels = new Set();
    mock.fireFocus();
    await mock.settle();
    assert.equal(mock.listenCounts.get('hub:tasks-changed'), 1, 'no se lanza una segunda petición para tasks-changed');
    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 1, 'workspace-changed sí se reintentó y recuperó');

    // Ahora llega la confirmación tardía de tasks-changed.
    tasks.confirm();
    await mock.settle();
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1, 'un solo oyente activo para tasks-changed');

    // Un evento se entrega exactamente una vez.
    tasks.emit({});
    assert.deepEqual(mock.calls, ['refreshTasks', 'refreshAttention']);
    assert.ok(mock.toasts.some((t) => t.kind === 'ok' && /recuperad/i.test(t.message)));

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed', 'workspace-changed'],
    );
  `);
});

test('#171: confirmación tardía tras dispose() se desuscribe inmediatamente y no entrega eventos', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    const tasks = mock.deferChannel('tasks-changed');

    const startup = startEventHub();
    await mock.flushTimeouts();
    const dispose = await startup;

    dispose();
    mock.toasts.length = 0;

    // Si Tauri entregara un evento antes de desuscribir tras dispose(), se ignora.
    tasks.emit({});
    assert.deepEqual(mock.calls, [], 'no entrega eventos tras dispose()');

    // Al llegar el acuse tardío tras dispose(), se desuscribe al instante y no avisa.
    tasks.confirm();
    await mock.settle();
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 0);
    assert.ok(mock.unlistenCalls.includes('tasks-changed'), 'el acuse tardío tras dispose() se desuscribe');
    assert.equal(mock.toasts.length, 0);
  `);
});

test('#171: confirmación tardía entre actualizarAvisoHub y finally (o con otro lote en curso) actualiza el aviso a recuperada', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failHubChannels = new Set(['workspace-changed']);
    const tasks = mock.deferChannel('tasks-changed');

    const startup = startEventHub();
    await mock.flushTimeouts();
    const dispose = await startup;

    assert.equal(mock.toasts.length, 1);
    assert.match(mock.toasts[0].message, /espacio de trabajo/i);
    assert.match(mock.toasts[0].message, /tareas/i);

    // En el foco se recupera workspace-changed; justo al emitirse el aviso intermedio
    // (entre actualizarAvisoHub y finally) llega el acuse tardío de tasks-changed.
    mock.failHubChannels = new Set();
    let triggered = false;
    mock.onToast = () => {
      if (!triggered) {
        triggered = true;
        tasks.confirm();
      }
    };
    mock.toasts.length = 0;
    mock.fireFocus();
    await mock.settle();

    assert.equal(mock.activeByChannel('workspace-changed', 'hub').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed', 'hub').length, 1);
    assert.ok(
      mock.toasts.some((t) => t.kind === 'ok' && /recuperad/i.test(t.message)),
      'el aviso se actualiza a recuperada aunque el acuse llegue entre actualizarAvisoHub y finally',
    );

    dispose();
  `);
});
