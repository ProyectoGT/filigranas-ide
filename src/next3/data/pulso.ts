// Pulso global compacto: proyección pura sobre las fuentes canónicas existentes.
// No crea un store de tareas ni polling; clasifica solicitudes (permiso, aprobación,
// error, incierto, pausa, decisión, propuesta) y actividad real en ejecución de todos
// los proyectos, conservando el propietario exacto para navegar sin cruzar contextos.

export type PulsoRequestKind =
  | 'permission'
  | 'uncertain'
  | 'error'
  | 'approval'
  | 'paused'
  | 'decision'
  | 'proposal';

export type PulsoTone = 'warn' | 'bad' | 'paused' | 'proposal' | 'running' | 'idle';

export type PulsoProjectInput = {
  id: string;
  name: string;
};

export type PulsoSessionInput = {
  id: string;
  projectId: string;
  title: string;
  agent: string;
  state: 'idle' | 'running' | 'waiting' | 'error' | 'done';
  parentId?: string;
  pending?: string | null;
};

export type PulsoCoreSessionInput = {
  id: number | string;
  project: string;
  engine: string;
  role?: string;
  name?: string | null;
  title?: string | null;
  paused?: string | null;
  status?: 'trabajando' | 'esperando' | 'terminada' | 'en_espera' | null;
};

export type PulsoRecentSessionInput = {
  project: string;
  sessionId: number | null;
  isPm: boolean;
  name: string;
  engine: string;
  closed: boolean;
  paused?: boolean;
  running?: boolean;
  lastOutcome?: string | null;
  lastActiveMs?: number;
};

export type PulsoPermissionInput = {
  requestId: string;
  toolName: string;
  summary: string;
};

export type PulsoAttentionInput = {
  id: string;
  sessionId: string;
  projectId: string;
  kind: 'permission' | 'error' | 'decision' | 'proposal' | string;
  title: string;
  detail: string;
  requestId?: string;
  hasCustomOpen?: boolean;
};

export type PulsoInput = {
  projects: PulsoProjectInput[];
  activeProject: string;
  sessions: PulsoSessionInput[];
  attention: PulsoAttentionInput[];
  coreSessions?: PulsoCoreSessionInput[];
  recentSessions?: PulsoRecentSessionInput[];
  permissionsBySession?: Record<string, PulsoPermissionInput[] | undefined>;
  sendErrBySession?: Record<string, boolean | undefined>;
  streamingBySession?: Record<string, boolean | undefined>;
  halted?: boolean;
  automationsPaused?: boolean;
};

export type PulsoRequestItem = {
  key: string;
  kind: PulsoRequestKind;
  kindLabel: string;
  tone: Exclude<PulsoTone, 'running' | 'idle'>;
  projectId: string;
  projectName: string;
  inactiveProject: boolean;
  sessionId: string | null;
  attentionId: string | null;
  title: string;
  detail: string;
};

export type PulsoActivityItem = {
  key: string;
  projectId: string;
  projectName: string;
  inactiveProject: boolean;
  sessionId: string;
  title: string;
  agent: string;
};

export type PulsoThread = PulsoActivityItem & { running: boolean; paused: boolean };

export type PulsoProjection = {
  threads: PulsoThread[];
  requests: PulsoRequestItem[];
  activity: PulsoActivityItem[];
  pendingCount: number;
  runningCount: number;
  activeProjectCount: number;
  halted: boolean;
  automationsPaused: boolean;
};

const REQUEST_PRIORITY: Record<PulsoRequestKind, number> = {
  permission: 0,
  uncertain: 1,
  error: 2,
  approval: 3,
  paused: 4,
  decision: 5,
  proposal: 6,
};

const KIND_META: Record<PulsoRequestKind, { label: string; tone: Exclude<PulsoTone, 'running' | 'idle'> }> = {
  permission: { label: 'Permiso', tone: 'warn' },
  uncertain: { label: 'Incierto', tone: 'bad' },
  error: { label: 'Error', tone: 'bad' },
  approval: { label: 'Aprobación', tone: 'warn' },
  paused: { label: 'Pausada', tone: 'paused' },
  decision: { label: 'Decisión', tone: 'warn' },
  proposal: { label: 'Propuesta', tone: 'proposal' },
};

function isFailedOutcome(outcome: string | null | undefined): boolean {
  return outcome === 'failed' || outcome === 'error' || outcome === 'quota' || outcome === 'interrupted';
}

function projectNameOf(projects: Map<string, string>, id: string): string {
  if (!id) return 'Sin proyecto';
  const known = projects.get(id);
  if (known) return known;
  return id.split(/[\\/]/).filter(Boolean).pop() || id;
}

