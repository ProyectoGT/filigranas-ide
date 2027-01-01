// Larry · Commits: la propuesta se ve entera antes de aplicarla y publicar sube la rama tras confirmar el código revisado.
import { For, Show, createEffect, createSignal, on, onCleanup } from 'solid-js';
import type { App } from '../store';
import type { RevisionPush } from '../data/backend';
import { appActions, appState } from '../../app/store';
import { Icon } from '../ui/Icon';

export function LarryCommits(p: { app: App }) {
  const a = p.app;
  const [busy, setBusy] = createSignal<'proponer' | 'aplicar' | 'revisar' | 'publicar' | null>(null);
  const [push, setPush] = createSignal<RevisionPush | null>(null);
  const [typed, setTyped] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  let turno = 0;

  const locales = () => a.w.commits.filter(c => c.state === 'local').length;
  const plan = () => (a.real ? appState.larryPlan : null);
  const rama = () => a.w.git?.branch || 'la rama actual';
  const sinUpstream = () => !!a.w.git && !a.w.git.upstream;

  const cancelar = () => {
    turno++;
    const actual = push();
    setPush(null); setTyped(''); setError(null);
    if (actual) void actual.cancelar();
  };
  // Una revisión de otro proyecto no se confirma aquí.
  createEffect(on(() => a.projectId(), () => { cancelar(); setBusy(null); }, { defer: true }));
  onCleanup(cancelar);

  const hacer = async (que: 'proponer' | 'aplicar', fn?: () => Promise<void>) => {
    if (busy() || !fn) return;
    const mio = turno;
    setBusy(que);
    try { await fn(); }
    catch (e) { a.toast({ tone: 'bad', title: 'Larry no pudo terminar', detail: String(e) }); }
    finally { if (mio === turno) setBusy(null); }
  };
  const revisar = async () => {
    if (busy() || !a.api.larryPublicar) return;
    const mio = ++turno;
    setBusy('revisar'); setError(null);
    try {
      const r = await a.api.larryPublicar();
      if (mio !== turno) { void r.cancelar(); return; }
      setTyped(''); setPush(r);
    } catch (e) { if (mio === turno) setError(String(e)); }
    finally { if (mio === turno) setBusy(null); }
  };
  const publicar = async () => {
    const r = push();
    if (!r || busy() || typed().trim() !== r.code) return;
    const mio = ++turno, codigo = typed().trim();
    setBusy('publicar'); setPush(null); setTyped('');
    try {
      const hecho = await r.confirmar(codigo);
      a.toast({ tone: 'ok', title: 'Commits publicados', detail: hecho });
    } catch (e) {
      if (mio === turno) setError(String(e));
      else a.toast({ tone: 'bad', title: 'No se pudo publicar', detail: String(e) });
    } finally { if (mio === turno) setBusy(null); }
  };

  return (
    <div class="commits">
      <For each={a.w.commits} fallback={<p class="quiet">Sin commits.</p>}>{c => <div class="commit" classList={{ local: c.state === 'local' }}><code>{c.sha}</code><b>{c.msg}</b><Show when={a.real} fallback={<><span>{c.files} archivos</span><span class="diff"><b>+{c.add}</b> <i>−{c.del}</i></span></>}><span>{(c as any).author}</span></Show><em>{c.state === 'local' ? 'local' : 'publicado'}</em></div>}</For>
      <Show when={plan()}>{pl => (
        <section class="pr-publish" data-larry-plan aria-label="Propuesta de commits">
          <h4>Propuesta para {pl().branch}{pl().head && ` · ${pl().head?.slice(0, 7)}`}</h4>
          <Show when={pl().notes}><p class="quiet">{pl().notes}</p></Show>
          <For each={pl().commits} fallback={<p class="quiet">Larry no encontró cambios que agrupar.</p>}>{(c, i) => (
            <div class="set-row form" data-larry-commit>
              <input aria-label={`Mensaje del commit ${i() + 1}`} value={c.message} disabled={busy() === 'aplicar'} onInput={e => appActions.editLarryMessage(i(), e.currentTarget.value)} />
              <For each={c.files}>{f => <span class="quiet mono" style={{ display: 'block' }}>{f}</span>}</For>
            </div>
          )}</For>
          <div class="row">
            <button class="btn quiet" disabled={!!busy()} onClick={() => appActions.discardLarryPlan()}>Descartar</button>
            <button class="btn solid" disabled={!!busy() || !pl().commits.length || pl().commits.some(c => !c.message.trim())} onClick={() => void hacer('aplicar', a.api.larryApply && (() => a.api.larryApply!()))}>
              {busy() === 'aplicar' ? 'Creando commits…' : `Crear ${pl().commits.length} commit${pl().commits.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </section>
      )}</Show>
      <Show when={error()}><div class="callout bad" role="alert"><Icon name="alert" size={16} /><div><strong>No se pudo publicar</strong><span>{error()}</span></div></div></Show>
      <Show when={push()} fallback={
        <div class="row">
          <button class="btn quiet" disabled={!!busy()} onClick={() => void hacer('proponer', a.api.larryPropose && (() => a.api.larryPropose!()))}>{busy() === 'proponer' ? 'Agrupando…' : plan() ? 'Pedir otra propuesta' : 'Pedir a Larry que agrupe'}</button>
          <button class="btn solid" disabled={!!busy() || !a.api.larryPublicar || !a.w.git?.branch || (!locales() && !sinUpstream())}
            title={!a.api.larryPublicar ? 'No disponible con los datos de ejemplo' : !locales() && !sinUpstream() ? 'No hay commits locales por publicar' : undefined}
            onClick={() => void revisar()}>{busy() === 'revisar' ? 'Preparando la revisión…' : busy() === 'publicar' ? 'Publicando…' : 'Publicar…'}</button>
        </div>}>{r => (
        <div class="callout perm" data-larry-push><Icon name="shield" size={16} />
          <div><strong>{locales() ? `Publicar ${locales()} commit${locales() === 1 ? '' : 's'} en ${rama()}` : `Publicar ${rama()}`}</strong><span>{r().message}</span>
            <span>Escribe <code>{r().code}</code> para confirmar</span></div>
          <div class="set-row form"><input aria-label="Código de confirmación" value={typed()} autocomplete="off" spellcheck={false} onInput={e => setTyped(e.currentTarget.value)} /></div>
          <div class="perm-actions"><button class="btn quiet" onClick={cancelar}>Cancelar</button><button class="btn solid" disabled={typed().trim() !== r().code} onClick={() => void publicar()}>Publicar</button></div>
        </div>)}</Show>
    </div>
  );
}
