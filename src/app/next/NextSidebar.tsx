// Explorador izquierdo Filigranas Next (.side · 248px):
// Proyectos, sesiones y subsesiones reales con estado en vivo y pie de agentes activos.
import { For, Show, createMemo, type Component } from 'solid-js';
import { chatPanes } from '../../chatPanels';
import { appActions, appState } from '../store';
import { NextIcon } from './NextIcons';

export interface NextSidebarProps {
  onOpenModule: (mod: string) => void;
}

export const NextSidebar: Component<NextSidebarProps> = (props) => {
  const activeProjects = createMemo(() => appState.projects.filter((p) => !p.archived));

  const activeSessionId = createMemo(() => {
    const panes = chatPanes(appState.chatLayout.root);
    const active = panes.find((p) => p.key === appState.chatLayout.active) ?? panes[0];
    return active?.session ?? null;
  });

  const sessionsList = createMemo(() => Object.values(appState.sessions));

  const runningCount = createMemo(
    () => Object.values(appState.streamingBySession).filter(Boolean).length,
  );

  const sessionStateMark = (sid: string) => {
    if (appState.streamingBySession[sid]) return 'mark-running';
    if ((appState.permissionsBySession[sid]?.length ?? 0) > 0) return 'mark-waiting';
    if (appState.sendErrBySession[sid]) return 'mark-error';
    return '';
  };

  return (
    <aside class="side" aria-label="Proyectos y sesiones">
      <div class="side-head" data-tauri-drag-region>
        <span class="wordmark">filigranas</span>
        <button
          type="button"
          class="ghost"
          title="Nueva sesión"
          aria-label="Nueva sesión"
          onClick={() => void appActions.createSession('claude')}
        >
          <NextIcon name="plus" size={16} />
        </button>
      </div>

      <div class="side-list">
        <Show
          when={activeProjects().length > 0}
          fallback={
            <div style={{ padding: '12px 8px', color: 'var(--ink3)', 'font-size': '13px' }}>
              Sin proyectos registrados todavía.
            </div>
          }
        >
          <For each={activeProjects()}>
            {(proj) => {
              const isCurrent = () => appState.activeProject === proj.path;
              const projRunning = () =>
                isCurrent()
                  ? sessionsList().filter((s) => appState.streamingBySession[String(s.id)]).length
                  : 0;
              return (
                <div class="proj">
                  <button
                    type="button"
                    class={`proj-name ${isCurrent() ? 'active' : ''}`}
                    onClick={() => void appActions.selectProject(proj.path)}
                  >
                    <span>{proj.name}</span>
                    <Show when={projRunning() > 0}>
                      <span class="count">{projRunning()}</span>
                    </Show>
                  </button>

                  <Show when={isCurrent()}>
                    <For each={sessionsList()}>
                      {(sess) => {
                        const sid = String(sess.id);
                        const isSel = () => activeSessionId() === sid;
                        const isSub = () => Boolean(sess.parentSession);
                        return (
                          <button
                            type="button"
                            class={`sess ${isSel() ? 'on' : ''} ${isSub() ? 'sub' : ''}`}
                            onClick={() => appActions.openSessionInWorkbench(sid)}
                          >
                            <span class={`mark ${sessionStateMark(sid)}`} aria-hidden="true" />
                            <span class="sess-title">{sess.name || sess.title || `Sesión #${sess.id}`}</span>
                            <span class="sess-meta">{sess.engine}</span>
                          </button>
                        );
                      }}
                    </For>
                  </Show>
                </div>
              );
            }}
          </For>
        </Show>
      </div>

      <div class="side-foot">
        <button
          type="button"
          class="ghost wide"
          title="Equipo y agentes activos"
          onClick={() => props.onOpenModule('equipo')}
        >
          <NextIcon name="equipo" size={15} />
          <span>
            {runningCount() === 0
              ? 'Equipo en reposo'
              : runningCount() === 1
                ? '1 agente en marcha'
                : `${runningCount()} agentes en marcha`}
          </span>
        </button>

        <button
          type="button"
          class="ghost"
          title="Ajustes (⌘,)"
          aria-label="Ajustes"
          onClick={() => props.onOpenModule('ajustes')}
        >
          <NextIcon name="settings" size={15} />
        </button>
      </div>
    </aside>
  );
};