function sessionTitleOf(s: { title?: string | null; name?: string | null; id: number | string }): string {
  const t = (s.title || s.name || '').trim();
  return t || `Sesión #${s.id}`;
}

function classifyAttention(item: PulsoAttentionInput): PulsoRequestKind {
  if (item.kind === 'permission') return 'permission';
  if (item.kind === 'error') return 'error';
  if (item.kind === 'proposal') return 'proposal';
  if (item.id.startsWith('h4-')) {
    return /^Reconcilia\b/i.test(item.title) ? 'uncertain' : 'approval';
  }
  return 'decision';
}

export function projectPulso(input: PulsoInput): PulsoProjection {
  const projects = new Map(input.projects.map(p => [p.id, p.name]));
  const activeProject = input.activeProject ?? '';
  const halted = input.halted === true;
  const automationsPaused = input.automationsPaused === true;

  const requests: PulsoRequestItem[] = [];
  const seenRequestKeys = new Set<string>();
  const blockedSessions = new Set<string>();

  const coreById = new Map<string, PulsoCoreSessionInput>();
  for (const cs of input.coreSessions ?? []) {
    coreById.set(String(cs.id), cs);
  }
  const worldById = new Map<string, PulsoSessionInput>();
  for (const s of input.sessions) {
    worldById.set(s.id, s);
  }
  const recentById = new Map<string, PulsoRecentSessionInput>();
  for (const r of input.recentSessions ?? []) {
    if (r.isPm || r.sessionId === null) continue;
    recentById.set(String(r.sessionId), r);
  }

  const pushRequest = (req: Omit<PulsoRequestItem, 'kindLabel' | 'tone' | 'projectName' | 'inactiveProject'>) => {
    if (seenRequestKeys.has(req.key)) return;
    seenRequestKeys.add(req.key);
    const meta = KIND_META[req.kind];
    if (req.sessionId && (req.kind === 'permission' || req.kind === 'error' || req.kind === 'paused')) {
      blockedSessions.add(req.sessionId);
    }
    requests.push({
      ...req,
      kindLabel: meta.label,
      tone: meta.tone,
      projectName: projectNameOf(projects, req.projectId),
      inactiveProject: !!req.projectId && req.projectId !== activeProject,
    });
  };

  // 1. Avisos canónicos ya agregados por el store (permisos activos/inactivos, errores activos, H4, decisiones, propuestas).
  for (const item of input.attention) {
    const kind = classifyAttention(item);
    const sid = item.sessionId || null;
    const key = kind === 'permission'
      ? (sid && item.requestId ? `perm:${sid}:${item.requestId}` : item.id)
      : sid
        ? `${kind}:${sid}`
        : `attn:${item.id}`;
    pushRequest({
      key,
      kind,
      projectId: item.projectId,
      sessionId: sid,
      attentionId: item.id,
      title: item.title,
      detail: item.detail,
    });
  }

  // 2. Permisos globales pendientes directamente del store del núcleo (incluidos proyectos inactivos).
  for (const [sid, list] of Object.entries(input.permissionsBySession ?? {})) {
    if (!list?.length) continue;
    const cs = coreById.get(sid);
    const ws = worldById.get(sid);
    const rs = recentById.get(sid);
    const projectId = cs?.project ?? ws?.projectId ?? rs?.project ?? '';
    if (!projectId) continue;
    const titleBase = cs ? sessionTitleOf(cs) : ws ? ws.title : rs ? (rs.name || `Sesión #${sid}`) : `Sesión #${sid}`;
    for (const perm of list) {
      const key = `perm:${sid}:${perm.requestId}`;
      pushRequest({
        key,
        kind: 'permission',
        projectId,
        sessionId: sid,
        attentionId: null,
        title: `Autorizar ${perm.toolName}`,
        detail: perm.summary ? `${titleBase} · ${perm.summary}` : titleBase,
      });
    }
  }

  // 3. Errores de envío y pausas en sesiones cargadas del núcleo (activas e inactivas).
  for (const [sid, cs] of coreById) {
    if (input.sendErrBySession?.[sid]) {
      pushRequest({
        key: `error:${sid}`,
        kind: 'error',
        projectId: cs.project,
        sessionId: sid,
        attentionId: null,
        title: sessionTitleOf(cs),
        detail: 'El último envío falló',
      });
    }
    const pauseReason = (cs.paused ?? '').trim();
    if (pauseReason) {
      pushRequest({
        key: `paused:${sid}`,
        kind: 'paused',
        projectId: cs.project,
        sessionId: sid,
        attentionId: null,
        title: sessionTitleOf(cs),
        detail: pauseReason,
      });
    }
  }

  // 4. Sesiones en espera/pausa del mundo local que no tienen permiso ni decisión registrada.
  for (const s of input.sessions) {
    if (s.state === 'waiting' && !s.parentId && !blockedSessions.has(s.id)) {
      const pending = (s.pending ?? '').trim();
      const isPerm = /permiso|autoriz/i.test(pending);
      pushRequest({
        key: `${isPerm ? 'permission' : 'paused'}:${s.id}`,
        kind: isPerm ? 'permission' : 'paused',
        projectId: s.projectId,
        sessionId: s.id,
        attentionId: null,
        title: s.title,
        detail: pending || 'En pausa',
      });
    }
  }

  // 5. Sesiones recientes globales (cubre proyectos inactivos no cargados todavía en `coreSessions`).
  for (const [sid, r] of recentById) {
    if (coreById.has(sid) || worldById.has(sid)) continue;
    if (r.paused && !seenRequestKeys.has(`paused:${sid}`)) {
      pushRequest({
        key: `paused:${sid}`,
        kind: 'paused',
        projectId: r.project,
        sessionId: sid,
        attentionId: null,
        title: r.name || `Sesión #${sid}`,
        detail: 'Sesión en pausa',
      });
    } else if (isFailedOutcome(r.lastOutcome) && !seenRequestKeys.has(`error:${sid}`)) {
      pushRequest({
        key: `error:${sid}`,
        kind: 'error',
        projectId: r.project,
        sessionId: sid,
        attentionId: null,
        title: r.name || `Sesión #${sid}`,
        detail: 'La última ejecución falló',
      });
    }
  }

  // Orden determinista por urgencia semántica; dentro de igual prioridad, el proyecto inactivo primero.
  requests.sort((a, b) => {
    const p = REQUEST_PRIORITY[a.kind] - REQUEST_PRIORITY[b.kind];
    if (p !== 0) return p;
    if (a.inactiveProject !== b.inactiveProject) return a.inactiveProject ? -1 : 1;
    return a.key.localeCompare(b.key);
  });

  // 6. Actividad real en ejecución (nunca confunde pausa, permiso o error con ejecución).
  const activity: PulsoActivityItem[] = [];
  const seenActivity = new Set<string>();

  const pushActivity = (sid: string, projectId: string, title: string, agent: string) => {
    if (!projectId || seenActivity.has(sid) || blockedSessions.has(sid)) return;
    seenActivity.add(sid);
    activity.push({
      key: `run:${sid}`,
      projectId,
      projectName: projectNameOf(projects, projectId),
      inactiveProject: projectId !== activeProject,
      sessionId: sid,
      title,
      agent,
    });
  };

  for (const [sid, cs] of coreById) {
    if (input.streamingBySession?.[sid] || cs.status === 'trabajando') {
      pushActivity(sid, cs.project, sessionTitleOf(cs), cs.engine);
    }
  }

  for (const s of input.sessions) {
    if (s.state === 'running') {
      pushActivity(s.id, s.projectId, s.title, s.agent);
    }
  }

  for (const [sid, r] of recentById) {
    if (coreById.has(sid) || worldById.has(sid)) continue;
    if (r.running && !r.paused && !r.closed && !isFailedOutcome(r.lastOutcome)) {
      pushActivity(sid, r.project, r.name || `Sesión #${sid}`, r.engine);
    }
  }

  activity.sort((a, b) => {
    if (a.inactiveProject !== b.inactiveProject) return a.inactiveProject ? -1 : 1;
    return a.key.localeCompare(b.key);
  });

  const projectThread = (sessionId: string, projectId: string, title: string, agent: string, paused: boolean): PulsoThread => ({
    key: sessionId,
    sessionId,
    projectId,
    projectName: projectNameOf(projects, projectId),
    inactiveProject: projectId !== activeProject,
    title,
    agent,
    paused,
    running: seenActivity.has(sessionId),
  });
  const threads = new Map<string, PulsoThread>();
  for (const [sid, r] of recentById) {
    if (!r.closed) threads.set(sid, projectThread(sid, r.project, r.name || `Sesión #${sid}`, r.engine, !!r.paused));
  }
  for (const s of input.sessions) {
    threads.set(s.id, projectThread(s.id, s.projectId, s.title, s.agent, !s.pending && s.state === 'waiting'));
  }
  for (const [sid, cs] of coreById) {
    threads.set(sid, projectThread(sid, cs.project, sessionTitleOf(cs), cs.role ?? cs.engine, !!cs.paused));
  }

  const activeProjectCount = new Set(activity.map(x => x.projectId)).size;

  return {
    threads: [...threads.values()],
    requests,
    activity,
    pendingCount: requests.length,
    runningCount: activity.length,
    activeProjectCount,
    halted,
    automationsPaused,
  };
}
