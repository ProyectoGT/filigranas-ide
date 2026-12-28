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
let hubUnavailable = '';
let disposeCurrentHub: (() => void) | null = null;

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
    } else if (!hubUnavailable) {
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
const LISTEN_TIMEOUT_MS = 5_000;

function safeUnlisten(fn?: () => void | Promise<void>): void {
  if (!fn) return;
  try {
    void Promise.resolve(fn()).catch(() => {});
  } catch {
    // Ignorar errores de limpieza
  }
}

function waitOrTimeout(promise: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, LISTEN_TIMEOUT_MS);
    promise.finally(() => { clearTimeout(timer); resolve(); });
  });
}

const HUB_CHANNELS: [string, string, (ev: { payload?: unknown }) => void][] = [
  ['session', 'sesiones', (ev) => { if (ev.payload) handleSessionEvent(ev.payload as SessionStreamPayload); }],
  ['coordinator', 'coordinador', (ev) => { if (ev.payload) handleCodexEvent(ev.payload as CoordinatorEvent); }],
  ['workspace-changed', 'espacio de trabajo', () => { void appActions.loadWorkspace(); }],
  ['tasks-changed', 'tareas', () => { void appActions.refreshTasks(); void controlActions.refreshAttention(); }],
  ['sessions-changed', 'lista de sesiones', () => { void appActions.refreshSessions(); }],
];

export async function startEventHub(): Promise<() => void> {
  disposeCurrentHub?.();
  let disposed = false;
  const ownUnlisteners: (() => void)[] = [];
  let stopPoller: (() => void) | null = null;
  const subscribed = new Set<string>();
  const inFlight = new Set<string>();
  let retry: Promise<void> | null = null;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (disposeCurrentHub === dispose) disposeCurrentHub = null;
    hubUnavailable = '';
    stopPoller?.();
    stopPoller = null;
    while (ownUnlisteners.length) safeUnlisten(ownUnlisteners.pop());
  };
  disposeCurrentHub = dispose;

  const actualizarAvisoHub = (details?: unknown) => {
    if (disposed) return;
    const unavailable = HUB_CHANNELS.filter(([ch]) => !subscribed.has(ch)).map(([, label]) => label).join(', ');
    if (appState.nativeRuntime) {
      if (unavailable !== hubUnavailable) {
        hubUnavailable = unavailable;
        if (unavailable) {
          console.error(`No se pudieron activar eventos en tiempo real: ${unavailable}`, details);
          appActions.pushToast(
            `Actualización en tiempo real no disponible para: ${unavailable}. Esos cambios pueden no reflejarse solos; reinicia la aplicación si persiste.`,
            'warn',
          );
        } else if (!journalUnavailable) {
          appActions.pushToast('Actualización en tiempo real recuperada', 'ok');
        }
      }
    } else {
      hubUnavailable = '';
    }
  };

  const suscribirHub = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (retry) return retry;
    const toStart = HUB_CHANNELS.filter(([ch]) => !subscribed.has(ch) && !inFlight.has(ch));
    if (!toStart.length) {
      actualizarAvisoHub();
      return Promise.resolve();
    }

    let batchDone = false;
    retry = (async () => {
      let details: unknown = null;
      try {
        const { listen } = await import('@tauri-apps/api/event');
        if (disposed) return;
        const batch: Promise<void>[] = [];
        for (const [ch, , fn] of toStart) {
          inFlight.add(ch);
          const p = listen(ch, (ev) => { if (!disposed) fn(ev); }).then(
            (unlisten) => {
              inFlight.delete(ch);
              if (disposed) { safeUnlisten(unlisten); return; }
              subscribed.add(ch);
              ownUnlisteners.push(unlisten);
              if (batchDone) actualizarAvisoHub();
            },
            (err) => {
              inFlight.delete(ch);
              details ??= err;
            },
          );
          batch.push(waitOrTimeout(p));
        }
        await Promise.all(batch);
      } catch (err) {
        details = err;
      }
      batchDone = true;
      retry = null;
      actualizarAvisoHub(details);
    })().finally(() => { retry = null; });
    return retry;
  };

  const onFocus = () => {
    void (async () => {
      if (hubUnavailable) await suscribirHub();
      await iniciarDiarios();
    })();
  };
  window.addEventListener('focus', onFocus);
  ownUnlisteners.push(() => window.removeEventListener('focus', onFocus));

  await iniciarDiarios();
  await suscribirHub();
  if (disposed) return dispose;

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

  return dispose;
}
