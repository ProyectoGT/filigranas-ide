import { invoke, type Channel } from '@tauri-apps/api/core';

// Contrato tipado con el núcleo en Rust (src-tauri/src). La interfaz no
// accede al sistema de archivos ni ejecuta comandos por su cuenta.

export type Group = { id: number; name: string };
export type Project = { projectId: string; name: string; path: string; folder?: string | null; groupId: number | null; archived: boolean };
export type Workspace = { hostId: string; root: string | null; groups: Group[]; projects: Project[] };
export type OpenedProject = Workspace & { path: string };
export type GithubRepo = { owner: string; name: string; private: boolean; pushedAt: string | null };
export type ProjectRemote = { path: string; owner: string; name: string };
export type BrowseFolder = { name: string; path: string; repo: boolean };
export type ProjectCandidate = { name: string; path: string; branch: string | null; usedAt: number | null };
export type CloneProgress = { phase: 'connecting' | 'receiving' | 'preparing'; percent: number };
export type AgentConnectPhase = 'checking' | 'installing' | 'browser' | 'terminal' | 'done' | 'cancelled' | 'error';
export type AgentConnectStep = { id: string; phase: AgentConnectPhase; message: string | null };
export type WorkspaceContext = { kind: 'general' } | { kind: 'work'; workId: string };
export type WorkspaceContextIdentity = { status: 'available'; hostId: string; projectId: string; context: WorkspaceContext; projectPath: string } | { status: 'unavailable'; reason: string };
export const workspaceContextIdentity = (expectedHostId: string, projectId: string, context: WorkspaceContext) =>
  invoke<WorkspaceContextIdentity>('workspace_context_identity', { expectedHostId, projectId, context });
/** Experimental observations of direct ACP text, always partial; no permissions or execution state. */
export type AcpPartialScope = { hostId: string; project: string; sessionId: string };
export type AcpPartialCursor = { scope: AcpPartialScope; epoch: string; generation: string; sequence: string };
export type AcpPartialDelta = { cursor: AcpPartialCursor; kind: string; text: string | null };
export type AcpPartialProjection =
  | { status: 'unavailable'; scope: AcpPartialScope; reason: string }
  | { status: 'partial'; through: AcpPartialCursor; text: string | null; gap: boolean;
      sourceClosedObserved: boolean; basis: 'observed_since_prompt_request' | 'unreconciled_provider_load_observations'; oversizedChunks: string }
  | { status: 'deltas'; through: AcpPartialCursor; deltas: AcpPartialDelta[] }
  | { status: 'resyncRequired'; scope: AcpPartialScope };
export type Entry = { name: string; path: string; dir: boolean };
export type FileSnapshot = { content: string; sha256: string; bytes: number };
export type PtyScope = {
  id: number;
  hostId: string | null;
  projectId: string | null;
  cwd: string;
  sessionId: number | null;
  runtime: string;
};

export type InboxItem = {
  id: number;
  project: string | null;
  title: string;
  body: string;
  kind: 'idea' | 'todo' | 'note' | 'bug' | 'doc';
  priority: 'low' | 'normal' | 'high' | 'urgent' | null;
  status: 'open' | 'done' | 'archived';
  originRef: string | null;
  workId: number | null;
  taskId: number | null;
  taskStatus: string | null;
  createdAt: number;
  updatedAt: number;
};
export type InboxInput = {
  id?: number | null;
  project?: string | null;
  title: string;
  body?: string | null;
  kind?: 'idea' | 'todo' | 'note' | 'bug' | 'doc' | null;
  priority?: 'low' | 'normal' | 'high' | 'urgent' | null;
  status?: 'open' | 'done' | 'archived' | null;
  originRef?: string | null;
  workId?: number | null;
};
export type InboxPromoteResult = { item: InboxItem; taskId: number; created: boolean };
export const inbox = {
  list: (opts?: { project?: string | null; includeTransversal?: boolean; status?: string | null; query?: string | null }) =>
    invoke<InboxItem[]>('inbox_list', {
      project: opts?.project ?? null,
      includeTransversal: opts?.includeTransversal ?? true,
      status: opts?.status ?? null,
      query: opts?.query ?? null,
    }),
  save: (input: InboxInput) => invoke<InboxItem>('inbox_save', { input }),
  remove: (id: number) => invoke<void>('inbox_delete', { id }),
  promoteToTask: (id: number, opts?: { project?: string | null; criteria?: string | null; priority?: string | null }) =>
    invoke<InboxPromoteResult>('inbox_promote_to_task', {
      id,
      project: opts?.project ?? null,
      criteria: opts?.criteria ?? null,
      priority: opts?.priority ?? null,
    }),
};

/** Issue de una entrada del registro, o el punto en que quedó su creación. */
export type RegistroIssue = {
  estado: 'programada' | 'descartada' | 'enviando' | 'sin_confirmar' | 'fallida' | 'enlazada';
  repository: string | null;
  number: number | null;
  url: string | null;
  issueState: 'OPEN' | 'CLOSED' | null;
  error: string | null;
};
export type RegistroEntrada = {
  /** `nota:<id>` o `tarea:<id>`. */
  id: string;
  itemId: number | null;
  taskId: number | null;
  tipo: 'idea' | 'tarea' | 'bug' | 'doc' | 'nota';
  title: string;
  body: string;
  criteria: string;
  priority: string;
  status: 'open' | 'done' | 'archived';
  phase: string | null;
  issue: RegistroIssue | null;
  updatedAt: number;
};
export type RegistroAjustes = { issuesAuto: boolean; cierreJunto: boolean; publico: boolean | null; repository: string | null };
export type RegistroInput = Pick<RegistroEntrada, 'tipo' | 'title' | 'body' | 'criteria' | 'priority' | 'status'> & { id: string | null };
export type RegistroRevision = { review: Review; repository: string; publico: boolean | null; contenido: IssueCreateInput };
/** Lista única del proyecto y su enlace con issues. */
export const registro = {
  list: (project: string) => invoke<RegistroEntrada[]>('registro_listar', { project }),
  save: (project: string, input: RegistroInput) => invoke<string>('registro_guardar', { project, input }),
  /** Devuelve la tarea de Flow, lista para abrirle una sesión. */
  start: (project: string, id: string) => invoke<number>('registro_empezar', { project, id }),
  settings: (project: string, visibilidad: boolean) => invoke<RegistroAjustes>('registro_ajustes', { project, visibilidad }),
  saveSettings: (project: string, issuesAuto: boolean, cierreJunto: boolean) => invoke<void>('registro_ajustes_guardar', { project, issuesAuto, cierreJunto }),
  reviewIssue: (project: string, id: string) => invoke<RegistroRevision>('registro_issue_revisar', { project, id }),
  createIssue: (project: string, id: string, contenido: IssueCreateInput, proof: Proof) =>
    invoke<RegistroEntrada[]>('registro_issue_crear', { project, id, contenido, proof }),
  cancelIssue: (project: string, id: string) => invoke<void>('registro_issue_cancelar', { project, id }),
  linkIssue: (project: string, id: string, number: number) => invoke<void>('registro_issue_enlazar', { project, id, number }),
  unlinkIssue: (project: string, id: string) => invoke<void>('registro_issue_desenlazar', { project, id }),
  closeIssue: (project: string, id: string) => invoke<void>('registro_issue_cerrar', { project, id }),
  importIssue: (project: string, number: number) => invoke<string>('registro_issue_traer', { project, number }),
  remove: (id: number) => inbox.remove(id),
  refreshIssues: (project: string) => invoke<number>('registro_issues_refrescar', { project }),
};

export type AutomationRoot = {
  rootId: string;
  project: string;
  incidentKey: string;
  objective: string;
  policy: string;
  authRev: number;
  status: 'active' | 'paused' | 'cancelled';
  repairsUsed: number;
  stagingDeploysUsed: number;
  createdAt: number;
  updatedAt: number;
};
export type AutomationRevocation = {
  scopeKind: 'provider' | 'target';
  scopeValue: string;
  reason: string;
  revokedAt: number;
};
export type GlobalAutomationStatus = {
  globalPaused: boolean;
  /** Detener activo: ni turnos nuevos, ni cola, ni automatizaciones. */
  halted?: boolean;
  revocations: AutomationRevocation[];
  roots: AutomationRoot[];
};
export type AutomationAction = {
  id: number;
  rootId: string;
  kind: 'repair' | 'staging_deploy' | 'external_mutation';
  provider: string;
  targetKey: string;
  headSha: string | null;
  intentJson: string;
  status: 'reserved' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'uncertain';
  observed: string | null;
  createdAt: number;
  updatedAt: number;
};
export const automation = {
  status: (project: string | null = null) => invoke<GlobalAutomationStatus>('automation_status', { project }),
  setGlobalPaused: (paused: boolean) => invoke<boolean>('automation_set_global_paused', { paused }),
  revoke: (scopeKind: 'provider' | 'target', scopeValue: string, reason: string | null = null) =>
    invoke<void>('automation_revoke', { scopeKind, scopeValue, reason }),
  /** Detener o reanudar todo: sesiones, envíos y automatizaciones. Persiste entre reinicios. */
  halt: (halted: boolean) => invoke<HaltReport>('work_halt', { halted }),
  cancelIncident: (project: string, incidentKey: string) =>
    invoke<boolean>('automation_cancel_incident', { project, incidentKey }),
  reconcile: (actionId: number, status: AutomationAction['status'], observed: string | null = null) =>
    invoke<AutomationAction>('automation_reconcile', { actionId, status, observed }),
};

export type StudioArtifact = {
  id: number;
  project: string;
  logicalKey: string;
  version: number;
  title: string;
  mime: string;
  sha256: string;
  bytes: number;
  workId: number | null;
  sessionId: number | null;
  runId: number | null;
  originKind: string | null;
  originRef: string | null;
  parentArtifactId: number | null;
  status: string;
  reviewState: string;
  approvedAt: number | null;
  previewCsp: string;
  iframeSandbox: string;
  createdAt: number;
};
export type StudioArtifactComment = {
  id: number;
  artifactId: number;
  regionJson: string | null;
  body: string;
  author: string;
  originSessionId: number | null;
  captureSha256: string | null;
  createdAt: number;
};
export type StudioPreparedPreview = {
  renderMode: 'html_interactive' | 'html_static' | 'svg' | 'image' | 'pdf' | 'markdown' | 'text' | 'diff' | 'code' | 'unsupported';
  csp: string;
  iframeSandbox: string;
  htmlDocument: string | null;
  contentUtf8: string | null;
  contentBase64: string | null;
  blockedThreats: string[];
  implicitExecutionBlocked: boolean;
};
export type StudioArtifactPreview = {
  artifact: StudioArtifact;
  preview: StudioPreparedPreview;
  verifiedSha256: boolean;
};
export type StudioReviewDispatch = {
  comment: StudioArtifactComment;
  artifactId: number;
  logicalKey: string;
  version: number;
  sha256: string;
  stableRef: string;
  workId: number | null;
  sessionId: number | null;
  runId: number | null;
  originKind: string | null;
  originRef: string | null;
};
export const studioArtifacts = {
  publish: (input: {
    project: string;
    logicalKey: string;
    title: string;
    mime: string;
    contentUtf8?: string;
    contentBase64?: string | null;
    workId?: number | null;
    sessionId?: number | null;
    runId?: number | null;
    originKind?: string | null;
    originRef?: string | null;
    parentArtifactId?: number | null;
  }) => invoke<StudioArtifact>('studio_artifact_publish', { input }),
  list: (project: string, logicalKey: string | null = null) =>
    invoke<StudioArtifact[]>('studio_artifact_list', { project, logicalKey }),
  preview: (project: string, artifactId: number, interactive = false) =>
    invoke<StudioArtifactPreview>('studio_artifact_preview', { project, artifactId, interactive }),
  review: (project: string, artifactId: number, reviewState: 'draft' | 'approved' | 'changes_requested' | 'discarded', note: string | null = null) =>
    invoke<StudioArtifact>('studio_artifact_review', { project, artifactId, reviewState, note }),
  addComment: (artifactId: number, body: string, regionJson: string | null = null, project: string | null = null) =>
    invoke<StudioArtifactComment>('studio_artifact_comment_add', { project, artifactId, regionJson, body }),
  listComments: (artifactId: number, project: string | null = null) =>
    invoke<StudioArtifactComment[]>('studio_artifact_comment_list', { project, artifactId }),
  sendFeedback: (input: {
    project: string;
    artifactId: number;
    regionJson?: string | null;
    comment: string;
    author?: string | null;
    originSessionId?: number | null;
    capturePngBase64?: string | null;
  }) => invoke<StudioReviewDispatch>('studio_artifact_send_feedback', { input }),
};

export type QuotaReason =
  | 'rate_limit_temp'
  | 'quota_exhausted'
  | 'context_limit'
  | 'local_budget'
  | 'credential_revoked'
  | 'provider_down'
  | 'network_error'
  | 'protocol_error';
export type QuotaPolicy = 'manual' | 'wait_resume' | 'auto_handoff' | 'handoff_or_wait';
export type QuotaWait = {
  id: number;
  project: string;
  scope: string;
  provider: string;
  reason: QuotaReason | string;
  policy: QuotaPolicy | string;
  attempt: number;
  maxAttempts: number;
  nextRetryMs: number;
  paused: boolean;
  status: 'waiting' | 'paused' | 'resumed' | 'exhausted' | 'cancelled';
  createdMs: number;
  updatedMs: number;
};
export const quotaPolicy = {
  classify: (httpStatus: number | null, message: string) =>
    invoke<QuotaReason>('quota_classify_error', { httpStatus, message }),
  get: (project: string, scope: string | null = null) =>
    invoke<QuotaPolicy>('quota_policy_get', { project, scope }),
  set: (project: string, policy: QuotaPolicy, scope: string | null = null) =>
    invoke<QuotaPolicy>('quota_policy_set', { project, scope, policy }),
  listWaits: (project: string | null = null) =>
    invoke<QuotaWait[]>('quota_waits_list', { project }),
  dueWaits: () => invoke<QuotaWait[]>('quota_waits_due'),
  pauseWait: (id: number, paused: boolean) =>
    invoke<QuotaWait>('quota_wait_pause', { id, paused }),
};

export type SandboxDiagnostics = {
  available: boolean;
  backend: 'sbx' | null;
  version: string | null;
  dockerEngineDetected: boolean;
  fallbackForbidden: boolean;
  reason: string;
};
export type SandboxEnvironment = {
  runtimeId: string;
  hostId: string;
  project: string;
  workspaceId: string;
  backend: string;
  status: 'created' | 'running' | 'stopped' | 'removed' | 'failed';
  createdAt: number;
  updatedAt: number;
  operation: string | null;
  requiresReconciliation: boolean;
  executionVerified: boolean;
  provider: string;
};
export type SandboxExecOutput = { runtimeId: string; exitCode: number; stdout: string; stderr: string };
export type SandboxDiffExport = { runtimeId: string; filesChanged: string[]; patchBytes: number; applied: boolean };
export const sandboxes = {
  diagnostics: () => invoke<SandboxDiagnostics>('sandbox_diagnostics'),
  create: (input: { project: string; workspaceId: string; mounts?: string[] | null; provider?: 'shell' | 'claude' | null }) =>
    invoke<SandboxEnvironment>('sandbox_create', { input }),
  exec: (runtimeId: string, command: string[]) =>
    invoke<SandboxExecOutput>('sandbox_exec', { runtimeId, command }),
  stop: (runtimeId: string) => invoke<void>('sandbox_stop', { runtimeId }),
  remove: (runtimeId: string, discardUnexported = false) => invoke<void>('sandbox_remove', { runtimeId, discardUnexported }),
  reconcile: (runtimeId: string) => invoke<{ runtimeId: string; present: boolean; executionBlocked: boolean; reason: string }>('sandbox_reconcile', { runtimeId }),
  bind: (runtimeId: string, project: string, taskId: number, sessionId: number) => invoke<void>('sandbox_bind', { runtimeId, project, taskId, sessionId }),
  exportDiff: (runtimeId: string) => invoke<SandboxDiffExport>('sandbox_export_diff', { runtimeId }),
  list: (project: string | null = null) => invoke<SandboxEnvironment[]>('sandbox_list', { project }),
};

