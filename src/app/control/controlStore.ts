// Estado reactivo y conexión IPC de la superficie de control H4.9.
// Propietario aislado en `src/app/control/` para no colisionar con `src/app/store.ts` (PR #148).
import { createStore } from 'solid-js/store';
import {
  automation,
  browserQa,
  cancelReview,
  h3Admission,
  engineering,
  integrations,
  jevMando,
  qaPolicy,
  type EncargoListItem,
  type GlobalAutomationStatus,
  type IntegrationStep,
  type IntegrationView,
  type JevOrchestrationState,
  type QaMutationGrant,
  type QaRuntimeCommand,
  type QaSession,
  type RuntimeSupervisionSnapshot,
} from '../../ipc';
import { normalizeAppError, safeIpc, type TypedAppError } from '../ipcTyped';
import { appActions } from '../store';
import {
  APPROVAL_TTL_MS,
  attentionActions,
  buildKillSwitchReport,
  canGrantPublicQa,
  QA_ACTOR,
  qaMutationBinding,
  computeApprovalFingerprint,
  deriveEncargosFallback,
  enrichActionItem,
  evaluateApprovalValidity,
  type ApprovalReviewSession,
  type ControlActionItem,
  type ControlEncargoItem,
  type ControlTabId,
  type KillSwitchReport,
  type StopResultPayload,
} from './controlLogic';

type QaControlAction = 'take_control' | 'pause' | 'resume' | 'stop';
type OpenQa = {
  session: QaSession;
  url: string;
  step: number;
  control: (action: QaControlAction) => Promise<void>;
  stopConfirmed: () => void;
};
type LiveQaGrant = {
  sessionId: number;
  leaseGeneration: number | undefined;
  origin: string;
  actionSummary: string;
  expiresAt: number;
  mutation: QaMutationGrant | null;
  paramsJson: string;
};
type HaltDetails = {
  stopped: { sessionId: number; project: string }[];
  unconfirmed: number[];
  qaRevoked: number;
};

export interface ControlState {
  open: boolean;
  activeTab: ControlTabId;
  project: string | null;
  loading: boolean;
  disconnected: boolean;
  error: TypedAppError | null;
  automationStatus: GlobalAutomationStatus | null;
  integrations: IntegrationView[];
  supervision: RuntimeSupervisionSnapshot | null;
  jevState: JevOrchestrationState | null;
  encargos: ControlEncargoItem[];
  selectedEncargoId: number | null;
  journeySteps: IntegrationStep[];
  journeyLoading: boolean;
  journeyError: TypedAppError | null;
  actions: ControlActionItem[];
  killSwitchReport: KillSwitchReport | null;
  killSwitchBusy: boolean;
  resumeConfirmOpen: boolean;
  resumeConfirmAck: 'halt' | 'automations' | null;
  approvalReview: ApprovalReviewSession | null;
  approvalCodeInput: string;
  approvalBusy: boolean;
  approvalError: TypedAppError | null;
  qaGrants: LiveQaGrant[];
  openQa: OpenQa | null;
  haltDetails: HaltDetails;
  haltConfirmed: boolean;
  budgetBusy: boolean;
  resumedEncargos: number[];
  qaBusy: boolean;
  qaError: TypedAppError | null;
  lastUpdatedMs: number | null;
}

const initialState: ControlState = {
  open: false,
  activeTab: 'killswitch',
  project: null,
  loading: false,
  disconnected: false,
  error: null,
  automationStatus: null,
  integrations: [],
  supervision: null,
  jevState: null,
  encargos: [],
  selectedEncargoId: null,
  journeySteps: [],
  journeyLoading: false,
  journeyError: null,
  actions: [],
  killSwitchReport: null,
  killSwitchBusy: false,
  resumeConfirmOpen: false,
  resumeConfirmAck: null,
  approvalReview: null,
  approvalCodeInput: '',
  approvalBusy: false,
  approvalError: null,
  qaGrants: [],
  openQa: null,
  haltDetails: { stopped: [], unconfirmed: [], qaRevoked: 0 },
  haltConfirmed: false,
  budgetBusy: false,
  resumedEncargos: [],
  qaBusy: false,
  qaError: null,
  lastUpdatedMs: null,
};

const [controlState, setControlState] = createStore<ControlState>(initialState);

export const pendingAttention = () => attentionActions(controlState.actions);
/** Proyecto al que pertenecen las acciones de `pendingAttention` (el que cargó el panel de control). */
export const attentionProject = () => controlState.project;
export const globallyPaused = () => controlState.automationStatus?.globalPaused === true;

