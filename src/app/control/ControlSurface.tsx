import { For, Match, Show, Switch, createEffect, createSignal, on, onCleanup, type Component, type JSX } from 'solid-js';
import { Portal } from 'solid-js/web';
import { appActions, appState } from '../store';
import { CIcon, Icon } from '../../next3/ui/Icon';
import { allStopped, controlPulso, stopUnconfirmed, ThreadWave, threadRunning } from '../../next3/views/Pulso';
import {
  canGrantPublicQa, evaluateApprovalValidity, formatCents, formatCountdown, formatSandboxSummary,
  INTEGRATION_NAMES, MAX_REPAIRS_BUDGET, qaMutationCommand, shortSha,
  type ControlActionItem, type ControlTabId,
} from './controlLogic';
import { activeQa, controlActions, controlState, globallyPaused, liveQaGrants } from './controlStore';
import './control-tokens.css';
import './control.css';

const TABS: [ControlTabId, string][] = [['killswitch', 'Ahora'], ['aprobaciones', 'Aprobar'], ['jev', 'Jev'], ['qa', 'QA']];
const MODES = [
  ['off', 'power', 'Apagado', 'Los agentes siguen tu configuración.'],
  ['sombra', 'observar', 'Observa', 'Anota lo que haría, sin tocar nada.'],
  ['on', 'jev', 'Decide', 'Reparte el trabajo dentro de tus límites.'],
] as const;
const QA_ACTIONS = [['click', 'hacer clic'], ['fill', 'escribir'], ['select', 'elegir'], ['drag', 'arrastrar']] as const;
const ROLES: Record<string, string> = {
  pm: 'Orquestador', researcher: 'Investigador', designer: 'Diseñador', senior: 'Programador',
  junior: 'Programador', implementer: 'Programador', auditor: 'Auditor', auditor2: 'Auditor',
  reviewer: 'Revisor', architect: 'Arquitecto', graphic: 'Diseñador', security: 'Seguridad',
  verifier: 'Tester', qa: 'Tester', data: 'Analista', documenter: 'Documentador', planner: 'Planificador',
};
const INTEGRATION_ICONS: Record<string, string> = { github: 'branch', cloudflare: 'globe', coolify: 'cloud', browser_qa: 'globe' };
const CONTROL_ICONS: Record<string, string> = {
  power: 'M10 3.5v6M6 5.8a6 6 0 1 0 8 0',
  globe: 'M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM3 10h14M10 3c2.4 2.4 3 4.7 3 7s-.6 4.6-3 7c-2.4-2.4-3-4.7-3-7s.6-4.6 3-7z',
  cloud: 'M6 15.5a3.5 3.5 0 0 1-.3-7A4.5 4.5 0 0 1 14.3 9 3.3 3.3 0 0 1 14 15.5z',
  pointer: 'm4.5 3.5 11 5.5-5 1.5-2.5 5.5z',
};
const ENVIRONMENT = { production: 'Producción', staging: 'Staging', local: 'Local', unknown: 'Sin clasificar' };
const STEP_STATUS: Record<string, string> = {
  pending: 'Pendiente', completed: 'Completado', reserved: 'Esperando aprobación', running: 'En curso',
  succeeded: 'Confirmado', failed: 'Fallido', cancelled: 'Cancelado', uncertain: 'Sin confirmar',
};

function actionTitle(action: ControlActionItem): string {
  if (action.dnsDetails) return action.status === 'uncertain' ? 'Registro DNS sin confirmar' : 'Cambiar registro DNS';
  if (action.coolifyDetails) return action.environment === 'production' ? 'Publicar en producción' : `Desplegar en ${ENVIRONMENT[action.environment]}`;
  return action.operation ?? action.targetKey;
}

function PanelIcon(p: { name: string; size?: number }) {
  const size = () => p.size ?? 16;
  return <Show when={CONTROL_ICONS[p.name]} fallback={<Icon name={p.name} size={size()} />}>{path =>
    <svg width={size()} height={size()} viewBox="0 0 20 20" fill="none" stroke="currentColor"
      stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={path()} /></svg>
  }</Show>;
}

function ActionIcon(p: { action: ControlActionItem; size?: number }) {
  return <PanelIcon name={INTEGRATION_ICONS[p.action.provider] ?? 'shield'} size={p.size ?? 16} />;
}

