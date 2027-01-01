// Contenedores del proyecto: del contrato de Docker y de sbx a las filas de la pantalla.
import type { DockerContainer, DockerView, SandboxEnvironment } from '../../ipc';

export type FilaContenedor = {
  id: string; projectId: string; name: string; image: string; state: string;
  cpu: number[]; mem: number; memMax: number; ports: string[]; uptime: string;
  /** Por qué ha fallado, dicho para una persona. */
  fault?: string | null;
  /** Suelto asociado a mano: se puede quitar del proyecto. */
  linked?: boolean;
  sandbox?: boolean;
};
export type LecturaContenedores = {
  project: string;
  /** `null` si Docker ha respondido; si no, qué ha pasado. */
  error: { status: string; message: string } | null;
  filas: FilaContenedor[];
  sueltos: { id: string; name: string }[];
};

const MUESTRAS = 24;
/** Historial de CPU por contenedor; se corta al parar, para no dibujar consumo de otra ejecución. */
export type Historial = Map<string, number[]>;

const UNIDAD: Record<string, number> = { B: 1 / 1048576, KB: 1e3 / 1048576, KIB: 1 / 1024, MB: 1e6 / 1048576, MIB: 1, GB: 1e9 / 1048576, GIB: 1024, TB: 1e12 / 1048576, TIB: 1048576 };
const megas = (t: string) => {
  const m = /^([\d.]+)\s*([a-z]+)$/i.exec(t.trim());
  const u = m && UNIDAD[m[2].toUpperCase()];
  return m && u ? Math.round(Number(m[1]) * u) : 0;
};
/** «612MiB / 2GiB» → [612, 2048]. Lo ilegible es 0, que la pantalla no enseña. */
export function memoria(uso: string | undefined): [number, number] {
  const [a = '', b = ''] = (uso ?? '').split('/');
  return [megas(a), megas(b)];
}
export function porcentaje(t: string | undefined): number | null {
  const n = Number.parseFloat(t ?? '');
  return Number.isFinite(n) ? n : null;
}

/** Parar un contenedor también deja 137 (SIGKILL) o 143 (SIGTERM): eso no es un fallo. */
const SALIDA_NORMAL = new Set([0, 130, 137, 143]);
export function motivo(c: Pick<DockerContainer, 'state' | 'exitCode' | 'oomKilled'>): string | null {
  if (c.oomKilled) return `Se quedó sin memoria (código ${c.exitCode ?? 137})`;
  if (c.state === 'dead') return 'Docker no pudo cerrarlo bien';
  if (c.exitCode == null || SALIDA_NORMAL.has(c.exitCode)) return null;
  if (c.exitCode === 126) return 'No tiene permiso para ejecutar su comando (código 126)';
  if (c.exitCode === 127) return 'No encuentra el comando de arranque (código 127)';
  return `Terminó con un error (código ${c.exitCode})`;
}

export function hace(desde: string | null | undefined, ahora = Date.now()): string {
  const min = Math.floor((ahora - Date.parse(desde ?? '')) / 60_000);
  if (!Number.isFinite(min) || min < 0) return '';
  return min < 1 ? 'menos de 1 min' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
}

export function filas(project: string, v: DockerView, sandboxes: SandboxEnvironment[], historial: Historial): FilaContenedor[] {
  const fila = (linked: boolean) => (c: DockerContainer): FilaContenedor => {
    const viva = /^(running|up)/i.test(c.state);
    const fault = motivo(c);
    const [mem, memMax] = viva ? memoria(v.stats?.[c.id]?.memUsage) : [0, 0];
    const desde = hace(c.startedAt);
    return {
      id: c.id, projectId: project, name: c.name, image: c.image, linked, fault, mem, memMax,
      state: viva ? (c.health === 'unhealthy' ? 'error' : 'running') : fault ? 'error' : 'stopped',
      cpu: viva ? historial.get(c.id) ?? [] : [], ports: c.ports ?? [],
      uptime: viva ? 'en marcha' + (desde ? ', ' + desde : '') : c.state === 'paused' ? 'en pausa' : c.state === 'restarting' ? 'reiniciándose' : fault ? 'con error' : 'parado',
      ...(viva && c.health === 'unhealthy' ? { fault: 'Está en marcha, pero no responde a su comprobación' } : {}),
    };
  };
  const cajas = sandboxes.filter(s => s.status !== 'removed').map((s): FilaContenedor => ({
    id: s.runtimeId, projectId: project, name: s.runtimeId, image: 'sandbox', sandbox: true, cpu: [], mem: 0, memMax: 0, ports: [],
    state: s.status === 'failed' || s.requiresReconciliation ? 'error' : s.status === 'stopped' ? 'stopped' : 'running',
    uptime: s.status === 'failed' ? 'con error' : s.status === 'stopped' ? 'parado' : 'en marcha',
    fault: s.status === 'failed' ? 'No se pudo preparar' : s.requiresReconciliation ? 'Una operación quedó sin confirmar' : null,
  }));
  return [...(v.compose ?? []).map(fila(false)), ...(v.linked ?? []).map(fila(true)), ...cajas];
}

/** Añade la muestra de CPU de esta lectura y olvida lo que ya no está en marcha. */
export function anotarCpu(historial: Historial, v: DockerView) {
  for (const id of [...historial.keys()]) if (!v.stats?.[id]) historial.delete(id);
  for (const [id, s] of Object.entries(v.stats ?? {})) {
    const n = porcentaje(s.cpuPercent);
    if (n !== null) historial.set(id, [...(historial.get(id) ?? []), n].slice(-MUESTRAS));
  }
}

export type LineaRegistro = { at: number; texto: string; tono?: 'cmd' | 'bad' };
/** Líneas de `docker logs --timestamps`; una sin fecha se queda junto a la anterior. */
export function registro(texto: string): LineaRegistro[] {
  let at = 0;
  return texto.split('\n').filter(l => l.trim()).map(l => {
    const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z?)\s?(.*)$/.exec(l);
    const t = m ? Date.parse(m[1].replace(/(\.\d{3})\d+/, '$1')) : NaN;
    if (Number.isFinite(t)) at = t;
    const texto = m && Number.isFinite(t) ? m[2] : l;
    // Los colores de terminal no se ven aquí: solo ensucian.
    // eslint-disable-next-line no-control-regex
    return { at, texto: texto.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '') };
  });
}
/** Registros y comandos en un solo hilo, por orden de llegada. */
export const mezclar = (a: LineaRegistro[], b: LineaRegistro[]) =>
  [...a, ...b].map((l, i) => ({ l, i })).sort((x, y) => x.l.at - y.l.at || x.i - y.i).map(x => x.l);
export const hora = (at: number) => (at ? new Date(at).toLocaleTimeString('es-ES', { hour12: false }) : '');
