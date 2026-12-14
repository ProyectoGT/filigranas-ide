import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';
import { redactarSecretos } from '../src/next3/data/veracidad.ts';

const CONEXIONES_HARNESS_TSX = `
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const DK_SECRET = 'dk_live_SUPER_SECRET_TOKEN_777';
const CF_SECRET = 'cf_live_ULTRA_SECRET_TOKEN_888';

const ipc = {
  coolifyListMode: 'error' as 'error' | 'empty' | 'list' | 'defer',
  coolifyListDeferred: [] as Deferred<any>[],
  coolifyListError: 'timeout con Bearer secret_bearer_999999 y ?token=qs_leak_123',
  coolifyInstances: [
    {
      instanceId: 'inst-1',
      name: 'prod-eu',
      endpointUrl: 'https://coolify.example.test',
      status: 'connected',
      coolifyVersion: '4.0.0',
      lastError: null as string | null,
    },
  ],
  devicesMode: 'error' as 'error' | 'empty' | 'list' | 'defer',
  devicesDeferred: [] as Deferred<any>[],
  devicesError: 'fallo ghp_1234567890abcdef1234 en dispositivos',
  devices: [
    { id: 101, deviceName: 'MacBook-Pro', hostId: 'host-mac-1', createdAt: 1, lastSeenAt: 2, revoked: false },
  ],
  serverMode: 'error' as 'error' | 'stopped' | 'running' | 'defer',
  serverDeferred: [] as Deferred<any>[],
  serverError: 'sin socket gho_abcdef1234567890',
  serverValue: { running: true, addr: '127.0.0.1:4488', connected: [101] },

  saveCalls: 0,
  saveDeferred: null as Deferred<any> | null,
  saveFailWithSecret: true,

  cfCalls: 0,
  cfDeferred: null as Deferred<any> | null,
  cfFailWithSecret: true,

  testCalls: 0,
  testDeferred: null as Deferred<any> | null,

  discoverCalls: 0,
  discoverDeferred: null as Deferred<any> | null,

  inviteCalls: 0,
  inviteDeferred: null as Deferred<any> | null,

  revokeCalls: 0,
  revokeDeferred: null as Deferred<any> | null,
  revokeFail: true,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'coolify_instances_list': {
        if (ipc.coolifyListMode === 'defer') {
          const d = defer<any>();
          ipc.coolifyListDeferred.push(d);
          return await d.promise;
        }
        if (ipc.coolifyListMode === 'error') throw new Error(ipc.coolifyListError);
        if (ipc.coolifyListMode === 'empty') return [];
        return JSON.parse(JSON.stringify(ipc.coolifyInstances));
      }
      case 'remote_devices_list': {
        if (ipc.devicesMode === 'defer') {
          const d = defer<any>();
          ipc.devicesDeferred.push(d);
          return await d.promise;
        }
        if (ipc.devicesMode === 'error') throw new Error(ipc.devicesError);
        if (ipc.devicesMode === 'empty') return [];
        return JSON.parse(JSON.stringify(ipc.devices));
      }
      case 'remote_server_status': {
        if (ipc.serverMode === 'defer') {
          const d = defer<any>();
          ipc.serverDeferred.push(d);
          return await d.promise;
        }
        if (ipc.serverMode === 'error') throw new Error(ipc.serverError);
        if (ipc.serverMode === 'stopped') return { running: false, addr: null, connected: [] };
        return JSON.parse(JSON.stringify(ipc.serverValue));
      }
      case 'coolify_instance_save': {
        ipc.saveCalls++;
        ipc.saveDeferred = defer<any>();
        const res = await ipc.saveDeferred.promise;
        return res;
      }
      case 'cloudflare_connection_import': {
        ipc.cfCalls++;
        ipc.cfDeferred = defer<any>();
        return await ipc.cfDeferred.promise;
      }
      case 'coolify_instance_test': {
        ipc.testCalls++;
        ipc.testDeferred = defer<any>();
        return await ipc.testDeferred.promise;
      }
      case 'coolify_services_discover': {
        ipc.discoverCalls++;
        ipc.discoverDeferred = defer<any>();
        return await ipc.discoverDeferred.promise;
      }
      case 'remote_invite_create': {
        ipc.inviteCalls++;
        ipc.inviteDeferred = defer<any>();
        return await ipc.inviteDeferred.promise;
      }
      case 'remote_device_revoke': {
        ipc.revokeCalls++;
        ipc.revokeDeferred = defer<any>();
        return await ipc.revokeDeferred.promise;
      }
      default:
        return null;
    }
  },
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(pred: () => boolean, label: string, timeoutMs = 6000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    if (pred()) return;
    await wait(20);
  }
  throw new Error('Timeout esperando: ' + label);
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}
function findButton(root: ParentNode, label: string): HTMLButtonElement {
  const btn = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
  if (!btn) {
    throw new Error('No se encontró botón "' + label + '". Visibles: ' + [...root.querySelectorAll('button')].map(b => b.textContent?.trim()).join(' | '));
  }
  return btn as HTMLButtonElement;
}

(async () => {
  try {
    reportPhase('imports_start');
    const [{ render }, { RealConexiones }, { appState }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/views/Conexiones.tsx'),
      import('/src/app/store.ts'),
    ]);
    reportPhase('imports_done');

    const root = document.getElementById('root')!;
    let dispose = render(() => <RealConexiones inviteTtlMs={180} />, root);

    // 1. Error IPC inicial: NO debe mostrarse como vacío/detenido y debe redactar secretos
    await waitUntil(() => !!root.querySelector('[data-coolify-state="error"]'), 'estado error Coolify');
    await waitUntil(() => !!root.querySelector('[data-remote-devices-state="error"]'), 'estado error dispositivos');
    await waitUntil(() => root.querySelector('[data-remote-server-state="error"]') !== null, 'estado error servidor');
    assert(!root.textContent?.includes('Sin instancias de Coolify.'), 'error IPC no debe mostrarse como Sin instancias de Coolify');
    assert(!root.textContent?.includes('Sin equipos emparejados.'), 'error IPC no debe mostrarse como Sin equipos emparejados');
    assert(!root.textContent?.includes('Detenido'), 'error IPC de servidor no debe mostrarse como Detenido');
    assert(!root.textContent?.includes('secret_bearer_999999'), 'Bearer debe redactarse en error de Coolify');
    assert(!root.textContent?.includes('qs_leak_123'), '?token=... debe redactarse en error de Coolify');
    assert(!root.textContent?.includes('ghp_1234567890abcdef1234'), 'ghp_ debe redactarse en error de dispositivos');
    assert(!root.textContent?.includes('gho_abcdef1234567890'), 'gho_ debe redactarse en error de servidor');
    assert(root.querySelectorAll('button').length > 0 && [...root.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Reintentar'), 'debe ofrecer botón Reintentar en error');
    reportPhase('ipc_error_redacted_ok');

    // 2. Reintentar -> vacío/detenido válido
    ipc.coolifyListMode = 'empty';
    ipc.devicesMode = 'empty';
    ipc.serverMode = 'stopped';
    findButton(root, 'Reintentar').click();
    await waitUntil(() => !!root.querySelector('[data-coolify-state="empty"]'), 'estado vacío Coolify tras reintento');
    await waitUntil(() => !!root.querySelector('[data-remote-devices-state="empty"]'), 'estado vacío dispositivos tras reintento');
    assert(root.textContent?.includes('Sin instancias de Coolify.'), 'vacío válido Coolify');
    assert(root.textContent?.includes('Sin equipos emparejados.'), 'vacío válido dispositivos');
    assert(root.textContent?.includes('Detenido'), 'detenido válido servidor');
    reportPhase('empty_state_ok');

    // 3. Carrera fuera de orden en refresh(): respuesta 1 tardía NO debe pisar respuesta 2 más reciente
    ipc.coolifyListMode = 'defer';
    ipc.devicesMode = 'defer';
    ipc.serverMode = 'defer';
    findButton(root, 'Actualizar').click();
    await waitUntil(() => ipc.coolifyListDeferred.length === 1 && ipc.devicesDeferred.length === 1 && ipc.serverDeferred.length === 1, 'refresh #1 en vuelo');
    const c1 = ipc.coolifyListDeferred[0]!;
    const d1 = ipc.devicesDeferred[0]!;
    const s1 = ipc.serverDeferred[0]!;

    findButton(root, 'Actualizar').click();
    await waitUntil(() => ipc.coolifyListDeferred.length === 2 && ipc.devicesDeferred.length === 2 && ipc.serverDeferred.length === 2, 'refresh #2 en vuelo');
    const c2 = ipc.coolifyListDeferred[1]!;
    const d2 = ipc.devicesDeferred[1]!;
    const s2 = ipc.serverDeferred[1]!;

    // Resolver #2 primero (lista real)
    c2.resolve(ipc.coolifyInstances);
    d2.resolve(ipc.devices);
    s2.resolve(ipc.serverValue);
    await waitUntil(() => root.textContent?.includes('prod-eu') && root.textContent?.includes('MacBook-Pro') && root.textContent?.includes('127.0.0.1:4488'), 'refresh #2 aplicado');

    // Resolver #1 tarde con datos obsoletos: debe descartarse
    c1.resolve([{ instanceId: 'stale', name: 'STALE-COOLIFY', endpointUrl: 'https://stale', status: 'error' }]);
    d1.resolve([{ id: 999, deviceName: 'STALE-DEVICE', hostId: 'h-stale', createdAt: 1, lastSeenAt: 1, revoked: false }]);
    s1.resolve({ running: false, addr: null, connected: [] });
    await wait(80);
    assert(!root.textContent?.includes('STALE-COOLIFY'), 'respuesta tardía de Coolify debe descartarse');
    assert(!root.textContent?.includes('STALE-DEVICE'), 'respuesta tardía de dispositivos debe descartarse');
    assert(root.textContent?.includes('127.0.0.1:4488'), 'respuesta tardía de servidor no debe sobrescribir estado reciente');
    reportPhase('out_of_order_refresh_ok');

    // Cambiar modos a lista para las pruebas de acciones
    ipc.coolifyListMode = 'list';
    ipc.devicesMode = 'list';
    ipc.serverMode = 'running';

    // 4. saveDk: limpieza inmediata de token, bloqueo de reentrada por doble clic y redacción en toast de error
    const urlInput = root.querySelector('input[aria-label="URL de Coolify"]') as HTMLInputElement;
    const dkTokInput = root.querySelector('input[aria-label="Token de API"]') as HTMLInputElement;
    urlInput.value = 'https://coolify-new.example.test';
    urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    dkTokInput.value = DK_SECRET;
    dkTokInput.dispatchEvent(new Event('input', { bubbles: true }));
    const saveBtn = findButton(root, 'Guardar');
    saveBtn.click();
    saveBtn.click(); // doble clic inmediato
    assert(dkTokInput.value === '', 'dkToken debe limpiarse inmediatamente al enviar');
    await waitUntil(() => ipc.saveCalls === 1 && !!ipc.saveDeferred, 'saveDk en vuelo una sola vez');
    assert(saveBtn.disabled, 'botón Guardar deshabilitado mientras saveDk está en curso');
    assert(ipc.saveCalls === 1, 'doble clic no debe duplicar coolify_instance_save');
    ipc.saveDeferred!.reject(new Error('Fallo con ' + DK_SECRET + ' y ghu_tokenvalor12345'));
    await waitUntil(() => !saveBtn.disabled && appState.toasts.length > 0, 'toast tras fallo de saveDk');
    const lastToastDk = appState.toasts[appState.toasts.length - 1]!;
    assert(lastToastDk.kind === 'error', 'fallo de saveDk debe emitir toast error');
    assert(!lastToastDk.message.includes(DK_SECRET), 'toast no debe filtrar dkToken');
    assert(!lastToastDk.message.includes('ghu_tokenvalor12345'), 'toast no debe filtrar ghu_');
    assert(lastToastDk.message.includes('[secreto oculto]'), 'toast debe incluir marcador de secreto oculto');
    reportPhase('save_dk_ok');

    // 5. importCf: limpieza inmediata de token, bloqueo de reentrada y redacción
    const cfTokInput = root.querySelector('input[aria-label="Token de Cloudflare"]') as HTMLInputElement;
    cfTokInput.value = CF_SECRET;
    cfTokInput.dispatchEvent(new Event('input', { bubbles: true }));
    const importBtn = findButton(root, 'Importar');
    importBtn.click();
    importBtn.click();
    assert(cfTokInput.value === '', 'cfToken debe limpiarse inmediatamente al enviar');
    await waitUntil(() => ipc.cfCalls === 1 && !!ipc.cfDeferred, 'importCf en vuelo una sola vez');
    assert(importBtn.disabled, 'botón Importar deshabilitado mientras importCf está en curso');
    ipc.cfDeferred!.reject(new Error('Rechazado ' + CF_SECRET + ' ghr_refresh987654321'));
    await waitUntil(() => !importBtn.disabled, 'fin de importCf');
    const lastToastCf = appState.toasts[appState.toasts.length - 1]!;
    assert(lastToastCf.kind === 'error', 'fallo de importCf debe emitir toast error');
    assert(!lastToastCf.message.includes(CF_SECRET), 'toast no debe filtrar cfToken');
    assert(!lastToastCf.message.includes('ghr_refresh987654321'), 'toast no debe filtrar ghr_');
    reportPhase('import_cf_ok');

    // 6. testInstance & discoverServices: bloqueo de reentrada por doble clic
    const probarBtn = findButton(root, 'Probar');
    probarBtn.click();
    probarBtn.click();
    await waitUntil(() => ipc.testCalls === 1 && !!ipc.testDeferred, 'testInstance una sola vez');
    assert(probarBtn.disabled, 'Probar deshabilitado en curso');
    ipc.testDeferred!.resolve({ instanceId: 'inst-1', name: 'prod-eu', endpointUrl: 'https://coolify.example.test', status: 'ok' });
    await waitUntil(() => !probarBtn.disabled, 'fin testInstance');

    const descBtn = findButton(root, 'Descubrir');
    descBtn.click();
    descBtn.click();
    await waitUntil(() => ipc.discoverCalls === 1 && !!ipc.discoverDeferred, 'discoverServices una sola vez');
    assert(descBtn.disabled, 'Descubrir deshabilitado en curso');
    ipc.discoverDeferred!.resolve([]);
    await waitUntil(() => !descBtn.disabled, 'fin discoverServices');
    reportPhase('test_discover_busy_ok');

    // 7. revokeDevice: bloqueo de reentrada + error visible en toast sin perder el listado
    const revocarBtn = findButton(root, 'Revocar');
    const prevRevokeToastId = appState.toasts[appState.toasts.length - 1]?.id;
    revocarBtn.click();
    revocarBtn.click();
    await waitUntil(() => ipc.revokeCalls === 1 && !!ipc.revokeDeferred, 'revokeDevice una sola vez');
    assert(revocarBtn.disabled, 'Revocar deshabilitado en curso');
    ipc.revokeDeferred!.reject(new Error('PERM_DENIED: no se pudo revocar Bearer secret_rev_999'));
    await waitUntil(() => appState.toasts[appState.toasts.length - 1]?.id !== prevRevokeToastId, 'toast de error al fallar revokeDevice');
    const revToast = appState.toasts[appState.toasts.length - 1]!;
    assert(revToast.kind === 'error', 'fallo de revokeDevice debe mostrar toast error');
    assert(!revToast.message.includes('secret_rev_999'), 'toast de revokeDevice debe redactar Bearer');
    assert(root.textContent?.includes('MacBook-Pro'), 'fallo de revokeDevice no debe perder el listado de equipos');
    reportPhase('revoke_error_ok');

    // 8. Enlace de invitación Remote: bloqueo doble clic, fallo de portapapeles capturado y expiración automática
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new Error('Clipboard permission denied')),
      },
    });
    const inviteBtn = findButton(root, 'Invitar equipo');
    inviteBtn.click();
    inviteBtn.click();
    await waitUntil(() => ipc.inviteCalls === 1 && !!ipc.inviteDeferred, 'createInvite una sola vez');
    assert(inviteBtn.disabled, 'Invitar equipo deshabilitado en curso');
    ipc.inviteDeferred!.resolve({ id: 1, code: 'INV1', hostId: 'h1', hostFingerprint: 'fp', expiresAt: Date.now() + 300_000, link: 'filigranas://pair?token=inv_secret_abc' });
    await waitUntil(() => root.textContent?.includes('filigranas://pair?token=inv_secret_abc'), 'enlace de invitación visible');

    const prevCopyToastId = appState.toasts[appState.toasts.length - 1]?.id;
    findButton(root, 'Copiar').click();
    await waitUntil(() => appState.toasts[appState.toasts.length - 1]?.id !== prevCopyToastId, 'toast de error por fallo de portapapeles');
    const copyToast = appState.toasts[appState.toasts.length - 1]!;
    assert(copyToast.kind === 'error', 'fallo de portapapeles debe mostrar toast de error');
    assert(!copyToast.message.includes('inv_secret_abc'), 'toast de portapapeles no debe filtrar el enlace');

    // Expiración automática (inviteTtlMs = 180ms)
    await waitUntil(() => !root.textContent?.includes('Enlace de invitación'), 'enlace borrado automáticamente al caducar', 2000);
    reportPhase('invite_clipboard_expiry_ok');

    // 9. Desmontaje: limpia tokens, temporizador de invitación y descarta respuestas tardías
    const dkTok2 = root.querySelector('input[aria-label="Token de API"]') as HTMLInputElement;
    const cfTok2 = root.querySelector('input[aria-label="Token de Cloudflare"]') as HTMLInputElement;
    dkTok2.value = 'dk_unmount_secret';
    dkTok2.dispatchEvent(new Event('input', { bubbles: true }));
    cfTok2.value = 'cf_unmount_secret';
    cfTok2.dispatchEvent(new Event('input', { bubbles: true }));

    // Crear otra invitación y desmontar antes de que expire
    ipc.inviteDeferred = null;
    findButton(root, 'Invitar equipo').click();
    await waitUntil(() => !!ipc.inviteDeferred, 'segunda invitación en vuelo');
    ipc.inviteDeferred!.resolve({ id: 2, code: 'INV2', hostId: 'h1', hostFingerprint: 'fp', expiresAt: Date.now() + 300_000, link: 'filigranas://pair?token=inv_unmount_2' });
    await waitUntil(() => root.textContent?.includes('inv_unmount_2'), 'segunda invitación visible');

    // Lanzar refresh en vuelo y desmontar
    ipc.coolifyListMode = 'defer';
    ipc.coolifyListDeferred = [];
    findButton(root, 'Actualizar').click();
    await waitUntil(() => ipc.coolifyListDeferred.length === 1, 'refresh antes de desmontar');
    const lateCoolify = ipc.coolifyListDeferred[0]!;
    dispose();
    lateCoolify.resolve(ipc.coolifyInstances);
    await wait(240); // esperar más allá del TTL para asegurar que el timer fue limpiado sin errores
    assert(!document.body.textContent?.includes('dk_unmount_secret'), 'sin rastro de dkToken tras desmontar');
    assert(!document.body.textContent?.includes('cf_unmount_secret'), 'sin rastro de cfToken tras desmontar');
    assert(!document.body.textContent?.includes('inv_unmount_2'), 'sin rastro de enlace tras desmontar');
    reportPhase('unmount_cleanup_ok');

    await sendReport('PASS');
  } catch (err: any) {
    const detail = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('failed', err?.message || String(err));
    await sendReport(detail);
  }
})();
`;

