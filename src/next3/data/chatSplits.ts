// Splits multichat (RF-08): vistas sobre sesiones canónicas. Cada panel solo guarda qué sesión
// enseña; el historial, el stream y el run siguen siendo los de la sesión, así que dos paneles con el
// mismo chat comparten todo y cerrar un panel nunca detiene al agente. El layout se guarda por
// proyecto en localStorage y se valida al leerlo (no es de confianza).
import { createMemo, createSignal, type Accessor } from 'solid-js';
import {
  MAX_CHAT_PANES,
  activeChatPane,
  assignPaneSession,
  chatPanes,
  closeChatPane,
  focusChatPane,
  nextPaneKey,
  resizeChatSplit,
  restoreChatLayout,
  selectPanelSession,
  splitChatPane,
  splitSharedPane,
  type ChatLayout,
} from '../../chatPanels.ts';

export const SPLITS_KEY = 'filigranas.next3.chatSplits.v1';
export const TOOL_SPLIT_KEY = 'filigranas.next3.toolSplit.v1';

export type SplitDirection = 'row' | 'column';

export interface SplitSessionIntent {
  projectId: string;
  sessionId: string;
  direction?: SplitDirection;
  /** Divide siempre, aunque la sesión ya se vea en otro panel. */
  otraVista?: boolean;
  nonce: number;
}

export type OpenInSplitResult =
  | { ok: true; mode: 'split' | 'focused' }
  | { ok: false; reason: 'invalid_session' | 'max_panes' };

export type OpenInSplitLayoutResult = OpenInSplitResult & { layout: ChatLayout };

let splitIntentSeq = 0;
const [splitSessionIntent, setSplitSessionIntent] = createSignal<SplitSessionIntent | null>(null);

/** Lee reactivamente la intención pendiente de abrir una sesión en split. */
export function pendingSplitSession(): SplitSessionIntent | null {
  return splitSessionIntent();
}

/** Registra una intención acotada por proyecto para abrir una sesión en split. */
export function requestSplitSession(
  projectId: string,
  sessionId: string,
  direction?: SplitDirection,
  otraVista?: boolean,
): SplitSessionIntent | null {
  if (!projectId || !sessionId) return null;
  const next: SplitSessionIntent = { projectId, sessionId, direction, nonce: ++splitIntentSeq, ...(otraVista ? { otraVista } : {}) };
  setSplitSessionIntent(next);
  return next;
}

/** Consume la intención pendiente solo si pertenece al proyecto indicado. */
export function consumeSplitSession(projectId: string): SplitSessionIntent | null {
  const cur = splitSessionIntent();
  if (!cur || cur.projectId !== projectId) return null;
  setSplitSessionIntent(null);
  return cur;
}

/** Descarta cualquier intención pendiente (p. ej. al cambiar de proyecto). */
export function clearSplitSessionIntent(): void {
  setSplitSessionIntent(null);
}

/**
 * Operación pura/segura para abrir una sesión canónica en split:
 * - Valida pertenencia a `validSessions` del proyecto activo.
 * - Si ya hay varios paneles y alguno muestra esa sesión canónica, lo enfoca.
 * - Si no existe panel para esa sesión (o estamos en panel único) y hay espacio (< 6 paneles),
 *   divide el panel activo (`row` por defecto) y asigna la sesión canónica.
 * - Si ya existen 6 paneles y habría que abrir uno nuevo, no muta el layout y devuelve `max_panes`.
 */
export function openSessionInSplitLayout(
  layout: ChatLayout,
  sessionId: string,
  validSessions: ReadonlySet<string>,
  direction: SplitDirection = 'row',
): OpenInSplitLayoutResult {
  if (!sessionId || !validSessions.has(sessionId)) {
    return { ok: false, reason: 'invalid_session', layout };
  }
  const all = chatPanes(layout.root);
  const existing = all.find((p) => p.session === sessionId);
  if (existing && all.length > 1) {
    return { ok: true, mode: 'focused', layout: focusChatPane(layout, existing.key) };
  }
  if (all.length >= MAX_CHAT_PANES) {
    return { ok: false, reason: 'max_panes', layout };
  }
  const activeKey = activeChatPane(layout).key;
  const next = splitChatPane(layout, activeKey, direction, nextPaneKey(layout), sessionId);
  return { ok: true, mode: 'split', layout: next };
}

type SplitStore = Record<string, unknown>;

/** Lee el mapa proyecto → layout; cualquier contenido dañado vale como vacío. */
export function readSplitStore(raw: string | null): SplitStore {
  if (!raw || raw.length > 200_000) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || v.v !== 1 || !v.projects || typeof v.projects !== 'object' || Array.isArray(v.projects)) return {};
    const out: SplitStore = {};
    for (const [k, layout] of Object.entries(v.projects)) if (k.length <= 400) out[k] = layout;
    return out;
  } catch {
    return {};
  }
}

export function writeSplitStore(store: SplitStore): string {
  return JSON.stringify({ v: 1, projects: store });
}

export function readToolWidth(raw: string | null): number | null {
  const n = raw == null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 && n < 10_000 ? Math.round(n) : null;
}

function storage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export interface ChatSplitsDeps {
  project: Accessor<string>;
  /** Sesiones válidas del proyecto: un panel nunca apunta a una sesión ajena o inexistente. */
  sessions: Accessor<string[]>;
  current: Accessor<string | null>;
}

export function createChatSplits(deps: ChatSplitsDeps) {
  const store = storage();
  const [raw, setRaw] = createSignal<SplitStore>(readSplitStore(store?.getItem(SPLITS_KEY) ?? null));
  const layout = createMemo<ChatLayout>(() =>
    restoreChatLayout(raw()[deps.project()], new Set(deps.sessions()), deps.current(), { shared: true }));
  const persist = () => { try { store?.setItem(SPLITS_KEY, writeSplitStore(raw())); } catch { /* cuota o modo privado: el layout sigue en memoria */ } };
  const commit = (next: ChatLayout, save = true) => {
    if (next === layout()) return next;
    setRaw((cur) => ({ ...cur, [deps.project()]: next }));
    if (save) persist();
    return next;
  };
  const panes = createMemo(() => chatPanes(layout().root));
  return {
    layout,
    panes,
    active: () => activeChatPane(layout()),
    multi: () => panes().length > 1,
    split: (key: string, direction: 'row' | 'column') => commit(splitSharedPane(layout(), key, direction)),
    close: (key: string) => commit(closeChatPane(layout(), key)),
    focus: (key: string) => commit(focusChatPane(layout(), key)),
    assign: (key: string, session: string | null) => commit(assignPaneSession(layout(), key, session)),
    /** La app abrió otra sesión (barra lateral, avisos): enfoca su panel o la muestra en el activo. */
    follow: (session: string | null) => {
      if (!session || activeChatPane(layout()).session === session) return layout();
      return commit(selectPanelSession(layout(), session));
    },
    /** Abre una sesión canónica del proyecto en un panel split o enfoca el panel que ya la muestra. */
    openInSplit: (sessionId: string, direction: SplitDirection = 'row'): OpenInSplitResult => {
      const res = openSessionInSplitLayout(layout(), sessionId, new Set(deps.sessions()), direction);
      if (!res.ok) return { ok: false, reason: res.reason };
      commit(res.layout);
      return { ok: true, mode: res.mode };
    },
    resize: (splitKey: string, ratio: number, save = true) => commit(resizeChatSplit(layout(), splitKey, ratio), save),
    persist,
  };
}

export type ChatSplits = ReturnType<typeof createChatSplits>;
