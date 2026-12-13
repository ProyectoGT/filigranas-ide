// Splits multichat (RF-08): vistas sobre sesiones canónicas. Cada panel solo guarda qué sesión
// enseña; el historial, el stream y el run siguen siendo los de la sesión, así que dos paneles con el
// mismo chat comparten todo y cerrar un panel nunca detiene al agente. El layout se guarda por
// proyecto en localStorage y se valida al leerlo (no es de confianza).
import { createMemo, createSignal, type Accessor } from 'solid-js';
import {
  activeChatPane,
  assignPaneSession,
  chatPanes,
  closeChatPane,
  focusChatPane,
  resizeChatSplit,
  restoreChatLayout,
  selectPanelSession,
  splitSharedPane,
  type ChatLayout,
} from '../../chatPanels.ts';

export const SPLITS_KEY = 'filigranas.next3.chatSplits.v1';
export const TOOL_SPLIT_KEY = 'filigranas.next3.toolSplit.v1';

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
    resize: (splitKey: string, ratio: number, save = true) => commit(resizeChatSplit(layout(), splitKey, ratio), save),
    persist,
  };
}

export type ChatSplits = ReturnType<typeof createChatSplits>;
