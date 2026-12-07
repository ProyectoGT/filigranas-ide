// Explorador contextual Contraluz VI (especimen.js L656–728):
// - Workbench: Árbol de sesiones (padre/hija) + Ramas locales y remotas
// - Brain: Ámbito (proyectos) + Tipo (Todo/Decisiones/Notas/Referencias/Artefactos con contadores) + Estado
// - Actividad: Planes del proyecto
// Oculto automáticamente en Inicio, Ajustes y modo Focus.
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { appActions, appState, type AppState } from '../store';
import { chatPanes } from '../../chatPanels';
import { Icon, ProviderLogo } from './Icons';

const BRAIN_TYPES: { key: AppState['brainFilterType']; label: string }[] = [
  { key: 'Todos', label: 'Todo' },
  { key: 'Decisión', label: 'Decisiones' },
  { key: 'Nota', label: 'Notas' },
  { key: 'Referencia', label: 'Referencias' },
  { key: 'Artefacto', label: 'Artefactos' },
];

const BRAIN_STATES: AppState['brainFilterState'][] = [
  'Vigentes',
  'Propuestas',
  'Sustituidas',
  'Archivadas',
  'Todas',
];

export const Sidebar: Component = () => {
  const [filter, setFilter] = createSignal('');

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

  const activeProjects = createMemo(() => appState.projects.filter((p) => !p.archived));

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

  const countBrainType = (t: AppState['brainFilterType']) => {
    if (t === 'Todos') return appState.brainEntries.length;
    return appState.brainEntries.filter((b) => {
      if (t === 'Decisión') return b.kind === 'decision';
      if (t === 'Artefacto') return b.kind === 'evidence' || b.kind === 'outcome';
      if (t === 'Referencia') return b.kind === 'constraint' || b.kind === 'fact';
      return b.kind === 'preference';
    }).length;
  };

  return (
    <aside
      class="sidebar glass"
      aria-label="Explorador contextual"
      hidden={appState.focusMode || appState.destination === 'inicio' || appState.destination === 'ajustes'}
    >
      <div class="sb-head">
        <span class="sb-title">
          {appState.destination === 'workbench'
            ? 'Sesiones'
            : appState.destination === 'actividad'
              ? 'Actividad'
              : appState.destination === 'brain'
                ? 'Brain'
                : 'Proyectos'}
        </span>
        <Show when={appState.destination === 'workbench'}>
          <button
            type="button"
            class="icon-btn"
            title="Nueva sesión · ⌘N"
            aria-label="Nueva sesión"
            onClick={() => void appActions.createSession('claude')}
          >
            <Icon name="plus" size={14} />
          </button>
        </Show>
      </div>

      <Show when={appState.destination === 'workbench' || appState.destination === 'actividad'}>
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
      </Show>

      <div class="sb-body">
        {/* ═══ WORKBENCH: Sesiones (árbol) + Ramas locales y remotas ═══ */}
        <Show when={appState.destination === 'workbench'}>
          <div class="sb-section">
            <div class="sb-label">Sesiones ({sessionList().length})</div>
            <Show
              when={sessionList().length > 0}
              fallback={
                <div class="sb-empty">
                  <p>Aún no hay sesiones en este proyecto.</p>
                  <button
                    type="button"
                    class="btn sm primary"
                    onClick={() => void appActions.createSession('claude')}
                  >
                    <Icon name="plus" size={13} />
                    <span>Nueva sesión</span>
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
                  const isChild = () => Boolean(sess.parentSession);
                  return (
                    <button
                      type="button"
                      class={`sb-row ${isChild() ? 'sb-child' : ''} ${isOpen() ? 'on' : ''}`}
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

          <div class="sb-section" style={{ 'margin-top': '10px' }}>
            <div class="sb-label">Ramas</div>
            <div class="sb-row static">
              <Icon name="branch" size={13} />
              <span class="sb-row-text mono">{appState.gitStatus?.branch ?? 'local'}</span>
              <span class="sb-meta mono">Activa</span>
            </div>
          </div>
        </Show>

        {/* ═══ ACTIVIDAD: Plan + Vistas guardadas + Ramas (especimen.js L692–704) ═══ */}
        <Show when={appState.destination === 'actividad'}>
          <div class="sb-section">
            <div class="sb-label">Planes ({appState.plans.length})</div>
            <Show
              when={filteredPlans().length > 0}
              fallback={
                <div class="sb-row static">
                  <Icon name="activity" size={13} />
                  <span class="sb-row-text">Trabajo continuo</span>
                  <span class="sb-meta mono">{appState.tasks.length}</span>
                </div>
              }
            >
              <For each={filteredPlans()}>
                {(plan) => (
                  <div class="sb-row static on">
                    <Icon name="activity" size={14} />
                    <span class="sb-row-text">{plan.title}</span>
                    <span class="sb-meta mono">
                      {plan.progress.done}/{plan.progress.total}
                    </span>
                  </div>
                )}
              </For>
            </Show>
          </div>

          <div class="sb-section" style={{ 'margin-top': '10px' }}>
            <div class="sb-label">Vistas guardadas</div>
            {(
              [
                ['all', 'Todo el plan', appState.tasks.length],
                [
                  'pending',
                  'En espera',
                  appState.tasks.filter((t) => {
                    const s = (t.status ?? '').toLowerCase();
                    return s !== 'done' && s !== 'completed' && s !== 'running' && s !== 'in_progress' && s !== 'active';
                  }).length,
                ],
                [
                  'in_progress',
                  'En marcha',
                  appState.tasks.filter((t) => {
                    const s = (t.status ?? '').toLowerCase();
                    return s === 'running' || s === 'in_progress' || s === 'active';
                  }).length,
                ],
                [
                  'done',
                  'Cerradas',
                  appState.tasks.filter((t) => {
                    const s = (t.status ?? '').toLowerCase();
                    return s === 'done' || s === 'completed';
                  }).length,
                ],
              ] as [AppState['actividadFilter'], string, number][]
            ).map(([f, label, count]) => (
              <button
                type="button"
                class={`sb-row ${appState.actividadReading === 'trabajo' && appState.actividadFilter === f ? 'on' : ''}`}
                onClick={() => {
                  appActions.setActividadReading('trabajo');
                  appActions.setActividadFilter(f);
                }}
              >
                <span class="sb-row-text">{label}</span>
                <span class="sb-meta mono">{count}</span>
              </button>
            ))}
          </div>

          <div class="sb-section" style={{ 'margin-top': '10px' }}>
            <div class="sb-label">Entrega y ramas</div>
            <button
              type="button"
              class={`sb-row ${appState.actividadReading === 'cambios' ? 'on' : ''}`}
              onClick={() => appActions.setActividadReading('cambios')}
            >
              <Icon name="branch" size={13} />
              <span class="sb-row-text mono">{appState.gitStatus?.branch ?? 'local'}</span>
              <span class="sb-meta mono">
                {(appState.gitStatus?.changes?.length ?? 0) > 0
                  ? `${appState.gitStatus?.changes.length} chg`
                  : 'limpia'}
              </span>
            </button>
          </div>
        </Show>

        {/* ═══ BRAIN: Explorador exacto Contraluz VI (Ámbito / Tipo / Estado) ═══ */}
        <Show when={appState.destination === 'brain'}>
          <div class="sb-section">
            <div class="sb-label">Ámbito</div>
            <For each={activeProjects().slice(0, 6)}>
              {(proj) => {
                const isCur = () => appState.activeProject === proj.path;
                return (
                  <button
                    type="button"
                    class={`sb-row ${isCur() ? 'on' : ''}`}
                    onClick={() => void appActions.selectProject(proj.path)}
                  >
                    <Icon name={isCur() ? 'folder' : 'lock'} size={13} />
                    <span class="sb-row-text">{proj.name}</span>
                    <span class="sb-meta">{isCur() ? 'activo' : 'proyecto'}</span>
                  </button>
                );
              }}
            </For>
          </div>

          <div class="sb-section" style={{ 'margin-top': '10px' }}>
            <div class="sb-label">Tipo</div>
            <For each={BRAIN_TYPES}>
              {(t) => (
                <button
                  type="button"
                  class={`sb-row ${appState.brainFilterType === t.key ? 'on' : ''}`}
                  onClick={() => appActions.setBrainFilterType(t.key)}
                >
                  <span class="sb-row-text">{t.label}</span>
                  <span class="sb-meta mono">{countBrainType(t.key)}</span>
                </button>
              )}
            </For>
          </div>

          <div class="sb-section" style={{ 'margin-top': '10px' }}>
            <div class="sb-label">Estado</div>
            <For each={BRAIN_STATES}>
              {(st) => (
                <button
                  type="button"
                  class={`sb-row ${appState.brainFilterState === st ? 'on' : ''}`}
                  onClick={() => appActions.setBrainFilterState(st)}
                >
                  <span class="sb-row-text">{st}</span>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </aside>
  );
};
