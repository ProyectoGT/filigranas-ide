// Proyección pura y unificada de Hilos + Flow (RF-09, FE-05/06/07).
// Fuente única de dominio para árbol (sesiones raíz -> hijos -> nietos + delegaciones + artifacts)
// y grafo/carriles (Flujo), con aislamiento estricto por proyecto (A -> B -> A) y sin marcadores demo en modo real.
import type { World } from './backend';
import type { Agent, Session, Task } from '../types';

export type ArtifactItem = World['artifacts'][number];

export interface HilosFlowInput {
  projectId: string;
  activeSessionId?: string | null;
  sessions: readonly Session[];
  tasks: readonly Task[];
  artifacts: readonly ArtifactItem[];
  agents: readonly Agent[];
  real: boolean;
  dev: boolean;
  sync?: World['sync'];
}

export type HiloRoleLabel = 'Raíz' | 'Hilo' | 'Subhilo';

export interface HiloTreeNode {
  id: string;
  session: Session;
  depth: number;
  rootId: string;
  parentId: string | null;
  roleLabel: HiloRoleLabel;
  delegations: Task[];
  children: HiloTreeNode[];
}

export interface HiloArtifactNode {
  id: string;
  name: string;
  kind: string;
  versions: string[];
  updated: number;
  by: string;
  url?: string;
  ownerSessionId: string | null;
}

export type HiloGraphNode =
  | {
      kind: 'session';
      nodeId: string;
      entityId: string;
      sessionId: string;
      rootId: string;
      parentId: string | null;
      depth: number;
      roleLabel: HiloRoleLabel;
      title: string;
      state: Session['state'];
      agent: string;
      model?: string;
    }
  | {
      kind: 'task';
      nodeId: string;
      entityId: string;
      taskId: string;
      sessionId: string | null;
      title: string;
      state: Task['state'];
      lane: string;
      deps: string[];
    }
  | {
      kind: 'artifact';
      nodeId: string;
      entityId: string;
      artifactId: string;
      ownerSessionId: string | null;
      title: string;
      kindLabel: string;
      versions: string[];
      url?: string;
    };

export interface HiloGraphEdge {
  from: string;
  to: string;
  kind: 'hierarchy' | 'delegation' | 'dependency' | 'artifact';
}

export interface HilosFlowDomain {
  projectId: string;
  stale: boolean;
  sessions: Session[];
  sessionById: ReadonlyMap<string, Session>;
  tasks: Task[];
  taskById: ReadonlyMap<string, Task>;
  unlinkedTasks: Task[];
  artifacts: HiloArtifactNode[];
  artifactById: ReadonlyMap<string, HiloArtifactNode>;
  decisions: Task[];
  roots: HiloTreeNode[];
  flatTree: HiloTreeNode[];
  activeRootId: string | null;
  activeTree: HiloTreeNode[];
  graphNodes: HiloGraphNode[];
  graphEdges: HiloGraphEdge[];
  ancestorsOf: (sessionId?: string | null) => Session[];
}

export type HiloNavTarget =
  | { kind: 'session'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'artifact'; id: string };

export type ResolvedHiloNavigation =
  | { kind: 'session'; sessionId: string; projectId: string }
  | { kind: 'task'; taskId: string; sessionId: string | null; projectId: string }
  | { kind: 'artifact'; artifactId: string; tool: 'studio'; projectId: string };

export interface ResolvedSplitNavigation {
  projectId: string;
  sessionId: string;
  sourceKind: 'session' | 'task';
  entityId: string;
}

/**
 * Decisiones reales del carril «Tú»: en modo real o en build de producción nunca se
 * promueven IDs duros de demo (`T-11`, `T-14`). Solo tareas realmente `blocked` o `waiting`.
 */
export function buildFlowDecisions(tasks: readonly Task[], real: boolean, dev: boolean): Task[] {
  const allowDemoMarkers = !real && dev;
  return tasks.filter(
    t =>
      t.state === 'blocked' ||
      t.state === 'waiting' ||
      (allowDemoMarkers && (t.id === 'T-11' || t.id === 'T-14')),
  );
}

