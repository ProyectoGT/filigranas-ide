// Vista Inicio · Contraluz VI (cabecera editorial con Instrument Serif + Geist,
// retomada inmediata, cola «Te esperan», tarjetas de proyectos y Pulso Jev solo lectura).
import { For, Show, createMemo, type Component } from 'solid-js';
import { JevPulsoPanel } from '../../ui/components/JevPulsoPanel';
import { projectDecisionsToPulso } from '../../ui/jevContracts';
import { appActions, appState } from '../store';
import { diaDelAno, fechaLarga, hace } from '../domain/formatters';
import { Icon } from '../components/Icons';

export const InicioView: Component = () => {
  const todayLabel = () => `${fechaLarga()} · día ${diaDelAno()}`;

  const primaryRecent = createMemo(() => appState.recentSessions[0] ?? null);

  const attentionItems = createMemo(() => {
    const perms = Object.values(appState.permissionsBySession).flat();
    return {
      perms,
      inferences: appState.brainInferences,
    };
  });

  return (
    <section class="view inicio-view" aria-label="Inicio">
      <header class="masthead">
        <div>
          <p class="masthead-date mono">{todayLabel()}</p>
          <h1 class="masthead-title">Filigranas</h1>
          <p class="masthead-sub">
            Taller de ingeniería y diálogo con agentes · Contraluz VI
          </p>
        </div>
        <div class="masthead-actions">
          <button
            type="button"
            class="btn primary"
            onClick={() => void appActions.createSession('claude')}
          >
            <Icon name="plus" size={14} />
            <span>Nueva sesión</span>
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => appActions.setDestination('workbench')}
          >
            <Icon name="workbench" size={14} />
            <span>Abrir Workbench</span>
          </button>
        </div>
      </header>

      <div class="inicio-grid">
        {/* Retomar inmediatamente */}
        <article class="card hero-card">
          <div class="card-head">
            <span class="card-kicker mono">RETOMAR</span>
            <Show when={primaryRecent()}>
              {(r) => <span class="mono muted">{hace(r().lastActiveMs)}</span>}
            </Show>
          </div>
          <Show
            when={primaryRecent()}
            fallback={
              <div class="empty-block">
                <p>No hay sesiones recientes todavía. Crea tu primera conversación en el proyecto activo.</p>
                <button
                  type="button"
                  class="btn primary"
                  onClick={() => void appActions.createSession('claude')}
                >
                  Empezar en Workbench
                </button>
              </div>
            }
          >
            {(rec) => (
              <div class="resume-body">
                <h2 class="resume-title">{rec().name || 'Conversación reciente'}</h2>
                <p class="muted">
                  {rec().project.split('/').pop()} · {rec().engine}
                  {rec().branch ? ` · ${rec().branch}` : ''}
                </p>
                <div class="resume-actions">
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => {
                      const target = rec();
                      void appActions.selectProject(target.project).then(() => {
                        if (target.sessionId != null) {
                          appActions.openSessionInWorkbench(String(target.sessionId));
                        } else {
                          appActions.setDestination('workbench');
                        }
                      });
                    }}
                  >
                    Continuar sesión
                  </button>
                </div>
              </div>
            )}
          </Show>
        </article>

        {/* Te esperan */}
        <article class="card">
          <div class="card-head">
            <span class="card-kicker mono">TE ESPERAN</span>
            <span class="mono muted">
              {attentionItems().perms.length + attentionItems().inferences.length}
            </span>
          </div>
          <Show
            when={attentionItems().perms.length > 0 || attentionItems().inferences.length > 0}
            fallback={<p class="muted">Todo despejado. Sin permisos ni inferencias pendientes.</p>}
          >
            <div class="stack-sm">
              <For each={attentionItems().perms}>
                {(perm) => (
                  <div class="attn-row">
                    <span class="led dec" />
                    <div class="attn-text">
                      <strong>Permiso: {perm.toolName}</strong>
                      <span class="muted">Sesión #{perm.sessionId} · {perm.receivedAt}</span>
                    </div>
                    <button
                      type="button"
                      class="btn"
                      onClick={() => appActions.openSessionInWorkbench(perm.sessionId)}
                    >
                      Revisar
                    </button>
                  </div>
                )}
              </For>
              <For each={attentionItems().inferences.slice(0, 3)}>
                {(inf) => (
                  <div class="attn-row">
                    <span class="led new" />
                    <div class="attn-text">
                      <strong>Brain: {inf.draft.title}</strong>
                      <span class="muted">Pendiente de aprobar</span>
                    </div>
                    <button
                      type="button"
                      class="btn"
                      onClick={() => appActions.setDestination('brain')}
                    >
                      Decidir
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </article>
      </div>

      {/* Proyectos */}
      <section class="section-block" aria-label="Proyectos">
        <div class="section-head">
          <h2>Proyectos ({appState.projects.filter((p) => !p.archived).length})</h2>
        </div>
        <div class="projects-grid">
          <For each={appState.projects.filter((p) => !p.archived)}>
            {(proj) => {
              const summary = () => appState.homeSummaries.find((s) => s.path === proj.path);
              const active = () => appState.activeProject === proj.path;
              return (
                <button
                  type="button"
                  class={`card project-card ${active() ? 'active' : ''}`}
                  onClick={() => {
                    void appActions.selectProject(proj.path);
                    appActions.setDestination('workbench');
                  }}
                >
                  <div class="card-head">
                    <strong>{proj.name}</strong>
                    <Show when={summary()?.branch}>
                      <span class="branch-pill mono">{summary()?.branch}</span>
                    </Show>
                  </div>
                  <p class="muted mono project-path">{proj.path}</p>
                  <div class="project-stats mono">
                    <span>{summary()?.sessions?.length ?? 0} sesiones</span>
                    <span>{summary()?.tasks?.length ?? 0} tareas</span>
                  </div>
                </button>
              );
            }}
          </For>
        </div>
      </section>

      {/* Actividad reciente y Pulso H3 solo-lectura */}
      <div class="inicio-grid">
        <article class="card">
          <div class="card-head">
            <span class="card-kicker mono">ACTIVIDAD RECIENTE</span>
            <button
              type="button"
              class="link-btn"
              onClick={() => appActions.setDestination('actividad')}
            >
              Ver Flow →
            </button>
          </div>
          <Show
            when={appState.homeActivity.length > 0}
            fallback={<p class="muted">Aún no hay actividad registrada.</p>}
          >
            <div class="stack-sm">
              <For each={appState.homeActivity.slice(0, 6)}>
                {(item) => (
                  <div class="activity-row">
                    <span class={`led ${item.kind.includes('failed') ? 'bad' : 'ok'}`} />
                    <div class="activity-main">
                      <strong>{item.title}</strong>
                      <Show when={item.detail}>
                        <span class="muted">{item.detail}</span>
                      </Show>
                    </div>
                    <span class="mono muted">{hace(item.timestampMs)}</span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </article>

        <article class="card">
          <JevPulsoPanel
            encargos={[]}
            pulso={projectDecisionsToPulso(appState.jevDecisions, 8)}
          />
        </article>
      </div>
    </section>
  );
};
