/**
 * Diario de permisos sin contestar de las sesiones directas (Claude Code y ACP).
 * Escucha los eventos desde el arranque, fuera de React, para que una
 * conversación que se monta tarde (p. ej. al volver a una sesión desde otro destino)
 * recupere las peticiones que llegaron antes. Solo guarda la petición original;
 * la decisión sigue pasando por `sessions.respond`.
 */
import { streamJournal } from './streamJournal.ts';

type Msg = { type?: string; request_id?: unknown; requestId?: unknown; [k: string]: unknown };

const bySession = new Map<number, Map<string, Msg>>();

/** Mismos campos que acepta `normalizeSessionMsg`, para no perder ni inventar peticiones. */
const requestIdOf = (msg: Msg): string | null => {
  if (msg.type === 'control_request' || msg.type === 'control_cancel_request') {
    const id = typeof msg.request_id === 'string' ? msg.request_id : typeof msg.requestId === 'string' ? msg.requestId : '';
    return id || null;
  }
  if (msg.type === 'permission') return String(msg.requestId ?? msg.request_id ?? '') || null;
  return null;
};

/** Fin de turno o de proceso: el backend ya retiró sus peticiones (`claude.rs` en `result`, `acp.rs` al cerrar). */
const ENDS = new Set(['result', 'turn_end', 'done', 'exit', 'paused', 'error']);

export const permissionJournal = {
  /** Registra un evento de sesión. Devuelve true si cambió el diario. */
  record(session: number, msg: Msg): boolean {
    if (!msg || typeof msg !== 'object') return false;
    if (ENDS.has(String(msg.type)) && !msg.parent_tool_use_id) return bySession.delete(session);
    const id = requestIdOf(msg);
    if (!id) return false;
    if (msg.type === 'control_cancel_request') {
      const list = bySession.get(session);
      const removed = !!list?.delete(id);
      if (list && !list.size) bySession.delete(session);
      return removed;
    }
    let list = bySession.get(session);
    if (!list) bySession.set(session, (list = new Map()));
    list.set(id, msg);
    return true;
  },
  resolved(requestId: unknown) {
    const id = String(requestId);
    for (const [session, list] of bySession) {
      if (list.delete(id) && !list.size) bySession.delete(session);
    }
  },
  pending(session: number): Msg[] {
    return [...(bySession.get(session)?.values() ?? [])];
  },
  clear() { bySession.clear(); },
};

/** Comparte el alta concurrente; un fallo permite reintentar sin duplicar la sana. */
function startOnce(register: () => Promise<unknown>): () => Promise<void> {
  let starting: Promise<void> | null = null;
  return () => starting ??= register().then(() => {}, (error) => {
    starting = null;
    throw error;
  });
}

/** Empieza a escuchar una sola vez por proceso, después de confirmar el alta. */
export const startPermissionJournal = startOnce(async () => {
  const { listen } = await import('@tauri-apps/api/event');
  await listen<{ id: number; msg: Msg }>('session', ({ payload }) => {
    if (payload && typeof payload.id === 'number' && payload.msg) { permissionJournal.record(payload.id, payload.msg); streamJournal.record(payload.id, payload.msg); }
  });
});

/** Aprobaciones pendientes del Project Manager con Codex, por hilo. */
type ApprovalParams = Record<string, unknown> | null | undefined;
type Approval = { requestId: unknown; method: string; params: ApprovalParams };
const COORDINATOR_APPROVALS = ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'];
const byThread = new Map<string, Approval[]>();
const sameId = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const coordinatorJournal = {
  record(method: string, params: ApprovalParams, requestId: unknown) {
    if (method === 'server/closed') return void byThread.clear();
    if (method === 'serverRequest/resolved') return void this.resolved(params?.requestId);
    if (!COORDINATOR_APPROVALS.includes(method) || typeof params?.threadId !== 'string') return;
    const list = byThread.get(params.threadId) ?? [];
    if (!list.some((a) => sameId(a.requestId, requestId))) list.push({ requestId, method, params });
    byThread.set(params.threadId, list);
  },
  resolved(requestId: unknown) {
    for (const [thread, list] of byThread) {
      const kept = list.filter((a) => !sameId(a.requestId, requestId));
      if (kept.length) byThread.set(thread, kept); else byThread.delete(thread);
    }
  },
  pending(thread: string): Approval[] { return [...(byThread.get(thread) ?? [])]; },
  clear() { byThread.clear(); },
};

export const startCoordinatorJournal = startOnce(async () => {
  const { listen } = await import('@tauri-apps/api/event');
  await listen<{ method: string; params: ApprovalParams; requestId: unknown }>('coordinator', ({ payload }) => {
    if (payload) coordinatorJournal.record(payload.method, payload.params, payload.requestId);
  });
});