let refreshSeq = 0;
let journeySeq = 0;
let approvalSeq = 0;
/** Época de proyecto: sube en cada cambio de proyecto, así `A → B → A` invalida también las respuestas de la primera A. */
let projectEpoch = 0;
let backendListsActions = false;

function noteStatus(status: GlobalAutomationStatus): void {
  const halted = status.halted === true;
  if (halted !== (controlState.automationStatus?.halted === true)) {
    setControlState({ resumeConfirmOpen: false, resumeConfirmAck: null });
  }
  setControlState('automationStatus', status);
  if (!halted) setControlState('haltConfirmed', false);
  appActions.noteHalted(halted);
}

/** Captura proyecto y época antes de un `await`; la función devuelta dice si la respuesta sigue siendo del proyecto vigente. */
function projectGuard(): () => boolean {
  const epoch = projectEpoch;
  const project = controlState.project;
  return () => epoch === projectEpoch && project === controlState.project;
}

/**
 * Cambia el proyecto propietario del panel y limpia todo lo que pertenecía al anterior:
 * aprobaciones, revisión abierta (se cancela en el núcleo), encargos, recorrido, supervisión y grants QA.
 * El kill-switch es global y se conserva.
 */
function switchProject(project: string | null): void {
  if (controlState.project === project) return;
  projectEpoch += 1;
  journeySeq += 1;
  const rev = controlState.approvalReview;
  if (rev) void safeIpc(() => cancelReview(rev.reviewId));
  setControlState({
    project,
    integrations: [],
    supervision: null,
    jevState: null,
    encargos: [],
    actions: [],
    selectedEncargoId: null,
    journeySteps: [],
    journeyLoading: false,
    journeyError: null,
    approvalReview: null,
    approvalCodeInput: '',
    approvalBusy: false,
    approvalError: null,
    qaBusy: false,
    budgetBusy: false,
    resumedEncargos: [],
    qaError: null,
  });
}

function isDisconnectedError(err: TypedAppError): boolean {
  const m = err.message.toLowerCase();
  return (
    err.code === 'NETWORK' ||
    err.code === 'TIMEOUT' ||
    m.includes('ipc') ||
    m.includes('connection refused') ||
    m.includes('disconnected') ||
    m.includes('__tauri_internals__')
  );
}

function mapEncargoListItems(
  items: EncargoListItem[],
  autoStatus: GlobalAutomationStatus,
): ControlEncargoItem[] {
  const rootsByEncargo = new Map<number, GlobalAutomationStatus['roots'][number]>();
  for (const r of autoStatus.roots) {
    const m = /^encargo:(\d+)$/.exec(r.incidentKey);
    if (m) rootsByEncargo.set(Number(m[1]), r);
  }
  return items.map((e) => {
    const root = rootsByEncargo.get(e.id);
    const isBlocked = e.admissionStatus.startsWith('blocked_') || e.status === 'blocked';
    return {
      id: e.id,
      taskId: e.taskId,
      role: e.role,
      recipe: e.recipe,
      status: e.status,
      admissionStatus: e.admissionStatus,
      riskProfile: e.riskProfile,
      isolationMode: e.isolationMode,
      userInstruction: e.userInstruction,
      baseSha: e.baseSha ?? '',
      blockReason: isBlocked && e.admissionReason ? e.admissionReason : null,
      repairsUsed: root?.repairsUsed ?? 0,
      stagingDeploysUsed: root?.stagingDeploysUsed ?? 0,
      createdAt: e.createdAt,
    };
  });
}

