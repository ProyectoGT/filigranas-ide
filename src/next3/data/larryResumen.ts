// Resumen de Larry: funciones puras sobre el inventario de ramas y el estado de Git.
// La UI sólo presenta; las decisiones sobre estado desconocido no se disfrazan de datos ciertos.
import type { BranchEntry, BranchInventory, Change } from '../../ipc';

export type ConteoCambios = { total: number; preparados: number; sinPreparar: number; conflictos: number };
export type EstadoArbol = 'desconocido' | 'limpio' | 'preparado' | 'sin-preparar' | 'mixto' | 'conflictos';
export type EstadoRemoto = 'desconocido' | 'sin-remoto' | 'con-remoto';
export type LecturaGithub = 'cargando' | 'ok' | 'error';
export type PrResumen = { n: number; branch: string; state: string; checks: string[][] };

/** Un conflicto real lo marca `status === '!'`; `unstaged: 'U'` es un archivo sin seguimiento. */
export function contarCambios(changes: Change[] | null | undefined): ConteoCambios {
  let preparados = 0, sinPreparar = 0, conflictos = 0;
  for (const c of changes ?? []) {
    if (c.status === '!') { conflictos++; continue; }
    if (c.staged?.trim()) preparados++;
    if (c.unstaged?.trim()) sinPreparar++;
  }
  return { total: changes?.length ?? 0, preparados, sinPreparar, conflictos };
}

export function estadoArbol(cambios: ConteoCambios | null): EstadoArbol {
  if (!cambios) return 'desconocido';
  if (cambios.conflictos > 0) return 'conflictos';
  if (cambios.preparados > 0 && cambios.sinPreparar > 0) return 'mixto';
  if (cambios.preparados > 0) return 'preparado';
  if (cambios.sinPreparar > 0) return 'sin-preparar';
  if (cambios.total === 0) return 'limpio';
  return 'desconocido';
}

export function estadoRemoto(inv: BranchInventory | null): EstadoRemoto {
  if (!inv) return 'desconocido';
  return inv.hasRemote ? 'con-remoto' : 'sin-remoto';
}

export function ramaDe(inv: BranchInventory | null, nombre: string | null | undefined): BranchEntry | null {
  if (!inv || !nombre) return null;
  return inv.branches.find(b => b.name === nombre) ?? null;
}

/** Divergencia con el upstream o con la remota equivalente, sin inventar un cero cuando no hay referencia. */
export function describirDivergencia(ahead: number, behind: number, tieneReferencia = true): string {
  if (!tieneReferencia) return 'Sin referencia remota';
  if (!Number.isFinite(ahead) || !Number.isFinite(behind) || ahead < 0 || behind < 0) return 'Divergencia desconocida';
  if (ahead === 0 && behind === 0) return 'Al día';
  if (ahead > 0 && behind > 0) return `+${ahead} por publicar · −${behind} por integrar`;
  if (ahead > 0) return `+${ahead} por publicar`;
  return `−${behind} por integrar`;
}

function prioridadEstadoPr(p: { state?: string }): number {
  const s = typeof p.state === 'string' ? p.state.trim().toLowerCase() : '';
  if (s === 'open' || s === 'draft') return 0;
  if (s === 'merged') return 1;
  return 2;
}

/** Una PR de otra rama no demuestra nada sobre la rama actual; si hay varias de la misma rama, prioriza abierta/borrador vigente. */
export function prDeRama<T extends { branch: string; state?: string }>(prs: T[], branch: string | null): T | null {
  if (!branch) return null;
  const suffix = ':' + branch;
  let best: T | null = null;
  let bestPrio = Number.POSITIVE_INFINITY;
  let bestExact = false;
  for (const p of prs) {
    const exact = p.branch === branch;
    if (!exact && !p.branch.endsWith(suffix)) continue;
    const prio = prioridadEstadoPr(p);
    if (!best || prio < bestPrio || (prio === bestPrio && exact && !bestExact)) {
      best = p;
      bestPrio = prio;
      bestExact = exact;
    }
  }
  return best;
}

