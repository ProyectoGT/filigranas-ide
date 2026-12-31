import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildApprovalPayload,
  classifyProviderCompatibility,
  extensionStatusBadge,
  filterExtensions,
  resolveProjectPolicy,
  shortDigest,
  summarizeSkills,
  validateImportInput,
  validateSettingsBudget,
} from '../src/next3/data/extensiones.ts';
import type { Extension, ExtensionPolicyCell } from '../src/ipc.ts';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const SAMPLE_EXT: Extension = {
  id: 'ext.mcp.docs',
  name: 'Docs MCP',
  version: '1.2.0',
  kind: 'mcp',
  description: 'Consulta documentación interna',
  source: { repo: 'org/docs-mcp', license: 'MIT', path: '.', commit: 'abc1234' },
  providers: { claude: 'direct', codex: 'adapted', agy: 'none', opencode: 'partial' },
  roles: ['senior', 'architect'],
  taskKinds: ['implementacion'],
  defaultPolicy: 'manual',
  permissions: ['mcp', 'net'],
  dependencies: [],
  budgetTokens: 1200,
  incompatible: [],
  optional: true,
  criteria: 'Solo cuando se pida',
  evidence: { kind: 'manual', detail: '' },
  files: [],
  entryTokens: 320,
  installed: true,
  enabled: true,
  approved: ['mcp'],
  pendingApproval: ['net'],
  digest: 'sha256:9f86d081884c7d659a2feaa0c55ad015',
  updateAvailable: '1.3.0',
  canRollback: true,
  error: null,
  inCatalog: true,
};

test('RF-11 lógica pura: compatibilidad por proveedor, aprobación ligada a digest, importación y políticas', () => {
  const compat = classifyProviderCompatibility(SAMPLE_EXT.providers);
  assert.deepEqual(
    compat.map(c => [c.key, c.level, c.tone]),
    [
      ['claude', 'direct', 'ok'],
      ['codex', 'adapted', 'ok'],
      ['agy', 'none', 'bad'],
      ['opencode', 'partial', 'warn'],
    ],
  );

  const payload = buildApprovalPayload(SAMPLE_EXT);
  assert.equal(payload.ok, true);
  if (payload.ok) {
    assert.equal(payload.id, 'ext.mcp.docs');
    assert.deepEqual(payload.permissions, ['net']);
    assert.equal(payload.digest, SAMPLE_EXT.digest);
  }

  const noDigest = buildApprovalPayload({ ...SAMPLE_EXT, digest: '   ' });
  assert.equal(noDigest.ok, false);

  const noPending = buildApprovalPayload({ ...SAMPLE_EXT, pendingApproval: [] });
  assert.equal(noPending.ok, false);

  assert.equal(shortDigest(SAMPLE_EXT.digest), 'sha256:9f86d0818');
  assert.equal(shortDigest(''), 'sin huella');

  assert.equal(validateImportInput({ source: '' }).ok, false);
  assert.equal(validateImportInput({ source: 'org/repo', reference: 'main branch' }).ok, false);
  assert.equal(validateImportInput({ source: 'org/repo', subpath: '../secreto' }).ok, false);
  assert.equal(validateImportInput({ source: 'org/repo', subpath: '/absoluta' }).ok, false);
  assert.deepEqual(
    validateImportInput({ source: ' org/repo ', reference: ' v1.0.0 ', subpath: ' skills/a ' }),
    { ok: true, source: 'org/repo', reference: 'v1.0.0', subpath: 'skills/a' },
  );

  const cells: ExtensionPolicyCell[] = [
    { ext: 'ext.mcp.docs', role: 'senior', policy: 'automatic', source: 'global' },
    { ext: 'ext.mcp.docs', role: 'architect', policy: 'disabled', source: 'project' },
  ];
  const resolved = resolveProjectPolicy(SAMPLE_EXT, cells);
  assert.equal(resolved.effective, 'disabled');
  assert.equal(resolved.projectOverride, 'disabled');
  assert.equal(resolved.sourceLabel, 'Proyecto');

  const inherited = resolveProjectPolicy(SAMPLE_EXT, [
    { ext: 'ext.mcp.docs', role: 'senior', policy: 'automatic', source: 'global' },
  ]);
  assert.equal(inherited.effective, 'automatic');
  assert.equal(inherited.projectOverride, 'inherit');
  assert.equal(inherited.sourceLabel, 'Global');

  assert.equal(extensionStatusBadge(SAMPLE_EXT).label, 'Pendiente de aprobar');
  assert.equal(extensionStatusBadge({ ...SAMPLE_EXT, error: 'integridad alterada' }).tone, 'bad');
  assert.equal(extensionStatusBadge({ ...SAMPLE_EXT, pendingApproval: [], enabled: false }).label, 'Desactivada');
  assert.equal(extensionStatusBadge({ ...SAMPLE_EXT, pendingApproval: [], enabled: true }).label, 'Activa');

  assert.equal(validateSettingsBudget('100').ok, false);
  assert.equal(validateSettingsBudget('abc').ok, false);
  assert.deepEqual(validateSettingsBudget('2400'), { ok: true, budget: 2400 });

  assert.equal(filterExtensions([SAMPLE_EXT], 'docs', 'pending').length, 1);
  assert.equal(filterExtensions([SAMPLE_EXT], 'docs', 'available').length, 0);

  const sk = summarizeSkills(
    [{ name: 'design-loop', description: 'Ciclo visual' }],
    [
      { skill: 'design-loop', role: 'designer', enabled: true, inherited: false },
      { skill: 'design-loop', role: 'senior', enabled: false, inherited: true },
    ],
  );
  assert.deepEqual(sk, [{ name: 'design-loop', description: 'Ciclo visual', activeRoles: 1, projectOverrides: 1 }]);
});

