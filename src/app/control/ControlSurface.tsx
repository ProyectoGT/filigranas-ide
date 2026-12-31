// Superficie compacta de control H4.9: kill-switch global, supervisión de Jev,
// aprobaciones humanas ligadas al contenido y grants de Browser QA (HALL-093).
import { For, Match, Show, Switch, createEffect, createSignal, onCleanup, type Component } from 'solid-js';
import { appState } from '../store';
import { Icon } from '../components/Icons';
import {
  MAX_REPAIRS_BUDGET,
  MAX_STAGING_DEPLOYS_BUDGET,
  currentJourneyStep,
  evaluateApprovalValidity,
  formatCents,
  formatCountdown,
  formatSandboxSummary,
  formatStepObserved,
  resolveBlockReason,
  shortSha,
  type ControlActionItem,
  type ControlTabId,
} from './controlLogic';
import { controlActions, controlState } from './controlStore';
import './control-tokens.css';
import './control.css';

const ENV_LABELS: Record<ControlActionItem['environment'], string> = {
  production: 'Producción',
  staging: 'Staging',
  local: 'Local',
  unknown: 'Sin clasificar',
};

const STEP_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente',
  completed: 'Completado',
  reserved: 'Esperando aprobación',
  running: 'En curso',
  succeeded: 'Confirmado',
  failed: 'Fallido',
  cancelled: 'Cancelado',
  uncertain: 'Incierto',
};

const HEALTH_LABELS: Record<string, string> = {
  ready: 'Lista',
  not_configured: 'Sin configurar',
  unavailable: 'No disponible',
};

