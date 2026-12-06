// Fase 2 · Tira del objetivo (§5) y banco de herramientas en una fila.
// Conectado al estado real (engineering, workSessions, S.sessions).
import { engineering, type EngineeringMode } from '../ipc';
import {
  C6,
  activeWorkForSession,
  formatKeySpec,
  isFastMotion,
  objectiveSessions,
  persistAutoComp,
  persistComp,
  persistLayouts,
  projectState,
  refreshProjectRealState,
  sessionStateOf,
  type CompId6,
} from './estado6';
import { rutaDe } from './modelo';

const MODES: [EngineeringMode, string, string, string][] = [
  ['exploration', 'Exploración', 'flask', 'Investigar y prototipar · hipótesis, no decisiones'],
  ['direct', 'Directo', 'bolt', 'Cambios acotados · verificación proporcional'],
  ['engineering', 'Ingeniería', 'gate', 'Especificación, plan, evidencia y aceptación'],
];

export const PHASES: [string, string][] = [
  ['intencion', 'Intención'],
  ['alcance', 'Alcance'],
  ['plan', 'Plan'],
  ['impl', 'Implementación'],
  ['verif', 'Verificación'],
  ['acept', 'Aceptación'],
];

const STL: Record<string, string> = {
  run: 'trabaja',
  perm: 'te espera',
  block: 'bloqueada',
  idle: 'en reposo',
  done: 'terminada',
  pause: 'en pausa',
  fail: 'falló',
};

export const COMPS: [CompId6, string, string, string][] = [
  ['conversacion', 'Conversación', 'c_conv', 'Amplitud para razonar · sin columnas'],
  ['construccion', 'Construcción', 'c_build', 'Editor, terminales y actividad'],
  ['diseno', 'Diseño', 'c_design', 'Studio y Artifacts como superficie'],
  ['revision', 'Revisión', 'c_review', 'Cambios, pruebas y evidencias'],
  ['supervision', 'Supervisión', 'c_sup', 'Agentes, objetivo y decisiones'],
];

const COMP_CFG: Record<CompId6, { lens: string | null; w?: number; fold: boolean; tray: boolean }> = {
  conversacion: { lens: null, fold: true, tray: false },
  construccion: { lens: 'archivos', w: 0.44, fold: false, tray: true },
  diseno: { lens: 'studio', w: 0.56, fold: true, tray: false },
  revision: { lens: 'revision', w: 0.5, fold: true, tray: false },
  supervision: { lens: 'observar', w: 0.46, fold: false, tray: false },
};

const TOOL_COMP: Record<string, CompId6> = {
  revision: 'revision',
  studio: 'diseno',
  archivos: 'construccion',
  navegador: 'diseno',
  observar: 'supervision',
};

const MIN_CHAT = 560;

/** Regla de Contraluz VI: una sola pestaña no es elección; solo se muestran con 2 o más. */
export function shouldShowToolTabs(tabs: unknown[] | null | undefined): boolean {
  return Array.isArray(tabs) && tabs.length >= 2;
}

/** Fase de solo lectura derivada determinísticamente del estado real de ingeniería/trabajo. */
export function computePhaseIndex(opts: {
  hasContract: boolean;
  hasActiveRevision: boolean;
  totalCriteria: number;
  running: number;
  gatePassed: number;
  gateTotal: number;
  gateDeliverable: boolean;
  workState?: 'active' | 'review' | 'finished' | null;
}): number {
  if (opts.workState === 'finished') return 5;
  if (opts.gateDeliverable || opts.workState === 'review') return 5;
  if (opts.gateTotal > 0 && opts.gatePassed > 0) return 4;
  if (opts.running > 0) return 3;
  if (opts.hasActiveRevision && opts.totalCriteria > 0) return 2;
  if (opts.hasContract) return 1;
  return 0;
}

function mainW(): number {
  return document.getElementById('main')?.clientWidth || Math.round(window.innerWidth * 0.72);
}

function fitW(w: number): number {
  return Math.max(320, Math.min(w, mainW() - MIN_CHAT - 6));
}

function vtTransition(fn: () => void): void {
  const startVT = (document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } }).startViewTransition;
  if (isFastMotion() || !startVT) {
    fn();
    return;
  }
  const r = document.documentElement;
  r.classList.add('e3-vt');
  const t = startVT.call(document, fn);
  t.ready.catch(() => {});
  t.finished.catch(() => {}).finally(() => r.classList.remove('e3-vt'));
}

