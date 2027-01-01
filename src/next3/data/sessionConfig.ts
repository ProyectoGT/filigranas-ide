// Proveedor, modelo, razonamiento y permisos de una conversación (modo real).
// Sin sesión abierta se guarda la elección y se aplica al crearla con el primer envío.
// Los modelos salen siempre del proveedor; la copia local sólo evita la lista vacía al arrancar.
import { createStore } from 'solid-js/store';
import { coordinator, providers, sessions, type AcpOption, type ProviderHealth } from '../../ipc';
import { EXECUTION_PROVIDERS, type ExecutionProvider } from '../../providers';
import { codexInfo, openCodexSession } from '../../app/codexSessions';
import { EFFORT_MAP, registerAcpOptionsLookup } from '../../app/domain/slashCommands';
import { appActions, appState } from '../../app/store';

export type PermMode = 'readonly' | 'ask' | 'auto' | 'full';
export type Model = { id: string; label: string; efforts?: string[] };
type Next = { engine: ExecutionProvider; model: string | null; effort: string; perm: PermMode | null };
type ThoughtCache = { id: string; options: { value: string; name: string }[]; current: string | null };

export const UNKNOWN_LABEL = 'Desconocido';

export const PERMS: [PermMode, string, string][] = [
  ['readonly', 'Solo lectura', 'Lee y responde; no modifica nada.'],
  ['ask', 'Con autorización', 'Pregunta antes de editar o ejecutar.'],
  ['auto', 'Automático', 'Edita dentro de la carpeta; pregunta por lo demás.'],
  ['full', 'Control total', 'Aprueba ediciones y órdenes simples del proyecto. Publicar, borrar y la red siguen preguntando.'],
];
export const EFFORTS = Object.keys(EFFORT_MAP);
const effortLabel = (v: string | null | undefined) => EFFORTS.find((k) => EFFORT_MAP[k] === v);
export const engineLabel = (id: string) => EXECUTION_PROVIDERS.find((p) => p.value === id)?.label ?? id;
export const supportsImages = (engine: string) => engine !== 'opencode';

const read = <T extends object>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) ?? '{}') }; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

// El nivel de permisos no se recuerda entre arranques: una elección amplia no debe heredarse sola.
const [next, setNext] = createStore<Next>({ ...read<Next>('fn3.nueva', { engine: 'claude', model: null, effort: 'Medio', perm: null }), perm: null });
const [catalog, setCatalog] = createStore<Record<string, Model[]>>(read('fn3.modelos', {}));
const [pinned, setPinned] = createStore<Record<string, string | null>>(read('fn3.fijados', {}));
const [acpHealth, setAcpHealth] = createStore<Record<string, ProviderHealth | undefined>>({});
const [acpBySession, setAcpBySession] = createStore<Record<string, AcpOption[] | undefined>>({});
const [effortsByModel, setEffortsByModel] = createStore<Record<string, ThoughtCache | undefined>>({});
const [projectPermByProject, setProjectPermByProject] = createStore<Record<string, PermMode>>({});
const [ui, setUi] = createStore<{ loading: boolean; projectPerm: PermMode }>({ loading: false, projectPerm: 'ask' });
export { next, ui };

let syncSeq = 0;
let contextEpoch = 0;
let createInFlight = false;
let permOwnerProject: string | null = null;
const loadSeq: Record<string, number> = {};
const optionSeq: Record<string, number> = {};

function formatAcpEffort(value: string, name?: string): string {
  return effortLabel(value) ?? (name && name.trim() ? name : value);
}

function sameSessionIdentity(sid: string, project: string | null, engine: string): boolean {
  const s = appState.sessions[sid];
  return appState.activeProject === project && !!s && s.project === project && s.engine === engine;
}

