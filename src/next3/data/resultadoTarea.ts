// Resultado y evidencia de una tarea para Flow, a partir de sus intentos (`task_runs`) y de lo registrado en la
// tarea (`tests`, `verification`). Lo que el núcleo no sabe se dice; nada se da por verificado sin registro.
import type { Task as CoreTask, TaskRun } from '../../ipc.ts';

export type Evidencia = { label: string; state: 'ok' | 'bad' | 'idle'; detail: string; mark: string };

const DESENLACE: Record<string, [string, Evidencia['state']]> = {
  completed: ['Terminado', 'ok'], failed: ['Falló', 'bad'], interrupted: ['Interrumpido', 'bad'], cancelled: ['Cancelado', 'bad'],
  paused_quota: ['En pausa por cuota', 'idle'], paused: ['En pausa', 'idle'], queued: ['En cola', 'idle'], preparing: ['Preparando', 'idle'], running: ['En marcha', 'idle'],
};
export const desenlace = (outcome: string): string => DESENLACE[outcome]?.[0] ?? outcome;

/** Del más reciente al más antiguo. */
export const ordenarIntentos = (runs: readonly TaskRun[]): TaskRun[] => [...runs].sort((a, b) => b.id - a.id);

const duracion = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/** Lo registrado en la tarea: son las dos condiciones que el núcleo exige para aceptarla. */
export function evidenciaRegistrada(t: Pick<CoreTask, 'tests' | 'verification'>): Evidencia[] {
  const [mark, state]: [string, Evidencia['state']] = t.tests === 'passed' ? ['Pasan', 'ok'] : t.tests === 'failed' ? ['Fallan', 'bad'] : t.tests === 'not_applicable' ? ['No aplican', 'idle'] : ['Sin registrar', 'idle'];
  const v = t.verification?.trim();
  // La verificación es un texto libre: consta, pero Filigranas no lo ha comprobado.
  return [{ mark, label: 'Pruebas', state, detail: '' }, { mark: v ? 'Registrada' : 'Sin registrar', label: 'Verificación', state: 'idle', detail: v ?? '' }];
}

/** Un intento por fila. */
export const evidenciaIntentos = (runs: readonly TaskRun[]): Evidencia[] => ordenarIntentos(runs).map((r, i, l) => ({
  label: `Intento ${r.attempt ?? l.length - i}`,
  state: DESENLACE[r.outcome]?.[1] ?? 'idle',
  mark: desenlace(r.outcome),
  detail: [r.model ?? r.provider, r.durationMs ? duracion(r.durationMs) : ''].filter(Boolean).join(' · '),
}));

/** Último intento con algo que contar: su texto final o su error. */
export function resultadoDe(runs: readonly TaskRun[]): { titulo: string; texto: string; error: boolean } | null {
  const r = ordenarIntentos(runs)[0];
  if (!r) return null;
  const error = r.error?.trim(), result = r.result?.trim();
  return { titulo: desenlace(r.outcome), texto: error || result || (r.outcome === 'running' ? 'Aún no hay un resultado.' : 'El intento no dejó un texto de resultado.'), error: !!error };
}
