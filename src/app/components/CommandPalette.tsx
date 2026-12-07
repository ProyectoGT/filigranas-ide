// Paleta de comandos accesible (⌘K) con trampa de foco WCAG 2.2 AA (`installFocusTrap`).
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type Component } from 'solid-js';
import { installFocusTrap } from '../../ui/components/A11yFocusTrap';
import { appActions, appState } from '../store';
import { Icon } from './Icons';

interface PaletteAction {
  id: string;
  title: string;
  group: string;
  shortcut?: string;
  run: () => void;
}

export const CommandPalette: Component = () => {
  const [query, setQuery] = createSignal('');
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  let dialogRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;

  const actions = createMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      { id: 'nav-inicio', title: 'Ir a Inicio', group: 'Navegación', shortcut: '⌘1', run: () => appActions.setDestination('inicio') },
      { id: 'nav-workbench', title: 'Ir a Workbench', group: 'Navegación', shortcut: '⌘2', run: () => appActions.setDestination('workbench') },
      { id: 'nav-actividad', title: 'Ir a Actividad / Flow', group: 'Navegación', shortcut: '⌘3', run: () => appActions.setDestination('actividad') },
      { id: 'nav-brain', title: 'Ir a Brain', group: 'Navegación', shortcut: '⌘4', run: () => appActions.setDestination('brain') },
      { id: 'nav-ajustes', title: 'Ir a Ajustes', group: 'Navegación', shortcut: '⌘5', run: () => appActions.setDestination('ajustes') },
      { id: 'act-new-sess', title: 'Nueva sesión en Workbench', group: 'Workbench', run: () => void appActions.createSession('claude') },
      { id: 'act-focus', title: appState.focusMode ? 'Salir de modo Focus' : 'Activar modo Focus', group: 'Espacio', shortcut: '⌘⇧F', run: () => appActions.toggleFocusMode() },
      { id: 'act-console', title: appState.consoleOpen ? 'Ocultar consola inferior' : 'Abrir consola inferior', group: 'Espacio', shortcut: '⌘J', run: () => appActions.toggleConsole() },
      { id: 'act-pulso', title: 'Abrir Pulso de decisiones', group: 'Espacio', shortcut: '⌘.', run: () => appActions.togglePulso() },
      { id: 'act-equipo', title: 'Abrir zona EQUIPO (Runtime y Jev)', group: 'Espacio', run: () => appActions.toggleConsoleDrawer('equipo') },
      { id: 'act-entrega', title: 'Abrir Entrega en Corredera', group: 'Workbench', run: () => { appActions.setDestination('workbench'); appActions.setCorredera('diff'); } },
      { id: 'theme-light', title: 'Tema Claro · Papel mineral', group: 'Apariencia', run: () => appActions.setTheme('light') },
      { id: 'theme-dark', title: 'Tema Oscuro · Grafito', group: 'Apariencia', run: () => appActions.setTheme('dark') },
      { id: 'theme-amoled', title: 'Tema Negro profundo', group: 'Apariencia', run: () => appActions.setTheme('amoled') },
      { id: 'act-calma', title: appState.calma ? 'Desactivar modo Calma' : 'Activar modo Calma', group: 'Apariencia', run: () => appActions.setCalma(!appState.calma) },
    ];

    for (const p of appState.projects.filter((pr) => !pr.archived)) {
      base.push({
        id: `proj-${p.projectId}`,
        title: `Cambiar a proyecto ${p.name}`,
        group: 'Proyectos',
        run: () => void appActions.selectProject(p.path),
      });
    }

    return base;
  });

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return actions();
    return actions().filter(
      (a) => a.title.toLowerCase().includes(q) || a.group.toLowerCase().includes(q),
    );
  });

  createEffect(() => {
    if (!appState.paletteOpen) return;
    setQuery('');
    setSelectedIdx(0);
    queueMicrotask(() => inputRef?.focus());
    const onGlobalEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        appActions.setPaletteOpen(false);
      }
    };
    document.addEventListener('keydown', onGlobalEsc);
    const disposeTrap = dialogRef
      ? installFocusTrap(dialogRef, () => appActions.setPaletteOpen(false))
      : () => {};
    onCleanup(() => {
      document.removeEventListener('keydown', onGlobalEsc);
      disposeTrap();
    });
  });

  const execute = (act: PaletteAction | undefined) => {
    if (!act) return;
    appActions.setPaletteOpen(false);
    act.run();
  };

  return (
    <Show when={appState.paletteOpen}>
      <div
        class="modal-backdrop"
        onClick={(e) => {
          if (e.target === e.currentTarget) appActions.setPaletteOpen(false);
        }}
      >
        <div
          ref={dialogRef}
          class="palette-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Paleta de comandos"
        >
          <div class="palette-head">
            <Icon name="search" size={16} />
            <input
              ref={inputRef}
              type="text"
              class="palette-input"
              placeholder="Escribe un comando, destino, proyecto o tema…"
              aria-label="Buscar comando"
              value={query()}
              onInput={(e) => {
                setQuery(e.currentTarget.value);
                setSelectedIdx(0);
              }}
              onKeyDown={(e) => {
                const list = filtered();
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i + 1) % Math.max(1, list.length));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i - 1 + Math.max(1, list.length)) % Math.max(1, list.length));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  execute(list[selectedIdx()]);
                }
              }}
            />
            <kbd class="kbd">Esc</kbd>
          </div>

          <div class="palette-list" role="listbox" aria-label="Resultados de comandos">
            <Show when={filtered().length > 0} fallback={<p class="muted palette-empty">Sin coincidencias.</p>}>
              <For each={filtered()}>
                {(item, idx) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedIdx() === idx()}
                    class={`palette-item ${selectedIdx() === idx() ? 'on' : ''}`}
                    onMouseEnter={() => setSelectedIdx(idx())}
                    onClick={() => execute(item)}
                  >
                    <span class="palette-group">{item.group}</span>
                    <span class="palette-title">{item.title}</span>
                    <Show when={item.shortcut}>
                      <kbd class="kbd">{item.shortcut}</kbd>
                    </Show>
                  </button>
                )}
              </For>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
};
