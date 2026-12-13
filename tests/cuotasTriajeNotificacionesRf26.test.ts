import assert from 'node:assert/strict';
import module from 'node:module';
import test from 'node:test';
import {
  CLAUDE_QUOTA_STORAGE_KEY,
  HEALTH_TTL_SEC,
  QuotaSyncStore,
  STALE_AFTER_SEC,
  parseClaudeCache,
  type ProviderKey,
} from '../src/quotaSync.ts';
import {
  acotarVentana,
  agruparAvisos,
  calcularPosicionPanel,
  claveAviso,
  destinoNavegacion,
  etiquetaContador,
  etiquetaTipo,
  firmaAvisos,
} from '../src/notificaciones.ts';
import {
  agrupar,
  aplicarMotivo,
  grupoDe,
  grupoFamilia,
  motivoArchivo,
  pendiente,
  registrarVista,
  restaurar,
  type Archivo,
  type Grupo,
  type Restauradas,
} from '../src/sessionTriage.ts';
import { queuedRefresh } from '../src/queuedRefresh.ts';

function withMockStorage<T>(storage: Storage | null, fn: () => Promise<T> | T): Promise<T> {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  if (storage === null) {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    });
  } else {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });
  }
  const restore = () => {
    if (prev) Object.defineProperty(globalThis, 'localStorage', prev);
    else delete (globalThis as Record<string, unknown>).localStorage;
  };
  return Promise.resolve()
    .then(fn)
    .finally(restore);
}

function createMemoryStorage(initial: Record<string, string> = {}, opts?: { throwOnGet?: Error; throwOnSet?: Error }): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    key(index: number) { return [...map.keys()][index] ?? null; },
    removeItem(key: string) { map.delete(key); },
    getItem(key: string) {
      if (opts?.throwOnGet) throw opts.throwOnGet;
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (opts?.throwOnSet) throw opts.throwOnSet;
      map.set(key, String(value));
    },
  };
}

// =============================================================================
// 1. quotaSync.ts — RF-26, RF-23, CA-04, CA-08
// =============================================================================

test('RF-26/CA-04 quotaSync: rechaza porcentajes no finitos, negativos o > 100 sin inventar 0 % ni 100 %', () => {
  const now = 1_796_300_000;

  // Caché de Claude corrupta con NaN, Infinity, negativos y > 100.
  const corruptCache = JSON.stringify({
    observedAt: now,
    windows: [
      { key: 'five_hour', label: 'Ventana de 5 h', usedPercent: -5, resetsAt: now + 3600 },
      { key: 'seven_day', label: 'Semana', usedPercent: 150, resetsAt: now + 7200 },
      { key: 'extra_nan', label: 'NaN', usedPercent: Number.NaN, resetsAt: now + 3600 },
      { key: 'extra_inf', label: 'Inf', usedPercent: Number.POSITIVE_INFINITY, resetsAt: now + 3600 },
    ],
  });
  const parsed = parseClaudeCache(corruptCache, now);
  assert.equal(parsed.windows.length, 0);

  const store = new QuotaSyncStore(corruptCache, now);
  const claudeFromCache = store.summarize('claude', { nowSec: now });
  assert.equal(claudeFromCache.status, 'unknown');
  assert.equal(claudeFromCache.usedPercent, null);
  assert.equal(claudeFromCache.remainingPercent, null);

  // Codex con valores no finitos, negativos y > 100.
  store.applyCodexRateLimits(
    {
      primary: { usedPercent: 105, windowDurationMins: 300, resetsAt: now + 3600 },
      secondary: { usedPercent: Number.NaN, windowDurationMins: 10080, resetsAt: now + 86400 },
      rateLimitReachedType: null,
    },
    { source: 'consulta', nowSec: now },
  );
  const codexInvalid = store.summarize('codex', { nowSec: now });
  assert.equal(codexInvalid.status, 'unknown');
  assert.equal(codexInvalid.usedPercent, null);
  assert.equal(codexInvalid.remainingPercent, null);

  // Claude rate_limit_event con utilization > 100, negativo o Infinity en estado allowed.
  store.applyClaudeRateLimit(
    {
      status: 'allowed',
      unifiedWindows: {
        five_hour: { utilization: 180, resetsAt: now + 3600 },
        seven_day: { utilization: -0.2, resetsAt: now + 7200 },
        seven_day_sonnet: { utilization: Number.POSITIVE_INFINITY, resetsAt: now + 7200 },
      },
    },
    now,
  );
  const claudeInvalid = store.summarize('claude', { nowSec: now });
  assert.equal(claudeInvalid.status, 'unknown');
  assert.equal(claudeInvalid.usedPercent, null);
  assert.equal(claudeInvalid.remainingPercent, null);
});

