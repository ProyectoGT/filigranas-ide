/**
 * H2 / HALL-021: controlador de sondeo consciente de visibilidad y foco de ventana.
 * Pausa automáticamente los `setInterval` cuando la pestaña/ventana está oculta
 * y garantiza limpieza determinista al desmontar.
 */

export interface VisibilitySource {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export function createVisibilityPoller(
  task: () => void,
  intervalMs: number,
  doc: VisibilitySource | null = typeof document !== 'undefined' ? document : null,
): { start: () => void; stop: () => void; isRunning: () => boolean } {
  let timer: ReturnType<typeof setInterval> | null = null;
  let active = false;

  const tick = () => {
    if (doc && doc.hidden) return;
    task();
  };

  const onVisibility = () => {
    if (!active) return;
    if (doc && doc.hidden) {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    } else if (timer === null) {
      tick();
      timer = setInterval(tick, intervalMs);
    }
  };

  return {
    start() {
      if (active) return;
      active = true;
      if (doc) doc.addEventListener('visibilitychange', onVisibility);
      if (!doc || !doc.hidden) {
        timer = setInterval(tick, intervalMs);
      }
    },
    stop() {
      active = false;
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      if (doc) doc.removeEventListener('visibilitychange', onVisibility);
    },
    isRunning: () => timer !== null,
  };
}
