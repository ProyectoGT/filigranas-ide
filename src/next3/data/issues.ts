// Issues de GitHub en Next (LAR-07 / RF-18): estados estrictos de lectura (CA-07), filtros con
// secuencia monotónica, búsqueda local y saneado estricto de URLs externas (CA-08). Sin Solid ni
// IPC directo (los contratos de `githubIssues` llegan inyectados), para probar carreras con node:test.

import type { IssueDetail, IssueSummary, RepoIssue, RepoIssues } from '../../ipc';

/** Estados de lectura excluyentes (CA-07): `error` nunca se disfraza de `vacio`. */
export type CargaIssues = 'cargando' | 'error' | 'vacio' | 'listo';
export type FiltroEstado = 'open' | 'closed' | 'all';
export const FILTROS: FiltroEstado[] = ['open', 'closed', 'all'];
export const ETIQUETA_FILTRO: Record<FiltroEstado, string> = { open: 'Abiertas', closed: 'Cerradas', all: 'Todas' };
export const LIMITE_DEFECTO = 40;

/** El contrato #211 aún no envía `assignees`: se acepta opcional para que la búsqueda no mienta cuando llegue. */
export type IssueFiltrable = IssueSummary & { assignees?: string[] | null };

export function esFiltroEstado(raw: unknown): raw is FiltroEstado {
  return raw === 'open' || raw === 'closed' || raw === 'all';
}

/** Límite del contrato (1..=100); cualquier otra cosa cae en el 40 por defecto, sin sustitución silenciosa de un valor raro. */
export function limiteIssues(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 100 ? raw : LIMITE_DEFECTO;
}

/** CA-07: carga, error, vacío y listo son excluyentes; una respuesta con `error`/`errorKind` reales es error. */
export function clasificarLectura(r: Pick<RepoIssues, 'error' | 'errorKind' | 'issues'>): CargaIssues {
  if (r.error) return 'error';
  if (!Array.isArray(r.issues)) return 'error';
  return r.issues.length === 0 ? 'vacio' : 'listo';
}

const ETIQUETAS_ERROR: Record<string, string> = {
  auth_required: 'GitHub no está conectado: inicia sesión con `gh auth login`.',
  cli_unavailable: 'La CLI `gh` no está disponible.',
  not_found: 'No se encontró `gh` o la ruta consultada.',
  network_or_timeout: 'Red caída o tiempo de espera agotado.',
  rate_limited: 'GitHub limitó la tasa de consultas; reintenta más tarde.',
  no_remote: 'El proyecto no tiene remoto configurado.',
  not_github: 'El remoto del proyecto no es un repositorio de GitHub.',
  resolution_failed: 'No se pudo resolver el repositorio del proyecto.',
  validation_or_conflict: 'La respuesta de GitHub no pasó la validación del contrato.',
};

/** Texto humano para el `errorKind` real; lo desconocido se declara, no se inventa. */
export function etiquetaErrorKind(kind: string | null): string {
  if (!kind) return 'Fallo desconocido al leer las issues.';
  return ETIQUETAS_ERROR[kind] ?? 'Fallo al leer las issues.';
}

/**
 * CA-08: sólo se enlaza al exterior una URL `http(s)` bienformada. `javascript:`, `data:`, vacías,
 * con espacios o tabulaciones internas (que el navegador ignoraría) y malformadas se bloquean.
 */