function layoutKey(): string {
  const work = activeWorkForSession();
  return `${S.project || '-'}:${work ? `w${work.id}` : S.session || '-'}`;
}

export function saveWorkspaceLayout(): void {
  if (S.dest !== 'workbench' || C6.zoom) return;
  const w = { ...C6.widths };
  if (S.lens?.open && S.lens.w) w[C6.comp] = S.lens.w;
  const tr = typeof window.trayOf === 'function' ? window.trayOf(S.project) : null;
  C6.layouts[layoutKey()] = {
    comp: C6.comp,
    w,
    tool: S.lens?.open ? S.lens.tool : null,
    tab: S.lens?.open ? (S.lens.active?.[S.lens.tool] ?? null) : null,
    tray: tr ? !tr.hidden : false,
  };
  persistLayouts();
}

function applyComp(k: CompId6): void {
  if (S.lens?.open && S.lens.w) C6.widths[C6.comp] = S.lens.w;
  persistComp(k);
  const cfg = COMP_CFG[k];
  const tr = typeof window.trayOf === 'function' ? window.trayOf(S.project) : null;
  if (S.hilos) {
    S.hilos.open = false;
    S.hilos.object = false;
  }
  if (cfg.lens && TOOLS[cfg.lens]) {
    S.lens.open = true;
    S.lens.tool = cfg.lens;
    S.lens.objectMode = typeof window.narrow === 'function' ? window.narrow() : false;
    S.lens.w = fitW(C6.widths[k] || Math.round(mainW() * (cfg.w ?? 0.46)));
    S._lensAnim = false;
  } else {
    S.lens.open = false;
    S.lens.objectMode = false;
  }
  if (tr?.tabs?.length) tr.hidden = !cfg.tray;
}

export function setComposition(k: CompId6, why?: string): void {
  if (S.dest !== 'workbench') window.go('workbench');
  if (C6.zoom) unzoomLens(true);
  const cfg = COMP_CFG[k];
  if (k === C6.comp && (cfg.lens ? S.lens.open && S.lens.tool === cfg.lens : !S.lens.open)) return;
  C6.prevComp = C6.comp;
  const back = C6.comp;
  try { cue('herramienta'); } catch { /* ignore */ }
  vtTransition(() => {
    applyComp(k);
    saveWorkspaceLayout();
    render();
  });
  if (why) {
    const label = COMPS.find((c) => c[0] === k)?.[1] ?? k;
    toast(`${label} · ${why}`, { undo: () => setComposition(back) });
  }
}

export function zoomLens(): void {
  if (S.dest !== 'workbench' || !S.lens?.open) return;
  saveWorkspaceLayout();
  C6.zoomStash = { open: !!S.lens.open, objectMode: !!S.lens.objectMode };
  S.lens.objectMode = true;
  C6.zoom = 'lens';
  try { cue('herramienta'); } catch { /* ignore */ }
  vtTransition(() => render());
}

export function unzoomLens(silent = false): void {
  if (!C6.zoom) return;
  const z = C6.zoomStash;
  C6.zoom = null;
  C6.zoomStash = null;
  if (z) {
    S.lens.open = z.open;
    S.lens.objectMode = z.objectMode && (typeof window.narrow === 'function' ? window.narrow() : false);
  }
  if (!silent) vtTransition(() => render());
}

