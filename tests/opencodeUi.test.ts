import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createServer as createViteServer } from 'vite';
import solid from 'vite-plugin-solid';
import { EXECUTION_PROVIDERS } from '../src/providers.ts';
import { dispatchComposerSend, resolveEffortForSend } from '../src/app/domain/slashCommands.ts';

import { launch, probe } from './mountChromium.ts';

function hasChromium(): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

test('OpenCode está registrado como ejecutor y no como director/PM', () => {
  const oc = EXECUTION_PROVIDERS.find((p) => p.value === 'opencode');
  assert.ok(oc, 'OpenCode debe existir en EXECUTION_PROVIDERS');
  assert.equal(oc.label, 'OpenCode');
  assert.equal(oc.projectManager, false);
});

test('resolveEffortForSend resuelve valor ACP real para OpenCode sin sustituir a medium y preserva otros proveedores', () => {
  const opts = [{
    category: 'thought_level',
    currentValue: 'default',
    options: [
      { value: 'none', name: 'Sin razonamiento' },
      { value: 'default', name: 'Predeterminado' },
      { value: 'deep_think', name: 'Profundo' },
      { value: 'high', name: 'Alto' },
    ],
  }];
  assert.equal(resolveEffortForSend('opencode', 'default', opts), 'default');
  assert.equal(resolveEffortForSend('opencode', 'Predeterminado', opts), 'default');
  assert.equal(resolveEffortForSend('opencode', 'none', opts), 'none');
  assert.equal(resolveEffortForSend('opencode', 'Sin razonamiento', opts), 'none');
  assert.equal(resolveEffortForSend('opencode', 'Profundo', opts), 'deep_think');
  assert.equal(resolveEffortForSend('opencode', 'Alto', opts), 'high');
  assert.equal(resolveEffortForSend('opencode', 'Desconocido', opts), null);
  assert.equal(resolveEffortForSend('opencode', undefined, [{ category: 'thought_level', currentValue: '', options: [] }]), null);

  // Otros proveedores conservan el mapeo anterior
  assert.equal(resolveEffortForSend('claude', 'Medio', opts), 'medium');
  assert.equal(resolveEffortForSend('claude', 'default', opts), 'medium');
  assert.equal(resolveEffortForSend('codex', 'Alto', opts), 'high');
  assert.equal(resolveEffortForSend('agy', undefined, opts), 'medium');
});

test('dispatchComposerSend reevalúa esfuerzo tras ensureSession y no envía el Medio provisional previo', async () => {
  const drafts: Record<string, string> = { draft1: 'hola mundo' };
  const meta: Record<string, { effort?: string; engine?: string; model?: string }> = {
    draft1: { engine: 'claude', effort: 'Medio' },
    real42: { engine: 'opencode', effort: 'none', model: 'opencode/hy4-flash-free' },
  };
  const sent: { target: string; effort: string | null }[] = [];
  const ok = await dispatchComposerSend({
    sessionId: 'draft1',
    getDraft: (s) => drafts[s] ?? '',
    setDraft: (s, t) => { drafts[s] = t; },
    getChips: () => [],
    setChips: () => {},
    getSessionMeta: (s) => meta[s],
    setSendError: () => {},
    pendingSends: new Set(),
    ensureSession: async () => 'real42',
    sendToBackend: async (target, _text, effort) => {
      sent.push({ target, effort });
      return { ok: true };
    },
    onToast: () => {},
  });
  assert.equal(ok, true);
  assert.deepEqual(sent, [{ target: 'real42', effort: 'none' }]);
});

const VIRTUAL_HTML = '/__opencode_ui_test__.html';
const VIRTUAL_ENTRY = '/__opencode_ui_test__.tsx';

const HARNESS_HTML = `<!doctype html>
<html lang="es">
  <head><meta charset="utf-8" /><title>OpenCode SessionBar UI Test</title></head>
  <body>
    <div id="root"></div>
    <pre id="test-result">RUNNING</pre>
    <script type="module" src="${VIRTUAL_ENTRY}"></script>
  </body>
</html>`;

