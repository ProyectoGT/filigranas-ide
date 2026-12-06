// Inicio B: retomar y bandeja con la tipografía, el hilo y las texturas del
// Artifact. El núcleo aporta proyectos, sesiones recientes y actividad.
import { listen } from '@tauri-apps/api/event';
import { api, sessions as sesionesApi, type HomeActivityItem, type HomeSummary, type RecentSession } from '../ipc';
import { permissionJournal } from '../permissionJournal';
import { pintarPronto, trasPintar } from './ciclo';
import { C6, activeWorkForSession, projectState } from './estado6';
import { ivRow, urgentInterventions } from './evolucion6';
import { PHASES, computePhaseIndex } from './tira';
import { elegirAlternativas } from '../inicioVista';
import { M, alCambiarModelo, cuando, esPm, idPm, idSesion, numSesion, rutaDe, sesionCore } from './modelo';

const H = {
  resumen: new Map<string, HomeSummary>(),
  recientes: [] as RecentSession[],
  actividad: [] as HomeActivityItem[],
  /** Última respuesta de cada sesión, para la cita del artículo principal. */
  cita: new Map<string, string>(),
};

// ── Fechas como las escribe el Artifact ─────────────────────────────────

const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const dos = (n: number) => String(n).padStart(2, '0');

export function fechaLarga(d = new Date()) { return `${DIAS[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`; }
export function diaDelAno(d = new Date()) { return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 86400000) + 1; }

