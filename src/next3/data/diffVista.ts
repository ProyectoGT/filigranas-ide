// Vista de un diff grande sin bloquear la interfaz: pliega los tramos sin cambios con contexto,
// como `git diff -U3`, y pinta por páginas. No altera el diff: un pliegue se puede abrir y
// «Mostrar más» enseña el resto; ningún cambio queda oculto sin indicarlo.

export type FilaDiff = { texto: string; tipo: string };
export type FilaVista = FilaDiff | { tipo: 'fold'; texto: string; desde: number; hasta: number };

export const CONTEXTO = 3;
export const PAGINA = 2000;

const cambia = (f: FilaDiff) => f.tipo === 'add' || f.tipo === 'del';

/**
 * Pliega los tramos sin cambios de más de `2·contexto + 1` filas. `abiertos` contiene el índice
 * inicial (`desde`) de cada pliegue que el usuario abrió. Un diff sin ningún cambio no se pliega.
 */
export function plegar(filas: FilaDiff[], abiertos: ReadonlySet<number> = new Set(), contexto = CONTEXTO): FilaVista[] {
  if (!filas.some(cambia)) return filas;
  const out: FilaVista[] = [];
  let i = 0;
  while (i < filas.length) {
    if (cambia(filas[i]) || filas[i].tipo === 'quiet') { out.push(filas[i++]); continue; }
    let fin = i;
    while (fin < filas.length && !cambia(filas[fin]) && filas[fin].tipo !== 'quiet') fin++;
    // Contexto antes del siguiente cambio y después del anterior; en los bordes del archivo solo uno.
    const tras = i === 0 ? 0 : contexto;
    const antes = fin === filas.length ? 0 : contexto;
    const desde = i + tras;
    const hasta = fin - antes;
    if (hasta - desde > 1 && !abiertos.has(desde)) {
      out.push(...filas.slice(i, desde));
      const n = hasta - desde;
      out.push({ tipo: 'fold', texto: `⋯ ${n.toLocaleString('es')} líneas sin cambios`, desde, hasta });
      out.push(...filas.slice(hasta, fin));
    } else {
      out.push(...filas.slice(i, fin));
    }
    i = fin;
  }
  return out;
}

/** Primera página y lo que queda; `paginas` crece con «Mostrar más». */
export function paginar<T>(filas: T[], paginas: number, pagina = PAGINA): { visibles: T[]; restantes: number } {
  const n = Math.max(1, paginas) * pagina;
  return { visibles: filas.length > n ? filas.slice(0, n) : filas, restantes: Math.max(0, filas.length - n) };
}
