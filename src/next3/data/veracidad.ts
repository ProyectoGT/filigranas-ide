// Textos de veracidad del modo real: distinguen carga, fallo y éxito confirmado, y declaran
// las acciones que el núcleo todavía no expone, para que la UI no anuncie lo que no ocurrió.

export type EstadoCredenciales = { fase: 'cargando' } | { fase: 'error'; mensaje: string } | { fase: 'listo'; pending: number };

export function credencialesVista(e: EstadoCredenciales): { detalle: string; etiqueta: string; clase: 'ok' | 'warn' | 'bad' | 'idle' } {
  if (e.fase === 'cargando') return { detalle: 'Comprobando el llavero…', etiqueta: 'sin verificar', clase: 'idle' };
  if (e.fase === 'error') return { detalle: `No se pudo comprobar: ${e.mensaje}`, etiqueta: 'error', clase: 'bad' };
  if (e.pending > 0) return { detalle: `${e.pending} pendientes de migrar`, etiqueta: 'revisar', clase: 'warn' };
  return { detalle: 'Todas en el llavero', etiqueta: 'ok', clase: 'ok' };
}

const FASES: Record<string, string> = {
  pending: 'Pendiente', queued: 'En cola', waiting_dependencies: 'Espera a sus dependencias', running: 'En ejecución',
  waiting_permission: 'Espera un permiso', verifying: 'Verificando', blocked: 'Bloqueada', done: 'Terminada',
  failed: 'Fallida', cancelled: 'Cancelada', paused_quota: 'Pausada por cuota', interrupted: 'Interrumpida',
};
export const faseTarea = (fase: string) => FASES[fase] ?? fase;
