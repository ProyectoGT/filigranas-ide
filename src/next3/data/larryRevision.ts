import type { Change } from '../../ipc';

export type AccionIndice = 'preparar' | 'retirar';
export type SeleccionIndice = { archivos: string[]; rutas: string[] };

/** La selección siempre nombra archivos, nunca patrones ni fragmentos de texto. */
export function seleccionIndice(changes: Change[], selected: string[], action: AccionIndice): SeleccionIndice {
  const archivos: string[] = [];
  const rutas = new Set<string>();
  for (const path of new Set(selected)) {
    const c = changes.find(x => x.path === path);
    if (!c) throw new Error('La selección ya no coincide con los cambios. Actualiza antes de continuar.');
    if (c.status === '!') continue;
    const side = action === 'preparar' ? c.unstaged : c.staged;
    if (!side) continue;
    archivos.push(c.path);
    // Un rename son dos rutas en Git: no dejar preparada una eliminación huérfana.
    // Si el rename ya está en el índice y sólo se prepara otra edición, basta la ruta nueva.
    if (side === 'R' && c.orig) rutas.add(c.orig);
    rutas.add(c.path);
  }
  return { archivos, rutas: [...rutas] };
}
