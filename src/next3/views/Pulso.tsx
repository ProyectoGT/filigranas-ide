// Pulso global compacto en la columna izquierda, encima de Ajustes (RF-10, UX-35, UX-43).
// Reutiliza exclusivamente fuentes y acciones canónicas existentes, sin store paralelo ni polling.
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { appActions, appState } from '../../app/store';
import { controlActions, globallyPaused } from '../../app/control/controlStore';
import type { App } from '../store';
import {
  projectPulso,
  type PulsoActivityItem,
  type PulsoRequestItem,
} from '../data/pulso';
import './Pulso.css';


export function Pulso(p: { app: App }) {
  const a = p.app;
  const [expanded, setExpanded] = createSignal(false);
  const [armed, setArmed] = createSignal(false);
  let armTimer: ReturnType<typeof setTimeout> | undefined;
  const disarm = () => {
    clearTimeout(armTimer);
    setArmed(false);
  };
  onCleanup(disarm);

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
      name: s.name,
      title: s.title,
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
      name: r.name,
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

  const openActivity = (item: PulsoActivityItem) => {
    void a.openSession(item.sessionId, item.projectId);
  };

  const total = createMemo(() => pulso().requests.length + pulso().activity.length);

  const statusText = createMemo(() => {
    const d = pulso();
    if (d.halted) return 'Detenido · envíos bloqueados';
    // Lo que espera por ti va delante de lo que está en marcha.
    if (d.pendingCount > 0) {
      const pend = d.pendingCount === 1 ? '1 pendiente' : `${d.pendingCount} pendientes`;
      return d.runningCount > 0 ? `${pend} · ${d.runningCount} en ejecución` : pend;
    }
    if (d.runningCount > 0) {
      const ses = d.runningCount === 1 ? '1 en ejecución' : `${d.runningCount} en ejecución`;
      const prj = d.activeProjectCount === 1 ? '1 proyecto' : `${d.activeProjectCount} proyectos`;
      return `${ses} · ${prj}`;
    }
    if (d.automationsPaused) return 'Automatizaciones en pausa';
    return 'Sin actividad';
  });

  const statusTone = createMemo(() => {
    const d = pulso();
    if (d.halted) return 'bad';
    if (d.requests.some(r => r.tone === 'bad')) return 'bad';
    if (d.pendingCount > 0) return 'waiting';
    if (d.runningCount > 0) return 'running';
    if (d.automationsPaused) return 'paused';
    return '';
  });

  createEffect(() => {
    if (appState.halt || pulso().runningCount === 0) disarm();
  });

  function stopAll() {
    if (appState.halt || armed()) {
      disarm();
      void appActions.toggleHalt();
    } else {
      setArmed(true);
      armTimer = setTimeout(disarm, 3000);
    }
  }

  return (
    <section class="pulso" aria-label="Pulso global" data-pulso-pending={pulso().pendingCount} data-pulso-running={pulso().runningCount}>
      <Show when={expanded() && total() > 0}>
        <ul class="pulso-list" aria-label="Actividad y solicitudes de Pulso">
          <For each={pulso().requests}>{item => (
            <li class="pulso-li">
              <button
                type="button"
                class="pulso-item"
                data-pulso-kind={item.kind}
                data-pulso-project={item.projectId}
                data-pulso-session={item.sessionId ?? ''}
                title={`${item.projectName} · ${item.kindLabel}: ${item.title}${item.detail ? ` (${item.detail})` : ''}`}
                aria-label={`${item.projectName}, ${item.kindLabel}: ${item.title}`}
                onClick={() => openRequest(item)}
              >
                <span class={`pulso-dot ${item.tone}`} aria-hidden="true" />
                <span class="pulso-item-text">{item.projectName} · {item.title}</span>
                <span class={`pulso-item-kind ${item.tone}`}>{item.kindLabel}</span>
              </button>
            </li>
          )}</For>

          <For each={pulso().activity}>{item => (
            <li class="pulso-li">
              <button
                type="button"
                class="pulso-item"
                data-pulso-kind="running"
                data-pulso-project={item.projectId}
                data-pulso-session={item.sessionId}
                title={`${item.projectName} · En ejecución: ${item.title}`}
                aria-label={`${item.projectName}, En ejecución: ${item.title}`}
                onClick={() => openActivity(item)}
              >
                <span class="pulso-dot running" aria-hidden="true" />
                <span class="pulso-item-text">{item.projectName} · {item.title}</span>
                <span class="pulso-item-kind running">Ejecutando</span>
              </button>
            </li>
          )}</For>
        </ul>
      </Show>

      <div class="pulso-foot" aria-live="polite">
        <button type="button" class="pulso-line" aria-expanded={expanded()} disabled={!total()} title={total() ? (expanded() ? 'Ocultar actividad' : 'Ver actividad') : undefined} onClick={() => setExpanded(v => !v)}>
          <span class={`pulso-dot ${statusTone()}`} aria-hidden="true" />
          <span class="pulso-foot-text">{statusText()}</span>
        </button>
        <Show when={a.real}>
          <button
            type="button"
            class="mini"
            classList={{ on: globallyPaused() }}
            data-pulso-pause={globallyPaused() ? 'on' : 'off'}
            aria-pressed={globallyPaused()}
            aria-label={globallyPaused() ? 'Reanudar automatizaciones' : 'Pausar automatizaciones'}
            title={globallyPaused() ? 'Reanudar automatizaciones en todos los proyectos' : 'Pausar automatizaciones en todos los proyectos'}
            onClick={() => controlActions.togglePause(appState.activeProject)}
          >
            <svg class="ico" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={globallyPaused() ? 'M5.5 3.5v9l7-4.5z' : 'M6 4v8M10 4v8'} /></svg>
          </button>
          {/* Detener solo existe cuando hay algo que detener, y pide un segundo clic. */}
          <Show when={appState.halt || pulso().runningCount > 0}>
            <button
              type="button"
              class="mini pulso-stop"
              classList={{ armed: armed(), on: appState.halt }}
              data-pulso-halt={appState.halt ? 'on' : 'off'}
              aria-pressed={appState.halt}
              disabled={appState.haltBusy}
              aria-label={appState.halt ? 'Reanudar' : armed() ? 'Confirmar: detener todas las sesiones' : 'Detener todas las sesiones'}
              title={appState.halt ? 'Reanudar en todos los proyectos' : 'Parar las sesiones, pausar las automatizaciones y bloquear envíos'}
              onClick={stopAll}
            >
              <Show when={!appState.halt && !armed()} fallback={<span>{appState.halt ? 'Reanudar' : '¿Detener todo?'}</span>}>
                <svg class="ico" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><rect x="4.5" y="4.5" width="7" height="7" rx="1.2" /></svg>
              </Show>
            </button>
          </Show>
        </Show>
      </div>
    </section>
  );
}
