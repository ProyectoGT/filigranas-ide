// Consola inferior oficial Contraluz VI (evolucion3.js §8–§9):
// 3 zonas grabadas (EQUIPO · PROYECTO · OBJETIVO), Cinta 28px (Focus / preferencia),
// cajones flotantes (.cn-drawer), Pulso (.dz-pulso ⌘.), vúmetros, mandos rotatorios SVG,
// y Terminal xterm.js + PTY real en ImperativeHost sin reinicializaciones.
import '@xterm/xterm/css/xterm.css';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type Component } from 'solid-js';
import { Channel } from '@tauri-apps/api/core';
import { pty, type PtyEvent } from '../../ipc';
import type { ConsoleTabId } from '../../ui/store';
import { ImperativeHost } from '../../ui/components/StreamTurnList';
import { ConsoleEquipoZone } from '../../ui/components/ConsoleEquipoZone';
import { buildConsoleEquipoZone } from '../../ui/jevContracts';
import { appActions, appState, type ObjectivePolicy } from '../store';
import { controlActions, globallyPaused, pendingAttention } from '../control/controlStore';
import { Icon, ProviderLogo } from './Icons';

const POL_SPEC: Record<
  keyof ObjectivePolicy,
  { label: string; values: { short: string; desc: string }[] }
> = {
  autonomia: {
    label: 'Autonomía',
    values: [
      { short: 'Supervisada', desc: 'Nada empieza sin tu visto bueno.' },
      { short: 'Delegada', desc: 'Relanza lo reversible en su worktree; permisos nuevos y publicación te esperan.' },
      { short: 'Amplia', desc: 'Encadena el plan aprobado; nunca publica ni amplía permisos.' },
    ],
  },
  rigor: {
    label: 'Rigor',
    values: [
      { short: 'Ligero', desc: 'Intención, diff, comprobación pertinente y salida explícita.' },
      { short: 'Estándar', desc: 'Criterios, plan breve, tests y revisión según riesgo.' },
      { short: 'Crítico', desc: 'Riesgos, ADR, pruebas negativas y revisión independiente antes de aceptar.' },
    ],
  },
  capacidad: {
    label: 'Capacidad',
    values: [1, 2, 3, 4, 5, 6].map((n) => ({
      short: `${n} ${n === 1 ? 'agente' : 'agentes'}`,
      desc: `Hasta ${n} ${n === 1 ? 'trabajo' : 'trabajos'} del objetivo a la vez.`,
    })),
  },
  presupuesto: {
    label: 'Presupuesto',
    values: [5, 20, 60].map((n) => ({
      short: `${n} €`,
      desc: `Tope del objetivo: ${n} €. Lo que no cabe espera y te avisa.`,
    })),
  },
};

const RotaryKnob: Component<{
  policyKey: keyof ObjectivePolicy;
  value: number;
  size: 'ro' | 'lg';
  onFocusKey?: (k: keyof ObjectivePolicy) => void;
  onChange?: (val: number) => void;
}> = (props) => {
  const spec = () => POL_SPEC[props.policyKey];
  const count = () => spec().values.length;
  const angle = () => -135 + (props.value * 270) / Math.max(1, count() - 1);

  const step = (delta: number) => {
    props.onFocusKey?.(props.policyKey);
    props.onChange?.((props.value + delta + count()) % count());
  };

  return (
    <div
      class={`e3-knob ${props.size}`}
      role={props.size === 'ro' ? undefined : 'slider'}
      tabIndex={props.size === 'ro' ? undefined : 0}
      aria-label={props.size === 'ro' ? undefined : spec().label}
      aria-valuemin={0}
      aria-valuemax={count() - 1}
      aria-valuenow={props.value}
      aria-valuetext={spec().values[props.value]?.short}
      onClick={() => props.size !== 'ro' && step(1)}
      onFocus={() => props.onFocusKey?.(props.policyKey)}
      onKeyDown={(e) => {
        if (props.size === 'ro') return;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          props.onFocusKey?.(props.policyKey);
          props.onChange?.(Math.min(count() - 1, props.value + 1));
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          props.onFocusKey?.(props.policyKey);
          props.onChange?.(Math.max(0, props.value - 1));
        }
      }}
    >
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <g class="kt">
          <For each={spec().values}>
            {(_, idx) => {
              const t = ((-135 + (idx() * 270) / Math.max(1, count() - 1)) * Math.PI) / 180;
              return (
                <line
                  x1={30 + 23 * Math.sin(t)}
                  y1={30 - 23 * Math.cos(t)}
                  x2={30 + 27 * Math.sin(t)}
                  y2={30 - 27 * Math.cos(t)}
                  class={idx() === props.value ? 'on' : ''}
                />
              );
            }}
          </For>
        </g>
        <circle class="ks" cx="30" cy="30" r="19" />
        <circle class="kc" cx="30" cy="30" r="14.5" />
        <line
          class="kp"
          x1="30"
          y1="30"
          x2="30"
          y2="17.5"
          style={{ transform: `rotate(${angle()}deg)` }}
        />
      </svg>
      <Show when={props.size !== 'ro'}>
        <span class="kl">{spec().label}</span>
        <span class="kv">{spec().values[props.value]?.short}</span>
      </Show>
    </div>
  );
};