function recordOpencodeOptions(options: AcpOption[] | null | undefined, sid?: string) {
  if (!Array.isArray(options) || !options.length) return;
  if (sid) setAcpBySession(sid, options);
  const modelOpt = options.find((o) => o.category === 'model');
  const thoughtOpt = options.find((o) => o.category === 'thought_level');
  const mid = modelOpt?.currentValue?.trim();
  if (mid && thoughtOpt) {
    setEffortsByModel(`opencode:${mid}`, {
      id: thoughtOpt.id,
      options: thoughtOpt.options ?? [],
      current: thoughtOpt.currentValue?.trim() || null,
    });
  }
}

export function providerHealthOf(engine: string): ProviderHealth | undefined {
  return acpHealth[engine] ?? appState.providersHealth.find((h) => h.id === engine);
}

const providerConfig = (engine: string): AcpOption[] => {
  const local = acpHealth[engine]?.config;
  if (Array.isArray(local) && local.length) return local;
  const fromStore = appState.providersHealth.find((h) => h.id === engine)?.config;
  return Array.isArray(fromStore) ? fromStore : [];
};

const agyModel = () => providerConfig('agy').find((o) => o.category === 'model');

registerAcpOptionsLookup((sid) => {
  const thought = opencodeThoughtFor(sid);
  return thought ? [{ category: 'thought_level', currentValue: thought.current ?? '', options: thought.options }] : null;
});

function opencodeModelOpt(sid: string | null): AcpOption | undefined {
  if (sid) {
    const live = acpBySession[sid]?.find((o) => o.category === 'model');
    if (live) return live;
  }
  return providerConfig('opencode').find((o) => o.category === 'model');
}

function opencodeThoughtFor(sid: string | null): ThoughtCache | undefined {
  if (sid) {
    const live = acpBySession[sid]?.find((o) => o.category === 'thought_level');
    if (live) {
      return { id: live.id, options: live.options ?? [], current: live.currentValue?.trim() || null };
    }
  }
  const mid = currentModel(sid, 'opencode');
  if (mid && effortsByModel[`opencode:${mid}`]) return effortsByModel[`opencode:${mid}`];
  const pModel = providerConfig('opencode').find((o) => o.category === 'model');
  const pThought = providerConfig('opencode').find((o) => o.category === 'thought_level');
  const pMid = pModel?.currentValue?.trim() || null;
  if (pThought && (!mid || (pMid && mid === pMid))) {
    return { id: pThought.id, options: pThought.options ?? [], current: pThought.currentValue?.trim() || null };
  }
  return undefined;
}

export function setNextChoice(patch: Partial<Next>) {
  if (patch.engine && patch.engine !== next.engine) {
    const target = patch.engine;
    const defaultEffort = target === 'opencode' ? '' : (next.effort || 'Medio');
    setNext({ model: null, effort: defaultEffort, ...patch });
  } else {
    setNext(patch);
  }
  write('fn3.nueva', { engine: next.engine, model: next.model, effort: next.effort });
}

function remember(engine: string, list: Model[]) { if (list.length) { setCatalog(engine, list); write('fn3.modelos', catalog); } }
function pin(sid: string, model: string | null) { setPinned(sid, model); write('fn3.fijados', pinned); }

export function modelsOf(engine: string): Model[] {
  if (engine === 'agy') return agyModel()?.options.map((o) => ({ id: o.value, label: o.name })) ?? [];
  if (engine === 'opencode') {
    return opencodeModelOpt(null)?.options.map((o) => ({ id: o.value, label: o.name || o.value })) ?? [];
  }
  if (catalog[engine]?.length) return catalog[engine];
  return engine === 'codex' ? (appState.jevStatus?.codexModels ?? []).map((id) => ({ id, label: id })) : [];
}

export const modelOf = (sid: string | null) => (sid ? pinned[sid] ?? null : next.model);

function currentModel(sid: string | null, engine?: string): string | null {
  const eng = engine ?? (sid ? appState.sessions[sid]?.engine ?? 'claude' : next.engine);
  if (eng === 'opencode') {
    if (sid) {
      const live = acpBySession[sid]?.find((o) => o.category === 'model')?.currentValue?.trim();
      if (live) return live;
      return pinned[sid] || appState.modelBySession[sid] || opencodeModelOpt(sid)?.currentValue?.trim() || null;
    }
    return next.model || opencodeModelOpt(null)?.currentValue?.trim() || null;
  }
  return modelOf(sid) ?? (sid ? appState.modelBySession[sid] || null : null);
}