export type QaSession = {
  id: number;
  project: string;
  workspaceId: string;
  pageKey: string;
  leaseHolder: 'none' | 'agent' | 'user';
  leaseGeneration?: number;
  status: 'idle' | 'running' | 'paused' | 'user_control' | 'stopped';
  allowlist: string[];
  updatedAt: number;
};
export type QaMutationGrant = {
  token: string;
  sessionId: number;
  leaseGeneration: number;
  origin: string;
  actorId: string;
  actionKind: string;
  targetSelector: string;
  paramsHash: string;
  actionSummary: string;
  expiresAt: number;
};
export const qaPolicy = {
  openSession: (project: string, workspaceId: string, pageKey: string, allowlist: string[]) =>
    invoke<QaSession>('qa_session_open', { project, workspaceId, pageKey, allowlist }),
  control: (id: number, action: 'take_control' | 'pause' | 'resume' | 'stop') =>
    invoke<QaSession>('qa_session_control', { id, action }),
  revokeGrant: (project: string, sessionId: number, actorId: string, token: string | null) =>
    invoke<boolean>('qa_grant_revoke', { project, sessionId, actorId, token }),
  grantMutation: (input: {
    project?: string;
    sessionId: number;
    actorId: string;
    actionKind: string;
    targetUrl: string;
    targetSelector: string;
    paramsJson: string;
    actionSummary: string;
    ttlSecs?: number;
  }) => invoke<QaMutationGrant>('qa_mutation_grant', input),
  authorizeAction: (check: {
    sessionId: number;
    url: string;
    mutating: boolean;
    mutatingAuthorized?: boolean;
    touchesAuthOrCaptcha: boolean;
    actorId?: string;
    actionKind?: string;
    targetSelector?: string;
    paramsJson?: string;
    approvalToken?: string;
  }) => invoke<string>('qa_authorize_action', { check }),
};

export type HistoryTurn = { role: string; text: string; isToolLog: boolean };
export type ContextCompaction = {
  id: number;
  project: string;
  scope: string;
  version: number;
  sourceSha256: string;
  originalChars: number;
  compactedChars: number;
  reductionPercent: number;
  criteriaPreserved: string;
  summaryText: string;
  createdAt: number;
};
export const contextEconomy = {
  compact: (project: string, scope: string, turns: HistoryTurn[], criteria: string, keepRecent = 2) =>
    invoke<ContextCompaction>('context_compact', { project, scope, turns, criteria, keepRecent }),
  list: (project: string, scope: string | null = null) =>
    invoke<ContextCompaction[]>('context_compactions_list', { project, scope }),
};

export type HandoffTx = {
  id: number;
  project: string;
  logicalThread: string;
  fromProvider: string;
  toProvider: string;
  checkout: string;
  permissionCeiling: 'read_only' | 'ask' | 'auto' | 'full';
  checkpointJson: string | null;
  originStopped: boolean;
  state: 'requested' | 'stopping_origin' | 'checkpoint_ready' | 'target_ready' | 'transferring' | 'resumed' | 'aborted';
  createdAt: number;
  updatedAt: number;
};
export const handoffTx = {
  request: (input: {
    project: string;
    logicalThread: string;
    fromProvider: string;
    toProvider: string;
    checkout: string;
    ceilings: string[];
  }) => invoke<HandoffTx>('handoff_tx_request', { input }),
  advance: (id: number, nextState: HandoffTx['state'], opts?: { originStopped?: boolean; checkpointJson?: string }) =>
    invoke<HandoffTx>('handoff_tx_advance', {
      id,
      nextState,
      originStopped: opts?.originStopped ?? null,
      checkpointJson: opts?.checkpointJson ?? null,
    }),
};

export type CrossReview = {
  id: number;
  project: string;
  headSha: string;
  reviewerEngine: string;
  reviewerModel: string | null;
  status: 'open' | 'approved' | 'changes_requested' | 'stale';
  summary: string;
  createdAt: number;
};
export type CrossReviewComment = {
  id: number;
  reviewId: number;
  filePath: string;
  lineNumber: number | null;
  severity: 'info' | 'low' | 'medium' | 'high';
  body: string;
  createdAt: number;
};
export const crossReview = {
  create: (input: {
    project: string;
    headSha: string;
    reviewerEngine: string;
    reviewerModel?: string | null;
    status?: 'open' | 'approved' | 'changes_requested';
    summary: string;
  }) => invoke<CrossReview>('cross_review_create', { input }),
  addComment: (reviewId: number, filePath: string, body: string, opts?: { lineNumber?: number; severity?: CrossReviewComment['severity'] }) =>
    invoke<CrossReviewComment>('cross_review_comment_add', {
      reviewId,
      filePath,
      lineNumber: opts?.lineNumber ?? null,
      severity: opts?.severity ?? 'medium',
      body,
    }),
  invalidateHead: (project: string, currentHeadSha: string) =>
    invoke<number>('cross_review_invalidate_head', { project, currentHeadSha }),
  list: (project: string, headSha: string | null = null) =>
    invoke<CrossReview[]>('cross_review_list', { project, headSha }),
};

export type RemoteInvite = { id: number; code: string; hostId: string; hostFingerprint: string; expiresAt: number };
export type RemoteDevice = { id: number; deviceName: string; hostId: string; createdAt: number; lastSeenAt: number; revoked: boolean };
export type RemoteServerStatus = { running: boolean; addr: string | null; connected: number[] };
/** Lado anfitrión: qué equipos entran en este y a qué proyectos. */
export const remotePairing = {
  /** `link` es lo que se pega en el otro equipo; caduca a los 5 minutos y sirve una vez. */
  createInvite: () => invoke<RemoteInvite & { link: string }>('remote_invite_create'),
  listDevices: () => invoke<RemoteDevice[]>('remote_devices_list'),
  revokeDevice: (deviceId: number) => invoke<void>('remote_device_revoke', { deviceId }),
  /** Consulta (sin argumento) o cambia si los equipos con control pueden usar terminales. */
  terminalPolicy: (enabled?: boolean) => invoke<boolean>('remote_terminal_policy', { enabled }),
  grantProject: (deviceId: number, project: string, role: 'read' | 'control' = 'control') =>
    invoke<void>('remote_project_grant', { deviceId, project, role }),
  revokeProject: (deviceId: number, project: string) =>
    invoke<void>('remote_project_revoke', { deviceId, project }),
  /** Sin dirección solo escucha en loopback; `lan` abre el acceso a la red privada. */
  serverStart: (bindAddr?: string) => invoke<RemoteServerStatus>('remote_server_start', { bindAddr }),
  serverStop: () => invoke<RemoteServerStatus>('remote_server_stop'),
  serverStatus: () => invoke<RemoteServerStatus>('remote_server_status'),
};

export type RemoteLinkState = 'connected' | 'reconnecting' | 'offline' | 'incompatible' | 'revoked' | 'disconnected';
export type RemoteHost = { hostId: string; name: string; fingerprint: string; addrs: string[]; state: RemoteLinkState };
export type RemoteCommandStatus = { commandId?: number; status: 'queued' | 'running' | 'completed' | 'failed' | 'uncertain' | 'unknown'; result?: unknown };
/**
 * Lado cliente: trabajar con otro equipo. El evento `remote-host` trae
 * `{ hostId, kind: 'state' | 'events', value }`; con `resync` hay que pedir otra instantánea.
 */
export const remoteHosts = {
  pair: (link: string, deviceName?: string) => invoke<RemoteHost>('remote_host_pair', { link, deviceName }),
  list: () => invoke<RemoteHost[]>('remote_hosts_list'),
  connect: (hostId: string) => invoke<RemoteHost>('remote_host_connect', { hostId }),
  disconnect: (hostId: string) => invoke<void>('remote_host_disconnect', { hostId }),
  forget: (hostId: string) => invoke<void>('remote_host_forget', { hostId }),
  call: <T>(hostId: string, method: string, params: Record<string, unknown> = {}) =>
    invoke<T>('remote_host_call', { hostId, method, params }),
  /** Guarda la clave `key` para consultar `command.status` si se pierde la conexión. */
  command: (hostId: string, command: { key: string; project: string; targetKind: 'agent' | 'terminal'; targetId: string; action: string; payload?: unknown }) =>
    invoke<RemoteCommandStatus>('remote_host_call', { hostId, method: 'command', params: command }),
  download: (hostId: string, project: string, path: string, destination: string) =>
    invoke<string>('remote_file_download', { hostId, project, path, destination }),
  upload: (hostId: string, project: string, path: string, source: string, expectedSha256: string | null) =>
    invoke<string>('remote_file_upload', { hostId, project, path, source, expectedSha256 }),
};

export type RuntimeStatus = { background: boolean; windowVisible: boolean; pid: number; active: string[] };
/** Con el segundo plano activado, cerrar la ventana no detiene los trabajos. */
export const hostRuntime = {
  status: () => invoke<RuntimeStatus>('runtime_status'),
  setBackground: (enabled: boolean) => invoke<RuntimeStatus>('runtime_background', { enabled }),
  stop: () => invoke<void>('runtime_stop'),
};

export type CoolifyCapabilities = {
  version: string | null;
  supportsApplications: boolean;
  supportsCompose: boolean;
  supportsRollbackEndpoint: boolean;
  supportsCancelDeployment: boolean;
  supportsSaveEnvironment: boolean;
  supportsDeploymentLogs: boolean;
  supportsImmutableSha: boolean;
  granularPermissionsKnown: boolean;
};
export type CoolifyInstance = {
  instanceId: string;
  name: string;
  endpointUrl: string;
  coolifyVersion: string | null;
  capabilities: CoolifyCapabilities;
  secretRef: string;
  status: 'configured' | 'connected' | 'degraded' | 'revoked';
  lastHealthAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
};
export type DiscoveredCoolifyService = {
  projectId: string;
  projectName: string;
  environmentName: string;
  serviceId: string;
  serviceName: string;
  serviceKind: 'application' | 'compose';
  status: string;
  autoDeploy: boolean;
  repository: string | null;
  branch: string | null;
  domains: string[];
};
export type CoolifyLink = {
  id: number;
  project: string;
  environment: 'staging' | 'production';
  appId: string;
  endpointUrl: string;
  autoDeployDetected: boolean;
  createdAt: number;
  instanceId?: string;
  coolifyProjectId?: string;
  serviceKind?: 'application' | 'compose';
  sourceRepo?: string;
  sourceBranch?: string;
  deployPolicy?: 'manual' | 'assisted' | 'auto_staging';
  healthUrl?: string | null;
  ingressHost?: string | null;
  supportsImmutableSha?: boolean;
  swarmHealthRollback?: boolean;
};
export type CoolifyDeployment = {
  id: number;
  linkId: number;
  revisionSha: string;
  imageDigest: string | null;
  action: 'deploy' | 'rollback';
  status: 'planned' | 'running' | 'verified' | 'failed' | 'uncertain' | 'cancelled';
  productionGateApproved: boolean;
  providerDeploymentId?: string | null;
  rollbackId?: string | null;
  automationActionId?: number | null;
  encargoId?: number | null;
  healthCheckedAt?: number | null;
  observedIngressHost?: string | null;
  terminalDetectedAt?: number | null;
  detectionLatencyMs?: number | null;
  failureCategory?: string | null;
  failureSummary?: string | null;
  createdAt: number;
};
export type CoolifyApprovalGrant = {
  token: string;
  linkId: number;
  action: 'deploy' | 'rollback';
  revisionSha: string;
  expiresAt: number;
};
export type CoolifyEnvRef = {
  id: number;
  linkId: number;
  varName: string;
  scope: 'runtime' | 'build_arg' | 'build_secret';
  isSecret: boolean;
  plainValue: string | null;
  secretRef: string | null;
  updatedAt: number;
};
export type CoolifyLogSnapshot = {
  linkId: number;
  serviceStatus: string;
  deploymentStatus: string;
  providerDeploymentId: string | null;
  truncated: boolean;
  sanitizedLogs: string;
  fetchedAt: number;
};
export type CoolifyRollbackCandidate = {
  rollbackId: string;
  providerDeploymentId: string | null;
  revisionSha: string | null;
  imageDigest: string | null;
  createdAt: string | null;
  status: string;
  swarmHealthRollback: boolean;
};
export type CoolifyFailureDiagnosis = {
  deploymentId: number;
  category: string;
  canAutofixCode: boolean;
  blockerReason: string | null;
  summary: string;
  safeAgentContext: string;
};
export type CoolifyCapabilityHealth = {
  provider: string;
  status: string;
  instancesConfigured: number;
  instancesConnected: number;
  globalPaused: boolean;
  providerRevoked: boolean;
  capabilities: CoolifyCapabilities;
};
/** Tokens que estuvieron en claro y conviene rotar. Nunca incluye valores. */
export type LegacyCredentialsStatus = {
  affected: { integration: string; connection: string; storedAs: string; current: boolean; foundIn: string[] }[];
  pending: string[];
};
export const legacyCredentials = {
  status: () => invoke<LegacyCredentialsStatus>('legacy_credentials_status'),
};
export const coolify = {
  saveInstance: (input: { instanceId?: string; name: string; endpointUrl: string; apiToken: string }) =>
    invoke<CoolifyInstance>('coolify_instance_save', { input }),
  listInstances: () => invoke<CoolifyInstance[]>('coolify_instances_list'),
  removeInstance: (instanceId: string) => invoke<boolean>('coolify_instance_remove', { instanceId }),
  testInstance: (instanceId: string) => invoke<CoolifyInstance>('coolify_instance_test', { instanceId }),
  discoverServices: (instanceId: string) => invoke<DiscoveredCoolifyService[]>('coolify_services_discover', { instanceId }),
  saveLink: (input: {
    project: string;
    environment: 'staging' | 'production';
    appId: string;
    endpointUrl: string;
    autoDeployDetected?: boolean;
    instanceId?: string;
    coolifyProjectId?: string;
    serviceKind?: 'application' | 'compose';
    sourceRepo?: string;
    sourceBranch?: string;
    deployPolicy?: 'manual' | 'assisted' | 'auto_staging';
    healthUrl?: string;
    ingressHost?: string;
    supportsImmutableSha?: boolean;
    swarmHealthRollback?: boolean;
  }) => invoke<CoolifyLink>('coolify_link_save', { input }),
  listLinks: (project: string) => invoke<CoolifyLink[]>('coolify_links_list', { project }),
  removeLink: (linkId: number) => invoke<boolean>('coolify_link_remove', { linkId }),
  upsertEnv: (input: { linkId: number; varName: string; scope?: 'runtime' | 'build_arg' | 'build_secret'; isSecret: boolean; value: string }) =>
    invoke<CoolifyEnvRef>('coolify_env_upsert', { input }),
  listEnv: (linkId: number) => invoke<CoolifyEnvRef[]>('coolify_env_list', { linkId }),
  deleteEnv: (linkId: number, varName: string, scope: 'runtime' | 'build_arg' | 'build_secret') =>
    invoke<boolean>('coolify_env_delete', { linkId, varName, scope }),
  syncEnv: (linkId: number, createEnvFile = true) => invoke<number>('coolify_env_sync', { linkId, createEnvFile }),
  grantApproval: (linkId: number, action: 'deploy' | 'rollback', revisionSha: string, ttlSecs?: number) =>
    invoke<CoolifyApprovalGrant>('coolify_approval_grant', { linkId, action, revisionSha, ttlSecs }),
  planDeploy: (
    linkId: number,
    revisionSha: string,
    productionGateApproved: boolean,
    imageDigest: string | null = null,
    approvalToken: string | null = null,
  ) =>
    invoke<CoolifyDeployment>('coolify_deploy_plan', { linkId, revisionSha, imageDigest, productionGateApproved, approvalToken }),
  planCoordinatedDeploy: (
    linkId: number,
    revisionSha: string,
    coordination: {
      ciGreen: boolean;
      ciSha: string;
      qaSmokeStatus?: 'passed' | 'failed' | 'pending' | 'not_applicable';
      qaJustification?: string;
      incidentKey?: string;
      encargoId?: number;
      automated: boolean;
      allowWithAutoDeploy?: boolean;
    },
    imageDigest: string | null = null,
    approvalToken: string | null = null,
  ) =>
    invoke<CoolifyDeployment>('coolify_deploy_plan_coordinated', {
      linkId,
      revisionSha,
      imageDigest,
      approvalToken,
      coordination,
    }),
  planRollback: (
    linkId: number,
    targetRevisionSha: string,
    rollbackAuthorized: boolean,
    restoreDbOrVolumes = false,
    approvalToken: string | null = null,
    rollbackId: string | null = null,
  ) =>
    invoke<CoolifyDeployment>('coolify_rollback_plan', {
      linkId,
      targetRevisionSha,
      rollbackAuthorized,
      restoreDbOrVolumes,
      approvalToken,
      rollbackId,
    }),
  executeDeployment: (deploymentId: number, apiToken?: string) =>
    invoke<CoolifyDeployment>('coolify_deploy_execute', { deploymentId, apiToken }),
  verifyDeployment: (deploymentId: number, apiToken?: string, healthUrl?: string) =>
    invoke<CoolifyDeployment>('coolify_deploy_verify', { deploymentId, apiToken, healthUrl }),
  reconcileDeployment: (deploymentId: number, healthUrl?: string) =>
    invoke<CoolifyDeployment>('coolify_deploy_reconcile', { deploymentId, healthUrl }),
  cancelDeployment: (deploymentId: number) => invoke<CoolifyDeployment>('coolify_deploy_cancel', { deploymentId }),
  listDeployments: (linkId: number, limit = 20) => invoke<CoolifyDeployment[]>('coolify_deployments_list', { linkId, limit }),
  fetchLogs: (linkId: number) => invoke<CoolifyLogSnapshot>('coolify_logs_fetch', { linkId }),
  listRollbacks: (linkId: number) => invoke<CoolifyRollbackCandidate[]>('coolify_rollbacks_list', { linkId }),
  diagnoseFailure: (deploymentId: number, rawLogs: string) =>
    invoke<CoolifyFailureDiagnosis>('coolify_failure_diagnose', { deploymentId, rawLogs }),
  healthStatus: () => invoke<CoolifyCapabilityHealth>('coolify_health_status'),
  revokeAll: (reason?: string) => invoke<number>('coolify_revoke_all', { reason }),
};