test('RF-26/CA-04 quotaSync: caché sin observedAt válido nunca se presenta como lectura fresca', () => {
  const now = 1_796_300_000;
  const noTimestampCache = JSON.stringify([
    { label: '5 h', percent: 42, resetsAt: now + 3600 },
  ]);
  const store = new QuotaSyncStore(noTimestampCache, now);
  const s = store.summarize('claude', { nowSec: now });
  assert.equal(s.usedPercent, 42);
  assert.equal(s.stale, true, 'sin observedAt válido la lectura cacheada debe marcarse obsoleta (stale)');
  assert.equal(s.observedAt, null);

  const corruptTimestampCache = JSON.stringify({
    observedAt: -10,
    windows: [{ key: 'five_hour', label: 'Ventana de 5 h', usedPercent: 30, resetsAt: now + 3600 }],
  });
  const store2 = new QuotaSyncStore(corruptTimestampCache, now);
  const s2 = store2.summarize('claude', { nowSec: now });
  assert.equal(s2.stale, true);
  assert.equal(s2.observedAt, null);

  // Una lectura reciente sí es fresca hasta STALE_AFTER_SEC y obsoleta después.
  store2.applyClaudeRateLimit(
    { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.3, resetsAt: now + 3600 } } },
    now,
  );
  assert.equal(store2.summarize('claude', { nowSec: now + STALE_AFTER_SEC }).stale, false);
  assert.equal(store2.summarize('claude', { nowSec: now + STALE_AFTER_SEC + 1 }).stale, true);
});

test('RF-23/CA-08 quotaSync: cambio de cuenta limpia ventanas, avisos, errores y caché exportada sin fugas A→B', () => {
  const now = 1_796_300_000;
  const store = new QuotaSyncStore(null, now);

  // Cuenta A en Claude: bloqueada + ventana + persistencia.
  store.applyHealth({
    id: 'claude',
    connected: true,
    observedAt: now,
    message: 'ok',
    quotaModel: null,
    quotaObservedAt: null,
    accountId: 'acc-A',
  });
  store.applyClaudeRateLimit(
    {
      status: 'rejected',
      rateLimitType: 'five_hour',
      resetsAt: now + 1800,
      unifiedWindows: { five_hour: { utilization: 1, resetsAt: now + 1800 } },
    },
    now + 1,
  );
  assert.equal(store.summarize('claude', { nowSec: now + 2 }).status, 'exhausted');

  // Cambio a cuenta B limpia todo el estado previo y la exportación para localStorage.
  store.applyHealth({
    id: 'claude',
    connected: true,
    observedAt: now + 5,
    message: 'ok',
    quotaModel: null,
    quotaObservedAt: null,
    accountId: 'acc-B',
  });
  const claudeB = store.summarize('claude', { nowSec: now + 6 });
  assert.equal(claudeB.status, 'unknown');
  assert.equal(claudeB.usedPercent, null);
  assert.equal(claudeB.windows.length, 0);
  const exported = JSON.parse(store.exportClaudeCache());
  assert.equal(exported.accountKey, 'acc-B');
  assert.deepEqual(exported.windows, []);
  assert.equal(exported.blockedUntil, null);
  assert.equal(exported.blockedReason, null);
  assert.equal(exported.warningUntil, null);

  // Cuenta A en Codex con error previo y ventana expirada -> cambio de accountHash a B no hereda hadExpired ni lastError.
  store.applyCodexRateLimits(
    {
      accountHash: 'hash-A',
      primary: { usedPercent: 60, windowDurationMins: 300, resetsAt: now + 10 },
      secondary: null,
      rateLimitReachedType: null,
    },
    { source: 'consulta', nowSec: now },
  );
  store.failCodexFetch('error cuenta A', store.beginCodexFetch(), now + 15);
  assert.equal(store.summarize('codex', { nowSec: now + 20 }).lastError, 'error cuenta A');

  store.applyCodexRateLimits(
    {
      accountHash: 'hash-B',
      primary: null,
      secondary: null,
      rateLimitReachedType: null,
    },
    { source: 'consulta', nowSec: now + 25 },
  );
  const codexB = store.summarize('codex', { nowSec: now + 25 });
  assert.equal(codexB.status, 'unknown');
  assert.equal(codexB.lastError, null);
  assert.doesNotMatch(codexB.reason, /venció/i);
  assert.doesNotMatch(codexB.reason, /cuenta A/i);
});

