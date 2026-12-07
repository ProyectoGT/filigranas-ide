import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { createUiStore, MACOS_TRAFFIC_LIGHT, type ThemeId } from './store.ts';
import { buildConsoleEquipoZone, type ConsoleEquipoZoneContract } from './jevContracts.ts';
import { ConsoleEquipoZone } from './components/ConsoleEquipoZone.tsx';

/**
 * H2 / ADR-T02 · Shell Strangler Fig en SolidJS.
 *
 * Se monta de forma no invasiva junto a Contraluz VI para:
 * 1. Mantener el store reactivo versionado (`localStorage` v0 -> v1) sincronizado.
 * 2. Respetar `prefers-reduced-motion` y el modo Calma (WCAG 2.2 AA).
 * 3. Proveer región `aria-live="polite"` global para toasts y notificaciones.
 * 4. Reservar las superficies y contratos de solo lectura (`observe_only`) de Jev H3.
 */

export type StranglerHandle = {
  store: ReturnType<typeof createUiStore>;
  announce: (message: string) => void;
  setTheme: (theme: ThemeId) => void;
  dispose: () => void;
};

function StranglerHost(props: {
  announcement: () => string;
  equipoZone: () => ConsoleEquipoZoneContract;
}) {
  return (
    <div
      id="h2-strangler-root"
      data-framework="solid-js"
      data-macos-traffic-header-pt={MACOS_TRAFFIC_LIGHT.headerHeightPt}
      style={{ position: 'fixed', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0,0,0,0)', 'pointer-events': 'none' }}
    >
      <div role="status" aria-live="polite" aria-atomic="true">
        {props.announcement()}
      </div>
      {/* Oculto al árbol de accesibilidad hasta montarse en la pestaña visible de la consola en H2.5 */}
      <div aria-hidden="true" hidden>
        <ConsoleEquipoZone zone={props.equipoZone()} />
      </div>
    </div>
  );
}

export function mountStranglerShell(targetParent: HTMLElement = document.body): StranglerHandle {
  const store = createUiStore(typeof window !== 'undefined' ? window.localStorage : undefined);
  const [announcement, setAnnouncement] = createSignal('');
  const [equipoZone] = createSignal<ConsoleEquipoZoneContract>(buildConsoleEquipoZone([], []));

  const container = document.createElement('div');
  container.id = 'h2-shell-mount';
  targetParent.appendChild(container);

  const disposeRender = render(
    () => <StranglerHost announcement={announcement} equipoZone={equipoZone} />,
    container,
  );

  // Sincronización WCAG 2.2 AA con `prefers-reduced-motion` sin romper la preferencia manual Calma.
  let mql: MediaQueryList | null = null;
  const onMotionChange = (ev: MediaQueryListEvent) => {
    if (ev.matches) {
      document.documentElement.dataset.reducedMotion = 'true';
    } else {
      delete document.documentElement.dataset.reducedMotion;
    }
  };
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mql.matches) document.documentElement.dataset.reducedMotion = 'true';
    mql.addEventListener('change', onMotionChange);
  }

  return {
    store,
    announce(message: string) {
      setAnnouncement(message);
    },
    setTheme(theme: ThemeId) {
      store.setTheme(theme);
    },
    dispose() {
      mql?.removeEventListener('change', onMotionChange);
      disposeRender();
      container.remove();
    },
  };
}