export type CloudflareZone = {
  zoneId: string;
  connectionId: string;
  project: string;
  zoneName: string;
  /** `dokploy_delegated`: zona de un perfil anterior a Coolify; se conserva y bloquea la escritura directa. */
  dnsWriter: 'cloudflare_direct' | 'coolify_delegated' | 'dokploy_delegated';
  tlsMode: 'full_strict' | 'full';
  verifiedTlsMode?: string;
  createdAt: number;
};
export type DiscoveredCloudflareZone = { zoneId: string; name: string; status: string };
export type CloudflareZoneTlsStatus = { zoneId: string; mode: string; strictVerified: boolean };
export type CloudflareDnsPlan = {
  id: number;
  planHash: string;
  beforeSnapshot: string | null;
  zoneId: string;
  recordType: 'A' | 'AAAA' | 'CNAME';
  recordName: string;
  beforeValue: string | null;
  afterValue: string;
  status: 'planned' | 'approved' | 'applied' | 'uncertain' | 'reconciled' | 'cancelled';
  providerRecordId?: string | null;
  createdAt: number;
  updatedAt: number;
};
export const cloudflare = {
  listRecords: (zoneId: string) => invoke('cloudflare_zone_records', { zoneId }),
  linkDomain: (zoneId: string, hostname: string, deploymentId: number) =>
    invoke('cloudflare_domain_link', { zoneId, hostname, deploymentId }),
  verifyDomain: (planId: number) =>
    invoke('cloudflare_domain_verify', { planId }),
  importConnection: (connectionId: string, apiToken: string) =>
    invoke<void>('cloudflare_connection_import', { connectionId, apiToken }),
  saveZone: (input: { zoneId: string; connectionId?: string; project: string; zoneName: string; dnsWriter: 'cloudflare_direct' | 'coolify_delegated' }) =>
    invoke<CloudflareZone>('cloudflare_zone_save', { input }),
  discoverZones: (connectionId: string, apiBaseUrl?: string) =>
    invoke<DiscoveredCloudflareZone[]>('cloudflare_zones_discover', { connectionId, apiBaseUrl }),
  verifyZoneTls: (connectionId: string, zoneId: string, apiBaseUrl?: string) =>
    invoke<CloudflareZoneTlsStatus>('cloudflare_zone_verify_tls', { connectionId, zoneId, apiBaseUrl }),
  createDnsPlan: (input: { zoneId: string; recordType: 'A' | 'AAAA' | 'CNAME'; recordName: string; beforeValue?: string | null; afterValue: string }) =>
    invoke<CloudflareDnsPlan>('cloudflare_dns_plan_create', { input }),
  transitionDnsPlan: (planId: number, nextStatus: CloudflareDnsPlan['status']) =>
    invoke<CloudflareDnsPlan>('cloudflare_dns_plan_transition', { planId, nextStatus }),
  applyDnsPlan: (planId: number, connectionId: string, apiBaseUrl?: string) =>
    invoke<CloudflareDnsPlan>('cloudflare_dns_plan_apply', { planId, connectionId, apiBaseUrl }),
  reconcileDnsPlan: (planId: number, connectionId: string, apiBaseUrl?: string) =>
    invoke<CloudflareDnsPlan>('cloudflare_dns_plan_reconcile', { planId, connectionId, apiBaseUrl }),
  rollback: (planId: number) =>
    invoke<CloudflareDnsPlan>('cloudflare_dns_plan_rollback', { planId }),
};

export type SystemMetrics = {
  cpuPercent: number;
  ramUsedBytes: number;
  ramTotalBytes: number;
  ramPercent: number;
};

export type RecentSession = {
  project: string;
  sessionId: number | null;
  isPm: boolean;
  name: string;
  engine: string;
  branch: string | null;
  task: string | null;
  closed: boolean;
  paused?: boolean;
  running?: boolean;
  lastOutcome?: string | null;
  lastActiveMs: number;
};

export type HomeActivityItem = {
  id: string;
  kind: 'task_done' | 'task_failed' | 'run_completed' | 'run_failed' | 'review' | 'delivery';
  phase: 'live' | 'pending' | 'history';
  project: string;
  title: string;
  detail: string | null;
  timestampMs: number;
  sessionId: number | null;
  taskId: number | null;
};

export const api = {
  workspace: () => invoke<Workspace>('get_workspace'),
  systemMetrics: () => invoke<SystemMetrics>('system_metrics'),
  homeSummary: (paths: string[], focus: string | null) => invoke<HomeSummary[]>('home_summary', { paths, focus }),
  recentSessions: (paths: string[], limit = 24) => invoke<RecentSession[]>('recent_sessions', { paths, limit }),
  homeActivity: (paths: string[], limit = 18) => invoke<HomeActivityItem[]>('home_activity', { paths, limit }),
  defaultRoot: () => invoke<string>('default_root'),
  setRoot: (path: string) => invoke<Workspace>('set_root', { path }),
  workspaceAdopt: (root: string, selected: string[]) => invoke<Workspace>('workspace_adopt', { root, selected }),
  createProject: (name: string) => invoke<OpenedProject>('create_project', { name }),
  createGroup: (name: string) => invoke<Workspace>('create_group', { name }),
  renameGroup: (id: number, name: string) => invoke<Workspace>('rename_group', { id, name }),
  deleteGroup: (id: number) => invoke<Workspace>('delete_group', { id }),
  moveProject: (path: string, groupId: number | null) => invoke<Workspace>('move_project', { path, groupId }),
  setArchived: (path: string, archived: boolean) => invoke<Workspace>('set_archived', { path, archived }),
  revealProject: (path: string) => invoke<void>('reveal_project', { path }),
  openWorktree: (path: string, editor: boolean) => invoke<void>('open_worktree', { path, editor }),
  listDir: (path: string) => invoke<Entry[]>('list_dir', { path }),
  // `session`: archivo del worktree de una sesión aislada.
  readText: (path: string, session: number | null = null) => invoke<string>('read_text', { path, session }),
  writeText: (path: string, content: string, session: number | null = null, previous: string | null = null) =>
    invoke<void>('write_text', { path, content, session, previous }),
  scopedReadText: (expectedHostId: string, projectId: string, context: WorkspaceContext, relativePath: string) =>
    invoke<FileSnapshot>('scoped_read_text', { expectedHostId, projectId, context, relativePath }),
  scopedWriteText: (
    expectedHostId: string,
    projectId: string,
    context: WorkspaceContext,
    relativePath: string,
    content: string,
    expectedSha256: string,
  ) =>
    invoke<string>('scoped_write_text', {
      expectedHostId,
      projectId,
      context,
      relativePath,
      content,
      expectedSha256,
    }),
};

export type BrowserBounds = { x: number; y: number; width: number; height: number };
export type BrowserEntry = { url: string; title: string; timestamp: number };
export type BrowserStatus = {
  exists: boolean; url: string; title: string; loading: boolean; loaded: boolean; error: string | null;
  canGoBack: boolean | null; canGoForward: boolean | null; width: number | null; height: number | null;
};
export type BrowserQaAction =
  | { kind: 'click'; selector: string }
  | { kind: 'fill'; selector: string; value: string }
  | { kind: 'scroll'; x: number; y: number }
  | { kind: 'navigate'; url: string };
export type BrowserQaActionEvent = {
  project: string | null;
  state: string;
  action: string;
  selector: string | null;
  x: number;
  y: number;
  url: string;
  confirmed: boolean;
  status: string;
};
export const browser = {
  open: (url: string, bounds: BrowserBounds, project: string | null) => invoke<void>('browser_open', { url, bounds, project }),
  place: (bounds: BrowserBounds | null, project: string | null) => invoke<void>('browser_place', { bounds, project }),
  action: (action: 'back' | 'forward' | 'reload', project: string | null) => invoke<void>('browser_action', { action, project }),
  status: (project: string | null) => invoke<BrowserStatus>('browser_status', { project }),
  external: (url: string) => invoke<void>('browser_external', { url }),
  history: () => invoke<BrowserEntry[]>('browser_history'),
  bookmarks: () => invoke<BrowserEntry[]>('browser_bookmarks'),
  bookmark: (url: string, title: string) => invoke<void>('browser_bookmark', { url, title }),
  removeBookmark: (url: string) => invoke<void>('browser_bookmark_remove', { url }),
  clearHistory: () => invoke<void>('browser_history_clear'),
  qaExecute: (input: {
    sessionId: number;
    actorId: string;
    project: string;
    action: BrowserQaAction;
    targetX: number;
    targetY: number;
    approvalToken?: string | null;
  }) => invoke<BrowserQaActionEvent>('browser_qa_execute', input),
};

// Isolated QA contracts. No UI or simulated evidence is attached to these calls.
export type QaRuntimeCommand =
  | { kind: 'navigate'; url: string }
  | { kind: 'click' | 'inspect'; selector: string }
  | { kind: 'fill' | 'select'; selector: string; value: string }
  | { kind: 'assertText' | 'waitText'; selector: string; expected: string }
  | { kind: 'drag'; selector: string; to: string }
  | { kind: 'scroll'; x: number; y: number }
  | { kind: 'key'; key: string }
  | { kind: 'capture'; includeCursor?: boolean }
  | { kind: 'assertVisual'; expectedSha256: string }
  | { kind: 'dom' | 'logs' | 'back' | 'forward' };
/** Imágenes como data URL; sin referencia, `reference` y `percent` son `null`. */
export type QaComparison = { current: string; reference: string | null; percent: number | null };
export const browserQa = {
  grantPublicOrigin: (sessionId: number, actorId: string, project?: string) =>
    invoke<number>('qa_public_origin_grant', { sessionId, actorId, project }),
  start: (sessionId: number, actorId: string, incidentKey: string) =>
    invoke<{ runId: string; headSha: string; sequence: number }>('browser_qa_start', { sessionId, actorId, incidentKey }),
  command: (runId: string, actorId: string, sequence: number, action: QaRuntimeCommand, approvalToken?: string) =>
    invoke<{ runId: string; headSha: string; sequence: number; result: Record<string, unknown> }>('browser_qa_command', { runId, actorId, sequence, action, approvalToken }),
  finish: (runId: string, actorId: string) => invoke<Record<string, unknown>>('browser_qa_finish', { runId, actorId }),
  stop: (runId: string) => invoke<void>('browser_qa_stop', { runId }),
  /** Compara una captura de la ejecución con la referencia guardada de esa página. Orientativo: no cuenta como comprobación. */
  compareReference: (runId: string, sha256: string, page: string) => invoke<QaComparison>('qa_reference_compare', { runId, sha256, page }),
  setReference: (runId: string, sha256: string, page: string) => invoke<QaComparison>('qa_reference_set', { runId, sha256, page }),
  capabilities: () => invoke<{ engine: string; protocol: string; nativeWebviewAutomation: boolean; supportedTargets: string[]; limitations: string[] }>('browser_qa_capabilities'),
};

// Git (solo lectura). `project` es la ruta del proyecto; `path`, relativa a él.
export type Change = {
  path: string;
  orig: string | null;
  status: string;
  staged?: string | null;
  unstaged?: string | null;
  adds: number | null;
  dels: number | null;
};
export type GitStatus = { branch: string | null; head: string | null; headSha?: string | null; upstream: string | null; ahead: number; behind: number; changes: Change[] };
export type LogRow = { hash: string; parents: string[]; refs: string; subject: string; author: string; date: string };
export type DiffTexts = { old: string; new: string };
export type BranchAgentRef = { sessionId: number; name: string; engine: string; worktree: string | null; active: boolean };
export type BranchEntry = {
  name: string;
  refName: string;
  local: boolean;
  remote: boolean;
  remoteName: string | null;
  remoteRef: string | null;
  upstream: string | null;
  published: boolean;
  active: boolean;
  isDefault: boolean;
  ahead: number;
  behind: number;
  diverged: boolean;
  headOid: string;
  shortOid: string;
  subject: string;
  author: string;
  committedAt: string;
  mergedIntoDefault: boolean;
  worktreePath: string | null;
  agents: BranchAgentRef[];
};
export type BranchInventory = {
  activeBranch: string | null;
  headSha: string | null;
  defaultBranch: string;
  defaultRef: string;
  hasRemote: boolean;
  repository: string | null;
  branches: BranchEntry[];
};
export type CompareResult = {
  baseRef: string;
  headRef: string;
  mergeBase: string | null;
  ahead: number;
  behind: number;
  files: Change[];
};
export type DiffMode = 'worktree' | 'unstaged' | 'staged' | 'range' | 'commit' | 'blob';

export const git = {
  head: (project: string) => invoke<string>('git_head', { project }),
  status: (project: string) => invoke<GitStatus>('git_status', { project }),
  log: (project: string) => invoke<LogRow[]>('git_log', { project }),
  branchLog: (project: string, refName: string | null = null, limit = 80) =>
    invoke<LogRow[]>('git_branch_log', { project, refName, limit }),
  diffTexts: (project: string, path: string, orig: string | null) => invoke<DiffTexts>('git_diff_texts', { project, path, orig }),
  diffRef: (
    project: string,
    mode: DiffMode,
    path: string,
    opts?: { orig?: string | null; baseRef?: string | null; headRef?: string | null; commit?: string | null; session?: number | null },
  ) =>
    invoke<DiffTexts>('git_diff_ref', {
      project,
      mode,
      path,
      orig: opts?.orig ?? null,
      baseRef: opts?.baseRef ?? null,
      headRef: opts?.headRef ?? null,
      commit: opts?.commit ?? null,
      session: opts?.session ?? null,
    }),
  branches: (project: string) => invoke<string[]>('git_branches', { project }),
  branchInventory: (project: string) => invoke<BranchInventory>('git_branch_inventory', { project }),
  compareBranch: (project: string, headRef: string, baseRef: string | null = null) =>
    invoke<CompareResult>('git_compare_branch', { project, headRef, baseRef }),
  switch: (project: string, branch: string) => invoke<void>('git_switch', { project, branch }),
  watch: (path: string | null, session: number | null) => invoke<void>('watch_project', { path, session }),
};

// Acciones de git que cambian el repositorio o hablan con el remoto. Cada
// una devuelve el texto que imprime git, para mostrarlo tal cual.
export type Stash = { name: string; subject: string };
export const gitOps = {
  fetch: (project: string) => invoke<string>('git_fetch', { project }),
  pull: (project: string) => invoke<string>('git_pull', { project }),
  reviewPush: (project: string, setUpstream: boolean) => invoke<Review>('git_review_push', { project, setUpstream }),
  push: (project: string, setUpstream: boolean, proof: Proof) => invoke<string>('git_push', { project, setUpstream, proof }),
  reviewPushBranch: (project: string, branch: string, setUpstream: boolean) =>
    invoke<Review>('git_review_push_branch', { project, branch, setUpstream }),
  pushBranch: (project: string, branch: string, setUpstream: boolean, proof: Proof) =>
    invoke<string>('git_push_branch', { project, branch, setUpstream, proof }),
  stage: (project: string, paths: string[], session: number | null = null) =>
    invoke<string>('git_stage', { project, session, paths }),
  unstage: (project: string, paths: string[], session: number | null = null) =>
    invoke<string>('git_unstage', { project, session, paths }),
  commitStaged: (project: string, message: string, session: number | null = null) =>
    invoke<string>('git_commit_staged', { project, session, message }),
  stash: (project: string, message: string | null) => invoke<string>('git_stash', { project, message }),
  stashPop: (project: string) => invoke<string>('git_stash_pop', { project }),
  stashList: (project: string) => invoke<Stash[]>('git_stash_list', { project }),
  undoCommit: (project: string) => invoke<string>('git_undo_commit', { project }),
  detail: (project: string, hash: string) => invoke<CommitDetail>('git_commit_detail', { project, hash }),
};
export type CommitDetail = { hash: string; author: string; date: string; body: string; files: { status: string; path: string; adds: number | null; dels: number | null }[] };

// Terminales. La salida llega por el canal que se pasa al abrir.
export type PtyEvent = { kind: 'data'; data: string } | { kind: 'exit' };

