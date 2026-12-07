// Único propietario reactivo del estado de Filigranas 2.0 (SolidJS createStore).
// Sustituye el estado global no tipado `S: any` y las capas de parches de `src/puente/*`.
import { batch } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import {
  api,
  brain,
  contextManifestsList,
  design,
  dockerContainers,
  engineering,
  git,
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
  type BrainEntry,
  type BrainInference,
  type ContextManifestRecord,
  type DesignScreen,
  type DockerContainer,
  type EngineeringSnapshot,
  type Entry,
  type GitStatus,
  type Group,
  type HomeActivityItem,
  type HomeSummary,
  type InboxItem,
  type JevDecisionRecord,
  type JevStatus,
  type LarryPlan,
  type LocalService,
  type Project,
  type ProviderHealth,
  type RecentSession,
  type RemoteServerStatus,
  type SandboxDiagnostics,
  type Session,
  type SystemMetrics,
  type Task,
  type TaskPlan,
} from '../ipc';
import {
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
import type { StreamTurnItem } from '../ui/components/StreamTurnList';
import { createAsyncLoadGuard } from '../ui/asyncGuard';
import type { JevSurfaceMode } from '../ui/jevContracts';
import { permissionJournal } from '../permissionJournal';
import { normalizeSessionMsg, parseHistoryEntry } from './domain/sessionProtocol';
import type { ComposerChip } from './domain/slashCommands';
import { hhmm } from './domain/formatters';
import { safeIpc } from './ipcTyped';

export type TempoMode = 'organico' | 'instrumental';
export type CorrederaTab = 'closed' | 'files' | 'diff' | 'studio' | 'spec';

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
}

export interface OpenEditorFile {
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
  focusMode: boolean;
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

  // Brain
  brainEntries: BrainEntry[];
  brainInferences: BrainInference[];
  brainQuery: string;

  // Ajustes / Proveedores / Servicios / Docker / Entorno
  providersHealth: ProviderHealth[];
  localServices: LocalService[];
  dockerContainers: DockerContainer[];
  sandboxDiagnostics: SandboxDiagnostics | null;
  remoteStatus: RemoteServerStatus | null;
  inboxItems: InboxItem[];
  larryPlan: LarryPlan | null;
  updateInfo: Record<string, unknown> | null;

  // Superficies H3 Jev en modo estricto solo-lectura (`observe_only`)
  jevMode: JevSurfaceMode;
  jevStatus: JevStatus | null;
  jevDecisions: JevDecisionRecord[];
  contextManifests: ContextManifestRecord[];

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

  return {
    version: UI_STORE_VERSION,
    theme: persisted?.theme ?? 'dark',
    themePref: persisted?.theme ?? 'dark',
    calma: persisted?.calma ?? false,
    tempo: 'organico',
    focusMode: persisted?.focusMode ?? false,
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

    brainEntries: [],
    brainInferences: [],
    brainQuery: '',

    providersHealth: [],
    localServices: [],
    dockerContainers: [],
    sandboxDiagnostics: null,
    remoteStatus: null,
    inboxItems: [],
    larryPlan: null,
    updateInfo: null,

    jevMode: 'observe_only',
    jevStatus: null,
    jevDecisions: [],
    contextManifests: [],

    toasts: [],
  };
}

const [appState, setAppState] = createStore<AppState>(createInitialState());
const projectLoadGuard = createAsyncLoadGuard();
const historyLoadGuard = createAsyncLoadGuard();
let toastSeq = 0;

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

export function applyThemeToDocument(): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  html.dataset.platform = appState.platform;
  html.dataset.tempo = appState.tempo;
  html.dataset.v6 = '1';
  if (appState.theme === 'light') {
    html.dataset.theme = 'light';
    delete html.dataset.tone;
  } else if (appState.theme === 'amoled') {
    html.dataset.theme = 'dark';
    html.dataset.tone = 'negro';
  } else {
    html.dataset.theme = 'dark';
    delete html.dataset.tone;
  }
  html.classList.toggle('calma', appState.calma);
  html.classList.toggle('focus-mode', appState.focusMode);
  html.dataset.amb = Object.values(appState.streamingBySession).some(Boolean)
    ? 'run'
    : Object.values(appState.permissionsBySession).some((p) => p.length > 0)
      ? 'wait'
      : 'idle';
}