export function contarChecks(checks: string[][]): { ok: number; mal: number; pendientes: number } {
  let ok = 0, mal = 0, pendientes = 0;
  for (const [, estado] of checks) {
    if (estado === 'ok') ok++;
    else if (estado === 'bad') mal++;
    else pendientes++;
  }
  return { ok, mal, pendientes };
}

export function etiquetaIntegracion(b: BranchEntry): string {
  if (!b.local) return 'Sólo remota';
  if (b.mergedIntoDefault) return 'Integrada en la base';
  if (!b.published) return 'Sin publicar';
  return 'Publicada';
}

export type RamaTarea = { rama: string; base: string | null; worktree: string | null; publicada: boolean | null; integrada: boolean | null };
export type ResumenLarry = {
  disponible: boolean;
  repo: string | null;
  remoto: EstadoRemoto;
  ramaActual: string | null;
  head: string | null;
  base: string | null;
  checkout: string | null;
  divergencia: string;
  cambios: ConteoCambios | null;
  arbol: EstadoArbol;
  tarea: RamaTarea | null;
  pr: { n: number; estado: string; ok: number; mal: number; pendientes: number } | null;
  prTarea: { n: number; estado: string; ok: number; mal: number; pendientes: number } | null;
  github: LecturaGithub;
  githubMensaje: string | null;
};

export function construirResumen(args: {
  inventory: BranchInventory | null;
  branch: string | null;
  upstream?: string | null;
  ahead: number;
  behind: number;
  cambios: ConteoCambios | null;
  sessionBranch: string | null;
  sessionBase?: string | null;
  sessionWorktree?: string | null;
  checkout: string | null;
  prs: PrResumen[];
  github: LecturaGithub;
  githubMensaje?: string | null;
}): ResumenLarry {
  const inv = args.inventory;
  const rama = inv?.activeBranch ?? args.branch ?? null;
  const actual = ramaDe(inv, rama);
  const tareaEntry = ramaDe(inv, args.sessionBranch);
  // El inventario manda; si no trae referencia, el estado de Git puede aportarla sólo si corresponde a la misma rama.
  const actualTieneRef = !!actual && (actual.upstream !== null || actual.remote);
  const gitMismaRama = !rama || !args.branch || args.branch === rama;
  const gitTieneRef = !!args.upstream && gitMismaRama;
  const divergencia = actual && actualTieneRef
    ? describirDivergencia(actual.ahead, actual.behind, true)
    : describirDivergencia(args.ahead, args.behind, actualTieneRef || gitTieneRef);
  const pr = prDeRama(args.prs, rama);
  const checks = pr ? contarChecks(pr.checks) : null;
  const prTareaRaw = args.sessionBranch && args.sessionBranch !== rama ? prDeRama(args.prs, args.sessionBranch) : null;
  const checksTarea = prTareaRaw ? contarChecks(prTareaRaw.checks) : null;
  return {
    disponible: !!inv,
    repo: inv?.repository ?? null,
    remoto: estadoRemoto(inv),
    ramaActual: rama,
    head: inv?.headSha?.slice(0, 7) ?? null,
    base: inv?.defaultBranch ?? null,
    checkout: actual?.worktreePath ?? args.checkout ?? null,
    divergencia,
    cambios: args.cambios,
    arbol: estadoArbol(args.cambios),
    tarea: args.sessionBranch ? {
      rama: args.sessionBranch,
      base: args.sessionBase ?? inv?.defaultBranch ?? null,
      worktree: tareaEntry?.worktreePath ?? args.sessionWorktree ?? null,
      publicada: tareaEntry ? tareaEntry.published : null,
      integrada: tareaEntry ? tareaEntry.mergedIntoDefault : null,
    } : null,
    pr: pr && checks ? { n: pr.n, estado: pr.state, ...checks } : null,
    prTarea: prTareaRaw && checksTarea ? { n: prTareaRaw.n, estado: prTareaRaw.state, ...checksTarea } : null,
    github: args.github,
    githubMensaje: args.githubMensaje ?? null,
  };
}
