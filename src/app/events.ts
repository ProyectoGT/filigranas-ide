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

function listenWithTimeout(promise: Promise<() => void>): Promise<() => void> {
  let done = false;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { done = true; reject(new Error('tiempo de espera agotado')); }, LISTEN_TIMEOUT_MS);
    promise.then(
      (unlisten) => {
        clearTimeout(timer);
        if (done) { try { unlisten(); } catch {} return; }
        done = true;
        resolve(unlisten);
      },
      (err) => { clearTimeout(timer); if (!done) { done = true; reject(err); } },
    );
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
  let disposed = false;
  const subscribed = new Set<string>();
  let retry: Promise<void> | null = null;

  const suscribirHub = (): Promise<void> => {
    if (retry) return retry;
    const pending = HUB_CHANNELS.filter(([ch]) => !subscribed.has(ch));
    if (!pending.length) return Promise.resolve();

    retry = (async () => {
      let failed: string[] = [];
      let details: unknown = null;
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const results = await Promise.allSettled(pending.map(([ch, , fn]) => listenWithTimeout(listen(ch, fn))));
        if (disposed) {
          for (const r of results) if (r.status === 'fulfilled') { try { r.value(); } catch {} }
          return;
        }
        results.forEach((r, i) => {
          const [ch, label] = pending[i];
          if (r.status === 'fulfilled') { subscribed.add(ch); unlisteners.push(r.value); }
          else failed.push(label);
        });
        if (failed.length) details = results;
      } catch (err) {
        if (disposed) return;
        failed = pending.map(([, label]) => label);
        details = err;
      }

      const unavailable = failed.join(', ');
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
  unlisteners.push(() => window.removeEventListener('focus', onFocus));

  await iniciarDiarios();
  await suscribirHub();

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
    disposed = true;
    hubUnavailable = '';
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
