// Ciclo de Quick Run sin dependencias de interfaz: qué arrancar, qué es propio y qué estado mostrar.
// Solo se controla en lote lo que este recorrido inició; los servicios ya activos se respetan.
import type { LocalService, ServiceAction } from '../../ipc';

export type QrCarga = 'cargando' | 'ok' | 'error';
export type QrEstado = 'ocupado' | 'cargando' | 'desconocido' | 'vacio' | 'parado' | 'enMarcha' | 'parcial' | 'fallo';
export type QrFallo = { id: string; nombre: string; action: ServiceAction; mensaje: string };
export type QrConfirmacion = 'ok' | 'fallo' | 'desconocido';

export const ETIQUETA: Record<QrEstado, string> = {
  ocupado: 'Operación en curso',
  cargando: 'Cargando servicios',
  desconocido: 'Estado desconocido',
  vacio: 'Sin servicios configurados',
  parado: 'Parado',
  enMarcha: 'En marcha',
  parcial: 'Fallo parcial',
  fallo: 'Fallo',
};

export function resumen(o: { carga: QrCarga; servicios: LocalService[]; propios: readonly string[]; fallos: number; ocupado: boolean }) {
  const propios = o.servicios.filter(s => o.propios.includes(s.id));
  const enMarcha = propios.filter(s => s.state === 'running');
  const ajenos = o.servicios.filter(s => s.state === 'running' && !o.propios.includes(s.id));
  const caidos = propios.filter(s => s.state === 'failed').length + o.fallos;
  const estado: QrEstado = o.ocupado ? 'ocupado'
    : o.carga === 'cargando' ? 'cargando'
    : o.carga === 'error' ? 'desconocido'
    : !o.servicios.length ? 'vacio'
    : caidos ? (enMarcha.length ? 'parcial' : 'fallo')
    : enMarcha.length ? 'enMarcha'
    : 'parado';
  return { estado, enMarcha: enMarcha.length, ajenos: ajenos.length };
}

/** Arrancar: todo lo configurado que no esté en marcha. Lo que ya corría no se toca ni pasa a ser propio. */
export const paraIniciar = (servicios: LocalService[]) => servicios.filter(s => s.state !== 'running').map(s => s.id);
/** Parar o reiniciar en lote: solo lo propio que sigue en marcha. */
export const propiosEnMarcha = (servicios: LocalService[], propios: readonly string[]) =>
  servicios.filter(s => s.state === 'running' && propios.includes(s.id)).map(s => s.id);

/** El efecto se confirma con el estado real leído después de la acción, no con la respuesta de la orden. */
export function confirmar(action: ServiceAction, s: LocalService | undefined): QrConfirmacion {
  if (!s) return action === 'remove' ? 'ok' : 'desconocido';
  if (action === 'stop') return s.state === 'running' ? 'desconocido' : 'ok';
  if (s.state === 'running') return 'ok';
  return s.state === 'failed' || s.state === 'exited' ? 'fallo' : 'desconocido';
}

/** Propiedad tras una acción aceptada por el runtime: arrancar la adquiere, parar la suelta. */
export function propiedad(propios: readonly string[], id: string, action: ServiceAction): string[] {
  const sin = propios.filter(x => x !== id);
  return action === 'start' || action === 'restart' ? [...sin, id] : sin;
}

export function puerto(texto: string): number | null | undefined {
  const t = texto.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : undefined;
}

export const nombreProyecto = (ruta: string) => ruta.split(/[\\/]/).filter(Boolean).at(-1) ?? ruta;

export function estadoServicio(s: LocalService): string {
  if (s.state === 'running') return 'En marcha';
  if (s.state === 'failed') return 'Falló' + (s.exitCode != null ? ` (código ${s.exitCode})` : '');
  if (s.state === 'exited') return 'Terminó' + (s.exitCode != null ? ` (código ${s.exitCode})` : '');
  return 'Parado';
}