/** «hace 12 min», «hace 3 h», «ayer, 18:40», «hace 6 días». */
export function hace(ms: number | null | undefined, ahora = Date.now()): string {
  if (!ms) return '';
  const min = Math.floor((ahora - ms) / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const d = new Date(ms); const h = new Date(ahora);
  const dias = Math.round((new Date(h.getFullYear(), h.getMonth(), h.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (dias === 0) return `hace ${Math.floor(min / 60)} h`;
  if (dias === 1) return `ayer, ${dos(d.getHours())}:${dos(d.getMinutes())}`;
  return `hace ${dias} días`;
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const nombreProyecto = (pid: string) => PROJECTS.find((p) => p.id === pid)?.name ?? '';
const idDeReciente = (r: RecentSession) => {
  const pid = M.pid.get(r.project); if (!pid) return null;
  if (r.isPm) return idPm(pid);
  return r.sessionId != null ? idSesion(r.sessionId) : null;
};

/** Permisos sin contestar de una sesión: los montados y los del diario. */
function permisosDe(sid: string): any[] {
  const vivos = Object.values(S.perms as Record<string, any>).filter((p) => p.session === sid && p.state === 'pending');
  if (vivos.length) return vivos;
  const n = numSesion(sid) ?? sesionCore(sid)?.id ?? null;
  return n != null ? permissionJournal.pending(n) : [];
}

// ── Sesión principal: la última en la que trabajaste ────────────────────

function sesionPrincipal(): string | null {
  for (const r of H.recientes) {
    if (r.closed) continue;
    const id = idDeReciente(r);
    if (id && S.sessions[id] && !S.archived[id]) return id;
  }
  const pm = PROJECTS[0] ? idPm(PROJECTS[0].id) : null;
  return pm && S.sessions[pm] ? pm : null;
}

async function cargarCita(sid: string) {
  if (H.cita.has(sid)) return;
  H.cita.set(sid, '');
  const n = esPm(sid) ? sesionCore(sid)?.id : numSesion(sid);
  if (n == null) return;
  try {
    const texto = (await sesionesApi.result(n)) ?? '';
    const llano = texto.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!llano) return;
    H.cita.set(sid, llano.length > 150 ? `${llano.slice(0, 150).replace(/\s+\S*$/, '')}…` : llano);
    if (S.dest === 'inicio') pintarPronto();
  } catch { /* sin resultado todavía */ }
}

// ── Te esperan ──────────────────────────────────────────────────────────

/** Resumen y sesiones recientes de un proyecto, para el selector de proyectos. */
export const resumenDe = (ruta: string) => H.resumen.get(ruta) ?? null;
export const actividadDe = (ruta: string) => H.actividad.filter((a) => a.project === ruta);
export const recientesDe = (ruta: string) => H.recientes.filter((r) => r.project === ruta && !r.closed);

export function atencion() {
  const a: any[] = [];
  for (const s of Object.values(S.sessions as Record<string, any>)) {
    if (S.archived[s.id]) continue;
    // Un turno en marcha que espera permiso sigue «en ejecución» para el resto
    // de la app, pero aquí lo que importa es que espera tu decisión.
    const vivo = Object.values(S.perms as Record<string, any>).some((p) => p.session === s.id && p.state === 'pending');
    const st = vivo ? 'perm' : window.sessState(s);
    const proj = nombreProyecto(s.project);
    if (st === 'perm') {
      const ps = permisosDe(s.id); const p = ps[0];
      const quien = PROVIDERS[s.provider]?.name ?? 'El agente';
      const t = p?.verb ? `${quien} solicita ${p.verb}` : ps.length > 1 ? `${quien} espera ${ps.length} permisos` : `${quien} espera tu permiso`;
      // Solo un permiso montado (con su petición viva) se puede contestar desde aquí.
      const perm = p?.requestId && ps.length === 1 && S.perms[p.id] === p ? p : null;
      a.push({ proj, icon: 'lock', t, s: s.title, act: 'session', id: s.id, perm, code: perm?.files?.[0] ?? '', at: p?.llegada ?? null });
    } else if (st === 'pause' && s.paused && !window.sessionArchived?.(s.id)) {
      a.push({ proj, icon: 'pause', t: `${s.title} · pausada`, s: s.paused, act: 'session', id: s.id, reanudable: numSesion(s.id) != null });
    }
  }
  for (const p of PROJECTS) {
    const r = H.resumen.get(p.ruta); if (!r) continue;
    for (const t of r.tasks.filter((x) => x.status === 'review')) {
      a.push({ proj: p.name, project: p.id, icon: 'review', t: `Ejecución terminada. T-${t.id} espera revisión.`, s: t.title, act: 'iniciotask', id: `T-${t.id}` });
    }
    if (r.ci?.checksState === 'failure') {
      a.push({ proj: p.name, icon: 'warn', t: `CI falló en #${r.ci.number}`, s: `CI rojo en #${r.ci.number}`, act: 'openproj', id: p.id });
    }
  }
  return a;
}

// ── Proyectos: rama, estado y última actividad ─────────────────────────

function aplicarProyectos() {
  for (const p of PROJECTS) {
    const r = H.resumen.get(p.ruta);
    const ses = Object.values(S.sessions as Record<string, any>).filter((s) => s.project === p.id && !S.archived[s.id]);
    const permisos = ses.reduce((n, s) => n + (window.sessState(s) === 'perm' ? Math.max(1, permisosDe(s.id).length) : 0), 0);
    const marcha = ses.filter((s) => window.sessState(s) === 'run').length;
    const revisiones = r?.tasks.filter((t) => t.status === 'review').length ?? 0;
    const partes: string[] = [];
    if (r?.ci?.checksState === 'failure') partes.push(`CI falló en #${r.ci.number}`);
    if (permisos) partes.push(plural(permisos, 'permiso', 'permisos'));
    if (revisiones) partes.push(plural(revisiones, 'revisión', 'revisiones'));
    if (marcha) partes.push(`${marcha} en marcha`);
    if (r) p.branch = r.branch;
    p.state = partes.join(' · ') || (r && !r.branch ? 'Sin repositorio Git' : ses.some((s) => s.kind !== 'pm') ? 'Al día' : 'Sin sesiones');
    p.stale = r?.ci?.checksState === 'failure' || undefined;
    const ultima = H.recientes.filter((x) => x.project === p.ruta).reduce((m, x) => Math.max(m, x.lastActiveMs), 0);
    p.last = hace(ultima);
  }
  for (const rec of H.recientes) {
    const id = idDeReciente(rec); const s = id ? S.sessions[id] : null; if (!s) continue;
    s.last = cuando(rec.lastActiveMs);
    const r = rec.lastOutcome ? RESULTADO[rec.lastOutcome] : null;
    if (r) s.result = r;
  }
}

/** Resultado de la última ejecución, en las palabras del Artifact. */
const RESULTADO: Record<string, string> = {
  completed: 'Terminado', failed: 'Ejecución fallida', interrupted: 'Interrumpida', cancelled: 'Cancelada', canceled: 'Cancelada',
};

// ── Carga ──────────────────────────────────────────────────────────────

let cargando: Promise<void> | null = null;
let otra = false;
export function cargarInicio(): Promise<void> {
  if (cargando) { otra = true; return cargando; }
  cargando = (async () => {
    const rutas = PROJECTS.map((p) => p.ruta as string);
    if (!rutas.length) { H.resumen.clear(); H.recientes = []; H.actividad = []; return; }
    const [res, rec, act] = await Promise.allSettled([api.homeSummary(rutas, null), api.recentSessions(rutas, 24), api.homeActivity(rutas, 18)]);
    if (res.status === 'fulfilled') H.resumen = new Map(res.value.map((x) => [x.path, x]));
    if (rec.status === 'fulfilled') H.recientes = rec.value.slice().sort((a, b) => b.lastActiveMs - a.lastActiveMs);
    if (act.status === 'fulfilled') H.actividad = act.value.slice().sort((a, b) => b.timestampMs - a.timestampMs);
    aplicarProyectos();
  })().finally(() => {
    cargando = null;
    if (S.dest === 'inicio') pintarPronto();
    if (otra) { otra = false; void cargarInicio(); }
  });
  return cargando;
}

// ── Sustituciones en el Artifact ───────────────────────────────────────

export function montarInicio() {
  window.attention = atencion;

  // No se responde a otra petición si la tarjeta quedó obsoleta al repintar.
  const responderInicio = (el: HTMLElement, permitir: boolean) => {
    const sec = el.closest<HTMLElement>('section.h5-perm');
    const p = sec?.dataset.perm ? S.perms[sec.dataset.perm] : null;
    if (!p || p.state !== 'pending' || p.session !== sec?.dataset.session || p.requestId !== sec?.dataset.request) return;
    // El texto promete una sola ejecución, incluso si se eligió otro alcance en el chat.
    p.scopeSel = 'once';
    (permitir ? ACT.permallow : ACT.permdeny)(el);
  };
  ACT.iniciopermallow = (el) => responderInicio(el, true);
  ACT.iniciopermdeny = (el) => responderInicio(el, false);
  ACT.inicioresume = (el) => {
    const s = S.sessions[el.dataset.id!];
    if (!s || !s.paused || window.sessState(s) !== 'pause' || S.hilos.pending[s.id]) return;
    ACT.hpause(el);
  };
  ACT.iniciotask = (el) => {
    const p = PROJECTS.find((p) => p.id === el.dataset.project);
    if (!p || !H.resumen.get(p.ruta)?.tasks.some((t) => `T-${t.id}` === el.dataset.id && t.status === 'review')) return;
    S.project = p.id;
    window.openTask(el.dataset.id!);
  };

  ACT.continue = (el) => {
    const id = sesionPrincipal(); if (!id) { if (PROJECTS[0]) window.openProject(PROJECTS[0].id); else ACT.openfolder(el); return; }
    S.project = S.sessions[id].project; S._flashRow = id; S._focus = '#composer'; window.selectSession(id);
  };

  // Sin sesión recordada, el proyecto se abre en su Project Manager.
  window.openProject = function openProject(id: string, dest = 'workbench') {
    S.project = id; const ses = S.lastSession[id] && S.sessions[S.lastSession[id]] ? S.lastSession[id] : idPm(id);
    S._flashRow = ses; S.session = S.sessions[ses] ? ses : null; S._focus = dest === 'workbench' ? '#composer' : null; go(dest);
  };

  window.hiloVerb = function hiloVerb(s: any) {
    const st = window.sessState(s);
    if (S.hilos.pending[s.id] === 'pausing') return 'Pausando… espera acuse';
    if (S.hilos.pending[s.id] === 'resuming') return 'Retomando… espera acuse';
    if (st === 'perm') { const p = permisosDe(s.id)[0]; return p?.verb ? `Espera tu permiso · ${p.verb}` : 'Espera tu permiso'; }
    if (st === 'run') return 'En ejecución';
    if (st === 'block') return 'Bloqueada';
    if (st === 'pause') return s.paused || 'Pausado';
    if (st === 'fail') return 'Ejecución fallida';
    if (s.result) return s.result;
    if (st === 'done') return 'Terminado';
    return 'Inactivo';
  };

  montarInicio6();
  // La lámina del telar ya no está en el inicio; el ciclo del Artifact la sigue llamando.
  window.drawPlate = () => {};

  alCambiarModelo(() => { void cargarInicio(); });
  void listen('tasks-changed', () => { void cargarInicio(); }).catch(() => {});
}


// ── Inicio VI: dónde lo dejaste, qué te necesita, qué podemos hacer ──────
// Marcado de evolucion3.js §13; todo derivado del núcleo.

const MODOS6: [string, string, string, string][] = [
  ['exploracion', 'exploration', 'Exploración', 'flask'],
  ['directo', 'direct', 'Directo', 'bolt'],
  ['ingenieria', 'engineering', 'Ingeniería', 'gate'],
];

/** Modalidad que Filigranas propone para una intención, y por qué. Eliges tú. */
export function suggestMode(t: string): [string, string] | null {
  const x = t.toLowerCase(); if (!x.trim()) return null;
  if (/(permis|auth|autentic|migraci|secret|despleg|borrar|datos|esquema|pago)/.test(x)) return ['ingenieria', 'Toca autorización, datos o despliegue · perfil Crítico propuesto'];
  if (/(investig|explor|prototip|idea|compar|¿|\?|probar si|y si)/.test(x)) return ['exploracion', 'Es una pregunta abierta · los resultados quedan como hipótesis'];
  if (/(funcionalidad|replante|refactor|nuevo proyecto|módulo|integraci)/.test(x)) return ['ingenieria', 'Cambio relevante · conviene alcance y criterios · perfil Estándar'];
  return ['directo', 'Cambio acotado · verificación proporcional, sin documentación extra'];
}

const LOGK: Record<HomeActivityItem['kind'], [string, string]> = {
  task_done: ['accept', 'check'], task_failed: ['fail', 'warn'], run_completed: ['evid', 'check'],
  run_failed: ['fail', 'warn'], review: ['decision', 'diamond'], delivery: ['deliver', 'pr'],
};

const I6 = { intent: '', since: Number(store.get('c6.homeSeen')) || 0 };
const modo6 = (k: string) => MODOS6.find((m) => m[0] === k)!;
const sugHtml = (sm: [string, string] | null) => sm
  ? `<span class="pill">${icon(modo6(sm[0])[3])}${modo6(sm[0])[2]}</span><span>${esc(sm[1])}</span>`
  : '<span class="dim">Filigranas propondrá la modalidad y te dirá por qué. Eliges tú.</span>';

const DIAS6 = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
const hhmm6 = (d = new Date()) => `${dos(d.getHours())}:${dos(d.getMinutes())}`;

/** Ideas a partir de lo que de verdad pasa: CI rojo, revisiones y sesiones en pausa. */
function ideas(): [string, string, string, string][] {
  const out: [string, string, string, string][] = [];
  for (const p of PROJECTS) {
    const r = H.resumen.get(p.ruta);
    if (r?.ci?.checksState === 'failure') out.push(['bolt', 'Arreglar', `el CI de #${r.ci.number} en ${p.name}`, `Arregla el CI que falla en #${r.ci.number} de ${p.name}`]);
  }
  for (const r of H.recientes) {
    if (out.length >= 2) break;
    if (!r.paused || r.closed) continue;
    out.push(['flask', 'Retomar', `${r.name} en ${nombreProyecto(M.pid.get(r.project) ?? '')}`, `Retoma «${r.name}» donde se quedó`]);
  }
  out.splice(2);
  out.push(['plus', 'Crear', 'un proyecto desde una intención', 'Nuevo proyecto: ']);
  return out;
}

function renderHome6() {
  const { sessState } = window;
  const iv = urgentInterventions();
  const run = Object.values(S.sessions as Record<string, any>).filter((x) => !S.archived[x.id] && sessState(x) === 'run').length;
  const sid = sesionPrincipal();
  const s = sid ? S.sessions[sid] : null;
  if (sid) void cargarCita(sid);
  const ahora = new Date();
  const halted = C6.autoPaused === true;

  let where = '';
  if (s) {
    const pname = nombreProyecto(s.project);
    const work = activeWorkForSession(sid);
    const pst = projectState(rutaDe(s.project));
    const snap = pst?.snap ?? null; const gate = pst?.gate ?? null;
    const o = work || snap?.contract ? {
      task: work ? `OBJ-${work.id}` : `ESP-${snap!.contract!.id}`,
      title: work?.objective || snap?.contract?.title || s.title,
    } : null;
    let phase = '';
    if (o) {
      const total = gate?.counters.totalCriteria ?? (snap?.counters.totalCriteria ?? 0);
      const passed = gate?.counters.passed ?? 0;
      const pi = computePhaseIndex({
        hasContract: !!snap?.contract, hasActiveRevision: !!snap?.activeRevision, totalCriteria: snap?.counters.totalCriteria ?? 0,
        running: Object.values(S.sessions as Record<string, any>).filter((x) => x.project === s.project && sessState(x) === 'run').length,
        gatePassed: passed, gateTotal: total, gateDeliverable: !!gate?.deliverable, workState: work?.state ?? null,
      });
      const [ost, oled] = gate?.deliverable ? ['listo', 'ok'] : gate?.gateStatus === 'blocked' ? ['bloqueado', 'bad'] : work?.state === 'review' ? ['en revisión', 'dec'] : ['en curso', 'run'];
      phase = `<span class="h6-phase">${PHASES.map(([, l], j) => `<i class="${j < pi ? 'done' : j === pi ? 'now' : ''}" title="${l}"></i>`).join('')}<span>${PHASES[Math.min(pi, 5)][1]}${total ? ` · ${passed}/${total} condiciones` : ''} · <span class="h6-st st-${oled}">${ost}</span></span></span>`;
    }
    const cita = H.cita.get(sid!) || '';
    const quien = s.kind === 'pm' ? 'Project Manager' : PROVIDERS[s.provider]?.name ?? '';
    const draft = String(S.drafts[sid!] || '').replace(/\[imagen \d+\]/g, '▣').trim();
    where = `<button class="h6-resume" data-act="e3resume" data-id="${esc(sid)}"><span class="h6-path mono">${esc(pname)} › ${o ? `${esc(o.task)} › ` : ''}${esc(s.kind === 'pm' ? 'Project Manager' : s.title)}</span>
          <b>${esc(o ? o.title : s.kind === 'pm' ? `Project Manager · ${pname}` : s.title)}</b>
          ${phase}
          ${cita ? `<span class="h6-last"><span class="mono">${esc(quien)}${s.last ? ` · ${esc(s.last)}` : ''}</span> ${esc(cita)}</span>` : ''}
          ${draft ? `<span class="h6-draft">Tu borrador sigue ahí, con el cursor donde lo dejaste: «${esc(draft.slice(0, 80))}${draft.length > 80 ? '…' : ''}»</span>` : ''}
          <span class="h6-go"><span>Continuar</span><kbd>↩</kbd></span></button>`;
  } else {
    where = `<button class="h6-resume" data-act="continue"><span class="h6-path mono">Sin conversaciones todavía</span><b>Empieza por un proyecto</b><span class="h6-last">Abre un proyecto y escribe a su Project Manager: él reparte el trabajo en sesiones.</span><span class="h6-go"><span>Empezar</span><kbd>↩</kbd></span></button>`;
  }

  const nuevos = H.actividad.filter((a) => a.timestampMs > I6.since);
  const feed = (nuevos.length ? nuevos : H.actividad.slice(0, 3)).slice(0, 5);
  const otras = elegirAlternativas(H.recientes.filter((r) => !r.closed).map(idDeReciente), sid, (id) => !!S.sessions[id] && !S.archived[id]);
  const recents = otras.map((id) => {
    const x = S.sessions[id]; const rec = H.recientes.find((r) => idDeReciente(r) === id);
    const d = [rec ? hace(rec.lastActiveMs) : x.last, rec?.paused ? 'se puede reanudar' : rec?.running ? 'en marcha' : ''].filter(Boolean).join(' · ');
    return `<li><button data-act="session" data-id="${esc(id)}"><span class="mono">${esc(nombreProyecto(x.project))}</span><b>${esc(x.kind === 'pm' ? 'Project Manager' : x.title)}</b><small>${esc(d)}</small></button></li>`;
  }).join('');

  const sm = suggestMode(I6.intent);
  const pcur = PROJECTS.find((p) => p.id === S.project) ?? PROJECTS[0];
  return `<div class="home6" data-backlit><div class="h6-in">
    <p class="h6-date mono">${DIAS6[ahora.getDay()]} ${ahora.getDate()} DE ${MESES[ahora.getMonth()].toUpperCase()} · ${hhmm6(ahora)} · ${C6.online ? 'LOCAL' : 'SIN RED'} · ${run} EN MARCHA${halted ? ' · DETENIDO' : ''}</p>
    <div class="h6-grid">
      <section class="h6-q h6-where amp"><h2 class="h6-h"><span class="mono">01</span>Dónde lo dejaste</h2>
        ${where}
        ${feed.length ? `<h6 class="h6-sub">${nuevos.length ? 'Desde tu última visita' : 'Lo último'}</h6>
        <ul class="h6-log">${feed.map((e) => { const [k, ic] = LOGK[e.kind] ?? ['info', 'clock']; return `<li class="k-${k}">${icon(ic)}<span class="mono">${esc(hhmm6(new Date(e.timestampMs)))}</span><span>${esc(e.detail ? `${e.title} · ${e.detail}` : e.title)}</span></li>`; }).join('')}</ul>` : ''}
        ${recents ? `<ul class="h6-rec">${recents}</ul>` : ''}</section>
      <section class="h6-q h6-attn amp"><h2 class="h6-h"><span class="mono">02</span>Qué necesita tu atención</h2>
        ${iv.length ? iv.slice(0, 4).map(ivRow).join('') + (iv.length > 4 ? `<button class="lnk" data-act="evopulso">${iv.length - 4} más en Pulso</button>` : '') : '<p class="sp-note">Nada te espera. Los agentes pueden seguir solos.</p>'}
        <p class="h6-quiet mono">${run ? `${run} ${run === 1 ? 'agente sigue' : 'agentes siguen'} sin supervisión · ` : ''}<button class="lnk" data-act="evopulso">Pulso ⌘.</button></p></section>
      <section class="h6-q h6-now amp"><h2 class="h6-h"><span class="mono">03</span>Qué podemos hacer ahora</h2>
        <div class="h6-intent"><textarea id="e3-intent" rows="3" placeholder="Describe lo que quieres conseguir: una idea, un fallo, un proyecto nuevo…" aria-label="Intención">${esc(I6.intent)}</textarea>
          <div class="h6-sugg" aria-live="polite">${sugHtml(sm)}</div>
          <div class="h6-ia">${pcur ? `<button class="chip-btn" data-act="projmenu">${icon('folder')} ${esc(pcur.name)}</button>` : ''}<span class="grow"></span><button class="btn primary" data-act="e3start" ${sm && pcur ? '' : 'disabled'}>${sm ? `Empezar en ${modo6(sm[0])[2]}` : 'Empezar'}</button></div></div>
        <ul class="h6-ideas">${ideas().map(([ic, verbo, resto, t]) => `<li><button data-act="e3idea" data-t="${esc(t)}">${icon(ic)}<span><b>${esc(verbo)}</b> ${esc(resto)}</span></button></li>`).join('')}</ul></section>
    </div></div></div>`;
}

function montarInicio6() {
  window.renderHome = renderHome6;
  ACT.e3resume = (el) => {
    const id = el?.dataset?.id || sesionPrincipal();
    if (!id || !S.sessions[id]) { ACT.continue(el); return; }
    S.project = S.sessions[id].project; S._focus = '#composer';
    window.go('workbench'); window.selectSession(id);
  };
  ACT.e3idea = (el) => {
    I6.intent = el.dataset.t || ''; render();
    requestAnimationFrame(() => { const t = document.querySelector<HTMLTextAreaElement>('#e3-intent'); t?.focus(); t?.setSelectionRange(t.value.length, t.value.length); });
  };
  ACT.e3start = () => {
    const sm = suggestMode(I6.intent); if (!sm || !PROJECTS.length) return;
    const text = I6.intent.trim();
    window.newSession();
    const sid = S.session;
    if (sid) S.drafts[sid] = text;
    I6.intent = '';
    toast(`Sesión nueva en ${modo6(sm[0])[2]} · el borrador está listo, no se ha enviado`);
    ACT.c6mode?.({ dataset: { k: modo6(sm[0])[1] } } as unknown as HTMLElement);
    render();
  };
  document.addEventListener('input', (e) => {
    const t = e.target as HTMLTextAreaElement | null;
    if (t?.id !== 'e3-intent') return;
    I6.intent = t.value; const sm = suggestMode(I6.intent);
    const box = document.querySelector('.h6-sugg'); const b = document.querySelector<HTMLButtonElement>('[data-act="e3start"]');
    if (!box || !b) return;
    box.innerHTML = sugHtml(sm); b.disabled = !sm || !PROJECTS.length; b.textContent = sm ? `Empezar en ${modo6(sm[0])[2]}` : 'Empezar';
  });
  addEventListener('keydown', (e) => {
    if (S.dest === 'inicio' && e.key === 'Enter' && !S.sheet && !(e.target as Element | null)?.closest?.('textarea, input, button, [contenteditable]')) { e.preventDefault(); ACT.e3resume({ dataset: {} } as HTMLElement); }
  });
  // «Desde tu última visita»: lo que llegó desde que saliste de Inicio.
  let dest = S.dest;
  trasPintar(() => {
    if (dest === 'inicio' && S.dest !== 'inicio') { I6.since = Date.now(); try { store.set('c6.homeSeen', I6.since); } catch { /* sin almacenamiento */ } }
    dest = S.dest;
  });
}
