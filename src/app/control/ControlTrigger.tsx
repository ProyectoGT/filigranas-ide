// Acceso permanente en la barra de título al kill-switch global y a la superficie de control H4.9.
import { Show, createEffect, onMount, type Component } from 'solid-js';
import { appState } from '../store';
import { Icon } from '../components/Icons';
import { controlActions, controlState } from './controlStore';
import './control.css';

export const ControlTrigger: Component = () => {
  onMount(() => {
    void controlActions.refresh(appState.activeProject);
  });

  createEffect(() => {
    controlActions.setProject(appState.activeProject);
  });

  const isPaused = () => controlState.automationStatus?.globalPaused === true;
  const hasStopFailure = () =>
    controlState.killSwitchReport?.items.some((i) => i.state === 'failed' || i.state === 'unconfirmed') ?? false;
  const pendingApprovalsCount = () =>
    controlState.actions.filter((a) => a.status === 'reserved' && a.needsApproval).length;
  const uncertainCount = () =>
    controlState.actions.filter((a) => a.status === 'uncertain').length;
  const attentionCount = () => pendingApprovalsCount() + uncertainCount();

  const dotClass = () => {
    if (controlState.error || hasStopFailure() || isPaused()) return 'bad';
    if (attentionCount() > 0) return 'warn';
    if (controlState.automationStatus) return 'ok';
    return '';
  };

  return (
    <div class="ctrl-tb-group" role="group" aria-label="Control de automatizaciones">
      <Show when={!isPaused()}>
        <button
          type="button"
          class="ctrl-tb-stop"
          disabled={controlState.killSwitchBusy}
          aria-label="Parar todas las automatizaciones ahora"
          title="Kill-switch global: parar todas las automatizaciones con una acción"
          data-testid="control-killswitch-quick"
          onClick={() => void controlActions.triggerEmergencyStop(appState.activeProject)}
        >
          <Icon name="halt" size={13} />
          <span>{controlState.killSwitchBusy ? 'Parando...' : 'Parar'}</span>
        </button>
      </Show>

      <button
        id="control-surface-trigger"
        type="button"
        class={`ctrl-tb-btn ${controlState.open ? 'on' : ''} ${isPaused() ? 'paused' : ''}`}
        aria-expanded={controlState.open}
        aria-controls="filigranas-control-surface"
        aria-label={isPaused() ? 'Control: automatizaciones pausadas' : 'Abrir superficie de control'}
        title="Superficie de control: kill-switch, supervisión de Jev y aprobaciones (⌘⇧X)"
        data-testid="control-surface-trigger"
        onClick={() => controlActions.toggle(appState.activeProject)}
      >
        <span class={`ctrl-dot ${dotClass()}`} aria-hidden="true" />
        <Icon name="shield" size={14} />
        <span>{isPaused() ? 'Pausado' : 'Control'}</span>
        <Show when={attentionCount() > 0}>
          <span class="ctrl-tb-count" aria-label={`${attentionCount()} pendientes`}>
            {attentionCount()}
          </span>
        </Show>
      </button>
    </div>
  );
};
