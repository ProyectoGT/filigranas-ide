// Triaje de la lista de sesiones: qué necesita al usuario, qué trabaja solo y
// qué ya se entregó. Funciones puras; el puente (src/puente/sesiones.ts) aporta
// los datos del núcleo y guarda las marcas en el almacenamiento local.

/** Formas de estado del Artifact (`stateShape`). */
export type Estado = 'run' | 'perm' | 'done' | 'idle' | 'pause' | 'block' | 'fail';
export type Grupo = 'atencion' | 'trabajando' | 'reposo' | 'archivo';
export const GRUPOS: Grupo[] = ['atencion', 'trabajando', 'reposo', 'archivo'];

/** Motivo por el que una sesión sale de la lista activa. `clave` cambia si cambia la entrega. */
export type Motivo = { clave: string; texto: string };
export type SesionEntrega = { branch: string | null; baseCommit: string | null; integrated: string | null };
export type PrRama = { number: number; state: string; branch: string };
export type RamaInventario = { name: string; isDefault: boolean; mergedIntoDefault: boolean; headOid: string };

/**
 * Señal de entrega: la sesión abrió una PR, se fusionó en la rama principal o
 * se integró en el proyecto. Una PR cerrada sin fusionar no cuenta, ni una rama
 * sin commits propios (que siempre está «contenida» en la principal).
 */
export function motivoArchivo(
  s: SesionEntrega,
  pulls: PrRama[] | null,
  ramas: RamaInventario[] | null,
  ramaPrincipal: string | null,
): Motivo | null {
  const integrated = s.integrated?.trim();
  if (integrated && !integrated.startsWith('conflicts:')) {
    return { clave: `integrada:${integrated}`, texto: 'Integrada en el proyecto' };
  }
  const rama = s.branch?.trim();
  if (!rama || rama === ramaPrincipal) return null;
  const prs = (pulls ?? []).filter((p) => p.branch === rama).sort((a, b) => b.number - a.number);
  const fusionada = prs.find((p) => p.state?.toUpperCase() === 'MERGED');
  if (fusionada) return { clave: `pr:${fusionada.number}:merged`, texto: `PR #${fusionada.number} fusionada` };
  const abierta = prs.find((p) => p.state?.toUpperCase() === 'OPEN');
  if (abierta) return { clave: `pr:${abierta.number}:open`, texto: `PR #${abierta.number} abierta` };
  const r = (ramas ?? []).find((x) => x.name === rama);
  if (r && !r.isDefault && r.mergedIntoDefault && r.headOid && !mismoCommit(r.headOid, s.baseCommit)) {
    return { clave: `rama:${r.headOid}`, texto: `Fusionada en ${ramaPrincipal ?? 'la rama principal'}` };
  }
  return null;
}

function mismoCommit(a: string, b: string | null): boolean {
  if (!b) return false;
  const n = Math.min(a.length, b.length);
  return n >= 7 && a.slice(0, n).toLowerCase() === b.slice(0, n).toLowerCase();
}

/** Registro de archivadas y de las que el usuario devolvió a la lista. */
export type Archivo = Record<string, { clave: string; texto: string; en: number }>;
export type Restauradas = Record<string, string>;

/**
 * Archiva la sesión si hay una señal nueva. Nunca desarchiva por su cuenta y
 * respeta la decisión del usuario hasta que la entrega cambie (PR abierta →
 * fusionada). Devuelve si cambió el registro.
 */
export function aplicarMotivo(archivo: Archivo, restauradas: Restauradas, id: string, motivo: Motivo | null, ahora: number): boolean {
  if (!motivo || !id) return false;
  if (restauradas[id] === motivo.clave) return false;
  if (archivo[id]?.clave === motivo.clave) return false;
  archivo[id] = { clave: motivo.clave, texto: motivo.texto, en: Number.isFinite(ahora) ? ahora : 0 };
  delete restauradas[id];
  return true;
}

/** Devuelve una sesión archivada a la lista. Su historial no se ha tocado nunca. */
export function restaurar(archivo: Archivo, restauradas: Restauradas, id: string): boolean {
  const a = archivo[id]; if (!a) return false;
  restauradas[id] = a.clave;
  delete archivo[id];
  return true;
}

/** Terminadas ya vistas. Un turno nuevo borra la marca. Devuelve si cambió. */
export function registrarVista(vistas: Record<string, true>, id: string, estado: Estado, visible: boolean): boolean {
  if (estado === 'run' || estado === 'perm') {
    if (!vistas[id]) return false;
    delete vistas[id]; return true;
  }
  if (estado === 'done' && visible && !vistas[id]) { vistas[id] = true; return true; }
  return false;
}

/** Qué espera la sesión del usuario, o null si nada. */
export function pendiente(estado: Estado, o: { vista: boolean; error: boolean }): string | null {
  if (estado === 'perm') return 'Espera tu permiso';
  if (o.error) return 'Error al enviar';
  if (estado === 'fail') return 'Ejecución fallida';
  if (estado === 'block') return 'Bloqueada';
  if (estado === 'done' && !o.vista) return 'Terminada · sin revisar';
  return null;
}

/** Un permiso pendiente siempre se ve, aunque la sesión esté archivada. */
export function grupoDe(estado: Estado, necesita: boolean, archivada: boolean): Grupo {
  if (estado === 'perm') return 'atencion';
  if (archivada) return 'archivo';
  if (necesita) return 'atencion';
  if (estado === 'run') return 'trabajando';
  return 'reposo';
}

/** Una familia (sesión y sus hijas) se coloca en el grupo más urgente de sus miembros. */
export function grupoFamilia(grupos: Grupo[]): Grupo {
  let mejor: Grupo = 'archivo';
  let mejorIdx = GRUPOS.indexOf(mejor);
  for (const g of grupos) {
    const idx = GRUPOS.indexOf(g);
    if (idx !== -1 && idx < mejorIdx) {
      mejor = g;
      mejorIdx = idx;
    }
  }
  return mejor;
}

export function agrupar<T>(items: T[], grupo: (x: T) => Grupo): Record<Grupo, T[]> {
  const r: Record<Grupo, T[]> = { atencion: [], trabajando: [], reposo: [], archivo: [] };
  for (const x of items) r[grupo(x)].push(x);
  return r;
}

/** Grupos plegados por defecto: lo que trabaja solo y el archivo. */
export const PLEGADOS_INICIALES: Record<Grupo, boolean> = { atencion: false, trabajando: true, reposo: false, archivo: true };
