// Consola inferior Contraluz VI (superficie metálica Marshall `.e3-con`).
// Integra Terminal (xterm.js en ImperativeHost sin reinicialización), Servicios, Problemas
// y la zona reservada `EQUIPO` para H3 en modo estricto solo-lectura (`observe_only`).
import '@xterm/xterm/css/xterm.css';
import { For, Show, createEffect, createMemo, onCleanup, type Component } from 'solid-js';
import { Channel } from '@tauri-apps/api/core';
import { pty, type PtyEvent } from '../../ipc';
import type { ConsoleTabId } from '../../ui/store';
import { ImperativeHost } from '../../ui/components/StreamTurnList';
import { ConsoleEquipoZone } from '../../ui/components/ConsoleEquipoZone';
import { buildConsoleEquipoZone } from '../../ui/jevContracts';
import { appActions, appState } from '../store';

export const BottomConsole: Component = () => {
  let termMountedCount = 0;
  let attachPtyIfReady: (() => void) | null = null;

  createEffect(() => {
    if (appState.nativeRuntime && appState.activeProject) {
      attachPtyIfReady?.();
    }
  });

  const problems = createMemo(() => {
    const out: { severity: 'warn' | 'error'; source: string; message: string }[] = [];
    for (const p of appState.providersHealth) {
      if (p.connected === false) {
        out.push({ severity: 'warn', source: `Proveedor ${p.id}`, message: p.message || 'Desconectado' });
      }
    }
    for (const [sid, list] of Object.entries(appState.permissionsBySession)) {
      for (const perm of list) {
        out.push({
          severity: 'warn',
          source: `Sesión #${sid}`,
          message: `Permiso pendiente para ${perm.toolName}`,
        });
      }
    }
    return out;
  });

  const mountTerminal = (el: HTMLDivElement) => {
    termMountedCount += 1;
    el.dataset.xtermInitCount = String(termMountedCount);
    // Montaje lazy de xterm.js para no penalizar el arranque si no se abre la consola;
    // al mantenerse montado en ImperativeHost sobrevive cambios de vista/pestaña con 0 reinicializaciones.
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
          fontFamily: 'var(--mono)',
          fontSize: 12,
          cursorBlink: !appState.calma,
          theme: {
            background: '#111113',
            foreground: '#EDEDED',
            cursor: '#E5E2DD',
          },
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(el);
        let ptyId: number | null = null;
        let openingPty = false;

        const openPty = async () => {
          if (disposed || ptyId !== null || openingPty || !appState.nativeRuntime || !appState.activeProject) return;
          openingPty = true;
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
            if (disposed) {
              void pty.close(opened);
            } else {
              ptyId = opened;
            }
          } catch {
            ptyId = null;
          } finally {
            openingPty = false;
          }
        };
        attachPtyIfReady = () => { void openPty(); };

        const safeFit = () => {
          if (el.clientWidth > 40 && el.clientHeight > 40) {
            try {
              fit.fit();
              if (ptyId !== null) {
                void pty.resize(ptyId, term.cols, term.rows);
              }
            } catch { /* ignorar mientras esté oculto */ }
          }
        };
        const ro = new ResizeObserver(() => safeFit());
        ro.observe(el);
        safeFit();

        await openPty();

        if (ptyId === null) {
          term.writeln('\x1b[1;37mFiligranas Terminal\x1b[0m · Contraluz VI (xterm.js persistente)');
          term.writeln(`Proyecto: ${appState.activeProject ?? 'sin seleccionar'}`);
          term.write('$ ');
        }

        const onData = term.onData((data) => {
          if (ptyId !== null) {
            void pty.write(ptyId, data);
          } else if (data === '\r') {
            term.write('\r\n$ ');
          } else if (data === '\x7f') {
            term.write('\b \b');
          } else {
            term.write(data);
          }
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

  let dragging = false;
  let startY = 0;
  let startH = 240;
  let cleanupDrag: (() => void) | null = null;

  const onResizeStart = (e: PointerEvent) => {
    cleanupDrag?.();
    dragging = true;
    startY = e.clientY;
    startH = appState.consoleHeightPx;
    const onMove = (ev: PointerEvent) => {
      if (!dragging) return;
      appActions.setConsoleHeight(startH + (startY - ev.clientY));
    };
    const onUp = () => {
      dragging = false;
      cleanupDrag?.();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    cleanupDrag = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      cleanupDrag = null;
    };
  };

  onCleanup(() => {
    dragging = false;
    cleanupDrag?.();
  });

  const tabs: { id: ConsoleTabId; label: string; count?: () => number }[] = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'servicios', label: 'Servicios', count: () => appState.localServices.length + appState.dockerContainers.length },
    { id: 'problemas', label: 'Problemas', count: () => problems().length },
    { id: 'equipo', label: 'EQUIPO', count: () => appState.jevDecisions.length },
  ];

  return (
    <footer class={`e3-con ${appState.consoleOpen ? 'open' : 'cinta'}`} aria-label="Consola inferior">
      <Show when={appState.consoleOpen}>
        <div
          class="con-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Redimensionar consola inferior"
          onPointerDown={onResizeStart}
        />
      </Show>

      <div class="cn-row">
        {/* Zona 1 · EQUIPO + LCD en marcha + DETENER */}
        <button
          type="button"
          class={`cz ${appState.consoleOpen && appState.consoleTab === 'equipo' ? 'on' : ''}`}
          onClick={() => appActions.toggleConsole('equipo')}
          title="Zona EQUIPO (Jev solo lectura H2)"
        >
          <span class="cz-k">EQUIPO</span>
          <span
            class={`led ${Object.values(appState.streamingBySession).some(Boolean) ? 'run' : 'ok'}`}
            aria-hidden="true"
          />
        </button>

        <span class="cn-lcd-pill" title="Sesiones activas en marcha">
          <span>
            {String(Object.values(appState.streamingBySession).filter(Boolean).length).padStart(2, '0')} EN MARCHA
          </span>
        </span>

        <button
          type="button"
          class="cz-stop"
          title="Detener sesiones en ejecución"
          onClick={() => {
            for (const [sid, running] of Object.entries(appState.streamingBySession)) {
              if (running) appActions.finishStream(sid);
            }
          }}
        >
          <span>□ DETENER</span>
        </button>

        <span class="cz-sep" aria-hidden="true" />

        {/* Zona 2 · Proyecto, Hilos y cajones Terminal / Servicios / Problemas */}
        <div class="cn-tabs" role="tablist" aria-label="Zonas de la consola">
          <For each={tabs.filter((t) => t.id !== 'equipo')}>
            {(tab) => {
              const active = () => appState.consoleOpen && appState.consoleTab === tab.id;
              return (
                <button
                  type="button"
                  role="tab"
                  class={`cz ${active() ? 'on' : ''}`}
                  aria-selected={active()}
                  onClick={() => appActions.toggleConsole(tab.id)}
                >
                  <span class="cz-k">{tab.label}</span>
                  <Show when={tab.count && tab.count() > 0}>
                    <span class="cz-count mono">{tab.count!()}</span>
                  </Show>
                </button>
              );
            }}
          </For>
        </div>

        <span class="cz-sep" aria-hidden="true" />

        <button
          type="button"
          class="cz"
          onClick={() => appActions.setDestination('workbench')}
          title="Ir a los hilos del proyecto"
        >
          <span class="cz-k">
            {(appState.activeProject?.split('/').pop() ?? 'FILIGRANAS').toUpperCase()} · REPOSO
          </span>
        </button>

        <div class="grow" />

        {/* Zona 3 · Lámpara de atención (Pulso ⌘.) */}
        {(() => {
          const waiting = () =>
            Object.values(appState.permissionsBySession).reduce((n, l) => n + l.length, 0) +
            appState.brainInferences.length;
          return (
            <button
              type="button"
              class={`cn-attn ${waiting() > 0 ? 'on' : ''}`}
              onClick={() => appActions.toggleConsole('equipo')}
              title="Pulso · atención (⌘.)"
            >
              <span class="lamp" aria-hidden="true" />
              <span>
                {waiting() > 0
                  ? `${waiting()} te ${waiting() === 1 ? 'espera' : 'esperan'}`
                  : 'Nada te espera'}
              </span>
            </button>
          );
        })()}
      </div>

      <div
        class="cn-drawer"
        style={{ height: appState.consoleOpen ? `${appState.consoleHeightPx}px` : '0px' }}
        hidden={!appState.consoleOpen}
      >
        {/* Terminal persistente: siempre montada dentro de ImperativeHost para 0 reinicializaciones */}
        <div class="cn-pane" hidden={appState.consoleTab !== 'terminal'}>
          <ImperativeHost id="filigranas-xterm-host" class="xterm-host" onAttach={mountTerminal} />
        </div>

        <div class="cn-pane" hidden={appState.consoleTab !== 'servicios'}>
          <div class="cn-list">
            <Show
              when={appState.localServices.length > 0 || appState.dockerContainers.length > 0}
              fallback={<p class="muted">Sin servicios locales ni contenedores sbx activos.</p>}
            >
              <For each={appState.localServices}>
                {(svc) => (
                  <div class="cn-item">
                    <span class={`led ${svc.state === 'running' ? 'ok' : ''}`} />
                    <strong>{svc.name}</strong>
                    <span class="mono muted">{svc.command}</span>
                    <Show when={svc.port}>
                      <span class="mono">:{svc.port}</span>
                    </Show>
                  </div>
                )}
              </For>
              <For each={appState.dockerContainers}>
                {(c) => (
                  <div class="cn-item">
                    <span class={`led ${c.state === 'running' ? 'ok' : ''}`} />
                    <strong>{c.name}</strong>
                    <span class="mono muted">{c.image}</span>
                    <span class="mono">{c.state}</span>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>

        <div class="cn-pane" hidden={appState.consoleTab !== 'problemas'}>
          <div class="cn-list">
            <Show
              when={problems().length > 0}
              fallback={<p class="muted">Sin incidencias detectadas en proveedores ni permisos.</p>}
            >
              <For each={problems()}>
                {(p) => (
                  <div class="cn-item">
                    <span class={`led ${p.severity === 'error' ? 'bad' : 'dec'}`} />
                    <strong>{p.source}</strong>
                    <span>{p.message}</span>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </div>

        <div class="cn-pane" hidden={appState.consoleTab !== 'equipo'}>
          <ConsoleEquipoZone
            zone={buildConsoleEquipoZone(appState.jevDecisions, appState.contextManifests)}
          />
        </div>
      </div>
    </footer>
  );
};
