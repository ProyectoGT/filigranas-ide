// Explorador contextual Contraluz VI (232px, oculto automáticamente en modo Focus).
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { appActions, appState } from '../store';
import { chatPanes } from '../../chatPanels';
import { Icon, ProviderLogo } from './Icons';

export const Sidebar: Component = () => {
  const [filter, setFilter] = createSignal('');
  const [newEngine, setNewEngine] = createSignal('claude');

  const sessionList = createMemo(() => {
    const q = filter().trim().toLowerCase();
    const list = Object.values(appState.sessions);
    if (!q) return list;
    return list.filter(
      (s) =>
        (s.name ?? '').toLowerCase().includes(q) ||
        (s.engine ?? '').toLowerCase().includes(q) ||
        String(s.id).includes(q),
    );
  });

  const filteredProjects = createMemo(() => {
    const q = filter().trim().toLowerCase();
    const list = appState.projects.filter((p) => !p.archived);
    if (!q) return list;
    return list.filter((p) => p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q));
  });

  const filteredPlans = createMemo(() => {
    const q = filter().trim().toLowerCase();
    if (!q) return appState.plans;
    return appState.plans.filter((pl) => pl.title.toLowerCase().includes(q));
  });

  const openSessionIds = createMemo(() => {
    const ids = new Set<string>();
    for (const p of chatPanes(appState.chatLayout.root)) {
      if (p.session) ids.add(p.session);
    }
    return ids;
  });

  return (
    <aside class="sidebar glass" aria-label="Explorador contextual" hidden={appState.focusMode || appState.destination === 'inicio' || appState.destination === 'ajustes'}>
      <div class="sb-head">
        <span class="sb-title">
          {appState.destination === 'workbench'
            ? 'Sesiones'
            : appState.destination === 'actividad'
              ? 'Flow & Planes'
              : appState.destination === 'brain'
                ? 'Memoria Brain'
                : appState.destination === 'ajustes'
                  ? 'Preferencias'
                  : 'Proyectos'}
        </span>
        <Show when={appState.destination === 'workbench' || appState.destination === 'inicio'}>
          <div class="row-actions">
            <label class="sr" for="sb-engine">Motor nueva sesión</label>
            <select
              id="sb-engine"
              class="tb-select mono"
              value={newEngine()}
              onChange={(e) => setNewEngine(e.currentTarget.value)}
            >
              <option value="claude">claude</option>
              <option value="codex">codex</option>
              <option value="gemini">gemini</option>
              <option value="opencode">opencode</option>
            </select>
            <button
              type="button"
              class="icon-btn"
              title={`Nueva sesión (${newEngine()})`}
              aria-label="Nueva sesión"
              onClick={() => void appActions.createSession(newEngine())}
            >
              <Icon name="plus" size={14} />
            </button>
          </div>
        </Show>
      </div>

      <div class="sb-search">
        <Icon name="search" size={13} />
        <input
          type="search"
          class="sb-input"
          placeholder="Filtrar…"
          aria-label="Filtrar elementos del explorador"
          value={filter()}
          onInput={(e) => setFilter(e.currentTarget.value)}
        />
      </div>

      <div class="sb-body">
        <Show when={appState.destination === 'inicio'}>
          <div class="sb-section">
            <div class="sb-label">Espacio de trabajo</div>
            <For each={filteredProjects()}>
              {(proj) => (
                <button
                  type="button"
                  class={`sb-row ${appState.activeProject === proj.path ? 'on' : ''}`}
                  onClick={() => void appActions.selectProject(proj.path)}
                >
                  <Icon name="folder" size={14} />
                  <span class="sb-row-text">{proj.name}</span>
                </button>
              )}
            </For>
          </div>
        </Show>

        <Show when={appState.destination === 'workbench'}>
          <div class="sb-section">
            <div class="sb-label">Conversaciones ({sessionList().length})</div>
            <Show
              when={sessionList().length > 0}
              fallback={
                <div class="sb-empty">
                  <p>Sin sesiones abiertas en este proyecto.</p>
                  <button
                    type="button"
                    class="btn primary"
                    onClick={() => void appActions.createSession('claude')}
                  >
                    Iniciar conversación
                  </button>
                </div>
              }
            >
              <For each={sessionList()}>
                {(sess) => {
                  const sid = String(sess.id);
                  const isOpen = () => openSessionIds().has(sid);
                  const isStreaming = () => Boolean(appState.streamingBySession[sid]);
                  const permCount = () => (appState.permissionsBySession[sid] ?? []).length;
                  return (
                    <button
                      type="button"
                      class={`sb-row ${isOpen() ? 'on' : ''}`}
                      onClick={() => appActions.openSessionInWorkbench(sid)}
                    >
                      <span
                        class={`led ${isStreaming() ? 'run' : permCount() > 0 ? 'dec' : 'ok'}`}
                        aria-hidden="true"
                      />
                      <ProviderLogo provider={sess.engine} size={13} />
                      <span class="sb-row-text">{sess.name || `Sesión #${sess.id}`}</span>
                      <span class="sb-meta mono">{sess.engine}</span>
                    </button>
                  );
                }}
              </For>
            </Show>
          </div>
        </Show>

        <Show when={appState.destination === 'actividad'}>
          <div class="sb-section">
            <div class="sb-label">Planes ({appState.plans.length})</div>
            <For each={filteredPlans()}>
              {(plan) => (
                <div class="sb-row static">
                  <Icon name="activity" size={14} />
                  <span class="sb-row-text">{plan.title}</span>
                  <span class="sb-meta mono">
                    {plan.progress.done}/{plan.progress.total}
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={appState.destination === 'brain'}>
          <div class="sb-section">
            <div class="sb-label">Resumen</div>
            <div class="sb-row static">
              <Icon name="brain" size={14} />
              <span class="sb-row-text">Recuerdos activos</span>
              <span class="sb-meta mono">{appState.brainEntries.length}</span>
            </div>
            <div class="sb-row static">
              <Icon name="spark" size={14} />
              <span class="sb-row-text">Inferencias pendientes</span>
              <span class="sb-meta mono">{appState.brainInferences.length}</span>
            </div>
          </div>
        </Show>

        <Show when={appState.destination === 'ajustes'}>
          <div class="sb-section">
            <div class="sb-label">Secciones</div>
            <div class="sb-row static"><span class="sb-row-text">Apariencia y Contraluz VI</span></div>
            <div class="sb-row static"><span class="sb-row-text">Espacio de trabajo y Focus</span></div>
            <div class="sb-row static"><span class="sb-row-text">Motores y proveedores</span></div>
            <div class="sb-row static"><span class="sb-row-text">Jev (solo lectura H2)</span></div>
            <div class="sb-row static"><span class="sb-row-text">Diagnóstico y contratos</span></div>
          </div>
        </Show>
      </div>
    </aside>
  );
};
