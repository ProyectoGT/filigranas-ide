// Inicio B: retomar y bandeja con la tipografía, el hilo y las texturas del
// Artifact. El núcleo aporta proyectos, sesiones recientes y actividad.
import { listen } from '@tauri-apps/api/event';
import { api, sessions as sesionesApi, type HomeActivityItem, type HomeSummary, type RecentSession } from '../ipc';
import { permissionJournal } from '../permissionJournal';
import { pintarPronto } from './ciclo';
import { accionDirecta, decisiones, elegirAlternativas, lineaNovedades } from '../inicioVista';
import { M, alCambiarModelo, cuando, esPm, idPm, idSesion, numSesion, sesionCore } from './modelo';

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

function atencion() {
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

  window.renderHome = renderHome;
  // La lámina del telar ya no está en el inicio; el ciclo del Artifact la sigue llamando.
  window.drawPlate = () => {};

  alCambiarModelo(() => { void cargarInicio(); });
  void listen('tasks-changed', () => { void cargarInicio(); }).catch(() => {});
}


// ── Composición: retomar a la izquierda, «Te esperan» a la derecha ───────

const HILO = 'M-10 80C150 60 330 92 500 74S830 58 1010 76';
const firma = () => `<h1 class="h5-sign" data-act="reweave" title="Doble clic: otro tejido"><span>filigranas</span><svg class="mh-thread back" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path class="mt" d="${HILO}"/></svg><svg class="mh-thread front" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path class="mt-s" d="${HILO}"/><path class="mt" d="${HILO}"/><path class="mt-l" d="${HILO}"/><circle class="mt-k" cx="502" cy="74" r="4.5"/></svg></h1>`;

const forma = (ic: string) => ic === 'lock' ? 'perm' : ic === 'warn' ? 'fail' : ic === 'pause' ? 'pause' : ic === 'pr' ? 'block' : 'done';

function itemEspera(x: any) {
  const { stateShape } = window;
  const accion = accionDirecta(x);
  const cuandoFue = x.at ? hace(x.at) : '';
  const cabeza = `<button class="drow" data-act="${x.act}" data-id="${esc(x.id)}" data-project="${esc(x.project ?? '')}">${stateShape(forma(x.icon))}<span class="tx"><b>${esc(x.t)}</b><span>${esc(x.s ?? '')}</span></span>${cuandoFue ? `<span class="num h5-t">${esc(cuandoFue)}</span>` : icon('chev')}</button>`;
  if (accion === 'permiso') {
    const pend = x.perm.state === 'requesting';
    // `section.perm[data-perm]` es lo que buscan `permallow` y `permdeny` del Workbench.
    return `<article class="h5-item">${cabeza}<section class="perm h5-perm" data-perm="${esc(x.perm.id)}" data-session="${esc(x.id)}" data-request="${esc(x.perm.requestId)}" aria-label="Decisión de permiso">${x.code ? `<code class="h5-code">${esc(x.code)}</code>` : ''}<div class="h5-acts"><button class="btn sm primary ${pend ? 'pending' : ''}" data-act="iniciopermallow" ${pend ? 'disabled' : ''}>${pend ? '<span class="spin"></span> Solicitando…' : 'Permitir una vez'}</button><button class="btn sm" data-act="iniciopermdeny" ${pend ? 'disabled' : ''}>Rechazar</button></div></section></article>`;
  }
  if (accion === 'reanudar') {
    const pend = S.hilos.pending[x.id] === 'resuming';
    return `<article class="h5-item">${cabeza}<div class="h5-acts"><button class="btn sm" data-act="inicioresume" data-id="${esc(x.id)}" ${pend ? 'disabled' : ''}>${pend ? 'Retomando…' : 'Reanudar'}</button></div></article>`;
  }
  return `<article class="h5-item">${cabeza}</article>`;
}

function filaRetoma(id: string) {
  const { medal, stateShape, sessState } = window;
  const s = S.sessions[id]; const st = sessState(s);
  const rec = H.recientes.find((r) => idDeReciente(r) === id);
  const titulo = s.kind === 'pm' ? `Project Manager · ${nombreProyecto(s.project)}` : s.title;
  const sub = [nombreProyecto(s.project), s.branch].filter(Boolean).join(' · ');
  return `<button class="loom-r h5-row" data-act="session" data-id="${esc(id)}">${medal(s.provider, st === 'run' ? 'run' : null, 22)}<span class="tx"><b>${esc(titulo)}</b><span class="mono">${esc(sub)}</span></span>${stateShape(st)}<span class="num h5-t">${esc(rec ? hace(rec.lastActiveMs) : s.last ?? '')}</span></button>`;
}