test('CA-08 quotaSync: sanea tokens y secretos en lastError, blockedReason y health.message', () => {
  const now = 1_796_300_000;
  const store = new QuotaSyncStore(null, now);

  store.failCodexFetch(
    'HTTP 401 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig token=ghp_1234567890abcdef1234567890abcdef sk-ant-api03-secretvalue12345',
    store.beginCodexFetch(),
    now,
  );
  const codex = store.summarize('codex', { nowSec: now });
  assert.ok(codex.lastError);
  assert.doesNotMatch(codex.lastError!, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(codex.lastError!, /ghp_1234567890/);
  assert.doesNotMatch(codex.lastError!, /sk-ant-api03-secretvalue12345/);
  assert.doesNotMatch(codex.reason, /eyJhbGciOiJIUzI1NiJ9/);
  assert.match(codex.lastError!, /\[REDACTED\]/);

  store.applyHealth({
    id: 'claude',
    connected: false,
    observedAt: now,
    message: 'Falló login con api_key=AIzaSySecretKeyValue123456789',
    quotaModel: null,
    quotaObservedAt: null,
  });
  const claude = store.summarize('claude', { nowSec: now });
  assert.doesNotMatch(claude.reason, /AIzaSySecretKeyValue123456789/);
  assert.match(claude.reason, /\[REDACTED\]/);
});

test('RF-26/CA-04 quotaSync: fronteras de proveedor (opencode/desconocido) no lanzan ni heredan cuotas y payloads nulos degradan', () => {
  const now = 1_796_300_000;
  const store = new QuotaSyncStore(null, now);
  store.applyCodexRateLimits(
    {
      primary: { usedPercent: 77, windowDurationMins: 300, resetsAt: now + 3600 },
      secondary: null,
      rateLimitReachedType: null,
    },
    { source: 'consulta', nowSec: now },
  );

  // Consultar proveedor sin seguimiento (ej. opencode) nunca lanza ni hereda cuota de codex.
  const opencode = store.summarize('opencode' as unknown as ProviderKey, { nowSec: now });
  assert.equal(opencode.status, 'unknown');
  assert.equal(opencode.usedPercent, null);
  assert.equal(opencode.remainingPercent, null);
  assert.deepEqual(opencode.windows, []);
  assert.equal(store.getHealth('opencode' as unknown as ProviderKey), null);
  assert.doesNotThrow(() => store.clearProvider('opencode' as unknown as ProviderKey));

  // Payloads nulos o malformados no lanzan ni corrompen estado.
  assert.equal(store.applyCodexRateLimits(null as unknown as never, { source: 'consulta', nowSec: now }), false);
  assert.doesNotThrow(() => store.applyClaudeRateLimit(null as unknown as never, now));
  assert.equal(store.summarize('codex', { nowSec: now }).usedPercent, 77);

  // Antigravity: quotaObservedAt en milisegundos respeta HEALTH_TTL_SEC y expira.
  store.applyHealth({
    id: 'agy',
    connected: true,
    observedAt: now,
    message: 'Agotado',
    quotaModel: 'gemini-3-pro',
    quotaObservedAt: (now - HEALTH_TTL_SEC - 10) * 1000,
  });
  const agyExpired = store.summarize('antigravity', { modelId: 'gemini-3-pro', nowSec: now });
  assert.equal(agyExpired.status, 'unknown');
  assert.equal(agyExpired.modelExhausted, null);
});

// =============================================================================
// 2. next3/data/quota.ts — persistencia segura, localStorage con excepciones y fronteras
// =============================================================================

test('RF-26/CA-08 data/quota.ts: degrada ante SecurityError/QuotaExceededError en localStorage y aísla opencode', async () => {
  const prevAddEventListener = (globalThis as Record<string, unknown>).addEventListener;
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  (globalThis as Record<string, unknown>).addEventListener = (type: string, fn: (ev: unknown) => void) => {
    const list = listeners.get(type) ?? [];
    list.push(fn);
    listeners.set(type, list);
  };

  const mockAppState = { providersHealth: [] as Array<Record<string, unknown>> };
  const hooks = module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '../../ipc' || specifier === '../../ipc.ts') {
        return { url: 'mock://ipc', shortCircuit: true };
      }
      if (specifier === '../../app/store' || specifier === '../../app/store.ts') {
        return { url: 'mock://app-store', shortCircuit: true };
      }
      if (specifier === '../../quotaSync') {
        return nextResolve('../../quotaSync.ts', context);
      }
      if (specifier === '@tauri-apps/api/event') {
        return { url: 'mock://tauri-event', shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === 'mock://ipc') {
        return {
          format: 'module',
          shortCircuit: true,
          source: 'export const coordinator = { rateLimits: async () => ({ primary: null, secondary: null, rateLimitReachedType: null }) };',
        };
      }
      if (url === 'mock://app-store') {
        return {
          format: 'module',
          shortCircuit: true,
          source: 'export const appState = globalThis.__testQuotaAppState;',
        };
      }
      if (url === 'mock://tauri-event') {
        return {
          format: 'module',
          shortCircuit: true,
          source: 'export const listen = async () => () => {};',
        };
      }
      return nextLoad(url, context);
    },
  });

  (globalThis as Record<string, unknown>).__testQuotaAppState = mockAppState;
  try {
    // Caso A: localStorage.getItem lanza SecurityError al cargar el módulo.
    const throwingGetStorage = createMemoryStorage({}, { throwOnGet: new DOMException('Denied', 'SecurityError') });
    await withMockStorage(throwingGetStorage, async () => {
      const mod = await import('../src/next3/data/quota.ts?case=security-error');
      assert.equal(mod.quota('claude').status, 'unknown');
      assert.equal(mod.quota('opencode' as unknown as ProviderKey).status, 'unknown');
      assert.equal(mod.quota('opencode' as unknown as ProviderKey).usedPercent, null);
    });

    // Caso B: JSON corrupto + QuotaExceededError en setItem no rompen la lectura ni startQuota.
    const prevSetInterval = globalThis.setInterval;
    (globalThis as Record<string, unknown>).setInterval = () => 0;
    const corruptAndFullStorage = createMemoryStorage(
      { [CLAUDE_QUOTA_STORAGE_KEY]: '{not-valid-json' },
      { throwOnSet: new DOMException('Full', 'QuotaExceededError') },
    );
    try {
      await withMockStorage(corruptAndFullStorage, async () => {
        const mod = await import('../src/next3/data/quota.ts?case=corrupt-full');
        assert.equal(mod.quota('claude').status, 'unknown');
        assert.equal(mod.quota('claude').usedPercent, null);
        mod.startQuota();
        const handlers = listeners.get('filigranas:codex-rate-limits') ?? [];
        assert.ok(handlers.length >= 1);
        // Evento con detail nulo no lanza.
        assert.doesNotThrow(() => handlers[handlers.length - 1]({ detail: null }));
        // Evento válido actualiza Codex incluso cuando localStorage.setItem lanza QuotaExceededError.
        const now = Math.floor(Date.now() / 1000);
        assert.doesNotThrow(() =>
          handlers[handlers.length - 1]({
            detail: {
              primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: now + 3600 },
              secondary: null,
              rateLimitReachedType: null,
            },
          }),
        );
        const codex = mod.quota('codex');
        assert.equal(codex.status, 'known');
        assert.equal(codex.usedPercent, 25);
      });
    } finally {
      globalThis.setInterval = prevSetInterval;
    }
  } finally {
    hooks.deregister();
    delete (globalThis as Record<string, unknown>).__testQuotaAppState;
    if (prevAddEventListener === undefined) delete (globalThis as Record<string, unknown>).addEventListener;
    else (globalThis as Record<string, unknown>).addEventListener = prevAddEventListener;
  }
});

