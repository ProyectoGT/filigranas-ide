// Sesiones directas de Codex: su historial, turnos y aprobaciones no llegan por `session`,
// sino por `coordinator_open` y el evento `coordinator` (protocolo de Codex app-server).
import { chats, coordinator, type CItem, type CoordinatorEvent, type Decision, type Opened } from '../ipc';
import { coordinatorJournal } from '../permissionJournal';
import { isTerminalResponseError } from '../permissionResponse';
import type { StreamTurnItem, TurnTool } from '../ui/components/StreamTurnList';
import { hhmm } from './domain/formatters';
import { appActions, appState } from './store';

type Approval = { requestId: unknown; method: string; params: any };
type Thread = { sid: string; project: string; info: Opened; items: CItem[] };

const APPROVALS = ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'];
const PREFIX = 'codex-';
const threads = new Map<string, Thread>();
const disconnected = new Set<string>();
let serverEpoch = 0;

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
  const status = it.status === 'failed' || it.status === 'declined' || it.success === false || (it.exitCode != null && it.exitCode !== 0)
    ? 'failed' : it.status === 'completed' ? 'ok' : 'running';
  if (it.type === 'commandExecution') return { id: it.id, kind: 'run', label: it.command ?? 'orden', status };
  if (it.type === 'fileChange') return { id: it.id, kind: 'edit', label: (it.changes ?? []).map((c) => c.path).join(', ') || 'archivos', status };
  if (it.type === 'webSearch') return { id: it.id, kind: 'browse', label: 'Búsqueda web', status };
  if (it.type === 'mcpToolCall' || it.type === 'dynamicToolCall') return { id: it.id, kind: 'run', label: it.tool ?? it.server ?? 'herramienta', status };
  return null;
}

export function codexTurns(items: readonly CItem[]): StreamTurnItem[] {
  const out: StreamTurnItem[] = [];
  for (const it of normalizeItems(items)) {
    if (it.type === 'userMessage') {
      const text = (Array.isArray(it.content) ? it.content : []).map((c) => typeof c?.text === 'string' ? c.text : '').filter(Boolean).join('\n');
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

function normalizeItems(items: readonly CItem[]): CItem[] {
  const byId = new Map<string, CItem>();
  for (const item of items) {
    if (item && typeof item.id === 'string' && item.id.trim() && typeof item.type === 'string') byId.set(item.id, item);
  }
  return [...byId.values()];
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
const owners = new Map<string, string>();

/** Abre (una vez) el hilo de la sesión y pinta su conversación. */
export function openCodexSession(project: string, session: number): Promise<Opened> {
  const sid = String(session);
  const owner = project.trim().replace(/\/+$/, '') || '/';
  if (!project.trim() || !Number.isSafeInteger(session) || session < 0) return Promise.reject(new Error('Proyecto o sesión Codex inválidos'));
  if (owners.has(sid) && owners.get(sid) !== owner) return Promise.reject(new Error('La sesión Codex pertenece a otro proyecto'));
  owners.set(sid, owner);
  const known = codexInfo(sid);
  if (known && !disconnected.has(sid)) return Promise.resolve(known);
  const running = opening.get(sid);
  if (running) return running;
  const epoch = serverEpoch;
  const job = (async () => {
    const [info, previous] = await Promise.all([coordinator.open(project, session), chats.history(project, session).catch(() => [] as CItem[])]);
    if (epoch !== serverEpoch) throw new Error('Apertura Codex obsoleta: el servidor se cerró');
    if (!info || typeof info.threadId !== 'string' || !info.threadId.trim()) throw new Error('Hilo Codex inválido');
    const existing = threads.get(info.threadId);
    if (existing && (existing.sid !== sid || existing.project !== owner)) throw new Error('El hilo Codex pertenece a otra sesión o proyecto');
    if (info.rateLimits) window.dispatchEvent(new CustomEvent('filigranas:codex-rate-limits', { detail: info.rateLimits }));
    const items = normalizeItems((Array.isArray(info.turns) ? info.turns : []).flatMap((t) => t?.items ?? []));
    const ids = new Set(items.map((it) => it.id));
    const t: Thread = { sid, project: owner, info, items: [...normalizeItems(Array.isArray(previous) ? previous : []).filter((it) => !ids.has(it.id)), ...items] };
    for (const [id, old] of threads) if (old.sid === sid && id !== info.threadId) threads.delete(id);
    threads.set(info.threadId, t);
    disconnected.delete(sid);
    paint(t);
    const model = info.pinnedModel ?? info.model;
    if (model) appActions.noteSessionModel(sid, model);
    if (info.activeTurn) appActions.startStream(sid);
    coordinatorJournal.pending(info.threadId).forEach((a) => addApproval(t, a));
    void coordinator.pendingApprovals(info.threadId).then((l) => { if (epoch === serverEpoch && threads.get(info.threadId) === t && Array.isArray(l)) l.forEach((a) => addApproval(t, a)); }, () => {});
    return info;
  })().catch((error) => {
    if (epoch === serverEpoch && !codexInfo(sid)) owners.delete(sid);
    throw error;
  }).finally(() => { if (opening.get(sid) === job) opening.delete(sid); });
  opening.set(sid, job);
  return job;
}

export function handleCodexEvent({ method, params, requestId }: CoordinatorEvent): void {
  if (method === 'server/closed') {
    serverEpoch += 1;
    opening.clear();
    for (const t of threads.values()) {
      disconnected.add(t.sid);
      if (appState.streamingBySession[t.sid]) appActions.pushToast('Codex se ha cerrado; se volverá a abrir con el siguiente mensaje', 'warn');
      appActions.clearSessionPermissions(t.sid);
      appActions.finishStream(t.sid, false);
    }
    // El hilo conserva su identidad: se mantiene para recibir los eventos al reabrirse.
    return;
  }
  const t = threads.get(params?.threadId);
  if (!t || disconnected.has(t.sid)) return;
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
      if (!item || typeof item.id !== 'string' || !item.id.trim() || typeof item.type !== 'string') break;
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
