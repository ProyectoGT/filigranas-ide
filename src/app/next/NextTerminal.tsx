// Terminal inferior plegable Filigranas Next (.term-dock):
// xterm.js + PTY real en ImperativeHost sin reinicializaciones.
import '@xterm/xterm/css/xterm.css';
import { Show, createEffect, type Component } from 'solid-js';
import { Channel } from '@tauri-apps/api/core';
import { pty, type PtyEvent } from '../../ipc';
import { ImperativeHost } from '../../ui/components/StreamTurnList';
import { appState } from '../store';
import { NextIcon } from './NextIcons';

export interface NextTerminalProps {
  open: boolean;
  onClose: () => void;
}

export const NextTerminal: Component<NextTerminalProps> = (props) => {
  let attachPtyIfReady: (() => void) | null = null;

  createEffect(() => {
    if (props.open && appState.nativeRuntime && appState.activeProject) {
      attachPtyIfReady?.();
    }
  });

  const mountTerminal = (el: HTMLDivElement) => {
    let disposed = false;
    let disposeTerm: (() => void) | null = null;
    void (async () => {
      try {
        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit'),
        ]);
        if (disposed) return;
        const term = new Terminal({
          fontFamily: 'Geist Mono, ui-monospace, Menlo, monospace',
          fontSize: 12.5,
          cursorBlink: !appState.calma,
          theme: { background: '#121211', foreground: '#ebe8e1', cursor: '#a6abff' },
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(el);
        let ptyId: number | null = null;
        let opening = false;

        const openPty = async () => {
          if (disposed || ptyId !== null || opening || !appState.nativeRuntime || !appState.activeProject) return;
          opening = true;
          try {
            const channel = new Channel<PtyEvent>();
            channel.onmessage = (ev) => {
              if (ev.kind === 'data') term.write(ev.data);
            };
            const opened = await pty.open(
              appState.activeProject,
              null,
              Math.max(20, term.cols),
              Math.max(5, term.rows),
              channel,
            );
            if (disposed) void pty.close(opened);
            else ptyId = opened;
          } catch {
            ptyId = null;
          } finally {
            opening = false;
          }
        };
        attachPtyIfReady = () => {
          void openPty();
        };

        const safeFit = () => {
          if (el.clientWidth > 40 && el.clientHeight > 40) {
            try {
              fit.fit();
              if (ptyId !== null) void pty.resize(ptyId, term.cols, term.rows);
            } catch {
              /* oculto */
            }
          }
        };
        const ro = new ResizeObserver(safeFit);
        ro.observe(el);
        safeFit();
        await openPty();

        if (ptyId === null) {
          term.writeln('Filigranas Terminal · xterm.js');
          term.writeln(`Proyecto: ${appState.activeProject ?? 'sin seleccionar'}`);
          term.write('$ ');
        }

        const onData = term.onData((data) => {
          if (ptyId !== null) void pty.write(ptyId, data);
          else if (data === '\r') term.write('\r\n$ ');
          else if (data === '\x7f') term.write('\b \b');
          else term.write(data);
        });

        disposeTerm = () => {
          attachPtyIfReady = null;
          ro.disconnect();
          onData.dispose();
          if (ptyId !== null) void pty.close(ptyId);
          term.dispose();
        };
      } catch {
        el.textContent = 'Terminal lista (modo sin PTY).';
      }
    })();

    return () => {
      disposed = true;
      disposeTerm?.();
    };
  };

  return (
    <Show when={props.open}>
      <section class="term-dock" aria-label="Terminal inferior">
        <div class="term-head">
          <NextIcon name="terminal" size={14} />
          <span class="mono">{appState.activeProject?.split('/').pop() ?? 'terminal'}</span>
          <span class="grow" />
          <button
            type="button"
            class="ghost"
            aria-label="Cerrar terminal"
            onClick={() => props.onClose()}
          >
            <NextIcon name="close" size={14} />
          </button>
        </div>
        <ImperativeHost id="filigranas-next-xterm" class="term-host" onAttach={mountTerminal} />
      </section>
    </Show>
  );
};