// =============================================================================
// 3. notificaciones.ts — RF-01, RF-10, CA-04
// =============================================================================

test('RF-10/CA-04 notificaciones: aislamiento estricto por proyecto (A no se mezcla con B) y títulos vacíos', () => {
  const grupos = agruparAvisos([
    { project: 'proj-A', proj: 'App', act: 'session', id: 'sA', icon: 'lock', t: 'Permiso A' },
    { project: 'proj-B', proj: 'App', act: 'session', id: 'sB', icon: 'warn', t: 'Error B' },
    { project: 'proj-C', proj: '   ', act: 'session', id: 'sC', icon: 'pause', t: '' },
    { project: 'proj-D', proj: '', act: 'session', id: 'sD', icon: 'review', t: '   ' },
  ]);

  assert.equal(grupos.length, 4, 'proyectos distintos con mismo nombre o nombre vacío nunca deben fusionarse');
  assert.deepEqual(grupos.map((g) => g.items.map((i) => i.id)), [['sA'], ['sB'], ['sC'], ['sD']]);
});

test('RF-10/CA-04 notificaciones: bordes numéricos, claves sin colisión, timestamps inválidos y navegación segura', () => {
  // acotarVentana fuera del viewport o con NaN nunca devuelve límites invertidos ni NaN.
  const outside = acotarVentana({ left: 2000, top: 2000, right: 2400, bottom: 2400 }, 1440, 900);
  assert.ok(outside.right > outside.left && outside.bottom > outside.top);
  assert.deepEqual(outside, { left: 0, top: 0, right: 1440, bottom: 900 });

  const nanBounds = acotarVentana({ left: Number.NaN, top: 0, right: 500, bottom: 500 }, Number.NaN, Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(nanBounds.left) && Number.isFinite(nanBounds.right));
  assert.ok(nanBounds.right > nanBounds.left && nanBounds.bottom > nanBounds.top);

  const posNan = calcularPosicionPanel(
    { left: Number.NaN, top: 10, right: Number.NaN, bottom: 38, width: 28, height: 28 },
    { left: 0, top: 0, right: 1200, bottom: 800 },
  );
  assert.ok(Number.isFinite(posNan.left) && Number.isFinite(posNan.top) && Number.isFinite(posNan.anchorX));

  // etiquetaContador con NaN / Infinity / negativos / decimales.
  assert.equal(etiquetaContador(Number.NaN), 'en calma');
  assert.equal(etiquetaContador(Number.POSITIVE_INFINITY), 'en calma');
  assert.equal(etiquetaContador(Number.NEGATIVE_INFINITY), 'en calma');
  assert.equal(etiquetaContador(-3), 'en calma');
  assert.equal(etiquetaContador(2.9), '2 pendientes');

  // claveAviso no colisiona con separadores '|' dentro de título/subtítulo.
  const k1 = claveAviso({ project: 'p1', proj: 'A', act: 'session', id: 's1', icon: 'lock', t: 'a|b', s: 'c' });
  const k2 = claveAviso({ project: 'p1', proj: 'A', act: 'session', id: 's1', icon: 'lock', t: 'a', s: 'b|c' });
  assert.notEqual(k1, k2);

  // firmaAvisos normaliza timestamps no finitos y elimina avisos fantasma cuando se resuelven.
  const item = { project: 'p1', proj: 'A', act: 'session', id: 's1', icon: 'lock', t: 'Permiso', at: Number.NaN };
  const fConAviso = firmaAvisos([item], { s1: true }, new Set());
  assert.doesNotMatch(fConAviso, /NaN/);
  const fResuelto = firmaAvisos([], { s1: false }, new Set());
  assert.equal(fResuelto, '');
  assert.notEqual(fConAviso, fResuelto);

  // destinoNavegacion rechaza IDs en blanco.
  assert.deepEqual(destinoNavegacion({ act: 'session', id: '   ' }), { kind: 'none' });
  assert.deepEqual(destinoNavegacion({ act: 'task', id: ' T-1 ', project: '  p1  ' }), {
    kind: 'task',
    taskId: 'T-1',
    projectId: 'p1',
  });
  assert.equal(etiquetaTipo('lock'), 'Permiso');
  assert.equal(etiquetaTipo('pause'), 'En pausa');
  assert.equal(etiquetaTipo('unknown'), 'Aviso');
});