// Montaje real en Chromium headless: ExtensionesPanel en Ajustes (RF-11, CA-04, CA-07) + Contenedores (RF-21) + PermRow.
const HARNESS_TSX = `
const state = {
  failListOnce: true,
  emptyCatalog: false,
  delayPoliciesForAlfa: false,
  resolveAlfaPolicies: null as null | (() => void),
  holdEnable: false,
  resolveEnable: null as null | (() => void),
  holdContainerAction: false,
  resolveContainerAction: null as null | (() => void),
  ipcLog: [] as { cmd: string; args: any }[],
  containerActions: [] as { id: string; action: string }[],
  toasts: [] as { tone: string; title: string; detail?: string }[],
  extensions: [
    {
      id: 'ext.mcp.docs',
      name: 'Docs MCP',
      version: '1.2.0',
      kind: 'mcp',
      description: 'Consulta documentación interna',
      source: { repo: 'org/docs-mcp', license: 'MIT', path: '.', commit: 'abc1234' },
      providers: { claude: 'direct', codex: 'adapted', agy: 'none' },
      roles: ['senior'],
      taskKinds: ['implementacion'],
      defaultPolicy: 'manual',
      permissions: ['mcp', 'net'],
      dependencies: [],
      budgetTokens: 1200,
      incompatible: [],
      optional: true,
      criteria: 'Bajo demanda',
      evidence: { kind: 'manual', detail: '' },
      files: [],
      entryTokens: 320,
      installed: true,
      enabled: true,
      approved: ['mcp'],
      pendingApproval: ['net'],
      digest: 'sha256:digest-alfa-001',
      updateAvailable: '1.3.0',
      canRollback: true,
      error: null,
      inCatalog: true,
    },
  ] as any[],
  policiesByProject: {
    '/repo/alfa': [{ ext: 'ext.mcp.docs', role: 'senior', policy: 'automatic', source: 'project' }],
    '/repo/beta': [{ ext: 'ext.mcp.docs', role: 'senior', policy: 'disabled', source: 'project' }],
  } as Record<string, any[]>,
  settings: { budget: 2400, personal: 'direct' as 'direct' | 'all' },
  logs: [{ at: 1700000000, ext: 'ext.mcp.docs', action: 'install', detail: '1.2.0' }],
};

// Instrumentar setTimeout/clearTimeout para verificar limpieza en PermRow.
const origSetTimeout = window.setTimeout.bind(window);
const origClearTimeout = window.clearTimeout.bind(window);
const active4sTimers = new Set<number>();
let cleared4sTimers = 0;
(window as any).setTimeout = (fn: any, ms?: number, ...rest: any[]) => {
  const id = origSetTimeout(() => {
    active4sTimers.delete(id);
    if (typeof fn === 'function') fn(...rest);
  }, ms);
  if (ms === 4000) active4sTimers.add(id);
  return id;
};
(window as any).clearTimeout = (id?: number) => {
  if (typeof id === 'number' && active4sTimers.has(id)) {
    active4sTimers.delete(id);
    cleared4sTimers++;
  }
  return origClearTimeout(id);
};

// Instalar __TAURI_INTERNALS__ ANTES de cualquier import dinámico (patrón seguro Windows CI).
let cbId = 1;
(window as any).isTauri = true;
(window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
(window as any).__TAURI_INTERNALS__ = {
  metadata: {
    currentWindow: { label: 'main' },
    currentWebview: { label: 'main', windowLabel: 'main' },
  },
  convertFileSrc: (p: string) => p,
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    state.ipcLog.push({ cmd, args });
    switch (cmd) {
      case 'plugin:event|listen':
        return ++cbId;
      case 'plugin:event|unlisten':
        return null;
      case 'session_permission_mode_get':
        return 'ask';
      case 'session_permission_mode_set':
        return args.mode ?? 'ask';
      case 'extensions_list':
        if (state.failListOnce) {
          state.failListOnce = false;
          throw new Error('fallo simulado de lectura de extensiones');
        }
        if (state.emptyCatalog) return [];
        return state.extensions.map(x => ({ ...x, permissions: [...x.permissions], pendingApproval: [...x.pendingApproval], approved: [...x.approved], providers: { ...x.providers } }));
      case 'extensions_policies': {
        const proj = args.project ?? '';
        if (state.delayPoliciesForAlfa && proj === '/repo/alfa') {
          await new Promise<void>(r => { state.resolveAlfaPolicies = r; });
        }
        return (state.policiesByProject[proj] ?? []).map(c => ({ ...c }));
      }
      case 'capabilities_settings':
        if (typeof args.budget === 'number') state.settings.budget = args.budget;
        if (args.personal === 'direct' || args.personal === 'all') state.settings.personal = args.personal;
        return { ...state.settings };
      case 'extensions_log':
        return state.logs.map(l => ({ ...l }));
      case 'skills_list':
        return [{ name: 'design-loop', description: 'Ciclo visual' }];
      case 'skills_assignments':
        return [{ skill: 'design-loop', role: 'designer', enabled: true, inherited: false }];
      case 'extensions_approve': {
        const target = state.extensions.find(e => e.id === args.id);
        if (target && target.digest === args.digest) {
          target.approved = [...new Set([...target.approved, ...(args.permissions ?? [])])];
          target.pendingApproval = target.pendingApproval.filter((p: string) => !(args.permissions ?? []).includes(p));
        }
        return null;
      }
      case 'extensions_enable': {
        if (state.holdEnable) {
          await new Promise<void>(r => { state.resolveEnable = r; });
        }
        const target = state.extensions.find(e => e.id === args.id);
        if (target) target.enabled = Boolean(args.enabled);
        return null;
      }
      case 'extensions_import': {
        state.extensions.push({
          ...state.extensions[0],
          id: 'ext.imported.local',
          name: 'Importada Local',
          version: '0.1.0',
          pendingApproval: [],
          approved: [],
          permissions: [],
          updateAvailable: null,
          canRollback: false,
          digest: 'sha256:local-import-99',
        });
        return 'ext.imported.local';
      }
      case 'extensions_set_policy': {
        const proj = args.project ?? '';
        if (args.policy === null) {
          state.policiesByProject[proj] = [];
        } else {
          state.policiesByProject[proj] = [{ ext: args.ext, role: 'senior', policy: args.policy, source: 'project' }];
        }
        return null;
      }
      case 'extensions_rollback':
      case 'extensions_uninstall':
      case 'extensions_update':
      case 'extensions_install':
        return null;
      default:
        return null;
    }
  },
};

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const wait = (ms: number) => origSetTimeout.call ? new Promise(r => origSetTimeout(r, ms)) : Promise.resolve();
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(20);
  }
  throw new Error('Timeout: ' + msg);
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);
const sendReport = async (outcome: string) => {
  if (typeof (window as any).__brainReport === 'function') {
    await (window as any).__brainReport(outcome);
    return;
  }
  await fetch('/__brain_ui_report__', { method: 'POST', body: outcome }).catch(() => {});
};

(async () => {
  try {
    reportPhase('entry_started');
    await import('/src/next3/styles.css');
    const [
      { render },
      { createSignal },
      { createStore },
      { Ajustes },
      { Contenedores },
    ] = await Promise.all([
      import('solid-js/web'),
      import('solid-js'),
      import('solid-js/store'),
      import('/src/next3/views/Tools.tsx'),
      import('/src/next3/views/Contenedores.tsx'),
    ]);
    reportPhase('imports_done');

    const [projectId, setProjectId] = createSignal('/repo/alfa');
    const [theme, setTheme] = createSignal('noche');
    const [modes, setModes] = createStore<any>({ settings: 'modelos', container: 'c1' });
    const [w, setW] = createStore<any>({
      projects: [
        { id: '/repo/alfa', name: 'Alfa' },
        { id: '/repo/beta', name: 'Beta' },
      ],
      sessions: [
        { id: '101', projectId: '/repo/alfa', title: 'Sesión Alfa', agent: 'claude', state: 'idle' },
      ],
      agents: [],
      prs: [],
      containers: [
        { id: 'c1', projectId: '/repo/alfa', name: 'api-alfa', image: 'node:24', state: 'running', cpu: [42], mem: 128, memMax: 512, ports: ['3000'], uptime: 'up 2h' },
        { id: 'c2', projectId: '/repo/alfa', name: 'db-alfa', image: 'postgres:16', state: 'running', cpu: [10, 25], mem: 256, memMax: 1024, ports: ['5432'], uptime: 'up 2h' },
        { id: 'c3', projectId: '/repo/beta', name: 'web-beta', image: 'nginx', state: 'stopped', cpu: [12], mem: 64, memMax: 512, ports: ['80'], uptime: 'exited' },
      ],
      sync: { project: '/repo/alfa', docker: 'ok', dockerStatus: 'ok', dockerMessage: null },
    });

    const app: any = {
      real: true,
      w,
      setW,
      modes,
      setModes,
      theme,
      setTheme,
      projectId,
      project: () => w.projects.find((p: any) => p.id === projectId()),
      tool: () => 'ajustes',
      home: () => false,
      focus: () => false,
      openTool: () => {},
      openSession: () => {},
      toast: (t: any) => state.toasts.push(t),
      api: {
        containerAction: async (id: string, action: string) => {
          state.containerActions.push({ id, action });
          if (state.holdContainerAction) {
            await new Promise<void>(r => { state.resolveContainerAction = r; });
          }
        },
      },
    };

    const root = document.getElementById('root')!;
    const disposeAjustes = render(() => <Ajustes app={app} />, root);

    // === 1. RF-11: Pestaña Extensiones en Ajustes, separación error vs vacío y Reintentar ===
    const extTab = [...root.querySelectorAll('.set-nav button')].find(b => b.textContent?.trim() === 'Extensiones') as HTMLButtonElement | undefined;
    assert(extTab, 'Pestaña Extensiones presente en Ajustes');
    extTab.click();

    await waitUntil(() => !!root.querySelector('[data-ext-state="error"]'), 'Estado de error separado al fallar carga');
    assert(!root.querySelector('[data-ext-empty="true"]'), 'Error no debe mostrarse como catálogo vacío');

    const retryBtn = [...root.querySelectorAll('[data-ext-state="error"] button')].find(b => b.textContent?.trim() === 'Reintentar') as HTMLButtonElement | undefined;
    assert(retryBtn, 'Botón Reintentar presente en error');
    retryBtn.click();

    await waitUntil(() => !!root.querySelector('[data-ext-id="ext.mcp.docs"]'), 'Catálogo cargado tras Reintentar');
    assert(!!root.querySelector('[data-provider-compat="claude:direct"]'), 'Compatibilidad directa visible');
    assert(!!root.querySelector('[data-provider-compat="agy:none"]'), 'Incompatibilidad ACP/AGY visible');
    assert(!!root.querySelector('[data-ext-update="1.3.0"]'), 'updateAvailable visible');
    assert(root.textContent?.includes('Rollback disponible'), 'canRollback visible');
    assert(root.textContent?.includes('sha256:digest-al'), 'digest visible');
    reportPhase('ext_error_retry_ok');

    // === 2. Aprobación explícita ligada a digest con confirmación ===
    const approveBtn = root.querySelector<HTMLButtonElement>('[data-ext-approve="ext.mcp.docs"]');
    assert(approveBtn, 'Botón Aprobar permisos visible');
    approveBtn.click();
    await waitUntil(() => !!root.querySelector('[data-ext-confirm="approve"]'), 'Confirmación explícita de aprobación abierta');
    root.querySelector<HTMLButtonElement>('[data-ext-confirm-submit="approve"]')!.click();
    await waitUntil(
      () => state.ipcLog.some(x => x.cmd === 'extensions_approve' && x.args.id === 'ext.mcp.docs' && x.args.digest === 'sha256:digest-alfa-001' && x.args.permissions?.[0] === 'net'),
      'extensions_approve invocado con permisos pendientes y digest exacto',
    );
    await waitUntil(() => !root.querySelector('[data-ext-approve="ext.mcp.docs"]'), 'Pendiente limpiado tras aprobación');
    reportPhase('ext_approve_ok');

    // === 3. Importación con validación previa ===
    const sourceInput = root.querySelector<HTMLInputElement>('input[aria-label="Origen de extensión"]')!;
    const subInput = root.querySelector<HTMLInputElement>('input[aria-label="Subruta de extensión"]')!;
    const importBtn = [...root.querySelectorAll('section[aria-label="Importar extensión"] button[type="submit"]')][0] as HTMLButtonElement;
    sourceInput.value = 'org/skill-pack';
    sourceInput.dispatchEvent(new Event('input', { bubbles: true }));
    subInput.value = '../escapar';
    subInput.dispatchEvent(new Event('input', { bubbles: true }));
    importBtn.click();
    await waitUntil(() => !!root.querySelector('[data-ext-import-error="true"]'), 'Validación rechaza subpath con ..');
    assert(!state.ipcLog.some(x => x.cmd === 'extensions_import'), 'No se invoca extensions_import con entrada inválida');

    subInput.value = 'skills/demo';
    subInput.dispatchEvent(new Event('input', { bubbles: true }));
    importBtn.click();
    await waitUntil(
      () => state.ipcLog.some(x => x.cmd === 'extensions_import' && x.args.source === 'org/skill-pack' && x.args.subpath === 'skills/demo'),
      'extensions_import invocado tras validación correcta',
    );
    await waitUntil(() => !!root.querySelector('[data-ext-id="ext.imported.local"]'), 'Extensión importada reflejada tras recarga');
    reportPhase('ext_import_ok');

    // === 4. Selector de política por proyecto ===
    const policySelect = root.querySelector<HTMLSelectElement>('select[aria-label="Política de Docs MCP"]')!;
    assert(policySelect.value === 'automatic', 'Política inicial de Alfa es automatic');
    policySelect.value = 'mandatory';
    policySelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitUntil(
      () => state.ipcLog.some(x => x.cmd === 'extensions_set_policy' && x.args.project === '/repo/alfa' && x.args.ext === 'ext.mcp.docs' && x.args.policy === 'mandatory'),
      'extensions_set_policy invocado para Alfa',
    );
    await waitUntil(
      () => {
        const btn = [...root.querySelectorAll('[data-ext-id="ext.mcp.docs"] .ext-actions button')].find(b => b.textContent?.trim() === 'Desactivar') as HTMLButtonElement | undefined;
        return !!btn && !btn.disabled;
      },
      'Recarga tras setPolicy completada',
    );
    reportPhase('ext_policy_ok');

    // === 5. Bloqueo busy anti doble clic ===
    state.holdEnable = true;
    const enableBefore = state.ipcLog.filter(x => x.cmd === 'extensions_enable').length;
    const toggleBtn = [...root.querySelectorAll('[data-ext-id="ext.mcp.docs"] .ext-actions button')].find(b => b.textContent?.trim() === 'Desactivar') as HTMLButtonElement;
    assert(toggleBtn, 'Botón Desactivar presente');
    toggleBtn.click();
    toggleBtn.click();
    await wait(30);
    const enableDuring = state.ipcLog.filter(x => x.cmd === 'extensions_enable').length;
    assert(enableDuring === enableBefore + 1, 'Bloqueo busy impide doble clic en extensions_enable');
    state.holdEnable = false;
    state.resolveEnable?.();
    await waitUntil(() => [...root.querySelectorAll('[data-ext-id="ext.mcp.docs"] .ext-actions button')].some(b => b.textContent?.trim() === 'Activar'), 'Estado tras enable actualizado');
    reportPhase('ext_busy_ok');

    // === 6. Carrera A -> B -> A (CA-04): respuesta tardía de A no pisa B ===
    state.delayPoliciesForAlfa = true;
    // Forzar recarga en Alfa que quedará colgada
    const refreshBtn = [...root.querySelectorAll('.ext-head button')].find(b => b.textContent?.trim() === 'Actualizar') as HTMLButtonElement;
    refreshBtn.click();
    await waitUntil(() => state.resolveAlfaPolicies !== null, 'Carga de Alfa en vuelo');
    // Cambiar a Beta antes de que Alfa responda
    setProjectId('/repo/beta');
    await waitUntil(() => root.querySelector<HTMLSelectElement>('select[aria-label="Política de Docs MCP"]')?.value === 'disabled', 'Beta muestra su política disabled');
    // Resolver ahora la respuesta tardía de Alfa
    const resolveStaleAlfa = state.resolveAlfaPolicies!;
    state.resolveAlfaPolicies = null;
    state.delayPoliciesForAlfa = false;
    resolveStaleAlfa();
    await wait(60);
    assert(root.querySelector<HTMLSelectElement>('select[aria-label="Política de Docs MCP"]')?.value === 'disabled', 'Respuesta tardía de Alfa descartada; Beta mantiene disabled');
    // Volver a Alfa
    setProjectId('/repo/alfa');
    await waitUntil(() => root.querySelector<HTMLSelectElement>('select[aria-label="Política de Docs MCP"]')?.value === 'mandatory', 'Vuelta a Alfa restaura mandatory');
    reportPhase('ext_aba_ok');

    // === 7. PermRow: limpiar setTimeout al cambiar de modo y en onCleanup ===
    const permsTab = [...root.querySelectorAll('.set-nav button')].find(b => b.textContent?.trim() === 'Permisos') as HTMLButtonElement;
    permsTab.click();
    await waitUntil(() => root.textContent?.includes('Sesión Alfa'), 'Sección Permisos montada');
    const fullBtn = [...root.querySelectorAll('.set-row .seg-mini button')].find(b => b.textContent?.trim() === 'Control total') as HTMLButtonElement;
    const askBtn = [...root.querySelectorAll('.set-row .seg-mini button')].find(b => b.textContent?.trim() === 'Con autorización') as HTMLButtonElement;
    assert(fullBtn && askBtn, 'Botones de PermRow presentes');
    fullBtn.click();
    await waitUntil(() => fullBtn.textContent?.trim() === 'Confirmar', 'Control total armado');
    assert(active4sTimers.size === 1, 'Timer de armado de 4s activo');
    askBtn.click();
    await wait(20);
    assert(active4sTimers.size === 0 && cleared4sTimers >= 1, 'Timer de PermRow limpiado al pulsar otro modo');

    // Re-armar y desmontar Ajustes para verificar onCleanup
    fullBtn.click();
    await waitUntil(() => fullBtn.textContent?.trim() === 'Confirmar', 'Control total re-armado');
    assert(active4sTimers.size === 1, 'Timer activo antes de desmontar');
    disposeAjustes();
    assert(active4sTimers.size === 0, 'onCleanup limpia el timer de PermRow al desmontar');
    reportPhase('permrow_cleanup_ok');

    // === 8. RF-21: Contenedores (spark 1 punto, reset confirm en contenedor y proyecto, Reiniciar, busy + alive) ===
    root.innerHTML = '';
    setProjectId('/repo/alfa');
    setW('sync', 'project', '/repo/alfa');
    setModes('container', 'c1');
    const disposeCont = render(() => <Contenedores app={app} />, root);
    await wait(30);

    // 8.1 spark con 1 punto sin NaN
    const poly = root.querySelector('svg.spark polyline');
    const pts = poly?.getAttribute('points') ?? '';
    assert(pts.length > 0 && !pts.includes('NaN'), 'spark(1 punto) sin NaN: ' + pts);

    // 8.2 Botón Reiniciar junto a Detener en estado running
    const restartBtn = [...root.querySelectorAll('.cont-head button')].find(b => b.getAttribute('aria-label') === 'Reiniciar') as HTMLButtonElement | undefined;
    assert(restartBtn, 'Botón Reiniciar presente junto a Detener');
    restartBtn.click();
    await waitUntil(() => state.containerActions.some(a => a.id === 'c1' && a.action === 'restart'), 'Reiniciar invoca containerAction(c1, restart)');

    // 8.3 Reset de confirm al cambiar de contenedor
    const detenerBtn = [...root.querySelectorAll('.cont-head button')].find(b => b.getAttribute('aria-label') === 'Detener') as HTMLButtonElement;
    detenerBtn.click();
    await waitUntil(() => !!root.querySelector('.cont-head .pel'), 'Confirmación de Detener abierta');
    const c2Btn = [...root.querySelectorAll('.ht-lista button')].find(b => b.textContent?.includes('db-alfa')) as HTMLButtonElement;
    c2Btn.click();
    await waitUntil(() => !root.querySelector('.cont-head .pel'), 'confirm se reinicia al cambiar de contenedor');

    // 8.4 Reset de confirm al cambiar de proyecto A -> B
    const detenerC2 = [...root.querySelectorAll('.cont-head button')].find(b => b.getAttribute('aria-label') === 'Detener') as HTMLButtonElement;
    detenerC2.click();
    await waitUntil(() => !!root.querySelector('.cont-head .pel'), 'Confirmación abierta en Alfa');
    setProjectId('/repo/beta');
    setW('sync', 'project', '/repo/beta');
    await waitUntil(() => !root.querySelector('.cont-head .pel'), 'confirm se reinicia al cambiar de proyecto A -> B');

    // 8.5 Bloqueo busy anti doble clic + guarda alive tras unmount
    state.holdContainerAction = true;
    const beforeCalls = state.containerActions.length;
    const arrancarBtn = [...root.querySelectorAll('.cont-head button')].find(b => b.getAttribute('aria-label') === 'Arrancar') as HTMLButtonElement;
    assert(arrancarBtn, 'Botón Arrancar en Beta');
    arrancarBtn.click();
    arrancarBtn.click();
    await wait(25);
    assert(state.containerActions.length === beforeCalls + 1, 'Bloqueo busy impide doble clic en containerAction');
    const toastsBeforeUnmount = state.toasts.length;
    disposeCont();
    state.holdContainerAction = false;
    state.resolveContainerAction?.();
    await wait(40);
    assert(state.toasts.length === toastsBeforeUnmount, 'Guarda alive evita toast tras desmontar Contenedores');
    reportPhase('contenedores_ok');

    await sendReport('PASS');
  } catch (err) {
    await sendReport('FAIL: ' + (err instanceof Error ? (err.stack || err.message) : String(err)));
  }
})();
`;

test(
  'Chromium headless (RF-11, RF-21, CA-04, CA-07): ExtensionesPanel en Ajustes, Contenedores y PermRow',
  { skip: !hasChromium(), timeout: 60_000 },
  async () => {
    const res = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'Extensiones + Contenedores + PermRow Mount',
      reportTimeoutMs: 30_000,
      rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
    });
    assert.equal(res.outcome, 'PASS', formatMountDiagnostics(res));
  },
);
