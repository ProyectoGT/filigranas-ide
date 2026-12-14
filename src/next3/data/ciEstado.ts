// Estado de CI por pull request y SHA (LAR-09, CA-04, CA-08): lógica pura, sin DOM, Solid ni IPC.
// Proyecta con seguridad el listado y el detalle de PR, sanea enlaces externos, redacta los logs
// remotos (contenido no confiable y posiblemente truncado) y guarda la reejecución de checks.
// Los contratos de `githubPr` llegan sólo como tipos: aquí no se llama a ningún comando.
import type { CheckLog, CheckRunItem, PullDetail, PullSummary, RepoPulls } from '../../ipc';
import { estadoPr } from './entrega.ts';

/** Máquina de estados del panel. Un fallo de lectura nunca se disfraza de lista vacía. */
export type CiEstado = 'loading' | 'unconfigured' | 'empty' | 'error' | 'ready';
export type FiltroCheck = 'all' | 'failed' | 'pending' | 'passed';
export type EstadoCheck = Exclude<FiltroCheck, 'all'>;
export type EstadoChecks = 'success' | 'pending' | 'failure' | 'unknown';
export type TonoCi = 'ok' | 'warn' | 'bad' | 'idle';

export type ConteoChecks = { passed: number; failed: number; pending: number; state: EstadoChecks };
export type DesfaseChecks = { desfasado: boolean; conocido: boolean; motivos: string[] };
export type LogRedactado = {
  content: string;
  untrusted: boolean;
  truncated: boolean;
  /** Coincidencias de posibles secretos sustituidas. */
  redacciones: number;
  /** `truncated` conservaba el final del log: su primera línea era un fragmento y se omite. */
  inicioOmitido: boolean;
};
export type GuardiaReejecucion =
  | { ok: true; runIds: number[]; sinRunId: number }
  | { ok: false; motivo: string };

const FALLIDAS = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STALE', 'STARTUP_FAILURE']);
const CORRECTAS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

function texto(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Entero no negativo: cualquier otra cosa (undefined, NaN, texto) es 0, nunca un dato inventado. */
function entero(v: unknown): number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0;
}

function idValido(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;
}

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

/** Mismo veredicto que el backend: `conclusion` manda sobre `status`; lo desconocido queda pendiente. */
export function clasificarCheck(c: Pick<CheckRunItem, 'status' | 'conclusion'>): EstadoCheck {
  const veredicto = (texto(c?.conclusion) || texto(c?.status)).toUpperCase();
  if (CORRECTAS.has(veredicto)) return 'passed';
  if (FALLIDAS.has(veredicto)) return 'failed';
  return 'pending';
}

export function estadoChecks(c: Pick<ConteoChecks, 'passed' | 'failed' | 'pending'>): EstadoChecks {
  if (c.failed > 0) return 'failure';
  if (c.pending > 0) return 'pending';
  if (c.passed > 0) return 'success';
  return 'unknown';
}

/** Conteo real sobre la lista de checks; no se fía de los totales declarados. */
export function contarChecks(checks: readonly CheckRunItem[] | null | undefined): ConteoChecks {
  const conteo = { passed: 0, failed: 0, pending: 0 };
  if (Array.isArray(checks)) {
    for (const c of checks) conteo[clasificarCheck(c)]++;
  }
  return { ...conteo, state: estadoChecks(conteo) };
}

const SEVERIDAD: Record<EstadoChecks, number> = { unknown: 0, success: 1, pending: 2, failure: 3 };

function estadoDeclarado(v: unknown): EstadoChecks {
  const estado = texto(v).toLowerCase();
  return estado === 'failure' || estado === 'pending' || estado === 'success' ? estado : 'unknown';
}

/** Resumen de la lista: sólo trae totales, así que se sanean y el estado se contrasta con ellos. */
export function proyectarResumenPull(
  p: Pick<PullSummary, 'checksPassed' | 'checksFailed' | 'checksPending' | 'checksState'>,
): ConteoChecks {
  const conteo = { passed: entero(p.checksPassed), failed: entero(p.checksFailed), pending: entero(p.checksPending) };
  const derivado = estadoChecks(conteo);
  const declarado = estadoDeclarado(p.checksState);
  // Si totales y estado no cuadran, manda la señal más grave: un fallo declarado nunca se oculta.
  const state = SEVERIDAD[derivado] >= SEVERIDAD[declarado] ? derivado : declarado;
  return { ...conteo, state };
}