function renderObjectiveStrip(): string {
  const s = S.session ? S.sessions?.[S.session] : null;
  const pid = s?.project ?? S.project ?? null;
  const path = pid ? rutaDe(pid) : null;
  const pst = projectState(path);
  if (path && !pst) void refreshProjectRealState(path);

  const snap = pst?.snap ?? null;
  const gate = pst?.gate ?? null;
  const work = activeWorkForSession();
  const mode: EngineeringMode = snap?.workspace.mode ?? 'direct';
  const mi = Math.max(0, MODES.findIndex((m) => m[0] === mode));

  const modeSw = `<div class="e3-mode" role="radiogroup" aria-label="Modalidad de trabajo" style="--i:${mi}">
    ${MODES.map(([k, l, ic, d]) => `<button type="button" role="radio" aria-checked="${k === mode}" tabindex="${k === mode ? 0 : -1}" class="${k === mode ? 'on' : ''}" data-act="c6mode" data-k="${k}" title="${esc(l)} · ${esc(d)}">${icon(ic)}<span>${esc(l)}</span></button>`).join('')}
  </div>`;

  const hasObj = !!(work || snap?.contract);
  let left = '';
  if (hasObj) {
    const code = work ? `OBJ-${work.id}` : `ESP-${snap!.contract!.id}`;
    const title = work?.objective || snap?.contract?.title || 'Objetivo activo';
    const agents = objectiveSessions(work, pid);
    const runCount = agents.filter((a) => sessionStateOf(a) === 'run').length;
    const pi = computePhaseIndex({
      hasContract: !!snap?.contract,
      hasActiveRevision: !!snap?.activeRevision,
      totalCriteria: snap?.counters.totalCriteria ?? 0,
      running: runCount,
      gatePassed: gate?.counters.passed ?? 0,
      gateTotal: gate?.counters.totalCriteria ?? (snap?.counters.totalCriteria ?? 0),
      gateDeliverable: !!gate?.deliverable,
      workState: work?.state ?? null,
    });
    const gatePassed = gate?.counters.passed ?? 0;
    const gateTotal = gate?.counters.totalCriteria ?? (snap?.counters.totalCriteria ?? 0);
    const gateChip = gateTotal > 0
      ? `<button type="button" class="e3-gatechip ${gate?.deliverable ? 'ok' : ''}" data-act="abrirIngenieria" title="Condiciones del gate de aceptación"><span class="mono">${gatePassed}/${gateTotal}</span> ${gate?.deliverable ? 'listo' : 'condiciones'}</button>`
      : '';
    const reel = agents.length
      ? `<span class="e3-reel" role="group" aria-label="Agentes del objetivo">${agents.map((x) => {
          const st = sessionStateOf(x);
          const name = x.kind === 'pm' ? 'Project Manager' : x.title;
          return `<button type="button" class="rl zst-${esc(st)} ${S.session === x.id ? 'on' : ''}" data-act="session" data-id="${esc(x.id)}" title="${esc(name)} · ${esc(STL[st] || st)}" aria-label="${esc(name)}: ${esc(STL[st] || st)}">${plogo(x.provider)}<i aria-hidden="true"></i></button>`;
        }).join('')}</span>`
      : '';

    left = `<button type="button" class="e3-obj" data-act="abrirIngenieria" title="Abrir ingeniería y especificación"><span class="eo-id mono">${esc(code)}</span><span class="eo-t">${esc(title)}</span></button>
      <ol class="e3-phase ro" aria-label="Fase del objetivo: ${esc(PHASES[Math.min(pi, 5)][1])}">${PHASES.map(([, l], j) => `<li class="${j < pi ? 'done' : j === pi ? 'now' : ''}" title="${esc(l)}${j < pi ? ' · hecho' : j === pi ? ' · ahora' : ''}"><span class="ph"><i aria-hidden="true"></i><span>${esc(l)}</span></span></li>`).join('')}</ol>
      ${gateChip}
      ${reel}`;
  } else {
    left = `<span class="e3-noobj">${s ? 'Sin objetivo · trabajo libre' : 'Sin sesión'}</span>${s && path ? '<button type="button" class="lnk" data-act="abrirIngenieria">Ingeniería…</button>' : ''}`;
  }

  const focusShortcut = formatKeySpec(C6.focusKey);
  const compGroup = `<div class="e3-comp" role="radiogroup" aria-label="Composición del Workspace · ⌥1–5" style="--i:${COMPS.findIndex((c) => c[0] === C6.comp)}">
    ${COMPS.map(([k, l, ic, d], j) => `<button type="button" role="radio" aria-checked="${k === C6.comp}" tabindex="${k === C6.comp ? 0 : -1}" class="${k === C6.comp ? 'on' : ''}" data-act="e3comp" data-k="${k}" title="${esc(l)} · ${esc(d)} · ⌥${j + 1}"><span class="ec-led" aria-hidden="true"></span>${icon(ic)}<span class="ec-l">${esc(l)}</span></button>`).join('')}
    <button type="button" class="e3-auto ${C6.auto ? 'on' : ''}" data-act="e3pin" role="switch" aria-checked="${C6.auto}" aria-label="Composición adaptativa" title="${C6.auto ? 'Adaptativa: propone composición al abrir objetos. Pulsa para fijar.' : 'Fijada: nada cambia sin que lo pidas.'}"><i aria-hidden="true"></i>ADAPTA</button>
  </div>
  <button type="button" class="e3-focusb ${C6.focus ? 'on' : ''}" data-act="e3focus" aria-pressed="${C6.focus}" aria-label="${C6.focus ? 'Salir de Focus' : 'Entrar en Focus'}" title="${C6.focus ? 'Salir de Focus' : 'Focus · reorganiza el Workspace'} · ${esc(focusShortcut)}">${icon(C6.focus ? 'mini' : 'maxi')}<span>${C6.focus ? 'Salir de Focus' : 'Focus'}</span></button>`;

  return `<div class="e3-strip amp" role="toolbar" aria-label="Objetivo y composición">${modeSw}<span class="e3-sep" aria-hidden="true"></span>${left}<span class="grow"></span>${compGroup}</div>`;
}