export function urlExterna(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(t)) return null;
  if (!/^https?:\/\//i.test(t)) return null;
  try {
    const u = new URL(t);
    if (!u.hostname || (u.protocol !== 'https:' && u.protocol !== 'http:')) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** El cuerpo se pinta como texto plano (Solid no usa innerHTML); aquí se acota tipo y tamaño. */
export function textoSeguro(raw: unknown, max = 20000): string {
  if (typeof raw !== 'string') return '';
  const t = raw.replace(/\0/g, '');
  return t.length > max ? t.slice(0, max) + '\n…' : t;
}

/** Referencia canónica para vincular la issue a una sesión/tarea: `#123 · Título`. */
export function referenciaIssue(i: { number: number; title?: string | null }): string {
  const t = typeof i.title === 'string' ? i.title.trim() : '';
  return t ? `#${i.number} · ${t}` : `#${i.number}`;
}

export type EstadoIssue = 'abierta' | 'completada' | 'no-planificada' | 'cerrada' | 'desconocida';

/** Un estado desconocido no se disfraza de otro (CA-07). */
export function estadoIssue(i: { state?: string | null; stateReason?: string | null }): EstadoIssue {
  const s = typeof i.state === 'string' ? i.state.trim().toUpperCase() : '';
  if (s === 'OPEN') return 'abierta';
  if (s === 'CLOSED') {
    const r = typeof i.stateReason === 'string' ? i.stateReason.trim().toLowerCase() : '';
    if (r === 'completed') return 'completada';
    if (r === 'not planned' || r === 'not_planned') return 'no-planificada';
    return 'cerrada';
  }
  return 'desconocida';
}

export const ETIQUETA_ISSUE: Record<EstadoIssue, string> = {
  abierta: 'Abierta',
  completada: 'Completada',
  'no-planificada': 'Cerrada sin plan',
  cerrada: 'Cerrada',
  desconocida: 'Estado desconocido',
};

/**
 * Búsqueda local en memoria por número (`#123` exacto), título, etiqueta o asignado.
 * Sin consulta devuelve todas; lo que no coincide, no se inventa.
 */
export function buscarIssues<T extends IssueFiltrable>(issues: readonly T[], consulta: string): T[] {
  const q = typeof consulta === 'string' ? consulta.trim().toLowerCase() : '';
  if (!q) return [...issues];
  const num = q.startsWith('#') ? q.slice(1) : '';
  if (num && /^\d+$/.test(num)) return issues.filter(i => i.number === Number(num));
  const pila = (i: T) =>
    [`#${i.number}`, String(i.number), i.title ?? '', (i.labels ?? []).join(' '), (i.assignees ?? []).join(' ')]
      .join(' ')
      .toLowerCase();
  return issues.filter(i => pila(i).includes(q));
}

/** La fecha ilegible se declara, nunca se inventa. */
export function haceIso(iso: unknown, ahora = Date.now()): string {
  if (typeof iso !== 'string' || !iso) return 'fecha desconocida';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'fecha desconocida';
  const min = Math.round((ahora - t) / 60000);
  if (min < 0) return 'en el futuro';
  if (min < 1) return 'ahora mismo';
  if (min < 60) return `hace ${min} min`;
  if (min < 1440) return `hace ${Math.round(min / 60)} h`;
  return `hace ${Math.round(min / 1440)} d`;
}

/** El detalle comparte los campos del resumen: sirve para `onLinkTask` aunque falte la fila de origen. */
export function resumenDesdeDetalle(d: IssueDetail): IssueSummary {
  return {
    id: d.id, number: d.number, title: d.title, state: d.state, stateReason: d.stateReason,
    url: d.url, author: d.author, labels: [...d.labels], createdAt: d.createdAt,
    updatedAt: d.updatedAt, closedAt: d.closedAt, commentsCount: d.commentsCount,
  };
}

export type LecturaIssues = {
  project: string | null;
  estado: CargaIssues;
  issues: IssueSummary[];
  filtro: FiltroEstado;
  error: string | null;
  errorKind: string | null;
  repository: string | null;
  canonical: string | null;
  authenticated: boolean | null;
  limitReached: boolean;
  fetchedAt: number | null;
};
export type DetalleIssues = {
  fase: 'inactiva' | 'cargando' | 'error' | 'listo';
  number: number | null;
  resumen: IssueSummary | null;
  issue: IssueDetail | null;
  error: string | null;
};
export type EstadoIssues = { lectura: LecturaIssues; detalle: DetalleIssues };

export type DepsIssues = {
  listar(project: string, state?: string, limit?: number): Promise<RepoIssues>;
  detalle(project: string, number: number): Promise<RepoIssue>;
};

export function estadoInicialIssues(): EstadoIssues {
  return {
    lectura: {
      project: null, estado: 'cargando', issues: [], filtro: 'open', error: null, errorKind: null,
      repository: null, canonical: null, authenticated: null, limitReached: false, fetchedAt: null,
    },
    detalle: { fase: 'inactiva', number: null, resumen: null, issue: null, error: null },
  };
}

const mensaje = (e: unknown) =>
  e instanceof Error ? e.message : typeof e === 'string' && e ? e : 'Fallo de IPC al leer las issues';
const ILEGIBLE = 'La respuesta del listado no tiene la forma esperada.';
const DETALLE_ILEGIBLE = 'La respuesta del detalle no coincide con la issue pedida.';

/**
 * Lector de issues por proyecto: separa cargando/error/vacío/listo (CA-07) y descarta con secuencias
 * monotónicas toda respuesta tardía de otro filtro o de otro proyecto, lista o detalle (CA-04).
 * Los contratos IPC llegan inyectados: no hay Solid ni `invoke` aquí dentro.
 */
export function crearLectorIssues(deps: DepsIssues, onChange: (s: EstadoIssues) => void = () => {}) {
  let s: EstadoIssues = estadoInicialIssues();
  let seqLista = 0;
  let seqDetalle = 0;
  const setLectura = (patch: Partial<LecturaIssues>) => { s = { ...s, lectura: { ...s.lectura, ...patch } }; onChange(s); };
  const setDetalle = (patch: Partial<DetalleIssues>) => { s = { ...s, detalle: { ...s.detalle, ...patch } }; onChange(s); };

  async function cargar(filtro: FiltroEstado = s.lectura.filtro, limit: number = LIMITE_DEFECTO): Promise<void> {
    const project = s.lectura.project;
    if (!project) return;
    const mio = ++seqLista;
    setLectura({ estado: 'cargando', filtro, error: null, errorKind: null, limitReached: false });
    try {
      const r = await deps.listar(project, filtro, limit);
      if (mio !== seqLista) return; // respuesta tardía fuera de orden: se descarta
      if (!r || !Array.isArray(r.issues)) { setLectura({ estado: 'error', error: ILEGIBLE, errorKind: 'unknown', issues: [] }); return; }
      const estado = clasificarLectura(r);
      setLectura({
        estado,
        issues: estado === 'error' ? [] : [...r.issues],
        error: r.error ?? null,
        errorKind: r.errorKind ?? null,
        repository: r.repository ?? null,
        canonical: r.canonical ?? null,
        authenticated: r.authenticated ?? null,
        limitReached: !!r.limitReached,
        fetchedAt: typeof r.fetchedAt === 'number' ? r.fetchedAt : null,
      });
    } catch (e) {
      if (mio !== seqLista) return;
      setLectura({ estado: 'error', error: mensaje(e), errorKind: null, issues: [] });
    }
  }

  /** CA-04: al cambiar de proyecto se limpian en el acto el listado, el detalle y la selección previos. */
  function cambiarProyecto(project: string | null): void {
    seqLista++;
    seqDetalle++;
    const inicial = estadoInicialIssues();
    s = { lectura: { ...inicial.lectura, project }, detalle: { ...inicial.detalle } };
    onChange(s);
  }

  async function verDetalle(resumen: IssueFiltrable): Promise<void> {
    const project = s.lectura.project;
    if (!project) return;
    const mio = ++seqDetalle;
    const number = resumen.number;
    setDetalle({ fase: 'cargando', number, resumen, issue: null, error: null });
    try {
      const r = await deps.detalle(project, number);
      if (mio !== seqDetalle) return; // detalle tardío de otra selección o de otro proyecto: se descarta
      if (!r || !r.issue || r.issue.number !== number) { setDetalle({ fase: 'error', number, issue: null, error: DETALLE_ILEGIBLE }); return; }
      setDetalle({ fase: 'listo', number, issue: r.issue, error: null });
    } catch (e) {
      if (mio !== seqDetalle) return;
      setDetalle({ fase: 'error', number, issue: null, error: mensaje(e) });
    }
  }

  return {
    estado: () => s,
    cambiarProyecto,
    /** Cada llamada lleva su propia secuencia: cambiar rápido de filtro no mezcla respuestas. */
    cargar,
    reintentar(limit: number = LIMITE_DEFECTO): Promise<void> { return cargar(s.lectura.filtro, limit); },
    verDetalle,
    cerrarDetalle(): void { seqDetalle++; setDetalle({ fase: 'inactiva', number: null, resumen: null, issue: null, error: null }); },
    /** `onCleanup` del componente: nada de lo en vuelo toca la UI ya desmontada. */
    dispose(): void { seqLista++; seqDetalle++; },
  };
}
export type LectorIssues = ReturnType<typeof crearLectorIssues>;
