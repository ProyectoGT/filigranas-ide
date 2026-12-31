// Estado de una sesión o de un hilo: un icono con nombre accesible, nunca solo un color.
import { Show } from 'solid-js';
import { Icon } from './Icon';

const ESTADOS: Record<string, readonly [icono: string, tono: string, nombre: string]> = {
  running: ['run', 'acc', 'en marcha'],
  waiting: ['bell', 'warn', 'te espera'],
  blocked: ['bell', 'warn', 'te espera'],
  error: ['alert', 'bad', 'error'],
  done: ['check', 'ok', 'hecho'],
};
export const nombreEstado = (estado: string) => ESTADOS[estado]?.[2] ?? 'en reposo';
/** Lo urgente primero: te espera, error, en marcha y el resto. */
export const urgencia = (estado: string) => ({ waiting: 0, blocked: 0, error: 1, running: 2 } as Record<string, number>)[estado] ?? 3;

export function Estado(p: { state: string; size?: number }) {
  const e = () => ESTADOS[p.state];
  return (
    <span class={'est est-' + (e()?.[1] ?? 'nada')} role="img" aria-label={nombreEstado(p.state)}>
      <Show when={e()}>{x => <Icon name={x()[0]} size={p.size ?? 14} />}</Show>
    </span>
  );
}
