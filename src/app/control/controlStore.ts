// Estado reactivo y conexión IPC de la superficie de control H4.9.
// Propietario aislado en `src/app/control/` para no colisionar con `src/app/store.ts` (PR #148).
import { createStore } from 'solid-js/store';
import {
  automation,
  browserQa,
  cancelReview,
  h3Admission,
  integrations,
  jevMando,
  qaPolicy,
  type EncargoListItem,
  type GlobalAutomationStatus,
  type IntegrationStep,
  type IntegrationView,
  type JevOrchestrationState,
  type QaMutationGrant,
  type RuntimeSupervisionSnapshot,
} from '../../ipc';
import { normalizeAppError, safeIpc, type TypedAppError } from '../ipcTyped';
import {
  APPROVAL_TTL_MS,
  attentionActions,
  buildKillSwitchReport,
  computeApprovalFingerprint,
  deriveEncargosFallback,
  enrichActionItem,
  type ApprovalReviewSession,
  type ControlActionItem,
  type ControlEncargoItem,
  type ControlTabId,
  type KillSwitchReport,
  type StopResultPayload,
} from './controlLogic';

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
  resumeConfirmAck: boolean;
  approvalReview: ApprovalReviewSession | null;
  approvalCodeInput: string;
  approvalBusy: boolean;
  approvalError: TypedAppError | null;
  qaGrants: QaMutationGrant[];
  qaPublicOriginState: 'unknown' | 'available' | 'pending_branch';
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
  resumeConfirmAck: false,
  approvalReview: null,
  approvalCodeInput: '',
  approvalBusy: false,
  approvalError: null,
  qaGrants: [],
  qaPublicOriginState: 'unknown',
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
let backendListsActions = false;