export function isModelUnavailable(sid: string | null, engine: string): boolean {
  if (engine !== 'opencode') return false;
  const id = currentModel(sid, 'opencode');
  if (!id) return false;
  const list = modelsOf('opencode');
  return list.length > 0 && !list.some((m) => m.id === id);
}

export function modelLabel(sid: string | null, engine: string): string {
  const id = currentModel(sid, engine);
  if (engine === 'opencode') {
    if (!id) return UNKNOWN_LABEL;
    const found = modelsOf('opencode').find((m) => m.id === id);
    if (found) return found.label;
    return isModelUnavailable(sid, 'opencode') ? `${id} (no disponible)` : id;
  }
  return id ? modelsOf(engine).find((m) => m.id === id)?.label ?? id : 'Modelo predeterminado';
}

/** Niveles de razonamiento que admite el modelo elegido. */
export function effortsOf(sid: string | null, engine: string): string[] {
  if (engine === 'opencode') {
    const thought = opencodeThoughtFor(sid);
    if (!thought || !thought.options.length) return [];
    return thought.options.map((o) => formatAcpEffort(o.value, o.name));
  }
  const id = currentModel(sid, engine);
  const own = modelsOf(engine).find((m) => m.id === id)?.efforts ?? (sid && engine === 'codex' ? codexInfo(sid)?.efforts : undefined);
  const list = own?.length ? EFFORTS.filter((k) => own.includes(EFFORT_MAP[k])) : EFFORTS;
  return list.length ? list : EFFORTS;
}

function opencodeEffortValue(sid: string | null, labelOrValue: string): { id: string; value: string } | null {
  const thought = opencodeThoughtFor(sid);
  if (!thought) return null;
  const match = thought.options.find(
    (o) => formatAcpEffort(o.value, o.name) === labelOrValue || o.value === labelOrValue || o.name === labelOrValue,
  );
  return match ? { id: thought.id, value: match.value } : null;
}

export function effortOf(sid: string | null, engine?: string): string {
  const eng = engine ?? (sid ? appState.sessions[sid]?.engine ?? 'claude' : next.engine);
  if (eng === 'opencode') {
    const thought = opencodeThoughtFor(sid);
    if (sid) {
      if (thought?.current) {
        const match = thought.options.find((o) => o.value === thought.current);
        return formatAcpEffort(thought.current, match?.name);
      }
      const saved = appState.effortBySession[sid];
      if (saved && saved !== UNKNOWN_LABEL) return saved;
      return UNKNOWN_LABEL;
    }
    if (next.effort) return next.effort;
    if (thought?.current) {
      const match = thought.options.find((o) => o.value === thought.current);
      return formatAcpEffort(thought.current, match?.name);
    }
    return UNKNOWN_LABEL;
  }
  return sid ? appState.effortBySession[sid] ?? effortLabel(appState.sessions[sid]?.effort) ?? 'Medio' : next.effort;
}

export function isEffortUnavailable(sid: string | null, engine: string): boolean {
  if (engine !== 'opencode') return false;
  const cur = effortOf(sid, 'opencode');
  if (!cur || cur === UNKNOWN_LABEL) return false;
  const list = effortsOf(sid, 'opencode');
  return list.length > 0 && !list.includes(cur);
}

