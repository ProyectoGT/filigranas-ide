import type { Terminal as XTerm, ITheme } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';

/** Un terminal vivo: su xterm, su PTY y el nodo donde se dibuja. */
export type LiveTerminal = {
  project: string;
  agentSession: number | null;
  el: HTMLDivElement;
  term: XTerm;
  fit: FitAddon;
  id: number | null;
  exited: boolean;
  alive: boolean;
  onExit: (() => void) | null;
  palette: () => ITheme;
  dispose: () => void;
};

/**
 * Terminales aparcados durante el cambio de interfaz. Mientras `detaching`
 * está activo, desmontar un terminal con identidad lo aparca en vez de
 * cerrarlo; la interfaz nueva lo recoge con `take`.
 */
const parked = new Map<string, LiveTerminal>();
let detaching = false;

/** Un cierre que falla no debe dejar aparcados al resto ni al terminal que lo sustituye. */
function disposeQuietly(live: LiveTerminal) {
  try { live.dispose(); } catch (e) { console.warn('[terminalHost] cierre de terminal aparcado fallido', e); }
}

export const terminalHost = {
  get detaching() { return detaching; },
  beginDetach() { detaching = true; },
  endDetach() { detaching = false; },
  park(key: string, live: LiveTerminal) {
    live.el.remove();
    const prev = parked.get(key);
    parked.set(key, live);
    if (prev && prev !== live) disposeQuietly(prev);
  },
  take(key: string): LiveTerminal | null {
    const live = parked.get(key) ?? null;
    parked.delete(key);
    return live;
  },
  /** Cierra los aparcados que la interfaz nueva ya no muestra. */
  closeParked(keep: (key: string) => boolean = () => false) {
    for (const [key, live] of parked) {
      if (keep(key)) continue;
      parked.delete(key);
      disposeQuietly(live);
    }
  },
  get parkedCount() { return parked.size; },
};
