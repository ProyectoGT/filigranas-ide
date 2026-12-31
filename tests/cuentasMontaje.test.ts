import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const GITHUB_HARNESS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const ipcState = {
  accountMode: 'defer' as 'defer' | 'error' | 'null' | 'connected',
  accountDeferred: null as Deferred<any> | null,
  accountError: 'gh auth status timeout',
  accountValue: {
    login: 'octocat',
    name: 'Octo Cat',
    avatarUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    profileUrl: 'https://github.com/octocat',
  },
  statusCalls: 0,
  statusMode: 'null' as 'null' | 'defer' | 'complete',
  statusDeferred: null as Deferred<any> | null,
  startCode: 'ABCD-1234',
  cancelCalls: 0,
  logoutCalls: [] as string[],
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'github_account': {
        if (ipcState.accountMode === 'defer') {
          ipcState.accountDeferred = defer<any>();
          return await ipcState.accountDeferred.promise;
        }
        if (ipcState.accountMode === 'error') {
          throw new Error(ipcState.accountError);
        }
        if (ipcState.accountMode === 'connected') {
          return ipcState.accountValue;
        }
        return null;
      }
      case 'github_login_status': {
        ipcState.statusCalls++;
        if (ipcState.statusMode === 'defer') {
          ipcState.statusDeferred = defer<any>();
          return await ipcState.statusDeferred.promise;
        }
        if (ipcState.statusMode === 'complete') {
          return { state: 'complete' };
        }
        return null;
      }
      case 'github_login_start':
        return { state: 'waiting', code: ipcState.startCode };
      case 'github_login_cancel':
        ipcState.cancelCalls++;
        return null;
      case 'github_logout':
        ipcState.logoutCalls.push(String(args.login ?? ''));
        return null;
      case 'github_login_open':
      case 'github_profile_open':
        return null;
      default:
        return null;
    }
  },
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const waitUntil = createWaitUntil({ timeoutMs: 6000, intervalMs: 25 });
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
    reportPhase('imports_start');
    const [{ render }, { GithubCuenta }, { appState }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/views/Cuentas.tsx'),
      import('/src/app/store.ts'),
    ]);
    reportPhase('imports_done');

    const root = document.getElementById('root')!;
    let dispose = render(() => <GithubCuenta />, root);

    // 1. Estado comprobando
    await waitUntil(() => !!ipcState.accountDeferred, 'github_account inicial en vuelo');
    assert(root.querySelector('[data-github-state="checking"]'), 'debe empezar en estado checking');
    assert(root.textContent?.includes('Comprobando la cuenta'), 'debe mostrar texto de comprobación');
    assert(findButton(root, 'Comprobando…').disabled, 'botón Comprobando debe estar deshabilitado');
    reportPhase('checking_ok');

    // 2. Error explícito (NO confundido con desconectado)
    ipcState.accountDeferred!.reject(new Error('gh auth status timeout'));
    await waitUntil(() => !!root.querySelector('[data-github-state="error"]'), 'estado error explícito');
    assert(root.textContent?.includes('Error al consultar la cuenta'), 'debe indicar error de consulta');
    assert(!root.textContent?.includes('Desconectado'), 'un error de consulta no debe mostrarse como desconectado');
    assert(![...root.querySelectorAll('button')].some(b => b.textContent?.trim() === 'Conectar GitHub'), 'en error no debe mostrar Conectar GitHub');
    const alertEl = root.querySelector('[role="alert"]');
    assert(alertEl?.textContent?.includes('gh auth status timeout'), 'debe mostrar el mensaje de error real');
    const retryBtn = findButton(root, 'Reintentar');
    assert(!retryBtn.disabled, 'botón Reintentar debe estar habilitado');
    reportPhase('error_ok');

    // 3. Reintento -> desconectado
    ipcState.accountMode = 'null';
    retryBtn.click();
    await waitUntil(() => !!root.querySelector('[data-github-state="disconnected"]'), 'estado disconnected tras reintento');
    assert(root.textContent?.includes('Desconectado'), 'debe mostrar estado desconectado explícito');
    assert(!root.querySelector('[role="alert"]'), 'el error previo debe limpiarse tras reintento exitoso');
    const connectBtn = findButton(root, 'Conectar GitHub');
    assert(!connectBtn.disabled, 'botón Conectar GitHub debe estar habilitado');
    reportPhase('disconnected_ok');

    // 4. Login dispositivo con código + cancelación limpia que descarta status() tardío en vuelo
    ipcState.startCode = 'ABCD-1234';
    ipcState.statusMode = 'defer';
    ipcState.statusDeferred = null;
    connectBtn.click();
    await waitUntil(() => root.querySelector('output[aria-label="Código de GitHub"]')?.textContent?.trim() === 'ABCD-1234', 'código de dispositivo visible');
    assert(root.textContent?.includes('Esperando tu autorización'), 'debe indicar espera de autorización');

    // Esperar a que el polling real (1500ms) dispare github_login_status en vuelo
    await waitUntil(() => !!ipcState.statusDeferred, 'polling github_login_status en vuelo', 4000);
    const staleStatus = ipcState.statusDeferred!;

    const toastsBeforeCancel = appState.toasts.length;
    findButton(root, 'Cancelar').click();
    await waitUntil(() => ipcState.cancelCalls === 1 && !root.querySelector('.gh-code') && !findButton(root, 'Conectar GitHub').disabled, 'cancelación limpia');
    assert(!!findButton(root, 'Conectar GitHub'), 'vuelve a ofrecer Conectar GitHub tras cancelar');

    // Responder tarde al status() en vuelo tras haber cancelado: debe descartarse
    staleStatus.resolve({ state: 'waiting', code: 'STALE-9999' });
    await wait(120);
    assert(!root.querySelector('.gh-code'), 'respuesta tardía de status() tras cancelación no debe reabrir el panel de código');
    assert(!root.textContent?.includes('STALE-9999'), 'código obsoleto no debe aparecer en DOM');
    assert(appState.toasts.length === toastsBeforeCancel, 'no debe emitir toast por respuesta tardía');
    reportPhase('cancel_race_ok');

    // 5. Reconexión completa
    ipcState.startCode = 'EFGH-5678';
    ipcState.statusMode = 'complete';
    ipcState.accountMode = 'connected';
    findButton(root, 'Conectar GitHub').click();
    await waitUntil(() => root.querySelector('output[aria-label="Código de GitHub"]')?.textContent?.trim() === 'EFGH-5678', 'segundo código de dispositivo visible');

    await waitUntil(() => !!root.querySelector('[data-github-state="connected"]'), 'estado connected tras autorización', 4000);
    assert(root.textContent?.includes('Octo Cat') && root.textContent?.includes('@octocat'), 'debe mostrar la cuenta conectada');
    assert(!root.querySelector('.gh-code'), 'panel de código debe cerrarse al completar');
    assert(appState.toasts.some(t => t.message.includes('GitHub conectado como @octocat')), 'debe notificar la conexión');
    reportPhase('connected_ok');

    // 6. Confirmación en dos pasos de cierre de sesión
    const logoutBtn1 = findButton(root, 'Cerrar sesión');
    logoutBtn1.click();
    await waitUntil(() => findButton(root, 'Confirmar cierre').classList.contains('danger'), 'primer clic arma confirmación');
    assert(ipcState.logoutCalls.length === 0, 'primer clic no debe ejecutar logout todavía');

    ipcState.accountMode = 'null';
    findButton(root, 'Confirmar cierre').click();
    await waitUntil(() => ipcState.logoutCalls.length === 1 && !!root.querySelector('[data-github-state="disconnected"]'), 'segundo clic cierra sesión y recarga estado desconectado');
    assert(ipcState.logoutCalls[0] === 'octocat', 'logout debe recibir el login exacto');
    reportPhase('logout_ok');

    // 7. Limpieza al desmontar (timers de polling y armed + promesa pendiente)
    // 7a. Desmontar con polling activo
    ipcState.startCode = 'UNMT-0001';
    ipcState.statusMode = 'null';
    findButton(root, 'Conectar GitHub').click();
    await waitUntil(() => root.querySelector('output[aria-label="Código de GitHub"]')?.textContent?.trim() === 'UNMT-0001', 'código visible antes de desmontar');
    const statusCallsBeforeUnmount = ipcState.statusCalls;
    dispose();
    await wait(1750);
    assert(ipcState.statusCalls === statusCallsBeforeUnmount, 'el timer de polling debe cancelarse al desmontar');

    // 7b. Desmontar con armedTimer activo y cuenta pendiente
    ipcState.accountMode = 'connected';
    dispose = render(() => <GithubCuenta />, root);
    await waitUntil(() => !!root.querySelector('[data-github-state="connected"]'), 'segundo montaje conectado');
    findButton(root, 'Cerrar sesión').click();
    await waitUntil(() => !!findButton(root, 'Confirmar cierre'), 'armedTimer activo antes de desmontar');
    dispose();

    // 7c. Desmontar con github_account en vuelo y resolver después
    ipcState.accountMode = 'defer';
    ipcState.accountDeferred = null;
    dispose = render(() => <GithubCuenta />, root);
    await waitUntil(() => !!ipcState.accountDeferred, 'github_account pendiente antes de desmontar');
    const lateAcc = ipcState.accountDeferred!;
    dispose();
    lateAcc.resolve(ipcState.accountValue);
    await wait(80);
    reportPhase('cleanup_ok');

    await sendReport('PASS');
  } catch (err: any) {
    const detail = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('failed', err?.message || String(err));
    await sendReport(detail);
  }
})();
`;

const JEV_HARNESS_TSX = `
import { createWaitUntil } from '/tests/waitUntil.ts';
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const SECRET_FAIL = 'ts_live_SUPER_SECRET_ERR_999';
const SECRET_OK = 'ts_live_VALID_KEY_12345';

