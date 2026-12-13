// Larry en Next: estado preciso de una PR y recorrido revisión → confirmación → publicación, sin Solid ni IPC
// (los contratos de `pr` en ipc.ts llegan inyectados), para poder probarlo con node:test.
import type { PrDraft, PrInfo, Proof, Review, RepoPulls } from '../../ipc';

export type EstadoPr = 'draft' | 'open' | 'closed' | 'merged';

/** Estado de una PR de GitHub. Un estado desconocido no se disfraza de otro: se trata como cerrado, nunca como fusionado. */
export function estadoPr(p: { state: string; isDraft: boolean }): EstadoPr {
  const s = p.state.trim().toUpperCase();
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
const REVISION_INVALIDA = 'La revisión devuelta no incluye un código de confirmación válido.';

function clonarDraft(draft: PrDraft): PrDraft {
  return {
    ...draft,
    bases: Array.isArray(draft.bases) ? [...draft.bases] : draft.bases,
    commits: Array.isArray(draft.commits) ? [...draft.commits] : draft.commits,
  };
}

function clonarEdicion(edicion: Edicion): Edicion {
  return { title: edicion.title, body: edicion.body, asDraft: edicion.asDraft };
}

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
  const tomarReviewId = () => {
    const id = s.review?.id ?? null;
    congelado = null;
    return id;
  };
  const cancelarId = async (id: string | null) => {
    if (id) await deps.cancel(id).catch(() => {});
  };
  return {
    estado: () => s,
    async cargar(base: string | null = null) {
      if (s.fase === 'publicando') return;
      const mio = ++turno;
      const prevId = tomarReviewId();
      set({ fase: 'cargando', draft: null, info: null, review: null, error: null });
      if (prevId) {
        await cancelarId(prevId);
        if (mio !== turno) return;
      }
      try {
        const draft = await deps.draft(base);
        if (mio === turno) set({ fase: 'edicion', draft, info: draft.existing });
      } catch (e) { if (mio === turno) set({ fase: 'edicion', draft: null, info: null, error: String(e) }); }
    },
    async revisar(edicion: Edicion) {
      const draft = s.draft;
      if (!draft || draft.blocked || (s.fase !== 'edicion' && s.fase !== 'confirmando')) return;
      const mio = ++turno;
      const draftCongelado = clonarDraft(draft);
      const edicionCongelada = clonarEdicion(edicion);
      const prevId = tomarReviewId();
      set({ fase: 'revisando', review: null, error: null });
      if (prevId) {
        await cancelarId(prevId);
        if (mio !== turno) return;
      }
      try {
        const review = await deps.review(draftCongelado, edicionCongelada);
        if (mio !== turno) { await cancelarId(review?.id ?? null); return; }
        const id = typeof review?.id === 'string' ? review.id.trim() : '';
        const code = typeof review?.code === 'string' ? review.code.trim() : '';
        if (!id || !code) {
          await cancelarId(id || null);
          if (mio === turno) set({ fase: 'edicion', review: null, error: REVISION_INVALIDA });
          return;
        }
        congelado = { draft: draftCongelado, edicion: edicionCongelada };
        set({ fase: 'confirmando', review: { ...review, id, code } });
      } catch (e) { if (mio === turno) set({ fase: 'edicion', error: String(e) }); }
    },
    /** Cero mutaciones: sólo se descarta la revisión pendiente. */
    async cancelar() {
      if (s.fase !== 'confirmando' && s.fase !== 'revisando') return;
      ++turno;
      const prevId = tomarReviewId();
      set({ fase: 'edicion', review: null });
      await cancelarId(prevId);
    },
    async confirmar(typed: string) {
      const review = s.review;
      const expected = typeof review?.code === 'string' ? review.code.trim() : '';
      const cleanTyped = typed.trim();
      if (s.fase !== 'confirmando' || !review || !congelado || !expected || cleanTyped !== expected) return;
      const { draft, edicion } = congelado;
      ++turno; congelado = null;
      set({ fase: 'publicando', error: null });
      try {
        const info = await deps.publish(draft, edicion, { id: review.id, typed: cleanTyped });
        set({ fase: 'publicada', info, review: null });
      } catch (e) {
        const m = String(e);
        set({ fase: 'edicion', review: null, error: m.includes(CANCELADA) ? null : m });
      }
    },
  };
}
export type Publicacion = ReturnType<typeof crearPublicacion>;
