// Pulso global compacto en la columna izquierda, encima de Ajustes (RF-10, UX-35, UX-43).
// Reutiliza exclusivamente fuentes y acciones canónicas existentes, sin store paralelo ni polling.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { appActions, appState } from '../../app/store';
import { controlActions, globallyPaused } from '../../app/control/controlStore';
import type { App } from '../store';
import {
  projectPulso,
  type PulsoActivityItem,
  type PulsoRequestItem,
} from '../data/pulso';
import './Pulso.css';

const COMPACT_LIMIT = 4;

export function Pulso(p: { app: App }) {
  const a = p.app;
  const [expanded, setExpanded] = createSignal(false);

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

  const visibleRequests = createMemo(() => {
    const all = pulso().requests;
    return expanded() ? all : all.slice(0, COMPACT_LIMIT);
  });

  const visibleActivity = createMemo(() => {
    const all = pulso().activity;
    const rem = Math.max(1, COMPACT_LIMIT - visibleRequests().length);
    return expanded() ? all : all.slice(0, rem);
  });

  const hiddenCount = createMemo(() => {
    const d = pulso();
    return (d.requests.length - visibleRequests().length) + (d.activity.length - visibleActivity().length);
  });

  const statusText = createMemo(() => {
    const d = pulso();
    if (d.halted) return 'Detenido · nuevos efectos bloqueados';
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
    if (d.runningCount > 0) return 'running';
    if (d.automationsPaused) return 'paused';
    return '';
  });

  const badge = createMemo(() => {
    const d = pulso();
    if (d.pendingCount > 0) {
      const hasBad = d.requests.some(r => r.tone === 'bad');
      return {
        tone: hasBad ? 'bad' : 'warn',
        text: `${d.pendingCount} ${d.pendingCount === 1 ? 'pendiente' : 'pendientes'}`,
      };
    }
    if (d.halted) return { tone: 'bad', text: 'Detenido' };
    if (d.automationsPaused) return { tone: 'paused', text: 'En pausa' };
    return null;
  });

  return (
    <section class="pulso" aria-label="Pulso global" data-pulso-pending={pulso().pendingCount} data-pulso-running={pulso().runningCount}>
      <div class="pulso-head">
        <svg class="ico pulso-ico" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M1.5 8.5h2.7l1.8-4.5 2.5 8 1.8-4.5 1.2 1h3" />
        </svg>
        <span class="pulso-title">Pulso</span>
        <span class="pulso-spacer" />
        <Show when={badge()}>{b => (
          <span class={`pulso-badge ${b().tone}`} aria-live="polite">{b().text}</span>
        )}</Show>
      </div>

      <Show when={visibleRequests().length > 0 || visibleActivity().length > 0}>
        <ul class="pulso-list" aria-label="Actividad y solicitudes de Pulso">
          <For each={visibleRequests()}>{item => (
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

          <For each={visibleActivity()}>{item => (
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
        <span class={`pulso-dot ${statusTone()}`} aria-hidden="true" />
        <span class="pulso-foot-text">{statusText()}</span>
        <Show when={hiddenCount() > 0 || expanded()}>
          <button
            type="button"
            class="pulso-toggle"
            aria-expanded={expanded()}
            onClick={() => setExpanded(v => !v)}
          >
            {expanded() ? 'Menos' : `+${hiddenCount()}`}
          </button>
        </Show>
      </div>

      <Show when={a.real}>
        <div class="pulso-actions" role="group" aria-label="Controles globales de Pulso">
          <button
            type="button"
            class={'pulso-act' + (appState.halt ? ' on-solid' : ' danger')}
            data-pulso-halt={appState.halt ? 'on' : 'off'}
            aria-pressed={appState.halt}
            title={appState.halt ? 'Reanudar nuevos efectos en todos los proyectos' : 'Pausa todas las sesiones en marcha y bloquea nuevos efectos'}
            onClick={() => appActions.toggleHalt()}
          >
            {appState.halt ? 'Reanudar' : 'Detener todo'}
          </button>
          <button
            type="button"
            class={'pulso-act' + (globallyPaused() ? ' on' : '')}
            data-pulso-pause={globallyPaused() ? 'on' : 'off'}
            aria-pressed={globallyPaused()}
            title={globallyPaused() ? 'Reanudar automatizaciones en todos los proyectos' : 'Pausa global de automatizaciones en todos los proyectos'}
            onClick={() => controlActions.togglePause(appState.activeProject)}
          >
            {globallyPaused() ? 'Reanudar auto.' : 'Pausa global'}
          </button>
        </div>
      </Show>
    </section>
  );
}