export const pty = {
  open: (project: string, session: number | null, cols: number, rows: number, onEvent: Channel<PtyEvent>) =>
    invoke<number>('pty_open', { project, session, cols, rows, onEvent }),
  write: (id: number, data: string) => invoke<void>('pty_write', { id, data }),
  resize: (id: number, cols: number, rows: number) => invoke<void>('pty_resize', { id, cols, rows }),
  close: (id: number) => invoke<void>('pty_close', { id }),
  pid: (id: number) => invoke<number | null>('pty_pid', { id }),
  busy: (id: number) => invoke<boolean | null>('pty_busy', { id }),
  scopes: () => invoke<PtyScope[]>('pty_scopes'),
};

// Coordinador (Codex app-server). Tipos reducidos a lo que se pinta.
export type ChatAttachment = { kind: 'file'; name: string; data: string } | { kind: 'link'; url: string };
export type MessageBlock =
  | { kind: 'text'; text: string }
  | { kind: 'file'; name: string; data: string }
  | { kind: 'link'; url: string }
  | { kind: 'ref'; ref_kind: string; target: string; label?: string | null };
export type AdapterMultimodalCapabilities = { vision: boolean; interleavedImages: boolean; steer: boolean };
export type QueuedItem = {
  id: number;
  sessionId: number | null;
  taskId: number | null;
  project: string;
  provider: string;
  prompt: string;
  effort: string | null;
  outcome: 'queued' | 'paused' | string;
  startedMs: number;
  queueOrder?: number;
  revision?: number;
  blocks?: MessageBlock[] | null;
};
export const adapterCapabilities = (engine: string) =>
  invoke<AdapterMultimodalCapabilities>('adapter_capabilities', { engine });
export const flowQueue = {
  list: (project: string, session: number | null = null) =>
    invoke<QueuedItem[]>('flow_queue_list', { project, session }),
  edit: (project: string, run: number, prompt: string, effort: string | null = null, blocks: MessageBlock[] | null = null) =>
    invoke<void>('flow_queue_edit', { project, run, prompt, effort, blocks }),
  reorder: (project: string, orderedIds: number[]) =>
    invoke<void>('flow_queue_reorder', { project, orderedIds }),
  pause: (project: string, run: number, paused: boolean) =>
    invoke<void>('flow_queue_pause', { project, run, paused }),
};

export type CItem = {
  id: string;
  type: string;
  text?: string;
  content?: { type: string; text?: string }[];
  summary?: string[];
  command?: string;
  status?: string;
  aggregatedOutput?: string | null;
  exitCode?: number | null;
  changes?: { path: string; kind: { type: string }; diff?: string }[];
  server?: string;
  tool?: string;
  // Herramientas dinámicas del IDE (delegar, estado_sesiones, esperar_sesion).
  arguments?: any;
  contentItems?: { type: string; text?: string }[] | null;
  success?: boolean | null;
  by?: string;
  /** Solo en la vista: miniatura de cada adjunto de este mensaje propio, por posición (F35). */
  previews?: (string | null)[];
};
type CTurn = { id: string; items: CItem[]; status: string; error: { message: string } | null };
type RateWindow = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };
export type RateLimits = {
  primary: RateWindow | null;
  secondary: RateWindow | null;
  rateLimitReachedType: string | null;
  ordinaryUsageAllowed?: boolean | null;
  spendControlReached?: boolean | null;
  limitId?: string | null;
  limitName?: string | null;
  normalModelSlug?: string | null;
  planType?: string | null;
  rateLimitsByLimitId?: Record<string, RateLimits> | null;
  accountHash?: string | null;
};
export type Opened = {
  threadId: string;
  model: string | null;
  effort: string | null;
  efforts: string[];
  turns: CTurn[];
  rateLimits: RateLimits | null;
  activeTurn: string | null;
  models?: { id: string; label: string; efforts: string[] }[];
  pinnedModel?: string | null;
};
export type CoordinatorEvent = { method: string; params: any; requestId: unknown | null };
export type Decision = 'accept' | 'acceptForSession' | 'decline' | 'cancel';

export type SteerReceipt = { turnId: string; status: 'delivered_to_provider' };
export type PinModelResult = { model: string | null; applied: 'immediate' | 'pending_next_turn' };

export const coordinator = {
  open: (project: string, session: number | null = null) => invoke<Opened>('coordinator_open', { project, session }),
  send: (project: string, text: string, effort: string | null, session: number | null, task: number | null, attachments: ChatAttachment[], blocks?: MessageBlock[] | null) => invoke<void>('coordinator_send', { project, text, effort, session, task, attachments: blocks?.length ? [] : attachments, blocks: blocks ?? null }),
  steer: (project: string, session: number | null, text: string) => invoke<SteerReceipt>('coordinator_steer', { project, session, text }),
  interrupt: (project: string, session: number | null) => invoke<void>('coordinator_interrupt', { project, session }),
  respond: (requestId: unknown, decision: Decision) => invoke<void>('coordinator_respond', { requestId, decision }),
  /** Aprobaciones del PM de Codex sin contestar en un hilo (fuente autoritativa del núcleo). */
  pendingApprovals: (thread: string) => invoke<{ requestId: unknown; method: string; params: any }[]>('coordinator_pending_approvals', { thread }),
  rateLimits: () => invoke<RateLimits>('codex_rate_limits'),
  pinModel: (project: string, session: number | null, model: string | null) => invoke<PinModelResult>('codex_pin_model', { project, session, model }),
};

// Sesiones de agentes ejecutores (Claude Code en este tramo). Los mensajes
// llegan tal como los emite el motor; Session.tsx los traduce.
export type Session = {
  id: number;
  project: string;
  engine: string;
  name: string;
  providerSession: string;
  effort: string | null;
  // Aislamiento: rama y worktree propios (null si trabaja en el proyecto).
  worktree: string | null;
  branch: string | null;
  base: string | null;
  baseCommit: string | null;
  integrated: string | null;
  // Continuidad: primer encargo, sesión de la que viene y motivo de pausa.
  task: string | null;
  handoffFrom: number | null;
  paused: string | null;
  skillRole?: SkillRole;
  // Subsesión delegada por otra conversación.
  parentSession?: number | null;
  title?: string | null;
  status?: 'trabajando' | 'esperando' | 'terminada' | 'en_espera' | null;
};
type CreatedSession = Session & { notice: string | null };
/** Archivo a comparar: del proyecto, o de una sesión aislada. */
export type DiffTarget = Change & { session?: number; label?: string };
export type SessionEvent = { id: number; msg: any };
/** Opción editable de un agente ACP (modelo o nivel de razonamiento). */
export type AcpOption = { id: string; name: string; category: string; currentValue: string; options: { value: string; name: string }[] };

export type ChatEngine = import('./providers').ExecutionProvider;
export type ProviderHealth = { id: string; connected: boolean | null; observedAt: number; message: string; config: AcpOption[] | null; capabilities: unknown; quotaModel: string | null; quotaObservedAt: number | null; accountId?: string | null };
export const providers = {
  health: () => invoke<ProviderHealth[]>('provider_health'),
  probe: (provider: string) => invoke<ProviderHealth>('provider_probe', { provider }),
  openUsage: (provider: import('./providers').ExecutionProvider) => invoke<void>('provider_usage_open', { provider }),
};

export const chats = {
  setKind: (project: string, session: number | null, kind: 'pm' | 'direct') =>
    invoke<void>('chat_set_kind', { project, session, kind }),
  pm: (project: string) => invoke<Session | null>('chat_pm', { project }),
  history: (project: string, session: number | null) => invoke<CItem[]>('chat_history', { project, session }),
  switchEngine: (project: string, session: number | null, engine: ChatEngine) =>
    invoke<Session | null>('chat_switch', { project, session, engine }),
};

export type SessionCatalog = {
  sessions: Session[];
  pmClaude: Record<string, Session>;
  pmCodexProjects: string[];
  chatKinds?: Record<string, 'pm' | 'direct'>;
};

export const sessions = {
  /** Nivel de permisos: con autorización, auto (dentro de la carpeta) o full control. */
  getPermissionMode: (id: number | null, project: string | null = null) => invoke<string>('session_get_permission_mode', { id, project }),
  permissionMode: (id: number | null, mode: 'readonly' | 'ask' | 'auto' | 'full', project: string | null = null) =>
    invoke<string>('session_permission_mode', { id, project, mode }),
  /** Restaura una preferencia guardada sin elevar un nivel ya reducido en el núcleo; devuelve el efectivo (F03). */
  restorePermissionMode: (id: number | null, mode: 'readonly' | 'ask' | 'auto' | 'full', project: string | null = null) =>
    invoke<string>('session_restore_permission_mode', { id, project, mode }),
  catalog: (paths: string[]) => invoke<SessionCatalog>('session_catalog', { paths }),
  list: (project: string) => invoke<Session[]>('session_list', { project }),
  create: (project: string, engine: string, task: number | null = null, skillRole: SkillRole | null = null) => invoke<CreatedSession>('session_create', { project, engine, task, skillRole }),
  createSubsession: (parentId: number, engine: string, title: string | null = null, skillRole: SkillRole | null = null) =>
    invoke<Session>('session_create_subsession', { parentId, engine, title, skillRole }),
  history: (id: number) => invoke<any[]>('session_history', { id }),
  acpPartialProjection: (id: number, expectedHost: string, expectedProject: string, after: AcpPartialCursor | null = null) =>
    invoke<AcpPartialProjection>('session_acp_partial_projection', { id, expectedHost, expectedProject, after }),
  deleteHistory: (id: number) => invoke<void>('session_history_delete', { id }),
  result: (id: number) => invoke<string>('session_result', { id }),
  send: (id: number, text: string, effort: string | null, task: number | null, attachments: ChatAttachment[], expectedEngine: string, blocks?: MessageBlock[] | null) => invoke<void>('session_send', { id, text, effort, task, attachments: blocks?.length ? [] : attachments, expectedEngine, blocks: blocks ?? null }).then(() => { window.dispatchEvent(new CustomEvent('filigranas:session-sent', { detail: { id } })); }),
  interrupt: (id: number) => invoke<void>('session_interrupt', { id }),
  respond: (requestId: string, decision: Decision) => invoke<void>('session_respond', { requestId, decision }),
  /** Permisos de Claude sin contestar (fuente autoritativa del núcleo), con el formato del evento `control_request`. */
  pendingPermissions: (id: number) => invoke<any[]>('session_pending_permissions', { id }),
  close: (id: number) => invoke<void>('session_close', { id }),
  rename: (id: number, title: string) => invoke<void>('session_rename', { id, title }),
  changes: (id: number) => invoke<GitStatus>('session_changes', { id }),
  /** Trabajo pendiente frente al HEAD del worktree, con índice y árbol separados. */
  gitStatus: (id: number) => invoke<GitStatus>('session_git_status', { id }),
  diffTexts: (id: number, path: string, orig: string | null) => invoke<DiffTexts>('session_diff_texts', { id, path, orig }),
  integrate: (id: number) => invoke<string[]>('session_integrate', { id }),
  integrateMerging: (id: number) => invoke<{ files: string[]; conflicts: string[] }>('session_integrate_merging', { id }),
  cleanup: (id: number) => invoke<void>('session_cleanup', { id }),
  pause: (id: number) => invoke<void>('session_pause', { id }),
  setOption: (id: number, key: string, value: string) => invoke<AcpOption[]>('session_set_option', { id, key, value }),
  claudeOptions: (id: number) => invoke<{ models: { id: string; label: string }[]; pinnedModel: string | null }>('claude_chat_options', { id }),
  orphans: (project: string) => invoke<Session[]>('session_orphans', { project }),
  reopen: (id: number) => invoke<Session>('session_reopen', { id }),
  resume: (id: number) => invoke<void>('session_resume', { id }),
  handoff: (id: number, engine: string) => invoke<Session>('session_handoff', { id, engine }),
};

export type TaskPlanInput = { title: string; goal: string; criteria: string };
export type TaskPlan = TaskPlanInput & { progress: { total: number; done: number }; id: number; project: string; createdAt: number; updatedAt: number };
export type TaskMetadata = { planId: number | null; prompt: string | null; agent: string | null; role: string | null };
export type TaskFlow = { plans: TaskPlan[]; tasks: Task[]; runs: Record<number, TaskRun[]> };
export type TaskEdit = Partial<TaskMetadata> & {
  id: number | null;
  parentId: number | null;
  title: string;
  goal: string;
  criteria: string;
  priority: string;
  risk: string;
  status: string;
  verification: string;
  tests: string | null;
  dependencies: number[];
  /** «Sin asignar» explícito: borra el agente guardado (omitir `agent` lo conserva). */
  clearAgent?: boolean;
};
export type TaskPhase = 'pending' | 'queued' | 'waiting_dependencies' | 'running' | 'waiting_permission' | 'verifying' | 'blocked' | 'done' | 'failed' | 'cancelled' | 'paused_quota' | 'interrupted';
export type Task = Omit<TaskEdit, 'id'> & TaskMetadata & {
  phase: TaskPhase;
  id: number;
  createdAt: number;
  updatedAt: number;
  waitingFor: number[];
  sessions: (Pick<Session, 'id' | 'name' | 'engine' | 'branch' | 'worktree' | 'baseCommit'> & {
    closed: boolean;
    github: { commits: { oid: string; subject: string }[]; pulls: PrInfo[] } | null;
  })[];
};
export type TaskRun = {
  error: string | null;
  waitingPermissions: number;
  attempt: number | null;
  prompt: string | null;
  result: string | null;
  dispatchedMs: number | null;
  id: number;
  sessionId: number | null;
  provider: string;
  model: string | null;
  startedMs: number;
  durationMs: number | null;
  outcome: string;
  retry: boolean;
  coordinator?: boolean;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  costEstimateUsd: number | null;
  quotaShort: [number, number] | null;
  quotaLong: [number, number] | null;
  contextTokens: number | null;
  memory: BrainReference[];
  routing: {
    source: 'local' | 'shadow' | 'jev' | 'manual' | 'api_error' | 'unconfigured';
    reason: string | null;
    effort: string | null;
    recommendedEffort: string | null;
    confidence: number | null;
    model: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    costEstimateUsd: number | null;
    durationMs: number | null;
    complexity: string | null;
    review: string | null;
    context: string | null;
    eventAdvice: string | null;
    executionModel: string | null;
    selectedProvider?: string | null;
    candidates?: string[] | null;
  } | null;
};
export type JevSettings = {
  mode: 'local' | 'active' | 'shadow';
  policy: 'economy' | 'balanced' | 'quality';
  timeoutSecs: number;
  model: string | null;
  lightModel: string | null;
};
/** RF-06: asesor T2 tal como lo aplicará Jev; `usedToday` cuenta también las consultas no aplicadas. */
export type JevAdvisor = { enabled: boolean; daily: number; usedToday: number };
export type JevStatus = { settings: JevSettings; supported: boolean; service: string; account: string; codexModels: string[]; credential: 'available' | 'missing_or_locked'; advisor?: JevAdvisor | null };
export type JevStatusbar = { mode: JevSettings['mode']; used: number; limit: number };
export type JevUsage = { tokens: number; costUsd: number | null };
export const jev = {
  setCredential: (key: string) => invoke<void>('jev_credential_set', { key }),
  deleteCredential: () => invoke<void>('jev_credential_delete'),
  testConnection: () => invoke<{ authenticated: boolean; model: string | null; durationMs: number; error: string | null }>('jev_test_connection'),
  usage: () => invoke<JevUsage>('jev_usage'),
  euroRate: () => invoke<number>('jev_euro_rate'),
  status: () => invoke<JevStatus>('jev_status'),
  statusbar: () => invoke<JevStatusbar>('jev_statusbar'),
  configure: (change: Omit<JevSettings, 'model'> & { consent: boolean; advisor?: boolean; advisorDaily?: number }) => invoke<JevStatus>('jev_configure', { change }),
};
export const taskPlans = {
  create: (project: string, input: TaskPlanInput) => invoke<number>('task_plan_create', { project, input }),
  list: (project: string) => invoke<TaskPlan[]>('task_plans_list', { project }),
  detail: (project: string, plan: number) => invoke<TaskPlan>('task_plan_detail', { project, plan }),
};
export const flowRuntime = {
  enqueue: (project: string, session: number, prompt: string, effort: string | null = null, blocks?: MessageBlock[] | null) => invoke<number>('flow_enqueue', { project, session, prompt, effort, blocks: blocks ?? null }),
  cancelRun: (project: string, run: number) => invoke<void>('flow_cancel_run', { project, run }),
};
// Compositor inteligente: sugerencias y mejora de prompts (nunca envía nada).
export type ComposerSettings = {
  enabled: boolean;
  suggestions: boolean;
  ai: boolean;
  jev: boolean;
  resume: boolean;
  provider: 'auto' | 'claude' | 'codex';
  model: string | null;
  dailyLimit: number;
};
export type ComposerMessage = { role: 'user' | 'assistant'; text: string };
export type ComposerSuggestion = { text: string; source: string; action: string };
export type ComposerUsage = { calls: number; limit: number; local: number; inputTokens: number; outputTokens: number; costUsd: number | null; providers: [string, number][] };
export type ComposerScope = { project: string; scope: string; session: number | null; task: number | null; messages: ComposerMessage[] };
export const composer = {
  settings: () => invoke<ComposerSettings>('composer_settings'),
  configure: (settings: ComposerSettings) => invoke<ComposerSettings>('composer_configure', { settings }),
  usage: () => invoke<ComposerUsage>('composer_usage'),
  suggest: (request: ComposerScope & { event: 'turn_end' | 'resume' }) => invoke<ComposerSuggestion | null>('composer_suggest', { request }),
  improve: (request: ComposerScope & { text: string }) => invoke<{ text: string; provider: string; model: string | null }>('composer_improve', { request }),
  cancel: (scope: string) => invoke<void>('composer_cancel', { scope }),
};
export const tasks = {
  list: (project: string) => invoke<Task[]>('tasks_list', { project }),
  flow: (project: string) => invoke<TaskFlow>('task_flow', { project }),
  save: (project: string, input: TaskEdit) => invoke<number>('task_save', { project, input }),
  link: (project: string, task: number, session: number) => invoke<void>('task_link', { project, task, session }),
  runs: (project: string, task: number) => invoke<TaskRun[]>('task_runs', { project, task }),
  parallelLimit: (project: string, limit: number | null = null) => invoke<number>('task_parallel_limit', { project, limit }),
};

