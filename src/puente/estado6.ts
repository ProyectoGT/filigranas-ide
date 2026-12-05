// Estado compartido de Contraluz VI conectado al núcleo real.
// Ningún dato es simulado ni decorativo: todo se deriva de S.sessions,
// PROVIDERS, automation, providers.health, engineering y workSessions.
import {
  automation,
  engineering,
  providers as provApi,
  workSessions,
  type EngineeringSnapshot,
  type ProviderHealth,
  type WorkSession,
} from '../ipc';
import type { AutonomyPolicyView, GateSummaryInput } from '../engineeringView';
import { pintarPronto } from './ciclo';
import { M, numSesion, rutaDe } from './modelo';

export type ThemePref6 = 'sistema' | 'claro' | 'grafito' | 'negro';
export type DarkTone6 = 'grafito' | 'negro';
export type BarraMode6 = 'consola' | 'cinta';
export type TempoPref6 = 'auto' | 'ceremonial' | 'instrumental';
export type CompId6 = 'conversacion' | 'construccion' | 'diseno' | 'revision' | 'supervision';
export type DrawerZone6 = 'equipo' | 'proyecto' | 'objetivo';

export type FocusKeySpec = {
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
};

export type ProjectRealState = {
  snap: EngineeringSnapshot | null;
  policy: AutonomyPolicyView | null;
  gate: GateSummaryInput | null;
  works: WorkSession[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
};

export const CONTRALUZ6_ICONS: Record<string, string> = {
  c_conv: '<path d="M2.5 4.5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2H7l-3 2.5V11h0a2 2 0 0 1-1.5-2z"/>',
  c_build: '<path d="M2.5 3.5h11v9h-11z"/><path d="M5 6.5 7 8l-2 1.5M8.5 10h3"/>',
  c_design: '<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M2.5 6.5h11M6.5 6.5v7"/>',
  c_review: '<path d="M4.5 2.5v11M11.5 2.5v11"/><path d="M2.5 5.5h4M9.5 10.5h4M9.5 5.5h4" />',
  c_sup: '<circle cx="4.5" cy="4.5" r="1.6"/><circle cx="11.5" cy="4.5" r="1.6"/><circle cx="8" cy="11.5" r="1.6"/><path d="M5.6 5.8 7 10M10.4 5.8 9 10M6.2 4.5h3.6"/>',
  spec: '<path d="M4 2.5h6l2.5 2.5v8.5H4z"/><path d="M6 7h4.5M6 9.5h4.5M6 12h2.5"/>',
  team: '<path d="M1.5 5h13M1.5 8h13M1.5 11h13"/><circle cx="5" cy="5" r="1.3"/><circle cx="10" cy="8" r="1.3"/><circle cx="7" cy="11" r="1.3"/>',
  pin: '<path d="M6 2.5h4l-.5 4 2 2v1h-7v-1l2-2z"/><path d="M8 9.5V14"/>',
  flask: '<path d="M6.5 2.5h3M7 2.5v4L3.5 12.5a1 1 0 0 0 .9 1.5h7.2a1 1 0 0 0 .9-1.5L9 6.5v-4"/>',
  bolt: '<path d="M9 1.5 4 9h4l-1 5.5L12 7H8z"/>',
  gate: '<path d="M3 13.5V5l5-2.5L13 5v8.5"/><path d="M6 13.5V8h4v5.5"/>',
  diamond: '<path d="M8 2.5 13.5 8 8 13.5 2.5 8z"/>',
  target: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2.5"/>',
  maxi: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
  mini: '<path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5"/>',
  halt: '<rect x="3.5" y="3.5" width="9" height="9" rx="1.5"/>',
  entrega: '<path d="M3 10h8.6"/><path d="M8.6 6.6 12 10l-3.4 3.4"/><path d="M15.8 3.8v12.4"/><path d="M3 5.2h3M3 14.8h3"/>',
  globe: '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.8 1.8 1.8 9.2 0 11M8 2.5c-1.8 1.8-1.8 9.2 0 11"/>',
  lock: '<rect x="3.5" y="7.5" width="9" height="6" rx="1.2"/><path d="M5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2"/>',
};

export const DEFAULT_FOCUS_KEY: FocusKeySpec = { meta: true, ctrl: false, alt: false, shift: true, key: 'j' };

function lsGet<T>(key: string, fallback: T): T {
  try {
    const v = typeof store !== 'undefined' ? store.get(key) : null;
    return v == null ? fallback : (v as T);
  } catch {
    return fallback;
  }
}

function lsSet(key: string, value: unknown): void {
  try {
    if (typeof store !== 'undefined') store.set(key, value);
  } catch {
    // ignore storage errors
  }
}

export const C6 = {
  barra: 'consola' as BarraMode6,
  darkTone: 'negro' as DarkTone6,
  tempoPref: 'auto' as TempoPref6,
  lastInput: 'pointer' as 'pointer' | 'key',
  drawer: null as DrawerZone6 | null,
  lastDrawer: 'objetivo' as DrawerZone6,
  comp: 'conversacion' as CompId6,
  auto: true,
  prevComp: null as CompId6 | null,
  widths: {} as Record<string, number>,
  layouts: {} as Record<string, { comp: CompId6; w: Record<string, number>; tool: string | null; tab: string | null; tray: boolean }>,
  zoom: null as 'lens' | null,
  zoomStash: null as { open: boolean; objectMode: boolean } | null,
  focus: false,
  focusKey: { ...DEFAULT_FOCUS_KEY } as FocusKeySpec,
  capKey: false,
  held: [] as string[],
  focusSnap: null as {
    explorerOpenNarrow: boolean;
    tray: boolean;
    drawer: DrawerZone6 | null;
    attnOpen: boolean;
    scrollTop: number;
    draftFocus: boolean;
    selStart: number | null;
    selEnd: number | null;
  } | null,
  // Estado real del núcleo
  autoPaused: null as boolean | null,
  health: null as ProviderHealth[] | null,
  healthLoading: false,
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  projects: new Map<string, ProjectRealState>(),
  setHl: null as string | null,
  installed: false,
};

export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function normText(x: string): string {
  return x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Calma siempre prevalece sobre Ritmo. */
export function resolveTempo(calma: boolean, pref: TempoPref6, lastInput: 'pointer' | 'key'): 'ceremonial' | 'instrumental' {
  if (calma) return 'instrumental';
  if (pref !== 'auto') return pref;
  return lastInput === 'key' ? 'instrumental' : 'ceremonial';
}

export function currentTempo(): 'ceremonial' | 'instrumental' {
  return resolveTempo(!!S?.calma, C6.tempoPref, C6.lastInput);
}

export function isFastMotion(): boolean {
  if (currentTempo() === 'instrumental') return true;
  if (typeof motionLevel === 'function' && motionLevel() === 0) return true;
  return false;
}

export function formatKeySpec(k: FocusKeySpec): string {
  const key = k.key === 'enter' ? '↩' : k.key.toUpperCase();
  return `${k.meta ? '⌘' : ''}${k.ctrl ? '⌃' : ''}${k.alt ? '⌥' : ''}${k.shift ? '⇧' : ''}${key}`;
}

export function matchKeySpec(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'key'>, k: FocusKeySpec): boolean {
  return !!e.metaKey === !!k.meta
    && !!e.ctrlKey === !!k.ctrl
    && !!e.altKey === !!k.alt
    && !!e.shiftKey === !!k.shift
    && e.key.toLowerCase() === k.key.toLowerCase();
}

export function resolveThemeAndTone(
  themePref: string,
  darkTone: DarkTone6,
  systemDark: boolean,
): { theme: 'light' | 'dark'; tone: DarkTone6 | null } {
  const pref = themePref === 'oscuro' ? 'grafito' : themePref;
  const theme: 'light' | 'dark' =
    pref === 'claro' ? 'light'
      : pref === 'grafito' || pref === 'negro' ? 'dark'
        : systemDark ? 'dark' : 'light';
  const tone: DarkTone6 | null =
    theme !== 'dark' ? null
      : pref === 'negro' ? 'negro'
        : pref === 'grafito' ? 'grafito'
          : darkTone;
  return { theme, tone };
}

export function persistBarra(mode: BarraMode6) {
  C6.barra = mode;
  lsSet('c6.barra', mode);
}

export function persistDarkTone(tone: DarkTone6) {
  C6.darkTone = tone;
  lsSet('c6.darkTone', tone);
}

export function persistTempo(pref: TempoPref6) {
  C6.tempoPref = pref;
  lsSet('c6.tempo', pref);
  document.documentElement.dataset.tempo = currentTempo();
}

export function persistFocusKey(spec: FocusKeySpec) {
  C6.focusKey = spec;
  lsSet('c6.focusKey', spec);
}

export function persistAutoComp(auto: boolean) {
  C6.auto = auto;
  lsSet('c6.auto', auto);
}

export function persistComp(comp: CompId6) {
  C6.comp = comp;
  lsSet('c6.comp', comp);
}

export function persistLayouts() {
  lsSet('c6.layouts', C6.layouts);
}

export function persistLastDrawer(z: DrawerZone6) {
  C6.lastDrawer = z;
  lsSet('c6.drawer', z);
}

// ── Estado real de sesiones ─────────────────────────────────────────────────

export function sessionStateOf(s: any): string {
  if (!s) return 'idle';
  if (typeof window.sessState === 'function') return window.sessState(s);
  return s.state || 'idle';
}

export function activeSessions(pid?: string | null): any[] {
  return Object.values(S.sessions || {}).filter((s: any) =>
    s && !S.archived?.[s.id] && (!pid || s.project === pid),
  );
}

export function runningSessions(pid?: string | null): any[] {
  return activeSessions(pid).filter((s) => sessionStateOf(s) === 'run');
}

export function waitingSessions(pid?: string | null): any[] {
  return activeSessions(pid).filter((s) => sessionStateOf(s) === 'perm');
}

export function projectDecisionCount(pid: string | null): number {
  if (!pid) return 0;
  const perms = waitingSessions(pid).length;
  const path = rutaDe(pid);
  const eng = path ? C6.projects.get(path)?.snap : null;
  const proposed = eng?.counters?.proposedDecisions ?? 0;
  return perms + proposed;
}

export function currentAttentionItems(): any[] {
  if (typeof window.attention !== 'function') return [];
  const res = window.attention();
  return Array.isArray(res) ? res : [];
}

// ── Estado real de proyecto / objetivo / ingeniería ─────────────────────────

export function projectState(path: string | null): ProjectRealState | null {
  if (!path) return null;
  return C6.projects.get(path) ?? null;
}

export function activeWorkForSession(sid: string | null = S?.session): WorkSession | null {
  const s = sid ? S.sessions?.[sid] : null;
  const pid = s?.project ?? S?.project;
  const path = pid ? rutaDe(pid) : null;
  if (!path) return null;
  const st = C6.projects.get(path);
  if (!st?.works?.length) return null;
  if (typeof s?.workId === 'number') {
    const byId = st.works.find((w) => w.id === s.workId);
    if (byId) return byId;
  }
  const n = numSesion(sid);
  if (n != null) {
    const byAgent = st.works.find((w) => w.agents.some((a) => a.sessionId === n));
    if (byAgent) return byAgent;
    const core = M.catalogo.find((c) => c.id === n);
    if (core?.worktree) {
      const byWt = st.works.find((w) => w.checkout === core.worktree);
      if (byWt) return byWt;
    }
  }
  return st.works[0] ?? null;
}

export function objectiveSessions(work: WorkSession | null, pid: string | null): any[] {
  if (!pid) return [];
  if (work?.agents?.length) {
    const ids = new Set(work.agents.map((a) => `c${a.sessionId}`));
    const matched = activeSessions(pid).filter((s) => ids.has(s.id) || s.kind === 'pm');
    if (matched.length) return matched;
  }
  return activeSessions(pid).slice(0, 6);
}

const refreshingProjects = new Set<string>();

export async function refreshProjectRealState(path: string | null, force = false): Promise<void> {
  if (!path) return;
  const prev = C6.projects.get(path);
  if (!force && prev?.loading) return;
  if (refreshingProjects.has(path)) return;
  refreshingProjects.add(path);
  C6.projects.set(path, {
    snap: prev?.snap ?? null,
    policy: prev?.policy ?? null,
    gate: prev?.gate ?? null,
    works: prev?.works ?? [],
    loading: true,
    loaded: prev?.loaded ?? false,
    error: null,
  });
  try {
    const wsKey = S.session ? `session:${S.session}` : null;
    const [snapRes, polRes, worksRes] = await Promise.allSettled([
      engineering.snapshot(path, wsKey),
      engineering.getAutonomyPolicy(path),
      workSessions.listActive(path),
    ]);
    const snap = snapRes.status === 'fulfilled' ? snapRes.value : (prev?.snap ?? null);
    const policy = polRes.status === 'fulfilled' ? (polRes.value as AutonomyPolicyView | null) : (prev?.policy ?? null);
    const works = worksRes.status === 'fulfilled' && Array.isArray(worksRes.value) ? worksRes.value : (prev?.works ?? []);
    let gate = prev?.gate ?? null;
    if (snap?.activeRevision) {
      try {
        const evaluated = await engineering.evaluateGate(path, snap.activeRevision.id, 'HEAD');
        gate = evaluated as unknown as GateSummaryInput;
      } catch {
        // Gate evaluation may be unavailable in repos without commits
      }
    } else {
      gate = null;
    }
    C6.projects.set(path, {
      snap,
      policy,
      gate,
      works,
      loading: false,
      loaded: true,
      error: null,
    });
  } catch (err) {
    C6.projects.set(path, {
      snap: prev?.snap ?? null,
      policy: prev?.policy ?? null,
      gate: prev?.gate ?? null,
      works: prev?.works ?? [],
      loading: false,
      loaded: true,
      error: String(err),
    });
  } finally {
    refreshingProjects.delete(path);
    pintarPronto();
  }
}

export async function refreshGlobalRealState(): Promise<void> {
  try {
    const st = await automation.status(null);
    if (st.globalPaused !== C6.autoPaused) {
      C6.autoPaused = st.globalPaused;
      pintarPronto();
    }
  } catch {
    if (C6.autoPaused !== null) {
      C6.autoPaused = null;
      pintarPronto();
    }
  }
  if (!C6.healthLoading) {
    C6.healthLoading = true;
    try {
      C6.health = await provApi.health();
    } catch {
      // keep previous or null
    } finally {
      C6.healthLoading = false;
      pintarPronto();
    }
  }
}

export async function toggleGlobalAutomations(): Promise<void> {
  const next = !(C6.autoPaused ?? false);
  try {
    const paused = await automation.setGlobalPaused(next);
    C6.autoPaused = paused;
    window.dispatchEvent(new CustomEvent('filigranas:automatizaciones', { detail: { paused } }));
    toast(paused ? 'Nuevos efectos detenidos · automatizaciones en pausa' : 'Automatizaciones reanudadas');
    pintarPronto();
  } catch (err) {
    toast(`No se pudo cambiar el estado de automatizaciones: ${String(err)}`);
  }
}

/** Determina el estado ambiental global real para la línea de luz de la consola y AmbientField. */
export function computeAmbientState(opts: {
  halted: boolean;
  running: number;
  waiting: number;
  alerts: number;
}): 'halt' | 'wait' | 'run' | 'idle' {
  if (opts.halted) return 'halt';
  if ((opts.waiting > 0 || opts.alerts > 0) && opts.running === 0) return 'wait';
  if (opts.running > 0) return 'run';
  return 'idle';
}

export function syncContraluz6Dataset(): void {
  const r = document.documentElement;
  const run = runningSessions().length;
  const wait = waitingSessions().length;
  const halted = C6.autoPaused === true;
  const amb = computeAmbientState({
    halted,
    running: run,
    waiting: wait,
    alerts: C6.online ? 0 : 1,
  });
  r.dataset.v6 = '';
  r.dataset.tempo = currentTempo();
  r.dataset.comp = C6.comp;
  r.dataset.con = C6.barra;
  r.dataset.activity = String(Math.min(3, run));
  r.dataset.zoom = C6.zoom || '';
  r.dataset.halt = halted ? '1' : '';
  r.dataset.focus = C6.focus && S.dest === 'workbench' ? '1' : '';
  r.dataset.amb = amb;
}

export function montarEstado6(): void {
  if (C6.installed) return;
  C6.installed = true;

  // Cargar preferencias persistidas
  const b = lsGet<string>('c6.barra', 'consola');
  C6.barra = b === 'cinta' ? 'cinta' : 'consola';
  const dt = lsGet<string>('c6.darkTone', 'negro');
  C6.darkTone = dt === 'grafito' ? 'grafito' : 'negro';
  const tp = lsGet<string>('c6.tempo', 'auto');
  C6.tempoPref = tp === 'ceremonial' || tp === 'instrumental' ? tp : 'auto';
  const dr = lsGet<string>('c6.drawer', 'objetivo');
  C6.lastDrawer = dr === 'equipo' || dr === 'proyecto' ? dr : 'objetivo';
  const cp = lsGet<string>('c6.comp', 'conversacion');
  if (['conversacion', 'construccion', 'diseno', 'revision', 'supervision'].includes(cp)) {
    C6.comp = cp as CompId6;
  }
  C6.auto = lsGet<boolean>('c6.auto', true);
  C6.layouts = lsGet('c6.layouts', {});
  const fk = lsGet<FocusKeySpec | null>('c6.focusKey', null);
  if (fk && typeof fk.key === 'string') C6.focusKey = fk;

  // Registrar iconos propios de Contraluz VI (monocromos, 16 px)
  if (typeof ICONS !== 'undefined') {
    Object.assign(ICONS, CONTRALUZ6_ICONS);
  }
  const origIcon = window.icon;
  if (typeof origIcon === 'function') {
    window.icon = function icon6(n: string, cls?: string) {
      if (n === 'entrega') {
        return `<svg class="i ${cls || ''}" viewBox="0 0 20 20" aria-hidden="true">${CONTRALUZ6_ICONS.entrega}</svg>`;
      }
      return origIcon(n, cls);
    };
  }

  // Temas: Sistema / Claro / Grafito / Negro profundo
  if (S.themePref === 'oscuro') S.themePref = 'grafito';
  if (!['sistema', 'claro', 'grafito', 'negro'].includes(S.themePref)) S.themePref = 'sistema';

  const sysDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
  window.effTheme = function effTheme6() {
    return resolveThemeAndTone(S.themePref, C6.darkTone, sysDark()).theme;
  };
  const prevApply = window.applyTheme;
  window.applyTheme = function applyTheme6() {
    const { theme, tone } = resolveThemeAndTone(S.themePref, C6.darkTone, sysDark());
    if (typeof prevApply === 'function') prevApply();
    const r = document.documentElement;
    r.setAttribute('data-theme', theme);
    if (tone === 'negro') r.setAttribute('data-tone', 'negro');
    else r.removeAttribute('data-tone');
  };
  window.applyTheme();

  // Dos velocidades: ratón = ceremonial, teclado = instrumental (Calma prevalece)
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(Arrow|Tab|Enter|Escape|Home|End)/.test(e.key)) {
      C6.lastInput = 'key';
      document.documentElement.dataset.tempo = currentTempo();
    }
  }, true);
  addEventListener('pointerdown', () => {
    C6.lastInput = 'pointer';
    document.documentElement.dataset.tempo = currentTempo();
  }, true);

  // Red y eventos del núcleo
  addEventListener('online', () => { C6.online = true; pintarPronto(); });
  addEventListener('offline', () => { C6.online = false; pintarPronto(); });
  window.addEventListener('filigranas:automatizaciones', (e) => {
    const p = (e as CustomEvent<{ paused?: boolean }>).detail?.paused;
    if (typeof p === 'boolean' && p !== C6.autoPaused) {
      C6.autoPaused = p;
      pintarPronto();
    }
  });
  window.addEventListener('filigranas:catalogo', () => {
    const path = S.project ? rutaDe(S.project) : null;
    if (path) void refreshProjectRealState(path, true);
  });
  window.addEventListener('focus', () => {
    void refreshGlobalRealState();
    const path = S.project ? rutaDe(S.project) : null;
    if (path) void refreshProjectRealState(path, true);
  });

  // Asegurar fondo ambiental #fondo dentro de #desk
  const desk = document.getElementById('desk');
  if (desk && !document.getElementById('fondo')) {
    const fondo = document.createElement('div');
    fondo.id = 'fondo';
    fondo.setAttribute('aria-hidden', 'true');
    desk.appendChild(fondo);
  }

  void refreshGlobalRealState();
}
