// Raíz única de la aplicación Filigranas 2.0 (SolidJS · Contraluz VI).
// Propietario único del montaje, atajos globales, vistas y consola inferior.
import { For, Match, Show, Switch, onCleanup, onMount, type Component } from 'solid-js';
import { AmbientField } from './components/AmbientField';
import { Titlebar } from './components/Titlebar';
import { Rail } from './components/Rail';
import { Sidebar } from './components/Sidebar';
import { BottomConsole } from './components/BottomConsole';
import { CommandPalette } from './components/CommandPalette';
import { InicioView } from './views/InicioView';
import { WorkbenchView } from './views/WorkbenchView';
import { ActividadView } from './views/ActividadView';
import { BrainView } from './views/BrainView';
import { AjustesView } from './views/AjustesView';
import { appActions, appState, applyThemeToDocument } from './store';

export const App: Component = () => {
  onMount(() => {
    applyThemeToDocument();

    const onKeyDown = (e: KeyboardEvent) => {
      // HALL-117: no secuestrar composición IME ni atajos dentro de Monaco o xterm.js
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.monaco-editor, .xterm')) return;

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === '.') {
        e.preventDefault();
        appActions.toggleConsole('equipo');
        return;
      }
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        appActions.setPaletteOpen(!appState.paletteOpen);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        appActions.toggleFocusMode();
        return;
      }
      if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        appActions.toggleConsole();
        return;
      }
      if (mod && !e.shiftKey && !e.altKey) {
        if (e.key === '1') { e.preventDefault(); appActions.setDestination('inicio'); }
        else if (e.key === '2') { e.preventDefault(); appActions.setDestination('workbench'); }
        else if (e.key === '3') { e.preventDefault(); appActions.setDestination('actividad'); }
        else if (e.key === '4') { e.preventDefault(); appActions.setDestination('brain'); }
        else if (e.key === '5') { e.preventDefault(); appActions.setDestination('ajustes'); }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    onCleanup(() => window.removeEventListener('keydown', onKeyDown));
  });

  return (
    <>
      <AmbientField />
      <div
        class={`win zoomed ${appState.focusMode ? 'focus' : ''} ${appState.destination === 'inicio' ? 'no-sidebar' : ''} ${appState.calma ? 'calma' : ''}`}
        data-dest={appState.destination}
        data-solid-app="v2"
      >
        <Titlebar />
        <Rail />
        <Sidebar />

        <main class="main-stage" id="main-content" aria-busy={appState.loading}>
          <Switch fallback={<InicioView />}>
            <Match when={appState.destination === 'inicio'}>
              <InicioView />
            </Match>
            <Match when={appState.destination === 'workbench'}>
              <WorkbenchView />
            </Match>
            <Match when={appState.destination === 'actividad'}>
              <ActividadView />
            </Match>
            <Match when={appState.destination === 'brain'}>
              <BrainView />
            </Match>
            <Match when={appState.destination === 'ajustes'}>
              <AjustesView />
            </Match>
          </Switch>
        </main>

        <BottomConsole />
      </div>

      <CommandPalette />

      <div class="toast-region" role="status" aria-live="polite" aria-atomic="true">
        <Show when={appState.toasts.length > 0}>
          <For each={appState.toasts}>
            {(t) => (
              <div class={`toast ${t.kind}`}>
                <span>{t.message}</span>
                <button
                  type="button"
                  class="toast-close"
                  aria-label="Cerrar aviso"
                  onClick={() => appActions.dismissToast(t.id)}
                >
                  ×
                </button>
              </div>
            )}
          </For>
        </Show>
      </div>
    </>
  );
};