export const ControlSurface: Component = () => {
  const [nowMs, setNowMs] = createSignal(Date.now());
  const [qaSessionId, setQaSessionId] = createSignal('1');
  const [qaActorId, setQaActorId] = createSignal('qa-agent');
  const [qaActionKind, setQaActionKind] = createSignal('click');
  const [qaTargetUrl, setQaTargetUrl] = createSignal('');
  const [qaTargetSelector, setQaTargetSelector] = createSignal('');
  const [qaSummary, setQaSummary] = createSignal('');
  const [qaTtlSecs, setQaTtlSecs] = createSignal('120');

  let drawerRef: HTMLElement | undefined;

  // Reloj ligero de 1s solo mientras hay una revisión de aprobación activa.
  createEffect(() => {
    if (!controlState.open || !controlState.approvalReview) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    onCleanup(() => window.clearInterval(id));
  });

  // Gestión de foco y tecla Escape al abrir/cerrar el panel.
  createEffect(() => {
    if (!controlState.open) return;
    queueMicrotask(() => drawerRef?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (controlState.approvalReview) {
          void controlActions.cancelApprovalReview();
        } else if (controlState.resumeConfirmOpen) {
          controlActions.cancelResumeConfirm();
        } else {
          controlActions.close();
          document.getElementById('control-surface-trigger')?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    onCleanup(() => window.removeEventListener('keydown', onKey, true));
  });

  const isPaused = () => controlState.automationStatus?.globalPaused === true;
  const isHalted = () => controlState.automationStatus?.halted === true;
  const pendingApprovals = () =>
    controlState.actions.filter((a) => a.status === 'reserved' && a.needsApproval);
  const uncertainActions = () =>
    controlState.actions.filter((a) => a.status === 'uncertain');
  const selectedEncargo = () =>
    controlState.encargos.find((e) => e.id === controlState.selectedEncargoId) ?? null;
  const activeStep = () => currentJourneyStep(controlState.journeySteps);
  const blockReason = () =>
    resolveBlockReason(selectedEncargo(), controlState.supervision, controlState.automationStatus);

  const projectName = () => {
    const p = appState.projects.find((item) => item.path === controlState.project);
    return p?.name ?? controlState.project ?? 'Sin proyecto activo';
  };

  const closeAndRestoreFocus = () => {
    controlActions.close();
    document.getElementById('control-surface-trigger')?.focus();
  };

  const handleQaGrantSubmit = (e: Event) => {
    e.preventDefault();
    const sid = Number.parseInt(qaSessionId(), 10);
    const ttl = Number.parseInt(qaTtlSecs(), 10);
    if (!Number.isFinite(sid) || sid <= 0) return;
    void controlActions.grantQaMutation({
      sessionId: sid,
      actorId: qaActorId().trim() || 'qa-agent',
      actionKind: qaActionKind(),
      targetUrl: qaTargetUrl().trim(),
      targetSelector: qaTargetSelector().trim(),
      actionSummary: qaSummary().trim() || 'Acción autorizada desde Control',
      ttlSecs: Number.isFinite(ttl) && ttl > 0 ? ttl : 120,
    });
  };

  const tabs: Array<{ id: ControlTabId; label: string; count: () => number; tone?: () => string }> = [
    {
      id: 'killswitch',
      label: 'Kill-switch',
      count: () => uncertainActions().length,
      tone: () => (uncertainActions().length > 0 ? 'bad' : ''),
    },
    {
      id: 'jev',
      label: 'Supervisión',
      count: () => controlState.encargos.length,
    },
    {
      id: 'aprobaciones',
      label: 'Aprobaciones',
      count: () => pendingApprovals().length,
      tone: () => (pendingApprovals().length > 0 ? 'warn' : ''),
    },
    {
      id: 'qa',
      label: 'Browser QA',
      count: () => controlState.qaGrants.length,
    },
  ];

  return (
    <Show when={controlState.open}>
      <div
        class="ctrl-backdrop"
        aria-hidden="true"
        onClick={closeAndRestoreFocus}
      />
      <aside
        ref={drawerRef}
        id="filigranas-control-surface"
        class="ctrl-drawer"
        role="dialog"
        aria-modal="false"
        aria-label="Superficie de control de automatizaciones y Jev"
        aria-busy={controlState.loading || controlState.killSwitchBusy || controlState.approvalBusy}
        tabIndex={-1}
        data-testid="control-surface"
      >
        <header class="ctrl-head">
          <div class="ctrl-head-title">
            <Icon name="shield" size={16} />
            <div>
              <h2>Control operativo</h2>
              <div class="ctrl-head-sub">{projectName()}</div>
            </div>
          </div>
          <div class="ctrl-head-actions">
            <button
              type="button"
              class="ctrl-icon-btn"
              disabled={controlState.loading}
              aria-label="Actualizar estado"
              title="Actualizar estado"
              onClick={() => void controlActions.refresh()}
            >
              <Icon name="pulse" size={14} />
            </button>
            <button
              type="button"
              class="ctrl-icon-btn"
              aria-label="Cerrar superficie de control (Escape)"
              title="Cerrar (Escape)"
              onClick={closeAndRestoreFocus}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        </header>

        {/* Banda fija del kill-switch global */}
        <section
          class={`ctrl-killband ${isPaused() ? 'paused' : ''}`}
          aria-label="Kill-switch global"
          data-testid="control-killband"
        >
          <div class="ctrl-killband-row">
            <div class="ctrl-killband-meta">
              <span class="ctrl-killband-label">
                <span
                  class={`ctrl-dot ${controlState.error || isPaused() ? 'bad' : controlState.automationStatus ? 'ok' : ''}`}
                  data-testid="control-killband-dot"
                  aria-hidden="true"
                />
                <Switch fallback="Estado desconocido">
                  <Match when={controlState.disconnected}>Sin conexión con el núcleo</Match>
                  <Match when={controlState.loading && !controlState.automationStatus}>Consultando estado...</Match>
                  <Match when={isPaused()}>{controlState.automationStatus?.halted ? 'Todo detenido' : 'Pausa global activa'}</Match>
                  <Match when={controlState.automationStatus && !isPaused()}>Automatizaciones habilitadas</Match>
                </Switch>
              </span>
              <span class="ctrl-killband-desc">
                {isHalted()
                  ? 'Bloquea nuevos envíos, la cola y las automatizaciones hasta confirmación explícita.'
                  : isPaused()
                    ? 'Bloquea toda nueva reserva o ejecución externa hasta confirmación explícita.'
                    : 'Parada inmediata con una acción. Reanudar exige confirmación.'}
              </span>
            </div>

            <Show
              when={isPaused()}
              fallback={
                <button
                  type="button"
                  class="ctrl-btn danger"
                  disabled={controlState.killSwitchBusy || controlState.disconnected}
                  data-testid="control-stop-btn"
                  onClick={() => void controlActions.stopEverything()}
                >
                  <Icon name="halt" size={13} />
                  <span>{controlState.killSwitchBusy ? 'Deteniendo...' : 'Parar todo'}</span>
                </button>
              }
            >
              <Show when={!controlState.resumeConfirmOpen}>
                <button
                  type="button"
                  class="ctrl-btn"
                  disabled={controlState.killSwitchBusy}
                  data-testid="control-resume-open-btn"
                  onClick={() => controlActions.openResumeConfirm()}
                >
                  <span>Reanudar...</span>
                </button>
              </Show>
            </Show>
          </div>

          <Show when={isPaused() && controlState.resumeConfirmOpen}>
            <div class="ctrl-confirm-box" role="region" aria-label="Confirmación para reanudar">
              <label class="ctrl-check-label">
                <input
                  type="checkbox"
                  checked={controlActions.resumeAcknowledged()}
                  onChange={(e) => controlActions.setResumeConfirmAck(e.currentTarget.checked)}
                />
                <span>
                  {isHalted()
                    ? 'Confirmo que he revisado integraciones detenidas y efectos inciertos antes de reanudar los envíos, la cola y las automatizaciones (si ya estaban en pausa o hay efectos inciertos, las automatizaciones seguirán pausadas).'
                    : 'Confirmo que he revisado integraciones detenidas y efectos inciertos antes de reanudar las automatizaciones.'}
                </span>
              </label>
              <div class="ctrl-inline-actions">
                <button
                  type="button"
                  class="ctrl-btn primary"
                  disabled={!controlActions.resumeAcknowledged() || controlState.killSwitchBusy}
                  data-testid="control-resume-confirm-btn"
                  onClick={() => void controlActions.confirmResume()}
                >
                  {controlState.killSwitchBusy ? 'Reanudando...' : 'Confirmar reanudación'}
                </button>
                <button
                  type="button"
                  class="ctrl-btn"
                  onClick={() => controlActions.cancelResumeConfirm()}
                >
                  Cancelar
                </button>
              </div>
            </div>
          </Show>
        </section>

        {/* Navegación interna de la superficie */}
        <div class="ctrl-tabs" role="tablist" aria-label="Secciones de control">
          <For each={tabs}>
            {(tab) => {
              const active = () => controlState.activeTab === tab.id;
              return (
                <button
                  type="button"
                  role="tab"
                  id={`ctrl-tab-${tab.id}`}
                  aria-selected={active()}
                  aria-controls={`ctrl-panel-${tab.id}`}
                  class={`ctrl-tab ${active() ? 'on' : ''}`}
                  data-testid={`ctrl-tab-${tab.id}`}
                  onClick={() => controlActions.setTab(tab.id)}
                >
                  <span>{tab.label}</span>
                  <Show when={tab.count() > 0}>
                    <span class={`ctrl-tab-badge ${tab.tone?.() ?? ''}`}>{tab.count()}</span>
                  </Show>
                </button>
              );
            }}
          </For>
        </div>

        {/* Cuerpo de la pestaña activa */}
        <div class="ctrl-body">
          {/* Estado de desconexión o error global */}
          <Show when={controlState.disconnected}>
            <div class="ctrl-banner error" role="alert">
              <span class="ctrl-banner-title">Desconectado del núcleo</span>
              <span class="ctrl-banner-detail">
                {controlState.error?.message ?? 'No se pudo consultar el backend. Ninguna parada ni aprobación se asume completada.'}
              </span>
              <div class="ctrl-inline-actions">
                <button type="button" class="ctrl-btn" onClick={() => void controlActions.refresh()}>
                  Reintentar conexión
                </button>
              </div>
            </div>
          </Show>

          <Show when={!controlState.disconnected && controlState.error}>
            {(err) => (
              <div class="ctrl-banner error" role="alert">
                <span class="ctrl-banner-title">Error del núcleo ({err().code})</span>
                <span class="ctrl-banner-detail">{err().message}</span>
                <div class="ctrl-inline-actions">
                  <button type="button" class="ctrl-btn" onClick={() => void controlActions.refresh()}>
                    Reintentar
                  </button>
                </div>
              </div>
            )}
          </Show>

          <Show when={controlState.loading && !controlState.automationStatus}>
            <div class="ctrl-empty" role="status" aria-live="polite">
              <span class="ctrl-empty-title">Cargando estado operativo...</span>
              <span class="ctrl-empty-desc">
                Consultando kill-switch, integraciones registradas, presupuesto y encargos del proyecto.
              </span>
            </div>
          </Show>

          {/* ═══ TAB 1: KILL-SWITCH Y RESULTADO DE PARADA ═══ */}
          <Show when={controlState.activeTab === 'killswitch'}>
            <div
              id="ctrl-panel-killswitch"
              role="tabpanel"
              aria-labelledby="ctrl-tab-killswitch"
              class="ctrl-section"
            >
              <Show when={controlState.killSwitchReport}>
                {(report) => (
                  <div class="ctrl-section">
                    <div
                      class={`ctrl-banner ${report().tone === 'neutral' ? '' : report().tone}`}
                      role={report().tone === 'error' ? 'alert' : 'status'}
                      data-testid="control-killswitch-banner"
                      data-tone={report().tone}
                    >
                      <span class="ctrl-banner-title">{report().headline}</span>
                      <Show when={report().error}>
                        <span class="ctrl-banner-detail">{report().error}</span>
                      </Show>
                    </div>

                    <Show
                      when={report().items.length > 0}
                      fallback={
                        <div class="ctrl-empty">
                          <span class="ctrl-empty-title">Sin integraciones registradas en este perfil</span>
                          <span class="ctrl-empty-desc">
                            La pausa global queda persistida en SQLite y bloqueará cualquier reserva futura.
                          </span>
                        </div>
                      }
                    >
                      <div class="ctrl-list">
                        <For each={report().items}>
                          {(item) => (
                            <div class="ctrl-row">
                              <div class="ctrl-row-main">
                                <span class="ctrl-row-title mono">{item.id}</span>
                                <span class="ctrl-row-meta">
                                  <Switch>
                                    <Match when={item.state === 'failed'}>
                                      Fallo al detener: {item.error ?? 'sin confirmación'}
                                    </Match>
                                    <Match when={item.state === 'unconfirmed'}>
                                      Estado sin confirmar por error de parada
                                    </Match>
                                    <Match when={item.state === 'uncertain'}>
                                      Detenida ({item.stoppedCount} trabajos), con {item.uncertainCount} efecto(s) incierto(s) por reconciliar
                                    </Match>
                                    <Match when={item.state === 'stopped'}>
                                      Detenida ({item.stoppedCount} trabajos/permisos detenidos)
                                    </Match>
                                  </Switch>
                                </span>
                              </div>
                              <span
                                class={`ctrl-tag ${
                                  item.state === 'stopped'
                                    ? 'ok'
                                    : item.state === 'uncertain'
                                      ? 'warn'
                                      : 'bad'
                                }`}
                              >
                                {item.state === 'stopped'
                                  ? 'Detenida'
                                  : item.state === 'uncertain'
                                    ? 'Incierta'
                                    : item.state === 'failed'
                                      ? 'Falló parada'
                                      : 'Sin confirmar'}
                              </span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                )}
              </Show>

              <div class="ctrl-section">
                <div class="ctrl-section-head">
                  <h3 class="ctrl-section-title">Efectos inciertos por reconciliar</h3>
                  <span class="ctrl-section-note">Nunca se repiten automáticamente</span>
                </div>
                <Show
                  when={uncertainActions().length > 0}
                  fallback={
                    <div class="ctrl-empty">
                      <span class="ctrl-empty-title">Sin efectos inciertos</span>
                      <span class="ctrl-empty-desc">
                        Si una mutación externa pierde confirmación o se corta durante el kill-switch, aparecerá aquí para conciliarla consultando el destino.
                      </span>
                    </div>
                  }
                >
                  <div class="ctrl-list">
                    <For each={uncertainActions()}>
                      {(act) => (
                        <div class="ctrl-row">
                          <div class="ctrl-row-main">
                            <span class="ctrl-row-title">
                              <span class="mono">{act.operation ?? act.provider}</span>
                              <span class="ctrl-tag warn">Incierto</span>
                            </span>
                            <span class="ctrl-row-meta">
                              Destino: <span class="mono">{act.targetKey}</span> · Commit: <span class="mono">{shortSha(act.headSha)}</span>
                            </span>
                            <Show when={act.observed}>
                              <span class="ctrl-row-meta">Observado: {act.observed}</span>
                            </Show>
                          </div>
                          <button
                            type="button"
                            class="ctrl-btn"
                            onClick={() => void controlActions.reconcileUncertainAction(act.id)}
                          >
                            Reconciliar
                          </button>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              <Show when={(controlState.automationStatus?.revocations.length ?? 0) > 0}>
                <div class="ctrl-section">
                  <h3 class="ctrl-section-title">Revocaciones activas</h3>
                  <div class="ctrl-list">
                    <For each={controlState.automationStatus?.revocations ?? []}>
                      {(rev) => (
                        <div class="ctrl-row">
                          <div class="ctrl-row-main">
                            <span class="ctrl-row-title mono">
                              {rev.scopeKind}:{rev.scopeValue}
                            </span>
                            <span class="ctrl-row-meta">{rev.reason || 'Revocado manualmente'}</span>
                          </div>
                          <span class="ctrl-tag bad">Revocado</span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>

          {/* ═══ TAB 2: SUPERVISIÓN DE JEV ═══ */}
          <Show when={controlState.activeTab === 'jev'}>
            <div
              id="ctrl-panel-jev"
              role="tabpanel"
              aria-labelledby="ctrl-tab-jev"
              class="ctrl-section"
            >
              <Show
                when={controlState.project}
                fallback={
                  <div class="ctrl-empty">
                    <span class="ctrl-empty-title">Selecciona un proyecto</span>
                    <span class="ctrl-empty-desc">
                      La supervisión de Jev, el presupuesto y los gates de integración se evalúan por proyecto.
                    </span>
                  </div>
                }
              >
                <div class="ctrl-kv-grid">
                  <div class="ctrl-kv">
                    <span class="ctrl-kv-label">Modo efectivo de Jev</span>
                    <span class="ctrl-kv-value mono">
                      {controlState.supervision?.jevAutonomyMode ?? controlState.jevState?.modo ?? 'desconocido'}
                    </span>
                  </div>
                  <div class="ctrl-kv">
                    <span class="ctrl-kv-label">Encargos activos / bloqueados</span>
                    <span class="ctrl-kv-value">
                      {controlState.supervision
                        ? `${controlState.supervision.activeEnvelopes} activos · ${controlState.supervision.blockedEnvelopes} bloqueados`
                        : 'Sin datos'}
                    </span>
                  </div>
                  <div class="ctrl-kv">
                    <span class="ctrl-kv-label">Presupuesto consumido</span>
                    <span class="ctrl-kv-value">
                      {controlState.supervision
                        ? `${formatCents(controlState.supervision.budget.spentCents)}${
                            controlState.supervision.budget.maxBudgetCents != null
                              ? ` / ${formatCents(controlState.supervision.budget.maxBudgetCents)}`
                              : ' (sin tope fijado)'
                          }`
                        : 'Sin datos'}
                    </span>
                  </div>
                  <div class="ctrl-kv">
                    <span class="ctrl-kv-label">Sandbox (sbx)</span>
                    <span class="ctrl-kv-value">
                      {formatSandboxSummary(controlState.supervision?.sandbox)}
                    </span>
                  </div>
                </div>

                <Show when={blockReason()}>
                  {(reason) => (
                    <div class="ctrl-banner warn" role="status">
                      <span class="ctrl-banner-title">Motivo de bloqueo activo</span>
                      <span class="ctrl-banner-detail">{reason()}</span>
                    </div>
                  )}
                </Show>

                {/* Integraciones y gates de seguridad (los gates cerrados NO tienen control que los abra) */}
                <div class="ctrl-section">
                  <div class="ctrl-section-head">
                    <h3 class="ctrl-section-title">Integraciones y gates para Jev</h3>
                    <span class="ctrl-section-note">Gates cerrados: solo solo-lectura</span>
                  </div>
                  <Show
                    when={controlState.integrations.length > 0}
                    fallback={
                      <div class="ctrl-empty">
                        <span class="ctrl-empty-title">Sin integraciones registradas</span>
                        <span class="ctrl-empty-desc">
                          Ninguna capacidad externa está registrada todavía en el runtime de este perfil.
                        </span>
                      </div>
                    }
                  >
                    <div class="ctrl-list">
                      <For each={controlState.integrations}>
                        {(cap) => {
                          const gateOpen = () => cap.jevGate !== null;
                          return (
                            <div class="ctrl-row" data-testid={`integration-gate-${cap.id}`}>
                              <div class="ctrl-row-main">
                                <span class="ctrl-row-title">
                                  <span class="mono">{cap.id}</span>
                                  <span
                                    class={`ctrl-tag ${
                                      cap.health.state === 'ready'
                                        ? 'ok'
                                        : cap.health.state === 'unavailable'
                                          ? 'bad'
                                          : ''
                                    }`}
                                  >
                                    {HEALTH_LABELS[cap.health.state] ?? cap.health.state}
                                  </span>
                                </span>
                                <span class="ctrl-row-meta">{cap.health.detail}</span>
                                <Show when={gateOpen()}>
                                  <span class="ctrl-row-meta mono">Evidencia: {cap.jevGate}</span>
                                </Show>
                              </div>

                              <Show
                                when={gateOpen()}
                                fallback={
                                  <span
                                    class="ctrl-tag locked"
                                    title="Puerta de seguridad pendiente de evidencia revisada en código; no se puede abrir desde la interfaz."
                                  >
                                    <Icon name="lock" size={12} />
                                    <span>Gate cerrado</span>
                                  </span>
                                }
                              >
                                <button
                                  type="button"
                                  class={`ctrl-btn ${cap.jevEnabled ? 'primary' : ''}`}
                                  aria-pressed={cap.jevEnabled}
                                  onClick={() => void controlActions.setIntegrationJevEnabled(cap.id, !cap.jevEnabled)}
                                >
                                  {cap.jevEnabled ? 'Habilitada para Jev' : 'Deshabilitada'}
                                </button>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                </div>

                {/* Encargos, reintentos y recorrido */}
                <div class="ctrl-section">
                  <div class="ctrl-section-head">
                    <h3 class="ctrl-section-title">Encargos y recorrido</h3>
                    <Show when={activeStep()}>
                      {(st) => (
                        <span class="ctrl-section-note mono">Paso actual: {st().step}</span>
                      )}
                    </Show>
                  </div>

                  <Show
                    when={controlState.encargos.length > 0}
                    fallback={
                      <div class="ctrl-empty">
                        <span class="ctrl-empty-title">Sin encargos registrados en este proyecto</span>
                        <span class="ctrl-empty-desc">
                          Cuando Jev o el PM preparen un encargo con receta de entrega, aparecerán aquí sus pasos, reintentos y bloqueos.
                        </span>
                      </div>
                    }
                  >
                    <div class="ctrl-list">
                      <For each={controlState.encargos}>
                        {(enc) => (
                          <button
                            type="button"
                            class={`ctrl-row clickable ${controlState.selectedEncargoId === enc.id ? 'selected' : ''}`}
                            aria-pressed={controlState.selectedEncargoId === enc.id}
                            onClick={() => void controlActions.selectEncargo(enc.id)}
                          >
                            <div class="ctrl-row-main">
                              <span class="ctrl-row-title">
                                <span>Encargo #{enc.id}</span>
                                <span class="ctrl-tag">{enc.status}</span>
                                <Show when={enc.riskProfile === 'critical'}>
                                  <span class="ctrl-tag bad">Crítico</span>
                                </Show>
                              </span>
                              <span class="ctrl-row-meta">{enc.userInstruction}</span>
                              <span class="ctrl-row-meta mono">
                                Reparaciones: {enc.repairsUsed}/{MAX_REPAIRS_BUDGET} · Staging: {enc.stagingDeploysUsed}/{MAX_STAGING_DEPLOYS_BUDGET}
                              </span>
                            </div>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>

                  <Show when={controlState.journeyLoading}>
                    <div class="ctrl-empty" role="status">
                      <span class="ctrl-empty-title">Cargando pasos del recorrido...</span>
                    </div>
                  </Show>

                  <Show when={controlState.journeyError}>
                    {(jErr) => (
                      <div class="ctrl-banner error" role="alert">
                        <span class="ctrl-banner-title">No se pudo cargar el recorrido</span>
                        <span class="ctrl-banner-detail">{jErr().message}</span>
                      </div>
                    )}
                  </Show>

                  <Show when={!controlState.journeyLoading && controlState.journeySteps.length > 0}>
                    <ol class="ctrl-steps" aria-label="Pasos del recorrido del encargo">
                      <For each={controlState.journeySteps}>
                        {(step) => {
                          const isCurrent = () => activeStep()?.step === step.step;
                          return (
                            <li class={`ctrl-step ${isCurrent() ? 'current' : ''}`}>
                              <div class="ctrl-row-main">
                                <span class="ctrl-row-title">
                                  <span>{step.step}</span>
                                  <Show when={step.operation}>
                                    <span class="mono muted">{step.operation}</span>
                                  </Show>
                                </span>
                                <Show when={step.headSha || step.observed}>
                                  <span class="ctrl-row-meta mono">
                                    {step.headSha ? `SHA ${shortSha(step.headSha)}` : ''}
                                    {step.headSha && formatStepObserved(step.observed) ? ' · ' : ''}
                                    {formatStepObserved(step.observed)}
                                  </span>
                                </Show>
                              </div>
                              <span
                                class={`ctrl-tag ${
                                  step.status === 'succeeded' || step.status === 'completed'
                                    ? 'ok'
                                    : step.status === 'running'
                                      ? 'run'
                                      : step.status === 'reserved' || step.status === 'uncertain'
                                        ? 'warn'
                                        : step.status === 'failed'
                                          ? 'bad'
                                          : ''
                                }`}
                              >
                                {STEP_STATUS_LABELS[step.status] ?? step.status}
                              </span>
                            </li>
                          );
                        }}
                      </For>
                    </ol>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>

          {/* ═══ TAB 3: APROBACIONES HUMANAS ═══ */}
          <Show when={controlState.activeTab === 'aprobaciones'}>
            <div
              id="ctrl-panel-aprobaciones"
              role="tabpanel"
              aria-labelledby="ctrl-tab-aprobaciones"
              class="ctrl-section"
            >
              <Show when={controlState.approvalError}>
                {(aErr) => (
                  <div class="ctrl-banner error" role="alert">
                    <span class="ctrl-banner-title">Aprobación no completada</span>
                    <span class="ctrl-banner-detail">{aErr().message}</span>
                  </div>
                )}
              </Show>

              <Show
                when={pendingApprovals().length > 0}
                fallback={
                  <div class="ctrl-empty">
                    <span class="ctrl-empty-title">No hay aprobaciones pendientes</span>
                    <span class="ctrl-empty-desc">
                      Cuando una operación externa requiera autorización humana, verás aquí la integración, el destino, el entorno, el SHA exacto y su efecto antes de decidir.
                    </span>
                  </div>
                }
              >
                <div class="ctrl-list">
                  <For each={pendingApprovals()}>
                    {(action) => {
                      const isProd = () => action.environment === 'production';
                      const review = () =>
                        controlState.approvalReview?.actionId === action.id
                          ? controlState.approvalReview
                          : null;
                      const validity = () => evaluateApprovalValidity(review(), action, nowMs());
                      const codeMatches = () =>
                        Boolean(review()) &&
                        controlState.approvalCodeInput.trim() === review()!.code;

                      return (
                        <article
                          class={`ctrl-approval-card ${isProd() ? 'production' : ''}`}
                          aria-label={`Aprobación pendiente ${action.operation ?? action.provider}`}
                          data-testid={`approval-card-${action.id}`}
                        >
                          <Show when={isProd()}>
                            <div class="ctrl-prod-strip" role="note">
                              <Icon name="shield" size={13} />
                              <span>ENTORNO DE PRODUCCIÓN: REVISA DESTINO Y SHA ANTES DE APROBAR</span>
                            </div>
                          </Show>

                          <Show when={action.approvalBlocked}>
                            <div class="ctrl-banner warn" role="alert" data-testid={`approval-blocked-${action.id}`}>
                              <span class="ctrl-banner-title">Aprobación bloqueada: faltan datos obligatorios</span>
                              <span class="ctrl-banner-detail">
                                {action.approvalBlockReasons.join(' ')} Puedes rechazar la operación, pero no aprobar a ciegas.
                              </span>
                            </div>
                          </Show>

                          <dl class="ctrl-dl">
                            <dt>Integración</dt>
                            <dd class="mono">{action.provider}</dd>
                            <dt>Operación</dt>
                            <dd class="mono">{action.operation ?? action.kind}</dd>
                            <dt>Destino</dt>
                            <dd class="mono">{action.targetKey}</dd>
                            <dt>Entorno</dt>
                            <dd>
                              <span class={`ctrl-tag ${isProd() ? 'bad' : action.environment === 'staging' ? 'warn' : ''}`}>
                                {ENV_LABELS[action.environment]}
                              </span>
                            </dd>
                            <Show when={action.dnsDetails}>
                              {(dns) => (
                                <>
                                  <dt>Zona DNS</dt>
                                  <dd class="mono">{dns().zone ?? 'Sin especificar'}</dd>
                                  <dt>Registro</dt>
                                  <dd class="mono">{dns().record ?? 'Sin especificar'}</dd>
                                  <dt>Valor actual</dt>
                                  <dd class="mono">{dns().hasBeforeValue ? dns().beforeValue : 'Sin especificar'}</dd>
                                  <dt>Valor nuevo</dt>
                                  <dd class="mono">{dns().afterValue ?? 'Sin especificar'}</dd>
                                </>
                              )}
                            </Show>
                            <Show when={action.coolifyDetails}>
                              {(dok) => (
                                <>
                                  <dt>Servicio</dt>
                                  <dd class="mono">{dok().service ?? 'Sin especificar'}</dd>
                                </>
                              )}
                            </Show>
                            <dt>SHA exacto</dt>
                            <dd class="mono">{action.headSha ?? 'Sin commit asociado'}</dd>
                            <Show when={!action.dnsDetails}>
                              <dt>Plan</dt>
                              <dd class="mono">{action.planSummary}</dd>
                            </Show>
                            <dt>Efecto</dt>
                            <dd>{action.effectLabel}</dd>
                          </dl>

                          <Show
                            when={review()}
                            fallback={
                              <div class="ctrl-inline-actions">
                                <button
                                  type="button"
                                  class={`ctrl-btn ${isProd() ? 'danger' : 'primary'}`}
                                  disabled={action.approvalBlocked || controlState.approvalBusy || isPaused()}
                                  title={
                                    action.approvalBlocked
                                      ? 'Completa destino, entorno y plan antes de aprobar'
                                      : undefined
                                  }
                                  data-testid={`approval-review-btn-${action.id}`}
                                  onClick={() => void controlActions.startApprovalReview(action)}
                                >
                                  Revisar para aprobar
                                </button>
                                <button
                                  type="button"
                                  class="ctrl-btn danger-outline"
                                  disabled={controlState.approvalBusy}
                                  data-testid={`approval-reject-btn-${action.id}`}
                                  onClick={() => void controlActions.rejectAction(action)}
                                >
                                  Rechazar
                                </button>
                              </div>
                            }
                          >
                            {(rev) => (
                              <div class="ctrl-review-box">
                                <Show
                                  when={validity().valid}
                                  fallback={
                                    <div class="ctrl-banner error" role="alert">
                                      <span class="ctrl-banner-title">
                                        {validity().reason === 'changed'
                                          ? 'El contenido cambió tras abrir la revisión'
                                          : 'La revisión ha caducado'}
                                      </span>
                                      <span class="ctrl-banner-detail">
                                        La aprobación está ligada al contenido exacto y caduca a los 5 minutos. Revísala de nuevo para obtener un código vigente.
                                      </span>
                                      <div class="ctrl-inline-actions">
                                        <button
                                          type="button"
                                          class="ctrl-btn"
                                          onClick={() => void controlActions.startApprovalReview(action)}
                                        >
                                          Revisar de nuevo
                                        </button>
                                      </div>
                                    </div>
                                  }
                                >
                                  <div class="ctrl-code-box">
                                    <span>Código ligado: <strong>{rev().code}</strong></span>
                                    <span>Caduca en {formatCountdown(validity().remainingMs)}</span>
                                  </div>
                                  <label class="ctrl-field">
                                    <span>Escribe el código exacto para confirmar esta operación</span>
                                    <input
                                      type="text"
                                      class="ctrl-input mono"
                                      value={controlState.approvalCodeInput}
                                      placeholder={rev().code}
                                      autocomplete="off"
                                      spellcheck={false}
                                      onInput={(e) => controlActions.setApprovalCodeInput(e.currentTarget.value)}
                                    />
                                  </label>
                                  <div class="ctrl-inline-actions">
                                    <button
                                      type="button"
                                      class={`ctrl-btn ${isProd() ? 'danger' : 'primary'}`}
                                      disabled={!codeMatches() || controlState.approvalBusy || isPaused()}
                                      data-testid={`approval-confirm-btn-${action.id}`}
                                      onClick={() => void controlActions.confirmApproval(action)}
                                    >
                                      {controlState.approvalBusy ? 'Ejecutando...' : 'Aprobar y ejecutar'}
                                    </button>
                                    <button
                                      type="button"
                                      class="ctrl-btn"
                                      onClick={() => void controlActions.cancelApprovalReview()}
                                    >
                                      Cancelar revisión
                                    </button>
                                  </div>
                                </Show>
                              </div>
                            )}
                          </Show>
                        </article>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </div>
          </Show>

          {/* ═══ TAB 4: GRANTS DE BROWSER QA (HALL-093) ═══ */}
          <Show when={controlState.activeTab === 'qa'}>
            <div
              id="ctrl-panel-qa"
              role="tabpanel"
              aria-labelledby="ctrl-tab-qa"
              class="ctrl-section"
            >
              <Show when={controlState.qaError}>
                {(qErr) => (
                  <div class="ctrl-banner error" role="alert">
                    <span class="ctrl-banner-title">Browser QA</span>
                    <span class="ctrl-banner-detail">{qErr().message}</span>
                  </div>
                )}
              </Show>

              <div class="ctrl-section">
                <div class="ctrl-section-head">
                  <h3 class="ctrl-section-title">Control de sesión QA</h3>
                  <span class="ctrl-section-note">Invalida grants al tomar control o detener</span>
                </div>
                <div class="ctrl-inline-actions">
                  <button
                    type="button"
                    class="ctrl-btn"
                    disabled={controlState.qaBusy}
                    onClick={() => void controlActions.controlQaSession(Number.parseInt(qaSessionId(), 10) || 1, 'take_control')}
                  >
                    Tomar control
                  </button>
                  <button
                    type="button"
                    class="ctrl-btn"
                    disabled={controlState.qaBusy}
                    onClick={() => void controlActions.controlQaSession(Number.parseInt(qaSessionId(), 10) || 1, 'pause')}
                  >
                    Pausar
                  </button>
                  <button
                    type="button"
                    class="ctrl-btn danger-outline"
                    disabled={controlState.qaBusy}
                    onClick={() => void controlActions.controlQaSession(Number.parseInt(qaSessionId(), 10) || 1, 'stop')}
                  >
                    Detener sesión
                  </button>
                </div>
              </div>

              <form class="ctrl-section" onSubmit={handleQaGrantSubmit}>
                <h3 class="ctrl-section-title">Conceder grant mutante de un solo uso</h3>
                <div class="ctrl-form-grid">
                  <label class="ctrl-field">
                    <span>Sesión QA</span>
                    <input
                      type="number"
                      min="1"
                      class="ctrl-input mono"
                      value={qaSessionId()}
                      onInput={(e) => setQaSessionId(e.currentTarget.value)}
                    />
                  </label>
                  <label class="ctrl-field">
                    <span>Actor</span>
                    <input
                      type="text"
                      class="ctrl-input mono"
                      value={qaActorId()}
                      onInput={(e) => setQaActorId(e.currentTarget.value)}
                    />
                  </label>
                  <label class="ctrl-field">
                    <span>Acción</span>
                    <select
                      class="ctrl-input"
                      value={qaActionKind()}
                      onChange={(e) => setQaActionKind(e.currentTarget.value)}
                    >
                      <option value="click">click</option>
                      <option value="fill">fill</option>
                      <option value="navigate">navigate</option>
                    </select>
                  </label>
                  <label class="ctrl-field">
                    <span>TTL (segundos)</span>
                    <input
                      type="number"
                      min="10"
                      max="300"
                      class="ctrl-input mono"
                      value={qaTtlSecs()}
                      onInput={(e) => setQaTtlSecs(e.currentTarget.value)}
                    />
                  </label>
                  <label class="ctrl-field full">
                    <span>URL destino</span>
                    <input
                      type="url"
                      class="ctrl-input mono"
                      placeholder="https://staging.ejemplo.com/ruta"
                      value={qaTargetUrl()}
                      onInput={(e) => setQaTargetUrl(e.currentTarget.value)}
                    />
                  </label>
                  <label class="ctrl-field full">
                    <span>Selector exacto</span>
                    <input
                      type="text"
                      class="ctrl-input mono"
                      placeholder="button[type='submit']"
                      value={qaTargetSelector()}
                      onInput={(e) => setQaTargetSelector(e.currentTarget.value)}
                    />
                  </label>
                  <label class="ctrl-field full">
                    <span>Motivo de la mutación</span>
                    <input
                      type="text"
                      class="ctrl-input"
                      placeholder="Qué acción apruebas y por qué"
                      value={qaSummary()}
                      onInput={(e) => setQaSummary(e.currentTarget.value)}
                    />
                  </label>
                </div>
                <div class="ctrl-inline-actions">
                  <button
                    type="submit"
                    class="ctrl-btn primary"
                    disabled={controlState.qaBusy || isPaused() || !qaTargetUrl().trim() || !qaTargetSelector().trim()}
                  >
                    Emitir grant mutante
                  </button>
                  <button
                    type="button"
                    class="ctrl-btn"
                    disabled={controlState.qaBusy || isPaused()}
                    onClick={() =>
                      void controlActions.grantQaPublicOrigin(
                        Number.parseInt(qaSessionId(), 10) || 1,
                        qaActorId().trim() || 'qa-agent',
                      )
                    }
                  >
                    Autorizar HTTPS público (5 min solo lectura)
                  </button>
                </div>
              </form>

              <Show when={controlState.qaGrants.length > 0}>
                <div class="ctrl-section">
                  <h3 class="ctrl-section-title">Grants emitidos en esta sesión</h3>
                  <div class="ctrl-list">
                    <For each={controlState.qaGrants}>
                      {(g) => (
                        <div class="ctrl-row">
                          <div class="ctrl-row-main">
                            <span class="ctrl-row-title mono">
                              {g.actionKind} · {g.origin}
                            </span>
                            <span class="ctrl-row-meta mono">
                              Selector: {g.targetSelector} · Gen {g.leaseGeneration}
                            </span>
                            <span class="ctrl-row-meta">{g.actionSummary}</span>
                          </div>
                          <span class="ctrl-tag ok">1 uso</span>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
        </div>
      </aside>
    </Show>
  );
};
