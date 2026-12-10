// Entrega en Next: estado preciso de una PR y recorrido revisión → confirmación → publicación, sin Solid ni IPC
// (los contratos de `pr` en ipc.ts llegan inyectados), para poder probarlo con node:test.
import type { PrDraft, PrInfo, Proof, Review, RepoPulls } from '../../ipc';

export type EstadoPr = 'draft' | 'open' | 'closed' | 'merged';

/** Estado de una PR de GitHub. Un estado desconocido no se disfraza de otro: se trata como cerrado, nunca como fusionado. */
export function estadoPr(p: { state: string; isDraft: boolean }): EstadoPr {
  const s = p.state.toUpperCase();
  if (s === 'MERGED') return 'merged';
  if (s === 'OPEN') return p.isDraft ? 'draft' : 'open';
  return 'closed';
}
export const ETIQUETA_PR: Record<EstadoPr, string> = { draft: 'Borrador', open: 'Abierta', closed: 'Cerrada sin merge', merged: 'Fusionada' };

/** Una respuesta con error o sin sesión de GitHub no demuestra que no haya PR: es una lectura fallida. */
export function lecturaPulls(r: Pick<RepoPulls, 'error' | 'authenticated'>): { ok: boolean; mensaje: string | null } {
  if (r.error) return { ok: false, mensaje: r.error };
  if (!r.authenticated) return { ok: false, mensaje: 'GitHub no está conectado: no se puede saber si hay pull requests.' };
  return { ok: true, mensaje: null };
}

export type Edicion = { title: string; body: string; asDraft: boolean };
export type FasePublicacion = 'inactiva' | 'cargando' | 'edicion' | 'revisando' | 'confirmando' | 'publicando' | 'publicada';
export type EstadoPublicacion = { fase: FasePublicacion; draft: PrDraft | null; review: Review | null; info: PrInfo | null; error: string | null };
export type DepsPublicacion = {
  draft(base: string | null): Promise<PrDraft>;
  review(draft: PrDraft, e: Edicion): Promise<Review>;
  publish(draft: PrDraft, e: Edicion, proof: Proof): Promise<PrInfo>;
  cancel(id: string): Promise<void>;
};

const CANCELADA = 'publicación cancelada';

/**
 * Publicación de la rama con la aprobación ligada a lo revisado: `confirmar` publica el borrador y la edición
 * congelados al pedir la revisión (el SHA que vio la persona), nunca lo que haya en el formulario después.
 * Cancelar sólo descarta la revisión; confirmar publica una vez. Si falla, la revisión está gastada: reintentar
 * exige revisar de nuevo, y el backend recupera la misma PR en vez de crear otra.
 */
export function crearPublicacion(deps: DepsPublicacion, onChange: (s: EstadoPublicacion) => void = () => {}) {
  let s: EstadoPublicacion = { fase: 'inactiva', draft: null, review: null, info: null, error: null };
  let congelado: { draft: PrDraft; edicion: Edicion } | null = null;
  let turno = 0;
  const set = (p: Partial<EstadoPublicacion>) => { s = { ...s, ...p }; onChange(s); };
  const descartar = async () => {
    const id = s.review?.id; congelado = null;
    if (id) await deps.cancel(id).catch(() => {});
  };
  return {
    estado: () => s,
    async cargar(base: string | null = null) {
      if (s.fase === 'publicando') return;
      const mio = ++turno;
      await descartar();
      set({ fase: 'cargando', review: null, error: null });
      try {
        const draft = await deps.draft(base);
        if (mio === turno) set({ fase: 'edicion', draft, info: draft.existing });
      } catch (e) { if (mio === turno) set({ fase: 'edicion', error: String(e) }); }
    },
    async revisar(edicion: Edicion) {
      const draft = s.draft;
      if (!draft || draft.blocked || (s.fase !== 'edicion' && s.fase !== 'confirmando')) return;
      const mio = ++turno;
      await descartar();
      set({ fase: 'revisando', review: null, error: null });
      try {
        const review = await deps.review(draft, edicion);
        if (mio !== turno) { await deps.cancel(review.id).catch(() => {}); return; }
        congelado = { draft, edicion: { ...edicion } };
        set({ fase: 'confirmando', review });
      } catch (e) { if (mio === turno) set({ fase: 'edicion', error: String(e) }); }
    },
    /** Cero mutaciones: sólo se descarta la revisión pendiente. */
    async cancelar() {
      if (s.fase !== 'confirmando' && s.fase !== 'revisando') return;
      ++turno;
      await descartar();
      set({ fase: 'edicion', review: null });
    },
    async confirmar(typed: string) {
      const review = s.review;
      if (s.fase !== 'confirmando' || !review || !congelado || typed.trim() !== review.code) return;
      const { draft, edicion } = congelado;
      ++turno; congelado = null;
      set({ fase: 'publicando', error: null });
      try {
        const info = await deps.publish(draft, edicion, { id: review.id, typed });
        set({ fase: 'publicada', info, review: null });
      } catch (e) {
        const m = String(e);
        set({ fase: 'edicion', review: null, error: m.includes(CANCELADA) ? null : m });
      }
    },
  };
}
export type Publicacion = ReturnType<typeof crearPublicacion>;
