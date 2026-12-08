// Vista Inicio VI · Contraluz VI exacto:
// 01 DÓNDE LO DEJASTE (tarjeta LCD oscura + Desde tu última visita + otros proyectos)
// 02 QUÉ NECESITA TU ATENCIÓN (intervenciones urgentes + Pulso ⌘.)
// 03 QUÉ PODEMOS HACER AHORA (intención con modalidad sugerida + proyecto + Empezar + Crear proyecto)
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { appActions, appState } from '../store';
import { controlActions, globallyPaused, pendingAttention } from '../control/controlStore';
import { hace, hhmm } from '../domain/formatters';
import { Icon } from '../components/Icons';

const DIAS6 = ['DOMINGO', 'LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO'];
const MESES6 = [
  'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
  'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE',
];

type ModeProposal = {
  key: 'exploracion' | 'directo' | 'ingenieria';
  label: string;
  reason: string;
};

function suggestMode(text: string): ModeProposal | null {
  const x = text.toLowerCase();
  if (!x.trim()) return null;
  if (/(permis|auth|autentic|migraci|secret|despleg|borrar|datos|esquema|pago)/.test(x)) {
    return {
      key: 'ingenieria',
      label: 'Ingeniería',
      reason: 'Toca autorización, datos o despliegue · perfil Crítico propuesto',
    };
  }
  if (/(investig|explor|prototip|idea|compar|¿|\?|probar si|y si)/.test(x)) {
    return {
      key: 'exploracion',
      label: 'Exploración',
      reason: 'Es una pregunta abierta · los resultados quedan como hipótesis',
    };
  }
  if (/(funcionalidad|replante|refactor|nuevo proyecto|módulo|integraci)/.test(x)) {
    return {
      key: 'ingenieria',
      label: 'Ingeniería',
      reason: 'Cambio relevante · conviene alcance y criterios · perfil Estándar',
    };
  }
  return {
    key: 'directo',
    label: 'Directo',
    reason: 'Cambio acotado · verificación proporcional, sin documentación extra',
  };
}