function renderHome() {
  const { stateShape, sessState } = window;
  const a = atencion();
  const sid = sesionPrincipal();
  const s = sid ? S.sessions[sid] : null;
  const draft = sid ? S.drafts[sid] : null;
  const focoNombre = s ? nombreProyecto(s.project) : '';
  const running = Object.values(S.sessions as Record<string, any>).filter((x) => sessState(x) === 'run');
  const otras = elegirAlternativas(H.recientes.filter((r) => !r.closed).map(idDeReciente), sid, (id) => !!S.sessions[id] && !S.archived[id]);
  if (sid) void cargarCita(sid);
  const cita = sid ? H.cita.get(sid) : '';
  const ahora = new Date();
  const p = s ? PROVIDERS[s.provider] : null;
  const modelo = s && p ? (p.models.find((m: any) => m.id === s.model) || {}).n : '';
  const lead = s ? `
          <div class="kicker">${stateShape(S.streams[s.id] ? 'run' : 'idle')} Continúa donde lo dejaste${s.last ? ` · ${esc(s.last)}` : ''}</div>
          <h2>${esc(s.kind === 'pm' ? `Project Manager · ${focoNombre}` : s.title)}</h2>
          ${cita ? `<p class="stand">«${esc(cita)}»</p>` : ''}
          <div class="row-meta"><span>${plogo(s.provider)} ${esc(p?.name ?? '')}${modelo ? ` · ${esc(modelo)}` : ''}</span>${s.branch ? `<span>${icon('branch')} ${esc(s.branch)}</span>` : ''}${s.wt ? `<span>${esc(s.wt)}</span>` : ''}${draft ? `<span class="h5-draft">${icon('edit')} borrador sin enviar</span>` : ''}</div>
          <div class="lead-go"><button class="continue-action" data-act="continue" data-fid="continue"><span>Continuar</span><span class="continue-arrow" aria-hidden="true">→</span></button><span class="lead-note">La conversación, sus terminales y Hilos vuelven tal como estaban.</span></div>` : `
          <div class="kicker">${stateShape('idle')} Todavía no hay conversaciones</div>
          <h2>Empieza por un proyecto</h2>
          <p class="stand">Abre un proyecto y escribe a su Project Manager: él reparte el trabajo en sesiones.</p>
          <div class="lead-go"><button class="continue-action" data-act="continue" data-fid="continue"><span>Empezar</span><span class="continue-arrow" aria-hidden="true">→</span></button></div>`;
  const grupos = Object.entries(a.reduce((m: Record<string, any[]>, x) => ((m[x.proj] = m[x.proj] || []).push(x), m), {}));
  const proyectos = PROJECTS.concat(S.extraProjects);
  return `<div class="home4 home5" data-scroll="home">
    <div class="h5-in">
      <header class="h5-mast">
        ${firma()}
        <div class="h5-date"><span>Cuaderno de trama · nº ${diaDelAno(ahora)}</span><span>${fechaLarga(ahora)} · <span class="num">${dos(ahora.getHours())}:${dos(ahora.getMinutes())}</span> · ${running.length} ${running.length === 1 ? 'sesión' : 'sesiones'} en marcha</span></div>
      </header>
      <div class="mh-rule"><span>Trabajo continuo</span><i></i><span>${esc(decisiones(a.length))}</span></div>
      <div class="h5-grid">
        <section class="h5-resume" aria-label="Continúa donde lo dejaste">
          <article class="h4-lead h5-lead">${lead}</article>
          ${otras.length ? `<div class="h5-also"><h3>O retoma</h3>${otras.map(filaRetoma).join('')}</div>` : ''}
        </section>
        <aside class="h4-wait h5-wait" aria-label="Te esperan">
          <h3>Te esperan <span class="num">${a.length}</span></h3>
          ${grupos.map(([pn, items]) => `<div class="grp-label">${esc(pn)}</div>${items.map(itemEspera).join('')}`).join('') || '<p class="h5-calm">Nada requiere tu intervención. El telar sigue solo.</p>'}
          <p class="h5-since">${icon('clock')}<span><span class="h5-since-k">Mientras no mirabas</span> ${esc(lineaNovedades(H.actividad))}${H.actividad[0] ? ` · <span class="num">${esc(cuando(H.actividad[0].timestampMs))}</span>` : ''}</span>${H.actividad.length ? '<button class="lnk" data-act="go" data-dest="actividad">ver actividad</button>' : ''}</p>
        </aside>
      </div>
      <section class="h5-index" aria-label="Proyectos y artefactos">
        <div class="h5-ix"><h3>Proyectos</h3><div class="h5-chips">${proyectos.map((x: any) => `<span class="h5-chip" data-act="openproj" data-id="${esc(x.id)}" data-ctx="project" role="button" tabindex="0" aria-label="Abrir ${esc(x.name)}" title="${esc(x.path ?? '')}${x.state ? ` · ${esc(x.state)}` : ''}">${x.stale ? stateShape('fail') : x.branch ? icon('branch') : icon('folder')}<b>${esc(x.name)}</b>${x.state && x.state !== 'Al día' && x.state !== 'Sin sesiones' ? `<i>${esc(x.state)}</i>` : ''}</span>`).join('')}<button class="lnk" data-act="openfolder">Abrir carpeta…</button><button class="lnk" data-act="clone">Clonar…</button></div></div>
        ${ARTIFACTS.length ? `<div class="h5-ix"><h3>Artefactos</h3><div class="h5-chips">${ARTIFACTS.slice(0, 4).map((x: any) => `<button class="h5-chip" data-act="openart" data-id="${esc(x.id)}" data-src="art-${x.id}" aria-label="${esc(x.title)} · ${esc(x.kind)} ${esc(x.ver)}">${icon('file')}<b>${esc(x.title)}</b><i>${esc(x.kind)} · ${esc(x.ver)}</i></button>`).join('')}</div></div>` : ''}
      </section>
      <footer class="h4-colophon"><span>Compuesto en grafito sobre papel mineral</span><i></i><span>${plural(PROJECTS.length, 'proyecto', 'proyectos')} · ${plural(M.catalogo.length, 'sesión', 'sesiones')}</span></footer>
    </div>
  </div>`;
}