function roleForDepth(depth: number): HiloRoleLabel {
  if (depth === 0) return 'Raíz';
  if (depth === 1) return 'Hilo';
  return 'Subhilo';
}

/**
 * Proyección canónica compartida entre la vista Árbol y la vista Flujo (grafo/carriles).
 * Garantiza:
 * - aislamiento estricto por proyecto (`projectId` y `sync.project`);
 * - cero duplicación de sesiones, tareas o artifacts;
 * - paridad exacta de IDs entre árbol y grafo;
 * - soporte para raíz -> hijo -> nieto (profundidad arbitraria sin ciclos).
 */
export function buildHilosFlowDomain(input: HilosFlowInput): HilosFlowDomain {
  const { projectId, activeSessionId, real, dev, sync } = input;
  const stale = Boolean(real && sync && sync.project && sync.project !== projectId);

  if (stale || !projectId) {
    return {
      projectId,
      stale,
      sessions: [],
      sessionById: new Map(),
      tasks: [],
      taskById: new Map(),
      unlinkedTasks: [],
      artifacts: [],
      artifactById: new Map(),
      decisions: [],
      roots: [],
      flatTree: [],
      activeRootId: null,
      activeTree: [],
      graphNodes: [],
      graphEdges: [],
      ancestorsOf: () => [],
    };
  }

  const allSessionById = new Map<string, Session>();
  for (const s of input.sessions) {
    if (s?.id && !allSessionById.has(s.id)) allSessionById.set(s.id, s);
  }

  const sessions: Session[] = [];
  const sessionById = new Map<string, Session>();
  for (const s of input.sessions) {
    if (!s?.id || s.projectId !== projectId || sessionById.has(s.id)) continue;
    sessionById.set(s.id, s);
    sessions.push(s);
  }

  const tasks: Task[] = [];
  const taskById = new Map<string, Task>();
  for (const t of input.tasks) {
    if (!t?.id || taskById.has(t.id)) continue;
    const owner = t.sessionId ? allSessionById.get(t.sessionId) : undefined;
    const belongs = owner
      ? owner.projectId === projectId
      : real
        ? !sync || sync.project === projectId
        : projectId === 'fil';
    if (!belongs) continue;
    taskById.set(t.id, t);
    tasks.push(t);
  }

  const delegationsBySession = new Map<string, Task[]>();
  const unlinkedTasks: Task[] = [];
  for (const t of tasks) {
    if (t.sessionId && sessionById.has(t.sessionId)) {
      const list = delegationsBySession.get(t.sessionId) ?? [];
      list.push(t);
      delegationsBySession.set(t.sessionId, list);
    } else {
      unlinkedTasks.push(t);
    }
  }

  const childrenByParent = new Map<string, Session[]>();
  const rootSessions: Session[] = [];
  for (const s of sessions) {
    if (s.parentId && s.parentId !== s.id && sessionById.has(s.parentId)) {
      const list = childrenByParent.get(s.parentId) ?? [];
      list.push(s);
      childrenByParent.set(s.parentId, list);
    } else {
      rootSessions.push(s);
    }
  }

  const visited = new Set<string>();
  const flatTree: HiloTreeNode[] = [];

  const buildNode = (s: Session, depth: number, rootId: string, parentId: string | null): HiloTreeNode => {
    visited.add(s.id);
    const node: HiloTreeNode = {
      id: s.id,
      session: s,
      depth,
      rootId,
      parentId,
      roleLabel: roleForDepth(depth),
      delegations: delegationsBySession.get(s.id) ?? [],
      children: [],
    };
    flatTree.push(node);
    for (const child of childrenByParent.get(s.id) ?? []) {
      if (visited.has(child.id)) continue;
      node.children.push(buildNode(child, depth + 1, rootId, s.id));
    }
    return node;
  };

  const roots: HiloTreeNode[] = [];
  for (const r of rootSessions) {
    if (visited.has(r.id)) continue;
    roots.push(buildNode(r, 0, r.id, null));
  }
  // Seguridad frente a ciclos huérfanos en datos externos: cualquier sesión del proyecto no visitada se proyecta como raíz.
  for (const s of sessions) {
    if (visited.has(s.id)) continue;
    roots.push(buildNode(s, 0, s.id, null));
  }

  const ancestorsOf = (sid?: string | null): Session[] => {
    if (!sid || !sessionById.has(sid)) return [];
    const chain: Session[] = [];
    const seen = new Set<string>([sid]);
    let cur = sessionById.get(sid);
    while (cur?.parentId && sessionById.has(cur.parentId) && !seen.has(cur.parentId)) {
      seen.add(cur.parentId);
      const parent = sessionById.get(cur.parentId)!;
      chain.unshift(parent);
      cur = parent;
    }
    return chain;
  };

  const activeNode = activeSessionId ? flatTree.find(n => n.id === activeSessionId) : undefined;
  const activeRootId = activeNode?.rootId ?? roots[0]?.id ?? null;
  const activeTree = activeRootId ? flatTree.filter(n => n.rootId === activeRootId) : [];

  const artifacts: HiloArtifactNode[] = [];
  const artifactById = new Map<string, HiloArtifactNode>();
  const includeArtifacts = real ? !sync || sync.project === projectId : projectId === 'fil';
  if (includeArtifacts) {
    for (const a of input.artifacts) {
      if (!a?.id || artifactById.has(a.id)) continue;
      // En modo real, design_screens no guarda qué sesión creó cada pantalla: no se enlaza con activeRootId sin respaldo en los datos.
      const rawOwner = (a as { sessionId?: string | null }).sessionId;
      const ownerSessionId = real
        ? (rawOwner && sessionById.has(rawOwner) ? rawOwner : null)
        : activeRootId;
      const item: HiloArtifactNode = {
        id: a.id,
        name: a.name,
        kind: a.kind,
        versions: [...(a.versions ?? [])],
        updated: a.updated,
        by: a.by,
        url: (a as { url?: string }).url,
        ownerSessionId,
      };
      artifactById.set(item.id, item);
      artifacts.push(item);
    }
  }

  const graphNodes: HiloGraphNode[] = [];
  const graphEdges: HiloGraphEdge[] = [];

  for (const n of flatTree) {
    graphNodes.push({
      kind: 'session',
      nodeId: 'session:' + n.id,
      entityId: n.id,
      sessionId: n.id,
      rootId: n.rootId,
      parentId: n.parentId,
      depth: n.depth,
      roleLabel: n.roleLabel,
      title: n.session.title,
      state: n.session.state,
      agent: n.session.agent,
      model: n.session.model,
    });
    if (n.parentId) {
      graphEdges.push({ from: 'session:' + n.parentId, to: 'session:' + n.id, kind: 'hierarchy' });
    }
  }

  for (const t of tasks) {
    const validSessionId = t.sessionId && sessionById.has(t.sessionId) ? t.sessionId : null;
    graphNodes.push({
      kind: 'task',
      nodeId: 'task:' + t.id,
      entityId: t.id,
      taskId: t.id,
      sessionId: validSessionId,
      title: t.title,
      state: t.state,
      lane: t.lane,
      deps: [...t.deps],
    });
    if (validSessionId) {
      graphEdges.push({ from: 'session:' + validSessionId, to: 'task:' + t.id, kind: 'delegation' });
    }
    for (const dep of t.deps) {
      if (taskById.has(dep)) {
        graphEdges.push({ from: 'task:' + dep, to: 'task:' + t.id, kind: 'dependency' });
      }
    }
  }

  for (const art of artifacts) {
    graphNodes.push({
      kind: 'artifact',
      nodeId: 'artifact:' + art.id,
      entityId: art.id,
      artifactId: art.id,
      ownerSessionId: art.ownerSessionId,
      title: art.name,
      kindLabel: art.kind,
      versions: art.versions,
      url: art.url,
    });
    if (art.ownerSessionId) {
      graphEdges.push({ from: 'session:' + art.ownerSessionId, to: 'artifact:' + art.id, kind: 'artifact' });
    }
  }

  const decisions = buildFlowDecisions(tasks, real, dev);

  return {
    projectId,
    stale: false,
    sessions,
    sessionById,
    tasks,
    taskById,
    unlinkedTasks,
    artifacts,
    artifactById,
    decisions,
    roots,
    flatTree,
    activeRootId,
    activeTree,
    graphNodes,
    graphEdges,
    ancestorsOf,
  };
}

