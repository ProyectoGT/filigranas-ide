// Único propietario de eventos Tauri, diarios de permisos y polling consciente de visibilidad (H2).
import { startCoordinatorJournal, startPermissionJournal } from '../permissionJournal';
import { createVisibilityPoller } from '../ui/visibility';
import { normalizeSessionMsg } from './domain/sessionProtocol';
import { appActions, appState } from './store';
import { handleCodexEvent } from './codexSessions';
import type { CoordinatorEvent } from '../ipc';
import type { StreamTurnItem } from '../ui/components/StreamTurnList';
import { controlActions } from './control/controlStore';
import { hhmm } from './domain/formatters';
import type { SessionStreamPayload } from './ipcTyped';

let journalStartup: Promise<void> | null = null;
let journalUnavailable = '';
const unlisteners: (() => void)[] = [];
let stopPoller: (() => void) | null = null;

async function intentarDiarios(): Promise<boolean> {
  const results = await Promise.allSettled([startPermissionJournal(), startCoordinatorJournal()]);
  const unavailable = results
    .map((r, i) => (r.status === 'rejected' ? ['sesiones', 'coordinador'][i] : ''))
    .filter(Boolean)
    .join(', ');
  if (unavailable !== journalUnavailable) {
    journalUnavailable = unavailable;
    if (unavailable) {
      console.error(`No se pudo activar el seguimiento: ${unavailable}`, results);
      appActions.pushToast(
        `Seguimiento no disponible: ${unavailable}. Se reintentará; también al volver a enfocar la ventana.`,
        'warn',
      );
    } else {
      appActions.pushToast('Seguimiento de sesiones recuperado', 'ok');
    }
  }
  return !unavailable;
}

export function iniciarDiarios(): Promise<void> {
  if (!journalStartup) {
    journalStartup = (async () => {
      if (await intentarDiarios()) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
      await intentarDiarios();
    })().finally(() => {
      journalStartup = null;
    });
  }
  return journalStartup;
}

export function handleSessionEvent(payload: SessionStreamPayload): void {
  const sid = String(payload.id);
  const event = normalizeSessionMsg(payload.msg);

  if (event.kind === 'permission') {
    appActions.addPendingPermission({
      requestId: event.perm.requestId,
      sessionId: sid,
      toolName: event.perm.toolName,
      summary: event.perm.summary,
      scope: 'once',
      receivedAt: hhmm(),
    });
    return;
  }

  if (event.kind === 'delta') {
    appActions.appendStreamDelta(sid, event.text);
    return;
  }

  if (event.kind === 'reasoning_delta') {
    appActions.appendReasoningDelta(sid, event.text);
    return;
  }

  if (event.kind === 'assistant_final') {
    appActions.finalizeAssistantMessage(sid, event.text, event.reasoning);
    if (event.tools) appActions.appendTools(sid, event.tools);
    return;
  }

  if (event.kind === 'tools') return appActions.appendTools(sid, event.tools, event.reasoning);
  if (event.kind === 'tool_result') return appActions.setToolResults(sid, event.results);
  if (event.kind === 'user_chunk') {
    // Sólo al reproducir el historial: el mensaje propio en vivo ya está pintado.
    if (replaying.has(sid)) appActions.appendUserChunk(sid, event.text);
    return;
  }
  if (event.kind === 'replay') {
    // Al rearrancar el proceso con un envío en curso, el mensaje propio se repone al final.
    const streaming = !!appState.streamingBySession[sid];
    const own = streaming ? (appState.turnsBySession[sid] ?? []).filter((t) => t.id.startsWith('local-')).slice(-1) : [];
    replaying.set(sid, { streaming, own });
    appActions.setTurns(sid, []);
    return;
  }
  if (event.kind === 'ready') {
    const before = replaying.get(sid);
    if (!before) return;
    replaying.delete(sid);
    for (const t of before.own) if (!event.running) appActions.appendTurn(sid, t);
    if (!event.running && !before.streaming) appActions.finishStream(sid, false);
    return;
  }

  if (event.kind === 'turn_end') {
    if (event.error && event.reason === 'result') appActions.pushToast(event.error, 'error');
    if (event.reason === 'exit' || event.reason === 'paused' || event.reason === 'error') {
      appActions.clearSessionPermissions(sid);
      if (event.error) appActions.pushToast(event.error, 'error');
    }
    appActions.finishStream(sid, !event.error && event.reason !== 'exit' && event.reason !== 'paused' && event.reason !== 'error');
  }
}

/** Sesiones ACP que están reproduciendo su historial guardado. */
const replaying = new Map<string, { streaming: boolean; own: StreamTurnItem[] }>();

export async function startEventHub(): Promise<() => void> {
  const onFocus = () => {
    void iniciarDiarios();
  };
  window.addEventListener('focus', onFocus);
  unlisteners.push(() => window.removeEventListener('focus', onFocus));

  await iniciarDiarios();

  try {
    const { listen } = await import('@tauri-apps/api/event');
    const unlistenSession = await listen<SessionStreamPayload>('session', (ev) => {
      if (ev.payload) handleSessionEvent(ev.payload);
    });
    const unlistenCodex = await listen<CoordinatorEvent>('coordinator', (ev) => {
      if (ev.payload) handleCodexEvent(ev.payload);
    });
    const unlistenWorkspace = await listen('workspace-changed', () => {
      void appActions.loadWorkspace();
    });
    const unlistenTasks = await listen('tasks-changed', () => {
      void appActions.refreshTasks();
      void controlActions.refreshAttention();
    });
    const unlistenSessions = await listen('sessions-changed', () => {
      void appActions.refreshSessions();
    });
    unlisteners.push(unlistenSession, unlistenCodex, unlistenWorkspace, unlistenTasks, unlistenSessions);
  } catch {
    // Entorno sin bus de eventos Tauri (ej. modo simulado puro): no bloquear el arranque.
  }

  // Polling consciente de visibilidad (HALL-021): pausa cuando la pestaña/ventana está oculta.
  stopPoller?.();
  const poller = createVisibilityPoller(
    () => {
      const paths = appState.projects.filter((p) => !p.archived).map((p) => p.path);
      if (paths.length) {
        void appActions.loadHome(paths, appState.activeProject);
      }
      void controlActions.refreshAttention();
    },
    30_000,
  );
  poller.start();
  stopPoller = () => poller.stop();

  return () => {
    stopPoller?.();
    stopPoller = null;
    while (unlisteners.length) {
      try {
        unlisteners.pop()?.();
      } catch {
        // Ignorar errores de limpieza
      }
    }
  };
}
