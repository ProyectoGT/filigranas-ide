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
let hubUnavailable = '';
let hubGeneration = 0;

function disposeEventHub(): void {
  hubGeneration++;
  stopPoller?.();
  stopPoller = null;
  while (unlisteners.length) {
    try {
      unlisteners.pop()?.();
    } catch {
      // Ignorar errores de limpieza
    }
  }
}

export async function startEventHub(): Promise<() => void> {
  disposeEventHub();
  const gen = hubGeneration;

  const onFocus = () => {
    void iniciarDiarios();
  };
  window.addEventListener('focus', onFocus);
  unlisteners.push(() => window.removeEventListener('focus', onFocus));

  await iniciarDiarios();
  if (gen !== hubGeneration) return disposeEventHub;

  const subscriptions: {
    label: string;
    subscribe: (listen: typeof import('@tauri-apps/api/event').listen) => Promise<() => void>;
  }[] = [
    {
      label: 'sesiones',
      subscribe: (listen) => listen<SessionStreamPayload>('session', (ev) => {
        if (ev.payload) handleSessionEvent(ev.payload);
      }),
    },
    {
      label: 'coordinador',
      subscribe: (listen) => listen<CoordinatorEvent>('coordinator', (ev) => {
        if (ev.payload) handleCodexEvent(ev.payload);
      }),
    },
    {
      label: 'espacio de trabajo',
      subscribe: (listen) => listen('workspace-changed', () => {
        void appActions.loadWorkspace();
      }),
    },
    {
      label: 'tareas',
      subscribe: (listen) => listen('tasks-changed', () => {
        void appActions.refreshTasks();
        void controlActions.refreshAttention();
      }),
    },
    {
      label: 'lista de sesiones',
      subscribe: (listen) => listen('sessions-changed', () => {
        void appActions.refreshSessions();
      }),
    },
  ];

  const journalFailed = new Set(journalUnavailable ? journalUnavailable.split(', ') : []);
  let unavailable = '';
  let failureDetails: unknown = null;

  try {
    const { listen } = await import('@tauri-apps/api/event');
    const results = await Promise.allSettled(subscriptions.map((s) => s.subscribe(listen)));
    if (gen !== hubGeneration) {
      for (const result of results) {
        if (result.status === 'fulfilled') {
          try {
            result.value();
          } catch {
            // Ignorar errores de limpieza de un arranque superado
          }
        }
      }
      return disposeEventHub;
    }
    const failed: string[] = [];
    const errors: unknown[] = [];
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        unlisteners.push(result.value);
      } else {
        const label = subscriptions[i].label;
        if (!journalFailed.has(label)) failed.push(label);
        errors.push({ channel: label, reason: result.reason });
      }
    });
    unavailable = failed.join(', ');
    if (errors.length) failureDetails = errors;
  } catch (err) {
    // Entorno sin bus de eventos Tauri (ej. modo simulado puro): no bloquear el arranque.
    if (gen !== hubGeneration) return disposeEventHub;
    unavailable = subscriptions
      .map((s) => s.label)
      .filter((label) => !journalFailed.has(label))
      .join(', ');
    failureDetails = err;
  }

  if (appState.nativeRuntime) {
    if (unavailable !== hubUnavailable) {
      hubUnavailable = unavailable;
      if (unavailable) {
        console.error(`No se pudieron activar eventos en tiempo real: ${unavailable}`, failureDetails);
        appActions.pushToast(
          `Actualización en tiempo real no disponible para: ${unavailable}. Esos cambios pueden no reflejarse solos; reinicia la aplicación si persiste.`,
          'warn',
        );
      }
    }
  } else {
    hubUnavailable = '';
  }

  // Polling consciente de visibilidad (HALL-021): pausa cuando la pestaña/ventana está oculta.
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

  return disposeEventHub;
}
