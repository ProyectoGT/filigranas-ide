// Único propietario de eventos Tauri, diarios de permisos y polling consciente de visibilidad (H2).
import { startCoordinatorJournal, startPermissionJournal } from '../permissionJournal';
import { createVisibilityPoller } from '../ui/visibility';
import { appActions, appState } from './store';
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

function handleSessionEvent(payload: SessionStreamPayload): void {
  const sid = String(payload.id);
  const msg = payload.msg;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'control_request' && typeof msg.request_id === 'string') {
    appActions.addPendingPermission({
      requestId: msg.request_id,
      sessionId: sid,
      toolName: String(msg.tool_name ?? 'herramienta'),
      summary: typeof msg.tool_input === 'string' ? msg.tool_input : JSON.stringify(msg.tool_input ?? {}),
      scope: 'once',
      receivedAt: hhmm(),
    });
    return;
  }

  if (msg.type === 'delta' || msg.type === 'assistant_delta' || typeof msg.delta === 'string') {
    appActions.appendStreamDelta(sid, String(msg.delta ?? msg.text ?? ''));
    return;
  }

  if (msg.type === 'assistant' && typeof msg.text === 'string') {
    appActions.appendTurn(sid, {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'agent',
      author: 'Agente',
      text: msg.text,
      timestamp: Date.now(),
    });
    appActions.finishStream(sid);
    return;
  }

  if (msg.type === 'result' || msg.type === 'turn_end' || msg.type === 'done') {
    appActions.finishStream(sid);
  }
}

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
    const unlistenWorkspace = await listen('workspace-changed', () => {
      void appActions.loadWorkspace();
    });
    const unlistenTasks = await listen('tasks-changed', () => {
      if (appState.activeProject) void appActions.selectProject(appState.activeProject);
    });
    const unlistenSessions = await listen('sessions-changed', () => {
      if (appState.activeProject) void appActions.selectProject(appState.activeProject);
    });
    unlisteners.push(unlistenSession, unlistenWorkspace, unlistenTasks, unlistenSessions);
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