export type HomeSummary = {
  path: string;
  tasks: Pick<Task, 'id' | 'title' | 'status' | 'updatedAt'>[];
  sessions: Session[];
  work: WorkSession | null;
  branch: string | null;
  dates: string[] | null;
  ci?: PrInfo | null;
};

// Larry: propuesta y creación de commits locales.
export type LarryCommit = { message: string; files: string[] };
export type LarryTarget = { checkout: string; branch: string; head: string | null };
export type LarryPlan = LarryTarget & { commits: LarryCommit[]; notes: string | null; fallback: boolean };
export type LarryOutcome = { created: string[]; stopped: string | null; notes?: string[] };
/** LAR-CA-05/09: opciones de coautoría del lote; null conserva el comportamiento anterior. */
export type CoauthorOptions = { manualNoAi: boolean; humanConfirmed: boolean };

export const larry = {
  propose: (project: string, session: number | null) => invoke<LarryPlan>('larry_propose', { project, session }),
  proposeSelected: (project: string, session: number | null, paths: string[] | null, instruction: string | null = null) =>
    invoke<LarryPlan>('larry_propose_selected', { project, session, paths, instruction }),
  groups: (project: string, session: number | null) => invoke<LarryPlan>('larry_groups', { project, session }),
  commit: (
    project: string,
    session: number | null,
    commits: LarryCommit[],
    expected: LarryTarget,
    partial = false,
    coauthorship: CoauthorOptions | null = null,
  ) => invoke<LarryOutcome>('larry_commit', { project, session, commits, partial, coauthorship, expected }),
};

// Coautoría de modelos y procedencia verificable (RF-18, LAR-CA-01..10).
export type ProvenanceInput = {
  /** Proveedor efectivo (claude, codex…), nunca el selector (Jev/TypeSafe). */
  provider: string;
  /** null si el proveedor no revela la versión: no se inventa. */
  model: string | null;
  sessionId: string | null;
  taskId: string | null;
  runId: string | null;
  /** Rutas relativas al checkout. */
  files: string[];
};
export type CoauthorIdentity = {
  provider: string;
  modelPattern: string;
  /** `{model}` se sustituye por el modelo efectivo. */
  displayName: string;
  email: string;
  enabled: boolean;
  isDefault?: boolean;
};
export type Coauthor = { name: string; email: string; provider: string; model: string | null; modelKnown: boolean; files: string[] };
export type CoauthorPreview = {
  subject: string;
  body: string;
  coauthors: Coauthor[];
  manualNoAi: boolean;
  needsHumanConfirmation: boolean;
  reasons: string[];
  staged: string[];
  unattributed: string[];
  message: string;
};
export type CommitPolicyVerification = {
  oid: string;
  status: 'conforme' | 'manual' | 'pendiente' | 'incumple';
  mode: string | null;
  coauthors: string[];
  issues: string[];
};
export type CoauthorHookOutcome = { installed: boolean; path: string; detail: string };

export const coauthorship = {
  recordProvenance: (project: string, session: number | null, input: ProvenanceInput) =>
    invoke<number>('delivery_record_provenance', { project, session, input }),
  identities: () => invoke<CoauthorIdentity[]>('delivery_coauthor_identities'),
  saveIdentity: (identity: CoauthorIdentity) => invoke<CoauthorIdentity[]>('delivery_save_coauthor_identity', { identity }),
  resetIdentities: () => invoke<CoauthorIdentity[]>('delivery_reset_coauthor_identities'),
  preview: (project: string, session: number | null, subject: string, body: string | null = null, manualNoAi = false) =>
    invoke<CoauthorPreview>('delivery_preview_coauthors', { project, session, subject, body, manualNoAi }),
  verifyCommit: (project: string, session: number | null, rev: string | null = null) =>
    invoke<CommitPolicyVerification>('delivery_verify_commit_policy', { project, session, rev }),
  reconcileTrailers: (base: string, others: string[]) => invoke<string>('delivery_reconcile_trailers', { base, others }),
  installHook: (project: string, session: number | null, consent: boolean) =>
    invoke<CoauthorHookOutcome>('delivery_coauthor_hook_install', { project, session, consent }),
};

// Publicar la rama y abrir la PR (gh). Siempre por acción explícita.
export type PrInfo = {
  number: number; url: string; state: string; isDraft: boolean; branch: string; base: string; head: string;
  checks: [number, number, number]; checksState: 'success' | 'pending' | 'failure' | 'unknown';
  checksKnown: boolean;
  review: string | null; mergeState: string; observedAt: number;
};
export type PrDraft = {
  branch: string;
  head: string;
  repository: string | null;
  bases: string[];
  base: string;
  title: string;
  body: string;
  commits: string[];
  dirty: boolean;
  existing: PrInfo | null;
  previous: PrInfo | null;
  blocked: string | null;
  remoteError: string | null;
  taskId: number | null;
  larryChecked: boolean;
  workSession: number | null;
};

export type Review = { id: string; message: string; code: string };
export type Proof = { id: string; typed: string };
export const cancelReview = (id: string) => invoke<void>('cancel_review', { id });

const publicationEdit = (draft: PrDraft, title: string, body: string, draftPr: boolean) => ({
  expectedBranch: draft.branch, expectedHead: draft.head, expectedRepository: draft.repository, base: draft.base, title, body, draftPr,
});
const mergeEdit = (pull: PrInfo, method: string) => ({ number: pull.number, head: pull.head, base: pull.base, method });

export const pr = {
  draft: (path: string, session: number | null, base: string | null) => invoke<PrDraft>('pr_draft', { path, session, base }),
  reviewPublish: (path: string, session: number | null, draft: PrDraft, title: string, body: string, draftPr: boolean) =>
    invoke<Review>('pr_review_publish', { path, session, edit: publicationEdit(draft, title, body, draftPr) }),
  publish: (path: string, session: number | null, draft: PrDraft, title: string, body: string, draftPr: boolean, proof: Proof) =>
    invoke<PrInfo>('pr_publish', { path, session, edit: publicationEdit(draft, title, body, draftPr), proof }),
  reviewMerge: (path: string, session: number | null, pull: PrInfo, method: string) =>
    invoke<Review>('pr_review_merge', { path, session, edit: mergeEdit(pull, method) }),
  merge: (path: string, session: number | null, pull: PrInfo, method: string, proof: Proof) =>
    invoke<PrInfo>('pr_merge', { path, session, edit: mergeEdit(pull, method), proof }),
  open: (url: string) => invoke<void>('open_pr_url', { url }),
  status: (path: string, session: number | null, number: number) => invoke<PrInfo>('pr_status', { path, session, number }),
};

export const openExternal = (url: string) => invoke<void>('open_external', { url });

// Gestión completa de Pull Requests, revisiones, checks y logs (sin acoplamiento a HEAD).
export type CheckRunItem = {
  name: string;
  status: string;
  conclusion: string | null;
  workflow: string | null;
  url: string | null;
  jobId: number | null;
  runId: number | null;
};
export type PullSummary = {
  number: number;
  title: string;
  url: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED' | string;
  isDraft: boolean;
  branch: string;
  base: string;
  headOid: string;
  author: string;
  updatedAt: string;
  mergedAt: string | null;
  mergeCommitOid: string | null;
  reviewDecision: string | null;
  mergeState: string;
  checksPassed: number;
  checksFailed: number;
  checksPending: number;
  checksState: 'success' | 'pending' | 'failure' | 'unknown' | string;
};
export type RepoPulls = {
  repository: string | null;
  authenticated: boolean;
  error: string | null;
  fetchedAt: number;
  pulls: PullSummary[];
};
export type PullFile = { path: string; additions: number; deletions: number };
export type PullCommit = { oid: string; shortOid: string; headline: string; author: string; committedAt: string };
export type PullComment = { id: string; author: string; body: string; createdAt: string; kind: 'comment' | 'review' | string; state: string | null };
export type ReviewThreadComment = { id: string; databaseId: number | null; author: string; body: string; createdAt: string };
export type ReviewThread = { id: string; path: string; line: number | null; isResolved: boolean; isOutdated: boolean; comments: ReviewThreadComment[] };
export type MergeSettings = {
  allowMerge: boolean;
  allowSquash: boolean;
  allowRebase: boolean;
  deleteBranchOnMerge: boolean;
  defaultBranch: string;
  canPush: boolean;
};
export type PullDetail = {
  repository: string;
  number: number;
  title: string;
  body: string;
  url: string;
  state: string;
  isDraft: boolean;
  branch: string;
  base: string;
  headOid: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  mergeCommitOid: string | null;
  mergeable: string;
  mergeState: string;
  reviewDecision: string | null;
  requestedReviewers: string[];
  checks: CheckRunItem[];
  checksPassed: number;
  checksFailed: number;
  checksPending: number;
  checksState: string;
  files: PullFile[];
  commits: PullCommit[];
  comments: PullComment[];
  reviewThreads: ReviewThread[];
  mergeSettings: MergeSettings;
  triggersRelease: boolean;
  localAhead: number;
  localBehind: number;
  localExists: boolean;
};
export type CheckLog = { content: string; truncated: boolean; untrusted: boolean };

export const githubPr = {
  listRepo: (project: string) => invoke<RepoPulls>('pr_list_repo', { project }),
  detail: (project: string, number: number) => invoke<PullDetail>('pr_detail', { project, number }),
  reviewCreateForBranch: (project: string, branch: string, base: string, title: string, body: string, draft: boolean) =>
    invoke<Review>('pr_review_create_for_branch', { project, branch, base, title, body, draft }),
  createForBranch: (project: string, branch: string, base: string, title: string, body: string, draft: boolean, proof: Proof) =>
    invoke<string>('pr_create_for_branch', { project, branch, base, title, body, draft, proof }),
  update: (project: string, number: number, title: string | null, body: string | null) =>
    invoke<void>('pr_update', { project, number, title, body }),
  setDraft: (project: string, number: number, draft: boolean) => invoke<void>('pr_set_draft', { project, number, draft }),
  comment: (project: string, number: number, body: string) => invoke<void>('pr_comment', { project, number, body }),
  replyThread: (project: string, number: number, commentId: number, body: string) =>
    invoke<void>('pr_reply_thread', { project, number, commentId, body }),
  requestReviewers: (project: string, number: number, reviewers: string[]) =>
    invoke<void>('pr_request_reviewers', { project, number, reviewers }),
  setState: (project: string, number: number, action: 'close' | 'reopen') =>
    invoke<void>('pr_set_state', { project, number, action }),
  rerunChecks: (project: string, runId: number, failedOnly = true) =>
    invoke<string>('pr_rerun_checks', { project, runId, failedOnly }),
  checkLog: (project: string, jobId: number | null, runId: number | null) =>
    invoke<CheckLog>('pr_check_log', { project, jobId, runId }),
  reviewMerge: (project: string, number: number, method: 'merge' | 'squash' | 'rebase') =>
    invoke<Review>('pr_review_merge_number', { project, number, method }),
  merge: (project: string, number: number, method: 'merge' | 'squash' | 'rebase', proof: Proof) =>
    invoke<Record<string, unknown>>('pr_merge_number', { project, number, method, proof }),
};

// Consulta de solo lectura de issues del repositorio del proyecto (LAR-07, Refs #173 #170).
// `id` es el Node ID textual de GraphQL (p. ej. `I_kwDO…`), no un databaseId;
// `canonical` observa el nombre real del repositorio cuando `origin` es un alias.
export type IssueSummary = {
  id: string;
  number: number;
  title: string;
  state: string;
  stateReason: string | null;
  url: string;
  author: string | null;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  commentsCount: number;
};
export type IssueDetail = {
  id: string;
  number: number;
  title: string;
  state: string;
  stateReason: string | null;
  url: string;
  author: string | null;
  body: string | null;
  labels: string[];
  milestone: string | null;
  commentsCount: number;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
};
export type RepoIssues = {
  project: string;
  repository: string | null;
  owner: string | null;
  repo: string | null;
  canonical: string | null;
  authenticated: boolean | null;
  stateFilter: string;
  limit: number;
  limitReached: boolean;
  error: string | null;
  errorKind: string | null;
  fetchedAt: number;
  issues: IssueSummary[];
};
export type RepoIssue = {
  project: string;
  repository: string;
  owner: string;
  repo: string;
  canonical: string | null;
  issue: IssueDetail;
  fetchedAt: number;
};

export type IssueCreateInput = { title: string; body?: string; labels?: string[] };
export type IssueUpdateInput = {
  number: number;
  title?: string | null;
  body?: string | null;
  state?: 'open' | 'closed' | null;
  stateReason?: 'completed' | 'not_planned' | null;
  addLabels?: string[];
  removeLabels?: string[];
};
/** `confirmed` solo es verdadero cuando una lectura posterior acreditó el efecto. */
export type IssueMutationResult = {
  project: string;
  repository: string;
  action: 'create' | 'update';
  outcome: 'created' | 'already_existed' | 'reconciled' | 'updated' | 'uncertain';
  confirmed: boolean;
  number: number | null;
  url: string | null;
  issue: IssueDetail | null;
  error: string | null;
  errorKind: string | null;
  observedAt: number;
};

export const githubIssues = {
  listRepo: (project: string, state?: string, limit?: number) =>
    invoke<RepoIssues>('issues_list_repo', { project, state, limit }),
  detail: (project: string, number: number) => invoke<RepoIssue>('issues_detail', { project, number }),
  reviewCreate: (project: string, input: IssueCreateInput) => invoke<Review>('issues_review_create', { project, input }),
  create: (project: string, input: IssueCreateInput, proof: Proof) =>
    invoke<IssueMutationResult>('issues_create', { project, input, proof }),
  reviewUpdate: (project: string, input: IssueUpdateInput) => invoke<Review>('issues_review_update', { project, input }),
  update: (project: string, input: IssueUpdateInput, proof: Proof) =>
    invoke<IssueMutationResult>('issues_update', { project, input, proof }),
};

// Política de automatización (F3) y limpieza post-merge segura (F4).
export type AutomationPolicy = {
  mode: 'manual' | 'assisted' | 'auto';
  allowAutoDiagnose: boolean;
  allowAutoFix: boolean;
  allowAutoCommit: boolean;
  allowAutoPush: boolean;
  allowAutoCleanup: boolean;
  maxRetries: number;
  requireExplicitMerge: boolean;
};
export type AutofixAttempt = {
  id: number;
  prNumber: number;
  headSha: string;
  failureSignature: string;
  attemptNo: number;
  status: string;
  pmSessionId: number | null;
  summary: string | null;
  createdAt: number;
  updatedAt: number;
};
export type DeliveryArchive = {
  id: number;
  prNumber: number | null;
  branch: string;
  base: string;
  headOid: string;
  mergeCommitOid: string | null;
  cleanedAt: number;
  notes: string | null;
};
export type AutomationStatus = {
  policy: AutomationPolicy;
  pmDelegationReady: boolean;
  pmBlockedReason: string | null;
  attempts: AutofixAttempt[];
  archives: DeliveryArchive[];
};
export type CleanupCheck = { ok: boolean; code: string; label: string; detail: string };
export type CleanupPreview = {
  canExecute: boolean;
  prNumber: number;
  prState: string;
  branch: string;
  base: string;
  headOid: string;
  mergeCommitOid: string | null;
  remoteBranchExists: boolean;
  /** SHA de origin/<rama> revisado; la ejecución solo borra esa referencia (F01). */
  remoteOid: string | null;
  localBranchExists: boolean;
  worktreePath: string | null;
  checks: CleanupCheck[];
  plannedSteps: string[];
};
export type CleanupOutcome = { executedSteps: string[]; warnings: string[]; archivedId: number };

