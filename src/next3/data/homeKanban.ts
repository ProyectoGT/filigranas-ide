// Inicio · Kanban global. Proyección pura sobre las sesiones canónicas del proyecto activo
// y `recent_sessions` para el resto. No crea un modelo de tareas paralelo: cada tarjeta es
// una sesión real y conserva su proyecto dueño para abrirla sin cruzar contextos.

export type KanbanColumn = 'pending' | 'running' | 'attention' | 'done';
export const KANBAN_COLUMNS: { id: KanbanColumn; label: string }[] = [
  { id: 'pending', label: 'Pendiente' },
  { id: 'running', label: 'En ejecución' },
  { id: 'attention', label: 'Atención' },
  { id: 'done', label: 'Completado' },
];

export type KanbanSessionInput = {
  id: string;
  projectId: string;
  title: string;
  agent: string;
  state: 'idle' | 'running' | 'waiting' | 'error' | 'done';
  updatedAt: number;
  group?: 'atencion' | 'trabajando' | 'reposo' | 'archivo';
  pending?: string | null;
  parentId?: string;
  unread?: number;
};

export type RecentSessionInput = {
  project: string;
  sessionId: number | null;
  isPm: boolean;
  name: string;
  engine: string;
  task?: string | null;
  closed: boolean;
  paused?: boolean;
  running?: boolean;
  lastOutcome?: string | null;
  lastActiveMs: number;
};

export type AttentionInput = {
  id?: string;
  sessionId: string;
  projectId: string;
  kind: 'permission' | 'error' | 'decision' | 'proposal' | string;
  title: string;
  detail: string;
};

export type AttentionKind = 'permiso' | 'error' | 'pausa' | 'revision';

export type KanbanCard = {
  key: string;
  sessionId: string | null;
  projectId: string;
  title: string;
  agent: string;
  detail: string;
  column: KanbanColumn;
  reason: string | null;
  attentionKind: AttentionKind | null;
  attentionId: string | null;
  updatedAt: number;
  parent: boolean;
  unread: number;
};

export type KanbanInput = {
  sessions: KanbanSessionInput[];
  recents: RecentSessionInput[];
  attention: AttentionInput[];
  now?: number;
};

export type KanbanFilters = {
  project: string;
  agent: string;
  column: KanbanColumn | 'all';
  /** Texto libre: título, detalle, motivo, agente o carpeta del proyecto dueño. */
  query?: string;
};

const ATTENTION_LABEL: Record<AttentionKind, string> = { error: 'Error', permiso: 'Permiso', pausa: 'Pausa', revision: 'Revisión' };

/**
 * Motivo visible de una tarjeta de atención con su tipo escrito (UX-43): error, permiso, pausa
 * y revisión comparten columna y color de aviso, así que el texto los distingue por sí solo.
 */
export function attentionText(c: Pick<KanbanCard, 'attentionKind' | 'reason'>): string | null {
  if (!c.attentionKind) return c.reason;
  const label = ATTENTION_LABEL[c.attentionKind];
  const reason = c.reason ?? '';
  return reason.toLowerCase().includes(label.toLowerCase().slice(0, 5)) ? reason : reason ? `${label} · ${reason}` : label;
}

const ATTENTION_PRIORITY: Record<string, number> = {
  permission: 0,
  error: 1,
  decision: 2,
  proposal: 3,
};

/** Un fallo de ejecución se reconoce por el resultado registrado, nunca por el nombre del agente. */
function failed(outcome: string | null | undefined): boolean {
  return outcome === 'failed' || outcome === 'error' || outcome === 'quota' || outcome === 'interrupted';
}

function kindOf(kind: string): AttentionKind {
  if (kind === 'permission') return 'permiso';
  if (kind === 'error') return 'error';
  return 'revision';
}

function reasonOf(kind: string, detail: string): string {
  if (kind === 'permission') return 'Espera tu permiso';
  if (kind === 'error') return 'Error en el último envío';
  if (kind === 'decision') return detail || 'Espera una decisión';
  return 'Propuesta para Brain';
}

/** La más urgente de las atenciones de una sesión, sin inventar una cuando no la hay. */
function strongestAttention(items: AttentionInput[]): AttentionInput | null {
  let best: AttentionInput | null = null;
  for (const item of items) {
    if (!best || (ATTENTION_PRIORITY[item.kind] ?? 9) < (ATTENTION_PRIORITY[best.kind] ?? 9)) best = item;
  }
  return best;
}

/**
 * Construye las tarjetas del Kanban. Las sesiones canónicas mandan sobre `recent_sessions`
 * para no duplicar la misma sesión; las de otros proyectos sólo aportan lo que el núcleo
 * global conoce. Un aviso sin sesión localizada sigue siendo visible y abre su dueño.
 */