export function filtrarChecks(checks: readonly CheckRunItem[], filtro: FiltroCheck): CheckRunItem[] {
  return filtro === 'all' ? [...checks] : checks.filter(c => clasificarCheck(c) === filtro);
}

/** El SHA de la PR en 7 caracteres, como lo muestra GitHub; vacío cuando no se conoce. */
export function shaCorto(oid: string | null | undefined): string {
  return oid ? oid.trim().slice(0, 7) : '';
}

/**
 * Posible desfase entre lo que se ve en local y el SHA al que pertenecen los checks.
 * `headOidEsperado` es el SHA que anunció el listado: si el detalle trae otro, la PR cambió entre
 * las dos lecturas. Una divergencia que el backend no pudo calcular se dice, no se supone cero.
 */
export function desfaseChecks(
  d: Pick<PullDetail, 'localAhead' | 'localBehind' | 'localExists' | 'headOid'> & { localDivergenceKnown?: boolean },
  headOidEsperado?: string | null,
): DesfaseChecks {
  // `localDivergenceKnown` existe en el contrato Rust; sólo vale como «desconocido» si es `false`.
  const conocido = (d?.localDivergenceKnown as unknown) !== false;
  const ahead = entero(d?.localAhead);
  const behind = entero(d?.localBehind);
  const motivos: string[] = [];
  if (!conocido && d?.localExists !== false) {
    motivos.push('No se pudo comparar la rama local con el SHA de la PR: ese SHA no está en el clon local.');
  }
  if (ahead > 0) {
    motivos.push(`La rama local tiene ${plural(ahead, 'commit', 'commits')} sin publicar que no están en el SHA de la PR.`);
  }
  if (behind > 0) {
    motivos.push(`La rama local está ${plural(behind, 'commit', 'commits')} por detrás del SHA de la PR.`);
  }
  const head = texto(d?.headOid);
  const esperado = texto(headOidEsperado);
  if (head && esperado && head !== esperado) {
    motivos.push(`El SHA de la PR cambió desde el listado (${shaCorto(esperado)} → ${shaCorto(head)}).`);
  }
  return { desfasado: motivos.length > 0, conocido, motivos };
}

/**
 * Sólo enlaces web absolutos. `javascript:`, `data:`, `file:` y `vbscript:` se rechazan por lista
 * blanca de esquema, con o sin espacios de control delante, igual que hace `open_external`.
 */