const SEGURIDAD_PREFS_HARNESS_TSX = `
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const ipc = {
  legacyDeferred: [] as Deferred<any>[],
  sbxCalls: 0,
  sbxDeferred: null as Deferred<any> | null,
  updateCalls: 0,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string) => {
    switch (cmd) {
      case 'legacy_credentials_status': {
        const d = defer<any>();
        ipc.legacyDeferred.push(d);
        return await d.promise;
      }
      case 'sandbox_diagnostics': {
        ipc.sbxCalls++;
        ipc.sbxDeferred = defer<any>();
        return await ipc.sbxDeferred.promise;
      }
      case 'check_updates': {
        ipc.updateCalls++;
        return { available: false };
      }
      default:
        return null;
    }
  },
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(pred: () => boolean, label: string, timeoutMs = 6000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    if (pred()) return;
    await wait(20);
  }
  throw new Error('Timeout esperando: ' + label);
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}
function findButton(root: ParentNode, label: string): HTMLButtonElement {
  const btn = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
  if (!btn) throw new Error('No se encontró botón "' + label + '". Visibles: ' + [...root.querySelectorAll('button')].map(b => b.textContent?.trim()).join(' | '));
  return btn as HTMLButtonElement;
}

(async () => {
  try {
    const [{ render }, { RealSeguridad, RealPreferencias }, { appState }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/views/Conexiones.tsx'),
      import('/src/app/store.ts'),
    ]);

    const root = document.getElementById('root')!;
    let dispose = render(() => (
      <div>
        <section id="seg"><RealSeguridad /></section>
        <section id="prefs"><RealPreferencias /></section>
      </div>
    ), root);

    const seg = root.querySelector('#seg')!;
    const prefs = root.querySelector('#prefs')!;

    // 1. legacy_credentials_status: fallo redactado -> reintento -> carrera fuera de orden
    await waitUntil(() => ipc.legacyDeferred.length === 1, 'legacy #1 en vuelo');
    ipc.legacyDeferred[0]!.reject(new Error('fallo llavero Bearer secret_legacy_123'));
    await waitUntil(() => seg.textContent?.includes('No se pudo comprobar'), 'error de credenciales heredadas');
    assert(!seg.textContent?.includes('secret_legacy_123'), 'error de credenciales debe redactar Bearer');
    findButton(seg, 'Reintentar').click();
    await waitUntil(() => ipc.legacyDeferred.length === 2, 'legacy #2 en vuelo');
    // Forzar error en #2 para volver a mostrar Reintentar y disparar #3 mientras #2 ya terminó,
    // o mejor: disparar #2 -> falla -> #3 -> ok
    ipc.legacyDeferred[1]!.resolve({ affected: [], pending: [] });
    await waitUntil(() => seg.textContent?.includes('Todas en el llavero'), 'legacy listo');
    reportPhase('legacy_ok');

    // 2. sbx diagnostics: bloqueo doble clic, error explícito (NO 'Sin diagnosticar'), Reintentar -> éxito
    assert(seg.textContent?.includes('Sin diagnosticar'), 'estado inicial sbx sin diagnosticar');
    const diagBtn = findButton(seg, 'Diagnosticar');
    diagBtn.click();
    diagBtn.click();
    await waitUntil(() => ipc.sbxCalls === 1 && !!ipc.sbxDeferred, 'sbx #1 en vuelo una sola vez');
    assert(ipc.sbxCalls === 1, 'doble clic no debe duplicar sandbox_diagnostics');
    assert(seg.querySelector('[data-sbx-state="cargando"]') !== null, 'estado cargando explícito en sbx');

    ipc.sbxDeferred!.reject(new Error('sbx daemon caído ?token=sbx_leak_456'));
    await waitUntil(() => seg.querySelector('[data-sbx-state="error"]') !== null, 'estado error explícito en sbx');
    assert(!seg.textContent?.includes('Sin diagnosticar'), 'fallo de sbx nunca debe mostrarse como Sin diagnosticar');
    assert(!seg.textContent?.includes('sbx_leak_456'), 'error de sbx debe redactar ?token=');

    const retrySbx = findButton(seg, 'Reintentar');
    retrySbx.click();
    await waitUntil(() => ipc.sbxCalls === 2 && !!ipc.sbxDeferred, 'sbx #2 en vuelo');
    ipc.sbxDeferred!.resolve({ available: true, version: '0.9.1', reason: 'ok' });
    await waitUntil(() => seg.querySelector('[data-sbx-state="listo"]') !== null, 'sbx listo');
    assert(seg.textContent?.includes('Disponible · 0.9.1 · ok'), 'resumen de sbx tras éxito');
    reportPhase('sbx_ok');

    // 3. RealPreferencias: cambios de estado reactivos en appState
    const checkboxes = [...prefs.querySelectorAll('input[type="checkbox"]')] as HTMLInputElement[];
    assert(checkboxes.length === 3, 'RealPreferencias debe tener 3 interruptores');
    const initCalma = appState.calma;
    checkboxes[0]!.click();
    await waitUntil(() => appState.calma === !initCalma, 'toggle Calma');

    const initSound = appState.soundEnabled;
    checkboxes[1]!.click();
    await waitUntil(() => appState.soundEnabled === !initSound, 'toggle Sonido táctil');

    const initAutoComp = appState.autoComp;
    checkboxes[2]!.click();
    await waitUntil(() => appState.autoComp === !initAutoComp, 'toggle Composición adaptativa');

    findButton(prefs, 'Ceremonial').click();
    await waitUntil(() => appState.tempoPref === 'ceremonial', 'tempoPref ceremonial');
    findButton(prefs, 'Instrumental').click();
    await waitUntil(() => appState.tempoPref === 'instrumental', 'tempoPref instrumental');
    reportPhase('prefs_ok');

    // 4. Desmontaje con sbx y legacy en vuelo: respuestas tardías descartadas sin errores
    dispose();
    ipc.legacyDeferred = [];
    ipc.sbxDeferred = null;
    dispose = render(() => <RealSeguridad />, root);
    await waitUntil(() => ipc.legacyDeferred.length === 1, 'legacy tras remontaje');
    findButton(root, 'Diagnosticar').click();
    await waitUntil(() => !!ipc.sbxDeferred, 'sbx en vuelo antes de desmontar');
    const lateLeg = ipc.legacyDeferred[0]!;
    const lateSbx = ipc.sbxDeferred!;
    dispose();
    lateLeg.resolve({ affected: [], pending: ['stale'] });
    lateSbx.resolve({ available: false, version: null, reason: 'stale' });
    await wait(60);
    reportPhase('unmount_ok');

    await sendReport('PASS');
  } catch (err: any) {
    const detail = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('failed', err?.message || String(err));
    await sendReport(detail);
  }
})();
`;

