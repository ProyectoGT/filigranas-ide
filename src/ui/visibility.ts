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
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError(`Intervalo de sondeo inválido: ${intervalMs}`);
  }
  let timer: ReturnType<typeof setInterval> | null = null;
  let active = false;

  const tick = () => {
    if (doc && doc.hidden) return;
    try {
      task();
    } catch (e) {
      // Un fallo puntual de la tarea no detiene el sondeo ni rompe el evento de visibilidad.
      console.error('[visibility] tarea de sondeo fallida', e);
    }
  };

  const onVisibility = () => {
    if (!active) return;
    if (doc && doc.hidden) {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    } else if (timer === null) {
      // Se arma antes de ejecutar: si la tarea lanza, el sondeo sigue vivo.
      timer = setInterval(tick, intervalMs);
      tick();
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