async function loadJourneyForEncargo(project: string, encargoId: number): Promise<void> {
  const seq = ++journeySeq;
  const current = projectGuard();
  if (project !== controlState.project) return;
  setControlState({ journeyLoading: true, journeyError: null });
  const res = await safeIpc(() => integrations.journey(project, encargoId));
  // Un recorrido tardío de otro proyecto o de otro encargo jamás pisa el vigente.
  if (seq !== journeySeq || !current() || controlState.selectedEncargoId !== encargoId) return;
  if (!res.ok) {
    setControlState({
      journeyLoading: false,
      journeySteps: [],
      journeyError: res.error,
    });
    return;
  }
  const steps = res.data;
  setControlState({
    journeyLoading: false,
    journeySteps: steps,
    journeyError: null,
  });

  // Si el backend aún no expone listado global de acciones, proyectar las del recorrido del encargo seleccionado.
  if (!backendListsActions) {
    const fromSteps: ControlActionItem[] = [];
    for (const s of steps) {
      if (s.actionId == null) continue;
      if (s.status === 'reserved' || s.status === 'uncertain' || s.status === 'running') {
        const provider = (s.operation ?? '').split('.')[0] || 'integracion';
        let targetKey = s.step;
        let intentJson = '{}';
        if (s.observed) {
          try {
            const parsed = JSON.parse(s.observed) as Record<string, unknown>;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              if (typeof parsed.targetKey === 'string' && parsed.targetKey.trim()) {
                targetKey = parsed.targetKey.trim();
              } else if (typeof parsed.zone === 'string' && typeof parsed.record === 'string') {
                targetKey = `${parsed.record} (${parsed.zone})`;
              } else if (typeof parsed.service === 'string' && parsed.service.trim()) {
                targetKey = parsed.service.trim();
              }
              intentJson = s.observed;
            }
          } catch {
            // `observed` no es JSON de plan; se mantiene incompleto y bloqueado.
          }
        }
        fromSteps.push(
          enrichActionItem(
            {
              id: s.actionId,
              rootId: `encargo:${encargoId}`,
              kind: s.operation === 'coolify.deploy_staging' ? 'staging_deploy' : 'external_mutation',
              provider,
              targetKey,
              headSha: s.headSha,
              intentJson,
              status: s.status as ControlActionItem['status'],
              observed: s.observed,
              createdAt: Math.floor(Date.now() / 1000),
              updatedAt: Math.floor(Date.now() / 1000),
              encargoId,
              operation: s.operation,
              needsApproval: s.needsApproval,
            },
            controlState.integrations,
          ),
        );
      }
    }
    setControlState('actions', fromSteps);
  }
}

const resumeScope = () => controlState.automationStatus?.halted ? 'halt' : 'automations';

