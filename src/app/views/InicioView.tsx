// Vista Inicio · Contraluz VI (Cuaderno de Trama · 3 superficies originales + Telar interactivo SVG).
import { For, Show, createMemo, type Component } from 'solid-js';
import { JevPulsoPanel } from '../../ui/components/JevPulsoPanel';
import { projectDecisionsToPulso } from '../../ui/jevContracts';
import { appActions, appState } from '../store';
import { diaDelAno, fechaLarga, hace, hhmm } from '../domain/formatters';

const AGENT_INITIAL = (engine?: string | null) => {
  const e = (engine ?? 'c').toLowerCase();
  if (e.includes('codex')) return 'x';
  if (e.includes('gemini')) return 'g';
  if (e.includes('open')) return 'o';
  return 'c';
};

export const InicioView: Component = () => {
  const todayStr = () => fechaLarga().toUpperCase();
  const dayNum = () => diaDelAno();
  const clockStr = () => hhmm();

  const primaryRecent = createMemo(() => appState.recentSessions[0] ?? null);
  const activeCount = createMemo(
    () =>
      Object.values(appState.streamingBySession).filter(Boolean).length ||
      appState.recentSessions.filter((r) => r.running).length,
  );

  const pendingPerms = createMemo(() => Object.values(appState.permissionsBySession).flat());
  const totalWaiting = createMemo(() => pendingPerms().length + appState.brainInferences.length);

  // Hilos del Telar interactivo SVG (cada sesión reciente/abierta traza un hilo clicable)
  const loomThreads = createMemo(() => {
    const list = appState.recentSessions.slice(0, 6);
    const count = Math.max(list.length, 4);
    return Array.from({ length: count }, (_, i) => {
      const rec = list[i] ?? null;
      const y = 26 + i * ((148 - 26) / Math.max(1, count - 1));
      const amp = 7 + (i % 3) * 4;
      const d = `M 8 ${y} C 85 ${y - amp}, 165 ${y + amp}, 240 ${y - amp * 0.5} S 345 ${y + amp * 0.7}, 392 ${y}`;
      const isLive = Boolean(rec?.running || (rec?.sessionId != null && appState.streamingBySession[String(rec.sessionId)]));
      const isPaused = Boolean(rec?.paused || rec?.closed);
      const hasKnot = Boolean(
        rec?.sessionId != null && (appState.permissionsBySession[String(rec.sessionId)]?.length ?? 0) > 0,
      );
      return {
        key: rec ? `${rec.project}-${rec.sessionId ?? i}` : `idle-${i}`,
        rec,
        d,
        knotX: 140 + (i * 53) % 190,
        knotY: y,
        isLive,
        isPaused,
        hasKnot: hasKnot || (i === 0 && totalWaiting() > 0),
      };
    });
  });

  const openRecent = (rec: NonNullable<ReturnType<typeof primaryRecent>>) => {
    void appActions.selectProject(rec.project).then(() => {
      if (rec.sessionId != null) {
        appActions.openSessionInWorkbench(String(rec.sessionId));
      } else {
        appActions.setDestination('workbench');
      }
    });
  };

  return (
    <section class="home4" aria-label="Inicio · Cuaderno de Trama">
      {/* ═══ Superficie 1 · Cabecera editorial Cuaderno de Trama ═══ */}
      <header>
        <div class="mh-top">
          <span>CUADERNO DE TRAMA · Nº {dayNum()}</span>
          <span>{todayStr()}</span>
          <span>
            {clockStr()} · {activeCount()} {activeCount() === 1 ? 'LANZADERA EN MARCHA' : 'LANZADERAS EN MARCHA'}
          </span>
        </div>

        <div class="mh-title-wrap">
          <svg class="mh-thread back" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true">
            <path class="mt" d="M 0 68 C 220 52, 410 82, 620 58 S 860 72, 1000 62" />
          </svg>
          <h1 class="mh-title">filigranas</h1>
          <svg class="mh-thread front" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true">
            <path class="mt" d="M 0 68 C 220 52, 410 82, 620 58 S 860 72, 1000 62" />
            <circle class="mt-k" cx="514" cy="64" r="3.5" />
          </svg>
        </div>

        <div class="mh-sub">
          <span>Trabajo continuo</span>
          <i aria-hidden="true" />
          <span>
            {totalWaiting() > 0
              ? `${totalWaiting()} ${totalWaiting() === 1 ? 'decisión te espera' : 'decisiones te esperan'}`
              : `${appState.projects.filter((p) => !p.archived).length} proyectos en el taller`}
          </span>
        </div>
      </header>

      {/* ═══ Superficie 2 · Tríptico central (Continúa · Lámina I El Telar · Te esperan) ═══ */}
      <div class="h4-grid">
        {/* Columna izquierda: Continúa donde lo dejaste + Mientras no mirabas */}
        <article class="h4-lead">
          <div class="h4-kicker">
            <span class={`led ${activeCount() > 0 ? 'run' : 'ok'}`} />
            <span>CONTINÚA DONDE LO DEJASTE</span>
            <Show when={primaryRecent()}>
              {(r) => <span>· {hace(r().lastActiveMs)}</span>}
            </Show>
          </div>

          <Show
            when={primaryRecent()}
            fallback={
              <>
                <h2 class="h4-lead-title">Tu mesa de taller está lista</h2>
                <p class="h4-quote">
                  «Abre una conversación en el Workbench o elige un proyecto para retomar el hilo donde lo dejaste.»
                </p>
                <div class="h4-cta-row">
                  <button
                    type="button"
                    class="key big primary"
                    onClick={() => void appActions.createSession('claude')}
                  >
                    <span>Nueva conversación</span>
                    <span aria-hidden="true">→</span>
                  </button>
                </div>
              </>
            }
          >
            {(rec) => (
              <>
                <h2 class="h4-lead-title">{rec().name || 'Sesión reciente'}</h2>
                <p class="h4-quote">
                  «{rec().task || (rec().lastOutcome && rec().lastOutcome!.length > 18 ? rec().lastOutcome : `Conversación en ${rec().project.split('/').pop()} lista para continuar con su contexto, terminales y herramientas.`)}»
                </p>
                <div class="h4-meta">
                  <span class="medal">
                    <span class="m-face"><i>{AGENT_INITIAL(rec().engine)}</i></span>
                    <Show when={rec().running}>
                      <span class="m-orbit" />
                    </Show>
                  </span>
                  <span>{rec().engine}</span>
                  <span>·</span>
                  <span>{rec().project.split('/').pop()}</span>
                  <Show when={rec().branch}>
                    <span>· {rec().branch}</span>
                  </Show>
                </div>
                <div class="h4-cta-row">
                  <button type="button" class="key big" onClick={() => openRecent(rec())}>
                    <span>Continuar</span>
                    <span aria-hidden="true">→</span>
                  </button>
                  <span class="h4-cta-note">
                    La conversación, sus terminales y herramientas vuelven tal como estaban.
                  </span>
                </div>
              </>
            )}
          </Show>

          <div class="h4-while">
            <div class="h4-kicker">MIENTRAS NO MIRABAS</div>
            <Show
              when={appState.homeActivity.length > 0}
              fallback={<p class="muted">Sin novedades recientes mientras estabas fuera.</p>}
            >
              <For each={appState.homeActivity.slice(0, 4)}>
                {(item) => (
                  <div class="h4-while-row">
                    <time>{hhmm(new Date(item.timestampMs))}</time>
                    <span>{item.title}</span>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </article>

        {/* Columna central: Lámina I · El Telar interactivo */}
        <figure class="h4-loom" style={{ margin: 0 }}>
          <div class="loom-frame">
            <svg class="telar" viewBox="0 0 400 176" role="img" aria-label="El telar de sesiones activas">
              {/* Urdimbre vertical de taller */}
              <For each={[28, 68, 108, 148, 188, 228, 268, 308, 348, 384]}>
                {(x) => <line class="telar-grid" x1={x} y1="8" x2={x} y2="168" />}
              </For>
              <For each={[26, 62, 98, 134, 166]}>
                {(y) => <line class="telar-grid" x1="8" y1={y} x2="392" y2={y} />}
              </For>

              {/* Hilos de sesiones clicables */}
              <For each={loomThreads()}>
                {(th) => (
                  <g
                    onClick={() => {
                      if (th.rec) openRecent(th.rec);
                      else appActions.setDestination('workbench');
                    }}
                  >
                    <path
                      class={`telar-thread ${th.isLive ? 'live' : th.isPaused ? 'paused' : ''}`}
                      d={th.d}
                    >
                      <title>{th.rec ? `${th.rec.name} (${th.rec.engine})` : 'Hilo disponible'}</title>
                    </path>
                    <Show when={th.hasKnot}>
                      <circle class="telar-knot" cx={th.knotX} cy={th.knotY} r="5.5" />
                      <circle class="telar-knot-core" cx={th.knotX} cy={th.knotY} r="2" />
                    </Show>
                  </g>
                )}
              </For>
            </svg>
            <div class="loom-foot">
              <span>fig. 1 — telar de {appState.activeProject?.split('/').pop() ?? 'filigranas'}</span>
              <span>
                {loomThreads().length} pasadas · {totalWaiting()} {totalWaiting() === 1 ? 'nudo' : 'nudos'}
              </span>
            </div>
          </div>
          <figcaption class="loom-caption">
            Lámina I. El telar de hoy. Cada hilo es una sesión; los nudos, lo que espera tu decisión.
          </figcaption>
        </figure>

        {/* Columna derecha: Te esperan */}
        <aside class="h4-wait" aria-label="Te esperan">
          <div class="card-head">
            <span class="h4-kicker">TE ESPERAN</span>
            <span class="mono muted">{totalWaiting()}</span>
          </div>

          <Show
            when={totalWaiting() > 0}
            fallback={
              <p class="muted">
                Todo despejado en el telar. No hay permisos ni inferencias esperando tu decisión.
              </p>
            }
          >
            <div>
              <For each={pendingPerms()}>
                {(perm) => (
                  <button
                    type="button"
                    class="h4-wait-item"
                    onClick={() => appActions.openSessionInWorkbench(perm.sessionId)}
                  >
                    <span class="led dec" style={{ 'margin-top': '5px' }} />
                    <span>
                      <span class="h4-wait-title">Permiso: {perm.toolName}</span>
                      <span class="h4-wait-sub">Sesión #{perm.sessionId} · {perm.receivedAt}</span>
                    </span>
                    <span class="muted">›</span>
                  </button>
                )}
              </For>
              <For each={appState.brainInferences.slice(0, 4)}>
                {(inf) => (
                  <button
                    type="button"
                    class="h4-wait-item"
                    onClick={() => appActions.setDestination('brain')}
                  >
                    <span class="led new" style={{ 'margin-top': '5px' }} />
                    <span>
                      <span class="h4-wait-title">{inf.draft.title}</span>
                      <span class="h4-wait-sub">Inferencia Brain esperando aprobación</span>
                    </span>
                    <span class="muted">›</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </aside>
      </div>

      {/* ═══ Superficie 3 · Banda inferior (En el telar · Proyectos · Artefactos & Pulso) ═══ */}
      <div class="h4-cols">
        <section class="h4-col" aria-label="En el telar">
          <div class="h4-kicker">EN EL TELAR</div>
          <Show
            when={appState.recentSessions.length > 0}
            fallback={<p class="muted">Sin hilos activos todavía.</p>}
          >
            <For each={appState.recentSessions.slice(0, 4)}>
              {(rec) => (
                <button type="button" class="h4-list-row" onClick={() => openRecent(rec)}>
                  <span class="medal">
                    <span class="m-face"><i>{AGENT_INITIAL(rec.engine)}</i></span>
                    <Show when={rec.running}><span class="m-orbit" /></Show>
                  </span>
                  <span class="attn-text">
                    <strong>{rec.name || `Sesión #${rec.sessionId}`}</strong>
                    <span class="muted">{rec.project.split('/').pop()} · {rec.engine}</span>
                  </span>
                  <span class="mono muted">{hace(rec.lastActiveMs)}</span>
                </button>
              )}
            </For>
          </Show>
        </section>

        <section class="h4-col" aria-label="Proyectos">
          <div class="h4-kicker">PROYECTOS ({appState.projects.filter((p) => !p.archived).length})</div>
          <For each={appState.projects.filter((p) => !p.archived).slice(0, 5)}>
            {(proj) => {
              const summary = () => appState.homeSummaries.find((s) => s.path === proj.path);
              return (
                <button
                  type="button"
                  class="h4-list-row"
                  onClick={() => {
                    void appActions.selectProject(proj.path).then(() => {
                      appActions.setDestination('workbench');
                    });
                  }}
                >
                  <span class="attn-text">
                    <strong>{proj.name}</strong>
                    <span class="muted mono">{summary()?.branch ?? 'main'}</span>
                  </span>
                  <span class="mono muted">
                    {summary()?.sessions?.length ?? 0} hilos · {summary()?.tasks?.length ?? 0} tareas
                  </span>
                </button>
              );
            }}
          </For>
        </section>

        <section class="h4-col" aria-label="Pulso y Artefactos">
          <div class="card-head">
            <span class="h4-kicker">PULSO · SOLO LECTURA H2</span>
            <button type="button" class="link-btn" onClick={() => appActions.setDestination('actividad')}>
              Ver Flow →
            </button>
          </div>
          <JevPulsoPanel
            encargos={[]}
            pulso={projectDecisionsToPulso(appState.jevDecisions, 5)}
          />
        </section>
      </div>

      <div class="h4-colophon" aria-hidden="true">
        <i />
        <span>Contraluz VI · SolidJS · Taller de ingeniería</span>
        <i />
      </div>
    </section>
  );
};
