// Terminales reales para la hoja Terminal del Artifact: un xterm + PTY por panel y contexto.
// El contexto (proyecto + sesión) es parte de la identidad: cambiar de proyecto o sesión no mata ni reutiliza PTYs.
// La pestaña/división la gestiona el parche del Artifact; aquí sólo se crean, conservan y cierran.
//
// RF-16 · DEC-01 (Refs #172 #175 #170): además del montaje base, cada terminal carga
// aceleración GPU (WebGL con caída limpia al renderer DOM), imágenes inline (Sixel +
// iTerm), Kitty Graphics (envoltorio propio antes de `term.write`), Unicode 11 y
// búsqueda. El estado real queda registrado en `__filTerm.state(...)` para diagnóstico:
// nunca se declara WebGL si el entorno no lo dio.
import '@xterm/xterm/css/xterm.css';
import { Channel } from '@tauri-apps/api/core';
import { pty, type PtyEvent } from '../../ipc';
import { appState } from '../../app/store';
import { KittyGraphics, type KittyState } from './kittyGraphics';
import type { ISearchOptions, SearchAddon } from '@xterm/addon-search';

type Renderer = 'dom' | 'webgl';
type Meta = {
  /** Renderer efectivo y verificado, no el deseado. */
  renderer: Renderer;
  /** Se perdió el contexto WebGL y se cayó al renderer DOM. */
  webglContextLost: boolean;
  unicode: string | null;
  sixel: boolean;
  kitty: KittyGraphics | null;
};
type T = { host: HTMLDivElement; dispose: () => void; meta: Meta; searchControls: SearchControls };
type SearchControls = {
  findNext(q: string, o?: ISearchOptions): boolean;
  findPrevious(q: string, o?: ISearchOptions): boolean;
  clearDecorations(): void;
};
type Ctx = { project: string; session: string };
const live = new Map<string, T & Ctx>();
const key = (c: Ctx, pane: string) => `${c.project}\u0000${c.session}\u0000${pane}`;
// Pertenencia propia: un id como «constructor» no es una sesión, aunque el objeto lo herede.
const loadedSession = (c: Ctx) => (Object.prototype.hasOwnProperty.call(appState.sessions, c.session) ? appState.sessions[c.session] : undefined);
// Una sesión aislada abre en su worktree; sin worktree propio el terminal es el del proyecto.
const worktreeOf = (c: Ctx) => loadedSession(c)?.worktree ?? null;
// «No cargada» no es «sin worktree»: tratarla igual abriría en silencio la carpeta del proyecto (#385).
const unloaded = (c: Ctx) => !!c.session?.trim() && !loadedSession(c);
const cwdOf = (c: Ctx) => (unloaded(c) ? '' : worktreeOf(c) ?? c.project);

function css(name: string, fb: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
}

function readTheme() {
  return {
    background: '#00000000',
    foreground: css('--ink', '#1c1b19'),
    cursor: css('--acc', '#3d43b8'),
    selectionBackground: css('--tint', '#ebe7df'),
  };
}

function parseSessionId(ctx: Ctx): number | null {
  if (unloaded(ctx)) {
    // El núcleo resuelve el worktree por id o rechaza la apertura; el error se muestra en el terminal.
    // El panel conserva ese rechazo aunque la sesión se cargue después: se reabre a mano con otro terminal.
    const id = Number(ctx.session);
    if (!Number.isSafeInteger(id)) throw new Error(`sesión no cargada: ${ctx.session}`);
    return id;
  }
  if (!worktreeOf(ctx) || !ctx.session || !ctx.session.trim()) return null;
  const n = Number(ctx.session);
  return Number.isFinite(n) ? n : null;
}

function swallow(p: Promise<unknown> | void) {
  void Promise.resolve(p).catch(() => {});
}

