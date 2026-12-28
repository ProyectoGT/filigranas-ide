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
    queueMicrotask(() => fn(...args));
    return 0;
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
  failOnlyHubChannels: new Set(),
  hangChannels: new Map(),
  failImport: false,
  toasts: [],
  calls: [],
  active: [],
  unlistenCalls: [],
  focusListeners,
  errors,
  listen(channel, handler) {
    if (mock.hangChannels.has(channel)) {
      return mock.hangChannels.get(channel);
    }
    return (async () => {
      if (mock.failChannels.has(channel)) {
        throw new Error('fallo simulado en ' + channel);
      }
      if (mock.failOnlyHubChannels.has(channel) && mock.activeByChannel(channel).length >= 1) {
        throw new Error('fallo simulado solo en hub para ' + channel);
      }
      const entry = { channel, handler, active: true, unlistenCount: 0 };
      mock.active.push(entry);
      return () => {
        entry.unlistenCount++;
        entry.active = false;
        mock.unlistenCalls.push(channel);
      };
    })();
  },
  activeByChannel(channel) {
    return mock.active.filter((e) => e.channel === channel && e.active);
  },
  fireFocus() {
    for (const fn of [...focusListeners]) fn();
  },
  flushTimeouts() {
    for (const [id, fn] of [...pendingTimeouts]) {
      pendingTimeouts.delete(id);
      fn();
    }
  },
  async flush() {
    for (let i = 0; i < 30; i++) await Promise.resolve();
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
      pushToast(message, kind = 'info') { m.toasts.push({ message, kind }); },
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
      return {
        url: 'data:text/javascript,' + encodeURIComponent(\`
          const m = globalThis.__HUB_MOCK__;
          if (m.failImport) throw new Error('modulo event no disponible');
          export const listen = (channel, handler) => m.listen(channel, handler);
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
    ['--experimental-strip-types', '--input-type=module', '-e', bootstrap],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
  assert.equal(res.status, 0, `Subproceso falló:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
}

test('#171: fallo a mitad en modo real conserva las suscripciones sanas, avisa en español y limpia en dispose()', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failChannels = new Set(['workspace-changed']);

    const dispose = await startEventHub();

    assert.equal(mock.activeByChannel('session').length, 2, 'diario + hub de session activos');
    assert.equal(mock.activeByChannel('coordinator').length, 2, 'diario + hub de coordinator activos');
    assert.equal(mock.activeByChannel('workspace-changed').length, 0, 'el canal fallido no quedó registrado');
    assert.equal(mock.activeByChannel('tasks-changed').length, 1, 'tasks-changed sigue activo pese al fallo previo');
    assert.equal(mock.activeByChannel('sessions-changed').length, 1, 'sessions-changed sigue activo pese al fallo previo');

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
    assert.equal(mock.activeByChannel('tasks-changed').length, 1);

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
    assert.equal(mock.activeByChannel('workspace-changed').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed').length, 1);

    mock.activeByChannel('workspace-changed')[0].handler({});
    mock.activeByChannel('tasks-changed')[0].handler({});
    mock.activeByChannel('sessions-changed')[0].handler({});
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

test('#171: rearranque del hub tras dispose() no deja suscripciones ni listeners de focus duplicados', () => {
  runHubScenario(`
    mock.nativeRuntime = true;

    const dispose1 = await startEventHub();
    assert.equal(mock.focusListeners.size, 1);
    assert.equal(mock.activeByChannel('workspace-changed').length, 1);

    dispose1();
    const dispose2 = await startEventHub();
    assert.equal(mock.focusListeners.size, 1, 'solo queda un listener de focus activo');
    assert.equal(mock.activeByChannel('session').length, 2, '1 diario + 1 hub de session');
    assert.equal(mock.activeByChannel('coordinator').length, 2, '1 diario + 1 hub de coordinator');
    assert.equal(mock.activeByChannel('workspace-changed').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed').length, 1);
    assert.equal(mock.unlistenCalls.length, 5);

    dispose2();
    assert.equal(mock.focusListeners.size, 0);
    assert.equal(mock.unlistenCalls.length, 10);
    assert.equal(mock.activeByChannel('workspace-changed').length, 0);
  `);
});

test('#171 (B1): si session falla al arrancar, no se omite en el aviso y al enfocar se recupera también el hub sin duplicar', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failChannels = new Set(['session']);

    const dispose = await startEventHub();

    // El aviso del hub incluye explícitamente 'sesiones' (no se omite).
    const hubToast = mock.toasts.find((t) => /Actualización en tiempo real no disponible/i.test(t.message));
    assert.ok(hubToast, 'el hub avisa del fallo en sesiones');
    assert.match(hubToast.message, /sesiones/i);
    assert.equal(mock.activeByChannel('session').length, 0);
    assert.equal(mock.activeByChannel('workspace-changed').length, 1);

    // Si el diario se recupera pero el oyente del hub sigue fallando al enfocar,
    // NO se anuncia «Seguimiento de sesiones recuperado».
    mock.failChannels = new Set();
    mock.failOnlyHubChannels = new Set(['session']);
    mock.toasts.length = 0;
    mock.fireFocus();
    await mock.flush();
    assert.equal(mock.activeByChannel('session').length, 1, 'solo diario activo; el hub sigue fallando');
    assert.equal(
      mock.toasts.some((t) => /recuperad/i.test(t.message)),
      false,
      'no anuncia recuperación mientras falte el oyente del hub',
    );

    // Cuando el canal se recupera del todo y se vuelve a enfocar, el hub reintenta solo 'session'
    // sin duplicar los otros 4 canales y sí anuncia la recuperación.
    mock.failOnlyHubChannels = new Set();
    mock.toasts.length = 0;
    mock.fireFocus();
    await mock.flush();
    assert.equal(mock.activeByChannel('session').length, 2, 'diario + hub de session activos tras el foco');
    assert.equal(mock.activeByChannel('coordinator').length, 2, 'sin duplicar coordinator');
    assert.equal(mock.activeByChannel('workspace-changed').length, 1, 'sin duplicar workspace-changed');
    assert.equal(mock.activeByChannel('tasks-changed').length, 1, 'sin duplicar tasks-changed');
    assert.equal(mock.activeByChannel('sessions-changed').length, 1, 'sin duplicar sessions-changed');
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

test('#171 (M1): un canal que rechaza y otro que no responde nunca no bloquean el arranque ni filtran oyentes tardíos', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failChannels = new Set(['workspace-changed']);
    let resolveLate;
    let lateUnlistened = 0;
    mock.hangChannels.set('tasks-changed', new Promise((resolve) => {
      resolveLate = () => resolve(() => { lateUnlistened++; });
    }));

    const startup = startEventHub();
    await mock.flush();
    mock.flushTimeouts();
    const dispose = await startup;

    assert.equal(mock.activeByChannel('session').length, 2);
    assert.equal(mock.activeByChannel('coordinator').length, 2);
    assert.equal(mock.activeByChannel('sessions-changed').length, 1);
    assert.equal(mock.toasts.length, 1);
    assert.match(mock.toasts[0].message, /espacio de trabajo/i);
    assert.match(mock.toasts[0].message, /tareas/i);

    // Si el listen colgado resuelve tarde después del timeout, se cancela de inmediato sin fuga.
    resolveLate();
    await mock.flush();
    assert.equal(lateUnlistened, 1, 'el oyente tardío se cancela al llegar fuera de plazo');

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed'],
    );
  `);
});