export const InicioView: Component = () => {
  const [intent, setIntent] = createSignal('');
  let intentRef: HTMLTextAreaElement | undefined;

  const now = new Date();
  const dateHeader = () => {
    const running = Object.values(appState.streamingBySession).filter(Boolean).length;
    return `${DIAS6[now.getDay()]} ${now.getDate()} DE ${MESES6[now.getMonth()]} · ${hhmm(now)} · LOCAL · ${running} EN MARCHA`;
  };

  const activeProjects = createMemo(() => appState.projects.filter((p) => !p.archived));
  const currentProject = createMemo(
    () => activeProjects().find((p) => p.path === appState.activeProject) ?? activeProjects()[0] ?? null,
  );

  const primaryRecent = createMemo(() => appState.recentSessions[0] ?? null);
  const otherRecents = createMemo(() => appState.recentSessions.slice(1, 4));
  const pendingPerms = createMemo(() => Object.values(appState.permissionsBySession).flat());
  const totalAttention = createMemo(() => pendingPerms().length + pendingAttention().length + appState.brainInferences.length);
  const proposedMode = createMemo(() => suggestMode(intent()));

  const openSession = (projectPath: string, sessionId: number | null) => {
    void appActions.selectProject(projectPath).then(() => {
      if (sessionId != null) {
        appActions.openSessionInWorkbench(String(sessionId));
      } else {
        appActions.setDestination('workbench');
      }
    });
  };

  const handleStartIntent = async () => {
    const text = intent().trim();
    const proj = currentProject();
    if (!text || !proj) return;

    if (text.toLowerCase().startsWith('nuevo proyecto:')) {
      const name = text.slice('nuevo proyecto:'.length).trim();
      if (name) {
        await appActions.createProject(name);
        setIntent('');
        return;
      }
    }

    await appActions.selectProject(proj.path);
    const sid = await appActions.createSession('claude');
    if (sid) {
      appActions.setDraft(sid, text);
      setIntent('');
      const mode = proposedMode();
      appActions.pushToast(
        `Sesión lista en ${mode?.label ?? 'Directo'} · borrador preparado, no se ha enviado`,
        'ok',
      );
    }
  };

  return (
    <div class="home6" aria-label="Inicio · Contraluz VI">
      <div class="h6-in">
        <p class="h6-date mono">{dateHeader()}</p>

        <div class="h6-grid">
          {/* ═══ 01 DÓNDE LO DEJASTE ═══ */}
          <section class="h6-q h6-where amp" aria-label="Dónde lo dejaste">
            <h2 class="h6-h">
              <span class="mono">01</span>
              <span>Dónde lo dejaste</span>
            </h2>

            <Show
              when={primaryRecent()}
              fallback={
                <button
                  type="button"
                  class="h6-resume"
                  onClick={() => {
                    const p = currentProject();
                    if (p) openSession(p.path, null);
                    else appActions.setDestination('workbench');
                  }}
                >
                  <span class="h6-path mono">
                    {currentProject()?.name ?? 'Filigranas'} › Project Manager
                  </span>
                  <b>
                    {currentProject()
                      ? `Project Manager · ${currentProject()!.name}`
                      : 'Empieza por un proyecto'}
                  </b>
                  <span class="h6-go">
                    <span>Continuar</span>
                    <kbd>↩</kbd>
                  </span>
                </button>
              }
            >
              {(rec) => {
                const projName = () => rec().project.split('/').pop() ?? rec().project;
                const draftText = () =>
                  rec().sessionId != null ? (appState.drafts[String(rec().sessionId)] ?? '').trim() : '';
                return (
                  <button
                    type="button"
                    class="h6-resume"
                    onClick={() => openSession(rec().project, rec().sessionId)}
                  >
                    <span class="h6-path mono">
                      {projName()} › {rec().isPm ? 'Project Manager' : rec().name}
                    </span>
                    <b>
                      {rec().isPm ? `Project Manager · ${projName()}` : rec().name || `Project Manager · ${projName()}`}
                    </b>
                    <Show when={draftText()}>
                      <span class="h6-draft">
                        Tu borrador sigue ahí: «{draftText().slice(0, 72)}{draftText().length > 72 ? '…' : ''}»
                      </span>
                    </Show>
                    <span class="h6-go">
                      <span>Continuar</span>
                      <kbd>↩</kbd>
                    </span>
                  </button>
                );
              }}
            </Show>

            <Show when={appState.homeActivity.length > 0}>
              <h6 class="h6-sub">Desde tu última visita</h6>
              <ul class="h6-log">
                <For each={appState.homeActivity.slice(0, 5)}>
                  {(ev) => (
                    <li>
                      <Icon name={ev.kind === 'delivery' ? 'branch' : 'check'} size={12} />
                      <span class="mono">{hhmm(new Date(ev.timestampMs))}</span>
                      <span>{ev.detail ? `${ev.title} · ${ev.detail}` : ev.title}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>

            <Show when={otherRecents().length > 0 || activeProjects().length > 1}>
              <ul class="h6-rec">
                <For
                  each={
                    otherRecents().length > 0
                      ? otherRecents().map((r) => ({
                          projectPath: r.project,
                          projectName: r.project.split('/').pop() ?? r.project,
                          title: r.isPm ? 'Project Manager' : r.name || 'Sesión',
                          when: hace(r.lastActiveMs),
                          sessionId: r.sessionId,
                        }))
                      : activeProjects()
                          .filter((p) => p.path !== currentProject()?.path)
                          .slice(0, 3)
                          .map((p) => ({
                            projectPath: p.path,
                            projectName: p.name,
                            title: 'Project Manager',
                            when: 'listo',
                            sessionId: null as number | null,
                          }))
                  }
                >
                  {(row) => (
                    <li>
                      <button
                        type="button"
                        onClick={() => openSession(row.projectPath, row.sessionId)}
                      >
                        <span class="mono">{row.projectName}</span>
                        <b>{row.title}</b>
                        <small>{row.when}</small>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>

          {/* ═══ 02 QUÉ NECESITA TU ATENCIÓN ═══ */}
          <section class="h6-q h6-attn amp" aria-label="Qué necesita tu atención">
            <h2 class="h6-h">
              <span class="mono">02</span>
              <span>Qué necesita tu atención</span>
            </h2>

            <Show
              when={totalAttention() > 0}
              fallback={
                <p style={{ margin: '0 0 8px', 'font-size': '12.5px', color: 'var(--amp-sub)' }}>
                  Nada te espera. {globallyPaused() ? 'Las automatizaciones están en pausa.' : 'Los agentes pueden seguir solos.'}
                </p>
              }
            >
              <div class="stack-sm">
                <For each={pendingAttention().slice(0, 4)}>
                  {(action) => (
                    <div class="attn-row">
                      <span class="led dec" />
                      <div class="attn-text">
                        <strong>{action.status === 'uncertain' ? 'Reconciliar' : 'Aprobar'}: {action.effectLabel}</strong>
                        <span class="muted">{action.targetKey}</span>
                      </div>
                      <button
                        type="button"
                        class="btn primary"
                        onClick={() => controlActions.open(action.status === 'uncertain' ? 'killswitch' : 'aprobaciones', appState.activeProject)}
                      >
                        Revisar
                      </button>
                    </div>
                  )}
                </For>
                <For each={pendingPerms().slice(0, 4)}>
                  {(perm) => (
                    <div class="attn-row">
                      <span class="led dec" />
                      <div class="attn-text">
                        <strong>Autorizar {perm.toolName}</strong>
                        <span class="muted">Sesión #{perm.sessionId} · {perm.receivedAt}</span>
                      </div>
                      <button
                        type="button"
                        class="btn primary"
                        onClick={() => appActions.openSessionInWorkbench(perm.sessionId)}
                      >
                        Ver
                      </button>
                    </div>
                  )}
                </For>
                <For each={appState.brainInferences.slice(0, 3)}>
                  {(inf) => (
                    <div class="attn-row">
                      <span class="led new" />
                      <div class="attn-text">
                        <strong>{inf.draft.title}</strong>
                        <span class="muted">Inferencia Brain pendiente</span>
                      </div>
                      <button
                        type="button"
                        class="btn"
                        onClick={() => appActions.setDestination('brain')}
                      >
                        Decidir
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <p class="h6-quiet mono">
              <button
                type="button"
                class="lnk"
                onClick={() => appActions.togglePulso()}
              >
                Pulso ⌘.
              </button>
            </p>
          </section>

          {/* ═══ 03 QUÉ PODEMOS HACER AHORA ═══ */}
          <section class="h6-q h6-now amp" aria-label="Qué podemos hacer ahora">
            <h2 class="h6-h">
              <span class="mono">03</span>
              <span>Qué podemos hacer ahora</span>
            </h2>

            <div class="h6-intent">
              <textarea
                ref={intentRef}
                id="e3-intent"
                rows={3}
                placeholder="Describe lo que quieres conseguir: una idea, un fallo, un proyecto nuevo…"
                aria-label="Intención"
                value={intent()}
                onInput={(e) => setIntent(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleStartIntent();
                  }
                }}
              />

              <div class="h6-sugg" aria-live="polite">
                <Show
                  when={proposedMode()}
                  fallback={
                    <span class="dim">
                      Filigranas propondrá la modalidad y te dirá por qué. Eliges tú.
                    </span>
                  }
                >
                  {(m) => (
                    <>
                      <span class="pill">{m().label}</span>
                      <span>{m().reason}</span>
                    </>
                  )}
                </Show>
              </div>

              <div class="h6-ia">
                <Show when={activeProjects().length > 0}>
                  <label class="sr" for="h6-proj-select">Proyecto destino</label>
                  <select
                    id="h6-proj-select"
                    class="key"
                    value={currentProject()?.path ?? ''}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      if (v) void appActions.selectProject(v);
                    }}
                  >
                    <For each={activeProjects()}>
                      {(p) => <option value={p.path}>{p.name}</option>}
                    </For>
                  </select>
                </Show>
                <button
                  type="button"
                  class="btn primary"
                  disabled={!proposedMode() || !currentProject()}
                  onClick={() => void handleStartIntent()}
                >
                  {proposedMode() ? `Empezar en ${proposedMode()!.label}` : 'Empezar'}
                </button>
              </div>
            </div>

            <ul class="h6-ideas">
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setIntent('Nuevo proyecto: ');
                    queueMicrotask(() => {
                      intentRef?.focus();
                      intentRef?.setSelectionRange(16, 16);
                    });
                  }}
                >
                  <Icon name="plus" size={14} />
                  <span>
                    <b>Crear</b> un proyecto desde una intención
                  </span>
                </button>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
};