export const controlActions = {
  open(tab?: ControlTabId, project?: string | null) {
    if (project !== undefined) switchProject(project);
    if (tab) controlActions.setTab(tab);
    setControlState({
      open: true,
      ...(tab ? { activeTab: tab } : {}),
    });
    void controlActions.refresh(controlState.project);
  },

  close() {
    approvalSeq += 1;
    if (controlState.approvalReview) {
      void cancelReview(controlState.approvalReview.reviewId).catch(() => {});
    }
    setControlState({
      open: false,
      resumeConfirmOpen: false,
      resumeConfirmAck: null,
      approvalReview: null,
      approvalCodeInput: '',
      approvalBusy: false,
      approvalError: null,
    });
  },

  toggle(project?: string | null) {
    if (controlState.open) {
      controlActions.close();
    } else {
      controlActions.open(undefined, project);
    }
  },

  setTab(tab: ControlTabId) {
    if (tab === controlState.activeTab) return;
    controlActions.cancelResumeConfirm();
    void controlActions.cancelApprovalReview();
    setControlState('activeTab', tab);
  },

  setProject(project: string | null) {
    if (controlState.project === project) return;
    switchProject(project);
    if (controlState.open) {
      void controlActions.refresh(project);
    } else {
      refreshSeq += 1; // Descarta una carga en curso del proyecto anterior.
      setControlState('loading', false);
      void controlActions.refreshAttention();
    }
  },

  /** Lectura ligera para los avisos con el panel cerrado: sin comprobar la salud de las integraciones. */
  async refreshAttention(): Promise<void> {
    const { project } = controlState;
    const seq = refreshSeq;
    const [statusRes, actRes] = await Promise.all([
      safeIpc(() => automation.status(project)),
      project ? safeIpc(() => integrations.actions(project)) : null,
    ]);
    if (seq !== refreshSeq || project !== controlState.project) return;
    if (statusRes.ok) noteStatus(statusRes.data);
    if (actRes?.ok) {
      setControlState('actions', actRes.data.map((a) => enrichActionItem(a as ControlActionItem, controlState.integrations)));
    }
  },

  togglePause(project: string | null) {
    if (controlState.automationStatus?.halted) {
      controlActions.open('killswitch', project);
    } else if (globallyPaused()) {
      void controlActions.setAutomationsEnabled(true);
    } else {
      void controlActions.triggerEmergencyStop(project);
    }
  },

  async refresh(projectOverride?: string | null): Promise<void> {
    const seq = ++refreshSeq;
    const project = projectOverride !== undefined ? projectOverride : controlState.project;
    switchProject(project);
    const current = projectGuard();
    setControlState({ loading: true, error: null, disconnected: false });

    const statusRes = await safeIpc(() => automation.status(project));
    if (seq !== refreshSeq || !current()) return;

    if (!statusRes.ok) {
      setControlState({
        loading: false,
        disconnected: isDisconnectedError(statusRes.error),
        error: statusRes.error,
      });
      return;
    }

    const autoStatus = statusRes.data;
    noteStatus(autoStatus);

    if (!project) {
      setControlState({
        loading: false,
        integrations: [],
        supervision: null,
        jevState: null,
        encargos: [],
        journeySteps: [],
        actions: [],
        lastUpdatedMs: Date.now(),
      });
      return;
    }

    const [intRes, supRes, jevRes, actRes, encRes] = await Promise.all([
      safeIpc(() => integrations.status(project)),
      safeIpc(() => h3Admission.supervisionSnapshot(project)),
      safeIpc(() => jevMando.estado(project)),
      safeIpc(() => integrations.actions(project)),
      safeIpc(() => integrations.encargos(project)),
    ]);

    if (seq !== refreshSeq || !current()) return;

    const firstErr = !intRes.ok ? intRes.error : !supRes.ok ? supRes.error : !jevRes.ok ? jevRes.error : null;
    const caps = intRes.ok ? intRes.data : [];
    const sup = supRes.ok ? supRes.data : null;
    const jev = jevRes.ok ? jevRes.data : null;

    backendListsActions = actRes.ok;
    const actions = actRes.ok
      ? actRes.data.map((a) => enrichActionItem(a as ControlActionItem, caps))
      : [];

    const encargos = encRes.ok
      ? mapEncargoListItems(encRes.data, autoStatus)
      : deriveEncargosFallback(sup, autoStatus);

    const nextSelected =
      controlState.selectedEncargoId && encargos.some((e) => e.id === controlState.selectedEncargoId)
        ? controlState.selectedEncargoId
        : (encargos[0]?.id ?? null);

    setControlState({
      loading: false,
      disconnected: firstErr ? isDisconnectedError(firstErr) : false,
      error: firstErr,
      integrations: caps,
      supervision: sup,
      jevState: jev,
      actions,
      encargos,
      selectedEncargoId: nextSelected,
      lastUpdatedMs: Date.now(),
    });

    if (nextSelected !== null) {
      await loadJourneyForEncargo(project, nextSelected);
    } else {
      setControlState({ journeySteps: [], journeyError: null, journeyLoading: false });
    }
  },

  async selectEncargo(encargoId: number): Promise<void> {
    if (!controlState.encargos.some((e) => e.id === encargoId)) return;
    setControlState('selectedEncargoId', encargoId);
    if (controlState.project) {
      await loadJourneyForEncargo(controlState.project, encargoId);
    }
  },

  /**
   * Kill-switch: parar con UNA acción.
   * Nunca oculta un error ni presenta un fallo como «detenido».
   */
  /** «Parar todo»: la misma orden que Detener, con el informe de cada integración. */
  stopEverything(): Promise<void> {
    return controlActions.triggerEmergencyStop(undefined, true);
  },

  async triggerEmergencyStop(projectOverride?: string | null, everything = false): Promise<void> {
    if (controlState.killSwitchBusy) return;
    if (projectOverride !== undefined) switchProject(projectOverride);
    const liveBeforeStop = liveQaGrants(Date.now(), controlState.openQa?.session);
    const previousHalt = controlState.haltDetails;
    setControlState({
      open: true,
      activeTab: 'killswitch',
      killSwitchBusy: true,
      resumeConfirmOpen: false,
      resumeConfirmAck: null,
      error: null,
    });

    let stopError: string | null = null;
    let structuredResults: StopResultPayload[] | null = null;
    let haltDetails = previousHalt;

    const halt = everything ? await appActions.setHalt(true) : null;
    const ksRes = everything ? null : await safeIpc(() => integrations.killSwitch(true));
    if (halt) {
      if (halt.ok) {
        structuredResults = halt.data.results;
        const pending = halt.data.runs.filter((r) => r.error);
        const stopped = new Map(previousHalt.stopped.map(run => [run.sessionId, run]));
        for (const run of halt.data.runs) {
          if (run.error === null && run.sessionId !== null) {
            stopped.set(run.sessionId, { sessionId: run.sessionId, project: run.project });
          }
        }
        const qaStopped = halt.data.results.some(result => result.id === 'browser_qa' && !result.error && result.report);
        haltDetails = {
          stopped: [...stopped.values()],
          unconfirmed: pending.flatMap(run => run.sessionId === null ? [] : [run.sessionId]),
          qaRevoked: previousHalt.qaRevoked + (qaStopped ? liveBeforeStop.length : 0),
        };
        if (qaStopped) {
          controlState.openQa?.stopConfirmed();
          setControlState('qaGrants', []);
        }
        if (!halt.data.halted || !halt.data.automationsPaused) stopError = 'El núcleo no confirmó la parada.';
        if (pending.length) stopError = `Sesiones sin confirmar la parada: ${pending.map((r) => `${r.sessionId ?? r.project} (${r.error})`).join('; ')}`;
      } else {
        stopError = halt.error;
      }
    } else if (ksRes?.ok) {
      structuredResults = ksRes.data.results;
    } else if (ksRes) {
      stopError = ksRes.error.message;
    }

    // Siempre releer el estado persistido real del backend tras el intento de parada,
    // en el proyecto vigente (si el usuario cambió de proyecto durante la parada, no se vuelve al anterior).
    const status = await safeIpc(() => automation.status(controlState.project));
    await controlActions.refresh();
    const actualPaused = status.ok && status.data.globalPaused && (!everything || status.data.halted === true);
    if (!status.ok && !stopError) {
      stopError = `No se pudo releer el estado tras la parada: ${status.error.message}`;
    }
    const uncertainActions = controlState.actions.filter((a) => a.status === 'uncertain');

    const report = buildKillSwitchReport({
      paused: actualPaused,
      structuredResults,
      integrations: controlState.integrations,
      uncertainActions,
      error: stopError,
    });

    setControlState({
      killSwitchReport: report,
      haltDetails,
      ...(everything ? { haltConfirmed: actualPaused && report.tone !== 'error' } : {}),
      killSwitchBusy: false,
    });
  },

  openResumeConfirm() {
    setControlState({ resumeConfirmOpen: true, resumeConfirmAck: null });
  },

  cancelResumeConfirm() {
    setControlState({ resumeConfirmOpen: false, resumeConfirmAck: null });
  },

  setResumeConfirmAck(ack: boolean) {
    setControlState('resumeConfirmAck', ack ? resumeScope() : null);
  },

  resumeAcknowledged(): boolean {
    return controlState.resumeConfirmAck === resumeScope();
  },

  /**
   * Reanudar requiere confirmación explícita del usuario.
   */
  async confirmResume(): Promise<void> {
    if (!controlState.resumeConfirmOpen || !controlActions.resumeAcknowledged() || controlState.killSwitchBusy) return;
    setControlState({ killSwitchBusy: true, error: null });
    const halted = controlState.automationStatus?.halted === true;
    const stopped = controlState.haltDetails.stopped;
    if (halted) {
      const res = await appActions.setHalt(false);
      if (!res.ok || res.data.halted) {
        setControlState({
          killSwitchBusy: false, resumeConfirmOpen: false, resumeConfirmAck: null,
          error: normalizeAppError(res.ok ? 'El núcleo mantiene la parada activa.' : res.error),
        });
        return;
      }
      if (controlState.automationStatus) {
        noteStatus({
          ...controlState.automationStatus,
          halted: res.data.halted,
          globalPaused: res.data.automationsPaused,
        });
      }
      setControlState('haltConfirmed', false);
    } else if (!stopped.length) {
      const res = await safeIpc(() => automation.setGlobalPaused(false));
      if (!res.ok) {
        setControlState({ killSwitchBusy: false, resumeConfirmOpen: false, resumeConfirmAck: null, error: res.error });
        return;
      }
    }
    const pending: HaltDetails['stopped'] = [];
    for (const run of stopped) {
      if (!(await appActions.resumeSession(String(run.sessionId), run.project))) pending.push(run);
    }
    await controlActions.refresh();
    setControlState({
      resumeConfirmOpen: false,
      resumeConfirmAck: null,
      killSwitchBusy: false,
      killSwitchReport: null,
      haltDetails: { ...initialState.haltDetails, stopped: pending },
    });
  },

  resumeWithConfirmation() {
    if (!controlState.resumeConfirmOpen) {
      controlActions.openResumeConfirm();
      return;
    }
    controlActions.setResumeConfirmAck(true);
    return controlActions.confirmResume();
  },

  async setAutomationsEnabled(enabled: boolean): Promise<void> {
    if (controlState.killSwitchBusy || controlState.automationStatus?.halted) return;
    if (!enabled) return controlActions.triggerEmergencyStop();
    setControlState({ killSwitchBusy: true, error: null });
    const res = await safeIpc(() => automation.setGlobalPaused(false));
    if (res.ok) {
      await controlActions.refresh();
      setControlState('killSwitchReport', null);
    } else {
      setControlState('error', res.error);
    }
    setControlState('killSwitchBusy', false);
  },

  async setJevMode(mode: JevOrchestrationState['modo']): Promise<void> {
    const project = controlState.project;
    if (!project || controlState.jevState?.modo === mode) return;
    const current = projectGuard();
    const res = await safeIpc(() => jevMando.fijarModo(project, mode));
    if (!current()) return;
    if (res.ok) await controlActions.refresh(project);
    else setControlState('error', res.error);
  },

  async extendBudget(encargoId: number): Promise<void> {
    const project = controlState.project;
    const encargo = controlState.encargos.find(item => item.id === encargoId);
    if (!project || controlState.budgetBusy || encargo?.admissionStatus !== 'blocked_budget') return;
    const current = projectGuard();
    setControlState({ budgetBusy: true, error: null });
    const res = await safeIpc(async () => {
      const policy = await engineering.getAutonomyPolicy(project);
      const { revokedAt: _revokedAt, ...fields } = policy;
      await engineering.saveAutonomyPolicy({
        ...fields,
        maxBudgetCents: (policy.maxBudgetCents ?? 0) + 500,
      });
      return h3Admission.admitEncargo({ project, encargoId });
    });
    if (!current()) return;
    await controlActions.refresh(project);
    if (!current()) return;
    setControlState('budgetBusy', false);
    if (!res.ok || !res.data.admitted || res.data.status !== 'admitted') {
      setControlState('error', res.ok ? normalizeAppError(res.data.reason) : res.error);
      return;
    }
    setControlState('resumedEncargos', ids => [...ids, encargoId]);
  },

  async setIntegrationJevEnabled(id: string, enabled: boolean): Promise<void> {
    const project = controlState.project;
    if (!project) return;
    // Doble barrera defensiva: la interfaz nunca solicita habilitar un gate cerrado.
    const cap = controlState.integrations.find((c) => c.id === id);
    if (!cap || cap.jevGate === null) return;

    const current = projectGuard();
    const res = await safeIpc(() => integrations.setJev(project, id, enabled));
    if (!current()) return;
    if (!res.ok) {
      setControlState('error', res.error);
      return;
    }
    await controlActions.refresh(project);
  },

  async startApprovalReview(action: ControlActionItem): Promise<void> {
    const project = controlState.project;
    if (!project) return;
    if (action.approvalBlocked) {
      setControlState(
        'approvalError',
        normalizeAppError(`Aprobación bloqueada: ${action.approvalBlockReasons.join(' ')}`),
      );
      return;
    }
    if (controlState.approvalReview) {
      void cancelReview(controlState.approvalReview.reviewId).catch(() => {});
    }
    setControlState({
      approvalBusy: true,
      approvalReview: null,
      approvalError: null,
      approvalCodeInput: '',
    });

    const current = projectGuard();
    const seq = ++approvalSeq;
    const res = await safeIpc(() => integrations.review(project, action.id));
    if (!current() || seq !== approvalSeq) {
      // La revisión pertenece a un proyecto que ya no está en pantalla: se cancela en el núcleo y no se muestra.
      if (res.ok) void safeIpc(() => cancelReview(res.data.id));
      return;
    }
    if (!res.ok) {
      setControlState({
        approvalBusy: false,
        approvalReview: null,
        approvalError: res.error,
      });
      return;
    }

    const now = Date.now();
    setControlState({
      approvalBusy: false,
      approvalReview: {
        actionId: action.id,
        reviewId: res.data.id,
        message: res.data.message,
        code: res.data.code,
        startedAtMs: now,
        expiresAtMs: now + APPROVAL_TTL_MS,
        contentFingerprint: computeApprovalFingerprint(action),
      },
      approvalCodeInput: '',
      approvalError: null,
    });
  },

  setApprovalCodeInput(value: string) {
    setControlState('approvalCodeInput', value);
  },

  async cancelApprovalReview(): Promise<void> {
    approvalSeq += 1;
    const rev = controlState.approvalReview;
    setControlState({
      approvalReview: null,
      approvalCodeInput: '',
      approvalBusy: false,
      approvalError: null,
    });
    if (rev) {
      await safeIpc(() => cancelReview(rev.reviewId));
    }
  },

  async confirmApproval(action: ControlActionItem): Promise<void> {
    const project = controlState.project;
    const rev = controlState.approvalReview;
    if (!project || !rev || rev.actionId !== action.id || controlState.approvalBusy) return;
    if (action.approvalBlocked) {
      setControlState(
        'approvalError',
        normalizeAppError(`Aprobación bloqueada: ${action.approvalBlockReasons.join(' ')}`),
      );
      return;
    }

    // La aprobación está atada a la intención revisada: contenido idéntico, dentro del TTL y código exacto.
    const current0 = controlState.actions.find((a) => a.id === action.id) ?? null;
    const validity = evaluateApprovalValidity(rev, current0, Date.now());
    if (!validity.valid) {
      setControlState(
        'approvalError',
        normalizeAppError(
          validity.reason === 'ttl'
            ? 'La revisión ha caducado: revísala de nuevo antes de aprobar.'
            : 'El contenido cambió tras abrir la revisión: revísala de nuevo antes de aprobar.',
        ),
      );
      return;
    }
    const typed = controlState.approvalCodeInput.trim();
    if (typed !== rev.code) {
      setControlState('approvalError', normalizeAppError('El código escrito no coincide con el de la revisión.'));
      return;
    }

    setControlState({ approvalBusy: true, approvalError: null });
    const current = projectGuard();
    const res = await safeIpc(() =>
      integrations.approve(project, action.id, {
        id: rev.reviewId,
        typed,
      }),
    );
    // Respuesta tardía de otro proyecto: no toca aprobaciones ni errores del vigente.
    if (!current()) return;

    if (!res.ok) {
      // Un error jamás se presenta como «aprobado».
      setControlState({
        approvalBusy: false,
        approvalError: res.error,
      });
      return;
    }

    // El estado de la acción sale de la respuesta real del núcleo, nunca se supone «aprobado».
    const approved = res.data;
    setControlState('actions', (list) =>
      list.map((a) =>
        a.id === approved.id
          ? enrichActionItem({ ...a, ...approved, encargoId: a.encargoId, operation: a.operation, needsApproval: a.needsApproval }, controlState.integrations)
          : a,
      ),
    );

    setControlState({
      approvalBusy: false,
      approvalReview: null,
      approvalCodeInput: '',
      approvalError: null,
    });
    await controlActions.refresh(project);
  },

  async rejectAction(action: ControlActionItem): Promise<void> {
    if (controlState.approvalReview?.actionId === action.id) {
      await controlActions.cancelApprovalReview();
    }
    setControlState({ approvalBusy: true, approvalError: null });
    const current = projectGuard();
    const res = await safeIpc(() =>
      automation.reconcile(action.id, 'cancelled', 'Rechazado por el usuario desde la superficie de control'),
    );
    if (!current()) return;
    if (!res.ok) {
      setControlState({
        approvalBusy: false,
        approvalError: res.error,
      });
      return;
    }
    setControlState({ approvalBusy: false, approvalError: null });
    await controlActions.refresh();
  },

  async reconcileUncertainAction(actionId: number): Promise<void> {
    const project = controlState.project;
    if (!project) return;
    setControlState({ error: null });
    const current = projectGuard();
    const res = await safeIpc(() => integrations.resume(project, actionId));
    if (!current()) return;
    if (!res.ok) {
      setControlState('error', res.error);
      return;
    }
    await controlActions.refresh(project);
  },

  async cancelEncargo(encargoId: number): Promise<void> {
    const project = controlState.project;
    if (!project) return;
    setControlState({ error: null });
    const current = projectGuard();
    const res = await safeIpc(() => integrations.cancel(project, encargoId));
    if (!current()) return;
    if (!res.ok) {
      setControlState('error', res.error);
      return;
    }
    await controlActions.refresh(project);
  },

  noteQa(openQa: OpenQa | null, previousId?: number) {
    if (!openQa && controlState.openQa?.session.id !== previousId) return;
    if (previousId !== undefined) {
      setControlState('qaGrants', grants => grants.filter(grant =>
        grant.sessionId !== previousId ||
        (openQa?.session.id === previousId && openQa.session.leaseGeneration === grant.leaseGeneration)));
    }
    if (controlState.openQa?.session.id !== openQa?.session.id) {
      setControlState({ qaBusy: false, qaError: null });
    }
    setControlState('openQa', openQa);
  },

  async grantQaMutation(command: QaRuntimeCommand, reason: string): Promise<boolean> {
    const qa = activeQa();
    if (!qa || qa.session.status !== 'running' || globallyPaused() || controlState.qaBusy || !reason.trim()) return false;
    const binding = qaMutationBinding(command, qa.url);
    return updateQaGrant(qa.session, async () => {
      const actionSummary = `${qaActionLabel(command.kind)} en ${binding.targetSelector}`;
      const mutation = await qaPolicy.grantMutation({
        ...binding,
        project: qa.session.project,
        sessionId: qa.session.id,
        actionSummary: `${actionSummary} · ${reason.trim()}`,
      });
      return { ...mutation, actionSummary, mutation, paramsJson: binding.paramsJson };
    });
  },

  async grantQaPublicOrigin(): Promise<boolean> {
    const qa = activeQa();
    if (!qa || !canGrantPublicQa(qa.session) || controlState.qaBusy || globallyPaused()) return false;
    const { session } = qa;
    return updateQaGrant(session, async () => ({
      sessionId: session.id,
      origin: session.allowlist[0],
      leaseGeneration: session.leaseGeneration,
      actionSummary: `Ver ${new URL(session.allowlist[0]).hostname}`,
      expiresAt: await browserQa.grantPublicOrigin(session.id, QA_ACTOR, session.project),
      mutation: null,
      paramsJson: '',
    }));
  },

  forgetQaGrant(grant: LiveQaGrant) {
    const token = grant.mutation?.token;
    setControlState('qaGrants', grants => grants.filter(item => token
      ? item.mutation?.token !== token
      : item.mutation || item.sessionId !== grant.sessionId || item.leaseGeneration !== grant.leaseGeneration ||
        item.expiresAt !== grant.expiresAt));
  },

  async revokeQaGrant(grant: LiveQaGrant): Promise<void> {
    const qa = activeQa();
    if (!qa || qa.session.id !== grant.sessionId || controlState.qaBusy) return;
    setControlState({ qaBusy: true, qaError: null });
    const current = projectGuard();
    const res = await safeIpc(() => qaPolicy.revokeGrant(
      qa.session.project, grant.sessionId, QA_ACTOR, grant.mutation?.token ?? null,
    ));
    if (res.ok) controlActions.forgetQaGrant(grant);
    if (current() && activeQa()?.session.id === qa.session.id) {
      setControlState({ qaBusy: false, qaError: res.ok ? null : res.error });
    }
  },

  async controlQaSession(action: QaControlAction): Promise<void> {
    const qa = activeQa();
    if (!qa || controlState.qaBusy) return;
    setControlState({ qaBusy: true, qaError: null });
    const current = projectGuard();
    const res = await safeIpc(() => qa.control(action));
    if (current() && activeQa()?.session.id === qa.session.id) {
      setControlState({ qaBusy: false, qaError: res.ok ? null : res.error });
    }
  },

};

