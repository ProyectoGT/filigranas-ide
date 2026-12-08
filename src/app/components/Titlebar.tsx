// Barra de título Contraluz VI (48 pt en macOS respetando la norma obligatoria del semáforo).
import { For, Show, type Component } from 'solid-js';
import { appActions, appState } from '../store';
import { Icon } from './Icons';
import { ControlTrigger } from '../control/ControlTrigger';

const DEST_LABELS: Record<string, string> = {
  inicio: 'Inicio',
  workbench: 'Workbench',
  actividad: 'Actividad',
  brain: 'Brain',
  ajustes: 'Ajustes',
};

export const Titlebar: Component = () => {
  const activeProjectObj = () =>
    appState.projects.find((p) => p.path === appState.activeProject) ?? null;

  const isStreamingAny = () => Object.values(appState.streamingBySession).some(Boolean);
  const pendingPermCount = () =>
    Object.values(appState.permissionsBySession).reduce((n, list) => n + list.length, 0);

  return (
    <header
      class="titlebar glass"
      data-tauri-drag-region
      data-macos-traffic-light="48pt"
      aria-label="Barra de título"
    >
      <div class="tb-left">
        <Show when={appState.platform === 'mac'}>
          <div class="mac-traffic-spacer" aria-hidden="true" />
        </Show>

        <div class="crumb">
          <span class="wordmark">filigranas</span>
          <Show when={appState.destination !== 'inicio'}>
            <span class="sep" aria-hidden="true">/</span>
            <label class="sr" for="project-switcher">Proyecto activo</label>
            <select
              id="project-switcher"
              class="tb-select"
              value={appState.activeProject ?? ''}
              onChange={(e) => {
                const val = e.currentTarget.value;
                if (val) void appActions.selectProject(val);
              }}
            >
              <Show when={appState.projects.length === 0}>
                <option value="">Sin proyectos</option>
              </Show>
              <For each={appState.projects.filter((p) => !p.archived)}>
                {(proj) => <option value={proj.path}>{proj.name}</option>}
              </For>
            </select>

            <Show when={appState.gitStatus?.branch}>
              <span class="branch-pill mono" title={`Rama actual: ${appState.gitStatus?.branch}`}>
                <Icon name="branch" size={13} />
                <span>{appState.gitStatus?.branch}</span>
                <Show when={(appState.gitStatus?.changes?.length ?? 0) > 0}>
                  <span class="branch-dirty">· {appState.gitStatus?.changes.length}</span>
                </Show>
              </span>
            </Show>
          </Show>
        </div>
      </div>

      <div class="tb-center">
        <button
          type="button"
          class="palette-trigger"
          onClick={() => appActions.setPaletteOpen(true)}
          aria-label="Abrir paleta de comandos (Cmd+K)"
        >
          <Icon name="search" size={14} />
          <span class="palette-placeholder">
            {appState.destination === 'inicio'
              ? 'Ir, buscar o ejecutar'
              : `${DEST_LABELS[appState.destination] ?? 'Filigranas'} · ${activeProjectObj()?.name ?? 'Ir a…'}`}
          </span>
          <kbd class="kbd">⌘K</kbd>
        </button>
      </div>

      <div class="tb-right">
        <Show when={pendingPermCount() > 0}>
          <button
            type="button"
            class="tb-pill warn"
            onClick={() => appActions.setDestination('workbench')}
            title="Aprobaciones pendientes"
          >
            <span class="led dec" aria-hidden="true" />
            <span>{pendingPermCount()} permiso{pendingPermCount() > 1 ? 's' : ''}</span>
          </button>
        </Show>

        <Show when={isStreamingAny()}>
          <span class="tb-pill run" title="Agente ejecutando">
            <span class="led run" aria-hidden="true" />
            <span>En curso</span>
          </span>
        </Show>

        <Show when={appState.destination === 'workbench'}>
          <button
            type="button"
            class={`tb-btn ${appState.corredera !== 'closed' ? 'on' : ''}`}
            onClick={() =>
              appActions.setCorredera(appState.corredera === 'closed' ? 'files' : 'closed')
            }
            aria-pressed={appState.corredera !== 'closed'}
            title="Alternar Corredera (Archivos, Diff, Studio, Spec)"
          >
            <Icon name="folder" size={14} />
            <span>Corredera</span>
          </button>
        </Show>

        <Show when={appState.destination === 'workbench' && appState.focusMode}>
          <button
            type="button"
            class="tb-btn on"
            onClick={() => appActions.setFocusMode(false)}
            title="Salir de Focus (Esc)"
          >
            <Icon name="focus" size={14} />
            <span>Salir de Focus</span>
          </button>
        </Show>

        <ControlTrigger />
      </div>
    </header>
  );
};
