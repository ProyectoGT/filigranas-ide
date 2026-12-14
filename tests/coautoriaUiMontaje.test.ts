import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyIdentity,
  countPlaceholderIdentities,
  formatCoauthorTrailerValue,
  formatIpcError,
  isPlaceholderEmail,
  isValidEmail,
  isValidModelPattern,
  policyStatusMeta,
  summarizePreview,
  validateIdentityDraft,
} from '../src/next3/data/coautoria.ts';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

test('coautoria data: validación de identidades, marcadores .invalid (DEC-05) y selectores prohibidos (LAR-CA-02)', () => {
  assert.equal(isPlaceholderEmail('configura-claude@coautoria.invalid'), true);
  assert.equal(isPlaceholderEmail('CONFIGURA-CODEX@COAUTORIA.INVALID'), true);
  assert.equal(isPlaceholderEmail('claude@anthropic.example'), false);

  assert.equal(isValidEmail('modelo@ejemplo.org'), true);
  assert.equal(isValidEmail('sin-arroba.org'), false);
  assert.equal(isValidEmail('mal <correo>@ejemplo.org'), false);

  assert.equal(isValidModelPattern('*'), true);
  assert.equal(isValidModelPattern('claude-*'), true);
  assert.equal(isValidModelPattern('gpt-5.4'), true);
  assert.equal(isValidModelPattern('claude-*-opus'), false);
  assert.equal(isValidModelPattern('con espacio'), false);

  // Jev / TypeSafe nunca son coautores (LAR-CA-02)
  for (const selector of ['jev', 'TypeSafe', 'type-safe']) {
    const res = validateIdentityDraft({
      provider: selector,
      modelPattern: '*',
      displayName: '{model}',
      email: 'ok@ejemplo.org',
      enabled: true,
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.error, /LAR-CA-02/);
  }

  // No permite activar un marcador .invalid (DEC-05)
  const blockedPlaceholder = validateIdentityDraft({
    provider: 'claude',
    modelPattern: '*',
    displayName: '{model}',
    email: 'configura-claude@coautoria.invalid',
    enabled: true,
  });
  assert.equal(blockedPlaceholder.ok, false);
  if (!blockedPlaceholder.ok) assert.match(blockedPlaceholder.error, /DEC-05/);

  // Permite guardar marcador .invalid mientras esté desactivado
  const disabledPlaceholder = validateIdentityDraft({
    provider: '  Claude ',
    modelPattern: ' * ',
    displayName: ' {model} ',
    email: 'configura-claude@coautoria.invalid',
    enabled: false,
  });
  assert.equal(disabledPlaceholder.ok, true);
  if (disabledPlaceholder.ok) {
    assert.equal(disabledPlaceholder.normalized.provider, 'claude');
    assert.equal(disabledPlaceholder.normalized.enabled, false);
  }

  // Rechaza < o > en nombre visible
  const badName = validateIdentityDraft({
    provider: 'codex',
    modelPattern: '*',
    displayName: 'Codex <bad>',
    email: 'codex@ejemplo.org',
    enabled: true,
  });
  assert.equal(badName.ok, false);

  // Identidad configurada válida
  const valid = validateIdentityDraft({
    provider: 'Codex',
    modelPattern: 'gpt-5*',
    displayName: 'OpenAI {model}',
    email: 'codex-bot@ejemplo.org',
    enabled: true,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.normalized, {
      provider: 'codex',
      modelPattern: 'gpt-5*',
      displayName: 'OpenAI {model}',
      email: 'codex-bot@ejemplo.org',
      enabled: true,
    });
  }
});

test('coautoria data: clasificación, resumen de vista previa, estados de verificación y errores IPC', () => {
  const list = [
    { provider: 'claude', modelPattern: '*', displayName: '{model}', email: 'configura-claude@coautoria.invalid', enabled: false, isDefault: true },
    { provider: 'codex', modelPattern: '*', displayName: '{model}', email: 'codex@ejemplo.org', enabled: true, isDefault: false },
    { provider: 'gemini', modelPattern: '*', displayName: '{model}', email: 'gemini@ejemplo.org', enabled: false, isDefault: false },
  ];
  assert.equal(classifyIdentity(list[0]), 'placeholder');
  assert.equal(classifyIdentity(list[1]), 'active');
  assert.equal(classifyIdentity(list[2]), 'disabled');
  assert.equal(countPlaceholderIdentities(list), 1);

  assert.equal(
    formatCoauthorTrailerValue({ name: 'Claude Sonnet', email: 'claude@ejemplo.org' }),
    'Claude Sonnet <claude@ejemplo.org>',
  );

  const sum = summarizePreview({
    subject: 'feat: prueba',
    body: '',
    coauthors: [
      { name: 'claude (versión desconocida)', email: 'claude@ejemplo.org', provider: 'claude', model: null, modelKnown: false, files: ['src/a.ts'] },
    ],
    manualNoAi: false,
    needsHumanConfirmation: true,
    reasons: ['Falta procedencia en src/b.ts'],
    staged: ['src/a.ts', 'src/b.ts'],
    unattributed: ['src/b.ts'],
    message: 'feat: prueba\n\nCo-authored-by: claude (versión desconocida) <claude@ejemplo.org>\n',
  });
  assert.deepEqual(sum, {
    stagedCount: 2,
    coauthorCount: 1,
    unattributedCount: 1,
    hasUnknownModel: true,
    needsHumanConfirmation: true,
    manualNoAi: false,
    emptyStaged: false,
  });

  assert.equal(policyStatusMeta('conforme').tone, 'ok');
  assert.equal(policyStatusMeta('manual').tone, 'info');
  assert.equal(policyStatusMeta('pendiente').tone, 'warn');
  assert.equal(policyStatusMeta('incumple').tone, 'bad');

  assert.equal(formatIpcError(new Error('fallo real')), 'fallo real');
  assert.equal(formatIpcError('error plano'), 'error plano');
  assert.equal(formatIpcError(null, 'respaldo'), 'respaldo');
});

const HARNESS_TSX = `
// Instala window.__TAURI_INTERNALS__ ANTES de los import() dinámicos (patrón seguro en Windows CI).
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const PROJECT_A = '/tmp/proyecto-coautoria-a';
const PROJECT_B = '/tmp/proyecto-coautoria-b';

const DEFAULT_IDENTITIES = [
  {
    provider: 'claude',
    modelPattern: '*',
    displayName: '{model}',
    email: 'configura-claude@coautoria.invalid',
    enabled: false,
    isDefault: true,
  },
  {
    provider: 'codex',
    modelPattern: '*',
    displayName: '{model}',
    email: 'codex-autorizado@ejemplo.org',
    enabled: true,
    isDefault: false,
  },
];

const ipc = {
  identities: DEFAULT_IDENTITIES.map(x => ({ ...x })),
  identitiesFailOnce: true,
  saveFailOnce: true,
  saveDeferred: null as Deferred<any> | null,
  saveHoldNext: false,
  saveCalls: [] as any[],
  resetCalls: 0,
  previewFailNext: false,
  previewCalls: [] as any[],
  verifyCalls: [] as any[],
  verifyFailNext: false,
  hookCalls: [] as any[],
  hookInstallResult: {
    installed: true,
    path: '/tmp/proyecto-coautoria-a/.git/hooks/commit-msg',
    detail: 'Hook commit-msg gestionado instalado correctamente.',
  },
  holds: new Map<string, Deferred<any>>(),
  held: new Map<string, Deferred<any>>(),
};

function armHold(key: string) {
  ipc.holds.set(key, defer<any>());
}

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    const holdKey = cmd + ':' + (args.project ?? '');
    const hold = ipc.holds.get(holdKey);
    if (hold) {
      ipc.holds.delete(holdKey);
      ipc.held.set(holdKey, hold);
      return await hold.promise;
    }

    switch (cmd) {
      case 'delivery_coauthor_identities': {
        if (ipc.identitiesFailOnce) {
          ipc.identitiesFailOnce = false;
          throw new Error('sqlite busy leyendo identidades');
        }
        return ipc.identities.map(x => ({ ...x }));
      }
      case 'delivery_save_coauthor_identity': {
        ipc.saveCalls.push(args.identity);
        if (ipc.saveHoldNext) {
          ipc.saveHoldNext = false;
          ipc.saveDeferred = defer<any>();
          return await ipc.saveDeferred.promise;
        }
        if (ipc.saveFailOnce) {
          ipc.saveFailOnce = false;
          throw new Error('fallo IPC guardando identidad');
        }
        const incoming = { ...args.identity, isDefault: false };
        const idx = ipc.identities.findIndex(
          i => i.provider === incoming.provider && i.modelPattern === incoming.modelPattern,
        );
        if (idx >= 0) ipc.identities[idx] = incoming;
        else ipc.identities.push(incoming);
        return ipc.identities.map(x => ({ ...x }));
      }
      case 'delivery_reset_coauthor_identities': {
        ipc.resetCalls++;
        ipc.identities = [
          {
            provider: 'claude',
            modelPattern: '*',
            displayName: '{model}',
            email: 'configura-claude@coautoria.invalid',
            enabled: false,
            isDefault: true,
          },
          {
            provider: 'codex',
            modelPattern: '*',
            displayName: '{model}',
            email: 'configura-codex@coautoria.invalid',
            enabled: false,
            isDefault: true,
          },
        ];
        return ipc.identities.map(x => ({ ...x }));
      }
      case 'delivery_preview_coauthors': {
        ipc.previewCalls.push(args);
        if (ipc.previewFailNext) {
          ipc.previewFailNext = false;
          throw new Error('git diff --cached no disponible');
        }
        if (args.project === PROJECT_B) {
          return {
            subject: args.subject,
            body: args.body ?? '',
            coauthors: [
              {
                name: 'Codex B',
                email: 'codex-b@ejemplo.org',
                provider: 'codex',
                model: 'gpt-5.4',
                modelKnown: true,
                files: ['src/b-only.ts'],
              },
            ],
            manualNoAi: Boolean(args.manualNoAi),
            needsHumanConfirmation: false,
            reasons: [],
            staged: ['src/b-only.ts'],
            unattributed: [],
            message: args.subject + '\\n\\nCo-authored-by: Codex B <codex-b@ejemplo.org>\\n',
          };
        }
        if (args.manualNoAi) {
          return {
            subject: args.subject,
            body: args.body ?? '',
            coauthors: [],
            manualNoAi: true,
            needsHumanConfirmation: true,
            reasons: ['Hay procedencia de IA en los archivos staged; revisa antes de marcar manual sin IA.'],
            staged: ['src/a.ts', 'src/sin-origen.ts'],
            unattributed: ['src/sin-origen.ts'],
            message: args.subject + '\\n',
          };
        }
        return {
          subject: args.subject,
          body: args.body ?? '',
          coauthors: [
            {
              name: 'claude (versión desconocida)',
              email: 'claude-autorizado@ejemplo.org',
              provider: 'claude',
              model: null,
              modelKnown: false,
              files: ['src/a.ts'],
            },
          ],
          manualNoAi: false,
          needsHumanConfirmation: true,
          reasons: [
            'El modelo concreto de claude es desconocido (LAR-CA-01).',
            'Hay archivos en stage sin procedencia registrada (LAR-CA-05).',
          ],
          staged: ['src/a.ts', 'src/sin-origen.ts'],
          unattributed: ['src/sin-origen.ts'],
          message: args.subject + '\\n\\nCo-authored-by: claude (versión desconocida) <claude-autorizado@ejemplo.org>\\n',
        };
      }
      case 'delivery_verify_commit_policy': {
        ipc.verifyCalls.push(args);
        if (ipc.verifyFailNext) {
          ipc.verifyFailNext = false;
          throw new Error('objeto Git no encontrado');
        }
        if (args.rev === 'bad1234') {
          return {
            oid: 'bad1234abcdef',
            status: 'incumple',
            mode: 'native',
            coauthors: [],
            issues: ['Falta atribución verificable en el objeto Git (LAR-CA-08).'],
          };
        }
        return {
          oid: args.project === PROJECT_B ? 'bbbb9999' : 'aaaa1111',
          status: 'conforme',
          mode: 'ai',
          coauthors: ['Codex <codex-autorizado@ejemplo.org>'],
          issues: [],
        };
      }
      case 'delivery_coauthor_hook_install': {
        ipc.hookCalls.push(args);
        return { ...ipc.hookInstallResult };
      }
      default:
        return null;
    }
  },
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(pred: () => boolean, label: string, timeoutMs = 5000) {
  const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) {
    if (pred()) return;
    await wait(20);
  }
  throw new Error('Timeout esperando: ' + label);
}
function assertOk(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('ASSERT: ' + msg);
}
const testid = (id: string) => document.querySelector('[data-testid="' + id + '"]') as HTMLElement | null;

function setInput(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
function setCheckbox(el: HTMLInputElement, checked: boolean) {
  el.checked = checked;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
function channel(v: number) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function luminance(rgb: string) {
  const [r, g, b] = (rgb.match(/[0-9.]+/g) ?? []).map(Number);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a: string, b: string) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

(async () => {
  try {
    reportPhase('imports_start');
    const [{ createSignal }, { render }, { CoautoriaPanel }] = await Promise.all([
      import('solid-js'),
      import('solid-js/web'),
      import('/src/next3/ui/CoautoriaPanel.tsx'),
      import('/src/next3/styles.css'),
    ]);
    reportPhase('imports_done');

    const root = document.getElementById('root')!;
    const [project, setProject] = createSignal(PROJECT_A);
    let dispose = render(() => <CoautoriaPanel project={project()} />, root);

    // === 1. Identidades: error IPC -> Reintentar -> .invalid (DEC-05) vs configurada ===
    await waitUntil(() => !!testid('identities-error'), 'error inicial de identidades');
    assertOk(testid('identities-error')!.textContent!.includes('sqlite busy leyendo identidades'), 'muestra error real de identidades');
    testid('identities-retry-btn')!.click();
    await waitUntil(() => !!testid('coauthor-identities-table'), 'tabla de identidades tras reintento');
    assertOk(testid('identities-dec05-banner')!.textContent!.includes('.invalid'), 'banner explícito DEC-05 para marcadores .invalid');
    const claudeRow = document.querySelector('tr[data-identity-key="claude::*"]')!;
    const codexRow = document.querySelector('tr[data-identity-key="codex::*"]')!;
    assertOk(claudeRow.getAttribute('data-identity-status') === 'placeholder', 'claude marcado como placeholder .invalid');
    assertOk(codexRow.getAttribute('data-identity-status') === 'active', 'codex marcado como activo');

    // Intentar activar marcador .invalid sin cambiar correo: bloqueado por DEC-05 sin llamar IPC
    const saveCallsBefore = ipc.saveCalls.length;
    testid('identity-toggle-claude::*')!.click();
    await waitUntil(() => !!testid('identity-validation-error'), 'error validación DEC-05');
    assertOk(testid('identity-validation-error')!.textContent!.includes('DEC-05'), 'aviso DEC-05 explícito');
    assertOk(ipc.saveCalls.length === saveCallsBefore, 'no llama a saveIdentity al intentar activar .invalid');

    // Editar claude con correo válido -> fallo IPC -> Reintentar -> guardado + bloqueo busy anti doble clic
    testid('identity-edit-claude::*')!.click();
    setInput(testid('identity-email-input') as HTMLInputElement, 'claude-autorizado@ejemplo.org');
    setCheckbox(testid('identity-enabled-checkbox') as HTMLInputElement, true);
    testid('identity-save-btn')!.click();
    await waitUntil(() => !!testid('identity-action-error'), 'error IPC al guardar identidad');
    assertOk(testid('identity-action-error')!.textContent!.includes('fallo IPC guardando identidad'), 'muestra error IPC real');

    // Reintentar con retención para verificar bloqueo busy anti doble clic
    ipc.saveHoldNext = true;
    const retrySaveCountBefore = ipc.saveCalls.length;
    testid('identity-action-retry-btn')!.click();
    await waitUntil(() => !!ipc.saveDeferred, 'saveIdentity retenido');
    assertOk((testid('identity-save-btn') as HTMLButtonElement).disabled, 'botón guardar deshabilitado mientras busy');
    testid('identity-save-btn')!.click();
    assertOk(ipc.saveCalls.length === retrySaveCountBefore + 1, 'doble clic ignorado mientras busy');
    ipc.identities[0] = {
      provider: 'claude',
      modelPattern: '*',
      displayName: '{model}',
      email: 'claude-autorizado@ejemplo.org',
      enabled: true,
      isDefault: false,
    };
    ipc.saveDeferred!.resolve(ipc.identities.map(x => ({ ...x })));
    await waitUntil(() => !testid('identities-dec05-banner'), 'desaparece banner DEC-05 cuando no quedan .invalid');
    assertOk(document.querySelector('tr[data-identity-key="claude::*"]')!.getAttribute('data-identity-status') === 'active', 'claude pasa a activa');

    // Restablecer valores por defecto
    testid('identities-reset-btn')!.click();
    await waitUntil(() => ipc.resetCalls === 1 && !!testid('identities-dec05-banner'), 'reset restaura marcadores .invalid');
    assertOk(testid('identities-dec05-banner')!.textContent!.includes('2 identidades usan'), 'muestra 2 marcadores tras reset');
    reportPhase('identities_ok');

    // === 2. Vista previa staged: modelKnown=false, unattributed, manualNoAi, needsHumanConfirmation, error+retry ===
    await waitUntil(() => !!testid('preview-ready'), 'vista previa inicial cargada');
    assertOk(testid('preview-staged')!.textContent!.includes('src/a.ts'), 'muestra archivo staged');
    assertOk(!!document.querySelector('[data-model-known="false"]'), 'distingue explícitamente modelKnown=false');
    assertOk(testid('coauthor-model-unknown')!.textContent!.includes('Modelo desconocido'), 'etiqueta Modelo desconocido visible');
    assertOk(testid('preview-unattributed')!.textContent!.includes('src/sin-origen.ts'), 'muestra archivo unattributed');
    assertOk(testid('preview-human-confirmation')!.textContent!.includes('confirmación humana'), 'muestra needsHumanConfirmation');
    assertOk(testid('preview-reasons')!.textContent!.includes('LAR-CA-01'), 'muestra reasons');
    assertOk(testid('preview-message')!.textContent!.includes('Co-authored-by: claude (versión desconocida)'), 'muestra mensaje resultante');

    // Activar manualNoAi recarga la vista previa
    const previewCallsBeforeManual = ipc.previewCalls.length;
    setCheckbox(testid('preview-manual-no-ai-checkbox') as HTMLInputElement, true);
    await waitUntil(() => ipc.previewCalls.length > previewCallsBeforeManual && !!testid('preview-manual-badge'), 'vista previa recargada en manualNoAi');
    assertOk(ipc.previewCalls[ipc.previewCalls.length - 1].manualNoAi === true, 'envía manualNoAi=true al backend');
    assertOk(!testid('preview-message')!.textContent!.includes('Co-authored-by:'), 'manualNoAi no inventa trailers');

    // Error IPC en vista previa -> error real + Reintentar sin fabricar coautores
    ipc.previewFailNext = true;
    testid('preview-refresh-btn')!.click();
    await waitUntil(() => !!testid('preview-error'), 'error IPC en vista previa');
    assertOk(testid('preview-error')!.textContent!.includes('git diff --cached no disponible'), 'muestra error real de preview');
    assertOk(!testid('preview-ready'), 'no fabrica ni mantiene vista previa falsa en error');
    testid('preview-retry-btn')!.click();
    await waitUntil(() => !!testid('preview-ready'), 'reintento recupera vista previa');
    reportPhase('preview_ok');

    // === 3. Verificación post-commit y hook opcional con confirmación explícita ===
    testid('verify-commit-btn')!.click();
    await waitUntil(() => testid('verify-result')?.getAttribute('data-verify-status') === 'conforme', 'verificación HEAD conforme');
    assertOk(testid('verify-oid')!.textContent!.trim() === 'aaaa1111', 'muestra OID real');
    assertOk(testid('verify-mode')!.textContent!.includes('ai'), 'muestra modo');

    setInput(testid('verify-rev-input') as HTMLInputElement, 'bad1234');
    testid('verify-commit-btn')!.click();
    await waitUntil(() => testid('verify-result')?.getAttribute('data-verify-status') === 'incumple', 'verificación bad1234 incumple');
    assertOk(testid('verify-issues')!.textContent!.includes('LAR-CA-08'), 'muestra incidencias reales');

    // Hook: primer clic SOLO abre confirmación, nunca instala silenciosamente
    testid('hook-request-btn')!.click();
    await waitUntil(() => !!testid('hook-confirm-box'), 'cuadro de confirmación de hook visible');
    assertOk(ipc.hookCalls.length === 0, 'abrir confirmación no llama a installHook');
    testid('hook-confirm-btn')!.click();
    await waitUntil(() => testid('hook-outcome')?.getAttribute('data-hook-installed') === 'true', 'hook instalado tras confirmación');
    assertOk(ipc.hookCalls.length === 1 && ipc.hookCalls[0].consent === true, 'installHook recibe consent: true');
    assertOk(testid('hook-outcome-path')!.textContent!.includes('commit-msg'), 'muestra ruta del hook');
    assertOk(testid('hook-outcome-detail')!.textContent!.includes('instalado'), 'muestra detalle fiel');
    reportPhase('verify_and_hook_ok');

    // === 4. Aislamiento de proyecto A -> B -> A (CA-04) descartando respuestas tardías ===
    armHold('delivery_preview_coauthors:' + PROJECT_A);
    armHold('delivery_verify_commit_policy:' + PROJECT_A);
    armHold('delivery_coauthor_hook_install:' + PROJECT_A);

    testid('preview-refresh-btn')!.click();
    testid('verify-commit-btn')!.click();
    testid('hook-request-btn')!.click();
    await waitUntil(() => !!testid('hook-confirm-box'), 'confirmación hook en A');
    testid('hook-confirm-btn')!.click();

    await waitUntil(
      () =>
        ipc.held.has('delivery_preview_coauthors:' + PROJECT_A) &&
        ipc.held.has('delivery_verify_commit_policy:' + PROJECT_A) &&
        ipc.held.has('delivery_coauthor_hook_install:' + PROJECT_A),
      'las 3 peticiones de A retenidas en vuelo',
    );

    // Cambiar a proyecto B: debe limpiar estado anterior inmediatamente y cargar B
    setProject(PROJECT_B);
    await waitUntil(
      () => testid('coautoria-project')!.textContent!.trim() === PROJECT_B && !!testid('preview-ready') && testid('preview-staged')!.textContent!.includes('src/b-only.ts'),
      'proyecto B cargado con sus propios datos',
    );
    assertOk(!testid('verify-result'), 'verificación de A limpiada al cambiar a B');
    assertOk(!testid('hook-outcome'), 'resultado de hook de A limpiado al cambiar a B');

    // Resolver tarde las 3 peticiones de A: TODAS deben descartarse en B
    ipc.held.get('delivery_preview_coauthors:' + PROJECT_A)!.resolve({
      subject: 'STALE-A-PREVIEW',
      body: '',
      coauthors: [],
      manualNoAi: false,
      needsHumanConfirmation: false,
      reasons: [],
      staged: ['src/stale-from-a.ts'],
      unattributed: [],
      message: 'STALE-A-PREVIEW\\n',
    });
    ipc.held.get('delivery_verify_commit_policy:' + PROJECT_A)!.resolve({
      oid: 'STALE_A_OID',
      status: 'incumple',
      mode: 'native',
      coauthors: [],
      issues: ['STALE_A_ISSUE'],
    });
    ipc.held.get('delivery_coauthor_hook_install:' + PROJECT_A)!.resolve({
      installed: false,
      path: '/stale/a/hook',
      detail: 'STALE_A_HOOK',
    });
    await wait(80);
    assertOk(!document.body.textContent!.includes('STALE-A-PREVIEW'), 'preview tardía de A descartada en B');
    assertOk(!document.body.textContent!.includes('STALE_A_OID'), 'verifyCommit tardía de A descartada en B');
    assertOk(!document.body.textContent!.includes('STALE_A_HOOK'), 'installHook tardía de A descartada en B');
    assertOk(testid('preview-staged')!.textContent!.includes('src/b-only.ts'), 'B conserva su propia vista previa');

    // Volver a A (A -> B -> A)
    setProject(PROJECT_A);
    await waitUntil(
      () => testid('coautoria-project')!.textContent!.trim() === PROJECT_A && testid('preview-staged')?.textContent?.includes('src/a.ts') === true,
      'vuelta limpia a proyecto A',
    );
    assertOk(!testid('preview-staged')!.textContent!.includes('src/b-only.ts'), 'sin residuos de B al volver a A');
    reportPhase('isolation_aba_ok');

    // === 5. Contraste y render limpio en Claro / Noche / Negro intenso ===
    const panel = testid('coautoria-panel')!;
    for (const theme of ['claro', 'noche', 'negro'] as const) {
      document.documentElement.setAttribute('data-fil', theme);
      const cs = getComputedStyle(panel);
      const ratio = contrast(cs.color, cs.backgroundColor);
      assertOk(ratio >= 4.5, 'contraste insuficiente en tema ' + theme + ': ' + ratio.toFixed(2));
    }
    reportPhase('themes_contrast_ok');

    // === 6. Limpieza al desmontar con promesa en vuelo ===
    armHold('delivery_preview_coauthors:' + PROJECT_A);
    testid('preview-refresh-btn')!.click();
    await waitUntil(() => ipc.held.has('delivery_preview_coauthors:' + PROJECT_A), 'preview retenida antes de desmontar');
    dispose();
    ipc.held.get('delivery_preview_coauthors:' + PROJECT_A)!.resolve({
      subject: 'AFTER-UNMOUNT',
      body: '',
      coauthors: [],
      manualNoAi: false,
      needsHumanConfirmation: false,
      reasons: [],
      staged: [],
      unattributed: [],
      message: 'AFTER-UNMOUNT\\n',
    });
    await wait(60);
    reportPhase('unmount_ok');

    await sendReport('PASS');
  } catch (err: any) {
    reportPhase('failed', err?.message || String(err));
    await sendReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test(
  'CoautoriaPanel montado en Chromium real: identidades .invalid, vista previa staged, verificación post-commit, hook con consentimiento, carreras A→B→A y temas Claro/Noche/Negro',
  { skip: !hasChromium(), timeout: 45_000 },
  async () => {
    const result = await runBrainMountHarness({
      title: 'Coautoria Panel Mount Harness',
      entrySource: HARNESS_TSX,
      reportTimeoutMs: 25_000,
      rootHtml: '<div id="root"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);