/**
 * Resuelve la navegación exacta de un nodo dentro del dominio del proyecto activo.
 * Nunca inventa ni recurre a IDs duros (como `s1`) ni cruza fronteras de proyecto.
 */
export function resolveNodeNavigation(
  target: HiloNavTarget,
  domain: Pick<HilosFlowDomain, 'projectId' | 'stale' | 'sessionById' | 'taskById' | 'artifactById'>,
): ResolvedHiloNavigation | null {
  if (domain.stale || !domain.projectId) return null;
  if (target.kind === 'session') {
    const s = domain.sessionById.get(target.id);
    if (!s || s.projectId !== domain.projectId) return null;
    return { kind: 'session', sessionId: s.id, projectId: domain.projectId };
  }
  if (target.kind === 'task') {
    const t = domain.taskById.get(target.id);
    if (!t) return null;
    const owner = t.sessionId ? domain.sessionById.get(t.sessionId) : undefined;
    return {
      kind: 'task',
      taskId: t.id,
      sessionId: owner && owner.projectId === domain.projectId ? owner.id : null,
      projectId: domain.projectId,
    };
  }
  const art = domain.artifactById.get(target.id);
  if (!art) return null;
  return { kind: 'artifact', artifactId: art.id, tool: 'studio', projectId: domain.projectId };
}

