// Lo que se le cuenta al agente cuando se le pide algo sobre un trozo de código abierto.
import type { Seleccion } from '../ui/editor';

const MAX_LINEAS = 200;
const partir = (t: string) => t.split(/\r\n|\r|\n/);
const recortar = (l: string[]) => (l.length > MAX_LINEAS ? [...l.slice(0, MAX_LINEAS), `… (${l.length - MAX_LINEAS} líneas más)`] : l).join('\n');
/** Una valla más larga que cualquiera de las que haya dentro: el código puede ser Markdown. */
const bloque = (texto: string, lengua: string) => {
  const v = '`'.repeat(Math.max(3, ...[...texto.matchAll(/`{3,}/g)].map(m => m[0].length + 1)));
  return `${v}${lengua}\n${texto}\n${v}`;
};
export const lineas = (desde: number, hasta: number) => (desde === hasta ? `${desde}` : `${desde}-${hasta}`);
const enLineas = (d: number, h: number) => (d === h ? `línea ${d}` : `líneas ${d}-${h}`);

/** Tramo que cambia entre dos textos, sin las líneas iguales de los extremos. */
export function tramo(antes: string, ahora: string): { desde: number; hasta: number; antes: string[]; ahora: string[] } | null {
  const a = partir(antes), b = partir(ahora);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return null;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return { desde: i + 1, hasta: Math.max(i + 1, b.length - j), antes: a.slice(i, a.length - j), ahora: b.slice(i, b.length - j) };
}

/** `disco` es lo guardado; si difiere de `editor`, el agente no lo vería leyendo el archivo. */
export function encargo(p: { ruta: string; peticion: string; seleccion: Seleccion; disco: string; editor: string; aislada?: boolean }): string {
  const lengua = /\.([a-z0-9]+)$/i.exec(p.ruta)?.[1] ?? '';
  const partes = [`En \`${p.ruta}\`, ${enLineas(p.seleccion.desde, p.seleccion.hasta)}:`, bloque(recortar(partir(p.seleccion.texto)), lengua)];
  const t = p.disco === p.editor ? null : tramo(p.disco, p.editor);
  if (t) partes.push(`He editado este archivo a mano y aún no está guardado (${enLineas(t.desde, t.hasta)}). En el disco sigue la versión anterior. Ahora pone:`, bloque(recortar(t.ahora), lengua));
  // Un agente con su propia copia no ve la carpeta del proyecto.
  if (p.aislada) partes.push('Este código es el de la carpeta del proyecto; tu copia puede ser distinta.');
  return [...partes, p.peticion.trim()].join('\n\n');
}

/** Aviso de una edición a mano ya guardada, para que el agente la tenga en cuenta. */
export function avisoEdicion(ruta: string, antes: string, ahora: string, aislada = false): string {
  const t = tramo(antes, ahora);
  if (!t) return '';
  const donde = `He editado a mano \`${ruta}\` (${enLineas(t.desde, t.hasta)})`;
  return aislada ? `${donde} en la carpeta del proyecto, que tu copia no ve. Ahora pone:\n\n${bloque(recortar(t.ahora), '')}` : `${donde}. Tenlo en cuenta.`;
}
