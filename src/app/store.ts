// Único propietario reactivo del estado de Filigranas 2.0 (SolidJS createStore).
// Sustituye el estado global no tipado `S: any` y las capas de parches de `src/puente/*`.
import { isTerminalResponseError } from '../permissionResponse';
import { BRAIN_INFERENCES_LIMIT, INFERENCIA_NO_DISPONIBLE } from '../brainCanvasModel';
import { withoutMessage } from '../localMessages';
import { batch } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import {
  api,
  automation,
  brain,
  contextManifestsList,
  design,
  dockerContainers,
  engineering,
  git,
  h3Admission,
  inbox,
  jev,
  jevDecisionsList,
  larry,
  localServices,
  providers,
  remotePairing,
  sandboxes,
  sessions,
  tasks,
  updateCheck,
  type UpdateStatus,
  type BrainEntry,
  type BrainInference,
  type BrainLink,
  type ContextManifestRecord,
  type DesignScreen,
  type DockerContainer,
  type EngineeringSnapshot,
  type Entry,
  type GitStatus,
  type Group,
  type HaltReport,
  type HomeActivityItem,
  type HomeSummary,
  type InboxItem,
  type JevDecisionRecord,
  type JevStatus,
  type LarryPlan,
  type LarryTarget,
  type LocalService,
  type Project,
  type ProviderHealth,
  type RecentSession,
  type RemoteServerStatus,
  type RuntimeSupervisionSnapshot,
  type SandboxDiagnostics,
  type Session,
  type SystemMetrics,
  type Task,
  type TaskPlan,
} from '../ipc';
import {
  chatPanes,
  closeChatPane,
  restoreChatLayout,
  selectPanelSession,
  splitChatPane,
  type ChatLayout,
} from '../chatPanels';
import {
  MACOS_TRAFFIC_LIGHT,
  UI_STORAGE_KEY,
  UI_STORE_VERSION,
  migrateUiStorageV0ToV1,
  type ConsoleTabId,
  type DestinationId,
  type ThemeId,
} from '../ui/store';
import type { StreamTurnItem, TurnTool } from '../ui/components/StreamTurnList';
import { createAsyncLoadGuard } from '../ui/asyncGuard';
import type { JevSurfaceMode } from '../ui/jevContracts';
import { permissionJournal } from '../permissionJournal';
import { codexRespond, isCodexRequest, openCodexSession } from './codexSessions';
import { historyTurns, normalizeSessionMsg } from './domain/sessionProtocol';
import { resolveSessionEffort, type ComposerChip } from './domain/slashCommands';
import { hhmm } from './domain/formatters';
import { safeIpc } from './ipcTyped';

export type TempoMode = 'organico' | 'instrumental';
export type TempoPref = 'auto' | 'ceremonial' | 'instrumental';
export type ConsoleMode = 'consola' | 'cinta';
export type ConsoleDrawerId = 'equipo' | 'proyecto' | 'objetivo' | 'terminal' | null;
export type CompositionId = 'conversacion' | 'revision' | 'supervision' | 'codigo' | 'studio';
export type CorrederaTab = 'closed' | 'files' | 'diff' | 'studio' | 'spec' | 'team';
export type BrainViewMode = 'notas' | 'linea';
export type SettingsCatId =
  | 'resumen'
  | 'apariencia'
  | 'movimiento'
  | 'atajos'
  | 'proveedores'
  | 'roles'
  | 'integraciones'
  | 'extensiones'
  | 'datos'
  | 'acerca';

export interface FocusShortcut {
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

export interface ObjectivePolicy {
  autonomia: number; // 0: Supervisada, 1: Delegada, 2: Amplia
  rigor: number; // 0: Ligero, 1: Estándar, 2: Crítico
  capacidad: number; // 0..5 => 1..6 agentes
  presupuesto: number; // 0: 5 €, 1: 20 €, 2: 60 €
}

export interface QueuedMessage {
  id: string;
  text: string;
  createdAt: string;
}

export interface PendingPermission {
  requestId: string;
  sessionId: string;
  toolName: string;
  summary: string;
  scope: 'once' | 'session';
  receivedAt: string;
}

export interface ToastNotice {
  id: string;
  message: string;
  kind: 'info' | 'ok' | 'warn' | 'error';
  at: number;
}

export interface OpenEditorFile {
  sessionId?: number | null;
  gitPath?: string;
  path: string;
  content: string;
  language: string;
  dirty: boolean;
}

export interface AppState {
  // Preferencias Contraluz VI persistidas (v1)
  version: typeof UI_STORE_VERSION;
  theme: ThemeId;
  themePref: 'system' | ThemeId;
  calma: boolean;
  tempo: TempoMode;
  tempoPref: TempoPref;
  soundEnabled: boolean;
  /** Movimiento reducido elegido en Preferencias; independiente de Calma. */
  reducedMotion: boolean;
  focusMode: boolean;
  focusKey: FocusShortcut;
  heldToasts: string[];
  consoleMode: ConsoleMode;
  consoleDrawer: ConsoleDrawerId;
  pulsoOpen: boolean;
  halt: boolean;
  /** Orden de Detener o reanudar en curso en el núcleo. */
  haltBusy: boolean;
  autoComp: boolean;
  composition: CompositionId;
  objectivePolicy: ObjectivePolicy;
  brainView: BrainViewMode;
  settingsCat: SettingsCatId;
  settingsQuery: string;
  settingsHighlight: string | null;
  destination: DestinationId;
  activeProject: string | null;
  consoleOpen: boolean;
  consoleTab: ConsoleTabId;
  consoleHeightPx: number;
  corredera: CorrederaTab;
  paletteOpen: boolean;
  loading: boolean;
  platform: 'mac' | 'win' | 'other';
  nativeRuntime: boolean;

  // Espacio de trabajo y proyectos
  root: string | null;
  groups: Group[];
  projects: Project[];
  gitStatus: GitStatus | null;
  systemMetrics: SystemMetrics | null;

  // Inicio
  homeSummaries: HomeSummary[];
  recentSessions: RecentSession[];
  homeActivity: HomeActivityItem[];

  // Workbench: sesiones, paneles divididos, streaming O(1), compositor y permisos
  sessions: Record<string, Session>;
  chatLayout: ChatLayout;
  turnsBySession: Record<string, StreamTurnItem[]>;
  streamingBySession: Record<string, boolean>;
  reasoningBySession: Record<string, string>;
  drafts: Record<string, string>;
  chipsBySession: Record<string, ComposerChip[]>;
  queuedBySession: Record<string, QueuedMessage[]>;
  sendErrBySession: Record<string, boolean>;
  scrollBySession: Record<string, number>;
  permissionsBySession: Record<string, PendingPermission[]>;
  effortBySession: Record<string, string>;
  modelBySession: Record<string, string>;
  permModeBySession: Record<string, 'readonly' | 'ask' | 'auto' | 'full'>;

  // Corredera contextual (Archivos / Monaco / Diff / Studio / Spec)
  workspaceFiles: Entry[];
  openFile: OpenEditorFile | null;
  activeDiffFile: string | null;
  activeDiffTexts: { old: string; new: string } | null;
  studioScreens: DesignScreen[];
  engineeringSnapshot: EngineeringSnapshot | null;

  // Actividad / Flow
  tasks: Task[];
  plans: TaskPlan[];
  actividadReading: 'trabajo' | 'cambios';
  actividadFilter: 'all' | 'pending' | 'in_progress' | 'done';

  // Brain
  brainEntries: BrainEntry[];
  brainInferences: BrainInference[];
  brainLinks: BrainLink[];
  brainQuery: string;
  brainFilterType: 'Todos' | 'Decisión' | 'Nota' | 'Referencia' | 'Artefacto';
  brainFilterState: 'Vigentes' | 'Propuestas' | 'Sustituidas' | 'Archivadas' | 'Todas';