function isCommandMissingError(err: TypedAppError): boolean {
  const m = err.message.toLowerCase();
  return (
    m.includes('not found') ||
    m.includes('unknown command') ||
    m.includes('unhandled') ||
    m.includes('no existe el comando')
  );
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
  setControlState({ journeyLoading: true, journeyError: null });
  const res = await safeIpc(() => integrations.journey(project, encargoId));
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

export const controlActions = {
  open(tab?: ControlTabId, project?: string | null) {
    setControlState({
      open: true,
      ...(tab ? { activeTab: tab } : {}),
      ...(project !== undefined ? { project } : {}),
    });
    void controlActions.refresh(project ?? controlState.project);
  },

  close() {
    if (controlState.approvalReview) {
      void cancelReview(controlState.approvalReview.reviewId).catch(() => {});
    }
    setControlState({
      open: false,
      resumeConfirmOpen: false,
      resumeConfirmAck: false,
      approvalReview: null,
      approvalCodeInput: '',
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
    setControlState('activeTab', tab);
  },

  setProject(project: string | null) {
    if (controlState.project === project) return;
    setControlState({
      project,
      actions: [],
      selectedEncargoId: null,
      journeySteps: [],
      journeyError: null,
      approvalReview: null,
      approvalCodeInput: '',
      approvalError: null,
    });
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
    if (statusRes.ok) setControlState('automationStatus', statusRes.data);
    if (actRes?.ok) {
      setControlState('actions', actRes.data.map((a) => enrichActionItem(a as ControlActionItem, controlState.integrations)));
    }
  },

  /** Botón «Pausar/Reanudar automatizaciones»: parar es inmediato; reanudar pide confirmación. */
  togglePause(project: string | null) {
    if (globallyPaused()) {
      controlActions.open('killswitch', project);
      controlActions.openResumeConfirm();
    } else {
      void controlActions.triggerEmergencyStop(project);
    }
  },

  async refresh(projectOverride?: string | null): Promise<void> {
    const seq = ++refreshSeq;
    const project = projectOverride !== undefined ? projectOverride : controlState.project;
    setControlState({ project, loading: true, error: null, disconnected: false });

    const statusRes = await safeIpc(() => automation.status(project));
    if (seq !== refreshSeq) return;

    if (!statusRes.ok) {
      setControlState({
        loading: false,
        disconnected: isDisconnectedError(statusRes.error),
        error: statusRes.error,
      });
      return;
    }

    const autoStatus = statusRes.data;
    setControlState('automationStatus', autoStatus);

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

    if (seq !== refreshSeq) return;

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
    setControlState('selectedEncargoId', encargoId);
    if (controlState.project) {
      await loadJourneyForEncargo(controlState.project, encargoId);
    }
  },

  /**
   * Kill-switch: parar con UNA acción.
   * Nunca oculta un error ni presenta un fallo como «detenido».
   */
  async triggerEmergencyStop(projectOverride?: string | null): Promise<void> {
    const project = projectOverride !== undefined ? projectOverride : controlState.project;
    setControlState({
      open: true,
      activeTab: 'killswitch',
      killSwitchBusy: true,
      resumeConfirmOpen: false,
      resumeConfirmAck: false,
      error: null,
    });

    const ksRes = await safeIpc(() => integrations.killSwitch(true));

    let stopError: string | null = null;
    let structuredResults: StopResultPayload[] | null = null;

    if (ksRes.ok) {
      structuredResults = ksRes.data.results;
    } else {
      stopError = ksRes.error.message;
    }

    // Siempre releer el estado persistido real del backend tras el intento de parada.
    await controlActions.refresh(project);
    const actualPaused = controlState.automationStatus?.globalPaused ?? false;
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
      killSwitchBusy: false,
    });
  },

  openResumeConfirm() {
    setControlState({ resumeConfirmOpen: true, resumeConfirmAck: false });
  },

  cancelResumeConfirm() {
    setControlState({ resumeConfirmOpen: false, resumeConfirmAck: false });
  },

  setResumeConfirmAck(ack: boolean) {
    setControlState('resumeConfirmAck', ack);
  },

  /**
   * Reanudar requiere confirmación explícita del usuario.
   */
  async confirmResume(): Promise<void> {
    if (!controlState.resumeConfirmAck) return;
    setControlState({ killSwitchBusy: true, error: null });
    const res = await safeIpc(() => automation.setGlobalPaused(false));
    if (!res.ok) {
      setControlState({
        killSwitchBusy: false,
        error: res.error,
      });
      return;
    }
    setControlState({
      resumeConfirmOpen: false,
      resumeConfirmAck: false,
      killSwitchBusy: false,
      killSwitchReport: null,
    });
    await controlActions.refresh();
  },

  async setIntegrationJevEnabled(id: string, enabled: boolean): Promise<void> {
    const project = controlState.project;
    if (!project) return;
    // Doble barrera defensiva: la interfaz nunca solicita habilitar un gate cerrado.
    const cap = controlState.integrations.find((c) => c.id === id);
    if (!cap || cap.jevGate === null) return;

    const res = await safeIpc(() => integrations.setJev(project, id, enabled));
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
      approvalError: null,
      approvalCodeInput: '',
    });

    const res = await safeIpc(() => integrations.review(project, action.id));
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
    const rev = controlState.approvalReview;
    setControlState({
      approvalReview: null,
      approvalCodeInput: '',
      approvalError: null,
    });
    if (rev) {
      await safeIpc(() => cancelReview(rev.reviewId));
    }
  },

  async confirmApproval(action: ControlActionItem): Promise<void> {
    const project = controlState.project;
    const rev = controlState.approvalReview;
    if (!project || !rev || rev.actionId !== action.id) return;
    if (action.approvalBlocked) {
      setControlState(
        'approvalError',
        normalizeAppError(`Aprobación bloqueada: ${action.approvalBlockReasons.join(' ')}`),
      );
      return;
    }

    setControlState({ approvalBusy: true, approvalError: null });
    const res = await safeIpc(() =>
      integrations.approve(project, action.id, {
        id: rev.reviewId,
        typed: controlState.approvalCodeInput.trim(),
      }),
    );

    if (!res.ok) {
      // Un error jamás se presenta como «aprobado».
      setControlState({
        approvalBusy: false,
        approvalError: res.error,
      });
      return;
    }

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
    const res = await safeIpc(() =>
      automation.reconcile(action.id, 'cancelled', 'Rechazado por el usuario desde la superficie de control'),
    );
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
    const res = await safeIpc(() => integrations.resume(project, actionId));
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
    const res = await safeIpc(() => integrations.cancel(project, encargoId));
    if (!res.ok) {
      setControlState('error', res.error);
      return;
    }
    await controlActions.refresh(project);
  },

  async grantQaMutation(input: {
    sessionId: number;
    actorId: string;
    actionKind: string;
    targetUrl: string;
    targetSelector: string;
    actionSummary: string;
    ttlSecs: number;
  }): Promise<void> {
    setControlState({ qaBusy: true, qaError: null });
    const res = await safeIpc(() =>
      qaPolicy.grantMutation({
        sessionId: input.sessionId,
        actorId: input.actorId,
        actionKind: input.actionKind,
        targetUrl: input.targetUrl,
        targetSelector: input.targetSelector,
        paramsJson: '{}',
        actionSummary: input.actionSummary,
        ttlSecs: input.ttlSecs,
      }),
    );
    if (!res.ok) {
      setControlState({ qaBusy: false, qaError: res.error });
      return;
    }
    setControlState({
      qaBusy: false,
      qaGrants: [res.data, ...controlState.qaGrants],
      qaError: null,
    });
  },

  async grantQaPublicOrigin(sessionId: number, actorId: string): Promise<void> {
    setControlState({ qaBusy: true, qaError: null });
    const res = await safeIpc(() => browserQa.grantPublicOrigin(sessionId, actorId));
    if (!res.ok) {
      setControlState({
        qaBusy: false,
        qaPublicOriginState: isCommandMissingError(res.error) ? 'pending_branch' : controlState.qaPublicOriginState,
        qaError: res.error,
      });
      return;
    }
    setControlState({
      qaBusy: false,
      qaPublicOriginState: 'available',
      qaError: null,
    });
  },

  async controlQaSession(
    sessionId: number,
    action: 'take_control' | 'pause' | 'resume' | 'stop',
  ): Promise<void> {
    setControlState({ qaBusy: true, qaError: null });
    const res = await safeIpc(() => qaPolicy.control(sessionId, action));
    if (!res.ok) {
      setControlState({ qaBusy: false, qaError: res.error });
      return;
    }
    // `take_control` / `pause` / `stop` incrementan leaseGeneration e invalidan grants activos.
    const invalidated = action !== 'resume';
    setControlState({
      qaBusy: false,
      qaGrants: invalidated
        ? controlState.qaGrants.filter((g) => g.sessionId !== sessionId)
        : controlState.qaGrants,
      qaError: null,
    });
  },
};

export { controlState };

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__filigranasControl = {
    state: controlState,
    actions: controlActions,
  };
}
