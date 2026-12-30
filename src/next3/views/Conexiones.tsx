// Ajustes reales de conexiones y seguridad (porta NextConnectionsPanel al vocabulario
// `set-row` de Next): Coolify, Cloudflare, Remote, Seguridad y preferencias del núcleo.
// Los tokens sólo viajan al llavero y se borran del formulario en cuanto se envían.
import { For, Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js';
import {
  cloudflare, coolify, legacyCredentials, remotePairing, sandboxes,
  type DiscoveredCoolifyService, type CoolifyInstance,
  type RemoteDevice, type RemoteServerStatus, type SandboxDiagnostics,
} from '../../ipc';
import { safeIpc } from '../../app/ipcTyped';
import { appActions, appState, type TempoPref } from '../../app/store';
import { controlActions } from '../../app/control/controlStore';
import { EnlacesProyecto, EnlazarServicio, crearEnlaces } from './CoolifyEnlace';
import {
  credencialesVista,
  redactarSecretos,
  type EstadoCarga,
  type EstadoCredenciales,
  type EstadoDiagnostico,
} from '../data/veracidad';

export const REMOTE_INVITE_TTL_MS = 5 * 60 * 1000;

const toast = (ok: boolean, m: string, secretos?: readonly (string | null | undefined)[]) =>
  appActions.pushToast(redactarSecretos(m, secretos), ok ? 'ok' : 'error');

export function RealConexiones(props?: { inviteTtlMs?: number; onLinksChange?: () => void }) {
  const enlaces = crearEnlaces(() => props?.onLinksChange?.());
  const [instState, setInstState] = createSignal<EstadoCarga<CoolifyInstance[]>>({ fase: 'cargando' });
  const [svc, setSvc] = createSignal<Record<string, DiscoveredCoolifyService[]>>({});
  const [dkName, setDkName] = createSignal('staging');
  const [dkUrl, setDkUrl] = createSignal('');
  const [dkToken, setDkToken] = createSignal('');
  const [cfId, setCfId] = createSignal('cloudflare-staging');
  const [cfToken, setCfToken] = createSignal('');
  const [devicesState, setDevicesState] = createSignal<EstadoCarga<RemoteDevice[]>>({ fase: 'cargando' });
  const [serverState, setServerState] = createSignal<EstadoCarga<RemoteServerStatus>>({ fase: 'cargando' });
  const [invite, setInvite] = createSignal<string | null>(null);

  const [savingDk, setSavingDk] = createSignal(false);
  const [importingCf, setImportingCf] = createSignal(false);
  const [creatingInvite, setCreatingInvite] = createSignal(false);
  const [switchingServer, setSwitchingServer] = createSignal(false);
  const [testingIds, setTestingIds] = createSignal<Record<string, boolean>>({});
  const [discoveringIds, setDiscoveringIds] = createSignal<Record<string, boolean>>({});
  const [revokingIds, setRevokingIds] = createSignal<Record<number, boolean>>({});

  let alive = true;
  let refreshSeq = 0;
  let inviteSeq = 0;
  let inviteTimer: ReturnType<typeof setTimeout> | undefined;
  const discoverSeqByInst = new Map<string, number>();

  const clearInviteTimer = () => {
    if (inviteTimer !== undefined) {
      clearTimeout(inviteTimer);
      inviteTimer = undefined;
    }
  };

  const hideInvite = () => {
    clearInviteTimer();
    setInvite(null);
  };

  const showInvite = (link: string) => {
    clearInviteTimer();
    setInvite(link);
    const ttl = props?.inviteTtlMs ?? REMOTE_INVITE_TTL_MS;
    inviteTimer = setTimeout(() => {
      inviteTimer = undefined;
      if (alive) setInvite(null);
    }, ttl);
  };

  onCleanup(() => {
    alive = false;
    refreshSeq++;
    inviteSeq++;
    discoverSeqByInst.clear();
    clearInviteTimer();
    setInvite(null);
    setDkToken('');
    setCfToken('');
  });

  const refresh = async () => {
    const seq = ++refreshSeq;
    if (instState().fase === 'error') setInstState({ fase: 'cargando' });
    if (devicesState().fase === 'error') setDevicesState({ fase: 'cargando' });
    if (serverState().fase === 'error') setServerState({ fase: 'cargando' });
    const [d, r, s] = await Promise.all([
      safeIpc(() => coolify.listInstances()),
      safeIpc(() => remotePairing.listDevices()),
      safeIpc(() => remotePairing.serverStatus()),
    ]);
    if (!alive || seq !== refreshSeq) return;
    setInstState(d.ok ? { fase: 'listo', datos: d.data } : { fase: 'error', mensaje: redactarSecretos(d.error.message) });
    setDevicesState(r.ok ? { fase: 'listo', datos: r.data } : { fase: 'error', mensaje: redactarSecretos(r.error.message) });
    setServerState(s.ok ? { fase: 'listo', datos: s.data } : { fase: 'error', mensaje: redactarSecretos(s.error.message) });
  };
  onMount(() => void refresh());

  const saveDk = async (e: Event) => {
    e.preventDefault();
    if (savingDk()) return;
    const url = dkUrl().trim(), token = dkToken().trim();
    if (!url || !token) return;
    setDkToken('');
    setSavingDk(true);
    try {
      const res = await safeIpc(() => coolify.saveInstance({ name: dkName().trim() || 'coolify', endpointUrl: url, apiToken: token }));
      if (!alive) return;
      if (res.ok) {
        setDkUrl('');
        await refresh();
        if (alive) toast(true, `Instancia ${res.data.name} guardada en el llavero`, [token]);
      } else {
        toast(false, res.error.message, [token]);
      }
    } finally {
      if (alive) setSavingDk(false);
    }
  };

  const importCf = async (e: Event) => {
    e.preventDefault();
    if (importingCf()) return;
    const id = cfId().trim(), tok = cfToken().trim();
    if (!id || !tok) return;
    setCfToken('');
    setImportingCf(true);
    try {
      const res = await safeIpc(() => cloudflare.importConnection(id, tok));
      if (!alive) return;
      toast(res.ok, res.ok ? `Conexión Cloudflare ${id} guardada en el llavero` : res.error.message, [tok]);
    } finally {
      if (alive) setImportingCf(false);
    }
  };

  const testInstance = async (i: CoolifyInstance) => {
    if (testingIds()[i.instanceId]) return;
    setTestingIds(m => ({ ...m, [i.instanceId]: true }));
    try {
      const r = await safeIpc(() => coolify.testInstance(i.instanceId));
      if (!alive) return;
      toast(r.ok, r.ok ? `${i.name}: ${r.data.status}` : r.error.message);
      void refresh();
    } finally {
      if (alive) setTestingIds(m => { const next = { ...m }; delete next[i.instanceId]; return next; });
    }
  };

  const discoverServices = async (i: CoolifyInstance) => {
    if (discoveringIds()[i.instanceId]) return;
    const seq = (discoverSeqByInst.get(i.instanceId) ?? 0) + 1;
    discoverSeqByInst.set(i.instanceId, seq);
    setDiscoveringIds(m => ({ ...m, [i.instanceId]: true }));
    try {
      const r = await safeIpc(() => coolify.discoverServices(i.instanceId));
      if (!alive || discoverSeqByInst.get(i.instanceId) !== seq) return;
      if (r.ok) setSvc(m => ({ ...m, [i.instanceId]: r.data }));
      else toast(false, r.error.message);
    } finally {
      if (alive) setDiscoveringIds(m => { const next = { ...m }; delete next[i.instanceId]; return next; });
    }
  };

  const servidor = () => { const s = serverState(); return s.fase === 'listo' ? s.datos : null; };
  // `lan`: en loopback ningún otro equipo podría usar la invitación.
  const switchServer = async () => {
    const actual = servidor();
    if (!actual || switchingServer()) return;
    setSwitchingServer(true);
    try {
      const r = await safeIpc(() => (actual.running ? remotePairing.serverStop() : remotePairing.serverStart('lan')));
      if (!alive) return;
      if (r.ok) {
        // Una lectura anterior a este cambio ya no vale.
        refreshSeq++;
        setServerState({ fase: 'listo', datos: r.data });
        if (!r.data.running) { inviteSeq++; hideInvite(); }
      } else {
        toast(false, r.error.message);
        void refresh();
      }
    } finally {
      if (alive) setSwitchingServer(false);
    }
  };

  const createInvite = async () => {
    if (creatingInvite()) return;
    const seq = ++inviteSeq;
    setCreatingInvite(true);
    try {
      const r = await safeIpc(() => remotePairing.createInvite());
      if (!alive || seq !== inviteSeq) return;
      if (r.ok) showInvite(r.data.link);
      else toast(false, r.error.message);
    } finally {
      if (alive) setCreatingInvite(false);
    }
  };

  const copyInvite = (link: string) => {
    if (!navigator.clipboard?.writeText) {
      toast(false, 'No se pudo copiar el enlace: portapapeles no disponible', [link]);
      return;
    }
    void navigator.clipboard.writeText(link).then(
      () => { if (alive) toast(true, 'Enlace copiado'); },
      (err) => {
        if (alive) {
          const detail = err instanceof Error ? err.message : String(err);
          toast(false, `No se pudo copiar el enlace: ${detail}`, [link]);
        }
      },
    );
  };

  const revokeDevice = async (d: RemoteDevice) => {
    if (revokingIds()[d.id]) return;
    setRevokingIds(m => ({ ...m, [d.id]: true }));
    try {
      const r = await safeIpc(() => remotePairing.revokeDevice(d.id));
      if (!alive) return;
      if (r.ok) {
        toast(true, `Equipo ${d.deviceName} revocado`);
        void refresh();
      } else {
        toast(false, r.error.message);
      }
    } finally {
      if (alive) setRevokingIds(m => { const next = { ...m }; delete next[d.id]; return next; });
    }
  };

  return (
    <>
      <h3 class="set-sub">Coolify</h3>
      <div class="set-rows">
        <Switch>
          <Match when={instState().fase === 'cargando'}>
            <p class="quiet" data-coolify-state="loading">Cargando instancias de Coolify…</p>
          </Match>
          <Match when={instState().fase === 'error'}>
            <div class="set-row" data-coolify-state="error" role="alert">
              <div>
                <b>Error al cargar Coolify</b>
                <span class="bad">{(instState() as { fase: 'error'; mensaje: string }).mensaje}</span>
              </div>
              <span class="grow" />
              <button class="btn quiet" onClick={() => void refresh()}>Reintentar</button>
            </div>
          </Match>
          <Match when={instState().fase === 'listo'}>
            <For
              each={(instState() as { fase: 'listo'; datos: CoolifyInstance[] }).datos}
              fallback={<p class="quiet" data-coolify-state="empty">Sin instancias de Coolify.</p>}
            >{i => (
              <>
                <div class="set-row">
                  <div>
                    <b>{i.name}</b>
                    <span class="mono">{i.endpointUrl}</span>
                    <Show when={i.lastError}><span class="bad">{redactarSecretos(i.lastError!)}</span></Show>
                  </div>
                  <span class="grow" />
                  <em>{i.status}{i.coolifyVersion ? ' · ' + i.coolifyVersion : ''}</em>
                  <button class="btn quiet" disabled={!!testingIds()[i.instanceId]} onClick={() => void testInstance(i)}>Probar</button>
                  <button class="btn quiet" disabled={!!discoveringIds()[i.instanceId]} onClick={() => void discoverServices(i)}>Descubrir</button>
                </div>
                <For each={svc()[i.instanceId] ?? []}>{x => (
                  <div class="set-row sub"><div><b>{x.projectName} · {x.serviceName}</b><span>{x.environmentName} · {x.serviceKind}{x.branch ? ' · ' + x.branch : ''}{x.domains.length ? ' · ' + x.domains.join(', ') : ''}</span></div><span class="grow" /><em>{x.status}{x.autoDeploy ? ' · auto' : ''}</em><EnlazarServicio enlaces={enlaces} instancia={i} servicio={x} /></div>
                )}</For>
              </>
            )}</For>
          </Match>
        </Switch>
        <EnlacesProyecto enlaces={enlaces} />
        <form class="set-row form" onSubmit={saveDk}>
          <input aria-label="Nombre de la instancia" value={dkName()} onInput={e => setDkName(e.currentTarget.value)} />
          <input aria-label="URL de Coolify" placeholder="https://coolify…" value={dkUrl()} onInput={e => setDkUrl(e.currentTarget.value)} />
          <input aria-label="Token de API" type="password" autocomplete="off" placeholder="Token (sólo al llavero)" value={dkToken()} onInput={e => setDkToken(e.currentTarget.value)} />
          <button class="btn solid" type="submit" disabled={savingDk()}>Guardar</button>
        </form>
      </div>

      <h3 class="set-sub">Cloudflare</h3>
      <form class="set-rows" onSubmit={importCf}>
        <div class="set-row form">
          <input aria-label="Identificador de la conexión" value={cfId()} onInput={e => setCfId(e.currentTarget.value)} />
          <input aria-label="Token de Cloudflare" type="password" autocomplete="off" placeholder="Token (sólo al llavero)" value={cfToken()} onInput={e => setCfToken(e.currentTarget.value)} />
          <button class="btn solid" type="submit" disabled={importingCf()}>Importar</button>
        </div>
      </form>

      <h3 class="set-sub">Remote</h3>
      <div class="set-rows">
        <div class="set-row" data-remote-server-state={serverState().fase}>
          <div>
            <b>Servidor</b>
            <Switch>
              <Match when={serverState().fase === 'cargando'}>
                <span>Comprobando estado del servidor…</span>
              </Match>
              <Match when={serverState().fase === 'error'}>
                <span class="bad" role="alert">Error al consultar el servidor: {(serverState() as { fase: 'error'; mensaje: string }).mensaje}</span>
              </Match>
              <Match when={serverState().fase === 'listo'}>
                <span>{(() => {
                  const s = (serverState() as { fase: 'listo'; datos: RemoteServerStatus }).datos;
                  return s.running ? `Escuchando en ${s.addr ?? '—'} · ${s.connected.length} conectados` : 'Detenido · al encenderlo, los equipos de tu red privada pueden entrar con una invitación';
                })()}</span>
              </Match>
            </Switch>
          </div>
          <span class="grow" />
          <button class="btn quiet" onClick={() => void refresh()}>{serverState().fase === 'error' ? 'Reintentar' : 'Actualizar'}</button>
          <Show when={servidor()}>{s => <button class={'btn ' + (s().running ? 'quiet' : 'solid')} data-remote-switch={s().running ? 'on' : 'off'} disabled={switchingServer()} onClick={() => void switchServer()}>{switchingServer() ? (s().running ? 'Apagando…' : 'Encendiendo…') : s().running ? 'Apagar' : 'Encender'}</button>}</Show>
          <button class={'btn ' + (servidor()?.running === false ? 'quiet' : 'solid')} disabled={creatingInvite() || switchingServer() || servidor()?.running === false} title={servidor()?.running === false ? 'Enciende el servidor para invitar' : undefined} onClick={() => void createInvite()}>Invitar equipo</button>
        </div>
        <Show when={invite()}>{link => (
          <div class="set-row">
            <div><b>Enlace de invitación</b><span>Caduca en 5 minutos y sirve una vez.</span><span class="mono">{link()}</span></div>
            <span class="grow" />
            <button class="btn quiet" onClick={() => copyInvite(link())}>Copiar</button>
            <button class="btn quiet" onClick={hideInvite}>Ocultar</button>
          </div>
        )}</Show>
        <Switch>
          <Match when={devicesState().fase === 'cargando'}>
            <p class="quiet" data-remote-devices-state="loading">Cargando equipos emparejados…</p>
          </Match>
          <Match when={devicesState().fase === 'error'}>
            <div class="set-row" data-remote-devices-state="error" role="alert">
              <div>
                <b>Error al cargar equipos</b>
                <span class="bad">{(devicesState() as { fase: 'error'; mensaje: string }).mensaje}</span>
              </div>
              <span class="grow" />
              <button class="btn quiet" onClick={() => void refresh()}>Reintentar</button>
            </div>
          </Match>
          <Match when={devicesState().fase === 'listo'}>
            <For
              each={(devicesState() as { fase: 'listo'; datos: RemoteDevice[] }).datos.filter(d => !d.revoked)}
              fallback={<p class="quiet" data-remote-devices-state="empty">Sin equipos emparejados.</p>}
            >{d => (
              <div class="set-row">
                <div><b>{d.deviceName}</b><span class="mono">{d.hostId}</span></div>
                <span class="grow" />
                <button class="btn quiet" disabled={!!revokingIds()[d.id]} onClick={() => void revokeDevice(d)}>Revocar</button>
              </div>
            )}</For>
          </Match>
        </Switch>
      </div>
    </>
  );
}

export function RealSeguridad() {
  const [legacy, setLegacy] = createSignal<EstadoCredenciales>({ fase: 'cargando' });
  const [diagState, setDiagState] = createSignal<EstadoDiagnostico<SandboxDiagnostics>>({ fase: 'sin_diagnosticar' });

  let alive = true;
  let legacySeq = 0;
  let diagSeq = 0;

  onCleanup(() => {
    alive = false;
    legacySeq++;
    diagSeq++;
  });

  const comprobar = async () => {
    const seq = ++legacySeq;
    setLegacy({ fase: 'cargando' });
    const r = await safeIpc(() => legacyCredentials.status());
    if (!alive || seq !== legacySeq) return;
    setLegacy(r.ok
      ? { fase: 'listo', pending: r.data.pending.length }
      : { fase: 'error', mensaje: redactarSecretos(r.error.message) });
  };

  const diagnosticar = async () => {
    if (diagState().fase === 'cargando') return;
    const seq = ++diagSeq;
    setDiagState({ fase: 'cargando' });
    const r = await safeIpc(() => sandboxes.diagnostics());
    if (!alive || seq !== diagSeq) return;
    if (r.ok) {
      setDiagState({ fase: 'listo', datos: r.data });
    } else {
      const msg = redactarSecretos(r.error.message);
      setDiagState({ fase: 'error', mensaje: msg });
      toast(false, msg);
    }
  };

  onMount(() => void comprobar());
  const cred = () => credencialesVista(legacy());

  return (
    <div class="set-rows">
      <div class="set-row"><div><b>Control H4</b><span>Aprobaciones, conexiones y políticas de despliegue</span></div><span class="grow" /><button class="btn solid" onClick={() => controlActions.open(undefined, appState.activeProject)}>Abrir</button></div>
      <div class="set-row"><div><b>Credenciales heredadas</b><span>{cred().detalle}</span></div><span class="grow" /><Show when={legacy().fase === 'error'}><button class="btn quiet" onClick={() => void comprobar()}>Reintentar</button></Show><em class={cred().clase}>{cred().etiqueta}</em></div>
      <div class="set-row" data-sbx-state={diagState().fase}>
        <div>
          <b>Sandboxes (sbx)</b>
          <Switch>
            <Match when={diagState().fase === 'sin_diagnosticar'}>
              <span>Sin diagnosticar</span>
            </Match>
            <Match when={diagState().fase === 'cargando'}>
              <span>Diagnosticando sandboxes…</span>
            </Match>
            <Match when={diagState().fase === 'error'}>
              <span class="bad" role="alert">Error al diagnosticar: {(diagState() as { fase: 'error'; mensaje: string }).mensaje}</span>
            </Match>
            <Match when={diagState().fase === 'listo'}>
              <span>{(() => {
                const d = (diagState() as { fase: 'listo'; datos: SandboxDiagnostics }).datos;
                return `${d.available ? 'Disponible' : 'No disponible'}${d.version ? ' · ' + d.version : ''} · ${d.reason}`;
              })()}</span>
            </Match>
          </Switch>
        </div>
        <span class="grow" />
        <button class="btn quiet" disabled={diagState().fase === 'cargando'} onClick={() => void diagnosticar()}>
          {diagState().fase === 'error' ? 'Reintentar' : diagState().fase === 'cargando' ? 'Diagnosticando…' : 'Diagnosticar'}
        </button>
      </div>
    </div>
  );
}

/** Preferencias del núcleo que Next no tenía: tempo, sonido, Focus, composición y actualizaciones. El tema vive en las tarjetas de Preferencias. */
export function RealPreferencias() {
  const tempos: [TempoPref, string][] = [['auto', 'Auto'], ['ceremonial', 'Ceremonial'], ['instrumental', 'Instrumental']];
  return (
    <div class="set-rows">
      <div class="set-row"><div><b>Calma</b><span>Reduce movimiento en todo el núcleo</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.calma} onChange={e => appActions.setCalma(e.currentTarget.checked)} /><i /></label></div>
      <div class="set-row"><div><b>Sonido táctil</b><span>Clics y avisos sonoros</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.soundEnabled} onChange={e => appActions.setSoundEnabled(e.currentTarget.checked)} /><i /></label></div>
      <div class="set-row"><div><b>Tempo</b><span>Ritmo de las animaciones</span></div><span class="grow" />
        <div class="seg-mini"><For each={tempos}>{([k, l]) => <button classList={{ on: appState.tempoPref === k }} onClick={() => appActions.setTempoPref(k)}>{l}</button>}</For></div></div>
      <div class="set-row"><div><b>Composición adaptativa</b><span>Reparte el espacio según la tarea</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.autoComp} onChange={() => appActions.toggleAutoComp()} /><i /></label></div>
      <div class="set-row"><div><b>Actualizaciones</b><span>Busca una versión nueva de Filigranas</span></div><span class="grow" /><button class="btn quiet" onClick={() => void appActions.checkUpdates()}>Comprobar</button></div>
    </div>
  );
}