// =============================================================================
// 4. sessionTriage.ts — RF-01, RF-10, CA-04
// =============================================================================

test('RF-01/RF-10 sessionTriage: prioridad de atención, transiciones rápidas y guardas contra entradas inválidas', () => {
  // Prioridad estricta: perm > error > fail > block > done sin revisar > run/pause/idle.
  assert.equal(pendiente('perm', { vista: false, error: true }), 'Espera tu permiso');
  assert.equal(pendiente('fail', { vista: false, error: true }), 'Error al enviar');
  assert.equal(pendiente('fail', { vista: true, error: false }), 'Ejecución fallida');
  assert.equal(pendiente('block', { vista: true, error: false }), 'Bloqueada');
  assert.equal(pendiente('done', { vista: false, error: false }), 'Terminada · sin revisar');
  assert.equal(pendiente('done', { vista: true, error: false }), null);
  assert.equal(pendiente('pause', { vista: false, error: false }), null);

  // grupoFamilia ignora grupos inválidos en vez de corromper la prioridad.
  assert.equal(grupoFamilia(['reposo', 'invalido' as unknown as Grupo, 'trabajando']), 'trabajando');
  assert.equal(grupoFamilia(['invalido' as unknown as Grupo]), 'archivo');

  // motivoArchivo no archiva por integrated/branch en blanco y compara SHA sin distinguir mayúsculas.
  assert.equal(motivoArchivo({ branch: '   ', baseCommit: null, integrated: '   ' }, null, null, 'main'), null);
  assert.equal(
    motivoArchivo(
      { branch: 'feat/x', baseCommit: 'ABCDEF1234', integrated: null },
      null,
      [{ name: 'feat/x', isDefault: false, mergedIntoDefault: true, headOid: 'abcdef1234' }],
      'main',
    ),
    null,
  );

  // aplicarMotivo rechaza IDs vacíos y sanea timestamps no finitos.
  const archivo: Archivo = {};
  const rest: Restauradas = {};
  assert.equal(aplicarMotivo(archivo, rest, '', { clave: 'pr:1:open', texto: 'PR #1 abierta' }, 100), false);
  assert.equal(aplicarMotivo(archivo, rest, 's1', { clave: 'pr:1:open', texto: 'PR #1 abierta' }, Number.NaN), true);
  assert.equal(archivo.s1.en, 0);

  // Transiciones rápidas sin avisos fantasma.
  const vistas: Record<string, true> = {};
  assert.equal(registrarVista(vistas, 's1', 'done', true), true);
  assert.equal(pendiente('done', { vista: !!vistas.s1, error: false }), null);
  assert.equal(registrarVista(vistas, 's1', 'run', false), true);
  assert.equal(pendiente('done', { vista: !!vistas.s1, error: false }), 'Terminada · sin revisar');
  assert.equal(grupoDe('perm', true, true), 'atencion');
  assert.deepEqual(
    agrupar(['a', 'b'], (x) => (x === 'a' ? 'atencion' : 'reposo')),
    { atencion: ['a'], trabajando: [], reposo: ['b'], archivo: [] },
  );
  assert.equal(restaurar(archivo, rest, 's1'), true);
  assert.equal(restaurar(archivo, rest, 's1'), false);
});

