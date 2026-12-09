// Proveedor, modelo, razonamiento y permisos de una conversación (modo real).
// Sin sesión abierta se guarda la elección y se aplica al crearla con el primer envío.
// Los modelos salen siempre del proveedor; la copia local sólo evita la lista vacía al arrancar.
import { createStore } from 'solid-js/store';
import { coordinator, sessions } from '../../ipc';
import { EXECUTION_PROVIDERS, type ExecutionProvider } from '../../providers';
import { codexInfo, openCodexSession } from '../../app/codexSessions';
import { EFFORT_MAP } from '../../app/domain/slashCommands';
import { appActions, appState } from '../../app/store';

export type PermMode = 'readonly' | 'ask' | 'auto' | 'full';
export type Model = { id: string; label: string; efforts?: string[] };
type Next = { engine: ExecutionProvider; model: string | null; effort: string; perm: PermMode | null };

export const PERMS: [PermMode, string, string][] = [
  ['readonly', 'Solo lectura', 'Lee y responde; no modifica nada.'],
  ['ask', 'Con autorización', 'Pregunta antes de editar o ejecutar.'],
  ['auto', 'Automático', 'Edita dentro de la carpeta; pregunta por lo demás.'],
  ['full', 'Control total', 'Aprueba ediciones y órdenes simples del proyecto. Publicar, borrar y la red siguen preguntando.'],
];
export const EFFORTS = Object.keys(EFFORT_MAP);
const effortLabel = (v: string | null | undefined) => EFFORTS.find((k) => EFFORT_MAP[k] === v);
export const engineLabel = (id: string) => EXECUTION_PROVIDERS.find((p) => p.value === id)?.label ?? id;

const read = <T extends object>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) ?? '{}') }; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

// El nivel de permisos no se recuerda entre arranques: una elección amplia no debe heredarse sola.
const [next, setNext] = createStore<Next>({ ...read<Next>('fn3.nueva', { engine: 'claude', model: null, effort: 'Medio', perm: null }), perm: null });
const [catalog, setCatalog] = createStore<Record<string, Model[]>>(read('fn3.modelos', {}));
const [pinned, setPinned] = createStore<Record<string, string | null>>(read('fn3.fijados', {}));
const [ui, setUi] = createStore<{ loading: boolean; projectPerm: PermMode }>({ loading: false, projectPerm: 'ask' });
export { next, ui };

export function setNextChoice(patch: Partial<Next>) {
  setNext(patch.engine && patch.engine !== next.engine ? { model: null, ...patch } : patch);
  write('fn3.nueva', { engine: next.engine, model: next.model, effort: next.effort });
}

function remember(engine: string, list: Model[]) { if (list.length) { setCatalog(engine, list); write('fn3.modelos', catalog); } }
function pin(sid: string, model: string | null) { setPinned(sid, model); write('fn3.fijados', pinned); }

const agyModel = () => appState.providersHealth.find((h) => h.id === 'agy')?.config?.find((o) => o.category === 'model');

export function modelsOf(engine: string): Model[] {
  if (engine === 'agy') return agyModel()?.options.map((o) => ({ id: o.value, label: o.name })) ?? [];
  if (catalog[engine]?.length) return catalog[engine];
  return engine === 'codex' ? (appState.jevStatus?.codexModels ?? []).map((id) => ({ id, label: id })) : [];
}

export const modelOf = (sid: string | null) => (sid ? pinned[sid] ?? null : next.model);
const currentModel = (sid: string | null) => modelOf(sid) ?? (sid ? appState.modelBySession[sid] || null : null);
export function modelLabel(sid: string | null, engine: string): string {
  const id = currentModel(sid);
  return id ? modelsOf(engine).find((m) => m.id === id)?.label ?? id : 'Modelo predeterminado';
}

/** Niveles de razonamiento que admite el modelo elegido. */
export function effortsOf(sid: string | null, engine: string): string[] {
  const id = currentModel(sid);
  const own = modelsOf(engine).find((m) => m.id === id)?.efforts ?? (sid && engine === 'codex' ? codexInfo(sid)?.efforts : undefined);
  const list = own?.length ? EFFORTS.filter((k) => own.includes(EFFORT_MAP[k])) : EFFORTS;
  return list.length ? list : EFFORTS;
}
export function effortOf(sid: string | null): string {
  return sid ? appState.effortBySession[sid] ?? effortLabel(appState.sessions[sid]?.effort) ?? 'Medio' : next.effort;
}
export function pickEffort(sid: string | null, effort: string) { if (sid) appActions.setSessionEffort(sid, effort); else setNextChoice({ effort }); }

