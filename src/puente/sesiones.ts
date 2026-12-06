// Lista de sesiones del Workbench, ordenada por lo que necesita al usuario.
//
// Arriba solo lo que pide algo (permiso, respuesta sin leer, error). Lo que
// trabaja solo queda en «Trabajando», plegable y recordado. Una sesión que abre
// una PR, se fusiona en la rama principal o se integra en el proyecto pasa sola
// al archivo: sigue en el catálogo, con su historial, y se puede devolver.
import './sesiones.css';
import { githubPr, type PullSummary } from '../ipc';
import {
  agrupar, aplicarMotivo, grupoDe, grupoFamilia, motivoArchivo, pendiente, registrarVista, restaurar,
  PLEGADOS_INICIALES, type Archivo, type Estado, type Grupo, type Restauradas,
} from '../sessionTriage';
import { alPintar, pintarPronto } from './ciclo';
import { esPm, rutaDe, sesionCore } from './modelo';

const CLAVE_ARCHIVO = 'filigranas.sesiones-archivo';
const CLAVE_RESTAURADAS = 'filigranas.sesiones-restauradas';
const CLAVE_VISTAS = 'filigranas.sesiones-vistas';
const CLAVE_PLEGADOS = 'filigranas.sesiones-plegados';

function leer<T>(clave: string, defecto: T): T {
  try { const v = localStorage.getItem(clave); return v == null ? defecto : { ...defecto, ...JSON.parse(v) }; } catch { return defecto; }
}
function guardar(clave: string, valor: unknown) {
  try { localStorage.setItem(clave, JSON.stringify(valor)); } catch { /* solo esta ventana */ }
}

const T = {
  archivo: leer<Archivo>(CLAVE_ARCHIVO, {}),
  restauradas: leer<Restauradas>(CLAVE_RESTAURADAS, {}),
  vistas: leer<Record<string, true>>(CLAVE_VISTAS, {}),
  // La primera vez, lo que ya estaba terminado se da por visto.
  primeraVez: (() => { try { return localStorage.getItem(CLAVE_VISTAS) == null; } catch { return false; } })(),
  plegados: leer<Record<Grupo, boolean>>(CLAVE_PLEGADOS, { ...PLEGADOS_INICIALES }),
  prs: new Map<string, { en: number; pulls: PullSummary[] | null; cargando: boolean }>(),
};

const ETIQUETA: Record<Grupo, string> = { atencion: 'Te esperan', trabajando: 'Trabajando', reposo: 'En reposo', archivo: 'Archivadas' };
const PLEGABLE: Record<Grupo, boolean> = { atencion: false, trabajando: true, reposo: true, archivo: true };

export const archivada = (id: string) => !!T.archivo[id];
export const motivoArchivada = (id: string) => T.archivo[id]?.texto ?? null;

export function devolverALista(id: string) {
  if (!restaurar(T.archivo, T.restauradas, id)) return;
  guardar(CLAVE_ARCHIVO, T.archivo); guardar(CLAVE_RESTAURADAS, T.restauradas);
  toast(`«${S.sessions[id]?.title ?? 'Sesión'}» vuelve a la lista`);
  render();
}

const estado = (s: any): Estado => window.sessState(s) as Estado;
const necesita = (s: any) => pendiente(estado(s), { vista: !!T.vistas[s.id], error: !!S.sendErr?.[s.id] });
const grupo = (s: any): Grupo => grupoDe(estado(s), !!necesita(s), archivada(s.id));

/** PR del repositorio del proyecto activo, como mucho cada dos minutos. */
function pullsDe(pid: string): PullSummary[] | null {
  const ruta = rutaDe(pid); if (!ruta) return null;
  const c = T.prs.get(pid);
  if (!c || (!c.cargando && Date.now() - c.en > 120_000)) {
    T.prs.set(pid, { en: Date.now(), pulls: c?.pulls ?? null, cargando: true });
    githubPr.listRepo(ruta).then((r) => {
      T.prs.set(pid, { en: Date.now(), pulls: r.error ? (c?.pulls ?? null) : r.pulls, cargando: false }); pintarPronto();
    }, () => { T.prs.set(pid, { en: Date.now(), pulls: c?.pulls ?? null, cargando: false }); });
  }
  return T.prs.get(pid)?.pulls ?? null;
}