const NAVIGATOR_HARNESS_TSX = `
let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async () => null,
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(pred: () => boolean, label: string, timeoutMs = 4000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    if (pred()) return;
    await wait(15);
  }
  throw new Error('Timeout esperando: ' + label);
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}

(async () => {
  try {
    const [{ createSignal }, { render }, { Navigator }] = await Promise.all([
      import('solid-js'),
      import('solid-js/web'),
      import('/src/next3/ui/Navigator.tsx'),
    ]);

    const root = document.getElementById('root')!;
    const [messages, setMessages] = createSignal<any[]>([]);
    const [visible, setVisible] = createSignal<[number, number]>([0, 0]);
    const jumped: string[] = [];

    const dispose = render(() => (
      <Navigator messages={messages()} visible={visible()} onJump={(id) => jumped.push(id)} />
    ), root);

    // 1. Lista vacía: NO debe pintar .thread-band
    assert(root.querySelector('.thread-band') === null, 'con messages vacío no debe renderizar .thread-band');
    reportPhase('empty_no_band_ok');

    // 2. Mensajes con m.at <= 0, texto vacío con permission y error, y visible fuera de rango / invertido
    setMessages([
      { id: 'm1', sessionId: 's1', role: 'user', author: 'Usuario', at: 0, text: 'Hola mundo' },
      {
        id: 'm2', sessionId: 's1', role: 'agent', author: 'Agente', at: -5, text: '',
        permission: { id: 'p1', action: 'Ejecutar migración SQL', target: 'db', risk: 'high', status: 'pending' },
      },
      {
        id: 'm3', sessionId: 's1', role: 'agent', author: 'Sistema', at: Number.NaN, text: '   ',
        error: { title: 'Fallo de compilación Rust', detail: 'cargo error' },
      },
    ]);
    setVisible([99, -10]); // invertido y fuera de rango

    await waitUntil(() => root.querySelectorAll('button.notch').length === 3, '3 muescas montadas');
    const band = root.querySelector('.thread-band') as HTMLElement | null;
    assert(band !== null, 'con mensajes debe existir .thread-band');
    assert(band!.style.top === '0%', 'top acotado a 0%, recibido: ' + band!.style.top);
    assert(band!.style.height === '100%', 'height acotado a 100% con min<=max, recibido: ' + band!.style.height);
    reportPhase('band_clamped_ok');

    const notches = [...root.querySelectorAll('button.notch')] as HTMLButtonElement[];
    // Respaldos en aria-label cuando m.text está vacío
    assert(notches[1]!.getAttribute('aria-label')?.includes('Ejecutar migración SQL'), 'aria-label debe usar permission.action');
    assert(notches[2]!.getAttribute('aria-label')?.includes('Fallo de compilación Rust'), 'aria-label debe usar error.title');

    // 3. Tooltip con teclado: focus abre, muestra respaldo y NO muestra hora 01:00 para at<=0; blur cierra
    notches[1]!.dispatchEvent(new FocusEvent('focus'));
    await waitUntil(() => !!root.querySelector('[role="tooltip"]'), 'tooltip abierto con focus');
    let tip = root.querySelector('[role="tooltip"]')!;
    assert(tip.textContent?.includes('Ejecutar migración SQL'), 'tooltip debe mostrar permission.action');
    const atText1 = tip.querySelector('.peek-at')?.textContent?.trim() ?? '';
    assert(!atText1.includes('01:00') && !atText1.includes('00:00'), 'm.at <= 0 no debe mostrar hora epoch ficticia: ' + atText1);

    notches[1]!.dispatchEvent(new FocusEvent('blur'));
    await waitUntil(() => !root.querySelector('[role="tooltip"]'), 'tooltip cerrado con blur');

    // 4. Tooltip con Escape
    notches[2]!.dispatchEvent(new FocusEvent('focus'));
    await waitUntil(() => !!root.querySelector('[role="tooltip"]'), 'tooltip abierto en m3');
    tip = root.querySelector('[role="tooltip"]')!;
    assert(tip.textContent?.includes('Fallo de compilación Rust'), 'tooltip debe mostrar error.title');
    const atText2 = tip.querySelector('.peek-at')?.textContent?.trim() ?? '';
    assert(!atText2.includes('01:00') && !atText2.includes('00:00'), 'm.at NaN no debe mostrar hora epoch ficticia: ' + atText2);

    notches[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitUntil(() => !root.querySelector('[role="tooltip"]'), 'tooltip cerrado con Escape');

    notches[0]!.click();
    assert(jumped.length === 1 && jumped[0] === 'm1', 'onJump recibe id del mensaje');
    reportPhase('keyboard_fallback_ok');

    dispose();
    await sendReport('PASS');
  } catch (err: any) {
    const detail = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('failed', err?.message || String(err));
    await sendReport(detail);
  }
})();
`;