function IconButton(p: { icon: string; label: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" class="ctrl-icon" aria-label={p.label} title={p.label} disabled={p.disabled} onClick={p.onClick}>
    <PanelIcon name={p.icon} size={16} />
  </button>;
}

function ActionButton(p: { children: JSX.Element; icon?: string; kind?: 'main' | 'stop'; wide?: boolean; disabled?: boolean; title?: string; onClick?: () => void; type?: 'button' | 'submit' }) {
  return <button type={p.type ?? 'button'} class="ctrl-button"
    classList={{ 'ctrl-primary': p.kind === 'main', 'ctrl-danger': p.kind === 'stop', 'ctrl-wide': p.wide }}
    disabled={p.disabled} title={p.title} onClick={p.onClick}>
    <Show when={p.icon}>{icon => <PanelIcon name={icon()} size={16} />}</Show>{p.children}
  </button>;
}

function Toggle(p: { checked: boolean }) {
  return <span class="ctrl-toggle" classList={{ 'is-on': p.checked }} aria-hidden="true" />;
}

export const ControlSurface: Component = () => {
  const [detailId, setDetailId] = createSignal<number | null>(null);
  const approvals = () => controlState.actions.filter(action => action.status === 'reserved' && action.needsApproval);
  let drawer: HTMLElement | undefined;
  let previousFocus: HTMLElement | null = null;

  function close() {
    controlActions.close();
    if (previousFocus?.isConnected) previousFocus.focus();
    else document.getElementById('control-surface-trigger')?.focus();
  }

  function showApproval(action: ControlActionItem) {
    controlActions.setTab('aprobaciones');
    setDetailId(action.id);
    void controlActions.startApprovalReview(action);
    if (action.encargoId !== null) void controlActions.selectEncargo(action.encargoId);
  }

  function backToApprovals() {
    setDetailId(null);
    void controlActions.cancelApprovalReview();
  }

  createEffect(on(() => controlState.project, () => setDetailId(null), { defer: true }));
  createEffect(() => {
    if (!controlState.open) {
      setDetailId(null);
      return;
    }
    previousFocus = document.activeElement as HTMLElement | null;
    queueMicrotask(() => drawer?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (detailId() !== null) backToApprovals();
      else if (controlState.resumeConfirmOpen) controlActions.cancelResumeConfirm();
      else close();
    };
    window.addEventListener('keydown', onKey, true);
    onCleanup(() => window.removeEventListener('keydown', onKey, true));
  });
  const selected = () => approvals().find(action => action.id === detailId());
  const error = () => stopUnconfirmed() && controlState.activeTab === 'killswitch' ? null : controlState.error;
  const panel = () => (
    <aside ref={drawer} id="filigranas-control-surface" class="ctrl-drawer" role="dialog" aria-label="Control"
      aria-busy={controlState.loading || controlState.killSwitchBusy || controlState.approvalBusy} tabIndex={-1}
      data-testid="control-surface">
      <header class="ctrl-tabs">
        <nav aria-label="Control">
          <For each={TABS}>{([id, label]) => (
            <button type="button" aria-current={controlState.activeTab === id ? 'page' : undefined}
              onClick={() => { if (id !== controlState.activeTab) setDetailId(null); controlActions.setTab(id); }}>
              {label}<Show when={id === 'aprobaciones' && approvals().length}><span>{approvals().length}</span></Show>
            </button>
          )}</For>
        </nav>
        <IconButton icon="close" label="Cerrar Control" onClick={close} />
      </header>
      <Show when={error()}>{err => <div class="ctrl-message ctrl-bad" role="alert">
        <span>{err().message}</span><IconButton icon="retry" label="Actualizar estado" onClick={() => void controlActions.refresh()} />
      </div>}</Show>
      <Switch>
        <Match when={controlState.activeTab === 'killswitch'}><Now approvals={approvals()} showApproval={showApproval} /></Match>
        <Match when={controlState.activeTab === 'aprobaciones'}>
          <Show when={selected()} fallback={<Approvals actions={approvals()} open={showApproval} />}>
            {action => <Approval action={action()} back={backToApprovals} />}
          </Show>
        </Match>
        <Match when={controlState.activeTab === 'jev'}><Jev /></Match>
        <Match when={controlState.activeTab === 'qa'}><QaPermissions /></Match>
      </Switch>
    </aside>
  );

  return <Show when={controlState.open}>
    <Show when={document.querySelector<HTMLElement>('.desk main.center')} fallback={panel()}>
      {mount => <Portal mount={mount()}>{panel()}</Portal>}
    </Show>
  </Show>;
};

function Now(p: { approvals: ControlActionItem[]; showApproval: (action: ControlActionItem) => void }) {
  const source = controlPulso;
  const threads = () => source()?.projection().threads ?? [];
  const thread = (id: string) => threads().find(item => item.sessionId === id)!;
  const requests = () => source()?.projection().requests.filter(item =>
    item.kind !== 'paused' && item.kind !== 'approval' && item.kind !== 'uncertain') ?? [];
  const running = () => threads().filter(threadRunning).length;
  const uncertain = () => controlState.actions.filter(action => action.status === 'uncertain');
  const stopErrors = () => controlState.killSwitchReport?.items.filter(item => item.state === 'failed' || item.state === 'unconfirmed') ?? [];
  const stopped = () => allStopped() || stopUnconfirmed() ? controlState.haltDetails.stopped.length : 0;
  const pendingResume = () => controlState.automationStatus?.halted === false && !stopUnconfirmed()
    ? controlState.haltDetails.stopped : [];
  const revoked = () => allStopped() || stopUnconfirmed() ? controlState.haltDetails.qaRevoked : 0;
  const [sessionBusy, setSessionBusy] = createSignal<string | null>(null);
  const canAct = () => !controlState.killSwitchBusy && !appState.haltBusy && !controlState.disconnected;
  const runSessionAction = async (id: string) => {
    const item = thread(id);
    setSessionBusy(id);
    try {
      if (item.paused) await appActions.resumeSession(id, item.projectId);
      else await appActions.pauseSession(id, item.projectId);
    } finally {
      setSessionBusy(null);
    }
  };

  return <>
    <div class="ctrl-body">
      <h2 class="ctrl-title" classList={{ 'ctrl-bad': stopUnconfirmed() }} aria-live="polite">
        {controlState.killSwitchBusy && !controlState.resumeConfirmOpen && !allStopped() && controlState.loading
          ? 'Comprobando la parada…'
          : stopUnconfirmed() ? 'La parada no está confirmada' : allStopped() ? 'Todo parado' : running() ? `${running()} en marcha` : 'En calma'}
      </h2>
      <div class="ctrl-threads" classList={{ 'all-stopped': allStopped() }}>
        <For each={threads().map(item => item.sessionId)}>{(id, index) => (
          <div class="ctrl-thread" data-session={id} data-paused={thread(id).paused ? 'true' : 'false'} data-running={threadRunning(thread(id)) ? 'true' : 'false'}>
            <button type="button" class="ctrl-thread-name" title={thread(id).projectName}
              onClick={() => { source()?.openSession(thread(id)); controlActions.close(); }}>
              <b>{thread(id).title}</b><span>{ROLES[thread(id).agent] ?? 'Agente'}</span>
            </button>
            <span class="ctrl-wave"><ThreadWave project={thread(id).projectId} index={index()} running={threadRunning(thread(id))} /></span>
            <Show when={!allStopped() && source()?.real && !controlState.haltDetails.stopped.some(run => String(run.sessionId) === id)
              && (thread(id).paused || threadRunning(thread(id)))}>
              <IconButton icon={thread(id).paused ? 'play' : 'pause'}
                label={`${thread(id).paused ? 'Reanudar' : 'Pausar'} ${thread(id).title}`}
                disabled={!canAct() || appState.halt || sessionBusy() !== null} onClick={() => void runSessionAction(id)} />
            </Show>
          </div>
        )}</For>
      </div>
      <div class="ctrl-rows">
        <Show when={stopped()}><div class="ctrl-row"><Icon name="check" class="ctrl-ok" size={16} /><span>{stopped() === 1 ? '1 sesión en pausa' : `${stopped()} sesiones en pausa`}</span></div></Show>
        <Show when={revoked()}><div class="ctrl-row"><Icon name="check" class="ctrl-ok" size={16} /><span>{revoked() === 1 ? '1 permiso de QA retirado' : `${revoked()} permisos de QA retirados`}</span></div></Show>
        <Show when={pendingResume().length > 0}>
          <div class="ctrl-row ctrl-bad" role="status">Sesiones sin reanudar: {pendingResume().map(run => run.sessionId).join(', ')}</div>
          <ActionButton icon="retry" disabled={!canAct() || sessionBusy() !== null} onClick={() => void controlActions.resumeWithConfirmation()}>
            {controlState.resumeConfirmOpen ? 'Pulsa otra vez para reintentar' : 'Reintentar reanudación'}
          </ActionButton>
        </Show>
        <Show when={controlState.killSwitchReport?.error}>{err => <div class="ctrl-row ctrl-bad" role="alert">{err()}</div>}</Show>
        <For each={stopErrors()}>{item => <div class="ctrl-row ctrl-bad"><Icon name="alert" size={16} /><span>{INTEGRATION_NAMES[item.id] ?? item.id}</span><small>{item.error || 'Parada sin confirmar'}</small></div>}</For>
        <For each={uncertain()}>{action => (
          <div class="ctrl-row"><Icon name="alert" class="ctrl-bad" size={16} /><span>{actionTitle(action)}</span>
            <small>{INTEGRATION_NAMES[action.provider] ?? action.provider}</small>
            <IconButton icon="retry" label="Comprobar si llegó a aplicarse" disabled={controlState.loading}
              onClick={() => void controlActions.reconcileUncertainAction(action.id)} /></div>
        )}</For>
        <Show when={!allStopped()}>
          <For each={p.approvals}>{action => <button type="button" class="ctrl-row" onClick={() => p.showApproval(action)}>
            <Icon name="bell" class="ctrl-warn" size={16} /><span>{actionTitle(action)}</span><small>{INTEGRATION_NAMES[action.provider] ?? action.provider}</small>
          </button>}</For>
          <For each={requests()}>{item => <button type="button" class="ctrl-row" data-pulso-kind={item.kind}
            data-pulso-project={item.projectId} data-pulso-session={item.sessionId ?? ''} title={item.detail}
            aria-label={`${item.projectName}, ${item.kindLabel}: ${item.title}`}
            onClick={() => { source()?.openRequest(item); if (!item.attentionId?.startsWith('h4-')) controlActions.close(); }}>
            <Icon name={item.tone === 'bad' ? 'alert' : 'bell'} class={item.tone === 'bad' ? 'ctrl-bad' : 'ctrl-warn'} size={16} />
            <span>{item.title}</span><small>{item.projectName}</small>
          </button>}</For>
        </Show>
      </div>
    </div>
    <footer class="ctrl-controls">
      <button type="button" class="ctrl-switch-row" role="switch" aria-checked={!!controlState.automationStatus && !globallyPaused()}
        disabled={!controlState.automationStatus || controlState.automationStatus.halted || !canAct()}
        onClick={() => void controlActions.setAutomationsEnabled(globallyPaused())}>
        <span>Automatizaciones</span><Toggle checked={!!controlState.automationStatus && !globallyPaused()} />
      </button>
      <Show when={allStopped() && controlState.resumeConfirmOpen}>
        <p class="quiet">Reanuda los envíos y la cola. Las automatizaciones siguen el estado que confirme el núcleo.</p>
      </Show>
      <ActionButton wide icon={allStopped() ? 'play' : 'stop'} disabled={controlState.killSwitchBusy || appState.haltBusy}
        kind={allStopped() && controlState.resumeConfirmOpen ? 'main' : !allStopped() && (running() > 0 || stopUnconfirmed()) ? 'stop' : undefined}
        onClick={() => allStopped() ? void controlActions.resumeWithConfirmation() : void controlActions.stopEverything()}>
        {controlState.killSwitchBusy ? (controlState.resumeConfirmOpen ? 'Reanudando…' : 'Comprobando la parada…') :
          stopUnconfirmed() ? 'Volver a parar' : allStopped() ? (controlState.resumeConfirmOpen ? 'Pulsa otra vez para reanudar' : 'Reanudar') : 'Parar todo'}
      </ActionButton>
    </footer>
  </>;
}

function Approvals(p: { actions: ControlActionItem[]; open: (action: ControlActionItem) => void }) {
  return <div class="ctrl-body">
    <h2 class="ctrl-title">{p.actions.length ? `${p.actions.length} por aprobar` : 'Nada por aprobar'}</h2>
    <div class="ctrl-rows">
      <For each={p.actions}>{action => <button type="button" class="ctrl-row ctrl-approval-row" data-action-id={action.id} onClick={() => p.open(action)}>
        <ActionIcon action={action} size={19} /><span>{actionTitle(action)}<small>{INTEGRATION_NAMES[action.provider] ?? action.provider} · {action.targetKey}</small></span>
        <Icon name="chevron" class="ctrl-next" size={14} />
      </button>}</For>
    </div>
  </div>;
}

function Approval(p: { action: ControlActionItem; back: () => void }) {
  const [now, setNow] = createSignal(Date.now());
  const review = () => controlState.approvalReview?.actionId === p.action.id ? controlState.approvalReview : null;
  createEffect(() => {
    if (!review()) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    onCleanup(() => clearInterval(timer));
  });
  const validity = () => evaluateApprovalValidity(review(), p.action, now());
  const code = () => controlState.approvalCodeInput;
  const steps = () => controlState.selectedEncargoId === p.action.encargoId ? controlState.journeySteps : [];
  const diffs = (): [string, string, string][] => {
    const { dnsDetails, coolifyDetails, headSha, targetKey } = p.action;
    if (dnsDetails) return [[dnsDetails.record ?? targetKey, dnsDetails.beforeValue ?? 'Desconocido', dnsDetails.afterValue ?? 'Desconocido']];
    if (coolifyDetails) return [['Commit', 'Desconocido', shortSha(coolifyDetails.sha)]];
    return [[targetKey, ENVIRONMENT[p.action.environment], headSha ? shortSha(headSha) : p.action.effectLabel]];
  };

  return <>
    <div class="ctrl-body" data-testid="control-approval-details">
      <div class="ctrl-toolbar">
        <IconButton icon="undo" label="Volver a la lista" onClick={p.back} />
        <Show when={review()}>{rev => <span class="ctrl-countdown" aria-label="Caducidad de la revisión">
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="8" /><circle class="ctrl-countdown-progress" cx="10" cy="10" r="8" pathLength="100"
              stroke-dasharray={`${100 * validity().remainingMs / (rev().expiresAtMs - rev().startedAtMs)} 100`} />
          </svg>{formatCountdown(validity().remainingMs)}
        </span>}</Show>
      </div>
      <h2 class="ctrl-title ctrl-detail-title">{actionTitle(p.action)}</h2>
      <div class="ctrl-diffs">
        <For each={diffs()}>{([label, before, after]) => <div><span>{label}</span><span>{before}</span><span aria-hidden="true">→</span><b>{after}</b></div>}</For>
      </div>
      <ol class="ctrl-plan">
        <li title={p.action.effectLabel}>{INTEGRATION_NAMES[p.action.provider] ?? p.action.provider} · {p.action.coolifyDetails?.service ?? p.action.targetKey} · {ENVIRONMENT[p.action.environment]}</li>
        <Show when={p.action.dnsDetails?.zone}><li>Zona {p.action.dnsDetails?.zone}</li></Show>
        <For each={steps()} fallback={<li>{p.action.planSummary}</li>}>{step => <li title={STEP_STATUS[step.status] ?? step.status}>{step.step}</li>}</For>
        <Show when={review()?.message}><li>{review()?.message}</li></Show>
      </ol>
      <Show when={p.action.approvalBlocked}><p class="ctrl-message ctrl-bad" role="alert">{p.action.approvalBlockReasons.join(' ')}</p></Show>
      <Show when={review() && !validity().valid}>
        <p class="ctrl-message ctrl-bad" role="status">{validity().reason === 'ttl' ? 'La revisión ha caducado.' : 'El contenido cambió tras abrir la revisión.'}</p>
      </Show>
      <Show when={controlState.approvalError}>{err => <p class="ctrl-message ctrl-bad" role="alert">{err().message}</p>}</Show>
    </div>
    <form class="ctrl-code" onSubmit={event => { event.preventDefault(); void controlActions.confirmApproval(p.action); }}>
      <Show when={review() && validity().valid} fallback={<>
        <span class="ctrl-spacer" />
        <ActionButton disabled={p.action.approvalBlocked || controlState.approvalBusy} onClick={() => void controlActions.startApprovalReview(p.action)}>
          {controlState.approvalBusy ? 'Preparando…' : 'Revisar de nuevo'}
        </ActionButton>
      </>}>
        <label>
          <span class="ctrl-code-cells" aria-hidden="true"><For each={[...(review()?.code ?? '')]}>{(char, i) => <span
            classList={{ entered: !!code()[i()], wrong: !!code()[i()] && code()[i()] !== char, cursor: i() === code().length }}>
            {code()[i()] || char}
          </span>}</For></span>
          <input aria-label={`Escribe el código ${review()?.code} para aprobar`} autocomplete="off" spellcheck={false} autocapitalize="characters"
            value={code()} maxLength={review()?.code.length} onInput={e => controlActions.setApprovalCodeInput(e.currentTarget.value.toUpperCase())}
            ref={input => queueMicrotask(() => { if (input.isConnected) input.focus({ preventScroll: true }); })} />
        </label>
        <ActionButton icon="check" kind="main" type="submit"
          disabled={controlState.approvalBusy || code() !== review()?.code}>Aprobar</ActionButton>
      </Show>
      <IconButton icon="close" label="Rechazar" disabled={controlState.approvalBusy} onClick={() => void controlActions.rejectAction(p.action)} />
    </form>
  </>;
}

function Jev() {
  const budget = () => controlState.supervision?.budget;
  const mode = () => controlState.jevState?.modo;
  const used = () => {
    const current = budget();
    return current?.maxBudgetCents ? Math.min(100, 100 * current.spentCents / current.maxBudgetCents) : 0;
  };
  const encargoStatus = (encargo: typeof controlState.encargos[number]) => {
    if (encargo.admissionStatus === 'blocked_budget') return 'Sin presupuesto';
    if (encargo.blockReason) return 'Bloqueado';
    if (controlState.resumedEncargos.includes(encargo.id) && encargo.admissionStatus === 'admitted') return 'Reanudado';
    if (encargo.repairsUsed > 0) return `Reparando, intento ${encargo.repairsUsed} de ${MAX_REPAIRS_BUDGET}`;
    return STEP_STATUS[encargo.status] ?? ({ prepared: 'Preparado', dispatched: 'En marcha' } as Record<string, string>)[encargo.status] ?? encargo.status;
  };
  const sandbox = () => controlState.supervision?.sandbox;
  return <div class="ctrl-body">
    <div class="ctrl-modes" role="radiogroup" aria-label="Modo de Jev">
      <For each={MODES}>{([id, icon, name]) => (
        <button type="button" role="radio" aria-checked={mode() === id} disabled={!mode() || controlState.loading}
          onClick={() => void controlActions.setJevMode(id)}>
          {icon === 'observar' ? <CIcon name={icon} size={20} /> : <PanelIcon name={icon} size={20} />}{name}
        </button>
      )}</For>
    </div>
    <p class="ctrl-mode-description">{MODES.find(([id]) => id === mode())?.[3] ?? 'Selecciona un proyecto para consultar su modo de Jev.'}</p>
    <Show when={mode() && mode() !== 'off'}>
      <Show when={budget()}>{value => <div class="ctrl-budget">
        <span>Gasto del proyecto</span>
        <b>{formatCents(value().spentCents)}</b><span>{value().maxBudgetCents === null ? 'Sin tope' : `de ${formatCents(value().maxBudgetCents!)}`}</span>
        <Show when={value().maxBudgetCents !== null}><progress value={used()} max={100} aria-label="Presupuesto consumido" /></Show>
      </div>}</Show>
      <For each={controlState.encargos}>{encargo => {
        const selected = () => controlState.selectedEncargoId === encargo.id;
        const [expanded, setExpanded] = createSignal(false);
        const steps = () => selected() && controlState.journeySteps.length ? controlState.journeySteps : [];
        const statusByStage = () => {
          const events = controlState.supervision?.recentEvents ?? [];
          const latest = new Map<string, string>();
          for (const event of events) {
            if (event.encargoId === encargo.id && !latest.has(event.stage)) latest.set(event.stage, event.status);
          }
          return [...latest.values()].reverse();
        };
        const knots = () => steps().length ? steps().map(step => step.status) : statusByStage();
        return <article class="ctrl-encargo">
          <div class="ctrl-encargo-head">
            <button type="button" aria-expanded={expanded() && selected()} onClick={() => {
              if (expanded() && selected()) setExpanded(false);
              else { setExpanded(true); void controlActions.selectEncargo(encargo.id); }
            }}>{encargo.userInstruction || `Encargo #${encargo.id}`}</button>
            <span classList={{ 'ctrl-bad': !!encargo.blockReason || encargo.admissionStatus === 'blocked_budget' }}>{encargoStatus(encargo)}</span>
            <Show when={encargo.admissionStatus === 'blocked_budget'}>
              <ActionButton disabled={controlState.budgetBusy} onClick={() => void controlActions.extendBudget(encargo.id)}>Ampliar 5 €</ActionButton>
            </Show>
          </div>
          <div class="ctrl-knots" aria-hidden="true">
            <For each={knots()} fallback={<i data-state={encargo.admissionStatus?.startsWith('blocked_') ? 'failed' : encargo.status === 'dispatched' ? 'running' : encargo.status} />}>
              {status => <i data-state={status.startsWith('blocked_') ? 'failed' : status} />}
            </For>
          </div>
          <Show when={expanded() && selected()}>
            <Show when={encargo.blockReason}><p class="ctrl-message">{encargo.blockReason}</p></Show>
            <Show when={controlState.journeyError}>{err => <p role="alert" class="ctrl-bad">{err().message}</p>}</Show>
            <ol class="ctrl-plan"><For each={steps()}>{step => <li>{step.step} · {STEP_STATUS[step.status] ?? step.status}</li>}</For></ol>
            <Show when={encargo.status !== 'cancelled' && encargo.status !== 'completed'}>
              <ActionButton onClick={() => void controlActions.cancelEncargo(encargo.id)}>Cancelar encargo</ActionButton>
            </Show>
          </Show>
        </article>;
      }}</For>
      <h3 class="ctrl-group-title">Puede usar</h3>
      <div class="ctrl-rows">
        <For each={controlState.integrations.filter(item => ['github', 'coolify', 'cloudflare'].includes(item.id) || item.jevGate !== null)}>{cap => {
          const label = () => INTEGRATION_NAMES[cap.id] ?? cap.id;
          return <Show when={cap.jevGate !== null} fallback={<div class="ctrl-row">
            <PanelIcon name={INTEGRATION_ICONS[cap.id] ?? 'workspace'} size={16} /><span>{label()}</span><small>{cap.health.detail}</small>
          </div>}>
            <button type="button" class="ctrl-row" role="switch" aria-label={label()} aria-checked={cap.jevEnabled}
              disabled={controlState.loading} onClick={() => void controlActions.setIntegrationJevEnabled(cap.id, !cap.jevEnabled)}>
              <PanelIcon name={INTEGRATION_ICONS[cap.id] ?? 'workspace'} size={16} /><span>{label()}</span><Toggle checked={cap.jevEnabled} />
            </button>
          </Show>;
        }}</For>
        <Show when={!controlState.integrations.some(cap => cap.id === 'sandbox' && cap.jevGate !== null)}>
          <div class="ctrl-row"><Icon name="contenedores" size={16} /><span>Contenedores aislados</span><small>{formatSandboxSummary(sandbox())}</small></div>
        </Show>
      </div>
    </Show>
  </div>;
}

function QaPermissions() {
  const [now, setNow] = createSignal(Date.now());
  const [kind, setKind] = createSignal<typeof QA_ACTIONS[number][0]>('click');
  const [menu, setMenu] = createSignal(false);
  const [selector, setSelector] = createSignal('');
  const [value, setValue] = createSignal('');
  const [reason, setReason] = createSignal('');
  const qa = activeQa;
  const command = () => qaMutationCommand(kind(), selector(), value());
  const sessionId = () => qa()?.session.id;
  const timer = setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(timer));
  createEffect(() => {
    sessionId();
    setSelector(''); setValue(''); setReason(''); setMenu(false);
  });
  const control = () => qa()?.session.status;
  const newGrantDisabled = () => control() !== 'running' || globallyPaused() || controlState.qaBusy;
  const origin = () => qa()?.session.allowlist[0] ?? '';
  const shownOrigin = () => origin().replace(/^https?:\/\//, '');
  const inputStyle = (text: string, placeholder: string) => ({ width: `${Math.max(6, (text || placeholder).length + 1)}ch` });
  return <>
    <div class="ctrl-body">
      <Show when={qa()} fallback={<h2 class="ctrl-title">Sin pruebas en marcha</h2>}>
        {test => <>
          <div class="ctrl-qa-head">
            <h2 class="ctrl-title">Permisos<Show when={test().step > 0}><small>paso {test().step}</small></Show></h2>
            <div class="ctrl-qa-tools">
              <Show when={control() !== 'paused'}><IconButton icon={control() === 'user_control' ? 'play' : 'pointer'}
                label={control() === 'user_control' ? 'Devolver el control' : 'Tomar el control'} disabled={controlState.qaBusy}
                onClick={() => void controlActions.controlQaSession(control() === 'user_control' ? 'resume' : 'take_control')} /></Show>
              <Show when={control() !== 'user_control'}><IconButton icon={control() === 'paused' ? 'play' : 'pause'}
                label={control() === 'paused' ? 'Reanudar prueba' : 'Pausar prueba'} disabled={controlState.qaBusy}
                onClick={() => void controlActions.controlQaSession(control() === 'paused' ? 'resume' : 'pause')} /></Show>
              <IconButton icon="stop" label="Detener la prueba" disabled={controlState.qaBusy} onClick={() => void controlActions.controlQaSession('stop')} />
            </div>
          </div>
          <div class="ctrl-rows">
            <For each={liveQaGrants(now())}>{grant => <div class="ctrl-row">
              {grant.mutation ? <PanelIcon name="pointer" size={16} /> : <CIcon name="observar" size={16} />}
              <span>{grant.actionSummary}</span><small>{formatCountdown(grant.expiresAt * 1000 - now())}</small>
              <IconButton icon="close" label={`Retirar ${grant.actionSummary}`} disabled={controlState.qaBusy} onClick={() => void controlActions.revokeQaGrant(grant)} />
            </div>}</For>
          </div>
        </>}
      </Show>
      <Show when={controlState.qaError}>{err => <p class="ctrl-message ctrl-bad" role="alert">{err().message}</p>}</Show>
    </div>
    <Show when={qa()}>
      <form class="ctrl-qa-form" onSubmit={async event => {
        event.preventDefault();
        const cmd = command(), id = sessionId();
        if (cmd && await controlActions.grantQaMutation(cmd, reason()) && sessionId() === id) {
          setSelector(''); setValue(''); setReason('');
        }
      }}>
        <Show when={origin().startsWith('http:')}>
          <div class="ctrl-phrase">
            Dejar <span class="ctrl-qa-action"><button type="button" aria-expanded={menu()} onClick={() => setMenu(!menu())} disabled={newGrantDisabled()}>
              {QA_ACTIONS.find(([id]) => id === kind())?.[1]}
            </button>
              <Show when={menu()}><span class="ctrl-action-list">
                <For each={QA_ACTIONS}>{([id, label]) => <button type="button" aria-pressed={kind() === id} onClick={() => {
                  setKind(id); setMenu(false); setValue('');
                }}>{label}</button>}</For>
              </span></Show>
            </span> en <input aria-label="Selector CSS" placeholder=".elemento" required value={selector()} style={inputStyle(selector(), '.elemento')}
              spellcheck={false} onInput={e => setSelector(e.currentTarget.value)} />
            <Show when={kind() !== 'click'}> {kind() === 'drag' ? 'hasta' : 'con el valor'}{' '}
              <input aria-label={kind() === 'drag' ? 'Selector de destino' : 'Valor'} placeholder={kind() === 'drag' ? '.destino' : 'valor'}
                required={kind() === 'drag'} value={value()} style={inputStyle(value(), 'valor')} spellcheck={false} onInput={e => setValue(e.currentTarget.value)} />
            </Show>
            {' '}de <span class="ctrl-origin" title={origin()}>{shownOrigin()}</span> una vez, porque{' '}
            <input aria-label="Motivo" placeholder="motivo" required value={reason()} style={inputStyle(reason(), 'motivo')} onInput={e => setReason(e.currentTarget.value)} />
          </div>
        </Show>
        <div class="ctrl-toolbar ctrl-qa-bottom">
          <ActionButton icon="globe" title="Solo lectura, durante 5 minutos" disabled={newGrantDisabled() || !canGrantPublicQa(qa()?.session)}
            onClick={() => void controlActions.grantQaPublicOrigin()}>Dejar ver webs públicas</ActionButton>
          <span class="ctrl-spacer" />
          <Show when={origin().startsWith('http:')}>
            <ActionButton type="submit" kind="main" disabled={newGrantDisabled() || !command() || !reason().trim()}>Permitir</ActionButton>
          </Show>
        </div>
      </form>
    </Show>
  </>;
}
