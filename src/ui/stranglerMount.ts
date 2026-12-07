import { render } from 'solid-js/web';
import type { JSX } from 'solid-js';

/**
 * H2 / ADR-T02 · Registro de montaje Strangler Fig para vistas SolidJS.
 *
 * Monta componentes SolidJS dentro de slots DOM concretos y garantiza `dispose()`
 * determinista al desmontar o cambiar de vista (0 fugas de listeners o raíces reactivas).
 */

const activeMounts = new Map<string, { el: HTMLElement; dispose: () => void }>();

export function mountSolidSlot(slotId: string, container: HTMLElement, view: () => JSX.Element): () => void {
  const prev = activeMounts.get(slotId);
  if (prev) {
    if (prev.el === container) {
      return prev.dispose;
    }
    prev.dispose();
    activeMounts.delete(slotId);
  }
  const disposeRender = render(view, container);
  const cleanup = () => {
    disposeRender();
    const cur = activeMounts.get(slotId);
    if (cur && cur.el === container) {
      activeMounts.delete(slotId);
    }
  };
  activeMounts.set(slotId, { el: container, dispose: cleanup });
  return cleanup;
}

export function unmountSolidSlot(slotId: string): void {
  const prev = activeMounts.get(slotId);
  if (prev) {
    prev.dispose();
    activeMounts.delete(slotId);
  }
}

export function activeSolidSlotCount(): number {
  return activeMounts.size;
}
