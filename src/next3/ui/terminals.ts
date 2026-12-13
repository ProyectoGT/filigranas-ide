// Terminales reales para la hoja Terminal del Artifact: un xterm + PTY por panel y contexto.
// El contexto (proyecto + sesión) es parte de la identidad: cambiar de proyecto o sesión no mata ni reutiliza PTYs.
// La pestaña/división la gestiona el parche del Artifact; aquí sólo se crean, conservan y cierran.
import '@xterm/xterm/css/xterm.css';
import { Channel } from '@tauri-apps/api/core';
import { pty, type PtyEvent } from '../../ipc';
import { appState } from '../../app/store';

type T = { host: HTMLDivElement; dispose: () => void };
type Ctx = { project: string; session: string };
const live = new Map<string, T & Ctx>();
const key = (c: Ctx, pane: string) => `${c.project}\u0000${c.session}\u0000${pane}`;
// Una sesión aislada abre en su worktree; sin worktree propio el terminal es el del proyecto.
const worktreeOf = (c: Ctx) => (c.session ? appState.sessions[c.session]?.worktree ?? null : null);
const cwdOf = (c: Ctx) => worktreeOf(c) ?? c.project;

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
    const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
    if (disposed) return;

    const term = new Terminal({
      fontFamily: 'Geist Mono, ui-monospace, Menlo, monospace',
      fontSize: 12.5,
      cursorBlink: true,
      theme: readTheme(),
      allowTransparency: true,
    });
    addCleanup(() => term.dispose());

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);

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

    if (ctx.project) {
      try {
        const ch = new Channel<PtyEvent>();
        ch.onmessage = (ev) => {
          if (disposed) return;
          if (ev.kind === 'data') {
            term.write(ev.data);
          } else if (ev.kind === 'exit') {
            ptyId = null;
            const code = (ev as { code?: unknown }).code;
            const suffix = typeof code === 'number' && Number.isFinite(code) ? ` (código ${code})` : '';
            term.writeln(`\r\n[Proceso terminado${suffix}]`);
          }
        };
        const opened = await pty.open(
          ctx.project,
          parseSessionId(ctx),
          Math.max(20, term.cols),
          Math.max(5, term.rows),
          ch,
        );
        if (disposed) {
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
  })();

  return {
    host,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      runCleanups();
    },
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
    // Cierra sólo los terminales de ESE contexto que ya no tienen panel; los demás contextos siguen vivos.
    retain(project: string, session: string, panes: string[]) {
      const keep = new Set(panes.map((p) => key({ project, session }, p)));
      for (const [k, t] of live) if (t.project === project && t.session === session && !keep.has(k)) { t.dispose(); live.delete(k); }
    },
  };
}
