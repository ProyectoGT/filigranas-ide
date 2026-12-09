// Barra del compositor: proveedor y modelo, razonamiento y permisos. Funciona con y sin sesión abierta.
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { appActions, appState } from '../../app/store';
import { EXECUTION_PROVIDERS, type ExecutionProvider } from '../../providers';
import * as cfg from '../data/sessionConfig';
import type { App } from '../store';
import { Icon } from './Icon';

type Menu = 'model' | 'effort' | 'perm';

export function SessionBar(p: { app: App; compact?: boolean }) {
  const a = p.app;
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const [view, setView] = createSignal<string | null>(null);
  const [armed, setArmed] = createSignal(false);
  let root!: HTMLDivElement;
  const sid = () => (a.session() ? a.sessionId()! : null);
  const engine = () => (sid() ? appState.sessions[sid()!]?.engine ?? 'claude' : cfg.next.engine);
  const shown = () => view() ?? engine();
  const perm = () => cfg.PERMS.find(x => x[0] === cfg.permOf(sid())) ?? cfg.PERMS[1];
  const connected = (id: string) => appState.providersHealth.find(h => h.id === id)?.connected;
  const close = () => { setMenu(null); setView(null); setArmed(false); };
  const toggle = (m: Menu) => {
    if (menu() === m) return close();
    close(); setMenu(m);
    if (m === 'model') void cfg.loadModels(sid(), engine());
  };
  createEffect(on([sid, () => appState.activeProject], () => { close(); void cfg.syncBar(sid()); }));
  onMount(() => {
    const out = (e: PointerEvent) => { if (menu() && !root.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && menu()) { e.stopImmediatePropagation(); close(); } };
    addEventListener('pointerdown', out, true); addEventListener('keydown', key, true);
    onCleanup(() => { removeEventListener('pointerdown', out, true); removeEventListener('keydown', key, true); });
  });
  const pickEngine = (id: ExecutionProvider) => {
    setView(id);
    if (!sid()) { cfg.setNextChoice({ engine: id }); void cfg.loadModels(null, id); }
  };
  const openAndList = async () => {
    const made = await cfg.createConfigured(); if (!made) return;
    setMenu('model'); await cfg.loadModels(made.sid, engine());
  };
  const pickPerm = (m: cfg.PermMode) => {
    // Ampliar a control total pide un segundo clic.
    if (m === 'full' && cfg.permOf(sid()) !== 'full' && !armed()) { setArmed(true); return; }
    void cfg.pickPerm(sid(), m); close();
  };

  return (
    <div class="sbar" ref={root}>
      <button class="sb sb-model" classList={{ on: menu() === 'model' }} aria-haspopup="dialog" aria-expanded={menu() === 'model'} title="Proveedor y modelo" onClick={() => toggle('model')}>
        <b>{cfg.engineLabel(engine())}</b><span>{cfg.modelLabel(sid(), engine())}</span><Icon name="chevron" size={12} /></button>
      <button class="sb sb-effort" classList={{ on: menu() === 'effort' }} aria-haspopup="dialog" aria-expanded={menu() === 'effort'} title="Nivel de razonamiento" onClick={() => toggle('effort')}>
        <Icon name="sparkle" size={13} /><span>{cfg.effortOf(sid())}</span><Icon name="chevron" size={12} /></button>
      <button class="sb sb-perm" classList={{ on: menu() === 'perm', wide: perm()[0] === 'full' }} aria-haspopup="dialog" aria-expanded={menu() === 'perm'} title="Permisos del agente" onClick={() => toggle('perm')}>
        <Icon name="shield" size={13} /><span>{perm()[1]}</span><Icon name="chevron" size={12} /></button>
      <span class="grow" />
      <Show when={!p.compact && a.project()?.branch}><span class="sb-branch mono" title={a.project()?.path}><Icon name="branch" size={12} /><i>{a.project()!.branch}</i></span></Show>

      <Show when={menu()}>
        <div class={'sb-menu m-' + menu()} role="dialog" aria-label={menu() === 'model' ? 'Proveedor y modelo' : menu() === 'effort' ? 'Razonamiento' : 'Permisos'}>
          <Show when={menu() === 'model'}>
            <div class="seg-mini sb-engines"><For each={EXECUTION_PROVIDERS}>{e => (
              <button classList={{ on: shown() === e.value }} onClick={() => pickEngine(e.value)}>{e.label}</button>)}</For></div>
            <Show when={connected(shown()) === false}><p class="sb-note bad">{cfg.engineLabel(shown())} no está conectado. Compruébalo en Ajustes › Modelos.</p></Show>
            <Show when={!sid() || shown() === engine()} fallback={
              <div class="sb-note"><p>Esta conversación usa {cfg.engineLabel(engine())}. Puedes continuarla en otra sesión con {cfg.engineLabel(shown())}.</p>
                <button class="btn solid sm" onClick={() => { const id = sid()!, to = shown(); close(); void appActions.handoffSession(id, to); }}>Continuar con {cfg.engineLabel(shown())}</button></div>}>
              <ul class="sb-list">
                <Show when={shown() !== 'agy' || !sid()}><li><button classList={{ on: !cfg.modelOf(sid()) }} onClick={() => { void cfg.pickModel(sid(), shown(), null); close(); }}><b>Modelo predeterminado</b><span>El que tenga configurado {cfg.engineLabel(shown())}</span></button></li></Show>
                <For each={cfg.modelsOf(shown())}>{m => <li><button classList={{ on: cfg.modelOf(sid()) === m.id }} onClick={() => { void cfg.pickModel(sid(), shown(), m.id); close(); }}><b>{m.label}</b></button></li>}</For>
              </ul>
              <Show when={cfg.ui.loading}><p class="sb-note">Consultando los modelos…</p></Show>
              <Show when={!cfg.ui.loading && !cfg.modelsOf(shown()).length}><div class="sb-note"><Show when={!sid() && shown() !== 'agy'} fallback="El proveedor no ha publicado más modelos.">
                <p>{cfg.engineLabel(shown())} publica sus modelos al abrir una conversación.</p>
                <button class="btn solid sm" onClick={() => void openAndList()}>Abrir conversación y ver modelos</button></Show></div></Show>
            </Show>
          </Show>
          <Show when={menu() === 'effort'}>
            <ul class="sb-list"><For each={cfg.effortsOf(sid(), engine())}>{e => <li><button classList={{ on: cfg.effortOf(sid()) === e }} onClick={() => { cfg.pickEffort(sid(), e); close(); }}><b>{e}</b></button></li>}</For></ul>
          </Show>
          <Show when={menu() === 'perm'}>
            <ul class="sb-list"><For each={cfg.PERMS}>{([m, l, d]) => <li><button classList={{ on: cfg.permOf(sid()) === m }} onClick={() => pickPerm(m)}><b>{m === 'full' && armed() ? 'Pulsa otra vez para confirmar' : l}</b><span>{d}</span></button></li>}</For></ul>
          </Show>
        </div>
      </Show>
    </div>
  );
}