export const deliveryAuto = {
  status: (project: string) => invoke<AutomationStatus>('delivery_auto_status', { project }),
  savePolicy: (project: string, policy: AutomationPolicy) => invoke<AutomationPolicy>('delivery_policy_save', { project, policy }),
  requestAutofix: (project: string, prNumber: number, headSha: string, failedChecks: string[], reviewState: string | null) =>
    invoke<string>('delivery_request_autofix', { project, prNumber, headSha, failedChecks, reviewState }),
  cancelAutofix: (project: string, attemptId: number) => invoke<void>('delivery_cancel_autofix', { project, attemptId }),
  cleanupPreview: (project: string, prNumber: number) => invoke<CleanupPreview>('delivery_cleanup_preview', { project, prNumber }),
  /** `expectedRemoteOid`: SHA remoto de la vista previa ('' si no había rama remota). */
  cleanupExecute: (project: string, prNumber: number, expectedRemoteOid: string | null) =>
    invoke<CleanupOutcome>('delivery_cleanup_execute', { project, prNumber, expectedRemoteOid }),
};

// Herramientas externas que usa el IDE.
export type Tool = { id: string; name: string; role: string; installed: boolean; loggedIn: boolean | null; detail: string; login: string | null; account?: string | null };
/** Resultado de actualizar la CLI de un proveedor de IA. */
export type CliUpdate = { id: string; name: string; outcome: 'updated' | 'current' | 'busy' | 'failed'; from: string; to: string | null; detail: string };
export const tools = {
  status: () => invoke<Tool[]>('tools_status'),
  update: () => invoke<CliUpdate[]>('tools_update'),
  /** Sin argumento lee el ajuste; con él lo cambia. */
  autoUpdate: (enabled?: boolean) => invoke<boolean>('tools_auto_update', { enabled: enabled ?? null }),
};

export type GithubLoginStatus =
  | { state: 'waiting'; code: string | null }
  | { state: 'complete' | 'cancelled' }
  | { state: 'error'; message: string };
export const githubLogin = {
  start: () => invoke<GithubLoginStatus>('github_login_start'),
  status: () => invoke<GithubLoginStatus | null>('github_login_status'),
  cancel: () => invoke<void>('github_login_cancel'),
  open: () => invoke<void>('github_login_open'),
  /** Cuenta activa de GitHub CLI; `null` si no hay sesión. */
  account: () => invoke<GithubAccount | null>('github_account'),
  logout: (login: string) => invoke<void>('github_logout', { login }),
  profile: (login: string) => invoke<void>('github_profile_open', { login }),
};
export type GithubAccount = { login: string; name: string | null; avatarUrl: string; profileUrl: string };

export type HealthFinding = {
  fingerprint: string; path: string | null; line: number | null; rule: string; title: string | null; severity: string;
  previous: boolean; status: string; resolution: string;
};
export type HealthRun = {
  id: number; task: number | null; tool: string; version: string | null; source: string; revision: string | null;
  digest: string | null; outcome: string; observed: number; findings: HealthFinding[];
};
export type HealthCheck = 'diff' | 'build' | 'typecheck' | 'lint' | 'test' | 'cargo_check' | 'cargo_test' | 'cargo_clippy';
export const health = {
  list: (project: string, session: number | null) => invoke<HealthRun[]>('health_list', { project, session }),
  file: (project: string, session: number | null, path: string) => invoke<string>('health_file', { project, session, path }),
  ci: (project: string, session: number | null) => invoke<PrInfo[]>('health_ci', { project, session }),
  run: (project: string, session: number | null, check: HealthCheck) => invoke<void>('health_run', { project, session, check }),
  import: (project: string, session: number | null, report: string) => invoke<void>('health_import', { project, session, report }),
  resolve: (project: string, session: number | null, run: number, fingerprint: string, status: string, resolution: string) =>
    invoke<void>('health_resolve', { project, session, run, fingerprint, status, resolution }),
};

export type DesignScreen = { id: number | null; name: string; url: string; constraints: string; revision: number | null; approved: number | null };
export type DesignShot = { id: number; width: number; height: number; source: string; url: string | null; note: string; status: string; observed: number };
export type DesignRegion = { x: number; y: number; width: number; height: number };
export type DesignComponent = DesignRegion & { selector: string; name: string; kind: string; radius: string };
export type DesignReference = { id: number; name: string; mime: string; data: string };
export const design = {
  list: (project: string) => invoke<DesignScreen[]>('design_list', { project }),
  save: (project: string, screen: DesignScreen) => invoke<number>('design_save', { project, screen }),
  shots: (project: string, screen: number) => invoke<DesignShot[]>('design_shots', { project, screen }),
  components: (project: string, screen: number, shot: number) => invoke<DesignComponent[]>('design_components', { project, screen, shot }),
  references: (project: string, screen: number) => invoke<DesignReference[]>('design_references', { project, screen }),
  addReference: (project: string, screen: number, name: string, data: string) => invoke<number>('design_reference_add', { project, screen, name, data }),
  removeReference: (project: string, screen: number, reference: number) => invoke<void>('design_reference_remove', { project, screen, reference }),
  image: (project: string, screen: number, shot: number) => invoke<string>('design_image', { project, screen, shot }),
  preview: (project: string, screen: number) => invoke<void>('design_preview', { project, screen }),
  capture: (project: string, screen: number, width: number, height: number, note: string) =>
    invoke<number>('design_capture', { project, screen, width, height, note }),
  generate: (project: string, prompt: string, engine: ChatEngine) =>
    invoke<string>('design_generate', { project, prompt, engine }),
  import: (project: string, screen: number, png: string, note: string) => invoke<number>('design_import', { project, screen, png, note }),
  review: (project: string, screen: number, review: { shot: number; baseline: number | null; revision: number; approve: boolean; confirmed: boolean }) =>
    invoke<void>('design_review', { project, screen, review }),
  send: (project: string, brief: { session: number; screen: number; shot: number; region: DesignRegion; request: string; compare: boolean; confirmed: boolean; references: number[]; component: string | null; phase?: 'direccion' | 'identidad' | 'implementacion' | 'revision' | 'efectos' }) =>
    invoke<void>('design_send', { project, brief }),
};

export type BrainKind = 'fact' | 'decision' | 'preference' | 'constraint' | 'evidence' | 'outcome';
export type BrainDraft = {
  id: number | null; version: number | null; global: boolean; task: number | null; kind: BrainKind;
  title: string; body: string; source: string; sourceTask: number | null; sourceRun: number | null;
  share: boolean; validUntil: number | null;
};
export type BrainEntry = BrainDraft & { created: number; updated: number };
export type BrainNodeKind = BrainKind | 'task' | 'pr' | 'project';
export type BrainValidity = 'vigente' | 'sustituido' | 'caducado';
type BrainNode = {
  key: string; kind: BrainNodeKind; title: string; date: number; id: number; url: string | null;
  matched: boolean; project: string | null; body: string | null; source: string | null;
  sourceTask?: number | null; sourceRun?: number | null; validUntil?: number | null; validity?: BrainValidity | null;
};
export type BrainEdge = { from: string; to: string; kind: 'project_member' | 'scope' | 'task_source' | 'run_source' | 'pull_source' | 'parent' | 'dependency' | 'pull' };
export type BrainGraphData = { nodes: BrainNode[]; edges: BrainEdge[]; limited: boolean };
export type BrainGraphFilter = {
  query: string | null; project: string | null; kind: BrainNodeKind | null; from: number | null; until: number | null;
  memoryOnly?: boolean; validity?: BrainValidity | null; focusId?: number | null;
};
type BrainReference = { id: number; version: number; source: string };
export type BrainInference = { id: number; draft: BrainDraft; created: number };
export const brain = {
  inferences: (project: string) => invoke<BrainInference[]>('brain_inferences', { project }),
  propose: (project: string, draft: BrainDraft) => invoke<number>('brain_propose', { project, draft }),
  correctInference: (project: string, id: number, title: string) => invoke<void>('brain_correct_inference', { project, id, title }),
  decide: (project: string, id: number, approve: boolean, share?: boolean) =>
    invoke<number | null>('brain_decide_inference', { project, id, approve, share: share ?? null }),
  graph: (filter: BrainGraphFilter) => invoke<BrainGraphData>('brain_graph', { filter }),
  entry: (project: string | null, id: number) => invoke<BrainEntry>('brain_entry', { project, id }),
  entriesByIds: (project: string | null, ids: number[]) => invoke<BrainEntry[]>('brain_entries_by_ids', { project, ids }),
  search: (project: string | null, query: string, kind: BrainKind | null) => invoke<BrainEntry[]>('brain_search', { project, query, kind }),
  preview: (project: string, task: number, query: string) => invoke<BrainEntry[]>('brain_preview', { project, task, query }),
  save: (project: string | null, draft: BrainDraft, confirmed: boolean) => invoke<number>('brain_save', { project, draft, confirmed }),
  forget: (project: string | null, id: number, version: number) => invoke<void>('brain_forget', { project, id, version }),
  memoryLinks: (project: string | null) => invoke<BrainLink[]>('brain_memory_links', { project }),
  links: (project: string) => invoke<BrainLink[]>('brain_links', { project }),
  link: (project: string, link: BrainLink, confirmed: boolean) => invoke<number>('brain_link_save', { project, link, confirmed }),
  unlink: (project: string, id: number) => invoke<void>('brain_link_remove', { project, id }),
  /** Disposición del lienzo (JSON con `cards`); null si el proyecto aún no tiene. */
  canvas: (project: string) => invoke<string | null>('brain_canvas_get', { project }),
  saveCanvas: (project: string, layout: string) => invoke<void>('brain_canvas_save', { project, layout }),
};
/** Relación tipada entre recuerdos. Solo existe si el usuario la crea. */
export type BrainLinkKind = 'depende' | 'refina' | 'sustituye' | 'contradice' | 'relacionado';
export type BrainLink = { id: number | null; from: number; to: number; kind: BrainLinkKind; note: string; created?: number };
export type SkillInfo = { name: string; description: string };
export type SkillRole = 'pm' | 'researcher' | 'designer' | 'senior' | 'junior' | 'auditor' | 'auditor2' | 'architect' | 'graphic' | 'security' | 'verifier' | 'data' | 'documenter';
export type SkillAssignment = { skill: string; role: SkillRole; enabled: boolean; inherited: boolean };
export type RuleStatus = { agentsFile: boolean; copiedTrafficRule: boolean; linksTrafficReference: boolean };
export type InstructionSource = { id: string; title: string; category: string; scope: string; source: string; detail: string };
export const instructions = {
  list: (project: string | null) => invoke<InstructionSource[]>('instructions_list', { project }),
  read: (project: string | null, id: string) => invoke<string>('instructions_read', { project, id }),
};

export const skills = {
  ruleStatus: (project: string) => invoke<RuleStatus>('skills_rule_status', { project }),
  list: () => invoke<SkillInfo[]>('skills_list'),
  assignments: (project: string | null) => invoke<SkillAssignment[]>('skills_assignments', { project }),
  setAssignment: (project: string | null, skill: string, role: SkillRole, enabled: boolean | null) =>
    invoke<void>('skills_set_assignment', { project, skill, role, enabled }),
  setSessionRole: (project: string, session: number, role: SkillRole) =>
    invoke<void>('skills_set_session_role', { project, session, role }),
};

export type CapabilityPolicy = 'mandatory' | 'automatic' | 'manual' | 'disabled';
export type ExtensionFile = { path: string; sha256: string; size: number; kind: 'entry' | 'resource' | 'executable' };
export type Extension = {
  id: string; name: string; version: string; kind: string; description: string;
  source: { repo: string; license: string; path: string; commit: string; ref?: string };
  attribution?: string | null; providers: Record<string, 'direct' | 'adapted' | 'partial' | 'none'>;
  roles: SkillRole[]; taskKinds: string[]; defaultPolicy: CapabilityPolicy; permissions: string[];
  dependencies: string[]; budgetTokens: number; incompatible: string[]; optional: boolean; guard?: string | null;
  criteria: string; evidence: { kind: string; detail: string }; files: ExtensionFile[]; entryTokens: number;
  installed: boolean; enabled: boolean; approved: string[]; pendingApproval: string[]; digest: string;
  updateAvailable: string | null; canRollback: boolean; error: string | null; inCatalog: boolean;
};
export type ExtensionPolicyCell = { ext: string; role: SkillRole; policy: CapabilityPolicy; source: string };
export type ExtensionLogEntry = { at: number; ext: string; action: string; detail: string | null };
export type CapabilityChoice = { id: string; name: string; version: string; commit: string; policy: CapabilityPolicy; origin: string; state: string; reason: string; tokens: number };
export type CapabilitySession = {
  kind: string | null; kindOrigin: string | null; requested: [string, string][];
  preview: { role: SkillRole; kind: string | null; kindOrigin: string; choices: CapabilityChoice[]; warnings: string[] };
};
export type CapabilityUsage = {
  runId: number; ext: string; name: string; version: string | null; commit: string | null; policy: CapabilityPolicy; origin: string;
  state: 'selected' | 'blocked' | 'skipped' | 'failed' | 'loaded' | 'evidenced' | 'checked' | 'verified' | 'rejected'; reason: string | null;
  kind: string | null; role: SkillRole | null; tokens: number | null; evidence: string[]; tools: string[]; verification: string | null; stale: boolean;
};
export const TASK_KINDS = ['implementacion', 'correccion', 'refactorizacion', 'revision', 'threat_model', 'arquitectura', 'planificacion', 'revision_independiente', 'diseno', 'frontend', 'auditoria_visual', 'logo', 'efectos', 'investigacion', 'config_repo', 'estadistica', 'verificacion', 'entrega'] as const;
export const extensions = {
  list: () => invoke<Extension[]>('extensions_list'),
  install: (id: string) => invoke<void>('extensions_install', { id }),
  update: (id: string) => invoke<void>('extensions_update', { id }),
  import: (source: string, reference: string | null, subpath: string | null) => invoke<string>('extensions_import', { source, reference, subpath }),
  approve: (id: string, permissions: string[], digest: string) => invoke<void>('extensions_approve', { id, permissions, digest }),
  enable: (id: string, enabled: boolean) => invoke<void>('extensions_enable', { id, enabled }),
  rollback: (id: string) => invoke<void>('extensions_rollback', { id }),
  uninstall: (id: string) => invoke<void>('extensions_uninstall', { id }),
  log: () => invoke<ExtensionLogEntry[]>('extensions_log'),
  policies: (project: string | null) => invoke<ExtensionPolicyCell[]>('extensions_policies', { project }),
  setPolicy: (project: string | null, role: SkillRole | null, ext: string, policy: CapabilityPolicy | null) =>
    invoke<void>('extensions_set_policy', { project, role, ext, policy }),
  settings: (budget: number | null, personal: 'direct' | 'all' | null) =>
    invoke<{ budget: number; personal: 'direct' | 'all' }>('capabilities_settings', { budget, personal }),
};
export const capabilities = {
  session: (session: number, text: string | null) => invoke<CapabilitySession>('capabilities_session', { session, text }),
  request: (session: number, ext: string, on: boolean) => invoke<void>('capabilities_request', { session, ext, on }),
  setKind: (session: number, kind: string | null) => invoke<void>('capabilities_set_kind', { session, kind }),
  runs: (runs: number[]) => invoke<CapabilityUsage[]>('capabilities_runs', { runs }),
  verify: (run: number, ext: string, verdict: 'passed' | 'failed', note: string | null) => invoke<void>('capabilities_verify', { run, ext, verdict, note }),
};

export type ServiceForm = { id: string | null; name: string; command: string; port: number | null };
export type ServiceAction = 'start' | 'stop' | 'restart' | 'remove';
export type LocalService = Omit<ServiceForm, 'id'> & {
  id: string;
  state: 'stopped' | 'running' | 'exited' | 'failed';
  pid: number | null;
  exitCode: number | null;
  logs: string | null;
  /** Identidad de la última ejecución, independiente del PID. */
  run: string | null;
  /** RF-15: puerto anunciado por el proceso en su salida. */
  detectedPort?: number | null;
  /** RF-15: el puerto efectivo acepta conexiones; null/ausente si no aplica. */
  portOpen?: boolean | null;
};
/** RF-15: comando propuesto a partir de los archivos del proyecto; proponer no guarda ni ejecuta. */
export type ServiceSuggestion = { name: string; command: string; port: number | null; source: string };
/** Con `expectedRun`, Stop y Restart se rechazan («La ejecución cambió.») si la ejecución viva es otra. */
export type ServiceOutcome = {
  outcome: 'started' | 'already_running' | 'stopped' | 'restarted' | 'not_running' | 'removed';
  run: string | null;
  pid: number | null;
};
export const localServices = {
  list: (project: string, logsFor: string | null) => invoke<LocalService[]>('services_list', { project, logsFor }),
  save: (project: string, form: ServiceForm) => invoke<string>('service_save', { project, form }),
  action: (project: string, id: string, action: ServiceAction, expectedRun: string | null = null) =>
    invoke<ServiceOutcome>('service_action', { project, id, action, expectedRun }),
  detect: (project: string) => invoke<ServiceSuggestion[]>('services_detect', { project }),
};

