// Cuenta de GitHub (código de dispositivo de GitHub CLI) y configuración de Jev.
import { For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { githubLogin, jev, type GithubAccount, type GithubLoginStatus, type JevSettings, type JevStatus, type JevUsage } from '../../ipc';
import { appActions } from '../../app/store';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function GithubCuenta() {
  const [account, setAccount] = createSignal<GithubAccount | null | undefined>();
  const [login, setLogin] = createSignal<GithubLoginStatus | null>(null);
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [armed, setArmed] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined, alive = true;
  const code = () => { const l = login(); return l?.state === 'waiting' ? l.code : null; };
  const waiting = () => login()?.state === 'waiting';

  const load = async () => { try { setAccount(await githubLogin.account()); } catch (e) { setAccount(null); setError(msg(e)); } };
  const follow = (s: GithubLoginStatus | null) => {
    if (!alive) return;
    setLogin(s);
    clearTimeout(timer);
    if (s?.state === 'waiting') timer = setTimeout(() => void githubLogin.status().then(n => { if (waiting()) follow(n); }, e => { setError(msg(e)); setLogin(null); }), 1500);
    else if (s?.state === 'error') setError(s.message);
    else if (s?.state === 'complete') { setLogin(null); void load().then(() => { if (account()) appActions.pushToast(`GitHub conectado como @${account()!.login}`, 'ok'); }); }
  };
  onMount(() => {
    void load();
    // Si el inicio de sesión seguía en marcha al salir de Ajustes, se retoma con su código.
    void githubLogin.status().then(s => { if (s?.state === 'waiting') follow(s); }, () => {});
  });
  onCleanup(() => { alive = false; clearTimeout(timer); });
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(msg(e)); } finally { setBusy(false); } };
  const logout = (name: string) => {
    if (!armed()) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
    setArmed(false);
    void act(async () => { await githubLogin.logout(name); await load(); });
  };

  return (
    <div class="acct">
      <div class="acct-row">
        <Show when={account()} fallback={<div><b>GitHub</b><span>{account() === undefined ? 'Comprobando la cuenta…' : 'Conecta tu cuenta para publicar ramas, ver pull requests y sus comprobaciones.'}</span></div>}>{c => <>
          <img src={c().avatarUrl} alt="" width={36} height={36} referrerpolicy="no-referrer" />
          <div><b>{c().name ?? c().login}</b><span>@{c().login} · conectado mediante GitHub CLI</span></div></>}</Show>
        <span class="grow" />
        <Show when={account()} fallback={<Show when={!waiting()}><button class="btn solid" disabled={busy() || account() === undefined} onClick={() => void act(async () => follow(await githubLogin.start()))}>{busy() ? 'Pidiendo código…' : 'Conectar GitHub'}</button></Show>}>{c => <>
          <button class="btn quiet" onClick={() => void act(() => githubLogin.profile(c().login))}>Ver perfil</button>
          <button class="btn quiet" classList={{ danger: armed() }} disabled={busy()} title="Cierra la sesión de GitHub CLI en este equipo" onClick={() => logout(c().login)}>{armed() ? 'Confirmar cierre' : 'Cerrar sesión'}</button></>}</Show>
      </div>
      <Show when={waiting()}>
        <div class="gh-code">
          <Show when={code()} fallback={<p class="quiet">Pidiendo el código a GitHub…</p>}>{c => <>
            <p>Copia este código, abre GitHub y pégalo para autorizar.</p>
            <output aria-label="Código de GitHub">{c()}</output>
            <div class="row">
              <button class="btn quiet" onClick={() => void navigator.clipboard.writeText(c()).then(() => appActions.pushToast('Código copiado', 'ok'), () => setError('No se pudo copiar. Selecciona el código a mano.'))}>Copiar código</button>
              <button class="btn solid" onClick={() => void act(() => githubLogin.open())}>Abrir GitHub</button>
            </div>
            <p class="quiet" role="status">Esperando tu autorización…</p></>}</Show>
          <button class="btn quiet sm" onClick={() => void act(async () => { await githubLogin.cancel(); follow(null); })}>Cancelar</button>
        </div>
      </Show>
      <Show when={error()}><p class="card-err" role="alert">{error()}</p></Show>
    </div>
  );
}