  // Ajustes / Proveedores / Servicios / Docker / Entorno
  providersHealth: ProviderHealth[];
  localServices: LocalService[];
  dockerContainers: DockerContainer[];
  sandboxDiagnostics: SandboxDiagnostics | null;
  remoteStatus: RemoteServerStatus | null;
  inboxItems: InboxItem[];
  larryPlan: LarryPlan | null;
  /** Propietario y estado de las lecturas del proyecto activo (FE-04): `failed` lista las que no se pudieron leer. */
  contextLoad: { project: string; loading: boolean; failed: string[]; inferencesTruncated?: boolean };
  updateInfo: UpdateStatus | null;

  // Superficies H3 Jev en modo estricto solo-lectura (`observe_only`)
  jevMode: JevSurfaceMode;
  jevStatus: JevStatus | null;
  jevDecisions: JevDecisionRecord[];
  contextManifests: ContextManifestRecord[];
  h3Supervision: RuntimeSupervisionSnapshot | null;

  // Notificaciones
  toasts: ToastNotice[];
}

export { MACOS_TRAFFIC_LIGHT };

const safeStorage = () => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
};

function detectPlatform(): 'mac' | 'win' | 'other' {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (ua.includes('Mac')) return 'mac';
  if (ua.includes('Windows')) return 'win';
  return 'other';
}

function createInitialState(): AppState {
  const storage = safeStorage();
  const persisted = storage ? migrateUiStorageV0ToV1(storage) : null;
  // Dos temas: claro y oscuro. Lo guardado como negro (amoled, codex) se abre en el oscuro.
  const theme: ThemeId = persisted?.theme === 'light' ? 'light' : 'dark';

  return {
    version: UI_STORE_VERSION,
    theme,
    themePref: theme,
    calma: persisted?.calma ?? false,
    tempo: 'organico',
    tempoPref: (storage?.getItem('e3.tempo') as TempoPref) || 'auto',
    soundEnabled: storage?.getItem('e3.sound') === '1',
    reducedMotion: storage?.getItem('e3.motion') === 'reduced',
    focusMode: persisted?.focusMode ?? false,
    focusKey: (() => {
      try {
        const raw = storage?.getItem('e3.focusKey');
        if (raw) return JSON.parse(raw) as FocusShortcut;
      } catch {}
      return { meta: true, ctrl: false, alt: false, shift: true, key: 'j' };
    })(),
    heldToasts: [],
    consoleMode: (storage?.getItem('evo.barra6') as ConsoleMode) === 'cinta' ? 'cinta' : 'consola',
    consoleDrawer: null,
    pulsoOpen: false,
    halt: false,
    haltBusy: false,
    autoComp: storage?.getItem('e3.auto') !== '0',
    composition: 'conversacion',
    objectivePolicy: { autonomia: 1, rigor: 1, capacidad: 2, presupuesto: 1 },
    brainView: 'notas',
    settingsCat: 'resumen',
    settingsQuery: '',
    settingsHighlight: null,
    destination: persisted?.destination ?? 'inicio',
    activeProject: persisted?.activeProject ?? null,
    consoleOpen: persisted?.consoleOpen ?? false,
    consoleTab: persisted?.consoleTab ?? 'terminal',
    consoleHeightPx: persisted?.consoleHeightPx ?? 240,
    corredera: 'closed',
    paletteOpen: false,
    loading: true,
    platform: detectPlatform(),
    nativeRuntime: false,

    root: null,
    groups: [],
    projects: [],
    gitStatus: null,
    systemMetrics: null,

    homeSummaries: [],
    recentSessions: [],
    homeActivity: [],

    sessions: {},
    chatLayout: { root: { kind: 'chat', key: 'main', session: null }, active: 'main' },
    turnsBySession: {},
    streamingBySession: {},
    reasoningBySession: {},
    drafts: persisted?.drafts ?? {},
    chipsBySession: {},
    queuedBySession: {},
    sendErrBySession: {},
    scrollBySession: {},
    permissionsBySession: {},
    effortBySession: {},
    modelBySession: {},
    permModeBySession: {},

    workspaceFiles: [],
    openFile: null,
    activeDiffFile: null,
    activeDiffTexts: null,
    studioScreens: [],
    engineeringSnapshot: null,

    tasks: [],
    plans: [],
    actividadReading: 'trabajo',
    actividadFilter: 'all',

    brainEntries: [],
    brainInferences: [],
    brainLinks: [],
    brainQuery: '',
    brainFilterType: 'Todos',
    brainFilterState: 'Vigentes',

    providersHealth: [],
    localServices: [],
    dockerContainers: [],
    sandboxDiagnostics: null,
    remoteStatus: null,
    inboxItems: [],
    larryPlan: null,
    contextLoad: { project: '', loading: false, failed: [] },
    updateInfo: null,

    jevMode: 'observe_only',
    jevStatus: null,
    jevDecisions: [],
    contextManifests: [],
    h3Supervision: null,

    toasts: [],
  };
}

const [appState, setAppState] = createStore<AppState>(createInitialState());
const projectLoadGuard = createAsyncLoadGuard();
/** Lecturas de servicios locales: solo la más reciente puede escribir appState.localServices. */
let servicesRead = 0;
/** Lecturas de recuerdos: iniciadas y última aplicada. Una anterior no pisa a otra posterior; si la posterior falla, la anterior vale. */
let brainRead = 0;
let brainApplied = 0;
function applyBrainEntries(seq: number, entries: BrainEntry[]) {
  if (seq < brainApplied) return;
  brainApplied = seq;
  setAppState('brainEntries', entries.filter((e) => e.id === null || !forgottenEntries.has(e.id)));
}
/** Propuestas aceptadas y recuerdos archivados: una lectura iniciada antes no los repone. El núcleo no reutiliza sus ID. */
const acceptedInferences = new Set<number>();
const forgottenEntries = new Set<number>();
const historyLoadGuards = new Map<string, ReturnType<typeof createAsyncLoadGuard>>();
/** Turno del agente que aún recibe fragmentos, por sesión. */
const liveTurn = new Map<string, string>();
/** Secuencia monotónica de lecturas/escrituras de permisos por sesión (RF-27). */
const permSeqBySession = new Map<string, number>();
let toastSeq = 0;

function lastIndexWhere(list: readonly StreamTurnItem[] | undefined, match: (t: StreamTurnItem) => boolean): number {
  for (let i = (list?.length ?? 0) - 1; i >= 0; i--) if (match(list![i])) return i;
  return -1;
}

function persistPreferences(): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(
      UI_STORAGE_KEY,
      JSON.stringify({
        version: UI_STORE_VERSION,
        theme: appState.theme,
        calma: appState.calma,
        focusMode: appState.focusMode,
        destination: appState.destination,
        activeProject: appState.activeProject,
        consoleOpen: appState.consoleOpen,
        consoleTab: appState.consoleTab,
        consoleHeightPx: appState.consoleHeightPx,
        drafts: appState.drafts,
      }),
    );
  } catch {
    // Cuota llena o modo privado
  }
}

/** Refleja «Movimiento reducido» en el documento, al arrancar y al cambiarlo. */
export function applyMotionToDocument(): void {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('calm', appState.reducedMotion);
}

export function applyThemeToDocument(): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  html.dataset.platform = appState.platform;
  html.dataset.tempo = appState.tempo;
  html.dataset.v6 = '1';
  if (appState.theme === 'light') {
    html.dataset.theme = 'light';
    html.dataset.fil = 'claro';
    delete html.dataset.tone;
  } else {
    html.dataset.theme = 'dark';
    html.dataset.fil = 'noche';
    delete html.dataset.tone;
  }
  html.classList.toggle('calma', appState.calma);
  if (appState.calma) html.dataset.calma = '1';
  else delete html.dataset.calma;
  const focusActive = appState.focusMode && appState.destination === 'workbench';
  html.classList.toggle('focus-mode', focusActive);
  html.dataset.focus = focusActive ? '1' : '';
  html.dataset.halt = appState.halt ? '1' : '';
  html.dataset.amb = appState.halt
    ? 'halt'
    : Object.values(appState.streamingBySession).some(Boolean)
      ? 'run'
      : Object.values(appState.permissionsBySession).some((p) => p.length > 0)
        ? 'wait'
        : 'idle';
}

