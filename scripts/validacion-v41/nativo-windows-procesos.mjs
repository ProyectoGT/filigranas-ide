import { leerContadores, procesos } from './nativo-windows-guardas.mjs';

const MB = bytes => Math.round(bytes / 1048576 * 10) / 10;

export function arbol(raiz, lista = procesos()) {
  const hijos = new Map();
  for (const p of lista) { if (!hijos.has(p.ParentProcessId)) hijos.set(p.ParentProcessId, []); hijos.get(p.ParentProcessId).push(p); }
  const raizP = lista.find(p => p.ProcessId === raiz);
  if (!raizP) return [];
  const out = [raizP]; const cola = [raizP];
  while (cola.length) {
    const p = cola.shift();
    // Un PID reutilizado por un proceso anterior a su «padre» no es hijo suyo.
    for (const h of hijos.get(p.ProcessId) ?? []) if (h.Creado >= p.Creado && !out.includes(h)) { out.push(h); cola.push(h); }
  }
  return out;
}
/** Contadores crudos por PID: memoria y tiempo de CPU acumulado (100 ns). */
export function contadores(t) {
  const filas = leerContadores(t, ['WorkingSet', 'WorkingSetPrivate', 'PrivateBytes', 'PercentProcessorTime', 'Timestamp_Sys100NS']);
  return filas.map(f => ({ pid: f.IDProcess, nombre: f.Name, ws: Number(f.WorkingSet), wsPrivado: Number(f.WorkingSetPrivate), privados: Number(f.PrivateBytes), cpu100ns: Number(f.PercentProcessorTime), ts: Number(f.Timestamp_Sys100NS) }));
}
/** Categoría de un proceso del árbol para separar el consumo propio del ajeno. */
const PROVEEDORES = /^(codex|claude|opencode|agy|antigravity|gemini)/i;
function categoria(nombre, padres) {
  const n = nombre.replace(/#\d+$/, '');
  if (n === 'filigranas') return 'filigranas';
  if (n === 'msedgewebview2') return 'webview2';
  // Un conhost o node que cuelga de un proveedor es parte del proveedor.
  if (PROVEEDORES.test(n) || padres.some(p => PROVEEDORES.test(p))) return 'proveedores';
  return 'otros';
}
export function memoria(raiz, porProceso = false) {
  const t = arbol(raiz); const c = contadores(t);
  const porPid = new Map(t.map(p => [p.ProcessId, p]));
  const padres = pid => { const out = []; let p = porPid.get(pid); while (p && p.ProcessId !== raiz) { p = porPid.get(p.ParentProcessId); if (p) out.push(p.Name.replace(/\.exe$/i, '')); } return out; };
  const suma = (k, xs = c) => xs.reduce((s, x) => s + x[k], 0);
  const cat = x => categoria(x.nombre, padres(x.pid));
  const categorias = {};
  for (const k of ['filigranas', 'webview2', 'proveedores', 'otros']) { const xs = c.filter(x => cat(x) === k); categorias[k] = { procesos: xs.length, wsPrivadoMB: MB(suma('wsPrivado', xs)) }; }
  return { procesos: c.length, wsPrivadoMB: MB(suma('wsPrivado')), wsTotalMB: MB(suma('ws')), privadosMB: MB(suma('privados')), categorias,
    detalle: c.map(x => ({ pid: x.pid, nombre: x.nombre, categoria: cat(x), tipo: porPid.get(x.pid)?.Tipo ?? null, wsPrivadoMB: MB(x.wsPrivado),
      ...(porProceso ? { creado: porPid.get(x.pid).Creado, privadosMB: MB(x.privados) } : {}) })) };
}