// =============================================================================
// 5. next3/data/triage.ts — persistencia segura, primera ejecución y aislamiento
// =============================================================================

test('RF-01/RF-10 data/triage.ts: resiste JSON corrupto, SecurityError y activa atención tras la primera pasada', async () => {
  // Caso A: JSON con tipos corruptos en localStorage no lanza TypeError.
  const corruptStorage = createMemoryStorage({
    'fil.next.triaje': JSON.stringify({ archivo: 'corrupt', restauradas: 123, vistas: 'bad' }),
  });
  await withMockStorage(corruptStorage, async () => {
    const mod = await import('../src/next3/data/triage.ts?case=corrupt-types');
    const res = mod.triar('s-corrupt', 'done', {
      branch: null,
      baseCommit: null,
      integrated: null,
      error: false,
      visible: false,
      pulls: [],
      principal: 'main',
    });
    assert.equal(res.grupo, 'atencion');
    assert.equal(res.pendiente, 'Terminada · sin revisar');
    assert.doesNotThrow(() => mod.restaurarSesion('s-corrupt'));
  });

  // Caso B: perfil nuevo (primera=true) marca terminadas iniciales como vistas,
  // pero las sesiones que terminan después en segundo plano SÍ piden atención.
  const freshStorage = createMemoryStorage();
  await withMockStorage(freshStorage, async () => {
    const mod = await import('../src/next3/data/triage.ts?case=fresh-profile');
    const initDone = mod.triar('s-old', 'done', {
      branch: null,
      baseCommit: null,
      integrated: null,
      error: false,
      visible: false,
      pulls: [],
      principal: 'main',
    });
    assert.equal(initDone.pendiente, null, 'en el arranque inicial no inunda con terminadas previas');

    // Tras completar el microtask del arranque inicial, una sesión nueva que termina en segundo plano sí pide atención.
    await Promise.resolve();
    const bgDone = mod.triar('s-new-bg', 'done', {
      branch: null,
      baseCommit: null,
      integrated: null,
      error: false,
      visible: false,
      pulls: [],
      principal: 'main',
    });
    assert.equal(bgDone.grupo, 'atencion');
    assert.equal(bgDone.pendiente, 'Terminada · sin revisar');
  });

  // Caso C: localStorage bloqueado (SecurityError) no lanza excepciones.
  await withMockStorage(null, async () => {
    const mod = await import('../src/next3/data/triage.ts?case=blocked-storage');
    assert.equal(mod.estadoDe('error', false), 'fail');
    assert.equal(mod.estadoDe('running', true), 'perm');
    const res = mod.triar('s-sec', 'fail', {
      branch: null,
      baseCommit: null,
      integrated: null,
      error: false,
      visible: false,
      pulls: [],
      principal: 'main',
    });
    assert.equal(res.grupo, 'atencion');
    assert.equal(res.pendiente, 'Ejecución fallida');
  });
});