export function buildKanban(input: KanbanInput): KanbanCard[] {
  const now = input.now ?? Date.now();
  const attentionBySession = new Map<string, AttentionInput[]>();
  for (const item of input.attention) {
    if (!item.sessionId) continue;
    const list = attentionBySession.get(item.sessionId) ?? [];
    list.push(item);
    attentionBySession.set(item.sessionId, list);
  }

  const cards = new Map<string, KanbanCard>();
  const canonical = new Set<string>();

  for (const s of input.sessions) {
    canonical.add(s.id);
    const attn = strongestAttention(attentionBySession.get(s.id) ?? []);
    const pending = (s.pending ?? '').trim();
    let column: KanbanColumn = 'pending';
    let reason: string | null = null;
    let attentionKind: AttentionKind | null = null;

    if (s.state === 'waiting' || s.state === 'error' || attn || (s.group === 'atencion' && pending)) {
      column = 'attention';
      if (attn) { reason = reasonOf(attn.kind, attn.detail); attentionKind = kindOf(attn.kind); }
      else if (s.state === 'error') { reason = 'Error en el último envío'; attentionKind = 'error'; }
      else if (s.state === 'waiting') { reason = pending || 'En espera'; attentionKind = pending ? 'permiso' : 'pausa'; }
      else { reason = pending || 'Necesita revisión'; attentionKind = 'revision'; }
    } else if (s.state === 'running') column = 'running';
    else if (s.state === 'done' || s.group === 'archivo') column = 'done';
    else column = 'pending';

    cards.set(s.id, {
      key: s.id, sessionId: s.id, projectId: s.projectId, title: s.title,
      agent: s.agent, detail: '', column, reason, attentionKind, attentionId: attn?.id ?? null,
      updatedAt: s.updatedAt, parent: !!s.parentId, unread: s.unread ?? 0,
    });
  }

  for (const r of input.recents) {
    if (r.isPm || r.sessionId === null) continue;
    const id = String(r.sessionId);
    if (canonical.has(id)) continue;
    const attn = strongestAttention(attentionBySession.get(id) ?? []);
    let column: KanbanColumn = 'pending';
    let reason: string | null = null;
    let attentionKind: AttentionKind | null = null;
    if (attn) { column = 'attention'; reason = reasonOf(attn.kind, attn.detail); attentionKind = kindOf(attn.kind); }
    else if (r.paused) { column = 'attention'; reason = 'Pausada'; attentionKind = 'pausa'; }
    else if (failed(r.lastOutcome)) { column = 'attention'; reason = 'La última ejecución falló'; attentionKind = 'error'; }
    else if (r.running) column = 'running';
    else if (r.closed) column = 'done';
    cards.set(id, {
      key: id, sessionId: id, projectId: r.project, title: r.name || `Sesión #${id}`,
      agent: r.engine, detail: r.task ?? '', column, reason, attentionKind, attentionId: attn?.id ?? null,
      updatedAt: r.lastActiveMs, parent: false, unread: 0,
    });
  }

  // Avisos que no tienen tarjeta: proyectos inactivos, propuestas a Brain y avisos
  // externos sin sesión. No se ocultan; su dueño y su apertura se resuelven en Inicio.
  for (const item of input.attention) {
    if (item.sessionId && cards.has(item.sessionId)) continue;
    const key = 'attn:' + (item.id ?? item.sessionId ?? `${item.projectId}:${item.kind}:${item.title}`);
    if (cards.has(key)) continue;
    cards.set(key, {
      key, sessionId: item.sessionId || null, projectId: item.projectId, title: item.title,
      agent: '', detail: item.detail, column: 'attention',
      reason: reasonOf(item.kind, item.detail), attentionKind: kindOf(item.kind),
      attentionId: item.id ?? null, updatedAt: now, parent: false, unread: 0,
    });
  }

  return [...cards.values()].sort((x, y) => y.updatedAt - x.updatedAt);
}

const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterKanban(cards: KanbanCard[], f: KanbanFilters): KanbanCard[] {
  const q = fold((f.query ?? '').trim());
  return cards.filter(c =>
    (f.project === 'all' || c.projectId === f.project) &&
    (f.agent === 'all' || c.agent === f.agent) &&
    (f.column === 'all' || c.column === f.column) &&
    (!q || fold([c.title, c.detail, attentionText(c) ?? '', c.agent, c.projectId.split(/[\\/]/).filter(Boolean).pop() ?? ''].join('\n')).includes(q)),
  );
}

export function kanbanCounts(cards: KanbanCard[]): Record<KanbanColumn, number> {
  const out: Record<KanbanColumn, number> = { pending: 0, running: 0, attention: 0, done: 0 };
  for (const c of cards) out[c.column] += 1;
  return out;
}

/** Agentes distintos que están ejecutando alguna sesión, para el resumen real de Inicio. */
export function activeAgents(cards: KanbanCard[]): number {
  return new Set(cards.filter(c => c.column === 'running').map(c => c.agent).filter(Boolean)).size;
}
