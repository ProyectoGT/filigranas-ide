// Raíz única de Filigranas 2.0 (SolidJS · Filigranas Next definitivo).
// Base visual fiel al Artifact aprobado (`Filigranas Next (2).html`) sobre el backend real H0–H4.
import { For, Show, createMemo, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import { chatPanes } from '../chatPanels';
import { ControlSurface } from './control/ControlSurface';
import { controlActions } from './control/controlStore';
import { NextComposer } from './next/NextComposer';
import { NextConversation } from './next/NextConversation';
import { NextDrawer, type DrawerModuleId } from './next/NextDrawer';
import { NextPalette } from './next/NextPalette';
import { NextSidebar } from './next/NextSidebar';
import { NextTerminal } from './next/NextTerminal';
import { NextTopbar } from './next/NextTopbar';
import { appActions, appState, applyThemeToDocument } from './store';

export const App: Component = () => {
  const [sidebarOpen, setSidebarOpen] = createSignal(true);
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const [drawerWide, setDrawerWide] = createSignal(false);
  const [activeModule, setActiveModule] = createSignal<DrawerModuleId>('pm');
  const [terminalOpen, setTerminalOpen] = createSignal(false);
  let composerEl: HTMLTextAreaElement | undefined;

  const activeSessionId = createMemo(() => {
    const panes = chatPanes(appState.chatLayout.root);
    const active = panes.find((p) => p.key === appState.chatLayout.active) ?? panes[0];
    return active?.session ?? null;
  });

  const openModule = (mod: string) => {
    const valid = mod as DrawerModuleId;
    setActiveModule(valid);
    setDrawerOpen(true);
    if (valid === 'workspace' || valid === 'entrega' || valid === 'studio') {
      setDrawerWide(true);
    }
  };

  onMount(() => {
    applyThemeToDocument();

    const onKeyDown = (e: KeyboardEvent) => {
      // HALL-117: no secuestrar composición IME ni atajos dentro de Monaco o xterm.js
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.monaco-editor, .xterm')) return;

      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        appActions.setPaletteOpen(!appState.paletteOpen);
        return;
      }
      if (mod && e.key === '.') {
        e.preventDefault();
        appActions.toggleFocusMode();
        return;
      }
      if (mod && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setDrawerOpen((v) => !v);
        return;
      }
      if (e.ctrlKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault();
        setTerminalOpen((v) => !v);
        return;
      }
      if (mod && e.key === ',') {
        e.preventDefault();
        openModule('ajustes');
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        controlActions.toggle(appState.activeProject);
        return;
      }
      if (e.key === 'Escape') {
        if (appState.paletteOpen) {
          e.preventDefault();
          appActions.setPaletteOpen(false);
          return;
        }
        if (drawerOpen()) {
          e.preventDefault();
          setDrawerOpen(false);
          return;
        }
        if (appState.focusMode) {
          e.preventDefault();
          appActions.setFocusMode(false);
          return;
        }
      }
      if (e.key === '/' && document.activeElement === document.body) {
        e.preventDefault();
        composerEl?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    onCleanup(() => window.removeEventListener('keydown', onKeyDown));
  });

  const showSidebar = () => sidebarOpen() && !appState.focusMode;

  return (
    <>
      <div
        class={`app ${appState.focusMode ? 'focus' : ''} ${!showSidebar() ? 'no-side' : ''} ${
          drawerOpen() ? (drawerWide() ? 'with-drawer-wide' : 'with-drawer') : ''
        }`}
        data-solid-app="next"
      >
        <Show when={showSidebar()}>
          <NextSidebar onOpenModule={openModule} />
        </Show>

        <main class="stage" id="main-content" aria-busy={appState.loading}>
          <NextTopbar
            sidebarOpen={showSidebar()}
            drawerOpen={drawerOpen()}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onToggleDrawer={() => setDrawerOpen((v) => !v)}
            onOpenModule={openModule}
          />

          <NextConversation
            sessionId={activeSessionId()}
            onOpenModule={openModule}
          />

          <NextComposer
            sessionId={activeSessionId()}
            terminalOpen={terminalOpen()}
            onToggleTerminal={() => setTerminalOpen((v) => !v)}
            onOpenModule={openModule}
            inputRef={(el) => {
              composerEl = el;
            }}
          />

          <NextTerminal
            open={terminalOpen()}
            onClose={() => setTerminalOpen(false)}
          />
        </main>

        <NextDrawer
          open={drawerOpen()}
          wide={drawerWide()}
          activeModule={activeModule()}
          onSelectModule={(m) => {
            setActiveModule(m);
            setDrawerOpen(true);
          }}
          onToggleWide={() => setDrawerWide((v) => !v)}
          onClose={() => setDrawerOpen(false)}
        />
      </div>

      <NextPalette
        onOpenModule={(m) => openModule(m)}
        onToggleTerminal={() => setTerminalOpen((v) => !v)}
      />

      <ControlSurface />

      <div class="toast-region" role="status" aria-live="polite" aria-atomic="true">
        <Show when={appState.toasts.length > 0}>
          <For each={appState.toasts}>
            {(t) => (
              <div class={`toast ${t.kind}`}>
                <span>{t.message}</span>
                <button
                  type="button"
                  class="ghost"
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