export async function pickEffort(sid: string | null, effort: string) {
  const eng = sid ? appState.sessions[sid]?.engine ?? 'claude' : next.engine;
  if (eng !== 'opencode') {
    if (sid) appActions.setSessionEffort(sid, effort);
    else setNextChoice({ effort });
    return;
  }
  if (!sid) {
    setNextChoice({ effort });
    return;
  }
  const resolved = opencodeEffortValue(sid, effort);
  if (!resolved) {
    appActions.pushToast(`La variante «${effort}» no está disponible para el modelo actual de OpenCode.`, 'error');
    return;
  }
  const project = appState.activeProject;
  const epoch = contextEpoch;
  const seq = (optionSeq[sid] = (optionSeq[sid] ?? 0) + 1);
  try {
    const opts = await sessions.setOption(Number(sid), resolved.id, resolved.value);
    if (contextEpoch !== epoch || optionSeq[sid] !== seq || !sameSessionIdentity(sid, project, 'opencode')) return;
    recordOpencodeOptions(opts, sid);
    const updatedThought = opts.find((o) => o.category === 'thought_level');
    const effVal = updatedThought?.currentValue?.trim();
    const effOpt = updatedThought?.options.find((o) => o.value === effVal);
    appActions.setSessionEffort(sid, effVal ? formatAcpEffort(effVal, effOpt?.name) : UNKNOWN_LABEL);
  } catch (e) {
    if (contextEpoch !== epoch || optionSeq[sid] !== seq || !sameSessionIdentity(sid, project, 'opencode')) return;
    appActions.pushToast(`No se pudo cambiar el razonamiento: ${e}`, 'error');
  }
}

