// Textos de veracidad del modo real: distinguen carga, fallo y éxito confirmado, y declaran
// las acciones que el núcleo todavía no expone, para que la UI no anuncie lo que no ocurrió.

export type EstadoCredenciales = { fase: 'cargando' } | { fase: 'error'; mensaje: string } | { fase: 'listo'; pending: number };

export type EstadoCarga<T> =
  | { fase: 'cargando' }
  | { fase: 'error'; mensaje: string }
  | { fase: 'listo'; datos: T };

export type EstadoDiagnostico<T> =
  | { fase: 'sin_diagnosticar' }
  | { fase: 'cargando' }
  | { fase: 'error'; mensaje: string }
  | { fase: 'listo'; datos: T };

/** Redacta secretos explícitos, cabeceras Bearer, tokens GitHub (ghp_/gho_/ghu_/ghr_) y parámetros sensibles de query. */
export function redactarSecretos(texto: string, secretos?: readonly (string | null | undefined)[]): string {
  let out = texto;
  if (secretos?.length) {
    const clean = [...new Set(secretos.map(s => (s ?? '').trim()).filter(s => s.length >= 3))]
      .sort((a, b) => b.length - a.length);
    for (const s of clean) {
      if (out.includes(s)) out = out.split(s).join('[secreto oculto]');
    }
  }
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, 'Bearer [secreto oculto]');
  out = out.replace(/\bgh[pouhr]_[A-Za-z0-9_]{6,}\b/g, '[secreto oculto]');
  out = out.replace(/([?&](?:token|api_token|access_token|secret|key|auth)=)[^&#\s]+/gi, '$1[secreto oculto]');
  return out;
}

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
