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
export const noteOf = (cardId: string) => (/^c\d+$/.test(cardId) ? Number(cardId.slice(1)) : null);

type Edge = { from: string; to: string; proposed?: boolean };
type Link = { id: number | null; from: number; to: number };

/** Qué relaciones crear y cuáles borrar en Brain para que coincidan con las aristas confirmadas entre recuerdos. */
export function linkPlan(edges: readonly Edge[], links: readonly Link[]): { create: [number, number][]; remove: number[] } {
  const want = new Set<string>();
  for (const e of edges) {
    if (e.proposed) continue;
    const f = noteOf(e.from), t = noteOf(e.to);
    if (f !== null && t !== null && f !== t) want.add(`${f}>${t}`);
  }
  const have = new Map(links.map(l => [`${l.from}>${l.to}`, l]));
  const create = [...want].filter(k => !have.has(k)).map(k => k.split('>').map(Number) as [number, number]);
  const remove = [...have].filter(([k, l]) => !want.has(k) && l.id !== null).map(([, l]) => l.id as number);
  return { create, remove };
}

/** Destino de QA: la URL completa va al runtime; la allowlist de la política solo recibe el origen. */
export function qaTarget(raw: string): { url: string; origin: string; pageKey: string } | null {
  try { const u = new URL(raw); return { url: u.href, origin: u.origin, pageKey: (u.pathname || '/') + u.search }; } catch { return null; }
}

/** Acciones de QA que cambian la página: necesitan concesión (qa_mutation_grant) antes de ejecutarse. */
export const QA_MUTATING: ReadonlySet<string> = new Set(['click', 'fill', 'select', 'key', 'drag']);

/** Documento del lienzo: `null` si no hay guardado (vacío válido), `undefined` si la lectura falló o no es un documento. */
export function parseLayout(r: PromiseSettledResult<string | null | undefined>): Record<string, any> | null | undefined {
  if (r.status !== 'fulfilled') return undefined;
  if (!r.value) return null;
  try { const d = JSON.parse(r.value); return d && typeof d === 'object' && !Array.isArray(d) ? d : undefined; } catch { return undefined; }
}

/** Guarda una nota provisional del lienzo: se retira sólo tras confirmar el guardado; un fallo la conserva y un reintento no la duplica. */
export async function confirmarNota(id: string, enCurso: Set<string>, guardar: () => Promise<boolean>, retirar: (id: string) => void): Promise<boolean> {
  if (enCurso.has(id)) return false;
  enCurso.add(id);
  try { const ok = await guardar(); if (ok) retirar(id); return ok; } catch { return false; } finally { enCurso.delete(id); }
}