/** Antes de cada pintado: marca lo visto y archiva lo entregado del proyecto activo. */
function revisar() {
  const visibles = new Set<string>(S.dest === 'workbench' ? (window.visibleChatSessions?.() ?? [S.session]) : []);
  let vistas = false;
  for (const s of Object.values(S.sessions as Record<string, any>)) {
    const st = estado(s);
    if (T.primeraVez && st === 'done' && !T.vistas[s.id]) { T.vistas[s.id] = true; vistas = true; continue; }
    if (registrarVista(T.vistas, s.id, st, visibles.has(s.id))) vistas = true;
  }
  if (T.primeraVez || vistas) { T.primeraVez = false; guardar(CLAVE_VISTAS, T.vistas); }

  const pid = S.project; if (!pid || S.dest !== 'workbench') return;
  const p = PROJECTS.find((x) => x.id === pid);
  const propias = Object.values(S.sessions as Record<string, any>).filter((s) => s.project === pid && !esPm(s.id) && sesionCore(s.id));
  if (!propias.length) return;
  const inv = p?.branchInventory ?? null;
  const principal: string | null = inv?.defaultBranch ?? null;
  const conRama = propias.some((s) => { const c = sesionCore(s.id); return c?.branch && c.branch !== principal && !archivada(s.id); });
  const pulls = conRama ? pullsDe(pid) : (T.prs.get(pid)?.pulls ?? null);
  const avisos: string[] = [];
  for (const s of propias) {
    const c = sesionCore(s.id)!;
    const motivo = motivoArchivo({ branch: c.branch, baseCommit: c.baseCommit, integrated: c.integrated }, pulls, inv?.branches ?? null, principal);
    if (motivo && aplicarMotivo(T.archivo, T.restauradas, s.id, motivo, Date.now())) avisos.push(`«${s.title}» archivada · ${motivo.texto}`);
  }
  if (!avisos.length) return;
  guardar(CLAVE_ARCHIVO, T.archivo); guardar(CLAVE_RESTAURADAS, T.restauradas);
  // El aviso repinta: se deja para después de este pintado.
  const aviso = avisos.length === 1 ? avisos[0] : `${avisos.length} sesiones entregadas pasan a Archivadas`;
  queueMicrotask(() => toast(aviso));
}

/** Por qué está aquí, en una línea (evolucion.js §6). */
function porque(s: any): string {
  const st = estado(s);
  const n = necesita(s);
  if (st === 'perm') return window.hiloVerb?.(s) ?? n ?? 'Espera tu permiso';
  if (archivada(s.id)) return motivoArchivada(s.id) ?? 'Archivada';
  if (n) return n;
  if (st === 'run') return S.streams?.[s.id]?.label ? `Trabajando · ${S.streams[s.id].label}` : 'Trabajando';
  if (st === 'pause') return s.paused || 'En pausa';
  if (st === 'done') return s.result || 'Terminada';
  return s.last ? `Última actividad · ${s.last}` : 'Inactiva';
}

const MARCA_PM = '<span class="evo-mark" title="Project Manager"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.4" r="2.4"/><path d="M3.4 13.5c.6-2.6 2.4-3.9 4.6-3.9s4 1.3 4.6 3.9"/></svg></span>';

/** Grupo visible del Artifact: decide · run · pause · fin. */
const VISTA: Record<Grupo, string> = { atencion: 'decide', trabajando: 'run', reposo: 'fin', archivo: 'fin' };

function fila(s: any, padre: any | null): string {
  const sel = S.session === s.id;
  const st = estado(s);
  const g = grupo(s) === 'reposo' && st === 'pause' ? 'pause' : VISTA[grupo(s)];
  const label = S.renaming === s.id
    ? `<input class="lbl" data-fid="rename" id="rename-in" value="${esc(s.title)}" aria-label="Nombre de la sesión" style="border:1px solid var(--ctrl);border-radius:4px;background:var(--raised);padding:2px 6px;height:24px;font-size:13px">`
    : `<span class="lbl"><b>${esc(s.title)}</b><span class="why">${esc(porque(s))}${padre ? ` · de ${esc(padre.title)}` : ''}</span></span>`;
  return `<div class="row two g-${g} ${sel ? 'sel' : ''} ${S._flashRow === s.id ? 'pulse-in' : ''}" data-act="session" data-id="${s.id}" data-ctx="session" role="treeitem" aria-selected="${sel}" tabindex="0">
      ${s.kind === 'pm' && esPm(s.id) ? MARCA_PM : window.stateShape(st)}${label}
      ${S.unread[s.id] && !sel ? '<span class="attn-dot" title="Actividad nueva" aria-label="Actividad nueva"></span>' : ''}
      <span class="meta">${esc(s.last ?? '')}</span>
      <span class="acts"><button class="ib" data-act="rowmenu" data-id="${s.id}" aria-label="Acciones de ${esc(s.title)}">${icon('more')}</button></span></div>`;
}

