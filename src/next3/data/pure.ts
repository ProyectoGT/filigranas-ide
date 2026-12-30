// Lógica pura del modo real de Next, sin Solid ni IPC, para poder probarla con node:test.
import type { ComposerChip } from '../../app/domain/slashCommands';
import type { ArchivoAdjunto } from '../../composerAttachments';

type InPart = { kind: 'text'; text: string } | { kind: 'file'; name: string; ready?: ArchivoAdjunto };

/** Borrador con tokens `[Imagen n]`/`[Archivo n]` en su sitio y las fichas numeradas. Omite adjuntos sin leer. */
export function partsToDraft(parts: readonly InPart[]): { draft: string; chips: ComposerChip[] } {
  const chips: ComposerChip[] = [];
  const out: string[] = [];
  for (const p of parts) {
    if (p.kind === 'text') { if (p.text) out.push(p.text); continue; }
    if (!p.ready) continue;
    const ref = chips.length + 1;
    const kind = p.ready.kind === 'image' ? 'image' : 'file';
    chips.push({ label: p.ready.label, bytes: p.ready.bytes, kind, attachment: p.ready.attachment, preview: p.ready.preview, ref });
    out.push(`[${kind === 'image' ? 'Imagen' : 'Archivo'} ${ref}]`);
  }
  return { draft: out.join(' ').replace(/\s+\n/g, '\n'), chips };
}

/**
 * Borrador multimodal por sesión. El texto solo ya vive en el núcleo (`drafts`); aquí se guardan las partes que
 * llevan adjuntos, que el núcleo no puede conservar. Al cambiar de sesión se guardan las de la que se deja y se
 * devuelven las de la que se abre (o null si esa solo tiene texto).
 */
export function swapKeptParts<P extends { kind: string }>(kept: Map<string, P[]>, from: string | undefined, to: string, current: P[]): P[] | null {
  if (from) { if (current.some(x => x.kind === 'file')) kept.set(from, current); else kept.delete(from); }
  return kept.get(to) ?? null;
}

/** Las tarjetas de recuerdos del lienzo se llaman `c<id>`; cualquier otra es propia del usuario. */
export const noteOf = (cardId: string) => {
  if (!/^c(0|[1-9]\d*)$/.test(cardId)) return null;
  const id = Number(cardId.slice(1));
  return Number.isSafeInteger(id) ? id : null;
};

/** Id numérico de una sesión del núcleo, o null si no es un entero decimal seguro (`''` no es la sesión 0). */
export function sessionNumber(sid: string): number | null {
  if (!/^(0|[1-9]\d*)$/.test(sid)) return null;
  const n = Number(sid);
  return Number.isSafeInteger(n) ? n : null;
}

type Edge = { from: string; to: string; label?: string; proposed?: boolean };
type Link = { id: number | null; from: number; to: number };

/** Id numérico seguro de un recuerdo de Brain, o null si no es un entero decimal válido. */
export function recuerdoId(raw: string): number | null {
  if (!/^(0|[1-9]\d*)$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/** Comprueba si una tarjeta apunta a un recuerdo numérico de Brain (no nota propia `c<timestamp>` ni `inf-*`). */
export const esTarjetaRecuerdo = (c: { noteId?: string }) =>
  typeof c.noteId === 'string' && recuerdoId(c.noteId) !== null;

/** Par `desde>hasta` de una arista confirmada entre dos recuerdos, o null si no es una relación de Brain. */
export function parDe(e: Edge): string | null {
  const f = noteOf(e.from), t = noteOf(e.to);
  return e.proposed || f === null || t === null || f === t ? null : `${f}>${t}`;
}
/** Par `desde>hasta` descartando aristas cuyos extremos presentes en el lienzo no son recuerdos (p. ej. nota propia `c<timestamp>`). */
export function parDeLienzo(e: Edge, byId: ReadonlyMap<string, { noteId?: string }>): string | null {
  const f = byId.get(e.from), t = byId.get(e.to);
  if ((f && !esTarjetaRecuerdo(f)) || (t && !esTarjetaRecuerdo(t))) return null;
  return parDe(e);
}
export const paresConfirmados = (edges: readonly Edge[]) => new Set(edges.map(parDe).filter((k): k is string => k !== null));
export const paresConfirmadosDe = (cv: Pick<Tarjetas, 'cards' | 'edges'>) => {
  const byId = new Map(cv.cards.map(c => [c.id, c]));
  return new Set(cv.edges.map(e => parDeLienzo(e, byId)).filter((k): k is string => k !== null));
};
/** Por cada par que el lienzo da por existente, los ID de Brain que mostraba; `null` si se intentó crear y no se confirmó. */
export type Relaciones = Map<string, number[] | null>;
type Tarjetas = { cards: { id: string; noteId?: string; proposed?: boolean }[]; edges: Edge[]; omitted?: string[] };

/** Lista tolerante y sin duplicados de `noteId` quitados explícitamente del lienzo. */
export function parseOmitted(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const v of raw) if (typeof v === 'string' && v) seen.add(v);
  return [...seen];
}

/** IDs numéricos en `omitted` que no están presentes en `loadedIds`. */
export function omittedFaltantes(raw: unknown, loadedIds: ReadonlySet<string>): string[] {
  return parseOmitted(raw).filter(id => !loadedIds.has(id) && recuerdoId(id) !== null);
}

/** IDs numéricos de tarjetas colocadas en el lienzo que no están presentes en `loadedIds`. */
export function tarjetasFaltantes(cards: readonly { noteId?: string }[] | undefined, loadedIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(cards)) return [];
  const seen = new Set<string>();
  for (const c of cards) {
    if (typeof c?.noteId === 'string' && !loadedIds.has(c.noteId) && recuerdoId(c.noteId) !== null) seen.add(c.noteId);
  }
  return [...seen];
}

