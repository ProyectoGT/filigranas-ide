// Acciones de tarea del modo real (Aceptar, Reintentar) sobre los comandos que ya existen:
// `task_save` (estado «done») y `flow_enqueue` (nuevo turno en la sesión de la tarea, que el núcleo
// marca como reintento si el intento anterior terminó en failed/interrupted/paused_quota).
// Nada se anuncia como hecho hasta que el IPC confirma; el fallo se muestra como error.
import type { Task as CoreTask, TaskEdit, TaskRun } from '../../ipc.ts';

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: { message: string } };
export type AccionesDeps = {
  save: (project: string, input: TaskEdit) => Promise<Resultado<number>>;
  enqueue: (project: string, session: number, prompt: string) => Promise<Resultado<number>>;
  runs: (project: string, task: number) => Promise<Resultado<TaskRun[]>>;
  refresh: () => Promise<void>;
  notify: (message: string, kind: 'ok' | 'error') => void;
};

const REINTENTABLES = ['failed', 'interrupted', 'paused_quota'];

/** Motivo por el que no se puede aceptar (null si se puede). Refleja las reglas de `tasks::save` al pasar a done. */
export function motivoAceptar(t: CoreTask): string | null {
  if (t.phase !== 'verifying') return 'Solo se acepta una tarea en verificación.';
  if (!t.verification?.trim()) return 'Falta registrar la verificación de la tarea.';
  if (t.tests !== 'passed' && t.tests !== 'not_applicable') return 'Faltan pruebas aprobadas o marcadas como no aplicables.';
  if (t.waitingFor?.length) return 'Quedan dependencias por completar.';
  return null;
}

/** Motivo por el que no se puede reintentar (null si se puede). */
export function motivoReintentar(t: CoreTask): string | null {
  if (!REINTENTABLES.includes(t.phase)) return 'Solo se reintenta una tarea fallida, interrumpida o pausada por cuota.';
  if (!t.sessions.length) return 'La tarea no tiene sesión donde reintentar.';
  return null;
}

export async function aceptarTarea(d: AccionesDeps, project: string, t: CoreTask): Promise<boolean> {
  const motivo = motivoAceptar(t);
  if (motivo) { d.notify(motivo, 'error'); return false; }
  const { phase: _p, createdAt: _c, updatedAt: _u, waitingFor: _w, sessions: _s, ...edit } = t;
  const r = await d.save(project, { ...edit, status: 'done' });
  if (!r.ok) { d.notify(`No se pudo aceptar: ${r.error.message}`, 'error'); return false; }
  await d.refresh();
  d.notify(`Tarea T-${t.id} aceptada`, 'ok');
  return true;
}

export async function reintentarTarea(d: AccionesDeps, project: string, t: CoreTask): Promise<boolean> {
  const motivo = motivoReintentar(t);
  if (motivo) { d.notify(motivo, 'error'); return false; }
  const runs = await d.runs(project, t.id);
  if (!runs.ok) { d.notify(`No se pudo leer el último intento: ${runs.error.message}`, 'error'); return false; }
  const last = runs.data.find(r => r.prompt?.trim());
  const session = last?.sessionId ?? t.sessions[0]!.id;
  if (!last?.prompt) { d.notify('No hay un intento previo con encargo guardado que reenviar.', 'error'); return false; }
  const r = await d.enqueue(project, session, last.prompt);
  if (!r.ok) { d.notify(`No se pudo reintentar: ${r.error.message}`, 'error'); return false; }
  await d.refresh();
  d.notify(`Reintento de T-${t.id} en cola`, 'ok');
  return true;
}