export type DockerContainer = {
  id: string;
  name: string;
  image: string;
  state: string;
  health: string | null;
  ports: string[];
  service: string | null;
  /** Código con el que terminó; `null` si está en marcha o no llegó a arrancar. */
  exitCode?: number | null;
  oomKilled?: boolean;
  startedAt?: string | null;
};
export type ContainerExecResult = { code: number | null; output: string };
export type DockerImage = {
  id: string;
  repository: string;
  tag: string;
  size: string;
  createdSince: string;
};
export type ContainerStats = {
  cpuPercent: string;
  memUsage: string;
  memPercent: string;
};
export type DockerView = {
  status: 'ok' | 'absent' | 'stopped' | 'denied' | 'error' | string;
  message: string | null;
  engine: string | null;
  composeFiles: string[];
  compose: DockerContainer[];
  linked: DockerContainer[];
  unlinked: DockerContainer[];
  images: DockerImage[];
  stats: Record<string, ContainerStats>;
};
export type ContainerAction = 'start' | 'stop' | 'restart';
export const dockerContainers = {
  /** `light`: solo estados y consumo, sin motor ni imágenes. */
  list: (project: string, light = false) => invoke<DockerView>('containers_list', { project, light }),
  link: (project: string, id: string, name: string) => invoke<void>('container_link', { project, id, name }),
  unlink: (id: string) => invoke<void>('container_unlink', { id }),
  action: (project: string, id: string, action: ContainerAction) => invoke<void>('container_action', { project, id, action }),
  logs: (project: string, id: string, tail?: number) => invoke<string>('container_logs', { project, id, tail: tail ?? null }),
  /** Ejecuta `command` con `sh -c` dentro de un contenedor del proyecto. */
  exec: (project: string, id: string, command: string) => invoke<ContainerExecResult>('container_exec', { project, id, command }),
};

// Sesiones de trabajo compartidas, independientes de los chats de proveedor.
export type WorkAgent = { sessionId: number; name: string; paths: string[]; running: boolean; closed: boolean; isolated: boolean };
export type WorkSession = { id: number; objective: string; branch: string; baseCommit: string | null; state: 'active' | 'review' | 'finished'; tests: string | null; evidence: string | null; reviewedHead: string | null; prUrl: string | null; checkout?: string | null; agents: WorkAgent[] };
export const workSessions = {
  openSession: (project: string, workId: number, engine: string) => invoke<Session>('work_open_session', { project, workId, engine }).then(session => ({ ...session, notice: null as string | null })),
  current: (project: string) => invoke<WorkSession | null>('work_current', { project }),
  listActive: (project: string) => invoke<WorkSession[]>('work_list_active', { project }),
  createIsolated: (project: string, objective: string, branch: string, checkout: string) =>
    invoke<WorkSession>('work_create_isolated', { project, objective, branch, checkout }),
  start: (project: string, objective: string, kind: string, description: string, includeExisting: boolean) => invoke<WorkSession>('work_start', { project, objective, kind, description, includeExisting }),
  assign: (project: string, session: number, paths: string[]) => invoke<void>('work_assign', { project, session, paths }),
  prepare: (project: string, tests: string, evidence: string) => invoke<void>('work_prepare', { project, tests, evidence }),
  resume: (project: string) => invoke<void>('work_resume', { project }),
};

// Lease atómico de escritor único por (host_id, checkout) (WS-02 P0).
export type WriterLease = {
  hostId: string;
  checkout: string;
  runId: number;
  sessionId: number | null;
  generation: number;
  uncertain: boolean;
  acquiredAt: number;
  updatedAt: number;
};
export const writerLeases = {
  list: (hostId: string | null = null) => invoke<WriterLease[]>('writer_lease_list', { hostId }),
  reconcile: (hostId: string, checkout: string, runId: number, generation: number, confirmedExited: boolean) =>
    invoke<boolean>('writer_lease_reconcile', { hostId, checkout, runId, generation, confirmedExited }),
};

// Engineering Mode (AE1: AE-01..10, AE-29..32).
export type EngineeringMode = 'exploration' | 'direct' | 'engineering';
export type RiskProfile = 'light' | 'standard' | 'critical';
export type ActorKind = 'user' | 'agent' | 'system';

export type WorkspaceEngineeringState = {
  project: string;
  workspaceKey: string;
  mode: EngineeringMode;
  riskProfile: RiskProfile;
  riskReason: string;
  updatedBy: string;
  updatedAt: number;
  persisted: boolean;
};

export type RiskClassification = {
  profile: RiskProfile;
  deterministic: boolean;
  uncertain: boolean;
  reasons: string[];
};

export type EngineeringContract = {
  id: number;
  project: string;
  title: string;
  activeRevisionId: number | null;
  createdAt: number;
  updatedAt: number;
};

export type EngineeringRevision = {
  id: number;
  contractId: number;
  parentRevisionId: number | null;
  revisionNo: number;
  status: 'draft' | 'proposed' | 'approved' | 'rejected' | 'superseded';
  intent: string;
  scopeIncluded: string;
  scopeExcluded: string;
  constraintsText: string;
  riskProfile: RiskProfile;
  sourceRef: string | null;
  sourceHash: string | null;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: number | null;
  approvalReason: string | null;
  createdAt: number;
};

export type EngineeringCriterion = {
  id: number;
  requirementId: number;
  critKey: string;
  description: string;
  kind: 'positive' | 'negative' | 'security' | 'persistence' | 'performance' | 'manual';
  required: boolean;
  verificationMethod: string;
};

export type EngineeringRequirement = {
  id: number;
  contractId: number;
  revisionId: number;
  reqKey: string;
  title: string;
  description: string;
  reqType: 'functional' | 'non_functional' | 'constraint';
  priority: 'P0' | 'P1' | 'P2';
  definitionStatus: 'draft' | 'approved' | 'deprecated';
  sourceAnchor: string | null;
  criteria: EngineeringCriterion[];
  createdAt: number;
};

export type EngineeringDecision = {
  id: number;
  contractId: number;
  revisionId: number | null;
  decisionKey: string;
  title: string;
  context: string;
  alternatives: string;
  decision: string;
  consequences: string;
  status: 'proposed' | 'accepted' | 'rejected' | 'superseded';
  supersededBy: number | null;
  decidedBy: string | null;
  decidedAt: number | null;
  createdAt: number;
};

export type EngineeringCounters = {
  totalRevisions: number;
  hasApprovedBaseline: boolean;
  totalRequirements: number;
  approvedRequirements: number;
  totalCriteria: number;
  requiredCriteria: number;
  acceptedDecisions: number;
  proposedDecisions: number;
};

export type EngineeringSnapshot = {
  workspace: WorkspaceEngineeringState;
  contract: EngineeringContract | null;
  activeRevision: EngineeringRevision | null;
  revisions: EngineeringRevision[];
  requirements: EngineeringRequirement[];
  decisions: EngineeringDecision[];
  counters: EngineeringCounters;
};

export type MarkdownImportResult = {
  revision: EngineeringRevision;
  importedRequirements: number;
  importedCriteria: number;
  importedDecisions: number;
  duplicateKeys: string[];
  untrustedWarnings: string[];
  unparsedLines: number;
};

export const engineering = {
  snapshot: (project: string, workspaceKey?: string | null) =>
    invoke<EngineeringSnapshot>('engineering_snapshot', { project, workspaceKey: workspaceKey ?? null }),
  setMode: (project: string, mode: EngineeringMode, workspaceKey?: string | null, actorKind: ActorKind = 'user', actorId?: string | null) =>
    invoke<WorkspaceEngineeringState>('engineering_set_mode', {
      project,
      workspaceKey: workspaceKey ?? null,
      mode,
      actorKind,
      actorId: actorId ?? null,
    }),
  classifyRisk: (changedPaths: string[], summary: string) =>
    invoke<RiskClassification>('engineering_classify_risk', { changedPaths, summary }),
  setRiskProfile: (project: string, profile: RiskProfile, reason: string, workspaceKey?: string | null, actorKind: ActorKind = 'user', actorId?: string | null) =>
    invoke<WorkspaceEngineeringState>('engineering_set_risk_profile', {
      project,
      workspaceKey: workspaceKey ?? null,
      profile,
      reason,
      actorKind,
      actorId: actorId ?? null,
    }),
  createRevision: (input: {
    project: string;
    contractTitle?: string;
    expectedActiveRevisionId?: number | null;
    status?: 'draft' | 'proposed';
    intent: string;
    scopeIncluded?: string;
    scopeExcluded?: string;
    constraintsText?: string;
    riskProfile?: RiskProfile;
    sourceRef?: string;
    sourceHash?: string;
    rawMarkdown?: string;
    actorKind?: ActorKind;
    actorId?: string;
    idempotencyKey?: string;
  }) => invoke<EngineeringRevision>('engineering_create_revision', { input }),
  upsertRequirement: (input: {
    project: string;
    revisionId: number;
    reqKey: string;
    title: string;
    description?: string;
    reqType?: 'functional' | 'non_functional' | 'constraint';
    priority?: 'P0' | 'P1' | 'P2';
    sourceAnchor?: string;
    actorKind?: ActorKind;
  }) => invoke<EngineeringRequirement>('engineering_upsert_requirement', { input }),
  upsertCriterion: (input: {
    project: string;
    requirementId: number;
    critKey: string;
    description: string;
    kind?: 'positive' | 'negative' | 'security' | 'persistence' | 'performance' | 'manual';
    required?: boolean;
    verificationMethod?: string;
    actorKind?: ActorKind;
  }) => invoke<EngineeringCriterion>('engineering_upsert_criterion', { input }),
  approveRevision: (
    project: string,
    revisionId: number,
    expectedActiveRevisionId: number | null,
    opts?: { actorKind?: ActorKind; actorId?: string; reason?: string; idempotencyKey?: string },
  ) =>
    invoke<EngineeringRevision>('engineering_approve_revision', {
      project,
      revisionId,
      expectedActiveRevisionId,
      actorKind: opts?.actorKind ?? 'user',
      actorId: opts?.actorId ?? null,
      reason: opts?.reason ?? null,
      idempotencyKey: opts?.idempotencyKey ?? null,
    }),
  saveDecision: (input: {
    project: string;
    revisionId?: number | null;
    decisionKey: string;
    title: string;
    context?: string;
    alternatives?: string;
    decision?: string;
    consequences?: string;
    actorKind?: ActorKind;
    actorId?: string;
  }) => invoke<EngineeringDecision>('engineering_save_decision', { input }),
  resolveDecision: (
    project: string,
    decisionId: number,
    status: 'accepted' | 'rejected' | 'superseded',
    opts?: { supersededBy?: number | null; actorKind?: ActorKind; actorId?: string },
  ) =>
    invoke<EngineeringDecision>('engineering_resolve_decision', {
      project,
      decisionId,
      status,
      supersededBy: opts?.supersededBy ?? null,
      actorKind: opts?.actorKind ?? 'user',
      actorId: opts?.actorId ?? null,
    }),
  importMarkdown: (
    project: string,
    sourceRef: string,
    markdown: string,
    opts?: { expectedActiveRevisionId?: number | null; actorKind?: ActorKind; actorId?: string },
  ) =>
    invoke<MarkdownImportResult>('engineering_import_markdown', {
      project,
      sourceRef,
      markdown,
      expectedActiveRevisionId: opts?.expectedActiveRevisionId ?? null,
      actorKind: opts?.actorKind ?? 'user',
      actorId: opts?.actorId ?? null,
    }),
  exportMarkdown: (project: string, revisionId: number) =>
    invoke<string>('engineering_export_markdown', { project, revisionId }),
  promoteInbox: (project: string, inboxId: number, workspaceKey?: string | null, actorKind: ActorKind = 'user', actorId?: string | null) =>
    invoke<EngineeringRevision>('engineering_promote_inbox', {
      project,
      inboxId,
      workspaceKey: workspaceKey ?? null,
      actorKind,
      actorId: actorId ?? null,
    }),
  scanBrownfield: (project: string) =>
    invoke<{
      project: string;
      observedFacts: string[];
      detectedDocs: string[];
      detectedTestDirs: string[];
      detectedCiFiles: string[];
      unknownHistoricalDecisions: string[];
    }>('engineering_scan_brownfield', { project }),
  linkTask: (project: string, requirementId: number, taskId: number, criterionId?: number | null) =>
    invoke<{ id: number; project: string; requirementId: number; criterionId: number | null; taskId: number; createdAt: number }>(
      'engineering_link_task',
      { project, requirementId, criterionId: criterionId ?? null, taskId },
    ),
  createEnvelope: (input: {
    project: string;
    workspaceKey?: string | null;
    revisionId: number;
    taskId?: number | null;
    role: 'pm' | 'researcher' | 'architect' | 'implementer' | 'reviewer' | 'qa';
    readOnly?: boolean;
    checkoutPath: string;
    baseSha?: string;
    riskProfile?: RiskProfile;
    userInstruction: string;
    allowedPaths?: string[];
    automationRootId?: string;
    allowUnapprovedSpike?: boolean;
    idempotencyKey?: string;
    actorKind?: ActorKind;
    actorId?: string;
  }) => invoke<Record<string, unknown>>('engineering_create_envelope', { input }),
  updateEnvelopeStatus: (project: string, envelopeId: number, status: 'prepared' | 'dispatched' | 'completed' | 'blocked' | 'cancelled') =>
    invoke<Record<string, unknown>>('engineering_update_envelope_status', { project, envelopeId, status }),
  getAutonomyPolicy: (project: string, workspaceKey?: string | null) =>
    invoke<{
      project: string;
      workspaceKey: string;
      allowOrdinaryChanges: boolean;
      allowTests: boolean;
      requireApprovalForCritical: boolean;
      requireApprovalForScope: boolean;
      requireApprovalForDelivery: boolean;
      maxBudgetCents: number | null;
      paused: boolean;
      revokedAt: number | null;
    }>('engineering_get_autonomy_policy', { project, workspaceKey: workspaceKey ?? null }),
  saveAutonomyPolicy: (input: {
    project: string;
    workspaceKey?: string | null;
    allowOrdinaryChanges: boolean;
    allowTests: boolean;
    requireApprovalForCritical: boolean;
    requireApprovalForScope: boolean;
    requireApprovalForDelivery: boolean;
    maxBudgetCents?: number | null;
    paused: boolean;
    revoke?: boolean;
    actorKind?: ActorKind;
    actorId?: string;
  }) => invoke<Record<string, unknown>>('engineering_save_autonomy_policy', { input }),
  evaluateAutonomy: (
    project: string,
    actionKind: string,
    riskProfile: RiskProfile,
    opts?: { workspaceKey?: string | null; projectedBudgetCents?: number | null },
  ) =>
    invoke<{ allowed: boolean; requiresHumanDecision: boolean; reason: string }>('engineering_evaluate_autonomy', {
      project,
      workspaceKey: opts?.workspaceKey ?? null,
      actionKind,
      riskProfile,
      projectedBudgetCents: opts?.projectedBudgetCents ?? null,
    }),
  analyzeImpact: (project: string, requirementId: number) =>
    invoke<{
      requirementId: number;
      reqKey: string;
      confirmedTaskIds: number[];
      confirmedCriterionKeys: string[];
      confirmedEnvelopeIds: number[];
      uncertainNotes: string[];
    }>('engineering_analyze_impact', { project, requirementId }),
  detectDrift: (project: string, revisionId: number) =>
    invoke<{
      revisionId: number;
      orphanTaskIds: number[];
      unassignedRequirementKeys: string[];
      uncoveredCriterionKeys: string[];
    }>('engineering_detect_drift', { project, revisionId }),
  contextPack: (project: string, taskId: number, workspaceKey?: string | null) =>
    invoke<{
      project: string;
      taskId: number;
      revisionId: number | null;
      intent: string;
      linkedRequirements: string[];
      linkedCriteria: string[];
      activeDecisions: string[];
      autonomy: Record<string, unknown>;
    }>('engineering_context_pack', { project, taskId, workspaceKey: workspaceKey ?? null }),
  upsertTestCase: (input: {
    project: string;
    criterionId: number;
    caseKey: string;
    title: string;
    method?: 'unit' | 'contract_fixture' | 'integration' | 'e2e' | 'manual_native' | 'security' | 'performance' | 'real_provider';
    variant?: string;
    requiredForGate?: boolean;
    commandHint?: string;
  }) => invoke<Record<string, unknown>>('engineering_upsert_test_case', { input }),
  recordEvidence: (input: {
    project: string;
    revisionId: number;
    criterionId: number;
    caseId?: number | null;
    outcome: 'passed' | 'failed' | 'partial' | 'blocked' | 'not_run' | 'stale' | 'not_applicable_justified';
    method?: string;
    baseSha: string;
    dirtyTreeHash?: string | null;
    worktreeState?: 'clean' | 'dirty';
    environment?: string;
    commandRun?: string;
    summary?: string;
    blobRef?: string | null;
    justification?: string | null;
    actorKind?: ActorKind;
    actorId?: string;
  }) => invoke<Record<string, unknown>>('engineering_record_evidence', { input }),
  approveEvidenceEquivalence: (
    project: string,
    evidenceId: number,
    targetSha: string,
    reason: string,
    opts?: { actorKind?: ActorKind; actorId?: string },
  ) =>
    invoke<void>('engineering_approve_evidence_equivalence', {
      project,
      evidenceId,
      targetSha,
      reason,
      actorKind: opts?.actorKind ?? 'user',
      actorId: opts?.actorId ?? null,
    }),
  evaluateGate: (project: string, revisionId: number, candidateSha: string, worktreeState: 'clean' | 'dirty' = 'clean') =>
    invoke<{
      project: string;
      revisionId: number;
      candidateSha: string;
      worktreeState: string;
      gateStatus: 'ready' | 'blocked' | 'preliminary_dirty' | string;
      deliverable: boolean;
      counters: {
        totalCriteria: number;
        requiredCriteria: number;
        passed: number;
        failed: number;
        partial: number;
        blocked: number;
        stale: number;
        notRun: number;
        notApplicableJustified: number;
      };
      criteria: Array<{
        criterionId: number;
        critKey: string;
        required: boolean;
        effectiveStatus: string;
        latestEvidenceId: number | null;
        reason: string;
      }>;
      blockingReasons: string[];
    }>('engineering_evaluate_gate', { project, revisionId, candidateSha, worktreeState }),
  acceptCandidate: (
    project: string,
    revisionId: number,
    candidateSha: string,
    partialScope: boolean,
    scopeNote: string,
    residualRisks: string,
    opts?: { actorKind?: ActorKind; actorId?: string },
  ) =>
    invoke<{
      id: number;
      project: string;
      revisionId: number;
      candidateSha: string;
      gateStatus: string;
      partialScope: boolean;
      scopeNote: string;
      residualRisks: string;
      acceptedBy: string;
      mergeAuthorized: boolean;
      publishAuthorized: boolean;
      deployAuthorized: boolean;
      createdAt: number;
    }>('engineering_accept_candidate', {
      project,
      revisionId,
      candidateSha,
      partialScope,
      scopeNote,
      residualRisks,
      actorKind: opts?.actorKind ?? 'user',
      actorId: opts?.actorId ?? null,
    }),
  deliveryReadiness: (project: string, candidateSha: string, worktreeState: 'clean' | 'dirty' = 'clean') =>
    invoke<{
      project: string;
      candidateSha: string;
      worktreeState: string;
      engineeringActive: boolean;
      gate: Record<string, unknown> | null;
      crossReviewStatus: string | null;
      readyForTechnicalAcceptance: boolean;
      mergeAuthorized: boolean;
      publishAuthorized: boolean;
      deployAuthorized: boolean;
      blockingReasons: string[];
    }>('engineering_delivery_readiness', { project, candidateSha, worktreeState }),
};

