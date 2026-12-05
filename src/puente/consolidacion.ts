// Consolidación de la interfaz (2026-12-05). Referencia visual y razones:
// https://claude.ai/artifact/8RDhyMd51R2TMuynfQHT26
//
// - Cada panel v1.3 vive donde se usa: sesión (menú de sesión), sistema
//   (barra de estado) y paleta ⌘K. El «+» del compositor queda para escribir.
// - El estado de las automatizaciones se lee del núcleo y se ve siempre.
// - Las herramientas de la lente se eligen en una tira visible.
// Se monta el último: envuelve funciones que otros módulos del puente ya sustituyeron.
import { automation } from '../ipc';
import { pintarPronto } from './ciclo';

type Panel = { t: string; ctx: string; i: string; act: string; sesion?: boolean };

const PANELES: Panel[] = [
  { t: 'Ingeniería agéntica', ctx: 'Proyecto · modo, baseline, requisitos, ADRs y gates', i: 'shield', act: 'abrirIngenieria', sesion: true },
  { t: 'Resumen de turnos', ctx: 'Sesión actual · turnos agrupados por agente', i: 'list', act: 'resumenTurnos', sesion: true },
  { t: 'Cola de turnos', ctx: 'Proyecto · editar, pausar y reanudar envíos', i: 'queue', act: 'abrirColaTurnos', sesion: true },
  { t: 'Revisión cruzada', ctx: 'Proyecto · otro motor revisa un commit concreto', i: 'review', act: 'abrirRevisionCruzada', sesion: true },
  { t: 'Contexto y relevo', ctx: 'Proyecto · compactar historial o pasar el trabajo a otro motor', i: 'thread', act: 'abrirEconomiaContexto', sesion: true },
  { t: 'Bandeja de ideas', ctx: 'Ideas y pendientes rápidos', i: 'bookmark', act: 'abrirBandejaIdeas' },
  { t: 'Control de automatizaciones', ctx: 'Pausar todas, cuota agotada, Docker Sandboxes', i: 'shield', act: 'abrirControlGlobal' },
  { t: 'Integraciones', ctx: 'Remote, Dokploy y Cloudflare', i: 'ext', act: 'abrirPanelIntegraciones' },
];

const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** null: estado desconocido (sin núcleo o error); no se inventa. */
let pausadas: boolean | null = null;

async function leerAutomatizaciones() {
  try {
    const st = await automation.status(null);
    if (st.globalPaused !== pausadas) { pausadas = st.globalPaused; pintarPronto(); }
  } catch {
    if (pausadas !== null) { pausadas = null; pintarPronto(); }
  }
}

function chipAutomatizaciones(): string {
  if (pausadas === null) return '';
  const t = pausadas ? 'Automatizaciones pausadas' : 'Automatizaciones activas';
  const title = pausadas
    ? 'Ninguna automatización nueva puede reservar acciones. Abre el control para reanudarlas.'
    : 'Las automatizaciones autorizadas pueden actuar dentro de sus límites. Abre el control para pausarlas.';
  return `<button class="st-auto ${pausadas ? 'paused' : ''}" data-act="abrirControlGlobal" aria-label="${t}" title="${title}">${window.stateShape(pausadas ? 'pause' : 'done')}<span class="st-t">${t}</span></button>`;
}

function tiraHerramientas(): string {
  const botones = Object.entries(TOOLS as Record<string, { n: string; i: string; d: string }>).map(([k, T]) => {
    const vacia = k === 'objeto' && !S.lens.tabs?.objeto?.length;
    const on = S.lens.tool === k;
    return `<button class="tool-pick ${on ? 'on' : ''}" data-act="lenspick" data-id="${k}" aria-label="${esc(T.n)}" aria-pressed="${on}" title="${esc(T.n)} · ${esc(vacia ? 'Abre un artefacto desde Hilos o la conversación' : T.d)}" ${vacia ? 'disabled' : ''}>${icon(T.i)}</button>`;
  }).join('');
  const actual = (TOOLS as any)[S.lens.tool]?.n ?? '';
  return `<div class="tool-strip" role="toolbar" aria-label="Herramientas">${botones}</div><span class="tool-name">${esc(actual)}</span><button class="ib tool-more" data-act="toolsmenu" aria-haspopup="menu" aria-label="Más opciones de herramientas" title="Concentración y ocultar">${icon('more')}</button><span class="lens-gap"></span>`;
}

export function montarConsolidacion() {
  // Activa la capa visual de consolidacion.css solo con el puente: el Artifact
  // puro (prueba de fidelidad) no cambia.
  document.documentElement.dataset.puente = '';

  // Un solo vocabulario con la especificación: Workspace.
  const ws = (DESTS as any[]).find((d) => d[0] === 'workbench');
  if (ws) ws[2] = 'Workspace';

  // Herramientas a la vista.
  const lente = window.renderLens;
  window.renderLens = function renderLens() {
    return lente().replace(/<button class="tool-switch"[\s\S]*?<\/button>/, tiraHerramientas());
  };
  ACT.lenspick = (el) => { const k = el.dataset.id; if (k && k !== S.lens.tool) window.openTool(k); };

  // Paleta: los paneles, buscables y en el grupo Acción.
  const paleta = window.paletteItems;
  window.paletteItems = function paletteItems() {
    const items = paleta();
    const P = S.palette; const q = norm(String(P?.q ?? '').trim());
    if (P && P.scope !== 'todo' && P.scope !== 'accion') return items;
    const extra = PANELES
      .filter((p) => !q || norm(`${p.t} ${p.ctx}`).includes(q))
      .filter((p) => !p.sesion || S.project)
      .map((p) => ({ g: 'Acción', t: p.t, ctx: p.ctx, i: p.i, fn: () => ACT[p.act]?.(document.body) }));
    return [...items, ...extra];
  };

  // Menú de sesión: grupo «Trabajo» con los paneles de sesión y proyecto.
  let sesionMenu: string | null = null;
  const menuSesion = window.sessionMenu;
  window.sessionMenu = function sessionMenu(id: string, el: HTMLElement | null, at?: { x: number; y: number }) {
    sesionMenu = id;
    try { menuSesion(id, el, at); } finally { sesionMenu = null; }
  };
  const abrirMenu = window.openMenu;
  window.openMenu = function openMenu(el: HTMLElement | null, items: any[], opts?: any) {
    const id = sesionMenu;
    if (id && opts?.label === 'Acciones de sesión') {
      const trabajo = PANELES.filter((p) => p.sesion).map((p) => ({
        l: p.t, i: p.i,
        fn: () => { if (S.session !== id) window.selectSession(id); ACT[p.act]?.(document.body); },
      }));
      const corte = items.findIndex((x) => x?.sep);
      const at = corte < 0 ? items.length : corte;
      items = [...items.slice(0, at), { sep: true }, ...trabajo, ...items.slice(at)];
    }
    return abrirMenu(el, items, opts);
  };

  // Barra de estado: automatizaciones con su estado real.
  const estado = window.renderStatus;
  window.renderStatus = function renderStatus() {
    const html = estado();
    const chip = chipAutomatizaciones();
    return chip ? html.replace('<button class="st-jev', `${chip}<button class="st-jev`) : html;
  };
  window.addEventListener('filigranas:automatizaciones', (e) => {
    const p = (e as CustomEvent<{ paused?: boolean }>).detail?.paused;
    if (typeof p === 'boolean' && p !== pausadas) { pausadas = p; pintarPronto(); }
  });
  window.addEventListener('focus', () => { void leerAutomatizaciones(); });
  void leerAutomatizaciones();
}