/** Lee del núcleo lo que muestra la barra al abrir una conversación (o al quedarse sin ninguna). */
export async function syncBar(sid: string | null) {
  const project = appState.activeProject;
  const epoch = ++contextEpoch;
  const seq = ++syncSeq;
  if (permOwnerProject !== project && next.perm !== null) {
    setNext('perm', null);
    permOwnerProject = project;
  }
  if (sid) {
    const eng = appState.sessions[sid]?.engine ?? 'claude';
    if (eng !== 'opencode' && !appState.effortBySession[sid]) appActions.setSessionEffort(sid, effortOf(sid, eng));
    await appActions.loadPermissionMode(sid);
    return;
  }
  if (!project) {
    setUi('projectPerm', 'ask');
    return;
  }
  setUi('projectPerm', projectPermByProject[project] ?? 'ask');
  try {
    const mode = await sessions.getPermissionMode(null, project) as PermMode;
    if (contextEpoch !== epoch || syncSeq !== seq || appState.activeProject !== project) return;
    setProjectPermByProject(project, mode);
    setUi('projectPerm', mode);
  } catch {
    if (contextEpoch === epoch && syncSeq === seq && appState.activeProject === project) {
      setProjectPermByProject(project, 'ask');
      setUi('projectPerm', 'ask');
    }
  }
}
export const permOf = (sid: string | null): PermMode => {
  if (sid) return appState.permModeBySession[sid] ?? 'ask';
  const project = appState.activeProject;
  const preSession = permOwnerProject === project ? next.perm : null;
  const projectDefault = (project ? projectPermByProject[project] : undefined) ?? 'ask';
  return preSession ?? projectDefault;
};
export async function pickPerm(sid: string | null, mode: PermMode) {
  if (sid) await appActions.setSessionPermissionMode(sid, mode);
  else {
    permOwnerProject = appState.activeProject;
    setNextChoice({ perm: mode });
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Catálogo vivo. Claude lo publica al arrancar su proceso; OpenCode y Antigravity descubren por ACP sin prompts. */
export async function loadModels(sid: string | null, engine: string, force = false): Promise<void> {
  const project = appState.activeProject;
  const epoch = contextEpoch;
  const seq = (loadSeq[engine] = (loadSeq[engine] ?? 0) + 1);
  setUi('loading', true);
  try {
    if (engine === 'agy') {
      if (!agyModel() || force) await appActions.loadProvidersAndJev();
      return;
    }
    if (engine === 'opencode') {
      const existing = providerConfig('opencode');
      if (existing.length && !force) {
        recordOpencodeOptions(existing);
        return;
      }
      const probed = await providers.probe('opencode');
      if (contextEpoch !== epoch || loadSeq[engine] !== seq || appState.activeProject !== project) return;
      if (sid && !sameSessionIdentity(sid, project, 'opencode')) return;
      setAcpHealth('opencode', probed);
      recordOpencodeOptions(probed.config);
      void appActions.loadProvidersAndJev();
      return;
    }
    // Sin conversación abierta, cualquier otra del mismo proveedor puede dar el catálogo (priorizando el proyecto activo).
    const allSessions = Object.values(appState.sessions);
    const from = sid ?? (allSessions.find((s) => s.project === project && s.engine === engine) ?? allSessions.find((s) => s.engine === engine))?.id;
    if (from === undefined) return;
    const fromSid = String(from);
    const optSeq = optionSeq[fromSid] ?? 0;
    const num = Number(from), sProject = appState.sessions[fromSid]?.project;
    if (engine === 'codex' && sProject) {
      const o = await openCodexSession(sProject, num);
      if (loadSeq[engine] !== seq || appState.activeProject !== project) return;
      remember('codex', o.models ?? []);
      if ((optionSeq[fromSid] ?? 0) === optSeq) pin(fromSid, o.pinnedModel ?? null);
    } else if (engine === 'claude') {
      for (let i = 0; i < 8; i++) {
        const o = await sessions.claudeOptions(num);
        if (loadSeq[engine] !== seq || appState.activeProject !== project) return;
        if (o.models.length) {
          remember('claude', o.models);
          if ((optionSeq[fromSid] ?? 0) === optSeq) pin(fromSid, o.pinnedModel);
          return;
        }
        await wait(2000);
      }
    }
  } catch (e) {
    if (loadSeq[engine] === seq && appState.activeProject === project) {
      appActions.pushToast(`No se pudieron cargar los modelos: ${e}`, 'error');
    }
  }
  finally {
    if (loadSeq[engine] === seq) setUi('loading', false);
  }
}

/** Fija el modelo en el proveedor. `null` vuelve al predeterminado. Lanza si el proveedor lo rechaza. */
async function applyModel(sid: string, engine: string, model: string | null): Promise<AcpOption[] | null> {
  const num = Number(sid);
  const seq = (optionSeq[sid] = (optionSeq[sid] ?? 0) + 1);
  if (engine === 'codex') {
    const o = codexInfo(sid);
    await coordinator.pinModel(appState.sessions[sid].project, num, model);
    if (o) o.pinnedModel = model;
    appActions.noteSessionModel(sid, model ?? o?.model ?? '');
    pin(sid, model);
    return null;
  }
  if (engine === 'agy') {
    if (!model) return null;
    const opts = await sessions.setOption(num, agyModel()?.id ?? 'model', model);
    pin(sid, model);
    return opts;
  }
  if (engine === 'opencode') {
    if (!model) return null;
    const project = appState.activeProject;
    const epoch = contextEpoch;
    const opts = await sessions.setOption(num, opencodeModelOpt(sid)?.id ?? 'model', model);
    if (contextEpoch !== epoch || optionSeq[sid] !== seq || !sameSessionIdentity(sid, project, 'opencode')) return null;
    recordOpencodeOptions(opts, sid);
    const mOpt = opts.find((o) => o.category === 'model');
    const tOpt = opts.find((o) => o.category === 'thought_level');
    const effModel = mOpt?.currentValue?.trim() || model;
    pin(sid, effModel);
    appActions.noteSessionModel(sid, effModel);
    const effVal = tOpt?.currentValue?.trim();
    const effMatch = tOpt?.options.find((o) => o.value === effVal);
    appActions.setSessionEffort(sid, effVal ? formatAcpEffort(effVal, effMatch?.name) : UNKNOWN_LABEL);
    return opts;
  }
  await sessions.setOption(num, 'model', model ?? '');
  appActions.noteSessionModel(sid, model ?? '');
  pin(sid, model);
  return null;
}

export async function pickModel(sid: string | null, engine: string, model: string | null) {
  if (!sid) {
    if (engine === 'opencode') {
      const prevModel = next.model;
      setNextChoice({ model });
      if (model !== prevModel) {
        const thought = opencodeThoughtFor(null);
        if (!thought || !thought.options.length) {
          // No asumir esfuerzos de otro modelo: queda desconocido hasta consultarlo en OpenCode.
          setNextChoice({ effort: '' });
        } else {
          const allowed = thought.options.map((o) => formatAcpEffort(o.value, o.name));
          if (next.effort && !allowed.includes(next.effort)) {
            const def = thought.current ? formatAcpEffort(thought.current, thought.options.find((o) => o.value === thought.current)?.name) : '';
            setNextChoice({ effort: def });
          }
        }
      }
      return;
    }
    setNextChoice({ model });
  } else {
    try { await applyModel(sid, engine, model); }
    catch (e) { appActions.pushToast(`No se pudo cambiar el modelo: ${e}`, 'error'); return; }
  }
  if (engine === 'opencode') return;
  const allowed = effortsOf(sid, engine);
  if (!allowed.includes(effortOf(sid, engine))) void pickEffort(sid, allowed.includes('Medio') ? 'Medio' : allowed[allowed.length - 1]);
}

/** Crea una sesión con lo elegido en la barra. `ready` es false si algo no se pudo aplicar: entonces no se envía. */
export async function createConfigured(task: number | null = null): Promise<{ sid: string; ready: boolean } | null> {
  if (createInFlight) return null;
  const project = appState.activeProject;
  const { engine, model, effort } = { ...next };
  const perm = permOwnerProject === project ? next.perm : null;
  if (!project) { appActions.pushToast('Elige un proyecto antes de empezar una conversación', 'warn'); return null; }
  if (engine === 'opencode' && isModelUnavailable(null, 'opencode')) {
    appActions.pushToast(`El modelo «${model}» ya no está disponible en OpenCode. Elige otro antes de enviar.`, 'error');
    return null;
  }
  createInFlight = true;
  try {
    const sid = await appActions.createSession(engine, task);
    if (!sid) return null;
    if (appState.activeProject !== project) {
      return { sid, ready: false };
    }
    if (engine !== 'opencode') appActions.setSessionEffort(sid, effort);
    let ready = true;
    if (perm) {
      ready = await appActions.setSessionPermissionMode(sid, perm);
      if (!ready) appActions.pushToast('No se aplicó el nivel de permisos elegido. Revísalo antes de enviar.', 'warn');
      setNext('perm', null);
      permOwnerProject = null;
    }
    if (model) {
      try {
        if (engine !== 'agy' && engine !== 'opencode') await loadModels(sid, engine);
        await applyModel(sid, engine, model);
      } catch (e) {
        ready = false;
        appActions.pushToast(`No se pudo usar el modelo elegido: ${e}. Elige otro antes de enviar.`, 'error');
      }
    }
    if (ready && engine === 'opencode' && effort && effort !== UNKNOWN_LABEL) {
      const resolved = opencodeEffortValue(sid, effort);
      const currentThought = opencodeThoughtFor(sid)?.current;
      if (!resolved) {
        ready = false;
        appActions.pushToast(`La variante «${effort}» no está disponible para este modelo de OpenCode. Revísala antes de enviar.`, 'error');
      } else if (resolved.value !== currentThought) {
        try {
          const opts = await sessions.setOption(Number(sid), resolved.id, resolved.value);
          if (!sameSessionIdentity(sid, project, 'opencode')) return { sid, ready: false };
          recordOpencodeOptions(opts, sid);
          const tOpt = opts.find((o) => o.category === 'thought_level');
          const effVal = tOpt?.currentValue?.trim();
          const effMatch = tOpt?.options.find((o) => o.value === effVal);
          appActions.setSessionEffort(sid, effVal ? formatAcpEffort(effVal, effMatch?.name) : UNKNOWN_LABEL);
        } catch (e) {
          ready = false;
          appActions.pushToast(`No se pudo aplicar la variante elegida: ${e}. Revísala antes de enviar.`, 'error');
        }
      } else {
        appActions.setSessionEffort(sid, effort);
      }
    }
    return { sid, ready };
  } finally {
    createInFlight = false;
  }
}