// ── H2 / ADR-T03 · Paridad total con `src-tauri/src/lib.rs` + contratos H3 Jev (solo lectura) ──

export type JevDecisionRecord = {
  decisionId: string;
  runId: number | null;
  project: string;
  decisionKind: string;
  tier: string;
  mode: string;
  choiceJson: string;
  alternatives: string;
  reason: string;
  evidenceJson: string;
  costTokens: number;
  costMs: number;
  createdAt: number;
};

export type ContextManifestRecord = {
  manifestId: string;
  runId: number | null;
  project: string;
  adapter: string;
  delivery: string;
  segmentsJson: string;
  nativeJson: string;
  excludedJson: string;
  hashTotal: string;
  tokensTotal: number;
  createdAt: number;
};

export const jevDecisionsList = (project: string, limit?: number) =>
  invoke<JevDecisionRecord[]>('jev_decisions_list', { project, limit: limit ?? null });

export const contextManifestsList = (project: string, limit?: number) =>
  invoke<ContextManifestRecord[]>('context_manifests_list', { project, limit: limit ?? null });

export const setAppIcon = (dark: boolean) => invoke<void>('set_app_icon', { dark });

/** `version` es null si no hay una más nueva que `current` (o si aún no se ha comprobado). */
export type UpdateStatus = { current: string; channel: string; version: string | null; notes: string | null; downloaded: boolean };
export const updateStatus = () => invoke<UpdateStatus>('update_status');
export const updateCheck = (selected?: string | null) => invoke<UpdateStatus>('update_check', { selected: selected ?? null });
export const updateDownload = () => invoke<UpdateStatus>('update_download');
export const updateBlockers = () => invoke<string[]>('update_blockers');
export const updateInstall = (confirmed: boolean) => invoke<void>('update_install', { confirmed });

export const projectClone = (address: string, requestId?: string) => invoke<OpenedProject>('project_clone', { address, requestId });
export const projectCloneCancel = (requestId?: string) => invoke<void>('project_clone_cancel', { requestId });
export const projectOpenFolder = (path: string) => invoke<OpenedProject>('project_open_folder', { path });
export const githubRepos = () => invoke<GithubRepo[]>('github_repos');
export const projectRemotes = () => invoke<ProjectRemote[]>('project_remotes');
export const browseFolders = (path: string) => invoke<BrowseFolder[]>('browse_folders', { path });
export const projectsIn = (path: string) => invoke<ProjectCandidate[]>('projects_in', { path });

/** Barra «Proyecto» y bienvenida (#405): repositorios de GitHub, clonado y carpetas. */
export const proyectos = {
  githubRepos,
  projectRemotes,
  browseFolders,
  projectsIn,
  openFolder: projectOpenFolder,
  clone: projectClone,
  cloneCancel: projectCloneCancel,
};

/** Instalar y conectar agentes (y GitHub CLI) desde la aplicación (#405). */
export const agentConnect = {
  start: (id: string) => invoke<AgentConnectStep>('agent_connect', { id }),
  status: () => invoke<AgentConnectStep[]>('agent_connect_status'),
  cancel: (id: string) => invoke<void>('agent_connect_cancel', { id }),
};

export const quotaWaitSchedule = (
  project: string,
  scope: string,
  provider: string,
  reason: Record<string, unknown>,
  attempt?: number | null,
  maxAttempts?: number | null,
) => invoke<Record<string, unknown>>('quota_wait_schedule', { project, scope, provider, reason, attempt: attempt ?? null, maxAttempts: maxAttempts ?? null });
export const quotaWaitComplete = (id: number, status: string) => invoke<Record<string, unknown>>('quota_wait_complete', { id, status });
export const automationReserve = (req: Record<string, unknown>) => invoke<Record<string, unknown>>('automation_reserve', { req });

export const editorUnsaved = (count: number) => invoke<void>('editor_unsaved', { count });
export const closeConfirmed = () => invoke<void>('close_confirmed');


// ═══ H3 · Admisión, supervisión, presupuestos, sbx fail-closed y relevos ante cuota ═══
export type EncargoEvent = {
  id: number;
  encargoId: number;
  project: string;
  stage: 'intencion' | 'encargo' | 'admision' | 'ejecucion' | 'relevo' | 'evidencias' | 'entrega';
  status: string;
  detail: string;
  actor: string;
  createdAt: number;
};

export type BudgetStatus = {
  project: string;
  encargoId: number | null;
  spentCents: number;
  estimatedCents: number;
  maxBudgetCents: number | null;
  tokensIn: number;
  tokensCached: number;
  tokensOut: number;
  interventionThresholdPct: number;
  interventionRequired: boolean;
  budgetExceeded: boolean;
};

export type AdmissionRequest = {
  encargoId: number;
  project: string;
  role: string;
  readOnly: boolean;
  checkoutPath: string;
  riskProfile: 'light' | 'standard' | 'critical';
  isolationMode: 'worktree' | 'shared_readonly' | 'sandbox';
  requestedPermissionCeiling: 'readonly' | 'ask' | 'auto' | 'full';
  allowedPermissionCeiling: 'readonly' | 'ask' | 'auto' | 'full';
  estimatedCents: number;
  maxBudgetCents: number | null;
  approvalGranted: boolean;
  killSwitchActive: boolean;
};

export type AdmissionDecision = {
  admitted: boolean;
  status: string;
  reason: string;
  interventionRequired: boolean;
  sandboxBlocked: boolean;
  budget: BudgetStatus;
};

export type QuotaRelayPlan = {
  canAutoRelay: boolean;
  action: 'relay_verified_checkpoint' | 'escalate_pulso' | 'wait_quota';
  fromProvider: string;
  toProvider: string | null;
  reason: string;
  preservesPermissionCeiling: boolean;
};

export type RuntimeSupervisionSnapshot = {
  project: string;
  jevAutonomyMode: string;
  sandbox: SandboxDiagnostics;
  budget: BudgetStatus;
  recentEvents: EncargoEvent[];
  activeEnvelopes: number;
  blockedEnvelopes: number;
};

export const h3Admission = {
  admitEncargo: (req: AdmissionRequest | Pick<AdmissionRequest, 'project' | 'encargoId'>) =>
    invoke<AdmissionDecision>('h3_admit_encargo', 'role' in req ? { req } : { retry: req }),
  encargoEvents: (project: string, encargoId?: number | null, limit?: number | null) =>
    invoke<EncargoEvent[]>('h3_encargo_events', {
      project,
      encargoId: encargoId ?? null,
      limit: limit ?? null,
    }),
  budgetStatus: (project: string, encargoId?: number | null) =>
    invoke<BudgetStatus>('h3_budget_status', { project, encargoId: encargoId ?? null }),
  planQuotaRelay: (
    fromProvider: string,
    candidateProviders: string[],
    hasUncertainExternalEffects: boolean,
    verifiedCheckpointSha?: string | null,
  ) =>
    invoke<QuotaRelayPlan>('h3_plan_quota_relay', {
      fromProvider,
      candidateProviders,
      hasUncertainExternalEffects,
      verifiedCheckpointSha: verifiedCheckpointSha ?? null,
    }),
  supervisionSnapshot: (project: string) =>
    invoke<RuntimeSupervisionSnapshot>('h3_runtime_supervision_snapshot', { project }),
};


// ═══ H3 / OA-H3 · Comandos de control de Jev (jev::mando, T-1) ═══
export type JevOrchestrationState = {
  modo: 'off' | 'sombra' | 'on';
  t1: boolean;
  t1_congelado: boolean;
  exploracion_autorizada: boolean;
};

export type JevPinRecord = {
  pin_id: string;
  scope_kind: 'global' | 'project' | 'objective' | 'encargo';
  scope_key: string;
  target_kind: string;
  value: Record<string, unknown>;
  reason: string;
};

export type JevOlvido =
  | { alcance: 'proyecto'; project: string }
  | { alcance: 'celda'; project: string; receta: string; rol: string }
  | { alcance: 'todo' };

export const jevMando = {
  estado: (project: string) => invoke<JevOrchestrationState>('jev_orquestacion_estado', { project }),
  fijarModo: (project: string, modo: 'off' | 'sombra' | 'on') =>
    invoke<void>('jev_orquestacion_fijar', { project, modo }),
  listarFijaciones: (project: string) => invoke<JevPinRecord[]>('jev_fijaciones_listar', { project }),
  crearFijacion: (project: string, fijacion: JevPinRecord) =>
    invoke<string>('jev_fijacion_crear', { project, fijacion }),
  levantarFijacion: (pinId: string) => invoke<boolean>('jev_fijacion_levantar', { pinId }),
  exportarAprendizaje: (project?: string | null) =>
    invoke<Record<string, unknown>>('jev_aprendizaje_exportar', { project: project ?? null }),
  olvidarAprendizaje: (olvido: JevOlvido) => invoke<number>('jev_aprendizaje_olvidar', { olvido }),
  congelarAprendizaje: (project: string, congelar: boolean) =>
    invoke<void>('jev_aprendizaje_congelar', { project, congelar }),
  previsualizarPlan: (project: string, objetivo: string, tipo?: string | null) =>
    invoke<Record<string, unknown>>('jev_plan_previsualizar', { project, objetivo, tipo: tipo ?? null }),
};

// ═══ H4 · Integraciones: estado, recorrido del Encargo y aprobación del usuario ═══
export type IntegrationView = {
  id: string;
  health: { state: 'ready' | 'not_configured' | 'unavailable'; detail: string };
  operations: { id: string; effect: 'read' | 'mutation'; needsApproval: boolean }[];
  jevGate: string | null;
  jevEnabled: boolean;
};
export type IntegrationStep = {
  step: string;
  operation: string | null;
  actionId: number | null;
  status: 'pending' | 'completed' | AutomationAction['status'];
  headSha: string | null;
  observed: string | null;
  needsApproval: boolean;
  enabled: boolean;
};
export type IntegrationActionView = {
  id: number;
  rootId: string;
  encargoId: number | null;
  operation: string | null;
  kind: string;
  provider: string;
  targetKey: string;
  headSha: string | null;
  intentJson: string;
  status: AutomationAction['status'];
  observed: string | null;
  needsApproval: boolean;
  createdAt: number;
  updatedAt: number;
};
export type KillSwitchStopResult = {
  id: string;
  report: { stopped: number; uncertain: number } | null;
  error: string | null;
};
export type HaltReport = {
  halted: boolean;
  automationsPaused: boolean;
  /** Turnos que estaban en marcha; `error` si el proveedor no confirmó la parada. */
  runs: { run: number; sessionId: number | null; project: string; error: string | null }[];
  results: KillSwitchStopResult[];
};
export type KillSwitchReport = {
  paused: boolean;
  results: KillSwitchStopResult[];
};
export type EncargoListItem = {
  id: number;
  taskId: number | null;
  role: string;
  recipe: string;
  status: string;
  admissionStatus: string;
  admissionReason: string;
  riskProfile: string;
  isolationMode: string;
  userInstruction: string;
  baseSha: string | null;
  createdAt: number;
};
export const integrations = {
  status: (project: string) => invoke<IntegrationView[]>('integrations_status', { project }),
  setJev: (project: string, id: string, enabled: boolean) => invoke<void>('integrations_set_jev', { project, id, enabled }),
  actions: (project: string, limit?: number) => invoke<IntegrationActionView[]>('integrations_actions', { project, limit }),
  journey: (project: string, encargoId: number) => invoke<IntegrationStep[]>('integrations_journey', { project, encargoId }),
  review: (project: string, actionId: number) =>
    invoke<{ id: string; message: string; code: string }>('integrations_review', { project, actionId }),
  approve: (project: string, actionId: number, proof: { id: string; typed: string }) =>
    invoke<AutomationAction>('integrations_approve', { project, actionId, proof }),
  resume: (project: string, actionId: number) => invoke<AutomationAction>('integrations_resume', { project, actionId }),
  cancel: (project: string, encargoId: number) => invoke<void>('integrations_cancel', { project, encargoId }),
  killSwitch: (paused: boolean) => invoke<KillSwitchReport>('automation_kill_switch', { paused }),
  encargos: (project: string, limit?: number) => invoke<EncargoListItem[]>('h3_encargos_list', { project, limit }),
};

/** RF-28: copias del perfil. `label`: `manual`, `pre-restore` o `pre-vN` (antes de una migración). */
export type DataBackup = { file: string; label: string; size: number | null; modified: number | null };
export type RestoreStatus = { pending: boolean; schemaVersion: number | null; error: string | null; rawBackups: DataBackup[] };
export const dataBackups = {
  list: () => invoke<DataBackup[]>('data_backups_list'),
  create: () => invoke<DataBackup[]>('data_backup_create'),
  exportTo: (file: string, dest: string) => invoke<void>('data_backup_export', { file, dest }),
  delete: (file: string) => invoke<void>('data_backup_delete', { file }),
  /** Comprueba ahora, en el disco, si sin `file` no quedaría ninguna copia restaurable. */
  isLastRecoverable: (file: string) => invoke<boolean>('data_backup_is_last_recoverable', { file }),
  /** Restaura una copia propia (`file`) o importa un archivo (`path`) en el próximo arranque. */
  schedule: (src: { file: string } | { path: string }) =>
    invoke<RestoreStatus>('data_restore_schedule', { file: 'file' in src ? src.file : null, path: 'path' in src ? src.path : null }),
  cancel: () => invoke<RestoreStatus>('data_restore_cancel'),
  status: () => invoke<RestoreStatus>('data_restore_status'),
};
