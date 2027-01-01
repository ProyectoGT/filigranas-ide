// Pulso global compacto en la columna izquierda, encima de Ajustes (RF-10, UX-35, UX-43).
// Reutiliza exclusivamente fuentes y acciones canónicas existentes, sin store paralelo ni polling.
import { For, Show, createMemo, createSignal, onCleanup } from 'solid-js';
import { appState } from '../../app/store';
import { controlActions, controlState, globallyPaused } from '../../app/control/controlStore';
import type { App } from '../store';
import {
  projectPulso,
  type PulsoProjection,
  type PulsoThread,
  type PulsoRequestItem,
} from '../data/pulso';
import { Icon } from '../ui/Icon';
import { combo } from '../ui/WindowChrome';


const [pulsoSource, setPulsoSource] = createSignal<{
  projection: () => PulsoProjection;
  openRequest: (item: PulsoRequestItem) => void;
  openSession: (item: PulsoThread) => void;
  real: boolean;
} | null>(null);
export const controlPulso = () => pulsoSource();

export function connectPulso(a: App) {
  const pulso = createMemo(() => {
    const rawAttention = a.attention();
    const attention = rawAttention.map(x => ({
      id: x.id,
      sessionId: x.sessionId,
      projectId: x.projectId,
      kind: x.kind,
      title: x.title,
      detail: x.detail,
      requestId: x.requestId,
      hasCustomOpen: typeof (x as { open?: unknown }).open === 'function',
    }));

    if (!a.real) {
      return projectPulso({
        projects: a.w.projects.map(pr => ({ id: pr.id, name: pr.name })),
        activeProject: a.projectId(),
        sessions: a.w.sessions.map(s => ({
          id: s.id,
          projectId: s.projectId,
          title: s.title,
          agent: s.agent,
          state: s.state,
          parentId: s.parentId,
          pending: s.pending,
        })),
        attention,
      });
    }

    // Lectura reactiva de fuentes globales del núcleo (sin crear stores ni polling).
    const coreSessions = Object.values(appState.sessions).map(s => ({
      id: s.id,
      project: s.project,
      engine: s.engine,
      role: s.skillRole,
      title: s.title || s.task || `Sesión #${s.id}`,
      paused: s.paused,
      status: s.status,
    }));

    const permissionsBySession: Record<string, { requestId: string; toolName: string; summary: string }[]> = {};
    for (const [sid, list] of Object.entries(appState.permissionsBySession)) {
      if (list?.length) {
        permissionsBySession[sid] = list.map(perm => ({
          requestId: perm.requestId,
          toolName: perm.toolName,
          summary: perm.summary,
        }));
      }
    }

    const sendErrBySession: Record<string, boolean> = {};
    for (const [sid, flag] of Object.entries(appState.sendErrBySession)) {
      if (flag) sendErrBySession[sid] = true;
    }

    const streamingBySession: Record<string, boolean> = {};
    for (const [sid, flag] of Object.entries(appState.streamingBySession)) {
      if (flag) streamingBySession[sid] = true;
    }

    const recentSessions = appState.recentSessions.map(r => ({
      project: r.project,
      sessionId: r.sessionId,
      isPm: r.isPm,
      name: r.sessionId !== null ? `Sesión #${r.sessionId}` : r.name,
      engine: r.engine,
      closed: r.closed,
      paused: r.paused,
      running: r.running,
      lastOutcome: r.lastOutcome,
      lastActiveMs: r.lastActiveMs,
    }));

    return projectPulso({
      projects: a.w.projects.map(pr => ({ id: pr.id, name: pr.name })),
      activeProject: a.projectId(),
      sessions: a.w.sessions.map(s => ({
        id: s.id,
        projectId: s.projectId,
        title: s.title,
        agent: s.agent,
        state: s.state,
        parentId: s.parentId,
        pending: s.pending,
      })),
      attention,
      coreSessions,
      recentSessions,
      permissionsBySession,
      sendErrBySession,
      streamingBySession,
      halted: appState.halt,
      automationsPaused: globallyPaused(),
    });
  });

  // Navegación estrictamente de lectura: abre el dueño sin resolver permisos ni mutar recursos.
  const openRequest = (item: PulsoRequestItem) => {
    const raw = item.attentionId ? a.attention().find(x => x.id === item.attentionId) : undefined;
    const external = raw as { open?: () => void } | undefined;
    if (external?.open) {
      external.open();
      return;
    }
    if (item.kind === 'proposal') {
      if (item.projectId) a.setProject(item.projectId);
      a.openTool('brain');
      return;
    }
    if (item.sessionId) {
      void a.openSession(item.sessionId, item.projectId);
      return;
    }
    if (item.projectId) {
      a.setProject(item.projectId);
    }
  };

  const source = { projection: pulso, openRequest, openSession: (item: PulsoThread) => {
    void a.openSession(item.sessionId, item.projectId);
  }, real: a.real };
  setPulsoSource(source);
  onCleanup(() => { if (pulsoSource() === source) setPulsoSource(null); });
  return pulso;
}

