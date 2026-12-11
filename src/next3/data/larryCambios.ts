// Cambios de Larry: clasificación, filtros y textos sobre el estado real de Git.
// Un recuento ausente no es cero: null significa «no disponible» (binario o fuera del numstat).
import type { Change } from '../../ipc';

export type LadoDiff = 'indice' | 'arbol';
export type FiltroCambios = 'todos' | LadoDiff | 'conflictos';
export type TonoArchivo = 'ok' | 'warn' | 'bad' | 'idle';
export type LadoCambio = { lado: LadoDiff; letra: string; etiqueta: string };
export type EstadoArchivo = { etiqueta: string; tono: TonoArchivo; lado: LadoDiff | null; lados: LadoDiff[]; cambios: LadoCambio[] };
export type ConteoFuentes = { total: number; indice: number; arbol: number; conflictos: number };

const ETIQUETA_LETRA: Record<string, string> = {
  A: 'Añadido',
  M: 'Modificado',
  D: 'Eliminado',
  R: 'Renombrado',
  C: 'Copiado',
  T: 'Tipo cambiado',
  U: 'Sin seguimiento',
  '!': 'Conflicto',
};

export function etiquetaLetra(letra: string): string {
  return ETIQUETA_LETRA[letra] ?? `Cambio ${letra}`;
}

/** Sin marcas por lado seguimos mostrando el cambio: no se oculta por no saber de dónde viene. */
export function estadoArchivo(c: Change): EstadoArchivo {
  if (c.status === '!') {
    return { etiqueta: 'Conflicto', tono: 'bad', lado: null, lados: [], cambios: [{ lado: 'indice', letra: '!', etiqueta: 'Conflicto' }] };
  }
  if (!c.staged && (c.status === 'U' || c.unstaged === 'U')) {
    return { etiqueta: 'Sin seguimiento', tono: 'warn', lado: 'arbol', lados: ['arbol'], cambios: [{ lado: 'arbol', letra: 'U', etiqueta: 'Sin seguimiento' }] };
  }
  const cambios: LadoCambio[] = [];
  if (c.staged) cambios.push({ lado: 'indice', letra: c.staged, etiqueta: etiquetaLetra(c.staged) });
  if (c.unstaged) cambios.push({ lado: 'arbol', letra: c.unstaged, etiqueta: etiquetaLetra(c.unstaged) });
  if (!cambios.length) cambios.push({ lado: 'arbol', letra: c.status || '?', etiqueta: etiquetaLetra(c.status || '?') });
  const lados = [...new Set(cambios.map(x => x.lado))];
  const indice = cambios.find(x => x.lado === 'indice');
  const arbol = cambios.find(x => x.lado === 'arbol');
  const etiqueta = c.orig || c.status === 'R'
    ? 'Renombrado'
    : cambios.length === 1
      ? cambios[0].etiqueta
      : indice && arbol && indice.letra === arbol.letra
        ? indice.etiqueta
        : 'Índice y árbol';
  const tono: TonoArchivo = c.status === 'D' || c.staged === 'D' || c.unstaged === 'D' ? 'bad' : 'warn';
  return { etiqueta, tono, lado: lados.includes('indice') ? 'indice' : lados[0] ?? null, lados, cambios };
}

/** El lado que se abre primero: lo preparado si existe; si no, el árbol de trabajo. */
export function ladoInicial(c: Change): LadoDiff {
  const e = estadoArchivo(c);
  return e.lados.includes('indice') ? 'indice' : 'arbol';
}

export function cambiosVisibles(changes: Change[] | null | undefined, filtro: FiltroCambios): Change[] {
  const lista = changes ?? [];
  if (filtro === 'todos') return lista;
  return lista.filter(c => filtro === 'conflictos' ? c.status === '!' : estadoArchivo(c).lados.includes(filtro));
}

export function contarFuentes(changes: Change[] | null | undefined): ConteoFuentes {
  let indice = 0, arbol = 0, conflictos = 0;
  for (const c of changes ?? []) {
    if (c.status === '!') { conflictos++; continue; }
    if (c.staged) indice++;
    if (c.unstaged) arbol++;
  }
  return { total: changes?.length ?? 0, indice, arbol, conflictos };
}

/** `null` no es 0: no hay recuento de líneas (binario, submodule o lectura incompleta). */
export function resumenLineas(c: Change): { texto: string; conocido: boolean } {
  if (typeof c.adds !== 'number' || typeof c.dels !== 'number') return { texto: 'sin recuento', conocido: false };
  return { texto: `+${c.adds} −${c.dels}`, conocido: true };
}

/** Un archivo borrado no se puede abrir en el editor; uno en conflicto sí. */
export function existeEnDisco(c: Change): boolean {
  if (c.unstaged === 'U' || c.unstaged === 'A') return true;
  return c.unstaged !== 'D' && c.status !== 'D' && c.staged !== 'D';
}

export function mensajeErrorDiff(error: string): string {
  if (/binari/i.test(error)) return 'Archivo binario: Git no muestra un diff de texto.';
  if (/demasiado grande/i.test(error)) return 'Archivo demasiado grande para mostrar el diff completo.';
  if (/UTF-8|codificaci/i.test(error)) return 'El archivo no está en UTF-8; no se puede mostrar como texto.';
  return error.trim() || 'No se pudo cargar el diff.';
}

/** Git devuelve dos registros para una eliminación preparada y el mismo archivo recreado sin seguimiento. */
export function unirCambiosPorRuta(changes: Change[]): Change[] {
  const files = new Map<string, Change>();
  for (const c of changes) {
    const previous = files.get(c.path);
    if (!previous) { files.set(c.path, { ...c }); continue; }
    files.set(c.path, {
      ...previous,
      staged: previous.staged || c.staged,
      unstaged: previous.unstaged || c.unstaged,
      adds: null, dels: null,
    });
  }
  return [...files.values()];
}
