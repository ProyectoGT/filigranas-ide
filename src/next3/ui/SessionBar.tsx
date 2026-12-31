// Junto al título: un menú con proveedor, modelo y razonamiento, y otro con los permisos.
// Funciona con y sin sesión abierta.
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { appActions, appState } from '../../app/store';
import { EXECUTION_PROVIDERS, type ExecutionProvider } from '../../providers';
import * as cfg from '../data/sessionConfig';
import type { App } from '../store';
import { Icon } from './Icon';

type Menu = 'model' | 'perm';
const ESCUDO: Record<cfg.PermMode, string> = { readonly: 'perm-readonly', ask: 'perm-ask', auto: 'perm-auto', full: 'perm-full' };

export function SessionBar(p: { app: App; compact?: boolean; sessionId?: string | null; top?: boolean }) {
  const a = p.app;
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const [view, setView] = createSignal<string | null>(null);
  const [armed, setArmed] = createSignal(false);
  let root!: HTMLDivElement;
  const sid = () => (p.sessionId !== undefined ? (p.sessionId || null) : (a.session() ? a.sessionId()! : null));
  const engine = () => (sid() ? appState.sessions[sid()!]?.engine ?? 'claude' : cfg.next.engine);
  const shown = () => view() ?? engine();
  const perm = () => cfg.PERMS.find(x => x[0] === cfg.permOf(sid())) ?? cfg.PERMS[1];
  const connected = (id: string) => cfg.providerHealthOf(id)?.connected;
  const modelUnavailable = () => cfg.isModelUnavailable(sid(), engine());
  const shownModelUnavailable = () => (!sid() || shown() === engine()) && cfg.isModelUnavailable(sid(), shown());
  const effortUnavailable = () => cfg.isEffortUnavailable(sid(), engine());
  const efforts = () => cfg.effortsOf(sid(), engine());
  const effort = () => cfg.effortOf(sid(), engine());
  // La barra de pasos solo vale para la escala conocida; lo que publique el proveedor con otros nombres va en lista.
  const scale = () => efforts().length > 1 && efforts().every(e => cfg.EFFORTS.includes(e));
  const step = () => efforts().indexOf(effort());
  const minus = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
  // Con un modelo elegido se dice el modelo; con el predeterminado, el proveedor.
  const model = () => {
    const nombre = cfg.modelLabel(sid(), engine());
    return cfg.modelOf(sid()) || modelUnavailable() || nombre === 'Desconocido' ? nombre : cfg.engineLabel(engine());
  };
  const rotulo = () => (model() === effort() ? model() : `${model()} · ${effort()}`);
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
    <div class="sbar" classList={{ 'sb-top': !!p.top }} ref={root}>
      <button class="sb sb-model" classList={{ on: menu() === 'model', bad: modelUnavailable() || effortUnavailable() }} aria-haspopup="dialog" aria-expanded={menu() === 'model'}
        data-n={`${cfg.engineLabel(engine())} · ${cfg.modelLabel(sid(), engine())} · razonamiento ${minus(effort())}`} aria-label={`Modelo: ${cfg.engineLabel(engine())}, ${cfg.modelLabel(sid(), engine())}, razonamiento ${minus(effort())}`} onClick={() => toggle('model')}>
        <Icon name="sparkle" size={14} /><span>{rotulo()}</span></button>
      <button class="sb sb-perm" classList={{ on: menu() === 'perm', wide: perm()[0] === 'full' }} aria-haspopup="dialog" aria-expanded={menu() === 'perm'}
        data-n={`Permisos: ${minus(perm()[1])}`} aria-label={`Permisos: ${perm()[1]}`} onClick={() => toggle('perm')}>
        <Icon name={ESCUDO[perm()[0]]} size={15} /></button>

      <Show when={menu()}>
        <div class={'sb-menu m-' + menu()} role="dialog" aria-label={menu() === 'model' ? 'Proveedor, modelo y razonamiento' : 'Permisos'}>
          <Show when={menu() === 'model'}>
            <div class="sb-engines"><For each={EXECUTION_PROVIDERS}>{e => (
              <button classList={{ on: shown() === e.value }} aria-pressed={shown() === e.value} onClick={() => pickEngine(e.value)}>{e.label}</button>)}</For></div>
            <Show when={connected(shown()) === false}><p class="sb-note bad">{cfg.engineLabel(shown())} no está conectado. Compruébalo en Ajustes › Modelos.</p></Show>
            <Show when={!cfg.supportsImages(shown())}><p class="sb-note">OpenCode no admite adjuntos de imagen todavía; usa texto o archivos.</p></Show>
            <Show when={shownModelUnavailable()}><p class="sb-note bad">El modelo guardado ya no está disponible en {cfg.engineLabel(shown())}. Elige otro para continuar la conversación.</p></Show>
            <Show when={!sid() || shown() === engine()} fallback={
              <div class="sb-note"><p>Esta conversación usa {cfg.engineLabel(engine())}. Puedes continuarla en otra sesión con {cfg.engineLabel(shown())}.</p>
                <button class="btn solid sm" onClick={() => { const id = sid()!, to = shown(); close(); void appActions.handoffSession(id, to); }}>Continuar con {cfg.engineLabel(shown())}</button></div>}>
              <ul class="sb-list">
                <Show when={(shown() !== 'agy' && shown() !== 'opencode') || !sid()}><li><button classList={{ on: !cfg.modelOf(sid()) }} data-n={`El que tenga configurado ${cfg.engineLabel(shown())}`} onClick={() => { void cfg.pickModel(sid(), shown(), null); close(); }}><b>Modelo predeterminado</b><Icon name="check" size={14} /></button></li></Show>
                <For each={cfg.modelsOf(shown())}>{m => <li><button classList={{ on: cfg.modelOf(sid()) === m.id }} onClick={() => { void cfg.pickModel(sid(), shown(), m.id); close(); }}><b>{m.label}</b><Icon name="check" size={14} /></button></li>}</For>
              </ul>
              <Show when={cfg.ui.loading}><p class="sb-note">Consultando los modelos…</p></Show>
              <Show when={!cfg.ui.loading && !cfg.modelsOf(shown()).length}><div class="sb-note">
                <Show when={shown() === 'opencode'} fallback={
                  <Show when={!sid() && shown() !== 'agy'} fallback="El proveedor no ha publicado más modelos.">
                    <p>{cfg.engineLabel(shown())} publica sus modelos al abrir una conversación.</p>
                    <button class="btn solid sm" onClick={() => void openAndList()}>Abrir conversación y ver modelos</button>
                  </Show>
                }>
                  <p>OpenCode no ha devuelto modelos disponibles.</p>
                  <button class="btn solid sm" onClick={() => void cfg.loadModels(sid(), 'opencode', true)}>Reintentar consulta</button>
                </Show>
              </div></Show>
              <div class="sb-effort" data-effort={effort()}>
                <Show when={effortUnavailable()}><p class="sb-note bad">La variante elegida no está disponible para este modelo.</p></Show>
                <p class="sb-et">Razonamiento {minus(effort())}</p>
                <Show when={scale()} fallback={
                  <ul class="sb-variants"><For each={efforts()}>{e => <li><button classList={{ on: effort() === e }} data-effort-option={e} onClick={() => void cfg.pickEffort(sid(), e)}>{e}</button></li>}</For></ul>}>
                  <div class="sb-steps" role="group" aria-label="Nivel de razonamiento"><For each={efforts()}>{(e, i) => (
                    <button classList={{ on: i() <= step() }} data-effort-option={e} data-n={e} aria-label={e} aria-pressed={effort() === e} onClick={() => void cfg.pickEffort(sid(), e)}><i /></button>)}</For></div>
                </Show>
                <Show when={engine() === 'opencode' && !efforts().length}><p class="sb-note">Variantes desconocidas para este modelo hasta consultarlo en OpenCode.</p></Show>
              </div>
            </Show>
          </Show>
          <Show when={menu() === 'perm'}>
            <ul class="sb-list"><For each={cfg.PERMS}>{([m, l, d]) => <li><button classList={{ on: cfg.permOf(sid()) === m, armed: m === 'full' && armed() }} data-perm={m} data-n={d} aria-describedby={'sb-d-' + m} onClick={() => pickPerm(m)}><Icon name={ESCUDO[m]} size={15} /><b>{m === 'full' && armed() ? 'Pulsa otra vez para confirmar' : l}</b><span class="mv-sr" id={'sb-d-' + m}>{d}</span><Icon name="check" size={14} /></button></li>}</For></ul>
          </Show>
        </div>
      </Show>
    </div>
  );
}