export const stopUnconfirmed = () => controlState.killSwitchReport?.tone === 'error' ||
  (controlState.automationStatus?.halted === true && !controlState.haltConfirmed && !controlState.killSwitchBusy);
export const allStopped = () => controlState.automationStatus?.halted === true && controlState.haltConfirmed &&
  !stopUnconfirmed();

export function threadRunning(thread: PulsoThread) {
  return !allStopped() && (thread.running || controlState.haltDetails.unconfirmed.includes(Number(thread.sessionId)));
}

export function ThreadWave(p: { project: string; index: number; running: boolean; small?: boolean }) {
  const height = p.small ? 16 : 26;
  const length = p.small ? 34 : 60;
  const amplitude = height * .72;
  const d = `M${-length} ${height / 2}` + `q${length / 4} ${-amplitude} ${length / 2} 0t${length / 2} 0`.repeat(36);
  const hue = () => [...p.project].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) % 360, 0);
  return (
    <svg class="pulso-wave" classList={{ quiet: !p.running }} height={height} aria-hidden="true"
      style={{ '--wave-hue': hue(), '--wave-speed': `${2.6 + (p.index % 6) * .55}s`, '--wave-length': `${length}px` }}>
      <g><path d={d} /></g>
    </svg>
  );
}

export function Pulso() {
  const threads = () => controlPulso()?.projection().threads ?? [];
  const thread = (id: string) => threads().find(item => item.sessionId === id)!;
  const running = () => threads().filter(threadRunning).length;
  const pending = () => controlPulso()?.projection().requests.filter(item => item.kind !== 'paused').length ?? 0;
  const description = () => allStopped() ? 'Todo parado' : stopUnconfirmed() ? 'La parada no está confirmada' :
    running() || pending() ? [running() && `${running()} en marcha`, pending() && `${pending()} te ${pending() === 1 ? 'espera' : 'esperan'}`].filter(Boolean).join(', ') : 'En calma';
  return (
    <button type="button" class="pulso" id="control-surface-trigger" data-pulso-running={running()} data-pulso-pending={pending()}
      aria-label={`Control: ${description()}`} aria-expanded={controlState.open} aria-haspopup="dialog"
      aria-controls="filigranas-control-surface" title={`Control · ${combo('⇧C')}`} data-n="Control" data-k={combo('⇧C')}
      onClick={() => controlActions.toggle(appState.activeProject)}>
      <span class="pulso-waves" aria-hidden="true">
        <For each={threads().map(item => item.sessionId)}>
          {(id, i) => <ThreadWave project={thread(id).projectId} index={i()} running={threadRunning(thread(id))} small />}
        </For>
      </span>
      <Show when={running()}><span>{running()}</span></Show>
      <Show when={pending()}><span class="pulso-pending"><Icon name="bell" size={13} />{pending()}</span></Show>
    </button>
  );
}
