// Rail de navegación lateral Contraluz VI (48px, iconos monocromos).
import { For, Show, type Component } from 'solid-js';
import type { DestinationId } from '../../ui/store';
import { appActions, appState } from '../store';
import { Icon, type IconName } from './Icons';

interface NavItem {
  id: DestinationId;
  label: string;
  shortcut: string;
  icon: IconName;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'inicio', label: 'Inicio', shortcut: '⌘1', icon: 'home' },
  { id: 'workbench', label: 'Workbench', shortcut: '⌘2', icon: 'workbench' },
  { id: 'actividad', label: 'Actividad', shortcut: '⌘3', icon: 'activity' },
  { id: 'brain', label: 'Brain', shortcut: '⌘4', icon: 'brain' },
];

export const Rail: Component = () => {
  const pendingPerms = () =>
    Object.values(appState.permissionsBySession).reduce((acc, l) => acc + l.length, 0);

  return (
    <nav class="rail glass" aria-label="Navegación principal">
      <div class="rail-group">
        <For each={NAV_ITEMS}>
          {(item) => {
            const active = () => appState.destination === item.id;
            return (
              <button
                type="button"
                class={`rail-btn ${active() ? 'on' : ''}`}
                aria-label={`${item.label} (${item.shortcut})`}
                aria-current={active() ? 'page' : undefined}
                title={`${item.label} (${item.shortcut})`}
                data-dest={item.id}
                onClick={() => appActions.setDestination(item.id)}
              >
                <Icon name={item.icon} size={18} />
                <Show when={item.id === 'workbench' && pendingPerms() > 0}>
                  <span class="rail-badge">{pendingPerms()}</span>
                </Show>
              </button>
            );
          }}
        </For>
      </div>

      <div class="rail-foot">
        <button
          type="button"
          class={`rail-btn ${appState.consoleOpen ? 'on' : ''}`}
          aria-label="Consola inferior (⌘J)"
          aria-pressed={appState.consoleOpen}
          title="Consola inferior (⌘J)"
          onClick={() => appActions.toggleConsole()}
        >
          <Icon name="terminal" size={18} />
        </button>
        <button
          type="button"
          class={`rail-btn ${appState.destination === 'ajustes' ? 'on' : ''}`}
          aria-label="Ajustes (⌘5)"
          aria-current={appState.destination === 'ajustes' ? 'page' : undefined}
          title="Ajustes (⌘5)"
          data-dest="ajustes"
          onClick={() => appActions.setDestination('ajustes')}
        >
          <Icon name="settings" size={18} />
        </button>
      </div>
    </nav>
  );
};
