/**
 * Mensajes propios pintados antes de que el proveedor confirme el envío.
 * Cada envío tiene su identificador: si falla, solo se retira ese (F12).
 */
let seq = 0;

export const localMessageId = () => `local-${Date.now()}-${++seq}`;

export const withoutMessage = <T extends { id: string }>(list: T[], id: string) => list.filter((it) => it.id !== id);

type Item = { id: string; type: string; content?: { text?: string }[] };

/**
 * Integra una lectura del historial que llega después de que la vista ya muestre
 * elementos nuevos (F50). `current` son los elementos añadidos desde que se pidió
 * la lectura (mensajes propios enviados y eventos del proveedor). Si el final del
 * historial ya contiene el principio de `current` (mismo id, o mismo texto visible
 * en un mensaje propio local), se solapan una sola vez; el resto se conserva detrás.
 * Un mensaje repetido solo se solapa si está al final del historial.
 */
export function mergeLateHistory<T extends Item>(history: T[], current: T[], userText: (it: T) => string): T[] {
  const unique = (list: T[]) => {
    const ids = new Set<string>();
    return list.filter((it) => !ids.has(it.id) && !!ids.add(it.id));
  };
  history = unique(history);
  current = unique(current);
  if (!current.length) return history;
  const same = (h: T, c: T) => h.id === c.id
    || (c.id.startsWith('local-') && h.type === 'userMessage' && c.type === 'userMessage' && !!userText(c).trim() && userText(h) === userText(c));
  for (let k = Math.min(history.length, current.length); k > 0; k--) {
    const tail = history.slice(history.length - k);
    if (tail.every((h, i) => same(h, current[i]))) return unique([...history.slice(0, history.length - k), ...current]);
  }
  // Sin solape: lo que ya se ve y no está en el historial se conserva detrás.
  const known = new Set(history.map((h) => h.id));
  return [...history, ...current.filter((c) => !known.has(c.id))];
}