export const appActions = {
  setNativeRuntime(native: boolean) {
    setAppState('nativeRuntime', native);
  },

  pushToast(message: string, kind: ToastNotice['kind'] = 'info') {
    const id = `t-${++toastSeq}`;
    setAppState('toasts', (prev) => [...prev.slice(-3), { id, message, kind }]);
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
    setAppState('theme', theme);
    setAppState('themePref', theme);
    applyThemeToDocument();
    persistPreferences();
  },

  setCalma(calma: boolean) {
    setAppState('calma', calma);
    applyThemeToDocument();
    persistPreferences();
  },

  setTempo(tempo: TempoMode) {
    setAppState('tempo', tempo);
    applyThemeToDocument();
  },

  setFocusMode(focus: boolean) {
    setAppState('focusMode', focus);
    applyThemeToDocument();
    persistPreferences();
  },

  toggleFocusMode() {
    this.setFocusMode(!appState.focusMode);
  },

  setDestination(dest: DestinationId) {
    setAppState('destination', dest);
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

  appendStreamDelta(sid: string, delta: string) {
    if (!delta) return;
    const existing = appState.turnsBySession[sid];
    if (!existing || existing.length === 0 || !appState.streamingBySession[sid]) {
      const nextTurn: StreamTurnItem = {
        id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'agent',
        author: 'Agente',
        text: delta,
        timestamp: Date.now(),
      };
      setAppState('turnsBySession', sid, (prev) => [...(prev ?? []), nextTurn]);
    } else {
      const lastIdx = existing.length - 1;
      setAppState('turnsBySession', sid, lastIdx, 'text', (prev) => prev + delta);
    }
    setAppState('streamingBySession', sid, true);
    applyThemeToDocument();
  },

  finalizeAssistantMessage(sid: string, text: string) {
    if (!text) return;
    const existing = appState.turnsBySession[sid];
    if (existing && existing.length > 0 && appState.streamingBySession[sid]) {
      const lastIdx = existing.length - 1;
      if (existing[lastIdx].role === 'agent') {
        setAppState('turnsBySession', sid, lastIdx, 'text', text);
        this.finishStream(sid);
        return;
      }
    }
    this.appendTurn(sid, {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'agent',
      author: 'Agente',
      text,
      timestamp: Date.now(),
    });
    this.finishStream(sid);
  },

  finishStream(sid: string) {
    setAppState('streamingBySession', sid, false);
    applyThemeToDocument();
    // Despachar el siguiente mensaje encolado si existe
    const queued = appState.queuedBySession[sid];
    if (queued && queued.length > 0) {
      const [next, ...rest] = queued;
      setAppState('queuedBySession', sid, rest);
      const num = Number(sid);
      const engine = appState.sessions[sid]?.engine ?? 'claude';
      this.appendTurn(sid, {
        id: `u-q-${Date.now()}`,
        role: 'user',
        author: 'Tú',
        text: next.text,
        timestamp: Date.now(),
      });
      if (Number.isFinite(num)) {
        void safeIpc(() => sessions.send(num, next.text, 'medium', null, [], engine, null)).then((res) => {
          if (!res.ok) this.pushToast(`No se pudo enviar mensaje encolado: ${res.error.message}`, 'error');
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
    const res = await safeIpc(() => sessions.respond(requestId, decision as 'accept' | 'acceptForSession' | 'decline'));
    if (res.ok) {
      permissionJournal.resolved(requestId);
      setAppState('permissionsBySession', sid, (prev) => (prev ?? []).filter((p) => p.requestId !== requestId));
      applyThemeToDocument();
      this.pushToast(allow ? 'Permiso concedido' : 'Permiso denegado', allow ? 'ok' : 'warn');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  setSessionModel(sid: string, model: string) {
    setAppState('modelBySession', sid, model);
    const numId = Number(sid);
    if (Number.isFinite(numId)) {
      void safeIpc(() => sessions.setOption(numId, 'model', model));
    }
    this.pushToast(`Modelo fijado: ${model}`, 'ok');
  },

  async setSessionPermissionMode(sid: string, mode: 'readonly' | 'ask' | 'auto' | 'full') {
    setAppState('permModeBySession', sid, mode);
    const numId = Number(sid);
    if (Number.isFinite(numId)) {
      const res = await safeIpc(() => sessions.permissionMode(numId, mode, appState.activeProject));
      if (!res.ok) {
        this.pushToast(res.error.message, 'error');
        return;
      }
    }
    this.pushToast(`Permisos de sesión: ${mode}`, 'ok');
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
    if (flowRes.ok) {
      batch(() => {
        setAppState('tasks', flowRes.data.tasks);
        setAppState('plans', flowRes.data.plans);
      });
    }
  },

  async refreshSessions() {
    const project = appState.activeProject;
    if (!project) return;
    const sessRes = await safeIpc(() => sessions.list(project));
    if (sessRes.ok) {
      const map: Record<string, Session> = {};
      for (const s of sessRes.data) map[String(s.id)] = s;
      setAppState('sessions', map);
    }
  },

  // --- Carga real desde el núcleo IPC ---
  async loadWorkspace() {
    setAppState('loading', true);
    const wsRes = await safeIpc(() => api.workspace());
    if (!wsRes.ok) {
      setAppState('loading', false);
      this.pushToast(`No se pudo cargar el espacio de trabajo: ${wsRes.error.message}`, 'error');
      return;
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

    const paths = ws.projects.filter((p) => !p.archived).map((p) => p.path);
    await Promise.allSettled([
      this.loadHome(paths, active),
      this.loadProvidersAndJev(),
      active ? this.selectProject(active) : Promise.resolve(),
    ]);
    setAppState('loading', false);
    applyThemeToDocument();
  },

  async loadHome(paths: string[], focus: string | null) {
    if (!paths.length) return;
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
  },

  setSessionEffort(sid: string, effort: string) {
    setAppState('effortBySession', sid, effort);
  },

  async renameSession(sid: string, title: string) {
    const numId = Number(sid);
    if (!Number.isFinite(numId) || !title.trim()) return;
    const res = await safeIpc(() => sessions.rename(numId, title.trim()));
    if (res.ok) {
      await this.refreshSessions();
      this.pushToast('Sesión renombrada', 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async pauseSession(sid: string) {
    const numId = Number(sid);
    if (!Number.isFinite(numId)) return;
    const res = await safeIpc(() => sessions.pause(numId));
    if (res.ok) {
      this.pushToast('Sesión pausada', 'info');
      await this.refreshSessions();
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async createSubsession(parentSid: string, engine = 'claude') {
    const numId = Number(parentSid);
    if (!Number.isFinite(numId)) return;
    const res = await safeIpc(() => sessions.createSubsession(numId, engine, null, null));
    if (res.ok) {
      await this.refreshSessions();
      this.openSessionInWorkbench(String(res.data.id));
      this.pushToast('Subsesión creada', 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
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
    if (!name.trim()) return;
    const res = await safeIpc(() => api.createProject(name.trim()));
    if (res.ok) {
      await this.loadWorkspace();
      this.pushToast(`Proyecto «${name.trim()}» creado`, 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async revealActiveProject() {
    if (!appState.activeProject) return;
    const res = await safeIpc(() => api.revealProject(appState.activeProject!));
    if (!res.ok) this.pushToast(res.error.message, 'error');
  },

  async proposeLarryCommits() {
    if (!appState.activeProject) return;
    const res = await safeIpc(() => larry.propose(appState.activeProject!, null));
    if (res.ok) {
      setAppState('larryPlan', res.data);
      this.pushToast(`Larry propuso ${res.data.commits.length} commit(s)`, 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },

  async applyLarryCommits() {
    if (!appState.activeProject || !appState.larryPlan) return;
    const res = await safeIpc(() => larry.commit(appState.activeProject!, null, appState.larryPlan!.commits, false));
    if (res.ok) {
      setAppState('larryPlan', null);
      await this.selectProject(appState.activeProject);
      this.pushToast(`Larry creó ${res.data.created.length} commit(s)`, 'ok');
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

  async checkUpdates() {
    const res = await safeIpc(() => updateCheck(null));
    if (res.ok) {
      setAppState('updateInfo', res.data);
      this.pushToast('Comprobación de actualizaciones completada', 'info');
    } else {
      this.pushToast(res.error.message, 'error');
    }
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
      }
    });
    persistPreferences();

    const [
      sessRes,
      gitRes,
      flowRes,
      brainRes,
      infRes,
      filesRes,
      svcRes,
      dockerRes,
      jevDecRes,
      manifestRes,
      studioRes,
      engRes,
      inboxRes,
    ] = await Promise.all([
      safeIpc(() => sessions.list(projectPath)),
      safeIpc(() => git.status(projectPath)),
      safeIpc(() => tasks.flow(projectPath)),
      safeIpc(() => brain.search(projectPath, appState.brainQuery, null)),
      safeIpc(() => brain.inferences(projectPath)),
      safeIpc(() => api.listDir(projectPath)),
      safeIpc(() => localServices.list(projectPath, null)),
      safeIpc(() => dockerContainers.list(projectPath)),
      safeIpc(() => jevDecisionsList(projectPath, 24)),
      safeIpc(() => contextManifestsList(projectPath, 24)),
      safeIpc(() => design.list(projectPath)),
      safeIpc(() => engineering.snapshot(projectPath)),
      safeIpc(() => inbox.list({ project: projectPath })),
    ]);

    if (!token.isCurrent()) return;

    batch(() => {
      if (sessRes.ok) {
        const map: Record<string, Session> = {};
        for (const s of sessRes.data) {
          map[String(s.id)] = s;
        }
        setAppState('sessions', map);
        const validIds = new Set(Object.keys(map));
        const fallback = sessRes.data[0] ? String(sessRes.data[0].id) : null;
        setAppState('chatLayout', (cur) => restoreChatLayout(cur, validIds, fallback));
        if (fallback) {
          void this.loadSessionHistory(fallback);
        }
      }
      if (gitRes.ok) setAppState('gitStatus', gitRes.data);
      if (flowRes.ok) {
        setAppState('tasks', flowRes.data.tasks);
        setAppState('plans', flowRes.data.plans);
      }
      if (brainRes.ok) setAppState('brainEntries', brainRes.data);
      if (infRes.ok) setAppState('brainInferences', infRes.data);
      if (filesRes.ok) setAppState('workspaceFiles', filesRes.data);
      if (svcRes.ok) setAppState('localServices', svcRes.data);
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
      setAppState('larryPlan', null);
    });
  },

  async loadSessionHistory(sid: string) {
    const numId = Number(sid);
    if (!Number.isFinite(numId)) return;
    const token = historyLoadGuard.begin();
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
    const res = await safeIpc(() => sessions.history(numId));
    if (!res.ok || !token.isCurrent()) return;
    // No pisar turnos en curso si la sesión está haciendo streaming
    if (appState.streamingBySession[sid]) return;
    const turns: StreamTurnItem[] = [];
    for (let idx = 0; idx < (res.data ?? []).length; idx++) {
      const parsed = parseHistoryEntry(res.data[idx], sid, idx);
      if (parsed) turns.push(parsed);
    }
    setAppState('turnsBySession', sid, turns);
  },

  async createSession(engine = 'claude') {
    const project = appState.activeProject;
    if (!project) return null;
    const res = await safeIpc(() => sessions.create(project, engine, null, null));
    if (!res.ok) {
      this.pushToast(`No se pudo crear sesión: ${res.error.message}`, 'error');
      return null;
    }
    const created = res.data;
    const sid = String(created.id);
    const listRes = await safeIpc(() => sessions.list(project));
    if (listRes.ok) {
      const map: Record<string, Session> = {};
      for (const s of listRes.data) map[String(s.id)] = s;
      setAppState('sessions', map);
    }
    this.openSessionInWorkbench(sid);
    this.pushToast('Nueva sesión lista', 'ok');
    return sid;
  },

  async openFileInEditor(filePath: string) {
    const res = await safeIpc(() => api.readText(filePath, null));
    if (!res.ok) {
      this.pushToast(`No se pudo abrir archivo: ${res.error.message}`, 'error');
      return;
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
      path: filePath,
      content: res.data,
      language: langMap[ext] ?? 'plaintext',
      dirty: false,
    });
    setAppState('corredera', 'files');
  },

  async saveOpenFile(content: string) {
    const current = appState.openFile;
    if (!current) return;
    const res = await safeIpc(() => api.writeText(current.path, content, null, current.content));
    if (!res.ok) {
      this.pushToast(`Error al guardar: ${res.error.message}`, 'error');
      return;
    }
    setAppState('openFile', { ...current, content, dirty: false });
    this.pushToast('Archivo guardado', 'ok');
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

  async searchBrain(query: string) {
    setAppState('brainQuery', query);
    const res = await safeIpc(() => brain.search(appState.activeProject, query, null));
    if (res.ok) setAppState('brainEntries', res.data);
  },

  async decideBrainInference(id: number, approve: boolean, share: boolean) {
    const project = appState.activeProject;
    if (!project) return;
    const res = await safeIpc(() => brain.decide(project, id, approve, share));
    if (res.ok) {
      setAppState('brainInferences', (prev) => prev.filter((i) => i.id !== id));
      await this.searchBrain(appState.brainQuery);
      this.pushToast(approve ? 'Inferencia aprobada en Brain' : 'Inferencia descartada', 'ok');
    } else {
      this.pushToast(res.error.message, 'error');
    }
  },
};

export { appState };