export const BottomConsole: Component = () => {
  const [focusedKnob, setFocusedKnob] = createSignal<keyof ObjectivePolicy>('autonomia');
  let termMountedCount = 0;
  let attachPtyIfReady: (() => void) | null = null;

  createEffect(() => {
    if (appState.nativeRuntime && appState.activeProject) {
      attachPtyIfReady?.();
    }
  });

  const runningSessions = createMemo(() =>
    Object.values(appState.sessions).filter((s) => appState.streamingBySession[String(s.id)]),
  );

  const runningCount = createMemo(() => runningSessions().length);

  const pendingPermissions = createMemo(() =>
    Object.entries(appState.permissionsBySession).flatMap(([sid, list]) =>
      list.map((perm) => ({ sid, perm })),
    ),
  );

  const waiting = () => pendingPermissions().length + pendingAttention().length;

  const problems = createMemo(() => {
    const out: { severity: 'warn' | 'error'; source: string; message: string }[] = [];
    for (const p of appState.providersHealth) {
      if (p.connected === false) {
        out.push({ severity: 'warn', source: `Proveedor ${p.id}`, message: p.message || 'Desconectado' });
      }
    }
    for (const item of pendingPermissions()) {
      out.push({
        severity: 'warn',
        source: `Sesión #${item.sid}`,
        message: `Permiso pendiente para ${item.perm.toolName}`,
      });
    }
    return out;
  });

  const activeProjectName = createMemo(
    () => appState.projects.find((p) => p.path === appState.activeProject)?.name ?? 'Sin proyecto',
  );

  const projectSessions = createMemo(() => Object.values(appState.sessions));

  const isCinta = createMemo(
    () => appState.consoleMode === 'cinta' || (appState.focusMode && appState.destination === 'workbench'),
  );

  const objStatus = createMemo(() => {
    if (appState.halt) return { label: 'PAUSA', led: 'warn', detail: 'Nuevos efectos detenidos' };
    if (runningCount() > 0) return { label: 'EJECUCIÓN', led: 'run', detail: `${runningCount()} agente(s) activos` };
    if (pendingPermissions().length > 0) {
      return { label: 'AUTORIZACIÓN', led: 'dec', detail: `${pendingPermissions().length} permiso(s)` };
    }
    return { label: 'REPOSO', led: 'idle', detail: 'Trabajo libre · sin política propia' };
  });

  const providerGauge = (id: 'claude' | 'codex' | 'antigravity') => {
    const h = appState.providersHealth.find((p) => p.id.toLowerCase().includes(id));
    const connected = h?.connected ?? null;
    return { id, connected, label: h?.id || id };
  };

  const mountTerminal = (el: HTMLDivElement) => {
    termMountedCount += 1;
    el.dataset.xtermInitCount = String(termMountedCount);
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
          theme: { background: '#111113', foreground: '#EDEDED', cursor: '#E5E2DD' },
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
            if (disposed) void pty.close(opened);
            else ptyId = opened;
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
              if (ptyId !== null) void pty.resize(ptyId, term.cols, term.rows);
            } catch { /* oculto */ }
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

  const equipoZone = createMemo(() =>
    buildConsoleEquipoZone(appState.jevDecisions, appState.contextManifests),
  );

  // Cerrar cajón / Pulso al hacer clic fuera
  const onDocPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('.e3-con, .cn-drawer')) return;
    if (appState.consoleDrawer) appActions.closeConsoleDrawer();
    if (appState.pulsoOpen) appActions.setPulsoOpen(false);
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', onDocPointerDown);
    onCleanup(() => document.removeEventListener('pointerdown', onDocPointerDown));
  }

  const openTerminalTab = (tab: ConsoleTabId) => {
    appActions.setConsole(true, tab);
    if (appState.consoleDrawer !== 'terminal') appActions.toggleConsoleDrawer('terminal');
  };

  return (
    <footer
      class={`e3-con ${isCinta() ? 'cinta' : ''} ${runningCount() > 0 ? 'busy' : ''} ${appState.halt ? 'halted' : ''}`}
      id="e3-console"
      role="region"
      aria-label="Consola inferior"
    >
      {/* Cajón flotante: EQUIPO */}
      <Show when={appState.consoleDrawer === 'equipo'}>
        <div class="cn-drawer dz-equipo" role="dialog" aria-label="Cajón de la consola · Equipo">
          <header>
            <span class="cz-k">EQUIPO · ESTE ORDENADOR</span>
            <span class="dim">Global · vale para todos los proyectos</span>
          </header>
          <div class="dw-grid">
            <section>
              <h6>Runtime</h6>
              <ul class="muted" style={{ margin: 0, padding: '0 0 0 14px', 'font-size': '11.5px', display: 'grid', gap: '4px' }}>
                <li>Entorno: {appState.nativeRuntime ? 'Nativo Tauri' : 'Navegador'}</li>
                <li>Git: {appState.gitStatus?.branch ? `rama ${appState.gitStatus.branch}` : 'listo'}</li>
                <li>Servicios locales: {appState.localServices.length}</li>
                <li>
                  Sandboxes (`sbx`):{' '}
                  {appState.h3Supervision?.sandbox.available
                    ? `disponible (${appState.h3Supervision.sandbox.version ?? 'sbx'})`
                    : 'no disponible · capacidades sandbox bloqueadas sin fallback'}
                </li>
                <li>
                  Autonomía Jev:{' '}
                  <span class="mono">{appState.h3Supervision?.jevAutonomyMode ?? 'observe_only'}</span>
                </li>
              </ul>
            </section>
            <section>
              <h6>Proveedores</h6>
              <div style={{ display: 'grid', gap: '6px' }}>
                <For each={(['claude', 'codex', 'antigravity'] as const)}>
                  {(k) => {
                    const g = () => providerGauge(k);
                    return (
                      <div style={{ display: 'flex', 'align-items': 'center', gap: '7px', 'font-size': '11.5px' }}>
                        <ProviderLogo provider={k} size={13} />
                        <span style={{ flex: 1, 'text-transform': 'capitalize' }}>{k}</span>
                        <span class="mono muted">{g().connected === true ? 'OK' : g().connected === false ? 'OFF' : '—'}</span>
                      </div>
                    );
                  }}
                </For>
              </div>
            </section>
            <section class="span2">
              <h6>En marcha en todos los proyectos · {runningCount()}</h6>
              <Show
                when={runningSessions().length > 0}
                fallback={<p class="muted" style={{ margin: 0, 'font-size': '11.5px' }}>Ningún agente ejecutando ahora mismo.</p>}
              >
                <For each={runningSessions()}>
                  {(s) => (
                    <button
                      type="button"
                      class="btn-link"
                      onClick={() => {
                        appActions.openSessionInWorkbench(String(s.id));
                        appActions.closeConsoleDrawer();
                      }}
                    >
                      {s.title || `Sesión #${s.id}`} · {s.engine}
                    </button>
                  )}
                </For>
              </Show>
            </section>
            <section class="span2">
              <ConsoleEquipoZone zone={equipoZone()} />
            </section>
          </div>
        </div>
      </Show>

      {/* Cajón flotante: PROYECTO */}
      <Show when={appState.consoleDrawer === 'proyecto'}>
        <div class="cn-drawer dz-proyecto" role="dialog" aria-label="Cajón de la consola · Proyecto">
          <header>
            <span class="cz-k">PROYECTO · {activeProjectName().toUpperCase()}</span>
            <span class="dim">{appState.gitStatus?.branch ?? 'local'}</span>
          </header>
          <div class="dw-grid">
            <section>
              <h6>Sesiones ({projectSessions().length})</h6>
              <Show
                when={projectSessions().length > 0}
                fallback={<p class="muted" style={{ margin: 0, 'font-size': '11.5px' }}>Sin sesiones abiertas.</p>}
              >
                <div style={{ display: 'grid', gap: '3px' }}>
                  <For each={projectSessions().slice(0, 6)}>
                    {(s) => (
                      <button
                        type="button"
                        class="e3s-row"
                        onClick={() => {
                          appActions.openSessionInWorkbench(String(s.id));
                          appActions.closeConsoleDrawer();
                        }}
                      >
                        <ProviderLogo provider={s.engine} size={13} />
                        <span class="lbl">{s.title || `Sesión #${s.id}`}</span>
                        <span class="mono muted" style={{ 'font-size': '10px' }}>
                          {appState.streamingBySession[String(s.id)] ? 'en marcha' : 'listo'}
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </section>
            <section>
              <h6>Automatizaciones</h6>
              <button
                type="button"
                class="btn sm"
                onClick={() => controlActions.togglePause(appState.activeProject)}
              >
                {globallyPaused() ? 'Reanudar automatizaciones' : 'Pausar automatizaciones'}
              </button>
              <p class="muted" style={{ 'margin-top': '8px', 'font-size': '11px' }}>
                {appState.halt
                  ? 'En pausa porque Detener está activo.'
                  : globallyPaused()
                    ? 'Pausa global activa en todos los proyectos.'
                    : 'Revisiones programadas y sincronización activas.'}
              </p>
            </section>
          </div>
        </div>
      </Show>

      {/* Cajón flotante: OBJETIVO */}
      <Show when={appState.consoleDrawer === 'objetivo'}>
        <div class="cn-drawer dz-objetivo" role="dialog" aria-label="Cajón de la consola · Objetivo">
          <header>
            <span class="cz-k">OBJETIVO · POLÍTICA DE EJECUCIÓN</span>
            <span class="dim">{activeProjectName()}</span>
          </header>
          <div class="dw-grid">
            <section class="span2">
              <div class="cp-kr">
                <For each={(['autonomia', 'rigor', 'capacidad', 'presupuesto'] as const)}>
                  {(k) => (
                    <RotaryKnob
                      policyKey={k}
                      value={appState.objectivePolicy[k]}
                      size="lg"
                      onFocusKey={setFocusedKnob}
                      onChange={(v) => appActions.setObjectivePolicy(k, v)}
                    />
                  )}
                </For>
              </div>
              <p class="cp-read mono" aria-live="polite">
                <strong>
                  {POL_SPEC[focusedKnob()].label.toUpperCase()} ·{' '}
                  {POL_SPEC[focusedKnob()].values[appState.objectivePolicy[focusedKnob()]]?.short.toUpperCase()}
                </strong>{' '}
                {POL_SPEC[focusedKnob()].values[appState.objectivePolicy[focusedKnob()]]?.desc}
              </p>
            </section>
            <Show when={appState.h3Supervision}>
              {(sup) => (
                <section class="span2">
                  <h6>Presupuesto y trazabilidad H3</h6>
                  <p class="muted mono" style={{ margin: '0 0 6px', 'font-size': '11px' }}>
                    Gastado: {(sup().budget.spentCents / 100).toFixed(2)} €
                    {sup().budget.maxBudgetCents != null
                      ? ` / Tope ${(sup().budget.maxBudgetCents! / 100).toFixed(2)} €`
                      : ' · sin tope fijo'}
                    {' · '}Caché: {sup().budget.tokensCached} tok
                    {sup().budget.interventionRequired ? ' · AVISO +25%' : ''}
                    {sup().budget.budgetExceeded ? ' · PRESUPUESTO AGOTADO' : ''}
                  </p>
                  <Show when={sup().recentEvents.length > 0}>
                    <div style={{ display: 'grid', gap: '3px', 'font-size': '11px' }}>
                      <For each={sup().recentEvents.slice(0, 4)}>
                        {(ev) => (
                          <div style={{ display: 'flex', gap: '8px', 'align-items': 'baseline' }}>
                            <span class="mono" style={{ opacity: 0.7 }}>{ev.stage.toUpperCase()}</span>
                            <span style={{ flex: 1 }}>{ev.detail}</span>
                            <span class="mono muted">{ev.status}</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </section>
              )}
            </Show>
            <section class="span2" style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
              <button
                type="button"
                class="btn-link"
                onClick={() => {
                  appActions.setDestination('workbench');
                  appActions.setCorredera('spec');
                  appActions.closeConsoleDrawer();
                }}
              >
                Abrir la especificación y el gate
              </button>
              <button
                type="button"
                class="btn-link"
                onClick={() => {
                  appActions.setDestination('workbench');
                  appActions.setCorredera('team');
                  appActions.closeConsoleDrawer();
                }}
              >
                Abrir Telar del equipo
              </button>
            </section>
          </div>
        </div>
      </Show>

      {/* Cajón flotante: TERMINAL / SERVICIOS / PROBLEMAS (ImperativeHost persistente) */}
      <div
        class="cn-drawer dz-terminal"
        style={{
          display: appState.consoleDrawer === 'terminal' || appState.consoleOpen ? 'block' : 'none',
          height: `${appState.consoleHeightPx}px`,
        }}
        role="dialog"
        aria-label="Terminal, Servicios y Problemas"
      >
        <div class="console-bar" style={{ padding: '0 10px', 'border-bottom': '1px solid var(--hair)' }}>
          <div class="console-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              class={`con-tab ${appState.consoleTab === 'terminal' ? 'on' : ''}`}
              onClick={() => appActions.setConsole(true, 'terminal')}
            >
              Terminal
            </button>
            <button
              type="button"
              role="tab"
              class={`con-tab ${appState.consoleTab === 'servicios' ? 'on' : ''}`}
              onClick={() => appActions.setConsole(true, 'servicios')}
            >
              Servicios ({appState.localServices.length})
            </button>
            <button
              type="button"
              role="tab"
              class={`con-tab ${appState.consoleTab === 'problemas' ? 'on' : ''}`}
              onClick={() => appActions.setConsole(true, 'problemas')}
            >
              Problemas ({problems().length})
            </button>
          </div>
          <button
            type="button"
            class="btn-icon"
            aria-label="Cerrar consola"
            onClick={() => {
              appActions.setConsole(false);
              appActions.closeConsoleDrawer();
            }}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        <div class="console-body" style={{ height: `calc(100% - 36px)` }}>
          <div
            class="console-pane"
            style={{ display: appState.consoleTab === 'terminal' ? 'block' : 'none', height: '100%' }}
          >
            <ImperativeHost id="filigranas-xterm-host" class="xterm-host" onAttach={mountTerminal} />
          </div>
          <Show when={appState.consoleTab === 'servicios'}>
            <div class="console-list" style={{ padding: '10px' }}>
              <Show when={appState.localServices.length > 0} fallback={<p class="muted">Sin servicios locales detectados.</p>}>
                <For each={appState.localServices}>
                  {(svc) => (
                    <div class="console-row">
                      <span class="mono">{svc.port ? `:${svc.port}` : 'local'}</span>
                      <span>{svc.name || svc.command}</span>
                      <span class="muted">{svc.pid ? `PID ${svc.pid}` : 'activo'}</span>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>
          <Show when={appState.consoleTab === 'problemas'}>
            <div class="console-list" style={{ padding: '10px' }}>
              <Show when={problems().length > 0} fallback={<p class="muted">Sin problemas ni permisos pendientes.</p>}>
                <For each={problems()}>
                  {(prob) => (
                    <div class="console-row">
                      <span class={`led ${prob.severity === 'error' ? 'bad' : 'dec'}`} />
                      <strong>{prob.source}</strong>
                      <span>{prob.message}</span>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>
        </div>
      </div>

      {/* Popover flotante: PULSO (⌘.) */}
      <Show when={appState.pulsoOpen}>
        <div class="cn-drawer dz-pulso" role="dialog" aria-label="Pulso · intervención">
          <header>
            <span class="cz-k">PULSO · INTERVENCIÓN</span>
            <span class="mono dim">⌘.</span>
          </header>
          <div class="pz-lcd mono">
            <span>
              {waiting() > 0
                ? `${waiting()} TE ${waiting() === 1 ? 'NECESITA' : 'NECESITAN'}`
                : 'NADA TE ESPERA'}
            </span>
            <span>
              {appState.halt ? 'DETENIDO · ' : ''}
              {runningCount()} EN MARCHA
            </span>
          </div>
          <Show
            when={waiting() > 0}
            fallback={
              <p class="muted" style={{ margin: '6px 0 10px', 'font-size': '12px' }}>
                Nada necesita tu intervención. {globallyPaused() ? 'Las automatizaciones están en pausa.' : 'Los agentes pueden seguir solos.'}
              </p>
            }
          >
            <For each={pendingAttention()}>
              {(action) => (
                <div class="iv">
                  <div style={{ flex: 1 }}>
                    <span class="iv-k">{action.status === 'uncertain' ? 'RECONCILIA' : 'APRUEBA'} · {action.provider.toUpperCase()}</span>
                    <b>{action.effectLabel}</b>
                    <small>{action.targetKey}</small>
                  </div>
                  <button
                    type="button"
                    class="btn-primary sm"
                    onClick={() => {
                      appActions.setPulsoOpen(false);
                      controlActions.open(action.status === 'uncertain' ? 'killswitch' : 'aprobaciones', appState.activeProject);
                    }}
                  >
                    Revisar
                  </button>
                </div>
              )}
            </For>
            <For each={pendingPermissions()}>
              {({ sid, perm }) => (
                <div class="iv">
                  <div style={{ flex: 1 }}>
                    <span class="iv-k">AUTORIZA · SESIÓN #{sid}</span>
                    <b>{perm.toolName}</b>
                    <small>{perm.summary}</small>
                  </div>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button
                      type="button"
                      class="btn-primary sm"
                      onClick={() => void appActions.respondPermission(sid, perm.requestId, true, 'once')}
                    >
                      Permitir
                    </button>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={() => void appActions.respondPermission(sid, perm.requestId, false, 'once')}
                    >
                      Rechazar
                    </button>
                  </div>
                </div>
              )}
            </For>
          </Show>
          <p class="muted" style={{ margin: '8px 0 0', 'font-size': '11px' }}>
            Solo te avisa lo que necesita una persona. El progreso no es una notificación.
          </p>
        </div>
      </Show>

      {/* FILA PRINCIPAL: Modo Cinta (28px) vs Modo Consola 3 zonas (40px) */}
      <Show
        when={!isCinta()}
        fallback={
          <div class="cn-row">
            <span class="cn-tape mono">
              <button
                type="button"
                class={`ct-seg ${appState.consoleDrawer === 'equipo' ? 'on' : ''}`}
                onClick={() => appActions.toggleConsoleDrawer('equipo')}
              >
                LOCAL · {runningCount()} EN MARCHA{appState.halt ? ' · DETENIDO' : ''}
              </button>
              <span aria-hidden="true">▪</span>
              <button
                type="button"
                class={`ct-seg ${appState.consoleDrawer === 'proyecto' ? 'on' : ''}`}
                onClick={() => appActions.toggleConsoleDrawer('proyecto')}
              >
                {activeProjectName().toUpperCase()} · AUTO {globallyPaused() ? 'PAUSA' : 'ACTIVAS'}
              </button>
              <span aria-hidden="true">▪</span>
              <button
                type="button"
                class={`ct-seg ${appState.consoleDrawer === 'objetivo' ? 'on' : ''}`}
                onClick={() => appActions.toggleConsoleDrawer('objetivo')}
              >
                OBJETIVO · {objStatus().label}
              </button>
            </span>
            <span class="grow" />
            <Show when={appState.focusMode && appState.heldToasts.length > 0}>
              <span class="ct-held mono">
                {appState.heldToasts.length} AVISO{appState.heldToasts.length > 1 ? 'S' : ''} EN ESPERA
              </span>
            </Show>
            <button
              type="button"
              class={`cn-attn ${waiting() > 0 ? 'on' : ''}`}
              onClick={() => appActions.togglePulso()}
              title="Pulso · ⌘."
            >
              <span class="lamp" aria-hidden="true" />
              <span>
                {waiting() > 0
                  ? `${waiting()} ${waiting() > 1 ? 'intervenciones' : 'intervención'}`
                  : 'Nada te espera'}
              </span>
            </button>
          </div>
        }
      >
        <div class="cn-row">
          {/* ZONA 1: EQUIPO */}
          <button
            type="button"
            class={`cz cz-equipo ${appState.consoleDrawer === 'equipo' ? 'on' : ''}`}
            onClick={() => appActions.toggleConsoleDrawer('equipo')}
            title="Equipo · abrir cajón global"
          >
            <span class="cz-k">EQUIPO</span>
            <span class={`led ${appState.halt ? 'bad' : runningCount() > 0 ? 'run' : 'ok'}`} aria-hidden="true" />
            <span class="cn-lcd-pill mono">
              <strong>{String(runningCount()).padStart(2, '0')}</strong> EN MARCHA
            </span>
            <span class="cz-q" aria-hidden="true">
              <For each={(['claude', 'codex', 'antigravity'] as const)}>
                {(k) => {
                  const g = () => providerGauge(k);
                  const angle = () => (g().connected ? 20 : -50);
                  return (
                    <span class="mg">
                      <svg viewBox="0 0 30 18">
                        <path d="M4 16 A12 12 0 0 1 26 16" class="mg-a" />
                        <path d="M21.6 6.7 A12 12 0 0 1 26 16" class="mg-r" />
                        <line x1="15" y1="16" x2="15" y2="6" class="mg-n" style={{ transform: `rotate(${angle()}deg)` }} />
                      </svg>
                      <ProviderLogo provider={k} size={12} />
                    </span>
                  );
                }}
              </For>
            </span>
          </button>

          <button
            type="button"
            class={`cz-stop ${appState.halt ? 'on' : ''}`}
            aria-pressed={appState.halt}
            onClick={() => appActions.toggleHalt()}
            title="Detener nuevos efectos de agentes y automatizaciones"
          >
            <Icon name="halt" size={11} />
            <span>{appState.halt ? 'Detenido' : 'Detener'}</span>
          </button>

          <span class="cz-sep" aria-hidden="true" />

          {/* ZONA 2: PROYECTO + HILOS */}
          <button
            type="button"
            class={`cz cz-proyecto ${appState.consoleDrawer === 'proyecto' ? 'on' : ''}`}
            onClick={() => appActions.toggleConsoleDrawer('proyecto')}
            title="Proyecto · abrir cajón del proyecto"
          >
            <span class="cz-k">{activeProjectName().toUpperCase()}</span>
            <span class="act-meter" aria-hidden="true">
              <span class={`act-ch ${runningCount() > 0 ? 'live' : ''}`}>
                <i style={{ '--d': '0.8s', '--h': '0.85' }} />
                <i style={{ '--d': '1.1s', '--h': '0.65' }} />
                <i style={{ '--d': '0.95s', '--h': '0.95' }} />
              </span>
            </span>
            <span class={`cz-auto ${globallyPaused() ? 'off' : ''}`}>AUTO</span>
          </button>

          <button
            type="button"
            class={`cz-hilos ${appState.destination === 'workbench' ? 'on' : ''}`}
            onClick={() => appActions.setDestination('workbench')}
            title="Hilos y sesiones · ⌘2"
          >
            <Icon name="hilos" size={12} />
            <span>HILOS</span>
            <Show when={pendingPermissions().length > 0}>
              <b class="mono">{pendingPermissions().length}</b>
            </Show>
          </button>

          <span class="cz-sep" aria-hidden="true" />

          {/* ZONA 3: OBJETIVO + TERMINAL */}
          <button
            type="button"
            class={`cz cz-objetivo zst-${objStatus().led} ${appState.consoleDrawer === 'objetivo' ? 'on' : ''}`}
            onClick={() => appActions.toggleConsoleDrawer('objetivo')}
            title="Objetivo · política, rigor y presupuesto"
          >
            <span class="cz-k">OBJETIVO</span>
            <span class={`led ${objStatus().led}`} aria-hidden="true" />
            <span class="mono" style={{ 'font-size': '10.5px' }}>{objStatus().detail}</span>
            <RotaryKnob policyKey="autonomia" value={appState.objectivePolicy.autonomia} size="ro" />
            <RotaryKnob policyKey="rigor" value={appState.objectivePolicy.rigor} size="ro" />
          </button>

          <button
            type="button"
            class={`cz-hilos ${appState.consoleOpen || appState.consoleDrawer === 'terminal' ? 'on' : ''}`}
            onClick={() => openTerminalTab('terminal')}
            title="Terminal, Servicios y Problemas · ⌘J"
          >
            <Icon name="terminal" size={12} />
            <span>TERMINAL</span>
          </button>

          <span class="grow" />

          {/* ZONA DERECHA: PULSO (⌘.) */}
          <button
            type="button"
            class={`cn-attn ${waiting() > 0 ? 'on' : ''} ${problems().length > 0 ? 'alert' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={appState.pulsoOpen}
            onClick={() => appActions.togglePulso()}
            title="Pulso · intervención (⌘.)"
          >
            <span class="lamp" aria-hidden="true" />
            <span>
              {waiting() > 0
                ? `${waiting()} ${waiting() > 1 ? 'intervenciones' : 'intervención'}`
                : 'Nada te espera'}
            </span>
          </button>
        </div>
      </Show>
    </footer>
  );
};