function renderToolBench(baseHtml: string): string {
  const tool = S.lens?.tool;
  const tabs = S.lens?.tabs?.[tool] || [];
  const keysHtml = Object.entries(TOOLS as Record<string, { n: string; i: string; d: string }>).map(([k, T], i) => {
    const empty = k === 'objeto' && !S.lens?.tabs?.objeto?.length;
    const on = tool === k;
    return `<button type="button" class="bk ${on ? 'on' : ''}" style="--i:${i}" data-act="lenspick" data-id="${esc(k)}" aria-label="${esc(T.n)}" aria-pressed="${on}" title="${esc(T.n)} · ${esc(empty ? 'Abre un artefacto desde la conversación' : T.d)}" ${empty ? 'disabled' : ''}><span class="bk-led" aria-hidden="true"></span>${icon(T.i)}<span class="bk-l">${esc(T.n)}</span></button>`;
  }).join('');

  const rack = `<div class="rack" role="toolbar" aria-label="Banco de herramientas">${keysHtml}</div>`;
  let html = baseHtml
    // Reemplazar tanto el tool-switch original como el tool-strip de consolidacion.ts
    .replace(/<div class="tool-strip"[\s\S]*?<span class="lens-gap"><\/span>/, rack)
    .replace(/<button class="tool-switch"[\s\S]*?<\/button>/, rack)
    .replace(/<div class="bench-cap">[\s\S]*?<\/div>/, '')
    .replace(/<button class="key sm lens-amp"([^>]*)>([\s\S]*?)<span>Ampliar<\/span><\/button>/, '<button type="button" class="ib lens-amp"$1>$2</button>')
    .replace(/<button class="ib" data-act="closelens"/, '<button type="button" class="ib bk-side" data-act="closelens"');

  // Si ya está ampliada (objectMode), ofrecer botón para restaurar.
  if (C6.zoom === 'lens' && !html.includes('lens-amp')) {
    html = html.replace(
      '<button type="button" class="ib bk-side" data-act="closelens"',
      `<button type="button" class="ib lens-amp on" data-act="lensobject" aria-label="Restaurar tamaño de herramienta" title="Restaurar · ⌘⇧↩">${icon('mini')}</button><button type="button" class="ib bk-side" data-act="closelens"`,
    );
  }

  // Ocultar pestañas cuando hay menos de dos documentos abiertos en esa herramienta.
  // Se recorta con precisión el bloque <div class="tabs" ...>...</div> antes de los botones derechos de .lens-bar.
  if (!shouldShowToolTabs(tabs)) {
    const start = html.indexOf('<div class="tabs" role="tablist">');
    if (start !== -1) {
      let depth = 0;
      let i = start;
      let end = -1;
      const tagRe = /<\/?div\b[^>]*>/g;
      tagRe.lastIndex = start;
      let m: RegExpExecArray | null;
      while ((m = tagRe.exec(html))) {
        if (m[0].startsWith('</')) depth -= 1;
        else depth += 1;
        i = tagRe.lastIndex;
        if (depth === 0) { end = i; break; }
      }
      if (end !== -1) html = html.slice(0, start) + html.slice(end);
    }
  }
  return html;
}

async function switchEngineeringMode(next: EngineeringMode): Promise<void> {
  const path = S.project ? rutaDe(S.project) : null;
  if (!path) return;
  const wsKey = S.session ? `session:${S.session}` : null;
  const pst = projectState(path);
  const cur = pst?.snap?.workspace.mode ?? 'direct';
  if (cur === next) return;
  const nextLabel = MODES.find((m) => m[0] === next)?.[1] ?? next;
  const apply = async () => {
    try {
      await engineering.setMode(path, next, wsKey, 'user', null);
      await refreshProjectRealState(path, true);
      try { cue('registro'); } catch { /* ignore */ }
      toast(`Modalidad · ${nextLabel}`);
    } catch (err) {
      toast(`No se pudo cambiar la modalidad: ${String(err)}`);
    }
  };
  if (cur === 'engineering' && pst?.snap?.contract) {
    window.openSheet(
      `Cambiar a ${nextLabel}`,
      `<div class="evo-plain"><p>La sesión deja de exigir flujo completo de ingeniería para lo nuevo que pidas.</p><p><b>Lo que ya existe se conserva:</b> contrato, revisiones, decisiones y evidencias de este proyecto.</p></div>`,
      [
        { l: `Cambiar a ${nextLabel}`, primary: true, fn: () => { window.closeSheet(); void apply(); } },
        { l: 'Mantener Ingeniería', ghost: true, fn: window.closeSheet },
      ],
    );
    return;
  }
  await apply();
}