export function JevAjustes() {
  const [st, setSt] = createSignal<JevStatus | null>(null);
  const [usage, setUsage] = createSignal<JevUsage | null>(null);
  const [key, setKey] = createSignal('');
  const [mode, setMode] = createSignal<JevSettings['mode']>('local');
  const [policy, setPolicy] = createSignal<JevSettings['policy']>('balanced');
  const [secs, setSecs] = createSignal(3);
  const [light, setLight] = createSignal('');
  const [consent, setConsent] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [note, setNote] = createSignal<{ ok: boolean; text: string } | null>(null);
  const adopt = (s: JevStatus) => { setSt(s); setMode(s.settings.mode); setPolicy(s.settings.policy); setSecs(s.settings.timeoutSecs); setLight(s.settings.lightModel ?? ''); };
  const act = async (fn: () => Promise<{ ok: boolean; text: string }>) => { setBusy(true); setNote(null); try { setNote(await fn()); } catch (e) { setNote({ ok: false, text: msg(e) }); } finally { setBusy(false); } };
  onMount(() => { void jev.status().then(adopt, e => setNote({ ok: false, text: msg(e) })); void jev.usage().then(setUsage, () => {}); });
  const hasKey = () => st()?.credential === 'available';
  const remote = () => mode() !== 'local';

  const saveKey = (e: Event) => {
    e.preventDefault();
    const k = key().trim(); if (!k) return;
    setKey('');
    void act(async () => { await jev.setCredential(k); setSt(await jev.status()); return { ok: true, text: 'Clave guardada. Prueba la conexión para comprobarla.' }; });
  };
  const save = () => void act(async () => {
    adopt(await jev.configure({ mode: mode(), policy: policy(), timeoutSecs: secs(), lightModel: light() || null, consent: remote() && consent() }));
    setConsent(false); void appActions.loadProvidersAndJev();
    return { ok: true, text: mode() === 'active' ? 'Jev activado' : mode() === 'shadow' ? 'Jev en observación' : 'Guardado. Jev desactivado; se aplica la política local.' };
  });

  return (
    <Show when={st()} fallback={<p class={note() ? 'card-err' : 'quiet'}>{note()?.text ?? 'Cargando…'}</p>}>{s => <>
      <p class="quiet">Opcional. Jev elige proveedor y razonamiento para las tareas automáticas. Desactivado, Filigranas usa la política local.</p>
      <div class="set-rows">
        <div class="set-row"><div><b>Estado</b><span>{s().settings.mode === 'active' ? 'Activo' : s().settings.mode === 'shadow' ? 'Solo observa' : 'Desactivado'}{s().settings.model ? ' · ' + s().settings.model : ''}{usage()?.tokens ? ` · ${usage()!.tokens.toLocaleString('es')} tokens usados` : ''}</span></div></div>
        <Show when={s().supported} fallback={<p class="quiet">Este sistema no tiene un almacén de credenciales compatible con Jev.</p>}>
          <form class="set-row form" onSubmit={saveKey}>
            <div><b>Clave de TypeSafe</b><span>{hasKey() ? 'Guardada en el almacén seguro del sistema' : 'Sin configurar. Se guarda en el almacén seguro del sistema.'}</span></div>
            <input type="password" autocomplete="off" spellcheck={false} aria-label="Clave de TypeSafe" placeholder={hasKey() ? 'Sustituir clave' : 'Pega tu clave'} value={key()} onInput={e => setKey(e.currentTarget.value)} />
            <button class="btn solid" type="submit" disabled={busy() || !key().trim()}>Guardar clave</button>
            <button class="btn quiet" type="button" disabled={busy() || !hasKey()} onClick={() => void act(async () => { const r = await jev.testConnection(); return r.authenticated ? { ok: true, text: `Conexión correcta · ${r.model ?? 'sin modelo compatible'} · ${r.durationMs} ms` } : { ok: false, text: `Conexión fallida · ${r.error ?? 'sin detalle'}` }; })}>Probar conexión</button>
            <button class="btn quiet" type="button" disabled={busy() || !hasKey()} onClick={() => void act(async () => { await jev.deleteCredential(); adopt(await jev.status()); return { ok: true, text: 'Clave eliminada; Jev desactivado' }; })}>Eliminar</button>
          </form>
          <div class="set-row"><div><b>Modo</b><span>Observar registra la recomendación sin aplicarla</span></div><span class="grow" />
            <div class="seg-mini"><For each={[['local', 'Desactivado'], ['shadow', 'Observar'], ['active', 'Activo']] as const}>{([m, l]) => <button type="button" classList={{ on: mode() === m }} onClick={() => setMode(m)}>{l}</button>}</For></div></div>
        </Show>
        <div class="set-row"><div><b>Política</b><span>Qué prima al repartir el trabajo</span></div><span class="grow" />
          <div class="seg-mini"><For each={[['economy', 'Económica'], ['balanced', 'Equilibrada'], ['quality', 'Calidad']] as const}>{([m, l]) => <button type="button" classList={{ on: policy() === m }} onClick={() => setPolicy(m)}>{l}</button>}</For></div></div>
        <Show when={policy() === 'economy' && s().supported}>
          <div class="set-row"><div><b>Modelo de Codex para tareas sencillas</b><span>{s().codexModels.length ? 'Solo con la política económica' : 'Abre una sesión de Codex para cargar su catálogo'}</span></div><span class="grow" />
            <select class="field" aria-label="Modelo ligero" onChange={e => setLight(e.currentTarget.value)}><option value="">Modelo habitual</option><For each={[...new Set([...(light() ? [light()] : []), ...s().codexModels])]}>{id => <option value={id} selected={id === light()}>{id}</option>}</For></select></div>
        </Show>
        <Show when={remote()}>
          <div class="set-row"><div><b>Plazo de respuesta</b><span>Segundos antes de aplicar la política local (1–10)</span></div><span class="grow" /><input class="field" type="number" min="1" max="10" aria-label="Plazo en segundos" value={secs()} onInput={e => setSecs(Number(e.currentTarget.value))} /></div>
          <label class="consent"><input type="checkbox" checked={consent()} onChange={e => setConsent(e.currentTarget.checked)} /><span>Autorizo consultar el catálogo y enviar a api.typesafe.ai el riesgo, la prioridad, el tamaño aproximado y el estado del turno anterior de mis tareas automáticas, además de la política, el rol, el tamaño aproximado del encargo delegado y los proveedores autenticados disponibles. No se envían archivos, prompts ni credenciales de otros proveedores.</span></label>
        </Show>
      </div>
      <Show when={remote() && !hasKey()}><p class="card-err">Guarda primero tu clave de TypeSafe.</p></Show>
      <button class="btn solid" disabled={busy() || !Number.isInteger(secs()) || secs() < 1 || secs() > 10 || (remote() && (!consent() || !hasKey()))} onClick={save}>Guardar cambios</button>
      <Show when={note()}>{n => <p class={n().ok ? 'card-ok' : 'card-err'} role="status">{n().text}</p>}</Show>
    </>}</Show>
  );
}
