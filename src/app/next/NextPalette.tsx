// Paleta de comandos ⌘K Filigranas Next (.scrim > .palette):
// Sesiones, proyectos, módulos, temas (Claro / Noche / Codex), Focus, Terminal y Control H4.
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type Component } from 'solid-js';
import { installFocusTrap } from '../../ui/components/A11yFocusTrap';
import { controlActions } from '../control/controlStore';
import { appActions, appState } from '../store';
import type { DrawerModuleId } from './NextDrawer';
import { NextIcon, type NextIconName } from './NextIcons';

export interface NextPaletteProps {
  onOpenModule: (mod: DrawerModuleId) => void;
  onToggleTerminal: () => void;
}

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  meta: string;
  icon: NextIconName;
  run: () => void;
}

export const NextPalette: Component<NextPaletteProps> = (props) => {
  const [query, setQuery] = createSignal('');
  const [sel, setSel] = createSignal(0);
  let boxRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;

  const items = createMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];

    for (const s of Object.values(appState.sessions)) {
      out.push({
        id: `sess-${s.id}`,
        group: 'Sesiones',
        title: s.name || s.title || `Sesión #${s.id}`,
        meta: s.engine,
        icon: 'pm',
        run: () => appActions.openSessionInWorkbench(String(s.id)),
      });
    }

    for (const p of appState.projects.filter((pr) => !pr.archived)) {
      out.push({
        id: `proj-${p.projectId}`,
        group: 'Proyectos',
        title: p.name,
        meta: 'proyecto',
        icon: 'workspace',
        run: () => void appActions.selectProject(p.path),
      });
    }

    const modItems: [DrawerModuleId, string, string, NextIconName][] = [
      ['pm', 'PM & Flow', 'Plan y tareas', 'pm'],
      ['jev', 'Jev', 'Dirección de operaciones H3', 'jev'],
      ['workspace', 'Workspace', 'Archivos y Monaco', 'workspace'],
      ['brain', 'Brain', 'Memoria del proyecto', 'brain'],
      ['entrega', 'Entrega', 'Git, Larry y diffs', 'entrega'],
      ['studio', 'Studio', 'Diseño y lienzo', 'studio'],
      ['equipo', 'Equipo', 'Agentes en paralelo', 'equipo'],
      ['browser', 'Browser', 'QA agéntica', 'browse'],
      ['contenedores', 'Contenedores', 'Docker y sbx', 'contenedores'],
      ['ajustes', 'Ajustes y Conexiones', 'Coolify, Cloudflare, Remote', 'settings'],
    ];
    for (const [id, title, meta, icon] of modItems) {
      out.push({
        id: `mod-${id}`,
        group: 'Módulos',
        title,
        meta,
        icon,
        run: () => props.onOpenModule(id),
      });
    }

    out.push(
      {
        id: 'act-new',
        group: 'Acciones',
        title: 'Nueva conversación',
        meta: 'Claude',
        icon: 'plus',
        run: () => void appActions.createSession('claude'),
      },
      {
        id: 'act-focus',
        group: 'Acciones',
        title: appState.focusMode ? 'Salir de Focus' : 'Activar Focus',
        meta: '⌘.',
        icon: 'focus',
        run: () => appActions.toggleFocusMode(),
      },
      {
        id: 'act-term',
        group: 'Acciones',
        title: 'Alternar terminal inferior',
        meta: '⌃`',
        icon: 'terminal',
        run: () => props.onToggleTerminal(),
      },
      {
        id: 'act-control',
        group: 'Acciones',
        title: 'Centro de control H4 y parada global',
        meta: '⌘⇧X',
        icon: 'shield',
        run: () => controlActions.open(undefined, appState.activeProject),
      },
      {
        id: 'th-claro',
        group: 'Tema',
        title: 'Tema Claro',
        meta: 'pergamino',
        icon: 'theme',
        run: () => appActions.setTheme('light'),
      },
      {
        id: 'th-noche',
        group: 'Tema',
        title: 'Tema Noche',
        meta: 'oscuro cálido',
        icon: 'theme',
        run: () => appActions.setTheme('dark'),
      },
      {
        id: 'th-codex',
        group: 'Tema',
        title: 'Tema Codex',
        meta: 'pizarra profunda',
        icon: 'theme',
        run: () => appActions.setTheme('amoled'),
      },
    );

    return out;
  });

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    if (!q) return items();
    return items().filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.meta.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q),
    );
  });

  createEffect(() => {
    if (!appState.paletteOpen) return;
    setQuery('');
    setSel(0);
    queueMicrotask(() => inputRef?.focus());
    const dispose = boxRef ? installFocusTrap(boxRef, () => appActions.setPaletteOpen(false)) : () => {};
    onCleanup(dispose);
  });

  const runItem = (it: PaletteItem | undefined) => {
    if (!it) return;
    appActions.setPaletteOpen(false);
    it.run();
  };

  return (
    <Show when={appState.paletteOpen}>
      <div
        class="scrim"
        onClick={(e) => {
          if (e.target === e.currentTarget) appActions.setPaletteOpen(false);
        }}
      >
        <div
          ref={boxRef}
          class="palette"
          role="dialog"
          aria-modal="true"
          aria-label="Paleta de comandos"
        >
          <div class="palette-in">
            <NextIcon name="search" size={16} />
            <input
              ref={inputRef}
              type="text"
              placeholder="Ir, buscar o ejecutar"
              aria-label="Buscar"
              value={query()}
              onInput={(e) => {
                setQuery(e.currentTarget.value);
                setSel(0);
              }}
              onKeyDown={(e) => {
                const list = filtered();
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSel((i) => (i + 1) % Math.max(1, list.length));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSel((i) => (i - 1 + Math.max(1, list.length)) % Math.max(1, list.length));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  runItem(list[sel()]);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  appActions.setPaletteOpen(false);
                }
              }}
            />
            <kbd>Esc</kbd>
          </div>

          <ul class="palette-list" role="listbox">
            <Show when={filtered().length > 0} fallback={<li class="empty">Sin coincidencias</li>}>
              <For each={filtered()}>
                {(it, idx) => {
                  const showGroup = () => idx() === 0 || filtered()[idx() - 1]?.group !== it.group;
                  return (
                    <>
                      <Show when={showGroup()}>
                        <li class="pgroup">{it.group}</li>
                      </Show>
                      <li
                        role="option"
                        aria-selected={sel() === idx()}
                        class={sel() === idx() ? 'on' : ''}
                        onMouseEnter={() => setSel(idx())}
                        onClick={() => runItem(it)}
                      >
                        <NextIcon name={it.icon} size={15} />
                        <span>{it.title}</span>
                        <em>{it.meta}</em>
                      </li>
                    </>
                  );
                }}
              </For>
            </Show>
          </ul>
        </div>
      </div>
    </Show>
  );
};