export function montarTira(): void {
  const prevWb = window.renderWorkbench;
  window.renderWorkbench = function renderWorkbench6(L: any) {
    const h = prevWb(L);
    if (S.dest !== 'workbench') return h;
    return h.replace('<div class="wb">', `<div class="wb">${renderObjectiveStrip()}`);
  };

  const prevLens = window.renderLens;
  window.renderLens = function renderLens6() {
    return renderToolBench(prevLens());
  };

  // Layout: replegar explorador en composiciones amplias y proteger mínimo de 560 px para el chat.
  const prevLayout = window.layout;
  window.layout = function layout6() {
    const isNarrow = typeof window.narrow === 'function' ? window.narrow() : false;
    const fold = S.dest === 'workbench' && (COMP_CFG[C6.comp]?.fold || !!C6.zoom) && !S.explorerOpenNarrow && !isNarrow;
    let L;
    if (fold) {
      const savedW = S.explorerW;
      S.explorerW = 0;
      L = prevLayout();
      S.explorerW = savedW;
      if (L.hasExp) {
        L.expVisible = false;
        L.folded = true;
        L.overlay = false;
      }
    } else {
      L = prevLayout();
    }
    if (L.mode === 'parallel' && L.main - L.lensW - 6 < MIN_CHAT) {
      if (L.main >= MIN_CHAT + 6 + 320) L.lensW = L.main - MIN_CHAT - 6;
      else L.mode = 'object';
    }
    return L;
  };

  // Abrir herramienta con composición adaptativa si ADAPTA está activo.
  const prevOpenTool = window.openTool;
  window.openTool = function openTool6(tool: string, tab?: string) {
    const mapped = TOOL_COMP[tool];
    if (C6.auto && mapped && mapped !== C6.comp && S.dest === 'workbench' && !C6.zoom) {
      C6.prevComp = C6.comp;
      persistComp(mapped);
    }
    const res = prevOpenTool(tool, tab);
    saveWorkspaceLayout();
    return res;
  };

  ACT.e3comp = (el) => {
    const k = el.dataset.k as CompId6 | undefined;
    if (k && COMP_CFG[k]) setComposition(k);
  };
  ACT.e3pin = () => {
    persistAutoComp(!C6.auto);
    toast(C6.auto ? 'Composición adaptativa activada' : 'Composición fijada');
    render();
  };
  ACT.c6mode = (el) => {
    const k = el.dataset.k as EngineeringMode | undefined;
    if (k) void switchEngineeringMode(k);
  };
  ACT.lensobject = () => {
    if (C6.zoom === 'lens') unzoomLens();
    else zoomLens();
  };
  ACT.returnthread = () => {
    if (C6.zoom) unzoomLens();
    else {
      S.lens.objectMode = false;
      S.lens.open = false;
      render();
    }
  };

  // Atajos: ⌥1–5 composiciones, ⌥0 composición anterior, ⌘⇧↩ ampliar herramienta, Esc restaurar ampliación.
  addEventListener('keydown', (e) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      const m = /^Digit([0-5])$/.exec(e.code || '');
      if (m) {
        const n = Number(m[1]);
        if (n >= 1 && n <= 5) {
          e.preventDefault();
          setComposition(COMPS[n - 1][0]);
          return;
        }
        if (n === 0 && C6.prevComp) {
          e.preventDefault();
          setComposition(C6.prevComp);
          return;
        }
      }
    }
    if (e.key === 'Enter' && e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey) {
      e.preventDefault();
      if (C6.zoom) unzoomLens();
      else if (S.lens?.open) zoomLens();
      else toast(`Ampliar es para herramientas · para la conversación usa Focus ${formatKeySpec(C6.focusKey)}`);
      return;
    }
    if (e.key === 'Escape' && C6.zoom && !S.sheet && !S.menu && !S.palette && !C6.drawer) {
      e.preventDefault();
      unzoomLens();
    }
  }, true);
}