function create(ctx: Ctx): T {
  const host = document.createElement('div');
  host.className = 'tt-xterm';
  let disposed = false;
  let ptyId: number | null = null;
  const meta: Meta = { renderer: 'dom', webglContextLost: false, unicode: null, sixel: false, kitty: null };
  // Controles de búsqueda: se delegan al addon cuando carga; hasta entonces son seguros.
  const searchControls = {
    findNext(_q: string, _o?: ISearchOptions): boolean { return false; },
    findPrevious(_q: string, _o?: ISearchOptions): boolean { return false; },
    clearDecorations() { /* aún sin addon */ },
  };
  const cleanups: (() => void)[] = [];
  const addCleanup = (fn: () => void) => {
    if (disposed) {
      try { fn(); } catch { /* ya cerrado */ }
      return;
    }
    cleanups.push(fn);
  };
  const closePty = () => {
    if (ptyId === null) return;
    const id = ptyId;
    ptyId = null;
    swallow(pty.close(id));
  };
  const runCleanups = () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      try { fn(); } catch { /* limpieza tolerante */ }
    }
    closePty();
  };

  void (async () => {
    const coreP = Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
    const imageP = import('@xterm/addon-image').catch(() => null);
    const webglP = import('@xterm/addon-webgl').catch(() => null);
    const unicodeP = import('@xterm/addon-unicode11').catch(() => null);
    const searchP = import('@xterm/addon-search').catch(() => null);

    const [[{ Terminal }, { FitAddon }], imageMod, webglMod, unicodeMod, searchMod] = await Promise.all([
      coreP,
      imageP,
      webglP,
      unicodeP,
      searchP,
    ]);
    if (disposed) return;

    const term = new Terminal({
      fontFamily: 'Geist Mono, ui-monospace, Menlo, monospace',
      fontSize: 12.5,
      cursorBlink: true,
      theme: readTheme(),
      allowTransparency: true,
      // Necesario para la API unicode (Unicode11Addon mide emoji con ancho 2).
      allowProposedApi: true,
    });
    addCleanup(() => term.dispose());

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);

    // --- Imágenes inline: Sixel (DCS) e iTerm (OSC 1337), con límites seguros.
    // Anuncia DA1 con «;4;» y responde XTSMGRAPHICS sólo con sixelSupport activo.
    try {
      if (imageMod) {
        const image = new imageMod.ImageAddon({
          enableSizeReports: true,
          sixelSupport: true,
          sixelScrolling: true,
          sixelPaletteLimit: 256,
          sixelSizeLimit: 10_000_000,
          iipSupport: true,
          iipSizeLimit: 10_000_000,
          pixelLimit: 4_194_304,
          storageLimit: 64,
          showPlaceholder: true,
        });
        term.loadAddon(image);
        meta.sixel = true;
        addCleanup(() => { try { image.dispose(); } catch { /* tolerante */ } });
      }
    } catch { meta.sixel = false; }

    // --- GPU: WebGL sólo si el entorno lo da; la pérdida de contexto devuelve
    // el renderer DOM de xterm sin perder buffer ni bytes del PTY.
    try {
      if (webglMod) {
        const webgl = new webglMod.WebglAddon();
        webgl.onContextLoss(() => {
          try { webgl.dispose(); } catch { /* ya suelto */ }
          meta.renderer = 'dom';
          meta.webglContextLost = true;
        });
        term.loadAddon(webgl);
        meta.renderer = 'webgl';
        addCleanup(() => { try { webgl.dispose(); } catch { /* ya suelto */ } });
      }
    } catch { meta.renderer = 'dom'; }

    // --- Unicode 11: emoji con ancho 2 (👍) y familia ZWJ agrupada.
    try {
      if (unicodeMod) {
        term.loadAddon(new unicodeMod.Unicode11Addon());
        if (term.unicode) {
          term.unicode.activeVersion = '11';
          meta.unicode = '11';
        }
      }
    } catch { meta.unicode = null; }

    // --- Kitty Graphics: xterm 6 no expone handler APC, así que se envuelve el
    // flujo antes de term.write. Las respuestas van por la entrada del PTY.
    const kitty = new KittyGraphics(term, (resp) => {
      if (disposed || ptyId === null) return;
      swallow(pty.write(ptyId, resp));
    });
    meta.kitty = kitty;
    addCleanup(() => kitty.dispose());

    // --- Búsqueda: controles seguros expuestos por __filTerm.search(...).
    let searchImpl: SearchAddon | null = null;
    try {
      if (searchMod) {
        searchImpl = new searchMod.SearchAddon();
        term.loadAddon(searchImpl);
      }
    } catch { searchImpl = null; }

    const doFit = () => {
      if (disposed) return;
      if (host.clientWidth > 40 && host.clientHeight > 30) {
        try {
          fit.fit();
          if (ptyId !== null) swallow(pty.resize(ptyId, term.cols, term.rows));
        } catch { /* oculto */ }
      }
    };

    const ro = new ResizeObserver(doFit);
    ro.observe(host);
    addCleanup(() => ro.disconnect());

    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
      try {
        const mo = new MutationObserver(() => {
          if (disposed) return;
          if (term.options) term.options.theme = readTheme();
        });
        mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-fil'] });
        addCleanup(() => mo.disconnect());
      } catch { /* entorno sin DOM completo */ }
    }

    const rafId = requestAnimationFrame(doFit);
    if (typeof cancelAnimationFrame === 'function') addCleanup(() => cancelAnimationFrame(rafId));

    const handlePtyEvent = (ev: PtyEvent) => {
      if (disposed) return;
      if (ev.kind === 'data') {
        // El flujo pasa por el envoltorio Kitty: lo ajeno llega tal cual.
        const rest = kitty.feed(ev.data);
        if (rest) term.write(rest);
      } else if (ev.kind === 'exit') {
        ptyId = null;
        const code = (ev as { code?: unknown }).code;
        const suffix = typeof code === 'number' && Number.isFinite(code) ? ` (código ${code})` : '';
        term.writeln(`\r\n[Proceso terminado${suffix}]`);
      }
    };
    let channelReady = false;
    const pendingEvents: PtyEvent[] = [];
    addCleanup(() => { pendingEvents.length = 0; });

    if (ctx.project) {
      try {
        const ch = new Channel<PtyEvent>();
        ch.onmessage = (ev) => {
          if (disposed) return;
          if (!channelReady) {
            pendingEvents.push(ev);
            return;
          }
          handlePtyEvent(ev);
        };
        addCleanup(() => { ch.onmessage = () => {}; });
        const opened = await pty.open(
          ctx.project,
          parseSessionId(ctx),
          Math.max(20, term.cols),
          Math.max(5, term.rows),
          ch,
        );
        if (disposed) {
          pendingEvents.length = 0;
          swallow(pty.close(opened));
          return;
        }
        ptyId = opened;
        doFit();
      } catch (e) {
        if (disposed) return;
        term.writeln(`No se pudo abrir la terminal: ${String(e)}`);
      }
    } else {
      term.writeln('Elige un proyecto para abrir su terminal.');
    }

    if (disposed) return;
    const sub = term.onData((d) => {
      if (disposed || ptyId === null) return;
      swallow(pty.write(ptyId, d));
    });
    addCleanup(() => sub.dispose());

    // Drena los eventos del canal que llegaron mientras pty.open resolvía,
    // ya con ptyId y term.onData listos para no perder respuestas (CPR, DA1, Kitty).
    // channelReady se activa tras vaciar para que cualquier evento reentrante conserve el orden.
    while (pendingEvents.length > 0 && !disposed) {
      handlePtyEvent(pendingEvents.shift()!);
    }
    if (disposed) {
      pendingEvents.length = 0;
      return;
    }
    channelReady = true;

    // Se registra al final: searchImpl sólo se delega cuando ya existe.
    searchControls.findNext = (q, o) => (searchImpl ? searchImpl.findNext(q, o) : false);
    searchControls.findPrevious = (q, o) => (searchImpl ? searchImpl.findPrevious(q, o) : false);
    searchControls.clearDecorations = () => { if (searchImpl) searchImpl.clearDecorations(); };
  })();

  return {
    host,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      runCleanups();
    },
    meta,
    searchControls,
  };
}