/** Devuelve el lienzo con `omitted` normalizado, o sin esa clave si está vacía. */
export function conOmitted<C extends object>(cv: C, omitted: readonly string[]): C {
  const clean = parseOmitted(omitted);
  if (!clean.length) {
    const { omitted: _, ...rest } = cv as C & { omitted?: string[] };
    return rest as C;
  }
  return { ...cv, omitted: clean } as C;
}

/**
 * Retira una tarjeta del lienzo sin archivar el recuerdo ni borrar relaciones de Brain.
 * Solo añade `noteId` a `omitted` si es un recuerdo numérico y no queda ninguna otra tarjeta suya.
 * Conserva una arista tocada solo si une dos recuerdos reales y consta ya en Brain (`enBrain`),
 * para no desvincular relaciones existentes ni arrastrar aristas pendientes o de notas propias `c<timestamp>`.
 */
export function quitarTarjeta<C extends Tarjetas>(
  cv: C,
  cardId: string,
  enBrain: (par: string) => boolean = () => false,
): C {
  const target = cv.cards.find(c => c.id === cardId);
  if (!target) return cv;
  const targetIsMemory = esTarjetaRecuerdo(target);
  const byId = new Map(cv.cards.map(c => [c.id, c]));
  const cards = cv.cards.filter(c => c.id !== cardId);
  const edges = cv.edges.filter(e => {
    if (e.from !== cardId && e.to !== cardId) return true;
    if (!targetIsMemory) return false;
    const par = parDeLienzo(e, byId);
    return par !== null && enBrain(par);
  });
  const omitted = parseOmitted(cv.omitted);
  if (targetIsMemory && target.noteId && !cards.some(c => c.noteId === target.noteId)) {
    omitted.push(target.noteId);
  }
  return conOmitted({ ...cv, cards, edges }, omitted);
}

/**
 * Vuelve a colocar en el lienzo un recuerdo que se había quitado y lo saca de `omitted`.
 * Si ya tiene tarjeta en el lienzo, solo limpia `omitted` si estaba ahí.
 */
export function recolocarNota<C extends { cards: { id: string; noteId?: string; x: number; y: number; w: number; proposed?: boolean }[]; omitted?: string[] }>(
  cv: C,
  note: { id: string; status?: string },
): C {
  const prevOmitted = parseOmitted(cv.omitted);
  const nextOmitted = prevOmitted.filter(id => id !== note.id);
  if (cv.cards.some(c => c.noteId === note.id)) {
    return nextOmitted.length === prevOmitted.length ? cv : conOmitted(cv, nextOmitted);
  }
  const k = cv.cards.length;
  const card = { id: 'c' + note.id, noteId: note.id, x: 40 + (k % 3) * 300, y: 40 + Math.floor(k / 3) * 200, w: 260, proposed: note.status === 'proposal' };
  return conOmitted({ ...cv, cards: [...cv.cards, card] }, nextOmitted);
}

