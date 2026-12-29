// Modelo puro de decisiones y contexto del lienzo Brain (RF-12 / CA-02 / CA-03 / CA-04).
// Sin dependencias de Solid ni IPC para poder verificarlo directamente con node:test.
import type { CanvasCard, CanvasEdge, NoteStatus } from './next3/types';

export interface BrainContextSnap {
  readonly projectId: string;
  readonly generation: number;
}

export interface BrainContextTracker {
  sync(projectId: string): BrainContextSnap;
  snapshot(): BrainContextSnap;
  isCurrent(snap: BrainContextSnap): boolean;
}

/**
 * Rastrea la generación vigente del contexto de proyecto en Brain.
 * Cada cambio de proyecto incrementa la generación, de modo que una respuesta
 * tardía tras A -> B -> A nunca coincide con la generación nueva de A.
 */
export function createBrainContextTracker(initialProjectId = ''): BrainContextTracker {
  let projectId = initialProjectId;
  let generation = 1;
  return {
    sync(nextProjectId: string): BrainContextSnap {
      if (nextProjectId !== projectId) {
        projectId = nextProjectId;
        generation += 1;
      }
      return { projectId, generation };
    },
    snapshot(): BrainContextSnap {
      return { projectId, generation };
    },
    isCurrent(snap: BrainContextSnap): boolean {
      return snap.projectId === projectId && snap.generation === generation;
    },
  };
}

/** Tope de `brain_inferences` en `src-tauri/src/brain.rs` (`LIMIT 61`). Con 61 resultados la lista puede estar truncada. */
export const BRAIN_INFERENCES_LIMIT = 61;

/** Error inequívoco de `src-tauri/src/brain.rs` (`inference_draft`) cuando una propuesta ya no existe en el proyecto. */
export const INFERENCIA_NO_DISPONIBLE = 'la inferencia ya no está disponible en este proyecto';

/**
 * Indica si una tarjeta corresponde a una propuesta pendiente que exige confirmación del núcleo en modo real.
 * Cuando `inferencesLoaded` es true, la lista completa (no truncada) de inferencias pendientes del proyecto se ha leído
 * con éxito: una tarjeta `inf-*` ausente de ella (`noteStatus === undefined`) es una tarjeta antigua/huérfana del lienzo.
 * Si las inferencias están cargando, fallaron o alcanzaron el límite (`LIMIT 61`), ante la duda se trata como propuesta
 * para no descartar ni ocultar una propuesta viva en silencio.
 */
export function isProposalCard(
  card: Pick<CanvasCard, 'noteId' | 'proposed'>,
  noteStatus?: NoteStatus,
  inferencesLoaded = false,
): boolean {
  if (!card.noteId) return false;
  if (noteStatus === 'proposal') return true;
  if (inferencesLoaded) return false;
  return Boolean(card.proposed || card.noteId.startsWith('inf-'));
}

export type DecisionOutcome = 'confirmed' | 'failed' | 'busy' | 'stale';

export interface DecideProposalParams {
  card: Pick<CanvasCard, 'id' | 'noteId' | 'proposed'>;
  approve: boolean;
  share?: boolean;
  real: boolean;
  inFlight: Set<string>;
  context: Pick<BrainContextTracker, 'snapshot' | 'isCurrent'>;
  decideApi?: (noteId: string, approve: boolean, share?: boolean) => Promise<boolean | void>;
  onConfirmed: (snap: BrainContextSnap) => void;
}

/**
 * Ejecuta una decisión sobre una propuesta del lienzo Brain (aceptar, aprobar y compartir, o descartar).
 * En modo real espera confirmación explícita (`true`) del núcleo antes de aplicar mutaciones locales
 * o anunciar éxito; si falla o cambia el contexto (incluyendo A -> B -> A), conserva la propuesta intacta
 * y libera el bloqueo para permitir reintento.
 */
export async function decidirPropuestaCanvas(params: DecideProposalParams): Promise<DecisionOutcome> {
  const { card, approve, share = false, real, inFlight, context, decideApi, onConfirmed } = params;
  const snap = context.snapshot();
  const key = card.noteId ?? card.id;
  if (inFlight.has(key)) return 'busy';

  if (!real || !card.noteId) {
    onConfirmed(snap);
    return 'confirmed';
  }
  if (!decideApi) return 'failed';

  inFlight.add(key);
  try {
    const ok = await decideApi(card.noteId, approve, share);
    if (ok !== true) return 'failed';
    if (!context.isCurrent(snap)) return 'stale';
    onConfirmed(snap);
    return 'confirmed';
  } catch {
    return 'failed';
  } finally {
    inFlight.delete(key);
  }
}

const sameProposedEdge = (a: CanvasEdge, b: CanvasEdge) =>
  a.from === b.from && a.to === b.to && (a.label ?? '') === (b.label ?? '') && Boolean(a.proposed);

const sameConfirmedEdge = (a: CanvasEdge, b: CanvasEdge) =>
  a.from === b.from && a.to === b.to && (a.label ?? '') === (b.label ?? '') && !a.proposed;

/**
 * Aplica la aceptación o rechazo de una arista propuesta por identidad en lugar de índice de array.
 * Evita corromper otra arista si la lista cambió y evita duplicar una arista ya confirmada.
 */
export function aplicarDecisionArista(edges: readonly CanvasEdge[], target: CanvasEdge, ok: boolean): CanvasEdge[] {
  const idx = edges.findIndex(e => sameProposedEdge(e, target));
  if (idx === -1) return [...edges];
  if (!ok) return edges.filter((_, i) => i !== idx);
  const alreadyConfirmed = edges.some((e, i) => i !== idx && sameConfirmedEdge(e, target));
  if (alreadyConfirmed) return edges.filter((_, i) => i !== idx);
  return edges.map((e, i) => (i === idx ? { ...e, proposed: false } : e));
}

/**
 * Persiste una tarjeta provisional capturando su proyecto de origen antes del await.
 * Sólo la retira de ese proyecto si el núcleo confirma el guardado (`true`).
 */
export async function persistirNotaProvisional(
  cardId: string,
  originProjectId: string,
  saving: Set<string>,
  guardar: () => Promise<boolean>,
  retirarEnProyecto: (projectId: string, id: string) => void,
  confirmadas?: Map<string, Set<string>>,
): Promise<boolean> {
  const key = `${originProjectId}::${cardId}`;
  if (saving.has(key)) return false;
  saving.add(key);
  try {
    const ok = await guardar();
    if (ok) {
      if (confirmadas) {
        let ids = confirmadas.get(originProjectId);
        if (!ids) { ids = new Set(); confirmadas.set(originProjectId, ids); }
        ids.add(cardId);
      }
      retirarEnProyecto(originProjectId, cardId);
    }
    return ok;
  } catch {
    return false;
  } finally {
    saving.delete(key);
  }
}

/** Devuelve los IDs de tarjetas provisionales ya confirmadas que reaparecen en un snapshot rehidratado. */
export function provisionalesObsoletas(
  projectId: string,
  cards: readonly Pick<CanvasCard, 'id' | 'noteId'>[],
  confirmadas: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const ids = confirmadas.get(projectId);
  if (!ids || !ids.size) return [];
  return cards.filter(c => !c.noteId && ids.has(c.id)).map(c => c.id);
}