function renderSessionTree(): string {
  const pid = S.project; const p = PROJECTS.concat(S.extraProjects).find((x: any) => x.id === pid);
  if (!p) return '';
  const list = Object.values(S.sessions as Record<string, any>).filter((s) => s.project === pid && !S.archived[s.id]);
  const pms = list.filter((s) => s.kind === 'pm' && esPm(s.id));
  const resto = list.filter((s) => !pms.includes(s));
  const raices = resto.filter((s) => !s.parent || !resto.some((x) => x.id === s.parent));
  const hijas = (r: any) => resto.filter((c) => c.parent === r.id);
  const g = agrupar(raices, (r) => grupoFamilia([r, ...hijas(r)].map(grupo)));
  const familia = (r: any) => fila(r, null) + hijas(r).map((c) => fila(c, r)).join('');
  const seccion = (k: Grupo) => {
    const rs = g[k]; if (!rs.length) return '';
    const plegado = PLEGABLE[k] && T.plegados[k];
    // Plegado, el grupo sigue enseñando la sesión abierta para no perder el sitio.
    const visibles = plegado ? rs.filter((r) => S.session === r.id || hijas(r).some((c) => c.id === S.session)) : rs;
    const n = rs.reduce((t, r) => t + 1 + hijas(r).length, 0);
    const cab = (cls: string, txt: string, cuantas: number) => PLEGABLE[k]
      ? `<button class="exp-sect sg-h g-${cls}" data-act="sesgrupo" data-g="${k}" aria-expanded="${!plegado}"><span class="sg-dot" aria-hidden="true"></span>${txt}<span class="num">${cuantas}</span></button>`
      : `<div class="exp-sect sg-h g-${cls}"><span class="sg-dot" aria-hidden="true"></span>${txt}<span class="num">${cuantas}</span></div>`;
    // «En reposo» del Artifact separa lo pausado de lo que solo descansa.
    if (k === 'reposo') {
      const pausa = visibles.filter((r) => estado(r) === 'pause'); const resto2 = visibles.filter((r) => estado(r) !== 'pause');
      return `${pausa.length ? `${cab('pause', 'En pausa o bloqueadas', pausa.length)}${pausa.map(familia).join('')}` : ''}${resto2.length || plegado ? `${cab('fin', ETIQUETA[k], n - pausa.length)}${resto2.map(familia).join('')}` : ''}`;
    }
    return `${cab(VISTA[k], ETIQUETA[k], n)}${visibles.map(familia).join('')}`;
  };
  const vacio = !resto.length ? `<div class="sg-empty">Este proyecto aún no tiene sesiones.<br><button class="lnk" data-act="newsession">Empezar una</button></div>` : '';
  return `<div class="exp-head">
      <span class="exp-title">Sesiones</span>
      <button class="ib" data-act="newsession" aria-label="Nueva sesión en ${esc(p.name)} · ⌘N" title="Nueva sesión · ⌘N">${icon('plus')}</button>
    </div>
    <div class="exp-scroll" role="tree" aria-label="Sesiones de ${esc(p.name)}">
      ${pms.map((s) => fila(s, null)).join('')}
      ${vacio}${(['atencion', 'trabajando', 'reposo', 'archivo'] as Grupo[]).map(seccion).join('')}
      ${ramas(p)}
    </div>`;
}

// Las ramas se consultan en Entrega; aquí quedan plegadas por defecto y la
// cabecera conserva la rama activa a la vista.
const CLAVE_RAMAS = 'filigranas.sesiones-ramas-abiertas';
let ramasAbiertas = leer<boolean>(CLAVE_RAMAS, false);

function ramas(p: any): string {
  const total = p.branchInventory?.branches?.length ?? 0;
  const cab = `<button class="exp-sect ses-ramas" style="margin-top:12px" data-act="sesramas" aria-expanded="${ramasAbiertas}">${icon(ramasAbiertas ? 'chevd' : 'chev')} Ramas${total ? ` <span class="num">${total}</span>` : ''}<span class="mono" style="margin-left:auto;text-transform:none;letter-spacing:0">${esc(p.branch || '')}</span></button>`;
  if (!ramasAbiertas) return cab;
  if (p.branchError) return `${cab}<div class="muted" role="alert">No se pudieron consultar las ramas: ${esc(p.branchError)}</div>`;
  if (!p.branchInventory) return `${cab}<div class="row dim">${icon('branch')}<span class="lbl mono">${esc(p.branch || 'Consultando…')}</span></div>`;
  const filas = p.branchInventory.branches.flatMap((b: any) => [
    b.localRef ? { name: b.localRef.replace(/^refs\/heads\//, ''), local: true } : null,
    b.remoteRef ? { name: b.remoteRef.replace(/^refs\/remotes\//, ''), local: false } : null,
  ].filter(Boolean)).map((b: any) => `<div class="row dim" style="cursor:default" title="${esc(b.name)} · ${b.local ? 'Local' : 'Remota'}">${icon('branch')}<span class="lbl mono">${esc(b.name)}</span><span class="num">${b.local ? (b.name === p.branch ? 'Activa' : 'Local') : 'Remota'}</span></div>`).join('');
  return cab + (filas || '<div class="muted">Sin ramas</div>');
}

export function montarSesiones() {
  window.renderSessionTree = renderSessionTree;
  window.sessionArchived = archivada;
  window.restoreSession = devolverALista;
  ACT.sesgrupo = (el) => {
    const k = el.dataset.g as Grupo; if (!PLEGABLE[k]) return;
    T.plegados[k] = !T.plegados[k]; guardar(CLAVE_PLEGADOS, T.plegados); render();
  };
  ACT.sesramas = () => { ramasAbiertas = !ramasAbiertas; guardar(CLAVE_RAMAS, ramasAbiertas); render(); };
  alPintar(revisar);
}
