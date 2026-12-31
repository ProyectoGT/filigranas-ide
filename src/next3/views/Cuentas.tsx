// Cuenta de GitHub (código de dispositivo de GitHub CLI) y configuración de Jev.
import { For, Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js';
import { githubLogin, jev, type GithubAccount, type GithubLoginStatus, type JevSettings, type JevStatus, type JevUsage } from '../../ipc';
import { appActions } from '../../app/store';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sanitizeSecret = (text: string, secret?: string) =>
  secret && text.includes(secret) ? text.split(secret).join('[clave oculta]') : text;

type GithubAccountState =
  | { kind: 'checking' }
  | { kind: 'error'; message: string }
  | { kind: 'disconnected' }
  | { kind: 'connected'; account: GithubAccount };

type JevLoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; status: JevStatus };

type JevConnState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'ok'; model: string | null; durationMs: number }
  | { kind: 'error'; message: string };

export function GithubCuenta() {
  const [accountState, setAccountState] = createSignal<GithubAccountState>({ kind: 'checking' });
  const [login, setLogin] = createSignal<GithubLoginStatus | null>(null);
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [starting, setStarting] = createSignal(false);
  const [armed, setArmed] = createSignal(false);

  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let armedTimer: ReturnType<typeof setTimeout> | undefined;
  let alive = true;
  let loadEpoch = 0;
  let loginEpoch = 0;
  let pendingOps = 0;

  const connectedAccount = () => {
    const s = accountState();
    return s.kind === 'connected' ? s.account : null;
  };
  const code = () => {
    const l = login();
    return l?.state === 'waiting' ? l.code : null;
  };
  const waiting = () => login()?.state === 'waiting';
  const alertError = () => {
    if (error()) return error();
    const s = accountState();
    return s.kind === 'error' ? s.message : '';
  };

  const clearArmed = () => {
    clearTimeout(armedTimer);
    armedTimer = undefined;
    if (alive) setArmed(false);
  };

  const load = async (opts?: { showChecking?: boolean }): Promise<GithubAccount | null> => {
    const epoch = ++loadEpoch;
    if (opts?.showChecking !== false) setAccountState({ kind: 'checking' });
    setError('');
    try {
      const acc = await githubLogin.account();
      if (!alive || epoch !== loadEpoch) return null;
      if (acc) {
        setAccountState({ kind: 'connected', account: acc });
      } else {
        clearArmed();
        setAccountState({ kind: 'disconnected' });
      }
      return acc;
    } catch (e) {
      if (!alive || epoch !== loadEpoch) return null;
      clearArmed();
      setAccountState({ kind: 'error', message: msg(e) });
      return null;
    }
  };

  const follow = (s: GithubLoginStatus | null, epoch: number) => {
    if (!alive || epoch !== loginEpoch) return;
    setLogin(s);
    clearTimeout(pollTimer);
    pollTimer = undefined;
    if (s?.state === 'waiting') {
      pollTimer = setTimeout(() => {
        if (!alive || epoch !== loginEpoch) return;
        void githubLogin.status().then(
          n => {
            if (!alive || epoch !== loginEpoch) return;
            if (waiting()) follow(n, epoch);
          },
          e => {
            if (!alive || epoch !== loginEpoch) return;
            setError(msg(e));
            setLogin(null);
          },
        );
      }, 1500);
    } else if (s?.state === 'error') {
      setError(s.message);
    } else if (s?.state === 'cancelled') {
      setLogin(null);
    } else if (s?.state === 'complete') {
      setLogin(null);
      void load().then(acc => {
        if (alive && epoch === loginEpoch && acc) {
          appActions.pushToast(`GitHub conectado como @${acc.login}`, 'ok');
        }
      });
    }
  };

  onMount(() => {
    void load();
    // Si el inicio de sesión seguía en marcha al salir de Ajustes, se retoma con su código.
    const mountEpoch = loginEpoch;
    void githubLogin.status().then(
      s => {
        if (!alive || mountEpoch !== loginEpoch) return;
        if (s?.state === 'waiting') follow(s, mountEpoch);
      },
      () => {},
    );
  });

  onCleanup(() => {
    alive = false;
    loadEpoch++;
    loginEpoch++;
    clearTimeout(pollTimer);
    clearTimeout(armedTimer);
  });

  const act = async (fn: () => Promise<unknown>) => {
    pendingOps++;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (alive) setError(msg(e));
    } finally {
      pendingOps = Math.max(0, pendingOps - 1);
      if (alive && pendingOps === 0) setBusy(false);
    }
  };

  const startLogin = () => {
    const epoch = ++loginEpoch;
    clearTimeout(pollTimer);
    pollTimer = undefined;
    setStarting(true);
    void act(async () => {
      try {
        const s = await githubLogin.start();
        if (!alive || epoch !== loginEpoch) return;
        follow(s, epoch);
      } finally {
        if (alive && epoch === loginEpoch) setStarting(false);
      }
    });
  };

  const cancelLogin = () => {
    loginEpoch++;
    clearTimeout(pollTimer);
    pollTimer = undefined;
    setStarting(false);
    setLogin(null);
    void act(async () => {
      await githubLogin.cancel();
    });
  };

  const logout = (name: string) => {
    if (!armed()) {
      clearTimeout(armedTimer);
      setArmed(true);
      armedTimer = setTimeout(() => {
        armedTimer = undefined;
        if (alive) setArmed(false);
      }, 4000);
      return;
    }
    clearArmed();
    const epoch = ++loginEpoch;
    clearTimeout(pollTimer);
    pollTimer = undefined;
    setLogin(null);
    void act(async () => {
      await githubLogin.logout(name);
      if (!alive || epoch !== loginEpoch) return;
      await load();
    });
  };

  return (
    <div class="acct" data-github-state={accountState().kind}>
      <div class="acct-row">
        <Switch>
          <Match when={accountState().kind === 'checking'}>
            <div>
              <b>GitHub</b>
              <span>Comprobando la cuenta…</span>
            </div>
          </Match>
          <Match when={accountState().kind === 'error'}>
            <div>
              <b>GitHub</b>
              <span>Error al consultar la cuenta de GitHub CLI.</span>
            </div>
          </Match>
          <Match when={accountState().kind === 'disconnected'}>
            <div>
              <b>GitHub</b>
              <span>Desconectado · Conecta tu cuenta para publicar ramas, ver pull requests y sus comprobaciones.</span>
            </div>
          </Match>
          <Match when={connectedAccount()}>{c => <>
            <img src={c().avatarUrl} alt="" width={36} height={36} referrerpolicy="no-referrer" />
            <div><b>{c().name ?? c().login}</b><span>@{c().login} · conectado mediante GitHub CLI</span></div>
          </>}</Match>
        </Switch>
        <span class="grow" />
        <Switch>
          <Match when={accountState().kind === 'checking'}>
            <button class="btn solid" disabled>Comprobando…</button>
          </Match>
          <Match when={accountState().kind === 'error'}>
            <button class="btn quiet" disabled={busy()} onClick={() => void load()}>Reintentar</button>
          </Match>
          <Match when={accountState().kind === 'disconnected'}>
            <Show when={!waiting()}>
              <button class="btn solid" disabled={busy()} onClick={startLogin}>{starting() ? 'Pidiendo código…' : 'Conectar GitHub'}</button>
            </Show>
          </Match>
          <Match when={connectedAccount()}>{c => <>
            <button class="btn quiet" disabled={busy()} onClick={() => void act(() => githubLogin.profile(c().login))}>Ver perfil</button>
            <button class="btn quiet" classList={{ danger: armed() }} disabled={busy()} title="Cierra la sesión de GitHub CLI en este equipo" onClick={() => logout(c().login)}>{armed() ? 'Confirmar cierre' : 'Cerrar sesión'}</button>
          </>}</Match>
        </Switch>
      </div>
      <Show when={waiting()}>
        <div class="gh-code">
          <Show when={code()} fallback={<p class="quiet">Pidiendo el código a GitHub…</p>}>{c => <>
            <p>Copia este código, abre GitHub y pégalo para autorizar.</p>
            <output aria-label="Código de GitHub">{c()}</output>
            <div class="row">
              <button class="btn quiet" onClick={() => void navigator.clipboard.writeText(c()).then(() => { if (alive) appActions.pushToast('Código copiado', 'ok'); }, () => { if (alive) setError('No se pudo copiar. Selecciona el código a mano.'); })}>Copiar código</button>
              <button class="btn solid" disabled={busy()} onClick={() => void act(() => githubLogin.open())}>Abrir GitHub</button>
            </div>
            <p class="quiet" role="status">Esperando tu autorización…</p>
          </>}</Show>
          <button class="btn quiet sm" disabled={busy()} onClick={cancelLogin}>Cancelar</button>
        </div>
      </Show>
      <Show when={alertError()}><p class="card-err" role="alert">{alertError()}</p></Show>
    </div>
  );
}