const SPEC_HARNESS_TSX = `
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeSnap(project: string, opts: {
  mode: 'direct' | 'engineering';
  risk: 'standard' | 'critical';
  reqKey: string;
  reqTitle: string;
  criteriaCount: number;
  adrKey?: string;
  adrTitle?: string;
}) {
  return {
    workspace: {
      project,
      workspaceKey: 'main',
      mode: opts.mode,
      riskProfile: opts.risk,
      riskReason: '',
      updatedBy: 'user',
      updatedAt: 1,
      persisted: true,
    },
    contract: { id: 1, project, title: 'Contrato ' + project, activeRevisionId: 1, createdAt: 1, updatedAt: 1 },
    activeRevision: {
      id: 1, contractId: 1, parentRevisionId: null, revisionNo: 2, status: 'approved',
      intent: '', scopeIncluded: '', scopeExcluded: '', constraintsText: '', riskProfile: opts.risk,
      sourceRef: null, sourceHash: null, createdBy: 'user', approvedBy: 'user', approvedAt: 1, approvalReason: null, createdAt: 1,
    },
    revisions: [],
    requirements: [
      {
        id: 1, contractId: 1, revisionId: 1, reqKey: opts.reqKey, title: opts.reqTitle,
        description: '', reqType: 'functional', priority: 'P0', definitionStatus: 'approved',
        sourceAnchor: null,
        criteria: Array.from({ length: opts.criteriaCount }, (_, idx) => ({
          id: idx + 1, requirementId: 1, critKey: 'C-' + (idx + 1), description: 'd', kind: 'positive', required: true, verificationMethod: 'test',
        })),
        createdAt: 1,
      },
    ],
    decisions: opts.adrKey ? [
      {
        id: 1, contractId: 1, revisionId: 1, decisionKey: opts.adrKey, title: opts.adrTitle ?? 'Decisión',
        context: '', alternatives: '', decision: '', consequences: '', status: 'accepted',
        supersededBy: null, decidedBy: 'Arquitecto', decidedAt: 1, createdAt: 1,
      },
    ] : [],
    counters: {
      totalRevisions: 1, hasApprovedBaseline: true, totalRequirements: 1, approvedRequirements: 1,
      totalCriteria: opts.criteriaCount, requiredCriteria: opts.criteriaCount,
      acceptedDecisions: opts.adrKey ? 1 : 0, proposedDecisions: 0,
    },
  };
}

const snapA = makeSnap('/proj/a', {
  mode: 'engineering', risk: 'critical', reqKey: 'RF-A1', reqTitle: 'Requisito Proyecto A',
  criteriaCount: 2, adrKey: 'ADR-A1', adrTitle: 'Arquitectura A',
});
const snapB = makeSnap('/proj/b', {
  mode: 'direct', risk: 'standard', reqKey: 'RF-B1', reqTitle: 'Requisito Proyecto B',
  criteriaCount: 1,
});

const ipc = {
  snaps: { '/proj/a': snapA, '/proj/b': snapB } as Record<string, any>,
  deferProjectB: true,
  projBDeferred: null as Deferred<any> | null,
  projects: [] as any[],
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'engineering_snapshot': {
        if (args.project === '/proj/b' && ipc.deferProjectB) {
          ipc.projBDeferred = defer<any>();
          return await ipc.projBDeferred.promise;
        }
        return ipc.snaps[args.project] ?? null;
      }
      case 'get_workspace':
      case 'workspace':
      case 'workspace_snapshot':
        return { root: null, groups: [], projects: ipc.projects };
      case 'session_list':
      case 'sessions_list':
      case 'brain_search':
      case 'brain_inferences':
      case 'brain_memory_links':
      case 'list_dir':
      case 'local_services_list':
      case 'jev_decisions_list':
      case 'context_manifests_list':
      case 'design_list':
      case 'inbox_list':
      case 'providers_health':
        return [];
      case 'task_flow':
      case 'tasks_flow':
        return { tasks: [], plans: [] };
      case 'containers_list':
      case 'docker_containers_list':
        return { compose: [], linked: [], unlinked: [] };
      default:
        return null;
    }
  },
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(pred: () => boolean, label: string, timeoutMs = 4000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    if (pred()) return;
    await wait(15);
  }
  throw new Error('Timeout esperando: ' + label);
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}

(async () => {
  try {
    const [{ render }, { SpecView }, { appActions }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/views/Spec.tsx'),
      import('/src/app/store.ts'),
    ]);

    const root = document.getElementById('root')!;
    const dispose = render(() => <SpecView />, root);

    // Estado inicial null
    assert(root.textContent?.includes('Sin especificación viva'), 'estado vacío inicial');

    // Proyecto A: engineering + critical (badge de riesgo visible) + ADR
    await appActions.selectProject('/proj/a');
    await waitUntil(() => root.textContent?.includes('RF-A1'), 'proyecto A visible');
    assert(root.textContent?.includes('Ingeniería agéntica'), 'modo de proyecto A');
    assert(root.textContent?.includes('Crítico'), 'badge de riesgo crítico en proyecto A');
    assert(root.textContent?.includes('ADR-A1') && root.textContent?.includes('Arquitectura A'), 'ADR de proyecto A');
    assert(root.textContent?.includes('2 criterios'), 'conteo de criterios proyecto A');
    reportPhase('project_a_ok');

    // Cambio a Proyecto B mientras engineering_snapshot de B está en vuelo (store aún guarda snapA): NO debe filtrar datos de A
    const selB = appActions.selectProject('/proj/b');
    await waitUntil(() => !!ipc.projBDeferred, 'engineering_snapshot de B en vuelo');
    await waitUntil(() => root.textContent?.includes('Sin especificación viva'), 'cambio a proyecto B sin snapshot propio no debe filtrar A');
    assert(!root.textContent?.includes('RF-A1'), 'no debe mostrar requisitos de A al cambiar a B');
    reportPhase('stale_project_guard_ok');

    // Snapshot de Proyecto B llega: direct + standard (sin badge de riesgo), 1 criterio, sin ADRs
    ipc.projBDeferred!.resolve(snapB);
    await selB;
    await waitUntil(() => root.textContent?.includes('RF-B1'), 'proyecto B visible');
    assert(root.textContent?.includes('Desarrollo directo'), 'modo de proyecto B');
    assert(!root.querySelector('.warn'), 'en direct+standard no debe mostrar badge de riesgo');
    assert(root.querySelector('.fl-row .mono')?.textContent?.trim() === '1 criterio', 'singular correcto para 1 criterio');
    assert(!root.textContent?.includes('ADR-A1'), 'ADRs de A no deben persistir en B');
    reportPhase('project_b_ok');

    // Transición a null (loadWorkspace sin proyectos): estado vacío coherente aunque snapB quede residual en store
    ipc.projects = [];
    await appActions.loadWorkspace();
    await waitUntil(() => root.textContent?.includes('Sin especificación viva'), 'sin proyecto activo debe volver a estado vacío');
    assert(!root.textContent?.includes('RF-B1'), 'no debe mostrar requisitos residuales cuando activeProject es null');
    reportPhase('project_null_ok');

    dispose();
    await sendReport('PASS');
  } catch (err: any) {
    const detail = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('failed', err?.message || String(err));
    await sendReport(detail);
  }
})();
`;

