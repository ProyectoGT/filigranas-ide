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
globalThis.setTimeout = (fn, ms, ...args) => {
  if (ms === 500) {
    queueMicrotask(() => fn(...args));
    return 0;
  }
  return originalSetTimeout(fn, ms, ...args);
};

const errors = [];
console.error = (...args) => { errors.push(args); };

const mock = globalThis.__HUB_MOCK__ = {
  nativeRuntime: true,
  failChannels: new Set(),
  failImport: false,
  toasts: [],
  calls: [],
  active: [],
  unlistenCalls: [],
  focusListeners,
  errors,
  listen(channel, handler) {
    return (async () => {
      if (mock.failChannels.has(channel)) {
        throw new Error('fallo simulado en ' + channel);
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
  hubActive() {
    // Los dos diarios de permissionJournal nunca se desuscriben (startOnce);
    // aquí filtramos las entradas que no pertenecen al journal según su orden de alta.
    return mock.active.filter((e) => e.active);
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

    // Los 2 diarios (session, coordinator) + las 4 suscripciones sanas del hub siguen activas.
    assert.equal(mock.activeByChannel('session').length, 2, 'diario + hub de session activos');
    assert.equal(mock.activeByChannel('coordinator').length, 2, 'diario + hub de coordinator activos');
    assert.equal(mock.activeByChannel('workspace-changed').length, 0, 'el canal fallido no quedó registrado');
    assert.equal(mock.activeByChannel('tasks-changed').length, 1, 'tasks-changed sigue activo pese al fallo previo');
    assert.equal(mock.activeByChannel('sessions-changed').length, 1, 'sessions-changed sigue activo pese al fallo previo');

    // Aviso claro en español indicando qué deja de actualizarse y qué hacer.
    assert.equal(mock.errors.length, 1, 'se registra exactamente un error en consola');
    assert.equal(mock.toasts.length, 1, 'se muestra exactamente un aviso al usuario');
    assert.equal(mock.toasts[0].kind, 'warn');
    assert.match(mock.toasts[0].message, /espacio de trabajo/i);
    assert.match(mock.toasts[0].message, /reinicia/i);

    // dispose() libera las 4 suscripciones que sí se obtuvieron y el listener de focus.
    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed'],
      'dispose() cancela todas las suscripciones sanas obtenidas por el hub',
    );
    assert.equal(mock.focusListeners.size, 0, 'el listener de focus se retira al desmontar');
  `);
});

test('#171: el mismo fallo a mitad en modo simulado no avisa ni bloquea y limpia en dispose()', () => {
  runHubScenario(`
    mock.nativeRuntime = false;
    mock.failChannels = new Set(['workspace-changed']);

    const dispose = await startEventHub();

    assert.equal(mock.toasts.length, 0, 'en modo simulado no se muestra aviso');
    assert.equal(mock.errors.length, 0, 'en modo simulado no se ensucia console.error');
    assert.equal(mock.activeByChannel('tasks-changed').length, 1, 'las suscripciones sanas siguen funcionando');

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'session', 'sessions-changed', 'tasks-changed'],
      'dispose() limpia las suscripciones obtenidas también en modo simulado',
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
    assert.equal(mock.unlistenCalls.length, 0, 'nada se desuscribe antes de dispose()');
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

    // dispose() es idempotente.
    dispose();
    assert.equal(mock.unlistenCalls.length, 5);
  `);
});

test('#171: rearranque del hub no deja suscripciones ni listeners de focus duplicados', () => {
  runHubScenario(`
    mock.nativeRuntime = true;

    await startEventHub();
    assert.equal(mock.focusListeners.size, 1);
    assert.equal(mock.activeByChannel('workspace-changed').length, 1);

    // Rearranque sin llamar antes al dispose anterior.
    const dispose2 = await startEventHub();
    assert.equal(mock.focusListeners.size, 1, 'solo queda un listener de focus activo');
    assert.equal(mock.activeByChannel('session').length, 2, '1 diario + 1 hub de session');
    assert.equal(mock.activeByChannel('coordinator').length, 2, '1 diario + 1 hub de coordinator');
    assert.equal(mock.activeByChannel('workspace-changed').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed').length, 1);
    assert.equal(mock.unlistenCalls.length, 5, 'las 5 suscripciones previas se cancelaron al rearrancar');

    dispose2();
    assert.equal(mock.focusListeners.size, 0);
    assert.equal(mock.unlistenCalls.length, 10);
    assert.equal(mock.activeByChannel('workspace-changed').length, 0);
  `);
});

test('#171: evita dos avisos por la misma causa cuando falla un canal ya avisado por iniciarDiarios()', () => {
  runHubScenario(`
    mock.nativeRuntime = true;
    mock.failChannels = new Set(['session']);

    const dispose = await startEventHub();

    // iniciarDiarios() ya avisó de 'sesiones'; startEventHub() no duplica el aviso.
    assert.equal(mock.toasts.length, 1, 'solo un aviso cuando falla el mismo canal de diarios y hub');
    assert.match(mock.toasts[0].message, /sesiones/i);
    // Los otros 4 canales del hub sí quedaron suscritos y se limpian en dispose().
    assert.equal(mock.activeByChannel('workspace-changed').length, 1);
    assert.equal(mock.activeByChannel('tasks-changed').length, 1);
    assert.equal(mock.activeByChannel('sessions-changed').length, 1);

    dispose();
    assert.deepEqual(
      mock.unlistenCalls.slice().sort(),
      ['coordinator', 'sessions-changed', 'tasks-changed', 'workspace-changed'],
    );
  `);
});
