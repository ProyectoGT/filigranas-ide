// Ciclo de Quick Run sin dependencias de interfaz: qué arrancar, qué es propio y qué estado mostrar.
// Solo se controla en lote lo que este recorrido inició; los servicios ya activos se respetan.
import type { LocalService, ServiceAction, ServiceOutcome } from '../../ipc';

/** Propiedad por proyecto: serviceId → run de la ejecución que inició Quick Run. */
export type QrPropios = Readonly<Record<string, string>>;
/** Un servicio es propio solo mientras su ejecución leída sea la que inició Quick Run. */
export const esPropio = (s: LocalService, propios: QrPropios) => !!s.run && propios[s.id] === s.run;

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

export function resumen(o: { carga: QrCarga; servicios: LocalService[]; propios: QrPropios; fallos: number; ocupado: boolean }) {
  const propios = o.servicios.filter(s => esPropio(s, o.propios));
  const enMarcha = propios.filter(s => s.state === 'running');
  const ajenos = o.servicios.filter(s => s.state === 'running' && !esPropio(s, o.propios));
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
/** Parar o reiniciar en lote: solo la ejecución propia que sigue en marcha. */
export const propiosEnMarcha = (servicios: LocalService[], propios: QrPropios) =>
  servicios.filter(s => s.state === 'running' && esPropio(s, propios)).map(s => s.id);

/** El efecto se confirma con el estado real leído después de la acción, no con la respuesta de la orden. */
export function confirmar(action: ServiceAction, s: LocalService | undefined): QrConfirmacion {
  if (!s) return action === 'remove' ? 'ok' : 'desconocido';
  if (action === 'stop') return s.state === 'running' ? 'desconocido' : 'ok';
  if (s.state === 'running') return 'ok';
  return s.state === 'failed' || s.state === 'exited' ? 'fallo' : 'desconocido';
}

/** Propiedad según el resultado del runtime: solo started y restarted la adquieren, con su run;
 *  already_running no la da; parar o eliminar la sueltan. */
export function propiedad(propios: QrPropios, id: string, r: ServiceOutcome): Record<string, string> {
  const { [id]: _, ...sin } = propios;
  if ((r.outcome === 'started' || r.outcome === 'restarted') && r.run) return { ...sin, [id]: r.run };
  return r.outcome === 'already_running' ? { ...propios } : sin;
}
/** Suelta la propiedad cuando el runtime confirma que la ejecución ya es otra. */
export function soltar(propios: QrPropios, id: string): Record<string, string> {
  const { [id]: _, ...sin } = propios;
  return sin;
}
export const RUN_CAMBIADO = 'La ejecución cambió.';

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

/** RF-15: puerto efectivo; el configurado manda sobre el anunciado en la salida. */
export const puertoEfectivo = (s: LocalService): number | null => s.port ?? s.detectedPort ?? null;

/** RF-15: texto del puerto sin afirmar más de lo comprobado. */
export function textoPuerto(s: LocalService): string {
  const p = puertoEfectivo(s);
  if (!p) return '';
  const origen = s.port ? 'configurado' : 'detectado en la salida';
  if (s.state !== 'running' || s.portOpen == null) return `Puerto ${p} ${origen} · no comprobado`;
  return `Puerto ${p} ${origen} · ${s.portOpen ? 'responde' : 'no responde todavía'}`;
}

const MAX_LINEAS = 40;
const MAX_CHARS = 4000;

/** RF-15: borrador para el chat con el final del registro de un servicio que falló. No se envía solo. */
export function errorParaChat(s: LocalService, logs: string | null): string {
  const lineas = (logs ?? '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n/).filter(l => l.trim()).slice(-MAX_LINEAS);
  let cola = lineas.join('\n');
  if (cola.length > MAX_CHARS) cola = cola.slice(-MAX_CHARS);
  const cabecera = `El servicio «${s.name}» (\`${s.command}\`) ${estadoServicio(s).toLowerCase()}.`;
  return cola ? `${cabecera}\n\nFinal del registro:\n\`\`\`\n${cola.replace(/```/g, "'''")}\n\`\`\`\n` : `${cabecera}\nNo dejó salida en el registro.\n`;
}

/** RF-15: el error solo va a la sesión activa si es del mismo proyecto que el servicio. */
export const sesionDestino = (sid: string | null, sesionProyecto: string | undefined, proyecto: string | null): string | null =>
  sid && proyecto && sesionProyecto === proyecto ? sid : null;