/** Sustituye las sesiones de un proyecto. Las de otros se conservan: pueden seguir trabajando en segundo plano. */
function setProjectSessions(project: string, list: Session[]) {
  const map: Record<string, Session> = {};
  for (const [id, s] of Object.entries(appState.sessions)) if (s.project !== project) map[id] = s;
  for (const s of list) map[String(s.id)] = { ...s, project };
  setAppState('sessions', reconcile(map));
}

/** Carga de Inicio en curso, para no repetirla mientras dura (#302). */
let homeEnCurso: { clave: string; promesa: Promise<void> } | null = null;

export const appActions = {
  setNativeRuntime(native: boolean) {
    setAppState('nativeRuntime', native);
  },

  pushToast(message: string, kind: ToastNotice['kind'] = 'info') {
    if (
      appState.focusMode &&
      appState.destination === 'workbench' &&
      (kind === 'info' || kind === 'ok')
    ) {
      setAppState('heldToasts', (prev) => [...prev, message]);
      return;
    }
    const id = `t-${++toastSeq}`;
    const at = performance.now();
    setAppState('toasts', (prev) => [...prev.slice(-3), { id, message, kind, at }]);
    if (typeof setTimeout !== 'undefined') {
      setTimeout(() => {
        setAppState('toasts', (prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    }
  },

  dismissToast(id: string) {
    setAppState('toasts', (prev) => prev.filter((t) => t.id !== id));
  },

  setTheme(theme: ThemeId) {
    const elegido: ThemeId = theme === 'light' ? 'light' : 'dark';
    setAppState('theme', elegido);
    setAppState('themePref', elegido);
    applyThemeToDocument();
    persistPreferences();
  },

  setCalma(calma: boolean) {
    setAppState('calma', calma);
    applyThemeToDocument();
    persistPreferences();
  },

  setReducedMotion(on: boolean) {
    setAppState('reducedMotion', on);
    safeStorage()?.setItem('e3.motion', on ? 'reduced' : 'full');
    applyMotionToDocument();
  },

  setTempo(tempo: TempoMode) {
    setAppState('tempo', tempo);
    applyThemeToDocument();
  },

  /**
   * Retención de avisos sin animación propia (la usa una interfaz que ya anima su Focus):
   * mientras dura, los avisos informativos esperan; al salir se resumen en uno.
   */
  holdNotices(on: boolean) {
    batch(() => {
      if (on) setAppState('destination', 'workbench');
      setAppState('focusMode', on);
    });
    if (!on) this.releaseHeldNotices();
  },

  releaseHeldNotices() {
    if (appState.heldToasts.length === 0) return;
    const held = [...appState.heldToasts];
    setAppState('heldToasts', []);
    const last = held[held.length - 1];
    setTimeout(() => {
      this.pushToast(`Mientras estabas en Focus · ${held.length} ${held.length === 1 ? 'aviso' : 'avisos'} · el último: ${last}`, 'info');
    }, 360);
  },

  setFocusMode(focus: boolean) {
    const run = () => {
      batch(() => {
        if (focus && appState.destination !== 'workbench') {
          setAppState('destination', 'workbench');
        }
        setAppState('focusMode', focus);
        if (focus) {
          setAppState('consoleDrawer', null);
          setAppState('pulsoOpen', false);
          setAppState('consoleOpen', false);
        }
      });
      applyThemeToDocument();
      persistPreferences();
    };
    const doc = typeof document !== 'undefined' ? (document as Document & { startViewTransition?: (fn: () => void) => { finished: Promise<void> } }) : null;
    if (doc?.startViewTransition && !appState.calma && appState.tempoPref !== 'instrumental') {
      const root = doc.documentElement;
      root.classList.add('e3-fvt', focus ? 'e3-fin' : 'e3-fout');
      const vt = doc.startViewTransition(run);
      vt.finished.catch(() => {}).finally(() => root.classList.remove('e3-fvt', 'e3-fin', 'e3-fout'));
    } else {
      run();
    }
    if (!focus) this.releaseHeldNotices();
  },

  toggleFocusMode() {
    this.setFocusMode(!appState.focusMode);
  },

  setDestination(dest: DestinationId) {
    setAppState('destination', dest);
    setAppState('consoleDrawer', null);
    setAppState('pulsoOpen', false);
    applyThemeToDocument();
    persistPreferences();
  },

  setConsole(open: boolean, tab?: ConsoleTabId) {
    setAppState('consoleOpen', open);
    if (tab) setAppState('consoleTab', tab);
    persistPreferences();
  },

  toggleConsole(tab?: ConsoleTabId) {
    if (tab && appState.consoleOpen && appState.consoleTab !== tab) {
      this.setConsole(true, tab);
    } else {
      this.setConsole(!appState.consoleOpen, tab);
    }
  },

  setConsoleHeight(px: number) {
    setAppState('consoleHeightPx', Math.max(140, Math.min(540, Math.round(px))));
    persistPreferences();
  },

  setCorredera(tab: CorrederaTab) {
    setAppState('corredera', tab);
  },

  setPaletteOpen(open: boolean) {
    setAppState('paletteOpen', open);
  },

  // --- Multi-panel Workbench ---
  setActivePane(key: string) {
    setAppState('chatLayout', 'active', key);
  },

  openSessionInWorkbench(sessionId: string) {
    batch(() => {
      setAppState('chatLayout', (layout) => selectPanelSession(layout, sessionId));
      setAppState('destination', 'workbench');
    });
    persistPreferences();
    void this.loadSessionHistory(sessionId);
  },

  splitActivePane(direction: 'row' | 'column', sessionId: string | null = null) {
    const newKey = `pane-${Date.now().toString(36)}`;
    setAppState('chatLayout', (layout) => splitChatPane(layout, layout.active, direction, newKey, sessionId));
  },

  closePane(key: string) {
    setAppState('chatLayout', (layout) => closeChatPane(layout, key));
  },

  // --- Drafts, Chips, Queue, Scroll ---
  setDraft(sid: string, text: string) {
    setAppState('drafts', sid, text);
    persistPreferences();
  },

  setChips(sid: string, chips: ComposerChip[]) {
    setAppState('chipsBySession', sid, chips);
  },

  setSendError(sid: string, err: boolean) {
    setAppState('sendErrBySession', sid, err);
  },

  setScrollPosition(sid: string, scrollTop: number) {
    setAppState('scrollBySession', sid, scrollTop);
  },

  enqueueMessage(sid: string, text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const item: QueuedMessage = { id: `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, text: trimmed, createdAt: hhmm() };
    setAppState('queuedBySession', sid, (prev) => [...(prev ?? []), item]);
  },

  editQueuedMessage(sid: string, id: string, newText: string) {
    setAppState('queuedBySession', sid, (prev) =>
      (prev ?? []).map((q) => (q.id === id ? { ...q, text: newText } : q)),
    );
  },

  reorderQueuedMessage(sid: string, id: string, direction: -1 | 1) {
    setAppState('queuedBySession', sid, (prev) => {
      const list = [...(prev ?? [])];
      const idx = list.findIndex((q) => q.id === id);
      const target = idx + direction;
      if (idx < 0 || target < 0 || target >= list.length) return list;
      const [item] = list.splice(idx, 1);
      list.splice(target, 0, item);
      return list;
    });
  },

  cancelQueuedMessage(sid: string, id: string) {
    setAppState('queuedBySession', sid, (prev) => (prev ?? []).filter((q) => q.id !== id));
  },

  // --- O(1) Streaming Turns ---
  appendTurn(sid: string, turn: StreamTurnItem) {
    setAppState(
      'turnsBySession',
      sid,
      produce((turns) => {
        if (!turns) return;
        turns.push(turn);
      }),
    );
    if (!appState.turnsBySession[sid]) {
      setAppState('turnsBySession', sid, [turn]);
    }
  },

  liveTurnId(sid: string): string | undefined {
    return liveTurn.get(sid);
  },

  startStream(sid: string) {
    setAppState('streamingBySession', sid, true);
    applyThemeToDocument();
  },

  appendReasoningDelta(sid: string, delta: string) {
    if (!delta) return;
    setAppState('reasoningBySession', sid, (prev) => (prev ?? '') + delta);
    setAppState('streamingBySession', sid, true);
    applyThemeToDocument();
  },

  appendStreamDelta(sid: string, delta: string) {
    if (!delta) return;
    const existing = appState.turnsBySession[sid];
    if (!existing?.length || existing[existing.length - 1].role !== 'agent' || existing[existing.length - 1].id !== liveTurn.get(sid)) {
      const nextTurn: StreamTurnItem = {
        id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'agent',
        author: 'Agente',
        text: delta,
        timestamp: Date.now(),
      };
      liveTurn.set(sid, nextTurn.id);
      setAppState('turnsBySession', sid, (prev) => [...(prev ?? []), nextTurn]);
    } else {
      const lastIdx = existing.length - 1;
      setAppState('turnsBySession', sid, lastIdx, 'text', (prev) => prev + delta);
    }
    setAppState('streamingBySession', sid, true);
    applyThemeToDocument();
  },

  finalizeAssistantMessage(sid: string, text: string, reasoning?: string) {
    if (!text) return;
    const buffered = appState.reasoningBySession[sid];
    const finalReasoning = reasoning?.trim() ? reasoning : (buffered?.trim() ? buffered : undefined);
    if (buffered) setAppState('reasoningBySession', sid, '');
    const existing = appState.turnsBySession[sid];
    // El turno sigue abierto: puede haber acciones y más mensajes hasta `result`/`turn_end`.
    if (existing?.length && existing[existing.length - 1].id === liveTurn.get(sid)) {
      const idx = existing.length - 1;
      setAppState('turnsBySession', sid, idx, 'text', text);
      if (finalReasoning) setAppState('turnsBySession', sid, idx, 'reasoning', finalReasoning);
      liveTurn.delete(sid);
      return;
    }
    this.appendTurn(sid, {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'agent',
      author: 'Agente',
      text,
      ...(finalReasoning ? { reasoning: finalReasoning } : {}),
      timestamp: Date.now(),
    });
  },

  /** Añade acciones al último turno del agente (o abre uno si el último es del usuario). */
  appendTools(sid: string, tools: TurnTool[], reasoning?: string) {
    liveTurn.delete(sid);
    const buffered = appState.reasoningBySession[sid];
    const finalReasoning = reasoning?.trim() ? reasoning : (buffered?.trim() ? buffered : undefined);
    if (buffered) setAppState('reasoningBySession', sid, '');
    const list = appState.turnsBySession[sid] ?? [];
    const last = list.length - 1;
    if (last >= 0 && list[last].role === 'agent') {
      setAppState('turnsBySession', sid, last, 'tools', (prev) => [...(prev ?? []).filter((t) => !tools.some((n) => n.id === t.id)), ...tools]);
      if (finalReasoning) {
        const prev = list[last].reasoning;
        setAppState('turnsBySession', sid, last, 'reasoning', prev && prev !== finalReasoning ? `${prev}\n\n${finalReasoning}` : finalReasoning);
      }
    } else {
      this.appendTurn(sid, {
        id: `tl-${Date.now()}-${tools[0]?.id}`,
        role: 'agent',
        author: 'Agente',
        text: '',
        ...(finalReasoning ? { reasoning: finalReasoning } : {}),
        timestamp: Date.now(),
        tools,
      });
    }
  },

  setToolResults(sid: string, results: { id: string; ok: boolean }[]) {
    for (const r of results) {
      const at = lastIndexWhere(appState.turnsBySession[sid], (t) => !!t.tools?.some((x) => x.id === r.id));
      if (at >= 0) setAppState('turnsBySession', sid, at, 'tools', (prev) => (prev ?? []).map((t) => (t.id === r.id ? { ...t, status: r.ok ? 'ok' as const : 'failed' as const } : t)));
    }
  },

  /** Sustituye la conversación pintada (historial, replay o hilo de Codex). */
  setTurns(sid: string, turns: StreamTurnItem[]) {
    liveTurn.delete(sid);
    if (appState.reasoningBySession[sid]) setAppState('reasoningBySession', sid, '');
    setAppState('turnsBySession', sid, turns);
  },

  setTurnText(sid: string, id: string, text: string) {
    const at = lastIndexWhere(appState.turnsBySession[sid], (t) => t.id === id);
    if (at >= 0) setAppState('turnsBySession', sid, at, 'text', text);
  },

  appendUserChunk(sid: string, text: string) {
    const list = appState.turnsBySession[sid] ?? [];
    const last = list[list.length - 1];
    if (last?.role === 'user' && last.id === liveTurn.get(sid)) { this.setTurnText(sid, last.id, last.text + text); return; }
    const buffered = appState.reasoningBySession[sid];
    if (buffered?.trim() && last?.role === 'agent' && last.id === liveTurn.get(sid)) {
      const idx = list.length - 1;
      const prev = last.reasoning;
      setAppState('turnsBySession', sid, idx, 'reasoning', prev && prev !== buffered ? `${prev}\n\n${buffered}` : buffered);
    }
    if (buffered) setAppState('reasoningBySession', sid, '');
    const id = `uc-${Date.now()}-${list.length}`;
    this.appendTurn(sid, { id, role: 'user', author: 'Tú', text, timestamp: Date.now() });
    liveTurn.set(sid, id);
  },

  /** Cierra el turno. La cola sólo avanza si el turno acabó bien y seguía en marcha (no tras Detener). */
  finishStream(sid: string, dispatchQueue = true) {
    const wasStreaming = !!appState.streamingBySession[sid];
    const buffered = appState.reasoningBySession[sid];
    const liveId = liveTurn.get(sid);
    if (buffered?.trim() && liveId) {
      const list = appState.turnsBySession[sid] ?? [];
      const last = list[list.length - 1];
      if (last?.role === 'agent' && last.id === liveId) {
        const prev = last.reasoning;
        setAppState('turnsBySession', sid, list.length - 1, 'reasoning', prev && prev !== buffered ? `${prev}\n\n${buffered}` : buffered);
      }
    }
    if (buffered) setAppState('reasoningBySession', sid, '');
    liveTurn.delete(sid);
    setAppState('streamingBySession', sid, false);
    applyThemeToDocument();
    const queued = appState.queuedBySession[sid];
    if (dispatchQueue && !appState.halt && !appState.haltBusy && wasStreaming && queued && queued.length > 0) {
      const [next, ...rest] = queued;
      setAppState('queuedBySession', sid, rest);
      const num = Number(sid);
      const engine = appState.sessions[sid]?.engine ?? 'claude';
      const localId = `local-q-${Date.now()}`;
      this.appendTurn(sid, {
        id: localId,
        role: 'user',
        author: 'Tú',
        text: next.text,
        timestamp: Date.now(),
      });
      if (Number.isFinite(num)) {
        const effort = resolveSessionEffort(sid, engine, appState.effortBySession[sid], appState.providersHealth.find((h) => h.id === engine)?.config);
        this.startStream(sid);
        void safeIpc(() => sessions.send(num, next.text, effort, null, [], engine, null)).then((res) => {
          if (res.ok) return;
          // El mensaje vuelve a la cola: no se pierde ni se reintenta solo.
          this.removeTurn(sid, localId);
          setAppState('queuedBySession', sid, (prev) => [next, ...(prev ?? [])]);
          this.finishStream(sid, false);
          this.pushToast(`No se pudo enviar el mensaje en cola: ${res.error.message}`, 'error');
        });
      }
    }
  },

  clearSessionPermissions(sid: string) {
    setAppState('permissionsBySession', sid, []);
    applyThemeToDocument();
  },

  addPendingPermission(perm: PendingPermission) {
    setAppState('permissionsBySession', perm.sessionId, (prev) => {
      const list = prev ?? [];
      if (list.some((p) => p.requestId === perm.requestId)) return list;
      return [...list, perm];
    });
    applyThemeToDocument();
  },

  async respondPermission(sid: string, requestId: string, allow: boolean, scope: 'once' | 'session') {
    const decision = allow ? (scope === 'session' ? 'acceptForSession' : 'accept') : 'decline';
    const res = await safeIpc(() => (isCodexRequest(requestId)
      ? codexRespond(requestId, decision as 'accept' | 'acceptForSession' | 'decline')
      : sessions.respond(requestId, decision as 'accept' | 'acceptForSession' | 'decline')));
    if (res.ok) {
      permissionJournal.resolved(requestId);
      setAppState('permissionsBySession', sid, (prev) => (prev ?? []).filter((p) => p.requestId !== requestId));
      applyThemeToDocument();
      this.pushToast(allow ? 'Permiso concedido' : 'Permiso denegado', allow ? 'ok' : 'warn');
    } else {
      // El núcleo ya retiró la petición: reintentar no puede funcionar, se quita la tarjeta (F41).
      if (isTerminalResponseError(res.error.message)) {
        permissionJournal.resolved(requestId);
        setAppState('permissionsBySession', sid, (prev) => (prev ?? []).filter((p) => p.requestId !== requestId));
        applyThemeToDocument();
      }
      this.pushToast(res.error.message, 'error');
    }
  },

  /** Retira un turno pintado de forma optimista cuyo envío falló (F12). */
  removeTurn(sid: string, id: string) {
    setAppState('turnsBySession', sid, (prev) => withoutMessage(prev ?? [], id));
  },

  /** Modelo mostrado para la sesión; quien lo fija en el proveedor es `sessionConfig`. */
  noteSessionModel(sid: string, model: string) {
    setAppState('modelBySession', sid, model);
  },

  removePermission(sid: string, requestId: string) {
    setAppState('permissionsBySession', sid, (prev) => (prev ?? []).filter((p) => p.requestId !== requestId));
    applyThemeToDocument();
  },

  async setSessionPermissionMode(sid: string, mode: 'readonly' | 'ask' | 'auto' | 'full') {
    const numId = Number(sid);
    if (!Number.isFinite(numId)) return false;
    const seq = (permSeqBySession.get(sid) ?? 0) + 1;
    permSeqBySession.set(sid, seq);
    const project = appState.sessions[sid]?.project ?? appState.activeProject;
    const res = await safeIpc(() => sessions.permissionMode(numId, mode, project));
    if (!res.ok) {
      this.pushToast(res.error.message, 'error');
      return false;
    }
    // Manda el nivel efectivo del núcleo, que puede ser menor que el pedido.
    if (permSeqBySession.get(sid) === seq) {
      setAppState('permModeBySession', sid, res.data as typeof mode);
    }
    return res.data === mode;
  },

  async loadPermissionMode(sid: string) {
    const numId = Number(sid);
    if (!Number.isFinite(numId)) return;
    const seq = (permSeqBySession.get(sid) ?? 0) + 1;
    permSeqBySession.set(sid, seq);
    const project = appState.sessions[sid]?.project ?? appState.activeProject;
    const res = await safeIpc(() => sessions.getPermissionMode(numId, project));
    if (res.ok && permSeqBySession.get(sid) === seq) {
      setAppState('permModeBySession', sid, res.data as 'readonly' | 'ask' | 'auto' | 'full');
    }
  },

  updateOpenFileContent(content: string) {
    const current = appState.openFile;
    if (!current) return;
    setAppState('openFile', { ...current, content, dirty: true });
  },

  async refreshTasks() {
    const project = appState.activeProject;
    if (!project) return;
    const flowRes = await safeIpc(() => tasks.flow(project));
    if (flowRes.ok && appState.activeProject === project) {
      batch(() => {
        setAppState('tasks', flowRes.data.tasks);
        setAppState('plans', flowRes.data.plans);
      });
    }
  },

  async refreshSessions(project = appState.activeProject) {
    if (!project) return;
    const sessRes = await safeIpc(() => sessions.list(project));
    if (sessRes.ok) {
      setProjectSessions(project, sessRes.data);
    }
  },

  // --- Carga real desde el núcleo IPC ---
  async loadWorkspace() {
    const base = await this.loadWorkspaceBase();
    if (base) await this.loadWorkspaceDetails(base);
  },

  /** Primera fase: raíz, grupos, proyectos y proyecto activo (una sola llamada rápida).
   *  Basta para pintar el escritorio; `null` si no se pudo cargar (#302). */
  async loadWorkspaceBase(): Promise<{ paths: string[]; active: string | null } | null> {
    setAppState('loading', true);
    const wsRes = await safeIpc(() => api.workspace());
    if (!wsRes.ok) {
      setAppState('loading', false);
      this.pushToast(`No se pudo cargar el espacio de trabajo: ${wsRes.error.message}`, 'error');
      return null;
    }
    const ws = wsRes.data;
    const active =
      appState.activeProject && ws.projects.some((p) => p.path === appState.activeProject)
        ? appState.activeProject
        : ws.projects.find((p) => !p.archived)?.path ?? ws.projects[0]?.path ?? null;

    batch(() => {
      setAppState('root', ws.root);
      setAppState('groups', ws.groups);
      setAppState('projects', ws.projects);
      setAppState('activeProject', active);
    });

    return { paths: ws.projects.filter((p) => !p.archived).map((p) => p.path), active };
  },

  /** Segunda fase: inicio, proveedores y proyecto activo. Puede tardar cientos de ms
   *  (git, Docker, sondeos); la vista ya pintada se actualiza al llegar (#302). */
  async loadWorkspaceDetails({ paths, active }: { paths: string[]; active: string | null }) {
    await Promise.allSettled([
      this.loadHalt(),
      this.loadHome(paths, active),
      this.loadProvidersAndJev(),
      active ? this.selectProject(active) : Promise.resolve(),
    ]);
    setAppState('loading', false);
    applyThemeToDocument();
  },

  async loadHome(paths: string[], focus: string | null) {
    if (!paths.length) return;
    // Al arrancar, Inicio y la segunda fase la piden a la vez: `home_summary` lanza git
    // por proyecto (~600 ms en Windows). La petición en curso con los mismos datos se comparte (#302).
    const clave = JSON.stringify([paths, focus]);
    if (homeEnCurso?.clave === clave) return homeEnCurso.promesa;
    const promesa = (async () => {
      const [sumRes, recRes, actRes, metricsRes] = await Promise.all([
        safeIpc(() => api.homeSummary(paths, focus)),
        safeIpc(() => api.recentSessions(paths, 24)),
        safeIpc(() => api.homeActivity(paths, 18)),
        safeIpc(() => api.systemMetrics()),
      ]);
      batch(() => {
        if (sumRes.ok) setAppState('homeSummaries', sumRes.data);
        if (recRes.ok) setAppState('recentSessions', recRes.data);
        if (actRes.ok) setAppState('homeActivity', actRes.data);
        if (metricsRes.ok) setAppState('systemMetrics', metricsRes.data);
      });
    })().finally(() => { if (homeEnCurso?.promesa === promesa) homeEnCurso = null; });
    homeEnCurso = { clave, promesa };
    return promesa;
  },

  setSessionEffort(sid: string, effort: string) {
    setAppState('effortBySession', sid, effort);
  },

  async renameSession(sid: string, title: string, silent = false) {
    const numId = Number(sid);
    if (!Number.isFinite(numId) || !title.trim()) return;
    const res = await safeIpc(() => sessions.rename(numId, title.trim()));
    if (res.ok) {
      await this.refreshSessions();
      if (!silent) this.pushToast('Sesión renombrada', 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async pauseSession(sid: string, project = appState.sessions[sid]?.project ?? appState.activeProject) {
    const numId = Number(sid);
    if (!Number.isSafeInteger(numId) || numId <= 0) return false;
    const res = await safeIpc(() => sessions.pause(numId));
    if (res.ok) {
      this.pushToast('Sesión pausada', 'info');
      await this.refreshSessions(project);
    } else {
      this.pushToast(res.error.message, 'error');
    }
    return res.ok;
  },

  async resumeSession(sid: string, project = appState.sessions[sid]?.project ?? appState.activeProject) {
    const numId = Number(sid);
    if (!Number.isSafeInteger(numId) || numId <= 0) return false;
    const res = await safeIpc(() => sessions.resume(numId));
    if (res.ok) {
      this.pushToast('Continuación enviada a la sesión', 'info');
      await this.refreshSessions(project);
    } else {
      this.pushToast(res.error.message, 'error');
    }
    return res.ok;
  },

  /** Devuelve el id de la subsesión creada o el error; quien delega envía solo a ese id. */
  async createSubsession(parentSid: string, engine = 'claude'): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const numId = Number(parentSid);
    if (!Number.isFinite(numId)) return { ok: false, error: 'Sesión padre no válida' };
    const res = await safeIpc(() => sessions.createSubsession(numId, engine, null, null));
    if (res.ok) {
      await this.refreshSessions();
      this.openSessionInWorkbench(String(res.data.id));
      this.pushToast('Subsesión creada', 'ok');
      return { ok: true, id: String(res.data.id) };
    }
    this.pushToast(res.error.message, 'error');
    return { ok: false, error: res.error.message };
  },

  async handoffSession(sid: string, targetEngine: string) {
    const numId = Number(sid);
    if (!Number.isFinite(numId)) return;
    const res = await safeIpc(() => sessions.handoff(numId, targetEngine));
    if (res.ok) {
      await this.refreshSessions();
      this.openSessionInWorkbench(String(res.data.id));
      this.pushToast(`Handoff completado a ${targetEngine}`, 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async createProject(name: string) {
    if (!name.trim()) return false;
    const res = await safeIpc(() => api.createProject(name.trim()));
    if (res.ok) {
      await this.loadWorkspace();
      this.pushToast(`Proyecto «${name.trim()}» creado`, 'ok');
      return true;
    } else {
      this.pushToast(res.error.message, 'error');
      return false;
    }
  },

  async revealActiveProject() {
    if (!appState.activeProject) return;
    const res = await safeIpc(() => api.revealProject(appState.activeProject!));
    if (!res.ok) this.pushToast(res.error.message, 'error');
  },

  async proposeLarryCommits() {
    const project = appState.activeProject;
    if (!project) return;
    const res = await safeIpc(() => larry.propose(project, null));
    // Una propuesta de otro proyecto no se muestra ni se puede aplicar aquí.
    if (project !== appState.activeProject) return;
    if (res.ok) {
      setAppState('larryPlan', res.data);
      this.pushToast(`Larry propuso ${res.data.commits.length} commit(s)`, 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  /** Corrige un mensaje de la propuesta: se aplica lo que se ve. */
  editLarryMessage(index: number, message: string) {
    if (appState.larryPlan?.commits[index]) setAppState('larryPlan', 'commits', index, 'message', message);
  },

  discardLarryPlan() {
    setAppState('larryPlan', null);
  },

  async applyLarryCommits() {
    const project = appState.activeProject;
    const plan = appState.larryPlan;
    if (!project || !plan) return;
    const commits = plan.commits.map((c) => ({ message: c.message.trim(), files: [...c.files] }));
    const expected: LarryTarget = { checkout: plan.checkout, branch: plan.branch, head: plan.head };
    const res = await safeIpc(() => larry.commit(project, null, commits, expected));
    if (res.ok) {
      const { created, stopped } = res.data;
      // Aunque se pare a medias, los commits creados ya existen: la propuesta deja de valer.
      if (project === appState.activeProject) {
        setAppState('larryPlan', null);
        await this.selectProject(project);
      }
      if (stopped) this.pushToast(`Larry creó ${created.length} de ${commits.length} commit(s) y se detuvo: ${stopped}`, 'error');
      else this.pushToast(`Larry creó ${created.length} commit(s)`, 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async probeProvider(id: string) {
    const res = await safeIpc(() => providers.probe(id));
    if (res.ok) {
      setAppState('providersHealth', (prev) => prev.map((p) => (p.id === id ? res.data : p)));
      this.pushToast(`Proveedor ${id}: ${res.data.connected ? 'conectado' : 'sin conexión'}`, res.data.connected ? 'ok' : 'warn');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async createInboxIdea(title: string) {
    if (!appState.activeProject || !title.trim()) return;
    const res = await safeIpc(() =>
      inbox.save({
        project: appState.activeProject!,
        title: title.trim(),
        body: '',
        kind: 'idea',
        priority: 'normal',
      }),
    );
    if (res.ok) {
      setAppState('inboxItems', (prev) => [res.data, ...prev]);
      this.pushToast('Idea anotada en la bandeja', 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async promoteInboxIdea(id: number) {
    if (!appState.activeProject) return;
    const res = await safeIpc(() => inbox.promoteToTask(id, { project: appState.activeProject! }));
    if (res.ok) {
      await this.refreshTasks();
      this.pushToast(`Idea promovida a tarea #${res.data.taskId}`, 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  noteUpdate(info: UpdateStatus | null) {
    setAppState('updateInfo', info);
  },

  /** Busca una versión nueva; devuelve el error para mostrarlo donde se pidió. */
  async checkUpdates(): Promise<string | null> {
    const res = await safeIpc(() => updateCheck(null));
    if (!res.ok) return res.error.message;
    this.noteUpdate(res.data);
    return null;
  },

  async loadProvidersAndJev() {
    const [provRes, jevRes, sbxRes, remoteRes] = await Promise.all([
      safeIpc(() => providers.health()),
      safeIpc(() => jev.status()),
      safeIpc(() => sandboxes.diagnostics()),
      safeIpc(() => remotePairing.serverStatus()),
    ]);
    batch(() => {
      if (provRes.ok) setAppState('providersHealth', provRes.data);
      if (jevRes.ok) setAppState('jevStatus', jevRes.data);
      if (sbxRes.ok) setAppState('sandboxDiagnostics', sbxRes.data);
      if (remoteRes.ok) setAppState('remoteStatus', remoteRes.data);
    });
  },

  async selectProject(projectPath: string) {
    const token = projectLoadGuard.begin();
    const changed = appState.activeProject !== projectPath;
    batch(() => {
      setAppState('activeProject', projectPath);
      if (changed) {
        setAppState('openFile', null);
        setAppState('activeDiffFile', null);
        setAppState('activeDiffTexts', null);
        // Nada del proyecto anterior se muestra como del nuevo: las lecturas vuelven a cero hasta resolverse.
        setAppState('gitStatus', null);
        setAppState('tasks', []);
        setAppState('plans', []);
        setAppState('brainEntries', []);
        setAppState('brainInferences', []);
        setAppState('brainLinks', []);
        setAppState('workspaceFiles', []);
        setAppState('localServices', []);
        setAppState('dockerContainers', []);
        setAppState('jevDecisions', []);
        setAppState('studioScreens', []);
        setAppState('larryPlan', null);
      }
      setAppState('contextLoad', { project: projectPath, loading: true, failed: changed ? [] : appState.contextLoad.failed, inferencesTruncated: changed ? false : appState.contextLoad.inferencesTruncated });
    });
    persistPreferences();

    const svcSeq = ++servicesRead;
    const brainSeq = ++brainRead;
    const [
      sessRes,
      gitRes,
      flowRes,
      brainRes,
      infRes,
      brainLinksRes,
      filesRes,
      svcRes,
      dockerRes,
      jevDecRes,
      manifestRes,
      studioRes,
      engRes,
      inboxRes,
      h3SupRes,
    ] = await Promise.all([
      safeIpc(() => sessions.list(projectPath)),
      safeIpc(() => git.status(projectPath)),
      safeIpc(() => tasks.flow(projectPath)),
      safeIpc(() => brain.search(projectPath, appState.brainQuery, null)),
      safeIpc(() => brain.inferences(projectPath)),
      safeIpc(() => brain.memoryLinks(projectPath)),
      safeIpc(() => api.listDir(projectPath)),
      safeIpc(() => localServices.list(projectPath, null)),
      safeIpc(() => dockerContainers.list(projectPath)),
      safeIpc(() => jevDecisionsList(projectPath, 24)),
      safeIpc(() => contextManifestsList(projectPath, 24)),
      safeIpc(() => design.list(projectPath)),
      safeIpc(() => engineering.snapshot(projectPath)),
      safeIpc(() => inbox.list({ project: projectPath })),
      safeIpc(() => h3Admission.supervisionSnapshot(projectPath)),
    ]);

    if (!token.isCurrent()) return;

    batch(() => {
      const failed = Object.entries({ git: gitRes, tasks: flowRes, brain: brainRes, inferences: infRes, brainLinks: brainLinksRes, files: filesRes, services: svcRes, docker: dockerRes, jev: jevDecRes, studio: studioRes })
        .filter(([, r]) => !r.ok).map(([k]) => k);
      setAppState('contextLoad', { project: projectPath, loading: false, failed, inferencesTruncated: infRes.ok && Array.isArray(infRes.data) && infRes.data.length >= BRAIN_INFERENCES_LIMIT });
      if (sessRes.ok) {
        setProjectSessions(projectPath, sessRes.data);
        const validIds = new Set(sessRes.data.map((s) => String(s.id)));
        const fallback = sessRes.data[0] ? String(sessRes.data[0].id) : null;
        setAppState('chatLayout', (cur) => restoreChatLayout(cur, validIds, fallback));
        const panes = chatPanes(appState.chatLayout.root);
        const open = (panes.find((p) => p.key === appState.chatLayout.active) ?? panes[0])?.session;
        if (open) void this.loadSessionHistory(open);
      }
      if (gitRes.ok) setAppState('gitStatus', gitRes.data);
      if (h3SupRes.ok) setAppState('h3Supervision', h3SupRes.data);
      if (flowRes.ok) {
        setAppState('tasks', flowRes.data.tasks);
        setAppState('plans', flowRes.data.plans);
      }
      if (brainRes.ok) applyBrainEntries(brainSeq, brainRes.data);
      if (infRes.ok && Array.isArray(infRes.data)) setAppState('brainInferences', infRes.data.filter((i) => !acceptedInferences.has(i.id)));
      if (brainLinksRes.ok) setAppState('brainLinks', brainLinksRes.data);
      if (filesRes.ok) setAppState('workspaceFiles', filesRes.data);
      if (svcRes.ok && svcSeq === servicesRead) setAppState('localServices', svcRes.data);
      if (dockerRes.ok) {
        setAppState('dockerContainers', [
          ...(dockerRes.data.compose ?? []),
          ...(dockerRes.data.linked ?? []),
          ...(dockerRes.data.unlinked ?? []),
        ]);
      }
      if (jevDecRes.ok) setAppState('jevDecisions', jevDecRes.data);
      if (manifestRes.ok) setAppState('contextManifests', manifestRes.data);
      if (studioRes.ok) setAppState('studioScreens', studioRes.data);
      if (engRes.ok) setAppState('engineeringSnapshot', engRes.data);
      if (inboxRes.ok) setAppState('inboxItems', inboxRes.data);
    });
  },

  async loadSessionHistory(sid: string) {
    const numId = Number(sid);
    if (!Number.isFinite(numId)) return;
    // Guardia por sesión: cargar una conversación no debe cancelar la carga de otra.
    let guard = historyLoadGuards.get(sid);
    if (!guard) historyLoadGuards.set(sid, (guard = createAsyncLoadGuard()));
    const token = guard.begin();
    // Hidratar permisos pendientes del diario sin esperar al historial
    const pendingFromJournal = permissionJournal.pending(numId);
    for (const rawPerm of pendingFromJournal) {
      const norm = normalizeSessionMsg(rawPerm);
      if (norm.kind === 'permission') {
        this.addPendingPermission({
          requestId: norm.perm.requestId,
          sessionId: sid,
          toolName: norm.perm.toolName,
          summary: norm.perm.summary,
          scope: 'once',
          receivedAt: hhmm(),
        });
      }
    }
    const core = appState.sessions[sid];
    if (core?.engine === 'codex') {
      const opened = await safeIpc(() => openCodexSession(core.project, numId));
      if (!opened.ok) this.pushToast(`Codex: ${opened.error.message}`, 'error');
      return;
    }
    const res = await safeIpc(() => sessions.history(numId));
    if (!res.ok) { this.pushToast(`No se pudo recuperar la conversación: ${res.error.message}`, 'error'); return; }
    if (!token.isCurrent()) return;
    // Los motores ACP devuelven su historial como eventos (`replay`), no aquí.
    if (core && core.engine !== 'claude') return;
    // No pisar turnos en curso si la sesión está haciendo streaming
    if (appState.streamingBySession[sid]) return;
    this.setTurns(sid, historyTurns(res.data ?? [], sid));
  },

  async createSession(engine = 'claude', task: number | null = null) {
    const project = appState.activeProject;
    if (!project) return null;
    const res = await safeIpc(() => sessions.create(project, engine, task, null));
    if (!res.ok) {
      this.pushToast(`No se pudo crear sesión: ${res.error.message}`, 'error');
      return null;
    }
    const created = res.data;
    const sid = String(created.id);
    const listRes = await safeIpc(() => sessions.list(project));
    if (listRes.ok) {
      setProjectSessions(project, listRes.data);
    }
    this.openSessionInWorkbench(sid);
    return sid;
  },

  async openFileInEditor(filePath: string, sessionId: number | null = null, gitPath?: string) {
    const project = appState.activeProject;
    const res = await safeIpc(() => api.readText(filePath, sessionId));
    if (appState.activeProject !== project) return false;
    if (!res.ok) {
      this.pushToast(`No se pudo abrir archivo: ${res.error.message}`, 'error');
      return false;
    }
    const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
    const langMap: Record<string, string> = {
      ts: 'typescript',
      tsx: 'typescript',
      js: 'javascript',
      rs: 'rust',
      css: 'css',
      html: 'html',
      json: 'json',
      md: 'markdown',
    };
    setAppState('openFile', {
      sessionId,
      gitPath,
      path: filePath,
      content: res.data,
      language: langMap[ext] ?? 'plaintext',
      dirty: false,
    });
    setAppState('corredera', 'files');
    return true;
  },

  /** `base`: disco sobre el que se editó; por omisión, el contenido cargado. */
  async saveOpenFile(content: string, base?: string): Promise<boolean> {
    // Propietario del proyecto y generación de carga vigentes, capturados antes de la espera
    // (como el guard de proyecto de `openFileInEditor`), junto con una copia estable de la
    // entrada abierta: una escritura confirmada del archivo de origen no autoriza a tocar
    // la entrada vigente si el usuario cambió de archivo o de proyecto durante el vuelo
    // (A→B, A→B→A, incluso con ruta y contenido coincidentes en la nueva visita). El editor
    // conserva su propio estado por ruta.
    const proyecto = appState.activeProject;
    const generacion = projectLoadGuard.currentGeneration();
    const captura = appState.openFile ? { ...appState.openFile } : null;
    if (!captura) return false;
    const res = await safeIpc(() => api.writeText(captura.path, content, captura.sessionId ?? null, base ?? captura.content));
    if (!res.ok) {
      this.pushToast(`Error al guardar: ${res.error.message}`, 'error');
      return false;
    }
    // La comparación de la entrada es un snapshot optimista de valores (no existe token de
    // generación por archivo): se confirma solo si el proyecto y su generación de carga no
    // cambiaron y todos los valores de la entrada siguen siendo los capturados.
    const abierto = appState.openFile;
    const vigente = !!abierto && appState.activeProject === proyecto && projectLoadGuard.currentGeneration() === generacion
      && abierto.path === captura.path && (abierto.sessionId ?? null) === (captura.sessionId ?? null)
      && abierto.gitPath === captura.gitPath && abierto.language === captura.language
      && abierto.content === captura.content && abierto.dirty === captura.dirty;
    if (vigente) setAppState('openFile', { ...abierto, content, dirty: false });
    this.pushToast('Archivo guardado', 'ok');
    return true;
  },

  async openFileDiff(filePath: string) {
    const project = appState.activeProject;
    if (!project) return;
    const res = await safeIpc(() => git.diffTexts(project, filePath, null));
    if (!res.ok) {
      this.pushToast(`No se pudo cargar diff: ${res.error.message}`, 'error');
      return;
    }
    setAppState('activeDiffFile', filePath);
    setAppState('activeDiffTexts', res.data);
    setAppState('corredera', 'diff');
  },

  /** Relee la proyección canónica de servicios tras una acción. Una lectura de otro proyecto, de otra
   *  carga (A→B→A) o superada por otra más reciente no escribe nada. */
  async refreshLocalServices(project: string): Promise<boolean> {
    // Un proyecto inactivo no consume el contador: invalidaría la lectura vigente de otro.
    if (appState.activeProject !== project) return false;
    const gen = projectLoadGuard.currentGeneration();
    const seq = ++servicesRead;
    const res = await safeIpc(() => localServices.list(project, null));
    if (!res.ok || appState.activeProject !== project || projectLoadGuard.currentGeneration() !== gen || seq !== servicesRead) return false;
    setAppState('localServices', res.data);
    return true;
  },

  async searchBrain(query: string) {
    setAppState('brainQuery', query);
    const project = appState.activeProject;
    const gen = projectLoadGuard.currentGeneration();
    const seq = ++brainRead;
    const res = await safeIpc(() => brain.search(project, query, null));
    if (res.ok && appState.activeProject === project && projectLoadGuard.currentGeneration() === gen) {
      applyBrainEntries(seq, res.data);
    }
  },

  /** Retira un recuerdo que el núcleo ya archivó, sin esperar al refresco. */
  dropBrainEntry(id: number) {
    forgottenEntries.add(id);
    setAppState('brainEntries', (prev) => prev.filter((e) => e.id !== id));
  },

  /** `onAccepted` recibe el ID del recuerdo en cuanto el núcleo confirma, sin esperar al refresco, que puede tardar o fallar. */
  async decideBrainInference(id: number, approve: boolean, share: boolean, onAccepted?: (entry: number) => void): Promise<boolean> {
    const project = appState.activeProject;
    if (!project) return false;
    const gen = projectLoadGuard.currentGeneration();
    const res = await safeIpc(() => brain.decide(project, id, approve, share));
    const isCurrent = () => appState.activeProject === project && projectLoadGuard.currentGeneration() === gen;
    if (res.ok) {
      if (approve) acceptedInferences.add(id);
      if (approve && res.data !== null) onAccepted?.(res.data);
      // Una aceptación también vale para una visita posterior al mismo proyecto: su recuerdo sustituye a la propuesta.
      if (approve ? appState.activeProject === project : isCurrent()) {
        setAppState('brainInferences', (prev) => prev.filter((i) => i.id !== id));
        await this.searchBrain(appState.brainQuery);
        if (isCurrent()) this.pushToast(approve ? 'Inferencia aprobada en Brain' : 'Inferencia descartada', 'ok');
      }
      return true;
    }
    if (!approve && res.error.message.includes(INFERENCIA_NO_DISPONIBLE)) {
      if (isCurrent()) setAppState('brainInferences', (prev) => prev.filter((i) => i.id !== id));
      return true;
    }
    if (isCurrent()) this.pushToast(res.error.message, 'error');
    return false;
  },

  setTempoPref(pref: TempoPref) {
    setAppState('tempoPref', pref);
    setAppState('tempo', pref === 'instrumental' || appState.calma ? 'instrumental' : 'organico');
    safeStorage()?.setItem('e3.tempo', pref);
  },

  setSoundEnabled(enabled: boolean) {
    setAppState('soundEnabled', enabled);
    safeStorage()?.setItem('e3.sound', enabled ? '1' : '0');
  },

  setConsoleMode(mode: ConsoleMode) {
    setAppState('consoleMode', mode);
    setAppState('pulsoOpen', false);
    safeStorage()?.setItem('evo.barra6', mode);
  },

  toggleConsoleDrawer(drawer: Exclude<ConsoleDrawerId, null>) {
    setAppState('pulsoOpen', false);
    setAppState('consoleDrawer', (prev) => (prev === drawer ? null : drawer));
  },

  closeConsoleDrawer() {
    setAppState('consoleDrawer', null);
  },

  togglePulso() {
    setAppState('consoleDrawer', null);
    setAppState('pulsoOpen', (prev) => !prev);
  },

  setPulsoOpen(open: boolean) {
    if (open) setAppState('consoleDrawer', null);
    setAppState('pulsoOpen', open);
  },

  /** Estado de Detener leído del núcleo. Una orden en curso manda sobre una lectura anterior. */
  noteHalted(halted: boolean) {
    if (appState.haltBusy || appState.halt === halted) return;
    setAppState('halt', halted);
    applyThemeToDocument();
  },

  async loadHalt() {
    const res = await safeIpc(() => automation.status(null));
    if (res.ok) this.noteHalted(res.data.halted === true);
  },

  /** Detener: el núcleo para las sesiones, pausa las automatizaciones y rechaza envíos hasta reanudar. */
  async setHalt(next: boolean): Promise<{ ok: true; data: HaltReport } | { ok: false; error: string }> {
    if (appState.haltBusy) return { ok: false, error: 'Detener ya está en curso' };
    setAppState('haltBusy', true);
    const res = await safeIpc(() => automation.halt(next));
    setAppState('haltBusy', false);
    if (!res.ok) {
      await this.loadHalt();
      this.pushToast(`${next ? 'No se pudo confirmar la parada' : 'No se pudo reanudar'}: ${res.error.message}`, 'error');
      return { ok: false, error: res.error.message };
    }
    const report = res.data;
    setAppState('halt', report.halted);
    if (report.halted) {
      const pending = new Set(report.runs.filter((r) => r.error).map((r) => String(r.sessionId)));
      for (const sid of Object.keys(appState.streamingBySession)) {
        if (appState.streamingBySession[sid] && !pending.has(sid)) this.finishStream(sid, false);
      }
      const failed = report.runs.filter((r) => r.error).length + report.results.filter((r) => r.error).length;
      this.pushToast(failed ? `Envíos bloqueados, pero ${failed} ${failed === 1 ? 'proceso no ha confirmado' : 'procesos no han confirmado'} la parada` : 'Todo detenido hasta que reanudes', 'warn');
    } else {
      this.pushToast(report.automationsPaused ? 'Envíos reanudados. Las automatizaciones siguen en pausa: revísalas en Control' : 'Trabajo reanudado', report.automationsPaused ? 'warn' : 'ok');
    }
    applyThemeToDocument();
    void this.refreshSessions();
    return { ok: true, data: report };
  },

  toggleHalt() {
    return this.setHalt(!appState.halt);
  },

  toggleAutoComp() {
    const next = !appState.autoComp;
    setAppState('autoComp', next);
    safeStorage()?.setItem('e3.auto', next ? '1' : '0');
  },

  setComposition(comp: CompositionId) {
    setAppState('composition', comp);
    if (comp === 'conversacion') setAppState('corredera', 'closed');
    else if (comp === 'revision') setAppState('corredera', 'diff');
    else if (comp === 'supervision') setAppState('corredera', 'team');
    else if (comp === 'codigo') setAppState('corredera', 'files');
    else if (comp === 'studio') setAppState('corredera', 'studio');
  },

  setObjectivePolicy(key: keyof ObjectivePolicy, value: number) {
    const maxMap: Record<keyof ObjectivePolicy, number> = {
      autonomia: 2,
      rigor: 2,
      capacidad: 5,
      presupuesto: 2,
    };
    const clamped = Math.max(0, Math.min(maxMap[key], value));
    setAppState('objectivePolicy', key, clamped);
  },

  setFocusKey(key: FocusShortcut) {
    setAppState('focusKey', key);
    safeStorage()?.setItem('e3.focusKey', JSON.stringify(key));
  },

  setBrainView(view: BrainViewMode) {
    setAppState('brainView', view);
  },

  setBrainFilterType(t: AppState['brainFilterType']) {
    setAppState('brainFilterType', t);
  },

  setBrainFilterState(s: AppState['brainFilterState']) {
    setAppState('brainFilterState', s);
  },

  setActividadReading(r: AppState['actividadReading']) {
    setAppState('actividadReading', r);
  },

  setActividadFilter(f: AppState['actividadFilter']) {
    setAppState('actividadFilter', f);
  },

  setSettingsCat(cat: SettingsCatId, highlight: string | null = null) {
    setAppState('settingsCat', cat);
    setAppState('settingsHighlight', highlight);
    if (highlight) {
      setTimeout(() => {
        if (appState.settingsHighlight === highlight) setAppState('settingsHighlight', null);
      }, 1700);
    }
  },

  setSettingsQuery(q: string) {
    setAppState('settingsQuery', q);
  },
};

export { appState };