export function activeQa() {
  const qa = controlState.openQa;
  return qa?.session.project === controlState.project && qa.session.status !== 'stopped' ? qa : null;
}

export function liveQaGrants(now: number, session = activeQa()?.session): LiveQaGrant[] {
  return controlState.qaGrants.filter(grant => grant.sessionId === session?.id &&
    grant.leaseGeneration === session.leaseGeneration && grant.expiresAt * 1000 > now);
}

export function matchingQaGrant(session: QaSession, command: QaRuntimeCommand, url: string) {
  if (session.status !== 'running') return undefined;
  const binding = qaMutationBinding(command, url);
  return liveQaGrants(Date.now(), session).find(grant => grant.mutation?.actorId === binding.actorId &&
    grant.paramsJson === binding.paramsJson && grant.origin === binding.targetUrl);
}

function qaActionLabel(kind: string) {
  return ({ click: 'Clic', fill: 'Escribir', select: 'Elegir', drag: 'Arrastrar' } as Record<string, string>)[kind] ?? kind;
}

async function updateQaGrant(session: QaSession, issue: () => Promise<LiveQaGrant>) {
  setControlState({ qaBusy: true, qaError: null });
  const current = projectGuard();
  const res = await safeIpc(issue);
  const qa = controlState.openQa;
  if (qa?.session.id !== session.id || qa.session.leaseGeneration !== session.leaseGeneration) {
    if (res.ok) void safeIpc(() => qaPolicy.revokeGrant(session.project, session.id, QA_ACTOR, res.data.mutation?.token ?? null));
    if (current() && qa?.session.id === session.id) setControlState('qaBusy', false);
    return false;
  }
  if (current()) setControlState({ qaBusy: false, qaError: res.ok ? null : res.error });
  if (!res.ok) return false;
  const grant = res.data;
  setControlState('qaGrants', grants => [
    grant,
    ...grants.filter(item => item.expiresAt * 1000 > Date.now() &&
      (grant.mutation || item.mutation || item.sessionId !== grant.sessionId)),
  ]);
  return true;
}

export { controlState };

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__filigranasControl = {
    state: controlState,
    actions: controlActions,
  };
}