// =============================================================================
// 6. queuedRefresh.ts — CA-04
// =============================================================================

test('CA-04 queuedRefresh: recuperación tras fallo asíncrono/síncrono sin bloquear ni perder refresco encolado', async () => {
  let attempt = 0;
  const resolvers: Array<{ resolve: (v: string) => void; reject: (e: Error) => void }> = [];
  const updates: string[] = [];
  const errors: string[] = [];

  const queue = queuedRefresh<string>(
    () => {
      attempt += 1;
      if (attempt === 3) {
        throw new Error('fallo-sincrono');
      }
      return new Promise<string>((resolve, reject) => {
        resolvers.push({ resolve, reject });
      });
    },
    (v) => updates.push(v),
    (e) => errors.push(e instanceof Error ? e.message : String(e)),
  );

  // Intento 1 falla asíncronamente mientras hay un refresco encolado (intento 2 debe ejecutarse y ganar).
  const run1 = queue.refresh();
  await queue.refresh();
  assert.equal(resolvers.length, 1);
  resolvers[0].reject(new Error('fallo-red'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(resolvers.length, 2, 'el refresco encolado no debe perderse tras un error');
  resolvers[1].resolve('ok-2');
  await run1;

  assert.deepEqual(errors, ['fallo-red']);
  assert.deepEqual(updates, ['ok-2']);

  // Intento 3 lanza síncronamente y no bloquea el intento 4 posterior.
  await queue.refresh();
  assert.deepEqual(errors, ['fallo-red', 'fallo-sincrono']);

  const run4 = queue.refresh();
  assert.equal(resolvers.length, 3);
  resolvers[2].resolve('ok-4');
  await run4;
  assert.deepEqual(updates, ['ok-2', 'ok-4']);
});

test('CA-04 queuedRefresh: stop() suprime errores tardíos y reentrancia desde update() encola siguiente lectura', async () => {
  let calls = 0;
  const seen: number[] = [];
  const queue = queuedRefresh<number>(
    async () => ++calls,
    (v) => {
      seen.push(v);
      if (v === 1) void queue.refresh();
    },
    assert.fail,
  );

  await queue.refresh();
  assert.deepEqual(seen, [1, 2]);

  // stop() durante una carga que luego falla no dispara fail().
  let rejectLate!: (e: Error) => void;
  const stoppedErrors: unknown[] = [];
  const q2 = queuedRefresh<number>(
    () => new Promise<number>((_, reject) => { rejectLate = reject; }),
    assert.fail,
    (e) => stoppedErrors.push(e),
  );
  const p = q2.refresh();
  q2.stop();
  rejectLate(new Error('tardio'));
  await p;
  assert.deepEqual(stoppedErrors, []);
  // Llamadas posteriores a stop() no ejecutan load().
  await q2.refresh();
  assert.deepEqual(stoppedErrors, []);
});
