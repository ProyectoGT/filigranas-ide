// Barra superior Filigranas Next (.bar · 52px):
// Toggle explorador, breadcrumb, píldora de atención con popover, búsqueda ⌘K, Módulos ⌘J y Focus ⌘.
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { chatPanes } from '../../chatPanels';
import { attentionActions } from '../control/controlLogic';
import { controlActions, controlState } from '../control/controlStore';
import { appActions, appState } from '../store';
import { NextIcon } from './NextIcons';

export interface NextTopbarProps {
  sidebarOpen: boolean;
  drawerOpen: boolean;
  onToggleSidebar: () => void;
  onToggleDrawer: () => void;
  onOpenModule: (mod: string) => void;
}

interface AttentionItem {
  id: string;
  kind: 'permission' | 'error' | 'decision';
  title: string;
  badge: string;
  onClick: () => void;
}

export const NextTopbar: Component<NextTopbarProps> = (props) => {
  const [attnOpen, setAttnOpen] = createSignal(false);

  const activeProjectObj = createMemo(
    () => appState.projects.find((p) => p.path === appState.activeProject) ?? null,
  );

  const activeSessionObj = createMemo(() => {
    const panes = chatPanes(appState.chatLayout.root);
    const active = panes.find((p) => p.key === appState.chatLayout.active) ?? panes[0];
    return active?.session ? appState.sessions[active.session] ?? null : null;
  });

  const attentionItems = createMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = [];
    for (const [sid, list] of Object.entries(appState.permissionsBySession)) {
      for (const p of list) {
        items.push({
          id: `perm-${sid}-${p.requestId}`,
          kind: 'permission',
          title: `Autorizar ${p.toolName}`,
          badge: 'permiso',
          onClick: () => {
            appActions.openSessionInWorkbench(sid);
            setAttnOpen(false);
          },
        });
      }
    }
    for (const [sid, err] of Object.entries(appState.sendErrBySession)) {
      if (err) {
        items.push({
          id: `err-${sid}`,
          kind: 'error',
          title: typeof err === 'string' ? err : `Error de envío en sesión #${sid}`,
          badge: 'error',
          onClick: () => {
            appActions.openSessionInWorkbench(sid);
            setAttnOpen(false);
          },
        });
      }
    }
    for (const act of attentionActions(controlState.actions)) {
      items.push({
        id: `h4-${act.id}`,
        kind: act.status === 'uncertain' ? 'error' : 'decision',
        title: act.planSummary || act.effectLabel || act.provider,
        badge: act.status === 'uncertain' ? 'incierto' : 'aprobación',
        onClick: () => {
          controlActions.open(undefined, appState.activeProject);
          setAttnOpen(false);
        },
      });
    }
    for (const inf of appState.brainInferences) {
      items.push({
        id: `inf-${inf.id}`,
        kind: 'decision',
        title: inf.draft.title,
        badge: 'Brain',
        onClick: () => {
          props.onOpenModule('brain');
          setAttnOpen(false);
        },
      });
    }
    return items;
  });

  const count = () => attentionItems().length;

  return (
    <header class="bar" data-tauri-drag-region data-macos-traffic-light="48pt">
      <div class="bar-left">
        <button
          type="button"
          class={`ghost ${props.sidebarOpen ? 'active' : ''}`}
          title="Proyectos  ⌘\\"
          aria-label="Alternar proyectos"
          onClick={() => props.onToggleSidebar()}
        >
          <NextIcon name="side" size={17} />
        </button>

        <div class="crumb">
          <span class="crumb-proj">{activeProjectObj()?.name ?? 'Filigranas'}</span>
          <span class="crumb-title">
            {activeSessionObj()?.name || activeSessionObj()?.title || 'Inicio'}
          </span>
          <Show when={appState.gitStatus?.branch}>
            <span class="crumb-branch mono">
              <NextIcon name="branch" size={12} />
              <span>{appState.gitStatus?.branch}</span>
            </span>
          </Show>
        </div>
      </div>

      <div class="bar-right">
        <div class={`attn ${count() === 0 ? 'quiet' : ''}`}>
          <button
            type="button"
            class="attn-pill"
            aria-expanded={attnOpen()}
            onClick={() => setAttnOpen((v) => !v)}
          >
            <span class="attn-dot" aria-hidden="true" />
            <span>
              {count() === 0
                ? 'Nada te espera'
                : count() === 1
                  ? '1 te espera'
                  : `${count()} te esperan`}
            </span>
          </button>

          <Show when={attnOpen() && count() > 0}>
            <ul class="attn-list" onMouseLeave={() => setAttnOpen(false)}>
              <For each={attentionItems()}>
                {(it) => (
                  <li onClick={() => it.onClick()}>
                    <NextIcon
                      name={it.kind === 'permission' ? 'shield' : it.kind === 'error' ? 'alert' : 'pm'}
                      size={15}
                      class={it.kind}
                    />
                    <span>{it.title}</span>
                    <em>{it.badge}</em>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>

        <button
          type="button"
          class="kbar"
          onClick={() => appActions.setPaletteOpen(true)}
          aria-label="Ir, buscar o ejecutar (⌘K)"
        >
          <NextIcon name="search" size={14} />
          <span>Ir a…</span>
          <kbd>⌘K</kbd>
        </button>

        <button
          type="button"
          class={`ghost ${props.drawerOpen ? 'active' : ''}`}
          title="Módulos  ⌘J"
          aria-label="Abrir módulos"
          onClick={() => props.onToggleDrawer()}
        >
          <NextIcon name="more" size={17} />
        </button>

        <button
          type="button"
          class={`ghost ${appState.focusMode ? 'active' : ''}`}
          title="Focus  ⌘."
          aria-label="Modo Focus"
          onClick={() => appActions.toggleFocusMode()}
        >
          <NextIcon name="focus" size={17} />
        </button>
      </div>
    </header>
  );
};
