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

const requestIdOf = (msg: Msg): string | null => {
  const id = msg.type === 'control_request' ? msg.request_id : msg.type === 'permission' ? msg.requestId : null;
  return id == null ? null : String(id);
};

export const permissionJournal = {
  /** Registra un evento de sesión. Devuelve true si cambió el diario. */
  record(session: number, msg: Msg): boolean {
    if (msg.type === 'paused' || msg.type === 'exit') return bySession.delete(session);
    const id = requestIdOf(msg);
    if (!id) return false;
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
