// Inserciones explícitas en el compositor: Studio y Brain empujan texto a una sesión concreta.
// Con el compositor de esa sesión montado se inserta en sus partes (sin pisar adjuntos ni cursor);
// si no, queda en el borrador de esa sesión y se adopta al abrirla.
import type { Part } from '../types';

/** Partes con adjuntos de cada sesión, para que cambiar de conversación no las pierda. */
export const kept = new Map<string, Part[]>();

type Handler = (text: string, sep: string) => void;
const mounted = new Map<string, Handler[]>();

/** Registra el compositor montado de una sesión. Devuelve la baja. */
export function registerComposer(sid: string, h: Handler): () => void {
  mounted.set(sid, [...(mounted.get(sid) ?? []), h]);
  return () => { const rest = (mounted.get(sid) ?? []).filter(x => x !== h); if (rest.length) mounted.set(sid, rest); else mounted.delete(sid); };
}

/** Añade `text` al final de `base`, separado con `sep` salvo que ya haya un espacio o salto. */
export const appendText = (base: string, text: string, sep: string) => `${base}${base && !/\s$/.test(base) ? sep : ''}${text}`;

/** Inserta `text` en el texto activo (en el cursor si se conoce, si no al final). Conserva adjuntos y el resto de partes. */
export function insertText(parts: readonly Part[], active: number, pos: number | null, text: string, sep: string): { parts: Part[]; index: number; caret: number } {
  let i = parts[active]?.kind === 'text' ? active : parts.map(x => x.kind).lastIndexOf('text');
  const out: Part[] = [...parts];
  if (i < 0) { out.push({ kind: 'text', text: '' }); i = out.length - 1; pos = null; }
  const cur = (out[i] as { text: string }).text, at = pos == null || Number.isNaN(pos) ? cur.length : Math.max(0, Math.min(Math.floor(pos), cur.length));
  const before = appendText(cur.slice(0, at), text, sep), rest = cur.slice(at);
  const glue = rest && !/^\s/.test(rest) ? ' ' : '';
  out[i] = { kind: 'text', text: before + glue + rest };
  return { parts: out, index: i, caret: before.length + glue.length };
}

/**
 * Pide insertar `text` en la sesión `sid`. Con su compositor montado lo recibe una sola vez; si no, se guarda en
 * las partes retenidas de esa sesión (si tiene adjuntos) o en su borrador. Nunca toca otra sesión.
 */
export function insertIntoComposer(sid: string, text: string, sep: string, draft: { get: (sid: string) => string; set: (sid: string, t: string) => void }): void {
  const h = mounted.get(sid)?.[0];
  if (h) { h(text, sep); return; }
  const k = kept.get(sid);
  if (k) { kept.set(sid, insertText(k, k.length - 1, null, text, sep).parts); return; }
  draft.set(sid, appendText(draft.get(sid), text, sep));
}