const HARNESS_TSX = `
import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const configFor = (model: string, effort: string) => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    currentValue: model,
    options: [
      { value: 'opencode/glm-5.3', name: 'GLM 5.3' },
      { value: 'opencode/hy4-flash-free', name: 'HY4 Flash Free' },
    ],
  },
  {
    id: 'effort',
    name: 'Reasoning',
    category: 'thought_level',
    currentValue: effort,
    options: model === 'opencode/hy4-flash-free'
      ? [{ value: 'none', name: 'Sin razonamiento' }, { value: 'deep_think', name: 'Profundo' }, { value: 'high', name: 'high' }, { value: 'default', name: 'default' }]
      : [{ value: 'low', name: 'low' }, { value: 'high', name: 'high' }, { value: 'max', name: 'max' }, { value: 'default', name: 'default' }],
  },
];

const ipcLog = {
  probes: [] as string[],
  creates: [] as { project: string; engine: string }[],
  setOptions: [] as { id: number; key: string; value: string }[],
  sends: [] as { id: number; text: string; effort: string | null; engine: string }[],
  retiredSessions: new Set<number>(),
  nextId: 100,
  sessionsByProject: {
    '/proj-a': [] as any[],
    '/proj-b': [] as any[],
  } as Record<string, any[]>,
  sessionState: {} as Record<number, { model: string; effort: string }>,
  probeUnknown: false,
  deferSetOption: null as Deferred<any> | null,
  deferNextSetOption: false,
  deferCreate: null as Deferred<void> | null,
  deferNextCreate: false,
};

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    switch (cmd) {
      case 'provider_probe': {
        ipcLog.probes.push(args.provider);
        if (args.provider === 'opencode') {
          return {
            id: 'opencode',
            connected: true,
            observedAt: Math.floor(Date.now() / 1000),
            message: 'Cuenta conectada mediante ACP',
            config: ipcLog.probeUnknown
              ? [{ id: 'model', name: 'Model', category: 'model', currentValue: '', options: [{ value: 'opencode/glm-5.3', name: 'GLM 5.3' }] }]
              : configFor('opencode/glm-5.3', 'default'),
            capabilities: { loadSession: true },
            quotaModel: null,
            quotaObservedAt: null,
          };
        }
        return { id: args.provider, connected: true, observedAt: 1, message: 'ok', config: null, capabilities: null, quotaModel: null, quotaObservedAt: null };
      }
      case 'provider_health':
        return [{
          id: 'opencode',
          connected: true,
          observedAt: Math.floor(Date.now() / 1000),
          message: 'Cuenta conectada mediante ACP',
          config: ipcLog.probeUnknown ? [] : configFor('opencode/glm-5.3', 'default'),
          capabilities: { loadSession: true },
          quotaModel: null,
          quotaObservedAt: null,
        }];
      case 'session_create': {
        ipcLog.creates.push({ project: args.project, engine: args.engine });
        if (ipcLog.deferNextCreate) {
          ipcLog.deferNextCreate = false;
          ipcLog.deferCreate = defer<void>();
          await ipcLog.deferCreate.promise;
        }
        const id = ++ipcLog.nextId;
        const created = { id, project: args.project, engine: args.engine, name: 'oc-' + id, title: 'OpenCode #' + id, providerSession: 'ses_' + id };
        ipcLog.sessionsByProject[args.project] = [...(ipcLog.sessionsByProject[args.project] ?? []), created];
        ipcLog.sessionState[id] = { model: 'opencode/glm-5.3', effort: 'default' };
        return { ...created, notice: null };
      }
      case 'session_list':
        return [...(ipcLog.sessionsByProject[args.project] ?? [])];
      case 'session_set_option': {
        ipcLog.setOptions.push({ id: args.id, key: args.key, value: args.value });
        if (ipcLog.deferNextSetOption) {
          ipcLog.deferNextSetOption = false;
          ipcLog.deferSetOption = defer<any>();
          return await ipcLog.deferSetOption.promise;
        }
        const cur = ipcLog.sessionState[args.id] ?? { model: 'opencode/glm-5.3', effort: 'default' };
        if (args.key === 'model') {
          if (!['opencode/glm-5.3', 'opencode/hy4-flash-free'].includes(args.value)) {
            throw new Error('esa opción no está disponible en este agente');
          }
          cur.model = args.value;
          cur.effort = 'default';
        } else if (args.key === 'effort') {
          const allowed = cur.model === 'opencode/hy4-flash-free' ? ['none', 'deep_think', 'high', 'default'] : ['low', 'high', 'max', 'default'];
          if (!allowed.includes(args.value)) throw new Error('variante no disponible');
          cur.effort = args.value;
        }
        if (args.key === 'model') ipcLog.retiredSessions.delete(args.id);
        ipcLog.sessionState[args.id] = cur;
        return configFor(cur.model, cur.effort);
      }
      case 'session_get_permission_mode':
        return 'ask';
      case 'session_permission_mode':
        return args.mode;
      case 'git_status':
        return { branch: 'main', dirty: false, ahead: 0, behind: 0, files: [] };
      case 'task_flow':
      case 'tasks_flow':
        return { tasks: [], plans: [], runs: {} };
      case 'brain_search':
      case 'brain_inferences':
      case 'brain_memory_links':
      case 'list_dir':
      case 'local_services_list':
      case 'jev_decisions_list':
      case 'context_manifests_list':
      case 'design_list':
      case 'inbox_list':
        return [];
      case 'containers_list':
      case 'docker_list':
      case 'docker_containers_list':
        return { compose: [], linked: [], unlinked: [] };
      case 'engineering_snapshot':
        return { requirements: [], decisions: [] };
      case 'h3_supervision_snapshot':
        return null;
      case 'session_history':
        return [];
      case 'session_send':
        if (ipcLog.retiredSessions.has(args.id)) {
          throw new Error('OpenCode no ofrece el modelo guardado opencode/retirado-free; no se envía el turno a otro modelo');
        }
        ipcLog.sends.push({ id: args.id, text: args.text, effort: args.effort ?? null, engine: args.expectedEngine });
        return null;
      default:
        return null;
    }
  },
};

function ok(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const resultEl = document.getElementById('test-result')!;
  try {
    localStorage.clear();
    const { appActions, appState } = await import('/src/app/store.ts');
    const cfg = await import('/src/next3/data/sessionConfig.ts');
    const { Composer } = await import('/src/next3/ui/Composer.tsx');

    await appActions.selectProject('/proj-a');

    const [activeSid, setActiveSid] = createSignal<string | null>(null);
    const fakeApp: any = {
      real: true,
      streams: {},
      focus: () => false,
      setFocus: () => {},
      tool: () => null,
      openTool: () => {},
      toast: () => {},
      sessionId: () => activeSid(),
      session: () => (activeSid() ? { id: activeSid(), agent: appState.sessions[activeSid()!]?.engine ?? 'opencode', state: appState.streamingBySession[activeSid()!] ? 'running' : 'idle' } : null),
      project: () => ({ id: appState.activeProject, path: appState.activeProject, branch: 'main' }),
    };

    const root = document.getElementById('root')!;
    render(() => <Composer app={fakeApp} />, root);
    await tick();

    async function typeAndSend(text: string) {
      const ta = root.querySelector('#composer-0') as HTMLTextAreaElement;
      ok(ta, 'Textarea del Composer debe existir');
      ta.value = text;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      await tick(15);
      const btn = root.querySelector('button.send:not(.stop)') as HTMLButtonElement;
      ok(btn && !btn.disabled, 'Botón Enviar debe estar habilitado');
      btn.click();
      await tick(60);
    }

    // 1. Elegir OpenCode en SessionBar descubre catálogo y variantes reales sin consumir prompts.
    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    const ocBtn = [...root.querySelectorAll('.sb-engines button')].find((b) => b.textContent?.trim() === 'OpenCode') as HTMLButtonElement;
    ok(ocBtn, 'Botón OpenCode debe aparecer en el selector');
    ocBtn.click();
    await tick(60);

    ok(ipcLog.probes.includes('opencode'), 'Debe sondear OpenCode por ACP sin prompt');
    ok(ipcLog.sends.length === 0, 'El descubrimiento no debe enviar ningún prompt');
    const modelTexts = [...root.querySelectorAll('.sb-list button')].map((b) => b.textContent?.trim() ?? '');
    ok(modelTexts.some((t) => t.includes('GLM 5.3')), 'Debe listar GLM 5.3 del proveedor');
    ok(modelTexts.some((t) => t.includes('HY4 Flash Free')), 'Debe listar HY4 Flash Free del proveedor');
    ok(root.textContent?.includes('no admite adjuntos de imagen'), 'Debe indicar limitación de imágenes en OpenCode');

    // Variantes reales de GLM 5.3 (low/high/max/default), nunca EFFORTS completo (sin Medio ni Muy alto).
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    const glmEfforts = [...root.querySelectorAll('.sb-list button')].map((b) => b.textContent?.trim() ?? '');
    ok(glmEfforts.includes('Bajo') && glmEfforts.includes('Alto') && glmEfforts.includes('Máximo') && glmEfforts.includes('default'), 'Debe mostrar variantes reales de GLM 5.3: ' + JSON.stringify(glmEfforts));
    ok(!glmEfforts.includes('Medio') && !glmEfforts.includes('Muy alto'), 'No debe usar EFFORTS completo como catálogo de OpenCode: ' + JSON.stringify(glmEfforts));

    // 2. Cambiar a otro modelo antes de crear sesión no asume las variantes de GLM 5.3.
    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    const hy4Btn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.includes('HY4 Flash Free')) as HTMLButtonElement;
    hy4Btn.click();
    await tick();
    ok((root.querySelector('.sb-effort span') as HTMLElement).textContent === 'Desconocido', 'Esfuerzo de modelo sin variantes descubiertas debe mostrarse como Desconocido');
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    ok(root.querySelectorAll('.sb-list button').length === 0, 'No debe inventar variantes para un modelo no consultado');
    ok(root.textContent?.includes('Variantes desconocidas'), 'Debe explicar que las variantes son desconocidas');

    // 3. Crear sesión con GLM 5.3 + Máximo y comprobar prevención de doble creación concurrente.
    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    const glmBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.includes('GLM 5.3')) as HTMLButtonElement;
    glmBtn.click();
    await tick();
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    const maxBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.trim() === 'Máximo') as HTMLButtonElement;
    maxBtn.click();
    await tick();

    ipcLog.deferNextCreate = true;
    const p1 = cfg.createConfigured();
    const p2 = cfg.createConfigured();
    ok(await p2 === null, 'Segunda creación concurrente debe bloquearse sin doble envío');
    ipcLog.deferCreate!.resolve();
    const made = await p1;
    ok(made && made.ready === true, 'Creación configurada de OpenCode debe quedar lista');
    ok(ipcLog.creates.length === 1 && ipcLog.creates[0].engine === 'opencode', 'Solo una creación en engine=opencode');
    ok(ipcLog.setOptions.some((o) => o.id === Number(made!.sid) && o.key === 'model' && o.value === 'opencode/glm-5.3'), 'Debe fijar model en OpenCode');
    ok(ipcLog.setOptions.some((o) => o.id === Number(made!.sid) && o.key === 'effort' && o.value === 'max'), 'Debe fijar effort=max en OpenCode');

    // 4. Variante ausente al crear sesión bloquea ready (no envía silenciosamente).
    setActiveSid(null);
    await tick();
    cfg.setNextChoice({ engine: 'opencode', model: 'opencode/hy4-flash-free', effort: 'Máximo' });
    const badVariant = await cfg.createConfigured();
    ok(badVariant && badVariant.ready === false, 'Variante ausente (max en hy4) debe devolver ready=false');

    // 5. Modelo retirado en sesión existente: envío desde Composer falla conservando borrador, y corregir en SessionBar permite enviar sin perder conversación.
    const retiredId = 777;
    const retiredSid = String(retiredId);
    ipcLog.retiredSessions.add(retiredId);
    ipcLog.sessionState[retiredId] = { model: 'opencode/glm-5.3', effort: 'default' };
    ipcLog.sessionsByProject['/proj-a'] = [
      ...ipcLog.sessionsByProject['/proj-a'],
      { id: retiredId, project: '/proj-a', engine: 'opencode', name: 'retirada', title: 'Conversación previa', providerSession: 'ses_777' },
    ];
    await appActions.selectProject('/proj-a');
    appActions.noteSessionModel(retiredSid, 'opencode/retirado-free');
    setActiveSid(retiredSid);
    await tick(40);

    ok((root.querySelector('.sb-model span') as HTMLElement).textContent?.includes('no disponible'), 'La barra debe marcar el modelo retirado como no disponible');
    // Intentar enviar desde Composer con modelo retirado: falla y conserva el borrador.
    await typeAndSend('mensaje con modelo retirado');
    ok((root.querySelector('#composer-0') as HTMLTextAreaElement).value === 'mensaje con modelo retirado', 'El borrador debe conservarse tras error por modelo retirado');

    (root.querySelector('.sb-model') as HTMLButtonElement).click();
    await tick();
    ok(root.textContent?.includes('ya no está disponible'), 'El menú debe mostrar aviso explícito de modelo retirado');
    const fixBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.includes('HY4 Flash Free')) as HTMLButtonElement;
    fixBtn.click();
    await tick(50);

    ok(activeSid() === retiredSid, 'Corregir modelo retirado conserva la misma sesión');
    ok(appState.modelBySession[retiredSid] === 'opencode/hy4-flash-free', 'Modelo efectivo actualizado a HY4 Flash Free');
    ok(!cfg.isModelUnavailable(retiredSid, 'opencode'), 'El aviso de no disponible desaparece tras corregir');
    ok((root.querySelector('.sb-effort span') as HTMLElement).textContent === 'default', 'Esfuerzo efectivo sincronizado a default tras cambiar de modelo');

    // 5b. Envío real desde Composer y cola con default, Sin razonamiento (value=none) y Profundo (value=deep_think).
    await typeAndSend('turno con default');
    const sentDefault = ipcLog.sends[ipcLog.sends.length - 1];
    ok(sentDefault && sentDefault.text === 'turno con default' && sentDefault.effort === 'default', 'Composer debe enviar effort=default sin convertirlo a medium: ' + JSON.stringify(sentDefault));

    // Encolar mientras responde con default y vaciar cola -> sigue enviando effort=default.
    await typeAndSend('cola con default');
    appActions.finishStream(retiredSid, true);
    await tick(60);
    const queuedDefault = ipcLog.sends[ipcLog.sends.length - 1];
    ok(queuedDefault && queuedDefault.text === 'cola con default' && queuedDefault.effort === 'default', 'Cola debe enviar effort=default: ' + JSON.stringify(queuedDefault));
    appActions.finishStream(retiredSid, false);
    await tick(20);

    // Elegir variante 'Sin razonamiento' (name != value 'none') y enviar normal + en cola.
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    const noneBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.trim() === 'Sin razonamiento') as HTMLButtonElement;
    ok(noneBtn, 'Variante Sin razonamiento debe aparecer');
    noneBtn.click();
    await tick(40);
    await typeAndSend('turno con none');
    const sentNone = ipcLog.sends[ipcLog.sends.length - 1];
    ok(sentNone && sentNone.text === 'turno con none' && sentNone.effort === 'none', 'Composer debe resolver Sin razonamiento -> none: ' + JSON.stringify(sentNone));
    await typeAndSend('cola con none');
    appActions.finishStream(retiredSid, true);
    await tick(60);
    const queuedNone = ipcLog.sends[ipcLog.sends.length - 1];
    ok(queuedNone && queuedNone.text === 'cola con none' && queuedNone.effort === 'none', 'Cola debe resolver Sin razonamiento -> none: ' + JSON.stringify(queuedNone));
    appActions.finishStream(retiredSid, false);
    await tick(20);

    // Elegir variante 'Profundo' (name != value 'deep_think') y enviar desde Composer.
    (root.querySelector('.sb-effort') as HTMLButtonElement).click();
    await tick();
    const deepBtn = [...root.querySelectorAll('.sb-list button')].find((b) => b.textContent?.trim() === 'Profundo') as HTMLButtonElement;
    ok(deepBtn, 'Variante Profundo debe aparecer');
    deepBtn.click();
    await tick(40);
    await typeAndSend('turno con deep_think');
    const sentDeep = ipcLog.sends[ipcLog.sends.length - 1];
    ok(sentDeep && sentDeep.text === 'turno con deep_think' && sentDeep.effort === 'deep_think', 'Composer debe resolver Profundo -> deep_think: ' + JSON.stringify(sentDeep));
    appActions.finishStream(retiredSid, false);
    await tick(20);

    // 5c. Esfuerzo desconocido en OpenCode envía effort=null (nunca medium) desde Composer y cola.
    const unknownId = 778;
    const unknownSid = String(unknownId);
    ipcLog.sessionsByProject['/proj-a'] = [
      ...ipcLog.sessionsByProject['/proj-a'],
      { id: unknownId, project: '/proj-a', engine: 'opencode', name: 'desc', title: 'Sin variante', providerSession: 'ses_778' },
    ];
    await appActions.selectProject('/proj-a');
    appActions.noteSessionModel(unknownSid, 'opencode/sin-variantes-aun');
    appActions.setSessionEffort(unknownSid, 'Desconocido');
    setActiveSid(unknownSid);
    await tick(30);
    await typeAndSend('turno desconocido');
    const sentUnknown = ipcLog.sends[ipcLog.sends.length - 1];
    ok(sentUnknown && sentUnknown.effort === null, 'Esfuerzo Desconocido en OpenCode debe enviar null, nunca medium: ' + JSON.stringify(sentUnknown));
    appActions.finishStream(unknownSid, false);
    await tick(20);

    // 5d. Otros proveedores (Claude) preservan su mapeo Medio -> medium en Composer y cola.
    const claudeId = 779;
    const claudeSid = String(claudeId);
    ipcLog.sessionsByProject['/proj-a'] = [
      ...ipcLog.sessionsByProject['/proj-a'],
      { id: claudeId, project: '/proj-a', engine: 'claude', name: 'claude-1', title: 'Claude', providerSession: 'c_779' },
    ];
    await appActions.selectProject('/proj-a');
    setActiveSid(claudeSid);
    await tick(30);
    await typeAndSend('turno claude');
    const sentClaude = ipcLog.sends[ipcLog.sends.length - 1];
    ok(sentClaude && sentClaude.engine === 'claude' && sentClaude.effort === 'medium', 'Claude debe conservar effort=medium: ' + JSON.stringify(sentClaude));
    await typeAndSend('cola claude');
    appActions.finishStream(claudeSid, true);
    await tick(60);
    const queuedClaude = ipcLog.sends[ipcLog.sends.length - 1];
    ok(queuedClaude && queuedClaude.engine === 'claude' && queuedClaude.effort === 'medium', 'Cola Claude debe conservar effort=medium: ' + JSON.stringify(queuedClaude));
    appActions.finishStream(claudeSid, false);
    setActiveSid(retiredSid);
    await tick(30);

    // 6. Respuesta tardía A -> B -> A no sobrescribe la identidad ni el estado nuevo.
    ipcLog.deferNextSetOption = true;
    const slowPick = cfg.pickModel(retiredSid, 'opencode', 'opencode/glm-5.3');
    await tick(20);
    await appActions.selectProject('/proj-b');
    await tick(20);
    await appActions.selectProject('/proj-a');
    setActiveSid(retiredSid);
    await tick(20);
    // Nueva selección más reciente en A:
    await cfg.pickEffort(retiredSid, 'Alto');
    // Ahora llega la respuesta tardía del primer cambio de modelo:
    ipcLog.deferSetOption!.resolve(configFor('opencode/glm-5.3', 'low'));
    await slowPick;
    await tick(20);
    ok(appState.modelBySession[retiredSid] === 'opencode/hy4-flash-free', 'Respuesta tardía A/B/A no debe pisar el modelo vigente');
    ok(appState.effortBySession[retiredSid] === 'Alto', 'Respuesta tardía A/B/A no debe pisar el esfuerzo vigente');

    // 7. Si OpenCode no revela modelo o esfuerzo actual, la barra etiqueta Desconocido.
    setActiveSid(null);
    await tick(20);
    ipcLog.probeUnknown = true;
    cfg.setNextChoice({ engine: 'opencode', model: null, effort: '' });
    await cfg.loadModels(null, 'opencode', true);
    await tick(30);
    ok((root.querySelector('.sb-model span') as HTMLElement).textContent === 'Desconocido', 'Modelo no revelado debe mostrarse como Desconocido');
    ok((root.querySelector('.sb-effort span') as HTMLElement).textContent === 'Desconocido', 'Esfuerzo no revelado debe mostrarse como Desconocido');

    resultEl.textContent = 'PASS';
    await fetch('/__opencode_ui_report__', { method: 'POST', body: 'PASS' }).catch(() => {});
  } catch (err: any) {
    const msg = 'FAIL: ' + (err?.stack || err?.message || String(err));
    resultEl.textContent = msg;
    await fetch('/__opencode_ui_report__', { method: 'POST', body: msg }).catch(() => {});
  }
})();
`;

