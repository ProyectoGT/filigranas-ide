// Sesiones directas de Codex: su historial, turnos y aprobaciones no llegan por `session`,
// sino por `coordinator_open` y el evento `coordinator` (protocolo de Codex app-server).
import { chats, coordinator, type CItem, type CoordinatorEvent, type Decision, type Opened } from '../ipc';
import { coordinatorJournal } from '../permissionJournal';
import { isTerminalResponseError } from '../permissionResponse';
import type { StreamTurnItem, TurnTool } from '../ui/components/StreamTurnList';
import { hhmm } from './domain/formatters';
import { appActions, appState } from './store';

type Approval = { requestId: unknown; method: string; params: any };
type Thread = { sid: string; info: Opened; items: CItem[] };

const APPROVALS = ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'];
const PREFIX = 'codex-';
const threads = new Map<string, Thread>();

const requestKey = (id: unknown) => PREFIX + JSON.stringify(id);
export const isCodexRequest = (requestId: string) => requestId.startsWith(PREFIX);

export async function codexRespond(requestId: string, decision: Decision): Promise<void> {
  const raw = JSON.parse(requestId.slice(PREFIX.length));
  try {
    await coordinator.respond(raw, decision);
    coordinatorJournal.resolved(raw);
  } catch (e) {
    if (isTerminalResponseError(e)) coordinatorJournal.resolved(raw);
    throw e;
  }
}

/** Datos del hilo ya abierto (modelos y esfuerzos), si los hay. */
export function codexInfo(sid: string): Opened | null {
  for (const t of threads.values()) if (t.sid === sid) return t.info;
  return null;
}

function toolOf(it: CItem): TurnTool | null {
  const status = it.status === 'inProgress' ? 'running' : it.status === 'failed' || it.status === 'declined' ? 'failed' : 'ok';
  if (it.type === 'commandExecution') return { id: it.id, kind: 'run', label: it.command ?? 'orden', status };
  if (it.type === 'fileChange') return { id: it.id, kind: 'edit', label: (it.changes ?? []).map((c) => c.path).join(', ') || 'archivos', status };
  if (it.type === 'webSearch') return { id: it.id, kind: 'browse', label: 'Búsqueda web', status };
  if (it.type === 'mcpToolCall' || it.type === 'dynamicToolCall') return { id: it.id, kind: 'run', label: it.tool ?? it.server ?? 'herramienta', status };
  return null;
}

export function codexTurns(items: readonly CItem[]): StreamTurnItem[] {
  const out: StreamTurnItem[] = [];
  for (const it of items) {
    if (it.type === 'userMessage') {
      const text = (it.content ?? []).map((c) => c.text ?? '').filter(Boolean).join('\n');
      if (text.trim()) out.push({ id: it.id, role: 'user', author: 'Tú', text });
    } else if (it.type === 'agentMessage' || it.type === 'plan') {
      out.push({ id: it.id, role: 'agent', author: 'Codex', text: it.text ?? '' });
    } else {
      const tool = toolOf(it);
      if (!tool) continue;
      const last = out[out.length - 1];
      if (last?.role === 'agent') last.tools = [...(last.tools ?? []), tool];
      else out.push({ id: `t-${it.id}`, role: 'agent', author: 'Codex', text: '', tools: [tool] });
    }
  }
  return out;
}

function paint(t: Thread, confirmOwn = false) {
  // Los mensajes propios aún sin confirmar por Codex siguen al final.
  const own = (appState.turnsBySession[t.sid] ?? []).filter((x) => x.id.startsWith('local-'));
  appActions.setTurns(t.sid, [...codexTurns(t.items), ...(confirmOwn ? own.slice(1) : own)]);
}

function addApproval(t: Thread, a: Approval) {
  const edit = a.method.includes('fileChange');
  const files = edit ? (t.items.find((it) => it.id === a.params?.itemId)?.changes ?? []).map((c) => c.path).join('\n') : '';
  appActions.addPendingPermission({
    requestId: requestKey(a.requestId), sessionId: t.sid, toolName: edit ? 'cambios en archivos' : 'comando',
    summary: [edit ? files : a.params?.command, a.params?.reason].filter(Boolean).join('\n') || 'Codex pide autorización',
    scope: 'once', receivedAt: hhmm(),
  });
}