const ipcState = {
  statusMode: 'error' as 'error' | 'ok' | 'defer',
  statusDeferred: null as Deferred<any> | null,
  statusValue: {
    settings: { mode: 'local', policy: 'balanced', timeoutSecs: 3, model: null, lightModel: null },
    supported: true,
    service: 'Filigranas IDE TypeSafe',
    account: 'jev',
    codexModels: ['gpt-5-mini'],
    credential: 'missing_or_locked' as 'available' | 'missing_or_locked',
  },
  setCredentialCalls: [] as string[],
  failSetCredential: true,
  testResult: { authenticated: false, model: null as string | null, durationMs: 42, error: 'HTTP 401 unauthorized' as string | null },
  configureCalls: [] as any[],
  deleteCalls: 0,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'jev_status': {
        if (ipcState.statusMode === 'error') throw new Error('llavero del sistema bloqueado');
        if (ipcState.statusMode === 'defer') {
          ipcState.statusDeferred = defer<any>();
          return await ipcState.statusDeferred.promise;
        }
        return JSON.parse(JSON.stringify(ipcState.statusValue));
      }
      case 'jev_usage':
        return { tokens: 1250, costUsd: null };
      case 'jev_credential_set': {
        const key = String(args.key ?? '');
        ipcState.setCredentialCalls.push(key);
        if (ipcState.failSetCredential) {
          throw new Error('Fallo al guardar credencial ' + key + ' en llavero');
        }
        ipcState.statusValue.credential = 'available';
        return null;
      }
      case 'jev_test_connection':
        return { ...ipcState.testResult };
      case 'jev_configure': {
        ipcState.configureCalls.push(args.change);
        ipcState.statusValue.settings = {
          ...ipcState.statusValue.settings,
          mode: args.change.mode,
          policy: args.change.policy,
          timeoutSecs: args.change.timeoutSecs,
          lightModel: args.change.lightModel,
          model: args.change.mode === 'local' ? null : 'jev-latest',
        };
        return JSON.parse(JSON.stringify(ipcState.statusValue));
      }
      case 'jev_credential_delete':
        ipcState.deleteCalls++;
        ipcState.statusValue.credential = 'missing_or_locked';
        ipcState.statusValue.settings.mode = 'local';
        ipcState.statusValue.settings.model = null;
        return null;
      case 'providers_health':
        return [];
      case 'sandboxes_diagnostics':
        return null;
      case 'remote_server_status':
        return null;
      default:
        return null;
    }
  },
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const waitUntil = createWaitUntil({ timeoutMs: 6000, intervalMs: 25 });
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
    reportPhase('imports_start');
    const [{ render }, { JevAjustes }] = await Promise.all([
      import('solid-js/web'),
      import('/src/next3/views/Cuentas.tsx'),
    ]);
    reportPhase('imports_done');

    const root = document.getElementById('root')!;
    let dispose = render(() => <JevAjustes />, root);

    // 1. Error inicial explícito (no confundido con desactivado) -> reintento OK
    await waitUntil(() => !!root.querySelector('[data-jev-state="error"]'), 'estado error inicial de Jev');
    assert(root.querySelector('[role="alert"]')?.textContent?.includes('llavero del sistema bloqueado'), 'debe mostrar el error real de carga');
    assert(!root.textContent?.includes('Desactivado (política local)'), 'un error inicial no debe mostrarse como desactivado');
    ipcState.statusMode = 'ok';
    findButton(root, 'Reintentar').click();
    await waitUntil(() => root.textContent?.includes('Desactivado (política local)'), 'carga correcta tras reintento');
    assert(root.textContent?.includes('Sin configurar'), 'debe indicar credencial sin configurar');
    reportPhase('initial_retry_ok');

    // 2. Guardar clave con error que intenta devolver el secreto: limpia input y redacta secreto
    const keyInput = () => root.querySelector('input[aria-label="Clave de TypeSafe"]') as HTMLInputElement;
    keyInput().value = SECRET_FAIL;
    keyInput().dispatchEvent(new Event('input', { bubbles: true }));
    findButton(root, 'Guardar clave').click();
    assert(keyInput().value === '', 'el input de clave debe limpiarse inmediatamente al enviar');
    await waitUntil(() => !!root.querySelector('[role="alert"]'), 'alerta de fallo al guardar clave');
    assert(root.querySelector('[role="alert"]')?.textContent?.includes('[clave oculta]'), 'debe redactar el secreto si aparece en un error');
    assert(!document.body.textContent?.includes(SECRET_FAIL) && !document.body.innerHTML.includes(SECRET_FAIL), 'la clave fallida nunca debe aparecer en el DOM');

    // 2b. Guardar clave OK: limpia input, actualiza estado de credencial y nunca expone la clave
    ipcState.failSetCredential = false;
    keyInput().value = SECRET_OK;
    keyInput().dispatchEvent(new Event('input', { bubbles: true }));
    findButton(root, 'Guardar clave').click();
    assert(keyInput().value === '', 'el input de clave debe limpiarse inmediatamente tras guardar');
    await waitUntil(() => root.textContent?.includes('Guardada en el almacén seguro del sistema'), 'credencial marcada como disponible');
    assert(root.querySelector('[role="status"]')?.textContent?.includes('Clave guardada'), 'debe confirmar guardado de clave');
    assert(!document.body.textContent?.includes(SECRET_OK) && !document.body.innerHTML.includes(SECRET_OK), 'la clave guardada nunca debe exponerse en el DOM');
    reportPhase('save_key_ok');

    // 3. Probar conexión fallida y luego OK
    findButton(root, 'Probar conexión').click();
    await waitUntil(() => root.querySelector('[role="alert"]')?.textContent?.includes('Conexión fallida · HTTP 401 unauthorized'), 'error explícito de conexión');
    assert(root.textContent?.includes('Error de conexión · HTTP 401 unauthorized'), 'resumen de conexión debe reflejar el error real');

    ipcState.testResult = { authenticated: true, model: 'jev-latest', durationMs: 88, error: null };
    findButton(root, 'Probar conexión').click();
    await waitUntil(() => root.querySelector('[role="status"]')?.textContent?.includes('Conexión correcta · jev-latest · 88 ms'), 'conexión validada');
    assert(root.textContent?.includes('Conexión validada · jev-latest · 88 ms'), 'resumen de conexión debe reflejar validación');
    reportPhase('test_conn_ok');

    // 4. Cambiar modo con consentimiento explícito
    findButton(root, 'Activo').click();
    await waitUntil(() => !!root.querySelector('[data-jev-consent="required"]'), 'consentimiento requerido al pasar a Activo');
    assert(findButton(root, 'Guardar cambios').disabled, 'Guardar cambios debe permanecer deshabilitado sin consentimiento');
    const consentText = root.querySelector('label.consent')?.textContent ?? '';
    assert(consentText.includes('tramo de tamaño aproximado del contexto acumulado de cada sesión reutilizada'), 'el consentimiento enumera el tramo de contexto de las sesiones reutilizadas');
    assert(consentText.includes('si se ejecuta en paralelo') && consentText.includes('categoría de cantidad de archivos asignados'), 'el consentimiento enumera paralelismo y la categoría de cantidad de archivos');
    assert(consentText.includes('No se envían rutas') && consentText.includes('contenidos de archivos'), 'el consentimiento aclara que no envía rutas ni contenidos');
    const consentBox = root.querySelector('label.consent input[type="checkbox"]') as HTMLInputElement;
    consentBox.click();
    await waitUntil(() => !!root.querySelector('[data-jev-consent="granted"]'), 'consentimiento marcado');
    assert(!findButton(root, 'Guardar cambios').disabled, 'Guardar cambios se habilita con consentimiento');
    // RF-06: asesor T2 y límite diario configurables; un límite fuera de 1..100 deshabilita Guardar.
    (root.querySelector('[aria-label="Asesor T2"]') as HTMLInputElement).click();
    const dailyInput = root.querySelector('[aria-label="Consultas T2 al día"]') as HTMLInputElement;
    dailyInput.value = '0'; dailyInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await waitUntil(() => findButton(root, 'Guardar cambios').disabled, 'límite diario 0 rechazado en la UI');
    dailyInput.value = '7'; dailyInput.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await waitUntil(() => !findButton(root, 'Guardar cambios').disabled, 'límite diario 7 aceptado');
    findButton(root, 'Guardar cambios').click();
    await waitUntil(() => ipcState.configureCalls.length === 1 && root.querySelector('[role="status"]')?.textContent?.includes('Jev activado'), 'Jev activado tras consentimiento');
    assert(ipcState.configureCalls[0].mode === 'active' && ipcState.configureCalls[0].consent === true, 'jev_configure debe recibir mode=active y consent=true');
    assert(ipcState.configureCalls[0].advisor === true && ipcState.configureCalls[0].advisorDaily === 7, 'jev_configure debe recibir el asesor T2 y su límite diario');
    assert(root.textContent?.includes('Activo · jev-latest'), 'estado debe reflejar Activo y modelo');
    reportPhase('configure_ok');

    // 5. Eliminar credencial y degradación local limpia
    findButton(root, 'Eliminar').click();
    await waitUntil(() => ipcState.deleteCalls === 1 && root.textContent?.includes('Desactivado (política local)'), 'degradación local tras eliminar credencial');
    assert(root.textContent?.includes('Sin configurar'), 'credencial vuelve a sin configurar');
    assert(root.querySelector('[role="status"]')?.textContent?.includes('se aplica la política local'), 'mensaje de degradación local limpia');
    assert(findButton(root, 'Probar conexión').disabled && findButton(root, 'Eliminar').disabled, 'acciones de credencial deshabilitadas al eliminar');
    reportPhase('delete_degrade_ok');

    // 6. Guardia de desmontaje con status pendiente
    dispose();
    ipcState.statusMode = 'defer';
    ipcState.statusDeferred = null;
    dispose = render(() => <JevAjustes />, root);
    await waitUntil(() => !!ipcState.statusDeferred, 'jev_status en vuelo antes de desmontar');
    const lateStatus = ipcState.statusDeferred!;
    dispose();
    lateStatus.resolve(ipcState.statusValue);
    await wait(80);
    reportPhase('cleanup_ok');

    await sendReport('PASS');
  } catch (err: any) {
    const detail = 'FAIL: ' + (err?.stack || err?.message || String(err));
    reportPhase('failed', err?.message || String(err));
    await sendReport(detail);
  }
})();
`;

test(
  'GithubCuenta montado en Chromium real: 4 estados, error sin confundir con desconectado, cancelación con status tardío, reconexión, logout en dos pasos y cleanup',
  { skip: !hasChromium(), timeout: 90_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: GITHUB_HARNESS_TSX,
      title: 'GithubCuenta Mount Test',
      reportTimeoutMs: 20_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);

test(
  'JevAjustes montado en Chromium real: error inicial, clave oculta y limpieza de input, conexión fallida/OK, consentimiento explícito, borrado y degradación local',
  { skip: !hasChromium(), timeout: 90_000 },
  async () => {
    const result = await runBrainMountHarness({
      entrySource: JEV_HARNESS_TSX,
      title: 'JevAjustes Mount Test',
      reportTimeoutMs: 15_000,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);
