// Triaje de sesiones (modo real) sobre `sessionTriage`: qué espera al usuario, qué sesiones
// ya entregaron su trabajo (PR fusionada o abierta, integrada) y se archivan solas, y cuáles
// devolvió el usuario a la lista. El registro persiste en local; el historial nunca se toca.
import { createSignal } from 'solid-js';
import { aplicarMotivo, grupoDe, motivoArchivo, pendiente, registrarVista, restaurar, type Archivo, type Estado, type Grupo, type Restauradas } from '../../sessionTriage.ts';
import type { PullSummary } from '../../ipc.ts';
import type { Busy } from '../types.ts';

const KEY = 'fil.next.triaje';
type Saved = { archivo: Archivo; restauradas: Restauradas; vistas: Record<string, true> };
const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const load = (): Saved => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '');
    if (isRecord(v)) {
      return {
        archivo: isRecord(v.archivo) ? (v.archivo as Archivo) : {},
        restauradas: isRecord(v.restauradas) ? (v.restauradas as Restauradas) : {},
        vistas: isRecord(v.vistas) ? (v.vistas as Record<string, true>) : {},
      };
    }
  } catch { /* vacío */ }
  return { archivo: {}, restauradas: {}, vistas: {} };
};
let primera = (() => { try { return localStorage.getItem(KEY) === null; } catch { return false; } })();
let primeraScheduled = false;
const st = load();
const [version, bump] = createSignal(0);
let saveScheduled = false;
const save = () => {
  saveScheduled = false;
  try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* sin almacenamiento */ }
  bump(v => v + 1);
};
const scheduleSave = () => {
  if (saveScheduled) return;
  saveScheduled = true;
  queueMicrotask(save);
};

export const estadoDe = (b: Busy, perm: boolean): Estado => (perm ? 'perm' : b === 'running' ? 'run' : b === 'done' ? 'done' : b === 'error' ? 'fail' : b === 'waiting' ? 'pause' : 'idle');

export type Triaje = { grupo: Grupo; pendiente: string | null; archivada: string | null };

/** Recalcula el triaje de una sesión. Se llama al construir el mundo; sólo escribe si algo cambió. */
export function triar(sid: string, estado: Estado, o: { branch: string | null; baseCommit: string | null; integrated: string | null; error: boolean; visible: boolean; pulls: PullSummary[]; principal: string | null }): Triaje {
  if (primera && !primeraScheduled) {
    primeraScheduled = true;
    queueMicrotask(() => { primera = false; });
  }
  let changed = aplicarMotivo(st.archivo, st.restauradas, sid, motivoArchivo({ branch: o.branch, baseCommit: o.baseCommit, integrated: o.integrated }, o.pulls, null, o.principal), Date.now());
  // En la primera ejecución las terminadas anteriores se dan por vistas (no piden atención de golpe).
  changed = registrarVista(st.vistas, sid, estado, o.visible || primera) || changed;
  if (changed) scheduleSave();
  const pend = pendiente(estado, { vista: !!st.vistas[sid], error: o.error });
  const arch = st.archivo[sid]?.texto ?? null;
  return { grupo: grupoDe(estado, !!pend, !!arch), pendiente: pend, archivada: arch };
}

/** Devuelve una sesión archivada a la lista (respeta la decisión hasta que cambie la entrega). */
export function restaurarSesion(sid: string) { if (restaurar(st.archivo, st.restauradas, sid)) save(); }
/** Señal para que el mundo se reconstruya cuando cambia el registro. */
export const triageVersion = version;