/**
 * Lienzo sin las tarjetas de un recuerdo o propuesta que ya no existe. Las relaciones que ya estaban en Brain (`enBrain`)
 * no se tocan; las que faltaba crear se quitan, porque el núcleo ya no las admite.
 */
export function sinNota<C extends Tarjetas>(cv: C, noteId: string, enBrain: (par: string) => boolean): C {
  const fuera = new Set(cv.cards.filter(c => c.noteId === noteId).map(c => c.id));
  const omitted = parseOmitted(cv.omitted).filter(id => id !== noteId);
  return conOmitted(
    { ...cv, cards: cv.cards.filter(c => !fuera.has(c.id)), edges: cv.edges.filter(e => { const par = parDe(e); return (!fuera.has(e.from) && !fuera.has(e.to)) || (par !== null && enBrain(par)); }) },
    omitted,
  );
}

/**
 * Lienzo con una propuesta ya aceptada: su tarjeta pasa a ser la del recuerdo `entrada` que devolvió el núcleo, con su
 * sitio, tamaño y conexiones. Si ese recuerdo ya se había colocado aparte, queda una sola tarjeta con las conexiones de ambas.
 */
export function conAceptada<C extends Tarjetas>(cv: C, noteId: string, entrada: number): C {
  const suya = cv.cards.find(c => c.noteId === noteId);
  if (!suya) return cv;
  const nota = String(entrada), id = 'c' + nota;
  const viejas = new Set(cv.cards.filter(c => c.noteId === noteId || c.noteId === nota).map(c => c.id));
  const vistas = new Set<string>();
  const edges = cv.edges.flatMap(e => {
    if (!viejas.has(e.from) && !viejas.has(e.to)) return [e];
    const n = { ...e, from: viejas.has(e.from) ? id : e.from, to: viejas.has(e.to) ? id : e.to, proposed: false };
    const clave = JSON.stringify([n.from, n.to, n.label ?? '']);
    if (n.from === n.to || vistas.has(clave)) return [];
    vistas.add(clave);
    return [n];
  });
  const omitted = parseOmitted(cv.omitted).filter(x => x !== nota);
  return conOmitted({ ...cv, cards: cv.cards.flatMap(c => (c === suya ? [{ ...c, id, noteId: nota, proposed: false }] : viejas.has(c.id) ? [] : [c])), edges }, omitted);
}

/** Qué relaciones crear y cuáles borrar en Brain para que coincidan con las aristas confirmadas entre recuerdos. */
export function linkPlan(edges: readonly Edge[], links: readonly Link[]): { create: [number, number][]; remove: number[] } {
  const want = paresConfirmados(edges);
  // Todas las relaciones de cada par: un duplicado no debe ocultar a otro.
  const have = new Map<string, Link[]>();
  for (const l of links) { const k = `${l.from}>${l.to}`; have.set(k, [...(have.get(k) ?? []), l]); }
  const create = [...want].filter(k => !have.has(k)).map(k => k.split('>').map(Number) as [number, number]);
  const remove: number[] = [];
  for (const [k, ls] of have) {
    // Se conserva una sola relación de cada par deseado (la primera); el resto se retira.
    const extra = want.has(k) ? ls.slice(1) : ls;
    for (const l of extra) if (l.id !== null) remove.push(l.id);
  }
  return { create, remove: [...new Set(remove)].sort((a, b) => a - b) };
}

/** Destino de QA: la URL completa va al runtime; la allowlist de la política solo recibe el origen. */
export function qaTarget(raw: string): { url: string; origin: string; pageKey: string } | null {
  try {
    const u = new URL(raw.trim());
    // Sólo páginas web con origen real: javascript:, file:, data:, blob: o about: no son destinos de QA.
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
    return { url: u.href, origin: u.origin, pageKey: (u.pathname || '/') + u.search };
  } catch { return null; }
}

/** Acciones de QA que cambian la página: necesitan concesión (qa_mutation_grant) antes de ejecutarse. */
export const QA_MUTATING: ReadonlySet<string> = new Set(['click', 'fill', 'select', 'key', 'drag']);

/** Documento del lienzo: `null` si no hay guardado (vacío válido), `undefined` si la lectura falló o no es un documento. */
export function parseLayout(r: PromiseSettledResult<string | null | undefined>): Record<string, any> | null | undefined {
  if (r.status !== 'fulfilled') return undefined;
  if (!r.value) return null;
  try { const d = JSON.parse(r.value); return d && typeof d === 'object' && !Array.isArray(d) ? d : undefined; } catch { return undefined; }
}
