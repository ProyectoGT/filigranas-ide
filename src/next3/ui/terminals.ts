// Terminales reales para la hoja Terminal del Artifact: un xterm + PTY del proyecto por panel.
// La pestaña/división la gestiona el parche del Artifact; aquí sólo se crean, conservan y cierran.
import '@xterm/xterm/css/xterm.css';
import { Channel } from '@tauri-apps/api/core';
import { pty, type PtyEvent } from '../../ipc';
import { appState } from '../../app/store';

type T = { host: HTMLDivElement; dispose: () => void };
const live = new Map<string, T>();

function css(name: string, fb: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
}

function create(): T {
  const host = document.createElement('div');
  host.className = 'tt-xterm';
  let disposed = false, ptyId: number | null = null, cleanup = () => {};
  void (async () => {
    const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
    if (disposed) return;
    const term = new Terminal({ fontFamily: 'Geist Mono, ui-monospace, Menlo, monospace', fontSize: 12.5, cursorBlink: true,
      theme: { background: '#00000000', foreground: css('--ink', '#1c1b19'), cursor: css('--acc', '#3d43b8'), selectionBackground: css('--tint', '#ebe7df') }, allowTransparency: true });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    const doFit = () => { if (host.clientWidth > 40 && host.clientHeight > 30) { try { fit.fit(); if (ptyId !== null) void pty.resize(ptyId, term.cols, term.rows); } catch { /* oculto */ } } };
    const ro = new ResizeObserver(doFit); ro.observe(host);
    requestAnimationFrame(doFit);
    if (appState.activeProject) {
      try {
        const ch = new Channel<PtyEvent>();
        ch.onmessage = (ev) => { if (ev.kind === 'data') term.write(ev.data); };
        const opened = await pty.open(appState.activeProject, null, Math.max(20, term.cols), Math.max(5, term.rows), ch);
        if (disposed) void pty.close(opened); else ptyId = opened;
      } catch (e) { term.writeln(`No se pudo abrir la terminal: ${String(e)}`); }
    } else term.writeln('Elige un proyecto para abrir su terminal.');
    const sub = term.onData((d) => { if (ptyId !== null) void pty.write(ptyId, d); });
    cleanup = () => { ro.disconnect(); sub.dispose(); if (ptyId !== null) void pty.close(ptyId); term.dispose(); };
  })();
  return { host, dispose: () => { disposed = true; cleanup(); } };
}

export function installTerminals() {
  (window as any).__filTerm = {
    host(id: string) { let t = live.get(id); if (!t) { t = create(); live.set(id, t); } return t.host; },
    retain(ids: string[]) { for (const [id, t] of live) if (!ids.includes(id)) { t.dispose(); live.delete(id); } },
  };
}