test(
  'RealConexiones montado en Chromium real: error IPC vs vacío con Reintentar, carreras fuera de orden, bloqueo doble clic, error en revokeDevice, higiene/redacción de secretos, TTL y portapapeles de enlace Remote',
  { skip: !hasChromium(), timeout: 30_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: CONEXIONES_HARNESS_TSX,
      title: 'RealConexiones Mount Test',
      reportTimeoutMs: 20_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);

test(
  'RealSeguridad y RealPreferencias montados en Chromium real: sbx fallo vs éxito, bloqueo doble clic, redacción, cleanup al desmontar y preferencias reactivas',
  { skip: !hasChromium(), timeout: 30_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: SEGURIDAD_PREFS_HARNESS_TSX,
      title: 'RealSeguridad & RealPreferencias Mount Test',
      reportTimeoutMs: 20_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);

test(
  'Navigator montado en Chromium real: tooltip con teclado (focus/blur/Escape), lista vacía sin .thread-band, visible acotado, at<=0 sin 01:00 y respaldo permission/error',
  { skip: !hasChromium(), timeout: 30_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: NAVIGATOR_HARNESS_TSX,
      title: 'Navigator Mount Test',
      reportTimeoutMs: 15_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);

test(
  'SpecView montado en Chromium real: transición A -> B (sin fuga stale) -> null con requisitos, ADRs y badge de riesgo',
  { skip: !hasChromium(), timeout: 30_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: SPEC_HARNESS_TSX,
      title: 'SpecView Mount Test',
      reportTimeoutMs: 15_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);

test('redactarSecretos oculta tokens enviados, Bearer, ghp_/gho_/ghu_/ghr_ y parámetros ?token=', () => {
  const input = [
    'err mi_secreto_123',
    'Authorization: Bearer abcDEF123456.xyz',
    'ghp_1234567890abcdef',
    'gho_abcdef1234567890',
    'ghu_user1234567890',
    'ghr_refresh1234567',
    'https://host/pair?token=secret_qs_99&foo=1',
  ].join(' | ');
  const out = redactarSecretos(input, ['mi_secreto_123']);
  for (const leak of ['mi_secreto_123', 'abcDEF123456.xyz', 'ghp_1234567890abcdef', 'gho_abcdef1234567890', 'ghu_user1234567890', 'ghr_refresh1234567', 'secret_qs_99']) {
    assert.equal(out.includes(leak), false, `no debe filtrar ${leak}`);
  }
  assert.match(out, /Bearer \[secreto oculto\]/);
  assert.match(out, /\?token=\[secreto oculto\]&foo=1/);
});