export function urlSegura(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const valor = raw.trim();
  if (!valor || /[\s"\u0000-\u001f\u007f-\u009f]/.test(valor)) return null;
  try {
    const url = new URL(valor);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** `runId` y `jobId` reales de un check: los campos numéricos o, si faltan, los de su URL de Actions. */
export function idsCheck(c: Pick<CheckRunItem, 'jobId' | 'runId' | 'url'>): { runId: number | null; jobId: number | null } {
  let runId = idValido(c?.runId);
  let jobId = idValido(c?.jobId);
  if (runId === null || jobId === null) {
    const ruta = urlSegura(c?.url);
    const m = ruta ? /\/actions\/runs\/(\d+)(?:\/jobs?\/(\d+))?/i.exec(new URL(ruta).pathname) : null;
    if (m) {
      runId ??= idValido(Number(m[1]));
      jobId ??= idValido(Number(m[2]));
    }
  }
  return { runId, jobId };
}

/** Ejecuciones de workflow distintas que contienen los checks pedidos y cuántos no se pueden reejecutar. */
export function ejecucionesParaReejecutar(
  checks: readonly CheckRunItem[] | null | undefined,
  failedOnly: boolean,
): { runIds: number[]; sinRunId: number } {
  const runIds: number[] = [];
  let sinRunId = 0;
  if (Array.isArray(checks)) {
    for (const c of checks) {
      if (failedOnly && clasificarCheck(c) !== 'failed') continue;
      const { runId } = idsCheck(c);
      if (runId === null) sinRunId++;
      else if (!runIds.includes(runId)) runIds.push(runId);
    }
  }
  return { runIds, sinRunId };
}

/** Guardia antes de pedir una reejecución: nunca dos a la vez y nunca sin un `runId` válido. */
export function guardarReejecucion(opts: {
  busy: boolean;
  checks: readonly CheckRunItem[] | null | undefined;
  failedOnly: boolean;
}): GuardiaReejecucion {
  if (opts.busy) return { ok: false, motivo: 'Hay una reejecución en curso: espera a que termine.' };
  const checks = Array.isArray(opts.checks) ? opts.checks : [];
  if (checks.length === 0) return { ok: false, motivo: 'Esta pull request aún no tiene checks que reejecutar.' };
  if (opts.failedOnly && !checks.some(c => clasificarCheck(c) === 'failed')) {
    return { ok: false, motivo: 'No hay checks fallidos que reejecutar.' };
  }
  const { runIds, sinRunId } = ejecucionesParaReejecutar(checks, opts.failedOnly);
  if (runIds.length === 0) {
    return { ok: false, motivo: 'Ningún check tiene un ID de ejecución (runId) válido: no se puede reejecutar.' };
  }
  return { ok: true, runIds, sinRunId };
}

/** PR que se consulta: la que ya se miraba si sigue en el listado, la inicial pedida o la primera abierta. */
export function elegirPr(
  pulls: readonly PullSummary[] | null | undefined,
  pref: { actual: number | null; inicial: number | null },
): number | null {
  const lista = Array.isArray(pulls) ? pulls : [];
  const enLista = (n: number | null) => n !== null && lista.some(x => x.number === n);
  if (pref.actual !== null && (enLista(pref.actual) || pref.actual === pref.inicial)) return pref.actual;
  // La PR pedida se consulta aunque no esté en el listado reciente: el detalle sí se puede leer.
  if (idValido(pref.inicial) !== null) return pref.inicial;
  return lista.find(x => estadoPr(x) === 'open')?.number ?? lista[0]?.number ?? null;
}

const REDACCION = '[redactado]';
type Sustitucion = string | ((coincidencia: string) => string);
/** Cada patrón sustituye un posible secreto por un texto fijo; el orden evita sustituir dos veces. */
const PATRONES_SECRETO: readonly (readonly [RegExp, Sustitucion])[] = [
  // Bloques de clave privada (PEM), completos o cortados por el final del log.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[clave privada redactada]'],
  // Cabeceras de autorización con el secreto a continuación.
  [/\b(?:bearer|basic)[ \t]+[A-Za-z0-9\-._~+/=]+/gi, m => `${/^[a-z]+/i.exec(m)![0]} ${REDACCION}`],
  // Tokens de GitHub y claves de servicio `sk-…`.
  [/\b(?:gh[pousr]_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+)/g, '[token redactado]'],
  [/\bsk-[A-Za-z0-9_-]+/g, '[clave redactada]'],
  // Identificadores de clave de AWS.
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[clave redactada]'],
  // Valores opacos, también entre comillas. Los marcadores ya redactados no se cuentan dos veces.
  [/\b(?:token|password)[ \t]*=[ \t]*(?!\[(?:token redactado|clave redactada|redactado)\])(?:"[^"\n]*(?:"|(?=\n|$))|'[^'\n]*(?:'|(?=\n|$))|[^\s&;,"'<>]+)/gi,
    m => `${m.slice(0, m.indexOf('=') + 1)}${REDACCION}`],
];
const ANSI_CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
/** Controles (salvo tabulador y saltos) y marcas bidireccionales que podrían ocultar o falsificar texto. */
const CONTROLES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const INICIO_TRUNCADO = '[log truncado: la primera línea estaba cortada y no se muestra]';

/**
 * Copia segura de un log remoto. Sustituye posibles secretos y quita caracteres de control sin
 * interpretar nada, y conserva `untrusted` y `truncated` para que la vista los siga anunciando.
 */
export function redactarLog(log: Pick<CheckLog, 'content' | 'truncated' | 'untrusted'> | null | undefined): LogRedactado {
  const crudo = typeof log?.content === 'string' ? log.content : '';
  const truncated = log?.truncated === true;
  let content = crudo.replace(/\r\n?/g, '\n').replace(ANSI_CSI, '').replace(CONTROLES, '');
  // El backend conserva el final del log: al truncar, la primera línea empieza a mitad de una línea
  // real y puede ser el resto de un token cuyo prefijo (y detección) quedó fuera. Se omite entera.
  const inicioOmitido = truncated && content.length > 0;
  if (inicioOmitido) {
    const finPrimera = content.indexOf('\n');
    content = finPrimera === -1 ? '' : INICIO_TRUNCADO + content.slice(finPrimera);
  }
  let redacciones = 0;
  for (const [patron, reemplazo] of PATRONES_SECRETO) {
    content = content.replace(patron, (...args: unknown[]) => {
      redacciones++;
      return typeof reemplazo === 'function' ? reemplazo(String(args[0])) : reemplazo;
    });
  }
  return { content, untrusted: log?.untrusted === true, truncated, redacciones, inicioOmitido };
}

/** Estado del panel a partir de la última lectura del repositorio. */
export function estadoCi(v: { project: string; cargando: boolean; error: string | null; repo: RepoPulls | null }): CiEstado {
  if (!v.project) return 'unconfigured';
  if (v.cargando) return 'loading';
  if (v.error || !v.repo) return 'error';
  if (v.repo.authenticated === false || !v.repo.repository) return 'unconfigured';
  if (texto(v.repo.error)) return 'error';
  if (!Array.isArray(v.repo.pulls) || v.repo.pulls.length === 0) return 'empty';
  return 'ready';
}

/** Qué falta cuando el panel no puede consultar GitHub: un proyecto, un remoto o la sesión. */
export function causaNoConfigurado(
  project: string,
  repo: Pick<RepoPulls, 'repository' | 'authenticated' | 'error'> | null,
): { titulo: string; detalle: string | null } {
  if (!project) return { titulo: 'Sin proyecto activo', detalle: 'Selecciona un proyecto para consultar el estado de su CI.' };
  if (!repo?.repository) {
    return { titulo: 'Sin repositorio de GitHub', detalle: texto(repo?.error) || 'Este proyecto no tiene un remoto de GitHub configurado.' };
  }
  return {
    titulo: 'GitHub no está conectado',
    detalle: texto(repo.error) || 'Inicia sesión con GitHub para consultar las pull requests y sus checks.',
  };
}

/** Un error IPC llega como texto, Error u objeto con `message`; nunca se inventa un detalle. */
export function formatoErrorCi(err: unknown, fallback: string): string {
  const mensaje = typeof err === 'string' ? err : err instanceof Error ? err.message : (err as { message?: unknown } | null)?.message;
  return typeof mensaje === 'string' && mensaje.trim() ? mensaje.trim() : fallback;
}

/** Hora local de una lectura; `fetchedAt` viene en segundos, y se admite milisegundos por si acaso. */
export function horaConsulta(fetchedAt: unknown): string | null {
  if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
  const fecha = new Date(fetchedAt > 1e12 ? fetchedAt : fetchedAt * 1000);
  return Number.isNaN(fecha.getTime()) ? null : fecha.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
}

export const FILTROS_CHECK: readonly FiltroCheck[] = ['all', 'failed', 'pending', 'passed'];
export const ETIQUETA_FILTRO: Record<FiltroCheck, string> = { all: 'Todos', failed: 'Fallidos', pending: 'Pendientes', passed: 'Correctos' };

/** Glifo y texto acompañan siempre al color: el estado nunca depende sólo del tono. */
const META_CHECK: Record<EstadoCheck, { etiqueta: string; glifo: string; tono: TonoCi }> = {
  passed: { etiqueta: 'Correcto', glifo: '✓', tono: 'ok' },
  failed: { etiqueta: 'Fallido', glifo: '✕', tono: 'bad' },
  pending: { etiqueta: 'Pendiente', glifo: '○', tono: 'warn' },
};
const META_ESTADO: Record<EstadoChecks, { etiqueta: string; glifo: string; tono: TonoCi }> = {
  success: { etiqueta: 'Checks correctos', glifo: '✓', tono: 'ok' },
  pending: { etiqueta: 'Con checks pendientes', glifo: '○', tono: 'warn' },
  failure: { etiqueta: 'Con checks fallidos', glifo: '✕', tono: 'bad' },
  unknown: { etiqueta: 'Sin datos de checks', glifo: '?', tono: 'idle' },
};

export function etiquetaCheck(estado: EstadoCheck): { etiqueta: string; glifo: string; tono: TonoCi } {
  return META_CHECK[estado];
}

export function etiquetaEstadoChecks(estado: EstadoChecks): { etiqueta: string; glifo: string; tono: TonoCi } {
  return META_ESTADO[estado] ?? META_ESTADO.unknown;
}

export function tonoDeFiltro(filtro: FiltroCheck): TonoCi {
  return filtro === 'all' ? 'idle' : META_CHECK[filtro].tono;
}