export function installTerminals() {
  (window as any).__filTerm = {
    host(project: string, session: string, pane: string) {
      const ctx = { project, session }, k = key(ctx, pane);
      let t = live.get(k);
      if (!t) { t = { ...create(ctx), ...ctx }; live.set(k, t); }
      return t.host;
    },
    cwd(project: string, session: string) { return cwdOf({ project, session }); },
    // Estado real del terminal (renderer verificado, unicode, sixel, kitty): diagnóstico.
    state(project: string, session: string, pane: string) {
      const t = live.get(key({ project, session }, pane));
      if (!t) return null;
      const kitty: KittyState | null = t.meta.kitty ? t.meta.kitty.state : null;
      return { ...t.meta, kitty };
    },
    // Controles de búsqueda del terminal: seguros aunque el addon aún no cargue.
    search(project: string, session: string, pane: string) {
      return live.get(key({ project, session }, pane))?.searchControls ?? null;
    },
    // Cierra sólo los terminales de ESE contexto que ya no tienen panel; los demás contextos siguen vivos.
    retain(project: string, session: string, panes: string[]) {
      const keep = new Set(panes.map((p) => key({ project, session }, p)));
      for (const [k, t] of live) if (t.project === project && t.session === session && !keep.has(k)) { t.dispose(); live.delete(k); }
    },
  };
}
