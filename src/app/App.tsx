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
import { ControlSurface } from './control/ControlSurface';
import { controlActions } from './control/controlStore';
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
      const fk = appState.focusKey;
      const matchFocus =
        !!e.metaKey === !!fk.meta &&
        !!e.ctrlKey === !!fk.ctrl &&
        !!e.altKey === !!fk.alt &&
        !!e.shiftKey === !!fk.shift &&
        e.key.toLowerCase() === fk.key.toLowerCase();

      if (matchFocus || (mod && e.shiftKey && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        appActions.toggleFocusMode();
        return;
      }
      if (mod && e.key === '.') {
        e.preventDefault();
        appActions.togglePulso();
        return;
      }
      if (e.ctrlKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault();
        appActions.toggleConsoleDrawer(appState.consoleDrawer ?? 'equipo');
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        controlActions.toggle(appState.activeProject);
        return;
      }
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        appActions.setPaletteOpen(!appState.paletteOpen);
        return;
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        appActions.toggleConsole();
        return;
      }
      if (mod && e.key === ',') {
        e.preventDefault();
        appActions.setDestination('ajustes');
        return;
      }
      if (e.altKey && !mod && appState.destination === 'workbench') {
        if (e.key === '1') { e.preventDefault(); appActions.setComposition('conversacion'); return; }
        if (e.key === '2') { e.preventDefault(); appActions.setComposition('revision'); return; }
        if (e.key === '3') { e.preventDefault(); appActions.setComposition('supervision'); return; }
        if (e.key === '4') { e.preventDefault(); appActions.setComposition('codigo'); return; }
        if (e.key === '5') { e.preventDefault(); appActions.setComposition('studio'); return; }
      }
      if (e.key === 'Escape') {
        if (appState.pulsoOpen) { e.preventDefault(); appActions.setPulsoOpen(false); return; }
        if (appState.consoleDrawer) { e.preventDefault(); appActions.closeConsoleDrawer(); return; }
        if (appState.focusMode && !appState.paletteOpen) { e.preventDefault(); appActions.setFocusMode(false); return; }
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

  const hideSidebar = () =>
    appState.destination === 'inicio' || appState.destination === 'ajustes';

  return (
    <>
      <AmbientField />
      <div
        class={`win zoomed ${appState.focusMode && appState.destination === 'workbench' ? 'focus' : ''} ${hideSidebar() ? 'no-sidebar' : ''} ${appState.calma ? 'calma' : ''}`}
        data-dest={appState.destination}
        data-solid-app="v2"
      >
        <div class="win-light" aria-hidden="true" />
        <Titlebar />
        <Rail />
        <Sidebar />

        <main class={`main-stage ${hideSidebar() ? 'nox' : ''}`} id="main-content" aria-busy={appState.loading}>
          <div class="mesa">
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
          </div>
        </main>

        <BottomConsole />
      </div>

      <CommandPalette />
      <ControlSurface />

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