const opening = new Map<string, Promise<Opened>>();

/** Abre (una vez) el hilo de la sesión y pinta su conversación. */
export function openCodexSession(project: string, session: number): Promise<Opened> {
  const sid = String(session);
  const known = codexInfo(sid);
  if (known) return Promise.resolve(known);
  const running = opening.get(sid);
  if (running) return running;
  const job = (async () => {
    const [info, previous] = await Promise.all([coordinator.open(project, session), chats.history(project, session).catch(() => [] as CItem[])]);
    if (info.rateLimits) window.dispatchEvent(new CustomEvent('filigranas:codex-rate-limits', { detail: info.rateLimits }));
    const items = info.turns.flatMap((t) => t.items);
    const ids = new Set(items.map((it) => it.id));
    const t: Thread = { sid, info, items: [...(Array.isArray(previous) ? previous : []).filter((it) => !ids.has(it.id)), ...items] };
    threads.set(info.threadId, t);
    paint(t);
    const model = info.pinnedModel ?? info.model;
    if (model) appActions.noteSessionModel(sid, model);
    if (info.activeTurn) appActions.startStream(sid);
    coordinatorJournal.pending(info.threadId).forEach((a) => addApproval(t, a));
    void coordinator.pendingApprovals(info.threadId).then((l) => { if (Array.isArray(l)) l.forEach((a) => addApproval(t, a)); }, () => {});
    return info;
  })().finally(() => opening.delete(sid));
  opening.set(sid, job);
  return job;
}

export function handleCodexEvent({ method, params, requestId }: CoordinatorEvent): void {
  if (method === 'server/closed') {
    for (const t of threads.values()) {
      if (appState.streamingBySession[t.sid]) appActions.pushToast('Codex se ha cerrado; se volverá a abrir con el siguiente mensaje', 'warn');
      appActions.clearSessionPermissions(t.sid);
      appActions.finishStream(t.sid, false);
    }
    // El hilo conserva su identidad: se mantiene para recibir los eventos al reabrirse.
    return;
  }
  const t = threads.get(params?.threadId);
  if (!t) return;
  if (APPROVALS.includes(method)) return addApproval(t, { requestId, method, params });
  const patch = (id: string, f: (it: CItem) => CItem) => { t.items = t.items.map((it) => (it.id === id ? f(it) : it)); };
  switch (method) {
    case 'turn/started': appActions.startStream(t.sid); break;
    case 'turn/completed': {
      const error = params.turn?.error;
      appActions.clearSessionPermissions(t.sid);
      if (error) appActions.pushToast(error.message ?? 'Error de Codex', 'error');
      appActions.finishStream(t.sid, !error);
      break;
    }
    case 'item/started': case 'item/completed': {
      const item = params.item as CItem;
      const at = t.items.findIndex((it) => it.id === item.id);
      t.items = at >= 0 ? t.items.map((it, i) => (i === at ? item : it)) : [...t.items, item];
      paint(t, at < 0 && item.type === 'userMessage');
      break;
    }
    case 'item/agentMessage/delta': case 'item/plan/delta':
      patch(params.itemId, (it) => ({ ...it, text: (it.text ?? '') + params.delta }));
      appActions.setTurnText(t.sid, params.itemId, t.items.find((it) => it.id === params.itemId)?.text ?? '');
      break;
    case 'model/selected': if (typeof params.model === 'string') appActions.noteSessionModel(t.sid, params.model); break;
    case 'model/rerouted': if (typeof params.toModel === 'string') appActions.noteSessionModel(t.sid, params.toModel); break;
    case 'serverRequest/resolved': appActions.removePermission(t.sid, requestKey(params.requestId)); break;
    case 'filigranas/policyDenied': appActions.pushToast(`${params.origin}: ${params.reason}`, 'warn'); break;
    case 'error': if (!params.willRetry) appActions.pushToast(params.error?.message ?? 'Error de Codex', 'error'); break;
  }
}