/** Lee del núcleo lo que muestra la barra al abrir una conversación (o al quedarse sin ninguna). */
export async function syncBar(sid: string | null) {
  if (sid) {
    if (!appState.effortBySession[sid]) appActions.setSessionEffort(sid, effortOf(sid));
    await appActions.loadPermissionMode(sid);
    return;
  }
  const project = appState.activeProject;
  if (!project) return;
  try { setUi('projectPerm', await sessions.getPermissionMode(null, project) as PermMode); } catch { /* se muestra el prudente */ }
}
export const permOf = (sid: string | null): PermMode => (sid ? appState.permModeBySession[sid] ?? 'ask' : next.perm ?? ui.projectPerm);
export async function pickPerm(sid: string | null, mode: PermMode) { if (sid) await appActions.setSessionPermissionMode(sid, mode); else setNextChoice({ perm: mode }); }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Catálogo vivo. Claude lo publica al arrancar su proceso: se espera unos segundos. */
export async function loadModels(sid: string | null, engine: string): Promise<void> {
  setUi('loading', true);
  try {
    if (engine === 'agy') { if (!agyModel()) await appActions.loadProvidersAndJev(); return; }
    // Sin conversación abierta, cualquier otra del mismo proveedor puede dar el catálogo.
    const from = sid ?? Object.values(appState.sessions).find((s) => s.engine === engine)?.id;
    if (from === undefined) return;
    const num = Number(from), project = appState.sessions[String(from)]?.project;
    if (engine === 'codex' && project) {
      const o = await openCodexSession(project, num);
      remember('codex', o.models ?? []);
      pin(String(from), o.pinnedModel ?? null);
    } else if (engine === 'claude') {
      for (let i = 0; i < 8; i++) {
        const o = await sessions.claudeOptions(num);
        if (o.models.length) { remember('claude', o.models); pin(String(from), o.pinnedModel); return; }
        await wait(2000);
      }
    }
  } catch (e) { appActions.pushToast(`No se pudieron cargar los modelos: ${e}`, 'error'); }
  finally { setUi('loading', false); }
}

/** Fija el modelo en el proveedor. `null` vuelve al predeterminado. Lanza si el proveedor lo rechaza. */
async function applyModel(sid: string, engine: string, model: string | null) {
  const num = Number(sid);
  if (engine === 'codex') {
    const o = codexInfo(sid);
    await coordinator.pinModel(appState.sessions[sid].project, num, model);
    if (o) o.pinnedModel = model;
    appActions.noteSessionModel(sid, model ?? o?.model ?? '');
  } else if (engine === 'agy') {
    if (!model) return;
    await sessions.setOption(num, agyModel()?.id ?? 'model', model);
  } else {
    await sessions.setOption(num, 'model', model ?? '');
    appActions.noteSessionModel(sid, model ?? '');
  }
  pin(sid, model);
}

export async function pickModel(sid: string | null, engine: string, model: string | null) {
  if (!sid) setNextChoice({ model });
  else {
    try { await applyModel(sid, engine, model); }
    catch (e) { appActions.pushToast(`No se pudo cambiar el modelo: ${e}`, 'error'); return; }
  }
  const allowed = effortsOf(sid, engine);
  if (!allowed.includes(effortOf(sid))) pickEffort(sid, allowed.includes('Medio') ? 'Medio' : allowed[allowed.length - 1]);
}

/** Crea una sesión con lo elegido en la barra. `ready` es false si algo no se pudo aplicar: entonces no se envía. */
export async function createConfigured(): Promise<{ sid: string; ready: boolean } | null> {
  const { engine, model, effort, perm } = { ...next };
  if (!appState.activeProject) { appActions.pushToast('Elige un proyecto antes de empezar una conversación', 'warn'); return null; }
  const sid = await appActions.createSession(engine);
  if (!sid) return null;
  appActions.setSessionEffort(sid, effort);
  let ready = true;
  if (perm) {
    ready = await appActions.setSessionPermissionMode(sid, perm);
    if (!ready) appActions.pushToast('No se aplicó el nivel de permisos elegido. Revísalo antes de enviar.', 'warn');
    setNext('perm', null);
  }
  if (model) {
    try {
      if (engine !== 'agy') await loadModels(sid, engine);
      await applyModel(sid, engine, model);
    } catch (e) {
      ready = false;
      appActions.pushToast(`No se pudo usar el modelo elegido: ${e}. Elige otro antes de enviar.`, 'error');
    }
  }
  return { sid, ready };
}