test('SessionBar.tsx real con OpenCode en Chromium: catálogo, variantes reales, creación, variante ausente, modelo retirado y A->B->A',
  { skip: !hasChromium(), timeout: 45_000 }, async () => {
    let report = 'NO_REPORT';
    let reportResolve!: (v: string) => void;
    const reportDone = new Promise<string>((r) => { reportResolve = r; });

    const server = await createViteServer({
      configFile: false,
      root: process.cwd(),
      cacheDir: path.join(os.tmpdir(), 'filigranas-vite-opencode-ui-' + process.pid),
      logLevel: 'silent',
      plugins: [
        solid(),
        {
          name: 'opencode-ui-mount-harness',
          configureServer(srv) {
            srv.middlewares.use((req, res, next) => {
              if (req.url === VIRTUAL_HTML) {
                res.setHeader('content-type', 'text/html; charset=utf-8');
                res.end(HARNESS_HTML);
                return;
              }
              if (req.url === '/__opencode_ui_report__' && req.method === 'POST') {
                let body = '';
                req.on('data', (chunk) => { body += chunk; });
                req.on('end', () => {
                  report = body;
                  reportResolve(body);
                  res.writeHead(200).end('ok');
                });
                return;
              }
              next();
            });
          },
          resolveId(id) {
            if (id === VIRTUAL_ENTRY) return VIRTUAL_ENTRY;
            return null;
          },
          load(id) {
            if (id === VIRTUAL_ENTRY) return HARNESS_TSX;
            return null;
          },
        },
      ],
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null },
    });

    await server.listen();
    const addr = server.httpServer?.address();
    assert.ok(addr && typeof addr === 'object');
    const origin = `http://127.0.0.1:${addr.port}`;
    let browser: Awaited<ReturnType<typeof launch>> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      browser = await launch({ origins: [origin] });
      await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + VIRTUAL_HTML } });
      const outcome = await Promise.race([
        reportDone,
        new Promise<string>((_, rej) => {
          timer = setTimeout(() => rej(new Error('Timeout esperando resultado de SessionBar.tsx (último: ' + report + ')')), 15_000);
          timer.unref?.();
        }),
      ]);
      assert.equal(outcome, 'PASS', outcome);
    } finally {
      clearTimeout(timer);
      await browser?.close();
      await server.close();
    }
  });