export function JevAjustes() {
  const [loadState, setLoadState] = createSignal<JevLoadState>({ kind: 'loading' });
  const [usage, setUsage] = createSignal<JevUsage | null>(null);
  const [conn, setConn] = createSignal<JevConnState>({ kind: 'idle' });
  const [key, setKey] = createSignal('');
  const [mode, setMode] = createSignal<JevSettings['mode']>('local');
  const [policy, setPolicy] = createSignal<JevSettings['policy']>('balanced');
  const [secs, setSecs] = createSignal(3);
  const [light, setLight] = createSignal('');
  // RF-06: asesor T2 (TypeSafe) y su límite diario, aplicados por Jev en el siguiente encargo.
  const [t2, setT2] = createSignal(false);
  const [daily, setDaily] = createSignal(20);
  const dailyOk = () => Number.isInteger(daily()) && daily() >= 1 && daily() <= 100;
  const [consent, setConsent] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [note, setNote] = createSignal<{ ok: boolean; text: string } | null>(null);

  let keyInputEl: HTMLInputElement | undefined;
  let alive = true;
  let statusEpoch = 0;
  let usageEpoch = 0;
  let actionEpoch = 0;
  let pendingOps = 0;

  const st = () => {
    const ls = loadState();
    return ls.kind === 'ready' ? ls.status : null;
  };
  const hasKey = () => st()?.credential === 'available';
  const remote = () => mode() !== 'local';

  const adopt = (s: JevStatus) => {
    setLoadState({ kind: 'ready', status: s });
    setMode(s.settings.mode);
    setPolicy(s.settings.policy);
    setSecs(s.settings.timeoutSecs);
    setLight(s.settings.lightModel ?? '');
    setT2(!!s.advisor?.enabled);
    setDaily(s.advisor?.daily ?? 20);
  };

  const loadInitial = () => {
    const sEpoch = ++statusEpoch;
    const uEpoch = ++usageEpoch;
    setLoadState({ kind: 'loading' });
    setNote(null);
    void jev.status().then(
      s => {
        if (!alive || sEpoch !== statusEpoch) return;
        adopt(s);
      },
      e => {
        if (!alive || sEpoch !== statusEpoch) return;
        setLoadState({ kind: 'error', message: msg(e) });
      },
    );
    void jev.usage().then(
      u => {
        if (!alive || uEpoch !== usageEpoch) return;
        setUsage(u);
      },
      () => {},
    );
  };

  onMount(() => {
    loadInitial();
  });

  onCleanup(() => {
    alive = false;
    statusEpoch++;
    usageEpoch++;
    actionEpoch++;
  });

  const act = async (
    fn: (opEpoch: number) => Promise<{ ok: boolean; text: string } | null>,
    secretToRedact?: string,
  ) => {
    const opEpoch = ++actionEpoch;
    pendingOps++;
    setBusy(true);
    setNote(null);
    try {
      const res = await fn(opEpoch);
      if (alive && opEpoch === actionEpoch && res) {
        setNote({ ok: res.ok, text: sanitizeSecret(res.text, secretToRedact) });
      }
    } catch (e) {
      if (alive && opEpoch === actionEpoch) {
        setNote({ ok: false, text: sanitizeSecret(msg(e), secretToRedact) });
      }
    } finally {
      pendingOps = Math.max(0, pendingOps - 1);
      if (alive && pendingOps === 0) setBusy(false);
    }
  };

  const saveKey = (e: Event) => {
    e.preventDefault();
    const k = key().trim();
    if (!k) return;
    setKey('');
    if (keyInputEl) keyInputEl.value = '';
    const sEpoch = ++statusEpoch;
    setConn({ kind: 'idle' });
    void act(async () => {
      await jev.setCredential(k);
      if (!alive || sEpoch !== statusEpoch) return null;
      const next = await jev.status();
      if (!alive || sEpoch !== statusEpoch) return null;
      setLoadState({ kind: 'ready', status: next });
      return { ok: true, text: 'Clave guardada. Prueba la conexión para comprobarla.' };
    }, k);
  };

  const testConn = () => {
    setConn({ kind: 'testing' });
    void act(async opEpoch => {
      try {
        const r = await jev.testConnection();
        if (!alive || opEpoch !== actionEpoch) return null;
        if (r.authenticated) {
          setConn({ kind: 'ok', model: r.model, durationMs: r.durationMs });
          return { ok: true, text: `Conexión correcta · ${r.model ?? 'sin modelo compatible'} · ${r.durationMs} ms` };
        }
        const detail = r.error ?? 'sin detalle';
        setConn({ kind: 'error', message: detail });
        return { ok: false, text: `Conexión fallida · ${detail}` };
      } catch (e) {
        if (alive && opEpoch === actionEpoch) {
          setConn({ kind: 'error', message: msg(e) });
        }
        throw e;
      }
    });
  };

  const deleteKey = () => {
    const sEpoch = ++statusEpoch;
    void act(async () => {
      await jev.deleteCredential();
      if (!alive || sEpoch !== statusEpoch) return null;
      const next = await jev.status();
      if (!alive || sEpoch !== statusEpoch) return null;
      adopt(next);
      setConsent(false);
      setConn({ kind: 'idle' });
      void appActions.loadProvidersAndJev();
      return { ok: true, text: 'Clave eliminada; Jev desactivado; se aplica la política local.' };
    });
  };

  const save = () => {
    const sEpoch = ++statusEpoch;
    const reqMode = mode();
    const reqPolicy = policy();
    const reqSecs = secs();
    const reqLight = light() || null;
    const reqConsent = remote() && consent();
    const reqT2 = remote() && t2();
    const reqDaily = daily();
    void act(async () => {
      const next = await jev.configure({
        mode: reqMode,
        policy: reqPolicy,
        timeoutSecs: reqSecs,
        lightModel: reqLight,
        consent: reqConsent,
        advisor: reqT2,
        advisorDaily: reqDaily,
      });
      if (!alive || sEpoch !== statusEpoch) return null;
      adopt(next);
      setConsent(false);
      void appActions.loadProvidersAndJev();
      return {
        ok: true,
        text:
          next.settings.mode === 'active'
            ? 'Jev activado'
            : next.settings.mode === 'shadow'
              ? 'Jev en observación'
              : 'Guardado. Jev desactivado; se aplica la política local.',
      };
    });
  };

  const connSummary = () => {
    const c = conn();
    if (c.kind === 'testing') return 'Comprobando conexión con TypeSafe…';
    if (c.kind === 'ok') return `Conexión validada · ${c.model ?? 'sin modelo compatible'} · ${c.durationMs} ms`;
    if (c.kind === 'error') return `Error de conexión · ${c.message}`;
    return hasKey() ? 'Sin comprobar en esta sesión' : 'Sin credencial configurada';
  };

  return (
    <Switch>
      <Match when={loadState().kind === 'loading'}>
        <p class="quiet" role="status">Cargando configuración de Jev…</p>
      </Match>
      <Match when={loadState().kind === 'error'}>
        <div class="acct" data-jev-state="error">
          <div class="acct-row">
            <div>
              <b>Jev / TypeSafe</b>
              <span>No se pudo consultar el estado de Jev.</span>
            </div>
            <span class="grow" />
            <button class="btn quiet" type="button" onClick={loadInitial}>Reintentar</button>
          </div>
          <p class="card-err" role="alert">{(loadState() as { kind: 'error'; message: string }).message}</p>
        </div>
      </Match>
      <Match when={st()}>{s => <>
        <p class="quiet">Opcional. Jev elige proveedor y razonamiento para las tareas automáticas. Desactivado, Filigranas usa la política local.</p>
        <div class="set-rows">
          <div class="set-row">
            <div>
              <b>Estado</b>
              <span>{s().settings.mode === 'active' ? 'Activo' : s().settings.mode === 'shadow' ? 'Solo observa' : 'Desactivado (política local)'}{s().settings.model ? ' · ' + s().settings.model : ''}{usage()?.tokens ? ` · ${usage()!.tokens.toLocaleString('es')} tokens usados` : ''}</span>
            </div>
          </div>
          <Show when={s().supported} fallback={<p class="quiet">Este sistema no tiene un almacén de credenciales compatible con Jev.</p>}>
            <form class="set-row form" onSubmit={saveKey}>
              <div>
                <b>Clave de TypeSafe</b>
                <span>{hasKey() ? 'Guardada en el almacén seguro del sistema' : 'Sin configurar. Se guarda en el almacén seguro del sistema.'} · {connSummary()}</span>
              </div>
              <input
                ref={keyInputEl}
                type="password"
                autocomplete="off"
                spellcheck={false}
                aria-label="Clave de TypeSafe"
                placeholder={hasKey() ? 'Sustituir clave' : 'Pega tu clave'}
                value={key()}
                onInput={e => setKey(e.currentTarget.value)}
              />
              <button class="btn solid" type="submit" disabled={busy() || !key().trim()}>Guardar clave</button>
              <button class="btn quiet" type="button" disabled={busy() || !hasKey()} onClick={testConn}>Probar conexión</button>
              <button class="btn quiet" type="button" disabled={busy() || !hasKey()} onClick={deleteKey}>Eliminar</button>
            </form>
            <div class="set-row">
              <div><b>Modo</b><span>Observar registra la recomendación sin aplicarla</span></div>
              <span class="grow" />
              <div class="seg-mini">
                <For each={[['local', 'Desactivado'], ['shadow', 'Observar'], ['active', 'Activo']] as const}>
                  {([m, l]) => <button type="button" classList={{ on: mode() === m }} onClick={() => setMode(m)}>{l}</button>}
                </For>
              </div>
            </div>
          </Show>
          <div class="set-row">
            <div><b>Política</b><span>Qué prima al repartir el trabajo</span></div>
            <span class="grow" />
            <div class="seg-mini">
              <For each={[['economy', 'Económica'], ['balanced', 'Equilibrada'], ['quality', 'Calidad']] as const}>
                {([m, l]) => <button type="button" classList={{ on: policy() === m }} onClick={() => setPolicy(m)}>{l}</button>}
              </For>
            </div>
          </div>
          <Show when={policy() === 'economy' && s().supported}>
            <div class="set-row">
              <div><b>Modelo de Codex para tareas sencillas</b><span>{s().codexModels.length ? 'Solo con la política económica' : 'Abre una sesión de Codex para cargar su catálogo'}</span></div>
              <span class="grow" />
              <select class="field" aria-label="Modelo ligero" onChange={e => setLight(e.currentTarget.value)}>
                <option value="">Modelo habitual</option>
                <For each={[...new Set([...(light() ? [light()] : []), ...s().codexModels])]}>
                  {id => <option value={id} selected={id === light()}>{id}</option>}
                </For>
              </select>
            </div>
          </Show>
          <Show when={remote()}>
            <div class="set-row">
              <div><b>Plazo de respuesta</b><span>Segundos antes de aplicar la política local (1–10)</span></div>
              <span class="grow" />
              <input class="field" type="number" min="1" max="10" aria-label="Plazo en segundos" value={secs()} onInput={e => setSecs(Number(e.currentTarget.value))} />
            </div>
            <label class="consent">
              <input type="checkbox" checked={consent()} onChange={e => setConsent(e.currentTarget.checked)} />
              <span>Autorizo consultar el catálogo y enviar a api.typesafe.ai el riesgo, la prioridad, el tamaño aproximado y el estado del turno anterior de mis tareas automáticas, además de la política, el rol, el tamaño aproximado del encargo delegado y los proveedores autenticados disponibles. Al repartir un encargo se envían su tipo y, de cada opción, los agentes, su papel, proveedor, familia de modelo, nivel y esfuerzo, si sigue una sesión abierta, el tramo de tamaño aproximado del contexto acumulado de cada sesión reutilizada, si se ejecuta en paralelo, la categoría de cantidad de archivos asignados, y el tamaño y el gasto aproximados. No se envían rutas, nombres ni contenidos de archivos, prompts ni credenciales de otros proveedores.</span>
            </label>
            <div class="set-row" data-jev-t2={t2() ? 'on' : 'off'}>
              <div><b>Asesor T2 · TypeSafe</b><span>Solo en decisiones ambiguas de impacto alto, con un tope del 2 % de los tokens del encargo; si falla o se agota, Jev sigue con T0/T1{s().advisor ? ` · ${s().advisor!.usedToday} de ${s().advisor!.daily} consultas hoy` : ''}</span></div>
              <span class="grow" />
              <input type="checkbox" aria-label="Asesor T2" checked={t2()} onChange={e => setT2(e.currentTarget.checked)} />
            </div>
            <div class="set-row">
              <div><b>Consultas T2 al día</b><span>Límite diario (1–100); cuenta también las consultas que no se aplicaron</span></div>
              <span class="grow" />
              <input class="field" type="number" min="1" max="100" aria-label="Consultas T2 al día" value={daily()} onInput={e => setDaily(Number(e.currentTarget.value))} />
            </div>
            <p class="quiet" data-jev-consent={consent() ? 'granted' : 'required'}>
              {consent() ? 'Consentimiento marcado para aplicar cambios.' : 'Marca el consentimiento explícito para activar el asesor remoto.'}
            </p>
          </Show>
        </div>
        <Show when={remote() && !hasKey()}><p class="card-err">Guarda primero tu clave de TypeSafe.</p></Show>
        <button class="btn solid" disabled={busy() || !Number.isInteger(secs()) || secs() < 1 || secs() > 10 || !dailyOk() || (remote() && (!consent() || !hasKey()))} onClick={save}>Guardar cambios</button>
        <Show when={note()}>{n => <p class={n().ok ? 'card-ok' : 'card-err'} role={n().ok ? 'status' : 'alert'}>{n().text}</p>}</Show>
      </>}</Match>
    </Switch>
  );
}