/**
 * Resuelve si un nodo (sesión o tarea) puede abrirse directamente en split dentro del proyecto activo.
 * Valida pertenencia estricta al proyecto vía `resolveNodeNavigation` y descarta snapshots desfasados
 * (`stale`), tareas sin sesión dueña y artifacts.
 */
export function resolveSplitNavigation(
  target: HiloNavTarget,
  domain: Pick<HilosFlowDomain, 'projectId' | 'stale' | 'sessionById' | 'taskById' | 'artifactById'>,
): ResolvedSplitNavigation | null {
  const nav = resolveNodeNavigation(target, domain);
  if (!nav) return null;
  if (nav.kind === 'session') {
    return { projectId: nav.projectId, sessionId: nav.sessionId, sourceKind: 'session', entityId: nav.sessionId };
  }
  if (nav.kind === 'task' && nav.sessionId) {
    return { projectId: nav.projectId, sessionId: nav.sessionId, sourceKind: 'task', entityId: nav.taskId };
  }
  return null;
}

export interface SubmitSubthreadOptions {
  real: boolean;
  title: string;
  agent: string;
  openAfter: boolean;
  existingSessionIds: ReadonlySet<string>;
  delegateThread: (title: string, agent: string) => Promise<boolean>;
  createThread: (title: string, agent: string) => string;
  openSession: (sid: string) => void | Promise<void>;
  getSessions: () => readonly Session[];
  projectId: string;
}

export type SubmitSubthreadResult =
  | { ok: true; createdId: string | null }
  | { ok: false; reason: 'empty' | 'create_failed' };

/**
 * Flujo seguro de creación de subhilo desde Workspace (FE-05/FE-06):
 * - En modo real espera a `delegateThread` (que solo envía al ID recién creado).
 * - Si la creación falla, no envía nada ni navega a un hijo previo.
 * - Si `openAfter` está activo, solo abre un ID genuinamente nuevo del mismo proyecto.
 */
export async function submitSubthreadSafe(opts: SubmitSubthreadOptions): Promise<SubmitSubthreadResult> {
  const title = opts.title.trim();
  if (!title) return { ok: false, reason: 'empty' };

  if (opts.real) {
    const ok = await opts.delegateThread(title, opts.agent);
    if (!ok) return { ok: false, reason: 'create_failed' };
    const created = opts.getSessions().find(s => s.projectId === opts.projectId && !opts.existingSessionIds.has(s.id));
    if (opts.openAfter && created) {
      await opts.openSession(created.id);
    }
    return { ok: true, createdId: created?.id ?? null };
  }

  const id = opts.createThread(title, opts.agent);
  if (!id) return { ok: false, reason: 'create_failed' };
  if (opts.openAfter) {
    await opts.openSession(id);
  }
  return { ok: true, createdId: id };
}
